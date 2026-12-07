import type { AlignRow, Block } from './types'

export type AlignmentAnchor = { source: number; target: number; key: string }
export type AlignmentResult = { rows: AlignRow[]; independent: boolean; warning: string | null }
const LANDMARKS = new Set<Block['kind']>(['heading', 'image', 'code', 'table', 'hr'])
const GAP = 1.15
const MAX_DP_CELLS = 180_000
const effectiveLength = (block: Block) => Math.max(1, (block.text.match(/\p{Script=Han}|[\p{L}\p{N}]+/gu) ?? []).length)
const columns = (block: Block) => block.header?.[0]?.length ?? block.rows?.[0]?.length ?? 0
const imageUrl = (block: Block) => block.inlines?.find(inline => inline.type === 'image')?.url ?? ''

export function markerAnchors(source: Block[], target: Block[]): AlignmentAnchor[] {
  const right = new Map<string, number>()
  target.forEach((block, index) => { if (block.id && !right.has(block.id)) right.set(block.id, index) })
  const seen = new Set<string>()
  return source.flatMap((block, index) => {
    if (!block.id || seen.has(block.id) || !right.has(block.id)) return []
    seen.add(block.id)
    return [{ source: index, target: right.get(block.id)!, key: `p:${block.id}` }]
  })
}

function compatibleLandmark(left: Block, right: Block) {
  if (left.kind !== right.kind || !LANDMARKS.has(left.kind)) return false
  if (left.id && right.id && left.id !== right.id) return false
  if (left.kind === 'heading') return left.depth === right.depth
  if (left.kind === 'code') return !left.lang || !right.lang || left.lang === right.lang
  if (left.kind === 'table') return columns(left) === columns(right)
  return true
}

function matchCost(left: Block, right: Block, ratio: number) {
  if (left.id && right.id && left.id !== right.id) return Infinity
  if (left.kind !== right.kind) return Infinity
  if (left.kind === 'heading' && left.depth !== right.depth) return Infinity
  if (left.kind === 'table' && columns(left) !== columns(right)) return Infinity
  if (left.kind === 'code') return left.lang && right.lang && left.lang !== right.lang ? Infinity : left.code === right.code ? 0 : 0.4
  if (left.kind === 'hr') return 0
  if (left.kind === 'image') return imageUrl(left) === imageUrl(right) ? 0 : 0.35
  const depthPenalty = Math.min(1.2, Math.abs(left.depth - right.depth) * 0.35)
  return Math.min(4, Math.abs(Math.log((effectiveLength(right) + 3) / (effectiveLength(left) * ratio + 3))) * 0.72) + depthPenalty
}
function unpaired(block: Block, side: 'source' | 'zh'): AlignRow {
  return { key: `${side === 'source' ? 's' : 'z'}:${block.key}`, [side]: block, alignment: 'unpaired', confidence: 0 }
}
function paired(left: Block, right: Block, cost: number): AlignRow {
  return { key: `a:${left.key}:${right.key}`, source: left, zh: right, alignment: 'structural', confidence: Math.max(0.35, Math.min(0.96, 0.94 - cost * 0.22)) }
}

/** Bounded dynamic programming within a landmark-delimited section. */
function alignSection(source: Block[], target: Block[]): AlignRow[] {
  if (!source.length) return target.map(block => unpaired(block, 'zh'))
  if (!target.length) return source.map(block => unpaired(block, 'source'))
  const ratio = Math.max(0.25, Math.min(4, target.reduce((sum, block) => sum + effectiveLength(block), 0) / source.reduce((sum, block) => sum + effectiveLength(block), 0)))
  // Large prose-only sections use a proportional band rather than an unbounded matrix.
  const band = Math.max(12, Math.abs(source.length - target.length) + 6)
  const bounded = (source.length + 1) * (target.length + 1) > MAX_DP_CELLS
  if (bounded && band * source.length > MAX_DP_CELLS) {
    const rows: AlignRow[] = []
    let right = 0
    for (let left = 0; left < source.length; left++) {
      const end = Math.min(target.length, Math.round((left + 1) * target.length / source.length))
      let best = -1, cost = Infinity
      for (let index = right; index < Math.min(target.length, Math.max(end, right + 1)); index++) {
        const value = matchCost(source[left], target[index], ratio)
        if (value < cost) { best = index; cost = value }
      }
      if (best >= 0 && cost < GAP * 1.6) {
        while (right < best) rows.push(unpaired(target[right++], 'zh'))
        rows.push(paired(source[left], target[right++], cost))
      } else rows.push(unpaired(source[left], 'source'))
    }
    while (right < target.length) rows.push(unpaired(target[right++], 'zh'))
    return rows
  }
  const traces = new Map<number, number>(), stride = target.length + 1
  let previous = new Float64Array(stride).fill(Infinity)
  for (let j = 0; j <= target.length; j++) { previous[j] = j * GAP; traces.set(j, 2) }
  for (let i = 1; i <= source.length; i++) {
    const current = new Float64Array(stride).fill(Infinity)
    current[0] = i * GAP; traces.set(i * stride, 1)
    const center = Math.round(i * target.length / source.length)
    const from = bounded ? Math.max(1, center - band) : 1, to = bounded ? Math.min(target.length, center + band) : target.length
    for (let j = from; j <= to; j++) {
      const pair = previous[j - 1] + matchCost(source[i - 1], target[j - 1], ratio) + Math.abs(i / source.length - j / target.length) * 0.08
      const left = previous[j] + GAP, right = current[j - 1] + GAP
      if (pair <= left && pair <= right) { current[j] = pair; traces.set(i * stride + j, 0) }
      else if (left <= right) { current[j] = left; traces.set(i * stride + j, 1) }
      else { current[j] = right; traces.set(i * stride + j, 2) }
    }
    previous = current
  }
  const rows: AlignRow[] = []
  let i = source.length, j = target.length
  while (i || j) {
    const direction = traces.get(i * stride + j)
    if (i && j && direction === 0) { rows.push(paired(source[i - 1], target[j - 1], matchCost(source[i - 1], target[j - 1], ratio))); i--; j-- }
    else if (i && (!j || direction === 1 || direction === undefined)) rows.push(unpaired(source[--i], 'source'))
    else rows.push(unpaired(target[--j], 'zh'))
  }
  return rows.reverse()
}

