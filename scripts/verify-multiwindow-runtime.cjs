#!/usr/bin/env node
'use strict';

// Electron integration check. Every window, settings, review and article write is confined
// to a fresh temporary profile; this never opens the normal user profile.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');

const repoRoot = path.resolve(__dirname, '..');
const usage = 'Usage: node scripts/verify-multiwindow-runtime.cjs [--app-root <Mac .app or Windows application directory>] [--output <evidence directory>]';
const args = process.argv.slice(2);
if (args.includes('--help')) { console.log(usage); process.exit(0); }
const options = {};
for (let index = 0; index < args.length; index += 2) {
  assert(['--app-root', '--output'].includes(args[index]) && args[index + 1] && !args[index + 1].startsWith('--'), usage);
  assert(!options[args[index]], `Duplicate option: ${args[index]}`);
  options[args[index]] = args[index + 1];
}
assert(Number(process.versions.node.split('.')[0]) >= 22, 'This check requires Node.js 22 or newer');
assert(['darwin', 'win32'].includes(process.platform), 'Run on macOS or Windows with that platform’s Electron application');
const appRoot = options['--app-root'] ? path.resolve(options['--app-root']) : null;
const executable = appRoot ? path.join(appRoot, process.platform === 'darwin' ? 'Contents/MacOS/MD Duck' : 'MD Duck.exe') : require('electron');
const appArgs = appRoot ? [] : [repoRoot];
const appFile = appRoot ? path.join(appRoot, process.platform === 'darwin' ? 'Contents/Resources/app.asar' : 'resources/app.asar') : path.join(repoRoot, 'out/main/index.js');
const evidenceRoot = path.resolve(options['--output'] || path.join(repoRoot, 'verification/v02-multiwindow/runtime'));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const quoted = value => JSON.stringify(value);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const digest = async file => hash(await fs.readFile(file));
let run, temporary, profile, launchCount = 0;
const report = { platform: process.platform, mode: appRoot ? 'packaged' : 'local-build', appRoot, executable, appFile,
  isolatedProfile: true, rendererNetworkBlocked: true, startedAt: new Date().toISOString(), checks: [], screenshots: [], launchLogs: [], paidAIRequests: 0, agentTasksStarted: 0 };

async function buildDigest() {
  if (appRoot) return digest(appFile);
  const out = path.join(repoRoot, 'out');
  const entries = [];
  async function visit(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile()) entries.push(`${path.relative(out, file)}:${await digest(file)}`);
    }
  }
  await visit(out);
  return hash(entries.sort().join('\n'));
}

function environment() {
  const env = { ...process.env, MD_DUCK_PROFILE_DIR: profile, MD_DUCK_STARTUP_CHECK_REPORT: path.join(profile, 'startup-check.json') };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RENDERER_URL;
  delete env.NODE_OPTIONS;
  return env;
}

async function eventually(check, description, milliseconds = 20000) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < milliseconds) {
    try { if (await check()) return; } catch (error) { lastError = error; }
    await wait(100);
  }
  throw Error(`Timed out: ${description}${lastError ? `\n${lastError.stack || lastError}` : ''}`);
}

