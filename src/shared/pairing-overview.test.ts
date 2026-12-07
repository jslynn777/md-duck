import { describe, expect, it } from 'vitest'
import { parseDocumentCached } from './markdown-cache'
import { pairingOverview } from './pairing-overview'
import { inspectPairing } from './pairing-diagnostics'
import { alignTranslatedBlocks, createTranslationAlignment } from './translation-alignment'
import type { PairingInput } from './pairing-diagnostics'

function input(sourceText: string, zhText: string | null): PairingInput {
  return { sourceText, zhText, source: parseDocumentCached(sourceText), zh: zhText ? parseDocumentCached(zhText) : null }
}

describe('parse-free pairing overview', () => {
  it.each([
    ['# Guide\n\nRead carefully.', '# 指南\n\n请仔细阅读。'],
    ['<!-- block:a -->\n\nFirst.', '<!-- block:a -->\n\n第一。'],
    ['<!-- block:a -->\n\nFirst.\n\nExtra.', '<!-- block:a -->\n\n第一。'],
    ['<!-- block:a -->\n\nFirst.', '<!-- block:a -->\n\n# 第一'],
    ['<!-- block:a -->\n\nA\n\n<!-- block:b -->\n\nB', '<!-- block:b -->\n\n乙\n\n<!-- block:a -->\n\n甲'],
    ['Article', null]
  ])('agrees with full coverage for %s', (left, right) => {
    const data = input(left, right), summary = pairingOverview(data), full = inspectPairing(data)
    expect(summary).toMatchObject({ status: full.status, method: full.method, totalSource: full.totalSource,
      totalZh: full.totalZh, pairedSource: full.pairedSource, pairedZh: full.pairedZh, independent: full.independent, sidecar: full.sidecar })
    expect(summary.issues).toEqual([])
  })

  it('uses existing parsed blocks/alignment without parsing the supplied text for line locations', () => {
    const data = input('# Guide\n\nRead carefully.', '# 指南\n\n请仔细阅读。')
    const rows = alignTranslatedBlocks(data.source.blocks, data.zh!.blocks, data.sourceText, data.zhText!, null)
    const result = pairingOverview({ ...data, sourceText: 'no matching AST needed', zhText: 'not used for a second parse' }, rows)
    expect(result).toMatchObject({ method: 'structural', pairedSource: 2, totalSource: 2, totalZh: 2 })
  })

  it('keeps partially valid fingerprint coverage distinct from provisional pairs', () => {
    const data = input('# Guide\n\nOriginal.', '# 指南\n\n原稿。')
    const alignment = createTranslationAlignment(data.sourceText, data.zhText!)
    const changed = { ...input('# Guide\n\nRevised.', data.zhText), alignment }
    expect(pairingOverview(changed)).toMatchObject({ status: 'partial', sidecar: 'valid', lockedPairs: 1, structuralPairs: 1 })
  })

  it('does not claim complete verification when parsing already found duplicate markers', () => {
    const data = input('<!-- block:a -->\n\nFirst\n\n<!-- block:a -->\n\nSecond', '<!-- block:a -->\n\n一\n\n二')
    expect(pairingOverview(data).status).toBe('partial')
    expect(inspectPairing(data).issues.some(issue => issue.kind === 'duplicate-marker')).toBe(true)
  })
})
