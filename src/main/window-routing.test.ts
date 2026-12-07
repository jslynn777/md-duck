import { describe, expect, it } from 'vitest'
import { articleWindowTarget, fileWindowTarget, hasOtherReaderWindows, readerWindowTitle } from './window-routing'
import type { SpaceRecord } from '../shared/spaces'

const space = (id: string, root: string): SpaceRecord => ({ id, root, name: id, createdAt: '', lastOpenedAt: '' })
describe('native file windows', () => {
  it('routes an unrelated file to a temporary window without mutating or adding registry records', () => {
    const registry = Object.freeze([Object.freeze(space('series', '/work/series'))])
    expect(fileWindowTarget('/Users/me/Downloads/draft.md', registry, 'darwin')).toEqual({ kind: 'temporary', file: '/Users/me/Downloads/draft.md' })
    expect(registry).toEqual([space('series', '/work/series')])
  })
  it('reuses a matching space while respecting directory boundaries and Windows case rules', () => {
    expect(fileWindowTarget('/work/series/sub/article.md', [space('s', '/work/series')], 'darwin')).toMatchObject({ kind: 'space', spaceId: 's' })
    expect(fileWindowTarget('/work/series-other/article.md', [space('s', '/work/series')], 'darwin').kind).toBe('temporary')
    expect(fileWindowTarget('c:\\SERIES\\sub\\article.MD', [space('s', 'C:\\series')], 'win32')).toMatchObject({ kind: 'space', spaceId: 's' })
    expect(fileWindowTarget('D:\\series\\article.md', [space('s', 'C:\\series')], 'win32').kind).toBe('temporary')
  })
  it('rejects relative, non-Markdown and control-character paths', () => {
    for (const path of ['article.md', '/work/a.txt', '/work/a\n.md']) expect(() => fileWindowTarget(path, [], 'darwin')).toThrow('ERR_ONLY_MD')
  })
  it('identifies individual articles and protects spaces with other live views', () => {
    expect(readerWindowTitle('Article A', 'Series')).toBe('Article A — Series')
    expect(readerWindowTitle(undefined, 'Series')).toBe('Series — MD Duck')
    expect(readerWindowTitle('Draft\nTitle', undefined)).toBe('Draft Title — MD Duck')
    expect(hasOtherReaderWindows([1, 2], 1)).toBe(true)
    expect(hasOtherReaderWindows([1], 1)).toBe(false)
    expect(hasOtherReaderWindows([2], 1)).toBe(true)
    expect(hasOtherReaderWindows([], 1)).toBe(false)
  })
  it('focuses an already open article without replacing it, preferring the requesting reader', () => {
    const views = [{ id: 1, openPath: '/series/article.md' }, { id: 2, openPath: '/series/article.md' }]
    expect(articleWindowTarget('/series/article.md', views, 2)).toEqual({ action: 'focus', windowId: 2 })
    expect(articleWindowTarget('/series/article.md', views, 3)).toEqual({ action: 'focus', windowId: 1 })
    expect(articleWindowTarget('/series/article.md', views)).toEqual({ action: 'focus', windowId: 1 })
  })
  it('allows only the prepared originating reader to replace its own article', () => {
    const views = [{ id: 1, openPath: '/series/a.md' }, { id: 2, openPath: '/series/b.md' }]
    expect(articleWindowTarget('/series/c.md', views, 1)).toEqual({ action: 'replace', windowId: 1 })
    expect(articleWindowTarget('/series/b.md', views, 1)).toEqual({ action: 'focus', windowId: 2 })
    expect(articleWindowTarget('/series/c.md', views, 3)).toEqual({ action: 'create' })
    expect(views[1].openPath).toBe('/series/b.md')
  })
  it('always creates a separate reader for an external AI target unless that exact article is open', () => {
    expect(articleWindowTarget('/series/target.md', [{ id: 1, openPath: '/series/editing.md' }])).toEqual({ action: 'create' })
    expect(articleWindowTarget('/series/target.md', [{ id: 1, openPath: null }])).toEqual({ action: 'create' })
    expect(articleWindowTarget('/series/target.md', [])).toEqual({ action: 'create' })
  })
  it('keeps a promoted temporary article in its own reader and respects Windows path identity', () => {
    const views = [{ id: 1, openPath: 'C:\\Series\\other.md' }, { id: 2, openPath: 'C:\\Series\\promoted.md' }]
    expect(articleWindowTarget('c:\\series\\PROMOTED.md', views, 2, 'win32')).toEqual({ action: 'focus', windowId: 2 })
    expect(articleWindowTarget('c:\\series\\new.md', views, 2, 'win32')).toEqual({ action: 'replace', windowId: 2 })
    expect(articleWindowTarget('c:\\series\\other.md', views, undefined, 'win32')).toEqual({ action: 'focus', windowId: 1 })
  })
})
