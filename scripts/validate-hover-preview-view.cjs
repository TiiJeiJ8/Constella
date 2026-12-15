// Real CanvasView + CanvasStage + UI in Chromium. Only the backend/API boundary
// is stubbed; the fixture uses actual Y.Doc/useYjsNodes and actual image cache.
// Input is trusted CDP input, not operating-system native input or packaged-app
// validation. Screenshots and reports stay in the isolated .cache directory.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..')
const evidence = path.join(root, '.cache/hover-preview-view', `run-${Date.now()}`)
fs.mkdirSync(evidence, { recursive: true })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function port() {
    const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const value = server.address().port; await new Promise(resolve => server.close(resolve)); return value
}
async function until(check, label, timeout = 30000) {
    const end = Date.now() + timeout
    let error
    while (Date.now() < end) { try { const value = await check(); if (value) return value } catch (reason) { error = reason } await sleep(50) }
    throw new Error(`Timed out: ${label}${error ? ` (${error.message})` : ''}`)
}
function terminate(child) {
    if (!child || child.exitCode !== null || !child.pid) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
}
const results = [], screenshots = [], runtimeErrors = [], requests = [], blockedExternal = []
let call, evaluate
async function capture(name) {
    const value = await call('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(path.join(evidence, `${name}.png`), Buffer.from(value.data, 'base64'))
    screenshots.push({ name, file: `${name}.png`, state: await evaluate('__hoverView.snapshot()') })
}
async function check(name, operation) {
    try { const details = await operation(); results.push({ name, passed: true, details }) }
    catch (error) { results.push({ name, passed: false, error: String(error.stack || error) }); await capture(`failure-${results.length}`).catch(() => {}) }
    fs.writeFileSync(path.join(evidence, 'progress.json'), JSON.stringify(results, null, 2))
}
async function move(point) { await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(point.x), y: Math.round(point.y), button: 'none', buttons: 0, pointerType: 'mouse' }) }
async function hide() { await move({ x: 110, y: 640 }); await sleep(350) }
async function hover(name = 'text', x = 420, y = 340) {
    await hide()
    const point = await evaluate(`__hoverView.content(${JSON.stringify(name)},${x},${y})`)
    await move(point)
    await until(async () => (await evaluate('__hoverView.snapshot()')).card, `hover ${name}`, 4000).catch(async error => {
        throw new Error(`${error.message}; ${JSON.stringify(await evaluate('__hoverView.diagnostic()'))}`)
    })
    await sleep(200)
    return evaluate('__hoverView.snapshot()')
}
const overlap = (a, b) => a && b && Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1
function clearOfUi(state) {
    assert(state.card, 'No hover card was mounted')
    for (const key of ['topbar', 'toolbox', 'rightPanel']) assert(!overlap(state.card, state[key]), `Card overlaps real ${key}: ${JSON.stringify(state)}`)
    assert(state.card.x >= 0 && state.card.y >= 0 && state.card.right <= state.viewport.width + 1 && state.card.bottom <= state.viewport.height + 1, 'Card exceeds viewport')
}
async function main() {
    const startedAt = new Date().toISOString(), vitePort = await port(), debugPort = await port()
    const output = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite'; import vue from '@vitejs/plugin-vue'; import path from 'node:path';
        const page={name:'isolated-hover-view-page',configureServer(server){server.middlewares.use('/__test',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body></body></html>')})}};
        const server=await createServer({configFile:false,cacheDir:${JSON.stringify(require('./test-support/test-runtime.cjs').temporaryDirectory('vite'))},plugins:[page,vue()],resolve:{alias:[
        {find:'@/composables/useCanvasRoom',replacement:path.resolve('scripts/validate-hover-preview-view-room.ts')},
        {find:'@/services/api',replacement:path.resolve('scripts/validate-hover-preview-view-api.ts')},
        {find:'@',replacement:path.resolve('src')},{find:'@muyajs/core',replacement:path.resolve('vendor/muya/src/index.ts')}]},
        optimizeDeps:{entries:['scripts/validate-hover-preview-view-fixture.ts'],include:['vue','vue-konva','yjs','tdesign-icons-vue-next','fast-diff']},define:{__APP_VERSION__:JSON.stringify('hover-fixture')},server:{host:'127.0.0.1',port:${vitePort},strictPort:true,hmr:false}});await server.listen();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], { cwd: root, windowsHide: true, stdio: ['ignore', output, output] })
    const mainFile = path.join(evidence, 'electron-test.cjs')
    fs.writeFileSync(mainFile, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1200,height:820,webPreferences:{offscreen:true,backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__test')});app.on('window-all-closed',()=>app.quit());`)
    let electron, socket
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/__test`)).ok, 'Vite', 120000)
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
        electron = spawn(require('electron'), [mainFile, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'], { cwd: root, env, windowsHide: true, stdio: ['ignore', output, output] })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'Renderer')
        socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let id = 0; const pending = new Map()
        socket.on('message', bytes => {
            const value = JSON.parse(bytes)
            if (value.method === 'Runtime.exceptionThrown') runtimeErrors.push(value.params.exceptionDetails.exception?.description || value.params.exceptionDetails.text)
            if (value.method === 'Network.requestWillBeSent') requests.push({ url: value.params.request.url, type: value.params.type })
            if (value.method === 'Fetch.requestPaused') {
                const request = value.params
                if (/^https?:/.test(request.request.url) && !request.request.url.startsWith(`http://127.0.0.1:${vitePort}/`)) {
                    blockedExternal.push(request.request.url)
                    call('Fetch.failRequest', { requestId: request.requestId, errorReason: 'BlockedByClient' }).catch(() => {})
                } else call('Fetch.continueRequest', { requestId: request.requestId }).catch(() => {})
            }
            const task = pending.get(value.id); if (!task) return
            pending.delete(value.id); clearTimeout(task.timer); value.error ? task.reject(new Error(value.error.message)) : task.resolve(value.result)
        })
        call = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id; const timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP ${method} timed out`)) }, 60000); pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params })) })
        evaluate = async expression => {
            const value = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
            if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text)
            return value.result?.value
        }
        await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable')
        await call('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
        await call('Emulation.setDeviceMetricsOverride', { width: 1200, height: 820, deviceScaleFactor: 1, mobile: false })
        await call('Page.navigate', { url: `http://127.0.0.1:${vitePort}/__test` })
        await until(() => evaluate('location.protocol === "http:" && document.readyState === "complete"'), 'Document')
        await evaluate(`window.__fixtureError='';import('/scripts/validate-hover-preview-view-fixture.ts').then(()=>__hoverView.mount()).then(()=>window.__fixtureReady=true).catch(error=>window.__fixtureError=String(error.stack||error))`)
        await until(() => evaluate('window.__fixtureReady || window.__fixtureError'), 'CanvasView fixture', 120000)
        const fixtureError = await evaluate('window.__fixtureError'); if (fixtureError) throw new Error(fixtureError)
        await check('real CanvasView/CanvasStage/toolbar/RightPanel mounted and trusted hover opens', async () => {
            const state = await hover('text'); assert(state.text.includes('readable remote paragraph')); clearOfUi(state)
            return state
        })
        await check('remote Y.Text update refreshes open hover card through CanvasView', async () => {
            await hover('text')
            await evaluate('__hoverView.remoteText("Remote collaborator changed the open preview.")')
            await until(async () => (await evaluate('__hoverView.snapshot()')).text.includes('Remote collaborator'), 'Remote card text', 2500)
            const state = await evaluate('__hoverView.snapshot()'); assert.equal(state.sourceText, 'Remote collaborator changed the open preview.'); return state
        })
        await check('asset catalogue replacement refreshes image metadata and cached thumbnail', async () => {
            const count = await evaluate('__hoverView.asset()')
            await until(async () => (await evaluate('__hoverView.snapshot()')).assetCalls > count, 'Production asset poll', 6000)
            let state = await hover('image')
            await until(async () => (await evaluate('__hoverView.snapshot()')).image?.naturalWidth === 960, 'Cached thumbnail decode', 2500)
            const before = await evaluate('__hoverView.snapshot()')
            assert(before.text.includes('Catalogue image v1'))
            const next = await evaluate('__hoverView.asset("Catalogue image v2", "image-v2")')
            await until(async () => (await evaluate('__hoverView.snapshot()')).assetCalls > next, 'Asset replacement poll', 6000)
            await until(async () => (await evaluate('__hoverView.snapshot()')).text.includes('Catalogue image v2'), 'Open catalogue update', 2500)
            state = await evaluate('__hoverView.snapshot()'); assert(state.image?.naturalWidth === 960); return state
        })
        await check('asset removal revokes an open cached preview', async () => {
            await hover('image')
            const count = await evaluate('__hoverView.asset("", "", false)')
            await until(async () => (await evaluate('__hoverView.snapshot()')).assetCalls > count, 'Asset removal poll', 6000)
            await until(async () => !(await evaluate('__hoverView.snapshot()')).image, 'Removed image detached', 2500)
            return evaluate('__hoverView.snapshot()')
        })
        await check('same CanvasView room prop change closes hover', async () => {
            await hover('text'); await evaluate('__hoverView.changeRoom(false)')
            assert(!(await evaluate('__hoverView.snapshot()')).card, 'Old room hover survived room prop change')
            await evaluate('__hoverView.changeRoom(false)'); return true
        })
        // Normalize the room even after a preceding assertion failed.
        if ((await evaluate('__hoverView.snapshot()')).roomId !== 'hover-view-room-one') await evaluate('__hoverView.changeRoom(false)')
        await check('actual workspace mode buttons close hover and restore CanvasStage', async () => {
            await hover('text'); await evaluate('__hoverView.mode("mindmap")')
            assert(!(await evaluate('__hoverView.snapshot()')).card)
            await evaluate('__hoverView.mode("canvas")'); await evaluate('__hoverView.zoom(0.35)'); await hover('text'); return true
        })
        await check('actual MembersPanel opening blocks and closes hover with pointer stationary', async () => {
            await hover('text'); await evaluate('__hoverView.members(true)')
            assert(await evaluate('Boolean(document.querySelector(".members-overlay"))'))
            assert(!(await evaluate('__hoverView.snapshot()')).card, 'Hover remained under MembersPanel')
            await sleep(450); assert(!(await evaluate('__hoverView.snapshot()')).card, 'Hover reopened under MembersPanel')
            await evaluate('__hoverView.members(false)'); return true
        })
        await evaluate('__hoverView.members(false)')
        for (const blocker of ['isChatPanelOpen', 'isRoomSettingsPanelOpen', 'isEdgeLabelDialogOpen']) {
            await check(`CanvasView ${blocker} closes and blocks preview`, async () => {
                await hover('text'); const mounted = await evaluate(`__hoverView.setBlocker(${JSON.stringify(blocker)},true)`)
                assert(mounted.open, `${blocker} fixture did not open the actual child`)
                // The preview state and Stage prop are synchronous guards. The
                // teleported card itself uses a 150ms leave transition, so a
                // DOM card may remain briefly after the guard has cleared it.
                const blocked = await evaluate('__hoverView.snapshot()')
                assert.equal(blocked.preview.allowed, false, `${blocker} must disable hoverPreviewAllowed immediately`)
                assert.equal(blocked.preview.nodeId, null, `${blocker} must clear the active preview node immediately`)
                assert.equal(blocked.canvasStage?.enabled, false, `${blocker} must disable CanvasStage hover previews immediately`)
                await until(async () => !(await evaluate('__hoverView.snapshot()')).card, `${blocker} card leave transition`, 2000)
                let settled, samples = 0
                const blockedUntil = Date.now() + 450
                do {
                    settled = await evaluate('__hoverView.snapshot()')
                    assert.equal(settled.preview.allowed, false, `${blocker} remains a hover guard after leave`)
                    assert.equal(settled.preview.nodeId, null, `${blocker} does not restore a stale node after leave`)
                    assert.equal(settled.canvasStage?.enabled, false, `${blocker} keeps CanvasStage hover previews disabled`)
                    assert(!settled.card, `${blocker} reopened after its leave transition`)
                    samples += 1
                    await sleep(50)
                } while (Date.now() < blockedUntil)
                return { blocker, mounted, blocked, settled, noReopenSamples: samples, noReopenWindowMs: 450 }
            })
            await evaluate(`__hoverView.setBlocker(${JSON.stringify(blocker)},false)`); await sleep(200)
        }
        for (const name of ['text', 'markdown', 'quote', 'link', 'blank', 'unknown']) {
            await check(`content and screenshot: ${name}`, async () => {
                const state = await hover(name); clearOfUi(state)
                assert(state.text.length > 0); assert(!(await evaluate('document.querySelector(".node-hover-preview script,.node-hover-preview iframe,.node-hover-preview a")')))
                await capture(`content-${name}-light`); return state
            })
        }
        await check('cached image geometry and screenshot', async () => {
            const count = await evaluate('__hoverView.asset("Final landscape", "image-v3")')
            await until(async () => (await evaluate('__hoverView.snapshot()')).assetCalls > count, 'Final image poll', 6000)
            await hover('image'); await until(async () => (await evaluate('__hoverView.snapshot()')).image?.naturalWidth === 960, 'Final image')
            const state = await evaluate('__hoverView.snapshot()'); clearOfUi(state)
            assert(state.image.rect.width <= state.image.frame.width + 1 && state.image.rect.height <= state.image.frame.height + 1, 'Image element exceeds image frame')
            await capture('content-image-light'); return state
        })
        await check('real toolbar and expanded RightPanel avoid card near UI', async () => {
            const states = []
            for (const point of [{ x: 135, y: 240 }, { x: 700, y: 450 }, { x: 450, y: 120 }]) {
                const state = await hover('markdown', point.x, point.y); clearOfUi(state); states.push(state)
            }
            await capture('expanded-panel-avoidance'); return states
        })
        await check('dark theme and 2x device pixel ratio', async () => {
            await evaluate('__hoverView.theme("dark")')
            await call('Emulation.setDeviceMetricsOverride', { width: 1200, height: 820, deviceScaleFactor: 2, mobile: false })
            const state = await hover('markdown'); clearOfUi(state); assert.equal(state.viewport.dpr, 2)
            await capture('dark-dpi-2'); return state
        })
        await check('narrow viewport with actual collapsed RightPanel', async () => {
            await call('Emulation.setDeviceMetricsOverride', { width: 480, height: 760, deviceScaleFactor: 1, mobile: false })
            await evaluate('__hoverView.collapse()')
            const state = await hover('markdown', 135, 300); clearOfUi(state)
            await capture('narrow-dark'); return state
        })
        await check('animation and reduced-motion screenshots', async () => {
            await call('Emulation.setDeviceMetricsOverride', { width: 1200, height: 820, deviceScaleFactor: 1, mobile: false })
            await evaluate('__hoverView.theme("light")')
            await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] })
            await hover('text'); await capture('animation-final')
            const normal = await evaluate('(() => {const e=document.querySelector(".node-hover-preview");return {animations:e.getAnimations().map(a=>({playState:a.playState,timing:a.effect.getTiming()})), style:__hoverView.snapshot().cardStyle}})()')
            await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
            await hover('text'); await capture('reduced-motion')
            assert(await evaluate('matchMedia("(prefers-reduced-motion: reduce)").matches'))
            const reduced = await evaluate('__hoverView.snapshot()'); return { normal, reduced }
        })
        await check('no renderer exception; external renderer media is blocked before network', async () => {
            assert.deepEqual(runtimeErrors, [])
            const external = requests.filter(request => /^https?:/.test(request.url) && !request.url.startsWith(`http://127.0.0.1:${vitePort}/`))
            assert(external.every(request => blockedExternal.includes(request.url)), 'External request escaped fixture isolation')
            return { requests: requests.length, blockedExternal, external, note: 'The production hyperlink renderer requests its favicon independently of the hover card.' }
        })
        await evaluate('__hoverView.unmount()')
        const sourceFiles = ['src/views/CanvasView.vue', 'src/components/canvas/CanvasStage.vue', 'src/components/canvas/NodeHoverPreview.vue', 'src/utils/canvasHoverPreview.ts', 'src/utils/nodeHoverPreview.ts', 'src/services/imageCache.ts']
        const sourceHashes = Object.fromEntries(sourceFiles.filter(file => fs.existsSync(path.join(root, file))).map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]))
        const report = { startedAt, endedAt: new Date().toISOString(), passed: results.every(result => result.passed), boundary: 'Production CanvasView/Stage/UI with stub API and useCanvasRoom; real Yjs adapters and IndexedDB cache; trusted CDP input, no backend, native OS input, package or release validation.', sourceHashes, results, screenshots, runtimeErrors }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2))
        console.log(JSON.stringify({ passed: report.passed, evidence, results: results.map(({ name, passed, error }) => ({ name, passed, error })) }, null, 2))
        process.exitCode = report.passed ? 0 : 1
    } finally { socket?.close(); terminate(electron); terminate(vite); fs.closeSync(output) }
}
main().catch(error => { fs.writeFileSync(path.join(evidence, 'failure.txt'), String(error.stack || error)); console.error(error); process.exitCode = 1 })
