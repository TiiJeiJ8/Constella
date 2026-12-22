import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import http from 'node:http'
const require = createRequire(import.meta.url)
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const output = path.join(temporaryDirectory('ai-providers'), 'providers.mjs')
await build({
    stdin: {
        contents:
            "export * from './src/features/ai/providers.ts'; export * from './src/features/ai/providerNetwork.ts'",
        resolveDir: process.cwd()
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: output
})
const { createAiProviderStore, aiModelKey, createWebAiBridge } = await import(
    pathToFileURL(output).href
)

function preferences() {
    const values = new Map()
    return {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        serialized: () => [...values.values()].join('')
    }
}
async function upstream(handler) {
    const requests = []
    const server = http.createServer(async (request, response) => {
        let body = ''
        for await (const chunk of request) body += chunk
        requests.push({
            method: request.method,
            url: request.url,
            authorization: request.headers.authorization,
            body
        })
        await handler(request, response, body)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    return {
        url: 'http://127.0.0.1:' + server.address().port,
        requests,
        close: () => new Promise((resolve) => server.close(resolve))
    }
}
function sse(response, body = '{"body":"OK"}') {
    response.setHeader('content-type', 'text/event-stream')
    response.end(
        'data: ' +
            JSON.stringify({
                id: 'synthetic-request',
                choices: [{ index: 0, delta: { content: body }, finish_reason: 'stop' }]
            }) +
            '\n\ndata: [DONE]\n\n'
    )
}

test('saving a connection discovers its versioned model list without generating and never persists the Web key', async () => {
    const server = await upstream((_request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ object: 'list', data: [{ id: 'same-model' }] }))
    })
    const storage = preferences()
    const store = createAiProviderStore({
        context: { scope: '["service","user"]', sessionId: 'login-one' },
        storage
    })
    try {
        await store.ready()
        const id = await store.saveConnection({
            name: 'Gateway',
            baseUrl: server.url + '/custom/v3/',
            apiKey: 'synthetic-secret'
        })
        assert.equal(server.requests.length, 1)
        assert.equal(server.requests[0].method, 'GET')
        assert.equal(server.requests[0].url, '/custom/v3/models')
        assert.equal(server.requests[0].authorization, 'Bearer synthetic-secret')
        assert.equal(store.connections.value[0].id, id)
        assert.equal(store.connections.value[0].models[0].id, 'same-model')
        assert.equal(store.connections.value[0].models[0].enabled, false)
        assert.equal(store.defaultModelKey.value, null)
        assert.equal(storage.serialized().includes('synthetic-secret'), false)
        assert.equal(JSON.stringify(store.connections.value).includes('synthetic-secret'), false)
    } finally {
        store.dispose()
        await server.close()
    }
})

test('new output reserves use 4096 by default, respect provider ceilings, and preserve explicit user settings', async () => {
    const server = await upstream((_request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end(
            JSON.stringify({
                data: [
                    {
                        id: 'deepseek/deepseek-flash',
                        magpie_label: 'DeepSeek V4.1 Flash · DeepSeek',
                        context_window: 1048576,
                        max_output_tokens: 393216
                    },
                    { id: 'small-output', max_output_tokens: 1024 },
                    { id: 'unknown-output' }
                ]
            })
        )
    })
    const store = createAiProviderStore({
        context: { scope: '["service","user"]', sessionId: 'output-budget' },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Budget',
            baseUrl: server.url + '/v1',
            apiKey: 'synthetic-key'
        })
        const models = store.connections.value[0].models
        const flash = models.find((model) => model.id === 'deepseek/deepseek-flash')
        assert.equal(flash.maxOutputTokens, 4096)
        assert.equal(flash.name, 'DeepSeek V4.1 Flash · DeepSeek')
        assert.equal(flash.contextLimit, 1048576)
        assert.equal(models.find((model) => model.id === 'small-output').maxOutputTokens, 1024)
        assert.equal(models.find((model) => model.id === 'unknown-output').maxOutputTokens, 4096)
        assert.equal(flash.maxOutputTokensSource, 'default')
        store.updateModel(id, flash.id, { maxOutputTokens: 2048 })
        await store.refreshModels(id)
        const customized = store.connections.value[0].models.find(
            (model) => model.id === flash.id
        )
        assert.equal(customized.maxOutputTokens, 2048)
        assert.equal(customized.maxOutputTokensSource, 'user')
    } finally {
        store.dispose()
        await server.close()
    }
})

