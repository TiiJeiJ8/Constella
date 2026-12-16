import { ref } from 'vue'
import type {
    AiDesktopBridge,
    AiDesktopContext,
    AiDesktopTarget,
    AiDesktopCredentialState
} from '../../types/aiDesktop'
import {
    AiProviderError,
    createWebAiBridge,
    normalizeAiTarget,
    safeAiError
} from './providerNetwork'
import { parseAiCatalogPage, type AiCatalogModel } from './providerCatalog'
import { prepareGeneration, type GenerationModel, type PreparedGeneration } from './request'
import { createDraftStream } from './draftStream'
import { consumeChatStream } from './chatStream'
import { createAiId } from './id'
import type { AiChatTransport } from './workspace'

export interface AiProviderModel {
    id: string
    name: string
    manual: boolean
    everListed: boolean
    enabled: boolean
    available: 'ready' | 'missing' | 'unverified'
    structuredOutput: GenerationModel['structuredOutput']
    capabilityBasis: string
    contextLimit?: number
    contextLimitSource?: 'user' | 'catalog'
    declaredContextLimit?: number
    declaredOutputLimit?: number
    maxOutputTokens: number
    temperature: number
    test?: AiModelTestResult
}
export interface AiModelTestResult {
    state: 'running' | 'passed' | 'failed' | 'stopped'
    reason: string
    elapsedMs: number
}
export interface AiPreparedModelTest {
    readonly id: string
    readonly connectionId: string
    readonly modelId: string
    readonly request: PreparedGeneration
}
export interface AiProviderConnection extends AiDesktopTarget, AiDesktopCredentialState {
    id: string
    name: string
    models: AiProviderModel[]
    version: number
    refreshing: boolean
    catalogState: 'never' | 'pending' | 'complete' | 'unrefreshed' | 'unauthorized' | 'failed'
    lastError: string
}
export interface AiConnectionInput {
    id?: string
    name: string
    baseUrl: string
    catalog?: 'openai' | 'bailian'
    apiKey?: string
    persist?: boolean
}
export interface AiProviderStoreOptions {
    context: AiDesktopContext
    storage?: Pick<Storage, 'getItem' | 'setItem'>
    desktop?: AiDesktopBridge
    fetch?: typeof fetch
}
export const aiProviderPresets = Object.freeze([
    {
        id: 'openai',
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        catalog: 'openai' as const,
        verification: 'unverified'
    },
    {
        id: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com',
        catalog: 'openai' as const,
        verification: 'unverified'
    },
    {
        id: 'bailian',
        name: '阿里云百炼 · 北京 / Alibaba Cloud Bailian · Beijing',
        baseUrl: 'https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
        catalog: 'bailian' as const,
        verification: 'unverified'
    }
])
export const aiModelKey = (connectionId: string, modelId: string) =>
    JSON.stringify([connectionId, modelId])

function newModel(id: string, manual = false): AiProviderModel {
    return {
        id,
        name: id,
        manual,
        everListed: !manual,
        enabled: false,
        available: 'ready',
        structuredOutput: 'prompt',
        capabilityBasis: 'unknown',
        maxOutputTokens: 1024,
        temperature: 0.7
    }
}

