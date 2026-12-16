import { ref, onUnmounted } from 'vue'
import * as Y from 'yjs'
import { normalizeCanvasEdgeColorMode, resolveCanvasEdgeColor } from '@/utils/canvasEdgeDefaults'
import { inferMindmapRelationKindFromArrows } from '@/features/mindmap/relationRules'

/**
 * 连线类型
 */
export type EdgeType = 'straight' | 'bezier' | 'step'

/**
 * 箭头类型
 */
export type ArrowType = 'none' | 'arrow' | 'diamond' | 'circle'
export type MindmapRelationKind = 'parent-child' | 'bidirectional'
export type CanvasEdgeColorMode = 'default' | 'custom'

/**
 * 连线数据结构
 */
export interface CanvasEdge {
    id: string
    sourceId: string           // 起始节点 ID
    targetId: string           // 目标节点 ID
    sourceAnchor?: string      // 起始锚点 (top, right, bottom, left, center)
    targetAnchor?: string      // 目标锚点
    type: EdgeType             // 连线类型
    color: string              // 颜色
    colorMode?: CanvasEdgeColorMode // default 跟随当前主题；custom 为用户指定颜色
    strokeWidth: number        // 线宽
    dashArray?: number[]       // 虚线数组 [线长, 间隔]
    startArrow: ArrowType      // 起始箭头
    endArrow: ArrowType        // 结束箭头
    /** Actual persisted markers, distinct from renderer fallbacks. */
    storedArrows?: { start?: ArrowType; end?: ArrowType }
    label?: string             // 标签文本
    labelPosition?: number     // 标签位置 (0-1)
    zIndex?: number            // 层级
    relationKind?: MindmapRelationKind // MindMap 关系语义；旧边按实际存储的箭头推导
    aiAdoption?: { operationId: string; sourceId: string; targetId: string }
}

/**
 * 渲染用的连线数据
 */
export interface RenderEdge extends CanvasEdge {
    // 计算后的坐标点
    points: number[]
    // 贝塞尔控制点
    controlPoints?: number[]
}

interface UseYjsEdgesOptions {
    getDoc: () => Y.Doc | null
    onEdgesChange?: (edges: RenderEdge[]) => void
}

/**
 * Yjs 连线同步 Composable
 */
