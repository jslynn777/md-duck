import { useEffect, useRef, useState, type RefObject } from 'react'
import type { UiLang } from '../../shared/types'
import { textMatches } from '../../shared/reading-search'
type Hit = { range: Range; element: HTMLElement }
export function DocumentFind({ root, version, ui, onClose }: { root: RefObject<HTMLDivElement | null>; version: string | number; ui: UiLang; onClose: () => void }) {
  const [query, setQuery] = useState(''), [count, setCount] = useState(0), [active, setActive] = useState(0)
  const hits = useRef<Hit[]>([])
  useEffect(() => {
    const list: Hit[] = []
    for (const element of root.current?.querySelectorAll<HTMLElement>('[data-note-text]') ?? []) {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT), nodes: Array<{ node: Text; offset: number }> = []
      let text = '', node: Node | null
      while ((node = walker.nextNode())) { if (node.parentElement?.closest('[data-note-ignore]')) continue; nodes.push({ node: node as Text, offset: text.length }); text += node.textContent ?? '' }
      for (const match of textMatches(text, query)) {
        const start = nodes.findLast(item => item.offset <= match.start), end = nodes.findLast(item => item.offset < match.end)
        if (!start || !end) continue
        const range = document.createRange(); range.setStart(start.node, match.start - start.offset); range.setEnd(end.node, match.end - end.offset)
        list.push({ range, element })
      }
    }
    hits.current = list; setCount(list.length); setActive(0)
    if (typeof Highlight !== 'undefined') CSS.highlights.set('duck-find', new Highlight(...list.map(hit => hit.range)))
    return () => { CSS.highlights?.delete('duck-find'); CSS.highlights?.delete('duck-find-active') }
  }, [query, version, root])
  useEffect(() => {
    const hit = hits.current[active]
    if (!hit) return
    const details = hit.element.closest('details'); if (details) details.open = true
    hit.element.scrollIntoView({ block: 'center', behavior: 'smooth' })
    if (typeof Highlight !== 'undefined') CSS.highlights.set('duck-find-active', new Highlight(hit.range))
  }, [active, count, query, version])
  const step = (offset: number) => { if (count) setActive(value => (value + offset + count) % count) }
  return <div className="document-find" role="search"><input autoFocus value={query} aria-label={ui === 'zh' ? '查找中英文正文' : 'Find in both languages'} placeholder={ui === 'zh' ? '查找中英文正文…' : 'Find in both languages…'} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1) } }}/><output aria-live="polite">{count ? active + 1 : 0} / {count}</output><button className="btn icon ghost" disabled={!count} onClick={() => step(-1)} aria-label={ui === 'zh' ? '上一个' : 'Previous'}>↑</button><button className="btn icon ghost" disabled={!count} onClick={() => step(1)} aria-label={ui === 'zh' ? '下一个' : 'Next'}>↓</button><button className="btn icon ghost" onClick={onClose} aria-label={ui === 'zh' ? '关闭查找' : 'Close find'}>×</button></div>
}
