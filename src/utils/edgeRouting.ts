import { getAnchorPoint, type EdgeAnchorNodeRect } from './edgeAnchors'

export type RoutedEdgeType = 'straight' | 'bezier' | 'step'

export interface RoutedEdgeRecord {
    id: string
    sourceId: string
    targetId: string
    type?: RoutedEdgeType
    sourceAnchor?: string
    targetAnchor?: string
    labelPosition?: number
}

export interface RoutedEdgeNode extends EdgeAnchorNodeRect {
    id: string
}

export interface EdgePoint {
    x: number
    y: number
}

export interface EdgeRouteGeometry {
    path: string
    startPoint: EdgePoint
    endPoint: EdgePoint
    startTangent: EdgePoint
    endTangent: EdgePoint
    labelPoint: EdgePoint
    sampledPoints: EdgePoint[]
    usedObstacleRoute: boolean
    usedFallback: boolean
}

interface Rect {
    left: number
    top: number
    right: number
    bottom: number
}

interface Obstacle extends Rect {
    id: string
}

interface CubicPath {
    firstControl: EdgePoint
    secondControl: EdgePoint
    samples: EdgePoint[]
}

const CARDINAL_DIRECTIONS: Record<string, EdgePoint> = {
    top: { x: 0, y: -1 },
    right: { x: 1, y: 0 },
    bottom: { x: 0, y: 1 },
    left: { x: -1, y: 0 }
}

function rotateVector(vector: EdgePoint, angle = 0): EdgePoint {
    if (!angle) return vector
    const radians = angle * Math.PI / 180
    const cos = Math.cos(radians)
    const sin = Math.sin(radians)
    return { x: vector.x * cos - vector.y * sin, y: vector.x * sin + vector.y * cos }
}

function rotatePoint(point: EdgePoint, origin: EdgePoint, angle = 0): EdgePoint {
    const rotated = rotateVector({ x: point.x - origin.x, y: point.y - origin.y }, angle)
    return { x: origin.x + rotated.x, y: origin.y + rotated.y }
}

function nodeCenter(node: RoutedEdgeNode): EdgePoint {
    return rotatePoint(
        { x: node.x + node.width / 2, y: node.y + node.height / 2 },
        { x: node.x, y: node.y },
        node.rotation || 0
    )
}

function nodeBounds(node: RoutedEdgeNode, padding: number): Rect {
    const corners = [
        { x: node.x, y: node.y },
        { x: node.x + node.width, y: node.y },
        { x: node.x + node.width, y: node.y + node.height },
        { x: node.x, y: node.y + node.height }
    ].map(point => rotatePoint(point, { x: node.x, y: node.y }, node.rotation || 0))

    return {
        left: Math.min(...corners.map(point => point.x)) - padding,
        top: Math.min(...corners.map(point => point.y)) - padding,
        right: Math.max(...corners.map(point => point.x)) + padding,
        bottom: Math.max(...corners.map(point => point.y)) + padding
    }
}

function normalize(vector: EdgePoint): EdgePoint {
    const length = Math.hypot(vector.x, vector.y)
    return length > 0.0001 ? { x: vector.x / length, y: vector.y / length } : { x: 1, y: 0 }
}

function anchorNormal(node: RoutedEdgeNode, anchor: string, point: EdgePoint): EdgePoint {
    const cardinal = CARDINAL_DIRECTIONS[anchor]
    if (cardinal) return normalize(rotateVector(cardinal, node.rotation || 0))
    const center = nodeCenter(node)
    const local = rotateVector({ x: point.x - center.x, y: point.y - center.y }, -(node.rotation || 0))
    const width = Math.max(node.width, 0.001)
    const height = Math.max(node.height, 0.001)
    let normal: EdgePoint
    if (node.shape === 'ellipse') normal = { x: local.x / width ** 2, y: local.y / height ** 2 }
    else if (node.shape === 'diamond') normal = { x: Math.sign(local.x) / width, y: Math.sign(local.y) / height }
    else normal = Math.abs(local.x / width) >= Math.abs(local.y / height)
        ? { x: Math.sign(local.x), y: 0 } : { x: 0, y: Math.sign(local.y) }
    return rotateVector(normalize(normal), node.rotation)
}

