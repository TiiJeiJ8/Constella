// Attach this build's provenance without rewriting imported historical evidence.
const fs=require('node:fs'),path=require('node:path')
const {workspace,deliver,write,hash,sourceSnapshot,context}=require('./evidence-context.cjs')
const snapshot=sourceSnapshot(),source=snapshot.value,provenance=path.join(deliver,'provenance')
fs.mkdirSync(provenance,{recursive:true})
for(const name of ['source-before.json','source-after.json','build-result.json','web-before.diff','server-before.diff','docs-before.diff']){
 const file=path.join(path.dirname(snapshot.file),name)
 if(fs.existsSync(file))fs.copyFileSync(file,path.join(provenance,name))
}
const changed=Object.entries(source.sources).filter(([p,h])=>!fs.existsSync(path.join(workspace,p))||hash(path.join(workspace,p))!==h).map(([p])=>p)
write(path.join(provenance,'source-current.json'),{at:new Date().toISOString(),batchId:context.batchId,buildId:context.buildId,sourceFiles:Object.keys(source.sources).length,changed,toolsAtBuild:source.tools||{},scope:'Current build source snapshot. Historical imported evidence retains original provenance separately.',nativeInput:'Computer Use unavailable by approved task constraint; native OS outcomes are not inferred from CDP or controlled path selection.'})
console.log(JSON.stringify({passed:!changed.length,sourceFiles:Object.keys(source.sources).length,changed}))
