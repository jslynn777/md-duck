import { describe, expect, it } from 'vitest'
import { readingGeometryChanged } from './reading-layout'
import { READING_DEFAULTS } from './reading-preferences'

describe('preference-driven reading anchors', () => {
  it('does not create an old anchor when a legacy space receives equivalent defaults', () => {
    expect(readingGeometryChanged({}, { ...READING_DEFAULTS, mode: 'source', sidebar: true })).toBe(false)
    expect(readingGeometryChanged({fontSize:18,lineHeight:1.8}, {fontSize:18,lineHeight:1.8})).toBe(false)
  })
  it('keeps manual scrolling free when only color, speech or library settings change', () => {
    expect(readingGeometryChanged({theme:'paper',speed:1,ui:'zh',librarySort:'name-asc'}, {theme:'black',speed:1.2,ui:'en',librarySort:'name-desc'})).toBe(false)
  })
  it('preserves the paragraph when typography, pane layout or language changes', () => {
    for (const next of [{fontSize:23}, {fontFamily:'sans' as const}, {lineHeight:2}, {readingWidth:'wide' as const}, {bilingualLayout:'reveal' as const}, {mode:'bilingual' as const}, {sidebar:false}]) {
      expect(readingGeometryChanged({}, next)).toBe(true)
    }
  })
})
