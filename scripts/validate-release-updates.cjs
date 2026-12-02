const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')

const sourcePath = path.join(__dirname, '..', 'src', 'utils', 'releaseUpdates.ts')
const source = fs.readFileSync(sourcePath, 'utf8')
const compiled = ts.transpileModule(source, {
    compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true
    }
}).outputText
const testModule = new Module(sourcePath, module)
testModule.filename = sourcePath
testModule.paths = Module._nodeModulePaths(path.dirname(sourcePath))
testModule._compile(compiled, sourcePath)
const {
    compareVersions,
    evaluateLatestRelease,
    extractReleaseSummary,
    lookupLatestRelease,
    shouldShowAutomaticUpdateNotice
} = testModule.exports

function response({ status = 200, ok = status >= 200 && status < 300, body = {}, etag = null } = {}) {
    return {
        status,
        ok,
        headers: { get: name => name.toLowerCase() === 'etag' ? etag : null },
        json: async () => body
    }
}

async function main() {
    assert.equal(compareVersions('v1.4.2', '1.4.2'), 0)
    assert.equal(compareVersions('1.4.2', '1.4.2-beta.1'), 1)
    assert.equal(shouldShowAutomaticUpdateNotice({ remindAfterDate: null, ignoredVersion: '1.5.0' }, '1.5.0'), false)

    const latestRelease = {
        tag_name: 'v1.5.0',
        draft: false,
        prerelease: false,
        published_at: '2026-11-30T00:00:00Z',
        body: '## 咱更新了啥？\n- 新增图片查看器\n- 修复同步\n## Windows 包体积对比\nignored'
    }
    let requestInit
    const latest = await lookupLatestRelease({
        url: 'https://example.invalid/latest',
        currentVersion: 'v1.4.2',
        locale: 'zh-CN',
        fetcher: async (_url, init) => {
            requestInit = init
            return response({ body: latestRelease, etag: 'release-etag' })
        }
    })
    assert.equal(latest.result.status, 'update-available')
    assert.equal(latest.result.update.latestVersion, '1.5.0')
    assert.equal(latest.result.update.releaseUrl, 'https://github.com/TiiJeiJ8/Constella/releases/tag/v1.5.0')
    assert.deepEqual(latest.result.update.summary, ['• 新增图片查看器', '• 修复同步'])
    assert.deepEqual(latest.cache, { etag: 'release-etag', release: latestRelease })
    assert.equal(latest.cacheUpdated, true)
    assert.equal(requestInit.headers.Accept, 'application/vnd.github+json')

    const sameVersion = evaluateLatestRelease({ ...latestRelease, tag_name: '1.4.2' }, '1.4.2', 'en-US')
    assert.equal(sameVersion.status, 'up-to-date')
    assert.equal(evaluateLatestRelease({ ...latestRelease, prerelease: true }, '1.4.2', 'en-US').status, 'up-to-date')
    assert.equal(evaluateLatestRelease({ ...latestRelease, draft: true }, '1.4.2', 'en-US').status, 'up-to-date')
    assert.equal(evaluateLatestRelease({ ...latestRelease, tag_name: 'latest' }, '1.4.2', 'en-US').status, 'unavailable')

    const cached = { etag: 'cached-tag', release: latestRelease }
    let conditionalHeaders
    const notModified = await lookupLatestRelease({
        url: 'https://example.invalid/latest',
        currentVersion: '1.4.2',
        locale: 'en-US',
        cached,
        fetcher: async (_url, init) => {
            conditionalHeaders = init.headers
            return response({ status: 304, ok: false })
        }
    })
    assert.equal(conditionalHeaders['If-None-Match'], 'cached-tag')
    assert.equal(notModified.result.status, 'update-available')
    assert.equal(notModified.cacheUpdated, false)

    const serverError = await lookupLatestRelease({
        url: 'https://example.invalid/latest', currentVersion: '1.4.2', locale: 'en-US', cached,
        fetcher: async () => response({ status: 503, ok: false })
    })
    assert.equal(serverError.result.status, 'unavailable')
    assert.equal(serverError.cacheUpdated, false)
    assert.deepEqual(serverError.cache, cached, 'A failed request preserves ETag cache for the next check')

    const noCacheError = await lookupLatestRelease({
        url: 'https://example.invalid/latest', currentVersion: '1.4.2', locale: 'en-US',
        fetcher: async () => { throw new Error('simulated offline') }
    })
    assert.equal(noCacheError.result.status, 'unavailable')

    const malformed = await lookupLatestRelease({
        url: 'https://example.invalid/latest', currentVersion: '1.4.2', locale: 'en-US', cached,
        fetcher: async () => response({ body: { tag_name: 'oops' } })
    })
    assert.equal(malformed.result.status, 'unavailable')
    assert.equal(malformed.cacheUpdated, false)

    const today = new Date(2026, 11, 1, 23, 59)
    const tomorrow = new Date(2026, 11, 2, 0, 1)
    assert.equal(shouldShowAutomaticUpdateNotice({ remindAfterDate: '2026-12-01', ignoredVersion: null }, '1.5.0', today), false)
    assert.equal(shouldShowAutomaticUpdateNotice({ remindAfterDate: '2026-12-01', ignoredVersion: null }, '1.5.0', tomorrow), true)
    assert.equal(shouldShowAutomaticUpdateNotice({ remindAfterDate: null, ignoredVersion: 'v1.5.0' }, '1.5.1', today), true)
    assert.equal(shouldShowAutomaticUpdateNotice({ remindAfterDate: null, ignoredVersion: 'v1.5.0' }, '1.4.9', today), true)
    assert.deepEqual(extractReleaseSummary("## What's changed\n- **Viewer** and `cache`\n## Downloads\nignored", 'en-US'), ['• Viewer and cache'])
    assert.deepEqual(extractReleaseSummary("### What's changed\n- wrong level", 'en-US'), [])

    console.log('Release update simulated-response checks passed (response, ETag, locale, date and version policies).')
}

main().catch(error => {
    console.error(error)
    process.exitCode = 1
})
