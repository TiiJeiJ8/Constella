import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import testRuntime from './test-support/test-runtime.cjs'

const output = path.join(testRuntime.temporaryDirectory('ai-draft-stream'), 'chatStream.mjs')
await build({ stdin: { contents: "export { createDraftStream } from './draftStream'; export { consumeChatStream } from './chatStream'",
    resolveDir: fileURLToPath(new URL('../src/features/ai', import.meta.url)) },
    outfile: output, bundle: true, platform: 'node', format: 'esm' })
const { createDraftStream, consumeChatStream } = await import(pathToFileURL(output).href)

test('structured reply streams only decoded body characters and completes after stop', () => {
    const draft = createDraftStream('markdown')
    draft.pushContent('{"bo')
    assert.equal(draft.snapshot().displayText, '')
    draft.pushContent('dy":"- 桌面登录：已通过。\\')
    assert.equal(draft.snapshot().displayText, '- 桌面登录：已通过。')
    assert.equal(draft.snapshot().eligibleForAdoption, false)
    draft.pushContent('n- 断网恢复：待验')
    assert.equal(draft.snapshot().displayText, '- 桌面登录：已通过。\n- 断网恢复：待验')
    draft.pushContent('证。"}')
    assert.equal(draft.snapshot().status, 'streaming')
    draft.recordFinish('stop')
    const result = draft.settle('done')
    assert.equal(result.status, 'complete')
    assert.equal(result.displayText, '- 桌面登录：已通过。\n- 断网恢复：待验证。')
    assert.equal(result.canCopyBody, true)
    assert.equal(result.eligibleForAdoption, true)
})

test('chat can stream direct text without treating malformed envelopes as answers', () => {
    const chat = createDraftStream('markdown', { allowPlainText: true })
    chat.pushContent('The result is ')
    assert.equal(chat.snapshot().displayText, 'The result is ')
    chat.pushContent('**1**.')
    chat.recordFinish('stop')
    const result = chat.settle('done')
    assert.equal(result.displayText, 'The result is **1**.')
    assert.equal(result.status, 'complete')
    assert.equal(result.objectComplete, false)
    assert.equal(result.eligibleForAdoption, true)

    for (const raw of ['{"text":"not a body"}', '{"body":"partial', '[{"body":"array"}]', '    ']) {
        const invalid = createDraftStream('markdown', { allowPlainText: true })
        invalid.pushContent(raw)
        invalid.recordFinish('stop')
        const rejected = invalid.settle('done')
        assert.equal(rejected.status, 'format-error', raw)
        assert.equal(rejected.eligibleForAdoption, false)
    }
})

test('disconnect and temporary failure keep only valid body characters while stop requires a complete object', () => {
    for (const cause of ['disconnect', 'service-error', 'timeout', 'stopped']) {
        const partial = createDraftStream('text')
        partial.pushContent('{"body":"你好\\u4')
        const interrupted = partial.settle(cause)
        assert.equal(interrupted.status, 'incomplete', cause)
        assert.equal(interrupted.displayText, '你好')
        assert.equal(interrupted.eligibleForAdoption, true)
        assert.equal(interrupted.objectComplete, false)

        const finished = createDraftStream('text')
        finished.pushContent('{"body":"你好\\u4')
        finished.recordFinish('stop')
        const malformed = finished.settle(cause)
        assert.equal(malformed.status, 'format-error', cause)
        assert.equal(malformed.displayText, '')
        assert.equal(malformed.canCopyRaw, true)
        assert.equal(malformed.transportIncomplete, true)
    }
})

test('missing, unknown, conflicting or post-finish content never becomes an adoptable draft', () => {
    const events = [[], ['mystery'], ['stop', 'length'], ['stop', 'late-content']]
    for (const sequence of events) {
        const draft = createDraftStream('text')
        draft.pushContent('{"body":"你好"}')
        for (const event of sequence) {
            if (event === 'late-content') draft.pushContent(' ')
            else draft.recordFinish(event)
        }
        const result = draft.settle('done')
        assert.equal(result.status, 'unknown', sequence.join(','))
        assert.equal(result.displayText, '')
        assert.equal(result.eligibleForAdoption, false)
        assert.equal(result.canCopyBody, false)
    }
})

test('Unicode split across fragments exposes complete characters only', () => {
    for (const fragments of [
        ['{"body":"好', '\ud83d', '\ude00', '"}'],
        ['{"body":"好', '\\uD83D', '\\uDE00', '"}']
    ]) {
        const draft = createDraftStream('text')
        draft.pushContent(fragments[0])
        draft.pushContent(fragments[1])
        assert.equal(draft.snapshot().displayText, '好')
        draft.pushContent(fragments[2])
        assert.equal(draft.snapshot().displayText, '好😀')
        draft.pushContent(fragments[3])
        draft.recordFinish('stop')
        assert.equal(draft.settle('done').status, 'complete')
    }
})

