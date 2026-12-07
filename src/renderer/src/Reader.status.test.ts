import { describe, expect, it, vi } from 'vitest'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseDocument, alignBlocks } from '../../shared/markdown'
import { Reader } from './Reader'
import type { Doc } from './types'

vi.mock('@shared/words', async () => import('../../shared/words'))
vi.mock('@shared/quote-anchor', async () => import('../../shared/quote-anchor'))
vi.mock('./i18n', () => ({ useT: () => (key: string) => key, useUi: () => 'en' }))

const sourceText = '<!-- block:title -->\n# Source title\n\n<!-- block:body -->\nSource paragraph.'
const zhText = '<!-- block:title -->\n# 译文标题\n\n<!-- block:body -->\n译文段落。'
function document(source = sourceText, target: string | null = null): Doc {
  return { sourcePath: '/library/a.md', dir: '/library', zhPath: target ? '/library/a.zh.md' : null, sourceText: source, zhText: target,
    notes: [], words: [], notesMissing: false, missing: false, assetVersion: 0,
    source: parseDocument(source, 'Article'), zh: target ? parseDocument(target, 'Translation') : null }
}
function render(doc: Doc, props: Partial<ComponentProps<typeof Reader>> = {}) {
  return renderToStaticMarkup(createElement(Reader, { doc, mode: 'source', layout: 'parallel', showZh: false, aligned: null, pairing: null,
    notes: [], flash: new Set<string>(), speaking: null, knownWords: new Set<string>(), activeWord: null, restoring: false,
    onCheckPairing() {}, onImage() {}, onSpeak() {}, onSelect() {}, onAnnotate() {}, onTranslate() {}, onUpdateTranslation() {}, onEdit() {},
    onSelectionError() {}, onWord() {}, onRestore() {}, onRevealLegacy() {}, onCloseDocument() {}, onAssociated() {},
    ...props }))
}

describe('article header and compact status layout', () => {
  it('places status after the actual heading without duplicating the readable title', () => {
    const html = render(document(), { status: createElement('button', { type: 'button' }, 'Review changes') })
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html).toContain('data-key="id:title" data-lang="source"')
    const heading = html.indexOf('<h1'), status = html.indexOf('article-status-row'), body = html.indexOf('data-key="id:body"')
    expect(heading).toBeLessThan(status)
    expect(status).toBeLessThan(body)
    expect(html.indexOf('Review changes')).toBeGreaterThan(status)
  })

  it('keeps both titled columns and their original block identities', () => {
    const doc = document(sourceText, zhText), aligned = alignBlocks(doc.source.blocks, doc.zh!.blocks)
    const html = render(doc, { mode: 'bilingual', aligned })
    expect(html.match(/<h1\b/g)).toHaveLength(2)
    expect(html.match(/data-key="id:title" data-lang="source"/g)).toHaveLength(1)
    expect(html.match(/data-key="id:title" data-lang="zh"/g)).toHaveLength(1)
    expect(html.indexOf('article-status-row')).toBeGreaterThan(html.indexOf('data-key="id:title" data-lang="zh"'))
    expect(html.replace(/<[^>]*>/g, '')).toContain('Source paragraph.')
    expect(html).toContain('译文段落。')
  })

  it('keeps interleaved and reveal heading behavior consistent with the article', () => {
    const doc = document(sourceText, zhText), aligned = alignBlocks(doc.source.blocks, doc.zh!.blocks)
    expect(render(doc, { mode: 'bilingual', aligned, layout: 'interleaved' })).toContain('doc-title-pair prose layout-interleaved')
    const reveal = render(doc, { mode: 'bilingual', aligned, layout: 'reveal' })
    const title = reveal.slice(reveal.indexOf('<header'), reveal.indexOf('</header>'))
    expect(title).toContain('<details class="pair-translation">')
    expect(title).toContain('Reveal translation · Alt+T')
    expect(title).toContain('data-key="id:title" data-lang="zh"')
    expect(title).not.toContain(' open=')
  })

  it('offers recoverable file, note, and legacy notices as details actions instead of bars', () => {
    const html = render({ ...document(), missing: true, notesMissing: true, legacyUnassigned: 2 })
    expect(html).toContain('Source unavailable')
    expect(html).toContain('Review records need attention')
    expect(html).toContain('2 unlinked records')
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(3)
    expect(html).not.toContain('class="banner')
    expect(html).not.toContain('Choose a file')
  })

  it('does not reorder a heading found later in the article', () => {
    const html = render(document('Opening paragraph.\n\n# Later heading\n\nFinal paragraph.'))
    const content = html.replace(/<[^>]*>/g, '')
    expect(content).toContain('Opening paragraph.')
    expect(content.indexOf('Opening paragraph.')).toBeLessThan(content.indexOf('Later heading'))
    expect(html.match(/<h1\b/g)).toHaveLength(1)
  })
})
