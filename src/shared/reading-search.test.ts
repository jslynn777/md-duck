import { describe, expect, it } from 'vitest'
import { quickTargets, textMatches } from './reading-search'
import type { SpaceSummary } from './spaces'
describe('reader search and quick switch', () => {
  it('finds Chinese and English with literal punctuation and original offsets', () => {
    expect(textMatches('English 中文 English', 'english')).toEqual([{ start: 0, end: 7 }, { start: 11, end: 18 }])
    expect(textMatches('中文中文', '中文')).toHaveLength(2)
    expect(textMatches('a+b a.b', 'a+b')).toEqual([{ start: 0, end: 3 }])
    expect(textMatches('anything', ' ')).toEqual([])
  })
  it('searches titles, paths and spaces without losing target identity', () => {
    const results = quickTargets('series', [{ path: '/articles/series/a.md', title: 'Fabric details', folder: 'series', zhPath: null }], [{ id: 'space-a', name: 'Series project', root: '/series' } as SpaceSummary])
    expect(results.map(result => result.kind)).toEqual(['space', 'article'])
    expect(results[1].id).toBe('/articles/series/a.md')
    expect(quickTargets('missing', [], [])).toEqual([])
  })
})
