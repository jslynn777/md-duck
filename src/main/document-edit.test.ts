import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDocumentEditor } from './document-edit'
import { documentRevision } from './document-change-store'
import { parseDocument } from '../shared/markdown'
import { compareDocumentChanges, type DocumentContent, type DocumentChangeState } from '../shared/document-changes'
import { translationMetadataPath } from './document-translation'
import { inspectTranslationAlignment } from '../shared/translation-alignment'

let root: string
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'mdduck-edit-'))) })
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }) })
async function setup(source = '<!-- block:a -->\nOne paragraph.\n\n<!-- block:b -->\nAnother paragraph.', target: string | null = '<!-- block:a -->\n第一段。\n\n<!-- block:b -->\n第二段。') {
  const path = join(root, 'article.md'), zhPath = join(root, 'article.zh.md')
  await fs.writeFile(path, source)
  if (target !== null) await fs.writeFile(zhPath, target)
  const editor = createDocumentEditor({ root, translationFor: async () => zhPath })
  return { editor, path, zhPath, source, target }
}
const state = (baseline: DocumentContent, current: DocumentContent): DocumentChangeState => ({ baseline, current, revision: documentRevision(current), documentId: 'fixture', changed: true, baselineAt: '2026-12-07T00:00:00.000Z' })
const block = (id: string, text: string) => `<!-- block:${id} -->\n${text}`

