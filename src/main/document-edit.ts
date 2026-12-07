import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join, relative, sep } from 'node:path'
import { parseDocument } from '../shared/markdown'
import { compareDocumentChanges, type DocumentChange, type DocumentChangeState } from '../shared/document-changes'
import { createTranslationAlignment } from '../shared/translation-alignment'
import { remapTranslationBaseline } from '../shared/translation-provenance'
import type { Block } from '../shared/types'
import type { DocumentEditResult, ParagraphEditInput, ParagraphEditSnapshot } from '../shared/document-edit'
import { createDocumentTransaction, type DocumentSnapshot } from './document-transaction'

type Options = { root: string; isAllowed?: (path: string) => Promise<boolean>; translationFor: (path: string) => Promise<string | null> }
type Context = { source: DocumentSnapshot; target: DocumentSnapshot | null; alignment: DocumentSnapshot; association: DocumentSnapshot }
type Plan = { snapshot: ParagraphEditSnapshot; context: Context; index: number }
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const metadataPath = (source: string, suffix: string) => join(dirname(source), '.review', 'translations', `${hash(basename(source)).slice(0, 24)}.${suffix}.json`)
function fail(code: string): never { throw new Error(code) }
function actualIds(blocks: Block[]): string[] { return blocks.flatMap(block => [...(block.id ? [block.id] : []), ...actualIds(block.items ?? [])]) }
function positions(text: string, block: Block) {
  if (block.sourceStart === undefined || block.sourceEnd === undefined || text.slice(block.sourceStart, block.sourceEnd) !== block.source) fail('ERR_DOCUMENT_EDIT_STRUCTURE')
  return { start: block.sourceStart, end: block.sourceEnd }
}
function declarationStart(text: string, block: Block) {
  const { start } = positions(text, block)
  if (!block.id) return start
  const marker = new RegExp(`<!--\\s*block:${block.id}\\s*-->[ \\t]*(?:\\r?\\n[ \\t]*)*$`).exec(text.slice(0, start))
  return marker?.index ?? start
}
function restoreSingleChange(baseline: string, current: string, change: DocumentChange, count: number): string {
  // Only the explicit document-level fallback may replace metadata/whitespace.
  // A single paragraph edit can coexist with unlisted frontmatter changes.
  if (!change.beforeKey && !change.afterKey) return baseline
  const before = parseDocument(baseline, '').blocks, after = parseDocument(current, '').blocks
  const oldIndex = before.findIndex(block => block.key === change.beforeKey), nextIndex = after.findIndex(block => block.key === change.afterKey)
  if (change.kind === 'modified') {
    if (oldIndex < 0 || nextIndex < 0) fail('ERR_DOCUMENT_EDIT_COMPLEX')
    if (change.before !== before[oldIndex].source || change.after !== after[nextIndex].source) {
      // Shared reference definitions are shown as a whole-document comparison.
      if (count === 1 && change.before === baseline && change.after === current) return baseline
      fail('ERR_DOCUMENT_EDIT_COMPLEX')
    }
    const range = positions(current, after[nextIndex])
    return current.slice(0, range.start) + before[oldIndex].source + current.slice(range.end)
  }
  let result = current
  if (change.kind === 'added' || change.kind === 'moved') {
    if (nextIndex < 0) fail('ERR_DOCUMENT_CHANGED')
    const range = positions(current, after[nextIndex]), start = declarationStart(current, after[nextIndex])
    const trailing = /^\s*/.exec(current.slice(range.end))![0]
    result = current.slice(0, start) + current.slice(range.end + trailing.length)
    if (change.kind === 'added') return result
  }
  if (oldIndex < 0) fail('ERR_DOCUMENT_CHANGED')
  const blocks = parseDocument(result, '').blocks
  const find = (block: Block) => blocks.find(candidate => candidate.key === block.key || !!block.id && candidate.id === block.id)
  const next = before.slice(oldIndex + 1).map(find).find(Boolean)
  const previous = before.slice(0, oldIndex).reverse().map(find).find(Boolean)
  const old = before[oldIndex], end = positions(baseline, old).end
  const restored = baseline.slice(declarationStart(baseline, old), end)
  const newline = result.includes('\r\n') || baseline.includes('\r\n') ? '\r\n' : '\n'
  if (next) { const at = declarationStart(result, next); return result.slice(0, at) + restored + newline + newline + result.slice(at) }
  if (previous) { const at = positions(result, previous).end; return result.slice(0, at) + newline + newline + restored + result.slice(at) }
  return restored + (result.trim() ? newline + newline + result : result)
}

