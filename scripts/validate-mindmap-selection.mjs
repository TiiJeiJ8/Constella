import assert from 'node:assert/strict'
import {
  combineMindmapSelection,
  getMindmapSelectionRect,
  getMindmapSelectionWorldRect,
  getNodesInMindmapSelection,
  mindmapRectsIntersect,
} from '../src/features/mindmap/selection.ts'

const screenSelection = getMindmapSelectionRect({ x: 180, y: 120 }, { x: 40, y: 30 })
assert.deepEqual(screenSelection, { x: 40, y: 30, width: 140, height: 90 }, 'selection rectangle normalizes all drag directions')
assert.equal(mindmapRectsIntersect(screenSelection, { x: 100, y: 60, width: 20, height: 20 }), true)
assert.equal(mindmapRectsIntersect(screenSelection, { x: 180, y: 60, width: 20, height: 20 }), false, 'touching the edge does not count as an intersection')

const worldSelection = getMindmapSelectionWorldRect(screenSelection, { x: 10, y: 20, scale: 2 })
assert.deepEqual(worldSelection, { x: 15, y: 5, width: 70, height: 45 }, 'screen selection converts through the current camera')

const selected = getNodesInMindmapSelection([
  { id: 'inside', x: 45, y: 20, level: 1 },
  { id: 'overlap', x: 12, y: 25, level: 0 },
  { id: 'outside', x: 120, y: 60, level: 2 },
], { x: 15, y: 5, width: 70, height: 45 })
assert.deepEqual(selected, ['inside', 'overlap'], 'box selection includes intersecting node hit bounds')
assert.deepEqual(combineMindmapSelection(['kept', 'inside'], selected, 'add'), ['kept', 'inside', 'overlap'], 'Shift selection adds nodes without duplicates')
assert.deepEqual(combineMindmapSelection(['kept', 'inside'], selected, 'toggle'), ['kept', 'overlap'], 'Ctrl/Cmd selection toggles nodes already selected')
assert.deepEqual(combineMindmapSelection(['kept', 'inside'], selected, 'replace'), selected, 'plain selection replaces the previous selection')

console.log('Graph selection geometry and modifier selection validation passed.')
