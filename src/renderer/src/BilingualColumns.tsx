import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { UiLang } from '../../shared/types'
import './bilingual-reading.css'

type Landmark = { top: number; level: number }
/** Interpolate within matching heading sections, otherwise use whole-column progress. */
export function linkedScrollPosition(top: number, maximum: number, targetMaximum: number, headings: Landmark[] = [], targets: Landmark[] = []): number {
  if (maximum <= 0 || targetMaximum <= 0) return 0
  const position = Math.max(0, Math.min(maximum, top))
  if (headings.length && headings.length === targets.length && headings.every((h, i) => h.level === targets[i].level)) {
    const from = [0, ...headings.map(h => Math.max(0, Math.min(maximum, h.top))), maximum]
    const to = [0, ...targets.map(h => Math.max(0, Math.min(targetMaximum, h.top))), targetMaximum]
    for (let i = 0; i < from.length - 1; i++) {
      if (position >= from[i] && position <= from[i + 1] && from[i + 1] > from[i]) return to[i] + (position - from[i]) / (from[i + 1] - from[i]) * (to[i + 1] - to[i])
    }
  }
  return position / maximum * targetMaximum
}

export function BilingualColumns({ source, translation, sourceLabel, translationLabel, ui }: { source: ReactNode; translation: ReactNode; sourceLabel: string; translationLabel: string; ui: UiLang }) {
  const left = useRef<HTMLDivElement>(null), right = useRef<HTMLDivElement>(null)
  const frame = useRef(0), driven = useRef<HTMLElement | null>(null)
  const [linked, setLinked] = useState(true)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  const sync = (origin: HTMLDivElement, target: HTMLDivElement | null) => {
    if (!linked || !target) return
    if (driven.current === origin) { driven.current = null; return }
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const landmarks = (container: HTMLElement): Landmark[] => [...container.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')].map(h => ({ top: h.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop, level: Number(h.tagName.slice(1)) }))
      const next = linkedScrollPosition(origin.scrollTop, origin.scrollHeight - origin.clientHeight, target.scrollHeight - target.clientHeight, landmarks(origin), landmarks(target))
      if (Math.abs(target.scrollTop - next) > 1) { driven.current = target; target.scrollTop = next }
    })
  }
  return <section className="independent-reading" aria-label={ui === 'zh' ? '独立双栏阅读' : 'Independent reading columns'}>
    <div className="independent-controls"><label><input type="checkbox" checked={linked} onChange={e => { setLinked(e.target.checked); driven.current = null }} />{ui === 'zh' ? '按章节与进度联动' : 'Link section and reading progress'}</label></div>
    <div className="cols independent-cols">
      <div ref={left} className="col prose independent-scroll" tabIndex={0} role="region" aria-label={sourceLabel} data-reading-column="source" onWheel={() => { driven.current = null }} onScroll={e => sync(e.currentTarget, right.current)}><span className="lang-badge">{sourceLabel}</span>{source}</div>
      <div ref={right} className="col prose independent-scroll" tabIndex={0} role="region" aria-label={translationLabel} data-reading-column="zh" onWheel={() => { driven.current = null }} onScroll={e => sync(e.currentTarget, left.current)}><span className="lang-badge">{translationLabel}</span>{translation}</div>
    </div>
  </section>
}

export function RevealTranslation({ children, revealAll, label }: { children: ReactNode; revealAll: boolean; label: string }) {
  const [hovered, setHovered] = useState(false), [pinned, setPinned] = useState(false)
  const details = useRef<HTMLDetailsElement>(null)
  useLayoutEffect(() => {
    const element = details.current
    // Register before the parent's pending article jump runs; keep a located
    // passage visible after React updates its highlighting or reading mode.
    const reveal = () => setPinned(true)
    element?.addEventListener('duck:reveal-translation', reveal)
    return () => element?.removeEventListener('duck:reveal-translation', reveal)
  }, [])
  return <details ref={details} className="pair-translation" open={revealAll || hovered || pinned}
    onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
    onFocus={() => setHovered(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setHovered(false) }}>
    <summary onClick={e => { e.preventDefault(); setPinned(value => !value) }}>{label}</summary><div>{children}</div>
  </details>
}
