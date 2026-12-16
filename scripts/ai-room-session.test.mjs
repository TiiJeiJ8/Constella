import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const output = path.join(temporaryDirectory('ai-room-session'), 'room-session.mjs')
await build({ stdin: { contents: "export * from './src/features/ai/workspace.ts'; export * from './src/features/ai/roomSessions.ts'; export { default as textAdapter } from './src/plugins/text/ai.ts'", resolveDir: process.cwd() }, bundle: true, platform: 'node', format: 'esm', outfile: output })
const { createAiWorkspace, createAiRoomSessionCache, textAdapter } = await import(pathToFileURL(output).href)

function fixture(graph = { nodes: [{ id: 'source', kind: 'text', document: '周五发布。' }], edges: [], generation: {} }, extra = {}) {
    const requests = []
    const workspace = createAiWorkspace({ roomId: 'room', readGraph: () => graph, canGenerate: () => true, checkAccess: async () => true, loadAdapter: async () => ({ adapter: textAdapter }),
        transport: { async *stream(request) {
            requests.push(request)
            yield new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: '{"body":"发布计划"}' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n')
        } }, ...extra })
    return { graph, requests, workspace }
}

test('an expired draft survives workspace disposal and stays locked until access is restored', async () => {
    const original = fixture()
    const id = await original.workspace.createTask([{ nodeId: 'source' }], 'editor', { task: '提炼发布计划。', format: 'text' })
    const version = original.workspace.activeTask().preview.version
    await original.workspace.confirm(id, version)
    const state = original.workspace.exportLockedState()
    original.workspace.dispose()
    const restored = fixture(original.graph)
    assert.equal(restored.workspace.restoreLockedState(state), true)
    const task = restored.workspace.activeTask()
    assert.equal(task.id, id)
    assert.equal(task.taskText, '提炼发布计划。')
    assert.deepEqual(task.selections, [{ nodeId: 'source' }])
    assert.equal(task.draft.displayText, '发布计划')
    assert.equal(task.draft.status, 'complete')
    assert.equal(task.locked, true)
    assert.equal(task.preview, null)
    assert.equal(task.confirmationPending, false)
    await restored.workspace.confirm(id, version)
    assert.equal(restored.requests.length, 0)
    restored.workspace.unlock()
    assert.equal(task.locked, false)
    assert.equal(task.sourceChangedAfterSend, false)
    await restored.workspace.refresh(id)
    assert.ok(task.preview.version > version)
    await restored.workspace.confirm(id, version)
    assert.equal(restored.requests.length, 0, 'An old confirmation must never authorize the restored task')
    restored.workspace.dispose()
})

test('expired room state is restored only to its verified service, account and membership', async () => {
    const { workspace } = fixture()
    await workspace.createTask([{ nodeId: 'source' }], 'canvas')
    const state = workspace.exportLockedState()
    const cache = createAiRoomSessionCache()
    const identity = { scope: 'service/account', roomId: 'room', memberRecordId: 'membership' }
    assert.equal(cache.stashExpired(identity, state), true)
    assert.equal(cache.take({ ...identity, canView: true, canEdit: true }).state.tasks[0].taskText, '概括核心结论，把尚未验证的事项单独列出。')
    assert.equal(cache.take({ ...identity, canView: true, canEdit: true }), null, 'Editable recovery consumes the expired cache')
    cache.stashExpired(identity, state)
    assert.equal(cache.take({ ...identity, scope: 'other-service/account', canView: true, canEdit: true }), null)
    assert.equal(cache.take({ ...identity, canView: true, canEdit: true }), null, 'A different verified scope erases the old cache')
    cache.dispose()
    workspace.dispose()
})

