export type ReadingPosition = { scope: string; path: string; key: string }
type Options = { save: (path: string, key: string) => Promise<unknown>; delay?: number }

/** Local updates are synchronous; disk writes are coalesced and serialized per active session. */
export function createReadingPositionStore({ save, delay = 250 }: Options) {
  const cache = new Map<string, ReadingPosition>(), pending = new Map<string, ReadingPosition>()
  const persisted = new Map<string, string>()
  let timer: ReturnType<typeof setTimeout> | undefined, chain = Promise.resolve()
  const id = (scope: string, path: string) => `${scope}\0${path}`
  const cancelTimer = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined }
  const flush = () => {
    cancelTimer()
    const batch = [...pending.entries()]; pending.clear()
    const run = chain.then(async () => {
      let failure: unknown
      for (const [identity, position] of batch) {
        if (persisted.get(identity) === position.key) continue
        try { await save(position.path, position.key); persisted.set(identity, position.key) }
        catch (error) {
          // Keep the latest value for an explicit retry without replaying stale positions.
          if (!pending.has(identity) && cache.get(identity)?.key === position.key) pending.set(identity, position)
          failure ??= error
        }
      }
      if (failure) throw failure
    })
    chain = run.catch(() => {})
    return run
  }
  return {
    get(scope: string, path: string, fallback?: string) { return cache.get(id(scope, path))?.key ?? fallback },
    remember(scope: string, path: string, key: string) {
      if (!path || !key) return
      const identity = id(scope, path)
      if (cache.get(identity)?.key === key) return
      const position = { scope, path, key }
      cache.set(identity, position); pending.set(identity, position)
      cancelTimer(); timer = setTimeout(() => { void flush().catch(() => {}) }, delay)
    },
    relocate(scope: string, mapPath: (path: string) => string) {
      for (const storage of [cache, pending]) for (const [identity, value] of [...storage]) {
        if (value.scope !== scope) continue
        const path = mapPath(value.path)
        if (path !== value.path) { storage.delete(identity); storage.set(id(scope, path), { ...value, path }) }
      }
      persisted.clear()
    },
    flush,
    dispose() { cancelTimer(); return flush() }
  }
}
