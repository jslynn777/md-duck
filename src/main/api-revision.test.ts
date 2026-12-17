import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { AIMessage } from '../shared/ai'
import type { Note } from '../shared/types'
import { createApiRevisionService, revisionUnits, type RevisionGenerator } from './api-revision'

let root: string
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'md-duck-revision-'))) })
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }) })

const sourceText = '<!-- block:title -->\n# A morning\n\n<!-- block:distance -->\nThe bakery is not far away.\n\nAn unchanged paragraph.\n'
const targetText = '<!-- block:title -->\n# 一个早晨\n\n<!-- block:distance -->\n面包店就在附近。\n\n没有改动的段落。\n'
async function files(source = sourceText, target: string | null = targetText) {
  const sourcePath = join(root, 'article.md'), targetPath = join(root, 'article.zh.md')
  await fs.writeFile(sourcePath, source)
  if (target !== null) await fs.writeFile(targetPath, target)
  return { sourcePath, targetPath }
}
function input(messages: AIMessage[]) {
  return JSON.parse(messages[1].content) as { instruction: string; documents: { side: string; relativePath: string; blocks: { blockKey: string; blockId: string | null; markdown: string }[] }[]; notes: Note[] }
}
function response(messages: AIMessage[], both = true) {
  return JSON.stringify({ summary: 'Use the supplied ten-minute distance.', edits: input(messages).documents.filter(document => both || document.side === 'source').map(document => {
    const block = document.blocks.find(block => block.blockId === 'distance')!
    return { side: document.side, blockKey: block.blockKey, after: document.side === 'source' ? 'The bakery is a ten-minute walk away.' : '走到面包店需要十分钟。', reason: 'Make the supplied distance explicit.' }
  }) })
}
const request: RevisionGenerator = async messages => response(messages)
const task = { relativePath: 'article.md', prompt: 'The walk takes ten minutes. Make both versions more precise.' }
const pendingPath = (source: string) => join(root, '.review', 'revisions', `${createHash('sha256').update(basename(source)).digest('hex')}.pending.json`)

