import { ref, onUnmounted } from 'vue'
import * as Y from 'yjs'
import diff from 'fast-diff'
import type { ContentKind, NodeContent, DisplayMode } from '../plugins'

export type { NodeContent, ContentKind, DisplayMode }

export interface CanvasNode {
    id: string
    x: number
    y: number
    width: number
    height: number
    fill: string
    stroke: string
    content: NodeContent
    shape?: 'rect' | 'ellipse' | 'diamond'
    rotation?: number
    scaleX?: number
    scaleY?: number
    zIndex?: number
}

export interface RenderNode {
    id: string
    x: number
    y: number
    width: number
    height: number
    content: NodeContent
    shape: 'rect' | 'ellipse' | 'diamond'
    zIndex: number
    rotation: number
    rectConfig: {
        x: number
        y: number
        width: number
        height: number
        fill: string
        stroke: string
        strokeWidth: number
        cornerRadius: number
        shadowColor: string
        shadowBlur: number
        shadowOffset: { x: number; y: number }
    }
}

interface UseYjsNodesOptions {
    getDoc: () => Y.Doc | null
    onNodesChange?: (nodes: RenderNode[]) => void
    additionalTrackedMaps?: () => Y.Map<any>[]
}

export function createYjsNode(node: CanvasNode): Y.Map<any> {
    const record = new Y.Map<any>()
    for (const key of ['x', 'y', 'width', 'height', 'fill', 'stroke'] as const) record.set(key, node[key])
    const content = new Y.Map<any>()
    content.set('kind', node.content.kind)
    if (node.content.displayMode) content.set('displayMode', node.content.displayMode)
    if (node.content.metadata) content.set('metadata', node.content.metadata)
    record.set('content', content)
    record.set('contentText', new Y.Text(node.content.data || ''))
    record.set('shape', node.shape ?? 'rect')
    for (const key of ['rotation', 'scaleX', 'scaleY', 'zIndex'] as const) {
        if (node[key] !== undefined) record.set(key, node[key])
    }
    return record
}

