import { InlineDiff } from './InlineDiff'
import { proseRevisionFor, type ProseRevision } from '../../shared/prose-revision'
import type { DocumentChange } from '../../shared/document-changes'
import { captureArticleSelection } from './article-selection'
import { memoWithStableCallbacks } from './hooks/memoWithStableCallbacks'
import { useEffect, useMemo, useRef, useState, type ReactNode, type ComponentProps } from 'react'
import { errorText, t, warningText } from '../../shared/i18n'
import type { alignBlocks } from '@shared/markdown'
import type { inspectPairing } from '@shared/pairing-diagnostics'
import type { Block, BilingualLayout, Note, NoteRangeAnchor, NotesResult, ReadMode, UiLang } from '@shared/types'
import type { QuoteAnchor } from '@shared/quote-anchor'
import type { Doc } from './types'
import { BlockView, quoteSelectionForRange } from './blocks'
import { useT, useUi } from './i18n'
import { supportsEnglishTools, useReadingLanguage } from './reading-languages'
import { BilingualColumns, RevealTranslation } from './BilingualColumns'
import { ReviewAssociation } from './ReviewAssociation'
import { PairingStatus } from './PairingCheck'
import { ArticleStatusDetails, ArticleStatusRow } from './ArticleStatus'
import { sentenceForRange } from './sentence-context'
import { nodeEl } from './reader-dom'

function reviewIssueMessage(doc: Doc, ui: UiLang) {
  if (!doc.reviewIssue || doc.reviewIssue === 'missing') return t(ui, 'notesFileMissing')
  if (doc.reviewIssue === 'corrupt') return ui === 'zh'
    ? doc.notesMissing ? '批注文件损坏，当前显示的是备份。恢复时会保留损坏原件。' : '批注文件或备份无法读取，原文件已保留。请检查文件后再保存。'
    : doc.notesMissing ? 'The review file is damaged. Your backup is shown below. The damaged original will be preserved when restoring.' : 'The review file or backup cannot be read. The original is preserved. Check the files before saving.'
  if (doc.reviewIssue === 'unsafe') return errorText(ui, 'REVIEW_PATH_UNSAFE', 'noteSaveFailed')
  if (doc.reviewIssue === 'legacy-corrupt') return errorText(ui, 'REVIEW_LEGACY_CORRUPT', 'noteSaveFailed')
  if (doc.reviewIssue === 'backup-unavailable') return ui === 'zh' ? '备份暂时无法保存，已有批注仍可查看。请检查应用数据目录权限后重试。' : 'The backup could not be saved. Existing notes are still visible. Check access to the app data folder and try again.'
  return ui === 'zh' ? '批注数据暂时无法读取，原文件未改动。请检查文件权限，或稍后重新打开文章。' : 'Review data is temporarily unavailable. The original files are unchanged. Check file access or reopen the article shortly.'
}

