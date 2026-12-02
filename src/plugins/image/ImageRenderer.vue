<template>
    <div class="image-renderer" :class="displayMode">
        <img 
            v-if="imageSrc"
            :src="imageSrc"
            :alt="altText"
            @load="handleLoad"
            @error="handleError"
        />
        <div v-else-if="loading" class="loading-state">
            <span class="loading-icon">⏳</span>
        </div>
        <div v-else-if="error" class="error-state">
            <span class="error-icon">🖼️</span>
            <span class="error-text">图片加载失败</span>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import type { RendererProps } from '../index'
import { apiService } from '../../services/api'
import { imageCacheService } from '../../services/imageCache'
import { getUserId } from '../../utils/storage'

const props = defineProps<RendererProps>()

const loading = ref(true)
const error = ref(false)
const imageSrc = ref('')
let objectUrl = ''
let requestId = 0

function revokeObjectUrl() {
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    objectUrl = ''
    imageSrc.value = ''
}

function legacyAssetIdentity() {
    const metadata = props.content?.metadata || {}
    const raw = props.content?.data || ''
    const path = raw.replace(/^constella:\/\//, '/').replace(/^https?:\/\/[^/]+/, '')
    const match = path.match(/\/uploads\/assets\/([^/]+)\/([^/.]+)/)
    return {
        roomId: String(metadata.roomId || match?.[1] || ''),
        assetId: String(metadata.assetId || match?.[2] || '')
    }
}

async function loadImage() {
    const currentRequest = ++requestId
    loading.value = true
    error.value = false
    revokeObjectUrl()
    const metadata = props.content?.metadata || {}
    const { roomId, assetId } = legacyAssetIdentity()
    if (roomId && assetId) {
        try {
            let blob: Blob
            const type = typeof metadata.type === 'string' ? metadata.type.toLowerCase() : ''
            const previewCandidate = Boolean(metadata.previewUrl)
                || !type
                || ['image/jpeg', 'image/png', 'image/webp'].includes(type)
            if (previewCandidate) {
                try {
                    blob = await imageCacheService.getOrFetch({
                        serverUrl: apiService.getBaseUrl(),
                        userId: getUserId() || 'anonymous',
                        roomId,
                        assetId,
                        version: String(metadata.originalHash || metadata.version || metadata.uploadedAt || 'current'),
                        variant: 'preview',
                        fetchBlob: () => apiService.fetchAssetBlob(roomId, assetId, 'preview')
                    })
                } catch {
                    blob = await imageCacheService.getOrFetch({
                        serverUrl: apiService.getBaseUrl(),
                        userId: getUserId() || 'anonymous',
                        roomId,
                        assetId,
                        version: String(metadata.originalHash || metadata.version || metadata.uploadedAt || 'current'),
                        variant: 'original',
                        fetchBlob: () => apiService.fetchAssetBlob(roomId, assetId, 'original')
                    })
                }
            } else {
                blob = await imageCacheService.getOrFetch({
                    serverUrl: apiService.getBaseUrl(),
                    userId: getUserId() || 'anonymous',
                    roomId,
                    assetId,
                    version: String(metadata.originalHash || metadata.version || metadata.uploadedAt || 'current'),
                    variant: 'original',
                    fetchBlob: () => apiService.fetchAssetBlob(roomId, assetId, 'original')
                })
            }
            if (currentRequest !== requestId) return
            objectUrl = URL.createObjectURL(blob)
            imageSrc.value = objectUrl
            return
        } catch {
            // Old node records may only have a static asset URL; fall back below.
        }
    }
    if (currentRequest !== requestId) return
    const raw = props.content?.data || ''
    imageSrc.value = raw.startsWith('constella://')
        ? `${apiService.getBaseUrl()}/${raw.replace(/^constella:\/\//, '')}`
        : raw
}

// 替代文本
const altText = computed(() => {
    const metadata = (props.content as any)?.metadata
    return metadata?.name || 'Image'
})

// 显示模式
const displayMode = computed(() => {
    return props.displayMode || 'full'
})

function handleLoad() {
    loading.value = false
    error.value = false
}

function handleError() {
    loading.value = false
    error.value = true
}

watch([
    () => props.content?.data,
    () => props.content?.metadata?.assetId,
    () => props.content?.metadata?.originalHash,
    () => props.content?.metadata?.version,
    () => props.content?.metadata?.uploadedAt,
    () => props.content?.metadata?.previewUrl
], loadImage, { immediate: true })
onBeforeUnmount(() => {
    requestId += 1
    revokeObjectUrl()
})
</script>

<style scoped>
.image-renderer {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    /* Keep transparent images legible in both themes without changing their pixels. */
    background: var(--image-node-bg, rgba(0, 0, 0, 0.02));
    border-radius: 4px;
}

.image-renderer img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
}

.image-renderer.card img {
    width: 100%;
    height: 100%;
    object-fit: cover;
}

.loading-state,
.error-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--text-tertiary);
}

.loading-icon,
.error-icon {
    font-size: 32px;
    opacity: 0.5;
}

.error-text {
    font-size: 12px;
}
</style>
