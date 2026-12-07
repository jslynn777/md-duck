import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, mkdtempSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { verifyNeuralPackage } from './verify-neural-package.mjs'
import { verifyPackageVersion } from './package-version.mjs'

const require = createRequire(import.meta.url)
const { listPackage, extractFile } = require('@electron/asar')
const app = resolve(process.argv[2] ?? 'release/mac-arm64/MD Duck.app')
const resources = join(app, 'Contents/Resources')
const asar = join(resources, 'app.asar')
const unpacked = `${asar}.unpacked`
const files = listPackage(asar)
const metadata = JSON.parse(extractFile(asar, 'package.json').toString())
const expected = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
assert.equal(metadata.name, 'md-duck')
verifyPackageVersion(metadata.version, expected.version)
assert.equal(metadata.license, 'GPL-3.0-or-later')
for (const name of ['LICENSE', 'NOTICE', 'INSTALLING.md']) {
  assert.equal(readFileSync(join(resources, name), 'utf8'), readFileSync(resolve(name), 'utf8'), `Packaged ${name} must match its source`)
}
const notices = JSON.parse(readFileSync(join(resources, 'third-party/manifest.json'), 'utf8'))
assert.equal(notices.application.version, expected.version)
assert.deepEqual(notices.missingFullLicenseText, [], 'All runtime package notices must be complete')
assert.deepEqual(notices.releaseAudit.remainingItems, [], 'Corresponding-source issues must be closed')
assert.deepEqual(notices.nativeComponents, [], 'Retired image libraries must not remain')
const neural = verifyNeuralPackage(resources, notices)
assert(!files.some((file) => /\/(?:sharp|@img|phonemizer|guid-typescript|onnxruntime-web|kokoro-js|@huggingface)\//.test(file)), 'Retired speech/image dependency code must not be packaged')
assert(files.includes('/out/main/index.js'))
assert(files.includes('/out/preload/index.js'))
assert(files.some((file) => /^\/out\/main\/speech-worker-[^/]+\.js$/.test(file)))
assert(files.includes('/out/renderer/index.html'))
for (const file of files.filter((file) => /^\/out\/main\/(?:speech-worker[^/]*\.js|kokoro-runtime[^/]*\.js|chunks\/[^/]+\.js)$/.test(file))) assert(existsSync(join(unpacked, file.slice(1))), `Speech utility process requires an unpacked module: ${file}`)
const privateFiles = files.filter((file) => /^\/(?:website|release-audit-|\.env|\.git|settings\.json|ai-settings\.json)/.test(file) || /\/(?:\.review|note-backups|review-backups|speech-cache|kokoro-cache)\//.test(file))
assert.deepEqual(privateFiles, [], 'User data or development artifacts must not be packaged')
assert(existsSync(join(resources, 'examples/christmas-ribbon/article.md')))
assert(existsSync(join(resources, 'examples/christmas-ribbon/assets/bow.png')))
assert(existsSync(join(resources, 'third-party/ipa-dict/LICENSE-UK-GPL-3.0')))
assert(existsSync(join(resources, 'third-party/ipa-dict/en_UK.txt')))
assert(readdirSync(join(resources, 'third-party')).length > 1)
const native = join(unpacked, 'node_modules/onnxruntime-node/bin/napi-v3/darwin/arm64/onnxruntime_binding.node')
assert(existsSync(native), 'The arm64 ONNX binding must be unpacked')
assert(execFileSync('file', [native], { encoding: 'utf8' }).includes('arm64'))
const windowBridge = join(unpacked, 'out/main/native/mac-window-state.node')
assert(files.includes('/out/main/native/mac-window-state.node'), 'AppKit observer must be packaged')
assert(existsSync(windowBridge), 'AppKit observer must be unpacked')
assert(execFileSync('file', [windowBridge], { encoding: 'utf8' }).includes('arm64'))
// electron-builder signs native code again. Compare unsigned copies so a changed
// signing identifier cannot hide a code mismatch or cause a false mismatch.
const comparison = mkdtempSync(join(tmpdir(), 'md-duck-native-compare-'))
try {
  const digests = [windowBridge, resolve('out/main/native/mac-window-state.node')].map((file, index) => {
    const copy = join(comparison, `${index}.node`)
    copyFileSync(file, copy)
    execFileSync('codesign', ['--remove-signature', copy], { stdio: 'pipe' })
    return createHash('sha256').update(readFileSync(copy)).digest('hex')
  })
  assert.equal(digests[0], digests[1], 'The packaged native observer code must match this build')
} finally { rmSync(comparison, { recursive: true, force: true }) }
// Exercise the actual packaged Electron runtime, not the developer machine's Node ABI.
execFileSync(join(app, 'Contents/MacOS/MD Duck'), ['-e', `const assert=require('node:assert/strict');const bridge=require(${JSON.stringify(windowBridge)});assert.deepEqual(Object.getOwnPropertyNames(bridge),['readWindowState']);assert.equal(bridge.readWindowState(Buffer.alloc(8)),null);`], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' }, stdio: 'pipe'
})
execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' })
const info = execFileSync('plutil', ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')], { encoding: 'utf8' })
const bundle = JSON.parse(info)
assert.equal(bundle.CFBundleIdentifier, 'com.mdduck.desktop')
assert.equal(bundle.CFBundleShortVersionString, metadata.version)
console.log(JSON.stringify({ version: metadata.version, packagedFiles: files.length, architecture: 'arm64', minimumMacOS: bundle.LSMinimumSystemVersion, resources: 'present', neural, nativeWindowObserver: 'unpacked arm64, matches build, loads in packaged Electron', privateFiles: 0, projectLicense: metadata.license, codeSignature: 'verified (local ad-hoc)', missingThirdPartyLicenseTexts: notices.missingFullLicenseText.map(({ name, version }) => `${name}@${version}`), remainingThirdPartyReleaseItems: (notices.releaseAudit?.remainingItems ?? []).map(({ id }) => id), notarized: false }, null, 2))