function exitPoint(point: EdgePoint, normal: EdgePoint, bounds: Rect, clearance: number): EdgePoint {
    const horizontal = normal.x === 0 ? Infinity : ((normal.x > 0 ? bounds.right : bounds.left) - point.x) / normal.x
    const vertical = normal.y === 0 ? Infinity : ((normal.y > 0 ? bounds.bottom : bounds.top) - point.y) / normal.y
    return add(point, normal, Math.max(clearance, Math.min(horizontal, vertical)))
}

function add(point: EdgePoint, vector: EdgePoint, amount: number): EdgePoint {
    return { x: point.x + vector.x * amount, y: point.y + vector.y * amount }
}

function distance(left: EdgePoint, right: EdgePoint): number {
    return Math.hypot(right.x - left.x, right.y - left.y)
}

function pointInsideRect(point: EdgePoint, rect: Rect, epsilon = 0.001): boolean {
    return point.x > rect.left + epsilon && point.x < rect.right - epsilon
        && point.y > rect.top + epsilon && point.y < rect.bottom - epsilon
}

function segmentIntersectsRect(start: EdgePoint, end: EdgePoint, rect: Rect): boolean {
    const dx = end.x - start.x
    const dy = end.y - start.y
    let minimum = 0
    let maximum = 1
    const clip = (p: number, q: number): boolean => {
        if (Math.abs(p) < 0.000001) return q >= 0
        const ratio = q / p
        if (p < 0) {
            if (ratio > maximum) return false
            minimum = Math.max(minimum, ratio)
        } else {
            if (ratio < minimum) return false
            maximum = Math.min(maximum, ratio)
        }
        return true
    }

    if (!clip(-dx, start.x - rect.left) || !clip(dx, rect.right - start.x)
        || !clip(-dy, start.y - rect.top) || !clip(dy, rect.bottom - start.y)
        || minimum > maximum) return false
    const middle = (minimum + maximum) / 2
    return pointInsideRect({ x: start.x + dx * middle, y: start.y + dy * middle }, rect)
}

function pathIntersectsObstacles(points: EdgePoint[], obstacles: Obstacle[]): boolean {
    const bounds = edgePathBounds(points)
    for (const obstacle of obstacles) {
        if (bounds.right <= obstacle.left || bounds.left >= obstacle.right || bounds.bottom <= obstacle.top || bounds.top >= obstacle.bottom) continue
        for (let index = 1; index < points.length; index += 1) {
            if (segmentIntersectsRect(points[index - 1]!, points[index]!, obstacle)) return true
        }
    }
    return false
}

export function edgePathBounds(points: EdgePoint[]): Rect {
    const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
    for (const point of points) {
        bounds.left = Math.min(bounds.left, point.x)
        bounds.top = Math.min(bounds.top, point.y)
        bounds.right = Math.max(bounds.right, point.x)
        bounds.bottom = Math.max(bounds.bottom, point.y)
    }
    return bounds
}

function sampleCubic(start: EdgePoint, first: EdgePoint, second: EdgePoint, end: EdgePoint): EdgePoint[] {
    const points: EdgePoint[] = []
    const steps = 48
    for (let index = 0; index <= steps; index += 1) {
        const t = index / steps
        const inverse = 1 - t
        points.push({
            x: inverse ** 3 * start.x + 3 * inverse ** 2 * t * first.x + 3 * inverse * t ** 2 * second.x + t ** 3 * end.x,
            y: inverse ** 3 * start.y + 3 * inverse ** 2 * t * first.y + 3 * inverse * t ** 2 * second.y + t ** 3 * end.y
        })
    }
    return points
}

function bezierPath(start: EdgePoint, end: EdgePoint, startNormal: EdgePoint, endNormal: EdgePoint): CubicPath {
    const handle = Math.min(distance(start, end) * 0.42, 160)
    const firstControl = add(start, startNormal, handle)
    const secondControl = add(end, endNormal, handle)
    return { firstControl, secondControl, samples: sampleCubic(start, firstControl, secondControl, end) }
}

function uniqueCoordinates(values: number[]): number[] {
    const sorted = values.filter(Number.isFinite).sort((left, right) => left - right)
    return sorted.filter((value, index) => index === 0 || Math.abs(value - sorted[index - 1]!) > 0.001)
}

function nearestCoordinateIndex(values: number[], value: number): number {
    let nearest = 0
    for (let index = 1; index < values.length; index += 1) {
        if (Math.abs(values[index]! - value) < Math.abs(values[nearest]! - value)) nearest = index
    }
    return nearest
}

