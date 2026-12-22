<template>
    <Teleport to="body">
        <Transition name="text-next" @after-leave="handleAfterLeave">
            <div
                v-if="isOpen"
                v-show="!props.suspended"
                :class="{ 'is-suspended': props.suspended }"
                class="text-next-layer"
                @click.self="closeEditor"
            >
                <section class="text-next-dialog" :aria-label="t('canvas.textEditor.title')">
                    <header class="text-next-header">
                        <div>
                            <div class="text-next-title">{{ t('canvas.textEditor.title') }}</div>
                            <div class="text-next-meta">
                                {{
                                    t('canvas.textEditor.stats', {
                                        lines: lineCount,
                                        chars: charCount
                                    })
                                }}
                            </div>
                            <div
                                v-if="remoteTextCursors.length"
                                class="text-next-remote-cursors"
                                aria-live="polite"
                            >
                                <span
                                    v-for="cursor in remoteTextCursors"
                                    :key="cursor.clientId"
                                    class="text-next-remote-cursor"
                                    :style="{ '--remote-cursor-color': cursor.user.color }"
                                    :title="cursor.positionLabel"
                                >
                                    <span class="text-next-remote-dot" aria-hidden="true" />
                                    {{ cursor.user.name }} · {{ cursor.positionLabel }}
                                </span>
                            </div>
                        </div>
                        <div class="text-next-actions">
                            <div v-if="aiEnabled" class="text-next-action-group">
                                <button
                                    type="button"
                                    class="text-next-ai-button text-next-ai-ask"
                                    :title="locale === 'en-US' ? 'Ask assistant' : '询问助手'"
                                    :aria-label="locale === 'en-US' ? 'Ask assistant' : '询问助手'"
                                    :disabled="readOnlyMode || aiSelectionInvalid"
                                    @mousedown.left.prevent="
                                        requestAi(hasAiSelection ? 'selection' : 'document')
                                    "
                                    @click="
                                        handleAiClick(
                                            $event,
                                            hasAiSelection ? 'selection' : 'document'
                                        )
                                    "
                                >
                                    <AssistantFace class="text-next-ai-face" aria-hidden="true" />
                                    <span>{{ locale === 'en-US' ? 'Ask assistant' : '询问助手' }}</span>
                                </button>
                            </div>
                            <div class="text-next-action-group">
                                <button
                                    type="button"
                                    class="text-next-icon-btn"
                                    :title="t('canvas.textEditor.import')"
                                    :aria-label="t('canvas.textEditor.import')"
                                    :disabled="readOnlyMode"
                                    @click="triggerImport"
                                >
                                    <UploadIcon />
                                </button>
                                <div ref="exportMenuRef" class="text-next-menu-wrap">
                                    <button
                                        type="button"
                                        class="text-next-icon-btn"
                                        :title="t('canvas.textEditor.export')"
                                        :aria-label="t('canvas.textEditor.export')"
                                        @click="toggleExportMenu"
                                    >
                                        <DownloadIcon />
                                    </button>
                                    <div v-if="exportMenuOpen" class="text-next-export-menu">
                                        <button type="button" @click="exportText('txt')">
                                            {{ t('canvas.textEditor.exportTxt') }}
                                        </button>
                                        <button type="button" @click="exportText('pdf')">
                                            {{ t('canvas.textEditor.exportPdf') }}
                                        </button>
                                    </div>
                                </div>
                            </div>
                            <div class="text-next-action-group history">
                                <button
                                    type="button"
                                    class="text-next-icon-btn"
                                    :title="t('canvas.textEditor.undo')"
                                    :aria-label="t('canvas.textEditor.undo')"
                                    :disabled="readOnlyMode || !canUndo"
                                    @click="runUndo"
                                >
                                    <RollbackIcon />
                                </button>
                                <button
                                    type="button"
                                    class="text-next-icon-btn redo"
                                    :title="t('canvas.textEditor.redo')"
                                    :aria-label="t('canvas.textEditor.redo')"
                                    :disabled="readOnlyMode || !canRedo"
                                    @click="runRedo"
                                >
                                    <RollbackIcon />
                                </button>
                            </div>
                            <button
                                type="button"
                                class="text-next-icon-btn text-next-close"
                                :title="t('canvas.textEditor.close')"
                                :aria-label="t('canvas.textEditor.close')"
                                @click="closeEditor"
                            >
                                <CloseIcon />
                            </button>
                        </div>
                        <input
                            ref="importInputRef"
                            class="text-next-file-input"
                            type="file"
                            accept=".txt,.text,.log,.csv,.tsv,.md,.markdown,text/plain,text/markdown,text/csv"
                            @change="handleImportFileChange"
                        />
                    </header>

                    <div v-if="aiSelectionInvalid" class="text-next-ai-status" role="status">
                        {{
                            locale === 'en-US'
                                ? 'Text changed while the AI workspace was open. Select the source again.'
                                : 'AI 工作区打开期间正文已变化，请重新选择来源文字。'
                        }}
                    </div>
                    <div v-if="aiEnabled" class="text-next-ai-slot"><slot name="ai" /></div>

                    <main class="text-next-body">
                        <textarea
                            ref="textareaRef"
                            v-model="localText"
                            class="text-next-textarea"
                            :readonly="readOnlyMode"
                            :placeholder="t('canvas.textEditor.placeholder')"
                            :spellcheck="spellCheck ? 'true' : 'false'"
                            @input="handleInput"
                            @click="emitSelection"
                            @keyup="emitSelection"
                            @select="emitSelection"
                            @keydown="handleTextareaKeydown"
                        />
                        <RemoteTextCursorLayer
                            v-if="showRemoteCursors"
                            :cursors="remoteTextCursors"
                            :text="localText"
                            :target="textareaRef"
                        />
                    </main>
                </section>
            </div>
        </Transition>
    </Teleport>
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { CloseIcon, DownloadIcon, RollbackIcon, UploadIcon } from '@/components/icons'
import type { NodeContent } from '@/plugins'
import { exportDocument, type DocumentExportFormat } from '@/utils/documentExport'
import { deriveDocumentTitle, sanitizeFilename } from '@/utils/documentText'
import { useToast } from '@/utils/useToast'
import type { ResolvedTextCursor, TextCursor, UserState } from '@/composables/useAwareness'
import RemoteTextCursorLayer from '@/components/canvas/RemoteTextCursorLayer.vue'
import AssistantFace from '@/features/ai/AssistantFace.vue'
import { mapTextOffset } from '@/utils/remoteTextGeometry'

