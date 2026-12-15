const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { temporaryDirectory } = require('../test-support/test-runtime.cjs')
const { web, hash } = require('./native.cjs')

const version = require('../../package.json').version.replace(/^v/, '')
const release = path.join(web, 'release', `utility45-${version}`)
const evidence = path.join(web, '.cache/utility-validation-45')
const executableName = 'Constella Utility 45.exe'

function save(name, value) {
    fs.mkdirSync(evidence, { recursive: true })
    fs.writeFileSync(path.join(evidence, `${name}.json`), JSON.stringify(value, null, 2))
}

function powershell(command, values) {
    const modules = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/Modules')
    const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new(); ${command} | ConvertTo-Json -Compress`],
    { windowsHide: true, timeout: 90000, encoding: 'utf8', env: { ...process.env, PSModulePath: modules, ...values } })
    return JSON.parse(output)
}

function signature(file) {
    const result = powershell(`$signature = Get-AuthenticodeSignature -LiteralPath $env:CHECK_FILE
        $expected = $env:CONSTELLA_SIGNER_SUBJECT
        [pscustomobject]@{
            status = $signature.Status.ToString()
            embedded = $signature.SignatureType.ToString() -eq 'Authenticode'
            timestamp = $null -ne $signature.TimeStamperCertificate
            publisherMatched = [bool]$expected -and ($expected -ceq $signature.SignerCertificate.Subject)
        }`, { CHECK_FILE: file })
    return { sha256: hash(file), ...result, passed: result.status === 'Valid' && result.embedded && result.timestamp && result.publisherMatched }
}

function unpack(file, directory, ...entries) {
    execFileSync(require('7zip-bin').path7za, ['x', '-y', `-o${directory}`, file, ...entries], { windowsHide: true, timeout: 120000 })
}

function archives() {
    const { candidate } = JSON.parse(fs.readFileSync(path.join(release, 'manifest.json')))
    const files = {}
    for (const kind of ['installer', 'zip']) {
        const { file, sha256 } = candidate[kind]
        assert.equal(path.basename(file), file)
        files[kind] = path.join(release, file)
        assert.equal(hash(files[kind]), sha256, `Unexpected ${kind} archive`)
    }
    return files
}

function verify() {
    const work = temporaryDirectory('signatures')
    const report = { passed: false, publisherConfigured: !!process.env.CONSTELLA_SIGNER_SUBJECT }
    save('signatures', report)
    const { installer, zip } = archives()
    const setup = process.argv[2] ? path.resolve(process.argv[2]) : installer
    report.setup = signature(setup)
    report.zipSha256 = hash(zip)
    for (const [kind, file] of Object.entries({ installedApp: setup, zippedApp: zip })) {
        const directory = path.join(work, kind)
        unpack(file, directory, executableName)
        report[kind] = signature(path.join(directory, executableName))
    }
    report.passed = report.setup.passed && report.installedApp.passed && report.zippedApp.passed &&
        report.installedApp.sha256 === report.zippedApp.sha256
    save('signatures', report)
    console.log(report)
    assert.ok(report.passed, 'Requires valid timestamped Authenticode signatures from CONSTELLA_SIGNER_SUBJECT and identical app executables')
}

if (require.main === module) verify()
module.exports = { version, release, executableName, archives, save, unpack, powershell, signature }
