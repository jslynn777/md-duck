import { spawn, execFile, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { AIMessage } from '../shared/ai'

export type CliEngine = 'claude' | 'gemini'
export type CliExecutable = { command: string; prefix: string[]; nodeRuntime?: boolean }
export type CliOptions = {
  engine: CliEngine; root: string; platform?: NodeJS.Platform; executable?: string
  env?: NodeJS.ProcessEnv; home?: string
  discoverExecutable?: () => Promise<string | null>
  spawnProcess?: (command: string, args: readonly string[], options: SpawnOptionsWithoutStdio) => ChildProcessWithoutNullStreams
  terminateProcess?: (child: ChildProcessWithoutNullStreams) => Promise<void>
  requestTimeoutMs?: number
  onText?: (text: string) => void
}
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const safeText = (v: unknown) => typeof v === 'string' ? v : ''
const inside = (root: string, path: string) => { const r = relative(root, path); return r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r) }
const expectedPackage: Record<CliEngine, string> = { claude: '@anthropic-ai/claude-code', gemini: '@google/gemini-cli' }

/** Resolve known npm bins to their JS entrypoint; never execute Windows .cmd through a shell. */
export async function discoverAgentExecutable(engine: CliEngine, options: Pick<CliOptions, 'platform' | 'env' | 'home' | 'executable'> = {}): Promise<CliExecutable | null> {
  const platform = options.platform ?? process.platform, env = options.env ?? process.env, home = options.home ?? homedir()
  const directories = [...(env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : delimiter), join(home, '.local', 'bin'), join(home, '.npm-global', 'bin'),
    ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []), ...(platform === 'win32' && env.APPDATA ? [join(env.APPDATA, 'npm')] : [])].filter(Boolean)
  const candidates = options.executable ? [options.executable] : directories.flatMap(dir => platform === 'win32' ? [join(dir, `${engine}.exe`), join(dir, `${engine}.cmd`)] : [join(dir, engine)])
  for (const candidate of [...new Set(candidates)]) {
    const actual = await fs.realpath(candidate).catch(() => null)
    if (!actual || !(await fs.stat(actual).catch(() => null))?.isFile()) continue
    const handle = await fs.open(actual, 'r').catch(() => null)
    if (!handle) continue
    const header = Buffer.alloc(96)
    try { await handle.read(header, 0, header.length, 0) } finally { await handle.close() }
    const shim = /\.(?:cmd|bat|[cm]?js)$/i.test(actual) || header.subarray(0, 2).toString() === '#!'
    if (!shim) return { command: actual, prefix: [] }
    const roots = [join(dirname(actual), 'node_modules', expectedPackage[engine])]
    let dir = dirname(actual)
    for (let i = 0; i < 5; i++) { roots.push(dir); dir = dirname(dir) }
    for (const root of roots) {
      const metadata = await fs.readFile(join(root, 'package.json'), 'utf8').then(JSON.parse).catch(() => null)
      if (metadata?.name !== expectedPackage[engine]) continue
      const bin = typeof metadata.bin === 'string' ? metadata.bin : metadata.bin?.[engine]
      if (typeof bin !== 'string') continue
      const entry = await fs.realpath(resolve(root, bin)).catch(() => null)
      if (!entry || !inside(await fs.realpath(root), entry) || !(await fs.stat(entry)).isFile()) continue
      return { command: process.execPath, prefix: [entry], nodeRuntime: true }
    }
  }
  return null
}

export function cliErrorCode(error: unknown): string {
  const value = error instanceof Error ? error.message : String(error)
  if (/^(?:ERR_(?:AGENT|REVISION|CODEX)_[A-Z_]+|REVIEW_(?:PATH_UNSAFE|STORAGE_BUSY)|NO_KEY|ERR_(?:BAD_REQUEST|CONTEXT|SAFETY|REFUSED|REGION|OVERLOADED|BAD_KEY|NO_CREDIT|MODEL|RATE_LIMIT|TIMEOUT|CANCELLED|NETWORK|CONFIG|BAD_RESPONSE|NO_TEXT|TRUNCATED|STORAGE))$/.test(value)) return value
  if (/auth|login|log in|sign in|api.?key|credential|401|403/i.test(value)) return 'ERR_AGENT_LOGIN_REQUIRED'
  if (/quota|credit|429|rate.?limit/i.test(value)) return 'ERR_RATE_LIMIT'
  if (/unknown (?:argument|option)|unrecognized|invalid argument/i.test(value)) return 'ERR_AGENT_UNSUPPORTED'
  return 'ERR_AGENT_REQUEST'
}

