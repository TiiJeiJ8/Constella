const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const cp = require('node:child_process')
const assert = require('node:assert/strict')

const web = path.resolve(__dirname, '..')
const root = path.resolve(web, '..')
const evidence = path.join(root, 'docs/design/ai-integration/feedback-evidence')
const manifest = JSON.parse(fs.readFileSync(path.join(evidence, 'manifest.json'), 'utf8'))
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const resolve = name => {
    const file = path.resolve(root, name)
    assert(file.startsWith(root + path.sep), 'Path escaped workspace: ' + name)
    return file
}
const read = name => fs.readFileSync(path.join(evidence, name), 'utf8')
const json = name => JSON.parse(read(name))

for (const artifact of manifest.artifacts) {
    const file = path.resolve(evidence, artifact.name)
    assert(file.startsWith(evidence + path.sep), 'Path escaped evidence: ' + artifact.name)
    assert.equal(fs.statSync(file).size, artifact.bytes, artifact.name + ' byte length')
    assert.equal(digest(file), artifact.sha256, artifact.name + ' SHA-256')
}
for (const source of manifest.sources) assert.equal(digest(resolve(source.name)), source.sha256, source.name + ' current source')
for (const name of ['web', 'server', 'docs']) {
    const cwd = path.join(root, name)
    assert.equal(cp.execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim(), manifest.heads[name], name + ' HEAD')
    cp.execFileSync('git', ['diff', '--check'], { cwd, stdio: 'pipe' })
    cp.execFileSync('git', ['diff', '--cached', '--check'], { cwd, stdio: 'pipe' })
}
assert.equal(cp.execFileSync('git', ['status', '--porcelain'], { cwd: path.join(root, 'server'), encoding: 'utf8' }), '', 'Server must remain clean')
assert.equal(JSON.parse(fs.readFileSync(path.join(web, 'package.json'), 'utf8')).version, manifest.versions.web)
assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'server/package.json'), 'utf8')).version, manifest.versions.server)

const rollback = json('rollback-baseline.json')
for (const entry of rollback) assert.equal(digest(path.join(web, '.cache/ai-production-integration-20261218/before', entry.name)), entry.sha256, 'RightPanel rollback ' + entry.name)
const feedbackBaseline = json('feedback-baseline.json')
for (const entry of feedbackBaseline) assert.equal(digest(path.join(web, '.cache/ai-feedback-implementation-20261218/before', entry.path)), entry.sha256, 'Feedback baseline ' + entry.path)

assert.equal(digest(resolve(manifest.history.manifest)), manifest.history.sha256, 'Historical manifest unchanged')
const archived = JSON.parse(cp.execFileSync(process.execPath, ['scripts/verify-ai-production-evidence.cjs', '--archived'], { cwd: web, encoding: 'utf8' }))
assert.equal(archived.passed, true)
assert.equal(archived.archivedSourceDigestsSkipped, true)
assert.equal(archived.frozenDemoFiles, 42)
assert.equal(digest(resolve('docs/design/ai-integration/prototype/index.html')), manifest.approvedDemo.sha256)
assert.equal(fs.statSync(resolve('docs/design/ai-integration/prototype/index.html')).size, manifest.approvedDemo.bytes)

for (const check of manifest.checks) {
    assert.equal(check.exitCode, 0, check.command + ' exit status')
    assert(manifest.artifacts.some(artifact => artifact.name === check.evidence), check.command + ' archived evidence')
}
const suites = [
    ['workspace-result.json', 'results', 27], ['followup-default-result.json', 'results', 2],
    ['editor-result.json', 'results', 18], ['web-provider-result.json', 'results', 13],
    ['electron-provider-result.json', 'scenarios', 5], ['adoption-result.json', 'scenarios', 13],
    ['room-fixture-result.json', 'scenarios', 2], ['surface-result.json', 'results', 1],
    ['feedback-result.json', 'results', 1]
]
for (const [name, field, count] of suites) {
    const result = json(name)
    assert.equal(result.passed, true, name)
    assert.equal(result[field].length, count, name + ' case count')
    assert(result[field].every(row => row.passed === true), name + ' all cases passed')
    if (name === 'editor-result.json') assert.equal(result.sandbox, true, 'Editors use the isolated in-memory fixture')
    else assert.equal(result.paidRequests, 0, name + ' no paid requests')
}
assert(read('unit.log').includes('# pass 119') && read('unit.log').includes('# fail 0'))
assert(read('build.log').includes('dist-electron/main.js') && read('build.log').includes('dist-electron/preload.js'))
assert(read('format.log').includes('All matched files use Prettier code style!'))
assert.equal(json('native-credentials-result.json').actualSafeStorage, true)
assert.equal(json('native-credentials-result.json').restoredAfterRestart, true)
assert.equal(json('provider-feedback.json').outsideDismiss, true)
assert.equal(json('provider-feedback.json').escapeOnlyDismissesPopover, true)
assert.equal(json('provider-feedback.json').refresh.gets, 1)
assert.equal(json('provider-feedback.json').refresh.toasts.length, 1)
assert.equal(json('feedback-details.json').chat.cloneStylesPreserved, true)
assert.equal(json('feedback-details.json').selection.fourthNodeDirectHit, true)
assert.equal(json('feedback-details.json').chatFlow.followupMessages, 4)
assert(json('followup-default-result.json').results.every(row => row.turns === 3 && row.olderAnswerReviewReflected), 'Three turns refresh older reviewed answers while retaining sent snapshots')
assert(json('adoption-result.json').scenarios.some(row => row.scenario === 'true-followup-two-answer-independent-edit-adoption-and-undo-redo' && row.passed))
assert(json('web-provider-result.json').results.some(row => row.scenario === 'web-assistant-settings-lifecycle' && row.activeHttpStreamAborted && row.stoppedConversationPreserved && row.browserReloadPreference))
assert.equal(JSON.parse(read('docs-check.log').trim()).passed, true)
assert.equal(manifest.knownLimitations.stylesCheck.exitCode, 1)
assert(read('styles.log').includes('src/plugins/externalView.css') && read('styles.log').includes('1 files need CSS formatting'))

console.log(JSON.stringify({
    passed: true, artifacts: manifest.artifacts.length,
    screenshots: manifest.artifacts.filter(item => item.name.endsWith('.png')).length,
    currentSources: manifest.sources.length, successfulChecks: manifest.checks.length,
    rollbackSnapshots: rollback.length, feedbackSnapshots: feedbackBaseline.length,
    archivedArtifacts: archived.artifacts, frozenDemoFiles: archived.frozenDemoFiles,
    serverClean: true, generationWithRealKeys: 0, paidRequests: 0,
    knownStylesFailure: 'unchanged src/plugins/externalView.css'
}))
