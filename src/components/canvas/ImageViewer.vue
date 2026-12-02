<template>
    <Transition name="image-viewer" appear @after-leave="emit('close')">
    <div v-if="viewerOpen" class="image-viewer-backdrop" role="presentation" @click.self="closeViewer" @keydown.esc.stop="closeViewer">
        <section class="image-viewer" :style="viewerThemeStyle" role="dialog" aria-modal="true" aria-label="Image viewer" tabindex="-1" ref="dialogRef">
            <header class="image-viewer__toolbar">
                <div class="image-viewer__title" :title="asset.name">{{ asset.name }}</div>
                <div class="image-viewer__tools">
                    <button type="button" class="image-viewer__tool" :style="toolbarControlStyle" :disabled="loading || error" :aria-label="t('canvas.imageViewer.zoomOut')" :title="t('canvas.imageViewer.zoomOut')" @click="zoomBy(1 / 1.2)"><ZoomOutIcon class="image-viewer__tool-icon" /></button>
                    <span class="image-viewer__zoom">{{ Math.round(scale * 100) }}%</span>
                    <button type="button" class="image-viewer__tool" :style="toolbarControlStyle" :disabled="loading || error" :aria-label="t('canvas.imageViewer.zoomIn')" :title="t('canvas.imageViewer.zoomIn')" @click="zoomBy(1.2)"><ZoomInIcon class="image-viewer__tool-icon" /></button>
                    <button type="button" class="image-viewer__tool" :style="toolbarControlStyle" :disabled="loading || error" :aria-label="t('canvas.imageViewer.fit')" :title="t('canvas.imageViewer.fit')" @click="fitImage"><FullscreenIcon class="image-viewer__tool-icon" /></button>
                    <button type="button" class="image-viewer__tool" :style="toolbarControlStyle" :disabled="loading || error" :aria-label="t('canvas.imageViewer.copy')" :title="t('canvas.imageViewer.copy')" @click="copyImage"><CopyIcon class="image-viewer__tool-icon" /></button>
                    <button type="button" class="image-viewer__tool image-viewer__close" :style="toolbarControlStyle" :aria-label="t('common.close')" :title="t('common.close')" @click="closeViewer"><CloseIcon class="image-viewer__tool-icon" /></button>
                </div>
            </header>
            <main class="image-viewer__viewport" ref="viewportRef" @wheel.prevent="onWheel" @pointerdown="startPan" @pointermove="movePan" @pointerup="stopPan" @pointercancel="stopPan" @pointerleave="stopPan">
                <div v-if="loading" class="image-viewer__status">{{ t('canvas.loading') }}</div>
                <div v-else-if="error" class="image-viewer__status">{{ t('canvas.imageViewer.loadFailed') }}</div>
                <img v-if="imageUrl && !error" :src="imageUrl" :alt="asset.name" :style="imageStyle" :class="{ 'image-viewer__image--loading': loading }" draggable="false" @load="onImageLoad" @error="onImageError" />
            </main>
        </section>
    </div>
    </Transition>
</template>

<script lang="ts">
export interface ImageViewerAsset {
    id: string
    name: string
    type?: string
    originalHash?: string
    originalWidth?: number
    originalHeight?: number
    uploadedAt?: string
    size?: number
    version?: string
}

/** Resolve the latest known revision without a catalogue request on open. */
export function resolveImageViewerAsset(
    assetId: string,
    nodeMetadata: Record<string, unknown>,
    directoryAssets: ReadonlyArray<{ id: string; [key: string]: unknown }>
): ImageViewerAsset {
    const metadata = { ...nodeMetadata, ...directoryAssets.find(asset => asset.id === assetId) }
    return {
        id: assetId,
        name: String(metadata.name || 'image'),
        type: typeof metadata.type === 'string' ? metadata.type : undefined,
        originalHash: typeof metadata.originalHash === 'string' ? metadata.originalHash : undefined,
        originalWidth: typeof metadata.originalWidth === 'number' ? metadata.originalWidth : undefined,
        originalHeight: typeof metadata.originalHeight === 'number' ? metadata.originalHeight : undefined,
        uploadedAt: typeof metadata.uploadedAt === 'string' ? metadata.uploadedAt : undefined,
        size: typeof metadata.size === 'number' ? metadata.size : undefined,
        version: typeof metadata.version === 'string' ? metadata.version : undefined
    }
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CloseIcon, CopyIcon, FullscreenIcon, ZoomInIcon, ZoomOutIcon } from 'tdesign-icons-vue-next'
import { apiService } from '@/services/api'
import { imageCacheService } from '@/services/imageCache'
import { getUserId } from '@/utils/storage'

const props = defineProps<{ roomId: string; asset: ImageViewerAsset }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const viewerOpen = ref(true)
const viewerThemeStyle = ref<Record<string, string>>({})
const toolbarControlStyle = computed(() => ({ color: viewerThemeStyle.value['--viewer-control-color'] || 'var(--text-primary, #2c3e50)' }))
const dialogRef = ref<HTMLElement | null>(null)
const viewportRef = ref<HTMLElement | null>(null)
const imageUrl = ref('')
const loading = ref(true)
const error = ref(false)
const naturalWidth = ref(0)
const naturalHeight = ref(0)
const scale = ref(1)
const pan = ref({ x: 0, y: 0 })
const isPanning = ref(false)
const pointerStart = ref({ x: 0, y: 0 })
const panStart = ref({ x: 0, y: 0 })
let currentBlob: Blob | null = null
let activeUrl = ''
let loadGeneration = 0
let themeObserver: MutationObserver | null = null

