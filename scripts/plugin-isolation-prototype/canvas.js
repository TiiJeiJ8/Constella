import { createApp, nextTick } from 'vue'
import VueKonva from 'vue-konva'
import CanvasView from '@/views/CanvasView.vue'
import LazyNodeEditor from '@/components/canvas/LazyNodeEditor.vue'
import RightPanel from '@/components/canvas/RightPanel.vue'
import { i18n } from '@/locales'
import { pluginRegistry } from '@/plugins'
import { blankPlugin } from '@/plugins/blank'
import { textPlugin } from '@/plugins/text'
import { fixtureRooms, useCanvasRoom as useFixtureRoom } from '../validate-hover-preview-view-room'
import '@/style.css'

export function useCanvasRoom(options) {
    const room = useFixtureRoom(options)
    Object.assign(room.awareness, { updateViewMode() {}, updateHoveredNode() {} })
    return room
}

function resetPlugins() {
    pluginRegistry.clear()
    pluginRegistry.register(blankPlugin)
    pluginRegistry.register(textPlugin)
    pluginRegistry.setBuiltinKinds(['blank', 'text'])
    pluginRegistry.setFallback(blankPlugin)
}

async function renderFrame() {
    await nextTick()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

export async function mountCanvas() {
    resetPlugins()
    const roomId = 'plugin-isolation-prototype'
    const root = document.createElement('div')
    root.style.cssText = 'position:fixed;inset:0'
    document.body.append(root)
    const app = createApp(CanvasView, { roomId }).use(i18n).use(VueKonva)
    let renderingError
    app.config.errorHandler = error => {
        renderingError = error
        console.error(error.stack)
    }
    const view = app.mount(root)
    if (renderingError) throw renderingError
    const room = fixtureRooms.get(roomId)
    const stage = () => view.$refs.canvasStageRef
    const cardKind = 'notice-card'
    let resultCount = 0

    function addNode(id, left, top, content) {
        room.nodes.createNode({
            id, x: left, y: top, width: 265, height: 155, fill: '#f4f5fa', stroke: '#aab3ce',
            content: { displayMode: 'full', ...content }
        })
    }

    room.doc.transact(() => {
        addNode('first', 260, 195, { kind: 'text', data: '周四完成展板校对。' })
        addNode('second', 705, 195, { kind: 'text', data: '周五安排布展。' })
        addNode('card', 260, 470, {
            kind: cardKind, data: '记得归还借用的支架。', metadata: { title: '器材提醒', tone: 'info', hostOnly: true }
        })
        for (const [sourceId, label] of [['first', '先校对再布展'], ['card', '器材归还提醒']]) {
            room.edges.createEdge({
                sourceId, targetId: 'second', label, type: 'straight', color: '#667eea',
                strokeWidth: 2, startArrow: 'none', endArrow: 'arrow', relationKind: 'parent-child'
            })
        }
    })
    let cardWrites = 0
    room.doc.getMap('nodes').get('card').observeDeep(() => cardWrites++)
    await renderFrame()

    function fire(id, event, shiftKey = false) {
        const group = stage().getStage().findOne(item => item.getAttr('nodeId') === id)
        if (!group) throw new Error('Expected a visible canvas node: ' + id)
        group.fire(event, { evt: new MouseEvent(event, { button: 0, shiftKey }) })
    }

    async function select(ids) {
        ids.forEach((id, index) => fire(id, 'click', index > 0))
        await nextTick()
        const panel = view.$.subTree.children.find(entry => entry.type === RightPanel)
        return panel.component.props.selectedNodes.map(node => node.id)
    }

    async function close(customOnly = false) {
        if (renderingError) throw renderingError
        const editor = pluginRegistry.getEditor(cardKind)
        const child = view.$.subTree.children.find(entry => entry.type === editor || (!customOnly && entry.type === LazyNodeEditor))
        child?.component?.emit('close')
        await nextTick()
    }

    async function disable() {
        await close(true)
        resetPlugins()
        await nextTick()
    }

    return {
        select,
        async open(id) {
            for (const event of ['click', 'click', 'dblclick']) fire(id, event)
            await renderFrame()
        },
        close,
        async canEdit(enabled) {
            room.roomCapabilities.value.can_edit = enabled
            await nextTick()
        },
        async zoom(scale) {
            stage().zoomBy(scale / stage().getStage().scaleX())
            await renderFrame()
        },
        async mode(displayMode) {
            room.nodes.updateNodeDisplayMode('card', displayMode)
            await renderFrame()
        },
        async label(locale) {
            i18n.global.locale.value = locale
            await select(['card'])
            return root.querySelector('.right-panel .node-kind-option.active .node-kind-name')?.textContent || null
        },
        async register({ kind, labels }, renderer, editor) {
            if (kind !== cardKind) throw new Error('Expected the notice card sample')
            await disable()
            for (const locale of ['en-US', 'zh-CN']) {
                i18n.global.mergeLocaleMessage(locale, { canvas: { nodeTypes: { [kind]: labels[locale] } } })
            }
            pluginRegistry.register({
                meta: { kind, label: labels['en-US'], icon: 'N', description: '', editable: true, supportsCardMode: true },
                renderer, editor
            })
            await renderFrame()
        },
        disable,
        snapshot() {
            room.nodes.syncFromYjs()
            return JSON.parse(JSON.stringify({
                cardWrites,
                nodes: room.nodes.nodes.value.map(({ id, content }) => ({ id, content })),
                edges: room.edges.edges.value.map(({ sourceId, targetId, label }) => ({ sourceId, targetId, label }))
            }))
        },
        async adopt(data, sources) {
            if (!room.roomCapabilities.value.can_edit || !room.yjs.writeEnabled.value) throw new Error('Read-only canvas')
            const id = 'result-' + (++resultCount)
            addNode(id, 705, 470 + (resultCount - 1) * 195, { kind: 'text', data, metadata: { sources: structuredClone(sources) } })
            await renderFrame()
            return id
        },
        teardown() {
            app.unmount()
            pluginRegistry.clear()
            root.remove()
        }
    }
}
