import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { createBackendRuntime } from '../../electron/backendRuntime.ts'

function fixture(options = {}) {
    const runs = []
    const runtime = createBackendRuntime({
        changed() {},
        launch(generation, events) {
            const run = { ...events, stops: 0, kills: 0,
                send(type, fields) { events.message({ type: `constella-backend-${type}`, generation, ...fields }) },
                shutdown() { run.stops++ }, kill() { run.kills++; return true }
            }
            runs.push(run)
            return run
        }, ...options
    })
    return { ...runtime, runs }
}
const ready = { port: 2301, instanceId: 'sample', apiPrefix: '/api', websocketPath: '/ws' }

test('no duplicate starts, validates ready, unexpected exit even with zero code', async () => {
    const runtime = fixture()
    await Promise.all([runtime.start(), runtime.retry()])
    assert.equal(runtime.runs.length, 1)
    const [run] = runtime.runs
    for (const port of [0, 65536, '12', 0.1]) run.send('ready', { ...ready, port })
    run.send('ready', { ...ready, generation: 'other' })
    assert.equal(runtime.getStatus().phase, 'starting')
    run.send('ready', ready)
    assert.equal(runtime.getStatus().instanceId, 'sample')
    run.exit(0)
    assert.equal(runtime.getStatus().code, 'PROCESS_EXIT')
})
test('first cause remains visible, stale messages cannot revive an older generation', async () => {
    const runtime = fixture()
    await runtime.start()
    const [first] = runtime.runs
    first.send('failed', { code: 'EADDRINUSE' })
    first.error('SECONDARY')
    first.exit(1)
    assert.equal(runtime.getStatus().code, 'EADDRINUSE')
    await runtime.retry()
    first.send('ready', ready)
    first.exit(0)
    assert.equal(runtime.getStatus().phase, 'starting')
    runtime.runs[1].send('ready', ready)
    assert.equal(runtime.getStatus().generation, '2')
    runtime.runs[1].exit(1)
})
for (const ack of [false, true]) test(`stop during startup, ack=${ack}`, async () => {
    const runtime = fixture()
    await runtime.start()
    const [run] = runtime.runs
    const stopped = Promise.all([runtime.stop(), runtime.stop()])
    run.send('ready', ready)
    if (ack) run.send('stopped')
    assert.equal(run.stops, 1)
    run.exit(0)
    await stopped
    assert.equal(runtime.getStatus().phase, ack ? 'stopped' : 'failed')
})
for (const quit of [false, true]) test(`retry during failure cleanup, quit=${quit}`, async () => {
    const runtime = fixture()
    await runtime.start()
    const [first] = runtime.runs
    first.error('EADDRINUSE')
    const pending = Promise.all([runtime.retry(), runtime.retry()])
    const stopping = quit && runtime.stop()
    assert.equal(runtime.runs.length, 1)
    first.exit(1)
    await pending
    await stopping
    assert.equal(runtime.runs.length, quit ? 1 : 2)
    runtime.runs[1]?.exit(1)
})
test('startup timeout requests shutdown and preserves diagnosis', async () => {
    const runtime = fixture({ startupMs: 5 })
    await runtime.start()
    await wait(20)
    assert.equal(runtime.runs[0].stops, 1)
    runtime.runs[0].exit(0)
    assert.equal(runtime.getStatus().code, 'STARTUP_TIMEOUT')
})
test('forced zero exit after timeout is not clean', async () => {
    const runtime = fixture({ shutdownMs: 5 })
    await runtime.start()
    await runtime.stop()
    assert.equal(runtime.runs[0].kills, 1)
    runtime.runs[0].exit(0)
    assert.equal(runtime.getStatus().code, 'SHUTDOWN_TIMEOUT')
})
test('disabled and missing executable', async () => {
    const disabled = fixture({ disabled: true })
    await disabled.retry()
    assert.equal(disabled.getStatus().phase, 'disabled')
    const missing = fixture({ launch() { throw Object.assign(new Error(), { code: 'ENOENT' }) } })
    await missing.start()
    assert.equal(missing.getStatus().code, 'ENOENT')
})
