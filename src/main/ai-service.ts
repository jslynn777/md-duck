import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { AI_PRESETS, AI_PROVIDERS, AI_PROTOCOLS, isLocalAIEndpoint, type AIProtocol, type AIConfigInput, type AIMessage, type AIProfile, type AIProvider, type AISettings } from '../shared/ai'
import { authorizeOpenRouter, type Fetcher } from './ai-oauth'

export type AICredentials = { provider: AIProvider; baseUrl: string; model: string; key: string; protocol?: AIProtocol }
export type RequestOptions = { signal?: AbortSignal; temperature?: number; maxTokens?: number; timeoutMs?: number; fetcher?: Fetcher }
type Options = {
  storePath: string
  encrypt: (key: string) => string
  decrypt: (encrypted: string) => string | null
  legacy?: { key: string | null; model: string }
  openExternal: (url: string) => void | Promise<void>
  onChange?: (state: AISettings) => void
  fetcher?: Fetcher
  authTimeoutMs?: number
  requestTimeoutMs?: number
}
type PrivateProfile = AIProfile & { key: string; encryptedKey?: string }
const providers: readonly AIProvider[] = AI_PROVIDERS
const controlCharacters = /[\u0000-\u001f\u007f]/
const knownErrors = /^(?:NO_KEY|ERR_(?:BAD_KEY|NO_CREDIT|MODEL|RATE_LIMIT|BAD_REQUEST|CONTEXT|SAFETY|REFUSED|REGION|OVERLOADED|TIMEOUT|CANCELLED|NETWORK|BAD_RESPONSE|NO_TEXT|TRUNCATED|CONFIG|STORAGE|AUTH|AUTH_TIMEOUT|STATUS:\d{3}))$/

export function aiErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  return knownErrors.test(message) ? message : 'ERR_NETWORK'
}

export function normalizeAIBaseUrl(value: string): string {
  if (typeof value !== 'string' || value.length > 2048 || controlCharacters.test(value)) throw new Error('ERR_CONFIG')
  let url: URL
  try { url = new URL(value.trim()) } catch { throw new Error('ERR_CONFIG') }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error('ERR_CONFIG')
  if (url.username || url.password || url.search || url.hash) throw new Error('ERR_CONFIG')
  return url.href.replace(/\/+$/, '').replace(/\/(?:chat\/completions|messages)$/, '').replace(/\/models\/[^/]+:generateContent$/, '')
}

function validateKey(value: unknown): string {
  if (typeof value !== 'string' || value.length > 8192 || /\s/.test(value.trim()) || controlCharacters.test(value)) throw new Error('ERR_CONFIG')
  return value.trim()
}
function validateModel(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 240 || controlCharacters.test(value)) throw new Error('ERR_CONFIG')
  return value.trim()
}
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value) }

async function limitedJSON(response: Response): Promise<unknown> {
  if (Number(response.headers.get('content-length')) > 2_000_000) throw new Error('ERR_BAD_RESPONSE')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('ERR_BAD_RESPONSE')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 2_000_000) { await reader.cancel(); throw new Error('ERR_BAD_RESPONSE') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new Error('ERR_BAD_RESPONSE') }
}

function protocolFor(provider: AIProvider, value?: unknown): AIProtocol {
  const protocol = value === undefined ? AI_PRESETS[provider].protocol : value
  if (!AI_PROTOCOLS.includes(protocol as AIProtocol) || (provider !== 'custom' && protocol !== AI_PRESETS[provider].protocol)) throw new Error('ERR_CONFIG')
  return protocol as AIProtocol
}