test('reasoning mappings are model-scoped, sanitized, persisted and restored without provider guessing', async () => {
    const storage = preferences()
    const context = { scope: '["reasoning-mapping","user"]', sessionId: 'reasoning-one' }
    const first = createAiProviderStore({ context, storage })
    let id
    try {
        id = await first.saveConnection({
            name: 'Unverified gateway',
            baseUrl: 'https://gateway.invalid/v1',
            apiKey: 'synthetic'
        })
        first.addManualModel(id, 'reasoning-model')
        first.setEnabled(id, 'reasoning-model', true)
        assert.deepEqual(first.resolveModel(aiModelKey(id, 'reasoning-model')).reasoningEffortOptions, {
            low: 'low', medium: 'medium', high: 'high', max: 'max'
        })
        first.updateModel(id, 'reasoning-model', {
            reasoningEffortOptions: {
                low: 'low',
                medium: 'medium',
                high: 'high',
                max: 'reasoning_max'
            },
            temperatureSupported: false
        })
        assert.deepEqual(first.resolveModel(aiModelKey(id, 'reasoning-model')).reasoningEffortOptions, {
            low: 'low', medium: 'medium', high: 'high', max: 'reasoning_max'
        })
        assert.equal(first.resolveModel(aiModelKey(id, 'reasoning-model')).temperatureSupported, false)
        assert.throws(() => first.updateModel(id, 'reasoning-model', {
            reasoningEffortOptions: { max: 'contains spaces' }
        }), /invalid-request/)
    } finally {
        first.dispose()
    }
    const restored = createAiProviderStore({ context: { ...context, sessionId: 'reasoning-two' }, storage })
    try {
        await restored.ready()
        const options = restored.connections.value[0].models.find((model) => model.id === 'reasoning-model').reasoningEffortOptions
        assert.deepEqual(options, { low: 'low', medium: 'medium', high: 'high', max: 'reasoning_max' })
        assert.equal(options.max, 'reasoning_max')
        assert.equal(
            restored.connections.value[0].models.find((model) => model.id === 'reasoning-model')
                .temperatureSupported,
            false
        )
    } finally {
        restored.dispose()
    }
})

test('legacy default output reserve migrates from 1024 while other saved reserves stay unchanged', async () => {
    const storage = preferences()
    const context = {
        scope: '["legacy-service","legacy-user"]',
        sessionId: 'legacy-output'
    }
    storage.setItem(
        'constella.ai.preferences.v1:' + context.scope,
        JSON.stringify({
            connections: [
                {
                    id: 'legacy-connection',
                    name: 'Legacy',
                    baseUrl: 'https://provider.example/v1',
                    catalog: 'openai',
                    models: [
                        {
                            id: 'legacy-default',
                            name: 'legacy-default',
                            enabled: true,
                            everListed: true,
                            maxOutputTokens: 1024,
                            temperature: 0.7
                        },
                        {
                            id: 'legacy-custom',
                            name: 'legacy-custom',
                            enabled: true,
                            everListed: true,
                            maxOutputTokens: 512,
                            temperature: 0.7
                        },
                        {
                            id: 'intentional-1024',
                            name: 'intentional-1024',
                            enabled: true,
                            everListed: true,
                            maxOutputTokens: 1024,
                            maxOutputTokensSource: 'user',
                            temperature: 0.7
                        }
                    ]
                }
            ]
        })
    )
    const store = createAiProviderStore({ context, storage })
    try {
        await store.ready()
        const models = store.connections.value[0].models
        assert.equal(models.find((model) => model.id === 'legacy-default').maxOutputTokens, 4096)
        assert.equal(
            models.find((model) => model.id === 'legacy-default').maxOutputTokensSource,
            'default'
        )
        assert.equal(models.find((model) => model.id === 'legacy-custom').maxOutputTokens, 512)
        assert.equal(
            models.find((model) => model.id === 'legacy-custom').maxOutputTokensSource,
            'user'
        )
        assert.equal(models.find((model) => model.id === 'intentional-1024').maxOutputTokens, 1024)
        assert.equal(
            models.find((model) => model.id === 'intentional-1024').maxOutputTokensSource,
            'user'
        )
    } finally {
        store.dispose()
    }
})

test('model identity, manual choices and defaults survive full refreshes and never cross provider connections', async () => {
    let models = ['shared', 'retired']
    const server = await upstream((_request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ data: models.map((id) => ({ id })) }))
    })
    const store = createAiProviderStore({
        context: { scope: '["service","user"]', sessionId: 'login-two' },
        storage: preferences()
    })
    try {
        const first = await store.saveConnection({
            name: 'First',
            baseUrl: server.url + '/v1',
            apiKey: 'first-key'
        })
        const second = await store.saveConnection({
            name: 'Second',
            baseUrl: server.url + '/v2',
            apiKey: 'second-key'
        })
        store.setEnabled(first, 'shared', true)
        store.setDefaultModel(first, 'shared')
        store.addManualModel(first, 'manual-only')
        store.setEnabled(first, 'manual-only', true)
        store.addManualModel(first, 'retired')
        store.setEnabled(first, 'retired', true)
        models = ['shared', 'new']
        await store.refreshModels(first)
        assert.equal(store.defaultModelKey.value, aiModelKey(first, 'shared'))
        assert.equal(store.resolveModel(aiModelKey(first, 'shared')).model, 'shared')
        assert.equal(
            store.connections.value
                .find((item) => item.id === second)
                .models.find((item) => item.id === 'shared').enabled,
            false
        )
        const refreshed = store.connections.value.find((item) => item.id === first)
        assert.equal(refreshed.models.find((item) => item.id === 'manual-only').enabled, true)
        assert.equal(refreshed.models.find((item) => item.id === 'manual-only').available, 'ready')
        assert.equal(refreshed.models.find((item) => item.id === 'new').enabled, false)
        assert.equal(refreshed.models.find((item) => item.id === 'retired').manual, true)
        assert.equal(refreshed.models.find((item) => item.id === 'retired').available, 'missing')
        assert.equal(store.resolveModel(aiModelKey(first, 'retired')), null)
        store.setEnabled(first, 'shared', false)
        assert.equal(store.defaultModelKey.value, aiModelKey(first, 'shared'))
        assert.equal(store.resolveModel(store.defaultModelKey.value), null)
    } finally {
        store.dispose()
        await server.close()
    }
})

