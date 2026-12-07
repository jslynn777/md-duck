import { app, BrowserWindow, dialog, ipcMain, Menu, MenuItem, nativeImage, nativeTheme, protocol, safeStorage, screen, shell } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, promises as fs } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import iconPath from './icon.png?asset'
import { t } from '../shared/i18n'
import { DEFAULT_MODEL, type AppState, type Preferences } from '../shared/types'
import { spaceContextPrompt, spaceOpenUrl, type SpaceRecord, type SpaceSummary, type SpaceTarget } from '../shared/spaces'
import { globalPreferencePatch, spacePreferencePatch } from '../shared/preferences'
import { createGlobalPreferences } from './global-preferences'
import { createSpacesStore, spaceRootKey, spaceRootsOverlap } from './spaces-store'
import { createSpaceAssetRegistry } from './space-assets'
import { createSpaceLaunchData, parseSpaceLaunchData, parseSpaceOpenUrl, parseSpaceTargetArgs, resolveSpaceArticle } from './space-target'
import { createReaderSession, READER_CHANNELS, type ReaderSession, type ReaderViewSeed } from './reader-session'
import { readReaderSettings, type ReaderSettings } from './space-settings'
import { createSettingsWriter, defaultUiLanguage } from './settings-store'
import { createAIService, requestChat } from './ai-service'
import { isAIConfigured } from '../shared/ai'
import { createApiRevisionService } from './api-revision'
import { createSpaceAgentRunner } from './space-agent-runner'
import { isSpaceAgentEngine, type SpaceAgentEngine, type SpaceAgentRunner } from '../shared/space-agent'
import { createStartup } from './startup'
import { createStartupProbe } from './startup-probe'
import { windowChrome } from './window-options'
import { nextWindowGeometry, restoreWindowGeometry, type WindowBounds } from './window-layout'
import { createWindowStateStore, type SavedReaderWindow } from './window-state-store'
import { articleWindowTarget, fileWindowTarget, hasOtherReaderWindows, readerWindowTitle } from './window-routing'
import { createWindowFlushGate } from './window-flush'
import { mergeNativeReaderWindows } from './native-window-tabs'
import { createNativeTabObserver } from './native-tab-observer'
import { readNativeWindowState } from './native-window-state'
import { prepareExampleLibrary } from './example-library'
import { resolveSourcePath } from './document-translation'
import { snapshotCodexFiles } from './codex-file-snapshot'
import type { CodexTaskInput, CodexApprovalResponse } from '../shared/codex-task'

app.setName('MD Duck')
const testProfile = process.env.MD_DUCK_PROFILE_DIR
if (testProfile) {
  if (!isAbsolute(testProfile) || dirname(testProfile) === testProfile) throw new Error('MD_DUCK_PROFILE_DIR must be an absolute directory below the filesystem root')
  mkdirSync(testProfile, { recursive: true })
  app.setPath('userData', testProfile)
  app.setPath('sessionData', join(testProfile, 'session'))
}
const userData = app.getPath('userData')
// Isolated runtime checks only. Normal installations never create these traces.
function traceSpaceRuntime(event: string, detail?: unknown) {
  if (!testProfile) return
  try { appendFileSync(join(testProfile, `spaces-runtime-trace-${process.pid}.jsonl`), `${JSON.stringify({ event, detail, at: Date.now(), pid: process.pid })}\n`) } catch { /* diagnostics must not affect startup */ }
}
traceSpaceRuntime('main-loaded')
const startupProbe = createStartupProbe(testProfile, process.env.MD_DUCK_STARTUP_CHECK_REPORT, app.getVersion())
const store = createSpacesStore({ userData })
const globalPreferences = createGlobalPreferences(join(userData, 'application-preferences.json'))
const assets = createSpaceAssetRegistry()
const assetScopes = new Map<string, string>()
const sessions = new Map<string, Promise<ReaderSession>>()
const readySessions = new Map<string, ReaderSession>()
const codexRunners = new Map<string, SpaceAgentRunner>()
const startingTasks = new Set<string>()
const mutatingSpaces = new Set<string>()
const failedSessions = new Set<string>()
const bindings = new Map<number, ReaderSession>()
const windows = new Set<BrowserWindow>()
const viewFlushGate = createWindowFlushGate({ send: (windowId, requestId) => {
  const win = [...windows].find(target => target.id === windowId && !target.isDestroyed())
  if (!win) throw new Error('ERR_WINDOW_FLUSH')
  win.webContents.send('window:flush-request', requestId)
} })
const closingWindows = new Set<number>()
const preparedToClose = new Set<number>()
const windowIds = new Map<number, string>()
const nativeTabWindows = new Set<number>()
const nativeTabObserver = createNativeTabObserver({
  windows: () => [...windows], read: readNativeWindowState, apply: setNativeTabChrome,
  onError: () => traceSpaceRuntime('native-tab-state-unavailable')
})
const windowStateStore = createWindowStateStore(join(userData, 'reader-windows.json'))
let restoreWindows: SavedReaderWindow[] = []
let recentBounds: WindowBounds | undefined
let windowStateLoaded = false
let windowStateWritable = true
let windowStateTimer: NodeJS.Timeout | undefined
let restoringWindows = true
let lastFocusedWindowId: number | undefined
const registered = new Set<string>()
const homeDefaultsWriter = createSettingsWriter(join(userData, 'home-settings.json'))
let lastActiveSession: ReaderSession | undefined
let initialWindow: BrowserWindow | null = null
let ai: ReturnType<typeof createAIService> | undefined
let aiReady: Promise<void> | undefined
let aiStorageReady = true
let defaults: Preferences = { fontSize: 18, mode: 'source', sidebar: true, sidebarTab: 'files', voice: 'af_heart', speed: 1, model: DEFAULT_MODEL, ui: 'en' }
let quitting = false
let quitSaved = false
let summaryTimer: NodeJS.Timeout | undefined
let operationTail: Promise<unknown> = Promise.resolve()
let menuSignature = ''
const pendingTargets: SpaceTarget[] = []
let invalidTarget = false

