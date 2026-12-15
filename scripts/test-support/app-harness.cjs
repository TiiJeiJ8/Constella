const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), net = require('node:net'), crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { web, workspace, captureSources, sourceDifferences, verifyBuild } = require('./source-manifest.cjs')
const { scenePath } = require('./run-context.cjs')
const { createRunDirectory, spawnTestProcess: spawn, stop } = require('./test-runtime.cjs')
const serverRequire = createRequire(path.join(workspace, 'server/package.json')), WebSocket = serverRequire('ws')
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function until(fn, label = 'condition', ms = 20000) { const end = Date.now() + ms; let last; while (Date.now() < end) { try { const v = await fn(); if (v) return v } catch (e) { last = e.message } await sleep(80) } throw Error('Timeout ' + label + (last ? ': ' + last : '')) }
async function port() { for(let attempt=0;attempt<30;attempt++){const chosen=20000+crypto.randomInt(40000),s=net.createServer();try{await new Promise((r,j)=>{s.once('error',j);s.listen(chosen,'127.0.0.1',r)});await new Promise(r=>s.close(r));return chosen}catch{try{s.close()}catch{}}}throw Error('No available recording port') }
const json = p => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
function write(p, data) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof data === 'string' ? data : JSON.stringify(data,null,2)) }
class CDP {
    constructor(socket) { this.socket=socket; this.id=0; this.pending=new Map(); this.handlers=new Map(); this.errors=[]; this.actions=[]; socket.on('message',raw=>{const v=JSON.parse(raw);if(v.id){const q=this.pending.get(v.id);if(q){this.pending.delete(v.id);clearTimeout(q.t);v.error?q.j(Error(v.error.message)):q.r(v.result)}}else{if(v.method==='Runtime.exceptionThrown')this.errors.push(v.params.exceptionDetails.text);for(const fn of this.handlers.get(v.method)||[])fn(v.params)}}) }
    on(name,fn){const a=this.handlers.get(name)||[];a.push(fn);this.handlers.set(name,a)}
    call(method,params={}){if(method==='Input.dispatchKeyEvent'&&params.type==='keyDown')this.actions.push({action:'key-event',key:params.key,code:params.code,modifiers:params.modifiers});if(method==='Input.dispatchMouseEvent'&&['mousePressed','mouseWheel'].includes(params.type))this.actions.push({action:params.type,x:params.x,y:params.y,button:params.button,deltaY:params.deltaY,modifiers:params.modifiers});if(method==='Input.insertText')this.actions.push({action:'insert-text',length:String(params.text||'').length});return new Promise((r,j)=>{const id=++this.id,t=setTimeout(()=>{this.pending.delete(id);j(Error('CDP timeout '+method))},30000);this.pending.set(id,{r,j,t});this.socket.send(JSON.stringify({id,method,params}))})}
    async eval(expression){const v=await this.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(v.exceptionDetails)throw Error(v.exceptionDetails.exception?.description||v.exceptionDetails.text);return v.result?.value}
    async exists(selector){return this.eval(`!!document.querySelector(${JSON.stringify(selector)})`)}
    async rect(selector){return this.eval(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,left:r.x,top:r.y,width:r.width,height:r.height}})()`)}
    async click(selector,opts={}){this.actions.push({action:"click",selector});await until(async()=>{const p=await this.rect(selector);return p.width>0&&p.height>0},selector);await this.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest',inline:'nearest'})`);await sleep(80);const p=await this.rect(selector);await this.mouse(p.x,p.y,opts.button||'left',opts.count||1)}
    async textClick(text,tag='button'){this.actions.push({action:'click-text',text,tag});const s=await this.eval(`(()=>{const a=[...document.querySelectorAll(${JSON.stringify(tag)})].filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&!e.disabled);const e=a.find(e=>e.textContent.trim()===${JSON.stringify(text)})||a.find(e=>e.textContent.includes(${JSON.stringify(text)}));if(!e)throw Error('Missing text '+${JSON.stringify(text)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);await this.mouse(s.x,s.y)}
    async mouse(x,y,button='left',clickCount=1){await this.call('Page.bringToFront');await this.call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});await this.call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button,clickCount});await this.call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button,clickCount})}
    async move(x,y){await this.call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})}
    async drag(x,y,dx,dy,button='left'){await this.move(x,y);await this.call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button,clickCount:1});for(let i=1;i<=12;i++){await this.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+dx*i/12,y:y+dy*i/12,button,buttons:button==='left'?1:2});await sleep(22)}await this.call('Input.dispatchMouseEvent',{type:'mouseReleased',x:x+dx,y:y+dy,button,clickCount:1})}
    async press(key,modifiers=0){this.actions.push({action:'key',key,modifiers});const codes={Enter:13,Escape:27,Tab:9,Backspace:8,Delete:46,ArrowDown:40,ArrowUp:38,ArrowLeft:37,ArrowRight:39};const p={key,code:key.length===1?(/^[a-z]$/i.test(key)?'Key'+key.toUpperCase():key):key,modifiers,windowsVirtualKeyCode:codes[key]||(key.length===1?key.toUpperCase().charCodeAt(0):0)};await this.call('Input.dispatchKeyEvent',{type:'keyDown',...p,text:key==='Enter'?'\r':undefined});await this.call('Input.dispatchKeyEvent',{type:'keyUp',...p})}
    async fill(selector,value){this.actions.push({action:"fill",selector,length:String(value).length});await this.click(selector);await this.press('a',2);await this.call('Input.insertText',{text:String(value)})}
    async select(selector,value){await this.eval(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(String(value))};e.dispatchEvent(new Event('change',{bubbles:true}));e.dispatchEvent(new Event('input',{bubbles:true}))})()`)}
    async wheel(x,y,deltaY,deltaX=0){await this.move(x,y);await this.call('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaY,deltaX})}
    async shot(file){const v=await this.call('Page.captureScreenshot',{format:'png'});fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.from(v.data,'base64'))}
    async text(){return this.eval('document.body.innerText.slice(0,9000)')}
    async size(width=1280,height=800){await this.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})}
    close(){for(const p of this.pending.values())clearTimeout(p.t);this.pending.clear();this.socket.close()}
}
async function connect(debugPort,urlMatch){const target=await until(async()=>{const a=await(await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();return a.find(x=>x.type==='page'&&(!urlMatch||x.url.includes(urlMatch)))},'CDP target',60000);const s=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{s.once('open',r);s.once('error',j)});const c=new CDP(s);await c.call('Runtime.enable');await c.call('Page.enable');await c.call('Emulation.setFocusEmulationEnabled',{enabled:true});await c.call('Page.bringToFront');return c}
async function staticServer(runtime){const root=path.join(runtime,'web/dist');const server=http.createServer((req,res)=>{let file=path.resolve(root,'.'+decodeURIComponent((req.url||'/').split('?')[0]));if(!file.startsWith(root+path.sep)&&file!==root){res.writeHead(403);res.end();return}if(file===root||!path.extname(file))file=path.join(root,'index.html');if(!fs.existsSync(file)){res.writeHead(404);res.end();return}const mime={'.js':'application/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png'}[path.extname(file)]||'application/octet-stream';res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-store'});fs.createReadStream(file).pipe(res)});const awaitPort=await port();await new Promise(r=>server.listen(awaitPort,'127.0.0.1',r));return {server,url:'http://127.0.0.1:'+server.address().port}}
async function launchWithContext(context,label,options={}) {
    const {runtime} = context
    verifyBuild(context)
    const sourceBefore = captureSources()
    const sceneDir = scenePath(context, label)
    fs.mkdirSync(sceneDir, { recursive: true })
    const profile = createRunDirectory(path.join(sceneDir, 'profile'))
    const data = createRunDirectory(path.join(sceneDir, 'data')), conf = path.join(data, 'config')
    fs.mkdirSync(conf, { recursive: true })
    const backendPort = await port(), debugPort = await port()
    write(path.join(sceneDir,'scene.json'),{label,createdAt:new Date().toISOString(),batchId:context.batchId,buildId:context.buildId,runId:context.runId})
    write(path.join(conf,'default.yaml'),`database:\n  type: sqlite\n  sqlite:\n    filepath: ${JSON.stringify(path.join(data,'sqlite.db'))}\nyjs:\n  persistence:\n    type: leveldb\n    leveldbPath: ${JSON.stringify(path.join(data,'yjs'))}\n`)
    write(path.join(sceneDir,'source-at-run.json'),sourceBefore)
    write(path.join(sceneDir,'tools-at-run.json'),{capturedAt:sourceBefore.createdAt,buildId:context.buildId,runId:context.runId,tools:sourceBefore.tools})
    const serving = await staticServer(runtime)
    const log=fs.openSync(path.join(sceneDir,'runtime.log'),'a'),env={...process.env,PORT:String(backendPort),VITE_DEV_SERVER_URL:serving.url,CONSTELLA_STARTUP_TEST:'true',CONSTELLA_BACKEND_CWD:data,CONSTELLA_USER_CONFIG_DIR:data,CONSTELLA_CONFIG_DIR:conf,JWT_SECRET:crypto.randomBytes(48).toString('hex'),CORS_ORIGIN:`null,${serving.url}`,LOG_LEVEL:'warn',CONSTELLA_SERVER_NAME:'Constella 合成交互演示 '+label}
    delete env.ELECTRON_RUN_AS_NODE;delete env.SKIP_BACKEND
    const child=spawn(require('electron'),[path.join(runtime,'web'),`--user-data-dir=${profile}`,`--remote-debugging-port=${debugPort}`,'--remote-debugging-address=127.0.0.1','--no-first-run','--disable-background-timer-throttling'],{cwd:sceneDir,env,windowsHide:false,stdio:['ignore',log,log]})
    const startupFailure = new Promise((_, reject) => child.once('error', reject))
    let c
    try {
    c=await Promise.race([connect(debugPort,serving.url),startupFailure]);await c.size();if(!options.skipHealth)await until(async()=>{try{return(await fetch(`http://127.0.0.1:${backendPort}/health`)).ok}catch{return false}},'real isolated backend',60000)
    const app={c,child,backendPort,debugPort,url:serving.url,sceneDir,label,context,accounts:{},room:null,
        sourceGuard(){const after=captureSources();return {before:sourceBefore,after,changed:sourceDifferences(sourceBefore,after),buildId:context.buildId,runId:context.runId}},
        async api(method,route,body,token){const r=await fetch(`http://127.0.0.1:${backendPort}/api/v1${route}`,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});const v=await r.json();if(!r.ok)throw Error(`${method} ${route} ${r.status}: ${v.message}`);return v.data},
        async account(role='owner'){const username=`demo_${label.replace(/[^a-z0-9]/gi,'').slice(0,12)}_${role}`,password='Synthetic-Demo-2026';const a=await this.api('POST','/auth/register',{username,email:username+'@example.test',password});return this.accounts[role]={...a,username,password}},
        async identity(role='owner'){const a=this.accounts[role]||await this.account(role);const settings={userId:a.username,firstName:'交互演示',lastName:role,avatar:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" rx="50" fill="#667eea"/><text x="50" y="65" text-anchor="middle" font-size="42" fill="white">星</text></svg>'),theme:'light',language:'zh-CN'};await c.eval(`localStorage.setItem('settings',${JSON.stringify(JSON.stringify(settings))});localStorage.setItem('locale','zh-CN');localStorage.setItem('theme','light')`);await c.call('Page.reload');await until(()=>c.exists('.server-input'),'home');await sleep(2800);return a},
        async login(role='owner'){const a=await this.identity(role);await c.call('Page.bringToFront');await until(()=>c.eval('document.getElementById("constella-startup")?.hidden'),'startup ready before login',20000);await c.fill('.server-input',`http://127.0.0.1:${backendPort}`);await c.click('.connect-btn');await until(()=>c.exists('.login-btn'),'login');await c.fill('#login-password',a.password);await c.click('.login-btn');await until(()=>c.exists('.room-workspace-view'),'rooms',25000);return a},
        async createRoom(name='1.5.0 交互演示',accountRole='owner'){const a=this.accounts[accountRole]||await this.account(accountRole);const v=await this.api('POST','/rooms',{name,description:'仅包含合成数据的交互记录房间'},a.access_token);this.room=v.room||v;return this.room},
        async enterRoom(){await until(()=>c.exists('.room-card .card-body'),'room card');await c.click('.room-card .card-body');await until(()=>c.exists('.canvas-area'),'canvas',40000);await sleep(900)},
        async close(){try{write(path.join(sceneDir,'source-guard.json'),this.sourceGuard())}finally{c.close();stop(child);serving.server.close();fs.closeSync(log)}} }
    await until(()=>c.exists('.home-view'),'home',60000);if(!options.early)await sleep(3000);return app
    } catch(error) {
        c?.close();stop(child);serving.server.close();fs.closeSync(log)
        throw error
    }
}
async function seedNodes(app,items){const Y=serverRequire('yjs'),{WebsocketProvider}=serverRequire('y-websocket');const token=app.accounts.owner.access_token,roomId=app.room.id;const relay=await app.api('POST',`/rooms/${roomId}/relay-token`,{},token),state=await app.api('GET',`/rooms/${roomId}/collaboration-state`,undefined,token);const doc=new Y.Doc(),provider=new WebsocketProvider(`ws://127.0.0.1:${app.backendPort}/ws`,roomId,doc,{WebSocketPolyfill:WebSocket,params:{token:relay.relay_token,protocol:'1',generation:String(state.generation)},disableBc:true});provider.messageHandlers[4]=()=>undefined;await until(()=>provider.synced,'seed yjs');const nodes=doc.getMap('nodes');doc.transact(()=>{for(const [index,n] of items.entries()){const row=new Y.Map();const node={id:n.id||'demo-node-'+index,x:140+index%3*260,y:160+Math.floor(index/3)*190,width:210,height:140,rotation:0,shape:'rect',zIndex:index,fill:'#ffffff',stroke:'#667eea',...n};for(const[k,v]of Object.entries(node)){if(k==='content'){const content=new Y.Map();for(const[a,b]of Object.entries(v)){if(a==='data'){const t=new Y.Text();t.insert(0,b);row.set('contentText',t)}else content.set(a,b)}row.set(k,content)}else row.set(k,v)}nodes.set(node.id,row)}});await sleep(900);return {doc,provider,close(){provider.destroy();doc.destroy()}}}

function createHarness(context) {
    return { CDP, launch: (label, options) => launchWithContext(context, label, options),
        connect, until, sleep, port, base: context.base, deliver: context.deliver,
        runtime: context.runtime, web, workspace, write, json, seedNodes, stop, context }
}
module.exports = { createHarness, CDP, connect, until, sleep, port, write, json, seedNodes, stop, web, workspace }
