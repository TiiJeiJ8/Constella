<template>
    <span
        ref="face"
        class="assistant-face"
        :class="{ thinking: busy, 'is-curious': nearby && !busy }"
        :style="gazeStyle"
        :data-expression="busy ? 'thinking' : nearby ? 'smiling' : 'idle'"
        data-face-design="constella-orb"
        aria-hidden="true"
    >
        <svg class="assistant-face-drawing" viewBox="0 0 100 100" fill="none">
            <g class="assistant-face-rig">
                <g class="assistant-face-gaze">
                    <g class="assistant-face-glance">
                        <path
                            class="assistant-face-brow"
                            d="M 27 29 Q 32 26 38 28 M 62 27 Q 67 24 72 27"
                        />
                        <g class="assistant-face-eyes assistant-face-eye-left">
                            <ellipse cx="33" cy="41" rx="3.2" ry="5.1" />
                        </g>
                        <g class="assistant-face-eyes assistant-face-eye-right">
                            <ellipse cx="66" cy="40" rx="3.2" ry="5.1" />
                        </g>
                    </g>
                </g>
                <g class="assistant-face-nose-follow">
                    <path
                        class="assistant-face-nose"
                        d="M 51 39 C 51 45 46 49 48 53 Q 50 56 55 53"
                    />
                </g>
                <g class="assistant-face-mouth-follow">
                    <path class="assistant-face-mouth" d="M 34 66 C 44 66 56 66 66 66" />
                    <path class="assistant-face-dimple" d="M 29 61 L 32 64 M 69 59 L 72 62" />
                </g>
            </g>
        </svg>
    </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { calculateFaceGaze } from './faceGaze.js'

defineProps<{ busy?: boolean }>()
const face = ref<HTMLElement>()
const nearby = ref(false)
const lookX = ref(0)
const lookY = ref(0)
const gazeStyle = computed(() => ({
    '--face-look-x': lookX.value.toFixed(2) + 'px',
    '--face-look-y': lookY.value.toFixed(2) + 'px',
}))
let frame = 0
let motion: MediaQueryList | undefined

function rest() {
    cancelAnimationFrame(frame)
    frame = 0
    lookX.value = 0
    lookY.value = 0
    nearby.value = false
}
function follow(event: PointerEvent) {
    if (motion?.matches || event.pointerType === 'touch') return
    cancelAnimationFrame(frame)
    const { clientX, clientY } = event
    frame = requestAnimationFrame(() => {
        frame = 0
        const bounds = face.value?.getBoundingClientRect()
        if (!bounds?.width) return
        const dx = clientX - bounds.x - bounds.width / 2
        const dy = clientY - bounds.y - bounds.height / 2
        const gaze = calculateFaceGaze(dx, dy)
        lookX.value = gaze.x
        lookY.value = gaze.y
        const target = face.value?.closest('button') || face.value
        nearby.value = Boolean(target?.matches(':hover'))
    })
}
onMounted(() => {
    motion = matchMedia('(prefers-reduced-motion: reduce)')
    motion.addEventListener('change', rest)
    window.addEventListener('pointermove', follow, { passive: true })
    document.addEventListener('pointerleave', rest)
})
onBeforeUnmount(() => {
    rest()
    motion?.removeEventListener('change', rest)
    window.removeEventListener('pointermove', follow)
    document.removeEventListener('pointerleave', rest)
})
</script>

