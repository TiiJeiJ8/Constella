const fs=require('node:fs'),path=require('node:path'),{deliver,write}=require('./evidence-context.cjs')
const file=path.join(deliver,'evidence-decisions.json'),d=JSON.parse(fs.readFileSync(file,'utf8'))
const rules=[
 {file:'editor.json',ids:['EDITOR-015'],kind:'confirmed-product-issue',issueKey:'editor-replace-all-crash',reason:'Muya全部替换抛出Cannot destructure property path of this.parent as it is null，Vue全局失败层遮挡应用。',artifactPaths:['diagnostics/editor-replace-all.json'],secondaryImages:['media/editor/startup-error.png']},
 ...[['shell-view-retry.json','SHELL-009'],['shell-settings-retry.json','SHELL-095']].map(([file,id])=>({file,ids:[id],kind:'confirmed-product-issue',issueKey:'dynamic-import-retry',reason:'页面／设置模块首次加载失败后解除网络阻断并可信点击重试，稳定等待仍回错误且没有新JS请求；两条入口同类现象合计一个问题。'})),
 {file:'shell-core.json',ids:['SHELL-089'],kind:'confirmed-product-issue',issueKey:'private-recent-room-wrong-target',reason:'最近访问私有房间确认密码后，实际canvas room ID仍为此前公开房间ID；预期／实际ID和画面已保存。'},
 {file:'shell-update-focus-trace.json',ids:['SHELL-159'],titleEquals:'实际手动更新回焦：被动focus/disabled/DOM轨迹',kind:'confirmed-product-issue',issueKey:'update-notice-opener-focus',reason:'手动更新弹窗Escape关闭并完成离场后，焦点停在BODY；2241ms后原按钮已启用且连接，焦点仍未返回。机制未推定。',artifactPaths:['artifacts/shell-trace-review/triage.json']},
 {file:'shell-plugin-errors-trace.json',ids:['SHELL-144'],titleEquals:'kind冲突真实Refresh：诊断与console被动轨迹',kind:'confirmed-product-issue',issueKey:'plugin-conflict-diagnostic-disappears',status:'issue',reason:'冲突warning真实输出且内置text保留；插件诊断页签曾出现，约6.3ms后消失，稳定状态仍无。成功子断言与诊断呈现问题分别保留。',artifactPaths:['artifacts/shell-trace-review/triage.json']},
 {file:'shell-plugin-errors-trace.json',ids:['SHELL-144'],titleEquals:'实际renderer模块抛错：不依赖预先存在的诊断tab',kind:'confirmed-product-issue',issueKey:'plugin-error-global-overlay',reason:'合成插件节点触发后出现全局启动失败层、诊断1和两条相同toast，实际点击被启动层拦截。没有renderer异常堆栈，不能确定file加载失败或fixture throw的实际阶段。',artifactPaths:['artifacts/shell-trace-review/triage.json']},
 {file:'editor-gap-front-entry.json',ids:['EDITOR-030'],kind:'confirmed-product-issue',issueKey:'editor-front-toolbar-covered',status:'issue',reason:'当前段落front栏opacity1、层级1000，编辑器层3000；真实elementFromPoint命中mu-container，入口被遮挡，后续段落操作不可执行。未强制修改层级。'},
 {file:'collaboration-visibility.json',ids:['COLLAB-013'],kind:'native-boundary',status:'blocked',verification:'none',reason:'已真实最小化并观察hidden；CDP未恢复真实Windows窗口可见性，完整visible→权限GET分支未执行。不能归产品权限失败。'},
 {file:'collaboration-owner.json',ids:['CHAT-002','HISTORY-009'],kind:'historical-harness',appliesBefore:'2026-12-12T09:55:48.000Z',reason:'快照恢复后keep-offline污染前置，消息不达独立观察端／空快照详情属于录制前置错误；已用独立在线tail和retention补录。'},
 ...['pdf-concurrent.json','pdf-concurrent-boundary.json'].map(file=>({file,ids:['PDF-010'],kind:'tool-boundary',status:'blocked',verification:'none',reason:'当前完整Web重叠导出在释放图片后辅助窗口CDP读回超时，未得到独立内容结果；受控print替代也未解除。不能认定内容串扰或通过。另列PDF适配边界补充。',artifactPaths:['artifacts/pdf-concurrent/boundary-progress.json']})),
 {file:'pdf-snapshot-boundary.json',ids:['PDF-010'],kind:'partial-boundary',status:'blocked',reason:'本条仅补充三个正式编辑器的受控交付适配边界，原始记录保留实际子断言与PDF。完整Web并发窗口仍受CDP超时阻碍；不同Document内的ID可重复，不能视为同一renderer模块的并发队列证明。整体PDF-010仍列受阻。'},
 {file:'web-io.json',ids:['IO-004'],kind:'fidelity-limitation',reason:'实际PNG导出1180×440仅包含两个节点框与网格，本样本缺少Text／Markdown正文，不能作为完整保真通过。文件交付成功与内容保真分别审阅。',artifactPaths:['artifacts/web-io/canvas.png']},
 {file:'editor-gap-image-inline.json',ids:['EDITOR-070'],titleEquals:'真实点击普通内联图片选择与编辑入口调查',kind:'tool-limited',status:'blocked',verification:'none',appliesAfter:'2026-12-12T10:36:48.087Z',appliesBefore:'2026-12-12T10:37:08.227Z',reason:'HTTP图片480×320和原始alt/title仅前置已观察；真实click后selected CSS等待超时，后续DOM工具状态与属性修改均未执行，属于入口录制证据不足。源码App未安装ImageToolbar/ImageEditTool等，完整src/alt/title编辑保持受阻，非产品修改失败。'}
]
const combo=JSON.parse(fs.readFileSync(path.join(deliver,'diagnostics/collaboration-combined-security-save-decision.json'),'utf8'))
rules.push({...combo.rule,issueKey:combo.issueKey,secondaryImages:combo.images,artifactPaths:combo.artifacts})
// Legacy templates apply only to their recorded historical interval; never to a later fix run.
for (const rule of rules) { rule.appliesBefore ||= d.updatedAt; rule.historical = true }
for(const rule of rules){d.rules=d.rules.filter(r=>!(r.file===rule.file&&JSON.stringify(r.ids)===JSON.stringify(rule.ids)&&r.titleEquals===rule.titleEquals&&r.kind===rule.kind));d.rules.push(rule)}
d.reviewedAt=new Date().toISOString();write(file,d);console.log('Final precise decisions',rules.length)
