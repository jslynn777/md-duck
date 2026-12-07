import { describe, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Preferences } from '../../shared/types'
import { ReadingControls } from './ReadingOptions'
import { READING_DEFAULTS, readingPreferences } from './reading-preferences'

vi.mock('./i18n', () => ({ useUi: () => 'en', useT: () => (key: string) => key }))

type Node = ReactElement<{ children?: ReactNode; [key: string]: unknown }>
function nodes(value: ReactNode): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes)
  if (!value || typeof value !== 'object' || !('props' in value)) return []
  return [value as Node, ...nodes((value as Node).props.children)]
}
function content(value: ReactNode): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(content).join('')
  return value && typeof value === 'object' && 'props' in value ? content((value as Node).props.children) : ''
}
const original = { fontSize: 18, mode: 'bilingual', sidebar: true, sidebarTab: 'files', voice: 'af_heart', speed: 1, model: '', ui: 'en' } as Preferences
function form(patch: Partial<Preferences> = {}, zh = false) {
  const onPrefs = vi.fn(), prefs = { ...original, ...patch }
  const tree = ReadingControls({ prefs, onPrefs, zh, id: 'reading-test' })
  const all = nodes(tree)
  const button = (label: string) => {
    const node = all.find(node => node.type === 'button' && (content(node.props.children) === label || node.props['aria-label'] === label))
    if (!node) throw new Error(`Missing ${label}`)
    return node
  }
  const click = (label: string) => (button(label).props.onClick as () => void)()
  return { onPrefs, prefs, tree, all, button, click }
}

describe('reading appearance preferences', () => {
  it('supplies legacy-space defaults without mutating saved preferences', () => {
    const before = structuredClone(original)
    expect(readingPreferences(original)).toEqual(READING_DEFAULTS)
    expect(original).toEqual(before)
    expect(readingPreferences({ fontSize: Number.NaN, lineHeight: Infinity })).toEqual(READING_DEFAULTS)
    expect(readingPreferences({ fontSize: 90, lineHeight: .2 })).toMatchObject({ fontSize: 40, lineHeight: 1.2 })
  })

  it('offers explicit and system themes without overwriting unrelated settings', () => {
    const { onPrefs, click, all, prefs } = form({ theme: 'sepia' })
    const themes = all.filter(node => node.props['data-theme-choice'])
    expect(themes.map(node => node.props['data-theme-choice'])).toEqual(['system', 'paper', 'sepia', 'gray', 'black'])
    expect(themes.filter(node => node.props['aria-pressed']).map(node => node.props['data-theme-choice'])).toEqual(['sepia'])
    click('ABlack')
    expect(onPrefs).toHaveBeenCalledWith({ theme: 'black' })
    expect(prefs.theme).toBe('sepia')
    expect(onPrefs.mock.calls[0][0]).not.toHaveProperty('bilingualLayout')
  })

  it('sends one immediate preference patch per font, width and layout choice', () => {
    const { onPrefs, click } = form()
    click('Kai'); click('Wide'); click('Interleaved')
    expect(onPrefs.mock.calls).toEqual([[{ fontFamily: 'kaiti' }], [{ readingWidth: 'wide' }], [{ bilingualLayout: 'interleaved' }]])
  })

  it('respects the persisted numeric limits and exposes labelled controls', () => {
    const small = form({ fontSize: 12 }), large = form({ fontSize: 40 })
    expect(small.button('Smaller text').props.disabled).toBe(true)
    expect(large.button('Larger text').props.disabled).toBe(true)
    small.click('Larger text')
    expect(small.onPrefs).toHaveBeenLastCalledWith({ fontSize: 13 })
    const slider = small.all.find(node => node.type === 'input' && node.props.type === 'range')!
    expect(slider.props.id).toBe('reading-test-line-height')
    ;(slider.props.onChange as (event: unknown) => void)({ target: { value: '2.1' } })
    expect(small.onPrefs).toHaveBeenLastCalledWith({ lineHeight: 2.1 })
    expect(renderToStaticMarkup(small.tree)).toContain('for="reading-test-line-height"')
  })

  it('resets only typography while retaining theme and the space reading mode', () => {
    const { click, onPrefs } = form({ theme: 'black', fontSize: 24, bilingualLayout: 'reveal', fontFamily: 'sans' })
    click('Reset typography')
    expect(onPrefs).toHaveBeenCalledWith({ fontSize: 18, fontFamily: 'serif', lineHeight: 1.8, readingWidth: 'standard' })
    expect(form().button('Reset typography').props.disabled).toBe(true)
  })

  it('renders all settings in both interface languages with selected states', () => {
    const en = renderToStaticMarkup(form().tree), zh = renderToStaticMarkup(form({ fontFamily: 'kaiti' }, true).tree)
    for (const label of ['Theme', 'Typeface', 'Line spacing', 'Column width', 'Bilingual layout']) expect(en).toContain(label)
    for (const label of ['阅读主题', '正文字体', '行距', '阅读栏宽', '双语对照', '书卷楷体']) expect(zh).toContain(label)
    expect(zh).toContain('data-font-choice="kaiti" class="btn small ghost" aria-pressed="true"')
  })
})
