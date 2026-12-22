import type {
    AiDesktopBridge,
    AiDesktopContext,
    AiDesktopError,
    AiDesktopErrorCode,
    AiDesktopTarget
} from '../../types/aiDesktop'
import { createAiId } from './id'

export function normalizeAiTarget(
    baseUrl: string,
    catalog: 'openai' | 'bailian' = 'openai'
): AiDesktopTarget {
    if (
        typeof baseUrl !== 'string' ||
        baseUrl.trim().length > 2048 ||
        !['openai', 'bailian'].includes(catalog) ||
        /[\\\u0000-\u0020\u007f]|%(?:2e|2f|5c|00)/i.test(baseUrl.trim())
    )
        throw Error('invalid-request')
    let url: URL
    try {
        url = new URL(baseUrl.trim())
    } catch {
        throw Error('invalid-request')
    }
    if (
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !['https:', 'http:'].includes(url.protocol)
    )
        throw Error('invalid-request')
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
        throw Error('invalid-request')
    const normalized = url.href.replace(/\/+$/, '')
    if (catalog === 'bailian' && !url.pathname.replace(/\/+$/, '').endsWith('/compatible-mode/v1'))
        throw Error('invalid-request')
    return { baseUrl: normalized, catalog }
}

export function aiModelsUrl(target: AiDesktopTarget, page?: number, after?: string): string {
    const url =
        target.catalog === 'bailian'
            ? new URL('/api/v1/models', target.baseUrl)
            : new URL(target.baseUrl + '/models')
    if (page !== undefined)
        url.searchParams.set(target.catalog === 'bailian' ? 'page_no' : 'page', String(page))
    if (after) url.searchParams.set('after', after)
    return url.href
}

export class AiProviderError extends Error {
    readonly code: AiDesktopErrorCode
    readonly status?: number
    constructor(code: AiDesktopErrorCode, status?: number) {
        super(code)
        this.name = 'AiProviderError'
        this.code = code
        this.status = status
    }
}

export function safeAiError(error: unknown): AiDesktopError {
    if (error instanceof AiProviderError)
        return { code: error.code, ...(error.status ? { status: error.status } : {}) }
    const known = [
        'invalid-request',
        'session-ended',
        'connection-changed',
        'credentials-unavailable',
        'storage-unavailable',
        'network-error',
        'timeout',
        'unauthorized',
        'upstream-error',
        'reasoning-effort-rejected',
        'redirect-refused',
        'stream-required',
        'response-too-large',
        'request-consumed',
        'stopped'
    ] as const
    const message = error instanceof Error ? error.message : ''
    const code =
        known.find((value) => message === value || message.endsWith(': ' + value)) ||
        'network-error'
    return { code }
}

