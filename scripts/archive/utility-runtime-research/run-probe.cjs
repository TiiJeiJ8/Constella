require('./guard.cjs')
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process')
const root = path.resolve(__dirname, '../../..'), out = __dirname
const runtime = path.join(out, 'runtime')
if (!fs.existsSync(runtime)) fs.cpSync(path.join(root, '.electron-server-runtime'), runtime, { recursive: true })
const nativeProbe = path.join(out, 'native-probe.cjs')
fs.writeFileSync(nativeProbe, `
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const load=createRequire(${JSON.stringify(path.join(runtime, 'package.json'))});
const scratch=${JSON.stringify(path.join(out, 'native-data'))};fs.mkdirSync(scratch,{recursive:true});
(async()=>{const report={node:process.version,abi:process.versions.modules,electron:process.versions.electron,cwd:process.cwd(),sqlite:false,leveldb:false,sharp:[],errors:{}};
try{const Database=load('better-sqlite3'),db=new Database(path.join(scratch,'sqlite.db'));db.exec("CREATE TABLE IF NOT EXISTS probe(value TEXT); DELETE FROM probe; INSERT INTO probe VALUES ('utility-ok')");report.sqlite=db.prepare('SELECT value FROM probe').get().value==='utility-ok';db.close()}catch(e){report.errors.sqlite=String(e.message)}
try{const {Level}=load('level'),db=new Level(path.join(scratch,'level'));await db.open();await db.put('probe','utility-ok');report.leveldb=await db.get('probe')==='utility-ok';await db.close()}catch(e){report.errors.leveldb=String(e.message)}
try{const sharp=load('sharp');for(const format of ['png','jpeg','webp']){const input=await sharp({create:{width:8,height:6,channels:4,background:{r:25,g:80,b:140,alpha:1}}}).toFormat(format).toBuffer();const {info}=await sharp(input).resize(4,3).webp().toBuffer({resolveWithObject:true});if(info.width!==4||info.height!==3||info.format!=='webp')throw Error('Invalid conversion');report.sharp.push(format)}}catch(e){report.errors.sharp=String(e.message)}
process.parentPort.postMessage(report);setTimeout(()=>process.exit(0),30)})().catch(e=>{console.error(e);process.exit(1)});
`)
const main = path.join(out, 'utility-main.cjs')
const output = path.join(out, process.argv.includes('--rebuilt') ? 'native-after-rebuild.json' : 'native-before-rebuild.json')
fs.writeFileSync(main, `const fs=require('node:fs');const {app,utilityProcess}=require('electron');app.whenReady().then(()=>{const started=performance.now();const child=utilityProcess.fork(${JSON.stringify(nativeProbe)},[],{cwd:${JSON.stringify(out)},stdio:'pipe'});child.stderr.on('data',b=>process.stderr.write(b));child.on('message',report=>{fs.writeFileSync(${JSON.stringify(output)},JSON.stringify({...report,elapsedMs:performance.now()-started},null,2))});child.on('exit',code=>app.exit(code));setTimeout(()=>{child.kill();app.exit(2)},30000)});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
const child = spawn(require(path.join(root, 'node_modules/electron')), [main, `--user-data-dir=${path.join(out, 'profile')}`], { cwd: out, env, windowsHide: true, stdio: 'inherit' })
child.on('exit', code => { if (fs.existsSync(output)) console.log(fs.readFileSync(output, 'utf8')); process.exitCode = code })