protocol.registerSchemesAsPrivileged([{ scheme: 'md-duck', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

function queueOperation<T>(task: () => Promise<T>): Promise<T> {
  const next = operationTail.catch(() => undefined).then(task)
  operationTail = next
  return next
}
function currentWindow() { return BrowserWindow.getFocusedWindow() ?? [...windows].find(win => !win.isDestroyed()) ?? null }
function sessionFor(win: BrowserWindow) {
  const session = bindings.get(win.id)
  if (!session) throw new Error('ERR_SPACE_NOT_READY')
  return session
}
function recordFor(id: string) {
  const record = store.snapshot().spaces.find(space => space.id === id)
  if (!record) throw new Error('ERR_SPACE_NOT_FOUND')
  return record
}
function taskActive(id: string | null) {
  return !!id && (startingTasks.has(id) || !!codexRunners.get(id)?.busy())
}
async function codexFor(win: BrowserWindow, id: string, requestedEngine?: SpaceAgentEngine) {
  if (requestedEngine !== undefined && !isSpaceAgentEngine(requestedEngine)) throw new Error('ERR_AGENT_ENGINE')
  if (quitting) throw new Error('ERR_CODEX_CLOSED')
  if (mutatingSpaces.has(id)) throw new Error('ERR_CODEX_BUSY')
  const record = recordFor(id)
  // A late click from the old reader must never start work in a different space.
  if (sessionFor(win).id !== id) throw new Error('ERR_SPACE_NOT_READY')
  let runner = codexRunners.get(id)
  if (runner?.isDisposed() && !runner.busy()) { codexRunners.delete(id); runner = undefined }
  if (runner && spaceRootKey(runner.status().root) !== spaceRootKey(record.root)) throw new Error('ERR_CODEX_ROOT_CHANGED')
  const engine = requestedEngine ?? runner?.status().engine ?? 'codex'
  if (runner && runner.status().engine !== engine) {
    if (taskActive(id)) throw new Error('ERR_CODEX_BUSY')
    await runner.dispose()
    codexRunners.delete(id)
    runner = undefined
  }
  if (!runner) {
    const session = sessionFor(win)
    const revisionService = engine === 'codex' ? undefined : createApiRevisionService({
      root: record.root,
      request: (messages, signal) => {
        if (!ai || !isAIConfigured(ai.state())) throw new Error('NO_KEY')
        return requestChat(ai.credentials(), messages, { signal, maxTokens: 16000, timeoutMs: 180000 })
      },
      isAllowed: session.allowed,
      notesFor: session.revisionNotes,
      translationFor: session.revisionTranslation
    })
    runner = createSpaceAgentRunner({ engine, revisionService, spaceId: id, root: record.root, appVersion: app.getVersion(),
      checkAPI: async () => { if (!ai || !isAIConfigured(ai.state())) throw new Error('NO_KEY') },
      storePath: join(userData, 'codex-tasks', engine === 'codex' ? `${id}.json` : `${id}.${engine}.json`),
      snapshotFiles: () => snapshotCodexFiles(record.root),
      onDiagnostic: testProfile ? event => traceSpaceRuntime('codex-protocol', { spaceId: id, ...event }) : undefined,
      onChange: snapshot => {
        for (const target of windows) if (!target.isDestroyed()) target.webContents.send('codex:changed', snapshot)
        broadcastSpaces()
      } })
    codexRunners.set(id, runner)
  }
  await runner.initialize()
  if (quitting) throw new Error('ERR_CODEX_CLOSED')
  if (mutatingSpaces.has(id) || spaceRootKey(recordFor(id).root) !== spaceRootKey(runner.status().root)) throw new Error('ERR_CODEX_SPACE_CHANGED')
  return runner
}
async function mutateSpace<T>(id: string, action: () => Promise<T>) {
  mutatingSpaces.add(id)
  try { return await action() } finally { mutatingSpaces.delete(id) }
}
function summaries(): SpaceSummary[] {
  let records: SpaceRecord[]
  try { records = store.snapshot().spaces } catch { return [] }
  return records.map(record => {
    const task = codexRunners.get(record.id)?.status().task
    return { ...record, openPath: null, availability: failedSessions.has(record.id) ? 'unreadable' : 'ready', unavailableReason: failedSessions.has(record.id) ? 'settings' : undefined, changeIssue: failedSessions.has(record.id), windowOpen: false,
      ...readySessions.get(record.id)?.summary(),
      codexTask: task ? { phase: task.phase, activity: task.activity, updatedAt: task.updatedAt } : undefined }
  })
}
function broadcastSpaces() {
  if (summaryTimer) clearTimeout(summaryTimer)
  summaryTimer = setTimeout(() => {
    summaryTimer = undefined
    const value = summaries()
    for (const win of windows) if (!win.isDestroyed()) win.webContents.send('spaces:changed', value)
  }, 60)
}
function opened(win: BrowserWindow) {
  const state = sessionFor(win).state(win.id)
  return { state, openPath: state.openPath }
}
function notifyState(win: BrowserWindow) { if (!win.isDestroyed()) win.webContents.send('state:changed', opened(win)) }
function setWindowTitle(win: BrowserWindow, session: ReaderSession) {
  if (win.isDestroyed()) return
  const state = session.state(win.id)
  const article = state.openPath ? state.library.find(entry => entry.path === state.openPath)?.title ?? basename(state.openPath) : undefined
  const name = session.id ? store.snapshot().spaces.find(space => space.id === session.id)?.name : undefined
  const title = readerWindowTitle(article, name)
  if (win.getTitle() !== title) win.setTitle(title)
  if (process.platform === 'darwin') win.setRepresentedFilename(state.openPath ?? '')
  traceSpaceRuntime('window-title', { windowId: win.id, title: win.getTitle(), bounds: win.getBounds(), openPath: state.openPath, spaceId: session.id })
}
function attach(win: BrowserWindow, session: ReaderSession, seed?: ReaderViewSeed) {
  bindings.get(win.id)?.detach(win.id)
  bindings.set(win.id, session)
  session.attach(win, seed)
  lastActiveSession = session
  setWindowTitle(win, session)
  buildMenu()
  broadcastSpaces()
  scheduleWindowState()
}

function savedWindows(): SavedReaderWindow[] {
  return [...windows].filter(win => !win.isDestroyed() && bindings.has(win.id))
    .sort((a, b) => Number(b.id === lastFocusedWindowId) - Number(a.id === lastFocusedWindowId)).map(win => {
    const session = sessionFor(win), view = session.viewSnapshot(win.id), state = session.state(win.id)
    const scroll = Object.fromEntries(Object.entries(view.scroll).slice(-1000))
    // Keep the current passage even if an old, long-lived library has many historical positions.
    if (view.openPath && view.scroll[view.openPath]) scroll[view.openPath] = view.scroll[view.openPath]
    if (Object.keys(scroll).length > 1000) delete scroll[Object.keys(scroll).find(path => path !== view.openPath)!]
    return { id: windowIds.get(win.id)!, kind: session.id ? 'space' as const : state.temporaryFile ? 'temporary' as const : 'home' as const,
      ...(session.id ? { spaceId: session.id } : {}), ...(state.temporaryFile ? { temporaryFile: state.temporaryFile } : {}),
      openPath: view.openPath, prefs: spacePreferencePatch(view.prefs), scroll, history: view.history, bounds: win.getNormalBounds() }
  })
}
async function persistWindowState() {
  if (!windowStateLoaded || !windowStateWritable || restoringWindows) return
  if (windowStateTimer) { clearTimeout(windowStateTimer); windowStateTimer = undefined }
  await windowStateStore.save({ version: 1, windows: savedWindows(), ...(recentBounds ? { recentBounds } : {}) })
}
function scheduleWindowState() {
  if (!windowStateLoaded || !windowStateWritable || restoringWindows || quitting) return
  if (windowStateTimer) clearTimeout(windowStateTimer)
  windowStateTimer = setTimeout(() => {
    windowStateTimer = undefined
    void persistWindowState().catch(() => traceSpaceRuntime('window-state-save-failed'))
  }, 200)
}
function viewChanged(windowId: number) {
  const win = [...windows].find(value => value.id === windowId)
  if (!win || win.isDestroyed()) return
  const session = bindings.get(windowId)
  if (session) setWindowTitle(win, session)
  buildMenu()
  scheduleWindowState()
}
function flushWindowView(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed() || !bindings.has(win.id) || startup.phase() !== 'ready') return Promise.resolve()
  return viewFlushGate.request(win.id)
}
function showWindow(win: BrowserWindow) {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
function setNativeTabChrome(win: BrowserWindow, visible: boolean) {
  if (process.platform !== 'darwin' || win.isDestroyed()) return
  if (visible) nativeTabWindows.add(win.id)
  else nativeTabWindows.delete(win.id)
  win.webContents.send('window:native-tabs', visible)
  traceSpaceRuntime('native-tab-visibility', { windowId: win.id, visible })
}
function decodeKey(stored: string | null) {
  if (!stored) return null
  if (stored.startsWith('raw:')) return stored.slice(4)
  if (stored.startsWith('enc:') && safeStorage.isEncryptionAvailable()) {
    try { return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64')) } catch { return null }
  }
  return null
}
async function ensureAI(settings: ReaderSettings) {
  if (!aiReady) {
    ai = createAIService({
      storePath: join(userData, 'ai-settings.json'),
      encrypt: key => {
        if (!safeStorage.isEncryptionAvailable()) throw new Error('ERR_STORAGE')
        return `enc:${safeStorage.encryptString(key).toString('base64')}`
      },
      decrypt: decodeKey,
      legacy: { key: decodeKey(settings.openRouterKey), model: settings.prefs.model },
      openExternal: url => shell.openExternal(url),
      onChange: next => {
        for (const session of readySessions.values()) session.setModel(next.profiles[next.provider].model)
        for (const win of windows) if (!win.isDestroyed()) win.webContents.send('ai:changed', next)
      }
    })
    aiReady = ai.init().catch(() => { aiStorageReady = false })
  }
  await aiReady
  return aiStorageReady
}
async function getSession(id: string | null, inherited = defaults, homeWindow?: number | string, temporaryFile?: string): Promise<ReaderSession> {
  const temporaryKey = temporaryFile ? createHash('sha256').update(spaceRootKey(temporaryFile)).digest('hex') : undefined
  const key = id ?? (temporaryKey ? `__temporary__${temporaryKey}` : `__home__${homeWindow ?? ''}`)
  let pending = sessions.get(key)
  if (!pending) {
    const record = id ? recordFor(id) : null
    const assetScope = assets.register(path => session.allowed(path))
    const session = createReaderSession({
      id, root: record?.root ?? (temporaryFile ? dirname(temporaryFile) : null), temporaryFile,
      assetScope,
      settingsFile: id ? store.settingsPath(id) : temporaryKey ? join(userData, 'temporary-readers', `${temporaryKey}.json`) : join(userData, homeWindow ? `home-settings-${homeWindow}.json` : 'home-settings.json'),
      defaultPrefs: inherited,
      globalPreferences: { load: globalPreferences.load, update: async patch => {
        const next = await globalPreferences.update(patch)
        if (Object.keys(globalPreferencePatch(patch)).length) {
          for (const current of readySessions.values()) current.applyGlobalPreferences(next)
          buildMenu()
        }
        return next
      } },
      ai: () => ai,
      ensureAI,
      spaces: summaries,
      onSummaryChange: broadcastSpaces,
      onPreferencesChange: buildMenu,
      onViewChange: viewChanged,
      onOpenWindow: (path, windowId) => queueOperation(async () => {
        const owner = [...windows].find(win => win.id === windowId && !win.isDestroyed())
        if (!owner || bindings.get(windowId) !== session) throw new Error('ERR_SPACE_NOT_READY')
        await openArticleWindow(owner, path)
      }),
      onSettingsError: () => {
        void dialog.showMessageBox({ type: 'warning',
          message: inherited.ui === 'zh' ? '空间设置暂时无法保存' : 'Space settings could not be saved',
          detail: inherited.ui === 'zh'
            ? `「${record?.name ?? 'MD Duck'}」仍可继续阅读，原有配置已保留。请检查可用磁盘空间及应用数据目录权限，再重试保存。`
            : `You can keep reading in “${record?.name ?? 'MD Duck'}”. Your original configuration is preserved. Check free disk space and access to the application data folder before retrying.` })
      },
      beforeSpeech: () => { for (const other of readySessions.values()) if (other !== session) other.stopSpeech() },
      isTaskActive: () => taskActive(id)
    })
    assetScopes.set(key, assetScope)
    for (const channel of session.channels()) registerSessionChannel(channel)
    pending = session.initialize().then(() => {
      readySessions.set(key, session)
      failedSessions.delete(key)
      broadcastSpaces()
      return session
    }).catch(error => { assets.remove(assetScope); assetScopes.delete(key); sessions.delete(key); failedSessions.add(key); broadcastSpaces(); throw error })
    sessions.set(key, pending)
  }
  return pending
}

async function switchSpace(win: BrowserWindow, id: string, newWindow = false) {
  recordFor(id)
  const previous = bindings.get(win.id)
  await previous?.flush()
  const session = await getSession(id, previous?.state(win.id).prefs)
  const existing = session.window()
  await store.activate(id)
  if (newWindow) {
    const created = await createWindow(session)
    showWindow(created)
  } else if (previous === session) {
    session.focus(win.id)
    showWindow(win)
  } else if (existing && !existing.isDestroyed()) {
    showWindow(existing)
    broadcastSpaces()
    return opened(win)
  } else {
    attach(win, session)
  }
  return opened(win)
}
async function openFolder(win: BrowserWindow, root: string, file?: string) {
  const canonical = await fs.realpath(root)
  const containing = store.snapshot().spaces.find(space => spaceRootsOverlap(space.root, canonical) && spaceRootKey(space.root) !== spaceRootKey(canonical) && !relative(space.root, canonical).startsWith('..') && !isAbsolute(relative(space.root, canonical)))
  const temporarySessions = [...readySessions.values()].filter(session => {
    const path = session.state().temporaryFile
    if (!path) return false
    return fileWindowTarget(path, [{ id: 'candidate', name: '', root: containing?.root ?? canonical, createdAt: '', lastOpenedAt: '' }]).kind === 'space'
  })
  if (temporarySessions.some(session => session.busy())) throw new Error('LIBRARY_BUSY')
  // Another temporary view may contain an unsaved paragraph editor. Never rebind it
  // behind the renderer's back, or leave two services owning the same article.
  if (temporarySessions.some(session => hasOtherReaderWindows(session.windows().map(target => target.id), win.id))) throw new Error('ERR_SPACE_WINDOW_OPEN')
  const record = containing ?? await store.add(canonical)
  const session = await getSession(record.id)
  // Promotion adopts every temporary view under this folder into the single shared service.
  // No article, review file, or draft is moved or replaced.
  for (const temporary of temporarySessions) {
    await temporary.flush()
    for (const target of temporary.windows()) {
      const view = temporary.viewSnapshot(target.id)
      attach(target, session, view)
      notifyState(target)
    }
    await temporary.dispose()
    for (const [key, current] of readySessions) if (current === temporary) {
      const scope = assetScopes.get(key)
      if (scope) assets.remove(scope)
      assetScopes.delete(key); readySessions.delete(key); sessions.delete(key)
    }
  }
  if (file) {
    const source = await resolveSourcePath(await fs.realpath(file))
    await showArticleTarget(session, source, win)
  } else await switchSpace(win, record.id)
  return opened(win)
}
async function pickRoot(win: BrowserWindow) {
  const picked = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
  if (picked.canceled || !picked.filePaths[0]) return opened(win)
  return openFolder(win, picked.filePaths[0])
}
async function pickFile(win: BrowserWindow) {
  const picked = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }] })
  if (picked.canceled || !picked.filePaths[0]) return opened(win)
  return openFile(win, picked.filePaths[0])
}

