import assert from 'node:assert/strict'
import {
    createCanvasHoverPreview,
    CANVAS_HOVER_PREVIEW_SCALE_THRESHOLD,
    CANVAS_HOVER_PREVIEW_DELAY_MS,
    CANVAS_HOVER_PREVIEW_BRIDGE_MS,
    CANVAS_HOVER_PREVIEW_WHEEL_IDLE_MS
} from '../src/composables/useCanvasHoverPreview.ts'

function createClock() {
    let now = 0
    let nextId = 1
    const timers = new Map()
    return {
        timers,
        setTimer(callback, delay) {
            const id = nextId++
            timers.set(id, { callback, at: now + delay })
            return id
        },
        clearTimer(id) {
            timers.delete(id)
        },
        advance(duration) {
            const end = now + duration
            for (;;) {
                const next = [...timers].filter(([, timer]) => timer.at <= end)
                    .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
                if (!next) break
                now = next[1].at
                timers.delete(next[0])
                next[1].callback()
            }
            now = end
        }
    }
}

function target(nodeId, x = 10) {
    return { nodeId, bounds: { x, y: 20, width: 72, height: 48 } }
}

function fixture() {
    const clock = createClock()
    const changes = []
    let scale = 0.34
    let enabled = true
    let resolveCount = 0
    let resolver = point => point.x < 100 ? target('a') : point.x < 200 ? target('b', 110) : null
    const preview = createCanvasHoverPreview({
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        isEnabled: () => enabled && scale <= CANVAS_HOVER_PREVIEW_SCALE_THRESHOLD,
        resolveTarget: point => {
            resolveCount++
            return resolver(point)
        },
        onChange: value => changes.push(value)
    })
    return {
        clock, changes, preview,
        get resolveCount() { return resolveCount },
        set scale(value) { scale = value },
        set enabled(value) { enabled = value },
        set resolver(value) { resolver = value },
        open() {
            preview.move({ x: 10, y: 10 })
            clock.advance(CANVAS_HOVER_PREVIEW_DELAY_MS)
            assert.equal(changes.at(-1)?.nodeId, 'a')
        }
    }
}

let groups = 0
function check(name, run) {
    run()
    groups++
    console.log(`PASS ${name}`)
}

check('45% inclusive threshold and 349/350/351ms opening boundary', () => {
    const f = fixture()
    f.scale = 0.45
    f.preview.move({ x: 10, y: 10 })
    f.clock.advance(349)
    assert.equal(f.changes.length, 0)
    f.clock.advance(1)
    assert.equal(f.changes.length, 1)
    f.clock.advance(1)
    assert.equal(f.changes.length, 1)
    f.scale = 0.45001
    f.preview.refresh()
    assert.equal(f.changes.at(-1), null)
    f.preview.move({ x: 10, y: 10 })
    f.clock.advance(1000)
    assert.equal(f.changes.length, 2)
})

check('movement within six CSS pixels preserves the initial deadline', () => {
    const f = fixture()
    f.preview.move({ x: 10, y: 10 })
    f.clock.advance(200)
    f.preview.move({ x: 16, y: 10 })
    f.clock.advance(150)
    assert.equal(f.changes.at(-1)?.nodeId, 'a')
})

check('movement beyond six pixels restarts the whole settle delay', () => {
    const f = fixture()
    f.preview.move({ x: 10, y: 10 })
    f.clock.advance(200)
    f.preview.move({ x: 16.01, y: 10 })
    f.clock.advance(349)
    assert.equal(f.changes.length, 0)
    f.clock.advance(1)
    assert.equal(f.changes.at(-1)?.nodeId, 'a')
})

check('candidate replacement cancels the old timer', () => {
    const f = fixture()
    f.preview.move({ x: 10, y: 10 })
    f.clock.advance(300)
    f.preview.move({ x: 110, y: 10 })
    f.clock.advance(349)
    assert.equal(f.changes.length, 0)
    f.clock.advance(1)
    assert.deepEqual(f.changes.map(change => change?.nodeId), ['b'])
})

