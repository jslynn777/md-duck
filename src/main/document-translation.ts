import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, extname, isAbsolute, join, posix, relative, resolve, sep, win32 } from 'node:path'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { parseDocument } from '../shared/markdown'
import { translationContentHash, createTranslationAlignment, blockContentFingerprint, alignTranslatedBlocks, inspectTranslationAlignment } from '../shared/translation-alignment'
import { translationBaseline } from '../shared/translation-provenance'
import { createMarkdownBatches, markdownBodyStart, applyMarkdownResults, parseMarkdownResult, validateMarkdownResult, markdownTranslationMessages, assertTranslationStructure, type MarkdownBatch, type MarkdownTranslation } from '../shared/translation-markdown'
import type { TranslationPreview, TranslationUpdateInput } from '../shared/translation-update'
import { createDocumentTransaction, type DocumentSnapshot } from './document-transaction'
import { revisionUnits } from './api-revision'
import { withFileTransaction } from './file-transaction'
import type { AIMessage } from '../shared/ai'
import type { TranslationAlignment, TranslationAlignmentInspection, TranslationInfo, TranslationState } from '../shared/translation'

type MdNode = {
  type: string
  value?: string
  children?: MdNode[]
  position?: { start: { offset: number }; end: { offset: number } }
  [key: string]: unknown
}
type Chunk = MarkdownBatch
type TranslationResult = MarkdownTranslation
type Draft = {
  version: 1
  sourcePath: string
  targetPath: string
  sourceHash: string
  sourceMetadataHash?: string
  metadataFingerprints?: Record<string, string>
  phase: TranslationState['phase']
  model: string
  identityHash: string
  results: Array<TranslationResult | null>
  total: number
  error?: string
}
export type TranslationConnection = {
  request: (messages: AIMessage[], signal: AbortSignal) => Promise<string>
  model: string
  identity: string
}
type Options = {
  root?: string
  request?: TranslationConnection['request']
  model?: () => string
  identity?: () => string
  onProgress: (state: TranslationState) => void
  isAllowed: (path: string) => Promise<boolean>
}
type Running = { draft: Draft; controller: AbortController; done: Promise<void>; checkpoint: Promise<void> }
type PreviewPlan = { preview: TranslationPreview; source: DocumentSnapshot; target: DocumentSnapshot; alignment: DocumentSnapshot; association: DocumentSnapshot; after: string; alignmentAfter: TranslationAlignment; metadataAfter: Record<string, string> }
const MAX_SOURCE_LENGTH = 2_000_000

/** A sibling translation for any Markdown file, preserving the original extension. */
export function translationPath(file: string): string | null {
  const extension = extname(file)
  if (!/^\.(md|markdown)$/i.test(extension)) return null
  const stem = file.slice(0, -extension.length)
  return /\.zh$/i.test(stem) ? file : `${stem}.zh${extension}`
}

export async function resolveSourcePath(file: string): Promise<string> {
  const match = /^(.*)\.zh(\.(?:md|markdown))$/i.exec(file)
  if (!match) return file
  const source = `${match[1]}${match[2]}`
  return await isFile(source) ? source : file
}

