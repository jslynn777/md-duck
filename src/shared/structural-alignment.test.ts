import { describe, expect, it } from 'vitest'
import { alignBlocks, parseDocument } from './markdown'
import { alignBlockPairs } from './structural-alignment'
import type { AlignRow, Block } from './types'

const blocks = (text: string) => parseDocument(text, '').blocks
const texts = (rows: AlignRow[]) => rows.map(row => [row.source?.text ?? null, row.zh?.text ?? null])
const complete = (rows: AlignRow[], source: Block[], target: Block[]) => {
  expect(rows.flatMap(row => row.source ? [row.source.key] : []).sort()).toEqual(source.map(block => block.key).sort())
  expect(rows.flatMap(row => row.zh ? [row.zh.key] : []).sort()).toEqual(target.map(block => block.key).sort())
}

describe('structural bilingual alignment', () => {
  it('pairs ordinary unmarked prose provisionally without mutating IDs or keys', () => {
    const source = blocks('# Guide\n\nRead this first.\n\n## Width\n\nMeasure carefully.')
    const target = blocks('# 指南\n\n先阅读这一段。\n\n## 宽度\n\n仔细测量。')
    const before = JSON.stringify([source, target]), result = alignBlocks(source, target)
    expect(result.independent).toBe(false)
    expect(result.rows).toHaveLength(4)
    expect(result.rows.every(row => row.alignment === 'structural')).toBe(true)
    expect(JSON.stringify([source, target])).toBe(before)
    complete(result.rows, source, target)
  })

  it('contains a missing paragraph within its heading section', () => {
    const source = blocks('# Start\n\nFirst short paragraph.\n\nExtra detail.\n\n## End\n\nFinal note.')
    const target = blocks('# 开始\n\n第一小段。\n\n## 结尾\n\n最后的说明。')
    const result = alignBlocks(source, target)
    const final = result.rows.find(row => row.source?.text === 'Final note.')!
    expect(final.zh?.text).toBe('最后的说明。')
    expect(result.rows.filter(row => !row.zh)).toHaveLength(1)
    expect(result.rows.find(row => row.source?.text === 'End')?.zh?.text).toBe('结尾')
    complete(result.rows, source, target)
  })

  it('respects H1–H6 and image/code/table/rule landmarks', () => {
    const left = Array.from({ length: 6 }, (_, i) => `${'#'.repeat(i + 1)} H${i + 1}`).join('\n\n') + '\n\n![Ribbon](assets/ribbon.png)\n\n```js\nconst width = 3\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n---\n\nEnd.'
    const right = left.replace(/H([1-6])/g, '标题$1').replace('Ribbon', '丝带').replace('End.', '结尾。')
    const source = blocks(left), target = blocks(right), result = alignBlocks(source, target)
    expect(result.rows.map(row => row.source?.kind)).toEqual(['heading', 'heading', 'heading', 'heading', 'heading', 'heading', 'image', 'code', 'table', 'hr', 'paragraph'])
    expect(result.rows.every(row => row.source?.kind === row.zh?.kind)).toBe(true)
    expect(result.rows.slice(0, 6).every(row => row.source?.depth === row.zh?.depth)).toBe(true)
    complete(result.rows, source, target)
  })

  it('soft-pairs the gaps between explicit anchors instead of creating a staircase', () => {
    const source = blocks('<!-- block:start -->\n\n# Start\n\nRead this.\n\n<!-- block:end -->\n\nEnd.')
    const target = blocks('<!-- block:start -->\n\n# 开始\n\n阅读这里。\n\n<!-- block:end -->\n\n结尾。')
    const result = alignBlocks(source, target)
    expect(result.rows.map(row => row.alignment)).toEqual(['locked', 'structural', 'locked'])
    expect(texts(result.rows)[1]).toEqual(['Read this.', '阅读这里。'])
  })

  it('never moves a gap backwards after an explicitly reordered anchor', () => {
    const source = blocks('<!-- block:a -->\n\nA\n\n<!-- block:b -->\n\nB\n\nAfter both.\n\n<!-- block:c -->\n\nC')
    const target = blocks('<!-- block:b -->\n\n乙\n\n<!-- block:a -->\n\n甲\n\n两者之后。\n\n<!-- block:c -->\n\n丙')
    const result = alignBlocks(source, target)
    expect(result.rows.map(row => row.key).filter(key => key.startsWith('p:'))).toEqual(['p:a', 'p:b', 'p:c'])
    const after = result.rows.findIndex(row => row.zh?.text === '两者之后。')
    expect(after).toBeGreaterThan(result.rows.findIndex(row => row.key === 'p:b'))
    expect(result.rows[after].source?.text).toBe('After both.')
    complete(result.rows, source, target)
  })

  it('does not let a sidecar steal a strong ID partner', () => {
    const source = blocks('<!-- block:a -->\n\nA\n\nB')
    const target = blocks('乙\n\n<!-- block:a -->\n\n甲')
    const result = alignBlockPairs(source, target, [{ source: 0, target: 0, key: 't:bad' }, { source: 1, target: 1, key: 't:bad2' }])
    expect(result.rows.find(row => row.source?.id === 'a')?.zh?.id).toBe('a')
    expect(result.rows.some(row => row.key.startsWith('t:'))).toBe(false)
    complete(result.rows, source, target)
  })

  it('does not infer a pair between conflicting explicit IDs', () => {
    const result = alignBlocks(blocks('<!-- block:left -->\n\nText.'), blocks('<!-- block:right -->\n\n文字。'))
    expect(result.independent).toBe(true)
    expect(result.rows.every(row => row.alignment === 'unpaired')).toBe(true)
  })

  it('falls back to independent columns for extreme count or block type differences', () => {
    const many = blocks(Array.from({ length: 10 }, (_, i) => `Paragraph ${i}.`).join('\n\n'))
    const few = blocks('唯一的一段。')
    const count = alignBlocks(many, few)
    expect(count.independent).toBe(true)
    complete(count.rows, many, few)
    const source = blocks('# H\n\nParagraph.\n\n![Image](a.png)')
    const target = blocks('```js\nx()\n```\n\n```js\ny()\n```\n\n```js\nz()\n```')
    const kinds = alignBlocks(source, target)
    expect(kinds.independent).toBe(true)
    complete(kinds.rows, source, target)
  })

  it('keeps every block in bounded large prose sections', () => {
    const source = blocks(Array.from({ length: 650 }, (_, i) => `Paragraph number ${i}.`).join('\n\n'))
    const target = blocks(Array.from({ length: 647 }, (_, i) => `第${i}段。`).join('\n\n'))
    const result = alignBlocks(source, target)
    expect(result.independent).toBe(false)
    expect(result.rows.filter(row => row.source && row.zh).length).toBe(647)
    complete(result.rows, source, target)
  })

  it('provides absolute UTF-16 offsets through YAML, CRLF, inline markers and nested content', () => {
    const text = '---\r\ntitle: Example\r\n---\r\n\r\n<!-- block:heading --># 标题😀\r\n\r\n- <!-- block:item --> First\r\n  - Nested\r\n\r\nEnd.'
    const parsed = blocks(text)
    const check = (items: Block[]) => items.forEach(block => {
      expect(text.slice(block.sourceStart, block.sourceEnd)).toBe(block.source)
      expect(block.sourceStart).toBeGreaterThan(text.indexOf('---', 3))
      if (block.items) check(block.items)
    })
    check(parsed)
    expect(parsed[0].sourceStart).toBe(text.indexOf('# 标题'))
  })
})
