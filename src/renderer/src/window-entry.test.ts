import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import type { SpaceSummary } from '../../shared/spaces'
import { LibraryPanel } from './LibraryPanel'
import { QuickSwitch } from './QuickSwitch'
import { SpaceSwitcher, SpaceSwitchRow } from './SpaceSwitcher'
import { TemporaryFileNotice } from './TemporaryFileNotice'
import { newWindowRequested } from './window-actions'

const hooks=vi.hoisted(()=>({cursor:0,slots:[] as unknown[]}))
vi.mock('react',async importOriginal=>({ ...await importOriginal<typeof import('react')>(),
  useState:(initial:unknown)=>{const index=hooks.cursor++;if(!(index in hooks.slots))hooks.slots[index]=typeof initial==='function'?initial():initial;return[hooks.slots[index],(next:unknown)=>{hooks.slots[index]=typeof next==='function'?next(hooks.slots[index]):next}]},
  useRef:(current:unknown)=>{const index=hooks.cursor++;if(!(index in hooks.slots))hooks.slots[index]={current};return hooks.slots[index]},
  useId:()=> 'window-entry',useMemo:(factory:()=>unknown)=>factory(),useEffect:()=>{},useLayoutEffect:()=>{}
}))
vi.mock('react-dom',()=>({createPortal:(node:unknown)=>node}))
vi.mock('./space-motion',()=>({useSpacePresence:(open:boolean)=>open}))

type Node=ReactElement<{children?:ReactNode;[key:string]:unknown}>
function all(value:ReactNode):Node[]{if(Array.isArray(value))return value.flatMap(all);if(!value||typeof value!=='object'||!('props' in value))return[];return[value as Node,...all((value as Node).props.children)]}
function label(value:ReactNode):string{if(Array.isArray(value))return value.map(label).join('');if(typeof value==='string'||typeof value==='number')return String(value);return value&&typeof value==='object'&&'props' in value?label((value as Node).props.children):''}
function button(tree:ReactNode,name:string){const node=all(tree).find(node=>node.type==='button'&&(label(node.props.children)===name||node.props['aria-label']===name));if(!node)throw Error(`Missing ${name}`);return node}
function click(node:Node,event:unknown={}){return(node.props.onClick as(event:unknown)=>unknown)(event)}
const article={path:'/project/article.md',zhPath:null,title:'Review article',folder:'/project'}
const space:SpaceSummary={id:'space-a',name:'Article project',root:'/project',openPath:article.path,availability:'ready',windowOpen:true,createdAt:'',lastOpenedAt:''}
const api={platform:'darwin',newWindow:vi.fn(),openSpaceWindow:vi.fn()}
function render<T>(component:()=>T){hooks.cursor=0;return component()}

beforeEach(()=>{hooks.cursor=0;hooks.slots=[];vi.clearAllMocks();api.platform='darwin';api.newWindow.mockResolvedValue(undefined);api.openSpaceWindow.mockResolvedValue(undefined);vi.stubGlobal('window',{api,localStorage:{getItem:()=>null,setItem:()=>{}}});vi.stubGlobal('document',{body:{}})})

afterEach(()=>vi.unstubAllGlobals())

