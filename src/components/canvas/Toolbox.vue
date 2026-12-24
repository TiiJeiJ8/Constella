<template>
    <div class="toolbox" :class="`is-${mode}`">
        <TransitionGroup name="tool-item" tag="div" class="tool-group">
            <span
                key="active-indicator"
                class="tool-active-indicator"
                :style="{ transform: `translateY(${activeToolIndex * 54}px)` }"
                aria-hidden="true"
            ></span>
            <div v-for="(tool, index) in tools" :key="index" class="tool-control" :class="{ 'tool-relation-control': mode === 'mindmap' && tool.id === 'create-link' }">
                <button
                    class="tool-btn"
                    :class="{ active: activeTool === tool.id, disabled: tool.disabled, suggested: suggestedTool === tool.id }"
                    :title="tool.label"
                    :disabled="tool.disabled"
                    @click="$emit('tool-change', tool.id)"
                >
                    <svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                            v-for="(path, index) in tool.paths"
                            :key="index"
                            :d="path.d"
                            :fill="path.fill || 'none'"
                            :stroke="path.stroke || 'currentColor'"
                            :stroke-width="path.strokeWidth || 1.8"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                        />
                        <circle
                            v-for="(circle, index) in tool.circles"
                            :key="`circle-${index}`"
                            :cx="circle.cx"
                            :cy="circle.cy"
                            :r="circle.r"
                            :fill="circle.fill || 'currentColor'"
                        />
                    </svg>
                    <small v-if="tool.hotkey" class="hotkey">{{ tool.hotkey }}</small>
                </button>
                <div
                    v-if="mode === 'mindmap' && tool.id === 'create-link'"
                    class="mindmap-relation-options"
                    :class="{ 'is-open': activeTool === 'create-link' }"
                    :aria-label="t('mindmap.relationTypes')"
                >
                    <button
                        type="button"
                        :class="{ active: relationKind === 'parent-child' }"
                        :aria-pressed="relationKind === 'parent-child'"
                        :title="t('mindmap.relationParentChild')"
                        @click.stop="chooseRelationKind('parent-child')"
                    >{{ t('mindmap.relationParentChildShort') }}</button>
                    <button
                        type="button"
                        :class="{ active: relationKind === 'bidirectional' }"
                        :aria-pressed="relationKind === 'bidirectional'"
                        :title="t('mindmap.relationBidirectional')"
                        @click.stop="chooseRelationKind('bidirectional')"
                    >{{ t('mindmap.relationBidirectionalShort') }}</button>
                </div>
            </div>
        </TransitionGroup>

        <div class="tool-divider"></div>

        <div class="tool-group">
            <button class="tool-btn" :class="{ disabled: !canUndo }" :title="t('canvas.toolbar.undo')" :disabled="!canUndo" @click="$emit('undo')">
                <svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9 7 4.5 11.5 9 16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9" />
                    <path d="M19 11.5H5.5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.9" />
                </svg>
            </button>
            <button class="tool-btn" :class="{ disabled: !canRedo }" :title="t('canvas.toolbar.redo')" :disabled="!canRedo" @click="$emit('redo')">
                <svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m15 7 4.5 4.5-4.5 4.5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9" />
                    <path d="M5 11.5h14.5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9" />
                </svg>
            </button>
        </div>
    </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { TOOL_ICONS } from './toolIcons'

const { t } = useI18n()

const { activeTool, canEdit, canUndo, canRedo, shortcuts, mode, relationKind, suggestedTool } = defineProps({
    suggestedTool: String,
    activeTool: { type: String, default: 'select' },
    canEdit: { type: Boolean, default: true },
    canUndo: { type: Boolean, default: false },
    canRedo: { type: Boolean, default: false },
    shortcuts: { type: Object, default: () => ({ select: 'v', pan: 'p', node: 'n', edge: 'e' }) },
    mode: { type: String, default: 'canvas' },
    relationKind: { type: String, default: 'parent-child' }
})

const emit = defineEmits(['tool-change', 'relation-kind-change', 'undo', 'redo'])

const activeToolIndex = computed(() => Math.max(0, tools.value.findIndex(tool => tool.id === activeTool)))

function chooseRelationKind(kind) {
    emit('relation-kind-change', kind)
    emit('tool-change', 'create-link')
}

const tools = computed(() => {
    const map = (shortcuts && Object.keys(shortcuts).length > 0)
        ? shortcuts
        : (() => {
            try {
                return JSON.parse(localStorage.getItem('settings') || '{}').shortcuts || { select: 'v', pan: 'p', node: 'n', edge: 'e' }
            } catch {
                return { select: 'v', pan: 'p', node: 'n', edge: 'e' }
            }
        })()

    const canvasTools = [
        { id: 'select', ...TOOL_ICONS.select, label: t('canvas.toolbar.select'), hotkey: (map.select || '').toUpperCase(), disabled: false },
        { id: 'pan', ...TOOL_ICONS.pan, label: t('canvas.toolbar.pan'), hotkey: (map.pan || '').toUpperCase(), disabled: false },
        { id: 'node', ...TOOL_ICONS.node, label: t('canvas.toolbar.node'), hotkey: (map.node || '').toUpperCase(), disabled: !canEdit },
        { id: 'edge', ...TOOL_ICONS.edge, label: t('canvas.toolbar.edge'), hotkey: (map.edge || '').toUpperCase(), disabled: !canEdit }
    ]

    if (mode === 'canvas') return canvasTools
    const pointerHotkey = [map.select, map.pan].filter(Boolean).map(key => key.toUpperCase()).join('/')
    return [
        { id: 'pointer', ...TOOL_ICONS.select, label: t('mindmap.pointer'), hotkey: pointerHotkey, disabled: false },
        { id: 'create-node', ...TOOL_ICONS.node, label: t('mindmap.createNode'), hotkey: (map.node || '').toUpperCase(), disabled: !canEdit },
        { id: 'create-link', ...TOOL_ICONS.edge, label: t('mindmap.createLink'), hotkey: (map.edge || '').toUpperCase(), disabled: !canEdit }
    ]
})
</script>

