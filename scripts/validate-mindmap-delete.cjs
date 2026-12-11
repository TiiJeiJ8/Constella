const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const { parse, compileScript } = require('@vue/compiler-sfc')
const { createRenderer, h, nextTick, reactive } = require('vue')
const Y = require('yjs')

// Execute the production setup handlers without a browser or a second app.
// The custom renderer skips SVG painting; selection, menu and keyboard logic
// still run from the actual component and use its normal Vue lifecycle.
const srcRoot = path.resolve(__dirname, '../src')
const originalResolveFilename = Module._resolveFilename
const originalTsExtension = require.extensions['.ts']
const originalGlobals = Object.fromEntries(['window', 'document', 'Element', 'HTMLElement', 'Node', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame'].map(key => [key, globalThis[key]]))
const listeners = new Map()
const frames = new Map()
let nextFrameId = 0

class TestElement {
    constructor(tagName = 'DIV', attributes = {}) {
        this.tagName = tagName
        this.attributes = attributes
        this.isContentEditable = attributes.contenteditable === 'true'
    }
    getAttribute(name) { return this.attributes[name] ?? null }
    closest(selector) {
        return selector.split(',').some(part => {
            const trimmed = part.trim()
            const role = trimmed.match(/\[role\s*=\s*["']?([^"'\]]+)/)
            if (role) return this.attributes.role === role[1]
            if (trimmed.includes('[aria-modal')) return this.attributes['aria-modal'] === 'true'
            if (trimmed.includes('[contenteditable')) return this.isContentEditable
            if (/^(input|textarea|select)$/i.test(trimmed)) return this.tagName.toLowerCase() === trimmed.toLowerCase()
            return false
        }) ? this : null
    }
    contains(node) { return node === this }
    getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, width: 800, height: 600 } }
}

globalThis.Element = TestElement
globalThis.HTMLElement = TestElement
globalThis.Node = TestElement
globalThis.MutationObserver = class { observe() {} disconnect() {} }
globalThis.document = {
    activeElement: new TestElement('BODY'),
    documentElement: new TestElement('HTML'),
    hidden: false,
    addEventListener(type, listener) {
        const registered = listeners.get(`document:${type}`) || new Set()
        registered.add(listener)
        listeners.set(`document:${type}`, registered)
    },
    removeEventListener(type, listener) { listeners.get(`document:${type}`)?.delete(listener) }
}
globalThis.window = {
    addEventListener(type, listener) {
        const registered = listeners.get(type) || new Set()
        registered.add(listener)
        listeners.set(type, registered)
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener) },
    getSelection: () => null,
    matchMedia: () => ({ matches: true }),
}
globalThis.requestAnimationFrame = callback => {
    const id = ++nextFrameId
    frames.set(id, callback)
    return id
}
globalThis.cancelAnimationFrame = id => frames.delete(id)

Module._resolveFilename = function (request, parent, isMain, options) {
    const resolved = request.startsWith('@/') ? path.resolve(srcRoot, request.slice(2)) : request
    return originalResolveFilename.call(this, resolved, parent, isMain, options)
}
require.extensions['.ts'] = (loadedModule, filename) => {
    const source = fs.readFileSync(filename, 'utf8')
    loadedModule._compile(ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    }).outputText, filename)
}

function loadMindmapComponent() {
    const filename = path.join(srcRoot, 'features/mindmap/MindmapCanvas.vue')
    const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
    const script = compileScript(descriptor, { id: 'graph-delete-regression' })
    const compiled = ts.transpileModule(script.content, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    }).outputText
    const loaded = new Module(filename, module)
    loaded.filename = filename
    loaded.paths = Module._nodeModulePaths(path.dirname(filename))
    const nativeRequire = loaded.require.bind(loaded)
    loaded.require = request => {
        if (request === 'vue-i18n') return { useI18n: () => ({ t: key => key }) }
        if (request.endsWith('ContextMenu.vue')) return { default: { render: () => null } }
        // This Node harness exercises the real main-thread renderer fallback.
        // Vite owns the worker URL; import.meta cannot be loaded as CommonJS.
        return nativeRequire(request)
    }
    loaded._compile(compiled, filename)
    return { ...loaded.exports.default, render: () => null }
}