test('invalid JSON structure is never rescued by stopping and empty replies cannot be copied', () => {
    for (const raw of ['OK', '{"text":"你好"}', '{"body":42}', '{"body":"一","body":"二"}',
        '{"body":"你好","extra":true}', '{"body":"你好"}说明', '{"body":"你好\\x', '{"text']) {
        const draft = createDraftStream('text')
        draft.pushContent(raw)
        const result = draft.settle('stopped')
        assert.equal(result.status, 'format-error', raw)
        assert.equal(result.displayText, '')
        assert.equal(result.rawText, raw)
        assert.equal(result.canCopyRaw, true)
        assert.equal(result.canPreviewAsText, false)
    }
    for (const raw of ['', ' \n ']) {
        const draft = createDraftStream('text')
        draft.pushContent(raw)
        draft.recordFinish('stop')
        const result = draft.settle('done')
        assert.equal(result.canCopyBody, false)
        assert.equal(result.canCopyRaw, false)
    }
})

test('Markdown checks reject active images and diagrams but keep code examples literal', () => {
    const unsupportedBodies = [
        '见图\n![图](https://example.invalid/a.png)',
        '[链接](https://example.invalid)',
        '<span>HTML</span>',
        '| 列 |\n| --- |\n| 值 |',
        '```plantuml\nAlice -> Bob\n```',
        '```flowchart\nst=>start: Start\n```',
        '```sequence\nAlice->Bob: Message\n```',
        '$x^2$ 与公式',
        '$$\nx^2\n$$',
        '```mermaid\ngraph TD\n```'
    ]
    for (const body of unsupportedBodies) {
        const draft = createDraftStream('markdown')
        draft.pushContent(JSON.stringify({ body }))
        draft.recordFinish('stop')
        const result = draft.settle('done')
        assert.equal(result.status, 'unsupported-markdown', body)
        assert.equal(result.canCopyBody, true)
        assert.equal(result.canPreviewAsText, true)
        assert.equal(result.eligibleForAdoption, false)
    }
    for (const body of ['# 标题\n\n- 条目\n\n> 引用\n\n**重点**', '```text\n![仅为示例](x)\n```', '`$x$`', '\\$5 and \\$6']) {
        const draft = createDraftStream('markdown')
        draft.pushContent(JSON.stringify({ body }))
        draft.recordFinish('stop')
        assert.equal(draft.settle('done').eligibleForAdoption, true)
    }
})

test('interrupted Markdown can offer literal Text preview only after its whole object was received', () => {
    const body = '![图](https://example.invalid/a.png)'
    const partial = createDraftStream('markdown')
    partial.pushContent('{"body":"' + body)
    const incompletePrefix = partial.settle('disconnect')
    assert.equal(incompletePrefix.status, 'incomplete')
    assert.equal(incompletePrefix.canCopyBody, true)
    assert.equal(incompletePrefix.canPreviewAsText, false)
    assert.equal(incompletePrefix.eligibleForAdoption, false)

    const complete = createDraftStream('markdown')
    complete.pushContent(JSON.stringify({ body }))
    const completeObject = complete.settle('disconnect')
    assert.equal(completeObject.status, 'incomplete')
    assert.equal(completeObject.objectComplete, true)
    assert.equal(completeObject.canPreviewAsText, true)
    assert.equal(completeObject.eligibleForAdoption, false)
})

function encodeSse(value) {
    return new TextEncoder().encode(value)
}

async function* chunks(values) {
    for (const value of values) yield value
}

function sseContent(content, finishReason) {
    const choice = { delta: { content } }
    if (finishReason !== undefined) choice.finish_reason = finishReason
    return `data: ${JSON.stringify({ choices: [choice] })}\r\n\r\n`
}

test('Chat Completions stream handles byte and SSE frame splits and notifies every state update', async () => {
    const frames = sseContent('{\"body\":\"你好\"}', 'stop') + 'data: [DONE]\r\n\r\n'
    const bytes = encodeSse(frames)
    const splitAt = bytes.findIndex((value, index) => value >= 0x80 && bytes[index + 1] === 0xBD)
    const updates = []
    const draft = createDraftStream('text')
    const result = await consumeChatStream(chunks([bytes.slice(0, splitAt + 1), bytes.slice(splitAt + 1)]), draft, undefined, state => updates.push(state))
    assert.equal(result.status, 'complete')
    assert.equal(result.displayText, '你好')
    assert.deepEqual(updates.map(state => state.status), ['streaming', 'streaming', 'complete'])
    assert.equal(updates.at(-1).eligibleForAdoption, true)
})

test('Chat Completions terminal states distinguish missing, unknown and conflicting finish reasons', async () => {
    for (const [frames, expected] of [
        ['data: [DONE]\n\n', 'unknown'],
        [sseContent('{\"body\":\"你好', 'stop'), 'format-error'],
        [sseContent('{\"body\":\"你好', undefined), 'incomplete'],
        [sseContent('{\"body\":\"你好', 'mystery'), 'unknown'],
        [sseContent('{\"body\":\"你好\"}', 'stop') + sseContent(' ', 'length'), 'unknown'],
        [sseContent('{\"body\":\"你好\"}', 'stop') + sseContent(' ', undefined), 'unknown']
    ]) {
        const result = await consumeChatStream(chunks([encodeSse(frames)]), createDraftStream('text'))
        assert.equal(result.status, expected, frames)
    }
})

