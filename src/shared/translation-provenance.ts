import type { TranslationBaseline, TranslationPair } from './translation'

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
function pair(value: unknown): value is TranslationPair {
  return record(value) && typeof value.sourceKey === 'string' && typeof value.targetKey === 'string' &&
    ['sourceFingerprint', 'targetFingerprint'].every(key => value[key] === undefined || typeof value[key] === 'string') &&
    ['sourceIndex', 'targetIndex'].every(key => value[key] === undefined || Number.isInteger(value[key]) && (value[key] as number) >= 0)
}

/** Legacy v1/v2 sidecars used their alignment fields as translation provenance.
 * An invalid explicit baseline never falls back to a newer alignment snapshot.
 */
export function translationBaseline(recordValue: unknown): TranslationBaseline {
  const unknown = { sourceHash: '', pairs: [], metadataFingerprints: {} }
  if (!record(recordValue)) return unknown
  const value = Object.hasOwn(recordValue, 'translationBaseline') ? recordValue.translationBaseline : recordValue
  if (!record(value) || typeof value.sourceHash !== 'string' || !Array.isArray(value.pairs) || !value.pairs.every(pair)) return unknown
  const metadata = value.metadataFingerprints
  if (metadata !== undefined && (!record(metadata) || !Object.values(metadata).every(value => typeof value === 'string'))) return unknown
  return { sourceHash: value.sourceHash, pairs: value.pairs.map(item => ({ ...item })), metadataFingerprints: { ...(metadata as Record<string, string> | undefined) } }
}

/** Updating an identity after a local edit does not assert that its content was translated. */
export function remapTranslationBaseline(value: unknown, changes: Array<{ side: 'source' | 'zh'; beforeKey: string; afterKey: string }>): TranslationBaseline {
  const baseline = translationBaseline(value)
  const source = new Map(changes.filter(change => change.side === 'source').map(change => [change.beforeKey, change.afterKey]))
  const target = new Map(changes.filter(change => change.side === 'zh').map(change => [change.beforeKey, change.afterKey]))
  return { ...baseline, pairs: baseline.pairs.map(pair => ({ ...pair, sourceKey: source.get(pair.sourceKey) ?? pair.sourceKey, targetKey: target.get(pair.targetKey) ?? pair.targetKey })) }
}