async function launch() {
  const launchLog = path.join(run, `launch-${++launchCount}.log`);
  report.launchLogs.push(launchLog);
  const child = spawn(executable, [...appArgs, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run'],
  { env: environment(), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', exited = null, spawnError, port;
  child.stdout.on('data', value => { output += value; });
  child.stderr.on('data', value => { output += value; });
  child.once('error', error => { spawnError = error; });
  const ended = new Promise(resolve => child.once('exit', (code, signal) => { exited = { code, signal }; resolve(); }));
  const clients = new Map();

  async function targets() {
    if (!port) return [];
    const found = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) }).then(response => response.json()).catch(() => []);
    return found.filter(target => target.type === 'page' && target.url.startsWith('file:') &&
      (appRoot ? target.url.includes('app.asar') : target.url.includes('/out/renderer/')));
  }

  async function client(target) {
    if (clients.has(target.id)) return clients.get(target.id);
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    const pending = new Map();
    const imageResponses = new Map();
    let sequence = 0;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Timed out connecting to isolated renderer')), 15000);
      socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
      socket.addEventListener('error', error => { clearTimeout(timeout); reject(error); }, { once: true });
    });
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Network.responseReceived') imageResponses.set(message.params.response.url, message.params.response.status);
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id); clearTimeout(entry.timeout);
      if (message.error) entry.reject(Error(JSON.stringify(message.error))); else entry.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const entry of pending.values()) { clearTimeout(entry.timeout); entry.reject(Error('Isolated renderer closed')); }
      pending.clear();
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) return reject(Error('Isolated renderer is not connected'));
      const id = ++sequence;
      const timeout = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); }, 20000);
      pending.set(id, { resolve, reject, timeout }); socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const poll = async (expression, description) => {
      try { await eventually(() => evaluate(expression), description); } catch (error) {
        const body = await evaluate('document.body.innerText.slice(0,4500)').catch(() => '(renderer unavailable)');
        throw Error(`${error.message}\n${body}`);
      }
    };
    const capture = async name => {
      const file = path.join(run, `${name}.png`);
      const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      await fs.writeFile(file, Buffer.from(data, 'base64')); report.screenshots.push(file);
    };
    const click = selector => evaluate(`(() => {const element=document.querySelector(${quoted(selector)});if(!element)throw Error('Missing control: '+${quoted(selector)});element.click()})()`);
    const state = () => evaluate('window.api.getState()');
    const imageStatus = async original => {
      const url = new URL(original); url.searchParams.set('v', String(Date.now()));
      imageResponses.delete(url.href);
      // Images are allowed by img-src; fetch deliberately is not allowed by
      // connect-src. Observe the real image request without weakening that CSP.
      const decoded = await evaluate(`new Promise(resolve=>{const img=new Image();img.onload=()=>resolve({loaded:true,width:img.naturalWidth});img.onerror=()=>resolve({loaded:false,width:0});img.src=${quoted(url.href)}})`);
      await eventually(() => imageResponses.has(url.href), 'local image protocol response');
      return { status: imageResponses.get(url.href), ...decoded };
    };
    const reload = async () => {
      // Page.reload acknowledges before the previous renderer document is gone.
      // A toolbar left in that document is not evidence that the new UI is ready.
      const token = crypto.randomUUID();
      await evaluate(`window.__runtimeReloadToken=${quoted(token)}`);
      await send('Page.reload');
      await poll(`window.__runtimeReloadToken!==${quoted(token)}&&!!window.api&&!!document.querySelector('.space-switch-trigger, .welcome-spaces')`, 'new renderer document after reload');
      await state();
    };
    const close = async () => {
      await send('Page.close').catch(error => { if (!/closed|not connected/.test(error.message)) throw error; });
      await eventually(async () => !(await targets()).some(item => item.id === target.id), 'reader window closes');
      socket.close(); clients.delete(target.id);
    };
    await send('Runtime.enable'); await send('Page.enable');
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
    const motion = reduced => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
    const escape = async () => {
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    };
    const result = { targetId: target.id, send, evaluate, poll, click, capture, state, imageStatus, reload, close, motion, escape, disconnect: () => socket.close() };
    clients.set(target.id, result);
    await poll('!!window.api', 'isolated preload API');
    await state();
    return result;
  }

  async function stop() {
    for (const value of clients.values()) value.disconnect();
    clients.clear();
    if (!exited && child.pid) {
      child.kill('SIGTERM');
      await Promise.race([ended, wait(5000)]);
      if (!exited) { child.kill('SIGKILL'); await Promise.race([ended, wait(5000)]); }
      assert(exited, 'The isolated Electron process did not exit');
    }
    await fs.writeFile(launchLog, output);
  }

  try {
    await eventually(async () => {
      if (spawnError) throw spawnError;
      if (exited) throw Error(`Isolated application exited: ${JSON.stringify(exited)}\n${output}`);
      port = output.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//)?.[1];
      return !!port && (await targets()).length > 0;
    }, 'isolated Electron renderer', 40000);
    const first = await client((await targets())[0]);
    await first.poll("!!document.querySelector('.space-switch-trigger, .welcome-spaces')", 'initial reader or recoverable space overview');
    report.rendererUrl = await first.evaluate('location.href');
    return { first, targets, client, stop };
  } catch (error) { await stop(); throw error; }
}
async function createdClient(application, action) {
  const before = new Set((await application.targets()).map(item => item.id));
  await action();
  await eventually(async () => (await application.targets()).some(item => !before.has(item.id)), 'new isolated reader window');
  const target = (await application.targets()).find(item => !before.has(item.id));
  const client = await application.client(target);
  await client.poll("!!document.querySelector('.topbar, .welcome')", 'new window renders');
  return client;
}
async function openDocument(client, file, title) {
  const opened = await client.evaluate(`window.api.openDoc(${quoted(file)})`);
  await client.reload();
  await client.poll(`document.querySelector('.reader')?.textContent.includes(${quoted(title)})`, `render ${title}`);
  assert.equal((await client.state()).openPath, file);
  return opened;
}
async function snapshot() { return JSON.parse(await fs.readFile(path.join(profile, 'reader-windows.json'), 'utf8')); }
async function anchor(client, key) {
  await client.send('Page.bringToFront');
  await client.evaluate(`(()=>{const root=document.querySelector('.scroll'),block=document.querySelector('[data-key="${key}"][data-lang="source"]');root.scrollTop+=block.getBoundingClientRect().top-root.getBoundingClientRect().top-12})()`);
  await client.poll(`window.api.getState().then(state=>state.scroll[state.openPath]===${quoted(key)})`, `persist independent passage ${key}`);
}
async function traceRecords() {
  const files = (await fs.readdir(profile)).filter(name => /^spaces-runtime-trace-\d+\.jsonl$/.test(name));
  return (await Promise.all(files.map(async name => (await fs.readFile(path.join(profile,name),'utf8')).trim().split('\n').filter(Boolean).map(line=>JSON.parse(line))))).flat();
}
async function main() {
  await fs.mkdir(evidenceRoot, {recursive:true});
  run = await fs.mkdtemp(path.join(evidenceRoot,'run-'));
  temporary = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(),'mdduck-multiwindow-')));
  profile = path.join(temporary,'profile');
  const library = path.join(temporary,'Multiwindow fixtures'), looseFolder = path.join(temporary,'Loose drafts');
  const source = path.join(library,'01-alpha.md'), second = path.join(library,'02-beta.md');
  const loose = path.join(looseFolder,'loose.md');
  const article = name => `<!-- block:title -->\n# ${name} reader window\n\n` + Array.from({length:26},(_,index)=>`<!-- block:p${index} -->\nParagraph ${index} is a stable passage for ${name}. ` + 'The article remains in its local folder while each window keeps its own reading position. '.repeat(4)).join('\n\n')+'\n';
  const chinese = name => `<!-- block:title -->\n# ${name} 阅读窗口\n\n` + Array.from({length:26},(_,index)=>`<!-- block:p${index} -->\n第 ${index} 段保留自己的位置，窗口之间的阅读布局互不影响。`.repeat(1)).join('\n\n')+'\n';
  const sources = new Map([[source,article('Alpha')],[source.replace('.md','.zh.md'),chinese('甲')],[second,article('Beta')],[second.replace('.md','.zh.md'),chinese('乙')],[loose,'# Loose temporary article\n\nA temporary article stays outside the space registry until explicitly added.\n']]);
  let application, clients = [];
  try {
    await fs.access(executable); await fs.access(appFile);
    report.buildSha256 = await buildDigest();
    await fs.mkdir(profile,{recursive:true});
    for (const [file, content] of sources) { await fs.mkdir(path.dirname(file),{recursive:true}); await fs.writeFile(file,content); }
    const settings = {root:library,openPath:source,scroll:{},openRouterKey:null,prefs:{ui:'en',fontSize:18,mode:'source',bilingualLayout:'parallel',sidebar:true,sidebarTab:'files',librarySort:'name-asc',voice:'af_heart',speed:1,model:'openai/gpt-4o-mini'}};
    await fs.writeFile(path.join(profile,'settings.json'),JSON.stringify(settings,null,2));
    application = await launch();
    const first = application.first; clients.push(first);
    await first.poll("document.querySelector('.reader')?.textContent.includes('Alpha reader window')",'first isolated article');
    const initial = await first.state(), spaceId = initial.activeSpaceId;
    assert(spaceId && initial.root===library && initial.hasKey===false, JSON.stringify({spaceId,root:initial.root,expectedRoot:library,hasKey:initial.hasKey}));
    const registryBefore = await first.evaluate('window.api.listSpaces()');
    const secondWindow = await createdClient(application,()=>first.evaluate(`window.api.openDocInNewWindow(${quoted(source)})`)); clients.push(secondWindow);
    await secondWindow.poll("document.querySelector('.reader')?.textContent.includes('Alpha reader window')",'second window shares the space');
    assert.equal((await secondWindow.state()).activeSpaceId,spaceId);
    const removal = await first.evaluate(`window.api.removeSpace(${quoted(spaceId)}).then(()=>({removed:true})).catch(error=>({error:String(error)}))`);
    assert.match(removal.error || '',/ERR_SPACE_WINDOW_OPEN/,'Removing a space open in another window must be refused');
    assert.equal((await first.evaluate('window.api.listSpaces()')).length,registryBefore.length);
    report.checks.push('Opening the same article in a new window binds the same space; removing that shared space is safely refused');

    for (const client of [first,secondWindow]) await client.evaluate('window.__reviewEvents=[];window.__offReview=window.api.onReview(event=>window.__reviewEvents.push(event))');
    const opened = await first.evaluate(`window.api.openDoc(${quoted(source)})`);
    const note = {id:crypto.randomUUID(),blockId:'p1',blockKey:'id:p1',quote:'Paragraph 1 is a stable passage for Alpha.',quoteLang:'source',comment:'Shared review from the first window.',status:'open',createdAt:new Date().toISOString()};
    const word = {id:crypto.randomUUID(),word:'passage',key:'passage',sentence:'Paragraph 1 is a stable passage for Alpha.',meaning:'段落',blockId:'p1',blockKey:'id:p1',createdAt:new Date().toISOString()};
    await first.evaluate(`window.api.saveNote(${quoted(source)},${quoted(note)},${quoted(opened.documentId)})`);
    await secondWindow.poll(`window.__reviewEvents.some(event=>event.sourcePath===${quoted(source)}&&event.notes.some(note=>note.id===${quoted(note.id)}))`,'note reaches other window');
    await secondWindow.click('.topbar .panel-toggle');
    await secondWindow.poll("document.querySelector('.work-drawer')?.textContent.includes('Shared review from the first window.')",'shared annotation renders without reload');
    await secondWindow.click('.work-drawer-close');
    await first.evaluate(`window.api.saveWord(${quoted(source)},${quoted(word)},${quoted(opened.documentId)})`);
    await secondWindow.poll(`window.__reviewEvents.some(event=>event.sourcePath===${quoted(source)}&&event.words.some(word=>word.id===${quoted(word.id)}))`,'saved vocabulary reaches other window');
    // Enter two different drafts through the real editor, then try the stale save.
    for (const client of [first,secondWindow]) {
      await client.send('Page.bringToFront');
      await client.click('.topbar .panel-toggle');
      await client.poll("!!document.querySelector('.note .foot button[aria-label=\"Edit note\"]')",'editable shared note');
      await client.click('.note .foot button[aria-label="Edit note"]');
      await client.poll("!!document.querySelector('#note-editor-comment')",'real note editor');
    }
    const firstComment='First window revision saved from the real editor.';
    const secondDraft='Second window draft must survive stale edit conflict.';
    for (const [client,text] of [[first,firstComment],[secondWindow,secondDraft]]) {
      await client.send('Page.bringToFront');
      // Background window activation can collapse an earlier selection. Keep
      // focus on this test target until the native text event reaches React.
      await client.send('Emulation.setFocusEmulationEnabled',{enabled:true});
      try {
        await client.poll("document.hasFocus()", 'editor window is focused');
        await client.evaluate("const field=document.querySelector('#note-editor-comment');field.focus();field.select()");
        await client.poll("document.activeElement?.id==='note-editor-comment' && document.activeElement.selectionStart===0 && document.activeElement.selectionEnd===document.activeElement.value.length", 'whole previous comment selected');
        await client.send('Input.insertText',{text});
        await client.poll(`document.querySelector('#note-editor-comment')?.value===${quoted(text)}`,'native editor input reaches React');
      } finally {
        await client.send('Emulation.setFocusEmulationEnabled',{enabled:false});
      }
    }
    await first.send('Page.bringToFront');
    await first.click('.note-editor .actions .primary');
    await first.poll("!document.querySelector('.note-editor')",'first editor successfully saves');
    await secondWindow.poll(`document.querySelector('#note-editor-comment')?.value===${quoted(secondDraft)}`,'remote review and draft broadcasts preserve the second editor text');
    await secondWindow.send('Page.bringToFront');
    await secondWindow.click('.note-editor .actions .primary');
    await secondWindow.poll(`document.querySelector('.note-editor-conflict blockquote')?.textContent===${quoted(firstComment)}`,'stale note save shows latest saved comment for comparison');
    assert.equal(await secondWindow.evaluate("document.querySelector('#note-editor-comment').value"),secondDraft);
    assert(await secondWindow.evaluate("document.querySelector('.note-editor .actions .primary').disabled"),'Saving is blocked until the latest comment is explicitly compared');
    const storedReview=await secondWindow.evaluate(`window.api.getNotes(${quoted(source)})`);
    assert.equal(storedReview.notes.find(item=>item.id===note.id).comment,firstComment,'A stale edit must never overwrite the current saved review');
    assert(storedReview.words.some(item=>item.id===word.id),'Vocabulary survives concurrent review edits');
    await secondWindow.capture('06-note-conflict-preserves-draft');
    await secondWindow.reload();
    await secondWindow.click('.topbar .panel-toggle');
    await secondWindow.poll(`Array.from(document.querySelectorAll('.draft-comment')).some(element=>element.textContent===${quoted(secondDraft)})`,'unsaved second draft survives renderer reload');
    await secondWindow.evaluate(`Array.from(document.querySelectorAll('.draft-card')).find(card=>card.querySelector('.draft-comment')?.textContent===${quoted(secondDraft)}).querySelector('.draft-resume').click()`);
    await secondWindow.poll(`document.querySelector('#note-editor-comment')?.value===${quoted(secondDraft)}`,'preserved conflicting draft can be resumed');
    await secondWindow.click('.note-editor .head button[aria-label="Close"]');
    await secondWindow.click('.work-drawer-close');
    await first.click('.work-drawer-close');
    report.checks.push('Two real note editors preserve different drafts; stale save is rejected with the latest comment shown, the saved review and word remain intact, and the conflicting draft survives reload and resumes');
    sources.set(source,sources.get(source)+'\n<!-- block:external -->\nExternalWatcherUpdate is visible in both readers.\n');
    await fs.writeFile(source,sources.get(source));
    for (const client of [first,secondWindow]) await client.poll("document.querySelector('.reader')?.textContent.includes('ExternalWatcherUpdate')",'external edit broadcasts to both readers');
    report.checks.push('A saved note, saved word and real external Markdown write broadcast to both same-article windows without reopening');

    await openDocument(first,second,'Beta reader window');
    assert.equal((await secondWindow.state()).openPath,source);
    await openDocument(first,source,'Alpha reader window');
    const back = await first.evaluate("window.api.navigateHistory('back')"); assert.equal(back.openPath,second);
    await first.reload(); await first.poll("document.querySelector('.reader')?.textContent.includes('Beta reader window')",'back navigation renders prior article');
    assert.equal((await secondWindow.state()).openPath,source);
    const forward = await first.evaluate("window.api.navigateHistory('forward')"); assert.equal(forward.openPath,source);
    await first.reload(); await first.poll("document.querySelector('.reader')?.textContent.includes('Alpha reader window')",'forward navigation restores article');
    report.checks.push('Back/forward article history belongs to its reader and never navigates another window');

    const blank = await createdClient(application,()=>first.evaluate('window.api.newWindow()')); clients.push(blank);
    const empty = await blank.state(); assert.equal(empty.openPath,null); assert.equal(empty.root,null); assert.equal(empty.library.length,0);
    assert.equal((await blank.evaluate('window.api.listSpaces()')).length,registryBefore.length);
    const temporaryWindow = await createdClient(application,()=>blank.evaluate(`window.api.openPath(${quoted(loose)})`)); clients.push(temporaryWindow);
    await blank.close(); clients = clients.filter(client=>client!==blank);
    await temporaryWindow.poll("document.querySelector('.reader')?.textContent.includes('Loose temporary article')",'standalone file renders as temporary reader');
    const temporaryState = await temporaryWindow.state(); assert.equal(temporaryState.temporaryFile,loose); assert.equal(temporaryState.activeSpaceId,null);
    assert.equal((await temporaryWindow.evaluate('window.api.listSpaces()')).length,registryBefore.length,'Opening a loose file must not register its folder');
    await temporaryWindow.capture('01-temporary-file');
    const promoted = await temporaryWindow.evaluate('window.api.addTemporaryFolder()');
    assert(promoted?.state.activeSpaceId); assert.equal(promoted.state.openPath,loose);
    assert.equal((await temporaryWindow.evaluate('window.api.listSpaces()')).length,registryBefore.length+1,'Explicit add action alone promotes the temporary folder');
    await temporaryWindow.close(); clients = clients.filter(client=>client!==temporaryWindow);
    report.checks.push('New Window starts blank; a standalone Markdown file stays temporary; Add temporary folder explicitly promotes it without moving the file');

    await openDocument(secondWindow,second,'Beta reader window');
    await first.evaluate("window.api.setPrefs({mode:'source',sidebar:true,sidebarTab:'files',bilingualLayout:'parallel'})"); await first.reload();
    await secondWindow.evaluate("window.api.setPrefs({mode:'bilingual',sidebar:false,sidebarTab:'outline',bilingualLayout:'interleaved'})"); await secondWindow.reload();
    await first.poll("document.querySelector('.reader')?.textContent.includes('Alpha reader window')",'first reader ready for position');
    await secondWindow.poll("!!document.querySelector('.pairs.layout-interleaved')",'second reader has independent bilingual layout');
    await anchor(first,'id:p8'); await anchor(secondWindow,'id:p15');
    const firstState = await first.state(), secondState = await secondWindow.state();
    assert.equal(firstState.openPath,source); assert.equal(secondState.openPath,second);
    assert.equal(firstState.prefs.sidebar,true); assert.equal(secondState.prefs.sidebar,false);
    assert.equal(firstState.prefs.sidebarTab,'files'); assert.equal(secondState.prefs.sidebarTab,'outline');
    assert.equal(firstState.prefs.mode,'source'); assert.equal(secondState.prefs.mode,'bilingual');
    assert.equal(firstState.scroll[source],'id:p8'); assert.equal(secondState.scroll[second],'id:p15');
    await first.capture('02-first-independent-reader'); await secondWindow.capture('03-second-independent-reader');
    await eventually(async()=>{const saved=await snapshot();return saved.windows.length===2&&saved.windows.some(window=>window.openPath===source&&window.scroll[source]==='id:p8'&&window.prefs.sidebar===true)&&saved.windows.some(window=>window.openPath===second&&window.scroll[second]==='id:p15'&&window.prefs.sidebar===false)},'two independent windows reach atomic restore file');
    report.beforeRestart = await snapshot();
    const traces = await traceRecords();
    const created = traces.filter(item=>item.event==='window-created');
    const titles = traces.filter(item=>item.event==='window-title');
    assert(created.length>=3,'Native window creation geometry is traced in the isolated profile');
    assert(titles.some(item=>item.detail?.title.includes('Alpha reader window'))&&titles.some(item=>item.detail?.title.includes('Beta reader window')),'Native window titles identify their actual article');
    if(process.platform==='darwin') assert(created.every(item=>item.detail.tabbingIdentifier==='md-duck-reader'),'Native macOS windows share a tabbing identifier');
    for(const item of report.beforeRestart.windows) assert(item.bounds.width>0&&item.bounds.height>0&&Number.isFinite(item.bounds.x)&&Number.isFinite(item.bounds.y));
    report.nativeWindows = {created,titles:titles.slice(-16)};
    report.checks.push('Two readers keep independent current article, sidebar, bilingual layout and scroll anchor; native titles and persistable window geometry are verified');

    await application.stop(); application=null; clients=[];
    report.restartMethod='SIGTERM after observing a completed window-state save; interruption recovery, not a graceful-quit test';
    application=await launch();
    await eventually(async()=> (await application.targets()).length===2,'restore two persisted readers after process restart');
    clients=await Promise.all((await application.targets()).map(target=>application.client(target)));
    const restored=await Promise.all(clients.map(async client=>({client,state:await client.state()})));
    const alpha=restored.find(item=>item.state.openPath===source),beta=restored.find(item=>item.state.openPath===second);
    assert(alpha&&beta,'Each window restores its own article');
    assert.equal(alpha.state.activeSpaceId,spaceId);assert.equal(beta.state.activeSpaceId,spaceId);
    assert.equal(alpha.state.prefs.sidebar,true);assert.equal(beta.state.prefs.sidebar,false);
    assert.equal(alpha.state.prefs.sidebarTab,'files');assert.equal(beta.state.prefs.sidebarTab,'outline');
    assert.equal(alpha.state.prefs.mode,'source');assert.equal(beta.state.prefs.mode,'bilingual');
    assert.equal(beta.state.prefs.bilingualLayout,'interleaved');
    for(const [item,key] of [[alpha,'id:p8'],[beta,'id:p15']]) {
      await item.client.poll(`!!document.querySelector('[data-key="${key}"][data-lang="source"]')`,'restored article text');
      await item.client.poll(`(()=>{const root=document.querySelector('.scroll'),block=document.querySelector('[data-key="${key}"][data-lang="source"]');return root.scrollTop>0&&Math.abs(block.getBoundingClientRect().top-root.getBoundingClientRect().top)<45})()`,'restored reading anchor remains visible');
    }
    await alpha.client.capture('04-restored-first-reader');await beta.client.capture('05-restored-second-reader');
    report.afterRestart=await snapshot();
    for(const before of report.beforeRestart.windows) {
      const after=report.afterRestart.windows.find(window=>window.id===before.id);
      assert(after,'Restored windows retain their stable identity');
      assert.deepEqual(after.bounds,before.bounds,'Window geometry survives the restart on the same displays');
      assert.deepEqual(after.history,before.history,'Each reader history survives restart');
    }
    report.checks.push('Process restart restores exactly two windows for the same space, with their own article, sidebar, bilingual layout and actual on-screen passage');
    for(const [file,content]of sources)assert.equal(await fs.readFile(file,'utf8'),content,`Unexpected source mutation: ${file}`);
    assert.equal(await buildDigest(),report.buildSha256,'The tested build must not change during verification');
    report.passed=true;
  } catch(error) {
    report.passed=false;report.error=error.stack||String(error);
    report.failureStates=await Promise.all(clients.map(client=>client.state().catch(()=>null)));
    report.failureWindows=await snapshot().catch(()=>null);
    report.failureTraces=await traceRecords().catch(()=>[]);
    for(let index=0;index<clients.length;index++)await clients[index].capture(`failure-${index}`).catch(()=>{});
    throw error;
  } finally {
    if(application)await application.stop();
    report.finishedAt=new Date().toISOString();
    await fs.writeFile(path.join(run,'report.json'),JSON.stringify(report,null,2));
    await fs.rm(temporary,{recursive:true,force:true});
    console.log(`Multiwindow runtime evidence: ${path.join(run,'report.json')}`);
  }
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
