// Production renderer + real Vue editors and Chromium mouse events. Native
// save selection is controlled; PDF bytes use real BrowserWindow.printToPDF.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const evidence = path.join(root, '.cache/pdf-output-lifecycle', `integration-${Date.now()}`)
const guarded = [
    'src/utils/pdfOutputLifecycle.ts', 'src/utils/markdownExport.ts', 'src/utils/markdownExportImplementation.ts',
    'src/utils/documentExport.ts', 'src/utils/markdownRender.ts', 'src/types/pdfOutput.ts',
    'src/components/canvas/MarkdownNodeEditorModalNext.vue', 'src/components/canvas/TextNodeEditorModalNext.vue',
    'src/locales/zh-CN.json', 'src/locales/en-US.json', 'scripts/pdf-output-fixture.ts'
]
fs.mkdirSync(evidence, { recursive: true })
const hashSources = () => Object.fromEntries(guarded.map(file => [file, createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]))

async function runRendererChecks(config) {
    const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
    const { app, BrowserWindow, ipcMain } = require('electron')
    app.disableHardwareAcceleration()
    app.on('window-all-closed', () => {})
    await app.whenReady()
    const samples = [], results = [], errors = []
    let nextFile = 0
    const nativeWindows = new Set()
    const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
    const until = async (check, label) => {
        const end = Date.now() + 25000
        while (Date.now() < end) {
            const value = await check()
            if (value) return value
            await delay(30)
        }
        throw Error(`Timed out: ${label}`)
    }
    const check = (name, passed, details) => {
        results.push({ name, passed: !!passed })
        fs.writeFileSync(path.join(config.evidence, 'progress.json'), JSON.stringify({ results }, null, 2))
        assert.ok(passed, `${name}: ${JSON.stringify(details)}`)
    }
    ipcMain.handle('pdf-integration-output', async (event, request, mode) => {
        if (mode === 'canceled') return { status: 'canceled' }
        if (mode === 'error') throw Error('Synthetic PDF adapter failure')
        const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, offscreen: true } })
        nativeWindows.add(win)
        try {
            const script = await event.sender.executeJavaScript('window.__pdfIntegration.resourceWaitScript()')
            await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(request.html))
            const resources = await win.webContents.executeJavaScript(script)
            const pdf = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, landscape: request.orientation === 'landscape' })
            const filePath = path.join(config.evidence, `native-${++nextFile}.pdf`)
            fs.writeFileSync(filePath, pdf)
            const screenshot = await win.webContents.capturePage()
            fs.writeFileSync(filePath.replace(/\.pdf$/, '.png'), screenshot.toPNG())
            samples.push({ filePath, bytes: pdf.length, pdfHeader: pdf.subarray(0, 4).toString(), missingImages: resources.missingImages, fileName: request.fileName, mode })
            return { status: 'saved', filePath, missingImages: resources.missingImages || mode === 'missing' }
        } finally { nativeWindows.delete(win); if (!win.isDestroyed()) win.destroy() }
    })
    const win = new BrowserWindow({ show: false, width: 1280, height: 850, webPreferences: { preload: config.preload, backgroundThrottling: false, offscreen: true } })
    win.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false, webPreferences: { backgroundThrottling: false, offscreen: true } } }))
    win.webContents.on('render-process-gone', (_event, details) => errors.push(details))
    const evaluate = expression => win.webContents.executeJavaScript(expression)
    const state = () => evaluate('window.__pdfIntegration.snapshot()')
    const screenshot = async name => { await delay(350); fs.writeFileSync(path.join(config.evidence, name), (await win.webContents.capturePage()).toPNG()) }
    const click = async stage => {
        const bounds = await evaluate(`window.__pdfIntegration.buttonBounds(${JSON.stringify(stage)})`)
        assert.ok(bounds.width > 0 && bounds.height > 0, 'The actual export control must be visible')
        await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bounds.x, y: bounds.y })
        await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: bounds.x, y: bounds.y, button: 'left', clickCount: 1 })
        await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bounds.x, y: bounds.y, button: 'left', clickCount: 1 })
        await delay(40)
    }
    const mount = async (kind, mode, content, locale) => {
        await evaluate(`window.__pdfIntegration.mount(${JSON.stringify(kind)},${JSON.stringify(mode)},${JSON.stringify(content)},${JSON.stringify(locale || 'zh-CN')})`)
        await until(() => evaluate(`!!document.querySelector(${JSON.stringify(kind === 'text' ? '.text-next-textarea' : '.md-next-editor .mu-container')})`), `${kind} editor ready`)
        await delay(100)
    }
    const trigger = async () => { await click('open'); await click('confirm') }
    try {
        await win.loadURL(config.url)
        win.webContents.debugger.attach('1.3')
        await until(() => evaluate('!!window.__pdfIntegration'), 'production fixture')
        const concurrency = await evaluate('window.__pdfIntegration.mermaidConcurrencyProbe()')
        fs.writeFileSync(path.join(config.evidence, 'mermaid-concurrency.json'), JSON.stringify(concurrency, null, 2))
        for (const theme of ['light', 'dark']) {
            const serial = concurrency.find(output => output.fileName === `serial-${theme}.pdf`)
            const parallel = concurrency.find(output => output.fileName === `parallel-${theme}.pdf`)
            check(`parallel ${theme} Mermaid diagrams match serial theme and content`, serial && parallel && !serial.fallback && !parallel.fallback && serial.diagrams.length === 2 && parallel.diagrams.length === 2 && parallel.diagrams.every((diagram, index) => JSON.stringify(diagram.fills) === JSON.stringify(serial.diagrams[index].fills) && diagram.text.includes(theme.toUpperCase()) && !diagram.text.includes(theme === 'light' ? 'DARK ALPHA' : 'LIGHT ALPHA')), concurrency.map(output => ({ fileName: output.fileName, fallback: output.fallback, diagrams: output.diagrams.map(diagram => ({ id: diagram.id, fillCount: diagram.fills.length, fills: [...new Set(diagram.fills)].slice(0, 8) })) })))
        }
        const parallelIds = concurrency.filter(output => output.fileName.startsWith('parallel-')).flatMap(output => output.diagrams.map(diagram => diagram.id))
        check('parallel Mermaid SVG ids are unique', parallelIds.length === 4 && new Set(parallelIds).size === 4, parallelIds)
        if (config.probeOnly) {
            fs.writeFileSync(path.join(config.evidence, 'result.json'), JSON.stringify({ passed: true, results, samples, scope: 'production-bundled public export facade Mermaid concurrency regression' }, null, 2))
            app.exit(0)
            return
        }
        for (const kind of ['text', 'markdown']) {
            for (const mode of ['saved', 'canceled', 'error', 'missing']) {
                const locale = kind === 'text' ? 'en-US' : 'zh-CN'
                await mount(kind, mode, undefined, locale)
                await trigger()
                await until(async () => { const value = await state(); return value.bridgeResults.length || value.bridgeError }, `${kind} ${mode} adapter completion`)
                if (mode !== 'canceled') await until(async () => (await state()).toastEvents.length, `${kind} ${mode} feedback`)
                else await delay(150)
                const value = await state()
                const expected = mode === 'saved' ? 'success' : mode === 'missing' ? 'warning' : 'error'
                check(`${kind} ${mode} result has correct single feedback`, mode === 'canceled' ? value.toastEvents.length === 0 : value.toastEvents.length === 1 && value.toastEvents[0].type === expected, value)
                check(`${kind} ${mode} uses trusted Chromium clicks`, value.clickEvents.length >= 2 && value.clickEvents.every(event => event.trusted && event.active), value.clickEvents)
                if (mode === 'missing') {
                    check(`${kind} warning is localized and retains the actual saved path`, !value.toastEvents[0].message.includes('canvas.editor.') && value.toastEvents[0].message.includes(value.bridgeResults[0].filePath), value.toastEvents)
                    await screenshot(`${kind}-missing-${locale}.png`)
                }
                if (mode === 'saved') await screenshot(`${kind}-saved-${locale}.png`)
            }
            await mount(kind, 'browser')
            await trigger()
            await until(async () => (await state()).popups.some(popup => popup.printed), `${kind} browser print request`)
            await until(async () => (await state()).toastEvents.length, `${kind} browser feedback`)
            const browser = await state()
            check(`${kind} browser reserves one popup in active user gesture`, browser.popups.length === 1 && browser.popups[0].openWasActive && browser.popups[0].printed === 1, browser.popups.map(({ html, ...metadata }) => metadata))
            check(`${kind} browser feedback reports print readiness`, browser.toastEvents.length === 1 && browser.toastEvents[0].type === 'success' && !/已保存|Saved to/i.test(browser.toastEvents[0].message), browser.toastEvents)
            check(`${kind} browser rendered captured body`, browser.popups[0].html.includes(kind === 'text' ? 'Captured before export.' : 'formatted'), browser.popups[0].html.slice(-300))
            await evaluate('window.__pdfIntegration.closePopups()')

            await mount(kind, 'deferred')
            await trigger()
            await until(async () => (await state()).requests.length === 1, `${kind} deferred request captured`)
            await click('close')
            await until(async () => !(await state()).editorVisible, `${kind} closed editor`)
            await evaluate('window.__pdfIntegration.release()')
            await until(async () => (await state()).bridgeResults.length === 1, `${kind} export completes after close`)
            await until(async () => (await state()).toastEvents.length === 1, `${kind} feedback survives editor close`)
            const completed = await state()
            check(`${kind} closing editor does not cancel started export`, completed.bridgeResults[0].status === 'saved' && completed.toastEvents[0].type === 'success', completed)
        }

        await mount('markdown', 'saved', `# Actual broken image\n\n![synthetic missing image](${config.url}missing.png)`)
        await trigger()
        await until(async () => (await state()).bridgeResults.length === 1, 'real broken image output')
        await until(async () => (await state()).toastEvents.length === 1, 'real broken image warning')
        const broken = await state()
        check('real image load error still saves PDF and warns once', broken.bridgeResults[0].status === 'saved' && broken.bridgeResults[0].missingImages && broken.toastEvents[0].type === 'warning' && broken.toastEvents.length === 1, broken)
        await screenshot('markdown-real-broken-image.png')

        await mount('markdown', 'browser', `# Browser broken image\n\n![synthetic missing image](${config.url}missing.png)`)
        await trigger()
        await until(async () => (await state()).popups.some(popup => popup.printed), 'browser broken image print request')
        await until(async () => (await state()).toastEvents.length === 1, 'browser broken image warning')
        const browserBroken = await state()
        check('browser actual broken image prints with one warning and no save claim', browserBroken.toastEvents[0].type === 'warning' && browserBroken.toastEvents.length === 1 && !/已保存|Saved to/i.test(browserBroken.toastEvents[0].message) && browserBroken.popups.length === 1 && browserBroken.popups[0].printed === 1, browserBroken.toastEvents)
        await screenshot('markdown-browser-broken-image.png')
        await evaluate('window.__pdfIntegration.closePopups()')

        const snapshots = await evaluate('window.__pdfIntegration.facadeSnapshots()')
        const first = snapshots.captured.find(request => request.fileName === 'first-snapshot.pdf')
        const second = snapshots.captured.find(request => request.fileName === 'second-snapshot.pdf')
        const text = snapshots.captured.find(request => request.fileName === 'text-snapshot.pdf')
        check('parallel Markdown outputs retain their own content and nested settings snapshots', first && second && first.html.includes('Original first title') && first.html.includes('First body.') && /margin:\s*11mm/.test(first.html) && second.html.includes('Original second title') && second.html.includes('Second body.') && /margin:\s*23mm/.test(second.html) && !snapshots.captured.some(request => request.html.includes('Mutated late')), snapshots.captured.map(request => ({ fileName: request.fileName, title: request.html.match(/<title>(.*?)<\/title>/)?.[1] })))
        check('Text facade captures content and settings before async render', text && text.html.includes('Original text snapshot') && text.html.includes('Text captured title') && !text.html.includes('Mutated late'), text?.fileName)
        check('production-bundled shared resource script produced actual PDF bytes', samples.length >= 7 && samples.every(sample => sample.pdfHeader === '%PDF' && sample.bytes > 1000), samples)
        check('no renderer process failures', errors.length === 0, errors)
        fs.writeFileSync(path.join(config.evidence, 'result.json'), JSON.stringify({ passed: true, measuredAt: new Date().toISOString(), results, samples, nativePdfDialog: 'controlled stand-in; production main handler is verified separately', input: 'Chromium CDP Input.dispatchMouseEvent; actual Vue controls and ToastManager DOM', scope: 'isolated production renderer and profiles; synthetic text/images; real BrowserWindow.printToPDF; no Windows-native input or real save dialog', rendererFailures: errors }, null, 2))
        app.exit(0)
    } catch (error) {
        fs.writeFileSync(path.join(config.evidence, 'failure.txt'), String(error.stack || error))
        app.exit(1)
    } finally {
        for (const native of nativeWindows) if (!native.isDestroyed()) native.destroy()
        if (!win.isDestroyed()) win.destroy()
    }
}

