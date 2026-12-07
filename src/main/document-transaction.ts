import { createHash, randomUUID } from 'node:crypto'
import { constants, promises as fs, type BigIntStats } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isPathInsideRoot } from './allowed-path'
import { withFileTransaction } from './file-transaction'
import { assertReviewPath, readReviewFile, writeReviewFile } from './review-files'

export type DocumentSnapshot = {
  path: string
  text: string | null
  hash: string | null
  identity: string | null
  mode: number
  kind: 'markdown' | 'metadata'
}
export type DocumentTransactionInput = {
  sourcePath: string
  files: Array<{ snapshot: DocumentSnapshot; after: string | null }>
  metadata?: Array<{ path: string; after: string | null; snapshot?: DocumentSnapshot }>
  checks?: DocumentSnapshot[]
}
export type DocumentTransactionOptions = { root: string; isAllowed?: (path: string) => Promise<boolean> }
type Write = { snapshot: DocumentSnapshot; after: string | null }
type Journal = { version: 1; sourcePath: string; writes: Write[] }
const MAX_FILE = 8_000_000
const MAX_JOURNAL = 48_000_000
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const identity = (info: BigIntStats) => `${info.dev}:${info.ino}`
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
function fail(code: string): never { throw new Error(code) }
function cancelled(signal?: AbortSignal) { if (signal?.aborted) fail('ERR_CANCELLED') }

/** One journal covers original, translation and alignment metadata. Unchanged files
 * are validated but never rewritten, preserving their identities and timestamps.
 */
