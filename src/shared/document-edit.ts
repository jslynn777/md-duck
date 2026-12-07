export type ParagraphEditInput = { side: 'source' | 'zh'; blockKey: string }
export type ParagraphEditSnapshot = ParagraphEditInput & { id: string; sourcePath: string; blockId: string | null; markdown: string }
export type ParagraphEditSave = { id: string; markdown: string }
export type DocumentRevertInput = { revision: string; baselineAt: string; changeId: string }
export type DocumentEditResult = { changedFiles: string[]; side: 'source' | 'zh'; blockKey: string | null; sourceIdentity?: string }
