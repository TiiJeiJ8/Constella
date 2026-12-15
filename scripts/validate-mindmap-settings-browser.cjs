// Real Chromium localStorage and production Graph settings controls, isolated
// from the user's application profile, room data and backend processes.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const WebSocket = require('node:module').createRequire(path.resolve(__dirname, '../../server/package.json'))('ws')
const root = path.resolve(__dirname, '..')
const evidence = path.join(root, '.cache/mindmap-settings-browser')
fs.mkdirSync(evidence, { recursive: true })
const { temporaryDirectory } = require('./test-support/test-runtime.cjs')
const profile = temporaryDirectory('profile')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check, label) {
    const deadline = Date.now() + 45000
    let lastError
    while (Date.now() < deadline) {
        try { const result = await check(); if (result) return result } catch (error) { lastError = error }
        await delay(100)
    }
    throw new Error(`Timed out: ${label}${lastError ? ` (${lastError.message})` : ''}`)
}
async function freePort() {
    const probe = net.createServer()
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
    const value = probe.address().port
    await new Promise(resolve => probe.close(resolve))
    return value
}
function terminate(child) {
    if (!child || child.exitCode !== null || !child.pid) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
}

const fixture = `
import { createApp, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import Panel from '/src/components/canvas/MindmapSettingsPanel.vue'
import { useMindmapViewSettings } from '/src/features/mindmap/useMindmapViewSettings.ts'
import { createDefaultMindmapViewSettings, MINDMAP_VIEW_SETTINGS_STORAGE_KEY } from '/src/features/mindmap/viewSettings.ts'
import { clearAuthStorage } from '/src/utils/storage.ts'
import zh from '/src/locales/zh-CN.json'
import '/src/style.css'
let app, state
const desired = { ...createDefaultMindmapViewSettings(), showLabels: false, showLinks: false, physics: false,
  repulsion: 90, strength: 60, length: 125, gravity: 35, nodeScale: 1.25, linkWidth: 1.4, fontScale: 1.15 }
function check(condition, message) { if (!condition) throw new Error(message) }
function equal(actual, expected, message) {
  for (const key of Object.keys(expected)) check(actual[key] === expected[key], message + ': ' + key + ' was ' + actual[key])
}
async function mount() {
  app?.unmount()
  document.body.innerHTML = '<main id="settings" style="width:300px;padding:20px"></main>'
  state = useMindmapViewSettings()
  app = createApp({ render: () => h(Panel, { settings: state.settings,
    onSettingChange: ({ key, value }) => state.updateSetting(key, value), onResetSettings: state.resetSettings }) })
  app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zh } }))
  app.mount('#settings')
  await nextTick()
}
export async function seed() {
  await mount()
  equal(state.settings, createDefaultMindmapViewSettings(), 'fresh profile defaults')
  for (const input of document.querySelectorAll('input[type="checkbox"]')) input.click()
  const ranges = [...document.querySelectorAll('input[type="range"]')]
  const keys = ['repulsion','strength','length','gravity','nodeScale','linkWidth','fontScale']
  for (let index = 0; index < ranges.length; index++) {
    ranges[index].value = String(desired[keys[index]])
    ranges[index].dispatchEvent(new Event('input', { bubbles: true }))
  }
  const search = document.querySelector('input[type="search"]')
  search.value = 'isolated fixture search'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  equal(state.settings, { ...desired, filterText: search.value }, 'DOM edits reach production settings')
  check(!('filterText' in JSON.parse(localStorage.getItem(MINDMAP_VIEW_SETTINGS_STORAGE_KEY))), 'search is not persisted')
  for (const server of ['https://server-a.invalid', 'https://server-b.invalid']) {
    localStorage.setItem('serverUrl', server)
    await mount()
    equal(state.settings, desired, 'new room/server instance retains preferences')
  }
  clearAuthStorage()
  localStorage.removeItem('serverUrl')
  await mount()
  equal(state.settings, desired, 'disconnect/logout retains preferences')
  return { domEdits: true, remount: true, serverSwitch: true, disconnect: true, searchNotPersisted: true }
}
export async function restored() {
  await mount()
  equal(state.settings, desired, 'reload/restart retains preferences')
  return { restored: true }
}
export async function reset() {
  await restored()
  const button = document.querySelector('button.mindmap-panel-reset')
  check(button?.querySelector('svg path'), 'reset button uses the shared SVG icon')
  button.click()
  await nextTick()
  equal(state.settings, createDefaultMindmapViewSettings(), 'real DOM reset restores defaults')
  check(document.querySelector('input[type="range"]').value === '65', 'reset rerenders range')
  return { domReset: true }
}
export async function defaults() {
  await mount()
  equal(state.settings, createDefaultMindmapViewSettings(), 'reset survives full application restart')
  return { resetSurvivedRestart: true }
}
`

