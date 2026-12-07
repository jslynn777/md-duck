import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { NoteEditor, type NoteEditorTarget } from './NoteEditor'
import { UiProvider } from './i18n'
vi.mock('@shared/i18n', async () => await import('../../shared/i18n'))

const target:NoteEditorTarget={sourcePath:'/articles/article.md',draftKey:'local-copy',quote:'The passage',lang:'source',blockId:'one',blockKey:'id:one',noteId:'note-a',originalComment:'Original saved comment',unavailable:false}
function render(conflict:boolean,ui:'zh'|'en'='en') {
  return renderToStaticMarkup(createElement(UiProvider,{value:ui},createElement(NoteEditor,{target:{...target,...(conflict?{conflictComment:'Peer saved <a different comment>'}:{})},comment:'My preserved draft',hasDraft:true,persisted:true,saving:false,error:conflict?'Note changed':'',onComment:vi.fn(),onSave:vi.fn(),onClose:vi.fn(),onDiscard:vi.fn(),onCopy:vi.fn(),onAcceptLatest:vi.fn()})))
}
describe('concurrent saved-note editing',()=>{
  it('retains the user input, shows the peer version escaped, and blocks save until comparison',()=>{
    const html=render(true)
    expect(html).toContain('My preserved draft')
    expect(html).toContain('Peer saved &lt;a different comment&gt;')
    expect(html).toContain('Compared — continue with my draft')
    expect(html).toMatch(/<button[^>]+disabled=""[^>]*>Save changes<\/button>/)
  })
  it('allows ordinary editing and provides the same explicit conflict step in Chinese',()=>{
    expect(render(false)).not.toMatch(/<button[^>]+disabled=""[^>]*>Save changes<\/button>/)
    const html=render(true,'zh')
    expect(html).toContain('其他窗口保存的最新批注')
    expect(html).toContain('已核对，继续编辑我的草稿')
  })
})
