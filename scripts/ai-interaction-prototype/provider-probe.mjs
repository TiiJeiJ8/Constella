import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const { temporaryDirectory } = require('../test-support/test-runtime.cjs')
const output = path.join(
    temporaryDirectory('ai-interaction-provider-probe'),
    'providers.mjs'
)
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
const { createAiProviderStore, createWebAiBridge, aiModelKey } = await import(
    pathToFileURL(output).href
)
const values = new Map()
const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
}
const requests = []
let catalogMode = 'complete'

function makeStore(sessionId) {
    const network = createWebAiBridge(async (url, options) => {
        requests.push({
            method: options.method,
            path: new URL(url).pathname,
            mode: catalogMode
        })
        assert.equal(options.method, 'GET')
        const status =
            catalogMode === 'offline'
                ? 503
                : catalogMode === 'unauthorized'
                  ? 401
                  : 200
        const ids =
            catalogMode === 'missing'
                ? ['listed-model']
                : ['listed-model', 'previously-listed']
        return new Response(
            JSON.stringify({ data: ids.map((id) => ({ id })) }),
            { status, headers: { 'content-type': 'application/json' } }
        )
    })
    const desktop = {
        ...network,
        async configureConnection(input) {
            return {
                ...(await network.configureConnection({
                    ...input,
                    apiKey: input.apiKey || 'synthetic-system-key'
                })),
                persistence: 'secure'
            }
        }
    }
    return createAiProviderStore({
        context: { scope: '["prototype-service","prototype-user"]', sessionId },
        storage,
        desktop
    })
}

async function settleCatalog(store) {
    await store.ready()
    const deadline = Date.now() + 3000
    while (
        store.connections.value.some(
            (connection) =>
                connection.catalogState === 'pending' || connection.refreshing
        )
    ) {
        assert.ok(
            Date.now() < deadline,
            'The synthetic catalog operation must finish'
        )
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
}

function snapshot(store, label) {
    const connection = store.connections.value[0]
    return {
        label,
        catalog: connection.catalogState,
        hasKey: connection.hasKey,
        models: store.enabledModels().map((model) => ({
            id: JSON.parse(model.key)[1],
            reason: model.reason,
            selectable: Boolean(model.model)
        }))
    }
}

const results = []
let store = makeStore('initial')
try {
    const connectionId = await store.saveConnection({
        name: 'Synthetic gateway',
        baseUrl: 'http://127.0.0.1:3425/v1',
        apiKey: 'synthetic-system-key'
    })
    store.setEnabled(connectionId, 'listed-model', true)
    store.setEnabled(connectionId, 'previously-listed', true)
    results.push(snapshot(store, 'fresh-success'))
    catalogMode = 'offline'
    await store.refreshModels(connectionId)
    results.push(snapshot(store, 'same-session-catalog-outage'))
    assert.ok(store.resolveModel(aiModelKey(connectionId, 'listed-model')))
    store.dispose()
    store = makeStore('restored-while-catalog-offline')
    await settleCatalog(store)
    results.push(snapshot(store, 'restored-session-catalog-outage'))
    assert.equal(store.connections.value[0].models[0].available, 'unverified')
    assert.ok(store.resolveModel(aiModelKey(connectionId, 'listed-model')))
    catalogMode = 'complete'
    await store.refreshModels(connectionId)
    results.push(snapshot(store, 'restored-after-refresh'))
    assert.ok(store.resolveModel(aiModelKey(connectionId, 'listed-model')))
    catalogMode = 'missing'
    await store.refreshModels(connectionId)
    results.push(snapshot(store, 'catalog-model-disappears'))
    assert.equal(store.enabledModels().find(model => JSON.parse(model.key)[1] === 'previously-listed').reason, 'model-missing')
    store.addManualModel(connectionId, 'previously-listed')
    results.push(snapshot(store, 'same-id-manually-added'))
    assert.equal(
        store
            .enabledModels()
            .find((model) => JSON.parse(model.key)[1] === 'previously-listed')
            .reason,
        ''
    )
    store.addManualModel(connectionId, 'new-manual-model')
    store.setEnabled(connectionId, 'new-manual-model', true)
    results.push(snapshot(store, 'new-id-manually-added'))
    assert.ok(store.resolveModel(aiModelKey(connectionId, 'new-manual-model')))
    catalogMode = 'unauthorized'
    await store.refreshModels(connectionId)
    results.push(snapshot(store, 'credentials-rejected'))
    assert.ok(
        store.enabledModels().every((model) => model.reason === 'unauthorized')
    )
    catalogMode = 'offline'
    await store.refreshModels(connectionId)
    results.push(snapshot(store, 'credentials-rejected-then-catalog-outage'))
    assert.ok(store.enabledModels().every(model => model.reason === 'unauthorized'))
    const result = {
        capturedAt: new Date().toISOString(),
        productionStore: true,
        syntheticCredentials: true,
        actualNetworkRequests: 0,
        generationRequests: 0,
        paidRequests: 0,
        catalogRequests: requests.length,
        results,
        implementedPolicy: {
            catalogOutage: 'allow-explicitly-selected-known-model-with-warning',
            catalogMissing: 'allow-explicit-manual-override',
            credentialsRejected: 'require-key-or-permission-repair'
        }
    }
    const evidence = path.resolve(
        '.cache/ai-interaction-prototype/provider-probe-production.json'
    )
    fs.mkdirSync(path.dirname(evidence), { recursive: true })
    fs.writeFileSync(evidence, JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result, null, 2))
    if (process.argv.includes('--expect-selectable')) {
        const restored = results.find(
            (result) => result.label === 'restored-session-catalog-outage'
        )
        assert.equal(
            restored.models[0].selectable,
            true,
            'Catalog failure after restoring saved credentials must not claim that the generation model is unusable'
        )
    }
} finally {
    store.dispose()
}
