const {Recorder,seedNodes,until,sleep,write,deliver,port}=require('./common.cjs')
const {webSession,openNode}=require('./web-session.cjs')
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict')
;(async()=>{let app,r,fixture;const held=new Set(),prints=[],editors=[];try{
 const fp=await port(),pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
 fixture=http.createServer((req,res)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Content-Type','image/png');if(req.url.startsWith('/hold')){held.add(res);req.on('close',()=>held.delete(res));return}res.end(pixel)});await new Promise(x=>fixture.listen(fp,'127.0.0.1',x))
 const mdA='# 并发文档甲\n\n甲的深色横向快照。\n\n```mermaid\nflowchart LR\n A[Alpha] --> B[Beta]\n```\n\n![合成等待图片](http://127.0.0.1:'+fp+'/hold.png)'
 const mdB='# 并发文档乙\n\n乙的浅色纵向快照。\n\n```mermaid\nflowchart TD\n C[Gamma] --> D[Delta]\n```'
 app=await webSession('pdfparallel',a=>seedNodes(a,[{id:'parallel-a',x:140,y:160,content:{kind:'markdown',data:mdA}},{id:'parallel-b',x:440,y:160,content:{kind:'markdown',data:mdB}},{id:'parallel-text',x:140,y:390,content:{kind:'text',data:'并发Text文档丙\n固定浅色纵向。'}}]))
 const c=app.c,artifacts=path.join(deliver,'artifacts/pdf-concurrent');fs.mkdirSync(artifacts,{recursive:true})
 r=new Recorder(app,'pdf-concurrent-boundary');await r.start()
 const adapterMessages=[],progress=[]
 async function observePrintBoundary(client){
  await client.eval(`(()=>{const open=window.open.bind(window);window.__reviewPrintTargets=[];window.open=(...args)=>{const p=open(...args);if(p){p.__reviewPrintBoundary=true;p.print=()=>{p.__reviewPrintRequested=(p.__reviewPrintRequested||0)+1};window.__reviewPrintTargets.push(p)}return p};return true})()`)
  adapterMessages.push({boundary:'Native window.open still creates the real auxiliary window; returned window.print replaced synchronously before product resumes.',at:new Date().toISOString()})
 }
 async function nativeSelect(client,selector,key){await client.click(selector);await client.press('Home');for(let n=0;n<key;n++)await client.press('ArrowDown');await client.press('Enter')}
 async function newEditor(){const created=await c.call('Target.createTarget',{url:app.url});const target=await until(async()=>(await app.targets()).find(t=>t.id===created.targetId),'new actual App tab');const client=await app.targetConnection(target);editors.push(client);await client.size();await client.call('Emulation.setFocusEmulationEnabled',{enabled:true});await until(()=>client.eval('document.getElementById("constella-startup")?.hidden'),'tab startup',40000);if(await client.exists('.room-workspace-view'))await client.click('.room-card .card-body');await until(()=>client.exists('.canvas-area'),'new tab restored real canvas',40000);await sleep(500);return client}
 async function prepareMd(client,id,dark){
  await openNode(client,id,'markdown');await client.click('.md-next-actions button[title="导出 Markdown 或 PDF"]');await client.fill('.md-export-settings input[type="text"]','synthetic-'+id)
  await client.click('.md-export-tabs button:nth-child(2)');await client.click('.segmented button:nth-child('+(dark?2:1)+')');await client.fill('.md-export-content input[type="number"]',dark?'11':'23')
  await client.click('.md-export-tabs button:nth-child(3)');await nativeSelect(client,'.md-export-content select:first-of-type',dark?2:1)
 }
 async function startOutput(client,selector){const before=new Set((await app.targets()).map(t=>t.id));await client.click(selector);const target=await until(async()=>(await app.targets()).find(t=>!before.has(t.id)),'actual output popup');const print=await app.targetConnection(target);prints.push(print);return print
 }
 const e=await r.step('PDF-010','受控print调用边界下三个完整应用并发快照',async()=>{
  const c2=await newEditor(),c3=await newEditor();await prepareMd(c,'parallel-a',true);await prepareMd(c2,'parallel-b',false);await openNode(c3,'parallel-text','text');await c3.click('.text-next-actions button[title="导出文本或 PDF"]')
  for(const client of [c,c2,c3])await observePrintBoundary(client)
  const first=await startOutput(c,'.md-export-footer .primary')
  progress.push({stage:'first-created',at:Date.now(),boundary:await first.eval('window.__reviewPrintBoundary')})
  const second=await startOutput(c2,'.md-export-footer .primary')
  const third=await startOutput(c3,'.text-next-export-menu button:nth-child(2)')
  await until(()=>first.eval('document.images.length>0'),'first output contains image')
  const pendingBefore=await first.eval('({images:[...document.images].map(i=>({complete:i.complete,src:i.src})),text:document.body.innerText})')
  progress.push({stage:'all-created',at:Date.now(),held:held.size})
  assert(pendingBefore.images.some(i=>!i.complete),'first request must remain pending before second starts')
  // All dialogs were prepared before any request, keeping the real 15s deadline.
  await until(async()=>!await c.exists('.md-export-dialog'),'first settings closed');await sleep(250);await c.click('.md-next-editor [contenteditable="true"]');await c.press('a',2);await c.call('Input.insertText',{text:'导出后改写的甲正文'})
  for(const response of held)response.end(pixel)
  progress.push({stage:'responses-released',at:Date.now(),held:held.size})
  await until(()=>first.eval('[...document.images].every(i=>i.complete)'),'release held resource')
  await until(()=>second.eval('document.querySelectorAll("svg").length>0'),'second mermaid actual render')
  await until(()=>third.exists('.plain-text-document'),'third text output')
  const outputs=[],secondaryImages=[]
  for(const [i,print]of prints.entries()){
   const data=await print.eval('({title:document.title,text:document.body.innerText,colorScheme:getComputedStyle(document.documentElement).colorScheme,printBoundary:window.__reviewPrintBoundary,printCalls:window.__reviewPrintRequested||0,styles:[...document.querySelectorAll("style")].map(e=>e.textContent).join("\\n"),svgIds:[...document.querySelectorAll("svg[id]")].map(e=>e.id),svgCount:document.querySelectorAll("svg").length,html:document.documentElement.outerHTML})')
   assert(data.printBoundary,'controlled boundary must be installed before print');assert.equal(data.printCalls,1)
   const htmlFile='artifacts/pdf-concurrent/output-'+(i+1)+'.html';write(path.join(deliver,htmlFile),data.html);delete data.html
   const image='media/pdf-concurrent/output-'+(i+1)+'.png';await print.shot(path.join(deliver,image));secondaryImages.push(image)
   const pageCss=data.styles.match(/@page\s*\{[^}]*\}/g)||[]
   outputs.push({...data,styles:undefined,pageCss,htmlFile,image})
  }
  assert(outputs[0].text.includes('并发文档甲')&&!outputs[0].text.includes('导出后改写'))
  assert(outputs[1].text.includes('并发文档乙')&&!outputs[1].text.includes('并发文档甲'))
  assert(outputs[2].text.includes('并发Text文档丙'))
  assert.equal(outputs[0].colorScheme,'dark');assert.equal(outputs[1].colorScheme,'light');assert.equal(outputs[2].colorScheme,'light')
  assert(outputs[0].pageCss.some(s=>s.includes('landscape')));assert(outputs[1].pageCss.some(s=>s.includes('portrait')))
  assert(outputs[0].svgCount>0&&outputs[1].svgCount>0)
  assert(!outputs[0].svgIds.some(id=>outputs[1].svgIds.includes(id)),'separate mermaid SVG ids')
  return {pendingBefore,outputs,secondaryImages,adapterMessages,progress,otherClientSteps:[c2.actions,c3.actions],coverage:'三个完整Web应用正式导出面板；window.open包装仍调用原生open预约真实辅助窗口，仅在同步返回前把辅助窗口print替换为计数，不弹系统打印。内容构建、资源等待、15s期限与快照逻辑使用当前产品。此为受控打印适配边界补充，原完整并发读回超时保留。'}
 },'受控print调用边界下各内容、主题、方向、边距及Mermaid ID独立；Text浅色纵向',{platform:'web-edge-headless-controlled-print-boundary',version:'v1.5.0',verification:'asserted-boundary',source:['web/src/utils/markdownExport.ts:97','web/src/utils/markdownRender.ts','web/src/utils/pdfOutputLifecycle.ts'],input:'真实UI并发导出；辅助窗口window.print替换为调用观察器，明确属于受控替代；不证明原生打印。'})
 write(path.join(deliver,'artifacts/pdf-concurrent/boundary-progress.json'),{adapterMessages,progress,error:e.error});if(e.status==='issue')throw Error(e.error)
 await r.finish();r=null
 }finally{for(const p of prints){await p.call('Page.close').catch(()=>{});p.close()}for(const client of editors)client.close();if(r)await r.finish().catch(()=>{});await app?.close();for(const res of held)res.destroy();fixture?.close()}
 process.exit(0)
})().catch(e=>{console.error(e.stack);process.exit(1)})
