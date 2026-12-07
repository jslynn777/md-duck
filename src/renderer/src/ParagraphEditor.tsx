import { useEffect, useRef, useState } from 'react'
import type { DocumentEditResult, ParagraphEditSnapshot } from '@shared/document-edit'
import type { UiLang } from '@shared/types'
import { documentEditError } from './document-edit-errors'
import { discardParagraphDraft, loadParagraphDraft, saveParagraphDraft, type ParagraphDraft } from './paragraph-drafts'
import './paragraph-editor.css'

export type ParagraphEditorProps = {
  sourcePath: string; documentId?: string; side: 'source' | 'zh'; blockKey: string; ui: UiLang
  onSaved: (result: DocumentEditResult) => void; onCancel: () => void
}

export function ParagraphEditor({ sourcePath, documentId, side, blockKey, ui, onSaved, onCancel }: ParagraphEditorProps) {
  const [snapshot, setSnapshot] = useState<ParagraphEditSnapshot | null>(null)
  const [text, setText] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [savedDraft, setSavedDraft] = useState<ParagraphDraft | null>(null), [confirmDiscard, setConfirmDiscard] = useState(false), [storageError, setStorageError] = useState(false)
  const version = useRef(0), pending = useRef<number | null>(null), textarea = useRef<HTMLTextAreaElement>(null)
  const en = ui === 'en'
  useEffect(() => {
    const request = ++version.current
    pending.current = null; setBusy(false); setSnapshot(null); setText(''); setError(''); setSavedDraft(null); setConfirmDiscard(false); setStorageError(false)
    void window.api.openParagraphEdit(sourcePath, { side, blockKey }, documentId).then(value => {
      if (version.current !== request) return
      setSnapshot(value); setText(value.markdown)
      try { setSavedDraft(loadParagraphDraft(window.localStorage, { sourcePath, side, blockKey })) } catch { setStorageError(true) }
      requestAnimationFrame(() => { if (version.current === request) textarea.current?.focus() })
    }).catch(reason => { if (version.current === request) setError(documentEditError(reason, ui)) })
    return () => { version.current++ }
  }, [sourcePath, documentId, side, blockKey])
  async function save() {
    if (!snapshot || pending.current === version.current || savedDraft || !text.trim()) return
    const request = version.current
    pending.current = request; setBusy(true); setError('')
    try {
      const result = await window.api.saveParagraphEdit(sourcePath, { id: snapshot.id, markdown: text }, documentId)
      if (version.current === request) {
        try { discardParagraphDraft(window.localStorage, { sourcePath, side, blockKey }) } catch { /* A stale draft is never restored over a changed baseline automatically. */ }
        onSaved(result)
      }
    } catch (reason) { if (version.current === request) setError(documentEditError(reason, ui)) }
    finally { if (pending.current === request) pending.current = null; if (version.current === request) setBusy(false) }
  }
  function cancel() {
    if (busy) return
    if (snapshot && text !== snapshot.markdown) setConfirmDiscard(true)
    else onCancel()
  }
  function discard(close = false) {
    try { if (!discardParagraphDraft(window.localStorage, { sourcePath, side, blockKey })) { setStorageError(true); return } } catch { setStorageError(true); return }
    setSavedDraft(null); setConfirmDiscard(false); setText(snapshot?.markdown ?? '')
    if (close) onCancel()
  }
  return <form className="paragraph-editor" onSubmit={event => { event.preventDefault(); void save() }} onDoubleClick={event => event.stopPropagation()} onKeyDown={event => {
    if ((event.metaKey || event.ctrlKey) && (event.key === 'Enter' || event.key.toLowerCase() === 's')) { event.preventDefault(); event.stopPropagation(); void save() }
    if (event.key === 'Escape' && !busy) { event.preventDefault(); event.stopPropagation(); if (confirmDiscard) setConfirmDiscard(false); else cancel() }
  }}>
    {savedDraft && <div className="paragraph-editor-recovery" role="status"><p>{savedDraft.original === snapshot?.markdown
      ? (en ? 'An unsaved draft is available for this paragraph.' : '此段有一份尚未保存的本机草稿。')
      : (en ? 'The file changed since this draft. Copy the draft to compare and merge it with the current paragraph.' : '原段落在这份草稿之后已有修改。可复制草稿，与当前段落核对后合并。')}</p>
      <details><summary>{en ? 'View saved draft' : '查看保留的草稿'}</summary><pre>{savedDraft.text}</pre></details>
      {savedDraft.original === snapshot?.markdown && <button type="button" className="btn" onClick={() => { setText(savedDraft.text); setSavedDraft(null) }}>{en ? 'Continue this draft' : '继续编辑草稿'}</button>}
      <button type="button" className="btn" onClick={() => void window.api.copyText(savedDraft.text)}>{en ? 'Copy draft' : '复制草稿'}</button>
      <button type="button" className="btn" onClick={() => discard()}>{en ? 'Discard saved draft' : '丢弃保留草稿'}</button>
    </div>}
    <label>{en ? 'Edit this paragraph · Markdown' : '微调此段 · Markdown'}
      <textarea ref={textarea} value={text} disabled={!snapshot || busy || !!savedDraft} onChange={event => {
        const next = event.target.value; setText(next)
        try { setStorageError(!saveParagraphDraft(window.localStorage, { sourcePath, side, blockKey }, snapshot!.markdown, next)) } catch { setStorageError(true) }
      }} spellCheck rows={Math.min(16, Math.max(4, text.split('\n').length + 1))} />
    </label>
    {error && <p role="alert" className="paragraph-editor-error">{error}</p>}
    {storageError && <p role="alert" className="paragraph-editor-error">{en ? 'The local draft could not be persisted. Keep this editor open until you save or copy your text.' : '本机草稿暂时无法持久保存。保存或复制文字之前，请保持编辑器打开。'}</p>}
    {confirmDiscard && <div className="paragraph-editor-recovery"><span>{en ? 'Discard the unsaved paragraph changes?' : '丢弃此段尚未保存的修改？'}</span><button type="button" className="btn" onClick={() => setConfirmDiscard(false)}>{en ? 'Keep editing' : '继续编辑'}</button><button type="button" className="btn" onClick={() => discard(true)}>{en ? 'Discard and close' : '丢弃并关闭'}</button></div>}
    <div className="paragraph-editor-actions"><span>{snapshot ? (en ? '⌘ / Ctrl + Enter to save' : '⌘ / Ctrl + Enter 保存') : error ? '' : (en ? 'Reading the saved paragraph…' : '正在读取已保存的段落…')}</span>
      <button type="button" className="btn" disabled={busy} onClick={cancel}>{en ? 'Cancel' : '取消'}</button>
      <button type="submit" className="btn primary" disabled={!snapshot || busy || !!savedDraft || !text.trim() || text === snapshot.markdown}>{busy ? (en ? 'Saving…' : '保存中…') : (en ? 'Save paragraph' : '保存此段')}</button>
    </div>
  </form>
}