test('upstream failures before content fail while failures after valid prefixes preserve the draft', async () => {
    const serviceFailure = 'data: ' + JSON.stringify({ error: { status: 503 } }) + '\n\n'
    const badRequest = 'data: ' + JSON.stringify({ error: { status: 400 } }) + '\n\n'
    const beforeContent = await consumeChatStream(chunks([encodeSse(serviceFailure)]), createDraftStream('text'))
    assert.equal(beforeContent.status, 'failed')
    assert.equal(beforeContent.canCopyBody, false)

    const partialFrames = sseContent('{\"body\":\"保留', undefined) + serviceFailure
    const afterContent = await consumeChatStream(chunks([encodeSse(partialFrames)]), createDraftStream('text'))
    assert.equal(afterContent.status, 'incomplete')
    assert.equal(afterContent.displayText, '保留')
    assert.equal(afterContent.eligibleForAdoption, true)

    const denied = await consumeChatStream(chunks([encodeSse(badRequest)]), createDraftStream('text'))
    assert.equal(denied.status, 'failed')
})

test('model refusals never expose a draft body', async () => {
    const data = { choices: [{ delta: { refusal: '拒绝' }, finish_reason: null }] }
    const result = await consumeChatStream(chunks([encodeSse('data: ' + JSON.stringify(data) + '\n\n')]), createDraftStream('text'))
    assert.equal(result.status, 'refused')
    assert.equal(result.displayText, '')
    assert.equal(result.canCopyBody, false)
    assert.equal(result.eligibleForAdoption, false)
})

test('filtering takes precedence and a recorded stop still checks incomplete JSON after a service failure', () => {
    const filtered = createDraftStream('text')
    filtered.pushContent('{"body":"内容"}')
    filtered.recordFinish('stop')
    filtered.recordFinish('content_filter')
    assert.equal(filtered.settle('done').status, 'refused')

    const stopped = createDraftStream('text')
    stopped.pushContent('{"body":"')
    stopped.recordFinish('stop')
    assert.equal(stopped.settle('service-error').status, 'format-error')

    const emptyBody = createDraftStream('text')
    emptyBody.pushContent('{"body":"')
    assert.equal(emptyBody.settle('service-error').status, 'incomplete')
})

test('only the selected request and candidate may contribute content and unrecognized events cannot report success', async () => {
    const valid = sseContent('{\"body\":\"你好\"}', 'stop')
    const wrongCandidate = 'data: ' + JSON.stringify({ choices: [{ index: 1, delta: { content: '{"body":"其他候选"}' }, finish_reason: 'stop' }] }) + '\n\n'
    const unknownEvent = 'data: ' + JSON.stringify({ unexpected: true }) + '\n\n'
    for (const frames of [wrongCandidate, unknownEvent + valid]) {
        const result = await consumeChatStream(chunks([encodeSse(frames + 'data: [DONE]\n\n')]), createDraftStream('text'))
        assert.equal(result.status, 'unknown')
        assert.equal(result.displayText, '')
    }
})

test('stop followed by disconnect validates the whole reply and late events after settlement are ignored', async () => {
    const updates = []
    const frames = sseContent('{\"body\":\"你好\"}', 'stop')
    const result = await consumeChatStream(chunks([encodeSse(frames)]), createDraftStream('text'), undefined, state => updates.push(state))
    assert.equal(result.status, 'complete')
    assert.equal(result.transportIncomplete, true)

    const settledUpdates = []
    const withLateEvents = await consumeChatStream(chunks([encodeSse(frames + 'data: [DONE]\n\ndata: ' + sseContent('迟到', 'length'))]),
        createDraftStream('text'), undefined, state => settledUpdates.push(state))
    assert.equal(withLateEvents.status, 'complete')
    assert.equal(withLateEvents.displayText, '你好')
    assert.deepEqual(settledUpdates.map(state => state.status), ['streaming', 'streaming', 'complete'])
})

test('user stop ignores stream data arriving after settlement', async () => {
    let resolveNext
    const source = {
        [Symbol.asyncIterator]() {
            return {
                next: () => new Promise(resolve => { resolveNext = resolve }),
                return: async () => ({ done: true, value: undefined })
            }
        }
    }
    const controller = new AbortController()
    const updates = []
    const pending = consumeChatStream(source, createDraftStream('text'), controller.signal, state => updates.push(state))
    controller.abort()
    const result = await pending
    resolveNext?.({ done: false, value: encodeSse(sseContent('{\"body\":\"迟到\"}', 'stop')) })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(result.status, 'incomplete')
    assert.equal(result.displayText, '')
    assert.deepEqual(updates.map(state => state.status), ['incomplete'])
})

test('settling the stream releases the source iterator', async () => {
    let closed = false
    async function* source() {
        try {
            yield encodeSse(sseContent('{\"body\":\"你好\"}', 'stop') + 'data: [DONE]\n\n')
            yield encodeSse(sseContent('迟到', 'length'))
        } finally {
            closed = true
        }
    }
    const result = await consumeChatStream(source(), createDraftStream('text'))
    assert.equal(result.status, 'complete')
    assert.equal(closed, true)
})
