// Exercise the production IPC callback with real Electron output windows and
// files. Only the native save-dialog selection is replaced; the application
// bootstrap and user data are never loaded.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { spawn, spawnSync } = require('node:child_process')
const crypto = require('node:crypto')

const root = path.resolve(__dirname, '..')
const sourcePaths = ['electron/main.ts', 'src/utils/pdfOutputLifecycle.ts', 'src/types/pdfOutput.ts']
const hashSources = () => Object.fromEntries(sourcePaths.map(name => [
    name, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex')
]))

async function parentMain() {
    const out = process.argv[3] || path.join(root, '.cache/pdf-output-lifecycle', `electron-${Date.now()}`)
    fs.mkdirSync(out, { recursive: true })
    const before = hashSources()
    const log = fs.openSync(path.join(out, 'runtime.log'), 'w')
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(process.argv[2] || require('electron'), [__filename, '--pdf-output-child', out,
        '--user-data-dir=' + require('./test-support/test-runtime.cjs').temporaryDirectory('profile')], {
        cwd: root, env, windowsHide: true, stdio: ['ignore', log, log]
    })
    let deadline
    try {
        const code = await Promise.race([
            new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject) }),
            new Promise((_, reject) => { deadline = setTimeout(() => reject(Error('Native PDF validation exceeded 80 seconds')), 80_000) })
        ])
        const after = hashSources()
        const reportPath = path.join(out, 'result.json')
        const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : {}
        Object.assign(report, { exitCode: code, sourceBefore: before, sourceAfter: after,
            sourceStable: JSON.stringify(before) === JSON.stringify(after), evidence: out })
        fs.writeFileSync(reportPath, JSON.stringify(report, null, 2))
        assert.equal(code, 0, 'Electron PDF validation failed: ' + out)
        assert.equal(report.sourceStable, true, 'Sources changed during validation')
        console.log(JSON.stringify(report, null, 2))
    } finally {
        clearTimeout(deadline)
        if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            windowsHide: true, stdio: 'ignore'
        })
        fs.closeSync(log)
    }
}