function simplifyPolyline(points: EdgePoint[]): EdgePoint[] {
    const result: EdgePoint[] = []
    points.forEach(point => {
        const previous = result[result.length - 1]
        if (previous && distance(previous, point) < 0.001) return
        result.push(point)
        if (result.length < 3) return
        const last = result[result.length - 1]!
        const middle = result[result.length - 2]!
        const first = result[result.length - 3]!
        if ((Math.abs(first.x - middle.x) < 0.001 && Math.abs(middle.x - last.x) < 0.001)
            || (Math.abs(first.y - middle.y) < 0.001 && Math.abs(middle.y - last.y) < 0.001)) {
            result.splice(result.length - 2, 1)
        }
    })
    return result
}

interface QueueEntry {
    state: number
    index: number
    direction: number
    cost: number
    priority: number
    order: number
}

function pushQueue(queue: QueueEntry[], entry: QueueEntry): void {
    let index = queue.length
    queue.push(entry)
    while (index > 0) {
        const parent = Math.floor((index - 1) / 2)
        const before = queue[parent]!
        if (before.priority < entry.priority || (before.priority === entry.priority && before.order <= entry.order)) break
        queue[index] = before
        index = parent
    }
    queue[index] = entry
}

function popQueue(queue: QueueEntry[]): QueueEntry | undefined {
    const first = queue[0]
    const last = queue.pop()
    if (!first || !last || queue.length === 0) return first
    let index = 0
    while (true) {
        const left = index * 2 + 1
        const right = left + 1
        if (left >= queue.length) break
        let child = left
        const leftEntry = queue[left]!
        const rightEntry = queue[right]
        if (rightEntry && (rightEntry.priority < leftEntry.priority
            || (rightEntry.priority === leftEntry.priority && rightEntry.order < leftEntry.order))) child = right
        const childEntry = queue[child]!
        if (last.priority < childEntry.priority || (last.priority === childEntry.priority && last.order <= childEntry.order)) break
        queue[index] = childEntry
        index = child
    }
    queue[index] = last
    return first
}