check('quick pass over a node then blank canvas never opens', () => {
    const f = fixture()
    f.preview.move({ x: 10, y: 10 })
    f.clock.advance(349)
    f.preview.move({ x: 300, y: 10 })
    f.clock.advance(1000)
    assert.equal(f.changes.length, 0)
    assert.equal(f.clock.timers.size, 0)
})

check('same source movement keeps the open card stable', () => {
    const f = fixture()
    f.open()
    f.preview.move({ x: 80, y: 10 })
    f.clock.advance(1000)
    assert.equal(f.changes.length, 1)
    assert.equal(f.clock.timers.size, 0)
})

check('blank canvas closes only after the 240ms bridge interval', () => {
    const f = fixture()
    f.open()
    f.preview.move({ x: 300, y: 10 })
    f.clock.advance(239)
    assert.equal(f.changes.length, 1)
    f.clock.advance(1)
    assert.equal(f.changes.at(-1), null)
})

check('leaving Stage permits a bridge and returning to source skips waiting', () => {
    const f = fixture()
    f.open()
    f.preview.leaveStage()
    f.clock.advance(239)
    f.preview.move({ x: 10, y: 10 })
    f.clock.advance(1000)
    assert.equal(f.changes.length, 1)
    f.preview.leaveStage()
    f.clock.advance(240)
    assert.equal(f.changes.at(-1), null)
})

check('entering the card cancels bridge close until card leave', () => {
    const f = fixture()
    f.open()
    f.preview.leaveStage()
    f.clock.advance(200)
    f.preview.setCardActive(true)
    f.clock.advance(1000)
    assert.equal(f.changes.length, 1)
    f.preview.setCardActive(false)
    f.clock.advance(CANVAS_HOVER_PREVIEW_BRIDGE_MS)
    assert.equal(f.changes.at(-1), null)
})

check('card refresh re-hits the last source after crossing a blank bridge', () => {
    const f = fixture()
    f.open()
    // A real pointer path can cross blank canvas between the SVG node and the
    // HTML card. Keep the card active when that bridge move is followed by a
    // scene refresh, and ensure the source point is used for the re-hit.
    f.preview.move({ x: 300, y: 10 })
    f.clock.advance(200)
    f.preview.setCardActive(true)
    f.resolver = point => point.x < 100 ? target('a', 30) : null
    f.preview.refresh()
    assert.equal(f.changes.at(-1)?.nodeId, 'a')
    assert.equal(f.changes.at(-1)?.bounds.x, 30)
    assert.equal(f.clock.timers.size, 0)
})

check('moving from one open target to another closes before waiting', () => {
    const f = fixture()
    f.open()
    f.preview.move({ x: 110, y: 10 })
    assert.equal(f.changes.at(-1), null)
    f.clock.advance(349)
    assert.equal(f.changes.at(-1), null)
    f.clock.advance(1)
    assert.equal(f.changes.at(-1)?.nodeId, 'b')
})

check('wheel hides immediately, resolves again at 160ms, then settles', () => {
    const f = fixture()
    f.open()
    const before = f.resolveCount
    f.preview.wheel({ x: 110, y: 10 })
    assert.equal(f.changes.at(-1), null)
    f.clock.advance(159)
    assert.equal(f.resolveCount, before)
    f.clock.advance(1)
    assert.equal(f.resolveCount, before + 1)
    f.clock.advance(349)
    assert.equal(f.changes.at(-1), null)
    f.clock.advance(1)
    assert.equal(f.changes.at(-1)?.nodeId, 'b')
})

check('continuous wheel restarts idle timing and uses the last coordinates', () => {
    const f = fixture()
    f.preview.wheel({ x: 10, y: 10 })
    f.clock.advance(150)
    f.preview.wheel({ x: 110, y: 10 })
    f.clock.advance(159)
    assert.equal(f.resolveCount, 0)
    f.preview.move({ x: 115, y: 10 })
    assert.equal(f.resolveCount, 0)
    f.clock.advance(1 + 350)
    assert.deepEqual(f.changes.map(change => change?.nodeId), ['b'])
})

