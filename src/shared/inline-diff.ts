export type InlineDiffPart = { type: 'equal' | 'delete' | 'insert'; text: string }

/** English words, CJK characters and whitespace remain separate, lossless tokens. */
function tokens(text: string): string[] {
  return text.match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}_])+(?:['’-](?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}_])+)*|\s+|[^\s]/gu) ?? []
}

/** Bounded LCS: unchanged ends stay precise even for document-sized replacements. */
export function inlineDiff(before: string, after: string): InlineDiffPart[] {
  if (before === after) return before ? [{ type: 'equal', text: before }] : []
  const left = tokens(before), right = tokens(after), result: InlineDiffPart[] = []
  const push = (type: InlineDiffPart['type'], text: string) => {
    if (!text) return
    if (result.at(-1)?.type === type) result[result.length - 1].text += text
    else result.push({ type, text })
  }
  let start = 0, end = 0
  while (start < left.length && start < right.length && left[start] === right[start]) start++
  while (end < left.length - start && end < right.length - start && left[left.length - end - 1] === right[right.length - end - 1]) end++
  push('equal', left.slice(0, start).join(''))
  const a = left.slice(start, left.length - end), b = right.slice(start, right.length - end)
  if (!a.length || !b.length || a.length * b.length > 1_000_000) { push('delete', a.join('')); push('insert', b.join('')) }
  else {
    const width = b.length + 1, table = new Uint32Array((a.length + 1) * width)
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    let i = 0, j = 0
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) { push('equal', a[i++]); j++ }
      else if (i < a.length && (j === b.length || table[(i + 1) * width + j] >= table[i * width + j + 1])) push('delete', a[i++])
      else push('insert', b[j++])
    }
  }
  if (end) push('equal', left.slice(left.length - end).join(''))
  return result
}
