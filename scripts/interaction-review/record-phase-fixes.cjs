// Final targeted full-application checks. All data and profiles are synthetic.
const assert = require('node:assert/strict')
const path = require('node:path')
const { scenario, settings, closeSettings, record, networkLedger,
    installUpdateFixture, restoreUpdateFixture, developmentFixture } = require('./record-shell-supplement.cjs')
const { seedNodes, until, sleep, write } = require('./common.cjs')

const selected = process.argv.slice(2).find(arg => !arg.startsWith('--context=')) || 'all'
async function retry(mode) {
    const canvas = mode === 'canvas-settings'
    const rooms = mode === 'room-settings'
    const isView = mode === 'view'
    await scenario('phase-retry-' + mode, {}, async (app, r) => {
        const c = app.c
        await app.home()
        if (canvas || rooms) {
            await app.login()
        }
        if (canvas) {
            app.room = await app.createRoom('重试合成房间')
            await until(() => c.exists('.room-card .card-body'), 'room list refresh', 14000)
            await c.click('.room-card .card-body')
            await until(() => c.exists('.canvas-area'), 'canvas before settings retry')
        }
        const ledger = await networkLedger(c)
        const chunk = isView ? 'AboutView-' : 'SettingsPanel-'
        await c.call('Network.setBlockedURLs', { urls: ['*' + chunk + '*.js'] })
        if (isView) await c.click('.info-btn')
        else if (canvas) {
            if (!await c.exists('.canvas-topbar button[title="设置"]')) await c.click('.canvas-topbar .menu-toggle')
            await c.click('.canvas-topbar button[title="设置"]')
        } else if (rooms) await c.click('.dock button[title="设置"]')
        else await c.click('.settings-btn')
        await until(() => c.exists(isView ? '#startup-actions:not([hidden])' : '.settings-pending .async-content-state[role="alert"]'), 'actual module failure')
        await record(app, r, isView ? 'SHELL-009' : 'SHELL-095', async () => {
            const beforeOrigin = await c.eval('performance.timeOrigin')
            await c.call('Network.setBlockedURLs', { urls: [] })
            if (isView) await c.click('#startup-retry')
            else await c.textClick('重试', '.settings-pending button')
            await until(() => c.exists(isView ? '.about-view' : '.settings-panel'), 'retry restores intended view', 25000)
            const state = await c.eval(`({timeOrigin:performance.timeOrigin,about:!!document.querySelector('.about-view'),settings:!!document.querySelector('.settings-panel'),canvas:!!document.querySelector('.canvas-area'),viewMarker:sessionStorage.getItem('constella.lazy-module-retry.view'),settingsMarker:sessionStorage.getItem('constella.lazy-module-retry.settings')})`)
            assert.notEqual(state.timeOrigin, beforeOrigin, 'the failed ESM cache is escaped by a real reload')
            assert.equal(state.viewMarker, null)
            assert.equal(state.settingsMarker, null)
            if (canvas) assert(state.canvas && state.settings)
            if (rooms) assert(await c.exists('.room-workspace-view'))
            if (!canvas && !rooms && !isView) assert(await c.exists('.home-view'))
            await sleep(800)
            assert.equal(await c.eval('performance.timeOrigin'), state.timeOrigin, 'no reload loop')
            if (process.argv.includes('--close-focus') && !isView) {
                await c.press('Escape')
                await until(async () => !await c.exists('.settings-panel'), 'settings closes after retry')
                const openerSelector = canvas ? '.canvas-topbar .menu-toggle' : rooms ? '.dock button[title="设置"]' : '.home-view .settings-btn'
                await until(() => c.eval(`document.activeElement===document.querySelector(${JSON.stringify(openerSelector)})`), 'retry restores a connected settings entry focus', 2500)
            }
            return { ...state, reloaded: true, matchingSuccessfulRequests: ledger.responses.filter(e => e.path.includes(chunk) && e.status === 200).length }
        }, { title: '真实模块失败解除后恢复：' + mode, fixesIssueKeys: ['dynamic-import-retry'] })
    })
}

