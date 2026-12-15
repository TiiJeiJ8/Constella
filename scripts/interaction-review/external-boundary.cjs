// Standalone recorder helper. Adds a main inspector argument to this process's
// common launcher without changing common.cjs or the production application.
const cp=require('node:child_process'),path=require('node:path'),{createRequire}=require('node:module')
const nativeSpawn=cp.spawn
let nextInspectorPort=null
cp.spawn=function(file,args,options){
  const samePath=(left,right)=>typeof left==='string'&&path.resolve(left).toLowerCase()===path.resolve(right).toLowerCase()
  if(nextInspectorPort&&Array.isArray(args)&&samePath(args[0],path.join(common.runtime,'web'))){
    const inspectorPort=nextInspectorPort;nextInspectorPort=null
    return nativeSpawn(file,[...args,`--inspect=127.0.0.1:${inspectorPort}`],{...options,windowsHide:true})
  }
  return nativeSpawn(file,args,options)
}
const common=require('./common.cjs')
cp.spawn=nativeSpawn
const WebSocket=createRequire(path.join(common.workspace,'server/package.json'))('ws')
async function launchBoundary(label){
  const inspectorPort=await common.port();nextInspectorPort=inspectorPort
  let app,main
  try{
    app=await common.launch(label)
    const target=await common.until(async()=>{try{return(await(await fetch(`http://127.0.0.1:${inspectorPort}/json/list`)).json())[0]}catch{return null}},'new scene main inspector',15000)
    const socket=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject)})
    main=new common.CDP(socket);await main.call('Runtime.enable')
    await main.eval(`(()=>{const require=process.getBuiltinModule('module').createRequire(${JSON.stringify(path.join(common.runtime,'web/package.json'))});const {shell,BrowserWindow}=require('electron');globalThis.__reviewExternalTargets=[];globalThis.__reviewNativeOpenExternal=shell.openExternal;shell.openExternal=async function(url){globalThis.__reviewExternalTargets.push({kind:'shell.openExternal',url:String(url)});return undefined};for(const w of BrowserWindow.getAllWindows())w.webContents.setWindowOpenHandler(({url})=>{globalThis.__reviewExternalTargets.push({kind:'window-open',url});return{action:'deny'}});return true})()`)
    app.externalTargets=()=>main.eval('globalThis.__reviewExternalTargets.slice()')
    app.clearExternalTargets=()=>main.eval('globalThis.__reviewExternalTargets.length=0;true')
    const close=app.close.bind(app)
    app.close=async()=>{try{await main.eval(`(()=>{const require=process.getBuiltinModule('module').createRequire(${JSON.stringify(path.join(common.runtime,'web/package.json'))});require('electron').shell.openExternal=globalThis.__reviewNativeOpenExternal;return true})()`)}finally{main.close();await close()}}
    app.externalBoundary='Actual UI → unchanged renderer/preload/IPC → main dependency boundary. shell.openExternal and window-open targets are captured and prevented from OS/new-window handoff; no native browser success is claimed.'
    return app
  }catch(error){main?.close();await app?.close();throw error}finally{nextInspectorPort=null}
}
module.exports={...common,launchBoundary}
