// Exercise the production adapter and cache-only boundary without a network or user database.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const Module = require('node:module')
const ts = require('typescript')

const webRoot = path.resolve(__dirname, '..')
const evidenceDir = path.join(webRoot, '.cache/hover-card-integration')
const results = []

function loadProduction(relativePath) {
    const sourcePath = path.join(webRoot, relativePath)
    const source = fs.readFileSync(sourcePath, 'utf8')
    const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        reportDiagnostics: true
    })
    assert.deepEqual(compiled.diagnostics.filter(item => item.category === ts.DiagnosticCategory.Error), [])
    const productionModule = new Module(sourcePath, module)
    productionModule.filename = sourcePath
    productionModule.paths = Module._nodeModulePaths(path.dirname(sourcePath))
    productionModule.require = function (specifier) {
        if (specifier === '@/utils/storage') return { getUserId: () => 'fixture-user' }
        return Module.prototype.require.call(this, specifier)
    }
    productionModule._compile(compiled.outputText, sourcePath)
    return productionModule.exports
}

async function check(name, operation) {
    await operation()
    results.push({ name, passed: true })
}

function deeplyFreeze(value) {
    if (value && typeof value === 'object') {
        Object.freeze(value)
        for (const child of Object.values(value)) deeplyFreeze(child)
    }
    return value
}