function routeVisibilityGrid(
    start: EdgePoint,
    end: EdgePoint,
    obstacles: Obstacle[],
    sourceNormal: EdgePoint,
    targetNormal: EdgePoint,
    stageScale: number
): EdgePoint[] | null {
    const directDistance = distance(start, end)
    const padding = Math.max(48 / stageScale, directDistance * 0.2)
    const region = {
        left: Math.min(start.x, end.x) - padding,
        top: Math.min(start.y, end.y) - padding,
        right: Math.max(start.x, end.x) + padding,
        bottom: Math.max(start.y, end.y) + padding
    }
    const nearby = obstacles
        .filter(item => item.right >= region.left && item.left <= region.right && item.bottom >= region.top && item.top <= region.bottom)
        .sort((left, right) => left.id.localeCompare(right.id))
        .slice(0, 48)
    const xs = uniqueCoordinates([start.x, end.x, ...nearby.flatMap(item => [item.left, item.right])])
    const ys = uniqueCoordinates([start.y, end.y, ...nearby.flatMap(item => [item.top, item.bottom])])
    const cellCount = xs.length * ys.length
    if (cellCount > 12000) return null

    const isValid = new Uint8Array(cellCount)
    for (let yIndex = 0; yIndex < ys.length; yIndex += 1) {
        for (let xIndex = 0; xIndex < xs.length; xIndex += 1) {
            const point = { x: xs[xIndex]!, y: ys[yIndex]! }
            isValid[yIndex * xs.length + xIndex] = nearby.some(item => pointInsideRect(point, item)) ? 0 : 1
        }
    }

    const startX = nearestCoordinateIndex(xs, start.x)
    const startY = nearestCoordinateIndex(ys, start.y)
    const endX = nearestCoordinateIndex(xs, end.x)
    const endY = nearestCoordinateIndex(ys, end.y)
    const startIndex = startY * xs.length + startX
    const endIndex = endY * xs.length + endX
    if (!isValid[startIndex] || !isValid[endIndex]) return null

    const stateCount = cellCount * 2 + 1
    const startState = cellCount * 2
    const best = new Float64Array(stateCount)
    best.fill(Number.POSITIVE_INFINITY)
    const previous = new Int32Array(stateCount)
    previous.fill(-1)
    best[startState] = 0
    let order = 0
    const queue: QueueEntry[] = []
    pushQueue(queue, { state: startState, index: startIndex, direction: 2, cost: 0, priority: 0, order: order++ })
    const preferredStart = Math.abs(sourceNormal.x) >= Math.abs(sourceNormal.y) ? 0 : 1
    const preferredEnd = Math.abs(targetNormal.x) >= Math.abs(targetNormal.y) ? 0 : 1
    let finalState = -1
    let finalCost = Number.POSITIVE_INFINITY

    while (queue.length) {
        const current = popQueue(queue)!
        if (current.priority >= finalCost) break
        if (current.cost !== best[current.state]) continue
        if (current.index === endIndex) {
            const tailPenalty = current.direction === preferredEnd ? 0 : 12
            if (current.cost + tailPenalty < finalCost) {
                finalState = current.state
                finalCost = current.cost + tailPenalty
            }
        }

        const xIndex = current.index % xs.length
        const yIndex = Math.floor(current.index / xs.length)
        const neighbors = [
            { x: xIndex - 1, y: yIndex, direction: 0 },
            { x: xIndex + 1, y: yIndex, direction: 0 },
            { x: xIndex, y: yIndex - 1, direction: 1 },
            { x: xIndex, y: yIndex + 1, direction: 1 }
        ]
        for (const neighbor of neighbors) {
            if (neighbor.x < 0 || neighbor.x >= xs.length || neighbor.y < 0 || neighbor.y >= ys.length) continue
            const nextIndex = neighbor.y * xs.length + neighbor.x
            if (!isValid[nextIndex]) continue
            const currentPoint = { x: xs[xIndex]!, y: ys[yIndex]! }
            const nextPoint = { x: xs[neighbor.x]!, y: ys[neighbor.y]! }
            if (nearby.some(item => segmentIntersectsRect(currentPoint, nextPoint, item))) continue

            const segmentCost = distance(currentPoint, nextPoint)
            const turnCost = current.direction !== 2 && current.direction !== neighbor.direction ? 8 : 0
            const startCost = current.direction === 2 && neighbor.direction !== preferredStart ? 12 : 0
            const nextCost = current.cost + segmentCost + turnCost + startCost
            const nextState = nextIndex * 2 + neighbor.direction
            if (nextCost >= best[nextState]!) continue
            best[nextState] = nextCost
            previous[nextState] = current.state
            const heuristic = Math.abs(end.x - nextPoint.x) + Math.abs(end.y - nextPoint.y)
            pushQueue(queue, {
                state: nextState,
                index: nextIndex,
                direction: neighbor.direction,
                cost: nextCost,
                priority: nextCost + heuristic,
                order: order++
            })
        }
    }

    if (finalState < 0) return null
    const points: EdgePoint[] = []
    let state = finalState
    while (state !== startState && state >= 0) {
        const index = Math.floor(state / 2)
        points.push({ x: xs[index % xs.length]!, y: ys[Math.floor(index / xs.length)]! })
        state = previous[state]!
    }
    points.push(start)
    return simplifyPolyline(points.reverse())
}

