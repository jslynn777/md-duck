import type { NotesResult, ReviewUpdate } from '../../shared/types'
import { reconcileNotes } from '../../shared/markdown'
import type { Doc } from './types'

export type { ReviewUpdate } from '../../shared/types'

/** IPC replies and review events are independent delivery paths. A newer observed
 * snapshot wins over a request issued before that event, including our own writes. */
export function reviewAfterRequest<T>(reply: T, before: ReviewUpdate | undefined, latest: ReviewUpdate | undefined, fromUpdate: (update: ReviewUpdate) => T): T {
  return latest && latest !== before ? fromUpdate(latest) : reply
}

export function notesAfterRequest(reply: NotesResult, before: ReviewUpdate | undefined, latest: ReviewUpdate | undefined): NotesResult {
  return reviewAfterRequest(reply, before, latest, value => value)
}

/** Apply disk-backed review state only; open editors and local draft storage belong to the window. */
export function applyReviewUpdate(current: Doc, update: ReviewUpdate): Doc {
  if (current.sourcePath !== update.sourcePath) return current
  return { ...current, notesMissing: update.notesMissing, reviewIssue: update.reviewIssue, legacyUnassigned: update.legacyUnassigned,
    words: update.words, notes: reconcileNotes(update.notes, current.source.blocks, current.zh?.blocks ?? null) }
}
