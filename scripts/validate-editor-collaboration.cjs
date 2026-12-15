// Actual Vue Text/Markdown components, real Chromium input events and two Y.Docs.
// The transport is controlled: this suite tests editor behavior, not WebSocket IO.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..'), evidence = path.join(root, '.cache/editor-collaboration')
fs.mkdirSync(evidence, { recursive: true })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
    const end = Date.now() + 60000
    while (Date.now() < end) { try { const value = await check(); if (value) return value } catch {} await delay(100) }
    throw Error(`Timed out: ${label}`)
}
async function port() {
    const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const value = server.address().port; await new Promise(resolve => server.close(resolve)); return value
}
function terminate(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else child.kill('SIGTERM')
}
async function main() {
    const vitePort = await port(), debugPort = await port(), output = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite'; import vue from '@vitejs/plugin-vue'; import path from 'node:path';
        const testPage={name:'editor-collaboration-page',configureServer(server){server.middlewares.use('/__test',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body></body></html>')})}};
        const server=await createServer({configFile:false,cacheDir:${JSON.stringify(require('./test-support/test-runtime.cjs').temporaryDirectory('vite'))},plugins:[testPage,vue()],resolve:{alias:{'@':path.resolve('src'),'@muyajs/core':path.resolve('vendor/muya/src/index.ts')}},optimizeDeps:{entries:['scripts/editor-collaboration-cases.ts']},define:{__APP_VERSION__:JSON.stringify('v1.4.2')},server:{host:'127.0.0.1',port:${vitePort},strictPort:true}});await server.listen();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], { cwd: root, windowsHide: true, stdio: ['ignore', output, output] })
    const mainFile = path.join(evidence, 'electron-test.cjs')
    fs.writeFileSync(mainFile, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1000,height:760,webPreferences:{backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__test')});app.on('window-all-closed',()=>app.quit());`)
    let electron, socket
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/__test`)).ok, 'Vite test page')
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
        electron = spawn(require('electron'), [mainFile, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu'], { cwd: root, env, windowsHide: true, stdio: ['ignore', output, output] })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'Chromium editor renderer')
        socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let id = 0; const pending = new Map()
        socket.on('message', bytes => { const value = JSON.parse(bytes), task = pending.get(value.id); if (!task) return; pending.delete(value.id); clearTimeout(task.timer); value.error ? task.reject(Error(value.error.message)) : task.resolve(value.result) })
        const call = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(Error(`CDP timeout: ${method}`)) }, 90000); pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params })) })
        const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value }
        await call('Page.enable'); await call('Runtime.enable')
        await until(() => evaluate('document.readyState === "complete" && location.protocol === "http:"'), 'test document')
        await until(() => evaluate("import('/scripts/editor-collaboration-cases.ts?test=' + Date.now()).then(value => { window.__editorCollab = value; return true })"), 'editor component module')
        const results = []
        for (const kind of ['text', 'markdown']) {
            await evaluate(`__editorCollab.mount('${kind}')`)
            await evaluate('__editorCollab.focusEnd()')
            await call('Input.insertText', { text: '-L' })
            const immediate = await until(async () => { const value = await evaluate('__editorCollab.snapshot()'); return value.left.includes('-L') && value }, `${kind} immediate Y.Text input`)
            console.log(JSON.stringify({ kind, immediate }))
            const merged = await evaluate('__editorCollab.remoteInsert()')
            assert.equal(merged.left, merged.right, `${kind} concurrent input did not converge`)
            assert.ok(merged.left.includes('-L') && merged.left.includes('-R'), `${kind} dropped a concurrent insertion: ${JSON.stringify(merged)}`)
            assert.ok(merged.visible.includes('-L') && merged.visible.includes('-R'), `${kind} editor did not render concurrent text`)
            const undo = await evaluate("__editorCollab.clickHistory('undo')")
            assert.equal(undo.left, 'shared-R', `${kind} undo must preserve remote author text`)
            assert.equal(undo.right, undo.left)
            assert.ok(undo.history.includes('undo'), `${kind} did not use shared UndoManager`)
            assert.equal(undo.visible.trimEnd(), 'shared-R', `${kind} undo did not refresh the actual editor`)
            const redo = await evaluate("__editorCollab.clickHistory('redo')")
            assert.equal(redo.left, merged.left, `${kind} redo lost remote text`)
            assert.equal(redo.right, redo.left)
            await evaluate('__editorCollab.focusEnd()')
            await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'z', code: 'KeyZ', modifiers: 2, windowsVirtualKeyCode: 90 })
            await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'z', code: 'KeyZ', modifiers: 2, windowsVirtualKeyCode: 90 })
            const keyboardUndo = await evaluate('__editorCollab.merge()')
            assert.equal(keyboardUndo.left, 'shared-R', `${kind} Ctrl+Z did not use shared history`)
            await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Z', code: 'KeyZ', modifiers: 10, windowsVirtualKeyCode: 90 })
            await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Z', code: 'KeyZ', modifiers: 10, windowsVirtualKeyCode: 90 })
            const keyboardRedo = await evaluate('__editorCollab.merge()')
            assert.equal(keyboardRedo.left, merged.left, `${kind} Ctrl+Shift+Z did not use shared history`)
            await evaluate(`__editorCollab.mount('${kind}')`)
            await evaluate('__editorCollab.focusEnd(true)')
            await call('Input.insertText', { text: '-L' })
            await delay(100)
            const raced = await evaluate('__editorCollab.merge()')
            assert.ok(raced.beforeRemote?.includes('-L'), `${kind} had not published local input before the next remote microtask`)
            assert.ok(raced.left.includes('-L') && raced.left.includes('-R'), `${kind} input/remote next-frame race lost data: ${JSON.stringify(raced)}`)
            assert.equal(raced.left, raced.right)
            assert.ok(raced.visible.includes('-L') && raced.visible.includes('-R'), `${kind} raced text missing from actual editor`)
            results.push({ kind, immediate: immediate.left, emissionDelayMs: immediate.emissionDelayMs, merged: merged.left, undo: undo.left, redo: redo.left,
                keyboardUndo: keyboardUndo.left, keyboardRedo: keyboardRedo.left, beforeRemoteMicrotask: raced.beforeRemote, nextFrameRace: raced.left })
        }
        await evaluate('__editorCollab.unmount()')
        const result = { passed: true, actualChromiumInput: true, actualVueEditors: true, transport: 'controlled independent Y.Docs', results }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2))
    } finally { socket?.close(); terminate(electron); terminate(vite); fs.closeSync(output) }
}
main().then(() => process.exit(0)).catch(error => { fs.writeFileSync(path.join(evidence, 'failure.txt'), String(error.stack || error)); console.error(error); process.exit(1) })
