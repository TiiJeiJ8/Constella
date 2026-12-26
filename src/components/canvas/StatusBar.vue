<template>
    <div class="status-bar-wrapper">
        <div class="status-bar visible" :class="{ 'is-position-expanded': positionExpanded }">
            <button
                type="button"
                class="zoom-control"
                :aria-label="t('mindmap.zoomOut')"
                @click="$emit('zoom-out')"
            >
                −
            </button>
            <span class="zoom-value">{{ zoom }}%</span>
            <button
                type="button"
                class="zoom-control"
                :aria-label="t('mindmap.zoomIn')"
                @click="$emit('zoom-in')"
            >
                +
            </button>
            <button
                type="button"
                class="zoom-fit"
                :title="t('mindmap.fit')"
                :aria-label="t('mindmap.fit')"
                @click="$emit('fit-view')"
            >
                <Fullscreen2Icon aria-hidden="true" />
            </button>
            <button
                type="button"
                class="position-toggle zoom-control"
                :class="{ 'is-expanded': positionExpanded }"
                :aria-label="positionLabel"
                :aria-expanded="positionExpanded"
                @click="positionExpanded = !positionExpanded"
            >
                <LocationIcon aria-hidden="true" />
                <span class="position-tooltip" role="tooltip">{{ positionLabel }}</span>
            </button>
            <span v-if="positionExpanded" class="position-expanded-details" aria-live="polite">{{
                positionLabel
            }}</span>
            <span v-if="selectedCount" class="selected-count"
                >{{ selectedCount }} {{ t('canvas.statusBar.selected') }}</span
            >
        </div>
        <button
            v-if="showChat"
            type="button"
            class="canvas-room-chat"
            :aria-label="chatLabel"
            :aria-expanded="chatOpen"
            :data-surface-open="chatOpen ? '' : undefined"
            aria-controls="canvas-room-chat-panel"
            @click="$emit('toggleChat')"
        >
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                    d="M5 4.75h14A2.25 2.25 0 0 1 21.25 7v9A2.25 2.25 0 0 1 19 18.25H9l-5 3v-3.5A2.25 2.25 0 0 1 2.75 16V7A2.25 2.25 0 0 1 5 4.75Z"
                />
                <path d="M7 9h10M7 13h7" />
            </svg>
            <span class="chat-label">{{ t('canvas.chat.title') }}</span>
            <span
                class="chat-unread-slot"
                :class="{ 'has-unread': unreadLabel, 'is-capped': unreadCount > 99 }"
                aria-hidden="true"
            >
                <Transition name="chat-badge" type="animation">
                    <span
                        v-if="unreadLabel"
                        class="chat-unread"
                        :class="{ 'is-capped': unreadCount > 99 }"
                    >
                        <span :key="unreadLabel">{{ unreadLabel }}</span>
                    </span>
                </Transition>
            </span>
        </button>
    </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Fullscreen2Icon, LocationIcon } from '@/components/icons';
const { t } = useI18n();
const positionExpanded = ref(false);
const props = defineProps({
    zoom: { type: Number, default: 100 },
    position: { type: Object, default: () => ({ x: 0, y: 0 }) },
    selectedCount: { type: Number, default: 0 },
    unreadCount: { type: Number, default: 0 },
    chatOpen: { type: Boolean, default: false },
    showChat: { type: Boolean, default: true },
});
defineEmits(['toggleChat', 'zoom-in', 'zoom-out', 'fit-view']);
const unreadLabel = computed(() => {
    if (props.unreadCount <= 0) return '';
    return props.unreadCount > 99 ? '99+' : String(props.unreadCount);
});
const chatLabel = computed(() => [t('canvas.chat.title'), unreadLabel.value].join(' ').trim());
const positionLabel = computed(
    () => `${t('canvas.statusBar.position')}: (${props.position.x}, ${props.position.y})`,
);
</script>

