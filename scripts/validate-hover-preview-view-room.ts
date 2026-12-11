// Backend boundary for the CanvasView integration harness. Rendering and Yjs
// adapters are production code; no real room or account is contacted.
import { onUnmounted, ref } from 'vue'
import * as Y from 'yjs'
import { useYjsNodes } from '../src/composables/useYjsNodes'
import { useYjsEdges } from '../src/composables/useYjsEdges'

export const fixtureRooms = new Map<string, any>()

export function useCanvasRoom(options: any) {
    const doc = new Y.Doc()
    const nodes = useYjsNodes({ getDoc: () => doc })
    const edges = useYjsEdges({ getDoc: () => doc })
    nodes.initialize(); edges.initialize()
    const room = {
        doc, nodes, edges,
        roomName: ref('Hover integration fixture'), roomRole: ref('owner'),
        roomCapabilities: ref({ can_view: true, can_edit: true, can_upload_assets: true, can_manage_room: true, can_manage_members: true, can_manage_snapshots: true }),
        roomLoadError: ref(''), isRoomLoading: ref(false), isRoomReady: ref(true),
        isSyncing: ref(false), isOffline: ref(false), isMembersPanelOpen: ref(false),
        isChatPanelOpen: ref(false), currentUsers: ref([]), remoteCursors: ref([]),
        yjs: { doc, writeEnabled: ref(true), isSynced: ref(true) },
        awareness: { updateCursor() {}, clearCursor() {}, updateSelection() {}, updateRelativeTextCursor() {} },
        yjsNodes: nodes, yjsEdges: edges, chatMessages: ref([]), unreadCount: ref(0),
        localConflict: ref(null), decideLocalConflict() {}, exportLocalConflict() {},
        refreshRoomPermissions: async () => {}, handleExit() {}, handleSendMessage() {}, retryRoomLoad() {}
    }
    fixtureRooms.set(options.roomId, room)
    onUnmounted(() => { fixtureRooms.delete(options.roomId); doc.destroy() })
    return room
}
