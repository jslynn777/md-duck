import { describe, expect, it } from 'vitest'
import { parseDocument } from './markdown'
import { alignTranslatedBlocks, blockContentFingerprint, createTranslationAlignment, inspectTranslationAlignment, isTranslationAlignment, translationContentHash } from './translation-alignment'

describe('versioned translation alignment', () => {
  const left = '# Heading\n\nParagraph.'
  const right = '# 标题\n\n段落。'
  const source = parseDocument(left, '').blocks
  const target = parseDocument(right, '').blocks
  const alignment = {
    sourceHash: translationContentHash(left), targetHash: translationContentHash(right),
    pairs: source.map((block, index) => ({ sourceKey: block.key, targetKey: target[index].key }))
  }
  it('pairs unmarked documents without mutating block identity', () => {
    const result = alignTranslatedBlocks(source, target, left, right, alignment)
    expect(result.independent).toBe(false)
    expect(result.rows).toHaveLength(2)
    expect(result.rows[0].source).toBe(source[0])
    expect(result.rows[0].source?.id).toBeNull()
  })
  it('rejects stale source, stale target and invalid keys as locked pairs even when block counts agree', () => {
    expect(alignTranslatedBlocks(source, target, left + 'x', right, alignment).rows.some(row => row.alignment === 'locked')).toBe(false)
    expect(alignTranslatedBlocks(source, target, left, right + 'x', alignment).rows.some(row => row.alignment === 'locked')).toBe(false)
    const invalid = { ...alignment, pairs: alignment.pairs.map((pair) => ({ ...pair, targetKey: 'missing' })) }
    expect(alignTranslatedBlocks(source, target, left, right, invalid).rows.some(row => row.alignment === 'locked')).toBe(false)
  })
  it('preserves explicit user-authored block-marker behavior without valid metadata', () => {
    const a = parseDocument('<!-- block:a -->\n\nEnglish', '').blocks
    const b = parseDocument('<!-- block:a -->\n\n中文', '').blocks
    expect(alignTranslatedBlocks(a, b, '', '', null)).toMatchObject({ independent: false, warning: null })
  })

  it('retains a verified old sidecar after nested rows and reference images become structural content', () => {
    const left = '# Heading\n\n- Outer item.\n  - Inner item.\n\n![Photo][photo]\n\n[photo]: assets/photo.png'
    const right = '# 标题\n\n- 外层条目。\n  - 内层条目。\n\n![照片][photo]\n\n[photo]: assets/photo.png'
    const source = parseDocument(left, '').blocks
    const target = parseDocument(right, '').blocks
    const inner = (blocks: typeof source) => blocks[1].items!.find((block) => block.kind === 'listItem')!
    const metadata = {
      sourceHash: translationContentHash(left), targetHash: translationContentHash(right),
      pairs: [
        { sourceKey: source[0].key, targetKey: target[0].key },
        { sourceKey: source[1].key, targetKey: target[1].key },
        { sourceKey: inner(source).key, targetKey: inner(target).key },
        { sourceKey: source[2].key.replace(':image', ':paragraph'), targetKey: target[2].key.replace(':image', ':paragraph') }
      ]
    }
    const result = alignTranslatedBlocks(source, target, left, right, metadata)
    expect(result.independent).toBe(false)
    expect(result.rows).toHaveLength(3)
    expect(result.rows[1].source?.text).toContain('Inner item.')
    expect(result.rows[1].zh?.text).toContain('内层条目。')
    expect(result.rows[2].source?.kind).toBe('image')
    expect(alignTranslatedBlocks(source, target, `${left}\nChanged.`, right, metadata).rows.some(row => row.alignment === 'locked')).toBe(false)
    const invalid = { ...metadata, pairs: metadata.pairs.map((pair, index) => index === 2 ? { ...pair, sourceKey: 'unknown-row' } : pair) }
    expect(alignTranslatedBlocks(source, target, left, right, invalid).rows.some(row => row.alignment === 'locked')).toBe(false)
  })

  it('reconstructs the old document-wide suffix when nested and top-level list source repeats', () => {
    const left = '- Outer\n  - Same\n\n- Same'
    const right = '- 外层\n  - 相同\n\n- 相同'
    const source = parseDocument(left, '').blocks
    const target = parseDocument(right, '').blocks
    const inner = (blocks: typeof source) => blocks[0].items!.find((block) => block.kind === 'listItem')!
    expect(inner(source).key).toBe(source[1].key)
    const metadata = {
      sourceHash: translationContentHash(left), targetHash: translationContentHash(right),
      pairs: [
        { sourceKey: source[0].key, targetKey: target[0].key },
        { sourceKey: inner(source).key, targetKey: inner(target).key },
        { sourceKey: `${source[1].key}#1`, targetKey: `${target[1].key}#1` }
      ]
    }
    expect(alignTranslatedBlocks(source, target, left, right, metadata)).toMatchObject({ independent: false, rows: [{}, {}] })
  })

  it('rejects old-looking pairs that put nested items under different owners', () => {
    const left = '- First\n  - Child\n\n- Second'
    const right = '- 第一\n\n- 第二\n  - 子项'
    const source = parseDocument(left, '').blocks
    const target = parseDocument(right, '').blocks
    const child = (blocks: typeof source, index: number) => blocks[index].items!.find((block) => block.kind === 'listItem')!
    const metadata = {
      sourceHash: translationContentHash(left), targetHash: translationContentHash(right),
      pairs: [
        { sourceKey: source[0].key, targetKey: target[0].key },
        { sourceKey: child(source, 0).key, targetKey: target[1].key },
        { sourceKey: source[1].key, targetKey: child(target, 1).key }
      ]
    }
    expect(alignTranslatedBlocks(source, target, left, right, metadata).rows.some(row => row.alignment === 'locked')).toBe(false)
  })
})

