const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const workspace = path.resolve(__dirname, '..')
const sourcePath = path.join(workspace, 'src/utils/pdfOutputLifecycle.ts')
const source = fs.readFileSync(sourcePath, 'utf8')
const executedSourceSha256 = crypto.createHash('sha256').update(source).digest('hex')
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, strict: true }
})
const outFlag = process.argv.indexOf('--out')
if (outFlag >= 0 && !process.argv[outFlag + 1]) throw Error('--out requires an evidence directory')
const outputDirectory = outFlag < 0
    ? path.join(workspace, '.cache/pdf-output-lifecycle', `contract-${Date.now()}`)
    : path.resolve(process.argv[outFlag + 1])
const guardedPaths = [sourcePath, path.join(workspace, 'src/types/pdfOutput.ts'), __filename]
const sourceBefore = guardedPaths.map(hashFile)
const startedAt = new Date().toISOString()
const cases = []

async function main() {
    await runCase('browser reserves exactly one window before asynchronous HTML preparation', async () => {
        const environment = createEnvironment()
        const resources = createResources()
        const events = []
        const popup = createPopup(resources.document, events)
        const html = deferred()
        environment.windowState.popupFactory = (...args) => {
            events.push('reserve-window')
            popup.options = args
            return popup
        }
        const output = observe(environment.exportPdfOutput({
            fileName: 'browser.pdf', orientation: 'portrait',
            buildHtml: () => { events.push('prepare-html'); return html.promise }
        }))
        assert.deepEqual(events, ['reserve-window', 'prepare-html'])
        assert.equal(popup.writtenHtml, '')
        assert.equal(popup.printCount, 0)
        html.resolve('<html>snapshot-a</html>')
        await flushMicrotasks()
        assert.deepEqual(events, ['reserve-window', 'prepare-html', 'open-document', 'write', 'close-document'])
        assert.deepEqual(popup.options, ['', '_blank', 'width=1100,height=900'])
        assert.equal(resources.images[0].loading, 'eager')
        resources.resolveFonts()
        await flushMicrotasks()
        assert.equal(popup.printCount, 0, 'Image readiness is required even after fonts become ready')
        resources.images[0].finish('load', 23)
        equalResult(await output.promise, { status: 'print-requested', fileName: 'browser.pdf', missingImages: false })
        assert.equal(popup.focusCount, 1)
        assert.equal(popup.printCount, 1)
        assert.equal(popup.closeCount, 0, 'The user retains their printed browser document')
        assertClean(environment, resources)
    })

    await runCase('browser also waits for fonts when images complete first', async () => {
        const { environment, resources, popup } = browserFixture()
        const output = observe(environment.exportPdfOutput(request('font-last.pdf')))
        await flushMicrotasks()
        resources.images[0].finish('load', 40)
        await flushMicrotasks()
        assert.equal(popup.printCount, 0)
        resources.resolveFonts()
        equalResult(await output.promise, { status: 'print-requested', fileName: 'font-last.pdf', missingImages: false })
        assertClean(environment, resources)
    })

    await runCase('no-image document without a font API can print', async () => {
        const resources = createResources({ images: [], fonts: false })
        const { environment, popup } = browserFixture(resources)
        equalResult(await environment.exportPdfOutput(request('plain.pdf')), {
            status: 'print-requested', fileName: 'plain.pdf', missingImages: false
        })
        assert.equal(popup.printCount, 1)
        assertClean(environment, resources)
    })

    await runCase('loaded images and source-less placeholders do not produce a missing-image warning', async () => {
        const resources = createResources({ images: [
            createImage({ complete: true, naturalWidth: 20 }),
            createImage({ complete: true, naturalWidth: 0, src: '' })
        ] })
        const { environment } = browserFixture(resources)
        resources.resolveFonts()
        equalResult(await environment.exportPdfOutput(request('complete.pdf')), {
            status: 'print-requested', fileName: 'complete.pdf', missingImages: false
        })
        assertClean(environment, resources)
    })

    await runCase('already broken images produce one per-output warning and still print', async () => {
        const resources = createResources({ images: [
            createImage({ complete: true, naturalWidth: 0 }),
            createImage({ complete: true, naturalWidth: 0, src: 'second.png' })
        ] })
        const { environment, popup } = browserFixture(resources)
        resources.resolveFonts()
        equalResult(await environment.exportPdfOutput(request('broken-complete.pdf')), {
            status: 'print-requested', fileName: 'broken-complete.pdf', missingImages: true
        })
        assert.equal(popup.printCount, 1)
        assertClean(environment, resources)
    })

    await runCase('image errors permit best-effort output after every resource settles', async () => {
        const resources = createResources({ images: [createImage(), createImage({ src: 'second.png' })] })
        const { environment, popup } = browserFixture(resources)
        const output = observe(environment.exportPdfOutput(request('broken-event.pdf')))
        await flushMicrotasks()
        resources.resolveFonts()
        resources.images[0].finish('error', 0)
        await flushMicrotasks()
        assert.equal(popup.printCount, 0, 'One failed image does not bypass another pending image')
        resources.images[1].finish('load', 50)
        equalResult(await output.promise, { status: 'print-requested', fileName: 'broken-event.pdf', missingImages: true })
        assert.equal(popup.printCount, 1)
        assertClean(environment, resources)
    })

    await runCase('closing during resource wait cancels promptly and cleans up', async () => {
        const { environment, resources, popup } = browserFixture()
        const output = observe(environment.exportPdfOutput(request('closed.pdf')))
        await flushMicrotasks()
        popup.closed = true
        environment.clock.advanceBy(50)
        await flushMicrotasks()
        assert.equal(output.settled, true, 'Cancellation must settle without waiting for fonts or images')
        equalResult(await output.promise, { status: 'canceled' })
        assert.equal(popup.printCount, 0)
        assertClean(environment, resources)
    })

    await runCase('closing during asynchronous HTML preparation cancels before preparation settles', async () => {
        const { environment, resources, popup } = browserFixture()
        const html = deferred()
        const output = observe(environment.exportPdfOutput({ fileName: 'closed-early.pdf', buildHtml: () => html.promise }))
        popup.closed = true
        environment.clock.advanceBy(50)
        await flushMicrotasks()
        assert.equal(output.settled, true, 'A closed reserved window must not hang behind lazy rendering')
        equalResult(await output.promise, { status: 'canceled' })
        html.resolve('<html>late preparation</html>')
        await flushMicrotasks()
        assert.equal(popup.writtenHtml, '')
        assert.equal(popup.printCount, 0)
        assertClean(environment, resources)
    })

    await runCase('late HTML rejection after cancellation is consumed and keeps the canceled result', async () => {
        const { environment, resources, popup } = browserFixture()
        const html = deferred()
        const output = observe(environment.exportPdfOutput({ fileName: 'late-error.pdf', buildHtml: () => html.promise }))
        popup.closed = true
        environment.clock.advanceBy(50)
        await flushMicrotasks()
        assert.equal(output.settled, true)
        equalResult(await output.promise, { status: 'canceled' })
        html.reject(new Error('Late HTML failure'))
        await flushMicrotasks()
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(popup.printCount, 0)
        assertClean(environment, resources)
    })

    await runCase('pending fonts fail at 15 seconds and release the unused window', async () => {
        await assertResourceDeadline(createResources({ images: [createImage({ complete: true, naturalWidth: 10 })] }), 'fonts-timeout.pdf')
    })

    await runCase('pending images fail at 15 seconds and detach their listeners', async () => {
        const resources = createResources()
        resources.resolveFonts()
        await assertResourceDeadline(resources, 'images-timeout.pdf')
    })

    await runCase('font readiness rejection fails the output and cleans image listeners', async () => {
        const { environment, resources, popup } = browserFixture()
        const output = observe(environment.exportPdfOutput(request('fonts-error.pdf')))
        await flushMicrotasks()
        resources.rejectFonts(new Error('Font readiness rejected'))
        await assert.rejects(output.promise, /Font readiness rejected/)
        assert.equal(popup.closeCount, 1)
        assert.equal(popup.printCount, 0)
        assertClean(environment, resources)
    })

    await runCase('a throwing font API fails without leaving image listeners behind', async () => {
        const resources = createResources()
        Object.defineProperty(resources.document, 'fonts', { get() { throw Error('Font API unavailable') } })
        const { environment, popup } = browserFixture(resources)
        await assert.rejects(environment.exportPdfOutput(request('fonts-getter-error.pdf')), /Font API unavailable/)
        assert.equal(popup.closeCount, 1)
        assertClean(environment, resources)
    })

    await runCase('blocked browser popup fails before preparing HTML', async () => {
        const environment = createEnvironment()
        let preparations = 0
        environment.windowState.popupFactory = () => null
        await assert.rejects(environment.exportPdfOutput({
            fileName: 'blocked.pdf', buildHtml: () => { preparations++; return '<html>blocked</html>' }
        }), /Unable to open print window/)
        assert.equal(preparations, 0)
        assert.equal(environment.clock.pendingCount(), 0)
    })

    await runCase('HTML preparation failure closes the reserved window', async () => {
        const { environment, resources, popup } = browserFixture()
        await assert.rejects(environment.exportPdfOutput({
            fileName: 'html-error.pdf', buildHtml: () => { throw Error('Unable to render HTML') }
        }), /Unable to render HTML/)
        assert.equal(popup.closeCount, 1)
        assert.equal(popup.printCount, 0)
        assertClean(environment, resources)
    })

    await runCase('browser print failure closes the unused output and releases resources', async () => {
        const resources = createResources({ images: [], fonts: false })
        const { environment, popup } = browserFixture(resources)
        popup.print = () => { throw Error('Print request failed') }
        await assert.rejects(environment.exportPdfOutput(request('print-error.pdf')), /Print request failed/)
        assert.equal(popup.closeCount, 1)
        assertClean(environment, resources)
    })

    await runCase('Electron prepares HTML before dispatch and captures file name and orientation', async () => {
        const environment = createEnvironment()
        const html = deferred()
        const events = []
        const exportRequest = {
            fileName: 'diagram.pdf', orientation: 'landscape',
            buildHtml: () => { events.push('prepare-html'); return html.promise }
        }
        environment.windowState.popupFactory = () => { throw Error('Electron must not open a browser popup') }
        environment.windowState.electron = {
            exportDocumentPdf: async payload => {
                events.push('electron-adapter')
                equalResult(payload, { html: '<html>electron snapshot</html>', fileName: 'diagram.pdf', orientation: 'landscape' })
                return { status: 'saved', filePath: 'C:/exports/diagram.pdf', missingImages: true }
            }
        }
        const output = observe(environment.exportPdfOutput(exportRequest))
        assert.deepEqual(events, ['prepare-html'])
        exportRequest.fileName = 'mutated.pdf'
        exportRequest.orientation = 'portrait'
        html.resolve('<html>electron snapshot</html>')
        equalResult(await output.promise, { status: 'saved', filePath: 'C:/exports/diagram.pdf', missingImages: true })
        assert.deepEqual(events, ['prepare-html', 'electron-adapter'])
        assert.equal(environment.clock.pendingCount(), 0)
    })

    await runCase('Electron save-dialog cancellation stays distinct from a browser print request', async () => {
        const environment = createEnvironment()
        environment.windowState.popupFactory = () => { throw Error('Unexpected popup') }
        environment.windowState.electron = { exportDocumentPdf: async () => ({ status: 'canceled' }) }
        equalResult(await environment.exportPdfOutput(request('electron-canceled.pdf')), { status: 'canceled' })
        assert.equal(environment.clock.pendingCount(), 0)
    })

    await runCase('Electron adapter write failures reject their own output', async () => {
        const environment = createEnvironment()
        environment.windowState.electron = { exportDocumentPdf: async () => { throw Error('PDF write failed') } }
        await assert.rejects(environment.exportPdfOutput(request('write-failed.pdf')), /PDF write failed/)
        assert.equal(environment.clock.pendingCount(), 0)
    })

    await runCase('parallel browser outputs retain independent names, HTML, readiness and warnings', async () => {
        const environment = createEnvironment()
        const firstResources = createResources(), secondResources = createResources()
        const firstPopup = createPopup(firstResources.document), secondPopup = createPopup(secondResources.document)
        const firstHtml = deferred(), secondHtml = deferred()
        const popups = [firstPopup, secondPopup]
        environment.windowState.popupFactory = () => popups.shift()
        const firstRequest = { fileName: 'first.pdf', buildHtml: () => firstHtml.promise }
        const secondRequest = { fileName: 'second.pdf', buildHtml: () => secondHtml.promise }
        const first = observe(environment.exportPdfOutput(firstRequest))
        const second = observe(environment.exportPdfOutput(secondRequest))
        firstRequest.fileName = 'first-mutated.pdf'
        secondRequest.fileName = 'second-mutated.pdf'
        secondHtml.resolve('<html>second snapshot</html>')
        firstHtml.resolve('<html>first snapshot</html>')
        await flushMicrotasks()
        assert.equal(firstPopup.writtenHtml, '<html>first snapshot</html>')
        assert.equal(secondPopup.writtenHtml, '<html>second snapshot</html>')
        firstResources.resolveFonts()
        firstResources.images[0].finish('load', 10)
        equalResult(await first.promise, { status: 'print-requested', fileName: 'first.pdf', missingImages: false })
        assert.equal(second.settled, false, 'Finishing one output must not settle another')
        assert.equal(secondPopup.printCount, 0)
        secondResources.resolveFonts()
        secondResources.images[0].finish('error', 0)
        equalResult(await second.promise, { status: 'print-requested', fileName: 'second.pdf', missingImages: true })
        assert.equal(firstPopup.printCount, 1)
        assert.equal(secondPopup.printCount, 1)
        assertClean(environment, firstResources, secondResources)
    })

    await runCase('Electron resource script executes without module scope on a ready document', async () => {
        const environment = createEnvironment()
        const resources = createResources({ images: [], fonts: false })
        equalResult(await runElectronWaitScript(environment, resources), { canceled: false, missingImages: false })
        assertClean(environment, resources)
    })

    await runCase('Electron resource script waits for fonts and returns incomplete-image status', async () => {
        const environment = createEnvironment()
        const resources = createResources()
        const output = observe(runElectronWaitScript(environment, resources))
        resources.images[0].finish('error', 0)
        await flushMicrotasks()
        assert.equal(output.settled, false)
        resources.resolveFonts()
        equalResult(await output.promise, { canceled: false, missingImages: true })
        assertClean(environment, resources)
    })

    await runCase('Electron resource script shares the 15-second readiness deadline', async () => {
        const environment = createEnvironment()
        const resources = createResources()
        const output = observe(runElectronWaitScript(environment, resources))
        environment.clock.advanceBy(environment.PDF_RESOURCE_TIMEOUT_MS - 1)
        await flushMicrotasks()
        assert.equal(output.settled, false)
        environment.clock.advanceBy(1)
        await assert.rejects(output.promise, /Timed out loading PDF resources/)
        assertClean(environment, resources)
    })

    const sourceAfter = guardedPaths.map(hashFile)
    const sourceStable = executedSourceSha256 === sourceBefore[0].sha256
        && JSON.stringify(sourceBefore) === JSON.stringify(sourceAfter)
    const result = {
        passed: sourceStable && cases.every(entry => entry.passed), startedAt, endedAt: new Date().toISOString(),
        scope: 'Public lifecycle operation and executable Electron resource script; VM windows, controlled font/image events and virtual time. Native dialogs and PDF bytes are verified separately.',
        timeoutMs: 15000, cases,
        sourceGuard: { executedSourceSha256, sourceBefore, sourceAfter, passed: sourceStable }
    }
    fs.mkdirSync(outputDirectory, { recursive: true })
    fs.writeFileSync(path.join(outputDirectory, 'result.json'), JSON.stringify(result, null, 2) + '\n')
    console.log(JSON.stringify({ ...result, evidence: outputDirectory }, null, 2))
    if (!result.passed) process.exitCode = 1
}

