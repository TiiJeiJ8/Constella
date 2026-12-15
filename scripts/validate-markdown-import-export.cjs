// Real Vue editor/file input/download/PDF HTML regression in a hidden Chromium renderer.
// PDF native save dialogs are replaced with a capture stub; no real user data is used.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), http = require('node:http')
const { spawn, spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..'), evidence = path.join(root, '.cache/pdf-output-lifecycle', `markdown-import-export-${Date.now()}`)
fs.mkdirSync(evidence, { recursive: true })
const sourcePaths = ['src/utils/pdfOutputLifecycle.ts', 'src/utils/markdownExport.ts', 'src/utils/markdownExportImplementation.ts', 'src/utils/markdownRender.ts', 'src/types/pdfOutput.ts', 'src/components/canvas/MarkdownNodeEditorModalNext.vue', 'src/components/canvas/MarkdownNodeEditorModalNext.muya.css', 'scripts/markdown-import-export-cases.ts', ...fs.readdirSync(path.join(root, 'vendor/muya/src'), { recursive: true }).filter(file => /\.(ts|css)$/.test(file)).map(file => path.join('vendor/muya/src', file))]
const hashSources = () => Object.fromEntries(sourcePaths.map(file => [file, createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]))
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
    const end = Date.now() + 60000
    while (Date.now() < end) { try { const value = await check(); if (value) return value } catch {} await delay(100) }
    throw Error(`Timed out: ${label}`)
}
async function port() {
    const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const value = server.address().port; await new Promise(resolve => server.close(resolve)); return value
}
function terminate(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else child.kill('SIGTERM')
}
async function main() {
    const sourceBefore = hashSources()
    fs.writeFileSync(path.join(evidence, 'source-before.json'), JSON.stringify(sourceBefore, null, 2))
    const debugPort = await port(), output = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const { build } = await import('vite'), vue = (await import('@vitejs/plugin-vue')).default
    const scratch = require('./test-support/test-runtime.cjs').temporaryDirectory('markdown')
    const entry = path.join(scratch, 'entry.ts'), html = path.join(scratch, 'index.html'), dist = path.join(scratch, 'dist')
    fs.writeFileSync(entry, "import * as cases from '/scripts/markdown-import-export-cases.ts';window.__mdIO=cases")
    fs.writeFileSync(html, '<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="./entry.ts"></script></body></html>')
    await build({ configFile: false, root, base: '/', publicDir: false, plugins: [vue()], resolve: { alias: { '@': path.join(root, 'src'), '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts') } }, define: { __APP_VERSION__: JSON.stringify('v1.4.4') }, build: { outDir: dist, rollupOptions: { input: html } } })
    const builtHtml = fs.readdirSync(dist, { recursive: true }).find(file => String(file).endsWith('index.html'))
    const vite = http.createServer((request, response) => {
        const file = path.resolve(dist, '.' + (request.url === '/__test' ? '/' + String(builtHtml).replaceAll('\\', '/') : request.url.split('?')[0]))
        if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { response.statusCode = 404; response.end(); return }
        response.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream')
        response.end(fs.readFileSync(file))
    })
    await new Promise(resolve => vite.listen(0, '127.0.0.1', resolve))
    const vitePort = vite.address().port
    const mainFile = path.join(evidence, 'electron-test.cjs')
    fs.writeFileSync(mainFile, `const {app,BrowserWindow}=require('electron');const fs=require('node:fs');app.disableHardwareAcceleration();app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1100,height:850,webPreferences:{backgroundThrottling:false,offscreen:true}});win.webContents.on('did-finish-load',async()=>{if(!win.webContents.getURL().startsWith('file:'))return;try{await win.webContents.executeJavaScript('document.fonts.ready.then(()=>true)');const pdf=await win.webContents.printToPDF({printBackground:true,preferCSSPageSize:true});fs.writeFileSync(${JSON.stringify(path.join(evidence, 'sample.pdf'))},pdf)}catch(error){fs.writeFileSync(${JSON.stringify(path.join(evidence, 'print-error.txt'))},String(error.stack||error))}});win.loadURL('http://127.0.0.1:${vitePort}/__test')});app.on('window-all-closed',()=>app.quit());`)
    let electron, socket
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/__test`)).ok, 'Vite test page')
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
        electron = spawn(require('electron'), [mainFile, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu'], { cwd: root, env, windowsHide: true, stdio: ['ignore', output, output] })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'Chromium editor renderer')
        socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let id = 0; const pending = new Map()
        socket.on('message', bytes => { const value = JSON.parse(bytes), task = pending.get(value.id); if (!task) return; pending.delete(value.id); clearTimeout(task.timer); value.error ? task.reject(Error(value.error.message)) : task.resolve(value.result) })
        const call = (method, params = {}) => new Promise((resolve, reject) => { const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(Error(`CDP timeout: ${method}`)) }, 90000); pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params })) })
        const evaluate = async expression => { const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value }
        await call('Page.enable'); await call('Runtime.enable')
        await until(() => evaluate('document.readyState === "complete" && location.protocol === "http:"'), 'test document')
        await until(() => evaluate('!!window.__mdIO'), 'production Markdown fixture')
        const results = []
        const check = (name, predicate, details) => {
            results.push({ name, passed: !!predicate })
            fs.writeFileSync(path.join(evidence, 'progress.json'), JSON.stringify({ measuredAt: new Date().toISOString(), results }, null, 2))
            assert.ok(predicate, `${name}: ${JSON.stringify(details)}`)
        }
        const initial = await evaluate('__mdIO.mount()')
        check('actual Vue editor mounts', !initial.error && initial.visible.includes('原始内容'), initial)
        const lf = await evaluate('__mdIO.importFile()')
        check('LF headings/table/list/quote render', lf.headingCount === 2 && lf.tableCount === 1 && lf.nestedLists >= 2 && lf.blockquotes === 1, lf)
        const undo = await evaluate("__mdIO.clickHistory('undo')")
        check('import undo restores previous document', undo.data.trimEnd() === '原始内容' && undo.headingCount === 0, undo)
        const redo = await evaluate("__mdIO.clickHistory('redo')")
        check('import redo restores document structure', redo.headingCount === 2 && redo.tableCount === 1, redo)
        const md = await evaluate("__mdIO.exportThroughPanel('md', '中文导入.md')")
        check('MD download has Unicode and Markdown syntax', md.text.includes('中文导入') && md.text.includes('|') && md.text.includes('```javascript') && md.fileName.endsWith('.md'), md)
        check('MD export does not duplicate extension', md.fileName === '中文导入.md', md)
        await evaluate('__mdIO.mount()')
        const crlf = await evaluate("__mdIO.importFile(__mdIO.fixture.replace(/\\n/g, '\\r\\n'))")
        check('CRLF import matches LF document structure', ['headingCount', 'tableCount', 'tableCells', 'orderedLists', 'unorderedLists', 'nestedLists', 'blockquotes'].every(key => crlf[key] === lf[key]), { lf, crlf })
        const crlfMd = await evaluate("__mdIO.exportThroughPanel('md')")
        check('CRLF/LF round trip emits equivalent Markdown', crlfMd.text === md.text, { lf: md.text, crlf: crlfMd.text })
        const frontmatterFixture = '---\ntitle: 中文元数据\ntags: [one, two]\n---\n\n# 正文标题\n\n末段\n'
        await evaluate('__mdIO.mount()')
        const frontmatterLf = await evaluate(`__mdIO.importFile(${JSON.stringify(frontmatterFixture)})`)
        const frontmatterLfMd = await evaluate("__mdIO.exportThroughPanel('md')")
        await evaluate('__mdIO.mount()')
        const frontmatterCrlf = await evaluate(`__mdIO.importFile(${JSON.stringify(frontmatterFixture.replace(/\n/g, '\r\n'))})`)
        const frontmatterCrlfMd = await evaluate("__mdIO.exportThroughPanel('md')")
        check('frontmatter CRLF normalizes before metadata extraction', frontmatterLf.headingCount === 1 && frontmatterCrlf.headingCount === 1 && frontmatterLfMd.text === frontmatterCrlfMd.text && frontmatterCrlfMd.text.includes('title: 中文元数据'), { frontmatterLf, frontmatterCrlf, frontmatterLfMd, frontmatterCrlfMd })
        const fenceFixture = '````markdown\n# literal heading\n```\nstill inside code\n````\n\n# after code\n'
        await evaluate('__mdIO.mount()')
        const fenced = await evaluate(`__mdIO.importFile(${JSON.stringify(fenceFixture)})`)
        const fencedMd = await evaluate("__mdIO.exportThroughPanel('md')")
        await evaluate('__mdIO.mount()')
        const fencedAgain = await evaluate(`__mdIO.importFile(${JSON.stringify(fencedMd.text)})`)
        check('embedded fence text survives MD export and reimport', fenced.codeBlocks === 1 && fencedAgain.codeBlocks === 1 && fenced.headingCount === 1 && fencedAgain.headingCount === 1 && fencedAgain.visible.includes('still inside code'), { fenced, fencedAgain, fencedMd })
        for (const encoding of ['utf8bom', 'utf16le', 'utf16be']) {
            await evaluate('__mdIO.mount()')
            const imported = await evaluate(`__mdIO.importFile(__mdIO.fixture, '${encoding}.md', '${encoding}')`)
            check(`${encoding} BOM imports Chinese and structure`, imported.headingCount === 2 && imported.tableCount === 1 && imported.visible.includes('中文导入') && !imported.visible.includes('\ufffd'), imported)
        }
        const beforeInvalid = await evaluate('__mdIO.snapshot()')
        const invalid = await evaluate("__mdIO.importFile('invalid', 'invalid.md', 'invalid')")
        check('invalid encoding leaves existing document intact', invalid.data === beforeInvalid.data && invalid.updates.length === beforeInvalid.updates.length, invalid)
        const pdf = await evaluate("__mdIO.exportThroughPanel('pdf', '中文导入.pdf')")
        check('PDF export does not duplicate extension', pdf.fileName === '中文导入.pdf', pdf)
        check('PDF UI export preserves ordered start', pdf.orderedStarts.includes('3'), pdf)
        check('PDF UI export preserves completed and incomplete tasks', pdf.checkboxes.length === 2 && pdf.checkboxes[0].checked && !pdf.checkboxes[1].checked && pdf.checkboxes.every(item => item.disabled), pdf)
        check('PDF code retains dollar expressions', pdf.code.some(code => code.includes('$should_stay_literal$')) && pdf.code.some(code => code.includes('"$5"')), pdf)
        check('PDF renders genuine math', pdf.katex > 0, pdf)
        const sampleHtml = await evaluate('__mdIO.getPdfHtml()')
        const codeFixture = '~~~text\n$tilde$\n~~~\n\n    $indented$\n\n````text\n$four$\n```\n````\n\n``literal ` $inline$ ``\n\n\\$escaped\\$\n\n$x^2$\n'
        const code = await evaluate(`__mdIO.exportPdfSource(${JSON.stringify(codeFixture)})`)
        check('PDF math parser leaves all code forms literal', ['$tilde$', '$indented$', '$four$', '$inline$'].every(text => code.html.includes(text)) && !code.code.some(text => text.includes('katex')), code)
        check('escaped dollar remains literal', code.visible.includes('$escaped$'), code)
        const adjacentMath = await evaluate('__mdIO.exportPdfSource("公式$x$。\\n\\n**$y$**\\n\\n$x$与$y$\\n\\n```math\\nx + y\\n```\\n")')
        check('Chinese adjacent and formatted math and GitLab math render', adjacentMath.katex === 5, adjacentMath)
        const rawHtmlSource = '<u>下划线</u> H<sub>2</sub>O x<sup>2</sup><br>换行\n\n<a href="javascript:alert(1)" onclick="alert(1)">不安全链接</a><script>window.BAD = 1</script>\n\n<div>\n$raw_html$\n<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" onerror="window.BAD = 1">\n</div>\n'
        const rawHtml = await evaluate(`__mdIO.exportPdfSource(${JSON.stringify(rawHtmlSource)})`)
        check('safe inline HTML retains formatting and strips active content', /<u>下划线<\/u>/.test(rawHtml.html) && /<sub>2<\/sub>/.test(rawHtml.html) && /<sup>2<\/sup>/.test(rawHtml.html) && /<br\s*\/?\s*>/.test(rawHtml.html) && !/javascript:|onclick|onerror|<script|window\.BAD/i.test(rawHtml.html), rawHtml)
        check('raw HTML block dollar text remains literal', rawHtml.html.includes('$raw_html$') && rawHtml.katex === 0, rawHtml)
        const assetSource = '<img src="constella://uploads/test.png" loading="lazy" alt="asset">\n\n<img src="file:///secret.png"><img src="unknown://host/path"><img src="javascript:alert(1)">'
        const assets = await evaluate(`__mdIO.exportPdfSource(${JSON.stringify(assetSource)})`)
        check('Constella asset image normalizes while unsafe protocols are removed', assets.imageSources.length === 4 && /^https?:\/\//.test(assets.imageSources[0]) && assets.imageSources[0].endsWith('/uploads/test.png') && assets.imageSources.slice(1).every(source => source === null), assets)
        check('lazy images are made eager for PDF resource loading', assets.imageLoading[0] === 'eager', assets)
        const metadataPdf = await evaluate(`__mdIO.exportPdfSource(${JSON.stringify(frontmatterFixture)})`)
        check('PDF metadata remains code with document heading intact', metadataPdf.code.some(text => text.includes('title: 中文元数据')) && metadataPdf.headings.length === 1 && metadataPdf.headings[0] === '正文标题', metadataPdf)
        const lineEndings = await evaluate("__mdIO.exportMdSource('a\\rb\\r\\nc\\nd', 'line-endings.md')")
        check('MD export normalizes CR, CRLF and LF exactly once', lineEndings.text === 'a\r\nb\r\nc\r\nd', lineEndings)
        const browserPrint = await evaluate('__mdIO.browserPrintResourceWait()')
        check('browser PDF reserves window synchronously and waits for fonts and images', browserPrint.openedSynchronously && !browserPrint.beforeResources && !browserPrint.afterFontsOnly && browserPrint.printed && browserPrint.focused, browserPrint)
        await evaluate("__mdIO.mount('只读内容', true)")
        const readonly = await evaluate('__mdIO.importFile()')
        check('read-only import is disabled and ignored', readonly.importDisabled && readonly.data === '只读内容' && readonly.updates.length === 0, readonly)
        await evaluate('__mdIO.mount()')
        await evaluate('__mdIO.importFile()')
        await evaluate('document.activeElement?.blur()')
        const editorScreenshot = await call('Page.captureScreenshot', { format: 'png' })
        fs.writeFileSync(path.join(evidence, 'editor.png'), Buffer.from(editorScreenshot.data, 'base64'))
        await evaluate("document.documentElement.dataset.theme = 'dark'; new Promise(resolve => setTimeout(resolve, 250))")
        const darkEditorScreenshot = await call('Page.captureScreenshot', { format: 'png' })
        fs.writeFileSync(path.join(evidence, 'editor-dark.png'), Buffer.from(darkEditorScreenshot.data, 'base64'))
        await evaluate('__mdIO.unmount()')
        fs.writeFileSync(path.join(evidence, 'sample.html'), sampleHtml)
        fs.rmSync(path.join(evidence, 'sample.pdf'), { force: true })
        fs.rmSync(path.join(evidence, 'print-error.txt'), { force: true })
        await call('Page.navigate', { url: require('node:url').pathToFileURL(path.join(evidence, 'sample.html')).href })
        await until(() => evaluate('document.readyState === "complete" && location.protocol === "file:"'), 'print sample document')
        await until(() => fs.existsSync(path.join(evidence, 'sample.pdf')) || fs.existsSync(path.join(evidence, 'print-error.txt')), 'Electron native PDF completion')
        if (fs.existsSync(path.join(evidence, 'print-error.txt'))) throw Error(fs.readFileSync(path.join(evidence, 'print-error.txt'), 'utf8'))
        const printed = fs.readFileSync(path.join(evidence, 'sample.pdf'))
        const printScreenshot = await call('Page.captureScreenshot', { format: 'png' })
        fs.writeFileSync(path.join(evidence, 'print-preview.png'), Buffer.from(printScreenshot.data, 'base64'))
        check('Electron native printToPDF generates sample artifact', printed.subarray(0, 4).toString() === '%PDF', printed.length)
        const sourceAfter = hashSources(), sourceGuardPassed = JSON.stringify(sourceBefore) === JSON.stringify(sourceAfter)
        const result = { passed: sourceGuardPassed, measuredAt: new Date().toISOString(), evidence, sourceBefore, sourceAfter, sourceGuardPassed, productionBuild: true, actualVueEditor: true, actualFileInput: true, actualDownloadBlob: true, nativePdfDialog: 'captured HTML request stub', pdfArtifact: 'Electron webContents.printToPDF', results }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
        assert.ok(sourceGuardPassed, 'Covered Markdown/PDF sources changed during validation')
        fs.rmSync(path.join(evidence, 'failure.txt'), { force: true })
        console.log(JSON.stringify(result, null, 2))
    } finally { socket?.close(); terminate(electron); vite.closeAllConnections(); await new Promise(resolve => vite.close(resolve)); fs.closeSync(output) }
}
main().then(() => process.exit(0)).catch(error => { fs.writeFileSync(path.join(evidence, 'failure.txt'), String(error.stack || error)); console.error(error); process.exit(1) })