const { t, locale } = useI18n()
const toast = useToast()

const props = defineProps<{
    nodeId: string
    content: NodeContent
    readOnly?: boolean
    spellCheck?: boolean
    showRemoteCursors?: boolean
    suspended?: boolean
    aiEnabled?: boolean
}>()

interface CollaborationContext {
    otherUsers: Ref<UserState[]>
    getNodeText?: (nodeId: string) => import('yjs').Text | null
    resolveTextCursor?: (
        cursor: TextCursor | null | undefined,
        text: import('yjs').Text | null | undefined
    ) => ResolvedTextCursor | null
    textHistory?: {
        undo: () => void
        redo: () => void
        canUndo: Ref<boolean>
        canRedo: Ref<boolean>
    }
}

const collaboration = inject<CollaborationContext | null>('awareness', null)

const emit = defineEmits<{
    (e: 'update', nodeId: string, data: string): void
    (e: 'selection-change', nodeId: string, position: number, selectionEnd: number): void
    (
        e: 'ai-request',
        payload: {
            nodeId: string
            kind: 'text'
            scope: 'document' | 'selection'
            document: string
            start: number
            end: number
        }
    ): void
    (e: 'close'): void
}>()

const SAVE_DEBOUNCE_MS = 420
const HISTORY_DEBOUNCE_MS = 360
const HISTORY_LIMIT = 100

const isOpen = ref(true)
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const importInputRef = ref<HTMLInputElement | null>(null)
const exportMenuRef = ref<HTMLElement | null>(null)
const exportMenuOpen = ref(false)
const localText = ref(props.content.data || '')
const hasAiSelection = ref(false)
const aiSelectionInvalid = ref(false)
const committedText = ref(props.content.data || '')
const undoStack = ref<string[]>([])
const redoStack = ref<string[]>([])

let saveTimer: number | null = null
let historyTimer: number | null = null
let lastHistoryValue = localText.value
let applyingHistory = false

const readOnlyMode = computed(() => Boolean(props.readOnly))
const charCount = computed(() => localText.value.length)
const lineCount = computed(() => (localText.value ? localText.value.split(/\r\n|\r|\n/).length : 0))
const canUndo = computed(
    () =>
        collaboration?.textHistory?.canUndo.value ??
        (undoStack.value.length > 0 || localText.value !== lastHistoryValue)
)
const canRedo = computed(
    () => collaboration?.textHistory?.canRedo.value ?? redoStack.value.length > 0
)

