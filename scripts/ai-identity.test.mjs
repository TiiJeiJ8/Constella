import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const output = path.join(temporaryDirectory('ai-identity'), 'identity.mjs')
await build({ stdin: { contents: "export * from './src/features/ai/identity.ts'; export * from './src/utils/storage.ts'; export {apiService} from './src/services/api.ts'", resolveDir: process.cwd() }, tsconfig: 'tsconfig.app.json', bundle: true, platform: 'node', format: 'esm', outfile: output })
const { createAiIdentityManager, getAccessToken, getUserId, setAuthTokens, setStoredUser, clearAuthStorage, expireAuthStorage, apiService } = await import(pathToFileURL(output).href)

test('verified service and account define persistent scope while each login has a fresh session', async () => {
    const auth = { serverUrl: 'https://constella.example.invalid', userId: 'account-a', authenticated: true }
    let serviceId = '8f5d4cbc-663c-4b06-974b-c5d6e6fe7bac'
    const readIdentity = async () => ({ success: true, data: { serviceId, userId: auth.userId } })
    const manager = createAiIdentityManager({ readAuth: () => ({ ...auth }), readIdentity })
    const first = await manager.ensureAiIdentity()
    assert.equal(first.scope, JSON.stringify([serviceId, 'account-a']))
    const restart = createAiIdentityManager({ readAuth: () => ({ ...auth }), readIdentity })
    const resumed = await restart.ensureAiIdentity()
    assert.equal(resumed.scope, first.scope)
    assert.notEqual(resumed.sessionId, first.sessionId)
    const rechecked = await manager.ensureAiIdentity({ force: true })
    assert.equal(rechecked.scope, first.scope)
    assert.notEqual(rechecked.sessionId, first.sessionId)
    serviceId = 'fbe480e9-0bfb-4f55-8f05-6c2db7804acb'
    const replaced = await manager.ensureAiIdentity({ force: true })
    assert.notEqual(replaced.scope, first.scope)
    assert.notEqual(replaced.sessionId, first.sessionId)
    auth.userId = 'account-b'
    const another = await manager.ensureAiIdentity()
    assert.notEqual(another.scope, replaced.scope)
    manager.dispose()
    restart.dispose()
})

test('an old authentication refresh cannot replace tokens or verify identity after a new login', async () => {
    const values = new Map()
    globalThis.localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
    globalThis.window = new EventTarget()
    const originalFetch = globalThis.fetch
    let finishRefresh
    let startedRefresh
    const refreshStarted = new Promise(resolve => { startedRefresh = resolve })
    const requests = []
    globalThis.fetch = async (url, options) => {
        requests.push({ url, options })
        if (String(url).endsWith('/auth/refresh')) {
            startedRefresh()
            return new Promise(resolve => { finishRefresh = resolve })
        }
        return new Response(JSON.stringify({ code: 401 }), { status: 401 })
    }
    try {
        apiService.setBaseUrl('https://constella.example.invalid')
        setAuthTokens({ accessToken: 'synthetic-old-access', refreshToken: 'synthetic-old-refresh' })
        setStoredUser({ id: 'account-a' })
        const old = apiService.getAuthenticatedIdentity()
        await refreshStarted
        clearAuthStorage()
        setAuthTokens({ accessToken: 'synthetic-new-access', refreshToken: 'synthetic-new-refresh' })
        setStoredUser({ id: 'account-a' })
        finishRefresh(new Response(JSON.stringify({ code: 200, data: { access_token: 'synthetic-late-access' } }), { status: 200 }))
        assert.equal((await old).success, false)
        assert.equal(getAccessToken(), 'synthetic-new-access')
        assert.equal(requests.length, 2)
    } finally {
        globalThis.fetch = originalFetch
        delete globalThis.localStorage
        delete globalThis.window
    }
})

test('a delayed result from the previous login cannot establish or overwrite the new identity', async () => {
    const events = new EventTarget()
    const auth = { serverUrl: 'https://constella.example.invalid', userId: 'account-a', authenticated: true }
    let finishOld
    let calls = 0
    const manager = createAiIdentityManager({ readAuth: () => ({ ...auth }), events,
        readIdentity: () => ++calls === 1 ? new Promise(resolve => { finishOld = resolve }) : Promise.resolve({ success: true, data: { serviceId: 'fbe480e9-0bfb-4f55-8f05-6c2db7804acb', userId: auth.userId } }) })
    const old = manager.ensureAiIdentity()
    events.dispatchEvent(new Event('auth-established'))
    const next = await manager.ensureAiIdentity()
    finishOld({ success: true, data: { serviceId: '8f5d4cbc-663c-4b06-974b-c5d6e6fe7bac', userId: 'account-a' } })
    assert.equal(await old, null)
    assert.equal(manager.currentAiIdentity.value.scope, next.scope)
    assert.equal(manager.currentAiIdentity.value.sessionId, next.sessionId)
    manager.dispose()
})

