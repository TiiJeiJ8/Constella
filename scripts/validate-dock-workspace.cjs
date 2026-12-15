const assert = require('node:assert/strict')
const path = require('node:path')
const context = require('./test-support/run-context.cjs').regressionContext('dock-workspace')
const { launch, until, sleep, write } = require('./test-support/app-harness.cjs').createHarness(context)

async function main() {
    await require('./test-support/runtime-build.cjs').ensureBuild(context)
    let app
    const checks = []
    try {
        app = await launch('dock-workspace')
        const { c } = app
        await app.account('owner')
        await app.createRoom('Dock 工作区转场回归')
        await app.login()

        const logoutIcon = await c.eval(`(() => {
            const button = document.querySelector('.dock .exit-btn svg')
            if (!button) return null
            const bounds = button.getBoundingClientRect()
            return { width: bounds.width, height: bounds.height, paths: button.querySelectorAll('path').length }
        })()`)
        assert(logoutIcon && logoutIcon.width > 0 && logoutIcon.height > 0 && logoutIcon.paths > 0, 'Dock logout icon must render a visible SVG')
        await c.shot(path.join(app.sceneDir, 'dock-logout-icon.png'))
        await c.click('.dock .exit-btn')
        const menuLogout = await c.eval(`(() => {
            const button = document.querySelector('.exit-menu .menu-item')
            const icon = button?.querySelector('svg')
            return { visible: Boolean(button?.getBoundingClientRect().width), paths: icon?.querySelectorAll('path').length || 0 }
        })()`)
        assert(menuLogout.visible && menuLogout.paths > 0, 'Dock logout menu icon must render')
        await c.click('.dock .exit-btn')
        checks.push({ name: 'Dock logout button and menu share a visible logout SVG', passed: true, logoutIcon, menuLogout })

        await c.eval(`(() => {
            window.__dockWorkspaceRoot = document.querySelector('.room-workspace-view')
            window.__dockWorkspaceTransitions = []
            window.__dockWorkspaceObserver = new MutationObserver(records => {
                for (const record of records) {
                    for (const name of record.target.classList || []) {
                        if (name.startsWith('room-content-')) window.__dockWorkspaceTransitions.push(name)
                    }
                }
            })
            window.__dockWorkspaceObserver.observe(window.__dockWorkspaceRoot, { subtree: true, attributes: true, attributeFilter: ['class'] })
        })()`)

        async function navigate(title, selector, text) {
            await c.eval('window.__dockWorkspaceTransitions = []')
            await c.click(`.dock .dock-item[title="${title}"]`)
            await until(() => c.eval(`window.__dockWorkspaceTransitions.includes('room-content-leave-active')`), `${title} starts room content transition`, 4000)
            await until(() => c.eval(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); return Boolean(element && (${text === null ? 'true' : `element.innerText.includes(${JSON.stringify(text)})`})); })()`), `${title} content ready`)
            const stable = await c.eval(`document.querySelector('.room-workspace-view') === window.__dockWorkspaceRoot`)
            assert(stable, `${title} must reuse the mounted workspace`)
            assert.equal(await c.exists('.view-loading'), false, `${title} must not flash the outer loading state`)
            return { title, transition: 'room-content-leave-active', workspaceStable: stable }
        }

        const recent = await navigate('最近使用', '.ct-room-collection-empty', '还没有访问过任何房间')
        const favorites = await navigate('我的收藏', '.ct-room-collection-empty', '还没有收藏任何房间')
        const rooms = await navigate('房间列表', '.rooms-view', null)
        await c.eval('window.__dockWorkspaceObserver.disconnect()')
        checks.push({ name: 'Rooms, Recent and Favorites reuse workspace and run inner content transitions', passed: true, transitions: [recent, favorites, rooms] })

        let pausedSettingsRequest
        c.on('Fetch.requestPaused', request => { pausedSettingsRequest = request })
        await c.call('Fetch.enable', { patterns: [{ urlPattern: '*SettingsPanel*', requestStage: 'Request' }] })
        await c.click('.dock .settings-btn')
        await until(() => pausedSettingsRequest, 'deferred SettingsPanel module request', 15000)
        const loadingSurface = await c.eval(`(() => {
            const status = document.querySelector('.settings-loading-status')
            const bounds = status?.getBoundingClientRect()
            return {
                pendingDialog: Boolean(document.querySelector('.settings-pending')),
                errorDialog: Boolean(document.querySelector('.settings-error')),
                settingsPanel: Boolean(document.querySelector('.settings-panel')),
                statusBounds: bounds ? { width: bounds.width, height: bounds.height } : null
            }
        })()`)
        assert.equal(loadingSurface.pendingDialog, false)
        assert.equal(loadingSurface.errorDialog, false)
        assert.equal(loadingSurface.settingsPanel, false)
        assert(loadingSurface.statusBounds && loadingSurface.statusBounds.width <= 1 && loadingSurface.statusBounds.height <= 1, 'Loading status must be screen-reader-only')
        await c.shot(path.join(app.sceneDir, 'settings-first-load-no-modal.png'))
        await c.press('Escape')
        await until(() => c.eval(`!document.querySelector('.settings-panel') && !document.querySelector('.settings-error') && document.activeElement === document.querySelector('.dock .settings-btn')`), 'Escape closes pending settings and restores focus')
        await c.call('Fetch.continueRequest', { requestId: pausedSettingsRequest.requestId })
        await sleep(700)
        await c.call('Fetch.disable')
        await c.click('.dock .settings-btn')
        await until(() => c.exists('.settings-panel'), 'settings opens after the deferred module resolves', 15000)
        await c.shot(path.join(app.sceneDir, 'settings-open.png'))
        checks.push({ name: 'First lazy Settings open shows no temporary dialog; Escape closes safely and focus returns', passed: true, loadingSurface, escapedWhileDeferred: true, reopenedAfterResolve: true })

        const sourceGuard = app.sourceGuard()
        assert.deepEqual(sourceGuard.changed, [])
        const result = { passed: true, at: new Date().toISOString(), buildId: context.buildId, runId: context.runId, checks, sceneDir: app.sceneDir, sourceGuard }
        write(path.join(context.verificationRoot, 'result.json'), result)
        console.log(JSON.stringify(result, null, 2))
    } catch (error) {
        await app?.c.shot(path.join(app.sceneDir, 'failure.png')).catch(() => {})
        write(path.join(context.verificationRoot, 'result.json'), { passed: false, at: new Date().toISOString(), error: error.stack, checks, sceneDir: app?.sceneDir })
        throw error
    } finally {
        await app?.close()
    }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
