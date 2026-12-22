<template>
    <v-group
        :config="{ name: 'canvas-edge', edgeId: edge.id }"
        @contextmenu="handleContextMenu"
    >
        <v-path
            v-if="isSelected"
            :config="selectionOutlineConfig"
        />
        <v-path
            :config="edgePathConfig"
            @click="handleClick"
            @dblclick="handleDblClick"
        />

        <v-path
            v-if="edge.startArrow !== 'none' && startArrowPath"
            :config="startArrowConfig"
        />

        <v-path
            v-if="edge.endArrow !== 'none' && endArrowPath"
            :config="endArrowConfig"
        />

        <v-group v-if="edge.label" :config="labelGroupConfig">
            <v-rect :config="labelBgConfig" />
            <v-text :config="labelTextConfig" />
        </v-group>

    </v-group>
</template>

<script setup lang="ts">
import { Group as VGroup, Path as VPath, Rect as VRect, Text as VText } from 'vue-konva'
import { computed } from 'vue'
import { Text as KonvaText } from 'konva/lib/shapes/Text'
// @ts-ignore
import type { RenderEdge, ArrowType } from '@/composables/useYjsEdges'
import type { EdgeRouteGeometry } from '@/utils/edgeRouting'
import { DEFAULT_CANVAS_EDGE_COLOR, resolveCanvasEdgeColor } from '@/utils/canvasEdgeDefaults'

const props = defineProps<{
    edge: RenderEdge
    routeGeometry: EdgeRouteGeometry
    stageScale?: number
    isSelected?: boolean
    defaultEdgeColor?: string
}>()

const emit = defineEmits<{
    (e: 'click', edgeId: string, event: MouseEvent): void
    (e: 'dblclick', edgeId: string): void
    (e: 'contextmenu', edgeId: string, event: MouseEvent): void
}>()

const edgeColor = computed(() => resolveCanvasEdgeColor(
    props.edge.color,
    props.edge.colorMode,
    props.defaultEdgeColor || DEFAULT_CANVAS_EDGE_COLOR
))

const edgePathConfig = computed(() => ({
    data: props.routeGeometry.path,
    stroke: edgeColor.value,
    strokeWidth: props.edge.strokeWidth,
    dash: props.edge.dashArray,
    fillEnabled: false,
    lineCap: 'round' as const,
    lineJoin: 'round' as const,
    hitStrokeWidth: 20
}))

// Selection is a local, non-interactive halo behind the original edge. Keep
// the persisted color, dash, arrows and the original hit path unchanged.
const selectionOutlineConfig = computed(() => {
    return {
        ...edgePathConfig.value,
        stroke: '#7c8cf8',
        strokeWidth: props.edge.strokeWidth + 3 / Math.max(props.stageScale || 1, 0.01),
        opacity: 0.55,
        listening: false,
        hitStrokeWidth: 0
    }
})

function createArrowPath(type: ArrowType, x: number, y: number, angle: number, size: number): string {
    const rad = angle * Math.PI / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)

    switch (type) {
        case 'arrow': {
            const p1x = x - size * cos + size * 0.5 * sin
            const p1y = y - size * sin - size * 0.5 * cos
            const p2x = x - size * cos - size * 0.5 * sin
            const p2y = y - size * sin + size * 0.5 * cos
            return `M ${x} ${y} L ${p1x} ${p1y} L ${p2x} ${p2y} Z`
        }
        case 'diamond': {
            const half = size * 0.5
            const p1x = x + half * cos
            const p1y = y + half * sin
            const p2x = x + half * sin
            const p2y = y - half * cos
            const p3x = x - half * cos
            const p3y = y - half * sin
            const p4x = x - half * sin
            const p4y = y + half * cos
            return `M ${p1x} ${p1y} L ${p2x} ${p2y} L ${p3x} ${p3y} L ${p4x} ${p4y} Z`
        }
        case 'circle': {
            const r = size * 0.4
            return `M ${x + r} ${y} A ${r} ${r} 0 1 0 ${x - r} ${y} A ${r} ${r} 0 1 0 ${x + r} ${y}`
        }
        default:
            return ''
    }
}

const arrowSize = computed(() => props.edge.strokeWidth * 5)

const startArrowPath = computed(() => {
    if (props.edge.startArrow === 'none') return ''
    const tangent = props.routeGeometry.startTangent
    const angle = Math.atan2(-tangent.y, -tangent.x) * 180 / Math.PI
    const point = props.routeGeometry.startPoint
    return createArrowPath(props.edge.startArrow, point.x, point.y, angle, arrowSize.value)
})

const endArrowPath = computed(() => {
    if (props.edge.endArrow === 'none') return ''
    const tangent = props.routeGeometry.endTangent
    const angle = Math.atan2(tangent.y, tangent.x) * 180 / Math.PI
    const point = props.routeGeometry.endPoint
    return createArrowPath(props.edge.endArrow, point.x, point.y, angle, arrowSize.value)
})

const startArrowConfig = computed(() => ({
    data: startArrowPath.value,
    fill: edgeColor.value,
    stroke: edgeColor.value,
    strokeWidth: 1
}))

const endArrowConfig = computed(() => ({
    data: endArrowPath.value,
    fill: edgeColor.value,
    stroke: edgeColor.value,
    strokeWidth: 1
}))

const labelGroupConfig = computed(() => ({
    x: props.routeGeometry.labelPoint.x,
    y: props.routeGeometry.labelPoint.y
}))

const labelLayout = computed(() => {
    const config = {
        text: props.edge.label || '',
        fontSize: 12,
        fontFamily: 'Arial'
    }
    // Use the same layout engine as the rendered text; character counts do
    // not account for CJK, variable-width Latin text, emoji or line breaks.
    const text = new KonvaText(config)
    const width = text.width()
    const height = text.height()
    text.destroy()
    return { config, width, height }
})

const labelTextConfig = computed(() => ({
    ...labelLayout.value.config,
    fill: '#ffffff',
    align: 'center' as const,
    verticalAlign: 'middle' as const,
    offsetX: labelLayout.value.width / 2,
    offsetY: labelLayout.value.height / 2
}))

const labelBgConfig = computed(() => {
    const width = labelLayout.value.width + 12
    const height = labelLayout.value.height + 8
    return {
        x: -width / 2,
        y: -height / 2,
        width,
        height,
        fill: edgeColor.value,
        cornerRadius: 4,
        opacity: 0.9
    }
})

function handleClick(event: any) {
    event.cancelBubble = true
    emit('click', props.edge.id, event.evt)
}

function handleDblClick() {
    emit('dblclick', props.edge.id)
}

function handleContextMenu(event: any) {
    event.cancelBubble = true
    event.evt?.preventDefault?.()
    if (event.evt) emit('contextmenu', props.edge.id, event.evt)
}
</script>
