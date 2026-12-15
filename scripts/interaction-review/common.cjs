// Version review adapter. Reusable application controls live in test-support.
const fs = require('node:fs'), path = require('node:path')
const { loadContext, createRunContext } = require('../test-support/run-context.cjs')
const { createHarness } = require('../test-support/app-harness.cjs')
const parent = loadContext()
const context = parent.runId ? parent : createRunContext(parent, { label: 'capture' })
const harness = createHarness(context)
const { base, deliver, write, json, sleep, workspace } = harness
// Catalog definitions are source metadata, copied once into each isolated run.
const catalogRoot = path.join(workspace, 'docs/design/reviews/v1.5.0-interactions')
if (fs.existsSync(catalogRoot)) {
    fs.mkdirSync(deliver, { recursive: true })
    for (const name of fs.readdirSync(catalogRoot).filter(name => /^(catalog-|coverage-limitations-|canvas-record-id-map|evidence-(aliases|decisions|id-corrections))/.test(name))) {
        const target = path.join(deliver, name)
        if (!fs.existsSync(target)) fs.copyFileSync(path.join(catalogRoot, name), target, fs.constants.COPYFILE_EXCL)
    }
}
process.env.CONSTELLA_REVIEW_CONTEXT = context.contextFile
class Recorder {
    constructor(app,group){this.app=app;this.c=app.c;this.group=group;this.entries=[];this.output=path.join(deliver,'records',group+'.json');this.started=Date.now();if(fs.existsSync(this.output))throw Error('Recording group already exists in this run: '+group);this.frames=[];this.lastFrame=0;this.captureDir=path.join(app.sceneDir,'captures',group);this.frameDir=path.join(this.captureDir,'frames');fs.mkdirSync(this.frameDir,{recursive:true})}
    async start(){this.c.on('Page.screencastFrame',p=>{void this.c.call('Page.screencastFrameAck',{sessionId:p.sessionId}).catch(()=>{});const t=Date.now();if(t-this.lastFrame<80)return;this.lastFrame=t;const file=path.join(this.frameDir,String(this.frames.length).padStart(6,'0')+'.jpg');fs.writeFileSync(file,Buffer.from(p.data,'base64'));this.frames.push({file,t:(t-this.started)/1000,width:p.metadata.deviceWidth,height:p.metadata.deviceHeight})});await this.c.call('Page.startScreencast',{format:'jpeg',quality:80,maxWidth:1280,maxHeight:800,everyNthFrame:1})}
    async step(id,title,action,expected,meta={}){this.c.actions=[];const preconditions=await this.c.eval(`({view:document.querySelector(".canvas-view")?"canvas":document.querySelector(".room-workspace-view")?"rooms":"other",startupHidden:document.getElementById("constella-startup")?.hidden})`).catch(()=>({}));const start=(Date.now()-this.started)/1000;let status=meta.blocked?'blocked':'observed',observation='',error;try{const result=await action();observation=typeof result==='string'?result:result?JSON.stringify(result):'操作已执行；见实际画面';await sleep(meta.settle??300)}catch(e){status=meta.blocked?'blocked':'issue';error=e.message;observation=e.message}const occurrence=this.entries.filter(e=>e.id===id).length+1,captureId=occurrence>1?id+'-'+String(occurrence).padStart(2,'0'):id;const file=`media/${this.group}/${captureId}.png`;try{await this.c.shot(path.join(deliver,file))}catch(e){observation+=' 截图失败: '+e.message}const entry={id,captureId,title,group:this.group,batchId:context.batchId,buildId:context.buildId,runId:context.runId,platform:'electron',role:'owner',version:'existing',input:'CDP trusted pointer/keyboard; native OS input not covered',source:[],verification:'manual-review',preconditions,steps:this.c.actions,...meta,expected,observation,status,error,at:new Date().toISOString(),image:file,clip:`media/${this.group}/session.webm`,start,end:(Date.now()-this.started)/1000};delete entry.settle;this.entries.push(entry);write(this.output,{group:this.group,scope:'Current full production application, real main/preload and isolated backend; not installed package.',entries:this.entries});console.log(`${id} ${status} ${title}`);return entry}
    async blocked(id,title,reason,meta={}){return this.step(id,title,async()=>reason,'需原生输入或当前不可执行的真实条件',{...meta,blocked:true,status:'blocked',observation:reason})}
    async finish(){await this.c.call('Page.stopScreencast').catch(()=>{});write(path.join(this.captureDir,'records.json'),{group:this.group,entries:this.entries});const end=(Date.now()-this.started)/1000;write(path.join(this.captureDir,'frames.json'),{group:this.group,frames:this.frames,duration:end});write(path.join(deliver,'records',this.group+'-capture.json'),{sourceBase:base,batchId:context.batchId,buildId:context.buildId,runId:context.runId,frames:this.frames.length,duration:end,width:1280,height:800,source:'Actual Chromium Page.startScreencast frames, wall-clock timestamps preserved; no performance inference',rawFrames:path.relative(base,this.frameDir).replaceAll('\\','/')});return this.app.sceneDir}
}
module.exports = { ...harness, Recorder }
