<template>
    <div class="quote-card" :style="rendererStyle" :class="{ compact: displayMode === 'card' }">
        <div class="quote-text">“{{ quoteText }}”</div>
        <div class="quote-author">- {{ author }}</div>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RendererProps } from '../index'

const props = defineProps<RendererProps>()
const { t } = useI18n()

const renderScale = computed(() => {
    const value = Number(props.scale)
    return Number.isFinite(value) && value > 0 ? value : 1
})
const rendererStyle = computed(() => ({
    '--node-render-scale': String(renderScale.value)
}))
const quoteText = computed(() => String(props.content?.data || '').trim() || t('plugins.quoteCard.renderer.emptyQuote'))
const author = computed(() => String(props.content?.metadata?.author || '').trim() || t('plugins.quoteCard.renderer.anonymous'))
</script>

<style scoped>
.quote-card {
    --quote-card-surface: linear-gradient(
        160deg,
        rgba(255, 255, 255, 0.16),
        rgba(255, 255, 255, 0.04)
    );
    --quote-card-text: rgba(255, 255, 255, 0.96);
    --quote-card-muted: rgba(255, 255, 255, 0.72);
    --quote-card-accent: rgba(255, 255, 255, 0.46);
    width: 100%;
    height: 100%;
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: calc(18px * var(--node-render-scale)) calc(20px * var(--node-render-scale));
    box-sizing: border-box;
    background: var(--quote-card-surface);
    color: var(--quote-card-text);
}

.quote-card::before {
    content: '';
    position: absolute;
    left: 0;
    top: calc(14px * var(--node-render-scale));
    bottom: calc(14px * var(--node-render-scale));
    width: calc(3px * var(--node-render-scale));
    border-radius: 0 calc(3px * var(--node-render-scale)) calc(3px * var(--node-render-scale)) 0;
    background: var(--quote-card-accent);
}

.quote-card.compact {
    padding: calc(10px * var(--node-render-scale)) calc(12px * var(--node-render-scale));
}

.quote-card.compact::before {
    top: calc(10px * var(--node-render-scale));
    bottom: calc(10px * var(--node-render-scale));
}

.quote-text {
    position: relative;
    font-size: calc(18px * var(--node-render-scale));
    line-height: 1.6;
    font-weight: 600;
    color: var(--quote-card-text);
    white-space: pre-wrap;
    word-break: break-word;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
}

.quote-card.compact .quote-text {
    font-size: calc(13px * var(--node-render-scale));
}

.quote-author {
    position: relative;
    margin-top: calc(12px * var(--node-render-scale));
    font-size: calc(13px * var(--node-render-scale));
    color: var(--quote-card-muted);
    letter-spacing: 0.08em;
    text-transform: uppercase;
}

.quote-card.compact .quote-author {
    font-size: calc(11px * var(--node-render-scale));
}

html[data-theme='dark'] .quote-card {
    --quote-card-surface: transparent;
    --quote-card-text: #e4e7ed;
    --quote-card-muted: #c0c4cc;
    --quote-card-accent: #409eff;
}
</style>