const imageStyle = computed(() => ({
    transform: `translate(-50%, -50%) translate(${pan.value.x}px, ${pan.value.y}px) scale(${scale.value})`,
    width: naturalWidth.value ? `${naturalWidth.value}px` : 'auto',
    height: naturalHeight.value ? `${naturalHeight.value}px` : 'auto'
}))

function releaseUrl() {
    if (activeUrl) URL.revokeObjectURL(activeUrl)
    activeUrl = ''
    imageUrl.value = ''
}

async function loadOriginal() {
    const generation = ++loadGeneration
    loading.value = true
    error.value = false
    currentBlob = null
    naturalWidth.value = 0
    naturalHeight.value = 0
    releaseUrl()
    try {
        const blob = await imageCacheService.getOrFetch({
            serverUrl: apiService.getBaseUrl(),
            userId: getUserId() || 'anonymous',
            roomId: props.roomId,
            assetId: props.asset.id,
            version: props.asset.originalHash || props.asset.version || props.asset.uploadedAt || String(props.asset.size || 'unknown'),
            variant: 'original',
            fetchBlob: () => apiService.fetchAssetBlob(props.roomId, props.asset.id, 'original')
        })
        if (generation !== loadGeneration) return
        currentBlob = blob
        activeUrl = URL.createObjectURL(blob)
        imageUrl.value = activeUrl
        scale.value = 1
        pan.value = { x: 0, y: 0 }
    } catch {
        if (generation === loadGeneration) {
            error.value = true
            loading.value = false
        }
    }
}

function fitImage() {
    const viewport = viewportRef.value
    if (!viewport || !naturalWidth.value || !naturalHeight.value) return
    const bounds = viewport.getBoundingClientRect()
    scale.value = Math.max(0.1, Math.min(bounds.width / naturalWidth.value, bounds.height / naturalHeight.value, 1))
    pan.value = { x: 0, y: 0 }
}

function zoomAt(nextScale: number, clientX?: number, clientY?: number) {
    const bounded = Math.min(8, Math.max(0.1, nextScale))
    const viewport = viewportRef.value
    if (viewport && clientX !== undefined && clientY !== undefined) {
        const bounds = viewport.getBoundingClientRect()
        const offsetX = clientX - (bounds.left + bounds.width / 2)
        const offsetY = clientY - (bounds.top + bounds.height / 2)
        pan.value = {
            x: offsetX - (offsetX - pan.value.x) * (bounded / scale.value),
            y: offsetY - (offsetY - pan.value.y) * (bounded / scale.value)
        }
    }
    scale.value = bounded
}

function zoomBy(factor: number) {
    const bounds = viewportRef.value?.getBoundingClientRect()
    zoomAt(scale.value * factor, bounds ? bounds.left + bounds.width / 2 : undefined, bounds ? bounds.top + bounds.height / 2 : undefined)
}

function onWheel(event: WheelEvent) {
    if (loading.value || error.value) return
    zoomAt(scale.value * (event.deltaY < 0 ? 1.12 : 1 / 1.12), event.clientX, event.clientY)
}

function startPan(event: PointerEvent) {
    if (event.button !== 0 || loading.value || error.value) return
    isPanning.value = true
    pointerStart.value = { x: event.clientX, y: event.clientY }
    panStart.value = { ...pan.value }
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}

function movePan(event: PointerEvent) {
    if (!isPanning.value) return
    pan.value = {
        x: panStart.value.x + event.clientX - pointerStart.value.x,
        y: panStart.value.y + event.clientY - pointerStart.value.y
    }
}

function stopPan() {
    isPanning.value = false
}

function onImageLoad(event: Event) {
    const image = event.target as HTMLImageElement
    naturalWidth.value = image.naturalWidth
    naturalHeight.value = image.naturalHeight
    loading.value = false
    requestAnimationFrame(fitImage)
}

function onImageError() {
    loading.value = false
    error.value = true
    currentBlob = null
}

async function copyImage() {
    if (!currentBlob) return
    try {
        const image = new Image()
        image.src = URL.createObjectURL(currentBlob)
        try {
            await new Promise<void>((resolve, reject) => {
                image.onload = () => resolve()
                image.onerror = () => reject(new Error('Unable to decode image'))
            })
        } finally {
            URL.revokeObjectURL(image.src)
        }
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        canvas.getContext('2d')?.drawImage(image, 0, 0)
        const pngBlob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Unable to encode image')), 'image/png'))
        if (window.electron?.copyImage) {
            if (pngBlob.size > 20 * 1024 * 1024) throw new Error('Image is too large for the desktop clipboard')
            await window.electron.copyImage({ bytes: new Uint8Array(await pngBlob.arrayBuffer()), mimeType: 'image/png' })
            return
        }
        if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('Clipboard image support unavailable')
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
    } catch (copyError) {
        console.error('[ImageViewer] Unable to copy image', copyError)
    }
}

