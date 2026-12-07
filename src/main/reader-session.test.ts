import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { DEFAULT_MODEL, type Note } from '../shared/types'
import type { createAIService } from './ai-service'
import { parseDocument, reconcileNotes } from '../shared/markdown'

const mocked = vi.hoisted(() => ({ userData: '', watchers: [] as Array<{ root: string; handlers: Map<string, (...args: any[]) => void>; close: ReturnType<typeof vi.fn> }> }))
vi.mock('electron', () => ({
  app: { getPath: () => mocked.userData, isPackaged: false }, BrowserWindow: {}, clipboard: { writeText: vi.fn() },
  dialog: {}, ipcMain: {}, Menu: {}, nativeImage: {}, nativeTheme: {}, protocol: {}, safeStorage: {}, shell: {},
  utilityProcess: { fork: vi.fn() }
}))
vi.mock('./speech-worker?modulePath', () => ({ default: '/unused/speech-worker.js' }))
vi.mock('./icon.png?asset', () => ({ default: '/unused/icon.png' }))
vi.mock('chokidar', () => ({ default: {
  watch: (root: string) => {
    const watcher = { root, handlers: new Map<string, (...args: any[]) => void>(), close: vi.fn(async () => {}), add: vi.fn(), unwatch: vi.fn() }
    mocked.watchers.push(watcher)
    return { ...watcher, on(event: string, listener: (...args: any[]) => void) { watcher.handlers.set(event, listener); return this } }
  }
} }))

import { createReaderSession, type ReaderSession, type ReaderSessionOptions } from './reader-session'

let fixture: string
let roots: string[]
const sessions: ReaderSession[] = []