export function createDocumentTranslator(options: Options) {
  const running = new Map<string, Running>()
  const previews = new Map<string, PreviewPlan>()
  const preparing = new Map<string, { controller: AbortController; done: Promise<void>; state: TranslationState | null }>()
  const locks = new Map<string, Promise<unknown>>()
  const emit = (draft: Draft) => {
    const result = state(draft)
    try { options.onProgress(result) } catch { /* UI closure cannot discard a saved draft. */ }
    return result
  }
  const exclusive = async <T>(path: string, operation: () => Promise<T>): Promise<T> => {
    const previous = locks.get(path) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(operation)
    locks.set(path, next)
    try { return await next } finally { if (locks.get(path) === next) locks.delete(path) }
  }
  const requireAllowed = async (path: string) => {
    if (!(await options.isAllowed(path))) throw new Error('ERR_NOT_IN_FOLDER')
    // A not-yet-created file may sit below a symlink; check its nearest existing parent too.
    let ancestor = path
    while (!await exists(ancestor)) {
      const parent = dirname(ancestor)
      if (parent === ancestor) break
      ancestor = parent
    }
    const real = await fs.realpath(ancestor).catch(() => ancestor)
    if (!(await options.isAllowed(real))) throw new Error('ERR_NOT_IN_FOLDER')
  }
  const requireMetadata = async (sourcePath: string) => {
    for (const suffix of ['association', 'alignment', 'draft']) await requireAllowed(translationMetadataPath(sourcePath, suffix))
  }

  async function getTargetPath(sourcePath: string): Promise<string> {
    await requireAllowed(sourcePath)
    await requireMetadata(sourcePath)
    const association = await readJSON(translationMetadataPath(sourcePath, 'association'))
    const associatedTarget = association ? metadataTarget(sourcePath, association) : null
    if (associatedTarget && associatedTarget !== sourcePath) {
      try {
        await requireAllowed(associatedTarget)
        if (translationPath(associatedTarget)) return associatedTarget
      } catch { /* Ignore an invalid external association; never read its destination. */ }
    }
    const targetPath = translationPath(sourcePath)
    if (!targetPath) throw new Error('ERR_TRANSLATION_UNSUPPORTED')
    await requireAllowed(targetPath)
    return targetPath
  }

  async function readSource(sourcePath: string) {
    await requireAllowed(sourcePath)
    if (!translationPath(sourcePath)) throw new Error('ERR_TRANSLATION_UNSUPPORTED')
    const info = await fs.stat(sourcePath)
    if (!info.isFile()) throw new Error('ERR_TRANSLATION_UNSUPPORTED')
    if (info.size > MAX_SOURCE_LENGTH * 4) throw new Error('ERR_TRANSLATION_TOO_LARGE')
    const source = await fs.readFile(sourcePath, 'utf8')
    if (source.length > MAX_SOURCE_LENGTH) throw new Error('ERR_TRANSLATION_TOO_LARGE')
    return source
  }

  async function loadSafeDraft(sourcePath: string) {
    const draft = await loadDraft(sourcePath)
    if (!draft || !translationPath(draft.targetPath) || draft.targetPath === sourcePath) return null
    try { await requireAllowed(draft.targetPath); return draft } catch { return null }
  }

  async function inspect(sourcePath: string): Promise<TranslationInfo> {
    await requireAllowed(sourcePath)
    if (!translationPath(sourcePath)) return {
      sourcePath, targetPath: '', hasTranslation: false, canTranslate: false, reason: 'unsupported', task: null, hasSyncBaseline: false
    }
    const targetPath = await getTargetPath(sourcePath)
    await requireAllowed(targetPath)
    const source = await readSource(sourcePath)
    const targetExists = targetPath !== sourcePath && await exists(targetPath)
    const hasTranslation = targetExists && await isFile(targetPath) && !!(await fs.readFile(targetPath, 'utf8')).trim()
    const analysis = analyzeSource(source)
    const saved = running.get(sourcePath)?.draft ?? await loadSafeDraft(sourcePath)
    let task: TranslationState | null = preparing.get(sourcePath)?.state ?? (saved ? state(saved) : null)
    if (saved && !preparing.has(sourcePath)) {
      if (saved.sourceHash !== translationContentHash(source)) task = { ...task!, phase: 'stale', error: 'ERR_TRANSLATION_SOURCE_CHANGED' }
      else if (!running.has(sourcePath) && saved.phase === 'running') task = { ...task!, phase: 'paused' }
      else if (saved.phase === 'complete' && !hasTranslation) task = { ...task!, phase: 'paused' }
    }
    const reason = targetExists ? 'target-exists' : targetPath === sourcePath ? 'chinese' : analysis.reason
    const record = hasTranslation ? await readJSON(translationMetadataPath(sourcePath, 'alignment')) : null
    const provenance = translationBaseline(record)
    const hasSyncBaseline = !!provenance.sourceHash || provenance.pairs.length > 0 || Object.keys(provenance.metadataFingerprints).length > 0
    const changedBlocks = hasTranslation ? countChanged(source, record) : 0
    return { sourcePath, targetPath, hasTranslation, canTranslate: !reason, reason, task, canSync: hasTranslation && changedBlocks > 0, changedBlocks, hasSyncBaseline }
  }

  async function inspectAlignment(sourcePath: string): Promise<TranslationAlignmentInspection> {
    await requireAllowed(sourcePath)
    const targetPath = await getTargetPath(sourcePath)
    await requireAllowed(targetPath)
    let record: unknown
    try {
      record = JSON.parse(await fs.readFile(translationMetadataPath(sourcePath, 'alignment'), 'utf8'))
    } catch (error) {
      return { alignment: null, state: isRecord(error) && error.code === 'ENOENT' ? 'absent' : 'invalid' }
    }
    if (!isRecord(record) || metadataTarget(sourcePath, record) !== targetPath ||
        typeof record.sourceHash !== 'string' || typeof record.targetHash !== 'string' || !Array.isArray(record.pairs) ||
        record.pairs.some((pair: unknown) => !isRecord(pair) || typeof pair.sourceKey !== 'string' || typeof pair.targetKey !== 'string')) {
      return { alignment: null, state: 'invalid' }
    }
    const [source, target] = await Promise.all([fs.readFile(sourcePath, 'utf8'), fs.readFile(targetPath, 'utf8')]).catch(() => [null, null])
    if (source === null || target === null) return { alignment: null, state: 'invalid' }
    const alignment: TranslationAlignment = { sourceHash: record.sourceHash, targetHash: record.targetHash, pairs: record.pairs,
      ...(record.pairs.some((pair: Record<string, unknown>) => typeof pair.sourceFingerprint === 'string') ? { version: 2 as const } : {}) }
    const inspected = inspectTranslationAlignment(parseDocument(source, '').blocks, parseDocument(target, '').blocks, source, target, alignment)
    return { alignment: inspected.state === 'valid' ? alignment : null, state: inspected.state }
  }

  async function loadAlignment(sourcePath: string): Promise<TranslationAlignment | null> {
    return (await inspectAlignment(sourcePath)).alignment
  }

  async function associate(sourcePath: string, targetPath: string): Promise<TranslationInfo> {
    return exclusive(sourcePath, async () => {
      await requireAllowed(sourcePath)
      await requireAllowed(targetPath)
      if (!translationPath(targetPath) || resolve(sourcePath) === resolve(targetPath)) throw new Error('ERR_TRANSLATION_INVALID_TARGET')
      if (!await isFile(targetPath)) throw new Error('ERR_TRANSLATION_TARGET_MISSING')
      if (!(await fs.readFile(targetPath, 'utf8')).trim()) throw new Error('ERR_TRANSLATION_TARGET_EMPTY')
      await requireMetadata(sourcePath)
      if (running.has(sourcePath) || preparing.has(sourcePath)) throw new Error('ERR_TRANSLATION_RUNNING')
      await writeJSON(translationMetadataPath(sourcePath, 'association'), portablePaths(sourcePath, targetPath))
      // Existing files have no trustworthy positional mapping. Explicit block IDs still work.
      await fs.unlink(translationMetadataPath(sourcePath, 'alignment')).catch(() => undefined)
      return inspect(sourcePath)
    })
  }

  async function start(sourcePath: string, connection?: TranslationConnection): Promise<TranslationState> {
    return exclusive(sourcePath, async () => {
      if (preparing.has(sourcePath)) throw new Error('ERR_TRANSLATION_RUNNING')
      const active = running.get(sourcePath)
      if (active) return state(active.draft)
      const snapshot = connection ? { ...connection } : (options.request ? {
        request: options.request, model: options.model?.() ?? '', identity: options.identity?.() ?? ''
      } : null)
      if (!snapshot) throw new Error('ERR_NO_KEY')
      const info = await inspect(sourcePath)
      if (!info.canTranslate) throw new Error(info.reason === 'target-exists' ? 'ERR_TRANSLATION_TARGET_EXISTS' : `ERR_TRANSLATION_${info.reason?.toUpperCase() ?? 'UNSUPPORTED'}`)
      await requireAllowed(info.targetPath)
      const source = await readSource(sourcePath)
      const chunks = createMarkdownBatches(source)
      const sourceHash = translationContentHash(source)
      const identityHash = createHash('sha256').update(snapshot.identity).digest('hex')
      const saved = await loadSafeDraft(sourcePath)
      let results: Array<TranslationResult | null> = chunks.map(() => null)
      if (saved && saved.sourceHash === sourceHash && saved.targetPath === info.targetPath && saved.total === chunks.length &&
          saved.model === snapshot.model && saved.identityHash === identityHash) {
        for (let index = 0; index < saved.results.length && index < chunks.length; index += 1) {
          if (saved.results[index]) try { results[index] = validateMarkdownResult(saved.results[index], chunks[index]) } catch { /* Discard only this incompatible checkpoint. */ }
        }
      }
      const draft: Draft = {
        version: 1, sourcePath, targetPath: info.targetPath, sourceHash, sourceMetadataHash: translationContentHash(source.slice(0, markdownBodyStart(source))), metadataFingerprints: metadataFingerprints(source), phase: 'running',
        model: snapshot.model, identityHash,
        results, total: chunks.length
      }
      await saveDraft(draft)
      const controller = new AbortController()
      const current: Running = { draft, controller, done: Promise.resolve(), checkpoint: Promise.resolve() }
      running.set(sourcePath, current)
      current.done = run(current, source, chunks, snapshot).finally(() => {
        if (running.get(sourcePath) === current) running.delete(sourcePath)
      })
      return emit(draft)
    })
  }

  async function assertCurrent(draft: Draft, controller: AbortController) {
    if (controller.signal.aborted) throw new Error('ERR_TRANSLATION_PAUSED')
    await requireAllowed(draft.sourcePath)
    await requireAllowed(draft.targetPath)
    await requireMetadata(draft.sourcePath)
    const source = await fs.readFile(draft.sourcePath, 'utf8').catch(() => null)
    if (source === null || translationContentHash(source) !== draft.sourceHash) throw new Error('ERR_TRANSLATION_SOURCE_CHANGED')
    if (await exists(draft.targetPath)) throw new Error('ERR_TRANSLATION_TARGET_EXISTS')
    if (controller.signal.aborted) throw new Error('ERR_TRANSLATION_PAUSED')
  }

  async function run(current: Running, source: string, chunks: Chunk[], connection: TranslationConnection) {
    const { draft, controller } = current
    try {
      let next = 0
      let failure: unknown
      const worker = async () => {
        while (next < chunks.length && !failure && !controller.signal.aborted) {
          const index = next++
          if (draft.results[index]) continue
          try {
            await assertCurrent(draft, controller)
            const chunk = chunks[index]
            const raw = await abortable(connection.request(markdownTranslationMessages(chunk), controller.signal), controller.signal)
            await assertCurrent(draft, controller)
            const result = parseMarkdownResult(raw, chunk)
            const partial = applyMarkdownResults(source, [chunk], [result])
            assertTranslationStructure(source, partial)
            draft.results[index] = result
            current.checkpoint = current.checkpoint.then(() => saveDraft(draft))
            await current.checkpoint
            emit(draft)
          } catch (error) { failure ??= error; controller.abort() }
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, chunks.length) }, worker))
      if (failure) throw failure
      if (controller.signal.aborted) throw new Error('ERR_TRANSLATION_PAUSED')
      const target = applyMarkdownResults(source, chunks, draft.results)
      assertTranslationStructure(source, target)
      const alignment = buildAlignment(source, target)
      await assertCurrent(draft, controller)
      const resource = join(dirname(draft.sourcePath), '.review', 'review-transaction')
      await requireAllowed(resource)
      await withFileTransaction(resource, () => publish(draft, target, alignment, () => assertCurrent(draft, controller)))
      draft.phase = 'complete'
      delete draft.error
      // The committed document is already complete even if the final status write fails.
      await saveDraft(draft).catch(() => undefined)
      emit(draft)
    } catch (error) {
      const code = safeError(error)
      draft.phase = code === 'ERR_TRANSLATION_SOURCE_CHANGED' ? 'stale' : code === 'ERR_TRANSLATION_PAUSED' || code === 'ERR_CANCELLED' ? 'paused' : 'failed'
      draft.error = draft.phase === 'paused' ? undefined : code
      await saveDraft(draft).catch(() => undefined)
      emit(draft)
    }
  }

  function transactionFor(sourcePath: string, targetPath: string) {
    let root = options.root ?? dirname(sourcePath)
    while (!options.root && (relative(root, targetPath).startsWith(`..${sep}`) || relative(root, targetPath) === '..')) root = dirname(root)
    return createDocumentTransaction({ root, isAllowed: options.isAllowed })
  }

  async function preview(sourcePath: string, input: TranslationUpdateInput, connection?: TranslationConnection, externalSignal?: AbortSignal): Promise<TranslationPreview> {
    return exclusive(sourcePath, async () => {
    if (!input || !['incremental', 'retranslate', 'polish'].includes(input.mode) || input.instruction && (typeof input.instruction !== 'string' || input.instruction.length > 10_000)) throw new Error('ERR_TRANSLATION_BAD_INPUT')
    await requireAllowed(sourcePath)
    if (running.has(sourcePath) || preparing.has(sourcePath)) throw new Error('ERR_TRANSLATION_RUNNING')
    const snapshot = connection ? { ...connection } : options.request ? { request: options.request, model: options.model?.() ?? '', identity: options.identity?.() ?? '' } : null
    if (!snapshot) throw new Error('ERR_NO_KEY')
    const controller = new AbortController()
    const signal = externalSignal ? AbortSignal.any([externalSignal, controller.signal]) : controller.signal
    let finish!: () => void
    const pending = { controller, done: new Promise<void>(resolve => { finish = resolve }), state: null as TranslationState | null }
    preparing.set(sourcePath, pending)
    const report = (patch: Partial<TranslationState>) => {
      pending.state = { sourcePath, targetPath: '', phase: 'running', completed: 0, total: 0, model: snapshot.model, ...pending.state, ...patch }
      try { options.onProgress(pending.state) } catch { /* A closed view does not cancel the request. */ }
    }
    report({})
    try {
      if (signal.aborted) throw new Error('ERR_TRANSLATION_PAUSED')
      const targetPath = await getTargetPath(sourcePath)
      if (targetPath === sourcePath) throw new Error('ERR_TRANSLATION_INVALID_TARGET')
      const transaction = transactionFor(sourcePath, targetPath)
      const [source, target, alignmentFile, association] = await Promise.all([
        transaction.read(sourcePath), transaction.read(targetPath),
        transaction.readMetadata(sourcePath, translationMetadataPath(sourcePath, 'alignment')),
        transaction.readMetadata(sourcePath, translationMetadataPath(sourcePath, 'association'))
      ])
      if (source.text === null || target.text === null) throw new Error('ERR_TRANSLATION_TARGET_MISSING')
      const sourceText = source.text, targetText = target.text
      if (sourceText.length > MAX_SOURCE_LENGTH || targetText.length > MAX_SOURCE_LENGTH) throw new Error('ERR_TRANSLATION_TOO_LARGE')
      report({ targetPath })
      const sourceDoc = parseDocument(sourceText, ''), targetDoc = parseDocument(targetText, '')
      let old: Record<string, any> | null = null
      try { if (alignmentFile.text) old = JSON.parse(alignmentFile.text) } catch { /* Structural pairing still supports a manually supplied translation. */ }
      const provenance = translationBaseline(old)
      const map = old && Array.isArray(old.pairs) ? old as TranslationAlignment : null
      const rows = alignTranslatedBlocks(sourceDoc.blocks, targetDoc.blocks, sourceText, targetText, map).rows
      const sourceUnits = revisionUnits(sourceText), targetUnits = revisionUnits(targetText)
      const selected = input.mode === 'incremental'
        ? sourceDoc.blocks.filter(block => provenance.sourceHash !== translationContentHash(sourceText) && !provenance.pairs.some(pair => pair.sourceFingerprint === blockContentFingerprint(block)))
        : sourceDoc.blocks.filter(block => input.sourceKey ? block.key === input.sourceKey : rows.some(row => row.source?.key === block.key && row.zh?.key === input.targetKey))
      if (input.mode !== 'incremental' && selected.length !== 1) throw new Error('ERR_TRANSLATION_BLOCK_MISSING')
      const selectedKeys = new Set(selected.map(block => block.key))
      const translatedSide = input.mode === 'polish' ? targetText : sourceText
      const workUnits = input.mode === 'polish' ? targetUnits.filter(unit => rows.some(row => row.zh?.key === unit.blockKey && !!row.source && selectedKeys.has(row.source.key))) : sourceUnits.filter(unit => selectedKeys.has(unit.blockKey))
      const metadataIds = new Set(input.mode === 'incremental' ? createMarkdownBatches(sourceText).flatMap(batch => batch.segments).filter(segment => segment.kind === 'metadata' && provenance.metadataFingerprints[segment.id] !== translationContentHash(segment.text)).map(segment => segment.id) : [])
      const batches = createMarkdownBatches(translatedSide).map(batch => ({ ...batch, title: sourceDoc.title,
        segments: batch.segments.filter(segment => segment.kind === 'metadata' ? metadataIds.has(segment.id) : workUnits.some(unit => segment.start >= unit.start && segment.end <= unit.end)) })).filter(batch => batch.segments.length)
      const results: Array<TranslationResult | null> = batches.map(() => null)
      report({ total: batches.length })
      let next = 0, failure: unknown
      const worker = async () => {
        while (next < batches.length && !failure && !signal.aborted) {
          const index = next++
          try {
            const raw = await abortable(snapshot.request(markdownTranslationMessages(batches[index], input.mode === 'polish' ? 'polish' : 'translate', input.mode === 'polish' ? selected.map(block => block.source).join('\n\n') : '', input.instruction ?? ''), signal), signal)
            results[index] = parseMarkdownResult(raw, batches[index])
            report({ completed: results.filter(Boolean).length })
          } catch (error) { failure ??= error; controller.abort() }
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, batches.length) }, worker))
      if (failure) throw failure
      if (signal.aborted) throw new Error('ERR_TRANSLATION_PAUSED')
      const translated = applyMarkdownResults(translatedSide, batches, results)
      assertTranslationStructure(translatedSide, translated)
      const translatedDoc = parseDocument(translated, '')
      const changes: TranslationPreview['changes'] = []
      const replacements: Array<{ start: number; end: number; text: string }> = []
      for (const block of selected) {
        const row = rows.find(row => row.source?.key === block.key)
        const targetBlock = row?.zh
        const index = input.mode === 'polish' ? targetDoc.blocks.findIndex(item => item.key === targetBlock?.key) : sourceDoc.blocks.indexOf(block)
        const replacement = translatedDoc.blocks[index]
        if (!replacement) throw new Error('ERR_TRANSLATION_STRUCTURE')
        if (targetBlock) {
          const unit = targetUnits.find(unit => unit.blockKey === targetBlock.key)
          if (!unit) throw new Error('ERR_TRANSLATION_BLOCK_MISSING')
          if (replacement.source === unit.markdown) continue
          replacements.push({ start: unit.start, end: unit.end, text: replacement.source })
          changes.push({ sourceKey: block.key, targetKey: targetBlock.key, source: block.source, before: unit.markdown, after: replacement.source })
        } else if (input.mode === 'incremental') {
          const sourceIndex = sourceDoc.blocks.indexOf(block)
          const nextRow = rows.find(candidate => !!candidate.source && !!candidate.zh && sourceDoc.blocks.indexOf(candidate.source) > sourceIndex)
          const nextUnit = targetUnits.find(unit => unit.blockKey === nextRow?.zh?.key)
          // Insert before the next paragraph's marker, so its existing identity stays attached.
          let at = nextUnit?.start ?? targetText.length
          if (nextRow?.zh?.id && nextUnit) {
            const marker = new RegExp(`<!--\\s*block:${nextRow.zh.id}\\s*-->[\\s]*$`).exec(targetText.slice(0, at))
            if (marker) at = marker.index
          }
          const text = `${block.id && !replacement.source.includes('block:' + block.id) ? `<!-- block:${block.id} -->\n` : ''}${replacement.source}`
          replacements.push({ start: at, end: at, text: `\n\n${text}\n\n` })
          changes.push({ sourceKey: block.key, targetKey: null, source: block.source, before: '', after: text })
        }
      }
      if (input.mode === 'incremental' && provenance.pairs.length) {
        let deleted = 0
        const reassigned = new Set(rows.filter(row => row.source && row.zh).map(row => row.zh!.key))
        for (const pair of provenance.pairs) {
          if (!pair.sourceFingerprint || !pair.targetFingerprint || sourceDoc.blocks.some(block => blockContentFingerprint(block) === pair.sourceFingerprint)) continue
          const candidates = targetDoc.blocks.filter(block => blockContentFingerprint(block) === pair.targetFingerprint)
          if (candidates.length !== 1 || reassigned.has(candidates[0].key) || provenance.pairs.filter(item => item.targetFingerprint === pair.targetFingerprint).length !== 1) continue
          const removed = candidates[0], unit = targetUnits.find(unit => unit.blockKey === removed.key)
          if (!unit) continue
          let start = unit.start
          if (removed.id) {
            const marker = new RegExp(`<!--\\s*block:${removed.id}\\s*-->[\\s]*$`).exec(targetText.slice(0, start))
            if (marker) start = marker.index
          }
          deleted += 1
          replacements.push({ start, end: unit.end, text: '' })
          changes.push({ sourceKey: pair.sourceKey, targetKey: removed.key, source: '', before: unit.markdown, after: '' })
        }
        if (provenance.pairs.length - sourceDoc.blocks.length > deleted) throw new Error('ERR_TRANSLATION_ALIGNMENT_REQUIRED')
      }
      let after = targetText
      // Equal-position insertions are reversed so their final order follows the source.
      const orderedReplacements = replacements.map((change, index) => ({ ...change, index })).sort((a, b) => b.start - a.start || b.index - a.index)
      for (const change of orderedReplacements) after = after.slice(0, change.start) + change.text + after.slice(change.end)
      if (metadataIds.size) {
        const translatedMetadata = createMarkdownBatches(translated).flatMap(batch => batch.segments).filter(segment => metadataIds.has(segment.id))
        const before = after.slice(0, markdownBodyStart(after))
        let head = before || '---\n---\n\n'
        const targetMetadata = createMarkdownBatches(head).flatMap(batch => batch.segments).filter(segment => segment.kind === 'metadata')
        const values = translatedMetadata.map(segment => ({ segment, existing: targetMetadata.find(item => item.id === segment.id), value: JSON.stringify(segment.text) }))
        for (const item of values.filter(item => item.existing).sort((a, b) => b.existing!.start - a.existing!.start)) {
          head = head.slice(0, item.existing!.start) + item.value + head.slice(item.existing!.end)
        }
        const missing = values.filter(item => !item.existing).map(item => `${item.segment.id.slice(5)}: ${item.value}\n`).join('')
        if (missing) head = head.replace(/^(---\r?\n)/, (_all, open) => open + missing)
        if (head !== before) { after = head + after.slice(before.length); changes.push({ sourceKey: 'metadata', targetKey: 'metadata', source: sourceText.slice(0, markdownBodyStart(sourceText)), before, after: head }) }
      }
      if (signal.aborted) throw new Error('ERR_TRANSLATION_PAUSED')
      const value: TranslationPreview = { id: randomUUID(), sourcePath, targetPath, mode: input.mode, changes,
        summary: changes.length ? `${changes.length} paragraphs ready for review` : 'Translation is up to date' }
      const alignmentAfter = createTranslationAlignment(sourceText, after)
      const metadataAfter = input.mode === 'incremental' ? metadataFingerprints(sourceText) : provenance.metadataFingerprints
      if (input.mode === 'incremental') {
        alignmentAfter.translationBaseline = translationBaseline({ ...alignmentAfter, metadataFingerprints: metadataAfter })
      } else {
        // Alignment describes today's layout. Translation provenance advances only
        // for the requested translation, never for unrelated source edits.
        const pairs = provenance.pairs.map(pair => ({ ...pair }))
        for (const updated of alignmentAfter.pairs.filter(pair => selectedKeys.has(pair.sourceKey))) {
          const priorTargetKey = rows.find(row => row.source?.key === updated.sourceKey)?.zh?.key
          const index = pairs.findIndex(pair => pair.sourceKey === updated.sourceKey || pair.targetKey === priorTargetKey)
          if (input.mode === 'retranslate') {
            if (index >= 0) pairs[index] = { ...updated }
            else pairs.push({ ...updated })
          } else if (index >= 0) {
            // Polishing Chinese does not certify a newer source paragraph as translated.
            pairs[index] = { ...pairs[index], targetKey: updated.targetKey, targetFingerprint: updated.targetFingerprint, targetIndex: updated.targetIndex }
          }
        }
        alignmentAfter.translationBaseline = { sourceHash: input.mode === 'retranslate' ? '' : provenance.sourceHash, pairs, metadataFingerprints: metadataAfter }
      }
      const plan: PreviewPlan = { preview: value, source, target, alignment: alignmentFile, association, after, alignmentAfter, metadataAfter }
      for (const [id, previous] of previews) if (previous.source.path === sourcePath) previews.delete(id)
      if (previews.size >= 20) previews.delete(previews.keys().next().value!)
      previews.set(value.id, plan)
      report({ phase: 'idle' })
      return value
    } catch (error) {
      const code = safeError(error)
      report({ phase: code === 'ERR_TRANSLATION_PAUSED' || code === 'ERR_CANCELLED' ? 'paused' : 'failed', error: code })
      throw error
    } finally { finish(); if (preparing.get(sourcePath) === pending) preparing.delete(sourcePath) }
    })
  }

  async function applyPreview(sourcePath: string, previewId: string, signal?: AbortSignal): Promise<TranslationInfo> {
    return exclusive(sourcePath, async () => {
      const plan = previews.get(previewId)
      if (!plan || plan.preview.sourcePath !== sourcePath) throw new Error('ERR_TRANSLATION_PREVIEW_EXPIRED')
      if (running.has(sourcePath) || preparing.has(sourcePath)) throw new Error('ERR_TRANSLATION_RUNNING')
      await requireAllowed(sourcePath); await requireAllowed(plan.target.path); await requireMetadata(sourcePath)
      if (await getTargetPath(sourcePath) !== plan.target.path) throw new Error('ERR_TRANSLATION_TARGET_CHANGED')
      const sourceText = plan.source.text!
      const alignment = plan.alignmentAfter
      const metadata = { ...portablePaths(sourcePath, plan.target.path), ...alignment,
        sourceMetadataHash: translationContentHash(sourceText.slice(0, markdownBodyStart(sourceText))), metadataFingerprints: plan.metadataAfter }
      await transactionFor(sourcePath, plan.target.path).commit({ sourcePath,
        files: [{ snapshot: plan.source, after: sourceText }, { snapshot: plan.target, after: plan.after }], checks: [plan.association],
        metadata: [{ path: plan.alignment.path, snapshot: plan.alignment, after: JSON.stringify(metadata, null, 2) }] }, signal)
      previews.delete(previewId)
      return inspect(sourcePath)
    })
  }

  async function stop(sourcePath: string): Promise<TranslationState> {
    await requireAllowed(sourcePath)
    const pending = preparing.get(sourcePath)
    if (pending) { pending.controller.abort(); await pending.done }
    const current = running.get(sourcePath)
    if (current) {
      current.controller.abort()
      await current.done
      return state(current.draft)
    }
    const info = await inspect(sourcePath)
    return info.task ?? { sourcePath, targetPath: info.targetPath, phase: 'idle', completed: 0, total: 0 }
  }

  function dispose() { for (const task of running.values()) task.controller.abort(); for (const task of preparing.values()) task.controller.abort(); previews.clear() }

  return { inspect, start, stop, preview, applyPreview, inspectAlignment, loadAlignment, getTargetPath, associate, dispose }
}

