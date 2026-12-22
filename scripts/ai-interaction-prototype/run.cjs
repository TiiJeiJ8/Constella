const fs = require('node:fs');
const path = require('node:path');
const { port } = require('../test-support/app-harness.cjs');
const { temporaryDirectory } = require('../test-support/test-runtime.cjs');
const { nativeSurface } = require('./native-surfaces.cjs');

const root = path.resolve(__dirname, '../..');
const workspace = path.dirname(root);
const review = path.join(workspace, 'docs/design/ai-integration/prototype');

function replaceOnce(source, expected, replacement, file) {
    if (!source.includes(expected)) throw Error('Prototype transform no longer matches ' + file);
    return source.replace(expected, replacement);
}

function prototypeTransform(offline) {
    return {
        name: 'constella-ai-interaction-prototype',
        enforce: 'pre',
        transform(source, id) {
            if (offline && id.endsWith('?prototype-language')) {
                return (
                    'export default function () { const Prism = window.Prism;\n' + source + '\n}'
                );
            }
            if (id.includes('?')) return;
            source = source.replaceAll('\r\n', '\n');
            const file = id.replaceAll('\\', '/');
            if (offline && file.endsWith('/utils/prism/loadLanguage.ts')) {
                return replaceOnce(
                    source,
                    "const prismComponentModules = import.meta.glob(\n    '../../../../../node_modules/prismjs/components/prism-*.js',\n);",
                    "const prismComponentModules = import.meta.glob(\n    ['../../../../../node_modules/prismjs/components/prism-*.js', '!../../../../../node_modules/prismjs/components/prism-*.min.js', '!../../../../../node_modules/prismjs/components/prism-core.js'],\n    { eager: true, import: 'default', query: '?prototype-language' }\n);",
                    file,
                );
            }
            if (file.endsWith('/components/base/SettingsPanel.vue')) {
                return replaceOnce(
                    source,
                    "import('@/features/ai/AiProviderSettings.vue')",
                    "import('/scripts/ai-interaction-prototype/ProviderSettings.vue')",
                    file,
                );
            }
            if (file.endsWith('/components/canvas/RightPanel.vue')) {
                return nativeSurface(
                    source.replace(/^.*\{ id: 'ai', label: 'AI'.*\r?\n/m, ''),
                    file,
                );
            }
            if (file.endsWith('/components/canvas/ChatPanel.vue'))
                return nativeSurface(source, file);
            if (file.endsWith('/composables/useYjsNodes.ts')) {
                return replaceOnce(
                    source,
                    'return {\n        nodes,',
                    'return {\n        get undoManager() { return undoManager },\n        nodes,',
                    file,
                );
            }
            if (file.endsWith('/components/canvas/CanvasStage.vue')) {
                return replaceOnce(
                    source,
                    'const container = containerRef.value\n    stageConfig.value.width',
                    'const container = containerRef.value\n    if (!container.offsetWidth || !container.offsetHeight) return\n    stageConfig.value.width',
                    file,
                );
            }
            if (file.endsWith('/views/CanvasView.vue')) {
                // The review host owns its simulated task pane. Avoid mounting a second
                // assistant surface from the formal CanvasView alongside it.
                source = source.replace(/<template v-if="isRoomReady">\s*<button\s+class="canvas-assistant-orb"[^]*?<\/SurfaceTransition>\s*<\/template>/, '');
                source = replaceOnce(
                    source,
                    'async function handleCanvasAiRequest(nodeIds: string[]): Promise<void> {',
                    'async function handleCanvasAiRequest(nodeIds: string[]): Promise<void> {\n    window.dispatchEvent(new CustomEvent("prototype-canvas-intent", { detail: nodeIds })); return',
                    file,
                );
                return replaceOnce(
                    source,
                    '</script>',
                    'defineExpose({ selectedNodeIdList, isPanelCollapsed, isChatPanelOpen, editingNodeId, zoom, position, handleNodeSelect, handleNodeSelectFromPanel, handleStatusZoom, handleStatusFitView, handleUndo, handleRedo })\n</script>',
                    file,
                );
            }
            const plain = file.endsWith('/components/canvas/TextNodeEditorModalNext.vue');
            const markdown = file.endsWith('/components/canvas/MarkdownNodeEditorModalNext.vue');
            if (!plain && !markdown) return;
            const prefix = plain ? 'text' : 'md';
            const integratedButton = new RegExp(
                'class="' + prefix + '-next-ai-button ' + prefix + '-next-ai-ask"',
            );
            const buttons = new RegExp(
                '<button[^>]*class="' +
                    prefix +
                    '-next-ai-button ' +
                    prefix +
                    '-next-ai-document"[^]*?<\\/button>\\s*<button[^>]*class="' +
                    prefix +
                    '-next-ai-button ' +
                    prefix +
                    '-next-ai-selection"[^]*?<\\/button>',
            );
            if (integratedButton.test(source)) {
                source = source.replace(
                    integratedButton,
                    'class="' + prefix + '-next-ai-button prototype-editor-ask"',
                );
            } else {
                if (!buttons.test(source)) throw Error('Missing prototype editor entry in ' + file);
                source = source.replace(
                    buttons,
                    '<button type="button" class="' +
                        prefix +
                        "-next-ai-button prototype-editor-ask\" :disabled=\"readOnlyMode\" @mousedown.left.prevent=\"requestAi(hasAiSelection ? 'selection' : 'document')\" @click=\"handleAiClick($event, hasAiSelection ? 'selection' : 'document')\">询问助手</button>",
                );
            }
            if (plain) {
                source = replaceOnce(
                    source,
                    "emit('selection-change', props.nodeId, textarea.selectionStart, textarea.selectionEnd)",
                    "emit('selection-change', props.nodeId, textarea.selectionStart, textarea.selectionEnd)\n    window.dispatchEvent(new CustomEvent('prototype-editor-selection', { detail: { nodeId: props.nodeId, kind: 'text', scope: hasAiSelection.value ? 'selection' : 'document', document: localText.value, start: textarea.selectionStart, end: textarea.selectionEnd } }))",
                    file,
                );
                source = replaceOnce(
                    source,
                    "emit('ai-request', { nodeId: props.nodeId, kind: 'text', scope, document: localText.value, start, end })",
                    "window.dispatchEvent(new CustomEvent('prototype-editor-intent', { detail: { nodeId: props.nodeId, kind: 'text', scope, document: localText.value, start, end } }))",
                    file,
                );
            } else {
                source = replaceOnce(
                    source,
                    'lastEditorSelection = saved\n    hasAiSelection.value = saved.anchor !== saved.head',
                    "lastEditorSelection = saved\n    window.dispatchEvent(new CustomEvent('prototype-editor-selection', { detail: { nodeId: props.nodeId, kind: 'markdown', scope: saved.anchor !== saved.head ? 'selection' : 'document', document: committedText.value, start: mapTextOffset(saved.document, committedText.value, Math.min(saved.anchor, saved.head)), end: mapTextOffset(saved.document, committedText.value, Math.max(saved.anchor, saved.head)) } }))\n    hasAiSelection.value = saved.anchor !== saved.head",
                    file,
                );
                source = replaceOnce(
                    source,
                    "emit('ai-request', { nodeId: props.nodeId, kind: 'markdown', scope, document, start, end })",
                    "window.dispatchEvent(new CustomEvent('prototype-editor-intent', { detail: { nodeId: props.nodeId, kind: 'markdown', scope, document, start, end } }))",
                    file,
                );
            }
            return source;
        },
    };
}

async function configuration(offline = false) {
    const { default: vue } = await import('@vitejs/plugin-vue');
    return {
        configFile: false,
        root,
        publicDir: false,
        cacheDir: temporaryDirectory('ai-interaction-vite'),
        plugins: [prototypeTransform(offline), vue()],
        resolve: {
            alias: {
                '@/composables/useCanvasRoom': path.join(__dirname, 'room.ts'),
                '@/services/api': path.join(root, 'scripts/validate-hover-preview-view-api.ts'),
                '@': path.join(root, 'src'),
                '@muyajs/core': path.join(root, 'vendor/muya/src/index.ts'),
            },
        },
        optimizeDeps: {
            entries: ['scripts/ai-interaction-prototype/entry.ts'],
        },
        define: {
            __APP_VERSION__: JSON.stringify(require('../../package.json').version),
        },
        server: {
            host: '127.0.0.1',
            fs: { allow: [workspace] },
            strictPort: true,
            watch: null,
            hmr: false,
        },
    };
}

async function serve(requestedPort) {
    const { createServer } = await import('vite');
    const config = await configuration();
    config.server.port = requestedPort || (await port());
    const server = await createServer(config);
    await server.listen();
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    return {
        server,
        origin,
        url: origin + '/scripts/ai-interaction-prototype/index.html',
    };
}

async function buildHtml() {
    const { build } = await import('vite');
    const config = await configuration(true);
    config.build = {
        write: false,
        assetsInlineLimit: Number.MAX_SAFE_INTEGER,
        cssCodeSplit: false,
        minify: true,
        rollupOptions: {
            input: path.join(__dirname, 'entry.ts'),
            output: { inlineDynamicImports: true },
        },
    };
    const built = await build(config);
    const output = built.output;
    const javascript = output
        .filter((item) => item.type === 'chunk')
        .map((item) => item.code)
        .join('\n')
        .replaceAll('</script', '<\\/script');
    const css = output
        .filter((item) => item.type === 'asset' && item.fileName.endsWith('.css'))
        .map((item) => item.source)
        .join('\n');
    const unexpected = output.filter(
        (item) => item.type === 'asset' && !item.fileName.endsWith('.css'),
    );
    if (unexpected.length)
        throw Error(
            'Offline HTML has non-inline assets: ' +
                unexpected.map((item) => item.fileName).join(', '),
        );
    const html =
        '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="connect-src \'none\'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:;"><title>Constella · AI 交互审查 Demo</title><style>' +
        css +
        '</style></head><body><div id="prototype-root"></div><script type="module">' +
        javascript +
        '</script></body></html>';
    fs.mkdirSync(review, { recursive: true });
    const filename = path.join(review, 'index.html');
    fs.writeFileSync(filename, html);
    console.log(
        JSON.stringify({
            html: filename,
            bytes: Buffer.byteLength(html),
            network: 'disabled by CSP',
        }),
    );
    return filename;
}

async function main() {
    const action = process.argv[2] || 'serve';
    if (action === 'build') return buildHtml();
    if (action === 'verify') return require('./verify.cjs').verify({ serve, review, root });
    if (action !== 'serve') throw Error('Use serve, build, or verify');
    const instance = await serve(Number(process.argv[3]) || 4179);
    console.log('房间助手 ' + instance.url);
    console.log('供应商设置 ' + instance.url + '?surface=providers');
    const close = async () => {
        await instance.server.close();
        process.exit(0);
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
}

module.exports = { serve, buildHtml };
if (require.main === module)
    main().catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
