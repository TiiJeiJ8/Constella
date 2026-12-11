import { createApp, h, nextTick, reactive } from 'vue'
import VueKonva from 'vue-konva'
import ElementPlus from 'element-plus'
import * as Y from 'yjs'
import CanvasView from '../src/views/CanvasView.vue'
import { i18n } from '../src/locales'
import { registerPlugins } from '../src/plugins/register'
import { fixtureRooms } from './validate-hover-preview-view-room'
import { fixtureAssets, fixtureApiCalls } from './validate-hover-preview-view-api'
import { imageCacheService } from '../src/services/imageCache'
import '../src/style.css'

const state = reactive({ roomId: 'hover-view-room-one', generation: 0 })
let app: any
let root: HTMLDivElement
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
function componentByName(vnode: any, name: string): any {
    if (!vnode) return null
    if (vnode.component?.type?.__name === name) return vnode.component
    const descendants = [vnode.component?.subTree, ...(Array.isArray(vnode.children) ? vnode.children : [])]
    for (const child of descendants) {
        const found = componentByName(child, name)
        if (found) return found
    }
    return null
}
function component(name: string) { return componentByName(app._instance.subTree, name) }
function room() { return fixtureRooms.get(state.roomId) || [...fixtureRooms.values()][0] }
function stage() { return component('CanvasStage')?.exposed?.getStage() }
function graph() { return component('MindmapCanvas') }
function graphPoint(id = 'fixture-node') {
    const circle = [...document.querySelectorAll<SVGElement>('.cmindmap__node')]
        .find(element => element.dataset.nodeId === id)?.querySelector('.cmindmap__node-core')
    if (!circle) throw new Error(`Graph fixture node is not mounted: ${id}`)
    const rect = circle.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

async function graphPhysics(enabled: boolean) {
    // Use the production parent's settings handler; no engine or DOM mutation.
    component('CanvasView').setupState.handleMindmapSettingChange('physics', enabled)
    await nextTick(); await sleep(100)
}

async function graphContent(name: string) {
    const r = room()
    r.nodes.updateNode('fixture-node', { content: contents[name] })
    await sleep(120); await nextTick()
    return graphPoint()
}
function nodePosition(clientX = 420, clientY = 340) {
    const rect = document.querySelector('.canvas-area')!.getBoundingClientRect()
    const s = stage()
    return { x: (clientX - rect.left - s.x()) / s.scaleX(), y: (clientY - rect.top - s.y()) / s.scaleY() }
}

export const contents: Record<string, any> = {
    text: { kind: 'text', data: 'A readable remote paragraph.\n\nSecond paragraph with enough context to check the card size.' },
    markdown: { kind: 'markdown', data: '# Project notes\n\n**Readable emphasis** and `code`.\n\n- [x] Review geometry\n- [ ] Check thumbnails\n\n> Keep the original content passive.' },
    quote: { kind: 'quote-card', data: 'The important thing is not to stop questioning.', metadata: { author: 'Fixture author' } },
    link: { kind: 'hyperlink', data: 'https://example.com/research/hover-preview', metadata: { title: 'Research reference' } },
    image: { kind: 'image', data: 'constella://uploads/assets/hover-view-room-one/image-one.webp', metadata: { assetId: 'image-one', roomId: 'hover-view-room-one', version: 'image-v1', name: 'Fixture landscape', type: 'image/png' } },
    blank: { kind: 'blank', data: '' },
    unknown: { kind: 'hover-fixture-unknown', data: '<script>never run this</script>', metadata: { title: 'Unknown plugin fixture' } }
}

async function putNode(content: any, clientX = 420, clientY = 340) {
    const r = room()
    const point = nodePosition(clientX, clientY)
    r.doc.transact(() => {
        r.nodes.deleteNodes(r.nodes.nodes.value.map((node: any) => node.id))
        r.nodes.createNode({ id: 'fixture-node', ...point, width: 240, height: 160, fill: '#f4f5fa', stroke: '#aab3ce', content })
    }, 'fixture')
    // Deterministic fixture setup; remoteText below intentionally relies on the
    // production deep observer and RAF without calling this synchronization.
    r.nodes.syncFromYjs()
    await sleep(90); await nextTick()
    return pointForNode()
}

function pointForNode() {
    const node = room().nodes.nodes.value.find((item: any) => item.id === 'fixture-node')
    const s = stage()
    const rect = document.querySelector('.canvas-area')!.getBoundingClientRect()
    return { x: rect.left + s.x() + (node.x + node.width / 2) * s.scaleX(), y: rect.top + s.y() + (node.y + node.height / 2) * s.scaleY() }
}

async function mount() {
    localStorage.clear()
    localStorage.setItem('user_id', 'hover-fixture-user')
    localStorage.setItem('settings', JSON.stringify({ developerMode: false, showCanvasPerformancePanel: false }))
    document.documentElement.dataset.theme = 'light'
    i18n.global.locale.value = 'en-US'
    await registerPlugins()
    root = document.createElement('div'); root.id = 'app'; document.body.append(root)
    app = createApp({ render: () => h(CanvasView, { roomId: state.roomId, key: state.generation }) })
    app.use(i18n); app.use(VueKonva); app.use(ElementPlus); app.mount(root)
    await sleep(600)
    component('CanvasStage').exposed.zoomBy(0.35)
    await sleep(150)
    return putNode(contents.text)
}

async function remoteText(text: string) {
    // Apply an update made by a second Y.Doc, exercising the production Y.Text
    // deep observer and render-node replacement rather than mutating Vue refs.
    const local = room().doc
    const remote = new Y.Doc()
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(local))
    const vector = Y.encodeStateVector(local)
    remote.transact(() => {
        const shared = remote.getMap('nodes').get('fixture-node') as Y.Map<any>
        const value = shared.get('contentText') as Y.Text
        value.delete(0, value.length); value.insert(0, text)
    }, 'remote-fixture')
    Y.applyUpdate(local, Y.encodeStateAsUpdate(remote, vector), 'remote-fixture')
    remote.destroy()
    await sleep(100)
}

