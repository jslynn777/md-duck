import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, writeFile, rm, symlink, realpath, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createSpaceAgentRunner, type AgentRevisionService } from './space-agent-runner'
import { createApiRevisionService } from './api-revision'
import type { SpaceAgentRunner } from '../shared/space-agent'
const roots: string[] = [], runners: SpaceAgentRunner[] = []
afterEach(async () => { for (const runner of runners.splice(0)) await runner.dispose().catch(() => undefined); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })
async function setup(serviceOverrides: Partial<AgentRevisionService> = {}, options: Record<string, any> = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mdduck-space-agent-'))); roots.push(root)
  await writeFile(join(root, 'article.md'), '# Article\n\nBefore.')
  const preview = { id: 'preview-1', summary: 'Clarify the article.', files: [{ relativePath: 'article.md', diff: '- Before.\n+ After.' }] }
  const service: AgentRevisionService = { prepare: vi.fn(async () => preview), prepareWith: vi.fn(async () => preview), apply: vi.fn(async () => { await writeFile(join(root, 'article.md'), '# Article\n\nAfter.'); return { changedFiles: ['article.md'] } }), discard: vi.fn(), ...serviceOverrides }
  const runner = createSpaceAgentRunner({ engine: 'api', root, spaceId: 'sp_0123456789abcdef0123456789abcdef', storePath: join(root, '.tasks.json'), revisionService: service, ...options })
  runners.push(runner)
  return { root, runner, service, preview }
}
describe('unified revision task lifecycle', () => {
  it('generates a reviewable approval before any write, then reports actual changed files', async () => {
    const { runner, service } = await setup()
    const first = await runner.start({ prompt: 'Clarify', relativePath: 'article.md' })
    expect(first.engine).toBe('api')
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('waiting-approval'))
    expect(service.apply).not.toHaveBeenCalled(); expect(runner.busy()).toBe(true)
    expect(runner.status().approvals[0].files?.[0]).toEqual({ path: 'article.md', diff: '- Before.\n+ After.' })
    const result = await runner.respond({ id: 'preview-1', decision: 'approve' })
    expect(result.task?.phase).toBe('review'); expect(result.task?.changedFiles).toEqual(['article.md']); expect(runner.busy()).toBe(false)
  })
  it('declining or taking over discards the staged changes without writing', async () => {
    const { runner, service } = await setup()
    await runner.start({ prompt: 'Clarify', relativePath: 'article.md' })
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('waiting-approval'))
    expect((await runner.respond({ id: 'preview-1', decision: 'decline' })).task?.phase).toBe('stopped')
    expect(service.apply).not.toHaveBeenCalled(); expect(service.discard).toHaveBeenCalledWith('preview-1')
    await runner.start({ prompt: 'Again', relativePath: 'article.md' })
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('waiting-approval'))
    expect((await runner.takeover()).task?.phase).toBe('taken-over'); expect(service.apply).not.toHaveBeenCalled()
  })
  it('rejects stale approvals and concurrent starts', async () => {
    const { runner } = await setup()
    await runner.start({ prompt: 'Clarify', relativePath: 'article.md' })
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('waiting-approval'))
    await expect(runner.start({ prompt: 'Concurrent', relativePath: 'article.md' })).rejects.toThrow('ERR_AGENT_BUSY')
    await expect(runner.respond({ id: 'stale', decision: 'approve' })).rejects.toThrow('ERR_AGENT_APPROVAL')
  })
  it('preserves safe failure codes when an approved revision conflicts with a concurrent edit', async () => {
    const { runner } = await setup({ apply: async () => { throw Error('ERR_REVISION_CONFLICT') } })
    await runner.start({ prompt: 'Clarify', relativePath: 'article.md' })
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('waiting-approval'))
    const result = await runner.respond({ id: 'preview-1', decision: 'approve' })
    expect(result.task?.phase).toBe('failed'); expect(result.task?.error).toBe('ERR_REVISION_CONFLICT'); expect(result.approvals).toEqual([])
  })
  it('cancels a slow generation and never publishes its late preview', async () => {
    let resolve!: (preview: any) => void
    const generation = new Promise<any>(r => { resolve = r })
    const { runner, service, preview } = await setup({ prepare: async () => generation })
    await runner.start({ prompt: 'Clarify', relativePath: 'article.md' })
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('running'))
    const stopping = runner.stop(); resolve(preview)
    expect((await stopping).task?.phase).toBe('stopped'); expect(runner.status().approvals).toEqual([]); expect(service.apply).not.toHaveBeenCalled()
  })
  it('does not claim a task stopped when generation has not settled', async () => {
    let resolve!: (preview: any) => void
    const generation = new Promise<any>(r => { resolve = r })
    const { runner, preview } = await setup({ prepare: async () => generation }, { stopTimeoutMs: 10 })
    await runner.start({ prompt: 'Clarify', relativePath: 'article.md' })
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('running'))
    const stopped = await runner.stop()
    expect(stopped.task?.phase).toBe('disconnected'); expect(stopped.task?.error).toBe('ERR_AGENT_STOP_UNCONFIRMED'); expect(runner.busy()).toBe(true)
    resolve(preview); await vi.waitFor(() => expect(runner.busy()).toBe(false))
  })
  it('rejects paths outside the space and symlink escapes', async () => {
    const { runner, root } = await setup()
    await expect(runner.start({ prompt: 'Clarify', relativePath: '../outside.md' })).rejects.toThrow()
    const outside = await mkdtemp(join(tmpdir(), 'mdduck-outside-')); roots.push(outside)
    await writeFile(join(outside, 'secret.md'), 'Private'); await symlink(join(outside, 'secret.md'), join(root, 'linked.md'))
    await expect(runner.start({ prompt: 'Clarify', relativePath: 'linked.md' })).rejects.toThrow('ERR_AGENT_ROOT')
  })
  it('retains completed task history but never restores an unapproved draft as writable', async () => {
    const { root, runner, service } = await setup()
    await runner.start({ prompt: 'Clarify', relativePath: 'article.md' })
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('waiting-approval'))
    // Simulate reopening a task record after an interrupted application.
    const reopened = createSpaceAgentRunner({ engine: 'api', root, spaceId: 'sp_0123456789abcdef0123456789abcdef', storePath: join(root, '.tasks.json'), revisionService: service })
    runners.push(reopened)
    const state = await reopened.initialize()
    expect(state.task?.phase).toBe('disconnected'); expect(state.approvals).toEqual([])
  })
  it('uses CLI generation through the same revision pipeline', async () => {
    const { runner, service } = await setup({}, { engine: 'claude', discoverExecutable: async () => '/bin/claude' })
    expect((await runner.check()).availability.state).toBe('ready')
    await runner.start({ prompt: 'Clarify', relativePath: 'article.md' })
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('waiting-approval'))
    expect(service.prepareWith).toHaveBeenCalled(); expect(service.prepare).not.toHaveBeenCalled()
  })
  it('runs the actual revision service through generation, approval, transaction and snapshot reporting', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'mdduck-agent-integration-'))); roots.push(root)
    const original = '<!-- block:title -->\n# Article\n\n<!-- block:p -->\nBefore.\n'
    await writeFile(join(root, 'article.md'), original)
    const revisionService = createApiRevisionService({ root, request: async messages => {
      const request = JSON.parse(messages[1].content)
      const block = request.documents[0].blocks.find((item: any) => item.blockId === 'p')
      return JSON.stringify({ summary: 'Clarify.', edits: [{ side: 'source', blockKey: block.blockKey, after: 'A more precise paragraph.' }] })
    } })
    const runner = createSpaceAgentRunner({ engine: 'api', root, spaceId: 'sp_0123456789abcdef0123456789abcdef', storePath: join(root, '.tasks.json'), revisionService })
    runners.push(runner)
    await runner.start({ prompt: 'Clarify.', relativePath: 'article.md' })
    await vi.waitFor(() => expect(runner.status().task?.phase).toBe('waiting-approval'))
    expect(await readFile(join(root, 'article.md'), 'utf8')).toBe(original)
    const id = runner.status().approvals[0].id
    expect((await runner.respond({ id, decision: 'approve' })).task?.changedFiles).toEqual(['article.md'])
    expect(await readFile(join(root, 'article.md'), 'utf8')).toBe(original.replace('Before.', 'A more precise paragraph.'))
    expect(runner.status().task?.phase).toBe('review')
  })
  it('reports a missing CLI or unavailable API connection without running a task', async () => {
    const missing = await setup({}, { engine: 'gemini', discoverExecutable: async () => null })
    expect((await missing.runner.check()).availability.state).toBe('not-installed')
    const noKey = await setup({}, { checkAPI: async () => { throw Error('NO_KEY') } })
    expect((await noKey.runner.check()).availability.message).toBe('NO_KEY')
  })
})