/** Stream decoders deliberately reject tool invocations: CLI tools are disabled for article tasks. */
export function createAgentStreamDecoder(engine: CliEngine, onText: (text: string) => void = () => undefined) {
  let buffer = '', streamed = '', final = '', finished = false, failure: string | undefined, received = 0
  function consume(line: string) {
    if (!line.trim()) return
    let event: Record<string, any>
    try { event = JSON.parse(line) } catch { throw Error('ERR_AGENT_PROTOCOL') }
    if (!object(event)) throw Error('ERR_AGENT_PROTOCOL')
    if (event.type === 'tool_use' || event.type === 'tool_result' || (event.type === 'assistant' && event.message?.content?.some((part: any) => part.type === 'tool_use'))) throw Error('ERR_AGENT_TOOL_BLOCKED')
    let chunk = ''
    if (engine === 'claude') {
      if (event.type === 'stream_event' && event.event?.type === 'content_block_delta') chunk = safeText(event.event.delta?.text)
      if (event.type === 'assistant' && Array.isArray(event.message?.content) && !streamed) chunk = event.message.content.filter((p: any) => p.type === 'text').map((p: any) => safeText(p.text)).join('')
      if (event.type === 'result') {
        finished = true
        if (event.is_error || (event.subtype && event.subtype !== 'success')) failure = cliErrorCode(event.result ?? event.errors?.join(' '))
        else final = safeText(event.result)
      }
    } else {
      if (event.type === 'message' && event.role === 'assistant') chunk = safeText(event.content)
      if (event.type === 'error' && event.severity !== 'warning') failure = cliErrorCode(event.message ?? event.error?.message)
      if (event.type === 'result') { finished = true; if (event.status === 'error' || event.error) failure = cliErrorCode(event.error?.message ?? event.error) }
    }
    if (chunk) { streamed += chunk; if (streamed.length > 2_000_000) throw Error('ERR_AGENT_OUTPUT_LIMIT'); onText(chunk) }
  }
  return {
    push(chunk: string) {
      received += chunk.length
      if (received > 4_000_000) throw Error('ERR_AGENT_OUTPUT_LIMIT')
      buffer += chunk
      let end: number
      while ((end = buffer.indexOf('\n')) !== -1) { const line = buffer.slice(0, end); buffer = buffer.slice(end + 1); consume(line) }
    },
    finish() {
      if (buffer.trim()) consume(buffer)
      if (failure) throw Error(failure)
      if (!finished) throw Error('ERR_AGENT_INCOMPLETE')
      const output = final || streamed
      if (!output.trim()) throw Error('ERR_NO_TEXT')
      return output
    }
  }
}

export async function terminateAgentProcess(child: ChildProcessWithoutNullStreams, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const wait = (ms: number) => new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); child.off('exit', done); resolve() }
    const timer = setTimeout(done, ms); child.once('exit', done)
  })
  child.stdin.end()
  if (platform === 'win32' && child.pid) {
    await new Promise<void>(resolve => execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => resolve()))
  } else if (child.pid) { try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill('SIGTERM') } }
  await wait(700)
  if (child.exitCode === null && child.signalCode === null) {
    if (platform !== 'win32' && child.pid) { try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') } }
    else child.kill('SIGKILL')
    await wait(1000)
  }
  if (child.exitCode === null && child.signalCode === null) throw Error('ERR_AGENT_STOP_UNCONFIRMED')
}