test('the selected provider survives reopening and older preferences restore the default provider', async () => {
    const server = await upstream((_request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ data: [{ id: 'shared' }] }))
    })
    const storage = preferences()
    const context = {
        scope: '["service","user"]',
        sessionId: 'provider-selection'
    }
    const storageKey = 'constella.ai.preferences.v1:' + context.scope
    let store = createAiProviderStore({ context, storage })
    try {
        const first = await store.saveConnection({
            name: 'First',
            baseUrl: server.url + '/v1',
            apiKey: 'first-key'
        })
        const second = await store.saveConnection({
            name: 'Second',
            baseUrl: server.url + '/v2',
            apiKey: 'second-key'
        })
        store.setEnabled(second, 'shared', true)
        store.setDefaultModel(second, 'shared')
        store.selectConnection(first)
        store.dispose()
        store = createAiProviderStore({ context, storage })
        await store.ready()
        assert.equal(store.selectedConnectionId.value, first)
        assert.equal(store.defaultModelKey.value, aiModelKey(second, 'shared'))
        assert.equal(
            store.connections.value.find((item) => item.id === second).models[0].enabled,
            true
        )
        const saved = JSON.parse(storage.getItem(storageKey))
        delete saved.selectedConnectionId
        storage.setItem(storageKey, JSON.stringify(saved))
        store.dispose()
        store = createAiProviderStore({ context, storage })
        await store.ready()
        assert.equal(store.selectedConnectionId.value, second)
        await store.removeConnection(second)
        assert.equal(store.selectedConnectionId.value, '')
        store.selectConnection('')
        store.dispose()
        store = createAiProviderStore({ context, storage })
        await store.ready()
        assert.equal(store.selectedConnectionId.value, '')
        assert.deepEqual(
            store.connections.value.map((item) => item.id),
            [first]
        )
    } finally {
        store.dispose()
        await server.close()
    }
})

test('only a complete paginated directory can mark old models missing, while credential rotation invalidates old evidence', async () => {
    let phase = 'initial'
    const server = await upstream((request, response) => {
        response.setHeader('content-type', 'application/json')
        if (phase === 'unauthorized') {
            response.statusCode = 401
            response.end('{"error":"synthetic"}')
            return
        }
        if (phase === 'initial') {
            response.end(JSON.stringify({ data: [{ id: 'old' }, { id: 'kept' }] }))
            return
        }
        if (!request.url.includes('after=')) {
            response.end(
                JSON.stringify({
                    data: [{ id: 'kept' }],
                    has_more: true,
                    last_id: 'kept'
                })
            )
            return
        }
        if (phase === 'partial') {
            response.statusCode = 503
            response.end('{}')
            return
        }
        response.end(JSON.stringify({ data: [{ id: 'new' }], has_more: false }))
    })
    const store = createAiProviderStore({
        context: { scope: '["service","user"]', sessionId: 'login-three' },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Paged',
            baseUrl: server.url + '/v1',
            apiKey: 'first-key'
        })
        store.setEnabled(id, 'old', true)
        const before = store.resolveModel(aiModelKey(id, 'old'))
        phase = 'partial'
        await store.refreshModels(id)
        assert.equal(store.connections.value[0].catalogState, 'unrefreshed')
        assert.equal(
            store.connections.value[0].models.find((item) => item.id === 'old').available,
            'ready'
        )
        assert.ok(store.resolveModel(aiModelKey(id, 'old')))
        await store.saveConnection({
            id,
            name: 'Paged',
            baseUrl: server.url + '/v1',
            apiKey: 'replacement-key'
        })
        assert.equal(
            store.connections.value[0].models.find((item) => item.id === 'old').enabled,
            true
        )
        assert.equal(
            store.connections.value[0].models.find((item) => item.id === 'old').available,
            'unverified'
        )
        assert.equal(store.isCurrent(before), false)
        assert.ok(
            store.resolveModel(aiModelKey(id, 'old')),
            'Known IDs remain selectable while the new key catalog is unverified'
        )
        phase = 'complete'
        await store.refreshModels(id)
        assert.equal(store.connections.value[0].catalogState, 'complete')
        assert.equal(
            store.connections.value[0].models.find((item) => item.id === 'old').available,
            'missing'
        )
        assert.equal(
            store.connections.value[0].models.find((item) => item.id === 'new').enabled,
            false
        )
        phase = 'unauthorized'
        store.setEnabled(id, 'kept', true)
        await store.refreshModels(id)
        assert.equal(store.connections.value[0].catalogState, 'unauthorized')
        assert.equal(store.resolveModel(aiModelKey(id, 'kept')), null)
    } finally {
        store.dispose()
        await server.close()
    }
})

