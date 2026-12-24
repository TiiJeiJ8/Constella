<template>
    <div 
        class="canvas-stage-container" 
        ref="containerRef"
        @mouseleave="handleMouseLeave"
        @pointermove.capture="handleHoverPointerMove"
        @pointerdown.capture="cancelHoverPreview"
        @mousedown.capture="handleCanvasMouseDownCapture"
        @contextmenu.capture="handleCanvasContextMenuCapture"
    >
        <ContextMenu
            v-if="contextMenu.open"
            :open="contextMenu.open"
            :x="contextMenu.x"
            :y="contextMenu.y"
            :items="contextMenu.items"
            @select="handleContextMenuSelect"
            @dismiss="closeContextMenu"
        />
        <v-stage
            ref="stageRef"
            :config="stageConfig"
            style="width: 100%; height: 100%"
            @wheel="handleWheel"
            @contextmenu="handleStageContextMenu"
            @mousedown="handleMouseDown"
            @mousemove="handleMouseMove"
            @mouseup="handleMouseUp"
        >
            <!-- 背景网格层 -->
            <v-layer ref="gridLayerRef">
                <v-line
                    v-for="line in gridLines"
                    :key="line.key"
                    :config="line.config"
                />
            </v-layer>

            <!-- 主内容层 -->
            <v-layer ref="mainLayerRef">
                <!-- 连线 -->
                <EdgeRenderer
                    v-for="edge in staticDisplayEdges"
                    :key="edge.id"
                    :edge="edge"
                    :route-geometry="edgeRoutes.get(edge.id).geometry"
                    :default-edge-color="props.defaultEdgeColor"
                    :stage-scale="stageConfig.scaleX"
                    :is-selected="selectedEdgeIds.has(edge.id)"
                    @click="handleEdgeClick"
                    @dblclick="handleEdgeDblClick"
                    @contextmenu="handleEdgeContextMenu"
                />
                
                <!-- 正在创建的连线预览 -->
                <EdgeRenderer
                    v-for="edge in dynamicDisplayEdges"
                    :key="`dynamic-${edge.id}`"
                    :edge="edge"
                    :route-geometry="edgeRoutes.get(edge.id).geometry"
                    :default-edge-color="props.defaultEdgeColor"
                    :stage-scale="stageConfig.scaleX"
                    :is-selected="selectedEdgeIds.has(edge.id)"
                    @click="handleEdgeClick"
                    @dblclick="handleEdgeDblClick"
                    @contextmenu="handleEdgeContextMenu"
                />

                <v-line
                    v-if="edgeCreation.active"
                    :config="{
                        points: [edgeCreation.startX, edgeCreation.startY, edgeCreation.currentX, edgeCreation.currentY],
                        stroke: '#667eea',
                        strokeWidth: 2,
                        dash: [8, 4],
                        opacity: 0.7
                    }"
                />
                
                <!-- 节点（使用 Group 组合，数据来自 Yjs） -->
                <v-group
                    v-for="node in displayNodes"
                    :key="node.id"
                    :config="{
                        name: 'canvas-node',
                        nodeId: node.id,
                        x: node.x,
                        y: node.y,
                        rotation: node.rotation || 0,
                        draggable: !props.isReadOnly
                    }"
                    @click="handleNodeClick(node, $event)"
                    @tap="handleNodeClick(node, $event)"
                    @dblclick="handleNodeDblClick(node, $event)"
                    @dbltap="handleNodeDblClick(node, $event)"
                    @contextmenu="handleNodeContextMenu(node, $event)"
                    @dragstart="handleNodeDragStart(node)"
                    @dragmove="handleNodeDragMove(node, $event)"
                    @dragend="handleNodeDragEnd(node, $event)"
                    @transformstart="handleNodeTransformStart"
                    @transformend="handleNodeTransformEnd(node, $event)"
                >
                    <!-- 远程用户选中高亮边框（在节点背景下面） -->
                    <v-ellipse
                        v-if="remoteSelections.has(node.id) && node.shape === 'ellipse'"
                        :config="getRemoteSelectionConfig(node)"
                    />
                    <v-line
                        v-else-if="remoteSelections.has(node.id) && node.shape === 'diamond'"
                        :config="getRemoteSelectionConfig(node)"
                    />
                    <v-rect
                        v-else-if="remoteSelections.has(node.id)"
                        :config="getRemoteSelectionConfig(node)"
                    />

                    <v-ellipse
                        v-if="node.shape === 'ellipse'"
                        :config="getNodeShapeConfig(node)"
                    />
                    <v-line
                        v-else-if="node.shape === 'diamond'"
                        :config="getNodeShapeConfig(node)"
                    />
                    <v-rect
                        v-else
                        :config="getNodeShapeConfig(node)"
                    />
                    <v-ellipse
                        v-if="selectedNodeIds.has(node.id) && node.shape === 'ellipse'"
                        :config="getLocalSelectionConfig(node)"
                    />
                    <v-line
                        v-else-if="selectedNodeIds.has(node.id) && node.shape === 'diamond'"
                        :config="getLocalSelectionConfig(node)"
                    />
                    <v-rect
                        v-else-if="selectedNodeIds.has(node.id)"
                        :config="getLocalSelectionConfig(node)"
                    />
                    <!-- 内容由 NodeContentOverlay 在 HTML 层渲染 -->
                </v-group>
                
                <!-- 远程用户编辑标签（独立渲染，避免影响 Transformer） -->
                <v-label
                    v-for="node in displayNodes.filter(n => remoteSelections.has(n.id))"
                    :key="`remote-label-${node.id}`"
                    :config="{ 
                        x: node.x + node.width + 6, 
                        y: node.y - 4,
                        listening: false
                    }"
                >
                    <v-tag
                        :config="{
                            fill: getRemoteSelectionDisplay(node.id)?.userColor || '#667eea',
                            cornerRadius: 3,
                            pointerDirection: 'left',
                            pointerWidth: 6,
                            pointerHeight: 10
                        }"
                    />
                    <v-text
                        :config="{
                            text: getRemoteSelectionDisplay(node.id)?.userName || '',
                            fontSize: 11,
                            fontFamily: 'Arial',
                            fill: '#ffffff',
                            padding: 4
                        }"
                    />
                </v-label>
                
                <!-- 框选矩形 -->
                <v-rect
                    v-if="selectionRect.visible"
                    :config="selectionRect.config"
                />
                
                <!-- Transformer 选中效果 -->
                <v-transformer v-if="!props.isReadOnly" ref="transformerRef"
                    :config="{
                        borderEnabled: selectedNodeIds.size <= 1 || isTransformingNode,
                        borderStroke: selectedNodeIds.size > 1 ? '#8998bb' : '#667eea',
                        borderDash: selectedNodeIds.size > 1 ? [5, 5] : [],
                        anchorCornerRadius: selectedNodeIds.size > 1 ? 5 : 0,
                        anchorStroke: selectedNodeIds.size > 1 ? '#7584ef' : 'rgb(0, 161, 255)',
                        padding: selectedNodeIds.size > 1 ? multiSelectionPadding : 0,
                        enabledAnchors: enabledTransformerAnchors,
                        rotateEnabled: transformerRotationEnabled,
                        shouldOverdrawWholeArea: false,
                        ignoreStroke: true
                    }"
                />
            </v-layer>
            
            <!-- 远程光标层 -->
            <v-layer ref="cursorLayerRef" :config="{ listening: false }">
                <v-group
                    v-for="cursor in remoteCursorsInView"
                    :key="cursor.clientId"
                    :config="{ x: cursor.cursor.x, y: cursor.cursor.y }"
                >
                    <!-- 光标箭头 -->
                    <v-line
                        :config="{
                            points: [0, 0, 0, 16, 4, 12, 8, 20, 10, 19, 6, 11, 12, 11],
                            fill: cursor.user.color,
                            closed: true,
                            shadowColor: 'rgba(0,0,0,0.3)',
                            shadowBlur: 2,
                            shadowOffset: { x: 1, y: 1 }
                        }"
                    />
                    <!-- 用户名标签 -->
                    <v-label :config="{ x: 14, y: 14 }">
                        <v-tag
                            :config="{
                                fill: cursor.user.color,
                                cornerRadius: 3
                            }"
                        />
                        <v-text
                            :config="{
                                text: cursor.user.name,
                                fontSize: 11,
                                fontFamily: 'Arial',
                                fill: '#ffffff',
                                padding: 4
                            }"
                        />
                    </v-label>
                </v-group>
            </v-layer>
        </v-stage>
    </div>
</template>

<script>
</script>

