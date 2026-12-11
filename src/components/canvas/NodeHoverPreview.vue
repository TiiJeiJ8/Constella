<template>
    <article
        v-if="preview"
        class="node-hover-preview"
        data-canvas-hover-preview="true"
        :class="{ 'is-image': preview.kind === 'image' }"
        ref="cardRef"
        :style="cardStyle"
        role="region"
        :aria-label="preview.title || preview.sourceKind"
        tabindex="0"
        @mouseenter="emit('card-enter')"
        @mouseleave="emit('card-leave')"
        @wheel.stop
        @keydown="handleKeydown"
    >
        <header class="node-hover-preview__header">
            <span class="node-hover-preview__kind">{{ kindLabel }}</span>
            <span v-if="preview.truncated" class="node-hover-preview__truncated">…</span>
        </header>

        <h3 v-if="preview.title" class="node-hover-preview__title">{{ preview.title }}</h3>

        <div v-if="preview.kind === 'image'" class="node-hover-preview__image-frame">
            <img v-if="imageUrl" :src="imageUrl" :alt="preview.image?.name || preview.title" @error="handleImageError" />
            <div v-else class="node-hover-preview__image-placeholder">
                <span class="node-hover-preview__placeholder-icon" aria-hidden="true">▧</span>
                <span>{{ imageStatus }}</span>
            </div>
        </div>

        <div v-if="preview.kind === 'quote-card' && preview.author" class="node-hover-preview__author">
            — {{ preview.author }}
        </div>

        <div v-if="preview.kind === 'hyperlink'" class="node-hover-preview__link">
            <span v-if="preview.domain" class="node-hover-preview__domain">{{ preview.domain }}</span>
            <span class="node-hover-preview__url">{{ preview.url }}</span>
        </div>

        <div v-if="preview.kind === 'unknown'" class="node-hover-preview__notice">
            {{ unknownLabel }}
        </div>
        <div v-else-if="preview.kind === 'blank'" class="node-hover-preview__notice">
            {{ emptyLabel }}
        </div>

        <div v-if="displayBlocks.length" class="node-hover-preview__blocks">
            <div
                v-for="(block, index) in displayBlocks"
                :key="`${block.type}-${index}`"
                class="node-hover-preview__block"
                :class="`is-${block.type}`"
            >
                <span v-if="block.type === 'list-item'" class="node-hover-preview__bullet" aria-hidden="true">
                    {{ block.ordered ? `${index + 1}.` : block.checked === true ? '✓' : '•' }}
                </span>
                <span class="node-hover-preview__block-text">
                    <template v-for="(inline, inlineIndex) in block.inlines" :key="inlineIndex">
                        <strong v-if="inline.type === 'strong'">{{ inline.text }}</strong>
                        <code v-else-if="inline.type === 'code'">{{ inline.text }}</code>
                        <template v-else>{{ inline.text }}</template>
                    </template>
                </span>
            </div>
        </div>

        <footer class="node-hover-preview__footer">
            <span>{{ footerLabel }}</span>
            <span v-if="preview.image?.width && preview.image?.height">
                {{ preview.image.width }} × {{ preview.image.height }}
            </span>
        </footer>
    </article>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { buildNodeHoverPreview, type NodeHoverPreview } from '@/utils/nodeHoverPreview'
import { imageCacheService } from '@/services/imageCache'
import { apiService } from '@/services/api'
import { getUserId } from '@/utils/storage'

const props = withDefaults(defineProps<{
    content: unknown
    roomId: string
    bounds: { x: number; y: number; width: number; height: number }
    viewport: { width: number; height: number }
    avoidRects?: Array<{ x: number; y: number; width: number; height: number }>
    pluginLabel?: string
    dark?: boolean
}>(), { pluginLabel: '', dark: false })

const emit = defineEmits<{ 'card-enter': []; 'card-leave': []; dismiss: [] }>()
const { locale } = useI18n()
const preview = computed<NodeHoverPreview>(() => buildNodeHoverPreview(props.content, {
    roomId: props.roomId,
    pluginLabel: props.pluginLabel,
    maxInputLength: 12000,
    maxTextLength: 1200,
    maxBlocks: 6,
    maxTitleLength: 96
}))