/** Cross-language structural landmarks partition prose before matching its lengths. */
export function alignStructuralGap(source: Block[], target: Block[]): AlignRow[] {
  const left = source.map((block, index) => ({ block, index })).filter(item => LANDMARKS.has(item.block.kind))
  const right = target.map((block, index) => ({ block, index })).filter(item => LANDMARKS.has(item.block.kind))
  if (!left.length || !right.length || left.length * right.length > MAX_DP_CELLS) return alignSection(source, target)
  const stride = right.length + 1, scores = new Float64Array((left.length + 1) * stride), choices = new Uint8Array(scores.length)
  for (let i = 1; i <= left.length; i++) for (let j = 1; j <= right.length; j++) {
    const pair = compatibleLandmark(left[i - 1].block, right[j - 1].block)
      ? scores[(i - 1) * stride + j - 1] + 2 + (left[i - 1].block.kind === 'image' && imageUrl(left[i - 1].block) === imageUrl(right[j - 1].block) ? 1 : 0) : -Infinity
    const up = scores[(i - 1) * stride + j], back = scores[i * stride + j - 1]
    if (pair >= up && pair >= back) { scores[i * stride + j] = pair; choices[i * stride + j] = 1 }
    else if (up >= back) { scores[i * stride + j] = up; choices[i * stride + j] = 2 }
    else { scores[i * stride + j] = back; choices[i * stride + j] = 3 }
  }
  const landmarks: [number, number][] = []
  let i = left.length, j = right.length
  while (i && j) {
    const choice = choices[i * stride + j]
    if (choice === 1) { landmarks.push([left[--i].index, right[--j].index]) }
    else if (choice === 2) i--
    else j--
  }
  landmarks.reverse()
  const rows: AlignRow[] = []
  let leftStart = 0, rightStart = 0
  for (const [a, b] of landmarks) {
    rows.push(...alignSection(source.slice(leftStart, a), target.slice(rightStart, b)), paired(source[a], target[b], 0.2))
    leftStart = a + 1; rightStart = b + 1
  }
  rows.push(...alignSection(source.slice(leftStart), target.slice(rightStart)))
  return rows
}

/** Never move a gap cursor backwards when explicit anchors are reordered in one file. */
function splitGaps(blocks: Block[], anchors: AlignmentAnchor[], side: 'source' | 'target'): Block[][] {
  const gaps: Block[][] = Array.from({ length: anchors.length + 1 }, () => [])
  const positions = new Map(anchors.map((anchor, index) => [anchor[side], index]))
  let gap = 0
  blocks.forEach((block, index) => {
    const anchor = positions.get(index)
    if (anchor !== undefined) gap = Math.max(gap, anchor + 1)
    else gaps[gap].push(block)
  })
  return gaps
}

export function alignBlockPairs(source: Block[], target: Block[], sidecarAnchors: AlignmentAnchor[] = []): AlignmentResult {
  const anchors = markerAnchors(source, target)
  const usedSource = new Set(anchors.map(a => a.source)), usedTarget = new Set(anchors.map(a => a.target))
  for (const pair of sidecarAnchors) {
    if (usedSource.has(pair.source) || usedTarget.has(pair.target) || !source[pair.source] || !target[pair.target]) continue
    if (source[pair.source].id && target[pair.target].id && source[pair.source].id !== target[pair.target].id) continue
    anchors.push(pair); usedSource.add(pair.source); usedTarget.add(pair.target)
  }
  anchors.sort((a, b) => a.source - b.source)
  const leftGaps = splitGaps(source, anchors, 'source'), rightGaps = splitGaps(target, anchors, 'target'), rows: AlignRow[] = []
  anchors.forEach((anchor, index) => {
    rows.push(...alignStructuralGap(leftGaps[index], rightGaps[index]))
    rows.push({ key: anchor.key, source: source[anchor.source], zh: target[anchor.target], alignment: 'locked', confidence: 1 })
  })
  rows.push(...alignStructuralGap(leftGaps[anchors.length], rightGaps[anchors.length]))
  const pairs = rows.filter(row => row.source && row.zh), maximum = Math.max(source.length, target.length)
  const independent = !source.length || !target.length || (anchors.length === 0 && (pairs.length / maximum < 0.45 || Math.max(source.length, target.length) / Math.min(source.length, target.length) > 3.5))
  return { rows, independent, warning: independent ? source.some(b => b.id) || target.some(b => b.id) ? 'mismatch' : 'unmarked' : null }
}
