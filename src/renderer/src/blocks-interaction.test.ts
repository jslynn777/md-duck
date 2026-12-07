import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { BlockView, Inlines } from './blocks'
import { parseDocument } from '../../shared/markdown'

vi.mock('react', async () => ({ ...await vi.importActual<typeof import('react')>('react'), useContext: () => undefined, useId: () => 'word-instance' }))
vi.mock('@shared/words', async () => import('../../shared/words'))
vi.mock('@shared/quote-anchor', async () => import('../../shared/quote-anchor'))
vi.mock('./sentence-context', () => ({ sentenceForElement: () => 'The river bank.' }))
vi.mock('./i18n', () => ({ useT: () => (key: string) => key, useUi: () => 'en' }))

type Element = ReactElement<Record<string, any>>
function children(value: any): Element[] {
  if (!value || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap(children)
  return [value, ...children(value.props?.children)]
}

describe('instant reading interactions', () => {
  it('opens the selected word in the same click without a timer, but leaves selection and modifier clicks alone', () => {
    const onWord = vi.fn()
    const fragment = Inlines({ nodes: [{ type: 'text', value: 'bank' }], dir: '/test', version: 0, onImage: () => undefined, learn: { known: new Set(), active: null, onWord } }) as Element
    const words = children(fragment).find(item => typeof item.type === 'function')!
    const rendered = (words.type as (props: unknown) => Element)(words.props)
    const button = children(rendered).find(item => item.type === 'span')!
    const rect = { top: 10, left: 20 }
    const event = { detail: 1, metaKey: false, ctrlKey: false, altKey: false, stopPropagation: vi.fn(), currentTarget: { getBoundingClientRect: () => rect } }
    vi.stubGlobal('window', { getSelection: () => ({ toString: () => '' }) })
    const timer = vi.spyOn(globalThis, 'setTimeout')
    try {
      button.props.onClick(event)
      expect(onWord).toHaveBeenCalledWith('bank', rect, 'The river bank.', 'word-instance-0')
      expect(timer).not.toHaveBeenCalled()
      button.props.onClick({ ...event, metaKey: true })
      button.props.onClick({ ...event, detail: 2 })
      vi.stubGlobal('window', { getSelection: () => ({ toString: () => 'selected text' }) })
      button.props.onClick(event)
      expect(onWord).toHaveBeenCalledOnce()
    } finally { timer.mockRestore(); vi.unstubAllGlobals() }
  })
  it('exposes light editing by button or modified double click without intercepting ordinary double click', () => {
    const block = parseDocument('A paragraph.', '').blocks[0], onEdit = vi.fn()
    const component = (BlockView as unknown as { type: (props: unknown) => Element }).type
    const rendered = component({ block, dir: '/test', version: 0, lang: 'source', notes: [], flash: false, speaking: false, paused: false, onImage: vi.fn(), onAnnotate: vi.fn(), onTranslate: vi.fn(), onEdit })
    const edit = children(rendered).find(item => item.props?.['aria-label'] === 'Edit paragraph')!
    edit.props.onClick()
    expect(onEdit).toHaveBeenCalledWith(block)
    const event = { metaKey: false, ctrlKey: false, target: { closest: () => null }, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    rendered.props.onDoubleClick(event)
    expect(onEdit).toHaveBeenCalledTimes(1)
    rendered.props.onDoubleClick({ ...event, ctrlKey: true })
    expect(onEdit).toHaveBeenCalledTimes(2)
    rendered.props.onDoubleClick({ ...event, metaKey: true, target: { closest: () => ({}) } })
    expect(onEdit).toHaveBeenCalledTimes(2)
  })
  it('marks every paragraph belonging to a cross-paragraph annotation', () => {
    const block = parseDocument('Second paragraph.', '').blocks[0]
    const component = (BlockView as unknown as { type: (props: unknown) => Element }).type
    const rendered = component({ block, dir: '/test', version: 0, lang: 'source', notes: [{ id: 'note', blockKey: 'first', quoteLang: 'source', status: 'open', quoteRange: [{ blockKey: block.key, quote: 'Second' }] }], flash: false, speaking: false, paused: false, onImage: vi.fn(), onAnnotate: vi.fn(), onTranslate: vi.fn() })
    expect(children(rendered).some(item => item.props?.className?.startsWith('note-dot'))).toBe(true)
  })
})
