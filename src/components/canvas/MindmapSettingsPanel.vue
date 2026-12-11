<script setup lang="ts">
import type { MindmapViewSettings } from '@/features/mindmap/types'
import { useI18n } from 'vue-i18n'
import { TOOL_ICONS } from './toolIcons'

defineProps<{ settings: MindmapViewSettings }>()
const { t } = useI18n()
const emit = defineEmits<{
  (event: 'setting-change', payload: { key: keyof MindmapViewSettings; value: string | number | boolean }): void
  (event: 'reset-settings'): void
}>()

function handleInput(key: keyof MindmapViewSettings, event: Event, kind: 'text' | 'number' | 'boolean'): void {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  const value = kind === 'text' ? target.value : kind === 'number' ? Number(target.value) : target.checked
  emit('setting-change', { key, value })
}
</script>

<template>
  <div class="mindmap-panel-settings">
    <label class="node-kind-search is-mindmap-search">
      <span class="node-kind-search-glyph" aria-hidden="true"></span>
      <input
        type="search"
        class="node-kind-search-input"
        :value="settings.filterText"
        :aria-label="t('mindmap.filterPlaceholder')"
        :placeholder="t('mindmap.filterPlaceholder')"
        @input="handleInput('filterText', $event, 'text')"
      />
    </label>

    <section class="mindmap-panel-group" :aria-label="t('mindmap.viewOptions')">
      <h4 class="mindmap-panel-group-title">{{ t('mindmap.viewOptions') }}</h4>
      <label class="mindmap-panel-toggle">
        <span>{{ t('mindmap.labels') }}</span>
        <input type="checkbox" role="switch" :checked="settings.showLabels" @change="handleInput('showLabels', $event, 'boolean')" />
      </label>
      <label class="mindmap-panel-toggle">
        <span>{{ t('mindmap.links') }}</span>
        <input type="checkbox" role="switch" :checked="settings.showLinks" @change="handleInput('showLinks', $event, 'boolean')" />
      </label>
    </section>

    <section class="mindmap-panel-group" :aria-label="t('mindmap.layoutOptions')">
      <h4 class="mindmap-panel-group-title">{{ t('mindmap.layoutOptions') }}</h4>
      <label class="mindmap-panel-toggle">
        <span>{{ t('mindmap.physics') }}</span>
        <input type="checkbox" role="switch" :checked="settings.physics" @change="handleInput('physics', $event, 'boolean')" />
      </label>
      <label class="mindmap-panel-slider">
        <span>{{ t('mindmap.repulsion') }}</span><output>{{ settings.repulsion }}%</output>
        <input type="range" min="20" max="120" :value="settings.repulsion" @input="handleInput('repulsion', $event, 'number')" />
      </label>
      <label class="mindmap-panel-slider">
        <span>{{ t('mindmap.strength') }}</span><output>{{ settings.strength }}%</output>
        <input type="range" min="10" max="100" :value="settings.strength" @input="handleInput('strength', $event, 'number')" />
      </label>
      <label class="mindmap-panel-slider">
        <span>{{ t('mindmap.length') }}</span><output>{{ settings.length }}%</output>
        <input type="range" min="70" max="150" :value="settings.length" @input="handleInput('length', $event, 'number')" />
      </label>
      <label class="mindmap-panel-slider">
        <span>{{ t('mindmap.gravity') }}</span><output>{{ settings.gravity }}%</output>
        <input type="range" min="0" max="100" :value="settings.gravity" @input="handleInput('gravity', $event, 'number')" />
      </label>
    </section>

    <section class="mindmap-panel-group" :aria-label="t('mindmap.visualOptions')">
      <h4 class="mindmap-panel-group-title">{{ t('mindmap.visualOptions') }}</h4>
      <label class="mindmap-panel-slider">
        <span>{{ t('mindmap.nodeSize') }}</span><output>{{ Math.round(settings.nodeScale * 100) }}%</output>
        <input type="range" min="0.6" max="1.8" step="0.05" :value="settings.nodeScale" @input="handleInput('nodeScale', $event, 'number')" />
      </label>
      <label class="mindmap-panel-slider">
        <span>{{ t('mindmap.linkWidth') }}</span><output>{{ Math.round(settings.linkWidth * 100) }}%</output>
        <input type="range" min="0.5" max="3" step="0.05" :value="settings.linkWidth" @input="handleInput('linkWidth', $event, 'number')" />
      </label>
      <label class="mindmap-panel-slider">
        <span>{{ t('mindmap.fontSize') }}</span><output>{{ Math.round(settings.fontScale * 100) }}%</output>
        <input type="range" min="0.8" max="1.35" step="0.05" :value="settings.fontScale" @input="handleInput('fontScale', $event, 'number')" />
      </label>
    </section>

    <div class="mindmap-panel-actions">
      <button
        type="button"
        class="mindmap-panel-reset"
        :title="t('mindmap.resetSettingsHint')"
        :aria-label="t('mindmap.resetSettingsHint')"
        @click="emit('reset-settings')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            v-for="(path, index) in TOOL_ICONS.reset.paths"
            :key="index"
            :d="path.d"
            :fill="path.fill || 'none'"
            :stroke="path.stroke || 'currentColor'"
            :stroke-width="path.strokeWidth || 1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span>{{ t('mindmap.resetSettings') }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.mindmap-panel-settings {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
}
.mindmap-panel-actions {
    display: flex;
    justify-content: flex-end;
}
.mindmap-panel-reset {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 30px;
    padding: 5px 10px;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    background: var(--bg-secondary);
    color: var(--text-secondary);
    font: inherit;
    font-size: 12px;
    line-height: 1.4;
    cursor: pointer;
    transition:
        color 0.18s ease,
        background-color 0.18s ease,
        border-color 0.18s ease;
}
.mindmap-panel-reset svg {
    flex: 0 0 auto;
    width: 16px;
    height: 16px;
}
.mindmap-panel-reset:hover {
    border-color: var(--color-primary);
    background: var(--bg-tertiary);
    color: var(--color-primary);
}
.mindmap-panel-reset:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
}
.mindmap-panel-group {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    padding: 12px;
    border: 1px solid var(--border-color);
    border-radius: 10px;
    background: var(--bg-secondary);
}
.mindmap-panel-group-title {
    margin: 0 0 1px;
    color: var(--text-primary);
    font-size: 12px;
    font-weight: 650;
    line-height: 1.4;
}
.mindmap-panel-toggle input {
    appearance: none;
    position: relative;
    flex: 0 0 auto;
    width: 34px;
    height: 20px;
    margin: 0;
    border: 1px solid var(--border-color);
    border-radius: 999px;
    background: var(--bg-tertiary);
    cursor: pointer;
    transition:
        background-color 0.18s ease,
        border-color 0.18s ease,
        box-shadow 0.18s ease;
}
.mindmap-panel-toggle input::after {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--bg-primary);
    box-shadow: 0 1px 2px rgb(0 0 0 / 18%);
    content: '';
    transition: transform 0.18s ease;
}
.mindmap-panel-toggle input:checked {
    border-color: var(--color-primary);
    background: var(--color-primary);
}
.mindmap-panel-toggle input:checked::after {
    transform: translateX(14px);
}
.mindmap-panel-toggle input:focus-visible,
.mindmap-panel-slider input:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
}
.mindmap-panel-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 28px;
    color: var(--text-secondary);
    font-size: 12px;
    cursor: pointer;
}
.mindmap-panel-slider {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 5px 10px;
    color: var(--text-secondary);
    font-size: 12px;
}
.mindmap-panel-slider output {
    min-width: 38px;
    padding: 2px 6px;
    border-radius: 5px;
    background: var(--bg-tertiary);
    color: var(--text-secondary);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    text-align: center;
}
.mindmap-panel-slider input {
    grid-column: 1 / -1;
    width: 100%;
    height: 16px;
    margin: 0;
    accent-color: var(--color-primary);
    cursor: pointer;
}
@media (prefers-reduced-motion: reduce) {
    .mindmap-panel-settings :deep(.node-kind-search) {
        transition: none;
    }
    .mindmap-panel-toggle input,
    .mindmap-panel-toggle input::after,
    .mindmap-panel-reset {
        transition: none;
    }
}
</style>
