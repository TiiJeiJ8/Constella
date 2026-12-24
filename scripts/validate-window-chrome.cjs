// The actual HTML/startup controller and production Vue views share one window
// control surface. Browser IPC is synthetic here; this is not native OS input.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const {
  temporaryDirectory,
  launchEdge,
} = require("./test-support/test-runtime.cjs");
const {
  connect,
  port,
  until,
  sleep,
  stop,
} = require("./test-support/app-harness.cjs");
const root = path.resolve(__dirname, "..");
const out = path.resolve(
  process.argv.find((a) => a.startsWith("--out="))?.slice(6) ||
    path.join(root, ".cache/regressions/window-chrome", `run-${Date.now()}`),
);
fs.mkdirSync(out, { recursive: true });
const sourceFiles = [
  "index.html",
  "public/startup.js",
  "public/desktop-window-chrome.js",
  "public/desktop-window-chrome.css",
  "src/App.vue",
  "src/components/base/WindowControls.vue",
  ...[
    "HomeView",
    "LoginView",
    "RoomWorkspaceView",
    "CanvasView",
    "AboutView",
  ].map((name) => `src/views/${name}.vue`),
];
const hashes = () =>
  Object.fromEntries(
    sourceFiles
      .filter((file) => fs.existsSync(path.join(root, file)))
      .map((file) => [
        file,
        crypto
          .createHash("sha256")
          .update(fs.readFileSync(path.join(root, file)))
          .digest("hex"),
      ]),
  );
