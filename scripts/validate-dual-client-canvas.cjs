// Full Electron regression for two clients sharing one backend and one room.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnTestProcess: spawn, createRunDirectory } = require('./test-support/test-runtime.cjs')
const { launch, until, sleep, port, runtime, connect, stop, write, seedNodes, context } = require('./test-support/app-harness.cjs').createHarness(require('./test-support/run-context.cjs').regressionContext('dual-client-canvas'))

async function startPeer(app, role) {
    const debugPort = await port()
    const dir = path.join(app.sceneDir, `peer-${role}`)
    fs.mkdirSync(dir, { recursive: true })
    const log = fs.openSync(path.join(dir, 'runtime.log'), 'a')
    const env = { ...process.env, VITE_DEV_SERVER_URL: app.url, SKIP_BACKEND: 'true', CONSTELLA_STARTUP_TEST: 'true' }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(require('electron'), [
        path.join(runtime, 'web'),
        `--user-data-dir=${createRunDirectory(path.join(dir, 'profile'))}`,
        `--remote-debugging-port=${debugPort}`,
        '--remote-debugging-address=127.0.0.1',
        '--disable-background-timer-throttling'
    ], { cwd: dir, env, windowsHide: true, stdio: ['ignore', log, log] })
    let c
    const startupFailure = new Promise((_, reject) => child.once('error', reject))
    try {
    c = await Promise.race([connect(debugPort, app.url), startupFailure])
    await c.call('Page.bringToFront')
    await c.size()
    await c.eval(`(()=>{for(const k of ['access_token','refresh_token','user_id','username','user','constella.canvas-session.v1'])localStorage.removeItem(k);localStorage.setItem('settings',${JSON.stringify(JSON.stringify({userId: app.accounts[role].username, firstName: 'Dual', lastName: role, language: 'zh-CN', theme: 'light'}))});localStorage.setItem('locale','zh-CN');localStorage.setItem('theme','light')})()`)
    await c.call('Page.reload')
    await until(() => c.exists('.server-input'), 'peer home')
    await until(() => c.eval('document.getElementById("constella-startup")?.hidden === true'), 'peer startup ready')
    await c.fill('.server-input', `http://127.0.0.1:${app.backendPort}`)
    await c.click('.connect-btn')
    await until(() => c.exists('.login-btn'), 'peer login view')
    await c.fill('#login-password', app.accounts[role].password)
    await c.click('.login-btn')
    await until(() => c.exists('.room-workspace-view'), 'peer rooms')
    await c.click('.room-card .card-body')
    await until(() => c.exists('.canvas-area'), 'peer canvas')
    return { c, child, log, dir }
    } catch (error) {
        try {
            write(path.join(dir, 'startup-failure.json'), { role, error: error.message })
            await c?.shot(path.join(dir, 'startup-failure.png')).catch(() => {})
        } finally {
            c?.close()
            stop(child)
            fs.closeSync(log)
        }
        throw error
    }
}

async function clickCanvasCreateNode(c, selector) {
    await c.click(selector)
    const point = await c.eval(`(()=>{
        const area=document.querySelector('.canvas-stage-container')?.getBoundingClientRect();
        if(!area) return null;
        const candidates=[[.58,.52],[.72,.62],[.46,.70],[.82,.42]];
        for(const [x,y] of candidates){
            const px=area.left+area.width*x,py=area.top+area.height*y,hit=document.elementFromPoint(px,py);
            if(hit?.closest('.canvas-stage-container')&&!hit.closest('.node-content-overlay'))return {x:px,y:py};
        }
        return null;
    })()`)
    assert.ok(point, 'find a blank Canvas point for the active node tool')
    await c.mouse(point.x, point.y, 'left', 1)
}

async function clickMindmapCreateNode(c) {
    await c.click('.tool-btn[title="创建节点"]')
    const point = await c.eval(`(()=>{
        const svg=document.querySelector('.cmindmap__svg');
        if(!svg) return null;
        const r=svg.getBoundingClientRect();
        for(const [x,y] of [[.92,.9],[.9,.15],[.12,.9],[.88,.55]]){
            const px=r.left+r.width*x,py=r.top+r.height*y;
            if(document.elementFromPoint(px,py)===svg)return {x:px,y:py};
        }
        return null;
    })()`)
    assert.ok(point, 'find a blank Graph point for the create-node tool')
    await c.mouse(point.x, point.y, 'left', 1)
}

async function hasCanvasCursor(client) {
    return client.eval(`(() => {
        const layer = document.querySelector('.canvas-stage-container .konvajs-content canvas:last-child')
        if (!layer || !layer.width || !layer.height) return null
        const pixels = layer.getContext('2d').getImageData(0, 0, layer.width, layer.height).data
        return new Uint32Array(pixels.buffer).some(pixel => pixel !== 0)
    })()`)
}

