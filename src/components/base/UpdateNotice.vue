<template>
    <Teleport to="body">
        <Transition name="overlay-fade" @after-leave="restoreOpenerFocus">
            <div v-if="modelValue" class="update-overlay" @click.self="dismiss">
                <section
                    ref="dialogRef"
                    class="update-dialog"
                    role="dialog"
                    aria-modal="true"
                    :aria-label="copy.title"
                    tabindex="-1"
                    @click.stop
                >
                    <header class="update-header">
                        <div>
                            <p class="update-eyebrow">Constella</p>
                            <h2>{{ copy.title }}</h2>
                        </div>
                        <button class="update-close" type="button" :aria-label="copy.later" @click="dismiss">×</button>
                    </header>

                    <div class="update-version-row">
                        <span>{{ copy.current }} <strong>{{ update.currentVersion }}</strong></span>
                        <span class="update-arrow" aria-hidden="true">→</span>
                        <span>{{ copy.latest }} <strong>{{ update.latestVersion }}</strong></span>
                    </div>
                    <p v-if="publishedAt" class="update-date">{{ publishedAt }}</p>

                    <div class="update-notes" :aria-label="copy.notes">
                        <h3>{{ copy.notes }}</h3>
                        <ul v-if="update.summary?.length">
                            <li v-for="(line, index) in update.summary" :key="`${index}-${line}`">{{ line.replace(/^•\s*/, '') }}</li>
                        </ul>
                        <p v-else class="update-empty">{{ copy.notesFallback }}</p>
                    </div>

                    <div class="update-reminders">
                        <label>
                            <input v-model="remindTomorrow" type="checkbox" />
                            <span>{{ copy.remindTomorrow }}</span>
                        </label>
                        <label>
                            <input v-model="ignoreVersion" type="checkbox" />
                            <span>{{ copy.ignoreVersion }}</span>
                        </label>
                    </div>

                    <footer class="update-actions">
                        <button class="update-button secondary" type="button" @click="dismiss">{{ copy.later }}</button>
                        <button class="update-button primary" type="button" @click="openRelease">{{ copy.viewRelease }}</button>
                    </footer>
                </section>
            </div>
        </Transition>
    </Teleport>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps({
    modelValue: { type: Boolean, default: false },
    update: { type: Object, required: true },
    locale: { type: String, default: 'zh-CN' },
    opener: { type: Object, default: null }
})

const emit = defineEmits(['dismiss', 'open-release'])
const remindTomorrow = ref(false)
const ignoreVersion = ref(false)
const dialogRef = ref(null)
let openerElement = null

const copy = computed(() => props.locale === 'en-US'
    ? {
        title: 'A new version is available', current: 'Current', latest: 'Latest', notes: 'What’s changed',
        notesFallback: 'Release notes are available on the release page.',
        remindTomorrow: 'Don’t remind me again today', ignoreVersion: 'Don’t remind me about this version',
        later: 'Later', viewRelease: 'View release'
    }
    : {
        title: '发现新版本', current: '当前版本', latest: '最新版本', notes: '更新内容',
        notesFallback: '请前往发布页面查看完整更新说明。',
        remindTomorrow: '今天不再提醒', ignoreVersion: '此版本不再提醒',
        later: '稍后', viewRelease: '查看完整更新'
    })

const publishedAt = computed(() => {
    if (!props.update.publishedAt) return ''
    const date = new Date(props.update.publishedAt)
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleDateString(props.locale)
})

function finish(action) {
    emit(action, {
        remindTomorrow: remindTomorrow.value,
        ignoreVersion: ignoreVersion.value,
        version: props.update.latestVersion
    })
    remindTomorrow.value = false
    ignoreVersion.value = false
}

function dismiss() {
    finish('dismiss')
}

function openRelease() {
    finish('open-release')
}

function handleKeydown(event) {
    if (!props.modelValue) return
    if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        dismiss()
        return
    }
    if (event.key !== 'Tab') return

    // Settings can remain open underneath this notice. Keep its document-level
    // focus trap from taking keyboard ownership away from the top dialog.
    event.stopPropagation()
    const dialog = dialogRef.value
    const focusable = Array.from(dialog?.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])') || [])
        .filter(element => element.getClientRects().length > 0)
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (!first) {
        event.preventDefault()
        dialog?.focus({ preventScroll: true })
    } else if (event.shiftKey && (document.activeElement === first || !dialog?.contains(document.activeElement) || document.activeElement === dialog)) {
        event.preventDefault()
        last.focus({ preventScroll: true })
    } else if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) {
        event.preventDefault()
        first.focus({ preventScroll: true })
    }
}

