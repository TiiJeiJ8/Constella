const {Recorder,seedNodes,until,sleep,write,deliver,port,CDP}=require('./common.cjs')
const {webSession,openNode}=require('./web-session.cjs')
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{createRequire}=require('node:module')
const WebSocket=createRequire(path.resolve(__dirname,'../../../server/package.json'))('ws')
const single=process.argv.includes('--single'),group=single?'pdf-concurrent-single':'pdf-concurrent'
// Observer budgets do not change the product's 15,000ms resource deadline.
const observerBudgetMs=5000,resourceTimeoutMs=15000
;(async()=>{let app,r,fixture,observerBlocked;const held=new Map(),prints=[],editors=[],diagnostics=[],requests=[];const artifacts=path.join(deliver,'artifacts',group)
 fs.mkdirSync(artifacts,{recursive:true})
 const saveDiagnostics=()=>write(path.join(artifacts,'observer-diagnostics.json'),{at:new Date().toISOString(),mode:single?'single-popup-diagnostic':'three-document-concurrent',observerBudgetMs,productResourceTimeoutMs:resourceTimeoutMs,diagnostics,requests})
 async function observe(stage,fn,budgetMs=observerBudgetMs){const entry={stage,startedAt:new Date().toISOString(),budgetMs};diagnostics.push(entry);let timer;try{const result=await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>{const error=Error('Observer timeout '+stage+' ('+budgetMs+'ms); product resource deadline remains 15000ms');error.observerTimeout=true;reject(error)},budgetMs)})]);entry.status='observed';return result}catch(error){entry.status='unavailable';entry.error=error.message;throw error}finally{clearTimeout(timer);entry.finishedAt=new Date().toISOString();saveDiagnostics()}}
 const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
 function releaseHeld(){for(const[response,request]of held){request.releasedAt=new Date().toISOString();response.end(pixel)}held.clear();saveDiagnostics()}
 try{
  const fp=await port()
  fixture=http.createServer((req,res)=>{res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Content-Type','image/png');res.setHeader('Cache-Control','no-store');if(req.url.startsWith('/hold-')){const request={url:req.url,requestedAt:new Date().toISOString()};requests.push(request);held.set(res,request);req.on('close',()=>{request.closedAt=new Date().toISOString();held.delete(res)});return}res.end(pixel)})
  await new Promise(x=>fixture.listen(fp,'127.0.0.1',x))
  const mdA='# 并发文档甲\n\n甲的深色横向快照。\n\n```mermaid\nflowchart LR\n A[Alpha] --> B[Beta]\n```\n\n![合成等待图片甲](http://127.0.0.1:'+fp+'/hold-a.png)'
  const mdB='# 并发文档乙\n\n乙的浅色纵向快照。\n\n```mermaid\nflowchart TD\n C[Gamma] --> D[Delta]\n```\n\n![合成等待图片乙](http://127.0.0.1:'+fp+'/hold-b.png)'
  app=await webSession(single?'pdfsingle':'pdfparallel',a=>seedNodes(a,[{id:'parallel-a',x:140,y:160,content:{kind:'markdown',data:mdA}},...(single?[]:[{id:'parallel-b',x:440,y:160,content:{kind:'markdown',data:mdB}},{id:'parallel-text',x:140,y:390,content:{kind:'text',data:'并发Text文档丙\n固定浅色纵向。'}}])]))
  const c=app.c;r=new Recorder(app,group);await r.start()
  async function nativeSelect(client,selector,key){await client.click(selector);await client.press('Home');for(let n=0;n<key;n++)await client.press('ArrowDown');await client.press('Enter')}
  async function newEditor(){const created=await c.call('Target.createTarget',{url:app.url});const target=await until(async()=>(await app.targets()).find(t=>t.id===created.targetId),'new actual App tab');const client=await app.targetConnection(target);editors.push(client);await client.size();await client.call('Emulation.setFocusEmulationEnabled',{enabled:true});await until(()=>client.eval('document.getElementById("constella-startup")?.hidden'),'tab startup',40000);if(await client.exists('.room-workspace-view'))await client.click('.room-card .card-body');await until(()=>client.exists('.canvas-area'),'new tab restored real canvas',40000);await sleep(500);return client}
  async function prepareMd(client,id,dark){await openNode(client,id,'markdown');await client.click('.md-next-actions button[title="导出 Markdown 或 PDF"]');await client.fill('.md-export-settings input[type="text"]','synthetic-'+id);await client.click('.md-export-tabs button:nth-child(2)');await client.click('.segmented button:nth-child('+(dark?2:1)+')');await client.fill('.md-export-content input[type="number"]',dark?'11':'23');await client.click('.md-export-tabs button:nth-child(3)');await nativeSelect(client,'.md-export-content select:first-of-type',dark?2:1)}
  async function startOutput(client,selector,label){
   const before=new Set((await app.targets()).map(t=>t.id)),clickState={stage:label+' real UI click',startedAt:new Date().toISOString(),status:'pending'};diagnostics.push(clickState)
   // Actual CDP pointer input may wait behind window.print(). Discover the reserved
   // popup independently; do not replace, suppress or invoke the print function.
   void client.click(selector).then(()=>{clickState.status='completed';clickState.finishedAt=new Date().toISOString();saveDiagnostics()},error=>{clickState.status='failed';clickState.error=error.message;saveDiagnostics()})
   const target=await observe(label+' popup target',()=>until(async()=>(await app.targets()).find(t=>!before.has(t.id)),'actual output popup',4500))
   const socket=new WebSocket(target.webSocketDebuggerUrl);await observe(label+' CDP connection',()=>new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject)}));const print=new CDP(socket);prints.push(print);return print
  }
  async function domSnapshot(print,label){
   const {root}=await observe(label+' DOM.getDocument',()=>print.call('DOM.getDocument',{depth:-1,pierce:true}))
   const {outerHTML}=await observe(label+' DOM.getOuterHTML',()=>print.call('DOM.getOuterHTML',{nodeId:root.nodeId}))
   const nodes=[],walk=n=>{nodes.push(n);for(const child of n.children||[])walk(child);for(const child of n.shadowRoots||[])walk(child);if(n.contentDocument)walk(n.contentDocument)};walk(root)
   const attributes=n=>Object.fromEntries(Array.from({length:(n.attributes||[]).length/2},(_,i)=>[n.attributes[2*i],n.attributes[2*i+1]]))
   const text=n=>n?.nodeName==='#text'?n.nodeValue||'':n?.nodeName==='SCRIPT'||n?.nodeName==='STYLE'?'':(n?.children||[]).map(text).join(' ')
   // DOM.getDocument may omit STYLE text children even at depth -1. Read the
   // bytes of the actual popup returned by DOM.getOuterHTML, not generated HTML.
   const styles=[...outerHTML.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(match=>match[1]).join('\n'),body=nodes.find(n=>n.nodeName==='BODY')
   const svgNodes=[],walkSvg=(n,inSvg=false)=>{const inside=inSvg||n.localName==='svg';if(inside)svgNodes.push(n);for(const child of n.children||[])walkSvg(child,inside)};walkSvg(root)
   const htmlFile='artifacts/'+group+'/'+label+'.html';write(path.join(deliver,htmlFile),outerHTML)
   const result={title:text(nodes.find(n=>n.nodeName==='TITLE')),text:text(body),declaredColorScheme:styles.match(/color-scheme\s*:\s*(light|dark)\s*;/)?.[1],pageCss:styles.match(/@page\s*\{[^}]*\}/g)||[],svgIds:svgNodes.map(n=>attributes(n).id).filter(Boolean),svgCount:nodes.filter(n=>n.localName==='svg').length,plainTextDocument:nodes.some(n=>(attributes(n).class||'').split(/\s+/).includes('plain-text-document')),images:nodes.filter(n=>n.nodeName==='IMG').map(n=>({src:attributes(n).src})),htmlFile,observation:'Actual popup DOM protocol snapshot; styles read from exact DOM.getOuterHTML bytes; no generated substitute HTML.'}
   write(path.join(artifacts,label+'-snapshot.json'),result);return result
  }
  async function optionalScreenshot(print,label){const image='media/'+group+'/'+label+'.png';try{const result=await observe(label+' Page.captureScreenshot',()=>print.call('Page.captureScreenshot',{format:'png'}),2000);const target=path.join(deliver,image);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,Buffer.from(result.data,'base64'));return image}catch(error){diagnostics.push({stage:label+' optional screenshot',status:'unavailable',error:error.message});saveDiagnostics();return null}}
  const id=single?'PDF-DIAG-001':'PDF-010'
  const e=await r.step(id,single?'单个真实Web打印弹窗诊断（不代表PDF-010并发验收）':'并发Markdown深色横向与浅色纵向、Text快照',async()=>{try{
   const c2=single?null:await newEditor(),c3=single?null:await newEditor();await prepareMd(c,'parallel-a',true);if(!single){await prepareMd(c2,'parallel-b',false);await openNode(c3,'parallel-text','text');await c3.click('.text-next-actions button[title="导出文本或 PDF"]')}
   const first=await startOutput(c,'.md-export-footer .primary','output-1'),second=single?null:await startOutput(c2,'.md-export-footer .primary','output-2')
   const pending=[]
   for(const[client,index]of[[first,1],...(second?[[second,2]]:[])]){const state=await observe('output-'+index+' pending resources',()=>until(async()=>{const value=await client.eval('({images:[...document.images].map(i=>({complete:i.complete,src:i.src})),text:document.body.innerText})');return value.images.length?value:false},'actual image in output '+index,4000));assert(state.images.some(i=>!i.complete),'output '+index+' must still wait for its actual image');pending.push(state)}
   const overlapObservedAt=new Date().toISOString();assert(held.size>0,'fixture request remains pending')
   // Source edits occur while both real output Documents still wait for images.
   await until(async()=>!await c.exists('.md-export-dialog'),'first settings closed');await c.click('.md-next-editor [contenteditable="true"]');await c.press('a',2);await c.call('Input.insertText',{text:'导出后改写的甲正文'})
   const outputs=[await domSnapshot(first,'output-1')];if(second)outputs.push(await domSnapshot(second,'output-2'))
   assert(outputs[0].text.includes('并发文档甲')&&!outputs[0].text.includes('导出后改写'));assert.equal(outputs[0].declaredColorScheme,'dark');assert(outputs[0].pageCss.some(s=>s.includes('landscape')&&/margin:\s*11mm/.test(s)))
   if(second){assert(outputs[1].text.includes('并发文档乙')&&!outputs[1].text.includes('并发文档甲'));assert.equal(outputs[1].declaredColorScheme,'light');assert(outputs[1].pageCss.some(s=>s.includes('portrait')&&/margin:\s*23mm/.test(s)))}
   for(const output of outputs){assert(output.svgCount>0,'each Markdown Document has rendered Mermaid');assert.equal(new Set(output.svgIds).size,output.svgIds.length,'SVG IDs must be unique within each Document')}
   let third
   try{if(!single){third=await startOutput(c3,'.text-next-export-menu button:nth-child(2)','output-3');outputs.push(await observe('output-3 written Document',()=>until(async()=>{const output=await domSnapshot(third,'output-3');return output.plainTextDocument?output:false},'actual Text output HTML',4000)))}}finally{releaseHeld()}
   if(!single){assert(outputs[2].text.includes('并发Text文档丙'));assert(outputs[2].plainTextDocument);assert.equal(outputs[2].declaredColorScheme,'light');assert(outputs[2].pageCss.some(s=>s.includes('portrait')))}
   const secondaryImages=[];for(const[print,index]of prints.map((p,i)=>[p,i+1])){const image=await optionalScreenshot(print,'output-'+index);if(image){secondaryImages.push(image);outputs[index-1].image=image}}
   return {pending,overlapObservedAt,outputs,secondaryImages,otherClientSteps:[c2?.actions,c3?.actions].filter(Boolean),diagnostics:'artifacts/'+group+'/observer-diagnostics.json',coverage:single?'仅单弹窗实际DOM、资源等待和快照诊断；不能关闭PDF-010。':'三个完整Web应用标签页预先打开正式面板；甲乙的真实图片均待加载时修改甲源文本并读取两份实际DOM，再从正式Text面板请求第三份。验证内容、声明样式、方向、边距和各Document内SVG ID；没有替换window.print或延长真实15s期限。系统打印及保存结果未验收。'}
  }catch(error){if(error.observerTimeout){observerBlocked=error.message;return {blocked:observerBlocked,diagnostics:'artifacts/'+group+'/observer-diagnostics.json',coverage:'实际打印可能阻塞调试器；观察器超时不能判定产品失败或完整验收。'}}throw error}finally{releaseHeld()}},single?'收集真实单弹窗资料；不作为三文档并发通过证据':'每个请求保持各自内容、主题、方向、边距；各Document内SVG ID唯一；Text固定浅色纵向',{platform:'web-edge-headless',version:'v1.5.0',verification:single?'manual-review':'asserted',source:['web/src/utils/markdownExport.ts:97','web/src/utils/markdownRender.ts','web/src/utils/pdfOutputLifecycle.ts'],input:'真实UI导出；隔离图片HTTP延迟为受控条件。系统打印交互未验收。'})
  if(observerBlocked){e.status='blocked';e.verification='none';e.error=observerBlocked;write(r.output,{group,scope:'Observer could not finish after actual print; native printing remains unverified.',entries:r.entries})}
  if(e.status==='issue')throw Error(e.error)
  await r.finish();r=null
 }finally{releaseHeld();for(const p of prints){void p.call('Page.close').catch(()=>{});p.close()}for(const client of editors)client.close();if(r)await r.finish().catch(()=>{});await app?.close();for(const res of held.keys())res.destroy();fixture?.close();saveDiagnostics()}
 process.exit(observerBlocked?2:0)
})().catch(e=>{console.error(e.stack);process.exit(1)})
