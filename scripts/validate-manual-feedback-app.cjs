// Full production application follow-up to the focused manual-feedback fixtures.
const path = require('node:path'), assert = require('node:assert/strict')
const serverRequire = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))
const context = require('./test-support/run-context.cjs').regressionContext('manual-feedback-app')
const { launch, seedNodes, until, sleep, write } = require('./test-support/app-harness.cjs').createHarness(context)
const results = []
async function main() {
    await require('./test-support/runtime-build.cjs').ensureBuild(context)
    let app, seed
    try {
        app = await launch('manual-feedback')
        const c = app.c
        assert.equal(await c.eval('document.querySelectorAll("#desktop-window-chrome .window-controls").length'), 1)
        await app.account('owner'); await app.createRoom('手测反馈回归：合成房间'); await app.login()
        seed = await seedNodes(app, [
            { id: 'feedback-a', x: 140, y: 150, width: 200, height: 130, content: { kind: 'text', data: '原节点甲' } },
            { id: 'feedback-b', x: 430, y: 150, width: 200, height: 130, content: { kind: 'text', data: '原节点乙' } },
            { id: 'feedback-md', x: 140, y: 350, width: 240, height: 150, content: { kind: 'markdown', data: '# 整合回归\n\n\n\nPNG 拖入位置\n' } }
        ])
        const edge = new (serverRequire('yjs').Map)()
        for (const [key, value] of Object.entries({ id: 'feedback-edge', sourceId: 'feedback-a', targetId: 'feedback-b', type: 'straight', color: '#4a5568', colorMode: 'custom', strokeWidth: 2, startArrow: 'none', endArrow: 'arrow', label: 'E1' })) edge.set(key, value)
        seed.doc.getMap('edges').set('feedback-edge', edge)
        await app.enterRoom()
        await until(() => c.exists('[data-node-id="feedback-a"]'), 'seeded nodes visible')
        await c.eval('(()=>{let text="";Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async value=>{text=value},readText:async()=>text}})})()')
        const chrome = await c.eval('(()=>{const a=[...document.querySelectorAll("#desktop-window-chrome button")];return a.map(e=>{const r=e.getBoundingClientRect();return {width:r.width,height:r.height,title:e.title}})})()')
        assert.equal(chrome.length, 3); assert(chrome.every(r => r.width === 46 && r.height === 32))
        results.push({ name: 'one persistent production window chrome after Home, Login, Rooms and Canvas transitions', passed: true, chrome })
        const original = await c.rect('[data-node-id="feedback-a"]')
        await c.mouse(original.x, original.y, 'right')
        await c.textClick('复制节点', '.ct-context-menu-item')
        await until(() => c.eval('document.body.innerText.includes("已复制")'), 'localized copy toast')
        const clip = await c.eval('navigator.clipboard.readText()')
        const payload = JSON.parse(clip); assert.equal(payload.nodes.length, 1); assert.equal(payload.nodes[0].id, 'feedback-a')
        results.push({ name: 'real menu copy writes node JSON and localized toast', passed: true })
        const stage = await c.rect('.canvas-stage-container')
        const target = { x: stage.left + stage.width * .70, y: stage.top + stage.height * .73 }
        const expected = { x: 140 + (target.x - original.left) / (original.width / 200), y: 150 + (target.y - original.top) / (original.width / 200) }
        await c.mouse(target.x, target.y, 'right'); await c.textClick('粘贴节点', '.ct-context-menu-item')
        await until(() => seed.doc.getMap('nodes').size === 4, 'independent observer sees pasted node')
        const created = [...seed.doc.getMap('nodes').values()].find(n => !['feedback-a', 'feedback-b', 'feedback-md'].includes(n.get('id')))
        assert(Math.abs(created.get('x') - expected.x) < 1); assert(Math.abs(created.get('y') - expected.y) < 1)
        await until(() => c.eval('document.body.innerText.includes("已粘贴")'), 'localized paste toast')
        assert.equal(seed.doc.getMap('nodes').get('feedback-a').get('x'), 140)
        await c.shot(path.join(app.sceneDir, 'paste-at-pointer.png'))
        results.push({ name: 'context-menu paste uses pointer world coordinates, persists clone, keeps original, and shows toast', passed: true, expected, actual: { x: created.get('x'), y: created.get('y') } })
        await c.mouse(original.left + original.width + 12, original.top + original.height / 2)
        await until(() => c.exists('#dash-toggle'), 'unique selected edge controls visible')
        assert.equal(await c.eval('document.querySelector(".right-panel .text-input[placeholder]")?.value'), 'E1')
        assert.equal(await c.eval('document.querySelector(".right-panel .color-input-group input")?.value'), '#4a5568')
        await sleep(200)
        await c.shot(path.join(app.sceneDir, 'selected-edge.png'))
        // The properties panel is the production selection consumer.
        results.push({ name: 'selected production edge exposes unique controls and exact persisted label/color; screenshot retained for outline review', passed: true })
        async function clickWhenUncovered(selector) {
            await until(() => c.eval(`(() => {
                const button = document.querySelector(${JSON.stringify(selector)})
                if (!button) return false
                const rect = button.getBoundingClientRect()
                return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
            })()`), `${selector} uncovered after notifications`)
            await c.click(selector)
        }
        await clickWhenUncovered('.panel-tabs button[title="资源"]')
        await until(() => c.exists('.assets-panel'), 'resource panel')
        const before = await app.api('GET', `/rooms/${app.room.id}/assets`, undefined, app.accounts.owner.access_token)
        const dropResult = await c.eval(`(()=>{
            const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHUlEQVQ4jWNIq3v1nxLMMGrA/9EweDUaBnXDIgwApdHNH2l9XtsAAAAASUVORK5CYII='), c=>c.charCodeAt(0));
            const transfer=new DataTransfer();transfer.items.add(new File([bytes],'合成 拖入.png',{type:'image/png'}));transfer.items.add(new File([bytes],'空类型.PNG'));
            const panel=document.querySelector('.assets-panel');
            const over=new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer});panel.dispatchEvent(over);
            const drop=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer});panel.dispatchEvent(drop);
            return {overPrevented:over.defaultPrevented,dropPrevented:drop.defaultPrevented};
        })()`)
        assert(dropResult.overPrevented && dropResult.dropPrevented)
        await until(() => c.eval('document.querySelectorAll(".assets-panel .asset-item img").length === 2'), 'two real uploaded thumbnails')
        const after = await app.api('GET', `/rooms/${app.room.id}/assets`, undefined, app.accounts.owner.access_token)
        const rows = v => Array.isArray(v) ? v : v.assets || v.items || []
        assert.equal(rows(after).length, rows(before).length + 2)
        await until(() => c.eval('[...document.querySelectorAll(".assets-panel .asset-item img")].every(e=>e.complete&&e.naturalWidth>0)'), 'uploaded PNG bytes decode')
        await c.shot(path.join(app.sceneDir, 'resource-file-drop.png'))
        results.push({ name: 'PNG and empty-MIME PNG File/DataTransfer drop reach real backend, create two resources and decode thumbnails', passed: true, countBefore: rows(before).length, countAfter: rows(after).length })
        async function openMarkdown() {
            const point = await c.rect('.node-content-overlay[data-node-id="feedback-md"]')
            await c.mouse(point.x, point.y, 'left', 1)
            await sleep(70)
            await c.mouse(point.x, point.y, 'left', 2)
            await until(() => c.exists('.md-next-editor [contenteditable="true"]'), 'production Markdown editor')
        }
        await openMarkdown()
        await c.eval(`(()=>{
            const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHUlEQVQ4jWNIq3v1nxLMMGrA/9EweDUaBnXDIgwApdHNH2l9XtsAAAAASUVORK5CYII='), c=>c.charCodeAt(0));
            const transfer=new DataTransfer();transfer.items.add(new File([bytes],'MD 拖入.png',{type:'image/png'}));
            const target=document.querySelector('.md-next-editor .mu-content'), r=target.getBoundingClientRect();
            target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:r.x+10,clientY:r.y+5}));
        })()`)
        const markdownText = () => seed.doc.getMap('nodes').get('feedback-md').get('contentText').toString()
        await until(() => /!\[[^\]]*\]\(https?:/.test(markdownText()) && !markdownText().includes('data:image'), 'Markdown image persists uploaded URL to independent Y.Text')
        const imageDecoded = () => c.eval(`(() => {
            const image = document.querySelector('.md-next-editor .mu-inline-image img')
            return image?.complete && image.naturalWidth > 0
        })()`)
        await until(imageDecoded, 'Markdown uploaded image decodes')
        const sourceAfterDrop = markdownText()
        await c.shot(path.join(app.sceneDir, 'markdown-file-drop.png'))
        await clickWhenUncovered('.md-next-close')
        await until(() => c.eval('!document.querySelector(".md-next-editor")'), 'close Markdown')
        await openMarkdown()
        await until(imageDecoded, 'Markdown uploaded image decodes after reopen')
        await c.shot(path.join(app.sceneDir, 'markdown-reopened.png'))
        assert.equal(markdownText(), sourceAfterDrop, 'reopen must not normalize or grow saved source')
        assert(markdownText().includes('# 整合回归\n\n\n\nPNG 拖入位置'), 'exact blank lines survive real collaborative save')
        const finalAssets = rows(await app.api('GET', `/rooms/${app.room.id}/assets`, undefined, app.accounts.owner.access_token))
        assert.equal(finalAssets.length, rows(after).length + 1)
        results.push({ name: 'production Markdown drop uploads PNG to real backend, decodes it, syncs URL through Y.Text and retains source/blank lines on reopen', passed: true })
        assert.deepEqual(c.errors, [])
        const guard = app.sourceGuard(); assert.deepEqual(guard.changed, [])
        write(path.join(context.verificationRoot, 'result.json'), { passed: true, at: new Date().toISOString(), results, sourceGuard: guard, sceneDir: app.sceneDir,
            scope: 'Production renderer/main/preload and isolated actual backend. CDP mouse/menu input, controlled navigator clipboard, synthetic File/DataTransfer. No Explorer native drag or Windows native hit acceptance.' })
        console.log(JSON.stringify({ passed: true, results, sceneDir: app.sceneDir, contextFile: context.contextFile }))
    } catch (error) {
        await app?.c.shot(path.join(app.sceneDir, 'failure.png')).catch(() => {})
        write(path.join(context.verificationRoot, 'result.json'), { passed: false, at: new Date().toISOString(), error: error.stack, results, sceneDir: app?.sceneDir })
        throw error
    } finally { seed?.close(); await app?.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
