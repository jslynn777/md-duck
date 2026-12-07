import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { createReadingPositionStore } from './reading-position-store'

export function visibleReadingKey(root: HTMLElement | null): string | undefined {
  const container = root?.querySelector<HTMLElement>('[data-reading-column="source"]') ?? root
  if (!container) return
  const top = container.getBoundingClientRect().top
  for (const block of container.querySelectorAll<HTMLElement>('[data-key]')) {
    if (block.getBoundingClientRect().bottom > top + 4) return block.dataset.key || undefined
  }
}

export function useReadingPosition(options: {
  root: RefObject<HTMLDivElement | null>; scope: string; path?: string
  blocked: () => boolean; save: (path: string, key: string) => Promise<unknown>
}) {
  const latest = useRef(options); latest.current = options
  const store = useRef<ReturnType<typeof createReadingPositionStore> | null>(null)
  if (!store.current) store.current = createReadingPositionStore({ save: (path, key) => latest.current.save(path, key) })
  const frame = useRef(0)
  const capture = useCallback(() => {
    const current = latest.current
    if (!current.path || current.blocked()) return
    const key = visibleReadingKey(current.root.current)
    if (key) store.current!.remember(current.scope, current.path, key)
  }, [])
  const onScroll = useCallback(() => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => { frame.current = 0; capture() })
  }, [capture])
  const flush = useCallback(() => {
    if (frame.current) cancelAnimationFrame(frame.current)
    frame.current = 0; capture()
    return store.current!.flush()
  }, [capture])
  useEffect(() => {
    const save = () => { void flush().catch(() => {}) }
    const hide = () => { if (document.visibilityState === 'hidden') save() }
    window.addEventListener('pagehide', save); document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pagehide', save); document.removeEventListener('visibilitychange', hide)
      if (frame.current) cancelAnimationFrame(frame.current)
      void store.current!.dispose().catch(() => {})
    }
  }, [flush])
  return { onScroll, flush, capture, get: store.current.get, relocate: store.current.relocate }
}
