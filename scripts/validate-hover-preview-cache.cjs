// Runs the production cache-only API against Chromium's real IndexedDB in an isolated profile.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')

const webRoot = path.resolve(__dirname, '..')
const evidenceDir = path.join(webRoot, '.cache/hover-card-integration/cache-browser')
const WebSocket = createRequire(path.resolve(webRoot, '../server/package.json'))('ws')
const electronExecutable = process.argv[2] || require('electron')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

async function until(operation, label, timeout = 30000) {
    const start = Date.now()
    while (Date.now() - start < timeout) {
        try { const value = await operation(); if (value) return value } catch { /* Loading. */ }
        await pause(100)
    }
    throw new Error(`Timed out: ${label}`)
}

async function freePort() {
    const probe = net.createServer()
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
    const port = probe.address().port
    await new Promise(resolve => probe.close(resolve))
    return port
}

function stop(child) {
    if (!child?.pid || child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else child.kill('SIGTERM')
}

class Cdp {
    constructor(socket) {
        this.socket = socket
        this.pending = new Map()
        this.id = 0
        socket.on('message', message => {
            const data = JSON.parse(message)
            const pending = this.pending.get(data.id)
            if (!pending) return
            this.pending.delete(data.id)
            data.error ? pending.reject(new Error(data.error.message)) : pending.resolve(data.result)
        })
    }
    call(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = ++this.id
            const timeout = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout: ${method}`)) }, 30000)
            this.pending.set(id, {
                resolve: value => { clearTimeout(timeout); resolve(value) },
                reject: error => { clearTimeout(timeout); reject(error) }
            })
            this.socket.send(JSON.stringify({ id, method, params }))
        })
    }
    async evaluate(expression) {
        const result = await this.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
        return result.result.value
    }
}

async function main() {
    fs.mkdirSync(evidenceDir, { recursive: true })
    const vitePort = await freePort()
    const debugPort = await freePort()
    const runtimeLog = fs.openSync(path.join(evidenceDir, 'runtime.log'), 'w')
    const viteSource = `import {createServer} from 'vite';import path from 'node:path';
        const fixture={name:'hover-cache-fixture',configureServer(server){server.middlewares.use('/__hover_cache',(_request,response)=>{response.setHeader('Content-Type','text/html');response.end('<!doctype html><html><body></body></html>')})}};
        const server=await createServer({configFile:false,cacheDir:${JSON.stringify(require('./test-support/test-runtime.cjs').temporaryDirectory('vite'))},plugins:[fixture],resolve:{alias:{'@':path.resolve('src')}},server:{host:'127.0.0.1',port:${vitePort},strictPort:true}});await server.listen();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], {
        cwd: webRoot, env: { ...process.env, BROWSER: 'none' }, stdio: ['ignore', runtimeLog, runtimeLog], windowsHide: true
    })
    let electron
    let cdp
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/src/services/imageCache.ts`)).ok, 'Vite cache module')
        const electronMain = path.join(evidenceDir, 'electron-test.cjs')
        fs.writeFileSync(electronMain, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(()=>{const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__hover_cache')});app.on('window-all-closed',()=>app.quit());`)
        const electronEnv = { ...process.env }
        delete electronEnv.ELECTRON_RUN_AS_NODE
        electron = spawn(electronExecutable, [electronMain, `--user-data-dir=${require('./test-support/test-runtime.cjs').temporaryDirectory('profile')}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu'], {
            cwd: webRoot, env: electronEnv, stdio: ['ignore', runtimeLog, runtimeLog], windowsHide: true
        })
        const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'Electron renderer')
        const socket = new WebSocket(target.webSocketDebuggerUrl)
        await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
        cdp = new Cdp(socket)
        await cdp.call('Runtime.enable')
        await until(() => cdp.evaluate('location.pathname === "/__hover_cache" && document.readyState === "complete"'), 'isolated test page')
        const result = await cdp.evaluate(`(async () => {
            const {ImageCacheService}=await import('/src/services/imageCache.ts?hover-cache-validation=1')
            const cases=[]
            const assert=(value,label)=>{if(!value)throw new Error(label)}
            const check=async(name,run)=>{await run();cases.push({name,passed:true})}
            const scope={serverUrl:'https://cache-fixture.example',userId:'fixture-user',roomId:'fixture-room',assetId:'fixture-asset'}
            const service=new ImageCacheService({maxAgeMs:10000})
            await service.clear()
            const blob=new Blob(['fixture-preview'],{type:'image/webp'})
            const original=new Blob(['fixture-original'],{type:'image/png'})
            const seed=async(overrides={},value=blob)=>service.getOrFetch({...scope,version:'v1',variant:'preview',...overrides,fetchBlob:async()=>value})
            const lookup=(overrides={})=>service.getCached({...scope,version:'v1',variant:'preview',...overrides})
            const open=()=>new Promise((resolve,reject)=>{const request=indexedDB.open('constella-image-cache',1);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})
            const records=async()=>{const db=await open();try{return await new Promise((resolve,reject)=>{const request=db.transaction('images','readonly').objectStore('images').getAll();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}finally{db.close()}}
            const update=async(key,changes)=>{const db=await open();try{await new Promise((resolve,reject)=>{const transaction=db.transaction('images','readwrite');const store=transaction.objectStore('images');const request=store.get(key);request.onsuccess=()=>store.put({...request.result,...changes});transaction.oncomplete=resolve;transaction.onerror=()=>reject(transaction.error)})}finally{db.close()}}
            const nativeFetch=window.fetch
            const nativeSend=XMLHttpRequest.prototype.send
            let fetchCalls=0,xhrCalls=0
            window.fetch=()=>{fetchCalls++;throw new Error('No fetch permitted during cache-only test')}
            XMLHttpRequest.prototype.send=function(){xhrCalls++;throw new Error('No XHR permitted during cache-only test')}
            try {
                await check('preview hit and cache-only miss use real IndexedDB without network',async()=>{
                    await seed()
                    assert(await (await lookup()).text()==='fixture-preview','preview blob missing')
                    assert(await lookup({assetId:'missing'})===null,'cache miss must be null')
                    assert(fetchCalls===0&&xhrCalls===0,'lookup made a network request')
                })
                await check('server user room asset version and variant are isolated',async()=>{
                    for(const overrides of [{serverUrl:'https://other.example'},{userId:'other-user'},{roomId:'other-room'},{assetId:'other-asset'},{version:'v2'},{variant:'original'}]){
                        assert(await lookup(overrides)===null,'cross scope lookup leaked: '+JSON.stringify(overrides))
                    }
                    assert(await lookup({serverUrl:'https://CACHE-fixture.example/'}) instanceof Blob,'normal server spelling should hit')
                })
                await check('an original-only entry is never used as hover preview',async()=>{
                    await seed({assetId:'original-only',variant:'original'},original)
                    assert(await lookup({assetId:'original-only'})===null,'preview read fell back to original')
                    assert(await (await lookup({assetId:'original-only',variant:'original'})).text()==='fixture-original','explicit original not stored')
                })
                await check('passive reads do not refresh LRU or mutate the database',async()=>{
                    const before=(await records()).map(entry=>[entry.key,entry.lastAccess,entry.createdAt,entry.size])
                    await lookup();await lookup()
                    const after=(await records()).map(entry=>[entry.key,entry.lastAccess,entry.createdAt,entry.size])
                    assert(JSON.stringify(before)===JSON.stringify(after),'cache-only changed stored metadata')
                })
                await check('expired and malformed entries yield placeholders',async()=>{
                    const entry=(await records()).find(item=>item.assetId===scope.assetId)
                    await update(entry.key,{lastAccess:Date.now()-10001})
                    assert(await lookup()===null,'expired entry returned')
                    await update(entry.key,{lastAccess:Date.now(),version:'wrong'})
                    assert(await lookup()===null,'version mismatch returned')
                    await update(entry.key,{version:'v1',userId:'wrong-user'})
                    assert(await lookup()===null,'stored scope mismatch returned')
                    await update(entry.key,{userId:scope.userId,blob:'not a Blob'})
                    assert(await lookup()===null,'malformed blob returned')
                    await update(entry.key,{blob,lastAccess:NaN})
                    assert(await lookup()===null,'malformed access timestamp returned')
                    await update(entry.key,{lastAccess:Date.now()})
                })
                await check('a clear queued before lookup removes data before lookup resolves',async()=>{
                    const clearing=service.clear(scope)
                    const read=lookup()
                    await clearing
                    assert(await read===null,'queued clear returned old entry')
                    assert(await lookup()===null,'cleared entry remains available')
                    await seed()
                })
                await check('a clear during a real IDB read invalidates its generation',async()=>{
                    const nativeGet=IDBObjectStore.prototype.get
                    let clearPromise
                    IDBObjectStore.prototype.get=function(...args){
                        const request=nativeGet.apply(this,args)
                        if(this.name==='images')request.addEventListener('success',()=>{if(!clearPromise)clearPromise=service.clear(scope)},{once:true})
                        return request
                    }
                    try{assert(await lookup()===null,'in-flight clear leaked blob');assert(clearPromise,'clear did not run');await clearPromise}
                    finally{IDBObjectStore.prototype.get=nativeGet}
                    assert(await lookup()===null,'entry survived clear')
                    await seed()
                })
                await check('catalogue revocation during a real IDB read invalidates the result',async()=>{
                    const nativeGet=IDBObjectStore.prototype.get
                    let retaining
                    IDBObjectStore.prototype.get=function(...args){
                        const request=nativeGet.apply(this,args)
                        if(this.name==='images')request.addEventListener('success',()=>{if(!retaining)retaining=service.retainRoomAssets(scope,[])},{once:true})
                        return request
                    }
                    try{assert(await lookup()===null,'catalogue revocation leaked blob');assert(retaining,'catalogue callback did not run');await retaining}
                    finally{IDBObjectStore.prototype.get=nativeGet}
                    assert(await lookup()===null,'unlisted asset returned')
                    await service.retainRoomAssets(scope,[scope.assetId])
                    await seed()
                })
                await check('a download finishing after clear cannot repopulate hover cache',async()=>{
                    await service.retainRoomAssets(scope,[scope.assetId,'pending'])
                    let release,started
                    const begun=new Promise(resolve=>started=resolve)
                    const blocked=new Promise(resolve=>release=resolve)
                    const downloading=service.getOrFetch({...scope,assetId:'pending',version:'v1',variant:'preview',fetchBlob:()=>{started();return blocked}})
                    await begun
                    await service.clear({userId:scope.userId})
                    release(blob);await downloading
                    assert(await lookup({assetId:'pending'})===null,'stale download repopulated cache')
                })
                await check('separate server user and room entries do not collide',async()=>{
                    // Use another instance with no revoked catalogue to seed all independent scopes.
                    const independent=new ImageCacheService()
                    const entries=[scope,{...scope,userId:'user-two'},{...scope,roomId:'room-two'},{...scope,serverUrl:'https://server-two.example'}]
                    for(let index=0;index<entries.length;index++)await independent.getOrFetch({...entries[index],version:'scope-v1',variant:'preview',fetchBlob:async()=>new Blob(['scope-'+index],{type:'image/webp'})})
                    for(let index=0;index<entries.length;index++)assert(await (await independent.getCached({...entries[index],version:'scope-v1',variant:'preview'})).text()==='scope-'+index,'independent scope collision')
                    await independent.clear()
                })
                assert(fetchCalls===0&&xhrCalls===0,'cache tests generated network requests')
                return {passed:true,cases,fetchCalls,xhrCalls,userAgent:navigator.userAgent,realIndexedDB:true}
            } finally {window.fetch=nativeFetch;XMLHttpRequest.prototype.send=nativeSend;await service.clear()}
        })()`)
        assert.equal(result.passed, true)
        const files = ['src/services/imageCache.ts', 'scripts/validate-hover-preview-cache.cjs']
        const report = {
            timestamp: new Date().toISOString(), ...result,
            scope: 'Production ImageCacheService in hidden Electron Chromium; real IndexedDB; fixture server/user/room/blob; no actual backend or user profile',
            hashes: Object.fromEntries(files.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(webRoot, file))).digest('hex')]))
        }
        fs.writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify(report, null, 2)}\n`)
        console.log(`${result.cases.length} real Chromium hover-cache cases passed; fetch=${result.fetchCalls}, XHR=${result.xhrCalls}.`)
    } catch (error) {
        fs.writeFileSync(path.join(evidenceDir, 'result.json'), `${JSON.stringify({ timestamp: new Date().toISOString(), passed: false, error: error.stack }, null, 2)}\n`)
        throw error
    } finally {
        if (cdp) {
            try { await cdp.call('Browser.close') } catch { /* Process cleanup below. */ }
            cdp.socket.close()
        }
        stop(electron)
        stop(vite)
        fs.closeSync(runtimeLog)
    }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
