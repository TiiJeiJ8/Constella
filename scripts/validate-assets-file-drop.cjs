// Exercise the production panel template and event handlers without a GUI.
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module')
const ts = require('typescript'), assert = require('node:assert/strict')
const { parse, compileScript } = require('@vue/compiler-sfc')
const { createRenderer, h, nextTick, ref } = require('vue')
const root = path.resolve(__dirname, '..')
const out = path.resolve(process.argv.find(a => a.startsWith('--out='))?.slice(6) || path.join(root, '.cache/regressions/assets-file-drop', 'run-' + Date.now()))
fs.mkdirSync(out, { recursive: true })
const requests = [], emits = [], results = []
let defer = false
class UploadXHR {
    upload = {}; status = 200; statusText = 'OK'; responseText = ''
    open(method, url) { this.method = method; this.url = url }
    setRequestHeader() {}
    send(form) {
        const file = form.get('file')
        requests.push({ name: file.name, type: file.type, url: this.url })
        this.responseText = JSON.stringify({ data: { id: 'asset-' + requests.length, url: '/synthetic.png' } })
        if (!defer) queueMicrotask(() => this.onload())
    }
}
const saved = { window: global.window, localStorage: global.localStorage, XMLHttpRequest: global.XMLHttpRequest }
global.window = { setTimeout: callback => { queueMicrotask(callback); return 1 } }
global.localStorage = { getItem: () => null }
global.XMLHttpRequest = UploadXHR
const filename = path.join(root, 'src/components/canvas/AssetsPanel.vue')
const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
const compiled = compileScript(descriptor, { id: 'assets-drop-test', inlineTemplate: true })
const loaded = new Module(filename, module)
loaded.filename = filename; loaded.paths = Module._nodeModulePaths(root)
const nativeRequire = loaded.require.bind(loaded)
loaded.require = name => name === 'vue-i18n' ? { useI18n: () => ({ t: key => key, locale: ref('zh-CN') }) }
    : name.endsWith('.css') ? {} : name.endsWith('.vue') ? { default: { render: () => null }, __esModule: true }
        : name === '@/services/api' ? { apiService: { getBaseUrl: () => 'http://127.0.0.1:39999' } } : nativeRequire(name)