<script setup>
import { Stage as VStage, Layer as VLayer, Line as VLine, Group as VGroup, Ellipse as VEllipse, Rect as VRect, Label as VLabel, Tag as VTag, Text as VText, Transformer as VTransformer } from 'vue-konva'
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import Konva from 'konva'
import EdgeRenderer from './EdgeRenderer.vue'
import ContextMenu from '@/components/base/ContextMenu.vue'
import { CursorInterpolationManager } from '@/utils/cursorInterpolation'
import { createCanvasEdgeRouter, edgePathBounds } from '@/utils/edgeRouting'
import { getNodeShapeGeometry } from '@/utils/nodeShapes'
import { createAdaptiveGridLines } from '@/utils/adaptiveCanvasGrid'
import { resolveCanvasNodePaint } from '@/utils/canvasNodePaint'
import { assistantEnabled as assistantPreference } from '@/features/ai/preferences'
import { DEFAULT_CANVAS_EDGE_COLOR } from '@/utils/canvasEdgeDefaults'
import { createCanvasSecondaryGesture, createCanvasPrimaryClickTracker, createCanvasContextMenuGuard } from '@/utils/canvasSecondaryGesture'
import { filterContextMenuActions, isContextMenuActionAllowed } from '@/utils/contextMenuPolicy'
import { createCanvasHoverPreview, CANVAS_HOVER_PREVIEW_SCALE_THRESHOLD } from '@/composables/useCanvasHoverPreview'
import { useUnifiedRafScheduler } from '@/composables/useCanvasStagePerformance'
import { getUnoccludedTransformerAnchors } from './transformerAnchors'

const { locale } = useI18n()

const props = defineProps({
    showAiActions: { type: Boolean, default: true },
    initialViewport: {
        type: Object,
        default: () => ({ x: 0, y: 0, scale: 1 })
    },
    activeTool: {
        type: String,
        default: 'select'
    },
    gridSize: {
        type: Number,
        default: 20
    },
    gridColor: {
        type: String,
        default: '#e0e0e0'
    },
    backgroundColor: {
        type: String,
        default: '#ffffff'
    },
    imageNodeBackgroundColor: {
        type: String,
        default: '#f3f5f8'
    },
    imageNodeBorderColor: {
        type: String,
        default: '#e0e0e0'
    },
    defaultEdgeColor: {
        type: String,
        default: DEFAULT_CANVAS_EDGE_COLOR
    },
    // Yjs 节点数据
    yjsNodes: {
        type: Array,
        default: () => []
    },
    // Yjs 连线数据
    yjsEdges: {
        type: Array,
        default: () => []
    },
    // 远程用户光标
    remoteCursors: {
        type: Array,
        default: () => []
    },
    showRemoteCursors: {
        type: Boolean,
        default: true
    },
    // 编辑器是否打开（打开时禁用 Delete 快捷键）
    isEditorOpen: {
        type: Boolean,
        default: false
    },
    isReadOnly: {
        type: Boolean,
        default: false
    },
    hoverPreviewEnabled: {
        type: Boolean,
        default: true
    }
})

const emit = defineEmits(['zoom-change', 'position-change', 'node-select', 'node-update', 'node-delete', 'node-create', 'node-dblclick', 'ai-generate', 'nodes-copy', 'nodes-duplicate', 'objects-copy', 'objects-duplicate', 'objects-delete', 'canvas-paste', 'cursor-move', 'cursor-leave', 'undo', 'redo', 'stage-transform', 'edge-select', 'edge-create', 'edge-delete', 'edge-dblclick', 'render-stats', 'hover-preview-change'])

// Refs
const assistantEnabled = computed(() => props.showAiActions && assistantPreference.value)
const containerRef = ref(null)
const stageRef = ref(null)
const gridLayerRef = ref(null)
const mainLayerRef = ref(null)
const cursorLayerRef = ref(null)
const transformerRef = ref(null)
const draggingNodeIds = ref(new Set())
const isTransformingNode = ref(false)
const multiSelectionPadding = 10
const transformerAnchorNames = [
    'top-left', 'top-center', 'top-right', 'middle-left',
    'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'
]
const enabledTransformerAnchors = ref([...transformerAnchorNames])
const transformerRotationEnabled = ref(true)
const frameScheduler = useUnifiedRafScheduler()
const contextMenu = ref({
    open: false,
    x: 0,
    y: 0,
    target: { kind: 'canvas', x: 0, y: 0, nodeIds: [], edgeId: '' },
    items: []
})

// 状态
const stageConfig = ref({
    width: 800,
    height: 600,
    draggable: false,
    x: props.initialViewport.x,
    y: props.initialViewport.y,
    scaleX: props.initialViewport.scale,
    scaleY: props.initialViewport.scale
})

const isPanning = ref(false)
const isSpacePressed = ref(false)
const lastPointerPosition = ref({ x: 0, y: 0 })
const secondaryGesture = createCanvasSecondaryGesture()
const primaryClicks = createCanvasPrimaryClickTracker(Konva.dblClickWindow)
const contextMenuGuard = createCanvasContextMenuGuard()

// 选中状态
const selectedNodeIds = ref(new Set())
const selectedEdgeIds = ref(new Set())
const isSelecting = ref(false)
const selectionRect = ref({
    visible: false,
    config: {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        fill: 'rgba(0, 120, 255, 0.1)',
        stroke: '#0078ff',
        strokeWidth: 1,
        dash: [4, 4],
        listening: false
    }
})
const selectionStart = ref({ x: 0, y: 0 })

// 使用传入的 Yjs 节点数据，按 zIndex 排序（低的先渲染，在下面）
const VIEWPORT_CULLING_BUFFER = 300

const viewportRect = computed(() => {
    const stage = stageConfig.value
    const scale = Math.max(0.01, stage.scaleX || 1)
    const buffer = VIEWPORT_CULLING_BUFFER / scale

    const left = -stage.x / scale - buffer
    const top = -stage.y / scale - buffer
    const right = (-stage.x + stage.width) / scale + buffer
    const bottom = (-stage.y + stage.height) / scale + buffer

    return { left, top, right, bottom }
})

function isRectInViewport(x, y, width, height, viewport) {
    const right = x + width
    const bottom = y + height

    return (
        right >= viewport.left &&
        x <= viewport.right &&
        bottom >= viewport.top &&
        y <= viewport.bottom
    )
}

function isNodeInViewport(node, viewport) {
    return isRectInViewport(node.x, node.y, node.width, node.height, viewport)
}

const edgeRoutes = computed(() => {
    const edges = props.yjsEdges || []
    const route = createCanvasEdgeRouter(props.yjsNodes || [], edges, stageConfig.value.scaleX)
    const routes = new Map()
    for (const edge of edges) {
        const geometry = route(edge)
        if (geometry) routes.set(edge.id, { geometry, bounds: edgePathBounds(geometry.sampledPoints) })
    }
    return routes
})

function getNodeShapeConfig(node) {
    const rect = node.rectConfig || {}
    const shape = node.shape || 'rect'
    const paint = resolveCanvasNodePaint(node, {
        background: props.imageNodeBackgroundColor,
        border: props.imageNodeBorderColor
    })
    const base = {
        name: 'node-resize-shape',
        ...getNodeShapeGeometry(node),
        fill: node.content?.kind === 'image' ? paint.fill : rect.fill || paint.fill,
        stroke: node.content?.kind === 'image' ? paint.stroke : rect.stroke || paint.stroke,
        strokeWidth: rect.strokeWidth || 2,
        shadowColor: rect.shadowColor || 'rgba(0,0,0,0.2)',
        shadowBlur: rect.shadowBlur ?? 10,
        shadowOffset: rect.shadowOffset || { x: 0, y: 2 },
        listening: true
    }

    if (shape === 'ellipse' || shape === 'diamond') return base

    return {
        ...base,
        cornerRadius: rect.cornerRadius ?? 8
    }
}

function getLocalSelectionConfig(node) {
    return {
        ...getNodeShapeGeometry(node),
        name: 'local-selection-outline',
        stroke: '#7584ef',
        strokeWidth: 2.5,
        strokeScaleEnabled: false,
        fillEnabled: false,
        listening: false,
        ...(node.shape === 'ellipse' || node.shape === 'diamond' ? {} : { cornerRadius: node.rectConfig?.cornerRadius ?? 8 })
    }
}

function getRemoteSelectionConfig(node) {
    const display = getRemoteSelectionDisplay(node.id)
    const stroke = display?.userColor || '#667eea'
    const base = {
        ...getNodeShapeGeometry(node, 4),
        stroke,
        strokeWidth: 3,
        dash: [8, 4],
        fillEnabled: false,
        listening: false
    }

    if (node.shape === 'ellipse' || node.shape === 'diamond') return base

    return {
        ...base,
        cornerRadius: (node.rectConfig?.cornerRadius || 8) + 4
    }
}

const displayNodes = computed(() => {
    const nodes = props.yjsNodes || []
    const viewport = viewportRect.value
    return nodes
        .filter(node => isNodeInViewport(node, viewport))
        .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
})

