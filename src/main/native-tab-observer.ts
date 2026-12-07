export type NativeTabReader<T> = (window: T) => { tabBarVisible: boolean } | null
type WindowIdentity = { id: number; isDestroyed(): boolean }

/** AppKit can regroup windows without an Electron menu event (dragging, native
 * split, or toggle-tab-bar). Read every live window rather than infer membership
 * from our own commands. Reads are synchronous on the main thread. */
export function createNativeTabObserver<T extends WindowIdentity>(options: {
  windows: () => readonly T[]
  read: NativeTabReader<T>
  apply: (window: T, visible: boolean) => void
  onError?: (error: unknown) => void
  platform?: NodeJS.Platform
  interval?: number
}) {
  const states = new Map<number, boolean>()
  let timer: ReturnType<typeof setInterval> | undefined
  let errorReported = false
  function refresh() {
    if ((options.platform ?? process.platform) !== 'darwin') return
    const live = new Set<number>()
    for (const window of options.windows()) {
      if (window.isDestroyed()) continue
      live.add(window.id)
      try {
        const state = options.read(window)
        // A window can temporarily leave NSApp.windows during native dragging.
        // Keep the last valid state until it is available again.
        if (!state || typeof state.tabBarVisible !== 'boolean' || window.isDestroyed()) continue
        if (states.get(window.id) !== state.tabBarVisible) {
          options.apply(window, state.tabBarVisible)
          states.set(window.id, state.tabBarVisible)
        }
      } catch (error) {
        if (!errorReported) { errorReported = true; options.onError?.(error) }
      }
    }
    for (const id of states.keys()) if (!live.has(id)) states.delete(id)
  }
  return {
    refresh,
    start() {
      if ((options.platform ?? process.platform) !== 'darwin' || timer) return
      refresh()
      timer = setInterval(refresh, options.interval ?? 250)
      timer.unref?.()
    },
    stop() { if (timer) clearInterval(timer); timer = undefined; states.clear() }
  }
}
