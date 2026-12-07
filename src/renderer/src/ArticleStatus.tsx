import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle, X } from 'lucide-react'
import type { UiLang } from '../../shared/types'
import './article-status.css'

type Tone = 'quiet' | 'attention' | 'error' | 'progress'
export function ArticleStatusRow({ children, ui }: { children: ReactNode; ui: UiLang }) {
  return <div className="article-status-row" role="group" aria-label={ui === 'zh' ? '文章状态与操作' : 'Article status and actions'} data-note-ignore>{children}</div>
}
export function ArticleStatusChip({ label, detail, tone = 'quiet', onClick, busy, expanded, buttonRef, controls }: {
  label: string; detail?: string; tone?: Tone; onClick: () => void; busy?: boolean; expanded?: boolean; buttonRef?: Ref<HTMLButtonElement>; controls?: string
}) {
  return <button ref={buttonRef} type="button" className={`btn article-status-chip status-${tone}`} title={detail} aria-label={detail ? `${label} · ${detail}` : label}
    aria-haspopup="dialog" aria-expanded={expanded} aria-controls={controls} onClick={onClick}>
    {busy ? <LoaderCircle size={13} className="status-spinner" aria-hidden="true" /> : <span className="article-status-dot" aria-hidden="true" />}
    <span>{label}</span>
  </button>
}
export function ArticleStatusDialog({ open, title, ui, onClose, children, busy = false, id, className = '' }: {
  open: boolean; title: string; ui: UiLang; onClose: () => void; children: ReactNode; busy?: boolean; id?: string; className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null), titleId = useId(), closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    if (!dialog.open) dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [open])
  if (!open) return null
  const close = () => { if (!busy) closeRef.current() }
  const dialog = <dialog ref={ref} id={id} className={`article-status-dialog ${className}`} aria-labelledby={titleId} lang={ui} onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) { const r = event.currentTarget.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close() } }}>
    <header className="article-status-dialog-header"><h2 id={titleId}>{title}</h2><button type="button" className="btn icon" autoFocus disabled={busy} onClick={close} aria-label={ui === 'zh' ? '关闭' : 'Close'}><X size={18} /></button></header>
    <div className="article-status-dialog-body">{children}</div>
  </dialog>
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body)
}
export function ArticleStatusDetails({ label, detail, title, tone, ui, children, busy }: {
  label: string; detail?: string; title?: string; tone?: Tone; ui: UiLang; children: ReactNode; busy?: boolean
}) {
  const [open, setOpen] = useState(false), id = useId()
  return <><ArticleStatusChip label={label} detail={detail} tone={tone} expanded={open} controls={id} onClick={() => setOpen(true)} />
    <ArticleStatusDialog id={id} open={open} title={title ?? label} ui={ui} busy={busy} onClose={() => setOpen(false)}>{children}</ArticleStatusDialog></>
}