function isEdgeInViewport(edge, viewport) {
    const bounds = edgeRoutes.value.get(edge.id)?.bounds
    if (!bounds) return false
    const padding = Math.max(20, (edge.strokeWidth || 2) * 6)
    return bounds.right + padding >= viewport.left && bounds.left - padding <= viewport.right
        && bounds.bottom + padding >= viewport.top && bounds.top - padding <= viewport.bottom
}

// 连线数据（按线段包围盒进行视口裁剪）
const displayEdges = computed(() => {
    const edges = props.yjsEdges || []
    const viewport = viewportRect.value

    return edges
        .filter(edge => isEdgeInViewport(edge, viewport))
        .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
})

const dynamicDisplayEdges = computed(() => {
    const draggingIds = draggingNodeIds.value
    return displayEdges.value.filter(edge =>
        selectedEdgeIds.value.has(edge.id) ||
        draggingIds.has(edge.sourceId) ||
        draggingIds.has(edge.targetId)
    )
})

const staticDisplayEdges = computed(() => {
    const dynamicIds = new Set(dynamicDisplayEdges.value.map(edge => edge.id))
    return displayEdges.value.filter(edge => !dynamicIds.has(edge.id))
})

function emitRenderStats() {
    emit('render-stats', {
        visibleNodes: displayNodes.value.length,
        visibleEdges: displayEdges.value.length
    })
}

// 连线创建状态
const edgeCreation = ref({
    active: false,
    sourceNodeId: '',
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0
})

const hoverPointerMedia = typeof window.matchMedia === 'function'
    ? window.matchMedia('(any-hover: hover) and (any-pointer: fine)')
    : null
const hasHoverPointer = ref(hoverPointerMedia?.matches === true)
let hoverPreviewDisposed = false
const hoverPreview = createCanvasHoverPreview({
    resolveTarget: resolveHoverPreviewTarget,
    isEnabled: isHoverPreviewAvailable,
    onChange: target => emit('hover-preview-change', {
        nodeId: target?.nodeId ?? null,
        bounds: target?.bounds ?? null
    })
})

function isHoverPreviewAvailable() {
    return props.hoverPreviewEnabled && hasHoverPointer.value && !document.hidden
        && props.activeTool === 'select' && !props.isEditorOpen
        && stageConfig.value.scaleX <= CANVAS_HOVER_PREVIEW_SCALE_THRESHOLD
        && !isPanning.value && !isSpacePressed.value && !isSelecting.value
        && !secondaryGesture.active && !edgeCreation.value.active
        && !draggingNodeIds.value.size && !isTransformingNode.value && !contextMenu.value.open
}

function resolveHoverPreviewTarget(point) {
    const stage = stageRef.value?.getNode()
    if (!stage?.content) return null
    const contentRect = stage.content.getBoundingClientRect()
    if (point.x < contentRect.left || point.x > contentRect.right
        || point.y < contentRect.top || point.y > contentRect.bottom) return null

    stage.setPointersPositions({ clientX: point.x, clientY: point.y })
    const pointer = stage.getPointerPosition()
    // Remote cursor decorations are in a separate layer and must not replace
    // the content node under the local pointer.
    const shape = pointer && mainLayerRef.value?.getNode()?.getIntersection(pointer)
    const group = shape?.findAncestor('.canvas-node', true)
    const nodeId = group?.getAttr('nodeId')
    if (!nodeId) return null
    const nodeShape = group.findOne('.node-resize-shape')
    if (!nodeShape) return null
    const bounds = nodeShape.getClientRect({ skipStroke: true, skipShadow: true })
    const cssScaleX = contentRect.width / stage.width()
    const cssScaleY = contentRect.height / stage.height()
    return {
        nodeId,
        bounds: {
            x: bounds.x * cssScaleX,
            y: bounds.y * cssScaleY,
            width: bounds.width * cssScaleX,
            height: bounds.height * cssScaleY
        }
    }
}

function handleHoverPointerMove(event) {
    if (event.pointerType !== 'mouse' || event.buttons || !isStageDomEvent(event)) {
        cancelHoverPreview()
        return
    }
    hoverPreview.move({ x: event.clientX, y: event.clientY })
}

function cancelHoverPreview() {
    hoverPreview.cancel()
}

function dismissHoverPreview() {
    hoverPreview.cancel({ suppress: true })
}

function setHoverPreviewCardActive(active) {
    hoverPreview.setCardActive(active)
}

function handleHoverPointerMediaChange() {
    hasHoverPointer.value = hoverPointerMedia?.matches === true
    if (!hasHoverPointer.value) cancelHoverPreview()
}

function handleHoverVisibilityChange() {
    if (document.hidden) hoverPreview.cancel({ forgetPointer: true })
}

// 光标插帧管理器
const cursorManager = new CursorInterpolationManager()
const interpolatedCursors = ref(new Map())

// 更新插帧后的光标
cursorManager.onUpdate((positions) => {
    interpolatedCursors.value = positions
})

// 过滤有光标位置的远程用户，并应用插帧
const activeCursors = computed(() => props.showRemoteCursors ? (props.remoteCursors || []).filter(user => user.cursor) : [])
const remoteCursorsInView = computed(() => {
    return activeCursors.value.map(user => {
        const interpolated = interpolatedCursors.value.get(user.clientId)
        if (interpolated) {
            return {
                ...user,
                cursor: interpolated
            }
        }
        return user
    })
})

// 监听远程光标变化，更新插帧管理器
watch(activeCursors, users => {
    const currentClientIds = new Set(users.map(user => user.clientId))
    const maxJumpDistance = 800 / Math.max(stageConfig.value.scaleX || 1, 0.01)

    users.forEach(user => {
        cursorManager.updateCursor(user.clientId, user.cursor, maxJumpDistance)
    })

    const existingIds = Array.from(interpolatedCursors.value.keys())
    existingIds.forEach(clientId => {
        if (!currentClientIds.has(clientId)) {
            cursorManager.removeCursor(clientId)
        }
    })
}, { deep: true, immediate: true })

// 计算其他用户正在编辑的节点（nodeId -> 用户信息数组，支持多用户）
const remoteSelections = computed(() => {
    const selections = new Map()
    const cursors = props.remoteCursors || []
    
    cursors.forEach(user => {
        if (user.selection && user.selection.length > 0) {
            user.selection.forEach(nodeId => {
                const userInfo = {
                    userName: user.user?.name || '用户',
                    userColor: user.user?.color || '#667eea'
                }
                
                if (selections.has(nodeId)) {
                    // 已有用户选中此节点，添加到列表
                    selections.get(nodeId).push(userInfo)
                } else {
                    // 第一个用户选中此节点
                    selections.set(nodeId, [userInfo])
                }
            })
        }
    })
    
    return selections
})

// 获取节点的远程选择显示信息（合并多用户名称，混合颜色）
function getRemoteSelectionDisplay(nodeId) {
    const users = remoteSelections.value.get(nodeId)
    if (!users || users.length === 0) return null
    
    // 合并所有用户名
    const names = users.map(u => u.userName).join(', ')
    // 使用第一个用户的颜色作为主色
    const primaryColor = users[0].userColor
    
    return {
        userName: names,
        userColor: primaryColor,
        userCount: users.length
    }
}

// 计算网格线
const gridLines = computed(() => {
    const stage = stageConfig.value
    const scale = Math.max(0.01, Math.min(stage.scaleX || 1, stage.scaleY || 1))
    const bounds = {
        left: -stage.x / scale,
        top: -stage.y / scale,
        right: (-stage.x + stage.width) / scale,
        bottom: (-stage.y + stage.height) / scale
    }

    return createAdaptiveGridLines(bounds, scale, props.gridSize).map(line => ({
        key: line.key,
        config: {
            points: line.points,
            stroke: props.gridColor,
            strokeWidth: line.strokeWidth,
            opacity: line.opacity,
            listening: false
        }
    }))
})

// 滚轮缩放
function handleWheel(e) {
    e.evt.preventDefault()
    cancelHoverPreview()
    
    const stage = stageRef.value.getNode()
    // A wheel event can arrive at a new screen coordinate without a distinct
    // Konva pointer-move event, so refresh the stage pointer from this event
    // before resolving the node under its coordinates.
    if (e.evt) stage.setPointersPositions(e.evt)
    const oldScale = stage.scaleX()
    const pointer = stage.getPointerPosition()
    
    const scaleBy = 1.1
    const newScale = e.evt.deltaY < 0 ? oldScale * scaleBy : oldScale / scaleBy
    
    // 限制缩放范围
    const clampedScale = Math.max(0.1, Math.min(5, newScale))
    
    const mousePointTo = {
        x: (pointer.x - stage.x()) / oldScale,
        y: (pointer.y - stage.y()) / oldScale
    }
    
    const newPos = {
        x: pointer.x - mousePointTo.x * clampedScale,
        y: pointer.y - mousePointTo.y * clampedScale
    }
    
    stageConfig.value.scaleX = clampedScale
    stageConfig.value.scaleY = clampedScale
    stageConfig.value.x = newPos.x
    stageConfig.value.y = newPos.y
    
    emitZoomChange()
    scheduleStageTransformEmit()
    hoverPreview.wheel({ x: e.evt.clientX, y: e.evt.clientY })
}

