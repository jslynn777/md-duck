import { parseDocument } from './markdown'
import { alignBlockPairs, type AlignmentAnchor } from './structural-alignment'
import type { AlignRow, Block } from './types'
import type { TranslationAlignment } from './translation'

/** A content-version fingerprint, not a security or authentication primitive. */
export function translationContentHash(text: string): string {
  let hash = 0xcbf29ce484222325n
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index))
    hash = BigInt.asUintN(64, hash * 0x100000001b3n)
  }
  return `${text.length}:${hash.toString(16)}`
}

/** Stable across document insertions and marker insertion; includes nested block content. */
export function blockContentFingerprint(block: Block): string {
  let content = block.source.replace(/\r\n?/g, '\n')
  // Only strip the actual leading declaration. Marker examples inside code/prose are content.
  if (block.id && block.kind !== 'code') {
    const marker = new RegExp(`^(\\s*(?:(?:[-+*>]|\\d+[.)])\\s+(?:\\[[ xX]\\]\\s+)?)?)<!--\\s*block:${block.id}\\s*-->`)
    content = content.replace(marker, '$1')
  }
  content = content.trim()
  return translationContentHash(JSON.stringify([block.kind, block.depth, block.marker ?? null, block.checked ?? null, content]))
}

/** Sidecars are untrusted files: validate before dereferencing pairs or fingerprints. */
export function isTranslationAlignment(value: unknown): value is TranslationAlignment {
  if (!value || typeof value !== 'object') return false
  const item = value as TranslationAlignment
  if (item.version !== undefined && item.version !== 1 && item.version !== 2) return false
  if (typeof item.sourceHash !== 'string' || typeof item.targetHash !== 'string' || !Array.isArray(item.pairs)) return false
  return item.pairs.every(pair => pair && typeof pair.sourceKey === 'string' && typeof pair.targetKey === 'string' &&
    (pair.sourceFingerprint === undefined || typeof pair.sourceFingerprint === 'string') &&
    (pair.targetFingerprint === undefined || typeof pair.targetFingerprint === 'string') &&
    (pair.sourceIndex === undefined || Number.isInteger(pair.sourceIndex) && pair.sourceIndex >= 0) &&
    (pair.targetIndex === undefined || Number.isInteger(pair.targetIndex) && pair.targetIndex >= 0) &&
    (item.version !== 2 || typeof pair.sourceFingerprint === 'string' && typeof pair.targetFingerprint === 'string'))
}

/** New sidecars carry per-block fingerprints, so a local edit does not unlock the whole article. */
export function createTranslationAlignment(
  sourceText: string, targetText: string,
  source = parseDocument(sourceText, '').blocks, target = parseDocument(targetText, '').blocks,
  rows = alignBlockPairs(source, target).rows
): TranslationAlignment {
  const left = new Map(source.map((block, index) => [block.key, index]))
  const right = new Map(target.map((block, index) => [block.key, index]))
  return {
    version: 2, sourceHash: translationContentHash(sourceText), targetHash: translationContentHash(targetText),
    pairs: rows.flatMap(row => {
      if (!row.source || !row.zh || !left.has(row.source.key) || !right.has(row.zh.key)) return []
      return [{ sourceKey: row.source.key, targetKey: row.zh.key,
        sourceFingerprint: blockContentFingerprint(row.source), targetFingerprint: blockContentFingerprint(row.zh),
        sourceIndex: left.get(row.source.key)!, targetIndex: right.get(row.zh.key)! }]
    })
  }
}

export type AlignmentInspection = {
  alignment: TranslationAlignment | null
  state: 'absent' | 'valid' | 'stale' | 'invalid'
  anchors: AlignmentAnchor[]
  recoveredPairs: number
  totalPairs: number
}

