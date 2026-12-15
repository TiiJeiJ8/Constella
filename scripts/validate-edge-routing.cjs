const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

require.extensions['.ts'] = (module, filename) => {
    const source = fs.readFileSync(filename, 'utf8')
    const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText
    module._compile(compiled, filename)
}

const { createCanvasEdgeRouter } = require('../src/utils/edgeRouting.ts')
const { getAnchorPoint } = require('../src/utils/edgeAnchors.ts')

function routeCanvasEdge({ edge, sourceNode, targetNode, nodes = [sourceNode, targetNode], edges = [edge], stageScale }) {
    return createCanvasEdgeRouter(nodes, edges, stageScale)(edge)
}

function node(id, x, y, width = 80, height = 50) {
    return { id, x, y, width, height }
}

function distance(left, right) {
    return Math.hypot(right.x - left.x, right.y - left.y)
}

function pathPointAt(points, position) {
    const lengths = points.slice(1).map((point, index) => distance(points[index], point))
    const total = lengths.reduce((sum, length) => sum + length, 0)
    let remaining = total * position
    for (let index = 0; index < lengths.length; index += 1) {
        const length = lengths[index]
        if (remaining <= length || index === lengths.length - 1) {
            const ratio = length ? remaining / length : 0
            return {
                x: points[index].x + (points[index + 1].x - points[index].x) * ratio,
                y: points[index].y + (points[index + 1].y - points[index].y) * ratio
            }
        }
        remaining -= length
    }
    return points.at(-1)
}