const remoteTextCursors = computed(() => {
    if (props.showRemoteCursors === false) return []
    const context = collaboration
    if (!context) return []
    const text = context.getNodeText?.(props.nodeId)
    if (!text) return []

    return (context.otherUsers.value || []).flatMap((user) => {
        if (user.textCursor?.nodeId !== props.nodeId) return []
        const resolved = context.resolveTextCursor?.(user.textCursor, text)
        if (!resolved) return []
        const position = resolved.absolutePosition
        const before = localText.value.slice(0, position)
        const line = before.split(/\r\n|\r|\n/).length
        const column = position - Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) - 1
        return [
            {
                ...user,
                cursor: resolved,
                positionLabel: `L${line}:${Math.max(1, column + 1)}`
            }
        ]
    })
})

let suspendedSelection: {
    start: number
    end: number
    direction: 'forward' | 'backward' | 'none'
    scrollTop: number
    scrollLeft: number
    document: string
    changed: boolean
} | null = null
let restoringSuspendedSelection = false
let applyingExternalSelection = false

watch(
    () => props.suspended,
    async (suspended, previous) => {
        const textarea = textareaRef.value
        if (suspended && !previous) {
            clearScheduledSave()
            flushChanges()
            if (textarea) {
                suspendedSelection = {
                    start: textarea.selectionStart,
                    end: textarea.selectionEnd,
                    direction: textarea.selectionDirection,
                    scrollTop: textarea.scrollTop,
                    scrollLeft: textarea.scrollLeft,
                    document: localText.value,
                    changed: false
                }
            }
            return
        }
        if (!previous || suspended) return
        const saved = suspendedSelection
        if (!saved || !textarea) return
        restoringSuspendedSelection = true
        await nextTick()
        if (!props.suspended && isOpen.value) {
            if (
                saved.changed ||
                saved.document !== localText.value ||
                textarea.value !== saved.document
            ) {
                aiSelectionInvalid.value = true
                hasAiSelection.value = false
            } else {
                textarea.focus({ preventScroll: true })
                textarea.setSelectionRange(saved.start, saved.end, saved.direction)
                hasAiSelection.value = saved.start !== saved.end
            }
            textarea.scrollTop = saved.scrollTop
            textarea.scrollLeft = saved.scrollLeft
        }
        if (suspendedSelection === saved) suspendedSelection = null
        restoringSuspendedSelection = false
    },
    { flush: 'sync' }
)

onMounted(() => {
    window.addEventListener('keydown', handleWindowKeydown, true)
    window.addEventListener('pointerdown', handleWindowPointerDown, true)
    nextTick(() => {
        if (!readOnlyMode.value && !props.suspended) textareaRef.value?.focus()
    })
})

onBeforeUnmount(() => {
    window.removeEventListener('keydown', handleWindowKeydown, true)
    window.removeEventListener('pointerdown', handleWindowPointerDown, true)
    clearScheduledHistory()
    clearScheduledSave()
    flushChanges()
})

watch(
    () => props.content.data,
    (value) => {
        const nextText = value || ''
        if (suspendedSelection && nextText !== suspendedSelection.document)
            suspendedSelection.changed = true
        if (nextText === localText.value) return
        if (hasAiSelection.value) aiSelectionInvalid.value = true
        applyingExternalSelection = true
        void nextTick(() =>
            requestAnimationFrame(() => {
                applyingExternalSelection = false
            })
        )
        const textarea = textareaRef.value
        const selection =
            textarea && document.activeElement === textarea
                ? {
                      start: mapTextOffset(localText.value, nextText, textarea.selectionStart),
                      end: mapTextOffset(localText.value, nextText, textarea.selectionEnd),
                      direction: textarea.selectionDirection,
                      scrollTop: textarea.scrollTop,
                      scrollLeft: textarea.scrollLeft
                  }
                : null
        localText.value = nextText
        committedText.value = nextText
        resetHistory(nextText)
        if (selection && textarea)
            nextTick(() => {
                if (textarea.value !== nextText || document.activeElement !== textarea) return
                textarea.setSelectionRange(selection.start, selection.end, selection.direction)
                textarea.scrollTop = selection.scrollTop
                textarea.scrollLeft = selection.scrollLeft
            })
    }
)

function handleInput() {
    if (readOnlyMode.value || applyingHistory) return
    emitSelection()
    scheduleHistoryCheckpoint()
    scheduleSave()
}

