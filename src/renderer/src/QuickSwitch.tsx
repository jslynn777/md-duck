import { useEffect, useMemo, useRef, useState } from 'react'
import type { LibraryEntry, UiLang } from '../../shared/types'
import type { SpaceSummary } from '../../shared/spaces'
import { quickTargets, type QuickTarget } from '../../shared/reading-search'
import { newWindowRequested, newWindowShortcut } from './window-actions'
export function QuickSwitch({ articles, spaces, ui, onChoose, onClose }: { articles: LibraryEntry[]; spaces: SpaceSummary[]; ui: UiLang; onChoose: (target: QuickTarget, newWindow?: boolean) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState(''), [active, setActive] = useState(0)
  const items = useMemo(() => quickTargets(query, articles, spaces), [query, articles, spaces])
  useEffect(() => { ref.current?.showModal() }, [])
  useEffect(() => { ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [active])
  return <dialog ref={ref} className="pairing-dialog quick-switch" onCancel={event => { event.preventDefault(); onClose() }} aria-label={ui === 'zh' ? '快速切换文章或空间' : 'Switch article or space'}>
    <header className="pairing-dialog-heading"><input autoFocus value={query} role="combobox" aria-expanded="true" aria-controls="quick-targets" aria-activedescendant={items[active] ? `quick-target-${active}` : undefined} placeholder={ui === 'zh' ? '搜索文章或空间…' : 'Find an article or space…'} onChange={event => { setQuery(event.target.value); setActive(0) }} onKeyDown={event => {
      if (event.nativeEvent?.isComposing || event.keyCode === 229) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive(current => Math.max(0, Math.min(items.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)))) }
      if (event.key === 'Enter' && items[active]) { event.preventDefault(); onChoose(items[active], newWindowRequested(event, window.api.platform)); onClose() }
    }}/><button className="btn icon ghost" onClick={onClose} aria-label={ui === 'zh' ? '关闭' : 'Close'}>×</button></header>
    <div className="pairing-dialog-body" role="listbox" id="quick-targets">{items.map((item, index) => <button className="quick-target" role="option" aria-selected={active === index} id={`quick-target-${index}`} key={`${item.kind}:${item.id}`} onClick={event => { onChoose(item, newWindowRequested(event, window.api.platform)); onClose() }}><span>{item.title}</span><small>{item.kind === 'space' ? (ui === 'zh' ? '空间' : 'Space') : (ui === 'zh' ? '文章' : 'Article')} · {item.detail}</small></button>)}{!items.length && <p>{ui === 'zh' ? '没有找到匹配结果' : 'No matches'}</p>}</div>
    <footer className="quick-switch-footer"><span>{ui === 'zh' ? 'Enter 打开' : 'Enter to open'}</span><span><kbd>{newWindowShortcut(window.api.platform)}</kbd> {ui === 'zh' ? '新窗口打开' : 'open in new window'}</span></footer>
  </dialog>
}