function ReaderView({
  doc,
  mode,
  layout,
  showZh,
  aligned,
  pairing,
  onCheckPairing,
  flash,
  notes,
  speaking,
  onImage,
  onSpeak,
  onSelect,
  onAnnotate,
  onTranslate,
  onWord,
  onEdit,
  editing,
  inlineChanges,
  status,
  onSelectionError,
  onUpdateTranslation,
  knownWords,
  activeWord,
  restoring,
  onRestore,
  onRevealLegacy,
  onCloseDocument,
  onAssociated
}: {
  doc: Doc
  mode: ReadMode
  layout: BilingualLayout
  showZh: boolean
  aligned: ReturnType<typeof alignBlocks> | null
  pairing: ReturnType<typeof inspectPairing> | null
  onCheckPairing: () => void
  flash: Set<string>
  notes: Note[]
  speaking: { key: string; paused: boolean; preparing: boolean } | null
  onImage: (src: string) => void
  onSpeak: (block: Block, lang: 'source' | 'zh') => void
  onSelect: (block: Block, quote: string, lang: 'source' | 'zh', rect: DOMRect, sentence?: string, quoteAnchor?: QuoteAnchor, quoteRange?: NoteRangeAnchor[]) => void
  onAnnotate: (block: Block, lang: 'source' | 'zh') => void
  onTranslate: (block: Block, lang: 'source' | 'zh') => void
  onUpdateTranslation: (block:Block, mode:'retranslate'|'polish') => void
  onEdit: (block:Block,side:'source'|'zh') => void
  editing?: {side:'source'|'zh';blockKey:string;node:ReactNode}
  inlineChanges?: DocumentChange[] | null
  status?: ReactNode
  onSelectionError: () => void
  onWord: (block: Block, word: string, rect: DOMRect, sentence?: string, occurrence?: string) => void
  knownWords: Set<string>
  activeWord: string | null
  restoring: boolean
  onRestore: () => void
  onRevealLegacy: () => void
  onCloseDocument: () => void
  onAssociated: (result: NotesResult, sourcePath: string) => void
}) {
  const tr = useT()
  const ui = useUi()
  const source = useReadingLanguage('source')
  const translation = useReadingLanguage('zh')
  const englishTools = supportsEnglishTools(source.tag)
  const wide = mode === 'bilingual'
  const readerRef = useRef<HTMLDivElement>(null)
  const [hasTextSelection, setHasTextSelection] = useState(false)
  const [revealAll, setRevealAll] = useState(false)
  useEffect(() => {
    if (layout !== 'reveal' || mode !== 'bilingual') return
    const reveal = (event: KeyboardEvent) => {
      if (!event.altKey || event.code !== 'KeyT' || (event.target as HTMLElement).closest('input,textarea,select,[contenteditable=true],dialog')) return
      event.preventDefault(); setRevealAll(value => !value)
    }
    window.addEventListener('keydown', reveal)
    return () => window.removeEventListener('keydown', reveal)
  }, [layout, mode])
  useEffect(() => {
    const update = () => {
      const selection = window.getSelection()
      setHasTextSelection(!!selection && !selection.isCollapsed && !!readerRef.current?.contains(selection.anchorNode))
    }
    document.addEventListener('selectionchange', update)
    return () => document.removeEventListener('selectionchange', update)
  }, [])
  const primary = showZh && doc.zh ? doc.zh : doc.source
  const sourceTitle = doc.source.blocks[0]?.kind === 'heading' && doc.source.blocks[0].depth === 0 ? doc.source.blocks[0] : null
  const targetTitle = doc.zh?.blocks[0]?.kind === 'heading' && doc.zh.blocks[0].depth === 0 ? doc.zh.blocks[0] : null
  const pairedTitle = mode === 'bilingual' && !!sourceTitle && !!targetTitle && (aligned?.independent || aligned?.rows.some(row => row.source === sourceTitle && row.zh === targetTitle))
  const primaryTitle = mode !== 'bilingual' ? (showZh ? targetTitle : sourceTitle) : null
  const warnings = mode === 'source' ? doc.source.warnings : mode === 'zh' ? doc.zh?.warnings ?? [] : [...doc.source.warnings, ...(doc.zh?.warnings ?? [])]

  const onMouseUp = () => {
    const selection = window.getSelection()
    if (!readerRef.current || !selection?.rangeCount || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    try {
      const captured = captureArticleSelection(readerRef.current, doc.source.blocks, doc.zh?.blocks ?? null, range)
      if (captured) onSelect(captured.block, captured.quote, captured.lang, range.getBoundingClientRect(), sentenceForRange(range), captured.quoteAnchor, captured.quoteRange)
    } catch { onSelectionError() }
  }

  const revisionViews = useMemo(() => {
    const result = new Map<string, { prose?: ProseRevision; details: DocumentChange[] }>()
    const source = new Map(doc.source.blocks.map(block => [block.key, block]))
    const target = new Map((doc.zh?.blocks ?? []).map(block => [block.key, block]))
    for (const change of inlineChanges ?? []) {
      const block = change.targetKey ? (change.side === 'source' ? source : target).get(change.targetKey) : undefined
      if (!block) continue
      const key = `${change.side}:${block.key}`, view = result.get(key) ?? { details: [] }
      const prose = proseRevisionFor(block, change)
      if (prose && !view.prose) view.prose = prose
      else view.details.push(change)
      result.set(key, view)
    }
    return result
  }, [inlineChanges, doc.source, doc.zh])

  const render = (block: Block, lang: 'source' | 'zh') => {
    const revision = revisionViews.get(`${lang}:${block.key}`)
    return (
    <div key={`${lang}:${block.key}`} className="reading-block-review">{editing?.side === lang && editing.blockKey === block.key ? editing.node : <ReadingBlock locale={lang === 'source' ? source.tag ?? 'und' : translation.tag ?? 'und'} onSelectText={() => undefined}
        block={block}
        revision={revision?.prose}
        dir={lang === 'zh' ? doc.zhDir ?? doc.dir : doc.dir}
        version={doc.assetVersion}
        lang={lang}
        notes={notes}
        flash={flash.has(`${lang}:${block.key}`)}
        speaking={lang === 'source' && speaking?.key === block.key}
        paused={speaking?.paused ?? false}
        preparing={speaking?.preparing ?? false}
        onImage={onImage}
        onEdit={block => onEdit(block, lang)}
        onSpeak={lang === 'source' && englishTools ? (b) => onSpeak(b, lang) : undefined}
        onAnnotate={(b) => onAnnotate(b, lang)}
        onTranslate={(b) => onTranslate(b, lang)}
        onRetranslate={lang === 'zh' ? b => onUpdateTranslation(b, 'retranslate') : undefined}
        onPolish={lang === 'zh' ? b => onUpdateTranslation(b, 'polish') : undefined}
        knownWords={lang === 'source' && englishTools ? knownWords : undefined}
        activeWord={activeWord}
        onWord={(word, rect, sentence, occurrence) => onWord(block, word, rect, sentence, occurrence)}
      />}
      {!editing && revision?.details.map(change => <details className="inline-revision-details" key={change.id} data-note-ignore>
        <summary>{ui === 'zh' ? (change.kind === 'deleted' ? '查看已删除段落' : '查看结构或格式修订') : (change.kind === 'deleted' ? 'View removed passage' : 'View structure or formatting changes')}</summary>
        <pre><InlineDiff before={change.before} after={change.after} /></pre>
      </details>)}
    </div>
    )
  }

  return (
    <div ref={readerRef} onMouseUp={onMouseUp} className={`reader ${wide ? 'wide' : ''}${hasTextSelection ? ' has-text-selection' : ''}`}>
      <DocHeader doc={doc} mode={mode} titles={pairedTitle
        ? <div className={`doc-title doc-title-pair prose layout-${aligned?.independent ? 'parallel' : layout}`}>
          {render(sourceTitle!, 'source')}{layout === 'reveal' && !aligned?.independent
            ? <RevealTranslation revealAll={revealAll} label={ui === 'zh' ? '显示译文 · Alt+T' : 'Reveal translation · Alt+T'}>{render(targetTitle!, 'zh')}</RevealTranslation>
            : render(targetTitle!, 'zh')}
        </div>
        : primaryTitle ? <div className="doc-title prose">{render(primaryTitle, showZh ? 'zh' : 'source')}</div> : null} />
      <ArticleStatusRow ui={ui}>
        {status}
        {mode === 'bilingual' && pairing && <PairingStatus report={pairing} ui={ui} onCheck={onCheckPairing} />}
        {doc.missing && <ArticleStatusDetails key={`${doc.sourcePath}:missing`} ui={ui} label={ui === 'zh' ? '原文件不可用' : 'Source unavailable'} tone="error">
          <p>{ui === 'zh' ? '原文件已移走或无法读取。当前显示缓存正文。' : 'The source file is missing or unreadable. This is the last loaded text.'}</p>
          <div className="status-actions"><button className="btn" onClick={() => void window.api.pickFile()}>{ui === 'zh' ? '重新选择文件' : 'Choose a file'}</button><button className="btn" onClick={onCloseDocument}>{ui === 'zh' ? '关闭文章' : 'Close article'}</button></div>
        </ArticleStatusDetails>}
        {mode !== 'bilingual' && warnings.length > 0 && <ArticleStatusDetails key={`${doc.sourcePath}:warnings`} ui={ui} label={ui === 'zh' ? `格式提示 ${warnings.length}` : `${warnings.length} format notices`} tone="attention">
          <ul>{[...new Set(warnings)].map(warning => <li key={warning}>{warningText(ui, warning)}</li>)}</ul>
        </ArticleStatusDetails>}
        {(doc.reviewIssue || doc.notesMissing) && <ArticleStatusDetails key={`${doc.sourcePath}:review`} ui={ui} label={ui === 'zh' ? '批注需要处理' : 'Review records need attention'} tone="error" busy={restoring}>
          <p>{reviewIssueMessage(doc, ui)}</p>{doc.notesMissing && <button className="btn" disabled={restoring} onClick={onRestore}>{tr(restoring ? 'restoringReview' : 'restoreReview')}</button>}
        </ArticleStatusDetails>}
        {!!doc.legacyUnassigned && <ArticleStatusDetails key={`${doc.sourcePath}:legacy`} ui={ui} label={ui === 'zh' ? `待关联记录 ${doc.legacyUnassigned}` : `${doc.legacyUnassigned} unlinked records`} tone="attention">
          <p>{tr('legacyReviewNotice', { n: doc.legacyUnassigned })}</p><button className="btn" onClick={onRevealLegacy}>{tr('revealLegacyReview')}</button>
        </ArticleStatusDetails>}
        <ReviewAssociation sourcePath={doc.sourcePath} documentId={doc.documentId}
          eligible={!doc.missing && !doc.notesMissing && !doc.reviewIssue && notes.length === 0 && doc.words.length === 0} onAssociated={onAssociated} />
      </ArticleStatusRow>

      {mode === 'bilingual' && aligned && !aligned.independent ? (
        <div className={`pairs prose layout-${layout}`}>
          {aligned.rows.filter(row => !pairedTitle || row.source !== sourceTitle || row.zh !== targetTitle).map((row) => (
            <div className="pair" key={row.key} data-alignment={row.alignment} title={row.alignment === 'structural' ? (ui === 'zh' ? '智能结构对齐 · 尚未锁定' : 'Structurally inferred · not locked') : undefined}>
              {row.source ? render(row.source, 'source') : <div className="blk missing">{tr('missingLanguage', { language: source.label })}</div>}
              {row.zh ? layout === 'reveal' ? <RevealTranslation revealAll={revealAll} label={ui === 'zh' ? '显示译文 · Alt+T' : 'Reveal translation · Alt+T'}>{render(row.zh, 'zh')}</RevealTranslation> : render(row.zh, 'zh') : <div className="blk missing">{tr('missingLanguage', { language: translation.label })}</div>}
            </div>
          ))}
        </div>
      ) : mode === 'bilingual' && doc.zh ? (
        <BilingualColumns key={doc.sourcePath} ui={ui} sourceLabel={source.label} translationLabel={translation.label}
          source={doc.source.blocks.filter(block => !pairedTitle || block !== sourceTitle).map(block => render(block, 'source'))} translation={doc.zh.blocks.filter(block => !pairedTitle || block !== targetTitle).map(block => render(block, 'zh'))} />
      ) : (
        <div className="prose">{primary.blocks.filter(block => block !== primaryTitle).map((block) => render(block, showZh ? 'zh' : 'source'))}</div>
      )}
    </div>
  )
}

type ReadingBlockProps = Omit<ComponentProps<typeof BlockView>, 'learn'> & {
  locale: string; onSelectText: () => void; knownWords?: Set<string>; activeWord: string | null
  onWord: (word: string, rect: DOMRect, sentence?: string, occurrence?: string) => void
}
const ReadingBlock = memoWithStableCallbacks(function ReadingBlock({ locale, onSelectText, knownWords, activeWord, onWord, ...props }: ReadingBlockProps) {
  return <div lang={locale} onMouseUp={onSelectText}><BlockView {...props}
    learn={knownWords ? { known: knownWords, active: activeWord, onWord } : undefined} /></div>
})

function DocHeader({ doc, mode, titles }: { doc: Doc; mode: ReadMode; titles: ReactNode }) {
  const tr = useT()
  const parsed = mode === 'zh' && doc.zh ? doc.zh : doc.source
  if (mode === 'bilingual' && doc.zh) {
    const hasMetadata = [doc.source, doc.zh].some(value => value.seo.title || value.seo.description || !value.blocks.some(block => block.kind === 'heading' && block.depth === 0))
    if (!hasMetadata) return titles ? <header className="doc-header">{titles}</header> : null
    return <header className="doc-header">{titles}<div className="bilingual-metadata">{[doc.source, doc.zh].map((value, index) => <div key={index} lang={index ? 'zh' : undefined}>
      {!value.blocks.some(block => block.kind === 'heading' && block.depth === 0) && <h1>{value.title}</h1>}
      <div className="seo">{value.seo.title && <div className="row"><span className="k">{tr('seoTitle')}</span><span>{value.seo.title}</span></div>}
      {value.seo.description && <div className="row"><span className="k">{tr('seoDescription')}</span><span>{value.seo.description}</span></div>}</div>
    </div>)}</div></header>
  }
  const seo = parsed.seo
  const hasBodyTitle = parsed.blocks.some((block) => block.kind === 'heading' && block.depth === 0)
  if (hasBodyTitle && !seo.title && !seo.description) return titles ? <header className="doc-header">{titles}</header> : null
  return (
    <header className="doc-header">{titles}
      {!hasBodyTitle && <h1>{parsed.title}</h1>}
      {(seo.title || seo.description) && (
        <div className="seo">
          {seo.title && (
            <div className="row">
              <span className="k">{tr('seoTitle')}</span>
              <span>{seo.title}</span>
            </div>
          )}
          {seo.description && (
            <div className="row">
              <span className="k">{tr('seoDescription')}</span>
              <span>{seo.description}</span>
            </div>
          )}
        </div>
      )}
    </header>
  )
}

export const Reader = memoWithStableCallbacks(ReaderView)