function state(draft: Draft): TranslationState {
  return { sourcePath: draft.sourcePath, targetPath: draft.targetPath, phase: draft.phase,
    completed: draft.results.filter(Boolean).length, total: draft.total, model: draft.model, ...(draft.error ? { error: draft.error } : {}) }
}

export function translationMetadataPath(source: string, suffix: string) {
  const id = createHash('sha256').update(basename(source)).digest('hex').slice(0, 24)
  return join(dirname(source), '.review', 'translations', `${id}.${suffix}.json`)
}

async function loadDraft(sourcePath: string): Promise<Draft | null> {
  const value = await readJSON(translationMetadataPath(sourcePath, 'draft'))
  const targetPath = value ? metadataTarget(sourcePath, value) : null
  if (!value || !targetPath ||
      typeof value.sourceHash !== 'string' || typeof value.model !== 'string' || typeof value.identityHash !== 'string' ||
      !Number.isSafeInteger(value.total) || value.total < 0 || !Array.isArray(value.results) ||
      value.results.length > value.total || !['idle', 'running', 'paused', 'failed', 'complete', 'stale'].includes(value.phase)) return null
  return { ...value, version: 1, sourcePath, targetPath } as Draft
}
function saveDraft(draft: Draft) {
  const { version: _version, sourcePath, targetPath, ...fields } = draft
  return writeJSON(translationMetadataPath(sourcePath, 'draft'), { ...portablePaths(sourcePath, targetPath), ...fields })
}

