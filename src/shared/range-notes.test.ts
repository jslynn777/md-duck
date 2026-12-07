import { describe, expect, it } from 'vitest'
import { parseDocument } from './markdown'
import { reconcileRangeNote, validNoteRange } from './range-notes'
import type { Note } from './types'
describe('notes spanning paragraphs', () => {
  const blocks = parseDocument('<!-- block:a -->\nFirst passage.\n\n<!-- block:b -->\n第二段。', '').blocks
  const note: Note = { id: 'n', blockId: 'a', blockKey: blocks[0].key, quote: 'passage. 第二段', quoteLang: 'source', comment: 'Clarify both', createdAt: '', status: 'open', quoteRange: blocks.map(block => ({ blockId: block.id, blockKey: block.key, quote: block.text })) }
  it('retains one note and all quote fragments when an unrelated paragraph is inserted', () => {
    const next = reconcileRangeNote(note, parseDocument('Intro.\n\n<!-- block:a -->\nFirst passage.\n\n<!-- block:b -->\n第二段。', '').blocks)
    expect(next.status).toBe('open'); expect(next.quoteRange).toHaveLength(2); expect(next.blockId).toBe('a')
  })
  it('flags a changed or missing fragment without silently dropping the review', () => {
    expect(reconcileRangeNote(note, blocks.slice(0, 1))).toMatchObject({ id: 'n', status: 'outdated', blockId: 'a' })
    expect(reconcileRangeNote(note, [])).toMatchObject({ status: 'orphaned' })
    expect(reconcileRangeNote({ ...note, status: 'resolved' }, []).status).toBe('resolved')
    expect(validNoteRange(note.quoteRange)).toBe(true)
    expect(validNoteRange([{ blockId: null, blockKey: 'a', quote: 3 }])).toBe(false)
  })
})