async function canonicalMarkdown(path: unknown) {
  if (typeof path !== 'string' || !isAbsolute(path) || /[\x00-\x1f\x7f]/.test(path)) throw new Error('ERR_NOT_FOUND')
  const canonical = await fs.realpath(path)
  if (!/\.(md|markdown)$/i.test(canonical) || !(await fs.stat(canonical)).isFile()) throw new Error('ERR_ONLY_MD')
  return resolveSourcePath(canonical)
}
async function openFile(win: BrowserWindow, path: string) {
  const source = await canonicalMarkdown(path)
  const target = fileWindowTarget(source, store.snapshot().spaces)
  const session = target.kind === 'temporary'
    ? await getSession(null, sessionFor(win).state(win.id).prefs, undefined, source)
    : await getSession(target.spaceId)
  await showArticleTarget(session, source, win)
  return opened(win)
}

async function showArticleTarget(session: ReaderSession, source: string, origin?: BrowserWindow): Promise<BrowserWindow> {
  source = await canonicalMarkdown(source)
  if (!await session.allowed(source)) throw new Error('ERR_NOT_IN_FOLDER')
  if (session.id) await store.activate(session.id)
  const liveWindows = session.windows()
  const route = articleWindowTarget(source, liveWindows.map(win => ({ id: win.id, openPath: session.state(win.id).openPath })), origin?.id)
  if (route.action !== 'create') {
    const target = liveWindows.find(win => win.id === route.windowId)!
    // Only the requesting reader has passed its own unsaved-edit guard. A
    // same-article reader needs focus only, preserving its editor and position.
    if (route.action === 'replace') await session.openDocument(source, target.id)
    if (!target.isDestroyed()) showWindow(target)
    return target
  }
  const inherited = origin && !origin.isDestroyed() ? bindings.get(origin.id)?.state(origin.id).prefs : undefined
  const created = await createWindow(session, { openPath: source, prefs: { ...inherited, sidebar: false } })
  showWindow(created)
  return created
}
async function openArticleWindow(win: BrowserWindow, requested: string) {
  const session = sessionFor(win)
  const state = session.state(win.id)
  if (typeof requested !== 'string' || !state.library.some(entry => entry.path === requested) || !await session.allowed(requested)) throw new Error('ERR_NOT_IN_FOLDER')
  const source = await canonicalMarkdown(requested)
  if (!await session.allowed(source)) throw new Error('ERR_NOT_IN_FOLDER')
  const created = await createWindow(session, { openPath: source, prefs: { ...state.prefs, sidebar: false }, scroll: state.scroll })
  showWindow(created)
}
async function newReaderWindow(origin?: BrowserWindow) {
  const session = await getSession(null, origin ? sessionFor(origin).state(origin.id).prefs : defaults, randomUUID())
  const created = await createWindow(session, { openPath: null })
  showWindow(created)
  return created
}

