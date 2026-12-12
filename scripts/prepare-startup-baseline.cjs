// Immutable source baseline; edits only add data isolation and test DevTools
// suppression to its preserved main bundle. The original 1s delay is retained.
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..'), target = path.join(root, '.cache/startup-optimization/frozen-baseline')
const ref = process.argv[2] || '210d8c0'
fs.mkdirSync(target, { recursive: true })
const zip = path.join(target, 'source.zip'), web = path.join(target, 'web')
fs.mkdirSync(web, { recursive: true })
let r = spawnSync('git', ['archive', '--format=zip', `--output=${zip}`, ref], { cwd: root, encoding: 'utf8' })
if (r.status !== 0) throw Error(r.stderr)
r = spawnSync(require('7zip-bin').path7za, ['x', '-y', `-o${web}`, zip], { encoding: 'utf8', windowsHide: true })
if (r.status !== 0) throw Error(r.stderr)
const asar = require('@electron/asar'), payload = path.join(root, 'release/startup-baseline/win-unpacked/resources')
let main = asar.extractFile(path.join(payload, 'app.asar'), 'dist-electron/main.js').toString()
const backendPattern = 'const w = D.resolve(Je, "../../server");'
if (!main.includes(backendPattern) || !main.includes('u = w, h = {') || !main.includes('k.webContents.openDevTools()')) throw Error('Baseline bundle structure changed')
main = main.replace(backendPattern, `const w = ${JSON.stringify(path.join(payload, 'server'))};`)
    .replace('u = w, h = {', 'u = process.env.CONSTELLA_BACKEND_CWD || w, h = {')
    .replace('k.webContents.openDevTools()', 'process.env.CONSTELLA_STARTUP_TEST !== "true" && k.webContents.openDevTools()')
fs.mkdirSync(path.join(web, 'dist-electron'), { recursive: true })
fs.writeFileSync(path.join(web, 'dist-electron/main.js'), main)
fs.writeFileSync(path.join(web, 'dist-electron/preload.js'), asar.extractFile(path.join(payload, 'app.asar'), 'dist-electron/preload.js'))
fs.writeFileSync(path.join(target, 'adaptations.json'), JSON.stringify({ ref, web, originalDelayRetained: true, changes: ['Backend path resolves preserved baseline payload', 'Backend cwd uses isolated test directory', 'Automatic DevTools suppressed for both versions'], source: 'Git archive; no source overlay hooks', scope: 'Dedicated source checkout; excludes the primary workspace generated-directory count' }, null, 2))
console.log(web)