async function runCase(name, callback) {
    const started = performance.now()
    let watchdog
    try {
        await Promise.race([
            callback(),
            new Promise((resolve, reject) => { watchdog = setTimeout(() => reject(Error('Contract case did not settle')), 2000) })
        ])
        cases.push({ name, passed: true, milliseconds: Number((performance.now() - started).toFixed(2)) })
    } catch (error) {
        cases.push({ name, passed: false, milliseconds: Number((performance.now() - started).toFixed(2)), error: error.stack || String(error) })
    } finally {
        clearTimeout(watchdog)
    }
}

function createEnvironment() {
    const clock = createClock()
    const windowState = { electron: undefined, popupFactory: () => null }
    const moduleState = { exports: {} }
    const runtime = {
        module: moduleState, exports: moduleState.exports,
        window: { get electron() { return windowState.electron }, open: (...args) => windowState.popupFactory(...args) },
        setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
        setInterval: clock.setInterval, clearInterval: clock.clearInterval
    }
    vm.runInNewContext(compiled.outputText, runtime, { filename: sourcePath })
    assert.equal(typeof moduleState.exports.exportPdfOutput, 'function')
    assert.equal(moduleState.exports.PDF_RESOURCE_TIMEOUT_MS, 15000)
    return { clock, windowState, ...moduleState.exports }
}