/** Stable codes only: remote diagnostics may contain user text or echoed secrets. */
export function providerError(status: number, payload?: unknown): string {
  const error = object(payload) && object(payload.error) ? payload.error : {}
  const details = Array.isArray(error.details) ? error.details.filter(object).flatMap(detail => [detail.reason, detail.code]) : []
  const kind = [error.type, error.code, error.status, ...details].filter(value => typeof value === 'string').join(' ').toLowerCase()
  if (/insufficient_quota|billing|credit|balance/.test(kind) || status === 402) return 'ERR_NO_CREDIT'
  if (/authentication|api_key_invalid|unauthenticated/.test(kind) || status === 401 || status === 403) return 'ERR_BAD_KEY'
  if (/resource_exhausted|rate_limit/.test(kind) || status === 429) return 'ERR_RATE_LIMIT'
  if (/overloaded/.test(kind) || status === 529) return 'ERR_OVERLOADED'
  if (/context_length|request_too_large|token_limit/.test(kind) || status === 413) return 'ERR_CONTEXT'
  if (/failed_precondition/.test(kind)) return 'ERR_REGION'
  if (/content_filter|safety|prohibited/.test(kind)) return 'ERR_SAFETY'
  if (/model_not_found|not_found/.test(kind) || status === 404) return 'ERR_MODEL'
  if (/invalid_argument|invalid_request/.test(kind)) return 'ERR_BAD_REQUEST'
  if (status === 408 || status === 504) return 'ERR_TIMEOUT'
  if (status === 400) return 'ERR_MODEL'
  return `ERR_STATUS:${status}`
}

function requestBody(credentials: AICredentials, messages: AIMessage[], options: RequestOptions, protocol: AIProtocol) {
  const system = messages.filter(message => message.role === 'system').map(message => message.content).join('\n\n')
  const conversation = messages.filter(message => message.role !== 'system')
  if (protocol !== 'openai' && !conversation.length) throw new Error('ERR_CONFIG')
  if (protocol === 'anthropic') return {
    model: credentials.model, max_tokens: options.maxTokens ?? 8192, stream: false,
    ...(system ? { system } : {}), messages: conversation,
    temperature: options.temperature ?? 0.2
  }
  if (protocol === 'gemini') return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: conversation.map(message => ({ role: message.role === 'assistant' ? 'model' : 'user', parts: [{ text: message.content }] })),
    generationConfig: { temperature: options.temperature ?? 0.2, ...(options.maxTokens === undefined ? {} : { maxOutputTokens: options.maxTokens }) }
  }
  const reasoning = /^(?:gpt-5(?:-|$)|o[134](?:-|$))/.test(credentials.model)
  const deepseekReasoner = credentials.provider === 'deepseek' && credentials.model === 'deepseek-reasoner'
  return {
    model: credentials.model, messages, stream: false,
    ...(!reasoning && !deepseekReasoner ? { temperature: options.temperature ?? 0.2 } : {}),
    ...(options.maxTokens === undefined ? {} : reasoning ? { max_completion_tokens: options.maxTokens } : { max_tokens: options.maxTokens }),
    ...(credentials.provider === 'deepseek' && !deepseekReasoner ? { thinking: { type: 'disabled' } } : {})
  }
}

function responseText(payload: unknown, protocol: AIProtocol): string {
  if (!object(payload)) throw new Error('ERR_BAD_RESPONSE')
  let text: unknown
  if (protocol === 'anthropic') {
    if (payload.stop_reason === 'max_tokens') throw new Error('ERR_TRUNCATED')
    if (payload.stop_reason === 'refusal') throw new Error('ERR_REFUSED')
    if (!Array.isArray(payload.content)) throw new Error('ERR_BAD_RESPONSE')
    text = payload.content.filter(part => object(part) && part.type === 'text').map(part => typeof part.text === 'string' ? part.text : '').join('')
  } else if (protocol === 'gemini') {
    if (object(payload.promptFeedback) && payload.promptFeedback.blockReason) throw new Error('ERR_SAFETY')
    if (!Array.isArray(payload.candidates) || !object(payload.candidates[0])) throw new Error('ERR_NO_TEXT')
    const candidate = payload.candidates[0]
    if (candidate.finishReason === 'MAX_TOKENS') throw new Error('ERR_TRUNCATED')
    if (['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'].includes(String(candidate.finishReason))) throw new Error('ERR_SAFETY')
    if (!object(candidate.content) || !Array.isArray(candidate.content.parts)) throw new Error('ERR_NO_TEXT')
    text = candidate.content.parts.filter(part => object(part) && part.thought !== true && typeof part.text === 'string').map(part => part.text).join('')
  } else {
    if (!Array.isArray(payload.choices) || !object(payload.choices[0]) || !object(payload.choices[0].message)) throw new Error('ERR_BAD_RESPONSE')
    const choice = payload.choices[0]
    if (choice.finish_reason === 'length') throw new Error('ERR_TRUNCATED')
    if (choice.finish_reason === 'content_filter') throw new Error('ERR_SAFETY')
    const message = payload.choices[0].message
    if (message.refusal) throw new Error('ERR_REFUSED')
    text = message.content
    if (Array.isArray(text)) text = text.filter(part => object(part) && part.type === 'text').map(part => part.text).join('')
  }
  if (text === null || text === undefined || text === '') throw new Error('ERR_NO_TEXT')
  if (typeof text !== 'string') throw new Error('ERR_BAD_RESPONSE')
  if (!text.trim()) throw new Error('ERR_NO_TEXT')
  return text
}