export function buildAgentCliArguments(engine: CliEngine, settingsPath: string): string[] {
  return engine === 'claude'
    ? ['--print', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--tools', '', '--disallowedTools', '*', '--permission-mode', 'default', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '', '--settings', settingsPath, '--no-session-persistence']
    : ['--prompt', 'Follow the structured article revision request supplied on standard input. Return only its requested JSON.', '--output-format', 'stream-json', '--approval-mode', 'default', '--extensions', 'none']
}

/** No CLI receives direct filesystem tools. Only validated, user-approved revisions are written by MD Duck. */
export function createCliAgentRequest(options: CliOptions) {
  const platform = options.platform ?? process.platform
  let running: ChildProcessWithoutNullStreams | undefined
  let shutdown: Promise<void> | undefined
  async function terminate() {
    if (shutdown) return shutdown
    const child = running
    if (!child) return
    shutdown = (options.terminateProcess?.(child) ?? terminateAgentProcess(child, platform)).then(() => { if (running === child) running = undefined }).finally(() => { shutdown = undefined })
    return shutdown
  }
  async function discover() {
    if (options.discoverExecutable) { const command = await options.discoverExecutable(); return command ? { command, prefix: [] } : null }
    return discoverAgentExecutable(options.engine, options)
  }
  async function request(messages: AIMessage[], signal: AbortSignal): Promise<string> {
    if (running || shutdown) throw Error('ERR_AGENT_BUSY')
    if (signal.aborted) throw Error('ERR_CANCELLED')
    const executable = await discover()
    if (!executable) throw Error('ERR_AGENT_NOT_INSTALLED')
    const canonical = await fs.realpath(options.root)
    if (resolve(canonical) !== resolve(options.root) || !(await fs.stat(canonical)).isDirectory()) throw Error('ERR_AGENT_ROOT')
    if (signal.aborted) throw Error('ERR_CANCELLED')
    const temp = await fs.mkdtemp(join(tmpdir(), 'mdduck-agent-'))
    await fs.chmod(temp, 0o700)
    const settingsPath = join(temp, 'settings.json')
    let systemSettings: Record<string, any> = {}
    if (options.engine === 'gemini') {
      const env = options.env ?? process.env
      const existingPath = env.GEMINI_CLI_SYSTEM_SETTINGS_PATH ?? (platform === 'darwin' ? '/Library/Application Support/GeminiCli/settings.json' : platform === 'win32' ? join(env.ProgramData ?? 'C:\\ProgramData', 'gemini-cli', 'settings.json') : '/etc/gemini-cli/settings.json')
      try {
        const raw = await fs.readFile(existingPath, 'utf8')
        if (raw.length > 2_000_000 || !object(systemSettings = JSON.parse(raw))) throw Error('ERR_AGENT_CONFIG')
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { await fs.rm(temp, { recursive: true, force: true }); throw Error('ERR_AGENT_CONFIG') } }
    }
    const settings = options.engine === 'claude' ? { disableAllHooks: true, enableAllProjectMcpServers: false, enabledMcpjsonServers: [], permissions: { deny: ['*'] } } : {
      ...systemSettings,
      tools: { ...systemSettings.tools, core: ['__mdduck_no_tools__'], allowed: [], discoveryCommand: '', callCommand: '' }, hooksConfig: { ...systemSettings.hooksConfig, enabled: false }, skills: { ...systemSettings.skills, enabled: false },
      admin: { ...systemSettings.admin, secureModeEnabled: true, extensions: { ...systemSettings.admin?.extensions, enabled: false }, mcp: { ...systemSettings.admin?.mcp, enabled: false } }, mcp: { ...systemSettings.mcp, serverCommand: '', allowed: ['__mdduck_no_mcp__'] },
      advanced: { ...systemSettings.advanced, ignoreLocalEnv: true }, general: { ...systemSettings.general, enableAutoUpdate: false }, context: { ...systemSettings.context, fileName: '__mdduck_no_context__.md', includeDirectories: [], loadFromIncludeDirectories: false },
      telemetry: { enabled: false, logPrompts: false }, privacy: { usageStatisticsEnabled: false }
    }
    await fs.writeFile(settingsPath, JSON.stringify(settings), { mode: 0o600, flag: 'wx' })
    const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env), ...(executable.nodeRuntime ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      ...(options.engine === 'gemini' ? { GEMINI_CLI_SYSTEM_SETTINGS_PATH: settingsPath } : { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' }) }
    delete env.NODE_OPTIONS
    try {
      if (signal.aborted) throw Error('ERR_CANCELLED')
      return await new Promise<string>((resolveRequest, reject) => {
        const decoder = createAgentStreamDecoder(options.engine, options.onText)
        const child = (options.spawnProcess ?? ((command, args, config) => spawn(command, args, { ...config, stdio: ['pipe', 'pipe', 'pipe'] })))(executable.command, [...executable.prefix, ...buildAgentCliArguments(options.engine, settingsPath)], { cwd: canonical, env, shell: false, detached: platform !== 'win32', windowsHide: true })
        running = child
        let failed: string | undefined, stderr = '', settled = false
        const timer = setTimeout(() => fail('ERR_TIMEOUT'), options.requestTimeoutMs ?? 180_000)
        const clean = () => { clearTimeout(timer); signal.removeEventListener('abort', abort) }
        const finish = (error?: string, output?: string) => { if (settled) return; settled = true; clean(); if (error) reject(Error(error)); else resolveRequest(output!) }
        const fail = (error: string) => {
          if (failed || settled) return
          failed = error
          void terminate().then(() => finish(error), () => finish('ERR_AGENT_STOP_UNCONFIRMED'))
        }
        const abort = () => fail('ERR_CANCELLED')
        signal.addEventListener('abort', abort, { once: true })
        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk: string) => { if (!failed) try { decoder.push(chunk) } catch (error) { fail(cliErrorCode(error)) } })
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000) })
        child.stdin.on('error', () => fail('ERR_AGENT_REQUEST'))
        child.once('error', () => { running = undefined; finish('ERR_AGENT_REQUEST') })
        child.once('close', (code: number | null) => {
          void fs.rm(temp, { recursive: true, force: true }).catch(() => undefined)
          if (running === child) running = undefined
          if (failed) { finish(failed); return }
          if (code !== 0) { finish(cliErrorCode(stderr)); return }
          try { finish(undefined, decoder.finish()) } catch (error) { finish(cliErrorCode(error)) }
        })
        const prompt = messages.map(message => `${message.role.toUpperCase()}:\n${message.content}`).join('\n\n')
        child.stdin.end(prompt + '\n')
        if (signal.aborted) abort()
      })
    } finally {
      // A process whose termination cannot be confirmed keeps its config until a later successful stop.
      if (!running) await fs.rm(temp, { recursive: true, force: true })
    }
  }
  return { request, discover, terminate, busy: () => !!running || !!shutdown }
}
