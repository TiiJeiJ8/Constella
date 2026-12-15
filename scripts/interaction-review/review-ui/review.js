(()=>{
  const data=window.INTERACTION_REVIEW,$=s=>document.querySelector(s);
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const labels={observed:'已复现',issue:'问题／待定位',blocked:'受阻','not-applicable':'不适用',pending:'待执行'};
  const percent=(n,d)=>d?(100*n/d).toFixed(1)+'%':'—';
  $('#subtitle').textContent=data.stage+' · '+data.batch;
  const stats=[['交互目录',data.total,'含补充项 '+(data.total-data.catalogTotal)],['记录处置完成',percent(data.recorded,data.total),data.recorded+' / '+data.total+'，含受阻项'],['已复现',data.counts.observed,'实际执行并留证'],['独立断言确认比例',percent(data.asserted,data.executed),data.asserted+' / '+data.executed+' 已执行编号'],['问题／待定位',data.counts.issue,data.confirmedIssues+' 项当前未解决；历史 '+data.historicalConfirmedIssues+' 项'],['待执行',data.counts.pending,'受阻 '+data.counts.blocked+' 项']];
  $('#stats').innerHTML=stats.map(([label,value,note])=>'<div class="stat"><b>'+value+'</b>'+esc(label)+'<small>'+esc(note)+'</small></div>').join('');
  const sourceLabels={'historical-import':'历史导入','current-build-run':'本构建执行','earlier-build-run':'旧构建执行','unscoped-run':'来源待核实'};
  $('#source').textContent='本构建 '+data.runtime.buildId+'；源码 web '+data.runtime.webHead.slice(0,7)+' / server '+data.runtime.serverHead.slice(0,7)+'；本构建基线 '+data.runtime.sourceFiles+' 份文件与当前工作区哈希'+(data.runtime.sourceStable?'一致':'发生变化')+'。该比较不验证历史执行。'+data.runtime.provenanceGap+' 合并档案含 '+(data.evidenceSources?.breakdown||[]).map(s=>sourceLabels[s.kind]+' '+s.recordCount+' 条记录').join('、')+'；本构建有稳定来源的编号 '+(data.evidenceSources?.currentBuild?.catalogIds||0)+' 个，最近断言成功 '+(data.evidenceSources?.currentBuild?.assertedCatalogIds||0)+' 个。总状态不是本构建全量通过率。';
  $('#batch').textContent='批次：'+data.batch+'；清单生成时间：'+new Date(data.createdAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（北京时间）。';
  $('#issues').innerHTML=(data.confirmedFindings||[]).map(f=>'<a class="issue-link" href="#'+esc(f.catalogIds[0])+'"><b>'+esc(f.catalogIds.join(' / '))+'</b> — '+esc(f.reason)+' <b>['+(f.status==='verified-fixed'?'已修复并复测':'待解决')+']</b></a>').join('')+'<p>按独立问题去重；相关编号可以共用一次执行。录制工具失败与原生受阻分别标注，原始失败材料保留。</p>';
  $('#limitations').innerHTML=(data.coverageScopes||[]).map(s=>{const limits=(data.coverageLimitations||[]).filter(l=>l.sourceFile===s.sourceFile);return '<details><summary>'+esc(s.sourceFile.replace('coverage-limitations-','').replace('.json',''))+' · 范围与 '+limits.length+' 条说明</summary><pre class="observedText">'+esc(JSON.stringify(s,null,2))+'</pre>'+limits.map(l=>'<details><summary>'+esc((l.catalogIds||[l.id]).join(' / '))+' · '+esc(l.classification||'分支范围')+'</summary><pre class="observedText">'+esc(JSON.stringify(l,null,2))+'</pre></details>').join('')+'</details>'}).join('');
  $('#gallery').innerHTML=(data.gifs||[]).map(g=>'<figure><a href="'+esc(g.file)+'"><img width="960" height="600" loading="lazy" src="'+esc(g.file)+'" alt="'+esc(g.group)+' 实际动作片段"></a><figcaption>'+esc(g.group)+' · '+esc((g.ids||[]).join(' → '))+'</figcaption></figure>').join('')||'<p>关键 GIF 正在整理。</p>';
  for(const group of [...new Set(data.entries.map(e=>e.id.split('-')[0]))].sort())$('#module').add(new Option(group,group));
  function runView(r,e){
    const sources=Array.isArray(r.source)?r.source:[r.source].filter(Boolean);
    const secondary=(r.secondaryImages||[]).map(p=>'<div class="secondary"><a href="'+esc(p)+'">'+(p.startsWith('artifacts/')?'导出产物原图':'补充状态原图')+'</a><img loading="lazy" src="'+esc(p)+'" alt="'+esc(e.id)+' 补充证据"></div>').join('');
    const actors=r.actors?'<p><b>实际参与者：</b>'+esc(JSON.stringify(r.actors))+(r.observerRole?'；观察端角色 '+esc(r.observerRole):'')+'</p>':'';
    const artifacts=(r.artifactPaths||[]).length?'<p><b>实际产物：</b> '+r.artifactPaths.map(p=>'<a href="'+esc(p)+'">'+esc(p)+'</a>').join(' · ')+'</p>':'';
    const limit=r.coverageLimitations?'<p><b>本次执行范围：</b>'+esc(typeof r.coverageLimitations==='string'?r.coverageLimitations:JSON.stringify(r.coverageLimitations))+'</p>':'';
    const origin=r.evidenceSource||{},provenance='<p><b>执行来源：</b>'+esc(sourceLabels[origin.kind]||'未标注')+' · build '+esc(origin.buildId||'历史记录未保存')+' · run '+esc(origin.runId||'历史记录未保存')+'；'+(origin.currentBuildEligible?'来源与本构建一致且场景保护检查稳定。':'不用于认定本构建关闭问题。')+'</p>';
    return '<article class="run"><p class="metadata">'+esc(r.platform)+' · '+esc(r.role)+' · '+esc(r.input)+' · '+esc(r.at)+'</p>'+provenance+actors+'<p><b>操作：</b>'+esc(r.title)+'</p><p><b>前置：</b>'+esc(typeof r.preconditions==='string'?r.preconditions:JSON.stringify(r.preconditions||'见场景与源码目录'))+'</p><pre class="observedText">'+esc((r.steps||[]).map(s=>typeof s==='string'?s:JSON.stringify(s)).join('\n')||'该早期记录未保存逐动作轨迹；仅按实际说明与画面审阅。')+'</pre><p><b>验证方式：</b>'+esc(r.verification||'manual-review')+' · '+esc(labels[r.status]||r.status)+'</p><p><b>预期：</b>'+esc(r.expected)+'</p><pre class="observedText">'+esc(r.observation)+'</pre>'+limit+(r.triage?'<p><b>证据裁定：</b>'+esc(r.triage.reason)+'</p>':'')+'<p class="sources">来源：'+esc(sources.join('；')||'见对应源码目录')+'</p>'+artifacts+(r.imageAvailable?'<a href="'+esc(r.image)+'"><img loading="lazy" src="'+esc(r.image)+'" alt="'+esc(e.id+' '+r.title)+'"></a>':'<p>本条未附当前可用截图，请查看受阻说明。</p>')+secondary+'<div class="controls">'+(r.clipAvailable?'<button data-video="'+esc(r.clip)+'" data-start="'+r.start+'">播放 '+Number(r.start).toFixed(1)+'s–'+Number(r.end).toFixed(1)+'s</button>':'<span>本次记录没有匹配且验证可播放的视频；请查看截图与原始说明。</span>')+'<a href="'+esc(r.recordFile)+'">原始记录</a></div><div class="media"></div></article>';
  }
  function render(){
    const q=$('#search').value.toLowerCase(),m=$('#module').value,s=$('#status').value,v=$('#version').value;
    const rows=data.entries.filter(e=>(!m||e.id.split('-')[0]===m)&&(!s||e.status===s)&&(!v||e.version===v)&&(!q||JSON.stringify(e).toLowerCase().includes(q)));
    $('#resultCount').textContent='显示 '+rows.length+' / '+data.total+' 项。展开后请核对实际步骤、角色、预期和观察；单个编号不代表所有分支均已验证。';
    $('#list').innerHTML=rows.map(e=>'<details id="'+esc(e.id)+'" data-id="'+esc(e.id)+'"><summary><span class="id">'+esc(e.id)+'</span><span>'+esc(e.title)+'</span><span class="badge '+esc(e.status)+'">'+labels[e.status]+'</span></summary><p class="metadata">'+(e.version==='v1.5.0'?'1.5.0 新增／修改':e.version==='unimplemented'?'尚未实现':'既有功能')+(e.sourceCatalog?' · <a href="'+esc(e.sourceCatalog)+'">源码交互目录</a>':'')+'</p><p><b>目录预期：</b>'+esc(e.catalogExpected)+'</p><p><b>目录分支／角色：</b>'+esc(e.catalogBranches||'见目录')+' · '+esc(e.catalogRoles||'见执行记录')+'</p><p class="sources">'+esc((e.catalogSources||[]).join('；'))+'</p>'+(e.limitations?.length?'<p><b>仍未覆盖的边界：</b></p><pre class="observedText">'+esc(JSON.stringify(e.limitations,null,2))+'</pre>':'')+e.runs.map(r=>runView(r,e)).join('')+'</details>').join('');
  }
  for(const s of ['#search','#module','#status','#version'])$(s).addEventListener('input',render);
  $('#list').addEventListener('click',event=>{
    const b=event.target.closest('button[data-video]');if(!b)return;
    const box=b.closest('.run').querySelector('.media');let video=box.querySelector('video');
    if(!video){video=document.createElement('video');video.controls=true;video.preload='metadata';video.src=b.dataset.video;box.appendChild(video)}
    const seek=()=>{video.currentTime=Number(b.dataset.start);video.play().catch(()=>{})};video.readyState?seek():video.addEventListener('loadedmetadata',seek,{once:true});
  });
  function reveal(){const id=decodeURIComponent(location.hash.slice(1));if(!id)return;let row=document.getElementById(id);if(!row){for(const s of ['#search','#module','#status','#version'])$(s).value='';render();row=document.getElementById(id)}if(row){row.open=true;row.scrollIntoView({block:'start'})}}
  render();window.addEventListener('hashchange',reveal);reveal();
})();
