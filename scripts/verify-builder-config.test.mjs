import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { verifyBuilderConfig } from './verify-builder-config.mjs'
import { isPackageVersion, verifyPackageVersion } from './package-version.mjs'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const fixture = () => yaml.load(readFileSync('electron-builder.yml', 'utf8'))

test('package versions accept stable 0.2.0 and historical beta packages without changing release checks', () => {
  for (const version of ['0.2.0', '0.1.0-beta.10', '0.2.0-rc.1', '1.0.0', '0.2.0-beta.0+build.007']) {
    assert.equal(isPackageVersion(version), true, version)
    assert.doesNotThrow(() => verifyPackageVersion(version, version))
  }
})
test('malformed version strings cannot pass merely by containing beta', () => {
  for (const version of ['beta', '0.2', 'v0.2.0', ' 0.2.0', '0.2.0\n', '00.2.0', '0.02.0', '0.2.00', '0.2.0-beta.01', '0.2.0-beta..1', '0.2.0-', '0.2.0+', '0.2.0-测试', null, 0.2]) {
    assert.equal(isPackageVersion(version), false, String(version))
    assert.throws(() => verifyPackageVersion(version, '0.2.0'), /package version must be a valid semantic version/)
  }
  assert.throws(() => verifyPackageVersion('0.2.0', 'bad-beta'), /project version must be a valid semantic version/)
})
test('valid versions must match exactly, including prerelease and build metadata', () => {
  for (const [packaged, expected] of [['0.1.0-beta.10', '0.2.0'], ['0.2.0-beta.1', '0.2.0'], ['0.2.0', '0.2.1'], ['0.2.0+build.1', '0.2.0+build.2']]) {
    assert.throws(() => verifyPackageVersion(packaged, expected), /package must match the current project version/)
  }
})

test('current targets have explicit application and resource allowlists', () => {
  assert.doesNotThrow(() => verifyBuilderConfig(fixture()))
})
for (const platform of ['mac', 'win']) {
  test(`${platform} rejects exclusions-only platform files that activate electron-builder default workspace inclusion`, () => {
    const config = fixture()
    config[platform].files = config[platform].files.filter((file) => file.startsWith('!'))
    assert.throws(() => verifyBuilderConfig(config), /without a default workspace inclusion/)
  })
  test(`${platform} rejects a native filter accidentally removed from the selected target`, () => {
    const config = fixture()
    config[platform].files = config[platform].files.filter((file) => !file.includes('napi-v3/linux'))
    assert.throws(() => verifyBuilderConfig(config), /native filter/)
  })
}
test('rejects a broad resource copy that could include a local profile', () => {
  const config = fixture()
  config.extraResources.push({ from: '.', to: 'workspace' })
  assert.throws(() => verifyBuilderConfig(config), /Only allowlisted shared resources/)
})
test('rejects example resources that expose local library paths and records', () => {
  const config = fixture()
  const examples = config.extraResources.find(({ from }) => from === 'examples')
  examples.filter = examples.filter.filter((pattern) => pattern !== '!**/.mdduck/**')
  assert.throws(() => verifyBuilderConfig(config), /exclude local library management records/)
})
test('keeps the AppKit bridge outside ASAR and out of Windows packages', () => {
  const packed = fixture()
  packed.asarUnpack = packed.asarUnpack.filter(pattern => pattern !== 'out/main/native/*.node')
  assert.throws(() => verifyBuilderConfig(packed), /AppKit window observer/)
  const windows = fixture()
  windows.win.files = windows.win.files.filter(pattern => pattern !== '!out/main/native/**')
  assert.throws(() => verifyBuilderConfig(windows), /Windows must exclude macOS/)
})
