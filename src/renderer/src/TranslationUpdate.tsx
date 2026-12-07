import { useEffect, useRef, useState } from 'react'
import type { TranslationPreview, TranslationUpdateInput } from '../../shared/translation-update'
import type { UiLang } from '../../shared/types'
import { translationError } from './ai-ui-errors'

export function TranslationUpdate({ sourcePath, documentId, input, ui, onClose, onApplied }: {
  sourcePath: string; documentId?: string; input: TranslationUpdateInput; ui: UiLang
  onClose: () => void; onApplied: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const alive = useRef(true)
  const [preview, setPreview] = useState<TranslationPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const zh = ui === 'zh'
  useEffect(() => {
    alive.current = true; dialog.current?.showModal()
    return () => { alive.current = false; void window.api.stopTranslation(sourcePath) }
  }, [sourcePath])
  const close = () => { if (!busy || !preview) { void window.api.stopTranslation(sourcePath); onClose() } }
  async function generate() {
    setBusy(true); setError('')
    try { const next = await window.api.previewTranslation(sourcePath, input, documentId); if (alive.current) setPreview(next) }
    catch (cause) { if (alive.current) setError(translationError(cause, ui)) }
    finally { if (alive.current) setBusy(false) }
  }
  async function apply() {
    if (!preview) return
    setBusy(true); setError('')
    try { await window.api.applyTranslationPreview(sourcePath, preview.id, documentId); if (alive.current) { onApplied(); onClose() } }
    catch (cause) { if (alive.current) setError(translationError(cause, ui)) }
    finally { if (alive.current) setBusy(false) }
  }
  const title = input.mode === 'incremental' ? (zh ? '同步改动的译文' : 'Update changed translations') : input.mode === 'polish' ? (zh ? '润色此段译文' : 'Polish this translation') : (zh ? '重新翻译此段' : 'Retranslate this paragraph')
  return <dialog ref={dialog} className="pairing-dialog translation-update-dialog" aria-labelledby="translation-update-title" onCancel={event => { event.preventDefault(); close() }}>
    <header className="pairing-dialog-heading"><h2 id="translation-update-title">{title}</h2><button className="btn icon ghost" disabled={busy && !!preview} onClick={close} aria-label={zh ? '关闭' : 'Close'}>×</button></header>
    <div className="pairing-dialog-body">
      {!preview && <p>{zh ? '使用当前 AI 服务生成修改预览。确认后才写入译文；增量同步仅处理新增或改动的段落。' : 'Generate a preview with your selected AI service. Changes are saved only after confirmation; incremental updates cover new or changed paragraphs.'}</p>}
      {busy && <p role="status">{preview ? (zh ? '正在保存…' : 'Saving…') : (zh ? '正在生成预览，可随时取消…' : 'Preparing a preview. You can cancel…')}</p>}
      {preview && <><p>{zh ? (preview.changes.length ? `共 ${preview.changes.length} 处修改待确认` : '译文已是最新内容') : preview.summary}</p>{preview.changes.map((change, index) => <section className="translation-comparison" key={`${change.sourceKey}:${index}`}>
        <p className="translation-source">{change.source}</p>
        <div><section><h3>{zh ? '当前译文' : 'Current'}</h3><pre>{change.before || (zh ? '尚无译文' : 'No translation')}</pre></section><section><h3>{zh ? '建议修改' : 'Proposed'}</h3><pre>{change.after}</pre></section></div>
      </section>)}</>}
      {error && <p role="alert">{error}</p>}
    </div>
    <footer className="pairing-dialog-footer"><button className="btn small ghost" onClick={close} disabled={busy && !!preview}>{zh ? '取消' : 'Cancel'}</button>{preview ? <button className="btn small" onClick={() => void apply()} disabled={busy || !preview.changes.length}>{zh ? '确认并保存' : 'Confirm and save'}</button> : <button className="btn small" disabled={busy} onClick={() => void generate()}>{zh ? '生成预览' : 'Generate preview'}</button>}</footer>
  </dialog>
}