/** Metadata travels with its source folder, while all resolved destinations are re-authorized. */
function portablePaths(sourcePath: string, targetPath: string) {
  return { version: 2, sourceFile: basename(sourcePath), targetRelative: relative(dirname(sourcePath), targetPath).split(sep).join('/') }
}

function portableRelative(value: string): string | null {
  // Older Windows metadata used backslashes. Decode separators before checking
  // absoluteness, even when reading on a POSIX host. Drive-relative paths (C:x)
  // are also excluded: their destination depends on a process's drive state.
  const normalized = value.replace(/\\/g, '/')
  if (!normalized || normalized.includes('\0') || posix.isAbsolute(normalized) || win32.isAbsolute(normalized) || /^[a-z]:/i.test(normalized)) return null
  return normalized
}

function fullWindowsPath(value: string): boolean {
  return win32.isAbsolute(value) && /^(?:[a-z]:|[\\/]{2})/i.test(value)
}

function metadataTarget(sourcePath: string, value: Record<string, any>): string | null {
  if (value.version === 2 && value.sourceFile === basename(sourcePath) && typeof value.targetRelative === 'string') {
    const targetRelative = portableRelative(value.targetRelative)
    return targetRelative === null ? null : resolve(dirname(sourcePath), targetRelative)
  }
  if (value.version === 1 && typeof value.sourcePath === 'string' && typeof value.targetPath === 'string' &&
      !value.sourcePath.includes('\0') && !value.targetPath.includes('\0')) {
    // Compute the old relationship using the originating platform's path
    // rules, then resolve it under the current library. This also lets legacy
    // absolute checkpoints move between Windows and macOS/Linux.
    const paths = fullWindowsPath(value.sourcePath) ? win32 : posix
    if (!paths.isAbsolute(value.sourcePath) || !paths.isAbsolute(value.targetPath) ||
        paths === win32 && !fullWindowsPath(value.targetPath) || paths.basename(value.sourcePath) !== basename(sourcePath)) return null
    const targetRelative = portableRelative(paths.relative(paths.dirname(value.sourcePath), value.targetPath))
    return targetRelative === null ? null : resolve(dirname(sourcePath), targetRelative)
  }
  return null
}