async function childMain(out) {
    const { app, BrowserWindow } = require('electron')
    const ts = require('typescript')
    const http = require('node:http')
    app.disableHardwareAcceleration()
    app.on('window-all-closed', () => {})
    await app.whenReady()
    const results = []
    const failures = []
    let owner
    let server
    let receivedHangingImage = false
    try {
        const lifecycleModule = { exports: {} }
        const lifecycleJs = ts.transpileModule(fs.readFileSync(path.join(root, sourcePaths[1]), 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
        }).outputText
        vm.runInNewContext(lifecycleJs, { module: lifecycleModule, exports: lifecycleModule.exports,
            setTimeout, clearTimeout, setInterval, clearInterval })

        const mainSource = fs.readFileSync(path.join(root, sourcePaths[0]), 'utf8')
        const ast = ts.createSourceFile('main.ts', mainSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
        let callback
        const visit = node => {
            if (ts.isCallExpression(node) && node.expression.getText(ast) === 'ipcMain.handle' &&
                ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'export-document-pdf') {
                callback = node.arguments[1].getText(ast)
            }
            ts.forEachChild(node, visit)
        }
        visit(ast)
        assert.ok(callback, 'Production PDF IPC callback must exist')
        fs.writeFileSync(path.join(out, 'ipc-callback.ts.txt'), callback)
        const handlerModule = { exports: {} }
        const compiled = ts.transpileModule('exports.callback = (' + callback + ')', {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
        }).outputText
        owner = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } })
        vm.runInNewContext(compiled, {
            exports: handlerModule.exports, BrowserWindow, mainWindow: owner, fs,
            ...lifecycleModule.exports, setTimeout, clearTimeout, Date,
            showSaveDialogForOwner: async (_owner, options) => options.defaultPath === 'cancel.pdf'
                ? { canceled: true }
                : { canceled: false, filePath: options.defaultPath === 'write-error.pdf'
                    ? path.join(out, 'absent-directory', options.defaultPath)
                    : path.join(out, options.defaultPath) }
        })
        const invoke = payload => handlerModule.exports.callback({ sender: owner.webContents }, payload)
        server = http.createServer((request, response) => {
            if (request.url === '/hanging.png') {
                receivedHangingImage = true
                response.writeHead(200, { 'Content-Type': 'image/png' })
                response.write(Buffer.from([137, 80, 78, 71]))
                return
            }
            response.writeHead(404)
            response.end('Synthetic missing image')
        })
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
        const origin = 'http://127.0.0.1:' + server.address().port
        const document = body => '<!doctype html><meta charset="utf-8"><style>@page{size:A4}body{font:20px sans-serif}</style>' + body
        const checkPdf = filename => {
            const bytes = fs.readFileSync(path.join(out, filename))
            assert.equal(bytes.subarray(0, 4).toString(), '%PDF')
            assert.ok(bytes.length > 1000)
            return bytes.length
        }
        async function run(name, operation) {
            const started = Date.now()
            try {
                const details = await operation()
                // BrowserWindow.close initiates the native close; destruction
                // finishes on a later Electron event-loop turn.
                const closeDeadline = Date.now() + 2000
                while (BrowserWindow.getAllWindows().length !== 1 && Date.now() < closeDeadline) {
                    await new Promise(resolve => setTimeout(resolve, 20))
                }
                assert.equal(BrowserWindow.getAllWindows().length, 1, 'Output windows must be cleaned up')
                results.push({ name, passed: true, milliseconds: Date.now() - started, details })
            } catch (error) {
                failures.push({ name, message: error.stack || String(error) })
                throw error
            }
        }
        await run('real IPC handler saves a complete PDF', async () => {
            const result = await invoke({ fileName: 'complete.pdf', html: document('<h1>Constella PDF output</h1><p>Complete synthetic document.</p>') })
            assert.equal(result.status, 'saved')
            assert.equal(result.filePath, path.join(out, 'complete.pdf'))
            assert.equal(result.missingImages, false)
            return { result, pdfBytes: checkPdf('complete.pdf') }
        })
        await run('multiple broken images produce one incomplete result and a PDF', async () => {
            const result = await invoke({ fileName: 'incomplete.pdf', html: document('<h1>Best effort output</h1><img src="' + origin + '/missing-a.png"><img src="' + origin + '/missing-b.png">') })
            assert.equal(result.status, 'saved')
            assert.equal(result.missingImages, true)
            return { result, pdfBytes: checkPdf('incomplete.pdf') }
        })
        await run('save-dialog cancellation produces no output', async () => {
            const result = await invoke({ fileName: 'cancel.pdf', html: document('Canceled output') })
            assert.equal(result.status, 'canceled')
            assert.equal(fs.existsSync(path.join(out, 'cancel.pdf')), false)
            return result
        })
        await run('disk failure rejects and closes the output window', async () => {
            await assert.rejects(invoke({ fileName: 'write-error.pdf', html: document('Write failure') }), /ENOENT/)
            return { expectedError: 'ENOENT' }
        })
        await run('two simultaneous native outputs keep their own destinations', async () => {
            const saved = await Promise.all([
                invoke({ fileName: 'parallel-a.pdf', orientation: 'portrait', html: document('<h1>First independent output</h1>') }),
                invoke({ fileName: 'parallel-b.pdf', orientation: 'landscape', html: document('<h1>Second independent output</h1>') })
            ])
            assert.deepEqual(saved.map(result => result.filePath), ['parallel-a.pdf', 'parallel-b.pdf'].map(name => path.join(out, name)))
            return { pdfBytes: [checkPdf('parallel-a.pdf'), checkPdf('parallel-b.pdf')] }
        })
        await run('hanging image load fails within the real 15 second deadline', async () => {
            const started = Date.now()
            await assert.rejects(invoke({ fileName: 'timeout.pdf', html: document('<h1>Pending image</h1><img src="' + origin + '/hanging.png">') }), /Timed out loading PDF resources/)
            assert.ok(receivedHangingImage, 'The resource must really be requested')
            assert.ok(Date.now() - started >= 14_900)
            assert.ok(Date.now() - started < 20_000)
            assert.equal(fs.existsSync(path.join(out, 'timeout.pdf')), false)
            return { timeoutMs: 15_000, actualRequestObserved: receivedHangingImage }
        })
    } catch (error) {
        fs.writeFileSync(path.join(out, 'failure.txt'), error.stack || String(error))
    } finally {
        for (const window of BrowserWindow.getAllWindows()) window.destroy()
        if (server) {
            server.closeAllConnections()
            await new Promise(resolve => server.close(resolve))
        }
        const report = { at: new Date().toISOString(), electron: process.versions.electron, passed: failures.length === 0 && results.length === 6,
            scope: 'Actual production IPC callback isolated by AST; real Electron windows/resource loading/printToPDF/fs; only save-dialog selection stubbed; software rendering; synthetic data',
            results, failures, remainingWindows: BrowserWindow.getAllWindows().length }
        fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(report, null, 2))
        app.exit(report.passed ? 0 : 1)
    }
}

const childFlag = process.argv.indexOf('--pdf-output-child')
;(childFlag >= 0 ? childMain(process.argv[childFlag + 1]) : parentMain()).catch(error => {
    console.error(error.stack || error)
    process.exitCode = 1
})
