import type { UiLang } from '@shared/types'

export function documentEditError(error: unknown, ui: UiLang): string {
  const code = String(error), en = ui === 'en'
  if (/CONFLICT|DOCUMENT_CHANGED|SOURCE_CHANGED|EDIT_EXPIRED|ID_CHANGED/.test(code)) return en ? 'The saved file changed. Any edit draft is kept here; read the latest content before trying again.' : '已保存的文件又有修改。编辑草稿仍保留在这里，请先读取最新内容后再试。'
  if (/MARKERS/.test(code)) return en ? 'Keep the existing block ID comments so annotations stay attached.' : '请保留原有 block ID 注释，以便批注继续定位。'
  if (/STRUCTURE|EDIT_INPUT/.test(code)) return en ? 'Edit this paragraph in place, preserving its block type and any nested IDs.' : '请在本段内微调，保留段落类型和内部已有的 ID。'
  if (/EDIT_COMPLEX/.test(code)) return en ? 'This change affects a shared Markdown definition. Review that definition in the source file before reverting.' : '此处改动涉及共享的 Markdown 定义，请在源文件中核对后撤回。'
  if (/BUSY/.test(code)) return en ? 'Wait for the current AI or translation task to finish, then try again.' : '请等当前 AI 或翻译任务结束后再试。'
  if (/RECOVERY_REQUIRED/.test(code)) return en ? 'An external edit prevented automatic rollback. The recovery record was kept; your newer files were not overwritten.' : '检测到外部修改，无法自动回滚。恢复记录已保留，较新的文件未被覆盖。'
  return en ? 'The edit could not be saved. Your draft is still here.' : '未能保存修改，草稿仍保留在这里。'
}
