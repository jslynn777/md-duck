import type { Block, Note, NoteRangeAnchor } from './types'
import { makeQuoteAnchor, normalizeQuoteText, resolveQuoteRange, validQuoteAnchor } from './quote-anchor'
export function validNoteRange(value: unknown): value is NoteRangeAnchor[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 100 && value.every(anchor => anchor && typeof anchor === 'object' &&
    (anchor.blockId === null || typeof anchor.blockId === 'string') && typeof anchor.blockKey === 'string' && typeof anchor.quote === 'string' &&
    (anchor.quoteAnchor === undefined || validQuoteAnchor(anchor.quoteAnchor)))
}
/** Keep a multi-paragraph note as one review item while relocating each fragment. */
export function reconcileRangeNote(note: Note, blocks: Block[]): Note {
  let first: Block | undefined, complete = true
  const quoteRange = note.quoteRange!.map(anchor => {
    const matches = blocks.filter(block => normalizeQuoteText(block.text).includes(normalizeQuoteText(anchor.quote)))
    const block = (anchor.blockId ? blocks.find(block => block.id === anchor.blockId) : undefined)
      ?? blocks.find(block => block.key === anchor.blockKey) ?? (matches.length === 1 ? matches[0] : undefined)
    if (!block) { complete = false; return anchor }
    first ??= block
    const range = resolveQuoteRange(block.text, anchor.quote, anchor.quoteAnchor)
    if (!range) complete = false
    return { ...anchor, blockId: block.id, blockKey: block.key, quoteAnchor: range ? makeQuoteAnchor(block.text, range.start, range.end) : anchor.quoteAnchor }
  })
  return { ...note, quoteRange, blockId: first?.id ?? note.blockId, blockKey: first?.key ?? null,
    status: note.status === 'resolved' ? 'resolved' : !first ? 'orphaned' : complete ? 'open' : 'outdated',
    orphanReason: !first && note.status !== 'resolved' ? 'missing-block' : undefined }
}