export function createDocumentTransaction(options: DocumentTransactionOptions) {
  if (!isAbsolute(options.root)) fail('ERR_DOCUMENT_PATH')
  let canonicalRoot: Promise<{ path: string; identity: string }> | undefined
  const root = () => canonicalRoot ??= fs.realpath(options.root).then(async path => {
    const info = await fs.lstat(path, { bigint: true })
    if (!info.isDirectory() || info.isSymbolicLink()) fail('ERR_DOCUMENT_PATH')
    return { path, identity: identity(info) }
  })
  const allowed = async (path: string) => await isPathInsideRoot(path, options.root) && (!options.isAllowed || await options.isAllowed(path))
  async function canonical(path: string) {
    if (!isAbsolute(path) || path.includes('\0')) fail('ERR_DOCUMENT_PATH')
    const info = await root()
    // A registered root may have an alias, but descendants are never followed.
    const suppliedRoot = resolve(options.root), suffix = relative(suppliedRoot, path)
    return suppliedRoot !== info.path && suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix) ? join(info.path, suffix) : resolve(path)
  }
  async function guard(path: string, kind: 'markdown' | 'metadata', sourcePath?: string) {
    const info = await root(), suffix = relative(info.path, path)
    if (!suffix || suffix === '..' || suffix.startsWith(`..${sep}`) || isAbsolute(suffix) || !await allowed(path)) fail('ERR_DOCUMENT_PATH')
    const currentRoot = await fs.lstat(info.path, { bigint: true })
    if (!currentRoot.isDirectory() || currentRoot.isSymbolicLink() || identity(currentRoot) !== info.identity) fail('ERR_DOCUMENT_PATH')
    if (kind === 'metadata') {
      if (!sourcePath) fail('ERR_DOCUMENT_PATH')
      await assertReviewPath(sourcePath, path, allowed)
    } else if (!/\.(?:md|markdown)$/i.test(path) || suffix.split(sep).some(part => part.startsWith('.'))) fail('ERR_DOCUMENT_PATH')
    let part = info.path
    const parts = suffix.split(sep)
    for (const [index, name] of parts.entries()) {
      part = join(part, name)
      const stat = await fs.lstat(part).catch(error => { if (missing(error)) return null; throw error })
      if (stat?.isSymbolicLink() || stat && (index === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) fail('ERR_DOCUMENT_PATH')
    }
  }
  async function snapshot(path: string, kind: DocumentSnapshot['kind'], sourcePath?: string, allowMissing = false): Promise<DocumentSnapshot> {
    await guard(path, kind, sourcePath)
    const before = await fs.lstat(path, { bigint: true }).catch(error => { if (missing(error)) return null; throw error })
    if (!before) {
      if (!allowMissing) fail('ERR_DOCUMENT_CONFLICT')
      return { path, kind, text: null, hash: null, identity: null, mode: 0o600 }
    }
    if (!before.isFile() || before.size > BigInt(MAX_FILE)) fail('ERR_DOCUMENT_TOO_LARGE')
    const file = await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const opened = await file.stat({ bigint: true })
      await guard(path, kind, sourcePath)
      const linked = await fs.lstat(path, { bigint: true })
      if (identity(opened) !== identity(before) || identity(linked) !== identity(opened) || linked.isSymbolicLink()) fail('ERR_DOCUMENT_CONFLICT')
      const bytes = await file.readFile()
      const after = await file.stat({ bigint: true })
      if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) fail('ERR_DOCUMENT_CONFLICT')
      let text: string
      try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch { return fail('ERR_DOCUMENT_ENCODING') }
      await guard(path, kind, sourcePath)
      if (identity(await fs.lstat(path, { bigint: true })) !== identity(opened)) fail('ERR_DOCUMENT_CONFLICT')
      return { path, kind, text, hash: hash(text), identity: identity(opened), mode: Number(opened.mode & 0o777n) }
    } finally { await file.close() }
  }
  async function read(path: string, config: { allowMissing?: boolean } = {}) { return snapshot(await canonical(path), 'markdown', undefined, config.allowMissing) }
  async function readMetadata(sourcePath: string, path: string) { return snapshot(await canonical(path), 'metadata', await canonical(sourcePath), true) }
  async function validate(before: DocumentSnapshot, sourcePath: string) {
    const current = await snapshot(before.path, before.kind, sourcePath, true)
    if (current.hash !== before.hash || current.identity !== before.identity) fail('ERR_DOCUMENT_CONFLICT')
    return current
  }
  const journalPath = (source: string) => join(dirname(source), '.review', 'document-transactions', `${hash(basename(source))}.json`)
  async function write(sourcePath: string, path: string, after: string | null, mode: number, kind: DocumentSnapshot['kind'], expected: DocumentSnapshot) {
    await guard(path, kind, sourcePath)
    if (after === null) { await validate(expected, sourcePath); await fs.unlink(path).catch(error => { if (!missing(error)) throw error }); return }
    if (kind === 'metadata') await fs.mkdir(dirname(path), { recursive: true })
    const temp = join(dirname(path), kind === 'markdown' ? `.mdduck-write-${randomUUID()}.tmp` : `${basename(path)}.${randomUUID()}.tmp`)
    let temporaryIdentity: string | undefined
    try {
      // The temporary sibling is not a document path; its checked parent is identical.
      if (kind === 'metadata') await assertReviewPath(sourcePath, temp, allowed)
      else if (!await allowed(temp) || (await fs.lstat(dirname(temp))).isSymbolicLink()) fail('ERR_DOCUMENT_PATH')
      const handle = await fs.open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), mode)
      temporaryIdentity = identity(await handle.stat({ bigint: true }))
      try { await handle.writeFile(after, 'utf8'); await handle.sync() } finally { await handle.close() }
      await guard(path, kind, sourcePath)
      const currentTemp = await fs.lstat(temp, { bigint: true })
      if (!currentTemp.isFile() || currentTemp.isSymbolicLink() || identity(currentTemp) !== temporaryIdentity) fail('ERR_DOCUMENT_PATH')
      await validate(expected, sourcePath)
      if (expected.text === null) {
        // Exclusive publication must not overwrite a file another editor just created.
        await fs.link(temp, path)
        await fs.unlink(temp)
      } else await fs.rename(temp, path)
    } finally {
      const remainder = await fs.lstat(temp, { bigint: true }).catch(() => null)
      if (temporaryIdentity && remainder?.isFile() && !remainder.isSymbolicLink() && identity(remainder) === temporaryIdentity && await allowed(temp)) await fs.rm(temp, { force: true }).catch(() => undefined)
    }
  }
  async function loadJournal(sourcePath: string): Promise<Journal | null> {
    const path = journalPath(sourcePath)
    await assertReviewPath(sourcePath, path, allowed)
    const info = await fs.lstat(path).catch(error => { if (missing(error)) return null; throw error })
    if (!info) return null
    if (info.size > MAX_JOURNAL) fail('ERR_DOCUMENT_RECOVERY_REQUIRED')
    const raw = await readReviewFile(sourcePath, path, allowed)
    if (raw === null) return null
    let value: unknown
    try { value = JSON.parse(raw) } catch { return fail('ERR_DOCUMENT_RECOVERY_REQUIRED') }
    if (!object(value) || value.version !== 1 || value.sourcePath !== sourcePath || !Array.isArray(value.writes) || value.writes.length > 12) fail('ERR_DOCUMENT_RECOVERY_REQUIRED')
    const seen = new Set<string>()
    for (const item of value.writes) {
      if (!object(item) || !object(item.snapshot) || item.after !== null && typeof item.after !== 'string') fail('ERR_DOCUMENT_RECOVERY_REQUIRED')
      const before = item.snapshot
      if (typeof before.path !== 'string' || seen.has(before.path) || before.text !== null && typeof before.text !== 'string' || before.hash !== null && typeof before.hash !== 'string' ||
          before.identity !== null && typeof before.identity !== 'string' || !['markdown', 'metadata'].includes(before.kind as string) ||
          !Number.isInteger(before.mode) || (before.mode as number) < 0 || (before.mode as number) > 0o777 ||
          (before.text === null ? before.hash !== null || before.identity !== null : hash(before.text) !== before.hash) ||
          typeof item.after === 'string' && Buffer.byteLength(item.after) > MAX_FILE) fail('ERR_DOCUMENT_RECOVERY_REQUIRED')
      await guard(before.path, before.kind as DocumentSnapshot['kind'], sourcePath)
      seen.add(before.path)
    }
    return value as Journal
  }
  async function rollback(journal: Journal) {
    // Refuse all recovery writes if any file contains another writer's newer content.
    for (const { snapshot: before, after } of journal.writes) {
      const current = await snapshot(before.path, before.kind, journal.sourcePath, true)
      if (current.text !== before.text && current.text !== after) fail('ERR_DOCUMENT_RECOVERY_REQUIRED')
    }
    for (const { snapshot: before, after } of [...journal.writes].reverse()) {
      const current = await snapshot(before.path, before.kind, journal.sourcePath, true)
      if (current.text === before.text) continue
      if (current.text !== after) fail('ERR_DOCUMENT_RECOVERY_REQUIRED')
      await write(journal.sourcePath, before.path, before.text, before.mode, before.kind, current)
    }
    await assertReviewPath(journal.sourcePath, journalPath(journal.sourcePath), allowed)
    await fs.unlink(journalPath(journal.sourcePath))
  }
  async function locked<T>(sourcePath: string, operation: () => Promise<T>) {
    await guard(sourcePath, 'markdown')
    const lock = join(dirname(sourcePath), '.review', 'review-transaction')
    await assertReviewPath(sourcePath, lock, allowed)
    await fs.mkdir(dirname(lock), { recursive: true })
    await assertReviewPath(sourcePath, lock, allowed)
    return withFileTransaction(lock, async () => { await assertReviewPath(sourcePath, lock, allowed); return operation() })
  }
  async function recover(sourcePath: string): Promise<void> {
    const source = await canonical(sourcePath)
    if (!await loadJournal(source)) return
    await locked(source, async () => { const pending = await loadJournal(source); if (pending) await rollback(pending) })
  }
  async function commit(input: DocumentTransactionInput, signal?: AbortSignal): Promise<{ changedFiles: string[]; identities: Record<string, string> }> {
    cancelled(signal)
    const sourcePath = await canonical(input.sourcePath)
    if (!input.files.length || input.files.length + (input.metadata?.length ?? 0) > 12 || !input.files.some(file => file.snapshot.path === sourcePath) ||
      input.files.some(file => file.snapshot.kind !== 'markdown' || file.after === null && file.snapshot.path === sourcePath || file.after !== null && (typeof file.after !== 'string' || Buffer.byteLength(file.after) > MAX_FILE))) fail('ERR_DOCUMENT_INPUT')
    return locked(sourcePath, async () => {
      cancelled(signal)
      const pending = await loadJournal(sourcePath)
      if (pending) await rollback(pending)
      for (const before of [...input.files.map(file => file.snapshot), ...(input.checks ?? [])]) await validate(before, sourcePath)
      const writes: Write[] = input.files.map(file => ({ ...file }))
      for (const item of input.metadata ?? []) {
        const path = await canonical(item.path)
        if (item.after !== null && (typeof item.after !== 'string' || Buffer.byteLength(item.after) > MAX_FILE)) fail('ERR_DOCUMENT_INPUT')
        await guard(path, 'metadata', sourcePath)
        const before = item.snapshot ?? await readMetadata(sourcePath, path)
        if (before.path !== path || before.kind !== 'metadata') fail('ERR_DOCUMENT_INPUT')
        await validate(before, sourcePath)
        writes.push({ snapshot: before, after: item.after })
      }
      if (new Set(writes.map(write => write.snapshot.path)).size !== writes.length) fail('ERR_DOCUMENT_INPUT')
      const changed = writes.filter(write => write.snapshot.text !== write.after)
      const identities: Record<string, string> = {}
      if (!changed.length) {
        for (const { snapshot } of writes) if (snapshot.kind === 'markdown' && snapshot.identity) identities[snapshot.path] = snapshot.identity
        return { changedFiles: [], identities }
      }
      const journal: Journal = { version: 1, sourcePath, writes: changed }
      const encoded = JSON.stringify(journal)
      if (Buffer.byteLength(encoded) > MAX_JOURNAL) fail('ERR_DOCUMENT_TOO_LARGE')
      cancelled(signal)
      await writeReviewFile(sourcePath, journalPath(sourcePath), encoded, allowed)
      const handle = await fs.open(journalPath(sourcePath), 'r')
      try { await handle.sync() } finally { await handle.close() }
      try {
        for (const item of changed) {
          cancelled(signal)
          await validate(item.snapshot, sourcePath)
          await write(sourcePath, item.snapshot.path, item.after, item.snapshot.mode, item.snapshot.kind, item.snapshot)
        }
        cancelled(signal)
        for (const item of changed) {
          const current = await snapshot(item.snapshot.path, item.snapshot.kind, sourcePath, true)
          if (current.text !== item.after) fail('ERR_DOCUMENT_CONFLICT')
          if (current.kind === 'markdown' && current.identity) identities[current.path] = current.identity
        }
        for (const item of writes) if (item.snapshot.text === item.after) {
          const current = await validate(item.snapshot, sourcePath)
          if (current.kind === 'markdown' && current.identity) identities[current.path] = current.identity
        }
        for (const before of input.checks ?? []) await validate(before, sourcePath)
        await assertReviewPath(sourcePath, journalPath(sourcePath), allowed)
        await fs.unlink(journalPath(sourcePath))
      } catch (error) {
        try { await rollback(journal) } catch { return fail('ERR_DOCUMENT_RECOVERY_REQUIRED') }
        throw error
      }
      return { changedFiles: changed.filter(write => write.snapshot.kind === 'markdown').map(write => write.snapshot.path), identities }
    })
  }
  return { read, readMetadata, recover, commit }
}

export type DocumentTransaction = ReturnType<typeof createDocumentTransaction>
