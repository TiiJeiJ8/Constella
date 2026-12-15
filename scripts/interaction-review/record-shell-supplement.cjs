// Serial supplementary recordings against a source-identified production build.
// Fault fixtures are named per scenario; CDP input does not establish OS input.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto')
const {spawnTestProcess:spawn,temporaryDirectory}=require('../test-support/test-runtime.cjs'),{createRequire}=require('node:module')
const {CDP,Recorder,connect,port,until,sleep,base,deliver,runtime,workspace,write,stop,seedNodes,context}=require('./common.cjs')
const {captureSources,sourceDifferences,verifyBuild}=require('../test-support/source-manifest.cjs')
const requireServer=createRequire(path.join(workspace,'server/package.json')),WebSocket=requireServer('ws')
const catalog=fs.readFileSync(path.join(deliver,'catalog-shell.md'),'utf8')
const rows=new Map([...catalog.matchAll(/^\| (SHELL-\d+) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \|$/gm)].map(m=>[m[1],{title:m[2],expected:m[3],source:[...m[6].matchAll(/`([^`]+)`/g)].map(x=>x[1]),version:m[5].includes('1.5.0')?'v1.5.0':'existing'}]))
const ok=(value,message)=>{if(!value)throw Error('OBSERVED ASSERTION: '+message);return value}
const exists=(c,s,ms=20000)=>until(()=>c.exists(s),s,ms)
const gone=(c,s,ms=20000)=>until(async()=>!await c.exists(s),'gone '+s,ms)
const prop=(c,s,k)=>c.eval(`document.querySelector(${JSON.stringify(s)})?.[${JSON.stringify(k)}]`)
const text=(c,s)=>c.eval(`document.querySelector(${JSON.stringify(s)})?.textContent?.trim()||''`)
const shown=(c,s)=>c.eval(`(()=>{const e=document.querySelector(${JSON.stringify(s)}),r=e?.getBoundingClientRect();return !!(r?.width&&r?.height)&&getComputedStyle(e).visibility!=='hidden'})()`)
async function prepare(c){
    const fill=c.fill.bind(c),click=c.click.bind(c)
    c.click=async(...args)=>{await c.call('Page.bringToFront');await click(...args);await sleep(70)}
    c.fill=async(s,v)=>{for(let n=0;n<3;n++){await fill(s,v);if(String(await prop(c,s,'value'))===String(v))return;await sleep(80)}throw Error('HARNESS: input readback '+s)}
}
async function record(app,r,id,action,options={}){
    const occurrence=r.entries.filter(e=>e.id===id).length+1,captureId=occurrence===1?id:`${id}-${String(occurrence).padStart(2,'0')}`
    const row=rows.get(id),entry=await r.step(captureId,options.title||row.title,action,options.expected||row.expected,{
        ...row,verification:'asserted',platform:'electron',role:options.role||'synthetic owner',
        input:'Trusted CDP pointer/keyboard; explicitly labelled external fault/clock preparation; no OS input',
        environment:'Unchanged production HTTP renderer + real Electron main/preload + isolated backend/profile; not installer/file: acceptance',
        coverage:'Only the executed steps and independent assertions; unexecuted subbranches are not implied passed.',...options
    })
    entry.id=id;entry.captureId=captureId
    if(entry.status==='issue')entry.issueCategory=entry.error?.startsWith('OBSERVED ASSERTION:')?'observed-behavior-needs-review':'harness-or-environment'
    write(r.output,{group:r.group,scope:'Serial supplementary full-App recordings; controlled conditions explicitly labelled.',entries:r.entries})
    return entry
}
async function extraShot(app,r,name){const image=`media/${r.group}/${name}.png`;await app.c.shot(path.join(deliver,image));return image}
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
async function inspectorAt(inspectPort){
    const target=await until(async()=>{try{return(await(await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json())[0]}catch{return null}},'Node inspector '+inspectPort,20000)
    const socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject)})
    const inspector=new CDP(socket);await inspector.call('Runtime.enable');return inspector
}

// A small controllable HTTP asset server serves exact unchanged runtime bytes.
// Holding entry bytes creates a real not-yet-presentable startup; it does not call
// targetReady/fail or mutate Vue state. Network gates never fabricate auth responses.
async function launchApp(label,options={}){
    verifyBuild(context)
    const sourceBefore=captureSources()
    const sceneDir=path.join(context.runRoot,'scenes',`${label}-${Date.now()}`),dist=path.join(runtime,'web/dist')
    fs.mkdirSync(sceneDir,{recursive:true})
    write(path.join(sceneDir,'source-at-run.json'),sourceBefore)
    write(path.join(sceneDir,'tools-at-run.json'),{capturedAt:sourceBefore.createdAt,buildId:context.buildId,runId:context.runId,tools:sourceBefore.tools})
    const entrySrc=fs.readFileSync(path.join(dist,'index.html'),'utf8').match(/<script\b[^>]*type="module"[^>]*src="([^"]+)"/)
    if(!entrySrc)throw Error('HARNESS: production entry script not found')
    const entryPath='/'+entrySrc[1].replace(/^\.\//,'').replace(/^\//,''),entryGate=deferred(),startupGate=deferred()
    const state={entryHeld:!!options.holdEntry,startupHeld:!!options.holdStartup,documentFailed:!!options.failDocument,entryRequests:0}
    const serving=http.createServer(async(req,res)=>{
        const pathname=new URL(req.url,'http://127.0.0.1').pathname
        if(state.documentFailed&&(pathname==='/'||pathname==='/index.html')){res.destroy();return}
        if(pathname===entryPath){state.entryRequests++;if(state.entryHeld)await entryGate.promise}
        if(pathname==='/startup.js'&&state.startupHeld)await startupGate.promise
        if(res.destroyed)return
        let file=path.resolve(dist,'.'+decodeURIComponent(pathname))
        if(file!==dist&&!file.startsWith(dist+path.sep)){res.writeHead(403);res.end();return}
        if(file===dist||!path.extname(file))file=path.join(dist,'index.html')
        if(!fs.existsSync(file)){res.writeHead(404);res.end();return}
        const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'}[path.extname(file)]||'application/octet-stream'
        res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-store'});fs.createReadStream(file).pipe(res)
    })
    const servingPort=await port()
    await new Promise(resolve=>serving.listen(servingPort,'127.0.0.1',resolve))
    const url='http://127.0.0.1:'+serving.address().port,backendPort=await port(),debugPort=await port(),inspectPort=await port(),backendInspectPort=options.inspectBackend?await port():null
    const data=temporaryDirectory('backend'),conf=path.join(data,'config'),profile=temporaryDirectory('profile')
    fs.mkdirSync(conf,{recursive:true})
    write(path.join(conf,'default.yaml'),`database:\n  type: sqlite\n  sqlite:\n    filepath: ${JSON.stringify(path.join(data,'sqlite.db'))}\nyjs:\n  persistence:\n    type: leveldb\n    leveldbPath: ${JSON.stringify(path.join(data,'yjs'))}\n`)
    const log=fs.openSync(path.join(sceneDir,'runtime.log'),'a'),env={...process.env,PORT:String(backendPort),VITE_DEV_SERVER_URL:url,CONSTELLA_STARTUP_TEST:'true',CONSTELLA_BACKEND_CWD:data,CONSTELLA_USER_CONFIG_DIR:data,CONSTELLA_CONFIG_DIR:conf,JWT_SECRET:crypto.randomBytes(48).toString('hex'),CORS_ORIGIN:`null,${url}`,LOG_LEVEL:'warn',CONSTELLA_SERVER_NAME:'Constella 合成补录 '+label}
    delete env.ELECTRON_RUN_AS_NODE;delete env.SKIP_BACKEND
    if(options.skipBackend)env.SKIP_BACKEND='true'
    // The explicit Electron --inspect argument takes precedence for main. Only
    // its actual independently spawned Node backend inherits this extra port.
    // Used for controlled real process exits, never for fabricated status IPC.
    if(backendInspectPort)env.NODE_OPTIONS=[env.NODE_OPTIONS||'',`--inspect=127.0.0.1:${backendInspectPort}`].filter(Boolean).join(' ')
    const child=spawn(require('electron'),[path.join(runtime,'web'),`--user-data-dir=${profile}`,`--remote-debugging-port=${debugPort}`,'--remote-debugging-address=127.0.0.1',`--inspect=127.0.0.1:${inspectPort}`,'--no-first-run','--disable-background-timer-throttling'],{cwd:sceneDir,env,windowsHide:true,stdio:['ignore',log,log]})
    let c,main,backendInspector
    try{
        // Main inspector is used only for named dependency faults and actual
        // BrowserWindow visibility changes. The real preload/IPC remain installed.
        main=await inspectorAt(inspectPort)
        // Runtime.evaluate has no dynamic-import callback in Node inspector.
        // Electron39's Node22 exposes getBuiltinModule; createRequire resolves
        // Electron's actual main-process built-in without editing its module.
        await until(async()=>{try{return await main.eval(`globalThis.__suppRequire=process.getBuiltinModule('module').createRequire(${JSON.stringify(path.join(runtime,'web/package.json'))});typeof globalThis.__suppRequire==='function'`)}catch{return false}},'main inspector ready',15000)
        c=await connect(debugPort);await c.size();await prepare(c)
        if(!options.skipBackend)await until(async()=>{try{return(await fetch(`http://127.0.0.1:${backendPort}/health`)).ok}catch{return false}},'real isolated backend',30000)
        if(backendInspectPort)backendInspector=await inspectorAt(backendInspectPort)
    }catch(error){backendInspector?.close();main?.close();c?.close();stop(child);entryGate.resolve();startupGate.resolve();serving.close();fs.closeSync(log);throw error}
    const app={c,main,backendInspector,child,url,backendPort,debugPort,sceneDir,profile,state,accounts:{},
        releaseEntry(){state.entryHeld=false;entryGate.resolve()},releaseStartup(){state.startupHeld=false;startupGate.resolve()},
        async api(method,route,body,token){const response=await fetch(`http://127.0.0.1:${backendPort}/api/v1${route}`,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)}),result=await response.json();if(!response.ok)throw Error(`API fixture ${method} ${route} HTTP${response.status}`);return result.data},
        async account(role='owner'){const username='ds'+crypto.createHash('sha256').update(sceneDir).digest('hex').slice(0,7)+role.slice(0,4),password='Synthetic-Demo-2026';return this.accounts[role]={...await this.api('POST','/auth/register',{username,email:username+'@example.test',password}),username,password}},
        async identity(role='owner'){const a=this.accounts[role]||await this.account(role),settings={userId:a.username,lastName:'合成',firstName:role,avatar:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#667eea"/></svg>'),language:'zh-CN',theme:'light'};await c.eval(`localStorage.setItem('settings',${JSON.stringify(JSON.stringify(settings))});localStorage.setItem('locale','zh-CN');localStorage.setItem('theme','light')`);await c.call('Page.reload');await this.home();return a},
        async home(){await exists(c,'.home-view');await until(()=>c.eval('document.getElementById("constella-startup")?.hidden'),'startup reveal',20000)},
        async connect(){await c.fill('.server-input',`http://127.0.0.1:${backendPort}`);await c.click('.connect-btn');await exists(c,'.login-btn')},
        async login(role='owner'){const a=await this.identity(role);await this.connect();await c.fill('#login-password',a.password);await c.click('.login-btn');await exists(c,'.rooms-view');return a},
        async createRoom(name){const a=this.accounts.owner||await this.account();const value=await this.api('POST','/rooms',{name,description:'仅合成补录数据'},a.access_token);return value.room||value},
        async close(){const after=captureSources();write(path.join(sceneDir,'source-guard.json'),{before:sourceBefore,after,changed:sourceDifferences(sourceBefore,after),buildId:context.buildId,runId:context.runId});this.releaseEntry();this.releaseStartup();backendInspector?.close();main.close();c.close();stop(child);serving.closeAllConnections?.();serving.close();fs.closeSync(log)}
    }
    return app
}
async function scenario(group,options,fn){
    const app=await launchApp(group,options),r=new Recorder(app,group)
    try{await r.start();await fn(app,r)}catch(error){await r.step('SHELL-SUPPLEMENT-HARNESS','补录准备或执行中断',async()=>{throw error},'Complete named scenario',{category:'harness',verification:'none',issueCategory:'harness-or-environment'})}
    finally{await r.finish().catch(()=>{});await app.close()}
    if(r.entries.some(entry=>entry.status==='issue'))process.exitCode=1
}
async function settings(c,category='account'){
    if(await c.exists('.home-view'))await c.click('.home-view .settings-btn')
    else if(await c.exists('.canvas-topbar')){
        const u=require('./supplement-input.cjs').input(c)
        if(!await c.exists('.canvas-topbar .menu-toggle.active')){
            await u.click('.canvas-topbar .menu-toggle')
            await exists(c,'.canvas-topbar .menu-toggle.active')
        }
        await u.click('.canvas-topbar button[title="设置"]')
    }
    else await c.click('.dock button[title="设置"]')
    await exists(c,'.settings-panel');await c.click(`.settings-nav button[aria-controls="settings-section-${category}"]`);await sleep(160)
}
async function closeSettings(c){if(await c.exists('.settings-panel')){await c.click('.settings-header .close-btn');await gone(c,'.settings-panel');await sleep(300)}}

async function networkLedger(c){
    const requests=new Map(),responses=[],failures=[],finished=new Set()
    c.on('Network.requestWillBeSent',e=>{requests.set(e.requestId,{path:new URL(e.request.url).pathname,method:e.request.method,at:Date.now(),id:e.requestId})})
    c.on('Network.responseReceived',e=>{const request=requests.get(e.requestId);if(request)responses.push({...request,status:e.response.status,at:Date.now()})})
    c.on('Network.loadingFailed',e=>{const request=requests.get(e.requestId);if(request)failures.push({...request,canceled:!!e.canceled,error:e.errorText,at:Date.now()})})
    c.on('Network.loadingFinished',e=>finished.add(e.requestId))
    await c.call('Network.enable');return {requests,responses,failures,finished}
}
async function responseGate(c,pattern,method='GET'){
    const held=[],errors=[];let active=true
    const proceed=async e=>{try{await c.call(e.responseStatusCode?'Fetch.continueResponse':'Fetch.continueRequest',{requestId:e.requestId})}catch(error){if(e.responseStatusCode&&/wasn't found|not found|not supported/i.test(error.message))await c.call('Fetch.continueRequest',{requestId:e.requestId});else throw error}}
    const handler=e=>{if(!active)return;const target=e.responseStatusCode&&e.request.method===method;if(target)held.push(e);else void proceed(e).catch(error=>errors.push(error.message))}
    c.on('Fetch.requestPaused',handler);await c.call('Fetch.enable',{patterns:[{urlPattern:pattern,requestStage:'Response'}]})
    return {held,errors,wait:()=>until(()=>held[0],'actual response paused',15000),async release(){for(const e of held.splice(0)){try{await proceed(e)}catch(error){errors.push(error.message)}}},async close(){await this.release();active=false;await c.call('Fetch.disable');const list=c.handlers.get('Fetch.requestPaused')||[];c.handlers.set('Fetch.requestPaused',list.filter(fn=>fn!==handler))}}
}
// This advances Chromium's own 15-minute interval. It does not replace setInterval
// or call an App callback. Wall-clock capture time is retained; not a 15-minute soak.
async function virtualAdvance(c,milliseconds){
    let expired=false;const listener=()=>{expired=true};c.on('Emulation.virtualTimeBudgetExpired',listener)
    const before=await c.eval('Date.now()'),wall=Date.now()
    await c.call('Emulation.setVirtualTimePolicy',{policy:'pauseIfNetworkFetchesPending',budget:milliseconds,maxVirtualTimeTaskStarvationCount:10000})
    await until(()=>expired,'Chromium virtual time budget',30000)
    c.handlers.set('Emulation.virtualTimeBudgetExpired',(c.handlers.get('Emulation.virtualTimeBudgetExpired')||[]).filter(fn=>fn!==listener))
    return {requestedVirtualMs:milliseconds,advancedVirtualMs:(await c.eval('Date.now()'))-before,wallMs:Date.now()-wall,kind:'Chromium virtual time; production timer unchanged; server real wall clock'}
}
async function retryObservation(c,clickSelector){
    const clicks=[],listener=event=>{for(const arg of event.args||[])if(typeof arg.value==='string'&&arg.value.startsWith('CONSTELLA_RETRY_CLICK '))try{clicks.push(JSON.parse(arg.value.slice(22)))}catch{}}
    c.on('Runtime.consoleAPICalled',listener)
    await c.eval(`document.addEventListener('click',event=>{if(event.target instanceof Element&&event.target.closest(${JSON.stringify(clickSelector)}))console.info('CONSTELLA_RETRY_CLICK '+JSON.stringify({trusted:event.isTrusted,at:performance.now()}))},{capture:true});true`)
    await c.eval(`(()=>{globalThis.__suppRetryTrace={clicks:[],mutations:[]};const selector=${JSON.stringify(clickSelector)};document.addEventListener('click',event=>{if(event.target instanceof Element&&event.target.closest(selector))globalThis.__suppRetryTrace.clicks.push({trusted:event.isTrusted,at:performance.now()})},{capture:true});const observer=new MutationObserver(()=>{const trace=globalThis.__suppRetryTrace;if(trace.mutations.length<80)trace.mutations.push({at:performance.now(),startupError:!!document.querySelector('#startup-actions:not([hidden])'),settingsError:!!document.querySelector('.settings-pending .async-content-state[role="alert"]'),about:!!document.querySelector('.about-view'),settings:!!document.querySelector('.settings-panel')})});observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','role']});globalThis.__suppRetryObserver=observer;return true})()`)
    return async()=>{const current=await c.eval('(()=>{globalThis.__suppRetryObserver?.disconnect();return globalThis.__suppRetryTrace||{mutations:[],documentReloaded:true}})()');c.handlers.set('Runtime.consoleAPICalled',(c.handlers.get('Runtime.consoleAPICalled')||[]).filter(fn=>fn!==listener));return {...current,clicks}}
}
async function settledRetry(c,loaded,error){
    // A pre-existing error surface is not a settled retry outcome. Observe a
    // real trusted click, allow Vue/import microtasks and transitions to finish,
    // and then require a stable terminal DOM state for a full second.
    const started=Date.now();let previous='',stableSince=Date.now()
    return until(async()=>{const next=await c.exists(loaded)?'loaded':await c.exists(error)?'error':'pending';if(next!==previous){previous=next;stableSince=Date.now()}return next!=='pending'&&Date.now()-started>=1600&&Date.now()-stableSince>=1000?next:null},'stable actual retry outcome',15000)
}

async function startupSlow(){await scenario('shell-startup-slow',{holdEntry:true},async(app,r)=>{
    const c=app.c;await until(()=>c.eval('window.__CONSTELLA_STARTUP__?.snapshot().marks.shellVisible!=null'),'startup shell visible')
    await record(app,r,'SHELL-004',async()=>{await c.press('Tab');await c.mouse(600,450);const value=await c.eval(`({inert:document.getElementById('app').inert,startupHidden:document.getElementById('constella-startup').hidden,focusInApp:document.getElementById('app').contains(document.activeElement),target:window.__CONSTELLA_STARTUP__.snapshot().target})`);ok(value.inert&&!value.startupHidden&&!value.focusInApp&&!value.target,'startup inert/input isolation');return value},{steps:['Hold exact production entry HTTP response externally','Trusted Tab and pointer while HTML startup shell is visible','Read inert/focus/target state'],note:'No bottom application view has mounted; OS startup window controls not exercised.'})
    await record(app,r,'SHELL-005',async()=>{const wall=Date.now();await until(()=>c.eval(`document.getElementById('startup-message').textContent.includes('启动比平时稍久')`),'real 15-second slow startup message',19000);const value=await c.eval(`({message:document.getElementById('startup-message').textContent,visible:!document.getElementById('constella-startup').hidden,inert:document.getElementById('app').inert,snapshot:window.__CONSTELLA_STARTUP__.snapshot()})`);ok(value.visible&&value.inert&&!value.snapshot.target,'slow layer must await actual target');return {...value,wallWaitMs:Date.now()-wall,entryHeld:true}},{steps:['Keep production entry response pending for at least 15 seconds of real wall time','Observe actual slow startup text without targetReady injection']})
    app.releaseEntry();await app.home();await extraShot(app,r,'SHELL-005-recovered')
})}
async function startupReduced(){await scenario('shell-startup-reduced',{holdEntry:true,holdStartup:true},async(app,r)=>{
    const c=app.c;await c.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});app.releaseStartup();app.releaseEntry()
    await record(app,r,'SHELL-003',async()=>{await app.home();const value=await c.eval(`({reduce:matchMedia('(prefers-reduced-motion: reduce)').matches,snapshot:window.__CONSTELLA_STARTUP__.snapshot()})`),s=value.snapshot;ok(value.reduce&&s.intro===true,'fresh process reduced-motion condition');ok(s.marks.animationFinished-s.marks.shellVisible<1900,'reduced motion still used two-second intro wait');return value},{steps:['Hold startup.js before it reads matchMedia','Set CDP reduce media preference in fresh main process','Release unchanged startup and entry resources','Assert intro=true and actual milestone duration'],input:'CDP media preference emulation; OS setting not changed'})
})}
async function documentFailure(){await scenario('shell-document-failure',{failDocument:true},async(app,r)=>{
    const c=app.c;await until(()=>c.eval('location.protocol==="data:"'),'real main fallback document')
    await record(app,r,'SHELL-011',async()=>{const fallback=await c.eval(`({protocol:location.protocol,text:document.body.innerText,bridge:typeof window.electron?.retryMainDocument})`);ok(fallback.text.includes('Unable to load')&&fallback.bridge==='function','main fallback unavailable');const image=await extraShot(app,r,'SHELL-011-fallback');app.state.documentFailed=false;await c.textClick('重试 / Retry');await app.home();ok((await c.eval('location.origin'))===app.url,'retry did not restore configured production origin');return {fallback,image,retriedOrigin:true}},{steps:['Drop actual main-document HTTP connection','Observe main did-fail-load same-window data: fallback','Restore original unchanged asset server','Trusted click fallback Retry; verify real home/preload']})
    await record(app,r,'SHELL-011',async()=>{const before=await c.eval('performance.timeOrigin');void c.call('Page.crash').catch(()=>{});await until(async()=>{try{return(await c.eval('performance.timeOrigin'))!==before&&await c.exists('.home-view')}catch{return false}},'real renderer crash auto-reload',25000);await app.home();return {realRendererCrash:true,newDocument:true}},{title:'renderer崩溃后主进程自动重载',steps:['CDP Page.crash controlled real renderer fault','Observe unchanged main render-process-gone reload','Wait for newly created real home document']})
})}
async function viewRetry(){await scenario('shell-view-retry',{},async(app,r)=>{
    const c=app.c;await app.home();const ledger=await networkLedger(c);await c.call('Network.setBlockedURLs',{urls:['*AboutView-*.js']});await c.click('.info-btn');await exists(c,'#startup-actions:not([hidden])')
    await record(app,r,'SHELL-009',async()=>{const image=await extraShot(app,r,'SHELL-009-error'),trace=await retryObservation(c,'#startup-retry');await c.call('Network.setBlockedURLs',{urls:[]});await c.click('#startup-retry');const outcome=await settledRetry(c,'.about-view','#startup-actions:not([hidden])'),interaction=await trace();const result={outcome,initialError:image,faultRemoved:true,interaction,resourceResponses:ledger.responses.filter(e=>e.path.includes('AboutView-')),resourceFailures:ledger.failures.filter(e=>e.path.includes('AboutView-'))};if(!interaction.clicks.some(e=>e.trusted))throw Error('HARNESS: retry received no trusted click');if(outcome!=='loaded')result.failureText=await text(c,'#startup-message');ok(outcome==='loaded','About import retry after restored network and settled state: '+JSON.stringify(result));return result},{steps:['Block only About production chunk as network fault','Open actual About via trusted input','Remove fault; record actual trusted Retry click and DOM mutations','Wait stable terminal state for at least 1600ms before assertion']})
})}
async function settingsPending(){await scenario('shell-settings-pending',{},async(app,r)=>{
    const c=app.c;await app.home();const gate=await responseGate(c,'*SettingsPanel-*.js')
    try{await record(app,r,'SHELL-095',async()=>{await c.click('.settings-btn');await gate.wait();await exists(c,'.settings-pending');const pendingImage=await extraShot(app,r,'SHELL-095-pending');await c.press('Escape');await gone(c,'.settings-pending');const focusReturned=await c.eval(`document.activeElement===document.querySelector('.settings-btn')`);await gate.close();await sleep(800);ok(!await c.exists('.settings-panel')&&!await c.exists('.settings-pending'),'closed pending panel reopened after real chunk completed');ok(focusReturned,'pending close did not restore opener focus');await c.click('.settings-btn');await exists(c,'.settings-panel');return {pendingImage,escapeClosed:true,focusReturned,lateLoadDidNotReopen:true,reopenAfterCompletion:true}},{steps:['Pause real SettingsPanel HTTP response','Open real lazy settings pending surface','Trusted Escape; inspect restored focus','Continue original response; ensure no unsolicited reopen','Reopen actual loaded panel']})}finally{await gate.close().catch(()=>{})}
})}
async function settingsRetry(){await scenario('shell-settings-retry',{},async(app,r)=>{
    const c=app.c;await app.home();const ledger=await networkLedger(c);await c.call('Network.setBlockedURLs',{urls:['*SettingsPanel-*.js']});await c.click('.settings-btn');await exists(c,'.settings-pending .async-content-state[role="alert"]')
    await record(app,r,'SHELL-095',async()=>{const errorImage=await extraShot(app,r,'SHELL-095-error'),trace=await retryObservation(c,'.settings-pending .async-content-state button');await c.call('Network.setBlockedURLs',{urls:[]});await c.textClick('重试','.settings-pending button');const outcome=await settledRetry(c,'.settings-panel','.settings-pending .async-content-state[role="alert"]'),interaction=await trace(),result={outcome,errorImage,interaction,resourceResponses:ledger.responses.filter(e=>e.path.includes('SettingsPanel-')),resourceFailures:ledger.failures.filter(e=>e.path.includes('SettingsPanel-'))};if(!interaction.clicks.some(e=>e.trusted))throw Error('HARNESS: settings retry received no trusted click');ok(outcome==='loaded','SettingsPanel import retry after restored network and settled state: '+JSON.stringify(result));return result},{steps:['Block SettingsPanel production chunk in a fresh App','Observe real lazy error','Remove fault; record trusted Retry click and DOM mutations','Wait stable terminal state for at least1600ms before assertion']})
    if(await c.exists('.settings-pending')){await c.textClick('关闭','.settings-pending button');await gone(c,'.settings-pending')}
})}
async function lifecycle(){await scenario('shell-lifecycle-supplement',{},async(app,r)=>{
    const c=app.c;await app.home();await app.identity();const ledger=await networkLedger(c),healthGate=await responseGate(c,`*:${app.backendPort}/api/v1/health`)
    try{await record(app,r,'SHELL-034',async()=>{await c.fill('.server-input',`http://127.0.0.1:${app.backendPort}`);await c.click('.connect-btn');const response=await healthGate.wait();ok(response.responseStatusCode===200,'held response is not real healthy server');const pendingImage=await extraShot(app,r,'SHELL-034-health-pending');await c.click('.info-btn');await exists(c,'.about-view');await healthGate.close();await sleep(2100);ok(await c.exists('.about-view')&&!await c.exists('.login-view'),'late health result navigated after Home unmount');return {pendingImage,realHealthyResponseHeld:true,stayedAbout:true,canceledRequests:ledger.failures.filter(e=>e.path.endsWith('/health')).map(e=>({canceled:e.canceled,error:e.error}))}},{steps:['Pause real 200 health response while Home is connecting','Trusted About navigation unmounts Home','Continue/cancel original response and wait beyond 1500ms navigation timer','Assert no late login navigation']})}finally{await healthGate.close().catch(()=>{})}
    await c.click('.about-view .back-btn');await app.home();await until(async()=>!(await prop(c,'.refresh-icon-btn','disabled')),'LAN initial scan finished',15000)
    await record(app,r,'SHELL-034',async()=>{await c.click('.refresh-icon-btn');ok(await prop(c,'.refresh-icon-btn','disabled'),'scan did not enter pending');await c.click('.info-btn');await exists(c,'.about-view');await sleep(7500);ok(await c.exists('.about-view'),'late real scan changed unmounted view');return {realScanStarted:true,afterScanUnmountStillAbout:true}},{title:'真实LAN扫描中离开首页',steps:['Start actual main/preload LAN scan','Trusted About navigation while scan pending','Wait real discovery/fallback interval and inspect current view']})
    await c.click('.about-view .back-btn');await app.home();await app.connect();const authGate=await responseGate(c,`*:${app.backendPort}/api/v1/auth/login`,'POST')
    try{await record(app,r,'SHELL-057',async()=>{await c.fill('#login-password',app.accounts.owner.password);await c.click('.login-btn');const response=await authGate.wait();ok(response.responseStatusCode===200,'held response is not successful real login');const pendingImage=await extraShot(app,r,'SHELL-057-pending');await c.click('.login-view .control-buttons .ctrl-btn:nth-child(3)');await exists(c,'.home-view');await authGate.close();await sleep(1600);const value=await c.eval(`({home:!!document.querySelector('.home-view'),accessPresent:!!localStorage.getItem('access_token'),refreshPresent:!!localStorage.getItem('refresh_token'),userPresent:!!localStorage.getItem('user_id')})`);ok(value.home&&!value.accessPresent&&!value.refreshPresent&&!value.userPresent,'disposed login wrote auth or navigated');return {...value,pendingImage,realSuccessResponseDelayed:true}},{steps:['Hold actual successful login HTTP response','Use enabled real Back control while submitting','Continue original server response','After success delay verify Home and no stored auth']})}finally{await authGate.close().catch(()=>{})}
    const other=await app.account('other');await app.connect();const before=await text(c,'.user-id');await c.click('.login-view .control-buttons .ctrl-btn:nth-child(3)');await app.home()
    await record(app,r,'SHELL-059',async()=>{await settings(c);await c.fill('.userid-item input',other.username);await c.fill('.name-field:nth-child(1) input','快照');await c.fill('.name-field:nth-child(2) input','更新');await closeSettings(c);await app.connect();const after={id:await text(c,'.login-view .user-id'),name:await text(c,'.login-view .user-name')};ok(after.id===other.username&&after.name==='快照更新','new LoginView did not read edited local profile snapshot');await c.fill('#login-password',other.password);await c.click('.login-btn');await exists(c,'.rooms-view');ok((await c.eval('localStorage.getItem("username")'))===other.username,'actual login did not use edited local username');return {beforeId:before,after,authenticatedEditedSyntheticIdentity:true}},{steps:['Login→Back→Home settings','Edit local ID/name to a separately registered synthetic identity','Re-enter Login and inspect new snapshot','Authenticate edited ID through actual backend'],note:'Local profile editing is not server account ID editing.'})
})}
async function polling(){await scenario('shell-polling-supplement',{},async(app,r)=>{
    const c=app.c;await app.home();const ledger=await networkLedger(c),isList=e=>e.method==='GET'&&/^\/api\/v1\/rooms(?:\/all)?$/.test(e.path);await app.login();await until(()=>ledger.responses.some(isList),'initial actual room list response');await gone(c,'.rooms-view .skeleton-card');await sleep(350)
    await record(app,r,'SHELL-067',async()=>{const wall=Date.now(),baseline=ledger.responses.filter(isList).length,name='合成十秒自动轮询房间';await app.createRoom(name);await until(async()=>(await text(c,'.rooms-view')).includes(name),'real ten-second polling room appearance',14000);const polls=ledger.responses.filter(isList).slice(baseline);ok(polls.length>0,'room appeared without observed list request');return {createdViaRealApi:true,wallMs:Date.now()-wall,polls:polls.map(e=>({method:e.method,path:e.path,status:e.status,wallOffsetMs:e.at-wall})),roomAppearedWithoutManualRefresh:true}},{steps:['Create synthetic room after list mounted using real API','Wait original 10000ms production interval in real wall time','Assert fresh actual list request and new room appears'],note:'No clock or timer patch in this scenario.'})
    await record(app,r,'SHELL-067',async()=>{await c.call('Emulation.setFocusEmulationEnabled',{enabled:false});await app.main.eval(`(()=>{const {BrowserWindow}=globalThis.__suppRequire('electron');BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()).hide();return true})()`);await until(()=>c.eval('document.visibilityState==="hidden"'),'actual hidden document',5000);await sleep(350);const baseline=ledger.responses.filter(isList).length,wall=Date.now(),name='合成可见性恢复房间';await app.createRoom(name);await sleep(11200);const hiddenPolls=ledger.responses.filter(isList).length-baseline;await app.main.eval(`(()=>{const {BrowserWindow}=globalThis.__suppRequire('electron');const w=BrowserWindow.getAllWindows().find(w=>!w.isDestroyed());w.show();w.focus();return true})()`);await until(()=>c.eval('document.visibilityState==="visible"'),'actual visible document',5000);await until(async()=>(await text(c,'.rooms-view')).includes(name),'visibility immediate real list refresh',5000);ok(hiddenPolls===0,'list kept polling while document hidden');return {hiddenWallMs:Date.now()-wall,hiddenPolls,roomAppearedOnVisible:true,visibilityPreparation:'Actual BrowserWindow.hide/show via main inspector; no visibility getter/event stubs or OS input claim'}},{title:'隐藏停止轮询、显示立即刷新',steps:['Disable CDP forced focus','Hide real BrowserWindow through controlled main preparation','Observe actual document.visibilityState=hidden over a real 10s interval','Create real room, show actual window, assert visible event updates list']})
    await record(app,r,'SHELL-067',async()=>{await c.call('Emulation.setFocusEmulationEnabled',{enabled:true});await c.click('.dock button[title*="最近"]');await exists(c,'.ct-room-collection');await sleep(700);const baseline=ledger.responses.filter(isList).length;await sleep(11200);const pollsAfterUnmount=ledger.responses.filter(isList).length-baseline;ok(pollsAfterUnmount===0,'RoomsList interval survived unmount');return {pollsAfterUnmount,wallWaitMs:11200}},{title:'离开全部房间后停止列表轮询',steps:['Trusted navigation from Rooms to Recent','Let Recent own initial request settle','Observe no list requests over another real 10s interval']})
})}
async function tokenRefresh(kind){await scenario('shell-token-'+kind,{},async(app,r)=>{
    const c=app.c;await app.home();await app.login();await c.click('.dock button[title*="最近"]');await exists(c,'.ct-room-collection');const ledger=await networkLedger(c)
    // Prepare scoped navigation/cache rows externally so cleanup assertions are
    // meaningful. This is not a claim that an unvisited room was entered in UI.
    const room=await app.createRoom('合成刷新清理范围')
    await c.eval(`localStorage.setItem('constella.canvas-session.v1',JSON.stringify({serverUrl:${JSON.stringify(`http://127.0.0.1:${app.backendPort}`)},userId:localStorage.getItem('user_id'),roomId:${JSON.stringify(room.id)}}))`)
    await c.eval(`new Promise((resolve,reject)=>{const request=indexedDB.open('constella-image-cache',1);request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('images')){const store=db.createObjectStore('images',{keyPath:'key'});store.createIndex('lastAccess','lastAccess');store.createIndex('scope',['serverUrl','userId','roomId'])}};request.onerror=()=>reject(Error('synthetic cache preparation'));request.onsuccess=()=>{const db=request.result,tx=db.transaction('images','readwrite'),store=tx.objectStore('images');for(const [key,userId] of [['synthetic-current-user',localStorage.getItem('user_id')],['synthetic-other-user','synthetic-other-user']])store.put({key,userId,serverUrl:${JSON.stringify(`http://127.0.0.1:${app.backendPort}`)},roomId:${JSON.stringify(room.id)},assetId:key,version:'fixture',blob:new Blob(['synthetic']),size:9,createdAt:Date.now(),lastAccess:Date.now()});tx.oncomplete=()=>{db.close();resolve(true)};tx.onerror=()=>reject(Error('synthetic cache write'))}})`)
    if(kind==='invalid')await c.eval(`localStorage.setItem('refresh_token','synthetic-invalid-refresh-token')`)
    if(kind==='network')await c.call('Network.setBlockedURLs',{urls:['*/api/v1/auth/refresh']})
    await record(app,r,'SHELL-014',async()=>{
        const before=await c.eval('localStorage.getItem("access_token")'),clock=await virtualAdvance(c,900100)
        await until(()=>ledger.responses.some(e=>e.path.endsWith('/auth/refresh'))||ledger.failures.some(e=>e.path.endsWith('/auth/refresh')),'real periodic refresh request',6000)
        if(kind==='success'){
            const response=ledger.responses.find(e=>e.path.endsWith('/auth/refresh'));ok(response?.status===200,'periodic real refresh did not return 200')
            await until(()=>ledger.finished.has(response.id),'actual refresh body complete',6000)
            const body=JSON.parse((await c.call('Network.getResponseBody',{requestId:response.id})).body),after=await c.eval('localStorage.getItem("access_token")')
            ok(after===body.data?.access_token&&Boolean(after),'actual server access token was not persisted')
            return {clock,status:response.status,responseAccessPersisted:true,accessChanged:before!==after,refreshReturned:!!body.data?.refresh_token,authStillPresent:true,secretValuesRecorded:false}
        }
        await until(()=>c.eval('!localStorage.getItem("access_token")'),'auth expired false-result handler',5000)
        const warning=await text(c,'.toast-message'),warningImage=await extraShot(app,r,'SHELL-014-expired-warning');ok(warning.includes('登录状态已过期'),'expiry warning absent')
        const returnClock=await virtualAdvance(c,3500)
        // A finite budget pauses the virtual clock after expiry. Let actual
        // async view loading and the out-in CSS/RAF transition complete before
        // testing Login. No production timer or Vue callback is replaced.
        await c.call('Emulation.setVirtualTimePolicy',{policy:'advance'})
        await exists(c,'.login-view');await until(()=>c.eval(`(()=>{const e=document.querySelector('.login-view');return e&&Number(getComputedStyle(e).opacity)>.95})()`),'visible login after resumed virtual clock',5000)
        const value=await c.eval(`({login:!!document.querySelector('.login-view'),accessPresent:!!localStorage.getItem('access_token'),refreshPresent:!!localStorage.getItem('refresh_token'),userPresent:!!localStorage.getItem('user_id'),canvasSessionPresent:!!localStorage.getItem('constella.canvas-session.v1')})`)
        ok(value.login&&!value.accessPresent&&!value.refreshPresent&&!value.userPresent&&!value.canvasSessionPresent,'failed periodic refresh did not expire session')
        const cache=await until(async()=>{const keys=await c.eval(`new Promise((resolve,reject)=>{const request=indexedDB.open('constella-image-cache',1);request.onerror=()=>reject(Error('cache read'));request.onsuccess=()=>{const db=request.result,q=db.transaction('images','readonly').objectStore('images').getAllKeys();q.onsuccess=()=>{db.close();resolve(q.result)};q.onerror=()=>reject(Error('cache keys'))}})`);return !keys.includes('synthetic-current-user')&&keys.includes('synthetic-other-user')?{currentUserCleared:true,otherUserRetained:true}:null},'actual current-user image cache cleanup',5000)
        return {clock,returnClock,virtualClockResumedForActualTransition:true,...value,kind,warning,warningImage,cache,httpStatuses:ledger.responses.filter(e=>e.path.endsWith('/auth/refresh')).map(e=>e.status),networkFailures:ledger.failures.filter(e=>e.path.endsWith('/auth/refresh')).map(e=>({error:e.error,canceled:e.canceled})),sourceExplanation:kind==='network'?'api.refreshToken catches network exceptions and returns success:false; App expires auth in its false-result branch':'Real isolated server rejects explicitly prepared invalid refresh credential',secretValuesRecorded:false}
    },{title:'15分钟真实周期刷新：'+kind,steps:['Authenticate via actual UI/backend','Use original production 15-minute interval; advance Chromium virtual time, not wall-clock soak',kind==='success'?'Inspect real HTTP200 response and compare saved token in memory only':kind==='invalid'?'Prepare only synthetic invalid refresh credential; observe real server401 and expiry':'Block only refresh HTTP transport; observe actual API false-result handling','Read token-presence flags only; do not save secret strings'],input:'CDP virtual-time preparation advances unchanged App interval; actual isolated server responses; not real 15-minute elapsed-time/performance evidence',expected:kind==='success'?'Original timer requests real refresh endpoint and persists server access token':'Actual false refresh result clears auth and returns to Login after 1500ms; network errors are converted to false by api.ts'})
})}
async function discovery(skipBackend){await scenario('shell-discovery-'+(skipBackend?'empty':'ready'),{holdEntry:true,skipBackend},async(app,r)=>{
    const c=app.c
    await app.main.eval(`(()=>{const dgram=globalThis.__suppRequire('node:dgram');globalThis.__suppDgramOriginal=dgram.createSocket;globalThis.__suppDgramFaults=0;dgram.createSocket=function(){globalThis.__suppDgramFaults++;throw Error('Synthetic discovery socket dependency fault')};return true})()`)
    app.releaseEntry();await app.home()
    try{await record(app,r,'SHELL-036',async()=>{await until(async()=>!(await prop(c,'.refresh-icon-btn','disabled')),'faulted real discovery complete',10000);const faults=await app.main.eval('globalThis.__suppDgramFaults'),value=await c.eval(`({error:document.querySelector('.compact-message')?.textContent||'',empty:document.querySelector('.discovery-empty')?.textContent?.trim()||'',pillCount:document.querySelectorAll('.discovery-pill').length})`);ok(faults>0,'main socket dependency fault was not exercised');ok(!value.error,'main swallowed scan failure should not produce renderer catch error');if(skipBackend)ok(value.pillCount===0&&!!value.empty,'empty discovery branch absent');else ok(value.pillCount>=1,'ready embedded pill lost on failed LAN scan');const image=await extraShot(app,r,'SHELL-036-faulted');await app.main.eval(`(()=>{const dgram=globalThis.__suppRequire('node:dgram');dgram.createSocket=globalThis.__suppDgramOriginal;return true})()`);await c.click('.refresh-icon-btn');await until(async()=>!(await prop(c,'.refresh-icon-btn','disabled')),'restored real discovery scan',15000);return {faults,...value,image,scanRecovered:true,backendCondition:skipBackend?'SKIP_BACKEND=true controlled empty prerequisite':'actual isolated embedded backend ready',limits:'Scan dependency throws in actual main; unchanged IPC catches and returns []; no bridge stub. Recovered LAN identifiers are not saved.'}},{steps:['Before first Home mount, inject named main dgram.createSocket dependency fault','Observe actual main handler catches failure and resolves empty result','Assert empty UI or ready embedded retention','Restore dependency and trusted refresh actual network scan'],expected:'Main discover IPC catches scan errors and returns []; Home shows empty state if no embedded backend, or preserves ready embedded pill. Home catch error text is not expected from this swallowed failure.'})}finally{await app.main.eval(`(()=>{const dgram=globalThis.__suppRequire('node:dgram');if(globalThis.__suppDgramOriginal)dgram.createSocket=globalThis.__suppDgramOriginal;return true})()`).catch(()=>{})}
})}
async function pluginBusy(){await scenario('shell-plugin-busy',{},async(app,r)=>{
    const c=app.c;await app.home();await app.login();await settings(c,'plugins')
    const dir=path.join(app.profile,'plugins/installed/synthetic-busy__1.0.0'),installation=path.join(dir,'installation.json'),manifestPath=path.join(dir,'manifest.json')
    write(manifestPath,{id:'synthetic-busy',name:'synthetic-busy',version:'1.0.0',author:'Synthetic fixture',engine:{pluginApi:1,constella:'>=1.0.0'},nodes:[{kind:'synthetic-busy',label:'合成busy',description:'Synthetic busy fixture',renderer:'renderer.js'}]});write(path.join(dir,'renderer.js'),`export default {render(){return window.__CONSTELLA_PLUGIN_API__.vue.h('div','合成busy')}}`);write(installation,{installedAt:new Date().toISOString(),enabled:false,source:'directory',installDir:dir})
    await c.click('#settings-section-plugins .plugin-refresh-btn');await c.textClick('已安装','#settings-section-plugins .plugin-tab');await exists(c,'#settings-section-plugins .plugin-card')
    await app.main.eval(`(()=>{const fs=globalThis.__suppRequire('node:fs');globalThis.__suppWriteOriginal=fs.promises.writeFile;globalThis.__suppWriteHits=0;fs.promises.writeFile=async function(file,...rest){if(String(file)===${JSON.stringify(installation)}){globalThis.__suppWriteHits++;await new Promise(resolve=>globalThis.__suppWriteRelease=resolve)}return globalThis.__suppWriteOriginal.call(this,file,...rest)};return true})()`)
    try{await record(app,r,'SHELL-145',async()=>{await c.click('#settings-section-plugins .plugin-card .plugin-toggle');await until(()=>app.main.eval('globalThis.__suppWriteHits>0'),'actual main fixture write awaiting release',6000);const busy=await c.eval(`({refreshDisabled:document.querySelector('#settings-section-plugins .plugin-refresh-btn').disabled,toggleDisabled:document.querySelector('#settings-section-plugins .plugin-card input').disabled,removeDisabled:document.querySelector('#settings-section-plugins .plugin-card .plugin-btn-danger').disabled,packageDisabled:document.querySelector('#settings-section-plugins .plugin-action-card').disabled})`),busyImage=await extraShot(app,r,'SHELL-145-busy');ok(busy.refreshDisabled&&busy.toggleDisabled&&busy.removeDisabled,'runBusyAction did not disable bound list controls');await app.main.eval('globalThis.__suppWriteRelease();true');await until(async()=>!await prop(c,'#settings-section-plugins .plugin-refresh-btn','disabled'),'plugin action settled');ok(await prop(c,'#settings-section-plugins .plugin-card input','checked'),'real install metadata write did not enable fixture');return {busy,busyImage,enabledAfterRealWrite:true,note:'Package card is not disabled by busy in current template; handler separately guards busy. No picker is opened.'}},{steps:['Synthetic installed fixture prepares list without claiming native install','Delay only matching fixture fs.promises.writeFile in real main','Trusted toggle; assert actual busy disabled states','Release real write and assert checkbox and busy recovery'],expected:'runBusyAction disables refresh/toggle/remove and finally releases; package card has separate disabled binding/handler guard, not a universal busy lock.'})}finally{await app.main.eval(`(()=>{const fs=globalThis.__suppRequire('node:fs');globalThis.__suppWriteRelease?.();if(globalThis.__suppWriteOriginal)fs.promises.writeFile=globalThis.__suppWriteOriginal;return true})()`).catch(()=>{})}
    await record(app,r,'SHELL-145',async()=>{const backup=path.join(dir,'manifest.saved.json');fs.renameSync(manifestPath,backup);try{await c.click('#settings-section-plugins .plugin-card .plugin-toggle');await exists(c,'#settings-section-plugins .plugin-callout-error');const error=await text(c,'#settings-section-plugins .plugin-callout-error');ok(error.includes('Plugin not found'),'unexpected real missing-fixture error');ok(!await prop(c,'#settings-section-plugins .plugin-refresh-btn','disabled'),'busy remained after actual main rejection');const errorImage=await extraShot(app,r,'SHELL-145-error');fs.renameSync(backup,manifestPath);await c.click('#settings-section-plugins .plugin-refresh-btn');await until(async()=>!await c.exists('#settings-section-plugins .plugin-callout-error'),'refresh cleared error');return {error,errorImage,busyRecovered:true,fixtureRestored:true}}finally{if(fs.existsSync(backup)&&!fs.existsSync(manifestPath))fs.renameSync(backup,manifestPath)}},{title:'插件真实main错误与finally恢复',steps:['Temporarily rename only synthetic fixture manifest while UI has cached record','Trusted toggle causes actual main Plugin not found rejection','Assert callout and finally busy=false','Restore fixture and actual refresh clears error']})
})}
async function updates(){await scenario('shell-update-automatic',{holdEntry:true},async(app,r)=>{
    const c=app.c
    await app.main.eval(`globalThis.__suppNativeFetch=globalThis.fetch;globalThis.__suppReleaseTag='v9.9.91';globalThis.__suppUpdateCalls=0;globalThis.fetch=async function(url,init){if(String(url)==='https://api.github.com/repos/TiiJeiJ8/Constella/releases/latest'){globalThis.__suppUpdateCalls++;return new Response(JSON.stringify({tag_name:globalThis.__suppReleaseTag,draft:false,prerelease:false,published_at:'2026-12-12T00:00:00Z',body:'## 咱更新了啥？\\n- 合成发布传输，仅用于自动检查交互'}),{status:200,headers:{'content-type':'application/json',etag:'synthetic-automatic'}})}return globalThis.__suppNativeFetch(url,init)};true`)
    app.releaseEntry()
    try{await record(app,r,'SHELL-155',async()=>{await app.home();await exists(c,'.update-dialog');const calls=await app.main.eval('globalThis.__suppUpdateCalls');ok(calls>=1,'startup did not call real main update handler');ok((await text(c,'.update-dialog')).includes('9.9.91'),'real main evaluation did not open staged formal release');return {calls,automaticAfterReveal:true,fixtureTag:'v9.9.91',transport:'Only exact main GitHub fetch response is synthetic; preload IPC, version evaluation, App reveal trigger and UpdateNotice are production code. Not a real remote release.'}},{steps:['Hold production entry until named main fetch response fixture installed','Release unchanged application and wait startup reveal','Observe original automatic main/preload check and actual notice'],expected:'Actual automatic startup call evaluates explicitly synthetic higher formal GitHub response and opens production notice; no manual update event injection.'})
    await record(app,r,'SHELL-160',async()=>{await c.click('.update-reminders label:nth-child(1) input');await c.click('.update-button.secondary');await gone(c,'.update-dialog');const before=await c.eval('JSON.parse(localStorage.getItem("constella.update-reminders.v1"))'),calls=await app.main.eval('globalThis.__suppUpdateCalls');await c.call('Page.reload');await app.home();await until(()=>app.main.eval(`globalThis.__suppUpdateCalls>${calls}`),'automatic lookup after reload',10000);await sleep(500);ok(!await c.exists('.update-dialog'),'same-day preference did not suppress automatic notice');return {stored:before,automaticLookupStillOccurs:true,sameDaySuppressed:true}},{steps:['Real dialog today checkbox and dismiss persist preference','Reload actual App; wait main automatic fetch counter','Assert notice suppressed for current local date'],expected:'Today preference suppresses actual automatic display after a real lookup; next-day OS calendar not changed in this step.'})
    await record(app,r,'SHELL-161',async()=>{await settings(c,'about');await c.click('.update-check-setting button');await exists(c,'.update-dialog');ok((await text(c,'.update-dialog')).includes('9.9.91'),'manual check did not bypass same-day suppression');await c.click('.update-reminders label:nth-child(2) input');await c.click('.update-button.secondary');await gone(c,'.update-dialog');await closeSettings(c);const preferences=await c.eval(`(()=>{const p=JSON.parse(localStorage.getItem('constella.update-reminders.v1'));p.remindAfterDate=null;localStorage.setItem('constella.update-reminders.v1',JSON.stringify(p));return p})()`),calls=await app.main.eval('globalThis.__suppUpdateCalls');await c.call('Page.reload');await app.home();await until(()=>app.main.eval(`globalThis.__suppUpdateCalls>${calls}`),'ignored version automatic lookup',10000);await sleep(500);ok(!await c.exists('.update-dialog'),'ignored exact version was not suppressed');await app.main.eval(`globalThis.__suppReleaseTag='v9.9.92';true`);await c.call('Page.reload');await app.home();await exists(c,'.update-dialog');ok((await text(c,'.update-dialog')).includes('9.9.92'),'new version did not bypass ignored older version');return {manualBypassedToday:true,preferences,ignoredSameVersionSuppressed:true,newVersionShown:true,preparation:'Only remove same-day preference externally to isolate persisted ignored-version condition; no direct Vue state edits'}},{steps:['Real Settings manual check bypasses today suppression','Real ignore-version checkbox persists9.9.91','Explicitly clear only same-day fixture preference to isolate version condition','Reload original automatic flow; same version suppressed','Change only named synthetic main response to9.9.92 and reload; new version displayed']})
    }finally{await app.main.eval('if(globalThis.__suppNativeFetch)globalThis.fetch=globalThis.__suppNativeFetch;true').catch(()=>{})}
})}

async function preferences(){await scenario('shell-preferences-repair',{holdEntry:true},async(app,r)=>{
    const c=app.c
    await record(app,r,'SHELL-008',async()=>{
        await c.eval(`localStorage.setItem('settings','{ synthetic malformed preferences');true`);app.releaseEntry();await app.home()
        const repaired=await c.eval(`(()=>{const s=JSON.parse(localStorage.getItem('settings'));return {language:s.language,userIdPresent:!!s.userId,firstNamePresent:!!s.firstName,lastNamePresent:!!s.lastName,avatarPresent:!!s.avatar,locale:localStorage.getItem('locale'),settingsPanelMounted:!!document.querySelector('.settings-panel')}})()`)
        ok(repaired.userIdPresent&&repaired.firstNamePresent&&repaired.lastNamePresent&&repaired.avatarPresent&&repaired.language===repaired.locale&&!repaired.settingsPanelMounted,'malformed settings were not independently repaired')
        return {fault:'Only synthetic malformed localStorage settings, before first production entry execution',repaired}
    },{title:'损坏settings JSON在首次初始化修复',steps:['Hold unchanged entry while preparing malformed local settings','Release actual production main.ts initializePreferences','Read repaired non-secret field-presence flags without mounting Settings']})
    await record(app,r,'SHELL-008',async()=>{await c.eval(`localStorage.setItem('settings','[]');true`);await c.call('Page.reload');await app.home();const value=await c.eval(`(()=>{const s=JSON.parse(localStorage.getItem('settings'));return {isObject:!!s&&typeof s==='object'&&!Array.isArray(s),id:!!s.userId,name:!!s.firstName&&!!s.lastName,avatar:!!s.avatar}})()`);ok(value.isObject&&value.id&&value.name&&value.avatar,'array settings were not normalized on real reload');return value},{title:'非对象settings在真实reload修复',steps:['Prepare only synthetic array preferences','Reload actual application and inspect repaired object']})
})}

async function backendExit(kind){await scenario('shell-backend-'+kind,{holdEntry:true,inspectBackend:true},async(app,r)=>{
    const c=app.c
    // An independently gated LAN fault makes this sample specifically about the
    // embedded entry. Stale LAN announcements must not masquerade as that entry.
    await app.main.eval(`(()=>{const dgram=__suppRequire('node:dgram');globalThis.__suppBackendDgram=dgram.createSocket;dgram.createSocket=function(){throw Error('Synthetic LAN isolation for backend-state sample')};return true})()`)
    app.releaseEntry();await app.home();await until(async()=>!await prop(c,'.refresh-icon-btn','disabled'),'isolated discovery settled',10000)
    try{await record(app,r,'SHELL-012',async()=>{
        const before=await c.eval('window.electron.getBackendStatus()'),beforePills=await c.eval('document.querySelectorAll(".discovery-pill").length')
        ok(before.phase==='ready'&&before.port===app.backendPort&&beforePills===1,'real embedded ready prerequisite missing')
        const readyImage=await extraShot(app,r,'SHELL-012-ready')
        // Execute inside the actual isolated backend. The graceful branch emits
        // its registered SIGTERM event; it is explicitly a synthetic signal
        // condition, not Windows OS-input or a product Stop button.
        if(kind==='stopped')await app.backendInspector.eval(`process.emit('SIGTERM');true`)
        else {void app.backendInspector.eval('process.exit(17)').catch(()=>{});await sleep(100)}
        app.backendInspector.close()
        const after=await until(async()=>{const s=await c.eval('window.electron.getBackendStatus()');return s.phase===kind?s:null},'actual main child-exit status '+kind,20000)
        await until(()=>c.eval('document.querySelectorAll(".discovery-pill").length===0'),'embedded pill removed after actual exit',5000)
        const reachable=await fetch(`http://127.0.0.1:${app.backendPort}/health`,{signal:AbortSignal.timeout(1200)}).then(()=>true,()=>false)
        ok(!reachable,'actual backend HTTP remained reachable after process exit')
        return {before:{phase:before.phase,generation:before.generation,port:before.port},after,readyImage,beforePills,afterPills:0,backendHttpStopped:true,condition:kind==='stopped'?'Controlled actual backend SIGTERM event invokes its unchanged graceful shutdown, real exit0':'Controlled actual backend process.exit(17), real nonzero process exit',noVisibleRetryClaim:true,sourceLimit:'starting transition is not sampled here; backend-retry bridge has no visible UI entry'}
    },{title:'真实内嵌后端ready→'+kind,steps:['Start actual isolated backend with separate Node inspector','Isolate LAN discovery so only embedded ready entry is present','Externally trigger the actual backend process termination','Read original main backend-status bridge and assert embedded entry removal'],input:'Real backend process exit prepared through Node inspector; actual main exit handler/preload/Home consume it. No fabricated status, no OS signal-input claim.'})}
    finally{await app.main.eval(`(()=>{const dgram=__suppRequire('node:dgram');if(globalThis.__suppBackendDgram)dgram.createSocket=globalThis.__suppBackendDgram;return true})()`).catch(()=>{})}
})}

function developmentFixture(app,id,kind,renderer){
    const sourcePath=path.join(app.sceneDir,id)
    write(path.join(sourcePath,'manifest.json'),{id,name:id,version:'1.0.0',description:'Synthetic diagnostic fixture',engine:{pluginApi:1,constella:'>=1.0.0'},nodes:[{kind,label:id,description:'Synthetic diagnostic fixture node',renderer:'renderer.js'}]})
    write(path.join(sourcePath,'renderer.js'),renderer)
    return {id,sourcePath,enabled:true,addedAt:new Date().toISOString()}
}
async function diagnosticTab(c){
    let signature='',stableAt=Date.now()
    await until(async()=>{const current=await text(c,'#settings-section-plugins .plugin-tabs');if(current!==signature){signature=current;stableAt=Date.now()}return current.includes('插件诊断')&&Date.now()-stableAt>=700},'stable actual plugin diagnostic tab',15000)
    await c.textClick('插件诊断','#settings-section-plugins .plugin-tab');await exists(c,'#settings-section-plugins .plugin-diagnostic-card')
}
async function pluginErrors(){await scenario('shell-plugin-errors',{},async(app,r)=>{
    const c=app.c;await app.home();await app.login();app.room=await app.createRoom('合成插件冲突与模块错误')
    await settings(c,'developer');if(!await prop(c,'#settings-section-developer .setting-item:nth-child(2) input','checked'))await c.click('#settings-section-developer .setting-item:nth-child(2) .toggle-switch')
    const fixtures=[developmentFixture(app,'synthetic-kind-conflict','text',`export default {render(){return window.__CONSTELLA_PLUGIN_API__.vue.h('div','must not replace builtin')}}`),developmentFixture(app,'synthetic-module-error','synthetic-module-error',`throw new Error('Synthetic development renderer evaluation fault');export default {render(){return null}}`)]
    write(path.join(app.profile,'plugins/development.json'),fixtures)
    await c.click('.settings-nav button[aria-controls="settings-section-plugins"]')
    await record(app,r,'SHELL-144',async()=>{await c.click('#settings-section-plugins .plugin-refresh-btn');await diagnosticTab(c);const diagnostics=await text(c,'#settings-section-plugins .plugin-diagnostics');ok(diagnostics.includes('synthetic-kind-conflict')&&diagnostics.includes('already registered'),'actual kind-conflict registration warning absent');await c.textClick('内置节点','#settings-section-plugins .plugin-tab');const builtins=await c.eval(`[...document.querySelectorAll('#settings-section-plugins .plugin-compact-item .plugin-kind')].map(e=>e.textContent.trim())`);ok(builtins.includes('text'),'conflict replaced or removed builtin text');return {diagnostics,builtinTextRetained:true,builtins,fixture:'Enabled synthetic development manifest collides with builtin text; actual runtime registration handles it, no native install/trust claim'}},{title:'开发插件kind冲突保留原内置节点',steps:['Prepare valid isolated development manifests with explicitly conflicting kind','Trusted Refresh executes actual runtime registration','Read real diagnostic tab and verify builtin text remains']})
    await closeSettings(c);await until(()=>c.exists('.room-card .card-body'),'new room shown by original polling',14000);await c.click('.room-card .card-body');await exists(c,'.canvas-area',30000);await settings(c,'plugins');await diagnosticTab(c)
    let seed
    try{await record(app,r,'SHELL-144',async()=>{seed=await seedNodes(app,[{id:'synthetic-module-trigger',x:180,y:160,content:{kind:'synthetic-module-error',data:'合成错误模块触发'}}]);await until(async()=>(await text(c,'#settings-section-plugins .plugin-diagnostics')).includes('Synthetic development renderer evaluation fault'),'actual lazy renderer evaluation diagnostic',10000);const diagnostics=await text(c,'#settings-section-plugins .plugin-diagnostics'),value=await c.eval(`({startupFailure:!document.getElementById('startup-actions').hidden,diagnosticCards:document.querySelectorAll('#settings-section-plugins .plugin-diagnostic-card').length,toasts:[...document.querySelectorAll('.toast-message')].map(e=>e.textContent)})`);return {diagnostics,...value,condition:'Only a synthetic plugin renderer throws at actual lazy module evaluation; real Yjs node triggers production renderer',behavior:'Global failure overlay presence is recorded as observed behavior, not assumed absent; native plugin trust flow remains unverified'}},{title:'开发插件renderer模块实际抛错与诊断',steps:['Keep real diagnostic UI open in full Canvas','Create synthetic plugin node through actual isolated Yjs transport','Actual lazy renderer imports fixture and throws','Read production diagnostics/toast/global failure-layer state without suppressing errors']})}finally{seed?.close()}
})}

async function installUpdateFixture(app,mode='release'){
    await app.main.eval(`globalThis.__suppFixtureNativeFetch=globalThis.fetch;globalThis.__suppFixtureMode=${JSON.stringify(mode)};globalThis.__suppFixtureCalls=0;globalThis.__suppFixtureAborts=0;globalThis.fetch=async function(url,init){if(String(url)!=='https://api.github.com/repos/TiiJeiJ8/Constella/releases/latest')return globalThis.__suppFixtureNativeFetch(url,init);globalThis.__suppFixtureCalls++;const response=()=>new Response(JSON.stringify({tag_name:'v9.9.93',draft:false,prerelease:false,published_at:'2026-12-12T00:00:00Z',body:'## 咱更新了啥？\\n- 合成独立更新分支'}),{status:200,headers:{'content-type':'application/json',etag:'synthetic-branch'}});if(globalThis.__suppFixtureMode==='hold')return await new Promise(resolve=>globalThis.__suppFixtureRelease=()=>resolve(new Response('Synthetic unavailable',{status:503})));if(globalThis.__suppFixtureMode==='timeout')return await new Promise((resolve,reject)=>{const abort=()=>{globalThis.__suppFixtureAborts++;reject(init.signal.reason||Error('Synthetic timeout'))};if(init?.signal?.aborted)abort();else init?.signal?.addEventListener('abort',abort,{once:true})});if(globalThis.__suppFixtureMode==='http503')return new Response('Synthetic unavailable',{status:503});return response()};true`)
}
async function restoreUpdateFixture(app){await app.main.eval('globalThis.__suppFixtureRelease?.();if(globalThis.__suppFixtureNativeFetch)globalThis.fetch=globalThis.__suppFixtureNativeFetch;true').catch(()=>{})}
async function updateFailures(){await scenario('shell-update-failures',{holdEntry:true},async(app,r)=>{
    const c=app.c;await installUpdateFixture(app,'http503');app.releaseEntry();await app.home();await settings(c,'about')
    try{
        await record(app,r,'SHELL-153',async()=>{await app.main.eval(`globalThis.__suppFixtureMode='hold';globalThis.__suppFixtureRelease=null;true`);await c.click('.update-check-setting button');await until(()=>app.main.eval('typeof globalThis.__suppFixtureRelease==="function"'),'actual manual fetch held',6000);const busy=await prop(c,'.update-check-setting button','disabled'),busyImage=await extraShot(app,r,'SHELL-153-pending');ok(busy,'manual check button not disabled while actual transport pending');await app.main.eval('globalThis.__suppFixtureRelease();true');await until(async()=>!await prop(c,'.update-check-setting button','disabled'),'manual unavailable finally unlocked');const message=await text(c,'.update-check-setting');ok(message.includes('失败')||message.includes('无法'),'HTTP503 did not produce unavailable feedback');return {busy,busyImage,message,transport:'Only exact GitHub fetch held then resolves synthetic HTTP503; real Settings/main lookup/finally execute'}},{title:'手动检查更新pending→不可用→finally恢复',steps:['Use exact synthetic HTTP503 transport prerequisite to avoid automatic notice','Actual manual check waits on named main fetch gate','Assert real disabled button, release503, assert failure and unlocked button']})
        await record(app,r,'SHELL-153',async()=>{await app.main.eval(`globalThis.__suppFixtureMode='timeout';true`);const started=Date.now();await c.click('.update-check-setting button');await until(()=>prop(c,'.update-check-setting button','disabled'),'manual timeout pending');await until(async()=>!await prop(c,'.update-check-setting button','disabled'),'original real ten-second AbortSignal timeout',15000);const wallMs=Date.now()-started,abortHits=await app.main.eval('globalThis.__suppFixtureAborts'),message=await text(c,'.update-check-setting');ok(wallMs>=9500&&wallMs<16000&&abortHits>=1,'original main10s timeout was not observed');ok(message.includes('失败')||message.includes('无法'),'timeout failure feedback absent');return {wallMs,abortHits,message,condition:'Exact GitHub transport waits for original AbortSignal; production10000ms deadline unchanged, real wall time'}},{title:'手动更新原10秒timeout与finally恢复',steps:['Actual manual request waits on its original abort signal','Wait unchanged main10000ms deadline in real wall time','Assert abort observed, failure feedback and enabled button']})
    }finally{await restoreUpdateFixture(app)}
})}
async function updateFocus(){await scenario('shell-update-focus',{holdEntry:true},async(app,r)=>{
    const c=app.c;await installUpdateFixture(app);app.releaseEntry();await app.home()
    try{await exists(c,'.update-dialog');await c.press('Escape');await gone(c,'.update-dialog');await settings(c,'about')
        await record(app,r,'SHELL-159',async()=>{await c.click('.update-check-setting button');await exists(c,'.update-dialog');const focusedInside=await c.eval('document.querySelector(".update-dialog").contains(document.activeElement)');ok(focusedInside,'real manual update notice did not take focus');await c.press('Escape');await gone(c,'.update-dialog');await until(()=>c.eval('document.activeElement===document.querySelector(".update-check-setting button")'),'after-leave original opener focus',5000);return {openedFromRealManualCheck:true,focusedInside,afterLeaveFocusReturned:true,opener:'.update-check-setting button',externalTransport:'Exact main fetch synthetic9.9.93; no custom update event manually dispatched',limits:'Ordinary after-leave focus covered; rapid-reopen race is a separate prior scenario'}},{title:'实际手动更新弹窗关闭过渡后回原按钮',steps:['Real Settings manual check opens production notice','Inspect actual top-dialog focus','Trusted Escape and wait actual Transition removal','Assert focus returns to original connected Settings button']})
    }finally{await restoreUpdateFixture(app)}
})}
async function updateNextDay(){await scenario('shell-update-next-day',{holdEntry:true},async(app,r)=>{
    const c=app.c;await installUpdateFixture(app);app.releaseEntry();await app.home()
    try{await record(app,r,'SHELL-160',async()=>{await exists(c,'.update-dialog');await c.click('.update-reminders label:nth-child(1) input');await c.click('.update-button.secondary');await gone(c,'.update-dialog');const stored=await c.eval(`JSON.parse(localStorage.getItem('constella.update-reminders.v1'))`);ok(!!stored.remindAfterDate,'today choice not persisted through real dismiss');const today=stored.remindAfterDate
        await c.call('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const NativeDate=Date,offset=24*60*60*1000;function SyntheticNextDayDate(...args){if(new.target)return Reflect.construct(NativeDate,args.length?args:[NativeDate.now()+offset],new.target);return new NativeDate(NativeDate.now()+offset).toString()}Object.setPrototypeOf(SyntheticNextDayDate,NativeDate);SyntheticNextDayDate.prototype=NativeDate.prototype;SyntheticNextDayDate.now=()=>NativeDate.now()+offset;globalThis.Date=SyntheticNextDayDate})()`})
        await c.call('Page.reload');await app.home();await exists(c,'.update-dialog');const date=await c.eval(`(()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')})()`),notice=await text(c,'.update-dialog');ok(date!==today&&notice.includes('9.9.93'),'next local renderer date did not restore automatic notice');return {storedToday:today,observedRendererDate:date,sameVersionAutomaticallyShown:true,timePreparation:'Only renderer Date default/now shifted24h at new document before original modules; OS calendar and server clock unchanged, not next-day wall-clock soak',transport:'Exact main GitHub response remains synthetic9.9.93; App automatic predicate and stored choice are production code'}
    },{title:'次日本地日期恢复自动更新提醒',steps:['Actual automatic dialog today choice and real dismissal persist local date','Prepare explicit renderer-only next-day Date before real reload','Run unchanged automatic lookup/predicate and observe same version notice'],input:'Trusted UI plus explicitly synthetic renderer calendar condition; no OS date change or elapsed-day claim'})}
    finally{await restoreUpdateFixture(app)}
})}

// Passive diagnostic observations only: no focus(), Vue calls, registry methods,
// event cancellation, timer replacement or product-function wrapping.
async function passiveTrace(app,r,kind){
    const c=app.c,consoleEvents=[],tracePath=`traces/${r.group}-${Date.now()}.json`
    const consoleListener=e=>{const message=(e.args||[]).map(a=>typeof a.value==='string'?a.value:'').join(' ');if(/synthetic-kind-conflict|synthetic-module-error|Synthetic development renderer evaluation fault/.test(message))consoleEvents.push({type:e.type,rendererTimestamp:e.timestamp,message:message.slice(0,4000)})}
    c.on('Runtime.consoleAPICalled',consoleListener)
    await c.eval(`(()=>{
        const describe=e=>e instanceof Element?{tag:e.tagName,id:e.id,className:typeof e.className==='string'?e.className:'',role:e.getAttribute('role'),disabled:'disabled'in e?e.disabled:undefined,connected:e.isConnected}:null;
        const snapshot=()=>({at:performance.now(),active:describe(document.activeElement),manualButton:describe(document.querySelector('.update-check-setting button')),dialog:!!document.querySelector('.update-dialog'),overlay:!!document.querySelector('.update-overlay'),settings:!!document.querySelector('.settings-panel'),startupFailure:!!document.querySelector('#startup-actions:not([hidden])'),tabs:[...document.querySelectorAll('#settings-section-plugins .plugin-tab')].map(e=>({text:e.textContent.trim(),selected:e.getAttribute('aria-selected')})),diagnostics:document.querySelector('#settings-section-plugins .plugin-diagnostics')?.textContent?.trim().slice(0,4000)||'',toasts:[...document.querySelectorAll('.toast-message')].map(e=>e.textContent?.slice(0,500))});
        const state={kind:${JSON.stringify(kind)},events:[],snapshots:[]};let signature='';
        const add=(type,event)=>{if(state.events.length<400)state.events.push({type,at:performance.now(),trusted:event?.isTrusted,target:describe(event?.target),related:describe(event?.relatedTarget),state:snapshot()})};
        const events=['focusin','focusout','click'];for(const type of events)document.addEventListener(type,addEvent,true);
        function addEvent(event){add(event.type,event)}
        const observer=new MutationObserver(()=>{const next=snapshot(),nextSignature=JSON.stringify({...next,at:0});if(nextSignature!==signature){signature=nextSignature;add('mutation')}});
        observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden','class','role','aria-selected']});
        globalThis.__suppPassiveTrace={state,snapshot:label=>{const value={label,...snapshot()};state.snapshots.push(value);return value},stop:()=>{observer.disconnect();for(const type of events)document.removeEventListener(type,addEvent,true);return state}};
        globalThis.__suppPassiveTrace.snapshot('installed');return true
    })()`)
    return {
        path:tracePath,
        consoleEvents,
        snapshot:label=>c.eval(`globalThis.__suppPassiveTrace.snapshot(${JSON.stringify(label)})`),
        async save(){const state=await c.eval('globalThis.__suppPassiveTrace.stop()').catch(error=>({readError:error.message}));c.handlers.set('Runtime.consoleAPICalled',(c.handlers.get('Runtime.consoleAPICalled')||[]).filter(fn=>fn!==consoleListener));write(path.join(deliver,tracePath),{generatedAt:new Date().toISOString(),kind,scene:path.relative(base,app.sceneDir).replaceAll('\\','/'),scope:'Passive DOM/focus/console observation; no product behavior changed. Synthetic update transport or plugin disk/Yjs prerequisites are named in the corresponding records.',state,consoleEvents});return tracePath}
    }
}
async function traceRecord(app,r,id,trace,action,options){
    const entry=await record(app,r,id,async()=>{try{return await action()}finally{await trace.save()}},options)
    entry.trace=trace.path
    write(r.output,{group:r.group,scope:'Serial supplementary full-App recordings; passive diagnostic trace retained even on failure.',entries:r.entries})
    return entry
}
async function updateFocusTrace(){await scenario('shell-update-focus-trace',{holdEntry:true},async(app,r)=>{
    const c=app.c;await installUpdateFixture(app);app.releaseEntry();await app.home()
    try{
        await exists(c,'.update-dialog');await c.press('Escape');await gone(c,'.update-overlay');await settings(c,'about');await sleep(350)
        const trace=await passiveTrace(app,r,'actual manual update focus')
        await traceRecord(app,r,'SHELL-159',trace,async()=>{
            await trace.snapshot('before-manual-click');await c.click('.update-check-setting button');await exists(c,'.update-dialog')
            const open=await trace.snapshot('notice-open');await c.press('Escape');await gone(c,'.update-overlay');await sleep(350)
            const afterLeave=await trace.snapshot('after-overlay-removal');let waitError=null
            try{await until(()=>c.eval('document.activeElement===document.querySelector(".update-check-setting button")'),'after-leave original opener focus',2200)}catch(error){waitError=error.message}
            const final=await trace.snapshot('final'),returned=await c.eval('document.activeElement===document.querySelector(".update-check-setting button")')
            ok(returned,'Actual manual update did not return focus to its button; passive trace '+trace.path+'; '+JSON.stringify({open,afterLeave,final,waitError}))
            return {returned,open,afterLeave,final,trace:trace.path,transport:'Exact main GitHub response synthetic9.9.93; real manual check/main/preload/notice and trusted Escape'}
        },{title:'实际手动更新回焦：被动focus/disabled/DOM轨迹',steps:['Attach passive focusin/focusout/click and DOM observers before real manual click','Actual Settings button invokes real main/preload check against named exact-URL response fixture','Observe notice-open and actual Escape/overlay removal without focus intervention','Retain trace even if original-button focus assertion fails']})
    }finally{await restoreUpdateFixture(app)}
})}
async function pluginErrorsTrace(){await scenario('shell-plugin-errors-trace',{},async(app,r)=>{
    const c=app.c;await app.home();await app.login();app.room=await app.createRoom('合成插件被动诊断轨迹')
    await settings(c,'developer');if(!await prop(c,'#settings-section-developer .setting-item:nth-child(2) input','checked'))await c.click('#settings-section-developer .setting-item:nth-child(2) .toggle-switch')
    const fixtures=[developmentFixture(app,'synthetic-kind-conflict','text',`export default {render(){return window.__CONSTELLA_PLUGIN_API__.vue.h('div','must not replace builtin')}}`),developmentFixture(app,'synthetic-module-error','synthetic-module-error',`throw new Error('Synthetic development renderer evaluation fault');export default {render(){return null}}`)]
    write(path.join(app.profile,'plugins/development.json'),fixtures)
    const conflictTrace=await passiveTrace(app,r,'development kind conflict actual refresh')
    await traceRecord(app,r,'SHELL-144',conflictTrace,async()=>{
        await c.click('.settings-nav button[aria-controls="settings-section-plugins"]');await exists(c,'#settings-section-plugins .plugin-refresh-btn');await sleep(500);await conflictTrace.snapshot('before-refresh');const consoleBefore=conflictTrace.consoleEvents.length
        await c.click('#settings-section-plugins .plugin-refresh-btn');await sleep(1200);const after=await conflictTrace.snapshot('after-refresh-settled')
        const registrationWarnings=conflictTrace.consoleEvents.slice(consoleBefore).filter(e=>e.message.includes('synthetic-kind-conflict')&&e.message.includes('already registered'))
        ok(registrationWarnings.length>0,'Actual conflict registration warning was not observed; passive trace '+conflictTrace.path)
        await c.textClick('内置节点','#settings-section-plugins .plugin-tab');const builtins=await c.eval(`[...document.querySelectorAll('#settings-section-plugins .plugin-compact-item .plugin-kind')].map(e=>e.textContent.trim())`)
        ok(builtins.includes('text'),'kind conflict removed builtin text; passive trace '+conflictTrace.path)
        // Diagnostic availability is an observation, never a prerequisite that
        // prevents the separate actual module-evaluation branch from running.
        return {builtinTextRetained:true,builtins,registrationWarnings,after,trace:conflictTrace.path,diagnosticAvailability:'Read passive DOM/console trajectory; no claim that a missing tab proves why it disappeared'}
    },{title:'kind冲突真实Refresh：诊断与console被动轨迹',steps:['Prepare valid isolated development fixtures','Observe real pane mount and trusted Refresh without demanding a diagnostic tab','Read retained builtin text and actual diagnostic availability','Save DOM/console trace in finally']})
    await closeSettings(c);await until(()=>c.exists('.room-card .card-body'),'new room shown by original polling',14000);await c.click('.room-card .card-body');await exists(c,'.canvas-area',30000);await settings(c,'plugins')
    const moduleTrace=await passiveTrace(app,r,'actual development renderer evaluation');let seed
    try{await traceRecord(app,r,'SHELL-144',moduleTrace,async()=>{
        await moduleTrace.snapshot('before-yjs-seed');seed=await seedNodes(app,[{id:'synthetic-module-trigger',x:180,y:160,content:{kind:'synthetic-module-error',data:'合成错误模块触发'}}])
        let diagnosticWaitError=null
        try{await until(()=>c.eval(`[...document.querySelectorAll('#settings-section-plugins .plugin-tab')].some(e=>e.textContent.includes('插件诊断'))`),'diagnostic tab after actual module evaluation',6500)}catch(error){diagnosticWaitError=error.message}
        if(!diagnosticWaitError){await c.textClick('插件诊断','#settings-section-plugins .plugin-tab');await sleep(250)}
        const final=await moduleTrace.snapshot('after-yjs-trigger'),diagnostics=await text(c,'#settings-section-plugins .plugin-diagnostics')
        ok(diagnostics.includes('Synthetic development renderer evaluation fault'),'Actual module fault not visible in diagnostics; passive trace '+moduleTrace.path+'; '+JSON.stringify({final,diagnosticWaitError}))
        return {final,diagnostics,trace:moduleTrace.path,condition:'Synthetic renderer throws only at actual lazy import triggered through real isolated Yjs; startupFailure is an observed flag, not assumed false'}
    },{title:'实际renderer模块抛错：不依赖预先存在的诊断tab',steps:['Open actual Canvas and Plugins with no diagnostic-tab prerequisite','Attach passive listeners and create synthetic node over actual Yjs','Wait for diagnostic tab only after real lazy renderer evaluation','Record diagnostics/toasts/global startup overlay and always preserve trace']})}finally{seed?.close()}
})}

const modes={slow:startupSlow,reduced:startupReduced,document:documentFailure,'view-retry':viewRetry,'settings-pending':settingsPending,'settings-retry':settingsRetry,lifecycle,polling,'token-success':()=>tokenRefresh('success'),'token-invalid':()=>tokenRefresh('invalid'),'token-network':()=>tokenRefresh('network'),'discovery-empty':()=>discovery(true),'discovery-ready':()=>discovery(false),'plugin-busy':pluginBusy,updates,preferences,'backend-stopped':()=>backendExit('stopped'),'backend-failed':()=>backendExit('failed'),'plugin-errors':pluginErrors,'update-failures':updateFailures,'update-focus':updateFocus,'update-next-day':updateNextDay,'update-focus-trace':updateFocusTrace,'plugin-errors-trace':pluginErrorsTrace}
module.exports={modes,scenario,settings,closeSettings,record,networkLedger,installUpdateFixture,restoreUpdateFixture,passiveTrace,traceRecord,developmentFixture}
if(require.main===module)(async()=>{const selected=process.argv.slice(2).find(arg=>!arg.startsWith('--context='));if(selected==='--list'||!selected){console.log('Serial modes: '+Object.keys(modes).join(', '));console.log('No App launched. Choose one mode, or all for serial execution.');return}if(selected==='all'){for(const fn of Object.values(modes))await fn();return}if(!modes[selected])throw Error('Unknown mode '+selected);await modes[selected]()})().catch(error=>{console.error(error.stack);process.exitCode=1})
