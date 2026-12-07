import { VOICES, type Preferences } from './types'

export const GLOBAL_PREFERENCE_KEYS = ['ui', 'theme', 'fontFamily', 'fontSize', 'lineHeight', 'readingWidth', 'voice', 'speed'] as const
export type GlobalPreferences = Pick<Preferences, typeof GLOBAL_PREFERENCE_KEYS[number]>
export function preferencePatch(input: unknown): Partial<Preferences> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('ERR_SPACE_SETTINGS')
  const values = input as Record<string, unknown>, result: Record<string, unknown> = {}
  const choices: Record<string, readonly string[]> = {
    ui: ['zh', 'en'], theme: ['system', 'paper', 'sepia', 'gray', 'black'], fontFamily: ['serif', 'sans', 'kaiti'], readingWidth: ['narrow', 'standard', 'wide'],
    voice: VOICES, mode: ['source', 'zh', 'bilingual'], bilingualLayout: ['parallel', 'interleaved', 'reveal'], sidebarTab: ['files', 'outline'], librarySort: ['name-asc', 'name-desc', 'title', 'manual']
  }
  for (const [key, allowed] of Object.entries(choices)) if (Object.hasOwn(values, key)) {
    if (typeof values[key] !== 'string' || !allowed.includes(values[key] as string)) throw Error('ERR_SPACE_SETTINGS')
    result[key] = values[key]
  }
  for (const [key, low, high] of [['fontSize', 12, 40], ['lineHeight', 1.2, 2.4], ['speed', .5, 2]] as const) if (Object.hasOwn(values, key)) {
    if (typeof values[key] !== 'number' || !Number.isFinite(values[key]) || values[key] < low || values[key] > high) throw Error('ERR_SPACE_SETTINGS')
    result[key] = values[key]
  }
  if (Object.hasOwn(values, 'sidebar')) { if (typeof values.sidebar !== 'boolean') throw Error('ERR_SPACE_SETTINGS'); result.sidebar = values.sidebar }
  if (Object.hasOwn(values, 'model')) { if (typeof values.model !== 'string') throw Error('ERR_SPACE_SETTINGS'); result.model = values.model }
  return result as Partial<Preferences>
}
export function globalPreferencePatch(input: Partial<Preferences>): Partial<GlobalPreferences> {
  const values = preferencePatch(input)
  return Object.fromEntries(GLOBAL_PREFERENCE_KEYS.filter(key => values[key] !== undefined).map(key => [key, values[key]]))
}
export function spacePreferencePatch(input: Partial<Preferences>): Partial<Preferences> {
  return Object.fromEntries(Object.entries(preferencePatch(input)).filter(([key]) => !(GLOBAL_PREFERENCE_KEYS as readonly string[]).includes(key)))
}
