import { computed, onMounted, onUnmounted, provide, ref, watch, type Ref } from 'vue'
import { useYjs, type LocalCollaborationConflict, type RoomRealtimeEvent } from '@/composables/useYjs'
import { createYjsNode, useYjsNodes, type CanvasNode } from '@/composables/useYjsNodes'
import { useYjsEdges } from '@/composables/useYjsEdges'
import { useYjsChat } from '@/composables/useYjsChat'
import { useAwareness } from '@/composables/useAwareness'
import { apiService } from '@/services/api'
import { imageCacheService } from '@/services/imageCache'
import { registerPlugins } from '@/plugins/register'
import { getErrorMessage } from '@/utils/errorHandler'
import { getUserId, getUsername, recordRecentVisit, removeTodoCache } from '@/utils/storage'
import { clearCanvasSession } from '@/utils/canvasSession'

interface UseCanvasRoomOptions {
    roomId: string
    tutorialNode?: CanvasNode
    t: (key: string, params?: Record<string, unknown>) => string
    toast: { success: (message: string) => void; error: (message: string) => void }
    bubbleContainerRef: Ref<{ addBubble?: (message: unknown) => void } | null>
    emitNavigate: (view: string) => void
}

interface RoomCapabilities {
    can_view: boolean
    can_edit: boolean
    can_manage_members: boolean
    can_manage_room: boolean
    can_upload_assets: boolean
    can_manage_snapshots: boolean
    can_delete_room: boolean
}

const EMPTY_CAPABILITIES: RoomCapabilities = {
    can_view: false,
    can_edit: false,
    can_manage_members: false,
    can_manage_room: false,
    can_upload_assets: false,
    can_manage_snapshots: false,
    can_delete_room: false
}

const OFFLINE_ROOM_STATE_PREFIX = 'constella-offline-room-state:v1:'

function offlineRoomStateKey(roomId: string): string {
    const server = encodeURIComponent(apiService.getBaseUrl() || window.location.origin)
    const user = encodeURIComponent(getUserId() || 'anonymous')
    return `${OFFLINE_ROOM_STATE_PREFIX}${server}:${user}:${encodeURIComponent(roomId)}`
}

interface OfflineRoomState {
    name: string
    icon: string
    role: string | null
    capabilities: RoomCapabilities
    savedAt: string
}

function readOfflineRoomState(roomId: string): OfflineRoomState | null {
    try {
        const value = JSON.parse(localStorage.getItem(offlineRoomStateKey(roomId)) || 'null') as Partial<OfflineRoomState> | null
        if (!value || typeof value.name !== 'string' || !value.capabilities || typeof value.capabilities.can_view !== 'boolean') return null
        return {
            name: value.name,
            icon: typeof value.icon === 'string' ? value.icon : '#',
            role: typeof value.role === 'string' ? value.role : null,
            capabilities: { ...EMPTY_CAPABILITIES, ...value.capabilities },
            savedAt: typeof value.savedAt === 'string' ? value.savedAt : ''
        }
    } catch {
        return null
    }
}

function writeOfflineRoomState(roomId: string, state: Omit<OfflineRoomState, 'savedAt'>): void {
    try {
        localStorage.setItem(offlineRoomStateKey(roomId), JSON.stringify({ ...state, savedAt: new Date().toISOString() }))
    } catch {
        // Local metadata is an optional offline convenience and never blocks a room.
    }
}

function isTransientRoomStateFailure(response: { code?: unknown; message?: string } | null | undefined): boolean {
    if (!response) return true
    // HTTP/auth/permission failures must never fall back to a cached room,
    // otherwise a revoked member could keep opening an old local document.
    if (typeof response.code === 'number' && response.code >= 400) return false
    if (typeof response.code === 'string' && /^(401|403|404|409|4\d\d|5\d\d)$/.test(response.code)) return false
    if (response.code === undefined || response.code === null || response.code === 0) {
        return /network|failed to fetch|load failed|connection|offline/i.test(String(response.message || '')) || !response.message
    }
    return /network|failed to fetch|load failed|connection|offline/i.test(String(response.message || ''))
}

