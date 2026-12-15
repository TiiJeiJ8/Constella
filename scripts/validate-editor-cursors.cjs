// Real Chromium components, native DOM ranges and genuine Y.RelativePosition.
const path = require('node:path')
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const fs = require('node:fs')
const net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const webRoot = path.resolve(__dirname, '..')
const WebSocket = createRequire(path.resolve(webRoot, '../server/package.json'))('ws')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
    const started = Date.now()
    while (Date.now() - started < 45000) {
        try { const value = await check(); if (value) return value } catch { /* starting */ }
        await delay(100)
    }
    throw Error('Timed out: ' + label)
}
async function freePort() {
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    await new Promise(resolve => server.close(resolve))
    return port
}
function stop(child) {
    if (!child || child.exitCode !== null || !child.pid) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else child.kill('SIGTERM')
}
class Cdp {
    constructor(socket) {
        this.socket = socket; this.id = 0; this.pending = new Map()
        socket.on('message', message => {
            const result = JSON.parse(message)
            const entry = this.pending.get(result.id)
            if (!entry) return
            this.pending.delete(result.id)
            result.error ? entry.reject(Error(result.error.message)) : entry.resolve(result.result)
        })
    }
    call(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = ++this.id
            const timer = setTimeout(() => { this.pending.delete(id); reject(Error('CDP timeout: ' + method)) }, 120000)
            this.pending.set(id, { resolve: result => { clearTimeout(timer); resolve(result) }, reject: error => { clearTimeout(timer); reject(error) } })
            this.socket.send(JSON.stringify({ id, method, params }))
        })
    }
    async evaluate(expression) {
        const result = await this.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
        if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
        return result.result.value
    }
}
async function main() {
    const port = await freePort(), debug = await freePort()
    const evidenceDirectory = path.join(webRoot, '.cache/editor-cursors')
    fs.mkdirSync(evidenceDirectory, { recursive: true })
    const runtimeOutput = fs.openSync(path.join(evidenceDirectory, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite'; import vue from '@vitejs/plugin-vue'; import path from 'node:path';
        const page={name:'cursor-test-page',configureServer(server){server.middlewares.use('/__test',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body></body></html>')})}};
        const server=await createServer({configFile:false,cacheDir:${JSON.stringify(temporaryDirectory('vite'))},plugins:[page,vue()],resolve:{alias:{'@':path.resolve('src'),'@muyajs/core':path.resolve('vendor/muya/src/index.ts')}},optimizeDeps:{entries:['src/components/canvas/TextNodeEditorModalNext.vue','src/components/canvas/MarkdownNodeEditorModalNext.vue','src/composables/useAwareness.ts']},define:{__APP_VERSION__:JSON.stringify('v1.4.2')},server:{host:'127.0.0.1',port:${port},strictPort:true,watch:null}});await server.listen();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], {
        cwd: webRoot, stdio: ['ignore', runtimeOutput, runtimeOutput], windowsHide: true
    })
    const electronMain = path.join(evidenceDirectory, 'electron-test.cjs')
    fs.writeFileSync(electronMain, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(()=>{const window=new BrowserWindow({show:false,width:1100,height:850,webPreferences:{backgroundThrottling:false,offscreen:true}});window.loadURL('http://127.0.0.1:${port}/__test')});app.on('window-all-closed',()=>app.quit());`)
    let electron, cdp
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${port}/__test`)).ok, 'Vite')
        const electronEnvironment = { ...process.env }; delete electronEnvironment.ELECTRON_RUN_AS_NODE
        electron = spawn(process.argv[2] || require('electron'), [
            electronMain, `--user-data-dir=${temporaryDirectory('profile')}`, `--remote-debugging-port=${debug}`,
            '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox'
        ], { cwd: webRoot, env: electronEnvironment, stdio: ['ignore', runtimeOutput, runtimeOutput], windowsHide: true })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debug}/json/list`)).json()).find(item => item.type === 'page'), 'Electron')
        const socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        cdp = new Cdp(socket)
        await until(() => cdp.evaluate('document.readyState === "complete" && location.protocol === "http:"'), 'document')
        const evidence = await cdp.evaluate(`(async () => {
            window.__editorCursorStage = 'loading production editor modules'
            await import('/src/style.css')
            const componentSource = await (await fetch('/src/components/canvas/TextNodeEditorModalNext.vue')).text()
            const vueUrl = componentSource.match(/from\\s+["']([^"']*\\/vue\\.js[^"']*)["']/)?.[1]
            const awarenessSource = await (await fetch('/src/composables/useAwareness.ts')).text()
            const yjsUrl = awarenessSource.match(/from\\s+["']([^"']*\\/yjs\\.js[^"']*)["']/)?.[1]
            if (!vueUrl || !yjsUrl) throw Error('Missing shared Vue/Yjs runtime')
            const { createApp, h, nextTick, ref } = await import(vueUrl)
            const Y = await import(yjsUrl)
            const { i18n } = await import('/src/locales/index.ts')
            const { resolveRelativeTextCursor } = await import('/src/composables/useAwareness.ts')
            const { markdownIndexToOffset } = await import('/src/utils/remoteTextGeometry.ts')
            const { default: TextEditor } = await import('/src/components/canvas/TextNodeEditorModalNext.vue')
            const { default: MarkdownEditor } = await import('/src/components/canvas/MarkdownNodeEditorModalNext.vue')
            const pause = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const waitFor = async (test, label) => {
                const started = Date.now()
                while (Date.now() - started < 10000) { if (test()) return; await new Promise(resolve => setTimeout(resolve, 20)) }
                throw Error('Editor cursor timeout: ' + label)
            }
            const assert = (condition, label) => { if (!condition) throw Error(label) }
            const encode = (text, offset) => btoa(String.fromCharCode(...Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, offset))))
            async function mount(Component, kind, initial) {
                const doc = new Y.Doc(), text = doc.getText('nodeText')
                text.insert(0, initial)
                const content = ref({ kind, data: text.toString() }), users = ref([]), selections = []
                text.observe(() => { content.value = { kind, data: text.toString() } })
                const host = document.createElement('div'); document.body.append(host)
                const app = createApp({ render: () => h(Component, {
                    nodeId: 'cursor-node', content: content.value, showRemoteCursors: true,
                    onUpdate: (id, value) => { if (text.toString() !== value) { text.delete(0, text.length); text.insert(0, value) } },
                    'onSelection-change': (id, anchor, head) => selections.push({ anchor, head })
                }) })
                app.use(i18n)
                app.provide('awareness', { otherUsers: users, getNodeText: () => text, resolveTextCursor: resolveRelativeTextCursor })
                app.mount(host); await nextTick(); await new Promise(resolve => setTimeout(resolve, 250)); await pause()
                const presence = (anchor, head = anchor) => {
                    users.value = [{ clientId: 27, user: { name: 'Remote editor', color: '#6633cc' }, textCursor: {
                        nodeId: 'cursor-node', position: anchor, selectionEnd: head, anchor: encode(text, anchor), head: encode(text, head)
                    } }]
                }
                return { text, users, selections, presence, close: async () => { app.unmount(); host.remove(); doc.destroy(); await pause() } }
            }
            const plainSource = 'Alpha beta gamma\\n' + Array.from({ length: 90 }, (_, index) => 'Line ' + index + ' remote cursor text.').join('\\n')
            window.__editorCursorStage = 'mounting Text editor'
            const plain = await mount(TextEditor, 'text', plainSource)
            let textResult
            try {
                const textarea = document.querySelector('.text-next-textarea')
                assert(textarea instanceof HTMLTextAreaElement, 'Actual text editor did not mount')
                textarea.focus(); textarea.setSelectionRange(2, 5); textarea.scrollTop = 0; await pause()
                const initialAnchor = plainSource.indexOf('remote'), initialHead = initialAnchor + 6
                plain.presence(initialAnchor, initialHead)
                await waitFor(() => document.querySelector('.text-next-body .remote-text-caret'), 'text caret')
                await pause()
                let caret = document.querySelector('.text-next-body .remote-text-caret')
                const firstTop = caret.getBoundingClientRect().top
                assert(Number(caret.dataset.position) === initialAnchor && Number(caret.dataset.selectionEnd) === initialHead, 'Text cursor source offsets are wrong')
                assert(document.querySelectorAll('.text-next-body .remote-text-selection').length > 0, 'Text remote selection is missing')
                assert(textarea.selectionStart === 2 && textarea.selectionEnd === 5, 'Presence changed local textarea selection')
                const originalY = caret.getBoundingClientRect().top
                const originalScroll = textarea.scrollTop
                textarea.scrollTop = 65; textarea.dispatchEvent(new Event('scroll')); await pause()
                assert(Math.abs(caret.getBoundingClientRect().top - originalY + textarea.scrollTop - originalScroll) < 2 && textarea.scrollTop > 0, 'Text cursor did not track scroll: ' + JSON.stringify({ originalY, currentY: caret.getBoundingClientRect().top, originalScroll, scrollTop: textarea.scrollTop, style: caret.style.cssText }))
                assert(textarea.selectionStart === 2 && textarea.selectionEnd === 5, 'Scroll measurement moved local selection')
                textarea.scrollTop = 0
                plain.text.insert(0, 'Prelude\\n')
                await waitFor(() => Number(document.querySelector('.text-next-body .remote-text-caret')?.dataset.position) === initialAnchor + 8, 'text relative position movement')
                await pause()
                caret = document.querySelector('.text-next-body .remote-text-caret')
                assert(caret.getBoundingClientRect().top > firstTop + 20, 'Remote insertion did not move text caret to next line')
                assert(textarea.selectionStart === 10 && textarea.selectionEnd === 13, 'External text update did not preserve local selection')
                const computed = getComputedStyle(textarea), canvas = document.createElement('canvas'), context = canvas.getContext('2d')
                context.font = computed.font
                const lineStart = plain.text.toString().lastIndexOf('\\n', initialHead + 8 - 1) + 1
                const expectedLeft = textarea.getBoundingClientRect().left + parseFloat(computed.paddingLeft) + context.measureText(plain.text.toString().slice(lineStart, initialHead + 8)).width
                assert(Math.abs(caret.getBoundingClientRect().left - expectedLeft) < 3, 'Textarea mirror does not match actual font/padding')
                textResult = { nativeComponent: true, selectionPainted: true, mirrorFontAndPadding: true, relativePositionMoved: true, scrollTracked: true, localSelectionPreserved: true }
            } finally { await plain.close() }
            const markdown = '# Shared title\\n\\nParagraph with **bold words** and tail.\\n\\n- list item one\\n- second item\\n\\n' + Array.from({ length: 65 }, (_, index) => 'Paragraph ' + index + ' for scrolling.').join('\\n\\n')
            window.__editorCursorStage = 'mounting Markdown editor'
            const rich = await mount(MarkdownEditor, 'markdown', markdown)
            let markdownResult
            let keepRichForScreenshot = false
            try {
                await waitFor(() => document.querySelector('.md-next-editor .mu-content') && !document.querySelector('.md-next-loading'), 'actual Muya editor')
                const contentElement = Array.from(document.querySelectorAll('.md-next-editor .mu-content')).find(element => element.textContent.includes('Paragraph with'))
                const block = contentElement.__MUYA_BLOCK__, muya = block.muya
                const editor = muya.domNode
                editor.style.scrollBehavior = 'auto'
                const initialAnchor = markdown.indexOf('bold words') + 2, initialHead = markdown.indexOf('tail') + 2
                block.setCursor(3, 8, true)
                await pause()
                const localBefore = window.getSelection(), selectedBefore = localBefore.toString()
                const originalNodes = { anchor: localBefore.anchorNode, anchorOffset: localBefore.anchorOffset, focus: localBefore.focusNode, focusOffset: localBefore.focusOffset }
                const beforeState = JSON.stringify(muya.getState()), beforeHistory = JSON.stringify(muya.getHistory())
                rich.presence(initialAnchor, initialHead)
                window.__editorCursorStage = 'measuring Markdown presence'
                await waitFor(() => document.querySelector('.md-next-editor-wrap .remote-text-caret'), 'Markdown caret')
                await pause()
                let caret = document.querySelector('.md-next-editor-wrap .remote-text-caret')
                assert(document.querySelectorAll('.md-next-editor-wrap .remote-text-selection').length > 0, 'Markdown remote selection is missing')
                const now = window.getSelection()
                assert(now.anchorNode === originalNodes.anchor && now.anchorOffset === originalNodes.anchorOffset && now.focusNode === originalNodes.focus && now.focusOffset === originalNodes.focusOffset, 'Remote Markdown measurement changed local DOM selection')
                assert(JSON.stringify(muya.getState()) === beforeState && JSON.stringify(muya.getHistory()) === beforeHistory, 'Remote measurement mutated Muya state or history')
                const sourceSelection = muya.getCursorOffset(), sourceBefore = muya.getMarkdown()
                const expectedLocal = { anchor: markdownIndexToOffset(sourceBefore, sourceSelection.anchor), head: markdownIndexToOffset(sourceBefore, sourceSelection.focus) }
                // Muya source positions include heading/list/inline syntax, unlike textContent lengths.
                assert(rich.selections.some(selection => selection.anchor === expectedLocal.anchor && selection.head === expectedLocal.head), 'Markdown broadcast did not use source offsets')
                const topBefore = caret.getBoundingClientRect().top
                const scrollBefore = editor.scrollTop
                editor.scrollTop = 70; editor.dispatchEvent(new Event('scroll')); await pause()
                assert(Math.abs(caret.getBoundingClientRect().top - topBefore + editor.scrollTop - scrollBefore) < 2 && editor.scrollTop > 0, 'Markdown cursor did not track editor scroll: ' + JSON.stringify({ topBefore, now: caret.getBoundingClientRect().top, scrollBefore, scrollTop: editor.scrollTop }))
                assert(window.getSelection().toString() === selectedBefore, 'Markdown scroll changed local selection')
                editor.scrollTop = 0
                window.__editorCursorStage = 'applying remote Markdown insertion'
                rich.text.insert(0, 'Prelude\\n\\n')
                await waitFor(() => Number(document.querySelector('.md-next-editor-wrap .remote-text-caret')?.dataset.position) === initialAnchor + 9, 'Markdown relative position movement')
                await pause()
                caret = document.querySelector('.md-next-editor-wrap .remote-text-caret')
                assert(caret.getBoundingClientRect().top > topBefore + 20, 'Remote Markdown insertion did not move caret')
                assert(window.getSelection().toString() === selectedBefore, 'External Markdown update did not retain local selected text')
                const afterCursor = muya.getCursorOffset(), afterMarkdown = muya.getMarkdown()
                assert(markdownIndexToOffset(afterMarkdown, afterCursor.anchor) === expectedLocal.anchor + 9 && markdownIndexToOffset(afterMarkdown, afterCursor.focus) === expectedLocal.head + 9, 'External Markdown selection did not follow source insertion')
                const listStart = rich.text.toString().indexOf('list item') + 3
                window.__editorCursorStage = 'measuring nested list cursor'
                rich.presence(listStart, listStart + 5)
                await pause()
                assert(Number(document.querySelector('.md-next-editor-wrap .remote-text-caret')?.dataset.position) === listStart, 'Nested list source mapping failed')
                markdownResult = { nativeMuyaComponent: true, inlineAndListSourceMapping: true, selectionPainted: true, sourceOffsetsBroadcast: true, relativePositionMoved: true, scrollTracked: true, localSelectionPreserved: true, stateAndHistoryUnchangedByMeasurement: true }
                window.__editorCursorCleanup = rich.close
                keepRichForScreenshot = true
            } finally { if (!keepRichForScreenshot) await rich.close() }
            return { passed: true, text: textResult, markdown: markdownResult }
        })()`)
        const screenshot = await cdp.call('Page.captureScreenshot', { format: 'png' })
        fs.writeFileSync(path.join(evidenceDirectory, 'markdown-remote-cursor.png'), Buffer.from(screenshot.data, 'base64'))
        await cdp.evaluate('window.__editorCursorCleanup?.()')
        const output = path.join(webRoot, '.cache/editor-cursors-validation-latest.json')
        fs.mkdirSync(path.dirname(output), { recursive: true })
        fs.writeFileSync(output, JSON.stringify(evidence, null, 2) + '\n')
        console.log(JSON.stringify(evidence, null, 2))
    } catch (error) {
        if (cdp) {
            try { console.error('Cursor validation stage:', await cdp.evaluate('window.__editorCursorStage')) } catch { /* renderer unavailable */ }
        }
        throw error
    } finally {
        cdp?.socket.close(); stop(electron); stop(vite); fs.closeSync(runtimeOutput)
    }
}
main().then(() => process.exit(0)).catch(error => { console.error(error.stack || error); process.exit(1) })
