type NativeTabsBridge = {
  read: () => Promise<unknown>
  subscribe: (listener: (visible: unknown) => void) => () => void
  apply: (visible: boolean) => void
}

/** Main owns the native AppKit tab state. A late initial read must not undo a push. */
export function observeNativeTabs(platform: string, bridge: NativeTabsBridge): () => void {
  if (platform !== 'darwin') return () => {}
  let live = true, revision = 0
  const off = bridge.subscribe(visible => {
    if (!live || typeof visible !== 'boolean') return
    revision++
    bridge.apply(visible)
  })
  const requestedAt = revision
  void bridge.read().then(visible => {
    if (live && revision === requestedAt && typeof visible === 'boolean') bridge.apply(visible)
  }).catch(() => {})
  return () => { live = false; off() }
}