function restoreOpenerFocus() {
    if (props.modelValue) return
    if (openerElement?.isConnected) openerElement.focus({ preventScroll: true })
    openerElement = null
}

watch(() => props.modelValue, async visible => {
    if (visible) {
        // Reopening during the leave animation must retain the external opener,
        // rather than capturing a control that is still leaving this dialog.
        if (!openerElement?.isConnected) {
            openerElement = props.opener instanceof HTMLElement && props.opener.isConnected
                ? props.opener
                : document.activeElement instanceof HTMLElement ? document.activeElement : null
        }
        remindTomorrow.value = false
        ignoreVersion.value = false
        await nextTick()
        if (props.modelValue) dialogRef.value?.focus({ preventScroll: true })
    }
}, { immediate: true })

onMounted(() => window.addEventListener('keydown', handleKeydown, true))
onUnmounted(() => window.removeEventListener('keydown', handleKeydown, true))
</script>

<style scoped>
.update-overlay {
    /* Native drag regions below a DOM overlay still receive non-client input
       unless the overlay explicitly subtracts them from the draggable area. */
    -webkit-app-region: no-drag;
    position: fixed;
    inset: 0;
    z-index: 12000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.78);
    backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
    -webkit-backdrop-filter: blur(var(--modal-backdrop-blur, 8px));
}

.update-dialog {
    width: min(560px, calc(100vw - 32px));
    max-height: min(82vh, 720px);
    overflow: auto;
    color: var(--text-primary);
    background: color-mix(in srgb, var(--bg-primary) 92%, #000 8%);
    border: 1px solid color-mix(in srgb, var(--border-color) 82%, #fff 18%);
    border-radius: 16px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
    outline: none;
}

.update-header {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    padding: 24px 24px 16px;
}

.update-eyebrow {
    margin: 0 0 6px;
    color: var(--text-secondary);
    font-size: 12px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
}

.update-header h2 {
    margin: 0;
    font-size: 19px;
    font-weight: 650;
}

.update-close {
    width: 32px;
    height: 32px;
    flex: 0 0 auto;
    border: 0;
    border-radius: 8px;
    color: var(--text-secondary);
    background: var(--bg-tertiary);
    font-size: 22px;
    cursor: pointer;
}

.update-version-row {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0 24px;
    padding: 13px 15px;
    border: 1px solid var(--border-light);
    border-radius: 10px;
    background: var(--bg-secondary);
    font-size: 13px;
}

.update-version-row strong {
    margin-left: 4px;
}
.update-arrow {
    color: var(--accent-primary);
}
.update-date {
    margin: 10px 24px 0;
    color: var(--text-secondary);
    font-size: 12px;
}

.update-notes {
    margin: 18px 24px 0;
    padding: 16px;
    border-radius: 10px;
    background: var(--bg-secondary);
}

.update-notes h3 {
    margin: 0 0 10px;
    font-size: 14px;
}
.update-notes ul {
    display: grid;
    gap: 8px;
    margin: 0;
    padding-left: 20px;
    font-size: 13px;
    line-height: 1.6;
}
.update-empty {
    margin: 0;
    color: var(--text-secondary);
    font-size: 13px;
}

.update-reminders {
    display: grid;
    gap: 10px;
    margin: 18px 24px;
}
.update-reminders label {
    display: flex;
    align-items: center;
    gap: 9px;
    color: var(--text-secondary);
    font-size: 13px;
    cursor: pointer;
}
.update-reminders input {
    accent-color: var(--accent-primary);
}

.update-actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    padding: 16px 24px;
    border-top: 1px solid var(--border-light);
}

.update-button {
    padding: 10px 16px;
    border: 0;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 550;
    cursor: pointer;
}
.update-button.secondary {
    color: var(--text-primary);
    background: var(--bg-tertiary);
}
.update-button.primary {
    color: #fff;
    background: var(--accent-primary);
}
.update-button.primary:hover {
    background: var(--accent-hover);
}

.overlay-fade-enter-active,
.overlay-fade-leave-active {
    transition: opacity 0.22s ease;
}
.overlay-fade-enter-from,
.overlay-fade-leave-to {
    opacity: 0;
}

@media (max-width: 560px) {
    .update-version-row {
        align-items: flex-start;
        flex-direction: column;
        gap: 6px;
    }
    .update-arrow {
        display: none;
    }
    .update-header,
    .update-actions {
        padding-left: 18px;
        padding-right: 18px;
    }
}
</style>