const renderer = createRenderer({
    patchProp() {},
    insert(node, parent) { parent.children.push(node); node.parent = parent },
    remove(node) {
        if (!node.parent) return
        node.parent.children = node.parent.children.filter(child => child !== node)
    },
    createElement: tag => ({ tag, children: [] }),
    createText: text => ({ text }),
    createComment: text => ({ text }),
    setText(node, text) { node.text = text },
    setElementText(node, text) { node.text = text },
    parentNode: node => node.parent,
    nextSibling: () => null,
})

function keyboardEvent(key, extra = {}) {
    return {
        key,
        code: key,
        target: document.activeElement,
        defaultPrevented: false,
        isComposing: false,
        repeat: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        preventDefault() { this.defaultPrevented = true },
        stopPropagation() {},
        ...extra,
    }
}

function dispatchKey(key, extra = {}) {
    const event = keyboardEvent(key, extra)
    for (const handler of listeners.get('keydown') || []) handler(event)
    return event
}

function pointerEvent(target) {
    return { target, clientX: 10, clientY: 20, preventDefault() {}, stopPropagation() {} }
}

function productionParentDeletion() {
    const filename = path.join(srcRoot, 'views/CanvasView.vue')
    const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
    const source = ts.createSourceFile(filename + '.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
    const names = new Set(['handleMindmapDeleteNodes', 'handleNodeDelete'])
    const selected = source.statements.filter(statement => ts.isFunctionDeclaration(statement) && names.has(statement.name?.text))
    assert.equal(selected.length, 2, 'production parent provides batch Graph deletion and shared node deletion')
    const exported = selected.map(statement => statement.getText(source)).join('\n') + '\nreturn { handleMindmapDeleteNodes };'
    const javascript = ts.transpileModule(exported, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText
    return new Function('canEditCanvas', 'yjs', 'yjsNodes', 'yjsEdges', 'canvasNodes', 'selectedNodeIdList', 'handleMindmapSelect', javascript)
}

async function main() {
    const deletions = []
    const selections = []
    const props = reactive({
        nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }],
        links: [],
        activeTool: 'pointer',
        relationKind: 'parent-child',
        viewSettings: { filterText: '', showLabels: true, showLinks: true, physics: false, repulsion: 65, strength: 45, length: 100, gravity: 20, damping: 0.82, alphaDecay: 0.986, nodeScale: 1, linkWidth: 1, fontScale: 1 },
        readOnly: false,
        isEditorOpen: false,
        onDeleteNodes: ids => deletions.push([...ids]),
        onSelect: ids => selections.push([...ids]),
    })
    const component = loadMindmapComponent()
    const app = renderer.createApp({ render: () => h(component, props) })
    app.mount({ children: [] })
    await nextTick()
    const state = app._instance.subTree.component.setupState
    const body = document.activeElement
    const select = () => state.setSelectedNodes(['a', 'b'])
    const totalDeleted = () => deletions.length
    assert.ok(listeners.get('keydown')?.size, 'Graph registers a keyboard handler')

    for (const key of ['Delete', 'Backspace']) {
        select()
        state.pendingSourceId = 'a'
        state.hoveredId = 'b'
        const before = totalDeleted()
        const event = dispatchKey(key)
        assert.deepEqual(deletions[before], ['a', 'b'], `${key} emits all selected node IDs once`)
        assert.equal(totalDeleted(), before + 1)
        assert.deepEqual(state.selectedIds, [], `${key} clears local selection`)
        assert.equal(state.pendingSourceId, null, `${key} clears a deleted pending link endpoint`)
        assert.equal(state.hoveredId, null, `${key} clears a deleted hover target`)
        assert.deepEqual(selections[selections.length - 1], [], `${key} clears awareness selection through the existing event`)
        assert.equal(event.defaultPrevented, true)
    }
    const beforeEmpty = totalDeleted()
    const noSelectionEvent = dispatchKey('Delete')
    assert.equal(totalDeleted(), beforeEmpty, 'no selection emits no deletion')
    assert.equal(noSelectionEvent.defaultPrevented, false, 'no selection leaves the key available to its owner')

    select()
    for (const [name, attributes] of [
        ['INPUT', {}], ['TEXTAREA', {}], ['SELECT', {}],
        ['DIV', { contenteditable: 'true' }], ['DIV', { role: 'textbox' }], ['DIV', { role: 'dialog' }], ['DIV', { 'aria-modal': 'true' }],
    ]) {
        document.activeElement = new TestElement(name, attributes)
        const before = totalDeleted()
        dispatchKey('Backspace')
        assert.equal(totalDeleted(), before, `${name} ${JSON.stringify(attributes)} keeps its editing/navigation keys`)
    }
    document.activeElement = body
    const beforeInputTarget = totalDeleted()
    dispatchKey('Delete', { target: new TestElement('INPUT') })
    assert.equal(totalDeleted(), beforeInputTarget, 'an input event target suppresses deletion independently of activeElement')
    for (const extra of [{ isComposing: true }, { repeat: true }, { defaultPrevented: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
        const before = totalDeleted()
        dispatchKey('Delete', extra)
        assert.equal(totalDeleted(), before, `non-plain deletion is ignored: ${JSON.stringify(extra)}`)
    }
    const beforeArrow = totalDeleted()
    dispatchKey('ArrowLeft')
    assert.equal(totalDeleted(), beforeArrow, 'left-arrow navigation does not delete nodes')

    props.isEditorOpen = true
    await nextTick()
    const beforeEditor = totalDeleted()
    dispatchKey('Delete')
    assert.equal(totalDeleted(), beforeEditor, 'an open node editor suppresses graph deletion even without an input focus')
    props.isEditorOpen = false
    props.readOnly = true
    await nextTick()
    const beforeReadOnly = totalDeleted()
    dispatchKey('Backspace')
    assert.equal(totalDeleted(), beforeReadOnly, 'read-only graph blocks keyboard deletion')
    assert.equal(state.canvasContextMenuItems.some(item => item.id === 'selection-delete'), false, 'read-only canvas menu omits selection deletion')
    assert.equal(state.nodeContextMenuItems().some(item => item.id === 'selection-delete'), false, 'read-only node menu omits selection deletion')
    state.onNodeContextMenu(pointerEvent(body), 'a')
    state.handleContextMenuSelect('selection-delete')
    assert.equal(totalDeleted(), beforeReadOnly, 'read-only graph rejects a programmatic or stale menu delete action')
    assert.deepEqual(state.selectedIds, ['a', 'b'], 'a rejected deletion preserves selection')
    props.readOnly = false
    await nextTick()

    select()
    state.onNodeContextMenu(pointerEvent(body), 'a')
    assert.deepEqual(state.selectedIds, ['a', 'b'], 'right-clicking a selected member preserves the full selection')
    assert.ok(state.activeContextMenuItems.some(item => item.id === 'selection-delete'), 'node menu exposes delete selected nodes')
    const beforeMenu = totalDeleted()
    state.handleContextMenuSelect('selection-delete')
    assert.deepEqual(deletions[beforeMenu], ['a', 'b'], 'node context action deletes the full selection')
    assert.equal(state.contextMenu.open, false)
    assert.deepEqual(state.selectedIds, [])

    select()
    const svg = new TestElement('SVG')
    state.svgRef = svg
    state.onCanvasContextMenu(pointerEvent(svg))
    assert.ok(state.activeContextMenuItems.some(item => item.id === 'selection-delete'), 'empty-space menu exposes delete selected nodes')
    const beforeCanvasMenu = totalDeleted()
    state.handleContextMenuSelect('selection-delete')
    assert.deepEqual(deletions[beforeCanvasMenu], ['a', 'b'], 'empty-space action deletes the selected nodes')

    select()
    state.onNodeContextMenu(pointerEvent(body), 'c')
    assert.deepEqual(state.selectedIds, ['c'], 'right-clicking an unselected node targets only that node')
    app.unmount()
    assert.equal(listeners.get('keydown')?.size || 0, 0, 'unmount removes keyboard handling')
    assert.equal(frames.size, 0, 'unmount leaves no force animation frames')

    // Use the exact parent transaction body and real production Yjs composables.
    const { useYjsNodes } = require('../src/composables/useYjsNodes.ts')
    const { useYjsEdges } = require('../src/composables/useYjsEdges.ts')
    for (const fixture of [
        { ids: ['a', 'b', 'a', 'missing'], remainingNodes: ['c', 'd'], remainingEdges: ['cd'], remainingSelection: ['d'] },
        { ids: ['a'], remainingNodes: ['b', 'c', 'd'], remainingEdges: ['bc', 'cd'], remainingSelection: ['b', 'd'] },
    ]) {
        const doc = new Y.Doc()
        const seedNodes = doc.getMap('nodes')
        const seedEdges = doc.getMap('edges')
        for (const id of ['a', 'b', 'c', 'd']) {
            const node = new Y.Map()
            node.set('content', new Y.Map([['kind', 'text']]))
            node.set('contentText', new Y.Text(id))
            seedNodes.set(id, node)
        }
        for (const [id, sourceId, targetId] of [['ab', 'a', 'b'], ['bc', 'b', 'c'], ['cd', 'c', 'd']]) {
            seedEdges.set(id, new Y.Map([['sourceId', sourceId], ['targetId', targetId]]))
        }
        let yjsNodes, yjsEdges
        const composableHost = renderer.createApp({
            setup() {
                yjsNodes = useYjsNodes({ getDoc: () => doc, additionalTrackedMaps: () => [seedEdges] })
                yjsEdges = useYjsEdges({ getDoc: () => doc })
                return () => null
            }
        })
        composableHost.mount({ children: [] })
        yjsNodes.initialize()
        yjsEdges.initialize()
        const canEditCanvas = { value: true }
        const selection = { value: ['a', 'b', 'd'] }
        const updateSelection = ids => { selection.value = ids }
        const canvasNodes = { value: yjsNodes.nodes.value }
        const parent = productionParentDeletion()(canEditCanvas, { doc }, yjsNodes, yjsEdges, canvasNodes, selection, updateSelection)
        let graphTransactions = 0
        doc.on('afterTransaction', transaction => {
            if (transaction.changed.has(seedNodes) || transaction.changed.has(seedEdges)) graphTransactions += 1
        })
        parent.handleMindmapDeleteNodes(fixture.ids)
        assert.deepEqual(Array.from(seedNodes.keys()).sort(), fixture.remainingNodes)
        assert.deepEqual(Array.from(seedEdges.keys()), fixture.remainingEdges, 'deletion removes incident edges and leaves unrelated edges')
        assert.equal(graphTransactions, 1, 'nodes and incident edges delete in one Yjs transaction')
        assert.deepEqual(selection.value, fixture.remainingSelection, 'parent keeps surviving selected nodes')
        assert.equal(yjsNodes.canUndo.value, true)
        yjsNodes.undo()
        assert.deepEqual(Array.from(seedNodes.keys()).sort(), ['a', 'b', 'c', 'd'], 'one undo restores all deleted nodes')
        assert.deepEqual(Array.from(seedEdges.keys()).sort(), ['ab', 'bc', 'cd'], 'one undo restores all incident edges')
        yjsNodes.redo()
        assert.deepEqual(Array.from(seedNodes.keys()).sort(), fixture.remainingNodes, 'one redo deletes the same nodes')
        assert.deepEqual(Array.from(seedEdges.keys()), fixture.remainingEdges)
        canEditCanvas.value = false
        parent.handleMindmapDeleteNodes(['c', 'd'])
        assert.deepEqual(Array.from(seedNodes.keys()).sort(), fixture.remainingNodes, 'parent independently enforces write permission')
        composableHost.unmount()
        doc.destroy()
    }
    console.log('Graph production deletion passed: Delete/Backspace guards, menus and multi-selection, one-transaction node/edge deletion, undo/redo, permission and lifecycle cleanup.')
}

main().catch(error => {
    console.error(error)
    process.exitCode = 1
}).finally(() => {
    Module._resolveFilename = originalResolveFilename
    if (originalTsExtension) require.extensions['.ts'] = originalTsExtension
    else delete require.extensions['.ts']
    Object.entries(originalGlobals).forEach(([key, value]) => {
        if (value === undefined) delete globalThis[key]
        else globalThis[key] = value
    })
})
