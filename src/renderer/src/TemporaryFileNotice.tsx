import { useState } from 'react'
import { FolderPlus, LoaderCircle } from 'lucide-react'
import type { UiLang } from '../../shared/types'
import { spaceError } from './Spaces'

export function TemporaryFileNotice({ path, ui, onAddFolder }: { path: string; ui: UiLang; onAddFolder: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  return <span className="temporary-file-notice" title={path}>
    <span>{ui === 'zh' ? '临时文章' : 'Temporary article'}</span>
    <button type="button" className="btn small ghost" disabled={busy} onClick={async () => {
      if (busy) return
      setBusy(true); setError('')
      try { await onAddFolder() } catch (reason) { setError(spaceError(reason, ui)) } finally { setBusy(false) }
    }}>{busy ? <LoaderCircle className="spin" size={14} /> : <FolderPlus size={14} />}{ui === 'zh' ? '将所在文件夹添加为空间' : 'Add containing folder as a space'}</button>
    {error && <span className="temporary-file-error" role="alert">{error}</span>}
  </span>
}
