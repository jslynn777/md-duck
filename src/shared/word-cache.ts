import type { WordExplanation } from './word-help'

export type WordHelpContext = { sourcePath: string; documentId?: string; blockKey?: string | null; blockId?: string | null }
export type WordExplanationCacheEntry = {
  version: 1
  key: string
  word: string
  sentence: string
  detail: boolean
  provider: string
  model: string
  blockKey?: string | null
  blockId?: string | null
  explanation: WordExplanation
  createdAt: string
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, limit: number) => typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
export function validWordExplanation(value: unknown): value is WordExplanation {
  if (!object(value) || !text(value.lemma, 80) || !text(value.partOfSpeech, 80) || !text(value.meaning, 800)) return false
  return ['formNote', 'usage', 'memoryHint', 'confusion'].every(field => value[field] === undefined || text(value[field], field === 'usage' ? 1200 : 800)) &&
    (value.example === undefined || object(value.example) && text(value.example.en, 800) && text(value.example.zh, 800))
}
export function validWordCacheEntry(value: unknown): value is WordExplanationCacheEntry {
  return object(value) && value.version === 1 && typeof value.key === 'string' && /^[a-f0-9]{64}$/.test(value.key) &&
    text(value.word, 80) && typeof value.sentence === 'string' && value.sentence.length <= 12000 && typeof value.detail === 'boolean' &&
    text(value.provider, 80) && text(value.model, 300) && text(value.createdAt, 80) &&
    (value.blockKey == null || text(value.blockKey, 500)) && (value.blockId == null || text(value.blockId, 200)) &&
    validWordExplanation(value.explanation) && (!value.detail || !!(value.explanation.usage || value.explanation.example || value.explanation.memoryHint))
}
export function validWordHelpContext(value: unknown): value is WordHelpContext {
  return object(value) && text(value.sourcePath, 32768) && (value.documentId === undefined || text(value.documentId, 200)) &&
    (value.blockKey == null || text(value.blockKey, 500)) && (value.blockId == null || text(value.blockId, 200))
}
