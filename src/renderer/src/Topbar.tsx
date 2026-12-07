import { memo } from 'react'
import { Languages, LoaderCircle as Loader2, MessageSquarePlus, MessageSquareText, PanelLeft, PanelRight, Settings, Sparkles, Square } from 'lucide-react'
import { speechText } from '@shared/i18n'
import type { Preferences, ReadMode } from '@shared/types'
import type { SpaceSummary } from '@shared/spaces'
import type { CodexTaskSnapshot } from '@shared/codex-task'
import type { Doc } from './types'
import { useT } from './i18n'
import { useReadingLanguage } from './reading-languages'
import { SpaceSwitcher } from './SpaceSwitcher'
import { ReadingOptions } from './ReadingOptions'
import { codexPhaseLabel } from './CodexTaskPanel'

function TopbarView({
  doc,
  prefs,
  sidebarVisible,
  onToggleSidebar,
  onSettings,
  openCount,
  notesOpen,
  wordCount,
  wordsOpen,
  status,
  speechNote,
  onPrefs,
  onToggleNotes,
  onToggleWords,
  onReadMode,
  space,
  spaces,
  pendingSpaceId,
  onSwitchSpace,
  onAddSpace,
  codexSnapshot,
  codexControlBusy,
  codexOpen,
  onCodex,
  onCodexStop,
  onSpaces
}: {
  doc: Doc | null
  prefs: Preferences
  sidebarVisible: boolean
  onToggleSidebar: () => void
  onSettings: () => void
  openCount: number
  notesOpen: boolean
  wordCount: number
  wordsOpen: boolean
  status: string
  speechNote: string
  onPrefs: (patch: Partial<Preferences>) => void
  onToggleNotes: () => void
  onToggleWords: () => void
  onReadMode: (mode: ReadMode) => void
  space?: SpaceSummary
  spaces: SpaceSummary[]
  pendingSpaceId?: string
  onSwitchSpace: (id: string) => Promise<void>
  onAddSpace: () => Promise<void>
  codexSnapshot: CodexTaskSnapshot | null
  codexControlBusy: boolean
  codexOpen: boolean
  onCodex: () => void
  onCodexStop: () => void
  onSpaces: () => void
}) {
  const tr = useT()
  const source = useReadingLanguage('source')
  const translation = useReadingLanguage('zh')
  const modes: {mode: ReadMode; label: string; title: string}[] = [
    { mode: 'source', label: source.label, title: tr('readLanguageTitle', { language: source.label, key: 1 }) },
    { mode: 'zh', label: translation.label, title: tr('readLanguageTitle', { language: translation.label, key: 2 }) },
    { mode: 'bilingual', label: tr('readBoth'), title: tr('readBothTitle') }
  ]
  const busy = status || speechNote
  const preparing = status === 'updating' || speechNote === 'preparing' || speechNote === 'prepare' || speechNote.startsWith('download:')
  const busyLabel = status === 'updating' ? tr('updating') : speechText(prefs.ui ?? 'en', speechNote)
  const taskPhase = codexSnapshot?.task?.phase ?? space?.codexTask?.phase
  const taskActive = !!taskPhase && ['starting', 'running', 'waiting-approval', 'waiting-input', 'stopping'].includes(taskPhase)
  const taskLabel = taskPhase ? codexPhaseLabel(taskPhase, prefs.ui ?? 'en', codexSnapshot?.engine ?? 'codex') : ''
  return (
    <div className={`topbar${!sidebarVisible ? ' sidebar-collapsed' : ''}`}>
      {!sidebarVisible && <div className="topbar-space-chip"><SpaceSwitcher ui={prefs.ui ?? 'en'} spaces={spaces} activeSpaceId={space?.id ?? null} pendingId={pendingSpaceId}
        onSwitch={onSwitchSpace} onAdd={onAddSpace} onManage={onSpaces} /></div>}
      <div className={`topbar-actions${taskActive ? ' has-codex-task' : ''}`} inert={!!pendingSpaceId}>
      <button className="btn icon ghost" title={sidebarVisible ? tr('collapseSidebar') : tr('expandSidebar')} aria-label={sidebarVisible ? tr('collapseSidebar') : tr('expandSidebar')} onClick={onToggleSidebar}>
        {sidebarVisible ? <PanelLeft size={16} /> : <PanelRight size={16} />}
      </button>
      <span className="title" title={doc?.source.title}>{doc?.source.title ?? (prefs.ui === 'zh' ? '选择文章' : 'Choose an article')}</span>
      <div className="read-modes" role="group" aria-label={tr('readingMode')}>
        {modes.map(({ mode, label, title }, index) => {
          const selected = prefs.mode === mode
          return (
            <button type="button" key={mode} aria-pressed={selected} aria-keyshortcuts={String(index + 1)}
              disabled={!doc && mode !== 'source'} onClick={() => onReadMode(mode)} title={title}>
              <span className="mode-name">{label}</span>
            </button>
          )
        })}
      </div>
      <button className={`btn ghost panel-toggle ${notesOpen ? 'active' : ''}`} onClick={onToggleNotes} title={tr('notes')} aria-label={tr('notes')} aria-expanded={notesOpen}>
        {openCount > 0 ? <MessageSquareText size={16} /> : <MessageSquarePlus size={16} />}
        <span className="control-label">{tr('notes')}</span>
        {openCount > 0 && <span className="control-count">{openCount}</span>}
      </button>
      {busy ? (
        <span className="status-pill" role="status" title={busyLabel}>
          {preparing && <Loader2 className="spin" size={13} />} {busyLabel}
        </span>
      ) : null}
      <div className="codex-toolbar" data-phase={taskPhase}>
        <button className={`btn ghost space-ai-entry${codexOpen ? ' active' : ''}`} disabled={!space || !!pendingSpaceId} onClick={onCodex}
          aria-expanded={codexOpen} aria-label={`AI${taskLabel ? ` · ${taskLabel}` : ''}`} title={taskLabel ? `AI · ${taskLabel}` : prefs.ui === 'zh' ? '选择 AI 任务引擎，或复制空间说明' : 'Choose an AI task engine, or copy space instructions'}>
          {taskActive ? <Loader2 size={14} className={taskPhase === 'running' || taskPhase === 'starting' || taskPhase === 'stopping' ? 'spin' : ''} /> : <Sparkles size={15} />}<span>{taskLabel || (prefs.ui === 'zh' ? '交给 AI' : 'Give to AI')}</span>
        </button>
        {taskActive && <>
          <button className="btn icon ghost codex-stop" disabled={codexControlBusy || taskPhase === 'stopping'} onClick={onCodexStop} title={prefs.ui === 'zh' ? '停止任务' : 'Stop task'} aria-label={prefs.ui === 'zh' ? '停止任务' : 'Stop task'}><Square size={13} /></button>
        </>}
      </div>
      <div className="reader-tools">
        <ReadingOptions prefs={prefs} onPrefs={onPrefs} />
        <button className={`btn icon ghost words-toggle ${wordsOpen ? 'active' : ''}`} onClick={onToggleWords} title={`${tr('words')}${wordCount > 0 ? ` · ${wordCount}` : ''}`} aria-label={tr('words')} aria-expanded={wordsOpen}>
          <Languages size={16} />
        </button>
        <button className="btn icon ghost" title={tr('settings')} aria-label={tr('settings')} onClick={onSettings}>
          <Settings size={16} />
        </button>
      </div>
      </div>
    </div>
  )
}

export const Topbar = memo(TopbarView)
