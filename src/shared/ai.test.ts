import { describe, expect, it } from 'vitest'
import { AI_PRESETS, canUseAIProfile, isAIConfigured, isLocalAIEndpoint, type AIProfile, type AISettings } from './ai'

const local: AIProfile = { baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b', protocol: 'openai', hasKey: false, status: 'untested' }
describe('AI availability without disclosing credentials', () => {
  it('distinguishes a keyless local model from an unconfigured remote provider', () => {
    expect(canUseAIProfile('custom', local)).toBe(true)
    expect(canUseAIProfile('openai', { ...local, baseUrl: AI_PRESETS.openai.baseUrl })).toBe(false)
    expect(canUseAIProfile('custom', { ...local, model: '' })).toBe(false)
    expect(canUseAIProfile('custom', { ...local, error: 'ERR_STORAGE' })).toBe(false)
    expect(isAIConfigured(null)).toBe(false)
    expect(isAIConfigured({ provider: 'custom', profiles: { custom: local } } as AISettings)).toBe(true)
  })
  it.each(['http://localhost.evil.test/v1', 'https://localhost@evil.test/v1', 'http://192.168.0.4/v1', 'file:///tmp/model', 'http://localhost:11434/v1?key=secret'])('does not treat %s as an unauthenticated local endpoint', url => {
    expect(isLocalAIEndpoint('custom', url)).toBe(false)
  })
  it('supports IPv6 loopback without allowing preset authentication bypass', () => {
    expect(isLocalAIEndpoint('custom', 'http://[::1]:11434/v1')).toBe(true)
    expect(isLocalAIEndpoint('openai', 'http://localhost:11434/v1')).toBe(false)
  })
})
