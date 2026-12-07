import { isAbsolute } from 'node:path'
import { preferencePatch } from '../shared/preferences'
import type { Preferences } from '../shared/types'

export type ReaderViewSnapshot = { openPath: string | null; prefs: Preferences; scroll: Record<string, string>; history: { entries: string[]; index: number } }
export type ReaderViewSeed = { openPath?: string | null; prefs?: Partial<Preferences>; scroll?: Record<string, string>; history?: ReaderViewSnapshot['history'] }
const validPath = (path: unknown): path is string => typeof path === 'string' && isAbsolute(path) && !/[\x00-\x1f]/.test(path)
export function createReaderView(seed: ReaderViewSeed | undefined, defaults: Omit<ReaderViewSnapshot, 'history'>): ReaderViewSnapshot {
  const openPath = seed && Object.hasOwn(seed, 'openPath') ? seed.openPath ?? null : defaults.openPath
  if (openPath !== null && !validPath(openPath)) throw Error('ERR_SPACE_SETTINGS')
  const scroll = { ...(seed?.scroll ?? defaults.scroll) }
  if (Object.entries(scroll).some(([path, key]) => !validPath(path) || typeof key !== 'string')) throw Error('ERR_SPACE_SETTINGS')
  const history = seed?.history ? { entries: [...seed.history.entries], index: seed.history.index } : { entries: openPath ? [openPath] : [], index: openPath ? 0 : -1 }
  if (!Array.isArray(history.entries) || history.entries.length > 100 || !history.entries.every(validPath) || !Number.isInteger(history.index) || history.index < -1 || history.index >= history.entries.length || history.entries.length > 0 && history.index < 0) throw Error('ERR_SPACE_SETTINGS')
  return { openPath, prefs: { ...defaults.prefs, ...preferencePatch(seed?.prefs ?? {}) }, scroll, history }
}
export function pushReaderHistory(view: ReaderViewSnapshot, path: string) {
  if (view.history.entries[view.history.index] === path) return
  view.history.entries = [...view.history.entries.slice(0, view.history.index + 1), path].slice(-100)
  view.history.index = view.history.entries.length - 1
}
export function snapshotReaderView(view: ReaderViewSnapshot): ReaderViewSnapshot {
  return { openPath: view.openPath, prefs: { ...view.prefs }, scroll: { ...view.scroll }, history: { entries: [...view.history.entries], index: view.history.index } }
}