function guarded(channel: string, handler: (win: BrowserWindow, event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown) {
  if (registered.has(channel)) return
  registered.add(channel)
  ipcMain.handle(channel, async (event, ...args) => {
    await startup.ready()
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || !windows.has(win) || event.senderFrame !== win.webContents.mainFrame) throw new Error('ERR_NOT_IN_FOLDER')
    const result = await handler(win, event, ...args)
    if (channel === 'state:get') startupProbe.mark('state-served')
    if (channel === 'doc:open') startupProbe.mark('document-restored')
    return result
  })
}
function registerSessionChannel(channel: string) {
  guarded(channel, (win, event, ...args) => sessionFor(win).invoke(channel, event, args))
}
for (const channel of READER_CHANNELS) registerSessionChannel(channel)
guarded('state:get', win => sessionFor(win).state(win.id))
guarded('window:native-tabs', win => { nativeTabObserver.refresh(); return process.platform === 'darwin' && nativeTabWindows.has(win.id) })
guarded('window:flush-ready', (win, _event, id: string, success: boolean) => {
  viewFlushGate.acknowledge(win.id, id, success)
})
guarded('window:new', win => queueOperation(async () => { await newReaderWindow(win) }))
guarded('window:article', (win, _event, path: string) => queueOperation(() => openArticleWindow(win, path)))
guarded('history:navigate', (win, _event, direction: 'back' | 'forward') => queueOperation(async () => {
  if (direction !== 'back' && direction !== 'forward') throw new Error('ERR_UNKNOWN_COMMAND')
  const changed = await sessionFor(win).navigate(win.id, direction)
  return changed ? opened(win) : null
}))
guarded('temporary:add-space', win => queueOperation(async () => {
  const file = sessionFor(win).state(win.id).temporaryFile
  return file ? openFolder(win, dirname(file), file) : null
}))
guarded('spaces:list', async () => {
  await Promise.all(store.snapshot().spaces.map(async record => {
    try {
      const session = await getSession(record.id)
      if (session.summary().availability !== 'ready') await session.refresh()
    } catch { /* Keep a failed space visible so the saved shortcut is recoverable. */ }
  }))
  return summaries()
})
guarded('spaces:switch', (win, _event, id: string) => queueOperation(() => switchSpace(win, id)))
guarded('spaces:window', (win, _event, id: string) => queueOperation(async () => { await switchSpace(win, id, true) }))
guarded('spaces:add', win => queueOperation(() => pickRoot(win)))
guarded('root:pick', win => queueOperation(() => pickRoot(win)))
guarded('file:pick', win => queueOperation(() => pickFile(win)))
guarded('path:open', (win, _event, path: string) => queueOperation(async () => {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('ERR_NOT_FOUND')
  const stat = await fs.stat(path).catch(() => null)
  if (!stat) throw new Error('ERR_NOT_FOUND')
  if (stat.isDirectory()) return openFolder(win, path)
  if (!/\.(md|markdown)$/i.test(path)) throw new Error('ERR_ONLY_MD')
  return openFile(win, path)
}))
guarded('root:example', win => queueOperation(async () => {
  const source = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'examples')
  const root = await prepareExampleLibrary(source, join(userData, 'examples'))
  return openFolder(win, root)
}))
guarded('spaces:rename', (_win, _event, id: string, name: string) => queueOperation(async () => {
  await store.rename(id, name)
  const session = readySessions.get(id)
  for (const target of session?.windows() ?? []) setWindowTitle(target, session!)
  broadcastSpaces()
  return summaries()
}))
guarded('spaces:remove', (win, _event, id: string) => queueOperation(() => mutateSpace(id, async () => {
  recordFor(id)
  if (taskActive(id)) throw new Error('ERR_CODEX_BUSY')
  const session = await getSession(id)
  if (session.busy()) throw new Error('LIBRARY_BUSY')
  if (hasOtherReaderWindows(session.windows().map(window => window.id), win.id)) throw new Error('ERR_SPACE_WINDOW_OPEN')
  const owner = session.windows().find(window => window.id === win.id)
  await session.flush()
  // Retain every setting and review file. Only remove the shortcut from the registry.
  const home = owner ? await getSession(null, session.state(owner.id).prefs, owner.id) : null
  await codexRunners.get(id)?.dispose()
  codexRunners.delete(id)
  await store.remove(id)
  if (owner && home) { attach(owner, home); notifyState(owner) }
  try { await session.dispose() } catch {
    // The pre-removal flush already succeeded. Cleanup cannot reverse the
    // durable shortcut removal or leave a disposed session available to reopen.
  } finally {
    const scope = assetScopes.get(id)
    if (scope) assets.remove(scope)
    assetScopes.delete(id)
    readySessions.delete(id)
    sessions.delete(id)
    broadcastSpaces()
  }
  return opened(win)
})))
guarded('spaces:relocate', (win, _event, id: string) => queueOperation(() => mutateSpace(id, async () => {
  const old = recordFor(id)
  if (taskActive(id)) throw new Error('ERR_CODEX_BUSY')
  const session = await getSession(id)
  if (session.busy()) throw new Error('LIBRARY_BUSY')
  if (hasOtherReaderWindows(session.windows().map(window => window.id), win.id)) throw new Error('ERR_SPACE_WINDOW_OPEN')
  const picked = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: dirname(old.root) })
  if (picked.canceled || !picked.filePaths[0]) return opened(win)
  if (taskActive(id)) throw new Error('ERR_CODEX_BUSY')
  await session.flush()
  const target = await fs.realpath(picked.filePaths[0])
  if (!(await fs.stat(target)).isDirectory()) throw new Error('ERR_SPACE_FOLDER')
  if (store.snapshot().spaces.some(space => space.id !== id && spaceRootsOverlap(space.root, target))) throw new Error('ERR_SPACE_ROOT_OVERLAP')
  await codexRunners.get(id)?.dispose()
  codexRunners.delete(id)
  await session.relocate(target)
  try { await store.relocate(id, target) } catch (error) {
    // A registry write failure must not leave this live reader pointing somewhere
    // different from its durable shortcut. No article files are moved here.
    try { await session.relocate(old.root) } finally {
      for (const target of session.windows()) notifyState(target)
      broadcastSpaces()
    }
    throw error
  }
  broadcastSpaces()
  return opened(win)
})))
guarded('spaces:context', async (win, _event, id: string, path?: string) => {
  const record = recordFor(id)
  const session = await getSession(id)
  let relativePath: string | undefined
  const chosen = path ?? session.state(bindings.get(win.id) === session ? win.id : undefined).openPath
  if (chosen) {
    try {
      const actual = await fs.realpath(chosen)
      if (!await session.allowed(actual)) throw new Error('ERR_NOT_IN_FOLDER')
      const candidate = relative(record.root, actual).split('\\').join('/')
      await resolveSpaceArticle(record.root, candidate)
      relativePath = candidate
    } catch (error) { if (path !== undefined) throw error }
  }
  return { text: spaceContextPrompt({ space: record, relativePath }, sessionFor(win).state(win.id).prefs.ui), url: spaceOpenUrl({ spaceId: id, relativePath }) }
})

