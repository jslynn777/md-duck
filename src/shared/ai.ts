export const AI_PROVIDERS = ['openai', 'anthropic', 'gemini', 'deepseek', 'openrouter', 'custom'] as const
export type AIProvider = typeof AI_PROVIDERS[number]
export const AI_PROTOCOLS = ['openai', 'anthropic', 'gemini'] as const
export type AIProtocol = typeof AI_PROTOCOLS[number]
export type AIConnectionStatus = 'unconfigured' | 'untested' | 'connected' | 'error'

export type AIProfile = {
  baseUrl: string
  model: string
  /** Older callers can omit this; presets determine their own protocol. */
  protocol?: AIProtocol
  hasKey: boolean
  status: AIConnectionStatus
  error?: string
}

export type AISettings = {
  provider: AIProvider
  profiles: Record<AIProvider, AIProfile>
}

export type AIConfigInput = {
  provider: AIProvider
  baseUrl: string
  model: string
  protocol?: AIProtocol
  /** Omitted keeps the saved key; null removes it. Never returned to the renderer. */
  key?: string | null
}

export type AIMessage = { role: 'system' | 'user' | 'assistant'; content: string }

export const AI_PRESETS = {
  openai: { name: 'OpenAI (GPT)', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-5-mini'], helpUrl: 'https://platform.openai.com/api-keys' },
  anthropic: { name: 'Anthropic (Claude)', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5', 'claude-haiku-4-5'], helpUrl: 'https://platform.claude.com/settings/keys' },
  gemini: { name: 'Google (Gemini)', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash', models: ['gemini-2.5-flash', 'gemini-2.5-pro'], helpUrl: 'https://aistudio.google.com/apikey' },
  deepseek: { name: 'DeepSeek', protocol: 'openai', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', models: ['deepseek-chat', 'deepseek-reasoner'], helpUrl: 'https://platform.deepseek.com/api_keys' },
  openrouter: { name: 'OpenRouter', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4.1-mini', models: ['openai/gpt-4.1-mini', 'anthropic/claude-sonnet-4.5', 'google/gemini-2.5-flash'], helpUrl: 'https://openrouter.ai/keys' },
  custom: { name: '自定义服务', protocol: 'openai', baseUrl: '', model: '', models: [] as string[], helpUrl: '' }
} as const

/** Authentication is optional only for an explicitly selected local custom endpoint. */
export function isLocalAIEndpoint(provider: AIProvider, baseUrl: string): boolean {
  if (provider !== 'custom') return false
  try {
    const url = new URL(baseUrl)
    return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && !url.username && !url.password && !url.search && !url.hash
  } catch { return false }
}

export function canUseAIProfile(provider: AIProvider, profile: AIProfile | undefined): boolean {
  return !!profile && !!profile.model?.trim() && !!profile.baseUrl?.trim() && profile.error !== 'ERR_STORAGE'
    && (profile.hasKey || isLocalAIEndpoint(provider, profile.baseUrl))
}

export function isAIConfigured(settings: AISettings | null | undefined): boolean {
  return !!settings && canUseAIProfile(settings.provider, settings.profiles[settings.provider])
}
