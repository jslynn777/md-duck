import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createWindowStateStore, parseWindowState, WINDOW_STATE_LIMITS, type WindowState, type SavedReaderWindow } from './window-state-store'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, {recursive:true,force:true}))) })
async function fixture() { const root = await mkdtemp(join(tmpdir(),'mdduck-window-state-')); roots.push(root); return {root,file:join(root,'windows.json')} }
const entry = (patch: Partial<SavedReaderWindow> = {}): SavedReaderWindow => ({id:'window-one',kind:'space',spaceId:'space-one',openPath:'/library/one.md',prefs:{mode:'bilingual',sidebar:false,bilingualLayout:'reveal'},scroll:{'/library/one.md':'p:one'},history:{entries:['/library/one.md'],index:0},bounds:{x:-1200,y:80,width:1000,height:700},...patch})
const state = (windows = [entry()]): WindowState => ({version:1,windows,recentBounds:{x:-1200,y:80,width:1000,height:700}})

describe('window restoration metadata', () => {
  it('returns an empty state without writing a file on first launch', async () => {
    const {file,root} = await fixture()
    expect(await createWindowStateStore(file).load()).toEqual({version:1,windows:[]})
    expect(await readdir(root)).toEqual([])
  })
  it('roundtrips separate windows for one space, home and temporary readers', async () => {
    const {file} = await fixture(), store = createWindowStateStore(file,{platform:'darwin'})
    const one = entry(), two = entry({id:'window-two',openPath:'/library/two.md',prefs:{mode:'source',sidebar:true},scroll:{'/library/two.md':'p:two'},history:{entries:['/library/one.md','/library/two.md'],index:1}})
    const {spaceId: _, ...home} = entry({id:'home',kind:'home',openPath:null,scroll:{},history:{entries:[],index:-1}})
    const temporary = {...home,id:'temporary',kind:'temporary' as const,temporaryFile:'/drafts/loose.md',openPath:'/drafts/loose.md'}
    const expected = state([one,two,home,temporary])
    await store.save(expected); await store.flush()
    expect(await createWindowStateStore(file,{platform:'darwin'}).load()).toEqual(expected)
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600)
  })
  it('captures queued writes immediately and atomically keeps the latest window list', async () => {
    const {file,root} = await fixture(), store = createWindowStateStore(file,{platform:'darwin'})
    const original = state(), first = store.save(original)
    original.windows[0].openPath = '/mutated.md'; original.windows[0].scroll['/library/one.md'] = 'changed'
    await first
    expect((await store.load()).windows[0]).toMatchObject({openPath:'/library/one.md',scroll:{'/library/one.md':'p:one'}})
    await Promise.all([store.save(state([entry({id:'first'})])),store.save(state([entry({id:'last'})]))])
    await store.flush()
    expect((await store.load()).windows.map(window => window.id)).toEqual(['last'])
    expect(await readdir(root)).toEqual(['windows.json'])
  })
  it('rejects corrupt and oversize storage without overwriting the original bytes', async () => {
    const {file} = await fixture()
    for (const bad of ['{broken', JSON.stringify({...state(),version:2}), ' '.repeat(WINDOW_STATE_LIMITS.bytes+1)]) {
      await writeFile(file,bad)
      await expect(createWindowStateStore(file).load()).rejects.toThrow('ERR_WINDOW_STATE')
      expect(await readFile(file,'utf8')).toBe(bad)
    }
    await writeFile(file,Buffer.from([0xff,0xfe]))
    await expect(createWindowStateStore(file).load()).rejects.toThrow('ERR_WINDOW_STATE')
  })
  it('never replaces a valid file with a bad update', async () => {
    const {file} = await fixture(), store = createWindowStateStore(file,{platform:'darwin'})
    await store.save(state())
    const before = await readFile(file,'utf8')
    await expect(store.save(state([entry({openPath:'relative.md'})]))).rejects.toThrow('ERR_WINDOW_STATE')
    expect(await readFile(file,'utf8')).toBe(before)
  })
  it('trims only the window snapshot scroll map and always retains the open article anchor', async () => {
    const {file} = await fixture(), store = createWindowStateStore(file,{platform:'darwin'})
    const scroll = Object.fromEntries(Array.from({length:1100},(_,index)=>[`/library/${index}.md`,`p:${index}`]))
    const input = state([entry({openPath:'/library/0.md',scroll})])
    await store.save(input)
    const saved = await store.load()
    expect(Object.keys(saved.windows[0].scroll)).toHaveLength(1000)
    expect(saved.windows[0].scroll['/library/0.md']).toBe('p:0')
    expect(saved.windows[0].scroll['/library/1099.md']).toBe('p:1099')
    expect(Object.keys(scroll)).toHaveLength(1100)
    expect(() => parseWindowState(input,'darwin')).toThrow('ERR_WINDOW_STATE')
  })
  it('rejects prototype-shaped, accessor and credential-bearing input at every object layer', () => {
    const polluted = JSON.parse(JSON.stringify(state()).replace('"prefs":{','"prefs":{"__proto__":{"polluted":true},'))
    const accessor = state(); Object.defineProperty(accessor.windows[0].scroll,'/secret.md',{get:()=>{throw Error('getter executed')},enumerable:true})
    for (const input of [polluted,accessor,{...state(),apiKey:'secret'},state([entry({prefs:{apiKey:'secret'} as any})]),{...state(),constructor:{}},Object.assign(Object.create({inherited:true}),state())]) {
      expect(() => parseWindowState(input,'darwin')).toThrow('ERR_WINDOW_STATE')
    }
    expect(({} as any).polluted).toBeUndefined()
  })
  it('bounds windows, history, anchors and serialized size and rejects inconsistent kinds', () => {
    for (const input of [state(Array.from({length:33},(_,i)=>entry({id:`w-${i}`}))),state([entry(),entry()]),state([entry({history:{entries:[],index:0}})]),state([entry({history:{entries:Array(101).fill('/a.md'),index:0}})]),state([entry({scroll:{'/a.md':'x'.repeat(1025)}})]),state([entry({kind:'home'})]),state([entry({kind:'temporary',spaceId:undefined})]),state([entry({bounds:{x:NaN,y:0,width:1000,height:700}})])]) {
      expect(() => parseWindowState(input,'darwin')).toThrow('ERR_WINDOW_STATE')
    }
    const huge = Object.fromEntries(Array.from({length:1000},(_,i)=>[`/${'a'.repeat(2000)}-${i}.md`,'p']))
    expect(() => parseWindowState(state([entry({scroll:huge})]),'darwin')).not.toThrow()
    expect(() => parseWindowState(state([entry({scroll:huge}),entry({id:'two',scroll:huge})]),'darwin')).toThrow('ERR_WINDOW_STATE')
    const sparse = state(); sparse.windows = Array(2)
    expect(() => parseWindowState(sparse,'darwin')).toThrow('ERR_WINDOW_STATE')
  })
  it('accepts Windows drive/UNC paths and rejects drive-relative, device and alternate-stream paths', () => {
    for (const path of ['C:\\文稿\\one.md','\\\\server\\share\\one.md']) {
      const input = state([entry({openPath:path,scroll:{[path]:'p'},history:{entries:[path],index:0}})])
      expect(parseWindowState(input,'win32').windows[0].openPath).toBe(path)
    }
    for (const path of ['one.md','C:one.md','\\one.md','\\\\?\\C:\\one.md','C:\\one.md:secret','C:\\a\\..\\one.md','C:\\one\u0000.md']) {
      expect(() => parseWindowState(state([entry({openPath:path})]),'win32')).toThrow('ERR_WINDOW_STATE')
    }
    for (const path of ['one.md','/a/../one.md','/','/a\n.md']) expect(() => parseWindowState(state([entry({openPath:path})]),'darwin')).toThrow('ERR_WINDOW_STATE')
  })
})
