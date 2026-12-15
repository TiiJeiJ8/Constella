// Run the production useYjs composable in Chromium with real IndexedDB. API
// responses are controlled so the test can prove preflight blocks network sync.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const serverRequire = require('node:module').createRequire(path.resolve(root, '../server/package.json'))
const WebSocket = serverRequire('ws')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
    const end = Date.now() + 45000
    while (Date.now() < end) { try { const value = await check(); if (value) return value } catch {} await delay(100) }
    throw Error(`Timed out: ${label}`)
}
async function freePort() {
    const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port
}
function kill(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else child.kill('SIGTERM')
}
class Cdp {
    constructor(socket) {
        this.socket = socket; this.next = 0; this.pending = new Map()
        socket.on('message', bytes => {
            const result = JSON.parse(bytes), task = this.pending.get(result.id)
            if (!task) return
            this.pending.delete(result.id); clearTimeout(task.timer)
            result.error ? task.reject(Error(result.error.message)) : task.resolve(result.result)
        })
    }
    call(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = ++this.next, timer = setTimeout(() => { this.pending.delete(id); reject(Error(`CDP timeout: ${method}`)) }, 30000)
            this.pending.set(id, { resolve, reject, timer }); this.socket.send(JSON.stringify({ id, method, params }))
        })
    }
    async evaluate(expression) {
        const result = await this.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
        return result.result.value
    }
    close() { this.socket.close() }
}
const setup = `(async () => {
    const source = await (await fetch('/src/composables/useYjs.ts')).text()
    const vueUrl = source.match(/from\\s+["']([^"']*\\/vue\\.js[^"']*)["']/)?.[1]
    const yjsUrl = source.match(/from\\s+["']([^"']*\\/yjs\\.js[^"']*)["']/)?.[1]
    if (!vueUrl || !yjsUrl) throw Error('Production runtime URLs missing')
    const { createApp } = await import(vueUrl)
    const Y = await import(yjsUrl)
    const { useYjs } = await import('/src/composables/useYjs.ts')
    const { apiService } = await import('/src/services/api.ts')
    apiService.setBaseUrl('http://collaboration.example.test')
    localStorage.setItem('user_id', 'collab-user-a')
    window.__collabSockets = []
    const NativeSocket = window.WebSocket
    class NoNetworkSocket {
        static OPEN = 1; static CONNECTING = 0; static CLOSED = 3
        OPEN = 1; CONNECTING = 0; CLOSED = 3; readyState = 0
        constructor(url) { this.url = url; window.__collabSockets.push(url) }
        close() { this.readyState = 3; this.onclose?.({ code: 1000 }) }
        send() { throw Error('Unopened test socket must never send') }
    }
    window.WebSocket = NoNetworkSocket
    window.__collab = { Y, apiService, createApp, useYjs, NativeSocket, instance: null, app: null }
    window.__mountCollaboration = async (roomId, decision = 'cancel') => {
        const state = window.__collab
        const host = document.createElement('div'); document.body.append(host)
        state.conflicts = []; state.ready = 0; state.errors = []
        state.app = createApp({ setup() {
            state.instance = useYjs({ roomId,
                onLocalReady: () => { state.ready += 1 },
                onError: error => state.errors.push(error.message),
                onGenerationConflict: async details => { state.conflicts.push(details); return decision }
            })
            return () => null
        } })
        state.app.mount(host)
        await state.instance.connect()
        return state
    }
    window.__offlineApi = () => {
        apiService.getRoomRelayToken = async () => ({ success: false, message: 'Network offline' })
        apiService.getRoomCollaborationState = async () => ({ success: false, message: 'Network offline' })
    }
    window.__onlineApi = (generation, canEdit = true) => {
        apiService.getRoomRelayToken = async () => ({ success: true, data: { relay_token: 'mock-relay-only' } })
        apiService.getRoomCollaborationState = async () => ({ success: true, data: {
            generation, protocolVersion: 1, authorization: { can_view: true, can_edit: canEdit, role: canEdit ? 'editor' : 'viewer' }
        } })
    }
    window.__deniedApi = (stage, code) => {
        window.__deniedCalls = { relay: 0, state: 0 }
        apiService.getRoomRelayToken = async () => {
            __deniedCalls.relay++
            return stage === 'relay' ? { success: false, code, message: 'Controlled authorization denial' }
                : { success: true, data: { relay_token: 'mock-relay-only' } }
        }
        apiService.getRoomCollaborationState = async () => {
            __deniedCalls.state++
            return { success: false, code, message: 'Controlled authorization denial' }
        }
    }
    window.__seedNode = (session, id, value) => {
        const node = new Y.Map(); node.set('content', new Y.Map([['kind', 'text']]))
        node.set('contentText', new Y.Text(value)); session.doc.getMap('nodes').set(id, node)
    }
    return true
})()`

