import { computed, readonly, ref, shallowRef, watch } from 'vue'
import { currentAiIdentity, aiIdentityStatus, ensureAiIdentity } from './identity'
import { createAiProviderStore } from './providers'
import { createAiTemplateLibrary, getAiPersistentTemplates, type AiTemplateLibrary } from './templates'
import { aiRoomSessions } from './roomSessions'
import type { AiChatTransport, AiWorkspaceModelSource } from './workspace'

export type AiProviderStore = ReturnType<typeof createAiProviderStore>
const providers = shallowRef<AiProviderStore | null>(null)
const ready = ref(false)
const error = ref('')
const noTemplates = createAiTemplateLibrary(false)
let initializing: Promise<void> = Promise.resolve()
let revision = 0

function preferenceStorage(): Storage | undefined {
    try { return typeof localStorage === 'undefined' ? undefined : localStorage }
    catch { return undefined }
}

watch(currentAiIdentity, identity => {
    const version = ++revision
    providers.value?.dispose()
    providers.value = null
    ready.value = false
    error.value = ''
    if (!identity) return
    aiRoomSessions.reconcileIdentity(identity.scope)
    const storage = preferenceStorage()
    if (!storage) error.value = 'preferences-unavailable'
    const store = createAiProviderStore({
        context: { scope: identity.scope, sessionId: identity.sessionId },
        storage,
        desktop: typeof window === 'undefined' ? undefined : window.electron?.aiClient
    })
    providers.value = store
    initializing = store.ready().then(() => {
        if (version === revision) ready.value = true
    }).catch(() => {
        if (version === revision) error.value = 'storage-unavailable'
    })
}, { immediate: true, flush: 'sync' })

export const currentAiProviders = readonly(providers)
export const aiProvidersReady = readonly(ready)
export const aiRuntimeError = readonly(error)
export async function ensureAiRuntime(): Promise<void> {
    await ensureAiIdentity()
    await initializing
}
export function getAiProviderStore(): AiProviderStore | null {
    return aiIdentityStatus.value === 'ready' && ready.value ? providers.value : null
}
const activeTemplateLibrary = computed(() => {
    const identity = currentAiIdentity.value
    const storage = preferenceStorage()
    return identity && aiIdentityStatus.value === 'ready' && storage
        ? getAiPersistentTemplates(identity.scope, storage) : noTemplates
})
export const aiRuntimeTemplates: AiTemplateLibrary = {
    get enabled() { return activeTemplateLibrary.value.enabled },
    templates: computed(() => activeTemplateLibrary.value.templates.value),
    save: (name, task) => activeTemplateLibrary.value.save(name, task),
    remove: index => activeTemplateLibrary.value.remove(index),
    clear: () => activeTemplateLibrary.value.clear()
}
export const aiRuntimeModelSource: AiWorkspaceModelSource = {
    models: () => getAiProviderStore()?.enabledModels() || [],
    defaultKey: () => getAiProviderStore()?.defaultModelKey.value || null,
    resolve: key => getAiProviderStore()?.resolveModel(key) || null,
    isCurrent: model => getAiProviderStore()?.isCurrent(model) === true
}
export const aiRuntimeTransport: AiChatTransport = {
    async *stream(request, signal) {
        const store = getAiProviderStore()
        if (!store || !store.isCurrent(request.target)) throw Error('model-changed')
        yield* store.transport.stream(request, signal)
    }
}
