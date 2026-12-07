import { describe, expect, it } from 'vitest'
import { applyMarkdownResults, assertTranslationStructure, createMarkdownBatches, markdownTranslationMessages, parseMarkdownResult, renderMarkdownSegment, validateMarkdownResult } from './translation-markdown'

describe('paragraph Markdown translation', () => {
  it('keeps one full soft-wrapped paragraph and naturally reorders formatting, code and links', () => {
    const source = 'Read **these details** with *care* and\nuse `npm run build` at [our guide](https://example.com "Guide").'
    const batches = createMarkdownBatches(source)
    expect(batches).toHaveLength(1)
    expect(batches[0].segments).toHaveLength(1)
    expect(batches[0].segments[0].text).toBe('Read <b1>these details</b1> with <i2>care</i2> and use <c3/> at <a4>our guide</a4>.')
    const results = parseMarkdownResult(JSON.stringify({ translations: [{ id: 's0', text: '在<a4>指南</a4>中运行 <c3/>，<i2>仔细</i2>阅读<b1>这些细节</b1>。' }] }), batches[0])
    const output = applyMarkdownResults(source, batches, [results])
    expect(output).toBe('在[指南](https://example.com "Guide")中运行 `npm run build`，*仔细*阅读**这些细节**。')
    expect(() => assertTranslationStructure(source, output)).not.toThrow()
  })
  it('translates YAML title/description and image alt while preserving other metadata and image paths', () => {
    const source = '---\ntitle: "Original"\ndescription: >\n  Long text\n  next line\nslug: fixed-slug\n---\n\n![Product photo](./assets/a.png "Caption")'
    const batches = createMarkdownBatches(source)
    const results = batches.map(batch => validateMarkdownResult(batch.segments.map(segment => ({ id: segment.id, text: segment.kind === 'metadata' ? (segment.id === 'meta:title' ? '标题: "副标题"' : '完整说明') : '<img1>产品[正面]</img1>' })), batch))
    const output = applyMarkdownResults(source, batches, results)
    expect(output).toContain('title: "标题: \\"副标题\\""'.replaceAll('\\\\', '\\'))
    expect(output).toContain('description: "完整说明"')
    expect(output).toContain('slug: fixed-slug')
    expect(output).toContain('![产品\\[正面\\]](./assets/a.png "Caption")')
    expect(() => assertTranslationStructure(source, output)).not.toThrow()
  })
  it('keeps ordinary punctuation readable and escapes only syntax that would create new structure', () => {
    const segment = createMarkdownBatches('Original paragraph.')[0].segments[0]
    expect(renderMarkdownSegment(segment, '你好，成本为 (12.5) 元；范围 1–3，A/B。')).toBe('你好，成本为 (12.5) 元；范围 1–3，A/B。')
    const output = renderMarkdownSegment(segment, '文字 [新链接](url) **新格式** <script>x</script>')
    expect(() => assertTranslationStructure('Original paragraph.', output)).not.toThrow()
  })
  it('accepts empty fields as no-op prose and handles reordered response IDs', () => {
    const batch = createMarkdownBatches('# Heading\n\nParagraph.')[0]
    const result = validateMarkdownResult([{ id: 's1', text: '' }, { id: 's0', text: '标题' }], batch)
    expect(applyMarkdownResults('# Heading\n\nParagraph.', [batch], [result])).toBe('# 标题\n\nParagraph.')
  })
  it.each(['<b1>遗漏', '<b1>重复</b1><b1>重复</b1>', '<b9>未知</b9>', '丢失标签', '<b1/><i2>错误</i2>', '<b1><i2>交错</b1></i2>'])('rejects malformed or lost placeholder tags: %s', text => {
    const batch = createMarkdownBatches('**Bold** and *italic*.')[0]
    expect(() => parseMarkdownResult(JSON.stringify({ translations: [{ id: 's0', text }] }), batch)).toThrow('ERR_TRANSLATION_BAD_RESPONSE')
  })
  it('batches by section and passes article title and preceding context without fragmenting paragraphs', () => {
    const batches = createMarkdownBatches('# Article\n\nThe first paragraph.\n\n## Section\n\nThe next paragraph.')
    expect(batches).toHaveLength(2)
    expect(batches[1].segments).toHaveLength(2)
    const sent = JSON.parse(markdownTranslationMessages(batches[1])[1].content)
    expect(sent.title).toBe('Article')
    expect(sent.previousContext).toContain('The first paragraph.')
  })
})
