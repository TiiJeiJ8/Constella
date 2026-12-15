// Output isolation and source-guard regression; no Electron or product data.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { createContext, createRunContext, loadContext, regressionContext, scenePath, uniqueId } = require('./run-context.cjs')
const { captureSources, verifyBuild } = require('./source-manifest.cjs')
const previous = process.env.CONSTELLA_REVIEW_CONTEXT
const root = createContext({ batchId: uniqueId('context-regression') })
try {
    const first = createRunContext(root, { label: 'same-group' })
    const second = createRunContext(root, { label: 'same-group' })
    assert.notEqual(first.runRoot, second.runRoot)
    assert.notEqual(first.deliver, second.deliver)
    fs.mkdirSync(first.deliver, { recursive: true })
    fs.writeFileSync(path.join(first.deliver, 'sentinel.txt'), 'original')
    fs.mkdirSync(second.deliver, { recursive: true })
    fs.writeFileSync(path.join(second.deliver, 'sentinel.txt'), 'new')
    assert.equal(fs.readFileSync(path.join(first.deliver, 'sentinel.txt'), 'utf8'), 'original')
    assert.throws(() => createRunContext(root, { runId: first.runId }), /EEXIST/)
    const invalid = path.join(root.base, 'invalid-context.json')
    fs.writeFileSync(invalid, JSON.stringify({ ...first, deliver: path.dirname(root.base) }))
    assert.throws(() => loadContext({ contextFile: invalid }), /escapes/)
    process.env.CONSTELLA_REVIEW_CONTEXT = root.contextFile
    const regression = regressionContext('context-control')
    assert(regression.base.includes(path.join('.cache', 'regressions', 'context-control')))
    assert.equal(regression.runtime, root.runtime)
    assert.equal(loadContext({ contextFile: regression.contextFile }).runtime, root.runtime)
    assert(!regression.deliver.includes(path.join('docs', 'design')))
    const profilePaths = []
    for (const testName of ['editor-replace-all', 'hyperlink-save', 'dual-client-canvas']) {
        const sample = regressionContext(testName)
        const secondSample = regressionContext(testName)
        assert.notEqual(sample.base, secondSample.base, 'repeated regression keeps an independent batch')
        assert(sample.base.startsWith(path.join(sample.web, '.cache', 'regressions', testName) + path.sep))
        assert.match(sample.batchId, /^b-[a-f0-9]{10}$/)
        assert.match(sample.runId, /^r-[a-f0-9]{10}$/)
        assert.equal(sample.runLabel, testName)
        assert(Number.isFinite(Date.parse(sample.createdAt)), 'timestamp remains in context metadata')
        const scene = scenePath(sample, 'intentionally-long-descriptive-scene-label')
        assert.match(path.basename(scene), /^s-[a-f0-9]{10}$/)
        assert.notEqual(scene, scenePath(sample, 'intentionally-long-descriptive-scene-label'))
        const profile = path.join(scene, 'peer-editor', 'profile')
        fs.mkdirSync(path.dirname(profile), { recursive: true })
        require('./test-runtime.cjs').createRunDirectory(profile)
        const files = [path.join(profile, 'Network', 'Network Persistent State'),
            path.join(profile, 'IndexedDB', 'http_127.0.0.1_65535.indexeddb.leveldb', '000003.log')]
        assert(profile.length < 180, `peer profile must leave room for Chromium storage: ${profile.length}`)
        for (const file of files) {
            assert(file.length < 240, `representative Chromium file retains a Windows path margin: ${file.length}`)
            fs.mkdirSync(path.dirname(file), { recursive: true })
            fs.writeFileSync(file, 'synthetic path validation')
            assert.equal(fs.readFileSync(file, 'utf8'), 'synthetic path validation')
        }
        profilePaths.push({ testName, profile, profileLength: profile.length,
            representativeFiles: files.map(file => ({ file, length: file.length, readWritePassed: true })) })
    }
    const source = captureSources()
    assert(source.sources['web/index.html'])
    assert(Object.keys(source.sources).some(file => file.startsWith('web/public/')))
    fs.mkdirSync(root.buildRoot, { recursive: true })
    const sourceFile = path.join(root.buildRoot, 'source-before.json')
    fs.writeFileSync(sourceFile, JSON.stringify(source))
    fs.writeFileSync(path.join(root.buildRoot, 'build-result.json'), JSON.stringify({ passed: true }))
    verifyBuild(root)
    source.sources['web/index.html'] = 'deliberately invalid source hash'
    fs.writeFileSync(sourceFile, JSON.stringify(source))
    assert.throws(() => verifyBuild(root), /differs from this build/)
    const result = { passed: true, noGui: true, profilePaths, checks: [
        'same group retains distinct run outputs', 'old output bytes preserved', 'duplicate run refused',
        'output escape refused', 'regression output independent of selected review build',
        'compact regression identities keep peer profiles below 180 characters',
        'representative Chromium Network and IndexedDB files read/write below 240 characters',
        'entry/public recorded', 'changed build source refused'
    ] }
    fs.mkdirSync(root.verificationRoot, { recursive: true })
    const file = path.join(root.verificationRoot, 'context-validation.json')
    fs.writeFileSync(file, JSON.stringify(result, null, 2))
    console.log(JSON.stringify({ ...result, result: file }))
} finally {
    if (previous === undefined) delete process.env.CONSTELLA_REVIEW_CONTEXT
    else process.env.CONSTELLA_REVIEW_CONTEXT = previous
}