async function plugins() {
    await scenario('phase-plugin-isolation', {}, async (app, r) => {
        const c = app.c
        await app.home(); await app.login()
        app.room = await app.createRoom('插件错误隔离合成房间')
        await settings(c, 'developer')
        if (!await c.eval('document.querySelector("#settings-section-developer .setting-item:nth-child(2) input").checked')) await c.click('#settings-section-developer .setting-item:nth-child(2) .toggle-switch')
        await c.click('.settings-nav button[aria-controls="settings-section-plugins"]')
        await until(() => c.exists('#settings-section-plugins .plugin-refresh-btn'))
        await record(app, r, 'SHELL-144', async () => {
            await c.textClick('插件诊断', '#settings-section-plugins .plugin-tab')
            assert((await c.text()).includes('当前没有插件诊断'))
            const fixtures = [developmentFixture(app, 'synthetic-kind-conflict', 'text', `export default {render(){return null}}`),
                developmentFixture(app, 'synthetic-module-error', 'synthetic-module-error', `throw new Error('Synthetic development renderer evaluation fault');export default {render(){return null}}`)]
            write(path.join(app.profile, 'plugins/development.json'), fixtures)
            await c.click('#settings-section-plugins .plugin-refresh-btn')
            await sleep(1000)
            await c.textClick('插件诊断', '#settings-section-plugins .plugin-tab')
            const present = await c.exists('#settings-section-plugins .plugin-diagnostics')
            assert(present)
            assert((await c.eval('document.querySelector(".plugin-diagnostics").textContent')).includes('synthetic-kind-conflict'), 'conflict diagnostic content retained')
            await sleep(900)
            assert(await c.exists('#settings-section-plugins .plugin-diagnostics'))
            assert((await c.eval('document.querySelector(".plugin-diagnostics").textContent')).includes('synthetic-kind-conflict'), 'diagnostic survives async refresh')
            await c.textClick('内置节点', '#settings-section-plugins .plugin-tab')
            assert(await c.eval(`[...document.querySelectorAll('#settings-section-plugins .plugin-kind')].some(e=>e.textContent.trim()==='text')`))
            return { emptyState: true, diagnosticsStable: true, builtinTextRetained: true }
        }, { title: '诊断页签空态、冲突刷新及稳定性', fixesIssueKeys: ['plugin-conflict-diagnostic-disappears'] })
        await closeSettings(c)
        await until(() => c.exists('.room-card .card-body'), 'room refresh', 14000)
        await c.click('.room-card .card-body'); await until(() => c.exists('.canvas-area'))
        let seed
        try {
            await record(app, r, 'SHELL-144', async () => {
                seed = await seedNodes(app, [{ id: 'phase-error-plugin', content: { kind: 'synthetic-module-error', data: '合成错误模块' } },
                    { id: 'phase-safe-text', x: 460, content: { kind: 'text', data: '普通节点仍然可用' } }])
                await until(() => c.exists('.plugin-renderer-error'), 'local plugin error placeholder')
                assert(!await c.exists('#startup-actions:not([hidden])'), 'handled plugin load failure must not activate the global startup failure layer')
                assert(await c.exists('.node-content-overlay[data-node-id="phase-safe-text"]'))
                // The canvas is still entering when the failed async renderer
                // first resolves. Wait for the topbar's real input position.
                await sleep(700)
                await settings(c, 'plugins')
                await c.textClick('插件诊断', '#settings-section-plugins .plugin-tab')
                const diagnostics = await c.eval('document.querySelector("#settings-section-plugins .plugin-diagnostics").textContent')
                assert(diagnostics.includes('synthetic-module-error'))
                const diagnosticCards = await c.eval(`[...document.querySelectorAll('.plugin-diagnostics article')].filter(e=>e.textContent.includes('Synthetic development renderer evaluation fault')||e.textContent.includes('synthetic-module-error')).length`)
                assert.equal(diagnosticCards, 1, 'single diagnostic for one failed renderer')
                const toastCount = await c.eval(`[...document.querySelectorAll('.toast-message')].filter(e=>/插件|renderer/i.test(e.textContent)).length`)
                assert(toastCount <= 1, 'no duplicate error toasts')
                assert(!await c.exists('#startup-actions:not([hidden])'))
                return { localError: true, otherNodeVisible: true, settingsOperable: true, diagnosticCards, toastCount, moduleFailure: 'actual file module load in HTTP production renderer; OS/file deployment acceptance not implied' }
            }, { title: '错误插件局部展示且不阻挡应用', fixesIssueKeys: ['plugin-error-global-overlay'] })
        } finally { seed?.close() }
    })
}

async function updateFocus() {
    await scenario('phase-update-focus', { holdEntry: true }, async (app, r) => {
        const c = app.c
        await installUpdateFixture(app); app.releaseEntry(); await app.home()
        try {
            await until(() => c.exists('.update-dialog')); await c.press('Escape')
            await until(async () => !await c.exists('.update-overlay'))
            await settings(c, 'about')
            await record(app, r, 'SHELL-159', async () => {
                const checks = []
                for (const close of ['escape', 'button', 'escape']) {
                    await c.click('.update-check-setting button'); await until(() => c.exists('.update-dialog'))
                    if (close === 'escape') await c.press('Escape')
                    else await c.click('.update-close')
                    await until(async () => !await c.exists('.update-overlay'))
                    await until(() => c.eval('document.activeElement===document.querySelector(".update-check-setting button")'), 'restore original update button')
                    checks.push({ close, focusReturned: true })
                }
                return { checks, transport: 'exact synthetic release response through real main/preload', nativeInput: false }
            }, { title: '手动更新Escape、关闭按钮及重开回焦', fixesIssueKeys: ['update-notice-opener-focus'] })
        } finally { await restoreUpdateFixture(app) }
    })
}
async function main() {
    if (selected === 'all' || selected === 'retry') for (const mode of ['view', 'home-settings', 'room-settings', 'canvas-settings']) await retry(mode)
    if (selected === 'all' || selected === 'plugins') await plugins()
    if (selected === 'all' || selected === 'focus') await updateFocus()
}
main().catch(error => { console.error(error.stack); process.exitCode = 1 })
