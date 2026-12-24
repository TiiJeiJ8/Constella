import * as Y from 'yjs'
import { onUnmounted, ref, watch, type ComputedRef, type Ref } from 'vue'
import { exportCanvas } from '@/utils/canvasExport'
import { DEFAULT_CANVAS_EDGE_COLOR } from '@/utils/canvasEdgeDefaults'
import { apiService, type RoomSnapshotItem, type RoomSnapshotState, type RoomSnapshotSummary } from '@/services/api'
import type { ArrowType, MindmapRelationKind } from '@/composables/useYjsEdges'
import { resolveMindmapRelation } from '@/features/mindmap/relationRules'
import { getErrorMessage } from '@/utils/errorHandler'
import { readAiProvenance } from '@/features/ai/adoption'
import { createAiId } from '@/features/ai/id'

interface PointLike {
    x: number
    y: number
}

interface NodeLike {
    id: string
    x: number
    y: number
    width: number
    height: number
    content?: any
    shape?: 'rect' | 'ellipse' | 'diamond'
    fill?: string
    stroke?: string
    rotation?: number
    zIndex?: number
    rectConfig?: {
        fill?: string
        stroke?: string
    }
}

interface EdgeLike {
    id?: string
    sourceId: string
    targetId: string
    sourceAnchor?: string
    targetAnchor?: string
    type?: string
    color?: string
    colorMode?: 'default' | 'custom'
    strokeWidth?: number
    dashArray?: number[]
    startArrow?: string
    endArrow?: string
    storedArrows?: { start?: ArrowType; end?: ArrowType }
    label?: string
    labelPosition?: number
    zIndex?: number
    relationKind?: MindmapRelationKind
    aiAdoption?: { operationId: string; sourceId: string; targetId: string }
}

interface UseCanvasImportExportOptions {
    roomId: string
    isRoomReady: Ref<boolean>
    roomName: Ref<string>
    canvasNodes: ComputedRef<NodeLike[]>
    canvasEdges: ComputedRef<EdgeLike[]>
    canvasStageRef: Ref<any>
    stagePosition: Ref<PointLike>
    stageScale: Ref<number>
    yjs: { doc: Y.Doc | null; isSynced: Ref<boolean> }
    yjsNodes: any
    yjsEdges: any
    canEditCanvas?: Ref<boolean>
    canManageSnapshots?: Ref<boolean>
    t: (key: string, params?: Record<string, unknown>) => string
    toast: { success: (message: string) => void; error: (message: string) => void }
}

