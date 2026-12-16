import { ref, onUnmounted, type Ref } from 'vue'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { clearDocument, IndexeddbPersistence } from 'y-indexeddb'
import * as decoding from 'lib0/decoding'
import { apiService } from '../services/api'
import { getUserId } from '@/utils/storage'
import { clearYjsDocument, hasYjsContent, isRemoteYjsOrigin } from './yjsDocument'

const messageRoomEvent = 4
export const COLLABORATION_PROTOCOL_VERSION = 1

export interface RoomRealtimeEvent {
    type: 'room_permissions_updated' | 'room_members_updated' | 'room_ownership_transferred' | 'room_settings_updated' | 'room_deleted'
    roomId: string
    targetUserId?: string
    memberId?: string
    role?: string
    actorUserId?: string
}

export interface LocalCollaborationConflict {
    reason: 'generation' | 'permission'
    /** The server no longer authorizes access; no server replacement is available. */
    accessRevoked?: boolean
    localGeneration: number
    serverGeneration: number
    localState: Record<string, unknown>
}

interface UseYjsOptions {
    roomId: string
    token?: string
    onLocalReady?: () => void
    onConnect?: () => void
    onDisconnect?: () => void
    onSync?: (isSynced: boolean) => void
    onError?: (error: Error) => void
    onRoomEvent?: (event: RoomRealtimeEvent) => void
    onGenerationConflict?: (details: LocalCollaborationConflict) => Promise<'discard' | 'cancel'>
}

interface UseYjsReturn {
    doc: Y.Doc
    provider: Ref<WebsocketProvider | null>
    isConnected: Ref<boolean>
    isSynced: Ref<boolean>
    handshakeGeneration: Ref<number | null>
    /** Local edits made while offline or read-only are retained but never silently uploaded. */
    hasPendingLocalChanges: Ref<boolean>
    writeEnabled: Ref<boolean>
    setWriteEnabled: (enabled: boolean) => void
    connect: (options?: { accessRevoked?: boolean }) => Promise<void>
    disconnect: () => void
    getMap: (key: string) => Y.Map<any>
    getArray: (key: string) => Y.Array<any>
}

