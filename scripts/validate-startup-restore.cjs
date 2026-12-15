// Seed a synthetic offline room into an isolated Electron profile, then launch
// a packaged application and verify that the first-run shell reveals a restored
// 32-node / 48-edge canvas. No account or application data outside .cache is used.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn, spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { parseArgs } = require('node:util')
const WebSocket = createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const Y = createRequire(path.resolve(__dirname, '../../server/package.json'))('yjs')
const asar = require('@electron/asar')

const webRoot = path.resolve(__dirname, '..')
const { values: options, positionals } = parseArgs({ allowPositionals: true, options: {
    exe: { type: 'string' }, out: { type: 'string' }, timeout: { type: 'string', default: '90000' },
    mode: { type: 'string', default: 'canvas' }, scenario: { type: 'string', default: 'offline' },
    profile: { type: 'string' },
    'large-image': { type: 'boolean', default: false },
    baseline: { type: 'boolean', default: false }
} })
const executableArgument = options.exe || positionals[0] || ''
const executable = path.resolve(webRoot, executableArgument)
const output = path.resolve(webRoot, options.out || positionals[1] || path.join('.cache/startup-restore', `run-${Date.now()}`))
const timeoutMs = Number(options.timeout)
let diagnosticStage = 'fixture setup'
assert.ok(['canvas', 'mindmap'].includes(options.mode), 'mode must be canvas or mindmap')
assert.ok(['offline', 'delayed', 'denied', 'fast', 'online'].includes(options.scenario), 'scenario must be offline, delayed, denied, fast or online')
if (!executableArgument) throw new Error('Usage: node scripts/validate-startup-restore.cjs --exe <Constella.exe> [--out <evidence-dir>]')
if (!fs.existsSync(executable)) throw new Error(`Packaged executable not found: ${executable}`)
fs.mkdirSync(output, { recursive: true })

