import { describe, expect, it } from 'vitest'
import { parseDocument } from '../../shared/markdown'
import type { LearnedWord, Note } from '../../shared/types'
import { applyReviewUpdate, notesAfterRequest, reviewAfterRequest, type ReviewUpdate } from './review-sync'
import type { Doc } from './types'

const original='<!-- block:p1 -->\nA review passage.'
const note:Note={id:'note-a',blockId:'p1',blockKey:'id:p1',quote:'review passage',quoteLang:'source',comment:'Original note',createdAt:'2026-12-07T00:00:00Z',status:'open'}
function document():Doc { return {sourcePath:'/space/article.md',sourceText:original,source:parseDocument(original,'Article'),zh:null,notes:[note],words:[],notesMissing:false,dir:'/space',zhText:null,assetVersion:1,missing:false} }
function update(patch:Partial<ReviewUpdate>={}):ReviewUpdate {return{sourcePath:'/space/article.md',notes:[{...note,comment:'Saved in the other window',status:'resolved'}],words:[{id:'word-a',word:'review',key:'review',sentence:'A review passage.',meaning:'审阅',blockId:'p1',createdAt:'2026-12-07T00:00:00Z'} satisfies LearnedWord],notesMissing:false,...patch}}

describe('cross-window saved review events',()=>{
  it('reconciles notes and vocabulary without replacing parsed article content or mutating the previous model',()=>{
    const current=document()
    const next=applyReviewUpdate(current,update())
    expect(next.notes[0]).toMatchObject({comment:'Saved in the other window',status:'resolved',blockKey:'id:p1'})
    expect(next.words[0].id).toBe('word-a');expect(next.source).toBe(current.source);expect(next.sourceText).toBe(original)
    expect(current.notes[0].comment).toBe('Original note')
  })
  it('ignores another article, even when it shares a block ID',()=>{
    const current=document();expect(applyReviewUpdate(current,update({sourcePath:'/other/article.md'}))).toBe(current)
  })
  it('applies deletions and review recovery status while retaining current parsed blocks',()=>{
    const current=document();const next=applyReviewUpdate(current,update({notes:[],words:[],notesMissing:true,legacyUnassigned:2}))
    expect(next.notes).toEqual([]);expect(next.words).toEqual([]);expect(next.notesMissing).toBe(true);expect(next.legacyUnassigned).toBe(2)
    expect(next.source.blocks).toBe(current.source.blocks)
  })
  it.each(['save','edit','status','delete','restore','get'])('does not let a late %s reply replace a newer review event',operation=>{
    const before=update({notes:[note],words:[]}), stale={...before,notes:[{...note,comment:operation}]}
    const latest=update({notes:[note,{...note,id:'note-b',comment:'Other window'}]})
    expect(notesAfterRequest(stale,before,latest)).toBe(latest)
    expect(notesAfterRequest(stale,before,before)).toBe(stale)
  })
  it('protects words from old save/delete responses and preserves a reply if no intervening event exists',()=>{
    const before=update({words:[]}),latest=update(),stale:LearnedWord[]=[]
    expect(reviewAfterRequest(stale,before,latest,value=>value.words)).toBe(latest.words)
    expect(reviewAfterRequest(stale,before,before,value=>value.words)).toBe(stale)
    expect(notesAfterRequest(before,undefined,undefined)).toBe(before)
  })
  it('uses event identity even when successive mutations have equivalent contents',()=>{
    const before=update(),latest={...before}
    expect(notesAfterRequest({...before,notes:[]},before,latest)).toBe(latest)
  })
})
