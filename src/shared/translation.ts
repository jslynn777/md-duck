export type TranslationPhase = 'idle' | 'running' | 'paused' | 'failed' | 'complete' | 'stale'

export type TranslationState = {
  sourcePath: string
  targetPath: string
  phase: TranslationPhase
  completed: number
  total: number
  error?: string
  model?: string
}

export type TranslationInfo = {
  sourcePath: string
  targetPath: string
  hasTranslation: boolean
  canTranslate: boolean
  canSync?: boolean
  changedBlocks?: number
  /** False means existing bilingual files have no recorded translation baseline. */
  hasSyncBaseline?: boolean
  reason?: 'empty' | 'chinese' | 'unsupported' | 'target-exists'
  task: TranslationState | null
}

export type TranslationPair = { sourceKey: string; targetKey: string; sourceFingerprint?: string; targetFingerprint?: string; sourceIndex?: number; targetIndex?: number }
/** The source versions actually translated, independent of current visual pairing. */
export type TranslationBaseline = { sourceHash: string; pairs: TranslationPair[]; metadataFingerprints: Record<string, string> }
export type TranslationAlignment = {
  version?: 1 | 2
  sourceHash: string
  targetHash: string
  pairs: TranslationPair[]
  translationBaseline?: TranslationBaseline
}

/** Describes the existing local record without creating or repairing pairs. */
export type TranslationAlignmentState = 'absent' | 'valid' | 'stale' | 'invalid'
export type TranslationAlignmentInspection = {
  alignment: TranslationAlignment | null
  state: TranslationAlignmentState
}
