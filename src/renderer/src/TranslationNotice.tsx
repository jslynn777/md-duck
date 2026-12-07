import { isAIConfigured } from '../../shared/ai'
import { useEffect, useId, useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { AI_PRESETS, type AISettings } from '../../shared/ai'
import type { TranslationInfo, TranslationState } from '@shared/translation'
import type { UiLang } from '@shared/types'
import { friendlyAIError, translationError } from './ai-ui-errors'
import { ArticleStatusChip, ArticleStatusDialog } from './ArticleStatus'
import { translationStatus } from './translation-status'
import './ai-translation.css'

export type TranslationNoticeProps = {
  sourcePath: string
  documentId?: string
  documentVersion: number
  hasTranslation: boolean
  hasKey: boolean
  requested: boolean
  ui: UiLang
  onSettings: () => void
  onSync?: () => void
  onReady: () => void
  onDismiss: () => void
}

export function TranslationNotice({ sourcePath, documentId, documentVersion, hasTranslation, hasKey, requested, ui, onSettings, onSync, onReady, onDismiss }: TranslationNoticeProps) {
  const zh = ui === 'zh'
  const dialogId = useId()
  const [info, setInfo] = useState<TranslationInfo | null>(null)
  const [settings, setSettings] = useState<AISettings | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState<'start' | 'stop' | 'choose' | null>(null)
  const [error, setError] = useState('')
  const [showCompletion, setShowCompletion] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [open, setOpen] = useState(false)
  const sourceRef = useRef(sourcePath)
  sourceRef.current = sourcePath
  const requestVersion = useRef(0)
  const eventVersion = useRef(0)
  const infoVersion = useRef(0)
  const alive = useRef(true)
  const task = info?.sourcePath === sourcePath ? info.task : null
  const running = task?.phase === 'running'
  const currentInfo = info?.sourcePath === sourcePath ? info : null
  const activeProfile = settings?.profiles[settings.provider]
  const serviceName = settings ? (settings.provider === 'custom' ? (zh ? '自定义服务' : 'Custom service') : AI_PRESETS[settings.provider].name) : ''
  const canContinue = task?.phase === 'paused' || task?.phase === 'failed'

  useEffect(() => {
    alive.current = true
    const request = ++requestVersion.current
    setInfo(null)
    setConfirm(false)
    setError('')
    setBusy(null)
    setShowCompletion(false)
    setDismissed(false)
    setOpen(false)
    const unsubscribe = window.api.onTranslation((next) => {
      if (!alive.current || next.sourcePath !== sourcePath || sourceRef.current !== sourcePath) return
      eventVersion.current += 1
      setInfo((current) => current?.sourcePath === sourcePath
        ? { ...current, task: next, hasTranslation: next.phase === 'complete' || current.hasTranslation }
        : { sourcePath, targetPath: next.targetPath, hasTranslation: next.phase === 'complete', canTranslate: true, task: next })
      if (next.phase === 'running' || next.phase === 'complete') setShowCompletion(true)
      if (next.phase === 'running') { setConfirm(false); setDismissed(false); setError('') }
    })
    void window.api.getAISettings().then((next) => {
      if (alive.current && sourceRef.current === sourcePath && requestVersion.current === request) setSettings(next)
    }).catch(() => undefined)
    const unsubscribeSettings = window.api.onAISettings((next) => {
      if (alive.current) setSettings(next)
    })
    return () => {
      alive.current = false
      requestVersion.current += 1
      unsubscribe()
      unsubscribeSettings()
    }
  }, [sourcePath, ui])

  useEffect(() => {
    const request = ++infoVersion.current
    const capturedEvent = eventVersion.current
    void window.api.getTranslationInfo(sourcePath).then((next) => {
      if (!alive.current || infoVersion.current !== request || sourceRef.current !== sourcePath) return
      // File watcher snapshots must not overwrite a newer translation progress event.
      setInfo((current) => eventVersion.current !== capturedEvent && current?.sourcePath === sourcePath
        ? { ...next, task: current.task, hasTranslation: next.hasTranslation || current.hasTranslation } : next)
      if (next.task?.phase === 'running') setShowCompletion(true)
      setError('')
    }).catch((cause: unknown) => {
      if (alive.current && infoVersion.current === request && sourceRef.current === sourcePath) setError(translationError(cause, ui))
    })
    return () => { infoVersion.current += 1 }
  }, [sourcePath, documentVersion, hasTranslation, requested, ui])

  useEffect(() => { if (requested) { setDismissed(false); setOpen(true) } }, [requested])
  useEffect(() => { if (!hasTranslation) setDismissed(false) }, [hasTranslation])

  function acceptTask(next: TranslationState) {
    if (next.sourcePath !== sourceRef.current) return
    setInfo((current) => ({
      ...(current?.sourcePath === next.sourcePath ? current : {}),
      sourcePath: next.sourcePath,
      targetPath: next.targetPath,
      hasTranslation: next.phase === 'complete' || !!current?.hasTranslation,
      canTranslate: current?.canTranslate ?? true,
      reason: current?.reason,
      task: next
    }))
  }
  async function begin() {
    if (busy) return
    const path = sourcePath
    const request = ++requestVersion.current
    const capturedEvent = eventVersion.current
    setBusy('start')
    setError('')
    setShowCompletion(true)
    try {
      const next = await window.api.startTranslation(path, documentId)
      if (!alive.current || path !== sourceRef.current || requestVersion.current !== request) return
      if (eventVersion.current === capturedEvent) acceptTask(next)
      setConfirm(false)
    } catch (cause) {
      if (alive.current && path === sourceRef.current && requestVersion.current === request) setError(translationError(cause, ui))
    } finally {
      if (alive.current && path === sourceRef.current && requestVersion.current === request) setBusy(null)
    }
  }
  async function stop() {
    if (busy) return
    const path = sourcePath
    const request = ++requestVersion.current
    const capturedEvent = eventVersion.current
    setBusy('stop')
    setError('')
    try {
      const next = await window.api.stopTranslation(path)
      if (!alive.current || path !== sourceRef.current || requestVersion.current !== request) return
      if (eventVersion.current === capturedEvent) acceptTask(next)
    } catch (cause) {
      if (alive.current && path === sourceRef.current && requestVersion.current === request) setError(translationError(cause, ui))
    } finally {
      if (alive.current && path === sourceRef.current && requestVersion.current === request) setBusy(null)
    }
  }
  async function choose() {
    if (busy) return
    const path = sourcePath
    const request = ++requestVersion.current
    setBusy('choose')
    setError('')
    try {
      const chosen = await window.api.chooseTranslation(path, documentId)
      if (!alive.current || path !== sourceRef.current || requestVersion.current !== request) return
      if (chosen) { setOpen(false); onReady() }
    } catch (cause) {
      if (alive.current && path === sourceRef.current && requestVersion.current === request) setError(translationError(cause, ui))
    } finally {
      if (alive.current && path === sourceRef.current && requestVersion.current === request) setBusy(null)
    }
  }
  function close() { if (!busy) { setOpen(false); setConfirm(false); onDismiss() } }
  async function showConfirmation() {
    setError('')
    setConfirm(true)
    const path = sourcePath
    try {
      const next = await window.api.getAISettings()
      if (alive.current && sourceRef.current === path) setSettings(next)
    } catch (cause) {
      if (alive.current && sourceRef.current === path) setError(friendlyAIError(cause, ui))
    }
  }

  const errorMessage = error || (task?.phase === 'failed' ? translationError(task.error, ui) : '')
  const state = translationStatus({ info: currentInfo, hasTranslation, hasKey, requested, error: errorMessage, showCompletion, dismissed, ui })
  const { existing, needsSync, unknownBaseline, progress, message } = state
  if (!state.visible) return null
  return <><ArticleStatusChip label={state.label} detail={message} tone={state.tone} busy={state.busy} expanded={open} controls={dialogId} onClick={() => setOpen(true)} />
    <ArticleStatusDialog id={dialogId} open={open} title={zh ? '文章翻译' : 'Article translation'} ui={ui} onClose={close} busy={!!busy}>
    <div className="translation-notice">
    <div className="translation-notice-row">
      <span className="translation-message" role="status">{running && <LoaderCircle size={14} className="spin" />}{message}</span>
      <div className="translation-actions">
        {running ? <button type="button" className="btn" onClick={() => void stop()} disabled={!!busy}>{busy === 'stop' ? (zh ? '正在停止…' : 'Stopping…') : (zh ? '停止' : 'Stop')}</button>
          : needsSync ? <button type="button" className="btn" disabled={hasKey && !onSync} onClick={() => { setOpen(false); if (hasKey) onSync?.(); else onSettings() }}>{hasKey ? (unknownBaseline ? (zh ? '预览首次同步' : 'Preview first sync') : (zh ? '预览增量同步' : 'Preview sync')) : (zh ? '连接 AI' : 'Connect AI')}</button>
          : task?.phase === 'complete' ? <button type="button" className="btn" onClick={() => { setDismissed(true); setOpen(false); onReady() }}>{zh ? '打开对照' : 'Open side by side'}</button>
          : <>
            {hasKey && currentInfo?.canTranslate && !confirm && <button type="button" className="ai-text-button" onClick={() => void showConfirmation()} disabled={!!busy}>{canContinue ? (zh ? '继续翻译' : 'Resume translation') : task?.phase === 'stale' ? (zh ? '重新翻译' : 'Translate again') : (zh ? '生成中文译文' : 'Generate Chinese translation')}</button>}
            {!hasKey && (requested || !!task) && <button type="button" className="ai-text-button" onClick={() => { setOpen(false); onSettings() }}>{zh ? '连接 AI' : 'Connect AI'}</button>}
            {!confirm && <button type="button" className="ai-text-button" onClick={() => void choose()} disabled={!!busy}>{busy === 'choose' ? (zh ? '正在选择…' : 'Choosing…') : (zh ? '选择已有译文' : 'Choose a translation')}</button>}
          </>}
      </div>
    </div>
    {running && task && task.total > 0 && <progress className="translation-progress" value={task.completed} max={task.total} aria-label={progress} />}
    {task?.phase === 'paused' && <p className="translation-detail">{zh ? '进度已保存在本机，下次打开仍可继续。' : 'Progress is saved on this device. You can continue after reopening the app.'}</p>}
    {task?.phase === 'stale' && !needsSync && <p className="translation-detail">{existing ? (zh ? '现有译文已保留，你可以选择另一份已更新的译文。' : 'The existing translation is kept. You can choose an updated translation file.') : (zh ? '已完成的旧段落不会混入新译文，重新翻译会使用最新原文。' : 'Old translated sections will not be mixed into the new translation. Translation will use the latest source.')}</p>}
    {errorMessage && <div className="translation-error" role="alert"><span>{errorMessage}</span><button type="button" className="ai-text-button" onClick={() => { setOpen(false); onSettings() }}>{zh ? '检查 AI 设置' : 'Check AI settings'}</button></div>}
    {confirm && !running && task?.phase !== 'complete' && <div className="translation-confirm">
      <p>{settings ? (zh ? `将使用 ${serviceName} · ${activeProfile?.model || ''}。` : `Using ${serviceName} · ${activeProfile?.model || ''}.`) : (zh ? '正在读取 AI 服务设置…' : 'Loading AI service settings…')}</p>
      <p>{zh ? '文章正文将发送到你选择的 AI 服务，费用从你的服务账户扣除。译文会另存为中文 Markdown 文件，保留原文。' : 'The article text will be sent to your selected AI service and billed to your account. The Chinese translation is saved as a separate Markdown file; the source is kept.'}</p>
      {task && task.completed > 0 && canContinue && <p>{zh ? `已保存 ${task.completed} 段的进度；使用相同服务和模型时可继续，更换服务或模型后会重新翻译。` : `${task.completed} sections are saved. The same service and model can resume; changing either starts a new translation.`}</p>}
      <div className="ai-actions"><button type="button" className="ai-button ai-button-primary" onClick={() => void begin()} disabled={!!busy || !settings || !isAIConfigured(settings)}>{busy === 'start' && <LoaderCircle size={14} className="spin" />}{busy === 'start' ? (zh ? '正在开始…' : 'Starting…') : canContinue ? (zh ? '继续翻译' : 'Resume translation') : (zh ? '开始翻译' : 'Start translation')}</button><button type="button" className="ai-text-button" onClick={() => setConfirm(false)} disabled={!!busy}>{zh ? '取消' : 'Cancel'}</button></div>
    </div>}
    </div></ArticleStatusDialog></>
}