async function asset(name = 'Catalogue image v1', version = 'image-v1', present = true) {
    fixtureAssets.set(state.roomId, present ? [{ id: 'image-one', url: '/uploads/assets/image-one.png', name, type: 'image/png', originalHash: version, originalWidth: 960, originalHeight: 600, previewUrl: '/fixture-preview.png' }] : [])
    if (present) {
        const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 600
        const context = canvas.getContext('2d')!
        context.fillStyle = version === 'image-v1' ? '#dceafa' : '#e7ddfa'; context.fillRect(0, 0, 960, 600)
        context.fillStyle = '#465a83'; context.fillRect(40, 40, 880, 70)
        context.font = '44px sans-serif'; context.fillStyle = '#fff'; context.fillText(name, 60, 90)
        context.fillStyle = '#718ab4'; context.fillRect(40, 150, 260, 380); context.fillRect(340, 150, 580, 270)
        context.fillStyle = '#354f78'; context.fillRect(0, 560, 960, 40)
        const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), 'image/png'))
        await imageCacheService.retainRoomAssets({ serverUrl: location.origin, userId: 'hover-fixture-user', roomId: state.roomId }, ['image-one'])
        await imageCacheService.getOrFetch({ serverUrl: location.origin, userId: 'hover-fixture-user', roomId: state.roomId, assetId: 'image-one', version, variant: 'preview', fetchBlob: async () => blob })
    }
    return fixtureApiCalls.filter(call => call.method === 'getAssets').length
}