let roomId = 'startup-validation-room'
let userId = 'startup-validation-user'
let serverUrl = 'http://127.0.0.1:1'
// The delayed/denied cases exercise the real product at its HTTP boundary;
// they are deliberately not evidence of a real backend permission decision.
let boundaryServer
const scratch = require('./test-support/test-runtime.cjs').temporaryDirectory('restore')
const profile = options.profile ? path.resolve(webRoot, options.profile) : path.join(scratch, 'profile')
if (options.profile) assert.ok(fs.existsSync(profile), 'Reused isolated profile must already exist')
const data = path.join(scratch, 'backend-data')
let imageData, imageMetadata
if (options['large-image']) {
    // Deterministic, locally generated 2400x1200 raster, encoded once and reused
    // by the eight image nodes. No network or real user image is involved.
    const png = require('node:zlib')
    const width = 2400, height = 1200, scanlines = Buffer.alloc((width * 3 + 1) * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const offset = y * (width * 3 + 1) + 1 + x * 3
        scanlines[offset] = (x * 17 + y * 7) % 256
        scanlines[offset + 1] = (x * 3 + y * 29) % 256
        scanlines[offset + 2] = ((x >> 3) ^ (y >> 2)) % 256
    }
    function chunk(type, value) {
        const body = Buffer.concat([Buffer.from(type), value]), crcTable = new Uint32Array(256)
        for (let i = 0; i < 256; i++) { let c = i; for (let n = 0; n < 8; n++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[i] = c >>> 0 }
        let crc = 0xffffffff; for (const byte of body) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
        const size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(value.length); sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
        return Buffer.concat([size, body, sum])
    }
    const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2
    const encoded = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', png.deflateSync(scanlines)), chunk('IEND', Buffer.alloc(0))])
    imageData = 'data:image/png;base64,' + encoded.toString('base64')
    imageMetadata = { width, height, mimeType: 'image/png', encodedBytes: encoded.length }
} else {
    imageData = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="#409eff"/></svg>').toString('base64')
    imageMetadata = { width: 1, height: 1, mimeType: 'image/svg+xml' }
}
const configDir = path.join(data, 'config')
fs.mkdirSync(configDir, { recursive: true })
fs.writeFileSync(path.join(configDir, 'default.yaml'), `database:\n  type: sqlite\n  sqlite:\n    filepath: ${JSON.stringify(path.join(data, 'sqlite.db'))}\nyjs:\n  persistence:\n    type: leveldb\n    leveldbPath: ${JSON.stringify(path.join(data, 'yjs'))}\n`)

function makeDocument() {
    const doc = new Y.Doc()
    const nodes = doc.getMap('nodes')
    const edges = doc.getMap('edges')
    doc.getMap('collaboration').set('generation', 1)
    doc.transact(() => {
        for (let index = 0; index < 32; index += 1) {
            const node = new Y.Map()
            const kinds = ['markdown', 'text', 'image', 'blank']
            const kind = kinds[index % kinds.length]
            const content = new Y.Map()
            content.set('kind', kind)
            if (kind === 'image') content.set('metadata', imageMetadata)
            node.set('x', (index % 8) * 120)
            node.set('y', Math.floor(index / 8) * 90)
            node.set('width', 108)
            node.set('height', 72)
            node.set('fill', '#ffffff')
            node.set('stroke', '#667eea')
            node.set('shape', 'rect')
            node.set('zIndex', index)
            node.set('content', content)
            const text = new Y.Text()
            const value = index === 0
                ? '# Restored Markdown\n\nFormula: $E = mc^2$\n\nThis verifies a cold canvas restore.'
                : kind === 'text'
                    ? `Restored text node ${index}`
                    : kind === 'image'
                        ? imageData
                        : `Recovered blank node ${index}`
            text.insert(0, value)
            node.set('contentText', text)
            nodes.set(`startup-node-${String(index + 1).padStart(2, '0')}`, node)
        }
        for (let index = 0; index < 48; index += 1) {
            const edge = new Y.Map()
            edge.set('sourceId', `startup-node-${String((index % 32) + 1).padStart(2, '0')}`)
            edge.set('targetId', `startup-node-${String(((index + 1) % 32) + 1).padStart(2, '0')}`)
            edge.set('sourceAnchor', 'center')
            edge.set('targetAnchor', 'center')
            edge.set('type', 'bezier')
            edge.set('color', '#667eea')
            edge.set('strokeWidth', 2)
            edge.set('startArrow', 'none')
            edge.set('endArrow', 'arrow')
            edge.set('zIndex', index)
            edges.set(`startup-edge-${String(index + 1).padStart(2, '0')}`, edge)
        }
    })
    return doc
}

const doc = makeDocument()
const encodedUpdate = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
doc.destroy()
let databaseName, offlineRoomKey
const offlineRoom = {
    name: 'Startup recovery verification room',
    icon: '#',
    role: 'editor',
    capabilities: { can_view: true, can_edit: true, can_manage_members: true, can_manage_room: true, can_upload_assets: true, can_manage_snapshots: true, can_delete_room: true },
    savedAt: new Date().toISOString()
}
const seed = {
    appHtml: path.join(path.dirname(executable), 'resources', 'app.asar', 'dist', 'index.html'),
    roomId, userId, encodedUpdate,
    storage: {
        serverUrl,
        locale: 'zh-CN',
        theme: 'light',
        access_token: 'synthetic-startup-validation-token',
        refresh_token: 'synthetic-startup-validation-refresh',
        user_id: userId,
        username: 'Startup validation',
        user: JSON.stringify({ id: userId, username: 'Startup validation' }),
        settings: JSON.stringify({ userId, firstName: 'Startup', lastName: 'Test', avatar: '', language: 'zh-CN', theme: 'light', uiScale: 100 }),
    }
}
const packagedAsar = path.join(path.dirname(executable), 'resources', 'app.asar')
if (!fs.existsSync(packagedAsar)) throw new Error(`Packaged ASAR not found: ${packagedAsar}`)
asar.extractFile(packagedAsar, 'dist/index.html')

const seedFile = path.join(scratch, 'seed.json')
const helperFile = path.join(scratch, 'seed-profile.cjs')
fs.writeFileSync(helperFile, `
const fs=require('node:fs');const {app,BrowserWindow}=require('electron');
const input=JSON.parse(fs.readFileSync(${JSON.stringify(seedFile)},'utf8'));
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1280,height:800,webPreferences:{contextIsolation:true,sandbox:false}});
  try {
    await win.loadFile(input.appHtml);
    const payload=JSON.stringify(input);
    const result=await win.webContents.executeJavaScript('(async()=>{const p='+payload+';for(const [k,v] of Object.entries(p.storage))localStorage.setItem(k,v);await new Promise((resolve,reject)=>{const request=indexedDB.open(p.databaseName,1);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains("updates"))db.createObjectStore("updates",{autoIncrement:true});if(!db.objectStoreNames.contains("custom"))db.createObjectStore("custom")};request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result;const tx=db.transaction("updates","readwrite");tx.objectStore("updates").add(Uint8Array.from(atob(p.encodedUpdate),c=>c.charCodeAt(0)));tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error)}});return {seeded:true,origin:location.origin,room:p.roomId}})()',true);
    if(!result||!result.seeded)throw Error('Seed did not complete');
    app.quit();
  } catch(error) { console.error(error); app.exit(2); }
});
`)

const ownedProcesses = []
let socket
let documentProvider, serverDocument
function terminate(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
}
function waitFor(check, label) {
    const started = Date.now()
    let lastError
    return new Promise((resolve, reject) => {
        const poll = async () => {
            try { const result = await check(); if (result) return resolve(result) } catch (error) { lastError = error }
            if (Date.now() - started > timeoutMs) return reject(new Error(`Timeout waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`))
            setTimeout(poll, 40)
        }
        void poll()
    })
}
async function main() {
    if (options.scenario === 'online') {
        const backendLog = fs.openSync(path.join(output, 'online-backend.log'), 'w')
        const backend = spawn(path.join(path.dirname(executable), 'resources/node-runtime/win-x64/node.exe'), [path.join(path.dirname(executable), 'resources/server/dist/server.js')], {
            cwd: data, windowsHide: true, stdio: ['ignore', backendLog, backendLog, 'ipc'],
            env: { ...process.env, NODE_ENV: 'production', PORT: '0', CONSTELLA_CONFIG_DIR: configDir, CONSTELLA_USER_CONFIG_DIR: data, JWT_SECRET: require('node:crypto').randomBytes(48).toString('hex'), CORS_ORIGIN: 'null', LOG_LEVEL: 'error', CONSTELLA_BACKEND_GENERATION: 'restore-online-boundary' }
        })
        ownedProcesses.push(backend)
        fs.closeSync(backendLog)
        let ready, failure
        backend.on('message', message => { if (message.type === 'constella-backend-ready') ready = message; else if (message.type === 'constella-backend-failed') failure = message.code })
        await waitFor(() => { if (failure || backend.exitCode !== null) throw new Error(`Online backend failed: ${failure || backend.exitCode}`); return ready }, 'real bundled backend readiness')
        serverUrl = `http://127.0.0.1:${ready.port}`
        let token
        const api = async (route, method = 'GET', body) => {
            const response = await fetch(`${serverUrl}/api/v1${route}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
            const result = await response.json()
            assert.ok(response.ok, `Online synthetic fixture API ${route}: ${response.status}`)
            return result.data
        }
        const account = await api('/auth/register', 'POST', { username: 'startup-online-validation', email: 'startup-online@example.invalid', password: 'Synthetic-Startup-Only-Password' })
        token = account.access_token
        userId = account.user.id
        roomId = (await api('/rooms', 'POST', { name: 'Online startup restore validation' })).room.id
        Object.assign(seed.storage, { access_token: token, refresh_token: account.refresh_token, user_id: userId, user: JSON.stringify(account.user), settings: JSON.stringify({ userId, firstName: 'Startup', lastName: 'Test', avatar: '', language: 'zh-CN', theme: 'light', uiScale: 100 }) })
        const relay = await api(`/rooms/${roomId}/relay-token`, 'POST', {})
        const state = await api(`/rooms/${roomId}/collaboration-state`)
        const { WebsocketProvider } = createRequire(path.resolve(__dirname, '../../server/package.json'))('y-websocket')
        serverDocument = new Y.Doc()
        documentProvider = new WebsocketProvider(serverUrl.replace(/^http/, 'ws') + '/ws', roomId, serverDocument, { WebSocketPolyfill: WebSocket, disableBc: true, params: { token: relay.relay_token, protocol: '1', generation: String(state.generation) } })
        documentProvider.messageHandlers[4] = () => {}
        await waitFor(() => documentProvider.synced, 'real online room WebSocket')
        Y.applyUpdate(serverDocument, Buffer.from(encodedUpdate, 'base64'))
    } else if (options.scenario !== 'offline') {
        boundaryServer = require('node:http').createServer((request, response) => {
            response.setHeader('Access-Control-Allow-Origin', '*')
            response.setHeader('Access-Control-Allow-Headers', 'authorization,content-type')
            response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
            if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return }
            response.setHeader('Content-Type', 'application/json')
            const reply = () => {
                if (options.scenario === 'fast') {
                    if (request.url.split('?')[0] === `/api/v1/rooms/${roomId}`) {
                        response.end(JSON.stringify({ code: 200, data: { room: { id: roomId, name: offlineRoom.name }, user_role: 'editor', capabilities: offlineRoom.capabilities } }))
                    } else request.socket.destroy()
                    return
                }
                if (options.scenario === 'delayed') { request.socket.destroy(); return }
                response.statusCode = 403
                response.end(JSON.stringify({ success: false, code: 403, data: 'PERMISSION_DENIED' }))
            }
            if (options.scenario === 'delayed') setTimeout(reply, 5000).unref()
            else reply()
        })
        await new Promise(resolve => boundaryServer.listen(0, '127.0.0.1', resolve))
        serverUrl = `http://127.0.0.1:${boundaryServer.address().port}`
    }
    databaseName = `constella-yjs:1:${encodeURIComponent(serverUrl)}:${encodeURIComponent(userId)}:${encodeURIComponent(roomId)}`
    offlineRoomKey = `constella-offline-room-state:v1:${encodeURIComponent(serverUrl)}:${encodeURIComponent(userId)}:${encodeURIComponent(roomId)}`
    Object.assign(seed, { serverUrl, databaseName, offlineRoomKey, roomId, userId })
    Object.assign(seed.storage, {
        serverUrl,
        'constella.canvas-session.v1': JSON.stringify({ serverUrl, userId, roomId }),
        [offlineRoomKey]: JSON.stringify(offlineRoom),
        [`constella-workspace-mode:v1:${encodeURIComponent(serverUrl)}:${encodeURIComponent(userId)}:${encodeURIComponent(roomId)}`]: options.mode
    })
    fs.writeFileSync(seedFile, JSON.stringify(seed))
    const profilePath = path.resolve(profile)
    if (!options.profile) {
        const helper = spawn(require('electron'), [helperFile, `--user-data-dir=${profilePath}`, '--no-sandbox', '--disable-gpu'], { cwd: webRoot, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
        ownedProcesses.push(helper)
        const helperError = []
        helper.stderr.on('data', chunk => helperError.push(String(chunk)))
        await waitFor(() => helper.exitCode !== null, 'isolated IndexedDB profile seeding')
        assert.equal(helper.exitCode, 0, `Profile seeding failed: ${helperError.join('')}`)
    }

    const randomBytes = require('node:crypto').randomBytes
    const findPort = async () => {
        const net = require('node:net')
        for (let i = 0; i < 40; i += 1) {
            const candidate = 22000 + randomBytes(2).readUInt16BE(0) % 24000
            const server = net.createServer()
            try { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(candidate, '127.0.0.1', resolve) }); await new Promise(resolve => server.close(resolve)); return candidate }
            catch (error) { if (!['EACCES', 'EADDRINUSE'].includes(error.code)) throw error }
        }
        throw new Error('Could not allocate a debugging port')
    }
    const debugPort = await findPort()
    const port = await findPort()
    const env = { ...process.env, PORT: String(port), CONSTELLA_CONFIG_DIR: configDir, CONSTELLA_USER_CONFIG_DIR: data, CONSTELLA_BACKEND_CWD: data, CONSTELLA_STARTUP_TEST: 'true', CORS_ORIGIN: 'null', LOG_LEVEL: 'error', JWT_SECRET: randomBytes(48).toString('hex') }
    for (const name of ['ELECTRON_RUN_AS_NODE', 'SKIP_BACKEND', 'VITE_DEV_SERVER_URL']) delete env[name]
    const runtimeLog = fs.openSync(path.join(output, 'runtime.log'), 'w')
    const startedAt = performance.now()
    let application
    try {
        application = spawn(executable, [`--user-data-dir=${profilePath}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run'], { cwd: output, env, windowsHide: false, stdio: ['ignore', runtimeLog, runtimeLog] })
        ownedProcesses.push(application)
        let target
        await waitFor(async () => {
            if (application.exitCode !== null) throw new Error(`Packaged application exited with ${application.exitCode}`)
            try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page' && item.url.startsWith('file:')); return target } catch { return false }
        }, 'packaged renderer')
        socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let nextId = 0
        const pending = new Map()
        socket.on('message', bytes => {
            const message = JSON.parse(bytes)
            const task = pending.get(message.id)
            if (!task) return
            pending.delete(message.id); clearTimeout(task.timer)
            message.error ? task.reject(new Error(message.error.message)) : task.resolve(message.result)
        })
        const call = (method, params = {}) => new Promise((resolve, reject) => {
            const id = ++nextId, timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timed out: ${method} during ${diagnosticStage}`)) }, timeoutMs)
            pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }))
        })
        await call('Runtime.enable')
        const evaluate = async expression => {
            const response = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
            if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text)
            return response.result?.value
        }
        await call('Page.enable')
        await call('Runtime.runIfWaitingForDebugger').catch(() => undefined)
        diagnosticStage = 'initial room view'
        const roomState = await waitFor(async () => {
            const state = await evaluate(`(()=>{const startup=window.__CONSTELLA_STARTUP__?.snapshot?.();const view=document.querySelector('.canvas-view');const area=document.querySelector('.canvas-area');const overlays=document.querySelectorAll('.canvas-content-layer [data-node-id]').length;return {startup,viewRoom:view?.dataset.roomId||'',canvas:!!area?.querySelector('canvas'),overlays,appVisible:!document.getElementById('app')?.inert,error:!!startup?.error}})()`)
            return (state.startup || options.baseline) && state.viewRoom ? state : false
        }, 'restored canvas')
        assert.equal(roomState.viewRoom, roomId, `Unexpected room view: ${JSON.stringify(roomState)}`)
        // Observe restored content concurrently with the brand animation. Its
        // required 2s + 800ms must not become part of data-restore latency.
        diagnosticStage = 'content decode and animation handoff'
        const renderedPromise = options.scenario === 'denied' ? null : waitFor(() => evaluate(`(()=>{const overlays=document.querySelectorAll('.canvas-content-layer [data-node-id]');const images=[...document.querySelectorAll('.image-renderer img')];const formulaSourceVisible=[...document.querySelectorAll('.markdown-renderer')].some(element=>element.textContent.includes('E = mc^2'));const graph=!!document.querySelector('.cmindmap__node,.cmindmap canvas');return ${JSON.stringify(options.mode)}==='mindmap' ? (graph && {graph:true,overlays:overlays.length}) : overlays.length===32 && formulaSourceVisible && images.length===8 && images.every(image=>image.complete&&image.naturalWidth===${imageMetadata.width}&&image.naturalHeight===${imageMetadata.height}) && {graph:false,overlays:overlays.length,formulaSourceVisible,decodedImages:images.length,imageDimensions:images.map(image=>[image.naturalWidth,image.naturalHeight])}})()`), 'all restored nodes, formula source and decoded images')
            .then(rendered => ({ rendered, elapsedToFullRestoreMs: performance.now() - startedAt }), error => ({ error }))
        const visibleState = await waitFor(async () => {
            const state = await evaluate(`(()=>{const startup=window.__CONSTELLA_STARTUP__?.snapshot?.();const view=document.querySelector('.canvas-view');const overlays=document.querySelectorAll('.canvas-content-layer [data-node-id]').length;return {startup,viewRoom:view?.dataset.roomId||'',overlays,canvas:!!document.querySelector('.canvas-area canvas'),startupHidden:!!document.getElementById('constella-startup')?.hidden,appInteractive:!document.getElementById('app')?.inert}})()`)
            return (options.baseline ? state.canvas || state.overlays > 0 : state.startup?.marks?.interactive && state.startupHidden && state.appInteractive) ? state : false
        }, 'startup animation handoff to canvas')
        const elapsedToHandoffMs = performance.now() - startedAt
        if (!options.baseline) {
            assert.equal(visibleState.startup.target, 'canvas')
            assert.equal(visibleState.startup.intro, true, 'First complete application launch did not play the brand intro')
            assert.equal(visibleState.startup.error, false)
        }
        assert.equal(visibleState.viewRoom, roomId)

        if (options.scenario === 'denied') {
            await waitFor(() => evaluate('!!document.querySelector(".canvas-state-actions") && !document.querySelector(".canvas-area")'), 'authoritative denial state')
            assert.equal(await evaluate('localStorage.getItem("constella.canvas-session.v1")'), null, 'Denied room session must be cleared')
            assert.equal(await evaluate('document.querySelectorAll(".canvas-content-layer [data-node-id]").length'), 0, 'Denied room must not reveal offline content')
            const result = { passed: true, checkedAt: new Date().toISOString(), executable, scenario: options.scenario, elapsedToHandoffMs, startup: visibleState.startup, deniedRoomNotReopened: true, scope: 'real packaged renderer with synthetic HTTP 403 boundary' }
            fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n')
            console.log(JSON.stringify(result, null, 2))
            return
        }
        // Canvas Markdown previews intentionally show formula source; the full
        // editor/export formula renderer is covered by test:markdown-io.
        const restoration = await renderedPromise
        if (restoration.error) throw restoration.error
        const { rendered, elapsedToFullRestoreMs } = restoration

        // Large raster updates exceed a debugger WebSocket's message limit if
        // serialized in one reply. Transfer exact bytes in bounded chunks.
        diagnosticStage = 'IndexedDB update lengths'
        const updateLengths = await evaluate(`(()=>new Promise((resolve,reject)=>{const request=indexedDB.open(${JSON.stringify(databaseName)});request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result;if(!db.objectStoreNames.contains('updates')){db.close();resolve([]);return}const tx=db.transaction('updates','readonly');const get=tx.objectStore('updates').getAll();get.onsuccess=()=>{window.__startupVerificationUpdates=get.result;db.close();resolve(get.result.map(update=>update.length))};get.onerror=()=>reject(get.error)}}))()`)
        const restoredDoc = new Y.Doc()
        for (let index = 0; index < updateLengths.length; index++) {
            const chunks = []
            for (let offset = 0; offset < updateLengths[index]; offset += 262144) {
                diagnosticStage = `IndexedDB transfer update ${index}, offset ${offset}`
                const encoded = await evaluate(`(()=>{const update=window.__startupVerificationUpdates[${index}].subarray(${offset},${offset + 262144});let binary='';for(let start=0;start<update.length;start+=32768)binary+=String.fromCharCode(...update.subarray(start,start+32768));return btoa(binary)})()`)
                chunks.push(Buffer.from(encoded, 'base64'))
            }
            Y.applyUpdate(restoredDoc, Buffer.concat(chunks))
        }
        await evaluate('delete window.__startupVerificationUpdates')
        const nodes = restoredDoc.getMap('nodes'), edges = restoredDoc.getMap('edges')
        assert.equal(nodes.size, 32, 'Recovered node count changed')
        assert.equal(edges.size, 48, 'Recovered edge count changed')
        assert.equal(nodes.get('startup-node-01').get('contentText').toString().includes('E = mc^2'), true, 'Markdown/formula content was not recovered')
        assert.equal(nodes.get('startup-node-02').get('contentText').toString(), 'Restored text node 1', 'Plain text content was not recovered')
        assert.equal(nodes.get('startup-node-03').get('content').get('kind'), 'image', 'Image node was not recovered')
        restoredDoc.destroy()
        const result = {
            passed: true,
            checkedAt: new Date().toISOString(),
            executable,
            cpu: os.cpus()[0]?.model,
            os: os.release(),
            node: process.version,
            elapsedToHandoffMs,
            elapsedToFullRestoreMs,
            elapsedToVerificationMs: performance.now() - startedAt,
            scenario: options.scenario, mode: options.mode, baseline: options.baseline,
            preservedProfile: Boolean(options.profile),
            imageMetadata,
            shellVisibleMs: visibleState.startup?.marks.shellVisible,
            animationStartedMs: visibleState.startup?.marks.animationStarted,
            targetPresentableMs: visibleState.startup?.marks.targetPresentable,
            animationFinishedMs: visibleState.startup?.marks.animationFinished,
            interactiveRendererMs: visibleState.startup?.marks.interactive,
            startupIntro: visibleState.startup?.intro,
            startupTarget: visibleState.startup?.target,
            restoredNodes: nodes.size,
            restoredEdges: edges.size,
            rendered,
            contentKinds: ['markdown + formula', 'text', 'image', 'blank'],
            server: options.scenario === 'online' ? 'real bundled Node backend with SQLite, LevelDB and authorized WebSocket' : options.scenario === 'offline' ? 'intentionally unavailable; synthetic prior-view offline metadata' : options.scenario === 'fast' ? 'synthetic immediate room metadata; network unavailable for sync' : 'synthetic 5-second delay followed by network disconnect; real renderer offline fallback',
            profile: options.profile ? 'externally supplied profile' : 'temporary isolated synthetic Electron profile'
        }
        fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n')
        console.log(JSON.stringify(result, null, 2))
    } finally {
        socket?.close()
        documentProvider?.destroy(); serverDocument?.destroy()
        for (const child of ownedProcesses.reverse()) terminate(child)
        boundaryServer?.closeAllConnections()
        if (boundaryServer) await new Promise(resolve => boundaryServer.close(resolve))
        fs.closeSync(runtimeLog)
    }
}

main().catch(error => {
    socket?.close()
    documentProvider?.destroy(); serverDocument?.destroy()
    for (const child of ownedProcesses.reverse()) terminate(child)
    boundaryServer?.closeAllConnections()
    boundaryServer?.close()
    fs.writeFileSync(path.join(output, 'failure.txt'), String(error.stack || error))
    console.error(error.stack || error)
    process.exitCode = 1
})