<style scoped>
.status-bar-wrapper {
    position: fixed;
    inset: 0;
    z-index: 70;
    pointer-events: none;
}
.status-bar,
.canvas-room-chat {
    position: absolute;
    bottom: 22px;
    display: flex;
    align-items: center;
    gap: 5px;
    box-sizing: border-box;
    height: 42px;
    border: 1px solid var(--border-color);
    border-radius: 14px;
    background: var(--canvas-statusbar-bg);
    color: var(--text-secondary);
    backdrop-filter: blur(20px);
    box-shadow: var(--shadow-md);
    pointer-events: auto;
    font: inherit;
    font-size: 12px;
}
.status-bar {
    left: 22px;
    padding: 4px 8px;
}
.status-bar button {
    display: grid;
    place-items: center;
    width: 26px;
    height: 28px;
    box-sizing: border-box;
    padding: 0;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: inherit;
    cursor: pointer;
    list-style: none;
}
.status-bar button:hover {
    background: var(--bg-secondary);
    color: var(--text-primary);
}
.zoom-value {
    min-width: 36px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
}
.zoom-fit svg {
    width: 18px;
    height: 18px;
}
.position-toggle {
    position: relative;
    flex: none;
}
.position-toggle > svg {
    width: 14px;
    height: 14px;
}
.position-toggle.is-expanded {
    color: var(--color-primary);
    background: var(--bg-secondary);
}
.position-tooltip {
    position: absolute;
    bottom: 38px;
    left: 50%;
    z-index: 2;
    width: max-content;
    max-width: min(260px, calc(100vw - 32px));
    padding: 10px 12px;
    border: 1px solid var(--border-color);
    border-radius: 10px;
    background: var(--bg-primary);
    box-shadow: var(--shadow-md);
    color: var(--text-primary);
    line-height: 1.5;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transform: translate(-50%, 4px);
    transition:
        opacity 140ms ease,
        transform 140ms ease;
}
.position-toggle:not(.is-expanded):hover .position-tooltip,
.position-toggle:not(.is-expanded):focus-visible .position-tooltip {
    opacity: 1;
    transform: translate(-50%, 0);
}
.position-expanded-details {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 5px 0 10px;
    border-left: 1px solid var(--border-color);
    color: var(--text-primary);
    white-space: nowrap;
    animation: status-position-enter 150ms ease both;
}
.status-bar.is-position-expanded {
    height: auto;
    min-height: 42px;
    flex-wrap: wrap;
}
@keyframes status-position-enter {
    from {
        opacity: 0;
        transform: translateX(-4px);
    }
    to {
        opacity: 1;
        transform: translateX(0);
    }
}
.selected-count {
    margin: 0 5px;
    white-space: nowrap;
}
.canvas-room-chat {
    left: 50%;
    transform: translateX(-50%);
    padding: 0 13px;
    gap: 0;
    cursor: pointer;
    transition:
        border-color 150ms ease,
        color 150ms ease;
}
.canvas-room-chat > svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
}
.canvas-room-chat:hover {
    border-color: var(--color-primary);
    color: var(--text-primary);
}
.chat-label {
    margin-inline-start: 7px;
}
.chat-unread-slot {
    position: relative;
    width: 0;
    height: 17px;
    transition: width 200ms ease-in-out 100ms;
}
.chat-unread-slot.has-unread {
    width: 24px;
    transition-delay: 0ms;
}
.chat-unread-slot.is-capped {
    width: 32px;
}
.chat-unread {
    position: absolute;
    right: 0;
    top: 0;
    display: grid;
    place-items: center;
    width: 17px;
    height: 17px;
    border-radius: 9px;
    background: var(--color-primary);
    color: #fff;
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    transition: width 200ms ease-in-out;
}
.chat-unread.is-capped {
    width: 25px;
}
.chat-badge-enter-active {
    animation: chat-badge-in 300ms ease-out both;
}
.chat-badge-leave-active {
    animation: chat-badge-out 100ms ease-in both;
}
.chat-unread > span {
    animation: chat-count-in 140ms ease-out;
}
@keyframes chat-badge-in {
    0%,
    50% {
        opacity: 0;
        transform: scale(0.7);
    }
    83% {
        opacity: 1;
        transform: scale(1.05);
    }
    100% {
        opacity: 1;
        transform: scale(1);
    }
}
@keyframes chat-badge-out {
    to {
        opacity: 0;
        transform: scale(0.7);
    }
}
@keyframes chat-count-in {
    from {
        opacity: 0;
        transform: translateY(3px);
    }
}
.status-bar :focus-visible,
.canvas-room-chat:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 3px;
}
@media (max-width: 900px) {
    .status-bar {
        left: 12px;
    }
    .selected-count {
        display: none;
    }
    .canvas-room-chat {
        padding: 0 10px;
    }
}
@media (max-width: 600px) {
    .status-bar {
        padding: 4px;
        gap: 3px;
    }
    .status-bar button {
        width: 20px;
    }
    .zoom-value {
        min-width: 30px;
    }
    .status-bar.is-position-expanded {
        max-width: min(180px, calc(100vw - 204px));
    }
    .position-expanded-details {
        flex: 1 1 100%;
        min-width: 0;
        padding: 5px 4px 1px;
        border-top: 1px solid var(--border-color);
        border-left: 0;
        margin-top: 3px;
        font-size: 11px;
    }
    .chat-label {
        display: none;
    }
    .canvas-room-chat {
        left: auto;
        right: 88px;
        transform: none;
        width: 42px;
        justify-content: center;
    }
    .chat-unread-slot {
        position: absolute;
        right: -5px;
        top: -5px;
    }
    .chat-badge-enter-active {
        animation-delay: -150ms;
    }
}
@media (max-width: 370px) {
    .status-bar {
        left: 8px;
        padding-inline: 3px;
        gap: 2px;
    }
    .status-bar button {
        width: 18px;
    }
    .zoom-value {
        min-width: 28px;
    }
    .status-bar.is-position-expanded {
        max-width: calc(100vw - 186px);
    }
}
@media (prefers-reduced-motion: reduce) {
    .position-tooltip,
    .chat-unread-slot,
    .chat-unread {
        transition: none;
    }
    .position-expanded-details,
    .chat-badge-enter-active,
    .chat-badge-leave-active,
    .chat-unread > span {
        animation: none;
    }
    .chat-badge-leave-active {
        opacity: 0;
    }
}
</style>
