import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createAlignmentLocker } from './alignment-lock'
import { parseDocument } from '../shared/markdown'
import { alignTranslatedBlocks } from '../shared/translation-alignment'

let root: string
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'md-duck-lock-alignment-'))) })
afterEach(async () => { vi.restoreAllMocks(); await fs.rm(root, { recursive: true, force: true }) })
async function setup(source = '# Heading\n\nFirst paragraph.\n\nSecond paragraph.', target = '# 标题\n\n第一段。\n\n第二段。') {
  const sourcePath = join(root, 'article.md'), targetPath = join(root, 'article.zh.md')
  await fs.writeFile(sourcePath, source); await fs.writeFile(targetPath, target)
  return { locker: createAlignmentLocker({ root }), sourcePath, targetPath, source, target }
}
function metadata(sourcePath: string, suffix: string) {
  return join(root, '.review', 'translations', `${createHash('sha256').update(basename(sourcePath)).digest('hex').slice(0, 24)}.${suffix}.json`)
}

describe('explicitly locking structural bilingual alignment', () => {
  it('previews without writes and locks the current paragraph pairs after approval', async () => {
    const { locker, sourcePath, targetPath, source, target } = await setup()
    const preview = await locker.preview(sourcePath, targetPath)
    expect(preview.pairsToLock).toBe(3)
    expect(preview.alreadyLocked).toBe(0)
    expect(preview.changes).toHaveLength(6)
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(target)
    expect(await fs.stat(join(root, '.review')).catch(() => null)).toBeNull()
    const result = await locker.apply(preview.id)
    expect(result.changedFiles).toEqual([sourcePath, targetPath])
    const sourceAfter = await fs.readFile(sourcePath, 'utf8'), targetAfter = await fs.readFile(targetPath, 'utf8')
    expect(sourceAfter.replace(/<!-- block:[^>]+-->\n/g, '')).toBe(source)
    expect(targetAfter.replace(/<!-- block:[^>]+-->\n/g, '')).toBe(target)
    const left = parseDocument(sourceAfter, '').blocks, right = parseDocument(targetAfter, '').blocks
    expect(left.map(block => block.id)).toEqual(right.map(block => block.id))
    const saved = JSON.parse(await fs.readFile(metadata(sourcePath, 'alignment'), 'utf8'))
    expect(saved.version).toBe(2)
    expect(saved.sourceFile).toBe('article.md')
    expect(saved.targetRelative).toBe('article.zh.md')
    expect(saved.pairs.every((pair: { sourceFingerprint: string; targetFingerprint: string }) => pair.sourceFingerprint && pair.targetFingerprint)).toBe(true)
    expect(alignTranslatedBlocks(left, right, sourceAfter, targetAfter, saved).rows.every(row => row.alignment === 'locked')).toBe(true)
    await expect(locker.apply(preview.id)).rejects.toThrow('ERR_ALIGNMENT_EXPIRED')
  })

  it('keeps existing strong IDs and fills only the remaining pairs', async () => {
    const source = '<!-- block:headline -->\n# Heading\n\nUnmarked paragraph.'
    const target = '<!-- block:headline -->\n# 标题\n\n未标记的段落。'
    const { locker, sourcePath, targetPath } = await setup(source, target)
    const preview = await locker.preview(sourcePath, targetPath)
    expect(preview.alreadyLocked).toBe(1)
    expect(preview.pairsToLock).toBe(1)
    await locker.apply(preview.id)
    expect(parseDocument(await fs.readFile(sourcePath, 'utf8'), '').blocks[0].id).toBe('headline')
    expect(parseDocument(await fs.readFile(targetPath, 'utf8'), '').blocks[0].id).toBe('headline')
  })

  it('preserves frontmatter, CRLF, image URLs, code and nested list layout', async () => {
    const source = '---\r\ntitle: Original\r\ncustom: keep\r\n---\r\n\r\n# Heading\r\n\r\n- [ ] One task\r\n  - Nested child\r\n- Another item\r\n\r\n![A view](assets/view.png)\r\n\r\n```ts\r\nconst n = 1\r\n```\r\n'
    const target = '---\r\ntitle: 译文\r\ncustom: keep\r\n---\r\n\r\n# 标题\r\n\r\n- [ ] 一个任务\r\n  - 嵌套子项\r\n- 另一项\r\n\r\n![景色](assets/view.png)\r\n\r\n```ts\r\nconst n = 1\r\n```\r\n'
    const { locker, sourcePath, targetPath } = await setup(source, target)
    const preview = await locker.preview(sourcePath, targetPath)
    expect(preview.pairsToLock).toBeGreaterThanOrEqual(4)
    await locker.apply(preview.id)
    const after = await fs.readFile(sourcePath, 'utf8')
    expect(after.replace(/<!-- block:[^>]+-->(?:\r\n)?/g, '')).toBe(source)
    const oldBlocks = parseDocument(source, '').blocks, newBlocks = parseDocument(after, '').blocks
    expect(newBlocks.map(block => ({ text: block.text, kind: block.kind, marker: block.marker, checked: block.checked }))).toEqual(oldBlocks.map(block => ({ text: block.text, kind: block.kind, marker: block.marker, checked: block.checked })))
  })

  it('never overwrites files edited after preview', async () => {
    const { locker, sourcePath, targetPath, source, target } = await setup()
    const preview = await locker.preview(sourcePath, targetPath)
    await fs.appendFile(targetPath, '\n外部修改。')
    await expect(locker.apply(preview.id)).rejects.toThrow('ERR_DOCUMENT_CONFLICT')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(target + '\n外部修改。')
  })

  it('reuses an existing one-sided ID rather than renaming it', async () => {
    const { locker, sourcePath, targetPath, source } = await setup('<!-- block:existing -->\n# Heading', '# 标题')
    const preview = await locker.preview(sourcePath, targetPath)
    expect(preview.changes).toEqual([{ side: 'zh', blockKey: expect.any(String), blockId: 'existing' }])
    await locker.apply(preview.id)
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source)
    expect(parseDocument(await fs.readFile(targetPath, 'utf8'), '').blocks[0].id).toBe('existing')
  })

  it('retains IDs inside nested lists and block quotes while locking their owners', async () => {
    const source = '- Parent\n  - <!-- block:child -->Child\n\n> <!-- block:quote -->\n> Quoted paragraph.\n'
    const target = '- 父项\n  - <!-- block:child -->子项\n\n> <!-- block:quote -->\n> 引用段落。\n'
    const { locker, sourcePath, targetPath } = await setup(source, target)
    const preview = await locker.preview(sourcePath, targetPath)
    await locker.apply(preview.id)
    const ids = (text: string) => {
      const result: string[] = []
      const walk = (items: ReturnType<typeof parseDocument>['blocks']) => items.forEach(block => { if (block.id) result.push(block.id); if (block.items) walk(block.items) })
      walk(parseDocument(text, '').blocks)
      return result
    }
    expect(ids(await fs.readFile(sourcePath, 'utf8'))).toEqual(expect.arrayContaining(['child', 'quote']))
    expect(ids(await fs.readFile(targetPath, 'utf8'))).toEqual(expect.arrayContaining(['child', 'quote']))
  })

  it('does not replace conflicting explicit IDs', async () => {
    const { locker, sourcePath, targetPath, source, target } = await setup('<!-- block:left -->\n# Heading', '<!-- block:right -->\n# 标题')
    const preview = await locker.preview(sourcePath, targetPath)
    expect(preview.pairsToLock).toBe(0)
    await expect(locker.apply(preview.id)).rejects.toThrow('ERR_ALIGNMENT_NO_PAIRS')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(target)
  })

  it('rejects a changed translation association after preview', async () => {
    const { locker, sourcePath, targetPath, source } = await setup()
    const preview = await locker.preview(sourcePath, targetPath)
    await fs.mkdir(join(root, '.review', 'translations'), { recursive: true })
    await fs.writeFile(metadata(sourcePath, 'association'), JSON.stringify({ version: 2, sourceFile: 'article.md', targetRelative: 'new.zh.md' }))
    await expect(locker.apply(preview.id)).rejects.toThrow('ERR_DOCUMENT_CONFLICT')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source)
  })

  it('does not invent a pairing when the two documents cannot align', async () => {
    const { locker, sourcePath, targetPath } = await setup('', '')
    const preview = await locker.preview(sourcePath, targetPath)
    expect(preview.pairsToLock).toBe(0)
    await expect(locker.apply(preview.id)).rejects.toThrow('ERR_ALIGNMENT_NO_PAIRS')
  })

  it('rolls back markers when the second document cannot be published', async () => {
    const { locker, sourcePath, targetPath, source, target } = await setup()
    const preview = await locker.preview(sourcePath, targetPath)
    const rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => { if (String(to) === targetPath) throw Error('DISK_FAILURE'); await rename(from, to) })
    await expect(locker.apply(preview.id)).rejects.toThrow('DISK_FAILURE')
    expect(await fs.readFile(sourcePath, 'utf8')).toBe(source)
    expect(await fs.readFile(targetPath, 'utf8')).toBe(target)
  })
})