describe('safe paragraph editing and individual reverts', () => {
  it('edits only a selected source block, preserves its ID and updates v2 fingerprints', async () => {
    const { editor, path, zhPath, target } = await setup()
    const opened = await editor.open(path, { side: 'source', blockKey: 'id:a' })
    expect(opened.markdown).toBe('One paragraph.')
    const result = await editor.save(opened.id, 'A **more precise** paragraph.')
    expect(result).toMatchObject({ changedFiles: [path], side: 'source', blockKey: 'id:a' })
    const after = await fs.readFile(path, 'utf8')
    expect(after).toBe(block('a', 'A **more precise** paragraph.') + '\n\n' + block('b', 'Another paragraph.'))
    expect(await fs.readFile(zhPath, 'utf8')).toBe(target)
    const alignment = JSON.parse(await fs.readFile(translationMetadataPath(path, 'alignment'), 'utf8'))
    expect(alignment.version).toBe(2)
    expect(inspectTranslationAlignment(parseDocument(after, '').blocks, parseDocument(target!, '').blocks, after, target!, alignment).state).toBe('valid')
    await expect(editor.save(opened.id, 'Again.')).rejects.toThrow('ERR_DOCUMENT_EDIT_EXPIRED')
  })
  it('keeps CRLF and automatically retains an omitted list-item ID', async () => {
    const { editor, path } = await setup('- [ ] <!-- block:task -->Old task\r\n  - Nested\r\n', null)
    const opened = await editor.open(path, { side: 'source', blockKey: 'id:task' })
    await editor.save(opened.id, '- [ ] New task\n  - Nested')
    expect(await fs.readFile(path, 'utf8')).toBe('- [ ] <!-- block:task -->New task\r\n  - Nested\r\n')
  })
  it('does not require a translation to edit the original and rejects unexpected target creation', async () => {
    const { editor, path, zhPath, source } = await setup(undefined, null)
    const opened = await editor.open(path, { side: 'source', blockKey: 'id:a' })
    await fs.writeFile(zhPath, 'A new translation appeared.')
    await expect(editor.save(opened.id, 'Edited.')).rejects.toThrow('ERR_DOCUMENT_CONFLICT')
    expect(await fs.readFile(path, 'utf8')).toBe(source)
  })
  it('protects both sides against external edits and file identity replacements', async () => {
    const { editor, path, zhPath, source } = await setup()
    const opened = await editor.open(path, { side: 'zh', blockKey: 'id:a' })
    await fs.rename(path, join(root, 'old.md')); await fs.writeFile(path, source)
    await expect(editor.save(opened.id, '改写。')).rejects.toThrow('ERR_DOCUMENT_CONFLICT')
    expect(await fs.readFile(zhPath, 'utf8')).toContain('第一段。')
  })
  it('rejects changing IDs or creating extra paragraphs', async () => {
    const { editor, path, source } = await setup()
    const opened = await editor.open(path, { side: 'source', blockKey: 'id:a' })
    await expect(editor.save(opened.id, '<!-- block:foreign -->\nReplacement.')).rejects.toThrow('ERR_DOCUMENT_EDIT_MARKERS')
    await expect(editor.save(opened.id, 'First.\n\nExtra.')).rejects.toThrow('ERR_DOCUMENT_EDIT_STRUCTURE')
    expect(await fs.readFile(path, 'utf8')).toBe(source)
  })
  it('treats block-comment examples in fenced code as editable content', async () => {
    const { editor, path } = await setup('```html\n<!-- block:example -->\n```', null)
    const key = parseDocument(await fs.readFile(path, 'utf8'), '').blocks[0].key
    const opened = await editor.open(path, { side: 'source', blockKey: key })
    await editor.save(opened.id, '```html\n<!-- block:changed_example -->\n```')
    expect(await fs.readFile(path, 'utf8')).toContain('changed_example')
  })
  it('rolls the paragraph back if alignment publication fails', async () => {
    const { editor, path, source } = await setup()
    const opened = await editor.open(path, { side: 'source', blockKey: 'id:a' })
    const link = fs.link.bind(fs)
    vi.spyOn(fs, 'link').mockImplementation(async (from, to) => { if (String(to).endsWith('.alignment.json')) throw Error('NO_SPACE'); return link(from, to) })
    await expect(editor.save(opened.id, 'Revised.')).rejects.toThrow('NO_SPACE')
    expect(await fs.readFile(path, 'utf8')).toBe(source)
  })
  it('rejects files outside the space and symlinked edit targets', async () => {
    const { editor, path } = await setup()
    await fs.symlink(path, join(root, 'redirect.md'))
    await expect(editor.open(join(root, 'redirect.md'), { side: 'source', blockKey: 'id:a' })).rejects.toThrow('ERR_DOCUMENT_PATH')
    await expect(editor.open(join(root, '..', 'outside.md'), { side: 'source', blockKey: 'id:a' })).rejects.toThrow()
  })
  it('reverts one edited paragraph without reverting another edit or changing the baseline', async () => {
    const baseline = [block('a', 'Old A.'), block('b', 'Old B.')].join('\n\n')
    const current = [block('a', 'New A.'), block('b', 'New B.')].join('\n\n')
    const { editor, path } = await setup(current, null)
    const snapshot = state({ sourceText: baseline, zhText: null }, { sourceText: current, zhText: null })
    const change = compareDocumentChanges(snapshot.baseline, snapshot.current).find(item => item.afterKey === 'id:a')!
    await editor.revert(path, snapshot, change.id)
    expect(await fs.readFile(path, 'utf8')).toBe([block('a', 'Old A.'), block('b', 'New B.')].join('\n\n'))
    expect(snapshot.baseline.sourceText).toBe(baseline)
  })
  it('restores a deleted paragraph beside a surviving anchor, keeping an unrelated edit', async () => {
    const baseline = [block('a', 'A.'), block('b', 'B.'), block('c', 'C.')].join('\n\n')
    const current = [block('a', 'Edited A.'), block('c', 'C.')].join('\n\n')
    const { editor, path } = await setup(current, null)
    const snapshot = state({ sourceText: baseline, zhText: null }, { sourceText: current, zhText: null })
    const change = compareDocumentChanges(snapshot.baseline, snapshot.current).find(item => item.kind === 'deleted')!
    await editor.revert(path, snapshot, change.id)
    expect(await fs.readFile(path, 'utf8')).toBe([block('a', 'Edited A.'), block('b', 'B.'), block('c', 'C.')].join('\n\n'))
  })
  it('keeps newer frontmatter when reverting the only changed paragraph', async () => {
    const baseline = '---\ntitle: Before\n---\n\n' + block('a', 'Old paragraph.')
    const current = '---\ntitle: New title\n---\n\n' + block('a', 'New paragraph.')
    const { editor, path } = await setup(current, null)
    const snapshot = state({ sourceText: baseline, zhText: null }, { sourceText: current, zhText: null })
    await editor.revert(path, snapshot, compareDocumentChanges(snapshot.baseline, snapshot.current)[0].id)
    expect(await fs.readFile(path, 'utf8')).toBe('---\ntitle: New title\n---\n\n' + block('a', 'Old paragraph.'))
  })
  it('restores a moved paragraph without undoing an unrelated edit', async () => {
    const baseline = [block('a', 'A.'), block('b', 'B.'), block('c', 'C.')].join('\n\n')
    const current = [block('b', 'B.'), block('a', 'A.'), block('c', 'Edited C.')].join('\n\n')
    const { editor, path } = await setup(current, null)
    const snapshot = state({ sourceText: baseline, zhText: null }, { sourceText: current, zhText: null })
    const change = compareDocumentChanges(snapshot.baseline, snapshot.current).find(item => item.kind === 'moved')!
    await editor.revert(path, snapshot, change.id)
    expect(parseDocument(await fs.readFile(path, 'utf8'), '').blocks.map(item => [item.id, item.text])).toEqual([['a', 'A.'], ['b', 'B.'], ['c', 'Edited C.']])
  })
  it('removes an added paragraph while retaining the other pending edit', async () => {
    const baseline = [block('a', 'A.'), block('c', 'C.')].join('\n\n')
    const current = [block('a', 'Edited A.'), block('b', 'B.'), block('c', 'C.')].join('\n\n')
    const { editor, path } = await setup(current, null)
    const snapshot = state({ sourceText: baseline, zhText: null }, { sourceText: current, zhText: null })
    await editor.revert(path, snapshot, compareDocumentChanges(snapshot.baseline, snapshot.current).find(item => item.kind === 'added')!.id)
    expect(await fs.readFile(path, 'utf8')).toBe([block('a', 'Edited A.'), block('c', 'C.')].join('\n\n'))
  })
  it('safely restores a deleted translation file and can revert a newly added one', async () => {
    const { editor, path, zhPath, source } = await setup(undefined, null)
    const baseline = { sourceText: source, zhText: '原始译文。' }, current = { sourceText: source, zhText: null }
    const deleted = compareDocumentChanges(baseline, current)[0]
    await editor.revert(path, state(baseline, current), deleted.id)
    expect(await fs.readFile(zhPath, 'utf8')).toBe('原始译文。')
    const added = compareDocumentChanges(current, baseline)[0]
    await editor.revert(path, state(current, baseline), added.id)
    expect(await fs.stat(zhPath).catch(() => null)).toBeNull()
  })
  it('refuses a revert if either language changed since the comparison', async () => {
    const { editor, path, zhPath, source, target } = await setup()
    const baseline = { sourceText: source.replace('One', 'Old'), zhText: target }, current = { sourceText: source, zhText: target }
    const change = compareDocumentChanges(baseline, current)[0]
    await fs.appendFile(zhPath, '\n外部修改')
    await expect(editor.revert(path, state(baseline, current), change.id)).rejects.toThrow('ERR_DOCUMENT_CHANGED')
    expect(await fs.readFile(path, 'utf8')).toBe(source)
  })
})