const results = [];
async function main() {
  const before = hashes();
  // The topology check catches controls inheriting opacity/transform from
  // either the startup layer or a keyed view before a browser is available.
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const sfc = require("@vue/compiler-sfc");
  const app = sfc.parse(fs.readFileSync(path.join(root, "src/App.vue"), "utf8"))
    .descriptor.template.content;
  const ast = require("@vue/compiler-dom").parse(app);
  const controls = ast.children.filter(
    (node) => node.type === 1 && node.tag === "WindowControls",
  );
  assert.equal(
    controls.length,
    1,
    "the window control owner must be outside the keyed view Transition",
  );
  assert(
    html.indexOf('id="desktop-window-chrome"') <
      html.indexOf('id="constella-startup"'),
    "persistent controls precede and are outside the animated startup layer",
  );
  assert(
    !html.includes('id="startup-controls"'),
    "startup must not render a second set of window buttons",
  );
  assert.match(
    html,
    /maximize-glyph[^]*?M3 3H21V21H3Z/,
    "maximize uses the TDesign Rectangle outline",
  );
  assert.match(
    html,
    /restore-glyph[^]*?M5 9H9V5M19 9H15V5M19 15H15V19M5 15H9V19/,
    "restore uses the TDesign fullscreen-exit outline",
  );
  assert.match(
    html,
    /minimize-btn[^]*?M16\.502 12L7\.50195 12/,
    "minimize uses the TDesign MinusIcon outline",
  );
  assert.match(
    html,
    /close-btn[^]*?M16\.9503 7\.05029L12\.0005 12/,
    "close uses the TDesign CloseIcon outline",
  );
  for (const file of sourceFiles.filter((file) =>
    file.startsWith("src/views/"),
  ))
    assert(
      !fs
        .readFileSync(path.join(root, file), "utf8")
        .includes("<WindowControls"),
      "view must not own window chrome: " + file,
    );
  results.push("one page owner outside startup and keyed view transitions");
  if (process.argv.includes("--no-gui")) {
    fs.writeFileSync(
      path.join(out, "result.json"),
      JSON.stringify(
        {
          at: new Date().toISOString(),
          passed: true,
          noGui: true,
          checks: results,
          before,
          scope:
            "HTML and Vue template ownership only; runtime layout remains unverified.",
        },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify({ passed: true, noGui: true, checks: results, out }),
    );
    return;
  }
  const vp = await port(),
    dp = await port(),
    log = fs.openSync(path.join(out, "runtime.log"), "a");
  const syntheticBridge = `(() => {
      localStorage.clear(); localStorage.setItem('locale','zh-CN'); localStorage.setItem('theme','light');
      // A returning profile keeps the first-run tutorial out of the control hit tests.
      localStorage.setItem('settings', '{}');
      const state = window.__windowChromeTest = { calls: [], maximized: false, begin: null };
      window.electron = {
        startupShellReady: () => new Promise(resolve => state.begin = resolve), reportStartupMilestone() {},
        getBackendStatus: async () => ({phase:'unavailable',generation:'fixture',changedAt:1}), onBackendStatus: () => () => {},
        discoverLanServers: async () => [], checkForUpdates: async () => ({status:'up-to-date'}),
        minimize: () => state.calls.push('minimize'), close: () => state.calls.push('close'),
        toggleMaximize: () => { state.calls.push('maximize'); state.maximized=!state.maximized; dispatchEvent(new Event('resize')); },
        getWindowState: async () => ({isMaximized:state.maximized})
      };
    })();`;
  const viteSource = `import { createServer, loadConfigFromFile } from 'vite';
      const {config}=await loadConfigFromFile({command:'serve',mode:'development'});
      config.plugins=config.plugins.flat(Infinity).filter(plugin=>plugin.name!=='vite-plugin-electron');
      config.plugins.push({name:'window-chrome-controlled-bridge',transformIndexHtml:{order:'pre',handler(){return [{tag:'script',children:${JSON.stringify(syntheticBridge)},injectTo:'head-prepend'}]}}});
      const server=await createServer({...config,configFile:false,cacheDir:${JSON.stringify(temporaryDirectory("vite"))},server:{...config.server,host:'127.0.0.1',port:${vp},strictPort:true}});await server.listen();`;
  let vite, browser, c;
  try {
    vite = spawn(process.execPath, ["--input-type=module", "-e", viteSource], {
      cwd: root,
      windowsHide: true,
      stdio: ["ignore", log, log],
    });
    await until(
      async () => {
        try {
          return (await fetch(`http://127.0.0.1:${vp}`)).ok;
        } catch {
          return false;
        }
      },
      "window chrome Vite ready",
      60000,
    );
    browser = launchEdge(dp, `http://127.0.0.1:${vp}`, log);
    c = await connect(dp, `127.0.0.1:${vp}`);
    await c.size();
    await until(
      () =>
        c.eval(
          '!!window.__windowChromeTest?.begin && !!document.querySelector(".home-view")',
        ),
      "real Vue entry under startup",
      60000,
    );
    const nodeId = await c.eval(
      '(window.__chromeOriginal=document.getElementById("desktop-window-chrome"),true)',
    );
    assert(nodeId);
    const snapshot = () =>
      c.eval(
        `(() => { const root=document.getElementById('desktop-window-chrome'),b=root.querySelector('.maximize-btn'),r=b.getBoundingClientRect(),s=getComputedStyle(root);return {same:root===window.__chromeOriginal,parent:root.parentElement.tagName,opacity:s.opacity,transform:s.transform,buttons:document.querySelectorAll('.window-controls .window-btn').length,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===b,rect:{x:r.x,y:r.y,width:r.width,height:r.height},color:getComputedStyle(b).color,inert:root.closest('[inert]')!==null}})()`,
      );
    const initial = await snapshot();
    assert(
      initial.same &&
        initial.parent === "BODY" &&
        initial.opacity === "1" &&
        initial.transform === "none" &&
        initial.buttons === 3 &&
        initial.hit &&
        !initial.inert,
    );
    await c.shot(path.join(out, "startup-controls.png"));
    results.push(
      "startup controls hit above the startup layer while app is inert",
    );
    await c.eval("window.__windowChromeTest.begin({playIntro:true})");
    await until(
      () =>
        c.eval(
          'document.querySelector("#constella-startup.startup-leaving")!==null',
        ),
      "real startup leave animation",
      15000,
    );
    const leaving = await snapshot();
    assert.deepEqual(
      leaving,
      initial,
      "startup fading must not change button layout, color, opacity, transform or identity",
    );
    await until(
      () => c.eval('document.getElementById("constella-startup").hidden'),
      "startup completion",
      15000,
    );
    assert.deepEqual(await snapshot(), initial);
    results.push(
      "same node and geometry across intro, fade and interactive home",
    );
    await c.eval(
      `(()=>{const view=document.querySelector('.home-view');view.style.transform='translateX(-80px) scale(.8)';view.style.opacity='.1';view.classList.add('slide-leave-active')})()`,
    );
    assert.deepEqual(
      await snapshot(),
      initial,
      "a view transition must not affect desktop controls",
    );
    await c.eval(
      `(()=>{const view=document.querySelector('.home-view');view.style.transform='';view.style.opacity='';view.classList.remove('slide-leave-active')})()`,
    );
    results.push("view transform and opacity do not move or fade controls");
    await c.click(".window-controls .maximize-btn");
    await until(
      () =>
        c.eval(
          'document.querySelector(".window-controls .maximize-btn").getAttribute("aria-label")==="还原"',
        ),
      "maximize updates restore state",
    );
    await c.click(".window-controls .maximize-btn");
    await until(
      () =>
        c.eval(
          'document.querySelector(".window-controls .maximize-btn").getAttribute("aria-label")==="最大化"',
        ),
      "restore updates maximize state",
    );
    await c.click(".window-controls .minimize-btn");
    assert.deepEqual(await c.eval("window.__windowChromeTest.calls"), [
      "maximize",
      "maximize",
      "minimize",
    ]);
    results.push(
      "one handler dispatch per click and maximize/restore state follows bridge",
    );
    await c.click(".home-view .lang-text");
    await until(
      () =>
        c.eval(
          'document.querySelector(".window-controls .minimize-btn").getAttribute("aria-label")==="Minimize"',
        ),
      "live locale",
    );
    await c.eval('document.documentElement.setAttribute("data-theme","dark")');
    await until(
      () =>
        c.eval(
          'getComputedStyle(document.body).backgroundColor==="rgb(26, 26, 26)"',
        ),
      "settled dark body background",
    );
    const dark = await snapshot();
    assert(dark.same && dark.hit && dark.color !== initial.color);
    const close = await c.rect(".window-controls .close-btn");
    await c.move(close.x, close.y);
    await until(
      () =>
        c.eval(
          'getComputedStyle(document.querySelector(".window-controls .close-btn")).backgroundColor==="rgb(232, 17, 35)"',
        ),
      "dark close hover keeps red background",
    );
    await c.move(600, 400);
    await c.shot(path.join(out, "home-controls-dark.png"));
    results.push(
      "locale and theme update the persistent controls; close hover remains red in dark theme",
    );
    await c.eval(
      'window.__CONSTELLA_STARTUP__.fail(new Error("controlled test"))',
    );
    const failed = await snapshot();
    assert(failed.same && failed.hit && !failed.inert);
    await c.click(".window-controls .close-btn");
    assert.deepEqual(await c.eval("window.__windowChromeTest.calls"), [
      "maximize",
      "maximize",
      "minimize",
      "close",
    ]);
    results.push("controls remain usable during later module-failure overlay");
    await c.call("Page.addScriptToEvaluateOnNewDocument", {
      source: "delete window.electron",
    });
    // Navigate to a fixture without the synthetic desktop bridge to verify
    // that ordinary Web has no desktop controls or drag hit area.
    await c.eval(
      `delete window.electron; window.__CONSTELLA_WINDOW_CHROME__?.refresh()`,
    );
    assert.equal(
      await c.eval('document.querySelector(".window-controls")'),
      null,
    );
    results.push("web hides desktop controls");
    assert.deepEqual(
      hashes(),
      before,
      "guarded product sources remain unchanged during this run",
    );
    const report = {
      at: new Date().toISOString(),
      passed: true,
      checks: results,
      before,
      after: hashes(),
      initial,
      dark,
      scope:
        "Actual index.html/startup.js, shared chrome and production Vue entry/Home; synthetic Electron IPC bridge and controlled view CSS/failure. Does not establish native Windows input or packaged startup.",
    };
    fs.writeFileSync(
      path.join(out, "result.json"),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify({ passed: true, checks: results, out }));
  } finally {
    c?.close();
    stop(browser);
    stop(vite);
    fs.closeSync(log);
  }
}
main().catch((error) => {
  fs.writeFileSync(
    path.join(out, "failure.json"),
    JSON.stringify(
      {
        at: new Date().toISOString(),
        passed: false,
        error: error.stack,
        checks: results,
      },
      null,
      2,
    ),
  );
  console.error(error.stack);
  process.exitCode = 1;
});
