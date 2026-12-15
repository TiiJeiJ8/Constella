const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { build, Platform, Arch } = require('electron-builder')
const { verify, inventory } = require('../validate-product-packages.cjs')
const { web, server, hash, npm } = require('./native.cjs')
const { WindowsPackager } = require('./windows.cjs')
const pkg = require('../../package.json')
const version = pkg.version.replace(/^v/, '')
const supported = require('./upgrade/package.json').dependencies.electron

function candidateInstaller(upgraded) {
    return {
        ...pkg.build.nsis,
        guid: upgraded ? 'ac4865cc-84b4-48a4-9f08-25fa615cb94e' : '0d021f5d-f83d-4a29-b920-8a0bf5eb36da'
    }
}

function resources(runtime) {
    const files = pkg.build.extraResources.map(item => ({ ...item,
        from: path.join(runtime || path.join(web, '.electron-server-runtime'), path.basename(item.to)) }))
    if (!runtime) files.push({ from: '.electron-node-runtime/win-x64', to: 'node-runtime/win-x64', filter: ['**/*'] })
    return files
}

function inputs() {
    const files = {}
    for (const [base, names] of [[web, ['src', 'vendor/muya/src', 'public', 'electron', 'scripts', 'index.html', 'vite.config.ts']], [server, ['src', 'config']]]) {
        for (const name of [...names, 'package.json', 'package-lock.json']) {
            const source = path.join(base, name)
            const prefix = `${path.basename(base)}/${name}`
            if (fs.statSync(source).isDirectory()) {
                for (const item of inventory(source)) files[`${prefix}/${item.path}`] = item.sha256
            } else files[prefix] = hash(source)
        }
    }
    return files
}
async function pack(work, group, utility, unpack = false, target = utility?.target, formal = false) {
    const output = path.join(work, group)
    const upgraded = target?.version === supported
    const isolated = utility && !formal
    const installer = isolated ? candidateInstaller(upgraded) : pkg.build.nsis
    const productName = isolated ? upgraded ? 'Constella Utility 45' : 'Constella Utility Candidate' : pkg.build.productName
    const suffix = isolated ? upgraded ? '-utility45' : '-utility' : ''
    const executableName = `${productName}.exe`
    const name = `Constella_${version}_x64${suffix}`
    const config = { ...pkg.build, directories: { output }, artifactName: `${name}.zip`, nsis: { ...pkg.build.nsis, artifactName: `${name}-setup.exe` } }
    config.extraResources = resources(utility?.runtime)
    if (!utility) config.extraMetadata = { constellaRuntime: 'node' }
    if (isolated) {
        Object.assign(config, {
            appId: upgraded ? 'com.constella.utility.e45' : 'com.constella.utility.candidate', productName,
            extraMetadata: { constellaRuntime: 'utility', productName, name: upgraded ? 'constella-utility-45' : 'constella-utility-candidate' },
            electronVersion: utility.target.version
        })
        Object.assign(config.nsis, installer)
    }
    if (target) {
        config.electronVersion = target.version
        config.electronDist = path.join(work, `electron-dist-${target.version}`)
        config.npmRebuild = false
        if (!fs.existsSync(config.electronDist)) fs.cpSync(path.dirname(target.exe), config.electronDist, {
            recursive: true, filter: source => !['default_app.asar', 'version'].includes(path.basename(source))
        })
    }
    if (unpack === 'portable') config.artifactName = `${name}-portable.exe`
    const configFile = path.join(work, `${group}.json`)
    fs.writeFileSync(configFile, JSON.stringify(config))
    let packager
    const platformPackagerFactory = upgraded ? info => (packager = new WindowsPackager(info)) : undefined
    await build({ targets: Platform.WINDOWS.createTarget(unpack === 'portable' ? ['portable'] : unpack ? ['dir'] : ['nsis', 'zip'], Arch.x64), config: configFile, platformPackagerFactory, publish: 'never' })
    if (upgraded) assert.ok(packager?.verified, 'Windows resource verification did not run')
    if (unpack === 'portable') return path.join(output, config.artifactName)
    if (unpack) return path.join(output, 'win-unpacked', executableName)
    const report = verify({ artifactsRoot: output, evidence: path.join(output, 'verification'), executableName, suffix, utility })
    const bytes = prefix => report.payloadInventories.zip.filter(item => item.path.startsWith(prefix)).reduce((sum, item) => sum + item.bytes, 0)
    const summary = { bytes: { payload: bytes(''), node: bytes('resources/node-runtime/'), server: bytes('resources/server/') }, checked: report.checked }
    summary.electron = config.electronVersion || require('electron/package.json').version
    if (upgraded) {
        summary.windows = packager.verified
        assert.ok(!fs.existsSync(path.join(report.payloads.zip, 'resources/default_app.asar')))
        assert.equal(hash(path.join(report.payloads.zip, executableName)), hash(path.join(output, 'win-unpacked', executableName)))
    }
    for (const [kind, artifact] of Object.entries(report.artifacts)) {
        summary.bytes[kind] = artifact.bytes
        summary[kind] = { sha256: artifact.sha256, file: path.basename(artifact.file) }
    }
    return { summary, exe: path.join(report.payloads.zip, executableName), setup: report.artifacts.installer.file,
        installerFiles: report.payloadInventories.installer, output, guid: installer.guid, executableName }
}
async function packages({ work, action, candidate, save, tool, sources }) {
    assert.deepEqual(inputs(), sources, 'Build inputs changed during preparation')
    if (action === 'upgrade') return require('./upgrade.cjs')({ work, candidate, save, tool, pack })
    save('inputs', sources)
    const current = await pack(work, 'B', candidate)
    assert.deepEqual(inputs(), sources, 'Build inputs changed during packaging')
    const upgraded = candidate.target.version === supported
    const release = path.join(web, 'release', `utility${upgraded ? '45' : ''}-${version}`)
    fs.mkdirSync(release, { recursive: true })
    for (const file of [current.summary.zip.file, current.summary.installer.file, `SHA256SUMS-${version}.txt`]) {
        fs.copyFileSync(path.join(current.output, file), path.join(release, file))
    }
    save('candidate', current.summary)
    fs.writeFileSync(path.join(release, 'manifest.json'), JSON.stringify({ sources, native: candidate.manifest, candidate: current.summary }, null, 2))
    if (action.startsWith('candidate')) return
    npm(web, 'run', 'prepare:node-runtime')
    npm(web, 'run', 'prepare:server-runtime')
    const baseline = await pack(work, 'A', null, false, candidate.target)
    assert.deepEqual(inputs(), sources, 'Build inputs changed during comparison')
    save('baseline', baseline.summary)
    for (const kind of ['zip', 'installer']) assert.ok(current.summary.bytes[kind] < baseline.summary.bytes[kind])
    const results = await require('./acceptance.cjs')({ work, baseline, current, save, target: candidate.target })
    assert.deepEqual(inputs(), sources, 'Build inputs changed during acceptance')
    save('acceptance', { ...results, passed: true })
}
module.exports = Object.assign(packages, { inputs, candidateInstaller, pack, resources })