/** Local edits use a main-process snapshot, never a renderer-supplied file path or hash. */
export function createDocumentEditor(options: Options) {
  const transaction = createDocumentTransaction(options), plans = new Map<string, Plan>()
  async function context(sourcePath: string): Promise<Context> {
    await transaction.recover(sourcePath)
    const source = await transaction.read(sourcePath), targetPath = await options.translationFor(source.path)
    if (targetPath === source.path) fail('ERR_DOCUMENT_EDIT_TARGET')
    const target = targetPath ? await transaction.read(targetPath, { allowMissing: true }) : null
    const alignment = await transaction.readMetadata(source.path, metadataPath(source.path, 'alignment'))
    const association = await transaction.readMetadata(source.path, metadataPath(source.path, 'association'))
    return { source, target, alignment, association }
  }
  async function open(sourcePath: string, input: ParagraphEditInput): Promise<ParagraphEditSnapshot> {
    if (!input || !['source', 'zh'].includes(input.side) || typeof input.blockKey !== 'string') fail('ERR_DOCUMENT_EDIT_INPUT')
    const value = await context(sourcePath), file = input.side === 'source' ? value.source : value.target
    if (!file?.text) fail('ERR_DOCUMENT_EDIT_TARGET')
    const blocks = parseDocument(file.text, '').blocks, index = blocks.findIndex(block => block.key === input.blockKey)
    if (index < 0) fail('ERR_DOCUMENT_CHANGED')
    positions(file.text, blocks[index])
    const snapshot: ParagraphEditSnapshot = { ...input, id: randomUUID(), sourcePath: value.source.path, blockId: blocks[index].id, markdown: blocks[index].source }
    if (plans.size >= 24) plans.delete(plans.keys().next().value!)
    plans.set(snapshot.id, { snapshot, context: value, index })
    return { ...snapshot }
  }
  async function publish(value: Context, side: 'source' | 'zh', text: string | null, blockKey: string | null, beforeKey?: string): Promise<DocumentEditResult> {
    if (side === 'source' && text === null) fail('ERR_DOCUMENT_EDIT_INPUT')
    const targetPath = await options.translationFor(value.source.path)
    if (targetPath !== (value.target?.path ?? null)) fail('ERR_DOCUMENT_CHANGED')
    const sourceAfter = side === 'source' ? text! : value.source.text!, targetAfter = side === 'zh' ? text : value.target?.text ?? null
    const files = [{ snapshot: value.source, after: sourceAfter }, ...(value.target ? [{ snapshot: value.target, after: targetAfter }] : [])]
    const metadata: Array<{ path: string; snapshot: DocumentSnapshot; after: string | null }> = []
    if (value.target && targetAfter !== null) {
      let previous: object = {}
      try { const parsed: unknown = JSON.parse(value.alignment.text ?? '{}'); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) previous = parsed } catch { /* Replace only the derived alignment, not article data. */ }
      const baseline = remapTranslationBaseline(previous, beforeKey && blockKey ? [{ side, beforeKey, afterKey: blockKey }] : [])
      const alignment = { ...previous, ...createTranslationAlignment(sourceAfter, targetAfter), translationBaseline: baseline, sourceFile: basename(value.source.path), targetRelative: relative(dirname(value.source.path), value.target.path).split(sep).join('/') }
      metadata.push({ path: value.alignment.path, snapshot: value.alignment, after: JSON.stringify(alignment, null, 2) })
    } else if (side === 'zh' && text === null) metadata.push({ path: value.alignment.path, snapshot: value.alignment, after: null })
    const result = await transaction.commit({ sourcePath: value.source.path, files, metadata, checks: [value.association, ...(!metadata.length ? [value.alignment] : [])] })
    return { changedFiles: result.changedFiles, sourceIdentity: result.identities[value.source.path], side, blockKey }
  }
  async function save(id: string, markdown: string): Promise<DocumentEditResult> {
    const plan = plans.get(id)
    if (!plan) fail('ERR_DOCUMENT_EDIT_EXPIRED')
    if (typeof markdown !== 'string' || !markdown.trim() || markdown.length > 100_000 || markdown.includes('\0')) fail('ERR_DOCUMENT_EDIT_INPUT')
    const file = plan.snapshot.side === 'source' ? plan.context.source : plan.context.target!
    const before = parseDocument(file.text!, '').blocks, block = before[plan.index]
    if (file.text!.includes('\r\n')) markdown = markdown.replace(/\r?\n/g, '\r\n')
    // A top-level inline declaration is metadata, so omitting it in the editor
    // does not detach existing notes. Nested declarations remain explicit.
    if (block.id && block.kind !== 'code') {
      const declaration = new RegExp(`<!--\\s*block:${block.id}\\s*-->`)
      const inlineDeclaration = new RegExp(`^(?:[ \\t]*(?:[-+*]|\\d+[.)])[ \\t]+(?:\\[[ xX]\\][ \\t]+)?)?<!--\\s*block:${block.id}\\s*-->`)
      if (inlineDeclaration.test(block.source) && !declaration.test(markdown)) {
        const prefix = block.kind === 'listItem' ? /^[ \t]*(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/.exec(markdown)?.[0] : ''
        if (prefix === undefined) fail('ERR_DOCUMENT_EDIT_STRUCTURE')
        markdown = markdown.slice(0, prefix.length) + `<!-- block:${block.id} -->` + markdown.slice(prefix.length)
      }
    }
    const range = positions(file.text!, block), after = file.text!.slice(0, range.start) + markdown + file.text!.slice(range.end)
    const blocks = parseDocument(after, '').blocks
    if (actualIds(before).join('\n') !== actualIds(blocks).join('\n')) fail('ERR_DOCUMENT_EDIT_MARKERS')
    if (blocks.length !== before.length || blocks.some((next, index) => next.id !== before[index].id || next.kind !== before[index].kind || index !== plan.index && next.source !== before[index].source)) fail('ERR_DOCUMENT_EDIT_STRUCTURE')
    const result = await publish(plan.context, plan.snapshot.side, after, blocks[plan.index].key, plan.snapshot.blockKey)
    plans.delete(id)
    return result
  }
  async function revert(sourcePath: string, state: DocumentChangeState, changeId: string): Promise<DocumentEditResult> {
    const value = await context(sourcePath)
    if (value.source.text !== state.current.sourceText || (value.target?.text ?? null) !== state.current.zhText) fail('ERR_DOCUMENT_CHANGED')
    const changes = compareDocumentChanges(state.baseline, state.current), change = changes.find(item => item.id === changeId)
    if (!change) fail('ERR_DOCUMENT_CHANGED')
    const before = change.side === 'source' ? state.baseline.sourceText : state.baseline.zhText
    const current = change.side === 'source' ? value.source.text : value.target?.text
    const count = changes.filter(item => item.side === change.side).length
    const restored = count === 1 && (before === null || current == null) ? before : restoreSingleChange(before ?? '', current ?? '', change, count)
    if (change.side === 'zh' && !value.target) fail('ERR_DOCUMENT_EDIT_TARGET')
    const blocks = parseDocument(restored ?? '', '').blocks
    return publish(value, change.side, restored, blocks.find(block => block.key === change.beforeKey)?.key ?? blocks[0]?.key ?? null, change.kind === 'modified' ? change.afterKey : undefined)
  }
  return { open, save, revert, discard: (id: string) => plans.delete(id), dispose: () => plans.clear() }
}
