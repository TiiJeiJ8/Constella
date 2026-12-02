<template>
    <Teleport to="body">
        <div
            v-if="open"
            ref="menuRef"
            class="ct-context-menu"
            :style="menuStyle"
            role="menu"
            @pointerdown.stop
            @contextmenu.prevent.stop
        >
            <template v-for="item in items" :key="item.id">
                <div v-if="item.separatorBefore" class="ct-context-menu-separator" role="separator" />
                <button
                    type="button"
                    role="menuitem"
                    class="ct-context-menu-item"
                    :class="{ danger: item.danger }"
                    :disabled="item.disabled"
                    @click="selectItem(item)"
                >
                    <span>{{ item.label }}</span>
                    <span v-if="item.shortcut" class="ct-context-menu-shortcut">{{ item.shortcut }}</span>
                </button>
            </template>
        </div>
    </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'

export interface ContextMenuItem {
    id: string
    label: string
    disabled?: boolean
    danger?: boolean
    shortcut?: string
    separatorBefore?: boolean
}

const props = defineProps<{
    open: boolean
    x: number
    y: number
    items: ContextMenuItem[]
}>()

const emit = defineEmits<{
    (event: 'select', itemId: string): void
    (event: 'dismiss'): void
}>()

const menuRef = ref<HTMLElement | null>(null)
const position = ref({ x: props.x, y: props.y })
const focusedIndex = ref(-1)

const enabledItems = computed(() => props.items.filter(item => !item.disabled))

const menuStyle = computed(() => ({
    left: `${position.value.x}px`,
    top: `${position.value.y}px`
}))

async function placeMenu() {
    await nextTick()
    const menu = menuRef.value
    if (!menu) return

    const margin = 8
    position.value = {
        x: Math.max(margin, Math.min(props.x, window.innerWidth - menu.offsetWidth - margin)),
        y: Math.max(margin, Math.min(props.y, window.innerHeight - menu.offsetHeight - margin))
    }
    focusedIndex.value = enabledItems.value.length ? 0 : -1
    focusItem()
}

function focusItem() {
    const menu = menuRef.value
    if (!menu || focusedIndex.value < 0) return
    const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    buttons[focusedIndex.value]?.focus()
}

function dismiss() {
    if (props.open) emit('dismiss')
}

function handlePointerDown(event: PointerEvent) {
    if (event.target instanceof Node && menuRef.value?.contains(event.target)) return
    dismiss()
}

function handleKeyDown(event: KeyboardEvent) {
    // Menus remain mounted with their owning canvas. A closed menu must not
    // consume typing/navigation keys or activate actions from its last opening.
    if (!props.open || event.defaultPrevented) return
    if (event.key === 'Escape') {
        event.preventDefault()
        dismiss()
        return
    }

    if (!enabledItems.value.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        event.preventDefault()
        const direction = event.key === 'ArrowUp' ? -1 : 1
        if (event.key === 'Home') focusedIndex.value = 0
        else if (event.key === 'End') focusedIndex.value = enabledItems.value.length - 1
        else focusedIndex.value = (focusedIndex.value + direction + enabledItems.value.length) % enabledItems.value.length
        focusItem()
        return
    }

    if (event.key === 'Enter' || event.key === ' ') {
        const item = enabledItems.value[focusedIndex.value]
        if (!item) return
        event.preventDefault()
        selectItem(item)
    }
}

function handleWindowChange() {
    dismiss()
}

function selectItem(item: ContextMenuItem) {
    if (!props.open || item.disabled) return
    emit('select', item.id)
    dismiss()
}

watch(() => [props.open, props.x, props.y] as const, ([open]) => {
    if (!open) return
    void placeMenu()
}, { immediate: true })

onMounted(() => {
    window.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleWindowChange)
    window.addEventListener('scroll', handleWindowChange, true)
})

onUnmounted(() => {
    window.removeEventListener('pointerdown', handlePointerDown, true)
    window.removeEventListener('keydown', handleKeyDown)
    window.removeEventListener('resize', handleWindowChange)
    window.removeEventListener('scroll', handleWindowChange, true)
})
</script>

<style>
.ct-context-menu {
    position: fixed;
    z-index: 10000;
    min-width: 184px;
    max-width: min(280px, calc(100vw - 16px));
    padding: 5px;
    color: var(--text-primary, #1f2937);
    background: var(--bg-secondary, #fff);
    border: 1px solid var(--border-light, rgba(0, 0, 0, 0.12));
    border-radius: 10px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.2);
    outline: none;
    user-select: none;
}

html[data-theme='dark'] .ct-context-menu {
    color: var(--text-primary, #f3f4f6);
    background: #24262b;
    border-color: rgba(255, 255, 255, 0.12);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.46);
}

.ct-context-menu-item {
    display: flex;
    width: 100%;
    min-height: 34px;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    padding: 7px 10px;
    border: 0;
    border-radius: 6px;
    color: inherit;
    background: transparent;
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
}

.ct-context-menu-item:hover:not(:disabled),
.ct-context-menu-item:focus-visible:not(:disabled) {
    background: rgba(102, 126, 234, 0.14);
    outline: none;
}

.ct-context-menu-item:disabled {
    opacity: 0.45;
    cursor: default;
}

.ct-context-menu-item.danger {
    color: #dc2626;
}

html[data-theme='dark'] .ct-context-menu-item.danger {
    color: #f87171;
}

.ct-context-menu-shortcut {
    color: var(--text-tertiary, #8b8b8b);
    font-size: 11px;
}

.ct-context-menu-separator {
    height: 1px;
    margin: 5px 4px;
    background: var(--border-light, rgba(0, 0, 0, 0.12));
}

html[data-theme='dark'] .ct-context-menu-separator {
    background: rgba(255, 255, 255, 0.12);
}
</style>
