import { memo, useEffect, useState } from 'react'
import { ArrowUpRight, Trash, Volume2, X } from 'lucide-react'
import type { LearnedWord } from '@shared/types'
import { useT, useUi } from './i18n'
import './words-panel.css'

function SavedWord({ item, onListen, onDelete, onJump }: {
  item: LearnedWord
  onListen: (item?: LearnedWord) => void
  onDelete: (id: string) => void
  onJump?: (item: LearnedWord) => void
}) {
  const tr = useT(), ui = useUi()
  const [pronunciations, setPronunciations] = useState(item.pronunciations ?? [])
  useEffect(() => {
    let current = true
    if (item.pronunciations?.length) setPronunciations(item.pronunciations)
    else void window.api.lookupDictionary(item.word).then(result => { if (current) setPronunciations(result.pronunciations) }).catch(() => undefined)
    return () => { current = false }
  }, [item.word, item.pronunciations])
  const detail = item.explanation
  const detailed = detail && (detail.usage || detail.example || detail.memoryHint || detail.confusion)
  return <article className="note saved-word">
    <div className="saved-word-heading">
      <button className="quote" onClick={() => onListen(item)} aria-label={`${ui === 'zh' ? '朗读' : 'Listen to'} ${item.word}`}><Volume2 size={15} /> {item.word}</button>
      <button className="btn small ghost" onClick={() => onDelete(item.id)} title={tr('delete')} aria-label={`${tr('delete')} ${item.word}`}><Trash size={14} /></button>
    </div>
    {pronunciations.length > 0 && <div className="saved-word-pronunciations" aria-label={ui === 'zh' ? '音标' : 'Pronunciation'}>{pronunciations.map((entry, index) => <span key={`${entry.accent}-${entry.ipa}-${index}`}><span className="saved-word-accent">{entry.accent?.toUpperCase()}</span> <span className="word-card-ipa">{entry.ipa}</span></span>)}</div>}
    <div className="comment">{detail?.partOfSpeech && <span className="saved-word-pos">{detail.partOfSpeech} · </span>}{item.meaning}</div>
    {detail?.formNote && <p className="saved-word-form">{detail.formNote}</p>}
    {item.sentence && <button className="saved-word-sentence" disabled={!onJump} onClick={() => onJump?.(item)} title={ui === 'zh' ? '回到原文' : 'Go to source'}>{item.sentence}</button>}
    {detailed && <details className="saved-word-details">
      <summary>{ui === 'zh' ? '详细讲解' : 'Explanation'}</summary>
      {detail.usage && <p>{detail.usage}</p>}
      {detail.example && <div className="saved-word-example"><p lang="en">{detail.example.en}</p><p lang="zh">{detail.example.zh}</p></div>}
      {detail.memoryHint && <p>{detail.memoryHint}</p>}
      {detail.confusion && <p>{detail.confusion}</p>}
    </details>}
    {onJump && <button className="btn small ghost saved-word-jump" onClick={() => onJump(item)}><ArrowUpRight size={14} />{ui === 'zh' ? '回到原文' : 'Go to source'}</button>}
  </article>
}

function WordsPanelView({ words, onListen, onDelete, onClose, onJump, embedded = false }: {
  embedded?: boolean
  words: LearnedWord[]
  onListen: (item?: LearnedWord) => void
  onDelete: (id: string) => void
  onClose: () => void
  onJump?: (item: LearnedWord) => void
}) {
  const tr = useT(), ui = useUi()
  return <aside className={`notes${embedded ? ' panel-embedded' : ''}`} aria-label={tr('words')}>
    <div className="notes-head">
      {!embedded && tr('words')}<div style={{ flex: 1 }} />
      <button className="btn small ghost" disabled={words.length === 0} onClick={() => onListen()}><Volume2 size={14} /> {tr('listenWords')}</button>
      {!embedded && <button className="btn icon ghost" onClick={onClose} aria-label={ui === 'zh' ? '关闭生词' : 'Close vocabulary'}><X size={16} /></button>}
    </div>
    <div className="notes-scroll">
      {words.length === 0 && <p className="empty-notes">{tr('wordsEmpty')}</p>}
      {words.map(item => <SavedWord key={item.id} item={item} onListen={onListen} onDelete={onDelete} onJump={onJump} />)}
    </div>
  </aside>
}
export const WordsPanel = memo(WordsPanelView)
