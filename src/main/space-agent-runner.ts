import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { isAbsolute, join, resolve } from 'node:path'
import type { AIMessage } from '../shared/ai'
import { codexTaskIsActive, validTaskNoteIds, type CodexTask, type CodexTaskInput, type CodexApprovalResponse } from '../shared/codex-task'
import { isSpaceAgentEngine, type SpaceAgentEngine, type SpaceAgentRunner, type SpaceAgentSnapshot } from '../shared/space-agent'
import { normalizeSpaceArticlePath, validSpaceId } from '../shared/spaces'
import { createCodexRunner, type CodexRunnerOptions } from './codex-runner'
import { createCliAgentRequest, cliErrorCode } from './cli-agent-runner'
import { createSettingsWriter } from './settings-store'
import { snapshotCodexFiles } from './codex-file-snapshot'
import { isPathInsideRoot } from './allowed-path'

export type AgentRevisionPreview = { id: string; summary: string; files: { relativePath: string; diff?: string }[] }
export type AgentRevisionService = {
  prepare(input: { relativePath: string; prompt: string; noteIds?: string[] }, signal?: AbortSignal): Promise<AgentRevisionPreview>
  prepareWith(input: { relativePath: string; prompt: string; noteIds?: string[] }, generate: (messages: AIMessage[], signal: AbortSignal) => Promise<string>, signal?: AbortSignal): Promise<AgentRevisionPreview>
  apply(id: string, signal?: AbortSignal): Promise<{ changedFiles: string[] }>
  discard(id: string): void
}
export type SpaceAgentRunnerOptions = CodexRunnerOptions & {
  engine: SpaceAgentEngine
  revisionService?: AgentRevisionService
  checkAPI?: () => Promise<void>
}
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const safeError = (error: unknown) => cliErrorCode(error)
const terminalPhases = new Set(['review', 'stopped', 'taken-over', 'failed', 'disconnected'])

/** Codex's RPC sandbox/approval adapter remains unchanged; the host presents all engines uniformly. */
export function createSpaceAgentRunner(options: SpaceAgentRunnerOptions): SpaceAgentRunner {
  if (!isSpaceAgentEngine(options.engine)) throw Error('ERR_AGENT_CONFIG')
  if (options.engine === 'codex') {
    const withEngine = (snapshot: ReturnType<ReturnType<typeof createCodexRunner>['status']>): SpaceAgentSnapshot => ({ ...snapshot, engine: 'codex' })
    const runner = createCodexRunner({ ...options, onChange: state => options.onChange?.(withEngine(state)) })
    return {
      initialize: async () => withEngine(await runner.initialize()), status: () => withEngine(runner.status()), check: async () => withEngine(await runner.check()),
      start: async input => withEngine(await runner.start(input)), resume: async input => withEngine(await runner.resume(input)), respond: async input => withEngine(await runner.respond(input)),
      stop: async () => withEngine(await runner.stop()), takeover: async () => withEngine(await runner.takeover()), dispose: runner.dispose, busy: runner.busy, isDisposed: runner.isDisposed
    }
  }
  return createRevisionAgentRunner(options)
}