async function checkPresence(app, peer) {
    const owner = app.c
    const editor = peer.c
    const area = await owner.rect('.canvas-stage-container')
    await owner.call('Page.bringToFront')
    await owner.move(area.left + 250, area.top + 250)
    await until(() => hasCanvasCursor(editor), 'editor sees owner Canvas cursor')
    await sleep(160)
    await editor.eval(`(() => {
        const layer = document.querySelector('.canvas-stage-container .konvajs-content canvas:last-child')
        const context = layer.getContext('2d')
        const samples = window.cursorSamples = []
        const start = performance.now()
        function sample(now) {
            const pixels = new Uint32Array(context.getImageData(220, 230, 300, 140).data.buffer)
            let left = 300
            for (let index = 0; index < pixels.length; index++) {
                if (pixels[index]) left = Math.min(left, index % 300)
            }
            if (left < 300 && left !== samples.at(-1)) samples.push(left + 220)
            if (now - start < 1000) requestAnimationFrame(sample)
        }
        sample(start)
    })()`)
    for (let step = 1; step <= 8; step++) {
        await owner.move(area.left + 250 + step * 20, area.top + 250 + step * 8)
        await sleep(28)
    }
    await sleep(200)
    const samples = await editor.eval('window.cursorSamples')
    assert.ok(samples.some(left => {
        const delta = (left - samples[0]) % 20
        return delta > 2 && delta < 18
    }), `receiver paints positions between the sent 20px steps: ${samples}`)
    write(path.join(app.sceneDir, 'canvas-cursor-samples.json'), samples)
    await editor.shot(path.join(app.sceneDir, 'canvas-cursor.png'))
    await owner.textClick('图谱', '.workspace-mode-option')
    await until(() => owner.exists('.cmindmap__node-core'), 'owner switches to Graph')
    await until(async () => (await hasCanvasCursor(editor)) === false, 'switching clears old Canvas cursor')
    const nodeId = await owner.eval(`document.querySelector('.cmindmap__node').dataset.nodeId`)
    const hover = async () => {
        const point = await owner.rect('.cmindmap__node-core')
        await owner.move(point.x, point.y)
        return owner.exists('.cmindmap__node.is-hovered')
    }
    await until(hover, 'owner hovers a Graph node')
    await sleep(250)
    assert.equal(await hasCanvasCursor(editor), false, 'Graph focus does not appear as a Canvas pointer')
    await editor.move(area.left + 240, area.top + 200)
    await sleep(250)
    assert.equal(await owner.exists('.cmindmap__remote-focus'), false, 'Canvas pointer is not a Graph focus')
    await editor.shot(path.join(app.sceneDir, 'mixed-canvas.png'))
    await editor.textClick('图谱', '.workspace-mode-option')
    await until(() => editor.exists('.cmindmap__node-core'), 'editor switches to Graph')
    const editorNode = await editor.rect('.cmindmap__node-core')
    await editor.drag(editorNode.x, editorNode.y, 125, 55)
    await owner.call('Page.bringToFront')
    await until(hover, 'owner refocuses the shared node')
    await until(() => editor.exists('.cmindmap__remote-focus-ring'), 'editor sees remote focus')
    const marker = await editor.rect('.cmindmap__remote-focus-ring')
    const local = await editor.rect('.cmindmap__node-core')
    const remote = await owner.rect('.cmindmap__node-core')
    assert.ok(Math.hypot(local.x - marker.x, local.y - marker.y) < 2, 'focus follows the receiver’s node')
    assert.ok(Math.hypot(remote.x - local.x, remote.y - local.y) > 20, 'clients have different local node positions')
    assert.equal(await editor.eval(`document.querySelector('.cmindmap__remote-focus').dataset.remoteFocusNodeId`), nodeId)
    assert.ok(await editor.eval(`document.querySelector('.cmindmap__remote-focus-text').textContent.trim().length`))
    const tag = await editor.rect('.cmindmap__remote-focus-tag')
    assert.ok(tag.top + tag.height < marker.top, 'focus name avoids the right-side panel by sitting above the node')
    await editor.shot(path.join(app.sceneDir, 'graph-focus.png'))
    await owner.move(area.left + 100, area.top + 100)
    await until(async () => !await editor.exists('.cmindmap__remote-focus'), 'pointer leave clears Graph focus')
}

async function captureEdgeFixture(app, peer) {
    const fixture = await seedNodes(app, [
        { id: 'upper', x: 145, y: 65, width: 182, height: 122, fill: '#667eea' },
        { id: 'lower', x: 168, y: 428, width: 182, height: 122, fill: '#38b2ac' },
        { id: 'step-upper', x: 375, y: 65, width: 182, height: 122 },
        { id: 'step-lower', x: 465, y: 428, width: 182, height: 122 }
    ])
    try {
        const edges = fixture.doc.getMap('edges')
        for (const [type, prefix] of [['bezier', ''], ['step', 'step-']]) {
            const fields = new Map(Object.entries({ sourceId: prefix + 'upper', targetId: prefix + 'lower', type, strokeWidth: 2, endArrow: 'arrow' }))
            edges.set('fixture-' + type, new edges.constructor(fields))
        }
        await until(() => peer.c.eval('document.querySelectorAll(".node-content-overlay").length >= 6'), 'edge fixture nodes arrive')
        await sleep(500)
        await peer.c.shot(path.join(app.sceneDir, 'canvas-edges.png'))
    } finally {
        fixture.close()
    }
}

