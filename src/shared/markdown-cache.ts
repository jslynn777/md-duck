import { parseDocument, type ParsedDoc } from './markdown'

/** Small content-addressed LRU. Consumers treat parsed blocks as immutable. */
export function createMarkdownCache(maxEntries = 24, maxCharacters = 2_000_000, parse = parseDocument) {
  const cache = new Map<string, { parsed: ParsedDoc; views: Map<string, ParsedDoc> }>()
  let characters = 0
  return {
    parse(markdown: string, fallbackTitle = ''): ParsedDoc {
      let entry = cache.get(markdown)
      if (entry) { cache.delete(markdown); cache.set(markdown, entry) }
      else {
        entry = { parsed: parse(markdown, ''), views: new Map() }
        if (markdown.length <= maxCharacters) {
          cache.set(markdown, entry); characters += markdown.length
          while (cache.size > maxEntries || characters > maxCharacters) {
            const oldest = cache.keys().next().value!
            characters -= oldest.length; cache.delete(oldest)
          }
        }
      }
      if (entry.parsed.title || !fallbackTitle) return entry.parsed
      let view = entry.views.get(fallbackTitle)
      if (!view) {
        view = { ...entry.parsed, title: fallbackTitle }; entry.views.set(fallbackTitle, view)
        if (entry.views.size > 8) entry.views.delete(entry.views.keys().next().value!)
      }
      return view
    },
    clear() { cache.clear(); characters = 0 },
    get size() { return cache.size }
  }
}

const documents = createMarkdownCache()
export const parseDocumentCached = documents.parse
