#!/usr/bin/env node
'use strict';

// Electron integration check. Every settings, review and article write is confined
// to a fresh temporary profile; this never opens the normal user profile.
const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { extractFile } = require('@electron/asar');

const repoRoot = path.resolve(__dirname, '..');
const usage = 'Usage: node scripts/verify-bilingual-runtime.cjs [--app-root <Mac .app or Windows application directory>] [--output <evidence directory>]';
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
const evidenceRoot = path.resolve(options['--output'] || path.join(repoRoot, 'verification/v02-upgrade/runtime'));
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

async function key(client, key, code, modifiers = 0, virtualKey) {
  const params = { key, code, modifiers, ...(virtualKey ? { windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey } : {}) };
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', ...params });
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
}
async function command(client, letter) {
  await client.evaluate('document.activeElement?.blur()');
  await key(client, letter, `Key${letter.toUpperCase()}`, process.platform === 'darwin' ? 4 : 2, letter.toUpperCase().charCodeAt(0));
}
async function fill(client, selector, value) {
  await client.evaluate(`(() => { const input=document.querySelector(${quoted(selector)});if(!input)throw Error('Missing field');input.focus();input.select(); })()`);
  await client.send('Input.insertText', { text: value });
  await client.poll(`document.querySelector(${quoted(selector)})?.value===${quoted(value)}`, `fill ${selector}`);
}
async function clickText(client, selector, text) {
  await client.evaluate(`(() => {const item=[...document.querySelectorAll(${quoted(selector)})].find(item=>item.textContent.trim()===${quoted(text)});if(!item||item.disabled)throw Error('Missing enabled control '+${quoted(text)});item.click()})()`);
}
async function openArticle(client, source, title) {
  await client.evaluate(`(() => {const item=[...document.querySelectorAll('.library-article-open')].find(item=>item.title.split(String.fromCharCode(10)).includes(${quoted(source)}));if(!item)throw Error('Missing article button');item.click()})()`);
  await client.poll(`document.querySelector('.reader')?.textContent.includes(${quoted(title)})&&!document.querySelector('.space-opening')`, `read ${title}`);
  await client.poll(`window.api.getState().then(state=>state.openPath===${quoted(source)})`, 'open path agrees with renderer');
}
async function dragAcrossParagraphs(client) {
  await client.evaluate(`(() => { const root=document.querySelector('.scroll');root.scrollTop=0;document.querySelector('[data-key="id:p1"][data-lang="source"]').scrollIntoView({block:'center'});window.getSelection().removeAllRanges()})()`);
  await client.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const points = await client.evaluate(`(() => {
    const host=key=>document.querySelector('[data-key="'+key+'"][data-lang="source"] [data-note-text]');
    const point=(root,last)=>{ const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),nodes=[];let node;while(node=walker.nextNode())if(node.textContent.length)nodes.push(node);node=last?nodes.at(-1):nodes[0];const range=document.createRange();range.setStart(node,last?node.length-1:0);range.setEnd(node,last?node.length:1);const box=range.getBoundingClientRect();return{x:last?box.right-0.2:box.left+0.2,y:(box.top+box.bottom)/2}; };
    return {from:point(host('id:p1'),false),to:point(host('id:p2'),true)};
  })()`);
  assert(points.from.y > 0 && points.to.y > points.from.y, 'Both real text endpoints must be on screen');
  await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...points.from, button: 'left', buttons: 1, clickCount: 1 });
  for (let index = 1; index <= 12; index++) await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: points.from.x + (points.to.x - points.from.x) * index / 12, y: points.from.y + (points.to.y - points.from.y) * index / 12, button: 'left', buttons: 1 });
  await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...points.to, button: 'left', buttons: 0, clickCount: 1 });
  const selected = await client.evaluate('window.getSelection()?.toString()');
  assert(selected.includes('AlphaNeedle') && selected.includes('second paragraph'), `Native drag must span both paragraphs, got ${selected}`);
  await client.poll("!!document.querySelector('.selection-menu')", 'native cross-paragraph selection opens annotation popover');
  await client.capture('01-native-cross-paragraph-selection');
}
async function main() {
  await fs.mkdir(evidenceRoot, { recursive: true });
  run = await fs.mkdtemp(path.join(evidenceRoot, 'run-')); report.run = run;
  temporary = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'md-duck-bilingual-runtime-')));
  profile = path.join(temporary, 'isolated-profile');
  const library = path.join(temporary, 'Bilingual review fixtures');
  const other = path.join(temporary, 'Other test space');
  const source = path.join(library, '01-alpha.md'), translation = path.join(library, '01-alpha.zh.md'), second = path.join(library, '02-beta.md'), secondZh = path.join(library, '02-beta.zh.md');
  const independent = path.join(library, '03-independent.md'), independentZh = path.join(library, '03-independent.zh.md');
  const text = '<!-- block:title -->\n# Alpha review article\n\n<!-- block:p1 -->\nAlphaNeedle introduces **structured review** across original local files.\n\n<!-- block:p2 -->\nThe second paragraph keeps its own anchor and a clear review sentence.\n\n<!-- block:p3 -->\nThis third paragraph is reserved for a small local wording edit.\n';
  const chinese = '<!-- block:title -->\n# 甲篇审稿演示\n\n<!-- block:p1 -->\nAlphaNeedle 展示如何审阅本地原稿。\n\n<!-- block:p2 -->\n第二段保留自己的锚点，方便跨段批注。\n\n<!-- block:p3 -->\n第三段用于微调文字。\n';
  const sources = new Map([[source, text], [translation, chinese], [second, text.replaceAll('Alpha', 'Beta').replaceAll('alpha', 'beta')], [secondZh, chinese.replaceAll('Alpha', 'Beta').replaceAll('甲', '乙')],
    [independent, '# Independent reading\n\n' + Array.from({ length: 20 }, (_, index) => `A source-only passage ${index} for independent column scrolling. ` + 'The source is much longer. '.repeat(6)).join('\n\n')],
    [independentZh, Array.from({ length: 3 }, (_, index) => '```text\n' + `中文独立内容 ${index}\n`.repeat(12) + '```').join('\n\n')],
    [path.join(other, 'article.md'), '# Other space article\n\nAn isolated second project.']]);
  let application, client;
  try {
    await fs.access(executable); await fs.access(appFile);
    report.buildSha256 = await buildDigest(); report.appSha256 = await digest(appFile);
    await fs.mkdir(profile, { recursive: true });
    for (const [file, content] of sources) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, content); }
    const settings = { root: library, openPath: source, scroll: {}, openRouterKey: null, prefs: { ui: 'en', fontSize: 18, mode: 'source', bilingualLayout: 'parallel', sidebar: true, sidebarTab: 'files', librarySort: 'name-asc', voice: 'af_heart', speed: 1, model: 'openai/gpt-4o-mini' } };
    await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify(settings, null, 2));
    application = await launch(); client = application.first;
    await client.poll("document.querySelector('.reader')?.textContent.includes('AlphaNeedle')", 'fixture article loads');
    const initial = await client.state(), firstSpace = initial.activeSpaceId;
    assert.equal(initial.root, library); assert.equal(initial.hasKey, false, 'Isolated profile must have no AI key');
    const initialVersion = (await client.evaluate(`window.api.openDoc(${quoted(source)})`)).assetVersion;
    await dragAcrossParagraphs(client);
    await clickText(client, '.selection-menu button', 'Note');
    await client.poll("!!document.querySelector('.selection-popover textarea')", 'cross-paragraph note form');
    const comment = 'Explain the connection between these two paragraphs.';
    await fill(client, '.selection-popover textarea', comment);
    await client.capture('02-cross-paragraph-note-draft');
    await clickText(client, '.selection-popover button', 'Save note');
    await client.poll("!document.querySelector('.selection-popover')&&!!document.querySelector('.review-notes')", 'annotation saved');
    const reviewPath = path.join(library, '.review', 'documents', `${hash(path.basename(source))}.json`);
    await eventually(async () => { const data=JSON.parse(await fs.readFile(reviewPath,'utf8'));return data.notes.some(note=>note.comment===comment); }, 'note reaches isolated document sidecar');
    const savedReview = JSON.parse(await fs.readFile(reviewPath, 'utf8'));
    const note = savedReview.notes.find(note => note.comment === comment);
    assert.equal(note.quoteRange.length, 2, 'Cross-paragraph note must persist both fragments');
    assert.deepEqual(note.quoteRange.map(fragment => fragment.blockId), ['p1', 'p2']);
    assert(note.quoteRange.every(fragment => fragment.quote && fragment.quoteAnchor && fragment.quoteAnchor.end > fragment.quoteAnchor.start));
    assert.equal(await client.evaluate("document.querySelectorAll('[data-lang=source] .note-dot').length"), 2, 'Both article paragraphs must show their shared annotation');
    await client.capture('03-saved-note-and-two-anchors');
    report.checks.push('Real Chromium mouse drag spans inline markup and two paragraphs; popover → note form → save persists both anchored fragments and paints both note indicators');

    // Opening the task draft is intentionally the last action: never press its submit button.
    await client.click('.notes-ai-action button');
    await client.poll("document.querySelector('#codex-task-prompt')?.value.includes('Explain the connection')", 'notes populate an AI draft');
    const prompt = await client.evaluate("document.querySelector('#codex-task-prompt').value");
    assert(prompt.includes('01-alpha.md') && prompt.includes(note.id) && prompt.includes('p1') && prompt.includes('p2'), 'AI draft must carry article, note identity and both paragraph anchors');
    assert.equal((await client.evaluate(`window.api.getCodexTask(${quoted(firstSpace)})`)).task, null, 'Opening a note-based AI draft must not start a task');
    await client.capture('04-notes-to-ai-draft');
    await client.click('.codex-panel-heading button');
    if (await client.evaluate("!!document.querySelector('.review-notes')")) await client.click('.review-notes .notes-head button[aria-label="Close"]');
    report.checks.push('NotesPanel prepares a scoped AI draft with quotations and block IDs; no CLI task or API generation is started');

    await command(client, 'f');
    await client.poll("!!document.querySelector('.document-find input')", 'Cmd/Ctrl+F opens bilingual article search');
    await fill(client, '.document-find input', 'AlphaNeedle');
    await client.poll("document.querySelector('.document-find output')?.textContent==='1 / 2'", 'find matches both source and translation');
    await openArticle(client, second, 'Beta review article');
    const secondVersion = (await client.evaluate(`window.api.openDoc(${quoted(second)})`)).assetVersion;
    assert.equal(secondVersion, initialVersion, 'Search-switch fixture must retain the same numeric asset version');
    await client.poll("document.querySelector('.document-find output')?.textContent==='0 / 0'", 'changing article clears old search hits even with same asset version');
    await fill(client, '.document-find input', 'BetaNeedle');
    await client.poll("document.querySelector('.document-find output')?.textContent==='1 / 2'", 'new article gets fresh bilingual search hits');
    assert(await client.evaluate("[...CSS.highlights.get('duck-find')].every(range=>range.startContainer.isConnected&&range.toString()==='BetaNeedle')"), 'Find highlights must reference current live text nodes');
    await client.capture('05-bilingual-find-after-document-switch');
    await client.click('.document-find button[aria-label="Close find"]');
    report.checks.push('Cmd/Ctrl+F finds both languages and refreshes native highlight ranges when opening another article with the same asset version');

    await command(client, 'k');
    await client.poll("!!document.querySelector('.quick-switch[open]')", 'Cmd/Ctrl+K opens quick switch');
    await fill(client, '.quick-switch input', 'Alpha review article');
    await key(client, 'Enter', 'Enter', 0, 13);
    await client.poll("!document.querySelector('.quick-switch')&&document.querySelector('.reader')?.textContent.includes('AlphaNeedle')", 'quick switch opens article');
    report.checks.push('Cmd/Ctrl+K searches local article titles and opens the selected article using Enter');

    const marker = '[data-key="id:p3"][data-lang="source"]';
    await client.evaluate(`document.querySelector(${quoted(marker)}).scrollIntoView({block:'center'})`);
    await client.click(`${marker} button[aria-label="Edit paragraph"]`);
    await client.poll("!!document.querySelector('.paragraph-editor textarea:not(:disabled)')", 'inline paragraph editor loads its snapshot');
    const replacement = 'This third paragraph now has clearer local wording after review.';
    await fill(client, '.paragraph-editor textarea', replacement);
    await client.capture('06-local-paragraph-editor');
    await client.click('.paragraph-editor button[type="submit"]');
    await client.poll(`!document.querySelector('.paragraph-editor')&&document.querySelector('.reader')?.textContent.includes(${quoted(replacement)})`, 'paragraph save updates rendered source');
    const edited = await fs.readFile(source, 'utf8');
    assert.equal(edited, text.replace('This third paragraph is reserved for a small local wording edit.', replacement), 'Only the selected paragraph may change; markers and other paragraphs must remain byte-identical');
    assert.equal(await fs.readFile(translation, 'utf8'), chinese, 'Editing source prose must preserve the translation');
    sources.set(source, edited);
    assert.deepEqual(JSON.parse(await fs.readFile(reviewPath, 'utf8')).notes, savedReview.notes, 'Paragraph edit must preserve annotations and quote ranges');
    report.checks.push('Paragraph toolbar opens a real inline editor and atomically saves one paragraph; original block marker, unrelated text, translation and annotations survive');

    await client.evaluate("window.api.setPrefs({mode:'bilingual',bilingualLayout:'parallel'})"); await client.reload();
    for (const layout of ['parallel', 'interleaved', 'reveal']) {
      await client.click('.reading-options > button');
      const label = { parallel: 'Side by side', interleaved: 'Interleaved', reveal: 'Reveal' }[layout];
      await clickText(client, '.reading-layout-options button', label);
      await client.escape();
      await client.poll(`!!document.querySelector('.pairs.layout-${layout}')`, `${layout} bilingual layout`);
      if (layout !== 'reveal') {
        const boxes = await client.evaluate(`(() => {const row=document.querySelector('.pairs .pair');const left=row.querySelector('[data-lang=source]').getBoundingClientRect(),right=row.querySelector('[data-lang=zh]').getBoundingClientRect();return{left:{x:left.x,y:left.y,right:left.right,bottom:left.bottom},right:{x:right.x,y:right.y}}})()`);
        assert(layout === 'parallel' ? boxes.right.x >= boxes.left.right - 2 : boxes.right.y >= boxes.left.bottom - 2, `${layout} must place languages in the expected direction`);
      } else {
        assert.equal(await client.evaluate("document.querySelectorAll('.pair-translation[open]').length"), 0, 'Reveal starts folded');
        await client.evaluate('document.activeElement?.blur()'); await key(client, 't', 'KeyT', 1, 84);
        await client.poll("[...document.querySelectorAll('.pair-translation')].every(item=>item.open)", 'Alt+T reveals all translations');
      }
      await client.capture(`07-layout-${layout}`);
    }
    await openArticle(client, independent, 'Independent reading');
    await client.poll("document.querySelectorAll('.independent-scroll').length===2", 'structurally different translation opens independent columns');
    assert(await client.evaluate("[...document.querySelectorAll('.independent-scroll')].every(item=>item.clientHeight>0&&['auto','scroll'].includes(getComputedStyle(item).overflowY))"), 'Fallback columns must independently scroll');
    await client.capture('08-independent-reading-columns');
    report.checks.push('Three bilingual layouts render real side-by-side, interleaved and reveal positions; Alt+T reveals translations; structurally different documents use independently scrollable columns');

    await client.evaluate(`window.api.openPath(${quoted(other)})`); await client.reload();
    const secondSpace = (await client.state()).activeSpaceId;
    assert.notEqual(secondSpace, firstSpace);
    await command(client, 'k'); await client.poll("!!document.querySelector('.quick-switch[open]')", 'quick switch opens in second space');
    await fill(client, '.quick-switch input', 'Bilingual review fixtures');
    await key(client, 'Enter', 'Enter', 0, 13);
    await client.poll(`window.api.getState().then(value=>value.activeSpaceId===${quoted(firstSpace)})`, 'quick switch activates first space');
    report.checks.push('Quick switch includes named spaces and returns to the chosen project without losing the saved note or paragraph edit');

    for (const [file, content] of sources) assert.equal(await fs.readFile(file, 'utf8'), content, `Unexpected article write: ${file}`);
    assert.equal(await buildDigest(), report.buildSha256, 'The tested build must not change during runtime verification');
    report.sourceDigests = Object.fromEntries(await Promise.all([...sources.keys()].map(async file => [path.relative(temporary, file), await digest(file)])));
    report.nativeSelection = { noteId: note.id, fragmentCount: note.quoteRange.length, blockIds: note.quoteRange.map(value => value.blockId) };
    report.searchVersion = { first: initialVersion, second: secondVersion };
    report.passed = true;
  } catch (error) {
    report.passed = false; report.error = error.stack || String(error);
    if (client) { await client.capture('failure').catch(() => {}); report.failureText = await client.evaluate('document.body.innerText').catch(() => 'Renderer unavailable'); }
    throw error;
  } finally {
    if (application) await application.stop();
    report.finishedAt = new Date().toISOString();
    await fs.writeFile(path.join(run, 'report.json'), JSON.stringify(report, null, 2));
    await fs.rm(temporary, { recursive: true, force: true });
    console.log(`Runtime evidence: ${path.join(run, 'report.json')}`);
  }
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