function createRevisionAgentRunner(options: SpaceAgentRunnerOptions): SpaceAgentRunner {
  if (!validSpaceId(options.spaceId) || !isAbsolute(options.root) || !isAbsolute(options.storePath) || !options.revisionService) throw Error('ERR_AGENT_CONFIG')
  const service = options.revisionService, root = resolve(options.root), writer = createSettingsWriter(options.storePath)
  let state: SpaceAgentSnapshot = { engine: options.engine, spaceId: options.spaceId, root, availability: { state: 'unknown' }, task: null, approvals: [] }
  let initialized: Promise<SpaceAgentSnapshot> | undefined, storageBlocked = false, disposed = false, starting = false
  let execution: Promise<void> | undefined, abortController: AbortController | undefined, stopIntent: 'stopped' | 'taken-over' | undefined
  let pending: AgentRevisionPreview | undefined, baseline: Record<string, string> | undefined
  let interruptFlight: Promise<SpaceAgentSnapshot> | undefined
  const status = () => structuredClone(state)
  const now = () => new Date().toISOString()
  const active = () => starting || !!execution || codexTaskIsActive(state.task) || !!cli?.busy()
  const cli = options.engine === 'claude' || options.engine === 'gemini' ? createCliAgentRequest({ ...options, engine: options.engine, onText: chunk => {
    if (!state.task || abortController?.signal.aborted) return
    const message = state.task.messages.find(item => item.id === 'stream')
    if (message) message.text = (message.text + chunk).slice(-20_000)
    else state.task.messages.push({ id: 'stream', kind: 'assistant', text: chunk.slice(-20_000), at: now() })
    state.task.activity = 'working'; notify()
  } }) : undefined
  function notify() {
    if (state.task) state.task.updatedAt = now()
    try { options.onChange?.(status()) } catch { /* Closing a view must not change task execution. */ }
  }
  async function save() {
    if (storageBlocked) throw Error('ERR_AGENT_STORAGE')
    try { await writer.write({ version: 1, engine: options.engine, spaceId: options.spaceId, task: state.task }) } catch { storageBlocked = true; throw Error('ERR_AGENT_STORAGE') }
  }
  function discard() { if (pending) service.discard(pending.id); pending = undefined; state.approvals = [] }
  function initialize() {
    return initialized ??= (async () => {
      try {
        const text = await fs.readFile(options.storePath, 'utf8')
        if (text.length > 4_000_000) throw Error('ERR_AGENT_STORAGE')
        const saved = JSON.parse(text)
        if (!object(saved) || saved.version !== 1 || saved.engine !== options.engine || saved.spaceId !== options.spaceId || !(saved.task === null || validTask(saved.task))) throw Error('ERR_AGENT_STORAGE')
        state.task = saved.task
        if (state.task && (!terminalPhases.has(state.task.phase) || resolve(state.task.root) !== root)) {
          state.task.phase = 'disconnected'; state.task.activity = 'disconnected'; state.task.error = 'ERR_AGENT_DISCONNECTED'
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { storageBlocked = true; state.availability = { state: 'error', message: 'ERR_AGENT_STORAGE' } }
      }
      notify(); return status()
    })()
  }
  function validTask(value: unknown): value is CodexTask {
    return object(value) && validTaskNoteIds(value.noteIds) && typeof value.id === 'string' && value.id.length <= 200 && typeof value.root === 'string' && isAbsolute(value.root) &&
      typeof value.prompt === 'string' && value.prompt.length <= 20_000 && typeof value.phase === 'string' && (terminalPhases.has(value.phase) || ['starting', 'running', 'waiting-approval', 'waiting-input', 'stopping'].includes(value.phase)) &&
      typeof value.activity === 'string' && typeof value.startedAt === 'string' && typeof value.updatedAt === 'string' &&
      Array.isArray(value.messages) && value.messages.length <= 100 && value.messages.every((m: unknown) => object(m) && typeof m.id === 'string' && typeof m.text === 'string' && m.text.length <= 20_000 && typeof m.at === 'string' && ['assistant', 'command', 'file-change', 'status'].includes(m.kind)) &&
      Array.isArray(value.changedFiles) && value.changedFiles.length <= 200 && value.changedFiles.every((p: unknown) => typeof p === 'string' && p.length <= 4096)
  }
  async function check() {
    await initialize()
    if (disposed) throw Error('ERR_AGENT_CLOSED')
    if (storageBlocked || active()) return status()
    try {
      if (cli) {
        const executable = await cli.discover()
        state.availability = executable ? { state: 'ready', executable: executable.command, accountType: 'local-cli' } : { state: 'not-installed', message: 'ERR_AGENT_NOT_INSTALLED' }
      } else { await options.checkAPI?.(); state.availability = { state: 'ready', accountType: 'api' } }
    } catch (error) { state.availability = { state: 'error', message: safeError(error) } }
    notify(); return status()
  }
  async function snapshot() { return (options.snapshotFiles ?? (() => snapshotCodexFiles(root)))() }
  async function changes() {
    const after = await snapshot()
    const files = [...new Set([...Object.keys(baseline ?? {}), ...Object.keys(after)])].filter(path => baseline?.[path] !== after[path])
    if (files.length > 200) throw Error('ERR_AGENT_CHANGE_LIMIT')
    if (state.task) state.task.changedFiles = files.sort()
  }
  async function fail(error: unknown) {
    discard()
    if (state.task) {
      const uncertain = safeError(error) === 'ERR_AGENT_STOP_UNCONFIRMED' || !!cli?.busy()
      state.task.phase = uncertain ? 'disconnected' : stopIntent ?? 'failed'; state.task.activity = state.task.phase
      if (uncertain || !stopIntent) state.task.error = safeError(error)
      else delete state.task.error
    }
    notify(); await save().catch(() => undefined)
  }
  async function start(input: CodexTaskInput) {
    await initialize()
    if (disposed) throw Error('ERR_AGENT_CLOSED')
    if (active()) throw Error('ERR_AGENT_BUSY')
    if (storageBlocked) throw Error('ERR_AGENT_STORAGE')
    if (!object(input) || !validTaskNoteIds(input.noteIds) || typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 20_000 || typeof input.relativePath !== 'string') throw Error('ERR_AGENT_TASK_INPUT')
    const relativePath = normalizeSpaceArticlePath(input.relativePath)
    starting = true; stopIntent = undefined; abortController = new AbortController()
    const signal = abortController.signal
    try {
      const canonical = await fs.realpath(root)
      if (resolve(canonical) !== root || !(await fs.stat(root)).isDirectory() || !await isPathInsideRoot(join(root, relativePath), root)) throw Error('ERR_AGENT_ROOT')
      if (signal.aborted || disposed) throw Error('ERR_CANCELLED')
      discard(); baseline = undefined
      state.task = { id: randomUUID(), root, relativePath, noteIds: input.noteIds ? [...input.noteIds] : undefined, prompt: input.prompt.trim(), phase: 'starting', activity: 'starting', startedAt: now(), updatedAt: now(), messages: [], changedFiles: [] }
      notify(); await save()
      const taskInput = { prompt: input.prompt.trim(), relativePath, ...('noteIds' in input ? { noteIds: input.noteIds as string[] } : {}) }
      execution = (async () => {
        baseline = await snapshot()
        if (signal.aborted) throw Error('ERR_CANCELLED')
        if (!cli) await options.checkAPI?.()
        if (signal.aborted) throw Error('ERR_CANCELLED')
        state.task!.phase = 'running'; state.task!.activity = 'working'; notify()
        const preview = cli ? await service.prepareWith(taskInput, cli.request, signal) : await service.prepare(taskInput, signal)
        if (signal.aborted) { service.discard(preview.id); throw Error('ERR_CANCELLED') }
        pending = preview
        if (!preview.files.length) { discard(); state.task!.phase = 'review'; state.task!.activity = 'review'; state.task!.messages.push({ id: randomUUID(), kind: 'status', text: preview.summary || 'No changes were needed.', at: now() }) }
        else {
          state.approvals = [{ id: preview.id, kind: 'file-change', cwd: root, reason: preview.summary, files: preview.files.map(file => ({ path: file.relativePath, diff: file.diff })) }]
          state.task!.phase = 'waiting-approval'; state.task!.activity = 'waiting-approval'
        }
        notify(); await save()
      })().catch(fail).finally(() => { execution = undefined })
      return status()
    } finally { starting = false }
  }
  async function respond(response: CodexApprovalResponse) {
    // The preview is visible before its checkpoint finishes. Accept a prompt user
    // confirmation after that checkpoint settles, rather than rejecting the click.
    if (state.task?.phase === 'waiting-approval' && execution) await execution
    if (!pending || response.id !== pending.id || state.task?.phase !== 'waiting-approval' || execution || !['approve', 'decline'].includes(response.decision ?? '')) throw Error('ERR_AGENT_APPROVAL')
    if (response.decision === 'decline') { discard(); state.task.phase = 'stopped'; state.task.activity = 'stopped'; notify(); await save(); return status() }
    const preview = pending, signal = abortController!.signal
    state.task.phase = 'running'; state.task.activity = 'saving'; state.approvals = []; notify()
    execution = (async () => {
      const result = await service.apply(preview.id, signal)
      pending = undefined
      state.task!.changedFiles = result.changedFiles
      try { await changes() } catch { state.task!.error = 'ERR_CODEX_CHANGE_CHECK' }
      state.task!.phase = stopIntent ?? 'review'; state.task!.activity = state.task!.phase
      state.task!.messages.push({ id: randomUUID(), kind: 'file-change', text: result.changedFiles.join('\n'), at: now() })
      notify(); await save()
    })().catch(fail).finally(() => { execution = undefined })
    await execution
    return status()
  }
  async function interrupt(intent: 'stopped' | 'taken-over') {
    await initialize()
    if (interruptFlight) return interruptFlight
    stopIntent = intent; abortController?.abort()
    return interruptFlight = (async () => {
      if (!state.task) return status()
      state.task.phase = 'stopping'; state.task.activity = 'stopping'; notify()
      try {
        await cli?.terminate()
        if (execution) {
          let timer: NodeJS.Timeout | undefined
          try { await Promise.race([execution, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('ERR_AGENT_STOP_UNCONFIRMED')), options.stopTimeoutMs ?? 10_000) })]) }
          finally { if (timer) clearTimeout(timer) }
        }
        if (starting || cli?.busy()) throw Error('ERR_AGENT_STOP_UNCONFIRMED')
        discard(); state.task.phase = intent; state.task.activity = intent; delete state.task.error
      } catch { state.task.phase = 'disconnected'; state.task.activity = 'disconnected'; state.task.error = 'ERR_AGENT_STOP_UNCONFIRMED' }
      notify(); await save().catch(() => undefined); return status()
    })().finally(() => { interruptFlight = undefined })
  }
  async function dispose() {
    if (disposed) return
    if (active()) await interrupt('stopped')
    if (active()) throw Error('ERR_AGENT_STOP_UNCONFIRMED')
    await cli?.terminate(); discard(); await writer.flush(); disposed = true
  }
  return { initialize, status, check, start, resume: start, respond, stop: () => interrupt('stopped'), takeover: () => interrupt('taken-over'), dispose, busy: active, isDisposed: () => disposed }
}
