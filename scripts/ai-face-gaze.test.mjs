import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateFaceGaze } from '../src/features/ai/faceGaze.js'

test('the face looks upward clearly when the pointer is above the orb', () => {
    assert.equal(calculateFaceGaze(0, -20).y, -1.25)
    assert.equal(calculateFaceGaze(0, -50).y, -3)
})

test('gaze follows both directions and remains bounded', () => {
    assert.equal(calculateFaceGaze(20, 0).x, 1)
    assert.equal(calculateFaceGaze(-20, 0).x, -1)
    assert.equal(calculateFaceGaze(0, 500).y, 3)
    assert.equal(calculateFaceGaze(-500, 0).x, -7)
})

test('invalid pointer offsets return the neutral gaze', () => {
    assert.deepEqual(calculateFaceGaze(Number.NaN, 0), { x: 0, y: 0 })
    assert.deepEqual(calculateFaceGaze(0, Number.POSITIVE_INFINITY), { x: 0, y: 0 })
})
