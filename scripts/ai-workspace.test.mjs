import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const output = path.join(temporaryDirectory('ai-workspace'), 'workspace.mjs')
await build({ stdin: { contents: "export * from './src/features/ai/workspace.ts'; export {default as textAdapter} from './src/plugins/text/ai.ts'", resolveDir: process.cwd() }, bundle: true, platform: 'node', format: 'esm', outfile: output })
const { createAiWorkspace, textAdapter } = await import(pathToFileURL(output).href)

function fixture(extra = {}) {
    const graph = { nodes: [{ id: 'a', kind: 'text', document: '周五发布。' }, { id: 'b', kind: 'text', document: '断网恢复尚未验证。' }], edges: [{ id: 'edge', sourceId: 'a', targetId: 'b', endArrow: 'arrow', label: '上线前必须通过' }] }
    const requests = []
    const workspace = createAiWorkspace({ roomId: 'room', readGraph: () => graph, canGenerate: () => true, checkAccess: async () => true,
        loadAdapter: async () => ({ adapter: textAdapter }),
        transport: { async *stream(prepared) {
            requests.push(prepared)
            yield new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: '{"body":"已整理"}' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n')
        } }, ...extra })
    return { graph, requests, workspace }
}

test('new tasks use the personal default while temporary model selection stays with that task', async () => {
    const alpha = { connectionId: 'alpha', name: 'Alpha', url: 'https://alpha.invalid/v1/chat/completions', model: 'same-id', structuredOutput: 'prompt', maxOutputTokens: 64, temperature: 0.7, version: 1 }
    const beta = { ...alpha, connectionId: 'beta', name: 'Beta', url: 'https://beta.invalid/v1/chat/completions' }
    const options = [{ key: 'alpha-choice', label: 'Alpha / same-id', model: alpha, reason: '' }, { key: 'beta-choice', label: 'Beta / same-id', model: beta, reason: '' }]
    const { workspace, requests } = fixture({ modelSource: { models: () => options, defaultKey: () => 'alpha-choice', resolve: key => options.find(item => item.key === key)?.model || null, isCurrent: () => true } })
    const first = await workspace.createTask([{ nodeId: 'a' }], 'canvas')
    assert.equal(workspace.activeTask().preview.request.target.connectionId, 'alpha')
    workspace.updateModel(first, 'beta-choice')
    await workspace.refresh(first)
    assert.equal(workspace.activeTask().preview.request.target.connectionId, 'beta')
    await workspace.confirm(first, workspace.activeTask().preview.version)
    assert.equal(requests[0].target.url, 'https://beta.invalid/v1/chat/completions')
    await workspace.createTask([{ nodeId: 'a' }], 'editor')
    assert.equal(workspace.activeTask().preview.request.target.connectionId, 'alpha')
    workspace.dispose()
})

test('a credential or model change during confirmation never sends the old prepared request', async () => {
    let current = true, checks = 0
    const model = { connectionId: 'configured', name: 'Configured', url: 'https://configured.invalid/v1/chat/completions', model: 'text-model', structuredOutput: 'prompt', maxOutputTokens: 64, temperature: 0.7, version: 1 }
    const { workspace, requests } = fixture({ modelSource: { models: () => [{ key: 'choice', label: 'Configured', model, reason: '' }], defaultKey: () => 'choice', resolve: () => current ? model : null, isCurrent: () => current }, checkAccess: async () => { if (++checks === 2) current = false; return true } })
    const id = await workspace.createTask([{ nodeId: 'a' }], 'canvas')
    await workspace.confirm(id, workspace.activeTask().preview.version)
    assert.equal(requests.length, 0)
    assert.equal(workspace.activeTask().phase, 'stale')
    assert.equal(workspace.activeTask().error, 'model-changed')
    await workspace.refresh(id)
    assert.equal(workspace.activeTask().preview, null)
    assert.equal(workspace.activeTask().error, 'model-unavailable')
    workspace.dispose()
})

test('canvas and editor share one preview permission, with no generation until confirmation', async () => {
    const { workspace, requests } = fixture()
    const id = await workspace.createTask([{ nodeId: 'a' }, { nodeId: 'b' }], 'canvas')
    const task = workspace.activeTask()
    assert.equal(task.id, id)
    const preview = task.preview
    assert.equal(requests.length, 0)
    await Promise.all([workspace.confirm(id, preview.version), workspace.confirm(id, preview.version)])
    assert.equal(requests.length, 1)
    assert.equal(requests[0].body, preview.request.body)
    assert.equal(task.draft.status, 'complete')
    assert.equal(task.draft.displayText, '已整理')
    await workspace.confirm(id, preview.version)
    assert.equal(requests.length, 1)
    await workspace.createTask([{ nodeId: 'a' }], 'editor')
    workspace.discard(workspace.activeTask().id)
    assert.equal(requests.length, 1)
    workspace.dispose()
})

test('a label changed during the last access check invalidates the old confirmation without sending', async () => {
    let checks = 0
    const { graph, requests, workspace } = fixture({ checkAccess: async () => {
        if (++checks === 2) graph.edges[0].label = '上线后补测'
        return true
    } })
    const id = await workspace.createTask([{ nodeId: 'a' }, { nodeId: 'b' }], 'canvas')
    const version = workspace.activeTask().preview.version
    await workspace.confirm(id, version)
    assert.equal(requests.length, 0)
    assert.equal(workspace.activeTask().phase, 'stale')
    await workspace.refresh(id)
    await workspace.confirm(id, workspace.activeTask().preview.version)
    assert.equal(requests.length, 1)
    assert.match(requests[0].messages[1].content, /上线后补测/)
    workspace.dispose()
})

