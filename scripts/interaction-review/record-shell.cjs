const fs = require('node:fs'), path = require('node:path')
const { launch, Recorder, until, sleep, deliver, write } = require('./common.cjs')

// This recorder drives the production renderer through trusted CDP input.
// Local storage/file/API changes below only prepare synthetic identities, rooms,
// plugin fixtures and fault conditions; they never assert a GUI action occurred.
const catalog = fs.readFileSync(path.join(deliver, 'catalog-shell.md'), 'utf8')
const rows = new Map([...catalog.matchAll(/^\| (SHELL-\d+) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \|$/gm)].map(m => [m[1], {
    id: m[1], title: m[2], expected: m[3], role: m[4].split(' / ')[1],
    version: m[5].includes('1.5.0') ? 'v1.5.0' : 'existing',
    source: [...m[6].matchAll(/`([^`]+)`/g)].map(v => v[1])
}]))
const recorded = new Set()
const inputMethods = ['click','textClick','fill','press','select','size','wheel','move','drag']
function operationLabel(method,args){ if(method==='fill')return `填写 ${args[0]}（合成测试输入；值不写入记录）`; if(method==='select')return `受控DOM选择 ${args[0]} = ${args[1]}`; return `${method}(${args.map(a=>JSON.stringify(a)).join(', ')})` }
function check(value, message) { if (!value) throw Error('OBSERVED ASSERTION: ' + message); return value }
async function exists(c, selector) { return until(() => c.exists(selector), selector) }
async function gone(c, selector) { return until(async () => !(await c.exists(selector)), 'gone ' + selector) }
async function text(c, selector) { return c.eval(`document.querySelector(${JSON.stringify(selector)})?.textContent?.trim() || ''`) }
async function prop(c, selector, key) { return c.eval(`document.querySelector(${JSON.stringify(selector)})?.[${JSON.stringify(key)}]`) }
async function observed(r, ids, action, note = '', meta = {}) {
    ids = Array.isArray(ids) ? ids : [ids]
    const first = rows.get(ids[0]); let result
    const steps=[], originals=new Map(); const c=r.c
    for(const method of inputMethods){const original=c[method];originals.set(method,original);c[method]=async function(...args){steps.push(operationLabel(method,args));return original.apply(this,args)}}
    const preconditions={group:r.group,platform:'Electron',backend:'isolated real development backend',data:'synthetic identities/rooms only',visiblePage:await c.eval(`document.querySelector('.canvas-view')?'canvas':document.querySelector('.room-workspace-view')?'rooms':document.querySelector('.login-view')?'login':document.querySelector('.about-view')?'about':'home'`)}
    const verification=/\bcheck\(/.test(action.toString())?'asserted':'manual-review'
    const entry = await r.step(first.id, first.title, async () => {
        await c.call('Page.bringToFront').catch(()=>{})
        result = await action()
        return (typeof result === 'string' ? result : JSON.stringify(result)) + (note ? '\n' + note : '')
    }, ids.map(id => `${id}: ${rows.get(id).expected}`).join('\n'), {
        ...first, verification, steps, preconditions, coverage:'Only the executed steps/observations in this record; other catalog branches are not implied passed.', ...meta, relatedIds: ids, environment: 'Production HTTP renderer; real Electron main/preload; isolated development backend; not installed/file: package'
    })
    for(const [method,original] of originals)c[method]=original
    if(!steps.length)steps.push('读取当前生产DOM/只读运行状态并保存截图；详细观察见observation')
    if(entry.status==='issue')entry.issueCategory=entry.error?.startsWith('OBSERVED ASSERTION:')?'observed-behavior-needs-review':'harness-or-environment'
    recorded.add(first.id)
    // Same-state subitems explicitly reference the actual action's screenshot and clip.
    for (const id of ids.slice(1)) {
        const row = rows.get(id), alias = { ...entry, ...row, relatedIds: ids, image: entry.image,
            observation: `实际同一流程映射 ${first.id}: ${entry.observation}`, evidenceOf: first.id }
        r.entries.push(alias); recorded.add(id)
    }
    write(r.output, { group: r.group, scope: 'Current production renderer, real main/preload and isolated backend; not installed package.', entries: r.entries })
    return entry
}
async function blocked(r, id, reason) { recorded.add(id); return r.blocked(id, rows.get(id).title, reason, {...rows.get(id),verification:'blocked',preconditions:{platform:'Electron',data:'synthetic isolated profile'},steps:['未执行：'+reason]}) }
async function closeSettings(c) { if (await c.exists('.settings-panel')) { await c.click('.settings-header .close-btn'); await sleep(380); if(await c.exists('.settings-panel'))await c.press('Escape'); await gone(c, '.settings-panel'); await sleep(300) } }
async function openSettings(c) {
    await c.call('Page.bringToFront').catch(()=>{})
    const selector = await c.exists('.home-view') ? '.home-view .settings-btn' : '.dock button[title="设置"]'
    await c.click(selector); await exists(c, '.settings-panel'); await sleep(250)
}
async function category(c, value) { await c.click(`.settings-nav button[aria-controls="settings-section-${value}"]`); await sleep(120) }
async function exitCanvas(c) { if (await c.exists('.canvas-topbar .exit-btn')) await c.click('.canvas-topbar .exit-btn'); else if (await c.exists('.canvas-state-actions .secondary')) await c.click('.canvas-state-actions .secondary'); await exists(c, '.room-workspace-view') }
async function roomSelector(c, name, target = '.card-body') {
    const index = await c.eval(`[...document.querySelectorAll('.room-card')].findIndex(e=>e.textContent.includes(${JSON.stringify(name)}))`)
    check(index >= 0, 'room card absent: ' + name)
    return await c.exists('.ct-room-collection-grid') ? `.ct-room-collection-grid > :nth-child(${index+1}) .room-card ${target}` : `.rooms-grid > .room-card:nth-child(${index+1}) ${target}`
}
async function cardClick(c, name) { await c.click(await roomSelector(c, name)); }
async function createViaApi(app, role, name, isPrivate = false, defaultRole = 'editor') {
    const a = app.accounts[role] || await app.account(role)
    const v = await app.api('POST', '/rooms', { name, description: '合成房间；无真实用户数据', is_private: isPrivate, password: isPrivate ? 'Room-Demo-2026' : undefined, settings: { permissions: { defaultRole,showPrivateInList:true }, appearance: { icon: '🧩' } } }, a.access_token)
    return v.room || v
}
async function reloadHome(c) {
    await c.eval(`['access_token','refresh_token','user_id','username','user','constella.canvas-session.v1'].forEach(k=>localStorage.removeItem(k))`)
    await c.call('Page.reload'); await exists(c, '.home-view'); await sleep(350)
}
async function connect(c, url) { await c.fill('.server-input', url); await c.click('.connect-btn'); await exists(c, '.login-btn') }
async function cPrepare(c){
    await c.call('Emulation.setFocusEmulationEnabled',{enabled:true}).catch(()=>{})
    const originalFill=c.fill.bind(c), originalClick=c.click.bind(c), originalText=c.textClick.bind(c)
    c.click=async(s,o)=>{await c.call('Page.bringToFront').catch(()=>{});const result=await originalClick(s,o);await sleep(100);return result}
    c.textClick=async(t,tag)=>{await c.call('Page.bringToFront').catch(()=>{});const result=await originalText(t,tag);await sleep(100);return result}
    c.fill=async(s,v)=>{for(let retry=0;retry<3;retry++){await c.call('Page.bringToFront').catch(()=>{});await originalFill(s,v);await sleep(70);if(String(await prop(c,s,'value'))===String(v))return}throw Error('HARNESS input value mismatch '+s)}
}
async function modeApp(name, fn) {
    const app = await launch(name, { early: true }), r = new Recorder(app, name)
    await cPrepare(app.c)
    await r.start()
    try { await fn(app, r) }
    catch (error) { await app.c.shot(path.join(app.sceneDir,'harness-failure.png')).catch(()=>{}); console.error(name + ' harness: ' + error.message); write(path.join(app.sceneDir, 'harness-error.json'), { message: error.message, stack: error.stack }); }
    finally { await r.finish(); await app.close() }
}

async function core() { await modeApp('shell-core', async (app, r) => {
    const c = app.c
    await observed(r, ['SHELL-004','SHELL-008','SHELL-027'], async () => {
        await sleep(3000)
        const v = await c.eval(`({startup:window.__CONSTELLA_STARTUP__?.snapshot(),inert:document.getElementById('app').inert,focus:document.activeElement?.className,settings:(()=>{const s=JSON.parse(localStorage.getItem('settings'));return {idPresent:!!s.userId,namePresent:!!s.firstName&&!!s.lastName,avatarPresent:!!s.avatar}})(),serverValue:document.querySelector('.server-input').value})`)
        check(!v.inert && v.settings.idPresent && v.settings.namePresent, 'revealed and initialized'); return v
    }, '仅记录连接录制器后的启动状态；不能证明首帧至揭示的完整冷启动输入隔离。')
    await blocked(r,'SHELL-001','录制器在主页面和隔离后端可连接后才建立；本轮只观察已启动快照，未录到完整进程首帧和整个首次品牌动画。')
    await observed(r, 'SHELL-002', async () => { await c.call('Page.reload'); await exists(c,'.home-view'); await sleep(400); const v=await c.eval('window.__CONSTELLA_STARTUP__.snapshot()'); check(v.intro===false,'refresh intro must be false'); return v })
    await observed(r,'SHELL-022',async()=>{await c.click('.theme-btn');const a=await c.eval('document.documentElement.dataset.theme');await c.click('.theme-btn');return {dark:a,restored:await c.eval('document.documentElement.dataset.theme')}})
    await observed(r,'SHELL-023',async()=>{await c.click('.control-buttons .ctrl-btn:nth-child(3)');const en=await text(c,'.title');await c.click('.control-buttons .ctrl-btn:nth-child(3)');return {englishTitle:en,chineseTitle:await text(c,'.title')}})
    await observed(r,'SHELL-028',async()=>{await c.fill('.server-input','');await c.click('.connect-btn');return check(await text(c,'.error-message'),'empty error absent')})
    await observed(r,'SHELL-030',async()=>{await c.fill('.server-input','http://[');await c.press('Enter');return check(await text(c,'.error-message'),'invalid URL error absent')})
    await observed(r,'SHELL-033',async()=>{await c.fill('.server-input','http://127.0.0.1:1');await c.click('.connect-btn');await until(async()=>!(await prop(c,'.server-input','disabled')),'health failure');return check(await text(c,'.error-message'),'network error absent')})

    let healthDelay=false
    c.on('Fetch.requestPaused',p=>{ if(healthDelay){setTimeout(()=>c.call('Fetch.continueRequest',{requestId:p.requestId}).catch(()=>{}),1600)} else void c.call('Fetch.continueRequest',{requestId:p.requestId}).catch(()=>{}) })
    await c.call('Fetch.enable',{patterns:[{urlPattern:'*/api/v1/health',requestStage:'Request'}]})
    await observed(r,'SHELL-032',async()=>{healthDelay=true;await c.fill('.server-input',`http://127.0.0.1:${app.backendPort}`);await c.click('.connect-btn');await sleep(150);check(await prop(c,'.server-input','disabled'),'input not disabled during health request');await c.click('.connect-btn');healthDelay=false;await sleep(1800);check(await c.exists('.home-view'),'canceled request navigated');return {message:await text(c,'.error-message'),inputDisabled:await prop(c,'.server-input','disabled')}},'故障准备：CDP Fetch将真实健康请求延迟1600ms；点击取消使用可信输入。')
    await c.call('Fetch.disable')
    await observed(r,['SHELL-012','SHELL-035','SHELL-046'],async()=>{await c.click('.refresh-icon-btn');await until(async()=>!(await prop(c,'.refresh-icon-btn','disabled')),'discovery ended');const v=await c.eval(`({items:[...document.querySelectorAll('.discovery-pill')].map(e=>({id:e.dataset.serverId,text:e.textContent.trim()})),backend:undefined})`);const b=await c.eval('window.electron.getBackendStatus()');check(v.items.some(e=>e.id===b.instanceId),'ready embedded identity missing');return {items:v.items,backend:{phase:b.phase,instanceId:b.instanceId},matchingCount:v.items.filter(x=>x.id===b.instanceId).length}},'实际同机本轮返回；不外推跨设备mDNS。')
    await observed(r,'SHELL-047',async()=>({hint:await prop(c,'.discovery-inline-icon','title'),buttons:await c.eval(`document.querySelectorAll('.discovery-inline-icon').length`)}))
    await observed(r,'SHELL-038',async()=>{await c.click('.discovery-pill');check(!(await c.exists('.login-view')),'single click connected');return {filled:await prop(c,'.server-input','value'),pressed:await c.eval(`document.querySelector('.discovery-pill').getAttribute('aria-pressed')`)}})
    await observed(r,'SHELL-040',async()=>{const p=await c.rect('.discovery-pill');await c.move(20,400);await sleep(200);await c.move(p.x,p.y);await sleep(180);const early=await c.exists('.server-discovery-popover');await sleep(300);await exists(c,'.server-discovery-popover');check(!early,'popover appeared before delay');return await text(c,'.server-discovery-popover')})
    await observed(r,'SHELL-041',async()=>{const p=await c.rect('.server-discovery-popover');await c.move(p.x,p.y);await sleep(250);check(await c.exists('.server-discovery-popover'),'popover not held');await c.drag(p.left+20,p.top+40,100,0);return {stillVisible:await c.exists('.server-discovery-popover'),selection:await c.eval('String(window.getSelection()).length')}})
    await observed(r,'SHELL-043',async()=>{await c.press('Escape');await sleep(500);check(!(await c.exists('.server-discovery-popover')),'Escape did not close');return 'Escape关闭，静止指针500ms后未重开。'})
    await observed(r,'SHELL-042',async()=>{{const p=await c.rect('.discovery-pill');await c.move(p.x,p.y);await c.move(10,300)}await c.click('.server-input');await c.press('Tab',1);for(let i=0;i<12;i++){await c.press('Tab');if(await c.eval(`document.activeElement?.matches('.discovery-pill')`))break}await exists(c,'.server-discovery-popover');return {keyboardFocused:await c.eval(`document.activeElement?.className`),tooltip:await text(c,'.server-discovery-popover')}},'覆盖真实CDP键盘focus-visible；触摸子分支未执行，另列边界。')
    await observed(r,'SHELL-044',async()=>{await c.click('.settings-btn');await exists(c,'.settings-panel');check(!(await c.exists('.server-discovery-popover')),'settings did not close LAN preview');await closeSettings(c);return '打开设置时LAN浮窗关闭；关闭设置回首页。'},'',{version:'v1.5.0'})
    await observed(r,'SHELL-045',async()=>{await c.size(640,500);await c.click('.discovery-pill');await c.move(15,150);await sleep(200);const p=await c.rect('.discovery-pill');await c.move(p.x,p.y);await sleep(500);await exists(c,'.server-discovery-popover');const q=await c.rect('.server-discovery-popover');check(q.left>=0&&q.top>=0,'popover outside emulated viewport');await c.size();return {emulatedViewport:'640x500',rect:q}},'CDP仿真viewport，非OS窗口尺寸验收。')
    await observed(r,['SHELL-029','SHELL-031','SHELL-048','SHELL-049'],async()=>{await c.fill('.server-input',`127.0.0.1:${app.backendPort}/trailing/path/`);await c.press('Enter');await exists(c,'.login-btn');check((await prop(c,'.server-url','title'))===`http://127.0.0.1:${app.backendPort}`,'URL origin normalization');return {server:await text(c,'.server-url'),identityPresent:!!await text(c,'.user-id'),passwordFocused:await c.eval(`document.activeElement?.id==='login-password'`)}},'当前文档是HTTP renderer，缺协议被补http；发行file:分支未覆盖。')
    await observed(r,'SHELL-050',async()=>({emptyDisabled:await prop(c,'.login-btn','disabled'),message:await text(c,'#login-status')}))
    await observed(r,'SHELL-058',async()=>{await c.click('.login-view .control-buttons button:nth-child(1)');const en=await text(c,'#login-title');await c.click('.login-view .control-buttons button:nth-child(2)');const dark=await c.eval('document.documentElement.dataset.theme');await c.click('.login-view .control-buttons button:nth-child(2)');await c.click('.login-view .control-buttons button:nth-child(1)');await c.size(360,520);const scroll=await c.eval(`({scroll:document.querySelector('.main-content').scrollHeight,height:document.querySelector('.main-content').clientHeight})`);await c.size();return {englishTitle:en,dark,compact:scroll}})
    await observed(r,'SHELL-052',async()=>{await c.fill('#login-password','Synthetic-New-2026');await c.click('.login-btn');await exists(c,'#login-confirm-password');return {hint:await text(c,'#login-status'),focused:await c.eval('document.activeElement?.id')}})
    await observed(r,'SHELL-053',async()=>{check(await prop(c,'.login-btn','disabled'),'empty confirm enabled');await c.fill('#login-confirm-password','mismatch');await c.click('.login-btn');return {error:await text(c,'#login-status'),confirmInvalid:await c.eval(`document.querySelector('#login-confirm-password').getAttribute('aria-invalid')`)}})
    await observed(r,['SHELL-054','SHELL-051'],async()=>{await c.fill('#login-confirm-password','Synthetic-New-2026');await c.click('.login-btn');await exists(c,'.room-workspace-view');return {destination:'rooms',tokensPresent:await c.eval(`!!localStorage.getItem('access_token')&&!!localStorage.getItem('refresh_token')`)}},'新合成身份通过真实UI注册并进入；已有owner登录在后续另操作。')
    await observed(r,'SHELL-066',async()=>{await exists(c,'.empty-state');return await text(c,'.empty-state')})
    await observed(r,['SHELL-091','SHELL-092'],async()=>{await c.click('.dock .exit-btn');await exists(c,'.exit-menu');await c.click('.content-shell');await gone(c,'.exit-menu');check(!(await c.exists('.exit-menu')),'outside did not close menu');await c.click('.dock .exit-btn');await c.textClick('退出登录');await exists(c,'.dialog-overlay');await c.click('.dialog-btn.cancel-btn');await gone(c,'.dialog-overlay');check(await c.exists('.room-workspace-view'),'cancel logged out');await c.click('.dock .exit-btn');await c.textClick('退出登录');await c.click('.dialog-btn.confirm-btn');await exists(c,'.login-view');return {logoutDestination:'login',serverKept:await c.eval(`!!localStorage.getItem('serverUrl')`),authCleared:await c.eval(`!localStorage.getItem('access_token')`)}})

    const owner=await app.account('owner'), other=await app.account('other')
    const roomA=await createViaApi(app,'owner','01 所有者公开房间'), privateOwn=await createViaApi(app,'owner','02 所有者私有待删除',true), foreignPublic=await createViaApi(app,'other','03 外部公开可加入'), foreignPrivate=await createViaApi(app,'other','04 外部私有可加入',true)
    const invite=await app.api('POST',`/rooms/${foreignPrivate.id}/invite-codes`,{role:'viewer'},other.access_token)
    await reloadHome(c);await app.identity('owner');await observed(r,'SHELL-039',async()=>{await exists(c,'.discovery-pill');await c.click('.discovery-pill',{count:2});await exists(c,'.login-btn');return '可信CDP双击本机发现胶囊，健康连接成功并进入登录。'})
    await observed(r,'SHELL-055',async()=>{await c.fill('#login-password','definitely-wrong');await c.click('.login-btn');await until(async()=>await text(c,'#login-status')&&await prop(c,'#login-password','className').then(x=>x.includes('error')),'invalid credentials');return {error:await text(c,'#login-status'),confirmAbsent:!(await c.exists('#login-confirm-password'))}})
    await observed(r,'SHELL-056',async()=>{await c.fill('#login-password',owner.password);check(!(await prop(c,'#login-password','className')).includes('error'),'edit did not clear error');await c.press('Enter');await exists(c,'.room-workspace-view');return '修改密码立即清旧字段错误；真实owner登录进入房间列表。'})
    await observed(r,'SHELL-061',async()=>{await c.click('.search-icon-btn');await c.fill('.search-input','所有者');await sleep(100);const count=await c.eval(`document.querySelectorAll('.room-card').length`);check(count===2,'search expected two owned rooms');await c.fill('.search-input','');await c.click('.content-shell');await sleep(260);return {matched:count,collapsed:!(await c.exists('.search-input'))}})
    await observed(r,'SHELL-062',async()=>{await c.click('.tabs .tab:nth-child(1)');await exists(c,'.room-card');return {cards:await c.eval(`document.querySelectorAll('.room-card').length`),active:await text(c,'.tabs .active')}})
    await observed(r,'SHELL-063',async()=>{await c.click('.tabs .tab:nth-child(2)');await until(async()=>(await c.eval(`document.querySelectorAll('.delete-btn').length`))===2,'owned delete buttons');return {active:await text(c,'.tabs .active'),deleteButtons:await c.eval(`document.querySelectorAll('.delete-btn').length`)}})
    await observed(r,'SHELL-064',async()=>{await c.click('.tabs .tab:nth-child(3)');await sleep(300);return {active:await text(c,'.tabs .active'),cards:await c.eval(`document.querySelectorAll('.room-card').length`),deletes:await c.eval(`document.querySelectorAll('.delete-btn').length`)}})
    await observed(r,'SHELL-065',async()=>{await c.click('.tabs .tab:nth-child(4)');await sleep(300);return {active:await text(c,'.tabs .active'),cards:await c.eval(`document.querySelectorAll('.room-card').length`),privateBadges:await c.eval(`document.querySelectorAll('.privacy-badge.private').length`)}})
    await c.click('.tabs .tab:nth-child(1)');await sleep(350)
    await observed(r,['SHELL-068','SHELL-069'],async()=>{await c.click('.create-btn');await exists(c,'.ct-room-dialog-panel');await c.click('.ct-room-dialog-action.ct-room-dialog-primary');const empty=await text(c,'.ct-room-form-error');await c.fill('.ct-room-form-input','x');await c.click('.ct-room-dialog-action.ct-room-dialog-primary');return {emptyError:empty,shortError:await text(c,'.ct-room-form-error')}})
    await observed(r,['SHELL-070','SHELL-071','SHELL-072','SHELL-073'],async()=>{await c.fill('.ct-room-form-input','05 UI创建房间');await c.fill('.ct-room-form-textarea','UI 输入的合成描述');await c.click('.icon-option:nth-child(3)');await c.click('.checkbox-input');await c.fill('.ct-room-dialog-panel input[type="password"]','123');await c.click('.ct-room-dialog-action.ct-room-dialog-primary');const passwordError=await text(c,'.ct-room-form-error');await c.select('.ct-room-dialog-panel select','viewer');await c.fill('.ct-room-dialog-panel input[type="password"]','Room-Demo-2026');return {descriptionCount:await text(c,'.char-count'),icon:await text(c,'.icon-option.active'),passwordError,defaultRole:await prop(c,'.ct-room-dialog-panel select','value')}},'select通过CDP受控DOM change/input选择；其他表单为可信键鼠。',{input:'CDP trusted pointer/keyboard + controlled DOM select change/input'})
    await observed(r,'SHELL-075',async()=>{await c.click('.ct-room-dialog-action.ct-room-dialog-secondary');await gone(c,'.ct-room-dialog-panel');await c.click('.create-btn');check((await prop(c,'.ct-room-form-input','value'))==='05 UI创建房间','cancel lost draft');await c.press('Escape');check(await c.exists('.ct-room-dialog-panel'),'unexpected Escape close');return '取消后重开保留草稿；Escape未关闭现有创建弹层。'})
    await observed(r,'SHELL-074',async()=>{await c.click('.ct-room-dialog-action.ct-room-dialog-primary');await gone(c,'.ct-room-dialog-panel');await until(async()=>(await c.text()).includes('05 UI创建房间'),'created card');return {stayedInList:await c.exists('.room-workspace-view'),createdCardPresent:(await c.text()).includes('05 UI创建房间')}})
    await observed(r,'SHELL-076',async()=>{await cardClick(c,'01 所有者公开房间');await exists(c,'.canvas-area');return {roomId:await c.eval(`document.querySelector('.canvas-view').dataset.roomId`),role:await text(c,'.role-badge')}})
    await observed(r,'SHELL-006',async()=>{await c.call('Page.reload');await exists(c,'.canvas-area');return {restoredRoomId:await c.eval(`document.querySelector('.canvas-view').dataset.roomId`),intro:await c.eval('window.__CONSTELLA_STARTUP__.snapshot().intro')}})
    await observed(r,'SHELL-007',async()=>{await exitCanvas(c);return {sessionCleared:await c.eval(`!localStorage.getItem('constella.canvas-session.v1')`),destination:'rooms'}})
    await observed(r,'SHELL-077',async()=>{await cardClick(c,'03 外部公开可加入');await exists(c,'.canvas-area');const id=await c.eval(`document.querySelector('.canvas-view').dataset.roomId`);await exitCanvas(c);return {joinedRoomId:id}})
    await observed(r,'SHELL-078',async()=>{await cardClick(c,'04 外部私有可加入');await exists(c,'.ct-room-dialog-panel');check(await prop(c,'.ct-room-dialog-panel .btn-primary','disabled'),'empty password join enabled');await c.fill('.ct-room-dialog-panel input[type="password"]','wrong');await c.click('.ct-room-dialog-panel .btn-primary');await until(async()=>!!await text(c,'.ct-room-dialog-panel .error-text'),'join error');return {error:await text(c,'.ct-room-dialog-panel .error-text')}})
    await observed(r,'SHELL-079',async()=>{await c.click('.ct-room-dialog-panel .btn-secondary');await gone(c,'.ct-room-dialog-panel');await cardClick(c,'04 外部私有可加入');check((await prop(c,'.ct-room-dialog-panel input[type="password"]','value'))==='','join did not reset');await c.fill('.ct-room-dialog-panel input[type="password"]','Room-Demo-2026');await c.click('.ct-room-dialog-panel .btn-primary');await exists(c,'.canvas-area');await exitCanvas(c);return '重开密码为空；正确密码加入并真实进入画布，再返回列表。'})
    await observed(r,'SHELL-081',async()=>{await c.click('.secondary-action-btn');await exists(c,'.ct-room-dialog-panel');await c.click('.ct-room-dialog-action.ct-room-dialog-primary');const empty=await text(c,'.ct-room-form-error');await c.fill('.ct-room-dialog-panel input','INVALID');await c.click('.ct-room-dialog-action.ct-room-dialog-primary');await sleep(350);return {empty,error:await text(c,'.ct-room-dialog-panel')}})
    await observed(r,'SHELL-080',async()=>{const code=invite.invite_code?.code||invite.invite_code||invite.code?.code||invite.code||invite.inviteCode;check(typeof code==='string','invite fixture response shape: '+Object.keys(invite));await c.fill('.ct-room-dialog-panel input',code.toLowerCase());await c.click('.ct-room-dialog-action.ct-room-dialog-primary');await exists(c,'.canvas-area');const id=await c.eval(`document.querySelector('.canvas-view').dataset.roomId`);await exitCanvas(c);return {validInviteEntered:true,roomId:id}},'邀请码由真实API准备，UI输入时小写；不在观察中公开邀请码。')
    await observed(r,'SHELL-082',async()=>{const s=await roomSelector(c,'01 所有者公开房间','.favorite-btn');await c.click(s);return {favorite:await c.eval(`document.querySelector(${JSON.stringify(s)}).classList.contains('is-favorite')`),stillInRooms:await c.exists('.room-workspace-view')}})
    await observed(r,'SHELL-083',async()=>{const s=await roomSelector(c,'01 所有者公开房间','.card-body');await c.click(s,{button:'right'});await exists(c,'.ct-context-menu');await c.press('ArrowDown');const f=await c.eval('document.activeElement?.textContent?.trim()');await c.press('Escape');return {keyboardFocused:f,closed:!(await c.exists('.ct-context-menu'))}})
    await observed(r,['SHELL-060','SHELL-086'],async()=>{await c.click('.dock button[title*="最近"]');await exists(c,'.ct-room-collection');return {recentCards:await c.eval(`document.querySelectorAll('.room-card').length`),searchVisible:await c.exists('.collection-search input'),text:await text(c,'.ct-room-collection')}})
    await observed(r,'SHELL-088',async()=>{await cardClick(c,'01 所有者公开房间');await exists(c,'.canvas-area');await exitCanvas(c);await c.click('.dock button[title*="收藏"]');await exists(c,'.ct-room-collection');return {publicRecentOpened:true,favoriteCards:await c.eval(`document.querySelectorAll('.room-card').length`)}})
    await observed(r,'SHELL-087',async()=>{await c.fill('.collection-search input','不存在');const empty=await text(c,'.ct-room-collection-empty');await c.fill('.collection-search input','');const cards=await c.eval(`document.querySelectorAll('.room-card').length`);await c.click('.favorite-btn');await sleep(200);return {emptySearch:empty,beforeRemoval:cards,afterRemoval:await c.eval(`document.querySelectorAll('.room-card').length`)}})
    await c.click('.dock button[title*="最近"]');await sleep(300)
    await observed(r,'SHELL-089',async()=>{await cardClick(c,'04 外部私有可加入');await exists(c,'.ct-room-dialog-panel');await c.fill('.ct-room-dialog-panel input[type="password"]','Room-Demo-2026');await c.click('.ct-room-dialog-panel .btn-primary');await until(()=>c.exists('.canvas-view'),'private recent destination');const v=await c.eval(`({roomId:document.querySelector('.canvas-view')?.dataset.roomId,canvas:!!document.querySelector('.canvas-area'),state:document.querySelector('.canvas-state-title')?.textContent})`);await sleep(700);check(v.roomId===foreignPrivate.id,'product-path private recent expected '+foreignPrivate.id+' (04 external private), actual '+JSON.stringify(v));return v},'此项是源码疑点定向复现；若OBSERVED ASSERTION失败，保留为产品路径疑点而非选择器故障。')
    if(await c.exists('.canvas-view'))await exitCanvas(c)
    await c.click('.dock button[title*="房间"]');await sleep(350);await c.click('.tabs .tab:nth-child(2)');await sleep(350)
    await observed(r,'SHELL-085',async()=>{await c.click(await roomSelector(c,'02 所有者私有待删除','.delete-btn'));await exists(c,'.ct-room-dialog-panel');check(await prop(c,'.btn-danger','disabled'),'private delete empty enabled');await c.fill('.ct-room-dialog-panel input','wrong');await c.click('.toggle-password');const type=await prop(c,'.ct-room-dialog-panel input','type');await c.click('.btn-danger');await until(async()=>!!await text(c,'.ct-room-dialog-panel .error-message'),'delete password error');const error=await text(c,'.ct-room-dialog-panel .error-message');await c.click('.btn-cancel');await gone(c,'.ct-room-dialog-panel');return {passwordDisplay:type,error,canceled:true}})
    await observed(r,'SHELL-084',async()=>{await c.click(await roomSelector(c,'02 所有者私有待删除','.delete-btn'));await c.fill('.ct-room-dialog-panel input','Room-Demo-2026');await c.click('.btn-danger');await gone(c,'.ct-room-dialog-panel');await sleep(250);check(!(await c.text()).includes('02 所有者私有待删除'),'deleted card remains');return '正确密码删除了隔离合成私有房间，列表已移除。'})
    await observed(r,'SHELL-090',async()=>{await c.click('.dock button:has(.dock-text)');const en=await text(c,'.dock');await c.click('.dock button:has(.dock-text)');return {languageToggled:!!en,restored:await c.eval(`localStorage.getItem('locale')`)}})
    await observed(r,'SHELL-093',async()=>{await c.click('.dock .exit-btn');await c.textClick('断开连接');await c.click('.dialog-btn.cancel-btn');await gone(c,'.dialog-overlay');check(await c.exists('.room-workspace-view'),'disconnect cancel changed page');await c.click('.dock .exit-btn');await c.textClick('断开连接');await c.click('.dialog-btn.confirm-btn');await exists(c,'.home-view');return {home:true,serverCleared:await c.eval(`!localStorage.getItem('serverUrl')`),settingsKept:await c.eval(`!!localStorage.getItem('settings')`)}})
}) }

async function settings() { await modeApp('shell-settings',async(app,r)=>{
    const c=app.c;await app.login();await app.createRoom();await c.call('Page.reload');await exists(c,'.home-view');await sleep(300);await connect(c,`http://127.0.0.1:${app.backendPort}`);await c.fill('#login-password',app.accounts.owner.password);await c.click('.login-btn');await exists(c,'.room-workspace-view')
    await observed(r,['SHELL-094','SHELL-096'],async()=>{await openSettings(c);return {category:await text(c,'.settings-active-category'),focused:await c.eval('document.activeElement?.className'),panelPresent:await c.exists('.settings-panel')}},'实际模块在本地快速加载，pending瞬态未独立截获；已覆盖可信打开→实际面板及焦点。')
    await observed(r,'SHELL-097',async()=>{const visited=[];for(const key of ['account','general','appearance','editor','collaboration','advanced','plugins','developer','shortcuts','about']){await category(c,key);visited.push(await text(c,'.settings-active-category'))}return {visited}})
    await observed(r,'SHELL-098',async()=>{await category(c,'account');await c.press('ArrowDown');const down=await text(c,'.settings-active-category');await c.press('End');const end=await text(c,'.settings-active-category');await c.press('Home');const home=await text(c,'.settings-active-category');await c.size(700,650);await c.press('ArrowRight');const narrow=await text(c,'.settings-active-category');await c.size();return {down,end,home,narrow}})
    await observed(r,'SHELL-099',async()=>{await c.click('.settings-header .close-btn');await gone(c,'.settings-panel');const focus=await c.eval('document.activeElement?.title');await openSettings(c);await c.press('Tab',1);const shift=await c.eval('document.activeElement?.tagName');await c.press('Escape');await gone(c,'.settings-panel');return {returnFocusTitle:focus,shiftTabElement:shift,escapeClosed:true}})
    await openSettings(c);await category(c,'account')
    await observed(r,'SHELL-100',async()=>{await c.fill('.userid-item input','1bad');await c.click('.name-field input');const error=await text(c,'.userid-item .error-text');const saved=await c.eval(`JSON.parse(localStorage.getItem('settings')).userId`);check(saved==='1bad','invalid synthetic id not auto persisted');return {error,saved}})
    await observed(r,'SHELL-101',async()=>{await c.click('.userid-item .icon-btn');await exists(c,'.dialog-overlay');await c.click('.dialog-btn.cancel-btn');await gone(c,'.dialog-overlay');await sleep(250);const before=await prop(c,'.userid-item input','value');await c.click('.userid-item .icon-btn');await exists(c,'.dialog-btn.confirm-btn');await c.click('.dialog-btn.confirm-btn');await gone(c,'.dialog-overlay');return {cancelKept:before==='1bad',generated:await prop(c,'.userid-item input','value'),error:await text(c,'.userid-item .error-text')}})
    await observed(r,'SHELL-102',async()=>{await c.fill('.name-field:nth-child(1) input','合成姓');return {persisted:await c.eval(`JSON.parse(localStorage.getItem('settings')).lastName`)}})
    await observed(r,'SHELL-103',async()=>{await c.fill('.name-field:nth-child(2) input','合成名');return {persisted:await c.eval(`JSON.parse(localStorage.getItem('settings')).firstName`)}})
    await observed(r,'SHELL-104',async()=>{await c.click('.name-group .icon-btn');return {lastName:await prop(c,'.name-field:nth-child(1) input','value'),firstName:await prop(c,'.name-field:nth-child(2) input','value')}})
    await observed(r,'SHELL-105',async()=>{await c.fill('#settings-section-account input[type="email"]','synthetic@example.test');return {persisted:await c.eval(`JSON.parse(localStorage.getItem('settings')).email`)}})
    await observed(r,'SHELL-106',async()=>{const before=await prop(c,'.avatar-preview img','src');await c.click('.change-avatar-btn');const after=await prop(c,'.avatar-preview img','src');check(after!==before,'avatar seed did not change');return {changed:true,externalDicebear:after.startsWith('https://api.dicebear.com/')}})
    await category(c,'general')
    await observed(r,'SHELL-107',async()=>{await c.select('#settings-section-general select','en-US');const english=await text(c,'.settings-title');await c.select('#settings-section-general select','zh-CN');return {english,storedLocale:await c.eval(`localStorage.getItem('locale')`)}},'',{input:'Controlled DOM select change/input; not OS dropdown click'})
    await category(c,'appearance')
    await observed(r,'SHELL-108',async()=>{await c.select('#settings-section-appearance select','dark');const dark=await c.eval('document.documentElement.dataset.theme');await c.select('#settings-section-appearance select','light');return {dark,restored:await c.eval('document.documentElement.dataset.theme')}},'',{input:'Controlled DOM select change/input'})
    await observed(r,'SHELL-109',async()=>{await c.click('.scale-preset-btn:nth-child(1)');const compact=await prop(c,'.scale-slider','value');await c.click('.scale-preset-btn:nth-child(2)');return {compact,restored:await prop(c,'.scale-slider','value'),zoom:await c.eval('window.electron.getWindowState().then(s=>s.zoomFactor)')}},'窗口zoom值通过只读bridge检查，原生显示缩放不是此项验收。')
    await observed(r,'SHELL-110',async()=>{await c.click('.scale-slider');await c.press('ArrowRight');const value=await prop(c,'.scale-slider','value');await c.click('.scale-preset-btn:nth-child(2)');return {keyboardRangeValue:value,restored:await c.eval(`JSON.parse(localStorage.getItem('settings')).uiScale`)}})
    await observed(r,'SHELL-112',async()=>{await c.fill('#settings-section-appearance input[type="number"]','0.75');await c.click('.settings-title');return {input:await prop(c,'#settings-section-appearance input[type="number"]','value'),stored:await c.eval(`JSON.parse(localStorage.getItem('settings')).performance.markdownLodScaleThreshold`)}})
    await category(c,'editor')
    await observed(r,'SHELL-113',async()=>{await c.select('#settings-section-editor select','text');const value=await c.eval(`JSON.parse(localStorage.getItem('settings')).defaultFormat`);await c.select('#settings-section-editor select','markdown');return {selected:value,restored:'markdown'}},'覆盖偏好保存；新建节点实际消费由画布目录覆盖。',{input:'Controlled DOM select change/input'})
    await observed(r,'SHELL-114',async()=>{await c.click('#settings-section-editor .toggle-switch');const value=await c.eval(`JSON.parse(localStorage.getItem('settings')).spellCheck`);await c.click('#settings-section-editor .toggle-switch');return {disabledPreference:value,restored:true}},'覆盖偏好开关持久化，系统拼写候选与编辑器消费未在此步断言。')
    await category(c,'collaboration')
    await observed(r,'SHELL-115',async()=>{await c.click('#settings-section-collaboration .setting-item:nth-child(2) .toggle-switch');const v=await c.eval(`JSON.parse(localStorage.getItem('settings')).showCursors`);await c.click('#settings-section-collaboration .setting-item:nth-child(2) .toggle-switch');return {preference:v,restored:true}},'仅偏好开关；双用户显示由协作目录覆盖。')
    await observed(r,'SHELL-116',async()=>{await c.click('#settings-section-collaboration .setting-item:nth-child(3) .toggle-switch');const v=await c.eval(`JSON.parse(localStorage.getItem('settings')).showPresence`);await c.click('#settings-section-collaboration .setting-item:nth-child(3) .toggle-switch');return {preference:v,restored:true}},'仅偏好开关；双用户显示由协作目录覆盖。')
    await category(c,'advanced')
    await observed(r,'SHELL-117',async()=>({usage:await text(c,'#settings-section-advanced'),clearDisabled:await prop(c,'#settings-section-advanced .danger-btn','disabled')}))
    await blocked(r,'SHELL-118','当前没有原生桌面操作工具。未点击可能打开Electron系统confirm的清缓存按钮；未以window.confirm重写冒充系统确认。缓存为空的本次隔离样本只读取用量。')
    await category(c,'developer')
    await observed(r,'SHELL-119',async()=>{await c.click('#settings-section-developer .setting-item:nth-child(2) .toggle-switch');await sleep(300);const visible=await c.eval(`!!document.querySelector('#settings-section-developer .setting-item:nth-child(3) input')`);return {enabled:await c.eval(`JSON.parse(localStorage.getItem('settings')).developerMode`),performanceToggleVisible:visible}})
    await observed(r,'SHELL-120',async()=>{await c.click('#settings-section-developer .setting-item:nth-child(3) .toggle-switch');const v=await c.eval(`JSON.parse(localStorage.getItem('settings')).performance.showCanvasPerformancePanel`);await c.click('#settings-section-developer .setting-item:nth-child(3) .toggle-switch');return {preference:v,restored:true}},'仅设置偏好；实际性能面板显示见画布目录。')
    await category(c,'shortcuts')
    for(const [id,n,key] of [['SHELL-121',2,'q'],['SHELL-122',3,'w'],['SHELL-123',4,'a'],['SHELL-124',5,'s']])await observed(r,id,async()=>{await c.fill(`#settings-section-shortcuts .setting-item:nth-child(${n}) input`,key);return {storedShortcuts:await c.eval(`JSON.parse(localStorage.getItem('settings')).shortcuts`)}},'此步验字段保存；实际Canvas/Graph单键工具切换由对应目录覆盖。')
    await observed(r,'SHELL-125',async()=>{await c.click('#settings-section-shortcuts .full-width-btn');return {reset:await c.eval(`JSON.parse(localStorage.getItem('settings')).shortcuts`)}})
    await category(c,'about')
    await observed(r,'SHELL-152',async()=>({version:await text(c,'.about-meta-value'),features:await c.eval(`document.querySelectorAll('.about-feature-item').length`),updateButtonPresent:await c.exists('.update-check-setting button')}))
    await closeSettings(c)
    await blocked(r,'SHELL-111','窗口尺寸下拉入口已在appearance实际读到；OS尺寸/最大化还原与跨显示器属于原生验收，本轮不以CDP Emulation或bridge值代替。')
}) }

async function aboutUpdate() { await modeApp('shell-update',async(app,r)=>{
    const c=app.c;await sleep(3000)
    await observed(r,['SHELL-025','SHELL-148'],async()=>{await c.click('.info-btn');await exists(c,'.about-view');const a={version:await text(c,'.about-view .version'),features:await c.eval(`document.querySelectorAll('.features-grid .feature-item').length`),licenses:await c.eval(`document.querySelectorAll('.license-card').length`)};await c.wheel(800,600,550);return a})
    for(const [id,reason]of [['SHELL-024','首页GitHub打开外部浏览器；无原生工具，不以renderer调用参数代替外部加载。'],['SHELL-149','两位作者是外部GitHub入口；无原生外部浏览器记录能力。'],['SHELL-150','独立About仓库链接打开外部浏览器；无原生工具。']])await blocked(r,id,reason)
    await observed(r,'SHELL-151',async()=>{await c.click('.about-view .back-btn');await exists(c,'.home-view');return {home:true,intro:await c.eval('window.__CONSTELLA_STARTUP__.snapshot().intro')}})
    await observed(r,'SHELL-026',async()=>{await openSettings(c);return '首页可信点击设置，实际按需面板打开。'})
    await category(c,'about')
    await observed(r,'SHELL-153',async()=>{await c.click('.update-check-setting button');await until(async()=>!(await prop(c,'.update-check-setting button','disabled')),'real update lookup',15000);return {message:await text(c,'.update-check-setting [role="status"]'),updateNotice:await c.exists('.update-dialog')}},'实际GitHub请求结果，未伪造checkForUpdates返回。')
    if(await c.exists('.update-dialog')){await c.click('.update-close');await gone(c,'.update-dialog')}
    const release={currentVersion:'1.4.4',latestVersion:'9.9.90',publishedAt:'2026-12-12T00:00:00Z',summary:['合成更新摘要，仅用于交互记录','第一行安全文本 <script> 不执行',...Array.from({length:10},(_,i)=>`长摘要 ${i+1}：验证滚动与关闭入口`) ],releaseTag:'v9.9.90',releaseUrl:'https://github.com/TiiJeiJ8/Constella/releases/tag/v9.9.90'}
    async function show(){await c.eval(`window.dispatchEvent(new CustomEvent('constella-update-available',{detail:${JSON.stringify(release)}}))`);await exists(c,'.update-dialog');await sleep(80)}
    await observed(r,['SHELL-154','SHELL-156'],async()=>{await show();return {settingsStillOpen:await c.exists('.settings-panel'),summaryItems:await c.eval(`document.querySelectorAll('.update-notes li').length`),literalSafeText:(await text(c,'.update-notes')).includes('<script>'),focused:await c.eval('document.activeElement?.className')}},'故障/状态准备：通过应用既有constella-update-available事件注入合成未来Release；不是当前GitHub确有9.9.90，也不覆盖真实检查→新版本检测传输。',{input:'Synthetic release fixture event preparation; trusted CDP interaction afterwards'})
    await observed(r,'SHELL-157',async()=>{await c.click('.update-notes');check(await c.exists('.update-dialog'),'content click closed');await c.click('.update-close');await gone(c,'.update-dialog');await show();await c.mouse(30,450);await gone(c,'.update-dialog');await show();await c.click('.update-button.secondary');await gone(c,'.update-dialog');return '内容点击保持；×、遮罩、稍后分别关闭；下层设置保持。'})
    await observed(r,'SHELL-158',async()=>{await show();await c.press('Tab');const first=await c.eval('document.activeElement?.className');for(let i=0;i<8;i++)await c.press('Tab');const contained=await c.eval(`document.querySelector('.update-dialog').contains(document.activeElement)`);await c.press('Tab',1);const reverse=await c.eval(`document.querySelector('.update-dialog').contains(document.activeElement)`);await c.press('Escape');await gone(c,'.update-dialog');check(await c.exists('.settings-panel'),'Escape closed underlying settings');return {first,contained,reverse,underlyingSettingsOpen:true}})
    await observed(r,'SHELL-159',async()=>{await c.click('.update-check-setting button');await until(async()=>!(await prop(c,'.update-check-setting button','disabled')),'real check return',15000);if(await c.exists('.update-dialog')){await c.click('.update-close');await gone(c,'.update-dialog')}await show();await c.click('.update-close');await show();await sleep(350);check(await c.eval(`document.querySelector('.update-dialog').contains(document.activeElement)`),'rapid reopen lost focus');await c.click('.update-close');await gone(c,'.update-dialog');await sleep(400);return {rapidReopenFocus:true,openerFocus:await c.eval('document.activeElement?.className')}})
    await observed(r,'SHELL-160',async()=>{await show();await c.click('.update-reminders label:nth-child(1) input');await c.press('Escape');await gone(c,'.update-dialog');return {reminders:await c.eval(`JSON.parse(localStorage.getItem('constella.update-reminders.v1'))`)}},'覆盖选项持久化；次日本地日历恢复未改系统时钟，自动抑制传输不在此步断言。')
    await observed(r,'SHELL-161',async()=>{await show();const reset=await prop(c,'.update-reminders label:nth-child(1) input','checked');await c.click('.update-reminders label:nth-child(2) input');await c.click('.update-button.secondary');await gone(c,'.update-dialog');return {checkboxReset:!reset,reminders:await c.eval(`JSON.parse(localStorage.getItem('constella.update-reminders.v1'))`)}},'手动合成事件会重开；不以该事件验证自动检查抑制。')
    await blocked(r,'SHELL-162','打开Release启动系统外部浏览器；当前无原生操作/记录能力。已操作弹层关闭与选项，不点击外部目标避免把参数检查冒充外部浏览器结果。')
    await blocked(r,'SHELL-155','当前真实GitHub检查已覆盖153；自动启动检查在连接录制器前可能完成，且未控制远端Release/进程冷启动，不冒称自动新版本/抑制完整通过。')
    await blocked(r,'SHELL-163','当前产品没有应用内下载安装或重启更新入口，用户暂缓；属于未实现能力，不安排录制。')
    await closeSettings(c)
}) }

async function diagnosticFlow(app,r) {
    const c=app.c,pluginRoot=path.join(app.sceneDir,'profile','plugins'),sourcePath=path.join(app.sceneDir,'synthetic-diagnostic')
    const statePath=path.join(pluginRoot,'development.json')
    const state=fs.existsSync(statePath)?JSON.parse(fs.readFileSync(statePath,'utf8')):[]
    // Prepare a separate disabled malformed fixture before registering it. Mutating
    // the already watched SHELL-142 directory races refresh/reload and can remove
    // the diagnostics tab transiently. This display scenario does not claim the
    // native picker/trust flow or a file-watcher error branch was executed.
    write(path.join(sourcePath,'manifest.json'),'{ malformed synthetic diagnostic manifest')
    write(statePath,[...state.filter(e=>e.id!=='synthetic-diagnostic'),{id:'synthetic-diagnostic',sourcePath,enabled:false,addedAt:new Date().toISOString()}])
    await observed(r,'SHELL-143',async()=>{
        await c.click('#settings-section-plugins .plugin-refresh-btn')
        let last='',stableSince=Date.now()
        await until(async()=>{
            const tabs=await c.eval(`JSON.stringify([...document.querySelectorAll('#settings-section-plugins .plugin-tabs [role="tab"]')].map(e=>e.textContent.trim()))`)
            if(tabs!==last){last=tabs;stableSince=Date.now()}
            return tabs.includes('插件诊断')&&Date.now()-stableSince>=700
        },'stable diagnostic tab after catalog/runtime refresh',15000)
        // Select by the visible semantic tab rather than a transient child index.
        await c.textClick('插件诊断','#settings-section-plugins .plugin-tabs [role="tab"]')
        await until(()=>c.eval(`!![...document.querySelectorAll('#settings-section-plugins .plugin-tabs [role="tab"]')].find(e=>e.textContent.includes('插件诊断')&&e.getAttribute('aria-selected')==='true')&&!!document.querySelector('#settings-section-plugins .plugin-diagnostic-card')`),'diagnostic tab selected and card rendered',5000)
        const before=await text(c,'#settings-section-plugins .plugin-diagnostics')
        check(before.includes('synthetic-diagnostic'),'expected real-main malformed manifest diagnostic absent')
        await exists(c,'#settings-section-plugins .plugin-diagnostic-detail summary')
        await c.click('#settings-section-plugins .plugin-diagnostic-detail summary')
        check(await prop(c,'#settings-section-plugins .plugin-diagnostic-detail','open'),'diagnostic details did not open')
        return {diagnostics:before,selectedTab:await text(c,'#settings-section-plugins .plugin-tab[aria-selected="true"]'),detailOpen:true}
    },'故障准备：单独的disabled合成开发登记指向预先损坏的manifest，真实main读取并生成解析诊断；使用语义tab且核对aria-selected/卡片/details。未执行原生登记或watcher错误分支。')
}

async function diagnostics() { await modeApp('shell-diagnostics',async(app,r)=>{
    const c=app.c;await app.login();await openSettings(c);await category(c,'developer')
    await c.click('#settings-section-developer .setting-item:nth-child(2) .toggle-switch')
    await category(c,'plugins');await exists(c,'#settings-section-plugins .plugin-pane')
    await diagnosticFlow(app,r);await closeSettings(c)
}) }

async function plugins() { await modeApp('shell-plugins',async(app,r)=>{
    const c=app.c;await app.login()
    await observed(r,'SHELL-126',async()=>{await c.click('.dock button[title="插件"]');await exists(c,'.plugin-panel');await c.press('Escape');const remains=await c.exists('.plugin-panel');await c.click('.plugin-panel-close');await gone(c,'.plugin-panel');return {escapeLeavesPanel:remains,closeWorked:true}})
    await observed(r,'SHELL-127',async()=>{await openSettings(c);await category(c,'plugins');await exists(c,'.plugin-pane');return {pane:true,tabs:await text(c,'.plugin-tabs')}})
    await observed(r,'SHELL-129',async()=>{await c.click('.plugin-tab:nth-child(1)');await sleep(150);return {builtin:await c.eval(`[...document.querySelectorAll('.plugin-compact-item .plugin-kind')].map(e=>e.textContent)`),deleteButtons:await c.eval(`document.querySelectorAll('.plugin-compact-item button').length`)}})
    await observed(r,'SHELL-130',async()=>{await c.textClick('已安装');return {empty:await text(c,'.plugin-empty-state'),installAction:await text(c,'.plugin-action-title')}})
    await observed(r,'SHELL-137',async()=>({developmentButtonAbsent:!(await c.exists('.plugin-action-card-dev')),ghostPresent:await c.exists('.plugin-action-card-ghost'),tabs:await text(c,'.plugin-tabs')}))
    await observed(r,'SHELL-146',async()=>({marketText:await text(c,'.plugin-market-shelf'),buttons:await c.eval(`document.querySelectorAll('.plugin-market-shelf button').length`)}))
    // Synthetic on-disk registration prepares lists without bypassing the native install UX.
    const pluginRoot=path.join(app.sceneDir,'profile','plugins'), installed=path.join(pluginRoot,'installed','synthetic-installed__1.0.0'), dev=path.join(app.sceneDir,'synthetic-development')
    const renderer=`export default {render(){return window.__CONSTELLA_PLUGIN_API__.vue.h('div','合成开发插件')}}`
    const manifest=(id,kind,api=1)=>({id,name:id,version:'1.0.0',author:'Synthetic fixture',description:'合成目录记录，仅测试交互按钮',engine:{pluginApi:api,constella:'>=1.0.0'},permissions:['network.fetch'],nodes:[{kind,label:'合成节点',description:'仅合成记录',renderer:'renderer.js'}]})
    write(path.join(installed,'manifest.json'),manifest('synthetic-installed','synthetic-installed'));write(path.join(installed,'renderer.js'),renderer);write(path.join(installed,'installation.json'),{installedAt:new Date().toISOString(),enabled:false,source:'directory',installDir:installed})
    write(path.join(dev,'manifest.json'),manifest('synthetic-development','synthetic-development'));write(path.join(dev,'renderer.js'),renderer);write(path.join(pluginRoot,'development.json'),[{id:'synthetic-development',sourcePath:dev,enabled:false,addedAt:new Date().toISOString()}])
    const incompatible=path.join(pluginRoot,'installed','synthetic-incompatible__1.0.0');write(path.join(incompatible,'manifest.json'),manifest('synthetic-incompatible','synthetic-incompatible',999));write(path.join(incompatible,'installation.json'),{installedAt:new Date().toISOString(),enabled:true,source:'directory',installDir:incompatible})
    await observed(r,'SHELL-128',async()=>{await c.click('.plugin-refresh-btn');await until(async()=>(await c.text()).includes('synthetic-installed'),'fixture refresh');return {catalogReadFromIsolatedProfile:true,installedCards:await c.eval(`document.querySelectorAll('.plugin-list .plugin-card').length`)}},'准备：向本次隔离profile写入合成已安装/开发登记fixture，不代表经过系统安装/信任入口。刷新使用可信点击。')
    await observed(r,'SHELL-135',async()=>{const selector='.plugin-list .plugin-card:nth-child(1) input';let i=await c.eval(`[...document.querySelectorAll('.plugin-card')].findIndex(e=>e.textContent.includes('synthetic-installed'))`);const s=`.plugin-list .plugin-card:nth-child(${i+1}) input`;await c.click(`.plugin-list .plugin-card:nth-child(${i+1}) .plugin-toggle`);await sleep(400);const on=await prop(c,s,'checked');await c.click(`.plugin-list .plugin-card:nth-child(${i+1}) .plugin-toggle`);await sleep(300);return {enabled:on,disabled:!(await prop(c,s,'checked'))}},'只对隔离磁盘fixture操作真实UI启停；未执行原生导入。')
    await observed(r,'SHELL-144',async()=>{const v=await c.eval(`[...document.querySelectorAll('.plugin-card')].filter(e=>e.textContent.includes('synthetic-incompatible')).map(e=>({message:e.textContent,disabled:e.querySelector('input').disabled}))`);check(v[0]?.disabled,'incompatible toggle not disabled');return v},'不兼容状态由隔离磁盘fixture准备；未覆盖kind冲突/模块错误全部分支。')
    await category(c,'developer');await c.click('#settings-section-developer .setting-item:nth-child(2) .toggle-switch');await category(c,'plugins');await exists(c,'.plugin-pane')
    await observed(r,'SHELL-139',async()=>{await c.click('.plugin-tab:nth-child(3)');return {developmentText:await text(c,'.plugin-development-card'),loadButtonVisible:await c.exists('.plugin-action-card-dev')}},'开发记录为隔离磁盘fixture，并非native目录选择器成功。')
    await observed(r,'SHELL-140',async()=>{await c.click('.plugin-development-card .plugin-toggle');await sleep(400);const on=await prop(c,'.plugin-development-card input','checked');await c.click('.plugin-development-card .plugin-toggle');await sleep(300);return {enabled:on,disabled:!(await prop(c,'.plugin-development-card input','checked'))}})
    await observed(r,'SHELL-142',async()=>{await c.click('.plugin-development-card .plugin-toggle');await sleep(350);write(path.join(dev,'renderer.js'),renderer+'\n// synthetic watched change '+Date.now());await sleep(1000);return {watchToast:await c.text(),fileChangePrepared:true}},'只修改本轮合成开发插件fixture触发真实main watcher；观察有无toast，不把未出现当成功。')
    await diagnosticFlow(app,r)
    await observed(r,'SHELL-147',async()=>{await category(c,'general');await c.select('#settings-section-general select','en-US');await category(c,'plugins');const english=await text(c,'.plugin-tabs');await category(c,'general');await c.select('#settings-section-general select','zh-CN');await category(c,'plugins');return {englishTabs:english,chineseTabs:await text(c,'.plugin-tabs')}},'覆盖locale与卸载后重新挂载；未宣称主进程watcher由面板关闭清理。',{input:'Trusted pointer + controlled DOM select change/input'})
    for(const [id,reason] of [['SHELL-132','native包文件picker与取消需要OS工具；本轮未点击，合成磁盘fixture不代表安装流程通过。'],['SHELL-133','native信任警告和安装/取消需OS工具；当前fixture登记不等于信任确认。'],['SHELL-134','原生导入前提无法操作；仅不兼容列表fixture在144执行，未冒称损坏压缩包/非Windows安装通过。'],['SHELL-136','删除已安装按钮会触发系统confirm；缺原生工具，本轮未使用重写confirm。'],['SHELL-138','native开发目录picker和信任确认无法操作；139–143只使用明确标记的隔离磁盘fixture。'],['SHELL-141','开发移除系统confirm缺原生工具；没有以直接IPC删除冒充UI按钮。'],['SHELL-145','启停已覆盖finally解除busy；请求中所有禁用分支和取消picker需原生对话框/受控延迟，未逐分支执行。']])await blocked(r,id,reason)
    await closeSettings(c)
}) }

async function remaining() {
    // Inventory only: never launch an App, take a placeholder screenshot or label
    // an executable but unrecorded scenario as blocked. Source records remain intact.
    const evidence=new Map(),otherEvidence=new Map(),sources=[]
    for(const name of fs.readdirSync(path.join(deliver,'records')).filter(n=>n.endsWith('.json'))){
        const relative='records/'+name,j=JSON.parse(fs.readFileSync(path.join(deliver,relative),'utf8'))
        if(!Array.isArray(j.entries))continue
        sources.push(relative)
        for(const e of j.entries){const target=rows.has(e.id)?evidence:otherEvidence,list=target.get(e.id)||[];list.push({record:relative,status:e.status,image:e.image,issueCategory:e.issueCategory});target.set(e.id,list)}
    }
    const webAliases={'SHELL-037':'WEB-001','SHELL-131':'WEB-008'}
    const nativeIds=new Set(['SHELL-015','SHELL-016','SHELL-017','SHELL-018','SHELL-019','SHELL-020','SHELL-021','SHELL-024','SHELL-111','SHELL-118','SHELL-132','SHELL-133','SHELL-134','SHELL-136','SHELL-138','SHELL-141','SHELL-149','SHELL-150','SHELL-162'])
    const unimplemented=new Set(['SHELL-013','SHELL-163'])
    const entries=[...rows].map(([id,row])=>{
        const records=evidence.get(id)||[],webId=webAliases[id],webSource=(otherEvidence.get(webId)||[]).find(e=>e.record==='records/web.json'&&e.status==='observed'),webRecord=webSource?{...webSource,id:webId}:undefined
        const observed=records.some(e=>e.status==='observed')||Boolean(webRecord)
        const status=observed?'recorded-scope-only':records.some(e=>e.status==='issue')?'issue-needs-review':unimplemented.has(id)?'source-unimplemented':nativeIds.has(id)?'native-boundary':'pending-execution'
        return {id,title:row.title,status,records,...(webRecord?{webRecord}:{}),coverage:'Index of evidence only; catalog subbranches still require review. No new GUI execution occurred.'}
    })
    const output=path.join(deliver,'shell-evidence-index.json')
    write(output,{generatedAt:new Date().toISOString(),scope:'Read-only artifact inventory; no App launch, recording or implied pass.',sources,entries})
    console.log('Wrote '+output+'; pending executable IDs: '+entries.filter(e=>e.status==='pending-execution').map(e=>e.id).join(', '))
}

;(async()=>{ const selected=process.argv[2];if(!selected||selected==='core')await core();if(!selected||selected==='settings')await settings();if(!selected||selected==='update')await aboutUpdate();if(!selected||selected==='plugins')await plugins();if(selected==='diagnostics')await diagnostics();if(!selected||selected==='remaining')await remaining();process.exit(0) })().catch(e=>{console.error(e.stack);process.exit(1)})