const imageUrl = ref('')
const imageError = ref(false)
let imageObjectUrl = ''
let imageGeneration = 0
const cardRef = ref<HTMLElement | null>(null)
const cardSize = ref({ width: 0, height: 0 })
let cardResizeObserver: ResizeObserver | null = null

const displayBlocks = computed(() => {
    const blocks = preview.value.blocks
    if (!preview.value.title || !blocks.length) return blocks
    const first = blocks[0]
    return first && first.text.trim() === preview.value.title.trim() ? blocks.slice(1) : blocks
})

function rectOverlap(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
    return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

const cardStyle = computed(() => {
    const viewportWidth = Math.max(180, props.viewport.width || 0)
    const viewportHeight = Math.max(180, props.viewport.height || 0)
    const preferredWidth = preview.value.kind === 'image' ? 354 : 338
    const width = Math.min(preferredWidth, Math.max(220, viewportWidth - 32))
    const maxHeight = Math.min(520, Math.max(170, viewportHeight - 32))
    const measuredHeight = cardSize.value.height || (preview.value.kind === 'image' ? 320 : 250)
    const height = Math.min(maxHeight, Math.max(170, measuredHeight))
    const gap = 14
    const clampX = (x: number) => Math.max(12, Math.min(viewportWidth - width - 12, x))
    const clampY = (y: number) => Math.max(12, Math.min(viewportHeight - height - 12, y))
    const rawCandidates = [
        { x: props.bounds.x + props.bounds.width + gap, y: props.bounds.y },
        { x: props.bounds.x - width - gap, y: props.bounds.y },
        { x: props.bounds.x, y: props.bounds.y + props.bounds.height + gap },
        { x: props.bounds.x, y: props.bounds.y - height - gap }
    ]
    // Add positions beside each measured application surface. This matters on
    // narrow windows where the normal left/right candidates are both clamped
    // into a toolbar or collapsed side panel.
    for (const rect of props.avoidRects || []) {
        rawCandidates.push(
            { x: rect.x - width - gap, y: props.bounds.y },
            { x: rect.x + rect.width + gap, y: props.bounds.y },
            { x: rect.x - width, y: props.bounds.y },
            { x: rect.x + rect.width, y: props.bounds.y },
            { x: props.bounds.x, y: rect.y - height - gap },
            { x: props.bounds.x, y: rect.y + rect.height + gap }
        )
        // A narrow viewport may leave no full-width slot beside the panel at
        // the source's vertical position. Use the lower open strip while
        // preserving the card's readable width and type scale.
        rawCandidates.push(
            { x: rect.x - width, y: viewportHeight - height - 12 },
            { x: rect.x + rect.width, y: viewportHeight - height - 12 }
        )
    }
    const candidates = rawCandidates.map(point => ({ x: clampX(point.x), y: clampY(point.y) }))
    const source = { x: props.bounds.x, y: props.bounds.y, width: props.bounds.width, height: props.bounds.height }
    const avoid = props.avoidRects || []
    const scored = candidates.map(point => {
        const card = { ...point, width, height }
        const overlap = avoid.reduce((sum, rect) => {
            if (!rectOverlap(card, rect)) return sum
            const width = Math.max(0, Math.min(card.x + card.width, rect.x + rect.width) - Math.max(card.x, rect.x))
            const height = Math.max(0, Math.min(card.y + card.height, rect.y + rect.height) - Math.max(card.y, rect.y))
            return sum + width * height
        }, 0)
        const sourceOverlap = rectOverlap(card, source) ? 1 : 0
        return { ...point, score: overlap + sourceOverlap * 100000 }
    }).sort((a, b) => a.score - b.score)
    const selected = scored[0] || candidates[0] || { x: 12, y: 12 }
    const { x, y } = selected
    return {
        left: `${Math.round(x)}px`,
        top: `${Math.round(y)}px`,
        width: `${Math.round(width)}px`,
        maxHeight: `${Math.round(maxHeight)}px`,
        '--hover-preview-width': `${Math.round(width)}px`
    }
})

const kindLabel = computed(() => ({
    text: locale.value === 'zh-CN' ? '文本' : 'Text', markdown: 'Markdown', 'quote-card': locale.value === 'zh-CN' ? '引用' : 'Quote', hyperlink: locale.value === 'zh-CN' ? '链接' : 'Link',
    image: locale.value === 'zh-CN' ? '图片' : 'Image', blank: locale.value === 'zh-CN' ? '空白' : 'Blank', unknown: props.pluginLabel || (locale.value === 'zh-CN' ? '插件' : 'Plugin')
}[preview.value.kind] || preview.value.sourceKind))
const footerLabel = computed(() => preview.value.kind === 'image'
    ? (preview.value.image?.type || 'image')
    : (locale.value === 'zh-CN' ? '只读预览' : 'Read-only preview'))
const emptyLabel = computed(() => locale.value === 'zh-CN' ? '暂无内容' : 'No content')
const unknownLabel = computed(() => locale.value === 'zh-CN' ? '此节点类型暂不支持预览。' : 'Preview is not available for this node type.')
const imageStatus = computed(() => imageError.value
    ? (locale.value === 'zh-CN' ? '预览不可用' : 'Preview unavailable')
    : (locale.value === 'zh-CN' ? '暂无缓存预览' : 'No cached preview'))

function releaseImageUrl() {
    if (imageObjectUrl) URL.revokeObjectURL(imageObjectUrl)
    imageObjectUrl = ''
    imageUrl.value = ''
}

async function loadCachedImage() {
    const generation = ++imageGeneration
    imageError.value = false
    releaseImageUrl()
    const image = preview.value.image
    if (preview.value.kind !== 'image' || !image?.cacheable || !image.assetId || !image.roomId) return
    try {
        const blob = await imageCacheService.getCached({
            serverUrl: apiService.getBaseUrl(),
            userId: getUserId() || 'anonymous',
            roomId: image.roomId,
            assetId: image.assetId,
            version: image.version,
            variant: 'preview'
        })
        if (generation !== imageGeneration || !blob) return
        imageObjectUrl = URL.createObjectURL(blob)
        imageUrl.value = imageObjectUrl
    } catch {
        if (generation === imageGeneration) imageError.value = true
    }
}

function handleImageError() {
    imageError.value = true
    releaseImageUrl()
}

function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') {
        event.stopPropagation()
        return
    }
    event.preventDefault()
    event.stopPropagation()
    emit('dismiss')
}

