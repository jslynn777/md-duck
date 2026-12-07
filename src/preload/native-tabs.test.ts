import { describe, expect, it, vi } from 'vitest'
import { observeNativeTabs } from './native-tabs'

function bridge() {
  let resolve!: (value: unknown) => void, listener!: (value: unknown) => void
  const promise = new Promise<unknown>(done => {resolve=done})
  const off=vi.fn(), apply=vi.fn(), read=vi.fn(()=>promise)
  const subscribe=vi.fn((callback:(value:unknown)=>void)=>{listener=callback;return off})
  return {read,subscribe,apply,off,resolve,push:(value:unknown)=>listener(value)}
}
describe('private native tab inset synchronization',()=>{
  it('applies the initial main-process state and later native merge/detach updates',async()=>{
    const value=bridge(), dispose=observeNativeTabs('darwin',value)
    value.resolve(true);await Promise.resolve()
    expect(value.apply).toHaveBeenCalledExactlyOnceWith(true)
    value.push(false);expect(value.apply).toHaveBeenLastCalledWith(false)
    dispose();expect(value.off).toHaveBeenCalledOnce()
  })
  it('does not let an old initial response cover a newer push',async()=>{
    const value=bridge();observeNativeTabs('darwin',value)
    value.push(true);value.resolve(false);await Promise.resolve()
    expect(value.apply).toHaveBeenCalledExactlyOnceWith(true)
  })
  it('ignores malformed state and stops applying pending responses after cleanup',async()=>{
    const value=bridge(), dispose=observeNativeTabs('darwin',value)
    value.push('true');value.push({visible:true});expect(value.apply).not.toHaveBeenCalled()
    dispose();value.resolve(true);value.push(false);await Promise.resolve()
    expect(value.apply).not.toHaveBeenCalled();expect(value.off).toHaveBeenCalledOnce()
  })
  it.each(['win32','linux'])('does not subscribe or request tab state on %s',platform=>{
    const value=bridge();observeNativeTabs(platform,value)()
    expect(value.subscribe).not.toHaveBeenCalled();expect(value.read).not.toHaveBeenCalled();expect(value.apply).not.toHaveBeenCalled()
  })
})