function chooseUnobstructedOrthogonalPath(
    start: EdgePoint,
    end: EdgePoint,
    obstacles: Obstacle[],
    sourceNormal: EdgePoint,
    targetNormal: EdgePoint,
    laneOffset: number
): EdgePoint[] | null {
    const isMostlyHorizontal = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y)
    const candidates = laneOffset !== 0
        ? [isMostlyHorizontal
            ? simplifyPolyline([start, { x: start.x, y: (start.y + end.y) / 2 + laneOffset }, { x: end.x, y: (start.y + end.y) / 2 + laneOffset }, end])
            : simplifyPolyline([start, { x: (start.x + end.x) / 2 + laneOffset, y: start.y }, { x: (start.x + end.x) / 2 + laneOffset, y: end.y }, end])]
        : [
            simplifyPolyline([start, { x: (start.x + end.x) / 2, y: start.y }, { x: (start.x + end.x) / 2, y: end.y }, end]),
            simplifyPolyline([start, { x: start.x, y: (start.y + end.y) / 2 }, { x: end.x, y: (start.y + end.y) / 2 }, end])
        ]
    const unobstructed = candidates.filter(points => !pathIntersectsObstacles(points, obstacles))
    if (!unobstructed.length) return null

    const firstAxis = Math.abs(sourceNormal.x) >= Math.abs(sourceNormal.y) ? 0 : 1
    const lastAxis = Math.abs(targetNormal.x) >= Math.abs(targetNormal.y) ? 0 : 1
    const score = (points: EdgePoint[]) => {
        if (points.length < 2) return 0
        let length = 0
        for (let index = 1; index < points.length; index += 1) length += distance(points[index - 1]!, points[index]!)
        const first = points[1]!
        const last = points[points.length - 2]!
        const actualFirstAxis = Math.abs(first.x - points[0]!.x) >= Math.abs(first.y - points[0]!.y) ? 0 : 1
        const actualLastAxis = Math.abs(end.x - last.x) >= Math.abs(end.y - last.y) ? 0 : 1
        return length + (actualFirstAxis === firstAxis ? 0 : 10) + (actualLastAxis === lastAxis ? 0 : 10)
    }
    return unobstructed.sort((left, right) => score(left) - score(right))[0]!
}

function fallbackDogleg(start: EdgePoint, end: EdgePoint, laneOffset: number): EdgePoint[] {
    const middleX = (start.x + end.x) / 2 + laneOffset
    return simplifyPolyline([start, { x: middleX, y: start.y }, { x: middleX, y: end.y }, end])
}

function routedOrthogonalPath(
    start: EdgePoint,
    end: EdgePoint,
    obstacles: Obstacle[],
    sourceNormal: EdgePoint,
    targetNormal: EdgePoint,
    stageScale: number,
    laneOffset: number
): { points: EdgePoint[]; usedFallback: boolean } {
    const simple = chooseUnobstructedOrthogonalPath(start, end, obstacles, sourceNormal, targetNormal, laneOffset)
    if (simple) return { points: simple, usedFallback: false }

    const gridRoute = routeVisibilityGrid(start, end, obstacles, sourceNormal, targetNormal, stageScale)
    if (gridRoute && !pathIntersectsObstacles(gridRoute, obstacles)) return { points: gridRoute, usedFallback: false }
    return { points: fallbackDogleg(start, end, laneOffset), usedFallback: true }
}

function roundedPolylinePath(points: EdgePoint[], radius: number): { path: string; samples: EdgePoint[] } {
    if (points.length < 2) return { path: points.length ? `M ${points[0]!.x} ${points[0]!.y}` : '', samples: points }
    const commands = [`M ${points[0]!.x} ${points[0]!.y}`]
    const samples = [points[0]!]
    let current = points[0]!

    for (let index = 1; index < points.length - 1; index += 1) {
        const previous = points[index - 1]!
        const corner = points[index]!
        const next = points[index + 1]!
        const incomingLength = distance(previous, corner)
        const outgoingLength = distance(corner, next)
        const cornerRadius = Math.min(radius, incomingLength / 2, outgoingLength / 2)
        if (cornerRadius <= 0.001) {
            commands.push(`L ${corner.x} ${corner.y}`)
            samples.push(corner)
            current = corner
            continue
        }
        const before = {
            x: corner.x + (previous.x - corner.x) / incomingLength * cornerRadius,
            y: corner.y + (previous.y - corner.y) / incomingLength * cornerRadius
        }
        const after = {
            x: corner.x + (next.x - corner.x) / outgoingLength * cornerRadius,
            y: corner.y + (next.y - corner.y) / outgoingLength * cornerRadius
        }
        if (distance(current, before) > 0.001) {
            commands.push(`L ${before.x} ${before.y}`)
            samples.push(before)
        }
        commands.push(`Q ${corner.x} ${corner.y} ${after.x} ${after.y}`)
        for (let sampleIndex = 1; sampleIndex <= 8; sampleIndex += 1) {
            const t = sampleIndex / 8
            const inverse = 1 - t
            samples.push({
                x: inverse ** 2 * before.x + 2 * inverse * t * corner.x + t ** 2 * after.x,
                y: inverse ** 2 * before.y + 2 * inverse * t * corner.y + t ** 2 * after.y
            })
        }
        current = after
    }

    const last = points[points.length - 1]!
    commands.push(`L ${last.x} ${last.y}`)
    samples.push(last)
    return { path: commands.join(' '), samples }
}

