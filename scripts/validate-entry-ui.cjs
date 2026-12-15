// Real LoginView/HomeView in an isolated Vite + Chromium profile, with synthetic
// settings and mocked API/IPC. Never starts the application backend.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const crypto = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..')
const evidence = path.join(root, '.cache/entry-ui', `run-${Date.now()}`)
fs.mkdirSync(evidence, { recursive: true })
const results = [], layouts = [], errors = [], externalRequests = []
const observations = {}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const files = ['src/views/LoginView.vue', 'src/views/HomeView.vue', 'src/views/HomeView.css', 'src/components/base/ServerDiscoveryPopover.vue', 'src/composables/useServerDiscoveryPreview.ts', 'src/utils/discoveredServer.ts', 'src/locales/zh-CN.json', 'src/locales/en-US.json', 'src/style.css', 'scripts/entry-ui-fixture.ts', 'scripts/validate-entry-ui.cjs']
const hashes = () => Object.fromEntries(files.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]))
async function until(check, label, timeout = 15000) {
    const end = Date.now() + timeout
    while (Date.now() < end) { if (await check()) return; await delay(50) }
    throw new Error(`Timed out: ${label}`)
}
async function port() {
    const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const number = server.address().port; await new Promise(resolve => server.close(resolve)); return number
}
function terminate(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
}
async function main() {
    const startingHashes = hashes(), vitePort = await port(), debugPort = await port()
    const log = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite'; import vue from '@vitejs/plugin-vue'; import path from 'node:path';
    const page={name:'isolated-entry-ui',configureServer(server){server.middlewares.use('/__entry',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="/scripts/entry-ui-fixture.ts"></script></body></html>')})}};
    const server=await createServer({configFile:false,cacheDir:${JSON.stringify(require('./test-support/test-runtime.cjs').temporaryDirectory('vite'))},plugins:[page,vue()],resolve:{alias:{'@':path.resolve('src'),'@muyajs/core':path.resolve('vendor/muya/src/index.ts')}},optimizeDeps:{entries:['scripts/entry-ui-fixture.ts']},define:{__APP_VERSION__:JSON.stringify('v1.4.4')},server:{host:'127.0.0.1',port:${vitePort},strictPort:true,watch:{ignored:['**/.cache/**','**/release/**','**/dist-electron/**','**/.npm-cache/**','**/.electron-server-runtime*/**','**/.electron-node-runtime*/**']}}});await server.listen();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], { cwd: root, windowsHide: true, stdio: ['ignore', log, log] })
    const mainFile = path.join(evidence, 'electron-entry.cjs')
    fs.writeFileSync(mainFile, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();let win;app.whenReady().then(()=>{win=new BrowserWindow({show:false,width:1280,height:800,webPreferences:{offscreen:true,backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__entry')});app.on('window-all-closed',()=>app.quit());`)
    let electron, socket, evaluate, call
    try {
        await until(async () => { try { return (await fetch(`http://127.0.0.1:${vitePort}/__entry`)).ok } catch { return false } }, 'Vite server', 60000)
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
        electron = spawn(require('electron'), [mainFile, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'], { cwd: root, env, windowsHide: true, stdio: ['ignore', log, log] })
        let target
        await until(async () => { try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'); return target } catch { return false } }, 'Chromium', 30000)
        socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let id = 0; const pending = new Map()
        socket.on('message', bytes => {
            const value = JSON.parse(bytes)
            if (value.method === 'Runtime.exceptionThrown') errors.push(value.params.exceptionDetails)
            if (value.method === 'Network.requestWillBeSent' && /^https?:/.test(value.params.request.url) && !value.params.request.url.startsWith(`http://127.0.0.1:${vitePort}/`)) externalRequests.push(value.params.request.url)
            const task = pending.get(value.id); if (!task) return
            pending.delete(value.id); clearTimeout(task.timer)
            value.error ? task.reject(new Error(value.error.message)) : task.resolve(value.result)
        })
        call = (method, params = {}) => new Promise((resolve, reject) => {
            const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP ${method} timed out`)) }, 20000)
            pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params }))
        })
        evaluate = async expression => {
            const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
            if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
            return result.result?.value
        }
        await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable')
        await call('Page.navigate', { url: `http://127.0.0.1:${vitePort}/__entry` })
        await until(() => evaluate('document.readyState === "complete"'), 'fixture document', 60000)
        await evaluate('import("/scripts/entry-ui-fixture.ts").then(()=>true)')
        await until(() => evaluate('Boolean(window.__entryTest)'), 'real Vue fixture', 60000)
        const viewport = async (width = 1280, height = 800) => { await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await delay(50) }
        const mount = async (view = 'login', options = {}) => {
            await evaluate(`window.__entryTest.mount(${JSON.stringify(view)},${JSON.stringify(options)})`)
            await evaluate('document.getAnimations().forEach(a=>{try{a.finish()}catch{}})')
            await delay(50)
        }
        const check = async (expression, message) => assert.ok(await evaluate(expression), message)
        const test = async (name, run) => { await run(); await check('!window.__entryTest.stats.rendererErrors.length', 'Vue errors'); results.push(name); console.log(`PASS ${name}`) }
        const screenshot = async name => { const shot = await call('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(evidence, `${name}.png`), Buffer.from(shot.data, 'base64')) }
        const rect = selector => evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2}})()`)
        const move = (x, y) => call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
        const hover = async selector => { const r = await rect(selector); await move(r.cx, r.cy) }
        const click = async (selector, clickCount = 1) => {
            const r = await rect(selector); await move(r.cx, r.cy)
            await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.cx, y: r.cy, button: 'left', clickCount })
            await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.cx, y: r.cy, button: 'left', clickCount })
        }
        const key = async (value, modifiers = 0) => {
            const vk = { Enter: 13, Escape: 27, Tab: 9, ' ': 32 }[value] || value.toUpperCase().charCodeAt(0)
            await call('Input.dispatchKeyEvent', { type: 'keyDown', key: value, code: value === ' ' ? 'Space' : value, modifiers, windowsVirtualKeyCode: vk, ...(value === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) })
            await call('Input.dispatchKeyEvent', { type: 'keyUp', key: value, code: value === ' ' ? 'Space' : value, modifiers, windowsVirtualKeyCode: vk })
        }
        const type = async (selector, text) => { await click(selector); await key('a', 2); await call('Input.insertText', { text }) }
        const submitMissing = async () => { await type('#login-password', 'entry-fixture-password'); await key('Enter'); await until(() => evaluate('Boolean(document.querySelector("#login-confirm-password"))'), 'confirmation field'); await delay(50) }
        const popup = () => evaluate('Boolean(document.querySelector(".server-discovery-popover__surface.is-positioned"))')
        const a = '.discovery-pill[data-server-id="fixture-studio"]', b = '.discovery-pill[data-server-id="fixture-workshop"]'
        const hoverOpen = async (selector = a) => { await move(5, 100); await delay(170); await hover(selector); await until(popup, 'hover popup'); await delay(170) }

        await test('embedded ready and LAN discovery identify one server across both arrival orders', async () => {
            const local = { id: 'fixture-local-instance', instanceId: 'fixture-local-instance', name: 'Fixture Desktop', version: '1.4.4', host: '192.0.2.10', port: 3000, url: 'http://192.0.2.10:3000', apiPrefix: '/api/v1', websocketPath: '/ws', addresses: ['192.0.2.10'], discoveredAt: '2026-12-12T00:00:00Z' }
            // Same port/name/version on a different device must stay distinct.
            const remote = { ...local, id: 'fixture-remote-instance', instanceId: 'fixture-remote-instance', host: '192.0.2.11', url: 'http://192.0.2.11:3000', addresses: ['192.0.2.11'] }
            const ready = { phase: 'ready', generation: 'fixture-1', changedAt: 1, host: '127.0.0.1', port: 3000, apiPrefix: '/api/v1', websocketPath: '/ws', instanceId: local.instanceId, serverName: local.name, version: local.version }
            observations.discoveryIdentity = { local, remote, ready }
            for (const readyFirst of [true, false]) {
                await mount('home', { servers: [local, remote], backendStatus: readyFirst ? ready : undefined, serverUrl: 'http://192.0.2.99:3000' })
                if (!readyFirst) await evaluate(`window.__entryTest.backendStatus(${JSON.stringify(ready)})`)
                await check('document.querySelectorAll(".discovery-pill").length===2', 'same backend is duplicated between ready IPC and LAN discovery')
                await check('document.querySelector(".server-input").value==="http://192.0.2.99:3000"', 'ready/discovery replaced the user address')
                const names = await evaluate('[...document.querySelectorAll(".discovery-pill-name")].map(e=>e.textContent.trim())')
                assert.deepEqual(names, [local.name, remote.name])
                await evaluate('document.querySelector(".refresh-icon-btn").click();window.__entryTest.settle()')
                await check('document.querySelectorAll(".discovery-pill").length===2&&!window.__entryTest.stats.health.length', 'refresh duplicated a server or caused a connection check')
                const own = '.discovery-pill[data-server-id="fixture-local-instance"]'
                await hoverOpen(own)
                await check('document.querySelector(".server-discovery-popover").textContent.includes("fixture-local-instance")', 'popup did not show the real server identity')
                await evaluate(`document.querySelector(${JSON.stringify(own)}).click()`)
                await check('document.querySelector(".server-input").value==="http://127.0.0.1:3000"', 'local connection should use loopback')
                await evaluate(`window.__entryTest.backendStatus(${JSON.stringify({ ...ready, phase: 'failed' })})`)
                await check('document.querySelectorAll(".discovery-pill").length===2', 'backend status removed distinct LAN results')
                await evaluate(`window.__entryTest.backendStatus(${JSON.stringify(ready)})`)
                await check('document.querySelectorAll(".discovery-pill").length===2', 'ready retry created another duplicate')
            }
            await mount('home', { servers: [local], backendStatus: ready })
            await check('document.querySelectorAll(".discovery-pill").length===1', 'one real server must produce exactly one pill')
            await hoverOpen('.discovery-pill[data-server-id="fixture-local-instance"]')
            await screenshot('home-embedded-and-lan-unified')
        })

        for (const item of [
            [1280,800,false,'zh-CN','light'],[1280,800,true,'zh-CN','light'],[1100,700,true,'zh-CN','light'],[900,600,true,'zh-CN','light'],[390,744,true,'en-US','dark'],[320,568,true,'en-US','light']
        ]) {
            const [width,height,confirm,locale,theme] = item
            const name = `layout-${width}x${height}-${confirm?'register':'login'}-${theme}`
            await test(name, async () => {
                await viewport(width,height); await mount('login',{locale,theme}); if (confirm) await submitMissing()
                const measured = await evaluate(`(()=>{const c=document.querySelector('.login-card'),a=document.querySelector('.avatar-wrapper'),u=document.querySelector('.user-info'),m=document.querySelector('.main-content'),b=document.querySelector('.login-btn'),cr=c.getBoundingClientRect(),ar=a.getBoundingClientRect(),ur=u.getBoundingClientRect();m.scrollTop=m.scrollHeight;const br=b.getBoundingClientRect();return {card:{top:cr.top,bottom:cr.bottom,height:cr.height,width:cr.width},avatar:ar.width,centerDelta:Math.abs(ar.x+ar.width/2-cr.x-cr.width/2),identityDelta:Math.abs(ur.x+ur.width/2-cr.x-cr.width/2),buttonReachable:br.bottom<=innerHeight&&br.top>=80,noOverflow:m.scrollWidth<=m.clientWidth,imageLoaded:document.querySelector('.avatar-image').naturalWidth>0}})()`)
                layouts.push({ name, ...measured })
                assert.equal(measured.avatar, width <=360 && height<=660 ?64:height<=660?72:100)
                assert.ok(measured.centerDelta <1 && measured.identityDelta <1 && measured.buttonReachable && measured.noOverflow && measured.imageLoaded, JSON.stringify(measured))
                if (width>=900) assert.ok(measured.card.top>=88 && measured.card.bottom<=height-16, 'desktop card clipped')
                await screenshot(name)
            })
        }
        await viewport()
        await test('native Enter reveals neutral confirmation and focuses enabled field once', async () => {
            await mount(); await submitMissing()
            await check('window.__entryTest.stats.login.length===1&&document.activeElement.id==="login-confirm-password"&&!document.activeElement.disabled', 'Enter/focus failed')
            await check('document.querySelector("#login-status").getAttribute("role")==="status"&&!document.querySelector("[aria-invalid=true]")&&document.querySelectorAll(".form-message").length===1', 'neutral confirmation marked as error')
        })
        await test('mismatch marks confirmation only; matching submit registers and navigates', async () => {
            await type('#login-confirm-password','different'); await key('Enter'); await delay(40)
            await check('document.querySelector("#login-confirm-password").getAttribute("aria-invalid")==="true"&&document.querySelector("#login-password").getAttribute("aria-invalid")==="false"&&window.__entryTest.stats.register.length===0', 'mismatch field error')
            await type('#login-confirm-password','entry-fixture-password'); await key('Enter'); await delay(80)
            await check('window.__entryTest.stats.login.length===2&&window.__entryTest.stats.register.length===1&&localStorage.getItem("access_token")==="entry-fixture-access"', 'registration flow/token failed')
            await delay(1050); await check('window.__entryTest.stats.navigate.join() === "rooms"', 'success navigation failed')
        })
        await test('credential error marks password only and translates on language change', async () => {
            await mount('login',{scenario:'invalid'}); await type('#login-password','entry-fixture-password'); await key('Enter'); await delay(50)
            await check('document.querySelector("#login-password").getAttribute("aria-invalid")==="true"&&document.querySelector("#login-status").getAttribute("role")==="alert"', 'credential error missing')
            const before = await evaluate('document.querySelector("#login-status").textContent'); await click('.control-buttons .ctrl-btn'); await delay(40)
            assert.notEqual(await evaluate('document.querySelector("#login-status").textContent'), before)
        })
        await test('network error marks no input', async () => {
            await mount('login',{scenario:'network'}); await type('#login-password','entry-fixture-password'); await key('Enter'); await delay(50)
            await check('document.querySelector("#login-status").getAttribute("role")==="alert"&&!document.querySelector("[aria-invalid=true]")', 'network marked field invalid')
        })
        await test('theme/language preserve typed values and pending submission', async () => {
            await mount('login',{scenario:'deferred'}); await type('#login-password','entry-fixture-password'); await key('Enter')
            await click('.control-buttons .ctrl-btn:nth-child(2)'); await click('.control-buttons .ctrl-btn:first-child')
            await check('document.querySelector("#login-password").value==="entry-fixture-password"&&window.__entryTest.stats.login.length===1&&document.querySelector("form").getAttribute("aria-busy")==="true"', 'pending changed')
            await evaluate('window.__entryTest.release("login","success")'); await check('document.querySelector(".login-btn.success")!==null', 'pending did not complete')
        })
        await test('username registration race reports actual registration error', async () => {
            await mount('login',{scenario:{login:'missing',register:{success:false,errorCode:'AUTH_USERNAME_EXISTS'}}}); await submitMissing(); await type('#login-confirm-password','entry-fixture-password'); await key('Enter'); await delay(50)
            await check('!document.querySelector("#login-confirm-password")&&document.querySelector("#login-status").getAttribute("role")==="alert"', 'race response not surfaced')
            await check('!document.querySelector("#login-status").textContent.includes("AUTH_USER_NOT_FOUND")', 'stale missing response')
        })
        await test('unmounted pending login/register cannot write tokens or navigate', async () => {
            await mount('login',{scenario:'deferred'}); await type('#login-password','entry-fixture-password'); await key('Enter'); await evaluate('window.__entryTest.unmount();window.__entryTest.release("login","success")')
            await check('!localStorage.getItem("access_token")&&!window.__entryTest.stats.navigate.length', 'late login mutation')
            await mount('login',{scenario:{login:'missing',register:'deferred'}}); await submitMissing(); await type('#login-confirm-password','entry-fixture-password'); await key('Enter'); await delay(40)
            await evaluate('window.__entryTest.unmount();window.__entryTest.release("register","success")'); await delay(1050)
            await check('!localStorage.getItem("access_token")&&!window.__entryTest.stats.navigate.length', 'late register mutation')
        })
        await test('long account/server labels remain contained and expose full text', async () => {
            await viewport(390,744); await mount('login',{serverUrl:'https://'+ 'long-address-'.repeat(12)+'.example.invalid:3000',settings:{userId:'fixture-'.repeat(30),firstName:'LongName'.repeat(20)}})
            await check('document.querySelector(".main-content").scrollWidth===document.querySelector(".main-content").clientWidth&&document.querySelector(".server-url").title.length>100&&document.querySelector(".user-name").title.length>100', 'long labels overflow')
        })
        await viewport()
        await test('hover waits 400ms; preview has no selection or connection side effects', async () => {
            await mount('home',{serverUrl:'http://manual.fixture.invalid:3000'}); await hover(a); await delay(220); assert.equal(await popup(),false)
            await move(5,100); await delay(250); assert.equal(await popup(),false)
            await hover(a); await delay(240); assert.equal(await popup(),false); await delay(210); assert.equal(await popup(),true)
            await check('document.querySelector("#home-server-url").value==="http://manual.fixture.invalid:3000"&&!window.__entryTest.stats.health.length&&!document.querySelector(".discovery-pill[aria-pressed=true]")', 'hover side effects')
            await delay(160); await screenshot('home-hover-light')
        })
        await test('popup metadata/selectable text; pointer bridge and leave grace', async () => {
            await click(a); await delay(40); await hover('.server-discovery-popover__details dd'); await delay(210); assert.equal(await popup(),true)
            const r = await rect('.server-discovery-popover__details dd')
            await call('Input.dispatchMouseEvent',{type:'mousePressed',x:r.x+3,y:r.cy,button:'left',clickCount:1})
            await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:r.x+90,y:r.cy,button:'left',buttons:1})
            await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:r.x+90,y:r.cy,button:'left',clickCount:1})
            await delay(230); assert.equal(await popup(),true)
            await check('getSelection().toString().length>0&&document.querySelector(".server-discovery-popover").textContent.includes("fixture-studio-instance")', 'text not selectable/full metadata missing')
            await hover(a); await delay(180); assert.equal(await popup(),true)
            await move(5,100); await delay(70); assert.equal(await popup(),true); await delay(150); assert.equal(await popup(),false)
        })
        await test('fast A-to-B click preserves B hover and repeated click selection', async () => {
            await click(a); await delay(80); await click(b); await delay(470)
            await check('document.querySelector(".server-discovery-popover")?.dataset.serverId==="fixture-workshop"', 'focus blur cancelled B hover')
            await click(b); await click(b); await check('document.querySelectorAll(".discovery-pill[aria-pressed=true]").length===1&&document.querySelector("#home-server-url").value==="http://192.0.2.21:3000"&&!window.__entryTest.stats.health.length', 'repeat selection toggled/connected')
        })
        await test('Escape suppresses reopening until leave/reenter', async () => {
            await key('Escape'); await delay(470); assert.equal(await popup(),false)
            await hover(b); await delay(450); assert.equal(await popup(),false)
            await move(5,100); await delay(30); await hover(b); await delay(450); assert.equal(await popup(),true)
        })
        await test('keyboard focus previews; Enter/Space select without connecting', async () => {
            await move(5,100); await key('Escape'); await click('.refresh-icon-btn'); await delay(70)
            await key('Tab'); await delay(70)
            await check('document.activeElement.matches(".discovery-pill")&&document.activeElement.matches(":focus-visible")', 'keyboard focus missing')
            assert.equal(await popup(),true); await key(' '); await delay(40)
            await check('document.activeElement.getAttribute("aria-pressed")==="true"&&!window.__entryTest.stats.health.length', 'keyboard selection connected')
            await key('Tab'); await key('Enter'); await delay(40); await check('document.querySelector("#home-server-url").value==="http://192.0.2.21:3000"', 'Enter selection failed')
        })
        await test('scroll/resize/blur/refresh/settings close preview and pending timers', async () => {
            await hoverOpen(); await evaluate('document.querySelector(".discovery-lane").dispatchEvent(new Event("scroll"))'); assert.equal(await popup(),false)
            await hoverOpen(); await viewport(1270,800); assert.equal(await popup(),false)
            await hoverOpen(); await evaluate('window.dispatchEvent(new Event("blur"))'); assert.equal(await popup(),false)
            await hoverOpen(); await click('.refresh-icon-btn'); await delay(40); assert.equal(await popup(),false)
            await hoverOpen(); await click('.settings-btn'); await delay(50); assert.equal(await popup(),false)
            await mount('home'); await hover(a); await delay(100); await evaluate('window.__entryTest.unmount()'); await delay(500); assert.equal(await popup(),false)
        })
        await test('refresh removes stale targets', async () => {
            await mount('home'); await hoverOpen(); await evaluate('window.__entryTest.setServers([])'); await click('.refresh-icon-btn'); await delay(50)
            await check('!document.querySelector(".discovery-pill")&&!document.querySelector(".server-discovery-popover")', 'stale target survived')
        })
        await test('language remount and late discovery completion leave no stale popup', async () => {
            await mount('home'); await hoverOpen(); await click('.control-buttons .lang-text'); await delay(700)
            assert.equal(await popup(),false)
            await mount('home',{scenario:{discovery:'deferred'}}); await evaluate('window.__entryTest.unmount();window.__entryTest.release("discovery")'); await delay(450)
            await check('!document.querySelector(".discovery-pill")&&!document.querySelector(".server-discovery-popover")&&!window.__entryTest.stats.navigate.length', 'late discovery mounted UI')
        })
        await test('double-click checks/connects once; unmount cancels navigation', async () => {
            await mount('home',{scenario:{health:'deferred'}}); await click(a); await click(a,2); await delay(50)
            await check('window.__entryTest.stats.health.length===1&&!document.querySelector(".server-discovery-popover")', 'double connect')
            await evaluate('window.__entryTest.release("health","success")'); await evaluate('window.__entryTest.unmount()'); await delay(1550)
            await check('!window.__entryTest.stats.navigate.length', 'late navigation after unmount')
        })
        await test('late cancelled health result cannot change address or navigate', async () => {
            await mount('home',{serverUrl:'http://manual.fixture.invalid:3000',scenario:{health:'deferred'}}); await click(a); await click(a,2); await delay(40); await click('.connect-btn')
            await evaluate('window.__entryTest.release("health","success")'); await delay(1550)
            await check('window.__entryTest.stats.cancel===1&&!window.__entryTest.stats.navigate.length&&localStorage.getItem("serverUrl")==="http://manual.fixture.invalid:3000"', 'cancel stale result')
        })
        await test('browser manual connection remains available without discovery bridge', async () => {
            await mount('home',{bridge:false,serverUrl:'http://manual.fixture.invalid:3000'}); await check('!document.querySelector(".discovery-pill")&&!window.__entryTest.stats.discovery.length', 'browser bridge used')
            await click('.connect-btn'); await delay(50); await check('window.__entryTest.stats.health.length===1', 'manual health check missing'); await delay(1550)
            await check('window.__entryTest.stats.navigate.join()==="login"', 'manual connect navigation')
        })
        await test('popup flips inside short/narrow viewport and long text wraps', async () => {
            await viewport(390,580); await mount('home',{locale:'en-US',theme:'dark',servers:[{id:'fixture-studio',name:'Constella '+ 'Long server name '.repeat(6),url:'http://192.0.2.20:3000',host:'long-host-'.repeat(16)+'.invalid',port:3000,instanceId:'fixture-'.repeat(30),version:'1.4.4',apiPrefix:'/api/v1',websocketPath:'/ws',addresses:[],discoveredAt:''}]})
            await evaluate('document.querySelector(".main-content").scrollTop=10000'); await delay(60); await hoverOpen()
            const bounds=await evaluate('(()=>{const e=document.querySelector(".server-discovery-popover"),s=e.firstElementChild,r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,sw:s.scrollWidth,cw:s.clientWidth,placement:e.dataset.placement}})()')
            observations.narrowPopover = bounds
            assert.ok(bounds.left>=11&&bounds.right<=379&&bounds.top>=43&&bounds.bottom<=569&&bounds.sw===bounds.cw&&bounds.placement.startsWith('top'),JSON.stringify(bounds)); await screenshot('home-hover-dark-narrow')
        })
        await test('160ms directional reveal and reduced-motion support', async () => {
            await viewport(); await mount('home'); await hoverOpen()
            const animation = await evaluate(`(()=>{const e=document.querySelector('.server-discovery-popover__surface'),a=e.getAnimations()[0];a.pause();const sample=t=>{a.currentTime=t;const s=getComputedStyle(e);return {opacity:Number(s.opacity),y:new DOMMatrixReadOnly(s.transform).m42}};return {duration:a.effect.getTiming().duration,direction:Number.parseFloat(getComputedStyle(e).getPropertyValue('--discovery-enter-y')),start:sample(0),middle:sample(80),end:sample(160)}})()`)
            observations.animation = animation
            assert.equal(animation.duration,160); assert.equal(animation.start.opacity,0)
            assert.equal(animation.start.y,animation.direction); assert.ok(Math.abs(animation.start.y)===4&&animation.middle.opacity>0&&animation.middle.opacity<1)
            assert.equal(animation.end.opacity,1); assert.equal(animation.end.y,0)
            await evaluate('window.__entryTest.unmount()'); await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]}); await mount('home'); await hoverOpen()
            await check('getComputedStyle(document.querySelector(".server-discovery-popover__surface")).animationName==="none"', 'reduced motion ignored')
            await call('Emulation.setEmulatedMedia',{features:[]})
        })
        await test('touch tap selects and previews; main action connects', async () => {
            await viewport(390,744); await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1}); await mount('home',{serverUrl:'http://manual.fixture.invalid:3000'})
            const r=await rect(a)
            await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:r.cx,y:r.cy,id:1}]})
            await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); await delay(130)
            await check('document.querySelector("#home-server-url").value==="http://192.0.2.20:3000"&&!window.__entryTest.stats.health.length', 'touch selection connected')
            assert.equal(await popup(),true)
            await click('.connect-btn'); await delay(40); await check('window.__entryTest.stats.health.length===1', 'touch-selected address failed main connect')
            await call('Emulation.setTouchEmulationEnabled',{enabled:false})
        })
        await evaluate('window.__entryTest.unmount()')
        assert.deepEqual(hashes(),startingHashes,'runtime source changed during verification')
        assert.equal(errors.length,0,'renderer exceptions'); assert.equal(externalRequests.length,0,'unexpected external requests')
        const report = { passed:true,measuredAt:new Date().toISOString(),checks:results.length,results,layouts,observations,sourceGuardPassed:true,sourceHashes:startingHashes,rendererExceptions:errors,externalRequests,evidence }
        fs.writeFileSync(path.join(evidence,'result.json'),JSON.stringify(report,null,2)); console.log(JSON.stringify({passed:true,checks:results.length,evidence},null,2))
    } catch(error) {
        if(evaluate) { try { fs.writeFileSync(path.join(evidence,'state.json'),JSON.stringify(await evaluate('({html:document.body.innerHTML,stats:window.__entryTest?.stats})'),null,2));const shot=await call('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(evidence,'failure.png'),Buffer.from(shot.data,'base64')) } catch {} }
        fs.writeFileSync(path.join(evidence,'failure.json'),JSON.stringify({error:String(error.stack||error),results,layouts,errors,externalRequests},null,2));throw error
    } finally { socket?.close();terminate(electron);terminate(vite);fs.closeSync(log) }
}
main().then(()=>process.exit(0)).catch(error=>{console.error(error);console.error(evidence);process.exit(1)})
