const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { test } = require('node:test')
const { buildSync } = require('esbuild')
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')

const directory = temporaryDirectory('ai-desktop-client')
const output = path.join(directory, 'client.cjs')
buildSync({ entryPoints: ['electron/aiClient.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: output })
const { createDesktopAiClient, registerDesktopAiHandlers } = require(output)
const context = { scope: 'service-one/user-one', sessionId: 'login-one' }
const secret = 'synthetic-private-credential'
function security(available = true, locked = false) {
    return {
        isEncryptionAvailable: () => available,
        getSelectedStorageBackend: () => 'dpapi',
        encryptString: value => Buffer.from(value.split('').reverse().join('')),
        decryptString: value => {
            if (locked) throw Error('synthetic locked')
            return value.toString().split('').reverse().join('')
        }
    }
}
function fixture(extra = {}) {
    const storagePath = path.join(temporaryDirectory('ai-desktop-vault'), 'credentials.json')
    const client = createDesktopAiClient({ storagePath: () => storagePath, safeStorage: security(), ...extra })
    return { client, storagePath }
}

test('desktop credentials survive a new client without returning plaintext and stay within their identity', async () => {
    const { client, storagePath } = fixture()
    await client.openSession(context)
    const target = { baseUrl: 'https://provider.invalid/v1', catalog: 'openai' }
    const state = await client.configureConnection({ context, connectionId: 'connection', target, apiKey: secret, persist: true })
    assert.equal(state.hasKey, true)
    assert.equal(state.persistence, 'secure')
    assert.equal(JSON.stringify(state).includes(secret), false)
    assert.equal(fs.readFileSync(storagePath, 'utf8').includes(secret), false)
    await client.closeSession(context)
    const reopened = createDesktopAiClient({ storagePath: () => storagePath, safeStorage: security() })
    await reopened.openSession({ ...context, sessionId: 'login-two' })
    const restored = await reopened.configureConnection({ context: { ...context, sessionId: 'login-two' }, connectionId: 'connection', target })
    assert.equal(restored.hasKey, true)
    assert.equal(restored.persistence, 'secure')
    assert.notEqual(restored.credentialRevision, state.credentialRevision)
    const otherContext = { scope: 'service-two/user-one', sessionId: 'login-three' }
    await reopened.openSession(otherContext)
    const other = await reopened.configureConnection({ context: otherContext, connectionId: 'connection', target })
    assert.equal(other.hasKey, false)
    await reopened.closeSession(otherContext)
})

async function upstream(handler) {
    const server = http.createServer(handler)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    return {
        baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
        close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) })
    }
}
async function configured(client, baseUrl) {
    await client.openSession(context)
    return client.configureConnection({ context, connectionId: 'connection', target: { baseUrl, catalog: 'openai' }, apiKey: secret })
}

test('the configured desktop connection lists models and streams the reviewed body once over actual HTTP', async () => {
    const observed = []
    const local = await upstream((request, response) => {
        const chunks = []
        request.on('data', chunk => chunks.push(chunk))
        request.on('end', () => {
            observed.push({ path: request.url, method: request.method, auth: request.headers.authorization, body: Buffer.concat(chunks).toString() })
            if (request.method === 'GET') {
                response.writeHead(200, { 'content-type': 'application/json' })
                response.end(JSON.stringify({ data: [{ id: 'same-model' }], echoed: secret }))
            } else {
                response.writeHead(200, { 'content-type': 'text/event-stream' })
                response.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: JSON.stringify({ body: 'OK' }) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n')
            }
        })
    })
    const { client } = fixture()
    try {
        const credential = await configured(client, local.baseUrl)
        const reference = { context, connectionId: 'connection', credentialRevision: credential.credentialRevision }
        const models = await client.listModels({ ...reference, requestId: 'models-one' })
        assert.equal(models.ok, true)
        assert.equal(models.data.data[0].id, 'same-model')
        assert.equal(JSON.stringify(models).includes(secret), false)
        const messages = [{ role: 'system', content: 'Synthetic chat' }]
        for (let turn = 0; turn < 5; turn++) {
            messages.push({ role: 'user', content: 'Question ' + turn }, { role: 'assistant', content: 'Answer ' + turn })
        }
        messages.push({ role: 'user', content: 'Continue after switching models' })
        const body = JSON.stringify({ model: 'second-model', stream: true, messages, max_tokens: 20 })
        await client.startChat({ ...reference, requestId: 'chat-one', body })
        const received = []
        for (let count = 0; count < 100; count++) {
            const result = await client.readChat({ context, requestId: 'chat-one' })
            assert.equal(result.error, undefined)
            received.push(...result.chunks.map(chunk => Buffer.from(chunk)))
            if (result.done) break
            if (count === 99) assert.fail('stream did not finish')
        }
        assert.match(Buffer.concat(received).toString(), /data: \[DONE\]/)
        assert.deepEqual(observed.map(item => [item.path, item.method]), [['/v1/models', 'GET'], ['/v1/chat/completions', 'POST']])
        assert.equal(observed[1].body, body)
        assert.equal(observed[1].auth, 'Bearer ' + secret)
        await assert.rejects(client.startChat({ ...reference, requestId: 'chat-one', body }), /request-consumed/)
        assert.equal(observed.length, 2)
    } finally { await client.closeSession(context); await local.close() }
})