async function readJSON(file: string): Promise<Record<string, any> | null> {
  try {
    const value = JSON.parse(await fs.readFile(file, 'utf8'))
    return isRecord(value) ? value : null
  } catch { return null }
}
function isRecord(value: unknown): value is Record<string, any> { return !!value && typeof value === 'object' && !Array.isArray(value) }

async function writeJSON(file: string, value: unknown) {
  await fs.mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temporary, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 })
    await fs.rename(temporary, file)
  } finally { await fs.unlink(temporary).catch(() => undefined) }
}

async function publish(draft: Draft, text: string, alignment: TranslationAlignment, assertCurrent: () => Promise<void>) {
  const temporary = join(dirname(draft.targetPath), `.${basename(draft.targetPath)}.${randomUUID()}.tmp`)
  try {
    await fs.writeFile(temporary, text, { flag: 'wx', mode: 0o600 })
    // The mapping may precede the document: loadAlignment rejects it until both hashes match.
    await writeJSON(translationMetadataPath(draft.sourcePath, 'alignment'), { ...portablePaths(draft.sourcePath, draft.targetPath), ...alignment,
      translationBaseline: translationBaseline({ ...alignment, metadataFingerprints: draft.metadataFingerprints }),
      sourceMetadataHash: draft.sourceMetadataHash, metadataFingerprints: draft.metadataFingerprints })
    await assertCurrent()
    // Linking a complete sibling file publishes atomically and cannot overwrite an existing target.
    await fs.link(temporary, draft.targetPath)
  } catch (error) {
    if (isRecord(error) && error.code === 'EEXIST') throw new Error('ERR_TRANSLATION_TARGET_EXISTS')
    throw error
  } finally { await fs.unlink(temporary).catch(() => undefined) }
}

