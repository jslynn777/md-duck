export type WindowSize = { width: number; height: number }
export type WindowBounds = WindowSize & { x: number; y: number }
export type WindowGeometry = WindowBounds & { minWidth: number; minHeight: number }

export const DEFAULT_WINDOW_SIZE: WindowSize = { width: 1320, height: 860 }
export const WINDOW_CASCADE_OFFSET = 28
const MIN_WIDTH = 900, MIN_HEIGHT = 600, MAX_DIMENSION = 32768, MAX_COORDINATE = 1000000

export function validWindowSize(value: unknown): value is WindowSize {
  if (!value || typeof value !== 'object') return false
  const { width, height } = value as WindowSize
  return [width, height].every(number => typeof number === 'number' && Number.isFinite(number) && number > 0 && number <= MAX_DIMENSION)
}
export function validWindowBounds(value: unknown): value is WindowBounds {
  if (!validWindowSize(value)) return false
  const { x, y } = value as WindowBounds
  return [x, y].every(number => typeof number === 'number' && Number.isFinite(number) && Math.abs(number) <= MAX_COORDINATE)
}

function areaBounds(value: WindowBounds): WindowBounds {
  if (!validWindowBounds(value)) throw new Error('ERR_WINDOW_WORK_AREA')
  return { x: Math.round(value.x), y: Math.round(value.y), width: Math.max(1, Math.floor(value.width)), height: Math.max(1, Math.floor(value.height)) }
}
function fit(size: WindowSize, area: WindowBounds, position?: { x: number; y: number }): WindowGeometry {
  const minWidth = Math.min(MIN_WIDTH, area.width), minHeight = Math.min(MIN_HEIGHT, area.height)
  const width = Math.max(minWidth, Math.min(area.width, Math.round(size.width)))
  const height = Math.max(minHeight, Math.min(area.height, Math.round(size.height)))
  return {
    width, height, minWidth, minHeight,
    x: Math.max(area.x, Math.min(area.x + area.width - width, Math.round(position?.x ?? area.x + (area.width - width) / 2))),
    y: Math.max(area.y, Math.min(area.y + area.height - height, Math.round(position?.y ?? area.y + (area.height - height) / 2)))
  }
}

/** Work areas come from the chosen display, never the desktop's assumed (0,0). */
export function nextWindowGeometry({ current, recent, workArea }: { current?: WindowBounds | null; recent?: Partial<WindowSize> | null; workArea: WindowBounds }): WindowGeometry {
  const area = areaBounds(workArea)
  if (validWindowBounds(current)) {
    return fit(current, area, { x: current.x + WINDOW_CASCADE_OFFSET, y: current.y + WINDOW_CASCADE_OFFSET })
  }
  return fit(validWindowSize(recent) ? recent : DEFAULT_WINDOW_SIZE, area)
}

/** Disconnected monitors and changed scale factors must not restore an unreachable window. */
export function restoreWindowGeometry(bounds: unknown, workArea: WindowBounds): WindowGeometry {
  const area = areaBounds(workArea)
  return validWindowBounds(bounds) ? fit(bounds, area, bounds) : fit(DEFAULT_WINDOW_SIZE, area)
}
