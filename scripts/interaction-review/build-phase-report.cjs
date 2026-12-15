// Build a self-contained Chinese phase report from the assembled evidence.
// Run after prepare-review and current-validation, before the final file hash.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { loadContext } = require('../test-support/run-context.cjs')

const context = loadContext({ requireExplicit: true })
const delivery = context.deliver
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const interactionsFile = path.join(delivery, 'interactions.json')
const validationFile = path.join(delivery, 'verification/current-validation.json')
const interactions = read(interactionsFile)
const validation = read(validationFile)
const entries = interactions.entries || []
const findings = interactions.confirmedFindings || []
const now = new Date().toISOString()
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const md = value => String(value ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').replace(/[<>]/g, c => c === '<' ? '&lt;' : '&gt;')
const plain = value => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value)
const short = (value, length = 220) => { const text = plain(value).replace(/\s+/g, ' ').trim(); return text.length > length ? text.slice(0, length) + '…' : text }
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

// The report is portable. Links may only point at existing files in delivery.
function localFile(value) {
    if (typeof value !== 'string' || !value || /^(?:[a-z]+:|\/\/|#)/i.test(value) || path.isAbsolute(value)) return null
    const filename = value.split('#')[0].split('?')[0]
    const resolved = path.resolve(delivery, filename)
    const relative = path.relative(delivery, resolved)
    if (relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) return null
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null
    return relative.replaceAll('\\', '/')
}
function date(value) {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? '未记录' : parsed.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) + '（北京时间）'
}
function links(value) {
    const inputs = Array.isArray(value) ? value : value ? [value] : []
    return inputs.map(item => typeof item === 'string' ? { path: item, label: path.basename(item) } : item)
        .map(item => ({ path: localFile(item.path || item.file || item.href || ''), label: item.label || item.name || '证据' }))
        .filter(item => item.path)
}
function normalizeChecks() {
    const selected = validation.checks || validation.results || validation.runs || []
    const source = Array.isArray(selected) ? selected : Object.entries(selected).map(([name, value]) => typeof value === 'object' && value !== null ? { name, ...value } : { name, passed: value })
    return source.map((check, index) => {
        const reportedStatus = check.status || check.result
        const explicitPassed = check.passed === true || check.success === true
        const explicitFailed = check.passed === false || check.success === false
        let status = '未提供判定'
        if (reportedStatus === 'blocked' || check.blocked === true) status = '受阻'
        else if (['skipped', 'not-run', 'not-applicable'].includes(reportedStatus)) status = '未执行／不适用'
        else if (explicitFailed || typeof check.exitCode === 'number' && check.exitCode !== 0 || ['failed', 'fail', 'error'].includes(reportedStatus)) status = '失败'
        else if (check.sourceStable === false) status = '来源变化，待复核'
        else if (explicitPassed || check.exitCode === 0 || ['passed', 'pass', 'verified', 'success'].includes(reportedStatus)) status = '通过'
        const details = [check.summary || check.details || check.note, check.scope, check.sourceStable === false ? '来源在执行期间变化，结果不作为最终源码验收。' : null].filter(Boolean).map(plain).join('；')
        return { name: check.name || check.label || check.command || `检查 ${index + 1}`, status, details, evidence: links(check.evidence || check.evidenceFiles || check.report || check.path) }
    })
}
const checks = normalizeChecks()
const blocks = []
const selectedMedia = []
function paragraph(text) { blocks.push({ kind: 'paragraph', text }) }
function heading(text, id) { blocks.push({ kind: 'heading', text, id }) }
function list(items) { blocks.push({ kind: 'list', items }) }
function table(headers, rows) { blocks.push({ kind: 'table', headers, rows }) }
function navigation(items) { blocks.push({ kind: 'links', items: items.filter(item => localFile(item.path)) }) }
function evidenceKind(run) {
    return run.evidenceSource?.kind || (run.historical ? 'historical-import' : run.buildId && run.runId ? run.buildId === context.buildId ? 'current-build-run' : 'earlier-build-run' : 'unscoped-run')
}
function sourceLabel(run) {
    const kind = evidenceKind(run)
    if (run.evidenceSource?.currentBuildEligible) return '本构建复测（场景来源完整且稳定）'
    if (kind === 'historical-import') return '历史导入（保留原执行范围）'
    if (kind === 'earlier-build-run') return '旧构建执行（不作为本构建验收）'
    if (kind === 'current-build-run') return '本构建执行（来源尚不满足关闭条件）'
    return '来源未明确的执行'
}
function evidenceRank(run) {
    const kind = evidenceKind(run)
    const sourceRank = run.evidenceSource?.currentBuildEligible ? 0 : kind === 'historical-import' ? 1 : kind === 'earlier-build-run' ? 2 : kind === 'current-build-run' ? 3 : 4
    return sourceRank * 2 + (run.verification === 'asserted' ? 0 : 1)
}
function selectScene(title, description, ids, groupPattern, outputImagePattern) {
    const matchesGroup = run => groupPattern.test(run.originalGroup || run.group?.split('--')[0] || '')
    const candidates = [...new Set([...ids.map(id => entries.find(entry => entry.id === id)).filter(Boolean), ...entries.filter(entry => (entry.runs || []).some(matchesGroup))])]
    const match = candidates.flatMap((entry, order) => (entry.runs || []).filter(run => (ids.includes(entry.id) || matchesGroup(run)) && run.status === 'observed' && localFile(run.image) && run.imageAvailable !== false).map(run => ({ entry, run, order })))
        .sort((left, right) => evidenceRank(left.run) - evidenceRank(right.run) || left.order - right.order || new Date(right.run.at) - new Date(left.run.at))[0]
    if (!match) return
    const { entry, run } = match
    const outputImage = outputImagePattern ? (run.secondaryImages || []).find(file => outputImagePattern.test(file) && localFile(file)) : null
    const image = localFile(outputImage || run.image)
    const clip = run.clipAvailable === true ? localFile(run.clip) : null
    const video = clip ? { file: clip, start: Number(run.start) || 0, end: Number(run.end) || null } : null
    const caption = `${entry.id} · ${run.title || entry.title} · ${sourceLabel(run)} · ${date(run.at)} · ${run.verification === 'asserted' ? '自动断言' : run.verification === 'asserted-boundary' ? '受控交付范围断言' : '交互观察'}${outputImage ? ' · 实际输出窗口截图；非系统打印预览' : ''}`
    blocks.push({ kind: 'scene', title, description, image, video, caption, evidence: localFile(run.recordFile), historical: evidenceKind(run) === 'historical-import' })
    selectedMedia.push({ id: entry.id, image, ...(video ? { video } : {}), at: run.at, record: run.recordFile, evidenceSource: run.evidenceSource || { kind: evidenceKind(run) }, sourceLabel: sourceLabel(run) })
}

heading('这批实现了什么', 'implemented')
paragraph('本报告整理 1.5.0 开发批次已完成的产品工作、修复及验证。当前应用版本仍为 ' + (interactions.runtime?.manifestVersion || context.applicationVersion || '未记录') + '。本轮没有制作安装包、应用 ZIP 或发布候选，也没有发布；1.5.0 尚未达到用户预期的完整里程碑。')
list([
    '阅读与画布：Canvas 低缩放只读悬浮卡片正式接入，Graph 共用卡片；支持文本、Markdown、引言、超链接与图片摘要。圆形透镜仍属于原型。',
    'Graph：优化绘制、命中、组拖动和缓存，改善大图交互。历史性能测量有各自的源码和环境范围，录屏不作为帧率测量。',
    '入口体验：正式登录／注册布局、首页 LAN 详情及本机实例去重；启动与恢复共用动画，重型页面、编辑器、插件和导出按需加载。',
    '启动与包体：真实后端 ready、代次检查和错误恢复；删除未使用依赖，裁剪运行资源。此前的包体差值来自对应优化基线，本轮没有重建应用发行包。',
    'PDF 输出：Text 与 Markdown 共用窗口预约、资源等待、取消、清理和结果合同，保留各自排版。浏览器报告打印就绪，Electron 在实际写入后报告保存路径。',
    '维护支撑：整理双语功能说明、开发端口回退与开发数据维护入口；本轮将长期回归、录制流程、来源和输出目录分开管理。'
])
paragraph('以上是跨会话核对后的本批范围。基础 Graph、原有协作及 Markdown 导入导出属于已有能力；本报告展示相关新增、修复和当前验证，未将全部历史功能重新列为新增。')

heading('历史优化效果与测量范围', 'performance')
paragraph('以下结果来自 2026-12-11／12 的专项验收，保留对应源码、样本和环境。本轮没有重跑启动速度、包体成品比较或 Graph 全规模性能矩阵。它们说明阶段优化的收益；当前构建的功能复测见后文。')
table(['首页进程到可操作', '固定基线中位数', '当时优化版中位数', '样本范围'], [
    ['开发／新依赖缓存', '7.746 秒', '3.565 秒', '各 3 次；不是 OS 磁盘冷启动'],
    ['开发／保留缓存', '5.795 秒', '3.514 秒', '各 3 次；外部进程起点'],
    ['实际安装应用／新配置', '4.863 秒', '3.731 秒', '各 3 次；历史隔离安装身份'],
    ['实际 ZIP 应用／新配置', '4.878 秒', '3.601 秒', '各 3 次；历史实际归档提取程序']
])
paragraph('启动性能环境为本机 i5-13500HX、约 16GiB RAM、Windows 10.0.26300、正常 GPU、可见 Electron 39.8.10，测量版为 startup-validated-20261212-r3。进程到可操作包含品牌动画；三个样本只报告中位数和最大值，不称 P95。恢复最终交接的“不增加 10%”字面指标未达到；用户于 12 月 12 日接受现有共用动画时长，保留差异。')
table(['历史 r3 包体', '固定基线', '当时优化版', '减少'], [
    ['NSIS', '123.17 MiB', '118.52 MiB', '4.65 MiB'],
    ['应用 ZIP', '167.72 MiB', '162.18 MiB', '5.54 MiB'],
    ['解包应用载荷', '424.02 MiB', '407.53 MiB', '16.49 MiB'],
    ['后端生产依赖', '47.72 MiB', '33.53 MiB', '14.19 MiB']
])
paragraph('包体各行存在包含关系，不能相加。独立 Node 当时仍为 79.12 MiB；它的候选替代研究尚未开展。历史首屏 JS／CSS 静态依赖闭包为 302,493／26,221 字节，完整 dist 为 11.68 MiB。上述数值属于当时 r3；后续发现去重 r4 有自己的载荷核对，本次 phase-review r4 只是隔离验证构建，未制作任何新的应用发行包。')
table(['Graph 最终源码定向复核', '采样', 'RAF 间隔 P95', '实际观察'], [
    ['1000 节点／1996 边', 'hover on 60.028 秒', '21.5 ms', '该持续段及六轮手势无 >50ms 帧或 Long Task；999/1000 节点和全部边可见'],
    ['500 节点／996 边', 'hover on 10.039 秒', '14.3 ms', '短复核及两轮手势无 >50ms 帧或 Long Task；497/500 节点、994/996 边可见'],
    ['100 节点／196 边', 'hover on 10.090 秒', '7.2 ms', '短复核及两轮手势无 >50ms 帧或 Long Task；全部节点和边可见']
])
paragraph('Graph 使用本机可见隔离 Electron、正式 App／CanvasView／Graph、本地 REST／Yjs 和内存持久化。最终千节点 on 60 秒与 500／100 各 10 秒是定向复核；较早的完整三个规模 60 秒 off/on 矩阵早于最后 CSS/DPR 与缓存修正。千节点约 21.5ms 高于 16.7ms，不宣称全程稳定 60fps，也不外推 WAN、其他设备、高 DPI 性能或系统原生输入。')
navigation([{ path: 'verification/historical-performance/manifest.json', label: '历史性能资料与来源哈希' }])

heading('实际画面与交互', 'screens')
paragraph('以下图片来自完整应用的实际捕获，使用合成账号和内容。精选优先采用本构建来源完整且稳定的成功复测，再使用有标注的历史素材；每张图保留记录编号、来源类别和采集时间。短视频仅在其 capture 与记录精确匹配时展示，按记录时间播放，不用于推导性能。')
selectScene('启动与首页', '查看完整入口、服务器选择及启动呈现。启动动画和内容恢复的时长应分别理解。', ['SHELL-001', 'SHELL-003'], /^(shell-core|startup)$/)
selectScene('登录与服务器信息', '正式登录界面和服务器信息均由实际应用提供；画面中的身份为合成数据。', ['SHELL-048', 'SHELL-049', 'SHELL-052', 'SHELL-040'], /login|discovery/)
selectScene('Canvas 阅读与操作', '在实际画布中操作节点、选择和只读卡片。静态图只说明对应时刻，连续交互请查看档案中的步骤和匹配视频。', ['HOVER-001', 'CANVAS-001', 'NODE-001'], /^canvas(?:-|$)/)
selectScene('Graph 交互', 'Graph 共用真实房间数据；图谱设置与节点操作的证据不等于大图性能验收。', ['GRAPH-001', 'GRAPH-006'], /^graph/)
selectScene('文档编辑', 'Text 与 Markdown 使用正式编辑器。修复记录与当前有效复测在下节分别列出。', ['EDITOR-015', 'EDITOR-030', 'EDITOR-007'], /(?:^|-)editor/)
selectScene('房间设置与协作', '组合安全保存、双客户端和观察端验证分别说明了 UI、网络及共享数据的覆盖范围。', ['ROOM-007', 'COLLAB-003', 'COLLAB-001'], /^collaboration/)
selectScene('PDF 输出', '展示实际 Web 输出窗口中的请求时快照。深浅主题、方向和边距由各输出文档的 DOM 与样式证据核对；截图尺寸不代表纸张方向。操作系统打印／保存对话框仍属于未验证范围。', ['PDF-005', 'PDF-010', 'PDF-008'], /^pdf-/, /\/output-1\.png$/)
if (!selectedMedia.length) paragraph('本批输入尚无满足“有效观察记录＋本地图片”的精选画面；完整档案保留原始记录，本报告不使用无来源占位图。')
const gifSource = gif => entries.flatMap(entry => entry.runs || []).filter(run => run.group === gif.group).sort((left, right) => evidenceRank(left) - evidenceRank(right))[0] || {}
const selectedGifs = (interactions.gifs || []).filter(gif => gif.passed === true && localFile(gif.file)).sort((left, right) => evidenceRank(gifSource(left)) - evidenceRank(gifSource(right))).slice(0, 3)
for (const gif of selectedGifs) blocks.push({ kind: 'gif', image: localFile(gif.file), title: `${gif.group || '交互'} · 动图片段`, caption: `${sourceLabel(gifSource(gif))}；${[gif.first, gif.last].filter(Boolean).join(' → ')}；由匹配 capture 的实际帧生成。动图用于观察动作，不是性能测量。` })

heading('修复及复测状态', 'fixes')
paragraph('本轮完成八项原确认问题的修复闭环，并额外修正独立审查后实际复现的两个分支：模块重试后关闭设置的三宿主回焦，以及段落工具穿透 PDF 导出遮罩。新增分支的 r3 失败与 r4 成功证据在本轮检查清单中分别保留；不把它们悄悄加进原八项问题分母。')
paragraph('历史发现与当前状态分别保留。关闭历史问题须有时间晚于失败的 observed/asserted 记录明确列出 fixesIssueKeys，buildId 等于本次组装构建，且所选运行的每个场景来源与保护检查完整、稳定并匹配构建基线。旧构建成功及来源不完整的成功分别保留，不列为本构建已修复。')
if (findings.length) table(['问题与关联编号', '当前状态', '证据说明'], findings.map(finding => [
    `${finding.issueKey || '未命名问题'}${finding.catalogIds?.length ? '（' + finding.catalogIds.join('、') + '）' : ''}`,
    finding.status === 'verified-fixed' ? '已修复并复测' : '尚未关闭',
    short(finding.reason || finding.description || '详见完整交互档案。') + (finding.resolutionEvidence?.length ? `；本构建有效复测记录 ${finding.resolutionEvidence.length} 份。` : '') + (finding.earlierBuildSuccessEvidence?.length ? `；旧构建成功 ${finding.earlierBuildSuccessEvidence.length} 份，单独保留。` : '') + (finding.unverifiedSuccessEvidence?.length ? `；来源待核实成功 ${finding.unverifiedSuccessEvidence.length} 份。` : '')
]))
else paragraph('交互索引没有提供确认问题清单；本报告不据此推断“没有问题”。请结合下列验证和原始记录审阅。')
const counts = interactions.counts || {}
paragraph('下表是合并档案总量，包含历史导入与所选各构建的记录；编号状态按最新执行及尚未关闭的历史问题归纳。它不代表这些编号已在当前构建全部重跑。')
table(['合并档案指标', '数量／说明'], [
    ['目录及补充编号', interactions.total ?? entries.length],
    ['已观察编号', counts.observed ?? '未记录'],
    ['当前 issue 编号', counts.issue ?? '未记录'],
    ['受阻编号', counts.blocked ?? '未记录'],
    ['仍待定位编号', counts.pending ?? '未记录'],
    ['具备独立断言的已执行编号', `${interactions.asserted ?? '未记录'} / ${interactions.executed ?? '未记录'}`],
    ['历史确认问题／当前未关闭／已修复复测', `${interactions.historicalConfirmedIssues ?? findings.length} / ${interactions.confirmedIssues ?? findings.filter(f => f.status !== 'verified-fixed').length} / ${interactions.resolvedIssues ?? findings.filter(f => f.status === 'verified-fixed').length}`]
])
paragraph('各项分母不同。observed 表示记录中的交互已被观察；受阻项包含部分步骤已执行的情况。独立断言比例、记录处置比例和完整角色／分支的通过率不能互相替代。')
const evidenceSources = interactions.evidenceSources || {}
const currentBuild = evidenceSources.currentBuild || {}
paragraph(`本构建单列统计仅纳入 ${evidenceSources.currentBuildId || context.buildId} 的执行，要求每个所选场景来源完整、保护检查稳定且匹配该构建。覆盖仍只限实际记录的分支与角色。`)
table(['本构建有效执行指标', '数量／说明'], [
    ['具备稳定来源的编号', currentBuild.catalogIds ?? '未记录'],
    ['最近成功且具备独立断言的编号', currentBuild.assertedCatalogIds ?? '未记录'],
    ['最近状态：observed／issue／blocked／pending', ['observed', 'issue', 'blocked', 'pending'].map(status => currentBuild.latestStatusCounts?.[status] ?? '未记录').join(' / ')]
])
const sourceNames = { 'historical-import': '历史导入', 'current-build-run': '本构建执行', 'earlier-build-run': '旧构建执行', 'unscoped-run': '来源未明确' }
if (evidenceSources.breakdown?.length) table(['证据来源', '记录条数', '涉及编号', '可纳入本构建的记录'], evidenceSources.breakdown.map(source => [sourceNames[source.kind] || source.kind, source.recordCount, source.catalogIds, source.currentBuildEligibleRecords]))
paragraph('来源分类的编号可能重叠，不相加计算目录总量。runtime.sourceStable 只比较当前工作区产品文件与本构建基线，不补证历史运行，也不把旧构建成功转成当前验收。')

heading('本轮实际验证', 'validation')
paragraph('此表读取本批 current-validation.json。测试数量只保留各自含义，不把合同、组件、双客户端与文件检查合并为一个“总通过数”。历史性能和先前成品结果在交互档案中保留各自来源，不冒称本轮重跑。')
if (checks.length) blocks.push({ kind: 'checks', checks })
else paragraph('尚无可展示的 current-validation 检查列表。报告没有根据文件存在、构建摘要或旧统计自行推断通过。')
const validationNotes = Array.isArray(validation.notes) ? validation.notes : validation.notes ? [validation.notes] : []
if (validationNotes.length) list(validationNotes.map(value => short(value, 420)))
navigation([
    { path: 'verification/current-validation.json', label: '本轮验证机器清单' },
    { path: 'interactions.json', label: '完整交互索引' },
    { path: 'provenance/source-before.json', label: '来源清单' },
    { path: 'verification/final-evidence-check.json', label: '交付证据核对' }
])
if (validation.review) {
    heading('独立代码审查', 'review')
    paragraph('Standards 与 Spec 使用独立上下文检查，分别呈现，不将一个维度的结论替代另一个。审查发现及处置以对应证据为准。')
    for (const [key, label] of [['standards', 'Standards'], ['spec', 'Spec']]) {
        const axis = validation.review[key]
        if (axis) {
            paragraph(`${label}：${short(typeof axis === 'object' ? axis.summary || axis.result || axis : axis, 600)}`)
            if (axis.evidence) navigation(links(axis.evidence))
        }
    }
}

heading('限制与尚未完成的部分', 'limits')
list([
    'Computer Use 不可用是本轮确定约束，本轮不修复配置或重试连接。CDP 输入不能证明 Windows 原生命中、系统文件选择、剪贴板或打印／保存对话框的结果。',
    '隔离 Electron 和生产 renderer 的 HTTP 运行验证不等于安装包、file 协议或其他设备上的验收。本轮不制作发布构建。',
    '受控保存路径、受控故障或 PDF 交付适配器的检查会单独注明；它们只证明对应范围，不代替原生操作或完整输出生命周期。',
    '历史证据与新证据保留采集时间、运行环境和来源。导入的旧记录可能具有原先的来源缺口，当前完整来源清单不会追溯补证旧运行。',
    'Graph 历史性能改善不表示千节点持续稳定 60fps。截图、按时间重放的视频和软件渲染环境不能外推其他设备性能。'
])
const extraLimits = Array.isArray(validation.limitations) ? validation.limitations : validation.limitations ? [validation.limitations] : []
if (extraLimits.length) list(extraLimits.map(value => short(typeof value === 'object' ? value.reason || value.description || value : value, 420)))
const blocked = entries.filter(entry => entry.status === 'blocked' || entry.status === 'pending')
if (blocked.length) blocks.push({ kind: 'details', title: `受阻或待定位编号（${blocked.length} 项）`, headers: ['编号', '条目', '最新记录的限制'], rows: blocked.map(entry => {
    const last = entry.runs?.at(-1)
    return [entry.id, entry.title || last?.title || '', short(last?.observation || last?.error || entry.limitations?.[0]?.reason || '详见完整交互档案中的范围说明。', 200)]
}) })

heading('测试与录制工具的维护方式', 'tools')
list([
    '长期回归调用共享测试工具，输出到独立 regression run；本次版本录制、编码和资料组装保留各自工作流。',
    '每个批次、构建和执行都有独立目录与来源关联；重录保留前次结果。视频与 GIF 必须匹配当前记录的 capture。',
    '资料以本地文件和相对链接交付。原始账号、临时数据库、浏览器 profile 及原始帧属于隔离运行产物，不是产品数据或报告必需文件。'
])
navigation([{ path: 'provenance/recording-tools/README.md', label: '录制流程说明快照' }, { path: 'provenance/test-support/README.md', label: '共享工具说明快照' }])

heading('下一阶段', 'next')
paragraph('本轮交付用于审阅已经完成的阶段工作和验证结论，后续继续推进 1.5.0 里程碑。')
list([
    'node 候选研究：在后续任务中确定候选范围、实验目标和选择依据，本报告不将其列为已实施。',
    'AI 接入：继续研究基于节点关系组织输入与生成输出的交互、数据和验证方案，尚未作为本批完成能力交付。',
    '继续处理报告中的未关闭问题和环境受限验证；是否进入正式发布构建，由后续里程碑决定。',
    '自动下载安装仍暂缓；已有更新检查、摘要和 Release 跳转不等于自动更新。'
])
heading('审阅入口与来源', 'sources')
paragraph(`批次 ${interactions.batch || context.batchId}；报告生成于 ${date(now)}。应用版本 ${interactions.runtime?.manifestVersion || context.applicationVersion || '未记录'}。`)
if (interactions.runtime) table(['来源字段', '当前索引记录'], [
    ['组装构建', interactions.runtime.buildId || context.buildId],
    ['web HEAD', interactions.runtime.webHead || '未记录'],
    ['server HEAD', interactions.runtime.serverHead || '未记录'],
    ['来源文件', interactions.runtime.sourceFiles ?? '未记录'],
    ['当前工作区与本构建基线', interactions.runtime.sourceStable === true ? '匹配；仅证明当前工作区与该基线一致' : interactions.runtime.sourceStable === false ? '存在变化，需审阅来源差异' : '未提供判定'],
    ['运行范围', interactions.runtime.environment || '未记录'],
    ['来源边界', interactions.runtime.provenanceGap || '详见各运行来源清单。']
])
navigation([{ path: 'index.html', label: '打开完整可搜索交互档案' }, { path: 'REVIEW-GUIDE.html', label: '审阅导读' }, { path: 'README.md', label: '资料包说明' }])
paragraph('所有记录使用合成数据。本阶段报告不构成发布说明或里程碑完成声明。')

function markdownTable(headers, rows) {
    return ['| ' + headers.map(md).join(' | ') + ' |', '| ' + headers.map(() => '---').join(' | ') + ' |', ...rows.map(row => '| ' + row.map(md).join(' | ') + ' |')].join('\n')
}
function htmlTable(headers, rows) {
    return `<div class="table-scroll"><table><thead><tr>${headers.map(value => `<th>${escapeHtml(value)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(value => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}
const mdParts = ['# Constella 1.5.0 阶段实施与交互验证报告', '> 已实现内容、修复证据和当前限制；未发布，未宣称里程碑完成。']
const htmlParts = []
for (const block of blocks) {
    if (block.kind === 'heading') { mdParts.push(`## ${block.text}`); htmlParts.push(`<h2 id="${block.id}">${escapeHtml(block.text)}</h2>`) }
    else if (block.kind === 'paragraph') { mdParts.push(block.text); htmlParts.push(`<p>${escapeHtml(block.text)}</p>`) }
    else if (block.kind === 'list') { mdParts.push(block.items.map(value => '- ' + value).join('\n')); htmlParts.push(`<ul>${block.items.map(value => `<li>${escapeHtml(value)}</li>`).join('')}</ul>`) }
    else if (block.kind === 'table' || block.kind === 'details') {
        mdParts.push(...(block.kind === 'details' ? [`### ${block.title}`] : []), markdownTable(block.headers, block.rows))
        const content = htmlTable(block.headers, block.rows)
        htmlParts.push(block.kind === 'details' ? `<details><summary>${escapeHtml(block.title)}</summary>${content}</details>` : content)
    } else if (block.kind === 'links') {
        mdParts.push(block.items.map(item => `[${item.label}](${item.path})`).join(' · '))
        htmlParts.push(`<p class="links">${block.items.map(item => `<a href="${escapeHtml(item.path)}">${escapeHtml(item.label)}</a>`).join(' · ')}</p>`)
    } else if (block.kind === 'scene') {
        mdParts.push(`### ${block.title}`, block.description, `![${block.title}](${block.image})`, block.caption + (block.evidence ? ` · [原始记录](${block.evidence})` : ''), ...(block.video ? [`[查看对应短视频](${block.video.file}#t=${block.video.start}${block.video.end ? ',' + block.video.end : ''})`] : []))
        htmlParts.push(`<section class="scene"><h3>${escapeHtml(block.title)}</h3><p>${escapeHtml(block.description)}</p><figure><a href="${escapeHtml(block.image)}"><img src="${escapeHtml(block.image)}" loading="lazy" alt="${escapeHtml(block.title)}"></a><figcaption>${escapeHtml(block.caption)}${block.evidence ? ` · <a href="${escapeHtml(block.evidence)}">原始记录</a>` : ''}</figcaption></figure>${block.video ? `<details><summary>播放对应交互片段</summary><video controls preload="none" poster="${escapeHtml(block.image)}" src="${escapeHtml(block.video.file)}#t=${block.video.start}${block.video.end ? ',' + block.video.end : ''}">浏览器不支持 WebM，请使用相应截图或在支持的浏览器打开。</video><p class="muted">播放按原采集时间重放，不作为性能基准。</p></details>` : '<p class="muted">此精选图未挂载不匹配或缺少证明的视频；完整档案保留对应记录。</p>'}</section>`)
    } else if (block.kind === 'gif') {
        mdParts.push(`### ${block.title}`, `![${block.title}](${block.image})`, block.caption)
        htmlParts.push(`<figure><h3>${escapeHtml(block.title)}</h3><img src="${escapeHtml(block.image)}" loading="lazy" alt="${escapeHtml(block.title)}"><figcaption>${escapeHtml(block.caption)}</figcaption></figure>`)
    } else if (block.kind === 'checks') {
        mdParts.push(markdownTable(['检查', '结果', '范围与证据'], block.checks.map(check => [check.name, check.status, check.details || '详见机器清单。'])))
        for (const check of block.checks.filter(value => value.evidence.length)) mdParts.push(`${check.name}：${check.evidence.map(item => `[${item.label}](${item.path})`).join(' · ')}`)
        htmlParts.push(htmlTable(['检查', '结果', '范围'], block.checks.map(check => [check.name, check.status, check.details || '详见机器清单。'])))
        for (const check of block.checks.filter(value => value.evidence.length)) htmlParts.push(`<p class="links">${escapeHtml(check.name)}：${check.evidence.map(item => `<a href="${escapeHtml(item.path)}">${escapeHtml(item.label)}</a>`).join(' · ')}</p>`)
    }
}
const style = `:root{color-scheme:light;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:#243248;background:#eef2f7;line-height:1.75}*{box-sizing:border-box}body{margin:0}main{max-width:1080px;margin:auto;padding:42px 38px 70px;background:#fff;min-height:100vh}header{border-bottom:1px solid #dce4ef;padding-bottom:25px;margin-bottom:28px}.eyebrow{color:#476087;font-weight:650;letter-spacing:.08em;font-size:13px}h1{font-size:clamp(25px,4.2vw,38px);line-height:1.3;color:#192740;margin:10px 0 16px}h2{margin:42px 0 16px;line-height:1.4;font-size:25px;border-left:4px solid #7587bd;padding-left:12px}h3{margin:24px 0 12px;font-size:20px}p,li{overflow-wrap:anywhere}p{margin:13px 0}li{margin:8px 0}ul{padding-left:24px}a{color:#244fb2;text-underline-offset:3px}nav{display:flex;flex-wrap:wrap;gap:9px 18px;font-size:14px}.intro{color:#52627a;font-size:17px}.badge{display:inline-block;background:#eef2fa;color:#3b5078;border-radius:6px;padding:4px 10px;font-size:13px}.table-scroll{overflow:auto;max-width:100%;margin:18px 0}table{border-collapse:collapse;width:100%;font-size:14px;text-align:left;line-height:1.55}th,td{border:1px solid #dce3ee;padding:11px 12px;vertical-align:top;overflow-wrap:anywhere;min-width:95px}th{background:#f2f5fa;color:#34496d;font-weight:650}td:first-child{min-width:145px}.scene{border:1px solid #e0e6ef;border-radius:12px;padding:4px 20px 18px;margin:24px 0;background:#fcfdff}figure{margin:15px 0}img,video{display:block;width:100%;height:auto;border-radius:7px;background:#edf1f7}img{border:1px solid #e0e6ef}figcaption,.muted{font-size:13px;color:#596b83;line-height:1.6}figcaption{margin-top:9px}details{margin:15px 0;border:1px solid #dde5ef;border-radius:8px;padding:12px 14px}summary{cursor:pointer;font-weight:600;color:#3e5272}details video{margin-top:12px}.links{font-size:14px}footer{margin-top:45px;padding-top:18px;border-top:1px solid #dce4ef;color:#62718a;font-size:13px}@media(max-width:600px){main{padding:25px 16px 45px}h2{font-size:22px;margin-top:34px}.scene{padding:3px 11px 14px;border-radius:8px}table{font-size:13px}th,td{padding:9px 8px}nav{font-size:13px;gap:8px 14px}.intro{font-size:15px}details{padding:10px}td:first-child{min-width:120px}}@media print{body{background:#fff}main{max-width:none;padding:0}nav,video{display:none}h2,h3{break-after:avoid}figure,table{break-inside:avoid}a{color:inherit}.scene{break-inside:avoid}}`
const html = `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Constella 1.5.0 阶段实施与交互验证报告</title><style>${style}</style></head><body><main><header><div class="eyebrow">CONSTELLA · PHASE REVIEW</div><h1>1.5.0 阶段实施与交互验证报告</h1><p class="intro">已实现内容、真实画面、修复证据与当前限制。</p><p><span class="badge">未发布 · 尚未达到完整里程碑</span></p><nav>${blocks.filter(block => block.kind === 'heading').map(block => `<a href="#${block.id}">${escapeHtml(block.text)}</a>`).join('')}</nav></header>${htmlParts.join('\n')}<footer>批次 ${escapeHtml(interactions.batch || context.batchId)} · ${escapeHtml(date(now))} · 本页及素材均使用本地相对链接，无远端依赖。</footer></main></body></html>\n`
fs.writeFileSync(path.join(delivery, 'report.md'), mdParts.filter(Boolean).join('\n\n') + '\n')
fs.writeFileSync(path.join(delivery, 'report.html'), html)
const generation = { at: now, passed: true, batch: interactions.batch || context.batchId, inputHashes: { 'interactions.json': hash(interactionsFile), 'verification/current-validation.json': hash(validationFile) }, outputs: ['report.md', 'report.html'], checksShown: checks.length, selectedMedia, selectedGifs: selectedGifs.map(gif => ({ group: gif.group, file: gif.file, capture: gif.capture, evidenceSource: gifSource(gif).evidenceSource || { kind: evidenceKind(gifSource(gif)) }, sourceLabel: sourceLabel(gifSource(gif)) })), evidenceSources, nativeInput: 'unavailable by user constraint; not attempted', milestoneComplete: false, releaseBuild: false }
fs.mkdirSync(path.join(delivery, 'verification'), { recursive: true })
fs.writeFileSync(path.join(delivery, 'verification/phase-report-generation.json'), JSON.stringify(generation, null, 2) + '\n')
console.log(JSON.stringify({ passed: true, batch: generation.batch, checks: checks.length, scenes: selectedMedia.length, outputs: generation.outputs.map(file => path.join(delivery, file)) }))
