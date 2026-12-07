import type { Block } from './types'
export function createContinuousReading() {
  let sequence: { path: string; keys: string[]; index: number } | null = null
  return {
    begin(path: string, blocks: Block[], key: string) { const index = blocks.findIndex(block => block.key === key); sequence = index < 0 ? null : { path, keys: blocks.map(block => block.key), index } },
    next(path: string, completedKey: string, current: Block[]): Block | undefined {
      if (!sequence || sequence.path !== path) { sequence = null; return }
      if (sequence.keys[sequence.index] !== completedKey) return
      while (++sequence.index < sequence.keys.length) { const block = current.find(block => block.key === sequence!.keys[sequence!.index]); if (block) return block }
      sequence = null
      return
    },
    stop() { sequence = null }
  }
}