test('an unsupported or unverifiable service cannot expose a persistent identity', async () => {
    let response = { success: false, code: 404 }
    const manager = createAiIdentityManager({
        readAuth: () => ({ serverUrl: 'https://constella.example.invalid', userId: 'account-a', authenticated: true }),
        readIdentity: async () => response
    })
    assert.equal(await manager.ensureAiIdentity(), null)
    assert.equal(manager.aiIdentityStatus.value, 'unsupported')
    response = { success: true, data: { serviceId: '8f5d4cbc-663c-4b06-974b-c5d6e6fe7bac', userId: 'account-b' } }
    assert.equal(await manager.ensureAiIdentity(), null)
    assert.equal(manager.aiIdentityStatus.value, 'unsupported')
    assert.equal(manager.currentAiIdentity.value, null)
    response = { success: false }
    assert.equal(await manager.ensureAiIdentity(), null)
    assert.equal(manager.aiIdentityStatus.value, 'error')
    manager.dispose()
})

test('temporary authentication transport failures keep saved login data and do not announce expiry', async () => {
    const values = new Map()
    globalThis.localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
    globalThis.window = new EventTarget()
    const originalFetch = globalThis.fetch
    let expiries = 0
    window.addEventListener('auth-expired', () => expiries++)
    globalThis.fetch = async url => {
        if (String(url).endsWith('/auth/refresh')) throw Error('Synthetic network outage')
        return new Response(JSON.stringify({ code: 401 }), { status: 401 })
    }
    try {
        apiService.setBaseUrl('https://constella.example.invalid')
        setAuthTokens({ accessToken: 'synthetic-saved-access', refreshToken: 'synthetic-saved-refresh' })
        setStoredUser({ id: 'account-a' })
        assert.equal((await apiService.getAuthenticatedIdentity()).success, false)
        assert.equal(expiries, 0)
        assert.equal(getAccessToken(), 'synthetic-saved-access')
        assert.equal(getUserId(), 'account-a')
    } finally {
        globalThis.fetch = originalFetch
        delete globalThis.localStorage
        delete globalThis.window
    }
})

test('expiry locks the previous identity, token refresh preserves the session and explicit logout clears it', async () => {
    const values = new Map()
    globalThis.localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
    globalThis.window = new EventTarget()
    const manager = createAiIdentityManager({
        readAuth: () => ({ serverUrl: 'https://constella.example.invalid', userId: getUserId(), authenticated: Boolean(getAccessToken()) }),
        readIdentity: async () => ({ success: true, data: { serviceId: '8f5d4cbc-663c-4b06-974b-c5d6e6fe7bac', userId: 'account-a' } }),
        events: window
    })
    try {
        setAuthTokens({ accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh' })
        setStoredUser({ id: 'account-a', username: 'same-name' })
        const initial = await manager.ensureAiIdentity()
        setAuthTokens({ accessToken: 'synthetic-refreshed' })
        assert.equal((await manager.ensureAiIdentity()).sessionId, initial.sessionId)
        expireAuthStorage()
        assert.equal(manager.aiIdentityStatus.value, 'expired')
        assert.equal(manager.currentAiIdentity.value, null)
        assert.equal(manager.previousAiIdentity.value.scope, initial.scope)
        assert.equal(getAccessToken(), '')
        setAuthTokens({ accessToken: 'synthetic-resumed-access' })
        setStoredUser({ id: 'account-a', username: 'same-name' })
        const restored = await manager.ensureAiIdentity()
        assert.equal(restored.scope, initial.scope)
        assert.notEqual(restored.sessionId, initial.sessionId)
        clearAuthStorage()
        assert.equal(manager.currentAiIdentity.value, null)
        assert.equal(manager.previousAiIdentity.value, null)
        assert.equal(getUserId(), '')
    } finally {
        manager.dispose()
        delete globalThis.localStorage
        delete globalThis.window
    }
})
