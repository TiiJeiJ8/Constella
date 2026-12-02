export interface CanvasGridBounds {
    left: number
    top: number
    right: number
    bottom: number
}

export interface AdaptiveGridLine {
    key: string
    points: number[]
    level: 'minor' | 'major'
    opacity: number
    strokeWidth: number
}

/**
 * Keep grid spacing legible in screen pixels while stepping through nested
 * world-space grids. Major lines remain every fifth cell at each zoom level.
 */
export function getAdaptiveGridSteps(scale: number, baseGridSize: number) {
    const safeScale = Number.isFinite(scale) ? Math.max(0.01, scale) : 1
    const safeBase = Number.isFinite(baseGridSize) ? Math.max(1, baseGridSize) : 20
    const multiplier = safeScale < 0.18 ? 25 : safeScale < 0.5 ? 5 : 1
    const minor = safeBase * multiplier
    return { minor, major: minor * 5 }
}

export function createAdaptiveGridLines(bounds: CanvasGridBounds, scale: number, baseGridSize: number): AdaptiveGridLine[] {
    const safeScale = Number.isFinite(scale) ? Math.max(0.01, scale) : 1
    const { minor, major } = getAdaptiveGridSteps(safeScale, baseGridSize)
    const startX = Math.floor(bounds.left / minor) * minor
    const endX = Math.ceil(bounds.right / minor) * minor
    const startY = Math.floor(bounds.top / minor) * minor
    const endY = Math.ceil(bounds.bottom / minor) * minor
    const lineWidth = 1 / safeScale
    const lines: AdaptiveGridLine[] = []

    for (let x = startX; x <= endX; x += minor) {
        const isMajor = Math.abs(x / major - Math.round(x / major)) < 1e-8
        lines.push({
            key: `v-${minor}-${x}`,
            points: [x, startY, x, endY],
            level: isMajor ? 'major' : 'minor',
            opacity: isMajor ? 0.82 : 0.42,
            strokeWidth: lineWidth
        })
    }

    for (let y = startY; y <= endY; y += minor) {
        const isMajor = Math.abs(y / major - Math.round(y / major)) < 1e-8
        lines.push({
            key: `h-${minor}-${y}`,
            points: [startX, y, endX, y],
            level: isMajor ? 'major' : 'minor',
            opacity: isMajor ? 0.82 : 0.42,
            strokeWidth: lineWidth
        })
    }

    return lines
}
