const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const { parse, compileScript } = require('@vue/compiler-sfc')
const { baseParse } = require('@vue/compiler-dom')
const Vue = require('vue')
const { createRenderer, h, nextTick, reactive, ref, watch, onMounted, onUnmounted } = Vue

// Run the real Graph setup/force engine and CanvasView's production size
// lifecycle. Rendering is minimal; browser pixel/geometry acceptance is separate.
const srcRoot = path.resolve(__dirname, '../src')
const originalResolve = Module._resolveFilename
const originalTsExtension = require.extensions['.ts']
const globalNames = ['window', 'document', 'Element', 'HTMLElement', 'Node', 'ResizeObserver', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame']
const originalGlobals = Object.fromEntries(globalNames.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
const listeners = new Map()
const documentListeners = new Map()
const observers = []
const frames = new Map()
let frameId = 0
let now = 0

class TestElement {
    constructor(tag = 'DIV', width = 900, height = 600) {
        this.tag = tag
        this.tagName = tag.toUpperCase()
        this.clientWidth = width
        this.clientHeight = height
        this.children = []
        this.props = {}
    }
    getBoundingClientRect() { return { left: 40, top: 70, width: this.clientWidth, height: this.clientHeight } }
    closest() { return null }
    contains(node) { return node === this }
    focus() { document.activeElement = this }
    setPointerCapture() {}
    releasePointerCapture() {}
    getAttribute() { return null }
}
class TestResizeObserver {
    constructor(callback) { this.callback = callback; this.targets = new Set(); this.disconnected = false; observers.push(this) }
    observe(target) { this.targets.add(target); this.disconnected = false }
    disconnect() { this.targets.clear(); this.disconnected = true }
    fire() { if (!this.disconnected) this.callback([...this.targets].map(target => ({ target }))) }
}
Object.assign(globalThis, {
    Element: TestElement, HTMLElement: TestElement, Node: TestElement,
    ResizeObserver: TestResizeObserver,
    MutationObserver: class { observe() {} disconnect() {} },
    document: {
        activeElement: new TestElement('body'), documentElement: new TestElement('html'),
        addEventListener(type, listener) {
            const registered = documentListeners.get(type) || new Set()
            registered.add(listener)
            documentListeners.set(type, registered)
        },
        removeEventListener(type, listener) { documentListeners.get(type)?.delete(listener) },
    },
    window: {
        addEventListener(type, listener) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(listener) },
        removeEventListener(type, listener) { listeners.get(type)?.delete(listener) },
        matchMedia: () => ({ matches: true }),
    },
    requestAnimationFrame(callback) { const id = ++frameId; frames.set(id, callback); return id },
    cancelAnimationFrame(id) { frames.delete(id) },
})

function transpile(source) {
    return ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
}
Module._resolveFilename = function (request, parent, isMain, options) {
    return originalResolve.call(this, request.startsWith('@/') ? path.resolve(srcRoot, request.slice(2)) : request, parent, isMain, options)
}
require.extensions['.ts'] = (loaded, filename) => loaded._compile(transpile(fs.readFileSync(filename, 'utf8')), filename)

const renderer = createRenderer({
    patchProp(node, key, _previous, value) { node.props[key] = value },
    insert(node, parent) { parent.children.push(node); node.parent = parent },
    remove(node) { if (node.parent) node.parent.children = node.parent.children.filter(child => child !== node) },
    createElement: tag => new TestElement(tag),
    createText: text => ({ text, children: [] }), createComment: text => ({ text, children: [] }),
    setText(node, text) { node.text = text }, setElementText(node, text) { node.text = text },
    parentNode: node => node.parent, nextSibling: () => null,
})

function loadGraph() {
    const filename = path.join(srcRoot, 'features/mindmap/MindmapCanvas.vue')
    const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
    const script = compileScript(descriptor, { id: 'graph-creation-origin' })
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
    loaded._compile(transpile(script.content), filename)
    return { ...loaded.exports.default, render: () => null }
}

async function advanceFrames(count) {
    for (let index = 0; index < count && frames.size; index += 1) {
        const callbacks = [...frames.values()]
        frames.clear()
        now += 16.667
        callbacks.forEach(callback => callback(now))
        await nextTick()
    }
}

async function checkGraph() {
    const { createDefaultMindmapViewSettings } = require(path.join(srcRoot, 'features/mindmap/viewSettings.ts'))
    let created
    const props = reactive({
        nodes: [], links: [], activeTool: 'create-node', relationKind: 'parent-child',
        viewSettings: createDefaultMindmapViewSettings(),
        onAddRoot: payload => { created = payload },
    })
    const component = loadGraph()
    const app = renderer.createApp({ render: () => h(component, props) })
    app.mount({ children: [] })
    const state = app._instance.subTree.component.setupState
    const svg = Vue.markRaw(new TestElement('svg'))
    state.svgRef = svg
    await nextTick()
    await nextTick()
    assert.deepEqual({ ...state.viewport }, { x: 450, y: 300, scale: 1 }, 'empty Graph maps its force origin to the screen center on mount')
    state.onBackgroundPointerDown({ button: 0, target: svg, clientX: 490, clientY: 370 })
    assert.deepEqual(created, { seedPosition: { x: 0, y: 0 } }, 'screen-center creation uses the force origin, not a top-left screen coordinate')
    props.nodes = [{ id: 'new-root', label: 'New root', seedPosition: created.seedPosition }]
    await nextTick()
    const advancedFrom = now
    await advanceFrames(180)
    assert.ok(now > advancedFrom, 'the real force engine advances after new node insertion')
    const node = state.simulationNodes.find(item => item.id === 'new-root')
    assert.ok(node)
    assert.ok(Math.abs(node.x * state.viewport.scale + state.viewport.x - 450) < 0.01, 'center-created node remains horizontally centered under force')
    assert.ok(Math.abs(node.y * state.viewport.scale + state.viewport.y - 300) < 0.01, 'center-created node remains vertically centered under force')

    props.viewSettings.physics = false
    props.nodes = [{ id: 'offset', label: 'Offset node', seedPosition: { x: 240, y: -120 } }]
    await nextTick()
    state.fit()
    const fitted = state.simulationNodes[0]
    assert.ok(Math.abs(fitted.x * state.viewport.scale + state.viewport.x - 450) < 0.01, 'nonempty fit continues centering content')
    assert.ok(Math.abs(fitted.y * state.viewport.scale + state.viewport.y - 300) < 0.01, 'nonempty fit retains its existing geometry')
    props.nodes = []
    await nextTick()
    svg.clientWidth = 1200
    svg.clientHeight = 800
    state.fit()
    assert.deepEqual({ ...state.viewport }, { x: 600, y: 400, scale: 1 }, 'empty fit after deletion/resize restores a centered force origin')
    app.unmount()
    assert.equal(frames.size, 0, 'Graph cleanup cancels scheduled animation frames')
    assert.equal(documentListeners.get('visibilitychange')?.size || 0, 0, 'Graph cleanup removes document visibility listeners')
}

function loadParentLifecycle(dependencies) {
    const filename = path.join(srcRoot, 'views/CanvasView.vue')
    const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
    const source = ts.createSourceFile(filename + '.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
    const functions = new Set(['updateCanvasAreaSize', 'getMindmapCanvasPosition', 'createMindmapNode', 'randomMindmapNodeId', 'handleMindmapAddRoot', 'handleStageTransform'])
    const statements = source.statements.filter(statement => {
        if (ts.isFunctionDeclaration(statement)) return functions.has(statement.name?.text) || /CanvasArea/.test(statement.name?.text || '')
        if (ts.isVariableStatement(statement)) return statement.declarationList.declarations.some(declaration => /^canvasArea|^themeObserver$|^cancelEditorWarmup$|^cancelStartupReveal$/.test(declaration.name.getText(source)))
        if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false
        const call = statement.expression
        return ['onMounted', 'onUnmounted'].includes(call.expression.getText(source))
            || (call.expression.getText(source) === 'watch' && call.arguments[0]?.getText(source).includes('canvasAreaRef'))
    })
    assert.ok(statements.some(statement => statement.getText(source).includes('function handleMindmapAddRoot')), 'parent root insertion comes from production')
    const body = statements.map(statement => statement.getText(source)).join('\n')
        + '\nreturn { canvasAreaRef, canvasAreaSize, handleMindmapAddRoot, handleStageTransform };'
    return new Function(...Object.keys(dependencies), transpile(body))(...Object.values(dependencies))
}

function findTemplateElement(node, tag) {
    if (node.type === 1 && node.tag === tag) return node
    for (const child of node.children || []) {
        const found = findTemplateElement(child, tag)
        if (found) return found
    }
    return null
}

function productionCanvasCamera(parent, stagePosition, stageScale) {
    const filename = path.join(srcRoot, 'components/canvas/CanvasStage.vue')
    const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
    const source = ts.createSourceFile(filename + '.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
    const declarations = source.statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations])
    const propsCall = declarations.find(declaration => declaration.name.getText(source) === 'props')?.initializer
    assert.ok(propsCall && ts.isCallExpression(propsCall), 'CanvasStage declares production props')
    const viewportProp = propsCall.arguments[0].properties.find(property => property.name?.getText(source) === 'initialViewport')
    assert.ok(viewportProp, 'CanvasStage accepts a previous viewport on remount')
    const defaultProp = viewportProp.initializer.properties.find(property => property.name?.getText(source) === 'default')
    const defaultCamera = new Function(`return (${defaultProp.initializer.getText(source)})();`)()
    const stageStatement = source.statements.find(statement => ts.isVariableStatement(statement)
        && statement.declarationList.declarations.some(declaration => declaration.name.getText(source) === 'stageConfig'))
    const emitTransform = source.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === 'emitStageTransform')
    assert.ok(stageStatement && emitTransform)
    const makeStage = new Function('props', 'ref', 'emit', transpile(stageStatement.getText(source) + '\n' + emitTransform.getText(source)
        + '\nreturn { stageConfig, emitStageTransform };'))
    const emit = (event, value) => { if (event === 'stage-transform') parent.handleStageTransform(value) }
    const original = makeStage({ initialViewport: defaultCamera }, ref, emit)
    assert.deepEqual(defaultCamera, { x: 0, y: 0, scale: 1 }, 'Canvas camera default remains compatible')
    Object.assign(original.stageConfig.value, { x: -200, y: -50, scaleX: 2, scaleY: 2 })
    original.emitStageTransform()
    assert.deepEqual(stagePosition.value, { x: -200, y: -50 }, 'the real stage transform handler records Canvas pan before switching to Graph')
    assert.equal(stageScale.value, 2, 'the real stage transform handler records Canvas scale')

    const view = parse(fs.readFileSync(path.join(srcRoot, 'views/CanvasView.vue'), 'utf8')).descriptor
    const canvas = findTemplateElement(baseParse(view.template.content), 'CanvasStage')
    const initialBinding = canvas.props.find(property => property.type === 7 && property.name === 'bind' && property.arg?.content === 'initial-viewport')
    assert.ok(initialBinding, 'CanvasView forwards its saved camera to CanvasStage')
    const initialViewport = new Function('stagePosition', 'stageScale', `return (${initialBinding.exp.content});`)(stagePosition.value, stageScale.value)
    const remounted = makeStage({ initialViewport }, ref, emit)
    assert.deepEqual(
        ['x', 'y', 'scaleX', 'scaleY'].map(key => remounted.stageConfig.value[key]),
        [-200, -50, 2, 2],
        'switching Graph back to Canvas restores the previous camera instead of resetting to top-left',
    )
    remounted.emitStageTransform()
    assert.deepEqual(stagePosition.value, { x: -200, y: -50 }, 'restored camera does not overwrite the parent with a default transform')
}

