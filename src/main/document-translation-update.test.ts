import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { createDocumentTranslator, translationMetadataPath } from './document-translation'
import { createTranslationAlignment } from '../shared/translation-alignment'
import { parseDocument } from '../shared/markdown'
import type { AIMessage } from '../shared/ai'
import type { TranslationState } from '../shared/translation'
import { createDocumentEditor } from './document-edit'
import { createAlignmentLocker } from './alignment-lock'
import { compareDocumentChanges } from '../shared/document-changes'
import { documentRevision } from './document-change-store'

let root: string
let translator: ReturnType<typeof createDocumentTranslator>
let progress: TranslationState[]
const connection = (request: (messages: AIMessage[], signal: AbortSignal) => Promise<string>) => ({ request, model: 'fixture', identity: 'fixture-identity' })
const reply = (messages: AIMessage[], transform = (text: string) => '译文' + text) => JSON.stringify({ translations: JSON.parse(messages[1].content).segments.map((segment: { id: string; text: string }) => ({ id: segment.id, text: transform(segment.text) })) })
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'md-duck-incremental-')))
  progress = []
  translator = createDocumentTranslator({ root, isAllowed: async path => path === root || path.startsWith(root + sep), onProgress: state => progress.push(state) })
})
afterEach(async () => { translator.dispose(); await fs.rm(root, { recursive: true, force: true }) })
async function paired(sourceText = '# Article\n\nFirst paragraph.\n\nSecond paragraph.', targetText = '# 标题\n\n第一段。\n\n第二段。') {
  const source = join(root, 'article.md'), target = join(root, 'article.zh.md')
  await fs.writeFile(source, sourceText); await fs.writeFile(target, targetText)
  const metadata = translationMetadataPath(source, 'alignment')
  await fs.mkdir(join(root, '.review', 'translations'), { recursive: true })
  await fs.writeFile(metadata, JSON.stringify({ version: 2, sourceFile: 'article.md', targetRelative: 'article.zh.md', ...createTranslationAlignment(sourceText, targetText) }))
  return { source, target, sourceText, targetText, metadata }
}

