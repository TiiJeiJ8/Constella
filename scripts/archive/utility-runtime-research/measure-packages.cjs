require('./guard.cjs')
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const web=process.cwd(),out=__dirname,source=path.resolve('release/startup-validation-final-candidate/win-unpacked'),payload=path.join(out,'package-payload');
if(fs.existsSync(payload))throw Error('Research payload already exists; choose a new directory');
fs.cpSync(source,payload,{recursive:true});
const nodePath=path.resolve(payload,'resources/node-runtime');if(!nodePath.startsWith(payload+path.sep))throw Error('Unsafe research target');fs.rmSync(nodePath,{recursive:true});
const stable=path.join(payload,'resources/server/node_modules/better-sqlite3/build/Release/better_sqlite3.node');
fs.copyFileSync(path.join(out,'runtime/node_modules/better-sqlite3/build/Release/better_sqlite3.node'),stable);
const total=dir=>fs.readdirSync(dir,{withFileTypes:true}).reduce((n,e)=>n+(e.isDirectory()?total(path.join(dir,e.name)):fs.statSync(path.join(dir,e.name)).size),0);
const config={...JSON.parse(fs.readFileSync('package.json')).build,appId:'com.constella.startupvalidation.utilityresearch',artifactName:'RESEARCH-NOT-RUNNABLE_${version}_${arch}.${ext}',directories:{output:path.join(out,'packages')},nsis:{oneClick:false,allowToChangeInstallationDirectory:true,guid:'84511687-daf9-4906-84b7-27773c45751a',createDesktopShortcut:false,createStartMenuShortcut:false}};
const configFile=path.join(out,'package-build.json');fs.writeFileSync(configFile,JSON.stringify(config,null,2));
const log=fs.openSync(path.join(out,'package-build.log'),'w');
const built=spawnSync(process.execPath,[require.resolve('electron-builder/cli.js'),'--config',configFile,'--prepackaged',payload,'--win','nsis','zip','--x64'],{cwd:web,windowsHide:true,stdio:['ignore',log,log]});fs.closeSync(log);if(built.status!==0)throw Error('Research package build failed '+built.status);
const files=fs.readdirSync(config.directories.output).filter(f=>/\.(exe|zip)$/.test(f)).map(f=>({name:f,bytes:fs.statSync(path.join(config.directories.output,f)).size}));
const result={at:new Date().toISOString(),scope:'size-only research payload; production main still requires standalone Node, so these archives are NOT runnable candidates',changes:['remove resources/node-runtime','replace only better_sqlite3.node with isolated ABI140 build'],source,sourceBytes:total(source),researchBytes:total(payload),installedSavingsBytes:total(source)-total(payload),files};fs.writeFileSync(path.join(out,'package-size-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