test('personal preferences restore by service and account while Web credentials and catalog evidence do not survive a new login', async () => {
    const server = await upstream((_request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ data: [{ id: 'kept', context_window: 8192 }] }))
    })
    const storage = preferences()
    const store = createAiProviderStore({
        context: { scope: '["service-a","user-a"]', sessionId: 'login-a' },
        storage
    })
    let restored, otherService, otherAccount
    try {
        const id = await store.saveConnection({
            name: 'Personal',
            baseUrl: server.url + '/v1',
            apiKey: 'private-session-key'
        })
        store.setEnabled(id, 'kept', true)
        store.setDefaultModel(id, 'kept')
        store.updateModel(id, 'kept', { contextLimit: 4096, maxOutputTokens: 512 })
        store.addManualModel(id, 'private-model')
        store.setEnabled(id, 'private-model', true)
        store.dispose()
        const before = server.requests.length
        restored = createAiProviderStore({
            context: { scope: '["service-a","user-a"]', sessionId: 'login-b' },
            storage
        })
        await restored.ready()
        assert.equal(server.requests.length, before)
        assert.equal(restored.connections.value[0].hasKey, false)
        assert.equal(restored.defaultModelKey.value, aiModelKey(id, 'kept'))
        assert.equal(restored.resolveModel(aiModelKey(id, 'kept')), null)
        assert.equal(
            restored.connections.value[0].models.find((item) => item.id === 'kept').available,
            'unverified'
        )
        await restored.saveConnection({
            id,
            name: 'Personal',
            baseUrl: server.url + '/v1',
            apiKey: 'new-page-key'
        })
        const current = restored.resolveModel(aiModelKey(id, 'kept'))
        assert.equal(current.contextLimit, 4096)
        assert.equal(current.maxOutputTokens, 512)
        assert.equal(storage.serialized().includes('private-session-key'), false)
        assert.equal(storage.serialized().includes('new-page-key'), false)
        otherService = createAiProviderStore({
            context: { scope: '["service-b","user-a"]', sessionId: 'login-c' },
            storage
        })
        otherAccount = createAiProviderStore({
            context: { scope: '["service-a","user-b"]', sessionId: 'login-d' },
            storage
        })
        await Promise.all([otherService.ready(), otherAccount.ready()])
        assert.deepEqual(otherService.connections.value, [])
        assert.deepEqual(otherAccount.connections.value, [])
    } finally {
        store.dispose()
        restored?.dispose()
        otherService?.dispose()
        otherAccount?.dispose()
        await server.close()
    }
})

test('a prepared model test sends exactly the reviewed body once and distinguishes OK from bare or unexpected output', async () => {
    let answer = '{"body":"OK"}'
    const server = await upstream((request, response) => {
        if (request.method === 'GET') {
            response.setHeader('content-type', 'application/json')
            response.end('{"data":[{"id":"test-model"}]}')
            return
        }
        sse(response, answer)
    })
    const store = createAiProviderStore({
        context: { scope: '["test","user"]', sessionId: 'test-login' },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Test',
            baseUrl: server.url + '/prefix/v1',
            apiKey: 'test-key'
        })
        const before = server.requests.length
        const prepared = store.prepareTest(id, 'test-model')
        assert.equal(server.requests.length, before)
        const results = await Promise.all([
            store.confirmTest(prepared.id),
            store.confirmTest(prepared.id)
        ])
        assert.equal(results.filter((result) => result.state === 'passed').length, 1)
        const chats = server.requests.filter((request) => request.method === 'POST')
        assert.equal(chats.length, 1)
        assert.equal(chats[0].url, '/prefix/v1/chat/completions')
        assert.equal(chats[0].body, prepared.request.body)
        assert.equal(chats[0].authorization, 'Bearer test-key')
        assert.equal(store.defaultModelKey.value, null)
        assert.equal(store.connections.value[0].models[0].enabled, false)
        answer = 'OK'
        assert.equal(
            (await store.confirmTest(store.prepareTest(id, 'test-model').id)).reason,
            'format-error'
        )
        answer = '{"body":"Hello"}'
        assert.equal(
            (await store.confirmTest(store.prepareTest(id, 'test-model').id)).reason,
            'unexpected-body'
        )
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 3)
    } finally {
        store.dispose()
        await server.close()
    }
})

test('stopping preflight prevents generation and stopping a live model test aborts receipt without retry', async () => {
    let acknowledgeStart
    const started = new Promise((resolve) => {
        acknowledgeStart = resolve
    })
    const server = await upstream((request, response) => {
        if (request.method === 'GET') {
            response.setHeader('content-type', 'application/json')
            response.end('{"data":[{"id":"slow-model"}]}')
            return
        }
        response.setHeader('content-type', 'text/event-stream')
        response.write(
            'data: ' +
                JSON.stringify({
                    choices: [{ index: 0, delta: { content: '{"body":"O' }, finish_reason: null }]
                }) +
                '\n\n'
        )
        acknowledgeStart()
        request.on('close', () => response.end())
    })
    const store = createAiProviderStore({
        context: { scope: '["stop","user"]', sessionId: 'stop-login' },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Slow',
            baseUrl: server.url,
            apiKey: 'stop-key'
        })
        const cancelled = store.prepareTest(id, 'slow-model')
        store.stopTest(cancelled.id)
        assert.equal((await store.confirmTest(cancelled.id)).state, 'failed')
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 0)
        const pending = store.prepareTest(id, 'slow-model')
        const running = store.confirmTest(pending.id)
        await started
        store.stopTest(pending.id)
        const result = await running
        assert.equal(result.state, 'stopped')
        assert.equal(store.connections.value[0].models[0].test.state, 'stopped')
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 1)
        assert.equal((await store.confirmTest(pending.id)).state, 'failed')
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 1)
    } finally {
        store.dispose()
        server.close()
    }
})

