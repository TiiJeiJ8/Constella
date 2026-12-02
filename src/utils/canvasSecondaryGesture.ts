export interface CanvasPointerPoint {
    x: number
    y: number
}

/** A secondary click becomes a pan only after moving in screen pixels. */
export function createCanvasSecondaryGesture<T>(threshold = 5) {
    let gesture: {
        origin: CanvasPointerPoint
        viewport: CanvasPointerPoint
        target: T
        dragging: boolean
    } | null = null

    return {
        get active() { return gesture !== null },
        get dragging() { return gesture?.dragging === true },
        begin(origin: CanvasPointerPoint, viewport: CanvasPointerPoint, target: T) {
            gesture = { origin: { ...origin }, viewport: { ...viewport }, target, dragging: false }
        },
        move(point: CanvasPointerPoint) {
            if (!gesture) return null
            const dx = point.x - gesture.origin.x
            const dy = point.y - gesture.origin.y
            if (!gesture.dragging && Math.hypot(dx, dy) <= threshold) return null
            gesture.dragging = true
            return { x: gesture.viewport.x + dx, y: gesture.viewport.y + dy }
        },
        finish() {
            const completed = gesture
            gesture = null
            return completed
        },
        cancel() { gesture = null }
    }
}

/** Konva counts all mouse buttons in one double-click window. Keep our own primary pair. */
export function createCanvasPrimaryClickTracker(windowMs = 400) {
    let previous: { target: string; at: number; count: number } | null = null
    return {
        record(target: string, at: number) {
            previous = {
                target,
                at,
                count: previous?.target === target && at - previous.at <= windowMs ? previous.count + 1 : 1
            }
        },
        isDouble(target: string) { return previous?.target === target && previous.count >= 2 },
        reset() { previous = null }
    }
}

/**
 * A completed secondary gesture is handled by the canvas itself. Suppress the
 * browser's trailing mouse contextmenu (which can report button=-1 after
 * release) so a pan cannot turn into a click menu and a click cannot open the
 * same menu twice.
 */
export function createCanvasContextMenuGuard() {
    let suppressNextMouseContextMenu = false

    return {
        markSecondaryGestureHandled() { suppressNextMouseContextMenu = true },
        consume(button: number | null | undefined) {
            if (!suppressNextMouseContextMenu) return false
            if (button !== 2 && button !== -1 && button != null) return false
            suppressNextMouseContextMenu = false
            return true
        },
        reset() { suppressNextMouseContextMenu = false }
    }
}