guarded('codex:status', (win, _event, id: string, engine?: SpaceAgentEngine) => queueOperation(async () => (await codexFor(win, id, engine)).status()))
guarded('codex:check', async (win, _event, id: string, engine?: SpaceAgentEngine) => { const runner = await queueOperation(() => codexFor(win, id, engine)); return runner.check() })
for (const operation of ['start', 'resume'] as const) {
  guarded(`codex:${operation}`, async (win, _event, id: string, input: CodexTaskInput) => {
    // Serialize target validation with folder relocation, but keep stop responsive
    // while the app-server handshake or the model's first turn is pending.
    const runner = await queueOperation(async () => {
      if (quitting || taskActive(id)) throw new Error('ERR_CODEX_BUSY')
      const runner = await codexFor(win, id, input?.engine)
      if (sessionFor(win).busy()) throw new Error('LIBRARY_BUSY')
      startingTasks.add(id)
      return runner
    })
    try { return await runner[operation](input) } finally { startingTasks.delete(id) }
  })
}
guarded('codex:stop', async (win, _event, id: string) => (await codexFor(win, id)).stop())
guarded('codex:takeover', async (win, _event, id: string) => (await codexFor(win, id)).takeover())
guarded('codex:respond', async (win, _event, id: string, response: CodexApprovalResponse) => (await codexFor(win, id)).respond(response))

ipcMain.handle('startup:restart', event => {
  if (!BrowserWindow.fromWebContents(event.sender) || startup.phase() !== 'failed') return
  app.relaunch(); app.quit()
})