describe('translation previews and incremental synchronization', () => {
  it('distinguishes existing bilingual files without provenance from known changed translations', async () => {
    const fixture = await paired()
    expect(await translator.inspect(fixture.source)).toMatchObject({ hasSyncBaseline: true, canSync: false })
    await fs.unlink(fixture.metadata)
    expect(await translator.inspect(fixture.source)).toMatchObject({ hasTranslation: true, hasSyncBaseline: false, canSync: true })
    const locker = createAlignmentLocker({ root }), lock = await locker.preview(fixture.source, fixture.target)
    await locker.apply(lock.id)
    expect(await translator.inspect(fixture.source)).toMatchObject({ hasSyncBaseline: false, canSync: true })
  })
  it('retains translation provenance after original and translation microedits, then syncs only the pending source paragraph', async () => {
    const source = join(root, 'article.md')
    await fs.writeFile(source, '# Article\n\nFirst paragraph.\n\nSecond paragraph.')
    await translator.start(source, connection(async messages => reply(messages, text => ({ Article: '标题', 'First paragraph.': '第一段。', 'Second paragraph.': '第二段。' })[text] ?? text)))
    await vi.waitFor(() => expect(progress.at(-1)?.phase).toBe('complete'))
    const target = await translator.getTargetPath(source)
    const original = await fs.readFile(source, 'utf8'), translated = await fs.readFile(target, 'utf8')
    expect(JSON.parse(await fs.readFile(translationMetadataPath(source, 'alignment'), 'utf8')).translationBaseline.sourceHash).toBeTruthy()
    const editor = createDocumentEditor({ root, translationFor: path => translator.getTargetPath(path) })
    const sourceEdit = await editor.open(source, { side: 'source', blockKey: parseDocument(original, '').blocks[1].key })
    await editor.save(sourceEdit.id, 'Revised first paragraph.')
    expect(await translator.inspect(source)).toMatchObject({ canSync: true, changedBlocks: 1 })
    const targetEdit = await editor.open(source, { side: 'zh', blockKey: parseDocument(translated, '').blocks[2].key })
    await editor.save(targetEdit.id, '第二段，手动补充。')
    expect(await translator.inspect(source)).toMatchObject({ canSync: true, changedBlocks: 1 })
    const request = vi.fn(async (messages: AIMessage[]) => reply(messages, () => '更新后的第一段。'))
    const preview = await translator.preview(source, { mode: 'incremental' }, connection(request))
    expect(preview.changes).toHaveLength(1)
    expect(JSON.parse(request.mock.calls[0][0][1].content).segments.map((item: { text: string }) => item.text)).toEqual(['Revised first paragraph.'])
    await translator.applyPreview(source, preview.id)
    expect(await translator.inspect(source)).toMatchObject({ canSync: false, changedBlocks: 0 })
    expect(await fs.readFile(target, 'utf8')).toContain('第二段，手动补充。')
  })

  it('locking explicit IDs does not certify an externally edited original as translated', async () => {
    const fixture = await paired()
    await fs.writeFile(fixture.source, fixture.sourceText.replace('First paragraph.', 'Pending revision.'))
    const locker = createAlignmentLocker({ root }), lock = await locker.preview(fixture.source, fixture.target)
    await locker.apply(lock.id)
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: true, changedBlocks: 1 })
    expect((await translator.inspectAlignment(fixture.source)).state).toBe('valid')
    const request = vi.fn(async (messages: AIMessage[]) => reply(messages, () => '新译文。'))
    const preview = await translator.preview(fixture.source, { mode: 'incremental' }, connection(request))
    expect(preview.changes).toHaveLength(1)
    expect(JSON.parse(request.mock.calls[0][0][1].content).segments.map((item: { text: string }) => item.text)).toEqual(['Pending revision.'])
  })

  it('does not clear pending source edits when polishing Chinese', async () => {
    const fixture = await paired('<!-- block:a -->\nFirst.\n\n<!-- block:b -->\nSecond.', '<!-- block:a -->\n第一。\n\n<!-- block:b -->\n第二。')
    await fs.writeFile(fixture.source, fixture.sourceText.replace('First.', 'Revised first.'))
    const preview = await translator.preview(fixture.source, { mode: 'polish', targetKey: 'id:a' }, connection(async messages => reply(messages, () => '润色译文。')))
    await translator.applyPreview(fixture.source, preview.id)
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: true, changedBlocks: 1 })
    expect((await translator.inspectAlignment(fixture.source)).state).toBe('valid')
  })

  it('partial translation uses per-block provenance even when the source later returns to the old whole-file hash', async () => {
    const fixture = await paired('<!-- block:a -->\nFirst.\n\n<!-- block:b -->\nSecond.', '<!-- block:a -->\n第一。\n\n<!-- block:b -->\n第二。')
    await fs.writeFile(fixture.source, fixture.sourceText.replace('First.', 'Changed first.').replace('Second.', 'Changed second.'))
    const preview = await translator.preview(fixture.source, { mode: 'retranslate', sourceKey: 'id:a' }, connection(async messages => reply(messages, () => '新第一段。')))
    await translator.applyPreview(fixture.source, preview.id)
    await fs.writeFile(fixture.source, fixture.sourceText)
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: true, changedBlocks: 1 })
    const request = vi.fn(async (messages: AIMessage[]) => reply(messages))
    await translator.preview(fixture.source, { mode: 'incremental' }, connection(request))
    expect(JSON.parse(request.mock.calls[0][0][1].content).segments.map((item: { text: string }) => item.text)).toEqual(['First.'])
  })

  it('preserves deletion provenance when another paragraph is microedited', async () => {
    const fixture = await paired('<!-- block:a -->\nFirst.\n\n<!-- block:b -->\nRemoved.\n\n<!-- block:c -->\nLast.', '<!-- block:a -->\n第一。\n\n<!-- block:b -->\n删除段。\n\n<!-- block:c -->\n最后。')
    await fs.writeFile(fixture.source, '<!-- block:a -->\nFirst.\n\n<!-- block:c -->\nLast.')
    const editor = createDocumentEditor({ root, translationFor: path => translator.getTargetPath(path) })
    const opened = await editor.open(fixture.source, { side: 'source', blockKey: 'id:a' })
    await editor.save(opened.id, 'Revised first.')
    const preview = await translator.preview(fixture.source, { mode: 'incremental' }, connection(async messages => reply(messages, () => '更新第一。')))
    expect(preview.changes).toHaveLength(2)
    expect(preview.changes.some(change => change.targetKey === 'id:b' && change.after === '')).toBe(true)
    await translator.applyPreview(fixture.source, preview.id)
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: false })
    expect(await fs.readFile(fixture.target, 'utf8')).not.toContain('删除段。')
  })
  it('keeps the actual translated source version when a source paragraph is reverted', async () => {
    const fixture = await paired('<!-- block:a -->\nOriginal.', '<!-- block:a -->\n原始译文。')
    const revised = '<!-- block:a -->\nRevised.'
    await fs.writeFile(fixture.source, revised)
    const preview = await translator.preview(fixture.source, { mode: 'incremental' }, connection(async messages => reply(messages, () => '新版译文。')))
    await translator.applyPreview(fixture.source, preview.id)
    const current = { sourceText: revised, zhText: await fs.readFile(fixture.target, 'utf8') }
    const baseline = { sourceText: fixture.sourceText, zhText: fixture.targetText }
    const change = compareDocumentChanges(baseline, current).find(change => change.side === 'source')!
    const editor = createDocumentEditor({ root, translationFor: path => translator.getTargetPath(path) })
    await editor.revert(fixture.source, { documentId: 'fixture', revision: documentRevision(current), baselineAt: '2026-12-07T00:00:00.000Z', changed: true, baseline, current }, change.id)
    expect(await fs.readFile(fixture.source, 'utf8')).toBe(fixture.sourceText)
    expect(await fs.readFile(fixture.target, 'utf8')).toBe('<!-- block:a -->\n新版译文。')
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: true, changedBlocks: 1 })
  })
  it('requests only changed prose, keeps manual target edits, and writes nothing until apply', async () => {
    const fixture = await paired()
    const updated = fixture.sourceText.replace('First paragraph.', 'A revised first paragraph.')
    const manual = fixture.targetText.replace('第二段。', '第二段，用户已润色。')
    await fs.writeFile(fixture.source, updated); await fs.writeFile(fixture.target, manual)
    const request = vi.fn(async (messages: AIMessage[]) => reply(messages, () => '更新后的第一段。'))
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: true, changedBlocks: 1 })
    const preview = await translator.preview(fixture.source, { mode: 'incremental' }, connection(request))
    expect(preview.changes).toHaveLength(1)
    expect(request).toHaveBeenCalledOnce()
    expect(JSON.parse(request.mock.calls[0][0][1].content).segments.map((item: { text: string }) => item.text)).toEqual(['A revised first paragraph.'])
    expect(await fs.readFile(fixture.target, 'utf8')).toBe(manual)
    expect(progress.some(state => state.phase === 'running')).toBe(true)
    expect(progress.at(-1)?.phase).toBe('idle')
    expect(await translator.applyPreview(fixture.source, preview.id)).toMatchObject({ canSync: false, changedBlocks: 0 })
    expect(await fs.readFile(fixture.source, 'utf8')).toBe(updated)
    expect(await fs.readFile(fixture.target, 'utf8')).toBe('# 标题\n\n更新后的第一段。\n\n第二段，用户已润色。')
    expect((await translator.loadAlignment(fixture.source))?.version).toBe(2)
    await expect(translator.applyPreview(fixture.source, preview.id)).rejects.toThrow('ERR_TRANSLATION_PREVIEW_EXPIRED')
  })
  it('previews one target paragraph polish with its original context and retains block IDs', async () => {
    const fixture = await paired('<!-- block:title -->\n# Article\n\n<!-- block:p -->\nAn original paragraph.', '<!-- block:title -->\n# 标题\n\n<!-- block:p -->\n生硬译文。')
    const request = vi.fn(async (messages: AIMessage[]) => reply(messages, () => '流畅的译文。'))
    const preview = await translator.preview(fixture.source, { mode: 'polish', targetKey: 'id:p', instruction: '语言自然一些' }, connection(request))
    expect(preview.changes).toMatchObject([{ sourceKey: 'id:p', targetKey: 'id:p', before: '生硬译文。', after: '流畅的译文。' }])
    const sent = JSON.parse(request.mock.calls[0][0][1].content)
    expect(sent.original).toBe('An original paragraph.')
    expect(sent.instruction).toBe('语言自然一些')
    await translator.applyPreview(fixture.source, preview.id)
    expect(await fs.readFile(fixture.target, 'utf8')).toBe('<!-- block:title -->\n# 标题\n\n<!-- block:p -->\n流畅的译文。')
  })
  it.each(['source', 'target', 'metadata'] as const)('rejects apply if %s changes after preview and preserves external changes', async side => {
    const fixture = await paired()
    const key = parseDocument(fixture.sourceText, '').blocks[1].key
    const preview = await translator.preview(fixture.source, { mode: 'retranslate', sourceKey: key }, connection(async messages => reply(messages, () => '新译文')))
    await fs.appendFile(fixture[side], side === 'metadata' ? ' ' : '\n\nExternal change.')
    const before = await fs.readFile(fixture.target, 'utf8')
    await expect(translator.applyPreview(fixture.source, preview.id)).rejects.toThrow(/ERR_DOCUMENT_CONFLICT/)
    expect(await fs.readFile(fixture.target, 'utf8')).toBe(before)
  })
  it('cancels preview promptly even when provider ignores abort, without caching or writing a late answer', async () => {
    const fixture = await paired()
    let resolve!: (value: string) => void
    const pending = new Promise<string>(done => { resolve = done })
    const request = vi.fn(async () => pending)
    const result = translator.preview(fixture.source, { mode: 'retranslate', sourceKey: parseDocument(fixture.sourceText, '').blocks[1].key }, connection(request))
    const rejected = expect(result).rejects.toThrow('ERR_TRANSLATION_PAUSED')
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
    await translator.stop(fixture.source)
    await rejected
    resolve('{}')
    expect(await fs.readFile(fixture.target, 'utf8')).toBe(fixture.targetText)
    expect(progress.at(-1)?.phase).toBe('paused')
  })
  it('adds new source paragraphs before the next locked paragraph in their original order', async () => {
    const fixture = await paired('<!-- block:a -->\nFirst.\n\n<!-- block:d -->\nLast.', '<!-- block:a -->\n第一。\n\n<!-- block:d -->\n最后。')
    await fs.writeFile(fixture.source, '<!-- block:a -->\nFirst.\n\n<!-- block:b -->\nNew B.\n\n<!-- block:c -->\nNew C.\n\n<!-- block:d -->\nLast.')
    const preview = await translator.preview(fixture.source, { mode: 'incremental' }, connection(async messages => reply(messages, text => text === 'New B.' ? '新增乙。' : '新增丙。')))
    expect(preview.changes).toHaveLength(2)
    await translator.applyPreview(fixture.source, preview.id)
    const text = await fs.readFile(fixture.target, 'utf8')
    const blocks = parseDocument(text, '').blocks
    expect(blocks.map(block => block.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(blocks.map(block => block.text)).toEqual(['第一。', '新增乙。', '新增丙。', '最后。'])
  })
  it('syncs changed YAML fields even when target field order differs, preserving other metadata', async () => {
    const fixture = await paired('---\ntitle: Old\ndescription: Old description\nslug: unchanged\n---\n\nBody.', '---\ndescription: 旧说明\nslug: custom\ntitle: 旧标题\n---\n\n正文。')
    await fs.writeFile(fixture.source, fixture.sourceText.replace('title: Old', 'title: New').replace('Old description', 'New description'))
    const preview = await translator.preview(fixture.source, { mode: 'incremental' }, connection(async messages => reply(messages, text => text === 'New' ? '新标题' : '新说明')))
    await translator.applyPreview(fixture.source, preview.id)
    expect(await fs.readFile(fixture.target, 'utf8')).toBe('---\ndescription: "新说明"\nslug: custom\ntitle: "新标题"\n---\n\n正文。')
  })
  it('does not clear another pending source change when retranslating one paragraph', async () => {
    const fixture = await paired('<!-- block:a -->\nFirst.\n\n<!-- block:b -->\nSecond.', '<!-- block:a -->\n第一。\n\n<!-- block:b -->\n第二。')
    await fs.writeFile(fixture.source, fixture.sourceText.replace('First.', 'Changed first.').replace('Second.', 'Changed second.'))
    const preview = await translator.preview(fixture.source, { mode: 'retranslate', sourceKey: 'id:a' }, connection(async messages => reply(messages, () => '更新第一。')))
    await translator.applyPreview(fixture.source, preview.id)
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: true, changedBlocks: 1 })
    const request = vi.fn(async (messages: AIMessage[]) => reply(messages, () => '更新第二。'))
    const remaining = await translator.preview(fixture.source, { mode: 'incremental' }, connection(request))
    expect(remaining.changes).toHaveLength(1)
    expect(JSON.parse(request.mock.calls[0][0][1].content).segments[0].text).toBe('Changed second.')
  })
  it('previews and removes only the unchanged translation of a deleted source paragraph', async () => {
    const fixture = await paired('<!-- block:a -->\nFirst.\n\n<!-- block:b -->\nDeleted.\n\n<!-- block:c -->\nLast.', '<!-- block:a -->\n第一。\n\n<!-- block:b -->\n待删除。\n\n<!-- block:c -->\n最后。')
    await fs.writeFile(fixture.source, '<!-- block:a -->\nFirst.\n\n<!-- block:c -->\nLast.')
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: true, changedBlocks: 1 })
    const request = vi.fn(async () => '')
    const preview = await translator.preview(fixture.source, { mode: 'incremental' }, connection(request))
    expect(request).not.toHaveBeenCalled()
    expect(preview.changes).toMatchObject([{ sourceKey: 'id:b', targetKey: 'id:b', before: '待删除。', after: '' }])
    expect(await fs.readFile(fixture.target, 'utf8')).toBe(fixture.targetText)
    await translator.applyPreview(fixture.source, preview.id)
    expect(parseDocument(await fs.readFile(fixture.target, 'utf8'), '').blocks.map(block => block.id)).toEqual(['a', 'c'])
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: false })
  })
  it('keeps a removed paragraph pending if its translation was independently edited', async () => {
    const fixture = await paired('<!-- block:a -->\nFirst.\n\n<!-- block:b -->\nDeleted.', '<!-- block:a -->\n第一。\n\n<!-- block:b -->\n旧译文。')
    await fs.writeFile(fixture.source, '<!-- block:a -->\nFirst.')
    await fs.writeFile(fixture.target, fixture.targetText.replace('旧译文。', '用户补充的新内容。'))
    await expect(translator.preview(fixture.source, { mode: 'incremental' }, connection(async messages => reply(messages)))).rejects.toThrow('ERR_TRANSLATION_ALIGNMENT_REQUIRED')
    expect(await translator.inspect(fixture.source)).toMatchObject({ canSync: true })
    expect(await fs.readFile(fixture.target, 'utf8')).toContain('用户补充的新内容。')
    expect(progress.at(-1)?.phase).toBe('failed')
  })
  it('copies a changed code block literally without sending it for translation', async () => {
    const fixture = await paired('# Code\n\n```js\nold()\n```', '# 代码\n\n```js\nold()\n```')
    await fs.writeFile(fixture.source, fixture.sourceText.replace('old()', 'newer()'))
    const request = vi.fn(async () => '')
    const preview = await translator.preview(fixture.source, { mode: 'incremental' }, connection(request))
    expect(request).not.toHaveBeenCalled()
    expect(preview.changes).toHaveLength(1)
    await translator.applyPreview(fixture.source, preview.id)
    expect(await fs.readFile(fixture.target, 'utf8')).toBe('# 代码\n\n```js\nnewer()\n```')
  })
  it('returns an empty preview without calling the API when all source blocks are current', async () => {
    const fixture = await paired()
    const request = vi.fn(async () => '')
    const preview = await translator.preview(fixture.source, { mode: 'incremental' }, connection(request))
    expect(preview.changes).toEqual([])
    expect(request).not.toHaveBeenCalled()
  })
})

describe('section concurrency', () => {
  it('runs at most three section requests concurrently and passes title plus previous context', async () => {
    const source = join(root, 'concurrency.md')
    await fs.writeFile(source, '# Article\n\nOne.\n\n## Two\n\nTwo.\n\n## Three\n\nThree.\n\n## Four\n\nFour.')
    const pending: Array<() => void> = []
    let active = 0, maximum = 0
    const request = vi.fn((messages: AIMessage[]) => new Promise<string>(resolve => {
      active += 1; maximum = Math.max(maximum, active)
      pending.push(() => { active -= 1; resolve(reply(messages, text => '译文' + text)) })
    }))
    await translator.start(source, connection(request))
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3))
    expect(maximum).toBe(3)
    pending.shift()!()
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(4))
    const sent = JSON.parse(request.mock.calls[3][0][1].content)
    expect(sent.title).toBe('Article')
    expect(sent.previousContext).toContain('Three.')
    pending.splice(0).forEach(done => done())
    await vi.waitFor(() => expect(progress.at(-1)?.phase).toBe('complete'))
    expect(maximum).toBe(3)
  })
})