watch(() => [props.roomId, preview.value.kind, preview.value.image?.roomId, preview.value.image?.assetId, preview.value.image?.version, preview.value.image?.cacheable], loadCachedImage, { immediate: true })
watch(() => [preview.value.kind, preview.value.title, preview.value.blocks.length, props.viewport.width, props.viewport.height], async () => {
    await nextTick()
    if (cardRef.value) cardSize.value = { width: cardRef.value.offsetWidth, height: cardRef.value.offsetHeight }
})
onMounted(() => {
    if (cardRef.value && typeof ResizeObserver !== 'undefined') {
        cardResizeObserver = new ResizeObserver(entries => {
            const rect = entries[0]?.contentRect
            if (rect) cardSize.value = { width: rect.width, height: cardRef.value?.offsetHeight || rect.height }
        })
        cardResizeObserver.observe(cardRef.value)
    }
})
onBeforeUnmount(() => {
    cardResizeObserver?.disconnect()
    cardResizeObserver = null
    imageGeneration += 1
    releaseImageUrl()
})
</script>

<style scoped>
.node-hover-preview {
    position: absolute;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-sizing: border-box;
    min-height: 0;
    padding: 14px 15px 11px;
    overflow: hidden;
    pointer-events: auto;
    color: var(--text-primary);
    background: color-mix(in srgb, var(--bg-primary) 96%, var(--color-primary) 4%);
    border: 1px solid var(--border-color);
    border-radius: 12px;
    box-shadow: var(--shadow-lg);
    user-select: text;
    outline: none;
    animation: hover-preview-enter 160ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
.node-hover-preview:focus-visible {
    box-shadow:
        0 0 0 2px var(--accent-primary),
        var(--shadow-lg);
}
.node-hover-preview__header,
.node-hover-preview__footer {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    color: var(--text-tertiary);
    font-size: 10px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    flex: 0 0 auto;
}
.node-hover-preview__title {
    flex: 0 0 auto;
    margin: 0;
    color: var(--text-primary);
    font-size: 15px;
    line-height: 1.25;
    font-weight: 650;
    overflow-wrap: anywhere;
}
.node-hover-preview__kind {
    color: var(--accent-primary);
    font-weight: 650;
}
.node-hover-preview__truncated {
    color: var(--text-tertiary);
}
.node-hover-preview__blocks {
    display: flex;
    flex-direction: column;
    gap: 7px;
    flex: 1 1 auto;
    min-height: 0;
    max-height: 360px;
    overflow: auto;
    padding-right: 4px;
}
.node-hover-preview__block {
    display: flex;
    gap: 7px;
    min-width: 0;
    color: var(--text-secondary);
    font-size: 12px;
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
.node-hover-preview__block.is-heading {
    color: var(--text-primary);
    font-weight: 650;
}
.node-hover-preview__block.is-quote {
    padding-left: 9px;
    border-left: 2px solid var(--accent-primary);
}
.node-hover-preview__block.is-code {
    padding: 6px 8px;
    border-radius: 6px;
    background: var(--bg-secondary);
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 11px;
}
.node-hover-preview__bullet {
    flex: 0 0 auto;
    color: var(--accent-primary);
}
.node-hover-preview__block-text {
    min-width: 0;
}
.node-hover-preview__block-text code {
    padding: 1px 3px;
    border-radius: 3px;
    background: var(--bg-secondary);
    font-size: 0.9em;
}
.node-hover-preview__author,
.node-hover-preview__domain {
    flex: 0 0 auto;
    color: var(--text-secondary);
    font-size: 11px;
}
.node-hover-preview__link {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
}
.node-hover-preview__url {
    color: var(--text-tertiary);
    font-size: 11px;
    overflow-wrap: anywhere;
}
.node-hover-preview__notice {
    padding: 14px 0;
    color: var(--text-secondary);
    font-size: 12px;
}
.node-hover-preview__image-frame {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 180px;
    height: 180px;
    box-sizing: border-box;
    min-height: 110px;
    max-height: 220px;
    overflow: hidden;
    border-radius: 7px;
    background: repeating-conic-gradient(#e7e9ee 0 25%, #f6f7f9 0 50%) 50% / 14px 14px;
}
.node-hover-preview__image-frame img {
    display: block;
    width: auto;
    height: auto;
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
}
.node-hover-preview__image-placeholder {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 28px;
    color: var(--text-tertiary);
    font-size: 11px;
    text-align: center;
}
.node-hover-preview__placeholder-icon {
    font-size: 28px;
    opacity: 0.65;
}
@keyframes hover-preview-enter {
    from {
        opacity: 0;
        transform: translateY(4px) scale(0.985);
    }
    to {
        opacity: 1;
        transform: translateY(0) scale(1);
    }
}
.hover-preview-enter-active,
.hover-preview-leave-active {
    transition:
        opacity 140ms ease,
        transform 160ms ease;
}
.hover-preview-enter-from,
.hover-preview-leave-to {
    opacity: 0;
    transform: translateY(4px) scale(0.985);
}
@media (prefers-reduced-motion: reduce) {
    .node-hover-preview,
    .hover-preview-enter-active,
    .hover-preview-leave-active {
        animation: none;
        transition: none;
    }
    .node-hover-preview {
        scroll-behavior: auto;
    }
}
</style>