check('wheel re-hit observes changed scene without another pointer move', () => {
    const f = fixture()
    f.preview.wheel({ x: 10, y: 10 })
    f.resolver = () => target('new-top-node')
    f.clock.advance(CANVAS_HOVER_PREVIEW_WHEEL_IDLE_MS + 350)
    assert.equal(f.changes.at(-1)?.nodeId, 'new-top-node')
})

check('Escape suppresses source including repeated Escape and wheel', () => {
    const f = fixture()
    f.open()
    f.preview.cancel({ suppress: true })
    f.preview.cancel({ suppress: true })
    f.preview.move({ x: 20, y: 10 })
    f.clock.advance(1000)
    f.preview.wheel({ x: 20, y: 10 })
    f.clock.advance(1000)
    assert.deepEqual(f.changes.map(change => change?.nodeId ?? null), ['a', null])
    f.preview.move({ x: 110, y: 10 })
    f.clock.advance(350)
    assert.equal(f.changes.at(-1)?.nodeId, 'b')
})

check('leaving the source releases Escape suppression', () => {
    const f = fixture()
    f.open()
    f.preview.cancel({ suppress: true })
    f.preview.move({ x: 300, y: 10 })
    f.preview.move({ x: 10, y: 10 })
    f.clock.advance(350)
    assert.equal(f.changes.at(-1)?.nodeId, 'a')
})

check('disabled state at opening deadline cannot create a card', () => {
    const f = fixture()
    f.preview.move({ x: 10, y: 10 })
    f.enabled = false
    f.clock.advance(350)
    assert.equal(f.changes.length, 0)
    assert.equal(f.clock.timers.size, 0)
})

check('gesture cancel removes every timer and never reopens by itself', () => {
    const f = fixture()
    f.preview.move({ x: 10, y: 10 })
    f.preview.cancel()
    f.clock.advance(1000)
    assert.equal(f.changes.length, 0)
    f.open()
    f.preview.wheel({ x: 10, y: 10 })
    f.preview.cancel({ forgetPointer: true })
    f.clock.advance(1000)
    assert.equal(f.changes.at(-1), null)
    assert.equal(f.clock.timers.size, 0)
})

check('scene refresh closes a deleted or newly occluded source immediately', () => {
    const f = fixture()
    f.open()
    f.resolver = () => target('higher-node')
    f.preview.refresh()
    assert.equal(f.changes.at(-1), null)
    f.clock.advance(350)
    assert.equal(f.changes.at(-1)?.nodeId, 'higher-node')
    f.resolver = () => null
    f.preview.refresh()
    assert.equal(f.changes.at(-1), null)
})

check('scene refresh updates just current bounds while reading the card', () => {
    const f = fixture()
    f.open()
    f.preview.leaveStage()
    f.preview.setCardActive(true)
    f.resolver = () => target('a', 30)
    f.preview.refresh()
    assert.equal(f.changes.at(-1).bounds.x, 30)
    assert.equal(f.clock.timers.size, 0)
    f.resolver = () => null
    f.preview.refresh()
    assert.equal(f.changes.at(-1), null)
})

check('idle open card performs no polling and dispose removes pending work', () => {
    const f = fixture()
    f.open()
    const before = f.resolveCount
    f.clock.advance(60000)
    assert.equal(f.resolveCount, before)
    assert.equal(f.clock.timers.size, 0)
    f.preview.wheel({ x: 10, y: 10 })
    f.preview.dispose()
    f.clock.advance(1000)
    assert.equal(f.clock.timers.size, 0)
    const count = f.changes.length
    f.preview.move({ x: 10, y: 10 })
    f.preview.wheel({ x: 10, y: 10 })
    f.preview.refresh()
    f.clock.advance(1000)
    assert.equal(f.changes.length, count)
})

console.log(`Canvas hover preview: ${groups} production-controller regression groups passed.`)
