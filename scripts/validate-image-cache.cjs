// Exercise the production ImageCacheService against Chromium's real IndexedDB.
// This intentionally uses the Vite source module so its aliases and browser
// behavior are validated without a Node IndexedDB shim.
const path = require('node:path')
const fs = require('node:fs')
const net = require('node:net')
const { spawn } = require('node:child_process')
const { createRequire } = require('node:module')

const webRoot = path.resolve(__dirname, '..')
const serverRequire = createRequire(path.resolve(webRoot, '../server/package.json'))
const WebSocket = serverRequire('ws')
const electronExecutable = process.argv[2] || require('electron')

function killProcessTree(child) {
    if (!child || child.exitCode !== null || !child.pid) return
    if (process.platform === 'win32') {
        const { spawnSync } = require('node:child_process')
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } else {
        child.kill('SIGTERM')
    }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, label, timeout = 30000) {
    const started = Date.now()
    while (Date.now() - started < timeout) {
        try {
            const result = await check()
            if (result) return result
        } catch { /* server or browser is still starting */ }
        await delay(100)
    }
    throw new Error(`Timed out: ${label}`)
}
async function freePort() {
    const probe = net.createServer()
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const value = probe.address().port
    await new Promise((resolve) => probe.close(resolve))
    return value
}
class Cdp {
    constructor(socket) {
        this.socket = socket
        this.id = 0
        this.pending = new Map()
        socket.on('message', (message) => {
            const data = JSON.parse(message)
            const pending = this.pending.get(data.id)
            if (!pending) return
            this.pending.delete(data.id)
            data.error ? pending.reject(new Error(data.error.message)) : pending.resolve(data.result)
        })
    }
    call(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = ++this.id
            const timer = setTimeout(() => {
                this.pending.delete(id)
                reject(new Error(`CDP timeout: ${method}`))
            }, 60000)
            this.pending.set(id, {
                resolve: (value) => { clearTimeout(timer); resolve(value) },
                reject: (error) => { clearTimeout(timer); reject(error) }
            })
            this.socket.send(JSON.stringify({ id, method, params }))
        })
    }
    async evaluate(expression) {
        const result = await this.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (result.exceptionDetails) {
            throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
        }
        return result.result.value
    }
    close() { this.socket.close() }
}

