import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  shell,
  utilityProcess,
  type UtilityProcess
} from 'electron'
import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { createReaderView, pushReaderHistory, snapshotReaderView, type ReaderViewSeed, type ReaderViewSnapshot } from './reader-view'
export type { ReaderViewSeed, ReaderViewSnapshot } from './reader-view'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import chokidar, { type FSWatcher } from 'chokidar'
import speechWorkerPath from './speech-worker?modulePath'
import { createReviewStore } from './review-store'
import { assertReviewSource } from './review-files'
import { isPathInsideRoot } from './allowed-path'
import { createFileActionService, presentFileMenu, revealTarget } from './file-menu'
import { createWordHelpService } from './word-help'
import { validWordHelpContext, type WordHelpContext } from '../shared/word-cache'
import { createAIService, requestChat } from './ai-service'
import { createAlignmentLocker } from './alignment-lock'
import { createDocumentEditor } from './document-edit'
import type { DocumentRevertInput, ParagraphEditInput, ParagraphEditSave } from '../shared/document-edit'
import type { AlignmentLockPreview } from '../shared/alignment-lock'
import type { TranslationUpdateInput } from '../shared/translation-update'
import { createDocumentTranslator, translationPath, resolveSourcePath, translationMetadataPath } from './document-translation'
import { createSettingsWriter } from './settings-store'
import { assertLibraryDocument } from './library-write-guard'
import { createLibraryManager } from './library-manager'
import { createDocumentChangeStore } from './document-change-store'
import type { LibraryChange, LibraryCommand, LibraryFolder } from '../shared/library'
import { relocateScroll } from '../shared/library-relocation'
import { isAIConfigured, type AIConfigInput } from '../shared/ai'
import { buildCatalog, fallbackCatalog } from '../shared/models'
import {
  DEFAULT_MODEL,
  type AppState,
  type FileMenuResult,
  type LibraryEntry,
  type ModelCatalog,
  type LearnedWord,
  type Note,
  type OpenedDocument,
  type Preferences,
  type SpeechEvent
} from '../shared/types'

import { preferencePatch, globalPreferencePatch, spacePreferencePatch, type GlobalPreferences } from '../shared/preferences'
import type { SpaceSummary } from '../shared/spaces'
import { remapSpaceSettings, readReaderSettings, type ReaderSettings } from './space-settings'
import { readSpacePreview } from './space-preview'
const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml'
}

const IGNORED_DIRS = new Set(['node_modules', 'dist', 'out', 'build'])
const MAX_FILES = 2000

const DEFAULT_PREFS: Preferences = {
  fontSize: 18,
  mode: 'source',
  sidebar: true,
  sidebarTab: 'files',
  voice: 'af_heart',
  speed: 1,
  model: DEFAULT_MODEL,
  ui: 'en'
}

type Settings = ReaderSettings

export type ReaderSessionOptions = {
  id: string | null
  root: string | null
  assetScope?: string
  settingsFile: string
  defaultPrefs?: Partial<Preferences>
  globalPreferences?: { load: (seed: Preferences) => Promise<GlobalPreferences>; update: (patch: Partial<Preferences>) => Promise<GlobalPreferences> }
  ai: () => ReturnType<typeof createAIService> | undefined
  ensureAI: (settings: ReaderSettings) => Promise<boolean>
  spaces: () => SpaceSummary[]
  onSummaryChange: () => void
  onPreferencesChange: () => void
  onSettingsError?: () => void
  isTaskActive?: () => boolean
  beforeSpeech: () => void
  temporaryFile?: string
  onViewChange?: (windowId: number) => void
  onOpenWindow?: (path: string, windowId: number) => Promise<void>
}

export const READER_CHANNELS = ['doc:open',
  'changes:get',
  'changes:acknowledge',
  'changes:revert',
  'paragraph:open-edit',
  'paragraph:save-edit',
  'library:manage',
  'doc:close',
  'prefs:set',
  'models:list',
  'key:set',
  'ai:get',
  'ai:save',
  'ai:test',
  'ai:connect',
  'ai:cancel-auth',
  'translation:preview',
  'translation:apply',
  'alignment:preview',
  'alignment:apply',
  'translation:info',
  'translation:start',
  'translation:stop',
  'translation:choose',
  'scroll:save',
  'notes:save',
  'notes:get',
  'notes:edit',
  'notes:status',
  'notes:delete',
  'notes:restore',
  'words:save',
  'words:delete',
  'review:legacy',
  'review:candidates',
  'review:associate',
  'clipboard:write',
  'shell:open',
  'shell:reveal',
  'file:menu',
  'speech:speak',
  'speech:cancel',
  'word:dictionary',
  'word:explain',
  'gloss'] as const

