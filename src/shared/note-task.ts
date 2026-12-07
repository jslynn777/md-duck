import type { Note, UiLang } from './types'
export function noteTaskPrompt(path: string, notes: Note[], ui: UiLang): string {
  const selected = notes.filter(note => note.status !== 'resolved')
  const intro = ui === 'zh' ? `请根据以下未完成批注修改 ${path} 及对应译文。保持原文件名、素材路径和 block:id，不修改批注与单词记录。完成后说明哪些批注已处理，哪些还需要人工判断。\n` : `Revise ${path} and its companion translation using these open notes. Preserve filenames, asset paths and block IDs; do not modify review or vocabulary records. Report which notes were addressed and which need human review.\n`
  const excerpts = selected.map(note => `[${note.id}] ${note.quoteLang} · ${note.quoteRange?.map(part => part.blockId ?? part.blockKey).join(', ') ?? note.blockId ?? note.blockKey ?? 'quote'}\n${note.quote}\n${note.comment}`).join('\n\n')
  if (intro.length + excerpts.length <= 19_000) return intro + excerpts
  const ids = selected.map(note => note.id).join(', ').slice(0,8000)
  const suffix = ui === 'zh' ? `\n\n以上为节选。完整批注存于本文 .review/documents/ 记录中，请只读该记录并处理以下全部 ID：${ids}` : `\n\nThe text above is an excerpt. Read the complete notes from this article’s .review/documents/ record and address all these IDs: ${ids}`
  return intro + excerpts.slice(0, Math.max(0, 19_000 - intro.length - suffix.length)) + suffix
}
