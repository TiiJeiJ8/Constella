// Execute the production context-menu -> clipboard -> document-write chain.
// No browser/native clipboard is claimed: clipboard and node/edge ports are controlled.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const assert = require('node:assert/strict')
const { computed } = require('vue')
const { createI18n } = require('vue-i18n')

const root = path.resolve(__dirname, '..')
const output = path.resolve(process.argv.find(arg => arg.startsWith('--out='))?.slice(6) || path.join(root, '.cache/regressions/canvas-clipboard', 'run-' + Date.now()))
const results = []
const expectedWarnings = []
const controlledConsole = { ...console, warn: (...values) => expectedWarnings.push(values.map(value => value?.message || String(value)).join(' ')) }
function script(file) {
    const text = fs.readFileSync(path.join(root, file), 'utf8')
    return file.endsWith('.vue') ? text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1] : text
}
function production(file, names, globals) {
    const source = script(file)
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const selected = ast.statements.filter(statement => ts.isFunctionDeclaration(statement)
        ? names.includes(statement.name?.text)
        : ts.isVariableStatement(statement) && statement.declarationList.declarations.some(d => names.includes(d.name.getText(ast))))
    const code = selected.map(statement => statement.getText(ast)).join('\n')
    const compiled = ts.transpileModule(code + '\nObject.assign(exports, {' + names.join(',') + '});', {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText
    const scope = { exports: {}, console, ...globals }
    vm.runInNewContext(compiled, scope, { filename: file })
    return scope.exports
}
function clone(value) { return JSON.parse(JSON.stringify(value)) }
async function check(name, run) {
    try { await run(); results.push({ name, passed: true }) }
    catch (error) { results.push({ name, passed: false, error: error.message }) }
}

;(async () => {
    const helpers = production('src/utils/canvasClipboard.ts', ['getSelectionObjects', 'remapSelectionEdges'], {})
    const catalogs = Object.fromEntries(['zh-CN', 'en-US'].map(locale => [locale, JSON.parse(fs.readFileSync(path.join(root, 'src/locales', locale + '.json'), 'utf8'))]))
    let clipboard = ''
    const writes = { nodes: [], edges: [] }, toasts = [], transactions = []
    const originalNodes = [
        { id: 'one', x: 120, y: -20, width: 100, height: 70, rotation: 15, content: { kind: 'text', data: '甲' } },
        { id: 'two', x: 340, y: 90, width: 90, height: 60, content: { kind: 'markdown', data: '**乙**' } }
    ]
    const originalEdges = [{ id: 'edge', sourceId: 'one', targetId: 'two', type: 'bezier', color: '#db0000', colorMode: 'custom', strokeWidth: 2 }]
    const i18n = createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: false, messages: catalogs, missingWarn: false, fallbackWarn: false })
    const ports = {
        ...helpers, console: controlledConsole,
        canvasNodes: { value: clone(originalNodes) }, canvasEdges: { value: clone(originalEdges) }, canEditCanvas: { value: true },
        yjsNodes: { createNode(node) { writes.nodes.push(node) } },
        yjsEdges: { createEdge(edge) { writes.edges.push(edge) } },
        yjs: { doc: { transact(run) { transactions.push('transaction'); run() } } },
        navigator: { clipboard: { async writeText(value) { clipboard = value }, async readText() { return clipboard } } },
        t: (key, params) => i18n.global.t(key, params ? clone(params) : {}),
        toast: { success(message) { toasts.push({ type: 'success', message }) }, error(message) { toasts.push({ type: 'error', message }) } }
    }
    const handlers = production('src/views/CanvasView.vue', ['cloneNodeForClipboard', 'handleObjectsCopy', 'createDuplicatedNodes', 'handleCanvasPaste'], ports)
    await handlers.handleObjectsCopy({ nodeIds: ['one', 'two'], edgeIds: [] })
    await check('copy success resolves the Chinese and English message', () => {
        assert.equal(toasts[0]?.message, '已复制所选对象')
        for (const locale of ['zh-CN', 'en-US']) for (const key of ['copied', 'copyFailed', 'pasted', 'pasteFailed']) assert.ok(catalogs[locale].canvas.toast[key], locale + ' ' + key)
    })
    const pending = []
    const stage = { getPointerPosition: () => ({ x: 640, y: 420 }), x: () => -120, y: () => 80, scaleX: () => 0.5, scaleY: () => 0.5 }
    const contextMenu = { value: {} }
    const stageHandlers = production('src/components/canvas/CanvasStage.vue', ['handleStageContextMenu', 'handleContextMenuSelect'], {
        props: { isEditorOpen: false, isReadOnly: false }, stageRef: { value: { getNode: () => stage } }, contextMenu,
        canvasContextItems: () => [{ id: 'canvas-paste' }], closeContextMenu() {},
        openContextMenu(target) { contextMenu.value.target = target }, isContextMenuActionAllowed: () => true,
        emit(name, payload) { if (name === 'canvas-paste') pending.push(handlers.handleCanvasPaste(payload)) }
    })
    stageHandlers.handleStageContextMenu({ target: stage })
    stageHandlers.handleContextMenuSelect('canvas-paste')
    await Promise.all(pending)
    await check('pan/zoom right-click paste anchors the copied selection at the pointer world coordinate', () => {
        assert.equal(writes.nodes.length, 2)
        assert.deepEqual(writes.nodes.map(node => ({ x: node.x, y: node.y })), [{ x: 1520, y: 680 }, { x: 1740, y: 790 }])
        assert.equal(writes.nodes[0].rotation, 15)
        assert.deepEqual(clone(writes.nodes.map(node => node.content)), originalNodes.map(node => node.content))
        assert.deepEqual(ports.canvasNodes.value, originalNodes)
    })
    await check('pasted connection maps to new nodes without changing edge styling or original data', () => {
        assert.equal(writes.edges.length, 1)
        assert.equal(writes.edges[0].sourceId, writes.nodes[0].id)
        assert.equal(writes.edges[0].targetId, writes.nodes[1].id)
        assert.equal(writes.edges[0].color, '#db0000')
        assert.equal(writes.edges[0].colorMode, 'custom')
        assert.deepEqual(ports.canvasEdges.value, originalEdges)
    })
    await check('successful paste reports a localized success notification', () => assert.equal(toasts.at(-1)?.message, '已粘贴 3 个对象'))
    await check('read-only paste does not read or write clipboard/document', async () => {
        ports.canEditCanvas.value = false
        const count = writes.nodes.length
        let reads = 0
        const readText = ports.navigator.clipboard.readText
        ports.navigator.clipboard.readText = async () => { reads++; return clipboard }
        await handlers.handleCanvasPaste({ x: 0, y: 0 })
        assert.equal(writes.nodes.length, count)
        assert.equal(reads, 0)
        ports.navigator.clipboard.readText = readText
        ports.canEditCanvas.value = true
    })
    await check('single-node paste uses a negative world coordinate without moving the original', async () => {
        await handlers.handleObjectsCopy({ nodeIds: ['one'], edgeIds: [] })
        await handlers.handleCanvasPaste({ x: -500, y: 200 })
        assert.equal(writes.nodes.at(-1).x, -500)
        assert.equal(writes.nodes.at(-1).y, 200)
        assert.deepEqual(ports.canvasNodes.value, originalNodes)
        assert.equal(toasts.at(-1).message, '已粘贴 1 个对象')
    })
    await check('edge-only paste retains existing endpoints and reports one object', async () => {
        await handlers.handleObjectsCopy({ nodeIds: [], edgeIds: ['edge'] })
        const count = writes.nodes.length
        await handlers.handleCanvasPaste({ x: 999, y: 999 })
        assert.equal(writes.nodes.length, count)
        assert.equal(writes.edges.at(-1).sourceId, 'one')
        assert.equal(writes.edges.at(-1).targetId, 'two')
        assert.equal(toasts.at(-1).message, '已粘贴 1 个对象')
    })
    await check('duplicate keeps its intentional 24-world-pixel offset', () => {
        handlers.createDuplicatedNodes(originalNodes)
        assert.equal(writes.nodes.at(-2).x, 144)
        assert.equal(writes.nodes.at(-2).y, 4)
        assert.equal(writes.nodes.at(-1).x, 364)
        assert.equal(writes.nodes.at(-1).y, 114)
    })
    await check('invalid clipboard cannot create nodes and gives an error notification', async () => {
        clipboard = '{"nodes":[null],"edges":[]}'
        const count = writes.nodes.length
        await handlers.handleCanvasPaste({ x: 0, y: 0 })
        assert.equal(writes.nodes.length, count)
        assert.equal(toasts.at(-1).type, 'error')
    })
    await check('clipboard read errors produce a localized error message', async () => {
        ports.navigator.clipboard.readText = async () => { throw Error('denied') }
        await handlers.handleCanvasPaste({ x: 0, y: 0 })
        assert.deepEqual(toasts.at(-1), { type: 'error', message: '无法粘贴所选对象，请检查剪贴板内容或权限' })
    })
    await check('selected straight/bezier/step outlines keep geometry, styling and hit testing at every zoom', () => {
        const source = fs.readFileSync(path.join(root, 'src/components/canvas/EdgeRenderer.vue'), 'utf8')
        assert.match(source, /v-if="isSelected[\s\S]*?:config="selectionOutlineConfig"/)
        for (const type of ['straight', 'bezier', 'step']) for (const scale of [0.1, 0.5, 1, 4]) {
            const props = { edge: { ...originalEdges[0], type, dashArray: [8, 4] }, sourceNode: null, targetNode: null, stageScale: scale, isSelected: true }
            const render = production('src/components/canvas/EdgeRenderer.vue', ['edgeColor', 'sourcePoint', 'targetPoint', 'straightLineConfig', 'bezierPath', 'bezierPathConfig', 'stepLineConfig', 'selectionOutlineConfig'], {
                props, computed, resolveCanvasEdgeColor: color => color, DEFAULT_CANVAS_EDGE_COLOR: '#000000'
            })
            const base = render[type === 'bezier' ? 'bezierPathConfig' : type === 'step' ? 'stepLineConfig' : 'straightLineConfig'].value
            const halo = render.selectionOutlineConfig.value
            assert.equal(halo.data, base.data)
            assert.deepEqual(halo.points, base.points)
            assert.deepEqual(halo.dash, base.dash)
            assert.equal(halo.listening, false)
            assert.equal(halo.hitStrokeWidth, 0)
            assert.ok(Math.abs(halo.strokeWidth * scale - props.edge.strokeWidth * scale - 3) < 1e-8)
            assert.equal(base.stroke, '#db0000')
            assert.equal(base.hitStrokeWidth, 20)
            assert.equal(props.edge.color, '#db0000')
        }
    })
    const result = { at: new Date().toISOString(), passed: results.every(result => result.passed), scope: 'Production function/config execution with controlled clipboard and persistence ports; no native OS clipboard claim.', checks: results, expectedWarnings }
    fs.mkdirSync(output, { recursive: true })
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n')
    console.log(JSON.stringify(result))
    if (!result.passed) process.exitCode = 1
})().catch(error => { console.error(error); process.exitCode = 1 })