async function main() {
    await require('./test-support/runtime-build.cjs').ensureBuild(context)
    let app, peer
    try {
        app = await launch('fix-dual-client-canvas')
        await app.account('owner')
        await app.account('editor')
        await app.createRoom('Dual client canvas regression')
        await app.api('POST', `/rooms/${app.room.id}/invite`, {
            email: app.accounts.editor.user.email,
            role: 'editor'
        }, app.accounts.owner.access_token)
        await app.login('owner')
        await app.enterRoom()
        peer = await startPeer(app, 'editor')

        const ownerState = await app.api('GET', `/rooms/${app.room.id}/collaboration-state`, undefined, app.accounts.owner.access_token)
        const editorState = await app.api('GET', `/rooms/${app.room.id}/collaboration-state`, undefined, app.accounts.editor.access_token)
        assert.equal(ownerState.authorization.can_edit, true, 'room owner should have edit capability')
        assert.equal(editorState.authorization.can_edit, true, 'invited editor should have edit capability')
        assert.equal(await app.c.eval('localStorage.getItem("serverUrl")'), `http://127.0.0.1:${app.backendPort}`)
        assert.equal(await peer.c.eval('localStorage.getItem("serverUrl")'), `http://127.0.0.1:${app.backendPort}`)
        await until(() => app.c.exists('.status-bar .status-item.synced'), 'owner synced')
        await until(() => peer.c.exists('.status-bar .status-item.synced'), 'editor synced')

        await clickCanvasCreateNode(app.c, '.tool-btn[title="创建节点"]')
        await until(() => app.c.eval('document.querySelectorAll(".node-content-overlay").length === 1'), 'owner creates a real Canvas node')
        await until(() => peer.c.eval('document.querySelectorAll(".node-content-overlay").length === 1'), 'editor receives owner Canvas node')

        await checkPresence(app, peer)
        for (const c of [app.c, peer.c]) {
            await until(() => c.eval('document.querySelectorAll(".cmindmap__node").length === 1'), 'Graph renders the shared owner node')
        }

        await clickMindmapCreateNode(peer.c)
        await until(() => peer.c.eval('document.querySelectorAll(".cmindmap__node").length === 2'), 'editor creates a real Graph node')
        await until(() => app.c.eval('document.querySelectorAll(".cmindmap__node").length === 2'), 'owner receives editor Graph node')

        for (const c of [app.c, peer.c]) {
            await c.textClick('画布', '.workspace-mode-option')
            await until(() => c.eval('document.querySelectorAll(".node-content-overlay").length === 2'), 'Canvas renders both shared nodes')
        }

        await captureEdgeFixture(app, peer)
        const result = {
            passed: true,
            sourceGuard: app.sourceGuard(),
            platform: 'two independent Electron processes with separate profiles',
            backend: 'one isolated SQLite/LevelDB backend',
            roomIdMatches: await peer.c.eval(`document.querySelector('.canvas-view')?.dataset.roomId === ${JSON.stringify(app.room.id)}`),
            roles: { owner: ownerState.authorization.role, editor: editorState.authorization.role },
            bothCanEdit: ownerState.authorization.can_edit && editorState.authorization.can_edit,
            sameBackendUrl: true,
            synchronizedStatus: true,
            canvasCursorVisible: true,
            separateWorkspacePresence: true,
            graphFocusTracksLocalNodeAndClears: true,
            ownerCreatedNodeVisibleToEditor: true,
            editorCreatedGraphNodeVisibleToOwner: true,
            graphAndCanvasBothRenderTwoNodes: true
        }
        assert.deepEqual(result.sourceGuard.changed, [], 'source remains unchanged during the regression')
        assert.equal(result.roomIdMatches, true)
        write(path.join(app.sceneDir, 'result.json'), result)
        console.log(JSON.stringify(result, null, 2))
    } catch (error) {
        if (app) {
            const failure = {
                error: error.message,
                owner: await app.c.text().catch(() => ''),
                peer: await peer?.c.text().catch(() => '')
            }
            write(path.join(app.sceneDir, 'failure.json'), failure)
            await app.c.shot(path.join(app.sceneDir, 'owner-failure.png')).catch(() => {})
            await peer?.c.shot(path.join(app.sceneDir, 'peer-failure.png')).catch(() => {})
        }
        throw error
    } finally {
        if (peer) {
            peer.c.close()
            stop(peer.child)
            fs.closeSync(peer.log)
        }
        await app?.close()
    }
}

main().catch(error => {
    console.error(error.stack || error)
    process.exit(1)
})