/** A library owns its watcher, mutation queues and in-flight AI jobs independently of its visible window. */
export function createReaderSession(options: ReaderSessionOptions) {
  type View = ReaderViewSnapshot & { window: BrowserWindow | null; documentOpenRequest: number; fileMenuRequest: number; cancelFileMenu: (() => void) | null; detached: boolean }
  const views = new Map<number, View>()
  let focusedId: number | null = null
  let fallbackView: View
  let speechOwner: View | null = null
  let watcher: FSWatcher | null = null
  let settings: Settings
  let library: LibraryEntry[] = []
  let libraryFolders: LibraryFolder[] = []
  let libraryIssue: string | undefined
  let managingLibrary = false
  let libraryChangeRevision = 0
  let latestLibraryChange: LibraryChange | undefined
  const temporaryCompanions = new Set<string>()
  const activeTranslations = new Set<string>()
  let activeDocumentWrites = 0
  let fileActionRevision = 0
  let assetVersion = 1
  let saveTimer: NodeJS.Timeout | null = null
  let settingsWriter: ReturnType<typeof createSettingsWriter> | null = null
  let settingsRevision = 0
  let globalPreferencesRevision = 0
  let libraryTimer: NodeJS.Timeout | null = null
  let speech: UtilityProcess | null = null
  let speechRequestId: string | null = null
  let translator: ReturnType<typeof createDocumentTranslator>
  const fileTimers = new Map<string, NodeJS.Timeout>()
  const fileUpdates = new Map<string, number>()
  let fileUpdateGeneration = 0

  let disposed = false
  let relocating = false
  let previewText = ''
  let previewImages: string[] = []
  let previewRequest = 0
  let externalActivity: SpaceSummary['activity']
  let activityRevision = 0
  let translationStartedAt = ''
  let availability: SpaceSummary['availability'] = 'ready'
  function currentView(id?: number): View {
    const view = id === undefined ? (focusedId === null ? undefined : views.get(focusedId)) ?? [...views.values()][0] ?? fallbackView : views.get(id)
    if (!view || view.detached) throw new Error('ERR_SPACE_NOT_READY')
    return view
  }
  function eventView(event: Electron.IpcMainInvokeEvent): View {
    const view = [...views.values()].find(item => item.window?.webContents === event.sender)
    if (!view?.window || view.detached || view.window.isDestroyed() || event.senderFrame !== view.window.webContents.mainFrame) throw new Error('ERR_SPACE_NOT_READY')
    return view
  }
  function live(view: View) { return !disposed && !view.detached && (!view.window || !view.window.isDestroyed()) }
  function rememberView(view: View) {
    if (!live(view)) return
    if (!view.window || focusedId === view.window.id) {
      settings.openPath = view.openPath
      settings.prefs = { ...view.prefs }
      scheduleSave()
    }
    const focused = focusedId === null ? null : views.get(focusedId)
    const anchor = view.openPath ? view.scroll[view.openPath] : undefined
    if (view.openPath && anchor !== undefined && (!focused || focused === view || focused.openPath !== view.openPath)) {
      settings.scroll[view.openPath] = anchor; scheduleSave()
    }
    if (view.window) options.onViewChange?.(view.window.id)
  }
  function sendView(view: View, channel: string, payload: unknown) { if (live(view) && view.window) view.window.webContents.send(channel, payload) }
  function readingViews(path?: string) { return [...views.values()].filter(view => live(view) && (!path || view.openPath === path)) }
  async function broadcastReview(path: string, result?: Awaited<ReturnType<typeof reviews.load>>) {
    const value = result ?? await reviews.load(path)
    for (const view of readingViews(path)) sendView(view, 'review:changed', { sourcePath: path, ...value })
    return value
  }
  const handlers = new Map<string, Parameters<typeof ipcMain.handle>[1]>()
  const reviews = createReviewStore({
    isAllowed,
    userData: app.getPath('userData'),
    backupAliases: source => {
      const root = settings?.root
      if (!root) return []
      const inside = (parent: string, child: string) => {
        const suffix = relative(parent, child)
        return suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
      }
      if (!inside(root, source)) return []
      const suffix = relative(root, source)
      const others = options.spaces().filter(space => space.id !== options.id)
      return [...(settings.rootAliases ?? [])].reverse().map(alias => join(alias, suffix))
        .filter(alias => alias !== source && !others.some(space => inside(space.root, alias)))
    },
    candidates: async (source) => {
      // A brand-new temporary reader does not inspect sibling documents. The
      // limited sibling inventory below is only for ownership of legacy shared
      // review files/backups, never to populate a temporary library.
      if (options.temporaryFile && !(await fs.stat(join(dirname(source), '.review', 'notes.json')).catch(() => null)) &&
          !(await fs.stat(join(dirname(source), '.review', 'words.json')).catch(() => null)) &&
          !(await fs.stat(join(app.getPath('userData'), 'note-backups')).catch(() => null))) {
        const target = await translator.getTargetPath(source).catch(() => null)
        return [{ name: basename(source), sourceText: await fs.readFile(source, 'utf8'), zhText: target && target !== source ? await fs.readFile(target, 'utf8').catch(() => null) : null }]
      }
      const entries = await listLibrary(dirname(source))
      const candidates = []
      const seen = new Set<string>()
      for (const entry of entries) {
        const canonical = await assertReviewSource(entry.path, options.temporaryFile ? path => isPathInsideRoot(path, settings.root) : isAllowed).catch(() => null)
        if (!canonical || dirname(canonical) !== dirname(source) || seen.has(canonical)) continue
        seen.add(canonical)
        candidates.push({
          name: basename(canonical),
          sourceText: await fs.readFile(canonical, 'utf8'),
          zhText: entry.zhPath && await isPathInsideRoot(entry.zhPath, settings.root) ? await fs.readFile(entry.zhPath, 'utf8') : null
        })
      }
      return candidates
    }
  })

  const libraryManager = createLibraryManager({
    userData: app.getPath('userData'),
    listEntries: listLibrary,
    isBusy: () => activeTranslations.size > 0 || activeDocumentWrites > 0 || !!options.isTaskActive?.()
  })
  const documentChanges = createDocumentChangeStore()
  let libraryApplyTail: Promise<unknown> = Promise.resolve()

  async function initialize() {
    settings = await readReaderSettings(options.settingsFile, options.root, DEFAULT_PREFS, options.defaultPrefs)
    if (options.globalPreferences) settings.prefs = { ...settings.prefs, ...await options.globalPreferences.load(settings.prefs) }
    const aiReady = await options.ensureAI(settings)
    const ai = options.ai()
    if (aiReady && ai) {
      const model = ai.state().profiles[ai.state().provider].model
      if (settings.openRouterKey !== null || settings.prefs.model !== model) {
        const legacyKey = settings.openRouterKey
        settings.openRouterKey = null
        settings.prefs.model = model
        try { await writeSettings() } catch {
          settings.openRouterKey = legacyKey
          options.onSettingsError?.()
        }
      }
    }
    fallbackView = { ...createReaderView(undefined, settings), window: null, documentOpenRequest: 0, fileMenuRequest: 0, cancelFileMenu: null, detached: false }
    resetTranslator()
    if (options.temporaryFile) { settings.openPath ??= options.temporaryFile; fallbackView.openPath = settings.openPath; await restoreTemporaryCompanion() }
    if (settings.root) await watchRoot(settings.root)
    if (settings.openPath && library.some(entry => entry.path === settings.openPath)) {
      await refreshPreview()
    }
  }

  function resetTranslator() {
    translator?.dispose()
    translator = createDocumentTranslator({
      root: settings.root ?? undefined,
      isAllowed,
      onProgress: (progress) => {
        if (progress.phase === 'running') {
          if (!activeTranslations.size) translationStartedAt = new Date().toISOString()
          activeTranslations.add(progress.sourcePath)
        }
        else { activeTranslations.delete(progress.sourcePath); scheduleLibrary() }
        options.onSummaryChange()
        send('translation:progress', progress)
        if (progress.phase === 'complete') {
          scheduleLibrary()
          void onFile(progress.targetPath)
        }
      }
    })
  }

  function handleReady(channel: (typeof READER_CHANNELS)[number], listener: Parameters<typeof ipcMain.handle>[1]) { handlers.set(channel, listener) }
  handleReady('doc:open', async (event, filePath: string) => { const view = eventView(event); return libraryManager.exclusive(() => openDocument(filePath, view)) })
  handleReady('changes:get', (_event, filePath: string, documentId?: string) => libraryManager.exclusive(async () => {
    const { root, entry } = await changeTarget(filePath, documentId)
    return documentChanges.inspect(root, entry)
  }))
  handleReady('changes:acknowledge', (_event, filePath: string, revision: string, documentId?: string) => libraryManager.exclusive(async () => {
    const { root, entry } = await changeTarget(filePath, documentId)
    const result = await documentChanges.acknowledge(root, entry, revision)
    if (settings.root === root) {
      const entries = library.map(item => item.id === entry.id ? { ...item, zhPath: result.current.zhText === null ? null : entry.zhPath } : item)
      await applyLibraryChange(root, { snapshot: { entries, folders: libraryFolders, issue: libraryIssue }, relocations: [] })
    }
    return result
  }))
  const paragraphEdits = new Map<string, { path: string; root: string; blockKey: string; editor: ReturnType<typeof createDocumentEditor> }>()
  const documentEditor = (root: string) => createDocumentEditor({ root, isAllowed, translationFor: path => translator.getTargetPath(path) })
  async function withDocumentWrite<T>(operation: () => Promise<T>): Promise<T> {
    if (options.isTaskActive?.() || activeTranslations.size || activeDocumentWrites) throw new Error('ERR_CODEX_BUSY')
    activeDocumentWrites++
    try { return await operation() } finally { activeDocumentWrites-- }
  }
  handleReady('paragraph:open-edit', (_event, path: string, input: ParagraphEditInput, documentId?: string) => libraryManager.exclusive(async () => {
    if (options.isTaskActive?.() || activeTranslations.size) throw new Error('ERR_CODEX_BUSY')
    await assertLibraryDocument(settings.root, library, path, documentId)
    const root = settings.root ?? dirname(path), editor = documentEditor(root)
    const snapshot = await editor.open(path, input)
    if (paragraphEdits.size >= 24) paragraphEdits.delete(paragraphEdits.keys().next().value!)
    paragraphEdits.set(snapshot.id, { path, root, blockKey: input.blockKey, editor })
    return snapshot
  }))
  handleReady('paragraph:save-edit', (_event, path: string, input: ParagraphEditSave, documentId?: string) => libraryManager.exclusive(() => withDocumentWrite(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    const plan = input && paragraphEdits.get(input.id)
    if (!plan || plan.path !== path || plan.root !== (settings.root ?? dirname(path))) throw new Error('ERR_DOCUMENT_EDIT_EXPIRED')
    const result = await plan.editor.save(input.id, input.markdown)
    if (result.sourceIdentity) library = library.map(entry => entry.path === path ? { ...entry, fileIdentity: result.sourceIdentity } : entry)
    paragraphEdits.delete(input.id)
    if (settings.scroll[path] === plan.blockKey && result.blockKey) { settings.scroll[path] = result.blockKey; scheduleSave() }
    for (const view of [fallbackView, ...views.values()]) if (view.scroll[path] === plan.blockKey && result.blockKey) { view.scroll[path] = result.blockKey; rememberView(view) }
    scheduleLibrary(); await onFile(result.side === 'zh' ? await translator.getTargetPath(path) : path)
    return result
  })))
  handleReady('changes:revert', (_event, path: string, input: DocumentRevertInput, documentId?: string) => libraryManager.exclusive(() => withDocumentWrite(async () => {
    const { root, entry } = await changeTarget(path, documentId)
    const state = await documentChanges.inspect(root, entry)
    if (!input || input.revision !== state.revision || input.baselineAt !== state.baselineAt) throw new Error('ERR_DOCUMENT_CHANGED')
    const result = await documentEditor(root).revert(path, state, input.changeId)
    if (result.sourceIdentity) library = library.map(entry => entry.path === path ? { ...entry, fileIdentity: result.sourceIdentity } : entry)
    scheduleLibrary(); await onFile(result.side === 'zh' ? await translator.getTargetPath(path) : path)
    return result
  })))
  handleReady('library:manage', async (event, command: LibraryCommand) => {
    if (!eventView(event).window || !settings.root || options.temporaryFile) throw new Error('ERR_NOT_IN_FOLDER')
    if (managingLibrary) throw new Error('LIBRARY_BUSY')
    if (options.isTaskActive?.()) throw new Error('ERR_CODEX_BUSY')
    const root = settings.root
    managingLibrary = true
    try {
      const change = await libraryManager.mutate(root, command)
      change.root = root
      await applyLibraryChange(root, change)
      return change
    } finally { managingLibrary = false }
  })
  handleReady('doc:close', (event, filePath: string) => {
    const view = eventView(event)
    if (view.openPath !== filePath) return
    ++view.documentOpenRequest
    view.openPath = null
    rememberView(view)
    if (currentView() === view) { ++previewRequest; previewText = ''; previewImages = [] }
    options.onSummaryChange()
  })

  handleReady('prefs:set', async (event, input: Partial<Preferences>) => {
    const view = eventView(event), prefs = preferencePatch(input), globalRevision = globalPreferencesRevision
    const global = options.globalPreferences ? await options.globalPreferences.update(prefs) : {}
    if (!live(view)) throw new Error('ERR_SPACE_NOT_READY')
    const uiChanged = prefs.ui != null && prefs.ui !== view.prefs.ui
    view.prefs = options.globalPreferences
      ? { ...view.prefs, ...spacePreferencePatch(prefs), ...(globalPreferencesRevision === globalRevision ? global : globalPreferencePatch(settings.prefs)) }
      : { ...view.prefs, ...prefs }
    if (uiChanged) options.onPreferencesChange()
    rememberView(view)
    return view.prefs
  })

  let modelCache: { at: number; catalog: ModelCatalog } | null = null

  handleReady('models:list', async () => {
    if (modelCache && Date.now() - modelCache.at < 6 * 60 * 60 * 1000) return modelCache.catalog
    try {
      const response = await fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(12000) })
      if (!response.ok) return modelCache?.catalog ?? fallbackCatalog()
      const payload = (await response.json()) as { data?: Parameters<typeof buildCatalog>[0] }
      const catalog = buildCatalog(payload.data ?? [])
      modelCache = { at: Date.now(), catalog }
      return catalog
    } catch {
      return modelCache?.catalog ?? fallbackCatalog()
    }
  })

  handleReady('key:set', async (_event, key: string | null) => {
    const current = options.ai()!.state()
    const profile = current.profiles[current.provider]
    const next = await options.ai()!.save({ provider: current.provider, baseUrl: profile.baseUrl, model: profile.model, key })
    return isAIConfigured(next)
  })

  handleReady('ai:get', () => options.ai()!.state())
  handleReady('ai:save', (_event, input: AIConfigInput) => options.ai()!.save(input))
  handleReady('ai:test', () => options.ai()!.test())
  handleReady('ai:connect', () => options.ai()!.connectOpenRouter())
  handleReady('ai:cancel-auth', () => options.ai()!.cancelAuth())
  const alignmentPlans = new Map<string, { source: string; target: string; root: string; changes: AlignmentLockPreview['changes']; locker: ReturnType<typeof createAlignmentLocker> }>()
  function translationConnection() {
    const ai = options.ai()!
    if (!isAIConfigured(ai.state())) throw new Error('NO_KEY')
    const credentials = ai.credentials()
    return { model: credentials.model, identity: `${credentials.provider}:${credentials.baseUrl}:${credentials.model}`,
      request: (messages: Parameters<typeof requestChat>[1], signal?: AbortSignal) => requestChat(credentials, messages, { signal, temperature: 0.2 }) }
  }
  handleReady('translation:preview', async (_event, path: string, input: TranslationUpdateInput, documentId?: string) => {
    const connection = await libraryManager.exclusive(async () => {
      if (options.isTaskActive?.() || activeTranslations.size) throw new Error('ERR_CODEX_BUSY')
      await assertLibraryDocument(settings.root, library, path, documentId)
      const connection = translationConnection()
      activeTranslations.add(path)
      options.onSummaryChange()
      return connection
    })
    try { return await translator.preview(path, input, connection) } finally {
      activeTranslations.delete(path)
      options.onSummaryChange()
    }
  })
  handleReady('translation:apply', async (_event, path: string, id: string, documentId?: string) => libraryManager.exclusive(() => withDocumentWrite(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    const result = await translator.applyPreview(path, id)
    scheduleLibrary(); await onFile(result.targetPath)
    return result
  })))
  handleReady('alignment:preview', async (_event, path: string, documentId?: string) => libraryManager.exclusive(async () => {
    if (options.isTaskActive?.() || activeTranslations.size) throw new Error('ERR_CODEX_BUSY')
    await assertLibraryDocument(settings.root, library, path, documentId)
    const target = await translator.getTargetPath(path)
    if (!target) throw new Error('ERR_TRANSLATION_TARGET_MISSING')
    const root = settings.root ?? dirname(path)
    const locker = createAlignmentLocker({ root, isAllowed })
    const preview = await locker.preview(path, target)
    alignmentPlans.set(preview.id, { source: path, target, root, changes: preview.changes, locker })
    if (alignmentPlans.size > 12) alignmentPlans.delete(alignmentPlans.keys().next().value!)
    return preview
  }))
  handleReady('alignment:apply', async (_event, path: string, id: string, documentId?: string) => libraryManager.exclusive(() => withDocumentWrite(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    const plan = alignmentPlans.get(id)
    if (!plan || plan.source !== path || plan.root !== (settings.root ?? dirname(path)) || await translator.getTargetPath(path) !== plan.target) throw new Error('ERR_REVISION_STALE')
    const reviewUpdate = await reviews.prepareBlockRemap(path, plan.changes)
    const result = await plan.locker.apply(id, undefined, [reviewUpdate])
    if (result.sourceIdentity) library = library.map(entry => entry.path === path ? { ...entry, fileIdentity: result.sourceIdentity } : entry)
    const defaultPosition = plan.changes.find(change => change.blockKey === settings.scroll[path])
    if (defaultPosition) settings.scroll[path] = `id:${defaultPosition.blockId}`
    for (const view of [fallbackView, ...views.values()]) {
      const position = plan.changes.find(change => change.blockKey === view.scroll[path])
      if (position) {
        view.scroll[path] = `id:${position.blockId}`; rememberView(view)
        sendView(view, 'state:changed', { state: publicState(view), openPath: view.openPath })
      }
    }
    try { await writeSettings() } catch { options.onSettingsError?.() }
    await broadcastReview(path)
    alignmentPlans.delete(id); scheduleLibrary(); await onFile(path)
    return result
  })))
  handleReady('translation:info', (_event, filePath: string) => translator.inspect(filePath))
  handleReady('translation:start', async (_event, filePath: string, documentId?: string) => libraryManager.exclusive(async () => {
    if (options.isTaskActive?.()) throw new Error('ERR_CODEX_BUSY')
    await assertLibraryDocument(settings.root, library, filePath, documentId)
    const credentials = options.ai()!.credentials()
    if (!isAIConfigured(options.ai()!.state())) throw new Error('NO_KEY')
    return translator.start(filePath, {
      model: credentials.model,
      identity: `${credentials.provider}:${credentials.baseUrl}:${credentials.model}`,
      request: (messages, signal) => requestChat(credentials, messages, { signal, temperature: 0.2 })
    })
  }))
  handleReady('translation:stop', (_event, filePath: string) => translator.stop(filePath))
  handleReady('translation:choose', async (event, filePath: string, documentId?: string) => {
    const view = eventView(event), window = view.window
    if (!window || !(await isAllowed(filePath))) throw new Error('ERR_NOT_IN_FOLDER')
    const picked = await dialog.showOpenDialog(window, {
      title: view.prefs.ui === 'zh' ? '选择对应的中文译文' : 'Choose the Chinese translation',
      defaultPath: dirname(filePath),
      properties: ['openFile'],
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
    })
    if (!live(view) || picked.canceled || !picked.filePaths[0]) return false
    await libraryManager.exclusive(async () => {
      if (!live(view)) throw new Error('ERR_SPACE_NOT_READY')
      await assertLibraryDocument(settings.root, library, filePath, documentId)
      if (options.temporaryFile) await allowTemporaryCompanion(picked.filePaths[0])
      await translator.associate(filePath, picked.filePaths[0])
    })
    if (options.temporaryFile) watcher?.add(picked.filePaths[0])
    scheduleLibrary()
    await onFile(picked.filePaths[0])
    return true
  })

  handleReady('scroll:save', (event, filePath: string, blockKey: string) => { const view = eventView(event); return libraryManager.exclusive(async () => {
    if (!live(view) || typeof blockKey !== 'string' || filePath !== view.openPath || !(await isAllowed(filePath)) || !(await fs.stat(filePath).catch(() => null))?.isFile()) return
    if (!live(view) || filePath !== view.openPath) return
    view.scroll[filePath] = blockKey
    rememberView(view)
  }) })

  handleReady('notes:save', (_event, path: string, note: Note, documentId?: string) => libraryManager.exclusive(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    return broadcastReview(path, await reviews.saveNote(path, note))
  }))
  handleReady('notes:get', (_event, path: string) => libraryManager.exclusive(() => reviews.load(path)))
  handleReady('notes:edit', (_event, path: string, id: string, comment: string, documentId?: string, expectedComment?: string) => libraryManager.exclusive(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    return broadcastReview(path, await reviews.editNote(path, id, comment, expectedComment))
  }))
  handleReady('notes:status', (_event, path: string, id: string, status: Note['status'], documentId?: string) => libraryManager.exclusive(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    return broadcastReview(path, await reviews.setNoteStatus(path, id, status))
  }))
  handleReady('notes:delete', (_event, path: string, id: string, documentId?: string) => libraryManager.exclusive(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    return broadcastReview(path, await reviews.deleteNote(path, id))
  }))
  handleReady('notes:restore', (_event, path: string, documentId?: string) => libraryManager.exclusive(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    return broadcastReview(path, await reviews.restore(path))
  }))
  handleReady('words:save', (_event, path: string, word: LearnedWord, documentId?: string) => libraryManager.exclusive(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    const words = await reviews.saveWord(path, word); await broadcastReview(path); return words
  }))
  handleReady('words:delete', (_event, path: string, id: string, documentId?: string) => libraryManager.exclusive(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    const words = await reviews.deleteWord(path, id); await broadcastReview(path); return words
  }))
  handleReady('review:legacy', async (_event, path: string) => shell.showItemInFolder(await reviews.legacyFile(path)))
  handleReady('review:candidates', (_event, path: string) => libraryManager.exclusive(() => reviews.listCandidates(path)))
  handleReady('review:associate', (_event, path: string, id: string, documentId?: string) => libraryManager.exclusive(async () => {
    await assertLibraryDocument(settings.root, library, path, documentId)
    return broadcastReview(path, await reviews.associate(path, id))
  }))

  handleReady('clipboard:write', (_event, text: string) => clipboard.writeText(text))

  handleReady('shell:open', (_event, url: string) => {
    if (/^https?:\/\//i.test(url)) return shell.openExternal(url)
  })

  handleReady('shell:reveal', async (_event, filePath: string) => {
    const root = settings.root
    const canonical = await revealTarget(filePath, root)
    if (settings.root !== root) throw new Error('ERR_NOT_IN_FOLDER')
    shell.showItemInFolder(canonical)
  })

  const fileActions = createFileActionService(
    () => ({ root: settings.root, library, revision: fileActionRevision }),
    { reveal: (path) => shell.showItemInFolder(path), open: (path) => shell.openPath(path), copy: (path) => clipboard.writeText(path) }
  )

  handleReady('file:menu', async (event, filePath: string, position?: { x: number; y: number }) => {
    const view = eventView(event), targetWindow = view.window
    if (!targetWindow || targetWindow.isDestroyed() || event.sender !== targetWindow.webContents || event.senderFrame !== targetWindow.webContents.mainFrame) {
      throw new Error('ERR_NOT_IN_FOLDER')
    }
    const request = ++view.fileMenuRequest
    view.cancelFileMenu?.()
    const session = await fileActions.prepare(filePath)
    if (request !== view.fileMenuRequest || !live(view) || targetWindow.isDestroyed()) return null
    const zh = view.prefs.ui === 'zh'
    const labels = {
      reveal: zh ? process.platform === 'darwin' ? '在 Finder 中显示' : '显示文件所在位置' : process.platform === 'darwin' ? 'Show in Finder' : 'Show in folder',
      open: zh ? '用默认应用打开' : 'Open with default app',
      copy: zh ? '复制完整路径' : 'Copy full path',
      translation: zh ? '译文文件' : 'Translation file'
    }
    const pending = presentFileMenu({
      create: (choose) => {
        const items = (target: FileMenuResult['target']) => [
          { label: labels.reveal, click: () => choose({ action: 'reveal', target }) },
          { label: labels.open, click: () => choose({ action: 'open-default', target }) },
          { label: labels.copy, click: () => choose({ action: 'copy-path', target }) }
        ]
        const menu = Menu.buildFromTemplate([
          ...(options.onOpenWindow ? [{ label: zh ? '在新窗口打开' : 'Open in new window', click: () => choose({ action: 'open-new-window', target: 'source' }) }] : []),
          ...items('source'),
          ...(session.translationReal ? [{ type: 'separator' as const }, { label: labels.translation, submenu: items('translation') }] : [])
        ])
        return {
          popup: (callback) => {
            const bounds = targetWindow.getContentBounds()
            const zoom = targetWindow.webContents.getZoomFactor()
            const anchor = position && typeof position === 'object' && Number.isFinite(position.x) && Number.isFinite(position.y)
              ? {
                  x: Math.max(0, Math.min(bounds.width - 1, Math.round(position.x * zoom))),
                  y: Math.max(0, Math.min(bounds.height - 1, Math.round(position.y * zoom)))
                }
              : {}
            menu.popup({ window: targetWindow, ...anchor, callback })
          },
          close: () => menu.closePopup()
        }
      },
      onWindowClosed: (cancel) => {
        targetWindow.once('closed', cancel)
        return () => targetWindow.removeListener('closed', cancel)
      },
      execute: (choice, canceled) => fileActions.execute(session, choice, () => canceled() || !live(view), path => options.onOpenWindow?.(path, targetWindow.id) ?? Promise.resolve())
    })
    view.cancelFileMenu = pending.cancel
    try { return await pending.result } finally {
      if (view.cancelFileMenu === pending.cancel) view.cancelFileMenu = null
    }
  })

  handleReady('speech:speak', (event, id: string, text: string) => {
    const view = eventView(event)
    options.beforeSpeech()
    if (speechOwner && speechOwner !== view) releaseSpeech()
    speechOwner = view
    speechRequestId = id
    if (!speech) startSpeech()
    speech?.postMessage({ type: 'speak', id, text, voice: view.prefs.voice, speed: view.prefs.speed })
  })

  handleReady('speech:cancel', event => {
    if (speechOwner !== eventView(event)) return
    speechRequestId = null
    speech?.postMessage({ type: 'cancel' })
  })

  const wordHelp = createWordHelpService({ persistentCache: {
    read: (context, key) => libraryManager.exclusive(async () => {
      await assertLibraryDocument(settings.root, library, context.sourcePath, context.documentId)
      return reviews.readWordExplanation(context.sourcePath, key)
    }),
    write: (context, entry) => libraryManager.exclusive(async () => {
      await assertLibraryDocument(settings.root, library, context.sourcePath, context.documentId)
      await reviews.saveWordExplanation(context.sourcePath, entry)
    })
  } })
  handleReady('word:dictionary', (_event, word: string) => wordHelp.lookupDictionary(word))
  handleReady('word:explain', async (_event, word: string, sentence: string, detail: boolean, context?: WordHelpContext) => {
    if (context !== undefined) {
      if (!validWordHelpContext(context)) throw new Error('ERR_BAD_EXPLANATION')
      await libraryManager.exclusive(() => assertLibraryDocument(settings.root, library, context.sourcePath, context.documentId))
    }
    return wordHelp.explainWord(word, sentence, detail, options.ai()!.credentials(), context)
  })

  handleReady('gloss', async (event, word: string, sentence: string, detail: boolean, learn = false) => {
    const credentials = options.ai()!.credentials()
    const model = credentials.model
    const lang = eventView(event).prefs.ui ?? 'en'
    const passage = word.trim().split(/\s+/).length > 8
    const instruction = learn
      ? '你是英语老师。只解释给出的那一个英文词在句子里的意思。用简体中文，两行：第一行是这个词，第二行是一句白话释义。不要解释句子里的其他词。'
      : passage
        ? '把给出的原文译成通顺的简体中文，按原来的句子顺序。不要拆成词条，不要写词性，不要解释选段里没有的内容。'
        : lang === 'zh'
          ? detail
            ? '用简体中文解释选中的词或短语在这句里的意思、一个常见搭配、一处容易混的地方。最多 6 行。不要解释句中其他词。'
            : '用简体中文说明选中内容在这句里的意思。只写一两句白话。不要写词性，不要解释没有被选中的词。'
          : detail
            ? 'Explain only the selected words in this sentence, in simplified Chinese: the meaning, one common use, and one easy confusion. At most 6 lines. Do not explain any other words.'
            : 'Say what the selected text means in this sentence, in one or two sentences of simplified Chinese. No part-of-speech label. Do not explain words that were not selected.'
    const text = await requestChat(credentials, [
      { role: 'system', content: instruction },
      { role: 'user', content: passage ? `选中：\n${word}` : `选中：${word}\n句子：${sentence}` }
    ], { temperature: 0.2 })
    return { text, model }
  })

  function startSpeech() {
    const worker = utilityProcess.fork(speechWorkerPath, [], { serviceName: 'MD Duck Speech' })
    speech = worker
    worker.postMessage({
      type: 'init',
      cacheDir: join(app.getPath('userData'), 'speech-cache'),
      modelDir: join(app.getPath('userData'), 'kokoro-cache'),
      voiceDirectory: app.isPackaged ? join(process.resourcesPath, 'kokoro-voices') : resolve('src/main/data/kokoro-voices')
    })
    worker.on('message', (event: SpeechEvent) => {
      if (speech === worker && speechOwner) sendView(speechOwner, 'speech:event', event)
    })
    worker.on('exit', () => {
      if (speech === worker) speech = null
    })
  }

  function releaseSpeech() {
    const worker = speech
    const id = speechRequestId
    speech = null
    speechRequestId = null
    worker?.kill()
    if (id && speechOwner) sendView(speechOwner, 'speech:event', { type: 'cancelled', id })
    speechOwner = null
  }

  function publicState(view = currentView()): AppState {
    return {
      activeSpaceId: options.id,
      spaces: options.spaces(),
      spaceRootAliases: settings.rootAliases,
      root: settings.root,
      library,
      folders: libraryFolders,
      libraryIssue,
      libraryChange: latestLibraryChange,
      prefs: { ...view.prefs },
      hasKey: options.ai() ? isAIConfigured(options.ai()!.state()) : Boolean(settings.openRouterKey),
      openPath: view.openPath,
      scroll: { ...view.scroll },
      history: { canGoBack: view.history.index > 0, canGoForward: view.history.index >= 0 && view.history.index < view.history.entries.length - 1 },
      temporaryFile: options.temporaryFile
    }
  }

  async function watchRoot(dir: string) {
    await watcher?.close()
    if (libraryTimer) { clearTimeout(libraryTimer); libraryTimer = null }
    for (const timer of fileTimers.values()) clearTimeout(timer)
    fileTimers.clear()
    if (!await checkRootAvailability(dir)) {
      libraryIssue = 'ERR_NOT_FOUND'
      options.onSummaryChange()
      return
    }
    const change = options.temporaryFile ? await temporaryLibrary() : await libraryManager.refresh(dir)
    if (settings.root !== dir) return
    await applyLibraryChange(dir, change, false)
    const watchedDir = await fs.realpath(dir).catch(() => dir)
    const watchTargets = options.temporaryFile ? [options.temporaryFile, ...temporaryCompanions] : watchedDir
    watcher = chokidar.watch(watchTargets, {
      // Chokidar 4 uses native fs.watch without the former FSEvents backend.
      ignoreInitial: true,
      depth: options.temporaryFile ? 0 : 24,
      ignored: (target) => {
        const rel = relative(watchedDir, target)
        return rel.split(sep).some((part) => part.startsWith('.') || IGNORED_DIRS.has(part))
      },
      awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 30 }
    })
    const schedule = (watchedFile: string) => {
      if (settings.root !== dir) return
      const file = join(dir, relative(watchedDir, watchedFile))
      clearTimeout(fileTimers.get(file))
      fileTimers.set(
        file,
        setTimeout(() => {
          fileTimers.delete(file)
          if (managingLibrary) { scheduleLibrary(); return }
          if (settings.root === dir) {
            if (/\.(md|markdown)$/i.test(file) || IMAGE_TYPES[extname(file).toLowerCase()]) {
              const revision = ++activityRevision
              void isAllowed(file).then(allowed => {
                if (!allowed || disposed || settings.root !== dir || revision !== activityRevision) return
                externalActivity = { kind: 'external-write', at: new Date().toISOString(), path: file }
                options.onSummaryChange()
              })
            }
            void onFile(file).catch(() => scheduleLibrary())
          }
        }, 30)
      )
    }
    watcher.on('add', schedule).on('change', schedule).on('unlink', schedule)
      .on('addDir', () => { if (settings.root === dir) scheduleLibrary() })
      .on('unlinkDir', () => { if (settings.root === dir) scheduleLibrary() })
      .on('error', () => { availability = 'unreadable'; options.onSummaryChange() })
  }

  async function openDocument(filePath: string, view = currentView(), history = true): Promise<OpenedDocument> {
    const request = ++view.documentOpenRequest
    if (!(await isAllowed(filePath))) throw new Error('ERR_NOT_IN_FOLDER')
    const sourcePath = await resolveSourcePath(filePath)
    if (options.temporaryFile && sourcePath !== options.temporaryFile) throw new Error('ERR_NOT_IN_FOLDER')
    if (!(await isAllowed(sourcePath))) throw new Error('ERR_NOT_IN_FOLDER')
    const entry = library.find((item) => item.path === sourcePath)
    if (entry?.id && entry.fileIdentity) await assertLibraryDocument(settings.root, library, sourcePath, entry.id)
    const zhPath = await translator.getTargetPath(sourcePath).catch(() => null)
    const [sourceText, zhText, review, alignmentInspection] = await Promise.all([
      fs.readFile(sourcePath, 'utf8'),
      zhPath && zhPath !== sourcePath ? fs.readFile(zhPath, 'utf8').catch(() => null) : Promise.resolve(null),
      reviews.load(sourcePath),
      translator.inspectAlignment(sourcePath).catch(() => ({ alignment: null, state: 'invalid' as const }))
    ])
    // A missing draft document must not detach the visible article from its watcher.
    if (request === view.documentOpenRequest && live(view)) {
      view.openPath = sourcePath
      if (history) pushReaderHistory(view, sourcePath)
      rememberView(view)
      if (currentView() === view) await refreshPreview()
      options.onSummaryChange()
    }
    return {
      sourcePath,
      assetScope: options.assetScope,
      documentId: library.find((entry) => entry.path === sourcePath)?.id,
      dir: dirname(sourcePath),
      zhPath: zhText !== null ? zhPath : null,
      zhDir: zhText !== null && zhPath ? dirname(zhPath) : null,
      sourceText,
      zhText,
      notes: review.notes,
      notesMissing: review.notesMissing,
      reviewIssue: review.reviewIssue,
      legacyUnassigned: review.legacyUnassigned,
      words: review.words,
      assetVersion,
      translationAlignment: alignmentInspection.alignment,
      translationAlignmentState: alignmentInspection.state,
      missing: false
    }
  }

  async function onFile(file: string) {
    const generation = ++fileUpdateGeneration
    fileUpdates.set(file, generation)
    if (fileUpdates.size > 20000) fileUpdates.delete(fileUpdates.keys().next().value!)
    const root = settings.root
    if (!root) return
    if (/\.(md|markdown)$/i.test(file)) scheduleLibrary()
    if (file === settings.openPath || IMAGE_TYPES[extname(file).toLowerCase()]) await refreshPreview()
    if (fileUpdates.get(file) !== generation) return
    await Promise.all(readingViews().map(view => updateViewFile(view, file, generation)))
  }
  async function updateViewFile(view: View, file: string, generation: number) {
    const sourcePath = view.openPath
    if (!sourcePath) return
    const request = view.documentOpenRequest
    const zhPath = await translator.getTargetPath(sourcePath).catch(() => null)
    if (!live(view) || view.openPath !== sourcePath || request !== view.documentOpenRequest || fileUpdates.get(file) !== generation) return
    if (file === sourcePath || file === zhPath) {
      sendView(view, 'doc:status', { sourcePath, status: 'updating' })
      const text = await fs.readFile(file, 'utf8').catch(() => null)
      const alignmentInspection = await translator.inspectAlignment(sourcePath).catch(() => ({ alignment: null, state: 'invalid' as const }))
      if (!live(view) || view.openPath !== sourcePath || request !== view.documentOpenRequest || fileUpdates.get(file) !== generation) return
      assetVersion += 1
      sendView(view, 'doc:update', {
        sourcePath,
        side: file === sourcePath ? 'source' : 'zh',
        text,
        missing: text === null,
        zhPath,
        zhDir: zhPath ? dirname(zhPath) : null,
        assetVersion,
        translationAlignment: alignmentInspection.alignment,
        translationAlignmentState: alignmentInspection.state
      })
      if (file === sourcePath && view.window) options.onViewChange?.(view.window.id)
      return
    }
    if (IMAGE_TYPES[extname(file).toLowerCase()] && (isInside(file, dirname(sourcePath)) || zhPath && isInside(file, dirname(zhPath)))) {
      assetVersion += 1
      sendView(view, 'doc:update', { sourcePath, side: 'source', text: null, missing: false, assetVersion, zhPath, zhDir: zhPath ? dirname(zhPath) : null })
    }
  }

  async function refreshPreview() {
    const request = ++previewRequest, source = settings.openPath, root = settings.root
    const preview = source ? await readSpacePreview(source, { scope: options.assetScope, version: request, isAllowed }) : { text: '', images: [] }
    if (disposed || request !== previewRequest || settings.root !== root || settings.openPath !== source) return
    previewText = preview.text
    previewImages = preview.images
    options.onSummaryChange()
  }

  function scheduleLibrary() {
    if (libraryTimer) clearTimeout(libraryTimer)
    const root = settings?.root
    if (disposed) return
    libraryTimer = setTimeout(() => {
      libraryTimer = null
      if (!root || settings.root !== root) return
      void checkRootAvailability(root).then(async available => {
        if (!available) throw new Error('ERR_NOT_FOUND')
        await applyLibraryChange(root, options.temporaryFile ? await temporaryLibrary() : await libraryManager.refresh(root))
      }).catch(() => {
        if (settings.root !== root) return
        libraryIssue = 'LIBRARY_REFRESH_FAILED'
        options.onSummaryChange()
        send('library:changed', { snapshot: { entries: library, folders: libraryFolders, issue: libraryIssue }, relocations: [] })
      })
    }, 350)
  }

  async function checkRootAvailability(root: string) {
    try {
      const info = await fs.stat(root)
      availability = info.isDirectory() ? 'ready' : 'unreadable'
    } catch (error) {
      availability = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable'
    }
    return availability === 'ready'
  }

  function applyLibraryChange(root: string, change: LibraryChange, notify = true) {
    // Every relocation must reach settings and the reader before a newer scan.
    // This queue is separate from the manager lock also held by acknowledgement.
    const next = libraryApplyTail.catch(() => undefined).then(() => applyLibraryChangeNow(root, change, notify))
    libraryApplyTail = next
    return next
  }

  async function applyLibraryChangeNow(root: string, change: LibraryChange, notify: boolean) {
    if (settings.root !== root) return
    change.root = root
    change.revision = ++libraryChangeRevision
    const migrationIssues = new Set<string>()
    if (!options.temporaryFile) for (const entry of change.snapshot.entries) if (entry.id) await documentChanges.migrateTemporary(root, entry, temporaryId(entry.path)).catch(() => migrationIssues.add(entry.path))
    const summarized = await documentChanges.summarize(root, change.snapshot.entries.filter(entry => !migrationIssues.has(entry.path)))
    const byPath = new Map(summarized.map(entry => [entry.path, entry]))
    change.snapshot.entries = change.snapshot.entries.map(entry => byPath.get(entry.path) ?? { ...entry, changes: { changed: false, source: false, translation: false, issue: 'DOCUMENT_CHANGES_UNAVAILABLE' } })
    if (settings.root !== root) return
    latestLibraryChange = change
    const allViews = [fallbackView, ...views.values()]
    const previous = new Map(allViews.map(view => [view, library.find(entry => entry.path === view.openPath)?.zhPath]))
    library = change.snapshot.entries
    libraryFolders = change.snapshot.folders
    libraryIssue = change.snapshot.issue
    ++fileActionRevision
    options.onSummaryChange()
    const moves = new Map(change.relocations.map(({ from, to }) => [from, to]))
    if (change.relocations.length) settings.scroll = relocateScroll(settings.scroll, change.relocations)
    const refresh = new Set<string>()
    for (const view of allViews) {
      const nextOpen = view.openPath ? moves.get(view.openPath) : undefined
      if (change.relocations.length) {
        view.scroll = relocateScroll(view.scroll, change.relocations)
        view.history.entries = view.history.entries.map(path => moves.get(path) ?? path)
        if (nextOpen) { view.openPath = nextOpen; ++view.documentOpenRequest }
        rememberView(view)
      }
      const target = library.find(entry => entry.path === view.openPath)?.zhPath
      if (!nextOpen && previous.get(view) !== target) ++view.documentOpenRequest
      if (notify && view.openPath && (nextOpen || previous.get(view) !== target)) {
        refresh.add(view.openPath); if (target) refresh.add(target)
      }
    }
    if (change.relocations.length) await writeSettings()
    if (notify) { send('library:changed', change); for (const view of readingViews()) if (view.window) options.onViewChange?.(view.window.id) }
    for (const path of refresh) await onFile(path)
  }

  async function changeTarget(filePath: string, documentId?: string) {
    const root = settings.root
    await assertLibraryDocument(root, library, filePath, documentId)
    if (!root) throw new Error('ERR_NOT_IN_FOLDER')
    const entry = library.find(item => item.path === filePath)!
    // Resolve the current companion even if its watcher event has not refreshed
    // the list yet (for example, an AI creating/removing a translation).
    const zhPath = await translator.getTargetPath(filePath)
    return { root, entry: { ...entry, zhPath: zhPath === filePath ? null : zhPath } }
  }

  async function listLibrary(dir: string): Promise<LibraryEntry[]> {
    const files: string[] = []
    if (options.temporaryFile) { for (const item of await fs.readdir(dir, { withFileTypes: true })) if (item.isFile() && /\.(md|markdown)$/i.test(item.name)) files.push(join(dir, item.name)) }
    else await walk(dir, files, 0)
    const set = new Set(files)
    const translationFiles = new Set<string>()
    const targets = new Map<string, string>()
    for (const file of files) {
      const source = await resolveSourcePath(file)
      if (source !== file && set.has(source)) translationFiles.add(file)
      const target = translator ? await translator.getTargetPath(file).catch(() => null) : translationPath(file)
      if (target) {
        targets.set(file, target)
        if (set.has(target) && target !== file) translationFiles.add(target)
      }
    }
    const entries = await Promise.all(
      files
        .filter((file) => !translationFiles.has(file))
        .map(async (file) => {
          const zh = targets.get(file)
          const text = await readHead(file)
          return {
            path: file,
            zhPath: zh && zh !== file && set.has(zh) ? zh : null,
            title: titleFrom(text, basename(file)),
            folder: relative(dir, dirname(file)) || '.'
          }
        })
    )
    return entries.sort((a, b) => a.folder.localeCompare(b.folder) || a.title.localeCompare(b.title))
  }

  async function walk(dir: string, files: string[], depth: number) {
    if (depth > 24 || files.length >= MAX_FILES) return
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, files, depth + 1)
      else if (/\.(md|markdown)$/i.test(entry.name)) files.push(full)
    }
  }

  async function readHead(file: string) {
    const handle = await fs.open(file, 'r').catch(() => null)
    if (!handle) return ''
    const buffer = Buffer.alloc(4096)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    await handle.close()
    return buffer.subarray(0, bytesRead).toString('utf8')
  }

  function titleFrom(text: string, fileName: string) {
    if (text.startsWith('---')) {
      const titled = /^title:\s*(.+)$/m.exec(text)
      if (titled) return titled[1].trim().replace(/^["']|["']$/g, '')
    }
    const heading = /^#\s+(.+)$/m.exec(text)
    return heading?.[1]?.trim() || fileName.replace(/\.(md|markdown)$/i, '')
  }

  const temporaryId = (path: string) => `temp:${createHash('sha256').update(path).digest('hex')}`
  async function allowTemporaryCompanion(path: string) {
    const source = options.temporaryFile!
    if (!/\.(?:md|markdown)$/i.test(path) || dirname(resolve(path)) !== dirname(source) || path === source) throw new Error('ERR_NOT_IN_FOLDER')
    const info = await fs.lstat(path).catch(() => null)
    if (!info?.isFile() || info.isSymbolicLink() || !await isPathInsideRoot(path, settings.root)) throw new Error('ERR_NOT_IN_FOLDER')
    temporaryCompanions.add(await fs.realpath(path))
  }
  async function restoreTemporaryCompanion() {
    const source = options.temporaryFile!
    const standard = translationPath(source)
    if (standard && standard !== source) temporaryCompanions.add(standard)
    const metadata = translationMetadataPath(source, 'association')
    try {
      const info = await fs.lstat(metadata)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 65536 || !await isPathInsideRoot(metadata, dirname(source))) return
      const value = JSON.parse(await fs.readFile(metadata, 'utf8'))
      const target = value.version === 2 && value.sourceFile === basename(source) && typeof value.targetRelative === 'string' && !/[\\/]/.test(value.targetRelative)
        ? join(dirname(source), value.targetRelative)
        : value.version === 1 && value.sourcePath === source && typeof value.targetPath === 'string' ? value.targetPath : null
      if (target) await allowTemporaryCompanion(target)
    } catch { /* An invalid association is ignored, without changing the file. */ }
  }
  async function temporaryLibrary(): Promise<LibraryChange> {
    const path = options.temporaryFile!
    await restoreTemporaryCompanion()
    const info = await fs.lstat(path, { bigint: true }).catch(() => null)
    if (!info?.isFile() || info.isSymbolicLink()) return { snapshot: { entries: [], folders: [], issue: 'LIBRARY_MISSING_ARTICLES' }, relocations: [] }
    const target = await translator.getTargetPath(path).catch(() => null)
    const zhPath = target && target !== path && (await fs.stat(target).catch(() => null))?.isFile() ? target : null
    return { snapshot: { entries: [{ id: temporaryId(path), path, fileIdentity: `${info.dev}:${info.ino}`, zhPath, title: titleFrom(await readHead(path), basename(path)), folder: '.', stage: 'unmarked' }], folders: [] }, relocations: [] }
  }
  async function isAllowed(filePath: string) {
    if (!await isPathInsideRoot(filePath, settings?.root ?? null)) return false
    if (!options.temporaryFile) return true
    const path = resolve(filePath), source = options.temporaryFile
    if (path === source || temporaryCompanions.has(path) || isInside(path, join(dirname(source), '.review'))) return true
    if (IMAGE_TYPES[extname(path).toLowerCase()]) return true
    // Path guards validate existing parent directories for new companions and sidecars.
    return !!(await fs.stat(path).catch(() => null))?.isDirectory()
  }

  function isInside(filePath: string, dir: string) {
    return filePath === dir || filePath.startsWith(dir.endsWith(sep) ? dir : dir + sep)
  }

  function scheduleSave() {
    settingsRevision += 1
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void writeSettings().catch(() => {
        // Keep settings in memory; quitting retries and offers an explicit choice on failure.
      })
    }, 250)
  }

  async function flushSettingsOnQuit() {
    let writtenRevision: number
    do {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
      writtenRevision = settingsRevision
      await writeSettings()
    } while (writtenRevision !== settingsRevision)
  }

  async function writeSettings() {
    settingsWriter ??= createSettingsWriter(options.settingsFile)
    return settingsWriter.write(options.globalPreferences ? { ...settings, prefs: spacePreferencePatch(settings.prefs) } : settings)
  }

  function send(channel: string, payload: unknown) {
    const path = channel === 'translation:progress' && payload && typeof payload === 'object' && 'sourcePath' in payload ? String(payload.sourcePath) : undefined
    for (const view of readingViews(path)) sendView(view, channel, payload)
  }
  function detach(id: number) {
    const view = views.get(id)
    if (!view) return
    rememberView(view)
    if (speechOwner === view) releaseSpeech()
    ++view.documentOpenRequest; ++view.fileMenuRequest; view.cancelFileMenu?.(); view.detached = true
    views.delete(id)
    if (focusedId === id) focusedId = null
    fallbackView = { ...createReaderView(undefined, settings), window: null, documentOpenRequest: 0, fileMenuRequest: 0, cancelFileMenu: null, detached: false }
    options.onSummaryChange()
  }
  function focus(id: number) {
    const view = currentView(id)
    focusedId = id; rememberView(view)
    void refreshPreview()
  }
  async function navigate(id: number, direction: 'back' | 'forward') {
    const view = currentView(id)
    if (direction !== 'back' && direction !== 'forward') throw new Error('ERR_SPACE_SETTINGS')
    return libraryManager.exclusive(async () => {
      const target = view.history.index + (direction === 'back' ? -1 : 1)
      const path = view.history.entries[target]
      if (!path) return null
      if (!live(view)) throw new Error('ERR_SPACE_NOT_READY')
      const previous = view.history.index
      const opened = await openDocument(path, view, false)
      if (live(view) && view.openPath === opened.sourcePath && view.history.index === previous) { view.history.index = target; rememberView(view) }
      return opened
    })
  }

  return {
    id: options.id,
    initialize,
    channels: () => [...handlers.keys()],
    invoke: async (channel: string, event: Electron.IpcMainInvokeEvent, args: unknown[]) => {
      if (disposed || relocating) throw new Error('LIBRARY_BUSY')
      eventView(event)
      const handler = handlers.get(channel)
      if (!handler) throw new Error('ERR_UNKNOWN_COMMAND')
      return handler(event, ...args)
    },
    attach: (next: BrowserWindow | null, seed?: ReaderViewSeed) => {
      // Compatibility for old single-window callers; new callers detach by ID.
      if (!next) { if (focusedId !== null) detach(focusedId); return }
      if (views.has(next.id)) { focus(next.id); return }
      const value = createReaderView(seed, { ...settings, openPath: settings.openPath ?? library[0]?.path ?? null })
      if (options.globalPreferences) value.prefs = { ...value.prefs, ...globalPreferencePatch(settings.prefs) }
      const view: View = { ...value, window: next, documentOpenRequest: 0, fileMenuRequest: 0, cancelFileMenu: null, detached: false }
      views.set(next.id, view); focus(next.id)
    },
    detach, focus, navigate,
    windows: () => readingViews().flatMap(view => view.window ? [view.window] : []),
    window: () => currentView().window,
    state: (id?: number) => publicState(currentView(id)),
    viewSnapshot: (id: number): ReaderViewSnapshot => snapshotReaderView(currentView(id)),
    settings: () => ({ ...settings, prefs: { ...settings.prefs }, scroll: { ...settings.scroll } }),
    flush: async () => {
      await libraryManager.exclusive(async () => undefined)
      await libraryApplyTail
      await flushSettingsOnQuit()
    },
    allowed: isAllowed,
    revisionNotes: async (path: string) => (await reviews.load(path)).notes,
    revisionTranslation: async (path: string) => await translator.getTargetPath(path),
    refresh: async () => { if (settings.root && !disposed && !relocating && !managingLibrary && !activeTranslations.size) { await watchRoot(settings.root); await refreshPreview() } },
    openDocument: (path: string, id?: number) => { const view = currentView(id); return libraryManager.exclusive(() => openDocument(path, view)) },
    busy: () => managingLibrary || activeTranslations.size > 0 || activeDocumentWrites > 0 || !!options.isTaskActive?.(),
    stopSpeech: releaseSpeech,
    applyGlobalPreferences: (prefs: GlobalPreferences) => {
      if (!settings) return
      globalPreferencesRevision++
      settings.prefs = { ...settings.prefs, ...prefs }
      for (const view of [fallbackView, ...views.values()]) { view.prefs = { ...view.prefs, ...prefs }; sendView(view, 'state:changed', { state: publicState(view), openPath: view.openPath }); if (view.window) options.onViewChange?.(view.window.id) }
    },
    setModel: (model: string) => { if (settings) { settings.prefs.model = model; for (const view of [fallbackView, ...views.values()]) if (view) view.prefs.model = model; scheduleSave() } },
    summary: () => {
      // Missing historical entries remain recoverable in the library manifest;
      // they do not invalidate comparisons for the articles still present.
      const comparisonUnavailable = availability !== 'ready' || !!libraryIssue && libraryIssue !== 'LIBRARY_MISSING_ARTICLES'
      return {
        openPath: settings?.openPath ?? null,
        lastTitle: library.find(entry => entry.path === settings?.openPath)?.title,
        previewText,
        previewImages,
        activity: activeTranslations.size ? { kind: 'translation' as const, at: translationStartedAt, path: activeTranslations.values().next().value } : externalActivity,
        changedCount: !comparisonUnavailable ? library.filter(entry => entry.changes?.changed).length : undefined,
        changeIssue: comparisonUnavailable || library.some(entry => !!entry.changes?.issue),
        availability,
        windowOpen: readingViews().length > 0
      }
    },
    relocate: async (root: string) => {
      if (managingLibrary || activeTranslations.size || options.isTaskActive?.()) throw new Error('LIBRARY_BUSY')
      relocating = true
      try {
        await libraryManager.exclusive(async () => undefined)
        await libraryApplyTail
        for (const view of [fallbackView, ...views.values()]) ++view.documentOpenRequest
        const previous = settings.root
        const next = remapSpaceSettings(settings, root)
        settingsWriter ??= createSettingsWriter(options.settingsFile)
        await settingsWriter.write(next)
        for (const view of [fallbackView, ...views.values()]) {
          const moved = remapSpaceSettings({ ...settings, openPath: view.openPath, prefs: view.prefs, scroll: view.scroll }, root)
          view.openPath = moved.openPath; view.prefs = moved.prefs; view.scroll = moved.scroll
          view.history.entries = view.history.entries.map(path => remapSpaceSettings({ ...settings, openPath: path }, root).openPath!)
          if (view.window) options.onViewChange?.(view.window.id)
        }
        settings = next
        alignmentPlans.clear()
        resetTranslator()
        try { await watchRoot(root); await refreshPreview() } catch {
          libraryIssue = 'LIBRARY_REFRESH_FAILED'
          availability = 'unreadable'
          options.onSummaryChange()
        }
        return previous
      } finally { relocating = false }
    },
    dispose: async () => {
      disposed = true
      fileUpdates.clear()
      for (const view of [fallbackView, ...views.values()]) { ++view.documentOpenRequest; view.cancelFileMenu?.() }
      if (saveTimer) clearTimeout(saveTimer)
      if (libraryTimer) clearTimeout(libraryTimer)
      for (const timer of fileTimers.values()) clearTimeout(timer)
      fileTimers.clear()
      await watcher?.close()
      await libraryManager.exclusive(async () => undefined)
      releaseSpeech()
      translator?.dispose()
      alignmentPlans.clear()
      await libraryApplyTail.catch(() => undefined)
      await flushSettingsOnQuit()
    }
  }
}

export type ReaderSession = ReturnType<typeof createReaderSession>
