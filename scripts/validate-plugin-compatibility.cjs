const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

const electronMainPath = path.join(__dirname, '..', 'electron', 'main.ts')
const electronMain = fs.readFileSync(electronMainPath, 'utf8')
const sourcePath = path.join(__dirname, '..', 'src', 'plugins', 'package.ts')
const source = fs.readFileSync(sourcePath, 'utf8')
const compiled = ts.transpileModule(source, {
    compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true
    }
}).outputText
const testModule = new Module(sourcePath, module)
testModule.filename = sourcePath
testModule.paths = Module._nodeModulePaths(path.dirname(sourcePath))
testModule._compile(compiled, sourcePath)
const {
    isConstellaVersionCompatible,
    isPluginApiCompatible,
    isPluginCompatibleWithHost,
    assessPluginCompatibility,
    isKnownPluginPermission
} = testModule.exports

assert.equal(isConstellaVersionCompatible(undefined, 'v1.4.2'), true)
assert.equal(isConstellaVersionCompatible('^1.4.2', 'v1.9.0'), true)
assert.equal(isConstellaVersionCompatible('^1.4.2', '2.0.0'), false)
assert.equal(isConstellaVersionCompatible('~1.4.2', '1.4.99'), true)
assert.equal(isConstellaVersionCompatible('~1.4.2', '1.5.0'), false)
assert.equal(isConstellaVersionCompatible('>=1.4.0 <2.0.0', '1.4.2'), true)
assert.equal(isConstellaVersionCompatible('>=1.5.0 || ^1.2.0', '1.4.2'), true)
assert.equal(isConstellaVersionCompatible('not-a-range', '1.4.2'), false)
assert.equal(isPluginApiCompatible(undefined), true)
assert.equal(isPluginApiCompatible(1), true)
assert.equal(isPluginApiCompatible(2), false)
assert.equal(isPluginApiCompatible(0), false)
assert.equal(isPluginApiCompatible(Number.NaN), false)
assert.equal(isPluginCompatibleWithHost({ id: 'x', name: 'x', version: '1.0.0', engine: { constella: '^1.4.2', pluginApi: 1 }, nodes: [] }, 'v1.4.2'), true)
assert.equal(isPluginCompatibleWithHost({ id: 'x', name: 'x', version: '1.0.0', engine: { pluginApi: 2 }, nodes: [] }, 'v1.4.2'), false)
assert.deepEqual(assessPluginCompatibility({ id: 'legacy', name: 'Legacy', version: '1.0.0', nodes: [] }, 'v1.4.2'), {
    compatible: true,
    missingPluginApiDeclaration: true
})
assert.deepEqual(assessPluginCompatibility({ id: 'modern', name: 'Modern', version: '1.0.0', engine: { pluginApi: 1 }, nodes: [] }, 'v1.4.2'), {
    compatible: true,
    missingPluginApiDeclaration: false
})
assert.deepEqual(assessPluginCompatibility({ id: 'future', name: 'Future', version: '1.0.0', engine: { pluginApi: 2 }, nodes: [] }, 'v1.4.2'), {
    compatible: false,
    missingPluginApiDeclaration: false
})
assert.equal(isKnownPluginPermission('clipboard.write'), true)
assert.equal(isKnownPluginPermission('unknown.capability'), false)

function sourceBetween(startMarker, endMarker) {
    const start = electronMain.indexOf(startMarker)
    assert.notEqual(start, -1, `Missing Electron entry point: ${startMarker}`)
    const end = electronMain.indexOf(endMarker, start)
    assert.notEqual(end, -1, `Missing Electron entry point: ${endMarker}`)
    return electronMain.slice(start, end)
}

const trustDialog = sourceBetween('async function confirmPluginTrust', 'async function readInstalledPluginRecord')
assert.match(trustDialog, /dialog\.showMessageBox/)
assert.match(trustDialog, /Plugin views run in a sandbox and can read the current node content/)
assert.match(trustDialog, /Declared permissions are informational and do not grant access/)
assert.match(trustDialog, /return result\.response === 1/)

const packageInstall = sourceBetween('async function installPluginPackageInternal', 'async function updateInstalledPluginEnabledState')
assert.ok(packageInstall.indexOf('assertPluginCompatibility(manifest)') < packageInstall.indexOf('confirmPluginTrust(ownerWindow, manifest)'))
assert.ok(packageInstall.indexOf('confirmPluginTrust(ownerWindow, manifest)') < packageInstall.indexOf('copyFile(sourcePath, archiveTargetPath)'))
assert.ok(packageInstall.indexOf('confirmPluginTrust(ownerWindow, manifest)') < packageInstall.indexOf('fs.promises.cp(pluginDir, installDir'))
assert.match(packageInstall, /if \(!installationCompleted && archiveTargetPath\)[\s\S]*?fs\.promises\.rm\(archiveTargetPath/)

const developmentInstall = sourceBetween('async function addDevelopmentPluginInternal', 'async function updateDevelopmentPluginEnabledState')
assert.ok(developmentInstall.indexOf('assertPluginCompatibility(manifest)') < developmentInstall.indexOf('confirmPluginTrust(ownerWindow, manifest)'))
assert.ok(developmentInstall.indexOf('confirmPluginTrust(ownerWindow, manifest)') < developmentInstall.indexOf('writeDevelopmentPluginState(filteredState)'))

assert.match(electronMain, /ipcMain\.handle\('install-plugin-package',[\s\S]*?installPluginPackageInternal\(ownerWindow, sourcePath\)/)
assert.match(electronMain, /ipcMain\.handle\('add-development-plugin',[\s\S]*?addDevelopmentPluginInternal\(ownerWindow, sourcePath\)/)

console.log('Plugin compatibility and trust checks passed.')