let nextWindowId = 0
function fakeWindow() {
  const id = ++nextWindowId
  const mainFrame = {}
  const webContents = { id: id + 10000, mainFrame, send: vi.fn() }
  const window = { id, webContents, isDestroyed: () => false } as unknown as BrowserWindow
  const event = { sender: webContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent
  return { window, event, send: webContents.send }
}
async function session(id: string, root: string, ai?: ReturnType<typeof createAIService>, overrides: Partial<ReaderSessionOptions> = {}) {
  const value = createReaderSession({ id, root, settingsFile: join(mocked.userData, 'spaces', id, 'settings.json'),
    ai: () => ai, ensureAI: async () => true, spaces: () => [], onSummaryChange: vi.fn(), onPreferencesChange: vi.fn(), beforeSpeech: vi.fn(), ...overrides })
  sessions.push(value)
  await value.initialize()
  return value
}
const invoke = (session: ReaderSession, event: IpcMainInvokeEvent, channel: string, ...args: unknown[]) => session.invoke(channel, event, args)
const note = (id: string): Note => ({ id, blockId: null, blockKey: 'paragraph:0', quote: 'The original paragraph.', quoteLang: 'source', comment: `A note from ${id}`, createdAt: '2026-11-17T00:00:00.000Z', status: 'open' })

describe('multiple views in one article space', () => {
  it('shares one watcher while keeping articles, modes, sort and scroll independent', async () => {
    const source = join(roots[0], 'article.md'), second = join(roots[0], 'second.md')
    await fs.writeFile(second, '# Second\n\nAnother paragraph.\n')
    const reader = await session('shared-views', roots[0]), a = fakeWindow(), b = fakeWindow()
    reader.attach(a.window); reader.attach(b.window, { openPath: null })
    expect(reader.state(b.window.id).openPath).toBeNull()
    await Promise.all([invoke(reader, a.event, 'doc:open', source), invoke(reader, b.event, 'doc:open', second)])
    await invoke(reader, a.event, 'prefs:set', { mode: 'bilingual', bilingualLayout: 'interleaved', librarySort: 'name-desc' })
    await invoke(reader, b.event, 'prefs:set', { mode: 'source', librarySort: 'title' })
    await invoke(reader, a.event, 'scroll:save', source, 'left-anchor')
    await invoke(reader, b.event, 'scroll:save', second, 'right-anchor')
    reader.focus(a.window.id); reader.focus(b.window.id); reader.focus(a.window.id)
    expect(reader.state(a.window.id)).toMatchObject({ openPath: source, prefs: { mode: 'bilingual', bilingualLayout: 'interleaved', librarySort: 'name-desc' }, scroll: { [source]: 'left-anchor' } })
    expect(reader.state(b.window.id)).toMatchObject({ openPath: second, prefs: { mode: 'source', librarySort: 'title' }, scroll: { [second]: 'right-anchor' } })
    expect(reader.settings().scroll).toMatchObject({ [source]: 'left-anchor', [second]: 'right-anchor' })
    expect(reader.windows()).toEqual([a.window, b.window])
    expect(mocked.watchers.filter(watcher => watcher.root === roots[0])).toHaveLength(1)
    await reader.flush()
    const saved = JSON.parse(await fs.readFile(join(mocked.userData, 'spaces', 'shared-views', 'settings.json'), 'utf8'))
    expect(saved).toMatchObject({ openPath: source, scroll: { [source]: 'left-anchor', [second]: 'right-anchor' } })
  })

  it('keeps separate anchors for the same article and only the focused anchor becomes the legacy default', async () => {
    const path = join(roots[0], 'article.md'), reader = await session('same-anchor', roots[0]), a = fakeWindow(), b = fakeWindow()
    reader.attach(a.window); reader.attach(b.window)
    await Promise.all([invoke(reader, a.event, 'doc:open', path), invoke(reader, b.event, 'doc:open', path)])
    await invoke(reader, a.event, 'scroll:save', path, 'anchor-a')
    await invoke(reader, b.event, 'scroll:save', path, 'anchor-b')
    expect(reader.settings().scroll[path]).toBe('anchor-b')
    reader.focus(a.window.id)
    expect(reader.settings().scroll[path]).toBe('anchor-a')
    expect(reader.state(b.window.id).scroll[path]).toBe('anchor-b')
    reader.detach(a.window.id)
    expect(reader.state(b.window.id).openPath).toBe(path)
    expect(reader.windows()).toEqual([b.window])
    await expect(invoke(reader, a.event, 'doc:open', path)).rejects.toThrow('ERR_SPACE_NOT_READY')
  })

  it('broadcasts review edits only to views displaying that article without dropping concurrent notes', async () => {
    const path = join(roots[0], 'article.md'), other = join(roots[0], 'other.md')
    await fs.writeFile(other, '# Other\n\nOther paragraph.')
    const reader = await session('review-events', roots[0]), a = fakeWindow(), b = fakeWindow(), c = fakeWindow()
    reader.attach(a.window); reader.attach(b.window); reader.attach(c.window)
    await Promise.all([invoke(reader, a.event, 'doc:open', path), invoke(reader, b.event, 'doc:open', path), invoke(reader, c.event, 'doc:open', other)])
    a.send.mockClear(); b.send.mockClear(); c.send.mockClear()
    const id = reader.state().library.find(entry => entry.path === path)!.id
    await Promise.all([invoke(reader, a.event, 'notes:save', path, note('a'), id), invoke(reader, b.event, 'notes:save', path, note('b'), id)])
    expect(a.send).toHaveBeenLastCalledWith('review:changed', expect.objectContaining({ sourcePath: path, notes: [note('a'), note('b')] }))
    expect(b.send).toHaveBeenLastCalledWith('review:changed', expect.objectContaining({ sourcePath: path, notes: [note('a'), note('b')] }))
    expect(c.send.mock.calls.some(([channel]) => channel === 'review:changed')).toBe(false)
    await invoke(reader, b.event, 'notes:status', path, 'a', 'resolved', id)
    expect(a.send).toHaveBeenLastCalledWith('review:changed', expect.objectContaining({ notes: [expect.objectContaining({ id: 'a', status: 'resolved' }), note('b')] }))
  })

  it('delivers file updates to every matching view and leaves other articles alone', async () => {
    const path = join(roots[0], 'article.md'), other = join(roots[0], 'other.md')
    await fs.writeFile(other, '# Other\n\nUnchanged.')
    const changed = vi.fn(), reader = await session('watch-many', roots[0], undefined, { onViewChange: changed })
    const a = fakeWindow(), b = fakeWindow(), c = fakeWindow()
    reader.attach(a.window); reader.attach(b.window); reader.attach(c.window)
    await Promise.all([invoke(reader, a.event, 'doc:open', path), invoke(reader, b.event, 'doc:open', path), invoke(reader, c.event, 'doc:open', other)])
    a.send.mockClear(); b.send.mockClear(); c.send.mockClear(); changed.mockClear()
    await fs.writeFile(path, '# Updated title\n\nChanged once.')
    mocked.watchers.at(-1)!.handlers.get('change')!(path)
    await vi.waitFor(() => expect(a.send).toHaveBeenCalledWith('doc:update', expect.objectContaining({ sourcePath: path, text: '# Updated title\n\nChanged once.' })))
    expect(b.send).toHaveBeenCalledWith('doc:update', expect.objectContaining({ sourcePath: path }))
    expect(c.send.mock.calls.some(([channel]) => channel === 'doc:update')).toBe(false)
    expect(changed).toHaveBeenCalledWith(a.window.id)
    expect(changed).toHaveBeenCalledWith(b.window.id)
  })

  it('preserves the first same-note edit when a second window saves its stale comment baseline', async () => {
    const path = join(roots[0], 'article.md'), reader = await session('note-edit-conflict', roots[0]), a = fakeWindow(), b = fakeWindow()
    reader.attach(a.window); reader.attach(b.window)
    await Promise.all([invoke(reader, a.event, 'doc:open', path), invoke(reader, b.event, 'doc:open', path)])
    const id = reader.state().library.find(entry => entry.path === path)!.id, saved = note('same-note')
    await invoke(reader, a.event, 'notes:save', path, saved, id)
    await invoke(reader, a.event, 'notes:edit', path, saved.id, 'First window edit', id, saved.comment)
    a.send.mockClear(); b.send.mockClear()
    await expect(invoke(reader, b.event, 'notes:edit', path, saved.id, 'Stale second window edit', id, saved.comment)).rejects.toThrow('ERR_NOTE_CONFLICT')
    expect(a.send.mock.calls.some(([channel]) => channel === 'review:changed')).toBe(false)
    expect(b.send.mock.calls.some(([channel]) => channel === 'review:changed')).toBe(false)
    await expect(invoke(reader, b.event, 'notes:get', path)).resolves.toMatchObject({ notes: [{ ...saved, comment: 'First window edit' }] })
    await invoke(reader, a.event, 'notes:status', path, saved.id, 'resolved', id)
    await invoke(reader, b.event, 'notes:edit', path, saved.id, 'Refreshed edit', id, 'First window edit')
    await expect(invoke(reader, a.event, 'notes:get', path)).resolves.toMatchObject({ notes: [{ ...saved, comment: 'Refreshed edit', status: 'resolved' }] })
  })

  it('preserves navigation branches, rejects a missing history entry, and snapshots by value', async () => {
    const first = join(roots[0], 'article.md'), second = join(roots[0], 'second.md'), third = join(roots[0], 'third.md')
    await Promise.all([second, third].map(path => fs.writeFile(path, `# ${path}\n\nText.`)))
    const reader = await session('history', roots[0]), a = fakeWindow(), b = fakeWindow()
    reader.attach(a.window, { openPath: null }); reader.attach(b.window, { openPath: null })
    for (const path of [first, second, third]) await invoke(reader, a.event, 'doc:open', path)
    expect(reader.state(a.window.id).history).toEqual({ canGoBack: true, canGoForward: false })
    expect((await reader.navigate(a.window.id, 'back'))?.sourcePath).toBe(second)
    expect((await reader.navigate(a.window.id, 'back'))?.sourcePath).toBe(first)
    await invoke(reader, a.event, 'doc:open', third)
    expect(reader.viewSnapshot(a.window.id).history).toEqual({ entries: [first, third], index: 1 })
    expect(reader.state(b.window.id).openPath).toBeNull()
    await fs.unlink(first)
    await expect(reader.navigate(a.window.id, 'back')).rejects.toThrow()
    expect(reader.viewSnapshot(a.window.id).history.index).toBe(1)
    expect(reader.state(a.window.id).openPath).toBe(third)
    const copy = reader.viewSnapshot(a.window.id); copy.history.entries.push(second); copy.scroll[third] = 'injected'; copy.prefs.mode = 'zh'
    expect(reader.viewSnapshot(a.window.id)).not.toEqual(copy)
  })

  it('ignores an older file read finishing after a newer write in all matching windows', async () => {
    const path = join(roots[0], 'article.md'), reader = await session('newest-watcher', roots[0]), a = fakeWindow(), b = fakeWindow()
    reader.attach(a.window); reader.attach(b.window)
    await Promise.all([invoke(reader, a.event, 'doc:open', path), invoke(reader, b.event, 'doc:open', path)])
    a.send.mockClear(); b.send.mockClear()
    let release!: () => void, held = false
    const gate = new Promise<void>(resolve => { release = resolve }), read = fs.readFile.bind(fs)
    vi.spyOn(fs, 'readFile').mockImplementation(async (...args) => {
      const text = await read(...args)
      if (String(args[0]) === path && !held) { held = true; await gate }
      return text
    })
    const watcher = mocked.watchers.at(-1)!
    await fs.writeFile(path, '# Older external change\n\nFirst write.')
    watcher.handlers.get('change')!(path)
    await vi.waitFor(() => expect(held).toBe(true))
    const latest = '# Latest external change\n\nSecond write.'
    await fs.writeFile(path, latest); watcher.handlers.get('change')!(path)
    try { await vi.waitFor(() => expect(a.send).toHaveBeenCalledWith('doc:update', expect.objectContaining({ text: latest }))) }
    finally { release() }
    await new Promise(resolve => setTimeout(resolve, 40))
    for (const owner of [a, b]) {
      const updates = owner.send.mock.calls.filter(([channel]) => channel === 'doc:update')
      expect(updates.at(-1)?.[1]).toMatchObject({ sourcePath: path, text: latest })
    }
  })

  it('does not retarget a late open to a different attached window', async () => {
    const path = join(roots[0], 'article.md'), reader = await session('late-view-open', roots[0]), a = fakeWindow(), b = fakeWindow()
    reader.attach(a.window); reader.attach(b.window, { openPath: null })
    let release!: () => void, held = false
    const gate = new Promise<void>(resolve => { release = resolve }), read = fs.readFile.bind(fs)
    vi.spyOn(fs, 'readFile').mockImplementation(async (...args) => { if (String(args[0]) === path && !held) { held = true; await gate }; return read(...args) })
    const pending = reader.openDocument(path, a.window.id)
    await vi.waitFor(() => expect(held).toBe(true))
    reader.detach(a.window.id); reader.focus(b.window.id)
    release(); await pending
    expect(reader.state(b.window.id).openPath).toBeNull()
    expect(reader.settings().openPath).toBeNull()
  })

  it('rejects a stale paragraph editor in the second window after the first saves', async () => {
    const path = join(roots[0], 'article.md'), reader = await session('two-editors', roots[0]), a = fakeWindow(), b = fakeWindow()
    reader.attach(a.window); reader.attach(b.window)
    const documentId = reader.state().library[0].id, key = parseDocument(await fs.readFile(path, 'utf8'), '').blocks[1].key
    const left = await invoke(reader, a.event, 'paragraph:open-edit', path, { side: 'source', blockKey: key }, documentId)
    const right = await invoke(reader, b.event, 'paragraph:open-edit', path, { side: 'source', blockKey: key }, documentId)
    await invoke(reader, a.event, 'paragraph:save-edit', path, { id: left.id, markdown: 'Saved in window A.' }, documentId)
    await expect(invoke(reader, b.event, 'paragraph:save-edit', path, { id: right.id, markdown: 'Stale window B.' }, documentId)).rejects.toThrow('ERR_DOCUMENT_CONFLICT')
    expect(await fs.readFile(path, 'utf8')).toContain('Saved in window A.')
    expect(await fs.readFile(path, 'utf8')).not.toContain('Stale window B.')
  })

  it('limits a temporary reader to its source and counterpart and preserves its baseline on promotion', async () => {
    const path = join(roots[0], 'article.md'), neighbor = join(roots[0], 'private.md'), target = join(roots[0], 'article.zh.md')
    await fs.writeFile(neighbor, '# Unopened neighbor\n\nDo not include in the temporary library.')
    await fs.writeFile(target, '# 译文\n\n原来的段落。')
    const temporary = await session('temporary', roots[0], undefined, { temporaryFile: path }), a = fakeWindow()
    temporary.attach(a.window)
    expect(temporary.state().temporaryFile).toBe(path)
    expect(temporary.state().library.map(entry => entry.path)).toEqual([path])
    expect(await fs.stat(join(roots[0], '.mdduck', 'library.json')).catch(() => null)).toBeNull()
    expect(mocked.watchers.at(-1)!.root).toEqual([path, target])
    await expect(invoke(temporary, a.event, 'doc:open', neighbor)).rejects.toThrow('ERR_NOT_IN_FOLDER')
    const read = vi.spyOn(fs, 'readFile')
    expect((await invoke(temporary, a.event, 'doc:open', path)).zhText).toContain('译文')
    expect(read.mock.calls.some(([file]) => String(file) === neighbor)).toBe(false)
    await fs.appendFile(path, '\nA later edit retained during promotion.\n')
    temporary.detach(a.window.id); await temporary.dispose(); sessions.splice(sessions.indexOf(temporary), 1)
    const registered = await session('promoted', roots[0]), b = fakeWindow(); registered.attach(b.window)
    const entry = registered.state().library.find(entry => entry.path === path)!
    expect(entry.changes?.changed).toBe(true)
    const compared = await invoke(registered, b.event, 'changes:get', path, entry.id)
    expect(compared.baseline.sourceText).not.toContain('A later edit')
    expect(compared.current.sourceText).toContain('A later edit')
  })

  it('restores a custom temporary counterpart but rejects other Markdown reads and writes', async () => {
    const path = join(roots[0], 'article.md'), target = join(roots[0], 'translation-custom.md'), neighbor = join(roots[0], 'private.md')
    await fs.writeFile(target, '# 自选译文\n\n自选的中文段落。')
    await fs.writeFile(neighbor, '# Private\n\nNeighbor text.')
    const { translationMetadataPath } = await import('./document-translation')
    const association = translationMetadataPath(path, 'association')
    await fs.mkdir(join(roots[0], '.review', 'translations'), { recursive: true })
    await fs.writeFile(association, JSON.stringify({ version: 2, sourceFile: 'article.md', targetRelative: 'translation-custom.md' }))
    const reader = await session('custom-temp', roots[0], undefined, { temporaryFile: path }), a = fakeWindow(); reader.attach(a.window)
    expect(await reader.allowed(target)).toBe(true)
    expect(await reader.allowed(neighbor)).toBe(false)
    expect((await invoke(reader, a.event, 'doc:open', path)).zhText).toContain('自选译文')
    await expect(invoke(reader, a.event, 'translation:info', neighbor)).rejects.toThrow('ERR_NOT_IN_FOLDER')
    await expect(invoke(reader, a.event, 'notes:save', neighbor, note('wrong'), reader.state().library[0].id)).rejects.toThrow()
  })

  it('updates all view anchors and review records when explicit pairing inserts block IDs', async () => {
    const path = join(roots[0], 'article.md'), target = join(roots[0], 'article.zh.md')
    const source = '# Article\n\nOne paragraph.\n\nSecond paragraph.'
    await fs.writeFile(path, source); await fs.writeFile(target, '# 文章\n\n第一段落。\n\n第二段落。')
    const reader = await session('multi-lock', roots[0]), a = fakeWindow(), b = fakeWindow(); reader.attach(a.window); reader.attach(b.window)
    await Promise.all([invoke(reader, a.event, 'doc:open', path), invoke(reader, b.event, 'doc:open', path)])
    const blocks = parseDocument(source, '').blocks, id = reader.state().library[0].id
    await invoke(reader, a.event, 'scroll:save', path, blocks[1].key); await invoke(reader, b.event, 'scroll:save', path, blocks[2].key)
    const plan = await invoke(reader, a.event, 'alignment:preview', path, id)
    await invoke(reader, a.event, 'alignment:apply', path, plan.id, id)
    const after = parseDocument(await fs.readFile(path, 'utf8'), '').blocks
    expect(reader.state(a.window.id).scroll[path]).toBe(after[1].key)
    expect(reader.state(b.window.id).scroll[path]).toBe(after[2].key)
    expect(a.send).toHaveBeenCalledWith('review:changed', expect.objectContaining({ sourcePath: path }))
    expect(b.send).toHaveBeenCalledWith('review:changed', expect.objectContaining({ sourcePath: path }))
  })
})

beforeEach(async () => {
  fixture = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'md-duck-reader-session-')))
  mocked.userData = join(fixture, 'profile')
  roots = [join(fixture, 'first'), join(fixture, 'second')]
  await Promise.all([...roots, mocked.userData].map(root => fs.mkdir(root)))
  for (const [index, root] of roots.entries()) await fs.writeFile(join(root, 'article.md'), `# Article ${index + 1}\n\nThe original paragraph.\n`)
  mocked.watchers.length = 0
})
afterEach(async () => {
  await Promise.all(sessions.splice(0).map(value => value.dispose()))
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await fs.rm(fixture, { recursive: true, force: true })
})

