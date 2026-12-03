import assert from 'node:assert/strict'
import { findMindmapCanvasPosition, getCanvasWorldCenter } from '../src/utils/mindmapCanvasPlacement.ts'

const nodes = [
    { id: 'parent', x: 100, y: 80, width: 180, height: 120 },
    { id: 'right-neighbor', x: 312, y: 80, width: 180, height: 120 },
    { id: 'lower-right-neighbor', x: 312, y: 232, width: 180, height: 120 }
]

const childPosition = findMindmapCanvasPosition(
    { x: 312, y: 80 },
    nodes,
    { width: 180, height: 120 },
    32
)
assert.deepEqual(childPosition, { x: 524, y: 80 }, 'A child should take the nearest collision-free neighbor slot')

const rootPosition = findMindmapCanvasPosition(
    { x: 420, y: 300 },
    nodes,
    { width: 180, height: 120 },
    32
)
assert.deepEqual(rootPosition, { x: 632, y: 300 }, 'A root should use the nearest free position from the viewport center')

const crowded = Array.from({ length: 16 }, (_, index) => ({
    id: `node-${index}`,
    x: 400 + (index % 4) * 212,
    y: 280 + Math.floor(index / 4) * 152,
    width: 180,
    height: 120
}))
const crowdedPosition = findMindmapCanvasPosition({ x: 400, y: 280 }, crowded)
assert.ok(crowded.every(node => {
    return crowdedPosition.x + 180 + 32 <= node.x ||
        node.x + node.width + 32 <= crowdedPosition.x ||
        crowdedPosition.y + 120 + 32 <= node.y ||
        node.y + node.height + 32 <= crowdedPosition.y
}), 'Placement must escape a dense block without moving existing nodes')
assert.deepEqual(
    getCanvasWorldCenter({ width: 1000, height: 700 }, { x: -200, y: -50, scale: 2 }),
    { x: 350, y: 200 },
    'Canvas viewport center must be converted from screen coordinates to world coordinates'
)

console.log('MindMap Canvas placement checks passed (4 cases).')
