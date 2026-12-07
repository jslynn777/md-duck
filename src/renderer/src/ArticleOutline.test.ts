vi.mock('./i18n', () => ({useT: () => (key: string) => key}))
import { describe, expect, it, vi } from 'vitest'
import { parseDocument } from '../../shared/markdown'
import { outlineEntries } from './ArticleOutline'
describe('language-aware article outline', () => {
  const source = parseDocument('<!-- block:a -->\n# First\n\n<!-- block:b -->\n## Second', '')
  const zh = parseDocument('<!-- block:a -->\n# 第一\n\n<!-- block:b -->\n## 第二', '')
  it('uses the reading language and preserves target keys', () => {
    expect(outlineEntries(source, zh, 'zh').map(h => h.text)).toEqual(['第一', '第二'])
    expect(outlineEntries(source, zh, 'source').map(h => h.text)).toEqual(['First', 'Second'])
    expect(outlineEntries(source, zh, 'zh')[1].key).toBe(zh.blocks[1].key)
  })
  it('shows both titles in bilingual mode and uses source when no translation exists', () => {
    expect(outlineEntries(source, zh, 'bilingual').map(h => h.translation)).toEqual(['第一', '第二'])
    expect(outlineEntries(source, null, 'zh')[0].text).toBe('First')
  })
})