function emitSelection() {
    const textarea = textareaRef.value
    if (!textarea) return
    hasAiSelection.value = textarea.selectionStart !== textarea.selectionEnd
    if (hasAiSelection.value && !restoringSuspendedSelection && !applyingExternalSelection)
        aiSelectionInvalid.value = false
    emit('selection-change', props.nodeId, textarea.selectionStart, textarea.selectionEnd)
}

function requestAi(scope: 'document' | 'selection') {
    if (!props.aiEnabled || props.suspended || readOnlyMode.value || aiSelectionInvalid.value)
        return
    const textarea = textareaRef.value
    if (!textarea) return
    clearScheduledSave()
    flushChanges()
    const start = scope === 'selection' ? textarea.selectionStart : 0
    const end = scope === 'selection' ? textarea.selectionEnd : localText.value.length
    if (scope === 'selection' && (start === end || aiSelectionInvalid.value)) return
    emit('ai-request', {
        nodeId: props.nodeId,
        kind: 'text',
        scope,
        document: localText.value,
        start,
        end
    })
}

function handleAiClick(event: MouseEvent, scope: 'document' | 'selection') {
    if (event.detail === 0) requestAi(scope)
}

function handleTextareaKeydown(event: KeyboardEvent) {
    const key = event.key.toLowerCase()
    const mod = event.ctrlKey || event.metaKey

    if (mod && key === 'z') {
        event.preventDefault()
        event.stopPropagation()
        event.shiftKey ? runRedo() : runUndo()
        return
    }

    if (mod && key === 'y') {
        event.preventDefault()
        event.stopPropagation()
        runRedo()
        return
    }

    if (event.key === 'Escape') {
        if (document.querySelector('.canvas-assistant[aria-hidden="false"]')) return
        event.preventDefault()
        closeEditor()
    }
}

function handleWindowKeydown(event: KeyboardEvent) {
    if (!isOpen.value || props.suspended || event.defaultPrevented) return
    if (event.key === 'Escape' && document.querySelector('.canvas-assistant[aria-hidden="false"]'))
        return
    if (
        event.target instanceof Element &&
        event.target.closest('.text-next-ai-slot, .text-next-ai-button, .canvas-assistant')
    )
        return
    const key = event.key.toLowerCase()
    const mod = event.ctrlKey || event.metaKey

    if (mod && key === 's') {
        event.preventDefault()
        flushChanges()
        return
    }

    if (event.key === 'Escape') {
        closeEditor()
    }
}

function handleAfterLeave() {
    if (!isOpen.value) emit('close')
}

function handleWindowPointerDown(event: PointerEvent) {
    const menu = exportMenuRef.value
    if (!menu || !exportMenuOpen.value) return
    if (event.target instanceof Node && menu.contains(event.target)) return
    exportMenuOpen.value = false
}

function scheduleSave() {
    if (collaboration?.getNodeText?.(props.nodeId)) {
        clearScheduledSave()
        flushChanges()
        return
    }
    if (saveTimer != null) window.clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => {
        saveTimer = null
        flushChanges()
    }, SAVE_DEBOUNCE_MS)
}

function clearScheduledSave() {
    if (saveTimer == null) return
    window.clearTimeout(saveTimer)
    saveTimer = null
}

function flushChanges() {
    if (readOnlyMode.value) return
    const nextText = localText.value
    if (nextText === committedText.value) return
    committedText.value = nextText
    emit('update', props.nodeId, nextText)
}

function scheduleHistoryCheckpoint() {
    if (historyTimer != null) window.clearTimeout(historyTimer)
    historyTimer = window.setTimeout(() => {
        historyTimer = null
        commitHistoryCheckpoint()
    }, HISTORY_DEBOUNCE_MS)
}

function clearScheduledHistory() {
    if (historyTimer == null) return
    window.clearTimeout(historyTimer)
    historyTimer = null
}

function commitHistoryCheckpoint() {
    clearScheduledHistory()
    if (localText.value === lastHistoryValue) return
    pushUndoValue(lastHistoryValue)
    lastHistoryValue = localText.value
    redoStack.value = []
}

function pushUndoValue(value: string) {
    undoStack.value.push(value)
    if (undoStack.value.length > HISTORY_LIMIT) {
        undoStack.value.shift()
    }
}

