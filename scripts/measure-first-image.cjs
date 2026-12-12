// One synthetic first-use sample per format with the real bundled Node and
// lazy Sharp loader. Includes reading the input; excludes HTTP/auth/upload and
// writing the output file.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..'), payload = path.resolve(process.argv[2] || '')
const out = path.join(root, '.cache/startup-optimization', `first-image-${Date.now()}`)
fs.mkdirSync(out, { recursive: true })
const node = path.join(payload, 'resources/node-runtime/win-x64/node.exe'), runtime = path.join(payload, 'resources/server')
assert.ok(fs.existsSync(node) && fs.existsSync(path.join(runtime, 'dist/utils/sharp.js')), 'Supply an unpacked actual application directory')
function run(source, args) {
    const result = spawnSync(node, ['-e', source, ...args], { windowsHide: true, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
}
run(`const fs=require('node:fs'),path=require('node:path'),sharp=require(path.join(process.argv[1],'node_modules/sharp'));(async()=>{for(const format of ['png','jpeg','webp'])await sharp({create:{width:2400,height:1200,channels:4,background:{r:25,g:80,b:140,alpha:1}}}).toFormat(format).toFile(path.join(process.argv[2],'input.'+format))})().catch(e=>{console.error(e);process.exitCode=1})`, [runtime, out])
const samples = ['png', 'jpeg', 'webp'].map(format => JSON.parse(run(`const path=require('node:path');(async()=>{const {loadSharp}=require(path.join(process.argv[1],'dist/utils/sharp.js')),started=performance.now();const sharp=await loadSharp(),loaded=performance.now();const {data,info}=await sharp(process.argv[2],{failOn:'none'}).rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).webp({quality:82,alphaQuality:82}).toBuffer({resolveWithObject:true});console.log(JSON.stringify({format:process.argv[3],loadMs:loaded-started,processingMs:performance.now()-loaded,totalMs:performance.now()-started,bytes:data.length,width:info.width,height:info.height,outputFormat:info.format}))})().catch(e=>{console.error(e);process.exitCode=1})`, [runtime, path.join(out, 'input.' + format), format])))
for (const sample of samples) assert.ok(sample.width === 1600 && sample.height === 800 && sample.bytes > 0 && sample.outputFormat === 'webp')
const report = { passed: true, at: new Date().toISOString(), payload, scope: 'fresh bundled Node per format; real lazy loader; 2400x1200 flat-color synthetic image to 1600x800 WebP; excludes process launch/HTTP/upload/disk output; single samples', samples }
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ ...report, evidence: out }, null, 2))
