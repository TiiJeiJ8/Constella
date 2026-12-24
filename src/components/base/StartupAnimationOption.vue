<template>
    <label class="startup-option" :class="{ selected: model === variant }">
        <canvas ref="canvas" width="0" height="0" aria-hidden="true"></canvas>
        <span>
            <input
                v-model="model"
                type="radio"
                name="startup-animation"
                :value="variant"
                @click="preview(true)"
            />
            <slot />
        </span>
    </label>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

type AnimationVariant = 'stars' | 'cards'
const props = defineProps<{ variant: AnimationVariant }>()
const model = defineModel<AnimationVariant>({ required: true })
const canvas = ref<HTMLCanvasElement>()
let stopPreview: (() => void) | undefined
let resetTimer: number | undefined

function preview(play: boolean) {
    clearTimeout(resetTimer)
    stopPreview?.()
    if (!canvas.value) return
    stopPreview = window.__CONSTELLA_STARTUP__?.previewAnimation(canvas.value, props.variant, play)
    if (play) resetTimer = window.setTimeout(() => preview(false), 2400)
}

onMounted(() => preview(false))
onBeforeUnmount(() => {
    clearTimeout(resetTimer)
    stopPreview?.()
})
</script>

<style scoped>
.startup-option {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
    cursor: pointer;
    border: 1px solid var(--border-color);
    border-radius: 9px;
    color: var(--text-primary);
    font-size: var(--settings-text-sm);
    font-weight: 500;
}

.startup-option:hover,
.startup-option.selected {
    border-color: var(--accent-primary);
}

.startup-option.selected {
    background: var(--accent-focus-ring);
    box-shadow: 0 0 0 1px var(--accent-primary);
}

.startup-option:has(:focus-visible) {
    outline: 2px solid var(--accent-primary);
    outline-offset: 3px;
}

canvas {
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 640 / 340;
    background: #fcfdff;
}

html[data-theme='dark'] .startup-option canvas {
    background: #10111b;
}

span {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex: 1;
    padding: 6px;
    text-align: center;
    line-height: 1.35;
}

input {
    flex: none;
    cursor: pointer;
    accent-color: var(--accent-primary);
    margin: 0;
}
</style>
