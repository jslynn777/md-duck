import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWindowFlushGate } from './window-flush'

afterEach(() => vi.useRealTimers())
describe('window capture before shutdown', () => {
  it('waits for every reader before allowing the final recovery snapshot', async () => {
    const requests = new Map<number, string>(), snapshot = vi.fn()
    const gate = createWindowFlushGate({ send: (window, id) => { requests.set(window, id) } })
    const completed = Promise.all([gate.request(1), gate.request(2)]).then(snapshot)
    expect(gate.acknowledge(2, requests.get(1)!, true)).toBe(false)
    gate.acknowledge(1, requests.get(1)!, true)
    await Promise.resolve()
    expect(snapshot).not.toHaveBeenCalled()
    gate.acknowledge(2, requests.get(2)!, true)
    await completed
    expect(snapshot).toHaveBeenCalledOnce()
    expect(gate.acknowledge(1, requests.get(1)!, true)).toBe(false)
  })
  it('keeps shutdown incomplete when a draft cannot be persisted or a reader stops responding', async () => {
    vi.useFakeTimers()
    let id = ''
    const gate = createWindowFlushGate({ timeoutMs: 20, send: (_window, request) => { id = request } })
    const failed = expect(gate.request(1)).rejects.toThrow('ERR_WINDOW_FLUSH')
    gate.acknowledge(1, id, false)
    await failed
    const timeout = expect(gate.request(1)).rejects.toThrow('ERR_WINDOW_FLUSH')
    await vi.advanceTimersByTimeAsync(20)
    await timeout
    expect(gate.acknowledge(1, id, true)).toBe(false)
  })
  it('releases only requests for an already closed window', async () => {
    const ids = new Map<number, string>(), second = vi.fn()
    const gate = createWindowFlushGate({ send: (window, id) => { ids.set(window, id) } })
    const one = gate.request(1), two = gate.request(2).then(second)
    gate.closed(1)
    await one
    expect(second).not.toHaveBeenCalled()
    gate.acknowledge(2, ids.get(2)!, true)
    await two
  })
})
