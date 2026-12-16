const { app, BrowserWindow, ipcMain } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const createCatalog = require('./catalog.cjs')

const scratch = process.env.CONSTELLA_PROTOTYPE_DIR
const page = path.join(scratch, 'page', 'index.html')
const interactive = process.argv.includes('--interactive')
app.enableSandbox()
app.disableHardwareAcceleration()

async function run() {
    const catalog = await createCatalog(scratch)
    app.once('will-quit', catalog.close)
    const window = new BrowserWindow({
        show: false, width: 1440, height: 960, useContentSize: true,
        webPreferences: {
            nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
            backgroundThrottling: false, preload: path.join(__dirname, 'preload.cjs')
        }
    })
    const contents = window.webContents
    contents.on('render-process-gone', (_event, details) => console.error('Renderer exited', details.reason, details.exitCode))
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', event => event.preventDefault())
    contents.on('will-frame-navigate', event => {
        if (event.url !== 'about:srcdoc') event.preventDefault()
    })
    contents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
    contents.session.setPermissionCheckHandler(() => false)
    let requests = 0
    contents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, respond) => {
        requests++
        respond({ cancel: true })
    })
    let errors = 0
    contents.on('console-message', details => {
        if (details.level !== 'error') return
        errors++
        console.error(details.message.slice(0, 300))
    })
    ipcMain.handle('prototype:sample', async (event, source, action) => {
        assert(event.senderFrame === contents.mainFrame && event.senderFrame.url === pathToFileURL(page).href)
        assert(['installed', 'development'].includes(source))
        assert(['load', 'reload', 'disable', 'enable'].includes(action))
        if (action === 'disable' || action === 'enable') await catalog.toggle(source, action === 'enable')
        if (action === 'disable') return
        if (action === 'reload' && source === 'development') await catalog.reloadDevelopment()
        return catalog.resource(source)
    })
    const report = { electron: process.versions.electron }
    for (const source of ['installed', 'development']) {
        await window.loadFile(page)
        await contents.executeJavaScript('window.prototypeReady')
        if (interactive) return window.show()
        report[source] = await require('./observe.cjs')(contents, source)
    }
    report.networkRequests = requests
    report.consoleErrors = errors
    assert.equal(requests, 0)
    assert.equal(errors, 0)
    fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify(report, null, 2))
    window.destroy()
}

app.whenReady().then(run).catch(error => {
    fs.writeSync(2, (error.stack || String(error)) + '\n')
    app.exit(1)
})
app.on('window-all-closed', () => app.quit())
