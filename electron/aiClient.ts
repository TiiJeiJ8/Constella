import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type {
    AiDesktopContext, AiDesktopTarget, AiDesktopConnectionInput,
    AiDesktopCredentialState, AiDesktopErrorCode, AiDesktopBridge, AiDesktopRequest,
    AiDesktopModelsRequest, AiDesktopModelsResult, AiDesktopChatRequest,
    AiDesktopRequestReference, AiDesktopStreamResult, AiDesktopError
} from '../src/types/aiDesktop'

interface SafeStorageBoundary {
    isEncryptionAvailable(): boolean
    getSelectedStorageBackend?(): string
    encryptString(value: string): Buffer
    decryptString(value: Buffer): string
}
interface DesktopAiClientOptions {
    storagePath(): string
    safeStorage: SafeStorageBoundary
    fetcher?: typeof fetch
}
interface DesktopAiHandlerOptions {
    client: AiDesktopBridge
    ipcMain: Pick<Electron.IpcMain, 'handle'>
    assertMainFrame(event: Electron.IpcMainInvokeEvent): void
}
interface DesktopAiHostClient extends AiDesktopBridge {
    dispose(): void
}
interface SavedCredential {
    target: AiDesktopTarget
    ciphertext: string
}
interface ConnectionCredential {
    target: AiDesktopTarget
    key: string | null
    state: AiDesktopCredentialState
}
interface Operation {
    connectionId: string
    controller: AbortController
    kind: 'models' | 'chat'
    chunks: Uint8Array[]
    bytes: number
    done: boolean
    reading: boolean
    error?: AiDesktopError
    wake?: () => void
}

function failure(code: AiDesktopErrorCode): Error {
    return new Error(code)
}
function identifier(value: unknown, maximum = 200): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value)
}
function contextValue(value: AiDesktopContext): AiDesktopContext {
    if (!value || !identifier(value.scope, 2048) || !identifier(value.sessionId)) throw failure('invalid-request')
    return { scope: value.scope, sessionId: value.sessionId }
}
export function normalizeAiDesktopTarget(value: AiDesktopTarget): AiDesktopTarget {
    if (!value || typeof value.baseUrl !== 'string' || value.baseUrl.length > 2048 ||
        !['openai', 'bailian'].includes(value.catalog) || /[\\\u0000-\u0020\u007f]|%(?:2e|2f|5c|00)/i.test(value.baseUrl)) throw failure('invalid-request')
    let parsed: URL
    try { parsed = new URL(value.baseUrl) } catch { throw failure('invalid-request') }
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname.toLowerCase())
    if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) ||
        parsed.username || parsed.password || parsed.search || parsed.hash) throw failure('invalid-request')
    const baseUrl = parsed.href.replace(/\/+$/, '')
    if (value.catalog === 'bailian' && !parsed.pathname.replace(/\/+$/, '').endsWith('/compatible-mode/v1')) throw failure('invalid-request')
    return { baseUrl, catalog: value.catalog }
}
export function registerDesktopAiHandlers(options: DesktopAiHandlerOptions): void {
    const handlers: [string, keyof AiDesktopBridge][] = [
        ['ai-open-session', 'openSession'], ['ai-close-session', 'closeSession'],
        ['ai-configure-connection', 'configureConnection'], ['ai-remove-connection', 'removeConnection'],
        ['ai-list-models', 'listModels'], ['ai-start-chat', 'startChat'],
        ['ai-read-chat', 'readChat'], ['ai-stop-request', 'stopRequest']
    ]
    for (const [channel, method] of handlers) {
        options.ipcMain.handle(channel, async (event, input) => {
            options.assertMainFrame(event)
            const invoke = options.client[method] as (value: unknown) => Promise<unknown>
            return invoke(input)
        })
    }
}
function sameTarget(left: AiDesktopTarget, right: AiDesktopTarget): boolean {
    return left.baseUrl === right.baseUrl && left.catalog === right.catalog
}