describe('API paragraph revision preparation', () => {
  it('prepares both languages without writes, preserves IDs, notes and unrelated paragraphs on approval', async () => {
    const { sourcePath, targetPath } = await files()
    const note: Note = { id: 'note-distance', blockId: 'distance', blockKey: 'id:distance', quote: 'not far away', quoteLang: 'source', comment: 'Give the distance.', status: 'open', createdAt: '2026-12-07T00:00:00Z' }
    const generator = vi.fn<RevisionGenerator>(async messages => {
      expect(input(messages).notes).toEqual([expect.objectContaining({ id: note.id, blockId: 'distance', quote: note.quote })])
      return response(messages)
    })
    const service = createApiRevisionService({ root, request: generator, notesFor: async () => [note, { ...note, id: 'resolved', status: 'resolved' }] })
    const preview = await service.prepare(task)
    expect(preview.files.map(file => file.relativePath)).toEqual(['article.md', 'article.zh.md'])
    expect(preview.changes[0].noteIds).toEqual(['note-distance'])
    expect(preview.files[0].diff).toContain('- The bakery is not far away.')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(sourceText)
    expect(await fs.stat(join(root, '.review')).catch(() => null)).toBeNull()
    // Renderer changes to the returned object cannot change the write authority.
    preview.changes[0].after = 'This must not be written.'
    const result = await service.apply(preview.id)
    expect(result.changedFiles).toEqual(['article.md', 'article.zh.md'])
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(sourceText.replace('not far away', 'a ten-minute walk away'))
    expect(await fs.readFile(targetPath, 'utf8')).toBe(targetText.replace('面包店就在附近。', '走到面包店需要十分钟。'))
    expect(await fs.stat(pendingPath(sourcePath)).catch(() => null)).toBeNull()
    expect(await fs.stat(join(root, '.review', 'review-transaction.lock')).catch(() => null)).toBeNull()
    await expect(service.apply(preview.id)).rejects.toThrow('ERR_REVISION_EXPIRED')
  })

  it('edits the selected duplicate unmarked block using its unique key, preserving frontmatter and CRLF', async () => {
    const source = '---\r\ntitle: Same words.\r\n---\r\n\r\n# Heading\r\n\r\nSame words.\r\n\r\nSame words.\r\n'
    const { sourcePath } = await files(source, null)
    const service = createApiRevisionService({ root, request: async messages => {
      const blocks = input(messages).documents[0].blocks
      expect(blocks[1].blockKey).not.toBe(blocks[2].blockKey)
      return JSON.stringify({ summary: 'Clarify the second paragraph.', edits: [{ side: 'source', blockKey: blocks[2].blockKey, after: 'The second paragraph is clearer.' }] })
    } })
    const preview = await service.prepare(task)
    await service.apply(preview.id)
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source.slice(0, source.lastIndexOf('Same words.')) + 'The second paragraph is clearer.\r\n')
  })

  it('supports source-only articles and injected custom translation associations', async () => {
    await files(sourceText, null)
    const other = join(root, 'approved-chinese.md')
    await fs.writeFile(other, targetText)
    const service = createApiRevisionService({ root, request, translationFor: async () => other })
    const preview = await service.prepare(task)
    expect(preview.files[1].relativePath).toBe('approved-chinese.md')
    await service.apply(preview.id)
    expect(await fs.readFile(other, 'utf8')).toContain('十分钟')
    const sourceOnly = createApiRevisionService({ root, request: async () => JSON.stringify({ summary: 'No change needed.', edits: [] }), translationFor: async () => null })
    const unchanged = await sourceOnly.prepare(task)
    expect(await sourceOnly.apply(unchanged.id)).toEqual({ changedFiles: [], changes: [] })
  })

  it('allows a translation-only patch without changing the original file identity', async () => {
    const { sourcePath, targetPath } = await files()
    const before = await fs.stat(sourcePath, { bigint: true })
    const service = createApiRevisionService({ root, request: async messages => {
      const block = input(messages).documents[1].blocks[1]
      return JSON.stringify({ summary: 'Polish Chinese.', edits: [{ side: 'zh', blockKey: block.blockKey, after: '面包店离这里很近。' }] })
    } })
    const preview = await service.prepare(task)
    expect((await service.apply(preview.id)).changedFiles).toEqual(['article.zh.md'])
    expect((await fs.stat(sourcePath, { bigint: true })).ino).toBe(before.ino)
    expect(await fs.readFile(targetPath, 'utf8')).toContain('面包店离这里很近。')
  })

  it('uses the same structured protocol for a CLI generator', async () => {
    await files()
    const service = createApiRevisionService({ root })
    const generator = vi.fn(request)
    const preview = await service.prepareWith(task, generator)
    expect(generator).toHaveBeenCalledOnce()
    expect(preview.changes).toHaveLength(2)
    service.discard(preview.id)
    await expect(service.apply(preview.id)).rejects.toThrow('ERR_REVISION_EXPIRED')
  })

  it.each(['json', 'unknown-block', 'duplicate', 'empty', 'unknown-note', 'invented-marker'] as const)('rejects invalid model output: %s', async kind => {
    const { sourcePath } = await files()
    const service = createApiRevisionService({ root, request: async messages => {
      const edit = { side: 'source', blockKey: input(messages).documents[0].blocks[1].blockKey, after: 'A precise paragraph.' }
      if (kind === 'json') return 'This is not a JSON result'
      if (kind === 'unknown-block') edit.blockKey = 'id:unrelated'
      if (kind === 'empty') edit.after = ''
      if (kind === 'invented-marker') edit.after += '\n<!-- block:new-id -->'
      return JSON.stringify({ summary: 'Change.', edits: kind === 'duplicate' ? [edit, edit] : [{ ...edit, ...(kind === 'unknown-note' ? { noteIds: ['not-supplied'] } : {}) }] })
    } })
    await expect(service.prepare(task)).rejects.toThrow(kind === 'invented-marker' ? 'ERR_REVISION_MARKERS' : 'ERR_REVISION_RESPONSE')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(sourceText)
  })

  it('keeps inline and nested block markers intact', () => {
    const text = '# Heading\n\n<!-- block:p --> A paragraph.\n\n- <!-- block:item --> A list item.\n  - A nested item.\n'
    const units = revisionUnits(text)
    expect(units.map(unit => unit.blockId)).toEqual([null, 'p', 'item'])
    for (const unit of units) expect(text.slice(unit.start, unit.end)).toBe(unit.markdown)
  })
})