async function isFile(path: string) { return (await fs.stat(path).catch(() => null))?.isFile() === true }
async function exists(path: string) {
  try { await fs.lstat(path); return true } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return false
    throw error
  }
}

function bodyStart(input: string) {
  if (!/^---\r?\n/.test(input)) return 0
  const end = /\r?\n---[ \t]*(?:\r?\n|$)/g
  end.lastIndex = input.indexOf('\n')
  const match = end.exec(input)
  return match ? match.index + match[0].length : 0
}
function parseTree(input: string): MdNode {
  return unified().use(remarkParse).use(remarkGfm).parse(input) as unknown as MdNode
}

function analyzeSource(source: string): { reason?: 'empty' | 'chinese' } {
  const tree = parseTree(source.slice(bodyStart(source)))
  const text: string[] = []
  const visit = (node: MdNode) => {
    if (node.type === 'text') text.push(node.value ?? '')
    else if (!['code', 'inlineCode', 'html', 'definition', 'image', 'imageReference'].includes(node.type)) node.children?.forEach(visit)
  }
  visit(tree)
  const prose = text.join(' ')
  const letters = prose.match(/\p{L}/gu) ?? []
  if (letters.length === 0) return { reason: 'empty' }
  const chinese = prose.match(/\p{Script=Han}/gu)?.length ?? 0
  return chinese / letters.length >= 0.7 ? { reason: 'chinese' } : {}
}

