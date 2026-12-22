const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function pauseSurface(name) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const panel = document.querySelector('[data-motion-surface="' + name + '"]');
    const shell = document.querySelector('[data-motion-proxy="' + name + '"]');
    if (!panel || !shell) throw Error('Missing live surface transition: ' + name);
    window.prototypeSurfaceAnimations = document.getAnimations().filter((animation) => {
        const target = animation.effect?.target;
        return (
            animation.effect.getComputedTiming().iterations !== Infinity &&
            (target === panel ||
                target === shell ||
                shell.contains(target) ||
                target.classList.contains('prototype-surface-symbol'))
        );
    });
    window.prototypeSurfaceAnimations.forEach((animation) => animation.pause());
    const box = (element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x, y, width, height };
    };
    return {
        panel: box(panel),
        animations: window.prototypeSurfaceAnimations.length,
    };
}

async function inspectSurfaceMotion(
    client,
    evidence,
    settleUi,
    theme,
    { label = theme, captureFrames = theme === 'dark' } = {},
) {
    await client.call('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: 4,
        y: 90,
    });
    await settleUi();
    const cases = [
        {
            name: 'assistant',
            trigger: '.prototype-assistant-bubble',
            panel: '.prototype-assistant',
            close: '[aria-label="收起助手"]',
        },
        {
            name: 'room-chat',
            trigger: '.prototype-room-chat',
            panel: '.chat-panel',
            close: '.chat-panel .close-btn',
        },
        {
            name: 'properties',
            trigger: '.prototype-property-trigger',
            panel: '.right-panel',
            close: '.collapse-btn-inline',
        },
    ];
    const records = [];
    const begin = async (selector, name) => {
        await client.eval(
            '(() => { const e = document.querySelector(' +
                JSON.stringify(selector) +
                '); e.focus({preventScroll:true}); e.click(); })()',
        );
        return client.eval('(' + pauseSurface.toString() + ')(' + JSON.stringify(name) + ')');
    };
    const sample = async (name, time) =>
        client.eval(
            'window.prototypeSurfaceAnimations.forEach(a => a.currentTime=' +
                time +
                '); new Promise(resolve => requestAnimationFrame(() => { const s=document.querySelector(\'[data-motion-proxy="' +
                name +
                '"]\'),p=document.querySelector(\'[data-motion-surface="' +
                name +
                '"]\'),r=s.getBoundingClientRect(),c=getComputedStyle(p),m=new DOMMatrixReadOnly(c.transform);resolve({x:r.x,y:r.y,width:r.width,height:r.height,radius:getComputedStyle(s).borderRadius,clip:c.clipPath,opacity:Number(c.opacity),scale:[m.a,m.d]}); }));',
        );
    const finish = async () => {
        await client.eval('window.prototypeSurfaceAnimations.forEach(a => a.finish());');
        await settleUi();
        assert.equal(
            await client.exists('.prototype-surface-shell'),
            false,
            'No orphaned motion shell',
        );
    };
    const sameBox = (actual, expected, label, tolerance = 0.7) => {
        for (const property of ['x', 'y', 'width', 'height'])
            assert(
                Math.abs(actual[property] - expected[property]) <= tolerance,
                label + ' ' + property + ': ' + actual[property] + ' vs ' + expected[property],
            );
    };
    for (const surface of cases) {
        const entryHidden = () =>
            client.eval(
                '(() => { const e = document.querySelector(' +
                    JSON.stringify(surface.trigger) +
                    '); return getComputedStyle(e).visibility === "hidden" && e.inert; })()',
            );
        const anchor = await client.eval(
            '(() => {const {x,y,width,height}=document.querySelector(' +
                JSON.stringify(surface.trigger) +
                ').getBoundingClientRect();return {x,y,width,height}})()',
        );
        const opening = await begin(surface.trigger, surface.name);
        assert(opening.animations >= 3);
        const panel = opening.panel;
        const clip = {
            x: Math.max(0, Math.min(anchor.x, panel.x) - 10),
            y: Math.max(0, Math.min(anchor.y, panel.y) - 10),
            width:
                Math.max(anchor.x + anchor.width, panel.x + panel.width) -
                Math.max(0, Math.min(anchor.x, panel.x) - 10) +
                10,
            height:
                Math.max(anchor.y + anchor.height, panel.y + panel.height) -
                Math.max(0, Math.min(anchor.y, panel.y) - 10) +
                10,
            scale: 1,
        };
        const frames = path.join(evidence, surface.name + '-' + label + '-transition-frames');
        if (captureFrames) fs.mkdirSync(frames, { recursive: true });
        let frame = 0;
        const capture = async () => {
            if (!captureFrames) return;
            const image = await client.call('Page.captureScreenshot', {
                format: 'png',
                clip,
            });
            fs.writeFileSync(
                path.join(frames, String(frame++).padStart(3, '0') + '.png'),
                Buffer.from(image.data, 'base64'),
            );
        };
        const openSamples = [];
        for (const time of captureFrames
            ? [0, 40, 80, 120, 160, 200, 240, 280, 320, 360, 399]
            : [0, 90, 399]) {
            openSamples.push({ time, ...(await sample(surface.name, time)) });
            assert.equal(
                await entryHidden(),
                true,
                surface.name + ' entry is hidden throughout opening at ' + time,
            );
            await capture();
        }
        sameBox(openSamples[0], anchor, surface.name + ' starts at its entry');
        sameBox(openSamples.at(-1), panel, surface.name + ' opens to its panel');
        assert(
            openSamples[1].width > Math.min(anchor.width, panel.width) + 1 &&
                openSamples[1].width < Math.max(anchor.width, panel.width) - 1,
            'Intermediate width is animated',
        );
        assert(
            openSamples.every(
                (row) => Math.abs(row.scale[0] - 1) < 0.001 && Math.abs(row.scale[1] - 1) < 0.001,
            ),
            'Panel text is never scaled',
        );
        await finish();
        assert.equal(
            await entryHidden(),
            true,
            surface.name + ' expanded panel consumes its entry',
        );
        await client.shot(path.join(evidence, surface.name + '-' + label + '-open.png'));
        assert.equal(
            await client.eval(
                '(() => { const p=document.querySelector(' +
                    JSON.stringify(surface.panel) +
                    '),r=p.getBoundingClientRect();return r.x>=0 && r.y>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1; })()',
            ),
            true,
            surface.name + ' stays inside viewport',
        );
        assert.equal(
            await client.eval(
                'document.querySelector(' +
                    JSON.stringify(surface.trigger) +
                    ').hasAttribute("data-surface-hidden")',
            ),
            true,
        );
        if (surface.name === 'assistant')
            assert.equal(
                await client.eval(
                    'document.querySelectorAll(".prototype-assistant .assistant-face").length',
                ),
                1,
                'Only the heading keeps a face',
            );
        const closing = await begin(surface.close, surface.name);
        const closeSamples = [];
        for (const time of captureFrames
            ? [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 299]
            : [0, 70, 299]) {
            closeSamples.push({ time, ...(await sample(surface.name, time)) });
            assert.equal(
                await entryHidden(),
                true,
                surface.name + ' entry stays hidden throughout closing',
            );
            await capture();
        }
        sameBox(closeSamples[0], closing.panel, surface.name + ' closes from full panel');
        sameBox(closeSamples.at(-1), anchor, surface.name + ' returns to entry');
        await finish();
        assert.equal(
            await client.exists(surface.trigger),
            true,
            surface.name + ' entry returns after closing',
        );
        assert.equal(await client.exists(surface.panel), false, surface.name + ' closes');
        assert.equal(
            await client.eval(
                'document.activeElement === document.querySelector(' +
                    JSON.stringify(surface.trigger) +
                    ')',
            ),
            true,
            surface.name + ' close restores focus to entry',
        );

        // Reverse while the shell is in flight, then reverse it again.
        await begin(surface.trigger, surface.name);
        const before = await sample(surface.name, 70);
        await client.eval(
            'document.querySelector(\'[data-motion-proxy="' +
                surface.name +
                '"]\').dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));',
        );
        await client.eval(
            '(' + pauseSurface.toString() + ')(' + JSON.stringify(surface.name) + ')',
        );
        sameBox(await sample(surface.name, 0), before, surface.name + ' reverses without jumping');
        const beforeReopen = await sample(surface.name, 80);
        await client.eval(
            'document.querySelector(\'[data-motion-proxy="' +
                surface.name +
                '"]\').dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));',
        );
        await client.eval(
            '(' + pauseSurface.toString() + ')(' + JSON.stringify(surface.name) + ')',
        );
        sameBox(
            await sample(surface.name, 0),
            beforeReopen,
            surface.name + ' reopens without jumping',
        );
        await finish();
        await client.press('Escape');
        await settleUi();
        assert.equal(
            await client.exists(surface.panel),
            false,
            surface.name + ' closes with Escape',
        );
        records.push({
            name: surface.name,
            theme,
            opening: openSamples,
            closing: closeSamples,
            reversible: true,
            focusRestored: true,
            textUnscaled: true,
            entryConsumed: true,
            escapeCloses: true,
            capturedFrames: frame,
            frameDirectory: path.basename(frames),
        });
    }
    await client.call('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    for (const surface of cases) {
        await client.click(surface.trigger);
        assert.equal(await client.exists(surface.panel), true);
        assert.equal(await client.exists('.prototype-surface-shell'), false);
        await client.click(surface.close);
        assert.equal(await client.exists(surface.panel), false);
    }
    await client.call('Emulation.setEmulatedMedia', { features: [] });
    fs.writeFileSync(
        path.join(evidence, 'surface-motion-' + label + '.json'),
        JSON.stringify({ passed: true, theme, records, reducedMotion: true }, null, 2),
    );
    return { theme, records, reducedMotion: true };
}

module.exports = { inspectSurfaceMotion };