function isStageDomEvent(event) {
    const stage = stageRef.value?.getNode()
    return Boolean(stage?.content?.contains(event.target))
}

function contextTargetAtPointer(stage, event) {
    stage.setPointersPositions(event)
    const pointer = stage.getPointerPosition()
    const shape = pointer && stage.getIntersection(pointer)
    const nodeGroup = shape?.findAncestor('.canvas-node', true)
    if (nodeGroup) return { kind: 'node', nodeId: nodeGroup.getAttr('nodeId') }
    const edgeGroup = shape?.findAncestor('.canvas-edge', true)
    if (edgeGroup) return { kind: 'edge', edgeId: edgeGroup.getAttr('edgeId') }
    return { kind: 'canvas' }
}

function handleCanvasMouseDownCapture(event) {
    if (!isStageDomEvent(event)) return
    cancelHoverPreview()
    contextMenuGuard.reset()
    if (event.button !== 0) primaryClicks.reset()
    if (event.button === 0) {
        // Clicking empty canvas between two node clicks must start a new
        // primary sequence.  Otherwise Konva's double-click window can span
        // the intervening blank click.
        const target = contextTargetAtPointer(stageRef.value.getNode(), event)
        if (target.kind === 'canvas') primaryClicks.reset()
    }
    if (event.button !== 2 || props.activeTool !== 'select' || props.isEditorOpen) return

    // Stop before Konva sees the secondary button. Its node/Transformer drag
    // machinery and mouse double-click window must only see primary gestures.
    event.preventDefault()
    event.stopPropagation()
    primaryClicks.reset()
    const stage = stageRef.value.getNode()
    closeContextMenu()
    secondaryGesture.begin(
        { x: event.clientX, y: event.clientY },
        { x: stageConfig.value.x, y: stageConfig.value.y },
        contextTargetAtPointer(stage, event)
    )
}

function handleCanvasContextMenuCapture(event) {
    cancelHoverPreview()
    if (props.activeTool !== 'select' || props.isEditorOpen || !isStageDomEvent(event)) return
    // Let keyboard context-menu events reach Konva so the focused stage can
    // open its contextual menu. A mouse right-click may report button=2 or
    // button=-1 depending on whether the browser dispatched it before/after
    // release; both are handled here.
    if (event.button != null && event.button !== -1 && event.button !== 2) return
    const isTrailingContextMenu = contextMenuGuard.consume(event.button)
    if (!secondaryGesture.active && event.button !== 2 && !isTrailingContextMenu) return
    // Some platforms dispatch this on press, others after release. A completed
    // click opens the saved scene at mouseup; neither ordering opens a pan menu.
    event.preventDefault()
    event.stopPropagation()
    primaryClicks.reset()
}

function updateSecondaryPan(event) {
    cancelHoverPreview()
    const position = secondaryGesture.move({ x: event.clientX, y: event.clientY })
    if (!position) return
    if (!isPanning.value) {
        isPanning.value = true
        stageRef.value?.getNode()?.container().style.setProperty('cursor', 'grabbing')
    }
    stageConfig.value.x = position.x
    stageConfig.value.y = position.y
    scheduleStageTransformEmit()
}

function handleWindowMouseMove(event) {
    if (!secondaryGesture.active) return
    event.preventDefault()
    event.stopPropagation()
    if (!(event.buttons & 2)) return cancelSecondaryGesture()
    updateSecondaryPan(event)
}

function handleWindowMouseUp(event) {
    if (!secondaryGesture.active || event.button !== 2) return
    event.preventDefault()
    event.stopPropagation()
    // Include a final position even if the browser did not deliver the last move.
    updateSecondaryPan(event)
    const completed = secondaryGesture.finish()
    if (completed) contextMenuGuard.markSecondaryGestureHandled()
    isPanning.value = false
    const stage = stageRef.value?.getNode()
    stage?.container().style.setProperty('cursor', getCursor())
    if (!completed || completed.dragging || props.isEditorOpen || props.activeTool !== 'select' || !isStageDomEvent(event)) return

    const contextEvent = { evt: event, target: stage, cancelBubble: false }
    if (completed.target.kind === 'node') {
        const node = (props.yjsNodes || []).find(item => item.id === completed.target.nodeId)
        if (node) handleNodeContextMenu(node, contextEvent)
    } else if (completed.target.kind === 'edge') {
        handleEdgeContextMenu(completed.target.edgeId, event)
    } else {
        stage.setPointersPositions(event)
        handleStageContextMenu(contextEvent)
    }
}

function cancelSecondaryGesture() {
    if (!secondaryGesture.active) return
    secondaryGesture.cancel()
    isPanning.value = false
    stageRef.value?.getNode()?.container().style.setProperty('cursor', getCursor())
}

function handleWindowBlur() {
    hoverPreview.cancel({ forgetPointer: true })
    primaryClicks.reset()
    cancelSecondaryGesture()
}

// 鼠标按下
function handleMouseDown(e) {
    cancelHoverPreview()
    if (props.isReadOnly && props.activeTool === 'node') {
        return
    }
    const stage = stageRef.value.getNode()
    
    // 空格键 + 左键 或 手抓工具 = 平移模式
    if (e.evt.button === 0 && (isSpacePressed.value || props.activeTool === 'pan')) {
        isPanning.value = true
        lastPointerPosition.value = stage.getPointerPosition()
        stage.container().style.cursor = 'grabbing'
        return
    }
    
    // 节点工具：点击空白处创建新节点
    if (props.activeTool === 'node' && e.target === stage) {
        const pos = stage.getPointerPosition()
        // 转换为画布坐标
        const canvasPos = {
            x: (pos.x - stage.x()) / stage.scaleX(),
            y: (pos.y - stage.y()) / stage.scaleY()
        }
        
        // 发送创建节点事件
        emit('node-create', {
            x: canvasPos.x,
            y: canvasPos.y
        })
        
        console.log('[CanvasStage] Create node at:', canvasPos)
        return
    }
    
    // 选择工具：点击空白处开始框选
    if (props.activeTool === 'select' && e.target === stage) {
        // 点击空白处取消选中（除非 Ctrl/Shift）
        if (!e.evt.ctrlKey && !e.evt.metaKey && !e.evt.shiftKey) {
            clearSelection()
            selectedEdgeIds.value.clear()
            emit('edge-select', [])
        }
        
        // 开始框选
        isSelecting.value = true
        const pos = stage.getPointerPosition()
        selectionStart.value = {
            x: (pos.x - stage.x()) / stage.scaleX(),
            y: (pos.y - stage.y()) / stage.scaleY()
        }
        selectionRect.value.config.x = selectionStart.value.x
        selectionRect.value.config.y = selectionStart.value.y
        selectionRect.value.config.width = 0
        selectionRect.value.config.height = 0
        selectionRect.value.visible = true
    }
}

// 鼠标移动
function handleMouseMove(e) {
    const stage = stageRef.value.getNode()
    
    // 平移模式
    if (isPanning.value) {
        const pointer = stage.getPointerPosition()
        const dx = pointer.x - lastPointerPosition.value.x
        const dy = pointer.y - lastPointerPosition.value.y
        
        stageConfig.value.x += dx
        stageConfig.value.y += dy
        
        lastPointerPosition.value = pointer
        scheduleStageTransformEmit()
        return
    }
    
    // 连线创建模式
    if (edgeCreation.value.active) {
        const pos = stage.getPointerPosition()
        const canvasPos = {
            x: (pos.x - stage.x()) / stage.scaleX(),
            y: (pos.y - stage.y()) / stage.scaleY()
        }
        updateEdgeCreationPreview(canvasPos.x, canvasPos.y)
        return
    }
    
    // 框选模式
    if (isSelecting.value) {
        const pos = stage.getPointerPosition()
        const currentPos = {
            x: (pos.x - stage.x()) / stage.scaleX(),
            y: (pos.y - stage.y()) / stage.scaleY()
        }
        
        const width = currentPos.x - selectionStart.value.x
        const height = currentPos.y - selectionStart.value.y
        
        selectionRect.value.config.x = width < 0 ? currentPos.x : selectionStart.value.x
        selectionRect.value.config.y = height < 0 ? currentPos.y : selectionStart.value.y
        selectionRect.value.config.width = Math.abs(width)
        selectionRect.value.config.height = Math.abs(height)
    }
    
    // 发送光标位置（节流）
    throttle('cursor-move', () => {
        const pos = stage.getPointerPosition()
        if (pos) {
            const canvasPos = {
                x: (pos.x - stage.x()) / stage.scaleX(),
                y: (pos.y - stage.y()) / stage.scaleY()
            }
            emit('cursor-move', canvasPos)
        }
    }, 50)  // 50ms 节流，约 20fps
}

