<template>
    <Teleport to="body">
        <section
            v-if="server && anchor"
            :id="id"
            ref="popoverRef"
            class="server-discovery-popover"
            :style="positionStyle"
            :data-placement="placement"
            :data-server-id="server.id"
            role="tooltip"
            @pointerenter="emit('enter')"
            @pointerleave="emit('leave', $event)"
        >
            <div class="server-discovery-popover__surface" :class="{ 'is-positioned': positioned }">
                <header class="server-discovery-popover__heading">
                    <h3>{{ server.name }}</h3>
                    <span v-if="server.version" class="server-discovery-popover__version">{{ server.version }}</span>
                </header>
                <dl class="server-discovery-popover__details">
                    <div><dt>{{ labels.address }}</dt><dd>{{ server.url }}</dd></div>
                    <div><dt>{{ labels.host }}</dt><dd>{{ server.host }}:{{ server.port }}</dd></div>
                    <div><dt>{{ labels.instanceId }}</dt><dd>{{ server.instanceId }}</dd></div>
                </dl>
            </div>
        </section>
    </Teleport>
</template>

<script setup lang="ts">
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import type { DiscoveredServer } from '../../utils/discoveredServer'

const props = defineProps<{
    id: string
    server: DiscoveredServer | null
    anchor: HTMLElement | null
    labels: { address: string; host: string; instanceId: string }
}>()
const emit = defineEmits<{ (event: 'enter'): void; (event: 'leave', value: PointerEvent): void }>()
const popoverRef = ref<HTMLElement | null>(null)
const left = ref(0)
const top = ref(0)
const placement = ref('bottom-start')
const positioned = ref(false)
let stopUpdating: (() => void) | undefined
let revision = 0
const positionStyle = computed(() => ({
    left: `${left.value}px`,
    top: `${top.value}px`,
    visibility: positioned.value ? 'visible' as const : 'hidden' as const
}))

watch(() => [props.server?.id, props.anchor], async () => {
    const current = ++revision
    stopUpdating?.()
    stopUpdating = undefined
    positioned.value = false
    if (!props.server || !props.anchor) return
    await nextTick()
    const element = popoverRef.value
    const anchor = props.anchor
    if (!element || !anchor || current !== revision) return
    // Measure static content. Animate an inner surface so its transform cannot
    // alter Floating UI measurements or the pointer bridge to the capsule.
    const update = async () => {
        const result = await computePosition(anchor, element, {
            strategy: 'fixed', placement: 'bottom-start',
            middleware: [offset(8), flip({ padding: { top: 44, right: 12, bottom: 12, left: 12 } }), shift({ padding: { top: 44, right: 12, bottom: 12, left: 12 }, crossAxis: true })]
        })
        if (current !== revision || !anchor.isConnected) return
        left.value = result.x
        top.value = result.y
        placement.value = result.placement
        positioned.value = true
    }
    stopUpdating = autoUpdate(anchor, element, () => { void update() })
}, { flush: 'post', immediate: true })

onUnmounted(() => { revision += 1; stopUpdating?.() })
</script>

<style scoped>
.server-discovery-popover {
    position: fixed;
    z-index: 1200;
    width: min(340px, calc(100vw - 24px));
    -webkit-app-region: no-drag;
}

.server-discovery-popover__surface {
    --discovery-enter-y: -4px;
    max-height: calc(100dvh - 56px);
    overflow-y: auto;
    padding: 16px;
    border: 1px solid var(--border-light);
    border-radius: 14px;
    background: var(--dialog-bg, var(--bg-primary));
    color: var(--text-primary);
    box-shadow:
        0 12px 32px rgba(15, 23, 42, 0.14),
        0 3px 8px rgba(15, 23, 42, 0.05);
    user-select: text;
}

.server-discovery-popover__surface.is-positioned {
    animation: discovery-reveal 160ms cubic-bezier(0.2, 0.7, 0.2, 1) both;
}

.server-discovery-popover[data-placement^='top'] .server-discovery-popover__surface {
    --discovery-enter-y: 4px;
}

.server-discovery-popover__heading {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border-light);
}

.server-discovery-popover__heading h3 {
    min-width: 0;
    margin: 0;
    font-size: 14px;
    line-height: 21px;
    font-weight: 600;
    overflow-wrap: anywhere;
}

.server-discovery-popover__version {
    flex-shrink: 0;
    max-width: 45%;
    padding: 2px 6px;
    border-radius: 5px;
    color: var(--accent-primary);
    background: rgba(var(--accent-primary-rgb), 0.12);
    font-size: 10px;
    line-height: 16px;
    overflow-wrap: anywhere;
}

.server-discovery-popover__details {
    display: grid;
    gap: 10px;
    margin: 12px 0 0;
}

.server-discovery-popover__details dt {
    margin-bottom: 3px;
    color: var(--text-tertiary);
    font-size: 11px;
    line-height: 15px;
}

.server-discovery-popover__details dd {
    margin: 0;
    font-size: 12px;
    line-height: 18px;
    overflow-wrap: anywhere;
}

.server-discovery-popover__details > div:first-child dd {
    color: var(--accent-primary);
}

:global(html[data-theme='dark'] .server-discovery-popover__surface) {
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.4);
}

@keyframes discovery-reveal {
    from {
        opacity: 0;
        transform: translateY(var(--discovery-enter-y));
    }
    to {
        opacity: 1;
        transform: none;
    }
}

@media (prefers-reduced-motion: reduce) {
    .server-discovery-popover__surface.is-positioned {
        animation: none;
    }
}
</style>
