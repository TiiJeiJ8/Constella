// Actual Vue/Muya DOM repro for the manual Markdown findings; no native OS claims.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { createHash } = require('node:crypto'), { spawn } = require('node:child_process')
const { port, connect, until, stop } = require('./test-support/app-harness.cjs')
const root = path.resolve(__dirname, '..')
const argument = name => process.argv.find(item => item.startsWith('--' + name + '='))?.slice(name.length + 3)
const evidence = path.resolve(root, argument('out') || path.join('.cache/regressions/markdown-feedback', String(Date.now())))
const sourcePaths = ['src/components/canvas/MarkdownNodeEditorModalNext.vue','src/components/canvas/MarkdownNodeEditorModalNext.muya.css','src/components/canvas/MarkdownNodeEditorModalNext.theme.css','src/style.css','scripts/markdown-import-export-cases.ts','scripts/manual-markdown-feedback-cases.ts','scripts/validate-manual-markdown-feedback.cjs',...fs.readdirSync(path.join(root,'vendor/muya/src'),{recursive:true}).filter(p=>/\.(ts|css)$/.test(p)).map(p=>path.join('vendor/muya/src',p))]
const hashes = () => Object.fromEntries(sourcePaths.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]))
const png = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHUlEQVQ4jWNIq3v1nxLMMGrA/9EweDUaBnXDIgwApdHNH2l9XtsAAAAASUVORK5CYII='
const imagePath = '/uploads/assets/demo-image-5e64d72f8aef41c3.png'
const channels = color => color.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number)
const luminance = color => channels(color).map(value=>value/255).map(value=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4).reduce((sum,value,index)=>sum+value*[0.2126,0.7152,0.0722][index],0)
const contrast = (first,second) => (Math.max(first,second)+0.05)/(Math.min(first,second)+0.05)
const inViewport = ({ popup, opacity, viewport }) => opacity==='1'&&popup.left>=-1&&popup.top>=-1&&popup.right<=viewport.width+1&&popup.bottom<=viewport.height+1
const fullFieldsFit = ({ body, inputs, confirm, toggle }, source, allowVerticalScroll=false) => inputs.length===3&&confirm&&toggle&&body.scrollWidth<=body.clientWidth+1&&(allowVerticalScroll||body.scrollHeight<=body.clientHeight+1)
    &&inputs.every((input,index)=>input.placeholder&&input.hittable&&input.width>=body.width*0.8&&input.left>=body.left-1&&input.right<=body.right+1&&(!index||input.top>=inputs[index-1].bottom))
    &&inputs.find(input=>input.key==='src')?.value===source