async function main() {
    const { buildNodeHoverPreview: build } = loadProduction('src/utils/nodeHoverPreview.ts')
    const { ImageCacheService } = loadProduction('src/services/imageCache.ts')
    await check('text and quote are bounded, literal and immutable', () => {
        const input = deeplyFreeze({ kind: 'text', data: '<script>alert(1)</script>\r\nhello\n\nworld' })
        const before = JSON.stringify(input)
        const output = build(input)
        assert.equal(output.blocks[0].text, '<script>alert(1)</script>\nhello')
        assert.equal(output.blocks[0].inlines[0].type, 'text')
        assert.equal(JSON.stringify(input), before)
        const quote = build({ kind: 'quote-card', data: ' Words ', metadata: { author: ' Ada ' } })
        assert.equal(quote.author, 'Ada')
        assert.equal(quote.text, 'Words')
        assert.equal(build({ kind: 'quote-card', data: {}, metadata: { author: {} } }).author, '')
    })
    await check('Markdown uses only controlled text token types and blocks', () => {
        const output = build({ kind: 'markdown', data: '# Heading\n\n**Bold** and `code` [label](javascript:alert)\n\n- [x] Complete\n- [ ] Pending\n\n> Quote\n\n```html\n<script>literal</script>\n```' })
        assert.equal(output.blocks.length, 6)
        assert.equal(output.blocks[0].type, 'heading')
        assert.equal(output.blocks[1].text, 'Bold and code label')
        assert.deepEqual(output.blocks[1].inlines.map(inline => inline.type), ['strong', 'text', 'code', 'text'])
        assert.equal(output.blocks[2].checked, true)
        assert.equal(output.blocks[3].checked, false)
        assert.equal(output.blocks[4].type, 'quote')
        assert.equal(output.blocks[5].text, '<script>literal</script>')
        assert.equal(output.title, 'Heading')
        assert.equal('html' in output, false)
    })
    await check('Markdown media, references, HTML and incomplete fences stay passive', () => {
        const output = build({ kind: 'markdown', data: '![alt](https://remote.example/image) [label][ref]\n\n[ref]: https://remote.example\n\n<div onclick="bad()">literal</div>\n\n~~~js\nconst value = 1' })
        assert.equal(output.blocks[0].text, 'alt label')
        assert.equal(output.blocks[1].text, '<div onclick="bad()">literal</div>')
        assert.equal(output.blocks[2].type, 'code')
        assert.equal(output.blocks[2].text, 'const value = 1')
    })
    await check('length, block and scan budgets have hard caps', () => {
        const output = build({ kind: 'markdown', data: Array.from({ length: 10000 }, (_, i) => `- Item ${i}`).join('\n') }, {
            maxTextLength: 50, maxBlocks: 3, maxTitleLength: 4, maxInputLength: 1000
        })
        assert.ok(output.blocks.length <= 3)
        assert.ok(output.text.length <= 50)
        assert.ok(output.title.length <= 4)
        assert.equal(output.truncated, true)
        const large = build({ kind: 'text', data: 'x'.repeat(100000) }, { maxInputLength: Infinity, maxTextLength: 1e8 })
        assert.ok(large.text.length <= 4000)
        assert.equal(large.truncated, true)
    })
    await check('adversarial Markdown punctuation remains bounded literal data', () => {
        for (const data of ['['.repeat(32000), '['.repeat(16000) + ']tail', '[x]('.repeat(8000), '![missing](', '**'.repeat(16000), '`<script>still literal</script>`']) {
            const output = build({ kind: 'markdown', data }, { maxInputLength: 32000 })
            assert.ok(output.text.length <= 1800)
            assert.ok(output.blocks.length <= 6)
            assert.ok(output.blocks.every(block => block.inlines.every(inline => ['text', 'strong', 'code'].includes(inline.type))))
        }
        assert.equal(build({ kind: 'markdown', data: '![missing](' }).text, '![missing](')
    })
    await check('unknown plugins, malformed fields and blank remain inert', () => {
        assert.equal(build({ kind: 'timeline', data: 'private plugin payload', metadata: { title: 'Timeline' } }, { pluginLabel: 'Plugin' }).title, 'Timeline')
        const unknown = build({ kind: 'quote', data: 'never read this' }, { pluginLabel: 'Third party' })
        assert.equal(unknown.kind, 'unknown')
        assert.equal(unknown.text, '')
        assert.equal(unknown.title, 'Third party')
        assert.equal(build({ kind: 'blank', data: 'ignored' }).text, '')
        assert.equal(build(null).kind, 'blank')
        assert.equal(build({ kind: 'text', data: { malicious: true } }).empty, true)
    })
    await check('hyperlinks parse locally and expose no actionable media', () => {
        const valid = build({ kind: 'hyperlink', data: 'https://www.example.com/path?q=1', metadata: { title: ' Example ' } })
        assert.equal(valid.domain, 'example.com')
        assert.equal(valid.title, 'Example')
        assert.equal(build({ kind: 'hyperlink', data: 'example.com' }).domain, 'example.com')
        for (const url of ['javascript:alert(1)', 'data:image/svg+xml,bad', 'file:///private', 'invalid']) {
            const output = build({ kind: 'hyperlink', data: url })
            assert.equal(output.domain, undefined)
            assert.equal(output.image, undefined)
            assert.equal(output.blocks.length, 0)
        }
    })
    await check('image metadata authorizes only the current room and ignores URLs', () => {
        const output = build({ kind: 'image', data: 'constella://uploads/assets/room-one/asset-one.webp', metadata: {
            name: 'Image', type: 'IMAGE/WEBP', originalHash: 'abc', originalWidth: 1200, originalHeight: '900', size: -1,
            previewUrl: 'https://untrusted.example/image'
        } }, { roomId: 'room-one' })
        assert.equal(output.image.assetId, 'asset-one')
        assert.equal(output.image.roomId, 'room-one')
        assert.equal(output.image.cacheable, true)
        assert.equal(output.image.version, 'abc')
        assert.equal(output.image.width, 1200)
        assert.equal(output.image.height, undefined)
        assert.equal(output.image.size, undefined)
        assert.equal(output.image.type, 'image/webp')
        assert.equal('previewUrl' in output.image, false)
        assert.equal(build({ kind: 'image', metadata: { assetId: 'asset', roomId: 'other' } }, { roomId: 'current' }).image.cacheable, false)
        assert.equal(build({ kind: 'image', metadata: { assetId: 'asset', roomId: 'current' } }).image.cacheable, false)
        assert.equal(build({ kind: 'image', metadata: { assetId: '../escape' } }, { roomId: 'current' }).image.cacheable, false)
        assert.equal(build({ kind: 'image', data: '/api/v1/rooms/room-one/assets/asset-two/preview' }, { roomId: 'room-one' }).image.assetId, 'asset-two')
    })

    // This narrow asynchronous IndexedDB fixture verifies the actual method's
    // control flow. Real Chromium cache behavior remains covered by test:image-cache.
    const scope = { serverUrl: 'https://fixture.example', userId: 'fixture-user', roomId: 'room-one', assetId: 'asset-one' }
    let cacheEntry
    let beforeSuccess
    const blob = new Blob(['fixture'], { type: 'image/webp' })
    const service = new ImageCacheService({ maxAgeMs: 10000 })
    let requestedKey = ''
    service.db = async () => ({
        transaction: (_store, mode) => {
            assert.equal(mode, 'readonly')
            return { objectStore: () => ({ get: (key) => {
                requestedKey = key
                const request = {}
                queueMicrotask(() => {
                    if (beforeSuccess) beforeSuccess()
                    request.result = cacheEntry
                    request.onsuccess()
                })
                return request
            } }) }
        }
    })
    const originalFetch = global.fetch
    let fetchCalls = 0
    global.fetch = () => { fetchCalls += 1; throw new Error('A cache-only lookup must not fetch') }
    try {
        await check('cache-only hit respects preview variant and scope', async () => {
            cacheEntry = { ...scope, version: 'v1', variant: 'preview', blob, lastAccess: Date.now() }
            assert.equal(await service.getCached({ ...scope, version: 'v1', variant: 'preview' }), blob)
            assert.ok(requestedKey.includes('preview%3Av1'))
            assert.ok(requestedKey.includes('fixture-user'))
        })
        await check('cache-only miss, expiry and changed version never fetch', async () => {
            cacheEntry = undefined
            assert.equal(await service.getCached({ ...scope, version: 'v2', variant: 'preview' }), null)
            assert.ok(requestedKey.endsWith('preview%3Av2'))
            cacheEntry = { ...scope, version: 'v1', blob, lastAccess: Date.now() - 10001 }
            assert.equal(await service.getCached({ ...scope, version: 'v1' }), null)
            cacheEntry = { ...scope, version: 'v1', blob: 'not a Blob', lastAccess: Date.now() }
            assert.equal(await service.getCached({ ...scope, version: 'v1' }), null)
            cacheEntry = { ...scope, version: 'v1', blob, lastAccess: NaN }
            assert.equal(await service.getCached({ ...scope, version: 'v1' }), null)
            cacheEntry = { ...scope, userId: 'wrong-user', version: 'v1', blob, lastAccess: Date.now() }
            assert.equal(await service.getCached({ ...scope, version: 'v1' }), null)
            cacheEntry = { ...scope, version: 'wrong-version', blob, lastAccess: Date.now() }
            assert.equal(await service.getCached({ ...scope, version: 'v1' }), null)
            assert.equal(fetchCalls, 0)
        })
        await check('cache-only in-flight clear and unlisted asset are rejected', async () => {
            cacheEntry = { ...scope, version: 'v1', blob, lastAccess: Date.now() }
            beforeSuccess = () => { service.cacheGeneration += 1 }
            assert.equal(await service.getCached({ ...scope, version: 'v1' }), null)
            beforeSuccess = undefined
            service.isListedAsset = () => false
            assert.equal(await service.getCached({ ...scope, version: 'v1' }), null)
            assert.equal(fetchCalls, 0)
        })
        await check('cache-only unavailable database yields a placeholder', async () => {
            const unavailable = new ImageCacheService()
            unavailable.db = async () => { throw new Error('Unavailable') }
            assert.equal(await unavailable.getCached({ ...scope, version: 'v1' }), null)
            assert.equal(fetchCalls, 0)
        })
    } finally { global.fetch = originalFetch }
    const files = ['src/utils/nodeHoverPreview.ts', 'src/services/imageCache.ts', 'scripts/validate-hover-preview.cjs']
    const evidence = {
        timestamp: new Date().toISOString(), passed: true,
        scope: 'Production pure adapter; production cache-only read with isolated asynchronous IDB fixture (not a browser or actual user cache)',
        cases: results,
        hashes: Object.fromEntries(files.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(webRoot, file))).digest('hex')]))
    }
    fs.mkdirSync(evidenceDir, { recursive: true })
    fs.writeFileSync(path.join(evidenceDir, 'adapter-result.json'), `${JSON.stringify(evidence, null, 2)}\n`)
    console.log(`${results.length} hover-preview adapter/cache-only cases passed.`)
}

main().catch(error => {
    fs.mkdirSync(evidenceDir, { recursive: true })
    fs.writeFileSync(path.join(evidenceDir, 'adapter-result.json'), `${JSON.stringify({ timestamp: new Date().toISOString(), passed: false, cases: results, error: error.stack }, null, 2)}\n`)
    console.error(error)
    process.exitCode = 1
})
