const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const { parse, compileScript } = require('@vue/compiler-sfc')
const { baseParse } = require('@vue/compiler-dom')
const { createRenderer, h, nextTick, ref } = require('vue')

// Execute production settings and the actual panel templates using an isolated
// Storage implementation. A fresh component/module represents a new renderer;
// this does not replace a packaged Electron restart or visual acceptance check.
const srcRoot = path.resolve(__dirname, '../src')
const settingsPath = path.join(srcRoot, 'features/mindmap/viewSettings.ts')
const composablePath = path.join(srcRoot, 'features/mindmap/useMindmapViewSettings.ts')
const originalResolveFilename = Module._resolveFilename
const originalTsExtension = require.extensions['.ts']
const originalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const records = new Map()
const writes = []
const memoryStorage = {
    getItem(key) { return records.has(key) ? records.get(key) : null },
    setItem(key, value) { records.set(key, String(value)); writes.push({ key, value: String(value) }) },
    removeItem(key) { records.delete(key) },
}

function useStorage(storage) {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
}

function transpile(source) {
    return ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
}

Module._resolveFilename = function (request, parent, isMain, options) {
    return originalResolveFilename.call(this, request.startsWith('@/') ? path.resolve(srcRoot, request.slice(2)) : request, parent, isMain, options)
}
require.extensions['.ts'] = (loadedModule, filename) => {
    loadedModule._compile(transpile(fs.readFileSync(filename, 'utf8')), filename)
}
useStorage(memoryStorage)

const sfcCache = new Map()
function loadPanel(relativePath) {
    const filename = path.join(srcRoot, relativePath)
    if (sfcCache.has(filename)) return sfcCache.get(filename)
    const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
    const script = compileScript(descriptor, { id: `graph-settings-${path.basename(filename)}`, inlineTemplate: true })
    const loaded = new Module(filename, module)
    loaded.filename = filename
    loaded.paths = Module._nodeModulePaths(path.dirname(filename))
    const nativeRequire = loaded.require.bind(loaded)
    loaded.require = request => {
        if (request === 'vue-i18n') return { useI18n: () => ({ t: key => key, te: () => false, locale: ref('en-US') }) }
        if (request === '@/plugins') return { getPluginsMeta: () => [], pluginCatalogVersion: ref(0) }
        if (request.endsWith('MindmapSettingsPanel.vue')) return { __esModule: true, default: loadPanel('components/canvas/MindmapSettingsPanel.vue') }
        if (request.endsWith('SurfaceTransition.vue')) return { __esModule: true, default: { setup: (_props, { slots }) => () => slots.default?.() } }
        if (request.endsWith('.vue')) return { __esModule: true, default: { render: () => null } }
        return nativeRequire(request)
    }
    loaded._compile(transpile(script.content), filename)
    sfcCache.set(filename, loaded.exports.default)
    return loaded.exports.default
}

const renderer = createRenderer({
    patchProp(node, key, _previous, value) { node.props[key] = value },
    insert(node, parent, anchor) {
        if (node.parent) {
            const oldIndex = node.parent.children.indexOf(node)
            if (oldIndex !== -1) node.parent.children.splice(oldIndex, 1)
        }
        const index = anchor ? parent.children.indexOf(anchor) : -1
        parent.children.splice(index < 0 ? parent.children.length : index, 0, node)
        node.parent = parent
    },
    remove(node) {
        if (!node.parent) return
        const index = node.parent.children.indexOf(node)
        if (index !== -1) node.parent.children.splice(index, 1)
        node.parent = null
    },
    createElement: tag => ({ tag, props: {}, style: {}, children: [] }),
    createText: text => ({ text, children: [] }),
    createComment: text => ({ text, children: [] }),
    setText(node, text) { node.text = text },
    setElementText(node, text) { node.text = text; node.children = [] },
    parentNode: node => node.parent,
    nextSibling(node) {
        if (!node.parent) return null
        return node.parent.children[node.parent.children.indexOf(node) + 1] || null
    },
})

function findElement(node, predicate) {
    if (predicate(node)) return node
    for (const child of node.children || []) {
        const found = findElement(child, predicate)
        if (found) return found
    }
    return null
}

function templateEvent(template, tag, event) {
    const element = findElement(baseParse(template), node => node.type === 1 && node.tag === tag)
    assert.ok(element, `production template contains ${tag}`)
    const binding = element.props.find(prop => prop.type === 7 && prop.name === 'on' && prop.arg?.content === event)
    assert.ok(binding?.exp?.content, `${tag} wires the ${event} event`)
    return binding.exp.content
}

