import type { TranslationAlignment } from './translation'

export type AlignmentLockPreview = {
  id: string
  sourcePath: string
  targetPath: string
  pairsToLock: number
  alreadyLocked: number
  unpaired: number
  conflicts: number
  independent: boolean
  changes: Array<{ side: 'source' | 'zh'; blockKey: string; blockId: string }>
  files: Array<{ path: string; beforeHash: string; afterHash: string; diff: string }>
}
export type AlignmentLockResult = { changedFiles: string[]; alignment: TranslationAlignment; sourceIdentity?: string }
