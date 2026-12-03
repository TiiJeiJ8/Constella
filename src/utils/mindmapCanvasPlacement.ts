export interface MindmapPlacementNode {
    id?: string
    x: number
    y: number
    width: number
    height: number
}

export interface MindmapPoint {
    x: number
    y: number
}

const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1]
]

function overlapsWithGap(
    candidate: MindmapPlacementNode,
    other: MindmapPlacementNode,
    gap: number
): boolean {
    return candidate.x < other.x + other.width + gap &&
        candidate.x + candidate.width + gap > other.x &&
        candidate.y < other.y + other.height + gap &&
        candidate.y + candidate.height + gap > other.y
}

/**
 * Find a free Canvas coordinate near the requested top-left point. Existing
 * nodes are treated as immutable; candidates are tried in an expanding spiral.
 */
export function findMindmapCanvasPosition(
    preferred: MindmapPoint,
    nodes: readonly MindmapPlacementNode[],
    size: { width: number; height: number } = { width: 180, height: 120 },
    gap = 32
): MindmapPoint {
    const step = Math.max(size.width, size.height) + gap
    const maximumRings = Math.max(8, Math.min(256, nodes.length * 2 + 8))

    for (let ring = 0; ring <= maximumRings; ring += 1) {
        const radius = ring * step
        const candidates = ring === 0
            ? [[0, 0] as const]
            : DIRECTIONS.slice(1).map(([dx, dy]) => [dx * radius, dy * radius] as const)

        for (const [offsetX, offsetY] of candidates) {
            const position = { x: preferred.x + offsetX, y: preferred.y + offsetY }
            const candidate = { ...position, ...size }
            if (nodes.every(node => !overlapsWithGap(candidate, node, gap))) return position
        }
    }

    // Keep a predictable escape path for exceptionally dense or malformed data.
    const offset = (maximumRings + 1) * step
    return { x: preferred.x + offset, y: preferred.y + offset }
}

export function getCanvasWorldCenter(
    viewport: { width: number; height: number },
    camera: { x: number; y: number; scale: number }
): MindmapPoint {
    const scale = Math.max(0.01, Number.isFinite(camera.scale) ? camera.scale : 1)
    return {
        x: (viewport.width / 2 - camera.x) / scale,
        y: (viewport.height / 2 - camera.y) / scale
    }
}