export function createWebAiBridge(fetcher: typeof fetch = globalThis.fetch): AiDesktopBridge {
    interface Credential {
        target: AiDesktopTarget
        key: string
        revision: string
    }
    interface Operation {
        controller: AbortController
        reader?: ReadableStreamDefaultReader<Uint8Array>
        timer: ReturnType<typeof setTimeout>
    }
    let active: AiDesktopContext | null = null
    const credentials = new Map<string, Credential>()
    const operations = new Map<string, Operation>()
    const consumed = new Set<string>()
    const id = createAiId
    function assertSession(context: AiDesktopContext) {
        if (!active || context.scope !== active.scope || context.sessionId !== active.sessionId)
            throw new AiProviderError('session-ended')
    }
    function credential(context: AiDesktopContext, connectionId: string, revision: string) {
        assertSession(context)
        const value = credentials.get(connectionId)
        if (!value?.key) throw new AiProviderError('credentials-unavailable')
        if (value.revision !== revision) throw new AiProviderError('connection-changed')
        return value
    }
    function begin(requestId: string, timeoutMs = 180_000): Operation {
        if (!requestId || consumed.has(requestId)) throw new AiProviderError('request-consumed')
        consumed.add(requestId)
        const controller = new AbortController()
        const operation = {
            controller,
            timer: setTimeout(() => controller.abort('timeout'), timeoutMs)
        }
        operations.set(requestId, operation)
        return operation
    }
    function finish(requestId: string) {
        const operation = operations.get(requestId)
        if (operation) clearTimeout(operation.timer)
        operations.delete(requestId)
    }
    function abortError(operation: Operation): AiProviderError {
        return new AiProviderError(
            operation.controller.signal.reason === 'timeout'
                ? 'timeout'
                : operation.controller.signal.aborted
                  ? 'stopped'
                  : 'network-error'
        )
    }
    async function send(url: string, value: Credential, operation: Operation, body?: string) {
        try {
            const response = await fetcher(url, {
                method: body === undefined ? 'GET' : 'POST',
                credentials: 'omit',
                redirect: 'manual',
                referrerPolicy: 'no-referrer',
                cache: 'no-store',
                signal: operation.controller.signal,
                headers: {
                    Authorization: 'Bearer ' + value.key,
                    ...(body === undefined
                        ? {}
                        : { 'Content-Type': 'application/json', Accept: 'text/event-stream' })
                },
                ...(body === undefined ? {} : { body })
            })
            if (
                response.type === 'opaqueredirect' ||
                (response.status >= 300 && response.status < 400)
            ) {
                await response.body?.cancel().catch(() => undefined)
                throw new AiProviderError('redirect-refused', response.status || undefined)
            }
            if (!response.ok) {
                await response.body?.cancel().catch(() => undefined)
                let selectedReasoning = false
                if (body !== undefined && (response.status === 400 || response.status === 422)) {
                    try {
                        selectedReasoning = Boolean(
                            (JSON.parse(body) as Record<string, unknown>).reasoning_effort,
                        )
                    } catch {
                        selectedReasoning = false
                    }
                }
                throw new AiProviderError(
                    selectedReasoning
                        ? 'reasoning-effort-rejected'
                        : response.status === 401 || response.status === 403
                        ? 'unauthorized'
                        : 'upstream-error',
                    response.status
                )
            }
            return response
        } catch (error) {
            if (error instanceof AiProviderError) throw error
            throw abortError(operation)
        }
    }
    async function limitedText(response: Response): Promise<string> {
        const reader = response.body?.getReader()
        if (!reader) throw new AiProviderError('upstream-error')
        let bytes = 0,
            text = ''
        const decoder = new TextDecoder('utf-8', { fatal: true })
        try {
            for (;;) {
                const item = await reader.read()
                if (item.done) return text + decoder.decode()
                bytes += item.value.byteLength
                if (bytes > 4 * 1024 * 1024) throw new AiProviderError('response-too-large')
                text += decoder.decode(item.value, { stream: true })
            }
        } finally {
            await reader.cancel().catch(() => undefined)
        }
    }
    return {
        async openSession(context) {
            if (active?.scope === context.scope && active.sessionId === context.sessionId) return
            for (const operation of operations.values()) {
                operation.controller.abort()
                clearTimeout(operation.timer)
            }
            operations.clear()
            credentials.clear()
            consumed.clear()
            active = { ...context }
        },
        async closeSession(context) {
            if (active?.scope !== context.scope || active.sessionId !== context.sessionId) return
            for (const operation of operations.values()) {
                operation.controller.abort()
                clearTimeout(operation.timer)
                void operation.reader?.cancel().catch(() => undefined)
            }
            operations.clear()
            credentials.clear()
            consumed.clear()
            active = null
        },
        async configureConnection(input) {
            assertSession(input.context)
            const target = normalizeAiTarget(input.target.baseUrl, input.target.catalog)
            const previous = credentials.get(input.connectionId)
            if (previous && JSON.stringify(previous.target) !== JSON.stringify(target))
                throw new AiProviderError('connection-changed')
            if (input.apiKey !== undefined && (!input.apiKey.trim() || /[\r\n]/.test(input.apiKey)))
                throw new AiProviderError('invalid-request')
            const key = input.removeKey
                ? ''
                : input.apiKey === undefined
                  ? previous?.key || ''
                  : input.apiKey.trim()
            const revision =
                input.apiKey !== undefined || input.removeKey || !previous
                    ? id()
                    : previous.revision
            credentials.set(input.connectionId, { target, key, revision })
            return {
                hasKey: Boolean(key),
                credentialRevision: revision,
                persistence: key ? 'session' : 'none'
            }
        },
        async removeConnection(input) {
            assertSession(input.context)
            credentials.delete(input.connectionId)
        },
        async listModels(input) {
            const value = credential(input.context, input.connectionId, input.credentialRevision)
            const operation = begin(input.requestId, 20_000)
            try {
                const response = await send(
                    aiModelsUrl(value.target, input.page, input.after),
                    value,
                    operation
                )
                const text = await limitedText(response)
                let data: unknown
                const redact = (input: unknown, depth = 0): unknown => {
                    if (depth > 32) throw new AiProviderError('upstream-error')
                    if (typeof input === 'string') return input.split(value.key).join('[redacted]')
                    if (Array.isArray(input)) return input.map((item) => redact(item, depth + 1))
                    if (input && typeof input === 'object')
                        return Object.fromEntries(
                            Object.entries(input).map(([key, item]) => [
                                key.split(value.key).join('[redacted]'),
                                redact(item, depth + 1)
                            ])
                        )
                    return input
                }
                try {
                    data = redact(JSON.parse(text))
                } catch {
                    throw new AiProviderError('upstream-error')
                }
                return { ok: true, status: response.status, data }
            } catch (error) {
                const safe = safeAiError(error)
                return { ok: false, status: safe.status || 0, error: safe }
            } finally {
                finish(input.requestId)
            }
        },
        async startChat(input) {
            const value = credential(input.context, input.connectionId, input.credentialRevision)
            if (new TextEncoder().encode(input.body).byteLength > 4 * 1024 * 1024)
                throw new AiProviderError('invalid-request')
            let body: Record<string, unknown>
            try {
                body = JSON.parse(input.body)
            } catch {
                throw new AiProviderError('invalid-request')
            }
            if (
                !body ||
                body.stream !== true ||
                typeof body.model !== 'string' ||
                !Array.isArray(body.messages)
            )
                throw new AiProviderError('invalid-request')
            const operation = begin(input.requestId)
            try {
                const response = await send(
                    value.target.baseUrl + '/chat/completions',
                    value,
                    operation,
                    input.body
                )
                if (
                    !response.headers
                        .get('content-type')
                        ?.toLowerCase()
                        .includes('text/event-stream') ||
                    !response.body
                ) {
                    await response.body?.cancel().catch(() => undefined)
                    throw new AiProviderError('stream-required')
                }
                operation.reader = response.body.getReader()
            } catch (error) {
                finish(input.requestId)
                throw error
            }
        },
        async readChat(input) {
            assertSession(input.context)
            const operation = operations.get(input.requestId)
            if (!operation?.reader) return { chunks: [], done: true, error: { code: 'stopped' } }
            try {
                const next = await operation.reader.read()
                if (next.done) {
                    finish(input.requestId)
                    return { chunks: [], done: true }
                }
                return { chunks: [next.value], done: false }
            } catch {
                const error = safeAiError(abortError(operation))
                finish(input.requestId)
                return { chunks: [], done: true, error }
            }
        },
        async stopRequest(input) {
            assertSession(input.context)
            const operation = operations.get(input.requestId)
            if (!operation) return
            operation.controller.abort('stopped')
            void operation.reader?.cancel().catch(() => undefined)
            finish(input.requestId)
        }
    }
}