async function main() {
    const before = hashSources()
    fs.writeFileSync(path.join(evidence, 'source-before.json'), JSON.stringify(before, null, 2))
    const { build } = await import('vite')
    const vue = (await import('@vitejs/plugin-vue')).default
    const scratch = require('./test-support/test-runtime.cjs').temporaryDirectory('pdf')
    const entry = path.join(scratch, 'index.html'), dist = path.join(scratch, 'dist')
    fs.writeFileSync(entry, '<!doctype html><html><head><meta charset="utf-8"><title>PDF output integration</title></head><body><script type="module" src="/scripts/pdf-output-fixture.ts"></script></body></html>')
    await build({ configFile: false, root, base: '/', publicDir: false, plugins: [vue()], resolve: { alias: { '@': path.join(root, 'src'), '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts') } }, define: { __APP_VERSION__: JSON.stringify('v1.4.4') }, build: { outDir: dist, rollupOptions: { input: entry } } })
    const builtHtml = fs.readdirSync(dist, { recursive: true }).find(file => String(file).endsWith('index.html'))
    const server = http.createServer((request, response) => {
        const file = path.resolve(dist, '.' + (request.url === '/' ? '/' + String(builtHtml).replaceAll('\\', '/') : request.url.split('?')[0]))
        if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { response.statusCode = 404; response.end(); return }
        response.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream')
        response.end(fs.readFileSync(file))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const preload = path.join(evidence, 'preload.cjs')
    fs.writeFileSync(preload, "const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('pdfIntegrationNative',{exportDocumentPdf:(request,mode)=>ipcRenderer.invoke('pdf-integration-output',request,mode)})")
    const helper = path.join(evidence, 'electron.cjs')
    fs.writeFileSync(helper, `(${runRendererChecks.toString()})(${JSON.stringify({ evidence, preload, url: `http://127.0.0.1:${server.address().port}/`, probeOnly: process.argv.includes('--mermaid-probe-only') })}).catch(error=>{require('node:fs').writeFileSync(${JSON.stringify(path.join(evidence, 'failure.txt'))},String(error.stack||error));require('electron').app.exit(1)})`)
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
    const log = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const child = spawn(require('electron'), [helper, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`], { cwd: root, env, windowsHide: true, stdio: ['ignore', log, log] })
    try {
        let timeout
        const code = await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('PDF integration exceeded 150 seconds')), 150000) })]).finally(() => clearTimeout(timeout))
        assert.equal(code, 0, 'Production PDF integration failed: ' + evidence)
        const report = JSON.parse(fs.readFileSync(path.join(evidence, 'result.json'), 'utf8'))
        const after = hashSources()
        report.sourceBefore = before
        report.sourceAfter = after
        report.sourceGuardPassed = JSON.stringify(before) === JSON.stringify(after)
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2))
        assert.ok(report.sourceGuardPassed, 'Covered sources changed while integration was running')
        console.log(JSON.stringify({ passed: report.passed, sourceGuardPassed: report.sourceGuardPassed, checks: report.results.length, pdfs: report.samples.length, evidence }, null, 2))
    } finally {
        if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        fs.closeSync(log)
        server.closeAllConnections()
        await new Promise(resolve => server.close(resolve))
    }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
