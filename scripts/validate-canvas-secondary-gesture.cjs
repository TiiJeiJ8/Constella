const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

const sourcePath = path.resolve(__dirname, '../src/utils/canvasSecondaryGesture.ts')
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
const testModule = new Module(sourcePath, module)
testModule.filename = sourcePath
testModule.paths = Module._nodeModulePaths(path.dirname(sourcePath))
testModule._compile(compiled, sourcePath)
const { createCanvasSecondaryGesture, createCanvasPrimaryClickTracker, createCanvasContextMenuGuard } = testModule.exports

const gesture = createCanvasSecondaryGesture()
const node = { kind: 'node', nodeId: 'original-target' }
gesture.begin({ x: 100, y: 200 }, { x: -40, y: 60 }, node)
assert.equal(gesture.active, true)
assert.equal(gesture.move({ x: 103, y: 204 }), null, 'Five screen pixels must remain a click')
assert.equal(gesture.dragging, false)
assert.deepEqual(gesture.finish(), {
    origin: { x: 100, y: 200 }, viewport: { x: -40, y: 60 }, target: node, dragging: false
}, 'A click keeps the scene captured on press')
assert.equal(gesture.active, false)

gesture.begin({ x: 100, y: 200 }, { x: -40, y: 60 }, node)
assert.deepEqual(gesture.move({ x: 106, y: 200 }), { x: -34, y: 60 })
assert.equal(gesture.dragging, true)
assert.deepEqual(gesture.move({ x: 100, y: 200 }), { x: -40, y: 60 })
assert.equal(gesture.finish().dragging, true, 'Returning to origin after dragging must not open a menu')
assert.equal(gesture.finish(), null, 'Only the first release may complete a gesture')

gesture.begin({ x: 20, y: 20 }, { x: 400, y: -300 }, { kind: 'canvas' })
assert.deepEqual(gesture.move({ x: -10, y: 65 }), { x: 370, y: -255 }, 'Pan is based on the saved viewport and screen-pixel displacement')
gesture.cancel()
assert.equal(gesture.active, false)
assert.equal(gesture.move({ x: 200, y: 200 }), null, 'Blur/cancellation must stop later movement')

const contextMenuGuard = createCanvasContextMenuGuard()
contextMenuGuard.markSecondaryGestureHandled()
assert.equal(contextMenuGuard.consume(0), false, 'Keyboard context-menu events must not be consumed as mouse events')
assert.equal(contextMenuGuard.consume(-1), true, 'A platform contextmenu reporting button=-1 after release must be suppressed')
assert.equal(contextMenuGuard.consume(-1), false, 'Only the trailing contextmenu for one gesture may be suppressed')
contextMenuGuard.markSecondaryGestureHandled()
assert.equal(contextMenuGuard.consume(2), true, 'A trailing contextmenu reporting button=2 must be suppressed')
contextMenuGuard.markSecondaryGestureHandled()
contextMenuGuard.reset()
assert.equal(contextMenuGuard.consume(null), false, 'A new pointer gesture must clear stale contextmenu suppression')

const primary = createCanvasPrimaryClickTracker(400)
primary.record('node:a', 100)
assert.equal(primary.isDouble('node:a'), false)
primary.record('node:a', 200)
assert.equal(primary.isDouble('node:a'), true)
primary.reset()
primary.record('node:a', 210)
assert.equal(primary.isDouble('node:a'), false, 'A secondary press interrupts the previous primary pair')
primary.record('node:b', 220)
assert.equal(primary.isDouble('node:b'), false, 'Different nodes must not form a primary pair')
primary.record('node:b', 621)
assert.equal(primary.isDouble('node:b'), false, 'Expired primary clicks must not open a node')
primary.record('node:b', 700)
assert.equal(primary.isDouble('node:b'), true)
assert.equal(primary.isDouble('edge:b'), false, 'Edges and nodes have distinct click identities')

console.log('Canvas secondary-pan threshold, saved scene, release/cancellation, trailing contextmenu suppression and primary-button pair checks passed (25 assertions).')
