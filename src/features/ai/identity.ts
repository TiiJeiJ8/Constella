import { readonly, shallowRef } from 'vue'
import { apiService } from '@/services/api'
import { getAccessToken, getUserId } from '@/utils/storage'

export interface AiIdentity {
    serviceId: string
    userId: string
    scope: string
    sessionId: string
    serverUrl: string
}
export type AiIdentityStatus = 'unverified' | 'checking' | 'ready' | 'expired' | 'unsupported' | 'error'
export interface AiAuthSnapshot { serverUrl: string; userId: string; authenticated: boolean }
interface IdentityResponse { success: boolean; code?: number; data?: { serviceId: string; userId: string } }
export interface AiIdentityOptions {
    readAuth: () => AiAuthSnapshot
    readIdentity: () => Promise<IdentityResponse>
    events?: EventTarget
    autoVerify?: boolean
}
function createSessionId(): string {
    return globalThis.crypto?.randomUUID?.() || `session-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function createAiIdentityManager(options: AiIdentityOptions) {
    const current = shallowRef<AiIdentity | null>(null)
    const previous = shallowRef<AiIdentity | null>(null)
    const status = shallowRef<AiIdentityStatus>('unverified')
    let sessionId = createSessionId()
    let revision = 0
    let disposed = false
    let pending: { key: string; promise: Promise<AiIdentity | null> } | null = null
    const authKey = (auth: AiAuthSnapshot) => JSON.stringify([auth.serverUrl, auth.userId, auth.authenticated])

    function invalidate(next: AiIdentityStatus, preservePrevious: boolean) {
        revision++
        sessionId = createSessionId()
        pending = null
        previous.value = preservePrevious ? current.value || previous.value : null
        status.value = next
        current.value = null
    }
    function clearAiIdentity() { invalidate('unverified', false) }
    function expireAiIdentity() { invalidate('expired', true) }

    async function ensureAiIdentity(settings: { force?: boolean } = {}): Promise<AiIdentity | null> {
        if (disposed) return null
        const auth = options.readAuth()
        if (!auth.authenticated || !auth.serverUrl || !auth.userId) {
            if (status.value !== 'expired') clearAiIdentity()
            return null
        }
        if (current.value && (current.value.serverUrl !== auth.serverUrl || current.value.userId !== auth.userId)) clearAiIdentity()
        if (!settings.force && current.value && status.value === 'ready') return current.value
        const key = authKey(auth)
        if (!settings.force && pending?.key === key) return pending.promise
        const version = ++revision
        const preceding = current.value || previous.value
        if (settings.force) sessionId = createSessionId()
        if (current.value) previous.value = current.value
        status.value = 'checking'
        current.value = null
        const promise = (async () => {
            try {
                const result = await options.readIdentity()
                if (disposed || revision !== version || authKey(options.readAuth()) !== key) return null
                if (!result.success) {
                    if (result.code === 401) expireAiIdentity()
                    else status.value = result.code === 404 || result.code === 405 ? 'unsupported' : 'error'
                    return null
                }
                const identity = result.data
                if (!identity || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identity.serviceId) || identity.userId !== auth.userId) {
                    status.value = 'unsupported'
                    return null
                }
                const scope = JSON.stringify([identity.serviceId, identity.userId])
                if (preceding && preceding.scope !== scope) {
                    sessionId = createSessionId()
                    previous.value = null
                }
                current.value = Object.freeze({ ...identity, scope, sessionId, serverUrl: auth.serverUrl })
                status.value = 'ready'
                return current.value
            } catch {
                if (revision === version && !disposed) status.value = 'error'
                return null
            } finally {
                if (revision === version) pending = null
            }
        })()
        pending = { key, promise }
        return promise
    }
    const established = () => {
        invalidate('unverified', status.value === 'expired' || Boolean(previous.value))
        if (options.autoVerify) void ensureAiIdentity()
    }
    const listeners: [string, () => void][] = [
        ['auth-cleared', clearAiIdentity], ['auth-expired', expireAiIdentity],
        ['auth-established', established], ['api-service-changed', clearAiIdentity]
    ]
    for (const [name, handler] of listeners) options.events?.addEventListener(name, handler)
    return {
        currentAiIdentity: readonly(current),
        previousAiIdentity: readonly(previous),
        aiIdentityStatus: readonly(status),
        ensureAiIdentity, expireAiIdentity, clearAiIdentity,
        dispose() {
            disposed = true
            clearAiIdentity()
            for (const [name, handler] of listeners) options.events?.removeEventListener(name, handler)
        }
    }
}

const identityManager = createAiIdentityManager({
    readAuth: () => ({ serverUrl: apiService.getBaseUrl(), userId: getUserId(), authenticated: Boolean(getAccessToken()) }),
    readIdentity: () => apiService.getAuthenticatedIdentity(),
    events: typeof window === 'undefined' ? undefined : window,
    autoVerify: true
})
export const { currentAiIdentity, previousAiIdentity, aiIdentityStatus, ensureAiIdentity, expireAiIdentity, clearAiIdentity } = identityManager
