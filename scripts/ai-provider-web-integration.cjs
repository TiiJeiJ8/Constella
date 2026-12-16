const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { connect, until, port } = require('./test-support/app-harness.cjs')
const { temporaryDirectory, launchEdge, stop } = require('./test-support/test-runtime.cjs')

async function main() {
    const root = path.resolve(__dirname, '..')
    const evidence = path.join(root, '.cache', 'ai-provider-web', String(Date.now()))
    fs.mkdirSync(evidence, { recursive: true })
    const log = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const observations = [], networkFailures = [], held = [], identities = [], membershipRequests = []
    const network = { hold: false, memberId: 'stable-web-member-record', firstKey: 'synthetic-web-provider-key', secondKey: 'synthetic-web-provider-key' }
    const event = (content, finish = null) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: finish }] }) + '\n\n'
    async function fixture(serviceId) {
        const upstream = http.createServer((request, response) => {
            response.setHeader('Access-Control-Allow-Origin', '*')
            response.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type')
            response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
            if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return }
            const url = new URL(request.url, 'http://127.0.0.1')
            if (url.pathname.startsWith('/api/v1/')) {
                const match = /^Bearer synthetic-auth-(web-user-[ab])$/.exec(request.headers.authorization || '')
                if (!match) { response.writeHead(401); response.end('{}'); return }
                response.writeHead(200, { 'content-type': 'application/json' })
                if (url.pathname === '/api/v1/auth/identity') {
                    identities.push({ serviceId, userId: match[1] })
                    response.end(JSON.stringify({ success: true, code: 200, data: { serviceId, userId: match[1] } }))
                } else if (/^\/api\/v1\/rooms\/[^/]+\/members$/.test(url.pathname)) {
                    membershipRequests.push({ serviceId, userId: match[1], memberId: network.memberId })
                    response.end(JSON.stringify({ code: 200, data: { members: [{ id: network.memberId, user_id: match[1] }], capabilities: { can_view: true, can_edit: true } } }))
                } else response.end(JSON.stringify({ code: 200, data: [] }))
                return
            }
            const expectedKey = url.pathname.startsWith('/second/') ? network.secondKey : network.firstKey
            if (request.headers.authorization !== 'Bearer ' + expectedKey) {
                networkFailures.push({ method: request.method, path: url.pathname, reason: 'unexpected-synthetic-key' })
                response.writeHead(401); response.end('{}'); return
            }
            const chunks = []
            request.on('data', chunk => chunks.push(chunk))
            request.on('end', () => {
                try {
                    const body = Buffer.concat(chunks).toString()
                    const observed = { method: request.method, path: url.pathname, body, closed: false }
                    observations.push(observed)
                    if (request.method === 'GET' && url.pathname.endsWith('/models')) {
                        response.writeHead(200, { 'content-type': 'application/json' })
                        response.end(JSON.stringify({ data: [{ id: 'shared-model', context_window: 32768, max_output_tokens: 2048 }, { id: 'other-model' }], object: 'list' }))
                        return
                    }
                    assert.equal(request.method, 'POST')
                    assert(url.pathname.endsWith('/chat/completions'))
                    const input = JSON.parse(body)
                    assert.equal(input.stream, true)
                    const structured = JSON.parse(input.messages.find(message => message.role === 'user').content)
                    response.writeHead(200, { 'content-type': 'text/event-stream' })
                    if (structured.task !== 'This is a connection protocol test. Return exactly one JSON object with only body equal to the string OK.') {
                        response.write(event('{"body":"web-generated-first'))
                        const finish = () => { if (!response.destroyed) response.end(event('-complete"}', 'stop') + 'data: [DONE]\n\n') }
                        if (network.hold) {
                            response.on('close', () => { observed.closed = true })
                            held.push({ finish, observed })
                        } else finish()
                    } else response.end(event(JSON.stringify({ body: 'OK' }), 'stop') + 'data: [DONE]\n\n')
                } catch (error) {
                    networkFailures.push({ method: request.method, path: url.pathname, reason: error.message })
                    if (!response.headersSent) response.writeHead(500)
                    response.end()
                }
            })
        })
        await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
        return { upstream, origin: 'http://127.0.0.1:' + upstream.address().port }
    }
    const firstService = await fixture('12000245-0000-4000-8000-000000000011')
    const secondService = await fixture('12000245-0000-4000-8000-000000000012')
    const { createServer } = await import('vite')
    const { default: vue } = await import('@vitejs/plugin-vue')
    const server = await createServer({
        configFile: false,
        cacheDir: temporaryDirectory('ai-provider-web-vite'),
        plugins: [vue(), { name: 'ai-provider-web-page', configureServer(instance) {
            instance.middlewares.use('/__ai-provider-web', (_request, response) => { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><html><body></body></html>') })
        } }],
        resolve: { alias: { '@/composables/useCanvasRoom': path.join(__dirname, 'ai-provider-web-cases.ts'), '@': path.join(root, 'src'), '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts') } },
        define: { __APP_VERSION__: JSON.stringify(require('../package.json').version) },
        optimizeDeps: { entries: ['scripts/ai-provider-web-cases.ts'] },
        server: { host: '127.0.0.1', port: await port(), strictPort: true, watch: null, hmr: false }
    })
    let browser, client
    const rejected = [], results = []
    const posts = () => observations.filter(item => item.method === 'POST')
    const catalogs = () => observations.filter(item => item.method === 'GET')
    function pass(scenario, detail = {}) {
        const result = { scenario, passed: true, ...detail }
        results.push(result)
        console.log(JSON.stringify(result))
    }
    try {
        await server.listen()
        const rendererOrigin = 'http://127.0.0.1:' + server.httpServer.address().port
        const debugPort = await port()
        browser = launchEdge(debugPort, rendererOrigin + '/__ai-provider-web', log)
        client = await connect(debugPort, '/__ai-provider-web')
        await until(() => client.eval('document.readyState === "complete" && location.pathname === "/__ai-provider-web"'), 'Web test page loaded')
        const allowedHosts = new Set([rendererOrigin, firstService.origin, secondService.origin].map(origin => new URL(origin).host))
        client.on('Fetch.requestPaused', async ({ requestId, request }) => {
            const target = new URL(request.url)
            if (allowedHosts.has(target.host)) await client.call('Fetch.continueRequest', { requestId })
            else {
                rejected.push({ protocol: target.protocol, host: target.host, path: target.pathname })
                await client.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
            }
        })
        await client.call('Fetch.enable', { patterns: [{ urlPattern: 'http://*/*' }, { urlPattern: 'https://*/*' }] })
        const invoke = (method, ...args) => client.eval('aiProviderWeb.' + method + '(' + args.map(value => JSON.stringify(value)).join(',') + ')')
        async function load() {
            await client.eval("import('/scripts/ai-provider-web-cases.ts').then(module=>{window.aiProviderWeb=module})")
            await until(() => client.eval('Boolean(window.aiProviderWeb)'), 'Web integration cases module', 60000)
            return invoke('setup', firstService.origin)
        }
        console.log(JSON.stringify({ scenario: 'web-settings-and-models', status: 'running' }))
        const initial = await load()
        assert.equal(initial.desktop, false)
        assert.deepEqual(initial.connections, [])
        await invoke('openSettings')
        const first = await invoke('saveConnection', 'Web Provider One', firstService.origin + '/first/v1', network.firstKey)
        await invoke('enableModel', 'shared-model', true)
        const second = await invoke('saveConnection', 'Web Provider Two', firstService.origin + '/second/v1', network.secondKey)
        await invoke('enableModel', 'shared-model')
        await invoke('selectConnection', first.id)
        await invoke('addManualModel', 'manual-model')
        await invoke('enableModel', 'manual-model')
        const configured = await invoke('snapshot')
        assert.equal(configured.defaultKey, JSON.stringify([first.id, 'shared-model']))
        assert.equal(configured.connections.filter(connection => connection.models.some(model => model.id === 'shared-model' && model.enabled)).length, 2)
        assert.equal(posts().length, 0)
        assert.equal(catalogs().length, 2)
        pass('web-settings-and-models', { connections: 2, isolatedSameModel: true, manualEnabled: true, modelGets: 2, generationPosts: 0, credentials: 'memory only' })

        let before = posts().length
        await invoke('prepareTest', 'shared-model')
        assert.equal(posts().length, before)
        await invoke('cancelTest')
        assert.equal(posts().length, before)
        const testBody = await invoke('prepareTest', 'shared-model')
        assert.equal(posts().length, before)
        await invoke('confirmTest')
        assert.equal(posts().length, before + 1)
        assert.equal(posts().at(-1).body, testBody)
        assert.equal((await invoke('snapshot')).defaultKey, configured.defaultKey)
        pass('web-single-confirmed-test', { cancelPosts: 0, duplicateConfirmationPosts: 1, completePreviewEqualsHttpBody: true, defaultPreserved: true })

        await invoke('closeSettings')
        before = posts().length
        network.hold = true
        const prepared = await invoke('beginCanvasTask', JSON.stringify([second.id, 'shared-model']))
        assert.equal(posts().length, before)
        await invoke('confirmTask')
        await until(() => held.length === 1, 'held real Web generation')
        assert.equal(posts().length, before + 1)
        assert.equal(posts().at(-1).path, '/second/v1/chat/completions')
        assert.equal(posts().at(-1).body, prepared.body)
        const stopped = await invoke('stopTask')
        await until(() => held[0].observed.closed, 'browser abort closes actual SSE receiver')
        held.shift().finish()
        const afterStop = await invoke('stoppedSnapshot')
        assert.equal(afterStop.body, 'web-generated-first')
        assert.equal(afterStop.writes, 0)
        assert.equal(afterStop.stopped, true)
        assert(afterStop.status.includes('生成未完成'))
        assert.equal(posts().length, before + 1)
        assert.equal((await invoke('snapshot')).defaultKey, configured.defaultKey)
        await invoke('saveTemplate')
        pass('web-canvas-real-stream-and-stop', { reviewedBodySentOnce: true, perTaskProviderSwitch: true, persistedDefaultUnchanged: true, browserAbortObserved: true, retainedBody: stopped.body, graphWrites: stopped.writes })

        network.hold = false
        before = posts().length
        const complete = await invoke('beginCanvasTask')
        await invoke('confirmTask')
        const finished = await invoke('finishTask', complete.taskId)
        assert.equal(posts().length, before + 1)
        assert.equal(posts().at(-1).path, '/first/v1/chat/completions')
        assert.equal(posts().at(-1).body, complete.body)
        assert.equal(finished.writes, 0)
        pass('web-canvas-default-generation', { onePost: true, defaultProvider: true, completePreviewEqualsHttpBody: true, graphWrites: 0 })

        for (const kind of ['text', 'markdown']) {
            before = posts().length
            const editor = await invoke('beginEditorTask', kind)
            assert.equal(posts().length, before)
            await invoke('confirmTask')
            const draft = await invoke('finishTask', editor.taskId)
            assert.equal(posts().length, before + 1)
            assert.equal(posts().at(-1).body, editor.body)
            assert.equal(draft.writes, 0)
            await invoke('closeEditor', kind)
            pass('web-' + kind + '-editor-generation', { actualCenteredEditor: true, actualMuya: kind === 'markdown', onePost: true, completePreviewEqualsHttpBody: true, graphWrites: 0 })
        }

        await invoke('checkStorageNoKeys', [network.firstKey, network.secondKey])
        const getsBeforeReload = catalogs().length
        before = posts().length
        await client.call('Page.reload')
        await until(() => client.eval('document.readyState === "complete" && typeof window.aiProviderWeb === "undefined"'), 'full Web reload')
        const restored = await load()
        assert.equal(restored.connections.length, 2)
        await invoke('openSettings')
        await invoke('verifyStoredMetadataWithoutKey', first.id)
        assert.equal(catalogs().length, getsBeforeReload)
        assert.equal(posts().length, before)
        pass('web-reload-key-loss-and-preference-persistence', { browserReload: true, keysLost: true, connections: 2, enabledManualAndDefaultRetained: true, personalTemplateRetained: true, automaticModelGets: 0, generationPosts: 0 })

        network.firstKey = 'synthetic-web-renewed-key'
        await invoke('replaceKey', first.id, network.firstKey)
        assert.equal(catalogs().length, getsBeforeReload + 1)
        assert.equal(posts().length, before)
        const renewed = await invoke('snapshot')
        assert.equal(renewed.connections.find(connection => connection.id === first.id).models.find(model => model.id === 'shared-model').available, 'ready')
        await invoke('closeSettings')
        const postReload = await invoke('beginCanvasTask')
        await invoke('confirmTask')
        await invoke('finishTask', postReload.taskId)
        assert.equal(posts().length, before + 1)
        assert.equal(posts().at(-1).body, postReload.body)
        await invoke('checkStorageNoKeys', [network.firstKey, network.secondKey])
        pass('web-rekey-and-catalog-reverification', { newKeyGets: 1, noGenerationOnSave: true, enabledModelReverified: true, subsequentGenerationPosts: 1 })

        before = posts().length
        const expired = await invoke('expireAndUnmount')
        await invoke('reauthenticateAndRemount', firstService.origin)
        const recovered = await invoke('verifyRecoveredDraft', expired)
        assert.equal(posts().length, before)
        pass('web-expired-canvas-remount-recovers-same-membership', { ...recovered, generationPosts: 0, actualAuthenticatedHttp: true })

        await invoke('expireAndUnmount')
        network.memberId = 'new-web-member-record'
        await invoke('reauthenticateAndRemount', firstService.origin)
        const changedMember = await invoke('verifyNoRecoveredTasks')
        assert.equal(posts().length, before)
        pass('web-expired-canvas-remount-clears-changed-membership', { ...changedMember, generationPosts: 0, actualMembershipRecheck: true })

        before = posts().length
        let isolated = await invoke('switchIdentity', firstService.origin, 'web-user-b')
        assert.deepEqual(isolated.connections, [])
        assert.deepEqual(isolated.templates, [])
        isolated = await invoke('switchIdentity', secondService.origin, 'web-user-a')
        assert.deepEqual(isolated.connections, [])
        assert.deepEqual(isolated.templates, [])
        const returned = await invoke('switchIdentity', firstService.origin, 'web-user-a')
        assert.equal(returned.connections.length, 2)
        assert.equal(returned.defaultKey, configured.defaultKey)
        assert.equal(returned.templates.length, 1)
        assert(returned.connections.every(connection => !connection.hasKey))
        assert.equal(posts().length, before)
        pass('web-service-account-isolation', { differentAccountEmpty: true, differentServiceEmpty: true, originalPreferencesRestored: true, logoutClearsMemoryKeys: true, generationPosts: 0 })

        const snapshot = await invoke('snapshot')
        assert.deepEqual(snapshot.renderingErrors, [])
        assert.deepEqual(client.errors, [])
        assert.deepEqual(networkFailures, [])
        assert.deepEqual(rejected, [])
        assert.equal(snapshot.writes, 0)
        const result = { passed: true, browser: 'Microsoft Edge headless', actualSettingsPanel: true, actualCanvasView: true, actualEditors: ['Text', 'Markdown/Muya'], electronBridge: false, actualHttpSse: true, identityBoundary: 'synthetic authenticated local HTTP', roomBoundary: 'synthetic in-memory Y.Doc', actualMembershipRequests: membershipRequests.length, identityRequests: identities.length, externalNetworkRequests: 0, paidRequests: 0, generationPosts: posts().length, results }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
        fs.writeFileSync(path.join(evidence, 'requests.json'), JSON.stringify(observations.map(({ method, path: requestPath, body, closed }) => ({ method, path: requestPath, bytes: Buffer.byteLength(body), model: body ? JSON.parse(body).model : undefined, closed })), null, 2))
        console.log(JSON.stringify({ passed: true, evidence, scenarios: results.length }))
    } catch (error) {
        fs.writeFileSync(path.join(evidence, 'failure.txt'), error.stack || String(error))
        if (client) {
            fs.writeFileSync(path.join(evidence, 'page.txt'), await client.text().catch(() => 'Page unavailable'))
            await client.shot(path.join(evidence, 'failure.png')).catch(() => undefined)
        }
        throw error
    } finally {
        for (const entry of held) entry.finish()
        client?.close()
        stop(browser)
        await server.close()
        for (const fixture of [firstService, secondService]) {
            fixture.upstream.closeAllConnections()
            await new Promise(resolve => fixture.upstream.close(resolve))
        }
        fs.closeSync(log)
    }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