export async function requestChat(credentials: AICredentials, messages: AIMessage[], options: RequestOptions = {}): Promise<string> {
  if (!providers.includes(credentials.provider)) throw new Error('ERR_CONFIG')
  const baseUrl = normalizeAIBaseUrl(credentials.baseUrl)
  const model = validateModel(credentials.model)
  const key = validateKey(credentials.key)
  if (!key && !isLocalAIEndpoint(credentials.provider, baseUrl)) throw new Error('NO_KEY')
  if (!Array.isArray(messages) || !messages.length || messages.some((message) => !['user', 'assistant', 'system'].includes(message.role) || typeof message.content !== 'string')) throw new Error('ERR_CONFIG')
  const protocol = protocolFor(credentials.provider, credentials.protocol)
  const body = requestBody({ ...credentials, model }, messages, options, protocol)
  const endpoint = protocol === 'anthropic' ? `${baseUrl}${baseUrl.endsWith('/v1') ? '' : '/v1'}/messages`
    : protocol === 'gemini' ? `${baseUrl}${/\/v1(?:beta)?$/.test(baseUrl) ? '' : '/v1beta'}/models/${encodeURIComponent(model.replace(/^models\//, ''))}:generateContent`
    : `${baseUrl}/chat/completions`
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (protocol === 'anthropic') { if (key) headers['x-api-key'] = key; headers['anthropic-version'] = '2023-06-01' }
  else if (protocol === 'gemini') { if (key) headers['x-goog-api-key'] = key }
  else if (key) headers.Authorization = `Bearer ${key}`
  if (credentials.provider === 'openrouter') { headers['HTTP-Referer'] = 'https://mdduck.com'; headers['X-Title'] = 'MD Duck' }
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 60000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  if (signal.aborted) throw new Error('ERR_CANCELLED')
  try {
    const response = await (options.fetcher ?? fetch)(endpoint, { method: 'POST', redirect: 'error', signal, headers, body: JSON.stringify(body) })
    if (signal.aborted) throw new Error(options.signal?.aborted ? 'ERR_CANCELLED' : 'ERR_TIMEOUT')
    if (!response.ok) {
      const detail = await limitedJSON(response).catch(() => undefined)
      throw new Error(providerError(response.status, detail))
    }
    return responseText(await limitedJSON(response), protocol)
  } catch (error) {
    if (options.signal?.aborted) throw new Error('ERR_CANCELLED')
    if (timeout.aborted) throw new Error('ERR_TIMEOUT')
    throw new Error(aiErrorCode(error))
  }
}

