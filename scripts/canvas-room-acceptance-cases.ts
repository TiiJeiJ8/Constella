import { createApp, h, nextTick, ref } from 'vue'
import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { useCanvasRoom } from '../src/composables/useCanvasRoom'
import { useYjs } from '../src/composables/useYjs'
import { apiService } from '../src/services/api'
import { imageCacheService } from '../src/services/imageCache'
import ConflictDialog from '../src/components/canvas/LocalCollaborationConflictDialog.vue'
import { i18n } from '../src/locales'

const serverUrl = 'http://room-acceptance.example.test', userId = 'room-acceptance-user'
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function until(check: () => unknown, label: string) {
    const end = Date.now() + 20000
    while (Date.now() < end) { if (check()) return; await delay(10) }
    throw Error(`Timed out: ${label}`)
}
const checks: Array<{ passed: boolean; label: string }> = []
function check(value: unknown, label: string) { checks.push({ passed: Boolean(value), label }) }
const caps = (edit: boolean) => ({ can_view: true, can_edit: edit, can_manage_members: false,
    can_manage_room: false, can_upload_assets: edit, can_manage_snapshots: false, can_delete_room: false })
const key = (roomId: string) => `constella-offline-room-state:v1:${encodeURIComponent(serverUrl)}:${encodeURIComponent(userId)}:${encodeURIComponent(roomId)}`
const scope = (roomId: string) => ({ serverUrl, userId, roomId })
let mode: 'offline' | 'allowed' | '403' | '404' = 'offline'
let edit = false
const sockets: string[] = []
let calls = { room: 0, relay: 0, state: 0 }

function seedNode(doc: Y.Doc) {
    const node = new Y.Map(); node.set('content', new Y.Map([['kind', 'text']]))
    node.set('contentText', new Y.Text('pending room draft'))
    doc.getMap('nodes').set('draft', node)
}

async function seed(roomId: string, canEdit: boolean) {
    mode = 'offline'
    let instance: ReturnType<typeof useYjs> | undefined
    const host = document.createElement('div'); document.body.append(host)
    const app = createApp({ setup() { instance = useYjs({ roomId }); return () => null } })
    app.mount(host); await instance!.connect(); seedNode(instance!.doc)
    localStorage.setItem(key(roomId), JSON.stringify({ name: 'Cached room', icon: '#',
        role: canEdit ? 'editor' : 'viewer', capabilities: caps(canEdit), savedAt: new Date().toISOString() }))
    await imageCacheService.getOrFetch({ ...scope(roomId), assetId: 'cached-image', version: 'v1',
        fetchBlob: async () => new Blob(['cached original'], { type: 'image/png' }) })
    await imageCacheService.getOrFetch({ ...scope(`${roomId}-other`), assetId: 'other-image', version: 'v1',
        fetchBlob: async () => new Blob(['unrelated cache'], { type: 'image/png' }) })
    await delay(100); app.unmount(); host.remove()
}

async function mount(roomId: string, selectedMode: typeof mode, canEdit = false) {
    mode = selectedMode; edit = canEdit; calls = { room: 0, relay: 0, state: 0 }
    const navigations: string[] = [], toasts: string[] = []
    let room: ReturnType<typeof useCanvasRoom>
    const host = document.createElement('div'); document.body.append(host)
    const app = createApp({ setup() {
        room = useCanvasRoom({ roomId, t: (value: string) => value,
            toast: { success: value => toasts.push(value), error: value => toasts.push(value) },
            bubbleContainerRef: ref(null), emitNavigate: value => navigations.push(value) })
        return () => h(ConflictDialog, { conflict: room.localConflict.value,
            onExport: room.exportLocalConflict, onCancel: () => room.decideLocalConflict('cancel'),
            onDiscard: () => room.decideLocalConflict('discard') })
    } })
    app.use(i18n); app.mount(host)
    return { get room() { return room! }, navigations, toasts,
        unmount: () => { app.unmount(); host.remove() } }
}

function sendRoomEvent(session: Awaited<ReturnType<typeof mount>>, event: Record<string, unknown>) {
    const provider = session.room.yjs.provider.value
    if (!provider) throw Error('Expected authorized baseline provider')
    const encoder = encoding.createEncoder(); encoding.writeVarString(encoder, JSON.stringify(event))
    const decoder = decoding.createDecoder(encoding.toUint8Array(encoder))
    ;(provider.messageHandlers[4] as any)(null, decoder)
}