function browserFixture(resources = createResources()) {
    const environment = createEnvironment()
    const popup = createPopup(resources.document)
    environment.windowState.popupFactory = () => popup
    return { environment, resources, popup }
}

function request(fileName) { return { fileName, buildHtml: () => `<html>${fileName}</html>` } }

function observe(promise) {
    const observation = { settled: false, promise }
    // Attach rejection observation immediately; cases still assert the original outcome.
    promise.then(() => { observation.settled = true }, () => { observation.settled = true })
    return observation
}

function equalResult(actual, expected) {
    // Values cross a VM realm, so compare their serializable public contract.
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected)
}

function assertClean(environment, ...resources) {
    for (const entry of resources) {
        for (const image of entry.images) assert.equal(image.listenerCount(), 0, 'Image event listeners must be detached')
    }
    assert.equal(environment.clock.pendingCount(), 0, 'Output timers must be released')
}

async function assertResourceDeadline(resources, fileName) {
    const { environment, popup } = browserFixture(resources)
    const output = observe(environment.exportPdfOutput(request(fileName)))
    await flushMicrotasks()
    environment.clock.advanceBy(environment.PDF_RESOURCE_TIMEOUT_MS - 1)
    await flushMicrotasks()
    assert.equal(output.settled, false, 'A still-loading resource is not an early failure')
    environment.clock.advanceBy(1)
    await assert.rejects(output.promise, /Timed out loading PDF resources/)
    assert.equal(popup.closeCount, 1)
    assert.equal(popup.printCount, 0)
    assertClean(environment, resources)
}

