// Persistent regression for hyperlink validation/save and independent Yjs convergence.
const assert = require('node:assert/strict'), path = require('node:path')
const { regressionContext } = require('./test-support/run-context.cjs')
const { createHarness } = require('./test-support/app-harness.cjs')
const { ensureBuild } = require('./test-support/runtime-build.cjs')
const context = regressionContext('hyperlink-save')
const { launch, seedNodes, until, sleep, write } = createHarness(context)
async function main() {
    await ensureBuild(context)
    let app, seed
    const started = Date.now(), updates = []
    try {
        app = await launch('hyperlink-save')
        await app.account()
        await app.createRoom('Synthetic hyperlink save regression')
        seed = await seedNodes(app, [{ id: 'save-link', x: 200, y: 180,
            content: { kind: 'hyperlink', data: 'https://example.com', metadata: { title: 'Original synthetic title' } } }])
        const row = () => seed.doc.getMap('nodes').get('save-link')
        const observed = () => ({ url: row().get('contentText').toString(), title: row().get('content').get('metadata')?.title })
        const observer = () => updates.push({ elapsedMs: Date.now() - started, ...observed() })
        seed.doc.on('update', observer)
        await app.login()
        await app.enterRoom()
        const c = app.c
        const open = async () => {
            const selector = '.node-content-overlay[data-node-id="save-link"]'
            await until(() => c.exists(selector), 'hyperlink node')
            const p = await c.rect(selector)
            await c.mouse(p.x, p.y, 'left', 1)
            await sleep(70)
            await c.mouse(p.x, p.y, 'left', 2)
            await until(() => c.exists('.hyperlink-dialog'), 'hyperlink editor')
        }
        await open()
        await c.fill('.hyperlink-dialog input[type="url"]', '')
        assert(await c.eval('document.querySelector(".hyperlink-dialog .btn-save").disabled'), 'empty URL disables save')
        await c.fill('.hyperlink-dialog input[type="url"]', '://bad')
        await c.click('.hyperlink-dialog .btn-save')
        await until(() => c.exists('.hyperlink-dialog .field-error'), 'invalid URL feedback')
        assert.equal(observed().url, 'https://example.com', 'invalid draft does not alter shared data')
        await c.fill('.hyperlink-dialog input[type="url"]', 'example.com/review')
        await c.fill('.hyperlink-dialog input[type="text"]', 'Synthetic review title')
        const beforeSave = await c.eval('({url:document.querySelector(".hyperlink-dialog input[type=url]").value,title:document.querySelector(".hyperlink-dialog input[type=text]").value})')
        assert.equal(beforeSave.url, 'example.com/review', 'actual URL input matches intended draft')
        assert.equal(beforeSave.title, 'Synthetic review title')
        const saveAt = Date.now()
        await c.click('.hyperlink-dialog .btn-save')
        await until(async () => !await c.exists('.hyperlink-dialog'), 'save closes editor')
        const immediatelyAfterClose = { elapsedMs: Date.now() - saveAt, ...observed() }
        await until(() => observed().url === 'https://example.com/review' && observed().title === 'Synthetic review title',
            'independent Yjs observer receives normalized URL and title', 8000)
        const converged = { elapsedMs: Date.now() - saveAt, ...observed() }
        await open()
        const reopened = await c.eval('({url:document.querySelector(".hyperlink-dialog input[type=url]").value,title:document.querySelector(".hyperlink-dialog input[type=text]").value})')
        assert.equal(reopened.url, 'https://example.com/review', 'reopened real editor reflects saved URL')
        assert.equal(reopened.title, 'Synthetic review title', 'reopened real editor reflects saved title')
        await c.shot(path.join(app.sceneDir, 'saved-hyperlink.png'))
        await c.click('.hyperlink-dialog .close-btn')
        const guard = app.sourceGuard()
        assert.deepEqual(guard.changed, [], 'source remains stable during regression')
        const result = { passed: true, beforeSave, immediatelyAfterClose, converged, reopened,
            observerUpdates: updates, sourceGuard: guard,
            coverage: 'Real Electron/CDP UI; isolated real backend and independent Yjs observer. Native input not covered.' }
        write(path.join(app.sceneDir, 'result.json'), result)
        console.log(JSON.stringify({ passed: true, result: path.join(app.sceneDir, 'result.json'), converged }))
        seed.doc.off('update', observer)
    } catch (error) {
        if (app) {
            write(path.join(app.sceneDir, 'failure.json'), { message: error.message, observerUpdates: updates })
            await app.c.shot(path.join(app.sceneDir, 'failure.png')).catch(() => {})
        }
        throw error
    } finally { seed?.close(); await app?.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