const before = hashes()
fs.mkdirSync(evidence, { recursive: true })
const checks = []
;(async () => {
 let server, child, c, fd
 try {
  const { build } = await import('vite'), vue = (await import('@vitejs/plugin-vue')).default
  const scratch = require('./test-support/test-runtime.cjs').temporaryDirectory('markdown')
  const html = path.join(scratch, 'index.html'), dist = path.join(scratch, 'dist')
  fs.writeFileSync(path.join(scratch, 'entry.ts'), 'import * as cases from "/scripts/manual-markdown-feedback-cases.ts";window.__manualMD=cases')
  fs.writeFileSync(html, '<!doctype html><html><meta charset="utf-8"><body><script type="module" src="./entry.ts"></script></body></html>')
  await build({ configFile: false, root, base: '/', publicDir: false, logLevel:'warn', plugins: [vue()], resolve: { alias: { '@': path.join(root, 'src'), '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts') } }, define: { __APP_VERSION__: JSON.stringify('v1.4.4') }, build: { outDir: dist, reportCompressedSize:false, rollupOptions: { input: html } } })
  if (process.argv.includes('--build-only')) { console.log(JSON.stringify({ built: true, evidence })); return }
  const builtHtml = fs.readdirSync(dist, { recursive: true }).find(file => String(file).endsWith('index.html'))
  server = http.createServer((request, response) => {
   if(request.url===imagePath) {response.setHeader('Content-Type','image/png'); response.end(Buffer.from(png,'base64')); return}
   const file = path.resolve(dist, '.' + (request.url === '/__test' ? '/' + String(builtHtml).replaceAll('\\', '/') : request.url.split('?')[0]))
   if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { response.statusCode = 404; response.end(); return }
   response.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream')
   response.end(fs.readFileSync(file))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const serverPort = server.address().port, debugPort = await port()
  const main = path.join(evidence, 'electron.cjs')
  fs.writeFileSync(main, `const {app,BrowserWindow}=require('electron');app.disableHardwareAcceleration();app.whenReady().then(()=>{const w=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{backgroundThrottling:false,offscreen:true}});w.loadURL('http://127.0.0.1:${serverPort}/__test')});app.on('window-all-closed',()=>app.quit())`)
  fd = fs.openSync(path.join(evidence, 'runtime.log'), 'a')
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
  child = spawn(require('electron'), [main, '--user-data-dir=' + require('./test-support/test-runtime.cjs').temporaryDirectory('profile'), '--remote-debugging-port=' + debugPort, '--no-first-run'], { cwd: root, env, windowsHide: true, stdio: ['ignore', fd, fd] })
  c = await connect(debugPort, '__test')
  await until(() => c.eval('!!window.__manualMD'), 'real editor fixture loads', 60000)
  const check = (name, passed, details) => { checks.push({name,passed,details}); fs.writeFileSync(path.join(evidence, 'progress.json'), JSON.stringify(checks,null,2)) }
  const source = '# Heading\n\n**Bold**\n\n[Github](https://github.com/)\n\n\n\nLast paragraph\n'
  await c.eval('__manualMD.io.mount()')
  const imported = await c.eval(`__manualMD.io.importFile(${JSON.stringify(source)})`)
  const state = await c.eval('__manualMD.inspect()')
  check('import retains exactly two additional blank paragraphs', state.states.filter(s=>s.name==='paragraph'&&!s.text).length === 2 && state.markdown===source, state)
  const undo = await c.eval('__manualMD.io.clickHistory("undo")'), redo = await c.eval('__manualMD.io.clickHistory("redo")')
  check('import undo and redo retain content and blanks',undo.data.trimEnd()==='原始内容'&&redo.data===source,{undo,redo})
  const added = await c.eval('__manualMD.addBlankParagraph()'), again = await c.eval(`__manualMD.io.mount(${JSON.stringify(added.markdown)}).then(()=>__manualMD.inspect())`)
  check('manually inserted empty paragraph survives reopen', again.states.filter(s=>s.name==='paragraph'&&!s.text).length === added.states.filter(s=>s.name==='paragraph'&&!s.text).length, {added,again})
  let stable=again, stablePass=true, toolCountPass=true
  const toolCounts=[again.tools.length]
  for(let index=0;index<3;index++) { stable=await c.eval(`__manualMD.io.mount(${JSON.stringify(stable.markdown)}).then(()=>__manualMD.inspect())`); stablePass&&=stable.markdown===again.markdown&&JSON.stringify(stable.states)===JSON.stringify(again.states); toolCounts.push(stable.tools.length); toolCountPass&&=stable.tools.length===again.tools.length }
  check('three reopens neither lose nor accumulate blank paragraphs',stablePass,stable)
  check('editor reopen destroys previous body float tools',toolCountPass&&again.tools.length>0,toolCounts)
  for(const spacing of ['\n\n# H\n\n\nP\n\n\n','```text\nliteral\n\n\ncode\n```\n\n\n\nend\n','> quote\n>\n> next\n\n- one\n\n- two\n']) {
   await c.eval(`__manualMD.io.mount(${JSON.stringify(spacing)})`)
   const first=await c.eval('__manualMD.inspect()'), next=await c.eval(`__manualMD.io.mount(${JSON.stringify(first.markdown)}).then(()=>__manualMD.inspect())`)
   check('spacing structure stable '+spacing.slice(0,20).replaceAll('\n','\\n'),first.markdown===next.markdown&&JSON.stringify(first.states)===JSON.stringify(next.states),{first,next})
  }
  await c.eval('__manualMD.io.mount()')
  const txt = await c.eval('__manualMD.io.importFile("TXT中文\\n第二行", "manual.txt")')
  check('Markdown file picker accepts TXT', txt.data.includes('TXT中文'), txt)
  for(const url of ['https://github.com/', 'https://github.com/TiiJeiJ8']) {
   const pasted = await c.eval(`__manualMD.pasteUrl(${JSON.stringify(url)})`)
   const clicked = await c.eval('__manualMD.linkClick(true)')
   check('pasted URL modifier click opens exact URL ' + url, clicked.opened.length===1&&clicked.opened[0]===url, {pasted,clicked})
  }
  await c.eval('__manualMD.io.mount("[Github](https://github.com/)")')
  const plainClick = await c.eval('__manualMD.linkClick()')
  check('plain link click exposes usable link controls', plainClick.opened.length===0&&plainClick.tools.some(t=>t.opacity==='1'&&t.top>=0&&(t.text.includes('打开')||t.text.includes('Open'))),plainClick)
  const openButton = await c.eval('__manualMD.linkOpenButton()')
  check('visible Open Link opens once through Electron bridge',openButton.opened.length===1&&openButton.opened[0]==='https://github.com/',openButton)
  await c.eval('__manualMD.linkClick()')
  const editButton = await c.eval('__manualMD.linkEditButton()')
  check('visible Edit Link selects editable Markdown source',editButton.selection?.includes('https://github.com/'),editButton)
  const linkSample = '普通正文与 [命名链接](https://example.test/named "title")\n\nhttps://example.test/bare\n\n<https://example.test/angle>\n\n[](https://example.test/empty)\n\n[参考链接][ref]\n\n[ref]: https://example.test/reference\n'
  await c.eval(`__manualMD.io.mount(${JSON.stringify(linkSample)})`)
  for(const theme of ['light','dark']) {
   const styles = await c.eval(`__manualMD.linkStyles(${JSON.stringify(theme)})`)
   check(`Markdown links are blue, underlined and readable in ${theme}`, styles.links.length===5&&styles.body.decoration==='none'&&styles.links.every(link=>{
    const [red,green,blue]=channels(link.color)
    return link.color!==styles.body.color&&blue>red&&blue>green&&link.decoration.includes('underline')&&contrast(luminance(link.color),luminance(styles.background))>=4.5
   }),styles)
   await c.shot(path.join(evidence,`link-styles-${theme}.png`))
  }
  const imageUrl = `http://127.0.0.1:${serverPort}${imagePath}`
  await c.eval(`__manualMD.io.mount(${JSON.stringify(`## 图片完整模式\n\n![示例替代文本](${imageUrl} "示例图片标题")`)})`)
  await until(()=>c.eval('!!document.querySelector(".mu-inline-image img")?.naturalWidth'), 'fixture image decodes')
  const image = await c.eval('__manualMD.imageClick()')
  check('image click exposes edit toolbar', image.toolbar||image.selector,image)
  const simple = await c.eval('__manualMD.openImageForm()')
  const full = await c.eval('__manualMD.toggleImageForm()')
  check('image full mode lays out complete labeled fields and controls',inViewport(full)&&fullFieldsFit(full,imageUrl),full)
  await c.shot(path.join(evidence,'image-full.png'))
  await c.size(420,390)
  const narrow = await c.eval('__manualMD.imageFormLayout()')
  check('image full mode stays visible on a narrow viewport',inViewport(narrow)&&fullFieldsFit(narrow,imageUrl),narrow)
  await c.shot(path.join(evidence,'image-full-narrow.png'))
  await c.size(420,235)
  const short = await c.eval('__manualMD.imageFormLayout(true)')
  check('image full mode keeps fields and confirmation accessible on a short viewport',inViewport(short)&&fullFieldsFit(short,imageUrl,true)&&short.confirm&&short.toggle&&short.inputs.every(input=>input.hittable),short)
  await c.size(1280,900)
  const compact = await c.eval('__manualMD.toggleImageForm()')
  check('image mode toggle restores compact source form without losing its URL', [simple,compact].every(state=>inViewport(state)&&state.inputs.length===1&&state.inputs[0].value===imageUrl&&state.inputs[0].hittable&&state.confirm&&state.toggle)&&compact.popup.height<full.popup.height, {simple,compact})
  const imageEdited=await c.eval('__manualMD.imageEdit()')
  check('image source alt and title are editable',imageEdited.foundSource&&imageEdited.fullInputs&&imageEdited.markdown.includes('![updated-alt](https://example.test/updated.png "updated-title")'),imageEdited)
  const escape=await c.eval('__manualMD.imageEscape()')
  check('Escape dismisses unconfirmed image source without closing editor or mutation',escape.foundSource&&escape.editorOpen&&!escape.visibleSource&&escape.markdown===imageEdited.markdown,escape)
  const dropped = await c.eval('__manualMD.dropPng()')
  check('image File drop inserts image source', /!\[[^\]]*\]\(/.test(dropped.markdown),dropped)
  const readonly=await c.eval('__manualMD.dropPng(true)')
  check('read-only image drop does not mutate',readonly.markdown.trimEnd()==='drop target'&&readonly.updates.length===0,readonly)
  const sampleDir=argument('sample-dir')
  if(sampleDir) {
   const sample=fs.readFileSync(path.resolve(sampleDir,'手测 导入.md'),'utf8')
   await c.eval('__manualMD.io.mount()')
   await c.eval(`__manualMD.io.importFile(${JSON.stringify(sample)},"手测 导入.md")`)
   const sampleState=await c.eval('__manualMD.inspect()')
   check('user CRLF Markdown imports headings bold Mermaid local PNG and extra blanks',sampleState.headingCount===1&&sampleState.markdown.includes('**Bold 文字**')&&sampleState.states.some(s=>s.name==='diagram')&&sampleState.markdown.includes('local_small.png')&&sampleState.states.filter(s=>s.name==='paragraph'&&!s.text).length>=2,sampleState)
   await c.shot(path.join(evidence,'user-sample.png'))
   const sampleAgain=await c.eval(`__manualMD.io.mount(${JSON.stringify(sampleState.markdown)}).then(()=>__manualMD.inspect())`)
   check('user sample repeated reopen retains all blank paragraphs',JSON.stringify(sampleAgain.states)===JSON.stringify(sampleState.states)&&sampleAgain.markdown===sampleState.markdown,sampleAgain)
  }
  await c.shot(path.join(evidence,'final.png'))
  const after=hashes();check('covered source unchanged during regression',JSON.stringify(before)===JSON.stringify(after))
  const result={at:new Date().toISOString(),passed:checks.every(x=>x.passed),scope:'Actual Vue/Muya DOM, file/paste/drop events and controlled external-open recorder. Not Windows native input or external browser launch.',checks,evidence,sourceBefore:before,sourceAfter:after}
  fs.writeFileSync(path.join(evidence,'result.json'),JSON.stringify(result,null,2)+'\n')
  console.log(JSON.stringify({passed:result.passed,checks:checks.map(x=>({name:x.name,passed:x.passed})),evidence}))
  if(!result.passed)process.exitCode=1
 } finally {c?.close();stop(child);if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}if(fd!==undefined)fs.closeSync(fd)}
})().catch(error=>{console.error(error.stack);process.exitCode=1})
