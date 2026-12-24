/* The shell can start, reveal and recover without Vue or the optional artwork. */
(function () {
  'use strict';
  var layer = document.getElementById('constella-startup');
  var app = document.getElementById('app');
  var message = document.getElementById('startup-message');
  var actions = document.getElementById('startup-actions');
  var word = document.getElementById('startup-word');
  var art = document.getElementById('startup-art');
  var animation = 'stars';
  var stopArt, handoff;
  var english = false;
  try {
    english = localStorage.getItem('locale') === 'en-US';
    var settings = JSON.parse(localStorage.getItem('settings') || '{}');
    if (settings?.startupAnimation === 'cards') animation = 'cards';
  } catch (_) {}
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
  function drawArt(canvas, variant, options) {
    var cancelled = false, dispose;
    import('./startup-motion.js').then(function (motion) {
      if (cancelled || (canvas === art && revealing)) return;
      dispose = motion.draw(canvas, variant, options);
      if (dispose) canvas.dataset.animation = variant;
    }).catch(function () {
      // A missing artwork chunk must not block startup or disable settings.
      if (cancelled) return;
      canvas.width = canvas.height = 0;
      if (canvas === art) layer.classList.remove('startup-intro');
    });
    return function () {
      cancelled = true;
      dispose?.();
      delete canvas.dataset.animation;
    };
  }
  function moveToHomeTitle() {
    var title = app.querySelector('.home-view .title');
    if (!title || !word.animate || title.textContent !== word.textContent) return;
    var from = word.getBoundingClientRect(), to = title.getBoundingClientRect();
    if (!to.width || !to.height) return;
    var dx = to.left + to.width / 2 - from.left - from.width / 2;
    var dy = to.top + to.height / 2 - from.top - from.height / 2;
    var style = getComputedStyle(title);
    handoff = word.animate([{}, {
      transform: 'translate(' + dx + 'px, ' + dy + 'px)',
      fontSize: style.fontSize, fontWeight: style.fontWeight, fontFamily: style.fontFamily,
      letterSpacing: style.letterSpacing, color: style.color
    }], { delay: 50, duration: 620, easing: 'ease-in-out', fill: 'forwards' });
    layer.classList.add('startup-home');
  }
  function stopIntro() {
    stopArt?.();
    handoff?.cancel();
    stopArt = handoff = undefined;
    layer.classList.remove('startup-intro', 'startup-home', 'startup-leaving');
  }
  function finish() {
    if (revealed || revealing || failed || !target || !eligibleKnown || marks.shellVisible == null) return;
    var minimum = intro && !reduced ? 2000 : 0;
    var remaining = minimum - (performance.now() - marks.shellVisible);
    clearTimeout(timer);
    if (remaining > 0) { timer = setTimeout(finish, remaining); return; }
    revealing = true;
    mark('animationFinished');
    if (intro && !reduced && target === 'home') {
      try { moveToHomeTitle(); } catch (_) { /* Fall back to the layer fade. */ }
    }
    layer.classList.add('startup-leaving');
    clearTimeout(slowTimer);
    timer = setTimeout(function () {
      if (failed) return;
      layer.hidden = true;
      stopIntro();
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
      if (document.visibilityState !== 'visible' || marks.shellVisible != null) return;
      mark('shellVisible');
      layer.classList.add('startup-visible');
      if (intro) mark('animationStarted');
      if (intro && !reduced) {
        layer.classList.add('startup-intro');
        stopArt = drawArt(art, animation, { startTime: marks.shellVisible });
      }
      slowTimer = setTimeout(function () {
        if (!revealed && !failed) message.textContent = text('启动比平时稍久，仍在准备中…', 'Startup is taking longer than usual…');
      }, 15000);
      finish();
    });
  }
  window.__CONSTELLA_STARTUP__ = {
    previewAnimation: function (canvas, variant, play) {
      var animate = play && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      return drawArt(canvas, variant, { preview: true, animate: animate });
    },
    targetReady: function (name) { target = name; failed = false; mark('targetPresentable'); finish(); },
    fail: function (_error, retry, back) {
      failed = true; revealing = false; revealed = false; intro = false; clearTimeout(timer); clearTimeout(slowTimer);
      document.addEventListener('focusin', holdFocus, true);
      stopIntro();
      layer.hidden = false; layer.classList.add('startup-visible');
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
    message.textContent = '';
    retryAction();
  };
  document.getElementById('startup-back').onclick = function () {
    actions.hidden = true; failed = false; intro = false; target = '';
    message.textContent = '';
    if (backAction) backAction();
  };
  var bridge = window.electron;
  document.addEventListener('visibilitychange', visible);
  function begin(eligible) {
    intro = eligible && !failed; eligibleKnown = true;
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