loaded._compile(ts.transpileModule(compiled.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename)
const renderer = createRenderer({
    patchProp: (n, k, old, v) => n.props[k] = v,
    insert(n, p) { n.parent = p; p.children.push(n) },
    remove(n) { if (n.parent) n.parent.children = n.parent.children.filter(x => x !== n) },
    createElement: tag => ({ tag, props: {}, children: [] }), createText: text => ({ text, children: [] }),
    createComment: text => ({ text, children: [] }), setText: (n, text) => n.text = text,
    setElementText: (n, text) => n.text = text, parentNode: n => n.parent, nextSibling: () => null
})
function find(n, predicate) { if (predicate(n)) return n; for (const c of n.children || []) { const value = find(c, predicate); if (value) return value } }
function mount(canUpload = true) {
    requests.length = 0; emits.length = 0; defer = false
    const tree = { children: [] }
    const app = renderer.createApp({ render: () => h(loaded.exports.default, { roomId: 'test-room', canUpload, onUpload: value => emits.push(value) }) })
    app.mount(tree)
    return { app, tree, panel: find(tree, n => n.tag === 'div' && String(n.props.class).includes('assets-panel')) }
}
const png = () => new File([Buffer.from([137, 80, 78, 71])], '手测 图片.png', { type: 'image/png' })
const txt = () => new File(['ignore'], 'note.txt', { type: 'text/plain' })
function event(files = [], types = ['Files']) {
    return { dataTransfer: { files, types, dropEffect: 'none' }, target: { files, value: 'file' }, prevented: false, stopped: false,
        preventDefault() { this.prevented = true }, stopPropagation() { this.stopped = true } }
}
const flush = async () => { for (let i = 0; i < 6; i++) await nextTick() }
async function test(name, run) {
    let fixture
    try { fixture = mount(); await run(fixture); results.push({ name, passed: true }) }
    catch (error) { results.push({ name, passed: false, error: error.message }) }
    finally { fixture?.app.unmount() }
}
;(async () => {
    try {
        await test('external file drag accepted and hints copy', async ({ panel }) => {
            const e = event([png()]); assert.equal(typeof panel.props.onDragover, 'function', 'actual panel has dragover binding')
            panel.props.onDragover(e); assert(e.prevented && e.stopped); assert.equal(e.dataTransfer.dropEffect, 'copy')
        })
        await test('dropped PNG uses existing upload request and emitted asset', async ({ panel }) => {
            const e = event([png()]); assert.equal(typeof panel.props.onDrop, 'function', 'actual panel has drop binding')
            await panel.props.onDrop(e); await flush(); assert(e.prevented && e.stopped)
            assert.deepEqual(requests.map(r => r.name), ['手测 图片.png']); assert.equal(emits.filter(e => e.success).length, 1)
        })
        await test('mixed drop uploads supported images only', async ({ panel }) => {
            await panel.props.onDrop(event([png(), txt()])); await flush(); assert.equal(requests.length, 1); assert.equal(requests[0].type, 'image/png')
        })
        await test('readonly drop never uploads and prevents file navigation', async ({ app }) => {
            app.unmount(); const fixture = mount(false), e = event([png()])
            try { await fixture.panel.props.onDrop(e); await flush(); assert(e.prevented); assert.equal(requests.length, 0) }
            finally { fixture.app.unmount() }
        })
        await test('busy drop does not start a duplicate upload', async ({ panel }) => {
            defer = true; await panel.props.onDrop(event([png()])); await panel.props.onDrop(event([png()])); assert.equal(requests.length, 1)
        })
        await test('internal asset drag is left to canvas handler', async ({ panel }) => {
            const e = event([], ['application/x-constella-asset', 'text/plain']); await panel.props.onDrop(e)
            assert(!e.prevented && !e.stopped); assert.equal(requests.length, 0)
        })
        await test('file picker still uses upload pipeline and resets input', async ({ tree }) => {
            const input = find(tree, n => n.tag === 'input'), e = event([png()])
            await input.props.onChange(e); await flush(); assert.equal(requests.length, 1); assert.equal(e.target.value, '')
        })
        await test('file with an empty MIME type still accepts PNG extension', async ({ panel }) => {
            await panel.props.onDrop(event([new File(['png'], 'camera.PNG')])); await flush()
            assert.deepEqual(requests.map(r => r.name), ['camera.PNG'])
            assert.equal(requests[0].type, 'image/png', 'actual multipart file carries the MIME accepted by the backend')
        })
        await test('nested drag enter and leave keep and clear the visible target', async ({ panel }) => {
            panel.props.onDragenter(event([png()])); panel.props.onDragenter(event([png()])); await flush()
            assert(String(panel.props.class).includes('is-file-dragging'))
            panel.props.onDragleave(event([png()])); await flush()
            assert(String(panel.props.class).includes('is-file-dragging'))
            panel.props.onDragleave(event([png()])); await flush()
            assert(!String(panel.props.class).includes('is-file-dragging'))
        })
        await test('busy file picker is reset without starting another upload', async ({ panel, tree }) => {
            defer = true; panel.props.onDrop(event([png()]))
            const input = find(tree, n => n.tag === 'input'), e = event([png()])
            input.props.onChange(e); assert.equal(requests.length, 1); assert.equal(e.target.value, '')
        })
        const result = { at: new Date().toISOString(), passed: results.every(r => r.passed),
            scope: 'Production AssetsPanel compiled template and Vue event handlers; controlled XHR verifies shared upload pipeline; no native drag or real backend.', results }
        fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n')
        console.log(JSON.stringify(result)); if (!result.passed) process.exitCode = 1
    } finally { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete global[key]; else global[key] = value }
})().catch(error => { console.error(error); process.exitCode = 1 })
