// Real Electron main/preload and startup HTML/controller. Vue readiness is
// controlled so failed main navigation, slow loading and entry failure can be
// exercised independently of network services or existing user data.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), net = require('node:net')
const assert = require('node:assert/strict'), { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..'), out = path.join(root, '.cache/startup-optimization', `startup-boundaries-${Date.now()}`)
fs.mkdirSync(out, { recursive: true })
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
    const end = Date.now() + 25000
    while (Date.now() < end) { try { const value = await check(); if (value) return value } catch {} await wait(40) }
    throw Error('Timeout: ' + label)
}
async function port() {
    const s = net.createServer(); await new Promise(resolve => s.listen(0, '127.0.0.1', resolve))
    const value = s.address().port; await new Promise(resolve => s.close(resolve)); return value
}
async function main() {
    const vp = await port(), dp = await port(), checks = [], env = { ...process.env, SKIP_BACKEND: 'true', CONSTELLA_STARTUP_TEST: 'true', VITE_DEV_SERVER_URL: `http://127.0.0.1:${vp}` }
    delete env.ELECTRON_RUN_AS_NODE
    const log = fs.openSync(path.join(out, 'runtime.log'), 'w')
    const app = spawn(require('electron'), [root, '--user-data-dir=' + require('./test-support/test-runtime.cjs').temporaryDirectory('profile'), '--remote-debugging-port=' + dp], {
        cwd: out, env, windowsHide: true, stdio: ['ignore', log, log]
    })
    let socket, server
    try {
        let target
        await until(async () => { target = (await (await fetch(`http://127.0.0.1:${dp}/json/list`)).json()).find(x => x.type === 'page' && x.url.startsWith('data:text/html')); return target }, 'same-window main document failure page')
        socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise(resolve => socket.once('open', resolve))
        let next = 0; const pending = new Map()
        socket.on('message', bytes => { const value = JSON.parse(bytes), task = pending.get(value.id); if (task) { pending.delete(value.id); clearTimeout(task.timer); value.error ? task.reject(Error(value.error.message)) : task.resolve(value.result) } })
        const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next, timer = setTimeout(() => { pending.delete(id); reject(Error(method)) }, 10000); pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params })) })
        const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.text); return result.result?.value }
        await until(() => evaluate('!!document.querySelector("button") && !!window.electron?.retryMainDocument'), 'failure-page DOM and preload ready')
        checks.push('actual failed main document displays local retry page in the same window')
        const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('<script type="module" src="/src/main.ts"></script>', '<script>document.getElementById("app").innerHTML=\'<div class="home-view"><input class="server-input"></div>\'</script>')
        server = http.createServer((request, response) => {
            if (['/startup.js', '/startup-motion.js', '/desktop-window-chrome.js'].includes(request.url)) { response.setHeader('Content-Type', 'text/javascript'); response.end(fs.readFileSync(path.join(root, 'public', request.url.slice(1)))) }
            else if (request.url === '/icon/favicon.png') { response.setHeader('Content-Type', 'image/png'); response.end(fs.readFileSync(path.join(root, 'public/icon/favicon.png'))) }
            else if (request.url === '/desktop-window-chrome.css') { response.setHeader('Content-Type', 'text/css'); response.end(fs.readFileSync(path.join(root, 'public/desktop-window-chrome.css'))) }
            else if (request.url === '/missing-entry.js') { response.statusCode = 404; response.end() }
            else { response.setHeader('Content-Type', 'text/html'); response.end(html) }
        })
        await new Promise(resolve => server.listen(vp, '127.0.0.1', resolve))
        void evaluate('document.querySelector("button").click()').catch(() => {})
        await until(() => evaluate('!!window.__CONSTELLA_STARTUP__?.snapshot().marks.shellVisible'), 'retried real main document startup shell')
        checks.push('local retry successfully reloads the original URL through the real preload bridge')
        await until(() => evaluate('document.getElementById("startup-art").dataset.animation === "stars" && document.getElementById("startup-art").width > 0'), 'default stars animation')
        checks.push('fresh profile displays the default stars artwork')
        await wait(15400)
        assert.equal(await evaluate('document.getElementById("startup-message").textContent.includes("稍久") && document.getElementById("app").inert && !document.getElementById("constella-startup").hidden'), true)
        checks.push('real 15-second slow-load hint remains visible and prevents premature input')
        await evaluate('window.__CONSTELLA_STARTUP__.targetReady("home")')
        await until(() => evaluate('document.getElementById("constella-startup").hidden'), 'slow-load handoff')
        assert.equal(await evaluate('document.getElementById("startup-art").width'), 0)
        assert.equal(await evaluate('document.activeElement.classList.contains("server-input") && !document.getElementById("app").inert'), true)
        checks.push('late readiness reveals content and restores useful input focus')
        await call('Page.reload'); await until(() => evaluate('window.__CONSTELLA_STARTUP__ && !window.__CONSTELLA_STARTUP__.snapshot().intro'), 'refresh does not replay')
        await evaluate('(()=>{const s=document.createElement("script");s.type="module";s.src="/missing-entry.js";document.body.append(s)})()')
        await until(() => evaluate('window.__CONSTELLA_STARTUP__.snapshot().error && document.activeElement.id==="startup-retry"'), 'actual entry resource failure')
        checks.push('actual module resource 404 shows error and keyboard-focused retry')
        const previousOrigin = await evaluate('performance.timeOrigin')
        void evaluate('document.getElementById("startup-retry").click()').catch(() => {})
        await until(() => evaluate(`performance.timeOrigin!==${previousOrigin} && !!window.__CONSTELLA_STARTUP__?.snapshot().marks.shellVisible && !window.__CONSTELLA_STARTUP__.snapshot().error`), 'resource failure retry')
        await evaluate('window.__CONSTELLA_STARTUP__.targetReady("home")')
        await until(() => evaluate('document.getElementById("constella-startup").hidden && !window.__CONSTELLA_STARTUP__.snapshot().intro'), 'retry handoff without repeated intro')
        checks.push('entry failure retry reloads successfully without repeating the brand animation')
        const shot = await call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, 'after-retry.png'), Buffer.from(shot.data, 'base64'))
        const report = { passed: true, at: new Date().toISOString(), checks, scope: 'real main/preload/startup.js and index.html; controlled target readiness, no Vue or business backend', evidence: out }
        fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2))
    } finally {
        socket?.close(); if (app.exitCode === null) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
        fs.closeSync(log)
    }
}
main().catch(error => { fs.writeFileSync(path.join(out, 'failure.txt'), error.stack); console.error(error); process.exitCode = 1 })
