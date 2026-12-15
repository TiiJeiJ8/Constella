const {launch,connect,port,Recorder,until,sleep,stop}=require('./common.cjs')
const {launchEdge}=require('../test-support/test-runtime.cjs'),path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
;(async()=>{let app,c,r,edge,fd;try{
 app=await launch('webshell');const dp=await port();fd=fs.openSync(path.join(app.sceneDir,'edge.log'),'a')
 edge=launchEdge(dp,app.url,fd)
 c=await connect(dp,app.url);await c.size();await until(()=>c.eval('document.getElementById("constella-startup")?.hidden'),'Web startup',40000)
 r=new Recorder({...app,c},'web-shell');await r.start()
 const meta={platform:'web-edge-headless',role:'unauthenticated',verification:'asserted',input:'独立Edge profile实际生产页面，可信CDP指针/键盘',version:'existing'}
 await r.step('SHELL-037','Web首页LAN入口的实际缺省',async()=>{assert.equal(await c.exists('.refresh-icon-btn'),false);assert.equal(await c.exists('.discovery-pill'),false);assert.equal(await c.eval('typeof window.electron'),'undefined');return {body:await c.text(),electron:false,lanDiscoveryRefresh:false}},'Web不显示桌面发现刷新与服务器胶囊',{...meta,source:['web/src/views/HomeView.vue:102','web/src/views/HomeView.vue:265']})
 await c.click('.settings-btn');await until(()=>c.exists('.settings-panel'),'Web settings');await c.textClick('插件','.settings-nav button');await until(()=>c.exists('.plugin-pane'),'plugin pane settled');await sleep(350)
 await r.step('SHELL-131','Web插件页刷新和已安装标签实际点击',async()=>{
  assert.equal(await c.exists('.plugin-actions-row'),false)
  await c.click('.plugin-refresh-btn');await sleep(400)
  const tab=await c.eval('[...document.querySelectorAll(".plugin-tab")].findIndex(e=>e.textContent.includes("已安装"))');assert(tab>=0)
  await c.click('.plugin-tab:nth-child('+(tab+1)+')');await sleep(250)
  const state=await c.eval('({text:document.querySelector(".plugin-pane").innerText,selected:[...document.querySelectorAll(".plugin-tab")].filter(e=>e.getAttribute("aria-selected")==="true").map(e=>e.innerText),refreshDisabled:document.querySelector(".plugin-refresh-btn").disabled,importCards:document.querySelectorAll(".plugin-actions-row").length})')
  assert(state.selected.some(t=>t.includes('已安装')));assert.equal(state.importCards,0);assert(!state.refreshDisabled);return {...state,coverage:'实际执行刷新与已安装标签；Web桌面能力缺省，不代表Windows插件安装、原生信任或选包验收。'}
 },'显示桌面专有提示、市场占位、已安装列表；刷新可执行且不出现桌面导入卡',{...meta,source:['web/src/components/plugins/PluginCatalogPane.vue:8','web/src/components/plugins/PluginCatalogPane.vue:77','web/src/components/plugins/PluginCatalogPane.vue:470']})
 await c.press('Escape');await r.finish();r=null
 }finally{if(r)await r.finish().catch(()=>{});c?.close();stop(edge);await app?.close();if(fd!==undefined)fs.closeSync(fd)}
 process.exit(0)
})().catch(e=>{console.error(e.stack);process.exit(1)})
