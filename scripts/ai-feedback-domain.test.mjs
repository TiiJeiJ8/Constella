import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const output = path.join(temporaryDirectory('ai-feedback-domain'), 'workspace.mjs')
await build({ stdin: { contents: "export * from './src/features/ai/workspace.ts'; export * from './src/features/ai/nodeMentions.ts'; export {default as textAdapter} from './src/plugins/text/ai.ts'", resolveDir: process.cwd() }, bundle: true, platform: 'node', format: 'esm', outfile: output })
const { createAiWorkspace, textAdapter, mentionQuery, updateMentions } = await import(pathToFileURL(output).href)
const event = (body, finish = null) => new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: body }, finish_reason: finish }] }) + '\n\n')
const done = () => new TextEncoder().encode('data: [DONE]\n\n')
const options = {
    roomId: 'feedback-domain-room',
    readGraph: () => ({ nodes: [{ id: 'a', kind: 'text', document: '材料甲' }], edges: [] }),
    canGenerate: () => true, checkAccess: async () => true,
    loadAdapter: async () => ({ adapter: textAdapter })
}
test('node references preserve IDs through surrounding edits and detach edited text', () => {
    const text = '请用 @同名材料 整理'
    const mentions = [{ nodeId: 'second', start: 3, end: 8 }]
    assert.deepEqual(updateMentions(mentions, text, text, 5), mentions, 'An unchanged input event keeps references even with the caret inside')
    assert.deepEqual(updateMentions(mentions, text, '今天' + text, 2), [{ nodeId: 'second', start: 5, end: 10 }])
    assert.deepEqual(updateMentions(mentions, text, text + '。', text.length + 1), mentions)
    assert.deepEqual(updateMentions(mentions, text, '请 @同名材料 整理', 2), [{ nodeId: 'second', start: 2, end: 7 }])
    assert.deepEqual(updateMentions(mentions, text, '请用 @同名资料 整理', 8), [])
    assert.deepEqual(updateMentions(mentions, text, '请用  整理', 3), [])
    assert.deepEqual(updateMentions(mentions, text, '', 0), [])
    assert.deepEqual(updateMentions([{ nodeId: 'a', start: 0, end: 2 }, { nodeId: 'b', start: 3, end: 5 }], '@甲 @乙', '@甲 文字@乙', 5), [{ nodeId: 'a', start: 0, end: 2 }, { nodeId: 'b', start: 5, end: 7 }])
})
test('node reference suggestions respect cursor, bound references and email boundaries', () => {
    assert.deepEqual(mentionQuery('请用@材料', 5, []), { start: 2, end: 5, query: '材料' })
    assert.deepEqual(mentionQuery('@FirST', 6, []), { start: 0, end: 6, query: 'first' })
    assert.equal(mentionQuery('mail@example.test', 17, []), null)
    assert.equal(mentionQuery('@材料 整理', 6, []), null)
    assert.equal(mentionQuery('@材料', 3, [{ nodeId: 'a', start: 0, end: 3 }]), null)
    assert.equal(mentionQuery('内容 @', 0, []), null)
})
test('stopping a direct send permits an immediate new turn and ignores the old finally', async () => {
    let releaseFirst, releaseSecond
    const firstGate = new Promise(resolve => { releaseFirst = resolve })
    const secondGate = new Promise(resolve => { releaseSecond = resolve })
    const requests = []
    const workspace = createAiWorkspace({ ...options, transport: { async *stream(request) {
        requests.push(request)
        if (requests.length === 1) { yield event('{"body":"保留首段'); await firstGate; yield event('迟到一"}', 'stop') }
        else { yield event('{"body":"新轮首段'); await secondGate; yield event('完成"}', 'stop') }
        yield done()
    } } })
    try {
        const firstPending = workspace.sendMessage({ text: '第一问', selections: [{ nodeId: 'a' }] })
        while (workspace.activeTask()?.draft?.displayText !== '保留首段') await new Promise(resolve => setImmediate(resolve))
        const first = workspace.activeTask().id
        workspace.stop(first)
        const secondPending = workspace.sendMessage({ text: '第二问', selections: [], parentTaskId: first })
        while (workspace.activeTask()?.draft?.displayText !== '新轮首段') await new Promise(resolve => setImmediate(resolve))
        const second = workspace.activeTask().id
        assert.equal(requests.length, 2)
        releaseFirst(); await firstPending
        assert.equal(workspace.getTask(first).draft.displayText, '保留首段')
        assert.equal(workspace.getTask(second).phase, 'running')
        assert.equal(await workspace.sendMessage({ text: '重复', selections: [], parentTaskId: first }), null)
        releaseSecond(); await secondPending
        assert.equal(workspace.getTask(second).draft.displayText, '新轮首段完成')
        assert.equal(requests[1].messages.length, 4)
    } finally { releaseFirst(); releaseSecond(); workspace.dispose() }
})
test('two-turn locked state restores frozen context independently and resumes a true third turn', async () => {
    const requests = []
    const transport = { async *stream(request) { requests.push(request); yield event('{"body":"原回答"}', 'stop'); yield done() } }
    const firstWorkspace = createAiWorkspace({ ...options, transport })
    const restored = createAiWorkspace({ ...options, transport })
    try {
        const first = await firstWorkspace.sendMessage({ text: '第一问', selections: [{ nodeId: 'a' }] })
        firstWorkspace.updateReviewedBody(first, '已审阅首答')
        const second = await firstWorkspace.sendMessage({ text: '第二问', selections: [], parentTaskId: first })
        const state = firstWorkspace.exportLockedState()
        assert.equal(restored.restoreLockedState(state), true)
        state.tasks[1].history[0].content = 'changed outside'
        assert.notEqual(restored.getTask(second).history[0].content, 'changed outside')
        assert.equal(restored.getTask(second).locked, true)
        restored.unlock()
        restored.updateReviewedBody(first, '第二轮之后再次审阅首答')
        const third = await restored.sendMessage({ text: '第三问', selections: [], parentTaskId: second })
        assert.equal(restored.getTask(third).conversationId, first)
        assert.deepEqual(requests[2].messages.map(message => message.role), ['system', 'user', 'assistant', 'user', 'assistant', 'user'])
        assert.equal(JSON.parse(requests[2].messages[2].content).body, '第二轮之后再次审阅首答')
        assert.equal(JSON.parse(requests[1].messages[2].content).body, '已审阅首答', 'Already sent second-turn history remains immutable')
        assert.equal(requests[2].messages[1].content, requests[0].messages[1].content, 'The first user material snapshot stays frozen')
        assert.equal(restored.tasks.value.length, 3)
    } finally { firstWorkspace.dispose(); restored.dispose() }
})
