import { computed, createApp, h, nextTick, reactive, ref } from 'vue'
import VueKonva from 'vue-konva'
import CanvasStage from '../src/components/canvas/CanvasStage.vue'
import NodeHoverPreview from '../src/components/canvas/NodeHoverPreview.vue'
import { i18n } from '../src/locales'
import '../src/style.css'

type Preview = { nodeId: string | null; bounds: { x: number; y: number; width: number; height: number } | null }
let app: ReturnType<typeof createApp> | null = null
let host: HTMLElement | null = null
let stageRef: any
let state: any
let events: Record<string, any[]>
let preview: ReturnType<typeof ref<Preview>>
let hits = 0, hitMs = 0, drawHits = 0, mounts = 0, maxCards = 0
let observer: MutationObserver | null = null
let frameId: number | null = null
let frameTimes: number[] = []
let lastHit: any = null
const pause = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))
const settle = async () => { await nextTick(); await pause() }

export function node(id: string, options: Record<string, unknown> = {}) {
    return {
        id, x: 120, y: 140, width: 200, height: 140, rotation: 0, zIndex: 0,
        shape: 'rect', content: { kind: 'text', data: `Node ${id}\nPreview content remains read only.` },
        rectConfig: { width: 200, height: 140, fill: '#fafaff', stroke: '#64748b', strokeWidth: 2, cornerRadius: 8, shadowBlur: 10 },
        ...options
    }
}

function record(name: string, value: any) {
    ;(events[name] ||= []).push(value)
}

function stage() { return stageRef.value?.getStage() }

function wireMetrics() {
    const nativeStage = stage()
    const layer = nativeStage.getLayers()[1]
    let stageHitDepth = 0
    const originalStageHit = nativeStage.getIntersection
    nativeStage.getIntersection = function (...args: any[]) {
        stageHitDepth++
        try { return originalStageHit.apply(this, args) } finally { stageHitDepth-- }
    }
    const originalHit = layer.getIntersection
    layer.getIntersection = function (...args: any[]) {
        const direct = stageHitDepth === 0
        const start = performance.now()
        const result = originalHit.apply(this, args)
        if (direct) { hits++; hitMs += performance.now() - start; lastHit = { point: args[0], nodeId: result?.findAncestor('.canvas-node', true)?.getAttr('nodeId') || null } }
        return result
    }
    const originalDrawHit = layer.drawHit
    layer.drawHit = function (...args: any[]) { drawHits++; return originalDrawHit.apply(this, args) }
    observer = new MutationObserver(records => {
        for (const record of records) for (const added of record.addedNodes) {
            if (added instanceof Element && added.matches('[data-canvas-hover-preview]')) mounts++
        }
        maxCards = Math.max(maxCards, document.querySelectorAll('[data-canvas-hover-preview]').length)
    })
    observer.observe(host!, { childList: true, subtree: true })
}

export async function mount(config: any = {}) {
    unmount()
    document.documentElement.setAttribute('data-theme', config.theme || 'light')
    document.body.style.margin = '0'
    host = document.createElement('div')
    host.id = 'hover-preview-browser-fixture'
    Object.assign(host.style, { position: 'absolute', left: `${config.left ?? 83}px`, top: `${config.top ?? 61}px`, width: `${config.width ?? 920}px`, height: `${config.height ?? 650}px` })
    document.body.append(host)
    stageRef = ref(null)
    state = reactive({
        nodes: config.nodes || [node('a')], edges: config.edges || [],
        viewport: config.viewport || { x: 80, y: 45, scale: 0.34 },
        readOnly: config.readOnly || false, editor: false, activeTool: 'select', enabled: true,
        remoteCursors: config.remoteCursors || []
    })
    events = {}
    preview = ref({ nodeId: null, bounds: null })
    const current = computed(() => state.nodes.find((item: any) => item.id === preview.value.nodeId))
    app = createApp({ render: () => h('div', {
        style: 'position:absolute;inset:0;isolation:isolate',
        onMouseleave: () => stageRef.value?.cancelHoverPreview()
    }, [
        h(CanvasStage, {
            ref: stageRef, initialViewport: state.viewport, yjsNodes: state.nodes, yjsEdges: state.edges,
            activeTool: state.activeTool, isReadOnly: state.readOnly, isEditorOpen: state.editor,
            hoverPreviewEnabled: state.enabled, remoteCursors: state.remoteCursors,
            onHoverPreviewChange: (value: Preview) => { preview.value = value; record('preview', value) },
            onNodeSelect: (value: any) => record('select', value),
            onNodeDblclick: (value: any) => record('open', value),
            onNodeUpdate: (value: any) => {
                record('update', value)
                state.nodes = state.nodes.map((item: any) => item.id === value.id ? { ...item, ...value } : item)
            },
            onObjectsDelete: (value: any) => record('delete', value),
            onEdgeCreate: (value: any) => record('edge', value),
            onUndo: () => record('undo', true), onRedo: () => record('redo', true),
            onStageTransform: (value: any) => record('transform', value)
        }),
        current.value && preview.value.bounds ? h(NodeHoverPreview, {
            key: current.value.id, content: current.value.content, roomId: 'fixture-room',
            bounds: preview.value.bounds, viewport: { width: config.width ?? 920, height: config.height ?? 650 },
            nodeId: current.value.id,
            onCardEnter: () => stageRef.value?.setHoverPreviewCardActive(true),
            onCardLeave: () => stageRef.value?.setHoverPreviewCardActive(false),
            onDismiss: () => stageRef.value?.dismissHoverPreview()
        }) : null
    ]) })
    app.use(i18n).use(VueKonva)
    app.mount(host)
    await settle()
    wireMetrics()
    resetMetrics()
    return snapshot()
}