test('unavailable or locked system storage never writes a plaintext credential or destroys saved ciphertext', async () => {
    const disabled = fixture({ safeStorage: security(false) })
    const state = await configured(disabled.client, 'https://provider.invalid/v1')
    assert.equal(state.persistence, 'session')
    assert.equal(fs.existsSync(disabled.storagePath), false)
    await disabled.client.closeSession(context)
    const initial = fixture()
    await configured(initial.client, 'https://provider.invalid/v1')
    const saved = fs.readFileSync(initial.storagePath)
    const locked = createDesktopAiClient({ storagePath: () => initial.storagePath, safeStorage: security(true, true) })
    await locked.openSession(context)
    const value = await locked.configureConnection({ context, connectionId: 'connection', target: { baseUrl: 'https://provider.invalid/v1', catalog: 'openai' } })
    assert.equal(value.hasKey, false)
    assert.equal(value.persistence, 'locked')
    assert.deepEqual(fs.readFileSync(initial.storagePath), saved)
    await locked.closeSession(context)
    await initial.client.closeSession(context)
})

test('redirects and unsupported targets cannot leak a key to another request', async () => {
    let requests = 0
    const local = await upstream((_request, response) => { requests++; response.writeHead(307, { location: '/secret-capture' }); response.end(secret) })
    const { client } = fixture()
    try {
        const state = await configured(client, local.baseUrl)
        const result = await client.listModels({ context, connectionId: 'connection', credentialRevision: state.credentialRevision, requestId: 'redirect' })
        assert.equal(result.ok, false)
        assert.equal(result.error.code, 'redirect-refused')
        assert.equal(requests, 1)
        assert.equal(JSON.stringify(result).includes(secret), false)
        for (const baseUrl of ['http://upstream.invalid/v1', 'https://user:password@upstream.invalid/v1', 'https://upstream.invalid/v1?api_key=secret', 'file:///private/v1', 'https://upstream.invalid/v1#fragment']) {
            await assert.rejects(client.configureConnection({ context, connectionId: 'new', target: { baseUrl, catalog: 'openai' }, apiKey: secret }), /invalid-request/)
        }
        await assert.rejects(client.configureConnection({ context, connectionId: 'connection', target: { baseUrl: local.baseUrl + '/other', catalog: 'openai' } }), /connection-changed/)
        assert.equal(requests, 1)
    } finally { await client.closeSession(context); await local.close() }
})