function productionParentBindings(useMindmapViewSettings) {
    const filename = path.join(srcRoot, 'views/CanvasView.vue')
    const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
    const source = ts.createSourceFile(filename + '.ts', descriptor.scriptSetup.content, ts.ScriptTarget.Latest, true)
    const settingsStatement = source.statements.find(statement => ts.isVariableStatement(statement)
        && statement.declarationList.declarations.some(declaration => ts.isCallExpression(declaration.initializer)
            && declaration.initializer.expression.getText(source) === 'useMindmapViewSettings'))
    assert.ok(settingsStatement, 'CanvasView initializes the production settings composable')
    const parent = new Function('useMindmapViewSettings', transpile(settingsStatement.getText(source)
        + '\nreturn { mindmapSettings, handleMindmapSettingChange, resetMindmapSettings };'))(useMindmapViewSettings)
    const resetName = templateEvent(descriptor.template.content, 'RightPanel', 'mindmap-settings-reset')
    assert.ok(ts.isIdentifier(ts.createSourceFile('handler.ts', resetName, ts.ScriptTarget.Latest).statements[0]?.expression), 'parent reset event invokes a settings handler')
    assert.equal(typeof parent[resetName], 'function', 'parent reset event resolves to the production reset binding')
    return { parent, reset: parent[resetName], source }
}

async function checkDefaultPanel(source) {
    const panelStatement = source.statements.find(statement => ts.isVariableStatement(statement)
        && statement.declarationList.declarations.some(declaration => declaration.name.getText(source) === 'activePanel'))
    assert.ok(panelStatement, 'production view initializes the right panel')
    const activePanel = new Function('ref', transpile(panelStatement.getText(source) + '\nreturn activePanel;'))(ref)
    assert.equal(activePanel.value, 'properties', 'initial room entry defaults to Properties')
    const modeWatch = source.statements.find(statement => ts.isExpressionStatement(statement)
        && ts.isCallExpression(statement.expression)
        && statement.expression.expression.getText(source) === 'watch'
        && statement.expression.arguments[0]?.getText(source) === 'workspaceMode')
    assert.ok(modeWatch, 'production view handles workspace mode changes')
    let callback
    new Function('watch', 'workspaceMode', 'workspaceModeStorageKey', 'props', 'mindmapTool', 'handleMindmapSelect', 'activePanel', 'isPanelCollapsed', 'nextTick', 'mindmapCanvasRef', 'clearWorkspaceHoverPreview', transpile(modeWatch.getText(source)))(
        (_source, handler) => { callback = handler }, ref('canvas'), roomId => `test-mode:${roomId}`, { roomId: 'room-a' }, ref('pointer'), () => {}, activePanel, ref(false), nextTick, ref(null), () => {},
    )
    for (const mode of ['mindmap', 'canvas', 'mindmap']) {
        activePanel.value = 'mindmap'
        callback(mode)
        await nextTick()
        assert.equal(activePanel.value, 'properties', `${mode} mode switch defaults to Properties`)
    }
}

