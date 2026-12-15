const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {deliver:defaultDeliver,write}=require('./evidence-context.cjs')
const deliver=path.resolve(process.argv.find(a=>a.startsWith('--delivery='))?.slice(11)||defaultDeliver),target=path.join(deliver,'files.json'),files=[]
function scan(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,item.name);if(item.isDirectory())scan(p);else if(p!==target)files.push({path:path.relative(deliver,p).replaceAll('\\','/'),bytes:fs.statSync(p).size,sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')})}}
scan(deliver);files.sort((a,b)=>a.path.localeCompare(b.path,'en'))
if(process.argv.includes('--write'))write(target,{at:new Date().toISOString(),scope:'Every packaged file except this self-referential manifest; exact path set, byte sizes and SHA-256.',files})
const listed=JSON.parse(fs.readFileSync(target,'utf8')).files.sort((a,b)=>a.path.localeCompare(b.path,'en'));assert.deepEqual(listed,files,'exact complete set, byte sizes and SHA-256')
console.log(JSON.stringify({passed:true,files:files.length,bytes:files.reduce((n,f)=>n+f.bytes,0),mode:process.argv.includes('--write')?'write-and-verify':'verify-only'}))
