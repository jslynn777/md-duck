import type { LibraryEntry } from './types'
import type { SpaceSummary } from './spaces'
export type QuickTarget = { kind: 'article' | 'space'; id: string; title: string; detail: string }
export function quickTargets(query: string, articles: LibraryEntry[], spaces: SpaceSummary[]): QuickTarget[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return [...articles.map(article => ({ kind: 'article' as const, id: article.path, title: article.title, detail: article.folder })),
    ...spaces.map(space => ({ kind: 'space' as const, id: space.id, title: space.name, detail: space.root }))]
    .filter(item => words.every(word => `${item.title} ${item.detail} ${item.id}`.toLocaleLowerCase().includes(word)))
    .sort((a, b) => Number(b.title.toLocaleLowerCase().startsWith(query.toLocaleLowerCase())) - Number(a.title.toLocaleLowerCase().startsWith(query.toLocaleLowerCase())))
    .slice(0, 80)
}
export function textMatches(text: string, query: string): Array<{ start: number; end: number }> {
  if (!query.trim()) return []
  // Match original UTF-16 indices, including combining marks and Han characters.
  const pattern = new RegExp(query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  return [...text.matchAll(pattern)].slice(0, 2000).map(match => ({ start: match.index!, end: match.index! + match[0].length }))
}