test('generation keeps its original credentials after rotation while old unsubmitted requests become invalid', async () => {
    let finishReply
    const finish = new Promise((resolve) => {
        finishReply = resolve
    })
    const server = await upstream(async (request, response) => {
        if (request.method === 'GET') {
            response.setHeader('content-type', 'application/json')
            response.end('{"data":[{"id":"generation-model"}]}')
            return
        }
        response.setHeader('content-type', 'text/event-stream')
        response.write(
            'data: ' +
                JSON.stringify({
                    choices: [
                        {
                            index: 0,
                            delta: { content: '{"body":"first' },
                            finish_reason: null
                        }
                    ]
                }) +
                '\n\n'
        )
        await finish
        response.end(
            'data: ' +
                JSON.stringify({
                    choices: [
                        {
                            index: 0,
                            delta: { content: ' second"}' },
                            finish_reason: 'stop'
                        }
                    ]
                }) +
                '\n\ndata: [DONE]\n\n'
        )
    })
    const store = createAiProviderStore({
        context: { scope: '["generate","user"]', sessionId: 'generation-login' },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Generation',
            baseUrl: server.url,
            apiKey: 'original-key'
        })
        store.setEnabled(id, 'generation-model', true)
        const prepared = store.prepareTest(id, 'generation-model').request
        const iterator = store.transport
            .stream(prepared, new AbortController().signal)
            [Symbol.asyncIterator]()
        const first = await iterator.next()
        assert.match(new TextDecoder().decode(first.value), /first/)
        await store.saveConnection({
            id,
            name: 'Generation',
            baseUrl: server.url,
            apiKey: 'replaced-key'
        })
        assert.equal(store.isCurrent(prepared.target), false)
        finishReply()
        let remainder = ''
        for (;;) {
            const next = await iterator.next()
            if (next.done) break
            remainder += new TextDecoder().decode(next.value)
        }
        assert.match(remainder, /second/)
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 1)
        assert.equal(
            server.requests.find((request) => request.method === 'POST').authorization,
            'Bearer original-key'
        )
        await assert.rejects(async () => {
            for await (const _chunk of store.transport.stream(
                prepared,
                new AbortController().signal
            )) {
            }
        }, /request-consumed/)
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 1)
    } finally {
        finishReply()
        store.dispose()
        await server.close()
    }
})

test('model test errors expose safe terminal reasons and authentication failure prevents later generation', async () => {
    const server = await upstream((request, response) => {
        response.setHeader('content-type', 'application/json')
        if (request.method === 'GET') {
            response.end('{"data":[{"id":"protected-model"}]}')
            return
        }
        response.statusCode = 401
        response.end('{"error":{"message":"do not expose synthetic-key or body text"}}')
    })
    const store = createAiProviderStore({
        context: { scope: '["errors","user"]', sessionId: 'error-login' },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Errors',
            baseUrl: server.url,
            apiKey: 'synthetic-key'
        })
        store.setEnabled(id, 'protected-model', true)
        const result = await store.confirmTest(store.prepareTest(id, 'protected-model').id)
        assert.equal(result.state, 'failed')
        assert.equal(result.reason, 'unauthorized')
        assert.equal(store.connections.value[0].models[0].test.state, 'failed')
        assert.equal(store.connections.value[0].catalogState, 'unauthorized')
        assert.equal(store.resolveModel(aiModelKey(id, 'protected-model')), null)
        assert.equal(JSON.stringify(store.connections.value).includes('synthetic-key'), false)
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 1)
    } finally {
        store.dispose()
        await server.close()
    }
})

