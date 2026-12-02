<template>
    <div ref="layerRef" class="remote-text-cursor-layer" aria-hidden="true">
        <div class="remote-text-cursor-viewport" :style="viewportStyle">
            <template v-for="entry in positions" :key="entry.clientId">
                <span v-for="(rect, index) in entry.selection" :key="`${entry.clientId}-${index}`"
                    class="remote-text-selection" :data-client-id="entry.clientId"
                    :style="{ ...rectStyle(rect), backgroundColor: entry.color }" />
                <span class="remote-text-caret" :data-client-id="entry.clientId" :data-position="entry.position"
                    :data-selection-end="entry.selectionEnd"
                    :style="{ ...rectStyle(entry.caret), borderColor: entry.color }">
                    <span class="remote-text-caret-label" :style="{ backgroundColor: entry.color }">{{ entry.name }}</span>
                </span>
            </template>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ResolvedTextCursor } from '@/composables/useAwareness'
import { measureTextareaSelection, type RemoteTextGeometry, type TextGeometryRect } from '@/utils/remoteTextGeometry'

interface RemoteCursor {
    clientId: number
    user: { name: string; color: string }
    cursor: ResolvedTextCursor
}
interface CursorPosition extends RemoteTextGeometry {
    clientId: number
    name: string
    color: string
    position: number
    selectionEnd: number
}
const props = defineProps<{
    cursors: RemoteCursor[]
    text: string
    target: HTMLElement | null
    measure?: (anchor: number, head: number) => RemoteTextGeometry | null
}>()
const layerRef = ref<HTMLElement | null>(null)
const positions = ref<CursorPosition[]>([])
const viewport = ref<TextGeometryRect>({ left: 0, top: 0, width: 0, height: 0 })
let frame: number | null = null
let resizeObserver: ResizeObserver | null = null
let mutationObserver: MutationObserver | null = null
let observedTarget: HTMLElement | null = null
let disposed = false
const rectStyle = (rect: TextGeometryRect) => ({ left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })
const viewportStyle = computed(() => rectStyle(viewport.value))

function scheduleMeasure() {
    if (disposed || frame !== null) return
    frame = requestAnimationFrame(() => { frame = null; measurePositions() })
}

function handleLayoutAnimation(event: Event) {
    if (event.target instanceof Element && props.target && event.target.contains(props.target)) scheduleMeasure()
}

function measurePositions() {
    const target = props.target
    const layer = layerRef.value
    if (!target || !layer || !target.isConnected) { positions.value = []; return }
    const layerRect = layer.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    const left = targetRect.left + target.clientLeft
    const top = targetRect.top + target.clientTop
    viewport.value = { left: left - layerRect.left, top: top - layerRect.top, width: target.clientWidth, height: target.clientHeight }
    const relative = (rect: TextGeometryRect): TextGeometryRect => ({ ...rect, left: rect.left - left, top: rect.top - top })
    positions.value = props.cursors.flatMap(entry => {
        const { absolutePosition: anchor, absoluteSelectionEnd: head } = entry.cursor
        const geometry = props.measure?.(anchor, head)
            ?? (target instanceof HTMLTextAreaElement ? measureTextareaSelection(target, anchor, head) : null)
        if (!geometry) return []
        // Keep geometry outside the viewport for clipping; it must not jump to
        // the viewport edge when the remote collaborator scrolls out of view.
        return [{
            clientId: entry.clientId, name: entry.user.name,
            color: /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(entry.user.color) ? entry.user.color : '#64748b',
            position: anchor, selectionEnd: head,
            caret: { ...relative(geometry.caret), width: 0 },
            selection: geometry.selection.map(relative)
        }]
    })
}

function observeTarget(target: HTMLElement | null) {
    observedTarget?.removeEventListener('scroll', scheduleMeasure, true)
    resizeObserver?.disconnect()
    mutationObserver?.disconnect()
    observedTarget = target
    if (target) {
        target.addEventListener('scroll', scheduleMeasure, true)
        resizeObserver ??= new ResizeObserver(scheduleMeasure)
        resizeObserver.observe(target)
        mutationObserver ??= new MutationObserver(scheduleMeasure)
        mutationObserver.observe(target, { subtree: true, childList: true, characterData: true })
    }
    scheduleMeasure()
}

watch(() => props.target, observeTarget, { flush: 'post' })
watch(() => [props.cursors, props.text], scheduleMeasure, { deep: true, flush: 'post' })
onMounted(() => {
    observeTarget(props.target)
    window.addEventListener('resize', scheduleMeasure)
    window.addEventListener('animationend', handleLayoutAnimation, true)
    window.addEventListener('transitionend', handleLayoutAnimation, true)
    document.fonts?.ready.then(scheduleMeasure)
})
onBeforeUnmount(() => {
    disposed = true
    if (frame !== null) cancelAnimationFrame(frame)
    observedTarget?.removeEventListener('scroll', scheduleMeasure, true)
    window.removeEventListener('resize', scheduleMeasure)
    window.removeEventListener('animationend', handleLayoutAnimation, true)
    window.removeEventListener('transitionend', handleLayoutAnimation, true)
    resizeObserver?.disconnect()
    mutationObserver?.disconnect()
})
</script>

<style scoped>
.remote-text-cursor-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 2;
    overflow: hidden;
}
.remote-text-cursor-viewport {
    position: absolute;
    overflow: hidden;
    pointer-events: none;
}
.remote-text-selection {
    position: absolute;
    opacity: 0.18;
    pointer-events: none;
}
.remote-text-caret {
    position: absolute;
    border-left: 2px solid;
    pointer-events: none;
}
.remote-text-caret-label {
    position: absolute;
    left: -2px;
    top: 0;
    transform: translateY(-100%);
    max-width: 160px;
    padding: 2px 5px;
    border-radius: 3px 3px 3px 0;
    color: white;
    font:
        11px/1.3 'Segoe UI',
        sans-serif;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
</style>
