import type { Note } from './types'

// Editing an opinion must not reset its review status, anchor, or creation date.
export function editNoteComment(notes: Note[], id: string, comment: string, expectedComment?: string): Note[] {
  if (!comment.trim()) throw new Error('ERR_EMPTY_NOTE')
  const current = notes.find((note) => note.id === id)
  if (!current) throw new Error('ERR_NOTE_MISSING')
  // Compare the saved field exactly. Trimming an older imported comment would
  // make a freshly opened editor appear stale even though nobody changed it.
  if (expectedComment !== undefined && current.comment !== expectedComment) throw new Error('ERR_NOTE_CONFLICT')
  return notes.map((note) => note.id === id ? { ...note, comment: comment.trim() } : note)
}
