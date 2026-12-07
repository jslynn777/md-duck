import { isAIConfigured } from '../../shared/ai'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  CircleHelp,
  Check,
  FileText,
  FolderOpen,
  Hand,
  Languages,
  LoaderCircle as Loader2,
  MessageSquarePlus,
  MessageSquareText,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  Trash,
  Undo2,
  Volume2,
  X
} from 'lucide-react'
import { errorText, speechText, t, warningText } from '@shared/i18n'
import { alignBlocks, parseDocument, reconcileNotes, formatTasks, type ParsedDoc } from '@shared/markdown'
import {
  type AppState,
  type Block,
  type DocUpdate,
  type LearnedWord,
  type Note,
  type NotesResult,
  type OpenedDocument,
  type Preferences,
  type ReadMode,
  type BilingualLayout,
  type UiLang
} from '@shared/types'
import { wordKey } from '@shared/words'
import { AssetScope, BlockView, canSpeak, isLatin, paintNoteHighlights, quoteSelectionForRange } from './blocks'
import { UiProvider, useT, useUi } from './i18n'
import { detectDocumentLanguage } from './document-language'
import { ReadingLanguages, supportsEnglishTools, useReadingLanguage } from './reading-languages'
import { useSpeech } from './useSpeech'
import logoMark from './assets/logo-mark.png'
import { editNoteDraftKey, listNoteDrafts, noteDraftKey, readNoteDrafts, writeNoteDraftChanges, mergeNoteDraftChanges, isNoteDraftStorageKey, relocateNoteDraftKey, relocateNoteDrafts, relocateSpaceNoteDrafts, type NoteDraftEntry, type NoteDrafts } from './note-drafts'
import { NotesPanel } from './NotesPanel'
import { NoteEditor, type NoteEditorTarget } from './NoteEditor'
import { noteReadMode, resolveNoteBlock } from './note-location'
import { ReadingOptions } from './ReadingOptions'
import { BilingualColumns, RevealTranslation } from './BilingualColumns'
import { ArticleOutline } from './ArticleOutline'
import { WordPopover } from './WordPopover'
import type { DictionaryResult, WordExplanation } from '@shared/word-help'
import { savedWordExplanation } from './word-cache'
import { SettingsModal } from './SettingsModal'
import { UsageGuide } from './UsageGuide'
import { ReviewAssociation } from './ReviewAssociation'
import { normalizeQuoteText, type QuoteAnchor } from '@shared/quote-anchor'
import { TranslationUpdate } from './TranslationUpdate'
import type { TranslationUpdateInput } from '../../shared/translation-update'
import { TranslationNotice } from './TranslationNotice'
import type { AISettings } from '@shared/ai'
import { alignTranslatedBlocks } from '@shared/translation-alignment'
import { sentenceForRange } from './sentence-context'
import { selectionPosition, type SelectionRect } from './selection-position'
import { inspectPairing } from '@shared/pairing-diagnostics'
import { PairingStatus, PairingCheckDialog } from './PairingCheck'
import { LibraryPanel } from './LibraryPanel'
import { libraryErrorCopy } from './library-tree'
import type { LibraryChange } from '@shared/library'
import { relocatePath, relocateScroll } from '@shared/library-relocation'
import { ChangeReview } from './ChangeReview'
import type { DocumentChange } from '@shared/document-changes'
import type { SpaceSummary } from '@shared/spaces'
import { SpaceContext, SpaceOverview, spaceError } from './Spaces'
import { SpaceCover, SpaceSwitcher } from './SpaceSwitcher'
import { reducedSpaceMotion } from './space-motion'
import { CodexTaskPanel, codexErrorCopy, codexPhaseLabel } from './CodexTaskPanel'
import { useCodexTasks } from './useCodexTasks'
import type { CodexTaskSnapshot } from '@shared/codex-task'

