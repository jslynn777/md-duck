import { useEffect, useId, useRef, useState } from 'react'
import type { AlignmentLockPreview } from '../../shared/alignment-lock'
import { translationError } from './ai-ui-errors'
import { ArticleStatusChip } from './ArticleStatus'
import type { PairingIssue, PairingLocation, PairingReport } from '../../shared/pairing-diagnostics'
import type { UiLang } from '../../shared/types'
import { pairingCoverage, pairingEmptyCopy, pairingFileName, pairingIssueCopy, pairingLocationLabel, pairingStatusCopy } from './pairing-copy'

export function PairingStatus({ report, ui, onCheck }: {
  report: PairingReport
  ui: UiLang
  onCheck: () => void
}) {
  const copy = pairingStatusCopy(report, ui)
  const inferred = (report.structuralPairs ?? 0) > 0 || report.method === 'structural'
  const incomplete = report.pairedSource < report.totalSource || report.pairedZh < report.totalZh
  const hasLockedPairs = report.lockedPairs !== undefined ? report.lockedPairs > 0 : ['markers', 'translation-sidecar'].includes(report.method) && report.pairedSource > 0 && report.pairedZh > 0
  const label = report.status === 'missing-companion' ? (ui === 'zh' ? '译文不可用' : 'Translation unavailable')
    : report.independent ? (ui === 'zh' ? '独立双栏' : 'Independent columns') : inferred ? (ui === 'zh' ? '智能对齐' : 'Inferred alignment')
    : !hasLockedPairs ? (ui === 'zh' ? '待确认对齐' : 'Unconfirmed alignment')
    : incomplete ? (ui === 'zh' ? '部分对齐' : 'Partially aligned') : (ui === 'zh' ? '已锁定对齐' : 'Locked alignment')
  const needsAttention = report.status === 'missing-companion' || incomplete && !report.independent || report.issues.some(issue => issue.severity === 'warning')
  return <ArticleStatusChip label={label} tone={needsAttention ? 'attention' : 'quiet'} detail={`${copy.summary} · ${copy.detail} · ${ui === 'zh' ? '检查整篇' : 'Check whole document'}`} onClick={onCheck} />
}

