import { describe, expect, it } from 'vitest'
import { inlineDiff } from './inline-diff'

describe('lossless bilingual inline differences', () => {
  it('highlights changed English words and keeps spacing', () => {
    expect(inlineDiff('A soft lace ribbon.', 'A fine lace ribbon.')).toEqual([
      { type: 'equal', text: 'A ' }, { type: 'delete', text: 'soft' }, { type: 'insert', text: 'fine' }, { type: 'equal', text: ' lace ribbon.' }
    ])
  })
  it('compares Chinese by character without hiding punctuation', () => {
    expect(inlineDiff('柔软花边。', '精细花边！')).toEqual([
      { type: 'delete', text: '柔软' }, { type: 'insert', text: '精细' }, { type: 'equal', text: '花边' }, { type: 'delete', text: '。' }, { type: 'insert', text: '！' }
    ])
  })
  it.each([['', 'New'], ['Old', ''], ['a\r\n\t b', 'a\n  b'], ['café 🦆 很好', 'cafe 🐥 更好'], ['One one one.', 'One two one.']])('reconstructs both versions: %s', (before, after) => {
    const parts = inlineDiff(before, after)
    expect(parts.filter(part => part.type !== 'insert').map(part => part.text).join('')).toBe(before)
    expect(parts.filter(part => part.type !== 'delete').map(part => part.text).join('')).toBe(after)
  })
  it('bounds whole-article rewrites while retaining shared ends', () => {
    const before = `Start ${'old '.repeat(1500)}end`, after = `Start ${'new '.repeat(1500)}end`
    const parts = inlineDiff(before, after)
    expect(parts[0]).toEqual({ type: 'equal', text: 'Start ' })
    expect(parts.at(-1)).toEqual({ type: 'equal', text: ' end' })
    expect(parts.filter(part => part.type !== 'delete').map(part => part.text).join('')).toBe(after)
  })
})
