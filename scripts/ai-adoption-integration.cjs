const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { connect, until, port, seedNodes } = require('./test-support/app-harness.cjs');
const { temporaryDirectory, spawnTestProcess, stop } = require('./test-support/test-runtime.cjs');
const decoding = require('lib0/decoding');

async function main() {
    const root = path.resolve(__dirname, '..');
    const fixturePath = process.argv[2] === '--room-fixture' ? process.argv[3] : null;
    assert(process.argv[2] !== '--room-fixture' || fixturePath, 'Provide a room fixture path');
    const roomFixture = fixturePath ? JSON.parse(fs.readFileSync(fixturePath, 'utf8')) : null;
    const scratch = temporaryDirectory('ai-adoption-integration');
    const evidence = path.join(root, '.cache/ai-adoption', String(Date.now()));
    fs.mkdirSync(evidence, { recursive: true });
    const log = fs.openSync(path.join(evidence, 'runtime.log'), 'w');
    const scenarios = [],
        clients = [],
        seeds = [],
        requests = [],
        responses = [],
        resourceRequests = [];
    const stream = { hold: false, body: 'Stage three generated result' };
    const event = (content, finish = null) =>
        'data: ' +
        JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: finish }] }) +
        '\n\n';
    const upstream = http.createServer((request, response) => {
        if (request.url.includes('/unsafe-resource')) {
            resourceRequests.push(request.url);
            response.end('');
            return;
        }
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
        if (request.method === 'OPTIONS') {
            response.writeHead(204);
            response.end();
            return;
        }
        assert.equal(request.headers.authorization, 'Bearer synthetic-stage-three-key');
        if (request.method === 'GET') {
            response.setHeader('Content-Type', 'application/json');
            response.end(
                JSON.stringify({
                    data: [
                        { id: 'stage-three-model', context_window: 32768, max_output_tokens: 2048 },
                    ],
                }),
            );
            return;
        }
        const chunks = [];
        request.on('data', (chunk) => chunks.push(chunk));
        request.on('end', () => {
            const body = Buffer.concat(chunks).toString();
            const observed = { body, closed: false, receivedAt: Date.now() };
            requests.push(observed);
            const output = JSON.stringify({ body: stream.body });
            response.writeHead(200, { 'Content-Type': 'text/event-stream' });
            response.write(event(output.slice(0, -2)));
            const finish = () => {
                if (!response.destroyed)
                    response.end(event(output.slice(-2), 'stop') + 'data: [DONE]\n\n');
            };
            response.on('close', () => {
                observed.closed = true;
                observed.closedAt = Date.now();
            });
            if (stream.hold) responses.push(finish);
            else finish();
        });
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamUrl = 'http://127.0.0.1:' + upstream.address().port + '/v1';
    const { createServer } = await import('vite');
    const { default: vue } = await import('@vitejs/plugin-vue');
    const renderer = await createServer({
        configFile: false,
        cacheDir: path.join(scratch, 'vite'),
        plugins: [
            vue(),
            {
                name: 'adoption-test-page',
                configureServer(instance) {
                    instance.middlewares.use('/__ai-adoption', (_request, response) => {
                        response.setHeader('Content-Type', 'text/html');
                        response.end('<!doctype html><html><body></body></html>');
                    });
                },
            },
        ],
        resolve: {
            alias: {
                '@': path.join(root, 'src'),
                '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts'),
            },
        },
        define: { __APP_VERSION__: JSON.stringify(require('../package.json').version) },
        optimizeDeps: { entries: ['scripts/ai-adoption-ui-cases.ts'] },
        server: {
            host: '127.0.0.1',
            port: await port(),
            strictPort: true,
            watch: null,
            hmr: false,
        },
    });
    let backend;
    try {
        await renderer.listen();
        const rendererOrigin = 'http://127.0.0.1:' + renderer.httpServer.address().port;
        const backendPort = await port(),
            backendOrigin = 'http://127.0.0.1:' + backendPort;
        const data = path.join(scratch, 'backend'),
            config = path.join(data, 'config');
        fs.mkdirSync(config, { recursive: true });
        fs.writeFileSync(
            path.join(config, 'default.yaml'),
            'database:\n  type: sqlite\n  sqlite:\n    filepath: ' +
                JSON.stringify(path.join(data, 'sqlite.db')) +
                '\nyjs:\n  persistence:\n    type: leveldb\n    leveldbPath: ' +
                JSON.stringify(path.join(data, 'yjs')) +
                '\n',
        );
        backend = spawnTestProcess(
            process.execPath,
            [path.resolve(root, '../server/dist/server.js')],
            {
                cwd: data,
                windowsHide: true,
                stdio: ['ignore', log, log],
                env: {
                    ...process.env,
                    PORT: String(backendPort),
                    CONSTELLA_CONFIG_DIR: config,
                    CONSTELLA_USER_CONFIG_DIR: data,
                    JWT_SECRET: crypto.randomBytes(48).toString('hex'),
                    CORS_ORIGIN: rendererOrigin,
                    LOG_LEVEL: 'warn',
                    RATE_LIMIT_MAX_REQUESTS: '5000',
                },
            },
        );
        await until(
            async () => {
                try {
                    return (await fetch(backendOrigin + '/health')).ok;
                } catch {
                    return false;
                }
            },
            'isolated real backend',
            40000,
        );
        async function api(method, route, body, token) {
            const response = await fetch(backendOrigin + '/api/v1' + route, {
                method,
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: 'Bearer ' + token } : {}),
                },
                body: body === undefined ? undefined : JSON.stringify(body),
            });
            const json = await response.json();
            assert(response.ok, method + ' ' + route + ' ' + response.status + ' ' + json.message);
            return json.data;
        }
        const account = async (role) => {
            const username = 'stage3_' + role;
            const result = await api('POST', '/auth/register', {
                username,
                email: username + '@example.test',
                password: 'Stage3-' + crypto.randomBytes(12).toString('hex'),
            });
            return { ...result, username };
        };
        const owner = await account('owner'),
            editor = await account('editor');
        async function createRoom(name) {
            const result = await api('POST', '/rooms', { name }, owner.access_token);
            return result.room;
        }
        const alpha = await createRoom('Stage three alpha'),
            beta = await createRoom('Stage three beta');
        await api(
            'POST',
            '/rooms/' + alpha.id + '/invite',
            { email: editor.user.email, role: 'editor' },
            owner.access_token,
        );
        await api(
            'POST',
            '/rooms/' + beta.id + '/invite',
            { email: editor.user.email, role: 'editor' },
            owner.access_token,
        );
        const seed = await seedNodes({ api, accounts: { owner }, room: alpha, backendPort }, [
            {
                id: 'first',
                x: 140,
                y: 170,
                content: { kind: 'text', data: 'Synthetic first source' },
            },
            {
                id: 'second',
                x: 430,
                y: 170,
                content: { kind: 'markdown', data: '# Synthetic second source\n' },
            },
            {
                id: 'card',
                x: 140,
                y: 390,
                content: {
                    kind: 'notice-card',
                    data: 'External notice excluded',
                    metadata: { title: 'Synthetic notice', tone: 'info' },
                },
            },
        ]);
        seeds.push(seed);
        const peerSeed = await seedNodes({ api, accounts: { owner }, room: beta, backendPort }, [
            { id: 'beta-source', content: { kind: 'text', data: 'Independent beta source' } },
        ]);
        seeds.push(peerSeed);
        const bootstrap = path.join(scratch, 'desktop');
        fs.mkdirSync(path.join(bootstrap, 'dist-electron'), { recursive: true });
        for (const filename of ['main.js', 'preload.js'])
            fs.copyFileSync(
                path.join(root, 'dist-electron', filename),
                path.join(bootstrap, 'dist-electron', filename),
            );
        fs.writeFileSync(
            path.join(bootstrap, 'package.json'),
            JSON.stringify({
                type: 'module',
                name: 'constella-adoption-tests',
                version: require('../package.json').version,
                main: 'bootstrap.mjs',
            }),
        );
        fs.writeFileSync(
            path.join(bootstrap, 'bootstrap.mjs'),
            [
                "import { app, dialog } from 'electron';",
                "dialog.showMessageBox=async(...args)=>{if(!/Notice Card Plugin/.test(args.at(-1)?.message||''))throw Error('Unexpected dialog');return {response:1}};",
                "app.disableHardwareAcceleration();app.once('browser-window-created',(_event,window)=>{window.setContentSize(1440,1000);window.webContents.setBackgroundThrottling(false);",
                'window.webContents.session.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*"]},(details,respond)=>{const target=new URL(details.url);respond({cancel:![' +
                    [rendererOrigin, backendOrigin, upstreamUrl]
                        .map((value) => JSON.stringify(new URL(value).host))
                        .join(',') +
                    '].includes(target.host)})});});',
                "await import('./dist-electron/main.js');",
            ].join(''),
        );
        async function client(label, identity) {
            const debugPort = await port();
            const environment = {
                ...process.env,
                SKIP_BACKEND: 'true',
                VITE_DEV_SERVER_URL: rendererOrigin + '/__ai-adoption',
                CONSTELLA_STARTUP_TEST: 'true',
                TEMP: scratch,
                TMP: scratch,
            };
            delete environment.ELECTRON_RUN_AS_NODE;
            delete environment.PSModulePath;
            const processHandle = spawnTestProcess(
                require('electron'),
                [
                    bootstrap,
                    '--user-data-dir=' + path.join(scratch, label),
                    '--remote-debugging-port=' + debugPort,
                    '--remote-debugging-address=127.0.0.1',
                    '--disable-background-timer-throttling',
                ],
                { env: environment, windowsHide: true, stdio: ['ignore', log, log] },
            );
            const c = await connect(debugPort, '/__ai-adoption');
            await c.size(1440, 1000);
            const item = {
                c,
                processHandle,
                call: (method, ...args) =>
                    c.eval(
                        'adoptionCases.' +
                            method +
                            '(' +
                            args.map((value) => JSON.stringify(value)).join(',') +
                            ')',
                    ),
            };
            clients.push(item);
            await c.eval(
                "import('/scripts/ai-adoption-ui-cases.ts').then(module=>window.adoptionCases=module)",
            );
            await until(
                () => c.eval('Boolean(window.adoptionCases)'),
                'real app cases loaded',
                60000,
            );
            const setup = await item.call('setup', backendOrigin, identity, alpha.id);
            assert.equal(setup.configuredModels, 0);
            return item;
        }
        const left = await client('left', owner),
            right = await client('right', editor);
        await left.call('configureModel', upstreamUrl);
        if (roomFixture) {
            const fixtureRoom = await createRoom(roomFixture.roomName);
            await left.call('navigate', fixtureRoom.id);
            await left.call('importJson', roomFixture);
            const imported = await left.call('graph');
            assert.equal(imported.nodes.length, roomFixture.nodes.length);
            assert.equal(imported.edges.length, roomFixture.edges.length);
            const sources = roomFixture.nodes.filter((node) => /^ai-demo-0[1-5]-/.test(node.id));
            assert.equal(sources.length, 5);
            const sourceIds = sources.map((source) => {
                const node = imported.nodes.find((item) => item.contentText === source.content.data);
                assert(node, 'The imported source must preserve its body');
                return node.id;
            });
            const instruction = '请根据所选材料整理一份试点实施方案，包含目标、范围、优先级、风险和待办。区分早期讨论与已确认决定，将未批准的预算、未确定的日期标为待确认，不要补造信息。';
            stream.body = '## 试点实施方案\n\n目标、范围与优先级依据所选材料核对。\n\n预算与具体日期待确认。\n\n风险与待办由人工审阅补充。';
            const task = await left.call('beginTask', sourceIds, 'markdown', instruction);
            assert.deepEqual(new Set(task.sources), new Set(sourceIds));
            const input = JSON.parse(JSON.parse(task.body).messages.find((message) => message.role === 'user').content);
            assert.equal(input.task, instruction);
            assert.equal(input.materials.length, 5);
            assert.equal(input.relations.length, 5);
            await left.call('confirm');
            await left.call('waitComplete');
            assert.equal(requests.length, 1);
            assert.equal(requests[0].body, task.body);
            const reviewedBody = stream.body + '\n\n人工审阅记录：预算及日期仍待确认。';
            await left.call('review', reviewedBody, sourceIds[0]);
            await left.call('adopt');
            await until(
                async () => (await left.call('state', fixtureRoom.id)).tasks.some(item => item.id === task.id && item.adoption?.status === 'confirmed'),
                'fixture adoption confirmed by the server',
            );
            const adopted = await left.call('graph');
            const result = adopted.nodes.find((node) => node.contentText === reviewedBody);
            assert(result);
            assert.equal(adopted.nodes.length, imported.nodes.length + 1);
            assert.equal(adopted.edges.length, imported.edges.length + 1);
            assert(adopted.edges.some((edge) => edge.sourceId === sourceIds[0] && edge.targetId === result.id));
            assert.deepEqual(result.content.metadata.ai.sources.map((source) => source.nodeId), task.sources);
            const sourceDetails = await left.call('showSources', result.id);
            assert(!sourceDetails.includes('已不可用'));
            assert.equal(await left.c.eval('document.querySelectorAll(".ai-source-details li").length'), 5);
            await left.call('undo');
            assert.equal((await left.call('graph')).nodes.length, imported.nodes.length);
            assert.equal((await left.call('graph')).edges.length, imported.edges.length);
            await left.call('redo');
            assert.equal((await left.call('graph')).nodes.filter((node) => node.id === result.id).length, 1);
            assert.equal((await left.call('graph')).edges.length, imported.edges.length + 1);
            scenarios.push({
                scenario: 'user-room-fixture-settings-reopen-preview-review-child-sources-undo-redo',
                passed: true,
                selectedSources: 5,
                selectedRelations: 5,
                previewEqualsHttpBody: true,
                orderedSourcesPreserved: true,
            });
            stream.hold = true;
            const background = await left.call('beginTask', sourceIds, 'markdown', instruction);
            await left.call('confirm');
            assert.equal(requests.length, 2);
            assert.equal(requests[1].body, background.body);
            await left.call('navigate', beta.id);
            assert.equal(responses.length, 1);
            responses.shift()();
            await until(
                async () => (await left.call('state', fixtureRoom.id)).notices.some((notice) => notice.taskId === background.id),
                'fixture generation completes after leaving the room',
            );
            await left.call('requestNotice', background.id);
            await left.call('ready', fixtureRoom.id);
            const completed = (await left.call('state', fixtureRoom.id)).tasks.find((item) => item.id === background.id);
            assert.equal(completed.phase, 'complete');
            assert.equal(completed.body, stream.body);
            assert.equal((await left.call('graph')).nodes.length, imported.nodes.length + 1);
            assert.deepEqual((await left.call('state', fixtureRoom.id)).errors, []);
            scenarios.push({ scenario: 'user-room-fixture-background-generation-notice-and-return', passed: true });
            const report = { passed: true, scenarios, fixture: path.resolve(fixturePath), realBackend: true, productionApp: true, generations: requests.length, syntheticModel: true, paidRequests: 0 };
            fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2));
            console.log(JSON.stringify({ evidence, ...report }, null, 2));
            return;
        }
        const membershipTraffic = { requests: 0, receivedBytes: 0, completed: 0, maxDurationMs: 0 };
        for (const item of clients) {
            const pending = new Map();
            await item.c.call('Network.enable');
            item.c.on('Network.requestWillBeSent', ({ requestId, request, timestamp }) => {
                if (new RegExp('/rooms/[^/]+/members$').test(new URL(request.url).pathname)) {
                    pending.set(requestId, timestamp);
                    membershipTraffic.requests++;
                }
            });
            item.c.on('Network.loadingFinished', ({ requestId, timestamp, encodedDataLength }) => {
                if (!pending.has(requestId)) return;
                membershipTraffic.receivedBytes += encodedDataLength;
                membershipTraffic.completed++;
                membershipTraffic.maxDurationMs = Math.max(
                    membershipTraffic.maxDurationMs,
                    (timestamp - pending.get(requestId)) * 1000,
                );
                pending.delete(requestId);
            });
        }
        const metrics = { connections: 0, sentBytes: 0, receivedBytes: 0, updateFramesSent: 0 };
        const sockets = new Set();
        await left.c.call('Network.enable');
        left.c.on('Network.webSocketCreated', ({ requestId, url }) => {
            if (url.includes('protocol=readonly')) {
                sockets.add(requestId);
                metrics.connections++;
            }
        });
        left.c.on('Network.webSocketFrameReceived', ({ requestId, response }) => {
            if (sockets.has(requestId))
                metrics.receivedBytes += Buffer.from(response.payloadData, 'base64').length;
        });
        left.c.on('Network.webSocketFrameSent', ({ requestId, response }) => {
            if (!sockets.has(requestId)) return;
            const bytes = Buffer.from(response.payloadData, 'base64');
            metrics.sentBytes += bytes.length;
            const decoder = decoding.createDecoder(bytes);
            if (decoding.readVarUint(decoder) === 0 && decoding.readVarUint(decoder) !== 0)
                metrics.updateFramesSent++;
        });
        const task = await left.call('beginTask', ['second', 'first', 'card']);
        assert.deepEqual(task.sources, ['first', 'second']);
        await left.call('confirm');
        await left.call('waitComplete');
        assert.equal(requests.length, 1);
        assert.equal(requests[0].body, task.body);
        await left.call('updateBody', 'first', 'Fast edit before adoption');
        await left.call('review', 'Reviewed shared result', 'first');
        await left.call('adopt');
        await until(
            async () => (await left.call('state', alpha.id)).tasks.some(item => item.id === task.id && item.adoption?.status === 'confirmed'),
            'same-generation server readback confirms adoption',
        );
        await until(
            async () =>
                (await right.call('graph')).nodes.some(
                    (node) => node.contentText === 'Reviewed shared result',
                ),
            'unconfigured peer receives ordinary result',
        );
        const initial = await left.call('graph');
        const result = initial.nodes.find((node) => node.contentText === 'Reviewed shared result');
        assert.deepEqual(
            result.content.metadata.ai.sources.map((source) => source.nodeId),
            task.sources,
        );
        assert.equal(initial.edges.length, 1);
        await left.call('updateBody', 'first', 'Fast edit after adoption');
        await left.call('undo');
        assert.equal(
            (await left.call('graph')).nodes.find((node) => node.id === 'first').contentText,
            'Fast edit before adoption',
        );
        await left.call('undo');
        assert.equal(
            (await left.call('graph')).nodes.some((node) => node.id === result.id),
            false,
        );
        await left.call('redo');
        assert.equal(
            (await left.call('graph')).nodes.filter((node) => node.id === result.id).length,
            1,
        );
        assert.equal((await left.call('graph')).edges.length, 1);
        await left.call('updatePosition', result.id);
        assert.notEqual(
            (await left.call('graph')).nodes.find((node) => node.id === result.id).content.metadata
                .ai.edited,
            true,
        );
        await right.call('updateBody', result.id, 'Human revised result');
        await until(
            async () =>
                (await left.call('graph')).nodes.find((node) => node.id === result.id)?.content
                    .metadata.ai.edited === true,
            'shared body-edit provenance marker',
        );
        assert((await right.call('showSources', result.id)).includes('采纳后已编辑'));
        scenarios.push({
            scenario: 'review-double-click-readback-two-clients-undo-redo-provenance',
            passed: true,
            sourceOrderPreserved: true,
            adjacentEditsSeparate: true,
            peerWithoutAi: true,
        });
        console.log('PASS adoption, server readback, two clients and separate undo');
        await left.call('beginTask', ['first']);
        await left.call('confirm');
        await left.call('waitComplete');
        await left.c.call('Fetch.enable', { patterns: [{ urlPattern: '*/collaboration-state*' }] });
        const intercepted = [];
        left.c.on('Fetch.requestPaused', (params) => intercepted.push(params.requestId));
        await left.call('review', 'Pending original IDs', null);
        await left.call('adopt');
        await until(
            async () =>
                (await left.call('state', alpha.id)).tasks.at(-1)?.adoption?.status === 'pending',
            '8 second readback timeout retains draft',
            15000,
        );
        const pending = (await left.call('state', alpha.id)).tasks.at(-1).adoption;
        assert.equal(pending.error, 'readback-timeout');
        await left.c.call('Fetch.disable');
        await left.call('navigate', beta.id);
        const reauthentication = await left.call(
            'expireAndReauthenticate',
            owner,
            beta.id,
            alpha.id,
        );
        await left.call('navigate', alpha.id);
        await left.call('showAi');
        await left.call('verifyExisting');
        await until(
            async () => (await left.call('state', alpha.id)).tasks.some(item => item.adoption?.nodeId === pending.nodeId && item.adoption?.status === 'confirmed'),
            'return and verify fixed IDs',
        );
        assert.equal(
            (await left.call('graph')).nodes.filter((node) => node.id === pending.nodeId).length,
            1,
        );
        scenarios.push({
            scenario: 'readback-timeout-room-return-idempotent-verification',
            passed: true,
            intercepted: intercepted.length,
            noReplay: true,
            reauthentication,
        });
        console.log('PASS timeout keeps draft and retry verifies original IDs');
        const exported = await left.call('exportJson');
        assert.deepEqual(
            exported.nodes
                .find((node) => node.id === result.id)
                .content.metadata.ai.sources.map((source) => source.nodeId),
            task.sources,
        );
        assert(exported.edges[0].aiAdoption);
        await left.call('navigate', beta.id);
        await left.call('importJson', exported);
        const imported = await left.call('graph');
        const importedResult = imported.nodes.find(
            (node) => node.contentText === 'Human revised result',
        );
        const importedSourceIds = importedResult.content.metadata.ai.sources.map(
            (source) => source.nodeId,
        );
        assert(importedSourceIds.every((id) => imported.nodes.some((node) => node.id === id)));
        assert(importedSourceIds.every((id) => !task.sources.includes(id)));
        await left.call('navigate', alpha.id);
        assert((await left.call('graph')).nodes.some((node) => node.id === result.id));
        scenarios.push({
            scenario: 'json-export-import-remaps-ordered-sources-and-reopen',
            passed: true,
        });
        console.log('PASS JSON export and import preserve source references');
        await right.call('disconnect');
        await right.call('deleteNode', 'second');
        await left.call('beginTask', ['second']);
        await left.call('confirm');
        await left.call('waitComplete');
        await left.call('review', 'Concurrent parent deletion result', 'second');
        await left.call('adopt');
        await until(
            async () => (await left.call('state', alpha.id)).tasks.at(-1)?.adoption?.status === 'confirmed',
            'complete adoption before concurrent deletion merges',
        );
        await right.call('reconnect');
        await until(async () => {
            const graph = await left.call('graph');
            return (
                !graph.nodes.some((node) => node.id === 'second') &&
                graph.edges.every(
                    (edge) =>
                        graph.nodes.some((node) => node.id === edge.sourceId) &&
                        graph.nodes.some((node) => node.id === edge.targetId),
                )
            );
        }, 'shared dangling edge removed after merge');
        const concurrentResult = (await left.call('graph')).nodes.find(
            (node) => node.contentText === 'Concurrent parent deletion result',
        );
        assert(concurrentResult);
        await left.call('undo');
        await left.call('redo');
        await until(async () => {
            const graph = await right.call('graph');
            return (
                graph.nodes.some((node) => node.id === concurrentResult.id) &&
                graph.edges.every(
                    (edge) =>
                        graph.nodes.some((node) => node.id === edge.sourceId) &&
                        graph.nodes.some((node) => node.id === edge.targetId),
                )
            );
        }, 'redo never restores a dangling shared edge');
        scenarios.push({
            scenario: 'offline-concurrent-parent-delete-merge-redo-shared-edges',
            passed: true,
        });
        console.log('PASS concurrent parent deletion, reconnect and redo');
        await right.call('configureModel', upstreamUrl);
        stream.hold = true;
        const alphaRight = await right.call('beginTask', ['first']);
        await right.call('confirm');
        const alphaRightRequest = requests.at(-1),
            alphaRightFinish = responses.at(-1);
        await right.call('navigate', beta.id);
        const betaRight = await right.call('beginTask', ['beta-source']);
        await right.call('confirm');
        const betaRightRequest = requests.at(-1),
            betaRightFinish = responses.at(-1);
        const alphaLeft = await left.call('beginTask', ['first']);
        await left.call('confirm');
        const alphaLeftRequest = requests.at(-1),
            alphaLeftFinish = responses.at(-1);
        assert.equal(alphaRightRequest.closed, false);
        assert.equal(betaRightRequest.closed, false);
        assert.equal(alphaLeftRequest.closed, false);
        const members = await api(
            'GET',
            '/rooms/' + alpha.id + '/members',
            undefined,
            owner.access_token,
        );
        const membership = members.members.find((member) => member.user_id === editor.user.id);
        const permissionChangedAt = Date.now();
        await api(
            'PATCH',
            '/rooms/' + alpha.id + '/members/' + membership.id + '/role',
            { role: 'viewer' },
            owner.access_token,
        );
        await until(
            async () => (await right.call('state', alpha.id)).tasks.at(-1)?.locked,
            'background polling detects readonly',
            9000,
        );
        const permissionKnownAt = Date.now();
        await until(() => alphaRightRequest.closed, 'readonly stream canceled');
        assert(permissionKnownAt - permissionChangedAt < 8000);
        assert.equal(betaRightRequest.closed, false);
        assert.equal(alphaLeftRequest.closed, false);
        alphaRightFinish();
        assert.equal(
            (await right.call('state', alpha.id)).tasks.at(-1).body,
            'Stage three generated result',
        );
        await left.call('navigate', beta.id);
        alphaLeftFinish();
        await until(
            async () =>
                (await left.call('state', alpha.id)).notices.some(
                    (notice) => notice.taskId === alphaLeft.id,
                ),
            'background completion verified and notified',
        );
        const noticeText = await left.c.eval(
            'document.querySelector(".ai-task-notices").innerText',
        );
        assert(!noticeText.includes('generated result'));
        await left.call('requestNotice', alphaLeft.id);
        await left.call('ready', alpha.id);
        assert.equal((await left.call('state', alpha.id)).tasks.at(-1).id, alphaLeft.id);
        betaRightFinish();
        await right.call('waitComplete');
        await api(
            'DELETE',
            '/rooms/' + alpha.id + '/members/' + membership.id,
            undefined,
            owner.access_token,
        );
        await api(
            'POST',
            '/rooms/' + alpha.id + '/invite',
            { email: editor.user.email, role: 'viewer' },
            owner.access_token,
        );
        await until(
            async () => (await right.call('state', alpha.id)).tasks.length === 0,
            'membership replacement clears old locked task without returning',
            35000,
        );
        assert((await right.call('state', beta.id)).tasks.some((task) => task.id === betaRight.id));
        scenarios.push({
            scenario: 'background-readonly-rejoin-client-and-room-isolation',
            passed: true,
            detectedAfterMs: permissionKnownAt - permissionChangedAt,
            stoppedAfterKnownMs: Math.max(0, alphaRightRequest.closedAt - permissionKnownAt),
            idleReplacementUpperBoundMs: 35000,
        });
        console.log('PASS background polling, canceled stream, rejoin and independent slots');
        stream.hold = false;
        async function generate(body, parentId = null, format = 'text', sources = ['first']) {
            stream.body = body;
            const task = await left.call('beginTask', sources, format);
            await left.call('confirm');
            await left.call('waitComplete');
            await left.call('review', body, parentId);
            return task;
        }
        async function completeAdoption(taskId) {
            await left.call('adopt');
            await until(
                async () =>
                    (await left.call('state', alpha.id)).tasks.some((task) => task.id === taskId && task.adoption?.status === 'confirmed'),
                'server confirms specific adoption',
            );
        }
        async function frameEvaluate(name, expression) {
            const sessions = new Map();
            const sessionCall = (sessionId, method, params = {}) =>
                new Promise((resolve, reject) => {
                    const id = ++left.c.id;
                    const timeout = setTimeout(() => {
                        left.c.pending.delete(id);
                        reject(Error('Plugin frame timeout ' + method));
                    }, 15000);
                    left.c.pending.set(id, { r: resolve, j: reject, t: timeout });
                    left.c.socket.send(JSON.stringify({ id, sessionId, method, params }));
                });
            const sessionId = await until(async () => {
                const targets = await left.c.call('Target.getTargets');
                for (const target of targets.targetInfos.filter((item) => item.type === 'iframe')) {
                    if (!sessions.has(target.targetId)) {
                        const attached = (
                            await left.c.call('Target.attachToTarget', {
                                targetId: target.targetId,
                                flatten: true,
                            })
                        ).sessionId;
                        sessions.set(target.targetId, attached);
                        await sessionCall(attached, 'Runtime.enable');
                        await sessionCall(attached, 'Page.enable');
                    }
                    const session = sessions.get(target.targetId);
                    const tree = await sessionCall(session, 'Page.getFrameTree');
                    if (tree.frameTree.frame.name === name) return session;
                }
            }, 'original plugin frame ' + name);
            try {
                const result = await sessionCall(sessionId, 'Runtime.evaluate', {
                    expression,
                    returnByValue: true,
                    awaitPromise: true,
                });
                if (result.exceptionDetails)
                    throw Error(
                        result.exceptionDetails.exception?.description ||
                            result.exceptionDetails.text,
                    );
                return result.result?.value;
            } finally {
                for (const session of sessions.values())
                    await left.c
                        .call('Target.detachFromTarget', { sessionId: session })
                        .catch(() => {});
            }
        }
        const archive = path.join(root, 'examples/plugins/notice-card-plugin.constella-plugin');
        assert.equal(
            crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex'),
            '88f66369bfc6a9d5e9c243ff10fece9e4da04a4775177c425eba3f88d6171b9c',
        );
        const installed = await left.call('loadPlugin', 'installed', archive);
        for (const source of ['installed', 'development']) {
            let development;
            if (source === 'development') {
                await left.call('disablePlugin', 'installed');
                development = path.join(scratch, 'development-plugin');
                fs.mkdirSync(development);
                for (const entry of ['dist', 'i18n', 'manifest.json'])
                    fs.cpSync(
                        path.join(installed.installDir, entry),
                        path.join(development, entry),
                        { recursive: true },
                    );
                await left.call('loadPlugin', 'development', development);
            }
            await until(
                () =>
                    frameEvaluate(
                        'renderer',
                        'Boolean(document.getElementById("view")?._vnode?.component?.subTree?.props?.content)',
                    ),
                'original plugin renderer mounted',
            );
            const probe = await frameEvaluate(
                'renderer',
                '(()=>{let parentReadable=false,storageReadable=false;try{parentReadable=!!parent.document}catch{};try{void localStorage.length;storageReadable=true}catch{};const props=document.getElementById("view")._vnode.component.subTree.props;return {bridge:typeof window.electron,runtime:typeof window.adoptionCases,parentReadable,storageReadable,metadata:Object.keys(props.content.metadata||{}).sort()}})()',
            );
            assert.deepEqual(probe, {
                bridge: 'undefined',
                runtime: 'undefined',
                parentReadable: false,
                storageReadable: false,
                metadata: ['title', 'tone'],
            });
            stream.hold = true;
            stream.body = source + ' plugin formal adoption';
            const task = await left.call('beginTask', ['first', 'card']);
            assert.deepEqual(task.sources, ['first']);
            const requestCount = requests.length;
            await left.call('confirm');
            await until(
                () => requests.length === requestCount + 1,
                'one plugin coexistence generation',
            );
            const finish = responses.at(-1);
            await left.call('openNode', 'card');
            await until(
                () => frameEvaluate('editor', 'Boolean(document.querySelector("textarea"))'),
                'plugin editor ready',
            );
            await frameEvaluate(
                'editor',
                '(()=>{const fields=[...document.querySelectorAll("input,select,textarea")];const values=["Synthetic adopted title","success","Synthetic plugin saved notice"];fields.forEach((field,index)=>{field.value=values[index];field.dispatchEvent(new Event(field.tagName==="SELECT"?"change":"input"))});setTimeout(()=>[...document.querySelectorAll("button")].find(button=>button.textContent==="Save").click(),0)})()',
            );
            await until(
                () => left.c.eval('!document.querySelector("iframe[data-plugin-view=editor]")'),
                'plugin explicit save',
            );
            const savedCard = (await left.call('graph')).nodes.find((node) => node.id === 'card');
            assert.equal(savedCard.contentText, 'Synthetic plugin saved notice');
            await left.call('openNode', 'card');
            await frameEvaluate(
                'editor',
                '(()=>{const field=document.querySelector("textarea");field.value="Unsaved synthetic content";field.dispatchEvent(new Event("input"));setTimeout(()=>[...document.querySelectorAll("button")].find(button=>button.textContent==="Cancel").click(),0)})()',
            );
            await until(
                () => left.c.eval('!document.querySelector("iframe[data-plugin-view=editor]")'),
                'plugin cancel',
            );
            assert.equal(
                (await left.call('graph')).nodes.find((node) => node.id === 'card').contentText,
                savedCard.contentText,
            );
            if (development) {
                await left.call('captureRenderer');
                const manifestPath = path.join(development, 'manifest.json');
                const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                manifest.description = String(manifest.description || '') + ' synthetic reload';
                fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
                await left.call('waitRendererReload');
            } else await left.call('reloadPlugin');
            assert.equal(requests.length, requestCount + 1);
            assert(
                (await left.call('state', alpha.id)).tasks.some(
                    (item) => item.id === task.id && item.phase === 'running',
                ),
            );
            finish();
            await left.call('waitComplete');
            await left.call('review', source + ' plugin formal adoption', null);
            await completeAdoption(task.id);
            assert(
                (await left.call('graph')).nodes.some(
                    (node) => node.contentText === source + ' plugin formal adoption',
                ),
            );
            scenarios.push({
                scenario: source + '-original-plugin-save-cancel-reload-real-generation-adoption',
                passed: true,
                originalPackageUnmodified: true,
                isolation: probe,
                generationPosts: 1,
            });
        }
        stream.hold = false;
        console.log('PASS original installed and development plugins through formal adoption');
        const removable = await seedNodes({ api, accounts: { owner }, room: alpha, backendPort }, [
            {
                id: 'removable-source',
                content: { kind: 'text', data: 'Synthetic removable source title' },
            },
        ]);
        seeds.push(removable);
        await until(
            async () =>
                (await left.call('graph')).nodes.some((node) => node.id === 'removable-source'),
            'removable source arrives',
        );
        const missingTask = await generate(
            'Reviewed after all sources removed',
            'removable-source',
            'text',
            ['removable-source'],
        );
        await left.call('deleteNode', 'removable-source');
        assert.deepEqual((await left.call('previewPlacement')).candidates, []);
        assert.equal((await left.call('previewPlacement')).enabled, false);
        const beforeCopy = await left.call('graph');
        assert.equal(await left.call('copyBody'), 'Reviewed after all sources removed');
        assert.deepEqual(await left.call('graph'), beforeCopy);
        await left.call('review', 'Reviewed after all sources removed', null);
        await completeAdoption(missingTask.id);
        const missingResult = (await left.call('graph')).nodes.find(
            (node) => node.contentText === 'Reviewed after all sources removed',
        );
        assert.deepEqual(
            missingResult.content.metadata.ai.sources.map((item) => item.nodeId),
            ['removable-source'],
        );
        const missingDetails = await left.call('showSources', missingResult.id);
        assert(missingDetails.includes('已不可用'));
        assert(!missingDetails.includes('Synthetic removable source title'));
        scenarios.push({
            scenario: 'deleted-parent-all-sources-unavailable-standalone-copy-zero-writes',
            passed: true,
        });
        await left.call('showAi');
        const partialTask = await generate('Synthetic partial write retained', 'first');
        await left.call('copyGraphFault', 'Synthetic partial write retained', 'partial');
        await left.call('adopt');
        await until(
            async () =>
                (await left.call('state', alpha.id)).tasks.find(
                    (task) => task.id === partialTask.id,
                )?.adoption?.status === 'incomplete',
            'partial write retained',
        );
        const partial = (await left.call('state', alpha.id)).tasks.find(
            (task) => task.id === partialTask.id,
        ).adoption;
        await left.call('verifyExisting');
        assert.equal(
            (await left.call('graph')).nodes.filter((node) => node.id === partial.nodeId).length,
            1,
        );
        assert.equal(
            (await left.call('graph')).edges.some((edge) => edge.id === partial.edgeId),
            false,
        );
        const observerTask = await generate('Synthetic observer exception retained');
        await left.call('copyGraphFault', 'Synthetic observer exception retained', 'throw');
        await left.call('adopt');
        await until(
            async () =>
                (await left.call('state', alpha.id)).tasks.find(
                    (task) => task.id === observerTask.id,
                )?.adoption?.status === 'pending',
            'observer exception retains draft',
        );
        await left.call('verifyExisting');
        await until(
            async () =>
                (await left.call('state', alpha.id)).tasks.some(
                    (task) => task.id === observerTask.id && task.adoption?.status === 'confirmed',
                ),
            'observer exception verify succeeds',
        );
        scenarios.push({
            scenario: 'partial-write-and-observer-exception-verify-only-no-replay',
            passed: true,
        });
        console.log('PASS missing sources, zero-write copy and partial-write recovery');
        const unsafe = upstreamUrl + '/unsafe-resource';
        const fence = String.fromCharCode(96).repeat(3);
        const safeBodies = [
            {
                format: 'markdown',
                body: [
                    '# Shared result',
                    '',
                    '- **Reviewed** body',
                    '',
                    fence + 'html',
                    '<img src="' + unsafe + '">',
                    fence,
                    '',
                ].join(String.fromCharCode(10)),
            },
            {
                format: 'text',
                body:
                    '<img src="' +
                    unsafe +
                    '"> ![literal](' +
                    unsafe +
                    ') <script>window.syntheticExecuted=true</script>',
            },
        ];
        for (const sample of safeBodies) {
            const task = await generate(sample.body, null, sample.format);
            await completeAdoption(task.id);
            const created = (await left.call('graph')).nodes.find(
                (node) => node.contentText === sample.body,
            );
            assert(created);
            await left.call('openNode', created.id);
            assert.equal(await left.c.eval('Boolean(window.syntheticExecuted)'), false);
            await left.call('closeNode');
            await left.call('showAi');
        }
        assert.deepEqual(resourceRequests, []);
        scenarios.push({
            scenario: 'ordinary-markdown-code-and-literal-text-safe-resource-rendering',
            passed: true,
            externalResourceLoads: 0,
        });
        const firstChat = await generate('First chat reviewed answer');
        const chatRequestsBefore = requests.length;
        stream.body = 'Second chat answer';
        const secondChat = await left.call('followup', 'Continue using the reviewed first answer');
        assert.equal(requests.length, chatRequestsBefore + 1);
        const followupRequest = JSON.parse(requests.at(-1).body);
        assert.deepEqual(followupRequest.messages.map(message => message.role), ['system', 'user', 'assistant', 'user']);
        assert.equal(JSON.parse(followupRequest.messages[2].content).body, 'First chat reviewed answer');
        const chatGraph = await left.call('graph');
        await left.call('review', 'First answer independently edited', null, firstChat.id);
        await left.call('adopt', firstChat.id);
        await until(async () => (await left.call('state', alpha.id)).tasks.some(task => task.id === firstChat.id && task.adoption?.status === 'confirmed'), 'older answer creates its own result');
        await left.call('review', 'Second answer independently edited', 'first', secondChat);
        await left.call('adopt', secondChat);
        await until(async () => (await left.call('state', alpha.id)).tasks.some(task => task.id === secondChat && task.adoption?.status === 'confirmed'), 'newer answer creates its own child result');
        const chatResults = await left.call('graph');
        assert.equal(chatResults.nodes.length, chatGraph.nodes.length + 2);
        assert.equal(chatResults.edges.length, chatGraph.edges.length + 1);
        assert(chatResults.nodes.some(node => node.contentText === 'First answer independently edited'));
        const secondCreated = chatResults.nodes.find(node => node.contentText === 'Second answer independently edited');
        assert(secondCreated);
        assert(chatResults.edges.some(edge => edge.sourceId === 'first' && edge.targetId === secondCreated.id));
        await left.call('undo');
        assert.equal((await left.call('graph')).nodes.length, chatGraph.nodes.length + 1);
        await left.call('redo');
        assert.equal((await left.call('graph')).nodes.length, chatGraph.nodes.length + 2);
        await left.c.shot(path.join(evidence, 'feedback-chat-two-answer-adoption.png'));
        scenarios.push({ scenario: 'true-followup-two-answer-independent-edit-adoption-and-undo-redo', passed: true, turns: 2, olderAnswerStandalone: true, newerAnswerChild: true, bothConversationsRetained: true });
        for (const item of seeds) item.close();
        const snapshotState = await left.call('exportJson');
        const snapshot = await api(
            'POST',
            '/rooms/' + alpha.id + '/snapshots',
            { name: 'Synthetic pre-adoption snapshot', auto: false, state: snapshotState },
            owner.access_token,
        );
        const staleTask = await generate('Synthetic pending old generation result');
        await left.c.call('Fetch.enable', { patterns: [{ urlPattern: '*/collaboration-state*' }] });
        await left.call('adopt');
        await until(
            async () =>
                (await left.call('state', alpha.id)).tasks.find((task) => task.id === staleTask.id)
                    ?.adoption?.status === 'pending',
            'old generation pending',
            15000,
        );
        const staleOperation = (await left.call('state', alpha.id)).tasks.find(
            (task) => task.id === staleTask.id,
        ).adoption;
        await left.c.call('Fetch.disable');
        await left.call('disconnect');
        await api(
            'POST',
            '/rooms/' + alpha.id + '/snapshots/' + snapshot.snapshot.id + '/restore',
            {},
            owner.access_token,
        );
        await left.c.eval('void adoptionCases.reconnect()');
        await left.call('acceptServerGeneration');
        assert.deepEqual(await left.call('history'), { undo: false, redo: false });
        await left.call('chooseTask', alpha.id, staleTask.id);
        await left.call('verifyExisting');
        await until(
            async () =>
                (await left.call('state', alpha.id)).tasks.find((task) => task.id === staleTask.id)
                    ?.adoption?.status === 'generation-changed',
            'old operation invalidated',
        );
        await left.call('redo');
        assert.equal(
            (await left.call('graph')).nodes.some((node) => node.id === staleOperation.nodeId),
            false,
        );
        await left.call('navigate', beta.id);
        await left.call('navigate', alpha.id);
        assert.equal(
            (await left.call('graph')).nodes.some((node) => node.id === staleOperation.nodeId),
            false,
        );
        scenarios.push({
            scenario: 'snapshot-generation-pending-draft-no-replay-old-history-cleared-reopen',
            passed: true,
        });
        console.log('PASS safe ordinary rendering and snapshot generation isolation');
        const large = await createRoom('Synthetic large readback');
        const largeSeed = await seedNodes(
            { api, accounts: { owner }, room: large, backendPort },
            Array.from({ length: 1000 }, (_, index) => ({
                id: 'large-' + index,
                content: { kind: 'text', data: 'Synthetic data ' + index + ' ' + 'x'.repeat(1024) },
            })),
        );
        seeds.push(largeSeed);
        const beforeLarge = { ...metrics };
        const largeReadback = await left.call('readback', large.id, 0);
        assert.equal(largeReadback.nodes, 1000);
        assert(largeReadback.duration < 8000);
        scenarios.push({
            scenario: 'large-room-readonly-server-readback-cost',
            passed: true,
            ...largeReadback,
            receivedBytes: metrics.receivedBytes - beforeLarge.receivedBytes,
            sentBytes: metrics.sentBytes - beforeLarge.sentBytes,
        });
        console.log('PASS 1000-node readback and request-cost measurement');
        assert.equal(metrics.updateFramesSent, 0);
        for (const item of clients)
            assert.deepEqual((await item.call('state', alpha.id)).errors, []);
        const report = {
            passed: true,
            scenarios,
            readonlyReadback: metrics,
            membershipTraffic,
            generations: requests.length,
            realBackend: true,
            isolatedProfiles: 2,
            paidRequests: 0,
        };
        fs.writeFileSync(path.join(evidence, 'result.json'), JSON.stringify(report, null, 2));
        console.log(JSON.stringify({ evidence, ...report }, null, 2));
    } catch (error) {
        fs.writeFileSync(
            path.join(evidence, 'failure.json'),
            JSON.stringify(
                {
                    error: error.stack,
                    clients: await Promise.all(
                        clients.map(async (item) => ({
                            text: await item.c.text().catch(() => ''),
                            errors: item.c.errors,
                        })),
                    ),
                },
                null,
                2,
            ),
        );
        throw error;
    } finally {
        for (const item of clients) {
            await item.call('cleanup').catch(() => {});
            item.c.close();
            stop(item.processHandle);
        }
        for (const item of seeds) item.close();
        stop(backend);
        await renderer.close();
        upstream.closeAllConnections();
        upstream.close();
        fs.closeSync(log);
    }
}
main().catch((error) => {
    console.error(error.stack || error);
    process.exitCode = 1;
});