export function PairingCheckDialog({ report, ui, sourcePath, zhPath, documentId, hasDrafts = false, onLocked, onClose, onLocate }: {
  report: PairingReport
  ui: UiLang
  sourcePath: string
  zhPath?: string | null
  documentId?: string
  hasDrafts?: boolean
  onLocked?: () => void
  onClose: () => void
  onLocate: (location: PairingLocation) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [lock, setLock] = useState<AlignmentLockPreview | null>(null)
  const [lockBusy, setLockBusy] = useState(false)
  const [lockError, setLockError] = useState('')
  const titleId = useId()
  const descriptionId = useId()
  const zh = ui === 'zh'
  const copy = pairingStatusCopy(report, ui)
  const warnings = report.issues.filter((issue) => issue.severity === 'warning').length
  const information = report.issues.length - warnings
  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  const close = () => { if (!lockBusy) dialogRef.current?.close() }
  async function lockPairs() {
    if (hasDrafts) return
    setLockBusy(true); setLockError('')
    try {
      if (!lock) setLock(await window.api.previewAlignmentLock(sourcePath, documentId))
      else { await window.api.applyAlignmentLock(sourcePath, lock.id, documentId); onLocked?.(); dialogRef.current?.close() }
    } catch (error) { setLockError(translationError(error, ui)); setLock(null) }
    finally { setLockBusy(false) }
  }
  const locate = (location: PairingLocation) => {
    if (!location.blockKey) return
    close()
    onLocate(location)
  }
  const renderLocation = (issue: PairingIssue, location: PairingLocation | undefined) => {
    if (!location) return null
    const label = pairingLocationLabel(issue, location, ui)
    return location.blockKey ? <button type="button" className="pairing-location" onClick={() => locate(location)}>
      {label}<span aria-hidden="true"> ↗</span>
    </button> : <span className="pairing-location-static">{label}</span>
  }
  return <dialog ref={dialogRef} className="pairing-dialog" lang={zh ? 'zh-CN' : 'en'} aria-labelledby={titleId}
    aria-describedby={descriptionId} onClose={onClose} onCancel={(event) => { event.preventDefault(); close() }}
    onPointerDown={(event) => {
      if (event.target !== event.currentTarget) return
      const bounds = event.currentTarget.getBoundingClientRect()
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close()
    }}>
    <header className="pairing-dialog-heading">
      <h2 id={titleId}>{zh ? '整篇配对检查' : 'Whole-document pairing check'}</h2>
      <button type="button" className="pairing-dialog-close" aria-label={zh ? '关闭配对检查' : 'Close pairing check'} autoFocus onClick={close}>×</button>
    </header>
    <div className="pairing-dialog-body">
      <p className="pairing-coverage">{pairingCoverage(report, ui)}</p>
      <p className="pairing-reading">{copy.detail}</p><p>{zh ? `已锁定 ${report.lockedPairs ?? 0} 对 · 智能结构对齐 ${report.structuralPairs ?? 0} 对` : `${report.lockedPairs ?? 0} locked pairs · ${report.structuralPairs ?? 0} structurally inferred`}</p>
      <dl className="pairing-files">
        <div><dt>{zh ? '原文' : 'Source'}</dt><dd title={sourcePath}>{pairingFileName(sourcePath)}</dd></div>
        <div><dt>{zh ? '中文' : 'Chinese'}</dt><dd title={zhPath ?? undefined}>{zhPath ? pairingFileName(zhPath) : zh ? '未提供' : 'Not available'}</dd></div>
      </dl>
      <p id={descriptionId} className="pairing-explanation">{zh ? '仅检查标记和 Markdown 结构，不判断翻译是否准确。检查不会更改文件或阅读方式。' :
        'This checks markers and Markdown structure, not translation accuracy. Files and reading behavior remain unchanged.'}</p>
      {zhPath && <section className="alignment-confirm">
        <p>{zh ? '确认当前对应关系后，可以将相同段落 ID 写入两份 Markdown。已锁定的标记保留；未对应的段落不会强行配对。' : 'After checking the correspondence, write matching paragraph IDs to both Markdown files. Existing IDs are preserved; unmatched blocks are left alone.'}</p>
        {lock && <><p>{zh ? `将锁定 ${lock.pairsToLock} 对 · 已锁定 ${lock.alreadyLocked} 对 · 未对应 ${lock.unpaired} · 冲突 ${lock.conflicts}` : `${lock.pairsToLock} pairs to lock · ${lock.alreadyLocked} already locked · ${lock.unpaired} unmatched · ${lock.conflicts} conflicts`}</p><details><summary>{zh ? '查看文件修改' : 'View file changes'}</summary>{lock.files.map(file => <pre key={file.path}>{file.path}{'\n'}{file.diff}</pre>)}</details></>}
        {hasDrafts && <p>{zh ? '先保存批注草稿或结束段落微调，再锁定段落对应。' : 'Save note drafts or finish paragraph editing before locking paragraph IDs.'}</p>}
        {lockError && <p role="alert">{lockError}</p>}
        <button className="btn small ghost" disabled={hasDrafts || lockBusy || !!lock && !lock.pairsToLock} onClick={() => void lockPairs()}>{lockBusy ? (zh ? '正在处理…' : 'Working…') : lock ? (zh ? '确认并锁定配对' : 'Confirm and lock pairs') : (zh ? '预览锁定配对' : 'Preview pairing lock')}</button>
      </section>}
      {report.issues.length > 0 ? <>
        <p className="pairing-issue-count">{zh ? `${warnings} 项需检查 · ${information} 项信息提示` : `${warnings} to inspect · ${information} informational`}</p>
        <ol className="pairing-issues">
          {report.issues.map((issue) => {
            const issueCopy = pairingIssueCopy(issue, ui)
            return <li key={issue.id} className={`pairing-issue pairing-issue-${issue.severity}`}>
              <div className="pairing-issue-heading">
                <span className="pairing-issue-label">{issue.severity === 'info' ? zh ? '提示' : 'Info' : zh ? '需检查' : 'Inspect'}</span>
                <h3>{issueCopy.title}</h3>
              </div>
              <p>{issueCopy.detail}</p>
              {(issue.source || issue.zh) && <div className="pairing-locations">
                {renderLocation(issue, issue.source)}{renderLocation(issue, issue.zh)}
              </div>}
            </li>
          })}
        </ol>
      </> : <p className="pairing-empty">{pairingEmptyCopy(report, ui)}</p>}
    </div>
    <footer className="pairing-dialog-footer"><button type="button" className="btn small ghost" onClick={close}>{zh ? '返回阅读' : 'Back to reading'}</button></footer>
  </dialog>
}
