import { ref, onUnmounted, type Ref } from 'vue'
import type { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'

export interface TextCursor {
    nodeId: string
    position: number
    selectionEnd: number
    /** Yjs relative positions encoded as base64 for transport through awareness. */
    anchor?: string
    head?: string
}

export interface ResolvedTextCursor extends TextCursor {
    /** Absolute UTF-16 offsets resolved against the current Y.Text. */
    absolutePosition: number
    absoluteSelectionEnd: number
}

export type AwarenessViewMode = 'canvas' | 'mindmap'

export interface UserState {
    clientId: number
    user: {
        id?: string
        name: string
        color: string
        avatar?: string
    }
    cursor?: {
        x: number
        y: number
    }
    viewMode?: AwarenessViewMode
    hoveredNodeId?: string
    selection?: string[]
    textCursor?: TextCursor
}

function decodeBase64(value: string): Uint8Array {
    if (!value) return new Uint8Array()
    if (typeof atob === 'function') {
        const binary = atob(value)
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
        return bytes
    }

    // Keep the helper usable in the node-based collaboration tests as well as
    // in the browser renderer.  `Buffer` is intentionally accessed lazily so
    // Vite does not inject a node polyfill into the production bundle.
    const nodeBuffer = (globalThis as typeof globalThis & { Buffer?: { from: (input: string, encoding: string) => Uint8Array } }).Buffer
    return nodeBuffer ? nodeBuffer.from(value, 'base64') : new Uint8Array()
}

/**
 * Resolve a remote awareness cursor after Y.Text has incorporated a remote
 * update.  Relative positions survive inserts/deletes before the cursor,
 * while the legacy numeric fields remain available as a fallback for older
 * clients that do not send `anchor`/`head`.
 */
export function resolveRelativeTextCursor(cursor: TextCursor | null | undefined, text: Y.Text | null | undefined): ResolvedTextCursor | null {
    if (!cursor || !text) return null

    let absolutePosition = Number.isFinite(cursor.position) ? Math.max(0, cursor.position) : 0
    let absoluteSelectionEnd = Number.isFinite(cursor.selectionEnd) ? Math.max(0, cursor.selectionEnd) : absolutePosition

    const resolve = (encoded: string | undefined, fallback: number) => {
        if (!encoded) return fallback
        try {
            const relative = Y.decodeRelativePosition(decodeBase64(encoded))
            if (!text.doc) return fallback
            const absolute = Y.createAbsolutePositionFromRelativePosition(relative, text.doc)
            if (absolute && absolute.type === text) return Math.max(0, absolute.index)
        } catch {
            // A stale cursor can refer to a deleted node or an old document.
            // Keep the numeric fallback instead of dropping the whole presence
            // entry or surfacing an error to the editor.
        }
        return fallback
    }

    absolutePosition = Math.min(resolve(cursor.anchor, absolutePosition), text.length)
    absoluteSelectionEnd = Math.min(resolve(cursor.head, absoluteSelectionEnd), text.length)
    return {
        ...cursor,
        absolutePosition,
        absoluteSelectionEnd
    }
}

interface UseAwarenessOptions {
    provider: Ref<WebsocketProvider | null>
    userId?: string
    userName?: string
    userColor?: string
}

const COLORS = [
    '#f56565', '#ed8936', '#ecc94b', '#48bb78',
    '#38b2ac', '#4299e1', '#667eea', '#9f7aea',
    '#ed64a6', '#fc8181', '#f6ad55', '#68d391'
]

export function useAwareness(options: UseAwarenessOptions) {
    const { provider, userId, userName, userColor } = options

    const otherUsers = ref<UserState[]>([])
    const localUser = ref({
        id: userId,
        name: userName || `User ${Math.floor(Math.random() * 1000)}`,
        color: userColor || COLORS[Math.floor(Math.random() * COLORS.length)]
    })

    let awareness: any = null
    let localViewMode: AwarenessViewMode = 'canvas'

    function initialize() {
        if (!provider.value) {
            console.warn('[useAwareness] Provider not available')
            return
        }

        awareness = provider.value.awareness
        resetViewPresence()
        awareness.on('change', handleAwarenessChange)
        handleAwarenessChange()
    }

    function handleAwarenessChange() {
        if (!awareness) return

        const states = awareness.getStates() as Map<number, any>
        const localClientId = awareness.clientID
        const users: UserState[] = []

        states.forEach((state, clientId) => {
            if (clientId === localClientId) return
            if (!state.user) return

            users.push({
                clientId,
                user: state.user,
                cursor: state.cursor,
                viewMode: state.viewMode === 'canvas' || state.viewMode === 'mindmap' ? state.viewMode : undefined,
                hoveredNodeId: typeof state.hoveredNodeId === 'string' ? state.hoveredNodeId : undefined,
                selection: state.selection,
                textCursor: state.textCursor
            })
        })

        otherUsers.value = users
    }

    function updateCursor(x: number, y: number) {
        if (!awareness || localViewMode !== 'canvas') return
        awareness.setLocalStateField('cursor', { x, y })
    }

    function clearCursor() {
        if (!awareness?.getLocalState()?.cursor) return
        awareness.setLocalStateField('cursor', null)
    }

    function resetViewPresence() {
        if (!awareness) return
        awareness.setLocalState({
            ...awareness.getLocalState(), user: localUser.value,
            viewMode: localViewMode, cursor: null, hoveredNodeId: null
        })
    }

    function updateViewMode(mode: AwarenessViewMode) {
        if (localViewMode === mode) return
        localViewMode = mode
        resetViewPresence()
    }

    function updateHoveredNode(nodeId: string | null) {
        if (!awareness || localViewMode !== 'mindmap') return
        if (awareness.getLocalState()?.hoveredNodeId === nodeId) return
        awareness.setLocalStateField('hoveredNodeId', nodeId || null)
    }

    function updateSelection(nodeIds: string[]) {
        if (!awareness) return
        awareness.setLocalStateField('selection', nodeIds)
    }

    function updateTextCursor(nodeId: string, position: number, selectionEnd: number) {
        if (!awareness) return

        if (!nodeId || position < 0) {
            awareness.setLocalStateField('textCursor', null)
        } else {
            awareness.setLocalStateField('textCursor', {
                nodeId,
                position,
                selectionEnd
            })
        }
    }

    function updateRelativeTextCursor(nodeId: string, text: Y.Text, position: number, selectionEnd = position) {
        if (!awareness || !nodeId || !text) return
        const encode = (index: number) => {
            const bytes = Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, Math.max(0, index)))
            let binary = ''
            bytes.forEach(byte => { binary += String.fromCharCode(byte) })
            return btoa(binary)
        }
        awareness.setLocalStateField('textCursor', {
            nodeId,
            position: Math.max(0, position),
            selectionEnd: Math.max(0, selectionEnd),
            anchor: encode(position),
            head: encode(selectionEnd)
        } satisfies TextCursor)
    }

    function resolveTextCursor(cursor: TextCursor | null | undefined, text: Y.Text | null | undefined) {
        return resolveRelativeTextCursor(cursor, text)
    }

    function setUserName(name: string) {
        localUser.value.name = name
        if (awareness) {
            awareness.setLocalStateField('user', localUser.value)
        }
    }

    function destroy() {
        if (awareness) {
            awareness.setLocalState(null)
            awareness.off('change', handleAwarenessChange)
            awareness = null
        }
        otherUsers.value = []
    }

    onUnmounted(() => {
        destroy()
    })

    return {
        otherUsers,
        localUser,
        initialize,
        updateCursor,
        clearCursor,
        updateViewMode,
        updateHoveredNode,
        updateSelection,
        updateTextCursor,
        updateRelativeTextCursor,
        resolveTextCursor,
        setUserName,
        destroy
    }
}
