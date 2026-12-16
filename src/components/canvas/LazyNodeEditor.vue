<template>
    <component v-if="editor" :is="editor" v-bind="$attrs" @close="emit('close')">
        <template #ai><slot name="ai" /></template>
    </component>
    <Teleport v-else to="body">
        <div class="editor-pending-overlay" role="dialog" aria-modal="true" tabindex="-1" ref="pending" @keydown.esc.prevent="emit('close')" @keydown.tab.prevent="focusPending">
            <div class="editor-pending-card">
                <AsyncContentState :error="error" @retry="load" />
                <button type="button" @click="emit('close')">{{ locale === 'en-US' ? 'Close' : '关闭' }}</button>
            </div>
        </div>
    </Teleport>
</template>
<script setup lang="ts">
import { markRaw, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AsyncContentState from '../base/AsyncContentState.vue'
import { loadMarkdownEditorNext } from '@/utils/markdownEditorWarmup'
defineOptions({ inheritAttrs: false })
const emit = defineEmits(['close'])
const props = defineProps<{ kind: 'text' | 'markdown' }>()
const { locale } = useI18n()
const editor = shallowRef(), error = shallowRef<unknown>(), pending = ref<HTMLElement>()
let generation = 0
async function load() {
    const attempt = ++generation
    editor.value = null; error.value = null
    void nextTick(() => pending.value?.focus())
    try {
        const loaded = props.kind === 'markdown' ? await loadMarkdownEditorNext() : await import('./TextNodeEditorModalNext.vue')
        if (attempt === generation) editor.value = markRaw(loaded.default)
    } catch (reason) { if (attempt === generation) error.value = reason }
}
function focusPending(event: KeyboardEvent) {
    const buttons = [...(pending.value?.querySelectorAll('button') || [])]
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(current + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus()
}
watch(() => props.kind, load, { immediate: true })
onUnmounted(() => { generation++ })
</script>
<style scoped>
.editor-pending-overlay {
    position: fixed;
    inset: 0;
    z-index: 2100;
    display: grid;
    place-items: center;
    background: #0005;
}
.editor-pending-card {
    padding: 24px;
    min-width: 280px;
    border-radius: 16px;
    background: var(--bg-primary);
    color: var(--text-primary);
    text-align: center;
}
.editor-pending-card > button {
    padding: 8px 16px;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    color: inherit;
    background: var(--bg-secondary);
}
</style>