export function useYjsNodes(options: UseYjsNodesOptions) {
    const { getDoc, onNodesChange, additionalTrackedMaps } = options

    const nodes = ref<RenderNode[]>([])
    const isInitialized = ref(false)
    const canUndo = ref(false)
    const canRedo = ref(false)
    const syncTick = ref(0)

    let doc: Y.Doc | null = null
    let nodesMap: Y.Map<Y.Map<any>> | null = null
    let undoManager: Y.UndoManager | null = null
    let historyGeneration: unknown = 0
    let observer: ((events: Y.YEvent<any>[]) => void) | null = null
    let syncRafId: number | null = null
    let isSyncScheduled = false

    function scheduleSyncFromYjs() {
        if (isSyncScheduled) return
        isSyncScheduled = true

        const run = () => {
            isSyncScheduled = false
            syncRafId = null
            syncFromYjs()
        }

        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
            syncRafId = window.requestAnimationFrame(run)
        } else {
            Promise.resolve().then(run)
        }
    }

    function toRenderNode(node: CanvasNode): RenderNode {
        return {
            id: node.id,
            x: node.x,
            y: node.y,
            width: node.width,
            height: node.height,
            content: node.content,
            shape: node.shape ?? 'rect',
            zIndex: node.zIndex ?? 0,
            rotation: node.rotation ?? 0,
            rectConfig: {
                x: 0,
                y: 0,
                width: node.width,
                height: node.height,
                fill: node.fill,
                stroke: node.stroke,
                strokeWidth: 2,
                cornerRadius: 8,
                shadowColor: 'rgba(0,0,0,0.2)',
                shadowBlur: 10,
                shadowOffset: { x: 0, y: 2 }
            }
        }
    }

    function normalizeContent(rawContent: unknown, yNode: Y.Map<any>): NodeContent {
        const textValue = yNode.get('contentText')
        const textData = textValue instanceof Y.Text ? textValue.toString() : undefined
        if (!rawContent) {
            const text = textData ?? yNode.get('text')
            return text ? { kind: 'markdown', data: String(text) } : { kind: 'blank', data: '' }
        }

        if (rawContent instanceof Y.Map) {
            const content: NodeContent = {
                kind: rawContent.get('kind') || 'blank',
                data: textData ?? rawContent.get('data') ?? ''
            }

            const displayMode = rawContent.get('displayMode')
            const metadata = rawContent.get('metadata')
            if (displayMode) content.displayMode = displayMode
            if (metadata) content.metadata = metadata
            return content
        }

        if (typeof rawContent === 'object' && rawContent !== null) {
            const plain = rawContent as NodeContent
            return {
                kind: plain.kind || 'blank',
                data: textData ?? (plain.data || ''),
                ...(plain.displayMode ? { displayMode: plain.displayMode } : {}),
                ...(plain.metadata ? { metadata: plain.metadata } : {})
            }
        }

        return { kind: 'blank', data: '' }
    }

    function ensureSharedContent(yNode: Y.Map<any>): { content: Y.Map<any>; text: Y.Text } {
        const current = normalizeContent(yNode.get('content'), yNode)
        let content = yNode.get('content')
        if (!(content instanceof Y.Map)) {
            content = new Y.Map<any>()
            content.set('kind', current.kind)
            if (current.displayMode !== undefined) content.set('displayMode', current.displayMode)
            if (current.metadata !== undefined) content.set('metadata', current.metadata)
            yNode.set('content', content)
        } else if (content.has('data')) {
            content.delete('data')
        }
        let text = yNode.get('contentText')
        if (!(text instanceof Y.Text)) {
            text = new Y.Text()
            if (current.data) text.insert(0, current.data)
            yNode.set('contentText', text)
        }
        return { content, text }
    }

    function migrateLegacyContent() {
        if (!doc || !nodesMap) return
        // A local database may finish restoring before the network's first
        // sync, and snapshot restoration can introduce records later too.
        // Check each observed batch rather than migrating only at mount time.
        // The server also canonicalizes legacy records before serving them.
        doc.transact(() => {
            nodesMap?.forEach(yNode => {
                if (yNode instanceof Y.Map) ensureSharedContent(yNode)
            })
        }, 'node-content-migration')
    }

    function createTrackedMaps(): Y.Map<any>[] {
        const trackedMaps: Y.Map<any>[] = []

        if (nodesMap) {
            trackedMaps.push(nodesMap)
        }

        if (additionalTrackedMaps) {
            const additional = additionalTrackedMaps().filter(Boolean)
            trackedMaps.push(...additional)
        }

        return trackedMaps
    }

    function updateUndoRedoState() {
        if (!undoManager) {
            canUndo.value = false
            canRedo.value = false
            return
        }

        canUndo.value = undoManager.undoStack.length > 0
        canRedo.value = undoManager.redoStack.length > 0
    }

    function checkHistoryGeneration(transaction: Y.Transaction) {
        const generation = doc?.getMap('collaboration').get('generation') ?? 0
        if (generation !== historyGeneration || transaction.origin === 'generation-conflict-reset') {
            historyGeneration = generation
            undoManager?.clear()
        }
    }

    function setupUndoManager() {
        const trackedMaps = createTrackedMaps()
        if (trackedMaps.length === 0) return

        if (undoManager) {
            undoManager.destroy()
        }

        undoManager = new Y.UndoManager(trackedMaps, {
            captureTimeout: 500
        })

        undoManager.on('stack-item-added', updateUndoRedoState)
        undoManager.on('stack-item-popped', updateUndoRedoState)
        undoManager.on('stack-cleared', updateUndoRedoState)
        updateUndoRedoState()
    }

    function syncFromYjs() {
        if (!nodesMap) return

        migrateLegacyContent()

        const nextNodes: RenderNode[] = []

        nodesMap.forEach((yNode, nodeId) => {
            if (!(yNode instanceof Y.Map)) return

            const node: CanvasNode = {
                id: nodeId,
                x: yNode.get('x') || 0,
                y: yNode.get('y') || 0,
                width: yNode.get('width') || 150,
                height: yNode.get('height') || 100,
                fill: yNode.get('fill') || '#667eea',
                stroke: yNode.get('stroke') || '#5568d3',
                content: normalizeContent(yNode.get('content'), yNode),
                shape: yNode.get('shape') || 'rect',
                rotation: yNode.get('rotation'),
                scaleX: yNode.get('scaleX'),
                scaleY: yNode.get('scaleY'),
                zIndex: yNode.get('zIndex') ?? 0
            }

            nextNodes.push(toRenderNode(node))
        })

        nodes.value = nextNodes
        syncTick.value += 1
        onNodesChange?.(nextNodes)
    }

    function observeYjs() {
        if (!nodesMap) return

        observer = events => {
            // Text changes must reach the editor before the next browser input
            // task. A requestAnimationFrame delay can leave an editor editing
            // an older string and turn a remote insertion into a local delete.
            if (events.some(event => event.target instanceof Y.Text)) syncFromYjs()
            else scheduleSyncFromYjs()
        }

        nodesMap.observeDeep(observer)
    }

    function initialize() {
        const nextDoc = getDoc()
        if (isInitialized.value && nextDoc !== doc) {
            // Rebind the map observer and UndoManager if the owning room
            // composable provides a new Y.Doc instance.
            destroy()
        }

        if (isInitialized.value) {
            // Reconnect/sync callbacks must not clear the user's undo stack.
            syncFromYjs()
            return
        }

        doc = nextDoc
        if (!doc) {
            console.warn('[useYjsNodes] Doc not available, skipping initialization')
            return
        }

        nodesMap = doc.getMap<Y.Map<any>>('nodes')
        migrateLegacyContent()
        isInitialized.value = true

        setupUndoManager()
        historyGeneration = doc.getMap('collaboration').get('generation') ?? 0
        doc.on('afterTransaction', checkHistoryGeneration)
        observeYjs()
        syncFromYjs()
    }

    function createNode(node: CanvasNode) {
        if (!nodesMap) return
        nodesMap.set(node.id, createYjsNode(node))
    }

    function transactIsolated(action: () => void, origin: unknown): void {
        if (!doc || !undoManager) throw Error('document-unavailable')
        undoManager.trackedOrigins.add(origin)
        undoManager.stopCapturing()
        try { doc.transact(action, origin) }
        finally { undoManager.stopCapturing() }
    }

    function updateNodePosition(nodeId: string, x: number, y: number) {
        if (!doc || !nodesMap) return

        const yNode = nodesMap.get(nodeId)
        if (!(yNode instanceof Y.Map)) return

        doc.transact(() => {
            yNode.set('x', x)
            yNode.set('y', y)
        })
    }

    function updateNode(nodeId: string, updates: Partial<CanvasNode>) {
        if (!doc || !nodesMap) return

        const yNode = nodesMap.get(nodeId)
        if (!(yNode instanceof Y.Map)) return

        doc.transact(() => {
            Object.entries(updates).forEach(([key, value]) => {
                if (key !== 'id' && !key.startsWith('_') && value !== undefined) {
                    if (key === 'content') {
                        const content = value as NodeContent
                        const { content: yContent, text } = ensureSharedContent(yNode)
                        if (content.kind !== undefined) yContent.set('kind', content.kind)
                        if (content.displayMode !== undefined) yContent.set('displayMode', content.displayMode)
                        if (content.metadata !== undefined) yContent.set('metadata', { ...yContent.get('metadata'), ...content.metadata })
                        if (content.data !== undefined && text.toString() !== content.data) {
                            applyTextDiff(text, content.data)
                        }
                    } else {
                        yNode.set(key, value)
                    }
                }
            })
        })
    }

    function updateNodeContent(nodeId: string, data: string) {
        if (!doc || !nodesMap) return

        const yNode = nodesMap.get(nodeId)
        if (!(yNode instanceof Y.Map)) return

        doc.transact(() => {
            const { text } = ensureSharedContent(yNode)
            applyTextDiff(text, data)
        })
    }

    function applyTextDiff(text: Y.Text, value: string) {
        const operations = diff(text.toString(), value)
        let index = 0
        operations.forEach(([operation, part]) => {
            if (operation === 0) index += part.length
            else if (operation === -1) text.delete(index, part.length)
            else {
                text.insert(index, part)
                index += part.length
            }
        })
    }

    function updateNodeKind(nodeId: string, kind: ContentKind) {
        if (!doc || !nodesMap) return

        const yNode = nodesMap.get(nodeId)
        if (!(yNode instanceof Y.Map)) return

        doc.transact(() => {
            ensureSharedContent(yNode).content.set('kind', kind)
        })
    }

    function updateNodeDisplayMode(nodeId: string, displayMode: DisplayMode) {
        if (!doc || !nodesMap) return

        const yNode = nodesMap.get(nodeId)
        if (!(yNode instanceof Y.Map)) return

        doc.transact(() => {
            ensureSharedContent(yNode).content.set('displayMode', displayMode)
        })
    }

    function deleteNode(nodeId: string) {
        if (!nodesMap) return
        if (nodesMap.has(nodeId)) {
            nodesMap.delete(nodeId)
        }
    }

    function deleteNodes(nodeIds: string[]) {
        if (!doc || !nodesMap) return

        doc.transact(() => {
            nodeIds.forEach((id) => {
                if (nodesMap!.has(id)) {
                    nodesMap!.delete(id)
                }
            })
        })
    }

    function getNode(nodeId: string): RenderNode | undefined {
        return nodes.value.find((node) => node.id === nodeId)
    }

    function getNodeText(nodeId: string): Y.Text | null {
        const yNode = nodesMap?.get(nodeId)
        const text = yNode instanceof Y.Map ? yNode.get('contentText') : null
        return text instanceof Y.Text ? text : null
    }

    function undo() {
        if (undoManager && canUndo.value) {
            undoManager.undo()
            updateUndoRedoState()
        }
    }

    function redo() {
        if (undoManager && canRedo.value) {
            undoManager.redo()
            updateUndoRedoState()
        }
    }

    function destroy() {
        doc?.off('afterTransaction', checkHistoryGeneration)
        if (nodesMap && observer) {
            nodesMap.unobserveDeep(observer)
        }

        if (syncRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
            window.cancelAnimationFrame(syncRafId)
        }

        if (undoManager) {
            undoManager.destroy()
        }

        observer = null
        syncRafId = null
        isSyncScheduled = false
        undoManager = null
        nodesMap = null
        doc = null
        isInitialized.value = false
    }

    onUnmounted(() => {
        destroy()
    })

    return {
        nodes,
        nodesMap,
        isInitialized,
        canUndo,
        canRedo,
        syncTick,
        initialize,
        createNode,
        transactIsolated,
        updateNodePosition,
        updateNode,
        updateNodeContent,
        updateNodeKind,
        updateNodeDisplayMode,
        deleteNode,
        deleteNodes,
        getNode,
        getNodeText,
        syncFromYjs,
        destroy,
        undo,
        redo
    }
}
