const fs = require('node:fs')
const path = require('node:path')
const { buildSync } = require('esbuild')
const { temporaryDirectory, spawnTestProcess } = require('./test-support/test-runtime.cjs')

const root = path.resolve(__dirname, '..')
const work = temporaryDirectory('jwt-native')
const modulePath = path.join(work, 'jwtSecret.cjs')
const childPath = path.join(work, 'child.cjs')
const profile = path.join(work, 'profile')
const secret = 'native-jwt-key-validation-5ab7d3f9-20261223-1234567890'

buildSync({ entryPoints: [path.join(root, 'electron/jwtSecret.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: modulePath, external: ['electron'] })
const childSource = [
    "const fs = require('node:fs')",
    "const path = require('node:path')",
    "const { app, safeStorage } = require('electron')",
    "const { createJwtSecretManager } = require('__MODULE__')",
    "app.setPath('userData', '__PROFILE__')",
    "app.disableHardwareAcceleration()",
    "app.enableSandbox()",
    "app.whenReady().then(async () => {",
    "    const storagePath = path.join(app.getPath('userData'), 'jwt-key-v1.json')",
    "    const legacyConfigPath = path.join(app.getPath('userData'), 'config.local.yaml')",
    "    fs.mkdirSync(path.dirname(storagePath), { recursive: true })",
    "    if (process.env.JWT_NATIVE_PHASE === 'migrate') fs.writeFileSync(legacyConfigPath, 'jwt:\\n  secret: __SECRET__\\n')",
    "    const manager = createJwtSecretManager({ storagePath, legacyConfigPath, safeStorage })",
    "    const value = await manager.get()",
    "    if (value !== '__SECRET__') throw new Error('unexpected secret')",
    "    const disk = fs.readFileSync(storagePath, 'utf8')",
    "    if (disk.includes('__SECRET__')) throw new Error('plaintext secret on disk')",
    "    if (fs.existsSync(legacyConfigPath) && fs.readFileSync(legacyConfigPath, 'utf8').includes('__SECRET__')) throw new Error('legacy plaintext remains')",
    "    fs.writeFileSync(path.join(process.env.JWT_NATIVE_EVIDENCE, process.env.JWT_NATIVE_PHASE + '-result.json'), JSON.stringify({ encrypted: true, restored: process.env.JWT_NATIVE_PHASE === 'restore', backend: safeStorage.getSelectedStorageBackend?.() || 'windows' }))",
    "    app.quit()",
    "}).catch(error => { console.error(error.code || error.message, error.cause?.cause?.stack || error.cause?.stack || ''); app.exit(1) })"
].join(String.fromCharCode(10)).replaceAll('__MODULE__', modulePath.replaceAll('\\', '/')).replaceAll('__PROFILE__', profile.replaceAll('\\', '/')).replaceAll('__SECRET__', secret)
fs.writeFileSync(childPath, childSource)

async function run(phase) {
    const evidence = path.join(work, 'evidence')
    fs.mkdirSync(evidence, { recursive: true })
    const environment = { ...process.env, JWT_NATIVE_PHASE: phase, JWT_NATIVE_EVIDENCE: evidence }
    delete environment.ELECTRON_RUN_AS_NODE
    const child = spawnTestProcess(require('electron'), [childPath, '--no-first-run', '--disable-background-networking'], {
        cwd: root,
        env: environment,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
    })
    child.stdout?.on('data', value => process.stdout.write(value))
    child.stderr?.on('data', value => process.stderr.write(value))
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            child.kill()
            reject(new Error('native JWT validation timeout'))
        }, 30000)
        child.once('exit', code => {
            clearTimeout(timer)
            if (code === 0) resolve()
            else reject(new Error('native JWT validation exited with ' + code))
        })
        child.once('error', reject)
    })
}

run('migrate').then(() => run('restore')).then(() => {
    const result = { passed: true, actualSafeStorage: true, migratedLegacySecret: true, restoredAfterRestart: true }
    fs.writeFileSync(path.join(work, 'evidence', 'result.json'), JSON.stringify(result, null, 2))
    console.log('Native JWT safeStorage validation passed')
}).catch(error => {
    console.error(error.stack || error.message)
    process.exitCode = 1
})
