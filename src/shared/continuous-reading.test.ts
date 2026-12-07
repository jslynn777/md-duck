import { describe, expect, it } from 'vitest'
import { createContinuousReading } from './continuous-reading'
import { parseDocument } from './markdown'
describe('continuous paragraph reading', () => {
  const blocks = parseDocument('First.\n\nSecond.\n\nThird.', '').blocks
  it('starts at the selected paragraph and continues until the end', () => {
    const queue = createContinuousReading(); queue.begin('/a.md', blocks, blocks[1].key)
    expect(queue.next('/a.md', blocks[1].key, blocks)).toBe(blocks[2])
    expect(queue.next('/a.md', blocks[2].key, blocks)).toBeUndefined()
  })
  it('does not continue a stopped or different document from a late audio event', () => {
    const queue = createContinuousReading(); queue.begin('/a.md', blocks, blocks[0].key); queue.stop()
    expect(queue.next('/a.md', blocks[0].key, blocks)).toBeUndefined()
    queue.begin('/a.md', blocks, blocks[0].key)
    expect(queue.next('/b.md', blocks[0].key, blocks)).toBeUndefined()
  })
  it('ignores other utterances and skips a paragraph removed during reading', () => {
    const queue = createContinuousReading(); queue.begin('/a.md', blocks, blocks[0].key)
    expect(queue.next('/a.md', 'word:second', blocks)).toBeUndefined()
    expect(queue.next('/a.md', blocks[0].key, [blocks[0],blocks[2]])).toBe(blocks[2])
  })
})
