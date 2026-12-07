import type { TranslationInfo } from '../../shared/translation'
import type { UiLang } from '../../shared/types'

/** Presentation only: an absent synchronization baseline is not evidence of edits. */
export function translationStatus({ info, hasTranslation, hasKey, requested, error, showCompletion, dismissed, ui }: {
  info: TranslationInfo | null; hasTranslation: boolean; hasKey: boolean; requested: boolean
  error: string; showCompletion: boolean; dismissed: boolean; ui: UiLang
}) {
  const zh = ui === 'zh', task = info?.task
  const existing = hasTranslation || !!info?.hasTranslation
  const needsSync = existing && !!info?.canSync
  const unknownBaseline = needsSync && info?.hasSyncBaseline === false
  const running = task?.phase === 'running'
  const completed = task?.phase === 'complete' && (showCompletion || requested) && !dismissed
  const visible = requested || running || !!error || needsSync || completed || task?.phase === 'paused'
    || (!existing && (task?.phase === 'stale' || hasKey && !!info?.canTranslate))
  const progress = task ? (zh ? `已完成 ${task.completed} / ${task.total} 段` : `${task.completed} / ${task.total} sections completed`) : ''
  let message: string
  if (error) message = error
  else if (running) message = zh ? `正在翻译 · ${progress}` : `Translating · ${progress}`
  else if (unknownBaseline) message = zh ? '已有双语文件，尚未记录译文的同步基线。首次同步会生成全文预览，请核对后再确认保存。' : 'These bilingual files have no recorded translation baseline. The first synchronization creates a full preview for you to review before saving.'
  else if (needsSync) message = zh ? `原文有 ${info?.changedBlocks ?? 0} 处新增或改动，可预览对应译文更新。` : `${info?.changedBlocks ?? 0} source ${info?.changedBlocks === 1 ? 'change' : 'changes'} can be synchronized after preview.`
  else if (!info) message = zh ? '正在检查对应译文…' : 'Checking for a translation…'
  else if (task?.phase === 'complete') message = zh ? '中文译文已保存，可以打开对照阅读。' : 'Chinese translation saved. Ready to read side by side.'
  else if (task?.phase === 'stale') message = existing ? (zh ? '原文已更新，已有译文可能需要同步修改。' : 'The source was updated. The existing translation may need to be updated too.') : (zh ? '原文已变化，需要按最新原文重新翻译。' : 'The source has changed. Start a new translation from the updated article.')
  else if (task?.phase === 'paused') message = zh ? `翻译已暂停 · ${progress}` : `Translation paused · ${progress}`
  else if (task?.phase === 'failed') message = zh ? `翻译未完成 · ${progress}` : `Translation unfinished · ${progress}`
  else if (info.reason === 'chinese') message = zh ? '这篇文章已是中文，可选择对应的另一份语言文件。' : 'This article is already in Chinese. Choose its counterpart to read side by side.'
  else if (info.reason === 'empty') message = zh ? '文章还没有可以翻译的内容。' : 'This article has no content to translate yet.'
  else if (info.reason === 'unsupported') message = zh ? '当前文件无法自动翻译，可选择已有译文。' : 'This file cannot be translated automatically. You can choose an existing translation.'
  else if (info.reason === 'target-exists') message = zh ? '同名译文文件已存在，可选择并关联它。' : 'A translation file already exists. Choose it to link it with this article.'
  else message = zh ? '这篇文章还没有中文译文。' : 'This article has no Chinese translation yet.'
  const label = error ? (zh ? '翻译需要处理' : 'Translation needs attention') : running ? (zh ? `翻译中${task?.total ? ` ${task.completed}/${task.total}` : ''}` : `Translating${task?.total ? ` ${task.completed}/${task.total}` : ''}`)
    : unknownBaseline ? (zh ? '同步设置' : 'Sync setup') : needsSync ? (zh ? `译文待同步 ${info?.changedBlocks ?? 0}` : `${info?.changedBlocks ?? 0} to sync`)
    : task?.phase === 'paused' ? (zh ? '翻译已暂停' : 'Translation paused') : completed ? (zh ? '译文已就绪' : 'Translation ready')
    : !info ? (zh ? '检查译文中' : 'Checking translation') : (zh ? '添加译文' : 'Add translation')
  const tone: 'error' | 'progress' | 'attention' | 'quiet' = error ? 'error' : running ? 'progress' : needsSync && !unknownBaseline ? 'attention' : 'quiet'
  return { visible, existing, needsSync, unknownBaseline, progress, label, message, tone, busy: running || !info && !error }
}
