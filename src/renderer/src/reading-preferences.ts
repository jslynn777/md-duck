import type { Preferences } from '../../shared/types'

export const READING_DEFAULTS = {
  theme: 'system', fontFamily: 'serif', fontSize: 18, lineHeight: 1.8,
  readingWidth: 'standard', bilingualLayout: 'parallel'
} as const

/** Old spaces may predate appearance settings. Read defaults without rewriting their records. */
export function readingPreferences(prefs: Partial<Preferences>) {
  const number = (value: number | undefined, fallback: number, low: number, high: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback
  return {
    theme: prefs.theme ?? READING_DEFAULTS.theme,
    fontFamily: prefs.fontFamily ?? READING_DEFAULTS.fontFamily,
    fontSize: number(prefs.fontSize, READING_DEFAULTS.fontSize, 12, 40),
    lineHeight: number(prefs.lineHeight, READING_DEFAULTS.lineHeight, 1.2, 2.4),
    readingWidth: prefs.readingWidth ?? READING_DEFAULTS.readingWidth,
    bilingualLayout: prefs.bilingualLayout ?? READING_DEFAULTS.bilingualLayout
  }
}
