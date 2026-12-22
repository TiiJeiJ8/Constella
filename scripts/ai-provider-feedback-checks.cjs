const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { until } = require('./test-support/app-harness.cjs')

exports.run = async ({ client, evidence, invoke, catalogs, posts }) => {
    await client.size(1440, 1000)
    await client.eval('import("/src/utils/theme.ts").then(m=>m.setTheme("light"))')
    const settle = () => client.eval('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    await client.eval('window.feedbackToasts=[];import("/src/utils/useToast.ts").then(m=>{const recorder={};for(const type of ["success","error","info","warning"])recorder[type]=message=>{window.feedbackToasts.push({type,message});return window.feedbackToasts.length};m.setToastInstance(recorder)})')
    const identityHelp = await client.eval('document.querySelector(".ai-provider-header button").title')
    assert(identityHelp.includes('Constella') && identityHelp.includes('供应商'))
    assert.equal(await client.eval('document.querySelector(".ai-default-model[aria-pressed=true]").querySelectorAll("svg").length'), 1)
    await client.click('.ai-model-options > summary')
    const motion = await client.eval('(()=>{const e=document.querySelector(".ai-model-options-content"),s=getComputedStyle(e);return {name:s.animationName,duration:s.animationDuration,open:e.parentElement.open}})()')
    assert.equal(motion.open, true); assert.notEqual(motion.name, 'none')
    await client.shot(path.join(evidence, 'feedback-provider-popover-light.png'))
    const blank = await client.eval('(()=>{const r=document.querySelector(".settings-header").getBoundingClientRect();return {x:r.x+r.width*0.7,y:r.y+r.height/2}})()')
    await client.mouse(blank.x, blank.y); await settle()
    assert.equal(await client.eval('document.querySelector(".ai-model-options").open'), false)
    assert(await client.exists('.settings-overlay'))
    await client.click('.ai-model-options > summary')
    await client.press('Escape'); await settle()
    assert.equal(await client.eval('document.querySelector(".ai-model-options").open'), false)
    assert(await client.exists('.settings-overlay'))
    assert(await client.eval('document.activeElement===document.querySelector(".ai-model-options > summary")'))
    const before = catalogs().length
    await client.click('.ai-refresh-models')
    await until(async () => catalogs().length === before + 1 && await client.eval('!document.querySelector(".ai-refresh-models").disabled'), 'refresh and toast')
    const toasts = await client.eval('window.feedbackToasts')
    assert.equal(toasts.length, 1); assert.equal(toasts[0].type, 'success')
    await client.click('.ai-assistant-toggle'); await settle()
    assert.equal(await client.eval('localStorage.getItem("constella.ai.assistant.enabled.v1")'), 'false')
    await until(async () => !(await client.exists('.canvas-assistant-orb')), 'assistant disable transition')
    assert.equal(await client.exists('.canvas-assistant-orb'), false)
    await client.shot(path.join(evidence, 'feedback-assistant-disabled-setting.png'))
    await client.click('.ai-assistant-toggle'); await settle()
    assert(await client.exists('.canvas-assistant-orb'))
    await client.eval('import("/src/utils/theme.ts").then(m=>m.setTheme("dark"))')
    await client.shot(path.join(evidence, 'feedback-provider-dark.png'))
    await invoke('closeSettings')
    await client.eval('import("/scripts/ai-home-cases.ts").then(m=>{window.feedbackHome=m;return m.setLocale("zh-CN")})')
    await client.click('.menu-toggle')
    await until(() => client.exists('.lang-icon'), 'Canvas language')
    const metrics = '(selector)=>{const e=document.querySelector(selector),b=e.closest("button"),r=e.getBoundingClientRect(),q=b.getBoundingClientRect(),s=getComputedStyle(e),p=getComputedStyle(b);return {text:e.textContent.trim(),width:q.width,height:q.height,border:p.borderWidth,font:s.fontSize,weight:s.fontWeight,line:s.lineHeight,letter:s.letterSpacing,centerX:r.x+r.width/2-q.x-q.width/2,centerY:r.y+r.height/2-q.y-q.height/2}}'
    const language = { canvas: {}, home: {} }
    for (const [key, locale, label] of [['zh', 'zh-CN', '中'], ['en', 'en-US', 'EN']]) {
        await client.eval('feedbackHome.setLocale(' + JSON.stringify(locale) + ')'); await client.move(700, 900); await settle()
        language.canvas[key] = await client.eval('(' + metrics + ')(".lang-icon")')
        await client.shot(path.join(evidence, 'feedback-canvas-language-' + key + '.png'))
        assert.equal(language.canvas[key].text, label)
    }
    await client.eval('feedbackHome.mount()')
    for (const [key, locale] of [['zh', 'zh-CN'], ['en', 'en-US']]) {
        await client.eval('feedbackHome.setLocale(' + JSON.stringify(locale) + ')'); await client.move(700, 900); await settle()
        language.home[key] = await client.eval('(' + metrics + ')("#ai-home-fixture .lang-text")')
        for (const [name, value] of Object.entries(language.home[key])) {
            if (typeof value === 'number') assert(Math.abs(value - language.canvas[key][name]) < 0.1, 'Language control geometry: ' + name)
            else assert.equal(value, language.canvas[key][name], 'Language control typography: ' + name)
        }
        await client.shot(path.join(evidence, 'feedback-home-language-' + key + '.png'))
    }
    assert.deepEqual(await client.eval('feedbackHome.renderingErrors'), [])
    await client.eval('feedbackHome.unmount();feedbackHome.setLocale("zh-CN")')
    await client.eval('import("/src/utils/theme.ts").then(m=>m.setTheme("light"))')
    await invoke('openSettings')
    assert.equal(posts().length, 0)
    const result = { scenario: 'web-feedback-settings-and-home', passed: true, actualSettingsPanel: true, actualCanvasView: true, actualHomeView: true, browser: 'Microsoft Edge headless', svgDefaultStar: true, outsideDismiss: true, escapeOnlyDismissesPopover: true, focusRestored: true, motion, refresh: { gets: 1, toasts }, identityHelp, actualPreferenceSwitch: true, language, externalRequests: 0, paidRequests: 0, generationPosts: 0 }
    fs.writeFileSync(path.join(evidence, 'feedback-settings.json'), JSON.stringify(result, null, 2))
    return result
}

exports.lifecycle = async ({ client, evidence, invoke, posts, network, held, load }) => {
    const before = posts().length
    network.hold = true
    const task = await invoke('beginCanvasTask')
    await invoke('confirmTask')
    await until(() => posts().length === before + 1 && held.length, 'stream for actual preference switch')
    const activeStream = held.at(-1)
    await invoke('openSettings')
    await client.click('.ai-assistant-toggle')
    await until(() => activeStream.observed.closed, 'settings switch aborts the actual stream')
    await until(async () => !await client.exists('.canvas-assistant-orb,.ai-workspace-pane'), 'assistant has finished fading out')
    activeStream.finish()
    network.hold = false
    await client.click('.ai-assistant-toggle')
    await invoke('closeSettings')
    await invoke('showPanel')
    const recovered = await invoke('stoppedSnapshot')
    assert.equal(recovered.body, 'web-generated-first')
    assert.equal(recovered.stopped, true)
    assert.equal(await client.eval('document.querySelector(".ai-workspace-pane").dataset.activeTaskId'), task.taskId)
    await client.shot(path.join(evidence, 'feedback-preference-restores-stopped-chat.png'))
    await invoke('openSettings')
    await client.click('.ai-assistant-toggle')
    await client.call('Page.reload')
    await until(() => client.eval('document.readyState === "complete" && typeof window.aiProviderWeb === "undefined"'), 'preference browser reload')
    await load()
    assert.equal(await client.exists('.canvas-assistant-orb'), false, 'Disabled preference survives an actual browser reload')
    await invoke('openSettings')
    assert.equal(await client.eval('document.querySelector(".ai-assistant-toggle").checked'), false)
    await client.click('.ai-assistant-toggle')
    await invoke('closeSettings')
    assert(await client.exists('.canvas-assistant-orb'))
    return { scenario: 'web-assistant-settings-lifecycle', passed: true, realSettingsSwitch: true, activeHttpStreamAborted: true, stoppedConversationPreserved: true, lateTailIgnored: true, browserReloadPreference: true, generationPosts: 1, graphWrites: 0 }
}
