import { createContinuousReading } from '../../shared/continuous-reading'
import { DocumentFind } from './DocumentFind'
import { QuickSwitch } from './QuickSwitch'
import { TemporaryFileNotice } from './TemporaryFileNotice'
import { flushWindowBeforeClose } from './window-lifecycle'
import { applyReviewUpdate, notesAfterRequest, reviewAfterRequest, type ReviewUpdate } from './review-sync'
import { ParagraphEditor } from './ParagraphEditor'
import { captureArticleSelection } from './article-selection'
import { noteTaskPrompt } from '../../shared/note-task'
import type { NoteRangeAnchor } from '../../shared/types'
import { isAIConfigured } from '../../shared/ai'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CircleHelp, Check, FileText, FolderOpen, LoaderCircle as Loader2, Pause, Play, RotateCcw, Settings, Sparkles, X } from 'lucide-react'
import { errorText, speechText, t } from '@shared/i18n'
import { reconcileNotes, formatTasks } from '@shared/markdown'
import { parseDocumentCached as parseDocument } from '@shared/markdown-cache'
import { pairingOverview } from '@shared/pairing-overview'
import { useReadingPosition } from './hooks/useReadingPosition'
import { useToast } from './hooks/useToast'
import { type AppState, type Block, type DocUpdate, type LearnedWord, type Note, type NotesResult, type OpenedDocument, type Preferences, type ReadMode, type UiLang } from '@shared/types'
import { wordKey } from '@shared/words'
import { AssetScope, canSpeak, isLatin, paintNoteHighlights, quoteSelectionForRange } from './blocks'
import { UiProvider, useT, useUi } from './i18n'
import { detectDocumentLanguage } from './document-language'
import { ReadingLanguages, supportsEnglishTools } from './reading-languages'
import { useSpeech } from './useSpeech'
import logoMark from './assets/logo-mark.png'
import { editNoteDraftKey, listNoteDrafts, noteDraftKey, readNoteDrafts, writeNoteDraftChanges, mergeActiveNoteDrafts, isNoteDraftStorageKey, relocateNoteDraftKey, relocateNoteDrafts, relocateSpaceNoteDrafts, type NoteDraftEntry, type NoteDrafts } from './note-drafts'
import { NotesPanel } from './NotesPanel'
import { NoteEditor, type NoteEditorTarget } from './NoteEditor'
import { noteReadMode, resolveNoteBlock } from './note-location'
import { WordPopover } from './WordPopover'
import type { WordExplanation } from '@shared/word-help'
import { savedWordExplanation } from './word-cache'
import { SettingsModal } from './SettingsModal'
import { UsageGuide } from './UsageGuide'
import { normalizeQuoteText } from '@shared/quote-anchor'
import { TranslationUpdate } from './TranslationUpdate'
import type { TranslationUpdateInput } from '../../shared/translation-update'
import { TranslationNotice } from './TranslationNotice'
import type { AISettings } from '@shared/ai'
import { alignTranslatedBlocks } from '@shared/translation-alignment'
import { sentenceForRange } from './sentence-context'

import { inspectPairing } from '@shared/pairing-diagnostics'
import { PairingCheckDialog } from './PairingCheck'
import { buildLibraryTree, libraryErrorCopy, type LibraryNode } from './library-tree'
import type { LibraryChange } from '@shared/library'
import { relocatePath, relocateScroll } from '@shared/library-relocation'
import { ChangeReview } from './ChangeReview'
import { compareDocumentChanges, type DocumentChange } from '@shared/document-changes'
import type { SpaceSummary } from '@shared/spaces'
import { SpaceContext, SpaceOverview, spaceError } from './Spaces'
import { SpaceCover, SpaceSwitcher } from './SpaceSwitcher'
import { reducedSpaceMotion } from './space-motion'
import { CodexTaskPanel, codexErrorCopy } from './CodexTaskPanel'
import { useCodexTasks } from './useCodexTasks'

import type { Doc, Popover } from './types'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { WorkDrawer, type WorkDrawerTab } from './WorkDrawer'
import { readingPreferences } from './reading-preferences'
import { readingGeometryChanged } from './reading-layout'
import './workbench.css'
import { Reader } from './Reader'
import { WordsPanel } from './WordsPanel'
import { SelectionPopover } from './SelectionPopover'
import { nodeEl } from './reader-dom'

