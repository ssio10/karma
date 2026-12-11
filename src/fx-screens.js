/* fx-screens – echte Bildschirmübergänge und Leben in den Menüs (Vorbild Balatro / Revolut).
 *   1. Bildschirmwechsel: der alte Bildschirm weicht zurück (schrumpft, verblasst, rutscht), der neue kommt gestaffelt
 *      herein – Leiste von oben, Blöcke, Zeilen, Knöpfe nacheinander mit Feder-Überschwingen. Vorwärts und zurück
 *      laufen in verschiedene Richtungen.
 *   2. Startseite: die Logo-Buchstaben schlagen einzeln ein (Funken, Druckwelle, der Fächer hüpft mit).
 *   3. Lobby: der Raumcode tickt Buchstabe für Buchstabe ein, Plätze poppen gestaffelt.
 *   4. Blätter: federndes Hochfahren, Kacheln der Spielwahl poppen, die gewählte Kachel federt.
 *   5. Tausch-Bildschirm: Hinweis, Bereit-Schilder und Countdown bewegen sich, wenn sich etwas tut.
 * Regeln: Der alte Bildschirm bleibt nur über das Attribut data-fxs-out sichtbar (nie umgekehrt: kein Bildschirm kann
 * unsichtbar zurückbleiben), es fängt keine Eingaben ab und wird nach spätestens 0,45 s sicher entfernt. Alles Neue
 * bewegt sich per Web Animations mit fill „backwards“ – nach dem Ende bleibt nichts am Knoten hängen. Auf fremden
 * Knoten nur translate / scale / rotate / opacity. Am Spieltisch bewegen sich nur Leiste und Knöpfe, nie Behälter mit
 * Karten (Juice misst dort Rechtecke für die Kartenflüge). */
