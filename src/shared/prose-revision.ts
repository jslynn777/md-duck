import type { Block, Inline } from './types'
import type { DocumentChange } from './document-changes'
import { inlineDiff, type InlineDiffPart } from './inline-diff'
import { parseDocumentCached } from './markdown-cache'

export type ProseRevisionPart = InlineDiffPart & { start: number; end: number }
export type ProseRevision = { before: string; after: string; parts: ProseRevisionPart[] }
const PROSE = new Set<Block['kind']>(['paragraph', 'heading', 'listItem', 'blockquote'])
export function inlineText(nodes: Inline[]): string {
  return nodes.map(node => node.type === 'text' || node.type === 'code' ? node.value : node.type === 'break' ? '\n' : node.type === 'image' ? node.alt : inlineText(node.children)).join('')
}
function hasImage(nodes: Inline[]): boolean { return nodes.some(node => node.type === 'image' || 'children' in node && hasImage(node.children)) }
function simpleProse(block: Block): boolean {
  return PROSE.has(block.kind) && !hasImage(block.inlines ?? []) && (block.items ?? []).every(simpleProse)
}

/** Offsets are in the current block; removed characters never advance quote/search offsets. */
export function proseRevision(before: string, after: string): ProseRevision {
  let offset = 0
  const parts = inlineDiff(before, after).map(part => {
    const start = offset
    if (part.type !== 'delete') offset += part.text.length
    return { ...part, start, end: offset }
  })
  return { before, after, parts }
}

/** Only replace a verified single prose block. Metadata, formatting-only and structural edits stay in a disclosure. */
export function proseRevisionFor(block: Block, change: DocumentChange): ProseRevision | null {
  if (!['modified', 'added'].includes(change.kind) || change.targetKey !== block.key || change.after !== block.source || !simpleProse(block)) return null
  const before = change.before ? parseDocumentCached(change.before).blocks : []
  if (before.length > 1 || before[0] && (!simpleProse(before[0]) || before[0].kind !== block.kind)) return null
  const oldText = before[0]?.text ?? ''
  if (oldText === block.text) return null
  return proseRevision(oldText, block.text)
}

/** A deletion belongs to the following inline node, except at the end of a prose leaf. */
export function sliceProseRevision(revision: ProseRevision, start: number, end: number, includeEnd = false): InlineDiffPart[] {
  const result: InlineDiffPart[] = []
  for (const part of revision.parts) {
    if (part.type === 'delete') {
      if (part.start >= start && (part.start < end || includeEnd && part.start === end)) result.push({ type: part.type, text: part.text })
      continue
    }
    const from = Math.max(start, part.start), to = Math.min(end, part.end)
    if (to > from) result.push({ type: part.type, text: part.text.slice(from - part.start, to - part.start) })
  }
  return result
}