function registerImageProtocol() {
  protocol.handle('md-duck', async request => {
    const asset = await assets.resolve(request.url)
    if (!asset) return new Response('forbidden', { status: 403 })
    const data = await fs.readFile(asset.path).catch(() => null)
    return data ? new Response(data, { headers: { 'Content-Type': asset.type, 'Cache-Control': 'no-store' } }) : new Response('missing', { status: 404 })
  })
}
async function createWindow(session?: ReaderSession, seed?: ReaderViewSeed, restored?: SavedReaderWindow): Promise<BrowserWindow> {
  if (windows.size >= 32) throw new Error('ERR_WINDOW_LIMIT')
  const current = currentWindow()?.getNormalBounds()
  const display = restored?.bounds ?? current ?? recentBounds
  const workArea = display ? screen.getDisplayMatching(display).workArea : screen.getPrimaryDisplay().workArea
  const geometry = restored ? restoreWindowGeometry(restored.bounds, workArea) : nextWindowGeometry({ current, recent: recentBounds, workArea })
  const win = new BrowserWindow({ ...geometry, title: 'MD Duck', icon: iconPath,
    ...windowChrome(process.platform), backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1a18' : '#fbfaf7', show: true,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } })
  windows.add(win)
  nativeTabObserver.start()
  nativeTabObserver.refresh()
  traceSpaceRuntime('window-created', { windowId: win.id, bounds: win.getBounds(), tabbingIdentifier: windowChrome(process.platform).tabbingIdentifier, runtimeTabbingIdentifier: win.tabbingIdentifier })
  windowIds.set(win.id, restored?.id ?? randomUUID())
  if (session) attach(win, session, seed)
  if (win.isVisible()) startupProbe.mark('window-visible')
  win.once('show', () => startupProbe.mark('window-visible'))
  win.on('focus', () => {
    nativeTabObserver.refresh()
    lastFocusedWindowId = win.id
    recentBounds = win.getNormalBounds()
    buildMenu()
    const current = bindings.get(win.id)
    if (!current) return
    lastActiveSession = current
    current.focus(win.id)
    scheduleWindowState()
    if (current.id) void store.activate(current.id).then(broadcastSpaces).catch(() => undefined)
  })
  const geometryChanged = () => { if (!win.isDestroyed()) { recentBounds = win.getNormalBounds(); scheduleWindowState(); nativeTabObserver.refresh() } }
  win.on('move', geometryChanged)
  win.on('resize', geometryChanged)
  win.on('close', event => {
    geometryChanged()
    if (quitSaved || preparedToClose.has(win.id) || !bindings.has(win.id)) return
    event.preventDefault()
    if (closingWindows.has(win.id)) return
    closingWindows.add(win.id)
    void flushWindowView(win).then(async () => {
      if (win.isDestroyed()) return
      await sessionFor(win).flush()
      preparedToClose.add(win.id)
      win.close()
    }).catch(async () => {
      if (win.isDestroyed()) return
      const zh = sessionFor(win).state(win.id).prefs.ui === 'zh'
      await dialog.showMessageBox(win, { type: 'warning', message: zh ? '这个窗口的阅读状态或草稿还未保存' : 'This window’s reading state or drafts have not been saved',
        detail: zh ? '窗口保持打开，请稍后重试关闭。' : 'The window remains open. Please try closing it again.' })
    }).finally(() => closingWindows.delete(win.id))
  })
  win.on('closed', () => {
    const session = bindings.get(win.id)
    session?.detach(win.id)
    void session?.flush().catch(() => undefined)
    bindings.delete(win.id)
    windows.delete(win)
    nativeTabObserver.refresh()
    if (!windows.size) nativeTabObserver.stop()
    windowIds.delete(win.id)
    nativeTabWindows.delete(win.id)
    preparedToClose.delete(win.id)
    viewFlushGate.closed(win.id)
    if (initialWindow === win) initialWindow = null
    broadcastSpaces()
    scheduleWindowState()
  })
  win.on('new-window-for-tab', () => {
    void queueOperation(async () => {
      const next = await newReaderWindow(win)
      if (!win.isDestroyed()) {
        win.addTabbedWindow(next)
        nativeTabObserver.refresh()
      }
    }).catch(() => undefined)
  })
  win.webContents.on('page-title-updated', event => { event.preventDefault() })
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) void shell.openExternal(url); return { action: 'deny' } })
  win.webContents.on('will-prevent-unload', event => {
    const zh = bindings.get(win.id)?.state(win.id).prefs.ui === 'zh'
    const response = dialog.showMessageBoxSync(win, { type: 'warning', message: zh ? '这个窗口还有未保存的修改' : 'This window has unsaved edits',
      detail: zh ? '返回后可以保存批注或结束段落微调。直接关闭会丢弃只保存在内存中的修改。' : 'Return to save notes or finish the paragraph edit. Closing now discards changes stored only in memory.',
      buttons: zh ? ['返回保存', '放弃草稿并关闭'] : ['Return to save', 'Discard drafts and close'], defaultId: 0, cancelId: 0 })
    if (response === 1) event.preventDefault()
    else { preparedToClose.delete(win.id); quitSaved = false; quitting = false; scheduleWindowState() }
  })
  win.webContents.on('will-navigate', (event, url) => {
    const dev = process.env.ELECTRON_RENDERER_URL
    if (dev && url.startsWith(dev)) return
    event.preventDefault()
  })
  try {
    if (process.env.ELECTRON_RENDERER_URL) await win.loadURL(process.env.ELECTRON_RENDERER_URL)
    else await win.loadFile(join(__dirname, '../renderer/index.html'))
    startupProbe.mark('renderer-loaded')
    const currentSession = bindings.get(win.id)
    if (currentSession) setWindowTitle(win, currentSession)
  } catch {
    if (!win.isDestroyed()) {
      await dialog.showMessageBox(win, { type: 'error', message: 'MD Duck could not load the reader. Please restart the app.' })
      throw new Error('ERR_STARTUP')
    }
  }
  return win
}
function buildMenu() {
  const current = currentWindow(), state = current ? bindings.get(current.id)?.state(current.id) : undefined
  const lang = state?.prefs.ui ?? defaults.ui
  const signature = JSON.stringify([current?.id, lang, !!state?.history?.canGoBack, !!state?.history?.canGoForward])
  if (signature === menuSignature) return
  menuSignature = signature
  const menu = Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { label: t(lang, 'menuFile'), submenu: [
      { label: lang === 'zh' ? '新建窗口' : 'New Window', accelerator: 'CmdOrCtrl+N', click: () => {
        void startup.ready().then(() => queueOperation(() => newReaderWindow(currentWindow() ?? undefined))).catch(() => undefined)
      } },
      { label: t(lang, 'menuOpenFolder'), accelerator: 'CmdOrCtrl+O', click: () => currentWindow()?.webContents.send('window:open-request', 'folder') },
      { label: t(lang, 'menuOpenFile'), accelerator: 'CmdOrCtrl+Shift+O', click: () => currentWindow()?.webContents.send('window:open-request', 'file') },
      { type: 'separator' }, { role: 'close' }, ...(process.platform !== 'darwin' ? [{ role: 'quit' as const }] : [])
    ] }, { role: 'editMenu' },
    { label: t(lang, 'menuView'), submenu: [
      { label: lang === 'zh' ? '后退' : 'Back', accelerator: 'CmdOrCtrl+[', enabled: !!state?.history?.canGoBack, click: () => currentWindow()?.webContents.send('history:request', 'back') },
      { label: lang === 'zh' ? '前进' : 'Forward', accelerator: 'CmdOrCtrl+]', enabled: !!state?.history?.canGoForward, click: () => currentWindow()?.webContents.send('history:request', 'forward') },
      { type: 'separator' },
      { label: lang === 'zh' ? '所有空间' : 'All spaces', accelerator: 'CmdOrCtrl+Shift+S', click: () => currentWindow()?.webContents.send('spaces:overview') },
      ...(!app.isPackaged ? [{ role: 'reload' as const }, { role: 'toggleDevTools' as const }, { type: 'separator' as const }] : []), { role: 'togglefullscreen' }
    ] }, { role: 'windowMenu' }
  ])
  if (process.platform === 'darwin') {
    // Electron's default windowMenu does not expose native tab actions on every macOS version.
    // Keep that full system menu and add native roles, never a renderer tab bar.
    const windowMenu = menu.items.find(item => item.role?.toLowerCase() === 'windowmenu')?.submenu ?? menu.items.at(-1)?.submenu
    const roles = new Set(windowMenu?.items.map(item => item.role?.toLowerCase()))
    const actions: Electron.MenuItemConstructorOptions[] = [
      { role: 'selectPreviousTab', label: lang === 'zh' ? '选择上一个系统标签页' : 'Select Previous Native Tab' },
      { role: 'selectNextTab', label: lang === 'zh' ? '选择下一个系统标签页' : 'Select Next Native Tab' },
      { role: 'showAllTabs', label: lang === 'zh' ? '显示所有系统标签页' : 'Show All Native Tabs' },
      // hiddenInset disables AppKit's automatic tabbing. Explicit native grouping
      // still works and retains the existing WebContents, drafts and 52px toolbar.
      { id: 'md-duck-merge-windows', label: lang === 'zh' ? '合并所有窗口' : 'Merge All Windows', click: () => {
        const origin = currentWindow()
        if (!origin) return
        // Do not form a native group unless its actual chrome can be observed.
        try { if (!readNativeWindowState(origin)) throw new Error('native window unavailable') } catch {
          void dialog.showMessageBox(origin, { type: 'warning', message: lang === 'zh' ? '暂时无法合并窗口，请重新启动后再试。' : 'Windows could not be merged. Restart the app and try again.' })
          return
        }
        const result = mergeNativeReaderWindows(origin, [...windows])
        nativeTabObserver.refresh()
        traceSpaceRuntime('native-windows-merged', result)
        if (result.blocked || result.failedIds.length || result.skipped.some(item => item.reason === 'full-screen')) void dialog.showMessageBox(origin, {
          type: 'info', message: lang === 'zh' ? '部分窗口暂时无法合并' : 'Some windows could not be merged',
          detail: lang === 'zh' ? '请先退出全屏后重试。未合并的窗口仍保持原来的文章和阅读位置。' : 'Exit full screen and try again. Unmerged windows retain their articles and reading positions.'
        })
      } },
      { id: 'md-duck-unmerge-window', label: lang === 'zh' ? '将系统标签页移到新窗口' : 'Move Native Tab to New Window', click: () => {
        const origin = currentWindow()
        if (!origin || !nativeTabWindows.has(origin.id)) return
        origin.moveTabToNewWindow()
        nativeTabObserver.refresh()
      } }
    ]
    const missing = actions.filter(action => !action.role || !roles.has(action.role.toLowerCase()))
    if (missing.length && windowMenu) {
      windowMenu.append(new MenuItem({ type: 'separator' }))
      for (const action of missing) windowMenu.append(new MenuItem(action))
    }
  }
  Menu.setApplicationMenu(menu)
}
async function initialize() {
  defaults.ui = defaultUiLanguage(app.getPreferredSystemLanguages())
  const registry = await store.load()
  if (!registry.activeSpaceId) {
    const homeFile = join(userData, 'home-settings.json')
    const defaultFile = await fs.stat(homeFile).catch(() => null) ? homeFile : join(userData, 'settings.json')
    const legacy = await readReaderSettings(defaultFile, null, defaults)
    defaults = legacy.prefs
    await ensureAI(legacy)
  }
  const restored: Array<{ saved: SavedReaderWindow; session: ReaderSession }> = []
  for (const saved of restoreWindows) {
    try {
      let session: ReaderSession
      if (saved.kind === 'space') session = await getSession(saved.spaceId!)
      else if (saved.kind === 'temporary') {
        const source = await canonicalMarkdown(saved.temporaryFile)
        const target = fileWindowTarget(source, registry.spaces)
        // A folder might have been registered after this layout was saved.
        session = target.kind === 'space' ? await getSession(target.spaceId) : await getSession(null, defaults, undefined, source)
      } else session = await getSession(null, defaults, saved.id)
      restored.push({ saved, session })
    } catch { traceSpaceRuntime('window-restore-skipped', { kind: saved.kind, spaceId: saved.spaceId }) }
  }
  let session: ReaderSession
  try { session = restored[0]?.session ?? await getSession(registry.activeSpaceId) } catch (error) {
    if (!registry.activeSpaceId) throw error
    // A damaged space must not block the other local folders. Its original
    // configuration stays untouched and its card remains available to retry.
    session = await getSession(null)
  }
  defaults = session.state().prefs
  if (initialWindow && !initialWindow.isDestroyed()) {
    const saved = restored[0]?.saved
    if (saved) {
      windowIds.set(initialWindow.id, saved.id)
      initialWindow.setBounds(restoreWindowGeometry(saved.bounds, screen.getDisplayMatching(saved.bounds).workArea))
    }
    attach(initialWindow, session, saved)
  }
  for (const item of restored.slice(1)) await createWindow(item.session, item.saved, item.saved)
  restoringWindows = false
  if (initialWindow && !initialWindow.isDestroyed()) {
    showWindow(initialWindow)
    session.focus(initialWindow.id)
    lastFocusedWindowId = initialWindow.id
  }
  scheduleWindowState()
  if (process.platform === 'darwin') app.dock?.setIcon(nativeImage.createFromPath(iconPath).resize({ width: 256, height: 256 }))
  if (app.isPackaged && !testProfile) app.setAsDefaultProtocolClient('mdduck')
  buildMenu()
  startupProbe.mark('initialized')
  if (!aiStorageReady && initialWindow && !initialWindow.isDestroyed()) {
    void dialog.showMessageBox(initialWindow, { type: 'error',
      message: defaults.ui === 'zh' ? 'AI 设置暂时无法读取或安全保存' : 'AI settings could not be loaded or saved securely',
      detail: defaults.ui === 'zh' ? '原有配置已保留，文章阅读不受影响。请检查系统凭据存储和应用数据目录权限。' : 'Your existing configuration is preserved and reading remains available. Check system credential storage and access to the application data folder.' })
  }
  if (!windowStateWritable && initialWindow && !initialWindow.isDestroyed()) {
    void dialog.showMessageBox(initialWindow, { type: 'warning',
      message: defaults.ui === 'zh' ? '上次的窗口布局暂时无法读取' : 'The saved window layout could not be read',
      detail: defaults.ui === 'zh' ? '文章、批注与空间设置仍可正常使用。原窗口记录已保留，未覆盖。' : 'Your articles, notes and space settings are still available. The original window record has been preserved without overwriting it.' })
  }
  // Background libraries remain monitored; change badges never invent an AI task status.
  for (const record of registry.spaces) if (record.id !== session.id && !failedSessions.has(record.id)) void getSession(record.id).catch(() => broadcastSpaces())
}
const startup = createStartup({ registerProtocols: registerImageProtocol, openWindow: async () => {
  try {
    const saved = await windowStateStore.load()
    restoreWindows = saved.windows
    recentBounds = saved.recentBounds
  } catch { windowStateWritable = false }
  windowStateLoaded = true
  initialWindow = await createWindow(undefined, undefined, restoreWindows[0])
}, initialize })
traceSpaceRuntime('single-instance-lock-start')
const launchData = createSpaceLaunchData(process.argv)
const firstInstance = app.requestSingleInstanceLock(launchData)
traceSpaceRuntime('single-instance-lock-result', { firstInstance })
if (!firstInstance) app.quit()
function collectTarget(args: string[], data?: unknown) {
  try {
    // Chromium can reorder switch arguments before delivering second-instance.
    // Prefer the original process's parsed intent, validated again here.
    const forwarded = parseSpaceLaunchData(data)
    if (forwarded?.invalid) throw new Error('ERR_SPACE_TARGET')
    const target = forwarded ? forwarded.target : parseSpaceTargetArgs(args)
    if (target) pendingTargets.push(target)
    traceSpaceRuntime('target-collected', { found: !!target })
  } catch { invalidTarget = true; traceSpaceRuntime('target-invalid') }
}
collectTarget(process.argv, launchData)
app.on('open-url', (event, url) => { event.preventDefault(); try { pendingTargets.push(parseSpaceOpenUrl(url)) } catch { invalidTarget = true }; void processTargets() })
app.on('second-instance', (_event, args, _directory, data) => { traceSpaceRuntime('second-instance-received'); collectTarget(args, data); void processTargets(true) })
async function processTargets(activate = false) {
  traceSpaceRuntime('targets-requested', { ready: app.isReady(), count: pendingTargets.length })
  if (!app.isReady()) return
  try { await startup.ready() } catch { return }
  await queueOperation(async () => {
    traceSpaceRuntime('targets-processing', { count: pendingTargets.length })
    if (invalidTarget) { invalidTarget = false; await dialog.showMessageBox({ type: 'error', message: defaults.ui === 'zh' ? '无法打开这个空间链接' : 'This space link could not be opened', detail: defaults.ui === 'zh' ? '空间标识或文章路径无效。请在 MD Duck 中重新复制空间说明。' : 'The space ID or article path is invalid. Copy the space instructions again in MD Duck.' }) }
    while (pendingTargets.length) {
      const target = pendingTargets.shift()!
      try {
        const record = recordFor(target.spaceId)
        const path = target.relativePath ? await resolveSpaceArticle(record.root, target.relativePath) : undefined
        const session = await getSession(record.id)
        if (path) await showArticleTarget(session, path)
        else {
          // A space-only target does not replace the article already being read.
          const existing = session.window()
          const win = existing && !existing.isDestroyed() ? existing : await createWindow(session)
          await store.activate(record.id)
          showWindow(win)
        }
      } catch {
        await dialog.showMessageBox({ type: 'error', message: defaults.ui === 'zh' ? '找不到指定空间或文章' : 'The requested space or article could not be found', detail: defaults.ui === 'zh' ? '请检查文件夹位置，并从对应空间重新复制说明。没有改动任何文章。' : 'Check the folder location and copy instructions from the correct space. No article was modified.' })
      }
    }
    if (activate && currentWindow()) showWindow(currentWindow()!)
    traceSpaceRuntime('targets-complete')
  })
}
async function activateWindow() {
  if (!firstInstance || !app.isReady()) return
  try { await startup.ready() } catch { if (initialWindow) showWindow(initialWindow); return }
  await queueOperation(async () => {
    const existing = currentWindow()
    if (existing) { showWindow(existing); return }
    const session = await getSession(store.snapshot().activeSpaceId, defaults, BrowserWindow.getAllWindows().length + 1)
    const win = await createWindow(session); notifyState(win); showWindow(win)
  })
}
if (firstInstance) void app.whenReady().then(async () => { await startup.start(); await processTargets() })
app.on('activate', () => { void activateWindow() })
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', event => {
  if (quitSaved || !readySessions.size) return
  event.preventDefault()
  if (quitting) return
  quitting = true
  void queueOperation(async () => {
    // Renderer scroll capture and local drafts must settle before taking recovery snapshots.
    await Promise.all([...windows].map(flushWindowView))
    const stopped = await Promise.allSettled([...codexRunners].map(async ([id, runner]) => {
      await runner.dispose()
      if (codexRunners.get(id) === runner) codexRunners.delete(id)
    }))
    const failed = stopped.find(result => result.status === 'rejected')
    if (failed?.status === 'rejected') throw failed.reason
    await Promise.all([...readySessions.values()].map(session => session.flush()))
    if (lastActiveSession && !lastActiveSession.id) await homeDefaultsWriter.write(lastActiveSession.settings())
    await store.flush()
    await globalPreferences.flush()
    await persistWindowState()
    await windowStateStore.flush()
  }).then(() => { quitSaved = true; app.quit() }).catch(async error => {
    quitting = false
    const zh = defaults.ui === 'zh'
    if (/ERR_CODEX|ERR_AGENT/.test(String(error))) {
      const result = await dialog.showMessageBox({ type: 'error',
        message: zh ? '还不能确认 AI 任务已经停止' : 'AI task shutdown could not be confirmed',
        detail: zh ? '应用保持打开，已经写入的文章仍保留。可以返回任务面板检查，或重试停止后退出。' : 'The app remains open and saved article changes are preserved. Return to the task panel, or retry stopping before quitting.',
        buttons: zh ? ['返回应用', '重试停止并退出'] : ['Return to app', 'Retry stopping and quit'], defaultId: 0, cancelId: 0 })
      if (result.response === 1) app.quit()
      return
    }
    const result = await dialog.showMessageBox({ type: 'error', message: zh ? '空间设置无法保存' : 'Space settings could not be saved',
      buttons: zh ? ['返回应用', '重试保存', '放弃最新设置并退出'] : ['Return to app', 'Retry saving', 'Discard latest settings and quit'], defaultId: 0, cancelId: 0 })
    if (result.response === 2) { quitSaved = true; app.quit() } else if (result.response === 1) app.quit()
  })
})
app.on('will-quit', () => { nativeTabObserver.stop(); ai?.dispose(); for (const session of readySessions.values()) void session.dispose().catch(() => undefined) })
