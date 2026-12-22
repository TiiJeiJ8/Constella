const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { connect, until, port } = require('./test-support/app-harness.cjs')
const { temporaryDirectory, spawnTestProcess, stop } = require('./test-support/test-runtime.cjs')

async function main() {
    const root = path.resolve(__dirname, '..')
    const evidence = path.join(root, '.cache/ai-editor', String(Date.now()))
    fs.mkdirSync(evidence, { recursive: true })
    const output = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const { createServer } = await import('vite')
    const { default: vue } = await import('@vitejs/plugin-vue')
    const server = await createServer({
        configFile: false,
        cacheDir: temporaryDirectory('vite'),
        plugins: [vue(), {
            name: 'ai-editor-page',
            configureServer(instance) {
                instance.middlewares.use('/__ai-editor', (_request, response) => {
                    response.setHeader('Content-Type', 'text/html')
                    response.end('<!doctype html><html><body></body></html>')
                })
            }
        }],
        resolve: { alias: { '@': path.join(root, 'src'), '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts') } },
        optimizeDeps: { entries: ['scripts/ai-editor-cases.ts'] },
        define: { __APP_VERSION__: JSON.stringify(require('../package.json').version) },
        server: { host: '127.0.0.1', port: await port(), strictPort: true, watch: null }
    })
    let electron, client
    try {
        await server.listen()
        const address = server.httpServer.address()
        const debugPort = await port()
        const mainFile = path.join(temporaryDirectory('ai-editor'), 'main.cjs')
        fs.writeFileSync(mainFile, "const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(()=>{const window=new BrowserWindow({show:false,width:1180,height:850,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});window.loadURL('http://127.0.0.1:" + address.port + "/__ai-editor')});app.on('window-all-closed',()=>app.quit());")
        const environment = { ...process.env }
        delete environment.ELECTRON_RUN_AS_NODE
        electron = spawnTestProcess(require('electron'), [mainFile, '--user-data-dir=' + temporaryDirectory('profile'), '--remote-debugging-port=' + debugPort, '--remote-debugging-address=127.0.0.1', '--no-first-run'], {
            cwd: root, env: environment, windowsHide: true, stdio: ['ignore', output, output]
        })
        client = await connect(debugPort, '/__ai-editor')
        await until(() => client.eval('document.readyState === "complete"'), 'editor test page')
        await client.eval("import('/scripts/ai-editor-cases.ts').then(module => { window.aiEditorCases = module })")
        const requested = process.argv.slice(2)
        const scenarios = requested.length ? requested : await client.eval('aiEditorCases.scenarios')
        const results = []
        for (const scenario of scenarios) {
            let result
            if (scenario.endsWith('-ai-pointer')) {
                const kind = scenario.startsWith('text-') ? 'text' : 'markdown'
                const prefix = kind === 'text' ? '.text-next' : '.md-next'
                try {
                    await client.eval('aiEditorCases.preparePointerCase(' + JSON.stringify(kind) + ')')
                    await client.click(prefix + '-ai-ask', { button: 'right' })
                    assert.deepEqual(await client.eval('aiEditorCases.pointerSnapshot()'), [], 'A real right click must not request AI')
                    await client.click(prefix + '-ai-ask')
                    const selected = await client.eval('aiEditorCases.pointerSnapshot()')
                    assert.equal(selected.length, 1, 'A real pointer gesture must create one task')
                    assert.equal(selected[0].scope, 'selection')
                    assert.equal(selected[0].document.slice(selected[0].start, selected[0].end), 'beta', 'A real pointer gesture must preserve the source selection')
                    await client.eval('aiEditorCases.clearPointerSelection(' + JSON.stringify(kind) + ')')
                    await client.eval('document.querySelector(' + JSON.stringify(prefix + '-ai-ask') + ').focus()')
                    await client.press('Enter')
                    const complete = await client.eval('aiEditorCases.pointerSnapshot()')
                    assert.equal(complete.length, 2, 'A real Enter gesture must create one additional task')
                    assert.equal(complete[1].scope, 'document')
                    assert.equal(complete[1].start, 0)
                    assert.equal(complete[1].end, complete[1].document.length)
                    result = { scenario, passed: true, cdpPointer: true, cdpKeyboard: true, selectionPreserved: true }
                } finally { await client.eval('aiEditorCases.closePointerCase()') }
            } else {
                result = await client.eval('aiEditorCases.run(' + JSON.stringify(scenario) + ')')
            }
            assert.equal(result.passed, true, scenario)
            results.push(result)
            console.log(JSON.stringify(result))
        }
        const result = { passed: true, actualVueEditors: true, sandbox: true, actualMuya: scenarios.some(scenario => scenario.startsWith('markdown-')), results }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
        console.log(JSON.stringify({ passed: true, evidence, scenarios: results.length }))
    } finally {
        client?.close()
        stop(electron)
        await server.close()
        fs.closeSync(output)
    }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
