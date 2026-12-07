import { describe, expect, it } from 'vitest'
import { parseDocument } from './markdown'
import { compareDocumentChanges } from './document-changes'
import { inlineText, proseRevision, proseRevisionFor, sliceProseRevision } from './prose-revision'

function prepare(before: string, after: string) {
  const block = parseDocument(after, '').blocks[0]
  const change = compareDocumentChanges({ sourceText: before, zhText: null }, { sourceText: after, zhText: null })[0]
  return { block, change, revision: proseRevisionFor(block, change) }
}

describe('in-place prose revisions', () => {
  it.each([
    ['A **red** [ribbon](https://example.com).', 'A **blue** [ribbon](https://example.com).'],
    ['# Old heading', '# New heading'],
    ['- First\n  - Old child', '- First\n  - New child'],
    ['> 原来这段很短。', '> 现在这段增加细节。']
  ])('uses clean visible prose rather than showing Markdown: %s', (before, after) => {
    const { block, revision } = prepare(before, after)
    expect(revision).not.toBeNull()
    expect(revision!.after).toBe(block.text)
    expect(revision!.parts.filter(part => part.type !== 'delete').map(part => part.text).join('')).toBe(block.text)
    expect(revision!.parts.filter(part => part.type === 'delete').length).toBeGreaterThan(0)
    expect(revision!.before).not.toMatch(/(?:\*\*|https:\/\/|^# |^> |^- )/)
  })

  it('does not advance current-text positions for deleted words or duplicate boundary deletions', () => {
    const revision = proseRevision('Old title with end.', 'New title.')
    const first = sliceProseRevision(revision, 0, 4)
    const last = sliceProseRevision(revision, 4, revision.after.length, true)
    expect([...first, ...last].filter(part => part.type !== 'delete').map(part => part.text).join('')).toBe('New title.')
    expect([...first, ...last].filter(part => part.type === 'delete').map(part => part.text).join('')).toBe(revision.parts.filter(part => part.type === 'delete').map(part => part.text).join(''))
  })

  it('preserves leading/trailing removal and whitespace for quote offsets', () => {
    const revision = proseRevision('old A  sentence old', 'A  sentence')
    const parts = sliceProseRevision(revision, 0, revision.after.length, true)
    expect(parts.filter(part => part.type !== 'delete').map(part => part.text).join('')).toBe('A  sentence')
    expect(parts[0].type).toBe('delete')
    expect(parts.at(-1)?.type).toBe('delete')
  })

  it('leaves code, tables, images, metadata and formatting-only changes to a disclosure', () => {
    const pairs = [
      ['```js\nx=1\n```', '```js\nx=2\n```'],
      ['| A |\n| - |\n| 1 |', '| A |\n| - |\n| 2 |'],
      ['A ![old](a.png) picture.', 'A ![new](b.png) picture.'],
      ['A **word**.', 'A *word*.'],
      ['---\ntitle: old\n---\n\nText.', '---\ntitle: new\n---\n\nText.'],
      ['> Text\n>\n> ```js\n> old\n> ```', '> Text\n>\n> ```js\n> new\n> ```']
    ]
    for (const [before, after] of pairs) expect(prepare(before, after).revision).toBeNull()
  })

  it('projects actual rich inline content including breaks and code', () => {
    const block = parseDocument('A **bold** *word* [link](https://example.com) `code`  \nnext.', '').blocks[0]
    expect(inlineText(block.inlines!)).toBe(block.text)
  })
})