test('Bailian reads all declared pages using model IDs and conservative declared limits before publishing the directory', async () => {
    const server = await upstream((request, response) => {
        const second = request.url.includes('page_no=2')
        response.setHeader('content-type', 'application/json')
        response.end(
            JSON.stringify({
                success: true,
                code: null,
                output: {
                    total: 2,
                    page_no: second ? 2 : 1,
                    page_size: 1,
                    models: [
                        second
                            ? {
                                  model: 'model-two',
                                  name: 'Second',
                                  features: ['structured-outputs'],
                                  model_info: { context_window: 4096, max_output_tokens: 256 }
                              }
                            : {
                                  model: 'model-one',
                                  name: 'First',
                                  model_info: { context_window: 8192 }
                              }
                    ]
                }
            })
        )
    })
    const store = createAiProviderStore({
        context: { scope: '["bailian","user"]', sessionId: 'bailian-login' },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Bailian contract',
            baseUrl: server.url + '/compatible-mode/v1',
            catalog: 'bailian',
            apiKey: 'synthetic-bailian-key'
        })
        assert.deepEqual(
            server.requests.map((request) => request.url),
            ['/api/v1/models?page_no=1', '/api/v1/models?page_no=2']
        )
        assert.equal(store.connections.value[0].catalogState, 'complete')
        assert.deepEqual(
            store.connections.value[0].models.map((model) => model.id),
            ['model-one', 'model-two']
        )
        store.setEnabled(id, 'model-two', true)
        const model = store.resolveModel(aiModelKey(id, 'model-two'))
        assert.equal(model.contextLimit, 4096)
        assert.equal(model.maxOutputTokens, 256)
        assert.equal(model.structuredOutput, 'prompt')
        assert.equal(store.connections.value[0].models[1].capabilityBasis, 'unknown')
        assert.throws(
            () => store.updateModel(id, 'model-two', { contextLimit: 8192 }),
            /invalid-request/
        )
        assert.throws(
            () => store.updateModel(id, 'model-two', { maxOutputTokens: 512 }),
            /invalid-request/
        )
    } finally {
        store.dispose()
        await server.close()
    }
})

test('changing a target creates an independent connection without inheriting keys, selections or defaults', async () => {
    const server = await upstream((_request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end('{"data":[{"id":"shared"}]}')
    })
    const store = createAiProviderStore({
        context: { scope: '["target","user"]', sessionId: 'target-login' },
        storage: preferences()
    })
    try {
        const original = await store.saveConnection({
            name: 'Original',
            baseUrl: server.url + '/v1',
            apiKey: 'target-key'
        })
        store.setEnabled(original, 'shared', true)
        store.setDefaultModel(original, 'shared')
        const calls = server.requests.length
        const next = await store.saveConnection({
            id: original,
            name: 'New target',
            baseUrl: server.url + '/v2'
        })
        assert.notEqual(next, original)
        assert.equal(
            store.connections.value.find((connection) => connection.id === original).hasKey,
            true
        )
        assert.equal(
            store.connections.value.find((connection) => connection.id === next).hasKey,
            false
        )
        assert.deepEqual(
            store.connections.value.find((connection) => connection.id === next).models,
            []
        )
        assert.equal(server.requests.length, calls)
        assert.equal(store.defaultModelKey.value, aiModelKey(original, 'shared'))
        assert.ok(store.resolveModel(aiModelKey(original, 'shared')))
        assert.equal(store.resolveModel(aiModelKey(next, 'shared')), null)
    } finally {
        store.dispose()
        await server.close()
    }
})

test('Web refuses redirects without forwarding the key and a non-streaming reply never passes a model test', async () => {
    let redirect = true
    const target = await upstream((_request, response) => response.end('{}'))
    const server = await upstream((request, response) => {
        if (request.method === 'GET') {
            if (redirect) {
                response.writeHead(302, { location: target.url + '/models' })
                response.end()
                return
            }
            response.setHeader('content-type', 'application/json')
            response.end('{"data":[{"id":"non-stream"}]}')
            return
        }
        response.setHeader('content-type', 'application/json')
        response.end('{"choices":[{"message":{"content":"{\\"body\\":\\"OK\\"}"}}]}')
    })
    const store = createAiProviderStore({
        context: { scope: '["redirect","user"]', sessionId: 'redirect-login' },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Redirect',
            baseUrl: server.url,
            apiKey: 'redirect-key'
        })
        assert.equal(store.connections.value[0].lastError, 'redirect-refused')
        assert.equal(target.requests.length, 0)
        redirect = false
        await store.refreshModels(id)
        const result = await store.confirmTest(store.prepareTest(id, 'non-stream').id)
        assert.equal(result.state, 'failed')
        assert.equal(result.reason, 'stream-required')
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 1)
    } finally {
        store.dispose()
        await server.close()
        await target.close()
    }
})

test('late directory responses from an old key or disposed login cannot replace current models', async () => {
    let phase = 'initial',
        releaseOld,
        acknowledgeOld
    const arrived = new Promise((resolve) => {
        acknowledgeOld = resolve
    })
    const server = await upstream(async (request, response) => {
        response.setHeader('content-type', 'application/json')
        if (phase === 'hold' && request.headers.authorization === 'Bearer old-key') {
            acknowledgeOld()
            await new Promise((resolve) => {
                releaseOld = resolve
            })
            response.end('{"data":[{"id":"late-old"}]}')
            return
        }
        response.end(
            phase === 'initial' ? '{"data":[{"id":"initial"}]}' : '{"data":[{"id":"current-new"}]}'
        )
    })
    const store = createAiProviderStore({
        context: { scope: '["late","user"]', sessionId: 'old-login' },
        storage: preferences(),
        fetch: (url, options) => fetch(url, { ...options, signal: undefined })
    })
    try {
        const id = await store.saveConnection({
            name: 'Delayed',
            baseUrl: server.url,
            apiKey: 'old-key'
        })
        phase = 'hold'
        const oldRefresh = store.refreshModels(id)
        await arrived
        await store.saveConnection({
            id,
            name: 'Delayed',
            baseUrl: server.url,
            apiKey: 'new-key'
        })
        assert.equal(
            store.connections.value[0].models.some((model) => model.id === 'current-new'),
            true
        )
        releaseOld()
        await oldRefresh
        assert.equal(
            store.connections.value[0].models.some((model) => model.id === 'late-old'),
            false
        )
        assert.equal(store.connections.value[0].catalogState, 'complete')
        assert.equal(store.connections.value[0].refreshing, false)
        store.dispose()
        assert.deepEqual(store.connections.value, [])
    } finally {
        releaseOld?.()
        store.dispose()
        await server.close()
    }
})