test('a changed key invalidates old discoveries and previews while an issued stream retains its original credential', async () => {
    let releaseModels, seenModels
    const waitModels = new Promise(resolve => { seenModels = resolve })
    let releaseStream, seenStream
    const waitStream = new Promise(resolve => { seenStream = resolve })
    const observedKeys = []
    const local = await upstream((request, response) => {
        observedKeys.push(request.headers.authorization)
        if (request.method === 'GET') {
            releaseModels = () => { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ data: [{ id: 'old-result' }] })) }
            seenModels()
        } else {
            response.writeHead(200, { 'content-type': 'text/event-stream' })
            response.write('data: first\n\n')
            releaseStream = () => response.end('data: last\n\n')
            seenStream()
        }
    })
    const { client } = fixture()
    try {
        const original = await configured(client, local.baseUrl)
        const reference = { context, connectionId: 'connection', credentialRevision: original.credentialRevision }
        const listing = client.listModels({ ...reference, requestId: 'old-list' })
        await waitModels
        const body = JSON.stringify({ model: 'model', stream: true, messages: [{ role: 'user', content: 'synthetic' }] })
        await client.startChat({ ...reference, requestId: 'issued', body })
        await waitStream
        const updated = await client.configureConnection({ context, connectionId: 'connection', target: { baseUrl: local.baseUrl, catalog: 'openai' }, apiKey: 'new-synthetic-private-key' })
        assert.notEqual(updated.credentialRevision, original.credentialRevision)
        releaseModels()
        const stale = await listing
        assert.equal(stale.ok, false)
        assert.equal(stale.data, undefined)
        await assert.rejects(client.startChat({ ...reference, requestId: 'old-preview', body }), /connection-changed/)
        releaseStream()
        let received = ''
        for (let count = 0; count < 20; count++) {
            const part = await client.readChat({ context, requestId: 'issued' })
            assert.equal(part.error, undefined)
            received += part.chunks.map(chunk => Buffer.from(chunk).toString()).join('')
            if (part.done) break
        }
        assert.equal(received, 'data: first\n\ndata: last\n\n')
        assert.deepEqual(observedKeys, ['Bearer ' + secret, 'Bearer ' + secret])
    } finally { await client.closeSession(context); await local.close() }
})

test('stopping a stream discards late content and a new login cannot reuse the old request', async () => {
    let sent
    const started = new Promise(resolve => { sent = resolve })
    let late
    const local = await upstream((_request, response) => {
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.write('data: initial\n\n')
        late = () => response.end('data: forbidden-late\n\n')
        sent()
    })
    const { client } = fixture()
    try {
        const original = await configured(client, local.baseUrl)
        await client.startChat({ context, connectionId: 'connection', credentialRevision: original.credentialRevision, requestId: 'stop-one', body: JSON.stringify({ model: 'model', stream: true, messages: [{ role: 'user', content: 'synthetic' }] }) })
        await started
        const first = await client.readChat({ context, requestId: 'stop-one' })
        assert.equal(Buffer.concat(first.chunks).toString(), 'data: initial\n\n')
        await client.stopRequest({ context, requestId: 'stop-one' })
        late()
        const stopped = await client.readChat({ context, requestId: 'stop-one' })
        assert.equal(stopped.done, true)
        assert.equal(stopped.chunks.length, 0)
        assert.equal(stopped.error.code, 'stopped')
        await client.openSession({ ...context, sessionId: 'new-login' })
        await assert.rejects(client.readChat({ context, requestId: 'stop-one' }), /session-ended/)
    } finally { await client.closeSession({ ...context, sessionId: 'new-login' }); await local.close() }
})

test('each IPC operation rejects an external frame before reading or changing any identity', async () => {
    const { client } = fixture(), handlers = new Map()
    const mainContents = {}, mainFrame = {}
    registerDesktopAiHandlers({
        client,
        ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
        assertMainFrame: event => {
            if (event.sender !== mainContents || event.senderFrame !== mainFrame) throw Error('frame-required')
        }
    })
    assert.equal(handlers.size, 8)
    for (const handler of handlers.values()) {
        await assert.rejects(handler({ sender: mainContents, senderFrame: {} }, { context }), /frame-required/)
        await assert.rejects(handler({ sender: {}, senderFrame: mainFrame }, { context }), /frame-required/)
    }
    await handlers.get('ai-open-session')({ sender: mainContents, senderFrame: mainFrame }, context)
    const result = await handlers.get('ai-configure-connection')({ sender: mainContents, senderFrame: mainFrame }, { context, connectionId: 'connection', target: { baseUrl: 'https://provider.invalid/v1', catalog: 'openai' }, apiKey: secret })
    assert.equal(result.hasKey, true)
    await handlers.get('ai-close-session')({ sender: mainContents, senderFrame: mainFrame }, context)
})