test('expiration settles a running draft and late fragments cannot overwrite its recovered text', async () => {
    let releaseLate, originalSignal
    const late = new Promise(resolve => { releaseLate = resolve })
    const event = (content, finishReason = null) => new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: finishReason }] }) + '\n\n')
    const original = fixture(undefined, { transport: { async *stream(request, signal) {
        originalSignal = signal
        yield event('{"body":"已确认前半段')
        await late
        yield event('迟到的后半段"}', 'stop')
        yield new TextEncoder().encode('data: [DONE]\n\n')
    } } })
    const id = await original.workspace.createTask([{ nodeId: 'source' }], 'canvas')
    const pending = original.workspace.confirm(id, original.workspace.activeTask().preview.version)
    for (let attempt = 0; attempt < 50 && original.workspace.activeTask().draft?.displayText !== '已确认前半段'; attempt++) await new Promise(resolve => setImmediate(resolve))
    assert.equal(original.workspace.activeTask().draft.displayText, '已确认前半段')
    const state = original.workspace.exportLockedState()
    assert.equal(originalSignal.aborted, true)
    original.workspace.dispose()
    const restored = fixture(original.graph)
    restored.workspace.restoreLockedState(state)
    assert.equal(restored.workspace.activeTask().draft.status, 'incomplete')
    releaseLate()
    await pending
    restored.workspace.unlock()
    assert.equal(restored.workspace.activeTask().draft.displayText, '已确认前半段')
    assert.equal(restored.workspace.activeTask().sourceChangedAfterSend, false)
    assert.equal(restored.requests.length, 0)
    restored.workspace.dispose()
})

test('expiration cancels a pending access confirmation without sending after authentication resumes', async () => {
    let releaseAccess
    const original = fixture(undefined, { checkAccess: () => new Promise(resolve => { releaseAccess = resolve }) })
    const id = await original.workspace.createTask([{ nodeId: 'source' }], 'canvas')
    const version = original.workspace.activeTask().preview.version
    const pending = original.workspace.confirm(id, version)
    assert.equal(original.workspace.activeTask().confirmationPending, true)
    const state = original.workspace.exportLockedState()
    const restored = fixture(original.graph)
    restored.workspace.restoreLockedState(state)
    restored.workspace.unlock()
    await restored.workspace.refresh(id)
    releaseAccess(true)
    await pending
    assert.equal(original.requests.length, 0)
    assert.equal(restored.requests.length, 0)
    assert.equal(restored.workspace.activeTask().confirmationPending, false)
    await restored.workspace.confirm(id, restored.workspace.activeTask().preview.version)
    assert.equal(restored.requests.length, 1, 'The room is available only to a fresh explicit confirmation')
    original.workspace.dispose()
    restored.workspace.dispose()
})

test('recovered sent sources detect edits made while the expired draft was hidden', async () => {
    const original = fixture()
    const id = await original.workspace.createTask([{ nodeId: 'source' }], 'canvas')
    await original.workspace.confirm(id, original.workspace.activeTask().preview.version)
    const state = original.workspace.exportLockedState()
    original.workspace.dispose()
    original.graph.nodes[0].document = '发布改为下周。'
    const restored = fixture(original.graph)
    restored.workspace.restoreLockedState(state)
    restored.workspace.unlock()
    assert.equal(restored.workspace.activeTask().sourceChangedAfterSend, true)
    assert.equal(restored.workspace.activeTask().draft.displayText, '发布计划')
    assert.equal(restored.requests.length, 0)
    restored.workspace.dispose()
})

test('read-only recovery stays locked and retained until edit permission or membership is resolved', async () => {
    const original = fixture()
    await original.workspace.createTask([{ nodeId: 'source' }], 'canvas')
    const state = original.workspace.exportLockedState()
    const identity = { scope: 'service/account', roomId: 'room', memberRecordId: 'membership' }
    const cache = createAiRoomSessionCache()
    cache.stashExpired(identity, state)
    const recovered = cache.take({ ...identity, canView: true, canEdit: false })
    assert.equal(recovered.canEdit, false)
    const readonlyWorkspace = fixture(original.graph, { canGenerate: () => false }).workspace
    readonlyWorkspace.restoreLockedState(recovered.state)
    readonlyWorkspace.unlock()
    assert.equal(readonlyWorkspace.activeTask().locked, true)
    assert.ok(cache.take({ ...identity, canView: true, canEdit: false }))
    assert.equal(cache.take({ ...identity, memberRecordId: 'rejoined-membership', canView: true, canEdit: true }), null)
    assert.equal(cache.take({ ...identity, canView: true, canEdit: true }), null, 'Leaving and rejoining does not restore the previous membership draft')
    cache.stashExpired(identity, state)
    assert.equal(cache.take({ ...identity, canView: false, canEdit: false }), null)
    assert.equal(cache.take({ ...identity, canView: true, canEdit: true }), null, 'A revoked view grant removes the draft')
    cache.dispose()
    original.workspace.dispose()
    readonlyWorkspace.dispose()
})

