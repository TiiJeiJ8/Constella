// Local candidate acceptance using the real packaged executable and Chromium CDP.
// No development server, injected application state, or extra runtime libraries.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), net = require('node:net')
const crypto = require('node:crypto'), assert = require('node:assert/strict'), { spawn } = require('node:child_process')
const serverRequire = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))
const WebSocket = serverRequire('ws'), Y = serverRequire('yjs'), { WebsocketProvider } = serverRequire('y-websocket')
const web = path.resolve(__dirname, '..'), evidence = path.resolve(web, process.env.CONSTELLA_DESKTOP_EVIDENCE || '.cache/release-1.4.2')
const mode = process.argv[2], executable = path.resolve(process.argv[3] || '')
assert.ok(['installer', 'zip'].includes(mode), 'Specify installer or zip and the actual executable')
assert.ok(fs.existsSync(executable), 'Packaged executable missing')

function killProcessTree(child) {
    if (!child || child.exitCode !== null || !child.pid) return
    if (process.platform === 'win32') {
        const { spawnSync } = require('node:child_process')
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } else {
        child.kill('SIGTERM')
    }
}
const root = path.join(evidence, `desktop-${mode}-${Date.now()}`)
fs.mkdirSync(root, { recursive: true })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label, timeout = 45000) {
    const started = Date.now()
    while (Date.now() - started < timeout) { try { const value = await check(); if (value) return value } catch {} await delay(100) }
    throw new Error(`Timed out: ${label}`)
}
async function freePort() {
    const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port
}
class CDP {
    constructor(socket) {
        this.socket = socket; this.next = 0; this.pending = new Map(); this.requests = []; this.errors = []
        socket.on('message', bytes => {
            const data = JSON.parse(bytes)
            if (data.id) { const task = this.pending.get(data.id); if (!task) return; this.pending.delete(data.id); clearTimeout(task.timer); data.error ? task.reject(new Error(data.error.message)) : task.resolve(data.result) }
            if (data.method === 'Network.requestWillBeSent') {
                const r = data.params.request
                if (r.url.includes('/api/v1/')) this.requests.push({ method: r.method, pathname: new URL(r.url).pathname,
                    fields: r.postData && r.headers['Content-Type']?.includes('json') ? Object.keys(JSON.parse(r.postData)) : [] })
            }
            if (data.method === 'Runtime.exceptionThrown') this.errors.push(data.params.exceptionDetails.text)
        })
    }
    call(method, params = {}) {
        return new Promise((resolve, reject) => { const id = ++this.next; const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout: ${method}`)) }, 15000); this.pending.set(id, { resolve, reject, timer }); this.socket.send(JSON.stringify({ id, method, params })) })
    }
    async evaluate(expression) {
        const result = await this.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
        return result.result.value
    }
    async exists(selector) { return this.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`) }
    async click(selector) {
        await until(() => this.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return false;const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.width>0&&!!hit&&e.contains(hit)})()`), `click ${selector}`)
        await delay(250)
        const rect = await this.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
        await this.mouse(rect.x, rect.y)
    }
    async mouse(x, y, button = 'left', clickCount = 1) { await this.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount }); await this.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount }) }
    async elementCenter(selector) { return this.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`) }
    async press(key) { await this.call('Input.dispatchKeyEvent', { type: 'keyDown', key }); await this.call('Input.dispatchKeyEvent', { type: 'keyUp', key }) }
    async fill(selector, text) { await this.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Input missing');e.focus();e.value=${JSON.stringify(text)};e.dispatchEvent(new Event('input',{bubbles:true}))})()`) }
    async screenshot(name) { const image = await this.call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(root, `${name}.png`), Buffer.from(image.data, 'base64')) }
    close() { this.socket.close(); for (const task of this.pending.values()) clearTimeout(task.timer) }
}
async function main() {
    const backendPort = await freePort(), debugPort = await freePort()
    let blockWs = false, blockHttp = false, cdp, provider, observer, child
    const sockets = new Set(), httpSockets = new Set()
    const proxy = http.createServer((req, res) => {
        if (blockHttp) { req.socket.destroy(); return }
        const upstream = http.request({ host: '127.0.0.1', port: backendPort, path: req.url, method: req.method, headers: req.headers }, response => { res.writeHead(response.statusCode, response.headers); response.pipe(res) })
        upstream.on('error', () => { res.writeHead(502); res.end() }); req.pipe(upstream)
    })
    proxy.on('connection', socket => { httpSockets.add(socket); socket.on('close', () => httpSockets.delete(socket)) })
    proxy.on('upgrade', (req, socket, head) => {
        if (blockWs) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); return }
        const upstream = net.connect(backendPort, '127.0.0.1', () => { upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`); if (head.length) upstream.write(head); socket.pipe(upstream); upstream.pipe(socket) })
        sockets.add(socket); sockets.add(upstream)
        socket.on('close', () => { sockets.delete(socket); upstream.destroy() }); upstream.on('close', () => { sockets.delete(upstream); socket.destroy() })
        socket.on('error', () => upstream.destroy()); upstream.on('error', () => socket.destroy())
    })
    await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
    const proxyPort = proxy.address().port, base = `http://127.0.0.1:${backendPort}`, frontendBase = `http://127.0.0.1:${proxyPort}`
    const env = { ...process.env, PORT: String(backendPort), JWT_SECRET: crypto.randomBytes(48).toString('hex'), CORS_ORIGIN: `null,${frontendBase}`, LOG_LEVEL: 'warn' }
    delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.SKIP_BACKEND
    const log = path.join(root, 'application.log')
    const output = fs.openSync(log, 'a')
    const result = { measuredAt: new Date().toISOString(), mode, executable, evidence: root }
    const launchArgs = [`--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
    async function closeApplication() {
        const offset = fs.statSync(log).size
        await cdp.evaluate('setTimeout(() => window.electron.close(), 50); true')
        await until(() => child.exitCode !== null, 'normal application exit', 16000)
        assert.equal(child.exitCode, 0, 'Packaged application did not exit normally')
        const closing = fs.readFileSync(log).subarray(offset).toString()
        if (process.env.CONSTELLA_EXPECT_BACKEND_ACK === '1') {
            const shutdown = closing.split('\n').find(line => line.includes('[BackendRuntime] exit'))
            assert.ok(shutdown && shutdown.includes('"clean":true,"forced":false,"acknowledged":true'), 'Missing graceful backend exit')
        }
        cdp.close()
        cdp = null
    }
    try {
        child = spawn(executable, launchArgs, { env, stdio: ['ignore', output, output], windowsHide: false })
        child.on('error', () => {})
        await until(async () => (await fetch(`${base}/health`)).ok, 'bundled backend startup')
        result.backendStarted = true
        async function api(method, route, body, token) {
            const response = await fetch(`${base}/api/v1${route}`, { method, headers: { 'Content-Type': 'application/json', Connection: 'close', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
            const data = await response.json(); assert.ok(response.ok, `${method} ${route}: ${response.status} ${data.message}`); return data.data
        }
        const username = `e2e${crypto.randomBytes(4).toString('hex')}`, password = crypto.randomBytes(16).toString('hex')
        const account = await api('POST', '/auth/register', { username, email: `${username}@example.test`, password })
        const token = account.access_token
        const room = (await api('POST', '/rooms', { name: `1.4.2 ${mode} acceptance` }, token)).room
        const relay = await api('POST', `/rooms/${room.id}/relay-token`, {}, token)
        const collaboration = await api('GET', `/rooms/${room.id}/collaboration-state`, undefined, token)
        observer = new Y.Doc()
        provider = new WebsocketProvider(`ws://127.0.0.1:${backendPort}/ws`, room.id, observer, { WebSocketPolyfill: WebSocket, params: { token: relay.relay_token, protocol: '1', generation: String(collaboration.generation) }, disableBc: true, connect: false })
        provider.messageHandlers[4] = () => undefined; provider.connect()
        await until(() => provider.synced, 'independent second client sync')
        const page = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(target => target.type === 'page'), 'packaged renderer debug target')
        assert.ok(page.url.startsWith('file://'), 'Renderer must load packaged files')
        result.packagedRenderer = page.url
        const socket = new WebSocket(page.webSocketDebuggerUrl); await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        cdp = new CDP(socket)
        await cdp.call('Runtime.enable'); await cdp.call('Page.enable'); await cdp.call('Network.enable'); await cdp.call('Page.bringToFront')
        await cdp.evaluate(`localStorage.setItem('locale','en-US');localStorage.setItem('settings',JSON.stringify({userId:${JSON.stringify(username)},firstName:'Release',lastName:'Validation'}))`)
        await cdp.call('Page.reload')
        await until(() => cdp.exists('.server-input'), 'home screen')
        await cdp.fill('.server-input', frontendBase); await cdp.click('.connect-btn')
        await until(() => cdp.exists('.login-btn'), 'login screen')
        await cdp.fill('.password-input', password); await cdp.click('.login-btn')
        await until(() => cdp.exists('.room-card .card-body'), 'room list after real login')
        result.loginViaUi = true
        await cdp.screenshot('01-room-list')
        await cdp.click('.room-card .card-body')
        await until(() => cdp.exists('.konvajs-content'), 'canvas')
        await until(() => sockets.size > 0, 'renderer WebSocket through controllable proxy')
        async function createNode(offset) {
            await until(() => cdp.exists('.toolbox .tool-btn'), 'canvas toolbox')
            await cdp.evaluate(`document.querySelectorAll('.toolbox .tool-btn')[2].click()`)
            const point = await cdp.evaluate(`(()=>{const r=document.querySelector('.konvajs-content').getBoundingClientRect();return {x:r.left+${offset},y:r.top+220}})()`)
            await cdp.mouse(point.x, point.y)
        }
        await createNode(260)
        await until(() => observer.getMap('nodes').size === 1, 'UI node received by independent client')
        result.canvasUiAndSecondClient = true
        // Node creation leaves the node tool active. Switch back to selection
        // before exercising the scene-specific right-click menu.
        await cdp.evaluate(`document.querySelectorAll('.toolbox .tool-btn')[0].click()`)
        await cdp.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
        const firstNodePoint = await cdp.elementCenter('.node-content-overlay')
        await cdp.mouse(firstNodePoint.x, firstNodePoint.y, 'right')
        await until(() => cdp.exists('.ct-context-menu-item'), 'node context menu')
        await cdp.evaluate(`Array.from(document.querySelectorAll('.ct-context-menu-item')).find(item=>item.textContent.includes('Ellipse')).click()`)
        await until(() => [...observer.getMap('nodes').values()][0]?.get('shape') === 'ellipse', 'native ellipse selected through menu')
        result.nodeContextMenuAndNativeShape = true
        await cdp.click('.canvas-topbar button[title="Snapshot"]')
        const saved = await until(async () => (await api('GET', `/rooms/${room.id}/snapshots`, undefined, token)).snapshots[0], 'UI-created persistent snapshot')
        const detail = (await api('GET', `/rooms/${room.id}/snapshots/${saved.id}`, undefined, token)).snapshot
        assert.equal(detail.state.nodes.length, 1); assert.ok(detail.state.nodes[0].content.data)
        assert.equal(detail.state.nodes[0].shape, 'ellipse', 'Snapshot lost native shape')
        await createNode(570); await until(() => observer.getMap('nodes').size === 2, 'second UI node')
        async function openHistory() {
            const trigger = '.property-panel-trigger[aria-expanded="false"]'
            if (await cdp.exists(trigger)) await cdp.click(trigger)
            await cdp.click('.right-panel .tab-btn[title="History"]')
        }
        await openHistory()
        await until(() => cdp.exists('.snapshot-item'), 'history snapshot list')
        await cdp.screenshot('02-snapshot-history')
        await cdp.click('.snapshot-actions-inline button:first-child'); await cdp.click('.dialog-overlay .confirm-btn')
        await until(() => observer.getMap('nodes').size === 1, 'server restore delivered to independent client')
        provider.disconnect()
        const restoredState = await api('GET', `/rooms/${room.id}/collaboration-state`, undefined, token)
        provider.params.generation = String(restoredState.generation)
        provider.connect()
        await until(() => provider.synced, 'independent observer reauthorized after restore')
        result.snapshotCreateReadRestore = true
        // Re-enter room to prove the list was loaded from REST rather than retained local state.
        await cdp.click('.canvas-topbar .exit-btn'); await until(() => cdp.exists('.room-card .card-body'), 'return to room list')
        await cdp.click('.room-card .card-body'); await until(() => cdp.exists('.konvajs-content'), 're-enter canvas')
        await openHistory()
        await until(() => cdp.exists('.snapshot-item'), 'persisted snapshot list after room re-entry')
        result.snapshotListReloaded = true
        // Upload a real proportional transparent image through the authenticated
        // production API, then insert/open it with the packaged UI.
        const pixels = await serverRequire('sharp')({ create: { width: 2400, height: 1200, channels: 4, background: { r: 32, g: 130, b: 210, alpha: 0.5 } } }).png().toBuffer()
        const form = new FormData(); form.append('file', new Blob([pixels], { type: 'image/png' }), 'acceptance-image.png')
        const uploadResponse = await fetch(`${base}/api/v1/rooms/${room.id}/assets`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })
        const uploaded = await uploadResponse.json(); assert.ok(uploadResponse.ok, 'Image fixture upload failed')
        const imageAsset = uploaded.data
        assert.equal(imageAsset.previewWidth, 1600); assert.equal(imageAsset.previewHeight, 800)
        await cdp.click('.right-panel .tab-btn[title="Assets"]')
        await until(() => cdp.exists('.asset-item'), 'refreshed image asset directory')
        const assetPoint = await cdp.elementCenter('.asset-item')
        await cdp.mouse(assetPoint.x, assetPoint.y); await cdp.mouse(assetPoint.x, assetPoint.y, 'left', 2)
        await until(() => [...observer.getMap('nodes').values()].some(node => node.get('content')?.get('kind') === 'image'), 'image inserted through asset UI')
        await cdp.evaluate(`document.querySelectorAll('.toolbox .tool-btn')[0].click()`)
        const openViewer = async () => {
            await until(() => cdp.evaluate(`!!document.querySelector('.image-renderer img')?.naturalWidth`), 'image preview ready')
            await cdp.evaluate('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
            const imagePoint = await cdp.elementCenter('.node-content-overlay:has(.image-renderer)')
            await cdp.call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...imagePoint })
            await cdp.mouse(imagePoint.x, imagePoint.y); await cdp.mouse(imagePoint.x, imagePoint.y, 'left', 2)
            await until(() => cdp.evaluate(`Boolean(document.querySelector('.image-viewer__viewport img')?.naturalWidth) && !document.querySelector('.image-viewer__image--loading')`), 'original image decoded')
        }
        await openViewer()
        const originalRequests = () => cdp.requests.filter(request => request.pathname.endsWith(`/assets/${imageAsset.id}/file`)).length
        assert.equal(originalRequests(), 1, 'First viewer open should fetch one original')
        const originalTheme = await cdp.evaluate(`document.documentElement.getAttribute('data-theme')`)
        result.imageViewerThemeContrast = {}
        for (const theme of ['light', 'dark']) {
            await cdp.evaluate(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)})`)
            // Theme tokens and the toolbar's color transition settle on the next
            // render cycle; measure the rendered state rather than the transition.
            await delay(350)
            const contrast = await cdp.evaluate(`(() => {
                const rgb = value => value.match(/[\\d.]+/g).slice(0, 3).map(Number)
                const luminance = color => rgb(color).map(value => {
                    const channel = value / 255
                    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
                }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
                const ratio = (foreground, background) => {
                    const a = luminance(foreground), b = luminance(background)
                    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
                }
                const panel = getComputedStyle(document.querySelector('.image-viewer'))
                const title = getComputedStyle(document.querySelector('.image-viewer__title'))
                const zoom = getComputedStyle(document.querySelector('.image-viewer__zoom'))
                const button = getComputedStyle(document.querySelector('.image-viewer__tools button'))
                // Toolbar buttons are intentionally borderless/transparent; evaluate
                // their icon color against the viewer panel rather than transparent
                // CSS (which has no rendered background of its own).
                return { title: ratio(title.color, panel.backgroundColor), zoom: ratio(zoom.color, panel.backgroundColor),
                    button: ratio(button.color, panel.backgroundColor), background: panel.backgroundColor }
            })()`)
            for (const field of ['title', 'zoom', 'button']) assert.ok(contrast[field] >= 4.5, `${theme} viewer ${field} contrast ${contrast[field]}`)
            result.imageViewerThemeContrast[theme] = contrast
            await cdp.screenshot(theme === 'light' ? '03-image-viewer' : '03-image-viewer-dark')
        }
        await cdp.evaluate(originalTheme === null ? `document.documentElement.removeAttribute('data-theme')`
            : `document.documentElement.setAttribute('data-theme', ${JSON.stringify(originalTheme)})`)
        await cdp.press('Escape'); await until(async () => !await cdp.exists('.image-viewer'), 'viewer Escape close')
        await openViewer(); assert.equal(originalRequests(), 1, 'Repeated viewer open refetched original')
        await cdp.press('Escape'); await until(async () => !await cdp.exists('.image-viewer'), 'second viewer close')
        result.imagePreviewViewerAndOriginalCache = true
        // Disconnect only renderer WebSockets. REST and the independent observer remain online.
        blockWs = true; for (const socket of [...sockets]) socket.destroy()
        const waitForStatus = status => until(() => cdp.evaluate(`(() => {
            const indicator = document.querySelector('.canvas-topbar .sync-status')
            return indicator?.checkVisibility() && indicator.innerText.trim() === ${JSON.stringify(status)}
        })()`), `visible room status: ${status}`)
        await waitForStatus('Offline')
        const before = observer.getMap('nodes').size
        await createNode(520)
        await delay(800)
        assert.equal(observer.getMap('nodes').size, before, 'Offline edit leaked to observer')
        await cdp.screenshot('03-offline-edit')
        // A full renderer reload must enter the remembered room using IndexedDB
        // while both REST and WebSocket are unavailable, retaining the new node.
        blockHttp = true
        await cdp.call('Page.reload')
        await until(() => cdp.exists('.konvajs-content'), 'offline cold reload entered remembered room', 60000)
        await until(() => cdp.evaluate(`document.querySelectorAll('.node-content-overlay').length === ${before + 1}`), 'IndexedDB nodes restored after reload')
        assert.equal(observer.getMap('nodes').size, before, 'Cold reload leaked unsynchronized data')
        await waitForStatus('Offline')
        await cdp.screenshot('04-offline-cold-reload')
        result.indexedDbColdReloadWhileServerUnavailable = true
        blockHttp = false; blockWs = false
        await until(() => observer.getMap('nodes').size === before + 1, 'offline UI edit received after automatic reconnect', 60000)
        await waitForStatus('Synced')
        await cdp.screenshot('04-reconnected')
        result.offlineOpenCanvasEditReconnectSecondClient = true
        await openHistory()
        // The initial REST list request ran while HTTP was intentionally
        // unavailable. Wait for it to settle before deciding whether the
        // existing visible retry is needed; a pending request has no alert yet.
        await until(() => cdp.exists('.snapshot-item, .history-panel [role="alert"] .snapshot-btn'), 'snapshot list or recoverable error after reload')
        if (await cdp.exists('.history-panel [role="alert"] .snapshot-btn')) {
            await cdp.click('.history-panel [role="alert"] .snapshot-btn')
            result.snapshotListRetryAfterOfflineReload = true
        }
        await until(() => cdp.exists('.snapshot-item'), 'snapshot list after reload')
        await cdp.click('.snapshot-actions-inline button:last-child'); await cdp.click('.dialog-overlay .confirm-btn')
        await until(async () => (await api('GET', `/rooms/${room.id}/snapshots`, undefined, token)).snapshots.length === 0, 'snapshot delete persisted')
        result.snapshotDelete = true
        const login = cdp.requests.find(request => request.pathname.endsWith('/auth/login'))
        assert.ok(login?.fields.includes('username') && !login.fields.includes('email'), 'Canonical login request not used')
        assert.ok(cdp.requests.some(request => request.method === 'POST' && request.pathname.endsWith('/restore')), 'UI did not use server restore')
        assert.equal(cdp.errors.length, 0, 'Uncaught renderer exceptions')
        result.canonicalLoginRequest = true; result.uncaughtRendererExceptions = cdp.errors; result.requests = cdp.requests

        // Restart the whole packaged application and its bundled backend, not
        // just the renderer. Reuse only this test's isolated profile/data.
        provider.disconnect()
        await closeApplication()
        child = spawn(executable, launchArgs, { env, stdio: ['ignore', output, output], windowsHide: false })
        await until(async () => (await fetch(`${base}/health`)).ok, 'bundled backend after application restart')
        const restartedAccount = await api('POST', '/auth/login', { username, password })
        assert.ok((await api('GET', `/rooms/${room.id}`, undefined, restartedAccount.access_token)).room, 'SQLite room did not survive restart')
        const persistedAssets = await api('GET', `/rooms/${room.id}/assets`, undefined, restartedAccount.access_token)
        assert.ok((persistedAssets.assets || persistedAssets).length > 0, 'Attachment catalogue did not survive restart')
        provider.connect()
        await until(() => provider.synced && observer.getMap('nodes').size === before + 1, 'independent Yjs document after backend restart')
        const restartedPage = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(target => target.type === 'page' && target.url.startsWith('file:')), 'restarted packaged renderer')
        const restartedSocket = new WebSocket(restartedPage.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { restartedSocket.once('open', resolve); restartedSocket.once('error', reject) })
        cdp = new CDP(restartedSocket)
        await cdp.call('Runtime.enable'); await cdp.call('Page.enable'); await cdp.call('Page.bringToFront')
        await until(() => cdp.evaluate(`Boolean(window.__CONSTELLA_STARTUP__?.snapshot().marks.interactive) && document.querySelectorAll('.node-content-overlay').length === ${before + 1}`), 'remembered room after whole application restart')
        assert.equal(await cdp.evaluate('window.__CONSTELLA_STARTUP__.snapshot().intro'), true, 'Full application restart must replay the shared intro')
        await until(() => cdp.evaluate('Array.from(document.querySelectorAll(".image-renderer img")).some(image=>image.complete&&image.naturalWidth>0)'), 'persisted image decoded after application restart')
        assert.equal(cdp.errors.length, 0, 'Restarted renderer exceptions')
        await cdp.screenshot('05-application-restart-persistence')
        result.sqliteLeveldbAssetsAfterApplicationRestart = true
        result.rememberedRoomWithIntroAfterApplicationRestart = true
        provider.disconnect()
        await closeApplication()
        result.normalExitBeforeAndAfterRestart = true
        result.passed = true
    } catch (error) {
        if (cdp) { await cdp.screenshot('failure').catch(() => {}); result.visibleTextOnFailure = await cdp.evaluate('document.body.innerText.slice(0,4000)').catch(() => '') }
        result.uncaughtRendererExceptions = cdp?.errors; result.requests = cdp?.requests
        result.error = String(error.stack || error); result.passed = false; throw error
    } finally {
        provider?.destroy(); observer?.destroy()
        if (cdp) await cdp.call('Browser.close').catch(() => {})
        cdp?.close()
        if (child && child.exitCode === null) {
            await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(3000)])
            killProcessTree(child)
        }
        for (const socket of sockets) socket.destroy()
        for (const socket of httpSockets) socket.destroy()
        await new Promise(resolve => proxy.close(resolve)); fs.closeSync(output)
        fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(result, null, 2) + '\n')
        fs.writeFileSync(path.join(evidence, `desktop-${mode}-latest.json`), JSON.stringify(result, null, 2) + '\n')
        console.log(JSON.stringify({ passed: result.passed, evidence: root, error: result.error }, null, 2))
    }
}
main()
    .then(() => process.exit(0))
    .catch(error => { console.error(error.message); process.exit(1) })
