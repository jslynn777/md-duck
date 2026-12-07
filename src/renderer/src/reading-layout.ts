import type { Preferences } from '../../shared/types'
import { readingPreferences } from './reading-preferences'

/** Only preferences that can move the visible paragraph require a saved viewport anchor. */
export function readingGeometryChanged(previous: Partial<Preferences>, next: Partial<Preferences>): boolean {
  const before = readingPreferences(previous), after = readingPreferences(next)
  return before.fontSize !== after.fontSize || before.fontFamily !== after.fontFamily
    || before.lineHeight !== after.lineHeight || before.readingWidth !== after.readingWidth
    || before.bilingualLayout !== after.bilingualLayout
    || (previous.mode ?? 'source') !== (next.mode ?? 'source')
    || (previous.sidebar ?? true) !== (next.sidebar ?? true)
}
