import { app, dialog } from 'electron'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import observeTasks from './observeTasks.cjs'

const scratch = app.getAppPath()
const profile = path.join(scratch, 'profile')
assert.equal(app.getPath('userData'), profile)
assert.equal(process.env.SKIP_BACKEND, 'true')
const report = { electron: process.versions.electron, confirmations: 0, requests: 0, errors: 0 }
let localEndpoint

dialog.showMessageBox = async (...args) => {
    assert.match(args.at(-1).message, /Notice Card Plugin/)
    assert(++report.confirmations <= 2)
    return { response: 1 }
}

async function waitFor(read, label) {
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
        const result = await read()
        if (result) return result
        await sleep(40)
    }
    throw Error('Not ready: ' + label)
}

async function checkFileOrigin(contents) {
    assert.equal(new URL(contents.getURL()).protocol, 'file:')
    const server = createServer((request, response) => {
        report.fileOrigin = request.headers.origin ?? 'absent'
        response.writeHead(204, { 'Access-Control-Allow-Headers': 'Content-Type' }).end()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
        localEndpoint = 'http://127.0.0.1:' + server.address().port + '/origin'
        const status = await contents.executeJavaScript(`fetch(${JSON.stringify(localEndpoint)}, {
            headers: { 'Content-Type': 'application/json' }
        }).then(response => response.status)`)
        assert.equal(status, 204)
        console.log('Desktop HTTP Origin', report.fileOrigin)
        assert.equal(report.fileOrigin, 'absent')
    } finally {
        localEndpoint = undefined
        server.close()
    }
}

async function observe(contents) {
    const execute = code => contents.executeJavaScript(code)
    const host = code => execute('window.integration.' + code)
    const frame = name => contents.mainFrame.frames.find(child => child.name === name)
    const snapshot = () => host('canvas.snapshot()')
    const card = state => state.nodes.find(node => node.id === 'card').content
    await execute('window.integrationReady')
    await checkFileOrigin(contents)
    assert.equal(await execute('typeof window.electron?.installPluginPackage'), 'function')
    assert.equal(await execute('typeof window.__CONSTELLA_PLUGIN_API__'), 'undefined')
    assert.equal(await execute('typeof window.require'), 'undefined')
    if (['win32', 'darwin'].includes(process.platform)) {
        const renderer = app.getAppMetrics().find(metric => metric.pid === contents.getOSProcessId())
        assert.equal(renderer.sandboxed, true)
    }

    async function mounted(name, previous) {
        const child = await waitFor(async () => {
            const candidate = frame(name)
            if (!candidate || candidate === previous) return false
            const selector = name === 'editor' ? '#view textarea' : '#view > div'
            return await candidate.executeJavaScript('!!document.querySelector(' + JSON.stringify(selector) + ')') && candidate
        }, name + ' mounted')
        assert(await execute(`Array.from(document.querySelectorAll('iframe[data-plugin-view]')).some(element =>
            element.name === '${name}' && element.sandbox.value === 'allow-scripts' && element.contentDocument === null)`))
        assert(await child.executeJavaScript(`globalThis.origin === 'null' && window.frameElement === null &&
            !('electron' in window || 'require' in window || 'integration' in window) &&
            ['h', 'ref', 'computed'].every(key => typeof window.__CONSTELLA_PLUGIN_API__.vue[key] === 'function')`))
        return child
    }

    async function rendered(expected, previous) {
        const view = await mounted('renderer', previous)
        const values = [expected.metadata.title, expected.metadata.tone, expected.data]
        await waitFor(() => view.executeJavaScript(JSON.stringify(values) + '.every(value => document.body.textContent.includes(value))'), 'saved renderer content')
        return view
    }

    async function edit(source, action, suffix = '') {
        const before = await snapshot()
        const initial = card(before)
        await host('canvas.open("card")')
        const editor = await mounted('editor')
        const fields = await editor.executeJavaScript("Array.from(document.querySelectorAll('input,select,textarea'), field => field.value)")
        assert.deepEqual(fields, [initial.metadata.title, initial.metadata.tone, initial.data])
        const title = source + ' ' + action + suffix
        const tone = action === 'Save' ? 'success' : 'warning'
        const data = '通知 ' + title
        const changes = JSON.stringify([title, tone, data])
        await editor.executeJavaScript(`Array.from(document.querySelectorAll('input,select,textarea'), (field, index) => {
            field.value = ${changes}[index]
            field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'))
        })`)
        if (action === 'readOnly') {
            await host('canvas.canEdit(false)')
            await waitFor(() => editor.executeJavaScript("document.querySelector('#view').inert"), 'live read-only')
            await execute("document.querySelector('.external-plugin-editor button').click()")
        } else {
            await editor.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(button => button.textContent === '${action}').click()`)
        }
        await waitFor(() => !frame('editor'), 'editor closed')
        if (action === 'readOnly') await host('canvas.canEdit(true)')
        const after = await snapshot()
        const writes = after.cardWrites - before.cardWrites
        assert.equal(writes, action === 'Save' ? 1 : 0, action + ' transactions')
        const expected = action === 'Save' ? { ...initial, data, metadata: { ...initial.metadata, title, tone } } : initial
        assert.deepEqual(card(after), expected)
        await rendered(expected)
        return writes
    }

    const directory = path.join(scratch, 'development')
    const signal = () => fs.utimesSync(path.join(directory, 'manifest.json'), new Date(), new Date())

    async function checkSource(source, location) {
        console.log('Checking notice card:', source)
        const record = await host('load(' + JSON.stringify(source) + ',' + JSON.stringify(location) + ')')
        assert.equal(record.id, 'dev.constella.notice-card')
        assert.deepEqual(await host('errors()'), [])
        const initial = card(await snapshot())
        assert.equal(initial.metadata.hostOnly, true)
        await rendered(initial)
        assert.equal(await host('canvas.label("zh-CN")'), '通知卡片')
        assert.equal(await host('canvas.label("en-US")'), 'Notice Card')
        for (const [mode, padding] of [['card', '10px'], ['full', '18px']]) {
            await host('canvas.mode(' + JSON.stringify(mode) + ')')
            const renderer = await mounted('renderer')
            await waitFor(async () => await renderer.executeJavaScript("getComputedStyle(document.querySelector('#view > div')).paddingTop") === padding, mode)
        }
        report[source] = { reload: source === 'development' ? 'watch' : 'manual' }
        for (const action of ['Save', 'Cancel', 'readOnly', '×']) report[source][action] = await edit(source, action)
        report[source].tasks = await observeTasks({
            source, host, frame, waitForRenderer: rendered,
            reload: source === 'development' ? signal : undefined,
            async save(entry) {
                await edit(source, 'Save', ' ' + entry)
                return card(await snapshot())
            },
            cancel: () => edit(source, 'Cancel')
        })
        assert.deepEqual(await host('errors()'), [])
        return record
    }

    const installed = await checkSource('installed', path.join(scratch, 'notice-card-plugin.constella-plugin'))
    assert.equal(installed.source, 'archive')
    assert(installed.installDir.startsWith(profile + path.sep))
    await host('enable("installed", false)')
    await waitFor(() => !frame('renderer'), 'installed disabled')
    fs.mkdirSync(directory)
    for (const entry of ['dist', 'i18n', 'manifest.json']) {
        fs.cpSync(path.join(installed.installDir, entry), path.join(directory, entry), { recursive: true })
    }
    await checkSource('development', directory)
    const saved = await snapshot()
    await host('canvas.open("card")')
    const editor = await mounted('editor')
    await editor.executeJavaScript(`{
        const field = document.querySelector('textarea')
        field.value = '未提交的输入'
        field.dispatchEvent(new Event('input'))
    }`)
    const previous = frame('renderer')
    const entry = path.join(directory, 'dist/renderer.js')
    const original = path.join(directory, 'dist/original.js')
    fs.copyFileSync(entry, original)
    fs.writeFileSync(entry, `import original from './original.js'
        const { h } = window.__CONSTELLA_PLUGIN_API__.vue
        export default {
            inheritAttrs: false,
            setup(_props, { attrs }) {
                return () => {
                    window.sampleFields = {
                        props: Object.keys(attrs).sort(),
                        content: Object.keys(attrs.content).sort(),
                        metadata: Object.keys(attrs.content.metadata).sort(),
                        scale: attrs.scale
                    }
                    return h(original, attrs)
                }
            }
        }`)
    signal()
    const refreshed = await rendered(card(saved), previous)
    await waitFor(() => !frame('editor'), 'unsaved editor closed on reload')
    assert.deepEqual(await snapshot(), saved)
    report.development.unsavedReloadWrites = 0
    const fields = await refreshed.executeJavaScript('window.sampleFields')
    assert.deepEqual(fields.props, ['content', 'displayMode', 'height', 'scale', 'width'])
    assert.deepEqual(fields.content, ['data', 'displayMode', 'kind', 'metadata'])
    assert.deepEqual(fields.metadata, ['title', 'tone'])
    await host('canvas.zoom(1.25)')
    await waitFor(() => refreshed.executeJavaScript('Math.abs(window.sampleFields.scale - 1.25) < 0.01'), 'zoom')
    await host('canvas.zoom(1)')
    report.development.fields = fields
    report.development.relativeImportOnReload = true
    fs.writeFileSync(entry, 'export const version = 1')
    signal()
    await waitFor(() => execute("!!document.querySelector('.plugin-renderer-error')"), 'failed view placeholder')
    assert.deepEqual(await host('errors()'), ['module-load'])
    assert.deepEqual(await snapshot(), saved)
    fs.copyFileSync(original, entry)
    signal()
    await rendered(card(saved))
    assert.deepEqual(await host('errors()'), [])
    report.development.recoveredAfterMissingComponent = true
    await host('enable("development", false)')
    await waitFor(() => !frame('renderer'), 'development disabled')
    await host('enable("installed", true)')
    await rendered(card(saved))
    assert.deepEqual(await snapshot(), saved)
    assert.deepEqual(await host('errors()'), [])
    assert.equal(report.confirmations, 2)
    assert.equal(report.requests, 0)
    assert.equal(report.errors, 0)
    fs.writeFileSync(path.join(scratch, 'result.json'), JSON.stringify(report))
}

function fail(error) {
    console.error(error)
    app.exit(1)
}

app.once('browser-window-created', (_event, window) => {
    const contents = window.webContents
    window.setContentSize(1440, 960)
    contents.setBackgroundThrottling(false)
    contents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, respond) => {
        if (details.url === localEndpoint) return respond({})
        report.requests++
        respond({ cancel: true })
    })
    contents.on('console-message', details => {
        if (details.level === 'error') {
            report.errors++
            console.error(details.message.slice(0, 300))
        }
    })
    contents.once('preload-error', (_event, _path, error) => fail(error))
    contents.once('render-process-gone', (_event, details) => fail(details.reason))
    contents.once('did-finish-load', () => observe(contents).then(() => app.quit()).catch(fail))
})

await import('./dist-electron/main.js')
