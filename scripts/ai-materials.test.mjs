import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'constella-ai-materials-'))

await build({
    absWorkingDir: root,
    entryPoints: {
        materials: path.join(root, 'src/features/ai/materials.ts'),
        registry: path.join(root, 'src/plugins/aiRegistry.ts'),
        text: path.join(root, 'src/plugins/text/ai.ts'),
        markdown: path.join(root, 'src/plugins/markdown/ai.ts')
    },
    bundle: true,
    format: 'esm',
    outdir: temporaryDirectory,
    outExtension: { '.js': '.mjs' },
    platform: 'node',
    splitting: true
})

const [materials, registry, textModule, markdownModule] = await Promise.all(
    ['materials', 'registry', 'text', 'markdown'].map(async name =>
        import(pathToFileURL(path.join(temporaryDirectory, name + '.mjs')).href))
)

test.after(async () => rm(temporaryDirectory, { recursive: true, force: true }))

test('text nodes preserve literal contents and support whole documents and selections', async () => {
    registry.configureBuiltinAiAdapters([
        { kind: 'text', load: async () => textModule },
        { kind: 'markdown', load: async () => markdownModule }
    ])
    const result = await registry.loadBuiltinAiAdapter('text')
    assert.equal(result.adapter.kind, 'text')
    assert.deepEqual(result.adapter.extract('A [literal](https://example.invalid)'), { text: 'A [literal](https://example.invalid)' })
    assert.deepEqual(result.adapter.extract('prefix suffix', { document: 'prefix suffix', start: 7, end: 13 }), { text: 'suffix' })
    assert.match((await registry.loadBuiltinAiAdapter('unsupported')).reason, /not registered|unsupported/i)
})

test('markdown materials exclude link targets and reference definitions while keeping visible labels', () => {
    const document = '请看[验收清单](https://example.invalid/review)和![流程图](https://example.invalid/chart.png)\n\n[计划][plan]\n\n[plan]: https://example.invalid/plan\n\n直接访问 https://example.invalid/status'
    assert.deepEqual(markdownModule.default.extract(document), {
        text: '请看验收清单和流程图\n\n计划\n\n直接访问 https://example.invalid/status'
    })
})

test('empty image labels do not discard surrounding text or expose image destinations', () => {
    const document = 'Before ![](https://example.invalid/hidden?key=synthetic) after'
    assert.deepEqual(markdownModule.default.extract(document), { text: 'Before  after' })
    const targetStart = document.indexOf('https:')
    assert.equal('reason' in markdownModule.default.extract(document, {
        document, start: targetStart, end: document.length - 7
    }), true)
})

test('markdown selections use the complete source and distinguish link text from literal code', () => {
    const fragment = '[验收清单](https://example.invalid/review)'
    const tick = String.fromCharCode(96)
    const document = '看' + fragment + '，代码：' + tick + fragment + tick
    const linkStart = document.indexOf(fragment)
    const codeStart = document.lastIndexOf(fragment)
    assert.deepEqual(markdownModule.default.extract(document, {
        document, start: linkStart + 1, end: linkStart + fragment.length - 1
    }), { text: '验收清单' })
    assert.deepEqual(markdownModule.default.extract(document, {
        document, start: codeStart, end: codeStart + fragment.length
    }), { text: fragment })
    assert.deepEqual(markdownModule.default.extract(document, {
        document, start: codeStart + 1, end: codeStart + fragment.length - 1
    }), { text: '验收清单](https://example.invalid/review' })
})

test('unsupported markdown selections return a reason instead of widening their source range', () => {
    const document = 'A [broken](https://example.invalid'
    const stale = markdownModule.default.extract(document, { document: 'different', start: 2, end: 6 })
    assert.equal('reason' in stale, true)
    for (const range of [
        { document, start: -1, end: 2 },
        { document, start: 5, end: 4 },
        { document, start: 1.5, end: 4 },
        { document, start: 2, end: 6 }
    ]) assert.equal('text' in markdownModule.default.extract(document, range), false)
})

test('adapter loading is limited to configured built in kinds and invalidated by reload', async () => {
    let resolveOld
    registry.configureBuiltinAiAdapters([{ kind: 'text', load: () => new Promise(resolve => { resolveOld = resolve }) }])
    const oldLoad = registry.loadBuiltinAiAdapter('text')
    await Promise.resolve()
    registry.configureBuiltinAiAdapters([{ kind: 'text', load: async () => textModule }])
    resolveOld(textModule)
    assert.match((await oldLoad).reason, /reloaded/i)
    assert.equal((await registry.loadBuiltinAiAdapter('text')).adapter.kind, 'text')
    assert.match((await registry.loadBuiltinAiAdapter('external-plugin')).reason, /built-in/i)
})

