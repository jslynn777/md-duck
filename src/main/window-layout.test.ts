import { describe, expect, it } from 'vitest'
import { nextWindowGeometry, restoreWindowGeometry, validWindowBounds } from './window-layout'
import { windowChrome } from './window-options'

describe('multiwindow geometry', () => {
  const workArea = { x: 0, y: 25, width: 1920, height: 1055 }
  it('inherits the focused window size and cascades by 28 pixels', () => {
    expect(nextWindowGeometry({ current: {x:120,y:100,width:1100,height:760},workArea })).toEqual({x:148,y:128,width:1100,height:760,minWidth:900,minHeight:600})
  })
  it('centers recent valid dimensions when no window is focused', () => {
    expect(nextWindowGeometry({recent:{width:1000,height:700},workArea})).toEqual({x:460,y:203,width:1000,height:700,minWidth:900,minHeight:600})
    expect(nextWindowGeometry({recent:{width:NaN,height:700},workArea})).toMatchObject({width:1320,height:860})
  })
  it('supports displays to the left and above the main screen', () => {
    expect(nextWindowGeometry({current:{x:-1740,y:-1050,width:1000,height:700},workArea:{x:-1920,y:-1200,width:1920,height:1080}})).toMatchObject({x:-1712,y:-1022,width:1000,height:700})
  })
  it('clips both position and size and lowers minimums to fit small work areas', () => {
    const small = {x:-800,y:30,width:800,height:500}
    expect(nextWindowGeometry({current:{x:4000,y:2000,width:1300,height:900},workArea:small})).toEqual({x:-800,y:30,width:800,height:500,minWidth:800,minHeight:500})
    expect(restoreWindowGeometry({x:-2200,y:-1500,width:1000,height:700},workArea)).toMatchObject({x:0,y:25,width:1000,height:700})
  })
  it('contains edge cascades within the work area without shrinking a valid inherited size', () => {
    expect(nextWindowGeometry({current:{x:900,y:350,width:1000,height:700},workArea})).toMatchObject({x:920,y:378,width:1000,height:700})
  })
  it('rejects invalid work areas while malformed saved bounds use a safe centered fallback', () => {
    for (const bounds of [null, {}, {x:0,y:0,width:-1,height:800}, {x:Infinity,y:0,width:1000,height:800}, {x:0,y:0,width:1e10,height:800}]) {
      expect(validWindowBounds(bounds)).toBe(false)
      expect(restoreWindowGeometry(bounds,workArea)).toMatchObject({x:300,y:123,width:1320,height:860})
    }
    expect(() => nextWindowGeometry({workArea:{x:0,y:0,width:0,height:100}})).toThrow('ERR_WINDOW_WORK_AREA')
  })
  it('enables native macOS tabs without changing Windows titlebar behavior', () => {
    expect(windowChrome('darwin')).toEqual({titleBarStyle:'hiddenInset',trafficLightPosition:{x:18,y:18},tabbingIdentifier:'md-duck-reader'})
    expect(windowChrome('win32')).toEqual({titleBarStyle:'default'})
  })
})
