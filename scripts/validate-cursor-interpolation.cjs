const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const ts = require('typescript')

const sourcePath = path.resolve(__dirname, '../src/utils/cursorInterpolation.ts')
const source = fs.readFileSync(sourcePath, 'utf8')
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText
const production = new Module(sourcePath, module)
production.filename = sourcePath
production.paths = Module._nodeModulePaths(path.dirname(sourcePath))
production._compile(compiled, sourcePath)
const { CursorInterpolationManager } = production.exports

let now = 0
let nextFrameId = 0
const frames = new Map()
const requestFrame = callback => {
    const id = ++nextFrameId
    frames.set(id, callback)
    return id
}
const cancelFrame = id => frames.delete(id)
const advanceTo = timestamp => {
    now = timestamp
    const pending = frames.entries().next().value
    if (!pending) return false
    const [id, callback] = pending
    frames.delete(id)
    callback()
    return true
}

const manager = new CursorInterpolationManager({
    bufferMs: 80,
    maxJumpDistance: 100,
    now: () => now,
    requestFrame,
    cancelFrame
})
const updates = []
manager.onUpdate(cursors => updates.push(new Map(cursors)))
manager.updateCursor(7, { x: 0, y: 0 })
assert.deepEqual(manager.getCurrentPositions().get(7), { x: 0, y: 0 }, 'shows the first sample immediately')
assert.deepEqual(updates.at(-1).get(7), { x: 0, y: 0 }, 'notifies the first sample without waiting for a frame')

now = 40
manager.updateCursor(7, { x: 80, y: 40 })
now = 110
assert.equal(advanceTo(now), true, 'schedules a frame for the first buffered interval')
assert.deepEqual(manager.getCurrentPositions().get(7), { x: 60, y: 30 }, 'renders at now minus the 80ms buffer')

now = 130
manager.updateCursor(7, { x: 150, y: 70 })
now = 180
assert.equal(advanceTo(now), true, 'keeps sampling while the buffered timeline is pending')
assert.ok(Math.abs(manager.getCurrentPositions().get(7).x - 126.6666666667) < 0.001, 'interpolates irregular samples by their receive times')
assert.ok(Math.abs(manager.getCurrentPositions().get(7).y - 60) < 0.001)
now = 210
assert.equal(advanceTo(now), true, 'renders the latest buffered sample')
assert.deepEqual(manager.getCurrentPositions().get(7), { x: 150, y: 70 })
assert.equal(frames.size, 0, 'stops requesting frames after the buffered samples are consumed')
now = 500
assert.equal(advanceTo(now), false, 'does not extrapolate after the latest sample')
assert.deepEqual(manager.getCurrentPositions().get(7), { x: 150, y: 70 }, 'holds the last position when samples stop')

now = 600
manager.updateCursor(7, { x: 900, y: 900 })
assert.deepEqual(manager.getCurrentPositions().get(7), { x: 900, y: 900 }, 'resets immediately on a distant jump')
assert.equal(frames.size, 0, 'a reset sample does not animate from the old location')

now = 650
manager.updateCursor(7, { x: 920, y: 920 })
assert.ok(frames.size > 0, 'a nearby sample schedules interpolation')
manager.removeCursor(7)
assert.equal(manager.getCurrentPositions().has(7), false, 'removes a departed collaborator')
assert.equal(frames.size, 0, 'cancels the frame after the final track is removed')

manager.updateCursor(9, { x: 12, y: 24 })
manager.clear()
assert.equal(manager.getCurrentPositions().size, 0, 'clears all cursor tracks')
assert.equal(frames.size, 0, 'clear cancels outstanding frame work')
manager.destroy()
assert.equal(frames.size, 0, 'destroy leaves no scheduled animation frame')

console.log('Cursor interpolation validation passed: buffered timing, irregular samples, jump resets, holds, removal and cleanup.')
