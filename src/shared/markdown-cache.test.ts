import { describe, expect, it, vi } from 'vitest'
import { createMarkdownCache } from './markdown-cache'
import { parseDocument } from './markdown'

describe('bounded reusable Markdown parsing', () => {
  it('shares the same parsed blocks between rendering and language/title consumers', () => {
    const parse = vi.fn(parseDocument), cache = createMarkdownCache(4, 1000, parse)
    const first = cache.parse('Article paragraph.', 'A'), second = cache.parse('Article paragraph.', 'B')
    expect(parse).toHaveBeenCalledTimes(1)
    expect(first.title).toBe('A'); expect(second.title).toBe('B')
    expect(first.blocks).toBe(second.blocks)
    expect(cache.parse('Article paragraph.', 'A')).toBe(first)
  })

  it('invalidates edited text while keeping a recently used prior article cached', () => {
    const parse = vi.fn(parseDocument), cache = createMarkdownCache(2, 1000, parse)
    const old = cache.parse('# Original')
    cache.parse('# Other')
    expect(cache.parse('# Original')).toBe(old)
    const changed = cache.parse('# Changed')
    expect(changed.title).toBe('Changed')
    expect(cache.parse('# Original')).toBe(old)
    expect(parse).toHaveBeenCalledTimes(3)
    cache.parse('# Other')
    expect(parse).toHaveBeenCalledTimes(4)
  })

  it('bounds retained text and avoids retaining a single oversized document', () => {
    const parse = vi.fn(parseDocument), cache = createMarkdownCache(10, 20, parse)
    cache.parse('12345678901'); cache.parse('abcdefghijk')
    expect(cache.size).toBe(1)
    const long = 'Very large document '.repeat(10)
    cache.parse(long); cache.parse(long)
    expect(cache.size).toBe(1)
    expect(parse).toHaveBeenCalledTimes(4)
    cache.clear(); expect(cache.size).toBe(0)
  })
})
