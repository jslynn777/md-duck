import type { CodexApprovalResponse, CodexTaskInput, CodexTaskSnapshot } from './codex-task'

export type SpaceAgentEngine = 'codex' | 'claude' | 'gemini' | 'api'
export const SPACE_AGENT_ENGINES: readonly SpaceAgentEngine[] = ['codex', 'claude', 'gemini', 'api']
export const SPACE_AGENT_LABELS: Record<SpaceAgentEngine, string> = {
  codex: 'Codex CLI', claude: 'Claude Code', gemini: 'Gemini CLI', api: 'API'
}
export type SpaceAgentSnapshot = CodexTaskSnapshot & { engine: SpaceAgentEngine }
export interface SpaceAgentRunner {
  initialize(): Promise<SpaceAgentSnapshot>
  status(): SpaceAgentSnapshot
  check(): Promise<SpaceAgentSnapshot>
  start(input: CodexTaskInput): Promise<SpaceAgentSnapshot>
  resume(input: CodexTaskInput): Promise<SpaceAgentSnapshot>
  respond(response: CodexApprovalResponse): Promise<SpaceAgentSnapshot>
  stop(): Promise<SpaceAgentSnapshot>
  takeover(): Promise<SpaceAgentSnapshot>
  dispose(): Promise<void>
  busy(): boolean
  isDisposed(): boolean
}
export function isSpaceAgentEngine(value: unknown): value is SpaceAgentEngine {
  return typeof value === 'string' && (SPACE_AGENT_ENGINES as readonly string[]).includes(value)
}
