export const defaultWindowStateOutput: string
export type MacWindowStateBuildOptions = {
  platform?: NodeJS.Platform
  arch?: string
  output?: string
  nodeHeaders?: string
  /** Test fixture exports require an explicit non-production output path. */
  testing?: boolean
}
export function buildMacWindowState(options?: MacWindowStateBuildOptions): Promise<
  { skipped: true; reason: string } |
  { skipped: false; output: string; arch: 'arm64' | 'x64'; nodeApi: 8; headers: string; sdk: string; signature: 'ad-hoc'; testing: boolean }
>
