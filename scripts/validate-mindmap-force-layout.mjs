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

  const tickArrayEngine = new ForceDirectedEngine([
    { id: 'tick-array', label: 'Tick array', x: 10, y: 0, level: 1, group: 'default' },
  ], [], { gravity: 0, repulsion: 0, alphaDecay: 0.95, damping: 0.82 })
  try {
    const tickArrays = []
    tickArrayEngine.onTick((currentNodes) => tickArrays.push(currentNodes))
    tickArrayEngine.reheat(0.8)
    advanceFrames(2)
    assert.ok(tickArrays.length >= 2, 'force simulation emits successive render ticks')
    assert.equal(tickArrays[0], tickArrays[1], 'animation ticks reuse the same runtime node array')
    const detachedSnapshot = tickArrayEngine.getNodes()
    detachedSnapshot[0].x = 999
    assert.notEqual(tickArrayEngine.getNode('tick-array')?.x, 999,
      'public getNodes snapshots remain detached from engine-owned runtime nodes')
    tickArrayEngine.setData([
      { id: 'tick-array', label: 'Tick array', x: 10, y: 0, level: 1, group: 'default' },
      { id: 'tick-array-added', label: 'Added', x: 25, y: 0, level: 1, group: 'default' },
    ], [])
    assert.notEqual(tickArrays.at(-1), tickArrays[0], 'topology updates replace the runtime array')
  } finally {
    tickArrayEngine.destroy()
  }

  const spatialNodes = Array.from({ length: 81 }, (_, index) => ({
    id: `spatial-${index}`, label: `Spatial ${index}`,
    x: 30 + (index % 9) * 60, y: 30 + Math.floor(index / 9) * 60,
    level: 1, group: 'default',
  }))
  const spatialEngine = new ForceDirectedEngine(spatialNodes, [], {
    gravity: 0, repulsion: 30, alphaDecay: 0.95, damping: 0.82,
  })
  const spatialCache = () => new Map([...spatialEngine.spatialGrid].flatMap(([x, row]) =>
    [...row].map(([y, bucket]) => [`${x},${y}`, bucket])))
  const assertSpatialCache = (label) => {
    const current = spatialEngine.getNodes()
    const occupied = new Map()
    current.forEach((node, index) => {
      const key = `${Math.floor(node.x / 240)},${Math.floor(node.y / 240)}`
      if (!occupied.has(key)) occupied.set(key, [])
      occupied.get(key).push(index)
      assert.ok([node.x, node.y, node.vx, node.vy].every(Number.isFinite), `${label}: finite node state`)
    })
    const cached = spatialCache()
    assert.deepEqual([...cached.keys()].sort(), [...occupied.keys()].sort(),
      `${label}: cache contains only currently occupied cells, not historically visited cells`)
    for (const [key, bucket] of cached) {
      assert.deepEqual(bucket, occupied.get(key), `${label}: ${key} has only its current node indices`)
    }
    const occupiedRows = new Set(current.map(node => Math.floor(node.x / 240)))
    assert.equal(spatialEngine.spatialGrid.size, occupiedRows.size, `${label}: empty rows are removed`)
    assert.equal(spatialEngine.activeSpatialBuckets.length, occupied.size, `${label}: only current buckets are active`)
    return cached
  }
  const assertEmptySpatialCache = (label) => {
    assert.equal(spatialEngine.spatialGrid.size, 0, `${label}: spatial rows are released`)
    assert.equal(spatialEngine.activeSpatialBuckets.length, 0, `${label}: active bucket references are released`)
  }
  try {
    // Keep all 81 nodes pinned so real force ticks build the large-graph grid
    // without drifting across a cell boundary during an identity comparison.
    for (let step = 0; step < 48; step += 1) {
      const offset = (step % 2 === 0 ? 1 : -1) * (step + 1) * 2400
      spatialEngine.movePinnedNodes(spatialNodes.map(node => ({
        id: node.id, x: node.x + offset, y: node.y - offset,
      })))
      assert.equal(advanceFrames(1), 1, 'translated large graph advances a real physics tick')
      const occupied = assertSpatialCache(`translation ${step}`)
      assert.equal(advanceFrames(1), 1, 'unchanged occupancy advances another real physics tick')
      const reused = assertSpatialCache(`stable occupancy ${step}`)
      for (const [key, bucket] of occupied) {
        assert.equal(reused.get(key), bucket, `stable occupancy ${step}: ${key} reuses its bucket array`)
      }
    }

    spatialEngine.pause()
    spatialEngine.setData(spatialNodes.slice(0, 5), [], false)
    assertEmptySpatialCache('paused topology shrinks below spatial threshold')
    spatialEngine.setData(spatialNodes, [], false)
    spatialEngine.play()
    assert.equal(advanceFrames(1), 1, 'large topology rebuilds a populated grid')
    assertSpatialCache('rebuilt large topology')
    spatialEngine.pause()
    spatialEngine.setData([], [])
    assertEmptySpatialCache('empty topology')
    spatialEngine.setData(spatialNodes, [], false)
    spatialEngine.play()
    assert.equal(advanceFrames(1), 1, 'destroy starts with a populated spatial grid')
    assertSpatialCache('before destroy')
  } finally {
    spatialEngine.destroy()
  }
  assertEmptySpatialCache('destroyed engine')

  const batchEngine = new ForceDirectedEngine([
    { id: 'batch-a', label: 'A', x: 180, y: 80, level: 1, group: 'default' },
    { id: 'batch-b', label: 'B', x: -180, y: 120, level: 1, group: 'default' },
    { id: 'batch-c', label: 'C', x: 90, y: -160, level: 1, group: 'default' },
    { id: 'batch-untouched', label: 'Untouched', x: 260, y: 160, level: 1, group: 'default' },
  ], [], { gravity: 20, repulsion: 20, alphaDecay: 0.95, damping: 0.82 })
  try {
    advanceFrames(1)
    assert.ok(batchEngine.getNodes().every(node => Math.hypot(node.vx, node.vy) > 0),
      'batch drag begins with moving nodes so velocity resets are observable')
    const untouched = batchEngine.getNode('batch-untouched')
    const ticks = [], statuses = []
    // Copy inside the callback: retained runtime references would hide any
    // partially applied group update after the method returns.
    batchEngine.onTick(nodes => ticks.push(nodes.map(node => ({ ...node }))))
    batchEngine.onStatus(status => statuses.push({ ...status }))
    const updates = [
      { id: 'batch-a', x: 210, y: 115 },
      { id: 'unknown-batch-node', x: 999, y: 999 },
      { id: 'batch-b', x: -150, y: 155 },
      { id: 'batch-c', x: 120, y: -125 },
    ]
    batchEngine.movePinnedNodes(updates)
    assert.equal(ticks.length, 1, 'one group pointer update emits one synchronous render tick')
    assert.equal(statuses.length, 1, 'one group pointer update reheats the simulation once')
    assert.equal(callbacks.size, 1, 'batch movement keeps a single scheduled force frame')
    for (const update of updates.filter(({ id }) => id !== 'unknown-batch-node')) {
      const observed = ticks[0].find(({ id }) => id === update.id)
      assert.deepEqual(
        { x: observed.x, y: observed.y, fx: observed.fx, fy: observed.fy, vx: observed.vx, vy: observed.vy },
        { x: update.x, y: update.y, fx: update.x, fy: update.y, vx: 0, vy: 0 },
        `the only render tick observes final position, pin and zero velocity for ${update.id}`,
      )
    }
    assert.deepEqual(batchEngine.getNode('batch-untouched'), untouched,
      'batch movement leaves an unselected node unchanged synchronously')
    assert.equal(batchEngine.getNodes().length, 4, 'unknown batch IDs never create runtime nodes')

    advanceFrames(1)
    for (const update of updates.filter(({ id }) => id !== 'unknown-batch-node')) {
      const pinned = batchEngine.getNode(update.id)
      assert.deepEqual({ x: pinned.x, y: pinned.y, vx: pinned.vx, vy: pinned.vy },
        { x: update.x, y: update.y, vx: 0, vy: 0 },
        `the next force frame keeps ${update.id} at its dragged position`)
    }

    batchEngine.pause()
    ticks.length = 0; statuses.length = 0
    assert.equal(callbacks.size, 0, 'pausing drains the scheduled force frame before paused drag')
    batchEngine.movePinnedNodes([])
    batchEngine.movePinnedNodes([{ id: 'unknown-batch-node', x: 1, y: 2 }])
    assert.equal(ticks.length, 0, 'empty and all-unknown batches emit no render tick')
    assert.equal(statuses.length, 0, 'empty and all-unknown batches emit no status')
    assert.equal(callbacks.size, 0, 'empty and all-unknown batches do not schedule work')

    batchEngine.movePinnedNodes([{ id: 'batch-a', x: 240, y: 140 }, { id: 'batch-b', x: -120, y: 180 }])
    assert.equal(ticks.length, 1, 'a paused group drag still renders once immediately')
    assert.equal(batchEngine.getStatus().status, 'paused', 'dragging does not enable paused physics')
    assert.equal(callbacks.size, 0, 'a paused group drag does not schedule a simulation')
    assert.deepEqual(ticks[0].filter(({ id }) => ['batch-a', 'batch-b'].includes(id)).map(({ id, x, y, fx, fy, vx, vy }) => ({ id, x, y, fx, fy, vx, vy })), [
      { id: 'batch-a', x: 240, y: 140, fx: 240, fy: 140, vx: 0, vy: 0 },
      { id: 'batch-b', x: -120, y: 180, fx: -120, fy: 180, vx: 0, vy: 0 },
    ], 'paused rendering observes both group members in their final state')
    ticks.length = 0
    batchEngine.movePinnedNode('batch-c', 150, -100)
    assert.equal(ticks.length, 1, 'the existing single-node movement API still emits one tick')
    assert.deepEqual(batchEngine.getNode('batch-c'), ticks[0].find(({ id }) => id === 'batch-c'),
      'the single-node movement API exposes the same final pinned state')
    assert.equal(callbacks.size, 0, 'the existing single-node API preserves paused scheduling')
  } finally {
    batchEngine.destroy()
  }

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

  console.log('Mind Map force layout validation passed: ring targets settle; child seeds separate siblings; spatial buckets stay bounded and reuse current occupancy; group drag updates atomically; topology changes reheat while retaining velocity; center gravity pulls inward.')
} finally {
  engine.destroy()
  callbacks.clear()
  delete globalThis.requestAnimationFrame
  delete globalThis.cancelAnimationFrame
}
