import { memoWithStableCallbacks } from './hooks/memoWithStableCallbacks'

import { CircleHelp, FolderOpen } from 'lucide-react'
import type { AppState, Preferences } from '@shared/types'
import type { LibraryChange } from '@shared/library'
import type { Doc } from './types'
import { useT } from './i18n'
import { LibraryPanel } from './LibraryPanel'
import { ArticleOutline } from './ArticleOutline'
import { SpaceSwitcher } from './SpaceSwitcher'

function SidebarView({
  state,
  visible,
  doc,
  onOpen,
  onOpenNewWindow,
  onPrefs,
  onJump,
  onPickRoot,
  onFileMenu,
  onLibraryChange,
  onError,
  onGuide,
  pendingSpaceId,
  onSwitchSpace,
  onAddSpace
}: {
  state: AppState
  visible: boolean
  doc: Doc | null
  onOpen: (path: string) => void
  onOpenNewWindow: (path: string) => void
  onPrefs: (patch: Partial<Preferences>) => void
  onJump: (key: string) => void
  onPickRoot: () => void
  onFileMenu: (path: string, position: { x: number; y: number }) => void
  onLibraryChange: (change: LibraryChange) => void
  onError: (message: string) => void
  onGuide: () => void
  pendingSpaceId?: string
  onSwitchSpace: (id: string) => Promise<void>
  onAddSpace: () => Promise<void>
}) {
  const tr = useT()
  const tab = state.prefs.sidebarTab
  const folderName = state.spaces?.find(space => space.id === state.activeSpaceId)?.name ?? state.root?.split(/[/\\]/).filter(Boolean).pop() ?? tr('folderFallback')
  return (
    <aside className="sidebar" style={{ display: visible ? undefined : 'none' }}>
      <div className="sidebar-space-heading"><div className="sidebar-drag" /><SpaceSwitcher ui={state.prefs.ui ?? 'en'} spaces={state.spaces ?? []}
        activeSpaceId={state.activeSpaceId ?? null} pendingId={pendingSpaceId} onSwitch={onSwitchSpace} onAdd={onAddSpace} onManage={onPickRoot} /></div>
      <div className="sidebar-tabs">
        <button className={tab === 'files' ? 'on' : ''} aria-pressed={tab === 'files'} onClick={() => onPrefs({ sidebarTab: 'files' })}>
          {tr('articles')}
        </button>
        <button className={tab === 'outline' ? 'on' : ''} aria-pressed={tab === 'outline'} onClick={() => onPrefs({ sidebarTab: 'outline' })}>
          {tr('outline')}
        </button>
      </div>
      <div className="sidebar-scroll">
        {tab === 'files' ? (
          <LibraryPanel key={`${state.activeSpaceId ?? ''}:${state.root ?? ''}`} spaceId={state.activeSpaceId} root={state.root} entries={state.library} folders={state.folders ?? []}
            issue={state.libraryIssue} ui={state.prefs.ui} currentPath={doc?.sourcePath ?? null}
            sort={state.prefs.librarySort} onSortChange={(librarySort) => onPrefs({ librarySort })}
            onOpen={onOpen} onOpenNewWindow={onOpenNewWindow} onFileMenu={onFileMenu} onChange={onLibraryChange} onError={onError} />
        ) : doc ? (
          <ArticleOutline doc={doc} mode={state.prefs.mode} onJump={onJump} />
        ) : (
          <p className="empty-notes">{tr('outlineEmpty')}</p>
        )}
      </div>
      <div className="sidebar-foot">
        <button className="btn ghost small" onClick={onPickRoot} title={`${state.root ?? ''}\n${state.prefs.ui === 'zh' ? '切换文章空间' : 'Switch article space'}`}>
          <FolderOpen size={15} /> <span className="folder-name">{folderName}</span>
        </button>
        <button className="btn ghost icon guide-entry" onClick={onGuide} title={state.prefs.ui === 'zh' ? '使用指南' : 'Using MD Duck'} aria-label={state.prefs.ui === 'zh' ? '使用指南' : 'Using MD Duck'}><CircleHelp size={16} /></button>
      </div>
    </aside>
  )
}

export const Sidebar = memoWithStableCallbacks(SidebarView)