function hasCapabilitiesChanged(previous: RoomCapabilities, next: RoomCapabilities) {
    return previous.can_view !== next.can_view ||
        previous.can_edit !== next.can_edit ||
        previous.can_manage_members !== next.can_manage_members ||
        previous.can_manage_room !== next.can_manage_room ||
        previous.can_upload_assets !== next.can_upload_assets ||
        previous.can_manage_snapshots !== next.can_manage_snapshots ||
        previous.can_delete_room !== next.can_delete_room
}

function requiresRealtimeReconnect(previous: RoomCapabilities, next: RoomCapabilities) {
    return previous.can_view !== next.can_view ||
        previous.can_edit !== next.can_edit
}

function getUserName(t: (key: string) => string) {
    const settings = JSON.parse(localStorage.getItem('settings') || '{}')
    if (settings.lastName && settings.firstName) {
        const currentLocale = localStorage.getItem('locale') || 'zh-CN'
        return currentLocale === 'zh-CN'
            ? `${settings.lastName}${settings.firstName}`
            : `${settings.firstName} ${settings.lastName}`
    }

    return getUsername() || settings.userId || getUserId() || t('common.anonymous')
}

export function useCanvasRoom(options: UseCanvasRoomOptions) {
    const { roomId, tutorialNode, t, toast, bubbleContainerRef, emitNavigate } = options
    const currentUserId = getUserId() || ''

    registerPlugins().catch(error => {
        console.error('[Plugins] Failed to register plugins:', error)
    })

    const roomName = ref('Loading Room...')
    const roomIcon = ref('#')
    const roomLoadError = ref('')
    const isRoomLoading = ref(true)
    const isRoomReady = ref(false)
    const isSyncing = ref(false)
    const isOffline = ref(false)
    const isMembersPanelOpen = ref(false)
    const isChatPanelOpen = ref(false)
    const roomRole = ref<string | null>(null)
    const roomCapabilities = ref<RoomCapabilities>({ ...EMPTY_CAPABILITIES })
    const lastRoomStateNetworkFailure = ref(false)
    const lastRoomStateAccessDenied = ref(false)
    const localConflict = ref<LocalCollaborationConflict | null>(null)
    let resolveLocalConflict: ((decision: 'discard' | 'cancel') => void) | null = null

    function decideLocalConflict(decision: 'discard' | 'cancel') {
        localConflict.value = null
        resolveLocalConflict?.(decision)
        resolveLocalConflict = null
    }

    function exportLocalConflict() {
        const conflict = localConflict.value
        if (!conflict) return
        const serialize = (raw: unknown, isNode: boolean) => Object.entries(raw && typeof raw === 'object' ? raw : {}).map(([id, value]) => {
            const item: Record<string, any> = { ...(value as Record<string, any>), id }
            if (isNode && typeof item.contentText === 'string') {
                item.content = { ...(item.content || {}), data: item.contentText }
                delete item.contentText
            }
            return item
        })
        const exportBlob = new Blob([JSON.stringify({
            version: 1,
            roomId,
            generation: conflict.localGeneration,
            nodes: serialize(conflict.localState.nodes, true),
            edges: serialize(conflict.localState.edges, false)
        }, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(exportBlob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `constella-room-${roomId}-offline.json`
        anchor.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
    }

    function notifyRoomMembersUpdated(event: RoomRealtimeEvent) {
        window.dispatchEvent(new CustomEvent('room-members-updated', {
            detail: event
        }))
    }

    function notifyRoomSettingsUpdated(event: RoomRealtimeEvent) {
        window.dispatchEvent(new CustomEvent('room-settings-updated', {
            detail: event
        }))
    }

    function forgetRoomAccess() {
        // Retain the Yjs document for explicit local export/discard, while
        // removing cached images and metadata that could reopen revoked access.
        try { localStorage.removeItem(offlineRoomStateKey(roomId)) } catch { /* Optional metadata. */ }
        void imageCacheService.clear({
            serverUrl: apiService.getBaseUrl(), userId: currentUserId || undefined, roomId
        }).catch(() => undefined)
        yjs.setWriteEnabled(false)
        yjs.disconnect()
        roomCapabilities.value = { ...EMPTY_CAPABILITIES }
        isRoomReady.value = false
        roomLoadError.value = t('canvas.loadError')
    }

    async function handleRoomEvent(event: RoomRealtimeEvent) {
        if (event.roomId !== roomId) {
            return
        }

        if (event.type === 'room_deleted') {
            toast.error(t('canvas.toast.roomDeleted'))
            removeTodoCache(apiService.getBaseUrl(), roomId)
            forgetRoomAccess()
            await yjs.connect({ accessRevoked: true })
            setTimeout(() => {
                emitNavigate('rooms')
            }, 200)
            return
        }

        notifyRoomMembersUpdated(event)
        if (event.type === 'room_settings_updated') {
            notifyRoomSettingsUpdated(event)
        }

        if (event.type === 'room_members_updated' && event.targetUserId === currentUserId) {
            const stillAccessible = await syncRoomState(false)
            if (!stillAccessible || !roomCapabilities.value.can_view) {
                toast.error(t('canvas.toast.removedFromRoom'))
                forgetRoomAccess()
                await yjs.connect({ accessRevoked: true })
                setTimeout(() => {
                    emitNavigate('rooms')
                }, 200)
                return
            }
            return
        }

        await refreshRoomPermissions()
    }

    const yjs = useYjs({
        roomId,
        onLocalReady: () => {
            // IndexedDB restoration does not emit a WebSocket `connected`
            // event. Initialize observers immediately so a cold-start offline
            // room can render and retain edits before the server returns.
            yjsEdges.initialize()
            yjsNodes.initialize()
            yjsChat.initialize()
        },
        onGenerationConflict: details => new Promise(resolve => {
            localConflict.value = details
            resolveLocalConflict = resolve
        }),
        onConnect: () => {
            isSyncing.value = false
            isOffline.value = false
            awareness.initialize()

            if (yjs.doc) {
                yjsEdges.initialize()
                yjsNodes.initialize()
                yjsChat.initialize()
            }
        },
        onDisconnect: () => {
            isOffline.value = true
            awareness.destroy()
        },
        onSync: synced => {
            isSyncing.value = !synced

            if (synced && yjs.doc) {
                yjsEdges.initialize()
                yjsNodes.initialize()
                yjsChat.initialize()
            }
        },
        onError: error => {
            console.error('[Canvas] Yjs error:', error)
            isOffline.value = true
        },
        onRoomEvent: event => {
            void handleRoomEvent(event)
        }
    })

    const awareness = useAwareness({
        provider: yjs.provider,
        userId: currentUserId || undefined,
        userName: getUserName(t)
    })

    provide('awareness', {
        otherUsers: awareness.otherUsers,
        updateTextCursor: awareness.updateTextCursor,
        // Editors resolve relative positions against the current Y.Text so a
        // remote caret continues to point at the same text after concurrent
        // inserts/deletes.  Keeping this bridge in the room composable avoids
        // exposing the provider or a local file/database handle to plugins.
        resolveTextCursor: awareness.resolveTextCursor,
        getNodeText: (nodeId: string) => yjsNodes.getNodeText(nodeId),
        textHistory: {
            undo: () => yjsNodes.undo(),
            redo: () => yjsNodes.redo(),
            canUndo: computed(() => yjsNodes.canUndo.value),
            canRedo: computed(() => yjsNodes.canRedo.value)
        }
    })

    const yjsEdges = useYjsEdges({
        getDoc: () => yjs.doc
    })

    const yjsNodes = useYjsNodes({
        getDoc: () => yjs.doc,
        additionalTrackedMaps: () => {
            const edgesMap = yjsEdges.edgesMap()
            return edgesMap ? [edgesMap] : []
        }
    })

    const yjsChat = useYjsChat({
        getDoc: () => yjs.doc,
        userId: getUserId() || 'current',
        userName: getUserName(t),
        isLive: () => yjs.provider.value?.synced === true,
        onNewMessage: (message) => bubbleContainerRef.value?.addBubble?.(message)
    })

    const remoteCursors = computed(() => awareness.otherUsers.value)
    const currentUsers = computed(() => {
        const users = [
            { id: getUserId() || 'current', name: getUserName(t), isMe: true }
        ]

        remoteCursors.value.forEach(cursor => {
            users.push({
                id: cursor.user?.id || String(cursor.clientId),
                name: cursor.user?.name || t('common.anonymous'),
                isMe: false
            })
        })

        return users
    })

    const chatMessages = computed(() => yjsChat.messages.value)
    const unreadCount = computed(() => yjsChat.unreadCount.value)

    async function syncRoomState(showLoading = false) {
        lastRoomStateNetworkFailure.value = false
        lastRoomStateAccessDenied.value = false
        if (showLoading) {
            isRoomLoading.value = true
            roomLoadError.value = ''
            isRoomReady.value = false
        }

        const previousRole = roomRole.value
        const previousCapabilities = { ...roomCapabilities.value }
        const fallbackName = `Room ${roomId.slice(0, 8)}`

        try {
            const response = await apiService.getRoomById(roomId)

            if (!response.success) {
                lastRoomStateNetworkFailure.value = isTransientRoomStateFailure(response)
                if (response.errorCode === 'ROOM_NOT_FOUND' || response.errorCode === 'ROOM_DELETED') {
                    removeTodoCache(apiService.getBaseUrl(), roomId)
                }
                if ([401, 403, 404].includes(Number(response.code)) ||
                    response.errorCode === 'ROOM_NOT_FOUND' || response.errorCode === 'ROOM_DELETED') {
                    lastRoomStateAccessDenied.value = true
                    // Do not keep reopening a room that the server has authoritatively
                    // denied or no longer knows about (for example after an old
                    // in-memory development database was restarted).
                    clearCanvasSession()
                    forgetRoomAccess()
                }
                if (showLoading) {
                    roomName.value = fallbackName
                    const roomUnavailable = Number(response.code) === 404 ||
                        response.errorCode === 'ROOM_NOT_FOUND' || response.errorCode === 'ROOM_DELETED'
                    roomLoadError.value = roomUnavailable
                        ? t('canvas.roomUnavailable')
                        : getErrorMessage(response.errorCode, t('canvas.loadError'))
                }
                return false
            }

            const apiRoom = response.data?.room || response.data || {}
            const apiRoomName = apiRoom.name
            const apiRoomIcon = apiRoom.settings?.appearance?.icon
            const nextRole = response.data?.user_role || null
            const nextCapabilities = {
                ...EMPTY_CAPABILITIES,
                ...(response.data?.capabilities || {})
            }
            if (!nextCapabilities.can_view) {
                // Public-room preview metadata is not current membership.
                lastRoomStateAccessDenied.value = true
                forgetRoomAccess()
                return false
            }
            const permissionsChanged = previousRole !== nextRole || hasCapabilitiesChanged(previousCapabilities, nextCapabilities)
            const shouldReconnectRealtime = requiresRealtimeReconnect(previousCapabilities, nextCapabilities)

            roomName.value = typeof apiRoomName === 'string' && apiRoomName.trim()
                ? apiRoomName.trim()
                : fallbackName
            roomIcon.value = typeof apiRoomIcon === 'string' && apiRoomIcon.trim()
                ? apiRoomIcon.trim()
                : '#'
            roomRole.value = nextRole
            roomCapabilities.value = nextCapabilities

            // A role downgrade must switch the next WebSocket handshake to
            // read-only before reconnecting. If local offline edits are
            // pending, keep the document blocked until an explicit conflict
            // decision instead of uploading them automatically after a later
            // permission upgrade.
            if (!nextCapabilities.can_edit) {
                yjs.setWriteEnabled(false)
            } else if (!yjs.hasPendingLocalChanges.value) {
                yjs.setWriteEnabled(true)
            }

            writeOfflineRoomState(roomId, {
                name: roomName.value,
                icon: roomIcon.value,
                role: roomRole.value,
                capabilities: roomCapabilities.value
            })

            if (showLoading) {
                isRoomReady.value = true
            }

            if (!showLoading && permissionsChanged && shouldReconnectRealtime) {
                if (yjs.provider.value) yjs.disconnect()
                await yjs.connect()
            } else if (!showLoading && !yjs.provider.value && nextCapabilities.can_view) {
                // A cold-start offline room has no provider. Once the REST
                // endpoint becomes reachable again, resume the handshake so
                // generation checks can decide whether cached edits are safe.
                await yjs.connect()
            }

            return true
        } catch (error) {
            console.error('[Canvas] Failed to load room:', error)
            lastRoomStateNetworkFailure.value = true
            if (showLoading) {
                roomName.value = fallbackName
                roomIcon.value = '#'
                roomLoadError.value = t('canvas.loadError')
                roomRole.value = null
                roomCapabilities.value = { ...EMPTY_CAPABILITIES }
            }
            return false
        } finally {
            if (showLoading) {
                isRoomLoading.value = false
            }
        }
    }

    async function loadRoomData() {
        return syncRoomState(true)
    }

    async function refreshRoomPermissions() {
        if (tutorialNode || !isRoomReady.value) return false
        return syncRoomState(false)
    }

    function handleExit() {
        emitNavigate(tutorialNode ? 'home' : 'rooms')
    }

    function retryRoomLoad() {
        void initializeRoom()
    }

    async function initializeRoom() {
        yjs.disconnect()

        const loaded = await loadRoomData()
        if (!loaded) {
            if (!lastRoomStateNetworkFailure.value) {
                if (lastRoomStateAccessDenied.value) await yjs.connect({ accessRevoked: true })
                return
            }
            // Restore the local Y.Doc before deciding that the room cannot be
            // opened.  This path intentionally uses only the last known room
            // metadata and capabilities; it never grants permissions that the
            // user did not previously have.
            await yjs.connect()
            const hasLocalDocument = yjs.doc.getMap('nodes').size > 0 || yjs.doc.getMap('edges').size > 0
            const cached = readOfflineRoomState(roomId)
            if (!hasLocalDocument || !cached?.capabilities.can_view) return

            roomName.value = cached.name || `Room ${roomId.slice(0, 8)}`
            roomIcon.value = cached.icon || '#'
            roomRole.value = cached.role
            roomCapabilities.value = cached.capabilities
            isOffline.value = true
            isRoomReady.value = true
            isRoomLoading.value = false
            roomLoadError.value = ''
            recordRecentVisit(roomId)
            return
        }

        recordRecentVisit(roomId)
        await yjs.connect()
    }

    function handleSendMessage(content: string) {
        if (content.trim()) {
            yjsChat.sendMessage(content)
        }
    }

    watch(isChatPanelOpen, isOpen => {
        if (isOpen) {
            yjsChat.markAsRead()
        }
    })

    const handleVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
            void refreshRoomPermissions()
        }
    }

    onMounted(() => {
        if (tutorialNode) {
            // Seed the in-memory document before undo tracking starts. Only real
            // rooms call connect(), which also opens their IndexedDB store.
            yjs.doc.getMap('nodes').set(tutorialNode.id, createYjsNode(tutorialNode))
            yjsEdges.initialize()
            yjsNodes.initialize()
            roomName.value = t('canvas.tutorial.title')
            roomCapabilities.value = { ...EMPTY_CAPABILITIES, can_view: true, can_edit: true }
            isRoomLoading.value = false
            isRoomReady.value = true
            return
        }
        void initializeRoom()
        document.addEventListener('visibilitychange', handleVisibilityChange)
    })

    onUnmounted(() => {
        decideLocalConflict('cancel')
        document.removeEventListener('visibilitychange', handleVisibilityChange)
        yjs.disconnect()
    })

    return {
        roomName,
        roomIcon,
        roomRole,
        roomCapabilities,
        roomLoadError,
        isRoomLoading,
        isRoomReady,
        isSyncing,
        isOffline,
        isMembersPanelOpen,
        isChatPanelOpen,
        currentUsers,
        remoteCursors,
        yjs,
        awareness,
        yjsNodes,
        yjsEdges,
        chatMessages,
        unreadCount,
        refreshRoomPermissions,
        handleExit,
        handleSendMessage,
        retryRoomLoad,
        localConflict,
        decideLocalConflict,
        exportLocalConflict
    }
}
