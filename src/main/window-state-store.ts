import { promises as fs } from 'node:fs'
import { isAbsolute, posix, win32 } from 'node:path'
import type { Preferences } from '../shared/types'
import { preferencePatch } from '../shared/preferences'
import { validSpaceId } from '../shared/spaces'
import { createSettingsWriter } from './settings-store'
import { validWindowBounds, type WindowBounds } from './window-layout'

export type WindowHistory = { entries: string[]; index: number }
export type SavedReaderWindow = {
  id: string
  kind: 'space' | 'home' | 'temporary'
  spaceId?: string
  temporaryFile?: string
  openPath: string | null
  prefs: Partial<Preferences>
  scroll: Record<string, string>
  history: WindowHistory
  bounds: WindowBounds
}
export type WindowState = { version: 1; windows: SavedReaderWindow[]; recentBounds?: WindowBounds }
export const WINDOW_STATE_LIMITS = { windows: 32, history: 100, scroll: 1000, bytes: 2 * 1024 * 1024, path: 4096, anchor: 1024 } as const

const forbidden = new Set(['__proto__', 'prototype', 'constructor'])
const fail = (): never => { throw new Error('ERR_WINDOW_STATE') }
const preferenceKeys = new Set(['fontSize','theme','fontFamily','lineHeight','readingWidth','mode','bilingualLayout','sidebar','sidebarTab','librarySort','voice','speed','model','ui'])
function record(value: unknown, keys?: ReadonlySet<string>): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return fail()
  const descriptors = Object.getOwnPropertyDescriptors(value)
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (forbidden.has(key) || keys && !keys.has(key) || descriptor.get || descriptor.set) return fail()
  }
  if (Object.getOwnPropertySymbols(value).length) return fail()
  return value as Record<string, unknown>
}
function list(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maximum) return fail()
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (key !== 'length' && !/^(0|[1-9]\d*)$/.test(key) || descriptor.get || descriptor.set) return fail()
  }
  if (Object.getOwnPropertySymbols(value).length) return fail()
  for (let index = 0; index < value.length; index++) if (!Object.hasOwn(value, index)) return fail()
  return value
}
function absolutePath(value: unknown, platform: NodeJS.Platform): string {
  if (typeof value !== 'string' || !value || value.length > WINDOW_STATE_LIMITS.path || /[\x00-\x1f\x7f]/.test(value)) return fail()
  const paths = platform === 'win32' ? win32 : posix
  if (!paths.isAbsolute(value) || paths.parse(value).root === value || value.split(platform === 'win32' ? /[/\\]/ : /\//).some(segment => segment === '.' || segment === '..')) return fail()
  if (platform === 'win32') {
    const normalized = value.replaceAll('/', '\\')
    if (!/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+\\?)/i.test(normalized) || /^\\\\[?.]\\/.test(normalized)) return fail()
    if (/[<>:"|?*]/.test(/^[a-z]:/i.test(normalized) ? normalized.slice(2) : normalized)) return fail()
  }
  return value
}
function identifier(value: unknown): string {
  if (!validSpaceId(value) || forbidden.has(value)) return fail()
  return value
}
function bounds(value: unknown): WindowBounds {
  const input = record(value, new Set(['x','y','width','height']))
  if (!validWindowBounds(input)) return fail()
  return { x: input.x, y: input.y, width: input.width, height: input.height }
}
function preferences(value: unknown): Partial<Preferences> {
  const input = record(value, preferenceKeys)
  if (typeof input.model === 'string' && (input.model.length > 512 || /[\x00-\x1f\x7f]/.test(input.model))) return fail()
  try { return preferencePatch(input) } catch { return fail() }
}

/** Capture only validated reader metadata. This never grants filesystem access to a restored path. */
export function parseWindowState(value: unknown, platform: NodeJS.Platform = process.platform, trimScroll = false): WindowState {
  const input = record(value, new Set(['version','windows','recentBounds']))
  if (input.version !== 1) return fail()
  const ids = new Set<string>()
  const windows = list(input.windows, WINDOW_STATE_LIMITS.windows).map(item => {
    const entry = record(item, new Set(['id','kind','spaceId','temporaryFile','openPath','prefs','scroll','history','bounds']))
    const id = identifier(entry.id)
    if (ids.has(id)) return fail()
    ids.add(id)
    if (!['space','home','temporary'].includes(entry.kind as string)) return fail()
    const kind = entry.kind as SavedReaderWindow['kind']
    if (kind === 'space' ? entry.temporaryFile !== undefined : entry.spaceId !== undefined) return fail()
    if (kind === 'home' && entry.temporaryFile !== undefined) return fail()
    const spaceId = kind === 'space' ? identifier(entry.spaceId) : undefined
    const temporaryFile = kind === 'temporary' ? absolutePath(entry.temporaryFile, platform) : undefined
    const openPath = entry.openPath === null ? null : absolutePath(entry.openPath, platform)
    const scroll = record(entry.scroll)
    let positions = Object.entries(scroll)
    if (!trimScroll && positions.length > WINDOW_STATE_LIMITS.scroll) return fail()
    for (const [path, anchor] of positions) {
      absolutePath(path, platform)
      if (typeof anchor !== 'string' || anchor.length > WINDOW_STATE_LIMITS.anchor || /[\x00-\x1f\x7f]/.test(anchor)) return fail()
    }
    if (trimScroll && positions.length > WINDOW_STATE_LIMITS.scroll) {
      positions = positions.slice(-WINDOW_STATE_LIMITS.scroll)
      if (openPath && Object.hasOwn(scroll, openPath) && !positions.some(([path]) => path === openPath)) positions[0] = [openPath, scroll[openPath]]
    }
    const savedScroll = Object.fromEntries(positions) as Record<string, string>
    const history = record(entry.history, new Set(['entries','index']))
    const entries = list(history.entries, WINDOW_STATE_LIMITS.history).map(path => absolutePath(path, platform))
    const index = history.index
    if (typeof index !== 'number' || !Number.isInteger(index) || (entries.length ? index < 0 || index >= entries.length : index !== -1)) return fail()
    return { id, kind, ...(spaceId ? {spaceId} : {}), ...(temporaryFile ? {temporaryFile} : {}), openPath, prefs: preferences(entry.prefs), scroll: savedScroll, history: {entries,index}, bounds: bounds(entry.bounds) }
  })
  const result: WindowState = { version: 1, windows, ...(input.recentBounds === undefined ? {} : {recentBounds:bounds(input.recentBounds)}) }
  if (Buffer.byteLength(JSON.stringify(result, null, 2), 'utf8') > WINDOW_STATE_LIMITS.bytes) return fail()
  return result
}

export function createWindowStateStore(file: string, { platform = process.platform }: { platform?: NodeJS.Platform } = {}) {
  if (!isAbsolute(file) || /[\x00-\x1f\x7f]/.test(file)) return fail()
  const writer = createSettingsWriter(file)
  return {
    async load(): Promise<WindowState> {
      await writer.flush().catch(() => undefined)
      let handle: Awaited<ReturnType<typeof fs.open>>
      try { handle = await fs.open(file, 'r') } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, windows: [] }
        throw error
      }
      let raw: string
      try {
        const stat = await handle.stat()
        if (!stat.isFile() || stat.size > WINDOW_STATE_LIMITS.bytes) return fail()
        const buffer = Buffer.alloc(WINDOW_STATE_LIMITS.bytes + 1)
        let length = 0
        while (length < buffer.length) {
          const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
          if (!bytesRead) break
          length += bytesRead
        }
        if (length > WINDOW_STATE_LIMITS.bytes) return fail()
        try { raw = new TextDecoder('utf-8', {fatal:true}).decode(buffer.subarray(0, length)) } catch { return fail() }
      } finally { await handle.close() }
      let value: unknown
      try { value = JSON.parse(raw) } catch { return fail() }
      return parseWindowState(value, platform)
    },
    async save(state: WindowState): Promise<void> {
      // Trim this recovery snapshot, never the space's own persisted scroll map.
      const snapshot = parseWindowState(state, platform, true)
      await writer.write(snapshot)
    },
    flush: () => writer.flush()
  }
}