async function main() {
    const preferences = require(settingsPath)
    const { useMindmapViewSettings } = require(composablePath)
    const { DEFAULT_MINDMAP_VIEW_SETTINGS: defaults, MINDMAP_VIEW_SETTINGS_STORAGE_KEY: key } = preferences
    assert.equal(typeof key, 'string')
    assert.equal(defaults.linkWidth, 1, 'default Graph link width remains 100%')
    assert.deepEqual(preferences.readMindmapViewSettings(), defaults, 'missing storage uses defaults')

    const initial = useMindmapViewSettings()
    const changed = { showLabels: false, showLinks: false, physics: false, repulsion: 98, strength: 72, length: 135, gravity: 42, nodeScale: 1.25, linkWidth: 1.5, fontScale: 1.15 }
    for (const [setting, value] of Object.entries(changed)) initial.updateSetting(setting, value)
    const expected = { ...defaults, ...changed }
    assert.deepEqual({ ...initial.settings }, expected)
    assert.deepEqual({ ...useMindmapViewSettings().settings }, expected, 'leaving and re-entering a room restores preferences')
    memoryStorage.setItem('serverUrl', 'https://another-server.invalid')
    memoryStorage.setItem('user_id', 'another-test-user')
    assert.deepEqual({ ...useMindmapViewSettings().settings }, expected, 'a different API server and account share device preferences')
    memoryStorage.removeItem('serverUrl')
    memoryStorage.removeItem('user_id')
    delete require.cache[composablePath]
    delete require.cache[settingsPath]
    const freshProcessSettings = require(composablePath).useMindmapViewSettings()
    assert.deepEqual({ ...freshProcessSettings.settings }, expected, 'fresh renderer modules restore the same persisted settings')
    assert.notEqual(freshProcessSettings.settings, initial.settings, 'views have independent reactive state')

    const writesBeforeSearch = writes.length
    initial.updateSetting('filterText', 'temporary room query')
    assert.equal(initial.settings.filterText, 'temporary room query')
    assert.equal(writes.length, writesBeforeSearch, 'search alone does not write persistent preferences')
    initial.updateSetting('gravity', 43)
    assert.equal(Object.hasOwn(JSON.parse(records.get(key)), 'filterText'), false, 'parameter changes do not persist the current room search')
    records.set(key, JSON.stringify({ ...expected, filterText: 'legacy persisted search' }))
    assert.equal(preferences.readMindmapViewSettings().filterText, '', 'previously saved search cannot hide nodes in a new room')

    const { parent, reset, source } = productionParentBindings(useMindmapViewSettings)
    parent.handleMindmapSettingChange('repulsion', 110)
    parent.handleMindmapSettingChange('filterText', 'reset this query')
    const originalSettingsObject = parent.mindmapSettings
    let resetEvents = 0
    const root = { children: [] }
    const app = renderer.createApp({
        render: () => h(loadPanel('components/canvas/RightPanel.vue'), {
            activePanel: 'mindmap', workspaceMode: 'mindmap', mindmapSettings: parent.mindmapSettings,
            onMindmapSettingsReset: () => { resetEvents += 1; reset() },
        }),
    })
    app.mount(root)
    const resetButton = findElement(root, node => node.tag === 'button' && String(node.props.class || '').split(' ').includes('mindmap-panel-reset'))
    assert.ok(resetButton, 'actual right panel renders the Graph reset button')
    assert.equal(typeof resetButton.props.onClick, 'function', 'rendered reset button has a click handler')
    resetButton.props.onClick()
    await nextTick()
    assert.equal(resetEvents, 1, 'one actual button click crosses settings panel and right panel exactly once')
    assert.equal(parent.mindmapSettings, originalSettingsObject, 'reset updates the reactive object used by the Graph')
    assert.deepEqual({ ...parent.mindmapSettings }, defaults, 'actual panel click restores every default and clears search')
    assert.deepEqual({ ...useMindmapViewSettings().settings }, defaults, 'reset stays effective in a new room/renderer')
    app.unmount()
    await checkDefaultPanel(source)

    for (const raw of ['{broken json', 'null', '[]', '"unexpected string"']) {
        records.set(key, raw)
        assert.deepEqual(preferences.readMindmapViewSettings(), defaults, `invalid record ${raw} falls back to defaults`)
    }
    records.set(key, JSON.stringify({ repulsion: '99', gravity: null, physics: 'false', showLinks: 0, fontScale: {}, linkWidth: true, unknown: 123 }))
    assert.deepEqual(preferences.readMindmapViewSettings(), defaults, 'incorrect field types cannot corrupt Graph state')
    const limits = { repulsion: [20, 120], strength: [10, 100], length: [70, 150], gravity: [0, 100], damping: [0, 1], alphaDecay: [0, 1], nodeScale: [0.6, 1.8], linkWidth: [0.5, 3], fontScale: [0.8, 1.35] }
    for (const [setting, [min, max]] of Object.entries(limits)) {
        assert.equal(preferences.normalizeMindmapViewSettings({ [setting]: min - 1 })[setting], min, `${setting} clamps its lower bound`)
        assert.equal(preferences.normalizeMindmapViewSettings({ [setting]: max + 1 })[setting], max, `${setting} clamps its upper bound`)
        for (const invalid of [Infinity, -Infinity, NaN]) {
            assert.equal(preferences.normalizeMindmapViewSettings({ [setting]: invalid })[setting], defaults[setting], `${setting} rejects non-finite numbers`)
        }
    }

    useStorage({ getItem() { throw new Error('test read blocked') }, setItem() { throw new Error('test write blocked') } })
    const blocked = useMindmapViewSettings()
    assert.deepEqual({ ...blocked.settings }, defaults, 'blocked storage still opens Graph with defaults')
    assert.doesNotThrow(() => blocked.updateSetting('repulsion', 100))
    assert.equal(blocked.settings.repulsion, 100, 'blocked writes still update the current Graph')
    assert.doesNotThrow(() => blocked.resetSettings())
    assert.deepEqual({ ...blocked.settings }, defaults, 'blocked writes do not disable reset')

    console.log('Graph settings checks passed: device-wide restore, renderer reload, actual panel reset chain, default Properties, invalid records, limits, and blocked storage.')
}

main().catch(error => {
    console.error(error)
    process.exitCode = 1
}).finally(() => {
    Module._resolveFilename = originalResolveFilename
    if (originalTsExtension) require.extensions['.ts'] = originalTsExtension
    else delete require.extensions['.ts']
    if (originalStorageDescriptor) Object.defineProperty(globalThis, 'localStorage', originalStorageDescriptor)
    else delete globalThis.localStorage
})