async function main() {
    const vitePort = await freePort()
    const scratch = temporaryDirectory('mindmap')
    const casesPath = path.join(scratch, 'cases.ts')
    const casesUrl = '/' + path.relative(root, casesPath).replaceAll('\\', '/')
    fs.writeFileSync(casesPath, fixture)
    const output = fs.openSync(path.join(evidence, 'runtime.log'), 'w')
    const viteSource = `import { createServer } from 'vite'; import vue from '@vitejs/plugin-vue'; import path from 'node:path';
      const page={name:'settings-test-page',configureServer(server){server.middlewares.use('/__settings-test',(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body></body></html>')})}};
      const server=await createServer({configFile:false,cacheDir:${JSON.stringify(temporaryDirectory('vite'))},plugins:[page,vue()],resolve:{alias:{'@':path.resolve('src')}},optimizeDeps:{entries:[${JSON.stringify(casesPath)}]},server:{host:'127.0.0.1',port:${vitePort},strictPort:true,watch:null}});
      await server.listen();`
    const vite = spawn(process.execPath, ['--input-type=module', '-e', viteSource], { cwd: root, windowsHide: true, stdio: ['ignore', output, output] })
    const mainFile = path.join(scratch, 'electron-test.cjs')
    fs.writeFileSync(mainFile, `const {app,BrowserWindow,ipcMain}=require('electron'); app.setPath('userData',${JSON.stringify(profile)}); app.disableHardwareAcceleration();
      app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:700,height:1000,webPreferences:{nodeIntegration:true,contextIsolation:false,offscreen:true,backgroundThrottling:false}});win.loadURL('http://127.0.0.1:${vitePort}/__settings-test')});
      ipcMain.once('settings-test:quit',()=>app.quit()); app.on('window-all-closed',()=>app.quit());`)
    let electron, socket
    const results = {}
    try {
        await until(async () => (await fetch(`http://127.0.0.1:${vitePort}/__settings-test`)).ok, 'test Vite server')
        for (let launch = 0; launch < 3; launch++) {
            const debugPort = await freePort()
            const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
            electron = spawn(require('electron'), [mainFile, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-sandbox', '--disable-gpu'], { cwd: root, env, windowsHide: true, stdio: ['ignore', output, output] })
            const target = await until(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(item => item.type === 'page'), 'isolated renderer')
            socket = new WebSocket(target.webSocketDebuggerUrl)
            await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
            let id = 0
            const pending = new Map()
            socket.on('message', bytes => {
                const value = JSON.parse(bytes), task = pending.get(value.id)
                if (!task) return
                pending.delete(value.id); clearTimeout(task.timer)
                value.error ? task.reject(new Error(value.error.message)) : task.resolve(value.result)
            })
            const call = (method, params = {}) => new Promise((resolve, reject) => {
                const key = ++id, timer = setTimeout(() => { pending.delete(key); reject(new Error(`CDP ${method} timed out`)) }, 45000)
                pending.set(key, { resolve, reject, timer }); socket.send(JSON.stringify({ id: key, method, params }))
            })
            const evaluate = async expression => {
                const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
                if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
                return result.result?.value
            }
            await call('Page.enable')
            await until(() => evaluate('document.readyState === "complete" && location.protocol === "http:"'), 'test document')
            const run = name => evaluate(`import(${JSON.stringify(casesUrl)}).then(module=>module.${name}())`)
            if (launch === 0) {
                Object.assign(results, await run('seed'))
                await call('Page.reload')
                await until(() => evaluate('document.readyState === "complete" && !document.querySelector("#settings")'), 'renderer reload')
                Object.assign(results, await run('restored'), { rendererReload: true })
            } else if (launch === 1) {
                Object.assign(results, await run('reset'), { restartRestored: true })
                const image = await call('Page.captureScreenshot', { format: 'png' })
                fs.writeFileSync(path.join(evidence, 'reset-defaults.png'), Buffer.from(image.data, 'base64'))
            } else Object.assign(results, await run('defaults'))
            const exited = new Promise(resolve => electron.once('exit', code => resolve(code)))
            await evaluate(`setTimeout(()=>require('electron').ipcRenderer.send('settings-test:quit'),50);true`)
            assert.equal(await Promise.race([exited, delay(15000).then(() => { throw new Error('Electron did not exit normally') })]), 0)
            socket.close(); socket = null
        }
        const report = { measuredAt: new Date().toISOString(), passed: true, launches: 3, normalExits: 3, profile, ...results }
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2))
        console.log(JSON.stringify(report, null, 2))
    } finally {
        socket?.close(); terminate(electron); terminate(vite); fs.closeSync(output)
    }
}
main().then(() => process.exit(0)).catch(error => { fs.writeFileSync(path.join(evidence, 'failure.txt'), String(error.stack || error)); console.error(error); process.exit(1) })
