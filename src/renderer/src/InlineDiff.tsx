import { memo, useMemo, type ReactNode } from 'react'
import { inlineDiff, type InlineDiffPart } from '../../shared/inline-diff'
import './change-review.css'

/** Deleted history remains visible but is excluded from current-text quote/search projection. */
export function InlineRevisionParts({ parts, renderText = text => text }: { parts: InlineDiffPart[]; renderText?: (text: string) => ReactNode }) {
  return <>{parts.map((part, index) => part.type === 'delete'
    ? <del className="revision-delete" key={index} data-note-ignore aria-hidden="true" onClick={event => { event.preventDefault(); event.stopPropagation() }}>{part.text}</del>
    : part.type === 'insert' ? <ins className="revision-insert" key={index}>{renderText(part.text)}</ins> : <span key={index}>{renderText(part.text)}</span>)}</>
}

/** Combined word/character revision view; whitespace is intentionally visible. */
export const InlineDiff = memo(function InlineDiff({ before, after, className = '' }: { before: string; after: string; className?: string }) {
  const parts = useMemo(() => inlineDiff(before, after), [before, after])
  return <span className={`inline-revision ${className}`}><InlineRevisionParts parts={parts} /></span>
})