export function createDesktopAiClient(options: DesktopAiClientOptions): DesktopAiHostClient {
    let session: AiDesktopContext | null = null
    const connections = new Map<string, ConnectionCredential>()
    const operations = new Map<string, Operation>()
    const consumed = new Set<string>()
    const stoppedRequests = new Set<string>()
    const fetcher = options.fetcher || fetch
    const secureAvailable = () => {
        try { return options.safeStorage.isEncryptionAvailable() && options.safeStorage.getSelectedStorageBackend?.() !== 'basic_text' }
        catch { return false }
    }
    function active(context: AiDesktopContext): void {
        contextValue(context)
        if (!session || session.scope !== context.scope || session.sessionId !== context.sessionId) throw failure('session-ended')
    }
    function stopOperation(operation: Operation): void {
        operation.controller.abort()
        operation.chunks = []
        operation.bytes = 0
        operation.done = true
        operation.error = { code: 'stopped' }
        operation.wake?.()
    }
    function stopAll(): void {
        for (const operation of operations.values()) stopOperation(operation)
        operations.clear()
        consumed.clear()
        stoppedRequests.clear()
    }
    function dispose(): void {
        stopAll()
        connections.clear()
        session = null
    }
    function stopQueries(connectionId: string): void {
        for (const operation of operations.values()) {
            if (operation.connectionId === connectionId && operation.kind === 'models') stopOperation(operation)
        }
    }
    function requestConnection(input: AiDesktopRequest): ConnectionCredential {
        if (!input) throw failure('invalid-request')
        active(input.context)
        if (!identifier(input.connectionId) || !identifier(input.requestId) || !identifier(input.credentialRevision)) throw failure('invalid-request')
        const connection = connections.get(input.connectionId)
        if (!connection || connection.state.credentialRevision !== input.credentialRevision) throw failure('connection-changed')
        if (!connection.key || !connection.state.hasKey) throw failure('credentials-unavailable')
        return connection
    }
    function begin(input: AiDesktopRequest, kind: Operation['kind']): Operation {
        if (consumed.has(input.requestId)) throw failure('request-consumed')
        if (operations.size >= 32 || consumed.size >= 10000) throw failure('invalid-request')
        consumed.add(input.requestId)
        const operation: Operation = { connectionId: input.connectionId, controller: new AbortController(), kind, chunks: [], bytes: 0, done: false, reading: false }
        operations.set(input.requestId, operation)
        return operation
    }
    function responseError(response: Response): AiDesktopError | undefined {
        if (response.status >= 300 && response.status < 400) return { code: 'redirect-refused', status: response.status }
        if (response.status === 401 || response.status === 403) return { code: 'unauthorized', status: response.status }
        if (!response.ok) return { code: 'upstream-error', status: response.status }
        return undefined
    }
    function safeError(error: unknown, operation: Operation): AiDesktopError {
        if (operation.controller.signal.aborted) return operation.error || { code: 'stopped' }
        const code = error instanceof Error ? error.message : ''
        if (['response-too-large', 'stream-required', 'invalid-request'].includes(code)) return { code: code as AiDesktopErrorCode }
        return { code: 'network-error' }
    }
    async function limitedText(response: Response, operation: Operation): Promise<string> {
        if (!response.body) throw failure('invalid-request')
        const reader = response.body.getReader(), decoder = new TextDecoder()
        let text = '', bytes = 0
        try {
            while (true) {
                const next = await reader.read()
                if (next.done) break
                if (operation.controller.signal.aborted) throw failure('stopped')
                bytes += next.value.byteLength
                if (bytes > 4 * 1024 * 1024) throw failure('response-too-large')
                text += decoder.decode(next.value, { stream: true })
            }
            return text + decoder.decode()
        } finally { await reader.cancel().catch(() => undefined) }
    }
    function withoutCredential(value: unknown, key: string): unknown {
        if (typeof value === 'string') return value.split(key).join('[redacted]')
        if (Array.isArray(value)) return value.map(item => withoutCredential(item, key))
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name.split(key).join('[redacted]'), withoutCredential(item, key)]))
        return value
    }
    function storageKey(context: AiDesktopContext, connectionId: string): string {
        if (!identifier(connectionId)) throw failure('invalid-request')
        return createHash('sha256').update(JSON.stringify([context.scope, connectionId])).digest('hex')
    }
    function readSaved(): Record<string, SavedCredential> {
        const file = options.storagePath()
        if (!fs.existsSync(file)) return {}
        try {
            if (fs.statSync(file).size > 4 * 1024 * 1024) throw failure('storage-unavailable')
            const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
            if (parsed?.version !== 1 || !parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) throw failure('storage-unavailable')
            return parsed.entries
        } catch { throw failure('storage-unavailable') }
    }
    function writeSaved(entries: Record<string, SavedCredential>): void {
        const file = options.storagePath()
        const temporary = file + '.' + randomUUID() + '.tmp'
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true })
            fs.writeFileSync(temporary, JSON.stringify({ version: 1, entries }), { encoding: 'utf8', mode: 0o600 })
            fs.renameSync(temporary, file)
        } catch {
            try { fs.rmSync(temporary, { force: true }) } catch {}
            throw failure('storage-unavailable')
        }
    }
    async function openSession(context: AiDesktopContext): Promise<void> {
        const next = contextValue(context)
        if (session?.scope === next.scope && session.sessionId === next.sessionId) return
        stopAll()
        connections.clear()
        session = next
    }
    async function closeSession(context: AiDesktopContext): Promise<void> {
        contextValue(context)
        if (session?.scope !== context.scope || session.sessionId !== context.sessionId) return
        stopAll()
        connections.clear()
        session = null
    }
    async function configureConnection(input: AiDesktopConnectionInput): Promise<AiDesktopCredentialState> {
        if (!input) throw failure('invalid-request')
        active(input.context)
        const target = normalizeAiDesktopTarget(input.target)
        const entryId = storageKey(input.context, input.connectionId)
        const current = connections.get(input.connectionId)
        if (current && !sameTarget(current.target, target)) throw failure('connection-changed')
        if (input.apiKey !== undefined && (typeof input.apiKey !== 'string' || !input.apiKey.trim() || input.apiKey.length > 8192 || /[\r\n\u0000]/.test(input.apiKey))) throw failure('invalid-request')
        if (current && current.state.persistence !== 'locked' && input.apiKey === undefined && !input.removeKey) return { ...current.state }
        stopQueries(input.connectionId)
        const entries = readSaved()
        const saved = entries[entryId]
        if (saved && !sameTarget(saved.target, target)) throw failure('connection-changed')
        const state: AiDesktopCredentialState = { hasKey: false, credentialRevision: randomUUID(), persistence: 'none' }
        let key: string | null = null
        if (input.removeKey) {
            delete entries[entryId]
            writeSaved(entries)
        } else if (input.apiKey !== undefined) {
            key = input.apiKey.trim()
            state.hasKey = true
            state.persistence = 'session'
            if (input.persist !== false && secureAvailable()) {
                try {
                    entries[entryId] = { target, ciphertext: options.safeStorage.encryptString(key).toString('base64') }
                    writeSaved(entries)
                    state.persistence = 'secure'
                } catch {}
            } else if (input.persist === false && saved) {
                delete entries[entryId]
                writeSaved(entries)
            }
        } else if (saved) {
            state.persistence = 'locked'
            if (secureAvailable()) {
                try {
                    key = options.safeStorage.decryptString(Buffer.from(saved.ciphertext, 'base64'))
                    if (!key) throw failure('credentials-unavailable')
                    state.hasKey = true
                    state.persistence = 'secure'
                } catch { key = null }
            }
        }
        connections.set(input.connectionId, { target, key, state })
        return { ...state }
    }
    async function removeConnection(input: { context: AiDesktopContext; connectionId: string }): Promise<void> {
        active(input.context)
        const entryId = storageKey(input.context, input.connectionId)
        const entries = readSaved()
        if (entries[entryId]) { delete entries[entryId]; writeSaved(entries) }
        for (const [requestId, operation] of operations) {
            if (operation.connectionId !== input.connectionId) continue
            stopOperation(operation)
            stoppedRequests.add(requestId)
            operations.delete(requestId)
        }
        connections.delete(input.connectionId)
    }
    async function listModels(input: AiDesktopModelsRequest): Promise<AiDesktopModelsResult> {
        const connection = requestConnection(input)
        if (input.page !== undefined && (!Number.isSafeInteger(input.page) || input.page < 1 || input.page > 10000)) throw failure('invalid-request')
        if (input.after !== undefined && !identifier(input.after, 2048)) throw failure('invalid-request')
        const operation = begin(input, 'models')
        const url = connection.target.catalog === 'bailian'
            ? new URL('/api/v1/models', connection.target.baseUrl)
            : new URL(connection.target.baseUrl + '/models')
        if (connection.target.catalog === 'bailian') url.searchParams.set('page_no', String(input.page || 1))
        else if (input.page !== undefined) url.searchParams.set('page', String(input.page))
        if (input.after !== undefined) url.searchParams.set('after', input.after)
        const timer = setTimeout(() => { operation.error = { code: 'timeout' }; operation.controller.abort() }, 20000)
        try {
            const response = await fetcher(url, { method: 'GET', headers: { Authorization: 'Bearer ' + connection.key!, Accept: 'application/json' }, redirect: 'manual', signal: operation.controller.signal })
            const error = responseError(response)
            if (error) { await response.body?.cancel(); return { ok: false, status: response.status, error } }
            const raw = await limitedText(response, operation)
            const data = withoutCredential(JSON.parse(raw), connection.key!)
            active(input.context)
            if (connections.get(input.connectionId) !== connection || operation.controller.signal.aborted) throw failure('connection-changed')
            return { ok: true, status: response.status, data }
        } catch (error) {
            return { ok: false, status: 0, error: safeError(error, operation) }
        } finally {
            clearTimeout(timer)
            if (operations.get(input.requestId) === operation) operations.delete(input.requestId)
        }
    }
    async function startChat(input: AiDesktopChatRequest): Promise<void> {
        const connection = requestConnection(input)
        if (typeof input.body !== 'string' || Buffer.byteLength(input.body) > 4 * 1024 * 1024) throw failure('invalid-request')
        let parsed: Record<string, unknown>
        try { parsed = JSON.parse(input.body) } catch { throw failure('invalid-request') }
        const allowed = ['model', 'stream', 'messages', 'max_tokens', 'max_completion_tokens', 'temperature', 'reasoning_effort', 'response_format', 'stream_options', 'top_p']
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).some(key => !allowed.includes(key)) ||
            parsed.stream !== true || !identifier(parsed.model, 1024) || !Array.isArray(parsed.messages) || parsed.messages.length < 1) throw failure('invalid-request')
        for (const message of parsed.messages) {
            if (!message || typeof message !== 'object' || !['system', 'user', 'assistant'].includes(message.role) || typeof message.content !== 'string' ||
                Object.keys(message).some(key => !['role', 'content'].includes(key))) throw failure('invalid-request')
        }
        const operation = begin(input, 'chat')
        const timer = setTimeout(() => { operation.error = { code: 'timeout' }; operation.controller.abort(); operation.wake?.() }, 180000)
        void (async () => {
            try {
                const response = await fetcher(connection.target.baseUrl + '/chat/completions', {
                    method: 'POST', headers: { Authorization: 'Bearer ' + connection.key!, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
                    body: input.body, redirect: 'manual', signal: operation.controller.signal
                })
                const error = responseError(response)
                if (error && parsed.reasoning_effort && (response.status === 400 || response.status === 422))
                    error.code = 'reasoning-effort-rejected'
                if (error) { await response.body?.cancel(); operation.error = error; return }
                if (!response.headers.get('content-type')?.toLowerCase().split(';')[0]?.trim().endsWith('text/event-stream') || !response.body) {
                    await response.body?.cancel()
                    throw failure('stream-required')
                }
                const reader = response.body.getReader()
                try {
                    while (!operation.controller.signal.aborted) {
                        const next = await reader.read()
                        if (next.done) break
                        if (operation.controller.signal.aborted) break
                        operation.bytes += next.value.byteLength
                        if (operation.bytes > 4 * 1024 * 1024) throw failure('response-too-large')
                        operation.chunks.push(next.value)
                        operation.wake?.()
                    }
                } finally { await reader.cancel().catch(() => undefined) }
            } catch (error) { operation.error = safeError(error, operation) }
            finally { clearTimeout(timer); operation.done = true; operation.wake?.() }
        })()
    }
    async function readChat(input: AiDesktopRequestReference): Promise<AiDesktopStreamResult> {
        if (!input) throw failure('invalid-request')
        active(input.context)
        if (!identifier(input.requestId)) throw failure('invalid-request')
        const operation = operations.get(input.requestId)
        if (!operation && stoppedRequests.has(input.requestId)) return { chunks: [], done: true, error: { code: 'stopped' } }
        if (!operation || operation.kind !== 'chat' || operation.reading) throw failure('invalid-request')
        operation.reading = true
        try {
            if (!operation.done && !operation.chunks.length) await new Promise<void>(resolve => {
                const timer = setTimeout(() => { operation.wake = undefined; resolve() }, 15000)
                operation.wake = () => { clearTimeout(timer); operation.wake = undefined; resolve() }
            })
            active(input.context)
            const chunks = operation.chunks.splice(0)
            operation.bytes = 0
            if (operation.done) operations.delete(input.requestId)
            return { chunks, done: operation.done, ...(operation.error ? { error: { ...operation.error } } : {}) }
        } finally { operation.reading = false }
    }
    async function stopRequest(input: AiDesktopRequestReference): Promise<void> {
        if (!input) throw failure('invalid-request')
        active(input.context)
        if (!identifier(input.requestId)) throw failure('invalid-request')
        const operation = operations.get(input.requestId)
        if (operation) {
            stopOperation(operation)
            stoppedRequests.add(input.requestId)
            operations.delete(input.requestId)
        }
    }
    return { openSession, closeSession, configureConnection, removeConnection, listModels, startChat, readChat, stopRequest, dispose }
}
