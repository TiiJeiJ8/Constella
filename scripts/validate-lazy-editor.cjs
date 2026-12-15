// Cold first-open feedback and readiness of the real lazy wrapper/editors in
// Chromium. This is an isolated production-build fixture, not packaged-app performance.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..'), out = path.join(root, '.cache/startup-optimization', `lazy-editor-${Date.now()}`)
fs.mkdirSync(out, { recursive: true })
async function main() {
    const { build } = await import('vite'), vue = (await import('@vitejs/plugin-vue')).default
    const fixture = `import {createApp,h,nextTick} from 'vue';import LazyEditor from '/src/components/canvas/LazyNodeEditor.vue';import {i18n} from '/src/locales';import '/src/style.css';
    window.runEditor=async(kind)=>{const host=document.createElement('div');document.body.append(host);const started=performance.now();let feedbackMs=null,focused=false;
    const app=createApp({render:()=>h(LazyEditor,{kind,nodeId:'synthetic',content:{kind,data:'First open synthetic content'}})});app.use(i18n);app.mount(host);
    return new Promise((resolve,reject)=>{function sample(){const pending=document.querySelector('.editor-pending-overlay');if(pending&&feedbackMs===null){feedbackMs=performance.now()-started;focused=pending.contains(document.activeElement)}const editor=document.querySelector(kind==='text'?'.text-next-textarea':'.md-next-editor[contenteditable="true"]');if(editor){const result={kind,feedbackMs,loadingFocused:focused,readyMs:performance.now()-started,textVisible:editor instanceof HTMLTextAreaElement?editor.value.includes('synthetic'):editor.textContent.includes('synthetic')};app.unmount();host.remove();resolve(result)}else if(performance.now()-started>60000){app.unmount();reject(Error('Editor did not become ready'))}else requestAnimationFrame(sample)}requestAnimationFrame(sample)})};window.fixtureReady=true;`
    const scratch = require('./test-support/test-runtime.cjs').temporaryDirectory('lazy-editor')
    const fixtureFile = path.join(scratch, 'entry.ts'), htmlFile = path.join(scratch, 'index.html'), dist = path.join(scratch, 'dist')
    fs.writeFileSync(fixtureFile, fixture)
    fs.writeFileSync(htmlFile, '<!doctype html><body><script type="module" src="./entry.ts"></script>')
    await build({ configFile: false, root, base: '/', publicDir: false, plugins: [vue()],
        resolve: { alias: { '@': path.join(root, 'src'), '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts') } },
        define: { __APP_VERSION__: JSON.stringify('v1.4.4') }, build: { outDir: dist, rollupOptions: { input: htmlFile } } })
    const builtHtml = fs.readdirSync(dist, { recursive: true }).find(name => String(name).endsWith('index.html'))
    const server = require('node:http').createServer((request, response) => {
        const file = path.join(dist, request.url === '/' ? builtHtml : request.url.split('?')[0])
        if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) { response.statusCode = 404; response.end(); return }
        const extension = path.extname(file)
        response.setHeader('Content-Type', extension === '.js' ? 'text/javascript' : extension === '.css' ? 'text/css' : extension === '.html' ? 'text/html' : 'application/octet-stream')
        response.end(fs.readFileSync(file))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const address = server.address(), resultFile = path.join(out, 'result.json'), helper = path.join(out, 'electron.cjs')
    fs.writeFileSync(helper, `const fs=require('node:fs'),{app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(async()=>{try{const win=new BrowserWindow({show:false,width:1200,height:800,webPreferences:{backgroundThrottling:false,offscreen:true}});await win.loadURL('http://127.0.0.1:${address.port}');const end=Date.now()+60000;while(!await win.webContents.executeJavaScript('!!window.fixtureReady')){if(Date.now()>end)throw Error('Fixture load timeout');await new Promise(r=>setTimeout(r,50))}const samples=[];for(const kind of ['text','markdown'])samples.push(await win.webContents.executeJavaScript('window.runEditor('+JSON.stringify(kind)+')'));fs.writeFileSync(${JSON.stringify(resultFile)},JSON.stringify({at:new Date().toISOString(),samples,scope:'actual lazy wrapper and editors; isolated production-build fixture, software rendering, one first-open sample each'},null,2));app.exit(0)}catch(error){fs.writeFileSync(${JSON.stringify(path.join(out, 'failure.txt'))},error.stack);app.exit(1)}})`)
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
    const log = fs.openSync(path.join(out, 'runtime.log'), 'w'), child = spawn(require('electron'), [helper, '--user-data-dir=' + require('./test-support/test-runtime.cjs').temporaryDirectory('profile')], { cwd: root, env, windowsHide: true, stdio: ['ignore', log, log] })
    try {
        let deadline
        const code = await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise((_, reject) => { deadline = setTimeout(() => reject(Error('Editor process exceeded 90 seconds; see ' + out)), 90000) })]).finally(() => clearTimeout(deadline))
        assert.equal(code, 0, 'Editor fixture failed; see ' + out)
        const report = JSON.parse(fs.readFileSync(resultFile))
        for (const sample of report.samples) { assert.ok(sample.textVisible); assert.ok(sample.feedbackMs !== null && sample.feedbackMs < 500, 'No prompt loading feedback'); assert.ok(sample.loadingFocused, 'Loading focus missing') }
        report.passed = true; fs.writeFileSync(resultFile, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, evidence: out }, null, 2))
    } finally {
        if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        fs.closeSync(log); server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
    }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
