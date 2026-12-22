const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const cp = require('node:child_process')
const assert = require('node:assert/strict')

const web = path.resolve(__dirname, '..')
const workspace = path.resolve(web, '..')
const docs = path.join(workspace, 'docs')
const evidence = path.join(docs, 'design/ai-integration/production-evidence')
const manifest = JSON.parse(fs.readFileSync(path.join(evidence, 'manifest.json'), 'utf8'))
const archived = process.argv.includes('--archived')
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const resolved = relative => path.resolve(workspace, relative)

for (const artifact of manifest.artifacts) {
    const file = path.join(evidence, artifact.name)
    assert(file.startsWith(evidence + path.sep), 'Artifact path escaped evidence directory: ' + artifact.name)
    assert.equal(fs.statSync(file).size, artifact.bytes, artifact.name + ' byte length')
    assert.equal(digest(file), artifact.sha256, artifact.name + ' SHA-256')
}
for (const source of archived ? [] : manifest.sources)
    assert.equal(digest(resolved(source.name)), source.sha256, source.name + ' source SHA-256')

for (const name of ['web', 'server', 'docs']) {
    const current = cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: path.join(workspace, name), encoding: 'utf8' }).trim()
    assert.equal(current, manifest.heads[name], name + ' HEAD')
}
assert.equal(cp.execFileSync('git', ['status', '--porcelain'], { cwd: path.join(workspace, 'server'), encoding: 'utf8' }), '', 'The server worktree must remain clean')

const baseline = JSON.parse(fs.readFileSync(path.join(evidence, 'rollback-baseline.json'), 'utf8'))
for (const entry of baseline) {
    const snapshot = path.join(web, '.cache/ai-production-integration-20261218/before', entry.name)
    assert.equal(digest(snapshot), entry.sha256, entry.name + ' rollback snapshot SHA-256')
}

const demo = manifest.approvedDemo
const html = path.join(docs, 'design/ai-integration/prototype/index.html')
assert.equal(fs.statSync(html).size, demo.bytes)
assert.equal(digest(html), demo.sha256)
const frozenDirectory = path.dirname(html) + path.sep + 'evidence' + path.sep
for (const item of demo.frozenEvidence) assert.equal(digest(frozenDirectory + item.name), item.sha256, 'Frozen Demo ' + item.name)

for (const row of manifest.checks) {
    assert.equal(row.exitCode, 0, row.command + ' exit status')
    assert(manifest.artifacts.some(artifact => artifact.name === row.evidence), row.command + ' has no archived result')
}
const readJson = name => JSON.parse(fs.readFileSync(path.join(evidence, name), 'utf8'))
const readText = name => fs.readFileSync(path.join(evidence, name), 'utf8')
for (const name of [
    'workspace-result.json', 'surface-result.json', 'editor-result.json',
    'electron-provider-result.json', 'web-provider-result.json',
    'native-credentials-result.json', 'adoption-result.json', 'room-fixture-result.json',
    'provider-settings-visual.json', 'provider-model-parameters.json'
]) assert.equal(readJson(name).passed, true, name)
assert.equal(readJson('provider-probe-production.json').implementedPolicy.catalogOutage, 'allow-explicitly-selected-known-model-with-warning')
assert.equal(readJson('provider-probe-production.json').implementedPolicy.catalogMissing, 'allow-explicit-manual-override')
assert(readText('unit.log').includes('# pass 112') && readText('unit.log').includes('# fail 0'), 'All public AI unit cases passed')
assert(readText('build.log').includes('dist-electron/main.js'), 'Electron main production build')
assert(readText('build.log').includes('dist-electron/preload.js'), 'Electron preload production build')
assert(readText('docs-check.log').includes('"passed":true'), 'AI documentation checks')
assert(readText('frozen-demo-check.log').includes('"identicalEvidenceFiles":42'), 'Approved Demo delivery check')

const settings = readJson('provider-settings-visual.json')
assert.equal(settings.settingsVisuals.length, 4)
assert.equal(settings.settingsVisuals.every(row => row.panelFits && row.modelsFit && row.searchHit), true)
assert.equal(readJson('provider-model-parameters.json').generationPosts, 0)
assert.equal(readJson('web-provider-result.json').paidRequests, 0)
assert.equal(readJson('electron-provider-result.json').paidRequests, 0)
assert.equal(readJson('adoption-result.json').paidRequests, 0)
assert.equal(readJson('room-fixture-result.json').paidRequests, 0)

console.log(JSON.stringify({
    passed: true, artifacts: manifest.artifacts.length, screenshots: manifest.artifacts.filter(item => item.name.endsWith('.png')).length,
    sources: archived ? 0 : manifest.sources.length, archivedSourceDigestsSkipped: archived,
    checks: manifest.checks.length, rollbackSnapshots: baseline.length,
    frozenDemoFiles: demo.frozenEvidence.length, serverClean: true, generationWithRealKeys: 0, externalRequestsForProviderUi: 0
}))