// 鼠标释放
function handleMouseUp(e) {
    const stage = stageRef.value.getNode()
    
    // 取消连线创建（点击空白处）
    if (edgeCreation.value.active) {
        // 如果是点击在空白处（没有点击到节点），取消连线
        const target = e.target
        if (target === stage || target.getParent() === stage) {
            cancelEdgeCreation()
        }
    }
    
    // 结束平移
    if (isPanning.value) {
        isPanning.value = false
        stage.container().style.cursor = getCursor()
        return
    }
    
    // 结束框选
    if (isSelecting.value) {
        isSelecting.value = false
        
        // 计算框选范围内的节点
        const box = selectionRect.value.config
        const selected = displayNodes.value.filter(node => {
            const nodeBox = {
                x: node.x,
                y: node.y,
                width: node.rectConfig.width,
                height: node.rectConfig.height
            }
            
            // 检查节点是否与框选矩形相交
            return (
                nodeBox.x < box.x + box.width &&
                nodeBox.x + nodeBox.width > box.x &&
                nodeBox.y < box.y + box.height &&
                nodeBox.y + nodeBox.height > box.y
            )
        })
        
        // 更新选中状态
        if (!e.evt.ctrlKey && !e.evt.metaKey && !e.evt.shiftKey) {
            selectedNodeIds.value.clear()
        }
        selected.forEach(node => selectedNodeIds.value.add(node.id))
        
        // 隐藏框选矩形
        selectionRect.value.visible = false
        
        // 更新 Transformer
        updateTransformer()
        
        // 发送选中事件
        emitSelection()
    }
}

// 鼠标离开画布
function handleMouseLeave() {
    frameScheduler.cancel('cursor-move')
    hoverPreview.leaveStage()
    emit('cursor-leave')
}

// 节点点击
function handleNodeClick(node, e) {
    cancelHoverPreview()
    const button = e?.evt?.button
    if (button !== undefined && button !== 0) return
    if (button !== undefined) primaryClicks.record(`node:${node.id}`, e.evt.timeStamp)

    // 阻止事件冒泡（避免触发 stage 点击）
    e.cancelBubble = true
    
    // 连线工具模式
    if (props.activeTool === 'edge') {
        if (props.isReadOnly) return
        if (edgeCreation.value.active) {
            // 完成连线
            finishEdgeCreation(node.id)
        } else {
            // 开始创建连线
            startEdgeCreation(node.id)
        }
        return
    }
    
    if (props.activeTool !== 'select') return
    
    // Modifier selection preserves other object types for mixed operations.
    if (!e.evt.ctrlKey && !e.evt.metaKey && !e.evt.shiftKey) {
        selectedEdgeIds.value.clear()
        emit('edge-select', [])
    }
    
    // Ctrl/Cmd + 点击 = 切换选中状态
    if (e.evt.ctrlKey || e.evt.metaKey) {
        if (selectedNodeIds.value.has(node.id)) {
            selectedNodeIds.value.delete(node.id)
        } else {
            selectedNodeIds.value.add(node.id)
        }
    }
    // Shift + 点击 = 添加到选中
    else if (e.evt.shiftKey) {
        selectedNodeIds.value.add(node.id)
    }
    // 普通点击 = 单选
    else {
        selectedNodeIds.value.clear()
        selectedNodeIds.value.add(node.id)
    }
    
    updateTransformer()
    emitSelection()
    
    console.log('[CanvasStage] Node clicked:', node.id, 'Selected:', Array.from(selectedNodeIds.value))
}

// 节点双击 - 进入编辑模式
function handleNodeDblClick(node, e) {
    cancelHoverPreview()
    const button = e?.evt?.button
    if (button !== undefined && button !== 0) return
    if (secondaryGesture.active) return
    if (button !== undefined && !primaryClicks.isDouble(`node:${node.id}`)) return

    e.cancelBubble = true
    emit('node-dblclick', node.id)
    console.log('[CanvasStage] Node double-clicked:', node.id)
}

function contextMenuLabel(chinese, english) {
    return locale.value.startsWith('zh') ? chinese : english
}

function openContextMenu(target, event, items) {
    cancelHoverPreview()
    primaryClicks.reset()
    const nativeEvent = event?.evt || event
    nativeEvent?.preventDefault?.()
    contextMenu.value = {
        open: true,
        x: nativeEvent?.clientX ?? 0,
        y: nativeEvent?.clientY ?? 0,
        target,
        items
    }
}

function closeContextMenu() {
    contextMenu.value.open = false
}

function selectedObjects() {
    return { nodeIds: Array.from(selectedNodeIds.value), edgeIds: Array.from(selectedEdgeIds.value) }
}

function selectionContextItems() {
    return filterContextMenuActions([
        ...(assistantEnabled.value ? [{ id: 'ai-generate', label: contextMenuLabel('使用 AI 生成', 'Generate with AI'), disabled: selectedNodeIds.value.size === 0 }] : []),
        { id: 'selection-copy', label: contextMenuLabel('复制所选对象', 'Copy selected objects') },
        { id: 'selection-duplicate', label: contextMenuLabel('重复所选对象', 'Duplicate selected objects') },
        { id: 'selection-delete', label: contextMenuLabel('删除所选对象', 'Delete selected objects'), danger: true, separatorBefore: true }
    ], !props.isReadOnly)
}

function openSelectionContextMenu(event) {
    openContextMenu({ kind: 'selection', ...selectedObjects() }, event, selectionContextItems())
}

function nodeContextItems(node) {
    const selectedIds = Array.from(selectedNodeIds.value)
    const hasMultiple = selectedIds.length > 1
    const items = [
        { id: 'node-open', label: contextMenuLabel('打开/编辑', 'Open / edit') },
        ...(assistantEnabled.value ? [{ id: 'ai-generate', label: contextMenuLabel('使用 AI 生成', 'Generate with AI') }] : []),
        { id: 'node-copy', label: contextMenuLabel(hasMultiple ? '复制所选节点' : '复制节点', hasMultiple ? 'Copy selected nodes' : 'Copy node') },
    ]
    items.push(
        { id: 'node-duplicate', label: contextMenuLabel(hasMultiple ? '重复所选节点' : '重复节点', hasMultiple ? 'Duplicate selected nodes' : 'Duplicate node') },
        { id: 'shape-rect', label: contextMenuLabel(node.shape === 'rect' ? '矩形 ✓' : '矩形', node.shape === 'rect' ? 'Rectangle ✓' : 'Rectangle'), separatorBefore: true },
        { id: 'shape-ellipse', label: contextMenuLabel(node.shape === 'ellipse' ? '椭圆 ✓' : '椭圆', node.shape === 'ellipse' ? 'Ellipse ✓' : 'Ellipse') },
        { id: 'shape-diamond', label: contextMenuLabel(node.shape === 'diamond' ? '菱形 ✓' : '菱形', node.shape === 'diamond' ? 'Diamond ✓' : 'Diamond') },
        { id: 'node-front', label: contextMenuLabel('置于顶层', 'Bring to front'), separatorBefore: true },
        { id: 'node-back', label: contextMenuLabel('置于底层', 'Send to back') },
        { id: 'node-delete', label: contextMenuLabel('删除节点', 'Delete node'), danger: true, separatorBefore: true }
    )
    return filterContextMenuActions(items, !props.isReadOnly)
}

function edgeContextItems() {
    const items = [
        { id: 'edge-edit', label: contextMenuLabel('编辑连线标签', 'Edit edge label') },
        { id: 'edge-delete', label: contextMenuLabel('删除连线', 'Delete edge'), danger: true, separatorBefore: true }
    ]
    return filterContextMenuActions(items, !props.isReadOnly)
}

function canvasContextItems() {
    const items = [
        { id: 'canvas-create-node', label: contextMenuLabel('在此创建节点', 'Create node here') },
        { id: 'canvas-paste', label: contextMenuLabel('粘贴节点', 'Paste nodes'), separatorBefore: true }
    ]
    items.push({ id: 'canvas-select-all', label: contextMenuLabel('全选对象', 'Select all'), separatorBefore: items.length > 0 })
    items.push({ id: 'canvas-fit-view', label: contextMenuLabel('适合所有对象', 'Fit all objects') })
    items.push({ id: 'canvas-reset-view', label: contextMenuLabel('还原视图', 'Reset view') })
    if (selectedNodeIds.value.size || selectedEdgeIds.value.size) {
        items.push({
            id: 'canvas-clear-selection',
            label: contextMenuLabel('清除选择', 'Clear selection'),
            separatorBefore: items.length > 0
        })
    }
    return filterContextMenuActions(items, !props.isReadOnly)
}

