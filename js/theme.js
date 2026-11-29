// Appearance, applied before the page draws (loaded as a plain script in <head>), so the app never
// flashes the wrong colours on open. Mode: auto / light / dark (default: auto + Calm forest). Palette: forest / charcoal / navy / plum.
// The choice is a display preference, not your money data, so it lives in this browser's small settings store.
(function () {
  var KEY = 'mybudget.appearance';
  var PALETTES = ['forest', 'charcoal', 'navy', 'plum'];
  var MODES = ['auto', 'light', 'dark'];
  // The background of each palette (light, dark): the phone's status-bar area blends into it.
  var BG = { forest: ['#F4F2EC', '#151A17'], charcoal: ['#F4F0EA', '#1B1917'], navy: ['#F6F3EE', '#16181F'], plum: ['#F6F2F0', '#1A1619'] };
  var root = document.documentElement;
  var dark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function read() {
    var a = { mode: 'auto', palette: 'forest' };
    try {
      var saved = JSON.parse(localStorage.getItem(KEY) || '{}');
      var renamed = saved.mode === 'system'; // older name for Auto
      if (renamed) saved.mode = 'auto';
      if (MODES.indexOf(saved.mode) >= 0) a.mode = saved.mode;
      if (PALETTES.indexOf(saved.palette) >= 0) a.palette = saved.palette;
      // Quietly save the new name, so it's 'auto' from now on.
      if (renamed) localStorage.setItem(KEY, JSON.stringify(a));
    } catch (e) { /* private browsing or blocked storage: use the defaults */ }
    return a;
  }

  function apply(a) {
    var isDark = a.mode === 'dark' || (a.mode === 'auto' && !!(dark && dark.matches));
    root.setAttribute('data-theme', isDark ? 'dark' : 'light');
    root.setAttribute('data-palette', a.palette);
    root.setAttribute('data-mode', a.mode);
    var bg = BG[a.palette][isDark ? 1 : 0];
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    if (metas.length) { for (var i = 0; i < metas.length; i++) { metas[i].setAttribute('content', bg); metas[i].removeAttribute('media'); } }
    else { var m = document.createElement('meta'); m.name = 'theme-color'; m.content = bg; document.head.appendChild(m); }
  }

  var current = read();
  apply(current);

  // The opening splash plays only when the app first opens, not again in the same session
  // (e.g. a refresh after an update). Switching back to the app never reloads it anyway.
  try {
    if (sessionStorage.getItem('mybudget.splashShown')) root.classList.add('no-splash');
    else sessionStorage.setItem('mybudget.splashShown', '1');
  } catch (e) { /* storage blocked: just play it */ }

  // Tap anywhere to skip the splash. Listening here (before anything draws) means even a tap in the
  // very first moment works. The tap only skips; it doesn't also press anything underneath.
  // js/app.js sees window.myBudgetSplashSkipped (or the 'splashskip' event) and carries on.
  document.addEventListener('pointerdown', function (e) {
    var s = document.getElementById('splash');
    if (!s || s.classList.contains('out') || root.classList.contains('no-splash')) return;
    e.preventDefault();
    window.myBudgetSplashSkipped = true;
    s.classList.add('out');
    window.dispatchEvent(new Event('splashskip'));
    // The same tap's finger-lift must not press a button on the screen appearing underneath.
    var until = Date.now() + 700;
    var swallow = function (ev) {
      if (Date.now() > until) { document.removeEventListener('click', swallow, true); return; }
      ev.preventDefault(); ev.stopPropagation();
      document.removeEventListener('click', swallow, true);
    };
    document.addEventListener('click', swallow, true);
  }, true);
  // "Auto" follows the phone when it switches between light and dark.
  if (dark) {
    var onChange = function () { if (current.mode === 'auto') fade(function () { apply(current); }); };
    if (dark.addEventListener) dark.addEventListener('change', onChange); else if (dark.addListener) dark.addListener(onChange);
  }

  // A short, smooth fade between colour sets (none if Reduce Motion is on).
  function fade(fn) {
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!still) root.classList.add('theme-fade');
    fn();
    setTimeout(function () { root.classList.remove('theme-fade'); }, 350);
  }

  window.myBudgetAppearance = {
    PALETTES: PALETTES,
    MODES: MODES,
    get: function () { return { mode: current.mode, palette: current.palette }; },
    set: function (change) {
      var next = { mode: change.mode || current.mode, palette: change.palette || current.palette };
      if (MODES.indexOf(next.mode) < 0 || PALETTES.indexOf(next.palette) < 0) return;
      current = next;
      try { localStorage.setItem(KEY, JSON.stringify(current)); } catch (e) { /* still applies for now */ }
      fade(function () { apply(current); });
    },
  };
})();
