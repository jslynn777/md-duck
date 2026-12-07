import { describe, expect, it } from 'vitest'
import { linkedScrollPosition } from './BilingualColumns'
describe('independent bilingual scrolling', () => {
  it('keeps a shorter translation readable all the way to the end', () => {
    expect(linkedScrollPosition(500, 1000, 200)).toBe(100)
    expect(linkedScrollPosition(1000, 1000, 200)).toBe(200)
    expect(linkedScrollPosition(100, 200, 1000)).toBe(500)
  })
  it('links within matching sections instead of drifting to an unrelated heading', () => {
    expect(linkedScrollPosition(250, 1000, 600, [{ top: 0, level: 1 }, { top: 500, level: 2 }], [{ top: 0, level: 1 }, { top: 200, level: 2 }])).toBe(100)
  })
  it('falls back to progress for different outlines and clamps tiny columns', () => {
    expect(linkedScrollPosition(500, 1000, 200, [{ top: 0, level: 1 }], [])).toBe(100)
    expect(linkedScrollPosition(-50, 1000, 200)).toBe(0)
    expect(linkedScrollPosition(2000, 1000, 200)).toBe(200)
    expect(linkedScrollPosition(5, 0, 200)).toBe(0)
  })
})
