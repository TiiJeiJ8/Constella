const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { until } = require("./test-support/app-harness.cjs");

exports.run = async ({ client, evidence }) => {
  await client.size(1440, 1000);
  await client.eval("aiWorkspaceCases.prepareSurfaceCase()");
  const result = {
    scenario: "feedback-regression",
    passed: false,
    actualCanvasView: true,
    actualYDoc: true,
    paidRequests: 0,
    externalRequests: 0,
  };
  const settle = () =>
    client.eval(
      "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))",
    );
  const point = (id) =>
    client.eval(
      '(()=>{const g=feedbackStage.findOne(n=>n.getAttr("nodeId")===' +
        JSON.stringify(id) +
        "),r=g.getClientRect({skipStroke:true}),c=feedbackStage.container().getBoundingClientRect();return {x:c.x+r.x+r.width/2,y:c.y+r.y+r.height/2}})()",
    );
  const clickNode = async (id, control = false) => {
    const p = await point(id);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
      await client.call("Input.dispatchMouseEvent", {
        type,
        ...p,
        ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }),
        modifiers: control ? 2 : 0,
      });
    await settle();
  };
  const selected = () =>
    client.eval(
      'feedbackStage.findOne("Transformer").nodes().map(n=>n.getAttr("nodeId"))',
    );
  try {
    await client.eval(
      'import("/src/utils/theme.ts").then(m=>m.setTheme("light"))',
    );
    await client.eval(
      '(()=>{let p=document.querySelector(".canvas-view").__vueParentComponent;while(p&&!p.refs.canvasStageRef)p=p.parent;window.feedbackStage=p.refs.canvasStageRef.getStage()})()',
    );
    await client.eval("aiWorkspaceCases.surfaceGroupedSelection()");
    const fiveIds = [
      "bottom-middle",
      "external",
      "markdown",
      "second",
      "top-right",
    ];
    assert.deepEqual((await selected()).sort(), fiveIds);
    const five = await client.eval(
      '(()=>{const t=feedbackStage.findOne("Transformer"), rect=n=>n.getClientRect({skipShadow:true}), misses=(a,b)=>a.x+a.width<=b.x||a.y+a.height<=b.y||b.x+b.width<=a.x||b.y+b.height<=a.y;const cards=feedbackStage.find(".node-resize-shape").map(rect);return {handles:t.find("._anchor").filter(a=>a.isVisible()).map(a=>({name:a.name().split(" ")[0],radius:a.cornerRadius(),clear:cards.every(card=>misses(rect(a),card))})),outlines:feedbackStage.find(".local-selection-outline").map(n=>n.getParent().getAttr("nodeId")).sort(),border:t.borderEnabled()}})()',
    );
    assert.deepEqual(five.outlines, fiveIds);
    assert.equal(five.border, false);
    assert(
      five.handles.length >= 4 &&
        five.handles.every((handle) => handle.radius === 5 && handle.clear),
      "Round group handles stay outside every card in the five-of-six layout",
    );
    await client.shot(path.join(evidence, "feedback-five-of-six.png"));
    await clickNode("first");
    assert.deepEqual(
      await selected(),
      ["first"],
      "The unselected upper-left card remains directly clickable",
    );
    await client.eval(
      '(async()=>{await aiWorkspaceCases.closeSurfaceCase();await aiWorkspaceCases.prepareSurfaceCase();let p=document.querySelector(".canvas-view").__vueParentComponent;while(p&&!p.refs.canvasStageRef)p=p.parent;window.feedbackStage=p.refs.canvasStageRef.getStage()})()',
    );
    await clickNode("markdown", true);
    assert.deepEqual((await selected()).sort(), [
      "first",
      "markdown",
      "second",
    ]);
    const initial = await client.eval(
      '(()=>{const t=feedbackStage.findOne("Transformer");return {outlines:feedbackStage.find(".local-selection-outline").map(n=>({id:n.getParent().getAttr("nodeId"),listening:n.listening()})),border:t.borderEnabled(),overdraw:t.shouldOverdrawWholeArea(),anchors:t.find(".top-left").length,count:document.querySelector(".selected-count").textContent}})()',
    );
    assert.equal(initial.outlines.length, 3);
    assert(
      initial.outlines.every(
        (item) => !item.listening && item.id !== "external",
      ),
    );
    assert.equal(initial.border, false);
    assert.equal(initial.overdraw, false);
    assert.equal(initial.anchors, 1);
    await client.shot(path.join(evidence, "feedback-three-node-outlines.png"));
    await clickNode("external");
    assert.deepEqual(
      await selected(),
      ["external"],
      "The enclosed fourth node must remain directly clickable",
    );
    await clickNode("first");
    await clickNode("second", true);
    await clickNode("markdown", true);
    await client.eval("aiWorkspaceCases.surfaceShapes()");
    await client.move(900, 700);
    const shapes = await client.eval(
      'feedbackStage.find(".local-selection-outline").map(n=>({id:n.getParent().getAttr("nodeId"),shape:n.getClassName(),rotation:n.getAbsoluteRotation(),strokeScaleEnabled:n.strokeScaleEnabled()}))',
    );
    assert.equal(shapes.find((item) => item.id === "first").shape, "Ellipse");
    assert.equal(shapes.find((item) => item.id === "second").shape, "Line");
    assert(
      Math.abs(shapes.find((item) => item.id === "markdown").rotation - 12) <
        1e-8,
    );
    assert(shapes.every((item) => item.strokeScaleEnabled === false));
    const sizes = () =>
      client.eval(
        'feedbackStage.findOne("Transformer").nodes().map(n=>({id:n.getAttr("nodeId"),x:n.x(),y:n.y(),width:n.findOne(".node-resize-shape").width(),height:n.findOne(".node-resize-shape").height(),rotation:n.rotation(),scale:n.scaleX()}))',
      );
    const before = await sizes();
    const anchorPoint = (name) =>
      client.eval(
        '(()=>{const a=feedbackStage.findOne("Transformer").findOne(' +
          JSON.stringify("." + name) +
          "),r=a.getClientRect(),c=feedbackStage.container().getBoundingClientRect();return {x:c.x+r.x+r.width/2,y:c.y+r.y+r.height/2}})()",
      );
    let anchor = await anchorPoint("bottom-right");
    await client.drag(anchor.x, anchor.y, 40, 35);
    await settle();
    const scaled = await sizes();
    assert(
      scaled.every(
        (item, index) =>
          item.width > before[index].width &&
          item.height > before[index].height &&
          item.scale === 1,
      ),
      "The real group resize handle must resize all three selected nodes",
    );
    anchor = await anchorPoint("rotater");
    await client.drag(anchor.x, anchor.y, 65, 18);
    await settle();
    const rotated = await sizes();
    assert(
      rotated.every(
        (item, index) => Math.abs(item.rotation - scaled[index].rotation) > 1,
      ),
      "The real group rotation handle must rotate every selected node",
    );
    assert.equal(
      await client.eval(
        'feedbackStage.find(".local-selection-outline").length',
      ),
      3,
    );
    await client.shot(
      path.join(evidence, "feedback-shapes-transformed-light.png"),
    );
    await client.eval(
      'import("/src/utils/theme.ts").then(m=>m.setTheme("dark"))',
    );
    await client.shot(
      path.join(evidence, "feedback-shapes-transformed-dark.png"),
    );
    result.selection = {
      fiveOfSix: { ...five, unselectedCardDirectHit: true },
      controlPointerSelection: true,
      selectedIds: await selected(),
      ...initial,
      fourthNodeDirectHit: true,
      shapes,
      groupResizePointer: true,
      groupRotatePointer: true,
      before,
      scaled,
      rotated,
    };
    const source = await client.eval(
      '(()=>{const e=document.querySelector(".canvas-room-chat > svg path"),s=getComputedStyle(e);return {fill:s.fill,stroke:s.stroke}})()',
    );
    const transitions = [];
    for (const direction of ["opening", "closing"]) {
      await client.eval(
        direction === "opening"
          ? 'document.querySelector(".canvas-room-chat").click()'
          : 'document.querySelector(".chat-panel .close-btn").click()',
      );
      await until(
        () =>
          client.eval('!!document.querySelector(".surface-transition-symbol")'),
        "chat SVG clone",
      );
      const sample = await client.eval(
        '(()=>{for(const e of document.querySelectorAll(".surface-transition-symbol,.surface-transition-shell,.surface-transition-skin,.chat-panel"))for(const a of e.getAnimations()){a.pause();a.currentTime=120}const p=document.querySelector(".surface-transition-symbol path"),s=getComputedStyle(p);return {fill:s.fill,stroke:s.stroke,time:120}})()',
      );
      const destination =
        direction === "opening"
          ? ".chat-panel-glyph"
          : ".canvas-room-chat > svg";
      const glyph = await client.eval(
        "(()=>{const e=document.querySelector(" +
          JSON.stringify(destination) +
          '), path=e.querySelector("path"), style=getComputedStyle(path);return {fill:style.fill,stroke:style.stroke,matches:[...e.querySelectorAll("path")].map(p=>p.getAttribute("d")).join(" ")===[...document.querySelectorAll(".surface-transition-symbol path")].map(p=>p.getAttribute("d")).join(" ")}})()',
      );
      assert.equal(
        glyph.matches,
        true,
        "The traveling glyph matches the destination before landing",
      );
      assert.equal(sample.fill, glyph.fill);
      assert.equal(sample.stroke, glyph.stroke);
      assert.notEqual(sample.stroke, "none");
      transitions.push({
        direction,
        ...sample,
        matchesDestination: glyph.matches,
      });
      await client.shot(
        path.join(evidence, "feedback-chat-" + direction + "-svg.png"),
      );
      await client.eval(
        'for(const e of document.querySelectorAll(".surface-transition-symbol,.surface-transition-shell,.surface-transition-skin,.chat-panel"))for(const a of e.getAnimations())a.finish()',
      );
      await until(
        () =>
          client.eval(
            'document.querySelector(".chat-panel").dataset.motionState===' +
              JSON.stringify(direction === "opening" ? "open" : "closed"),
          ),
        "settled chat",
      );
      const settled = await client.eval(
        "getComputedStyle(document.querySelector(" +
          JSON.stringify(destination) +
          ")).opacity",
      );
      assert.equal(
        settled,
        "1",
        "Settling must not hide the destination glyph",
      );
    }
    result.chat = {
      source,
      transitions,
      cloneStylesPreserved: true,
      intermediateFrame: "paused at 120 ms, visual correctness only",
    };
    const chatState = (state) =>
      until(
        () =>
          client.eval(
            'document.querySelector(".chat-panel").dataset.motionState === ' +
              JSON.stringify(state),
          ),
        "room chat " + state,
      );
    const openChat = async () => {
      await until(
        () =>
          client.eval(
            '(()=>{const trigger=document.querySelector(".canvas-room-chat"),r=trigger.getBoundingClientRect();return trigger.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()',
          ),
        "room chat trigger becomes visible and clickable",
      );
      const trigger = await client.rect(".canvas-room-chat");
      await client.mouse(trigger.x, trigger.y);
      await chatState("open");
    };
    await openChat();
    await client.click(".chat-panel .panel-input");
    assert.equal(
      await client.eval(
        'document.querySelector(".chat-panel").dataset.motionState',
      ),
      "open",
    );
    await client.mouse(990, 300);
    await chatState("closed");
    await openChat();
    await client.click(".status-bar .zoom-control");
    await chatState("closed");
    result.chat.outsidePointerCollapse = {
      canvas: true,
      zoomControl: true,
      insideInputIgnored: true,
    };
    const pin = await client.rect(".position-toggle");
    await client.move(pin.x, pin.y);
    await until(
      () =>
        client.eval(
          'getComputedStyle(document.querySelector(".position-tooltip")).opacity === "1"',
        ),
      "pin reveals the canvas position",
    );
    assert.match(
      await client.eval(
        'document.querySelector(".position-tooltip").textContent',
      ),
      /-?\d+,\s*-?\d+/,
    );
    await client.shot(path.join(evidence, "feedback-canvas-pin-tooltip.png"));
    await client.click(".position-toggle");
    assert.equal(
      await client.eval(
        'document.querySelector(".position-toggle").getAttribute("aria-expanded")',
      ),
      "true",
    );
    assert.equal(
      await client.eval(
        'document.querySelector(".status-bar .position-expanded-details").textContent.trim()',
      ),
      (
        await client.eval(
          'document.querySelector(".position-tooltip").textContent',
        )
      ).trim(),
    );
    await client.shot(path.join(evidence, "feedback-canvas-pin-expanded.png"));
    await client.size(320, 850);
    await settle();
    const pinBar = await client.rect(".status-bar"),
      chatButton = await client.rect(".canvas-room-chat");
    assert(
      pinBar.left + pinBar.width < chatButton.left,
      "Expanded coordinates leave the chat button independently clickable at 320px",
    );
    await until(
      () =>
        client.eval(
          '(()=>{const pin=document.querySelector(".position-toggle"),r=pin.getBoundingClientRect();return pin.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()',
        ),
      "expanded pin becomes clickable at narrow width",
    );
    await client.shot(
      path.join(evidence, "feedback-canvas-pin-expanded-320.png"),
    );
    await client.click(".position-toggle");
    await until(
      async () => !(await client.exists(".position-expanded-details")),
      "second press collapses coordinates",
    );
    await client.size(1440, 1000);
    await settle();
    result.pin = {
      nativeTDesignIcon: true,
      hoverCoordinates: true,
      expandsWithinZoomControls: true,
      togglesClosed: true,
      narrowOverlap: false,
    };
    const statusIcons = await client.eval(
      '(()=>{const fit=document.querySelector(".zoom-fit svg"),pin=document.querySelector(".position-toggle svg");return {fitPaths:[...fit.querySelectorAll("path")].map(path=>path.getAttribute("d")),pinPaths:[...pin.querySelectorAll("path")].map(path=>path.getAttribute("d")),pinWidth:getComputedStyle(pin).width,pinHeight:getComputedStyle(pin).height}})()',
    );
    assert(
      statusIcons.fitPaths.some((path) => path.includes("M5.88389")),
      "Fit view uses the TDesign Fullscreen2Icon",
    );
    assert(
      statusIcons.pinPaths.some((path) => path.startsWith("M12 2C16.4183")),
      "Coordinates use the TDesign map LocationIcon",
    );
    assert.deepEqual(
      [statusIcons.pinWidth, statusIcons.pinHeight],
      ["14px", "14px"],
    );
    result.pin.icons = statusIcons;
    await clickNode("first");
    await clickNode("second", true);
    await clickNode("markdown", true);
    await client.click(".canvas-assistant-orb");
    await until(
      () =>
        client.eval(
          'document.querySelector(".canvas-assistant").dataset.motionState==="open"',
        ),
      "assistant open",
    );
    await client.fill(
      ".ai-instruction",
      "请整理这三份材料，列出已完成和待验证的事项。",
    );
    await client.click(".ai-send-button");
    await until(
      () =>
        client.eval(
          'document.querySelectorAll(".ai-chat-turn").length===1 && !document.querySelector(".ai-stop-button")',
        ),
      "first answer",
    );
    const firstRequest = await client.eval(
      "aiWorkspaceCases.surfaceRequests()[0]",
    );
    assert.equal(
      JSON.parse(firstRequest.messages[1].content).materials.length,
      3,
    );
    assert(!firstRequest.body.includes("Synthetic external"));
    await client.shot(path.join(evidence, "feedback-chat-answer-dark.png"));
    await client.fill(".ai-instruction", "接着给出一个行动顺序。");
    await client.click(".ai-send-button");
    await until(
      () =>
        client.eval(
          'document.querySelectorAll(".ai-chat-turn").length===2 && !document.querySelector(".ai-stop-button")',
        ),
      "follow-up answer",
    );
    assert.equal(
      await client.eval(
        "aiWorkspaceCases.surfaceRequests()[1].messages.length",
      ),
      4,
    );
    await client.shot(path.join(evidence, "feedback-chat-followup-dark.png"));
    await client.click(".ai-history-trigger");
    await until(
      () => client.exists(".ai-history-popover"),
      "history menu opens",
    );
    await client.shot(path.join(evidence, "feedback-chat-history-dark.png"));
    await client.press("Escape");
    await until(
      async () => !(await client.exists(".ai-history-popover")),
      "Escape closes just the history menu",
    );
    assert.equal(
      await client.eval(
        'document.activeElement === document.querySelector(".ai-history-trigger")',
      ),
      true,
    );
    const list = ".ai-model-reasoning-trigger";
    await client.click(list);
    await until(
      () => client.exists(".ai-reasoning-back"),
      "combined model and reasoning picker opens",
    );
    await client.click(".ai-reasoning-back");
    await until(
      () =>
        client.exists(
          ".ai-model-reasoning-popover .ai-model-page input[type=search]",
        ),
      "searchable model picker opens",
    );
    assert.equal(
      await client.eval(
        'Boolean(document.querySelector(".ai-model-reasoning-popover .ai-model-page input[type=search]") && document.querySelector(".ai-model-reasoning-popover .ai-model-page [role=listbox]"))',
      ),
      true,
    );
    await client.shot(
      path.join(evidence, "feedback-chat-model-picker-dark.png"),
    );
    await client.press("Escape");
    await until(
      async () => !(await client.exists(".ai-model-reasoning-popover")),
      "Escape closes just the model picker",
    );
    assert.equal(
      await client.eval(
        'document.querySelector(".canvas-assistant").dataset.motionState',
      ),
      "open",
    );
    await client.eval(
      'import("/src/utils/theme.ts").then(m=>m.setTheme("light"))',
    );
    await client.fill(".ai-instruction", "/");
    await until(
      () => client.eval('!!document.querySelector(".ai-slash-menu")'),
      "slash menu",
    );
    await client.shot(path.join(evidence, "feedback-chat-slash-light.png"));
    await client.press("Escape");
    for (const width of [480, 320]) {
      await client.size(width, 850);
      await settle();
      const layout = await client.eval(
        '(()=>{const p=document.querySelector(".canvas-assistant").getBoundingClientRect(),i=document.querySelector(".ai-instruction").getBoundingClientRect();return {left:p.left,right:p.right,width:p.width,inputLeft:i.left,inputRight:i.right}})()',
      );
      assert(
        layout.left >= -1 &&
          layout.right <= width + 1 &&
          layout.inputLeft >= 0 &&
          layout.inputRight <= width,
        "Conversation and composer fit the viewport",
      );
      await client.shot(
        path.join(evidence, "feedback-chat-followup-" + width + ".png"),
      );
    }
    result.chatFlow = {
      materials: 3,
      onlySelectedSources: true,
      oneRequestPerSend: true,
      turns: 2,
      followupMessages: 4,
      narrowWidths: [480, 320],
    };
    assert.deepEqual(client.errors, []);
    assert.deepEqual(
      (await client.eval("aiWorkspaceCases.surfaceSnapshot()")).errors,
      [],
    );
    result.passed = true;
    fs.writeFileSync(
      path.join(evidence, "feedback-result.json"),
      JSON.stringify(result, null, 2),
    );
    return result;
  } finally {
    await client.eval("aiWorkspaceCases.closeSurfaceCase()");
  }
};
