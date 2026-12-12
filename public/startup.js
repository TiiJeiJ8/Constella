/* Intentionally independent of Vue, icons, webfonts and application modules. */
(function () {
  'use strict';
  var layer = document.getElementById('constella-startup');
  var app = document.getElementById('app');
  var message = document.getElementById('startup-message');
  var actions = document.getElementById('startup-actions');
  var word = document.getElementById('startup-word');
  var english = false;
  try { english = localStorage.getItem('locale') === 'en-US'; } catch (_) {}
  var reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var marks = {}, intro = false, target = '', failed = false, revealing = false, revealed = false;
  var eligibleKnown = false, retryAction, backAction;
  var callbacks = new Set();
  var timer, slowTimer;
  function mark(name) {
    if (marks[name] != null) return;
    marks[name] = performance.now();
    performance.mark('constella:' + name);
    if (window.electron && window.electron.reportStartupMilestone) {
      window.electron.reportStartupMilestone(name, marks[name]);
    }
  }
  function text(zh, en) { return english ? en : zh; }
  message.textContent = text('正在准备工作区…', 'Preparing your workspace…');
  function finish() {
    if (revealed || failed || !target || !eligibleKnown || marks.shellVisible == null) return;
    var minimum = intro && !reduced ? 2000 : 0;
    var remaining = minimum - (performance.now() - marks.shellVisible);
    clearTimeout(timer);
    if (remaining > 0) { timer = setTimeout(finish, remaining); return; }
    if (revealing) return;
    revealing = true;
    mark('animationFinished');
    layer.style.transitionDuration = reduced ? '0ms' : intro ? '800ms' : '160ms';
    layer.classList.add('startup-leaving');
    clearTimeout(slowTimer);
    timer = setTimeout(function () {
      if (failed) return;
      layer.hidden = true;
      app.inert = false;
      revealed = true;
      mark('interactive');
      document.removeEventListener('focusin', holdFocus, true);
      callbacks.forEach(function (callback) { callback(); }); callbacks.clear();
      if (document.activeElement === layer || document.activeElement === document.body) {
        var focusTarget = app.querySelector('.canvas-state-actions button, .home-view .server-input, .canvas-area');
        if (focusTarget) {
          if (!focusTarget.matches('input, button, [tabindex]')) focusTarget.setAttribute('tabindex', '-1');
          focusTarget.focus({ preventScroll: true });
        }
      }
      window.dispatchEvent(new CustomEvent('constella-startup-revealed'));
    }, reduced ? 0 : intro ? 800 : 160);
  }
  function holdFocus(event) {
    if (!revealed && app.contains(event.target)) layer.focus({ preventScroll: true });
  }
  document.addEventListener('focusin', holdFocus, true);
  function visible() {
    if (!eligibleKnown || document.visibilityState !== 'visible' || marks.shellVisible != null) return;
    requestAnimationFrame(function () {
      if (document.visibilityState !== 'visible') return;
      mark('shellVisible');
      layer.classList.toggle('startup-intro', intro);
      layer.classList.add('startup-visible');
      if (intro) mark('animationStarted');
      slowTimer = setTimeout(function () {
        if (!revealed && !failed) message.textContent = text('启动比平时稍久，仍在准备中…', 'Startup is taking longer than usual…');
      }, 15000);
      finish();
    });
  }
  window.__CONSTELLA_STARTUP__ = {
    targetReady: function (name) { target = name; failed = false; mark('targetPresentable'); finish(); },
    fail: function (_error, retry, back) {
      failed = true; revealing = false; revealed = false; intro = false; clearTimeout(timer); clearTimeout(slowTimer);
      document.addEventListener('focusin', holdFocus, true);
      layer.hidden = false; layer.classList.remove('startup-leaving');
      app.inert = true;
      message.textContent = text('工作区未能加载。可以重试或返回首页。', 'The workspace could not load. Retry or return home.');
      retryAction = retry || function () { location.reload(); };
      backAction = back;
      actions.hidden = false;
      document.getElementById('startup-back').hidden = !back;
      document.getElementById('startup-retry').focus();
    },
    snapshot: function () { return { marks: Object.assign({}, marks), intro: intro, target: target, error: failed }; },
    whenRevealed: function (callback) {
      if (revealed) { callback(); return function () {}; }
      callbacks.add(callback); return function () { callbacks.delete(callback); };
    }
  };
  // Entry imports can fail before Vue or main.ts executes (offline chunk, Vite
  // transform failure). Keep a usable retry action in that case as well.
  window.addEventListener('error', function (event) {
    if (revealed || failed) return;
    var resource = event.target;
    if (resource instanceof HTMLScriptElement && resource.type === 'module') {
      window.__CONSTELLA_STARTUP__.fail(event.error || new Error('Entry module failed'));
    } else if (event.error) {
      window.__CONSTELLA_STARTUP__.fail(event.error);
    }
  }, true);
  window.addEventListener('unhandledrejection', function (event) {
    if (!revealed && !failed) window.__CONSTELLA_STARTUP__.fail(event.reason);
  });
  document.getElementById('startup-retry').textContent = text('重试', 'Retry');
  document.getElementById('startup-back').textContent = text('返回首页', 'Return home');
  document.getElementById('startup-retry').onclick = function () {
    actions.hidden = true; failed = false; intro = false; target = '';
    layer.classList.remove('startup-intro');
    message.textContent = text('正在准备工作区…', 'Preparing your workspace…');
    retryAction();
  };
  document.getElementById('startup-back').onclick = function () {
    actions.hidden = true; failed = false; intro = false; target = '';
    layer.classList.remove('startup-intro'); if (backAction) backAction();
  };
  var bridge = window.electron;
  var controls = document.getElementById('startup-controls');
  controls.hidden = !bridge;
  if (bridge) {
    controls.children[0].onclick = function () { bridge.minimize(); };
    controls.children[1].onclick = function () { bridge.toggleMaximize(); };
    controls.children[2].onclick = function () { bridge.close(); };
  }
  document.addEventListener('visibilitychange', visible);
  function begin(eligible) {
    intro = eligible; eligibleKnown = true;
    word.setAttribute('aria-label', intro ? 'Constella' : text('正在加载 Constella', 'Loading Constella'));
    visible();
  }
  if (bridge && bridge.startupShellReady) {
    bridge.startupShellReady().then(function (context) { begin(context.playIntro); }).catch(function () { begin(false); });
  } else {
    var eligible = true;
    try { eligible = sessionStorage.getItem('constella-startup-played') !== '1'; sessionStorage.setItem('constella-startup-played', '1'); } catch (_) {}
    begin(eligible);
  }
})();
