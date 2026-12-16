import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const require = createRequire(import.meta.url)
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const output = path.join(temporaryDirectory('ai-templates'), 'templates.mjs')
await build({ entryPoints: ['src/features/ai/templates.ts'], bundle: true, platform: 'node', format: 'esm', outfile: output })
const { createAiTemplateLibrary } = await import(pathToFileURL(output).href)

test('saved personal templates survive a new login only for the same verified service and account', () => {
    const data = new Map()
    const storage = { getItem: key => data.get(key) || null, setItem: (key, value) => data.set(key, value) }
    const first = createAiTemplateLibrary(true, { scope: '["service-a","user-a"]', storage })
    assert.equal(first.save('发布检查', '核对上线事项。'), true)
    first.clear()
    assert.deepEqual(first.templates.value, [])
    const again = createAiTemplateLibrary(true, { scope: '["service-a","user-a"]', storage })
    assert.deepEqual(again.templates.value, [{ name: '发布检查', task: '核对上线事项。' }])
    assert.deepEqual(createAiTemplateLibrary(true, { scope: '["service-b","user-a"]', storage }).templates.value, [])
    assert.deepEqual(createAiTemplateLibrary(true, { scope: '["service-a","user-b"]', storage }).templates.value, [])
    assert.equal(again.remove(0), true)
    assert.deepEqual(createAiTemplateLibrary(true, { scope: '["service-a","user-a"]', storage }).templates.value, [])
})
