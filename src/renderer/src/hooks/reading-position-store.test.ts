import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReadingPositionStore } from './reading-position-store'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('reading position write coalescing', () => {
  it('updates local recovery synchronously but writes only the last position after a scrolling burst', async () => {
    const save = vi.fn(async () => {}), store = createReadingPositionStore({ save })
    for (let index = 0; index < 30; index++) store.remember('space', 'article.md', `block-${index}`)
    expect(store.get('space', 'article.md')).toBe('block-29')
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(249); expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1); expect(save).toHaveBeenCalledExactlyOnceWith('article.md', 'block-29')
    store.remember('space', 'article.md', 'block-29')
    await store.flush(); expect(save).toHaveBeenCalledTimes(1)
  })

  it('preserves quick article switching before the debounce fires and separates spaces', async () => {
    const save = vi.fn(async () => {}), store = createReadingPositionStore({ save })
    store.remember('space-a', 'a.md', 'last-a')
    store.remember('space-a', 'b.md', 'last-b')
    expect(store.get('space-a', 'a.md', 'outdated-disk')).toBe('last-a')
    expect(store.get('space-b', 'a.md', 'other-space')).toBe('other-space')
    await store.flush()
    expect(save.mock.calls).toEqual([['a.md', 'last-a'], ['b.md', 'last-b']])
  })

  it('serializes an older slow write before a newer position', async () => {
    let release!: () => void
    const save = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve })).mockResolvedValue(undefined)
    const store = createReadingPositionStore({ save })
    store.remember('s', 'a.md', 'old'); const old = store.flush()
    await Promise.resolve()
    store.remember('s', 'a.md', 'new'); const next = store.flush()
    expect(save).toHaveBeenCalledTimes(1)
    release(); await old; await next
    expect(save.mock.calls).toEqual([['a.md', 'old'], ['a.md', 'new']])
    expect(store.get('s', 'a.md')).toBe('new')
  })

  it('keeps failed writes retryable without losing other queued documents', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('disk unavailable')).mockResolvedValue(undefined)
    const store = createReadingPositionStore({ save })
    store.remember('s', 'a.md', 'a1'); store.remember('s', 'b.md', 'b1')
    await expect(store.flush()).rejects.toThrow('disk unavailable')
    expect(save).toHaveBeenCalledWith('b.md', 'b1')
    await store.flush()
    expect(save.mock.calls).toEqual([['a.md', 'a1'], ['b.md', 'b1'], ['a.md', 'a1']])
  })

  it('relocates cached and pending keys together, and flushes on disposal', async () => {
    const save = vi.fn(async () => {}), store = createReadingPositionStore({ save })
    store.remember('s', 'old/article.md', 'block-a')
    store.relocate('s', path => path.replace('old/', 'archived/'))
    expect(store.get('s', 'old/article.md')).toBeUndefined()
    expect(store.get('s', 'archived/article.md')).toBe('block-a')
    await store.dispose(); await vi.runAllTimersAsync()
    expect(save).toHaveBeenCalledExactlyOnceWith('archived/article.md', 'block-a')
  })
})
