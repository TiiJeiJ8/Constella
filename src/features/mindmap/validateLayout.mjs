import assert from 'node:assert/strict'
import { layoutMindmapCircular } from './circularLayout.ts'
import { getNodeRadius, getRelationLineEndpoints } from './geometry.ts'

const node = (id, level = 1) => ({ id, label: `Node ${id}`, x: 0, y: 0, level, group: 'default' })
const nodes = [node('root', 0), node('branch-a'), node('leaf-a'), node('branch-b'), node('island')]
const links = [
  { id: 'a', source: 'root', target: 'branch-a', kind: 'hierarchy' },
  { id: 'b', source: 'branch-a', target: 'leaf-a', kind: 'hierarchy' },
  { id: 'c', source: 'root', target: 'branch-b', kind: 'hierarchy' },
  { id: 'd', source: 'leaf-a', target: 'root', kind: 'reference' },
]

const first = layoutMindmapCircular(nodes, links, { width: 1100, height: 750, anchorId: 'branch-a' })
const repeat = layoutMindmapCircular(nodes, links, { width: 1100, height: 750, anchorId: 'branch-a' })
assert.equal(first.size, nodes.length, 'keeps the root, isolated node, and all linked nodes')
assert.deepEqual([...first.entries()], [...repeat.entries()], 'returns a stable layout for the same graph')
assert.equal(first.get('root')?.x, repeat.get('root')?.x)
assert.notDeepEqual(first.get('branch-a'), first.get('leaf-a'), 'assigns distinct positions')

const denseNodes = Array.from({ length: 150 }, (_, index) => node(`n-${String(index).padStart(3, '0')}`, index === 0 ? 0 : 1))
const denseLinks = denseNodes.slice(1).map((item, index) => ({
  id: `e-${index}`,
  source: denseNodes[index]?.id ?? '',
  target: item.id,
  kind: 'hierarchy',
}))
const dense = layoutMindmapCircular(denseNodes, denseLinks, { width: 1100, height: 750 })
assert.equal(dense.size, denseNodes.length, 'dense layout keeps every node')
const radii = [...dense.values()].map((point) => Math.hypot(point.x, point.y))
assert.ok(new Set(radii.map((radius) => Math.round(radius))).size > 1, 'dense graph expands to multiple rings')
assert.ok([...dense.values()].every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)))

const visibleCenter = { x: 520, y: -180 }
const bounded = layoutMindmapCircular(denseNodes, denseLinks, {
  width: 720,
  height: 520,
  center: visibleCenter,
  measureNode: () => 48,
})
const visibleRadiusLimit = 520 / 2 - (48 * 0.58 + 24)
assert.ok([...bounded.values()].every((point) => Math.hypot(point.x - visibleCenter.x, point.y - visibleCenter.y) <= visibleRadiusLimit + 0.001),
  'dense circular layouts stay inside a fixed radius around the current viewport center')
assert.ok([...bounded.values()].every((point) => point.x > visibleCenter.x - visibleRadiusLimit && point.x < visibleCenter.x + visibleRadiusLimit),
  'layout positions are based on the supplied viewport center, not the graph origin')

const parent = { ...node('parent', 0), x: 0, y: 0 }
const child = { ...node('child', 1), x: 100, y: 0 }
const relationLine = getRelationLineEndpoints(parent, child)
assert.ok(relationLine.x1 > getNodeRadius(parent), 'relation strokes begin outside the parent node circle')
assert.ok(child.x - relationLine.x2 > getNodeRadius(child) + 2, 'arrow tip ends outside the child node circle so it remains visible above the node fill')
assert.ok(relationLine.x1 < relationLine.x2, 'directed relationship segment keeps its source-to-target direction')
const coincidentLine = getRelationLineEndpoints(parent, parent)
assert.ok(Object.values(coincidentLine).every(Number.isFinite), 'overlapping relationship endpoints remain finite until the force field separates nodes')

console.log('Mindmap layout validation passed: components, cycles, stable ordering, and dense multi-ring layout.')
