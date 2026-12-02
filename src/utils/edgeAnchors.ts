export interface EdgeAnchorNodeRect {
    x: number
    y: number
    width: number
    height: number
    rotation?: number
    shape?: 'rect' | 'ellipse' | 'diamond'
}

interface AnchorOptions {
    inset?: number
}

interface Point {
    x: number
    y: number
}

function getLocalCenter(node: EdgeAnchorNodeRect): Point {
    return { x: node.width / 2, y: node.height / 2 }
}

function rotatePoint(point: Point, origin: Point, angleDeg: number): Point {
    if (!angleDeg) return point

    const rad = angleDeg * Math.PI / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const dx = point.x - origin.x
    const dy = point.y - origin.y

    return {
        x: origin.x + dx * cos - dy * sin,
        y: origin.y + dx * sin + dy * cos
    }
}

function toWorld(point: Point, node: EdgeAnchorNodeRect): Point {
    const localPoint = { x: node.x + point.x, y: node.y + point.y }
    return rotatePoint(localPoint, { x: node.x, y: node.y }, node.rotation || 0)
}

function toLocal(point: Point, node: EdgeAnchorNodeRect): Point {
    const worldPoint = rotatePoint(point, { x: node.x, y: node.y }, -(node.rotation || 0))
    return { x: worldPoint.x - node.x, y: worldPoint.y - node.y }
}

function intersectionScale(node: EdgeAnchorNodeRect, dx: number, dy: number, inset: number): number {
    const width = Math.max(0.001, node.width - inset * 2)
    const height = Math.max(0.001, node.height - inset * 2)
    const halfWidth = width / 2
    const halfHeight = height / 2

    if (node.shape === 'ellipse') {
        return 1 / Math.sqrt((dx * dx) / (halfWidth * halfWidth) + (dy * dy) / (halfHeight * halfHeight))
    }
    if (node.shape === 'diamond') {
        return 1 / (Math.abs(dx) / halfWidth + Math.abs(dy) / halfHeight)
    }

    const tx = dx === 0 ? Infinity : halfWidth / Math.abs(dx)
    const ty = dy === 0 ? Infinity : halfHeight / Math.abs(dy)
    return Math.min(tx, ty)
}

function anchorDirection(anchor: string): Point | null {
    switch (anchor) {
        case 'top': return { x: 0, y: -1 }
        case 'right': return { x: 1, y: 0 }
        case 'bottom': return { x: 0, y: 1 }
        case 'left': return { x: -1, y: 0 }
        default: return null
    }
}

/**
 * Find a point on a node's actual shape boundary. Konva groups rotate around
 * their local origin (the stored x/y top-left), so the same pivot is used here
 * for the source and target nodes before calculating the boundary intersection.
 */
export function getAnchorPoint(
    node: EdgeAnchorNodeRect,
    anchor: string,
    otherNode: EdgeAnchorNodeRect | null,
    options: AnchorOptions = {}
): Point {
    const inset = Math.max(0, options.inset || 0)
    const center = getLocalCenter(node)
    const worldCenter = toWorld(center, node)
    const direction = anchorDirection(anchor)

    let dx: number
    let dy: number
    if (direction) {
        dx = direction.x
        dy = direction.y
    } else if (otherNode) {
        const otherCenter = toWorld(getLocalCenter(otherNode), otherNode)
        const otherInLocal = toLocal(otherCenter, node)
        dx = otherInLocal.x - center.x
        dy = otherInLocal.y - center.y
    } else {
        return worldCenter
    }

    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return worldCenter

    const t = intersectionScale(node, dx, dy, inset)
    return toWorld({ x: center.x + dx * t, y: center.y + dy * t }, node)
}