test('explicit sign-out and service changes erase cached drafts while expiry alone retains them', async () => {
    const { workspace } = fixture()
    await workspace.createTask([{ nodeId: 'source' }], 'canvas')
    const state = workspace.exportLockedState()
    const identity = { scope: 'service/account', roomId: 'room', memberRecordId: 'membership' }
    const events = new EventTarget()
    const cache = createAiRoomSessionCache(events)
    for (const resetEvent of ['auth-cleared', 'api-service-changed']) {
        cache.stashExpired(identity, state)
        events.dispatchEvent(new Event('auth-expired'))
        assert.ok(cache.take({ ...identity, canView: true, canEdit: false }))
        events.dispatchEvent(new Event(resetEvent))
        assert.equal(cache.take({ ...identity, canView: true, canEdit: true }), null)
    }
    cache.stashExpired(identity, state)
    cache.reconcileIdentity('service/different-account')
    assert.equal(cache.take({ ...identity, canView: true, canEdit: true }), null)
    cache.dispose()
    workspace.dispose()
})

test('discarding a read-only recovered task removes only that task before edit permission returns', async () => {
    const original = fixture()
    const discardedId = await original.workspace.createTask([{ nodeId: 'source' }], 'canvas', { task: '放弃此任务。' })
    await original.workspace.confirm(discardedId, original.workspace.activeTask().preview.version)
    const keptId = await original.workspace.createTask([{ nodeId: 'source' }], 'canvas', { task: '保留此任务。' })
    await original.workspace.confirm(keptId, original.workspace.activeTask().preview.version)
    original.workspace.selectTask(discardedId)
    const identity = { scope: 'service/account', roomId: 'room', memberRecordId: 'membership' }
    const cache = createAiRoomSessionCache()
    cache.stashExpired(identity, original.workspace.exportLockedState())
    original.workspace.dispose()
    const readonlyWorkspace = fixture(original.graph, { canGenerate: () => false, onDiscard: taskId => cache.discardTask(identity, taskId) }).workspace
    readonlyWorkspace.restoreLockedState(cache.take({ ...identity, canView: true, canEdit: false }).state)
    readonlyWorkspace.discard(discardedId)
    assert.equal(readonlyWorkspace.getTask(discardedId), undefined)
    const recovered = cache.take({ ...identity, canView: true, canEdit: true })
    assert.deepEqual(recovered.state.tasks.map(task => task.id), [keptId])
    assert.deepEqual(recovered.state.sentPreviews.map(sent => sent.taskId), [keptId])
    assert.equal(recovered.state.activeTaskId, keptId)
    readonlyWorkspace.dispose()
    cache.dispose()
})

test('expiry disposal retains the cache but explicitly discarding the final recovered task clears it', async () => {
    const cache = createAiRoomSessionCache()
    const identity = { scope: 'service/account', roomId: 'room', memberRecordId: 'membership' }
    const options = { onDiscard: taskId => cache.discardTask(identity, taskId) }
    const original = fixture(undefined, options)
    const taskId = await original.workspace.createTask([{ nodeId: 'source' }], 'canvas', { task: '保留过期草稿。' })
    cache.stashExpired(identity, original.workspace.exportLockedState())
    original.workspace.dispose()
    const recovered = cache.take({ ...identity, canView: true, canEdit: false })
    assert.equal(recovered.state.tasks[0].id, taskId, 'Unmounting after expiry is not a user discard')
    const readonlyWorkspace = fixture(original.graph, { ...options, canGenerate: () => false }).workspace
    readonlyWorkspace.restoreLockedState(recovered.state)
    readonlyWorkspace.discard(taskId)
    assert.equal(cache.take({ ...identity, canView: true, canEdit: true }), null)
    readonlyWorkspace.dispose()
    cache.dispose()
})
