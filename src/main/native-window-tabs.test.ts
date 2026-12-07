import { describe, expect, it, vi } from 'vitest'
import { createNativeTabGroups, mergeNativeReaderWindows, type NativeTabWindow } from './native-window-tabs'

class Window implements NativeTabWindow<Window> {
  constructor(readonly id: number) { this.view = Object.freeze({ path: `/articles/${id}.md`, draft: `Draft ${id}`, position: 'id:p8' }) }
  destroyed = false
  fullscreen = false
  simpleFullscreen = false
  minimized = false
  view: Readonly<{ path: string; draft: string; position: string }>
  webContents = { reload: vi.fn(), loadURL: vi.fn(), destroy: vi.fn() }
  isDestroyed = () => this.destroyed
  isFullScreen = () => this.fullscreen
  isSimpleFullScreen = () => this.simpleFullscreen
  isMinimized = () => this.minimized
  restore = vi.fn(() => { this.minimized = false })
  addTabbedWindow = vi.fn((_other: Window) => {})
  show = vi.fn()
  focus = vi.fn()
}

describe('explicit native reader tabs', () => {
  it('groups existing window identities and preserves renderer, draft and passage without reload or destruction', () => {
    const a = new Window(1), b = new Window(2), c = new Window(3)
    const views = [a.view, b.view, c.view]
    expect(mergeNativeReaderWindows(a, [a, b, c], 'darwin')).toEqual({ mergedIds: [2, 3], skipped: [], failedIds: [] })
    expect(a.addTabbedWindow.mock.calls).toEqual([[b], [c]])
    expect([a.view, b.view, c.view]).toEqual(views)
    for (const window of [a, b, c]) for (const action of Object.values(window.webContents)) expect(action).not.toHaveBeenCalled()
    expect(a.show).toHaveBeenCalledOnce()
    expect(a.focus).toHaveBeenCalledOnce()
  })
  it('never groups itself or processes duplicate window identifiers', () => {
    const a = new Window(1), b = new Window(2)
    expect(mergeNativeReaderWindows(a, [a, a, b, b, new Window(1), new Window(2)], 'darwin').mergedIds).toEqual([2])
    expect(a.addTabbedWindow).toHaveBeenCalledExactlyOnceWith(b)
    const single = new Window(3)
    expect(mergeNativeReaderWindows(single, [single], 'darwin').mergedIds).toEqual([])
    expect(single.show).not.toHaveBeenCalled()
  })
  it('does nothing on other platforms or without the current live tracked window', () => {
    const a = new Window(1), b = new Window(2)
    for (const platform of ['win32', 'linux'] as const) expect(mergeNativeReaderWindows(a, [a, b], platform).blocked).toBe('unsupported')
    expect(mergeNativeReaderWindows(null, [a, b], 'darwin').blocked).toBe('no-current')
    expect(mergeNativeReaderWindows(a, [b], 'darwin').blocked).toBe('no-current')
    a.destroyed = true
    expect(mergeNativeReaderWindows(a, [a, b], 'darwin').blocked).toBe('no-current')
    expect(a.addTabbedWindow).not.toHaveBeenCalled()
  })
  it('leaves native and simple full-screen windows intact, and rejects a full-screen host', () => {
    const a = new Window(1), b = new Window(2), c = new Window(3), d = new Window(4)
    b.fullscreen = true; c.simpleFullscreen = true; d.destroyed = true
    expect(mergeNativeReaderWindows(a, [a, b, c, d], 'darwin').skipped).toEqual([
      { id: 2, reason: 'full-screen' }, { id: 3, reason: 'full-screen' }, { id: 4, reason: 'destroyed' }
    ])
    a.fullscreen = true
    expect(mergeNativeReaderWindows(a, [a, b], 'darwin').blocked).toBe('full-screen')
    a.fullscreen = false; a.simpleFullscreen = true
    expect(mergeNativeReaderWindows(a, [a, b], 'darwin').blocked).toBe('full-screen')
    expect(a.addTabbedWindow).not.toHaveBeenCalled()
  })
  it('restores minimized windows before adding them while retaining the requesting selection', () => {
    const a = new Window(1), b = new Window(2)
    a.minimized = true; b.minimized = true
    a.addTabbedWindow.mockImplementation(other => { expect(a.minimized).toBe(false); expect(other.minimized).toBe(false) })
    expect(mergeNativeReaderWindows(a, [a, b], 'darwin').mergedIds).toEqual([2])
    expect(a.restore).toHaveBeenCalledOnce(); expect(b.restore).toHaveBeenCalledOnce()
    expect(a.focus).toHaveBeenCalledOnce(); expect(b.focus).not.toHaveBeenCalled()
  })
  it('isolates one native failure and leaves all reader identities intact', () => {
    const a = new Window(1), b = new Window(2), c = new Window(3)
    a.addTabbedWindow.mockImplementation(other => { if (other === b) throw Error('Native grouping failed') })
    expect(mergeNativeReaderWindows(a, [a, b, c], 'darwin')).toEqual({ mergedIds: [3], skipped: [], failedIds: [2] })
    expect(b.destroyed).toBe(false)
  })
  it('rechecks a reader closed while a minimized window is restored', () => {
    const a = new Window(1), b = new Window(2)
    b.minimized = true; b.restore.mockImplementation(() => { b.destroyed = true })
    expect(mergeNativeReaderWindows(a, [a, b], 'darwin').skipped).toEqual([{ id: 2, reason: 'destroyed' }])
    expect(a.addTabbedWindow).not.toHaveBeenCalled()
  })
})

describe('native tab group inset lifetime', () => {
  it('clears both insets when a two-window group is split into single windows', () => {
    const groups = createNativeTabGroups()
    expect(groups.merge(1, [2])).toEqual([1, 2])
    expect(groups.detach(2)).toEqual([2, 1])
    expect(groups.merge(1, [])).toEqual([])
    expect(groups.merge(2, [])).toEqual([])
  })
  it('clears only the detached window while two or more grouped windows remain', () => {
    const groups = createNativeTabGroups()
    groups.merge(1, [2, 3])
    expect(groups.detach(2)).toEqual([2])
    expect(groups.merge(1, [])).toEqual([1, 3])
    expect(groups.detach(3)).toEqual([3, 1])
  })
  it('combines complete existing groups and adds native plus windows to the same group', () => {
    const groups = createNativeTabGroups()
    groups.merge(1, [2]); groups.merge(3, [4])
    expect(groups.merge(2, [3])).toEqual([1, 2, 3, 4])
    expect(groups.merge(4, [5])).toEqual([1, 2, 3, 4, 5])
    expect(groups.detach(1)).toEqual([1])
    expect(groups.merge(5, [])).toEqual([2, 3, 4, 5])
  })
  it('cleans up the remaining last member when another member closes', () => {
    const groups = createNativeTabGroups()
    groups.merge(1, [2, 3])
    expect(groups.close(2)).toEqual([2])
    expect(groups.close(1)).toEqual([1, 3])
    expect(groups.merge(3, [])).toEqual([])
    expect(groups.close(3)).toEqual([3])
  })
  it('does not create lone groups or duplicate members and permits detached windows to regroup', () => {
    const groups = createNativeTabGroups()
    expect(groups.merge(1, [1, 1])).toEqual([])
    expect(groups.merge(1, [2, 2, 1])).toEqual([1, 2])
    expect(groups.detach(99)).toEqual([99])
    expect(groups.detach(1)).toEqual([1, 2])
    expect(groups.merge(2, [3])).toEqual([2, 3])
    expect(groups.detach(1)).toEqual([1])
    expect(groups.detach(2)).toEqual([2, 3])
  })
})