export function useYjsEdges(options: UseYjsEdgesOptions) {
    const { getDoc, onEdgesChange } = options

    const edges = ref<RenderEdge[]>([])
    const syncTick = ref(0)
    let edgesMap: Y.Map<Y.Map<any>> | null = null
    let observer: ((event: any) => void) | null = null
    let doc: Y.Doc | null = null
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

    /**
     * 初始化
     */
    function initialize() {
        const nextDoc = getDoc()
        if (edgesMap && doc !== nextDoc) {
            // Move the deep observer if the owning room composable provides
            // a replacement Y.Doc instance.
            destroy()
        }

        if (edgesMap) {
            // 已初始化，仅同步数据
            syncFromYjs()
            return
        }

        doc = nextDoc
        if (!doc) {
            console.warn('[useYjsEdges] Doc not available')
            return
        }

        edgesMap = doc.getMap('edges')

        // 监听变化
        observer = () => scheduleSyncFromYjs()
        edgesMap.observeDeep(observer)

        // 初始同步
        syncFromYjs()


    }

    /**
     * 从 Yjs 同步连线数据
     */
    function syncFromYjs() {
        if (!edgesMap) return

        const newEdges: RenderEdge[] = []

        edgesMap.forEach((yEdge, edgeId) => {
            if (yEdge instanceof Y.Map) {
                const storedStartArrow = yEdge.get('startArrow') as ArrowType | undefined
                const storedEndArrow = yEdge.get('endArrow') as ArrowType | undefined
                const edge: CanvasEdge = {
                    id: edgeId,
                    sourceId: yEdge.get('sourceId') || '',
                    targetId: yEdge.get('targetId') || '',
                    sourceAnchor: yEdge.get('sourceAnchor') || 'center',
                    targetAnchor: yEdge.get('targetAnchor') || 'center',
                    type: yEdge.get('type') || 'bezier',
                    color: resolveCanvasEdgeColor(yEdge.get('color'), yEdge.get('colorMode')),
                    colorMode: normalizeCanvasEdgeColorMode(yEdge.get('colorMode'), yEdge.get('color')),
                    strokeWidth: yEdge.get('strokeWidth') || 2,
                    dashArray: yEdge.get('dashArray'),
                    startArrow: storedStartArrow || 'none',
                    endArrow: storedEndArrow || 'arrow',
                    storedArrows: { start: storedStartArrow, end: storedEndArrow },
                    label: yEdge.get('label'),
                    labelPosition: yEdge.get('labelPosition') ?? 0.5,
                    zIndex: yEdge.get('zIndex') ?? 0,
                    relationKind: yEdge.get('relationKind') === 'parent-child' || yEdge.get('relationKind') === 'bidirectional'
                        ? yEdge.get('relationKind')
                        : undefined,
                    aiAdoption: yEdge.get('aiAdoption')
                }

                newEdges.push({
                    ...edge,
                    points: [],  // 将在渲染时计算
                    controlPoints: []
                })
            }
        })

        edges.value = newEdges
        syncTick.value += 1

        if (onEdgesChange) {
            onEdgesChange(newEdges)
        }
    }

    /**
     * 创建连线
     */
    type CreateEdgeInput = Omit<CanvasEdge, 'id' | 'startArrow' | 'endArrow' | 'storedArrows'> & {
        id?: string
        startArrow?: ArrowType
        endArrow?: ArrowType
        storedArrows?: { start?: ArrowType; end?: ArrowType }
    }

    function createEdge(edge: CreateEdgeInput): string {
        if (!doc || !edgesMap) {
            console.warn('[useYjsEdges] Cannot create edge: not initialized')
            return ''
        }

        const edgeId = edge.id || `edge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

        doc.transact(() => {
            const yEdge = new Y.Map()
            yEdge.set('sourceId', edge.sourceId)
            yEdge.set('targetId', edge.targetId)
            yEdge.set('sourceAnchor', edge.sourceAnchor || 'center')
            yEdge.set('targetAnchor', edge.targetAnchor || 'center')
            yEdge.set('type', edge.type)
            yEdge.set('color', edge.color || '#000000')
            yEdge.set('colorMode', normalizeCanvasEdgeColorMode(edge.colorMode, edge.color))
            yEdge.set('strokeWidth', edge.strokeWidth)
            if (edge.dashArray) yEdge.set('dashArray', edge.dashArray)
            const startArrow = edge.storedArrows ? edge.storedArrows.start : edge.startArrow
            const endArrow = edge.storedArrows ? edge.storedArrows.end : edge.endArrow
            if (startArrow !== undefined) yEdge.set('startArrow', startArrow)
            if (endArrow !== undefined) yEdge.set('endArrow', endArrow)
            if (edge.label) yEdge.set('label', edge.label)
            yEdge.set('labelPosition', edge.labelPosition ?? 0.5)
            yEdge.set('zIndex', edge.zIndex ?? 0)
            yEdge.set('relationKind', edge.relationKind || inferMindmapRelationKindFromArrows(startArrow, endArrow))
            if (edge.aiAdoption) yEdge.set('aiAdoption', { ...edge.aiAdoption })

            edgesMap!.set(edgeId, yEdge)
        })
        return edgeId
    }

    /**
     * 更新连线
     */
    function updateEdge(edgeId: string, updates: Partial<CanvasEdge>) {
        if (!doc || !edgesMap) return

        const yEdge = edgesMap.get(edgeId)
        if (yEdge && yEdge instanceof Y.Map) {
            const normalizedUpdates: Partial<CanvasEdge> = { ...updates }
            if (Object.prototype.hasOwnProperty.call(updates, 'color') && !Object.prototype.hasOwnProperty.call(updates, 'colorMode')) {
                normalizedUpdates.colorMode = 'custom'
            }
            const changesArrow = Object.prototype.hasOwnProperty.call(updates, 'startArrow')
                || Object.prototype.hasOwnProperty.call(updates, 'endArrow')
            if (changesArrow) {
                // Arrow controls edit the visible endpoints. Persist both values so
                // changing either endpoint cannot leave stale relation metadata.
                const startArrow = updates.startArrow ?? yEdge.get('startArrow') ?? 'none'
                const endArrow = updates.endArrow ?? yEdge.get('endArrow') ?? 'arrow'
                normalizedUpdates.startArrow = startArrow as ArrowType
                normalizedUpdates.endArrow = endArrow as ArrowType
                normalizedUpdates.relationKind = inferMindmapRelationKindFromArrows(startArrow, endArrow)
                delete normalizedUpdates.storedArrows
            }
            doc.transact(() => {
                Object.entries(normalizedUpdates).forEach(([key, value]) => {
                    if (key !== 'id' && value !== undefined) {
                        yEdge.set(key, value)
                    }
                })
            })
        }
    }

    /**
     * 删除连线
     */
    function deleteEdge(edgeId: string) {
        if (!edgesMap) return

        if (edgesMap.has(edgeId)) {
            edgesMap.delete(edgeId)
        }
    }

    /**
     * 删除多条连线
     */
    function deleteEdges(edgeIds: string[]) {
        if (!doc || !edgesMap) return

        doc.transact(() => {
            edgeIds.forEach(id => {
                if (edgesMap!.has(id)) {
                    edgesMap!.delete(id)
                }
            })
        })
    }

    /**
     * 删除与节点相关的所有连线
     */
    function deleteEdgesByNode(nodeId: string) {
        if (!doc || !edgesMap) return

        const idsToDelete: string[] = []

        edgesMap.forEach((yEdge, edgeId) => {
            if (yEdge instanceof Y.Map) {
                if (yEdge.get('sourceId') === nodeId || yEdge.get('targetId') === nodeId) {
                    idsToDelete.push(edgeId)
                }
            }
        })

        if (idsToDelete.length > 0) {
            deleteEdges(idsToDelete)
        }
    }

    /**
     * 获取连线
     */
    function getEdge(edgeId: string): RenderEdge | undefined {
        return edges.value.find(e => e.id === edgeId)
    }

    /**
     * 获取节点的所有连线
     */
    function getEdgesByNode(nodeId: string): RenderEdge[] {
        return edges.value.filter(e => e.sourceId === nodeId || e.targetId === nodeId)
    }

    /**
     * 销毁
     */
    function destroy() {
        if (edgesMap && observer) {
            edgesMap.unobserveDeep(observer)
        }

        if (syncRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
            window.cancelAnimationFrame(syncRafId)
        }

        edgesMap = null
        observer = null
        syncRafId = null
        isSyncScheduled = false
        doc = null
        edges.value = []
    }

    onUnmounted(() => {
        destroy()
    })

    return {
        edges,
        syncTick,
        edgesMap: () => edgesMap,
        initialize,
        createEdge,
        updateEdge,
        deleteEdge,
        deleteEdges,
        deleteEdgesByNode,
        getEdge,
        getEdgesByNode,
        destroy
    }
}