export function createAiProviderStore(options: AiProviderStoreOptions) {
    const context = Object.freeze({ ...options.context })
    const bridge = options.desktop || createWebAiBridge(options.fetch)
    const connections = ref<AiProviderConnection[]>([])
    const defaultModelKey = ref<string | null>(null)
    const revision = ref(0)
    const storageError = ref('')
    const storageKey = 'constella.ai.preferences.v1:' + context.scope
    let disposed = false
    let nextVersion = 0
    const catalogEvidence = new Map<string, string>()
    const refreshes = new Map<string, { token: symbol; requestId: string }>()
    const tests = new Map<
        string,
        { prepared: AiPreparedModelTest; consumed: boolean; controller: AbortController | null }
    >()
    const submitted = new WeakSet<PreparedGeneration>()
    const initialization = initialize()
    void initialization
        .then(() => {
            if (disposed || !options.desktop) return
            for (const connection of connections.value) {
                if (connection.hasKey) void refreshModels(connection.id).catch(() => undefined)
            }
        })
        .catch(() => undefined)
    function persist() {
        try {
            options.storage?.setItem(
                storageKey,
                JSON.stringify({
                    connections: connections.value.map((connection) => ({
                        id: connection.id,
                        name: connection.name,
                        baseUrl: connection.baseUrl,
                        catalog: connection.catalog,
                        models: connection.models.map((model) => ({
                            id: model.id,
                            name: model.name,
                            manual: model.manual,
                            everListed: model.everListed,
                            enabled: model.enabled,
                            ...(model.contextLimitSource === 'user'
                                ? { contextLimit: model.contextLimit }
                                : {}),
                            maxOutputTokens: model.maxOutputTokens,
                            temperature: model.temperature
                        }))
                    })),
                    defaultModelKey: defaultModelKey.value
                })
            )
            storageError.value = ''
        } catch {
            storageError.value = 'storage-unavailable'
        }
    }
    async function initialize() {
        await bridge.openSession(context)
        if (disposed) return
        let saved: unknown
        try {
            saved = JSON.parse(options.storage?.getItem(storageKey) || 'null')
        } catch {
            storageError.value = 'storage-unavailable'
            return
        }
        if (!saved || typeof saved !== 'object') return
        const value = saved as { connections?: unknown; defaultModelKey?: unknown }
        if (!Array.isArray(value.connections)) return
        for (const entry of value.connections.slice(0, 100)) {
            if (!entry || typeof entry !== 'object') continue
            const record = entry as Record<string, unknown>
            if (
                typeof record.id !== 'string' ||
                !record.id ||
                record.id.length > 256 ||
                typeof record.baseUrl !== 'string' ||
                connections.value.some((item) => item.id === record.id)
            )
                continue
            let target: AiDesktopTarget
            try {
                target = normalizeAiTarget(
                    record.baseUrl,
                    record.catalog === 'bailian' ? 'bailian' : 'openai'
                )
            } catch {
                continue
            }
            const models: AiProviderModel[] = []
            for (const raw of Array.isArray(record.models) ? record.models.slice(0, 100_000) : []) {
                if (
                    !raw ||
                    typeof raw !== 'object' ||
                    typeof raw.id !== 'string' ||
                    !raw.id.trim() ||
                    raw.id.length > 256 ||
                    /[\x00-\x1f]/.test(raw.id) ||
                    models.some((model) => model.id === raw.id)
                )
                    continue
                const model = newModel(raw.id, raw.manual === true)
                model.enabled = raw.enabled === true
                model.everListed = raw.everListed === true
                model.available = model.everListed
                    ? 'unverified'
                    : model.manual
                      ? 'ready'
                      : 'unverified'
                if (typeof raw.name === 'string') model.name = raw.name.slice(0, 256)
                if (Number.isSafeInteger(raw.contextLimit) && raw.contextLimit > 0) {
                    model.contextLimit = raw.contextLimit
                    model.contextLimitSource = 'user'
                }
                if (
                    Number.isSafeInteger(raw.maxOutputTokens) &&
                    raw.maxOutputTokens > 0 &&
                    raw.maxOutputTokens <= 1_000_000
                )
                    model.maxOutputTokens = raw.maxOutputTokens
                if (
                    typeof raw.temperature === 'number' &&
                    Number.isFinite(raw.temperature) &&
                    raw.temperature >= 0 &&
                    raw.temperature <= 2
                )
                    model.temperature = raw.temperature
                models.push(model)
            }
            let credential: AiDesktopCredentialState
            try {
                credential = await bridge.configureConnection({
                    context,
                    connectionId: record.id,
                    target
                })
            } catch {
                credential = {
                    hasKey: false,
                    credentialRevision: createAiId(),
                    persistence: 'locked'
                }
            }
            if (disposed) return
            connections.value.push({
                id: record.id,
                name:
                    typeof record.name === 'string'
                        ? record.name.slice(0, 256)
                        : new URL(target.baseUrl).hostname,
                ...target,
                ...credential,
                models,
                version: ++nextVersion,
                refreshing: false,
                catalogState: 'pending',
                lastError: ''
            })
        }
        if (typeof value.defaultModelKey === 'string') defaultModelKey.value = value.defaultModelKey
        revision.value++
    }
    function changed(connection: AiProviderConnection) {
        connection.version = ++nextVersion
        revision.value++
        persist()
    }
    async function ready() {
        await initialization
    }
    async function refreshModels(id: string) {
        await ready()
        const connection = connections.value.find((item) => item.id === id)
        if (!connection || disposed || !connection.hasKey) return
        const previous = refreshes.get(id)
        if (previous)
            void bridge
                .stopRequest({ context, requestId: previous.requestId })
                .catch(() => undefined)
        const token = Symbol()
        const credentialRevision = connection.credentialRevision
        const current = () =>
            !disposed &&
            refreshes.get(id)?.token === token &&
            connection.credentialRevision === credentialRevision &&
            connections.value.some((item) => item.id === id)
        connection.refreshing = true
        const discovered = new Map<string, AiCatalogModel>()
        let cursor: { page?: number; after?: string } =
            connection.catalog === 'bailian' ? { page: 1 } : {}
        const cursors = new Set<string>()
        let total: number | undefined
        try {
            for (let count = 0; count < 500; count++) {
                const key = JSON.stringify(cursor)
                if (cursors.has(key)) throw new AiProviderError('upstream-error')
                cursors.add(key)
                const requestId = createAiId()
                refreshes.set(id, { token, requestId })
                const result = await bridge.listModels({
                    context,
                    connectionId: id,
                    credentialRevision,
                    requestId,
                    ...cursor
                })
                if (!current()) return
                if (!result.ok)
                    throw new AiProviderError(
                        result.error?.code || 'upstream-error',
                        result.status || undefined
                    )
                const parsed = parseAiCatalogPage(
                    result.data,
                    connection,
                    cursor.page || 1,
                    discovered.size
                )
                if (total !== undefined && parsed.total !== total)
                    throw new AiProviderError('upstream-error')
                total = parsed.total
                for (const model of parsed.models) {
                    if (discovered.has(model.id)) throw new AiProviderError('upstream-error')
                    discovered.set(model.id, model)
                }
                if (!parsed.next) {
                    for (const item of discovered.values()) {
                        const previousModel = connection.models.find(
                            (model) => model.id === item.id
                        )
                        const model = previousModel || newModel(item.id)
                        model.name = item.name
                        model.everListed = true
                        model.available = 'ready'
                        model.structuredOutput = item.structuredOutput
                        model.capabilityBasis = item.capabilityBasis
                        model.declaredContextLimit = item.contextLimit
                        model.declaredOutputLimit = item.maxOutputTokens
                        if (model.contextLimitSource !== 'user') {
                            model.contextLimit = item.contextLimit
                            model.contextLimitSource = item.contextLimit ? 'catalog' : undefined
                        }
                        if (item.maxOutputTokens)
                            model.maxOutputTokens = Math.min(
                                model.maxOutputTokens,
                                item.maxOutputTokens
                            )
                        if (!previousModel) connection.models.push(model)
                    }
                    for (const model of connection.models)
                        if (model.everListed && !discovered.has(model.id))
                            model.available = 'missing'
                    catalogEvidence.set(id, credentialRevision)
                    connection.catalogState = 'complete'
                    connection.lastError = ''
                    changed(connection)
                    return
                }
                cursor = parsed.next
            }
            throw new AiProviderError('response-too-large')
        } catch (error) {
            if (!current()) return
            const safe = safeAiError(error)
            connection.lastError = safe.code
            connection.catalogState =
                safe.code === 'unauthorized'
                    ? 'unauthorized'
                    : catalogEvidence.get(id) === credentialRevision
                      ? 'unrefreshed'
                      : 'failed'
            changed(connection)
        } finally {
            if (current()) {
                connection.refreshing = false
                refreshes.delete(id)
            }
        }
    }
    async function saveConnection(input: AiConnectionInput): Promise<string> {
        await ready()
        if (disposed) throw Error('session-ended')
        const target = normalizeAiTarget(input.baseUrl, input.catalog)
        const previous = connections.value.find((item) => item.id === input.id)
        const sameTarget =
            previous && previous.baseUrl === target.baseUrl && previous.catalog === target.catalog
        const id = sameTarget ? previous.id : createAiId()
        const credential = await bridge.configureConnection({
            context,
            connectionId: id,
            target,
            ...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
            persist: input.persist
        })
        if (disposed) throw Error('session-ended')
        const connection: AiProviderConnection = sameTarget
            ? previous
            : {
                  id,
                  name: input.name.trim(),
                  ...target,
                  ...credential,
                  models: [],
                  version: 0,
                  refreshing: false,
                  catalogState: 'never',
                  lastError: ''
              }
        if (sameTarget && connection.credentialRevision !== credential.credentialRevision) {
            catalogEvidence.delete(id)
            const pending = refreshes.get(id)
            if (pending) {
                refreshes.delete(id)
                void bridge
                    .stopRequest({ context, requestId: pending.requestId })
                    .catch(() => undefined)
            }
            connection.catalogState = 'pending'
            for (const model of connection.models) {
                if (model.everListed) model.available = 'unverified'
                model.structuredOutput = 'prompt'
                model.capabilityBasis = 'unknown'
                model.test = undefined
                model.declaredContextLimit = undefined
                model.declaredOutputLimit = undefined
                if (model.contextLimitSource === 'catalog') model.contextLimit = undefined
            }
        }
        Object.assign(connection, credential, {
            name: input.name.trim() || new URL(target.baseUrl).hostname
        })
        if (!sameTarget) connections.value.push(connection)
        changed(connection)
        await refreshModels(id)
        return id
    }
    function findModel(connectionId: string, modelId: string) {
        const connection = connections.value.find((item) => item.id === connectionId)
        const model = connection?.models.find((item) => item.id === modelId)
        if (!connection || !model || disposed) throw Error('invalid-request')
        return { connection, model }
    }
    function addManualModel(connectionId: string, modelId: string) {
        const connection = connections.value.find((item) => item.id === connectionId)
        const cleanId = modelId.trim()
        if (
            !connection ||
            disposed ||
            !cleanId ||
            cleanId.length > 256 ||
            /[\x00-\x1f]/.test(cleanId)
        )
            throw Error('invalid-request')
        const model = connection.models.find((item) => item.id === cleanId)
        if (model) model.manual = true
        else connection.models.push(newModel(cleanId, true))
        changed(connection)
    }
    function setEnabled(connectionId: string, modelId: string, enabled: boolean) {
        const { connection, model } = findModel(connectionId, modelId)
        model.enabled = enabled
        changed(connection)
    }
    function setDefaultModel(connectionId: string, modelId: string) {
        const { connection, model } = findModel(connectionId, modelId)
        if (!model.enabled) throw Error('invalid-request')
        defaultModelKey.value = aiModelKey(connectionId, modelId)
        changed(connection)
    }
    function updateModel(
        connectionId: string,
        modelId: string,
        input: { contextLimit?: number; maxOutputTokens?: number; temperature?: number }
    ) {
        const { connection, model } = findModel(connectionId, modelId)
        if (
            'contextLimit' in input &&
            input.contextLimit !== undefined &&
            (!Number.isSafeInteger(input.contextLimit) ||
                input.contextLimit < 1 ||
                input.contextLimit > 100_000_000)
        )
            throw Error('invalid-request')
        if (
            input.contextLimit !== undefined &&
            model.declaredContextLimit !== undefined &&
            input.contextLimit > model.declaredContextLimit
        )
            throw Error('invalid-request')
        if (
            input.maxOutputTokens !== undefined &&
            (!Number.isSafeInteger(input.maxOutputTokens) ||
                input.maxOutputTokens < 1 ||
                input.maxOutputTokens > 1_000_000)
        )
            throw Error('invalid-request')
        if (
            input.maxOutputTokens !== undefined &&
            model.declaredOutputLimit !== undefined &&
            input.maxOutputTokens > model.declaredOutputLimit
        )
            throw Error('invalid-request')
        if (
            input.temperature !== undefined &&
            (!Number.isFinite(input.temperature) || input.temperature < 0 || input.temperature > 2)
        )
            throw Error('invalid-request')
        if ('contextLimit' in input) {
            model.contextLimit = input.contextLimit
            model.contextLimitSource = input.contextLimit === undefined ? undefined : 'user'
        }
        if (input.maxOutputTokens !== undefined) model.maxOutputTokens = input.maxOutputTokens
        if (input.temperature !== undefined) model.temperature = input.temperature
        changed(connection)
    }
    async function removeConnection(id: string) {
        if (disposed) return
        const pending = refreshes.get(id)
        refreshes.delete(id)
        catalogEvidence.delete(id)
        if (pending)
            void bridge
                .stopRequest({ context, requestId: pending.requestId })
                .catch(() => undefined)
        await bridge.removeConnection({ context, connectionId: id })
        if (disposed) return
        connections.value = connections.value.filter((item) => item.id !== id)
        revision.value++
        persist()
    }
    function modelReason(connection: AiProviderConnection, model: AiProviderModel): string {
        if (disposed) return 'session-ended'
        if (!connection.hasKey) return 'credentials-unavailable'
        if (connection.catalogState === 'unauthorized') return 'unauthorized'
        if (!model.enabled) return 'model-disabled'
        if (model.available !== 'ready')
            return model.available === 'missing' ? 'model-missing' : 'model-unverified'
        return ''
    }
    function generationModel(
        connection: AiProviderConnection,
        model: AiProviderModel
    ): GenerationModel {
        const contextLimit =
            model.contextLimit && model.declaredContextLimit
                ? Math.min(model.contextLimit, model.declaredContextLimit)
                : model.contextLimit || model.declaredContextLimit
        return {
            connectionId: connection.id,
            name: connection.name,
            url: connection.baseUrl + '/chat/completions',
            model: model.id,
            structuredOutput: model.structuredOutput,
            maxOutputTokens: model.declaredOutputLimit
                ? Math.min(model.maxOutputTokens, model.declaredOutputLimit)
                : model.maxOutputTokens,
            temperature: model.temperature,
            ...(contextLimit ? { contextLimit } : {}),
            version: connection.version,
            ...{ credentialRevision: connection.credentialRevision, sessionId: context.sessionId }
        }
    }
    function enabledModels() {
        return connections.value.flatMap((connection) =>
            connection.models
                .filter((model) => model.enabled)
                .map((model) => ({
                    key: aiModelKey(connection.id, model.id),
                    label: connection.name + ' / ' + model.id,
                    model: modelReason(connection, model)
                        ? null
                        : generationModel(connection, model),
                    reason: modelReason(connection, model)
                }))
        )
    }
    function resolveModel(key: string): GenerationModel | null {
        return enabledModels().find((entry) => entry.key === key)?.model || null
    }
    function isCurrent(target: GenerationModel): boolean {
        const current = resolveModel(aiModelKey(target.connectionId, target.model))
        return current !== null && JSON.stringify(current) === JSON.stringify(target)
    }
    function testCurrent(target: GenerationModel): boolean {
        const connection = connections.value.find((item) => item.id === target.connectionId)
        const model = connection?.models.find((item) => item.id === target.model)
        return (
            !disposed &&
            Boolean(
                connection?.hasKey &&
                    model?.available === 'ready' &&
                    connection.catalogState !== 'unauthorized' &&
                    JSON.stringify(generationModel(connection, model)) === JSON.stringify(target)
            )
        )
    }
    async function* streamPrepared(
        request: PreparedGeneration,
        signal: AbortSignal,
        testing = false,
        onError?: (reason: string) => void
    ): AsyncIterable<Uint8Array> {
        if (signal.aborted) throw new AiProviderError('stopped')
        if (submitted.has(request)) throw new AiProviderError('request-consumed')
        if (!(testing ? testCurrent(request.target) : isCurrent(request.target)))
            throw new AiProviderError('connection-changed')
        submitted.add(request)
        const requestId = createAiId()
        const abort = () => {
            void bridge.stopRequest({ context, requestId }).catch(() => undefined)
        }
        signal.addEventListener('abort', abort, { once: true })
        try {
            const connection = connections.value.find(
                (item) => item.id === request.target.connectionId
            )!
            await bridge.startChat({
                context,
                connectionId: connection.id,
                credentialRevision: connection.credentialRevision,
                requestId,
                body: request.body
            })
            if (signal.aborted || disposed) return
            while (!signal.aborted && !disposed) {
                const result = await bridge.readChat({ context, requestId })
                if (signal.aborted || disposed) return
                for (const chunk of result.chunks) {
                    if (signal.aborted || disposed) return
                    yield new Uint8Array(chunk)
                }
                if (result.error) throw new AiProviderError(result.error.code, result.error.status)
                if (result.done) return
            }
        } catch (error) {
            const safe = safeAiError(error)
            onError?.(safe.code)
            const connection = connections.value.find(
                (item) => item.id === request.target.connectionId
            )
            if (
                !disposed &&
                connection &&
                connection.credentialRevision ===
                    (request.target as GenerationModel & { credentialRevision?: string })
                        .credentialRevision
            ) {
                connection.lastError = safe.code
                if (safe.code === 'unauthorized') {
                    connection.catalogState = 'unauthorized'
                    changed(connection)
                }
            }
            if (signal.aborted || disposed || safe.code === 'stopped') return
            if (safe.code === 'network-error' || safe.code === 'timeout')
                throw new AiProviderError(safe.code)
            yield new TextEncoder().encode(
                'data: ' +
                    JSON.stringify({
                        error: {
                            code: safe.code,
                            status: safe.status || (safe.code === 'unauthorized' ? 401 : 400)
                        }
                    }) +
                    '\n\n'
            )
        } finally {
            signal.removeEventListener('abort', abort)
            await bridge.stopRequest({ context, requestId }).catch(() => undefined)
        }
    }
    const transport: AiChatTransport = {
        stream: (request, signal) => streamPrepared(request, signal)
    }
    function prepareTest(connectionId: string, modelId: string): AiPreparedModelTest {
        const { connection, model } = findModel(connectionId, modelId)
        const target = generationModel(connection, model)
        if (!testCurrent(target)) throw Error('credentials-unavailable')
        const request = prepareGeneration(
            {
                task: 'This is a connection protocol test. Return exactly one JSON object with only body equal to the string OK.',
                format: 'text',
                materials: [
                    {
                        ref: 1,
                        text: 'Synthetic test input. Reply with OK inside the required JSON body field.'
                    }
                ],
                relations: []
            },
            target
        )
        const prepared = Object.freeze({
            id: createAiId(),
            connectionId,
            modelId,
            request
        })
        tests.set(prepared.id, { prepared, consumed: false, controller: null })
        return prepared
    }
    async function confirmTest(id: string): Promise<AiModelTestResult> {
        const entry = tests.get(id)
        const failure = (reason: string): AiModelTestResult => ({
            state: 'failed',
            reason,
            elapsedMs: 0
        })
        if (!entry || entry.consumed || disposed)
            return failure(disposed ? 'session-ended' : 'request-consumed')
        entry.consumed = true
        const { prepared } = entry
        if (!testCurrent(prepared.request.target)) return failure('connection-changed')
        if ([...tests.values()].some((test) => test !== entry && test.controller !== null))
            return failure('test-running')
        const { connection, model } = findModel(prepared.connectionId, prepared.modelId)
        const controller = new AbortController()
        entry.controller = controller
        model.test = { state: 'running', reason: '', elapsedMs: 0 }
        const pendingResult = model.test
        const start = performance.now()
        let networkError = ''
        const draft = createDraftStream('text')
        const snapshot = await consumeChatStream(
            streamPrepared(prepared.request, controller.signal, true, (reason) => {
                networkError = reason
            }),
            draft,
            controller.signal
        )
        const stopped = controller.signal.aborted
        const passed =
            !networkError &&
            !stopped &&
            snapshot.status === 'complete' &&
            snapshot.objectComplete &&
            !snapshot.transportIncomplete &&
            snapshot.displayText === 'OK'
        const stale = !testCurrent(prepared.request.target) && !networkError && !stopped
        const result: AiModelTestResult = {
            state: stopped ? 'stopped' : passed && !stale ? 'passed' : 'failed',
            reason: stopped
                ? 'stopped'
                : stale
                  ? 'connection-changed'
                  : passed
                    ? ''
                    : networkError ||
                      (snapshot.status === 'complete' && snapshot.objectComplete
                          ? 'unexpected-body'
                          : snapshot.status),
            elapsedMs: Math.round(performance.now() - start)
        }
        entry.controller = null
        if (
            !disposed &&
            connections.value.some((item) => item.id === connection.id) &&
            model.test === pendingResult
        )
            model.test = result
        return result
    }
    function stopTest(id: string) {
        const entry = tests.get(id)
        if (!entry) return
        entry.consumed = true
        entry.controller?.abort()
    }
    function dispose() {
        disposed = true
        for (const test of tests.values()) test.controller?.abort()
        tests.clear()
        connections.value = []
        defaultModelKey.value = null
        revision.value++
        void bridge.closeSession(context).catch(() => undefined)
    }
    return {
        connections,
        defaultModelKey,
        revision,
        storageError,
        ready,
        saveConnection,
        removeConnection,
        refreshModels,
        addManualModel,
        setEnabled,
        setDefaultModel,
        updateModel,
        enabledModels,
        resolveModel,
        isCurrent,
        transport,
        prepareTest,
        confirmTest,
        stopTest,
        dispose
    }
}
