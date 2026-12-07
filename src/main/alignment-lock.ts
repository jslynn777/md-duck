import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join, relative, sep } from 'node:path'
import { parseDocument } from '../shared/markdown'
import { alignTranslatedBlocks, createTranslationAlignment, isTranslationAlignment } from '../shared/translation-alignment'
import { remapTranslationBaseline } from '../shared/translation-provenance'
import type { Block } from '../shared/types'
import type { TranslationAlignment } from '../shared/translation'
import type { AlignmentLockPreview, AlignmentLockResult } from '../shared/alignment-lock'
import { createDocumentTransaction, type DocumentSnapshot } from './document-transaction'

type Options = { root: string; isAllowed?: (path: string) => Promise<boolean> }
type MetadataUpdate = { path: string; before: string; after: string }
type Insertion = { at: number; text: string; blockKey: string; id: string }
type Plan = {
  preview: AlignmentLockPreview
  source: DocumentSnapshot
  target: DocumentSnapshot
  sourceAfter: string
  targetAfter: string
  alignment: TranslationAlignment
  metadata: DocumentSnapshot
  association: DocumentSnapshot
}
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
function fail(code: string): never { throw new Error(code) }
function metadataPath(source: string, suffix: 'alignment' | 'association') {
  return join(dirname(source), '.review', 'translations', `${hash(basename(source)).slice(0, 24)}.${suffix}.json`)
}
function existingAlignment(raw: string | null): TranslationAlignment | null {
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    return isTranslationAlignment(value) ? value : null
  } catch { return null }
}
function allIds(blocks: Block[]): Set<string> {
  const ids = new Set<string>()
  const walk = (items: Block[]) => items.forEach(block => { if (block.id) ids.add(block.id); if (block.items) walk(block.items) })
  walk(blocks)
  return ids
}
function unclaimedMarker(text: string, block: Block) {
  if (block.id) return false
  const prefix = text.slice(Math.max(0, (block.sourceStart ?? 0) - 200), block.sourceStart)
  if (/<!--\s*block:[A-Za-z0-9_-]+\s*-->\s*$/.test(prefix)) return true
  return /^(?:\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?<!--\s*block:[A-Za-z0-9_-]+\s*-->/.test(block.source)
}
function insertion(text: string, block: Block, id: string): Insertion {
  const start = block.sourceStart, end = block.sourceEnd
  if (start === undefined || end === undefined || text.slice(start, end) !== block.source) fail('ERR_ALIGNMENT_STRUCTURE')
  const lineEnding = text.includes('\r\n') ? '\r\n' : '\n'
  if (block.kind === 'listItem') {
    const bullet = /^[ \t]*(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/.exec(block.source)
    if (!bullet) fail('ERR_ALIGNMENT_STRUCTURE')
    return { at: start + bullet[0].length, text: `<!-- block:${id} -->`, blockKey: block.key, id }
  }
  return { at: start, text: `<!-- block:${id} -->${lineEnding}`, blockKey: block.key, id }
}
function insert(text: string, blocks: Block[], inserts: Insertion[]) {
  let result = text
  for (const change of [...inserts].sort((a, b) => b.at - a.at)) result = result.slice(0, change.at) + change.text + result.slice(change.at)
  const after = parseDocument(result, '').blocks
  const sameContent = (before: Block, next: Block, root = false): boolean => before.kind === next.kind && before.text === next.text &&
    before.depth === next.depth && before.marker === next.marker && before.checked === next.checked &&
    (root && !before.id || before.id === next.id) &&
    (before.items?.length ?? 0) === (next.items?.length ?? 0) &&
    (before.items ?? []).every((item, index) => sameContent(item, next.items![index]))
  if (after.length !== blocks.length || after.some((block, index) => !sameContent(blocks[index], block, true))) fail('ERR_ALIGNMENT_STRUCTURE')
  for (const item of inserts) {
    const index = blocks.findIndex(block => block.key === item.blockKey)
    if (index < 0 || after[index].id !== item.id) fail('ERR_ALIGNMENT_STRUCTURE')
  }
  return result
}

/** User-approved structural alignment becomes explicit Markdown anchors. No prose
 * is rewritten, moved or dropped, and original markers always retain their IDs.
 */
export function createAlignmentLocker(options: Options) {
  const documents = createDocumentTransaction(options), plans = new Map<string, Plan>()
  async function preview(sourcePath: string, targetPath: string): Promise<AlignmentLockPreview> {
    await documents.recover(sourcePath)
    const source = await documents.read(sourcePath), target = await documents.read(targetPath)
    if (source.path === target.path || source.text === null || target.text === null) fail('ERR_ALIGNMENT_TARGET')
    const metadata = await documents.readMetadata(source.path, metadataPath(source.path, 'alignment'))
    const association = await documents.readMetadata(source.path, metadataPath(source.path, 'association'))
    const sourceBlocks = parseDocument(source.text, '').blocks, targetBlocks = parseDocument(target.text, '').blocks
    const aligned = alignTranslatedBlocks(sourceBlocks, targetBlocks, source.text, target.text, existingAlignment(metadata.text))
    const leftIds = allIds(sourceBlocks), rightIds = allIds(targetBlocks), used = new Set([...leftIds, ...rightIds])
    const sourceInserts: Insertion[] = [], targetInserts: Insertion[] = []
    let pairsToLock = 0, alreadyLocked = 0, unpaired = 0, conflicts = 0
    for (const row of aligned.rows) {
      const left = row.source, right = row.zh
      if (!left || !right) { unpaired++; continue }
      if (left.id && left.id === right.id) { alreadyLocked++; continue }
      if (left.id && right.id || left.id && rightIds.has(left.id) || right.id && leftIds.has(right.id) || unclaimedMarker(source.text, left) || unclaimedMarker(target.text, right)) { conflicts++; continue }
      let id = left.id ?? right.id
      if (!id) {
        do { id = `md-${randomUUID().replaceAll('-', '').slice(0, 16)}` } while (used.has(id))
      }
      used.add(id)
      if (!left.id) sourceInserts.push(insertion(source.text, left, id))
      if (!right.id) targetInserts.push(insertion(target.text, right, id))
      pairsToLock++
    }
    const sourceAfter = insert(source.text, sourceBlocks, sourceInserts), targetAfter = insert(target.text, targetBlocks, targetInserts)
    const alignment = createTranslationAlignment(sourceAfter, targetAfter)
    const changes: AlignmentLockPreview['changes'] = [
      ...sourceInserts.map(item => ({ side: 'source' as const, blockKey: item.blockKey, blockId: item.id })),
      ...targetInserts.map(item => ({ side: 'zh' as const, blockKey: item.blockKey, blockId: item.id }))
    ]
    let previous: unknown = null
    try { previous = JSON.parse(metadata.text ?? 'null') } catch { /* Unknown provenance remains unknown. */ }
    alignment.translationBaseline = remapTranslationBaseline(previous, changes.map(change => ({ side: change.side, beforeKey: change.blockKey, afterKey: `id:${change.blockId}` })))
    const result: AlignmentLockPreview = { id: randomUUID(), sourcePath: source.path, targetPath: target.path, pairsToLock, alreadyLocked, unpaired, conflicts,
      independent: aligned.independent,
      changes,
      files: [{ snapshot: source, after: sourceAfter, inserts: sourceInserts }, { snapshot: target, after: targetAfter, inserts: targetInserts }].filter(file => file.inserts.length).map(({ snapshot, after, inserts }) => ({ path: snapshot.path, beforeHash: snapshot.hash!, afterHash: hash(after), diff: inserts.map(item => `+ <!-- block:${item.id} --> (${item.blockKey})`).join('\n') })) }
    if (plans.size >= 20) plans.delete(plans.keys().next().value!)
    plans.set(result.id, { preview: result, source, target, sourceAfter, targetAfter, alignment, metadata, association })
    return structuredClone(result)
  }
  async function apply(id: string, signal?: AbortSignal, updates: MetadataUpdate[] = []): Promise<AlignmentLockResult> {
    const plan = plans.get(id)
    if (!plan) fail('ERR_ALIGNMENT_EXPIRED')
    if (!plan.preview.pairsToLock) fail('ERR_ALIGNMENT_NO_PAIRS')
    const metadata = [{ path: plan.metadata.path, after: JSON.stringify({ ...plan.alignment, version: 2, sourceFile: basename(plan.source.path), targetRelative: relative(dirname(plan.source.path), plan.target.path).split(sep).join('/') }, null, 2), snapshot: plan.metadata }]
    for (const update of updates) {
      const snapshot = await documents.readMetadata(plan.source.path, update.path)
      if (snapshot.text !== update.before) fail('ERR_DOCUMENT_CONFLICT')
      metadata.push({ path: snapshot.path, after: update.after, snapshot })
    }
    const result = await documents.commit({ sourcePath: plan.source.path,
      files: [{ snapshot: plan.source, after: plan.sourceAfter }, { snapshot: plan.target, after: plan.targetAfter }],
      metadata,
      checks: [plan.association]
    }, signal)
    plans.delete(id)
    return { changedFiles: result.changedFiles, alignment: plan.alignment, sourceIdentity: result.identities[plan.source.path] }
  }
  return { preview, apply, discard: (id: string) => { plans.delete(id) }, dispose: () => { plans.clear() } }
}

export type AlignmentLocker = ReturnType<typeof createAlignmentLocker>