function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
        event.preventDefault()
        closeViewer()
    }
}

function closeViewer() {
    viewerOpen.value = false
}

function syncViewerTheme() {
    const dark = document.documentElement.dataset.theme === 'dark'
    viewerThemeStyle.value = dark
        ? { '--viewer-panel-bg': 'rgba(32,35,40,.88)', '--viewer-toolbar-bg': 'rgba(32,35,40,.9)', '--viewer-viewport-bg': 'rgba(16,18,24,.62)', '--viewer-control-hover': 'rgba(255,255,255,.12)', '--viewer-control-color': '#f1f5f9', color: '#f1f5f9' }
        : {}
}

watch(() => [props.roomId, props.asset.id, props.asset.originalHash, props.asset.version, props.asset.uploadedAt], loadOriginal, { immediate: true })
onMounted(() => {
    dialogRef.value?.focus()
    syncViewerTheme()
    themeObserver = new MutationObserver(syncViewerTheme)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
    loadGeneration += 1
    themeObserver?.disconnect()
    window.removeEventListener('keydown', onKeydown)
    releaseUrl()
})
</script>

<style scoped>
.image-viewer-enter-active,
.image-viewer-leave-active {
    transition: opacity 180ms ease;
}
.image-viewer-enter-active .image-viewer,
.image-viewer-leave-active .image-viewer {
    transition:
        transform 180ms cubic-bezier(0.2, 0.85, 0.25, 1),
        opacity 180ms ease;
}
.image-viewer-enter-from,
.image-viewer-leave-to {
    opacity: 0;
}
.image-viewer-enter-from .image-viewer,
.image-viewer-leave-to .image-viewer {
    opacity: 0;
    transform: translateY(10px) scale(0.985);
}
.image-viewer-backdrop {
    position: fixed;
    inset: 0;
    z-index: 2500;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: rgba(10, 14, 24, 0.58);
    backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
    -webkit-backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
}
.image-viewer {
    --viewer-panel-bg: rgba(255, 255, 255, 0.88);
    --viewer-toolbar-bg: rgba(255, 255, 255, 0.9);
    --viewer-viewport-bg: rgba(16, 18, 24, 0.62);
    --viewer-control-hover: var(--control-hover-bg, rgba(0, 0, 0, 0.05));
    --viewer-control-color: var(--text-primary, #2c3e50);
    display: flex;
    flex-direction: column;
    width: min(1100px, 96vw);
    height: min(820px, 92vh);
    overflow: hidden;
    border: 1px solid var(--border-color, rgba(255, 255, 255, 0.18));
    border-radius: 14px;
    background: var(--viewer-panel-bg);
    color: var(--text-primary, #2c3e50);
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.4);
    backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
    -webkit-backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
    outline: none;
}
.image-viewer__toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 44px;
    padding: 4px 10px 4px 14px;
    border-bottom: 1px solid var(--border-color, rgba(255, 255, 255, 0.12));
}
.image-viewer__title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
}
.image-viewer__tools {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
}
.image-viewer button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    min-width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--viewer-control-color);
    cursor: pointer;
    transition:
        background-color 120ms ease,
        color 120ms ease;
}
.image-viewer button:hover:not(:disabled) {
    background: var(--viewer-control-hover);
}
.image-viewer button:disabled {
    opacity: 0.45;
    cursor: default;
}
.image-viewer__tool-icon {
    width: 16px;
    height: 16px;
    flex: none;
}
.image-viewer__zoom {
    min-width: 46px;
    text-align: center;
    font-size: 11px;
    color: var(--text-secondary, #bbb);
}
.image-viewer__close {
    margin-left: 2px;
}
.image-viewer__viewport {
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    cursor: grab;
    touch-action: none;
    background:
        linear-gradient(135deg, rgba(255, 255, 255, 0.08), transparent 44%),
        var(--viewer-viewport-bg);
    backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
    -webkit-backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
}
.image-viewer__viewport:active {
    cursor: grabbing;
}
.image-viewer__viewport img {
    position: absolute;
    left: 50%;
    top: 50%;
    max-width: none;
    max-height: none;
    transform-origin: center;
    user-select: none;
    pointer-events: none;
}
.image-viewer__image--loading {
    visibility: hidden;
}
.image-viewer__status {
    color: #f1f5f9;
}
@media (max-width: 720px) {
    .image-viewer-backdrop {
        padding: 8px;
    }
    .image-viewer {
        width: 100%;
        height: 95vh;
    }
    .image-viewer__toolbar {
        align-items: flex-start;
        flex-direction: column;
    }
    .image-viewer__tools {
        width: 100%;
        overflow-x: auto;
    }
}
@media (prefers-reduced-motion: reduce) {
    .image-viewer-enter-active,
    .image-viewer-leave-active,
    .image-viewer-enter-active .image-viewer,
    .image-viewer-leave-active .image-viewer {
        transition-duration: 1ms;
    }
}
</style>
