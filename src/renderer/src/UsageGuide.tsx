import { useEffect, useId, useRef, useState } from 'react'
import { Copy, ExternalLink, X } from 'lucide-react'
import type { UiLang } from '@shared/types'
import { getAuthoringPrompt, getRevisionPrompt } from '@shared/authoring-guide'
import './usage-guide.css'

export function PromptTools({ ui }: { ui: UiLang }) {
  const zh = ui === 'zh'
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState<'write' | 'revise' | null>(null)
  const previewId = useId()
  async function copy(kind: 'write' | 'revise') {
    try {
      await window.api.copyText(kind === 'write' ? getAuthoringPrompt(ui) : getRevisionPrompt(ui))
      setMessage(zh ? '已复制。粘贴到你使用的 AI，填写开头的任务信息即可。' : 'Copied. Paste into your AI and fill in the task details at the top.')
    } catch {
      setPreview(kind)
      setMessage(zh ? '自动复制失败，请从下方规则中选择并复制。' : 'Could not copy automatically. Select and copy the prompt below.')
    }
  }
  return <div className="guide-prompts">
    <div className="guide-actions">
      <button className="btn small ghost" onClick={() => void copy('write')}><Copy size={14} />{zh ? '复制写作提示词' : 'Copy writing prompt'}</button>
      <button className="btn small ghost" onClick={() => void copy('revise')}><Copy size={14} />{zh ? '复制修改提示词' : 'Copy revision prompt'}</button>
    </div>
    <p className="guide-copy-status" role="status">{message}</p>
    <button className="guide-text-button" aria-expanded={preview !== null} aria-controls={previewId}
      onClick={() => setPreview(preview ? null : 'write')}>{zh ? '查看提示词内容' : 'Read the prompts'}</button>
    <div id={previewId} hidden={!preview}>
      <div className="seg guide-prompt-tabs" role="group" aria-label={zh ? '提示词类型' : 'Prompt type'}>
        <button aria-pressed={preview === 'write'} onClick={() => setPreview('write')}>{zh ? '写作' : 'Writing'}</button>
        <button aria-pressed={preview === 'revise'} onClick={() => setPreview('revise')}>{zh ? '修改' : 'Revision'}</button>
      </div>
      <textarea readOnly aria-label={zh ? '给 AI 的完整提示词' : 'Full prompt for your AI'} rows={11}
        value={preview === 'revise' ? getRevisionPrompt(ui) : getAuthoringPrompt(ui)} />
    </div>
  </div>
}

