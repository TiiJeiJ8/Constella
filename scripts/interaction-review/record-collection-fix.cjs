// Targeted private-room collection navigation with real join dialogs.
const assert = require('node:assert/strict'), path = require('node:path')
const { launch, Recorder, until, sleep, write } = require('./common.cjs')
async function main() {
    let app, recorder
    try {
        app = await launch('collection-private-target')
        await app.account('owner')
        const publicRoom = await app.createRoom('Synthetic public baseline')
        const other = await app.account('foreign')
        const privateResponse = await app.api('POST', '/rooms', { name: 'Synthetic private collection target',
            description: 'Only synthetic fixture content', is_private: true, password: 'Synthetic-Room-2026',
            settings: { permissions: { defaultRole: 'editor', showPrivateInList: true } } }, other.access_token)
        const privateRoom = privateResponse.room || privateResponse
        await app.login()
        await app.c.textClick(publicRoom.name, '.room-card .room-name')
        await until(() => app.c.eval(`document.querySelector('.canvas-view')?.dataset.roomId===${JSON.stringify(publicRoom.id)}`), 'public baseline room')
        await app.c.click('.canvas-topbar .exit-btn')
        await until(() => app.c.exists('.room-workspace-view'), 'return from public baseline')
        const c = app.c
        const find = async (name, target) => {
            const selector = await c.eval(`(()=>{const cards=[...document.querySelectorAll('.room-card')];const card=cards.find(e=>e.querySelector('.room-name')?.textContent.trim()===${JSON.stringify(name)});if(!card)return null;let e=card.querySelector(${JSON.stringify(target)});if(!e)return null;const parts=[];while(e&&e!==document.body){parts.unshift(e.tagName.toLowerCase()+':nth-child('+([...e.parentElement.children].indexOf(e)+1)+')');e=e.parentElement}return 'body > '+parts.join(' > ')})()`)
            assert(selector, 'expected synthetic room card is present')
            return selector
        }
        // Prepare history through the real room visit and favorite through its real card control.
        await until(() => c.eval(`document.body.innerText.includes(${JSON.stringify(privateRoom.name)})`), 'private visible in real room list', 14000)
        await c.click(await find(privateRoom.name, '.favorite-btn'))
        await c.click(await find(privateRoom.name, '.card-body'))
        await until(() => c.exists('.ct-room-dialog-panel'), 'private first join')
        await c.fill('.ct-room-dialog-panel input[type="password"]', 'Synthetic-Room-2026')
        await c.click('.ct-room-dialog-panel .btn-primary')
        await until(() => c.eval(`document.querySelector('.canvas-view')?.dataset.roomId===${JSON.stringify(privateRoom.id)}`), 'first private room visit')
        await c.click('.canvas-topbar .exit-btn')
        await until(() => c.exists('.room-workspace-view'), 'back to collection host')
        recorder = new Recorder(app, 'phase-collection-private-target')
        await recorder.start()
        const outcomes = []
        for (const [view, label] of [['recent', '最近'], ['favorites', '收藏']]) {
            const entry = await recorder.step('SHELL-089', `${view} 私有房间确认后进入目标画布`, async () => {
                await c.click(`.dock button[title*="${label}"]`)
                await until(() => c.exists('.ct-room-collection'), 'collection view')
                await until(() => c.eval(`document.body.innerText.includes(${JSON.stringify(privateRoom.name)})`), 'target in collection')
                await c.click(await find(privateRoom.name, '.card-body'))
                await until(() => c.exists('.ct-room-dialog-panel'), 'real collection password dialog')
                await c.fill('.ct-room-dialog-panel input[type="password"]', 'Synthetic-Room-2026')
                await c.click('.ct-room-dialog-panel .btn-primary')
                await until(() => c.eval(`document.querySelector('.canvas-view')?.dataset.roomId===${JSON.stringify(privateRoom.id)}`), 'collection private destination')
                const actual = await c.eval('document.querySelector(".canvas-view")?.dataset.roomId')
                assert.equal(actual, privateRoom.id)
                assert.notEqual(actual, publicRoom.id)
                const outcome = { view, correctTarget: true, previousPublicTargetRejected: true }
                outcomes.push(outcome)
                return outcome
            }, 'Private collection join payload resolves its nested room and opens the intended target',
            { verification: 'asserted', fixesIssueKeys: ['private-recent-room-wrong-target'],
                source: [view === 'recent' ? 'web/src/views/RecentView.vue' : 'web/src/views/FavoritesView.vue'],
                coverage: 'Trusted CDP actions and real join API; already-member join response exercised after first actual visit.' })
            assert.equal(entry.status, 'observed', entry.error)
            await c.click('.canvas-topbar .exit-btn')
            await until(() => c.exists('.room-workspace-view'), 'return after collection check')
            await sleep(150)
        }
        const guard = app.sourceGuard()
        assert.deepEqual(guard.changed, [])
        write(path.join(app.sceneDir, 'result.json'), { passed: true, outcomes, sourceGuard: guard })
        console.log(JSON.stringify({ passed: true, outcomes, result: path.join(app.sceneDir, 'result.json') }))
    } finally { await recorder?.finish(); await app?.close() }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