function resetCanvasView() {
    cancelHoverPreview()
    stageConfig.value.scaleX = 1
    stageConfig.value.scaleY = 1
    stageConfig.value.x = 0
    stageConfig.value.y = 0
    emitZoomChange()
    scheduleStageTransformEmit()
}

function fitCanvasView() {
    cancelHoverPreview()
    const nodes = props.yjsNodes || []
    if (!nodes.length) {
        resetCanvasView()
        return
    }
    const padding = 80
    const left = Math.min(...nodes.map(node => Number(node.x) || 0))
    const top = Math.min(...nodes.map(node => Number(node.y) || 0))
    const right = Math.max(...nodes.map(node => (Number(node.x) || 0) + Math.max(1, Number(node.width) || 1)))
    const bottom = Math.max(...nodes.map(node => (Number(node.y) || 0) + Math.max(1, Number(node.height) || 1)))
    const boundsWidth = Math.max(1, right - left)
    const boundsHeight = Math.max(1, bottom - top)
    const availableWidth = Math.max(1, stageConfig.value.width - padding * 2)
    const availableHeight = Math.max(1, stageConfig.value.height - padding * 2)
    const scale = Math.max(0.1, Math.min(5, availableWidth / boundsWidth, availableHeight / boundsHeight))
    stageConfig.value.scaleX = scale
    stageConfig.value.scaleY = scale
    stageConfig.value.x = (stageConfig.value.width - boundsWidth * scale) / 2 - left * scale
    stageConfig.value.y = (stageConfig.value.height - boundsHeight * scale) / 2 - top * scale
    emitZoomChange()
    scheduleStageTransformEmit()
}

function zoomCanvasView(factor) {
    cancelHoverPreview()
    const previousScale = Math.max(0.01, stageConfig.value.scaleX || 1)
    const scale = Math.max(0.1, Math.min(5, previousScale * factor))
    const centerX = stageConfig.value.width / 2
    const centerY = stageConfig.value.height / 2
    const worldX = (centerX - stageConfig.value.x) / previousScale
    const worldY = (centerY - stageConfig.value.y) / previousScale

    stageConfig.value.scaleX = scale
    stageConfig.value.scaleY = scale
    stageConfig.value.x = centerX - worldX * scale
    stageConfig.value.y = centerY - worldY * scale
    emitZoomChange()
    scheduleStageTransformEmit()
}

function handleNodeContextMenu(node, event) {
    event.cancelBubble = true
    if (props.isEditorOpen) return closeContextMenu()

    if (!selectedNodeIds.value.has(node.id)) {
        selectedNodeIds.value.clear()
        selectedNodeIds.value.add(node.id)
        selectedEdgeIds.value.clear()
        emit('edge-select', [])
        updateTransformer()
        emitSelection()
    }

    if (selectedNodeIds.value.size + selectedEdgeIds.value.size > 1) {
        return openSelectionContextMenu(event)
    }

    const nodeIds = Array.from(selectedNodeIds.value)
    openContextMenu({ kind: 'node', nodeId: node.id, nodeIds }, event, nodeContextItems(node))
}

function openNodeContextMenu(nodeId, event) {
    const node = (props.yjsNodes || []).find(item => item.id === nodeId)
    if (!node) return false
    handleNodeContextMenu(node, event)
    return true
}

function handleEdgeContextMenu(edgeId, event) {
    if (props.isEditorOpen) return closeContextMenu()

    if (selectedEdgeIds.value.has(edgeId) && selectedNodeIds.value.size + selectedEdgeIds.value.size > 1) {
        return openSelectionContextMenu(event)
    }

    const items = edgeContextItems()
    if (!items.length) return closeContextMenu()

    selectedNodeIds.value.clear()
    emitSelection()
    selectedEdgeIds.value.clear()
    selectedEdgeIds.value.add(edgeId)
    updateTransformer()
    emitSelection()
    emit('edge-select', [edgeId])

    openContextMenu({ kind: 'edge', edgeId }, event, items)
}

function handleStageContextMenu(event) {
    if (props.isEditorOpen) return closeContextMenu()

    const target = event.target
    const nodeShape = target?.findAncestor?.('.canvas-node', true)
    if (nodeShape) {
        const nodeId = nodeShape.getAttr('nodeId')
        const node = (props.yjsNodes || []).find(item => item.id === nodeId)
        if (node) return handleNodeContextMenu(node, event)
    }

    if (target !== stageRef.value?.getNode()) return closeContextMenu()

    const items = canvasContextItems()
    if (!items.length) return closeContextMenu()

    const stage = stageRef.value?.getNode()
    const pointer = stage?.getPointerPosition()
    const point = pointer && stage
        ? { x: (pointer.x - stage.x()) / stage.scaleX(), y: (pointer.y - stage.y()) / stage.scaleY() }
        : { x: 0, y: 0 }
    openContextMenu({ kind: 'canvas', ...point }, event, items)
}

function handleContextMenuSelect(action) {
    if (!isContextMenuActionAllowed(action, !props.isReadOnly)) return
    const target = contextMenu.value.target
    if (action === 'ai-generate' && assistantEnabled.value && (target.kind === 'node' || target.kind === 'selection')) {
        const nodeIds = target.nodeIds.length ? target.nodeIds : target.kind === 'node' ? [target.nodeId] : []
        if (nodeIds.length) emit('ai-generate', nodeIds)
        return
    }
    if (target.kind === 'selection') {
        const selection = { nodeIds: target.nodeIds, edgeIds: target.edgeIds }
        if (action === 'selection-copy') emit('objects-copy', selection)
        else if (action === 'selection-duplicate') emit('objects-duplicate', selection)
        else if (action === 'selection-delete') {
            clearSelection()
            selectedEdgeIds.value.clear()
            emit('edge-select', [])
            emit('objects-delete', selection)
        }
        return
    }
    if (target.kind === 'canvas') {
        if (action === 'canvas-create-node' && !props.isReadOnly) {
            emit('node-create', { x: target.x, y: target.y })
        } else if (action === 'canvas-clear-selection') {
            clearSelection()
            selectedEdgeIds.value.clear()
            emit('edge-select', [])
        } else if (action === 'canvas-paste') {
            emit('canvas-paste', { x: target.x, y: target.y })
        } else if (action === 'canvas-select-all') {
            selectedNodeIds.value = new Set((props.yjsNodes || []).map(node => node.id))
            selectedEdgeIds.value = new Set((props.yjsEdges || []).map(edge => edge.id))
            updateTransformer()
            emitSelection()
            emit('edge-select', Array.from(selectedEdgeIds.value))
        } else if (action === 'canvas-fit-view') {
            fitCanvasView()
        } else if (action === 'canvas-reset-view') {
            resetCanvasView()
        }
        return
    }

    if (target.kind === 'node') {
        if (action === 'node-open') {
            emit('node-dblclick', target.nodeId)
            return
        }
        if (action === 'node-copy') {
            emit('nodes-copy', target.nodeIds.length ? target.nodeIds : [target.nodeId])
            return
        }
        if (action === 'node-duplicate' && !props.isReadOnly) {
            emit('nodes-duplicate', target.nodeIds.length ? target.nodeIds : [target.nodeId])
            return
        }
        if (action === 'node-delete' && !props.isReadOnly) {
            const nodeIds = target.nodeIds.length ? target.nodeIds : [target.nodeId]
            clearSelection()
            emit('node-delete', nodeIds)
            return
        }
        if (action.startsWith('shape-') && !props.isReadOnly) {
            const shape = action.slice('shape-'.length)
            if (shape === 'rect' || shape === 'ellipse' || shape === 'diamond') {
                target.nodeIds.forEach(id => emit('node-update', { id, shape }))
            }
            return
        }
        if ((action === 'node-front' || action === 'node-back') && !props.isReadOnly) {
            const values = (props.yjsNodes || []).map(node => Number(node.zIndex) || 0)
            const zIndex = action === 'node-front'
                ? Math.max(0, ...values) + 1
                : Math.min(0, ...values) - 1
            target.nodeIds.forEach(id => emit('node-update', { id, zIndex }))
        }
        return
    }

    if (target.kind === 'edge') {
        if (action === 'edge-edit' && !props.isReadOnly) {
            emit('edge-dblclick', target.edgeId)
        } else if (action === 'edge-delete' && !props.isReadOnly) {
            selectedEdgeIds.value.clear()
            emit('edge-select', [])
            emit('edge-delete', [target.edgeId])
        }
    }
}

