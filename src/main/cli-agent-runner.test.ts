import { describe, expect, it, vi, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm, readFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { buildAgentCliArguments, cliErrorCode, createAgentStreamDecoder, createCliAgentRequest, discoverAgentExecutable } from './cli-agent-runner'
const roots: string[] = []
async function dir() { const path = await realpath(await mkdtemp(join(tmpdir(), 'mdduck-agent-test-'))); roots.push(path); return path }
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })
function fakeChild() {
  const child = new EventEmitter() as ChildProcessWithoutNullStreams
  Object.assign(child, { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), exitCode: null, signalCode: null, pid: 54321 })
  const close = (code = 0) => { Object.assign(child, { exitCode: code }); child.emit('exit', code, null); child.emit('close', code, null) }
  return { child, close }
}
describe('CLI protocol decoders', () => {
  it('combines Claude partial JSON chunks and uses the authoritative final result without duplication', () => {
    const onText = vi.fn(), decoder = createAgentStreamDecoder('claude', onText)
    const stream = JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { text: '{"edits":' } } }) + '\n' + JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '{"edits":[]}' }] } }) + '\n' + JSON.stringify({ type: 'result', subtype: 'success', result: '{"edits":[]}' })
    decoder.push(stream.slice(0, 24)); decoder.push(stream.slice(24))
    expect(decoder.finish()).toBe('{"edits":[]}')
    expect(onText).toHaveBeenCalledExactlyOnceWith('{"edits":')
  })
  it('collects Gemini assistant chunks and ignores user echoes', () => {
    const decoder = createAgentStreamDecoder('gemini')
    decoder.push('{"type":"init","session_id":"sample"}\n{"type":"message","role":"user","content":"secret request"}\n')
    decoder.push('{"type":"message","role":"assistant","content":"{\\"edits\\":"}\n{"type":"message","role":"assistant","content":"[]}"}\n{"type":"result","status":"success"}\n')
    expect(decoder.finish()).toBe('{"edits":[]}')
  })
  it.each(['claude', 'gemini'] as const)('rejects incomplete or tool-using %s output', engine => {
    const incomplete = createAgentStreamDecoder(engine)
    incomplete.push('{"type":"init"}\n')
    expect(() => incomplete.finish()).toThrow('ERR_AGENT_INCOMPLETE')
    const tools = createAgentStreamDecoder(engine)
    expect(() => tools.push('{"type":"tool_use","name":"write_file"}\n')).toThrow('ERR_AGENT_TOOL_BLOCKED')
    const invalid = createAgentStreamDecoder(engine)
    expect(() => invalid.push('not-json\n')).toThrow('ERR_AGENT_PROTOCOL')
  })
  it('rejects Claude embedded tool requests and truncated result errors', () => {
    const tools = createAgentStreamDecoder('claude')
    expect(() => tools.push('{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash"}]}}\n')).toThrow('ERR_AGENT_TOOL_BLOCKED')
    const decoder = createAgentStreamDecoder('claude')
    decoder.push('{"type":"result","is_error":true,"result":"Please log in"}\n')
    expect(() => decoder.finish()).toThrow('ERR_AGENT_LOGIN_REQUIRED')
  })
  it('enforces an output bound before parsing untrusted stream data', () => {
    expect(() => createAgentStreamDecoder('gemini').push('a'.repeat(4_000_001))).toThrow('ERR_AGENT_OUTPUT_LIMIT')
  })
  it('returns actionable safe codes without exposing provider errors or secrets', () => {
    expect(cliErrorCode('API key abc invalid 401')).toBe('ERR_AGENT_LOGIN_REQUIRED')
    expect(cliErrorCode('quota exceeded 429')).toBe('ERR_RATE_LIMIT')
    expect(cliErrorCode('Unknown option --tools')).toBe('ERR_AGENT_UNSUPPORTED')
    expect(cliErrorCode('unexpected private response')).toBe('ERR_AGENT_REQUEST')
  })
})
describe('CLI discovery and process boundary', () => {
  it('resolves native binaries from a supplied path', async () => {
    const root = await dir(), binary = join(root, 'claude')
    await writeFile(binary, Buffer.from([0xcf, 0xfa, 0xed, 0xfe]))
    expect(await discoverAgentExecutable('claude', { executable: binary })).toEqual({ command: binary, prefix: [] })
  })
  it('resolves Windows npm .cmd through the verified package bin without a command shell', async () => {
    const root = await dir(), pkg = join(root, 'node_modules', '@google', 'gemini-cli')
    await mkdir(join(pkg, 'dist'), { recursive: true }); await writeFile(join(root, 'gemini.cmd'), '@echo off')
    await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@google/gemini-cli', bin: { gemini: 'dist/index.js' } }))
    await writeFile(join(pkg, 'dist/index.js'), '#!/usr/bin/env node\n')
    expect(await discoverAgentExecutable('gemini', { executable: join(root, 'gemini.cmd'), platform: 'win32' })).toEqual({ command: process.execPath, prefix: [join(pkg, 'dist/index.js')], nodeRuntime: true })
  })
  it('does not run arbitrary command shims as trusted CLIs', async () => {
    const root = await dir(), command = join(root, 'gemini.cmd')
    await writeFile(command, '@echo dangerous')
    expect(await discoverAgentExecutable('gemini', { executable: command, platform: 'win32' })).toBeNull()
  })
  it('uses explicit restrictive flags rather than bypassing approvals', () => {
    const claude = buildAgentCliArguments('claude', '/settings.json'), gemini = buildAgentCliArguments('gemini', '/settings.json')
    expect(claude).toContain('--strict-mcp-config'); expect(claude[claude.indexOf('--tools') + 1]).toBe('')
    expect(claude[claude.indexOf('--permission-mode') + 1]).toBe('default')
    expect(gemini[gemini.indexOf('--approval-mode') + 1]).toBe('default')
    expect([...claude, ...gemini].join(' ')).not.toMatch(/yolo|bypassPermissions|dangerously-skip/)
  })
  it('sends article content through stdin, fixes cwd and disables Gemini tools/hooks/MCP', async () => {
    const root = await dir(), mock = fakeChild()
    let args: readonly string[] = [], config: any, payload = '', settings: any
    mock.child.stdin.on('data', data => { payload += data.toString() })
    const request = createCliAgentRequest({ engine: 'gemini', root, discoverExecutable: async () => '/bin/gemini', spawnProcess: (_cmd, argv, options) => {
      args = argv; config = options
      mock.child.stdin.once('finish', () => { void readFile(config.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH, 'utf8').then(text => { settings = JSON.parse(text); (mock.child.stdout as PassThrough).write('{"type":"message","role":"assistant","content":"{}"}\n{"type":"result","status":"success"}\n'); mock.close() }) })
      return mock.child
    } })
    expect(await request.request([{ role: 'user', content: 'private article' }], new AbortController().signal)).toBe('{}')
    expect(config.cwd).toBe(root); expect(config.shell).toBe(false); expect(args.join(' ')).not.toContain('private article'); expect(payload).toContain('private article')
    expect(settings.tools.core).toEqual(['__mdduck_no_tools__']); expect(settings.hooksConfig.enabled).toBe(false); expect(settings.admin.mcp.enabled).toBe(false)
    expect(request.busy()).toBe(false)
  })
  it('aborts the owned process and waits for termination', async () => {
    const root = await dir(), mock = fakeChild(), controller = new AbortController()
    const terminate = vi.fn(async () => { mock.close(143) })
    const request = createCliAgentRequest({ engine: 'claude', root, discoverExecutable: async () => '/bin/claude', spawnProcess: () => mock.child, terminateProcess: terminate })
    const result = request.request([{ role: 'user', content: 'rewrite' }], controller.signal)
    await vi.waitFor(() => expect(request.busy()).toBe(true)); controller.abort()
    await expect(result).rejects.toThrow('ERR_CANCELLED'); expect(terminate).toHaveBeenCalledOnce(); expect(request.busy()).toBe(false)
  })
  it('keeps an unconfirmed process busy and reports that stop is not confirmed', async () => {
    const root = await dir(), mock = fakeChild(), controller = new AbortController()
    const request = createCliAgentRequest({ engine: 'claude', root, discoverExecutable: async () => '/bin/claude', spawnProcess: () => mock.child, terminateProcess: async () => { throw Error('still running') } })
    const result = request.request([{ role: 'user', content: 'rewrite' }], controller.signal)
    await vi.waitFor(() => expect(request.busy()).toBe(true)); controller.abort()
    await expect(result).rejects.toThrow('ERR_AGENT_STOP_UNCONFIRMED'); expect(request.busy()).toBe(true)
    mock.close(143)
  })
})
