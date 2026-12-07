import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createGlobalPreferences } from './global-preferences'
import { globalPreferencePatch, preferencePatch, spacePreferencePatch } from '../shared/preferences'
import type { Preferences } from '../shared/types'
const roots: string[] = []
const seed: Preferences = { fontSize: 19, mode: 'zh', bilingualLayout: 'reveal', sidebar: false, sidebarTab: 'outline', librarySort: 'name-desc', voice: 'bf_emma', speed: 1.2, model: 'custom', ui: 'zh' }
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))) })
async function fixture() { const root = await mkdtemp(join(tmpdir(), 'mdduck-global-')); roots.push(root); return join(root, 'application-preferences.json') }
describe('global reading preferences', () => {
  it('migrates active legacy choices once without importing space reading state', async () => {
    const path = await fixture(), store = createGlobalPreferences(path)
    expect(await store.load(seed)).toMatchObject({ ui: 'zh', fontSize: 19, voice: 'bf_emma', speed: 1.2, theme: 'system' })
    expect(JSON.parse(await readFile(path, 'utf8')).preferences).not.toHaveProperty('mode')
    expect(await store.load({ ...seed, ui: 'en', fontSize: 25 })).toMatchObject({ ui: 'zh', fontSize: 19 })
    const reopened = createGlobalPreferences(path)
    expect(await reopened.load({ ...seed, ui: 'en' })).toMatchObject({ ui: 'zh' })
  })
  it('serializes independent patches across windows without dropping another setting', async () => {
    const path = await fixture(), store = createGlobalPreferences(path)
    await store.load(seed)
    await Promise.all([store.update({ theme: 'sepia', mode: 'source' }), store.update({ fontSize: 22 }), store.update({ speed: .8 })])
    await store.flush()
    expect(JSON.parse(await readFile(path, 'utf8')).preferences).toMatchObject({ theme: 'sepia', fontSize: 22, speed: .8 })
    expect(spacePreferencePatch(seed)).toMatchObject({ mode: 'zh', bilingualLayout: 'reveal', librarySort: 'name-desc' })
    expect(spacePreferencePatch(seed)).not.toHaveProperty('voice')
  })
  it('preserves malformed stored data and rejects invalid IPC preferences', async () => {
    const path = await fixture(); await writeFile(path, '{broken')
    await expect(createGlobalPreferences(path).load(seed)).rejects.toThrow('ERR_SPACE_SETTINGS')
    expect(await readFile(path, 'utf8')).toBe('{broken')
    expect(() => preferencePatch({ speed: Infinity })).toThrow()
    expect(() => preferencePatch({ theme: 'injected' })).toThrow()
    expect(() => preferencePatch({ fontSize: -1 })).toThrow()
    expect(globalPreferencePatch({ ui: 'en', mode: 'zh' })).toEqual({ ui: 'en' })
  })
})
