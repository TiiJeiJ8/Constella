import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  DARK_CANVAS_EDGE_COLOR,
  DEFAULT_CANVAS_EDGE_COLOR,
  getCanvasEdgeDefaultColor,
  normalizeCanvasEdgeColorMode,
  resolveCanvasEdgeColor
} from '../src/utils/canvasEdgeDefaults.ts'

assert.equal(DEFAULT_CANVAS_EDGE_COLOR, '#000000', 'light-theme canvas default is black')
assert.equal(DARK_CANVAS_EDGE_COLOR, '#cbd5e1', 'dark-theme canvas default is a readable light gray')
assert.equal(getCanvasEdgeDefaultColor('light'), '#000000', 'light theme resolves to black')
assert.equal(getCanvasEdgeDefaultColor('dark'), '#cbd5e1', 'dark theme resolves to light gray')
assert.equal(resolveCanvasEdgeColor(undefined, undefined, '#000000'), '#000000', 'missing colors use the current light default')
assert.equal(resolveCanvasEdgeColor(undefined, undefined, '#cbd5e1'), '#cbd5e1', 'missing colors use the current dark default')
assert.equal(resolveCanvasEdgeColor('', undefined, '#cbd5e1'), '#cbd5e1', 'empty colors use the current theme default')
assert.equal(normalizeCanvasEdgeColorMode(undefined, '#000000'), 'default', 'legacy black edges are recognized as automatic defaults')
assert.equal(resolveCanvasEdgeColor('#000000', undefined, '#cbd5e1'), '#cbd5e1', 'legacy black edges adapt in dark theme')
assert.equal(resolveCanvasEdgeColor('#222222', undefined, '#cbd5e1'), '#222222', 'legacy non-default colors remain explicit custom colors')
assert.equal(resolveCanvasEdgeColor('#ff0000', 'custom', '#cbd5e1'), '#ff0000', 'explicit custom colors remain unchanged')
assert.equal(resolveCanvasEdgeColor('#000000', 'custom', '#cbd5e1'), '#000000', 'explicit custom black remains black in dark theme')
assert.equal(resolveCanvasEdgeColor('#000000', 'default', '#cbd5e1'), '#cbd5e1', 'explicit default mode remains theme-aware')

const themeSource = await readFile(new URL('../src/style.css', import.meta.url), 'utf8')
const relationshipStyles = await readFile(new URL('../src/features/mindmap/mindmap.css', import.meta.url), 'utf8')
assert.match(themeSource, /--relationship-edge-default:\s*#000000;/,
  'light theme keeps the Relationship Graph default line black')
assert.match(themeSource, /--canvas-edge-default:\s*#000000;/,
  'light theme keeps the free-canvas default line black')
assert.match(themeSource, /html\[data-theme='dark'\][\s\S]*?--relationship-edge-default:\s*#cbd5e1;/,
  'dark theme overrides Relationship Graph lines with a light neutral gray')
assert.match(themeSource, /html\[data-theme='dark'\][\s\S]*?--canvas-edge-default:\s*#cbd5e1;/,
  'dark theme overrides free-canvas default lines with a light neutral gray')
assert.match(relationshipStyles, /\.cmindmap__link\s*\{[^}]*stroke:\s*var\(--relationship-edge-default,\s*#000000\)/,
  'Relationship Graph links use their own theme-aware token')

const [canvasStage, edgeStore, importExport, svgExport] = await Promise.all([
  readFile(new URL('../src/components/canvas/CanvasStage.vue', import.meta.url), 'utf8'),
  readFile(new URL('../src/composables/useYjsEdges.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/composables/useCanvasImportExport.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/utils/canvasExport.ts', import.meta.url), 'utf8')
])
assert.match(canvasStage, /:default-edge-color="props\.defaultEdgeColor"/,
  'CanvasStage passes the live theme default to both edge renderers')
assert.match(edgeStore, /normalizedUpdates\.colorMode\s*=\s*'custom'/,
  'user color edits persist as custom colors')
assert.match(importExport, /colorMode:\s*edge\.colorMode/,
  'JSON export/import round-trips automatic/custom edge mode')
assert.match(svgExport, /resolveCanvasEdgeColor\(edge\.color,\s*edge\.colorMode\)/,
  'SVG export resolves automatic edge colors using the current theme')

console.log('Canvas and Relationship Graph theme-aware edge color validation passed.')
