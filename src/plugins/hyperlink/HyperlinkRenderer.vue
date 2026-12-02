<template>
    <div
        class="hyperlink-renderer"
        :style="rendererStyle"
        :class="{
            compact: isCompact,
            empty: !hasUrl,
            invalid: hasUrl && !parsedUrl,
            secure: isSecure
        }"
    >
        <div v-if="hasUrl" class="link-card">
            <div class="link-main">
                <div class="site-mark" aria-hidden="true">
                    <img
                        v-if="faviconUrl"
                        class="favicon"
                        :src="faviconUrl"
                        alt=""
                        @error="handleFaviconError"
                    />
                    <LinkIcon v-else />
                </div>

                <div class="link-copy">
                    <div class="title-row">
                        <span class="link-title">{{ displayTitle }}</span>
                        <span v-if="!isCompact" class="scheme-pill">{{ protocolLabel }}</span>
                    </div>
                    <div class="link-meta">
                        <span class="link-domain">{{ domainLabel }}</span>
                    </div>
                </div>

                <JumpIcon v-if="!isCompact" class="open-mark" aria-hidden="true" />
            </div>

            <div v-if="!isCompact" class="link-url">{{ shortUrl }}</div>
        </div>

        <div v-else class="empty-state">
            <div class="site-mark empty-mark" aria-hidden="true">
                <LinkIcon />
            </div>
            <div class="empty-copy">
                <span class="empty-title">{{ t('plugins.hyperlink.renderer.defaultTitle') }}</span>
                <span class="empty-hint">{{ t('plugins.hyperlink.renderer.emptyHint') }}</span>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { JumpIcon, LinkIcon } from 'tdesign-icons-vue-next'
import type { DisplayMode, NodeContent } from '../index'

const props = withDefaults(defineProps<{
    content: NodeContent
    width?: number
    height?: number
    displayMode?: DisplayMode
    scale?: number
}>(), {
    width: 200,
    height: 120,
    displayMode: 'full'
})

const { t } = useI18n()

const faviconFailed = ref(false)
const rawUrl = computed(() => (props.content?.data || '').trim())
const renderScale = computed(() => {
    const value = Number(props.scale)
    return Number.isFinite(value) && value > 0 ? value : 1
})
const rendererStyle = computed(() => ({
    '--node-render-scale': String(renderScale.value)
}))
const customTitle = computed(() => {
    const value = props.content?.metadata?.title
    return typeof value === 'string' ? value.trim() : ''
})

const hasUrl = computed(() => rawUrl.value.length > 0)
const parsedUrl = computed(() => parseUrl(rawUrl.value))
const isCompact = computed(() => props.displayMode === 'card' || props.width < 220 || props.height < 105)
const isSecure = computed(() => parsedUrl.value?.protocol === 'https:')

const faviconUrl = computed(() => {
    const parsed = parsedUrl.value
    if (faviconFailed.value || !parsed || !['http:', 'https:'].includes(parsed.protocol)) return ''
    return `${parsed.origin}/favicon.ico`
})

const domainLabel = computed(() => {
    const parsed = parsedUrl.value
    if (!parsed) return rawUrl.value
    return parsed.hostname.replace(/^www\./i, '')
})

const displayTitle = computed(() => {
    return customTitle.value || domainLabel.value || t('plugins.hyperlink.renderer.defaultTitle')
})

const protocolLabel = computed(() => {
    const protocol = parsedUrl.value?.protocol.replace(':', '')
    return protocol || 'url'
})

const shortUrl = computed(() => {
    const parsed = parsedUrl.value
    if (!parsed) return rawUrl.value

    const host = parsed.hostname.replace(/^www\./i, '')
    const path = parsed.pathname === '/' ? '' : parsed.pathname
    return `${host}${path}${parsed.search}${parsed.hash}`
})

watch(rawUrl, () => {
    faviconFailed.value = false
})