export function createAIService(options: Options) {
  let provider: AIProvider = 'openrouter'
  const profiles = Object.fromEntries(providers.map((name) => [name, { baseUrl: AI_PRESETS[name].baseUrl, model: AI_PRESETS[name].model, protocol: AI_PRESETS[name].protocol, key: '', hasKey: false, status: 'unconfigured' }])) as Record<AIProvider, PrivateProfile>
  // Keep malformed legacy records byte-for-value until the user supplies or clears a key.
  // Saving another provider must never silently destroy recoverable ciphertext.
  const preservedProfiles = new Map<AIProvider, Record<string, unknown>>()
  let version = 0
  let disposed = false
  let initialized = false
  let storageFailed = false
  let testController: AbortController | undefined
  let authController: AbortController | undefined
  let writes: Promise<void> = Promise.resolve()

  function state(): AISettings {
    return { provider, profiles: Object.fromEntries(providers.map((name) => {
      const { key: _key, encryptedKey: _encrypted, ...profile } = profiles[name]
      return [name, storageFailed ? { ...profile, hasKey: false, status: 'error', error: 'ERR_STORAGE' } : { ...profile }]
    })) as Record<AIProvider, AIProfile> }
  }
  function notify() { options.onChange?.(state()) }
  function ensure() {
    if (storageFailed) throw new Error('ERR_STORAGE')
    if (!initialized || disposed) throw new Error('ERR_CONFIG')
  }
  function cancelAuth() { authController?.abort(); authController = undefined }
  function invalidate() { version++; testController?.abort(); testController = undefined; cancelAuth() }
  function persist(): Promise<void> {
    const payload = JSON.stringify({ version: 2, provider, profiles: Object.fromEntries(providers.map((name) => [name, preservedProfiles.get(name) ?? {
      baseUrl: profiles[name].baseUrl, model: profiles[name].model, protocol: profiles[name].protocol, ...(profiles[name].encryptedKey ? { encryptedKey: profiles[name].encryptedKey } : {})
    }])) }, null, 2)
    const pending = writes.then(async () => {
      const temporary = `${options.storePath}.${randomBytes(8).toString('hex')}.tmp`
      try {
        await mkdir(dirname(options.storePath), { recursive: true })
        await writeFile(temporary, payload, { mode: 0o600, flag: 'wx' })
        await rename(temporary, options.storePath)
      } catch { await rm(temporary, { force: true }).catch(() => undefined); throw new Error('ERR_STORAGE') }
    })
    writes = pending.catch(() => undefined)
    return pending
  }

  async function init() {
    try { await load(); storageFailed = false } catch (error) { storageFailed = true; throw error }
  }

  async function load() {
    if (initialized) return
    let stored: unknown
    try { stored = JSON.parse(await readFile(options.storePath, 'utf8')) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('ERR_STORAGE')
    }
    if (stored !== undefined) {
      if (!object(stored) || (stored.version !== 1 && stored.version !== 2) || !object(stored.profiles) || !providers.includes(stored.provider as AIProvider)) throw new Error('ERR_STORAGE')
      provider = stored.provider as AIProvider
      for (const name of providers) {
        const value = stored.profiles[name]
        if (!object(value)) continue
        try {
          const baseUrl = name === 'custom' && value.baseUrl === '' ? '' : normalizeAIBaseUrl(String(value.baseUrl))
          if (name !== 'custom' && baseUrl !== AI_PRESETS[name].baseUrl) throw new Error('ERR_CONFIG')
          const model = name === 'custom' && value.model === '' ? '' : validateModel(value.model)
          const protocol = protocolFor(name, value.protocol)
          let key = ''
          if (value.encryptedKey !== undefined) {
            if (typeof value.encryptedKey !== 'string') throw new Error('ERR_STORAGE')
            try { key = validateKey(options.decrypt(value.encryptedKey)) } catch {
              profiles[name] = { baseUrl, model, protocol, key: '', encryptedKey: value.encryptedKey, hasKey: false, status: 'error', error: 'ERR_STORAGE' }
              continue
            }
          }
          profiles[name] = { baseUrl, model, protocol, key, encryptedKey: key ? String(value.encryptedKey) : undefined, hasKey: !!key, status: key || (model && isLocalAIEndpoint(name, baseUrl)) ? 'untested' : 'unconfigured' }
        } catch {
          preservedProfiles.set(name, value)
          profiles[name].status = 'error'; profiles[name].error = 'ERR_CONFIG'
        }
      }
      if (stored.version === 1) await persist()
    } else if (options.legacy?.key) {
      try {
        const key = validateKey(options.legacy.key)
        const encryptedKey = options.encrypt(key)
        if (!encryptedKey || encryptedKey === key) throw new Error('ERR_STORAGE')
        profiles.openrouter = { ...profiles.openrouter, key, encryptedKey, model: options.legacy.model ? validateModel(options.legacy.model) : AI_PRESETS.openrouter.model, hasKey: true, status: 'untested' }
        await persist()
      } catch { throw new Error('ERR_STORAGE') }
    }
    initialized = true
    notify()
  }

  async function save(input: AIConfigInput): Promise<AISettings> {
    ensure()
    if (!input || !providers.includes(input.provider)) throw new Error('ERR_CONFIG')
    const selected = input.provider
    if (preservedProfiles.has(selected) && input.key === undefined) throw new Error('ERR_STORAGE')
    const baseUrl = normalizeAIBaseUrl(input.baseUrl)
    if (selected !== 'custom' && baseUrl !== AI_PRESETS[selected].baseUrl) throw new Error('ERR_CONFIG')
    const model = validateModel(input.model)
    const protocol = protocolFor(selected, input.protocol ?? profiles[selected].protocol)
    const oldProvider = provider
    const previous = profiles[selected]
    const preserved = preservedProfiles.get(selected)
    const key = input.key === undefined ? previous.key : input.key === null ? '' : validateKey(input.key)
    let encryptedKey = input.key === null ? undefined : previous.encryptedKey
    if (key !== previous.key || (key && !encryptedKey)) {
      try { encryptedKey = key ? options.encrypt(key) : undefined } catch { throw new Error('ERR_STORAGE') }
      if (key && (!encryptedKey || encryptedKey === key)) throw new Error('ERR_STORAGE')
    }
    invalidate()
    const revision = version
    provider = selected
    preservedProfiles.delete(selected)
    profiles[selected] = { baseUrl, model, protocol, key, encryptedKey, hasKey: !!key, status: key || isLocalAIEndpoint(selected, baseUrl) ? 'untested' : 'unconfigured' }
    try { await persist() } catch (error) {
      if (version === revision) { provider = oldProvider; profiles[selected] = previous; if (preserved) preservedProfiles.set(selected, preserved); notify() }
      throw error
    }
    if (version === revision) notify()
    return state()
  }

  function credentials(): AICredentials {
    ensure()
    const profile = profiles[provider]
    return { provider, baseUrl: profile.baseUrl, model: profile.model, key: profile.key, protocol: profile.protocol }
  }

  async function test(): Promise<AISettings> {
    ensure()
    testController?.abort()
    const controller = new AbortController()
    testController = controller
    const revision = version
    const selected = provider
    try {
      await requestChat(credentials(), [{ role: 'user', content: 'Reply with OK.' }], { maxTokens: /^(?:gpt-5|o[134])/.test(profiles[selected].model) || profiles[selected].model === 'deepseek-reasoner' || profiles[selected].protocol === 'gemini' ? 2048 : 64, temperature: 0, signal: controller.signal, timeoutMs: options.requestTimeoutMs ?? 30000, fetcher: options.fetcher })
      if (disposed || version !== revision || testController !== controller) return state()
      profiles[selected].status = 'connected'
      delete profiles[selected].error
    } catch (error) {
      if (disposed || version !== revision || testController !== controller) return state()
      const code = aiErrorCode(error)
      profiles[selected].status = code === 'NO_KEY' ? 'unconfigured' : 'error'
      profiles[selected].error = code
    } finally { if (testController === controller) testController = undefined }
    notify()
    return state()
  }

  async function connectOpenRouter(): Promise<AISettings> {
    ensure()
    invalidate()
    const revision = version
    const controller = new AbortController()
    authController = controller
    try {
      const key = await authorizeOpenRouter({ openExternal: options.openExternal, fetcher: options.fetcher, timeoutMs: options.authTimeoutMs, signal: controller.signal })
      if (disposed || version !== revision || authController !== controller || controller.signal.aborted) throw new Error('ERR_CANCELLED')
      authController = undefined
      await save({ provider: 'openrouter', baseUrl: AI_PRESETS.openrouter.baseUrl, model: profiles.openrouter.model, key })
      if (disposed || version !== revision + 1 || provider !== 'openrouter') return state()
      return test()
    } finally { if (authController === controller) authController = undefined }
  }

  function dispose() { disposed = true; invalidate() }
  return { init, state, save, test, credentials, connectOpenRouter, cancelAuth, dispose }
}
