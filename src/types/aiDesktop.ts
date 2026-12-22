export interface AiDesktopContext {
    scope: string
    sessionId: string
}

export interface AiDesktopTarget {
    baseUrl: string
    catalog: 'openai' | 'bailian'
}

export type AiDesktopErrorCode =
    | 'invalid-request'
    | 'session-ended'
    | 'connection-changed'
    | 'credentials-unavailable'
    | 'storage-unavailable'
    | 'network-error'
    | 'timeout'
    | 'unauthorized'
    | 'upstream-error'
    | 'reasoning-effort-rejected'
    | 'redirect-refused'
    | 'stream-required'
    | 'response-too-large'
    | 'request-consumed'
    | 'stopped'

export interface AiDesktopError {
    code: AiDesktopErrorCode
    status?: number
}

export interface AiDesktopCredentialState {
    hasKey: boolean
    credentialRevision: string
    persistence: 'secure' | 'session' | 'locked' | 'none'
}

export interface AiDesktopConnectionInput {
    context: AiDesktopContext
    connectionId: string
    target: AiDesktopTarget
    apiKey?: string
    persist?: boolean
    removeKey?: boolean
}

export interface AiDesktopRequest {
    context: AiDesktopContext
    connectionId: string
    credentialRevision: string
    requestId: string
}

export interface AiDesktopModelsRequest extends AiDesktopRequest {
    page?: number
    after?: string
}

export interface AiDesktopModelsResult {
    ok: boolean
    status: number
    data?: unknown
    error?: AiDesktopError
}

export interface AiDesktopChatRequest extends AiDesktopRequest {
    body: string
}

export interface AiDesktopRequestReference {
    context: AiDesktopContext
    requestId: string
}

export interface AiDesktopStreamResult {
    chunks: Uint8Array[]
    done: boolean
    error?: AiDesktopError
}

export interface AiDesktopBridge {
    openSession(context: AiDesktopContext): Promise<void>
    closeSession(context: AiDesktopContext): Promise<void>
    configureConnection(input: AiDesktopConnectionInput): Promise<AiDesktopCredentialState>
    removeConnection(input: { context: AiDesktopContext; connectionId: string }): Promise<void>
    listModels(input: AiDesktopModelsRequest): Promise<AiDesktopModelsResult>
    startChat(input: AiDesktopChatRequest): Promise<void>
    readChat(input: AiDesktopRequestReference): Promise<AiDesktopStreamResult>
    stopRequest(input: AiDesktopRequestReference): Promise<void>
}
