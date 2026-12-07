import { describe, expect, it, vi } from 'vitest'
import { flushWindowBeforeClose } from './window-lifecycle'

describe('window close flush handshake',()=>{
  it('captures and waits for the current passage before acknowledging persisted drafts',async()=>{
    const events:string[]=[]
    let release!:()=>void
    const waiting=new Promise<void>(resolve=>{release=resolve})
    const complete=vi.fn(async()=>{events.push('ack')})
    const pending=flushWindowBeforeClose('request-a',{capture:()=>events.push('capture'),flush:async()=>{events.push('flush');await waiting},persist:()=>{events.push('drafts');return true},complete})
    expect(events).toEqual(['capture','flush']);expect(complete).not.toHaveBeenCalled()
    release();await pending
    expect(events).toEqual(['capture','flush','drafts','ack']);expect(complete).toHaveBeenCalledExactlyOnceWith('request-a',true)
  })
  it.each(['capture','flush','persist'])('acknowledges failure without throwing when %s cannot save',async stage=>{
    const complete=vi.fn().mockResolvedValue(undefined)
    const fail=()=>{throw Error('Storage unavailable')}
    await expect(flushWindowBeforeClose('request-b',{capture:stage==='capture'?fail:()=>{},flush:stage==='flush'?async()=>fail():async()=>{},persist:stage==='persist'?()=>false:()=>true,complete})).resolves.toBeUndefined()
    expect(complete).toHaveBeenCalledExactlyOnceWith('request-b',false)
  })
  it('does not leave an unhandled rejection if the window already disappeared',async()=>{
    await expect(flushWindowBeforeClose('gone',{capture:()=>{},flush:async()=>{},persist:()=>true,complete:async()=>{throw Error('Destroyed')}})).resolves.toBeUndefined()
  })
})
