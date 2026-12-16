<template>
    <component :is="panel" v-if="panel" :model-value="modelValue" :opener="openerElement" :initial-category="initialCategory" @update:model-value="$emit('update:modelValue', $event)" />
    <Teleport to="body">
        <div v-if="modelValue && !panel && !error" class="settings-loading-status" role="status">{{ locale === 'en-US' ? 'Loading settings…' : '正在加载设置…' }}</div>
        <div v-if="modelValue && !panel && error" class="settings-error" role="dialog" aria-modal="true" tabindex="-1" ref="errorRef" @keydown.esc.prevent="emit('update:modelValue', false)" @keydown.tab="trapPendingFocus">
            <AsyncContentState :error="error" @retry="retryLoad" />
            <button type="button" @click="emit('update:modelValue', false)">{{ locale === 'en-US' ? 'Close' : '关闭' }}</button>
        </div>
    </Teleport>
</template>
<script setup lang="ts">
import { markRaw, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AsyncContentState from './AsyncContentState.vue'
import { requestLazyModuleReload } from '@/utils/lazyModuleRetry'
const props = withDefaults(defineProps<{ modelValue: boolean; retryView?: string; opener?: HTMLElement | null; initialCategory?: string }>(), { retryView: 'home', opener: null, initialCategory: '' })
const emit = defineEmits(['update:modelValue'])
const { locale } = useI18n()
const panel = shallowRef(), error = shallowRef<unknown>(), errorRef = ref<HTMLElement>(), openerElement = shallowRef<HTMLElement | null>(null)
let loading = false
function handlePendingKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !props.modelValue || panel.value) return
    event.preventDefault()
    event.stopImmediatePropagation()
    emit('update:modelValue', false)
}
function trapPendingFocus(event: KeyboardEvent) {
    const buttons = [...(errorRef.value?.querySelectorAll<HTMLButtonElement>('button') || [])]
    const first = buttons[0], last = buttons[buttons.length - 1]
    if (event.shiftKey && (document.activeElement === first || document.activeElement === errorRef.value)) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && (document.activeElement === last || document.activeElement === errorRef.value)) { event.preventDefault(); first?.focus() }
}
async function load() {
    if (loading) return
    loading = true; error.value = null
    window.addEventListener('keydown', handlePendingKeydown, true)
    try { panel.value = markRaw((await import('./SettingsPanel.vue')).default) }
    catch (reason) {
        error.value = reason
        await nextTick()
        if (props.modelValue) errorRef.value?.focus()
    }
    finally { loading = false; window.removeEventListener('keydown', handlePendingKeydown, true) }
}
function retryLoad() {
    if (requestLazyModuleReload(props.retryView, true)) return
    void load()
}
watch(() => props.modelValue, async open => {
    if (open) {
        openerElement.value = props.opener || (document.activeElement instanceof HTMLElement ? document.activeElement : null)
        if (!panel.value) { void load(); if (loading) window.addEventListener('keydown', handlePendingKeydown, true) }
    } else {
        window.removeEventListener('keydown', handlePendingKeydown, true)
        if (!panel.value && openerElement.value?.isConnected) openerElement.value.focus({ preventScroll: true })
    }
}, { immediate: true })
onUnmounted(() => window.removeEventListener('keydown', handlePendingKeydown, true))
</script>
<style scoped>
.settings-loading-status {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
}
.settings-error {
    position: fixed;
    z-index: 2000;
    inset: 20%;
    padding: 24px;
    border-radius: 16px;
    background: var(--bg-primary);
    box-shadow: var(--shadow-lg);
    text-align: center;
}
</style>
