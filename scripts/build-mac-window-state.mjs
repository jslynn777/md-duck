#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { dirname, join, resolve, extname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const defaultWindowStateOutput = join(root, 'out/main/native/mac-window-state.node')
function command(program, args, options = {}) {
  const result = spawnSync(program, args, { encoding: 'utf8', timeout: 90_000, ...options })
  if (result.error) throw result.error
  assert.equal(result.status, 0, `${program} failed: ${result.stderr || result.stdout}`)
  return result.stdout.trim()
}
async function findHeaders(specified) {
  const candidates = specified ? [resolve(specified)] : [
    ...(process.env.MD_DUCK_NODE_HEADERS ? [resolve(process.env.MD_DUCK_NODE_HEADERS)] : []),
    resolve(dirname(process.execPath), '../include/node'), '/opt/homebrew/include/node', '/usr/local/include/node'
  ]
  for (const directory of candidates) {
    const exists = await Promise.all(['node_api.h', 'node_api_types.h', 'js_native_api.h', 'js_native_api_types.h'].map(name => fs.access(join(directory, name)).then(() => true, () => false)))
    if (exists.every(Boolean)) return directory
  }
  throw Error('Node-API headers were not found. Pass --node-headers <directory> or set MD_DUCK_NODE_HEADERS. No headers are downloaded automatically.')
}
export async function buildMacWindowState({ platform = process.platform, arch = process.arch, output = defaultWindowStateOutput, nodeHeaders, testing = false } = {}) {
  if (platform !== 'darwin') return { skipped: true, reason: 'macOS-only native window bridge' }
  assert(['arm64', 'x64'].includes(arch), 'The macOS bridge supports arm64 and x64 only')
  output = resolve(output)
  assert(extname(output) === '.node', 'Native output must have a .node extension')
  assert(!testing || output !== defaultWindowStateOutput, 'Test-only fixture exports must never replace the production output')
  const headers = await findHeaders(nodeHeaders)
  const sdk = command('xcrun', ['--sdk', 'macosx', '--show-sdk-path'])
  await fs.mkdir(dirname(output), { recursive: true })
  const temporary = `${output}.${randomUUID()}.tmp`
  try {
    command('xcrun', ['--sdk', 'macosx', 'clang++', '-std=c++17', '-fobjc-arc', '-fvisibility=hidden', '-Wall', '-Wextra', '-Werror', '-Wno-unused-parameter',
      '-DNAPI_VERSION=8', '-DNODE_GYP_MODULE_NAME=md_duck_window_state', ...(testing ? ['-DMD_DUCK_WINDOW_STATE_TESTING=1'] : []),
      '-bundle', '-undefined', 'dynamic_lookup', '-arch', arch === 'x64' ? 'x86_64' : 'arm64', '-mmacosx-version-min=11.0', '-isysroot', sdk,
      '-I', headers, '-framework', 'AppKit', join(root, 'native/mac-window-state/window-state.mm'), '-o', temporary])
    command('codesign', ['--force', '--sign', '-', temporary])
    command('codesign', ['--verify', '--strict', temporary])
    await fs.rename(temporary, output)
    return { skipped: false, output, arch, nodeApi: 8, headers, sdk, signature: 'ad-hoc', testing }
  } finally { await fs.rm(temporary, { force: true }) }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2), options = {}
  for (let index = 0; index < args.length; index += 2) {
    const key = { '--output': 'output', '--arch': 'arch', '--node-headers': 'nodeHeaders' }[args[index]]
    assert(key && args[index + 1] && !args[index + 1].startsWith('--'), 'Usage: node scripts/build-mac-window-state.mjs [--output file.node] [--arch arm64|x64] [--node-headers directory]')
    assert(options[key] === undefined, `Duplicate option: ${args[index]}`)
    options[key] = args[index + 1]
  }
  console.log(JSON.stringify(await buildMacWindowState(options), null, 2))
}
