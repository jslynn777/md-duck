export type ParagraphDraft = { version: 1; original: string; text: string; updatedAt: number }
type Target = { sourcePath: string; side: 'source' | 'zh'; blockKey: string }
type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const key = (target: Target) => `mdduck:paragraph-draft:v1:${JSON.stringify([target.sourcePath, target.side, target.blockKey])}`
export function loadParagraphDraft(storage: DraftStorage, target: Target): ParagraphDraft | null {
  try {
    const item = JSON.parse(storage.getItem(key(target)) ?? 'null') as ParagraphDraft | null
    return item?.version === 1 && typeof item.original === 'string' && typeof item.text === 'string' &&
      item.original.length <= 100_000 && item.text.length <= 100_000 && Number.isFinite(item.updatedAt) ? item : null
  } catch { return null }
}
export function saveParagraphDraft(storage: DraftStorage, target: Target, original: string, text: string): boolean {
  if (original.length > 100_000 || text.length > 100_000) return false
  try { storage.setItem(key(target), JSON.stringify({ version: 1, original, text, updatedAt: Date.now() })); return true } catch { return false }
}
export function discardParagraphDraft(storage: DraftStorage, target: Target): boolean {
  try { storage.removeItem(key(target)); return true } catch { return false }
}
