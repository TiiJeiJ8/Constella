const {connect,port,until,sleep,stop}=require('../test-support/app-harness.cjs')
const {base,deliver:defaultDeliver,write}=require('./evidence-context.cjs')
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{pathToFileURL,fileURLToPath}=require('node:url'),assert=require('node:assert/strict')
const { launchEdge } = require('../test-support/test-runtime.cjs')
const deliver=path.resolve(process.argv.find(a=>a.startsWith('--delivery='))?.slice(11)||defaultDeliver),readOnly=process.argv.includes('--read-only'),output=process.argv.find(a=>a.startsWith('--output='))?.slice(9)
const reportOption=process.argv.find(a=>a.startsWith('--report='))?.slice(9),reportFile=path.resolve(reportOption||path.join(deliver,'report.html'))
if(reportOption)assert(fs.existsSync(reportFile),'explicit report exists')
;(async()=>{let edge,c,fd;const errors=[],remote=[];try{
 const manifest=JSON.parse(fs.readFileSync(path.join(deliver,'interactions.json'),'utf8'))
 const fileList=JSON.parse(fs.readFileSync(path.join(deliver,'files.json'),'utf8')).files
 const actual=[];function scan(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,item.name);if(item.isDirectory())scan(p);else if(item.name!=='files.json')actual.push(path.relative(deliver,p).replaceAll('\\','/'))}}scan(deliver);assert.deepEqual(actual.sort(),fileList.map(f=>f.path).sort(),'all delivery files listed, no missing or extra files')
 for(const f of fileList){const p=path.resolve(deliver,f.path);assert(p.startsWith(deliver+path.sep),'archive path stays inside delivery');assert(fs.existsSync(p),'exists '+f.path);assert.equal(fs.statSync(p).size,f.bytes,'bytes '+f.path);assert.equal(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),f.sha256,'hash '+f.path)}
 for(const e of manifest.entries)for(const r of e.runs){if(r.imageAvailable)assert(fs.existsSync(path.join(deliver,r.image)));for(const p of [...r.secondaryImages,...r.artifactPaths])assert(fs.existsSync(path.join(deliver,p)));if(r.clipAvailable)assert(fs.existsSync(path.join(deliver,r.clip)))}
 const dp=await port();fd=fs.openSync(path.join(base,'offline-review-edge.log'),'a');const url=pathToFileURL(path.join(deliver,'index.html')).href
 edge=launchEdge(dp,url,fd,['--allow-file-access-from-files'])
 c=await connect(dp,'index.html');c.on('Runtime.exceptionThrown',e=>errors.push(e.exceptionDetails.exception?.description||e.exceptionDetails.text));await c.call('Network.enable');c.on('Network.requestWillBeSent',e=>{if(/^https?:/.test(e.request.url))remote.push(e.request.url)})
 await c.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});await c.call('Page.reload');await c.size();await until(()=>c.exists('#list details'),'offline local JS')
 assert.equal(await c.eval('document.querySelectorAll("#list > details").length'),manifest.total)
 async function search(value){await c.eval('document.querySelector("#search").focus()');await c.press('a',2);await c.call('Input.insertText',{text:value});if(!value)await c.press('Backspace');assert.equal(await c.eval('document.querySelector("#search").value'),value,'actual focused search input');await until(()=>c.eval('document.querySelectorAll("#list > details").length==='+manifest.entries.filter(e=>!value||JSON.stringify(e).toLowerCase().includes(value.toLowerCase())).length),'search result')}
 await search('PDF-010');await c.click('#list > details > summary');assert(await c.eval('document.querySelector("#list > details").open'))
 await c.eval('Promise.all([...document.querySelectorAll("#list details[open] img")].map(e=>{e.loading="eager";return e.decode()})).then(()=>true)')
 const sampleImages=await c.eval('[...document.querySelectorAll("#list details[open] img")].map(e=>({src:e.getAttribute("src"),complete:e.complete,width:e.naturalWidth}))');assert(sampleImages.length>0&&sampleImages.every(i=>i.complete&&i.width>0),'sample images decode offline')
 await search('');await c.select('#status','blocked');assert(await c.eval('[...document.querySelectorAll("#list > details")].every(e=>e.querySelector(".badge.blocked"))'));await c.select('#status','');await c.select('#version','v1.5.0');const versionCount=await c.eval('document.querySelectorAll("#list > details").length');assert(versionCount>0);await c.select('#version','')
 await c.eval('window.scrollTo(0,0)');if(!readOnly)await c.shot(path.join(base,'verification/review-images/offline-desktop.png'))
 await c.size(390,744);const mobile=await c.eval('({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,heading:document.querySelector("h1").getBoundingClientRect().toJSON()})');assert(mobile.scrollWidth<=mobile.width+1,'mobile no horizontal overflow');if(!readOnly)await c.shot(path.join(base,'verification/review-images/offline-mobile.png'))
 await search('PDF-010');await c.click('#list > details > summary');await c.eval('document.querySelector("#list details[open] img").scrollIntoView({block:"center"})');assert(await c.eval('document.documentElement.scrollWidth<=innerWidth+1'),'open detail no mobile horizontal overflow');if(!readOnly)await c.shot(path.join(base,'verification/review-images/offline-mobile-detail.png'))
 await c.size();const sample=manifest.entries.flatMap(e=>e.runs).find(r=>r.clipAvailable);let playback=null
 if(sample){await search(sample.id);await c.click('#list > details > summary');await c.click('button[data-video]');await until(()=>c.eval('document.querySelector("video")?.readyState>=2'),'offline video decoded');await sleep(350);playback=await c.eval('(()=>{const v=document.querySelector("video");return {error:v.error?.message,duration:v.duration,width:v.videoWidth,height:v.videoHeight,time:v.currentTime}})()');assert(!playback.error&&playback.width>0);assert(playback.time>=sample.start-.1)}
 await c.call('Page.navigate',{url:pathToFileURL(path.join(deliver,'REVIEW-GUIDE.html')).href});await until(()=>c.eval('document.title.includes("审阅导读")'),'offline review guide');await c.size(390,744);const guideMobile=await c.eval('({width:innerWidth,scrollWidth:document.documentElement.scrollWidth})');assert(guideMobile.scrollWidth<=guideMobile.width+1,'guide mobile no horizontal overflow');if(!readOnly)await c.shot(path.join(base,'verification/review-images/offline-guide-mobile.png'))
 let report=null
 if(fs.existsSync(reportFile)){
  const reportUrl=pathToFileURL(reportFile).href,reportRoot=path.dirname(reportFile)
  await c.call('Page.navigate',{url:reportUrl});await until(()=>c.eval('document.readyState==="complete"&&document.body.innerText.length>200&&!!document.querySelector("h1")'),'offline stage report content')
  const reportLinks=await c.eval('[...document.querySelectorAll("a[href],img[src],script[src],link[href],video[src],source[src]")].map(e=>({tag:e.tagName,attribute:e.hasAttribute("src")?"src":"href",value:e.getAttribute(e.hasAttribute("src")?"src":"href")}))')
  const localLinks=[],externalLinks=[]
  for(const link of reportLinks){
   if(!link.value||link.value.startsWith('data:'))continue
   const resolved=new URL(link.value,reportUrl)
   if(/^https?:$/.test(resolved.protocol)){assert.equal(link.tag,'A','report dependencies and media stay offline');externalLinks.push(resolved.href);continue}
   assert.equal(resolved.protocol,'file:','report link uses file or HTTP(S) '+link.value)
   const target=fileURLToPath(resolved),inside=root=>{const relative=path.relative(root,target);return relative!== '..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)}
   assert(inside(deliver)||inside(reportRoot),'report local target stays within report/evidence roots '+link.value);assert(fs.existsSync(target),'report local link exists '+link.value)
   if(resolved.hash.length>1){const id=decodeURIComponent(resolved.hash.slice(1));if(path.resolve(target)===path.resolve(reportFile))assert(await c.eval('!!document.getElementById('+JSON.stringify(id)+')'),'report fragment exists '+link.value);else if(path.resolve(target)===path.join(deliver,'index.html'))assert(manifest.entries.some(entry=>entry.id===id),'linked review item exists '+link.value);else if(/\.html?$/i.test(target)){const escaped=id.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');assert(new RegExp('\\bid=["\\\']'+escaped+'["\\\']').test(fs.readFileSync(target,'utf8')),'linked HTML fragment exists '+link.value)}}
   localLinks.push(link.value)
  }
  await c.eval('Promise.all([...document.images].map(e=>{e.loading="eager";return e.decode()})).then(()=>true)')
  const decodedImages=await c.eval('[...document.images].map(e=>({src:e.getAttribute("src"),complete:e.complete,width:e.naturalWidth,height:e.naturalHeight}))');assert(decodedImages.every(image=>image.complete&&image.width>0&&image.height>0),'all report images decode offline')
  await c.size();await c.eval('scrollTo(0,0)');const desktop=await c.eval('({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,title:document.title,heading:document.querySelector("h1").innerText})');assert(desktop.title&&desktop.heading);assert(desktop.scrollWidth<=desktop.width+1,'report desktop no horizontal overflow');if(!readOnly)await c.shot(path.join(base,'verification/review-images/offline-report-desktop.png'))
  await c.size(390,744);const mobileReport=await c.eval('({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,heading:document.querySelector("h1").getBoundingClientRect().toJSON()})');assert(mobileReport.scrollWidth<=mobileReport.width+1,'report mobile no horizontal overflow');if(!readOnly)await c.shot(path.join(base,'verification/review-images/offline-report-mobile.png'))
  report={file:reportFile,desktop,mobile:mobileReport,localLinksChecked:localLinks.length,externalLinks,decodedImages,offline:true}
 }
 assert.equal(errors.length,0,'review runtime errors');assert.equal(remote.length,0,'review requires no remote requests')
 const result={at:new Date().toISOString(),passed:true,hashesChecked:fileList.length,fileSetExact:true,offline:true,search:true,filters:true,details:true,versionCount,sampleImages,mobile,guideMobile,report,playback,errors,remote,readOnly,images:readOnly?[]:['verification/review-images/offline-desktop.png','verification/review-images/offline-mobile.png','verification/review-images/offline-mobile-detail.png','verification/review-images/offline-guide-mobile.png',...(report?['verification/review-images/offline-report-desktop.png','verification/review-images/offline-report-mobile.png']:[])]}
 if(!readOnly||output)write(output||path.join(base,'verification/offline-review.json'),result)
 console.log(JSON.stringify({passed:true,hashes:fileList.length,mobile,guideMobile,report,playback,readOnly}))
 }finally{c?.close();stop(edge);if(fd!==undefined)fs.closeSync(fd)}
})().catch(e=>{console.error(e.stack);process.exitCode=1})
