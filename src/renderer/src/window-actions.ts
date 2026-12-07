/** Follow the platform's normal modified-open gesture without repurposing macOS Ctrl-click. */
export function newWindowRequested(event: { metaKey: boolean; ctrlKey: boolean }, platform: string) {
  return platform === 'darwin' ? event.metaKey : event.ctrlKey
}
export function newWindowShortcut(platform: string) { return platform === 'darwin' ? '⌘↵' : 'Ctrl+Enter' }
