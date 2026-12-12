<template>
    <component :is="panel" v-if="panel" :model-value="modelValue" :opener="opener" @update:model-value="$emit('update:modelValue', $event)" />
    <Teleport to="body">
        <div v-if="modelValue && !panel" class="settings-pending" role="dialog" aria-modal="true" tabindex="-1" ref="pendingRef" @keydown.esc.prevent="$emit('update:modelValue', false)" @keydown.tab="trapPendingFocus">
            <AsyncContentState :error="error" @retry="load" />
            <button type="button" @click="$emit('update:modelValue', false)">{{ locale === 'en-US' ? 'Close' : '关闭' }}</button>
        </div>
    </Teleport>
</template>
<script setup lang="ts">
import { markRaw, nextTick, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AsyncContentState from './AsyncContentState.vue'
const props = defineProps<{ modelValue: boolean }>()
defineEmits(['update:modelValue'])
const { locale } = useI18n()
const panel = shallowRef(), error = shallowRef<unknown>(), pendingRef = ref<HTMLElement>(), opener = shallowRef<HTMLElement | null>(null)
let loading = false
function trapPendingFocus(event: KeyboardEvent) {
    const buttons = [...(pendingRef.value?.querySelectorAll<HTMLButtonElement>('button') || [])]
    const first = buttons[0], last = buttons[buttons.length - 1]
    if (event.shiftKey && (document.activeElement === first || document.activeElement === pendingRef.value)) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && (document.activeElement === last || document.activeElement === pendingRef.value)) { event.preventDefault(); first?.focus() }
}
async function load() {
    if (loading) return
    loading = true; error.value = null
    try { panel.value = markRaw((await import('./SettingsPanel.vue')).default) }
    catch (reason) { error.value = reason }
    finally { loading = false }
}
watch(() => props.modelValue, async open => {
    if (open) {
        opener.value = document.activeElement instanceof HTMLElement ? document.activeElement : null
        if (!panel.value) { void load(); await nextTick(); pendingRef.value?.focus() }
    } else if (!panel.value && opener.value?.isConnected) opener.value.focus()
}, { immediate: true })
</script>
<style scoped>
.settings-pending {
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