(function () {
  'use strict';
  var win = window, doc = document, FX = win.FX;
  if (!FX || !doc.body) return;
  var body = doc.body;
  var canAnim = !!(win.Element && win.Element.prototype.animate);
  function P() { return FX.power(); }
  function now() { return win.performance.now(); }
  function safe(fn) { return function () { try { return fn.apply(this, arguments); } catch (e) { console.error(e); } }; }
  function $(id) { return doc.getElementById(id); }
  function all(root, sel) { return root ? Array.prototype.slice.call(root.querySelectorAll(sel)) : []; }
  function anim(n, kf, o) {
    if (!canAnim || !n) return null;
    try { return n.animate(kf, o); } catch (e) { return null; }
  }
  function accCss(a) { var c = FX.accent(); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (a == null ? 1 : a) + ')'; }

  /* ---------- Feder: gedämpfte Schwingung als Stützstellen (läuft überall gleich, auch ohne linear()) ---------- */
  var NS = 18, springs = {};
  function spring(z) {
    if (springs[z]) return springs[z];
    var w = 6.6 / z, wd = w * Math.sqrt(1 - z * z), s = [], k;
    for (k = 0; k <= NS; k++) {
      var t = k / NS;
      s.push(1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + z * w / wd * Math.sin(wd * t)));
    }
    s[NS] = 1;
    return (springs[z] = s);
  }
  var kfCache = {};
  /* Bilder einer Feder-Bewegung: von (x, y) verschoben und auf sc verkleinert zurück in die Ruhelage */
  function springKf(x, y, sc, z, rot) {
    var key = [x, y, sc, z, rot || 0].join('|');
    if (kfCache[key]) return kfCache[key];
    var s = spring(z), kf = [], k;
    for (k = 0; k <= NS; k++) {
      var r = 1 - s[k], f = { offset: k / NS, opacity: Math.min(1, k / NS * 4.5), translate: (x * r).toFixed(1) + 'px ' + (y * r).toFixed(1) + 'px', scale: (1 - (1 - sc) * r).toFixed(4) };
      if (rot) f.rotate = (rot * r).toFixed(2) + 'deg';
      kf.push(f);
    }
    return (kfCache[key] = kf);
  }

  /* ---------- laufende Bewegungen (zum Aufräumen bei schnellem Hin und Her) ---------- */
  var live = [];
  function track(a) {
    if (!a) return a;
    live.push(a);
    a.onfinish = a.oncancel = function () { var i = live.indexOf(a); if (i >= 0) live.splice(i, 1); };
    return a;
  }
  function stopAll() {
    var l = live.slice(), i;
    live.length = 0;
    for (i = 0; i < l.length; i++) { try { l[i].cancel(); } catch (e) {} }
  }

  /* ================= 1. Bildschirmwechsel ================= */
  var ORDER = { start: 0, connect: 1, lobby: 2, swap: 3, game: 4 };
  function secOf(id) {
    if (id === 'game') { var g = body.getAttribute('data-game'); if (g === 'durak' || g === 'naurang') return $(g) || $('game'); }
    return id ? $(id) : null;
  }
  var curSec = null, outSec = null, outDone = null, layT = 0;

  /* Der alte Bildschirm läge sonst sofort auf display:none. Solange er hinausgeht, hält ihn data-fxs-out sichtbar.
   * Rasteraufteilung (Lobby am Mac) wird vorher gemerkt, weil die Regel dazu am Bildschirm-Attribut des body hängt. */
  function noteLayout() {
    var s = curSec;
    if (!s || s.hasAttribute('data-fxs-out')) return;
    var c;
    try { c = win.getComputedStyle(s); } catch (e) { return; }
    if (c.display === 'grid') {
      s._fxsLay = { d: 'grid', gc: c.gridTemplateColumns, gr: c.gridTemplateRows, gap: c.columnGap, jc: c.justifyContent, pl: c.paddingLeft, pr: c.paddingRight };
    } else s._fxsLay = null;
  }
  function endOut() { if (outDone) outDone(); }
  function leave(sec, mode) {
    endOut();
    if (!sec || !canAnim || FX.lite()) return;
    var lay = sec._fxsLay, st = sec.style;
    if (lay) {
      st.setProperty('--fxs-gc', lay.gc); st.setProperty('--fxs-gr', lay.gr); st.setProperty('--fxs-gap', lay.gap);
      st.setProperty('--fxs-jc', lay.jc); st.setProperty('--fxs-pl', lay.pl); st.setProperty('--fxs-pr', lay.pr);
    }
    sec.setAttribute('data-fxs-out', lay ? 'grid' : '');
    var to = mode === 'dive' ? { opacity: 0, scale: '1.12', translate: '0 0' }
      : mode === 'back' ? { opacity: 0, scale: '.97', translate: '0 34px' }
      : { opacity: 0, scale: '.9', translate: '0 -18px' };
    var a = anim(sec, [{ opacity: 1, scale: '1', translate: '0 0' }, to], { duration: P() > 1 ? 230 : 170, easing: 'cubic-bezier(.4, 0, .85, .55)', fill: 'forwards' });
    var tm = 0, fin = false;
    function done() {
      if (fin) return;
      fin = true;
      win.clearTimeout(tm);
      sec.removeAttribute('data-fxs-out');
      if (a) { try { a.cancel(); } catch (e) {} }
      if (outSec === sec) { outSec = null; outDone = null; }
    }
    outSec = sec; outDone = done;
    if (a) a.onfinish = done; else { done(); return; }
    tm = win.setTimeout(done, 450);
  }

  /* Was auf welchem Bildschirm in welcher Reihenfolge hereinkommt. Art: drop (von oben), rise (von unten bzw. bei
   * „zurück“ von oben), pop (springt auf), foot (Fußleiste: weiter Weg von unten). */
  function vis(n) { return n && !n.hidden && n.offsetWidth > 0; }
  function plan(id, sec) {
    var L = [];
    function add(sel, kind, root) {
      var l = typeof sel === 'string' ? all(root || sec, sel) : sel, i;
      for (i = 0; i < l.length; i++) L.push({ n: l[i], k: kind });
    }
    if (id === 'start') {
      add('.start-hero > .logo-fan', 'drop');
      add('.start-hero > .tagline, .start-hero > .origin, .start-hero > .name-chip', 'rise');
      add('.start-act > .alert, .start-act > .start-block, .start-btns > .btn', 'rise');
      add('.start-icons > *', 'pop');
      add('.start-act > .build', 'rise');
    } else if (id === 'connect') {
      add('.con-box > *', 'rise');
    } else if (id === 'lobby') {
      add('.topbar > *', 'drop');
      add('.code-card, .seat-box', 'rise');
      add('#lobbyList > .seat', 'pop');
      add('.game-banner, #lobbyOpts, #lobbyDesign, #lobbyPlay', 'rise');
      add('.foot > *', 'foot');
    } else if (id === 'swap') {
      add('.topbar > *', 'drop');
      add('#swHint, .sw-label', 'rise');
      /* Karten: nur wenn nicht gerade ausgeteilt wird (dann fliegen sie ohnehin einzeln herein) */
      if (!sec.querySelector('.sw-row .jhide, .sw-row .deal')) add('.sw-row .card', 'pop');
      add('#swReady > *', 'pop');
      add('#swStart, #swClock', 'rise');
      add('.foot > *', 'foot');
    } else {
      add('.topbar > *', 'drop');
      add('.emo-btn', 'pop');
    }
    return L.filter(function (o) { return vis(o.n); });
  }
  /* soft: erster Aufruf der Seite – sie ist schon gemalt, bevor dieses Skript läuft. Nichts verschwindet noch einmal:
   * eine Welle läuft durch die Blöcke (kurz anheben und zurückfedern). */
  function enter(id, was, back, soft) {
    var sec = secOf(id), p = P();
    if (!sec || !p || !canAnim) return;
    var items = plan(id, sec), full = p > 1 && !FX.lite(), i;
    if (soft) {
      for (i = 0; i < items.length; i++) {
        track(anim(items[i].n, [{ translate: '0 0', scale: '1' }, { translate: '0 -9px', scale: '1.05', offset: .3 }, { translate: '0 3px', scale: '.985', offset: .62 }, { translate: '0 -1px', scale: '1.004', offset: .84 }, { translate: '0 0', scale: '1' }],
          { duration: 560, delay: 120 + i * 60, easing: 'ease-in-out' }));
      }
      return null;
    }
    var t0 = was ? (FX.lite() ? 40 : 120) : 60;
    var step = full ? 46 : 30, far = full ? 1 : .6, z = full ? .5 : .68;
    if (items.length * step > 540) step = 540 / items.length;
    /* ganzer Bildschirm blendet kurz ein (fängt alles, was nicht einzeln hereinkommt) */
    track(anim(sec, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: Math.max(0, t0 - 70), easing: 'ease-out', fill: 'backwards' }));
    for (i = 0; i < items.length; i++) {
      var o = items[i], kf, dur = 640;
      if (o.k === 'drop') { kf = springKf(0, -30 * far, .86, z); dur = 600; }
      else if (o.k === 'pop') { kf = springKf(0, 12 * far, .3, Math.max(.42, z - .06), i % 2 ? 10 : -10); dur = 600; }
      else if (o.k === 'foot') { kf = springKf(0, 56 * far, .92, z + .06); dur = 700; }
      else kf = springKf(0, (back ? -26 : 36) * far, .9, z);
      track(anim(o.n, kf, { duration: full ? dur : dur * .8, delay: t0 + i * step, easing: 'linear', fill: 'backwards' }));
    }
    return { t0: t0, step: step, items: items };
  }
  /* Lichtblitz in der Tischfarbe, wenn es an den Tisch geht (nur opacity, einmal) */
  function bloom() {
    if (P() < 2 || FX.lite()) return;
    var d = doc.createElement('div');
    d.className = 'fxs-bloom';
    d.setAttribute('aria-hidden', 'true');
    body.appendChild(d);
    var a = anim(d, [{ opacity: 0, scale: '.6' }, { opacity: .85, scale: '1', offset: .3 }, { opacity: 0, scale: '1.5' }], { duration: 620, easing: 'ease-out', fill: 'both' });
    function rm() { if (d.parentNode) d.parentNode.removeChild(d); }
    if (a) a.onfinish = a.oncancel = rm; else rm();
    win.setTimeout(rm, 900);
  }
  function onScreen(d) {
    var id = d.id, was = d.was, prev = curSec, sec = secOf(id);
    stopAll();
    curSec = sec;
    if (sec && sec === outSec) endOut();   /* schnell zurück auf den Bildschirm, der gerade hinausging */
    win.clearTimeout(layT);
    layT = win.setTimeout(safe(noteLayout), 900);
    if (!P()) { endOut(); return; }
    var back = (ORDER[id] || 0) < (ORDER[was] || 0), table = id === 'game' || id === 'swap';
    if (was && prev && prev !== sec) leave(prev, back ? 'back' : table ? 'dive' : 'fwd');
    var run = enter(id, was, back);
    if (table && was && !back) bloom();
    if (id === 'start') logoSlam(was ? 260 : 200);
    if (id === 'lobby') codeTick(run ? run.t0 + 150 : 200);
    if (id === 'swap') swapReset();
  }

  /* ================= 2. Startseite: Logo schlägt ein ================= */
  var slamT = [];
  function logoSlam(t0, soft) {
    var st = $('start'), logo = st && st.querySelector('.logo');
    var ls = logo ? all(logo, '.fxu-ll') : [], p = P(), i;
    for (i = 0; i < slamT.length; i++) win.clearTimeout(slamT[i]);
    slamT.length = 0;
    if (!ls.length || !p || !canAnim || logo.offsetWidth < 10) return;
    var step = 86, dur = 540, hit = .4, cs = [];
    for (i = 0; i < ls.length; i++) { var r = ls[i].getBoundingClientRect(); cs.push({ x: r.left + r.width / 2, y: r.top + r.height * .82, w: r.width }); }
    var col = accCss(1), cols = [col, '#fff', '#ffe9a8'];
    ls.forEach(function (n, k) {
      var rot = (k % 2 ? 1 : -1) * (10 + k * 3), d = t0 + k * step;
      track(anim(n, [
        soft ? { opacity: 1, scale: '1', rotate: '0deg', translate: '0 0', easing: 'cubic-bezier(.3, 0, .2, 1)' }
          : { opacity: 0, scale: '3.4', rotate: rot + 'deg', translate: '0 -.5em', easing: 'cubic-bezier(.6, 0, .9, .4)' },
        soft ? { opacity: 1, scale: '1.5', rotate: rot + 'deg', translate: '0 -.7em', offset: .22, easing: 'cubic-bezier(.6, 0, .9, .4)' }
          : { opacity: 0, scale: '3.4', rotate: rot + 'deg', translate: '0 -.5em', offset: .01, easing: 'cubic-bezier(.6, 0, .9, .4)' },
        { opacity: 1, scale: '.74 .82', rotate: '0deg', translate: '0 .06em', offset: hit, easing: 'ease-out' },
        { opacity: 1, scale: '1.2 1.14', rotate: (-rot * .18) + 'deg', translate: '0 -.1em', offset: .6, easing: 'ease-in-out' },
        { opacity: 1, scale: '.95', rotate: '0deg', translate: '0 0', offset: .8, easing: 'ease-in-out' },
        { opacity: 1, scale: '1', rotate: '0deg', translate: '0 0' }
      ], { duration: dur, delay: d, fill: 'backwards' }));
      slamT.push(win.setTimeout(safe(function () {
        if (FX.screen() !== 'start' || !P()) return;
        var c = cs[k], last = k === ls.length - 1;
        FX.burst(c.x, c.y, { n: last ? 18 : 7, colors: cols, shape: 'spark', speed: [120, last ? 520 : 340], angle: -90, spread: 170, life: [.25, .6], size: [1.5, 3], g: 800, drag: .1, add: true });
        FX.ring(c.x, c.y - c.w * .3, { r0: 6, r1: last ? 130 : 46, life: last ? .6 : .36, color: col, alpha: last ? .7 : .45, width: last ? 3 : 2 });
        if (!last) return;
        /* letzter Buchstabe: das ganze Wort und der Fächer bekommen den Stoß ab */
        if (P() > 1) FX.burst(c.x - (cs[k].x - cs[0].x) / 2, c.y, { n: 10, colors: cols, shape: 'star', speed: [80, 300], spread: 200, angle: -90, life: [.5, .9], size: [3, 6], size2: 0, g: 380, add: true });
        var fan = st.querySelector('.start-hero .logo-fan');
        anim(fan, [{ translate: '0 0', scale: '1' }, { translate: '0 -12px', scale: '1.05 .97', offset: .3 }, { translate: '0 2px', scale: '.985 1.01', offset: .62 }, { translate: '0 0', scale: '1' }], { duration: 480, easing: 'ease-out' });
        var rest = all(st, '.start-btns > .btn');
        rest.forEach(function (b, j) {
          anim(b, [{ translate: '0 0' }, { translate: '0 5px', offset: .3 }, { translate: '0 -2px', offset: .65 }, { translate: '0 0' }], { duration: 380, delay: 40 + j * 35, easing: 'ease-out' });
        });
      }), d + dur * hit));
    });
  }

  /* ================= 3. Lobby: Raumcode tickt ein ================= */
  var tick = null;   /* { text, t0 (ms, Beginn des ersten Buchstabens), end } */
  var TSTEP = 78, TDUR = 440;
  function codeWrite(node) {
    var t = tick, ch = Array.from ? Array.from(t.text) : t.text.split(''), el = now() - t.t0, i;
    node.textContent = '';
    for (i = 0; i < ch.length; i++) {
      var s = doc.createElement('span');
      s.className = 'fxs-cl';
      s.style.animationDelay = Math.round(i * TSTEP - el) + 'ms';
      s.textContent = ch[i];
      node.appendChild(s);
    }
  }
  function codeTick(delay) {
    var node = $('lobbyCode'), txt = node ? node.textContent : '';
    tick = null;
    if (!node || !P() || !txt || txt.length < 2 || txt.length > 12 || txt === '–') return;
    tick = { text: txt, t0: now() + (delay || 0), end: 0 };
    tick.end = tick.t0 + (txt.length - 1) * TSTEP + TDUR;
    var t = tick;
    codeWrite(node);
    win.setTimeout(safe(function () {
      if (tick !== t) return;
      tick = null;
      if (FX.screen() !== 'lobby' || !P() || !node.offsetWidth) return;
      anim(node, [{ scale: '1' }, { scale: '1.09', offset: .35 }, { scale: '.98', offset: .7 }, { scale: '1' }], { duration: 360, easing: 'ease-out' });
      if (P() > 1) {
        var r = node.getBoundingClientRect(), col = accCss(1);
        FX.burst(r.left + r.width / 2, r.top + r.height / 2, { n: 10, colors: [col, '#fff', '#ffe9a8'], shape: 'spark', speed: [100, 320], life: [.25, .5], size: [1.5, 2.5], g: 500, drag: .1, add: true, jitter: r.width * .3 });
      }
    }), Math.max(0, t.end - now()) + 20);
  }
  var codeWas = '';
  function watchCode() {
    var node = $('lobbyCode');
    if (!node || !win.MutationObserver) return;
    codeWas = node.textContent || '';
    new MutationObserver(safe(function () {
      var txt = node.textContent || '';
      if (tick && txt === tick.text && now() < tick.end) {
        if (!node.firstElementChild) codeWrite(node);   /* das Spiel hat neu geschrieben: nahtlos weiterticken */
      } else if (txt !== codeWas && FX.screen() === 'lobby' && !node.firstElementChild) {
        codeWas = txt;
        codeTick(60);   /* neuer Code, während die Lobby schon steht */
      }
      codeWas = txt;
    })).observe(node, { childList: true, characterData: true, subtree: true });
  }

  /* ================= 4. Blätter und Spielwahl ================= */
  function sheetIn(w) {
    var sh = w.querySelector('.sheet');
    if (!sh || !P()) return;
    /* von ganz unten, deutlich über das Ziel hinaus, zweimal nachfedern (transform wie der vorhandene Einzug) */
    var up = P() > 1 ? 16 : 9;
    track(anim(sh, [
      { transform: 'translateY(100%) scale(.96, 1)', easing: 'cubic-bezier(.2, .8, .25, 1)' },
      { transform: 'translateY(-' + up + 'px) scale(1.006, 1)', offset: .46, easing: 'ease-in-out' },
      { transform: 'translateY(' + (up * .38).toFixed(1) + 'px) scale(1, 1)', offset: .68, easing: 'ease-in-out' },
      { transform: 'translateY(-' + (up * .14).toFixed(1) + 'px) scale(1, 1)', offset: .85, easing: 'ease-in-out' },
      { transform: 'translateY(0) scale(1, 1)' }
    ], { duration: 620 }));
    var tiles = all(w, '.game-tile, .rrow'), i;
    for (i = 0; i < tiles.length && i < 10; i++) {
      track(anim(tiles[i], springKf(0, 26, .72, .5, i % 2 ? 4 : -4), { duration: 620, delay: 130 + i * 60, easing: 'linear', fill: 'backwards' }));
    }
  }
  function watchSheets() {
    if (!win.MutationObserver) return;
    all(doc, '.sheet-wrap').forEach(function (w) {
      if (w._fxsW) return;
      w._fxsW = true;
      var was = w.classList.contains('open');
      new MutationObserver(safe(function () {
        var is = w.classList.contains('open') && !w.classList.contains('closing');
        if (is && !was) sheetIn(w);
        was = is;
      })).observe(w, { attributes: true, attributeFilter: ['class'] });
    });
  }
  /* gewählte Kachel federt und funkelt */
  var lastTap = 0;
  doc.addEventListener('pointerdown', function () { lastTap = now(); }, true);
  function watchTiles() {
    var box = $('gameTiles');
    if (!box || !win.MutationObserver) return;
    new MutationObserver(safe(function (ms) {
      if (!P() || now() - lastTap > 1200) return;
      for (var i = 0; i < ms.length; i++) {
        var t = ms[i].target;
        if (ms[i].oldValue === 'true' || t.getAttribute('aria-checked') !== 'true' || !t.classList.contains('game-tile')) continue;
        anim(t, [{ scale: '1', rotate: '0deg' }, { scale: '.93', rotate: '-1.5deg', offset: .16 }, { scale: '1.1', rotate: '1.6deg', offset: .42 }, { scale: '.975', rotate: '-.6deg', offset: .68 }, { scale: '1.012', rotate: '0deg', offset: .86 }, { scale: '1', rotate: '0deg' }], { duration: 560, easing: 'ease-out' });
        var ck = t.querySelector('.gt-check') || t, c = FX.centerOf(ck), col = accCss(1);
        FX.ring(c.x, c.y, { r0: 6, r1: 60, life: .45, color: col, alpha: .7, width: 2.5 });
        FX.burst(c.x, c.y, { n: 12, colors: [col, '#fff', '#ffe9a8'], shape: 'star', speed: [80, 280], life: [.4, .8], size: [2.5, 5], size2: 0, g: 320, add: true });
        break;
      }
    })).observe(box, { attributes: true, subtree: true, attributeFilter: ['aria-checked'], attributeOldValue: true });
  }

  /* ================= 5. Tausch-Bildschirm ================= */
  var swHint = '', swOk = [], swQuiet = 0;
  function swapReset() {
    var h = $('swHint');
    swHint = h ? h.textContent : '';
    swOk = all($('swReady'), '.pchip').map(function (c) { return c.classList.contains('ok'); });
    swQuiet = now() + 900;
  }
  function watchSwap() {
    if (!win.MutationObserver) return;
    var hint = $('swHint'), chips = $('swReady'), clock = $('swClock');
    if (hint) new MutationObserver(safe(function () {
      var t = hint.textContent || '';
      if (t === swHint) return;
      swHint = t;
      if (!P() || !t || now() < swQuiet || FX.screen() !== 'swap') return;
      anim(hint, [{ opacity: 0, translate: '0 10px', scale: '.96' }, { opacity: 1, translate: '0 -2px', scale: '1.02', offset: .6 }, { opacity: 1, translate: '0 0', scale: '1' }], { duration: 340, easing: 'ease-out' });
    })).observe(hint, { childList: true, characterData: true, subtree: true });
    if (chips) new MutationObserver(safe(function () {
      var l = all(chips, '.pchip'), ok = l.map(function (c) { return c.classList.contains('ok'); }), i;
      if (P() && now() > swQuiet && FX.screen() === 'swap' && ok.length === swOk.length) {
        for (i = 0; i < l.length; i++) if (ok[i] !== swOk[i]) {
          anim(l[i], ok[i]
            ? [{ scale: '1', rotate: '0deg' }, { scale: '1.32', rotate: '-5deg', offset: .3 }, { scale: '.94', rotate: '3deg', offset: .62 }, { scale: '1', rotate: '0deg' }]
            : [{ scale: '1' }, { scale: '.88', offset: .4 }, { scale: '1' }], { duration: ok[i] ? 460 : 260, easing: 'ease-out' });
          if (ok[i]) {
            var c = FX.centerOf(l[i]);
            FX.ring(c.x, c.y, { r0: 8, r1: 44, life: .4, color: '#8dffb9', alpha: .6, width: 2 });
            FX.burst(c.x, c.y, { n: 8, colors: ['#8dffb9', '#fff', accCss(1)], shape: 'spark', speed: [90, 260], life: [.25, .5], size: [1.5, 2.5], g: 500, add: true });
          }
        }
      }
      swOk = ok;
    })).observe(chips, { childList: true });
    if (clock) new MutationObserver(safe(function () {
      if (!P() || !clock.textContent || FX.screen() !== 'swap') return;
      var go = clock.classList.contains('go'), low = clock.classList.contains('low');
      anim(clock, go
        ? [{ scale: '1', rotate: '0deg' }, { scale: '1.3', rotate: '-2deg', offset: .25 }, { scale: '.95', rotate: '1deg', offset: .6 }, { scale: '1', rotate: '0deg' }]
        : low ? [{ scale: '1', rotate: '0deg' }, { scale: '1.18', rotate: '2deg', offset: .25 }, { scale: '.97', rotate: '-1.5deg', offset: .6 }, { scale: '1', rotate: '0deg' }]
        : [{ scale: '1' }, { scale: '1.07', offset: .3 }, { scale: '1' }],
        { duration: go ? 460 : low ? 380 : 260, easing: 'ease-out' });
    })).observe(clock, { childList: true, characterData: true, subtree: true });
  }

  /* ================= Anschlüsse ================= */
  FX.on('screen', safe(onScreen));
  FX.on('level', safe(function (d) {
    if (d.power) return;
    stopAll(); endOut(); tick = null;
    for (var i = 0; i < slamT.length; i++) win.clearTimeout(slamT[i]);
    slamT.length = 0;
    all(doc, '.fxs-bloom').forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
  }));
  var rsT = 0;
  win.addEventListener('resize', function () { win.clearTimeout(rsT); rsT = win.setTimeout(safe(noteLayout), 350); });

  safe(function () {
    watchSheets(); watchTiles(); watchSwap(); watchCode();
    var id = FX.screen();
    curSec = secOf(id);
    layT = win.setTimeout(safe(noteLayout), 900);
    if (!P() || !id) return;
    /* erster Aufruf der Seite: gleicher Auftritt wie bei einem Wechsel */
    enter(id, '', false, true);
    if (id === 'start') logoSlam(260, true);
    if (id === 'lobby') codeTick(260);
    if (id === 'swap') swapReset();
  })();
})();