export function resetMetrics() { hits = 0; hitMs = 0; drawHits = 0; mounts = 0; maxCards = document.querySelectorAll('[data-canvas-hover-preview]').length; frameTimes = [] }
export async function patch(value: any) { Object.assign(state, value); await settle(); return snapshot() }

export function point(id: string, localX = 0.5, localY = 0.5) {
    const group = stage().findOne((item: any) => item.getAttr('nodeId') === id)
    const item = state.nodes.find((entry: any) => entry.id === id)
    const actual = group.getAbsoluteTransform().point({ x: item.width * localX, y: item.height * localY })
    const rect = stage().content.getBoundingClientRect()
    return JSON.parse(JSON.stringify({ x: rect.left + actual.x * rect.width / stage().width(), y: rect.top + actual.y * rect.height / stage().height() }))
}

export function expectedBounds(id: string) {
    const group = stage().findOne((item: any) => item.getAttr('nodeId') === id)
    const bounds = group.findOne('.node-resize-shape').getClientRect({ skipStroke: true, skipShadow: true })
    const rect = stage().content.getBoundingClientRect()
    return { x: bounds.x * rect.width / stage().width(), y: bounds.y * rect.height / stage().height(), width: bounds.width * rect.width / stage().width(), height: bounds.height * rect.height / stage().height() }
}

export function nativeEvent(name: string, value: any = {}) {
    const surface = stage().content
    if (name === 'touch') surface.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'touch', clientX: value.x, clientY: value.y }))
    else if (name === 'blur') window.dispatchEvent(new Event('blur'))
    else if (name === 'hidden') {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        document.dispatchEvent(new Event('visibilitychange'))
        delete (document as any).hidden
    } else if (name === 'transformstart' || name === 'transformend') {
        const group = stage().findOne((item: any) => item.getAttr('nodeId') === value.id)
        group.fire(name, { target: group }, true)
    } else if (name === 'select') stageRef.value.selectNode(value.id)
    else if (name === 'focus-card') document.querySelector<HTMLElement>('[data-canvas-hover-preview]')?.focus()
    else if (name === 'select-card-text') {
        const text = document.querySelector('[data-canvas-hover-preview] .node-hover-preview__block-text')!
        const range = document.createRange(); range.selectNodeContents(text)
        const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range)
        ;(document.activeElement as HTMLElement)?.blur()
    } else if (name === 'clear-selection') window.getSelection()?.removeAllRanges()
    return snapshot()
}

export function cardPoint() {
    const rect = document.querySelector('[data-canvas-hover-preview]')!.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + Math.min(35, rect.height / 2) }
}

export function snapshot() {
    const nativeStage = stage()
    const card = document.querySelector('[data-canvas-hover-preview]') as HTMLElement | null
    return JSON.parse(JSON.stringify({
        preview: preview?.value, cards: document.querySelectorAll('[data-canvas-hover-preview]').length,
        cardText: card?.innerText || '', cardScroll: card?.scrollTop || 0,
        renderedNodes: nativeStage?.find('.canvas-node').length || 0,
        transform: nativeStage ? { x: nativeStage.x(), y: nativeStage.y(), scale: nativeStage.scaleX() } : null,
        events, metrics: { hits, hitMs, drawHits, mounts, maxCards, frameTimes, lastHit },
        media: { hover: matchMedia('(any-hover: hover) and (any-pointer: fine)').matches, dpr: devicePixelRatio },
        source: state?.nodes
    }))
}

export function sampleFrames(active: boolean) {
    if (frameId !== null) cancelAnimationFrame(frameId)
    frameId = null
    if (!active) return snapshot()
    let previous = 0
    const sample = (now: number) => {
        if (previous) frameTimes.push(now - previous)
        previous = now
        frameId = requestAnimationFrame(sample)
    }
    frameId = requestAnimationFrame(sample)
    return snapshot()
}

export function unmount() {
    observer?.disconnect(); observer = null
    if (frameId !== null) cancelAnimationFrame(frameId)
    frameId = null
    app?.unmount(); app = null
    host?.remove(); host = null
}

;(window as any).__hoverFixture = { mount, patch, point, expectedBounds, snapshot, nativeEvent, cardPoint, resetMetrics, sampleFrames, unmount, node }
