export type TranslationUpdateInput = {
  mode: 'incremental' | 'retranslate' | 'polish'
  sourceKey?: string
  targetKey?: string
  instruction?: string
}
export type TranslationPreview = {
  id: string
  sourcePath: string
  targetPath: string
  mode: TranslationUpdateInput['mode']
  changes: Array<{ sourceKey: string; targetKey: string | null; source: string; before: string; after: string }>
  summary: string
}
