import assert from 'node:assert/strict'
import {
  createsMindmapParentChildCycle,
  hasDuplicateMindmapRelation,
  inferMindmapRelationKindFromArrows,
  resolveMindmapRelation,
} from '../src/features/mindmap/relationRules.ts'
import { readFile } from 'node:fs/promises'
import { createDefaultMindmapViewSettings } from '../src/features/mindmap/viewSettings.ts'

const legacyEdge = { sourceId: 'legacy-a', targetId: 'legacy-b' }
assert.equal(inferMindmapRelationKindFromArrows('none', 'arrow'), 'parent-child')
assert.equal(inferMindmapRelationKindFromArrows('arrow', 'none'), 'parent-child')
assert.equal(inferMindmapRelationKindFromArrows('none', 'none'), 'bidirectional')
assert.equal(inferMindmapRelationKindFromArrows('arrow', 'circle'), 'bidirectional')
assert.deepEqual(resolveMindmapRelation({
  sourceId: 'canvas-parent', targetId: 'canvas-child', startArrow: 'none', endArrow: 'arrow',
}), { sourceId: 'canvas-parent', targetId: 'canvas-child', relationKind: 'parent-child' })
assert.deepEqual(resolveMindmapRelation({
  sourceId: 'canvas-child', targetId: 'canvas-parent', startArrow: 'arrow', endArrow: 'none',
}), { sourceId: 'canvas-parent', targetId: 'canvas-child', relationKind: 'parent-child' })
assert.deepEqual(resolveMindmapRelation({
  sourceId: 'legacy-a', targetId: 'legacy-b', startArrow: 'none', endArrow: 'arrow', storedArrows: {},
}), { sourceId: 'legacy-a', targetId: 'legacy-b', relationKind: 'bidirectional' })
assert.deepEqual(resolveMindmapRelation({
  sourceId: 'typed-a', targetId: 'typed-b', relationKind: 'parent-child', storedArrows: { start: 'arrow', end: 'none' },
}), { sourceId: 'typed-b', targetId: 'typed-a', relationKind: 'parent-child' })
assert.equal(hasDuplicateMindmapRelation([legacyEdge], 'legacy-b', 'legacy-a', 'bidirectional'), true)
assert.equal(hasDuplicateMindmapRelation([legacyEdge], 'legacy-b', 'legacy-a', 'parent-child'), false)

const graph = [
  { sourceId: 'root', targetId: 'branch', relationKind: 'parent-child' },
  { sourceId: 'branch', targetId: 'leaf', relationKind: 'parent-child' },
  { sourceId: 'reference-a', targetId: 'reference-b', relationKind: 'bidirectional' },
]
assert.equal(hasDuplicateMindmapRelation(graph, 'root', 'branch', 'parent-child'), true)
assert.equal(hasDuplicateMindmapRelation(graph, 'branch', 'root', 'parent-child'), false)
assert.equal(hasDuplicateMindmapRelation(graph, 'reference-b', 'reference-a', 'bidirectional'), true)
assert.equal(createsMindmapParentChildCycle(graph, 'leaf', 'root'), true)
assert.equal(createsMindmapParentChildCycle(graph, 'root', 'leaf'), false)

const arrowEdges = [{ sourceId: 'parent', targetId: 'child', startArrow: 'none', endArrow: 'arrow' }]
assert.equal(hasDuplicateMindmapRelation(arrowEdges, 'parent', 'child', 'parent-child'), true)
assert.equal(createsMindmapParentChildCycle(arrowEdges, 'child', 'parent'), true)

const yjsEdges = await readFile(new URL('../src/composables/useYjsEdges.ts', import.meta.url), 'utf8')
const canvasView = await readFile(new URL('../src/views/CanvasView.vue', import.meta.url), 'utf8')
const importExport = await readFile(new URL('../src/composables/useCanvasImportExport.ts', import.meta.url), 'utf8')
const mindmapCanvas = await readFile(new URL('../src/features/mindmap/MindmapCanvas.vue', import.meta.url), 'utf8')
const mindmapStyles = await readFile(new URL('../src/features/mindmap/mindmap.css', import.meta.url), 'utf8')
assert.match(yjsEdges, /storedArrows:\s*\{ start: storedStartArrow, end: storedEndArrow \}/)
assert.match(yjsEdges, /normalizedUpdates\.relationKind = inferMindmapRelationKindFromArrows\(startArrow, endArrow\)/)
assert.match(canvasView, /const relation = resolveMindmapRelation\(edge\)/)
assert.match(importExport, /resolveMindmapRelation\(edge\)\.relationKind/)
assert.match(mindmapCanvas, /node\.level === 0 \? 13 : node\.level === 1 \? 12 : 11/)
assert.doesNotMatch(mindmapCanvas, /cmindmap__node-selection-ring/)
assert.match(mindmapStyles, /\.cmindmap__labels text\.is-root\s*\{[^}]*font-weight:\s*650/s)
assert.match(mindmapStyles, /\.cmindmap__labels text\.is-selected\s*\{[^}]*font-weight:\s*600/s)
assert.doesNotMatch(mindmapStyles, /\.cmindmap__labels text\.is-related\s*\{[^}]*font-weight/s)
assert.match(mindmapStyles, /\.cmindmap__node,\s*\.cmindmap__node:focus,\s*\.cmindmap__node:focus-visible\s*\{[^}]*outline:\s*none !important/s)
assert.doesNotMatch(mindmapStyles, /\.cmindmap__node-selection-ring/)
assert.match(mindmapStyles, /\.cmindmap__node\.is-selected \.cmindmap__node-core,\s*\.cmindmap__node\.is-hovered \.cmindmap__node-core\s*\{[^}]*stroke:\s*var\(--cm-accent\);[^}]*stroke-width:\s*2/s)
assert.equal(createDefaultMindmapViewSettings().linkWidth, 1)
assert.match(canvasView, /settings: mindmapSettings,[\s\S]*?= useMindmapViewSettings\(\)/)
assert.match(mindmapCanvas, /viewSettings: createDefaultMindmapViewSettings/)
assert.match(mindmapCanvas, /@pointerdown\.capture="onPointerDownCapture"/)
assert.match(mindmapCanvas, /function onPointerDownCapture\(event: PointerEvent\): void\s*\{\s*onRasterPointerDownCapture\(event\)\s*onSecondaryPointerDownCapture\(event\)\s*\}/)
assert.match(mindmapCanvas, /@contextmenu\.capture="onWorkspaceContextMenuCapture"/)
assert.match(mindmapCanvas, /createCanvasSecondaryGesture<ContextMenuTarget>/)
assert.match(mindmapCanvas, /completed\.dragging \|\| !svgRef\.value\?\.contains\(event\.target as Node\)/)

console.log('Mind Map relation checks passed: legacy arrows, bidirectional defaults, reverse direction, edits, import/export, duplicates, and cycle prevention.')