describe('independent article-space reader sessions', () => {
  it('counts current changes while retaining missing article history and its library warning', async () => {
    const root = roots[0], source = join(root, 'article.md'), missingSource = join(root, 'previous.md')
    await fs.writeFile(missingSource, '# Previous article\n\nKeep its comparison history.\n')
    const reader = await session('missing-history', root)
    const manifestPath = join(root, '.mdduck', 'library.json')
    const before = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
    const missingEntry = before.items.find((item: { path: string }) => item.path === 'previous.md')
    const baselinePath = join(root, '.mdduck', 'change-baselines', `${createHash('sha256').update(missingEntry.id).digest('hex')}.json`)
    const baselineBefore = await fs.readFile(baselinePath, 'utf8')
    await fs.unlink(missingSource)
    await fs.appendFile(source, '\nA new paragraph to review.\n')
    await reader.refresh()
    expect(reader.state().libraryIssue).toBe('LIBRARY_MISSING_ARTICLES')
    expect(reader.summary()).toMatchObject({ availability: 'ready', changedCount: 1, changeIssue: false })
    const after = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
    expect(after.items).toContainEqual(missingEntry)
    expect(await fs.readFile(baselinePath, 'utf8')).toBe(baselineBefore)
  })

  it('still reports a real comparison failure when historical articles are missing', async () => {
    const root = roots[0], missingSource = join(root, 'previous.md')
    await fs.writeFile(missingSource, '# Previous article\n')
    const reader = await session('missing-and-corrupt', root)
    const current = reader.state().library.find(entry => entry.path === join(root, 'article.md'))!
    const baselinePath = join(root, '.mdduck', 'change-baselines', `${createHash('sha256').update(current.id!).digest('hex')}.json`)
    await fs.unlink(missingSource)
    await fs.writeFile(baselinePath, '{broken comparison')
    await reader.refresh()
    expect(reader.state().libraryIssue).toBe('LIBRARY_MISSING_ARTICLES')
    expect(reader.summary()).toMatchObject({ availability: 'ready', changeIssue: true })
    expect(await fs.readFile(baselinePath, 'utf8')).toBe('{broken comparison')
  })

  it('blocks moves and translation during a local Codex task but keeps reading, notes and closing available', async () => {
    let active = true
    const reader = await session('task-guard', roots[0], undefined, { isTaskActive: () => active })
    const owner = fakeWindow(), source = join(roots[0], 'article.md')
    reader.attach(owner.window)
    await expect(invoke(reader, owner.event, 'library:manage', { type: 'archive', paths: [source] })).rejects.toThrow('ERR_CODEX_BUSY')
    await expect(invoke(reader, owner.event, 'translation:start', source)).rejects.toThrow('ERR_CODEX_BUSY')
    expect((await invoke(reader, owner.event, 'doc:open', source)).sourcePath).toBe(source)
    await invoke(reader, owner.event, 'notes:save', source, note('during-task'), reader.state().library[0].id)
    expect((await invoke(reader, owner.event, 'notes:get', source)).notes).toEqual([note('during-task')])
    await invoke(reader, owner.event, 'doc:close', source)
    expect(reader.state().openPath).toBeNull()
    expect(reader.busy()).toBe(true)
    active = false
    expect(reader.busy()).toBe(false)
  })

  it('restores bounded covers on restart and updates only the changed space, including while detached', async () => {
    const source = join(roots[0], 'article.md'), image = join(roots[0], 'cover.png')
    await fs.writeFile(image, 'fixture')
    await fs.writeFile(source, '# Original\n\nBefore.\n\n![cover](cover.png)')
    const a = await session('first', roots[0], undefined, { assetScope: 'first-scope' })
    const b = await session('second', roots[1], undefined, { assetScope: 'second-scope' })
    await a.openDocument(source)
    expect(a.summary().previewImages).toHaveLength(1)
    expect(a.summary().activity).toBeUndefined()
    await a.flush()
    await a.dispose(); sessions.splice(sessions.indexOf(a), 1)
    const reopened = await session('first', roots[0], undefined, { assetScope: 'new-first-scope' })
    expect(new URL(reopened.summary().previewImages[0]).searchParams.get('scope')).toBe('new-first-scope')
    await fs.writeFile(source, '# Revised\n\nNow more specific.\n')
    mocked.watchers.filter(value => value.root === roots[0]).at(-1)!.handlers.get('change')!(source)
    await vi.waitFor(() => expect(reopened.summary().previewText).toBe('Now more specific.'))
    expect(reopened.summary().previewImages).toEqual([])
    expect(reopened.summary().activity).toMatchObject({ kind: 'external-write', path: source })
    expect(b.summary().activity).toBeUndefined()
    expect(b.summary().previewImages).toEqual([])
  })

  it('does not restore a closed article cover after an in-flight refresh finishes', async () => {
    const first = join(roots[0], 'article.md')
    const reader = await session('first', roots[0], undefined, { assetScope: 'first-scope' })
    const owner = fakeWindow()
    reader.attach(owner.window)
    await reader.openDocument(first)
    let release!: () => void, entered = false, hold = true
    const gate = new Promise<void>(resolve => { release = resolve })
    const open = fs.open.bind(fs)
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      if (String(args[0]) === first && hold) { hold = false; entered = true; await gate }
      return open(...args)
    })
    const opening = reader.openDocument(first)
    await vi.waitFor(() => expect(entered).toBe(true))
    try {
      await invoke(reader, owner.event, 'doc:close', first)
      expect(reader.summary().previewText).toBe('')
    } finally { release() }
    await opening
    expect(reader.summary().previewText).toBe('')
    expect(reader.summary().previewImages).toEqual([])
    expect(reader.state().openPath).toBeNull()
  })

  it('releases the speech model on leaving a space and ignores a retired worker exit', async () => {
    const { utilityProcess } = await import('electron')
    const workers: Array<EventEmitter & { postMessage: ReturnType<typeof vi.fn>; kill: ReturnType<typeof vi.fn> }> = []
    vi.mocked(utilityProcess.fork).mockImplementation(() => {
      const worker = Object.assign(new EventEmitter(), { postMessage: vi.fn(), kill: vi.fn() })
      workers.push(worker)
      return worker as unknown as ReturnType<typeof utilityProcess.fork>
    })
    const reader = await session('speech', roots[0])
    const owner = fakeWindow()
    reader.attach(owner.window)
    await invoke(reader, owner.event, 'speech:speak', 'old-request', 'First passage.')
    reader.stopSpeech()
    expect(workers[0].kill).toHaveBeenCalledTimes(1)
    expect(owner.send).toHaveBeenCalledWith('speech:event', { type: 'cancelled', id: 'old-request' })
    await invoke(reader, owner.event, 'speech:speak', 'new-request', 'Next passage.')
    workers[0].emit('exit')
    await invoke(reader, owner.event, 'speech:speak', 'latest-request', 'Last passage.')
    expect(workers).toHaveLength(2)
    expect(workers[1].postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'latest-request' }))
    reader.attach(null)
    expect(workers[1].kill).toHaveBeenCalledTimes(1)
    expect(owner.send).toHaveBeenCalledWith('speech:event', { type: 'cancelled', id: 'latest-request' })
  })

  it('recovers private review backups after a root move and restart without changing the old backup', async () => {
    const a = await session('first', roots[0])
    const one = fakeWindow(), source = join(roots[0], 'article.md')
    a.attach(one.window)
    await invoke(a, one.event, 'notes:save', source, note('before-move'), a.state().library[0].id)
    const digest = (value: string) => createHash('sha256').update(value).digest('hex')
    const oldBackup = join(mocked.userData, 'review-backups', `${digest(source)}.json`)
    const original = await fs.readFile(oldBackup, 'utf8')
    await fs.unlink(join(roots[0], '.review', 'documents', `${digest('article.md')}.json`))
    const moved = join(fixture, 'relocated'), nextSource = join(moved, 'article.md')
    await fs.rename(roots[0], moved)
    await a.relocate(moved)
    await a.dispose(); sessions.splice(sessions.indexOf(a), 1)
    const reopened = await session('first', moved)
    reopened.attach(one.window)
    expect(await invoke(reopened, one.event, 'notes:get', nextSource)).toMatchObject({ notes: [note('before-move')], notesMissing: true })
    expect(await invoke(reopened, one.event, 'notes:restore', nextSource, reopened.state().library[0].id)).toMatchObject({ notes: [note('before-move')], notesMissing: false })
    expect(await fs.readFile(oldBackup, 'utf8')).toBe(original)
    expect(await fs.stat(roots[0]).catch(() => null)).toBeNull()
  })

  it('does not use historical backup paths now owned by a different registered space', async () => {
    const source = join(roots[0], 'article.md'), oldSource = join(roots[1], 'article.md')
    const digest = createHash('sha256').update(oldSource).digest('hex')
    const oldBackup = join(mocked.userData, 'review-backups', `${digest}.json`)
    await fs.mkdir(join(mocked.userData, 'review-backups'), { recursive: true })
    const original = JSON.stringify({ version: 2, document: 'article.md', notes: [note('other-space')], words: [] })
    await fs.writeFile(oldBackup, original)
    await fs.mkdir(join(mocked.userData, 'spaces', 'first'), { recursive: true })
    await fs.writeFile(join(mocked.userData, 'spaces', 'first', 'settings.json'), JSON.stringify({ root: roots[0], rootAliases: [roots[1]] }))
    const a = await session('first', roots[0], undefined, { spaces: () => [{ id: 'second', root: roots[1], name: 'Other space', createdAt: '2026-11-17T00:00:00.000Z', lastOpenedAt: '2026-11-17T00:00:00.000Z', availability: 'ready', windowOpen: false, openPath: oldSource }] })
    expect(await a.openDocument(source)).toMatchObject({ notes: [], notesMissing: false })
    expect(await fs.readFile(oldBackup, 'utf8')).toBe(original)
  })

  it('does not rewrite unchanged settings at startup', async () => {
    const settingsFile = join(mocked.userData, 'spaces', 'first', 'settings.json')
    await fs.mkdir(join(mocked.userData, 'spaces', 'first'), { recursive: true })
    const source = join(roots[0], 'article.md')
    const saved = JSON.stringify({ root: roots[0], openPath: source, scroll: { [source]: 'paragraph:kept' }, prefs: { model: DEFAULT_MODEL }, openRouterKey: null })
    await fs.writeFile(settingsFile, saved)
    const onSettingsError = vi.fn()
    const ai = { state: () => ({ provider: 'custom', profiles: { custom: { baseUrl: 'https://example.test/v1', status: 'untested', hasKey: false, model: DEFAULT_MODEL } } }) } as unknown as ReturnType<typeof createAIService>
    const rename = vi.spyOn(fs, 'rename')
    const value = await session('first', roots[0], ai, { onSettingsError })
    expect(value.state()).toMatchObject({ openPath: source, scroll: { [source]: 'paragraph:kept' } })
    expect(rename.mock.calls.some(([, destination]) => destination === settingsFile)).toBe(false)
    expect(await fs.readFile(settingsFile, 'utf8')).toBe(saved)
    expect(onSettingsError).not.toHaveBeenCalled()
  })

  it('preserves the legacy key and reading state when startup credential cleanup cannot be saved', async () => {
    const settingsFile = join(mocked.userData, 'spaces', 'first', 'settings.json')
    await fs.mkdir(join(mocked.userData, 'spaces', 'first'), { recursive: true })
    const source = join(roots[0], 'article.md')
    const saved = JSON.stringify({ root: roots[0], openPath: source, scroll: { [source]: 'paragraph:kept' }, prefs: { model: DEFAULT_MODEL }, openRouterKey: 'enc:retained-secret' })
    await fs.writeFile(settingsFile, saved)
    const onSettingsError = vi.fn()
    const ai = { state: () => ({ provider: 'custom', profiles: { custom: { baseUrl: 'https://example.test/v1', status: 'untested', hasKey: true, model: 'custom/new-model' } } }) } as unknown as ReturnType<typeof createAIService>
    const actualRename = fs.rename.bind(fs)
    const rename = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (to === settingsFile) throw Object.assign(new Error('fixture storage failure'), { code: 'EACCES' })
      return actualRename(from, to)
    })
    try {
      const value = await session('first', roots[0], ai, { onSettingsError })
      expect(onSettingsError).toHaveBeenCalledOnce()
      expect(value.settings().openRouterKey).toBe('enc:retained-secret')
      expect(value.state()).toMatchObject({ openPath: source, scroll: { [source]: 'paragraph:kept' } })
      expect(await fs.readFile(settingsFile, 'utf8')).toBe(saved)
      expect(await value.openDocument(source)).toMatchObject({ sourcePath: source, sourceText: expect.stringContaining('The original paragraph.') })
    } finally { rename.mockRestore() }
  })

  it('flush waits for queued document state before the window can close', async () => {
    const a = await session('first', roots[0])
    const one = fakeWindow(), source = join(roots[0], 'article.md')
    a.attach(one.window)
    let release!: () => void, started!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const entered = new Promise<void>(resolve => { started = resolve })
    const readFile = fs.readFile.bind(fs)
    let hold = true
    vi.spyOn(fs, 'readFile').mockImplementation(async (file, options) => {
      if (String(file) === source && hold) { hold = false; started(); await gate }
      return readFile(file, options)
    })
    const opening = invoke(a, one.event, 'doc:open', source)
    await entered
    let finished = false
    const flushing = a.flush().then(() => { finished = true })
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(finished).toBe(false)
    release()
    await Promise.all([opening, flushing])
    const persisted = JSON.parse(await fs.readFile(join(mocked.userData, 'spaces', 'first', 'settings.json'), 'utf8'))
    expect(persisted.openPath).toBe(source)
  })

  it('marks a moved background folder missing without discarding its reading state, then recovers on return', async () => {
    const a = await session('first', roots[0])
    const one = fakeWindow(), source = join(roots[0], 'article.md')
    a.attach(one.window)
    await invoke(a, one.event, 'doc:open', source)
    await invoke(a, one.event, 'scroll:save', source, 'paragraph:kept')
    a.attach(null)
    const watcher = mocked.watchers.find(value => value.root === roots[0])!
    const moved = join(fixture, 'externally-moved')
    await fs.rename(roots[0], moved)
    watcher.handlers.get('unlinkDir')!(roots[0])
    await vi.waitFor(() => expect(a.summary()).toMatchObject({ availability: 'missing', changeIssue: true }), { timeout: 3000 })
    expect(a.state()).toMatchObject({ root: roots[0], openPath: source, scroll: { [source]: 'paragraph:kept' } })
    expect(a.summary().changedCount).toBeUndefined()
    await fs.rename(moved, roots[0])
    watcher.handlers.get('addDir')!(roots[0])
    await vi.waitFor(() => expect(a.summary()).toMatchObject({ availability: 'ready', changeIssue: false }), { timeout: 3000 })
    expect(a.state().scroll[source]).toBe('paragraph:kept')
  })

  it('keeps documents, notes, settings and scroll positions isolated across two windows and reloads', async () => {
    const [a, b] = await Promise.all([session('first', roots[0]), session('second', roots[1])])
    const one = fakeWindow(), two = fakeWindow()
    a.attach(one.window); b.attach(two.window)
    const firstPath = join(roots[0], 'article.md'), secondPath = join(roots[1], 'article.md')
    await Promise.all([invoke(a, one.event, 'doc:open', firstPath), invoke(b, two.event, 'doc:open', secondPath)])
    await Promise.all([
      invoke(a, one.event, 'notes:save', firstPath, note('first'), a.state().library[0].id),
      invoke(b, two.event, 'notes:save', secondPath, note('second'), b.state().library[0].id),
      invoke(a, one.event, 'scroll:save', firstPath, 'paragraph:first'),
      invoke(b, two.event, 'scroll:save', secondPath, 'paragraph:second'),
      invoke(a, one.event, 'prefs:set', { fontSize: 24, ui: 'zh', mode: 'bilingual' }),
      invoke(b, two.event, 'prefs:set', { fontSize: 17, ui: 'en', mode: 'source' })
    ])
    await Promise.all([a.flush(), b.flush()])
    expect(a.state()).toMatchObject({ activeSpaceId: 'first', root: roots[0], openPath: firstPath, scroll: { [firstPath]: 'paragraph:first' }, prefs: { fontSize: 24, ui: 'zh' } })
    expect(b.state()).toMatchObject({ activeSpaceId: 'second', root: roots[1], openPath: secondPath, scroll: { [secondPath]: 'paragraph:second' }, prefs: { fontSize: 17, ui: 'en' } })
    await expect(invoke(a, one.event, 'doc:open', secondPath)).rejects.toThrow('ERR_NOT_IN_FOLDER')
    await expect(invoke(a, one.event, 'notes:save', secondPath, note('wrong-space'))).rejects.toThrow()
    await expect(invoke(b, two.event, 'notes:get', secondPath)).resolves.toMatchObject({ notes: [note('second')] })
    await Promise.all([a.dispose(), b.dispose()]); sessions.splice(0)
    const [reopenedA, reopenedB] = await Promise.all([session('first', roots[0]), session('second', roots[1])])
    expect(reopenedA.state()).toMatchObject({ openPath: firstPath, scroll: { [firstPath]: 'paragraph:first' }, prefs: { fontSize: 24, mode: 'bilingual' } })
    expect(reopenedB.state()).toMatchObject({ openPath: secondPath, scroll: { [secondPath]: 'paragraph:second' }, prefs: { fontSize: 17, mode: 'source' } })
    reopenedA.attach(one.window)
    await expect(invoke(reopenedA, one.event, 'notes:get', firstPath)).resolves.toMatchObject({ notes: [note('first')] })
  })

  it('keeps background file events with their original space after its window switches to another space', async () => {
    const [a, b] = await Promise.all([session('first', roots[0]), session('second', roots[1])])
    const shared = fakeWindow(), another = fakeWindow()
    const firstPath = join(roots[0], 'article.md'), secondPath = join(roots[1], 'article.md')
    a.attach(shared.window)
    await invoke(a, shared.event, 'doc:open', firstPath)
    a.attach(null); b.attach(shared.window)
    await invoke(b, shared.event, 'doc:open', secondPath)
    shared.send.mockClear()
    await fs.writeFile(firstPath, '# Article 1\n\nAn AI revised the first space.\n')
    mocked.watchers.find(value => value.root === roots[0])!.handlers.get('change')!(firstPath)
    await vi.waitFor(() => expect(a.summary().changedCount).toBe(1), { timeout: 3000 })
    expect(shared.send).not.toHaveBeenCalled()
    expect(b.state().openPath).toBe(secondPath)
    a.attach(another.window)
    await invoke(a, another.event, 'doc:open', firstPath)
    await fs.writeFile(firstPath, '# Article 1\n\nA second change, only in space one.\n')
    mocked.watchers.find(value => value.root === roots[0])!.handlers.get('change')!(firstPath)
    await vi.waitFor(() => expect(another.send).toHaveBeenCalledWith('doc:update', expect.objectContaining({ sourcePath: firstPath, text: expect.stringContaining('second change') })), { timeout: 3000 })
    expect(shared.send).not.toHaveBeenCalled()
  })

  it('finishes an in-flight AI translation in its original folder after the user switches spaces', async () => {
    let respond!: (response: Response) => void
    const pending = new Promise<Response>(resolve => { respond = resolve })
    const responseFor = (init: RequestInit) => {
      const request = JSON.parse(init.body as string)
      const input = JSON.parse(request.messages[1].content) as { segments: Array<{ id: string }> }
      const content = JSON.stringify({ translations: input.segments.map(({ id }) => ({ id, text: '译文内容' })) })
      return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }), { headers: { 'Content-Type': 'application/json' } })
    }
    let requests = 0
    const fetcher = vi.fn((_url: string, init: RequestInit) => ++requests === 1 ? pending : Promise.resolve(responseFor(init)))
    vi.stubGlobal('fetch', fetcher)
    const ai = {
      state: () => ({ provider: 'custom', profiles: { custom: { baseUrl: 'https://example.test/v1', status: 'untested', hasKey: true, model: 'test/model' } } }),
      credentials: () => ({ provider: 'custom', baseUrl: 'https://ai.example.invalid/v1', model: 'test/model', key: 'fixture-key' })
    } as unknown as ReturnType<typeof createAIService>
    const [a, b] = await Promise.all([session('first', roots[0], ai), session('second', roots[1], ai)])
    const shared = fakeWindow()
    const firstPath = join(roots[0], 'article.md'), secondPath = join(roots[1], 'article.md')
    a.attach(shared.window)
    await invoke(a, shared.event, 'doc:open', firstPath)
    await invoke(a, shared.event, 'translation:start', firstPath, a.state().library[0].id)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    expect(a.summary().activity).toMatchObject({ kind: 'translation', path: firstPath })
    expect(b.summary().activity).toBeUndefined()
    a.attach(null); b.attach(shared.window)
    await invoke(b, shared.event, 'doc:open', secondPath)
    shared.send.mockClear()
    respond(responseFor(fetcher.mock.calls[0][1]))
    await vi.waitFor(() => expect(a.busy()).toBe(false), { timeout: 3000 })
    expect(a.summary().activity?.kind).not.toBe('translation')
    const restoredOwner = fakeWindow(); a.attach(restoredOwner.window)
    expect(await invoke(a, restoredOwner.event, 'translation:info', firstPath)).toMatchObject({ task: { phase: 'complete' } })
    await vi.waitFor(async () => {
      expect(await fs.readFile(join(roots[0], 'article.zh.md'), 'utf8')).toContain('译文内容')
      expect(a.busy()).toBe(false)
    }, { timeout: 3000 })
    expect(await fs.stat(join(roots[1], 'article.zh.md')).catch(() => null)).toBeNull()
    expect(b.state().openPath).toBe(secondPath)
    expect(shared.send.mock.calls.some(([channel]) => channel === 'translation:progress' || channel === 'doc:update')).toBe(false)
  })
})

