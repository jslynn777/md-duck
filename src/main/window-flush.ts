import { randomUUID } from 'node:crypto'

/** A renderer may only acknowledge its own capture request; late replies cannot release another window. */
export function createWindowFlushGate(options: { send: (windowId: number, requestId: string) => void; timeoutMs?: number }) {
  const pending = new Map<string, { windowId: number; finish: (success: boolean) => void }>()
  return {
    request(windowId: number): Promise<void> {
      return new Promise((resolve, reject) => {
        const requestId = randomUUID()
        const finish = (success: boolean) => {
          clearTimeout(timer)
          pending.delete(requestId)
          success ? resolve() : reject(new Error('ERR_WINDOW_FLUSH'))
        }
        const timer = setTimeout(() => finish(false), options.timeoutMs ?? 8000)
        pending.set(requestId, { windowId, finish })
        try { options.send(windowId, requestId) } catch { finish(false) }
      })
    },
    acknowledge(windowId: number, requestId: string, success: boolean) {
      const request = pending.get(requestId)
      if (request?.windowId !== windowId) return false
      request.finish(success === true)
      return true
    },
    closed(windowId: number) {
      for (const request of pending.values()) if (request.windowId === windowId) request.finish(true)
    }
  }
}
