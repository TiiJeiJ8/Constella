<template>
    <div
        v-if="content && rendererComponent"
        class="node-content-overlay"
        :data-node-id="nodeId"
        :style="overlayStyle"
    >
        <div class="node-content-safe-area" :style="contentStyle">
            <component
                :is="rendererComponent"
                :content="content"
                :width="scaledWidth"
                :height="scaledHeight"
                :display-mode="content.displayMode || 'full'"
                :scale="props.stageScale"
                v-bind="rendererExtraProps"
            />
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { getNodeContentBounds } from '@/utils/nodeShapes'
import { createNodeOcclusionMask } from '@/utils/nodeOcclusionMask'
// @ts-ignore
import { pluginCatalogVersion, pluginRegistry, type NodeContent, type ContentKind } from '@/plugins'

const props = defineProps<{
    nodeId: string
    content: NodeContent
    x: number
    y: number
    width: number
    height: number
    zIndex: number
    rotation: number
    renderOrder: number
    fill: string
    stroke: string
    cornerRadius: number
    shape?: 'rect' | 'ellipse' | 'diamond'
    occludingNodes?: any[]
    stageScale: number
    stagePosition: { x: number; y: number }
    markdownLodScaleThreshold: number
}>()

const contentBounds = computed(() => getNodeContentBounds(props))

function buildNodeOcclusionMaskForProps(
    nodeProps: {
        nodeId: string
        x: number
        y: number
        width: number
        height: number
        rotation: number
        shape?: 'rect' | 'ellipse' | 'diamond'
        cornerRadius: number
        occludingNodes?: any[]
        stageScale: number
    },
    buildMask: typeof createNodeOcclusionMask
) {
    return buildMask({
        id: nodeProps.nodeId,
        x: nodeProps.x,
        y: nodeProps.y,
        width: nodeProps.width,
        height: nodeProps.height,
        rotation: nodeProps.rotation,
        shape: nodeProps.shape,
        rectConfig: { cornerRadius: nodeProps.cornerRadius }
    }, nodeProps.occludingNodes || [], {
        scale: nodeProps.stageScale
    })
}

// Keep camera translation out of this dependency chain. The mask is expressed
// in node-local world coordinates; only node geometry, occluders and scale
// affect its SVG. `stagePosition` remains a dependency of `overlayStyle` below.
const occlusionMask = computed(() => buildNodeOcclusionMaskForProps(props, createNodeOcclusionMask))
const scaledWidth = computed(() => contentBounds.value.width * props.stageScale)
const scaledHeight = computed(() => contentBounds.value.height * props.stageScale)
const contentStyle = computed(() => ({
    left: `${contentBounds.value.x * props.stageScale}px`,
    top: `${contentBounds.value.y * props.stageScale}px`,
    width: `${scaledWidth.value}px`,
    height: `${scaledHeight.value}px`
}))

// 计算叠加层位置样式
const overlayStyle = computed(() => {
    const screenX = props.x * props.stageScale + props.stagePosition.x
    const screenY = props.y * props.stageScale + props.stagePosition.y

    return {
        left: `${screenX}px`,
        top: `${screenY}px`,
        width: `${props.width * props.stageScale}px`,
        height: `${props.height * props.stageScale}px`,
        backgroundColor: 'transparent',
        border: 'none',
        borderRadius: `${Math.max(0, props.cornerRadius)}px`,
        boxSizing: 'border-box' as const,
        transform: `rotate(${props.rotation}deg)`,
        transformOrigin: 'top left',
        pointerEvents: 'none' as const,
        maskImage: occlusionMask.value ? `url("${occlusionMask.value}")` : undefined,
        maskSize: '100% 100%',
        maskRepeat: 'no-repeat',
        // 使用节点的 zIndex，确保文字层级与节点矩形一致
        // 基础值 1 保证在画布之上，乘以系数确保层级差异明显
        zIndex: props.renderOrder + 1
    }
})

// 获取渲染器组件
const rendererComponent = computed(() => {
    pluginCatalogVersion.value
    const kind = props.content?.kind || 'blank'
    return pluginRegistry.getRenderer(kind as ContentKind)
})

const rendererExtraProps = computed(() => {
    const kind = props.content?.kind || 'blank'
    if (kind === 'markdown') {
        return {
            lodScaleThreshold: props.markdownLodScaleThreshold
        }
    }

    return {}
})
</script>

<style scoped>
.node-content-overlay {
    position: absolute;
    border-radius: 6px;
    overflow: hidden;
    color: white;
    user-select: none;
}
.node-content-safe-area {
    position: absolute;
    overflow: hidden;
    box-sizing: border-box;
}
</style>