describe('confirmed pairing writes at the reader boundary', () => {
  it('reserves the space for translation preview and releases it after a failed model response', async () => {
    const source = join(roots[0], 'article.md'), target = join(roots[0], 'article.zh.md')
    await fs.writeFile(target, '# 标题\n\n原文。\n')
    let respond!: (response: Response) => void
    const pending = new Promise<Response>(resolve => { respond = resolve })
    const fetcher = vi.fn(() => pending)
    vi.stubGlobal('fetch', fetcher)
    const ai = {
      state: () => ({ provider: 'custom', profiles: { custom: { baseUrl: 'https://example.test/v1', status: 'untested', hasKey: true, model: 'test/model' } } }),
      credentials: () => ({ provider: 'custom', baseUrl: 'https://ai.example.invalid/v1', model: 'test/model', key: 'fixture-key' })
    } as unknown as ReturnType<typeof createAIService>
    const reader = await session('preview-reservation', roots[0], ai), view = fakeWindow()
    reader.attach(view.window)
    const documentId = reader.state().library.find(entry => entry.path === source)!.id
    const preparing = invoke(reader, view.event, 'translation:preview', source, { mode: 'incremental' }, documentId).catch((error: unknown) => error)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    try {
      expect(reader.busy()).toBe(true)
      await expect(invoke(reader, view.event, 'library:manage', { type: 'archive', paths: [source] })).rejects.toThrow()
      await expect(invoke(reader, view.event, 'alignment:preview', source, documentId)).rejects.toThrow('ERR_CODEX_BUSY')
      await expect(invoke(reader, view.event, 'translation:preview', source, { mode: 'incremental' }, documentId)).rejects.toThrow('ERR_CODEX_BUSY')
    } finally { respond(new Response('Denied by fixture', { status: 401 })) }
    expect(await preparing).toBeInstanceOf(Error)
    expect(reader.busy()).toBe(false)
  })

  it('keeps duplicate-quote notes, the latest comments and the saved reading position when locking IDs', async () => {
    const source = join(roots[0], 'article.md'), target = join(roots[0], 'article.zh.md')
    await fs.writeFile(source, '# Heading\n\nSame sentence.\n\nSame sentence.\n')
    await fs.writeFile(target, '# 标题\n\n同一句话。\n\n同一句话。\n')
    const originalBlocks = parseDocument(await fs.readFile(source, 'utf8'), '').blocks
    const translatedBlocks = parseDocument(await fs.readFile(target, 'utf8'), '').blocks
    const reader = await session('lock-review-preservation', roots[0]), view = fakeWindow()
    reader.attach(view.window)
    await invoke(reader, view.event, 'doc:open', source)
    const documentId = reader.state().library.find(entry => entry.path === source)!.id
    const sourceNote: Note = { ...note('source-duplicate'), quote: 'Same sentence.', blockKey: originalBlocks[2].key }
    const targetNote: Note = { ...note('target-duplicate'), quote: '同一句话。', quoteLang: 'zh', blockKey: translatedBlocks[2].key }
    await invoke(reader, view.event, 'notes:save', source, sourceNote, documentId)
    await invoke(reader, view.event, 'notes:save', source, targetNote, documentId)
    await invoke(reader, view.event, 'scroll:save', source, originalBlocks[2].key)
    const preview = await invoke(reader, view.event, 'alignment:preview', source, documentId)
    await invoke(reader, view.event, 'notes:edit', source, sourceNote.id, 'Edited after the alignment preview', documentId)
    await invoke(reader, view.event, 'alignment:apply', source, preview.id, documentId)
    const nextSource = parseDocument(await fs.readFile(source, 'utf8'), '').blocks
    const nextTarget = parseDocument(await fs.readFile(target, 'utf8'), '').blocks
    const loaded = await invoke(reader, view.event, 'notes:get', source)
    expect(loaded.notes).toEqual([
      { ...sourceNote, comment: 'Edited after the alignment preview', blockId: nextSource[2].id, blockKey: nextSource[2].key },
      { ...targetNote, blockId: nextTarget[2].id, blockKey: nextTarget[2].key }
    ])
    expect(reconcileNotes(loaded.notes, nextSource, nextTarget).every(item => item.status === 'open')).toBe(true)
    expect(reader.state().scroll[source]).toBe(nextSource[2].key)
    const saved = JSON.parse(await fs.readFile(join(mocked.userData, 'spaces', 'lock-review-preservation', 'settings.json'), 'utf8'))
    expect(saved.scroll[source]).toBe(nextSource[2].key)
    expect(view.send).toHaveBeenCalledWith('state:changed', expect.objectContaining({ state: expect.objectContaining({ scroll: { [source]: nextSource[2].key } }) }))
  })

  it('rolls document IDs and note identity migration back together if the review snapshot cannot be written', async () => {
    const source = join(roots[0], 'article.md'), target = join(roots[0], 'article.zh.md')
    await fs.writeFile(target, '# 标题\n\n原文。\n')
    const reader = await session('lock-review-rollback', roots[0]), view = fakeWindow()
    reader.attach(view.window)
    const before = await fs.readFile(source, 'utf8'), targetBefore = await fs.readFile(target, 'utf8')
    const documentId = reader.state().library.find(entry => entry.path === source)!.id
    const originalNote = { ...note('rollback'), blockKey: parseDocument(before, '').blocks[1].key }
    await invoke(reader, view.event, 'notes:save', source, originalNote, documentId)
    const preview = await invoke(reader, view.event, 'alignment:preview', source, documentId)
    const reviewPath = join(roots[0], '.review', 'documents', `${createHash('sha256').update('article.md').digest('hex')}.json`)
    const rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => { if (String(to) === reviewPath) throw Error('NO_SPACE'); return rename(from, to) })
    await expect(invoke(reader, view.event, 'alignment:apply', source, preview.id, documentId)).rejects.toThrow('NO_SPACE')
    expect(await fs.readFile(source, 'utf8')).toBe(before)
    expect(await fs.readFile(target, 'utf8')).toBe(targetBefore)
    expect((await invoke(reader, view.event, 'notes:get', source)).notes).toEqual([originalNote])
  })

  it('previews IDs without mutation, then locks both files after confirmation', async () => {
    const source = join(roots[0], 'article.md'), target = join(roots[0], 'article.zh.md')
    await fs.writeFile(target, '# 第一篇\n\n原始段落。\n')
    const reader = await session('lock-pairs', roots[0]), view = fakeWindow()
    reader.attach(view.window)
    const before = await fs.readFile(source, 'utf8')
    const preview = await invoke(reader, view.event, 'alignment:preview', source, reader.state().library.find(entry => entry.path === source)!.id)
    expect(preview.pairsToLock).toBeGreaterThan(0)
    expect(await fs.readFile(source, 'utf8')).toBe(before)
    await invoke(reader, view.event, 'alignment:apply', source, preview.id, reader.state().library.find(entry => entry.path === source)!.id)
    expect(await fs.readFile(source, 'utf8')).toContain('<!-- block:')
    expect(await fs.readFile(target, 'utf8')).toContain('<!-- block:')
  })
  it('rejects stale file content and writes to another space', async () => {
    const source = join(roots[0], 'article.md'), target = join(roots[0], 'article.zh.md')
    await fs.writeFile(target, '# 第一篇\n\n原始段落。\n')
    const reader = await session('lock-guard', roots[0]), view = fakeWindow()
    reader.attach(view.window)
    await expect(invoke(reader, view.event, 'alignment:preview', join(roots[1], 'article.md'))).rejects.toThrow()
    const preview = await invoke(reader, view.event, 'alignment:preview', source, reader.state().library.find(entry => entry.path === source)!.id)
    await fs.appendFile(target, '\n外部编辑。\n')
    await expect(invoke(reader, view.event, 'alignment:apply', source, preview.id, reader.state().library.find(entry => entry.path === source)!.id)).rejects.toThrow('ERR_DOCUMENT_CONFLICT')
    expect(await fs.readFile(source, 'utf8')).not.toContain('<!-- block:')
  })
  it('refuses pairing and translation previews while the space task owns the files', async () => {
    const reader = await session('busy-preview', roots[0], undefined, { isTaskActive: () => true }), view = fakeWindow()
    reader.attach(view.window)
    await expect(invoke(reader, view.event, 'alignment:preview', join(roots[0], 'article.md'))).rejects.toThrow('ERR_CODEX_BUSY')
    await expect(invoke(reader, view.event, 'translation:preview', join(roots[0], 'article.md'), { mode: 'incremental' })).rejects.toThrow('ERR_CODEX_BUSY')
  })
})