export function useYjs(options: UseYjsOptions): UseYjsReturn {
    const { roomId, token, onLocalReady, onConnect, onDisconnect, onSync, onError, onRoomEvent, onGenerationConflict } = options

    let doc = new Y.Doc()
    const provider = ref<WebsocketProvider | null>(null)
    const isConnected = ref(false)
    const isSynced = ref(false)
    const handshakeGeneration = ref<number | null>(null)
    const hasPendingLocalChanges = ref(false)
    const writeEnabled = ref(true)
    let localPersistence: IndexeddbPersistence | null = null
    let persistenceReady: Promise<void> | null = null
    let databaseName = ''
    let docUpdateHandler: ((update: Uint8Array, origin: unknown) => void) | null = null
    let connecting = false
    let connectionEpoch = 0
    let isDisposed = false
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let blockedByPermission = false

    function persistLocalStatus() {
        void localPersistence?.set('pendingLocalChanges', hasPendingLocalChanges.value ? 1 : 0).catch(() => undefined)
        void localPersistence?.set('blockedByPermission', blockedByPermission ? 1 : 0).catch(() => undefined)
    }

    function scheduleReconnect() {
        if (isDisposed || reconnectTimer) return
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null
            void connect()
        }, 1500)
    }

    const getWebSocketUrl = () => {
        const baseUrl = apiService.getBaseUrl()

        if (baseUrl) {
            try {
                const url = new URL(baseUrl)
                const wsProtocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
                return `${wsProtocol}//${url.host}/ws`
            } catch {
                console.warn('[useYjs] Invalid baseUrl, falling back to window.location')
            }
        }

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
        let host = import.meta.env.VITE_WS_URL

        if (!host) {
            const currentHost = window.location.hostname
            const backendPort = import.meta.env.DEV ? '3000' : window.location.port
            host = `${currentHost}:${backendPort}`
        }

        return `${protocol}//${host}/ws`
    }

    const connect = async (connectionOptions: { accessRevoked?: boolean } = {}) => {
        if (provider.value || connecting || isDisposed) {
            console.warn('[useYjs] Provider already connected')
            return
        }
        connecting = true
        const epoch = connectionEpoch
        const isCurrent = () => !isDisposed && epoch === connectionEpoch

        try {
            const wsUrl = getWebSocketUrl()
            const serverKey = encodeURIComponent(apiService.getBaseUrl() || window.location.origin)
            const userKey = encodeURIComponent(getUserId() || 'anonymous')
            const roomKey = encodeURIComponent(roomId)
            databaseName = `constella-yjs:${COLLABORATION_PROTOCOL_VERSION}:${serverKey}:${userKey}:${roomKey}`

            const restoreLocal = async () => {
                if (localPersistence?.synced) return
                if (!localPersistence) {
                    try {
                        localPersistence = new IndexeddbPersistence(databaseName, doc)
                        const persistenceDb = (localPersistence as IndexeddbPersistence & { _db?: Promise<IDBDatabase> })._db
                        void persistenceDb?.catch((error: unknown) => {
                            console.warn('[useYjs] IndexedDB open failed; continuing online:', error)
                        })
                    } catch (error) {
                        console.warn('[useYjs] IndexedDB persistence unavailable; continuing online:', error)
                        localPersistence = null
                    }
                }
                if (!persistenceReady) {
                    persistenceReady = new Promise<void>((resolve, reject) => {
                        if (!localPersistence || localPersistence.synced) return resolve()
                        const timer = setTimeout(() => reject(new Error('Local collaboration storage did not finish restoring. Retry before connecting.')), 15000)
                        localPersistence.once('synced', () => { clearTimeout(timer); resolve() })
                        const persistenceDb = (localPersistence as IndexeddbPersistence & { _db?: Promise<IDBDatabase> })._db
                        void persistenceDb?.catch((error: unknown) => { clearTimeout(timer); reject(error) })
                    }).catch(error => { persistenceReady = null; throw error })
                }
                await persistenceReady
            }
            await restoreLocal()
            if (!isCurrent()) return
            if (localPersistence) {
                hasPendingLocalChanges.value ||= await localPersistence.get('pendingLocalChanges').catch(() => 0) === 1
                blockedByPermission ||= await localPersistence.get('blockedByPermission').catch(() => 0) === 1
            }
            // The local document must become usable even when the server or
            // authentication endpoint is temporarily unavailable.  Callers
            // use this hook to initialize their Yjs observers before trying
            // the network connection.
            onLocalReady?.()

            const discardLocalDocument = async () => {
                // Await the real IndexedDB deletion before rebinding the
                // same Y.Doc, so room observers and undo history stay bound.
                const stalePersistence = localPersistence
                localPersistence = null
                persistenceReady = null
                if (stalePersistence) {
                    await stalePersistence.destroy()
                    await clearDocument(databaseName)
                }
                clearYjsDocument(doc, 'generation-conflict-reset')
                hasPendingLocalChanges.value = false
                if (!isCurrent()) return
                await restoreLocal()
                persistLocalStatus()
            }

            const handleDeniedAuthorization = async (message: string) => {
                if (!isCurrent()) return
                setWriteEnabled(false)
                // A revoked room still offers its unsynced local document
                // for export/discard. Never open a socket or retry the denied
                // network preflight after either user decision.
                if (hasPendingLocalChanges.value) {
                    const localGeneration = doc.getMap<number>('collaboration').get('generation') || 0
                    const decision = await onGenerationConflict?.({
                        reason: 'permission', accessRevoked: true, localGeneration, serverGeneration: localGeneration,
                        localState: {
                            generation: localGeneration,
                            nodes: doc.getMap('nodes').toJSON(),
                            edges: doc.getMap('edges').toJSON()
                        }
                    }) ?? 'cancel'
                    if (!isCurrent()) return
                    if (decision === 'discard') await discardLocalDocument()
                }
                if (isCurrent()) onError?.(new Error(message))
            }

            // A room deletion/removal event or an already-denied room lookup
            // is authoritative even if the next REST call would be offline.
            // Restore the local draft and await its decision without network.
            if (connectionOptions.accessRevoked) {
                await handleDeniedAuthorization('Room authorization was revoked')
                return
            }

            let relayToken = token
            if (!relayToken) {
                const res = await apiService.getRoomRelayToken(roomId)
                if (res.success && res.data) {
                    relayToken = (res.data as any).relay_token || (res.data as any).token || (res as any).data?.relay_token
                } else {
                    if (res.code === 401 || res.code === 403 || res.code === 404) {
                        await handleDeniedAuthorization(res.message || 'Room authorization was revoked')
                        return
                    }
                    throw new Error(res.message || 'Failed to obtain relay token')
                }
            }
            if (!isCurrent()) return

            const stateResponse = await apiService.getRoomCollaborationState(roomId)
            if (!stateResponse.success || !stateResponse.data) {
                if (stateResponse.code === 401 || stateResponse.code === 403 || stateResponse.code === 404) {
                    await handleDeniedAuthorization(stateResponse.message || 'Room authorization was revoked')
                    return
                }
                throw new Error(stateResponse.message || 'Unable to verify collaboration state')
            }
            if (!isCurrent()) return
            if (!stateResponse.data.authorization?.can_view) {
                await handleDeniedAuthorization('Room authorization was revoked')
                return
            }
            if (stateResponse.data.protocolVersion !== COLLABORATION_PROTOCOL_VERSION) {
                throw new Error('The server did not grant access to this collaboration protocol')
            }
            const canEdit = stateResponse.data.authorization.can_edit
            if (!canEdit) {
                writeEnabled.value = false
                blockedByPermission = true
                persistLocalStatus()
            }
            const serverGeneration = stateResponse.data.generation || 0
            handshakeGeneration.value = serverGeneration
            {
                const collaboration = doc.getMap<number>('collaboration')
                const localGeneration = collaboration.get('generation') || 0
                const hasLocalContent = hasYjsContent(doc) || collaboration.has('generation') || hasPendingLocalChanges.value
                const permissionConflict = hasPendingLocalChanges.value && blockedByPermission
                if (hasLocalContent && (localGeneration !== serverGeneration || permissionConflict)) {
                    const localState = {
                        generation: localGeneration,
                        nodes: doc.getMap('nodes').toJSON(),
                        edges: doc.getMap('edges').toJSON(),
                    }
                    const decision = await onGenerationConflict?.({ reason: localGeneration !== serverGeneration ? 'generation' : 'permission', localGeneration, serverGeneration, localState }) ?? 'cancel'
                    if (!isCurrent()) return
                    if (decision !== 'discard') {
                        onError?.(new Error('Local collaboration data was kept offline because the server document was restored elsewhere.'))
                        return
                    }
                    await discardLocalDocument()
                    if (!isCurrent()) return
                }
            }
            writeEnabled.value = canEdit
            blockedByPermission = !canEdit
            persistLocalStatus()

            const nextProvider = new WebsocketProvider(wsUrl, roomId, doc, {
                // Assign listeners before opening and prevent cross-tab
                // BroadcastChannel from bypassing authorization/generation
                // preflight or relaying a read-only tab's local changes.
                connect: false,
                disableBc: true,
                params: {
                    ...(relayToken ? { token: relayToken } : {}),
                    // A read-only protocol is still allowed to receive the
                    // server document, while the server rejects all writes.
                    protocol: writeEnabled.value ? String(COLLABORATION_PROTOCOL_VERSION) : 'readonly',
                    generation: String(serverGeneration)
                }
            })

            // Assign before listeners are attached: y-websocket may apply an
            // initial update synchronously in some environments. Such updates
            // must be recognised as remote and not marked as local pending.
            provider.value = nextProvider

            nextProvider.messageHandlers[messageRoomEvent] = (
                _encoder: unknown,
                decoder: decoding.Decoder
            ) => {
                try {
                    const payload = decoding.readVarString(decoder)
                    const event = JSON.parse(payload) as RoomRealtimeEvent
                    onRoomEvent?.(event)
                } catch (error) {
                    console.error('[useYjs] Failed to parse room event:', error)
                }
            }

            nextProvider.on('status', ({ status }: { status: string }) => {
                isConnected.value = status === 'connected'

                if (status === 'connected') {
                    onConnect?.()
                } else if (status === 'disconnected') {
                    onDisconnect?.()
                }
            })

            nextProvider.on('sync', (synced: boolean) => {
                isSynced.value = synced
                if (synced && writeEnabled.value) {
                    hasPendingLocalChanges.value = false
                    persistLocalStatus()
                }
                onSync?.(synced)
            })

            nextProvider.on('connection-error', (event: Event) => {
                console.error('[useYjs] Connection error:', event)
                onError?.(new Error('WebSocket connection error'))
            })

            nextProvider.on('connection-close', (_event: CloseEvent | null) => {
                isConnected.value = false
                if (provider.value !== nextProvider) return
                // y-websocket otherwise reconnects with the original token
                // and generation. Re-run authorization and generation checks
                // for every connection, including after an offline interval.
                provider.value = null
                nextProvider.shouldConnect = false
                nextProvider.destroy()
                scheduleReconnect()
            })
            nextProvider.connect()

        } catch (error) {
            console.error('[useYjs] Failed to connect:', error)
            if (error instanceof Error) {
                onError?.(error)
            }
            if (isCurrent()) scheduleReconnect()
        } finally {
            connecting = false
        }
    }

    const setWriteEnabled = (enabled: boolean) => {
        writeEnabled.value = enabled
        blockedByPermission = !enabled
        persistLocalStatus()
        // Merely entering a read-only room does not mean the existing server
        // document contains local edits. Pending state is set only by an
        // actual local Yjs update while offline/read-only, so a later role
        // upgrade is not permanently blocked for viewers who made no edits.
    }

    const disconnect = () => {
        connectionEpoch += 1
        if (reconnectTimer) {
            clearTimeout(reconnectTimer)
            reconnectTimer = null
        }
        if (provider.value) {
            const currentProvider = provider.value
            provider.value = null
            currentProvider.destroy()
            isConnected.value = false
            isSynced.value = false
        }
    }

    function attachDocUpdateHandler() {
        docUpdateHandler = (_update: Uint8Array, origin: unknown) => {
            const remoteOrigin = isRemoteYjsOrigin(origin, provider.value, localPersistence)
            if (!remoteOrigin && (!isConnected.value || !isSynced.value || !writeEnabled.value)) {
                hasPendingLocalChanges.value = true
                persistLocalStatus()
            }
        }
        doc.on('update', docUpdateHandler)
    }

    attachDocUpdateHandler()

    const getMap = (key: string): Y.Map<any> => doc.getMap(key)
    const getArray = (key: string): Y.Array<any> => doc.getArray(key)

    onUnmounted(() => {
        isDisposed = true
        disconnect()
        if (localPersistence) {
            void localPersistence.destroy()
            localPersistence = null
            persistenceReady = null
        }
        if (docUpdateHandler) {
            doc.off('update', docUpdateHandler)
            docUpdateHandler = null
        }
        doc.destroy()
    })

    return {
        get doc() { return doc },
        provider,
        isConnected,
        isSynced,
        handshakeGeneration,
        hasPendingLocalChanges,
        writeEnabled,
        setWriteEnabled,
        connect,
        disconnect,
        getMap,
        getArray
    }
}