function rect(selector: string) {
    const element = document.querySelector(selector)
    if (!element) return null
    const r = element.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }
}
function snapshot() {
    const card = document.querySelector<HTMLElement>('.node-hover-preview')
    const style = card ? getComputedStyle(card) : null
    const img = card?.querySelector('img')
    const graphComponent = graph()
    const body = card?.querySelector<HTMLElement>('.node-hover-preview__blocks')
    return {
        roomId: state.roomId, text: card?.innerText || '', card: rect('.node-hover-preview'),
        topbar: rect('.canvas-topbar'), toolbox: rect('.toolbox'), rightPanel: rect('.right-panel'),
        area: rect('.canvas-area'), viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
        image: img ? { complete: img.complete, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, rect: rect('.node-hover-preview img'), frame: rect('.node-hover-preview__image-frame') } : null,
        cardStyle: style ? { fontSize: style.fontSize, color: style.color, background: style.backgroundColor, opacity: style.opacity, transform: style.transform, animation: style.animationName, animationDuration: style.animationDuration, transition: style.transitionDuration } : null,
        assetCalls: fixtureApiCalls.filter(call => call.method === 'getAssets').length,
        mode: component('CanvasView')?.setupState.workspaceMode,
        sourceText: room().nodes.getNodeText('fixture-node')?.toString(),
        body: body ? { rect: rect('.node-hover-preview__blocks'), clientHeight: body.clientHeight, scrollHeight: body.scrollHeight, scrollTop: body.scrollTop } : null,
        preview: { nodeId: component('CanvasView')?.setupState.hoverPreviewNodeId, bounds: component('CanvasView')?.setupState.hoverPreviewBounds, allowed: component('CanvasView')?.setupState.hoverPreviewAllowed },
        canvasStage: component('CanvasStage') ? { enabled: component('CanvasStage').props.hoverPreviewEnabled } : null,
        graph: graphComponent ? {
            viewport: { ...graphComponent.setupState.viewport },
            enabled: graphComponent.props.hoverPreviewEnabled,
            tool: graphComponent.props.activeTool,
            physics: graphComponent.props.viewSettings.physics,
            source: graphComponent.props.nodes.map((node: any) => ({ id: node.id, label: node.label, summary: node.summary })),
            node: graphComponent.exposed.getNodePosition('fixture-node')
        } : null
    }
}

Object.assign(window, { __hoverView: {
    mount, snapshot, putNode, pointForNode, contents, remoteText, asset,
    graphPoint, graphPhysics, graphContent,
    async graphZoom(target: number) {
        const current = graph()
        if (!current) throw new Error('Graph is not mounted')
        for (let step = 0; step < 30; step++) {
            const scale = current.setupState.viewport.scale
            if (Math.abs(scale - target) / target < .08) break
            current.exposed[scale < target ? 'zoomIn' : 'zoomOut']()
            await nextTick()
        }
        await sleep(120)
        return graphPoint()
    },
    async graphFocus(id = 'fixture-node') { graph()?.exposed.focusNode(id); await nextTick(); await sleep(100); return graphPoint(id) },
    diagnostic() {
        const s = stage(), point = pointForNode()
        const container = document.querySelector('.canvas-area')!.getBoundingClientRect()
        return { point, hover: matchMedia('(any-hover: hover) and (any-pointer: fine)').matches, hidden: document.hidden, scale: s?.scaleX(), pointer: s?.getPointerPosition(), hit: s?.getIntersection({x: point.x-container.left, y: point.y-container.top})?.attrs, enabled: component('CanvasStage')?.props?.hoverPreviewEnabled }
    },
    theme(value: string) { document.documentElement.dataset.theme = value },
    async content(name: string, x?: number, y?: number) { return putNode(contents[name], x, y) },
    async changeRoom(remount = false) { state.roomId = state.roomId.endsWith('one') ? 'hover-view-room-two' : 'hover-view-room-one'; if (remount) state.generation++; await nextTick(); await sleep(200) },
    async mode(value: string) { (document.querySelectorAll('.workspace-mode-option')[value === 'canvas' ? 0 : 1] as HTMLButtonElement).click(); await sleep(450) },
    async members(open: boolean) { if (open) (document.querySelector('.members-btn') as HTMLButtonElement).click(); else (document.querySelector('.members-overlay .close-btn') as HTMLButtonElement)?.click(); await sleep(200) },
    async collapse() { (document.querySelector('.collapse-btn-inline, .collapse-btn-standalone') as HTMLButtonElement).click(); await sleep(350) },
    async setBlocker(name: string, value: boolean) {
        const target = { isChatPanelOpen: 'ChatPanel', isRoomSettingsPanelOpen: 'RoomSettingsPanel', isEdgeLabelDialogOpen: 'InputDialog' }[name]
        if (!target) throw new Error(`Unknown modal fixture ${name}`)
        // Exercise the actual child's v-model listener compiled in CanvasView.
        component(target).emit('update:modelValue', value)
        await nextTick()
        return { component: target, open: component(target).props.modelValue }
    },
    async zoom(value: number) { const exposed = component('CanvasStage').exposed; exposed.zoomBy(value / stage().scaleX()); await sleep(100) },
    unmount() { app.unmount(); root.remove() }
} })
