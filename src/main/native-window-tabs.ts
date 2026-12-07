/** Narrow native surface: tab grouping never replaces a reader or touches webContents. */
export type NativeTabWindow<T> = {
  id: number
  isDestroyed(): boolean
  isFullScreen(): boolean
  isSimpleFullScreen?(): boolean
  isMinimized(): boolean
  restore(): void
  addTabbedWindow(window: T): void
  show(): void
  focus(): void
}
export type NativeTabMergeResult = {
  mergedIds: number[]
  skipped: { id: number; reason: 'destroyed' | 'full-screen' | 'host-unavailable' }[]
  failedIds: number[]
  blocked?: 'unsupported' | 'no-current' | 'full-screen'
}

/** Explicit AppKit grouping also works for hiddenInset windows, whose automatic
 * mergeAllWindows action is disabled by Electron. Full-screen transitions are
 * asynchronous, so leave those windows intact rather than forcing them out. */
export function mergeNativeReaderWindows<T extends NativeTabWindow<T>>(
  current: T | null | undefined, windows: readonly T[], platform: NodeJS.Platform = process.platform
): NativeTabMergeResult {
  const result: NativeTabMergeResult = { mergedIds: [], skipped: [], failedIds: [] }
  if (platform !== 'darwin') return { ...result, blocked: 'unsupported' }
  if (!current || current.isDestroyed() || !windows.includes(current)) return { ...result, blocked: 'no-current' }
  const fullScreen = (window: T) => window.isFullScreen() || Boolean(window.isSimpleFullScreen?.())
  if (fullScreen(current)) return { ...result, blocked: 'full-screen' }
  const seen = new Set([current.id])
  for (const window of windows) {
    if (seen.has(window.id)) continue
    seen.add(window.id)
    if (window.isDestroyed()) { result.skipped.push({ id: window.id, reason: 'destroyed' }); continue }
    if (fullScreen(window)) { result.skipped.push({ id: window.id, reason: 'full-screen' }); continue }
    if (current.isDestroyed() || fullScreen(current)) { result.skipped.push({ id: window.id, reason: 'host-unavailable' }); continue }
    try {
      // The explicit user action includes minimized readers; restore their existing
      // native windows before grouping, retaining the same renderer and view state.
      if (current.isMinimized()) current.restore()
      if (window.isMinimized()) window.restore()
      if (current.isDestroyed() || fullScreen(current)) { result.skipped.push({ id: window.id, reason: 'host-unavailable' }); continue }
      if (window.isDestroyed()) { result.skipped.push({ id: window.id, reason: 'destroyed' }); continue }
      current.addTabbedWindow(window)
      result.mergedIds.push(window.id)
    } catch { result.failedIds.push(window.id) }
  }
  // Keep the requesting article selected after grouping other native windows.
  if (result.mergedIds.length && !current.isDestroyed()) {
    current.show()
    current.focus()
  }
  return result
}

/** Tracks only the native tab groups created by our explicit commands. A group
 * of one has no visible tab bar, so its final member must lose the inset too. */
export function createNativeTabGroups() {
  const groups = new Map<number, Set<number>>()
  function merge(hostId: number, mergedIds: readonly number[]): number[] {
    const members = new Set<number>()
    for (const id of [hostId, ...mergedIds]) {
      for (const member of groups.get(id) ?? [id]) members.add(member)
    }
    if (members.size < 2) return []
    for (const id of members) groups.set(id, members)
    return [...members]
  }
  function detach(id: number): number[] {
    const members = groups.get(id)
    groups.delete(id)
    if (!members) return [id]
    members.delete(id)
    if (members.size === 1) {
      const remaining = [...members][0]
      groups.delete(remaining)
      return [id, remaining]
    }
    return [id]
  }
  return { merge, detach, close: detach }
}