test('adapter import failures stay closed until the built in modules reload', async () => {
    let attempts = 0
    registry.configureBuiltinAiAdapters([{ kind: 'markdown', load: async () => { attempts += 1; throw new Error('load failed') } }])
    const first = await registry.loadBuiltinAiAdapter('markdown')
    const second = await registry.loadBuiltinAiAdapter('markdown')
    assert.match(first.reason, /could not be loaded/i)
    assert.deepEqual(second, first)
    assert.equal(attempts, 1)
    registry.configureBuiltinAiAdapters([{ kind: 'markdown', load: async () => markdownModule }])
    assert.equal((await registry.loadBuiltinAiAdapter('markdown')).adapter.kind, 'markdown')
})

test('new built in node kinds grant AI capabilities through their registered adapters only', async () => {
    const adapter = { ...textModule.default, kind: 'outline' }
    registry.configureBuiltinAiAdapters([{ kind: 'outline', load: async () => ({ default: adapter }) }])
    assert.equal((await registry.loadBuiltinAiAdapter('outline')).adapter, adapter)
    assert.match((await registry.loadBuiltinAiAdapter('unregistered-external')).reason, /not registered/i)
    const result = materials.collectMaterials(
        [{ nodeId: 'outline' }],
        [{ id: 'outline', kind: 'outline', document: 'Outline content' }],
        [],
        new Map([['outline', adapter]])
    )
    assert.deepEqual(result.materials, [
        { ref: 1, nodeId: 'outline', kind: 'outline', scope: 'whole', text: 'Outline content' }
    ])
})

test('missing adapter modules and missing capabilities fail closed', async () => {
    const invalidModules = [
        {},
        { default: { ...textModule.default, kind: 'another-kind' } },
        { default: { ...textModule.default, extract: undefined } },
        { default: { ...textModule.default, formats: [] } },
        { default: { ...textModule.default, actions: [] } },
        { default: { ...textModule.default, actions: ['execute-host-code'] } }
    ]
    for (const module of invalidModules) {
        registry.configureBuiltinAiAdapters([{ kind: 'text', load: async () => module }])
        assert.equal('adapter' in await registry.loadBuiltinAiAdapter('text'), false)
    }
})

test('materials include each selected node once and sort directed branches before relations', () => {
    const adapter = textModule.default
    const nodes = [
        { id: 'child-b', kind: 'text', document: 'B' },
        { id: 'outside', kind: 'text', document: 'hidden' },
        { id: 'loose', kind: 'text', document: 'L' },
        { id: 'child-a', kind: 'text', document: 'A' },
        { id: 'root', kind: 'text', document: 'R' },
        { id: 'plugin', kind: 'notice-card', document: 'secret' }
    ]
    const edges = [
        { id: 'b-root', sourceId: 'child-b', targetId: 'root', relationKind: 'parent-child', startArrow: 'arrow', endArrow: 'none', label: 'second' },
        { id: 'unselected', sourceId: 'child-a', targetId: 'outside', relationKind: 'parent-child', endArrow: 'arrow', label: 'hidden' },
        { id: 'a-root', sourceId: 'root', targetId: 'child-a', relationKind: 'parent-child', endArrow: 'arrow', label: 'first' },
        { id: 'cross', sourceId: 'child-a', targetId: 'child-b', relationKind: 'bidirectional', label: 'shared' }
    ]
    const result = materials.collectMaterials(
        ['child-b', 'plugin', 'loose', 'child-a', 'root', 'root'].map(nodeId => ({ nodeId })),
        nodes,
        edges,
        new Map([['text', adapter]]),
        'child-a'
    )
    assert.deepEqual(result.materials, [
        { ref: 1, nodeId: 'root', kind: 'text', scope: 'whole', text: 'R' },
        { ref: 2, nodeId: 'child-a', kind: 'text', scope: 'whole', text: 'A' },
        { ref: 3, nodeId: 'child-b', kind: 'text', scope: 'whole', text: 'B' },
        { ref: 4, nodeId: 'loose', kind: 'text', scope: 'whole', text: 'L' }
    ])
    assert.deepEqual(result.relations, [
        { from: 1, to: 2, kind: 'parent-child', label: 'first' },
        { from: 1, to: 3, kind: 'parent-child', label: 'second' },
        { from: 2, to: 3, kind: 'bidirectional', label: 'shared' }
    ])
    assert.deepEqual(result.excluded, [{ nodeId: 'plugin', reason: 'This node type is not supported as an AI source.' }])
    assert.equal(result.focusRef, 2)
    assert.equal(result.materials.some(item => item.nodeId === 'outside'), false)
})

