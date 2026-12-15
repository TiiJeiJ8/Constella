const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { temporaryDirectory } = require('../test-support/test-runtime.cjs')
const { verify, inventory } = require('../validate-product-packages.cjs')
const { inputs } = require('./packages.cjs')
const { web, hash } = require('./native.cjs')
const { identity, output, version } = require('./release.cjs')
const { unpack, powershell } = require('./signatures.cjs')
const acceptance = require('./acceptance.cjs')
const { session, listen } = require('./desktop.cjs')
const { guid } = require('../../package.json').build.nsis
const executableName = 'Constella.exe'
const historical = {
    '1.4.3': 'bbc94c83a5f46eb2501c79daca184c0cfedfa8ecc987187a05b40833888bfdbd',
    '1.4.4': '5f70c942de5b8de42b5cec3ad566bd96f0a2db6ce74c7b7b4aae785891ea4790'
}

function verifyRelease(directory, evidence, runtime = 'utility') {
    const target = identity()
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json')))
    assert.equal(manifest.version, version)
    assert.equal(manifest.runtime, runtime)
    assert.equal(manifest.summary.electron, target.version)
    assert.deepEqual(manifest.sources, inputs(), 'Sources changed since packaging')
    const expected = ['-setup.exe', '.zip'].map(extension => {
        const file = `Constella_${version}_x64${extension}`
        return { file, sha256: hash(path.join(directory, file)) }
    })
    assert.deepEqual(manifest.artifacts, expected)
    assert.equal(fs.readFileSync(path.join(directory, 'SHA256SUMS'), 'utf8'), expected.map(item => `${item.sha256}  ${item.file}\n`).join(''))
    if (manifest.native) target.abi = manifest.native.after.abi
    const utility = runtime === 'utility' ? { target } : null
    const report = verify({ artifactsRoot: directory, evidence, utility, released: true })
    const bytes = manifest.summary.bytes
    for (const kind of ['installer', 'zip']) {
        assert.equal(bytes[kind], report.artifacts[kind].bytes)
        assert.equal(manifest.summary[kind].sha256, report.artifacts[kind].sha256)
    }
    assert.equal(bytes.payload, report.payloadInventories.zip.reduce((sum, item) => sum + item.bytes, 0))
    return { target, guid, runtime, executableName, bytes, setup: report.artifacts.installer.file,
        exe: path.join(report.payloads.zip, executableName), installerFiles: report.payloadInventories.installer }
}

async function withInstallerCache(known, test) {
    const directory = path.join(process.env.LOCALAPPDATA, 'web-updater')
    const file = path.join(directory, 'installer.exe')
    const existed = fs.existsSync(directory)
    if (existed) assert.equal(fs.realpathSync.native(directory), directory)
    if (fs.existsSync(file)) assert.equal(fs.realpathSync.native(file), file)
    const original = fs.existsSync(file) ? fs.readFileSync(file) : null
    try { return await test() } finally {
        if (fs.existsSync(file)) {
            assert.equal(fs.realpathSync.native(file), file)
            if (!original?.equals(fs.readFileSync(file))) {
                assert.ok(known.includes(hash(file)), 'Unexpected installer cache change')
                if (original) fs.writeFileSync(file, original)
                else fs.unlinkSync(file)
            }
        } else if (original) fs.writeFileSync(file, original, { flag: 'wx' })
        if (!existed && fs.existsSync(directory) && !fs.readdirSync(directory).length) fs.rmdirSync(directory)
    }
}

function registration(exe, expected) {
    const info = powershell(`$install = Get-ItemProperty -LiteralPath 'HKCU:/Software/${guid}'
        $entry = Get-ItemProperty -LiteralPath 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/${guid}'
        [pscustomobject]@{ directory = $install.InstallLocation; version = $entry.DisplayVersion; uninstall = $entry.UninstallString }`)
    assert.equal(info.directory, path.dirname(exe))
    assert.equal(info.version.replace(/^v/, ''), expected)
    assert.equal(info.uninstall, `"${path.join(info.directory, 'Uninstall Constella.exe')}" /currentuser`)
    assert.deepEqual(acceptance.shortcuts('Constella'), [exe, exe])
}

async function history(work, current, oldVersion, source) {
    assert.ok(Object.hasOwn(historical, oldVersion))
    const setup = path.join(work, `${oldVersion}.exe`)
    const url = `https://github.com/TiiJeiJ8/Constella/releases/download/v${oldVersion}/Constella_${oldVersion}_x64-setup.exe`
    if (source) fs.copyFileSync(source, setup)
    else execFileSync('curl.exe', ['-fsSL', '--max-time', '900', '-o', setup, url], { windowsHide: true })
    assert.equal(hash(setup), historical[oldVersion])
    const payload = path.join(work, `old-${oldVersion}`)
    unpack(setup, payload, executableName)
    const profile = path.join(work, `profile-${oldVersion}`)
    const data = require('./dataset.cjs')()
    const prior = { guid, setup, runtime: 'node', executableName, exe: path.join(payload, executableName) }
    await acceptance.installed(work, prior, async exe => {
        registration(exe, oldVersion)
        const server = await listen()
        const port = server.address().port
        await new Promise(resolve => server.close(resolve))
        const initial = await session(exe, profile, context => data(context, 'original'), { port, historical: true, memory: true })
        assert.equal(initial.backendExe.toLowerCase(), 'node.exe')
        registration(exe, oldVersion)
        execFileSync(current.setup, ['/S', '/currentuser', '--updated'], { windowsHide: true, timeout: 180000 })
        registration(exe, version)
        const installed = inventory(path.dirname(exe)).filter(item => item.path !== 'Uninstall Constella.exe')
        assert.deepEqual(installed, current.installerFiles, 'Unexpected installed files after upgrade')
        const upgraded = await session(exe, profile, context => data(context, 'upgraded'), { memory: true })
        assert.equal(upgraded.backendExe, executableName)
        await session(exe, profile, context => data(context))
    }, 'both')
    return { passed: true, url, sha256: hash(setup), setup: hash(current.setup), version, files: current.installerFiles.length }
}

async function run() {
    const work = temporaryDirectory('release-test')
    const directory = path.join(web, '.cache', `release-validation-${version}`)
    fs.mkdirSync(directory, { recursive: true })
    const save = (name, value) => fs.writeFileSync(path.join(directory, `${name}.json`), JSON.stringify(value, null, 2))
    const historicalTest = process.argv[2] === 'history'
    const oldVersion = process.argv[3] || '1.4.3'
    assert.ok(Object.hasOwn(historical, oldVersion))
    const name = historicalTest ? `history-${oldVersion}` : 'acceptance'
    save(name, { passed: false })
    const current = verifyRelease(output('release'), path.join(work, 'verified'))
    const known = [hash(current.setup), historical[oldVersion]]
    if (historicalTest) {
        const result = await withInstallerCache(known, () => history(work, current, oldVersion, process.argv[4]))
        save(name, result)
        return console.log(result)
    }
    const baseline = verifyRelease(output('node'), path.join(work, 'fallback'), 'node')
    for (const kind of ['payload', 'installer', 'zip']) assert.ok(current.bytes[kind] < baseline.bytes[kind])
    save('sizes', { node: baseline.bytes, utility: current.bytes })
    const results = await withInstallerCache(known, () => acceptance({ current, baseline, work, save, target: current.target }))
    save(name, { ...results, setup: hash(current.setup), passed: true })
}

module.exports = { verifyRelease }
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1 })
