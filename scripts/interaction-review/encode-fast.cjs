// Encode captured JPEG frames with their original timestamps. Hidden WebCodecs
// helper never activates an app window or sends input to the product.
const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path')
const {base,deliver,captureKey,captureMetadata}=require('./evidence-context.cjs')
const filter=process.argv.find(a=>a.startsWith('--group='))?.slice(8)
app.on('window-all-closed',()=>{})
const id=n=>Buffer.from(n.length%2?'0'+n:n,'hex')
function size(n){for(let bytes=1;bytes<=8;bytes++)if(n<2**(7*bytes)-1){const b=Buffer.alloc(bytes);let v=n;for(let i=bytes-1;i>=0;i--){b[i]=v%256;v=Math.floor(v/256)}b[0]|=1<<(8-bytes);return b}throw Error('EBML size overflow')}
const elem=(tag,data)=>{data=Buffer.isBuffer(data)?data:Buffer.from(data);return Buffer.concat([id(tag),size(data.length),data])}
const uint=(tag,n)=>{let hex=Math.trunc(n).toString(16);return elem(tag,id(hex))}
const text=(tag,s)=>elem(tag,Buffer.from(s))
function mux(chunks,duration){
 const header=elem('1a45dfa3',Buffer.concat([uint('4286',1),uint('42f7',1),uint('42f2',4),uint('42f3',8),text('4282','webm'),uint('4287',4),uint('4285',2)]))
 const d=Buffer.alloc(8);d.writeDoubleBE(duration*1000)
 const info=elem('1549a966',Buffer.concat([uint('2ad7b1',1000000),text('4d80','Constella interaction archive'),text('5741','WebCodecs VP8'),elem('4489',d)]))
 const video=elem('e0',Buffer.concat([uint('b0',1280),uint('ba',800)]))
 const tracks=elem('1654ae6b',elem('ae',Buffer.concat([uint('d7',1),uint('73c5',1),uint('83',1),text('86','V_VP8'),video])))
 const clusters=[];let start=-1,blocks=[]
 function flush(){if(start>=0)clusters.push(elem('1f43b675',Buffer.concat([uint('e7',start),...blocks])));blocks=[]}
 for(const chunk of chunks){const t=Math.round(chunk.timestamp/1000);if(start<0||t-start>30000){flush();start=t}const head=Buffer.alloc(4);head[0]=0x81;head.writeInt16BE(t-start,1);head[3]=chunk.type==='key'?0x80:0;blocks.push(elem('a3',Buffer.concat([head,Buffer.from(chunk.data,'base64')])))}flush()
 return Buffer.concat([header,id('18538067'),Buffer.from('01ffffffffffffff','hex'),info,tracks,...clusters])
}
app.whenReady().then(async()=>{let win;try{
 const names=fs.readdirSync(path.join(deliver,'records')).filter(n=>n.endsWith('-capture.json'))
 for(const name of names){
  const group=name.slice(0,-13);if(filter&&group!==filter)continue
  const capture=JSON.parse(fs.readFileSync(path.join(deliver,'records',name))),metaPath=captureMetadata(capture)
  if(!fs.existsSync(metaPath))continue
  const meta=JSON.parse(fs.readFileSync(metaPath));if(meta.group!==(capture.originalGroup||group)){console.warn('Skip overwritten source',group);continue}
  const siblings=names.map(n=>JSON.parse(fs.readFileSync(path.join(deliver,'records',n)))).filter(v=>v.rawFrames===capture.rawFrames)
  if(siblings.length>1&&!capture.rawFrames.includes('/captures/')){console.warn('Skip shared overwritten frames',group);continue}
  const proofFile=path.join(deliver,'records',group+'-video.json')
  if(fs.existsSync(proofFile)){const prior=JSON.parse(fs.readFileSync(proofFile));if(prior.passed&&prior.capture===capture.rawFrames&&(!prior.captureIdentity||prior.captureIdentity===captureKey(capture))&&fs.existsSync(path.join(deliver,prior.file)))continue}
  if(!meta.frames.length)continue
  const frames=meta.frames.map(f=>({t:f.t,data:fs.readFileSync(f.file).toString('base64')}))
  console.log('ENCODE',group,frames.length,'frames',meta.duration,'seconds')
  win=new BrowserWindow({show:false,width:1280,height:800,webPreferences:{backgroundThrottling:false}})
  await win.loadFile(path.join(__dirname,'review-ui','encoder.html'))
  const result=await win.webContents.executeJavaScript(`(async()=>{if(!window.VideoEncoder)throw Error('WebCodecs unavailable');const frames=${JSON.stringify(frames)},duration=${meta.duration},canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d'),chunks=[],errors=[];const config={codec:'vp8',width:1280,height:800,bitrate:1600000,framerate:12,latencyMode:'realtime'};const support=await VideoEncoder.isConfigSupported(config);if(!support.supported)throw Error('VP8 encoder unsupported');const encoder=new VideoEncoder({output(chunk){const bytes=new Uint8Array(chunk.byteLength);chunk.copyTo(bytes);let s='';for(const byte of bytes)s+=String.fromCharCode(byte);chunks.push({type:chunk.type,timestamp:chunk.timestamp,data:btoa(s)})},error(e){errors.push(e.message)}});encoder.configure(config);let lastTimestamp=-1;for(let i=0;i<=frames.length;i++){const f=frames[Math.min(i,frames.length-1)],timestamp=Math.max(lastTimestamp+1000,Math.round((i===frames.length?duration:f.t)*1000000));const bitmap=await createImageBitmap(await(await fetch('data:image/jpeg;base64,'+f.data)).blob());ctx.fillStyle='#10151d';ctx.fillRect(0,0,1280,800);const scale=Math.min(1280/bitmap.width,800/bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;ctx.drawImage(bitmap,(1280-w)/2,(800-h)/2,w,h);bitmap.close();const frame=new VideoFrame(canvas,{timestamp,duration:Math.max(1000,Math.round(((frames[i+1]?.t??duration)-(i===frames.length?duration:f.t))*1000000))});encoder.encode(frame,{keyFrame:i%30===0});frame.close();lastTimestamp=timestamp;if(encoder.encodeQueueSize>8)await encoder.flush()}await encoder.flush();encoder.close();if(errors.length)throw Error(errors.join('; '));return {chunks,codec:'vp8',count:chunks.length}})()`)
  const target=path.join(deliver,'media',group,'session.webm');fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,mux(result.chunks,meta.duration))
  const playback=await win.webContents.executeJavaScript(`(async()=>{const video=document.createElement('video');video.muted=true;document.body.append(video);video.src='data:video/webm;base64,${fs.readFileSync(target).toString('base64')}';await new Promise((r,j)=>{video.onloadeddata=r;video.onerror=()=>j(Error('WebM decode failed'))});await video.play();await new Promise(r=>setTimeout(r,150));video.pause();const result={width:video.videoWidth,height:video.videoHeight,readyState:video.readyState,currentTime:video.currentTime,duration:video.duration};video.currentTime=${Math.max(0.001,meta.duration*.65)};await new Promise((r,j)=>{video.onseeked=r;video.onerror=j;setTimeout(()=>j(Error('seek deadline')),5000)});result.seekTime=video.currentTime;return result})()`)
  const proof={capture:capture.rawFrames,captureIdentity:captureKey(capture),passed:playback.width===1280&&playback.height===800&&playback.currentTime>0&&playback.seekTime>0,file:path.relative(deliver,target).replaceAll('\\','/'),mime:'video/webm;codecs=vp8',size:fs.statSync(target).size,duration:meta.duration,frames:result.count,source:'Actual Chromium captured JPEG frames encoded via WebCodecs at their original wall-clock timestamps. Proportional fit with letterboxing for changed viewports. No product-content annotation or performance inference.',playback}
  fs.writeFileSync(proofFile,JSON.stringify(proof,null,2));console.log('VALIDATED',group,proof.size,proof.passed);win.destroy();win=null
 }
 // Let the Promise/WebCodecs completion stack unwind before Electron teardown.
 setImmediate(()=>app.exit(0))
 }catch(e){console.error(e.stack);win?.destroy();setImmediate(()=>app.exit(1))}})
