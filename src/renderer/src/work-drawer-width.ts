export const WORK_DRAWER_WIDTH_KEY = 'md-duck:global-ui:work-drawer-width:v1'
export const DEFAULT_WORK_DRAWER_WIDTH = 360
export const MIN_WORK_DRAWER_WIDTH = 300
export const MAX_WORK_DRAWER_WIDTH = 600
export const MIN_READER_WIDTH = 480

/** The saved preference is independent of a temporarily narrow window. */
export function preferredDrawerWidth(value: unknown): number {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '') return DEFAULT_WORK_DRAWER_WIDTH
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(Math.min(MAX_WORK_DRAWER_WIDTH, Math.max(MIN_WORK_DRAWER_WIDTH, number))) : DEFAULT_WORK_DRAWER_WIDTH
}

export function drawerWidthBounds(availableWidth: number): { min: number; max: number } {
  const available = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : MIN_READER_WIDTH + DEFAULT_WORK_DRAWER_WIDTH
  const max = Math.max(180, Math.min(MAX_WORK_DRAWER_WIDTH, available - MIN_READER_WIDTH))
  return { min: Math.min(MIN_WORK_DRAWER_WIDTH, max), max }
}

export function fitDrawerWidth(preferred: number, availableWidth: number): number {
  const { min, max } = drawerWidthBounds(availableWidth)
  return Math.round(Math.max(min, Math.min(max, preferredDrawerWidth(preferred))))
}

export function keyboardDrawerWidth(current: number, key: string, availableWidth: number, shift = false): number | null {
  const { min, max } = drawerWidthBounds(availableWidth)
  const step = shift ? 48 : 16
  // The resize handle is the drawer's left edge: left makes the drawer wider.
  const next = key === 'ArrowLeft' ? current + step : key === 'ArrowRight' ? current - step : key === 'Home' ? min : key === 'End' ? max : null
  return next === null ? null : Math.round(Math.max(min, Math.min(max, next)))
}
