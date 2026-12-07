import type { Block, Note, NoteRangeAnchor, OpenedDocument } from '@shared/types'
import type { ParsedDoc } from '@shared/markdown'
import type { QuoteAnchor } from '@shared/quote-anchor'
import type { DictionaryResult, WordExplanation } from '@shared/word-help'
import type { SelectionRect } from './selection-position'

export type Selection = { block: Block; quote: string; lang: 'source' | 'zh'; x: number; y: number; anchor?: SelectionRect; sentence?: string; quoteAnchor?: QuoteAnchor; quoteRange?: NoteRangeAnchor[]; keyboard?: boolean }
export type Popover = Selection & {
  draftKey?: string
  mode: 'menu' | 'note' | 'gloss' | 'learn'; gloss?: string; detail?: string; loading?: boolean; busy?: boolean; sentence?: string
  lookupId?: string; sourcePath?: string; documentId?: string; dictionary?: DictionaryResult; dictionaryLoading?: boolean
  explanation?: WordExplanation; details?: WordExplanation; error?: string; detailError?: string; wordOccurrence?: string
}
export type Doc = OpenedDocument & { source: ParsedDoc; zh: ParsedDoc | null; notes: Note[] }

