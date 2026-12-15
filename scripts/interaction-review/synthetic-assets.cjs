const assert=require('node:assert/strict'),path=require('node:path'),{createRequire}=require('node:module')
const {workspace}=require('./common.cjs'),sharp=createRequire(path.join(workspace,'server/package.json'))('sharp')
async function uploadSynthetic(app,name='synthetic-gap.png',color='#667eea'){
  const png=await sharp({create:{width:480,height:320,channels:3,background:color}}).png().toBuffer()
  const form=new FormData();form.append('file',new Blob([png],{type:'image/png'}),name)
  const response=await fetch(`http://127.0.0.1:${app.backendPort}/api/v1/rooms/${app.room.id}/assets`,{method:'POST',headers:{Authorization:'Bearer '+app.accounts.owner.access_token},body:form})
  const result=await response.json();assert(response.ok&&result.data?.id,'Synthetic asset preparation failed')
  return result.data
}
module.exports={uploadSynthetic}