describe('independent window entries',()=>{
  it('uses Command on Mac and Control elsewhere, leaving Mac control-click alone',()=>{
    expect(newWindowRequested({metaKey:true,ctrlKey:false},'darwin')).toBe(true)
    expect(newWindowRequested({metaKey:false,ctrlKey:true},'darwin')).toBe(false)
    expect(newWindowRequested({metaKey:false,ctrlKey:true},'win32')).toBe(true)
    expect(newWindowRequested({metaKey:true,ctrlKey:false},'win32')).toBe(false)
  })
  it('article clicks route to the chosen window and the management menu exposes the same action',()=>{
    const onOpen=vi.fn(),onOpenNewWindow=vi.fn(),onFileMenu=vi.fn()
    const props={root:'/project',entries:[article],folders:[],ui:'en' as const,currentPath:article.path,onSortChange:vi.fn(),onOpen,onOpenNewWindow,onFileMenu,onChange:vi.fn(),onError:vi.fn()}
    let tree=render(()=>LibraryPanel(props))
    const articleButton=all(tree).find(node=>node.props.className==='library-article-open')!
    click(articleButton,{metaKey:false,ctrlKey:false})
    const preventDefault=vi.fn();click(articleButton,{metaKey:true,ctrlKey:false,preventDefault})
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(article.path);expect(onOpenNewWindow).toHaveBeenCalledExactlyOnceWith(article.path);expect(preventDefault).toHaveBeenCalledOnce()
    click(button(tree,'Manage: Review article'),{currentTarget:{getBoundingClientRect:()=>({left:10,bottom:80}),focus:()=>{}}})
    tree=render(()=>LibraryPanel(props));click(button(tree,'Open in new window'))
    expect(onOpenNewWindow).toHaveBeenCalledTimes(2);expect(onFileMenu).not.toHaveBeenCalled()
  })
  it.each(['darwin','win32'])('quick switch Enter and modified Enter stay distinct on %s',platform=>{
    api.platform=platform
    const onChoose=vi.fn(),onClose=vi.fn();const tree=render(()=>QuickSwitch({articles:[article],spaces:[],ui:'en',onChoose,onClose}))
    const input=all(tree).find(node=>node.type==='input')!
    const key=input.props.onKeyDown as(event:unknown)=>void
    key({key:'Enter',metaKey:false,ctrlKey:false,preventDefault:vi.fn()})
    key({key:'Enter',metaKey:platform==='darwin',ctrlKey:platform!=='darwin',preventDefault:vi.fn()})
    expect(onChoose.mock.calls.map(call=>call[1])).toEqual([false,true]);expect(onClose).toHaveBeenCalledTimes(2)
    expect(label(tree)).toContain(platform==='darwin'?'⌘↵':'Ctrl+Enter')
  })
  it.each(['darwin','win32'])('keeps IME candidate confirmation inside the search field on %s',platform=>{
    api.platform=platform
    const onChoose=vi.fn(),onClose=vi.fn(),preventDefault=vi.fn()
    const tree=render(()=>QuickSwitch({articles:[article],spaces:[],ui:'zh',onChoose,onClose}))
    const input=all(tree).find(node=>node.type==='input')!
    const key=input.props.onKeyDown as(event:unknown)=>void
    const modifiers={metaKey:platform==='darwin',ctrlKey:platform!=='darwin'}
    key({key:'Enter',...modifiers,nativeEvent:{isComposing:true},keyCode:13,preventDefault})
    // Some IMEs finish composition before delivering the confirmation keydown.
    key({key:'Enter',...modifiers,nativeEvent:{isComposing:false},keyCode:229,preventDefault})
    key({key:'ArrowDown',...modifiers,nativeEvent:{isComposing:true},keyCode:40,preventDefault})
    expect(onChoose).not.toHaveBeenCalled();expect(onClose).not.toHaveBeenCalled();expect(preventDefault).not.toHaveBeenCalled()
    key({key:'Enter',...modifiers,nativeEvent:{isComposing:false},keyCode:13,preventDefault})
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({id:article.path}),true)
    expect(onClose).toHaveBeenCalledOnce();expect(preventDefault).toHaveBeenCalledOnce()
  })
  it('an active space can open another window without switching this one',()=>{
    const onSwitch=vi.fn(),onNewWindow=vi.fn();const tree=SpaceSwitchRow({space,ui:'en',current:true,onSwitch,onNewWindow})
    const action=button(tree,'Open Article project in new window');expect(action.props.disabled).toBe(false)
    click(action);expect(onNewWindow).toHaveBeenCalledOnce();expect(onSwitch).not.toHaveBeenCalled()
    expect(all(tree).filter(node=>node.type==='button')).toHaveLength(2)
    const unavailable=SpaceSwitchRow({space:{...space,availability:'missing'},ui:'zh',current:false,onSwitch,onNewWindow})
    expect(all(unavailable).filter(node=>node.type==='button').every(node=>node.props.disabled)).toBe(true)
  })
  it('space menu starts a new clean window independently of add-folder',async()=>{
    const onAdd=vi.fn(),props={ui:'en' as const,spaces:[space],activeSpaceId:space.id,onSwitch:vi.fn(),onAdd,onManage:vi.fn()}
    let tree=render(()=>SpaceSwitcher(props));click(button(tree,'Switch space: Article project'))
    tree=render(()=>SpaceSwitcher(props));await click(button(tree,'New window'))
    expect(api.newWindow).toHaveBeenCalledOnce();expect(onAdd).not.toHaveBeenCalled()
  })
  it('temporary-file action is explicit and retains context until folder conversion succeeds',async()=>{
    const onAddFolder=vi.fn().mockResolvedValue(undefined);const tree=render(()=>TemporaryFileNotice({path:article.path,ui:'en',onAddFolder}))
    expect(label(tree)).toContain('Temporary article');expect(tree.props.title).toBe(article.path)
    await click(button(tree,'Add containing folder as a space'))
    expect(onAddFolder).toHaveBeenCalledOnce()
  })
})
