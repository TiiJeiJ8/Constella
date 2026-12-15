// Full Electron regression for the user-visible Markdown replace-all failure.
const assert = require('node:assert/strict')
const path = require('node:path')
const { launch, seedNodes, until, sleep, write, context } = require('./test-support/app-harness.cjs').createHarness(require('./test-support/run-context.cjs').regressionContext('editor-replace-all'))

const initial = '# Synthetic title\n\napple Apple apple paragraph.\n\n## Other section\n\nEnd of synthetic document.'

async function main() {
    await require('./test-support/runtime-build.cjs').ensureBuild(context)
    let app, seed
    try {
        app = await launch('fix-editor-015')
        await app.account()
        await app.createRoom('Markdown replace-all regression')
        seed = await seedNodes(app, [{
            id: 'replace-all-markdown',
            content: { kind: 'markdown', data: initial }
        }])
        await app.login()
        await app.enterRoom()

        const errors = []
        app.c.on('Runtime.consoleAPICalled', event => {
            if (event.type === 'error') {
                errors.push((event.args || []).map(arg => arg.value || arg.description || '').join(' ').slice(0, 2000))
            }
        })

        const c = app.c
        const text = () => seed.doc.getMap('nodes').get('replace-all-markdown').get('contentText').toString()
        const nodeSelector = '.node-content-overlay[data-node-id="replace-all-markdown"]'
        await until(() => c.exists(nodeSelector), 'Markdown node overlay is visible')
        const point = await c.rect(nodeSelector)
        await c.call('Page.bringToFront')
        await c.mouse(point.x, point.y, 'left', 1)
        await sleep(70)
        await c.mouse(point.x, point.y, 'left', 2)
        try {
            await until(() => c.exists('.md-next-editor [contenteditable="true"]'), 'Markdown editor opens')
        } catch (error) {
            write(path.join(app.sceneDir, 'open-editor-failure.json'), {
                error: error.message,
                body: await c.text(),
                node: await c.eval(`(()=>{const e=document.querySelector(${JSON.stringify(nodeSelector)});return e?{rect:e.getBoundingClientRect().toJSON(),hit:document.elementFromPoint(e.getBoundingClientRect().x,e.getBoundingClientRect().y)?.outerHTML?.slice(0,500)}:null})()`)
            })
            await c.shot(path.join(app.sceneDir, 'open-editor-failure.png'))
            throw error
        }

        await c.click('.md-next-actions button[title="查找"]')
        await c.fill('.md-next-search-field input', 'apple')
        await until(() => c.eval('document.querySelector(".md-next-search-count")?.textContent.includes("3")'), 'three initial case-insensitive matches')
        await c.click('.md-next-inline-options button:first-of-type')
        await c.click('.md-next-inline-options button:nth-of-type(2)')
        await c.click('.md-next-inline-options button:nth-of-type(3)')
        await c.fill('.md-next-search-field input', '[')
        await until(() => c.eval('document.querySelector(".md-next-search-count")?.textContent.includes("正则")'), 'invalid regex feedback')
        await c.fill('.md-next-search-field input', 'apple')
        await sleep(350)
        await c.press('Enter')
        await c.press('Enter', 8)
        await c.click('.md-next-search-disclosure')
        await c.fill('.md-next-replace-row input', 'orange')
        await c.click('.md-next-replace-action:first-of-type')
        await until(() => text().includes('orange'), 'single replacement commits to the shared document')
        await c.click('.md-next-replace-action:last-of-type')
        await until(() => !text().includes('apple') && text().includes('Apple'), 'replace-all completes and preserves uppercase match')
        await sleep(300)

        const outcome = {
            passed: true,
            sourceGuard: app.sourceGuard(),
            finalText: text(),
            visibleText: await c.eval('document.querySelector(".md-next-editor")?.innerText || ""'),
            startupFailure: await c.eval('!document.getElementById("startup-actions").hidden'),
            productErrors: errors.filter(message => !message.includes('Electron Security Warning'))
        }
        assert.deepEqual(outcome.sourceGuard.changed, [], 'source remains unchanged during the regression')
        assert.equal(outcome.startupFailure, false, 'replace-all must not raise the global startup error layer')
        assert.deepEqual(outcome.productErrors, [], 'replace-all must not emit renderer errors')
        const resultPath = path.join(app.sceneDir, 'result.json')
        write(resultPath, outcome)
        console.log(JSON.stringify({ passed: true, finalText: outcome.finalText, resultPath }))
    } catch (error) {
        if (app) {
            write(path.join(app.sceneDir, 'failure.json'), {
                error: error.message,
                body: await app.c.text().catch(() => ''),
                nodePresent: await app.c.exists('.node-content-overlay[data-node-id="replace-all-markdown"]').catch(() => null),
                collaborationStatus: await app.c.eval('document.querySelector(".status-bar")?.innerText || ""').catch(() => ''),
                observerText: seed?.doc.getMap('nodes').get('replace-all-markdown')?.get('contentText')?.toString()
            })
            await app.c.shot(path.join(app.sceneDir, 'failure.png')).catch(() => {})
        }
        throw error
    } finally {
        seed?.close()
        await app?.close()
    }
}

main().catch(error => {
    console.error(error.stack || error)
    process.exit(1)
})
