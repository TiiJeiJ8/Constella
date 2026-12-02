export interface OcclusionNode {
    id?: string
    x: number
    y: number
    width: number
    height: number
    rotation?: number
    shape?: 'rect' | 'ellipse' | 'diamond'
    rectConfig?: { cornerRadius?: number }
}

export interface OcclusionViewport {
    scale: number
    // Kept optional for compatibility; mask geometry is expressed in
    // node-local world coordinates and is independent of camera translation.
    position?: { x: number; y: number }
}

type Point = { x: number; y: number }
type Bounds = { left: number; top: number; right: number; bottom: number }

const OCCLUSION_GRID_CELL_SIZE = 512
const MAX_OCCLUSION_GRID_CELLS_PER_NODE = 64

function getRotatedNodeBounds(node: OcclusionNode): Bounds | null {
    const width = Math.max(0, Number(node.width) || 0)
    const height = Math.max(0, Number(node.height) || 0)
    if (!width || !height) return null

    const radians = (Number(node.rotation) || 0) * Math.PI / 180
    const cosine = Math.cos(radians)
    const sine = Math.sin(radians)
    const x = Number(node.x) || 0
    const y = Number(node.y) || 0
    const corners = [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height }
    ].map(point => ({
        x: x + point.x * cosine - point.y * sine,
        y: y + point.x * sine + point.y * cosine
    }))

    return {
        left: Math.min(...corners.map(point => point.x)),
        top: Math.min(...corners.map(point => point.y)),
        right: Math.max(...corners.map(point => point.x)),
        bottom: Math.max(...corners.map(point => point.y))
    }
}

function boundsIntersect(first: Bounds, second: Bounds): boolean {
    return first.left <= second.right && first.right >= second.left
        && first.top <= second.bottom && first.bottom >= second.top
}

function gridCells(bounds: Bounds): string[] {
    const left = Math.floor(bounds.left / OCCLUSION_GRID_CELL_SIZE)
    const top = Math.floor(bounds.top / OCCLUSION_GRID_CELL_SIZE)
    const right = Math.floor(bounds.right / OCCLUSION_GRID_CELL_SIZE)
    const bottom = Math.floor(bounds.bottom / OCCLUSION_GRID_CELL_SIZE)
    const count = (right - left + 1) * (bottom - top + 1)
    if (count > MAX_OCCLUSION_GRID_CELLS_PER_NODE) return []

    const cells: string[] = []
    for (let x = left; x <= right; x += 1) {
        for (let y = top; y <= bottom; y += 1) cells.push(`${x}:${y}`)
    }
    return cells
}

/**
 * Precompute only potentially overlapping, higher-render-order nodes for each
 * HTML overlay. The uniform spatial grid keeps ordinary sparse canvases close
 * to linear work; large nodes use a bounded fallback and exact rotated AABB
 * checks discard false positives before any SVG mask paths are serialized.
 */
export function buildNodeOcclusionIndex(nodes: OcclusionNode[]): Map<string, OcclusionNode[]> {
    type Entry = { node: OcclusionNode; order: number; bounds: Bounds; cells: string[] }

    const result = new Map<string, OcclusionNode[]>()
    const buckets = new Map<string, Entry[]>()
    const largeNodes: Entry[] = []
    const placed: Entry[] = []

    nodes.forEach((node, order) => {
        if (!node.id) return
        result.set(node.id, [])
        const bounds = getRotatedNodeBounds(node)
        if (!bounds) return
        const cells = gridCells(bounds)
        const entry = { node, order, bounds, cells }
        const candidates = new Map<number, Entry>()

        if (!cells.length) {
            // A very large node may span too many buckets to index cheaply.
            // This path is rare and scans existing candidates only for that
            // oversized shape; ordinary nodes never pay for every visible node.
            for (const candidate of placed) candidates.set(candidate.order, candidate)
        } else {
            for (const candidate of largeNodes) candidates.set(candidate.order, candidate)
            for (const cell of cells) {
                for (const candidate of buckets.get(cell) || []) candidates.set(candidate.order, candidate)
            }
        }

        for (const candidate of candidates.values()) {
            if (!boundsIntersect(entry.bounds, candidate.bounds)) continue
            // Input nodes are sorted from bottom to top. The newly visited
            // node is therefore the only higher-z occluder for a prior node.
            result.get(candidate.node.id!)?.push(node)
        }

        placed.push(entry)
        if (!cells.length) {
            largeNodes.push(entry)
        } else {
            for (const cell of cells) {
                const bucket = buckets.get(cell)
                if (bucket) bucket.push(entry)
                else buckets.set(cell, [entry])
            }
        }
    })

    return result
}

function offsetConvexPolygon(points: Point[], padding: number): Point[] {
    if (points.length < 3 || padding <= 0) return points

    const shiftedEdges = points.map((point, index) => {
        const next = points[(index + 1) % points.length]!
        const dx = next.x - point.x
        const dy = next.y - point.y
        const length = Math.hypot(dx, dy) || 1
        const normal = { x: dy / length, y: -dx / length }
        return {
            start: { x: point.x + normal.x * padding, y: point.y + normal.y * padding },
            direction: { x: dx, y: dy }
        }
    })

    return points.map((point, index) => {
        const previous = shiftedEdges[(index + points.length - 1) % points.length]!
        const current = shiftedEdges[index]!
        const cross = previous.direction.x * current.direction.y - previous.direction.y * current.direction.x
        if (Math.abs(cross) < 1e-8) {
            const normalX = (previous.start.x - point.x + current.start.x - point.x) / 2
            const normalY = (previous.start.y - point.y + current.start.y - point.y) / 2
            return { x: point.x + normalX, y: point.y + normalY }
        }

        const dx = current.start.x - previous.start.x
        const dy = current.start.y - previous.start.y
        const distance = (dx * current.direction.y - dy * current.direction.x) / cross
        return {
            x: previous.start.x + distance * previous.direction.x,
            y: previous.start.y + distance * previous.direction.y
        }
    })
}