describe('paragraph editing and reverts at the reader boundary', () => {
  it('reloads immediately after an atomic paragraph save and restores only the requested revision', async () => {
    const source = join(roots[0], 'article.md'), target = join(roots[0], 'article.zh.md')
    await fs.writeFile(target, '# 标题\n\n原文。\n')
    const reader = await session('local-edit-flow', roots[0]), view = fakeWindow()
    reader.attach(view.window)
    const original = await fs.readFile(source, 'utf8'), documentId = reader.state().library.find(entry => entry.path === source)!.id
    const key = parseDocument(original, '').blocks[1].key
    const opened = await invoke(reader, view.event, 'paragraph:open-edit', source, { side: 'source', blockKey: key }, documentId)
    await invoke(reader, view.event, 'paragraph:save-edit', source, { id: opened.id, markdown: 'A more precise paragraph.' }, documentId)
    expect((await invoke(reader, view.event, 'doc:open', source)).sourceText).toContain('A more precise paragraph.')
    const snapshot = await invoke(reader, view.event, 'changes:get', source, documentId)
    const { compareDocumentChanges } = await import('../shared/document-changes')
    const change = compareDocumentChanges(snapshot.baseline, snapshot.current)[0]
    await expect(invoke(reader, view.event, 'changes:revert', source, { revision: snapshot.revision, baselineAt: 'old-baseline', changeId: change.id }, documentId)).rejects.toThrow('ERR_DOCUMENT_CHANGED')
    await invoke(reader, view.event, 'changes:revert', source, { revision: snapshot.revision, baselineAt: snapshot.baselineAt, changeId: change.id }, documentId)
    expect((await invoke(reader, view.event, 'doc:open', source)).sourceText).toBe(original)
    expect((await invoke(reader, view.event, 'changes:get', source, documentId)).changed).toBe(false)
  })

  it('binds the edit snapshot to its original document and reserves the space throughout publication', async () => {
    const source = join(roots[0], 'article.md'), other = join(roots[0], 'other.md')
    await fs.writeFile(other, '# Other\n\nOther paragraph.')
    const reader = await session('local-edit-reservation', roots[0]), view = fakeWindow()
    reader.attach(view.window)
    const documentId = reader.state().library.find(entry => entry.path === source)!.id, otherId = reader.state().library.find(entry => entry.path === other)!.id
    const key = parseDocument(await fs.readFile(source, 'utf8'), '').blocks[1].key
    const opened = await invoke(reader, view.event, 'paragraph:open-edit', source, { side: 'source', blockKey: key }, documentId)
    await expect(invoke(reader, view.event, 'paragraph:save-edit', other, { id: opened.id, markdown: 'Wrong document' }, otherId)).rejects.toThrow('ERR_DOCUMENT_EDIT_EXPIRED')
    let release!: () => void, entered = false
    const gate = new Promise<void>(resolve => { release = resolve }), rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => { if (String(to) === source) { entered = true; await gate } return rename(from, to) })
    const saving = invoke(reader, view.event, 'paragraph:save-edit', source, { id: opened.id, markdown: 'Revised paragraph.' }, documentId)
    try { await vi.waitFor(() => expect(entered).toBe(true)); expect(reader.busy()).toBe(true) } finally { release() }
    await saving
    expect(reader.busy()).toBe(false)
    expect(await fs.readFile(other, 'utf8')).toBe('# Other\n\nOther paragraph.')
  })
})

