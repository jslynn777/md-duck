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
  reason?: 'empty' | 'chinese' | 'unsupported' | 'target-exists'
  task: TranslationState | null
}

export type TranslationAlignment = {
  version?: 1 | 2
  sourceHash: string
  targetHash: string
  pairs: Array<{ sourceKey: string; targetKey: string; sourceFingerprint?: string; targetFingerprint?: string; sourceIndex?: number; targetIndex?: number }>
}

/** Describes the existing local record without creating or repairing pairs. */
export type TranslationAlignmentState = 'absent' | 'valid' | 'stale' | 'invalid'
export type TranslationAlignmentInspection = {
  alignment: TranslationAlignment | null
  state: TranslationAlignmentState
}