export function useCanvasImportExport(options: UseCanvasImportExportOptions) {
    const {
        roomId,
        isRoomReady,
        roomName,
        canvasNodes,
        canvasEdges,
        canvasStageRef,
        stagePosition,
        stageScale,
        yjs,
        yjsNodes,
        yjsEdges,
        canEditCanvas,
        canManageSnapshots,
        t,
        toast
    } = options

    const roomSnapshots = ref<RoomSnapshotSummary[]>([])
    const isSnapshotBusy = ref(false)
    const snapshotsLoading = ref(false)
    const snapshotsError = ref('')
    let isDisposed = false
    let latestListRequest = 0

    function createSnapshotState(): RoomSnapshotState {
        const doc = yjs.doc
        if (!doc) throw new Error('Yjs document is unavailable')

        const serializeMap = (mapName: 'nodes' | 'edges'): RoomSnapshotItem[] => {
            const map = doc.getMap(mapName)

            return Array.from(map.entries()).map(([id, value]) => {
                const rawData: unknown = value instanceof Y.Map ? value.toJSON() : value
                if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
                    throw new Error(`Invalid ${mapName} record`)
                }
                const data = rawData as Record<string, unknown>
                if (mapName === 'nodes' && typeof data.contentText === 'string') {
                    const content = data.content && typeof data.content === 'object'
                        ? data.content as Record<string, unknown>
                        : {}
                    data.content = { ...content, data: data.contentText }
                    delete data.contentText
                }
                return JSON.parse(JSON.stringify({ ...data, id }))
            })
        }

        return {
            nodes: serializeMap('nodes'),
            edges: serializeMap('edges')
        }
    }

    async function loadSnapshots() {
        if (!roomId || !isRoomReady.value || isDisposed) return

        const requestId = ++latestListRequest
        snapshotsLoading.value = true
        snapshotsError.value = ''
        const response = await apiService.getRoomSnapshots(roomId)
        if (isDisposed || requestId !== latestListRequest) return

        snapshotsLoading.value = false
        if (!response.success) {
            snapshotsError.value = getErrorMessage(response.errorCode, t('canvas.history.loadFailed'))
            return
        }

        roomSnapshots.value = response.data?.snapshots || []
    }

    watch(isRoomReady, ready => {
        if (ready) void loadSnapshots()
    }, { immediate: true })

    onUnmounted(() => {
        isDisposed = true
    })

    async function handleSnapshotCreate(snapshotData: { name: string; auto?: boolean }, silentToast = false): Promise<boolean> {
        if (isSnapshotBusy.value || !isRoomReady.value || isDisposed) return false
        if (canManageSnapshots && !canManageSnapshots.value) {
            toast.error(t('canvas.permissionDenied'))
            return false
        }
        if (!yjs.isSynced.value) {
            if (!snapshotData.auto) toast.error(t('canvas.history.waitForSync'))
            return false
        }

        isSnapshotBusy.value = true
        try {
            const response = await apiService.createRoomSnapshot(roomId, {
                name: snapshotData.name,
                auto: Boolean(snapshotData.auto),
                state: createSnapshotState()
            })
            const snapshot = response.data?.snapshot
            if (isDisposed) return false
            if (!response.success || !snapshot) {
                toast.error(getErrorMessage(response.errorCode, t('canvas.history.createFailed')))
                return false
            }

            roomSnapshots.value = [
                { id: snapshot.id, name: snapshot.name, createdAt: snapshot.createdAt, auto: snapshot.auto },
                ...roomSnapshots.value.filter(item => item.id !== snapshot.id)
            ].sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime())
            await loadSnapshots()
            if (isDisposed) return false

            if (!snapshot.auto && !silentToast) {
                toast.success(t('canvas.toast.snapshotCreated'))
            }
            return true
        } catch (error) {
            console.error('[Canvas] Failed to create snapshot:', error)
            toast.error(t('canvas.history.createFailed'))
            return false
        } finally {
            isSnapshotBusy.value = false
        }
    }

    async function handleSnapshotRestore(snapshot: RoomSnapshotSummary) {
        if (isSnapshotBusy.value || !isRoomReady.value || isDisposed) return
        if (canManageSnapshots && !canManageSnapshots.value) {
            toast.error(t('canvas.permissionDenied'))
            return
        }
        if (!yjs.isSynced.value) {
            toast.error(t('canvas.history.waitForSync'))
            return
        }

        isSnapshotBusy.value = true
        try {
            const response = await apiService.restoreRoomSnapshot(roomId, snapshot.id)
            if (isDisposed) return
            if (!response.success || !response.data?.success) {
                toast.error(getErrorMessage(response.errorCode, t('canvas.history.restoreFailed')))
                return
            }
            toast.success(t('canvas.toast.snapshotRestored'))
        } catch (error) {
            console.error('[Canvas] Failed to restore snapshot:', error)
            toast.error(t('canvas.history.restoreFailed'))
        } finally {
            isSnapshotBusy.value = false
        }
    }

    async function handleSnapshotDelete(snapshotId: string) {
        if (isSnapshotBusy.value || !isRoomReady.value || isDisposed) return
        if (canManageSnapshots && !canManageSnapshots.value) {
            toast.error(t('canvas.permissionDenied'))
            return
        }

        isSnapshotBusy.value = true
        try {
            const response = await apiService.deleteRoomSnapshot(roomId, snapshotId)
            if (isDisposed) return
            if (!response.success) {
                toast.error(getErrorMessage(response.errorCode, t('canvas.history.deleteFailed')))
                return
            }

            ++latestListRequest
            snapshotsLoading.value = false
            roomSnapshots.value = roomSnapshots.value.filter(snapshot => snapshot.id !== snapshotId)
        } catch (error) {
            console.error('[Canvas] Failed to delete snapshot:', error)
            toast.error(t('canvas.history.deleteFailed'))
        } finally {
            isSnapshotBusy.value = false
        }
    }

    async function handleTopBarSnapshot(): Promise<boolean> {
        return handleSnapshotCreate({
            name: `${t('canvas.history.snapshot')} ${new Date().toLocaleTimeString(localStorage.getItem('locale') === 'zh-CN' ? 'zh-CN' : 'en-US')}`,
            auto: false
        }, true)
    }

    async function handleExport(options: { format: 'json' | 'png' | 'svg' }) {
        try {
            if (options.format === 'json') {
                const exportData = {
                    version: '1.0',
                    exportedAt: new Date().toISOString(),
                    roomName: roomName.value,
                    nodes: canvasNodes.value.map(node => ({
                        id: node.id,
                        x: node.x,
                        y: node.y,
                        width: node.width,
                        height: node.height,
                        content: node.content,
                        shape: node.shape || 'rect',
                        fill: node.rectConfig?.fill || '#667eea',
                        stroke: node.rectConfig?.stroke || '#5568d3',
                        rotation: node.rotation,
                        zIndex: node.zIndex || 0
                    })),
                    edges: canvasEdges.value.map(edge => ({
                        id: edge.id,
                        sourceId: edge.sourceId,
                        targetId: edge.targetId,
                        sourceAnchor: edge.sourceAnchor,
                        targetAnchor: edge.targetAnchor,
                        type: edge.type,
                        color: edge.color,
                        colorMode: edge.colorMode,
                        strokeWidth: edge.strokeWidth,
                        dashArray: edge.dashArray,
                        startArrow: edge.storedArrows ? edge.storedArrows.start : edge.startArrow,
                        endArrow: edge.storedArrows ? edge.storedArrows.end : edge.endArrow,
                        label: edge.label,
                        labelPosition: edge.labelPosition,
                        zIndex: edge.zIndex,
                        relationKind: edge.relationKind || resolveMindmapRelation(edge).relationKind,
                        aiAdoption: edge.aiAdoption
                    }))
                }

                const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' })
                const url = URL.createObjectURL(blob)
                const link = document.createElement('a')
                link.href = url
                link.download = `${roomName.value}-${Date.now()}.constella.json`
                document.body.appendChild(link)
                link.click()
                document.body.removeChild(link)
                URL.revokeObjectURL(url)

                toast.success(t('canvas.toast.exportSuccess', { format: 'JSON' }))
                return
            }

            const stage = canvasStageRef.value?.getStage?.()
            await exportCanvas(stage, canvasNodes.value, canvasEdges.value, {
                format: options.format,
                filename: `${roomName.value}-${Date.now()}`,
                scale: options.format === 'png' ? 2 : 1,
                backgroundColor: '#ffffff',
                padding: 40
            })

            toast.success(t('canvas.toast.exportSuccess', { format: options.format.toUpperCase() }))
        } catch (error) {
            console.error('[Canvas] Export failed:', error)
            toast.error(t('canvas.toast.exportFailed'))
        }
    }

    function handleImport(data: any) {
        try {
            if (canEditCanvas && !canEditCanvas.value) {
                toast.error(t('canvas.permissionDenied'))
                return
            }
            if (!data || typeof data !== 'object') {
                toast.error(t('canvas.topBar.importError'))
                return
            }

            const nodes = data.nodes || []
            const edges = data.edges || []
            if (!Array.isArray(nodes)) {
                toast.error(t('canvas.topBar.importError'))
                return
            }

            if (nodes.length === 0) {
                toast.success(t('canvas.topBar.importSuccess'))
                return
            }

            const idMap = new Map<string, string>()
            const missingSourceIds = new Map<string, string>()
            let minX = Infinity
            let minY = Infinity

            nodes.forEach((node: NodeLike) => {
                idMap.set(node.id, createAiId())
                minX = Math.min(minX, node.x)
                minY = Math.min(minY, node.y)
            })

            const viewportCenter = {
                x: (window.innerWidth / 2 - stagePosition.value.x) / stageScale.value,
                y: (window.innerHeight / 2 - stagePosition.value.y) / stageScale.value
            }

            const offsetX = viewportCenter.x - minX
            const offsetY = viewportCenter.y - minY

            nodes.forEach((node: NodeLike) => {
                const newId = idMap.get(node.id)!
                const provenance = readAiProvenance(node.content?.metadata?.ai)
                let content = node.content || { kind: 'blank' }
                if (provenance) {
                    const sources = provenance.sources.map(source => {
                        let sourceId = idMap.get(source.nodeId) || missingSourceIds.get(source.nodeId)
                        if (!sourceId) {
                            sourceId = createAiId()
                            missingSourceIds.set(source.nodeId, sourceId)
                        }
                        return { ...source, nodeId: sourceId }
                    })
                    content = {
                        ...content,
                        metadata: { ...content.metadata, ai: { ...provenance, sources } }
                    }
                }

                yjsNodes.createNode({
                    id: newId,
                    x: node.x + offsetX,
                    y: node.y + offsetY,
                    width: node.width || 200,
                    height: node.height || 120,
                    content,
                    shape: node.shape || 'rect',
                    fill: node.fill || '#667eea',
                    stroke: node.stroke || '#5568d3',
                    rotation: node.rotation || 0,
                    zIndex: node.zIndex || 0
                })
            })

            edges.forEach((edge: EdgeLike) => {
                const newSourceId = idMap.get(edge.sourceId)
                const newTargetId = idMap.get(edge.targetId)

                if (newSourceId && newTargetId) {
                    yjsEdges.createEdge({
                        sourceId: newSourceId,
                        targetId: newTargetId,
                        sourceAnchor: edge.sourceAnchor,
                        targetAnchor: edge.targetAnchor,
                        type: edge.type || 'bezier',
                        color: edge.color || DEFAULT_CANVAS_EDGE_COLOR,
                        colorMode: edge.colorMode,
                        strokeWidth: edge.strokeWidth || 2,
                        dashArray: edge.dashArray,
                        startArrow: edge.startArrow as ArrowType | undefined,
                        endArrow: edge.endArrow as ArrowType | undefined,
                        storedArrows: edge.storedArrows,
                        label: edge.label,
                        labelPosition: edge.labelPosition,
                        zIndex: edge.zIndex,
                        relationKind: edge.relationKind || resolveMindmapRelation(edge).relationKind,
                        aiAdoption: edge.aiAdoption && typeof edge.aiAdoption.operationId === 'string' ? {
                            operationId: edge.aiAdoption.operationId,
                            sourceId: idMap.get(edge.aiAdoption.sourceId) || edge.aiAdoption.sourceId,
                            targetId: idMap.get(edge.aiAdoption.targetId) || edge.aiAdoption.targetId
                        } : undefined
                    })
                }
            })

            toast.success(t('canvas.topBar.importSuccess'))
        } catch (error) {
            console.error('[Canvas] Import failed:', error)
            toast.error(t('canvas.topBar.importError'))
        }
    }

    return {
        roomSnapshots,
        isSnapshotBusy,
        snapshotsLoading,
        snapshotsError,
        loadSnapshots,
        handleSnapshotCreate,
        handleSnapshotRestore,
        handleSnapshotDelete,
        handleTopBarSnapshot,
        handleExport,
        handleImport
    }
}

