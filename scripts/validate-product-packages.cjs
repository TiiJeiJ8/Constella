// Verify this feature task's candidates separately from the earlier maintenance
// candidates. Native image processing intentionally adds production libraries;
// the maintenance task's dependency/0.5% growth constraint is not reused here.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const assert = require('node:assert/strict'), { spawnSync } = require('node:child_process')
const asar = require('@electron/asar'), sevenZip = require('7zip-bin').path7za
const web = path.resolve(__dirname, '..'), server = path.resolve(web, '../server')
const version = require(path.join(web, 'package.json')).version.replace(/^v/, '')
const defaultArtifacts = path.resolve(web, process.argv[2] || `release/release-${version}`)
const defaultEvidence = path.resolve(web, process.argv[3] || '.cache/product-packages')
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
function files(root) {
    const result = []
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        const name = path.join(root, entry.name)
        assert.ok(!entry.isSymbolicLink(), `Unexpected link: ${name}`)
        if (entry.isDirectory()) result.push(...files(name))
        else result.push(name)
    }
    return result.sort()
}
function inventory(root) {
    return files(root).map(file => ({ path: path.relative(root, file).replace(/\\/g, '/'), bytes: fs.statSync(file).size, sha256: hash(fs.readFileSync(file)) }))
}
function extract(file, target) {
    fs.mkdirSync(target, { recursive: true })
    const result = spawnSync(sevenZip, ['x', '-y', `-o${target}`, file], { encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, `Extract ${file}: ${result.stderr}`)
}
function checkTree(source, destination, prefix, checked, include = () => true) {
    for (const file of files(source).filter(include)) {
        const relative = path.relative(source, file)
        const candidate = path.join(destination, relative)
        assert.ok(fs.existsSync(candidate), `Missing ${prefix}/${relative}`)
        assert.equal(hash(fs.readFileSync(candidate)), hash(fs.readFileSync(file)), `Stale ${prefix}/${relative}`)
        checked.push(`${prefix}/${relative}`.replace(/\\/g, '/'))
    }
}
function sourceManifest() {
    const groups = { webSrc: path.join(web, 'src'), electron: path.join(web, 'electron'), muya: path.join(web, 'vendor/muya/src'), serverSrc: path.join(server, 'src'), serverConfig: path.join(server, 'config') }
    return Object.fromEntries(Object.entries(groups).map(([name, root]) => [name, inventory(root)]))
}
function main({ artifactsRoot = defaultArtifacts, evidence = defaultEvidence, utility, executableName = 'Constella.exe', suffix = '', released = false } = {}) {
    const extractedRoot = require('./test-support/test-runtime.cjs').temporaryDirectory('archives')
    fs.mkdirSync(evidence, { recursive: true })
    assert.equal(require(path.join(server, 'package.json')).version.replace(/^v/, ''), version)
    const report = { measuredAt: new Date().toISOString(), version, artifactsRoot, artifacts: {}, payloads: {}, checked: {}, sourceManifest: sourceManifest() }
    const payloadInventories = {}
    for (const kind of ['installer', 'zip']) {
        let file = path.join(artifactsRoot, `Constella_${version}_x64${suffix}${kind === 'installer' ? '-setup.exe' : '.zip'}`)
        if (!suffix && kind === 'installer' && !fs.existsSync(file)) file = path.join(artifactsRoot, `Constella_${version}_x64.exe`)
        assert.ok(fs.existsSync(file), `Candidate missing: ${file}`)
        report.artifacts[kind] = { file, bytes: fs.statSync(file).size, sha256: hash(fs.readFileSync(file)) }
        let payload = path.join(extractedRoot, kind)
        extract(file, payload)
        // The bundled 7-Zip can unwrap NSIS directly; other versions expose
        // its nested app archive. Accept either extraction representation.
        if (kind === 'installer' && !fs.existsSync(path.join(payload, executableName))) {
            const appArchive = files(payload).find(name => path.basename(name) === 'app-64.7z')
            assert.ok(appArchive, 'Missing NSIS payload')
            payload = path.join(extractedRoot, 'installer-app'); extract(appArchive, payload)
        }
        const executable = files(payload).find(name => path.basename(name) === executableName)
        assert.ok(executable, `Missing ${kind} executable`)
        payload = path.dirname(executable)
        report.payloads[kind] = payload
        const archive = path.join(payload, 'resources/app.asar')
        const manifest = JSON.parse(asar.extractFile(archive, 'package.json').toString())
        assert.equal(manifest.version.replace(/^v/, ''), version)
        assert.equal(manifest.constellaRuntime, utility ? 'utility' : 'node')
        if (released) {
            assert.equal(manifest.name, 'web')
            assert.equal(manifest.productName || 'Constella', 'Constella')
            require('./verify-package.cjs').verifyArchive(archive)
        }
        let frontendFiles = 0
        for (const directory of ['dist', 'dist-electron']) {
            const expected = directory === 'dist-electron'
                ? ['main.js', 'preload.js'].map(name => path.join(web, directory, name))
                : files(path.join(web, directory))
            for (const built of expected) {
                const relative = path.relative(web, built).replace(/\\/g, '/')
                assert.equal(hash(asar.extractFile(archive, path.normalize(relative))), hash(fs.readFileSync(built)), `Stale ${kind} ${relative}`)
                frontendFiles++
            }
        }
        const runtimeChecked = []
        for (const directory of ['dist', 'config', 'node_modules']) {
            if (released) continue
            const source = path.join(utility?.runtime || path.join(web, '.electron-server-runtime'), directory)
            // Mirror extraResources' explicit !.bin build filter.
            checkTree(source, path.join(payload, 'resources/server', directory), `server/${directory}`, runtimeChecked,
                file => directory !== 'node_modules' || path.relative(source, file).split(path.sep)[0] !== '.bin')
        }
        if (utility) {
            assert.ok(!fs.existsSync(path.join(payload, 'resources/node-runtime')))
            assert.ok(!files(payload).some(name => path.basename(name).toLowerCase() === 'node.exe'))
        } else if (!released) checkTree(path.join(web, '.electron-node-runtime/win-x64'), path.join(payload, 'resources/node-runtime/win-x64'), 'node-runtime', runtimeChecked)
        // Ensure the runtime was prepared from the current backend compilation.
        const currentBackend = []
        checkTree(path.join(server, 'dist'), path.join(payload, 'resources/server/dist'), 'current-server-dist', currentBackend, file => /\.(?:js|json)$/.test(file))
        let native
        if (utility) native = require('./utility/native.cjs').probe(utility.target, path.join(payload, 'resources/server'), extractedRoot)
        else {
            const nativeCheck = spawnSync(path.join(payload, 'resources/node-runtime/win-x64/node.exe'), [path.join(__dirname, 'verify-native-runtime.cjs'), path.join(payload, 'resources/server')], { encoding: 'utf8', windowsHide: true })
            assert.equal(nativeCheck.status, 0, `Packaged native runtime failed: ${nativeCheck.stderr}`)
            native = JSON.parse(nativeCheck.stdout)
        }
        report.checked[kind] = { frontendFiles, runtimeFiles: runtimeChecked.length, currentBackendFiles: currentBackend.length, native }
        payloadInventories[kind] = inventory(payload)
    }
    const left = new Map(payloadInventories.installer.map(file => [file.path, file]))
    for (const file of payloadInventories.zip) {
        assert.equal(file.sha256, left.get(file.path)?.sha256, `Installer/ZIP differ: ${file.path}`)
        left.delete(file.path)
    }
    const installerOnly = [...left.keys()].sort()
    // app-update.yml is emitted only when a publish provider is configured.
    assert.deepEqual(installerOnly.filter(file => file !== 'resources/app-update.yml'), ['resources/elevate.exe'])
    report.installerOnly = installerOnly
    report.payloadInventories = payloadInventories
    report.passed = true
    fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2))
    if (!released) fs.writeFileSync(path.join(artifactsRoot, `SHA256SUMS-${version}.txt`), Object.values(report.artifacts).map(file => `${file.sha256}  ${path.basename(file.file)}`).join('\n') + '\n')
    console.log(JSON.stringify({ passed: true, artifacts: report.artifacts, payloads: report.payloads, checked: report.checked }, null, 2))
    return report
}
module.exports = { verify: main, inventory }
if (require.main === module) try {
    if (fs.existsSync(path.join(defaultArtifacts, 'manifest.json'))) require('./utility/release-test.cjs').verifyRelease(defaultArtifacts, defaultEvidence)
    else main()
} catch (error) { fs.mkdirSync(defaultEvidence, { recursive: true }); fs.writeFileSync(path.join(defaultEvidence, 'failure.txt'), String(error.stack || error)); console.error(error); process.exitCode = 1 }
