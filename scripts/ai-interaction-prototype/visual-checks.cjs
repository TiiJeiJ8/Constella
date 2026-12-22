const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

async function browserFaceProbe() {
    const root = document.querySelector('.prototype-assistant-bubble .assistant-face');
    const sample = async (selector, property, times) => {
        const element = root.querySelector(selector);
        const animation = element.getAnimations().find((item) => item.effect.target === element);
        if (!animation) throw Error('Missing expression animation: ' + selector);
        const previous = animation.currentTime;
        animation.pause();
        const values = [];
        for (const time of times) {
            animation.currentTime = time;
            await new Promise((resolve) => requestAnimationFrame(resolve));
            values.push(getComputedStyle(element).getPropertyValue(property));
        }
        animation.currentTime = previous;
        animation.play();
        return values;
    };
    return {
        design: root.dataset.faceDesign,
        blink: await sample('.assistant-face-eye-left', 'transform', [0, 2352]),
        glance: await sample('.assistant-face-glance', 'transform', [0, 2400]),
        nose: await sample('.assistant-face-nose', 'transform', [0, 2856]),
    };
}

async function inspectFace(client) {
    const orb = await client.rect('.prototype-assistant-bubble');
    assert(Math.abs(orb.width - orb.height) < 0.5, 'Assistant entry is circular');
    assert(orb.width >= 52 && orb.width <= 64, 'Assistant entry stays compact');
    const samples = await client.eval('(' + browserFaceProbe.toString() + ')()');
    assert.equal(samples.design, 'constella-orb');
    for (const part of ['blink', 'glance', 'nose']) {
        assert.notEqual(samples[part][0], samples[part][1], part + ' must move independently');
    }
    await client.move(orb.x - 150, orb.y - 80);
    const gaze = () =>
        client.eval(
            'document.querySelector(".prototype-assistant-bubble .assistant-face").style.getPropertyValue("--face-look-x")',
        );
    const waitFrame = () =>
        client.eval(
            'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))',
        );
    await waitFrame();
    const left = await gaze();
    const neutral = await client.eval(
        'getComputedStyle(document.querySelector(".prototype-assistant-bubble .assistant-face-mouth")).d',
    );
    await client.move(orb.x + orb.width / 2 + 8, orb.y);
    await waitFrame();
    assert.equal(
        await client.eval(
            'document.querySelector(".prototype-assistant-bubble .assistant-face").dataset.expression',
        ),
        'idle',
        'Nearby pointer keeps neutral expression',
    );
    await client.move(orb.x + 18, orb.y - 20);
    await waitFrame();
    const right = await gaze();
    assert(parseFloat(left) < 0 && parseFloat(right) > 0, 'Eyes follow both pointer directions');
    assert.equal(
        await client.eval(
            'document.querySelector(".prototype-assistant-bubble .assistant-face").dataset.expression',
        ),
        'smiling',
    );
    const smile = await client.eval(`(async () => {
    const e=document.querySelector('.prototype-assistant-bubble .assistant-face-mouth');
    const a=e.getAnimations().find(a=>a.transitionProperty==='d');
    if(!a)throw Error('Missing smooth hover mouth transition');
    a.pause();const duration=a.effect.getComputedTiming().duration, values=[];
    for(const t of [0,200,400,639]){a.currentTime=t;await new Promise(r=>requestAnimationFrame(r));values.push(getComputedStyle(e).d)}
    a.finish();return {duration,values};
  })()`);
    assert.equal(smile.duration, 640);
    assert.equal(smile.values[0], neutral);
    assert.equal(
        new Set(smile.values).size,
        4,
        'Smile interpolates through intermediate mouth shapes',
    );
    samples.mouth = [neutral, smile.values.at(-1)];
    samples.hoverSmile = {
        duration: smile.duration,
        samples: smile.values,
        neutralAtRest: true,
        hoverOnly: true,
    };
    await client.call('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await waitFrame();
    assert.equal(
        await client.eval(
            'document.querySelector(".prototype-assistant-bubble .assistant-face").style.getPropertyValue("--face-look-x")',
        ),
        '0.00px',
    );
    assert.equal(
        await client.eval(
            '[...document.querySelectorAll(".assistant-face svg g,.assistant-face svg path")].every(element => getComputedStyle(element).animationName === "none")',
        ),
        true,
    );
    await client.call('Emulation.setEmulatedMedia', { features: [] });
    await client.move(700, 70);
    return {
        ...samples,
        pointerGaze: [left, right],
        circularOrb: true,
        reducedMotion: true,
    };
}

async function inspectOrbTheme(client, expected) {
    const palette = await client.eval(
        '(() => {const s=getComputedStyle(document.querySelector(".prototype-assistant-bubble"));return {theme:document.documentElement.dataset.theme,color:s.color,background:s.backgroundImage,border:s.borderColor,shadow:s.boxShadow,tokens:Object.fromEntries(["peak","mid","base","edge","face"].map(name=>[name,s.getPropertyValue("--orb-"+name).trim()]))};})()',
    );
    assert.equal(palette.theme, expected);
    const luminance = (hex) => {
        const rgb = hex
            .replace('#', '')
            .match(/../g)
            .map((value) => parseInt(value, 16) / 255)
            .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
        return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    };
    const face = luminance(palette.tokens.face);
    palette.contrast = Object.fromEntries(
        ['peak', 'mid', 'base', 'edge'].map((name) => {
            const surface = luminance(palette.tokens[name]);
            const ratio = (Math.max(face, surface) + 0.05) / (Math.min(face, surface) + 0.05);
            assert(ratio >= 4.5, expected + ' face contrast at ' + name + ': ' + ratio);
            return [name, Number(ratio.toFixed(2))];
        }),
    );
    return palette;
}

function browserControls(scope, prefix) {
    let id = 0;
    return [...document.querySelectorAll(scope + ' button,' + scope + ' summary')]
        .filter((element) => {
            const r = element.getBoundingClientRect();
            return (
                !element.disabled &&
                r.width &&
                r.height &&
                r.x >= 0 &&
                r.y >= 0 &&
                r.right <= innerWidth &&
                r.bottom <= innerHeight &&
                element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
            );
        })
        .map((element) => {
            element.dataset.hoverCheck = prefix + '-' + id++;
            return {
                id: element.dataset.hoverCheck,
                label:
                    element.getAttribute('aria-label') ||
                    element.textContent.trim().slice(0, 32) ||
                    element.className,
            };
        });
}

async function inspectHover(client, scope, settleUi, label) {
    await client.move(8, 8);
    await settleUi();
    const controls = await client.eval(
        '(' +
            browserControls.toString() +
            ')(' +
            JSON.stringify(scope) +
            ',' +
            JSON.stringify(label) +
            ')',
    );
    const records = [];
    assert(controls.length > 0, 'No controls found in ' + label);
    for (const control of controls) {
        const selector = '[data-hover-check="' + control.id + '"]';
        const dimensions = () =>
            client.eval(
                '(() => {const e=document.querySelector(' +
                    JSON.stringify(selector) +
                    '),s=getComputedStyle(e),m=new DOMMatrix(s.transform);return {width:e.offsetWidth,height:e.offsetHeight,angle:Math.atan2(m.b,m.a)*180/Math.PI};})()',
            );
        await client.move(8, 8);
        await settleUi();
        const before = await client.rect(selector);
        const beforeLayout = await dimensions();
        await client.move(before.x, before.y);
        await settleUi();
        const after = await client.rect(selector);
        const afterLayout = await dimensions();
        const stable =
            Math.abs(beforeLayout.width - afterLayout.width) < 1 &&
            Math.abs(beforeLayout.height - afterLayout.height) < 1 &&
            Math.abs(beforeLayout.angle - afterLayout.angle) < 0.25;
        assert(
            stable,
            label +
                ': hover distorts ' +
                control.label +
                ' from ' +
                before.width +
                'x' +
                before.height +
                ' to ' +
                after.width +
                'x' +
                after.height,
        );
        const visible = await client.eval(
            '(() => {const e=document.querySelector(' +
                JSON.stringify(selector) +
                '),r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()',
        );
        assert(visible, label + ': hovered control moved away from pointer: ' + control.label);
        records.push({
            label: control.label,
            width: after.width,
            height: after.height,
            layout: afterLayout,
        });
    }
    await client.move(8, 8);
    await settleUi();
    return { label, checked: records.length, controls: records };
}

async function captureOrb(client, filename, selector = '.prototype-assistant-bubble') {
    const orb = await client.rect(selector);
    const image = await client.call('Page.captureScreenshot', {
        format: 'png',
        clip: {
            x: orb.left - 8,
            y: orb.top - 8,
            width: orb.width + 16,
            height: orb.height + 16,
            scale: 3,
        },
    });
    fs.writeFileSync(filename, Buffer.from(image.data, 'base64'));
}

async function captureFaceMotion(client, evidence, theme) {
    const directory = 'assistant-motion-' + theme + '-frames';
    const frames = path.join(evidence, directory);
    fs.mkdirSync(frames, { recursive: true });
    const orb = await client.rect('.prototype-assistant-bubble');
    await client.move(700, 70);
    await client.eval(
        'window.prototypeFaceCapture = document.querySelector(".prototype-assistant-bubble").getAnimations({subtree:true}).filter(animation=>animation.effect.getComputedTiming().iterations === Infinity);window.prototypeFaceCapture.forEach(animation=>animation.pause());',
    );
    for (let frame = 0; frame < 64; frame++) {
        if (frame === 16 || frame === 40) {
            await client.move(frame === 16 ? orb.x : 700, frame === 16 ? orb.y : 70);
            await client.eval(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))).then(()=>{
        window.prototypeExpressionCapture=document.querySelector('.prototype-assistant-bubble').getAnimations({subtree:true}).filter(a=>a.effect.getComputedTiming().iterations!==Infinity);
        window.prototypeExpressionCapture.forEach(a=>a.pause());
      })`);
        }
        if (frame >= 16) {
            await client.eval(
                'window.prototypeExpressionCapture.forEach(a=>a.currentTime=' +
                    Math.min(640, (frame - (frame < 40 ? 16 : 40)) * 125) +
                    ')',
            );
        }
        await client.eval(
            'window.prototypeFaceCapture.forEach(animation=>animation.currentTime=' +
                frame * 125 +
                ');new Promise(resolve=>requestAnimationFrame(resolve));',
        );
        await captureOrb(client, path.join(frames, String(frame).padStart(3, '0') + '.png'));
    }
    await client.eval(
        'window.prototypeFaceCapture.forEach(animation=>animation.play());window.prototypeExpressionCapture?.forEach(a=>a.finish());delete window.prototypeFaceCapture;delete window.prototypeExpressionCapture;',
    );
    return {
        frames: 64,
        millisecondsPerFrame: 125,
        directory,
        theme,
        expressionTimeline: { hoverStartsAtMs: 2000, hoverEndsAtMs: 5000, transitionMs: 640 },
        source: 'Browser SVG animation frames sampled at fixed timeline positions',
    };
}

module.exports = {
    inspectFace,
    inspectHover,
    inspectOrbTheme,
    captureOrb,
    captureFaceMotion,
};