function shapePolygon(node: OcclusionNode, padding: number, scale: number): Point[] {
    const width = Math.max(0, Number(node.width) || 0)
    const height = Math.max(0, Number(node.height) || 0)
    if (!width || !height) return []

    if (node.shape === 'ellipse') {
        const rx = width / 2 + padding
        const ry = height / 2 + padding
        // Keep the polygon within a quarter screen pixel of the true ellipse,
        // even for large nodes where a fixed 32-segment outline can leave text
        // visible just inside the Konva shape's curved edge.
        const maxScreenRadius = Math.max(rx, ry) * Math.max(0.01, scale)
        const halfAngle = Math.acos(Math.max(-1, Math.min(1, 1 - 0.25 / maxScreenRadius)))
        const requiredSegments = Number.isFinite(halfAngle) && halfAngle > 0 ? Math.ceil(Math.PI / halfAngle) : 32
        const segmentCount = Math.min(2048, Math.max(32, Math.ceil(requiredSegments / 4) * 4))
        return Array.from({ length: segmentCount }, (_, index) => {
            const angle = (Math.PI * 2 * index) / segmentCount
            return { x: width / 2 + Math.cos(angle) * rx, y: height / 2 + Math.sin(angle) * ry }
        })
    }

    if (node.shape === 'diamond') {
        return offsetConvexPolygon([
            { x: width / 2, y: 0 },
            { x: width, y: height / 2 },
            { x: width / 2, y: height },
            { x: 0, y: height / 2 }
        ], padding)
    }

    const radius = Math.max(0, Math.min(Number(node.rectConfig?.cornerRadius) || 0, width / 2, height / 2))
    if (!radius) {
        return [
            { x: -padding, y: -padding },
            { x: width + padding, y: -padding },
            { x: width + padding, y: height + padding },
            { x: -padding, y: height + padding }
        ]
    }

    const points: Point[] = []
    const expandedRadius = radius + padding
    const centers = [
        { x: radius, y: radius, start: Math.PI },
        { x: width - radius, y: radius, start: Math.PI * 1.5 },
        { x: width - radius, y: height - radius, start: 0 },
        { x: radius, y: height - radius, start: Math.PI * 0.5 }
    ]
    for (const corner of centers) {
        for (let step = 0; step <= 4; step += 1) {
            const angle = corner.start + (Math.PI / 2) * (step / 4)
            points.push({ x: corner.x + Math.cos(angle) * expandedRadius, y: corner.y + Math.sin(angle) * expandedRadius })
        }
    }
    return points
}

function rotatePoint(point: Point, node: OcclusionNode): Point {
    const radians = (Number(node.rotation) || 0) * Math.PI / 180
    const cosine = Math.cos(radians)
    const sine = Math.sin(radians)
    return {
        x: (Number(node.x) || 0) + point.x * cosine - point.y * sine,
        y: (Number(node.y) || 0) + point.x * sine + point.y * cosine
    }
}

function pathForOccluder(node: OcclusionNode, target: OcclusionNode, scale: number): string | null {
    // Slightly expand the blocking silhouette to cover the Konva outline too.
    const points = shapePolygon(node, 1 / scale, scale)
    if (points.length < 3) return null

    const targetRadians = (Number(target.rotation) || 0) * Math.PI / 180
    const cosine = Math.cos(targetRadians)
    const sine = Math.sin(targetRadians)
    const local = points.map(point => {
        const world = rotatePoint(point, node)
        const dx = world.x - (Number(target.x) || 0)
        const dy = world.y - (Number(target.y) || 0)
        return {
            x: dx * cosine + dy * sine,
            y: -dx * sine + dy * cosine
        }
    })

    return `M ${local.map(point => `${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' L ')} Z`
}

/**
 * Build a luminance mask that hides a node's HTML content behind higher-z
 * Konva node silhouettes. The shared Konva stage remains above/below the HTML
 * layer as a whole, so the mask restores the per-node occlusion that would
 * otherwise be lost between the canvas and DOM renderers.
 */
export function createNodeOcclusionMask(
    node: OcclusionNode,
    occluders: OcclusionNode[],
    viewport: OcclusionViewport
): string | null {
    if (!occluders.length) return null
    const scale = Math.max(0.01, Number(viewport.scale) || 1)
    const width = Math.max(1, Number(node.width) || 0)
    const height = Math.max(1, Number(node.height) || 0)
    const paths = occluders
        .filter(occluder => occluder.id !== node.id)
        .map(occluder => pathForOccluder(occluder, node, scale))
        .filter((path): path is string => Boolean(path))

    if (!paths.length) return null

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><mask id="m" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" mask-type="luminance"><rect width="${width}" height="${height}" fill="white"/>${paths.map(path => `<path d="${path}" fill="black"/>`).join('')}</mask><rect width="${width}" height="${height}" fill="white" mask="url(#m)"/></svg>`
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
