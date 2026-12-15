const {launch,connect,port,until,sleep,stop,CDP}=require('./common.cjs')
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module')
const { launchEdge } = require('../test-support/test-runtime.cjs')
const WebSocket=createRequire(path.resolve(__dirname,'../../../server/package.json'))('ws')
async function webSession(label,prepare){
 const app=await launch(label),account=await app.account();await app.createRoom('Web隔离交互 '+label)
 const seed=await prepare(app)
 const debugPort=await port(),log=fs.openSync(path.join(app.sceneDir,'edge.log'),'a')
 const child=launchEdge(debugPort,app.url,log)
 const c=await connect(debugPort,app.url);const click=c.click.bind(c);c.click=async(selector,options)=>{await until(()=>c.eval(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.width>0&&r.height>0&&(h===e||e.contains(h))})()`),'real hit '+selector,12000);return click(selector,options)};await c.size();await until(()=>c.exists('.server-input'),'web home',40000)
 await c.eval(`localStorage.setItem('settings',${JSON.stringify(JSON.stringify({userId:account.username,firstName:'合成Web',lastName:'owner',theme:'light',language:'zh-CN'}))});localStorage.setItem('locale','zh-CN');localStorage.setItem('theme','light')`)
 await c.call('Page.reload');await until(()=>c.eval('document.getElementById("constella-startup")?.hidden'),'startup hidden',40000)
 await c.fill('.server-input','http://127.0.0.1:'+app.backendPort);await c.click('.connect-btn');await until(()=>c.exists('.login-btn'));await c.fill('#login-password',account.password);await c.click('.login-btn');await until(()=>c.exists('.room-workspace-view'));await c.click('.room-card .card-body');await until(()=>c.exists('.canvas-area'),'web canvas',40000);await sleep(900)
 const targets=async()=>(await(await fetch('http://127.0.0.1:'+debugPort+'/json/list')).json()).filter(t=>t.type==='page')
 const targetConnection=async target=>{const socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{socket.once('open',r);socket.once('error',j)});const targetC=new CDP(socket);await targetC.call('Page.enable');await targetC.call('Runtime.enable');return targetC}
 return {...app,c,seed,debugPort,targets,targetConnection,async close(){c.close();stop(child);seed?.close();await app.close();fs.closeSync(log)}}
}
async function fileInput(c,selector,file){
 const {root}=await c.call('DOM.getDocument',{depth:-1}),{nodeId}=await c.call('DOM.querySelector',{nodeId:root.nodeId,selector})
 if(!nodeId)throw Error('Missing file input '+selector)
 c.actions.push({action:'controlled-file-input',selector,file:path.basename(file),nativeChooser:false})
 await c.call('DOM.setFileInputFiles',{nodeId,files:[file]})
}
async function closeEditor(c){if(await c.exists('.md-export-dialog')){await c.click('.md-export-close');await until(async()=>!await c.exists('.md-export-dialog'))}for(const layer of ['.md-next-layer','.text-next-layer'])if(await c.exists(layer)){await c.press('Escape');await until(async()=>!await c.exists(layer),'closed '+layer);await sleep(200)}}
async function openNode(c,id,type){await closeEditor(c);const p=await c.rect(`.node-content-overlay[data-node-id="${id}"]`);await c.mouse(p.x,p.y);await sleep(70);await c.mouse(p.x,p.y,'left',2);await until(()=>c.exists(type==='text'?'.text-next-textarea':'.md-next-editor'),'editor opened');await sleep(350)}
module.exports={webSession,fileInput,openNode,closeEditor}
