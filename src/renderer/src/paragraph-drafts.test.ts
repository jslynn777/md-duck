import { describe, expect, it } from 'vitest'
import { discardParagraphDraft, loadParagraphDraft, saveParagraphDraft } from './paragraph-drafts'
const target = { sourcePath: '/space/article.md', side: 'source' as const, blockKey: 'id:paragraph' }
function storage() { const values = new Map<string, string>(); return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } } }
describe('durable local paragraph drafts', () => {
  it('retains the original snapshot and isolates article, language and block', () => {
    const store = storage()
    expect(saveParagraphDraft(store, target, 'Original.', 'Draft.')).toBe(true)
    expect(loadParagraphDraft(store, target)).toMatchObject({ version: 1, original: 'Original.', text: 'Draft.' })
    expect(loadParagraphDraft(store, { ...target, side: 'zh' })).toBeNull()
    expect(loadParagraphDraft(store, { ...target, sourcePath: '/other/article.md' })).toBeNull()
    expect(loadParagraphDraft(store, { ...target, blockKey: 'id:other' })).toBeNull()
    expect(discardParagraphDraft(store, target)).toBe(true)
    expect(loadParagraphDraft(store, target)).toBeNull()
  })
  it('reports a storage failure without pretending the draft was persisted', () => {
    const store = storage()
    store.setItem = () => { throw Error('quota') }
    expect(saveParagraphDraft(store, target, 'Original.', 'Draft.')).toBe(false)
    expect(saveParagraphDraft(storage(), target, '', 'x'.repeat(100_001))).toBe(false)
  })
  it('ignores corrupt stored records without overwriting them', () => {
    const store = { getItem: () => '{invalid', setItem: () => { throw Error('unexpected') }, removeItem: () => { throw Error('unexpected') } }
    expect(loadParagraphDraft(store, target)).toBeNull()
  })
})