test('material fingerprints track source, scope, direction and label but ignore node presentation', () => {
    const adapter = textModule.default
    const selection = [{ nodeId: 'a' }, { nodeId: 'b' }]
    const nodes = [
        { id: 'a', kind: 'text', document: 'A' },
        { id: 'b', kind: 'text', document: 'B' }
    ]
    const edges = [{ id: 'edge', sourceId: 'a', targetId: 'b', relationKind: 'parent-child', endArrow: 'arrow', label: 'label' }]
    const adapters = new Map([['text', adapter]])
    const collect = (nextNodes = nodes, nextEdges = edges, nextSelection = selection) =>
        materials.collectMaterials(nextSelection, nextNodes, nextEdges, adapters)
    const original = collect().fingerprint
    assert.equal(collect(nodes.map(node => ({ ...node, x: 900, color: 'red' })), edges.map(edge => ({ ...edge, color: 'blue' }))).fingerprint, original)
    assert.notEqual(collect(nodes, [{ ...edges[0], label: 'changed' }]).fingerprint, original)
    assert.notEqual(collect(nodes, [{ ...edges[0], startArrow: 'arrow', endArrow: 'none' }]).fingerprint, original)
    assert.notEqual(collect(nodes.map(node => node.id === 'a' ? { ...node, document: 'changed' } : node)).fingerprint, original)
    assert.notEqual(collect(nodes, edges, [{ nodeId: 'a', range: { document: 'A', start: 0, end: 1 } }]).fingerprint, original)
})

test('material extraction rejects invalid selections and unsupported sources explicitly', () => {
    const result = materials.collectMaterials(
        [{ nodeId: 'stale', range: { document: 'old', start: 0, end: 3 } }, { nodeId: 'missing' }],
        [{ id: 'stale', kind: 'text', document: 'new' }],
        [],
        new Map([['text', textModule.default]])
    )
    assert.deepEqual(result.materials, [])
    assert.deepEqual(result.excluded, [
        { nodeId: 'stale', reason: 'The selected text can no longer be located. Select it again.' },
        { nodeId: 'missing', reason: 'The selected source node is unavailable.' }
    ])
})

test('markdown code and repeated links preserve the exact selected source characters', () => {
    const tick = String.fromCharCode(96)
    const document = '前文 [清单](https://example.invalid/secret)\n\n' + tick.repeat(3) + 'md\n' +
        '\\[清单\\](https://example.invalid/code)\n' + tick.repeat(3) + '\n\n[清单](https://example.invalid/other)'
    const codeStart = document.indexOf('\\[清单')
    assert.deepEqual(markdownModule.default.extract(document, {
        document, start: codeStart, end: codeStart + 35
    }), { text: '\\[清单\\](https://example.invalid/code' })
    const finalStart = document.lastIndexOf('[清单]')
    assert.deepEqual(markdownModule.default.extract(document, {
        document, start: finalStart + 2, end: document.length - 1
    }), { text: '单' })
})

test('markdown multiline quotes and lists retain selected text and exclude all hidden targets', () => {
    const document = '> 第一行[链接](https://example.invalid/a)\n> 第二行\n\n- 项目[甲](https://example.invalid/b)\n  续行[乙](https://example.invalid/c)\n- 下一项'
    const result = markdownModule.default.extract(document)
    assert.deepEqual(result, { text: '第一行链接\n第二行\n\n项目甲\n续行乙\n下一项' })
})

test('markdown source offsets remain exact across CRLF and surrogate pairs', () => {
    const document = '😀标题\r\n\r\n[清单](https://example.invalid/hidden)\r\n结束'
    const start = document.indexOf('单]')
    assert.deepEqual(markdownModule.default.extract(document, {
        document, start, end: document.indexOf('结束')
    }), { text: '单\r\n' })
})

test('markdown headings map visible hashes to the content rather than heading delimiters', () => {
    const document = '### ## #\n\n## # title # ##'
    const contentStart = 4
    assert.deepEqual(markdownModule.default.extract(document, {
        document, start: contentStart, end: contentStart + 2
    }), { text: '##' })
    assert.equal('reason' in markdownModule.default.extract(document, { document, start: 0, end: 2 }), true)
    assert.deepEqual(markdownModule.default.extract(document), { text: '##\n\n# title #' })
})

test('cycles and shared children are retained once and produce stable order regardless of selection order', () => {
    const nodes = ['a', 'b', 'c', 'd'].map(id => ({ id, kind: 'text', document: id }))
    const edges = [
        { id: 'ab', sourceId: 'a', targetId: 'b', relationKind: 'parent-child' },
        { id: 'bc', sourceId: 'b', targetId: 'c', relationKind: 'parent-child' },
        { id: 'ca', sourceId: 'c', targetId: 'a', relationKind: 'parent-child' },
        { id: 'dc', sourceId: 'd', targetId: 'c', relationKind: 'parent-child' }
    ]
    const selected = nodes.map(node => ({ nodeId: node.id }))
    const adapters = new Map([['text', textModule.default]])
    const first = materials.collectMaterials(selected, nodes, edges, adapters)
    const second = materials.collectMaterials([...selected].reverse(), [...nodes].reverse(), [...edges].reverse(), adapters)
    assert.equal(first.materials.length, 4)
    assert.equal(new Set(first.materials.map(item => item.nodeId)).size, 4)
    assert.equal(first.relations.length, 4)
    assert.equal(second.fingerprint, first.fingerprint)
})