// 连线点击
function handleEdgeClick(edgeId, event) {
    cancelHoverPreview()
    const nativeEvent = event?.evt || event
    if (nativeEvent?.button !== undefined && nativeEvent.button !== 0) return
    if (nativeEvent?.button !== undefined) primaryClicks.record(`edge:${edgeId}`, nativeEvent.timeStamp)
    const additive = nativeEvent?.ctrlKey || nativeEvent?.metaKey || nativeEvent?.shiftKey
    if (!additive) {
        selectedNodeIds.value.clear()
        selectedEdgeIds.value.clear()
    }
    if (additive && selectedEdgeIds.value.has(edgeId)) selectedEdgeIds.value.delete(edgeId)
    else selectedEdgeIds.value.add(edgeId)
    updateTransformer()
    emitSelection()
    emit('edge-select', Array.from(selectedEdgeIds.value))
    console.log('[CanvasStage] Edge clicked:', edgeId)
}

// 连线双击 - 编辑标签
function handleEdgeDblClick(edgeId) {
    cancelHoverPreview()
    if (props.isReadOnly || !primaryClicks.isDouble(`edge:${edgeId}`)) {
        return
    }
    emit('edge-dblclick', edgeId)
    console.log('[CanvasStage] Edge double-clicked:', edgeId)
}

// 开始创建连线
function startEdgeCreation(nodeId) {
    cancelHoverPreview()
    const node = props.yjsNodes?.find(n => n.id === nodeId)
    if (!node) return
    
    const centerX = node.x + node.width / 2
    const centerY = node.y + node.height / 2
    
    edgeCreation.value = {
        active: true,
        sourceNodeId: nodeId,
        startX: centerX,
        startY: centerY,
        currentX: centerX,
        currentY: centerY
    }
    
    console.log('[CanvasStage] Edge creation started from:', nodeId)
}

// 更新连线预览位置
function updateEdgeCreationPreview(x, y) {
    if (!edgeCreation.value.active) return
    edgeCreation.value.currentX = x
    edgeCreation.value.currentY = y
}

// 完成连线创建
function finishEdgeCreation(targetNodeId) {
    if (!edgeCreation.value.active) return
    
    const sourceId = edgeCreation.value.sourceNodeId
    
    // 不能连接到自己
    if (sourceId === targetNodeId) {
        cancelEdgeCreation()
        return
    }
    
    emit('edge-create', {
        sourceId,
        targetId: targetNodeId,
        type: 'bezier',
        color: DEFAULT_CANVAS_EDGE_COLOR,
        colorMode: 'default',
        strokeWidth: 2,
        startArrow: 'none',
        endArrow: 'arrow'
    })
    
    console.log('[CanvasStage] Edge created:', sourceId, '->', targetNodeId)
    cancelEdgeCreation()
}

// 取消连线创建
function cancelEdgeCreation() {
    edgeCreation.value = {
        active: false,
        sourceNodeId: '',
        startX: 0,
        startY: 0,
        currentX: 0,
        currentY: 0
    }
}

// 节流函数：限制函数执行频率
function throttle(key, fn, delay = 16) {
    frameScheduler.schedule(key, fn, { minInterval: delay, trailing: true })
}

// 节点拖拽开始
function handleNodeDragStart(node) {
    cancelHoverPreview()
    if (props.isReadOnly) {
        return
    }
    draggingNodeIds.value.add(node.id)
    // 如果拖拽的节点不在选中列表中，则单选它
    if (!selectedNodeIds.value.has(node.id)) {
        selectedNodeIds.value.clear()
        selectedNodeIds.value.add(node.id)
        updateTransformer()
        emitSelection()
    }
}

// 节点拖拽中（实时同步）
function handleNodeDragMove(node, e) {
    if (props.isReadOnly) {
        return
    }
    const group = e.target
    const newX = group.x()
    const newY = group.y()
    
    // 节流：约60fps，避免发送过多更新
    throttle(`drag-${node.id}`, () => {
        emit('node-update', {
            id: node.id,
            x: newX,
            y: newY,
            _realtime: true  // 标记为实时更新
        })
    }, 16)
    
    // 拖动节点时也更新光标位置
    const stage = stageRef.value.getNode()
    throttle('cursor-move', () => {
        const pos = stage.getPointerPosition()
        if (pos) {
            const canvasPos = {
                x: (pos.x - stage.x()) / stage.scaleX(),
                y: (pos.y - stage.y()) / stage.scaleY()
            }
            emit('cursor-move', canvasPos)
        }
    }, 50)
}

// 节点拖拽结束
function handleNodeDragEnd(node, e) {
    if (props.isReadOnly) {
        return
    }
    draggingNodeIds.value.delete(node.id)
    const group = e.target
    const newX = group.x()
    const newY = group.y()
    
    // 发送节点更新事件（同步到 Yjs）
    emit('node-update', {
        id: node.id,
        x: newX,
        y: newY
    })
    
    // 更新 Transformer 位置
    updateTransformer()
    
    console.log('[CanvasStage] Node moved:', node.id, { x: newX, y: newY })
}

// 节点变换结束（缩放、旋转）
function handleNodeTransformStart() {
    isTransformingNode.value = true
    cancelHoverPreview()
}

function handleNodeTransformEnd(node, e) {
    isTransformingNode.value = false
    cancelHoverPreview()
    if (props.isReadOnly) {
        return
    }
    const group = e.target
    const shape = group.findOne('.node-resize-shape')
    if (!shape) return
    
    // 把 Transformer 的缩放折算成节点尺寸，底层几何形状由当前 shape 重绘。
    const newWidth = Math.max(50, node.width * group.scaleX())
    const newHeight = Math.max(50, node.height * group.scaleY())
    
    // 重置缩放比例（因为我们已经将缩放转换为实际尺寸）
    group.scaleX(1)
    group.scaleY(1)
    
    // 发送节点更新事件（包含实际尺寸）
    emit('node-update', {
        id: node.id,
        x: group.x(),
        y: group.y(),
        width: newWidth,
        height: newHeight,
        rotation: group.rotation()
    })
    
    console.log('[CanvasStage] Node transformed:', node.id, {
        x: group.x(),
        y: group.y(),
        width: newWidth,
        height: newHeight,
        rotation: group.rotation()
    })
}

// 获取光标样式
function getCursor() {
    switch (props.activeTool) {
        case 'pan':
            return 'grab'
        case 'node':
            return 'crosshair'
        case 'edge':
            return 'crosshair'
        default:
            return 'default'
    }
}

// 发送缩放变化事件
function emitZoomChange() {
    const zoom = Math.round(stageConfig.value.scaleX * 100)
    emit('zoom-change', zoom)
}

function scheduleStageTransformEmit() {
    frameScheduler.schedule('stage-transform', () => {
        emitPositionChange()
        emitStageTransform()
    }, { minInterval: 16, trailing: true })
}

// 发送位置变化事件
function emitPositionChange() {
    const position = {
        x: Math.round(-stageConfig.value.x / stageConfig.value.scaleX),
        y: Math.round(-stageConfig.value.y / stageConfig.value.scaleY)
    }
    emit('position-change', position)
}

// 发送 stage 变换事件（用于内容叠加层同步）
function emitStageTransform() {
    emit('stage-transform', {
        scale: stageConfig.value.scaleX,
        x: stageConfig.value.x,
        y: stageConfig.value.y
    })
}

// 发送选中事件
function emitSelection() {
    const selectedIds = Array.from(selectedNodeIds.value)
    emit('node-select', selectedIds)
}

// 清除选中
function clearSelection() {
    selectedNodeIds.value.clear()
    enabledTransformerAnchors.value = [...transformerAnchorNames]
    if (transformerRef.value) {
        const transformer = transformerRef.value.getNode()
        transformer.nodes([])
    }
    emitSelection()
}

// 更新 Transformer
function updateTransformer() {
    if (!transformerRef.value || !mainLayerRef.value) return
    
    const transformer = transformerRef.value.getNode()
    if (props.isReadOnly) {
        transformer.nodes([])
        return
    }
    const layer = mainLayerRef.value.getNode()
    
    if (selectedNodeIds.value.size === 0) {
        transformer.nodes([])
        enabledTransformerAnchors.value = [...transformerAnchorNames]
        transformerRotationEnabled.value = true
        return
    }
    
    // 获取所有选中节点的 Konva Group 对象
    const selectedShapes = []
    layer.find('.canvas-node').forEach(group => {
        const nodeId = group.getAttr('nodeId')
        if (nodeId && selectedNodeIds.value.has(nodeId)) {
            selectedShapes.push(group)
        }
    })
    
    transformer.padding(selectedShapes.length > 1 ? multiSelectionPadding : 0)
    transformer.nodes(selectedShapes)
    transformer.forceUpdate()

    if (selectedShapes.length <= 1) {
        enabledTransformerAnchors.value = [...transformerAnchorNames]
        transformerRotationEnabled.value = true
    } else {
        const unselectedNodeBounds = []
        layer.find('.canvas-node').forEach(group => {
            const nodeId = group.getAttr('nodeId')
            const shape = group.findOne('.node-resize-shape')
            if (nodeId && shape && !selectedNodeIds.value.has(nodeId)) {
                unselectedNodeBounds.push(shape.getClientRect({ relativeTo: layer, skipShadow: true }))
            }
        })
        const anchorBounds = []
        transformer.find('._anchor').forEach(anchor => {
            anchorBounds.push({
                name: anchor.name().split(' ')[0],
                ...anchor.getClientRect({ relativeTo: layer })
            })
        })
        const visible = getUnoccludedTransformerAnchors(anchorBounds, unselectedNodeBounds)
        enabledTransformerAnchors.value = transformerAnchorNames.filter(name => visible.includes(name))
        transformerRotationEnabled.value = visible.includes('rotater')
    }
    transformer.enabledAnchors(enabledTransformerAnchors.value)
    transformer.rotateEnabled(transformerRotationEnabled.value)
    transformer.forceUpdate()
}