function tangentAtStart(points: EdgePoint[]): EdgePoint {
    for (let index = 1; index < points.length; index += 1) {
        const tangent = normalize({ x: points[index]!.x - points[0]!.x, y: points[index]!.y - points[0]!.y })
        if (distance(points[index]!, points[0]!) > 0.001) return tangent
    }
    return { x: 1, y: 0 }
}

function tangentAtEnd(points: EdgePoint[]): EdgePoint {
    const end = points[points.length - 1]!
    for (let index = points.length - 2; index >= 0; index -= 1) {
        if (distance(points[index]!, end) > 0.001) return normalize({ x: end.x - points[index]!.x, y: end.y - points[index]!.y })
    }
    return { x: 1, y: 0 }
}

function pointAlongPath(points: EdgePoint[], position: number): EdgePoint {
    if (points.length === 0) return { x: 0, y: 0 }
    if (points.length === 1) return points[0]!
    const lengths: number[] = []
    let total = 0
    for (let index = 1; index < points.length; index += 1) {
        const segment = distance(points[index - 1]!, points[index]!)
        lengths.push(segment)
        total += segment
    }
    if (total < 0.001) return points[0]!
    let remaining = total * Math.max(0, Math.min(1, position))
    for (let index = 0; index < lengths.length; index += 1) {
        const length = lengths[index]!
        if (remaining <= length || index === lengths.length - 1) {
            const ratio = length < 0.001 ? 0 : remaining / length
            const start = points[index]!
            const end = points[index + 1]!
            return { x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio }
        }
        remaining -= length
    }
    return points[points.length - 1]!
}

function createResult(
    path: string,
    samples: EdgePoint[],
    startPoint: EdgePoint,
    endPoint: EdgePoint,
    usedObstacleRoute: boolean,
    usedFallback: boolean,
    startTangent?: EdgePoint,
    endTangent?: EdgePoint,
    labelPosition = 0.5
): EdgeRouteGeometry {
    return {
        path,
        startPoint,
        endPoint,
        startTangent: startTangent || tangentAtStart(samples),
        endTangent: endTangent || tangentAtEnd(samples),
        labelPoint: pointAlongPath(samples, labelPosition),
        sampledPoints: samples,
        usedObstacleRoute,
        usedFallback
    }
}

export function createCanvasEdgeRouter(nodes: RoutedEdgeNode[], edges: RoutedEdgeRecord[], scale = 1) {
    const stageScale = Math.max(scale, 0.01)
    const padding = Math.max(12 / stageScale, 8)
    const byId = new Map(nodes.map(node => [node.id, node]))
    const bounds = nodes.map(node => ({ ...nodeBounds(node, padding), id: node.id }))
    const groups = new Map<string, string[]>()
    const lanes = new Map<string, { offset: number; extra: number }>()
    for (const edge of edges) {
        const pair = [edge.sourceId, edge.targetId].sort().join('\u0000')
        const group = groups.get(pair) || []
        group.push(edge.id)
        groups.set(pair, group)
    }
    for (const group of groups.values()) {
        if (group.length < 2) continue
        group.sort().forEach((id, index) => lanes.set(id, {
            offset: (index - (group.length - 1) / 2) * 14 / stageScale,
            extra: index * 12 / stageScale
        }))
    }

    return (edge: RoutedEdgeRecord): EdgeRouteGeometry | null => {
        const source = byId.get(edge.sourceId)
        const target = byId.get(edge.targetId)
        if (!source || !target) return null
        const lane = lanes.get(edge.id)
        const extra = lane?.extra ?? 0
        const obstacles = bounds.filter(item => item.id !== source.id && item.id !== target.id)
        const spaced = extra ? obstacles.map(item => ({
            id: item.id, left: item.left - extra, right: item.right + extra, top: item.top - extra, bottom: item.bottom + extra
        })) : obstacles
        const route = routeCanvasEdge(edge, source, target, spaced, stageScale, padding + extra, lane?.offset ?? 0)
        return route.usedFallback && extra ? routeCanvasEdge(edge, source, target, obstacles, stageScale, padding, lane!.offset) : route
    }
}

