export const CANVAS_HOVER_PREVIEW_SCALE_THRESHOLD = 0.45
export const CANVAS_HOVER_PREVIEW_DELAY_MS = 350
export const CANVAS_HOVER_PREVIEW_BRIDGE_MS = 240
export const CANVAS_HOVER_PREVIEW_WHEEL_IDLE_MS = 160
export const CANVAS_HOVER_PREVIEW_MOVE_TOLERANCE = 6

export interface CanvasHoverPreviewPoint {
    x: number
    y: number
}

export interface CanvasHoverPreviewTarget {
    nodeId: string
    bounds: { x: number; y: number; width: number; height: number }
}

type TimerHandle = ReturnType<typeof globalThis.setTimeout>

interface CanvasHoverPreviewOptions {
    resolveTarget: (point: CanvasHoverPreviewPoint) => CanvasHoverPreviewTarget | null
    isEnabled: () => boolean
    onChange: (target: CanvasHoverPreviewTarget | null) => void
    setTimer?: (callback: () => void, delay: number) => TimerHandle
    clearTimer?: (handle: TimerHandle) => void
}

/** One candidate and one card, with no polling or per-node subscriptions. */
export function createCanvasHoverPreview(options: CanvasHoverPreviewOptions) {
    const setTimer = options.setTimer ?? ((callback, delay) => globalThis.setTimeout(callback, delay))
    const clearTimer = options.clearTimer ?? (handle => globalThis.clearTimeout(handle))
    let candidate: CanvasHoverPreviewTarget | null = null
    let preview: CanvasHoverPreviewTarget | null = null
    let candidateOrigin: CanvasHoverPreviewPoint | null = null
    let lastPoint: CanvasHoverPreviewPoint | null = null
    // Keep the last point that actually hit the preview source. Pointer moves
    // through the bridge can land on blank canvas before entering the card;
    // scene refresh while the card is active must re-hit the source, not that
    // transient bridge point.
    let sourcePoint: CanvasHoverPreviewPoint | null = null
    let pointerInStage = false
    let pointerInCard = false
    let suppressedNodeId: string | null = null
    let openTimer: TimerHandle | null = null
    let closeTimer: TimerHandle | null = null
    let wheelTimer: TimerHandle | null = null
    let disposed = false

    function clearOpenTimer() {
        if (openTimer !== null) clearTimer(openTimer)
        openTimer = null
        candidate = null
        candidateOrigin = null
    }

    function clearCloseTimer() {
        if (closeTimer !== null) clearTimer(closeTimer)
        closeTimer = null
    }

    function clearWheelTimer() {
        if (wheelTimer !== null) clearTimer(wheelTimer)
        wheelTimer = null
    }

    function publish(target: CanvasHoverPreviewTarget | null) {
        const previous = preview
        preview = target
        if (!previous && !target) return
        if (previous && target && previous.nodeId === target.nodeId
            && previous.bounds.x === target.bounds.x && previous.bounds.y === target.bounds.y
            && previous.bounds.width === target.bounds.width && previous.bounds.height === target.bounds.height) return
        options.onChange(target)
    }

    function scheduleClose() {
        if (!preview || pointerInCard || closeTimer !== null) return
        closeTimer = setTimer(() => {
            closeTimer = null
            if (!disposed && !pointerInCard) publish(null)
        }, CANVAS_HOVER_PREVIEW_BRIDGE_MS)
    }

    function acceptTarget(target: CanvasHoverPreviewTarget | null, point: CanvasHoverPreviewPoint) {
        if (target?.nodeId !== suppressedNodeId) suppressedNodeId = null
        if (!target) {
            clearOpenTimer()
            scheduleClose()
            return
        }
        sourcePoint = { ...point }

        clearCloseTimer()
        if (preview?.nodeId === target.nodeId) {
            clearOpenTimer()
            publish(target)
            return
        }
        if (preview) publish(null)
        if (target.nodeId === suppressedNodeId) {
            clearOpenTimer()
            return
        }

        const moved = candidateOrigin
            ? Math.hypot(point.x - candidateOrigin.x, point.y - candidateOrigin.y)
            : Infinity
        if (candidate?.nodeId === target.nodeId && moved <= CANVAS_HOVER_PREVIEW_MOVE_TOLERANCE) return

        clearOpenTimer()
        candidate = target
        candidateOrigin = { ...point }
        openTimer = setTimer(() => {
            openTimer = null
            if (disposed || !pointerInStage || !lastPoint || !options.isEnabled()) {
                clearOpenTimer()
                return
            }
            const expectedId = candidate?.nodeId
            const current = options.resolveTarget(lastPoint)
            clearOpenTimer()
            if (current && current.nodeId === expectedId && current.nodeId !== suppressedNodeId) {
                publish(current)
            } else {
                acceptTarget(current, lastPoint)
            }
        }, CANVAS_HOVER_PREVIEW_DELAY_MS)
    }

    function cancel(settings: { suppress?: boolean; forgetPointer?: boolean } = {}) {
        if (disposed) return
        const currentId = preview?.nodeId ?? candidate?.nodeId ?? null
        clearOpenTimer()
        clearCloseTimer()
        clearWheelTimer()
        if (settings.suppress && currentId) suppressedNodeId = currentId
        pointerInCard = false
        if (settings.forgetPointer) {
            suppressedNodeId = null
            pointerInStage = false
            lastPoint = null
            sourcePoint = null
        }
        publish(null)
    }

    function move(point: CanvasHoverPreviewPoint) {
        if (disposed) return
        lastPoint = { ...point }
        pointerInStage = true
        pointerInCard = false
        if (!options.isEnabled()) return cancel()
        if (wheelTimer !== null) return
        acceptTarget(options.resolveTarget(lastPoint), lastPoint)
    }

    function leaveStage() {
        if (disposed) return
        pointerInStage = false
        suppressedNodeId = null
        clearOpenTimer()
        clearWheelTimer()
        scheduleClose()
    }

    function setCardActive(active: boolean) {
        if (disposed) return
        pointerInCard = active && Boolean(preview)
        if (pointerInCard) {
            pointerInStage = false
            clearOpenTimer()
            clearCloseTimer()
        } else {
            scheduleClose()
        }
    }

    function wheel(point: CanvasHoverPreviewPoint) {
        if (disposed) return
        clearOpenTimer()
        clearCloseTimer()
        clearWheelTimer()
        pointerInCard = false
        pointerInStage = true
        lastPoint = { ...point }
        publish(null)
        if (!options.isEnabled()) return
        wheelTimer = setTimer(() => {
            wheelTimer = null
            if (!disposed && pointerInStage && lastPoint && options.isEnabled()) {
                acceptTarget(options.resolveTarget(lastPoint), lastPoint)
            }
        }, CANVAS_HOVER_PREVIEW_WHEEL_IDLE_MS)
    }

    function refresh(prepareHitTest?: () => void) {
        if (disposed) return
        if (!options.isEnabled()) return cancel()
        if (wheelTimer !== null || !lastPoint || (!candidate && !preview)) return
        prepareHitTest?.()
        const point = pointerInCard ? sourcePoint || lastPoint : lastPoint
        if (!point) return
        const target = options.resolveTarget(point)
        if (pointerInCard) {
            if (target?.nodeId !== preview?.nodeId) cancel()
            else if (target) publish(target)
        } else if (pointerInStage) {
            // A changed scene must never keep a card for a newly occluded node.
            if (preview && target?.nodeId !== preview.nodeId) publish(null)
            acceptTarget(target, lastPoint)
        }
    }

    function dispose() {
        if (disposed) return
        cancel({ forgetPointer: true })
        disposed = true
    }

    return { move, leaveStage, setCardActive, wheel, refresh, cancel, dispose }
}
