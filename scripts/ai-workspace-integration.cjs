const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { connect, until, port } = require('./test-support/app-harness.cjs')
const { temporaryDirectory, spawnTestProcess, stop } = require('./test-support/test-runtime.cjs')

async function main() {
    const root = path.resolve(__dirname, '..')
    const evidenceRoot = path.join(root, '.cache', 'ai-workspace')
    fs.mkdirSync(evidenceRoot, { recursive: true })
    const evidence = fs.mkdtempSync(path.join(evidenceRoot, Date.now() + '-'))
    const output = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const rejectedRequests = path.join(evidence, 'rejected-network.jsonl')
    const { createServer } = await import('vite')
    const { default: vue } = await import('@vitejs/plugin-vue')
    const server = await createServer({
        configFile: false,
        cacheDir: temporaryDirectory('ai-workspace-vite'),
        plugins: [vue(), {
            name: 'ai-workspace-page',
            configureServer(instance) {
                instance.middlewares.use('/__ai-workspace', (_request, response) => {
                    response.setHeader('Content-Type', 'text/html')
                    response.end('<!doctype html><html><body></body></html>')
                })
            }
        }],
        resolve: { alias: {
            '@/composables/useCanvasRoom': path.join(__dirname, 'ai-workspace-cases.ts'),
            '@/services/api': path.join(__dirname, 'validate-hover-preview-view-api.ts'),
            '@': path.join(root, 'src'),
            '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts')
        } },
        optimizeDeps: { entries: ['scripts/ai-workspace-cases.ts'] },
        define: { __APP_VERSION__: JSON.stringify(require('../package.json').version) },
        server: { host: '127.0.0.1', port: await port(), strictPort: true, watch: null, hmr: false }
    })
    let electron, client
    try {
        await server.listen()
        const origin = 'http://127.0.0.1:' + server.httpServer.address().port
        const debugPort = await port()
        const mainFile = path.join(temporaryDirectory('ai-workspace-electron'), 'main.cjs')
        fs.writeFileSync(mainFile, [
            "const {app,BrowserWindow}=require('electron');const fs=require('node:fs');",
            'app.enableSandbox();app.disableHardwareAcceleration();',
            'app.whenReady().then(()=>{const window=new BrowserWindow({show:false,paintWhenInitiallyHidden:true,width:1440,height:1000,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});',
            'window.webContents.session.webRequest.onBeforeRequest({urls:[\'http://*/*\',\'https://*/*\',\'ws://*/*\',\'wss://*/*\']},(details,respond)=>{',
            'const target=new URL(details.url);if(target.host===' + JSON.stringify(new URL(origin).host) + ')return respond({});',
            'fs.appendFileSync(' + JSON.stringify(rejectedRequests) + ',JSON.stringify({protocol:target.protocol,host:target.host,path:target.pathname})+\'\\n\');respond({cancel:true});});',
            'window.loadURL(' + JSON.stringify(origin + '/__ai-workspace') + ')});',
            "app.on('window-all-closed',()=>app.quit());"
        ].join(''))
        const environment = { ...process.env }
        delete environment.ELECTRON_RUN_AS_NODE
        electron = spawnTestProcess(require('electron'), [mainFile,
            '--user-data-dir=' + temporaryDirectory('ai-workspace-profile'),
            '--remote-debugging-port=' + debugPort, '--remote-debugging-address=127.0.0.1',
            '--no-first-run', '--disable-background-networking'
        ], { cwd: root, env: environment, windowsHide: true, stdio: ['ignore', output, output] })
        client = await connect(debugPort, '/__ai-workspace')
        await until(() => client.eval('document.readyState === "complete"'), 'workspace test page')
        await client.eval("import('/scripts/ai-workspace-cases.ts').then(module => { window.aiWorkspaceCases = module })")
        const requested = process.argv.slice(2)
        const scenarios = requested.length ? requested : await client.eval('aiWorkspaceCases.scenarios')
        const results = []
        for (const scenario of scenarios) {
            console.log(JSON.stringify({ scenario, status: 'running' }))
            if (scenario === 'surface-regression') {
                const result = await require('./ai-surface-checks.cjs').run({ client, evidence })
                results.push(result)
                console.log(JSON.stringify(result))
                continue
            }
            if (scenario === 'feedback-regression') {
                const result = await require('./ai-feedback-checks.cjs').run({ client, evidence })
                results.push(result)
                console.log(JSON.stringify(result))
                continue
            }
            if (scenario === 'composer-regression') {
                const result = await require('./ai-composer-checks.cjs').run({ client, evidence })
                results.push(result)
                console.log(JSON.stringify(result))
                continue
            }
            if (scenario === 'graph-menu-multiple') {
                await client.eval('aiWorkspaceCases.prepareGraphCase()')
                const nodeSelector = id => '.cmindmap__node[data-node-id="' + id + '"]'
                try {
                    for (const [index, id] of ['first', 'second', 'external'].entries()) {
                        const point = await client.rect(nodeSelector(id))
                        await client.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
                        await client.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1, modifiers: index > 0 ? 8 : 0 })
                        await client.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1, modifiers: index > 0 ? 8 : 0 })
                    }
                    await client.click(nodeSelector('second'), { button: 'right' })
                    await client.eval('aiWorkspaceCases.finishGraphCase()')
                    await client.click(nodeSelector('second'), { button: 'right' })
                    const result = await client.eval('aiWorkspaceCases.completeGraphCase()')
                    results.push(result)
                    console.log(JSON.stringify(result))
                } finally { await client.eval('aiWorkspaceCases.closeGraphCase()') }
                continue
            }
            if (scenario === 'canvas-instruction-focus') {
                await client.eval('aiWorkspaceCases.prepareInstructionCase()')
                try {
                    await client.click('.ai-instruction')
                    await client.press('a', 2)
                    let expected = ''
                    for (const character of '连续输入 ABC') {
                        await client.call('Input.insertText', { text: character })
                        expected += character
                        const snapshot = await client.eval('aiWorkspaceCases.instructionSnapshot()')
                        assert.equal(snapshot.focused, true, 'Preparing the local preview must preserve instruction focus after every character')
                        assert.equal(snapshot.value, expected, 'Consecutive real input events must not lose characters')
                        assert.equal(snapshot.requests, 0)
                        assert.equal(snapshot.writes, 0)
                    }
                    results.push({ scenario, passed: true, realCdpInput: true, focusAfterEachCharacter: true, requests: 0, graphWrites: 0 })
                    console.log(JSON.stringify(results[results.length - 1]))
                } finally { await client.eval('aiWorkspaceCases.closeInstructionCase()') }
                continue
            }
            await client.eval('window.aiWorkspaceOutcome = null; aiWorkspaceCases.run(' + JSON.stringify(scenario) + ').then(result => { window.aiWorkspaceOutcome = { result } }).catch(error => { window.aiWorkspaceOutcome = { error: error.stack || String(error) } }); true')
            const outcome = await until(() => client.eval('window.aiWorkspaceOutcome'), 'AI workspace scenario ' + scenario, 60000)
            if (outcome.error) throw Error(outcome.error)
            const result = outcome.result
            assert.equal(result.passed, true, scenario)
            results.push(result)
            console.log(JSON.stringify(result))
        }
        const rejected = fs.existsSync(rejectedRequests) ? fs.readFileSync(rejectedRequests, 'utf8').trim().split('\n').filter(Boolean) : []
        assert.equal(rejected.length, 0, 'No requests may leave the local fixture server')
        assert.deepEqual(client.errors, [], 'The integration must have no renderer exceptions')
        const result = { passed: true, actualCanvasView: true, actualWorkspace: true,
            actualYDoc: true, actualMuya: scenarios.some(scenario => scenario.startsWith('markdown-') || scenario === 'canvas-source-edit' || scenario === 'composer-regression'),
            sandbox: true, roomBoundary: 'synthetic in-memory room', upstreamBoundary: 'synthetic SSE transport',
            paidRequests: 0, externalNetworkRequests: rejected.length, results }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
        console.log(JSON.stringify({ passed: true, evidence, scenarios: results.length }))
    } catch (error) {
        fs.writeFileSync(path.join(evidence, 'failure.txt'), error.stack || String(error))
        if (client) {
            fs.writeFileSync(path.join(evidence, 'page.txt'), await client.text().catch(() => 'Page unavailable'))
            await client.shot(path.join(evidence, 'failure.png')).catch(() => undefined)
        }
        throw error
    } finally {
        client?.close()
        stop(electron)
        await server.close()
        fs.closeSync(output)
    }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
