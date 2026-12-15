// Actual lazy editor + Muya diagram preview in a production-build fixture.
// PlantUML image delivery is controlled; the four local renderers run normally.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..'), out = path.join(root, '.cache/startup-optimization', `rich-editor-${Date.now()}`)
fs.mkdirSync(out, { recursive: true })
async function main() {
    const { build } = await import('vite'), vue = (await import('@vitejs/plugin-vue')).default
    const scratch = require('./test-support/test-runtime.cjs').temporaryDirectory('rich-editor')
    const html = path.join(scratch, 'index.html'), dist = path.join(scratch, 'dist')
    fs.writeFileSync(html, '<!doctype html><body><script type="module" src="/scripts/startup-rich-editor-fixture.ts"></script>')
    await build({ configFile: false, root, base: '/', publicDir: false, plugins: [vue()], resolve: { alias: { '@': path.join(root, 'src'), '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts') } }, define: { __APP_VERSION__: JSON.stringify('v1.4.4') }, build: { outDir: dist, rollupOptions: { input: html } } })
    const builtHtml = fs.readdirSync(dist, { recursive: true }).find(file => String(file).endsWith('index.html'))
    const server = require('node:http').createServer((request, response) => {
        if (request.url === '/__plantuml.svg') { response.setHeader('Content-Type', 'image/svg+xml'); response.end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="blue"/></svg>'); return }
        const file = path.resolve(dist, '.' + (request.url === '/' ? '/' + String(builtHtml).replaceAll('\\', '/') : request.url.split('?')[0]))
        if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) { response.statusCode = 404; response.end(); return }
        const extension = path.extname(file)
        response.setHeader('Content-Type', extension === '.js' ? 'text/javascript' : extension === '.css' ? 'text/css' : extension === '.html' ? 'text/html' : 'application/octet-stream')
        response.end(fs.readFileSync(file))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const helper = path.join(out, 'electron.cjs'), resultFile = path.join(out, 'result.json')
    fs.writeFileSync(helper, `const fs=require('node:fs'),{app,BrowserWindow,session}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(async()=>{try{
      let plantumlRequests=0,externalBlocked=0;session.defaultSession.webRequest.onBeforeRequest((details,done)=>{if(details.url.startsWith('https://www.plantuml.com/plantuml/svg/')){plantumlRequests++;done({redirectURL:'http://127.0.0.1:${server.address().port}/__plantuml.svg'})}else if(/^https?:/.test(details.url)&&!details.url.startsWith('http://127.0.0.1:${server.address().port}/')){externalBlocked++;done({cancel:true})}else done({})});
      const win=new BrowserWindow({show:false,width:1200,height:850,webPreferences:{backgroundThrottling:false,offscreen:true}});await win.loadURL('http://127.0.0.1:${server.address().port}');const end=Date.now()+60000;while(!await win.webContents.executeJavaScript('!!window.richFixtureReady')){if(Date.now()>end)throw Error('Fixture timeout');await new Promise(r=>setTimeout(r,50))}
      const sample=await win.webContents.executeJavaScript('window.runRichEditorProbe()');fs.writeFileSync(${JSON.stringify(resultFile)},JSON.stringify({at:new Date().toISOString(),sample,plantumlRequests,externalBlocked,scope:'actual LazyNodeEditor/Markdown editor/Muya; local Mermaid,Vega-Lite,flowchart,sequence renderers; PlantUML encoding and URL with controlled image response; math/chemistry/JS highlight; software rendering; one synthetic production-build fixture'},null,2));app.exit(0)
    }catch(error){fs.writeFileSync(${JSON.stringify(path.join(out, 'failure.txt'))},error.stack);app.exit(1)}})`)
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
    const log = fs.openSync(path.join(out, 'runtime.log'), 'w'), child = spawn(require('electron'), [helper, '--user-data-dir=' + require('./test-support/test-runtime.cjs').temporaryDirectory('profile')], { cwd: root, env, windowsHide: true, stdio: ['ignore', log, log] })
    try {
        let deadline
        const code = await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise((_, reject) => { deadline = setTimeout(() => reject(Error('Rich editor exceeded 90 seconds')), 90000) })]).finally(() => clearTimeout(deadline))
        assert.equal(code, 0, 'Fixture failed: ' + out)
        const report = JSON.parse(fs.readFileSync(resultFile)); report.passed = report.sample.passed && report.plantumlRequests > 0 && report.externalBlocked === 0
        fs.writeFileSync(resultFile, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, evidence: out }, null, 2)); assert.ok(report.passed, 'Rich editor regression: ' + out)
    } finally {
        if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        fs.closeSync(log); server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
    }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
