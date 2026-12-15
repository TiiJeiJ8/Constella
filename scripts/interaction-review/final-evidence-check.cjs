const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { deliver, workspace, write, json, hash, context, sourceSnapshot, captureKey } = require('./evidence-context.cjs')
const manifest = json(path.join(deliver, 'interactions.json'))
const baseline = sourceSnapshot().value
const changed = Object.entries(baseline.sources).filter(([p, h]) => !fs.existsSync(path.join(workspace, p)) || hash(path.join(workspace, p)) !== h).map(([p]) => p)
assert.equal(changed.length, 0, 'current build product source hashes unchanged; rebuild after edits')
const references = [], remote = [], externalLinks = []
const resultFile = path.join(deliver, 'verification/final-evidence-check.json')
function localRef(origin, ref) {
    if (!ref || ref.startsWith('#') || ref.startsWith('data:')) return
    if (/^(?:https?:)?\/\//.test(ref)) { remote.push({ origin, ref }); return }
    if (/^[a-z]+:/i.test(ref)) return
    const target = path.resolve(path.dirname(path.join(deliver, origin)), decodeURIComponent(ref.split('#')[0].split('?')[0]))
    const relative = path.relative(deliver, target)
    assert(!relative.startsWith('..') && !path.isAbsolute(relative), 'reference stays in package ' + origin)
    // The guide links this check's result before the first execution creates it.
    // Check every other target now and this output immediately after writing it.
    if(target!==resultFile)assert(fs.existsSync(target), 'reference exists ' + origin + ' ' + ref)
    references.push({ origin, ref })
}
const reviewPages=['index.html', 'REVIEW-GUIDE.html',...(fs.existsSync(path.join(deliver,'report.html'))?['report.html']:[])]
for (const name of reviewPages) for (const element of fs.readFileSync(path.join(deliver, name), 'utf8').matchAll(/<([a-z][\w-]*)\b([^>]*)>/gi))for(const match of element[2].matchAll(/\b(?:href|src)=["']([^"']+)["']/g)){
    if(name==='report.html'&&element[1].toLowerCase()==='a'&&/^(?:https?:)?\/\//.test(match[1]))externalLinks.push({origin:name,ref:match[1]})
    else localRef(name,match[1])
}
assert.equal(remote.length, 0, 'review pages use no remote media or dependencies')
const groups = new Set(), rawFiles = new Set(), currentBuildGroups = new Set(), currentBuildRawFiles = new Set()
for (const entry of manifest.entries) {
    if (entry.sourceCatalog) localRef('index.html', entry.sourceCatalog)
    assert.notEqual(entry.status, 'pending', 'every catalog row is executed, triaged or explicitly blocked: ' + entry.id)
    for (const record of entry.runs) {
        rawFiles.add(record.recordFile)
        if(record.evidenceSource?.currentBuildEligible)currentBuildRawFiles.add(record.recordFile)
        for(const proof of record.evidenceSource?.provenanceFiles||[]){localRef('index.html',proof.file);assert.equal(hash(path.join(deliver,proof.file)),proof.sha256,'execution provenance bytes intact')}
        for (const file of [record.recordFile, ...(record.secondaryImages || []), ...(record.artifactPaths || []), ...(record.imageAvailable ? [record.image] : [])]) localRef('index.html', file)
        if (record.clipAvailable) {
            const proof = json(path.join(deliver, 'records', record.group + '-video.json')), capture = json(path.join(deliver, 'records', record.group + '-capture.json'))
            assert(proof.passed && proof.capture === capture.rawFrames && (!proof.captureIdentity || proof.captureIdentity === captureKey(capture)) && proof.file === record.clip)
            assert.equal(fs.statSync(path.join(deliver, proof.file)).size, proof.size)
            assert(record.start >= 0 && record.end >= record.start && record.end <= proof.duration + .1)
            groups.add(record.group);if(record.evidenceSource?.currentBuildEligible)currentBuildGroups.add(record.group);localRef('index.html', record.clip)
        }
    }
}
for (const finding of manifest.confirmedFindings || []) {
    assert(finding.status === 'open' || finding.status === 'verified-fixed' && finding.resolutionEvidence?.length, 'finding has explicit current disposition')
    for(const evidence of finding.resolutionEvidence||[])assert(evidence.buildId===context.buildId&&evidence.evidenceSource?.currentBuildEligible,'resolution belongs to guarded current build')
}
const tools = path.join(deliver, 'provenance', 'recording-tools')
const sourceOnly=(source)=>!source.split(path.sep).includes('__pycache__')&&!source.endsWith('.pyc')
fs.cpSync(__dirname, tools, { recursive: true, filter:sourceOnly })
fs.cpSync(path.join(__dirname, '../test-support'), path.join(deliver, 'provenance', 'test-support'), { recursive: true, filter:sourceOnly })
const regressionTools=path.join(deliver,'provenance','regression-tools')
const regressionNames=['README.md','validate-editor-replace-all.cjs','record-hyperlink-regression.cjs','validate-dual-client-canvas.cjs','validate-pdf-output-lifecycle.cjs','validate-pdf-output-integration.cjs','validate-electron-pdf-output.cjs','pdf-output-fixture.ts']
fs.mkdirSync(regressionTools,{recursive:true})
for(const name of regressionNames){const file=path.join(__dirname,'..',name);assert(fs.existsSync(file),'regression tool source exists '+name);fs.copyFileSync(file,path.join(regressionTools,name))}
write(path.join(regressionTools,'SNAPSHOT-NOTE.md'),'# 长期回归工具源码快照\n\n这些文件供审阅源码与命令，不是资料包内可独立执行的应用。执行须回到 web 项目，保留原 scripts 相对目录，使用 web/server 自身 package.json 依赖和同批产品来源；共享工具快照见 ../test-support，版本录制见 ../recording-tools。三个长期回归输出隔离数据到项目 .cache，不向 docs 写运行数据。本资料包不包含 profile、数据库或原始帧。\n')
const { captureSources } = require('../test-support/source-manifest.cjs')
write(path.join(deliver, 'provenance', 'tools-at-assembly.json'), { at: new Date().toISOString(), tools: captureSources().tools, scope: 'Tool source at assembly; individual runs record their own execution source.' })
const result = { at: new Date().toISOString(), passed: true, batch: context.batchId, buildId:context.buildId, sourceFilesChecked: Object.keys(baseline.sources).length, changed, sourceCheckScope:'Current workspace versus this build baseline only; imported/earlier-build executions retain their own provenance.',reviewPages,localReferencesChecked: references.length, remote: [],externalLinks,archivePlayableVideoGroups: groups.size, archiveLinkedRawRecordFiles: rawFiles.size,currentBuildPlayableVideoGroups:currentBuildGroups.size,currentBuildLinkedRawRecordFiles:currentBuildRawFiles.size,evidenceSources:manifest.evidenceSources,counts: manifest.counts, total: manifest.total, asserted: manifest.asserted, historicalConfirmedIssues: manifest.historicalConfirmedIssues, currentOpenIssues: manifest.confirmedIssues, resolvedIssues: manifest.resolvedIssues, limitations: 'Combined archive totals are not current-build acceptance. Computer Use unavailable by instruction. CDP, controlled paths and actual PDF files do not establish native OS interaction or milestone/release completion.' }
write(resultFile, result)
assert(fs.existsSync(resultFile),'final evidence result was written')
console.log(JSON.stringify(result))