function runElectronWaitScript(environment, resources) {
    return vm.runInNewContext(environment.createPdfResourceWaitScript(), {
        document: resources.document,
        setTimeout: environment.clock.setTimeout, clearTimeout: environment.clock.clearTimeout,
        setInterval: environment.clock.setInterval, clearInterval: environment.clock.clearInterval
    })
}

function deferred() {
    let resolve, reject
    const promise = new Promise((onResolve, onReject) => { resolve = onResolve; reject = onReject })
    return { promise, resolve, reject }
}

function createResources({ images = [createImage()], fonts = true } = {}) {
    const readiness = deferred()
    return {
        images, document: { images, ...(fonts ? { fonts: { ready: readiness.promise } } : {}) },
        resolveFonts: () => readiness.resolve(), rejectFonts: error => readiness.reject(error)
    }
}

function createImage({ complete = false, naturalWidth = 0, src = 'fixture.png' } = {}) {
    const listeners = new Map([['load', new Set()], ['error', new Set()]])
    const image = {
        complete, naturalWidth, loading: 'lazy', getAttribute(name) { return name === 'src' ? src : null },
        addEventListener(type, listener) { listeners.get(type)?.add(listener) },
        removeEventListener(type, listener) { listeners.get(type)?.delete(listener) },
        finish(type, width) {
            image.complete = true
            image.naturalWidth = width
            for (const listener of [...listeners.get(type) || []]) listener.call(image, { type })
        },
        listenerCount() { return [...listeners.values()].reduce((count, entries) => count + entries.size, 0) }
    }
    return image
}

