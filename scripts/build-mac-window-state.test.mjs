// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildMacWindowState } from './build-mac-window-state.mjs'

test('other platforms skip the AppKit build without creating an output', async () => {
  const temporary = await fs.mkdtemp(join(tmpdir(), 'mdduck-window-state-skip-'))
  const output = join(temporary, 'bridge.node')
  try {
    for (const platform of ['win32', 'linux']) assert.equal((await buildMacWindowState({ platform, output })).skipped, true)
    await assert.rejects(fs.access(output), { code: 'ENOENT' })
  } finally { await fs.rm(temporary, { recursive: true, force: true }) }
})

test('invalid architectures and test exports cannot replace the production output', { skip: process.platform !== 'darwin' }, async () => {
  await assert.rejects(buildMacWindowState({ arch: 'ia32' }), /supports arm64 and x64/)
  await assert.rejects(buildMacWindowState({ output: '/tmp/not-a-native-module.txt' }), /\.node extension/)
  await assert.rejects(buildMacWindowState({ testing: true }), /must never replace the production/)
})

test('real Node-API modules read only live own AppKit windows and reject stale handles or worker access', { skip: process.platform !== 'darwin', timeout: 60000 }, async () => {
  const temporary = await fs.mkdtemp(join(tmpdir(), 'mdduck-window-state-test-'))
  try {
    const production = join(temporary, 'production.node'), fixture = join(temporary, 'fixture.node')
    await buildMacWindowState({ output: production })
    await buildMacWindowState({ output: fixture, testing: true })
    const testScript = join(temporary, 'check.cjs')
    await fs.writeFile(testScript, `
const assert=require('node:assert/strict'),{Worker}=require('node:worker_threads');
const production=require(process.argv[2]),fixture=require(process.argv[3]);
assert.deepEqual(Object.getOwnPropertyNames(production),['readWindowState']);
for(const invalid of [undefined,null,{},1,'x',Buffer.alloc(1),Buffer.alloc(7),Buffer.alloc(9)])assert.throws(()=>production.readWindowState(invalid),{code:'ERR_NATIVE_WINDOW_HANDLE'});
assert.throws(()=>production.readWindowState(Buffer.alloc(8),true),{code:'ERR_NATIVE_WINDOW_HANDLE'});
for(const pointer of [0n,1n,0xffffffffffffffffn]){const handle=Buffer.alloc(8);handle.writeBigUInt64LE(pointer);assert.equal(production.readWindowState(handle),null)}
const handle=fixture._createTestWindow();
try{
 const before=fixture._testWindowInfo(handle);assert.equal(before.visible,false);
 const value=production.readWindowState(handle);assert.equal(value.version,1);assert.equal(value.tabBarVisible,false);
 assert(value.windowNumber>0);assert(value.groupWindowNumbers.includes(value.windowNumber));
 assert(Number.isFinite(value.topInset)&&value.topInset>=0);
 for(const key of ['contentBounds','contentLayoutRect','contentLayoutRectInView'])for(const dimension of ['x','y','width','height'])assert(Number.isFinite(value[key][dimension]));
 for(let i=0;i<20;i++)assert.deepEqual(production.readWindowState(handle),value);
 assert.deepEqual(fixture._testWindowInfo(handle),before,'Reading the bridge must not change native visibility or geometry');
 fixture._resizeTestWindow(handle);const resized=production.readWindowState(handle);
 assert.equal(resized.contentBounds.width,720);assert.equal(resized.windowNumber,value.windowNumber);
 assert.equal(fixture._testWindowInfo(handle).visible,false,'The entire AppKit fixture remains hidden');
}finally{fixture._closeTestWindow(handle)}
assert.equal(production.readWindowState(handle),null,'Closed NSView handles must not be dereferenced');
const worker=new Worker(\"const {parentPort,workerData}=require('node:worker_threads');const bridge=require(workerData);try{bridge.readWindowState(Buffer.alloc(8));parentPort.postMessage('unexpected success')}catch(error){parentPort.postMessage(error.code)}\",{eval:true,workerData:process.argv[2]});
worker.once('message',message=>{assert.equal(message,'ERR_NATIVE_WINDOW_THREAD');console.log('hidden AppKit fixture, invalid and stale pointers, production exports and worker guard passed')});
worker.once('error',error=>{throw error});
`)
    const checked = spawnSync(process.execPath, [testScript, production, fixture], { encoding: 'utf8', timeout: 20000 })
    assert.equal(checked.error, undefined)
    assert.equal(checked.status, 0, `${checked.stdout}\n${checked.stderr}`)
    assert.match(checked.stdout, /worker guard passed/)
  } finally { await fs.rm(temporary, { recursive: true, force: true }) }
})
