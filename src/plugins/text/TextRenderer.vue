<template>
    <div class="text-renderer" :class="displayMode">
        <div v-if="displayMode === 'card'" class="text-card" :style="cardStyle">
            <div class="card-title" :style="textStyle">{{ cardTitle }}</div>
            <div v-if="hasMoreContent" class="card-preview" :style="previewStyle">{{ cardPreview }}</div>
        </div>
        <div v-else class="text-full" :style="fullStyle">{{ fullText }}</div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { NodeContent, DisplayMode } from '../index'

const { t } = useI18n()

const props = defineProps<{
    content: NodeContent
    width: number
    height: number
    displayMode?: DisplayMode
    scale?: number
}>()

const displayMode = computed(() => props.displayMode || 'full')
const normalizedText = computed(() => props.content.data || '')

const fontSizeFromMetadata = computed(() => {
    const raw = (props.content?.metadata as any)?.fontSize
    const n = Number(raw)
    if (!Number.isFinite(n)) return null
    return Math.max(10, Math.min(48, n))
})

const baseFontSize = computed(() => {
    return fontSizeFromMetadata.value ?? 14
})

// The HTML overlay is sized in screen pixels by NodeContentOverlay. Keep the
// renderer's typography in the same coordinate space so text scales together
// with the Konva card while the camera zooms.
const renderScale = computed(() => {
    const value = Number(props.scale)
    return Number.isFinite(value) && value > 0 ? value : 1
})

const scaledBaseFontSize = computed(() => baseFontSize.value * renderScale.value)

const previewFontSize = computed(() => {
    return scaledBaseFontSize.value * 0.8
})

const panelPadding = computed(() => {
    return Math.max(0, Math.min(14 * renderScale.value, baseFontSize.value * 0.6 * renderScale.value))
})

const cardStyle = computed(() => ({
    padding: `${panelPadding.value}px`,
    gap: `${4 * renderScale.value}px`
}))

const textStyle = computed(() => ({
    fontSize: `${scaledBaseFontSize.value}px`
}))

const previewStyle = computed(() => ({
    fontSize: `${previewFontSize.value}px`
}))

const fullStyle = computed(() => ({
    padding: `${panelPadding.value}px`,
    fontSize: `${scaledBaseFontSize.value}px`
}))

// 提取标题（第一行）
const cardTitle = computed(() => {
    const text = props.content.data || ''
    const lines = text.split('\n').filter(l => l.trim())
    return lines[0] || t('canvas.node.emptyContent')
})

// 是否有更多内容
const hasMoreContent = computed(() => {
    const text = props.content.data || ''
    const lines = text.split('\n').filter(l => l.trim())
    return lines.length > 1
})

// 提取预览内容
const cardPreview = computed(() => {
    const text = props.content.data || ''
    const lines = text.split('\n').filter(l => l.trim()).slice(1)
    const preview = lines.join(' ')
    if (preview.length > 60) {
        return preview.substring(0, 60) + '...'
    }
    return preview
})

const fullText = computed(() => {
    if (!normalizedText.value.trim()) {
        return t('canvas.node.emptyContent')
    }
    return normalizedText.value
})
</script>

<style scoped>
.text-renderer {
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    overflow: hidden;
}

.text-card {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    text-align: center;
    overflow: hidden;
    box-sizing: border-box;
    gap: 4px;
}

.card-title {
    font-weight: 600;
    color: white;
    overflow: hidden;
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    word-break: break-word;
}

.card-preview {
    color: rgba(255, 255, 255, 0.5);
    overflow: hidden;
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    word-break: break-word;
}

.text-full {
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    overflow: hidden;
    text-align: left;
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
    color: white;
}
</style>
