import { createRequire } from 'node:module'
import { join } from 'node:path'

export type NativeWindowState = { tabBarVisible: boolean; windowNumber: number; groupWindowNumbers: number[] }
type NativeWindowBridge = { readWindowState: (handle: Buffer) => NativeWindowState | null }
let bridge: NativeWindowBridge | undefined

/** Only main calls this with a live BrowserWindow's native handle. Never expose
 * native pointers or the binding to renderer IPC. The addon validates the handle
 * against AppKit's live windows before accessing it. */
export function readNativeWindowState(window: { isDestroyed(): boolean; getNativeWindowHandle(): Buffer }): NativeWindowState | null {
  if (process.platform !== 'darwin' || window.isDestroyed()) return null
  bridge ??= createRequire(join(__dirname, 'index.js'))(join(__dirname, 'native/mac-window-state.node')) as NativeWindowBridge
  return bridge.readWindowState(window.getNativeWindowHandle())
}