test('late work from an earlier login cannot release or replace a new login request with the same id', async () => {
    let releaseOld
    let calls = 0
    const { client } = fixture({ fetcher: async () => {
        if (++calls === 1) return new Promise(resolve => { releaseOld = () => resolve(new Response(JSON.stringify({ data: [] }), { headers: { 'content-type': 'application/json' } })) })
        return new Response('data: new-login\n\n', { headers: { 'content-type': 'text/event-stream' } })
    } })
    const first = await configured(client, 'https://provider.invalid/v1')
    const oldListing = client.listModels({ context, connectionId: 'connection', credentialRevision: first.credentialRevision, requestId: 'same-request-id' })
    const nextContext = { ...context, sessionId: 'new-login' }
    await client.openSession(nextContext)
    const next = await client.configureConnection({ context: nextContext, connectionId: 'connection', target: { baseUrl: 'https://provider.invalid/v1', catalog: 'openai' } })
    await client.startChat({ context: nextContext, connectionId: 'connection', credentialRevision: next.credentialRevision, requestId: 'same-request-id', body: JSON.stringify({ model: 'model', stream: true, messages: [{ role: 'user', content: 'synthetic' }] }) })
    releaseOld()
    assert.equal((await oldListing).ok, false)
    const result = await client.readChat({ context: nextContext, requestId: 'same-request-id' })
    assert.equal(Buffer.concat(result.chunks).toString(), 'data: new-login\n\n')
    await client.closeSession(nextContext)
})

test('aborted requests that are no longer read release transport resources for later explicit requests', async () => {
    const { client } = fixture({ fetcher: async (_url, input) => new Promise((_, reject) => input.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true })) })
    const state = await configured(client, 'https://provider.invalid/v1')
    for (let count = 0; count < 40; count++) {
        const requestId = 'cancel-' + count
        await client.startChat({ context, connectionId: 'connection', credentialRevision: state.credentialRevision, requestId, body: JSON.stringify({ model: 'model', stream: true, messages: [{ role: 'user', content: 'synthetic' }] }) })
        await client.stopRequest({ context, requestId })
    }
    await client.closeSession(context)
})

test('bailian pagination derives only the documented catalog route and a failed response is sanitized without retry', async () => {
    const observed = []
    const local = await upstream((request, response) => {
        observed.push(request.url)
        if (observed.length === 1) {
            response.writeHead(200, { 'content-type': 'application/json' })
            response.end(JSON.stringify({ output: { models: [{ id: 'synthetic-model' }], total: 2 } }))
        } else {
            response.writeHead(503, { 'content-type': 'application/json' })
            response.end(JSON.stringify({ message: secret + ' private request body' }))
        }
    })
    const { client } = fixture()
    try {
        await client.openSession(context)
        const state = await client.configureConnection({ context, connectionId: 'bailian', target: { baseUrl: local.baseUrl.replace('/v1', '/compatible-mode/v1'), catalog: 'bailian' }, apiKey: secret })
        const reference = { context, connectionId: 'bailian', credentialRevision: state.credentialRevision }
        const first = await client.listModels({ ...reference, requestId: 'page-one', page: 1 })
        assert.equal(first.ok, true)
        assert.equal(first.data.output.total, 2)
        const second = await client.listModels({ ...reference, requestId: 'page-two', page: 2 })
        assert.deepEqual(second, { ok: false, status: 503, error: { code: 'upstream-error', status: 503 } })
        assert.deepEqual(observed, ['/api/v1/models?page_no=1', '/api/v1/models?page_no=2'])
    } finally { await client.closeSession(context); await local.close() }
})

test('a system encryption failure allows session use while retaining the original encrypted credential', async () => {
    const initial = fixture()
    await configured(initial.client, 'https://provider.invalid/v1')
    await initial.client.closeSession(context)
    const previous = fs.readFileSync(initial.storagePath)
    const failing = security()
    failing.encryptString = () => { throw Error(secret) }
    const client = createDesktopAiClient({ storagePath: () => initial.storagePath, safeStorage: failing })
    const state = await configured(client, 'https://provider.invalid/v1')
    assert.equal(state.hasKey, true)
    assert.equal(state.persistence, 'session')
    assert.deepEqual(fs.readFileSync(initial.storagePath), previous)
    await client.closeSession(context)
})
