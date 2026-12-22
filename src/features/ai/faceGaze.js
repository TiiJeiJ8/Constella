function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value))
}

/** Map pointer offsets from the face center into small, bounded eye movements. */
export function calculateFaceGaze(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return { x: 0, y: 0 }

    const distance = Math.hypot(dx, dy)
    return {
        x: clamp((dx / Math.max(140, distance)) * 7, -7, 7),
        y: clamp((dy / Math.max(64, distance)) * 4, -3, 3),
    }
}