async function checkParent() {
    const placement = require(path.join(srcRoot, 'utils/mindmapCanvasPlacement.ts'))
    const nodes = ref([])
    const stagePosition = ref({ x: 0, y: 0 })
    const stageScale = ref(1)
    const aiWorkspace = { checkSources() {}, dispose() {} }
    const clearAiSession = () => {}
    const closeChatOnOutsidePointer = () => {}
    const dependencies = {
        ref, watch, onMounted, onUnmounted, nextTick,
        ...placement,
        canEditCanvas: ref(true), canvasNodes: nodes, stagePosition, stageScale,
        appPreferences: ref({ defaultFormat: 'markdown' }), mindmapSeeds: ref(new Map()), isDark: ref(false),
        yjs: { doc: { transact: action => action() } },
        yjsNodes: { createNode: node => nodes.value.push(node) }, yjsEdges: { createEdge() {} },
        aiWorkspace, aiObservedDoc: null, clearAiSession, closeChatOnOutsidePointer, injectedAiTransport: true, openAiRoomTask() {},
        aiViewDisposed: false, aiAccessEpoch: 0, aiAccessController: null,
        handleMindmapSelect() {}, t: key => key, DEFAULT_CANVAS_EDGE_COLOR: '#000000',
        handleSettingsUpdated() {}, readCanvasAppPreferences: () => ({ defaultFormat: 'markdown' }),
        scheduleMarkdownEditorWarmup() {}, updateTheme() {},
    }
    let state
    const app = renderer.createApp({ setup() { state = loadParentLifecycle(dependencies); return () => null } })
    app.mount({ children: [] })
    await nextTick()
    assert.ok(listeners.get('auth-cleared')?.has(clearAiSession), 'parent lifecycle registers AI session cleanup')
    assert.ok(documentListeners.get('pointerdown')?.has(closeChatOnOutsidePointer), 'parent lifecycle registers outside-click chat dismissal')
    assert.deepEqual(state.canvasAreaSize.value, { width: 0, height: 0 }, 'loading room initially has no measured stage')
    const area = Vue.markRaw(new TestElement('div', 1000, 700))
    state.canvasAreaRef.value = area
    await nextTick()
    assert.deepEqual(state.canvasAreaSize.value, { width: 1000, height: 700 }, 'room readiness measures the element that appears after parent mount')
    const observer = observers.find(item => item.targets.has(area))
    assert.ok(observer, 'late-mounted canvas area receives an active ResizeObserver')
    state.handleMindmapAddRoot({ seedPosition: { x: 0, y: 0 } })
    assert.equal(nodes.value[0].x + nodes.value[0].width / 2, 500, 'Graph root maps to the measured Canvas viewport horizontal center')
    assert.equal(nodes.value[0].y + nodes.value[0].height / 2, 350, 'Graph root maps to the measured Canvas viewport vertical center')

    nodes.value = []
    productionCanvasCamera(state, stagePosition, stageScale)
    state.handleMindmapAddRoot({ seedPosition: { x: 0, y: 0 } })
    assert.equal(nodes.value[0].x + nodes.value[0].width / 2, 350, 'Canvas to Graph insertion uses the saved horizontal camera center')
    assert.equal(nodes.value[0].y + nodes.value[0].height / 2, 200, 'Canvas to Graph insertion uses the saved vertical camera center')

    nodes.value = []
    area.clientWidth = 1200
    area.clientHeight = 800
    observer.fire()
    await nextTick()
    assert.deepEqual(state.canvasAreaSize.value, { width: 1200, height: 800 }, 'panel/window resizing updates Canvas placement dimensions')
    stagePosition.value = { x: -200, y: 100 }
    stageScale.value = 2
    state.handleMindmapAddRoot({ seedPosition: { x: 0, y: 0 } })
    assert.equal(nodes.value[0].x + nodes.value[0].width / 2, 400, 'Graph insertion respects Canvas pan and zoom')
    assert.equal(nodes.value[0].y + nodes.value[0].height / 2, 150, 'Canvas transformed center is used on both axes')

    state.canvasAreaRef.value = null
    await nextTick()
    assert.equal(observer.targets.size, 0, 'removed canvas area detaches its resize observer')
    const replacement = Vue.markRaw(new TestElement('div', 800, 500))
    state.canvasAreaRef.value = replacement
    await nextTick()
    assert.deepEqual(state.canvasAreaSize.value, { width: 800, height: 500 }, 'a replacement room surface is measured independently')
    const replacementObserver = observers.find(item => item.targets.has(replacement))
    assert.ok(replacementObserver)
    app.unmount()
    assert.ok(!listeners.get('auth-cleared')?.has(clearAiSession), 'parent lifecycle removes AI session cleanup on unmount')
    assert.equal(documentListeners.get('pointerdown')?.has(closeChatOnOutsidePointer), false, 'parent lifecycle removes outside-click chat dismissal')
    assert.equal(replacementObserver.targets.size, 0, 'unmount detaches the current canvas area observer')
}

async function main() {
    await checkGraph()
    await checkParent()
    console.log('Graph creation origin checks passed: centered empty camera, center-click/force stability, nonempty fit, late room measurement, resized/transformed Canvas placement, Canvas camera remount, and observer cleanup.')
}
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => {
    Module._resolveFilename = originalResolve
    if (originalTsExtension) require.extensions['.ts'] = originalTsExtension
    else delete require.extensions['.ts']
    for (const key of globalNames) {
        if (originalGlobals[key]) Object.defineProperty(globalThis, key, originalGlobals[key])
        else delete globalThis[key]
    }
})