test('a restored desktop key refreshes the old directory in the background while ready returns before the HTTP response', async () => {
    let hold = false,
        release,
        acknowledge
    const arrived = new Promise((resolve) => {
        acknowledge = resolve
    })
    const server = await upstream(async (_request, response) => {
        response.setHeader('content-type', 'application/json')
        if (hold) {
            acknowledge()
            await new Promise((resolve) => {
                release = resolve
            })
        }
        response.end('{"data":[{"id":"restored-model"}]}')
    })
    const storage = preferences(),
        network = createWebAiBridge()
    const desktop = {
        ...network,
        configureConnection: async (input) => ({
            ...(await network.configureConnection({
                ...input,
                apiKey: input.apiKey || 'synthetic-system-key'
            })),
            persistence: 'secure'
        })
    }
    const original = createAiProviderStore({
        context: { scope: '["desktop","user"]', sessionId: 'desktop-one' },
        storage,
        desktop
    })
    let restored
    try {
        const id = await original.saveConnection({
            name: 'Saved desktop',
            baseUrl: server.url,
            apiKey: 'synthetic-system-key'
        })
        original.setEnabled(id, 'restored-model', true)
        original.setDefaultModel(id, 'restored-model')
        original.dispose()
        hold = true
        restored = createAiProviderStore({
            context: { scope: '["desktop","user"]', sessionId: 'desktop-two' },
            storage,
            desktop
        })
        await restored.ready()
        assert.equal(restored.connections.value[0].hasKey, true)
        assert.equal(restored.connections.value[0].models[0].available, 'unverified')
        assert.ok(
            restored.resolveModel(aiModelKey(id, 'restored-model')),
            'A restored usable key can select a known ID while its catalog is pending'
        )
        await arrived
        const finished = new Promise((resolve) => {
            const interval = setInterval(() => {
                if (restored.connections.value[0].catalogState === 'complete') {
                    clearInterval(interval)
                    resolve()
                }
            }, 5)
        })
        release()
        await finished
        assert.ok(restored.resolveModel(aiModelKey(id, 'restored-model')))
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 0)
    } finally {
        release?.()
        original.dispose()
        restored?.dispose()
        await server.close()
    }
})

test('an incomplete or ambiguous empty catalog preserves models until removal is confirmed', async () => {
    let responseBody = '{"data":[{"id":"kept"},{"id":"old"}]}'
    const server = await upstream((_request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end(responseBody)
    })
    const store = createAiProviderStore({
        context: { scope: '["incomplete","user"]', sessionId: 'catalog-login' },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Unknown pagination',
            baseUrl: server.url,
            apiKey: 'catalog-key'
        })
        store.setEnabled(id, 'old', true)
        for (const ambiguous of ['{"data":[{"id":"kept"}],"total":2}', '{"data":[]}']) {
            responseBody = ambiguous
            await store.refreshModels(id)
            assert.equal(store.connections.value[0].catalogState, 'unrefreshed')
            assert.ok(store.resolveModel(aiModelKey(id, 'old')))
        }
        responseBody = '{"data":[],"total":0}'
        await store.refreshModels(id)
        assert.equal(store.connections.value[0].catalogState, 'complete')
        assert.equal(store.resolveModel(aiModelKey(id, 'old')), null)
        assert.equal(store.connections.value[0].models.find((model) => model.id === 'old').enabled, true)
    } finally {
        store.dispose()
        await server.close()
    }
})

test('a Web page without crypto.randomUUID can configure and test providers using valid distinct UUIDs', async () => {
    const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
    const randomValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto)
    Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: { getRandomValues: randomValues }
    })
    const server = await upstream((request, response) => {
        if (request.method === 'POST') {
            sse(response)
            return
        }
        response.setHeader('content-type', 'application/json')
        response.end('{"data":[{"id":"fallback-model"}]}')
    })
    const storage = preferences()
    const context = {
        scope: '["plain-http","user"]',
        sessionId: 'plain-http-login'
    }
    const store = createAiProviderStore({ context, storage })
    let restored
    try {
        const first = await store.saveConnection({
            name: 'First',
            baseUrl: server.url + '/first/v1',
            apiKey: 'fallback-key'
        })
        const second = await store.saveConnection({
            name: 'Second',
            baseUrl: server.url + '/second/v1',
            apiKey: 'another-key'
        })
        const prepared = store.prepareTest(first, 'fallback-model')
        const ids = [
            first,
            second,
            prepared.id,
            ...store.connections.value.map((connection) => connection.credentialRevision)
        ]
        assert(
            ids.every((id) =>
                /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
            )
        )
        assert.equal(new Set(ids).size, ids.length)
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 0)
        assert.equal((await store.confirmTest(prepared.id)).state, 'passed')
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 1)
        await store.refreshModels(first)
        assert.equal(store.connections.value[0].catalogState, 'complete')
        store.dispose()
        restored = createAiProviderStore({
            context: { ...context, sessionId: 'plain-http-restored' },
            storage
        })
        await restored.ready()
        assert.equal(restored.connections.value.length, 2)
        assert(restored.connections.value.every((connection) => !connection.hasKey))
        assert.equal(storage.serialized().includes('fallback-key'), false)
    } finally {
        store.dispose()
        restored?.dispose()
        await server.close()
        Object.defineProperty(globalThis, 'crypto', originalCrypto)
    }
})

