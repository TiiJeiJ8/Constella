// Isolated production Vue/Konva/NodeHoverPreview integration in Electron's
// Chromium. CDP input is used for mouse, wheel, keyboard and dragging; fixtures
// never connect a room, a backend or real user storage.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), crypto = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..')
const evidence = path.join(root, '.cache/hover-card-integration/browser')
const runDir = path.join(evidence, `run-${Date.now()}`)
fs.mkdirSync(runDir, { recursive: true })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const results = [], performanceResults = [], exceptions = [], requests = []
async function until(check, label, timeout = 60000) {
    const deadline = Date.now() + timeout
    let lastError
    while (Date.now() < deadline) {
        try { const value = await check(); if (value) return value } catch (error) { lastError = error }
        await delay(50)
    }
    throw new Error(`Timeout ${label}${lastError ? `: ${lastError.message}` : ''}`)
}
async function port() {
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const number = server.address().port
    await new Promise(resolve => server.close(resolve))
    return number
}
function terminate(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
}
function node(id, options = {}) {
    return { id, x: 120, y: 140, width: 200, height: 140, rotation: 0, zIndex: 0, shape: 'rect',
        content: { kind: 'text', data: `Node ${id}\nPreview content remains read only.` },
        rectConfig: { width: 200, height: 140, fill: '#fafaff', stroke: '#64748b', strokeWidth: 2, cornerRadius: 8, shadowBlur: 10 }, ...options }
}
async function main() {
    const vitePort = await port(), debugPort = await port()
    const output = fs.openSync(path.join(runDir, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite';import vue from '@vitejs/plugin-vue';import path from 'node:path';
        const fixture={name:'hover-integration',configureServer(s){s.middlewares.use('/__hover-test',(_q,r)=>{r.setHeader('Content-Type','text/html');r.end('<!doctype html><html><body></body></html>')})}};
        const server=await createServer({configFile:false,cacheDir:${JSON.stringify(require('./test-support/test-runtime.cjs').temporaryDirectory('vite'))},plugins:[fixture,vue()],resolve:{alias:{'@':path.resolve('src'),'@muyajs/core':path.resolve('vendor/muya/src/index.ts')}},optimizeDeps:{entries:['scripts/validate-hover-preview-browser-fixture.ts']},define:{__APP_VERSION__:JSON.stringify('v1.4.4')},server:{host:'127.0.0.1',port:${vitePort},strictPort:true}});await server.listen();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], { cwd: root, windowsHide: true, stdio: ['ignore', output, output] })
    const mainFile = path.join(runDir, 'electron-test.cjs')
    fs.writeFileSync(mainFile, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();let win;app.whenReady().then(()=>{win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{offscreen:true,backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__hover-test')});app.on('window-all-closed',()=>app.quit());`)
    let electron, socket, call, evaluate
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/__hover-test`)).ok, 'Vite')
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
        electron = spawn(require('electron'), [mainFile, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'], { cwd: root, env, windowsHide: true, stdio: ['ignore', output, output] })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'Chromium')
        socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let id = 0
        const pending = new Map()
        socket.on('message', bytes => {
            const value = JSON.parse(bytes)
            if (value.method === 'Runtime.exceptionThrown') exceptions.push(value.params.exceptionDetails)
            if (value.method === 'Network.requestWillBeSent') requests.push(value.params.request.url)
            const task = pending.get(value.id)
            if (!task) return
            pending.delete(value.id); clearTimeout(task.timer)
            value.error ? task.reject(new Error(value.error.message)) : task.resolve(value.result)
        })
        call = (method, params = {}) => new Promise((resolve, reject) => {
            const key = ++id
            const timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP ${method} timeout`)) }, 60000)
            pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params }))
        })
        evaluate = async expression => {
            const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
            if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text)
            return response.result?.value
        }
        await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable')
        await call('Page.navigate', { url: `http://127.0.0.1:${vitePort}/__hover-test` })
        await until(() => evaluate('document.readyState === "complete"'), 'document')
        await evaluate(`import('/scripts/validate-hover-preview-browser-fixture.ts')`)
        const fixture = (name, ...args) => evaluate(`window.__hoverFixture.${name}(...${JSON.stringify(args)})`)
        const snap = () => fixture('snapshot')
        const mount = async config => { await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }); return fixture('mount', config || {}) }
        const move = p => call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p })
        const press = (p, button = 'left', count = 1) => call('Input.dispatchMouseEvent', { type: 'mousePressed', ...p, button, buttons: button === 'right' ? 2 : 1, clickCount: count })
        const release = (p, button = 'left', count = 1) => call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p, button, buttons: 0, clickCount: count })
        const click = async (p, button = 'left', count = 1) => { await move(p); await press(p, button, count); await release(p, button, count); await delay(40) }
        const wheel = (p, deltaY = 100) => call('Input.dispatchMouseEvent', { type: 'mouseWheel', ...p, deltaX: 0, deltaY })
        const key = async (key, code, modifiers = 0) => {
            await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode: key === 'Escape' ? 27 : key === 'Delete' ? 46 : key === ' ' ? 32 : undefined })
            await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers })
        }
        const open = async id => { const p = await fixture('point', id); await move(p); await until(async () => (await snap()).preview?.nodeId === id, `open ${id} at ${JSON.stringify(p)}`, 2500); return p }
        const noCard = async label => { await delay(70); assert.equal((await snap()).cards, 0, label) }
        const check = async (name, operation) => {
            const start = Date.now(); await operation()
            results.push({ name, passed: true, elapsedMs: Date.now() - start })
            console.log(`PASS ${name}`)
        }
        const screenshot = async name => {
            const shot = await call('Page.captureScreenshot', { format: 'png' })
            fs.writeFileSync(path.join(runDir, `${name}.png`), Buffer.from(shot.data, 'base64'))
        }

        for (const dpr of [1, 2]) for (const shape of ['rect', 'ellipse', 'diamond']) {
            await check(`CSS coordinates, offset/pan/scale/37deg ${shape}, DPR ${dpr}`, async () => {
                await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: dpr, mobile: false })
                await mount({ nodes: [node('rotated', { shape, rotation: 37 })], viewport: { x: 110, y: 55, scale: 0.45 } })
                await open('rotated')
                const current = await snap(), expected = await fixture('expectedBounds', 'rotated')
                assert.equal(current.media.dpr, dpr)
                for (const dimension of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(current.preview.bounds[dimension] - expected[dimension]) < 0.01, dimension)
                assert.equal(current.cards, 1)
                assert.equal((current.events.select || []).length, 0)
                assert.equal((current.events.update || []).length, 0)
            })
        }
        await call('Emulation.clearDeviceMetricsOverride')
        await check('highest z and native ellipse/diamond corners do not hit covered nodes', async () => {
            for (const shape of ['ellipse', 'diamond']) {
                await mount({ nodes: [node('bottom'), node('top', { shape, zIndex: 4 })] })
                await open('top')
                await move(await fixture('point', 'top', 0.02, 0.02))
                await until(async () => (await snap()).preview.nodeId === 'bottom', 'uncovered corner')
            }
            await mount({ nodes: [node('equal-first'), node('equal-last')] })
            await open('equal-last')
        })
        await check('remote cursor decorations do not intercept node preview', async () => {
            await mount({ remoteCursors: [{ clientId: 2, user: { id: 'peer', name: 'Fixture peer', color: '#f00' }, cursor: { x: 220, y: 210 } }] })
            await open('a')
        })
        await check('350ms settle, quick pass, six-pixel movement reset', async () => {
            await mount()
            const p = await fixture('point', 'a')
            await move(p); await delay(160); assert.equal((await snap()).cards, 0)
            await move({ x: p.x + 7, y: p.y }); await delay(220); assert.equal((await snap()).cards, 0)
            await until(async () => (await snap()).cards === 1, 'delayed after move')
            await mount(); await move(p); await delay(100); await move({ x: 970, y: 680 }); await delay(400); await noCard('quick pass')
        })
        await check('240ms bridge permits card entry and immediate source return', async () => {
            await mount(); const source = await open('a'), card = await fixture('cardPoint')
            await move(card); await delay(350); assert.equal((await snap()).cards, 1)
            await move(source); await delay(25); assert.equal((await snap()).cards, 1)
            await move({ x: 950, y: 650 }); await delay(100); assert.equal((await snap()).cards, 1)
            await delay(180); await noCard('blank close')
        })
        await check('wheel immediately closes and re-hits after 160ms without pointermove', async () => {
            // Keep the destination outside the source card's wide overlay so
            // the wheel reaches Konva and exercises the camera re-hit path.
            await mount({ nodes: [node('a'), node('b', { x: 1800 })] })
            await open('a')
            const destination = await fixture('point', 'b')
            await wheel(destination, 30)
            await noCard('wheel immediate hide')
            await delay(200); assert.equal((await snap()).cards, 0)
            await until(async () => (await snap()).preview.nodeId === 'b', 'wheel target')
        })
        await check('wheel across threshold and continuous wheel do not retain cards', async () => {
            await mount({ viewport: { x: 80, y: 45, scale: 0.44 } })
            const p = await open('a')
            await wheel(p, -100); await delay(550); await noCard('threshold')
            for (let index = 0; index < 4; index++) { await wheel(p, 40); await delay(100); assert.equal((await snap()).cards, 0) }
            await until(async () => (await snap()).cards === 1, 'continuous wheel rest')
        })
        await check('card wheel stays in card and does not zoom or pan Stage', async () => {
            await mount({ nodes: [node('a', { content: { kind: 'text', data: 'Long paragraph. '.repeat(300) } })] })
            await open('a'); const before = (await snap()).transform
            await wheel(await fixture('cardPoint'), 200); await delay(200)
            assert.deepEqual((await snap()).transform, before)
            assert.equal((await snap()).cards, 1)
            await screenshot('card-wheel')
        })
        await check('Escape suppresses source until leave or changed target', async () => {
            await mount(); const p = await open('a'); await key('Escape', 'Escape'); await noCard('Escape')
            await move({ x: p.x + 1, y: p.y }); await delay(500); await noCard('suppressed')
            await move({ x: 950, y: 650 }); await move(p); await until(async () => (await snap()).cards === 1, 'suppression release')
            await fixture('nativeEvent', 'focus-card'); await key('Escape', 'Escape'); await noCard('card Escape')
            await move({ x: p.x + 2, y: p.y }); await delay(500); await noCard('card Escape suppression')
        })
        await check('card focus and body-focused selected text block canvas Delete/Undo/Space', async () => {
            await mount(); await fixture('nativeEvent', 'select', { id: 'a' }); await open('a')
            await fixture('nativeEvent', 'focus-card')
            await key('Delete', 'Delete'); await key('z', 'KeyZ', 2); await key(' ', 'Space')
            assert.equal((await snap()).cards, 1)
            await fixture('nativeEvent', 'select-card-text')
            await key('Delete', 'Delete'); await key('z', 'KeyZ', 2); await key(' ', 'Space')
            const current = await snap()
            assert.equal((current.events.delete || []).length, 0)
            assert.equal((current.events.undo || []).length, 0)
            assert.equal(current.cards, 1)
            await fixture('nativeEvent', 'clear-selection')
        })
        await check('primary single/double click retain selection/open behavior', async () => {
            await mount(); const p = await open('a'); await click(p); await noCard('click close')
            assert.deepEqual((await snap()).events.select.at(-1), ['a'])
            await click(p, 'left', 1); await click(p, 'left', 2)
            assert.equal((await snap()).events.open.at(-1), 'a')
        })
        await check('node drag/transform/selection/pan gestures cancel hover', async () => {
            await mount(); let p = await open('a'); await press(p); await move({ x: p.x + 30, y: p.y + 20 }); await release({ x: p.x + 30, y: p.y + 20 }); await noCard('node drag')
            assert.ok((await snap()).events.update?.length)
            await mount(); await open('a'); await fixture('nativeEvent', 'transformstart', { id: 'a' }); await noCard('transformstart')
            await move(await fixture('point', 'a')); await delay(400); await noCard('active transformer')
            await fixture('nativeEvent', 'transformend', { id: 'a' })
            await mount(); await open('a'); await press({ x: 950, y: 620 }); await move({ x: 900, y: 580 }); await noCard('box selection'); await release({ x: 900, y: 580 })
            await mount(); p = await open('a'); await call('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }); await noCard('Space'); await press(p); await move({ x: p.x + 20, y: p.y + 10 }); await release({ x: p.x + 20, y: p.y + 10 }); await key(' ', 'Space')
        })
        await check('secondary click/menu and secondary pan preserve existing behavior', async () => {
            await mount(); let p = await open('a'); await click(p, 'right'); await noCard('context menu')
            assert.equal(await evaluate('!!document.querySelector(".ct-context-menu")'), true)
            await key('Escape', 'Escape')
            await mount(); p = await open('a'); const before = (await snap()).transform
            await press(p, 'right'); await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x + 45, y: p.y + 30, button: 'right', buttons: 2 }); await release({ x: p.x + 45, y: p.y + 30 }, 'right'); await noCard('secondary pan')
            assert.notDeepEqual((await snap()).transform, before)
            assert.equal(await evaluate('!!document.querySelector(".ct-context-menu")'), false)
        })
        await check('tool/edge creation/editor/mode disable close and prevent reopening', async () => {
            await mount({ nodes: [node('a'), node('b', { x: 650 })] }); await open('a')
            await fixture('patch', { activeTool: 'edge' }); await noCard('tool')
            await click(await fixture('point', 'a')); await click(await fixture('point', 'b'))
            assert.equal((await snap()).events.edge?.length, 1)
            await fixture('patch', { activeTool: 'select' }); await open('a'); await fixture('patch', { editor: true }); await noCard('editor')
            await move(await fixture('point', 'a')); await delay(400); await noCard('editor disabled')
            await fixture('patch', { editor: false }); await open('a'); await fixture('patch', { enabled: false }); await noCard('mode disabled')
        })
        await check('readonly allows preview and blocks node writes', async () => {
            await mount({ readOnly: true }); const p = await open('a')
            await press(p); await move({ x: p.x + 30, y: p.y + 20 }); await release({ x: p.x + 30, y: p.y + 20 }); await key('Delete', 'Delete')
            const current = await snap(); assert.equal((current.events.update || []).length, 0); assert.equal((current.events.delete || []).length, 0)
        })
        await check('touch pointer never creates hover preview', async () => {
            await mount(); await fixture('nativeEvent', 'touch', await fixture('point', 'a')); await delay(500); await noCard('touch')
        })
        await check('no-hover media suppresses preview (Chromium mobile emulation)', async () => {
            await fixture('unmount')
            await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
            await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: true })
            await mount()
            const media = (await snap()).media
            assert.equal(media.hover, false, 'mobile emulation must supply a no-hover device')
            await move(await fixture('point', 'a')); await delay(450); await noCard('no hover')
            await fixture('unmount'); await call('Emulation.setTouchEmulationEnabled', { enabled: false }); await call('Emulation.clearDeviceMetricsOverride')
        })
        await check('blur/visibility/outer leave/unmount cancel pending and open cards', async () => {
            for (const event of ['blur', 'hidden']) {
                await mount(); await open('a'); await fixture('nativeEvent', event); await noCard(event)
                await mount(); await move(await fixture('point', 'a')); await delay(150); await fixture('nativeEvent', event); await delay(400); await noCard(`${event} pending`)
            }
            await mount(); await open('a'); await move({ x: 4, y: 4 }); await noCard('outside')
            await mount(); await move(await fixture('point', 'a')); await fixture('unmount'); await delay(450)
            assert.equal(await evaluate('document.querySelectorAll("[data-canvas-hover-preview]").length'), 0)
        })
        await check('remote deletion/occlusion revalidates actual current hit canvas', async () => {
            await mount(); const p = await open('a')
            await fixture('patch', { nodes: [node('a'), node('new-top', { zIndex: 100 })] }); await noCard('new occluder')
            await until(async () => (await snap()).preview.nodeId === 'new-top', 'new top after draw')
            await fixture('patch', { nodes: [] }); await noCard('deleted')
            await move(p); await delay(400); await noCard('empty')
        })

        for (const count of [100, 500, 1000]) await check(`${count} visible nodes: idle zero hits, sweep bounded, singleton DOM`, async () => {
            const nodes = Array.from({ length: count }, (_, index) => node(`perf-${index}`, { x: (index % 40) * 60, y: Math.floor(index / 40) * 56, width: 48, height: 44, rectConfig: { width: 48, height: 44, fill: '#e2e8f0', stroke: '#64748b', shadowBlur: 0 } }))
            await mount({ nodes, viewport: { x: 20, y: 20, scale: 0.34 } })
            await fixture('resetMetrics'); await delay(600)
            let current = await snap(); assert.equal(current.metrics.hits, 0)
            assert.equal(current.renderedNodes, count)
            await fixture('sampleFrames', true)
            const start = Date.now(), moves = 90
            for (let index = 0; index < moves; index++) {
                await move(await fixture('point', `perf-${(index * 13) % count}`))
                await delay(4)
            }
            await fixture('sampleFrames', false)
            current = await snap()
            assert.ok(current.metrics.hits <= moves + 2, JSON.stringify(current.metrics))
            assert.ok(current.metrics.maxCards <= 1)
            const hitCount = current.metrics.hits
            await delay(450); await open(`perf-${((moves - 1) * 13) % count}`)
            current = await snap(); assert.equal(current.cards, 1); assert.ok(current.metrics.maxCards <= 1)
            const idleHits = current.metrics.hits
            await delay(600); assert.equal((await snap()).metrics.hits, idleHits)
            const times = current.metrics.frameTimes.filter(ms => ms < 1000).sort((a, b) => a - b)
            performanceResults.push({ nodeCount: count, renderedNodes: current.renderedNodes, moveEvents: moves, sweepDurationMs: Date.now() - start - 1050, hoverHitTests: hitCount, hoverHitCostMs: current.metrics.hitMs, previewMounts: current.metrics.mounts, maxCards: current.metrics.maxCards, frameSamples: times.length, p95FrameMs: times[Math.floor(times.length * .95)] || 0, longFramesOver32Ms: times.filter(ms => ms > 32).length, idleObservationMs: 1200, idleHitTests: 0 })
            if (count === 1000) await screenshot('1000-nodes-single-preview')
        })
        await check('no remote media requests or uncaught renderer exceptions', async () => {
            assert.deepEqual(exceptions, [])
            assert.deepEqual(requests.filter(url => /^https?:/i.test(url) && !url.startsWith(`http://127.0.0.1:${vitePort}/`)), [])
        })
        const hashes = Object.fromEntries(['src/components/canvas/CanvasStage.vue', 'src/composables/useCanvasHoverPreview.ts', 'src/components/canvas/NodeHoverPreview.vue', 'src/utils/nodeHoverPreview.ts', 'scripts/validate-hover-preview-browser-fixture.ts', 'scripts/validate-hover-preview-browser.cjs'].map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]))
        const result = { measuredAt: new Date().toISOString(), passed: true, tests: results, performance: performanceResults, sourceSha256: hashes, runtime: await call('Browser.getVersion'), limitations: ['Isolated real production CanvasStage + NodeHoverPreview fixture; no room/Yjs/backend connection.', 'Pointer/mouse/wheel/keyboard use CDP input. Transform lifecycle, document visibility and blur are explicitly dispatched to exercise cleanup.', '100/500/1000-node performance observations use software-rendered offscreen Chromium and short bounded sampling, not a 60-second desktop benchmark.'], exceptions }
        fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2))
        fs.writeFileSync(path.join(evidence, 'latest-result.json'), JSON.stringify({ ...result, evidenceDir: runDir }, null, 2))
        console.log(`Browser hover preview: ${results.length} groups passed. Evidence: ${runDir}`)
    } catch (error) {
        if (call) {
            try { const shot = await call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(runDir, 'failure.png'), Buffer.from(shot.data, 'base64')) } catch {}
            try { fs.writeFileSync(path.join(runDir, 'last-state.json'), JSON.stringify(await evaluate('window.__hoverFixture?.snapshot()'), null, 2)) } catch {}
        }
        fs.writeFileSync(path.join(runDir, 'failure.json'), JSON.stringify({ error: String(error.stack || error), tests: results, performance: performanceResults, exceptions }, null, 2))
        throw error
    } finally {
        socket?.close(); terminate(electron); terminate(vite); fs.closeSync(output)
    }
}
main().then(() => process.exit(0)).catch(error => { console.error(error); console.error(`Evidence: ${runDir}`); process.exit(1) })
