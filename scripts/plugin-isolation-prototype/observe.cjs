const assert = require('node:assert/strict')
const { setTimeout: sleep } = require('node:timers/promises')

async function waitFor(read, label) {
    const deadline = Date.now() + 6000
    while (Date.now() < deadline) {
        const value = await read()
        if (value) return value
        await sleep(40)
    }
    throw Error('Not ready: ' + label)
}

module.exports = async function observe(contents, source) {
    const host = code => contents.executeJavaScript('window.prototypeHost.' + code)
    const click = id => host('click(' + JSON.stringify(id) + ')')
    const snapshot = () => host('canvas.snapshot()')
    const state = () => host('state()')
    const child = name => contents.mainFrame.frames.find(frame => frame.name === name)
    async function inspect(name) {
        const view = await waitFor(async () => {
            const frame = child(name)
            return frame && await frame.executeJavaScript('window.observation') && frame
        }, source + ' ' + name)
        const facts = await view.executeJavaScript(`({
            ...window.observation, origin: globalThis.origin,
            api: Object.keys(window.__CONSTELLA_PLUGIN_API__.vue).sort(),
            hasBridge: 'samples' in window || 'electron' in window || 'require' in window || 'prototypeHost' in window,
            hiddenParentElement: window.frameElement === null,
            isInert: document.querySelector('#view').inert
        })`)
        assert.equal(facts.hiddenParentElement, true)
        assert(await contents.executeJavaScript(`Array.from(document.querySelectorAll('iframe')).every(frame =>
            frame.sandbox.value === 'allow-scripts' && frame.contentDocument === null)`))
        assert.equal(facts.origin, 'null')
        assert.equal(facts.hasBridge, false)
        assert.deepEqual(facts.envelope, ['module', 'props'])
        assert.deepEqual(facts.api, ['computed', 'h', 'ref'])
        assert.deepEqual(facts.props, name === 'editor' ? ['content', 'nodeId', 'readOnly'] : ['content', 'displayMode', 'height', 'scale', 'width'])
        assert.deepEqual(facts.events, name === 'editor' ? ['onClose', 'onUpdate'] : [])
        assert.deepEqual(facts.content, ['data', 'displayMode', 'kind', 'metadata'])
        assert.deepEqual(facts.metadata, ['title', 'tone'])
        const selector = name === 'editor' ? '#notice-editor iframe' : '.node-content-overlay[data-node-id="card"] .node-content-safe-area iframe'
        const frameRect = await contents.executeJavaScript('document.querySelector(' + JSON.stringify(selector) + ').getBoundingClientRect().toJSON()')
        assert(frameRect.width > 0 && frameRect.height > 0)
        if (name === 'editor') {
            const viewport = await contents.executeJavaScript('[innerWidth, innerHeight]')
            assert(Math.abs(frameRect.left * 2 + frameRect.width - viewport[0]) < 2)
            assert(Math.abs(frameRect.top * 2 + frameRect.height - viewport[1]) < 2)
        }
        return { view, facts }
    }
    console.log('Running', source)
    if (source === 'development') await click('switch')
    const initial = await inspect('renderer')
    assert.equal(await host('canvas.label("zh-CN")'), '通知卡片')
    assert.equal(await host('canvas.label("en-US")'), 'Notice Card')
    const report = { renderer: initial.facts }
    const card = async () => (await snapshot()).nodes.find(node => node.id === 'card').content
    const padding = value => waitFor(async () => child('renderer')?.executeJavaScript(
        'getComputedStyle(document.querySelector("#view > div")).paddingTop === "' + value + 'px"'
    ), 'renderer padding ' + value)
    await padding(18)
    await host('canvas.mode("card")')
    await padding(10)
    await host('canvas.zoom(1.25)')
    const zoomed = await inspect('renderer')
    assert(Math.abs(zoomed.facts.scale - 1.25) < 0.01)
    assert(zoomed.facts.width > initial.facts.width && zoomed.facts.height > initial.facts.height)
    await host('canvas.zoom(1)')
    await host('canvas.mode("full")')
    await padding(18)
    report.display = ['zh-CN', 'en-US', 'full', 'card', zoomed.facts.scale]
    console.log(source, 'display and selection checked')

    async function edit(expected, change, button, scenario = 'normal') {
        const baseline = (await snapshot()).cardWrites
        await click('edit')
        const { view, facts } = await inspect('editor')
        report.editor = facts
        const fields = await view.executeJavaScript(`Array.from(document.querySelectorAll('input,select,textarea'), field => field.value)`)
        assert.deepEqual(fields, [expected.metadata.title, expected.metadata.tone, expected.data])
        if (change) {
            await view.executeJavaScript(`Array.from(document.querySelectorAll('input,select,textarea'), (field, index) => {
                field.value = ${JSON.stringify([change.metadata.title, change.metadata.tone, change.data])}[index]
                field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'))
            })`)
        }
        if (scenario === 'late') await host('deferNextSave()')
        if (scenario === 'readOnly') {
            await click('permission')
            await waitFor(() => view.executeJavaScript('window.observation.readOnly && document.querySelector("#view").inert'), 'live read-only')
        }
        await view.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(item => item.textContent === '${button}').click()`)
        await waitFor(() => !child('editor'), 'editor closed')
        if (scenario === 'readOnly') await click('permission')
        if (scenario === 'late') {
            await click('edit')
            const reopened = await inspect('editor')
            assert.equal(await host('releaseSave()'), false)
            await reopened.view.executeJavaScript("Array.from(document.querySelectorAll('button')).find(item => item.textContent === 'Cancel').click()")
            await waitFor(() => !child('editor'), 'reopened editor closed')
        }
        const committed = button === 'Save' && scenario === 'normal'
        const writes = (await snapshot()).cardWrites - baseline
        assert.equal(writes, committed ? 1 : 0, scenario + ' ' + button + ' transactions')
        const saved = committed ? change : expected
        assert.deepEqual(await card(), saved)
        await waitFor(() => child('renderer').executeJavaScript(`document.querySelector('#view').textContent.includes(${JSON.stringify(saved.data)})`), 'renderer synchronized')
        return writes
    }
    const before = await card()
    assert.equal(before.metadata.hostOnly, true)
    const saved = { ...before, data: '已完成场地确认。', metadata: { ...before.metadata, title: '场地', tone: 'success' } }
    const cancel = { ...before, data: '本次不保存。', metadata: { ...before.metadata, title: '草案', tone: 'warning' } }
    report.cardWrites = {
        save: await edit(before, saved, 'Save'),
        cancel: await edit(saved, cancel, 'Cancel'),
        readOnly: await edit(saved, cancel, 'Save', 'readOnly'),
        close: await edit(saved, null, '×'),
        late: await edit(saved, cancel, 'Save', 'late')
    }
    console.log(source, 'editor transactions checked')
    await host('select("' + source + '","disable")')
    assert.equal(child('renderer'), undefined)
    assert.equal(await host('canvas.label("zh-CN")'), null)
    await host('select("' + source + '","enable")')
    await inspect('renderer')
    assert.deepEqual(await card(), saved)
    assert.equal((await state()).requests.length, 0)
    report.edits = ['save', 'reopen', 'cancel', 'readOnly', 'close', 'disable', 'enable']
    const guards = await contents.executeJavaScript(`(() => {
        const accept = window.prototypeHost.acceptedPatch
        const patch = { data: 'text', metadata: { title: 'title', tone: 'info' } }
        return {
            wrongNode: !accept(['first', patch], 'card', true, false),
            oldView: !accept(['card', patch], 'card', false, false),
            readOnly: !accept(['card', patch], 'card', true, true),
            text: accept(['text'], 'card', true, false)?.data === 'text'
        }
    })()`)
    assert(Object.values(guards).every(Boolean))
    report.eventRules = guards
    report.tasks = await require('./observeTasks.cjs')({
        source, host, frame: child,
        async save(entry) {
            const change = entry === 'canvas' ? cancel : saved
            await edit(await card(), change, 'Save')
            return change
        },
        cancel: expected => edit(expected, null, 'Cancel'),
        waitForRenderer: () => inspect('renderer'),
        readPreview: () => contents.executeJavaScript(`({
            displayed: document.querySelector('#preview').textContent,
            message: document.querySelector('#message').textContent
        })`)
    })
    return report
}
