import { describe, expect, it } from 'vitest'
import { noteTaskPrompt } from './note-task'
import { validTaskNoteIds } from './codex-task'
import type { Note } from './types'
const note: Note = {id:'note1',blockId:'a',blockKey:'id:a',quote:'First. Second.',quoteLang:'source',comment:'Clarify both',createdAt:'',status:'open',quoteRange:[{blockId:'a',blockKey:'id:a',quote:'First.'},{blockId:'b',blockKey:'id:b',quote:'Second.'}]}
describe('notes handed to every AI engine', () => {
  it('includes article, all spanned block IDs, quote, instruction and immutable data rules', () => {
    const prompt = noteTaskPrompt('series/article.md',[note,{...note,id:'done',status:'resolved'}],'en')
    expect(prompt).toContain('series/article.md'); expect(prompt).toContain('a, b')
    expect(prompt).toContain('First. Second.'); expect(prompt).toContain('Clarify both')
    expect(prompt).not.toContain('[done]'); expect(prompt).toContain('do not modify review')
  })
  it('keeps a large batch within the CLI prompt budget and points to the complete local records', () => {
    const prompt = noteTaskPrompt('article.md',Array.from({length:500},(_,i)=>({...note,id:String(i),comment:'Long comment '.repeat(1000)})),'zh')
    expect(prompt.length).toBeLessThanOrEqual(20000); expect(prompt).toContain('.review/documents/')
  })
  it('validates association IDs without accepting malformed task input', () => {
    expect(validTaskNoteIds(['n1','n2'])).toBe(true); expect(validTaskNoteIds(undefined)).toBe(true)
    expect(validTaskNoteIds([''])).toBe(false); expect(validTaskNoteIds([1])).toBe(false)
  })
})