test('stopping permission preparation cancels that confirmation even after access resolves', async () => {
    let release
    let checks = 0
    const { workspace, requests } = fixture({ checkAccess: () => ++checks === 1 ? new Promise(resolve => { release = resolve }) : Promise.resolve(true) })
    const id = await workspace.createTask([{ nodeId: 'a' }], 'canvas')
    const pending = workspace.confirm(id, workspace.activeTask().preview.version)
    workspace.stop(id)
    release(true)
    await pending
    assert.equal(requests.length, 0)
    assert.equal(workspace.activeTask().phase, 'stopped')
    workspace.dispose()
})

test('templates update only the instruction and rebuild both local previews without generation', async () => {
    const { workspace, requests } = fixture()
    const id = await workspace.createTask([{ nodeId: 'a' }, { nodeId: 'b' }], 'editor', { format: 'text' })
    workspace.setFocus(id, 'b')
    await workspace.refresh(id)
    const before = JSON.parse(workspace.activeTask().preview.request.messages[1].content)
    workspace.applyTemplate(id, '仅列发布风险。')
    for (let count = 0; count < 50 && !workspace.activeTask().preview; count++) await new Promise(resolve => setImmediate(resolve))
    const task = workspace.activeTask()
    assert.ok(task.preview, 'Editing a task must update its previews locally')
    const after = JSON.parse(task.preview.request.messages[1].content)
    assert.deepEqual(after, { ...before, task: '仅列发布风险。' })
    assert.equal(task.origin, 'editor')
    assert.equal(task.modelId, 'demo-text')
    assert.equal(requests.length, 0)
    workspace.dispose()
})

test('editing the reviewed body while its output adapter loads cancels the old adoption', async () => {
    let releaseAdapter
    let holdAdapter = false
    const prepared = []
    const { workspace } = fixture({
        loadAdapter: async () => {
            if (holdAdapter) await new Promise(resolve => { releaseAdapter = resolve })
            return { adapter: textAdapter }
        },
        adoption: {
            prepare(input) { prepared.push(input); return { status: 'pending', error: '' } },
            async commit() {}, cancel() {}
        }
    })
    try {
        const id = await workspace.createTask([{ nodeId: 'a' }], 'canvas', { format: 'text' })
        await workspace.confirm(id, workspace.getTask(id).preview.version)
        workspace.updateReviewedBody(id, 'First reviewed version')
        holdAdapter = true
        const pending = workspace.adopt(id, { parentId: null })
        workspace.updateReviewedBody(id, 'Latest reviewed version')
        releaseAdapter()
        await pending
        assert.equal(prepared.length, 0)
        holdAdapter = false
        await workspace.adopt(id, { parentId: null })
        assert.equal(prepared.length, 1)
        assert.equal(prepared[0].body, 'Latest reviewed version')
    } finally { workspace.dispose() }
})

test('the shipped local simulation streams a complete readable draft without an injected transport', async () => {
    const { workspace } = fixture({ transport: undefined })
    const id = await workspace.createTask([{ nodeId: 'a' }], 'canvas', { format: 'text' })
    await workspace.confirm(id, workspace.activeTask().preview.version)
    const draft = workspace.activeTask().draft
    assert.equal(draft.status, 'complete')
    assert.ok(draft.displayText.includes('\n1. 周五发布。'))
    workspace.dispose()
})

test('unlocking a completed task immediately identifies sources changed while its contents were hidden', async () => {
    const { graph, workspace } = fixture()
    const id = await workspace.createTask([{ nodeId: 'a' }], 'canvas')
    await workspace.confirm(id, workspace.activeTask().preview.version)
    workspace.stopAndLock()
    graph.nodes[0].document = '改为下周发布。'
    workspace.checkSources()
    workspace.unlock()
    assert.equal(workspace.activeTask().locked, false)
    assert.equal(workspace.activeTask().sourceChangedAfterSend, true)
    assert.equal(workspace.activeTask().draft.displayText, '已整理')
    workspace.dispose()
})

test('one task owns the room until stopped and its late fragments cannot alter either task', async () => {
    const sent = []
    let releaseLate
    const late = new Promise(resolve => { releaseLate = resolve })
    const encodeEvent = (content, reason = null) => new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: reason }] }) + '\n\n')
    const { workspace } = fixture({ transport: { async *stream(prepared) {
        sent.push(prepared)
        if (sent.length === 1) {
            yield encodeEvent('{"body":"首段')
            await late
            yield encodeEvent('迟到正文"}', 'stop')
        } else yield encodeEvent('{"body":"第二任务"}', 'stop')
        yield new TextEncoder().encode('data: [DONE]\n\n')
    } } })
    const firstId = await workspace.createTask([{ nodeId: 'a' }], 'canvas')
    const first = workspace.getTask(firstId)
    const pendingFirst = workspace.confirm(firstId, first.preview.version)
    for (let count = 0; count < 50 && first.draft?.displayText !== '首段'; count++) await new Promise(resolve => setImmediate(resolve))
    assert.equal(first.draft.displayText, '首段')
    const secondId = await workspace.createTask([{ nodeId: 'b' }], 'editor')
    const second = workspace.getTask(secondId)
    await workspace.confirm(secondId, second.preview.version)
    assert.equal(sent.length, 1, 'The other task must not queue a request')
    workspace.stop(firstId)
    await workspace.confirm(secondId, second.preview.version)
    assert.equal(sent.length, 2)
    assert.equal(second.draft.displayText, '第二任务')
    releaseLate()
    await pendingFirst
    assert.equal(first.draft.displayText, '首段')
    assert.equal(first.draft.status, 'incomplete')
    assert.equal(second.draft.displayText, '第二任务')
    workspace.dispose()
})