function parseUrl(value: string) {
    if (!value) return null

    try {
        return new URL(value)
    } catch {
        // Be tolerant for pasted domains while keeping the stored value unchanged.
        if (/^[\w.-]+\.[a-z]{2,}([/:?#].*)?$/i.test(value)) {
            try {
                return new URL(`https://${value}`)
            } catch {
                return null
            }
        }
        return null
    }
}

function handleFaviconError() {
    faviconFailed.value = true
}
</script>

<style scoped>
.hyperlink-renderer {
    --link-surface-soft: color-mix(
        in srgb,
        var(--bg-primary, #ffffff) 72%,
        var(--color-primary, #667eea) 6%
    );
    --link-border: color-mix(
        in srgb,
        var(--border-color, #dcdfe6) 78%,
        var(--color-primary, #667eea)
    );
    --link-text: var(--text-primary, #2c3e50);
    --link-muted: var(--text-secondary, #606266);
    --link-faint: var(--text-tertiary, #909399);
    --link-accent: var(--accent-primary, #409eff);
    --link-accent-soft: color-mix(in srgb, var(--accent-primary, #409eff) 14%, transparent);
    --link-url-bg: color-mix(in srgb, var(--bg-tertiary, #ebeef5) 62%, transparent);
    width: 100%;
    height: 100%;
    min-width: 0;
    display: flex;
    align-items: stretch;
    justify-content: stretch;
    padding: calc(10px * var(--node-render-scale)) calc(12px * var(--node-render-scale));
    box-sizing: border-box;
    overflow: hidden;
    color: var(--link-text);
}

.link-card,
.empty-state {
    width: 100%;
    height: 100%;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: calc(10px * var(--node-render-scale));
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
}

.hyperlink-renderer:hover .link-card,
.hyperlink-renderer:hover .empty-state {
    color: var(--link-text);
}

.link-main {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: calc(10px * var(--node-render-scale));
}

.site-mark {
    width: calc(36px * var(--node-render-scale));
    height: calc(36px * var(--node-render-scale));
    flex: 0 0 calc(36px * var(--node-render-scale));
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid color-mix(in srgb, var(--link-accent) 20%, var(--link-border));
    border-radius: calc(8px * var(--node-render-scale));
    background: var(--link-surface-soft);
    color: var(--link-accent);
    overflow: hidden;
}

.site-mark svg {
    width: calc(18px * var(--node-render-scale));
    height: calc(18px * var(--node-render-scale));
}

.favicon {
    width: calc(22px * var(--node-render-scale));
    height: calc(22px * var(--node-render-scale));
    object-fit: contain;
}

.link-copy,
.empty-copy {
    min-width: 0;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: calc(4px * var(--node-render-scale));
}

.title-row {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: calc(8px * var(--node-render-scale));
}

.link-title,
.empty-title {
    min-width: 0;
    color: var(--link-text);
    font-size: calc(14px * var(--node-render-scale));
    font-weight: 760;
    letter-spacing: 0;
    line-height: 1.25;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.scheme-pill {
    flex: 0 0 auto;
    max-width: calc(58px * var(--node-render-scale));
    padding: calc(2px * var(--node-render-scale)) calc(6px * var(--node-render-scale));
    border-radius: 999px;
    background: var(--link-accent-soft);
    color: var(--link-accent);
    font-size: calc(10px * var(--node-render-scale));
    font-weight: 760;
    line-height: 1.2;
    text-transform: uppercase;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.link-meta {
    min-width: 0;
    display: flex;
    align-items: center;
}

.link-domain,
.empty-hint {
    min-width: 0;
    color: var(--link-muted);
    font-size: calc(12px * var(--node-render-scale));
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.open-mark {
    width: calc(17px * var(--node-render-scale));
    height: calc(17px * var(--node-render-scale));
    flex: 0 0 auto;
    color: var(--link-faint);
}

.link-url {
    min-width: 0;
    padding: calc(5px * var(--node-render-scale)) calc(8px * var(--node-render-scale));
    border: 1px solid color-mix(in srgb, var(--link-border) 72%, transparent);
    border-radius: calc(6px * var(--node-render-scale));
    background: var(--link-url-bg);
    color: var(--link-faint);
    font-family: 'Cascadia Mono', Consolas, 'SFMono-Regular', Menlo, monospace;
    font-size: calc(11px * var(--node-render-scale));
    font-weight: 400;
    line-height: 1.3;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.empty-state {
    flex-direction: row;
    align-items: center;
}

.empty-mark {
    background: var(--link-accent-soft);
}

.hyperlink-renderer.compact .link-card {
    gap: 0;
    padding: 0;
}

.hyperlink-renderer.compact .site-mark {
    width: calc(30px * var(--node-render-scale));
    height: calc(30px * var(--node-render-scale));
    flex-basis: calc(30px * var(--node-render-scale));
    border-radius: calc(7px * var(--node-render-scale));
}

.hyperlink-renderer.compact .favicon {
    width: calc(18px * var(--node-render-scale));
    height: calc(18px * var(--node-render-scale));
}

.hyperlink-renderer.compact .link-title {
    font-size: calc(13px * var(--node-render-scale));
}

.hyperlink-renderer.compact .link-domain {
    font-size: calc(11px * var(--node-render-scale));
}

.hyperlink-renderer.invalid .site-mark {
    color: var(--dialog-danger, #ef4444);
    border-color: color-mix(in srgb, var(--dialog-danger, #ef4444) 32%, var(--link-border));
}

html[data-theme='dark'] .hyperlink-renderer {
    --link-surface-soft: rgba(255, 255, 255, 0.05);
    --link-border: rgba(255, 255, 255, 0.12);
    --link-text: var(--text-primary, #e4e7ed);
    --link-muted: var(--text-secondary, #c0c4cc);
    --link-faint: var(--text-tertiary, #909399);
    --link-accent: var(--accent-primary, #409eff);
    --link-accent-soft: rgba(64, 158, 255, 0.14);
    --link-url-bg: rgba(255, 255, 255, 0.05);
}
</style>
