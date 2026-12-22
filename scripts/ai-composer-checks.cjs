const assert = require("node:assert/strict");
const path = require("node:path");
const { until } = require("./test-support/app-harness.cjs");

// Real pointer/keyboard checks on the production pane and editors, using only
// the existing in-memory room and synthetic SSE transport.
exports.run = async ({ client, evidence }) => {
  const shot = (name) =>
    client.shot(path.join(evidence, "composer-" + name + ".png"));
  const settled = (selector) =>
    until(
      () =>
        client.eval(
          "(()=>{const e=document.querySelector(" +
            JSON.stringify(selector) +
            ');return e&&!e.className.includes("ai-popover-enter")})()',
        ),
      selector + " settled",
    );
  const gone = (selector) =>
    until(
      async () => !(await client.exists(selector)),
      selector + " dismissed",
    );
  const result = {
    scenario: "composer-regression",
    passed: false,
    actualCanvasView: true,
    realCdpInput: true,
  };
  await client.size(1440, 1000);
  await client.eval("aiWorkspaceCases.prepareComposerCase()");
  try {
    await client.eval(
      'import("/src/utils/theme.ts").then(m=>m.setTheme("light"))',
    );
    await client.click(".canvas-assistant-orb");
    await until(
      () =>
        client.eval(
          'document.querySelector(".canvas-assistant")?.dataset.motionState==="open"',
        ),
      "assistant open",
    );
    await client.eval(
      'window.composerMotion=[];window.composerObserver=new MutationObserver(()=>{for(const e of document.querySelectorAll(".ai-popover-enter-active,.ai-popover-leave-active")){composerMotion.push({kind:e.classList.contains("ai-history-popover")?"history":"options",phase:e.classList.contains("ai-popover-enter-active")?"enter":"leave",duration:getComputedStyle(e).transitionDuration})}});composerObserver.observe(document.querySelector(".ai-workspace-pane"),{subtree:true,attributes:true,attributeFilter:["class"],childList:true})',
    );
    await client.click(".ai-chat-options-trigger");
    await settled(".ai-chat-options-panel");
    result.optionsHit = await client.eval(
      '(()=>{const p=document.querySelector(".ai-chat-options-panel"),r=document.querySelector(".ai-history-trigger").getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,b=p.getBoundingClientRect();return {overlap:x>b.left&&x<b.right&&y>b.top&&y<b.bottom,panelHit:p.contains(document.elementFromPoint(x,y))}})()',
    );
    assert.deepEqual(result.optionsHit, { overlap: true, panelHit: true });
    await shot("options-layer");
    await client.press("Escape");
    await gone(".ai-chat-options-panel");
    assert(
      await client.eval(
        'document.activeElement===document.querySelector(".ai-chat-options-trigger")',
      ),
    );
    await client.click(".ai-history-trigger");
    await settled(".ai-history-popover");
    await client.press("Escape");
    await gone(".ai-history-popover");
    const motion = await client.eval("composerMotion");
    for (const kind of ["options", "history"])
      for (const phase of ["enter", "leave"]) {
        assert(
          motion.some(
            (sample) =>
              sample.kind === kind &&
              sample.phase === phase &&
              sample.duration
                .split(",")
                .every((value) => Number.parseFloat(value) === 0.13),
          ),
          kind + " " + phase + " uses the short transition",
        );
      }
    result.popovers = {
      milliseconds: 130,
      optionsEnterLeave: true,
      historyEnterLeave: true,
      escapeFocus: true,
    };

    await client.call("Emulation.setEmulatedMedia", { features: [] });
    await client.click(".ai-model-reasoning-trigger");
    await until(
      () => client.exists(".ai-reasoning-back"),
      "combined model and reasoning picker",
    );
    result.reasoning = { themes: [] };
    for (const theme of ["light", "dark"]) {
      await client.eval(
        `import('/src/utils/theme.ts').then(m => m.setTheme('${theme}'))`,
      );
      const appearance = await client.eval(`(() => {
        const popup = document.querySelector('.ai-model-reasoning-popover');
        const panel = popup.querySelector('.ai-reasoning-panel');
        const outer = popup.getBoundingClientRect(), inner = panel.getBoundingClientRect();
        return {
          theme: document.documentElement.dataset.theme,
          contained: inner.top >= outer.top && inner.bottom <= outer.bottom && inner.left >= outer.left && inner.right <= outer.right,
          height: outer.height,
          labels: popup.querySelectorAll('.ai-reasoning-level-labels').length,
          rail: getComputedStyle(popup.querySelector('.ai-reasoning-rail')).backgroundColor,
          buttons: [...popup.querySelectorAll('.ai-reasoning-back,.ai-reasoning-auto')].map(e => getComputedStyle(e).borderWidth),
        };
      })()`);
      assert(appearance.contained && appearance.height > 80);
      assert.equal(appearance.labels, 0);
      assert.deepEqual(appearance.buttons, ["0px", "0px"]);
      assert.equal(
        appearance.rail,
        theme === "light" ? "rgb(228, 231, 237)" : "rgb(53, 54, 58)",
      );
      for (const selector of [".ai-reasoning-back", ".ai-reasoning-auto"]) {
        const point = await client.rect(selector);
        await client.call("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: point.x,
          y: point.y,
        });
        assert.equal(
          await client.eval(
            `getComputedStyle(document.querySelector('${selector}')).borderWidth`,
          ),
          "0px",
          theme + " hovered control stays borderless",
        );
      }
      result.reasoning.themes.push(appearance);
      await shot("reasoning-" + theme);
    }
    await client.eval(
      "import('/src/utils/theme.ts').then(m => m.setTheme('light'))",
    );
    await client.eval("document.querySelector('.ai-reasoning-range').focus()");
    for (const [key, value] of [
      ["Home", 0],
      ["ArrowRight", 1],
      ["ArrowRight", 2],
      ["ArrowRight", 3],
      ["ArrowLeft", 2],
      ["End", 3],
    ]) {
      await client.press(key);
      assert.equal(
        await client.eval(
          "document.querySelector('.ai-reasoning-range').value",
        ),
        String(value),
        "Reasoning keyboard changes exactly one level for " + key,
      );
    }
    const track = await client.rect(".ai-reasoning-track");
    await client.call("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: track.left + 15,
      y: track.y,
    });
    await client.call("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: track.left + 15,
      y: track.y,
      button: "left",
      clickCount: 1,
    });
    for (const position of [0.25, 0.5, 0.75, 1])
      await client.call("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: track.left + 15 + (track.width - 30) * position,
        y: track.y,
        button: "left",
        buttons: 1,
      });
    await client.call("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: track.left + track.width - 15,
      y: track.y,
      button: "left",
      clickCount: 1,
    });
    await until(
      () =>
        client.eval(
          "document.querySelector('.ai-reasoning-range').value === '3' && document.querySelectorAll('.ai-reasoning-dots > .is-filled').length === 4",
        ),
      "real pointer drag reaches the final reasoning stop",
    );
    result.reasoning.keyboardSingleStep = true;
    result.reasoning.realPointerDrag = true;
    await shot("reasoning-drag");
    result.reasoning.widths = [];
    for (const width of [406, 320]) {
      await client.press("Escape");
      await gone(".ai-model-reasoning-popover");
      await client.size(width, 800);
      await client.click(".ai-model-reasoning-trigger");
      await until(
        () =>
          client.eval(
            "Boolean(document.querySelector('.ai-reasoning-range')) && !document.querySelector('.ai-selector-popover-enter-active')",
          ),
        "narrow reasoning popover settled",
      );
      const bounds = await client.eval(`(() => {
        const p = document.querySelector('.ai-model-reasoning-popover').getBoundingClientRect();
        const r = document.querySelector('.ai-reasoning-rail').getBoundingClientRect();
        const k = document.querySelector('.ai-reasoning-knob').getBoundingClientRect();
        return { width: innerWidth, left: p.left, right: p.right, top: p.top, bottom: p.bottom, knobContained: k.left >= r.left - 1 && k.right <= r.right + 1 };
      })()`);
      assert(
        bounds.left >= 0 &&
          bounds.right <= width &&
          bounds.top >= 0 &&
          bounds.bottom <= 800 &&
          bounds.knobContained,
      );
      result.reasoning.widths.push(bounds);
      await shot("reasoning-" + width);
    }
    await client.press("Escape");
    await gone(".ai-model-reasoning-popover");
    await client.size(1440, 1000);
    await client.click(".ai-model-reasoning-trigger");
    await until(
      () => client.exists(".ai-reasoning-back"),
      "reasoning picker restored",
    );
    await client.click(".ai-reasoning-back");
    await until(
      () =>
        client.exists(
          ".ai-model-reasoning-popover .ai-model-page input[type=search]",
        ),
      "searchable model picker",
    );
    result.modelPicker = await client.eval(
      '(()=>{const p=document.querySelector(".ai-model-reasoning-popover .ai-model-page"),s=getComputedStyle(document.querySelector(".ai-model-reasoning-popover")),rule=[...document.styleSheets].flatMap(x=>{try{return [...x.cssRules]}catch{return []}}).find(x=>x.selectorText===".ai-selector-popover-enter-active");return {search:Boolean(p.querySelector("input[type=search]")),options:p.querySelectorAll("[role=option]").length,transition:s.transitionDuration,declaredTransition:rule?.style.transition||"",opacity:s.opacity}})()',
    );
    assert(result.modelPicker.search && result.modelPicker.options > 0);
    assert(
      result.modelPicker.transition === "0s" ||
        result.modelPicker.declaredTransition.includes("120ms"),
      "The combined selector uses a short popover transition: " +
        result.modelPicker.declaredTransition,
    );
    await shot("model-picker");
    await client.press("Escape");
    await until(
      () =>
        client.eval(
          '!document.querySelector(".ai-model-reasoning-popover")&&document.querySelector(".canvas-assistant").dataset.motionState==="open"',
        ),
      "Escape closes only the picker",
    );

    await client.fill(".ai-instruction", "@排");
    await until(
      () => client.exists(".ai-node-mention-menu [role=option]"),
      "filtered node suggestions",
    );
    assert.equal(
      await client.eval(
        'document.querySelectorAll(".ai-node-mention-menu [role=option]").length',
      ),
      1,
    );
    await shot("node-reference");
    await client.press("Enter");
    await gone(".ai-node-mention-menu");
    assert.equal(
      await client.eval('document.querySelector(".ai-instruction").value'),
      "@排序示例 ",
    );
    await client.call("Input.insertText", {
      text: "请说明实现和提前结束条件。",
    });
    assert.equal(
      await client.eval(
        'document.querySelectorAll(".ai-material-chip").length',
      ),
      1,
    );
    await client.click(".ai-send-button");
    await until(
      () => client.exists(".ai-code-block .hljs-keyword"),
      "completed highlighted reply",
    );
    const requests = await client.eval("aiWorkspaceCases.surfaceRequests()");
    assert.equal(requests.length, 1);
    const material = JSON.parse(requests[0].messages[1].content).materials;
    assert.equal(material.length, 1);
    assert(material[0].text.includes("请核对冒泡排序的实现。"));
    result.reference = {
      keyboardSelection: true,
      exactSourceInRequest: true,
      materialCount: 1,
    };
    const code = await client.eval(
      'document.querySelector(".ai-code-block code").textContent',
    );
    assert(
      code.startsWith("def bubble_sort(values):\n") &&
        code.endsWith("    return values\n"),
    );
    assert.equal(
      await client.eval(
        'document.querySelectorAll(".ai-answer-sources").length',
      ),
      1,
      "Newly sent source snapshots render reactively",
    );
    await client.eval(
      'document.querySelector(".ai-code-block").scrollIntoView({block:"center"})',
    );
    await shot("light-code");
    await client.click(".ai-code-block [data-ai-code-action=wrap]");
    assert.equal(
      await client.eval(
        'getComputedStyle(document.querySelector(".ai-code-block pre")).whiteSpace',
      ),
      "pre-wrap",
    );
    await client.eval(
      'window.composerClipboard=Object.getOwnPropertyDescriptor(navigator,"clipboard");window.composerCopied=null;Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.composerCopied=text}}})',
    );
    try {
      await client.click(".ai-code-block [data-ai-code-action=copy]");
      await until(
        () =>
          client.eval(
            'document.querySelector(".ai-code-block [data-ai-code-action=copy]").getAttribute("aria-label")==="代码已复制"',
          ),
        "copy feedback",
      );
      assert.equal(await client.eval("composerCopied"), code);
    } finally {
      await client.eval(
        'if(composerClipboard)Object.defineProperty(navigator,"clipboard",composerClipboard);else Reflect.deleteProperty(navigator,"clipboard");delete window.composerClipboard;delete window.composerCopied',
      );
    }
    result.code = {
      syntaxHighlighting: true,
      exactCopy: true,
      copyFeedback: true,
      wrapComputed: true,
      noRunButton: true,
    };
    for (const [theme, width] of [
      ["dark", 1440],
      ["light", 480],
      ["dark", 320],
    ]) {
      await client.size(width, 1000);
      await client.eval(
        'import("/src/utils/theme.ts").then(m=>m.setTheme(' +
          JSON.stringify(theme) +
          "))",
      );
      await client.eval("new Promise(resolve=>setTimeout(resolve,350))");
      await client.eval(
        'document.querySelector(".ai-code-block").scrollIntoView({block:"center"})',
      );
      const layout = await client.eval(
        '(()=>{const pane=document.querySelector(".canvas-assistant").getBoundingClientRect(),pre=document.querySelector(".ai-code-block pre"),body=document.querySelector(".ai-result-section").getBoundingClientRect(),scroll=document.querySelector(".ai-workspace-scroll").getBoundingClientRect();return {inside:pane.left>=0&&pane.right<=innerWidth+1,overflow:pre.scrollWidth-pre.clientWidth,whiteSpace:getComputedStyle(pre).whiteSpace,leftGutter:body.left-scroll.left+parseFloat(getComputedStyle(document.querySelector(".ai-result-section")).paddingLeft)}})()',
      );
      assert(
        layout.inside &&
          layout.overflow <= 1 &&
          layout.whiteSpace === "pre-wrap" &&
          layout.leftGutter >= 16,
        JSON.stringify(layout),
      );
      await shot(theme + "-code-" + width);
    }
    await client.size(1440, 1000);
    await client.click(".ai-heading-actions button[aria-label]");
    await until(
      () =>
        client.eval(
          'document.querySelector(".canvas-assistant").dataset.motionState==="closed"',
        ),
      "assistant closed for editor review",
    );
    for (const kind of ["text", "markdown"]) {
      await client.eval(
        "aiWorkspaceCases.prepareSurfaceEditor(" +
          JSON.stringify(kind) +
          ",false)",
      );
      const prefix = kind === "text" ? "text" : "md";
      const ask = "." + prefix + "-next-ai-ask";
      assert.equal(
        await client.eval(
          "getComputedStyle(document.querySelector(" +
            JSON.stringify(ask + " .assistant-face") +
            ")).width",
        ),
        "21px",
      );
      assert(
        await client.eval(
          "Boolean(document.querySelector(" +
            JSON.stringify(ask) +
            ').getAttribute("aria-label"))',
        ),
      );
      await shot(kind + "-editor-1440");
      await client.size(480, 850);
      const narrow = await client.eval(
        "(()=>{const b=document.querySelector(" +
          JSON.stringify(ask) +
          '),r=b.getBoundingClientRect();return {inside:r.left>=0&&r.right<=innerWidth,face:b.querySelector(".assistant-face").getBoundingClientRect().width}})()',
      );
      assert(narrow.inside && narrow.face === 21);
      await shot(kind + "-editor-480");
      await client.click("." + prefix + "-next-close");
      await gone(ask);
      await client.size(1440, 1000);
    }
    result.editors = {
      textFace: true,
      markdownFace: true,
      widths: [1440, 480],
      accessibleLabels: true,
    };

    await client.call("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await client.click(".canvas-assistant-orb");
    await until(
      () =>
        client.eval(
          'document.querySelector(".canvas-assistant").dataset.motionState==="open"',
        ),
      "reduced motion assistant",
    );
    await client.click(".ai-chat-options-trigger");
    await settled(".ai-chat-options-panel");
    assert.equal(
      await client.eval(
        'getComputedStyle(document.querySelector(".ai-chat-options-panel")).transitionDuration',
      ),
      "0s",
    );
    await client.press("Escape");
    await gone(".ai-chat-options-panel");
    await client.click(".ai-model-reasoning-trigger");
    await settled(".ai-model-reasoning-popover");
    assert.equal(
      await client.eval(
        'getComputedStyle(document.querySelector(".ai-model-reasoning-popover")).transitionDuration',
      ),
      "0s",
    );
    result.reducedMotion = true;
    const snapshot = await client.eval("aiWorkspaceCases.surfaceSnapshot()");
    assert.deepEqual(snapshot, { requests: 1, graphWrites: 0, errors: [] });
    return {
      ...result,
      passed: true,
      generationRequests: 1,
      graphWrites: 0,
      paidRequests: 0,
    };
  } finally {
    await client.eval(
      "window.composerObserver?.disconnect();delete window.composerObserver;delete window.composerMotion",
    );
    await client.call("Emulation.setEmulatedMedia", { features: [] });
    await client.eval("aiWorkspaceCases.closeSurfaceCase()");
  }
};
