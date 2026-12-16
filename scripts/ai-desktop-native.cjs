const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { buildSync } = require('esbuild')
const { temporaryDirectory, spawnTestProcess, stop } = require('./test-support/test-runtime.cjs')

const syntheticKey = 'native-synthetic-credential-only'

async function child() {
    const { app, BrowserWindow, ipcMain, safeStorage } = require('electron')
    const { createDesktopAiClient, registerDesktopAiHandlers } = require(process.env.CONSTELLA_AI_CLIENT_MODULE)
    const directory = process.env.CONSTELLA_AI_NATIVE_DIRECTORY
    const phase = process.env.CONSTELLA_AI_NATIVE_PHASE
    app.setPath('userData', path.join(directory, 'profile'))
    app.disableHardwareAcceleration()
    app.enableSandbox()
    await app.whenReady()
    let window
    const vaultFile = path.join(directory, 'credentials.json')
    const client = createDesktopAiClient({ storagePath: () => vaultFile, safeStorage })
    registerDesktopAiHandlers({ client, ipcMain, assertMainFrame: event => {
        if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw Error('frame-required')
    } })
    window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: process.env.CONSTELLA_AI_NATIVE_PRELOAD } })
    try {
        await window.loadURL('data:text/html,<html><body>AI native boundary</body></html>')
        const context = { scope: 'native-service/native-user', sessionId: phase }
        const baseUrl = process.env.CONSTELLA_AI_NATIVE_UPSTREAM
        const call = async (method, input) => window.webContents.executeJavaScript('window.electron.aiClient[' + JSON.stringify(method) + '](' + JSON.stringify(input) + ')')
        await call('openSession', context)
        const configured = await call('configureConnection', { context, connectionId: 'native', target: { baseUrl, catalog: 'openai' }, ...(phase === 'save' ? { apiKey: syntheticKey, persist: true } : {}) })
        assert.equal(configured.hasKey, true)
        assert.equal(configured.persistence, 'secure')
        assert.equal(JSON.stringify(configured).includes(syntheticKey), false)
        assert.equal(fs.readFileSync(vaultFile, 'utf8').includes(syntheticKey), false)
        const boundary = await window.webContents.executeJavaScript('(' + (async function () {
            return new Promise(resolve => {
                const frame = document.createElement('iframe')
                frame.sandbox = 'allow-scripts'
                frame.srcdoc = '<script>let parentReadable=false;try{parentReadable=!!parent.electron}catch{};parent.postMessage({type:"ai-native-frame",bridge:typeof window.electron!=="undefined",parentReadable},"*")</script>'
                const listener = event => {
                    if (event.source !== frame.contentWindow || event.data?.type !== 'ai-native-frame') return
                    window.removeEventListener('message', listener)
                    resolve(event.data)
                }
                window.addEventListener('message', listener)
                document.body.append(frame)
            })
        }).toString() + ')()')
        assert.equal(boundary.bridge, false)
        assert.equal(boundary.parentReadable, false)
        let streamed = false
        if (phase === 'restore') {
            const reference = { context, connectionId: 'native', credentialRevision: configured.credentialRevision }
            const models = await call('listModels', { ...reference, requestId: 'native-models' })
            assert.equal(models.ok, true)
            assert.equal(models.data.data[0].id, 'native-test-model')
            const body = JSON.stringify({ model: 'native-test-model', stream: true, messages: [{ role: 'user', content: 'native synthetic test' }] })
            await call('startChat', { ...reference, requestId: 'native-chat', body })
            let data = ''
            for (let count = 0; count < 100; count++) {
                const result = await call('readChat', { context, requestId: 'native-chat' })
                assert.equal(result.error, undefined)
                data += result.chunks.map(chunk => Buffer.from(chunk).toString()).join('')
                if (result.done) break
            }
            assert.match(data, /data: \[DONE\]/)
            streamed = true
        }
        await call('closeSession', context)
        fs.writeFileSync(path.join(directory, phase + '-result.json'), JSON.stringify({ passed: true, phase, persistence: configured.persistence, credentialRevision: configured.credentialRevision, hasKey: configured.hasKey, rendererReceivedKey: false, diskContainsPlaintext: false, iframeHasBridge: boundary.bridge, iframeReadsParent: boundary.parentReadable, actualSafeStorage: true, streamed, sandbox: true }, null, 2))
    } finally { client.dispose(); window.destroy(); app.quit() }
}