describe('application-wide reading preferences', () => {
  it('applies global updates to both views while rejecting stale global values in a restored window seed', async () => {
    const { createGlobalPreferences } = await import('./global-preferences')
    const store = createGlobalPreferences(join(mocked.userData, 'application-preferences.json'))
    let reader: ReaderSession | undefined
    const globalPreferences = { load: store.load, update: async (patch: Partial<import('../shared/types').Preferences>) => { const next = await store.update(patch); reader?.applyGlobalPreferences(next); return next } }
    reader = await session('shared-global', roots[0], undefined, { globalPreferences })
    const a = fakeWindow(), b = fakeWindow(); reader.attach(a.window, { prefs: { mode: 'zh' } }); reader.attach(b.window, { prefs: { mode: 'source' } })
    await invoke(reader, a.event, 'prefs:set', { theme: 'sepia', ui: 'zh', fontSize: 24 })
    expect(reader.state(b.window.id).prefs).toMatchObject({ theme: 'sepia', ui: 'zh', fontSize: 24, mode: 'source' })
    const c = fakeWindow(); reader.attach(c.window, { prefs: { theme: 'paper', ui: 'en', fontSize: 16, mode: 'bilingual' } })
    expect(reader.state(c.window.id).prefs).toMatchObject({ theme: 'sepia', ui: 'zh', fontSize: 24, mode: 'bilingual' })
    expect(reader.state(a.window.id).prefs.mode).toBe('zh')
  })
  it('shares language and type while retaining each space mode and sorting', async () => {
    const { createGlobalPreferences } = await import('./global-preferences')
    const store = createGlobalPreferences(join(mocked.userData,'application-preferences.json'))
    const shared: ReaderSession[] = []
    const globalPreferences = { load: store.load, update: async (patch: Partial<import('../shared/types').Preferences>) => {
      const next = await store.update(patch); shared.forEach(reader => reader.applyGlobalPreferences(next)); return next
    } }
    const a = await session('global-a', roots[0], undefined, {globalPreferences}), b = await session('global-b', roots[1], undefined, {globalPreferences})
    shared.push(a,b)
    const view = fakeWindow(); a.attach(view.window)
    await invoke(a,view.event,'prefs:set',{ui:'zh',fontSize:22,mode:'bilingual',bilingualLayout:'interleaved',librarySort:'name-desc'})
    expect(b.state().prefs).toMatchObject({ui:'zh',fontSize:22,mode:'source'})
    expect(a.state().prefs).toMatchObject({mode:'bilingual',bilingualLayout:'interleaved',librarySort:'name-desc'})
    await a.flush()
    const settings = JSON.parse(await fs.readFile(join(mocked.userData,'spaces','global-a','settings.json'),'utf8'))
    expect(settings.prefs).not.toHaveProperty('fontSize')
    expect(settings.prefs).toMatchObject({mode:'bilingual',librarySort:'name-desc'})
    const global = JSON.parse(await fs.readFile(join(mocked.userData,'application-preferences.json'),'utf8'))
    expect(global.preferences).toMatchObject({ui:'zh',fontSize:22})
    expect(global.preferences).not.toHaveProperty('mode')
  })
})
