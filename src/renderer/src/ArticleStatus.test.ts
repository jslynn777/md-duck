import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ArticleStatusChip, ArticleStatusDialog, ArticleStatusRow } from './ArticleStatus'

describe('article status disclosure', () => {
  it('exposes one compact named action for a keyboard-accessible details dialog', () => {
    const html = renderToStaticMarkup(createElement(ArticleStatusRow, { ui: 'en', children: createElement(ArticleStatusChip, {
      label: 'Review records need attention', detail: 'A backup can restore missing notes', tone: 'error', expanded: false, controls: 'recovery', onClick() {}
    }) }))
    expect(html).toContain('role="group" aria-label="Article status and actions"')
    expect(html).toContain('type="button"')
    expect(html).toContain('aria-haspopup="dialog" aria-expanded="false" aria-controls="recovery"')
    expect(html).toContain('aria-label="Review records need attention · A backup can restore missing notes"')
    expect(html).not.toContain('<aside')
  })

  it('discloses recovery content only on request and keeps its real action', () => {
    const props = { title: 'Restore review records', ui: 'en' as const, onClose() {}, id: 'recovery', children: createElement('button', { type: 'button', onClick() {} }, 'Restore backup') }
    expect(renderToStaticMarkup(createElement(ArticleStatusDialog, { ...props, open: false }))).toBe('')
    const html = renderToStaticMarkup(createElement(ArticleStatusDialog, { ...props, open: true }))
    expect(html).toMatch(/^<dialog[^>]*id="recovery"[^>]*aria-labelledby="[^"]+"/)
    expect(html).toContain('>Restore review records</h2>')
    expect(html).toContain('aria-label="Close"')
    expect(html).toContain('>Restore backup</button>')
  })

  it('prevents closing while a recovery write is running', () => {
    const html = renderToStaticMarkup(createElement(ArticleStatusDialog, { open: true, title: '恢复批注', ui: 'zh', busy: true, onClose() {}, children: '正在恢复…' }))
    expect(html).toContain('disabled="" aria-label="关闭"')
    expect(html).toContain('正在恢复…')
  })
})
