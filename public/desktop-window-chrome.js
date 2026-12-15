/* Page-lifetime native window chrome. Independent of Vue and startup effects. */
(function () {
  'use strict';
  var root = document.getElementById('desktop-window-chrome');
  if (!root) return;
  var buttons = {
    minimize: root.querySelector('.minimize-btn'),
    maximize: root.querySelector('.maximize-btn'),
    close: root.querySelector('.close-btn')
  };
  var english = false;
  try {
    english = (localStorage.getItem('locale') || JSON.parse(localStorage.getItem('settings') || '{}').language) === 'en-US';
  } catch (_) {}
  var labels = english
    ? { minimize: 'Minimize', maximize: 'Maximize', restore: 'Restore down', close: 'Close' }
    : { minimize: '最小化', maximize: '最大化', restore: '还原', close: '关闭' };
  var maximized = false, generation = 0;
  function renderLabels() {
    Object.keys(buttons).forEach(function (name) {
      var label = labels[name === 'maximize' && maximized ? 'restore' : name];
      buttons[name].title = label;
      buttons[name].setAttribute('aria-label', label);
    });
    root.setAttribute('data-maximized', maximized ? 'true' : 'false');
  }
  function refresh() {
    var bridge = window.electron;
    var available = !!(bridge && bridge.minimize && bridge.toggleMaximize && bridge.close);
    root.hidden = !available;
    if (!available) { root.remove(); return; }
    if (!bridge.getWindowState) return;
    var request = ++generation;
    Promise.resolve(bridge.getWindowState()).then(function (state) {
      if (request !== generation) return;
      maximized = !!state.isMaximized;
      renderLabels();
    }).catch(function () { /* Controls remain usable if a state query fails. */ });
  }
  buttons.minimize.onclick = function () { window.electron?.minimize(); };
  buttons.maximize.onclick = function () { window.electron?.toggleMaximize(); };
  buttons.close.onclick = function () { window.electron?.close(); };
  // These listeners deliberately share the lifetime of the HTML document.
  // Native maximize/restore and set-size both trigger renderer resize.
  window.addEventListener('resize', refresh);
  window.addEventListener('focus', refresh);
  window.__CONSTELLA_WINDOW_CHROME__ = {
    setLabels: function (next) { labels = next; renderLabels(); },
    refresh: refresh
  };
  renderLabels();
  refresh();
})();
