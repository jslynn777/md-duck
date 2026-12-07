type FlushActions = {
  capture: () => void
  flush: () => Promise<unknown>
  persist: () => boolean
  complete: (requestId: string, success: boolean) => Promise<unknown>
}

/** Closing is coordinated by main; always acknowledge, even when storage fails.
 * Unsaved paragraph confirmation remains the separate beforeunload safeguard. */
export async function flushWindowBeforeClose(requestId: string, actions: FlushActions): Promise<void> {
  let success = false
  try {
    actions.capture()
    await actions.flush()
    success = actions.persist()
  } catch { /* Main keeps the reader open on a failed flush. */ }
  finally { await actions.complete(requestId, success).catch(() => {}) }
}
