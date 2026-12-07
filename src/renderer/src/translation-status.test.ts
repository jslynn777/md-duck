import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TranslationInfo } from '../../shared/translation'
import { ArticleStatusChip } from './ArticleStatus'
import { translationStatus } from './translation-status'

const info: TranslationInfo = { sourcePath: '/a.md', targetPath: '/a.zh.md', hasTranslation: true, canTranslate: false, canSync: false, hasSyncBaseline: true, task: null }
const input = { info, hasTranslation: true, hasKey: true, requested: false, error: '', showCompletion: false, dismissed: false, ui: 'zh' as const }

describe('article translation status', () => {
  it('keeps healthy translations and unconfigured single-language reading quiet', () => {
    expect(translationStatus(input).visible).toBe(false)
    expect(translationStatus({ ...input, hasTranslation: false, hasKey: false, info: { ...info, hasTranslation: false, canTranslate: true } }).visible).toBe(false)
    expect(translationStatus({ ...input, info: null }).visible).toBe(false)
  })

  it.each(['zh', 'en'] as const)('distinguishes an unrecorded baseline from actual source changes in %s', ui => {
    const state = translationStatus({ ...input, ui, info: { ...info, canSync: true, hasSyncBaseline: false, changedBlocks: 12 } })
    expect(state).toMatchObject({ visible: true, tone: 'quiet', unknownBaseline: true, needsSync: true, busy: false })
    expect(state.message).toContain(ui === 'zh' ? '首次同步会生成全文预览' : 'first synchronization creates a full preview')
    expect(state.message).not.toMatch(/新增|改动|source changes|updated/i)
    expect(state.label).toBe(ui === 'zh' ? '同步设置' : 'Sync setup')
    const html = renderToStaticMarkup(createElement(ArticleStatusChip, { label: state.label, detail: state.message, tone: state.tone, onClick() {} }))
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain(state.message)
    expect(html).not.toContain('12')
  })

  it('shows pending translations only when a baseline proves there are changes', () => {
    const state = translationStatus({ ...input, info: { ...info, canSync: true, changedBlocks: 2 } })
    expect(state).toMatchObject({ visible: true, tone: 'attention', label: '译文待同步 2', unknownBaseline: false })
    expect(state.message).toContain('2 处新增或改动')
  })

  it('allows an explicitly requested empty or unsupported article to explain its limitation', () => {
    for (const reason of ['empty', 'chinese', 'unsupported', 'target-exists'] as const) {
      const state = translationStatus({ ...input, requested: true, hasTranslation: false, info: { ...info, hasTranslation: false, reason } })
      expect(state.visible).toBe(true)
      expect(state.busy).toBe(false)
      expect(state.message).not.toContain('还没有中文译文')
    }
    expect(translationStatus({ ...input, requested: true, info: null })).toMatchObject({ visible: true, busy: true, label: '检查译文中' })
  })

  it('reports running progress and preserves the paused-resume entry', () => {
    const task = { sourcePath: '/a.md', targetPath: '/a.zh.md', phase: 'running' as const, completed: 2, total: 9 }
    expect(translationStatus({ ...input, info: { ...info, task } })).toMatchObject({ visible: true, tone: 'progress', busy: true, label: '翻译中 2/9' })
    const paused = translationStatus({ ...input, info: { ...info, task: { ...task, phase: 'paused' } } })
    expect(paused).toMatchObject({ visible: true, busy: false, label: '翻译已暂停' })
    expect(paused.message).toContain('已完成 2 / 9 段')
  })

  it('keeps errors visible and stops advertising a dismissed completion', () => {
    expect(translationStatus({ ...input, error: '服务连接失败' })).toMatchObject({ visible: true, tone: 'error', message: '服务连接失败' })
    const task = { sourcePath: '/a.md', targetPath: '/a.zh.md', phase: 'complete' as const, completed: 9, total: 9 }
    expect(translationStatus({ ...input, showCompletion: true, info: { ...info, task } })).toMatchObject({ visible: true, label: '译文已就绪' })
    expect(translationStatus({ ...input, showCompletion: true, dismissed: true, info: { ...info, task } }).visible).toBe(false)
  })
})
