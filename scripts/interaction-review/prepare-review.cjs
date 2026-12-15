const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {base,deliver,workspace,write,json,context,captureKey,captureMetadata,sourceSnapshot}=require('./evidence-context.cjs')
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const exists=p=>!!p&&fs.existsSync(path.join(deliver,p))
const safeJson=p=>fs.existsSync(p)?json(p):null
const source=sourceSnapshot().value
const changed=Object.entries(source.sources).filter(([p,h])=>!fs.existsSync(path.join(workspace,p))||hash(path.join(workspace,p))!==h).map(([p])=>p)
const selections=safeJson(path.join(deliver,'provenance/selected-runs.json'))?.runs||[]
const sameSources=(left,right)=>!!left&&!!right&&Object.keys(left).length>0&&Object.keys(left).length===Object.keys(right).length&&Object.keys(left).every(key=>left[key]===right[key])
const runSources=new Map(selections.map(run=>{
 const files=run.provenanceFiles||[],sources=files.filter(f=>f.kind==='product-source-at-run'),guards=files.filter(f=>f.kind==='source-guard')
 const intact=files.length>0&&files.every(f=>exists(f.file)&&hash(path.join(deliver,f.file))===f.sha256)
 const sceneChecks=sources.map(file=>{const guardFile=guards.find(f=>path.dirname(f.file)===path.dirname(file.file)),stored=safeJson(path.join(deliver,file.file)),snapshot=file.selector==='before'?stored?.before:stored,guard=guardFile?safeJson(path.join(deliver,guardFile.file)):null;return {scene:path.dirname(file.file),sourceFile:file.file,sourceSelector:file.selector||null,guardFile:guardFile?.file||null,stable:!!guard&&guard.buildId===run.buildId&&guard.runId===run.runId&&Array.isArray(guard.changed)&&!guard.changed.length&&sameSources(guard.before?.sources,guard.after?.sources)&&sameSources(snapshot?.sources,guard.before?.sources),matchesCurrentBuild:sameSources(snapshot?.sources,source.sources)}})
 const scenesComplete=Array.isArray(run.scenes)&&run.scenes.length>0&&run.scenes.every(scene=>sceneChecks.some(check=>check.scene.endsWith('/'+scene)))
 return [run.runId,{runId:run.runId,buildId:run.buildId,provenanceFiles:files,sceneChecks,scenes:run.scenes||[],scenesComplete,intact,guardStable:intact&&scenesComplete&&sceneChecks.length>0&&guards.length===sceneChecks.length&&sceneChecks.every(s=>s.stable),matchesCurrentBuild:sceneChecks.length>0&&sceneChecks.every(s=>s.matchesCurrentBuild)}]
}))
function evidenceSource(record){
 const provenance=runSources.get(record.runId),kind=record.historical||captures.get(record.group)?.historical?'historical-import':record.buildId&&record.runId?(record.buildId===context.buildId?'current-build-run':'earlier-build-run'):'unscoped-run'
 return {kind,batchId:record.importedBatchId||record.batchId||null,buildId:record.buildId||null,runId:record.runId||null,guardStable:provenance?.guardStable||false,matchesCurrentBuild:provenance?.matchesCurrentBuild||false,currentBuildEligible:kind==='current-build-run'&&!changed.length&&!!provenance?.guardStable&&!!provenance?.matchesCurrentBuild,provenanceFiles:provenance?.provenanceFiles||[]}
}
const resolutionEligible=record=>record.evidenceSource?.currentBuildEligible&&record.status==='observed'&&(record.verification==='asserted'||record.triage?.kind==='verified-resolution')
const catalog=[]
for(const file of fs.readdirSync(deliver).filter(n=>/^catalog-.*\.md$/.test(n))){
 for(const line of fs.readFileSync(path.join(deliver,file),'utf8').split(/\r?\n/)){
  const cells=line.split('|').slice(1,-1).map(s=>s.trim())
  if(!/^[A-Z][A-Z-]*-\d{3}$/.test(cells[0]||'')||catalog.some(e=>e.id===cells[0]))continue
  catalog.push({id:cells[0],title:cells[1],cells:cells.slice(2),sourceCatalog:file})
 }
}
assert.equal(new Set(catalog.map(e=>e.id)).size,catalog.length)
const decisions=json(path.join(deliver,'evidence-decisions.json')),excluded=[]
const coverageLimitations=fs.readdirSync(deliver).filter(n=>/^coverage-limitations-.*\.json$/.test(n)).flatMap(n=>(safeJson(path.join(deliver,n))?.limitations||[]).map(e=>({...e,sourceFile:n})))
const coverageScopes=fs.readdirSync(deliver).filter(n=>/^coverage-limitations-.*\.json$/.test(n)).map(n=>{const d=safeJson(path.join(deliver,n));return {sourceFile:n,scope:d?.scope,scopeNotes:d?.scopeNotes,semantics:d?.semantics,classifications:d?.classifications||d?.classificationLegend,reviewState:d?.reviewState,preparedNotExecuted:d?.preparedNotExecuted,sourceFindings:d?.sourceFindings}})
const mappings=[...(safeJson(path.join(deliver,'evidence-id-corrections.json'))?.rules||[]),...(safeJson(path.join(deliver,'canvas-record-id-map.json'))?.rules||[])]
const proofs=new Map(),captures=new Map()
for(const name of fs.readdirSync(path.join(deliver,'records'))){
 if(name.endsWith('-capture.json'))captures.set(name.slice(0,-13),json(path.join(deliver,'records',name)))
 if(name.endsWith('-video.json'))proofs.set(name.slice(0,-11),json(path.join(deliver,'records',name)))
}
const aliasRules=safeJson(path.join(deliver,'evidence-aliases.json'))?.rules||[]
const recordFiles=fs.readdirSync(path.join(deliver,'records')).filter(n=>n.endsWith('.json')&&!/(?:-capture|-video|-gif|-harness)\.json$|^pilot/.test(n)).sort((a,b)=>a==='imported-history.json'?-1:b==='imported-history.json'?1:a.localeCompare(b))
const records=[]
function decisionMatches(r,e,file){
 if(r.file!==file && r.file!==e.originalRecordFile || r.ids&&!r.ids.includes(e.id)||r.titleEquals&&r.titleEquals!==e.title)return false
 if(r.appliesAfter&&new Date(e.at)<new Date(r.appliesAfter))return false
 if(r.runId && r.runId!==e.runId || r.captureId && r.captureId!==(e.captureId||e.id) || r.at && r.at!==e.at)return false
 const before=r.appliesBefore || (!r.runId && !r.at ? decisions.updatedAt : null)
 return !before||new Date(e.at)<=new Date(before)
}
function aliasMatches(a,e,file){if(a.file!==file&&a.file!==e.originalRecordFile||a.rawId!==(e.originalId||e.id)||a.titleEquals!==e.title)return false;if(a.appliesAfter&&new Date(e.at)<new Date(a.appliesAfter)||a.appliesBefore&&new Date(e.at)>new Date(a.appliesBefore))return false;if((a.requiredStatus||a.status)&&(a.requiredStatus||a.status)!==e.status)return false;if(a.requiredObservation){let observation;try{observation=JSON.parse(e.observation)}catch{return false}if(Object.entries(a.requiredObservation).some(([k,v])=>JSON.stringify(observation[k])!==JSON.stringify(v)))return false}return !a.observationIncludes||e.observation.includes(a.observationIncludes)}
for(const file of recordFiles)for(const original of json(path.join(deliver,'records',file)).entries||[]){
 const e={...original,recordFile:'records/'+file}
 e.evidenceSource=evidenceSource(e)
 if(records.some(r=>r.id===e.id&&r.group===e.group&&(r.captureId||r.id)===(e.captureId||e.id)&&r.at===e.at))continue
 const mapping=mappings.find(m=>m.file===file&&(m.id||m.rawId)===e.id&&(!m.titleIncludes||e.title.includes(m.titleIncludes))&&(!m.titlePredicate?.equals||e.title===m.titlePredicate.equals))
 if(mapping){e.originalId=e.id;e.id=mapping.canonicalId||e.id;e.idCorrection=mapping.reason;e.actionKey=mapping.actionKey;e.coverageLimitations=mapping.limitations||mapping.doesNotCover}
 const rule=(decisions.rules||[]).filter(r=>decisionMatches(r,e,file)).at(-1)
 if(rule&&/harness/.test(rule.kind)){excluded.push({id:e.id,file,reason:rule.reason});continue}
 if(rule){e.triage=rule;if(rule.kind==='needs-triage')e.status='pending';if(rule.status)e.status=rule.status;if(rule.verification)e.verification=rule.verification}
 if(e.status==='blocked')e.verification='none'
 const proof=proofs.get(e.group),capture=captures.get(e.group),captureEntries=capture?.rawFrames?safeJson(path.join(path.dirname(captureMetadata(capture)),'records.json'))?.entries:[]
 // Older assemblies preserved a future clip's pre-namespace path because its
 // encoded file did not exist yet. Keep raw bytes and originalClip for audit;
 // derive the manifest link only from this explicitly selected capture group.
 const selectedRun=selections.find(run=>run.runId===e.runId),originalMediaPrefix=e.originalGroup&&`media/${e.originalGroup}/`
 if(selectedRun?.groups?.[e.originalGroup]===e.group&&originalMediaPrefix&&e.clip?.startsWith(originalMediaPrefix)){
  const mapped=`media/${e.group}/${e.clip.slice(originalMediaPrefix.length)}`
  if(proof?.file===mapped){e.originalClip=e.clip;e.clip=mapped;e.clipMapping='Known selected capture group namespace; original raw record retained.'}
 }
 e.clipAvailable=!!(proof?.passed&&proof.capture&&proof.capture===capture?.rawFrames&&(!proof.captureIdentity||proof.captureIdentity===captureKey(capture))&&proof.file===e.clip&&exists(e.clip)&&captureEntries?.some(r=>r.at===e.at&&(r.captureId||r.id)===(e.captureId||e.originalId||e.id)))
 e.imageAvailable=exists(e.image)
 e.secondaryImages=[...(original.secondaryImages||[]),...(rule?.secondaryImages||[])];e.artifactPaths=[...(original.artifactPaths||[]),...(rule?.artifactPaths||[]),...([original.trace].filter(exists))]
 try{const observation=JSON.parse(e.observation);const inspect=v=>{if(typeof v==='string'&&/^(?:runs\/[^/]+\/)?(media|artifacts|traces|diagnostics|provenance)\//.test(v)&&exists(v)){if(v.endsWith('.png')&&v!==e.image)e.secondaryImages.push(v);else e.artifactPaths.push(v)}else if(Array.isArray(v))v.forEach(inspect);else if(v&&typeof v==='object')Object.values(v).forEach(inspect)};inspect(observation)}catch{}
 e.secondaryImages=[...new Set(e.secondaryImages)];e.artifactPaths=[...new Set(e.artifactPaths)]
 for(const image of e.secondaryImages||[])assert(exists(image))
 e.sharedExecutionId=e.group+':'+(e.captureId||e.originalId||e.id)+':'+e.at
 const aliases=aliasRules.filter(a=>aliasMatches(a,e,file))
 for(const a of aliases){e.rawRole=e.role;e.actors=a.actors;e.observerRole=a.observerRole;e.sharedExecutionId=a.sharedExecutionId+':'+e.at;if(a.issueKey)e.issueKey=a.issueKey;e.secondaryImages.push(...(a.secondaryImages||[]));e.artifactPaths.push(...(a.artifactPaths||[]))}
 e.secondaryImages=[...new Set(e.secondaryImages)].filter(exists);e.artifactPaths=[...new Set(e.artifactPaths)].filter(exists)
 records.push(e)
 for(const a of aliases)if(a.canonicalId!==e.id)records.push({...e,id:a.canonicalId,originalId:e.originalId||e.id,evidenceAlias:{reason:a.reason,originalRecord:e.recordFile,originalId:e.id},coverageLimitations:a.coverageLimitations})
}
const map=new Map()
for(const r of records){if(r.id.startsWith('PILOT-')||r.id.includes('HARNESS'))continue;const runs=map.get(r.id)||[];runs.push(r);map.set(r.id,runs)}
function summary(c){
 const runs=(map.get(c.id)||[]).sort((a,b)=>new Date(a.at)-new Date(b.at)),last=runs.at(-1),confirmedRuns=runs.filter(r=>r.triage?.kind==='confirmed-product-issue'),confirmed=confirmedRuns.at(-1)?.triage
 const unresolved=confirmedRuns.filter(f=>!runs.some(r=>new Date(r.at)>new Date(f.at)&&resolutionEligible(r)&&(r.fixesIssueKeys||r.triage?.fixesIssueKeys||[]).includes(f.triage.issueKey||f.issueKey||c.id)))
 const versionCell=c.sourceCatalog?.includes('shell')?c.cells[2]:c.sourceCatalog?.includes('canvas')?c.cells.at(-1):c.sourceCatalog?.includes('collaboration')?'existing':last?.version||'existing'
 const sourceCell=c.sourceCatalog?.includes('canvas')?c.cells[2]:c.cells[3]
 return {...c,catalogExpected:c.cells[0],catalogBranches:c.sourceCatalog?.includes('shell')?null:c.cells[1],catalogRoles:c.sourceCatalog?.includes('shell')?c.cells[1]:c.sourceCatalog?.includes('canvas')?c.cells[3]:c.cells[2],catalogSources:[...(sourceCell||'').matchAll(/`([^`]+)`/g)].map(m=>m[1]),limitations:coverageLimitations.filter(l=>(l.catalogIds||[l.id]).includes(c.id)),runs,historicalConfirmedIssue:confirmed,confirmedIssue:unresolved.at(-1)?.triage,resolution:confirmedRuns.length&&!unresolved.length?'verified-fixed':null,status:unresolved.length?'issue':last?.status||'pending',version:/未实现|unimplemented/.test(versionCell)?'unimplemented':/1\.5/.test(versionCell)?'v1.5.0':'existing'}
}
const entries=catalog.map(summary)
for(const [id,runs]of map)if(!entries.some(e=>e.id===id))entries.push(summary({id,title:runs[0].title,sourceCatalog:null,cells:[],supplemental:true}))
let counts=Object.fromEntries(['observed','issue','blocked','not-applicable','pending'].map(s=>[s,entries.filter(e=>e.status===s).length]))
let asserted=entries.filter(e=>e.status==='observed'&&e.runs.at(-1)?.verification==='asserted').length
const gifs=fs.readdirSync(path.join(deliver,'records')).filter(n=>n.endsWith('-gif.json')).map(n=>json(path.join(deliver,'records',n))).filter(g=>g.passed&&g.capture===captures.get(g.group)?.rawFrames&&(!g.captureIdentity||g.captureIdentity===captureKey(captures.get(g.group)))&&exists(g.file)).map(g=>({...g,ids:[g.first,g.last]}))
const packageVersion=json(path.join(workspace,'web/package.json')).version
const provenanceGap = source.sources['web/index.html'] && Object.keys(source.sources).some(p=>p.startsWith('web/public/')) ? 'Current baseline includes HTML entry/public and execution tools; imported historical runs retain their original provenance limitations.' : 'This source baseline omits HTML entry/public; it cannot establish original state for those files.'
const manifest={batch:context.batchId,createdAt:new Date().toISOString(),stage:counts.pending?'阶段交互记录 · 尚有待定位项':'阶段交互记录 · 可结合报告审阅',runtime:{webHead:source.repositories.web.head,serverHead:source.repositories.server.head,manifestVersion:packageVersion,sourceFiles:Object.keys(source.sources).length,sourceStable:!changed.length,changed,environment:'Production renderer over HTTP with real Electron main/preload and isolated SQLite/LevelDB backend. Historical imported runs retain their recorded environments. No installer acceptance.',input:'CDP pointer/keyboard. Computer Use is unavailable by task constraint; Windows OS interactions remain explicitly unverified.',provenanceGap},catalogTotal:catalog.length,excludedHistorical:excluded,counts,total:entries.length,recorded:entries.length-counts.pending,executed:counts.observed+counts.issue,uniqueExecutions:new Set(records.filter(r=>['observed','issue'].includes(r.status)).map(r=>r.sharedExecutionId)).size,asserted,observedRequiringReview:counts.observed-asserted,videos:[...proofs.values()],gifs,entries}
manifest.runtime.buildId=context.buildId
manifest.runtime.sourceStableScope='Only current workspace product files versus this build baseline; this does not validate historical or earlier-build executions.'
manifest.evidenceSources={scope:'Combined archive counts retain historical and earlier-build observations. They are not a current-build application pass rate.',currentBuildId:context.buildId,runs:[...runSources.values()],breakdown:['historical-import','current-build-run','earlier-build-run','unscoped-run'].map(kind=>{const selected=records.filter(r=>r.evidenceSource.kind===kind);return {kind,recordCount:selected.length,catalogIds:new Set(selected.map(r=>r.id)).size,executedRecords:selected.filter(r=>['observed','issue'].includes(r.status)).length,assertedRecords:selected.filter(r=>r.status==='observed'&&r.verification==='asserted').length,currentBuildEligibleRecords:selected.filter(r=>r.evidenceSource.currentBuildEligible).length}})}
const currentLatest=new Map()
for(const record of records.filter(r=>r.evidenceSource.currentBuildEligible).sort((a,b)=>new Date(a.at)-new Date(b.at)))currentLatest.set(record.id,record)
manifest.evidenceSources.currentBuild={catalogIds:currentLatest.size,latestStatusCounts:Object.fromEntries(['observed','issue','blocked','not-applicable','pending'].map(status=>[status,[...currentLatest.values()].filter(r=>r.status===status).length])),assertedCatalogIds:[...currentLatest.values()].filter(r=>r.status==='observed'&&r.verification==='asserted').length,scope:'Only selected current-build runs with complete stable scene guards matching this build. Coverage is limited to their actual recorded branches and roles.'}
manifest.coverageLimitations=coverageLimitations
manifest.coverageScopes=coverageScopes
manifest.confirmedAffectedIds=entries.filter(e=>e.confirmedIssue).length
const confirmedFindings=new Map()
for(const e of entries)for(const r of e.runs.filter(r=>r.triage?.kind==='confirmed-product-issue')){
 const key=r.triage.issueKey||r.issueKey||e.id,prior=confirmedFindings.get(key)
 if(prior){if(!prior.catalogIds.includes(e.id))prior.catalogIds.push(e.id);prior.evidence.push({record:r.recordFile,captureId:r.captureId,image:r.image,at:r.at})}
 else confirmedFindings.set(key,{issueKey:key,catalogIds:[e.id],reason:r.triage.reason,evidence:[{record:r.recordFile,captureId:r.captureId,image:r.image,at:r.at}]})
}
manifest.confirmedFindings=[...confirmedFindings.values()]
for(const finding of manifest.confirmedFindings){
 const successes=records.filter(r=>r.status==='observed'&&(r.verification==='asserted'||r.triage?.kind==='verified-resolution')&&(r.fixesIssueKeys||r.triage?.fixesIssueKeys||[]).includes(finding.issueKey)&&new Date(r.at)>Math.max(...finding.evidence.map(e=>new Date(e.at).getTime())))
 const describe=r=>({record:r.recordFile,captureId:r.captureId,at:r.at,image:r.image,buildId:r.buildId||null,runId:r.runId||null,evidenceSource:r.evidenceSource})
 const matches=successes.filter(resolutionEligible)
 finding.status=matches.length?'verified-fixed':'open';finding.resolutionEvidence=matches.map(describe)
 finding.earlierBuildSuccessEvidence=successes.filter(r=>r.evidenceSource.kind==='earlier-build-run').map(describe)
 finding.unverifiedSuccessEvidence=successes.filter(r=>!resolutionEligible(r)&&r.evidenceSource.kind!=='earlier-build-run').map(describe)
}
manifest.historicalConfirmedIssues=manifest.confirmedFindings.length
manifest.confirmedIssues=manifest.confirmedFindings.filter(f=>f.status==='open').length
manifest.resolvedIssues=manifest.confirmedFindings.filter(f=>f.status==='verified-fixed').length
for(const entry of entries){
 const related=manifest.confirmedFindings.filter(f=>f.catalogIds.includes(entry.id));
 if(related.length && related.every(f=>f.status==='verified-fixed')){entry.resolution='verified-fixed';entry.confirmedIssue=null;entry.status=entry.runs.at(-1)?.status==='blocked'?'blocked':'observed'}
}
manifest.counts=Object.fromEntries(['observed','issue','blocked','not-applicable','pending'].map(s=>[s,entries.filter(e=>e.status===s).length]))
counts=manifest.counts
manifest.confirmedAffectedIds=entries.filter(e=>e.confirmedIssue).length
manifest.recorded=entries.length-counts.pending;manifest.executed=counts.observed+counts.issue
manifest.asserted=entries.filter(e=>e.status==='observed'&&e.runs.at(-1)?.verification==='asserted').length
asserted=manifest.asserted
manifest.observedRequiringReview=counts.observed-manifest.asserted
write(path.join(deliver,'interactions.json'),manifest)
write(path.join(deliver,'interactions.js'),'window.INTERACTION_REVIEW='+JSON.stringify(manifest).replaceAll('</','<\\/')+';')
for(const name of ['index.html','review.css','review.js'])fs.copyFileSync(path.join(__dirname,'review-ui',name),path.join(deliver,name))
write(path.join(deliver,'README.md'),`# Constella 1.5.0 阶段交互档案

批次：${manifest.batch}。本档案随阶段报告交付，不代表 1.5.0 里程碑完成或发布。

完整解压资料 ZIP 后打开 index.html；先读 REVIEW-GUIDE.html，再按编号搜索步骤、角色、图片、对应视频和限制。页面和媒体均为包内本地文件，无需服务或网络。

记录处置：${manifest.recorded}/${manifest.total}（包含受阻）；独立断言：${asserted}/${manifest.executed} 个已执行编号。历史确认问题 ${manifest.historicalConfirmedIssues} 项，当前未关闭 ${manifest.confirmedIssues} 项，具备明确修复复测 ${manifest.resolvedIssues} 项。以上均不是全部分支/角色的通过率。

上述总量合并历史与不同构建证据。本构建 ${context.buildId} 具备稳定场景来源记录的编号为 ${manifest.evidenceSources.currentBuild.catalogIds}，其中最近一次为断言成功的编号 ${manifest.evidenceSources.currentBuild.assertedCatalogIds}。只有本构建明确关联问题、后续断言成功且各场景 source-guard 稳定并匹配构建基线，才认定本构建 verified-fixed；旧构建成功另行保留。

应用版本 ${packageVersion}。${manifest.runtime.input} ${provenanceGap}

所有账号和内容为合成数据。provenance 保存来源及工具快照，运行时的缓存绝对路径只用于追溯；阅读和播放不依赖这些路径。旧失败与新复测分别保留。用户已授权连续完成阶段报告，资料可整体审阅。
`)
const files=[]
function scan(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,item.name);if(item.isDirectory())scan(p);else if(item.name!=='files.json')files.push({path:path.relative(deliver,p).replaceAll('\\','/'),bytes:fs.statSync(p).size,sha256:hash(p)})}}
scan(deliver);write(path.join(deliver,'files.json'),{at:new Date().toISOString(),files})
console.log(JSON.stringify({total:manifest.total,counts,asserted,confirmedIssues:manifest.confirmedIssues,sourceStable:manifest.runtime.sourceStable,files:files.length}))
