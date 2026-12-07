import { useEffect, useMemo, useRef, useState } from 'react'
import { alignBlocks, type ParsedDoc } from '../../shared/markdown'
import type { ReadMode } from '../../shared/types'
import { useT } from './i18n'

export function outlineEntries(source: ParsedDoc, zh: ParsedDoc | null, mode: ReadMode) {
  const sourceHeadings = source.blocks.filter(block => block.kind === 'heading')
  const translatedHeadings = zh?.blocks.filter(block => block.kind === 'heading') ?? []
  const selected = mode === 'zh' && zh ? translatedHeadings : sourceHeadings
  const pairs = mode === 'bilingual' && zh ? alignBlocks(source.blocks, zh.blocks).rows : []
  return selected.map(block => ({ ...block, translation: pairs.find(row => row.source?.key === block.key)?.zh?.text }))
}

export function ArticleOutline({ doc, mode, onJump }: { doc: { source: ParsedDoc; zh: ParsedDoc | null; sourcePath: string }; mode: ReadMode; onJump: (key: string) => void }) {
  const tr = useT()
  const headings = useMemo(() => outlineEntries(doc.source, doc.zh, mode), [doc.source, doc.zh, mode])
  const [active, setActive] = useState('')
  const activeRef = useRef('')
  useEffect(() => {
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const root = document.querySelector('.main .scroll')
        if (!root) return
        const lang = mode === 'zh' && doc.zh ? 'zh' : 'source'
        let selected = headings[0]?.key ?? ''
        for (const heading of headings) {
          const element = root.querySelector<HTMLElement>(`[data-key="${CSS.escape(heading.key)}"][data-lang="${lang}"]`)
          if (!element) continue
          const container = element.closest('[data-reading-column]') ?? root
          if (element.getBoundingClientRect().top <= container.getBoundingClientRect().top + 90) selected = heading.key
          else break
        }
        if (activeRef.current !== selected) { activeRef.current = selected; setActive(selected) }
      })
    }
    document.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    update()
    return () => { cancelAnimationFrame(frame); document.removeEventListener('scroll', update, true); window.removeEventListener('resize', update) }
  }, [headings, mode, doc.sourcePath, doc.zh])
  if (!headings.length) return <p className="empty-notes">{tr('noHeadings')}</p>
  return <>{headings.map(heading => <button key={heading.key} className={`outline-item${active === heading.key ? ' active' : ''}`} aria-current={active === heading.key ? 'location' : undefined}
    style={{ paddingLeft: 12 + heading.depth * 12 }} onClick={() => onJump(heading.key)}>{heading.text}{heading.translation && <small>{heading.translation}</small>}</button>)}</>
}