async function exportedJson(session: Awaited<ReturnType<typeof mount>>) {
    let exported: Blob | undefined
    const createUrl = URL.createObjectURL, click = HTMLAnchorElement.prototype.click
    URL.createObjectURL = value => { exported = value as Blob; return createUrl(value) }
    HTMLAnchorElement.prototype.click = function () {}
    try {
        await nextTick()
        Array.from(document.querySelectorAll<HTMLButtonElement>('.dialog-actions .export-btn')).at(-1)?.click()
        if (!exported) return null
        return JSON.parse(await exported.text())
    } finally { URL.createObjectURL = createUrl; HTMLAnchorElement.prototype.click = click }
}

async function snapshot(session: Awaited<ReturnType<typeof mount>>, roomId: string) {
    return { ready: session.room.isRoomReady.value, offline: session.room.isOffline.value,
        capabilities: { ...session.room.roomCapabilities.value }, pending: session.room.yjs.hasPendingLocalChanges.value,
        text: session.room.yjs.doc.getMap<any>('nodes').get('draft')?.get('contentText')?.toString(),
        conflict: session.room.localConflict.value ? { reason: session.room.localConflict.value.reason,
            accessRevoked: session.room.localConflict.value.accessRevoked } : null,
        images: (await imageCacheService.getStats(scope(roomId))).entries,
        unrelatedImages: (await imageCacheService.getStats(scope(`${roomId}-other`))).entries,
        metadata: Boolean(localStorage.getItem(key(roomId))), navigations: [...session.navigations],
        provider: Boolean(session.room.yjs.provider.value), sockets: sockets.length, calls: { ...calls } }
}

