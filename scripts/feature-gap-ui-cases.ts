import { computed, createApp, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import * as Y from 'yjs'
import '/src/style.css'
import PluginCatalogPane from '/src/components/plugins/PluginCatalogPane.vue'
import RoomCard from '/src/components/rooms/RoomCard.vue'
import { pluginRegistry } from '/src/plugins'
import { useCanvasImportExport } from '/src/composables/useCanvasImportExport'
import { apiService } from '/src/services/api'

function assert(value: unknown, message: string): asserts value {
    if (!value) throw new Error(message)
}
const settle = async () => { await nextTick(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))) }
const fixture = (id: string, engine?: object) => ({ id, name: id, version: '1.0.0', installedAt: '2026-12-01T00:00:00Z', enabled: true, source: 'directory', installDir: `C:/audit/${id}`, manifest: { id, name: id, version: '1.0.0', engine, permissions: ['network.fetch'], nodes: [{ kind: id, label: id, description: id, renderer: 'renderer.js' }] } })

export async function run() {
    localStorage.clear()
    const fixtures = [fixture('legacy'), fixture('incompatible', { pluginApi: 2 }), fixture('compatible', { pluginApi: 1, constella: '^1.4.2' })]
    window.electron = {
        listInstalledPlugins: async () => fixtures,
        listDevelopmentPlugins: async () => [],
        listDevelopmentPluginDiagnostics: async () => []
    } as any
    pluginRegistry.clear()
    pluginRegistry.register({ meta: { kind: 'audit-builtin', label: 'Audit builtin', description: 'Builtin fixture', icon: 'A' }, renderer: {} as any })
    pluginRegistry.setBuiltinKinds(['audit-builtin'])
    pluginRegistry.setInstalledPlugins(fixtures as any)
    const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {}, 'en-US': {} }, missingWarn: false, fallbackWarn: false })
    const host = document.createElement('div'); document.body.append(host)
    const app = createApp({ render: () => h(PluginCatalogPane) }); app.use(i18n); app.mount(host)
    await settle()
    assert(host.textContent?.includes('应用信任'), 'Builtin trust marker was not rendered')
    assert(host.textContent?.includes('没有独立沙箱'), 'Trust boundary was not rendered')
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('.plugin-tab')]
    tabs.find(tab => tab.textContent?.includes('已安装插件'))!.click(); await settle()
    const cards = [...host.querySelectorAll<HTMLElement>('.plugin-card')]
    const findCard = (name: string) => cards.find(card => card.querySelector('.plugin-name')?.textContent === name)!
    assert(findCard('legacy').textContent?.includes('按旧版 API 兼容处理'), 'Legacy compatibility notice missing')
    assert(findCard('legacy').textContent?.includes('声明权限: network.fetch'), 'Permission declaration missing')
    assert(findCard('legacy').querySelector<HTMLInputElement>('input')?.checked, 'Legacy plugin was disabled')
    const incompatible = findCard('incompatible')
    assert(incompatible.textContent?.includes('Plugin API 2'), 'Incompatibility requirement missing')
    assert(incompatible.textContent?.includes('当前宿主'), 'Incompatibility host context missing')
    assert(incompatible.querySelector<HTMLInputElement>('input')?.disabled && !incompatible.querySelector<HTMLInputElement>('input')?.checked, 'Incompatible toggle was enabled')
    assert(findCard('compatible').querySelector<HTMLInputElement>('input')?.checked && !findCard('compatible').querySelector<HTMLInputElement>('input')?.disabled, 'Compatible plugin was disabled')
    i18n.global.locale.value = 'en-US'; await settle()
    assert(host.textContent?.includes('Application trusted'), 'English builtin trust marker missing')
    assert(host.textContent?.includes('Plugin disabled: requires Plugin API 2'), 'English incompatibility diagnostic missing')
    assert(host.textContent?.includes('Declared permissions: network.fetch'), 'English permission declaration missing')
    app.unmount(); host.remove()

    const cardHost = document.createElement('div'); document.body.append(cardHost)
    const cardApp = createApp({ render: () => h(RoomCard, { room: { id: 'audit-room', name: 'Selectable room title', description: 'Selectable room description', creator: 'Fixture', role: 'owner', memberCount: 1 }, showDelete: true }) })
    cardApp.use(i18n); cardApp.mount(cardHost); await settle()
    const title = cardHost.querySelector('.room-name')!
    const selection = window.getSelection()!
    const range = document.createRange(); range.selectNodeContents(title); selection.removeAllRanges(); selection.addRange(range)
    const selectedEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })
    title.dispatchEvent(selectedEvent); await settle()
    assert(!selectedEvent.defaultPrevented && !document.querySelector('.ct-context-menu'), 'Selected text native context menu was intercepted')
    selection.removeAllRanges()
    const input = document.createElement('input'); cardHost.querySelector('.room-card')!.append(input)
    const inputEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    input.dispatchEvent(inputEvent); await settle()
    assert(!inputEvent.defaultPrevented, 'Input native context menu was intercepted')
    const ordinaryEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })
    title.dispatchEvent(ordinaryEvent); await settle()
    assert(ordinaryEvent.defaultPrevented && document.querySelector('.ct-context-menu'), 'Ordinary room context menu did not open')
    assert(document.querySelector('.ct-context-menu')?.textContent?.includes('Delete room'), 'Owner delete action missing')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await settle()
    assert(!document.querySelector('.ct-context-menu'), 'Room menu did not close with Escape')
    cardApp.unmount(); cardHost.remove()

    const shapes = ['rect', 'ellipse', 'diamond'] as const
    const nodes = shapes.map((shape, index) => ({ id: `audit-${shape}`, x: index * 200, y: index * 100, width: 230, height: 150, shape, rotation: (index + 1) * 37, zIndex: index, content: { kind: 'markdown', data: `Shared ${shape}` }, rectConfig: { fill: '#12abef', stroke: '#fedcba' } }))
    const doc = new Y.Doc()
    for (const node of nodes) {
        const yNode = new Y.Map<any>(); doc.getMap('nodes').set(node.id, yNode)
        for (const key of ['x', 'y', 'width', 'height', 'shape', 'rotation', 'zIndex'] as const) yNode.set(key, node[key])
        yNode.set('fill', node.rectConfig.fill); yNode.set('stroke', node.rectConfig.stroke)
        const content = new Y.Map<any>(); content.set('kind', 'markdown'); yNode.set('content', content)
        const text = new Y.Text(); yNode.set('contentText', text); text.insert(0, node.content.data)
    }
    const originalCreate = apiService.createRoomSnapshot
    const originalList = apiService.getRoomSnapshots
    let snapshot: any
    apiService.createRoomSnapshot = (async (_roomId: string, payload: any) => { snapshot = payload.state; return { success: true, data: { snapshot: { id: 'audit-snapshot', name: 'Audit', createdAt: new Date().toISOString() } } } }) as any
    apiService.getRoomSnapshots = (async () => ({ success: true, data: { snapshots: [] } })) as any
    const imported: any[] = []
    let exchange: ReturnType<typeof useCanvasImportExport>
    const exchangeHost = document.createElement('div'); document.body.append(exchangeHost)
    const exchangeApp = createApp({ setup() {
        exchange = useCanvasImportExport({ roomId: 'audit-room', isRoomReady: ref(true), roomName: ref('Audit'), canvasNodes: computed(() => nodes), canvasEdges: computed(() => []), canvasStageRef: ref(null), stagePosition: ref({ x: 0, y: 0 }), stageScale: ref(1), yjs: { doc, isSynced: ref(true) }, yjsNodes: { createNode: (node: any) => imported.push(node) }, yjsEdges: {}, canEditCanvas: ref(true), canManageSnapshots: ref(true), t: key => key, toast: { success() {}, error(message: string) { throw new Error(message) } } })
        return () => h('div')
    } })
    exchangeApp.mount(exchangeHost); await settle()
    const originalUrl = URL.createObjectURL
    const originalClick = HTMLAnchorElement.prototype.click
    let exportedBlob: Blob | undefined
    URL.createObjectURL = (blob: Blob | MediaSource) => { exportedBlob = blob as Blob; return 'blob:audit-export' }
    HTMLAnchorElement.prototype.click = () => {}
    let exported: any
    try {
        await exchange!.handleExport({ format: 'json' })
        assert(exportedBlob, 'Canvas JSON export did not produce a Blob')
        exported = JSON.parse(await exportedBlob.text())
        exchange!.handleImport(exported)
        assert(imported.length === shapes.length, 'Canvas JSON import lost nodes')
        const saved = await exchange!.handleSnapshotCreate({ name: 'Audit' })
        assert(saved && snapshot, 'Snapshot payload was not created')
        for (let index = 0; index < shapes.length; index++) {
            const expected = nodes[index]!
            for (const actual of [exported.nodes[index], imported[index], snapshot.nodes[index]]) {
                assert(actual.shape === expected.shape && actual.rotation === expected.rotation, 'Shape or rotation was lost across JSON/snapshot boundary')
                assert(actual.fill === expected.rectConfig.fill && actual.stroke === expected.rectConfig.stroke, 'Fill or stroke was lost across JSON/snapshot boundary')
                assert(actual.content.data === expected.content.data && !('contentText' in actual), 'Shared text was not serialized as content.data')
            }
        }
    } finally {
        URL.createObjectURL = originalUrl; HTMLAnchorElement.prototype.click = originalClick
        apiService.createRoomSnapshot = originalCreate; apiService.getRoomSnapshots = originalList
        exchangeApp.unmount(); exchangeHost.remove(); doc.destroy()
    }
    return { cases: ['plugin built-in trust marker', 'plugin legacy compatibility notice', 'plugin manifest permissions', 'incompatible plugin disabled and diagnosed', 'Chinese and English plugin states', 'room selected-text native context menu', 'room input native context menu', 'ordinary room owner context menu', 'room menu Escape', 'canvas JSON shape/rotation/fill/stroke round trip', 'snapshot shape/rotation/fill/stroke and Y.Text serialization'] }
}