<style scoped>
.toolbox {
    position: absolute;
    left: 16px;
    top: 96px;
    z-index: 90;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 12px 8px;
    background: var(--canvas-toolbar-bg);
    backdrop-filter: blur(20px);
    border: 1px solid var(--border-color);
    border-radius: 24px;
    box-shadow: var(--shadow-md);
    transition:
        height 0.38s cubic-bezier(0.4, 0, 0.2, 1),
        box-shadow 0.3s ease;
}
.toolbox.is-canvas {
    height: 363px;
}
.toolbox.is-mindmap {
    height: 309px;
}
.toolbox:hover {
    box-shadow: var(--shadow-lg);
}
.tool-group {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 6px;
}
.tool-active-indicator {
    position: absolute;
    z-index: 0;
    top: 0;
    left: 0;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: var(--color-primary);
    box-shadow: 0 4px 12px rgba(102, 126, 234, 0.4);
    pointer-events: none;
    transition: transform 0.38s cubic-bezier(0.22, 1, 0.36, 1);
}
.tool-item-enter-active,
.tool-item-leave-active {
    transition:
        opacity 0.18s ease,
        transform 0.18s ease;
}
.tool-item-enter-from,
.tool-item-leave-to {
    opacity: 0;
    transform: translateX(-7px) scale(0.92);
}
.tool-item-leave-active {
    position: absolute;
}
.tool-item-move {
    transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1);
}
.tool-control {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
}
.tool-relation-control:hover,
.tool-relation-control:focus-within {
    z-index: 6;
}
.tool-btn {
    position: relative;
    width: 48px;
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}
.tool-btn.suggested {
    box-shadow: inset 0 0 0 2px var(--color-primary);
    color: var(--color-primary);
}
.tool-btn:hover {
    background: var(--bg-tertiary);
    transform: scale(1.1);
}
.tool-btn.active {
    background: transparent;
    color: #fff;
    box-shadow: none;
}
.tool-btn.active .hotkey {
    color: currentColor;
}
.tool-btn.disabled,
.tool-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
    transform: none;
}
.tool-btn.disabled:hover,
.tool-btn:disabled:hover {
    background: transparent;
    transform: none;
}
.tool-icon {
    width: 22px;
    height: 22px;
    display: block;
}
.hotkey {
    position: absolute;
    right: 6px;
    bottom: 6px;
    padding: 2px 6px;
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.08);
    color: var(--text-primary);
    font-size: 10px;
    line-height: 1;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
    user-select: none;
}
.tool-divider {
    width: 32px;
    height: 1px;
    margin: 4px 0;
    background: var(--border-color);
}
.mindmap-relation-options {
    position: absolute;
    z-index: 5;
    top: 0;
    left: calc(100% + 10px);
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 70px;
    padding: 5px;
    border: 1px solid var(--border-color);
    border-radius: 10px;
    background: var(--canvas-toolbar-bg);
    backdrop-filter: blur(20px);
    box-shadow: var(--shadow-md);
    opacity: 0;
    pointer-events: none;
    transform: translateX(-3px);
    transition:
        opacity 0.14s ease,
        transform 0.14s ease;
}
.mindmap-relation-options::before {
    position: absolute;
    top: 0;
    right: 100%;
    width: 13px;
    height: 100%;
    content: '';
}
.tool-relation-control:hover .mindmap-relation-options,
.tool-relation-control:focus-within .mindmap-relation-options,
.mindmap-relation-options.is-open {
    opacity: 1;
    pointer-events: auto;
    transform: translateX(0);
}
.mindmap-relation-options button {
    min-height: 30px;
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 11px;
    cursor: pointer;
    text-align: left;
    white-space: nowrap;
}
.mindmap-relation-options button.active {
    background: color-mix(in srgb, var(--color-primary) 14%, transparent);
    color: var(--color-primary);
}
@media (max-width: 768px) {
    .toolbox {
        left: 12px;
        top: 84px;
        padding: 10px 6px;
        border-radius: 20px;
    }
    .toolbox.is-canvas {
        height: 347px;
    }
    .toolbox.is-mindmap {
        height: 293px;
    }
    .tool-group {
        gap: 10px;
    }
    .tool-btn {
        width: 44px;
        height: 44px;
    }
    .tool-active-indicator {
        width: 44px;
        height: 44px;
    }
    .tool-icon {
        width: 20px;
        height: 20px;
    }
}
@media (prefers-reduced-motion: reduce) {
    .toolbox,
    .tool-active-indicator,
    .tool-item-enter-active,
    .tool-item-leave-active,
    .tool-item-move,
    .tool-btn {
        transition: none;
    }
    .mindmap-relation-options {
        transition: none;
    }
}
</style>
