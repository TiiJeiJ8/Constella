// Extract real archives, inventory their contents and enforce the 1.4.2 size budget.
// No runtime dependencies are added; all helpers are existing build dependencies.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const { spawnSync } = require('node:child_process'), assert = require('node:assert/strict')
const asar = require('@electron/asar'), sevenZip = require('7zip-bin').path7za
const web = path.resolve(__dirname, '..'), reportRoot = path.join(web, '.cache', 'release-1.4.2')
const extractRoot = require('./test-support/test-runtime.cjs').temporaryDirectory('archives')
const files = {
    baselineInstaller: path.join(web, 'release', 'Constella_1.4.1_x64-setup.exe'),
    baselineZip: path.join(web, 'release', 'Constella_1.4.1_x64.zip'),
    candidateInstaller: path.join(web, 'release', 'v1.4.2', 'Constella_1.4.2_x64-setup.exe'),
    candidateZip: path.join(web, 'release', 'v1.4.2', 'Constella_1.4.2_x64.zip'),
}
const slash = text => text.replace(/\\/g, '/')
async function sha256(file) {
    const hash = crypto.createHash('sha256')
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
    return hash.digest('hex')
}
function extract(file, directory) {
    fs.mkdirSync(directory, { recursive: true })
    const result = spawnSync(sevenZip, ['x', '-y', `-o${directory}`, file], { encoding: 'utf8', windowsHide: true })
    if (result.status !== 0) throw new Error(`Cannot extract ${path.basename(file)}: ${result.stderr}`)
}
function findFile(root, name) {
    const direct = path.join(root, name)
    if (fs.existsSync(direct)) return direct
    for (const item of fs.readdirSync(root, { withFileTypes: true })) {
        if (!item.isDirectory()) continue
        const found = findFile(path.join(root, item.name), name)
        if (found) return found
    }
    return null
}
async function inventory(root) {
    const entries = []
    async function walk(directory) {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const full = path.join(directory, entry.name)
            if (entry.isSymbolicLink()) throw new Error(`Unexpected link: ${full}`)
            if (entry.isDirectory()) await walk(full)
            else entries.push({ path: slash(path.relative(root, full)), bytes: fs.statSync(full).size, sha256: await sha256(full) })
        }
    }
    await walk(root)
    return entries.sort((a, b) => a.path.localeCompare(b.path))
}
function compare(left, right) {
    const old = new Map(left.map(file => [file.path, file])), next = new Map(right.map(file => [file.path, file]))
    return { added: right.filter(file => !old.has(file.path)), removed: left.filter(file => !next.has(file.path)),
        changed: right.filter(file => old.has(file.path) && file.sha256 !== old.get(file.path).sha256)
            .map(file => ({ path: file.path, beforeBytes: old.get(file.path).bytes, afterBytes: file.bytes, deltaBytes: file.bytes - old.get(file.path).bytes })) }
}
function asarFiles(file) {
    return asar.listPackage(file).map(name => name.replace(/^[\\/]/, '')).filter(name => {
        const entry = asar.statFile(file, name)
        return !entry.files && !entry.link
    }).map(name => {
        const bytes = asar.extractFile(file, name)
        return { path: slash(name).replace(/^\//, ''), bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }
    })
}
async function main() {
    fs.mkdirSync(reportRoot, { recursive: true })
    const artifacts = {}, payloads = {}, inventories = {}
    for (const [label, file] of Object.entries(files)) {
        artifacts[label] = { file, bytes: fs.statSync(file).size, sha256: await sha256(file) }
        const unpacked = path.join(extractRoot, label)
        extract(file, unpacked)
        let payload = unpacked
        if (label.endsWith('Installer') && !fs.existsSync(path.join(unpacked, 'Constella.exe'))) {
            const archive = findFile(unpacked, 'app-64.7z')
            assert.ok(archive, `Missing NSIS app payload: ${label}`)
            payload = path.join(extractRoot, `${label}-app`)
            extract(archive, payload)
        }
        const executable = findFile(payload, 'Constella.exe')
        assert.ok(executable, `Missing executable: ${label}`)
        payloads[label] = path.dirname(executable)
        inventories[label] = await inventory(payloads[label])
    }
    const appArchive = path.join(payloads.candidateZip, 'resources', 'app.asar')
    const version = JSON.parse(asar.extractFile(appArchive, 'package.json')).version.replace(/^v/, '')
    assert.equal(version, '1.4.2')
    const baselineAsar = asarFiles(path.join(payloads.baselineZip, 'resources', 'app.asar'))
    const candidateAsar = asarFiles(appArchive)
    const applicationDiff = compare(baselineAsar, candidateAsar)
    // npm's hidden lockfile contains the backend root version, not a runtime library.
    const hiddenLock = 'resources/server/node_modules/.package-lock.json'
    const previousLock = JSON.parse(fs.readFileSync(path.join(payloads.baselineZip, hiddenLock)))
    const currentLock = JSON.parse(fs.readFileSync(path.join(payloads.candidateZip, hiddenLock)))
    const lockVersions = { before: previousLock.version, after: currentLock.version }
    previousLock.version = currentLock.version
    assert.deepEqual(previousLock, currentLock, 'Runtime lockfile changed beyond the root version')
    const dependencyFiles = entries => entries.filter(file => file.path.startsWith('resources/server/node_modules/') && file.path !== hiddenLock)
    const dependenciesDiff = compare(dependencyFiles(inventories.baselineZip), dependencyFiles(inventories.candidateZip))
    const comparisons = ['Installer', 'Zip'].map(kind => {
        const before = artifacts[`baseline${kind}`].bytes, after = artifacts[`candidate${kind}`].bytes
        return { kind, beforeBytes: before, afterBytes: after, deltaBytes: after - before, changePercent: (after - before) / before * 100, withinBudget: after <= before * 1.005 }
    })
    const contents = {
        installerVersusZip: compare(inventories.candidateInstaller, inventories.candidateZip),
        baselineVersusCandidate: compare(inventories.baselineZip, inventories.candidateZip),
        applicationDiff, dependenciesDiff,
    }
    const installerOnlyFiles = ['resources/app-update.yml', 'resources/elevate.exe']
    const report = { measuredAt: new Date().toISOString(), version, artifacts, payloads, comparisons, contents,
        lockVersions, installerOnlyFiles,
        extracted: Object.fromEntries(Object.entries(inventories).map(([key, entries]) => [key, { files: entries.length, bytes: entries.reduce((sum, file) => sum + file.bytes, 0) }])),
        baselineChecksumFileMatches: Object.entries(artifacts).filter(([label]) => label.startsWith('baseline')).every(([, artifact]) =>
            fs.readFileSync(path.join(web, 'release', 'SHA256SUMS-1.4.1.txt'), 'utf8').includes(artifact.sha256)),
    }
    fs.writeFileSync(path.join(reportRoot, 'package-comparison.json'), JSON.stringify(report, null, 2) + '\n')
    fs.writeFileSync(path.join(reportRoot, 'file-inventories.json'), JSON.stringify({ ...inventories, baselineAsar, candidateAsar }, null, 2) + '\n')
    fs.writeFileSync(path.join(web, 'release', 'v1.4.2', 'SHA256SUMS-1.4.2.txt'), [artifacts.candidateInstaller, artifacts.candidateZip].map(file => `${file.sha256}  ${path.basename(file.file)}`).join('\n') + '\n')
    assert.ok(comparisons.every(item => item.withinBudget), 'Package exceeds 0.5% growth budget')
    assert.equal(dependenciesDiff.added.length, 0, 'New runtime dependency files')
    assert.equal(dependenciesDiff.removed.length, 0, 'Runtime dependency files removed unexpectedly')
    assert.equal(dependenciesDiff.changed.length, 0, 'Runtime dependency contents changed')
    assert.equal(contents.installerVersusZip.added.length, 0)
    // NSIS includes updater/elevation support; portable ZIP intentionally omits these.
    assert.deepEqual(contents.installerVersusZip.removed.map(file => file.path).sort(), installerOnlyFiles)
    for (const name of installerOnlyFiles) {
        assert.equal(inventories.candidateInstaller.find(file => file.path === name)?.sha256,
            inventories.baselineInstaller.find(file => file.path === name)?.sha256, `Installer support changed: ${name}`)
    }
    assert.equal(contents.installerVersusZip.changed.length, 0, 'Installer and ZIP payloads differ')
    console.log(JSON.stringify({ comparisons, extracted: report.extracted, payloads, runtimeDependencyChanges: 0, baselineChecksumFileMatches: report.baselineChecksumFileMatches }, null, 2))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
