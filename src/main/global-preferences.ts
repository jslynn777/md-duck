import { promises as fs } from 'node:fs'
import { createSettingsWriter } from './settings-store'
import { globalPreferencePatch, type GlobalPreferences } from '../shared/preferences'
import type { Preferences } from '../shared/types'

/** One atomic application store; space files retain only reading/navigation state. */
export function createGlobalPreferences(path: string) {
  const writer = createSettingsWriter(path)
  let current: GlobalPreferences | null = null, loading: Promise<GlobalPreferences> | undefined
  let tail: Promise<unknown> = Promise.resolve()
  function load(seed: Preferences): Promise<GlobalPreferences> {
    if (current) return Promise.resolve({ ...current })
    return loading ??= (async () => {
      let raw: string | null
      try { raw = await fs.readFile(path, 'utf8') } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; raw = null }
      let saved: Partial<GlobalPreferences> = {}
      if (raw !== null) {
        let data: any
        try { data = JSON.parse(raw) } catch { throw Error('ERR_SPACE_SETTINGS') }
        if (!data || data.version !== 1 || !data.preferences) throw Error('ERR_SPACE_SETTINGS')
        saved = globalPreferencePatch(data.preferences)
      }
      const next = { theme: 'system', fontFamily: 'serif', lineHeight: 1.7, readingWidth: 'standard', ...globalPreferencePatch(seed), ...saved } as GlobalPreferences
      if (raw === null) await writer.write({ version: 1, preferences: next })
      current = next
      return { ...next }
    })()
  }
  function update(patch: Partial<Preferences>): Promise<GlobalPreferences> {
    const valid = globalPreferencePatch(patch)
    const task = tail.catch(() => undefined).then(async () => {
      if (!current) throw Error('ERR_SPACE_SETTINGS')
      const next = { ...current, ...valid }
      if (Object.keys(valid).length) await writer.write({ version: 1, preferences: next })
      current = next
      return { ...next }
    })
    tail = task
    return task
  }
  return { load, update, flush: async () => { await tail; await writer.flush() } }
}
