import type { Note } from './types'

export type ApiRevisionInput = { relativePath: string; prompt: string; notes?: Note[] }

export type ApiRevisionChange = {
  side: 'source' | 'zh'
  blockId: string | null
  blockKey: string
  before: string
  after: string
  reason: string
  noteIds: string[]
}

/** A preview is descriptive only. The main process retains the authoritative write plan. */
export type ApiRevisionPreview = {
  id: string
  sourcePath: string
  summary: string
  changes: ApiRevisionChange[]
  files: { relativePath: string; beforeHash: string; afterHash: string; diff: string }[]
}

export type ApiRevisionResult = { changedFiles: string[]; changes: ApiRevisionChange[] }