export function UsageGuide({ ui, onClose }: { ui: UiLang; onClose: () => void }) {
  const zh = ui === 'zh'
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [platform, setPlatform] = useState<'mac' | 'win'>(window.api.platform === 'darwin' ? 'mac' : 'win')
  const [linkError, setLinkError] = useState(false)
  const modifier = platform === 'mac' ? '⌘' : 'Ctrl'
  useEffect(() => { if (!dialogRef.current?.open) dialogRef.current?.showModal() }, [])
  const steps = zh ? [
    ['准备本地文章', '让任意 AI 或编辑器把文章保存到文件夹。一个系列一个目录，一篇文章一个小文件夹；例如 01-intro、02-materials。'],
    ['添加文章空间', '打开“所有空间”，添加系列的上级文件夹。每个空间保留自己的文章、阅读位置和列表状态。左侧默认按名称排列，编号按 1、2、10 排序。'],
    ['阅读并留下具体意见', '切换原文、中文或对照。选中需要修改的句子，点“批注”；批注抽屉可一键把未完成意见交给 AI，也可复制到其他 AI。'],
    ['保存修改，再回来看', '让 AI 修改同一位置的文件。保存后阅读内容会更新；检查译文配对和“待复核”意见，确认后标为完成，定稿后再归档。']
  ] : [
    ['Prepare local articles', 'Use any AI or editor to save Markdown files. Give each series a folder and each article its own subfolder, such as 01-intro and 02-materials.'],
    ['Add an article space', 'Open All spaces and add the parent folder. Each space remembers its article, reading position and list state. Names sort naturally: 1, 2, 10.'],
    ['Read and leave specific feedback', 'Switch between source, Chinese and bilingual views. Select a sentence to comment. Send open notes to an AI engine from the Notes drawer, or copy them to an external AI.'],
    ['Save changes and review again', 'Have your AI edit the same files. Saved changes appear in the reader. Check pairing and notes marked for review, resolve confirmed fixes, then archive finished articles.']
  ]
  return <dialog ref={dialogRef} className="usage-guide" aria-labelledby={titleId} onClose={onClose}
    onCancel={(event) => { event.preventDefault(); dialogRef.current?.close() }}>
    <header className="guide-heading">
      <h2 id={titleId}>{zh ? '使用指南' : 'Using MD Duck'}</h2>
      <button className="btn icon ghost" autoFocus onClick={() => dialogRef.current?.close()} aria-label={zh ? '关闭使用指南' : 'Close guide'}><X size={18} /></button>
    </header>
    <div className="guide-body">
      <p className="guide-intro">{zh ? '用你喜欢的工具写，在 MD Duck 里读和审阅。文件夹就是你的文章库。' : 'Write with your favorite tools. Read and review in MD Duck. Your folder is your library.'}</p>
      <ol className="guide-steps">{steps.map(([title, body], index) => <li key={index}><span aria-hidden="true">{index + 1}</span><div><h3>{title}</h3><p>{body}</p></div></li>)}</ol>
      <details className="guide-details"><summary>{zh ? '多个项目怎样切换，AI 怎样找对空间？' : 'How do spaces work with multiple projects and AI?'}</summary>
        <p>{zh ? '点击左侧栏顶部空间名称（侧栏收起时在左上角），选择项目即可继续上次阅读。右键空间卡片可在独立窗口打开；同一个空间已有窗口时会直接切到那个窗口。搜索、筛选、折叠的文件夹和排序分别保留。' : 'Use the space name at the top of the sidebar, or top left when collapsed, to resume a project. Right-click a space to open a separate window; an existing window for that space is focused instead. Search, filters, collapsed folders and sorting are remembered separately.'}</p>
        <p>{zh ? '“给 AI 的空间说明”包含固定空间标识、本机目录、当前文章、文件规则和打开链接。复制给支持本地操作的 AI，让它先核对目录，再修改指定文章。你切换阅读空间不会改变原任务的目标。' : 'Space instructions for AI include the stable space ID, local folder, current article, file rules and an opening link. Give them to an AI with local access so it checks the directory before editing. Switching your reading space does not change that task’s target.'}</p>
        <p>{zh ? '说明不会自动连接 AI 或授予文件权限。普通聊天 AI 无法直接访问本地时，可继续用复制文字或截图反馈。移动了整个文件夹后，使用“重新定位文件夹”；从空间列表移除只移除入口，不删除本地内容。' : 'Instructions do not connect an AI or grant file access. For a chat AI without local access, keep using copied text or screenshots. If you move the whole folder, choose Locate folder. Removing a space only removes its shortcut, not local content.'}</p>
      </details>
      <details className="guide-details"><summary>{zh ? 'AI 改完后，怎样找到改动？' : 'How do I find what my AI changed?'}</summary>
        <p>{zh ? '原文或译文有新内容时，文章显示“有改动”，文件夹显示数量。点击“有改动”筛选当前“全部”或“已归档”列表，顺序保持不变。' : 'Changed source or translation text gives an article an Updated marker and its folder a count. Select Updated to filter the current All or Archived list without changing its order.'}</p>
        <p>{zh ? '打开文章后点“查看改动”，查看词级红删绿增，逐处查看、在正文高亮，或将单处改动撤回到上次确认版本。读完再点“标为已查看”；仅打开不会清除标记，也不会完成批注。' : 'Open the article and select View changes to inspect word-level red deletions and green insertions. Step through changes, show them in the article, or revert one paragraph, then select Mark as viewed. Opening alone does not clear the marker or resolve comments.'}</p>
        <p>{zh ? '首次记录只建立比较起点，不提示已有内容是改动。本地只保留最近一次确认版本；需要完整修改历史时另存副本或使用版本管理。' : 'The first record establishes a starting point without marking existing text as changed. Only the latest confirmed version is kept locally; use copies or version control for a full revision history.'}</p>
      </details>
      <details className="guide-details"><summary>{zh ? '在一个抽屉完成批注、改稿和验收' : 'Notes, revision and review in one drawer'}</summary>
        <p>{zh ? '右侧抽屉可切换“批注 / AI / 单词”，拖动左边界调宽。批注可跨段选择，点击“交给 AI 修改”带入引用、文章路径与块 ID；选择引擎并提交后才执行。' : 'Switch Notes / AI / Words in one drawer and drag its left edge to resize. Notes can span paragraphs. Give to AI carries quotes, the article path and block IDs into a draft; choose an engine and submit to start.'}</p>
        <p>{zh ? '可使用已安装并登录的 Codex、Claude Code、Gemini CLI，或在设置连接内置 API。API 与 Claude/Gemini 改稿先预览，再确认写回。完成后逐词复核改动；完成任务不等于完成批注或发布文章。' : 'Use a locally installed and signed-in Codex, Claude Code or Gemini CLI, or connect a built-in API in Settings. API and Claude/Gemini edits are previewed before you approve writing. Review the resulting word-level changes; a finished task does not resolve notes or publish the article.'}</p>
        <p>{zh ? '只改一段措辞时，点击段落旁的“微调”，或 Cmd/Ctrl + 双击。编辑 Markdown 后保存；并发改动会保留草稿并提示冲突。原文改动后，可以预览增量同步到译文。' : 'For a small change, choose Edit paragraph or Cmd/Ctrl + double-click. Save the Markdown in place; concurrent file changes preserve your draft and report a conflict. Source changes can then be synchronized to the translation with a preview.'}</p>
      </details>
      <details className="guide-details"><summary>{zh ? '怎样把阅读调舒服？' : 'Make reading comfortable'}</summary>
        <p>{zh ? '“阅读排版”集中调整主题、字体、字号、行距、栏宽和左右 / 上下 / 隐显对照。主题、字体和朗读偏好跨空间共享；每个空间保留自己的文章、阅读位置、阅读模式和对照形态。' : 'Reading appearance combines theme, font, size, spacing, width and side-by-side / interleaved / reveal layouts. Appearance and speech preferences are shared; each space remembers its article, reading position, mode and bilingual layout.'}</p>
        <p>{zh ? '标题下方的状态胶囊只在有信息时出现；点开查看配对、翻译或改动详情。结构智能配对可以直接阅读，确认后才写入块标记锁定。朗读可从当前段继续往下，浮动条直接切换语速。' : 'Status chips below the title open pairing, translation or change details. Structural pairing is available for reading; markers are written only after you confirm locking. Speech continues from the chosen paragraph, with speed controls in the floating bar.'}</p>
      </details>
      <section>
        <h3>{zh ? '先把这份规则交给 AI' : 'Give your AI the file rules'}</h3>
        <p>{zh ? '包含目录、文件名、图片和双语标记规则。使用外部 AI 写文件，无需在 MD Duck 配置密钥。' : 'Includes folders, filenames, images and bilingual markers. An external AI can prepare files without connecting an API key in MD Duck.'}</p>
        <PromptTools ui={ui} />
      </section>
      <details className="guide-details"><summary>{zh ? '文件应该怎样放？' : 'How should files be organized?'}</summary>
        <pre>{`my-library/\n  01-my-series/\n    01-intro/\n      article.md\n      article.zh.md\n      assets/\n    02-next-article/\n      article.md`}</pre>
        <p>{zh ? 'article.md 是原文，article.zh.md 是可选中文译文；图片用 assets/image.jpg 这样的相对路径。双语精确对照使用相同的 block 标记，完整示例在提示词中。' : 'article.md is the source; article.zh.md is optional Chinese. Use relative image paths like assets/image.jpg. Matching block markers enable precise bilingual pairing; the prompt includes an example.'}</p>
        <p>{zh ? '工具栏按稿件语言显示，选中状态标出当前阅读模式。短文可在文件开头的 YAML 信息中写 lang: fr，明确指定为法语。' : 'The toolbar names each language and highlights the selected view. For a short French text, set lang: fr in the Markdown front matter.'}</p>
        <p>{zh ? '文章旁的 .review 和库内的 .mdduck 保存批注、词汇和管理记录。备份、搬家时一起保留；移动或归档优先用文章的“…”菜单。' : 'Keep .review and .mdduck when backing up or moving a library: they hold notes, vocabulary and library records. Use the article’s “…” menu to move or archive it.'}</p>
        <p>{zh ? '本机设置和未保存批注草稿只在当前电脑上，换电脑前先保存草稿。' : 'App settings and unsaved note drafts stay on this computer. Save drafts before switching computers.'}</p>
      </details>
      <section className="guide-platform">
        <div className="guide-platform-heading"><h3>{zh ? '常用操作' : 'Everyday controls'}</h3><div className="seg" role="group" aria-label={zh ? '查看系统操作' : 'Platform controls'}>
          <button aria-pressed={platform === 'mac'} className={platform === 'mac' ? 'on' : ''} onClick={() => setPlatform('mac')}>Mac</button>
          <button aria-pressed={platform === 'win'} className={platform === 'win' ? 'on' : ''} onClick={() => setPlatform('win')}>Windows</button>
        </div></div>
        <dl><div><dt>{zh ? '文内双语搜索' : 'Search both languages'}</dt><dd>{modifier} + F</dd></div>
          <div><dt>{zh ? '快速切文章 / 空间' : 'Quick article / space switch'}</dt><dd>{modifier} + K</dd></div>
          <div><dt>{zh ? '切侧栏' : 'Toggle sidebar'}</dt><dd>{modifier} + \</dd></div>
          <div><dt>{zh ? '调整 / 恢复字号' : 'Adjust / reset font size'}</dt><dd>{modifier} + / − / 0</dd></div>
          <div><dt>{zh ? '上 / 下一篇' : 'Previous / next article'}</dt><dd>{platform === 'mac' ? '⌥' : 'Alt'} + ↑ / ↓</dd></div>
          <div><dt>{zh ? '显示 / 隐藏译文' : 'Reveal / hide translations'}</dt><dd>{platform === 'mac' ? '⌥' : 'Alt'} + T</dd></div>
          <div><dt>{zh ? '打开文件夹' : 'Open folder'}</dt><dd>{modifier} + O</dd></div>
          <div><dt>{zh ? '所有空间' : 'All spaces'}</dt><dd>{modifier} + Shift + S</dd></div>
          <div><dt>{zh ? '保存批注' : 'Save note'}</dt><dd>{modifier} + Enter</dd></div>
          <div><dt>{zh ? '选中文字后批注' : 'Comment on selected text'}</dt><dd>{platform === 'mac' ? '⌥' : 'Alt'} + Enter</dd></div>
          <div><dt>{zh ? '原文 / 中文 / 对照' : 'Source / Chinese / Bilingual'}</dt><dd>1 / 2 / 3</dd></div>
          <div><dt>{zh ? '查看真实文件' : 'Find the actual file'}</dt><dd>{zh ? (platform === 'mac' ? '右键文章 → 在 Finder 中显示' : '右键文章 → 显示文件所在位置') : (platform === 'mac' ? 'Right-click → Show in Finder' : 'Right-click → Show in folder')}</dd></div></dl>
      </section>
    </div>
    <footer className="guide-footer">
      <button className="btn small ghost" onClick={() => {
        setLinkError(false)
        void window.api.openExternal(`https://mdduck.com/${zh ? '' : 'en/'}guide/`).catch(() => setLinkError(true))
      }}><ExternalLink size={14} />{zh ? '完整图解与示例下载' : 'Full walkthrough and examples'}</button>
      {linkError && <span role="alert">{zh ? '无法打开浏览器，请访问 mdduck.com/guide/' : 'Could not open the browser. Visit mdduck.com/en/guide/'}</span>}
      <button className="btn small primary" onClick={() => dialogRef.current?.close()}>{zh ? '返回阅读' : 'Back to reading'}</button>
    </footer>
  </dialog>
}
