import { posix, win32 } from 'node:path'
import type { SpaceRecord } from '../shared/spaces'

/** The caller resolves symlinks first. Opening a file never registers its parent as a space. */
export function fileWindowTarget(file: string, spaces: readonly SpaceRecord[], platform: NodeJS.Platform = process.platform):
  { kind: 'space'; spaceId: string; file: string } | { kind: 'temporary'; file: string } {
  const path = platform === 'win32' ? win32 : posix
  if (typeof file !== 'string' || !path.isAbsolute(file) || /[\x00-\x1f\x7f]/.test(file) || !/\.(md|markdown)$/i.test(file)) throw Error('ERR_ONLY_MD')
  const key = (value: string) => platform === 'win32' ? path.normalize(value).toLowerCase() : path.normalize(value)
  const found = spaces.filter(space => {
    const suffix = path.relative(key(space.root), key(file))
    return suffix !== '..' && !suffix.startsWith(`..${path.sep}`) && !path.isAbsolute(suffix)
  }).sort((a, b) => b.root.length - a.root.length)[0]
  return found ? { kind: 'space', spaceId: found.id, file } : { kind: 'temporary', file }
}

export function readerWindowTitle(article: string | undefined, space: string | undefined): string {
  const clean = (value: string | undefined) => value?.replace(/[\r\n\t]+/g, ' ').trim()
  const title = clean(article), name = clean(space)
  return title ? `${title} — ${name || 'MD Duck'}` : name ? `${name} — MD Duck` : 'MD Duck'
}

export function hasOtherReaderWindows(ownerIds: readonly number[], currentId: number): boolean {
  return ownerIds.some(id => id !== currentId)
}

export type ArticleWindowRoute = { action: 'focus' | 'replace'; windowId: number } | { action: 'create' }

/** Inputs are live views belonging to the target session, with canonical source paths.
 * An external request has no origin and can never replace a reader's document. */
export function articleWindowTarget(source: string, views: readonly { id: number; openPath: string | null }[], originWindowId?: number, platform: NodeJS.Platform = process.platform): ArticleWindowRoute {
  const paths = platform === 'win32' ? win32 : posix
  const key = (path: string) => platform === 'win32' ? paths.normalize(path).toLowerCase() : paths.normalize(path)
  const matches = views.filter(view => view.openPath && key(view.openPath) === key(source))
  const sameArticle = matches.find(view => view.id === originWindowId) ?? matches[0]
  if (sameArticle) return { action: 'focus', windowId: sameArticle.id }
  const origin = views.find(view => view.id === originWindowId)
  return origin ? { action: 'replace', windowId: origin.id } : { action: 'create' }
}
