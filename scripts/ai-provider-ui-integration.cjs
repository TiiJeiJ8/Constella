const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { createHash } = require('node:crypto')
const { connect, until, port } = require('./test-support/app-harness.cjs')
const { temporaryDirectory, spawnTestProcess, stop } = require('./test-support/test-runtime.cjs')

async function main() {
    const root = path.resolve(__dirname, '..')
    const scratch = temporaryDirectory('ai-provider-ui')
    const evidence = path.join(root, '.cache', 'ai-provider-ui', String(Date.now()))
    fs.mkdirSync(evidence, { recursive: true })
    const log = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const modelKey = 'synthetic-desktop-provider-key'
    const observed = [], held = []
    const network = { hold: false, catalog: 'full' }
    const upstream = http.createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*')
        response.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type')
        response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
        if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return }
        const url = new URL(request.url, 'http://127.0.0.1')
        if (url.pathname === '/api/v1/auth/identity') {
            assert.equal(request.headers.authorization, 'Bearer synthetic-auth-provider-ui-user')
            response.writeHead(200, { 'content-type': 'application/json' })
            response.end(JSON.stringify({ success: true, code: 200, data: { serviceId: '12000245-0000-4000-8000-000000000001', userId: 'provider-ui-user' } }))
            return
        }
        if (url.pathname.startsWith('/api/v1/')) {
            response.writeHead(200, { 'content-type': 'application/json' })
            response.end(JSON.stringify({ code: 200, data: /^\/api\/v1\/rooms\/[^/]+\/members$/.test(url.pathname) ? { members: [{ id: 'provider-ui-member', user_id: 'provider-ui-user' }], capabilities: { can_view: true, can_edit: true } } : [] }))
            return
        }
        assert.equal(request.headers.authorization, 'Bearer ' + modelKey)
        const chunks = []
        request.on('data', chunk => chunks.push(chunk))
        request.on('end', () => {
            const body = Buffer.concat(chunks).toString()
            observed.push({ method: request.method, path: url.pathname, body })
            if (request.method === 'GET' && url.pathname.endsWith('/models')) {
                if (network.catalog === 'fail') { response.writeHead(503); response.end('synthetic failure'); return }
                response.writeHead(200, { 'content-type': 'application/json' })
                response.end(JSON.stringify({ data: network.catalog === 'missing' ? [{ id: 'other-model' }] : [{ id: 'shared-model' }, { id: 'other-model' }], object: 'list' }))
                return
            }
            assert.equal(request.method, 'POST')
            assert(url.pathname.endsWith('/chat/completions'))
            const input = JSON.parse(body)
            assert.equal(input.stream, true)
            const structured = JSON.parse(input.messages.find(message => message.role === 'user').content)
            response.writeHead(200, { 'content-type': 'text/event-stream' })
            const event = (content, finish = null) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: finish }] }) + '\n\n'
            const finish = () => response.end(event('-draft-complete"}', 'stop') + 'data: [DONE]\n\n')
            if (structured.task !== 'This is a connection protocol test. Return exactly one JSON object with only body equal to the string OK.') {
                assert.equal(body.includes('外部通知内容'), false)
                response.write(event('{"body":"host-private-generated'))
                if (network.hold) held.push(finish)
                else finish()
            } else response.end(event(JSON.stringify({ body: 'OK' }), 'stop') + 'data: [DONE]\n\n')
        })
    })
    await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
    const upstreamUrl = 'http://127.0.0.1:' + upstream.address().port
    const { createServer } = await import('vite')
    const { default: vue } = await import('@vitejs/plugin-vue')
    const server = await createServer({
        configFile: false, cacheDir: path.join(scratch, 'vite'),
        plugins: [vue(), { name: 'ai-provider-ui-page', configureServer(instance) {
            instance.middlewares.use('/__ai-provider-ui', (_request, response) => { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><html><body></body></html>') })
        } }],
        resolve: { alias: { '@/composables/useCanvasRoom': path.join(__dirname, 'ai-provider-ui-cases.ts'), '@': path.join(root, 'src'), '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts') } },
        define: { __APP_VERSION__: JSON.stringify(require('../package.json').version) },
        optimizeDeps: { entries: ['scripts/ai-provider-ui-cases.ts'] },
        server: { host: '127.0.0.1', port: await port(), strictPort: true, watch: null, hmr: false }
    })
    let electron, client
    const contexts = new Map()
    const frameSessions = new Map()
    try {
        await server.listen()
        const rendererUrl = 'http://127.0.0.1:' + server.httpServer.address().port + '/__ai-provider-ui'
        const archive = fs.readFileSync(path.join(root, 'examples/plugins/notice-card-plugin.constella-plugin'))
        assert.equal(createHash('sha256').update(archive).digest('hex'), '88f66369bfc6a9d5e9c243ff10fece9e4da04a4775177c425eba3f88d6171b9c')
        fs.writeFileSync(path.join(scratch, 'notice-card-plugin.constella-plugin'), archive)
        fs.mkdirSync(path.join(scratch, 'dist-electron'))
        for (const entry of ['main.js', 'preload.js']) {
            const original = path.join(root, 'dist-electron', entry)
            assert(fs.existsSync(original), 'Run the production build before UI integration')
            assert(fs.readFileSync(original, 'utf8').includes(entry === 'main.js' ? 'ai-configure-connection' : 'aiClient'), 'The build must include the new desktop bridge')
            fs.copyFileSync(original, path.join(scratch, 'dist-electron', entry))
        }
        fs.writeFileSync(path.join(scratch, 'package.json'), JSON.stringify({ name: 'constella-ai-provider-ui', type: 'module', version: require('../package.json').version, main: 'bootstrap.mjs' }))
        fs.writeFileSync(path.join(scratch, 'bootstrap.mjs'), [
            "import {app,dialog} from 'electron';import fs from 'node:fs';",
            "dialog.showMessageBox=async(...args)=>{if(!/Notice Card Plugin/.test(args.at(-1)?.message||''))throw Error('Unexpected native dialog');return {response:1}};",
            "app.disableHardwareAcceleration();app.once('browser-window-created',(_event,window)=>{window.setContentSize(1440,1000);window.webContents.setBackgroundThrottling(false);",
            'const captureSignal=' + JSON.stringify(path.join(scratch, 'capture.json')) + ';let capturing=false;const captureTimer=setInterval(async()=>{if(capturing||!fs.existsSync(captureSignal))return;capturing=true;let filename;try{filename=JSON.parse(fs.readFileSync(captureSignal,"utf8")).filename;fs.unlinkSync(captureSignal);if(!/^[a-z-]+[.]png$/.test(filename))throw Error("Invalid capture name");if(window.isVisible())throw Error("Fixture window must stay hidden");await window.webContents.capturePage(undefined,{stayAwake:true});await window.webContents.executeJavaScript("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");const image=await window.webContents.capturePage(undefined,{stayAwake:true});if(image.isEmpty()||window.isVisible())throw Error("Invalid hidden capture");fs.writeFileSync(' + JSON.stringify(evidence) + '+"/"+filename,image.toPNG())}catch{if(filename)fs.writeFileSync(' + JSON.stringify(evidence) + '+"/"+filename+".failed","capture-unavailable")}finally{capturing=false}},50);captureTimer.unref();window.once("closed",()=>clearInterval(captureTimer));',
            'window.webContents.session.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(details,respond)=>{const url=new URL(details.url);if([' + JSON.stringify(new URL(rendererUrl).host) + ',' + JSON.stringify(new URL(upstreamUrl).host) + '].includes(url.host))return respond({});fs.appendFileSync(' + JSON.stringify(path.join(evidence, 'rejected-network.jsonl')) + ',JSON.stringify({protocol:url.protocol,host:url.host,path:url.pathname})+"\\n");respond({cancel:true})});});',
            "await import('./dist-electron/main.js');"
        ].join(''))
        const debugPort = await port()
        const environment = { ...process.env, SKIP_BACKEND: 'true', VITE_DEV_SERVER_URL: rendererUrl, CONSTELLA_STARTUP_TEST: 'true', TEMP: scratch, TMP: scratch }
        delete environment.ELECTRON_RUN_AS_NODE
        delete environment.PSModulePath
        electron = spawnTestProcess(require('electron'), [scratch, '--user-data-dir=' + path.join(scratch, 'profile'), '--remote-debugging-port=' + debugPort, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--disable-background-networking'], { cwd: root, env: environment, windowsHide: true, stdio: ['ignore', log, log] })
        client = await connect(debugPort, '/__ai-provider-ui')
        await client.size(1440, 1000)
        const screenshots = []
        const takeShot = async filename => {
            await client.eval('new Promise(resolve => setTimeout(resolve, 350))')
            fs.writeFileSync(path.join(scratch, 'capture.json'), JSON.stringify({ filename }))
            try {
                await until(() => fs.existsSync(path.join(evidence, filename)) || fs.existsSync(path.join(evidence, filename + '.failed')), 'hidden native page capture', 8000)
                assert(fs.existsSync(path.join(evidence, filename)))
                screenshots.push({ filename, captured: true })
            } catch { screenshots.push({ filename, captured: false, reason: 'hidden-window-capture-unavailable' }) }
        }
        client.on('Runtime.executionContextCreated', ({ context }) => { if (context.auxData?.isDefault) contexts.set(context.auxData.frameId, context.id) })
        client.on('Runtime.executionContextDestroyed', ({ executionContextId }) => { for (const [id, value] of contexts) if (value === executionContextId) contexts.delete(id) })
        await client.call('Runtime.disable')
        await client.call('Runtime.enable')
        const invoke = (method, ...args) => client.eval('aiProviderUi.' + method + '(' + args.map(value => JSON.stringify(value)).join(',') + ')')
        await client.eval("import('/scripts/ai-provider-ui-cases.ts').then(module=>{window.aiProviderUi=module})")
        await until(() => client.eval('Boolean(window.aiProviderUi)'), 'provider UI cases module', 60000)
        const setup = await invoke('setup', upstreamUrl)
        assert.equal(setup.desktop, true)
        function sessionCall(sessionId, method, params = {}) {
            return new Promise((resolve, reject) => {
                const id = ++client.id
                const timeout = setTimeout(() => { client.pending.delete(id); reject(Error('CDP frame timeout ' + method)) }, 15000)
                client.pending.set(id, { r: resolve, j: reject, t: timeout })
                client.socket.send(JSON.stringify({ id, method, params, sessionId }))
            })
        }
        async function frameContext(name) {
            return until(async () => {
                const tree = await client.call('Page.getFrameTree')
                function find(entry) { if (entry.frame.name === name && contexts.has(entry.frame.id)) return contexts.get(entry.frame.id); for (const child of entry.childFrames || []) { const found = find(child); if (found) return found } }
                const contextId = find(tree.frameTree)
                if (contextId) return { contextId }
                const targets = await client.call('Target.getTargets')
                for (const target of targets.targetInfos.filter(target => target.type === 'iframe')) {
                    let sessionId = frameSessions.get(target.targetId)
                    if (!sessionId) {
                        sessionId = (await client.call('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId
                        frameSessions.set(target.targetId, sessionId)
                        await sessionCall(sessionId, 'Runtime.enable')
                        await sessionCall(sessionId, 'Page.enable')
                    }
                    const frameTree = await sessionCall(sessionId, 'Page.getFrameTree')
                    if (frameTree.frameTree.frame.name === name) return { sessionId }
                }
                return null
            }, 'external plugin ' + name + ' context')
        }
        async function frameEval(name, expression) {
            const frame = await frameContext(name)
            const params = { ...(frame.contextId ? { contextId: frame.contextId } : {}), expression, awaitPromise: true, returnByValue: true }
            const result = await (frame.sessionId ? sessionCall(frame.sessionId, 'Runtime.evaluate', params) : client.call('Runtime.evaluate', params))
            if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
            return result.result?.value
        }
        async function isolation(name) {
            await until(() => frameEval(name, 'Boolean(document.getElementById("view")?._vnode?.component?.subTree?.props?.content)'), 'plugin original component mounted')
            const probe = await frameEval(name, '(()=>{const props=document.getElementById("view")._vnode.component.subTree.props;let parentReadable=false,storageReadable=false;try{parentReadable=!!parent.document}catch{};try{void localStorage.length;storageReadable=true}catch{};return {origin:globalThis.origin,bridge:typeof window.electron,hostRuntime:typeof window.aiProviderUi,parentReadable,storageReadable,props:Object.keys(props).filter(key=>!key.startsWith("on")).sort(),content:Object.keys(props.content).sort(),metadata:Object.keys(props.content.metadata||{}).sort(),privateData:JSON.stringify(props).includes("host-private")}})()')
            assert.equal(probe.origin, 'null')
            assert.equal(probe.bridge, 'undefined')
            assert.equal(probe.hostRuntime, 'undefined')
            assert.equal(probe.parentReadable, false)
            assert.equal(probe.storageReadable, false)
            assert.equal(probe.privateData, false)
            assert.deepEqual(probe.metadata, ['title', 'tone'])
            assert.deepEqual(probe.props, name === 'renderer' ? ['content', 'displayMode', 'height', 'scale', 'width'] : ['content', 'nodeId', 'readOnly'])
            return probe
        }
        async function editCard(action, source) {
            const before = await invoke('snapshot')
            await invoke('openCard')
            await isolation('editor')
            await frameEval('editor', '(()=>{const values=' + JSON.stringify([source + ' synthetic title', 'success', source + ' synthetic notice']) + ';[...document.querySelectorAll("input,select,textarea")].forEach((field,index)=>{field.value=values[index];field.dispatchEvent(new Event(field.tagName==="SELECT"?"change":"input"))});[...document.querySelectorAll("button")].find(button=>button.textContent===' + JSON.stringify(action) + ').click()})()')
            await until(() => client.eval('!document.querySelector("iframe[data-plugin-view=editor]")'), 'plugin ' + action)
            const after = await invoke('snapshot')
            fs.writeFileSync(path.join(evidence, source + '-' + action.toLowerCase() + '-snapshot.json'), JSON.stringify({ before, after }, null, 2))
            assert.equal(after.writes - before.writes, action === 'Save' ? 1 : 0)
            if (action === 'Save') {
                assert.equal(after.card.data, source + ' synthetic notice')
                assert.equal(after.card.metadata.title, source + ' synthetic title')
                assert.equal(after.card.metadata.tone, 'success')
            } else assert.deepEqual(after.card, before.card)
            return { action, writes: after.writes - before.writes }
        }
        const scenarios = []
        const installed = await invoke('loadPlugin', 'installed', path.join(scratch, 'notice-card-plugin.constella-plugin'))
        for (const source of ['installed', 'development']) {
            if (source === 'development') {
                await invoke('enablePlugin', 'installed', false)
                const directory = path.join(scratch, 'development')
                fs.mkdirSync(directory)
                for (const entry of ['dist', 'i18n', 'manifest.json']) fs.cpSync(path.join(installed.installDir, entry), path.join(directory, entry), { recursive: true })
                await invoke('loadPlugin', 'development', directory)
            }
            const initialIsolation = await isolation('renderer')
            await invoke('openSettings')
            if (source === 'installed') {
                const first = await invoke('saveConnection', 'Provider One', upstreamUrl + '/first/v1', modelKey)
                assert.equal(first.persistence, 'secure')
                await invoke('enableModel', 'shared-model', true)
                const configured = await invoke('snapshot')
                await invoke('closeSettings')
                await invoke('openSettings')
                assert.equal(await client.eval('document.querySelector(".ai-connection-card.selected").dataset.connectionId'), first.id, 'Reopening settings must keep the configured provider selected')
                assert.equal(await client.eval('document.querySelector("[name=connection-name]").value'), 'Provider One')
                assert.deepEqual((await invoke('snapshot')).connections, configured.connections)
                assert.equal((await invoke('snapshot')).defaultKey, configured.defaultKey)
                const second = await invoke('saveConnection', 'Provider Two', upstreamUrl + '/second/v1', modelKey)
                await invoke('enableModel', 'shared-model')
                await invoke('closeSettings')
                await invoke('openSettings')
                assert.equal(await client.eval('document.querySelector(".ai-connection-card.selected").dataset.connectionId'), second.id, 'The last viewed provider must restore independently of the default model')
                let snapshot = await invoke('snapshot')
                assert.equal(snapshot.defaultKey, JSON.stringify([first.id, 'shared-model']))
                assert.equal(snapshot.connections.filter(connection => connection.models.some(model => model.id === 'shared-model' && model.enabled)).length, 2)
                await invoke('selectConnection', first.id)
                await invoke('closeSettings')
                await invoke('openSettings')
                assert.equal(await client.eval('document.querySelector(".ai-connection-card.selected").dataset.connectionId'), first.id, 'Selecting an existing provider must survive closing settings')
                const beforeTest = observed.filter(item => item.method === 'POST').length
                await invoke('prepareTest', 'shared-model')
                assert.equal(observed.filter(item => item.method === 'POST').length, beforeTest)
                await invoke('cancelTest')
                assert.equal(observed.filter(item => item.method === 'POST').length, beforeTest)
                await invoke('prepareTest', 'shared-model')
                await invoke('confirmTest')
                assert.equal(observed.filter(item => item.method === 'POST').length, beforeTest + 1)
                snapshot = await invoke('snapshot')
                assert.equal(snapshot.defaultKey, JSON.stringify([first.id, 'shared-model']))
                await client.eval('document.querySelector(".ai-provider-models").scrollIntoView({block:"start"})')
                await takeShot('settings.png')
                scenarios.push({ scenario: 'settings-connections-and-confirmed-test', passed: true, connections: 2, sameModelIsolated: true, cancelRequests: 0, confirmedTestRequests: 1, secureCredential: true })
            }
            await isolation('renderer')
            await invoke('closeSettings')
            const beforeGeneration = observed.filter(item => item.method === 'POST').length
            network.hold = true
            const prepared = await invoke('beginTask')
            assert.equal(observed.filter(item => item.method === 'POST').length, beforeGeneration)
            await invoke('confirmTask')
            await until(() => held.length === 1, 'local HTTP generation initial chunk')
            assert.equal(observed.filter(item => item.method === 'POST').length, beforeGeneration + 1)
            const sent = observed.filter(item => item.method === 'POST').at(-1)
            assert.equal(sent.body, prepared.body)
            const saved = await editCard('Save', source)
            const cancelled = await editCard('Cancel', source)
            await isolation('renderer')
            if (source === 'development') {
                await invoke('captureRenderer')
                fs.utimesSync(path.join(scratch, 'development/manifest.json'), new Date(), new Date())
                await invoke('waitRendererReload')
            } else await invoke('reload')
            await isolation('renderer')
            assert.equal(observed.filter(item => item.method === 'POST').length, beforeGeneration + 1)
            held.shift()()
            await invoke('finishTask', prepared.taskId)
            const completedIsolation = await isolation('renderer')
            await client.eval('document.querySelector(".ai-result-section").scrollIntoView({block:"nearest"})')
            await takeShot(source + '-canvas.png')
            scenarios.push({ scenario: source + '-plugin-real-ai-coexistence', passed: true, initialIsolation, completedIsolation, saved, cancelled, oneConfirmedGeneration: true, completePreviewEqualsHttpBody: true, reloadAddedRequests: 0, taskAndDraftPreserved: true })
            network.hold = false
        }
        for (const kind of ['text', 'markdown']) {
            const before = await invoke('snapshot')
            const requestCount = observed.filter(item => item.method === 'POST').length
            network.hold = true
            const prepared = await invoke('beginEditorTask', kind)
            assert.equal(observed.filter(item => item.method === 'POST').length, requestCount)
            await invoke('confirmTask')
            await until(() => held.length === 1, kind + ' editor real SSE chunk')
            assert.equal(observed.filter(item => item.method === 'POST').length, requestCount + 1)
            assert.equal(observed.filter(item => item.method === 'POST').at(-1).body, prepared.body)
            await client.eval('[...document.querySelectorAll(".ai-result-section")].find(item=>item.getBoundingClientRect().width>0).scrollIntoView({block:"nearest"})')
            await takeShot(kind + '-editor-stream.png')
            const stopped = await invoke('stopTask', prepared.taskId)
            assert.equal(stopped.body, 'host-private-generated')
            held.shift()()
            await client.eval('new Promise(resolve => setTimeout(resolve, 120))')
            assert.deepEqual(await invoke('taskResult'), stopped)
            await invoke('closeEditor', kind)
            const after = await invoke('snapshot')
            assert.equal(after.writes, before.writes)
            assert.equal(observed.filter(item => item.method === 'POST').length, requestCount + 1)
            scenarios.push({ scenario: kind + '-editor-real-stream-and-stop', passed: true, actualMuya: prepared.actualMuya, oneConfirmedRequest: true, completePreviewEqualsHttpBody: true, partialBodyPreserved: true, lateTailIgnored: true, graphWrites: 0 })
            network.hold = false
        }
        assert.deepEqual(client.errors, [])
        const snapshot = await invoke('snapshot')
        assert.deepEqual(snapshot.renderingErrors, [])
        const rejected = path.join(evidence, 'rejected-network.jsonl')
        assert.equal(fs.existsSync(rejected) ? fs.readFileSync(rejected, 'utf8').trim() : '', '')
        const result = { passed: true, actualCanvasView: true, actualSettingsPanel: true, productionMainAndPreload: true, actualSafeStorage: true, actualHttpSse: true, originalArchiveSha256: createHash('sha256').update(archive).digest('hex'), syntheticRoom: true, externalNetworkRequests: 0, paidRequests: 0, screenshots, requests: observed.map(item => ({ method: item.method, path: item.path, byteLength: Buffer.byteLength(item.body) })), scenarios }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
        console.log(JSON.stringify({ passed: true, scenarios: scenarios.length, evidence }))
    } catch (error) {
        fs.writeFileSync(path.join(evidence, 'failure.txt'), error.stack || String(error))
        if (client) {
            fs.writeFileSync(path.join(evidence, 'page.txt'), await client.text().catch(() => 'page unavailable'))
            fs.writeFileSync(path.join(evidence, 'frames.json'), JSON.stringify({ contexts: [...contexts], tree: await client.call('Page.getFrameTree').catch(() => null), frames: await client.eval('[...document.querySelectorAll("iframe")].map(frame=>({name:frame.name,view:frame.dataset.pluginView}))').catch(() => null), errors: client.errors }, null, 2))
            await client.shot(path.join(evidence, 'failure.png')).catch(() => undefined)
        }
        throw error
    } finally {
        client?.close()
        stop(electron)
        upstream.closeAllConnections()
        await new Promise(resolve => upstream.close(resolve))
        await server.close()
        fs.closeSync(log)
    }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
