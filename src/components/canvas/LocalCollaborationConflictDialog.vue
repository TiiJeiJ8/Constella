<template>
    <Teleport to="body">
        <Transition name="overlay-fade">
            <div v-if="conflict" class="dialog-overlay" @click.self="$emit('cancel')" @keydown.esc.stop="$emit('cancel')">
                <section ref="dialog" class="dialog-container" role="dialog" aria-modal="true" aria-labelledby="collaboration-conflict-title" tabindex="-1" @keydown.tab="trapFocus">
                    <div class="dialog-header"><h3 id="collaboration-conflict-title">{{ t('canvas.collaboration.conflictTitle') }}</h3></div>
                    <div class="dialog-content">
                        <p>{{ t(conflict.accessRevoked ? 'canvas.collaboration.accessRevoked' : conflict.reason === 'permission' ? 'canvas.collaboration.permissionConflict' : 'canvas.collaboration.generationConflict', { serverGeneration: conflict.serverGeneration }) }}</p>
                        <p>{{ t(conflict.accessRevoked ? 'canvas.collaboration.revokedChoices' : 'canvas.collaboration.conflictChoices') }}</p>
                    </div>
                    <div class="dialog-actions">
                        <button type="button" class="cancel-btn" @click="$emit('cancel')">{{ t('canvas.collaboration.keepOffline') }}</button>
                        <button type="button" class="export-btn" @click="$emit('export')">{{ t('canvas.collaboration.exportLocal') }}</button>
                        <button type="button" class="confirm-btn danger" @click="$emit('discard')">{{ t(conflict.accessRevoked ? 'canvas.collaboration.discardLocal' : 'canvas.collaboration.useServer') }}</button>
                    </div>
                </section>
            </div>
        </Transition>
    </Teleport>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LocalCollaborationConflict } from '@/composables/useYjs'
const props = defineProps<{ conflict: LocalCollaborationConflict | null }>()
defineEmits<{ cancel: []; export: []; discard: [] }>()
const { t } = useI18n()
const dialog = ref<HTMLElement | null>(null)
watch(() => props.conflict, async value => { if (value) { await nextTick(); dialog.value?.focus() } }, { immediate: true })
function trapFocus(event: KeyboardEvent) {
    const buttons = Array.from(dialog.value?.querySelectorAll<HTMLButtonElement>('button') || [])
    const next = buttons.indexOf(document.activeElement as HTMLButtonElement) + (event.shiftKey ? -1 : 1)
    event.preventDefault()
    buttons[(next + buttons.length) % buttons.length]?.focus()
}
</script>

<style scoped>
.dialog-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.78);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 11000;
    backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
    -webkit-backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
}
.dialog-container {
    width: min(560px, calc(100vw - 24px));
    background: color-mix(in srgb, var(--bg-primary) 92%, #000 8%);
    border-radius: 16px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
    border: 1px solid color-mix(in srgb, var(--border-color) 82%, #fff 18%);
    color: var(--text-primary);
    overflow: hidden;
    outline: none;
}
.dialog-header {
    padding: 24px 24px 12px;
}
h3 {
    margin: 0;
    font-size: 18px;
}
.dialog-content {
    padding: 0 24px 16px;
    font-size: 14px;
    line-height: 1.6;
}
p {
    margin: 0 0 10px;
}
.dialog-actions {
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 10px;
    padding: 16px 24px;
    border-top: 1px solid var(--border-light);
}
button {
    padding: 10px 15px;
    border: none;
    border-radius: 8px;
    cursor: pointer;
    color: var(--text-primary);
    background: var(--bg-tertiary);
}
button:hover {
    background: var(--dialog-control-hover);
}
.export-btn {
    background: var(--accent-primary);
    color: #fff;
}
.danger {
    background: var(--form-error-color);
    color: #fff;
}
.overlay-fade-enter-active,
.overlay-fade-leave-active {
    transition: opacity 0.2s ease;
}
.overlay-fade-enter-from,
.overlay-fade-leave-to {
    opacity: 0;
}
</style>
