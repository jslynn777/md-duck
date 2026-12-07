import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Languages, MessageSquareText, Sparkles, X } from 'lucide-react'
import type { UiLang } from '@shared/types'
import { DEFAULT_WORK_DRAWER_WIDTH, WORK_DRAWER_WIDTH_KEY, drawerWidthBounds, fitDrawerWidth, keyboardDrawerWidth, preferredDrawerWidth } from './work-drawer-width'

export type WorkDrawerTab = 'notes' | 'ai' | 'words'
type Props = {
  active: WorkDrawerTab | null
  ui: UiLang
  notes: ReactNode
  ai: ReactNode
  words: ReactNode
  noteCount: number
  wordCount: number
  available: Record<WorkDrawerTab, boolean>
  onTab: (tab: WorkDrawerTab) => void
  onClose: () => void
  onBeforeResize: () => void
  onAfterResize: () => void
}

/** One persistent shell keeps task drafts and tab state intact when it is closed. */
export function WorkDrawer({ active, ui, notes, ai, words, noteCount, wordCount, available, onTab, onClose, onBeforeResize, onAfterResize }: Props) {
  const id = useId(), root = useRef<HTMLElement>(null), tabs = useRef<HTMLDivElement>(null)
  const [preferred, setPreferred] = useState(() => { try { return preferredDrawerWidth(localStorage.getItem(WORK_DRAWER_WIDTH_KEY)) } catch { return DEFAULT_WORK_DRAWER_WIDTH } })
  const [availableWidth, setAvailableWidth] = useState(window.innerWidth)
  const [visited, setVisited] = useState<Set<WorkDrawerTab>>(() => new Set(active ? [active] : []))
  const [resizing, setResizing] = useState(false)
  const width = fitDrawerWidth(preferred, availableWidth), bounds = drawerWidthBounds(availableWidth)
  const drag = useRef<{ startX: number; width: number } | null>(null), frame = useRef(0), pendingWidth = useRef<number | null>(null)
  const geometry = useRef({ active, availableWidth, width })
  geometry.current = { active, availableWidth, width }
  const callbacks = useRef({ onBeforeResize, onAfterResize })
  callbacks.current = { onBeforeResize, onAfterResize }
  const zh = ui === 'zh'
  const choices = [
    { id: 'notes' as const, label: zh ? '批注' : 'Notes', icon: MessageSquareText, count: noteCount },
    { id: 'ai' as const, label: zh ? 'AI 任务' : 'AI', icon: Sparkles, count: 0 },
    { id: 'words' as const, label: zh ? '单词' : 'Words', icon: Languages, count: wordCount }
  ]
  useEffect(() => { if (active) setVisited(current => current.has(active) ? current : new Set([...current, active])) }, [active])
  useLayoutEffect(() => {
    const parent = root.current?.parentElement
    if (!parent) return
    const measure = () => {
      const sidebar = parent.querySelector<HTMLElement>(':scope > .sidebar')
      const next = parent.getBoundingClientRect().width - (sidebar?.getBoundingClientRect().width ?? 0)
      setAvailableWidth(current => current === next ? current : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    const sidebar = parent.querySelector<HTMLElement>(':scope > .sidebar')
    if (sidebar) observer.observe(sidebar)
    return () => observer.disconnect()
  }, [active !== null])
  useLayoutEffect(() => { if (geometry.current.active) callbacks.current.onAfterResize() }, [width])
  useEffect(() => {
    const storage = (event: StorageEvent) => {
      if (event.key !== WORK_DRAWER_WIDTH_KEY) return
      const next = preferredDrawerWidth(event.newValue), current = geometry.current
      if (current.active && fitDrawerWidth(next, current.availableWidth) !== current.width) callbacks.current.onBeforeResize()
      setPreferred(next)
    }
    window.addEventListener('storage', storage)
    return () => { window.removeEventListener('storage', storage); cancelAnimationFrame(frame.current) }
  }, [])
  function changeWidth(next: number, persist = true) {
    if (fitDrawerWidth(next, availableWidth) !== width) callbacks.current.onBeforeResize()
    setPreferred(next)
    if (persist) { try { localStorage.setItem(WORK_DRAWER_WIDTH_KEY, String(preferredDrawerWidth(next))) } catch { /* Reading remains available with storage blocked. */ } }
  }
  function finishDrag() {
    if (!drag.current) return
    drag.current = null
    cancelAnimationFrame(frame.current); frame.current = 0
    if (pendingWidth.current !== null) changeWidth(pendingWidth.current)
    pendingWidth.current = null
    setResizing(false)
  }
  return <aside ref={root} className={`work-drawer${resizing ? ' is-resizing' : ''}`} hidden={!active} style={{ width }} aria-label={zh ? '阅读工作栏' : 'Reading workspace'} onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !(event.target as HTMLElement).closest('dialog')) { event.preventDefault(); event.stopPropagation(); onClose() }
  }}>
    <div className="work-drawer-resize" role="separator" aria-orientation="vertical" tabIndex={active ? 0 : -1}
      aria-label={zh ? '调整工作栏宽度' : 'Resize work drawer'} aria-valuemin={bounds.min} aria-valuemax={bounds.max} aria-valuenow={width}
      aria-valuetext={zh ? `${width} 像素` : `${width} pixels`} title={zh ? '拖动调宽；方向键微调，Shift 加速' : 'Drag to resize; arrow keys adjust, Shift for larger steps'}
      onDoubleClick={() => changeWidth(DEFAULT_WORK_DRAWER_WIDTH)}
      onKeyDown={event => { const next = keyboardDrawerWidth(width, event.key, availableWidth, event.shiftKey); if (next !== null) { event.preventDefault(); changeWidth(next) } }}
      onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); drag.current = { startX: event.clientX, width }; setResizing(true) }}
      onPointerMove={event => { if (!drag.current) return; pendingWidth.current = Math.max(bounds.min, Math.min(bounds.max, Math.round(drag.current.width + drag.current.startX - event.clientX))); if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; if (pendingWidth.current !== null) changeWidth(pendingWidth.current, false) }) }}
      onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag} />
    <header className="work-drawer-header">
      <div ref={tabs} className="work-drawer-tabs" role="tablist" aria-label={zh ? '阅读工具' : 'Reading tools'} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        const enabled = choices.filter(choice => available[choice.id]), at = enabled.findIndex(choice => choice.id === active)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1 : (at + (event.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length
        const target = enabled[next]; if (!target) return
        event.preventDefault(); onTab(target.id); tabs.current?.querySelector<HTMLButtonElement>(`[data-tab="${target.id}"]`)?.focus()
      }}>
        {choices.map(({ id: tab, label, icon: Icon, count }) => <button type="button" key={tab} id={`${id}-${tab}`} data-tab={tab} role="tab" aria-selected={active === tab} aria-controls={`${id}-${tab}-panel`} tabIndex={active === tab ? 0 : -1} disabled={!available[tab]} onClick={() => onTab(tab)}>
          <Icon size={15} /><span>{label}</span>{count > 0 && <span className="work-drawer-count">{count}</span>}
        </button>)}
      </div>
      <button type="button" className="btn icon ghost work-drawer-close" onClick={onClose} aria-label={zh ? '收起工作栏' : 'Close work drawer'} title={zh ? '收起工作栏' : 'Close work drawer'}><X size={16} /></button>
    </header>
    {choices.map(({ id: tab }) => <div key={tab} className="work-drawer-content" id={`${id}-${tab}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} hidden={active !== tab}>
      {tab === 'ai' ? ai : active === tab || visited.has(tab) ? tab === 'notes' ? notes : words : null}
    </div>)}
  </aside>
}
