const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { connect, until, port } = require('./test-support/app-harness.cjs')
const { temporaryDirectory, launchEdge, stop } = require('./test-support/test-runtime.cjs')

async function main() {
    const root = path.resolve(__dirname, '..')
    const evidence = path.join(root, '.cache', 'edge-labels', String(Date.now()))
    fs.mkdirSync(evidence, { recursive: true })
    const output = fs.openSync(path.join(evidence, 'browser.log'), 'w')
    const { createServer } = await import('vite')
    const { default: vue } = await import('@vitejs/plugin-vue')
    const server = await createServer({
        root, configFile: false, cacheDir: temporaryDirectory('edge-labels-vite'),
        plugins: [vue(), {
            name: 'edge-labels-page',
            configureServer(instance) {
                instance.middlewares.use('/__edge-labels', (_request, response) => {
                    response.setHeader('Content-Type', 'text/html')
                    response.end('<!doctype html><html><body style="margin:0;background:white"><div id="app"></div></body></html>')
                })
            }
        }],
        resolve: { alias: { '@': path.join(root, 'src') } },
        optimizeDeps: { entries: ['scripts/edge-labels-fixture.ts'] },
        server: { host: '127.0.0.1', port: await port(), strictPort: true, watch: null, hmr: false }
    })
    let browser, client
    try {
        await server.listen()
        const debugPort = await port()
        browser = launchEdge(debugPort, 'http://127.0.0.1:' + server.httpServer.address().port + '/__edge-labels', output)
        client = await connect(debugPort, '/__edge-labels')
        await until(() => client.eval('document.readyState === "complete" && !!document.querySelector("#app")'), 'edge labels page')
        await client.size(1100, 360)
        await client.eval("import('/scripts/edge-labels-fixture.ts').then(module => { window.edgeLabels = module })")
        const cases = [
            '验收目标', '原始反馈', '范围约束', '需求与约束',
            'WWW iii', 'AI 需求与约束 2026', '材料整理与模型输出必须经过人工审阅和确认',
            '第一行需求与约束\nSecond line WWW', '确认 ✅ 🚀', 'x'
        ]
        const results = [], failures = []
        for (const label of cases) {
            for (const scale of [0.5, 1, 1.33, 2]) {
                const result = await client.eval('edgeLabels.inspect(' + JSON.stringify(label) + ', ' + scale + ')')
                results.push({ scale, ...result })
                try {
                    assert.equal(result.label, label)
                    assert.equal(result.lineCount, label.split('\n').length)
                    const { text, background } = result
                    assert.ok(text.x >= background.x + 5.9 && text.x + text.width <= background.x + background.width - 5.9, 'full text needs horizontal padding')
                    assert.ok(text.y >= background.y + 3.9 && text.y + text.height <= background.y + background.height - 3.9, 'full text needs vertical padding')
                    assert.ok(Math.abs(text.x + text.width / 2) < 0.01, 'text must be centered on the edge anchor')
                    assert.ok(Math.abs(text.y + text.height / 2) < 0.01, 'text must be vertically centered')
                    const screen = result.screenText, bg = result.screenBackground
                    assert.ok(screen.x >= bg.x && screen.x + screen.width <= bg.x + bg.width + 0.01, 'text must stay inside the scaled background')
                } catch (error) { failures.push({ label, scale, error: error.message }) }
            }
        }
        await client.eval('edgeLabels.move()')
        const moved = await client.eval("edgeLabels.inspect('验收目标')")
        assert.deepEqual(moved.anchor, { x: 410, y: 90 })
        await client.shot(path.join(evidence, 'chinese-label.png'))
        await client.eval("edgeLabels.inspect('第一行需求与约束\\nSecond line WWW')")
        await client.shot(path.join(evidence, 'multiline-label.png'))
        assert.equal((await client.eval("edgeLabels.inspect('')")).hidden, true)
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify({ passed: failures.length === 0, results, moved, failures }, null, 2))
        console.log(JSON.stringify({ evidence, cases: results.length, failures }))
        assert.equal(failures.length, 0, 'edge label layout regression')
    } finally {
        if (client) {
            await client.eval('window.edgeLabels?.close()').catch(() => {})
            client.close()
        }
        stop(browser)
        await server.close()
        fs.closeSync(output)
    }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
