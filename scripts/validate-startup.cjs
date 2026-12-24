// Launches only owned processes with isolated profiles/data. Normal GPU by default.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), os = require('node:os')
const { spawn, spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const WebSocket = createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..'), args = process.argv.slice(2)
const option = (key, fallback) => args.includes(key) ? args[args.indexOf(key) + 1] : fallback
const executable = option('--exe', null), mode = executable ? 'packaged' : 'dev'
const sourceRef = option('--source-ref', null)
const frozenRoot = option('--frozen-root', null)
const appRoot = frozenRoot ? path.resolve(frozenRoot) : root
const evidence = path.resolve(option('--out', path.join(root, '.cache/startup', `run-${Date.now()}`)))
const count = Number(option('--samples', '3')), timeout = Number(option('--timeout', '180000'))
const behavior = args.includes('--behavior')
const backendConflict = args.includes('--backend-conflict')
const hmr = args.includes('--hmr')
const nativeWindow = args.includes('--native-window')
if (hmr && executable) throw Error('--hmr requires the real development server')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
fs.mkdirSync(evidence, { recursive: true })
const scratch = require('./test-support/test-runtime.cjs').temporaryDirectory('startup')
async function port() {
    for (let attempt = 0; attempt < 30; attempt++) {
        const server = net.createServer(), number = 22000 + require('node:crypto').randomInt(24000)
        try {
            await new Promise((resolve, reject) => { server.once('error', reject); server.listen(number, '0.0.0.0', resolve) })
            await new Promise(resolve => server.close(resolve)); return number
        } catch (error) { if (!['EACCES', 'EADDRINUSE'].includes(error.code)) throw error }
    }
    throw Error('Unable to reserve validation port')
}
function stop(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
}
async function until(check, label, limit = timeout) {
    const end = Date.now() + limit
    while (Date.now() < end) { if (await check()) return; await wait(40) }
    throw Error(`Timeout: ${label}`)
}
const samples = []
let baselineSource
if (sourceRef && !frozenRoot) {
    baselineSource = path.join(scratch, 'baseline-source')
    fs.mkdirSync(baselineSource, { recursive: true })
    const archive = path.join(scratch, 'baseline-source.zip')
    const archived = spawnSync('git', ['archive', '--format=zip', `--output=${archive}`, sourceRef, 'src', 'index.html'], { cwd: root, encoding: 'utf8' })
    if (archived.status !== 0) throw Error(archived.stderr)
    const extracted = spawnSync(require('7zip-bin').path7za, ['x', '-y', `-o${baselineSource}`, archive], { windowsHide: true, encoding: 'utf8' })
    if (extracted.status !== 0) throw Error(extracted.stderr)
}
async function run(index, warm) {
    const out = path.join(evidence, `${warm ? 'preserved' : 'new'}-${index}`)
    const profile = path.join(scratch, `profile-${index}`), data = path.join(scratch, `data-${index}`)
    fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(data, { recursive: true })
    const dp = await port(), bp = await port(), vp = mode === 'dev' ? await port() : null
    const url = vp ? `http://127.0.0.1:${vp}` : null
    const log = fs.openSync(path.join(out, 'runtime.log'), 'w')
    const configDir = path.join(data, 'config'); fs.mkdirSync(configDir, { recursive: true })
    fs.writeFileSync(path.join(configDir, 'default.yaml'), `database:\n  type: sqlite\n  sqlite:\n    filepath: ${JSON.stringify(path.join(data, 'sqlite.db'))}\nyjs:\n  persistence:\n    type: leveldb\n    leveldbPath: ${JSON.stringify(path.join(data, 'yjs'))}\n`)
    const env = { ...process.env, PORT: String(bp), CONSTELLA_CONFIG_DIR: configDir, CONSTELLA_STARTUP_TEST: 'true',
        CONSTELLA_USER_CONFIG_DIR: data, CONSTELLA_BACKEND_CWD: data, JWT_SECRET: require('node:crypto').randomBytes(48).toString('hex'),
        CORS_ORIGIN: 'null', LOG_LEVEL: 'warn', CONSTELLA_SERVER_NAME: 'Constella isolated startup validation' }
    delete env.ELECTRON_RUN_AS_NODE; delete env.SKIP_BACKEND; delete env.VITE_DEV_SERVER_URL
    const t = performance.now(), result = { mode, index, warm, normalGpu: !args.includes('--disable-gpu'), errors: [], samplesOrigin: 'real application', profile, checks: [] }
    let vite, child, socket, baselineBackend, occupiedPort, nativeProbe
    try {
        if (backendConflict) {
            occupiedPort = net.createServer()
            await new Promise((resolve, reject) => { occupiedPort.once('error', reject); occupiedPort.listen(bp, '0.0.0.0', resolve) })
        }
        if (url) {
            // Use real config; omit only the launcher to control the isolated Electron process ourselves.
            let configFile = undefined
            if (sourceRef && !frozenRoot) {
                configFile = path.join(root, `.startup-baseline-${process.pid}.config.ts`)
                const original = spawnSync('git', ['show', `${sourceRef}:vite.config.ts`], { cwd: root, encoding: 'utf8' })
                if (original.status !== 0) throw Error(original.stderr)
                fs.writeFileSync(configFile, original.stdout)
            }
            const baselinePlugin = sourceRef && !frozenRoot ? `const baseline={name:'fixed-baseline-source',enforce:'pre',load(id){if(id.includes('?'))return;const rel=path.relative(process.cwd(),id).replaceAll('\\\\','/');if(!rel.startsWith('src/')||!/[.](vue|ts|css)$/.test(rel))return;const file=path.join(${JSON.stringify(baselineSource)},rel);if(fs.existsSync(file))return fs.readFileSync(file,'utf8');},transformIndexHtml(){return fs.readFileSync(${JSON.stringify(path.join(baselineSource, 'index.html'))},'utf8');}};config.plugins.unshift(baseline);` : ''
            const code = `import {createServer,loadConfigFromFile} from 'vite';import path from 'node:path';import fs from 'node:fs';const {config}=await loadConfigFromFile({command:'serve',mode:'development'},${JSON.stringify(configFile)});config.plugins=config.plugins.flat(Infinity).filter(p=>p.name!=='vite-plugin-electron');${baselinePlugin}const server=await createServer({...config,configFile:false,cacheDir:${JSON.stringify(path.join(scratch, `deps-${index}`))},server:{...config.server,host:'127.0.0.1',port:${vp},strictPort:true}});await server.listen();`
            vite = spawn(process.execPath, ['--input-type=module', '-e', code], { cwd: appRoot, env, windowsHide: true, stdio: ['ignore', log, log] })
            await until(async () => { try { return (await fetch(url)).ok } catch { return false } }, 'Vite')
            result.viteReadyMs = performance.now() - t; env.VITE_DEV_SERVER_URL = url
        }
        const launchArgs = [`--user-data-dir=${profile}`, `--remote-debugging-port=${dp}`, '--remote-debugging-address=127.0.0.1', '--no-first-run']
        if (args.includes('--disable-gpu')) launchArgs.push('--disable-gpu')
        if (nativeWindow) {
            nativeProbe = spawn('powershell.exe', ['-NoProfile', '-File', path.join(root, 'scripts/watch-startup-window.ps1'), '-EvidenceDirectory', out], { windowsHide: true, stdio: ['ignore', log, log] })
            await until(() => fs.existsSync(path.join(out, 'native-probe-ready')), 'native window probe ready')
        }
        const processAt = performance.now(), processEpoch = Date.now()
        let devEntry = appRoot
        if (sourceRef && !frozenRoot) {
            devEntry = path.join(scratch, 'baseline-electron')
            fs.mkdirSync(devEntry, { recursive: true })
            const asar = require('@electron/asar'), archive = path.join(root, 'release/startup-baseline/win-unpacked/resources/app.asar')
            for (const name of ['main.js', 'preload.js']) fs.writeFileSync(path.join(devEntry, name), asar.extractFile(archive, `dist-electron/${name}`))
            fs.writeFileSync(path.join(devEntry, 'package.json'), JSON.stringify({ type: 'module', main: 'main.js', version: '1.4.4' }))
            // Baseline dev main resolves ../server from its bundled location. Skip its launcher
            // and start the preserved bundled server ourselves with a fully isolated cwd.
            env.SKIP_BACKEND = 'true'
            const payload = path.join(root, 'release/startup-baseline/win-unpacked/resources')
            baselineBackend = spawn(path.join(payload, 'node-runtime/win-x64/node.exe'), [path.join(payload, 'server/dist/server.js')], { cwd: data, env, windowsHide: true, stdio: ['ignore', log, log] })
            result.baselineHarness = 'Preserved baseline main (SKIP_BACKEND) plus separately spawned original bundled backend; shell has no baseline 1s delay. Renderer measurements use navigation-relative time. Source reads frozen Git archive.'
        }
        // Electron owns a GUI window. SW_HIDE can suppress the native window
        // even though Chromium still paints and reports visibility internally.
        child = spawn(executable ? path.resolve(executable) : require('electron'), executable ? launchArgs : [devEntry, ...launchArgs], { cwd: out, env, windowsHide: false, stdio: ['ignore', log, log] })
        if (nativeWindow) fs.writeFileSync(path.join(out, 'native-probe-pid'), String(child.pid))
        let target
        await until(async () => {
            if (child.exitCode !== null) throw Error(`Application exited ${child.exitCode}`)
            try { target = (await (await fetch(`http://127.0.0.1:${dp}/json/list`)).json()).find(x => x.type === 'page' && (url ? x.url.startsWith(url) : x.url.startsWith('file:'))); return target } catch { return false }
        }, 'application document')
        result.documentTargetMs = performance.now() - processAt
        socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let id = 0; const pending = new Map()
        socket.on('message', bytes => {
            const x = JSON.parse(bytes)
            if (x.method === 'Runtime.exceptionThrown') result.errors.push(x.params.exceptionDetails)
            const request = pending.get(x.id)
            if (request) { pending.delete(x.id); clearTimeout(request.timer); x.error ? request.reject(Error(x.error.message)) : request.resolve(x.result) }
        })
        const call = (method, params = {}) => new Promise((resolve, reject) => {
            const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(Error(method)) }, timeout)
            pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params }))
        })
        await call('Runtime.enable')
        const evaluate = async expression => {
            const value = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
            if (value.exceptionDetails) throw Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text)
            return value.result?.value
        }
        await until(async () => {
            const response = await call('Runtime.evaluate', { returnByValue: true, expression: `(()=>{const main=document.querySelector('.home-view .main-content'),button=document.querySelector('.connect-btn'),r=button?.getBoundingClientRect(),s=window.__CONSTELLA_STARTUP__;return {home:!!main,opacity:main?getComputedStyle(main).opacity:0,interactive:!!r&&!!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('.connect-btn'),startup:s?.snapshot?.(),now:performance.now(),origin:performance.timeOrigin,paint:performance.getEntriesByType('paint').map(e=>({name:e.name,start:e.startTime}))}})()` })
            const d = response.result?.value
            if (d?.home && !result.observedHomeMs) result.observedHomeMs = performance.now() - processAt
            if (d?.startup?.marks?.shellVisible && !result.observedShellMs) result.observedShellMs = performance.now() - processAt
            result.renderer = d
            if (d?.startup?.marks?.shellVisible != null && d.origin) {
                result.processToShellMs = d.origin + d.startup.marks.shellVisible - processEpoch
                const fcp = d.paint?.find(entry => entry.name === 'first-contentful-paint')
                if (fcp) result.processToFirstContentfulPaintMs = d.origin + fcp.start - processEpoch
            }
            if (d?.interactive && Number(d.opacity) >= .99) { result.interactiveMs = performance.now() - processAt; result.commandToInteractiveMs = performance.now() - t; return true }
            if (d?.startup?.marks?.interactive && !result.tutorialSkipped) {
                // First launch can offer the canvas tutorial above the home controls.
                result.tutorialSkipped = await evaluate(`(() => {
                    const skip = document.querySelector('.dialog-overlay .cancel-btn')
                    if (!['跳过', 'Skip'].includes(skip?.textContent.trim())) return false
                    skip.click()
                    return true
                })()`)
            }
            return false
        }, 'interactive home')
        const shot = await call('Page.captureScreenshot', { format: 'png' })
        fs.writeFileSync(path.join(out, 'home.png'), Buffer.from(shot.data, 'base64'))
        if (nativeWindow) {
            await until(() => fs.existsSync(path.join(out, 'native-window-visible.json')), 'native visible window')
            const observed = JSON.parse(fs.readFileSync(path.join(out, 'native-window-visible.json')))
            result.nativeWindow = { ...observed, processToVisibleMs: observed.epochMs - processEpoch,
                visibleToContentMs: processEpoch + Math.max(result.processToShellMs, result.processToFirstContentfulPaintMs) - observed.epochMs }
            if (result.nativeWindow.visibleToContentMs > 500) throw Error('Visible window waited over 500ms for startup content')
            result.checks.push('Win32-visible main window to shell/contentful paint within 500ms')
        }
        if (hmr) {
            const assert = require('node:assert/strict')
            const source = path.join(root, 'src/views/HomeView.css')
            const original = fs.readFileSync(source)
            const marker = `hmr-${process.pid}-${index}-${warm}`
            const edited = Buffer.concat([original, Buffer.from(`\n.home-view { --constella-hmr-probe: ${marker}; }\n`)])
            const before = await evaluate('({origin:performance.timeOrigin,animation:window.__CONSTELLA_STARTUP__.snapshot().marks.animationStarted,id:JSON.parse(localStorage.getItem("settings")).userId})')
            try {
                fs.writeFileSync(source, edited)
                await until(() => evaluate(`getComputedStyle(document.querySelector('.home-view')).getPropertyValue('--constella-hmr-probe').trim()===${JSON.stringify(marker)}`), 'source CSS HMR')
                const after = await evaluate('({origin:performance.timeOrigin,animation:window.__CONSTELLA_STARTUP__.snapshot().marks.animationStarted,id:JSON.parse(localStorage.getItem("settings")).userId})')
                assert.deepEqual(after, before, 'CSS HMR must retain renderer, one-time animation and account identity')
                result.checks.push('actual source CSS HMR updates styles without renderer reload, repeated intro or identity change')
                // Chokidar can coalesce a write and immediate restoration. Allow
                // its atomic-write window to finish before testing a second edit.
                await wait(400)
            } finally {
                if (!fs.readFileSync(source).equals(edited)) throw Error('HMR source changed concurrently; preserved current file for manual reconciliation')
                fs.writeFileSync(source, original)
            }
            await until(() => evaluate('!getComputedStyle(document.querySelector(".home-view")).getPropertyValue("--constella-hmr-probe").trim()'), 'original source CSS restored by HMR')
        }
        if (backendConflict) {
            const assert = require('node:assert/strict')
            await until(() => evaluate('window.electron.getBackendStatus().then(status=>status.phase==="failed")'), 'port-conflict failure status')
            const failed = await evaluate('window.electron.getBackendStatus()')
            assert.equal(failed.phase, 'failed')
            assert.ok(!fs.readFileSync(path.join(out, 'runtime.log'), 'utf8').includes('[Startup] backendReady'), 'Occupied port must never be reported ready')
            result.checks.push('actual port conflict reports failure without a false ready')
            await new Promise(resolve => occupiedPort.close(resolve)); occupiedPort = null
            await until(() => evaluate(`window.electron.retryBackend().then(status=>status.phase==='ready'&&status.generation!==${JSON.stringify(failed.generation)})`), 'explicit backend retry after old process exit')
            const ready = await evaluate('window.electron.getBackendStatus()')
            assert.equal((await fetch(`http://127.0.0.1:${ready.port}/health`)).ok, true)
            assert.equal((await evaluate('window.electron.retryBackend()')).generation, ready.generation, 'Retry while running must not spawn a duplicate')
            result.checks.push('explicit retry reaches real HTTP ready with a new generation; repeated retry does not spawn')
            const logText = fs.readFileSync(path.join(out, 'runtime.log'), 'utf8')
            const backendPid = Number([...logText.matchAll(/Backend process spawned with PID: (\d+)/g)].at(-1)?.[1])
            assert.ok(backendPid > 0, 'Owned backend PID missing')
            if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(backendPid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
            else process.kill(backendPid, 'SIGKILL')
            await until(() => evaluate('window.electron.getBackendStatus().then(status=>status.phase==="failed")'), 'backend crash status')
            await until(() => evaluate(`window.electron.retryBackend().then(status=>status.phase==='ready'&&status.generation!==${JSON.stringify(ready.generation)})`), 'explicit retry after crash')
            result.checks.push('owned backend crash is observable and explicit retry starts a fresh generation')
        }
        try { result.backendHealth = (await fetch(`http://127.0.0.1:${bp}/health`, { signal: AbortSignal.timeout(1500) })).ok } catch { result.backendHealth = false }
        if (behavior && !sourceRef) {
            const assert = require('node:assert/strict')
            async function check(name, expression) {
                const passed = await evaluate(expression)
                if (!passed) result.behaviorFailureState = await evaluate('({active:document.activeElement.outerHTML.slice(0,800),settings:!!document.querySelector(".settings-panel"),startup:window.__CONSTELLA_STARTUP__.snapshot()})')
                assert.ok(passed, name)
                result.checks.push(name)
            }
            async function reloadRevealed(label) {
                const origin = await evaluate('performance.timeOrigin')
                await call('Page.reload')
                await until(async () => {
                    try { return await evaluate(`performance.timeOrigin!==${origin} && !!window.__CONSTELLA_STARTUP__?.snapshot().marks.interactive`) }
                    catch (error) {
                        if (/context|navigat/i.test(String(error))) return false
                        throw error
                    }
                }, label)
            }
            await call('Page.enable')
            await check('first launch intro and usable home', 'window.__CONSTELLA_STARTUP__.snapshot().intro && !document.getElementById("app").inert && document.getElementById("constella-startup").hidden')
            await check('visible animation timing and fade', `(()=>{const m=window.__CONSTELLA_STARTUP__.snapshot().marks;return m.animationFinished-m.shellVisible>=1990&&m.interactive-m.animationFinished>=790})()`)
            await check('virgin account exists without settings being opened', '(()=>{const s=JSON.parse(localStorage.getItem("settings"));return !!s.userId&&!!s.firstName&&!!s.lastName&&!!s.avatar&&!document.querySelector(".settings-overlay")})()')
            const originalId = await evaluate('JSON.parse(localStorage.getItem("settings")).userId')
            await evaluate('document.querySelector(".settings-btn").focus();document.querySelector(".settings-btn").click()')
            await until(() => evaluate('!!document.querySelector(".settings-dialog") || !!document.querySelector(".settings-panel")'), 'lazy settings')
            await check('lazy settings focuses its dialog', '!!document.activeElement.closest("[role=dialog]")')
            await evaluate(`document.querySelector('[aria-controls="settings-section-appearance"]').click()`)
            await until(() => evaluate('document.querySelectorAll(".startup-options canvas[data-animation]").length === 2'), 'startup previews')
            await check('compact startup previews', 'Array.from(document.querySelectorAll(".startup-option")).every(option => option.clientWidth <= 160 && option.clientHeight <= 130)')
            const currentAnimation = await evaluate('JSON.parse(localStorage.getItem("settings")).startupAnimation || "stars"')
            await check('startup selection matches preference', `document.querySelector('input[name="startup-animation"]:checked').value === ${JSON.stringify(currentAnimation)}`)
            const nextAnimation = currentAnimation === 'stars' ? 'cards' : 'stars'
            await evaluate(`document.querySelector('input[name="startup-animation"][value="${nextAnimation}"]').click()`)
            await until(() => evaluate(`JSON.parse(localStorage.getItem('settings')).startupAnimation === '${nextAnimation}'`), 'save startup animation')
            await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
            await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
            await wait(600)
            await check('settings Escape returns focus to opener', 'document.activeElement.classList.contains("settings-btn")')
            await evaluate('document.querySelector(".info-btn").click()')
            await until(() => evaluate('!!document.querySelector(".about-view")'), 'lazy about')
            await evaluate('document.querySelector(".about-view .back-btn").click()')
            await until(() => evaluate('!!document.querySelector(".home-view")'), 'home return')
            await check('return home does not replay', 'document.getElementById("constella-startup").hidden && !document.querySelector(".intro-animation")')
            await reloadRevealed('reload reveal')
            await check('renderer refresh does not replay or hold for intro', '!window.__CONSTELLA_STARTUP__.snapshot().intro && window.__CONSTELLA_STARTUP__.snapshot().marks.interactive-window.__CONSTELLA_STARTUP__.snapshot().marks.targetPresentable<500')
            await check('account stable across refresh', `JSON.parse(localStorage.getItem('settings')).userId===${JSON.stringify(originalId)}`)
            await check('startup selection survives refresh', `JSON.parse(localStorage.getItem('settings')).startupAnimation === '${nextAnimation}'`)
            await evaluate(`localStorage.setItem('theme','dark');localStorage.setItem('locale','en-US')`)
            await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 660, deviceScaleFactor: 1, mobile: false })
            await reloadRevealed('dark reload')
            await check('dark theme, English and narrow word fit', 'document.documentElement.dataset.theme==="dark" && document.querySelector("#startup-word").scrollWidth<=innerWidth')
            await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
            await reloadRevealed('reduced motion')
            await check('reduced motion no animated letters', 'document.querySelector("#startup-word").getAnimations({subtree:true}).length===0')
            await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
            await call('Emulation.setEmulatedMedia', { features: [] })
            await evaluate(`window.__CONSTELLA_STARTUP__.fail(new Error('synthetic test'),()=>window.__CONSTELLA_STARTUP__.targetReady('home'),()=>window.__CONSTELLA_STARTUP__.targetReady('home'))`)
            await check('error blocks app and offers retry', '!document.getElementById("constella-startup").hidden && document.getElementById("app").inert && document.activeElement.id==="startup-retry"')
            await evaluate('document.getElementById("startup-retry").click()')
            await until(() => evaluate('document.getElementById("constella-startup").hidden'), 'retry recovery')
            await check('retry does not replay', '!window.__CONSTELLA_STARTUP__.snapshot().intro && !document.getElementById("app").inert')
            await check('backend ready is actual IPC snapshot', 'window.electron.getBackendStatus().then(s=>s.phase==="ready"&&s.port>0&&!!s.generation)')
            const backendIdentity = await evaluate('window.electron.getBackendStatus()')
            const healthIdentity = (await (await fetch(`http://127.0.0.1:${backendIdentity.port}/api/v1/health`)).json()).data
            assert.equal(backendIdentity.instanceId, healthIdentity.instanceId, 'Ready IPC must identify the actual health/mDNS server')
            assert.ok(backendIdentity.instanceId && backendIdentity.serverName && backendIdentity.version)
            await until(() => evaluate('!document.querySelector(".refresh-icon-btn").disabled'), 'LAN discovery finished')
            result.backendIdentity = { instanceId: backendIdentity.instanceId, serverName: backendIdentity.serverName, version: backendIdentity.version }
            result.discoveryIdentity = await evaluate(`window.electron.discoverLanServers(1800).then(servers=>servers.filter(s=>s.instanceId===${JSON.stringify(backendIdentity.instanceId)}).map(s=>({id:s.id,instanceId:s.instanceId,port:s.port})))`)
            await check('embedded backend appears exactly once with its real instance ID', `document.querySelectorAll('.discovery-pill[data-server-id="${backendIdentity.instanceId}"]').length===1`)
            assert.equal(result.discoveryIdentity.length, 1, 'Real LAN discovery must advertise the ready instance exactly once')
            assert.equal(result.discoveryIdentity[0].port, backendIdentity.port)
        }
        result.passed = result.errors.length === 0
    } catch (error) { result.failure = String(error.stack || error); result.passed = false }
    finally {
        socket?.close(); stop(child); stop(vite); stop(baselineBackend); stop(nativeProbe)
        if (occupiedPort) await new Promise(resolve => occupiedPort.close(resolve))
        fs.closeSync(log)
        const config = path.join(root, `.startup-baseline-${process.pid}.config.ts`)
        if (sourceRef && fs.existsSync(config)) fs.unlinkSync(config)
        fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2))
    }
    samples.push(result)
    console.log(JSON.stringify({ index, warm, interactiveMs: result.interactiveMs, commandToInteractiveMs: result.commandToInteractiveMs, passed: result.passed, failure: result.failure }))
    save()
    if (!result.passed) throw Error(result.failure || 'Renderer error')
}
function save() {
    const report = { at: new Date().toISOString(), mode, executable, cpu: os.cpus()[0]?.model, os: os.release(), node: process.version, cacheDefinition: 'New optimizer directory/profile, not OS disk cold; paired restart preserves both.', samples, statistics: {} }
    for (const warm of [false, true]) {
        const values = samples.filter(x => x.warm === warm && x.passed).map(x => x.interactiveMs).sort((a, b) => a - b)
        report.statistics[warm ? 'preserved' : 'new'] = { count: values.length, medianMs: values.length ? values[Math.floor(values.length / 2)] : null, maxMs: values.length ? Math.max(...values) : null }
    }
    fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2))
}
(async () => { for (let i = 1; i <= count; i++) { await run(i, false); await run(i, true) } })().catch(error => { console.error(error); process.exitCode = 1 })
