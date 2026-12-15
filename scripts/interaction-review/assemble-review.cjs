// Assemble explicitly selected recordings into a new batch, preserving imported evidence.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { context, deliver, base, workspace, write, json, hash, captureKey } = require('./evidence-context.cjs')
const option = name => process.argv.filter(a => a.startsWith(`--${name}=`)).map(a => a.slice(name.length + 3))
const registryFile = path.join(deliver, 'provenance', 'selected-runs.json')
const registry = fs.existsSync(registryFile) ? json(registryFile) : { batchId: context.batchId, imports: [], runs: [] }
function files(root) { return fs.readdirSync(root, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(root, e.name)) : [path.join(root, e.name)]) }
function contained(root, target) { const relative = path.relative(root, target); return relative && !relative.startsWith('..') && !path.isAbsolute(relative) }
function collectRunProvenance(run, suffix) {
    const provenanceRun = path.join(deliver, 'provenance', 'runs', suffix), provenanceFiles = []
    // Preserve all scene snapshots and guards without scanning browser profiles.
    const sceneRoot = path.join(run.runRoot, 'scenes')
    const sceneDirectories = fs.existsSync(sceneRoot)?fs.readdirSync(sceneRoot,{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>path.join(sceneRoot,e.name)):[]
    const locations = [run.runRoot, ...fs.readdirSync(run.runRoot, { withFileTypes: true }).filter(e=>e.isDirectory()&&!['delivery','scenes'].includes(e.name)).map(e=>path.join(run.runRoot,e.name)), ...sceneDirectories]
    for (const directory of locations) for (const name of ['source-at-run.json', 'tools-at-run.json', 'source-guard.json']) {
        const original = path.join(directory, name)
        if (!fs.existsSync(original)) continue
        const relative = path.relative(run.runRoot, original), target = path.join(provenanceRun, relative)
        if (fs.existsSync(target)) assert.equal(hash(target), hash(original), 'Selected run provenance cannot be overwritten: ' + target)
        else { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(original, target) }
        provenanceFiles.push({file:path.relative(deliver,target).replaceAll('\\','/'),kind:name==='source-at-run.json'?'product-source-at-run':name==='source-guard.json'?'source-guard':'tools-at-run',sha256:hash(target)})
    }
    for(const guard of provenanceFiles.filter(p=>p.kind==='source-guard')){
        const embedded=json(path.join(deliver,guard.file)).before
        // Early shell supplement launches stored the original captured source in
        // guard.before. Reference those exact preserved bytes, with the selector
        // explicit; do not invent a standalone snapshot captured at a later time.
        if(!provenanceFiles.some(p=>p.kind==='product-source-at-run'&&path.dirname(p.file)===path.dirname(guard.file))&&embedded?.sources)provenanceFiles.push({...guard,kind:'product-source-at-run',selector:'before',scope:'Original source snapshot embedded in completed scene guard; no standalone source-at-run file was recorded.'})
        if(!provenanceFiles.some(p=>p.kind==='tools-at-run'&&path.dirname(p.file)===path.dirname(guard.file))&&embedded?.tools)provenanceFiles.push({...guard,kind:'tools-at-run',selector:'before.tools',scope:'Original tool hashes embedded in completed scene guard.'})
    }
    return {provenanceFiles,scenes:sceneDirectories.map(directory=>path.relative(run.runRoot,directory).replaceAll('\\','/'))}
}
for (const requested of option('import')) {
    const source = path.resolve(requested)
    assert(fs.existsSync(path.join(source, 'interactions.json')), 'Import a complete historical review delivery')
    assert(!fs.existsSync(deliver) || fs.readdirSync(deliver).length === 0, 'Import only into an empty new batch delivery')
    assert(source !== deliver && !contained(source, deliver), 'Import destination must be separate')
    fs.cpSync(source, deliver, { recursive: true, errorOnExist: true, force: false })
    const sourceBase = option('import-base')[0] || path.join(workspace, 'web/.cache/v150-interactions')
    for (const file of files(path.join(deliver, 'records')).filter(f => f.endsWith('-capture.json'))) {
        const capture = json(file)
        capture.sourceBase ||= sourceBase
        capture.captureIdentity ||= `${capture.sourceBase}:${capture.rawFrames}`
        capture.historical = true
        write(file, capture)
    }
    for (const file of files(path.join(deliver, 'records')).filter(f => f.endsWith('-video.json') || f.endsWith('-gif.json'))) {
        const proof = json(file)
        const group = proof.group || path.basename(file).replace(/-(?:video|gif)\.json$/, '')
        const captureFile = path.join(deliver, 'records', `${group}-capture.json`)
        if (fs.existsSync(captureFile)) { const capture = json(captureFile); if (proof.capture === capture.rawFrames) proof.captureIdentity ||= captureKey(capture) }
        write(file, proof)
    }
    const previousManifest = json(path.join(source, 'interactions.json'))
    const importedRuns = new Map()
    for (const entry of previousManifest.entries || []) for (const evidence of entry.runs || []) {
        const identity = `${evidence.id}:${evidence.group}:${evidence.captureId || evidence.id}:${evidence.at}`
        if (!importedRuns.has(identity)) importedRuns.set(identity, { ...evidence, originalRecordFile: path.basename(evidence.recordFile || ''), historical: true, importedBatchId: previousManifest.batch })
    }
    write(path.join(deliver, 'records', 'imported-history.json'), { group: 'imported-history', entries: [...importedRuns.values()] })
    const historicalProvenance = path.join(deliver, 'provenance', 'historical', 'imported-baseline')
    fs.mkdirSync(historicalProvenance, { recursive: true })
    for (const name of ['source-before.json', 'source-current.json', 'build-result.json']) {
        const original = path.join(source, 'provenance', name)
        if (fs.existsSync(original)) fs.copyFileSync(original, path.join(historicalProvenance, name))
    }
    registry.imports.push({ source, sourceBase, at: new Date().toISOString(), sourceManifestSha256: fs.existsSync(path.join(source, 'files.json')) ? hash(path.join(source, 'files.json')) : null, scope: 'Historical imported snapshot; current-source acceptance is separate.' })
}
for (const requested of option('run-context')) {
    const run = json(path.resolve(requested))
    assert(run.runId && run.deliver, 'Select a child run context')
    const source = path.resolve(run.deliver), suffix = run.runId.replace(/[^a-zA-Z0-9._-]/g, '-')
    const alreadySelected = registry.runs.find(r => r.runId === run.runId)
    if (alreadySelected) {
        assert.equal(alreadySelected.buildId, run.buildId, 'Selected run build identity is immutable')
        Object.assign(alreadySelected,collectRunProvenance(run, suffix))
        continue
    }
    const sourceFiles = files(source)
    const groups = new Set(sourceFiles.filter(f => path.dirname(f) === path.join(source, 'records') && f.endsWith('-capture.json')).map(f => path.basename(f).slice(0, -13)))
    const groupMap = new Map([...groups].map(group => [group, `${group}--${suffix}`]))
    const pathMap = new Map()
    for (const file of sourceFiles) {
        const relative = path.relative(source, file).replaceAll('\\', '/')
        let target
        if (relative.startsWith('records/')) {
            const name = path.basename(relative)
            const group = [...groups].sort((a,b)=>b.length-a.length).find(g => name === `${g}.json` || name.startsWith(`${g}-`))
            target = group ? `records/${groupMap.get(group)}${name.slice(group.length)}` : `records/${suffix}--${name}`
        } else if (relative.startsWith('media/')) {
            const group = relative.split('/')[1]
            target = groupMap.has(group) ? `media/${groupMap.get(group)}/${relative.split('/').slice(2).join('/')}` : `runs/${suffix}/${relative}`
        } else target = `runs/${suffix}/${relative}`
        pathMap.set(relative, target)
    }
    function rewrite(value, key) {
        if (typeof value === 'string') {
            if (key === 'group' && groupMap.has(value)) return groupMap.get(value)
            if (pathMap.has(value)) return pathMap.get(value)
            // Recorders name a future session.webm before the encoder creates it.
            // Its capture group still fixes the namespace, even without a file yet.
            const media = /^media\/([^/]+)\/(.+)$/.exec(value)
            if (media && groupMap.has(media[1])) return `media/${groupMap.get(media[1])}/${media[2]}`
            // observation often contains JSON with paths, preserve readable serialized content.
            if (key === 'observation') { try { return JSON.stringify(rewrite(JSON.parse(value))) } catch {} }
            return value
        }
        if (Array.isArray(value)) return value.map(v => rewrite(v))
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v, k)]))
        return value
    }
    for (const file of sourceFiles) {
        const relative = path.relative(source, file).replaceAll('\\', '/'), target = path.join(deliver, pathMap.get(relative))
        assert(!fs.existsSync(target), 'Selected run cannot overwrite existing evidence: ' + target)
        if (file.endsWith('.json')) {
            const original = json(file), value = rewrite(original)
            if (value.entries) value.entries = value.entries.map(e => ({ ...e, batchId: run.batchId, runId: run.runId, buildId: run.buildId, originalGroup: original.group, originalRecordFile: path.basename(file) }))
            if (relative.endsWith('-capture.json')) { value.sourceBase ||= run.base; value.captureIdentity ||= `${value.sourceBase}:${value.rawFrames}`; value.runId = run.runId; value.buildId = run.buildId; value.originalGroup = original.group || path.basename(file).slice(0, -13) }
            write(target, value)
        } else { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(file, target) }
    }
    const provenance = collectRunProvenance(run, suffix)
    registry.runs.push({ runId: run.runId, buildId: run.buildId, contextFile: path.resolve(requested), source, groups: Object.fromEntries(groupMap), ...provenance, at: new Date().toISOString() })
}
write(registryFile, registry)
console.log(JSON.stringify({ passed: true, batchId: context.batchId, imported: registry.imports.length, selectedRuns: registry.runs.length, delivery: deliver }))
