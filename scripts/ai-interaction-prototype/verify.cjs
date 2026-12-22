const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
    inspectFace,
    inspectHover,
    inspectOrbTheme,
    captureOrb,
    captureFaceMotion,
} = require('./visual-checks.cjs');
const { pathToFileURL } = require('node:url');
const { inspectSurfaceMotion } = require('./motion-checks.cjs');
const { connect, until, port, sleep } = require('../test-support/app-harness.cjs');
const { temporaryDirectory, spawnTestProcess, stop } = require('../test-support/test-runtime.cjs');

async function verify({ serve, review, root }) {
    const evidence = path.join(root, '.cache/ai-interaction-prototype/browser', String(Date.now()));
    fs.mkdirSync(evidence, { recursive: true });
    const output = fs.openSync(path.join(evidence, 'runtime.log'), 'w');
    const blockedFile = path.join(evidence, 'blocked-network.jsonl');
    let instance, electron, client;
    const results = [];
    const visualEvidence = { hover: [] };
    const record = (scenario, detail = {}) => {
        results.push({ scenario, passed: true, ...detail });
        console.log(JSON.stringify(results.at(-1)));
    };
    try {
        const dev = process.argv.includes('--dev');
        if (dev) instance = await serve();
        const url = dev ? instance.url : pathToFileURL(path.join(review, 'index.html')).href;
        const debugPort = await port();
        const mainFile = path.join(temporaryDirectory('ai-interaction-electron'), 'main.cjs');
        const allowedHost = instance ? new URL(instance.url).host : '';
        fs.writeFileSync(
            mainFile,
            [
                "const {app,BrowserWindow}=require('electron'); const fs=require('node:fs');",
                'app.enableSandbox();app.disableHardwareAcceleration();app.commandLine.appendSwitch("disable-features","CalculateNativeWinOcclusion");',
                'app.whenReady().then(()=>{const window=new BrowserWindow({show:true,width:1440,height:1000,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});',
                "window.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(details,respond)=>{",
                'if(new URL(details.url).host===' +
                    JSON.stringify(allowedHost) +
                    ')return respond({});',
                'fs.appendFileSync(' +
                    JSON.stringify(blockedFile) +
                    ',JSON.stringify({host:new URL(details.url).host,path:new URL(details.url).pathname})+"\\n");respond({cancel:true});});',
                'window.loadURL(' + JSON.stringify(url) + ')});',
                "app.on('window-all-closed',()=>app.quit());",
            ].join(''),
        );
        const environment = { ...process.env };
        delete environment.ELECTRON_RUN_AS_NODE;
        electron = spawnTestProcess(
            require('electron'),
            [
                mainFile,
                '--user-data-dir=' + temporaryDirectory('ai-interaction-profile'),
                '--remote-debugging-port=' + debugPort,
                '--remote-debugging-address=127.0.0.1',
                '--no-first-run',
                '--disable-background-networking',
            ],
            {
                cwd: root,
                env: environment,
                windowsHide: true,
                stdio: ['ignore', output, output],
            },
        );
        client = await connect(debugPort, 'index.html');
        client.on('Runtime.exceptionThrown', (event) => {
            fs.appendFileSync(
                path.join(evidence, 'exceptions.jsonl'),
                JSON.stringify(event.exceptionDetails) + '\n',
            );
        });
        const settleUi = () =>
            client.eval(
                `new Promise((resolve, reject) => {
                    const started = performance.now();
                    let stableFrames = 0;
                    const inspect = () => {
                        const animations = document.getAnimations().filter(animation =>
                            animation.effect?.getComputedTiming().iterations !== Infinity &&
                            animation.playState !== 'finished' && animation.playState !== 'idle');
                        window.prototypeAnimationWait = { animations, phase: animations.length ? 'animations' : 'frames' };
                        stableFrames = animations.length ? 0 : stableFrames + 1;
                        if (stableFrames >= 2) {
                            window.prototypeAnimationWait.phase = 'settled';
                            resolve();
                        } else if (performance.now() - started > 5000) {
                            reject(new Error('UI animations did not settle within 5 seconds'));
                        } else requestAnimationFrame(inspect);
                    };
                    requestAnimationFrame(inspect);
                })`,
            );
        client.exists = (selector) =>
            client.eval(
                '(() => { const e = document.querySelector(' +
                    JSON.stringify(selector) +
                    '); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden"; })()',
            );
        const click = client.click.bind(client);
        client.click = async (...args) => {
            await settleUi();
            await click(...args);
            await settleUi();
        };
        const capture = client.shot.bind(client);
        client.shot = async (filename) => {
            await client.call('Page.bringToFront');
            await settleUi();
            try {
                await capture(filename);
            } catch (error) {
                if (!error.message.includes('CDP timeout')) throw error;
                await capture(filename);
            }
        };
        await client.size(1440, 1000);
        await until(
            () => client.eval('window.constellaPrototype?.ready'),
            'prototype room ready',
            60000,
        );
        assert.deepEqual(await client.eval('constellaPrototype.room()'), {
            nodes: 9,
            edges: 6,
        });
        assert.equal((await client.eval('constellaPrototype.sources()')).length, 5);
        assert.equal(
            await client.eval(
                'getComputedStyle(document.querySelector(".prototype-assistant-bubble .assistant-face-eyes")).animationName.startsWith("constella-face-blink")',
            ),
            true,
        );
        await client.call('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        });
        assert.equal(
            await client.eval(
                'getComputedStyle(document.querySelector(".prototype-assistant-bubble .assistant-face-eyes")).animationName',
            ),
            'none',
        );
        await client.call('Emulation.setEmulatedMedia', { features: [] });
        visualEvidence.face = await inspectFace(client);
        visualEvidence.darkOrb = await inspectOrbTheme(client, 'dark');
        await captureOrb(client, path.join(evidence, 'assistant-orb-dark.png'));
        visualEvidence.motion = [
            ...(process.argv.includes('--motion-only')
                ? []
                : [await captureFaceMotion(client, evidence, 'dark')]),
        ];
        visualEvidence.surfaces = await inspectSurfaceMotion(client, evidence, settleUi, 'dark');
        record('surface-transitions', {
            anchoredExpansion: ['assistant', 'room-chat', 'properties'],
            reversible: true,
            singleAssistantFace: true,
            reducedMotion: true,
        });
        if (process.argv.includes('--motion-only')) {
            fs.writeFileSync(
                path.join(evidence, 'motion-result.json'),
                JSON.stringify(visualEvidence, null, 2),
            );
            console.log(JSON.stringify({ passed: true, evidence, motionOnly: true }));
            return;
        }
        await client.click('.prototype-assistant-bubble');
        visualEvidence.hover.push(
            await inspectHover(client, '.prototype-host', settleUi, 'room-dark'),
        );
        record('source-room', {
            actualCanvasView: true,
            nodes: 9,
            edges: 6,
            collectedSources: 5,
            offlineHtml: !dev,
            animatedFace: true,
            originalSvgFace: true,
            independentEyesNoseMouth: true,
            pointerFollowing: true,
            circularOrb: true,
            reducedMotion: true,
        });
        await sleep(400);
        await client.shot(path.join(evidence, 'room-dark.png'));
        await client.eval('constellaPrototype.setSettings(true)');
        await until(() => client.exists('.provider-model-row'), 'provider settings');
        assert.equal(
            await client.eval(
                'getComputedStyle(document.querySelector(".prototype-providers")).fontSize === getComputedStyle(document.querySelector(".settings-panel")).fontSize',
            ),
            true,
        );
        assert.equal(
            await client.eval(
                'getComputedStyle(document.querySelector(".prototype-providers")).getPropertyValue("--p-accent").trim() === getComputedStyle(document.querySelector(".settings-panel")).getPropertyValue("--accent-primary").trim()',
            ),
            true,
        );
        await client.shot(path.join(evidence, 'providers-dark.png'));
        visualEvidence.hover.push(
            await inspectHover(client, '.settings-panel', settleUi, 'providers-dark'),
        );
        await client.fill('[aria-label="搜索模型"]', 'private-deployment');
        assert.equal(
            await client.eval('document.querySelectorAll(".provider-model-row").length'),
            1,
        );
        await client.click('.provider-model-more summary');
        await client.textClick('按手填 ID 使用');
        assert.equal(
            await client.eval(
                'constellaPrototype.providerDemo.providers[0].models.find(model => model.id === "private-deployment").status',
            ),
            'untested',
        );
        await client.fill('[aria-label="搜索模型"]', '');
        await client.click('[aria-label="手动添加模型"]');
        await client.fill('[aria-label="准确模型 ID"]', 'review-model');
        await client.textClick('加入模型');
        await client.click('[aria-label="设为默认 review-model"]');
        assert.equal(await client.eval('constellaPrototype.state().model'), 'magpie/review-model');
        await client.eval('constellaPrototype.setCatalogState("offline")');
        await until(() => client.exists('.provider-state-notice'), 'catalog offline notice');
        await client.eval('constellaPrototype.setSettings(false)');
        assert.equal(
            await client.eval(
                'document.querySelector(".assistant-composer-tools select").selectedOptions[0].disabled',
            ),
            false,
        );
        await client.eval('constellaPrototype.setCatalogState("unauthorized")');
        await until(
            () =>
                client.eval(
                    'document.querySelector(".assistant-composer-tools select").selectedOptions[0].disabled',
                ),
            'authentication block',
        );
        await client.eval(
            'constellaPrototype.setCatalogState("ready"); constellaPrototype.setSettings(true)',
        );
        await until(
            () => client.exists('[data-prototype-model="review-model"]'),
            'provider reopen model',
        );
        assert.equal(
            await client.eval(
                'document.querySelector("[data-prototype-model=review-model] input").checked',
            ),
            true,
        );
        assert.equal(
            await client.eval(
                'document.querySelector("[data-prototype-model=review-model] .model-default").getAttribute("aria-pressed")',
            ),
            'true',
        );
        await client.click('[data-prototype-model="review-model"] .provider-model-more summary');
        await client.click('[data-prototype-model="review-model"] .p-menu button:nth-child(2)');
        await client.fill('.provider-mini-dialog input[type="number"]', '4096');
        await client.textClick('完成');
        assert.equal(
            await client.eval(
                'constellaPrototype.providerDemo.providers[0].models.find(model => model.id === "review-model").parameters.maxTokens',
            ),
            4096,
        );
        await client.click('[data-prototype-model="review-model"] .provider-model-more summary');
        await client.click('[data-prototype-model="review-model"] .p-menu button:first-child');
        await client.textClick('发送测试');
        await until(
            () =>
                client.eval(
                    'constellaPrototype.providerDemo.providers[0].models.find(model => model.id === "review-model").status === "passed"',
                ),
            'simulated model test',
        );
        await client.eval('constellaPrototype.setCatalogState("unauthorized")');
        await client.click('[aria-label="刷新模型目录"]');
        assert.equal(
            await client.eval('constellaPrototype.providerDemo.providers[0].catalogState'),
            'unauthorized',
        );
        assert.equal(
            await client.eval(
                'document.querySelector(".provider-connection-form input[type=password]").required',
            ),
            true,
        );
        await client.fill('.provider-connection-form input[type="password"]', 'synthetic-demo-key');
        await client.textClick('保存连接');
        assert.equal(
            await client.eval('constellaPrototype.providerDemo.providers[0].catalogState'),
            'ready',
        );
        record('provider-workflow', {
            search: true,
            sameIdManualOverride: true,
            newId: true,
            defaultReopen: true,
            parameters: true,
            syntheticTest: true,
            catalogOfflineSelectable: true,
            authenticationBlocked: true,
            credentialRefreshRequired: true,
            sharedSettingsTypography: true,
            sharedSettingsAccent: true,
        });
        await client.eval('constellaPrototype.setSettings(false)');
        await until(
            async () => !(await client.exists('.settings-overlay')),
            'settings close transition',
        );
        await client.fill('.assistant-input', '保留这份输入');
        await client.click('.collapse-btn-standalone');
        await until(
            () => client.eval('constellaPrototype.state().owner === "right-panel"'),
            'right panel owns space',
        );
        assert.equal(await client.exists('.prototype-assistant'), false);
        await client.click('.prototype-assistant-bubble');
        await until(
            () => client.eval('constellaPrototype.state().owner === "assistant"'),
            'assistant owns space',
        );
        assert.equal(
            await client.eval('document.querySelector(".assistant-input").value'),
            '保留这份输入',
        );
        assert.equal((await client.eval('constellaPrototype.sources()')).length, 5);
        record('right-panel-exclusion', { draftAndSourcesPreserved: true });
        const originalZoom = await client.eval(
            'parseFloat(document.querySelector(".prototype-zoom-pill > span").textContent)',
        );
        await client.click('[aria-label="放大画布"]');
        await until(
            () =>
                client.eval(
                    'parseFloat(document.querySelector(".prototype-zoom-pill > span").textContent) > ' +
                        originalZoom,
                ),
            'zoom capsule changes native canvas',
        );
        await client.click('[aria-label="缩小画布"]');
        await client.click('.prototype-zoom-pill [aria-label="适应窗口"]');
        await client.click('.prototype-room-chat');
        await until(() => client.exists('.chat-panel'), 'native room chat open');
        await client.click('.chat-panel .close-btn');
        await until(async () => !(await client.exists('.chat-panel')), 'native room chat close');
        await client.click('[aria-label="隐藏审查工具，按 F2 恢复"]');
        assert.equal(await client.exists('.prototype-review-controls'), false);
        await client.call('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'F2',
            code: 'F2',
            windowsVirtualKeyCode: 113,
        });
        await client.call('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'F2',
            code: 'F2',
            windowsVirtualKeyCode: 113,
        });
        await until(
            () => client.exists('.prototype-review-controls'),
            'review controls F2 restore',
        );
        record('room-capsules', {
            nativeZoom: true,
            nativeFitView: true,
            nativeRoomChat: true,
            reviewControlsHideRestore: true,
        });

        await client.eval('constellaPrototype.openEditor("ai-demo-03-feedback")');
        await until(() => client.exists('.text-next-textarea'), 'actual Text editor');
        const textSelection = await client.eval(
            '(()=>{const textarea=document.querySelector(".text-next-textarea");const start=textarea.value.indexOf("生成结果需要");const end=start+"生成结果需要先供我检查和修改".length;textarea.focus();textarea.setSelectionRange(start,end);textarea.dispatchEvent(new Event("select",{bubbles:true}));return {start,end,text:textarea.value.slice(start,end)}})()',
        );
        await until(
            () =>
                client.eval(
                    'constellaPrototype.sources()[0]?.range?.start === ' + textSelection.start,
                ),
            'Text selection attachment',
        );
        await client.click('.assistant-input');
        assert.equal(
            (await client.eval('constellaPrototype.sources()'))[0].text,
            textSelection.text,
        );
        await client.shot(path.join(evidence, 'text-selection.png'));
        const originalText = await client.eval('constellaPrototype.sources()[0].document');
        await client.eval(
            'constellaPrototype.changeSource("ai-demo-03-feedback",' +
                JSON.stringify(originalText + '\n原文已更新') +
                ')',
        );
        await until(
            () => client.eval('constellaPrototype.state().sources[0].stale'),
            'stale selected range',
        );
        await client.click('.assistant-context-chip');
        await client.textClick('更新材料快照');
        assert.equal(
            (await client.eval('constellaPrototype.sources()'))[0].text,
            textSelection.text,
        );
        assert.equal(await client.eval('constellaPrototype.state().sources[0].stale'), true);
        assert.match(await client.eval('constellaPrototype.conversation().warning'), /重新选取/);
        await client.click('[aria-label="关闭材料"]');
        await client.click('.text-next-close');
        await until(
            async () => !(await client.exists('.text-next-textarea')),
            'Text editor closed',
        );
        await client.eval(
            'constellaPrototype.changeSource("ai-demo-03-feedback",' +
                JSON.stringify(originalText) +
                ')',
        );
        record('text-context', {
            actualEditor: true,
            selectedCharacters: textSelection.text.length,
            preservedOnBlur: true,
            staleRangeRequiresReselection: true,
        });

        await client.eval('constellaPrototype.openEditor("ai-demo-04-constraints")');
        await until(
            () =>
                client.exists(
                    '.mu-editor [contenteditable="true"], .mu-editor[contenteditable="true"]',
                ),
            'actual Muya editor',
            40000,
        );
        await sleep(300);
        const markdownSelection = await client.eval(
            '(()=>{const host=document.querySelector(".mu-editor");const walker=document.createTreeWalker(host,NodeFilter.SHOW_TEXT);let node;while(node=walker.nextNode()){const offset=node.textContent.indexOf("开始日期待定");if(offset>=0){const range=document.createRange();range.setStart(node,offset);range.setEnd(node,offset+6);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event("selectionchange"));return selection.toString()}}throw Error("No source text in Muya")})()',
        );
        await until(
            () =>
                client.eval(
                    'constellaPrototype.sources()[0]?.range && constellaPrototype.sources()[0].text.includes(' +
                        JSON.stringify(markdownSelection) +
                        ')',
                ),
            'Muya source offset mapping',
        );
        await client.click('.assistant-input');
        assert.equal(
            (await client.eval('constellaPrototype.sources()'))[0].text,
            markdownSelection,
        );
        await client.shot(path.join(evidence, 'markdown-selection.png'));
        await client.click('.md-next-close');
        await until(async () => !(await client.exists('.md-next-dialog')), 'Muya closed');
        record('markdown-context', {
            actualMuya: true,
            selectedText: markdownSelection,
            preservedOnBlur: true,
        });

        await client.textClick('跟随选择');
        await client.eval(
            'constellaPrototype.selectNodes(["ai-demo-01-brief","ai-demo-02-goals","ai-demo-03-feedback","ai-demo-04-constraints","ai-demo-05-decisions"])',
        );
        await until(
            () => client.eval('constellaPrototype.sources().length === 5'),
            'five selected sources restored',
        );
        await client.click('[aria-label="选择快捷指令"]');
        await client.textClick('整理实施方案');
        await client.click('.assistant-composer-note button');
        const preview = await client.eval(
            'JSON.parse(document.querySelector(".prototype-request-json pre").textContent)',
        );
        assert.equal(preview.messages[0].content.materials.length, 5);
        assert.equal(preview.messages[0].content.relations.length, 5);
        assert.equal(JSON.stringify(preview).includes('BOUNDARY_ONLY_7319'), false);
        await client.click('[aria-label="关闭材料"]');
        await client.click('[aria-label="发送消息"]');
        await until(() => client.exists('[aria-label="停止生成"]'), 'streaming reply');
        assert.equal(
            await client.eval(
                'getComputedStyle(document.querySelector(".prototype-assistant .assistant-face.thinking .assistant-face-rig")).animationName.startsWith("constella-face-think")',
            ),
            true,
        );
        await captureOrb(
            client,
            path.join(evidence, 'assistant-thinking.png'),
            '.assistant-title .assistant-face',
        );
        await client.click('[aria-label="停止生成"]');
        await until(
            () =>
                client.eval(
                    'constellaPrototype.conversation().messages.at(-1).phase === "stopped"',
                ),
            'stream stop',
        );
        await client.fill('.assistant-input', '请继续整理这份方案');
        await client.click('[aria-label="发送消息"]');
        await until(
            () => client.eval('constellaPrototype.conversation().messages.at(-1).phase === "done"'),
            'stream complete',
        );
        await client.eval(
            'document.querySelectorAll(".assistant-response-actions button")[3].click()',
        );
        await client.fill('.assistant-review-editor', '人工审阅后的方案\n预算待确认，日期待确认。');
        await client.textClick('完成编辑');
        await client.eval(
            '[...document.querySelectorAll(".assistant-adoption button")].filter(button=>button.textContent.includes("挂为子节点")).at(-1).click()',
        );
        await client.textClick('确认创建');
        await until(
            () =>
                client.eval(
                    'constellaPrototype.room().nodes === 10 && constellaPrototype.room().edges === 7',
                ),
            'child adopted',
        );
        await client.eval('constellaPrototype.undo()');
        await until(
            () =>
                client.eval(
                    'constellaPrototype.room().nodes === 9 && constellaPrototype.room().edges === 6',
                ),
            'atomic adoption undo',
        );
        await client.eval('constellaPrototype.redo()');
        await until(
            () =>
                client.eval(
                    'constellaPrototype.room().nodes === 10 && constellaPrototype.room().edges === 7',
                ),
            'atomic adoption redo',
        );
        await client.shot(path.join(evidence, 'room-review.png'));
        record('review-adoption', {
            previewSources: 5,
            previewRelations: 5,
            boundaryExcluded: true,
            stopRetained: true,
            edited: true,
            childAdopted: true,
            atomicUndoRedo: true,
            inMemoryYDoc: true,
        });

        await client.fill('.assistant-input', '后台生成演示');
        await client.click('[aria-label="发送消息"]');
        await client.eval('constellaPrototype.switchRoom("prototype-beta")');
        await until(
            () => client.exists('.prototype-background-notice'),
            'background completion',
            20000,
        );
        await client.click('.prototype-background-notice');
        await until(
            () => client.eval('constellaPrototype.state().room === "prototype-alpha"'),
            'background return',
        );
        await until(
            () => client.exists('.prototype-assistant'),
            'background result opens assistant',
        );
        assert.equal(
            await client.eval('constellaPrototype.conversation().messages.at(-1).phase'),
            'done',
        );
        await client.click('[aria-label="查看任务历史"]');
        assert.equal(
            await client.eval('document.querySelectorAll(".assistant-history-row").length'),
            3,
        );
        await client.click('[aria-label="关闭历史"]');
        await client.fill('.assistant-input', 'Alpha 房间独立输入');
        await client.eval(
            '(()=>{const list=document.querySelector(".assistant-messages");list.scrollTop=90;list.dispatchEvent(new Event("scroll"))})()',
        );
        assert.equal(await client.eval('constellaPrototype.conversation().scrollTop'), 90);
        await client.click('[aria-label="收起助手"]');
        await client.click('.prototype-assistant-bubble');
        await until(
            () => client.eval('document.querySelector(".assistant-messages").scrollTop === 90'),
            'collapsed assistant scroll restored',
        );
        await client.eval('constellaPrototype.switchRoom("prototype-beta")');
        await until(
            () => client.eval('constellaPrototype.state().room === "prototype-beta"'),
            'independent beta draft',
        );
        assert.equal(await client.exists('.prototype-assistant'), true);
        assert.equal(await client.eval('document.querySelector(".assistant-input").value'), '');
        await client.fill('.assistant-input', 'Beta 房间独立输入');
        await client.eval('constellaPrototype.switchRoom("prototype-alpha")');
        await until(
            () =>
                client.eval(
                    'document.querySelector(".assistant-input").value === "Alpha 房间独立输入"',
                ),
            'alpha draft restored',
        );
        await until(
            () => client.eval('document.querySelector(".assistant-messages").scrollTop === 90'),
            'room scroll restored',
        );
        record('history-background', {
            perRoomDrafts: true,
            scrollRestored: true,
            completionNotice: true,
            historyItems: 3,
        });

        for (const variant of ['floating', 'docked', 'bottom']) {
            await client.size(1440, 1000);
            await client.eval('constellaPrototype.setVariant(' + JSON.stringify(variant) + ')');
            await sleep(120);
            await client.shot(path.join(evidence, 'room-' + variant + '.png'));
            for (const width of [1440, 1024, 768, 480]) {
                await client.size(width, 900);
                await settleUi();
                const bounds = await client.rect('.prototype-assistant');
                const orb = await client.rect('.prototype-assistant-bubble');
                assert(
                    Math.abs(orb.width - orb.height) < 0.5,
                    variant + ' orb stays circular at ' + width,
                );
                assert.ok(
                    bounds.left >= 0 &&
                        bounds.left + bounds.width <= width &&
                        bounds.top >= 0 &&
                        bounds.top + bounds.height <= 901,
                    variant + ' fits width ' + width,
                );
                assert.equal(
                    await client.eval(
                        `Array.from(document.querySelectorAll('.assistant-heading-actions button, .collapse-btn-standalone, .prototype-assistant-bubble')).filter(button => getComputedStyle(button).visibility !== 'hidden').every(button => { const r = button.getBoundingClientRect(); return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })`,
                    ),
                    true,
                    variant + ' header and panel controls are unobstructed at ' + width,
                );
            }
        }
        visualEvidence.hover.push(
            await inspectHover(client, '.prototype-host', settleUi, 'room-narrow'),
        );
        await client.shot(path.join(evidence, 'room-narrow.png'));
        await client.click('[aria-label="收起助手"]');
        visualEvidence.narrowSurfaces = [];
        for (const variant of ['floating', 'docked', 'bottom']) {
            await client.eval('constellaPrototype.setVariant(' + JSON.stringify(variant) + ')');
            visualEvidence.narrowSurfaces.push(
                await inspectSurfaceMotion(client, evidence, settleUi, 'dark', {
                    label: 'narrow-' + variant,
                    captureFrames: false,
                }),
            );
        }
        await client.click('.prototype-assistant-bubble');
        await client.eval('constellaPrototype.setSettings(true)');
        await until(() => client.exists('.provider-model-row'), 'narrow provider settings');
        const providerBounds = await client.rect('.prototype-providers');
        assert.ok(providerBounds.left >= 0 && providerBounds.left + providerBounds.width <= 481);
        await client.shot(path.join(evidence, 'providers-narrow.png'));
        visualEvidence.hover.push(
            await inspectHover(client, '.settings-panel', settleUi, 'providers-narrow'),
        );
        await client.size(1440, 1000);
        await client.eval('constellaPrototype.setSettings(false)');
        await client.textClick('明暗');
        await client.eval('constellaPrototype.setVariant("floating")');
        await client.shot(path.join(evidence, 'room-light.png'));
        visualEvidence.hover.push(
            await inspectHover(client, '.prototype-host', settleUi, 'room-light'),
        );
        await client.click('[aria-label="收起助手"]');
        await captureOrb(client, path.join(evidence, 'assistant-orb-light.png'));
        visualEvidence.lightOrb = await inspectOrbTheme(client, 'light');
        visualEvidence.motion.push(await captureFaceMotion(client, evidence, 'light'));
        for (const property of ['color', 'background', 'border', 'shadow']) {
            assert.notEqual(
                visualEvidence.darkOrb[property],
                visualEvidence.lightOrb[property],
                'Orb theme changes ' + property,
            );
        }
        visualEvidence.lightSurfaces = await inspectSurfaceMotion(
            client,
            evidence,
            settleUi,
            'light',
        );
        await client.click('.prototype-assistant-bubble');
        await client.eval('constellaPrototype.setSettings(true)');
        await until(() => client.exists('.provider-model-row'), 'light provider settings');
        await client.shot(path.join(evidence, 'providers-light.png'));
        visualEvidence.hover.push(
            await inspectHover(client, '.settings-panel', settleUi, 'providers-light'),
        );
        fs.writeFileSync(
            path.join(evidence, 'visual-regression.json'),
            JSON.stringify(visualEvidence, null, 2),
        );
        record('layout-variants', {
            variants: ['floating', 'docked', 'bottom'],
            viewportWidths: [1440, 1024, 768, 480],
            themes: ['dark', 'light'],
            unobstructedHeaderAndPanelControls: true,
            screenshotsAfterTransitions: true,
            stableButtonHover: true,
            hoveredControls: visualEvidence.hover.reduce((count, run) => count + run.checked, 0),
        });
        await sleep(200);
        assert.deepEqual(await client.eval('window.prototypeErrors'), []);
        assert.deepEqual(client.errors, []);
        const rejected = fs.existsSync(blockedFile)
            ? fs.readFileSync(blockedFile, 'utf8').trim().split('\n').filter(Boolean)
            : [];
        assert.equal(rejected.length, 0);
        const result = {
            passed: true,
            capturedAt: new Date().toISOString(),
            offlineHtml: !dev,
            externalNetworkRequests: 0,
            generationRequests: 0,
            paidRequests: 0,
            results,
        };
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(result, null, 2));
        console.log(
            JSON.stringify({
                passed: true,
                evidence,
                scenarios: results.length,
            }),
        );
    } catch (error) {
        fs.writeFileSync(path.join(evidence, 'failure.txt'), error.stack || String(error));
        if (client) {
            fs.writeFileSync(
                path.join(evidence, 'failure-animations.json'),
                JSON.stringify(
                    await client
                        .eval(
                            `({phase: window.prototypeAnimationWait?.phase,
                              waiting: window.prototypeAnimationWait?.animations.map(a => ({
                                state: a.playState, time: a.currentTime, pending: a.pending,
                                target: a.effect?.target?.outerHTML.slice(0,350),
                                connected: a.effect?.target?.isConnected, timing: a.effect?.getComputedTiming(),
                              })), current: document.getAnimations().map(a => ({
          target: a.effect?.target?.outerHTML.slice(0,350), state: a.playState,
          time: a.currentTime, rate: a.playbackRate, timing: a.effect?.getComputedTiming(),
          transition: a.transitionProperty, name: a.animationName,
        }))})`,
                        )
                        .catch(() => []),
                    null,
                    2,
                ),
            );
            fs.writeFileSync(
                path.join(evidence, 'failure-actions.json'),
                JSON.stringify(client.actions.slice(-32), null, 2),
            );
            fs.writeFileSync(
                path.join(evidence, 'page.txt'),
                await client.text().catch(() => 'Page unavailable'),
            );
            fs.writeFileSync(
                path.join(evidence, 'state.json'),
                JSON.stringify(
                    await client
                        .eval(
                            '({ ready: window.constellaPrototype?.ready, state: window.constellaPrototype?.state(), errors: window.prototypeErrors })',
                        )
                        .catch(() => null),
                    null,
                    2,
                ),
            );
            await client
                .call('Page.captureScreenshot', { format: 'png' })
                .then((image) => {
                    fs.writeFileSync(
                        path.join(evidence, 'failure.png'),
                        Buffer.from(image.data, 'base64'),
                    );
                })
                .catch(() => undefined);
        }
        console.error('Evidence ' + evidence);
        throw error;
    } finally {
        client?.close();
        stop(electron);
        await instance?.server.close();
        fs.closeSync(output);
    }
}

module.exports = { verify };