<style scoped>
.assistant-face {
    display: inline-flex;
    position: relative;
    width: 36px;
    height: 36px;
    flex: 0 0 auto;
    color: inherit;
    --face-look-x: 0px;
    --face-look-y: 0px;
}
.assistant-face-drawing {
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
}
.assistant-face-drawing path {
    stroke: currentColor;
    stroke-width: 3.2;
    stroke-linecap: round;
    stroke-linejoin: round;
}
.assistant-face:is(.text-next-ai-face, .md-next-ai-face) .assistant-face-drawing {
    transform: scale(1.35);
}
.assistant-face:is(.text-next-ai-face, .md-next-ai-face) .assistant-face-drawing path {
    stroke-width: 4.4;
}
.assistant-face-rig {
    transform-box: fill-box;
    transform-origin: center;
    animation: constella-face-presence 8.6s ease-in-out infinite;
}
.assistant-face-gaze {
    transform: translate(var(--face-look-x), var(--face-look-y));
    transition: transform 160ms ease-out;
}
.assistant-face-glance {
    animation: constella-face-glance 7.4s ease-in-out infinite;
}
.assistant-face-eyes {
    transform-box: fill-box;
    transform-origin: center;
    fill: currentColor;
    animation: constella-face-blink 5.6s linear infinite;
}
.assistant-face-eye-right {
    animation-delay: 35ms;
}
.assistant-face-brow {
    opacity: 0.65;
    stroke-width: 2.2 !important;
}
.assistant-face-nose-follow {
    transform: translate(calc(var(--face-look-x) * 0.45), calc(var(--face-look-y) * 0.55));
    transition: transform 220ms ease-out;
}
.assistant-face-nose {
    transform-box: fill-box;
    transform-origin: center top;
    animation: constella-face-nose 6.8s ease-in-out infinite;
}
.assistant-face-mouth-follow {
    transform: translate(calc(var(--face-look-x) * 0.3), calc(var(--face-look-y) * 0.35));
    transition: transform 260ms ease-out;
}
.assistant-face-mouth {
    transform-box: fill-box;
    transform-origin: center;
    transition: d 640ms cubic-bezier(0.4, 0, 0.2, 1);
}
.assistant-face-dimple {
    opacity: 0;
    stroke-width: 2.2 !important;
    transition: opacity 640ms ease;
}
.is-curious .assistant-face-mouth {
    d: path('M 31 63 C 41 77 60 77 70 61');
}
.is-curious .assistant-face-dimple {
    opacity: 0.7;
}
.is-curious .assistant-face-brow {
    transform: translateY(-2px);
}
.thinking .assistant-face-rig {
    animation: constella-face-think 2.8s ease-in-out infinite;
}
.thinking .assistant-face-glance {
    animation: constella-face-consider 2.6s ease-in-out infinite;
}
.thinking .assistant-face-nose {
    animation-duration: 2.4s;
}
.thinking .assistant-face-mouth {
    animation: constella-face-murmur 1.8s ease-in-out infinite;
}
@keyframes constella-face-presence {
    0%,
    100% {
        transform: rotate(-2deg) translateY(0);
    }
    48% {
        transform: rotate(2deg) translateY(-1px);
    }
}
@keyframes constella-face-glance {
    0%,
    20%,
    52%,
    100% {
        transform: translate(0, 0);
    }
    28%,
    39% {
        transform: translate(-4px, -1px);
    }
    72%,
    81% {
        transform: translate(4px, 1px);
    }
}
@keyframes constella-face-blink {
    0%,
    40%,
    44%,
    71%,
    75%,
    100% {
        transform: scaleY(1);
    }
    42%,
    73% {
        transform: scaleY(0.07);
    }
}
@keyframes constella-face-nose {
    0%,
    35%,
    56%,
    100% {
        transform: rotate(0deg) translate(0, 0);
    }
    42% {
        transform: rotate(-7deg) translate(-1px, -1px);
    }
    48% {
        transform: rotate(5deg) translate(1px, 0);
    }
}
@keyframes constella-face-think {
    0%,
    100% {
        transform: rotate(-6deg) translateY(0);
    }
    50% {
        transform: rotate(4deg) translateY(-2px);
    }
}
@keyframes constella-face-consider {
    0%,
    100% {
        transform: translate(-4px, -3px);
    }
    50% {
        transform: translate(3px, -2px);
    }
}
@keyframes constella-face-murmur {
    0%,
    100% {
        d: path('M 39 67 C 46 71 55 72 62 66');
        transform: translateX(-1px);
    }
    50% {
        d: path('M 42 69 C 48 65 57 65 63 68');
        transform: translateX(1px);
    }
}
@media (prefers-reduced-motion: reduce) {
    .assistant-face-drawing g,
    .assistant-face-drawing path {
        animation: none;
        transition: none;
        transform: none;
    }
}
</style>
