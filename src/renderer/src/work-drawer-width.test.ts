import { describe, expect, it } from 'vitest'
import { DEFAULT_WORK_DRAWER_WIDTH, drawerWidthBounds, fitDrawerWidth, keyboardDrawerWidth, preferredDrawerWidth } from './work-drawer-width'

describe('shared work drawer geometry', () => {
  it('recovers safely from unavailable, corrupt and out-of-range stored values', () => {
    for (const value of [null, undefined, '', 'not a number', Infinity, {}, NaN]) expect(preferredDrawerWidth(value)).toBe(DEFAULT_WORK_DRAWER_WIDTH)
    expect(preferredDrawerWidth('415.8')).toBe(416)
    expect(preferredDrawerWidth(-400)).toBe(300)
    expect(preferredDrawerWidth(9999)).toBe(600)
  })
  it('retains the article and sidebar on a 1440px laptop even with a wide drawer', () => {
    const available = 1440 - 244
    expect(fitDrawerWidth(360, available)).toBe(360)
    expect(available - fitDrawerWidth(600, available)).toBeGreaterThanOrEqual(480)
  })
  it('temporarily limits the drawer on a narrow window without changing its saved preference', () => {
    const preferred = preferredDrawerWidth('540')
    expect(fitDrawerWidth(preferred, 900)).toBe(420)
    expect(fitDrawerWidth(preferred, 1440 - 244)).toBe(540)
    expect(drawerWidthBounds(760)).toEqual({ min: 280, max: 280 })
  })
  it('makes separator arrows follow the left edge and supports home/end and large steps', () => {
    expect(keyboardDrawerWidth(360, 'ArrowLeft', 1196)).toBe(376)
    expect(keyboardDrawerWidth(360, 'ArrowRight', 1196)).toBe(344)
    expect(keyboardDrawerWidth(360, 'ArrowLeft', 1196, true)).toBe(408)
    expect(keyboardDrawerWidth(360, 'Home', 1196)).toBe(300)
    expect(keyboardDrawerWidth(360, 'End', 1196)).toBe(600)
    expect(keyboardDrawerWidth(416, 'ArrowLeft', 900)).toBe(420)
    expect(keyboardDrawerWidth(300, 'ArrowRight', 900)).toBe(300)
    expect(keyboardDrawerWidth(360, 'Enter', 1196)).toBeNull()
  })
  it('always exposes finite accessible separator bounds during transient zero-width layouts', () => {
    for (const available of [0, -1, NaN, Infinity, 180, 400, 900, 1600]) {
      const width = fitDrawerWidth(360, available), { min, max } = drawerWidthBounds(available)
      expect(Number.isFinite(width)).toBe(true)
      expect(width).toBeGreaterThanOrEqual(min)
      expect(width).toBeLessThanOrEqual(max)
    }
  })
})
