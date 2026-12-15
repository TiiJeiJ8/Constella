// Isolated production MindmapCanvas + NodeHoverPreview integration in Electron
// Chromium. No room/Yjs backend or real user data; CDP supplies trusted pointer,
// wheel and keyboard input. Blur/visibility checks use explicit page events.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), crypto = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..')
const evidence = path.join(root, '.cache/hover-card-integration/graph-browser')
const runDir = path.join(evidence, `run-${Date.now()}`)
fs.mkdirSync(runDir, { recursive: true })
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const results = [], observations = [], exceptions = [], requests = []
// Compare historical bitmap summaries only on the same Chromium build;
// native font rasterization is not a portable golden-image format.
const historicalPath = process.env.GRAPH_HOVER_BASELINE || path.join(evidence,'run-1796969338211/result.json')
const historical = fs.existsSync(historicalPath) ? JSON.parse(fs.readFileSync(historicalPath,'utf8')) : null
async function until(check, label, timeout = 60000) {
    const deadline = Date.now() + timeout
    let lastError
    while (Date.now() < deadline) {
        try { const value = await check(); if (value) return value } catch (error) { lastError = error }
        await delay(40)
    }
    throw new Error(`Timeout ${label}${lastError ? `: ${lastError.message}` : ''}`)
}
async function port() {
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const value = server.address().port
    await new Promise(resolve => server.close(resolve))
    return value
}
function terminate(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
}
function node(id, x, y, options = {}) {
    return {
        id, label:`Graph ${id}`, summary:`summary ${id}`, contentKind:'text', color:'#667eea',
        content:{kind:'text',data:`节点 ${id}\n\n${'Graph 悬浮预览用于真实正文阅读。'.repeat(60)}`},
        seedPosition:{x,y}, ...options
    }
}
function rasterNodes(primary = [node('raster-a', -600, 0)]) {
    // Keep the subject away from the filler grid so a real pointer gesture can
    // distinguish its old/new hit positions without another node underneath.
    const fillers = Array.from({length:500-primary.length}, (_,index) => node(
        `raster-fill-${index}`, 120+(index%25)*24, -240+Math.floor(index/25)*24,
        {content:{kind:'text',data:`Raster filler ${index}`}},
    ))
    return [...primary,...fillers]
}
async function main() {
    const vitePort = await port(), debugPort = await port()
    const output = fs.openSync(path.join(runDir, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite';import vue from '@vitejs/plugin-vue';import path from 'node:path';
        const fixture={name:'graph-hover-integration',configureServer(s){s.middlewares.use('/__graph-hover-test',(_q,r)=>{r.setHeader('Content-Type','text/html');r.end('<!doctype html><html><body></body></html>')})}};
        const server=await createServer({configFile:false,cacheDir:${JSON.stringify(require('./test-support/test-runtime.cjs').temporaryDirectory('vite'))},plugins:[fixture,vue()],resolve:{alias:{'@':path.resolve('src'),'@muyajs/core':path.resolve('vendor/muya/src/index.ts')}},optimizeDeps:{entries:['scripts/validate-graph-hover-preview-fixture.ts']},define:{__APP_VERSION__:JSON.stringify('v1.4.4')},server:{host:'127.0.0.1',port:${vitePort},strictPort:true}});await server.listen();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], { cwd: root, windowsHide: true, stdio: ['ignore', output, output] })
    const mainFile = path.join(runDir, 'electron-test.cjs')
    fs.writeFileSync(mainFile, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{offscreen:true,backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__graph-hover-test')});app.on('window-all-closed',()=>app.quit());`)
    let electron, socket, call, evaluate
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/__graph-hover-test`)).ok, 'Vite')
        const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
        electron = spawn(require('electron'), [mainFile, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'], { cwd: root, env, windowsHide: true, stdio: ['ignore', output, output] })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'Chromium')
        socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        let id = 0
        const pending = new Map()
        socket.on('message', bytes => {
            const value = JSON.parse(bytes)
            if (value.method === 'Runtime.exceptionThrown') exceptions.push(value.params.exceptionDetails)
            if (value.method === 'Network.requestWillBeSent') requests.push(value.params.request.url)
            const task = pending.get(value.id)
            if (!task) return
            pending.delete(value.id); clearTimeout(task.timer)
            value.error ? task.reject(new Error(value.error.message)) : task.resolve(value.result)
        })
        call = (method, params = {}) => new Promise((resolve, reject) => {
            const key = ++id
            const timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP ${method} timeout`)) }, 60000)
            pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params }))
        })
        evaluate = async expression => {
            const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
            if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text)
            return response.result?.value
        }
        await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable')
        await call('Page.navigate', { url:`http://127.0.0.1:${vitePort}/__graph-hover-test` })
        await until(() => evaluate('document.readyState === "complete"'), 'document')
        await evaluate(`import('/scripts/validate-graph-hover-preview-fixture.ts')`)
        const fixture = (name, ...args) => evaluate(`window.__graphHoverFixture.${name}(...${JSON.stringify(args)})`)
        const snap = () => fixture('snapshot')
        const settle = () => fixture('settle')
        const assertRasterIdle = (current, mode = 'main') => {
            const state = current.rasterRenderState
            assert.equal(state.mode,mode,'actual raster renderer mode')
            assert.equal(state.transport,'2d','main Canvas2D surface')
            assert.ok(state.committed>0,'bitmap was committed')
            assert.equal(state.requested,state.committed,'latest requested bitmap was committed')
            assert.equal(state.busy,false); assert.equal(state.pending,false)
        }
        const mount = async config => { await call('Input.dispatchMouseEvent', { type:'mouseMoved', x:5,y:5,button:'none',buttons:0,pointerType:'mouse' }); return fixture('mount', config || {}) }
        const move = p => call('Input.dispatchMouseEvent', { type:'mouseMoved', button:'none',buttons:0,pointerType:'mouse', ...p })
        const dragMove = p => call('Input.dispatchMouseEvent', { type:'mouseMoved', button:'left',buttons:1,pointerType:'mouse', ...p })
        const press = (p, button = 'left', modifiers = 0) => call('Input.dispatchMouseEvent', { type:'mousePressed', ...p, button, buttons:button === 'right' ? 2 : 1, modifiers, clickCount:1 })
        const release = (p, button = 'left', modifiers = 0) => call('Input.dispatchMouseEvent', { type:'mouseReleased', ...p, button, buttons:0, modifiers, clickCount:1 })
        const key = async (key, code, modifiers = 0) => {
            const virtualCodes={Escape:27,Delete:46,Tab:9,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,Home:36,End:35,Enter:13,F10:121}
            await call('Input.dispatchKeyEvent', { type:'keyDown', key, code, modifiers, windowsVirtualKeyCode:virtualCodes[key] })
            await call('Input.dispatchKeyEvent', { type:'keyUp', key, code, modifiers })
            await settle()
        }
        const open = async id => {
            await settle()
            const point = await fixture('point', id); await move(point)
            await until(async () => (await snap()).preview?.nodeId === id, `preview ${id}`, 5000)
            await settle()
            return point
        }
        const stablePoint = async id => {
            let previous = null, stableSince = 0
            return until(async () => {
                const current = await fixture('point', id)
                const unchanged = previous && Math.hypot(current.x-previous.x,current.y-previous.y)<0.25
                stableSince = unchanged ? (stableSince || Date.now()) : 0
                previous = current
                return stableSince && Date.now()-stableSince>=180 ? current : false
            }, `stable graph node ${id}`, 10000)
        }
        const noCard = async label => { await settle(); await delay(70); assert.equal((await snap()).cards, 0, label) }
        const check = async (name, operation) => { await operation(); results.push({name,passed:true}); console.log(`PASS ${name}`) }
        const screenshot = async name => { const shot = await call('Page.captureScreenshot', {format:'png'}); fs.writeFileSync(path.join(runDir,`${name}.png`),Buffer.from(shot.data,'base64')) }

        const longContent = `正文面积\n\n${'Graph 正文在 Canvas 和 Graph 共享同一张只读卡片。'.repeat(60)}`
        await check('Graph pointer tool opens one card at low and high zoom with measured coordinates', async () => {
            await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false})
            const a=node('a',-90,0,{content:{kind:'text',data:longContent}})
            await mount({nodes:[a],scale:0.34})
            await open('a')
            let current=await snap(), expected=await fixture('nodeBounds','a')
            assert.ok(current.viewport.scale<0.45, `actual low zoom ${current.viewport.scale}`)
            assert.equal(current.cards,1); assert.equal(current.preview.nodeId,'a')
            for (const dimension of ['x','y','width','height']) assert.ok(Math.abs(current.preview.bounds[dimension]-expected[dimension])<0.1,dimension)
            assert.equal(current.cardGeometry.clientHeight,360)
            assert.equal((current.events.select||[]).length,0)
            observations.push({name:'low-zoom',viewport:current.viewport,bodyHeight:current.cardGeometry.clientHeight})
            await screenshot('graph-preview')
            await fixture('patch',{scale:2.1})
            await noCard('zoom clears stale card')
            await open('a'); current=await snap()
            assert.ok(current.viewport.scale>1,`actual high zoom ${current.viewport.scale}`)
            assert.equal(current.cards,1); assert.equal(current.cardGeometry.clientHeight,360)
            assert.equal((current.events.select||[]).length,0)
            observations.push({name:'high-zoom',viewport:current.viewport,bodyHeight:current.cardGeometry.clientHeight})
        })

        await check('card-to-source bridge and body wheel stay within card', async () => {
            await mount({nodes:[node('a',-90,0,{content:{kind:'text',data:longContent}})]})
            await open('a')
            const before=await fixture('cardGeometry'), transform=(await snap()).viewport
            assert.ok(before.scrollHeight>before.clientHeight)
            const point={x:before.body.x+80,y:before.body.y+80}
            await move(await fixture('cardPoint')); await delay(40); await move(point); await delay(40)
            assert.equal((await snap()).cards,1)
            await call('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:150}); await delay(100)
            const after=await fixture('cardGeometry')
            assert.ok(after.scrollTop>0)
            assert.deepEqual((await snap()).viewport,transform)
            await screenshot('graph-preview-scrolled')
        })

        await check('physics tick across source-to-card bridge keeps card active', async () => {
            // Keep the node near the origin so the running simulation changes
            // its geometry without immediately leaving the viewport. Move from
            // source to the card through the 240ms gap, then reheat physics
            // while the pointer is already over the card.
            await mount({nodes:[node('a',0,0,{content:{kind:'text',data:longContent}})],physics:true,forceSettings:{gravity:0,repulsion:20,strength:10}})
            const source=await open('a')
            const card=await fixture('cardPoint')
            const mid={x:(source.x+card.x)/2,y:(source.y+card.y)/2}
            await move(mid); await delay(80)
            await move(card); await delay(80)
            assert.equal((await snap()).cards,1,'card mounted before physics reheat')
            const before=(await snap()).cardGeometry
            await fixture('patch',{physics:true,forceSettings:{gravity:40,repulsion:80,strength:55}})
            await delay(180)
            const during=await snap()
            assert.equal(during.cards,1,'force ticks preserve card after source-to-card bridge')
            assert.equal(during.preview.nodeId,'a')
            assert.ok(during.cardGeometry?.clientHeight>=before.clientHeight)
            observations.push({name:'physics-bridge-card',source,mid,card,cardBefore:before,cardDuring:during.cardGeometry,physics:during.physics})
        })

        await check('Escape dismisses card and suppresses immediate reopen', async () => {
            await mount({nodes:[node('a',-90,0)]}); const point=await open('a')
            await key('Escape','Escape'); await noCard('Escape')
            await move(point); await delay(430); await noCard('suppression')
            await move({x:950,y:700}); await move(point)
            await until(async()=> (await snap()).cards===1,'suppression release')
        })

        await check('create tools, node/background drag, context menu and wheel cancel preview', async () => {
            await mount({nodes:[node('a',-90,0),node('b',90,0)]}); let point=await open('a')
            await fixture('patch',{activeTool:'create-node'}); await noCard('create-node tool')
            await fixture('patch',{activeTool:'create-link'}); await noCard('create-link tool')
            await fixture('patch',{activeTool:'pointer'})
            // create-link temporarily moves nodes into a circular layout. Remount
            // the fixture before measuring drag so any prior layout animation
            // cannot make a cached screen point look like a hover regression.
            await mount({nodes:[node('a',-90,0),node('b',90,0)]})
            const beforeDrag=await stablePoint('a'); await open('a')
            await press(beforeDrag)
            await dragMove({x:beforeDrag.x+30,y:beforeDrag.y+18})
            await release({x:beforeDrag.x+30,y:beforeDrag.y+18}); await noCard('node drag')
            // Re-read the actual post-drag screen point after leaving the node;
            // the old position must no longer be treated as the hover target.
            await move({x:950,y:680}); await delay(280)
            const afterDrag=await stablePoint('a')
            assert.ok(Math.hypot(afterDrag.x-beforeDrag.x,afterDrag.y-beforeDrag.y)>20,
                `drag must move node a: before=${JSON.stringify(beforeDrag)} after=${JSON.stringify(afterDrag)}`)
            const reopenedPoint=await open('a')
            const reopened=await snap(), movedBounds=await fixture('nodeBounds','a')
            assert.equal(reopened.preview.nodeId,'a')
            for (const dimension of ['x','y','width','height']) {
                assert.ok(Math.abs(reopened.preview.bounds[dimension]-movedBounds[dimension])<0.1,
                    `reopened preview ${dimension} must match moved node`)
            }
            observations.push({name:'drag-reopen-at-moved-node',beforeDrag,afterDrag,reopenedPoint,movedBounds,previewBounds:reopened.preview.bounds})
            // Move to a known blank strip inside the SVG and let the card bridge
            // expire before beginning the secondary gesture. The previous
            // coordinate could still land inside the card on a different fit.
            const blank = { x: 950, y: 680 }
            await move(blank); await delay(320); await noCard('right gesture precondition')
            await call('Input.dispatchMouseEvent',{type:'mousePressed',...blank,button:'right',buttons:2,clickCount:1})
            await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:970,y:690,button:'right',buttons:2,pointerType:'mouse'})
            await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:970,y:690,button:'right',buttons:0,clickCount:1})
            await noCard('right gesture')
            await open('a'); await call('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:70}); await noCard('graph wheel')
        })

        await check('node removal, editor open, and blur/visibility clear current card', async () => {
            await mount({nodes:[node('a',-90,0),node('b',90,0)]}); await open('a')
            await fixture('patch',{nodes:[node('b',90,0)]}); await noCard('source removed')
            await mount({nodes:[node('a',-90,0)]}); await open('a'); await fixture('patch',{editor:true}); await noCard('editor')
            await fixture('patch',{editor:false}); await open('a'); await fixture('nativeEvent','blur'); await noCard('blur')
            await open('a'); await fixture('nativeEvent','hidden'); await noCard('visibility')
        })

        await check('card text selection does not trigger Graph Delete', async () => {
            await mount({nodes:[node('a',-90,0)]})
            const point=await fixture('point','a')
            await move(point); await press(point); await release(point)
            assert.deepEqual((await snap()).events.select.at(-1),['a'])
            await move({x:950,y:680}); await delay(270)
            await open('a'); await move(await fixture('cardPoint')); await delay(80)
            await until(async()=> (await snap()).cardGeometry?.clientHeight>0,'mounted card text')
            // This controlled selection deliberately blurs activeElement. It
            // must not be assumed harmless: assert the card is still present
            // after blur and that an actual nonempty selection was created.
            const selected=await fixture('nativeEvent','select-card-text')
            assert.ok(selected.selectedTextLength>0)
            assert.equal(selected.cards,1,'controlled activeElement.blur preserves card')
            await key('Delete','Delete')
            const current=await snap()
            assert.equal(current.cards,1)
            assert.deepEqual(current.events.delete||[],[])
            assert.equal(current.renderedNodes,1)
            assert.deepEqual(current.source.map(item=>item.id),['a'])
            observations.push({name:'selected-card-text',selectedTextLength:current.selectedTextLength,activeElement:current.activeElement,deleteEvents:current.events.delete||[]})
            await fixture('nativeEvent','clear-selection')
        })

        await check('force simulation moves source out of a stationary pointer and clears stale card', async () => {
            const source=node('a',-600,0)
            await mount({nodes:[source],physics:false,forceSettings:{gravity:60}})
            const pointer=await open('a'), before=await fixture('point','a')
            await fixture('patch',{physics:true})
            await until(async()=>{
                const next=await fixture('point','a')
                return Math.hypot(next.x-before.x,next.y-before.y)>30&&(await snap()).cards===0
            },'force source movement closes preview',5000)
            const after=await fixture('point','a')
            assert.deepEqual((await snap()).source,[source],'physics stays local')
            observations.push({name:'force-stationary-pointer',pointer,before,after})
            // Deletion is also tested while physics is enabled, without a
            // pointer move or direct call to the preview controller.
            await fixture('patch',{physics:false}); await move({x:950,y:680}); await open('a')
            await fixture('patch',{physics:true,nodes:[]})
            await noCard('deleted source with physics enabled')
            assert.equal((await snap()).renderedNodes,0)
        })

        await check('read-only Graph permits preview and prevents node drag/delete writes', async () => {
            await mount({nodes:[node('a',-90,0)],readOnly:true})
            const point=await open('a'), before=await fixture('point','a')
            await press(point)
            await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x+50,y:point.y+25,button:'left',buttons:1,pointerType:'mouse'})
            await release({x:point.x+50,y:point.y+25}); await key('Delete','Delete')
            const current=await snap(), after=await fixture('point','a')
            assert.deepEqual(after,before)
            assert.deepEqual(current.events.delete||[],[])
            assert.deepEqual(current.events.update||[],[])
            await move({x:950,y:680}); await open('a')
            assert.equal((await snap()).cards,1)
        })

        await check('touch pointer and mobile no-hover media never open preview', async () => {
            await mount({nodes:[node('a',-90,0)]})
            let point=await fixture('point','a')
            await fixture('nativeEvent','touch',point); await delay(450); await noCard('touch pointer')
            await fixture('unmount')
            await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1})
            await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:true})
            await mount({nodes:[node('a',-90,0)]})
            assert.equal((await snap()).media.hover,false)
            point=await fixture('point','a')
            await call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point.x,y:point.y}]})
            await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
            await move(point); await delay(450); await noCard('no-hover emulation')
            await fixture('unmount')
            await call('Emulation.setTouchEmulationEnabled',{enabled:false})
            await call('Emulation.clearDeviceMetricsOverride')
        })

        await check('image cache miss renders placeholder without fetching remote source', async () => {
            const image=node('image',-90,0,{contentKind:'image',content:{kind:'image',data:'https://example.invalid/remote-original.png',metadata:{assetId:'graph-cache-miss',roomId:'fixture-room',name:'Graph cache miss.png',type:'image/png',originalWidth:640,originalHeight:480}}})
            const requestStart=requests.length
            await mount({nodes:[image]}); await open('image'); await delay(200)
            const current=await snap()
            assert.match(current.cardText,/暂无缓存预览|No cached preview/)
            assert.equal(await evaluate('document.querySelectorAll(".node-hover-preview__image-frame img").length'),0)
            const remote=requests.slice(requestStart).filter(url=>/^https?:/i.test(url)&&!url.startsWith(`http://127.0.0.1:${vitePort}/`))
            assert.deepEqual(remote,[])
            observations.push({name:'image-cache-miss',placeholder:current.cardText,remoteRequests:remote})
        })

        await check('500-node raster Graph opens preview and hits dragged node at its new coordinates', async () => {
            await mount({nodes:rasterNodes(),physics:false})
            const mounted=await snap()
            assert.equal(mounted.graphNodeCount,500)
            assert.equal(mounted.rasterActive,true)
            assert.equal(mounted.renderedNodes,0,'raster graph has no per-node DOM hit layer')
            assertRasterIdle(mounted)
            const beforeGeometry=await fixture('renderedGeometry','raster-a')
            assert.equal(beforeGeometry.position.frameId,beforeGeometry.renderState.committed)
            const before=await stablePoint('raster-a')
            await open('raster-a')
            const preview=await snap(), bounds=await fixture('nodeBounds','raster-a')
            for (const dimension of ['x','y','width','height']) {
                assert.ok(Math.abs(preview.preview.bounds[dimension]-bounds[dimension])<0.1,`raster bounds ${dimension}`)
            }
            assert.deepEqual(preview.events.select||[],[],'hover does not select raster nodes')
            await press(before)
            await dragMove({x:before.x+70,y:before.y+35})
            await release({x:before.x+70,y:before.y+35})
            await noCard('raster drag clears preview')
            await move({x:5,y:5}); await delay(280)
            const after=await stablePoint('raster-a')
            const afterGeometry=await fixture('renderedGeometry','raster-a')
            assert.ok(afterGeometry.position.frameId>beforeGeometry.position.frameId,'drag commits a newer bitmap')
            assert.ok(Math.hypot(after.x-before.x,after.y-before.y)>50,'raster node actually moved')
            await move(before); await delay(430); await noCard('old raster coordinates no longer hit dragged node')
            await open('raster-a')
            const reopened=await snap(), movedBounds=await fixture('nodeBounds','raster-a')
            for (const dimension of ['x','y','width','height']) {
                assert.ok(Math.abs(reopened.preview.bounds[dimension]-movedBounds[dimension])<0.1,`dragged raster bounds ${dimension}`)
            }
            observations.push({name:'raster-hover-drag',nodeCount:500,perNodeDom:mounted.renderedNodes,before,after,beforeGeometry,afterGeometry,bounds:movedBounds,previewBounds:reopened.preview.bounds})
            await screenshot('graph-raster-preview-after-drag')
        })

        await check('500-node raster force movement clears preview under a stationary pointer', async () => {
            const nodes=rasterNodes()
            await mount({nodes,physics:false,forceSettings:{gravity:60,repulsion:20}})
            const pointer=await open('raster-a'), beforeGeometry=await fixture('renderedGeometry','raster-a')
            const before=beforeGeometry.point
            await fixture('patch',{physics:true})
            // No mouse input after enabling the production force loop. Ticks
            // must invalidate the cached raster hit and clear its stale card.
            await until(async()=>{
                const geometry=await fixture('renderedGeometry','raster-a'), after=geometry.point
                return geometry.position.frameId>beforeGeometry.position.frameId
                    &&Math.hypot(after.x-before.x,after.y-before.y)>30&&geometry.cards===0
            },'raster force invalidates stationary pointer',5000)
            const afterGeometry=await fixture('renderedGeometry','raster-a'), after=afterGeometry.point, current=await snap()
            assert.deepEqual(current.source,nodes,'force positions stay local to Graph')
            observations.push({name:'raster-force-stationary-pointer',nodeCount:500,pointer,before,after,beforeGeometry,afterGeometry,physics:current.physics,perNodeDom:current.renderedNodes})
            await fixture('patch',{physics:false})
        })

        await check('overlapping raster nodes resolve to the later drawn hit target', async () => {
            // The pointer is exactly on the first circle's centre. The later
            // circle is offset but within its hit radius, matching SVG paint
            // order rather than nearest-centre selection.
            const nodes=rasterNodes([node('raster-earlier',-600,0),node('raster-later',-590,0)])
            await mount({nodes,physics:false})
            const earlier=await fixture('point','raster-earlier'), later=await fixture('point','raster-later')
            await move(earlier)
            await until(async()=>(await snap()).preview.nodeId==='raster-later','later painted raster node preview',5000)
            assert.equal((await snap()).renderedNodes,0)
            await press(earlier); await release(earlier)
            assert.deepEqual((await snap()).events.select.at(-1),['raster-later'],'pointer selection follows hover hit order')
            observations.push({name:'raster-overlap-paint-order',earlier,later,selected:(await snap()).events.select.at(-1)})
        })

        await check('raster listbox keyboard browses without selecting and supports Enter and Shift F10', async () => {
            await mount({nodes:rasterNodes(),physics:false})
            await key('Tab','Tab')
            await until(async()=>(await snap()).keyboard.focused,'keyboard Tab focuses raster listbox',3000)
            let current=await snap()
            assert.equal(current.keyboard.role,'listbox'); assert.equal(current.keyboard.tabIndex,'0')
            assert.deepEqual(current.keyboard.option,{role:'option',label:'Graph raster-a',selected:'false',position:1,count:500})
            await key('ArrowRight','ArrowRight')
            current=await snap()
            assert.equal(current.keyboard.option.position,2); assert.equal(current.keyboard.option.label,'Graph raster-fill-0')
            await key('End','End'); current=await snap()
            assert.equal(current.keyboard.option.position,500)
            assert.equal(current.keyboard.option.label,'Graph raster-fill-498')
            await key('Home','Home'); current=await snap()
            assert.equal(current.keyboard.option.position,1)
            assert.deepEqual(current.events.select||[],[],'Arrow/Home/End only browse')
            await key('Enter','Enter'); current=await snap()
            assert.deepEqual(current.events.select.at(-1),['raster-a']); assert.equal(current.keyboard.option.selected,'true')
            await key('ArrowDown','ArrowDown'); current=await snap()
            assert.equal(current.keyboard.option.position,2)
            assert.deepEqual(current.events.select.at(-1),['raster-a'],'browse preserves current selection')
            await key('F10','F10',8)
            await until(async()=>Boolean((await snap()).contextMenu),'keyboard context menu',3000)
            current=await snap()
            assert.deepEqual(current.events.select.at(-1),['raster-fill-0'])
            assert.match(current.contextMenu,/打开|Open/)
            observations.push({name:'raster-keyboard-listbox',keyboard:current.keyboard,selectionEvents:current.events.select,contextMenu:current.contextMenu})
            await screenshot('graph-raster-keyboard-menu')
            await key('Escape','Escape')
        })

        await check('paused raster Graph repaints theme filter node and font sizes labels links and group colors', async () => {
            const nodes=rasterNodes([
                node('paused-a',-600,-100,{color:undefined,group:'paused-group'}),
                node('paused-b',-180,100,{color:undefined,group:'paused-group'}),
            ])
            const config={nodes,physics:false,links:[{id:'paused-link',sourceId:'paused-a',targetId:'paused-b',relationKind:'parent-child'}],
                groupColors:{'paused-group':'#15a65b'},viewSettings:{showLabels:true,showLinks:true}}
            await mount(config)
            assertRasterIdle(await snap(),'main')
            await fixture('captureRasterReference','paused:baseline')
            const recordMain=async(name,patchValue)=>{
                await fixture('patch',patchValue)
                await fixture('captureRasterReference',`paused:${name}`)
            }
            await recordMain('dark-theme',{theme:'dark'})
            await recordMain('light-theme',{theme:'light'})
            await recordMain('filter-dims-nodes',{viewSettings:{filterText:'no-matching-graph-node'}})
            await recordMain('clear-filter',{viewSettings:{filterText:''}})
            await recordMain('larger-node-size',{viewSettings:{nodeScale:1.7}})
            await recordMain('larger-font-size',{viewSettings:{fontScale:1.3}})
            await recordMain('hide-labels',{viewSettings:{showLabels:false}})
            await recordMain('hide-links',{viewSettings:{showLinks:false}})
            await recordMain('show-links',{viewSettings:{showLinks:true}})
            await recordMain('thicker-links',{viewSettings:{linkWidth:3}})
            await recordMain('group-colors',{groupColors:{'paused-group':'#ee4a3d'}})
            await mount(config)
            assertRasterIdle(await snap())
            const compare=async(name)=>{
                const difference=await fixture('compareRasterReference',`paused:${name}`)
                assert.equal(difference.equal,true,`repeat main paused ${name}: ${JSON.stringify(difference)}`)
            }
            await compare('baseline')
            const steps=[]
            const repaint=async(name,patchValue,verify)=>{
                const before=await fixture('rasterPixels')
                await fixture('patch',patchValue)
                assertRasterIdle(await snap())
                const after=await fixture('rasterPixels')
                assert.notEqual(after.checksum,before.checksum,`paused raster repaint ${name}`)
                assert.equal((await snap()).physics,false,`${name} keeps simulation paused`)
                assert.equal((await snap()).renderedNodes,0)
                verify?.(before,after)
                await compare(name)
                steps.push({name,before,after})
            }
            // The pixels must stay still before changing a setting. Checking
            // the resulting bitmap avoids assertions tied to draw scheduling.
            const baseline=await fixture('rasterPixels'); await settle()
            assert.deepEqual(await fixture('rasterPixels'),baseline,'paused raster starts with stable pixels')
            await repaint('dark-theme',{theme:'dark'})
            await repaint('light-theme',{theme:'light'})
            await repaint('filter-dims-nodes',{viewSettings:{filterText:'no-matching-graph-node'}},
                (before,after)=>assert.ok(after.alphaSum<before.alphaSum,'filter visibly dims graph'))
            await repaint('clear-filter',{viewSettings:{filterText:''}})
            await repaint('larger-node-size',{viewSettings:{nodeScale:1.7}},
                (before,after)=>assert.ok(after.alphaSum>before.alphaSum,'larger nodes cover more pixels'))
            await repaint('larger-font-size',{viewSettings:{fontScale:1.3}})
            await repaint('hide-labels',{viewSettings:{showLabels:false}},
                (before,after)=>assert.ok(after.coloredPixels<before.coloredPixels,'hidden labels remove painted pixels'))
            await repaint('hide-links',{viewSettings:{showLinks:false}},
                (before,after)=>assert.ok(after.coloredPixels<before.coloredPixels,'hidden relation removes painted pixels'))
            await repaint('show-links',{viewSettings:{showLinks:true}})
            await repaint('thicker-links',{viewSettings:{linkWidth:3}},
                (before,after)=>assert.ok(after.alphaSum>before.alphaSum,'thicker relation covers more pixels'))
            await repaint('group-colors',{groupColors:{'paused-group':'#ee4a3d'}})
            const oldSteps=historical?.observations.find(item=>item.name==='paused-raster-repaints')?.steps
            const runtime=await call('Browser.getVersion')
            const historicalComparable=Boolean(oldSteps&&historical.componentSha256['src/features/mindmap/MindmapCanvas.vue']==='bacb488be28dd497dce62e13cab6cb2786f77f1f992d65d8d5044814a029247c'
                &&historical.runtime.product===runtime.product)
            if(historicalComparable) {
                assert.deepEqual(baseline,oldSteps[0].before,'same-runtime historical paused baseline')
                for(const step of steps) assert.deepEqual(step.after,oldSteps.find(item=>item.name===step.name).after,`historical paused ${step.name}`)
            }
            observations.push({name:'paused-raster-repaints',physics:false,nodeCount:500,steps,comparison:'remount repeatability on the same main renderer',
                historicalComparison:{available:Boolean(oldSteps),compared:historicalComparable,path:historicalPath}})
            await screenshot('graph-raster-paused-settings')
            await fixture('clearRasterReferences')
        })

        await check('main renderer coalesces held animation-frame updates into the latest bitmap', async () => {
            const nodes=rasterNodes([
                node('queue-a',-600,-120,{color:undefined,group:'queue-group'}),
                node('queue-b',-180,120,{color:undefined,group:'queue-group'}),
            ])
            const config={nodes,physics:false,links:[
                {id:'queue-link',sourceId:'queue-a',targetId:'queue-b',relationKind:'parent-child'},
            ],groupColors:{'queue-group':'#1ca877'}}
            const initial={viewSettings:{fontScale:1.1}}
            const updates=[
                {scale:0.7,viewSettings:{filterText:'Graph queue-a',nodeScale:1.2}},
                {scale:1.1,theme:'dark',viewSettings:{fontScale:1.35,showLinks:false}},
                {scale:0.85,viewSettings:{filterText:'',nodeScale:1.55,showLinks:true,linkWidth:2.5},
                    groupColors:{'queue-group':'#ee6a43'}},
            ]
            await mount(config)
            await fixture('patch',initial)
            for(const update of updates) await fixture('patch',update)
            assertRasterIdle(await snap())
            const expected=await snap()
            await fixture('captureRasterReference','raf-final')

            await mount(config); assertRasterIdle(await snap())
            const before=await snap()
            await fixture('holdAnimationFrames')
            await fixture('patch',initial,false)
            const stages=[]
            for(const update of updates) {
                await fixture('patch',update,false)
                stages.push(await snap())
            }
            const held=await fixture('animationFrameStats')
            assert.ok(held.held>0,'fixture captured the renderer RAF')
            assert.ok(held.queued>0,'at least one main draw is queued')
            for(const current of stages) {
                assert.equal(current.rasterRenderState.committed,before.rasterRenderState.committed,
                    'visible frame remains unchanged until the held RAF is released')
                assert.equal(current.rasterRenderState.mode,'main')
            }
            await fixture('releaseAnimationFrames')
            await fixture('waitForRasterIdle')
            const final=await snap(); assertRasterIdle(final)
            assert.deepEqual(final.viewport,expected.viewport,'latest camera reaches the presented state')
            const difference=await fixture('compareRasterReference','raf-final')
            assert.equal(difference.equal,true,`latest coalesced main pixels: ${JSON.stringify(difference)}`)
            const geometry=await fixture('renderedGeometry','queue-a')
            assert.equal(geometry.position.frameId,final.rasterRenderState.committed,'hit geometry follows the current bitmap')
            observations.push({name:'main-latest-raf-frame',held,before:before.rasterRenderState,
                final:final.rasterRenderState,difference,geometry})
            await fixture('clearRasterReferences')
        })

        await check('production raster threshold rejects queued stale RAF and reenters the main renderer', async () => {
            const threshold=await fixture('rasterNodeThreshold')
            assert.ok(Number.isInteger(threshold)&&threshold>=2&&threshold<=500,'threshold comes from the production renderer')
            const full=rasterNodes().slice(0,threshold), small=full.slice(0,threshold-1)
            await mount({nodes:small,physics:false})
            let current=await snap()
            assert.equal(current.renderedNodes,threshold-1); assert.equal(current.rasterVisible,false)
            await fixture('patch',{nodes:full})
            current=await snap(); assertRasterIdle(current)
            assert.equal(current.renderedNodes,0)
            const committed=current.rasterRenderState.committed
            await fixture('holdAnimationFrames')
            await fixture('patch',{viewSettings:{fontScale:1.25}},false)
            const pending=await fixture('animationFrameStats')
            assert.ok(pending.held>0,'settings change queued a draw RAF')
            await fixture('patch',{nodes:small},false)
            const svg=await snap()
            assert.equal(svg.rasterActive,false); assert.equal(svg.rasterVisible,false)
            assert.equal(svg.renderedNodes,threshold-1)
            assert.equal(await fixture('renderedPosition','raster-a'),null,'SVG exposes no stale raster position')
            await fixture('releaseAnimationFrames')
            await fixture('settle')
            const late=await snap()
            assert.equal(late.rasterRenderState.committed,committed,'queued draw cannot commit after switching to SVG')
            assert.equal(late.rasterVisible,false); assert.equal(late.renderedNodes,threshold-1)
            await fixture('patch',{nodes:full,theme:'dark',viewSettings:{fontScale:1.1}})
            const reentered=await snap(); assertRasterIdle(reentered)
            assert.equal(reentered.renderedNodes,0)
            const geometry=await fixture('renderedGeometry','raster-a')
            assert.equal(geometry.position.frameId,reentered.rasterRenderState.committed)
            await open('raster-a')
            assert.equal((await snap()).preview.nodeId,'raster-a')
            observations.push({name:'main-svg-raster-transitions',threshold,svgNodeCount:small.length,rasterNodeCount:full.length,held:pending,svg:svg.rasterRenderState,
                late:late.rasterRenderState,reentered:reentered.rasterRenderState})
            await fixture('holdAnimationFrames')
            await fixture('patch',{viewSettings:{fontScale:1.35}},false)
            assert.ok((await fixture('animationFrameStats')).queued>0,'unmount starts with a pending draw')
            const disposed=await fixture('unmount')
            assert.equal(disposed.afterProductUnmount.queued,0,'product unmount cancels its queued draw before fixture cleanup')
            assert.ok(disposed.afterProductUnmount.canceled>disposed.before.canceled,'product disposal cancels pending callback')
            assert.equal((await fixture('releaseAnimationFrames')).queued,0,'releasing after disposal has no callbacks')
            observations.push({name:'main-raster-unmount-queued-raf',disposed})
        })

        await check('500-node group drag applies one shared delta to every selected node', async () => {
            const subjects=[node('group-a',-600,-100),node('group-b',-600,0),node('group-c',-600,100)]
            const nodes=rasterNodes(subjects)
            await mount({nodes,physics:false})
            const ids=subjects.map(item=>item.id)
            for(let index=0;index<ids.length;index++) {
                const point=await fixture('point',ids[index])
                await press(point,'left',index===0?0:8); await release(point,'left',index===0?0:8)
            }
            let current=await snap()
            assert.deepEqual(current.events.select.at(-1),ids,'three nodes are selected before drag')
            await fixture('waitForRasterIdle')
            current=await snap(); assertRasterIdle(current)
            const origin=Object.fromEntries(await Promise.all(ids.map(async id=>[id,await fixture('nodePosition',id)])))
            const outsiderOrigin=await fixture('nodePosition','raster-fill-10')
            const viewport=current.viewport
            await fixture('startRasterDrawCapture',ids)
            const start=await fixture('point','group-a')
            const delta={x:70,y:35}, worldDelta={x:delta.x/viewport.scale,y:delta.y/viewport.scale}
            let samples=[]
            try {
                await press(start,'left',8)
                await dragMove({x:start.x+delta.x,y:start.y+delta.y,modifiers:0})
                await release({x:start.x+delta.x,y:start.y+delta.y})
                await move({x:5,y:5}); await fixture('waitForRasterIdle')
                current=await snap()
            } finally {
                samples=await fixture('stopRasterDrawCapture')
            }
            assert.ok(samples.length>0,'captured at least one main Canvas draw')
            assert.deepEqual(current.events.select.at(-1),ids,'releasing Shift after pointerdown preserves the drag group')
            let observedMovement=false
            for(const sample of samples) {
                const offsets=ids.map(id=>({x:sample.positions[id].x-origin[id].x,y:sample.positions[id].y-origin[id].y}))
                for(const offset of offsets) {
                    assert.ok(Math.abs(offset.x-offsets[0].x)<0.01&&Math.abs(offset.y-offsets[0].y)<0.01,
                        `all group members move atomically in one draw: ${JSON.stringify(offsets)}`)
                }
                if(Math.hypot(offsets[0].x,offsets[0].y)>0.01) observedMovement=true
            }
            assert.ok(observedMovement,'at least one draw observes nonzero group movement')
            for(const id of ids) {
                const position=await fixture('renderedPosition',id)
                assert.ok(Math.abs(position.x-origin[id].x-worldDelta.x)<0.2,`${id} final x uses shared world delta`)
                assert.ok(Math.abs(position.y-origin[id].y-worldDelta.y)<0.2,`${id} final y uses shared world delta`)
            }
            const outsider=await fixture('nodePosition','raster-fill-10')
            assert.deepEqual(outsider,outsiderOrigin,'unselected node does not move')
            assert.deepEqual(current.source,nodes,'drag changes runtime positions only, not source content')
            observations.push({name:'raster-group-drag',ids,origin,worldDelta,samples:samples.length,
                positions:Object.fromEntries(await Promise.all(ids.map(async id=>[id,await fixture('renderedPosition',id)])))})
        })

        await check('same-backing CSS and DPR resize preserves raster painting hover and drag alignment', async () => {
            let captureActive=false, framesHeld=false
            try {
                await call('Emulation.setDeviceMetricsOverride',{width:2100,height:1500,deviceScaleFactor:1,mobile:false})
                await mount({nodes:rasterNodes(),physics:false,width:920,height:650})
                const before=await fixture('rasterSurfaceGeometry')
                assert.deepEqual(before.backing,{width:920,height:650})
                const assertSurface=(surface,width,height,ratio) => {
                    assert.equal(surface.ratio,ratio,'actual device pixel ratio')
                    assert.deepEqual(surface.backing,before.backing,'CSS × DPR keeps the original backing dimensions')
                    assert.equal(surface.svg.width,width); assert.equal(surface.svg.height,height)
                    for(const dimension of ['x','y','width','height']) {
                        assert.ok(Math.abs(surface.canvas[dimension]-surface.svg[dimension])<0.1,
                            `raster and SVG share CSS ${dimension}: ${JSON.stringify(surface)}`)
                    }
                }
                assertSurface(before,920,650,1)
                await fixture('startRasterSizeCapture'); captureActive=true
                await fixture('holdAnimationFrames'); framesHeld=true
                // No settle between these two changes: an intermediate DPR-only
                // bitmap allocation would conceal the stale inline CSS bug.
                await call('Emulation.setDeviceMetricsOverride',{width:2100,height:1500,deviceScaleFactor:0.5,mobile:false})
                await fixture('resizeHost',1840,1300)
                assert.deepEqual((await fixture('rasterSurfaceGeometry')).backing,before.backing,
                    'held drawing does not reallocate an intermediate backing')
                await fixture('releaseAnimationFrames'); framesHeld=false
                await fixture('waitForRasterIdle')
                const capture=await fixture('stopRasterSizeCapture'); captureActive=false
                assert.equal(capture.sameCanvas,true,'resize keeps the same mounted raster surface')
                assert.deepEqual(capture.writes,[],'equal backing resize performs no width or height allocation')
                assertSurface(capture.surface,1840,1300,0.5)
                assertRasterIdle(await snap())
                const paintedBefore=await fixture('rasterPixelAtNode','raster-a')
                assert.ok(paintedBefore.coloredPixels>=9,'predicted painted node center has nontransparent raster pixels')
                const start=await open('raster-a'), initialGeometry=await fixture('renderedGeometry','raster-a')
                const current=await snap()
                for(const dimension of ['x','y','width','height']) {
                    assert.ok(Math.abs(current.preview.bounds[dimension]-initialGeometry.bounds[dimension])<0.1,
                        `resized hover preview ${dimension} follows the committed bitmap`)
                }
                const worldBefore=await fixture('nodePosition','raster-a'), scale=current.viewport.scale
                const delta={x:90,y:45}
                await press(start)
                await dragMove({x:start.x+delta.x,y:start.y+delta.y})
                await release({x:start.x+delta.x,y:start.y+delta.y})
                await move({x:5,y:5}); await fixture('waitForRasterIdle')
                const worldAfter=await fixture('nodePosition','raster-a'), after=await stablePoint('raster-a')
                assert.ok(Math.abs(after.x-start.x-delta.x)<0.2,'resized painted node follows horizontal pointer drag')
                assert.ok(Math.abs(after.y-start.y-delta.y)<0.2,'resized painted node follows vertical pointer drag')
                assert.ok(Math.abs(worldAfter.x-worldBefore.x-delta.x/scale)<0.2,'resized drag uses the committed camera x')
                assert.ok(Math.abs(worldAfter.y-worldBefore.y-delta.y/scale)<0.2,'resized drag uses the committed camera y')
                await move(start); await delay(430); await noCard('old coordinates no longer hit the resized dragged node')
                await open('raster-a')
                const paintedAfter=await fixture('rasterPixelAtNode','raster-a')
                assert.ok(paintedAfter.coloredPixels>=9,'dragged node remains painted at the hit-tested position')
                assertSurface(await fixture('rasterSurfaceGeometry'),1840,1300,0.5)
                observations.push({name:'raster-same-backing-css-dpr-resize',before,capture,start,after,delta,
                    worldBefore,worldAfter,paintedBefore,paintedAfter,geometry:await fixture('renderedGeometry','raster-a')})
                await screenshot('graph-raster-css-dpr-resize')
            } finally {
                if(framesHeld) await fixture('releaseAnimationFrames')
                if(captureActive) await fixture('stopRasterSizeCapture')
                await fixture('unmount')
                await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false})
            }
        })

        await check('no remote requests or uncaught renderer exceptions', async () => {
            assert.deepEqual(exceptions,[])
            assert.deepEqual(requests.filter(url=>/^https?:/i.test(url)&&!url.startsWith(`http://127.0.0.1:${vitePort}/`)),[])
        })

        const result={passed:true,measuredAt:new Date().toISOString(),tests:results,observations,
            componentSha256:Object.fromEntries(['src/features/mindmap/MindmapCanvas.vue','src/features/mindmap/rasterGraphRenderer.ts','src/features/mindmap/ForceDirectedEngine.ts','src/features/mindmap/useForceMindmap.ts','src/views/CanvasView.vue','src/components/canvas/NodeHoverPreview.vue','src/utils/nodeHoverPreview.ts','src/composables/useCanvasHoverPreview.ts','scripts/validate-graph-hover-preview-fixture.ts','scripts/validate-graph-hover-preview-browser.cjs'].map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),
            runtime:await call('Browser.getVersion'),exceptions,
            limitations:['Isolated real production MindmapCanvas and NodeHoverPreview fixture; no CanvasView room/Yjs/backend connection.','Pointer, wheel and key tests use CDP input. Blur/visibility are explicitly dispatched page events.','Repeated main-renderer pixel comparisons establish deterministic repainting, not an independent proof of the drawing algorithm.','Historical paused bitmap summaries are checked only when the local baseline exists and the Chromium product matches.','Hidden software-rendered Electron validates correctness only, not visible development-window performance.','No packaged desktop application or native OS window input validation.']}
        fs.writeFileSync(path.join(runDir,'result.json'),JSON.stringify(result,null,2))
        console.log(`Graph hover preview: ${results.length} groups passed. Evidence: ${runDir}`)
    } catch(error) {
        if(call){ try { const shot=await call('Page.captureScreenshot',{format:'png'}); fs.writeFileSync(path.join(runDir,'failure.png'),Buffer.from(shot.data,'base64')) } catch {}
            try { fs.writeFileSync(path.join(runDir,'last-state.json'),JSON.stringify(await evaluate('window.__graphHoverFixture?.snapshot()'),null,2)) } catch {} }
        fs.writeFileSync(path.join(runDir,'failure.json'),JSON.stringify({error:String(error.stack||error),tests:results,observations,exceptions},null,2))
        throw error
    } finally { socket?.close();terminate(electron);terminate(vite);fs.closeSync(output) }
}
main().then(()=>process.exit(0)).catch(error=>{console.error(error);console.error(`Evidence: ${runDir}`);process.exit(1)})


