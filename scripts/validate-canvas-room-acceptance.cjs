// Independent room authorization wiring checks against production composables.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..'), evidence = path.join(root, '.cache/canvas-room-acceptance')
fs.mkdirSync(evidence, { recursive: true })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
    const end = Date.now() + 90000
    while (Date.now() < end) { try { const result = await check(); if (result) return result } catch {} await delay(100) }
    throw Error(`Timed out: ${label}`)
}
async function port() {
    const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const value = server.address().port; await new Promise(resolve => server.close(resolve)); return value
}
function terminate(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
}
async function main() {
    const vitePort = await port(), debugPort = await port(), log = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite';import vue from '@vitejs/plugin-vue';import path from 'node:path';
        const page={name:'room-acceptance-page',configureServer(server){server.middlewares.use('/__test',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body></body></html>')})}};
        const server=await createServer({configFile:false,cacheDir:${JSON.stringify(require('./test-support/test-runtime.cjs').temporaryDirectory('vite'))},plugins:[page,vue()],resolve:{alias:{'@':path.resolve('src'),'@muyajs/core':path.resolve('vendor/muya/src/index.ts')}},optimizeDeps:{entries:['scripts/canvas-room-acceptance-cases.ts']},define:{__APP_VERSION__:JSON.stringify('v1.4.2')},server:{host:'127.0.0.1',port:${vitePort},strictPort:true,watch:{ignored:['**/release/**','**/.cache/**','**/dist/**','**/dist-electron/**']}}});await server.listen();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], { cwd: root, windowsHide: true, stdio: ['ignore', log, log] })
    const mainFile = path.join(evidence, 'electron-test.cjs')
    fs.writeFileSync(mainFile, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1000,height:760,webPreferences:{backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__test')});app.on('window-all-closed',()=>app.quit());`)
    let electron, socket
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/__test`)).ok, 'Vite isolated page')
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
        electron = spawn(require('electron'), [mainFile, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu'], { cwd: root, env, windowsHide: true, stdio: ['ignore', log, log] })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'Chromium room renderer')
        socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let id = 0; const pending = new Map()
        socket.on('message', bytes => { const value = JSON.parse(bytes), task = pending.get(value.id); if (!task) return; pending.delete(value.id); clearTimeout(task.timer); value.error ? task.reject(Error(value.error.message)) : task.resolve(value.result) })
        const call = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(Error(`CDP timeout: ${method}`)) }, 180000); pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params })) })
        const evaluate = async expression => { const value = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (value.exceptionDetails) throw Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text); return value.result.value }
        await call('Runtime.enable'); await call('Page.enable')
        await until(() => evaluate('document.readyState === "complete" && location.protocol === "http:"'), 'room test document')
        await until(() => evaluate("import('/scripts/canvas-room-acceptance-cases.ts?test=' + Date.now()).then(value => { window.__roomAcceptance = value; return true })"), 'production room modules')
        const result = await evaluate('__roomAcceptance.run()')
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
        console.log(JSON.stringify(result, null, 2))
        if (!result.passed) throw Error(`Room acceptance failed: ${result.checks.filter(item => !item.passed).map(item => item.label).join('; ')}`)
    } finally { socket?.close(); terminate(electron); terminate(vite); fs.closeSync(log) }
}
main().then(() => process.exit(0)).catch(error => { fs.writeFileSync(path.join(evidence, 'failure.txt'), String(error.stack || error)); console.error(error); process.exit(1) })
