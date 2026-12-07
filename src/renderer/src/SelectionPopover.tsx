import { memo, useLayoutEffect, useRef, useState } from 'react'
import { Languages, LoaderCircle as Loader2, MessageSquarePlus, Volume2 } from 'lucide-react'
import type { Popover } from './types'
import { useT } from './i18n'
import { supportsEnglishTools, useReadingLanguage } from './reading-languages'
import { isLatin } from './blocks'
import { selectionPosition, type SelectionRect } from './selection-position'

function SelectionPopoverView({
  pop,
  comment,
  onComment,
  draftPersisted,
  noteSaving,
  noteError,
  onDiscardDraft,
  hasKey,
  onTranslate,
  onDetail,
  onAnnotate,
  onSpeak,
  onSaveNote,
  onClose,
  onSettings,
  onRestore,
  restoring
}: {
  pop: Popover
  comment: string
  onComment: (comment: string) => void
  draftPersisted: boolean
  noteSaving: boolean
  noteError: string
  onDiscardDraft: () => void
  hasKey: boolean
  onTranslate: () => void
  onDetail: () => void
  onAnnotate: () => void
  onSpeak: () => void
  onSaveNote: (comment: string) => void
  onClose: () => void
  onSettings: () => void
  onRestore?: () => void
  restoring?: boolean
}) {
  const tr = useT()
  const { tag } = useReadingLanguage(pop.lang)
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: 12, top: 64 })
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const place = () => {
      const size = element.getBoundingClientRect()
      const anchor = pop.anchor ?? { left: pop.x - size.width / 2, right: pop.x, top: pop.y - 8, bottom: pop.y - 8 }
      const top = (document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0) + 8
      const occupied: SelectionRect[] = []
      if (pop.mode === 'menu') {
        for (const text of document.querySelectorAll('.reader .text, .reader pre, .reader table, .reader img')) {
          const bounds = text.getBoundingClientRect()
          if (bounds.bottom < top || bounds.top > window.innerHeight) continue
          if (text.matches('.text')) {
            const range = document.createRange()
            range.selectNodeContents(text)
            occupied.push(...Array.from(range.getClientRects()))
          } else occupied.push(bounds)
        }
      }
      const next = selectionPosition(anchor, size, { width: window.innerWidth, height: window.innerHeight, top }, occupied)
      setPosition((current) => current.left === next.left && current.top === next.top ? current : next)
    }
    place()
    const previous = document.activeElement as HTMLElement | null
    if (pop.keyboard) element.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    const observer = new ResizeObserver(place)
    observer.observe(element)
    const onDown = (event: PointerEvent) => {
      if (!element.contains(event.target as Node)) closeRef.current()
    }
    const onScroll = (event: Event) => {
      if (pop.mode === 'menu' && !element.contains(event.target as Node)) closeRef.current()
    }
    const onResize = () => pop.mode === 'menu' ? closeRef.current() : place()
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      const focusInside = element.contains(document.activeElement)
      observer.disconnect()
      if (pop.keyboard && focusInside && previous?.isConnected) previous.focus({ preventScroll: true })
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [pop.x, pop.y, pop.anchor, pop.mode, pop.keyboard])

  return (
    <div className={`pop selection-popover${pop.mode === 'menu' ? ' selection-menu' : ''}`} ref={ref}
      style={{ ...position, width: pop.mode === 'menu' ? 'max-content' : 340, maxWidth: 'calc(100vw - 24px)', maxHeight: 'calc(100vh - 84px)', overflowY: 'auto' }}
      role="dialog" aria-label={pop.mode === 'note' ? tr('annotate') : tr('glossTitle')}>
      {pop.mode === 'menu' && (
        <div className="actions only">
          {isLatin(pop.quote) && (
            <button className="btn small ghost" onMouseDown={(e) => e.preventDefault()} onClick={onTranslate}>
              <Languages size={14} /> {tr('translate')}
            </button>
          )}
          {supportsEnglishTools(tag) && isLatin(pop.quote) && (
            <button className="btn small ghost" onMouseDown={(e) => e.preventDefault()} onClick={onSpeak}>
              <Volume2 size={14} /> {tr('speak')}
            </button>
          )}
          <button className="btn small ghost" onMouseDown={(e) => e.preventDefault()} onClick={onAnnotate}>
            <MessageSquarePlus size={14} /> {tr('annotate')}
          </button>
        </div>
      )}

      {pop.mode === 'gloss' && (
        <>
          <div className="quoted">{pop.quote}</div>
          <div className="body">
            {pop.gloss === 'NO_KEY' ? (
              <div>
                <div className="head">
                  <Languages size={13} /> {tr('needKey')}
                </div>
                {tr('needKeyBody')}
                <button className="more" onClick={onSettings}>{tr('goSettings')}</button>
              </div>
            ) : (
              <>
                <div className="head">
                  <Languages size={13} /> {tr('glossTitle')}
                </div>
                {pop.loading ? (
                  <span className="chip">
                    <Loader2 className="spin" size={12} /> {tr('translating')}
                  </span>
                ) : (
                  <div style={{ whiteSpace: 'pre-wrap' }}>{pop.gloss}</div>
                )}
                {pop.detail && <div style={{ whiteSpace: 'pre-wrap', marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)' }}>{pop.detail}</div>}
                {!pop.detail && !pop.loading && pop.gloss && hasKey && (
                  <button className="more" disabled={pop.busy} onClick={onDetail}>{pop.busy ? tr('explaining') : tr('explainMore')}</button>
                )}
                <div style={{ marginTop: 12, display: 'flex', gap: 6 }}>
                  <button className="btn small ghost" onClick={onAnnotate}>
                    <MessageSquarePlus size={13} /> {tr('toNote')}
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {pop.mode === 'note' && (
        <>
          <div className="quoted">{pop.quote}</div>
          <div className="note-form">
            <textarea
              autoFocus
              value={comment}
              aria-label={tr('notePlaceholder')}
              disabled={noteSaving}
              placeholder={tr('notePlaceholder')}
              onChange={(e) => onComment(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault()
                  if (!noteSaving) onSaveNote(comment)
                }
              }}
            />
            {comment && <p className="draft-hint">{tr(draftPersisted ? 'draftKept' : 'draftSessionOnly')}</p>}
            {noteError && <p className="note-error" role="alert">{noteError}</p>}
            {noteError && onRestore && <button className="btn small ghost" disabled={restoring} onClick={onRestore}>{tr(restoring ? 'restoringReview' : 'restoreReview')}</button>}
            <div className="row">
              {comment && (
                <button className="btn small ghost" onClick={onDiscardDraft} disabled={noteSaving}>
                  {tr('discardDraft')}
                </button>
              )}
              <button className="btn small ghost" onClick={onClose}>
                {tr('close')}
              </button>
              <button className="btn small primary" disabled={noteSaving || !comment.trim()} onClick={() => onSaveNote(comment)}>
                {tr(noteSaving ? 'savingNote' : 'saveNote')}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export const SelectionPopover = memo(SelectionPopoverView)