async function main() {
    const vitePort = await freePort()
    const debugPort = await freePort()
    const evidenceDir = path.join(webRoot, '.cache/image-cache-validation')
    fs.mkdirSync(evidenceDir, { recursive: true })
    const runtimeLog = fs.openSync(path.join(evidenceDir, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite'; import vue from '@vitejs/plugin-vue'; import path from 'node:path';
        const testPage={name:'isolated-image-cache-test',configureServer(server){server.middlewares.use('/__image_cache_test',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body></body></html>')})}};
        const server=await createServer({configFile:false,cacheDir:${JSON.stringify(require('./test-support/test-runtime.cjs').temporaryDirectory('vite'))},plugins:[testPage,vue()],resolve:{alias:{'@':path.resolve('src'),'@muyajs/core':path.resolve('vendor/muya/src/index.ts')}},optimizeDeps:{entries:['src/services/imageCache.ts','src/components/canvas/ImageViewer.vue','src/plugins/image/ImageRenderer.vue','src/composables/useCanvasAssets.ts']},define:{__APP_VERSION__:JSON.stringify('v1.4.2')},server:{host:'127.0.0.1',port:${vitePort},strictPort:true}});
        await server.listen(); server.printUrls();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], {
        cwd: webRoot,
        env: { ...process.env, BROWSER: 'none' },
        stdio: ['ignore', runtimeLog, runtimeLog],
        windowsHide: true
    })
    let electronProcess
    let cdp
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/src/services/imageCache.ts`)).ok, 'Vite source module')
        const mainFile = path.join(evidenceDir, 'electron-test.cjs')
        fs.writeFileSync(mainFile, `const {app,BrowserWindow}=require('electron'); app.disableHardwareAcceleration(); app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1000,height:760,webPreferences:{backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__image_cache_test')}); app.on('window-all-closed',()=>app.quit());`)
        const electronEnv = { ...process.env }; delete electronEnv.ELECTRON_RUN_AS_NODE
        electronProcess = spawn(electronExecutable, [mainFile, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu'], {
            cwd: webRoot,
            env: electronEnv,
            stdio: ['ignore', runtimeLog, runtimeLog],
            windowsHide: true
        })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((item) => item.type === 'page'), 'Electron renderer')
        const socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        cdp = new Cdp(socket)
        await cdp.call('Runtime.enable')
        await cdp.call('Page.enable')
        await cdp.call('Page.navigate', { url: `http://127.0.0.1:${vitePort}/__image_cache_test` })
        await until(() => cdp.evaluate('location.pathname === "/__image_cache_test" && document.readyState === "complete"'), 'Vite test page')
        console.log('Running real IndexedDB image cache cases...')
        const result = await cdp.evaluate(`(async () => {
            const { ImageCacheService } = await import('/src/services/imageCache.ts?cache-validation=1')
            await new Promise((resolve, reject) => { const request = indexedDB.deleteDatabase('constella-image-cache'); request.onsuccess = request.onerror = request.onblocked = () => resolve() })
            const scope = { serverUrl: 'HTTP://example.test/', userId: 'user-a', roomId: 'room-a', assetId: 'asset-a' }
            const first = new ImageCacheService({ limitBytes: 10, maxAgeMs: 50 })
            let calls = 0
            const fetchBlob = () => { calls += 1; return Promise.resolve(new Blob(['12345'], { type: 'image/png' })) }
            await first.getOrFetch({ ...scope, version: 'v1', fetchBlob })
            await first.getOrFetch({ ...scope, version: 'v1', fetchBlob })
            const hitCalls = calls
            await first.getOrFetch({ ...scope, version: 'v2', fetchBlob })
            const replaced = await first.getStats(scope)
            await new Promise((resolve) => setTimeout(resolve, 60))
            const expired = await first.getStats(scope)
            const second = new ImageCacheService({ limitBytes: 8, maxAgeMs: 30000 })
            let lruCalls = 0
            const lruBlob = () => { lruCalls += 1; return Promise.resolve(new Blob(['12345'], { type: 'image/png' })) }
            await second.getOrFetch({ ...scope, assetId: 'lru-a', version: 'v1', fetchBlob: lruBlob })
            await second.getOrFetch({ ...scope, assetId: 'lru-b', version: 'v1', fetchBlob: lruBlob })
            const lruStats = await second.getStats({ serverUrl: scope.serverUrl, userId: scope.userId, roomId: scope.roomId })
            const otherScope = { ...scope, roomId: 'room-b', assetId: 'other' }
            await second.getOrFetch({ ...otherScope, version: 'v1', fetchBlob: lruBlob })
            const isolated = await second.getStats({ serverUrl: scope.serverUrl, userId: scope.userId, roomId: 'room-b' })
            await second.clear()
            const variants = new ImageCacheService({ limitBytes: 100, maxAgeMs: 30000 })
            let variantCalls = 0
            const variantBlob = () => { variantCalls += 1; return Promise.resolve(new Blob(['12345'], { type: 'image/png' })) }
            await variants.getOrFetch({ ...scope, version: 'v1', variant: 'preview', fetchBlob: variantBlob })
            await variants.getOrFetch({ ...scope, version: 'v1', variant: 'original', fetchBlob: variantBlob })
            await variants.getOrFetch({ ...scope, version: 'v1', variant: 'preview', fetchBlob: variantBlob })
            await variants.getOrFetch({ ...scope, version: 'v1', variant: 'original', fetchBlob: variantBlob })
            const variantStats = await variants.getStats(scope)
            await variants.getOrFetch({ ...scope, version: 'v2', variant: 'original', fetchBlob: variantBlob })
            const versionStats = await variants.getStats(scope)
            await variants.clear({ ...scope, userId: 'different-user' })
            const userIsolation = await variants.getStats(scope)
            await variants.clear(scope)
            const cleared = await variants.getStats(scope)
            const oversized = new ImageCacheService({ limitBytes: 1 })
            const uncachedBlob = await oversized.getOrFetch({ ...scope, version: 'v1', fetchBlob: variantBlob })
            const oversizedStats = await oversized.getStats(scope)
            const concurrent = new ImageCacheService({ limitBytes: 8 })
            await Promise.all(['concurrent-a', 'concurrent-b'].map(assetId => concurrent.getOrFetch({ ...scope, assetId, version: 'v1', fetchBlob: () => Promise.resolve(new Blob(['12345'])) })))
            const concurrentStats = await concurrent.getStats({ serverUrl: scope.serverUrl, userId: scope.userId, roomId: scope.roomId })
            await concurrent.clear()
            let completeDownload
            const pendingDownload = concurrent.getOrFetch({ ...scope, version: 'v1', fetchBlob: () => new Promise(resolve => { completeDownload = resolve }) })
            while (!completeDownload) await new Promise(resolve => setTimeout(resolve, 5))
            await concurrent.clear(scope)
            completeDownload(new Blob(['12345']))
            await pendingDownload
            const clearDuringDownload = await concurrent.getStats(scope)
            const originalPut = IDBObjectStore.prototype.put
            let quotaFallbackBytes = 0
            try {
                IDBObjectStore.prototype.put = function () { throw new DOMException('Simulated quota exhaustion', 'QuotaExceededError') }
                quotaFallbackBytes = (await concurrent.getOrFetch({ ...scope, version: 'quota', fetchBlob: () => Promise.resolve(new Blob(['12345'])) })).size
            } finally { IDBObjectStore.prototype.put = originalPut }
            const quotaStats = await concurrent.getStats(scope)
            await concurrent.clear()
            const catalogue = new ImageCacheService({ limitBytes: 1000 })
            const catalogueBlob = () => Promise.resolve(new Blob(['12345']))
            for (const assetId of ['kept', 'deleted']) {
                for (const variant of ['preview', 'original']) await catalogue.getOrFetch({ ...scope, assetId, variant, version: 'v1', fetchBlob: catalogueBlob })
            }
            const unrelated = [
                { ...scope, roomId: 'other-room', assetId: 'unrelated' },
                { ...scope, userId: 'other-user', assetId: 'unrelated' },
                { ...scope, serverUrl: 'https://other.example.test', assetId: 'unrelated' }
            ]
            for (const entry of unrelated) await catalogue.getOrFetch({ ...entry, version: 'v1', fetchBlob: catalogueBlob })
            let finishDeletedDownload
            const pendingDeletedDownload = catalogue.getOrFetch({ ...scope, assetId: 'pending-deleted', version: 'v1', fetchBlob: () => new Promise(resolve => { finishDeletedDownload = resolve }) })
            while (!finishDeletedDownload) await new Promise(resolve => setTimeout(resolve, 5))
            await catalogue.retainRoomAssets(scope, ['kept'])
            finishDeletedDownload(new Blob(['12345']))
            await pendingDeletedDownload
            const retainedCatalogue = await catalogue.getStats({ ...scope, assetId: 'kept' })
            const deletedCatalogue = await catalogue.getStats({ ...scope, assetId: 'deleted' })
            const deletedInFlightCatalogue = await catalogue.getStats({ ...scope, assetId: 'pending-deleted' })
            const unrelatedCatalogue = await Promise.all(unrelated.map(entry => catalogue.getStats(entry)))
            await catalogue.getOrFetch({ ...scope, assetId: 'deleted', version: 'v1', fetchBlob: catalogueBlob })
            const deletedRefillCatalogue = await catalogue.getStats({ ...scope, assetId: 'deleted' })
            return { hitCalls, replaced, expired, lruCalls, lruStats, isolated, variantCalls, variantStats, versionStats, userIsolation, cleared, uncachedBytes: uncachedBlob.size, oversizedStats, concurrentStats, clearDuringDownload, quotaFallbackBytes, quotaStats, retainedCatalogue, deletedCatalogue, deletedInFlightCatalogue, unrelatedCatalogue, deletedRefillCatalogue }
        })()`)
        if (result.hitCalls !== 1 || result.replaced.entries !== 1 || result.expired.entries !== 0 || result.lruStats.entries !== 1 || result.isolated.entries !== 1
            || result.variantCalls !== 4 || result.variantStats.entries !== 2 || result.versionStats.entries !== 1 || result.userIsolation.entries !== 1
            || result.cleared.entries !== 0 || result.uncachedBytes !== 5 || result.oversizedStats.entries !== 0
            || result.concurrentStats.entries !== 1 || result.clearDuringDownload.entries !== 0 || result.quotaFallbackBytes !== 5 || result.quotaStats.entries !== 0
            || result.retainedCatalogue.entries !== 2 || result.deletedCatalogue.entries !== 0 || result.deletedInFlightCatalogue.entries !== 0
            || result.unrelatedCatalogue.some(scope => scope.entries !== 1) || result.deletedRefillCatalogue.entries !== 0) {
            throw new Error(`Unexpected cache result: ${JSON.stringify(result)}`)
        }
        console.log('Running mounted image viewer and clipboard adapter cases...')
        const viewer = await cdp.evaluate(`(async () => {
            // Test the real application palette, not component CSS fallbacks.
            await import('/src/style.css')
            // Vite's optimized dependency URL carries a cache revision. Reuse
            // the same Vue module URL as the real component to keep one runtime.
            const componentSource = await (await fetch('/src/components/canvas/ImageViewer.vue')).text()
            const vueModuleUrl = componentSource.match(/from\\s+["']([^"']*\\/vue\\.js[^"']*)["']/)?.[1]
            if (!vueModuleUrl) throw Error('Unable to locate the component Vue runtime')
            const { createApp, h, nextTick, ref } = await import(vueModuleUrl)
            const { i18n } = await import('/src/locales/index.ts')
            const { default: ImageViewer, resolveImageViewerAsset } = await import('/src/components/canvas/ImageViewer.vue')
            const { apiService } = await import('/src/services/api.ts')
            const { imageCacheService } = await import('/src/services/imageCache.ts')
            await imageCacheService.clear()
            const oldFetch = apiService.fetchAssetBlob
            const oldBase = apiService.getBaseUrl()
            const oldGetAssets = apiService.getAssets
            const oldElectron = Object.getOwnPropertyDescriptor(window, 'electron')
            const oldClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
            const oldTheme = document.documentElement.getAttribute('data-theme')
            if (oldElectron && !oldElectron.configurable) throw Error('Clipboard validation requires an isolated, replaceable Electron bridge')
            const canvas = document.createElement('canvas'); canvas.width = 40; canvas.height = 20
            const context = canvas.getContext('2d'); context.fillStyle = '#6633cc'; context.fillRect(0, 0, 40, 20)
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
            let downloads = 0, closed = 0
            apiService.setBaseUrl('http://image-viewer.example.test')
            apiService.fetchAssetBlob = async () => { downloads += 1; return blob }
            const host = document.createElement('div'); host.id = 'image-viewer-validation'; document.body.append(host)
            const waitFor = async (check, label) => {
                const started = Date.now()
                while (Date.now() - started < 5000) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 20)) }
                throw Error('Viewer timeout: ' + label)
            }
            const assert = (condition, label) => { if (!condition) throw Error(label) }
            const color = value => {
                if (/^#[\\da-f]{6}$/i.test(value)) return [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16)).concat(1)
                const channels = value.match(/[\\d.]+/g)?.map(Number)
                assert(/^rgba?\\(/.test(value) && channels?.length >= 3, 'Unsupported computed CSS color: ' + value)
                return [channels[0], channels[1], channels[2], channels[3] ?? 1]
            }
            const composite = (foreground, background) => {
                const alpha = foreground[3] + background[3] * (1 - foreground[3])
                return [0, 1, 2].map(index => alpha ? (foreground[index] * foreground[3] + background[index] * background[3] * (1 - foreground[3])) / alpha : 0).concat(alpha)
            }
            const effectiveBackground = element => {
                const ancestors = []
                for (let node = element; node instanceof Element; node = node.parentElement) ancestors.unshift(node)
                // Browser canvas is white only if no opaque ancestor paints it.
                return ancestors.reduce((background, node) => composite(color(getComputedStyle(node).backgroundColor), background), [255, 255, 255, 1])
            }
            const luminance = rgba => rgba.slice(0, 3).map(channel => {
                const value = channel / 255
                return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
            }).reduce((value, channel, index) => value + channel * [0.2126, 0.7152, 0.0722][index], 0)
            const inspectContrast = (element, label) => {
                assert(element instanceof HTMLElement, 'Missing image viewer contrast target: ' + label)
                const style = getComputedStyle(element)
                assert(Number(style.opacity) >= 0.999, 'Normal text contrast must measure an enabled, opaque element: ' + label + '; opacity=' + style.opacity)
                const background = effectiveBackground(element)
                const foreground = composite(color(style.color), background)
                const first = luminance(foreground), second = luminance(background)
                const ratio = (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
                assert(ratio >= 4.5, label + ' normal-text contrast is below 4.5: ' + ratio.toFixed(3) + '; text=' + style.color + '; background=' + JSON.stringify(background))
                return { label, color: style.color, ownBackground: style.backgroundColor, compositedBackground: background.slice(0, 3).map(channel => Number(channel.toFixed(3))), ratio: Number(ratio.toFixed(3)) }
            }
            const restoreTheme = () => {
                if (oldTheme === null) document.documentElement.removeAttribute('data-theme')
                else document.documentElement.setAttribute('data-theme', oldTheme)
            }
            const themeContrast = async includeStatus => {
                const results = {}
                try {
                    for (const theme of ['light', 'dark']) {
                        document.documentElement.setAttribute('data-theme', theme)
                        await nextTick()
                        // Real global buttons/body have 300ms color transitions.
                        await new Promise(resolve => setTimeout(resolve, 350))
                        await waitFor(() => Array.from(host.querySelectorAll('.image-viewer__tools button:not(:disabled)')).every(button => Number(getComputedStyle(button).opacity) >= 0.999), theme + ' enabled controls finish opacity transition')
                        const palette = getComputedStyle(document.documentElement)
                        for (const token of ['--bg-primary', '--bg-tertiary', '--text-primary', '--text-secondary']) assert(palette.getPropertyValue(token).trim(), 'Missing real theme token: ' + token)
                        const panel = host.querySelector('.image-viewer')
                        await waitFor(() => Number(getComputedStyle(panel).opacity) >= 0.999, theme + ' viewer enter transition')
                        const panelStyle = getComputedStyle(panel)
                        const panelBackground = color(panelStyle.backgroundColor)
                        assert(panelBackground[3] > 0.75 && panelBackground[3] < 0.99, theme + ' viewer panel should remain visibly translucent: ' + panelStyle.backgroundColor)
                        const backdropStyle = getComputedStyle(host.querySelector('.image-viewer-backdrop'))
                        const viewportStyle = getComputedStyle(host.querySelector('.image-viewer__viewport'))
                        assert(backdropStyle.backdropFilter.includes('blur'), theme + ' backdrop is missing its frosted blur')
                        assert(panelStyle.backdropFilter.includes('blur'), theme + ' viewer panel is missing its frosted blur')
                        assert(viewportStyle.backdropFilter.includes('blur'), theme + ' viewport is missing its frosted blur')
                        const controls = Array.from(host.querySelectorAll('.image-viewer__tools button:not(:disabled)'))
                        const expectedEnabledControls = includeStatus ? 1 : 5
                        assert(controls.length === expectedEnabledControls, theme + ' toolbar must show ' + expectedEnabledControls + ' enabled image actions; enabled=' + controls.length + '; all=' + JSON.stringify(Array.from(host.querySelectorAll('.image-viewer__tools button')).map(button => ({ label: button.getAttribute('aria-label'), disabled: button.disabled }))))
                        for (const [index, button] of controls.entries()) {
                            const style = getComputedStyle(button)
                            assert(style.borderWidth === '0px', theme + ' toolbar button ' + index + ' should be borderless')
                            assert(style.width === '30px' && style.height === '30px', theme + ' toolbar button ' + index + ' should use the compact icon size')
                            assert(button.querySelector('svg'), theme + ' toolbar button ' + index + ' is missing its project icon')
                        }
                        const expectedButtonColor = theme === 'dark' ? [241, 245, 249, 1] : color(palette.getPropertyValue('--text-primary').trim())
                        // Changing the document theme updates the viewer's
                        // inline control color through a MutationObserver and
                        // Vue render. The button's CSS color transition can
                        // still expose the previous theme for a short period,
                        // so sample only after the computed value reaches the
                        // intended palette instead of relying on a fixed delay.
                        const buttonColorMatches = button => {
                            const actual = color(getComputedStyle(button).color)
                            return actual.slice(0, 3).every((channel, index) => Math.abs(channel - expectedButtonColor[index]) < 1)
                        }
                        await waitFor(() => controls.every(buttonColorMatches), theme + ' toolbar icons reach the current theme color')
                        const actualButtonColor = color(getComputedStyle(controls[0]).color)
                        assert(actualButtonColor.slice(0, 3).every((channel, index) => Math.abs(channel - expectedButtonColor[index]) < 1), theme + ' icon color does not match the toolbar theme: ' + JSON.stringify({ actual: actualButtonColor, expected: expectedButtonColor, inline: controls[0].getAttribute('style'), panelInline: panel.getAttribute('style'), panelColor: panelStyle.color, buttonCustom: getComputedStyle(controls[0]).getPropertyValue('--viewer-control-color'), buttonClass: controls[0].className, buttonOuter: controls[0].outerHTML.slice(0, 260) }))
                        results[theme] = {
                            text: inspectContrast(panel, theme + ' viewer text'),
                            title: inspectContrast(host.querySelector('.image-viewer__title'), theme + ' filename'),
                            zoom: inspectContrast(host.querySelector('.image-viewer__zoom'), theme + ' zoom percentage'),
                            // Disabled controls are not normal active text.
                            buttons: controls.map((button, index) => inspectContrast(button, theme + ' enabled button ' + index)),
                            compactBorderlessIcons: true,
                            frostedBackdrop: true,
                            translucentPanel: panelBackground[3]
                        }
                        if (includeStatus) results[theme].status = inspectContrast(host.querySelector('.image-viewer__status'), theme + ' viewport status')
                    }
                } finally { restoreTheme() }
                return results
            }
            let app
            const mount = async asset => {
                app = createApp(ImageViewer, { roomId: 'viewer-room', asset, onClose: () => { closed += 1 } })
                app.use(i18n); app.mount(host)
                await waitFor(() => host.querySelector('img')?.naturalWidth === 40 && !host.querySelector('.image-viewer__status'), 'decoded image')
                await nextTick()
            }
            try {
                const asset = resolveImageViewerAsset('viewer-image', { name: 'old.png', originalHash: 'old' }, [
                    { id: 'viewer-image', name: 'current.png', originalHash: 'v1', originalWidth: 40, originalHeight: 20 }
                ])
                assert(asset.originalHash === 'v1' && asset.name === 'current.png', 'Latest catalogue metadata was not selected')
                await mount(asset)
                assert(downloads === 1, 'First viewer open must fetch the original')
                const loadedThemeContrast = await themeContrast(false)
                const zoom = () => host.querySelector('.image-viewer__zoom').textContent.trim()
                const tools = host.querySelectorAll('.image-viewer__tools button')
                let desktopCopy
                Object.defineProperty(window, 'electron', { configurable: true, writable: true, value: { copyImage: async payload => { desktopCopy = payload; return true } } })
                tools[3].click(); await waitFor(() => desktopCopy, 'desktop clipboard adapter')
                assert(desktopCopy.mimeType === 'image/png' && desktopCopy.bytes instanceof Uint8Array, 'Desktop copy did not send typed PNG bytes')
                assert(Array.from(desktopCopy.bytes.slice(0, 8)).join(',') === '137,80,78,71,13,10,26,10', 'Desktop copy payload was not a PNG')
                const desktopBitmap = await createImageBitmap(new Blob([desktopCopy.bytes], { type: 'image/png' }))
                assert(desktopBitmap.width === 40 && desktopBitmap.height === 20, 'Desktop copy changed original image dimensions')
                desktopBitmap.close()
                let browserCopy
                Object.defineProperty(window, 'electron', { configurable: true, writable: true, value: undefined })
                Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async items => { browserCopy = items } } })
                tools[3].click(); await waitFor(() => browserCopy, 'browser clipboard adapter')
                assert(browserCopy.length === 1 && browserCopy[0].types.includes('image/png'), 'Browser copy did not create a PNG ClipboardItem')
                const browserBlob = await browserCopy[0].getType('image/png')
                const browserBitmap = await createImageBitmap(browserBlob)
                assert(browserBitmap.width === 40 && browserBitmap.height === 20, 'Browser copy changed original image dimensions')
                browserBitmap.close()
                tools[1].click(); await nextTick(); assert(zoom() === '120%', 'Zoom in failed')
                const viewport = host.querySelector('.image-viewer__viewport')
                viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 400, clientY: 400, bubbles: true, cancelable: true }))
                await nextTick(); assert(zoom() === '134%', 'Wheel zoom failed')
                // Pointer capture requires a browser-active pointer. Ignore capture
                // only for this synthetic pointer sequence; pan uses real handlers.
                viewport.setPointerCapture = () => {}
                viewport.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 100, clientY: 100, bubbles: true }))
                viewport.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 150, clientY: 130, bubbles: true }))
                viewport.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }))
                await nextTick(); assert(!host.querySelector('img').style.transform.includes('translate(0px, 0px)'), 'Pointer pan failed')
                tools[2].click(); await nextTick(); assert(zoom() === '100%' && host.querySelector('img').style.transform.includes('translate(0px, 0px)'), 'Fit window failed to recenter the image')
                for (let index = 0; index < 30; index += 1) tools[1].click()
                await nextTick(); assert(zoom() === '800%', 'Maximum zoom bound failed')
                for (let index = 0; index < 60; index += 1) tools[0].click()
                await nextTick(); assert(zoom() === '10%', 'Minimum zoom bound failed')
                tools[2].click(); await nextTick(); assert(zoom() === '100%', 'Fit window failed')
                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
                await waitFor(() => host.querySelector('.image-viewer-leave-active'), 'viewer leave transition')
                assert(closed === 0 && host.querySelector('.image-viewer'), 'Escape should animate the image viewer before closing it')
                await waitFor(() => closed === 1, 'viewer transition close')
                app.unmount(); app = null
                await mount(asset); assert(downloads === 1, 'Reopening viewer downloaded cached original')
                app.unmount(); app = null
                await mount({ ...asset, originalHash: 'v2' }); assert(downloads === 2, 'New asset revision did not refresh original')
                app.unmount(); app = null
                apiService.fetchAssetBlob = async () => new Blob(['not an image'], { type: 'image/png' })
                app = createApp(ImageViewer, { roomId: 'viewer-room', asset: { ...asset, originalHash: 'invalid' } })
                app.use(i18n); app.mount(host)
                await waitFor(() => !host.querySelector('img') && host.querySelector('.image-viewer__status')?.textContent.includes(i18n.global.t('canvas.imageViewer.loadFailed')), 'decode error')
                assert(host.querySelector('.image-viewer__tools button').disabled, 'Decode error left image actions enabled')
                const errorThemeContrast = await themeContrast(true)
                app.unmount(); app = null
                const { useCanvasAssets, withCurrentImageAsset } = await import('/src/composables/useCanvasAssets.ts')
                const { default: ImageRenderer } = await import('/src/plugins/image/ImageRenderer.vue')
                const originalNode = { id: 'image-node', content: { kind: 'image', data: 'constella://uploads/assets/viewer-room/render-image.png', metadata: { assetId: 'render-image', roomId: 'viewer-room', originalHash: 'old-node-hash' } } }
                const directoryAsset = { id: 'render-image', name: 'render.png', type: 'image/png', url: '/unused', originalHash: 'preview-v1', previewUrl: '/preview' }
                const renderNode = ref(withCurrentImageAsset(originalNode, [directoryAsset]))
                const previewCalls = []
                apiService.fetchAssetBlob = async (_room, _asset, variant) => { previewCalls.push(variant); return blob }
                app = createApp({ setup: () => () => h(ImageRenderer, { content: renderNode.value.content }) })
                app.mount(host)
                await waitFor(() => host.querySelector('img')?.naturalWidth === 40, 'node preview')
                const previousUrl = host.querySelector('img').src
                renderNode.value = withCurrentImageAsset(originalNode, [{ ...directoryAsset, originalHash: 'preview-v2' }])
                await waitFor(() => host.querySelector('img')?.naturalWidth === 40 && host.querySelector('img').src !== previousUrl, 'preview revision update')
                assert(previewCalls.length === 2 && previewCalls.every(variant => variant === 'preview'), 'Preview hash update did not fetch the new preview')
                assert(originalNode.content.metadata.originalHash === 'old-node-hash', 'Directory refresh mutated the source node')
                const currentUrl = host.querySelector('img').src
                renderNode.value = withCurrentImageAsset(originalNode, [{ ...directoryAsset, originalHash: 'preview-v2' }])
                await nextTick(); await new Promise(resolve => setTimeout(resolve, 50))
                assert(host.querySelector('img').src === currentUrl && previewCalls.length === 2, 'Unchanged catalogue refresh reloaded preview')
                app.unmount(); app = null
                const cacheScope = { serverUrl: apiService.getBaseUrl(), userId: localStorage.getItem('user_id') || 'anonymous', roomId: 'cold-catalogue-room' }
                for (const assetId of ['cold-kept', 'cold-deleted']) await imageCacheService.getOrFetch({ ...cacheScope, assetId, version: 'v1', fetchBlob: async () => blob })
                let assetsController
                apiService.getAssets = async () => ({ success: true, data: [{ id: 'cold-kept', name: 'Kept', type: 'image/png', url: '/kept' }] })
                app = createApp({ setup() { assetsController = useCanvasAssets({ roomId: cacheScope.roomId, t: value => value, toast: { success() {}, error() {} }, yjsNodes: {}, canvasAreaRef: ref(null), stagePosition: ref({ x: 0, y: 0 }), stageScale: ref(1) }); return () => h('div') } })
                app.mount(host)
                await waitFor(() => assetsController.roomAssets.value.length === 1, 'first directory refresh')
                assert((await imageCacheService.getStats({ ...cacheScope, assetId: 'cold-deleted' })).entries === 0, 'Cold-start directory left deleted persistent assets')
                assert((await imageCacheService.getStats({ ...cacheScope, assetId: 'cold-kept' })).entries === 1, 'Directory reconciliation deleted a current asset')
                apiService.getAssets = async () => ({ success: false, message: 'offline' })
                await assetsController.loadRoomAssets()
                assert((await imageCacheService.getStats({ ...cacheScope, assetId: 'cold-kept' })).entries === 1, 'Network failure cleared an available cached asset')
                return { downloads, catalogueMetadata: true, decoded: true, decodeErrorHandled: true, repeatedOpenCached: true, versionRefresh: true, zoomWheelPanResetFitBoundsEscape: true, closeTransition: true, compactBorderlessIcons: true, frostedBackdrop: true, desktopCopyPngBytes: true, browserCopyPngItem: true, systemClipboardUntouched: true, previewHashRefresh: true, previewPollingStable: true, sourceNodeUnchanged: true, firstCatalogueReconcilesPersistentCache: true, networkFailurePreservesCache: true, realThemeStyles: true, transparentBackgroundsComposited: true, minimumNormalTextContrast: 4.5, themeContrast: { loaded: loadedThemeContrast, error: errorThemeContrast } }
            } finally {
                restoreTheme()
                app?.unmount(); host.remove(); apiService.fetchAssetBlob = oldFetch; apiService.getAssets = oldGetAssets; apiService.setBaseUrl(oldBase)
                if (oldElectron) Object.defineProperty(window, 'electron', oldElectron); else delete window.electron
                if (oldClipboard) Object.defineProperty(navigator, 'clipboard', oldClipboard); else delete navigator.clipboard
                await imageCacheService.clear()
            }
        })()`)
        const evidence = { passed: true, checkedAt: new Date().toISOString(), result, viewer }
        const evidencePath = path.join(webRoot, '.cache', 'image-cache-validation-latest.json')
        fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
        fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`)
        console.log(JSON.stringify(evidence, null, 2))
    } finally {
        cdp?.close()
        killProcessTree(electronProcess)
        killProcessTree(vite)
        fs.closeSync(runtimeLog)
    }
}

main()
    .then(() => process.exit(0))
    .catch((error) => { console.error(error.stack || error); process.exit(1) })