// 调整舞台大小
function resizeStage() {
    cancelHoverPreview()
    if (!containerRef.value) return
    
    const container = containerRef.value
    stageConfig.value.width = container.offsetWidth
    stageConfig.value.height = container.offsetHeight
}

// 监听工具变化
watch(() => props.activeTool, (newTool) => {
    cancelHoverPreview()
    cancelSecondaryGesture()
    primaryClicks.reset()
    if (stageRef.value) {
        const stage = stageRef.value.getNode()
        stage.container().style.cursor = getCursor()
    }
})

watch(() => props.isReadOnly, (isReadOnly) => {
    if (!isReadOnly) return
    clearSelection()
    selectionRect.value.visible = false
    isSelecting.value = false
    cancelEdgeCreation()
})

watch(() => props.isEditorOpen, isOpen => {
    if (isOpen) {
        cancelHoverPreview()
        closeContextMenu()
        cancelSecondaryGesture()
    }
})

watch(() => props.hoverPreviewEnabled, enabled => {
    if (!enabled) hoverPreview.cancel({ forgetPointer: true })
})

watch(() => props.yjsNodes, () => {
    // A scheduler RAF may already precede Konva's batch draw. Redraw the hit
    // canvas only when an active candidate/card needs scene revalidation.
    nextTick(() => {
        if (!hoverPreviewDisposed) {
            frameScheduler.schedule('hover-preview-scene', () => {
                hoverPreview.refresh(() => mainLayerRef.value?.getNode()?.drawHit())
            })
        }
    })
})

watch(
    () => [displayNodes.value.length, displayEdges.value.length],
    () => {
        emitRenderStats()
    },
    { immediate: true }
)

// 监听空格键
function isHoverPreviewKeyboardContext(event) {
    const isInCard = target => {
        const element = target?.nodeType === Node.ELEMENT_NODE ? target : target?.parentElement
        return Boolean(element?.closest?.('[data-canvas-hover-preview]'))
    }
    if (isInCard(event.target) || isInCard(document.activeElement)) return true
    const selection = window.getSelection()
    return Boolean(selection && !selection.isCollapsed
        && (isInCard(selection.anchorNode) || isInCard(selection.focusNode)))
}

function handleKeyDown(e) {
    if (e.code === 'Escape') {
        dismissHoverPreview()
    }
    if (isHoverPreviewKeyboardContext(e)) {
        // Copy/select text may keep focus on body. Stop the later global tool
        // shortcut listener too, while preserving the browser's text actions.
        e.stopImmediatePropagation()
        return
    }
    // 如果编辑器打开或焦点在输入框/文本区域中，跳过所有快捷键
    const activeEl = document.activeElement
    const isInEditor = activeEl?.tagName === 'TEXTAREA' || 
                       activeEl?.tagName === 'INPUT' || 
                       activeEl?.isContentEditable ||
                       props.isEditorOpen
    
    if (isInEditor) {
        return  // 不处理任何快捷键
    }
    
    if (e.code === 'Space' && !e.repeat) {
        cancelHoverPreview()
        e.preventDefault()
        isSpacePressed.value = true
        if (stageRef.value) {
            const stage = stageRef.value.getNode()
            stage.container().style.cursor = 'grab'
        }
    }
    
    // Delete/Backspace 删除选中节点
    if (!props.isReadOnly && (e.code === 'Delete' || e.code === 'Backspace') && (selectedNodeIds.value.size || selectedEdgeIds.value.size)) {
        e.preventDefault()
        const objectsToDelete = selectedObjects()
        
        // 清除选中状态
        clearSelection()
        selectedEdgeIds.value.clear()
        emit('edge-select', [])
        
        // 发送删除事件
        emit('objects-delete', objectsToDelete)
    }
    
    // Ctrl+Z 撤销
    if (!props.isReadOnly && (e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey) {
        e.preventDefault()
        emit('undo')
        console.log('[CanvasStage] Undo triggered')
    }
    
    // Ctrl+Shift+Z 或 Ctrl+Y 重做
    if (!props.isReadOnly && (e.ctrlKey || e.metaKey) && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) {
        e.preventDefault()
        emit('redo')
        console.log('[CanvasStage] Redo triggered')
    }
}

function handleKeyUp(e) {
    if (e.code === 'Space') {
        e.preventDefault()
        isSpacePressed.value = false
        if (stageRef.value) {
            const stage = stageRef.value.getNode()
            e.spaceKey = false
            stage.container().style.cursor = getCursor()
        }
    }
}

// 生命周期
onMounted(() => {
    resizeStage()
    window.addEventListener('resize', resizeStage)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('mousemove', handleWindowMouseMove, true)
    window.addEventListener('mouseup', handleWindowMouseUp, true)
    window.addEventListener('blur', handleWindowBlur)
    document.addEventListener('visibilitychange', handleHoverVisibilityChange)
    hoverPointerMedia?.addEventListener('change', handleHoverPointerMediaChange)
    
    // 初始化光标（等待下一帧确保 DOM 已挂载）
    nextTick(() => {
        if (stageRef.value && typeof stageRef.value.getNode === 'function') {
            const stage = stageRef.value.getNode()
            if (stage && stage.container) {
                stage.container().style.cursor = getCursor()
            }
        }
    })
    
    // 发送初始状态
    emitZoomChange()
    emitPositionChange()
    emitStageTransform()
    emitRenderStats()
    
    console.log('[CanvasStage] Mounted with', displayNodes.value.length, 'nodes')
})

onUnmounted(() => {
    hoverPreviewDisposed = true
    hoverPreview.dispose()
    window.removeEventListener('resize', resizeStage)
    window.removeEventListener('keydown', handleKeyDown)
    window.removeEventListener('keyup', handleKeyUp)
    window.removeEventListener('mousemove', handleWindowMouseMove, true)
    window.removeEventListener('mouseup', handleWindowMouseUp, true)
    window.removeEventListener('blur', handleWindowBlur)
    document.removeEventListener('visibilitychange', handleHoverVisibilityChange)
    hoverPointerMedia?.removeEventListener('change', handleHoverPointerMediaChange)
    cancelSecondaryGesture()
    frameScheduler.cancelAll()
    
    // 销毁光标插帧管理器
    cursorManager.destroy()
})

// 提供给外部调用的方法
function selectNode(nodeId) {
    selectedNodeIds.value.clear()
    selectedNodeIds.value.add(nodeId)
    emit('node-select', [nodeId])
    updateTransformer()
}

function focusNode(nodeId) {
    cancelHoverPreview()
    const node = (props.yjsNodes || []).find(item => item.id === nodeId)
    if (!node) return false

    const scale = Math.max(stageConfig.value.scaleX || 1, 0.01)
    const centerX = node.x + (node.width / 2)
    const centerY = node.y + (node.height / 2)

    stageConfig.value.x = (stageConfig.value.width / 2) - (centerX * scale)
    stageConfig.value.y = (stageConfig.value.height / 2) - (centerY * scale)

    selectedNodeIds.value.clear()
    selectedNodeIds.value.add(nodeId)
    emitSelection()
    scheduleStageTransformEmit()

    nextTick(() => {
        updateTransformer()
    })

    return true
}

// 获取 Konva Stage 实例
function getStage() {
    return stageRef.value?.getNode() || null
}

// 暴露方法给父组件
defineExpose({
    selectNode,
    focusNode,
    openNodeContextMenu,
    zoomBy: (factor) => zoomCanvasView(factor),
    fitView: fitCanvasView,
    setHoverPreviewCardActive,
    cancelHoverPreview,
    dismissHoverPreview,
    getStage
})
</script>

<style scoped>
.canvas-stage-container {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: v-bind(backgroundColor);
    position: relative;
    z-index: 0; /* 确保画布在最底层 */
}

/* Konva 容器样式 */
:deep(.konvajs-content) {
    width: 100% !important;
    height: 100% !important;
}

:deep(canvas) {
    display: block;
}
</style>
