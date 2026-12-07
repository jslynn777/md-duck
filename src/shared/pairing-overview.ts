import { alignTranslatedBlocks, inspectTranslationAlignment } from './translation-alignment'
import type { AlignRow, Block } from './types'
import type { PairingInput, PairingReport } from './pairing-diagnostics'

function sameStructure(left: Block, right: Block): boolean {
  if (left.kind !== right.kind || left.depth !== right.depth || left.marker !== right.marker || left.checked !== right.checked) return false
  if (left.kind === 'table') {
    const a = [...left.header ?? [], ...left.rows ?? []], b = [...right.header ?? [], ...right.rows ?? []]
    if (a.length !== b.length || a.some((row, index) => row.length !== b[index].length)) return false
  }
  const a = left.items ?? [], b = right.items ?? []
  return a.length === b.length && a.every((block, index) => sameStructure(block, b[index]))
}

/** No Markdown AST parse or line scan: detailed marker diagnostics run only on demand. */
export function pairingOverview(input: PairingInput, alignment?: { rows: AlignRow[]; independent: boolean }): PairingReport {
  const source = input.source.blocks, target = input.zh?.blocks ?? []
  const record = input.alignmentState === 'invalid' || input.alignmentState === 'stale' ? input.alignmentState :
    inspectTranslationAlignment(source, target, input.sourceText, input.zhText ?? '', input.alignment).state
  if (!input.zh || !input.zhText?.trim()) return { status: 'missing-companion', method: 'none', totalSource: source.length, totalZh: 0,
    pairedSource: 0, pairedZh: 0, lockedPairs: 0, structuralPairs: 0, independent: true, sidecar: record, issues: [] }
  const current = alignment ?? alignTranslatedBlocks(source, target, input.sourceText, input.zhText, input.alignment)
  const positions = new Map(target.map((block, index) => [block.key, index]))
  const markers = current.rows.filter(row => row.key.startsWith('p:') && row.source && row.zh)
  const ordered = markers.slice().sort((a, b) => positions.get(a.zh!.key)! - positions.get(b.zh!.key)!)
  const orderedIds = new Set(markers.filter((row, index) => row.key === ordered[index].key).map(row => row.key))
  const locked = current.rows.filter(row => row.alignment === 'locked' && row.source && row.zh && sameStructure(row.source, row.zh) &&
    (!row.key.startsWith('p:') || orderedIds.has(row.key))).length
  const structural = current.rows.filter(row => row.alignment === 'structural' && row.source && row.zh && sameStructure(row.source, row.zh)).length
  const hasMarkers = source.some(block => block.id) || target.some(block => block.id)
  const method: PairingReport['method'] = current.rows.some(row => row.key.startsWith('t:') && row.alignment === 'locked') ? 'translation-sidecar' : hasMarkers ? 'markers' : structural ? 'structural' : 'none'
  const paired = locked + structural
  const warnings = input.source.warnings.length || input.zh.warnings.length
  const status: PairingReport['status'] = method === 'structural' || method === 'none' ? 'unmarked' :
    locked > 0 && locked === source.length && locked === target.length && !warnings ? 'complete' : paired ? 'partial' : 'unmatched'
  return { status, method, totalSource: source.length, totalZh: target.length, pairedSource: paired, pairedZh: paired,
    lockedPairs: locked, structuralPairs: structural, independent: current.independent, sidecar: record, issues: [] }
}