/** Recover only verifiable unchanged blocks. Ambiguous repetitions are left to soft alignment. */
export function inspectTranslationAlignment(
  source: Block[], target: Block[], sourceText: string, targetText: string, alignment: unknown
): AlignmentInspection {
  const result = (state: AlignmentInspection['state'], anchors: AlignmentAnchor[] = [], totalPairs = 0): AlignmentInspection =>
    ({ state, anchors, recoveredPairs: anchors.length, totalPairs, alignment: state === 'valid' && isTranslationAlignment(alignment) ? alignment : null })
  if (alignment == null) return result('absent')
  if (!isTranslationAlignment(alignment)) return result('invalid')
  const wholeMatches = alignment.sourceHash === translationContentHash(sourceText) && alignment.targetHash === translationContentHash(targetText)
  const v2 = alignment.version === 2 || alignment.pairs.some(pair => pair.sourceFingerprint !== undefined || pair.targetFingerprint !== undefined)
  if (!v2) {
    if (!wholeMatches) return result('stale', [], alignment.pairs.length)
    const exact = source.length === target.length && alignment.pairs.length === source.length && source.every((left, index) =>
      alignment.pairs[index].sourceKey === left.key && alignment.pairs[index].targetKey === target[index].key && sameShape(left, target[index]))
    if (!exact && !(source.length === target.length && matchesLegacyStructure(source, target, alignment))) return result('invalid', [], alignment.pairs.length)
    return result('valid', source.map((block, index) => ({ source: index, target: index, key: `t:${block.key}` })), alignment.pairs.length)
  }
  if (alignment.pairs.some(pair => !pair.sourceFingerprint || !pair.targetFingerprint)) return result('invalid', [], alignment.pairs.length)
  const resolver = (blocks: Block[], side: 'source' | 'target') => {
    const fingerprints = new Map<string, number[]>()
    blocks.forEach((block, index) => {
      const fingerprint = blockContentFingerprint(block)
      fingerprints.set(fingerprint, [...fingerprints.get(fingerprint) ?? [], index])
    })
    const originalCounts = new Map<string, number>()
    alignment.pairs.forEach(pair => {
      const fingerprint = pair[`${side}Fingerprint`]!
      originalCounts.set(fingerprint, (originalCounts.get(fingerprint) ?? 0) + 1)
    })
    return (pair: TranslationAlignment['pairs'][number]) => {
      const fingerprint = pair[`${side}Fingerprint`]!, candidates = fingerprints.get(fingerprint) ?? []
      if (candidates.length === 1 && originalCounts.get(fingerprint) === 1) return candidates[0]
      // A duplicate can only be recovered by its original key while the entire version is unchanged.
      if (wholeMatches) return candidates.find(index => blocks[index].key === pair[`${side}Key`])
      return undefined
    }
  }
  const findSource = resolver(source, 'source'), findTarget = resolver(target, 'target')
  const usedSource = new Set<number>(), usedTarget = new Set<number>(), anchors: AlignmentAnchor[] = []
  for (const pair of alignment.pairs) {
    const left = findSource(pair), right = findTarget(pair)
    if (left === undefined || right === undefined || usedSource.has(left) || usedTarget.has(right)) continue
    if (!sameShape(source[left], target[right]) || source[left].id && target[right].id && source[left].id !== target[right].id) continue
    usedSource.add(left); usedTarget.add(right)
    anchors.push({ source: left, target: right, key: `t:${source[left].key}` })
  }
  return result(anchors.length || !source.length && !target.length && !alignment.pairs.length ? 'valid' : wholeMatches ? 'invalid' : 'stale', anchors, alignment.pairs.length)
}

/** Explicit IDs win over sidecars; remaining gaps use visibly provisional structural alignment. */
export function alignTranslatedBlocks(
  source: Block[], target: Block[], sourceText: string, targetText: string,
  alignment: TranslationAlignment | null | undefined
): { rows: AlignRow[]; independent: boolean; warning: string | null } {
  const inspection = inspectTranslationAlignment(source, target, sourceText, targetText, alignment)
  return alignBlockPairs(source, target, inspection.anchors)
}

function sameShape(left: Block, right: Block) {
  return left.kind === right.kind && left.depth === right.depth && left.marker === right.marker && left.checked === right.checked
}

type LegacyRow = { key: string; block: Block; owner: number; path: string }

/** Before structural rendering, direct nested list items were separate rows and
 * reference-only image paragraphs used a paragraph key. Reconstruct only those
 * known rows, including their old document-wide duplicate-key suffixes. */
function legacyRows(blocks: Block[]): { rows: LegacyRow[]; changed: boolean } {
  const rows: LegacyRow[] = []
  const counts = new Map<string, number>()
  let changed = false
  const visit = (block: Block, owner: number, path: string) => {
    let base = block.key.replace(/#\d+$/, '')
    const referenceImage = block.kind === 'image' && /^!\[(?:\\.|[^\]\\])*\](?:\s*\[(?:\\.|[^\]\\])*\])?\s*$/.test(block.source.trim())
    if (referenceImage && base.startsWith('auto:')) { base = base.replace(/:image$/, ':paragraph'); changed = true }
    const count = counts.get(base) ?? 0
    counts.set(base, count + 1)
    rows.push({ key: count ? `${base}#${count}` : base, block, owner, path })
    if (block.kind === 'listItem') {
      const children = block.items?.filter((item) => item.kind === 'listItem') ?? []
      children.forEach((child, index) => { changed = true; visit(child, owner, `${path}/${index}`) })
    }
  }
  blocks.forEach((block, index) => visit(block, index, ''))
  return { rows, changed }
}

function matchesLegacyStructure(source: Block[], target: Block[], alignment: TranslationAlignment): boolean {
  const left = legacyRows(source)
  const right = legacyRows(target)
  if (!left.changed || !right.changed || alignment.pairs.length !== left.rows.length || left.rows.length !== right.rows.length) return false
  return left.rows.every((row, index) => {
    const other = right.rows[index]
    const pair = alignment.pairs[index]
    return pair.sourceKey === row.key && pair.targetKey === other.key && row.owner === other.owner && row.path === other.path && sameShape(row.block, other.block)
  })
}
