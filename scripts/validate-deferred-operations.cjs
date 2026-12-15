// Real export/render modules in an isolated production-build fixture. Timings
// cover one synthetic first use each, not packaged-app performance percentiles.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '..'), out = path.join(root, '.cache/pdf-output-lifecycle', `deferred-operations-${Date.now()}`)
fs.mkdirSync(out, { recursive: true })
const sourcePaths = ['src/utils/pdfOutputLifecycle.ts', 'src/utils/documentExport.ts', 'src/utils/markdownExport.ts', 'src/utils/markdownExportImplementation.ts', 'src/utils/markdownRender.ts', 'src/types/pdfOutput.ts']
const hashSources = () => Object.fromEntries(sourcePaths.map(file => [file, createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]))
async function main() {
    const sourceBefore = hashSources()
    fs.writeFileSync(path.join(out, 'source-before.json'), JSON.stringify(sourceBefore, null, 2))
    const { build } = await import('vite')
    const scratch = require('./test-support/test-runtime.cjs').temporaryDirectory('deferred')
    const entry = path.join(scratch, 'entry.ts'), html = path.join(scratch, 'index.html'), dist = path.join(scratch, 'dist')
    fs.writeFileSync(entry, `import {exportDocument} from '/src/utils/documentExport';
    window.fixtureReady=true;window.runProbe=async(kind)=>{
      const started=performance.now();
      if(kind==='browser-pdf'){
        const previous=window.open;let opens=0,writes=0,prints=0,inGesture=true,openedSynchronously=false;
        const fake={closed:false,document:{images:[],fonts:{ready:Promise.resolve()},open(){},write(value){if(!value.includes('synthetic'))throw Error('Missing PDF content');writes++},close(){}},focus(){},print(){prints++},close(){this.closed=true}};
        window.open=()=>{opens++;if(inGesture)openedSynchronously=true;return fake};
        try{const pending=exportDocument('pdf',{kind:'text',content:'synthetic first PDF',title:'synthetic'});inGesture=false;await pending;const htmlReadyMs=performance.now()-started;await new Promise(r=>setTimeout(r,450));return {kind,opens,writes,prints,openedSynchronously,htmlReadyMs}}finally{window.open=previous}
      }
      if(kind==='chart'){
        const {renderMarkdownToHtml}=await import('/src/utils/markdownRender');
        const rendered=await renderMarkdownToHtml('~~~mermaid\\nflowchart LR\\n A[synthetic] --> B[ready]\\n~~~',{theme:'light'});
        document.body.innerHTML=rendered;return {kind,readyMs:performance.now()-started,svg:!!document.querySelector('svg'),fallback:!!document.querySelector('.mermaid-fallback')}
      }
      const {exportMarkdownDocument,createDefaultMarkdownExportSettings}=await import('/src/utils/markdownExport');
      window.electron={exportDocumentPdf:async(request)=>{window.pdfHtml=request.html;return {status:'saved',filePath:'C:/synthetic-exports/'+request.fileName,missingImages:false}}};
      await exportMarkdownDocument('# synthetic PDF\\n\\n$x^2$\\n\\n$'+String.fromCharCode(92)+'ce{H2O}$\\n\\n~~~mermaid\\nflowchart LR\\n A --> B\\n~~~',createDefaultMarkdownExportSettings('# synthetic PDF'));
      const inspected=document.createElement('div');inspected.innerHTML=window.pdfHtml;
      return {kind,htmlReadyMs:performance.now()-started,html:window.pdfHtml,katex:inspected.querySelectorAll('.katex').length,chemicalFormula:[...inspected.querySelectorAll('.katex annotation')].some(node=>node.textContent.includes(String.fromCharCode(92)+'ce{')&&!node.closest('.katex').querySelector('.katex-html').textContent.includes(String.fromCharCode(92)+'ce')),mathErrors:inspected.querySelectorAll('.katex-error').length,svg:!!inspected.querySelector('svg')}
    }`)
    fs.writeFileSync(html, '<!doctype html><body><script type="module" src="./entry.ts"></script>')
    await build({ configFile: false, root, base: '/', publicDir: false, resolve: { alias: { '@': path.join(root, 'src'), '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts') } }, build: { outDir: dist, rollupOptions: { input: html } } })
    const builtHtml = fs.readdirSync(dist, { recursive: true }).find(name => String(name).endsWith('index.html'))
    const server = require('node:http').createServer((request, response) => {
        const file = path.resolve(dist, '.' + (request.url === '/' ? '/' + String(builtHtml).replaceAll('\\', '/') : request.url.split('?')[0]))
        if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) { response.statusCode = 404; response.end(); return }
        const extension = path.extname(file)
        response.setHeader('Content-Type', extension === '.js' ? 'text/javascript' : extension === '.css' ? 'text/css' : extension === '.html' ? 'text/html' : 'application/octet-stream')
        response.end(fs.readFileSync(file))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const helper = path.join(out, 'electron.cjs'), resultFile = path.join(out, 'result.json')
    fs.writeFileSync(helper, `const fs=require('node:fs'),{app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.on('window-all-closed',()=>{});app.whenReady().then(async()=>{let print;try{
      const samples=[];for(const kind of ['browser-pdf','chart','markdown-pdf']){
        const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,offscreen:true}});await win.loadURL('http://127.0.0.1:${server.address().port}');
        const end=Date.now()+60000;while(!await win.webContents.executeJavaScript('!!window.fixtureReady')){if(Date.now()>end)throw Error('Fixture load timeout');await new Promise(r=>setTimeout(r,25))}
        const sample=await win.webContents.executeJavaScript('window.runProbe('+JSON.stringify(kind)+')');
        if(sample.html){fs.writeFileSync(${JSON.stringify(path.join(out, 'sample.html'))},sample.html);delete sample.html;print=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,offscreen:true}});const started=performance.now();await print.loadFile(${JSON.stringify(path.join(out, 'sample.html'))});await print.webContents.executeJavaScript('document.fonts.ready.then(()=>true)');const pdf=await print.webContents.printToPDF({printBackground:true});fs.writeFileSync(${JSON.stringify(path.join(out, 'sample.pdf'))},pdf);sample.nativePdfMs=performance.now()-started;sample.pdfBytes=pdf.length;sample.pdfValid=pdf.subarray(0,4).toString()==='%PDF';print.destroy()}
        samples.push(sample);win.destroy()
      }
      fs.writeFileSync(${JSON.stringify(resultFile)},JSON.stringify({at:new Date().toISOString(),samples,scope:'isolated production-build fixture; software rendering; separate fresh renderer for each first use; synthetic content'},null,2));app.exit(0)
    }catch(error){fs.writeFileSync(${JSON.stringify(path.join(out, 'failure.txt'))},error.stack);app.exit(1)}})`)
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
    const log = fs.openSync(path.join(out, 'runtime.log'), 'w'), child = spawn(require('electron'), [helper, '--user-data-dir=' + require('./test-support/test-runtime.cjs').temporaryDirectory('profile')], { cwd: root, env, windowsHide: true, stdio: ['ignore', log, log] })
    try {
        let deadline
        const code = await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise((_, reject) => { deadline = setTimeout(() => reject(Error('Deferred operations exceeded 90 seconds')), 90000) })]).finally(() => clearTimeout(deadline))
        assert.equal(code, 0, 'Fixture failed: ' + out)
        const report = JSON.parse(fs.readFileSync(resultFile)), browser = report.samples[0], chart = report.samples[1], pdf = report.samples[2]
        report.sourceBefore = sourceBefore
        report.sourceAfter = hashSources()
        report.sourceGuardPassed = JSON.stringify(report.sourceBefore) === JSON.stringify(report.sourceAfter)
        report.passed = report.sourceGuardPassed && browser.opens === 1 && browser.openedSynchronously && browser.writes === 1 && browser.prints === 1 && chart.svg && !chart.fallback && pdf.katex >= 2 && pdf.chemicalFormula && pdf.mathErrors === 0 && pdf.svg && pdf.pdfValid
        fs.writeFileSync(resultFile, JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, evidence: out }, null, 2))
        assert.ok(report.passed, 'Deferred operation regression: ' + out)
    } finally {
        if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        fs.closeSync(log); server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
    }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
