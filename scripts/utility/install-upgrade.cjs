const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { build, Platform, Arch } = require('electron-builder')
const { temporaryDirectory } = require('../test-support/test-runtime.cjs')
const { inventory } = require('../validate-product-packages.cjs')
const { candidateInstaller, resources } = require('./packages.cjs')
const { WindowsPackager } = require('./windows.cjs')
const { web, hash } = require('./native.cjs')
const { installed, shortcuts } = require('./acceptance.cjs')
const { session } = require('./desktop.cjs')
const { archives, version, executableName, save, unpack, powershell, signature } = require('./signatures.cjs')
const pkg = require('../../package.json')
const productName = path.basename(executableName, '.exe')
const name = 'constella-utility-45'
const nsis = candidateInstaller(true)
const work = temporaryDirectory('install-upgrade')
const profile = path.join(work, 'profile')
const oldVersion = version.replace(/\d+$/, patch => String(Number(patch) - 1))
const report = { passed: false, signedChain: false, oldVersion, version, guid: nsis.guid }
const record = () => save('install-upgrade', report)

async function setup(label, prepackaged) {
    const output = path.join(work, label)
    const config = {
        ...pkg.build, appId: 'com.constella.utility.e45', productName, directories: { output },
        extraMetadata: { productName, name, constellaRuntime: prepackaged ? 'utility' : 'node', version: prepackaged ? version : oldVersion },
        nsis: { ...nsis, artifactName: `${label}.exe` }
    }
    if (prepackaged) config.electronVersion = require('./upgrade/package.json').dependencies.electron
    else config.extraResources = resources()
    const configFile = path.join(work, `${label}.json`)
    fs.writeFileSync(configFile, JSON.stringify(config))
    await build({ targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64), config: configFile, prepackaged, publish: 'never', platformPackagerFactory: info => new WindowsPackager(info) })
    return path.join(output, `${label}.exe`)
}

function registration(exe, expected) {
    const info = powershell(`$install = Get-ItemProperty -LiteralPath 'HKCU:/Software/${nsis.guid}'
        $entry = Get-ItemProperty -LiteralPath 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/${nsis.guid}'
        [pscustomobject]@{ directory = $install.InstallLocation; version = $entry.DisplayVersion; uninstall = $entry.UninstallString;
            desktop = [bool]$install.DesktopShortcut; menu = [bool]$install.MenuShortcut }`)
    assert.equal(info.directory, path.dirname(exe))
    assert.equal(info.version.replace(/^v/, ''), expected)
    assert.equal(info.uninstall, `"${path.join(info.directory, `Uninstall ${executableName}`)}" /currentuser`)
    assert.deepEqual(shortcuts(productName), [exe, exe])
    assert.ok(info.desktop && info.menu, 'Lost ownership of retained shortcuts')
}

async function exercise(exe, next, payload) {
    const destination = path.dirname(exe)
    const data = require('./dataset.cjs')()
    registration(exe, oldVersion)
    const before = await session(exe, profile, context => data(context, 'initial'), { memory: true })
    assert.equal(before.backendExe.toLowerCase(), 'node.exe')
    report.initial = before.backendExe
    record()
    for (const [mode, flags] of [['update', ['--updated']], ['manual', ['--desktop-shortcut', '--start-menu-shortcut']]]) {
        console.log('[install-upgrade]', mode)
        registration(exe, mode === 'update' ? oldVersion : version)
        assert.equal(fs.realpathSync.native(destination), destination)
        execFileSync(next, ['/S', '/currentuser', ...flags], { windowsHide: true, timeout: 180000, stdio: 'inherit' })
        registration(exe, version)
        assert.ok(!fs.existsSync(path.join(destination, 'resources/node-runtime')))
        const files = inventory(destination).filter(item => item.path !== `Uninstall ${executableName}`)
        assert.deepEqual(files, payload, 'Installed files differ from the candidate')
        const after = await session(exe, profile, context => data(context, mode), { memory: true })
        assert.equal(after.backendExe, executableName)
        report[mode] = { files: files.length, backend: after.backendExe, retainedDirectory: true, shortcuts: true, data: true }
        record()
    }
    await session(exe, profile, context => data(context))
    report.restart = true
    report.uninstaller = signature(path.join(destination, `Uninstall ${executableName}`))
    report.app = signature(exe)
}

async function run() {
    record()
    assert.equal(process.platform, 'win32')
    assert.ok(/^\d+\.\d+\.\d+$/.test(oldVersion), 'Supply a previous patch version for this exercise')
    const { installer, zip } = archives()
    const payload = path.join(work, 'payload')
    unpack(zip, payload)
    const original = inventory(payload)
    report.zip = hash(zip)
    report.sourceInstaller = hash(installer)
    report.script = hash(path.join(__dirname, 'installer.nsh'))
    const next = await setup('updated', payload)
    const verified = path.join(work, 'verified')
    unpack(next, verified)
    const files = inventory(verified).filter(item => !item.path.startsWith('$'))
    assert.deepEqual(files.filter(item => item.path !== 'resources/elevate.exe'), original, 'Repack changed application files')
    report.setup = signature(next)
    const previous = await setup('previous')
    report.previous = hash(previous)
    record()
    const cache = path.join(process.env.LOCALAPPDATA, `${name}-updater`)
    const cached = path.join(cache, 'installer.exe')
    const existed = fs.existsSync(cache)
    if (existed) assert.equal(fs.realpathSync.native(cache), cache)
    const restore = fs.existsSync(cached)
    if (restore) {
        assert.equal(fs.realpathSync.native(cached), cached)
        assert.equal(hash(cached), report.sourceInstaller, 'Refusing to overwrite an unrelated cached installer')
    }
    try {
        await installed(work, { guid: nsis.guid, setup: previous, executableName, runtime: 'node',
            exe: path.join(work, 'previous/win-unpacked', executableName) }, exe => exercise(exe, next, files), 'both')
        report.uninstalled = true
    } finally {
        if (fs.existsSync(cached) && fs.realpathSync.native(cached) === cached && [report.previous, report.setup.sha256].includes(hash(cached))) {
            if (restore) fs.copyFileSync(installer, cached)
            else fs.unlinkSync(cached)
        }
        if (!existed && fs.existsSync(cache) && fs.realpathSync.native(cache) === cache) fs.rmdirSync(cache)
        record()
    }
    assert.ok(fs.existsSync(path.join(profile, 'backend')))
    const directory = path.join(web, 'release', `utility45-${version}-upgrade`)
    const file = `Constella_${version}_x64-utility45-upgrade-setup.exe`
    fs.mkdirSync(directory, { recursive: true })
    fs.copyFileSync(next, path.join(directory, file))
    assert.equal(hash(path.join(directory, file)), report.setup.sha256)
    fs.writeFileSync(path.join(directory, 'SHA256SUMS.txt'), `${report.setup.sha256}  ${file}\n`)
    report.passed = true
    record()
    fs.writeFileSync(path.join(directory, 'rehearsal.json'), JSON.stringify(report, null, 2))
    console.log('[install-upgrade] isolated rehearsal passed; NOT a signed release test')
}

run().catch(error => {
    console.error(error)
    process.exitCode = 1
    process.once('exit', () => { process.exitCode = 1 })
})
