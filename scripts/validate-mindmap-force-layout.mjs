import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
import { getMindmapChildSeed } from '../src/features/mindmap/childSeeding.ts'

const enginePath = new URL('../src/features/mindmap/ForceDirectedEngine.ts', import.meta.url)
const typesPath = new URL('../src/features/mindmap/types.ts', import.meta.url)
const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
const typesSource = await readFile(typesPath, 'utf8')
const typesJs = ts.transpileModule(typesSource, { compilerOptions }).outputText
const typesUrl = `data:text/javascript;base64,${Buffer.from(typesJs).toString('base64')}`
const engineSource = await readFile(enginePath, 'utf8')
const engineJs = ts.transpileModule(engineSource, { compilerOptions }).outputText
  .replace(/from\s+["']\.\/types["']/, `from "${typesUrl}"`)
const engineUrl = `data:text/javascript;base64,${Buffer.from(engineJs).toString('base64')}`
const { ForceDirectedEngine } = await import(engineUrl)

const callbacks = new Map()
let nextFrameId = 1
let now = 0
globalThis.requestAnimationFrame = (callback) => {
  const id = nextFrameId++
  callbacks.set(id, callback)
  return id
}
globalThis.cancelAnimationFrame = (id) => callbacks.delete(id)

function advanceFrames(count) {
  let advanced = 0
  for (let index = 0; index < count; index += 1) {
    const next = callbacks.entries().next().value
    if (!next) break
    const [id, callback] = next
    callbacks.delete(id)
    now += 16.667
    callback(now)
    advanced += 1
  }
  return advanced
}

function circleTargets(ids, centerX, centerY, radius) {
  return new Map(ids.map((id, index) => {
    const angle = -Math.PI / 2 + (index / ids.length) * Math.PI * 2
    return [id, {
      x: centerX + Math.cos(angle) * radius,
      y: centerY + Math.sin(angle) * radius,
    }]
  }))
}

const engine = new ForceDirectedEngine([
  { id: 'left', label: 'Left', x: -360, y: -100, level: 0, group: 'default' },
  { id: 'right', label: 'Right', x: 360, y: 100, level: 1, group: 'default' },
], [], { gravity: 0, repulsion: 20, alphaDecay: 0.986, damping: 0.82 })

try {
  const initial = engine.getNodes()
  const initialError = initial.reduce((sum, node) => sum + Math.hypot(220 - node.x, 80 - node.y), 0)
  engine.setLayoutTargets(new Map([
    ['left', { x: 220, y: 80 }],
    ['right', { x: 220, y: 80 }],
  ]), 0.0035)
  advanceFrames(220)

  const arranged = engine.getNodes()
  const arrangedError = arranged.reduce((sum, node) => sum + Math.hypot(220 - node.x, 80 - node.y), 0)
  assert.ok(arrangedError < initialError, 'layout springs physically pull nodes toward their local targets')

  engine.setLayoutTargets(null)
  assert.deepEqual(engine.getNodes().map(({ id, x, y }) => ({ id, x, y })),
    arranged.map(({ id, x, y }) => ({ id, x, y })),
    'removing temporary layout targets does not restore an old position snapshot')
  engine.pause()

  const ringIds = Array.from({ length: 10 }, (_, index) => `ring-${index}`)
  const ringEngine = new ForceDirectedEngine(ringIds.map((id, index) => ({
    id,
    label: id,
    x: (index % 2 === 0 ? -1 : 1) * (80 + index * 9),
    y: (index - 5) * 32,
    level: index === 0 ? 0 : 1,
    group: 'default',
  })), [], { gravity: 0, repulsion: 28, alphaDecay: 0.986, damping: 0.82 })
  try {
    const targets = circleTargets(ringIds, 120, -40, 230)
    ringEngine.setLayoutTargets(targets, 0.03, 0.25)
    const ringFrames = advanceFrames(180)
    assert.ok(ringFrames < 180, `ring target animation settles early (used ${ringFrames} frames)`)
    assert.equal(callbacks.size, 0, 'ring target simulation settles and stops scheduling frames')

    const ringNodes = new Map(ringEngine.getNodes().map((node) => [node.id, node]))
    targets.forEach((target, id) => {
      const node = ringNodes.get(id)
      assert.ok(node, `ring node ${id} remains in the simulation`)
      assert.ok(Math.hypot(node.x - target.x, node.y - target.y) <= 1.25,
        `ring node ${id} reaches its own target`)
      assert.ok(Math.hypot(node.vx, node.vy) <= 0.001,
        `ring node ${id} stops moving after reaching its target`)
    })

    const settled = ringEngine.getNodes().map(({ id, x, y }) => ({ id, x, y }))
    advanceFrames(20)
    assert.deepEqual(ringEngine.getNodes().map(({ id, x, y }) => ({ id, x, y })), settled,
      'settled ring nodes remain stable without a transform-animation chase')

    ringEngine.setLayoutTargets(null)
    assert.deepEqual(ringEngine.getNodes().map(({ id, x, y }) => ({ id, x, y })), settled,
      'clearing ring targets keeps the current positions instead of restoring a snapshot')
    assert.ok(callbacks.size > 0, 'removing the temporary ring layout reheats normal force physics')
  } finally {
    ringEngine.destroy()
  }

  const parentSeed = { x: 120, y: -75, level: 0 }
  const childSeeds = [0, 1, 2, 8].map((siblingIndex) => getMindmapChildSeed(parentSeed, siblingIndex))
  assert.equal(new Set(childSeeds.map(({ x, y }) => `${x},${y}`)).size, childSeeds.length,
    'each sibling index receives a different initial child position')
  assert.ok(Math.abs(Math.hypot(childSeeds[0].x - parentSeed.x, childSeeds[0].y - parentSeed.y) - 176) < 0.001,
    'first-level child starts at a reasonable parent-link distance')
  assert.ok(Math.abs(Math.hypot(childSeeds[3].x - parentSeed.x, childSeeds[3].y - parentSeed.y) - 216) < 0.001,
    'additional siblings use a farther seed ring instead of overlapping')

  const topologyEngine = new ForceDirectedEngine([], [], { gravity: 20, repulsion: 0, alphaDecay: 0.986, damping: 0.82 })
  try {
    assert.equal(callbacks.size, 0, 'empty topology does not schedule a force frame')
    topologyEngine.setData([
      { id: 'topology-root', label: 'Root', x: 360, y: 0, level: 0, group: 'default' },
    ], [])
    assert.ok(callbacks.size > 0, 'adding the first node to an active force engine schedules a frame immediately')
    advanceFrames(1)
    const beforeTopologyChange = topologyEngine.getNodes().find(({ id }) => id === 'topology-root')
    assert.ok(beforeTopologyChange && Math.hypot(beforeTopologyChange.vx, beforeTopologyChange.vy) > 0,
      'the active simulation gives existing nodes velocity before a topology update')
    topologyEngine.setData([
      { id: 'topology-root', label: 'Root', x: 360, y: 0, level: 0, group: 'default' },
      { id: 'topology-child', label: 'Child', x: 536, y: 0, level: 1, group: 'default' },
    ], [{ id: 'topology-edge', source: 'topology-root', target: 'topology-child', kind: 'hierarchy' }])
    const afterTopologyChange = topologyEngine.getNodes().find(({ id }) => id === 'topology-root')
    assert.deepEqual(
      { vx: afterTopologyChange?.vx, vy: afterTopologyChange?.vy },
      { vx: beforeTopologyChange?.vx, vy: beforeTopologyChange?.vy },
      'topology changes preserve existing node velocities instead of resetting the force state',
    )
    assert.ok(callbacks.size > 0, 'topology changes keep the force simulation scheduled')
  } finally {
    topologyEngine.destroy()
  }

  const gravityEngine = new ForceDirectedEngine([
    { id: 'gravity-root', label: 'Root', x: 500, y: 0, level: 0, group: 'default' },
  ], [], { gravity: 20, repulsion: 0, alphaDecay: 0.986, damping: 0.82 })
  try {
    gravityEngine.reheat(0.8)
    advanceFrames(45)
    const gravityNode = gravityEngine.getNodes()[0]
    assert.ok(gravityNode && Math.hypot(gravityNode.x, gravityNode.y) < 500,
      'the existing gravity setting pulls a root node toward the world center')
  } finally {
    gravityEngine.destroy()
  }

  const canvasSource = await readFile(new URL('../src/features/mindmap/MindmapCanvas.vue', import.meta.url), 'utf8')
  assert.match(canvasSource, /getMindmapChildSeed\(parent, siblingIndex\)/,
    'interactive child creation uses the per-parent child seed helper')
  assert.equal((canvasSource.match(/emit\('add-child'/g) ?? []).length, 1,
    'all child creation interactions share a single seeded emission path')

  console.log('Mind Map force layout validation passed: ring targets settle; child seeds separate siblings; topology changes reheat while retaining velocity; center gravity pulls inward.')
} finally {
  engine.destroy()
  callbacks.clear()
  delete globalThis.requestAnimationFrame
  delete globalThis.cancelAnimationFrame
}
