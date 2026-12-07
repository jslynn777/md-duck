import { describe, expect, it } from 'vitest'
import { remapTranslationBaseline, translationBaseline } from './translation-provenance'

describe('translation provenance separate from visual alignment', () => {
  const previous = { sourceHash: 'old', targetHash: 'target', pairs: [{ sourceKey: 'source-before', targetKey: 'target-before', sourceFingerprint: 'translated-source', targetFingerprint: 'translated-target' }], metadataFingerprints: { 'meta:title': 'translated-title' } }
  it('reads legacy v1 and v2 records without changing their meaning', () => {
    expect(translationBaseline(previous)).toEqual({ sourceHash: 'old', pairs: previous.pairs, metadataFingerprints: previous.metadataFingerprints })
    expect(translationBaseline({ sourceHash: 'v1', pairs: [{ sourceKey: 'one', targetKey: '一' }] })).toEqual({ sourceHash: 'v1', pairs: [{ sourceKey: 'one', targetKey: '一' }], metadataFingerprints: {} })
  })
  it('keeps translated fingerprints while relocating the paragraph identity', () => {
    const result = remapTranslationBaseline(previous, [{ side: 'source', beforeKey: 'source-before', afterKey: 'id:locked' }])
    expect(result.pairs[0]).toMatchObject({ sourceKey: 'id:locked', sourceFingerprint: 'translated-source', targetFingerprint: 'translated-target' })
    expect(previous.pairs[0].sourceKey).toBe('source-before')
  })
  it('does not use current alignment as a translation baseline when explicit provenance is unknown or corrupt', () => {
    const unknown = { sourceHash: '', pairs: [], metadataFingerprints: {} }
    expect(translationBaseline({ ...previous, sourceHash: 'current', translationBaseline: unknown })).toEqual(unknown)
    expect(translationBaseline({ ...previous, translationBaseline: { sourceHash: 'bad', pairs: [{}] } })).toEqual(unknown)
  })
})