function applyHistoryValue(value: string) {
    applyingHistory = true
    localText.value = value
    lastHistoryValue = value
    nextTick(() => {
        textareaRef.value?.focus()
        applyingHistory = false
    })
    scheduleSave()
}

function runUndo() {
    if (readOnlyMode.value) return
    if (collaboration?.textHistory) {
        flushChanges()
        collaboration.textHistory.undo()
        return
    }
    commitHistoryCheckpoint()
    const previous = undoStack.value.pop()
    if (previous == null) return
    redoStack.value.push(localText.value)
    applyHistoryValue(previous)
}

function runRedo() {
    if (readOnlyMode.value) return
    if (collaboration?.textHistory) {
        flushChanges()
        collaboration.textHistory.redo()
        return
    }
    const next = redoStack.value.pop()
    if (next == null) return
    pushUndoValue(localText.value)
    applyHistoryValue(next)
}

function resetHistory(value: string) {
    clearScheduledHistory()
    undoStack.value = []
    redoStack.value = []
    lastHistoryValue = value
}

function replaceTextWithHistory(value: string) {
    if (readOnlyMode.value) return
    commitHistoryCheckpoint()
    if (value === localText.value) return
    pushUndoValue(localText.value)
    redoStack.value = []
    localText.value = value
    lastHistoryValue = value
    committedText.value = value
    emit('update', props.nodeId, value)
    nextTick(() => textareaRef.value?.focus())
}

function triggerImport() {
    if (readOnlyMode.value) return
    importInputRef.value?.click()
}

function resetImportInput() {
    if (importInputRef.value) {
        importInputRef.value.value = ''
    }
}

async function handleImportFileChange(event: Event) {
    if (readOnlyMode.value) {
        resetImportInput()
        return
    }

    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) {
        resetImportInput()
        return
    }

    if (!isSupportedTextFile(file)) {
        toast.error(t('canvas.textEditor.importInvalidType'))
        resetImportInput()
        return
    }

    try {
        const text = (await file.text()).replace(/^\uFEFF/, '')
        replaceTextWithHistory(text)
        toast.success(t('canvas.editor.importSuccess', { name: file.name }))
    } catch (error) {
        console.error('[TextNodeEditorModalNext] Text import failed:', error)
        toast.error(t('canvas.editor.importFailed'))
    } finally {
        resetImportInput()
    }
}

function isSupportedTextFile(file: File) {
    if (file.type.startsWith('text/')) return true
    const lowerName = file.name.toLowerCase()
    return ['.txt', '.text', '.log', '.csv', '.tsv', '.md', '.markdown'].some((extension) =>
        lowerName.endsWith(extension)
    )
}

function toggleExportMenu() {
    exportMenuOpen.value = !exportMenuOpen.value
}

function getDefaultExportFileName() {
    return sanitizeFilename(deriveDocumentTitle(localText.value, 'text'), 'text')
}

async function exportText(format: Extract<DocumentExportFormat, 'txt' | 'pdf'>) {
    exportMenuOpen.value = false
    flushChanges()

    const content = localText.value
    const fileName = getDefaultExportFileName()

    try {
        const result = await exportDocument(format, {
            kind: 'text',
            content,
            fileName,
            title: deriveDocumentTitle(content, 'text'),
            theme: 'light',
            includeTitle: true,
            orientation: 'portrait',
            textMode: 'plain'
        })

        if ('status' in result) {
            if (result.status === 'canceled') return
            const message =
                result.status === 'print-requested'
                    ? t('canvas.editor.exportPdfReady')
                    : t('canvas.editor.exportSavedTo', { path: result.filePath })
            if (result.missingImages) {
                toast.warning(t('canvas.editor.exportPdfMissingImages', { result: message }))
            } else {
                toast.success(message)
            }
            return
        }

        if (result.canceled) return
        if (result.filePath) {
            toast.success(t('canvas.editor.exportSavedTo', { path: result.filePath }))
            return
        }
        if (result.fileName) {
            toast.success(t('canvas.editor.exportSavedAs', { name: result.fileName }))
            return
        }
        toast.success(t('canvas.toast.exportSuccess', { format: format.toUpperCase() }))
    } catch (error) {
        console.error('[TextNodeEditorModalNext] Text export failed:', error)
        toast.error(t('canvas.toast.exportFailed'))
    }
}

function closeEditor() {
    clearScheduledSave()
    commitHistoryCheckpoint()
    flushChanges()
    isOpen.value = false
}
</script>

<style scoped src="./TextNodeEditorModalNext.css"></style>
