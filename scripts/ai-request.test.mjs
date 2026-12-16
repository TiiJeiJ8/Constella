import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const output = path.join(temporaryDirectory('ai-request'), 'request.mjs')
await build({ entryPoints: ['src/features/ai/request.ts'], bundle: true, platform: 'node', format: 'esm', outfile: output })
const { prepareGeneration, simulationModels } = await import(pathToFileURL(output).href)

test('preview contains exactly the messages, parameters and UTF-8 bytes that will be submitted', () => {
    const preview = prepareGeneration({
        task: '核对发布条件。', format: 'markdown',
        materials: [{ ref: 1, text: '周五上线。' }, { ref: 2, text: '断网恢复尚未验证。' }],
        relations: [{ from: 1, to: 2, kind: 'parent-child', label: '上线前必须通过' }]
    }, simulationModels[0])
    const submitted = JSON.parse(preview.body)
    assert.equal(preview.byteLength, new TextEncoder().encode(preview.body).length)
    assert.deepEqual(submitted.messages, preview.messages)
    assert.deepEqual(submitted.messages.map(message => message.role), ['system', 'user'])
    assert.equal(JSON.parse(submitted.messages[1].content).relations[0].label, '上线前必须通过')
    assert.equal(submitted.model, preview.target.model)
    assert.equal(submitted.stream, true)
    assert.equal(submitted.max_tokens, preview.target.maxOutputTokens)
    assert.equal(preview.usage.total, preview.usage.input + preview.target.maxOutputTokens)
    assert.match(preview.usage.basis, /UTF-8/)
    assert.throws(() => { preview.messages[0].content = 'changed' })
    assert.throws(() => { preview.target.model = 'changed' })
    assert.equal(submitted.messages.length, 2)
})

test('invalid references fail locally and structured output is chosen before submission', () => {
    const input = { task: 'Summarize', format: 'text', materials: [{ ref: 1, text: 'A' }], relations: [] }
    assert.throws(() => prepareGeneration({ ...input, materials: [...input.materials, ...input.materials] }, simulationModels[0]), /refs/)
    assert.throws(() => prepareGeneration({ ...input, relations: [{ from: 1, to: 2, kind: 'parent-child' }] }, simulationModels[0]), /relation/)
    assert.throws(() => prepareGeneration({ ...input, focusRef: 9 }, simulationModels[0]), /focus/)
    assert.equal(JSON.parse(prepareGeneration(input, simulationModels[0]).body).response_format.type, 'json_schema')
    assert.equal(JSON.parse(prepareGeneration(input, simulationModels[1]).body).response_format, undefined)
    assert.equal(JSON.parse(prepareGeneration(input, { ...simulationModels[0], structuredOutput: 'json' }).body).response_format.type, 'json_object')
    assert.equal(prepareGeneration(input, { ...simulationModels[0], contextLimit: 16 }).usage.overLimit, true)
})
