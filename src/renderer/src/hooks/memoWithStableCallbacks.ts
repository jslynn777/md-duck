import { createElement, memo, useLayoutEffect, useRef, type ComponentType } from 'react'

/** Keep changing handler closures current without invalidating the expensive child tree. */
export function memoWithStableCallbacks<P extends object>(Component: ComponentType<P>) {
  const Memoized = memo(Component)
  function StableCallbacks(props: P) {
    const committed = useRef(props)
    useLayoutEffect(() => { committed.current = props })
    const callbacks = useRef<Record<string, (...args: unknown[]) => unknown>>({})
    const stable = { ...props }
    for (const [key, value] of Object.entries(props)) {
      if (!key.startsWith('on') || typeof value !== 'function') continue
      if (!callbacks.current[key]) callbacks.current[key] = (...args) => {
        const callback = (committed.current as Record<string, unknown>)[key]
        return typeof callback === 'function' ? callback(...args) : undefined
      }
      ;(stable as Record<string, unknown>)[key] = callbacks.current[key]
    }
    return createElement(Memoized, stable)
  }
  StableCallbacks.displayName = `Stable(${Component.displayName ?? Component.name ?? 'Component'})`
  return memo(StableCallbacks)
}