function routeCanvasEdge(
    edge: RoutedEdgeRecord, sourceNode: RoutedEdgeNode, targetNode: RoutedEdgeNode,
    obstacles: Obstacle[], stageScale: number, padding: number, laneOffset: number
): EdgeRouteGeometry {
    const loop = sourceNode.id === targetNode.id
    const sourceAnchor = loop && !CARDINAL_DIRECTIONS[edge.sourceAnchor || ''] ? 'right' : edge.sourceAnchor || 'auto'
    const targetAnchor = loop && !CARDINAL_DIRECTIONS[edge.targetAnchor || ''] ? (sourceAnchor === 'top' ? 'right' : 'top') : edge.targetAnchor || 'auto'
    const start = getAnchorPoint(sourceNode, sourceAnchor, targetNode, { inset: 2 / stageScale })
    const end = getAnchorPoint(targetNode, targetAnchor, sourceNode, { inset: 2 / stageScale })
    const sourceNormal = anchorNormal(sourceNode, sourceAnchor, start)
    const targetNormal = anchorNormal(targetNode, targetAnchor, end)
    const type = edge.type || 'bezier'
    const facing = !loop && (end.x - start.x) * sourceNormal.x + (end.y - start.y) * sourceNormal.y > 0
        && (start.x - end.x) * targetNormal.x + (start.y - end.y) * targetNormal.y > 0

    if (type === 'bezier' && laneOffset === 0 && facing) {
        const curve = bezierPath(start, end, sourceNormal, targetNormal)
        if (!pathIntersectsObstacles(curve.samples, obstacles)) {
            const path = `M ${start.x} ${start.y} C ${curve.firstControl.x} ${curve.firstControl.y}, ${curve.secondControl.x} ${curve.secondControl.y}, ${end.x} ${end.y}`
            const startTangent = normalize({ x: curve.firstControl.x - start.x, y: curve.firstControl.y - start.y })
            const endTangent = normalize({ x: end.x - curve.secondControl.x, y: end.y - curve.secondControl.y })
            return createResult(path, curve.samples, start, end, false, false, startTangent, endTangent, edge.labelPosition)
        }
    }

    if (type === 'straight' && laneOffset === 0 && facing && !pathIntersectsObstacles([start, end], obstacles)) {
        return createResult(`M ${start.x} ${start.y} L ${end.x} ${end.y}`, [start, end], start, end, false, false, undefined, undefined, edge.labelPosition)
    }

    const clearance = loop ? padding + 20 / stageScale : Math.min(Math.max(20 / stageScale, 12), distance(start, end) * 0.4)
    const endpointPadding = loop ? clearance - 2 / stageScale : Math.min(padding, clearance * 0.7)
    const sourceBounds = { ...nodeBounds(sourceNode, endpointPadding), id: sourceNode.id }
    const targetBounds = { ...nodeBounds(targetNode, endpointPadding), id: targetNode.id }
    const startStub = exitPoint(start, sourceNormal, sourceBounds, clearance)
    const endStub = exitPoint(end, targetNormal, targetBounds, clearance)
    const routingObstacles = loop ? [sourceBounds, ...obstacles] : [sourceBounds, targetBounds, ...obstacles]
    let route = routedOrthogonalPath(startStub, endStub, routingObstacles, sourceNormal, targetNormal, stageScale, loop ? 0 : laneOffset)
    if (loop && sourceAnchor === targetAnchor) {
        const tangent = { x: -sourceNormal.y, y: sourceNormal.x }
        const outer = add(startStub, sourceNormal, clearance)
        const candidates = [clearance, -clearance].map(offset => [startStub, outer, add(outer, tangent, offset), add(startStub, tangent, offset), startStub])
        const open = candidates.find(points => !pathIntersectsObstacles(points, obstacles))
        route = { points: open || candidates[0]!, usedFallback: !open }
    }
    if (!route.usedFallback && pathIntersectsObstacles([start, ...route.points, end], obstacles)) {
        route = { points: fallbackDogleg(startStub, endStub, laneOffset), usedFallback: true }
    }
    const points = simplifyPolyline([start, ...route.points, end])
    const rounded = roundedPolylinePath(points, (type === 'bezier' ? 24 : 10) / stageScale)
    return createResult(
        rounded.path,
        rounded.samples,
        start,
        end,
        true,
        route.usedFallback,
        tangentAtStart(rounded.samples),
        tangentAtEnd(rounded.samples),
        edge.labelPosition
    )
}
