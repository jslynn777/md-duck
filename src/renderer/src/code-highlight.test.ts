import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { codeLanguage, highlightCode } from './code-highlight'
import { CodeBlock } from './CodeBlock'
vi.mock('./i18n', () => ({ useUi: () => 'zh' }))

describe('lightweight code presentation', () => {
  it.each([
    ['ts', 'const greeting: string = "你好"; // retained\nreturn 12.5;'],
    ['python', 'def hello():\n\tprint("hi") # greeting\n    return None'],
    ['json', '{\n  "key": "<script>bad()</script>",\n  "count": 3\n}'],
    ['bash', '#!/bin/bash\nprintf "%s" "$VALUE"\n'],
    ['html', '<!-- note --><div class="box">Text & more</div>'],
    ['css', '.box { color: red; padding: 12px; /* test */ }'],
    ['sql', 'SELECT name FROM articles WHERE published = true; -- note\n'],
    ['yaml', 'title: "A title"\ncount: 2\n# comment\n']
  ])('keeps every byte of %s code, including Unicode, whitespace and punctuation', (language, source) => {
    const tokens = highlightCode(source, language)
    expect(tokens.map(token => token.text).join('')).toBe(source)
    expect(tokens.some(token => token.kind)).toBe(true)
  })
  it('recognizes aliases and avoids treating unknown languages or huge documents as executable markup', () => {
    expect(codeLanguage('TSX')).toBe('typescript')
    expect(codeLanguage(' yml ')).toBe('yaml')
    const source = '<script>unsafe</script>'
    expect(highlightCode(source, 'unknown')).toEqual([{text:source}])
    const large = 'const a = 1;\n'.repeat(15_000)
    expect(highlightCode(large, 'js')).toEqual([{text:large}])
  })
  it('separates JSON properties, strings and numeric literals', () => {
    const tokens = highlightCode('{"name": "Alice", "count": 12}', 'json')
    expect(tokens.find(token => token.text === '"name"')?.kind).toBe('property')
    expect(tokens.find(token => token.text === '"Alice"')?.kind).toBe('string')
    expect(tokens.find(token => token.text === '12')?.kind).toBe('number')
  })
  it('renders escaped code with language and a copy action outside note text', () => {
    const html = renderToStaticMarkup(createElement(CodeBlock, {code:'const x = "<img onerror=alert(1)>";', language:'js'}))
    expect(html).toContain('code-language">js')
    expect(html).toContain('aria-label="复制代码"')
    expect(html).toMatch(/<pre[^>]*data-note-text="true"/)
    expect(html).toContain('data-note-ignore="true"')
    expect(html).toContain('syntax-keyword')
    expect(html).toContain('&lt;img')
    expect(html).not.toContain('<img')
  })
})