async function main() {
    const vitePort = await freePort(), debugPort = await freePort()
    const cacheDir = require('./test-support/test-runtime.cjs').temporaryDirectory('vite')
    const serverCode = `import { createServer, loadConfigFromFile } from 'vite';
        const { config } = await loadConfigFromFile({command:'serve',mode:'development'});
        config.plugins = config.plugins.flat(Infinity).filter(plugin => plugin.name !== 'vite-plugin-electron');
        const server = await createServer({...config,configFile:false,cacheDir:${JSON.stringify(cacheDir)},server:{...config.server,host:'127.0.0.1',port:${vitePort},strictPort:true}});
        await server.listen()`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', serverCode], {
        cwd: root, env: { ...process.env, BROWSER: 'none' }, stdio: 'ignore', windowsHide: true
    })
    let electron, cdp
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/src/composables/useYjs.ts`)).ok, 'Vite production composable')
        const env = { ...process.env, VITE_DEV_SERVER_URL: `http://127.0.0.1:${vitePort}`, SKIP_BACKEND: 'true' }
        delete env.ELECTRON_RUN_AS_NODE
        electron = spawn(require('electron'), [`--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox'], { cwd: root, env, stdio: 'ignore', windowsHide: true })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'Chromium renderer')
        const socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        cdp = new Cdp(socket); await cdp.call('Runtime.enable'); await cdp.call('Page.enable')
        await cdp.call('Page.navigate', { url: `http://127.0.0.1:${vitePort}/` })
        await until(() => cdp.evaluate('document.readyState === "complete"'), 'source test page')
        await cdp.evaluate(setup)
        const room = `offline-${Date.now()}`
        const first = await cdp.evaluate(`(async () => {
            __offlineApi(); const state = await __mountCollaboration(${JSON.stringify(room)})
            __seedNode(state.instance, 'offline-node', 'persisted while offline')
            state.instance.doc.getMap('collaboration').set('generation', 2)
            await new Promise(resolve => setTimeout(resolve, 250))
            const result = { ready: state.ready, pending: state.instance.hasPendingLocalChanges.value, sockets: __collabSockets.length }
            state.app.unmount(); return result
        })()`)
        assert.deepEqual(first, { ready: 1, pending: true, sockets: 0 })
        // A real renderer reload discards the entire JavaScript VM and every
        // Y.Doc; the next result can only come from Chromium IndexedDB.
        await cdp.call('Page.reload')
        await until(() => cdp.evaluate('document.readyState === "complete" && !window.__collab'), 'fresh renderer')
        await cdp.evaluate(setup)
        const restored = await cdp.evaluate(`(async () => {
            __offlineApi(); const state = await __mountCollaboration(${JSON.stringify(room)})
            const result = { text: state.instance.doc.getMap('nodes').get('offline-node')?.get('contentText')?.toString(),
                generation: state.instance.doc.getMap('collaboration').get('generation'), pending: state.instance.hasPendingLocalChanges.value,
                ready: state.ready, sockets: __collabSockets.length }
            state.app.unmount(); return result
        })()`)
        assert.deepEqual(restored, { text: 'persisted while offline', generation: 2, pending: true, ready: 1, sockets: 0 })
        const conflicts = await cdp.evaluate(`(async () => {
            __onlineApi(3); let state = await __mountCollaboration(${JSON.stringify(room)}, 'cancel')
            const cancelled = { count: state.conflicts.length, reason: state.conflicts[0]?.reason, nodes: state.instance.doc.getMap('nodes').size,
                provider: Boolean(state.instance.provider.value), sockets: __collabSockets.length, exportedNode: Object.keys(state.conflicts[0]?.localState.nodes || {})[0] }
            state.app.unmount()
            state = await __mountCollaboration(${JSON.stringify(room)}, 'discard')
            const discarded = { nodes: state.instance.doc.getMap('nodes').size, generation: state.instance.provider.value?.params.generation,
                disabledBroadcast: state.instance.provider.value?.disableBc, pending: state.instance.hasPendingLocalChanges.value, sockets: __collabSockets.length }
            state.app.unmount()
            localStorage.setItem('user_id', 'collab-user-b'); __offlineApi()
            state = await __mountCollaboration(${JSON.stringify(room)})
            const isolated = { nodes: state.instance.doc.getMap('nodes').size, pending: state.instance.hasPendingLocalChanges.value }
            state.app.unmount(); localStorage.setItem('user_id', 'collab-user-a')
            return { cancelled, discarded, isolated }
        })()`)
        assert.deepEqual(conflicts.cancelled, { count: 1, reason: 'generation', nodes: 1, provider: false, sockets: 0, exportedNode: 'offline-node' })
        assert.deepEqual(conflicts.discarded, { nodes: 0, generation: '3', disabledBroadcast: true, pending: false, sockets: 1 })
        assert.deepEqual(conflicts.isolated, { nodes: 0, pending: false })
        const permission = await cdp.evaluate(`(async () => {
            __offlineApi(); let state = await __mountCollaboration(${JSON.stringify(`${room}-permission`)})
            __seedNode(state.instance, 'pending-permission', 'private draft'); state.instance.setWriteEnabled(false)
            await new Promise(resolve => setTimeout(resolve, 150)); state.app.unmount()
            __onlineApi(0, false); state = await __mountCollaboration(${JSON.stringify(`${room}-permission`)}, 'cancel')
            const result = { reason: state.conflicts[0]?.reason, pending: state.instance.hasPendingLocalChanges.value,
                writable: state.instance.writeEnabled.value, provider: Boolean(state.instance.provider.value), text: state.instance.doc.getMap('nodes').get('pending-permission')?.get('contentText')?.toString() }
            state.app.unmount(); return result
        })()`)
        assert.deepEqual(permission, { reason: 'permission', pending: true, writable: false, provider: false, text: 'private draft' })
        const denied = []
        for (const stage of ['relay', 'state']) for (const code of [401, 403, 404]) {
            const denial = await cdp.evaluate(`(async () => {
                const roomId = ${JSON.stringify(`${room}-denied-${stage}-${code}`)}, sockets = __collabSockets.length
                __offlineApi(); let state = await __mountCollaboration(roomId)
                __seedNode(state.instance, 'revoked-draft', 'exportable revoked draft')
                await new Promise(resolve => setTimeout(resolve, 150)); state.app.unmount()
                __deniedApi(${JSON.stringify(stage)}, ${code}); state = await __mountCollaboration(roomId, 'cancel')
                const cancelled = { count: state.conflicts.length, reason: state.conflicts[0]?.reason,
                    accessRevoked: state.conflicts[0]?.accessRevoked, pending: state.instance.hasPendingLocalChanges.value,
                    writable: state.instance.writeEnabled.value, provider: Boolean(state.instance.provider.value),
                    exportedText: state.conflicts[0]?.localState.nodes?.['revoked-draft']?.contentText,
                    text: state.instance.doc.getMap('nodes').get('revoked-draft')?.get('contentText')?.toString(),
                    calls: { ...__deniedCalls } }
                state.app.unmount()
                __deniedApi(${JSON.stringify(stage)}, ${code}); state = await __mountCollaboration(roomId, 'discard')
                const discarded = { count: state.conflicts.length, nodes: state.instance.doc.getMap('nodes').size,
                    pending: state.instance.hasPendingLocalChanges.value, provider: Boolean(state.instance.provider.value),
                    calls: { ...__deniedCalls } }
                await new Promise(resolve => setTimeout(resolve, 150)); state.app.unmount()
                __deniedApi(${JSON.stringify(stage)}, ${code}); state = await __mountCollaboration(roomId, 'cancel')
                ${stage === 'relay' && code === 403 ? 'await new Promise(resolve => setTimeout(resolve, 1800))' : ''}
                const restored = { conflicts: state.conflicts.length, nodes: state.instance.doc.getMap('nodes').size,
                    pending: state.instance.hasPendingLocalChanges.value, writable: state.instance.writeEnabled.value,
                    calls: { ...__deniedCalls }, newSockets: __collabSockets.length - sockets }
                state.app.unmount(); return { stage: ${JSON.stringify(stage)}, code: ${code}, cancelled, discarded, restored }
            })()`)
            const calls = { relay: 1, state: stage === 'state' ? 1 : 0 }
            assert.deepEqual(denial.cancelled, { count: 1, reason: 'permission', accessRevoked: true, pending: true,
                writable: false, provider: false, exportedText: 'exportable revoked draft', text: 'exportable revoked draft', calls })
            assert.deepEqual(denial.discarded, { count: 1, nodes: 0, pending: false, provider: false, calls })
            assert.deepEqual(denial.restored, { conflicts: 0, nodes: 0, pending: false, writable: false, calls, newSockets: 0 })
            denied.push(denial)
        }
        const deniedDialog = await cdp.evaluate(`(async () => {
            const component = (await import('/src/components/canvas/LocalCollaborationConflictDialog.vue')).default
            const { i18n } = await import('/src/locales/index.ts')
            const { h, nextTick } = await import((await (await fetch('/src/composables/useYjs.ts')).text()).match(/from\\s+["']([^"']*\\/vue\\.js[^"']*)["']/)[1])
            const host = document.createElement('div'); document.body.append(host)
            const app = __collab.createApp({ render: () => h(component, { conflict: {
                reason: 'permission', accessRevoked: true, localGeneration: 0, serverGeneration: 0, localState: {}
            } }) }); app.use(i18n); app.mount(host); await nextTick()
            i18n.global.locale.value = 'zh-CN'; await nextTick()
            const zh = document.querySelector('.dialog-actions .confirm-btn')?.textContent
            i18n.global.locale.value = 'en-US'; await nextTick()
            const en = document.querySelector('.dialog-actions .confirm-btn')?.textContent
            app.unmount(); host.remove(); return { zh, en }
        })()`)
        assert.deepEqual(deniedDialog, { zh: '丢弃本地副本', en: 'Discard local copy' })
        await cdp.evaluate('window.WebSocket = __collab.NativeSocket')
        const result = { passed: true, rendererReloadRestored: restored, conflicts, permission, denied, deniedDialog,
            scope: 'Production source composable + Chromium IndexedDB; mocked state/relay and no real WebSocket transport' }
        const evidence = path.join(root, '.cache/yjs-persistence-validation-latest.json'); fs.mkdirSync(path.dirname(evidence), { recursive: true }); fs.writeFileSync(evidence, JSON.stringify(result, null, 2) + '\n')
        console.log(JSON.stringify(result, null, 2))
    } finally { cdp?.close(); kill(electron); kill(vite) }
}
main().then(() => process.exit(0)).catch(error => { console.error(error.stack || error); process.exit(1) })