type Selection = { block: Block; quote: string; lang: 'source' | 'zh'; x: number; y: number; anchor?: SelectionRect; sentence?: string; quoteAnchor?: QuoteAnchor; keyboard?: boolean }
type Popover = Selection & {
  mode: 'menu' | 'note' | 'gloss' | 'learn'; gloss?: string; detail?: string; loading?: boolean; busy?: boolean; sentence?: string
  lookupId?: string; sourcePath?: string; documentId?: string; dictionary?: DictionaryResult; dictionaryLoading?: boolean
  explanation?: WordExplanation; details?: WordExplanation; error?: string; detailError?: string; wordOccurrence?: string
}
type Doc = OpenedDocument & { source: ParsedDoc; zh: ParsedDoc | null; notes: Note[] }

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
  const [toast, setToast] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [spacesOpen, setSpacesOpen] = useState(false)
  const [codexOpen, setCodexOpen] = useState(false)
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
  useEffect(() => { setTranslationUpdate(null) }, [doc?.sourcePath, state?.activeSpaceId])
  const [dismissedTranslations, setDismissedTranslations] = useState<Set<string>>(() => new Set())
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
  const [compactWindow, setCompactWindow] = useState(() => window.matchMedia('(max-width: 1499px)').matches)
  const activeContextRef = useRef({ sourcePath: doc?.sourcePath, pop, noteEditor })
  activeContextRef.current = { sourcePath: doc?.sourcePath, pop, noteEditor }

  useEffect(() => {
    if (settingsOpen || guideOpen || spacesOpen || spaceContext || pairingOpen || noteEditor || lightbox || codexOpen) {
      setPop((current) => current?.mode === 'learn' ? null : current)
    }
  }, [settingsOpen, guideOpen, spacesOpen, spaceContext, pairingOpen, noteEditor, lightbox, codexOpen])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1499px)')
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
  const restoreRef = useRef<{ key: string; top: number } | null>(null)
  const editingRef = useRef(false)
  const pendingRef = useRef<DocUpdate[]>([])
  const prevText = useRef<Map<string, string>>(new Map())
  const lastSavedPosition = useRef<{ path: string; key: string } | null>(null)
  const flashTimer = useRef<number>(0)
  const relocatedOpenRef = useRef<string | null>(null)
  const latestStateRef = useRef(state)
  const lastLibraryRevision = useRef(0)
  latestStateRef.current = state

  const speechNoteCb = useCallback((message: string) => setSpeechNote(message), [])
  const speech = useSpeech(speechNoteCb)
  const stopSpeech = speech.stop

  const openDoc = useCallback(
    async (path: string, keepOnFailure = false) => {
      const request = ++documentRequest.current
      readingRestoreRef.current = { request, path, key: latestStateRef.current?.scroll[path], loaded: false }
      stopSpeech()
      setPop(null)
      setNoteEditor(null)
      setPairingOpen(false)
      setChangeFocus(null)
      setPendingJump(null)
      setActiveNote(null)
      try {
        const opened = await window.api.openDoc(path)
        if (request !== documentRequest.current) return null
        prevText.current = new Map()
        const next = hydrate(opened)
        if (readingRestoreRef.current?.request === request) readingRestoreRef.current.loaded = true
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
        lastSavedPosition.current = null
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
      latestStateRef.current = next
      rememberSpaceRoots(next.spaces ?? [])
      restoreSpaceDraftAliases(next)
      setState(next)
      if (next.libraryChange) libraryChangeRef.current(next.libraryChange)
      const target = openPath ?? (next.root ? next.library.find((entry) => !entry.archived)?.path ?? null : null)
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
      const target = next.openPath ?? (next.root ? next.library.find((entry) => !entry.archived)?.path ?? null : null)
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
      const originalKey = noteDraftKey(context.sourcePath, context.pop.lang, context.pop.block)
      const mappedKey = relocateNoteDraftKey(originalKey, moves)
      if (oldDrafts[originalKey] && nextDrafts[mappedKey] !== oldDrafts[originalKey]) {
        const target = context.pop
        nextEditor = { sourcePath: nextPath, documentId: doc?.documentId, draftKey: originalKey, quote: target.quote, lang: target.lang,
          blockId: target.block.id, blockKey: target.block.key, quoteAnchor: target.quoteAnchor,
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
    setDismissedTranslations((current) => new Set([...current].map((path) => relocatePath(path, moves))))
    if (lastSavedPosition.current) lastSavedPosition.current = { ...lastSavedPosition.current, path: relocatePath(lastSavedPosition.current.path, moves) }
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
  const ui: UiLang = prefs?.ui ?? 'en'
  const mode: ReadMode = doc?.zh ? prefs?.mode ?? 'source' : 'source'
  const sourceLanguage = useMemo(() => doc ? detectDocumentLanguage(doc.sourcePath, doc.sourceText) : undefined, [doc?.sourcePath, doc?.sourceText])
  const translationLanguage = useMemo(() => doc?.zhText
    ? detectDocumentLanguage(doc.zhPath ?? '', doc.zhText)
    : 'zh', [doc?.zhPath, doc?.zhText])
  const readingLanguages = useMemo(() => ({ source: sourceLanguage, zh: translationLanguage }), [sourceLanguage, translationLanguage])
  const reviewing = notesOpen || wordsOpen
  const sidebarVisible = !!prefs?.sidebar && !(reviewing && compactWindow) && !(codexOpen && compactWindow)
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
    () => (doc?.zh && mode === 'bilingual' ? alignTranslatedBlocks(doc.source.blocks, doc.zh.blocks, doc.sourceText, doc.zhText ?? '', doc.translationAlignment) : null),
    [doc, mode]
  )
  const pairing = useMemo(() => doc ? inspectPairing({
    sourceText: doc.sourceText, zhText: doc.zhText,
    source: doc.source, zh: doc.zh,
    alignment: doc.translationAlignment,
    alignmentState: doc.translationAlignmentState
  }) : null, [doc?.sourceText, doc?.zhText, doc?.source, doc?.zh, doc?.translationAlignment, doc?.translationAlignmentState])

  useLayoutEffect(() => {
    const saved = restoreRef.current
    restoreRef.current = null
    const root = scrollRef.current
    if (!saved || !root) return
    const el = root.querySelector<HTMLElement>(`[data-key="${cssEscape(saved.key)}"]`)
    if (el) { const container = el.closest<HTMLElement>('[data-reading-column]') ?? root; container.scrollTop += el.getBoundingClientRect().top - container.getBoundingClientRect().top - saved.top }
  }, [doc?.sourcePath, doc?.sourceText, doc?.zhText, doc?.assetVersion, mode, codexOpen, sidebarVisible])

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
      if (!restore.key) root.scrollTop = 0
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
    if (!pop && !noteEditor) {
      editingRef.current = false
      if (pendingRef.current.length) drainPending()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pop, noteEditor])

  useLayoutEffect(() => {
    if (!pendingJump || !doc || doc.sourcePath !== pendingJump.sourcePath) return
    if (mode !== 'bilingual' && mode !== pendingJump.lang) return
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-key="${cssEscape(pendingJump.key)}"][data-lang="${pendingJump.lang}"]`)
    if (el) {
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
      // The native dialog handles Escape and keeps reader shortcuts inactive.
      if (pairingOpen || guideOpen || spacesOpen || spaceContext) return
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
      if (event.altKey && event.key === 'Enter') {
        event.preventDefault()
        openKeyboardSelection()
      } else if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        setSettingsOpen(true)
      } else if (!event.metaKey && !event.ctrlKey && (event.key === '1' || event.key === '2' || event.key === '3')) {
        requestReadMode(event.key === '1' ? 'source' : event.key === '2' ? 'zh' : 'bilingual')
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'b') {
        setNotesOpen((v) => !v)
        setWordsOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pop, noteEditor, lightbox, speech.playing, hasZh, stopSpeech, settingsOpen, pairingOpen, guideOpen, spacesOpen, spaceContext, doc, state?.hasKey, ui])

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!isNoteDraftStorageKey(event.key)) return
      try {
        const incoming = readNoteDrafts(window.localStorage)
        const merged = mergeNoteDraftChanges(storedDraftsRef.current, draftsRef.current, incoming)
        storedDraftsRef.current = incoming
        draftsRef.current = merged
        setDrafts(merged)
      } catch { /* This window retains its in-memory drafts when storage is unavailable. */ }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (!draftPersistedRef.current && listNoteDrafts(draftsRef.current).length > 0) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [])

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
  const codexPanel = activeSpace && <CodexTaskPanel open={codexOpen} ui={ui} space={activeSpace} engine={codex.engine} onEngine={codex.setEngine} onSettings={() => setSettingsOpen(true)}
    relativePath={doc && pathInSpace(doc.sourcePath, activeSpace.root) ? doc.sourcePath.replaceAll('\\', '/').slice(activeSpace.root.replaceAll('\\', '/').replace(/\/$/, '').length + 1) : undefined}
    snapshot={codex.snapshot} loading={codex.loading || codex.checking} busy={codex.busy} controlBusy={codex.controlBusy} replyBusy={codex.replyBusy} error={codex.error}
    onClose={() => { captureAnchor(); setCodexOpen(false); document.querySelector<HTMLButtonElement>('.space-ai-entry')?.focus() }}
    onRefresh={() => void codex.check().catch(() => {})} onStart={codex.start} onStop={codex.stop} onTakeover={codex.takeover} onRespond={codex.respond}
    onReview={path => {
      const normalized = path.replaceAll('\\', '/')
      if (normalized.split('/').some(part => part === '..' || part === '.')) return
      const absolute = normalized.startsWith('/') || /^[a-z]:\//i.test(normalized) ? path : activeSpace.root.replace(/[/\\]$/, '') + '/' + normalized
      if (!pathInSpace(absolute, activeSpace.root)) { flashToast(ui === 'zh' ? '这个文件不在当前空间中。' : 'This file is outside the current space.'); return }
      if (/\.(md|markdown)$/i.test(absolute)) void openDoc(absolute, true)
      else void window.api.reveal(absolute).catch(() => flashToast(ui === 'zh' ? '暂时无法定位这个文件。' : 'This file could not be located.'))
    }} onContext={() => setSpaceContext({ space: activeSpace, path: doc && !doc.missing ? doc.sourcePath : undefined })} />

  if (!state.root && listNoteDrafts(drafts).length === 0) {
    return (
      <UiProvider value={ui}>
        <Welcome dragOver={dragOver} setDragOver={setDragOver} onDrop={onDropPath} noRoot onPrefs={savePrefs} onSettings={() => setSettingsOpen(true)} onGuide={() => setGuideOpen(true)} />
        <div className="welcome-spaces"><SpaceSwitcher ui={ui} spaces={state.spaces ?? []} activeSpaceId={state.activeSpaceId ?? null}
          onSwitch={id => switchToSpace(id, false)} onAdd={addSpace} onManage={() => void showSpaces()} /></div>
        {settingsDialog}
        {guideDialog}
        {spacesDialog}
        {spaceContextDialog}
      </UiProvider>
    )
  }

  const notes = doc?.notes ?? []
  const openNotes = notes.filter((note) => note.status !== 'resolved')
  const activeDraftKey = doc && pop ? noteDraftKey(doc.sourcePath, pop.lang, pop.block) : ''
  const activeDraft = drafts[activeDraftKey]
  const draftEntries = listNoteDrafts(drafts).filter(entry => !state.root || pathInSpace(draftPathInCurrentSpace(entry), state.root))
  const panelDrafts = draftEntries.map((entry) => {
    const targetPath = draftPathInCurrentSpace(entry)
    const isCurrent = targetPath === doc?.sourcePath
    const saved = isCurrent && entry.kind === 'note' ? notes.find((note) => note.id === entry.target) : undefined
    const target = saved ?? draftLocation(entry)
    const unavailable = isCurrent && (entry.kind === 'note' && !saved || !resolveNoteBlock(target, doc!.source.blocks, doc!.zh?.blocks ?? null).block)
    return {
      ...entry, isCurrent, isEdit: entry.kind === 'note', unavailable,
      documentLabel: (state.library.find((item) => item.path === targetPath)?.title ?? entry.sourcePath.split(/[/\\]/).slice(-2).join('/')) + (targetPath !== entry.sourcePath ? (ui === 'zh' ? ' · 旧位置草稿' : ' · Draft from previous location') : '')
    }
  }).sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent))
  const editorComment = noteEditor ? drafts[noteEditor.draftKey]?.comment ?? noteEditor.originalComment : ''

  return (
    <UiProvider value={ui}>
    <ReadingLanguages.Provider value={readingLanguages}>
    <AssetScope.Provider value={doc?.assetScope}>
    <div
      className={`app${reviewing ? ' reviewing' : ''}${codexOpen && activeSpace ? ' codex-open' : ''}${spaceTransition?.phase === 'ready' ? ' space-enter' : ''}`}
      style={{ ['--fs' as string]: `${state.prefs.fontSize}px` }}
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
        onFileMenu={(path, position) => void showFileMenu(path, position)}
        onLibraryChange={(change) => libraryChangeRef.current(change)}
        onError={flashToast}
        onGuide={() => setGuideOpen(true)}
      />

      <div className="main">
        <Topbar
          doc={doc}
          prefs={{ ...prefs!, mode }}
          sidebarVisible={sidebarVisible}
          onToggleSidebar={() => {
            if (codexOpen && compactWindow) { captureAnchor(); setCodexOpen(false); if (!prefs!.sidebar) void savePrefs({ sidebar: true }); return }
            if (!sidebarVisible && reviewing && compactWindow) {
              setNotesOpen(false)
              setWordsOpen(false)
              if (!prefs!.sidebar) void savePrefs({ sidebar: true })
            } else void savePrefs({ sidebar: !sidebarVisible })
          }}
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
          onCodexTakeover={() => void codex.takeover().catch(reason => flashToast(codexErrorCopy(String(reason), ui)))}
          onSpaces={() => void showSpaces()}
          openCount={openNotes.length}
          notesOpen={notesOpen}
          wordCount={doc?.words.length ?? 0}
          wordsOpen={wordsOpen}
          status={status}
          speechNote={speechNote}
          onPrefs={savePrefs}
          onToggleNotes={() => {
            if (codexOpen) { captureAnchor(); setCodexOpen(false) }
            setNotesOpen((v) => !v)
            setWordsOpen(false)
          }}
          onReadMode={requestReadMode}
          onToggleWords={() => {
            if (codexOpen) { captureAnchor(); setCodexOpen(false) }
            setWordsOpen((v) => !v)
            setNotesOpen(false)
          }}
        />

        {spaceTransition && <div key={spaceTransition.id} className="space-opening" data-phase={spaceTransition.phase} role="status" aria-live="polite">
          <div className="space-opening-label"><SpaceCover space={state.spaces?.find(space => space.id === spaceTransition.id)} /><span>{spaceTransition.phase === 'opening' ? <Loader2 className="spin" size={14} /> : <Check size={14} />}{spaceTransition.phase === 'opening' ? (ui === 'zh' ? `正在打开 ${spaceTransition.name}…` : `Opening ${spaceTransition.name}…`) : spaceTransition.name}</span></div>
        </div>}

        {doc && !doc.missing && <ChangeReview key={doc.documentId ?? doc.sourcePath}
          sourcePath={doc.sourcePath} documentId={doc.documentId} sourceText={doc.sourceText} zhText={doc.zhText}
          version={doc.assetVersion} summary={state.library.find(entry => entry.path === doc.sourcePath)?.changes} ui={ui}
          onLocate={locateChange} onClose={() => setChangeFocus(null)} onReload={() => void openDoc(doc.sourcePath, true)} />}

        <div className="scroll" ref={scrollRef} onScrollCapture={onScroll}>
          {doc && !doc.missing && (!dismissedTranslations.has(doc.sourcePath) || translationRequested === doc.sourcePath) && (
            <TranslationNotice
              key={doc.sourcePath}
              sourcePath={doc.sourcePath}
              documentId={doc.documentId}
              documentVersion={doc.assetVersion}
              hasTranslation={hasZh}
              hasKey={state.hasKey}
              requested={translationRequested === doc.sourcePath}
              ui={ui}
              onSettings={() => setSettingsOpen(true)}
              onSync={() => setTranslationUpdate({path:doc.sourcePath,documentId:doc.documentId,input:{mode:'incremental'}})}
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
                setDismissedTranslations((current) => new Set(current).add(doc.sourcePath))
                setTranslationRequested(null)
              }}
            />
          )}
          {doc ? (
            <Reader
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
              onAssociated={setNotes}
              onSpeak={speakBlock}
              onSelect={(block, quote, lang, rect, sentence, quoteAnchor) => {
                editingRef.current = true
                setPop({
                  block,
                  quote,
                  lang,
                  sentence,
                  quoteAnchor,
                  mode: 'menu',
                  anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
                  x: rect.left + rect.width / 2,
                  y: rect.bottom + 8
                })
              }}
              onAnnotate={(block, lang) => openPopover(block, block.text.trim(), lang, 'note')}
              onTranslate={(block, lang) => translateBlock(block, lang)}
              onUpdateTranslation={(block, mode) => {
                const row = aligned?.rows.find(row => row.zh?.key === block.key)
                setTranslationUpdate({path:doc.sourcePath,documentId:doc.documentId,input:{mode,targetKey:block.key,sourceKey:row?.source?.key}})
              }}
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

      {wordsOpen && doc && (
        <WordsPanel
          words={doc.words}
          onListen={(item) => {
            const list = item ? [item] : doc.words
            const script = list.map((entry) => `${entry.word}. ${entry.sentence}`).join(' ')
            if (script.trim()) {
              speech.speak('words', script)
            }
          }}
          onDelete={(id) => void window.api.deleteWord(doc.sourcePath, id, doc.documentId).then((words) => setWords(words, doc.sourcePath)).catch(reportReviewError)}
          onClose={() => setWordsOpen(false)}
        />
      )}

      {notesOpen && (doc || panelDrafts.length > 0) && (
        <NotesPanel
          notes={notes}
          activeId={activeNote}
          onJump={jumpToNote}
          onEdit={editNote}
          drafts={panelDrafts}
          onResumeDraft={(key) => void resumeDraft(key)}
          onCopy={(list) => void copyTasks(list)}
          onStatus={(id, s) => { if (doc) void window.api.setNoteStatus(doc.sourcePath, id, s, doc.documentId).then((result) => setNotes(result, doc.sourcePath)).catch(reportReviewError) }}
          onDelete={(id) => { if (doc) void window.api.deleteNote(doc.sourcePath, id, doc.documentId).then((result) => setNotes(result, doc.sourcePath)).catch(reportReviewError) }}
          onClose={() => setNotesOpen(false)}
        />
      )}

      {translationUpdate && doc?.sourcePath === translationUpdate.path && <TranslationUpdate sourcePath={translationUpdate.path} documentId={translationUpdate.documentId} input={translationUpdate.input} ui={ui} onClose={() => setTranslationUpdate(null)} onApplied={() => void openDoc(translationUpdate.path, true)} />}
      {guideDialog}
      {codexPanel}
      {pairingOpen && pairing && doc && (
        <PairingCheckDialog
          report={pairing} ui={ui} sourcePath={doc.sourcePath} zhPath={doc.zhPath} documentId={doc.documentId} hasDrafts={panelDrafts.some(draft => draft.isCurrent)} onLocked={() => { const path = doc.sourcePath; void window.api.getState().then(next => { if (activeContextRef.current.sourcePath !== path) return; latestStateRef.current = next; setState(next); void openDoc(path, true) }) }}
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
          onSpeak={() => speech.speak(`sel:${pop.quote}`, pop.quote)}
          onSlowSpeak={() => speech.speak(`word-slow:${pop.quote}`, pop.quote, 0.75)}
          onReadSentence={() => {
            if (pop.sentence) speech.speak(`sent:${pop.lookupId}`, pop.sentence)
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
            if (isLatin(pop.quote)) speech.speak(`sel:${pop.quote}`, pop.quote)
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

  function captureAnchor() {
    const root = scrollRef.current?.querySelector<HTMLElement>('[data-reading-column="source"]') ?? scrollRef.current
    if (!root) return
    const top = root.getBoundingClientRect().top
    for (const el of root.querySelectorAll<HTMLElement>('[data-key]')) {
      if (el.getBoundingClientRect().bottom > top + 4) {
        restoreRef.current = { key: el.dataset.key ?? '', top: el.getBoundingClientRect().top - top }
        return
      }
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

  function onScroll() {
    const root = scrollRef.current?.querySelector<HTMLElement>('[data-reading-column="source"]') ?? scrollRef.current
    if (!root || !doc || readingRestoreRef.current || spaceSwitchPending.current) return
    const top = root.getBoundingClientRect().top
    for (const element of root.querySelectorAll<HTMLElement>('[data-key]')) {
      if (element.getBoundingClientRect().bottom <= top + 4) continue
      const key = element.dataset.key ?? ''
      if (lastSavedPosition.current?.path === doc.sourcePath && lastSavedPosition.current.key === key) return
      lastSavedPosition.current = { path: doc.sourcePath, key }
      void window.api.saveScroll(doc.sourcePath, key).catch(() => {})
      setState((current) => current ? { ...current, scroll: { ...current.scroll, [doc.sourcePath]: key } } : current)
      break
    }
  }

  async function flushReadingPosition() {
    const root = scrollRef.current?.querySelector<HTMLElement>('[data-reading-column="source"]') ?? scrollRef.current
    if (!root || !doc || readingRestoreRef.current) return
    const top = root.getBoundingClientRect().top
    for (const element of root.querySelectorAll<HTMLElement>('[data-key]')) {
      if (element.getBoundingClientRect().bottom <= top + 4) continue
      const key = element.dataset.key ?? ''
      await window.api.saveScroll(doc.sourcePath, key)
      lastSavedPosition.current = { path: doc.sourcePath, key }
      setState(current => current ? { ...current, scroll: { ...current.scroll, [doc.sourcePath]: key } } : current)
      break
    }
  }

  async function prepareSpaceChange() {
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
    const target = latestStateRef.current?.activeSpaceId
    const next = await window.api.setPrefs(patch)
    setState((s) => (s && s.activeSpaceId === target ? { ...s, prefs: next } : s))
  }

  function requestReadMode(next: ReadMode) {
    if (next !== 'source' && !hasZh) {
      if (doc) {
        setTranslationRequested(doc.sourcePath)
        setDismissedTranslations((current) => {
          const result = new Set(current)
          result.delete(doc.sourcePath)
          return result
        })
        scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
      }
      return
    }
    void savePrefs({ mode: next })
  }

  function setNotes(result: NotesResult, sourcePath?: string) {
    setDoc((current) => {
      if (!current || sourcePath && current.sourcePath !== sourcePath) return current
      return { ...current, notesMissing: result.notesMissing, reviewIssue: result.reviewIssue, legacyUnassigned: result.legacyUnassigned, words: result.words ?? current.words, notes: reconcileNotes(result.notes, current.source.blocks, current.zh?.blocks ?? null) }
    })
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
    try { setNotes(await window.api.getNotes(path), path) } catch { /* Keep the original save error visible. */ }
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
    const host = nodeEl(selection.anchorNode)?.closest<HTMLElement>('[data-key][data-lang]')
    if (!host || host !== nodeEl(selection.focusNode)?.closest('[data-key][data-lang]') || !scrollRef.current?.contains(host)) return
    const lang = host.dataset.lang === 'zh' ? 'zh' : 'source'
    const block = (lang === 'zh' ? doc.zh?.blocks : doc.source.blocks)?.find((item) => item.key === host.dataset.key)
    if (!block) return
    const range = selection.getRangeAt(0)
    const target = quoteSelectionForRange(block, host, range)
    const quote = target?.quote ?? selection.toString().trim()
    if (!quote) return
    const rect = range.getBoundingClientRect()
    if (lang === 'source' && supportsEnglishTools(sourceLanguage) && /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/.test(quote)) {
      openWordCard(block, quote, rect.left + rect.width / 2, rect.bottom + 8, false, sentenceForRange(range), undefined, true)
    } else {
      editingRef.current = true
      setPop({ block, quote, lang, quoteAnchor: target?.quoteAnchor, mode: 'menu', keyboard: true,
        anchor: rect, x: rect.left + rect.width / 2, y: rect.bottom + 8, sentence: sentenceForRange(range) })
    }
  }

  async function restoreReview() {
    if (!doc || restoringReview) return
    const path = doc.sourcePath
    setRestoringReview(true)
    try {
      const result = await window.api.restoreNotes(path, doc?.documentId)
      setNotes(result, path)
      if (activeContextRef.current.sourcePath === path) {
        setNoteError('')
        flashToast(t(ui, 'reviewRestored'))
      }
    } catch (error) { if (activeContextRef.current.sourcePath === path) reportReviewError(error) }
    finally { setRestoringReview(false) }
  }

  function speakBlock(block: Block, lang: 'source' | 'zh') {
    if (lang !== 'source' || !canSpeak(block)) return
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
    const draft = doc ? drafts[noteDraftKey(doc.sourcePath, target.lang, target.block)] : undefined
    setNoteError('')
    setPop({ ...target, mode: 'note', quote: draft?.quote ?? target.quote, quoteAnchor: draft ? draft.quoteAnchor : target.quoteAnchor })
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
    const key = noteDraftKey(doc.sourcePath, pop.lang, pop.block)
    const next = { ...draftsRef.current }
    if (comment) next[key] = { quote: pop.quote, comment, quoteAnchor: pop.quoteAnchor }
    else delete next[key]
    persistDrafts(next)
    setNoteError('')
  }

  function discardDraft(key: string) {
    const next = { ...draftsRef.current }
    delete next[key]
    persistDrafts(next)
  }

  function draftLocation(entry: NoteDraftEntry) {
    return {
      blockId: entry.kind === 'id' ? entry.target : null,
      blockKey: entry.kind === 'key' ? entry.target : null,
      quote: entry.quote,
      quoteLang: entry.lang,
      quoteAnchor: entry.quoteAnchor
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
      blockId: note.blockId, blockKey: location.block?.key ?? note.blockKey, quoteAnchor: draftsRef.current[draftKey]?.quoteAnchor ?? note.quoteAnchor,
      originalComment: note.comment, unavailable: false,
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
      sourcePath, documentId: current?.documentId, draftKey: key, quote: entry.quote, lang: entry.lang, quoteAnchor: saved?.quoteAnchor ?? entry.quoteAnchor,
      noteId: entry.kind === 'note' ? entry.target : undefined,
      blockId: entry.kind !== 'note' && location.block ? location.block.id : target.blockId, blockKey: location.block?.key ?? target.blockKey,
      originalComment: saved?.comment ?? '',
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
    else next[noteEditor.draftKey] = { quote: noteEditor.quote, comment, quoteAnchor: noteEditor.quoteAnchor }
    persistDrafts(next)
    setNoteError('')
  }

  async function saveEditorNote() {
    if (!noteEditor || noteEditor.unavailable) return
    const comment = draftsRef.current[noteEditor.draftKey]?.comment ?? noteEditor.originalComment
    const note: Note = {
      id: noteEditor.noteId ?? crypto.randomUUID(), blockId: noteEditor.blockId, blockKey: noteEditor.blockKey,
      quote: noteEditor.quote, quoteLang: noteEditor.lang, quoteAnchor: noteEditor.quoteAnchor, comment: comment.trim(),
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
    if (read) speech.speak(`word:${wordKey(word)}`, word)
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
      result = await window.api.explainWord(target.quote, target.sentence, detail)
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
    if (detail) return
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
        blockId: target.block.id,
        createdAt: saved?.createdAt ?? new Date().toISOString()
      }
      const words = await window.api.saveWord(sourcePath, entry, target.documentId)
      setDoc((current) => current?.sourcePath === sourcePath ? { ...current, words } : current)
    } catch (error) {
      const message = reviewError(error, 'wordSaveFailed')
      updateWordCard(target, { error: message })
      flashToast(message)
    }
  }

  function setWords(words: LearnedWord[], sourcePath: string) {
    setDoc((current) => (current?.sourcePath === sourcePath ? { ...current, words } : current))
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
      quote: pop.quote, quoteLang: pop.lang, quoteAnchor: pop.quoteAnchor, comment: comment.trim(),
      createdAt: new Date().toISOString(), status: 'open'
    }
    await commitNote(doc.sourcePath, note, noteDraftKey(doc.sourcePath, pop.lang, pop.block), comment, pop)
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
      const result = isEdit
        ? await window.api.editNote(sourcePath, note.id, comment, doc?.documentId ?? target.documentId)
        : await window.api.saveNote(sourcePath, note, doc?.documentId ?? target.documentId)
      setDoc((current) => current?.sourcePath === saving.sourcePath
        ? { ...current, notesMissing: result.notesMissing, reviewIssue: result.reviewIssue, legacyUnassigned: result.legacyUnassigned, words: result.words ?? current.words, notes: reconcileNotes(result.notes, current.source.blocks, current.zh?.blocks ?? null) }
        : current)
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
      const message = error instanceof Error && error.message.includes('ERR_NOTE_MISSING')
        ? t(ui, 'noteDeleted') : reviewError(error, 'noteSaveFailed')
      if (error instanceof Error && error.message.includes('REVIEW_')) await refreshReviewState(saving.sourcePath)
      if (stillEditing()) setNoteError(message)
      else flashToast(message)
    } finally {
      savingNoteRef.current = false
      if (pendingNoteSave.current === saving) pendingNoteSave.current = null
      setNoteSaving(false)
    }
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

  function flashToast(message: string) {
    setToast(message)
    window.setTimeout(() => setToast(''), 1800)
  }
}

/* ---------- Sidebar ---------- */

function Sidebar({
  state,
  visible,
  doc,
  onOpen,
  onPrefs,
  onJump,
  onPickRoot,
  onFileMenu,
  onLibraryChange,
  onError,
  onGuide
}: {
  state: AppState
  visible: boolean
  doc: Doc | null
  onOpen: (path: string) => void
  onPrefs: (patch: Partial<Preferences>) => void
  onJump: (key: string) => void
  onPickRoot: () => void
  onFileMenu: (path: string, position: { x: number; y: number }) => void
  onLibraryChange: (change: LibraryChange) => void
  onError: (message: string) => void
  onGuide: () => void
}) {
  const tr = useT()
  const tab = state.prefs.sidebarTab
  const folderName = state.spaces?.find(space => space.id === state.activeSpaceId)?.name ?? state.root?.split(/[/\\]/).filter(Boolean).pop() ?? tr('folderFallback')
  return (
    <aside className="sidebar" style={{ display: visible ? undefined : 'none' }}>
      <div className="sidebar-drag" />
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
            onOpen={onOpen} onFileMenu={onFileMenu} onChange={onLibraryChange} onError={onError} />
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

/* ---------- Topbar ---------- */

function Topbar({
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
  onCodexTakeover,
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
  onCodexTakeover: () => void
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
  const taskLabel = taskPhase ? codexPhaseLabel(taskPhase, prefs.ui ?? 'en') : ''
  return (
    <div className="topbar">
      <div className="topbar-heading">
        {!sidebarVisible && <span className="pad" />}
        <span className="title" title={doc?.source.title}>{doc?.source.title ?? (prefs.ui === 'zh' ? '选择一篇文章开始阅读' : 'Choose an article to read')}</span>
        <SpaceSwitcher ui={prefs.ui ?? 'en'} spaces={spaces} activeSpaceId={space?.id ?? null} pendingId={pendingSpaceId}
          onSwitch={onSwitchSpace} onAdd={onAddSpace} onManage={onSpaces} />
      </div>
      <div className={`topbar-actions${taskActive ? ' has-codex-task' : ''}`} inert={!!pendingSpaceId}>
      <button className="btn icon ghost" title={sidebarVisible ? tr('collapseSidebar') : tr('expandSidebar')} aria-label={sidebarVisible ? tr('collapseSidebar') : tr('expandSidebar')} onClick={onToggleSidebar}>
        {sidebarVisible ? <PanelLeft size={16} /> : <PanelRight size={16} />}
      </button>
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
      <span className="spacer" />
      {busy ? (
        <span className="status-pill" role="status" title={busyLabel}>
          {preparing && <Loader2 className="spin" size={13} />} {busyLabel}
        </span>
      ) : null}
      <div className="codex-toolbar" data-phase={taskPhase}>
        <button className={`btn ghost space-ai-entry${codexOpen ? ' active' : ''}`} disabled={!space || !!pendingSpaceId} onClick={onCodex}
          aria-expanded={codexOpen} aria-label={`Codex${taskLabel ? ` · ${taskLabel}` : ''}`} title={taskLabel ? `Codex · ${taskLabel}` : prefs.ui === 'zh' ? '选择 AI 任务引擎，或复制空间说明' : 'Choose an AI task engine, or copy space instructions'}>
          {taskActive ? <Loader2 size={14} className={taskPhase === 'running' || taskPhase === 'starting' || taskPhase === 'stopping' ? 'spin' : ''} /> : <Sparkles size={15} />}<span>{taskLabel || (prefs.ui === 'zh' ? '交给 AI' : 'Give to AI')}</span>
        </button>
        {taskActive && <>
          <button className="btn icon ghost codex-takeover" disabled={codexControlBusy || taskPhase === 'stopping'} onClick={onCodexTakeover} title={prefs.ui === 'zh' ? '我来接管：先停止任务，再由我操作' : 'Take over: stop the task, then make your own changes'} aria-label={prefs.ui === 'zh' ? '我来接管' : 'Take over'}><Hand size={15} /></button>
          <button className="btn icon ghost codex-stop" disabled={codexControlBusy || taskPhase === 'stopping'} onClick={onCodexStop} title={prefs.ui === 'zh' ? '停止任务' : 'Stop task'} aria-label={prefs.ui === 'zh' ? '停止任务' : 'Stop task'}><Square size={13} /></button>
        </>}
      </div>
      <div className="reader-tools">
        <ReadingOptions fontSize={prefs.fontSize} onChange={(fontSize) => onPrefs({ fontSize })} bilingualLayout={prefs.bilingualLayout} onLayout={bilingualLayout => onPrefs({ bilingualLayout })} />
        <button className={`btn icon ghost ${wordsOpen ? 'active' : ''}`} onClick={onToggleWords} title={`${tr('words')}${wordCount > 0 ? ` · ${wordCount}` : ''}`} aria-label={tr('words')} aria-expanded={wordsOpen}>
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

/* ---------- Reader ---------- */

function reviewIssueMessage(doc: Doc, ui: UiLang) {
  if (!doc.reviewIssue || doc.reviewIssue === 'missing') return t(ui, 'notesFileMissing')
  if (doc.reviewIssue === 'corrupt') return ui === 'zh'
    ? doc.notesMissing ? '批注文件损坏，当前显示的是备份。恢复时会保留损坏原件。' : '批注文件或备份无法读取，原文件已保留。请检查文件后再保存。'
    : doc.notesMissing ? 'The review file is damaged. Your backup is shown below. The damaged original will be preserved when restoring.' : 'The review file or backup cannot be read. The original is preserved. Check the files before saving.'
  if (doc.reviewIssue === 'unsafe') return errorText(ui, 'REVIEW_PATH_UNSAFE', 'noteSaveFailed')
  if (doc.reviewIssue === 'legacy-corrupt') return errorText(ui, 'REVIEW_LEGACY_CORRUPT', 'noteSaveFailed')
  if (doc.reviewIssue === 'backup-unavailable') return ui === 'zh' ? '备份暂时无法保存，已有批注仍可查看。请检查应用数据目录权限后重试。' : 'The backup could not be saved. Existing notes are still visible. Check access to the app data folder and try again.'
  return ui === 'zh' ? '批注数据暂时无法读取，原文件未改动。请检查文件权限，或稍后重新打开文章。' : 'Review data is temporarily unavailable. The original files are unchanged. Check file access or reopen the article shortly.'
}

function Reader({
  doc,
  mode,
  layout,
  showZh,
  aligned,
  pairing,
  onCheckPairing,
  flash,
  notes,
  speaking,
  onImage,
  onSpeak,
  onSelect,
  onAnnotate,
  onTranslate,
  onWord,
  onUpdateTranslation,
  knownWords,
  activeWord,
  restoring,
  onRestore,
  onRevealLegacy,
  onCloseDocument,
  onAssociated
}: {
  doc: Doc
  mode: ReadMode
  layout: BilingualLayout
  showZh: boolean
  aligned: ReturnType<typeof alignBlocks> | null
  pairing: ReturnType<typeof inspectPairing> | null
  onCheckPairing: () => void
  flash: Set<string>
  notes: Note[]
  speaking: { key: string; paused: boolean; preparing: boolean } | null
  onImage: (src: string) => void
  onSpeak: (block: Block, lang: 'source' | 'zh') => void
  onSelect: (block: Block, quote: string, lang: 'source' | 'zh', rect: DOMRect, sentence?: string, quoteAnchor?: QuoteAnchor) => void
  onAnnotate: (block: Block, lang: 'source' | 'zh') => void
  onTranslate: (block: Block, lang: 'source' | 'zh') => void
  onUpdateTranslation: (block:Block, mode:'retranslate'|'polish') => void
  onWord: (block: Block, word: string, rect: DOMRect, sentence?: string, occurrence?: string) => void
  knownWords: Set<string>
  activeWord: string | null
  restoring: boolean
  onRestore: () => void
  onRevealLegacy: () => void
  onCloseDocument: () => void
  onAssociated: (result: NotesResult, sourcePath: string) => void
}) {
  const tr = useT()
  const ui = useUi()
  const source = useReadingLanguage('source')
  const translation = useReadingLanguage('zh')
  const englishTools = supportsEnglishTools(source.tag)
  const wide = mode === 'bilingual'
  const readerRef = useRef<HTMLDivElement>(null)
  const [hasTextSelection, setHasTextSelection] = useState(false)
  const [revealAll, setRevealAll] = useState(false)
  useEffect(() => {
    if (layout !== 'reveal' || mode !== 'bilingual') return
    const reveal = (event: KeyboardEvent) => {
      if (!event.altKey || event.code !== 'KeyT' || (event.target as HTMLElement).closest('input,textarea,select,[contenteditable=true],dialog')) return
      event.preventDefault(); setRevealAll(value => !value)
    }
    window.addEventListener('keydown', reveal)
    return () => window.removeEventListener('keydown', reveal)
  }, [layout, mode])
  useEffect(() => {
    const update = () => {
      const selection = window.getSelection()
      setHasTextSelection(!!selection && !selection.isCollapsed && !!readerRef.current?.contains(selection.anchorNode))
    }
    document.addEventListener('selectionchange', update)
    return () => document.removeEventListener('selectionchange', update)
  }, [])
  const primary = showZh && doc.zh ? doc.zh : doc.source
  const warnings = mode === 'source' ? doc.source.warnings : mode === 'zh' ? doc.zh?.warnings ?? [] : [...doc.source.warnings, ...(doc.zh?.warnings ?? [])]

  const onMouseUp = (block: Block, lang: 'source' | 'zh') => {
    const sel = window.getSelection()
    const quote = sel?.toString().trim() ?? ''
    if (!quote || !sel || sel.rangeCount === 0) return
    const anchor = nodeEl(sel.anchorNode)?.closest('[data-key]')
    const focus = nodeEl(sel.focusNode)?.closest('[data-key]')
    if (!anchor || anchor !== focus || anchor.getAttribute('data-key') !== block.key) return
    const range = sel.getRangeAt(0)
    const captured = quoteSelectionForRange(block, anchor, range)
    onSelect(block, captured?.quote ?? quote, lang, range.getBoundingClientRect(), sentenceForRange(range), captured?.quoteAnchor)
  }

  const render = (block: Block, lang: 'source' | 'zh') => (
    <div key={`${lang}:${block.key}`} lang={lang === 'source' ? source.tag ?? 'und' : translation.tag ?? 'und'} onMouseUp={() => onMouseUp(block, lang)}>
      <BlockView
        block={block}
        dir={lang === 'zh' ? doc.zhDir ?? doc.dir : doc.dir}
        version={doc.assetVersion}
        lang={lang}
        notes={notes}
        flash={flash.has(`${lang}:${block.key}`)}
        speaking={lang === 'source' && speaking?.key === block.key}
        paused={speaking?.paused ?? false}
        preparing={speaking?.preparing ?? false}
        onImage={onImage}
        onSpeak={lang === 'source' && englishTools ? (b) => onSpeak(b, lang) : undefined}
        onAnnotate={(b) => onAnnotate(b, lang)}
        onTranslate={(b) => onTranslate(b, lang)}
        onRetranslate={lang === 'zh' ? b => onUpdateTranslation(b, 'retranslate') : undefined}
        onPolish={lang === 'zh' ? b => onUpdateTranslation(b, 'polish') : undefined}
        learn={
          lang === 'source' && englishTools
            ? { known: knownWords, active: activeWord, onWord: (word, rect, sentence, occurrence) => onWord(block, word, rect, sentence, occurrence) }
            : undefined
        }
      />
    </div>
  )

  return (
    <div ref={readerRef} className={`reader ${wide ? 'wide' : ''}${hasTextSelection ? ' has-text-selection' : ''}`}>
      {doc.missing && <div className="banner source-missing-banner" role="status">
        <FileText size={15} aria-hidden="true" />
        <span>{ui === 'zh' ? '原文件已移走或无法读取。当前显示缓存正文。' : 'The source file is missing or unreadable. This is the last loaded text.'}</span>
        <button className="btn small ghost" onClick={() => void window.api.pickFile()}>{ui === 'zh' ? '重新选择文件' : 'Choose a file'}</button>
        <button className="btn small ghost" onClick={onCloseDocument}>{ui === 'zh' ? '关闭文章' : 'Close article'}</button>
      </div>}
      <DocHeader doc={doc} mode={mode} />
      {mode === 'bilingual' && pairing && <PairingStatus report={pairing} ui={ui} onCheck={onCheckPairing} />}
      <ReviewAssociation sourcePath={doc.sourcePath} documentId={doc.documentId}
        eligible={!doc.missing && !doc.notesMissing && !doc.reviewIssue && notes.length === 0 && doc.words.length === 0}
        onAssociated={onAssociated} />
      {mode !== 'bilingual' && warnings.length > 0 && (
        <div className={`banner ${wide ? 'wide' : ''}`}>
          <Sparkles size={14} /> {warningText(ui, warnings[0])}
        </div>
      )}
      {(doc.reviewIssue || doc.notesMissing) && (
        <div className={`banner review-banner ${wide ? 'wide' : ''}`} role="status">
          <Undo2 size={14} aria-hidden="true" />
          <span>{reviewIssueMessage(doc, ui)}</span>
          {doc.notesMissing && <button className="btn small ghost" disabled={restoring} onClick={onRestore}>{tr(restoring ? 'restoringReview' : 'restoreReview')}</button>}
        </div>
      )}
      {!!doc.legacyUnassigned && (
        <div className={`banner review-banner ${wide ? 'wide' : ''}`} role="status">
          <span>{tr('legacyReviewNotice', { n: doc.legacyUnassigned })}</span>
          <button className="btn small ghost" onClick={onRevealLegacy}>{tr('revealLegacyReview')}</button>
        </div>
      )}

      {mode === 'bilingual' && aligned && !aligned.independent ? (
        <div className={`pairs prose layout-${layout}`}>
          {aligned.rows.map((row) => (
            <div className="pair" key={row.key} data-alignment={row.alignment} title={row.alignment === 'structural' ? (ui === 'zh' ? '智能结构对齐 · 尚未锁定' : 'Structurally inferred · not locked') : undefined}>
              {row.source ? render(row.source, 'source') : <div className="blk missing">{tr('missingLanguage', { language: source.label })}</div>}
              {row.zh ? layout === 'reveal' ? <RevealTranslation revealAll={revealAll} label={ui === 'zh' ? '显示译文 · Alt+T' : 'Reveal translation · Alt+T'}>{render(row.zh, 'zh')}</RevealTranslation> : render(row.zh, 'zh') : <div className="blk missing">{tr('missingLanguage', { language: translation.label })}</div>}
            </div>
          ))}
        </div>
      ) : mode === 'bilingual' && doc.zh ? (
        <BilingualColumns key={doc.sourcePath} ui={ui} sourceLabel={source.label} translationLabel={translation.label}
          source={doc.source.blocks.map(block => render(block, 'source'))} translation={doc.zh.blocks.map(block => render(block, 'zh'))} />
      ) : (
        <div className="prose">{primary.blocks.map((block) => render(block, showZh ? 'zh' : 'source'))}</div>
      )}
    </div>
  )
}

function DocHeader({ doc, mode }: { doc: Doc; mode: ReadMode }) {
  const tr = useT()
  const parsed = mode === 'zh' && doc.zh ? doc.zh : doc.source
  if (mode === 'bilingual' && doc.zh) {
    const hasMetadata = [doc.source, doc.zh].some(value => value.seo.title || value.seo.description || !value.blocks.some(block => block.kind === 'heading' && block.depth === 0))
    if (!hasMetadata) return null
    return <div className="doc-header bilingual-metadata">{[doc.source, doc.zh].map((value, index) => <div key={index} lang={index ? 'zh' : undefined}>
      {!value.blocks.some(block => block.kind === 'heading' && block.depth === 0) && <h1>{value.title}</h1>}
      <div className="seo">{value.seo.title && <div className="row"><span className="k">{tr('seoTitle')}</span><span>{value.seo.title}</span></div>}
      {value.seo.description && <div className="row"><span className="k">{tr('seoDescription')}</span><span>{value.seo.description}</span></div>}</div>
    </div>)}</div>
  }
  const seo = parsed.seo
  const hasBodyTitle = parsed.blocks.some((block) => block.kind === 'heading' && block.depth === 0)
  if (hasBodyTitle && !seo.title && !seo.description) return null
  return (
    <div className="doc-header">
      {!hasBodyTitle && <h1>{parsed.title}</h1>}
      {(seo.title || seo.description) && (
        <div className="seo">
          {seo.title && (
            <div className="row">
              <span className="k">{tr('seoTitle')}</span>
              <span>{seo.title}</span>
            </div>
          )}
          {seo.description && (
            <div className="row">
              <span className="k">{tr('seoDescription')}</span>
              <span>{seo.description}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function WordsPanel({
  words,
  onListen,
  onDelete,
  onClose
}: {
  words: LearnedWord[]
  onListen: (item?: LearnedWord) => void
  onDelete: (id: string) => void
  onClose: () => void
}) {
  const tr = useT()
  return (
    <aside className="notes">
      <div className="notes-head">
        {tr('words')}
        <div style={{ flex: 1 }} />
        <button className="btn small ghost" disabled={words.length === 0} onClick={() => onListen()}>
          <Volume2 size={14} /> {tr('listenWords')}
        </button>
        <button className="btn icon ghost" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="notes-scroll">
        {words.length === 0 && <p className="empty-notes">{tr('wordsEmpty')}</p>}
        {words.map((item) => (
          <div key={item.id} className="note">
            <button className="quote" onClick={() => onListen(item)}>
              {item.word}
            </button>
            <div className="comment">{item.meaning}</div>
            <div className="foot">
              <span className="chip">{tr('savedHere')}</span>
              <div className="spacer" />
              <button className="btn small ghost" onClick={() => onDelete(item.id)} title={tr('delete')}>
                <Trash size={13} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </aside>
  )
}

/* ---------- Selection popover ---------- */

function SelectionPopover({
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

function nodeEl(node: Node | null): HTMLElement | null {
  if (!node) return null
  return node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement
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