async function main() {
    const root = path.resolve(__dirname, '..')
    const directory = temporaryDirectory('ai-desktop-native')
    const evidence = path.join(root, '.cache', 'ai-desktop-native', String(Date.now()))
    fs.mkdirSync(evidence, { recursive: true })
    const clientModule = path.join(directory, 'client.cjs'), preload = path.join(directory, 'preload.cjs')
    buildSync({ entryPoints: [path.join(root, 'electron/aiClient.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: clientModule })
    buildSync({ entryPoints: [path.join(root, 'electron/preload.ts')], bundle: true, platform: 'node', external: ['electron'], format: 'cjs', outfile: preload })
    const requests = []
    const server = http.createServer((request, response) => {
        assert.equal(request.headers.authorization, 'Bearer ' + syntheticKey)
        const chunks = []
        request.on('data', chunk => chunks.push(chunk))
        request.on('end', () => {
            requests.push({ path: request.url, method: request.method, expectedCredential: true, bodyBytes: Buffer.concat(chunks).length })
            if (request.method === 'GET') {
                response.writeHead(200, { 'content-type': 'application/json' })
                response.end(JSON.stringify({ data: [{ id: 'native-test-model' }] }))
            } else {
                response.writeHead(200, { 'content-type': 'text/event-stream' })
                response.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: JSON.stringify({ body: 'OK' }) }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n')
            }
        })
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
        for (const phase of ['save', 'restore']) {
            const environment = { ...process.env, CONSTELLA_AI_CLIENT_MODULE: clientModule, CONSTELLA_AI_NATIVE_DIRECTORY: directory, CONSTELLA_AI_NATIVE_PHASE: phase, CONSTELLA_AI_NATIVE_PRELOAD: preload, CONSTELLA_AI_NATIVE_UPSTREAM: 'http://127.0.0.1:' + server.address().port + '/v1' }
            delete environment.ELECTRON_RUN_AS_NODE
            const log = fs.openSync(path.join(evidence, phase + '.log'), 'w')
            const processHandle = spawnTestProcess(require('electron'), [__filename, '--child', '--no-first-run', '--disable-background-networking'], { cwd: root, env: environment, windowsHide: true, stdio: ['ignore', log, log] })
            try {
                const code = await Promise.race([new Promise((resolve, reject) => { processHandle.on('exit', resolve); processHandle.on('error', reject) }), new Promise((_, reject) => { const timer = setTimeout(() => reject(Error('native electron timeout')), 45000); timer.unref() })])
                assert.equal(code, 0, 'Electron ' + phase + '; see runtime log')
            } finally { stop(processHandle); fs.closeSync(log) }
        }
        const saved = JSON.parse(fs.readFileSync(path.join(directory, 'save-result.json'), 'utf8'))
        const restored = JSON.parse(fs.readFileSync(path.join(directory, 'restore-result.json'), 'utf8'))
        assert.notEqual(saved.credentialRevision, restored.credentialRevision)
        assert.equal(requests.length, 2)
        const result = { passed: true, twoElectronProcesses: true, actualSafeStorage: true, restoredAfterRestart: true, freshCredentialRevision: true, rendererKeyReadback: false, iframeBridge: false, requests, paidRequests: 0, externalNetworkRequests: 0, results: [saved, restored] }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2))
        console.log('Desktop native credential + IPC restart validation passed: ' + path.relative(root, path.join(evidence, 'result.json')))
    } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
}

if (process.argv.includes('--child')) child().catch(error => { console.error(error); require('electron').app.exit(1) })
else main().catch(error => { console.error(error); process.exitCode = 1 })