function createPopup(document, events = []) {
    const popup = {
        document, closed: false, closeCount: 0, focusCount: 0, printCount: 0, writtenHtml: '', options: [],
        focus() { popup.focusCount++ }, print() { popup.printCount++ }, close() { popup.closed = true; popup.closeCount++ }
    }
    document.open = () => events.push('open-document')
    document.write = html => { popup.writtenHtml = html; events.push('write') }
    document.close = () => events.push('close-document')
    return popup
}

function createClock() {
    let now = 0, nextId = 1
    const scheduled = new Map()
    function schedule(callback, delay, interval) {
        const id = nextId++
        scheduled.set(id, { id, callback, due: now + Math.max(0, Number(delay) || 0), interval })
        return id
    }
    function advanceBy(milliseconds) {
        const target = now + milliseconds
        let executions = 0
        while (true) {
            const task = [...scheduled.values()].filter(item => item.due <= target).sort((a, b) => a.due - b.due || a.id - b.id)[0]
            if (!task) break
            if (++executions > 10000) throw Error('Test clock exceeded its execution limit')
            now = task.due
            if (task.interval === null) scheduled.delete(task.id)
            else task.due += Math.max(1, task.interval)
            task.callback()
        }
        now = target
    }
    return {
        setTimeout: (callback, delay) => schedule(callback, delay, null), clearTimeout: id => scheduled.delete(id),
        setInterval: (callback, delay) => schedule(callback, delay, delay), clearInterval: id => scheduled.delete(id),
        advanceBy, pendingCount: () => scheduled.size
    }
}

async function flushMicrotasks() { for (let count = 0; count < 30; count++) await Promise.resolve() }

function hashFile(file) {
    return { path: path.relative(workspace, file).replaceAll('\\', '/'), sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