function segmentIntersectsRect(start, end, rect) {
    const dx = end.x - start.x
    const dy = end.y - start.y
    let minimum = 0
    let maximum = 1
    const clip = (p, q) => {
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
    const x = start.x + dx * middle
    const y = start.y + dy * middle
    return x > rect.left + 0.001 && x < rect.right - 0.001
        && y > rect.top + 0.001 && y < rect.bottom - 0.001
}

function pathIntersectsRect(points, rect) {
    return points.slice(1).some((point, index) => segmentIntersectsRect(points[index], point, rect))
}

function edge(id, sourceId, targetId, type = 'bezier', extra = {}) {
    return { id, sourceId, targetId, type, ...extra }
}

const source = node('source', 0, 100)
const target = node('target', 300, 100)
for (const type of ['straight', 'bezier', 'step']) {
    const reversed = routeCanvasEdge({
        sourceNode: source, targetNode: target,
        edge: edge('away', source.id, target.id, type, { sourceAnchor: 'left', targetAnchor: 'right' })
    })
    assert.equal(reversed.usedFallback, false, `${type}: both endpoints have room to turn`)
    assert.equal(pathIntersectsRect(reversed.sampledPoints, { left: 3, top: 103, right: 77, bottom: 147 }), false, `${type}: does not run through its source`)
    assert.equal(pathIntersectsRect(reversed.sampledPoints, { left: 303, top: 103, right: 377, bottom: 147 }), false, `${type}: does not run through its target`)
    assert.equal(reversed.startTangent.x, -1)
    assert.equal(reversed.endTangent.x, -1)
}
const upper = node('upper', 49, 36, 182, 122)
const lower = node('lower', 72, 399, 182, 122)
const vertical = routeCanvasEdge({ edge: edge('vertical', upper.id, lower.id), sourceNode: upper, targetNode: lower })
assert.match(vertical.path, / C /)
assert.equal(vertical.startTangent.y, 1, 'leave the bottom face vertically')
assert.equal(vertical.endTangent.y, 1, 'enter the top face vertically')
assert.ok(vertical.sampledPoints.every(point => point.x >= vertical.startPoint.x && point.x <= vertical.endPoint.x), 'no sideways overshoot on a nearly vertical curve')
const obstacle = node('obstacle', 140, 40, 80, 170)
const routedAroundObstacle = routeCanvasEdge({
    edge: edge('around', 'source', 'target'),
    sourceNode: source,
    targetNode: target,
    nodes: [source, target, obstacle]
})
assert.equal(routedAroundObstacle.usedObstacleRoute, true, 'reroutes a curve that would pass through a node')
assert.equal(routedAroundObstacle.usedFallback, false, 'finds a deterministic obstacle route when space is available')
assert.equal(pathIntersectsRect(routedAroundObstacle.sampledPoints, {
    left: obstacle.x, top: obstacle.y, right: obstacle.x + obstacle.width, bottom: obstacle.y + obstacle.height
}), false, 'the routed path clears the intervening node')

const diagonalSource = node('diagonal-source', 10, 20)
const diagonalTarget = node('diagonal-target', 260, 170)
const diagonalEdge = edge('diagonal', diagonalSource.id, diagonalTarget.id, 'bezier')
const diagonal = routeCanvasEdge({ edge: diagonalEdge, sourceNode: diagonalSource, targetNode: diagonalTarget })
const expectedStart = getAnchorPoint(diagonalSource, 'auto', diagonalTarget, { inset: 2 })
const expectedEnd = getAnchorPoint(diagonalTarget, 'auto', diagonalSource, { inset: 2 })
assert.ok(distance(diagonal.startPoint, expectedStart) < 0.001, 'uses the resolved shape anchor as the start')
assert.ok(distance(diagonal.endPoint, expectedEnd) < 0.001, 'uses the resolved shape anchor as the end')
assert.ok(Math.abs(distance({ x: 0, y: 0 }, diagonal.startTangent) - 1) < 0.001, 'normalizes the true curve start tangent')
assert.ok(Math.abs(distance({ x: 0, y: 0 }, diagonal.endTangent) - 1) < 0.001, 'normalizes the true curve end tangent')
const startSegment = { x: diagonal.sampledPoints[1].x - diagonal.sampledPoints[0].x, y: diagonal.sampledPoints[1].y - diagonal.sampledPoints[0].y }
const endSegment = { x: diagonal.sampledPoints.at(-1).x - diagonal.sampledPoints.at(-2).x, y: diagonal.sampledPoints.at(-1).y - diagonal.sampledPoints.at(-2).y }
assert.ok(startSegment.x * diagonal.startTangent.x + startSegment.y * diagonal.startTangent.y > 0, 'start arrow direction follows the outgoing path')
assert.ok(endSegment.x * diagonal.endTangent.x + endSegment.y * diagonal.endTangent.y > 0, 'end arrow direction follows the incoming path')

const stepSource = node('step-source', 0, 0)
const stepTarget = node('step-target', 250, 180)
const step = routeCanvasEdge({
    edge: edge('step', stepSource.id, stepTarget.id, 'step', { labelPosition: 0.27 }),
    sourceNode: stepSource,
    targetNode: stepTarget
})
assert.match(step.path, /Q /, 'rounds corners on orthogonal routes')
const expectedLabelPoint = pathPointAt(step.sampledPoints, 0.27)
assert.ok(distance(step.labelPoint, expectedLabelPoint) < 0.001, 'positions the label by path length')
const straight = routeCanvasEdge({
    edge: edge('straight', stepSource.id, stepTarget.id, 'straight'),
    sourceNode: stepSource,
    targetNode: stepTarget
})
assert.match(straight.path, / L /, 'retains direct straight paths when unobstructed')
assert.doesNotMatch(straight.path, / Q /, 'does not round unobstructed straight edges')

const loopNode = node('loop', 100, 100)
const loopEdge = edge('loop-edge', loopNode.id, loopNode.id, 'bezier')
const loopA = routeCanvasEdge({ edge: loopEdge, sourceNode: loopNode, targetNode: loopNode, nodes: [loopNode] })
const loopB = routeCanvasEdge({ edge: loopEdge, sourceNode: loopNode, targetNode: loopNode, nodes: [loopNode] })
assert.ok(loopA.path.includes('Q '), 'self-loops use a visible rounded loop')
assert.equal(loopA.path, loopB.path, 'self-loop routing stays deterministic')

const firstParallel = edge('parallel-a', source.id, target.id, 'bezier')
const secondParallel = edge('parallel-b', source.id, target.id, 'bezier')
const parallelEdges = [firstParallel, secondParallel]
const firstLane = routeCanvasEdge({ edge: firstParallel, sourceNode: source, targetNode: target, edges: parallelEdges })
const secondLane = routeCanvasEdge({ edge: secondParallel, sourceNode: source, targetNode: target, edges: parallelEdges })
const repeatedFirstLane = routeCanvasEdge({ edge: firstParallel, sourceNode: source, targetNode: target, edges: parallelEdges.slice().reverse() })
assert.notEqual(firstLane.path, secondLane.path, 'parallel edges receive separate lanes')
assert.equal(firstLane.path, repeatedFirstLane.path, 'parallel lane assignment does not depend on input ordering')

const blockedSource = node('blocked-source', 0, 0, 60, 60)
const blockedTarget = node('blocked-target', 350, 0, 60, 60)
const wall = node('wall', -20, -40, 500, 180)
const fallback = routeCanvasEdge({
    edge: edge('blocked', blockedSource.id, blockedTarget.id, 'step'),
    sourceNode: blockedSource,
    targetNode: blockedTarget,
    nodes: [blockedSource, blockedTarget, wall]
})
assert.equal(fallback.usedFallback, true, 'uses a deterministic fallback when the visibility grid cannot route')
assert.ok(fallback.sampledPoints.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)), 'fallback keeps all path points finite')
assert.equal(fallback.path, routeCanvasEdge({
    edge: edge('blocked', blockedSource.id, blockedTarget.id, 'step'),
    sourceNode: blockedSource,
    targetNode: blockedTarget,
    nodes: [blockedSource, blockedTarget, wall]
}).path, 'fallback path remains stable for the same input')

console.log('Canvas edge routing validation passed: obstacle clearance, tangents, labels, loops, parallel lanes and fallback.')
