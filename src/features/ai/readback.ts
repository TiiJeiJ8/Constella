import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { peekVarUint } from 'lib0/decoding'
import { apiService } from '../../services/api'
import type { AiReadback } from './adoption'

export async function readServerAiResult(
    roomId: string,
    generation: number,
    signal: AbortSignal,
): Promise<AiReadback> {
    const controller = new AbortController()
    const abort = () => controller.abort(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    const timeout = setTimeout(() => controller.abort('readback-timeout'), 8000)
    const doc = new Y.Doc()
    let provider: WebsocketProvider | null = null
    const release = () => {
        clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
        provider?.destroy()
        doc.destroy()
    }
    try {
        const before = await apiService.getRoomCollaborationState(roomId, {
            signal: controller.signal,
        })
        if (!before.success || !before.data?.authorization.can_edit)
            throw Error('permission-unavailable')
        if (before.data.generation !== generation || before.data.protocolVersion !== 1)
            throw Error('generation-changed')
        const relay = await apiService.getRoomRelayToken(roomId, { signal: controller.signal })
        const token = relay.data?.token || relay.data?.relay_token
        if (!relay.success || typeof token !== 'string') throw Error('permission-unavailable')
        const url = new URL(apiService.getBaseUrl() || window.location.origin)
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
        url.pathname = '/ws'
        url.search = ''
        url.hash = ''
        provider = new WebsocketProvider(url.toString(), roomId, doc, {
            connect: false,
            disableBc: true,
            params: { token, protocol: 'readonly', generation: String(generation) },
        })
        const readOnlyProvider = provider
        const originalSyncHandler = readOnlyProvider.messageHandlers[0]!
        readOnlyProvider.messageHandlers[0] = (encoder, decoder, target, emitSynced, type) => {
            if (peekVarUint(decoder) === 0) return
            originalSyncHandler(encoder, decoder, target, emitSynced, type)
        }
        readOnlyProvider.awareness.setLocalState(null)
        readOnlyProvider.messageHandlers[1] = () => {}
        readOnlyProvider.messageHandlers[3] = () => {}
        readOnlyProvider.messageHandlers[4] = () => {}
        await new Promise<void>((resolve, reject) => {
            const stopped = () => reject(Error('readback-timeout'))
            controller.signal.addEventListener('abort', stopped, { once: true })
            if (controller.signal.aborted) return stopped()
            readOnlyProvider.once('sync', (synced: boolean) => {
                if (synced) resolve()
            })
            readOnlyProvider.once('connection-close', () => reject(Error('readback-disconnected')))
            readOnlyProvider.connect()
        })
        const after = await apiService.getRoomCollaborationState(roomId, {
            signal: controller.signal,
        })
        if (!after.success || !after.data?.authorization.can_edit)
            throw Error('permission-unavailable')
        if (
            after.data.generation !== generation ||
            (doc.getMap('collaboration').get('generation') ?? 0) !== generation
        )
            throw Error('generation-changed')
        if (controller.signal.aborted) throw Error('readback-timeout')
        return { doc, generation, release }
    } catch (error) {
        release()
        if (controller.signal.aborted)
            throw Error(signal.aborted ? 'readback-cancelled' : 'readback-timeout')
        throw error
    }
}