describe('API revision file and transaction safety', () => {
  it.each(['../outside.md', '/tmp/outside.md', 'C:\\outside.md', '.review/private.md'])('rejects unsafe target %s before any model request', async relativePath => {
    await files()
    const generate = vi.fn(request)
    const service = createApiRevisionService({ root, request: generate })
    await expect(service.prepare({ ...task, relativePath })).rejects.toThrow('ERR_REVISION_PATH')
    expect(generate).not.toHaveBeenCalled()
  })

  it('rejects symlink article and metadata directories without following their targets', async () => {
    const { sourcePath } = await files()
    const outside = await fs.mkdtemp(join(tmpdir(), 'md-duck-revision-outside-'))
    try {
      await fs.writeFile(join(outside, 'private.md'), 'Private data')
      await fs.symlink(join(outside, 'private.md'), join(root, 'linked.md'))
      const service = createApiRevisionService({ root, request })
      await expect(service.prepare({ ...task, relativePath: 'linked.md' })).rejects.toThrow('ERR_REVISION_PATH')
      const preview = await service.prepare(task)
      await fs.symlink(outside, join(root, '.review'), 'dir')
      await expect(service.apply(preview.id)).rejects.toThrow('REVIEW_PATH_UNSAFE')
      expect(await fs.readdir(outside)).toEqual(['private.md'])
      expect(await fs.readFile(sourcePath, 'utf8')).toBe(sourceText)
    } finally { await fs.rm(outside, { recursive: true, force: true }) }
  })

  it.each(['source', 'translation', 'replacement'] as const)('rejects a stale %s without writing either side', async side => {
    const { sourcePath, targetPath } = await files()
    const service = createApiRevisionService({ root, request })
    const preview = await service.prepare(task)
    if (side === 'replacement') {
      await fs.writeFile(join(root, 'replacement.tmp'), sourceText)
      await fs.rename(join(root, 'replacement.tmp'), sourcePath)
    } else await fs.appendFile(side === 'source' ? sourcePath : targetPath, '\nExternal edit.')
    await expect(service.apply(preview.id)).rejects.toThrow('ERR_REVISION_CONFLICT')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(sourceText + (side === 'source' ? '\nExternal edit.' : ''))
    expect(await fs.readFile(targetPath, 'utf8')).toBe(targetText + (side === 'translation' ? '\nExternal edit.' : ''))
  })

  it('cancels before the request and after a slow request without writing', async () => {
    const { sourcePath } = await files()
    const controller = new AbortController()
    const generate = vi.fn<RevisionGenerator>(async messages => { controller.abort(); return response(messages) })
    const service = createApiRevisionService({ root, request: generate })
    await expect(service.prepare(task, AbortSignal.abort())).rejects.toThrow('ERR_CANCELLED')
    expect(generate).not.toHaveBeenCalled()
    await expect(service.prepare(task, controller.signal)).rejects.toThrow('ERR_CANCELLED')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(sourceText)
  })

  it('cancels between the two atomic saves and restores the first side', async () => {
    const { sourcePath, targetPath } = await files()
    const service = createApiRevisionService({ root, request })
    const preview = await service.prepare(task)
    const controller = new AbortController()
    const rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      await rename(from, to)
      if (String(to) === sourcePath) controller.abort()
    })
    await expect(service.apply(preview.id, controller.signal)).rejects.toThrow('ERR_CANCELLED')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(sourceText)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(targetText)
    expect(await fs.stat(pendingPath(sourcePath)).catch(() => null)).toBeNull()
  })

  it('rolls back the first file when the second rename fails, preserving review data and permissions', async () => {
    const { sourcePath, targetPath } = await files()
    await fs.chmod(sourcePath, 0o640)
    // Windows exposes the read-only attribute, not POSIX owner/group bits.
    const originalMode = (await fs.stat(sourcePath)).mode & 0o777
    if (process.platform !== 'win32') expect(originalMode).toBe(0o640)
    await fs.mkdir(join(root, '.review'))
    await fs.writeFile(join(root, '.review', 'notes.json'), '{"private":"untouched"}')
    const service = createApiRevisionService({ root, request })
    const preview = await service.prepare(task)
    const rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(to) === targetPath) throw new Error('DISK_FAILURE')
      await rename(from, to)
    })
    await expect(service.apply(preview.id)).rejects.toThrow('DISK_FAILURE')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(sourceText)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(targetText)
    expect((await fs.stat(sourcePath)).mode & 0o777).toBe(originalMode)
    expect(await fs.readFile(join(root, '.review', 'notes.json'), 'utf8')).toBe('{"private":"untouched"}')
  })

  it('keeps a recovery journal when an external writer changes the first saved file and never overwrites it', async () => {
    const { sourcePath, targetPath } = await files()
    const service = createApiRevisionService({ root, request })
    const preview = await service.prepare(task)
    const rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(to) === targetPath) {
        await fs.writeFile(sourcePath, 'External author content')
        throw new Error('DISK_FAILURE')
      }
      await rename(from, to)
    })
    await expect(service.apply(preview.id)).rejects.toThrow('ERR_REVISION_RECOVERY_REQUIRED')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe('External author content')
    expect(await fs.readFile(targetPath, 'utf8')).toBe(targetText)
    expect(JSON.parse(await fs.readFile(pendingPath(sourcePath), 'utf8')).writes[0].before).toBe(sourceText)
  })

  it('recovers an interrupted pair before preparing another revision', async () => {
    const { sourcePath, targetPath } = await files()
    const sourceAfter = sourceText.replace('not far away', 'a ten-minute walk away')
    const targetAfter = targetText.replace('面包店就在附近。', '走到面包店需要十分钟。')
    const writes = await Promise.all([[sourcePath, sourceText, sourceAfter], [targetPath, targetText, targetAfter]].map(async ([path, before, after]) => {
      const stat = await fs.stat(path, { bigint: true })
      return { path, relativePath: basename(path), before, after, identity: `${stat.dev}:${stat.ino}`, mode: 0o644 }
    }))
    await fs.mkdir(join(root, '.review', 'revisions'), { recursive: true })
    await fs.writeFile(pendingPath(sourcePath), JSON.stringify({ version: 1, source: sourcePath, writes }))
    await fs.writeFile(sourcePath, sourceAfter)
    const service = createApiRevisionService({ root, request })
    const preview = await service.prepare(task)
    expect(preview.changes[0].before).toBe('The bakery is not far away.')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(sourceText)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(targetText)
    expect(await fs.stat(pendingPath(sourcePath)).catch(() => null)).toBeNull()
  })
})