function buildAlignment(source: string, target: string): TranslationAlignment {
  return createTranslationAlignment(source, target)
}

function metadataFingerprints(source: string): Record<string, string> {
  return Object.fromEntries(createMarkdownBatches(source).flatMap(batch => batch.segments).filter(segment => segment.kind === 'metadata').map(segment => [segment.id, translationContentHash(segment.text)]))
}

function countChanged(source: string, record: Record<string, any> | null): number {
  const blocks = parseDocument(source, '').blocks
  const provenance = translationBaseline(record)
  if (provenance.sourceHash === translationContentHash(source)) return 0
  const pairs = provenance.pairs
  const changed = blocks.filter(block => !pairs.some((pair: any) => pair.sourceFingerprint === blockContentFingerprint(block))).length
  const removed = pairs.filter((pair: TranslationAlignment['pairs'][number]) => pair.sourceFingerprint && !blocks.some(block => blockContentFingerprint(block) === pair.sourceFingerprint)).length
  const currentMetadata = metadataFingerprints(source)
  const metadataChanged = Object.entries(currentMetadata).some(([key, value]) => provenance.metadataFingerprints[key] !== value)
  return Math.max(changed, removed) + (metadataChanged ? 1 : 0)
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('ERR_TRANSLATION_PAUSED'))
    if (signal.aborted) {
      void operation.catch(() => undefined)
      reject(new Error('ERR_TRANSLATION_PAUSED'))
      return
    }
    signal.addEventListener('abort', abort, { once: true })
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  return /^ERR_[A-Z_]+(?::[\w./-]+)?$/.test(message) ? message : 'ERR_TRANSLATION_FAILED'
}
