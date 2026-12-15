// Mounted Vue components in real Chromium. Uses an isolated test page/profile;
// it neither starts the application backend nor reaches the GitHub API.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..'), evidence = path.join(root, '.cache/product-ui')
fs.mkdirSync(evidence, { recursive: true })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
    const end = Date.now() + 120000
    let lastError
    while (Date.now() < end) { try { const result = await check(); if (result) return result } catch (error) { lastError = error } await delay(100) }
    throw new Error(`Timed out: ${label}${lastError ? ` (${lastError.message})` : ''}`)
}
async function port() {
    const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const number = server.address().port; await new Promise(resolve => server.close(resolve)); return number
}
function terminate(child) {
    if (!child || child.exitCode !== null || !child.pid) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
}
async function main() {
    const vitePort = await port(), debugPort = await port()
    const output = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite'; import vue from '@vitejs/plugin-vue'; import path from 'node:path';
        const testPage={name:'isolated-product-test-page',configureServer(server){server.middlewares.use('/__test',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body></body></html>')})}};
        const server=await createServer({configFile:false,cacheDir:${JSON.stringify(require('./test-support/test-runtime.cjs').temporaryDirectory('vite'))},plugins:[testPage,vue()],resolve:{alias:{'@':path.resolve('src'),'@muyajs/core':path.resolve('vendor/muya/src/index.ts')}},optimizeDeps:{entries:['scripts/product-ui-cases.ts']},define:{__APP_VERSION__:JSON.stringify('v1.4.2')},server:{host:'127.0.0.1',port:${vitePort},strictPort:true}});
        await server.listen(); server.printUrls();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], { cwd: root, windowsHide: true, stdio: ['ignore', output, output] })
    const mainFile = path.join(evidence, 'electron-test.cjs')
    fs.writeFileSync(mainFile, `const {app,BrowserWindow}=require('electron'); app.disableHardwareAcceleration(); let win; app.whenReady().then(()=>{win=new BrowserWindow({show:false,width:1000,height:760,webPreferences:{offscreen:true,backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__test')}); app.on('window-all-closed',()=>app.quit());`)
    let electron, socket
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/__test`)).ok, 'test server')
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
        electron = spawn(require('electron'), [mainFile, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'], { cwd: root, env, windowsHide: true, stdio: ['ignore', output, output] })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'test renderer')
        socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let id = 0; const pending = new Map()
        socket.on('message', bytes => { const value = JSON.parse(bytes); const task = pending.get(value.id); if (!task) return; pending.delete(value.id); clearTimeout(task.timer); value.error ? task.reject(new Error(value.error.message)) : task.resolve(value.result) })
        const call = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id; const timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP ${method} timed out`)) }, 60000); pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params })) })
        await call('Page.enable'); await call('Runtime.enable')
        await call('Page.navigate', { url: `http://127.0.0.1:${vitePort}/__test` })
        await until(async () => {
            const ready = await call('Runtime.evaluate', { expression: 'location.protocol === "http:" && document.readyState === "complete"', returnByValue: true })
            return ready.result?.value
        }, 'test document')
        await delay(250)
        await call('Runtime.evaluate', { expression: "window.__uiRunStatus='import';import('/scripts/product-ui-cases.ts').then(module=>{window.__uiRunStatus='run';return module.run()}).then(result=>{window.__uiResult=result;window.__uiRunStatus='done'}).catch(error=>{window.__uiError=String(error.stack||error);window.__uiRunStatus='failed'})" })
        let lastState
        await until(async () => {
            const state = await call('Runtime.evaluate', { expression: '({status:window.__uiRunStatus,result:window.__uiResult,error:window.__uiError})', returnByValue: true })
            lastState = state.result?.value
            return ['done', 'failed'].includes(lastState?.status)
        }, 'component checks').catch(error => { throw new Error(`${error.message}; last state ${JSON.stringify(lastState)}`) })
        if (lastState.error) throw new Error(lastState.error)
        const result = { result: { value: lastState.result } }
        for (const [locale, theme] of [['zh-CN', 'light'], ['en-US', 'dark']]) {
            const shown = await call('Runtime.evaluate', { expression: `import('/scripts/product-ui-cases.ts').then(module => module.showUpdateSnapshot(${JSON.stringify(locale)}, ${JSON.stringify(theme)}))`, awaitPromise: true, returnByValue: true })
            if (shown.exceptionDetails) throw new Error(shown.exceptionDetails.text)
            await delay(300)
            const shot = await call('Page.captureScreenshot', { format: 'png' })
            fs.writeFileSync(path.join(evidence, `update-${locale}-${theme}.png`), Buffer.from(shot.data, 'base64'))
        }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify({ measuredAt: new Date().toISOString(), passed: true, ...result.result.value }, null, 2))
        fs.rmSync(path.join(evidence, 'failure.txt'), { force: true })
        console.log(JSON.stringify({ passed: true, ...result.result.value }, null, 2))
        // This isolated window has no application state to flush. Its own
        // process tree is terminated in finally; Browser.close may exit before
        // returning its CDP response and otherwise adds an unnecessary timeout.
    } finally {
        socket?.close(); terminate(electron); terminate(vite); fs.closeSync(output)
    }
}
main().then(() => process.exit(0)).catch(error => { fs.writeFileSync(path.join(evidence, 'failure.txt'), String(error.stack || error)); console.error(error); process.exit(1) })
