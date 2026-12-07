/** Small, lossless lexer. Token text is rendered by React, never injected as HTML. */
export type CodeToken = { text: string; kind?: 'keyword' | 'string' | 'number' | 'comment' | 'property' | 'tag' }
const aliases: Record<string, string> = { js:'javascript', jsx:'javascript', ts:'typescript', tsx:'typescript', py:'python', sh:'shell', bash:'shell', zsh:'shell', yml:'yaml', html:'markup', xml:'markup', svg:'markup', vue:'markup' }
const supported = new Set(['javascript','typescript','python','json','shell','yaml','css','sql','markup'])
const keywords = new Set(('as async await break case catch class const continue debugger default def del delete do elif else enum except export extends false False finally for from function global if import in instanceof interface is lambda let match namespace new None nonlocal not null of or pass print private protected public raise return select self static super switch this throw true True try type typeof undefined union var void while with yield and where insert into update set from join on create table values order by group limit having distinct null return').split(' '))
const pattern = /<!--[\s\S]*?(?:-->|$)|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|#[^\r\n]*|--[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|<\/?[A-Za-z][\w:.-]*|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b|\b[A-Za-z_$][\w$-]*\b/g
export function codeLanguage(language?: string): string {
  const raw = (language ?? '').trim().split(/\s/, 1)[0].toLowerCase()
  return aliases[raw] ?? raw
}
export function highlightCode(code: string, language?: string): CodeToken[] {
  const lang = codeLanguage(language)
  if (!supported.has(lang) || code.length > 150_000) return [{ text: code }]
  const tokens: CodeToken[] = []
  const append = (text: string, kind?: CodeToken['kind']) => {
    if (!text) return
    const previous = tokens.at(-1)
    if (previous && previous.kind === kind) previous.text += text
    else tokens.push({ text, ...(kind ? { kind } : {}) })
  }
  let cursor = 0
  for (const match of code.matchAll(pattern)) {
    append(code.slice(cursor, match.index))
    const text = match[0], next = code.slice(match.index + text.length)
    let kind: CodeToken['kind']
    if (text.startsWith('<!--') && lang === 'markup' || text.startsWith('/*') && ['javascript','typescript','css'].includes(lang) || text.startsWith('//') && ['javascript','typescript'].includes(lang) || text.startsWith('#') && ['python','shell','yaml'].includes(lang) || text.startsWith('--') && lang === 'sql') kind = 'comment'
    else if (/^["'`]/.test(text)) kind = /^\s*:/.test(next) && ['json','yaml'].includes(lang) ? 'property' : 'string'
    else if (/^<\/?[A-Za-z]/.test(text) && lang === 'markup') kind = 'tag'
    else if (/^\d/.test(text)) kind = 'number'
    else if (keywords.has(text) || lang === 'sql' && keywords.has(text.toLowerCase())) kind = 'keyword'
    else if (/^\s*:/.test(next) && ['css','yaml'].includes(lang)) kind = 'property'
    append(text, kind)
    cursor = match.index + text.length
  }
  append(code.slice(cursor))
  return tokens.length ? tokens : [{text:code}]
}