describe('v2 block fingerprint recovery', () => {
  const original = '# Heading\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.'
  const translated = '# 标题\n\n第一段。\n\n第二段。\n\n第三段。'
  const read = (source: string, target: string, record: ReturnType<typeof createTranslationAlignment>) =>
    alignTranslatedBlocks(parseDocument(source, '').blocks, parseDocument(target, '').blocks, source, target, record)

  it('writes v2 keys, fingerprints and stable indices without changing document bytes', () => {
    const record = createTranslationAlignment(original, translated)
    expect(record.version).toBe(2)
    expect(record.pairs).toHaveLength(4)
    expect(record.pairs[2]).toMatchObject({ sourceIndex: 2, targetIndex: 2,
      sourceFingerprint: expect.any(String), targetFingerprint: expect.any(String) })
    expect(isTranslationAlignment(record)).toBe(true)
    expect(read(original, translated, record).rows.every(row => row.alignment === 'locked')).toBe(true)
  })

  it('keeps all untouched pairs locked after edits to one source and one target paragraph', () => {
    const record = createTranslationAlignment(original, translated)
    const left = original.replace('First paragraph.', 'A carefully updated first paragraph.')
    const right = translated.replace('第二段。', '现在第二段增加了细节。')
    const result = read(left, right, record)
    expect(result.rows.map(row => row.alignment)).toEqual(['locked', 'structural', 'structural', 'locked'])
    expect(result.rows[3].source?.text).toBe('Third paragraph.')
    expect(result.rows[3].zh?.text).toBe('第三段。')
    expect(inspectTranslationAlignment(parseDocument(left, '').blocks, parseDocument(right, '').blocks, left, right, record))
      .toMatchObject({ state: 'valid', recoveredPairs: 2, totalPairs: 4, alignment: record })
  })

  it('keeps later paragraphs locked through inserted and removed blocks', () => {
    const record = createTranslationAlignment(original, translated)
    const inserted = original.replace('Second paragraph.', 'Inserted text.\n\nSecond paragraph.')
    const result = read(inserted, translated, record)
    expect(result.rows.filter(row => row.alignment === 'locked')).toHaveLength(4)
    expect(result.rows.find(row => row.source?.text === 'Inserted text.')?.alignment).toBe('unpaired')
    const removed = read(original.replace('First paragraph.\n\n', ''), translated, record)
    expect(removed.rows.filter(row => row.alignment === 'locked')).toHaveLength(3)
    expect(removed.rows.find(row => row.zh?.text === '第一段。')?.source).toBeUndefined()
  })

  it('recovers content fingerprints after marker insertion changes block keys', () => {
    const record = createTranslationAlignment(original, translated)
    const left = original.replace('First paragraph.', '<!-- block:new-first -->\n\nFirst paragraph.')
    const result = read(left, translated, record)
    expect(result.rows.filter(row => row.alignment === 'locked')).toHaveLength(4)
    expect(result.rows.find(row => row.source?.id === 'new-first')?.zh?.text).toBe('第一段。')
  })

  it('leaves repeated changed-version content ambiguous instead of guessing a locked identity', () => {
    const left = '# H\n\nSame.\n\nSame.\n\nUnique.'
    const right = '# 标题\n\n相同。\n\n相同。\n\n唯一。'
    const record = createTranslationAlignment(left, right)
    expect(read(left, right, record).rows.filter(row => row.alignment === 'locked')).toHaveLength(4)
    const changed = left.replace('Same.\n\nSame.', 'Same.\n\nSame.\n\nSame.')
    const result = read(changed, right, record)
    expect(result.rows.filter(row => row.alignment === 'locked').map(row => row.source?.text)).toEqual(['H', 'Unique.'])
    expect(result.rows.filter(row => row.source)).toHaveLength(5)
    expect(result.rows.filter(row => row.zh)).toHaveLength(4)
  })

  it('gives explicit marker pairs precedence over a previously valid sidecar', () => {
    const left = 'One.\n\nTwo.', right = '第一。\n\n第二。', record = createTranslationAlignment(left, right)
    const changedLeft = '<!-- block:a -->\n\nOne.\n\n<!-- block:b -->\n\nTwo.'
    const changedRight = '<!-- block:b -->\n\n第一。\n\n<!-- block:a -->\n\n第二。'
    const result = read(changedLeft, changedRight, record)
    expect(result.rows.map(row => [row.source?.id, row.zh?.id])).toEqual([['a', 'a'], ['b', 'b']])
    expect(result.rows.every(row => row.key.startsWith('p:'))).toBe(true)
  })

  it('validates malformed metadata safely and never claims a fingerprint lock for it', () => {
    const record = createTranslationAlignment(original, translated)
    const source = parseDocument(original, '').blocks, target = parseDocument(translated, '').blocks
    for (const malformed of [null, [], { ...record, pairs: null }, { ...record, version: 3 },
      { ...record, pairs: [{ sourceKey: 'x', targetKey: 'y' }] },
      { ...record, pairs: [{ ...record.pairs[0], sourceIndex: -1 }] }]) {
      expect(isTranslationAlignment(malformed)).toBe(false)
      expect(inspectTranslationAlignment(source, target, original, translated, malformed).recoveredPairs).toBe(0)
    }
  })

  it('treats all-changed v2 records as stale without losing soft reading alignment', () => {
    const record = createTranslationAlignment('Old prose.', '旧段落。')
    const left = 'New prose.', right = '新段落。'
    expect(read(left, right, record).rows[0].alignment).toBe('structural')
    expect(inspectTranslationAlignment(parseDocument(left, '').blocks, parseDocument(right, '').blocks, left, right, record).state).toBe('stale')
  })

  it('includes nested source content and normalizes CRLF in block fingerprints', () => {
    const block = parseDocument('- Parent\r\n  - Child', '').blocks[0]
    const normalized = parseDocument('- Parent\n  - Child', '').blocks[0]
    const changed = parseDocument('- Parent\n  - Different', '').blocks[0]
    expect(blockContentFingerprint(block)).toBe(blockContentFingerprint(normalized))
    expect(blockContentFingerprint(block)).not.toBe(blockContentFingerprint(changed))
  })
})


it('fingerprints marker examples as code content rather than stripping their values', () => {
  const a = parseDocument('```md\n<!-- block:example-a -->\n```', '').blocks[0]
  const b = parseDocument('```md\n<!-- block:example-b -->\n```', '').blocks[0]
  expect(blockContentFingerprint(a)).not.toBe(blockContentFingerprint(b))
})


it('preserves task-list fingerprints when a confirmed marker is inserted after its checkbox', () => {
  for (const prefix of ['- [ ] ', '- [x] ', '1. [ ] ']) {
    const before = parseDocument(`${prefix}Task`, '').blocks[0]
    const after = parseDocument(`${prefix}<!-- block:task -->Task`, '').blocks[0]
    expect(after.id).toBe('task')
    expect(blockContentFingerprint(after)).toBe(blockContentFingerprint(before))
  }
})
