import type { Block, NoteRangeAnchor } from '../../shared/types'
import { quoteSelectionForRange } from './blocks'
import { nodeEl } from './reader-dom'

export function captureArticleSelection(root: HTMLElement, source: Block[], translation: Block[] | null, range: Range) {
  const start = nodeEl(range.startContainer)?.closest<HTMLElement>('[data-key][data-lang]')
  if (!start || !root.contains(start)) return null
  const lang: 'source' | 'zh' = start.dataset.lang === 'zh' ? 'zh' : 'source'
  const blocks = lang === 'zh' ? translation ?? [] : source
  const quoteRange: NoteRangeAnchor[] = []
  let first: Block | undefined
  for (const block of blocks) {
    const host = root.querySelector<HTMLElement>(`[data-key="${CSS.escape(block.key)}"][data-lang="${lang}"]`)
    if (!host || !range.intersectsNode(host)) continue
    const textHost = host.matches('[data-note-text]') ? host : host.querySelector<HTMLElement>('[data-note-text]')
    if (!textHost) continue
    const bounds = document.createRange(); bounds.selectNodeContents(textHost)
    const clipped = range.cloneRange()
    if (clipped.compareBoundaryPoints(Range.START_TO_START, bounds) < 0) clipped.setStart(bounds.startContainer, bounds.startOffset)
    if (clipped.compareBoundaryPoints(Range.END_TO_END, bounds) > 0) clipped.setEnd(bounds.endContainer, bounds.endOffset)
    const captured = quoteSelectionForRange(block, host, clipped)
    if (!captured?.quote.trim()) continue
    first ??= block
    quoteRange.push({ blockId: block.id, blockKey: block.key, quote: captured.quote, quoteAnchor: captured.quoteAnchor })
  }
  if (!first || !quoteRange.length) return null
  if (quoteRange.length > 100) throw Error('SELECTION_TOO_LARGE')
  return { block: first, lang, quote: quoteRange.map(part => part.quote).join('\n\n'), quoteAnchor: quoteRange[0].quoteAnchor,
    quoteRange: quoteRange.length > 1 ? quoteRange : undefined }
}
