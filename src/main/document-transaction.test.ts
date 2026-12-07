import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createDocumentTransaction } from './document-transaction'

let root: string
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'md-duck-document-transaction-'))) })
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }) })
async function setup() {
  const sourcePath = join(root, 'article.md'), targetPath = join(root, 'article.zh.md'), metadataPath = join(root, '.review', 'translations', 'test.alignment.json')
  await fs.writeFile(sourcePath, '# Source\n\nOriginal.')
  await fs.writeFile(targetPath, '# 译文\n\n原文。')
  const transaction = createDocumentTransaction({ root })
  const source = await transaction.read(sourcePath), target = await transaction.read(targetPath)
  return { transaction, sourcePath, targetPath, metadataPath, source, target }
}
const journalPath = (source: string) => join(root, '.review', 'document-transactions', `${createHash('sha256').update(basename(source)).digest('hex')}.json`)

describe('paired document transactions', () => {
  it('commits both documents and their sidecar while preserving existing mode and review records', async () => {
    const { transaction, sourcePath, targetPath, metadataPath, source, target } = await setup()
    await fs.mkdir(join(root, '.review', 'documents'), { recursive: true })
    await fs.writeFile(join(root, '.review', 'documents', 'notes.json'), 'Unrelated review data')
    const result = await transaction.commit({ sourcePath, files: [{ snapshot: source, after: 'Revised original.' }, { snapshot: target, after: '修改后的译文。' }], metadata: [{ path: metadataPath, after: '{"version":2}' }] })
    expect(result.changedFiles).toEqual([sourcePath, targetPath])
    expect(await fs.readFile(sourcePath, 'utf8')).toBe('Revised original.')
    expect(await fs.readFile(targetPath, 'utf8')).toBe('修改后的译文。')
    expect(await fs.readFile(metadataPath, 'utf8')).toBe('{"version":2}')
    expect(await fs.readFile(join(root, '.review', 'documents', 'notes.json'), 'utf8')).toBe('Unrelated review data')
    expect((await fs.stat(sourcePath)).mode & 0o777).toBe(source.mode)
    expect(await fs.stat(journalPath(sourcePath)).catch(() => null)).toBeNull()
  })

  it('validates unchanged original without rewriting it and safely creates a new translation', async () => {
    const { transaction, sourcePath, source } = await setup()
    const target = await transaction.read(join(root, 'new.zh.md'), { allowMissing: true })
    expect(target.text).toBeNull()
    const before = await fs.stat(sourcePath, { bigint: true })
    expect((await transaction.commit({ sourcePath, files: [{ snapshot: source, after: source.text! }, { snapshot: target, after: '新译文。' }] })).changedFiles).toEqual([target.path])
    const after = await fs.stat(sourcePath, { bigint: true })
    expect([after.ino, after.mtimeNs]).toEqual([before.ino, before.mtimeNs])
    expect(await fs.readFile(target.path, 'utf8')).toBe('新译文。')
  })

  it('rejects stale document or sidecar snapshots before changing anything', async () => {
    const { transaction, sourcePath, targetPath, metadataPath, source, target } = await setup()
    const metadata = await transaction.readMetadata(sourcePath, metadataPath)
    await fs.mkdir(join(root, '.review', 'translations'), { recursive: true })
    await fs.writeFile(metadataPath, 'New association state')
    await expect(transaction.commit({ sourcePath, files: [{ snapshot: source, after: 'Revision.' }, { snapshot: target, after: '修改。' }], checks: [metadata] })).rejects.toThrow('ERR_DOCUMENT_CONFLICT')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source.text)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(target.text)
  })

  it('rolls both languages back when sidecar publication fails', async () => {
    const { transaction, sourcePath, targetPath, metadataPath, source, target } = await setup()
    const link = fs.link.bind(fs)
    vi.spyOn(fs, 'link').mockImplementation(async (from, to) => {
      if (String(to) === metadataPath) throw Error('NO_SPACE')
      return link(from, to)
    })
    await expect(transaction.commit({ sourcePath, files: [{ snapshot: source, after: 'Revision.' }, { snapshot: target, after: '修改。' }], metadata: [{ path: metadataPath, after: '{"v":2}' }] })).rejects.toThrow('NO_SPACE')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source.text)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(target.text)
    expect(await fs.stat(metadataPath).catch(() => null)).toBeNull()
    expect(await fs.stat(journalPath(sourcePath)).catch(() => null)).toBeNull()
  })

  it('cancels and rolls back a partially published pair', async () => {
    const { transaction, sourcePath, targetPath, source, target } = await setup()
    const controller = new AbortController(), rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => { await rename(from, to); if (String(to) === sourcePath) controller.abort() })
    await expect(transaction.commit({ sourcePath, files: [{ snapshot: source, after: 'Revision.' }, { snapshot: target, after: '修改。' }] }, controller.signal)).rejects.toThrow('ERR_CANCELLED')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source.text)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(target.text)
  })

  it('does not overwrite a translation created by another writer during publication', async () => {
    const { transaction, sourcePath, source } = await setup()
    const target = await transaction.read(join(root, 'new.zh.md'), { allowMissing: true })
    const link = fs.link.bind(fs)
    vi.spyOn(fs, 'link').mockImplementation(async (from, to) => {
      if (String(to) === target.path) await fs.writeFile(target.path, 'External translation')
      return link(from, to)
    })
    await expect(transaction.commit({ sourcePath, files: [{ snapshot: source, after: source.text! }, { snapshot: target, after: 'Model translation' }] })).rejects.toThrow('ERR_DOCUMENT_RECOVERY_REQUIRED')
    expect(await fs.readFile(target.path, 'utf8')).toBe('External translation')
  })

  it('rechecks an unchanged source after writing the translation', async () => {
    const { transaction, sourcePath, targetPath, source, target } = await setup()
    const rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      await rename(from, to)
      if (String(to) === targetPath) await fs.writeFile(sourcePath, 'New source from another editor')
    })
    await expect(transaction.commit({ sourcePath, files: [{ snapshot: source, after: source.text! }, { snapshot: target, after: '修改。' }] })).rejects.toThrow('ERR_DOCUMENT_CONFLICT')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe('New source from another editor')
    expect(await fs.readFile(targetPath, 'utf8')).toBe(target.text)
  })

  it('recovers a durable interrupted journal before the next edit', async () => {
    const { transaction, sourcePath, source, target } = await setup()
    const path = journalPath(sourcePath)
    await fs.mkdir(join(root, '.review', 'document-transactions'), { recursive: true })
    await fs.writeFile(path, JSON.stringify({ version: 1, sourcePath, writes: [{ snapshot: source, after: 'Interrupted original' }, { snapshot: target, after: '中断译文' }] }))
    await fs.writeFile(sourcePath, 'Interrupted original')
    await transaction.recover(sourcePath)
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source.text)
    expect(await fs.stat(path).catch(() => null)).toBeNull()
  })

  it('rejects redirected documents and metadata without touching external data', async () => {
    const { transaction, sourcePath, source, target } = await setup()
    const outside = await fs.mkdtemp(join(tmpdir(), 'md-duck-document-outside-'))
    try {
      await fs.writeFile(join(outside, 'secret.md'), 'Private')
      await fs.symlink(join(outside, 'secret.md'), join(root, 'link.md'))
      await expect(transaction.read(join(root, 'link.md'))).rejects.toThrow('ERR_DOCUMENT_PATH')
      await fs.symlink(outside, join(root, '.review'), 'dir')
      await expect(transaction.commit({ sourcePath, files: [{ snapshot: source, after: 'Rewrite.' }, { snapshot: target, after: target.text! }] })).rejects.toThrow('REVIEW_PATH_UNSAFE')
      expect(await fs.readdir(outside)).toEqual(['secret.md'])
    } finally { await fs.rm(outside, { recursive: true, force: true }) }
  })

  it('rejects invalid UTF-8 instead of replacing bytes during a save', async () => {
    const { transaction, sourcePath } = await setup()
    await fs.writeFile(sourcePath, Buffer.from([0xff, 0xfe, 0x7f]))
    await expect(transaction.read(sourcePath)).rejects.toThrow('ERR_DOCUMENT_ENCODING')
  })
})