test('catalog failure permits known and manual IDs, while authentication rejection survives an unsuccessful refresh', async () => {
    let phase = 'ready'
    const server = await upstream((request, response) => {
        if (request.method === 'POST') {
            sse(response)
            return
        }
        response.setHeader('content-type', 'application/json')
        if (phase === 'ready') {
            response.end('{"data":[{"id":"known"}]}')
            return
        }
        response.statusCode = phase === 'unauthorized' ? 401 : 503
        response.end('{}')
    })
    const store = createAiProviderStore({
        context: {
            scope: '["catalog-fallback","user"]',
            sessionId: 'fallback-login'
        },
        storage: preferences()
    })
    try {
        const id = await store.saveConnection({
            name: 'Fallback',
            baseUrl: server.url,
            apiKey: 'synthetic-fallback'
        })
        store.setEnabled(id, 'known', true)
        phase = 'failed'
        await store.saveConnection({
            id,
            name: 'Fallback',
            baseUrl: server.url,
            apiKey: 'synthetic-replacement'
        })
        assert.equal(store.connections.value[0].models[0].available, 'unverified')
        assert.ok(store.resolveModel(aiModelKey(id, 'known')))
        store.addManualModel(id, 'exact/manual-id')
        store.setEnabled(id, 'exact/manual-id', true)
        assert.ok(store.resolveModel(aiModelKey(id, 'exact/manual-id')))
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 0)
        const prepared = store.prepareTest(id, 'known')
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 0)
        assert.equal((await store.confirmTest(prepared.id)).state, 'passed')
        phase = 'unauthorized'
        await store.refreshModels(id)
        assert.equal(store.resolveModel(aiModelKey(id, 'known')), null)
        store.addManualModel(id, 'known')
        assert.equal(store.resolveModel(aiModelKey(id, 'known')), null)
        phase = 'failed'
        await store.refreshModels(id)
        assert.equal(store.connections.value[0].catalogState, 'unauthorized')
        assert.equal(store.resolveModel(aiModelKey(id, 'exact/manual-id')), null)
        assert.throws(() => store.prepareTest(id, 'known'), /credentials-unavailable/)
        phase = 'ready'
        await store.refreshModels(id)
        assert.ok(store.resolveModel(aiModelKey(id, 'known')))
    } finally {
        store.dispose()
        await server.close()
    }
})

test('an explicit exact-ID override restores a removed model and bulk enabling preserves the default and other connections', async () => {
    let removed = false
    const server = await upstream((_request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end(
            JSON.stringify({
                data: (removed ? ['kept'] : ['kept', 'retired']).map((id) => ({ id }))
            })
        )
    })
    const store = createAiProviderStore({
        context: {
            scope: '["manual-override","user"]',
            sessionId: 'override-login'
        },
        storage: preferences()
    })
    try {
        const first = await store.saveConnection({
            name: 'First',
            baseUrl: server.url,
            apiKey: 'synthetic-first'
        })
        const second = await store.saveConnection({
            name: 'Second',
            baseUrl: server.url + '/other',
            apiKey: 'synthetic-second'
        })
        store.setModelsEnabled(first, ['kept', 'retired'], true)
        store.setDefaultModel(first, 'retired')
        const before = store.resolveModel(aiModelKey(first, 'retired'))
        removed = true
        await store.refreshModels(first)
        assert.equal(store.resolveModel(aiModelKey(first, 'retired')), null)
        store.addManualModel(first, ' retired ')
        assert.equal(
            store.connections.value[0].models.filter((model) => model.id === 'retired').length,
            1
        )
        assert.equal(
            store.connections.value[0].models.find((model) => model.id === 'retired').available,
            'unverified'
        )
        assert.ok(store.resolveModel(aiModelKey(first, 'retired')))
        assert.equal(store.isCurrent(before), false)
        store.setModelsEnabled(first, ['kept'], false)
        assert.equal(store.resolveModel(aiModelKey(first, 'kept')), null)
        assert.ok(store.resolveModel(aiModelKey(first, 'retired')))
        assert.equal(store.defaultModelKey.value, aiModelKey(first, 'retired'))
        assert.equal(
            store.connections.value
                .find((connection) => connection.id === second)
                .models.some((model) => model.enabled),
            false
        )
        assert.equal(server.requests.filter((request) => request.method === 'POST').length, 0)
    } finally {
        store.dispose()
        await server.close()
    }
})
