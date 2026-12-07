import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { InlineDiff } from './InlineDiff'
import { documentEditError } from './document-edit-errors'

describe('revision presentation', () => {
  it('renders semantic deletions and insertions while escaping untrusted article markup', () => {
    const html = renderToStaticMarkup(createElement(InlineDiff, { before: 'Old <script>x</script> 文本', after: 'New <script>x</script> 文字' }))
    expect(html).toContain('<del class="revision-delete" data-note-ignore="true" aria-hidden="true">Old</del>')
    expect(html).toContain('<ins class="revision-insert">New</ins>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).toContain('<del class="revision-delete" data-note-ignore="true" aria-hidden="true">本</del>')
  })
  it('explains a concurrent-file conflict and preserved recovery data in both languages', () => {
    expect(documentEditError(Error('ERR_DOCUMENT_CONFLICT'), 'zh')).toContain('草稿仍保留')
    expect(documentEditError(Error('ERR_DOCUMENT_RECOVERY_REQUIRED'), 'en')).toContain('not overwritten')
  })
})
