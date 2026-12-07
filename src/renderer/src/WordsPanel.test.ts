import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { WordsPanel } from './WordsPanel'
import type { LearnedWord } from '../../shared/types'
vi.mock('./i18n', () => ({ useT: () => (key: string) => key, useUi: () => 'en' }))

describe('saved vocabulary review', () => {
  it('displays IPA, original sentence, explanation details and source navigation together', () => {
    const item: LearnedWord = { id: 'bank', key: 'bank', word: 'bank', sentence: 'We rested on the bank.', meaning: '河岸', blockId: 'intro', blockKey: 'id:intro', createdAt: '2026-12-07', pronunciations: [{ accent: 'uk', ipa: '/bæŋk/' }], explanation: { lemma: 'bank', partOfSpeech: '名词', meaning: '河岸', usage: 'on the bank 在岸边', example: { en: 'The bank is grassy.', zh: '岸边长着草。' }, memoryHint: '联想助记：河边。' } }
    const html = renderToStaticMarkup(createElement(WordsPanel, { words: [item], onListen: vi.fn(), onDelete: vi.fn(), onClose: vi.fn(), onJump: vi.fn() }))
    for (const text of ['/bæŋk/', 'UK', item.sentence, 'on the bank 在岸边', 'The bank is grassy.', '岸边长着草。', 'Go to source', 'Explanation', 'Listen to bank']) expect(html).toContain(text)
    expect(html).toContain('<details')
  })
  it('keeps legacy words usable without optional explanation or IPA fields', () => {
    const html = renderToStaticMarkup(createElement(WordsPanel, { words: [{ id: 'old', key: 'bank', word: 'bank', sentence: 'Old sentence.', meaning: '旧词义', blockId: null, createdAt: 'old' }], onListen: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() }))
    expect(html).toContain('Old sentence.')
    expect(html).toContain('旧词义')
    expect(html).not.toContain('<details')
  })
})