export async function run() {
    apiService.setBaseUrl(serverUrl); localStorage.setItem('user_id', userId)
    const NativeSocket = window.WebSocket
    class NoNetworkSocket {
        static OPEN = 1; static CONNECTING = 0; static CLOSED = 3
        OPEN = 1; CONNECTING = 0; CLOSED = 3; readyState = 0
        constructor(url: string) { sockets.push(String(url)) }
        close() { this.readyState = 3; (this as any).onclose?.({ code: 1000 }) }
        send() { throw Error('Controlled socket must never transmit') }
    }
    window.WebSocket = NoNetworkSocket as any
    const response = () => mode === 'offline' ? { success: false, message: 'Network offline' }
        : { success: false, code: Number(mode), message: 'Access denied', errorCode: mode === '404' ? 'ROOM_NOT_FOUND' : 'FORBIDDEN' }
    apiService.getRoomById = async () => { calls.room++; return mode === 'allowed'
        ? { success: true, data: { room: { name: 'Authorized room' }, user_role: edit ? 'editor' : 'viewer', capabilities: caps(edit) } }
        : response() }
    apiService.getRoomRelayToken = async () => { calls.relay++; return mode === 'allowed'
        ? { success: true, data: { relay_token: 'controlled-no-network' } } : response() }
    apiService.getRoomCollaborationState = async () => { calls.state++; return mode === 'allowed'
        ? { success: true, data: { generation: 0, protocolVersion: 1, authorization: { can_view: true, can_edit: edit, role: edit ? 'editor' : 'viewer' } } }
        : response() as any }
    const results: Array<Record<string, unknown>> = []
    const prefix = `acceptance-${Date.now()}`
    try {
        for (const code of ['403', '404'] as const) {
            const roomId = `${prefix}-cold-${code}`; await seed(roomId, true)
            const baselineSockets = sockets.length, session = await mount(roomId, code)
            await until(() => session.room.localConflict.value, `cold ${code} pending export dialog`)
            await delay(300)
            const before = await snapshot(session, roomId), exported = await exportedJson(session)
            check(!before.ready && !before.provider && before.pending && before.text === 'pending room draft', `${code} cold denial retains pending document without access`)
            check(before.conflict?.reason === 'permission' && before.conflict?.accessRevoked, `${code} cold denial exposes pending export decision`)
            check(before.images === 0 && !before.metadata && before.unrelatedImages === 1, `${code} cold denial clears only scoped images and previous authorization metadata`)
            check(exported?.nodes?.[0]?.id === 'draft' && exported?.nodes?.[0]?.content?.data === 'pending room draft', `${code} actual export button produces string content with node IDs`)
            check(session.navigations.length === 0 && sockets.length === baselineSockets, `${code} cold denial never navigates or opens WebSocket`)
            session.room.decideLocalConflict('cancel'); await delay(50)
            check(session.room.yjs.doc.getMap('nodes').size === 1, `${code} cancelling keeps the local Y.Doc`)
            results.push({ case: `cold-${code}`, before, exportedNode: exported?.nodes?.[0] }); session.unmount()
        }
        for (const canEdit of [false, true]) {
            const roomId = `${prefix}-offline-${canEdit}`; await seed(roomId, canEdit)
            const baselineSockets = sockets.length, session = await mount(roomId, 'offline')
            await until(() => session.room.isRoomReady.value, 'cached cold-start offline room')
            const before = await snapshot(session, roomId)
            await session.room.refreshRoomPermissions(); const refreshed = await snapshot(session, roomId)
            check(before.images === 1 && before.metadata && refreshed.images === 1 && refreshed.metadata, `offline ${canEdit} cold start and permission refresh retain images and metadata`)
            check(before.ready && before.offline && before.capabilities.can_edit === canEdit && refreshed.capabilities.can_edit === canEdit, `offline ${canEdit} restores only previously granted capabilities`)
            check(!session.navigations.length && sockets.length === baselineSockets, `offline ${canEdit} never navigates or opens WebSocket`)
            results.push({ case: `cold-and-refresh-offline-${canEdit}`, before, refreshed }); session.unmount()
        }
        for (const eventType of ['room_members_updated', 'room_deleted']) {
            const roomId = `${prefix}-${eventType}`; await seed(roomId, true)
            const session = await mount(roomId, 'allowed', true)
            await until(() => session.room.yjs.provider.value, 'authorized baseline room provider')
            const baselineSockets = sockets.length; mode = eventType === 'room_deleted' ? '404' : '403'
            sendRoomEvent(session, { type: eventType, roomId, targetUserId: userId })
            await until(() => session.room.localConflict.value, `${eventType} pending decision`)
            await delay(350)
            const before = await snapshot(session, roomId), exported = await exportedJson(session)
            check(!session.navigations.length, `${eventType} waits for user decision before navigating`)
            check(before.images === 0 && !before.metadata && before.pending && before.text === 'pending room draft', `${eventType} clears access caches while retaining pending Yjs data`)
            check(before.conflict?.accessRevoked && exported?.nodes?.[0]?.content?.data === 'pending room draft', `${eventType} exposes working export entry`)
            check(sockets.length === baselineSockets && !before.provider, `${eventType} opens no replacement WebSocket`)
            const decision = eventType === 'room_deleted' ? 'discard' : 'cancel'
            session.room.decideLocalConflict(decision); await until(() => session.navigations.length, `${eventType} navigation after ${decision}`)
            const after = await snapshot(session, roomId)
            check(session.navigations.join() === 'rooms', `${eventType} navigates after ${decision}`)
            check(eventType === 'room_deleted' ? !after.pending && !after.text : after.pending && after.text === 'pending room draft', `${eventType} ${decision} applies before navigation`)
            results.push({ case: eventType, before, after }); session.unmount()
        }
        // Explicit removal is authoritative even if subsequent REST is offline.
        // Record whether the local decision remains reachable before navigation.
        for (const eventType of ['room_members_updated', 'room_deleted']) {
            const roomId = `${prefix}-known-revocation-network-${eventType}`; await seed(roomId, true)
            const session = await mount(roomId, 'allowed', true)
            await until(() => session.room.yjs.provider.value, 'known revocation baseline')
            const baselineSockets = sockets.length; mode = 'offline'
            sendRoomEvent(session, { type: eventType, roomId, targetUserId: userId })
            await delay(600)
            const before = await snapshot(session, roomId), exported = await exportedJson(session)
            check(before.images === 0 && !before.metadata && before.pending && before.text === 'pending room draft', `${eventType} plus network failure preserves pending Yjs only`)
            check(sockets.length === baselineSockets, `${eventType} plus network failure opens no new WebSocket`)
            check(before.conflict?.accessRevoked && exported?.nodes?.[0]?.content?.data === 'pending room draft', `${eventType} plus network failure exposes immediate export decision`)
            check(!session.navigations.length && before.calls.relay === 1, `${eventType} known denial waits for decision without another relay request`)
            session.room.decideLocalConflict('cancel'); await until(() => session.navigations.length, 'known revocation navigation after decision')
            results.push({ case: `known-revocation-network-${eventType}`, before, after: await snapshot(session, roomId) })
            session.unmount()
        }
        return { passed: checks.every(item => item.passed), checks, results,
            scope: 'Actual useCanvasRoom/useYjs, actual conflict dialog/export and Chromium IndexedDB; controlled API and no-network WebSocket objects' }
    } finally { window.WebSocket = NativeSocket }
}
