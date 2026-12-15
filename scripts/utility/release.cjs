const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { web, npm, hash, tools, prepare } = require('./native.cjs')
const { inputs, pack } = require('./packages.cjs')
const pkg = require('../../package.json')
const version = pkg.version.replace(/^v/, '')
const output = mode => path.join(web, 'release', `${mode}-${version}`)

function identity() {
    assert.equal(pkg.name, 'web')
    assert.equal(pkg.build.appId, 'com.constella.app')
    assert.equal(pkg.build.productName, 'Constella')
    assert.equal(pkg.build.nsis.guid, '5b2a1965-ffd5-52c1-bb4d-3372ecc751c4')
    assert.equal(pkg.build.extraMetadata.constellaRuntime, 'utility')
    const electron = require('electron/package.json').version
    assert.equal(electron, pkg.devDependencies.electron)
    assert.equal(electron, require('./upgrade/package.json').dependencies.electron)
    return { version: electron, exe: require('electron') }
}

async function release({ work, action, sources }) {
    const target = identity()
    const fallback = action === 'node'
    let utility
    if (fallback) {
        npm(web, 'run', 'prepare:node-runtime')
        npm(web, 'run', 'prepare:server-runtime')
    } else utility = await prepare(work, await tools(work))
    npm(web, 'run', 'build')
    const partial = ['portable', 'dir'].includes(action)
    const result = await pack(work, action, utility, partial && action, target, true)
    assert.deepEqual(inputs(), sources, 'Build inputs changed during packaging')
    const directory = output(action)
    if (action === 'dir') {
        const destination = path.join(directory, 'win-unpacked')
        assert.ok(!fs.existsSync(destination), `Move previous unpacked build before rebuilding: ${destination}`)
        fs.cpSync(path.dirname(result), destination, { recursive: true, errorOnExist: true, force: false })
        return
    }
    fs.mkdirSync(directory, { recursive: true })
    const artifacts = partial ? [{ file: path.basename(result), sha256: hash(result) }] : [result.summary.installer, result.summary.zip]
    for (const artifact of artifacts) {
        const destination = path.join(directory, artifact.file)
        fs.copyFileSync(partial ? result : path.join(result.output, artifact.file), destination)
        assert.equal(hash(destination), artifact.sha256)
    }
    const manifest = { version, runtime: fallback ? 'node' : 'utility', sources, native: utility?.manifest, summary: result.summary, artifacts }
    fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2))
    fs.writeFileSync(path.join(directory, 'SHA256SUMS'), artifacts.map(item => `${item.sha256}  ${item.file}\n`).join(''))
    console.log('[release]', directory, manifest.runtime, result.summary?.bytes)
}

module.exports = Object.assign(release, { identity, output, version })
