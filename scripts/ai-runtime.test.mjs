import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const output = path.join(temporaryDirectory('ai-runtime'), 'runtime.mjs')
await build({ stdin: { contents: "export * from './src/features/ai/runtime.ts'; export * from './src/features/ai/identity.ts'; export * from './src/features/ai/roomSessions.ts'; export * from './src/features/ai/workspace.ts'; export * from './src/utils/storage.ts'; export { apiService } from './src/services/api.ts'; export { default as textAdapter } from './src/plugins/text/ai.ts'", resolveDir: process.cwd() }, tsconfig: 'tsconfig.app.json', bundle: true, platform: 'node', format: 'esm', outfile: output })
let fixtureId = 0

async function fixture() {
    const previous = { window: globalThis.window, localStorage: globalThis.localStorage, fetch: globalThis.fetch }
    const values = new Map()
    const events = new EventTarget()
    let serviceId = '8f5d4cbc-663c-4b06-974b-c5d6e6fe7bac'
    let pendingIdentity = null
    globalThis.window = events
    globalThis.localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) }
    globalThis.fetch = async url => {
        assert.equal(String(url), 'https://constella.example.invalid/api/v1/auth/identity')
        if (pendingIdentity) await pendingIdentity
        return new Response(JSON.stringify({ code: 200, data: { serviceId, userId: values.get('user_id') } }), { status: 200 })
    }
    const api = await import(pathToFileURL(output).href + '?fixture=' + (++fixtureId))
    api.apiService.setBaseUrl('https://constella.example.invalid')
    async function login(userId = 'account-a') {
        api.setAuthTokens({ accessToken: 'synthetic-access-' + userId, refreshToken: 'synthetic-refresh-' + userId })
        api.setStoredUser({ id: userId })
        await api.ensureAiRuntime()
        assert.equal(api.aiIdentityStatus.value, 'ready')
    }
    await login()
    const workspace = api.createAiWorkspace({ roomId: 'room', readGraph: () => ({ nodes: [{ id: 'source', kind: 'text', document: '合成发布材料。' }], edges: [] }), canGenerate: () => true, checkAccess: async () => true, loadAdapter: async () => ({ adapter: api.textAdapter }) })
    await workspace.createTask([{ nodeId: 'source' }], 'canvas', { task: '核对发布事项。' })
    const identity = { scope: api.currentAiIdentity.value.scope, roomId: 'room', memberRecordId: 'membership' }
    const state = workspace.exportLockedState()
    workspace.dispose()
    return {
        api, events, identity, state, login,
        setServiceId: value => { serviceId = value },
        holdIdentity() {
            let release
            pendingIdentity = new Promise(resolve => { release = resolve })
            return () => { pendingIdentity = null; release() }
        },
        dispose() {
            api.clearAiIdentity()
            api.aiRoomSessions.clear()
            for (const [key, value] of Object.entries(previous)) {
                if (value === undefined) delete globalThis[key]
                else globalThis[key] = value
            }
        }
    }
}

test('a different verified service at the same address clears expired room state without a mounted canvas', async () => {
    const setup = await fixture()
    try {
        setup.api.expireAuthStorage()
        setup.api.aiRoomSessions.stashExpired(setup.identity, setup.state)
        setup.setServiceId('fbe480e9-0bfb-4f55-8f05-6c2db7804acb')
        await setup.login()
        assert.notEqual(setup.api.currentAiIdentity.value.scope, setup.identity.scope)
        setup.api.expireAuthStorage()
        setup.setServiceId('8f5d4cbc-663c-4b06-974b-c5d6e6fe7bac')
        await setup.login()
        assert.equal(setup.api.aiRoomSessions.take({ ...setup.identity, canView: true, canEdit: true }), null)
    } finally { setup.dispose() }
})

test('expiry and checking preserve locked room state for the same verified service and account', async () => {
    const setup = await fixture()
    try {
        setup.api.aiRoomSessions.stashExpired(setup.identity, setup.state)
        setup.api.expireAuthStorage()
        assert.equal(setup.api.aiIdentityStatus.value, 'expired')
        assert.ok(setup.api.aiRoomSessions.take({ ...setup.identity, canView: true, canEdit: false }))
        await setup.login()
        assert.ok(setup.api.aiRoomSessions.take({ ...setup.identity, canView: true, canEdit: false }))
        const releaseIdentity = setup.holdIdentity()
        const verifying = setup.api.ensureAiIdentity({ force: true })
        assert.equal(setup.api.aiIdentityStatus.value, 'checking')
        assert.equal(setup.api.currentAiIdentity.value, null)
        assert.ok(setup.api.aiRoomSessions.take({ ...setup.identity, canView: true, canEdit: false }))
        releaseIdentity()
        await verifying
        await setup.api.ensureAiRuntime()
        const recovered = setup.api.aiRoomSessions.take({ ...setup.identity, canView: true, canEdit: true })
        assert.equal(recovered.state.tasks[0].taskText, '核对发布事项。')
    } finally { setup.dispose() }
})

test('switching accounts without a canvas clears expired room content before the original account returns', async () => {
    const setup = await fixture()
    try {
        setup.api.expireAuthStorage()
        setup.api.aiRoomSessions.stashExpired(setup.identity, setup.state)
        await setup.login('account-b')
        setup.api.expireAuthStorage()
        await setup.login('account-a')
        assert.equal(setup.api.aiRoomSessions.take({ ...setup.identity, canView: true, canEdit: true }), null)
    } finally { setup.dispose() }
})

test('explicit sign-out and a changed service address erase expired room state without a canvas', async () => {
    const setup = await fixture()
    try {
        setup.api.expireAuthStorage()
        setup.api.aiRoomSessions.stashExpired(setup.identity, setup.state)
        setup.api.clearAuthStorage()
        assert.equal(setup.api.aiRoomSessions.take({ ...setup.identity, canView: true, canEdit: true }), null)
        await setup.login()
        setup.api.expireAuthStorage()
        setup.api.aiRoomSessions.stashExpired(setup.identity, setup.state)
        setup.api.apiService.setBaseUrl('https://another.example.invalid')
        assert.equal(setup.api.aiRoomSessions.take({ ...setup.identity, canView: true, canEdit: true }), null)
    } finally { setup.dispose() }
})
