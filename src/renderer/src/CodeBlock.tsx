import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { highlightCode } from './code-highlight'
import { useUi } from './i18n'
import './code-block.css'

export function CodeBlock({ code, language, nested = false }: { code: string; language?: string; nested?: boolean }) {
  const ui = useUi()
  const tokens = useMemo(() => highlightCode(code, language), [code, language])
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(timer.current) } }, [])
  const label = copyState === 'copied' ? (ui === 'zh' ? '已复制' : 'Copied') : copyState === 'error' ? (ui === 'zh' ? '复制失败，重试' : 'Copy failed, retry') : (ui === 'zh' ? '复制代码' : 'Copy code')
  return <div className="code-block md-part">
    <div className="code-heading" data-note-ignore>
      <span className="code-language">{language?.trim() || (ui === 'zh' ? '纯文本' : 'Plain text')}</span>
      <button type="button" className="btn small ghost" aria-label={label} onClick={() => {
        void window.api.copyText(code).then(() => {
          if (!alive.current) return
          setCopyState('copied'); clearTimeout(timer.current)
          timer.current = setTimeout(() => setCopyState('idle'), 1800)
        }).catch(() => { if (alive.current) setCopyState('error') })
      }}>{copyState === 'copied' ? <Check size={14} /> : <Copy size={14} />}<span role="status">{label}</span></button>
    </div>
    <pre className="text md-part" {...(nested ? {'data-note-part':true} : {'data-note-text':true})}><code>{tokens.map((token, index) => token.kind ? <span key={index} className={`syntax-${token.kind}`}>{token.text}</span> : token.text)}</code></pre>
  </div>
}
