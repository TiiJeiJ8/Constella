import { computed, onMounted, onUnmounted, shallowRef, watch, type Ref } from 'vue'
import type { DiscoveredServer } from '../utils/discoveredServer'

const SHOW_DELAY_MS = 400
const HIDE_DELAY_MS = 150

/** Hover details never change the selected address or start a connection. */
export function useServerDiscoveryPreview(servers: Ref<DiscoveredServer[]>, blocked: Ref<boolean>) {
    const popupId = 'server-discovery-details'
    const target = shallowRef<{ id: string; anchor: HTMLElement } | null>(null)
    const previewServer = computed(() => servers.value.find(server => server.id === target.value?.id) || null)
    const previewAnchor = computed(() => target.value?.anchor || null)
    let showTimer: number | undefined
    let hideTimer: number | undefined
    let pointerTarget: HTMLElement | null = null
    let pointerInPopup = false
    let suppressedTarget: HTMLElement | null = null
    let keyboardInput = false
    let pointerType = 'mouse'
    let disposed = false

    function clearTimers() {
        window.clearTimeout(showTimer)
        window.clearTimeout(hideTimer)
        showTimer = hideTimer = undefined
    }

    function close() {
        clearTimers()
        target.value = null
        pointerInPopup = false
    }

    function isPopupNode(node: EventTarget | null) {
        return node instanceof Node && Boolean(document.getElementById(popupId)?.contains(node))
    }

    function show(server: DiscoveredServer, anchor: HTMLElement) {
        if (disposed || blocked.value || suppressedTarget === anchor || !anchor.isConnected) return
        if (!servers.value.some(item => item.id === server.id)) return
        clearTimers()
        target.value = { id: server.id, anchor }
    }

    function scheduleHide() {
        window.clearTimeout(showTimer)
        window.clearTimeout(hideTimer)
        showTimer = undefined
        hideTimer = window.setTimeout(close, HIDE_DELAY_MS)
    }

    function onPointerEnter(server: DiscoveredServer, event: PointerEvent) {
        if (event.pointerType === 'touch') return
        const anchor = event.currentTarget as HTMLElement
        pointerTarget = anchor
        if (blocked.value || anchor === suppressedTarget) return
        if (target.value?.anchor === anchor) {
            window.clearTimeout(hideTimer)
            hideTimer = undefined
            return
        }
        close()
        showTimer = window.setTimeout(() => show(server, anchor), SHOW_DELAY_MS)
    }

    function onPointerLeave(event: PointerEvent) {
        const anchor = event.currentTarget as HTMLElement
        if (pointerTarget === anchor) pointerTarget = null
        if (suppressedTarget === anchor) suppressedTarget = null
        if (!isPopupNode(event.relatedTarget)) scheduleHide()
    }

    function onFocus(server: DiscoveredServer, event: FocusEvent) {
        const anchor = event.currentTarget as HTMLElement
        if (keyboardInput && anchor.matches(':focus-visible')) show(server, anchor)
    }

    function onBlur(event: FocusEvent) {
        if (suppressedTarget === event.currentTarget) suppressedTarget = null
        // Clicking selectable details can blur the pill without focusing a new
        // element. Keep the panel open while the pointer remains inside it.
        // A blur also must not cancel another pill's pending hover timer.
        if (pointerTarget && pointerTarget !== event.currentTarget) return
        if (!pointerInPopup && !isPopupNode(event.relatedTarget)) scheduleHide()
    }

    function onClick(server: DiscoveredServer, event: MouseEvent) {
        if ((event instanceof PointerEvent && event.pointerType === 'touch') || pointerType === 'touch') {
            show(server, event.currentTarget as HTMLElement)
        }
    }

    function onPopupEnter() {
        pointerInPopup = true
        window.clearTimeout(hideTimer)
        hideTimer = undefined
    }

    function onPopupLeave(event: PointerEvent) {
        pointerInPopup = false
        if (!(event.relatedTarget instanceof Node) || !target.value?.anchor.contains(event.relatedTarget)) scheduleHide()
    }

    function onPointerDown(event: PointerEvent) {
        keyboardInput = false
        pointerType = event.pointerType || 'mouse'
        const node = event.target
        if (node instanceof Element && (node.closest('.discovery-pill') || isPopupNode(node))) return
        close()
    }

    function onKeyDown(event: KeyboardEvent) {
        if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) keyboardInput = true
        if (event.key === 'Escape') {
            suppressedTarget = pointerTarget || target.value?.anchor || null
            close()
        }
    }

    function onScroll(event: Event) {
        if (!isPopupNode(event.target)) close()
    }

    function onVisibilityChange() {
        if (document.hidden) close()
    }

    watch(blocked, value => { if (value) close() }, { flush: 'sync' })
    watch(servers, close, { flush: 'sync' })

    onMounted(() => {
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        document.addEventListener('scroll', onScroll, true)
        document.addEventListener('visibilitychange', onVisibilityChange)
        window.addEventListener('resize', close)
        window.addEventListener('blur', close)
    })

    onUnmounted(() => {
        disposed = true
        close()
        document.removeEventListener('pointerdown', onPointerDown, true)
        document.removeEventListener('keydown', onKeyDown, true)
        document.removeEventListener('scroll', onScroll, true)
        document.removeEventListener('visibilitychange', onVisibilityChange)
        window.removeEventListener('resize', close)
        window.removeEventListener('blur', close)
    })

    return {
        popupId, previewServer, previewAnchor, close,
        onPointerEnter, onPointerLeave, onFocus, onBlur, onClick, onPopupEnter, onPopupLeave
    }
}