const EMPTY_NOTES: Note[] = []
export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [startupError, setStartupError] = useState(false)
  const [doc, setDoc] = useState<Doc | null>(null)
  const [status, setStatus] = useState('')
  const [speechNote, setSpeechNote] = useState('')
  const [notesOpen, setNotesOpen] = useState(false)
  const [wordsOpen, setWordsOpen] = useState(false)
  const [pop, setPop] = useState<Popover | null>(null)
  const [noteEditor, setNoteEditor] = useState<NoteEditorTarget | null>(null)
  const [pendingJump, setPendingJump] = useState<{ sourcePath: string; key: string; lang: 'source' | 'zh'; focus?: boolean } | null>(null)
  const pendingJumpRef = useRef(pendingJump)
  pendingJumpRef.current = pendingJump
  const documentRequest = useRef(0)
  const readingRestoreRef = useRef<{ request: number; path: string; key?: string; loaded: boolean } | null>(null)
  const wordRequests = useRef(new Map<string, string>())
  const [lightbox, setLightbox] = useState('')
  const { toast, show: flashToast } = useToast()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [spacesOpen, setSpacesOpen] = useState(false)
  const [codexOpen, setCodexOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  const [inlineChanges, setInlineChanges] = useState<DocumentChange[] | null>(null)
  const [paragraphEdit, setParagraphEdit] = useState<{path:string;documentId?:string;side:'source'|'zh';blockKey:string}|null>(null)
  const paragraphEditingRef = useRef(paragraphEdit)
  paragraphEditingRef.current = paragraphEdit
  const [noteRequest, setNoteRequest] = useState<{id:string;spaceId:string;relativePath:string;prompt:string;noteIds:string[]}|undefined>()
  const reviewedTask = useRef('')
  const [reviewRequest,setReviewRequest] = useState<{sourcePath:string;token:string}|null>(null)
  const speechSequence = useRef(createContinuousReading())
  const speechBaseSpeed = useRef(1)
  const codex = useCodexTasks(state?.activeSpaceId, state?.root)
  const [spaceTransition, setSpaceTransition] = useState<{ id: string; name: string; phase: 'opening' | 'ready' } | null>(null)
  const spaceTransitionRef = useRef(spaceTransition)
  spaceTransitionRef.current = spaceTransition
  const spaceSwitchPending = useRef(false)
  const [spaceContext, setSpaceContext] = useState<{ space: SpaceSummary; path?: string } | null>(null)
  const spaceOverviewRef = useRef<() => void>(() => undefined)
  spaceOverviewRef.current = () => { void showSpaces() }
  const [translationUpdate, setTranslationUpdate] = useState<{path:string; documentId?:string; input:TranslationUpdateInput} | null>(null)
  const [pairingOpen, setPairingOpen] = useState(false)
  const [aiSettings, setAISettings] = useState<AISettings | null>(null)
  const [translationRequested, setTranslationRequested] = useState<string | null>(null)
  useEffect(() => { setTranslationUpdate(null); setParagraphEdit(null); setInlineChanges(null); setNoteRequest(undefined); setReviewRequest(null) }, [doc?.sourcePath, state?.activeSpaceId])
  const [flash, setFlash] = useState<Set<string>>(new Set())
  const [changeFocus, setChangeFocus] = useState<{ sourcePath: string; key: string; lang: 'source' | 'zh' } | null>(null)
  const [activeNote, setActiveNote] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [drafts, setDrafts] = useState<NoteDrafts>(() => {
    try { return readNoteDrafts(window.localStorage) } catch { return {} }
  })
  const [draftPersisted, setDraftPersisted] = useState(true)
  const draftPersistedRef = useRef(true)
  const draftsRef = useRef(drafts)
  const storedDraftsRef = useRef(drafts)
  const knownSpaceRoots = useRef(new Map<string, string>())
  const [noteSaving, setNoteSaving] = useState(false)
  const [restoringReview, setRestoringReview] = useState(false)
  const [noteError, setNoteError] = useState('')
  const savingNoteRef = useRef(false)
  const pendingNoteSave = useRef<{ sourcePath: string; draftKey: string; target: Popover | NoteEditorTarget } | null>(null)
  const [compactWindow, setCompactWindow] = useState(() => window.matchMedia('(max-width: 1179px)').matches)
  const activeContextRef = useRef({ sourcePath: doc?.sourcePath, pop, noteEditor })
  activeContextRef.current = { sourcePath: doc?.sourcePath, pop, noteEditor }

  useEffect(() => {
    if (settingsOpen || guideOpen || spacesOpen || spaceContext || pairingOpen || noteEditor || lightbox || codexOpen) {
      setPop((current) => current?.mode === 'learn' ? null : current)
    }
  }, [settingsOpen, guideOpen, spacesOpen, spaceContext, pairingOpen, noteEditor, lightbox, codexOpen])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1179px)')
    const update = () => setCompactWindow(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  const scrollRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (spaceTransition?.phase !== 'ready') return
    const finished = spaceTransition
    let live = true
    const clear = () => { if (live) setSpaceTransition(current => current === finished ? null : current) }
    if (reducedSpaceMotion()) { clear(); return }
    // Animate opacity only: reading restoration measures block positions during this frame.
    // A fresh animation also replays when a cached space opens in the same React batch.
    const animation = scrollRef.current?.animate([{ opacity: .12 }, { opacity: 1 }], { duration: 320, easing: 'cubic-bezier(.2,.7,.2,1)' })
    // The animation timeline starts on a rendered frame, which may lag the wall clock.
    // Do not cancel it just because the overlay's minimum reveal time has elapsed.
    let revealTimer = 0
    const overlayReady = new Promise<void>(resolve => { revealTimer = window.setTimeout(resolve, 340) })
    void Promise.all([animation?.finished, overlayReady]).then(clear, () => {})
    const fallback = window.setTimeout(clear, 1500)
    return () => { live = false; window.clearTimeout(revealTimer); window.clearTimeout(fallback); animation?.cancel() }
  }, [spaceTransition])
  const restoreRef = useRef<{ key: string; top: number; lang?: string }[] | null>(null)
  const editingRef = useRef(false)
  const pendingRef = useRef<DocUpdate[]>([])
  const prevText = useRef<Map<string, string>>(new Map())
  const flashTimer = useRef<number>(0)
  const relocatedOpenRef = useRef<string | null>(null)
  const latestStateRef = useRef(state)
  const lastLibraryRevision = useRef(0)
  const reviewUpdates = useRef(new Map<string, ReviewUpdate>())
  const historyNavigating = useRef(false)
  const historyNavigationRef = useRef<(direction: 'back' | 'forward') => void>(() => undefined)
  historyNavigationRef.current = direction => { void navigateHistory(direction) }
  const openRequestedRef = useRef<(kind: 'file' | 'folder') => void>(() => undefined)
  openRequestedRef.current = kind => { void openRequested(kind) }
  const windowFlushRef = useRef<(requestId: string) => void>(() => undefined)
  windowFlushRef.current = requestId => { void flushWindow(requestId) }
  latestStateRef.current = state

  const readingPosition = useReadingPosition({ root: scrollRef, scope: state?.activeSpaceId ?? state?.root ?? '', path: doc?.sourcePath,
    blocked: () => !!readingRestoreRef.current || (latestStateRef.current?.activeSpaceId ?? latestStateRef.current?.root ?? '') !== (state?.activeSpaceId ?? state?.root ?? ''),
    save: (path, key) => window.api.saveScroll(path, key) })
  const onScroll = useCallback(() => { if (!spaceSwitchPending.current) readingPosition.onScroll() }, [readingPosition.onScroll])
  const flushReadingPosition = readingPosition.flush

  const speechNoteCb = useCallback((message: string) => setSpeechNote(message), [])
  const speech = useSpeech(speechNoteCb, (key) => {
    const next = speechSequence.current.next(doc?.sourcePath ?? '', key, doc?.source.blocks ?? [])
    if (!next) return
    speechBaseSpeed.current = state?.prefs.speed ?? 1
    speech.speak(next.key, next.text)
  })
  const stopSpeech = useCallback(() => { speechSequence.current.stop(); speech.stop() }, [speech.stop])

  const openDoc = useCallback(
    async (path: string, keepOnFailure = false) => {
      if (paragraphEditingRef.current) { flashToast(latestStateRef.current?.prefs.ui === 'zh' ? '先保存或结束当前段落微调，再切换文章。' : 'Save or finish the paragraph edit before switching articles.'); return null }
      // Capture immediately, even when the previous scroll frame has not run yet.
      readingPosition.capture()
      const flushedPosition = readingPosition.flush()
      const request = ++documentRequest.current
      const active = latestStateRef.current
      readingRestoreRef.current = { request, path, key: readingPosition.get(active?.activeSpaceId ?? active?.root ?? '', path, active?.scroll[path]), loaded: false }
      stopSpeech()
      setPop(null)
      setNoteEditor(null)
      setPairingOpen(false)
      setChangeFocus(null)
      setPendingJump(null)
      setActiveNote(null)
      try {
        await flushedPosition
        if (request !== documentRequest.current) return null
        const reviewBeforeRead = reviewUpdates.current.get(path)
        const opened = await window.api.openDoc(path)
        if (request !== documentRequest.current) return null
        prevText.current = new Map()
        const latestReview = reviewUpdates.current.get(path)
        const parsed = hydrate(opened)
        const next = latestReview && latestReview !== reviewBeforeRead ? applyReviewUpdate(parsed, latestReview) : parsed
        if (readingRestoreRef.current?.request === request) {
          const restore = readingRestoreRef.current
          if (restore.key && ![...next.source.blocks, ...(next.zh?.blocks ?? [])].some(block => block.key === restore.key)) restore.key = latestStateRef.current?.scroll[path]
          restore.loaded = true
        }
        setDoc(next)
        setSpaceTransition(current => current && current.id === latestStateRef.current?.activeSpaceId ? { ...current, phase: 'ready' } : current)
        return next
      } catch {
        if (request === documentRequest.current) {
          readingRestoreRef.current = null
          setSpaceTransition(null)
          if (!keepOnFailure) setDoc(null)
        }
        return null
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stopSpeech]
  )

  const applyState = useCallback(
    (next: AppState, openPath: string | null) => {
      const previous = latestStateRef.current
      const changedSpace = previous?.activeSpaceId !== next.activeSpaceId || previous?.root !== next.root
      if (changedSpace) {
        const nextSpace = next.spaces?.find(space => space.id === next.activeSpaceId)
        setSpaceTransition(current => nextSpace ? current?.id === nextSpace.id && current.phase === 'opening' ? current : { id: nextSpace.id, name: nextSpace.name, phase: 'opening' } : null)
        lastLibraryRevision.current = 0
        relocatedOpenRef.current = null
        restoreRef.current = null
        pendingRef.current = []
        wordRequests.current.clear()
        setSpacesOpen(!next.root)
        setSpaceContext(null)
        setNotesOpen(false)
        setWordsOpen(false)
        setStatus('')
        setDoc(null)
      }
      if (!changedSpace && previous && readingGeometryChanged(previous.prefs, next.prefs)) captureAnchor()
      latestStateRef.current = next
      rememberSpaceRoots(next.spaces ?? [])
      restoreSpaceDraftAliases(next)
      setState(next)
      if (next.libraryChange) libraryChangeRef.current(next.libraryChange)
      const target = openPath
      if (target && (changedSpace || activeContextRef.current.sourcePath !== target)) void openDoc(target)
      else if (target) return
      else {
        ++documentRequest.current
        readingRestoreRef.current = null
        setDoc(null)
        setPop(null)
        setNoteEditor(null)
        setPendingJump(null)
        setActiveNote(null)
        setSpaceTransition(current => current && current.id === next.activeSpaceId ? { ...current, phase: 'ready' } : current)
      }
    },
    [openDoc]
  )

  useEffect(() => {
    void window.api.getState().then((next) => {
      latestStateRef.current = next
      rememberSpaceRoots(next.spaces ?? [])
      restoreSpaceDraftAliases(next)
      setState(next)
      if (!next.root && (next.spaces?.length ?? 0) > 0) setSpacesOpen(true)
      if (next.libraryChange) libraryChangeRef.current(next.libraryChange)
      const target = next.openPath ?? null
      if (target) void openDoc(target)
    }).catch(() => setStartupError(true))
  }, [openDoc])

  const updateRef = useRef<(update: DocUpdate) => void>(() => undefined)
  updateRef.current = (update: DocUpdate) => {
    if (editingRef.current) pendingRef.current.push(update)
    else applyUpdate(update)
  }

  const libraryChangeRef = useRef<(change: LibraryChange) => void>(() => undefined)
  libraryChangeRef.current = (change) => {
    if (change.root && latestStateRef.current?.root !== change.root) return
    if (change.revision && change.revision <= lastLibraryRevision.current) return
    if (change.revision) lastLibraryRevision.current = change.revision
    const moves = change.relocations
    setState((current) => current ? {
      ...current, library: change.snapshot.entries, folders: change.snapshot.folders,
      libraryIssue: change.snapshot.issue,
      openPath: current.openPath ? relocatePath(current.openPath, moves) : null,
      scroll: relocateScroll(current.scroll, moves)
    } : current)
    if (!moves.length) return
    const context = activeContextRef.current
    const nextPath = context.sourcePath ? relocatePath(context.sourcePath, moves) : undefined
    const oldDrafts = draftsRef.current
    const nextDrafts = relocateNoteDrafts(oldDrafts, moves)
    persistDrafts(nextDrafts)
    const editor = context.noteEditor
    let nextEditor = editor && relocatePath(editor.sourcePath, moves) !== editor.sourcePath ? {
      ...editor, sourcePath: relocatePath(editor.sourcePath, moves),
      draftKey: (() => {
        const key = relocateNoteDraftKey(editor.draftKey, moves)
        return oldDrafts[editor.draftKey] && nextDrafts[key] !== oldDrafts[editor.draftKey] ? editor.draftKey : key
      })()
    } : editor
    const activeMoved = !!context.sourcePath && nextPath !== context.sourcePath
    const currentEntry = change.snapshot.entries.find((entry) => entry.path === nextPath)
    const translationMoved = !!doc && doc.sourcePath === context.sourcePath && !!currentEntry && (doc.zhPath ?? null) !== currentEntry.zhPath
    let nextPop = activeMoved && context.pop?.mode === 'learn' ? null : context.pop
    if (activeMoved && context.pop?.mode === 'note' && context.sourcePath && nextPath) {
      const originalKey = context.pop.draftKey ?? noteDraftKey(context.sourcePath, context.pop.lang, context.pop.block)
      const mappedKey = relocateNoteDraftKey(originalKey, moves)
      if (context.pop.draftKey) nextPop = {...context.pop,draftKey:mappedKey}
      if (oldDrafts[originalKey] && nextDrafts[mappedKey] !== oldDrafts[originalKey]) {
        const target = context.pop
        nextEditor = { sourcePath: nextPath, documentId: doc?.documentId, draftKey: originalKey, quote: target.quote, lang: target.lang,
          blockId: target.block.id, blockKey: target.block.key, quoteAnchor: target.quoteAnchor, quoteRange: target.quoteRange,
          originalComment: '', unavailable: false }
        nextPop = null
      }
    }
    if (nextEditor !== editor) setNoteEditor(nextEditor)
    if (nextPop !== context.pop) setPop(nextPop)
    const saving = pendingNoteSave.current
    if (saving) {
      saving.sourcePath = relocatePath(saving.sourcePath, moves)
      const key = relocateNoteDraftKey(saving.draftKey, moves)
      if (!oldDrafts[saving.draftKey] || nextDrafts[key] === oldDrafts[saving.draftKey]) saving.draftKey = key
      if (saving.target === editor && nextEditor) saving.target = nextEditor
      else if (saving.target === context.pop && nextPop) saving.target = nextPop
    }
    activeContextRef.current = { sourcePath: nextPath, pop: nextPop, noteEditor: nextEditor }
    if (activeMoved) wordRequests.current.clear()
    // Old unlink events must never mark the relocated document as missing.
    const movedFrom = new Set(moves.map((move) => move.from))
    pendingRef.current = pendingRef.current.filter((update) => !movedFrom.has(update.sourcePath) && !(translationMoved && update.sourcePath === context.sourcePath && update.side === 'zh'))
    setPendingJump((current) => current ? { ...current, sourcePath: relocatePath(current.sourcePath, moves) } : current)
    setTranslationRequested((current) => current ? relocatePath(current, moves) : current)
    readingPosition.relocate(latestStateRef.current?.activeSpaceId ?? latestStateRef.current?.root ?? '', path => relocatePath(path, moves))
    if (context.sourcePath && nextPath !== context.sourcePath) {
      ++documentRequest.current
      relocatedOpenRef.current = nextPath ?? null
      captureAnchor()
      setStatus('')
      setDoc((current) => {
        if (!current || current.sourcePath !== context.sourcePath || !nextPath) return current
        const entry = change.snapshot.entries.find((item) => item.path === nextPath)
        const zhPath = entry?.zhPath ?? (current.zhPath ? relocatePath(current.zhPath, moves) : null)
        const parent = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')))
        return { ...current, sourcePath: nextPath, dir: parent(nextPath), zhPath, zhDir: zhPath ? parent(zhPath) : null, missing: false }
      })
    } else if (translationMoved && currentEntry) {
      captureAnchor()
      setDoc((current) => current && current.sourcePath === context.sourcePath ? { ...current,
        zhPath: currentEntry.zhPath,
        zhDir: currentEntry.zhPath ? currentEntry.zhPath.slice(0, Math.max(currentEntry.zhPath.lastIndexOf('/'), currentEntry.zhPath.lastIndexOf('\\'))) : null
      } : current)
    }
  }

  useEffect(() => {
    const offState = window.api.onState(({ state: next, openPath }) => applyState(next, openPath))
    const offLibrary = window.api.onLibrary((library) => setState((s) => (s ? { ...s, library } : s)))
    const offManaged = window.api.onLibraryChange((change) => libraryChangeRef.current(change))
    const offStatus = window.api.onDocStatus(() => setStatus('updating'))
    const offDoc = window.api.onDoc((update) => updateRef.current(update))
    const offReview = window.api.onReview(update => {
      reviewUpdates.current.delete(update.sourcePath)
      reviewUpdates.current.set(update.sourcePath, update)
      if (reviewUpdates.current.size > 100) reviewUpdates.current.delete(reviewUpdates.current.keys().next().value!)
      setDoc(current => current ? applyReviewUpdate(current, update) : current)
    })
    const offHistory = window.api.onHistoryNavigate(direction => historyNavigationRef.current(direction))
    const offOpenRequested = window.api.onOpenRequested(kind => openRequestedRef.current(kind))
    const offWindowFlush = window.api.onWindowFlush(requestId => windowFlushRef.current(requestId))
    const offSpaces = window.api.onSpaces((spaces) => {
      rememberSpaceRoots(spaces)
      setState(current => current ? { ...current, spaces } : current)
    })
    const offOverview = window.api.onSpaceOverview(() => spaceOverviewRef.current())
    return () => {
      offState()
      offLibrary()
      offManaged()
      offStatus()
      offDoc()
      offReview()
      offHistory()
      offOpenRequested()
      offWindowFlush()
      offSpaces()
      offOverview()
    }
  }, [applyState])

  const applyAISettings = useCallback((next: AISettings) => {
    const profile = next.profiles[next.provider]
    setAISettings(next)
    setState((current) => current ? { ...current, hasKey: isAIConfigured(next), prefs: { ...current.prefs, model: profile.model } } : current)
    // A response issued using the previous service must not replace a new lookup.
    wordRequests.current.clear()
    setPop(null)
  }, [])

  useEffect(() => {
    let alive = true
    let version = 0
    const off = window.api.onAISettings((next) => { version++; if (alive) applyAISettings(next) })
    void window.api.getAISettings().then((next) => { if (alive && version === 0) applyAISettings(next) }).catch(() => {})
    return () => { alive = false; off() }
  }, [applyAISettings])

  const prefs = state?.prefs
  const appearance = readingPreferences(prefs ?? {})
  const ui: UiLang = prefs?.ui ?? 'en'
  const mode: ReadMode = doc?.zh ? prefs?.mode ?? 'source' : 'source'
  const sourceLanguage = useMemo(() => doc ? detectDocumentLanguage(doc.sourcePath, doc.sourceText, doc.source) : undefined, [doc?.sourcePath, doc?.sourceText])
  const translationLanguage = useMemo(() => doc?.zhText
    ? detectDocumentLanguage(doc.zhPath ?? '', doc.zhText, doc.zh ?? undefined)
    : 'zh', [doc?.zhPath, doc?.zhText])
  const readingLanguages = useMemo(() => ({ source: sourceLanguage, zh: translationLanguage }), [sourceLanguage, translationLanguage])
  const drawerTab: WorkDrawerTab | null = notesOpen ? 'notes' : wordsOpen ? 'words' : codexOpen ? 'ai' : null
  const sidebarVisible = !!prefs?.sidebar && !(drawerTab && compactWindow)
  useLayoutEffect(() => {
    if (codexOpen && (notesOpen || wordsOpen)) { captureAnchor(); setCodexOpen(false) }
  }, [notesOpen, wordsOpen])
  const readingHighlights = useMemo(() => {
    if (!changeFocus || changeFocus.sourcePath !== doc?.sourcePath) return flash
    return new Set([...flash, `${changeFocus.lang}:${changeFocus.key}`])
  }, [flash, changeFocus, doc?.sourcePath])

  useEffect(() => {
    document.documentElement.lang = ui === 'zh' ? 'zh-CN' : 'en'
  }, [ui])
  const hasZh = !!doc?.zh
  const showZh = mode !== 'source' && hasZh
  const knownWords = useMemo(() => new Set((doc?.words ?? []).map((item) => item.key)), [doc?.words])
  const aligned = useMemo(
    () => (doc?.zh ? alignTranslatedBlocks(doc.source.blocks, doc.zh.blocks, doc.sourceText, doc.zhText ?? '', doc.translationAlignment) : null),
    [doc?.source, doc?.zh, doc?.sourceText, doc?.zhText, doc?.translationAlignment]
  )
  const pairingInput = useMemo(() => doc ? ({
    sourceText: doc.sourceText, zhText: doc.zhText,
    source: doc.source, zh: doc.zh,
    alignment: doc.translationAlignment,
    alignmentState: doc.translationAlignmentState
  }) : null, [doc?.sourceText, doc?.zhText, doc?.source, doc?.zh, doc?.translationAlignment, doc?.translationAlignmentState])
  const pairing = useMemo(() => pairingInput ? pairingOverview(pairingInput, aligned ?? undefined) : null, [pairingInput, aligned])
  const pairingDetails = useMemo(() => pairingOpen && pairingInput ? inspectPairing(pairingInput) : null, [pairingOpen, pairingInput])

  useLayoutEffect(() => { restoreAnchor() }, [doc?.sourcePath, doc?.sourceText, doc?.zhText, doc?.assetVersion, mode, drawerTab, sidebarVisible, prefs?.fontSize, prefs?.fontFamily, prefs?.lineHeight, prefs?.readingWidth, prefs?.bilingualLayout])

  useLayoutEffect(
    () => paintNoteHighlights(scrollRef.current, doc?.notes ?? [], activeNote),
    [doc?.notes, doc?.sourceText, doc?.zhText, mode, activeNote, state?.prefs.fontSize]
  )

  useLayoutEffect(() => {
    const target = changeFocus && changeFocus.sourcePath === doc?.sourcePath
      ? scrollRef.current?.querySelector<HTMLElement>(`[data-key="${cssEscape(changeFocus.key)}"][data-lang="${changeFocus.lang}"]`)
      : null
    if (target) target.dataset.currentChange = 'true'
    return () => { if (target) delete target.dataset.currentChange }
  }, [changeFocus, doc?.sourcePath, doc?.sourceText, doc?.zhText, mode])

  // Restore last read position when a document first opens.
  useLayoutEffect(() => {
    const root = scrollRef.current
    const restore = readingRestoreRef.current
    if (!doc || !root || !restore?.loaded || restore.path !== doc.sourcePath || restore.request !== documentRequest.current) return
    if (!pendingJumpRef.current && relocatedOpenRef.current !== doc.sourcePath) {
      if (!restore.key) { root.scrollTop = 0; root.querySelectorAll<HTMLElement>('[data-reading-column]').forEach(column => { column.scrollTop = 0 }) }
      else {
        const el = root.querySelector<HTMLElement>(`[data-key="${cssEscape(restore.key)}"]`)
        if (el) { const container = el.closest<HTMLElement>('[data-reading-column]') ?? root; container.scrollTop += el.getBoundingClientRect().top - container.getBoundingClientRect().top - 12 }
      }
    }
    relocatedOpenRef.current = null
    // Layout resets and the restoration itself may emit scroll events. Only resume saves
    // after the browser has settled this document; an older callback cannot release a newer open.
    const frame = requestAnimationFrame(() => { if (readingRestoreRef.current === restore) readingRestoreRef.current = null })
    return () => cancelAnimationFrame(frame)
  }, [doc])

  useEffect(() => {
    if (!pop && !noteEditor && !paragraphEdit) {
      editingRef.current = false
      if (pendingRef.current.length) drainPending()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pop, noteEditor, paragraphEdit])

  useLayoutEffect(() => {
    if (!pendingJump || !doc || doc.sourcePath !== pendingJump.sourcePath) return
    if (mode !== 'bilingual' && mode !== pendingJump.lang) return
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-key="${cssEscape(pendingJump.key)}"][data-lang="${pendingJump.lang}"]`)
    if (el) {
      // Notes and revision locations must remain visible in reveal-translation mode.
      for (let details = el.closest<HTMLDetailsElement>('details.pair-translation'); details; details = details.parentElement?.closest<HTMLDetailsElement>('details.pair-translation') ?? null) {
        details.open = true
        details.dispatchEvent(new Event('duck:reveal-translation'))
      }
      el.scrollIntoView({ block: 'center', behavior: 'instant' })
      if (!noteEditor && pendingJump.focus !== false) {
        el.tabIndex = -1
        el.focus({ preventScroll: true })
      }
      setFlash(new Set([`${pendingJump.lang}:${pendingJump.key}`]))
      window.clearTimeout(flashTimer.current)
      flashTimer.current = window.setTimeout(() => setFlash(new Set()), 1900)
    } else flashToast(t(ui, 'noteLocateFailed'))
    setPendingJump(null)
  }, [pendingJump, mode, noteEditor, doc?.sourcePath, doc?.sourceText, doc?.zhText])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (event.defaultPrevented || target.closest('dialog')) return
      // The native dialog handles Escape and keeps reader shortcuts inactive.
      if (pairingOpen || guideOpen || spacesOpen || spaceContext || quickOpen || paragraphEdit) return
      if (event.key === 'Escape') {
        if (settingsOpen) return
        else if (noteEditor) setNoteEditor(null)
        else if (pop) setPop(null)
        else if (lightbox) setLightbox('')
        else if (speech.playing) stopSpeech()
        return
      }
      if (noteEditor || settingsOpen) return
      if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.isContentEditable) {
        return
      }
      const command = event.metaKey || event.ctrlKey
      if (command && event.key.toLowerCase() === 'f') { event.preventDefault(); setFindOpen(true); requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.document-find input')?.focus()); if (doc?.zh) void savePrefs({mode:'bilingual'}); return }
      if (command && event.key.toLowerCase() === 'k') { event.preventDefault(); setQuickOpen(true); return }
      if (command && event.code === 'Backslash') { event.preventDefault(); toggleSidebar(); return }
      if (command && ['+','=','-','0'].includes(event.key)) { event.preventDefault(); void savePrefs({fontSize: event.key === '0' ? 18 : Math.max(12, Math.min(40, (state?.prefs.fontSize ?? 18) + (event.key === '-' ? -1 : 1)))}); return }
      if (event.altKey && ['ArrowUp','ArrowDown'].includes(event.key)) {
        event.preventDefault()
        const flatten = (nodes: LibraryNode[]): import('../../shared/types').LibraryEntry[] => nodes.flatMap(node => node.kind === 'article' ? [node.entry] : flatten(node.children))
        const list = state?.root ? flatten(buildLibraryTree(state.root,state.library,state.folders ?? [],false,state.prefs.librarySort)) : []
        const index = list.findIndex(entry => entry.path === doc?.sourcePath), next = list[index + (event.key === 'ArrowDown' ? 1 : -1)]
        if (next) void openDoc(next.path)
        return
      }
      if (event.altKey && event.key === 'Enter') {
        event.preventDefault()
        openKeyboardSelection()
      } else if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        setSettingsOpen(true)
      } else if (!event.metaKey && !event.ctrlKey && (event.key === '1' || event.key === '2' || event.key === '3')) {
        requestReadMode(event.key === '1' ? 'source' : event.key === '2' ? 'zh' : 'bilingual')
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'b') {
        captureAnchor()
        setNotesOpen((v) => !v)
        setWordsOpen(false)
        setCodexOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pop, noteEditor, lightbox, speech.playing, hasZh, stopSpeech, settingsOpen, pairingOpen, guideOpen, spacesOpen, spaceContext, quickOpen, paragraphEdit, doc, state?.hasKey, state?.prefs, ui, drawerTab, sidebarVisible, compactWindow])

  useEffect(() => {
    const task = codex.snapshot?.task
    if (!task || task.phase !== 'review' || !task.noteIds?.length || reviewedTask.current === `${task.id}:${task.updatedAt}` || !doc || !state?.root) return
    const relative = relativeInRoot(state.root, doc.sourcePath)
    if (task.relativePath !== relative) return
    reviewedTask.current = `${task.id}:${task.updatedAt}`
    const note = doc.notes.find(item => task.noteIds!.includes(item.id))
    if (note) { setCodexOpen(false); setNotesOpen(true); setWordsOpen(false); jumpToNote(note) }
    setReviewRequest({sourcePath:doc.sourcePath,token:`${task.id}:${task.updatedAt}`})
  }, [codex.snapshot?.task?.phase, codex.snapshot?.task?.updatedAt, doc?.sourcePath, doc?.notes])

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!isNoteDraftStorageKey(event.key)) return
      try {
        const incoming = readNoteDrafts(window.localStorage)
        const context = activeContextRef.current, active: NoteDrafts = {}
        const popup = context.pop, editor = context.noteEditor
        if (popup?.mode === 'note' && context.sourcePath) {
          const key = popup.draftKey ?? noteDraftKey(context.sourcePath, popup.lang, popup.block)
          active[key] = { quote: popup.quote, comment: '', quoteAnchor: popup.quoteAnchor, quoteRange: popup.quoteRange }
        }
        if (editor) active[editor.draftKey] = { quote: editor.quote, comment: editor.originalComment, quoteAnchor: editor.quoteAnchor, quoteRange: editor.quoteRange, ...(editor.noteId ? {expectedComment:editor.originalComment} : {}) }
        const {drafts:merged,forks} = mergeActiveNoteDrafts(storedDraftsRef.current, draftsRef.current, incoming, active)
        storedDraftsRef.current = incoming
        if (forks.size) {
          const popupKey = popup && context.sourcePath ? popup.draftKey ?? noteDraftKey(context.sourcePath, popup.lang, popup.block) : ''
          const nextPopup = popup && forks.has(popupKey) ? {...popup,draftKey:forks.get(popupKey)!} : popup
          const nextEditor = editor && forks.has(editor.draftKey) ? {...editor,draftKey:forks.get(editor.draftKey)!} : editor
          if (nextPopup !== popup) setPop(nextPopup)
          if (nextEditor !== editor) setNoteEditor(nextEditor)
          activeContextRef.current = {...context,pop:nextPopup,noteEditor:nextEditor}
          const saving = pendingNoteSave.current
          if (saving && forks.has(saving.draftKey)) {
            saving.draftKey = forks.get(saving.draftKey)!
            if (saving.target === popup && nextPopup) saving.target = nextPopup
            else if (saving.target === editor && nextEditor) saving.target = nextEditor
          }
          setNoteError(latestStateRef.current?.prefs.ui === 'zh' ? '另一窗口更新了此草稿。你的输入已保留为独立副本，两份都可以继续编辑。' : 'Another window changed this draft. Your input is kept as a separate copy; both versions remain available.')
        }
        persistDrafts(merged)
      } catch { /* This window retains its in-memory drafts when storage is unavailable. */ }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (paragraphEditingRef.current || !draftPersistedRef.current && listNoteDrafts(draftsRef.current).length > 0) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [])

  const notes = doc?.notes ?? EMPTY_NOTES
  const openNotes = notes.filter((note) => note.status !== 'resolved')
  const activeDraftKey = doc && pop ? pop.draftKey ?? noteDraftKey(doc.sourcePath, pop.lang, pop.block) : ''
  const activeDraft = drafts[activeDraftKey]
  const draftEntries = useMemo(() => listNoteDrafts(drafts).filter(entry => !state?.root || pathInSpace(draftPathInCurrentSpace(entry), state.root)), [drafts,state?.root,state?.spaces,state?.spaceRootAliases])
  const panelDrafts = useMemo(() => draftEntries.map((entry) => {
    const targetPath = draftPathInCurrentSpace(entry)
    const isCurrent = targetPath === doc?.sourcePath
    const saved = isCurrent && entry.kind === 'note' ? notes.find((note) => note.id === entry.target) : undefined
    const target = saved ?? draftLocation(entry)
    const unavailable = isCurrent && (entry.kind === 'note' && !saved || !resolveNoteBlock(target, doc!.source.blocks, doc!.zh?.blocks ?? null).block)
    return {
      ...entry, isCurrent, isEdit: entry.kind === 'note', unavailable,
      documentLabel: (state?.library.find((item) => item.path === targetPath)?.title ?? entry.sourcePath.split(/[/\\]/).slice(-2).join('/')) + (targetPath !== entry.sourcePath ? (ui === 'zh' ? ' · 旧位置草稿' : ' · Draft from previous location') : '')
    }
  }).sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent)), [draftEntries,doc?.sourcePath,doc?.source,doc?.zh,notes,state?.library,ui])
  const editorComment = noteEditor ? drafts[noteEditor.draftKey]?.comment ?? noteEditor.originalComment : ''

  const documentChanges = state?.library.find(entry => entry.path === doc?.sourcePath)?.changes
  const hasCurrentDrafts = panelDrafts.some(draft => draft.isCurrent) || !!paragraphEdit && paragraphEdit.path === doc?.sourcePath
  const documentStatus = useMemo(() => <>{state?.temporaryFile && doc && <TemporaryFileNotice path={state.temporaryFile} ui={ui} onAddFolder={addTemporaryFolder} />}{doc && !doc.missing && <ChangeReview key={doc.documentId ?? doc.sourcePath}
          sourcePath={doc.sourcePath} documentId={doc.documentId} sourceText={doc.sourceText} zhText={doc.zhText}
          version={doc.assetVersion} summary={documentChanges} ui={ui}
          autoShowRevision={reviewRequest?.sourcePath === doc.sourcePath ? reviewRequest.token : undefined} onInlineChanges={setInlineChanges} hasDrafts={hasCurrentDrafts} onLocate={locateChange} onClose={() => setChangeFocus(null)} onReload={() => void openDoc(doc.sourcePath, true)} />}{doc && !doc.missing && (
            <TranslationNotice
              key={doc.sourcePath}
              sourcePath={doc.sourcePath}
              documentId={doc.documentId}
              documentVersion={doc.assetVersion}
              hasTranslation={hasZh}
              hasKey={state?.hasKey ?? false}
              requested={translationRequested === doc.sourcePath}
              ui={ui}
              onSettings={() => setSettingsOpen(true)}
              onSync={() => { if (canPreviewTranslation()) setTranslationUpdate({path:doc.sourcePath,documentId:doc.documentId,input:{mode:'incremental'}}) }}
              onReady={() => {
                const path = doc.sourcePath
                void openDoc(path).then((opened) => {
                  if (opened && activeContextRef.current.sourcePath === path) {
                    void savePrefs({ mode: 'bilingual' })
                    setTranslationRequested(null)
                  }
                })
              }}
              onDismiss={() => {
                setTranslationRequested(null)
              }}
            />
          )}</>, [doc, documentChanges, hasCurrentDrafts, state?.hasKey, ui, mode, reviewRequest, translationRequested, openDoc, state?.temporaryFile])


  if (!state) {
    const zh = /^zh\b/i.test(navigator.language)
    return (
      <div className="welcome">
        <div className="card" role={startupError ? 'alert' : 'status'}>
          <h1>MD Duck</h1>
          {startupError ? <>
            <p>{zh ? '暂时无法打开阅读界面，请重新启动。文章和已保存的批注不受影响。' : 'The reader could not start. Restart the app; your articles and saved notes are preserved.'}</p>
            <button className="btn primary" onClick={() => void window.api.restartStartup()}>{zh ? '重新启动' : 'Restart'}</button>
          </> : <p className="startup-loading"><Loader2 className="spin" size={18} />{zh ? '正在打开阅读内容…' : 'Opening your reading…'}</p>}
        </div>
      </div>
    )
  }

  const quickDialog = quickOpen && <QuickSwitch articles={state.library} spaces={state.spaces ?? []} ui={ui} onChoose={(target, newWindow) => { if (target.kind === 'article') { if (newWindow) void openArticleWindow(target.id); else void openDoc(target.id) } else if (newWindow) void window.api.openSpaceWindow(target.id).catch(error => flashToast(spaceError(error,ui))); else void switchToSpace(target.id).catch(error => flashToast(spaceError(error,ui))) }} onClose={() => setQuickOpen(false)} />
  const settingsDialog = settingsOpen && <SettingsModal
    state={state} onPrefs={savePrefs} aiSettings={aiSettings} onAISettings={applyAISettings}
    onClose={() => setSettingsOpen(false)}
  />
  const guideDialog = guideOpen && <UsageGuide ui={ui} onClose={() => setGuideOpen(false)} />
  const activeSpace = state.spaces?.find(space => space.id === state.activeSpaceId)
  const spacesDialog = <SpaceOverview open={spacesOpen} ui={ui} spaces={state.spaces ?? []} activeSpaceId={state.activeSpaceId ?? null}
    onOpen={switchToSpace}
    onAdd={addSpace}
    onRemove={async id => { if (await prepareSpaceChange()) { const opened = await window.api.removeSpace(id); applyState(opened.state, opened.openPath) } }}
    onRelocate={async id => { if (await prepareSpaceChange()) { const opened = await window.api.relocateSpace(id); applyState(opened.state, opened.openPath) } }}
    onContext={space => setSpaceContext({ space, path: space.id === state.activeSpaceId && !doc?.missing ? doc?.sourcePath : undefined })}
    onClose={() => setSpacesOpen(false)} />
  const spaceContextDialog = spaceContext && <SpaceContext ui={ui} space={spaceContext.space} path={spaceContext.path} onClose={() => setSpaceContext(null)} />
  const codexPanel = activeSpace && <CodexTaskPanel embedded open={codexOpen} ui={ui} space={activeSpace} noteRequest={noteRequest} engine={codex.engine} onEngine={codex.setEngine} onSettings={() => setSettingsOpen(true)}
    relativePath={doc && pathInSpace(doc.sourcePath, activeSpace.root) ? doc.sourcePath.replaceAll('\\', '/').slice(activeSpace.root.replaceAll('\\', '/').replace(/\/$/, '').length + 1) : undefined}
    snapshot={codex.snapshot} loading={codex.loading || codex.checking} busy={codex.busy} controlBusy={codex.controlBusy} replyBusy={codex.replyBusy} error={codex.error}
    onClose={() => { captureAnchor(); setCodexOpen(false); document.querySelector<HTMLButtonElement>('.space-ai-entry')?.focus() }}
    onRefresh={() => void codex.check().catch(() => {})} onStart={async input => { await codex.start(input); setNoteRequest(undefined) }} onStop={codex.stop} onTakeover={codex.takeover} onRespond={codex.respond}
    onReview={path => {
      const normalized = path.replaceAll('\\', '/')
      if (normalized.split('/').some(part => part === '..' || part === '.')) return
      const absolute = normalized.startsWith('/') || /^[a-z]:\//i.test(normalized) ? path : activeSpace.root.replace(/[/\\]$/, '') + '/' + normalized
      if (!pathInSpace(absolute, activeSpace.root)) { flashToast(ui === 'zh' ? '这个文件不在当前空间中。' : 'This file is outside the current space.'); return }
      if (/\.(md|markdown)$/i.test(absolute)) void openDoc(absolute, true)
      else void window.api.reveal(absolute).catch(() => flashToast(ui === 'zh' ? '暂时无法定位这个文件。' : 'This file could not be located.'))
    }} onContext={() => setSpaceContext({ space: activeSpace, path: doc && !doc.missing ? doc.sourcePath : undefined })} />

  const wordsPanel = doc ? (
        <WordsPanel embedded
          words={doc.words}
          onJump={item => { const unique = (matches:Block[]) => matches.length === 1 ? matches[0] : undefined; const block = unique(doc.source.blocks.filter(block => !!item.blockId && block.id === item.blockId)) ?? unique(doc.source.blocks.filter(block => block.key === item.blockKey)) ?? unique(doc.source.blocks.filter(block => !!item.sentence && block.text.includes(item.sentence))); if (block) revealBlock(doc.sourcePath,block.key,'source'); else flashToast(t(ui,'noteLocateFailed')) }}
          onListen={(item) => {
            const list = item ? [item] : doc.words
            const script = list.map((entry) => `${entry.word}. ${entry.sentence}`).join(' ')
            if (script.trim()) {
              speakText('words', script)
            }
          }}
          onDelete={(id) => void updateWords(doc.sourcePath, () => window.api.deleteWord(doc.sourcePath, id, doc.documentId)).catch(reportReviewError)}
          onClose={() => setWordsOpen(false)}
        />
      ) : <p className="work-drawer-empty">{ui === 'zh' ? '打开一篇文章，查看收集的单词。' : 'Open an article to view its vocabulary.'}</p>

  const notesPanel = (doc || panelDrafts.length > 0) ? (
        <NotesPanel embedded
          notes={notes}
          activeId={activeNote}
          onJump={jumpToNote}
          onEdit={editNote}
          drafts={panelDrafts}
          onResumeDraft={(key) => void resumeDraft(key)}
          onGiveToAI={list => {
            if (!doc || !state.activeSpaceId || !state.root) return
            setNoteRequest({id:crypto.randomUUID(),spaceId:state.activeSpaceId,relativePath:relativeInRoot(state.root,doc.sourcePath),prompt:noteTaskPrompt(relativeInRoot(state.root,doc.sourcePath),list,ui),noteIds:list.map(note => note.id)})
            setNotesOpen(false); setWordsOpen(false); setCodexOpen(true); void codex.check().catch(() => {})
          }}
          onCopy={(list) => void copyTasks(list)}
          onStatus={(id, s) => { if (doc) void updateNotes(doc.sourcePath, () => window.api.setNoteStatus(doc.sourcePath, id, s, doc.documentId)).catch(reportReviewError) }}
          onDelete={(id) => { if (doc) void updateNotes(doc.sourcePath, () => window.api.deleteNote(doc.sourcePath, id, doc.documentId)).catch(reportReviewError) }}
          onClose={() => setNotesOpen(false)}
        />
      ) : <p className="work-drawer-empty">{ui === 'zh' ? '打开一篇文章，查看和整理批注。' : 'Open an article to review its notes.'}</p>

  if (!state.root && !doc && !state.temporaryFile && listNoteDrafts(drafts).length === 0) {
    return (
      <UiProvider value={ui}>
        <Welcome dragOver={dragOver} setDragOver={setDragOver} onDrop={onDropPath} noRoot onPrefs={savePrefs} onSettings={() => setSettingsOpen(true)} onGuide={() => setGuideOpen(true)} />
        <div className="welcome-spaces"><SpaceSwitcher ui={ui} spaces={state.spaces ?? []} activeSpaceId={state.activeSpaceId ?? null}
          onSwitch={id => switchToSpace(id, false)} onAdd={addSpace} onManage={() => void showSpaces()} /></div>
        {quickDialog}
        {toast && <div className="toast" role="status">{toast}</div>}
        {settingsDialog}
        {guideDialog}
        {spacesDialog}
        {spaceContextDialog}
      </UiProvider>
    )
  }


  return (
    <UiProvider value={ui}>
    <ReadingLanguages.Provider value={readingLanguages}>
    <AssetScope.Provider value={doc?.assetScope}>
    <div
      className={`app workbench${drawerTab ? ' drawer-open' : ''}${spaceTransition?.phase === 'ready' ? ' space-enter' : ''}`}
      data-theme={appearance.theme} data-font={appearance.fontFamily} data-width={appearance.readingWidth}
      style={{ ['--fs' as string]: `${appearance.fontSize}px`, ['--reading-line-height' as string]: appearance.lineHeight }}
      onClickCapture={event => {
        if (spaceTransition?.phase === 'opening' && !(event.target as HTMLElement).closest('.space-switcher')) { event.preventDefault(); event.stopPropagation() }
      }}
      onKeyDownCapture={event => {
        if (spaceTransition?.phase === 'opening' && !(event.target as HTMLElement).closest('.space-switcher')) { event.preventDefault(); event.stopPropagation() }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget === null) setDragOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        if (spaceTransition?.phase === 'opening') return
        const file = e.dataTransfer.files[0]
        if (file) void onDropPath(window.api.pathForFile(file))
      }}
    >
      <Sidebar
        state={state}
        visible={sidebarVisible}
        doc={doc}
        onOpen={(path) => void openDoc(path)}
        onPrefs={savePrefs}
        onJump={jumpToHeading}
        onPickRoot={() => void showSpaces()}
        onOpenNewWindow={path => void openArticleWindow(path)}
        onFileMenu={(path, position) => void showFileMenu(path, position)}
        onLibraryChange={(change) => libraryChangeRef.current(change)}
        onError={flashToast}
        onGuide={() => setGuideOpen(true)}
        pendingSpaceId={spaceTransition?.phase === 'opening' ? spaceTransition.id : undefined}
        onSwitchSpace={id => switchToSpace(id, false)} onAddSpace={addSpace}
      />

      <div className="main">
        <Topbar
          doc={doc}
          prefs={{ ...prefs!, mode }}
          sidebarVisible={sidebarVisible}
          onToggleSidebar={toggleSidebar}
          onSettings={() => setSettingsOpen(true)}
          space={activeSpace}
          spaces={state.spaces ?? []}
          pendingSpaceId={spaceTransition?.phase === 'opening' ? spaceTransition.id : undefined}
          onSwitchSpace={id => switchToSpace(id, false)}
          onAddSpace={addSpace}
          codexSnapshot={codex.snapshot}
          codexControlBusy={codex.controlBusy}
          codexOpen={codexOpen}
          onCodex={() => { captureAnchor(); setCodexOpen(value => !value); if (!codexOpen) { setNotesOpen(false); setWordsOpen(false); void codex.check().catch(() => {}) } }}
          onCodexStop={() => void codex.stop().catch(reason => flashToast(codexErrorCopy(String(reason), ui)))}
          onSpaces={() => void showSpaces()}
          openCount={openNotes.length}
          notesOpen={notesOpen}
          wordCount={doc?.words.length ?? 0}
          wordsOpen={wordsOpen}
          status={status}
          speechNote={speechNote}
          onPrefs={savePrefs}
          onToggleNotes={() => {
            captureAnchor()
            if (codexOpen) setCodexOpen(false)
            setNotesOpen((v) => !v)
            setWordsOpen(false)
          }}
          onReadMode={requestReadMode}
          onToggleWords={() => {
            captureAnchor()
            if (codexOpen) setCodexOpen(false)
            setWordsOpen((v) => !v)
            setNotesOpen(false)
          }}
        />

        {spaceTransition && <div key={spaceTransition.id} className="space-opening" data-phase={spaceTransition.phase} role="status" aria-live="polite">
          <div className="space-opening-label"><SpaceCover space={state.spaces?.find(space => space.id === spaceTransition.id)} /><span>{spaceTransition.phase === 'opening' ? <Loader2 className="spin" size={14} /> : <Check size={14} />}{spaceTransition.phase === 'opening' ? (ui === 'zh' ? `正在打开 ${spaceTransition.name}…` : `Opening ${spaceTransition.name}…`) : spaceTransition.name}</span></div>
        </div>}



        {findOpen && doc && <DocumentFind root={scrollRef} version={`${doc.sourcePath}:${doc.assetVersion}:${mode}:${prefs?.bilingualLayout}:${paragraphEdit?.blockKey ?? ''}:${inlineChanges?.length ?? 'off'}`} ui={ui} onClose={() => setFindOpen(false)} />}
        <div className="scroll" ref={scrollRef} onScrollCapture={onScroll}>

          {doc ? (
            <Reader
              status={documentStatus}
              doc={doc}
              mode={mode}
              layout={prefs?.bilingualLayout ?? 'parallel'}
              showZh={showZh}
              aligned={aligned}
              pairing={pairing}
              onCheckPairing={() => { setPop(null); setPairingOpen(true) }}
              flash={readingHighlights}
              notes={notes}
              speaking={speech.playing}
              onImage={setLightbox}
              restoring={restoringReview}
              onRestore={() => void restoreReview()}
              onRevealLegacy={() => void window.api.revealLegacyReview(doc.sourcePath).catch(reportReviewError)}
              onCloseDocument={closeDocument}
              onAssociated={(_result, path) => { void refreshReviewState(path) }}
              onSpeak={speakBlock}
              onSelect={(block, quote, lang, rect, sentence, quoteAnchor, quoteRange) => {
                editingRef.current = true
                setPop({
                  block,
                  quote,
                  lang,
                  sentence,
                  quoteAnchor, quoteRange,
                  mode: 'menu',
                  anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
                  x: rect.left + rect.width / 2,
                  y: rect.bottom + 8
                })
              }}
              onAnnotate={(block, lang) => openPopover(block, block.text.trim(), lang, 'note')}
              onTranslate={(block, lang) => translateBlock(block, lang)}
              onUpdateTranslation={(block, mode) => {
                if (!canPreviewTranslation()) return
                const row = aligned?.rows.find(row => row.zh?.key === block.key)
                setTranslationUpdate({path:doc.sourcePath,documentId:doc.documentId,input:{mode,targetKey:block.key,sourceKey:row?.source?.key}})
              }}
              onEdit={(block, side) => { if (paragraphEditingRef.current) return; editingRef.current = true; setPop(null); setParagraphEdit({path:doc.sourcePath,documentId:doc.documentId,side,blockKey:block.key}) }}
              inlineChanges={inlineChanges}
              editing={paragraphEdit?.path === doc.sourcePath ? {side:paragraphEdit.side,blockKey:paragraphEdit.blockKey,node:<ParagraphEditor key={`${paragraphEdit.path}:${paragraphEdit.side}:${paragraphEdit.blockKey}`} sourcePath={paragraphEdit.path} documentId={paragraphEdit.documentId} side={paragraphEdit.side} blockKey={paragraphEdit.blockKey} ui={ui} onCancel={() => { paragraphEditingRef.current = null; setParagraphEdit(null) }} onSaved={result => { const path = paragraphEdit.path; paragraphEditingRef.current = null; setParagraphEdit(null); void openDoc(path,true).then(() => { if (result.blockKey) setPendingJump({sourcePath:path,key:result.blockKey,lang:result.side}) }) }} />} : undefined}
              onSelectionError={() => flashToast(ui === 'zh' ? '一次最多选择 100 段，请缩小范围后批注。' : 'Select up to 100 paragraphs per note.')}
              onWord={learnWord}
              knownWords={knownWords}
              activeWord={pop?.mode === 'learn' && pop.sourcePath === doc.sourcePath && !settingsOpen && !noteEditor && !lightbox ? pop.wordOccurrence ?? null : null}
            />
          ) : !state.root ? (
            <Welcome dragOver={dragOver} setDragOver={setDragOver} onDrop={onDropPath} noRoot onPrefs={savePrefs} onSettings={() => setSettingsOpen(true)} onGuide={() => setGuideOpen(true)} />
          ) : (
            <div className="empty-reader">
              <FileText size={28} />
              <p>{state.library.length ? t(ui, 'pickArticle') : t(ui, 'noMarkdownInFolder')}</p>
              <span>{t(ui, 'autoUpdateHint')}</span>
            </div>
          )}
        </div>

        {speech.playing && (
          <div className="speechbar">
            <button className="play" onClick={() => speech.toggle()} title={speech.playing.paused ? t(ui, 'resume') : t(ui, 'pause')} aria-label={speech.playing.paused ? t(ui, 'resume') : t(ui, 'pause')}>
              {speech.playing.paused ? <Play size={16} /> : speech.playing.preparing ? <Loader2 className="spin" size={16} /> : <Pause size={16} />}
            </button>
            <div className="speech-speeds" aria-label={ui === 'zh' ? '朗读速度' : 'Reading speed'}>{[.8,1,1.2].map(speed => <button key={speed} className="btn small ghost" aria-pressed={prefs?.speed === speed} onClick={() => { speech.setRate(speed / speechBaseSpeed.current); void savePrefs({speed}) }}>{speed.toFixed(1)}×</button>)}</div>
            <span className="label">{speech.playing.paused ? t(ui, 'paused') : speechText(ui, speechNote) || t(ui, 'reading')}</span>
            {doc?.source.blocks.some((block) => block.key === speech.playing?.key) && <button onClick={replay} title={t(ui, 'replay')} aria-label={t(ui, 'replay')}>
              <RotateCcw size={15} />
            </button>}
            <button onClick={() => speech.stop()} title={t(ui, 'stop')} aria-label={t(ui, 'stop')}>
              <X size={16} />
            </button>
          </div>
        )}
      </div>

      <WorkDrawer active={drawerTab} ui={ui} notes={notesPanel} words={wordsPanel} ai={codexPanel}
        noteCount={openNotes.length} wordCount={doc?.words.length ?? 0} available={{notes:true,words:true,ai:!!activeSpace}}
        onTab={tab => { captureAnchor(); setNotesOpen(tab === 'notes'); setWordsOpen(tab === 'words'); setCodexOpen(tab === 'ai'); if (tab === 'ai') void codex.check().catch(() => {}) }}
        onClose={() => { captureAnchor(); setNotesOpen(false); setWordsOpen(false); setCodexOpen(false); document.querySelector<HTMLButtonElement>(drawerTab === 'ai' ? '.space-ai-entry' : drawerTab === 'words' ? '.words-toggle' : '.panel-toggle')?.focus() }}
        onBeforeResize={captureAnchor} onAfterResize={restoreAnchor} />

      {quickDialog}
      {translationUpdate && doc?.sourcePath === translationUpdate.path && <TranslationUpdate sourcePath={translationUpdate.path} documentId={translationUpdate.documentId} input={translationUpdate.input} ui={ui} onClose={() => setTranslationUpdate(null)} onApplied={() => void openDoc(translationUpdate.path, true)} />}
      {guideDialog}
      {pairingOpen && pairingDetails && doc && (
        <PairingCheckDialog
          report={pairingDetails} ui={ui} sourcePath={doc.sourcePath} zhPath={doc.zhPath} documentId={doc.documentId} hasDrafts={hasCurrentDrafts} onLocked={() => { const path = doc.sourcePath; void window.api.getState().then(next => { if (activeContextRef.current.sourcePath !== path) return; latestStateRef.current = next; setState(next); void openDoc(path, true) }) }}
          onClose={() => setPairingOpen(false)}
          onLocate={(location) => {
            setPairingOpen(false)
            if (location.blockKey) revealBlock(doc.sourcePath, location.blockKey, location.side)
          }}
        />
      )}

      {noteEditor && (
        <NoteEditor
          key={noteEditor.draftKey}
          target={noteEditor}
          comment={editorComment}
          hasDraft={!!drafts[noteEditor.draftKey]}
          persisted={draftPersisted}
          saving={noteSaving}
          error={noteError}
          onComment={updateEditorDraft}
          onSave={() => void saveEditorNote()}
          onAcceptLatest={acceptLatestNoteBaseline}
          onClose={() => setNoteEditor(null)}
          onRestore={doc?.sourcePath === noteEditor.sourcePath && doc.notesMissing ? () => void restoreReview() : undefined}
          restoring={restoringReview}
          onDiscard={() => { discardDraft(noteEditor.draftKey); setNoteEditor(null) }}
          onCopy={() => void window.api.copyText(`${noteEditor.quote}\n\n${editorComment}`)}
        />
      )}

      {pop?.mode === 'learn' && (
        <WordPopover
          key={pop.lookupId}
          x={pop.x}
          y={pop.y}
          word={pop.quote}
          sentence={pop.sentence ?? ''}
          dictionary={pop.dictionary}
          dictionaryLoading={!!pop.dictionaryLoading}
          explanation={pop.explanation}
          loading={!!pop.loading}
          error={pop.error}
          details={pop.details}
          detailLoading={!!pop.busy}
          detailError={pop.detailError}
          hasKey={state.hasKey}
          voiceAccent={state.prefs.voice.startsWith('b') ? 'uk' : 'us'}
          audioState={wordAudioState(pop)}
          onStopAudio={speech.stop}
          autoFocus={!!pop.keyboard}
          onSpeak={() => speakText(`sel:${pop.quote}`, pop.quote)}
          onSlowSpeak={() => speakText(`word-slow:${pop.quote}`, pop.quote, 0.75)}
          onReadSentence={() => {
            if (pop.sentence) speakText(`sent:${pop.lookupId}`, pop.sentence)
          }}
          onDetail={() => void fetchWordExplanation(pop, true)}
          onRetry={() => void fetchWordExplanation(pop, false)}
          onRetryDictionary={() => void fetchWordDictionary(pop)}
          onClose={() => setPop(null)}
          onSettings={() => { setPop(null); setSettingsOpen(true) }}
        />
      )}

      {pop && pop.mode !== 'learn' && (
        <SelectionPopover
          pop={pop}
          comment={activeDraft?.comment ?? ''}
          onComment={updateDraft}
          draftPersisted={draftPersisted}
          noteSaving={noteSaving}
          noteError={noteError}
          onRestore={doc?.notesMissing ? () => void restoreReview() : undefined}
          restoring={restoringReview}
          onDiscardDraft={() => {
            updateDraft('')
            setPop(null)
          }}
          hasKey={state.hasKey}
          onTranslate={() => runGloss(false)}
          onDetail={() => runGloss(true)}
          onAnnotate={() => beginNote(pop)}
          onSpeak={() => {
            if (isLatin(pop.quote)) speakText(`sel:${pop.quote}`, pop.quote)
            setPop(null)
          }}
          onSaveNote={saveNote}
          onClose={() => setPop(null)}
          onSettings={() => {
            setPop(null)
            setSettingsOpen(true)
          }}
        />
      )}

      {settingsDialog}
      {spacesDialog}
      {spaceContextDialog}

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox('')}>
          <img src={lightbox} alt="" />
        </div>
      )}

      {dragOver && (
        <div className="drop-veil">
          <div className="box">{t(ui, 'dropReleaseFile')}</div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          <Check size={15} />
          {toast}
        </div>
      )}
    </div>
    </AssetScope.Provider>
    </ReadingLanguages.Provider>
    </UiProvider>
  )

  function hydrate(opened: OpenedDocument): Doc {
    const source = parseDocument(opened.sourceText, fileTitle(opened.sourcePath))
    const zh = opened.zhText?.trim() ? parseDocument(opened.zhText, 'Chinese') : null
    const notes = reconcileNotes(opened.notes, source.blocks, zh?.blocks ?? null)
    for (const block of source.blocks) prevText.current.set(`source:${block.key}`, block.text)
    for (const block of zh?.blocks ?? []) prevText.current.set(`zh:${block.key}`, block.text)
    return { ...opened, words: opened.words ?? [], source, zh, notes }
  }

  function canPreviewTranslation() {
    if (!paragraphEditingRef.current) return true
    flashToast(ui === 'zh' ? '先保存或结束当前段落微调，再预览译文修改。' : 'Save or finish the paragraph edit before previewing translation changes.')
    return false
  }

  function toggleSidebar() {
    captureAnchor()
    if (!sidebarVisible && drawerTab && compactWindow) {
      setNotesOpen(false); setWordsOpen(false); setCodexOpen(false)
      if (!prefs?.sidebar) void savePrefs({ sidebar: true })
    } else void savePrefs({ sidebar: !sidebarVisible })
  }

  function captureAnchor() {
    const scroll = scrollRef.current
    if (!scroll) return
    const columns = [...scroll.querySelectorAll<HTMLElement>('[data-reading-column]')]
    restoreRef.current = (columns.length ? columns : [scroll]).flatMap(root => {
      const top = root.getBoundingClientRect().top
      const el = [...root.querySelectorAll<HTMLElement>('[data-key]')].find(el => el.getBoundingClientRect().bottom > top + 4)
      return el ? [{ key: el.dataset.key ?? '', lang: el.dataset.lang, top: el.getBoundingClientRect().top - top }] : []
    })
  }

  function restoreAnchor() {
    const saved = restoreRef.current, root = scrollRef.current
    restoreRef.current = null
    if (!saved || !root) return
    for (const item of saved) {
      const el = root.querySelector<HTMLElement>(`[data-key="${cssEscape(item.key)}"]${item.lang ? `[data-lang="${cssEscape(item.lang)}"]` : ''}`)
      if (!el) continue
      const container = el.closest<HTMLElement>('[data-reading-column]') ?? root
      container.scrollTop += el.getBoundingClientRect().top - container.getBoundingClientRect().top - item.top
    }
  }

  function locateChange(change: DocumentChange, focus = false) {
    if (!doc || !change.targetKey) { setChangeFocus(null); return }
    setPop(null)
    const target = { sourcePath: doc.sourcePath, key: change.targetKey, lang: change.side }
    // Submit the latest language even if an earlier switch is still awaiting IPC.
    if (mode !== 'bilingual') void savePrefs({ mode: change.side })
    setChangeFocus(target)
    setPendingJump({ ...target, focus })
  }

  function applyUpdate(update: DocUpdate) {
    setStatus('')
    setDoc((current) => {
      if (!current || current.sourcePath !== update.sourcePath) return current
      captureAnchor()
      const next: Doc = { ...current, assetVersion: update.assetVersion,
        assetScope: update.assetScope ?? current.assetScope,
        translationAlignment: update.translationAlignment === undefined ? current.translationAlignment : update.translationAlignment,
        translationAlignmentState: update.translationAlignmentState === undefined ? current.translationAlignmentState : update.translationAlignmentState }
      if (update.side === 'source') {
        next.missing = update.missing
        if (update.text != null) next.sourceText = update.text
      }
      if (update.zhPath !== undefined) next.zhPath = update.zhPath
      if (update.zhDir !== undefined) next.zhDir = update.zhDir
      if (update.side === 'zh') next.zhText = update.missing ? null : update.text ?? current.zhText
      const source = parseDocument(next.sourceText, fileTitle(next.sourcePath))
      const zh = next.zhText?.trim() ? parseDocument(next.zhText, 'Chinese') : null
      const changed = new Set<string>()
      const track = (lang: 'source' | 'zh', blocks: Block[]) => {
        for (const block of blocks) {
          const key = `${lang}:${block.key}`
          const before = prevText.current.get(key)
          if (before !== undefined && before !== block.text) changed.add(key)
          prevText.current.set(key, block.text)
        }
      }
      track('source', source.blocks)
      track('zh', zh?.blocks ?? [])
      next.source = source
      next.zh = zh
      next.notes = reconcileNotes(current.notes, source.blocks, zh?.blocks ?? null)
      if (changed.size) {
        setFlash(changed)
        window.clearTimeout(flashTimer.current)
        flashTimer.current = window.setTimeout(() => setFlash(new Set()), 1900)
      }
      return next
    })
  }

  function drainPending() {
    const updates = pendingRef.current
    pendingRef.current = []
    updates.forEach(applyUpdate)
  }

  async function prepareSpaceChange() {
    if (paragraphEditingRef.current) throw new Error('SPACE_PARAGRAPH_EDITING')
    if (savingNoteRef.current) throw new Error('SPACE_NOTE_BUSY')
    if (!draftPersistedRef.current && !persistDrafts(draftsRef.current)) {
      throw new Error('SPACE_DRAFT_UNSAVED')
    }
    await flushReadingPosition()
    stopSpeech()
    return true
  }

  async function showSpaces() {
    try { if (await prepareSpaceChange()) { setPop(null); setSpacesOpen(true) } } catch (reason) { flashToast(spaceError(reason, ui)) }
  }

  async function switchToSpace(id: string, separateWindow = false) {
    if (spaceSwitchPending.current || spaceTransitionRef.current?.phase === 'opening') throw new Error('SPACE_SWITCH_BUSY')
    if (!separateWindow && id === latestStateRef.current?.activeSpaceId) { setSpacesOpen(false); return }
    spaceSwitchPending.current = true
    const target = latestStateRef.current?.spaces?.find(space => space.id === id)
    if (!separateWindow && target) setSpaceTransition({ id, name: target.name, phase: 'opening' })
    try {
      await prepareSpaceChange()
      if (separateWindow) await window.api.openSpaceWindow(id)
      else {
        const opened = await window.api.switchSpace(id)
        if (opened.state.activeSpaceId !== latestStateRef.current?.activeSpaceId || opened.state.root !== latestStateRef.current?.root) applyState(opened.state, opened.openPath)
        // An already-open space is focused in its own window; this window stays put.
        if (opened.state.activeSpaceId !== id) setSpaceTransition(null)
        setSpacesOpen(false)
      }
    } catch (reason) { setSpaceTransition(null); throw reason }
    finally { spaceSwitchPending.current = false }
  }

  async function openArticleWindow(path: string) {
    try { await window.api.openDocInNewWindow(path) }
    catch (reason) { flashToast(spaceError(reason, latestStateRef.current?.prefs.ui ?? 'zh')) }
  }

  async function addTemporaryFolder() {
    await prepareSpaceChange()
    const opened = await window.api.addTemporaryFolder()
    if (opened) applyState(opened.state, opened.openPath)
  }

  async function navigateHistory(direction: 'back' | 'forward') {
    if (historyNavigating.current) return
    historyNavigating.current = true
    try {
      readingPosition.capture()
      await prepareSpaceChange()
      const opened = await window.api.navigateHistory(direction)
      if (opened) applyState(opened.state, opened.openPath)
    } catch (reason) { flashToast(spaceError(reason, latestStateRef.current?.prefs.ui ?? 'zh')) }
    finally { historyNavigating.current = false }
  }

  async function openRequested(kind: 'file' | 'folder') {
    try {
      readingPosition.capture()
      await prepareSpaceChange()
      const opened = await (kind === 'file' ? window.api.pickFile() : window.api.pickRoot())
      applyState(opened.state, opened.openPath)
    } catch (reason) { flashToast(spaceError(reason, latestStateRef.current?.prefs.ui ?? 'zh')) }
  }

  async function flushWindow(requestId: string) {
    await flushWindowBeforeClose(requestId, {capture:readingPosition.capture,flush:flushReadingPosition,
      persist:()=>persistDrafts(draftsRef.current),complete:window.api.completeWindowFlush})
  }

  async function addSpace() {
    if (spaceSwitchPending.current || spaceTransitionRef.current?.phase === 'opening') throw new Error('SPACE_SWITCH_BUSY')
    spaceSwitchPending.current = true
    try {
      await prepareSpaceChange()
      const opened = await window.api.addSpace()
      applyState(opened.state, opened.openPath)
    } finally { spaceSwitchPending.current = false }
  }

  async function savePrefs(patch: Partial<Preferences>) {
    const target = latestStateRef.current
    const next = await window.api.setPrefs(patch)
    const current = latestStateRef.current
    if (!current || current.activeSpaceId !== target?.activeSpaceId || current.root !== target?.root) return
    // Global preferences already arrived through applyState. Local changes reach us here.
    if (readingGeometryChanged(current.prefs, next)) captureAnchor()
    latestStateRef.current = { ...current, prefs: next }
    setState(value => value && value.activeSpaceId === target?.activeSpaceId && value.root === target?.root ? { ...value, prefs: next } : value)
  }

  function requestReadMode(next: ReadMode) {
    if (next !== 'source' && !hasZh) {
      if (doc) {
        setTranslationRequested(doc.sourcePath)
        scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
      }
      return
    }
    void savePrefs({ mode: next })
  }

  async function updateNotes(sourcePath: string, operation: () => Promise<NotesResult>) {
    const before = reviewUpdates.current.get(sourcePath)
    const result = await operation()
    setDoc((current) => {
      if (!current || current.sourcePath !== sourcePath) return current
      const accepted = notesAfterRequest(result, before, reviewUpdates.current.get(sourcePath))
      return { ...current, notesMissing: accepted.notesMissing, reviewIssue: accepted.reviewIssue, legacyUnassigned: accepted.legacyUnassigned, words: accepted.words ?? current.words, notes: reconcileNotes(accepted.notes, current.source.blocks, current.zh?.blocks ?? null) }
    })
    return notesAfterRequest(result, before, reviewUpdates.current.get(sourcePath))
  }

  async function updateWords(sourcePath: string, operation: () => Promise<LearnedWord[]>) {
    const before = reviewUpdates.current.get(sourcePath)
    const result = await operation()
    setDoc(current => current?.sourcePath === sourcePath ? {...current,words:reviewAfterRequest(result,before,reviewUpdates.current.get(sourcePath),value=>value.words)} : current)
  }

  function reviewError(error: unknown, fallback: 'noteSaveFailed' | 'wordSaveFailed' = 'noteSaveFailed') {
    const message = error instanceof Error ? error.message : ''
    if (message.includes('LIBRARY_')) return libraryErrorCopy(error, ui)
    return message.includes('REVIEW_') ? errorText(ui, message, fallback) : t(ui, fallback)
  }

  function reportReviewError(error: unknown) {
    flashToast(reviewError(error))
    if (doc && error instanceof Error && error.message.includes('REVIEW_')) void refreshReviewState(doc.sourcePath)
  }

  async function showFileMenu(path: string, position: { x: number; y: number }) {
    try {
      const result = await window.api.showFileMenu(path, position)
      if (result?.action === 'copy-path') {
        flashToast(t(ui, result.target === 'translation' ? 'translationPathCopied' : 'filePathCopied'))
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      flashToast(/ERR_(?:NOT_FOUND|ONLY_MD|NOT_IN_FOLDER|OPEN_FILE)\b/.test(message)
        ? errorText(ui, message, 'fileActionFailed') : t(ui, 'fileActionFailed'))
    }
  }

  async function refreshReviewState(path: string) {
    if (activeContextRef.current.sourcePath !== path) return
    try { return await updateNotes(path, () => window.api.getNotes(path)) } catch { /* Keep the original save error visible. */ }
  }

  function closeDocument() {
    if (!doc) return
    const path = doc.sourcePath
    stopSpeech()
    setPop(null); setNoteEditor(null); setPendingJump(null); setActiveNote(null)
    ++documentRequest.current
    setDoc(null)
    void window.api.closeDoc(path).catch(() => {})
  }

  function wordAudioState(target: Popover) {
    const playing = speech.playing
    if (!playing) return undefined
    const action = playing.key === `sel:${target.quote}` ? 'word'
      : playing.key === `word-slow:${target.quote}` ? 'slow'
      : playing.key === `sent:${target.lookupId}` ? 'sentence' : undefined
    return action ? { action: action as 'word' | 'slow' | 'sentence', paused: playing.paused, preparing: playing.preparing, message: speechText(ui, speechNote) } : undefined
  }

  function openKeyboardSelection() {
    if (!doc) return
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || !selection.rangeCount) return
    const range = selection.getRangeAt(0)
    if (!scrollRef.current) return
    let captured: ReturnType<typeof captureArticleSelection>
    try { captured = captureArticleSelection(scrollRef.current,doc.source.blocks,doc.zh?.blocks ?? null,range) } catch { flashToast(ui === 'zh' ? '一次最多选择 100 段。' : 'Select up to 100 paragraphs.'); return }
    if (!captured) return
    const {block,lang,quote,quoteAnchor,quoteRange} = captured
    const rect = range.getBoundingClientRect()
    if (lang === 'source' && supportsEnglishTools(sourceLanguage) && /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/.test(quote)) {
      openWordCard(block, quote, rect.left + rect.width / 2, rect.bottom + 8, false, sentenceForRange(range), undefined, true)
    } else {
      editingRef.current = true
      setPop({ block, quote, lang, quoteAnchor, quoteRange, mode: 'menu', keyboard: true,
        anchor: rect, x: rect.left + rect.width / 2, y: rect.bottom + 8, sentence: sentenceForRange(range) })
    }
  }

  async function restoreReview() {
    if (!doc || restoringReview) return
    const path = doc.sourcePath
    setRestoringReview(true)
    try {
      await updateNotes(path, () => window.api.restoreNotes(path, doc?.documentId))
      if (activeContextRef.current.sourcePath === path) {
        setNoteError('')
        flashToast(t(ui, 'reviewRestored'))
      }
    } catch (error) { if (activeContextRef.current.sourcePath === path) reportReviewError(error) }
    finally { setRestoringReview(false) }
  }

  function speakText(key: string, text: string, rate = 1) {
    if (speech.playing?.key !== key) {
      speechSequence.current.stop()
      speechBaseSpeed.current = state?.prefs.speed ?? 1
    }
    speech.speak(key, text, rate)
  }

  function speakBlock(block: Block, lang: 'source' | 'zh') {
    if (lang !== 'source' || !canSpeak(block)) return
    if (speech.playing?.key !== block.key) {
      const blocks = doc?.source.blocks.filter(canSpeak) ?? [], index = blocks.findIndex(item => item.key === block.key)
      if (doc && index >= 0) speechSequence.current.begin(doc.sourcePath,blocks,block.key)
      speechBaseSpeed.current = state?.prefs.speed ?? 1
    }
    speech.speak(block.key, block.text)
  }

  function replay() {
    if (!speech.playing) return
    const block = doc?.source.blocks.find((b) => b.key === speech.playing?.key)
    if (block) speech.replay(block.text)
  }

  function openPopover(block: Block, quote: string, lang: 'source' | 'zh', mode: Popover['mode']) {
    if (!quote.trim()) return
    const rect = currentSelectionRect()
    editingRef.current = true
    const next: Popover = {
      block,
      quote: quote.trim(),
      quoteAnchor: normalizeQuoteText(quote) === normalizeQuoteText(block.text) && normalizeQuoteText(block.text)
        ? { start: 0, end: normalizeQuoteText(block.text).length, prefix: '', suffix: '' } : undefined,
      lang,
      mode,
      anchor: rect ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } : undefined,
      x: rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
      y: rect ? rect.bottom + 8 : 120
    }
    if (mode === 'note') beginNote(next)
    else setPop(next)
  }

  function beginNote(target: Popover) {
    setNoteEditor(null)
    editingRef.current = true
    const draftKey = doc ? target.draftKey ?? noteDraftKey(doc.sourcePath, target.lang, target.block) : undefined
    const draft = draftKey ? drafts[draftKey] : undefined
    setNoteError('')
    setPop({ ...target, draftKey, mode: 'note', quote: draft?.quote ?? target.quote, quoteAnchor: draft ? draft.quoteAnchor : target.quoteAnchor, quoteRange: draft ? draft.quoteRange : target.quoteRange })
  }

  function persistDrafts(next: NoteDrafts) {
    draftsRef.current = next
    setDrafts(next)
    let persisted = false
    try { persisted = writeNoteDraftChanges(window.localStorage, storedDraftsRef.current, next) } catch { /* Exit guard keeps unsaved drafts safe. */ }
    if (persisted) storedDraftsRef.current = next
    draftPersistedRef.current = persisted
    setDraftPersisted(persisted)
    return persisted
  }

  function rememberSpaceRoots(spaces: SpaceSummary[]) {
    for (const space of spaces) {
      const from = knownSpaceRoots.current.get(space.id)
      knownSpaceRoots.current.set(space.id, space.root)
      if (from && from !== space.root) migrateSpaceDraftRoots(space.id, space.root, [from], spaces.filter(other => other.id !== space.id).map(other => other.root))
    }
  }

  function restoreSpaceDraftAliases(next: AppState) {
    if (!next.root || !next.activeSpaceId) return
    migrateSpaceDraftRoots(next.activeSpaceId, next.root, next.spaceRootAliases ?? [], (next.spaces ?? []).filter(space => space.id !== next.activeSpaceId).map(space => space.root))
  }

  function draftPathInCurrentSpace(entry: NoteDraftEntry) {
    const current = latestStateRef.current
    if (!current?.root) return entry.sourcePath
    const mapped = relocateSpaceNoteDrafts({ [entry.key]: entry }, current.root, current.spaceRootAliases ?? [], (current.spaces ?? []).filter(space => space.id !== current.activeSpaceId).map(space => space.root))
    return listNoteDrafts(mapped)[0]?.sourcePath ?? entry.sourcePath
  }

  function migrateSpaceDraftRoots(id: string, root: string, aliases: string[], excluded: string[]) {
    const marker = (alias: string) => `md-duck:space-draft-roots:v1:${JSON.stringify([id, alias, root])}`
    const pending = aliases.filter(alias => {
      try { return window.localStorage.getItem(marker(alias)) !== 'done' } catch { return true }
    })
    const previous = draftsRef.current
    const next = relocateSpaceNoteDrafts(previous, root, pending, excluded)
    if ((JSON.stringify(previous) !== JSON.stringify(next) || !draftPersistedRef.current) && !persistDrafts(next)) return
    for (const alias of pending) {
      try { window.localStorage.setItem(marker(alias), 'done') } catch { /* The old source remains intact; normalization can be retried next time. */ }
    }
  }

  function updateDraft(comment: string) {
    if (!doc || !pop) return
    const key = pop.draftKey ?? noteDraftKey(doc.sourcePath, pop.lang, pop.block)
    const next = { ...draftsRef.current }
    if (comment) next[key] = { quote: pop.quote, comment, quoteAnchor: pop.quoteAnchor, quoteRange: pop.quoteRange }
    else delete next[key]
    persistDrafts(next)
    setNoteError('')
  }

  function discardDraft(key: string) {
    const previous = draftsRef.current
    const next = { ...previous }
    delete next[key]
    if (!persistDrafts(next)) { draftsRef.current = previous; setDrafts(previous) }
  }

  function draftLocation(entry: NoteDraftEntry) {
    return {
      blockId: entry.kind === 'id' ? entry.target : null,
      blockKey: entry.kind === 'key' ? entry.target : null,
      quote: entry.quote,
      quoteLang: entry.lang,
      quoteAnchor: entry.quoteAnchor, quoteRange: entry.quoteRange
    }
  }

  function editNote(note: Note) {
    if (!doc) return
    const draftKey = editNoteDraftKey(doc.sourcePath, note.quoteLang, note.id)
    const location = resolveNoteBlock(note, doc.source.blocks, doc.zh?.blocks ?? null)
    editingRef.current = true
    setPop(null)
    setNoteError('')
    setNoteEditor({
      sourcePath: doc.sourcePath, documentId: doc.documentId, draftKey, noteId: note.id,
      quote: draftsRef.current[draftKey]?.quote ?? note.quote, lang: note.quoteLang,
      blockId: note.blockId, blockKey: location.block?.key ?? note.blockKey, quoteAnchor: draftsRef.current[draftKey]?.quoteAnchor ?? note.quoteAnchor, quoteRange: draftsRef.current[draftKey]?.quoteRange ?? note.quoteRange,
      originalComment: draftsRef.current[draftKey]?.expectedComment ?? note.comment, unavailable: false,
      warning: location.block ? undefined : t(ui, 'originalUnavailable')
    })
  }

  async function resumeDraft(key: string) {
    const entry = listNoteDrafts(draftsRef.current).find((draft) => draft.key === key)
    if (!entry) return
    const sourcePath = draftPathInCurrentSpace(entry)
    let current = doc
    let request = documentRequest.current
    if (current?.sourcePath !== sourcePath) {
      const opening = openDoc(sourcePath, true)
      request = documentRequest.current
      current = await opening
    }
    if (request !== documentRequest.current) return
    const saved = entry.kind === 'note' ? current?.notes.find((note) => note.id === entry.target) : undefined
    const target = saved ?? draftLocation(entry)
    const location = resolveNoteBlock(target, current?.source.blocks ?? [], current?.zh?.blocks ?? null)
    editingRef.current = true
    setPop(null)
    setNoteError('')
    setNoteEditor({
      sourcePath, documentId: current?.documentId, draftKey: key, quote: entry.quote, lang: entry.lang, quoteAnchor: saved?.quoteAnchor ?? entry.quoteAnchor, quoteRange: saved?.quoteRange ?? entry.quoteRange,
      noteId: entry.kind === 'note' ? entry.target : undefined,
      blockId: entry.kind !== 'note' && location.block ? location.block.id : target.blockId, blockKey: location.block?.key ?? target.blockKey,
      originalComment: entry.expectedComment ?? saved?.comment ?? '',
      unavailable: !current || (entry.kind === 'note' ? !saved : !location.block),
      warning: !current ? t(ui, 'originalUnavailable')
        : entry.kind === 'note' && !saved ? t(ui, 'noteDeleted')
        : !location.block || !location.quoteFound ? t(ui, 'originalUnavailable') : undefined
    })
    setNotesOpen(true)
    setWordsOpen(false)
    if (current && location.block) revealBlock(current.sourcePath, location.block.key, entry.lang)
  }

  function updateEditorDraft(comment: string) {
    if (!noteEditor) return
    const next = { ...draftsRef.current }
    if (noteEditor.noteId ? comment === noteEditor.originalComment : !comment) delete next[noteEditor.draftKey]
    else next[noteEditor.draftKey] = { quote: noteEditor.quote, comment, quoteAnchor: noteEditor.quoteAnchor, quoteRange: noteEditor.quoteRange, ...(noteEditor.noteId ? {expectedComment:noteEditor.originalComment} : {}) }
    persistDrafts(next)
    setNoteError('')
  }

  async function saveEditorNote() {
    if (!noteEditor || noteEditor.unavailable) return
    const comment = draftsRef.current[noteEditor.draftKey]?.comment ?? noteEditor.originalComment
    const note: Note = {
      id: noteEditor.noteId ?? crypto.randomUUID(), blockId: noteEditor.blockId, blockKey: noteEditor.blockKey,
      quote: noteEditor.quote, quoteLang: noteEditor.lang, quoteAnchor: noteEditor.quoteAnchor, quoteRange: noteEditor.quoteRange, comment: comment.trim(),
      createdAt: new Date().toISOString(), status: 'open'
    }
    await commitNote(noteEditor.sourcePath, note, noteEditor.draftKey, comment, noteEditor)
  }

  function learnWord(block: Block, word: string, rect: DOMRect, sentence?: string, occurrence?: string) {
    openWordCard(block, word, rect.left + rect.width / 2, rect.bottom + 8, false, sentence, occurrence)
  }

  function openWordCard(block: Block, word: string, x: number, y: number, read = false, context?: string, wordOccurrence?: string, keyboard = false) {
    if (!doc) return
    const sentence = context || sentenceAround(block.text, word)
    const saved = doc.words.find((item) => item.key === wordKey(word) && item.sentence === sentence)
    const explanation = savedWordExplanation(saved, sentence)
    const lookupId = crypto.randomUUID()
    const sourcePath = doc.sourcePath
    const requestKey = JSON.stringify([sourcePath, wordKey(word)])
    if (wordRequests.current.size > 200) wordRequests.current.clear()
    wordRequests.current.set(requestKey, lookupId)
    editingRef.current = true
    const target: Popover = {
      block, quote: word, lang: 'source', mode: 'learn', sentence, lookupId, sourcePath, documentId: doc.documentId, wordOccurrence, keyboard,
      explanation, loading: !explanation && !!state?.hasKey, dictionaryLoading: true, x, y
    }
    setPop(target)
    if (read) speakText(`word:${wordKey(word)}`, word)
    void fetchWordDictionary(target)
    if (!explanation && state?.hasKey) void fetchWordExplanation(target, false)
  }

  function updateWordCard(target: Popover, update: Partial<Popover>) {
    setPop((current) => current?.mode === 'learn' && current.lookupId === target.lookupId
      ? { ...current, ...update } : current)
  }

  async function fetchWordDictionary(target: Popover) {
    updateWordCard(target, { dictionaryLoading: true })
    try {
      const dictionary = await window.api.lookupDictionary(target.quote)
      updateWordCard(target, { dictionary, dictionaryLoading: false })
    } catch {
      updateWordCard(target, {
        dictionaryLoading: false,
        dictionary: { word: target.quote, status: 'unavailable', pronunciations: [], definitions: [] }
      })
    }
  }

  async function fetchWordExplanation(target: Popover, detail: boolean) {
    if (!state?.hasKey || !target.lookupId || !target.sourcePath || !target.sentence) return
    updateWordCard(target, detail ? { busy: true, detailError: undefined } : { loading: true, error: undefined })
    let result: WordExplanation
    try {
      result = await window.api.explainWord(target.quote, target.sentence, detail, {sourcePath:target.sourcePath,documentId:target.documentId,blockId:target.block.id,blockKey:target.block.key})
      updateWordCard(target, detail
        ? { details: result, busy: false }
        : { explanation: result, loading: false })
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      const message = code.includes('ERR_BAD_EXPLANATION')
        ? t(ui, 'wordExplanationFailed') : errorText(ui, code, 'glossFailed')
      updateWordCard(target, detail ? { busy: false, detailError: message } : { loading: false, error: message })
      return
    }
    const sourcePath = target.sourcePath
    if (wordRequests.current.get(JSON.stringify([sourcePath, wordKey(target.quote)])) !== target.lookupId) return
    const saved = doc?.sourcePath === sourcePath ? doc.words.find((item) => item.key === wordKey(target.quote)) : undefined
    try {
      const entry: LearnedWord = {
        id: saved?.id ?? crypto.randomUUID(),
        word: target.quote,
        key: wordKey(target.quote),
        sentence: target.sentence,
        meaning: result.meaning,
        explanation: result,
        pronunciations: target.dictionary?.pronunciations ?? (activeContextRef.current.pop?.lookupId === target.lookupId ? activeContextRef.current.pop?.dictionary?.pronunciations : saved?.pronunciations),
        blockKey: target.block.key,
        blockId: target.block.id,
        createdAt: saved?.createdAt ?? new Date().toISOString()
      }
      await updateWords(sourcePath, () => window.api.saveWord(sourcePath, entry, target.documentId))
    } catch (error) {
      const message = reviewError(error, 'wordSaveFailed')
      updateWordCard(target, { error: message })
      flashToast(message)
    }
  }

  function translateBlock(block: Block, lang: 'source' | 'zh') {
    openPopover(block, block.text.trim(), lang, 'gloss')
    void runGloss(false, block, block.text.trim(), lang)
  }

  async function runGloss(detail: boolean, block?: Block, quote?: string, lang?: 'source' | 'zh') {
    const target = block && quote && lang ? { block, quote, lang } : pop
    if (!target) return
    if (!detail && !block && pop && target.lang === 'source' && supportsEnglishTools(sourceLanguage) && /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/.test(target.quote.trim())) {
      openWordCard(target.block, target.quote.trim(), pop.x, pop.y, false, pop.sentence)
      return
    }
    if (!state?.hasKey) {
      setPop((p) => (p ? { ...p, mode: 'gloss', gloss: 'NO_KEY' } : p))
      return
    }
    const sentence = sentenceAround(target.block.text, target.quote)
    const lookupId = crypto.randomUUID()
    setPop((p) => (p ? { ...p, mode: 'gloss', lookupId, loading: !detail, busy: detail } : p))
    try {
      const result = await window.api.gloss(target.quote, sentence, detail)
      setPop((p) => (p?.mode === 'gloss' && p.lookupId === lookupId ? { ...p, loading: false, busy: false, ...(detail ? { detail: result.text } : { gloss: result.text }) } : p))
    } catch (error) {
      const message = errorText(ui, error instanceof Error ? error.message : '', 'glossFailed')
      setPop((p) => (p?.mode === 'gloss' && p.lookupId === lookupId ? { ...p, loading: false, busy: false, gloss: message === 'NO_KEY' ? 'NO_KEY' : message } : p))
    }
  }

  async function saveNote(comment: string) {
    if (!pop || !doc) return
    const note: Note = {
      id: crypto.randomUUID(), blockId: pop.block.id, blockKey: pop.block.key,
      quote: pop.quote, quoteLang: pop.lang, quoteAnchor: pop.quoteAnchor, quoteRange: pop.quoteRange, comment: comment.trim(),
      createdAt: new Date().toISOString(), status: 'open'
    }
    await commitNote(doc.sourcePath, note, pop.draftKey ?? noteDraftKey(doc.sourcePath, pop.lang, pop.block), comment, pop)
  }

  async function commitNote(sourcePath: string, note: Note, draftKey: string, comment: string, target: Popover | NoteEditorTarget) {
    if (!comment.trim() || savingNoteRef.current) return
    const isEdit = 'noteId' in target && !!target.noteId
    savingNoteRef.current = true
    const saving = { sourcePath, draftKey, target }
    pendingNoteSave.current = saving
    setNoteSaving(true)
    setNoteError('')
    const stillEditing = () => {
      const active = activeContextRef.current
      return active.sourcePath === saving.sourcePath && (active.pop === saving.target || active.noteEditor === saving.target)
    }
    try {
      await updateNotes(sourcePath, () => isEdit
        ? window.api.editNote(sourcePath, note.id, comment, doc?.documentId ?? target.documentId, (target as NoteEditorTarget).originalComment)
        : window.api.saveNote(sourcePath, note, doc?.documentId ?? target.documentId))
      // Only clear the exact revision that reached disk.
      if (draftsRef.current[saving.draftKey]?.comment === comment) discardDraft(saving.draftKey)
      if (stillEditing()) {
        setPop(null)
        setNoteEditor(null)
        setNotesOpen(true)
        setWordsOpen(false)
        setActiveNote(note.id)
      }
      flashToast(t(ui, isEdit ? 'noteUpdated' : 'noteAdded'))
    } catch (error) {
      const conflict = error instanceof Error && error.message.includes('ERR_NOTE_CONFLICT')
      const message = conflict ? (ui === 'zh' ? '另一窗口已修改这条批注。你的草稿已保留，请先核对最新内容。' : 'Another window changed this note. Your draft is preserved; compare the latest note before saving.')
        : error instanceof Error && error.message.includes('ERR_NOTE_MISSING') ? t(ui, 'noteDeleted') : reviewError(error, 'noteSaveFailed')
      if (error instanceof Error && (conflict || error.message.includes('REVIEW_'))) {
        const refreshed = await refreshReviewState(saving.sourcePath)
        const latest = refreshed?.notes.find(item => item.id === note.id)
        if (conflict && latest && stillEditing()) setNoteEditor(current => current?.noteId === note.id && current.sourcePath === saving.sourcePath ? {...current,conflictComment:latest.comment} : current)
      }
      if (stillEditing()) setNoteError(message)
      else flashToast(message)
    } finally {
      savingNoteRef.current = false
      if (pendingNoteSave.current === saving) pendingNoteSave.current = null
      setNoteSaving(false)
    }
  }

  function acceptLatestNoteBaseline() {
    const editor = activeContextRef.current.noteEditor
    if (!editor || editor.conflictComment === undefined) return
    const comment = draftsRef.current[editor.draftKey]?.comment ?? editor.originalComment
    const next = {...editor,originalComment:editor.conflictComment,conflictComment:undefined}
    persistDrafts({...draftsRef.current,[editor.draftKey]:{quote:editor.quote,comment,quoteAnchor:editor.quoteAnchor,quoteRange:editor.quoteRange,expectedComment:next.originalComment}})
    activeContextRef.current = {...activeContextRef.current,noteEditor:next}
    setNoteEditor(next)
    setNoteError('')
  }

  async function copyTasks(list: Note[]) {
    if (!doc || list.length === 0) return
    const folder = doc.sourcePath.split(/[/\\]/).slice(-2, -1)[0] || fileTitle(doc.sourcePath)
    await window.api.copyText(formatTasks(list, { folder, source: doc.source.blocks, zh: doc.zh?.blocks ?? null }, ui))
    flashToast(list.length > 1 ? t(ui, 'copiedTasks', { n: list.length }) : t(ui, 'copiedTask'))
  }

  function revealBlock(sourcePath: string, key: string, lang: 'source' | 'zh') {
    const nextMode = noteReadMode(mode, lang)
    setPendingJump({ sourcePath, key, lang })
    if (nextMode !== mode) void savePrefs({ mode: nextMode })
  }

  function jumpToNote(note: Note) {
    if (!doc) return
    const location = resolveNoteBlock(note, doc.source.blocks, doc.zh?.blocks ?? null)
    if (!location.block) {
      flashToast(t(ui, location.reason === 'translation-missing' ? 'translationUnavailable' : 'noteLocateFailed'))
      return
    }
    const key = location.block.key
    setActiveNote(note.id)
    setDoc((current) => current ? { ...current, notes: current.notes.map((item) => item.id === note.id ? { ...item, blockKey: key } : item) } : current)
    revealBlock(doc.sourcePath, key, note.quoteLang)
    if (!location.quoteFound) flashToast(t(ui, 'originalUnavailable'))
  }

  function jumpToHeading(key: string) {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-key="${cssEscape(key)}"]`)
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  async function onDropPath(path: string) {
    try {
      await prepareSpaceChange()
      const { state: next, openPath } = await window.api.openPath(path)
      applyState(next, openPath)
    } catch (error) {
      flashToast(error instanceof Error && /SPACE_/.test(error.message) ? spaceError(error, ui) : errorText(ui, error instanceof Error ? error.message : '', 'cannotOpen'))
    }
  }

}

/* ---------- Welcome ---------- */

function Welcome({
  dragOver,
  setDragOver,
  onDrop,
  noRoot,
  onPrefs,
  onSettings,
  onGuide
}: {
  dragOver: boolean
  setDragOver: (v: boolean) => void
  onDrop: (path: string) => void
  noRoot: boolean
  onPrefs: (patch: Partial<Preferences>) => void
  onSettings: () => void
  onGuide: () => void
}) {
  const tr = useT()
  const ui = useUi()
  const [openingExample, setOpeningExample] = useState(false)
  const [exampleError, setExampleError] = useState(false)
  async function openExample() {
    if (openingExample) return
    setOpeningExample(true)
    setExampleError(false)
    try { await window.api.openExample() }
    catch { setExampleError(true) }
    finally { setOpeningExample(false) }
  }
  return (
    <div
      className={`welcome ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragOver(false)
        const file = e.dataTransfer.files[0]
        if (file) onDrop(window.api.pathForFile(file))
      }}
    >
      <div className="welcome-controls">
        <div className="seg" role="group" aria-label={tr('language')}>
          <button aria-pressed={ui === 'zh'} className={ui === 'zh' ? 'on' : ''} onClick={() => onPrefs({ ui: 'zh' })}>中文</button>
          <button aria-pressed={ui === 'en'} className={ui === 'en' ? 'on' : ''} onClick={() => onPrefs({ ui: 'en' })}>English</button>
        </div>
        <button className="btn icon ghost" aria-label={tr('settings')} title={tr('settings')} onClick={onSettings}><Settings size={17} /></button>
      </div>
      <div className="card">
        <img className="logo" src={logoMark} alt="" />
        <h1>MD Duck</h1>
        <p>{tr('welcomeBody')}</p>
        <div className="row">
          <button className="btn primary" onClick={() => void window.api.pickRoot()}>
            <FolderOpen size={16} /> {tr('openFolder')}
          </button>
          <button className="btn ghost" onClick={() => void window.api.pickFile()}>
            <FileText size={16} /> {tr('openFile')}
          </button>
          {noRoot && (
            <button className="btn ghost" disabled={openingExample} onClick={() => void openExample()}>
              <Sparkles size={16} /> {tr(openingExample ? 'openingExample' : 'openExample')}
            </button>
          )}
        </div>
        {exampleError && <p role="alert">{tr('exampleOpenFailed')}</p>}
        <p className="hint">{tr('dropHint')}</p>
        <p className="welcome-reading-hint">{ui === 'zh' ? `点击英文单词查词，选中文字做批注。选中后也可按 ${window.api.platform === 'darwin' ? '⌥' : 'Alt'} + Enter。` : 'Click an English word to look it up. Select text to comment, or press Alt + Enter.'}</p>
        <button className="btn ghost small welcome-guide-link" onClick={onGuide}><CircleHelp size={15} />{ui === 'zh' ? '使用指南与 AI 写作规则' : 'Quick start and AI writing rules'}</button>
      </div>
      {dragOver && (
        <div className="drop-veil">
          <div className="box">{tr('dropRelease')}</div>
        </div>
      )}
    </div>
  )
}

/* ---------- helpers ---------- */

function pathInSpace(path: string, root: string) {
  const windows = /^[a-z]:[/\\]/i.test(root) || root.startsWith('\\\\')
  const normalize = (value: string) => {
    const slashes = value.replace(/\\/g, '/').replace(/\/$/, '')
    return windows ? slashes.toLowerCase() : slashes
  }
  return normalize(path).startsWith(normalize(root) + '/')
}

function currentSelectionRect() {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
  const rect = sel.getRangeAt(0).getBoundingClientRect()
  return rect.width || rect.height ? rect : null
}

function sentenceAround(text: string, quote: string) {
  const clean = text.replace(/\s+/g, ' ').trim()
  const parts = clean.split(/(?<=[.!?。！？])\s+/)
  return parts.find((part) => part.includes(quote)) ?? clean.slice(0, 600)
}

function fileTitle(path: string) {
  return path.split(/[/\\]/).pop()?.replace(/\.(md|markdown)$/i, '') || 'article'
}

function cssEscape(value: string) {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&')
}

function relativeInRoot(root: string, path: string) { return path.replaceAll('\\','/').slice(root.replaceAll('\\','/').replace(/\/$/,'').length + 1) }
