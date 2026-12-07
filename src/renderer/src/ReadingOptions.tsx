import { useEffect, useId, useRef, useState } from 'react'
import { AArrowDown, AArrowUp, Type } from 'lucide-react'
import { useT, useUi } from './i18n'
import type { Preferences } from '../../shared/types'
import { READING_DEFAULTS, readingPreferences } from './reading-preferences'

type Props = { prefs: Preferences; onPrefs: (patch: Partial<Preferences>) => void }

/** Stateless controls share the persisted preferences; there is no second unsaved appearance draft. */
export function ReadingControls({ prefs, onPrefs, zh, id }: Props & { zh: boolean; id: string }) {
  const value = readingPreferences(prefs)
  const reset = { fontSize: READING_DEFAULTS.fontSize, fontFamily: READING_DEFAULTS.fontFamily, lineHeight: READING_DEFAULTS.lineHeight, readingWidth: READING_DEFAULTS.readingWidth }
  const isDefault = Object.entries(reset).every(([key, next]) => value[key as keyof typeof value] === next)
  return <>
    <div className="type-sample" aria-hidden="true" style={{ fontSize: value.fontSize }}><span>Aa</span><span lang="zh">书</span></div>
    <fieldset className="reading-setting reading-themes">
      <legend>{zh ? '阅读主题' : 'Theme'}</legend>
      <div className="reading-theme-options">{(['system', 'paper', 'sepia', 'gray', 'black'] as const).map((theme, i) => <button type="button" key={theme} data-theme-choice={theme} aria-pressed={value.theme === theme} onClick={() => onPrefs({ theme })}>
        <span className="reading-theme-swatch" aria-hidden="true">A</span><span>{(zh ? ['系统', '纸白', '米黄', '柔灰', '纯暗'] : ['System', 'Paper', 'Sepia', 'Gray', 'Black'])[i]}</span>
      </button>)}</div>
    </fieldset>
    <fieldset className="reading-setting">
      <legend>{zh ? '正文字体' : 'Typeface'}</legend>
      <div className="reading-choice-options">{(['serif', 'sans', 'kaiti'] as const).map((fontFamily, i) => <button type="button" key={fontFamily} data-font-choice={fontFamily} className="btn small ghost" aria-pressed={value.fontFamily === fontFamily} onClick={() => onPrefs({ fontFamily })}>{(zh ? ['典雅衬线', '现代黑体', '书卷楷体'] : ['Serif', 'Sans serif', 'Kai'])[i]}</button>)}</div>
    </fieldset>
    <div className="type-controls reading-setting">
      <span id={`${id}-size`}>{zh ? '字号' : 'Text size'}</span>
      <div className="type-stepper" role="group" aria-labelledby={`${id}-size`}>
        <button type="button" className="btn icon ghost" disabled={value.fontSize <= 12} onClick={() => onPrefs({ fontSize: Math.max(12, value.fontSize - 1) })} aria-label={zh ? '缩小字号' : 'Smaller text'}><AArrowDown size={17} /></button>
        <output aria-live="polite">{value.fontSize}</output>
        <button type="button" className="btn icon ghost" disabled={value.fontSize >= 40} onClick={() => onPrefs({ fontSize: Math.min(40, value.fontSize + 1) })} aria-label={zh ? '放大字号' : 'Larger text'}><AArrowUp size={17} /></button>
      </div>
    </div>
    <div className="reading-setting reading-line-height">
      <label htmlFor={`${id}-line-height`}>{zh ? '行距' : 'Line spacing'}</label>
      <input id={`${id}-line-height`} type="range" min="1.2" max="2.4" step="0.1" value={value.lineHeight} aria-valuetext={`${value.lineHeight.toFixed(1)}×`} onChange={event => onPrefs({ lineHeight: Number(event.target.value) })} />
      <output htmlFor={`${id}-line-height`}>{value.lineHeight.toFixed(1)}</output>
    </div>
    <fieldset className="reading-setting">
      <legend>{zh ? '阅读栏宽' : 'Column width'}</legend>
      <div className="reading-choice-options">{(['narrow', 'standard', 'wide'] as const).map((readingWidth, i) => <button type="button" key={readingWidth} className="btn small ghost" aria-pressed={value.readingWidth === readingWidth} onClick={() => onPrefs({ readingWidth })}>{(zh ? ['窄', '标准', '宽'] : ['Narrow', 'Standard', 'Wide'])[i]}</button>)}</div>
    </fieldset>
    <fieldset className="reading-setting reading-layout-options">
      <legend>{zh ? '双语对照' : 'Bilingual layout'}</legend>
      <div className="reading-choice-options">{(['parallel', 'interleaved', 'reveal'] as const).map((bilingualLayout, i) => <button type="button" key={bilingualLayout} className="btn small ghost" aria-pressed={value.bilingualLayout === bilingualLayout} onClick={() => onPrefs({ bilingualLayout })}>{(zh ? ['左右', '上下', '隐显'] : ['Side by side', 'Interleaved', 'Reveal'])[i]}</button>)}</div>
    </fieldset>
    <button type="button" className="btn small ghost type-reset" disabled={isDefault} onClick={() => onPrefs(reset)}>{zh ? '恢复默认排版' : 'Reset typography'}</button>
  </>
}

export function ReadingOptions({ prefs, onPrefs }: Props) {
  const tr = useT()
  const zh = useUi() === 'zh'
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    panel.current?.focus()
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ',') { setOpen(false); return }
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  return <div className="reading-options" ref={root} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }}>
    <button ref={trigger} className={`btn icon ghost${open ? ' active' : ''}`} title={tr('readingAppearance')} aria-label={tr('readingAppearance')} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}><Type size={17} /></button>
    {open && <div className="reading-options-popover" id={id} ref={panel} role="dialog" aria-labelledby={`${id}-title`} tabIndex={-1}>
      <div className="reading-options-heading" id={`${id}-title`}>{tr('readingAppearance')}</div>
      <ReadingControls prefs={prefs} onPrefs={onPrefs} zh={zh} id={id} />
    </div>}
  </div>
}
