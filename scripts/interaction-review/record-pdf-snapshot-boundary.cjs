const {Recorder,seedNodes,until,sleep,write,deliver}=require('./common.cjs')
const {webSession,openNode}=require('./web-session.cjs'),{input}=require('./supplement-input.cjs')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
;(async()=>{let app,r;const peers=[],outputs=[];try{
 app=await webSession('pdfsnapshot',a=>seedNodes(a,[
  {id:'snapshot-a',x:140,y:160,fill:'#7953a8',content:{kind:'markdown',data:'# 并发快照甲\n\n甲独立正文\n\n```mermaid\nflowchart LR\n A[Alpha] --> B[Beta]\n```'}},
  {id:'snapshot-b',x:440,y:160,fill:'#3d866b',content:{kind:'markdown',data:'# 并发快照乙\n\n乙独立正文\n\n```mermaid\nflowchart TD\n C[Gamma] --> D[Delta]\n```'}},
  {id:'snapshot-text',x:140,y:390,fill:'#5668bb',content:{kind:'text',data:'并发快照丙\nText固定浅色纵向。'}}]))
 const c=app.c;r=new Recorder(app,'pdf-snapshot-boundary');await r.start()
 async function tab(){const {targetId}=await c.call('Target.createTarget',{url:app.url});const t=await until(async()=>(await app.targets()).find(t=>t.id===targetId),'actual additional app tab');const p=await app.targetConnection(t);peers.push(p);await p.size();await p.call('Emulation.setFocusEmulationEnabled',{enabled:true});await until(()=>p.eval('document.getElementById("constella-startup")?.hidden'),'new app ready',40000);await until(()=>p.exists('.canvas-area'),'restored actual room',40000);return p}
 async function bridge(p){await p.eval(`window.__reviewPdf=[];window.electron={exportDocumentPdf:payload=>new Promise(resolve=>{window.__reviewPdf.push({payload:JSON.parse(JSON.stringify(payload)),resolve})})}`)}
 async function prepare(p,id,dark){await openNode(p,id,'markdown');await p.click('.md-next-actions button[title="导出 Markdown 或 PDF"]');await p.fill('.md-export-settings input[type="text"]','synthetic-'+id);await p.click('.md-export-tabs button:nth-child(2)');await p.click('.segmented button:nth-child('+(dark?2:1)+')');await p.fill('.md-export-content input[type="number"]',dark?'11':'23');await p.click('.md-export-tabs button:nth-child(3)');await p.click('.md-export-content select:first-of-type');await input(p).key('Home');for(let i=0;i<(dark?2:1);i++)await input(p).key('ArrowDown');await input(p).key('Enter')}
 const e=await r.step('PDF-010','三个正式编辑器请求的受控PDF适配边界快照',async()=>{
  const b=await tab(),t=await tab();for(const p of [c,b,t])await bridge(p)
  await prepare(c,'snapshot-a',true);await prepare(b,'snapshot-b',false);await openNode(t,'snapshot-text','text');await t.click('.text-next-actions button[title="导出文本或 PDF"]')
  await c.click('.md-export-footer .primary');await b.click('.md-export-footer .primary');await t.click('.text-next-export-menu button:nth-child(2)')
  for(const p of [c,b,t])await until(()=>p.eval('window.__reviewPdf.length===1'),'adapter payload built',20000)
  await until(async()=>!await c.exists('.md-export-dialog'));await c.click('.md-next-editor [contenteditable="true"]');await c.press('a',2);await c.call('Input.insertText',{text:'请求发出后修改的源文'})
  const documents=[]
  for(const [i,p]of [c,b,t].entries()){
   const payload=await p.eval('window.__reviewPdf[0].payload');assert(payload.html.includes(['并发快照甲','并发快照乙','并发快照丙'][i]));assert(!payload.html.includes('请求发出后修改'))
   const file='artifacts/pdf-snapshot-boundary/output-'+(i+1)+'.html';write(path.join(deliver,file),payload.html)
   const {targetId}=await c.call('Target.createTarget',{url:'data:text/html;charset=utf-8,'+encodeURIComponent(payload.html)});const target=await until(async()=>(await app.targets()).find(t=>t.id===targetId),'output inspection document');const out=await app.targetConnection(target);outputs.push(out);await out.size();await until(()=>out.eval('document.readyState==="complete"'),'output ready');await out.eval('document.fonts.ready.then(()=>true)')
   const state=await out.eval('({text:document.body.innerText,colorScheme:getComputedStyle(document.documentElement).colorScheme,pageCss:[...document.querySelectorAll("style")].flatMap(s=>s.textContent.match(/@page\\s*\\{[^}]*\\}/g)||[]),svgIds:[...document.querySelectorAll("svg[id]")].map(e=>e.id)})')
   const image='media/pdf-snapshot-boundary/output-'+(i+1)+'.png';await out.shot(path.join(deliver,image));const pdf=await out.call('Page.printToPDF',{printBackground:true,preferCSSPageSize:true});const pdfFile='artifacts/pdf-snapshot-boundary/output-'+(i+1)+'.pdf';fs.writeFileSync(path.join(deliver,pdfFile),Buffer.from(pdf.data,'base64'))
   documents.push({file,pdfFile,image,fileName:payload.fileName,orientation:payload.orientation,...state})
  }
  assert.equal(documents[0].colorScheme,'dark');assert.equal(documents[1].colorScheme,'light');assert.equal(documents[2].colorScheme,'light');assert.equal(documents[0].orientation,'landscape');assert.equal(documents[1].orientation,'portrait');assert(documents[0].pageCss.some(s=>s.includes('11mm')));assert(documents[1].pageCss.some(s=>s.includes('23mm')));assert(documents[0].svgIds.length&&documents[1].svgIds.length);for(const d of documents)assert.equal(new Set(d.svgIds).size,d.svgIds.length)
  for(const p of [c,b,t])await p.eval('window.__reviewPdf[0].resolve({status:"canceled"});true')
  return {documents,secondaryImages:documents.map(d=>d.image),otherClientSteps:[b.actions,t.actions],coverage:'三个完整生产应用标签页真实UI请求。受控替代仅为renderer的electron PDF适配函数：保存payload并挂起结果，然后返回canceled。构建、Mermaid、快照与设置用当前产品；产物另由Chromium Page.printToPDF生成，无系统保存、IPC或15秒资源等待验收含义；原完整Web并发CDP超时仍受阻。同一SVG id可在不同Document重复；只核每个Document内唯一，不能作为同一renderer模块队列并发ID隔离证明。首轮工具误断言跨Document全局ID不同，保留历史失败。'}
 },'受控PDF适配边界下内容、主题、方向、边距各自保留；Mermaid在各Document内有效；真实PDF制品可审阅',{platform:'web-production-with-controlled-pdf-adapter',role:'owner',version:'v1.5.0',verification:'asserted-boundary',source:['web/src/utils/markdownExport.ts:97','web/src/utils/markdownRender.ts','web/src/utils/pdfOutputLifecycle.ts'],input:'真实CDP UI；仅PDF交付适配器受控替代，明确不是完整Electron/native验收'})
 if(e.status==='issue')throw Error(e.error);await r.finish();r=null
 }finally{for(const p of outputs){await p.call('Page.close').catch(()=>{});p.close()}for(const p of peers)p.close();if(r)await r.finish().catch(()=>{});await app?.close()}
 process.exit(0)
})().catch(e=>{console.error(e.stack);process.exit(1)})
