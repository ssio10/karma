/* fx-ui – Bewegung und Saft für die Oberfläche außerhalb der Karten (Vorbild Balatro / Revolut):
 * Knöpfe mit Gewicht (Stauchen, Federn beim Loslassen, Herzschlag, Welle, Glanz, Funken), gleitende Segment-Auswahl, Titel-Buchstaben, Bildschirm-Wisch,
 * große Wörter Buchstabe für Buchstabe, Zähler mit Pop und Hochzählen, Zugwechsel-Hüpfer, „Du bist dran“, Lobby-Pops,
 * gestaffelte Blätter, Spotlight unter der Maus.
 * Hängt nur an allgemeinen Klassen (.btn, .seg, .sheet-wrap, .tbar, .opp, .dkc …) und beobachtet das DOM – neue Knöpfe,
 * Zeilen und Zähler machen von selbst mit. Auf fremden Knoten nur translate / rotate / scale (Juice schreibt transform),
 * bewegt wird per Web Animations (kein Klassen-Umschalten: das Spiel setzt className oft neu). */
(function () {
  'use strict';
  var win = window, doc = document, FX = win.FX;
  if (!FX || !doc.body) return;
  var body = doc.body, layer = null;
  var canAnim = !!(win.Element && win.Element.prototype.animate);
  var fine = !!(win.matchMedia && win.matchMedia('(hover: hover) and (pointer: fine)').matches);
  function P() { return FX.power(); }
  function now() { return win.performance.now(); }
  function safe(fn) { return function () { try { return fn.apply(this, arguments); } catch (e) { console.error(e); } }; }
  function anim(n, kf, o) {
    if (!canAnim || !n) return null;
    try { return n.animate(kf, o); } catch (e) { return null; }
  }
  function mk(tag, cls) { var n = doc.createElement(tag); if (cls) n.className = cls; return n; }
  function gone(n) { if (n && n.parentNode) n.parentNode.removeChild(n); }
  function getLayer() {
    if (layer) return layer;
    layer = mk('div', 'fxu-layer');
    layer.id = 'fxuLayer';
    layer.setAttribute('aria-hidden', 'true');
    body.appendChild(layer);
    return layer;
  }
  /* Kasten in der Ebene genau über einen Knoten legen (ein Rechteck messen, Rundung übernehmen) */
  function boxOver(n, cls, r) {
    r = r || n.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return null;
    var d = mk('div', cls), rad = '12px';
    try { rad = win.getComputedStyle(n).borderRadius || rad; } catch (e) {}
    d.style.cssText = 'left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;border-radius:' + rad + ';';
    getLayer().appendChild(d);
    d._r = r;
    return d;
  }
  /* liegt der Knoten wirklich oben (nicht unter einem Blatt, nicht auf einem versteckten Bildschirm)? */
  function onTop(n, r) {
    r = r || n.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    var t = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!t && (t === n || n.contains(t));
  }
  function accCss(a) { var c = FX.accent(); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (a == null ? 1 : a) + ')'; }

  /* ================= 1. Knöpfe ================= */
  var lastDown = 0, downBtn = null;
  function pressable(t) {
    var b = t && t.closest ? t.closest('button, .btn, [role="button"]') : null;
    if (!b || b.disabled) return null;
    /* Stapel und Tisch-Flächen sind auch Knöpfe – dort misst Juice Rechtecke für Kartenflüge: nicht anfassen */
    if (b.closest('.table, .dk-table, .nr-table, .hand, .my-table, #fx') || b.querySelector('.card')) return null;
    return b;
  }
  function isPrimary(b) {
    return b.classList.contains('btn') && !/(^| )(sec|ghost|danger|small|away|quiet)( |$)/.test(b.className);
  }
  /* Drücken hält CSS (:active, gestaucht); beim Loslassen schnellt der Knopf über die Ruhelage hinaus und pendelt aus */
  function release(b) {
    var big = b.classList.contains('btn');
    anim(b, big
      ? [{ scale: '.955 .9' }, { scale: '1.07 .9', offset: .2 }, { scale: '.965 1.07', offset: .44 }, { scale: '1.022 .982', offset: .68 }, { scale: '.995 1.004', offset: .86 }, { scale: '1 1' }]
      : [{ scale: '.9 .9' }, { scale: '1.12 .92', offset: .24 }, { scale: '.95 1.07', offset: .52 }, { scale: '1.02 .99', offset: .78 }, { scale: '1 1' }],
      { duration: big ? 520 : 420, easing: 'ease-out' });
  }
  /* Herzschlag des Hauptknopfs: ein Ring löst sich vom Rand, der Knopf zuckt leicht mit */
  function beat(b, r) {
    var d = boxOver(b, 'fxu-beat', r);
    if (!d) return;
    var sx = 1 + 26 / r.width, sy = 1 + 26 / r.height;
    var a = anim(d, [{ scale: '1 1', opacity: .95 }, { scale: sx + ' ' + sy, opacity: 0 }], { duration: 760, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'both' });
    if (a) a.onfinish = a.oncancel = function () { gone(d); }; else gone(d);
    anim(b, [{ scale: '1 1' }, { scale: '1.045 1.06', offset: .22 }, { scale: '.99 .985', offset: .55 }, { scale: '1 1' }], { duration: 460, easing: 'ease-out' });
  }
  function ripple(b, x, y) {
    var r = b.getBoundingClientRect();
    var d = boxOver(b, 'fxu-rip' + (isPrimary(b) ? '' : ' soft'), r);
    if (!d) return;
    if (!x && !y) { x = r.left + r.width / 2; y = r.top + r.height / 2; }
    var lx = x - r.left, ly = y - r.top;
    var rad = Math.sqrt(Math.pow(Math.max(lx, r.width - lx), 2) + Math.pow(Math.max(ly, r.height - ly), 2));
    var i = mk('i');
    i.style.cssText = 'left:' + (lx - rad) + 'px;top:' + (ly - rad) + 'px;width:' + rad * 2 + 'px;height:' + rad * 2 + 'px;';
    d.appendChild(i);
    var a = anim(i, [{ transform: 'scale(.05)', opacity: .9 }, { transform: 'scale(1)', opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' });
    if (a) a.onfinish = a.oncancel = function () { gone(d); }; else gone(d);
  }
  /* Glanzstreifen, der einmal über den Knoten zieht */
  function sheen(b, dur, r) {
    var d = boxOver(b, 'fxu-sheen', r);
    if (!d) return;
    var i = mk('i');
    d.appendChild(i);
    var a = anim(i, [{ translate: '-140% 0' }, { translate: '340% 0' }], { duration: dur || 620, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'both' });
    if (a) a.onfinish = a.oncancel = function () { gone(d); }; else gone(d);
  }
  doc.addEventListener('pointerdown', safe(function (e) {
    if (!P()) return;
    lastDown = now();
    var b = pressable(e.target);
    downBtn = b;
    if (!b) return;
    segRemember(b);
    if (b.matches('.btn, .seg button, .dz button, .game-tile, .rrow, .game-banner')) ripple(b, e.clientX, e.clientY);
  }), true);
  doc.addEventListener('pointerup', safe(function (e) {
    var b = downBtn;
    if (!P() || !b || !b.contains(e.target) || b.disabled) return;
    release(b);
  }), true);
  doc.addEventListener('click', safe(function (e) {
    if (!P()) return;
    var b = pressable(e.target);
    if (!b) return;
    if (!e.detail && now() - lastDown > 700) release(b);   /* Tastatur (Enter/Leertaste): kein pointerup */
    if (!isPrimary(b)) return;
    var x = e.clientX, y = e.clientY;
    if (!x && !y) { var c = FX.centerOf(b); x = c.x; y = c.y; }
    var acc = accCss(1);
    FX.burst(x, y, { n: 12, colors: [acc, '#fff', '#ffe9a8'], shape: 'spark', speed: [140, 420], life: [.25, .55], size: [1.5, 3], g: 700, drag: .08, add: true });
    if (P() > 1) FX.burst(x, y, { n: 4, colors: [acc, '#fff'], shape: 'star', speed: [60, 200], life: [.4, .7], size: [3, 6], size2: 0, g: 300, add: true });
    FX.ring(x, y, { r0: 4, r1: 46, life: .35, color: acc, alpha: .55, width: 2 });
  }), true);
  if (fine) doc.addEventListener('mouseover', safe(function (e) {
    if (!P()) return;
    var b = e.target && e.target.closest ? e.target.closest('.btn') : null;
    if (!b || b.disabled || (e.relatedTarget && b.contains(e.relatedTarget))) return;
    if (b._fxuSh && now() - b._fxuSh < 900) return;
    b._fxuSh = now();
    sheen(b, 560);
  }), true);
  /* Hauptknopf lädt ein: Herzschlag (Ring + Zucken), auf Stufe 2 dazu ein Glanzstreifen – nur wenn er wirklich oben liegt */
  var IDLE = '.btn.big:not(.sec):not(.ghost):not(.danger), .foot > .btn:not(.sec):not(.ghost):not(.danger), .over.open .over-btns > .btn:not(.sec)';
  var beatN = 0;
  win.setInterval(safe(function () {
    beatN++;
    if (!P() || FX.lite() || doc.visibilityState === 'hidden' || now() - lastDown < 1500 || now() < quietUntil + 600) return;
    if (P() < 2 && beatN % 2) return;
    var l = doc.querySelectorAll(IDLE);
    for (var i = 0; i < l.length; i++) {
      var b = l[i];
      if (b.disabled) continue;
      var r = b.getBoundingClientRect();
      if (!onTop(b, r)) continue;
      beat(b, r);
      if (P() > 1 && beatN % 2) sheen(b, 820, r);
      break;
    }
  }), 2700);

  /* ---------- Segment-Schalter: die Auswahl gleitet vom alten zum neuen Feld ---------- */
  var GROUP = '.seg, .dz, [role="tablist"], [role="radiogroup"]';
  var segFrom = null;   /* { g: Gruppe, r: Rechteck des bisher gewählten Felds, t: Zeit } */
  function segRemember(b) {
    var g = b.closest(GROUP);
    segFrom = null;
    if (!g) return;
    var old = g.querySelector('[aria-pressed="true"], [aria-selected="true"]');
    if (!old || old === b) return;
    segFrom = { g: g, r: old.getBoundingClientRect(), t: now() };
  }
  function segSlide(b) {
    var s = segFrom;
    segFrom = null;
    if (!s || now() - s.t > 1200 || !s.g.contains(b)) return;
    var r = b.getBoundingClientRect(), d = boxOver(b, 'fxu-thumb', r);
    if (!d) return;
    var dx = s.r.left - r.left, dy = s.r.top - r.top, sx = s.r.width / r.width;
    var a = anim(d, [
      { translate: dx + 'px ' + dy + 'px', scale: sx + ' 1', opacity: 1, easing: 'cubic-bezier(.3,1.45,.5,1)' },
      { translate: '0 0', scale: '1 1', opacity: 1, offset: .72, easing: 'ease-out' },
      { translate: '0 0', scale: '1 1', opacity: 0 }
    ], { duration: 430, fill: 'both' });
    if (a) a.onfinish = a.oncancel = function () { gone(d); }; else gone(d);
  }
  function pop(n, k) {
    k = k || 1.12;
    anim(n, [{ scale: '1' }, { scale: String(k), offset: .35 }, { scale: String(1 - (k - 1) * .3), offset: .7 }, { scale: '1' }], { duration: 340, easing: 'ease-out' });
  }
  if (win.MutationObserver) new MutationObserver(safe(function (ms) {
    if (!P() || now() - lastDown > 1500) return;   /* nur nach einem Tipp – nicht beim stillen Neuzeichnen */
    for (var i = 0; i < ms.length; i++) {
      var t = ms[i].target;
      if (ms[i].oldValue === 'true' || t.getAttribute(ms[i].attributeName) !== 'true') {
        /* Umschalt-Knopf („Ton: an“ → „Ton: aus“) federt auch beim Ausschalten */
        if (t === downBtn && !t.closest(GROUP)) pop(t, 1.07);
        continue;
      }
      if (t.closest(GROUP)) { segSlide(t); pop(t, 1.09); }
      else if (t === downBtn) pop(t, 1.07);
    }
  })).observe(body, { attributes: true, subtree: true, attributeFilter: ['aria-pressed', 'aria-selected'], attributeOldValue: true });

  /* ================= 2. Startseite: Titel in Buchstaben ================= */
  function splitLogo() {
    var l = doc.querySelectorAll('.logo');
    for (var i = 0; i < l.length; i++) {
      var h = l[i];
      if (h.querySelector('.fxu-ll') || h.children.length) continue;
      var txt = h.textContent || '', ch = Array.from ? Array.from(txt) : txt.split('');
      if (!ch.length || ch.length > 14) continue;
      h.setAttribute('aria-label', txt);
      h.textContent = '';
      for (var j = 0; j < ch.length; j++) {
        if (ch[j] === ' ') { h.appendChild(doc.createTextNode(' ')); continue; }
        var s = mk('span', 'fxu-ll');
        s.setAttribute('aria-hidden', 'true');
        s.style.setProperty('--i', j);
        s.textContent = ch[j];
        h.appendChild(s);
      }
    }
  }
  function unsplitLogo() {
    var l = doc.querySelectorAll('.logo');
    for (var i = 0; i < l.length; i++) if (l[i].querySelector('.fxu-ll')) l[i].textContent = l[i].getAttribute('aria-label') || l[i].textContent;
  }

  /* ================= 3. Bildschirmwechsel: Lichtwisch (nur an den Tisch und vom Tisch weg; die Bewegung der Inhalte
   * macht fx-screens.js) ================= */
  var wipeAt = 0;
  function wipe(back) {
    if (!P() || !canAnim || now() - wipeAt < 600) return;
    wipeAt = now();
    var w = mk('div', 'fxu-wipe'), d = mk('i', 'd'), a = mk('i', 'a'), b = mk('i', 'b');
    w.appendChild(d); w.appendChild(a); w.appendChild(b);
    getLayer().appendChild(w);
    var from = back ? '150% 0' : '-110% 0', to = back ? '-110% 0' : '150% 0';
    anim(d, [{ opacity: .9 }, { opacity: 0 }], { duration: 300, easing: 'ease-out', fill: 'both' });
    anim(b, [{ translate: from }, { translate: back ? '-60% 0' : '300% 0' }], { duration: 300, delay: 40, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'both' });
    var m = anim(a, [{ translate: from, opacity: 1 }, { translate: to, opacity: 1, offset: .8 }, { translate: to, opacity: 0 }], { duration: 340, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'both' });
    if (m) m.onfinish = m.oncancel = function () { gone(w); }; else gone(w);
    win.setTimeout(function () { gone(w); }, 700);
  }
  var ORDER = { start: 0, connect: 1, lobby: 2, swap: 3, game: 4, durak: 4, naurang: 4 };

  /* ================= 4. Große Wörter ================= */
  function word(d) {
    if (!P() || !d.node) return;
    var t = d.node.querySelector('.bw-t');
    if (!t || t.children.length) return;
    var txt = t.textContent || '', ch = Array.from ? Array.from(txt) : txt.split('');
    if (!ch.length || ch.length > 28) return;
    var step = Math.min(34, 210 / ch.length), k = 0;
    t.textContent = '';
    for (var i = 0; i < ch.length; i++) {
      if (/\s/.test(ch[i])) { t.appendChild(doc.createTextNode(ch[i])); continue; }
      var s = mk('span', 'fxu-wl');
      s.style.setProperty('--d', Math.round(k * step) + 'ms');
      s.textContent = ch[i];
      t.appendChild(s);
      k++;
    }
  }

  /* ================= 5. Zähler und 6. Zugwechsel: ein Blick aufs DOM je Bild, wenn sich etwas geändert hat ================= */
  var COUNT = '[class$="-count"], [class*="-count "], .opp-n, .dkc-n, .dk-n, .nr-n, .btn-count';
  var TURN = '.opp.turn, .dkc.wait, .dkc.turn';
  var cst = {}, turnKey = null, turnInit = false, dirty = false, quietUntil = 0;
  function numPop(n, up, big) {
    var k = big ? 1.55 : 1.38, hi = up ? 'rgba(120,255,170,' : 'rgba(255,214,110,';
    anim(n, [
      { scale: '1', filter: 'brightness(1)', outline: '0px solid ' + hi + '0)', outlineOffset: '0px' },
      { scale: String(k), filter: 'brightness(1.6)', outline: '2.5px solid ' + hi + '.95)', outlineOffset: '0px', offset: .28 },
      { scale: '.93', filter: 'brightness(1.15)', outline: '1.5px solid ' + hi + '.4)', outlineOffset: '5px', offset: .62 },
      { scale: '1', filter: 'brightness(1)', outline: '0px solid ' + hi + '0)', outlineOffset: '9px' }
    ], { duration: big ? 460 : 380, easing: 'ease-out' });
  }
  function countTo(n, st, from, to, text) {
    var c = { last: String(from), text: text, el: n }, t0 = now(), dur = Math.min(520, 70 * Math.abs(to - from) + 120);
    st.cnt = c;
    n.textContent = c.last;
    FX.tick(function (dt, t) {
      if (st.cnt !== c) return false;
      if (n.textContent !== c.last || !n.isConnected) { st.cnt = null; return false; }   /* das Spiel hat neu geschrieben */
      var k = Math.min(1, (t - t0) / dur);
      k = 1 - (1 - k) * (1 - k);
      if (k >= 1) { st.cnt = null; c.last = text; n.textContent = text; return false; }
      var s = String(Math.round(from + (to - from) * k));
      if (s !== c.last) { c.last = s; n.textContent = s; }
    });
  }
  function scan() {
    dirty = false;
    if (!P()) return;
    var l = doc.querySelectorAll(COUNT), idx = {}, i, n, key, calm = now() < quietUntil;
    for (i = 0; i < l.length; i++) {
      n = l[i];
      if (n.children.length) continue;
      if (n.id) key = '#' + n.id;
      else { var c = String(n.className).split(' ')[0]; idx[c] = (idx[c] || 0) + 1; key = c + ':' + idx[c]; }
      var txt = n.textContent, st = cst[key];
      if (st && st.cnt && st.el === n && txt === st.cnt.last) continue;   /* meine eigene Zwischenzahl */
      var m = /^\s*(\d{1,4})\s*(\/\s*\d+)?\s*$/.exec(txt);
      if (!m) { delete cst[key]; continue; }
      var v = +m[1];
      if (!st) { cst[key] = { v: v, el: n, cnt: null }; continue; }
      st.cnt = null;
      if (v !== st.v && !calm) {
        var jump = Math.abs(v - st.v);
        numPop(n, v > st.v, jump >= 3);
        if (jump >= 3 && jump <= 60 && !m[2] && st.el === n) countTo(n, st, st.v, v, txt);
      }
      st.v = v; st.el = n;
    }
    /* Zugwechsel: der Platz, der jetzt dran ist, hüpft kurz */
    var tn = doc.querySelector(TURN), tk = null;
    if (tn) {
      tk = tn.getAttribute('data-seat');
      if (tk == null) { var sib = doc.querySelectorAll('.opp'); tk = 'o' + Array.prototype.indexOf.call(sib, tn); }
      if (tn.classList.contains('opp') && !tn._fxuPh) { tn._fxuPh = 1; tn.style.setProperty('--fxu-ph', -Math.round(now() % 2400) + 'ms'); }
    }
    if (tk !== turnKey) {
      turnKey = tk;
      if (tn && turnInit && !calm) {
        anim(tn, [{ translate: '0 0', scale: '1' }, { translate: '0 -5px', scale: '1.07', offset: .3 }, { translate: '0 1px', scale: '.985', offset: .65 }, { translate: '0 0', scale: '1' }], { duration: 430, easing: 'ease-out' });
      }
    }
    turnInit = true;
  }
  function seatPop(s) {
    var av = s.querySelector('.av') || s, c = FX.centerOf(av);
    if (!c.x && !c.y) return;
    var col = accCss(1);
    FX.ring(c.x, c.y, { r0: 18, r1: 54, life: .5, color: col, alpha: .6, width: 2.5 });
    FX.burst(c.x, c.y, { n: 9, colors: [col, '#fff'], shape: 'dot', speed: [90, 210], life: [.3, .6], size: [1.5, 3], size2: 0, g: 240, add: true });
  }
  if (win.MutationObserver) new MutationObserver(safe(function (ms) {
    if (!P()) return;
    var pops = 0;
    for (var i = 0; i < ms.length; i++) {
      var ad = ms[i].addedNodes;
      for (var j = 0; j < ad.length; j++) {
        var n = ad[j];
        if (n.nodeType === 1 && pops < 3 && n.classList.contains('seat') && n.classList.contains('pop') && now() > quietUntil) {
          pops++;
          win.requestAnimationFrame(safe(seatPop.bind(null, n)));
        }
      }
    }
    if (!dirty) { dirty = true; win.requestAnimationFrame(safe(scan)); }
  })).observe(body, { childList: true, subtree: true, characterData: true });

  /* ---------- „Du bist dran“: die Zugleiste bekommt einen kurzen, deutlichen Auftritt ---------- */
  function myTurn(bar) {
    if (!P() || now() < quietUntil) return;
    var r = bar.getBoundingClientRect();
    if (r.width < 20) return;
    anim(bar, [{ rotate: '0deg' }, { rotate: '-2.2deg', offset: .2 }, { rotate: '1.6deg', offset: .5 }, { rotate: '-.6deg', offset: .78 }, { rotate: '0deg' }], { duration: 520, easing: 'ease-out' });
    sheen(bar, 600, r);
    var y = r.top + r.height / 2, col = accCss(1), o = { n: 8, colors: [col, '#fff', '#ffe9a8'], shape: 'spark', speed: [120, 340], life: [.3, .6], size: [1.5, 3], g: 500, drag: .1, add: true, spread: 120 };
    o.angle = 180; FX.burst(r.left + 6, y, o);
    o.angle = 0; FX.burst(r.right - 6, y, o);
    if (P() > 1) FX.ring(r.left + r.width / 2, y, { r0: r.height / 2, r1: r.width * .62, life: .5, color: col, alpha: .35, width: 2 });
  }
  function watchBars() {
    if (!win.MutationObserver) return;
    var l = doc.querySelectorAll('.tbar');
    for (var i = 0; i < l.length; i++) (function (bar) {
      if (bar._fxuW) return;
      bar._fxuW = true;
      var was = bar.classList.contains('me');
      new MutationObserver(safe(function () {
        var is = bar.classList.contains('me');
        if (is && !was) myTurn(bar);
        was = is;
      })).observe(bar, { attributes: true, attributeFilter: ['class'] });
    })(l[i]);
  }

  /* ================= 7. Blätter: Inhalt gestaffelt, nur beim Aufgehen ================= */
  function watchSheets() {
    if (!win.MutationObserver) return;
    var l = doc.querySelectorAll('.sheet-wrap');
    for (var i = 0; i < l.length; i++) (function (w) {
      if (w._fxuW) return;
      w._fxuW = true;
      var was = w.classList.contains('open'), tm = 0;
      new MutationObserver(safe(function () {
        var is = w.classList.contains('open') && !w.classList.contains('closing');
        if (is && !was && P()) {
          w.setAttribute('data-fxu-in', '');
          win.clearTimeout(tm);
          tm = win.setTimeout(function () { w.removeAttribute('data-fxu-in'); }, 950);
        }
        if (!is) w.removeAttribute('data-fxu-in');
        was = is;
      })).observe(w, { attributes: true, attributeFilter: ['class'] });
    })(l[i]);
  }

  /* ================= 9. Spotlight unter der Maus (nur Geräte mit Maus, nur Stufe 2) ================= */
  var SPOT = '.game-tile, .dz button, .rrow, .code-card, .seat-box, .game-banner, .start-block, .room-opts, .btn.sec.big, .dk-place, .rank';
  var spot = null, spotT = null, spotR = null, spotAt = 0, spotQ = false, spotE = null;
  function spotHide() { if (spot) spot.classList.remove('on'); spotT = null; }
  function spotMove() {
    spotQ = false;
    var e = spotE;
    if (!e || P() < 2) { spotHide(); return; }
    var t = e.target && e.target.closest ? e.target.closest(SPOT) : null;
    if (!t || t.disabled) { spotHide(); return; }
    if (!spot) { spot = mk('div', 'fxu-spot'); getLayer().appendChild(spot); }
    if (t !== spotT || now() - spotAt > 350) {
      var r = t.getBoundingClientRect(), rad = '12px', clip = 'none';
      try { rad = win.getComputedStyle(t).borderRadius || rad; } catch (er) {}
      var sc = t.closest('.scrolly, .scrollx, .sheet');
      if (sc && sc !== t) {
        var q = sc.getBoundingClientRect();
        clip = 'inset(' + Math.max(0, q.top - r.top) + 'px ' + Math.max(0, r.right - q.right) + 'px ' + Math.max(0, r.bottom - q.bottom) + 'px ' + Math.max(0, q.left - r.left) + 'px)';
      }
      spot.style.left = r.left + 'px'; spot.style.top = r.top + 'px'; spot.style.width = r.width + 'px'; spot.style.height = r.height + 'px';
      spot.style.borderRadius = rad; spot.style.clipPath = clip;
      spotT = t; spotR = r; spotAt = now();
    }
    spot.style.setProperty('--x', (e.clientX - spotR.left) + 'px');
    spot.style.setProperty('--y', (e.clientY - spotR.top) + 'px');
    spot.classList.add('on');
  }
  if (fine) {
    doc.addEventListener('pointermove', function (e) {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      spotE = e;
      if (!spotQ) { spotQ = true; win.requestAnimationFrame(safe(spotMove)); }
    }, { passive: true, capture: true });
    doc.addEventListener('scroll', function () { spotE = null; spotHide(); }, { passive: true, capture: true });
    doc.addEventListener('pointerdown', function () { spotAt = 0; }, true);
    doc.addEventListener('mouseleave', function () { spotE = null; spotHide(); });
  }

  /* ================= Anschlüsse ================= */
  FX.on('word', safe(word));
  FX.on('screen', safe(function (d) {
    cst = {}; turnKey = null; turnInit = false;
    quietUntil = now() + 900;   /* beim Aufbau eines Bildschirms nicht alles auf einmal hüpfen lassen */
    spotHide();
    watchBars(); watchSheets();
    if (P()) splitLogo();
    if (d.was && Math.max(ORDER[d.id] || 0, ORDER[d.was] || 0) >= 3) wipe((ORDER[d.id] || 0) < (ORDER[d.was] || 0));
  }));
  FX.on('level', safe(function (d) {
    if (d.power) { splitLogo(); return; }
    /* aus: Reste wegräumen, laufende Zähler beenden */
    unsplitLogo();
    for (var k in cst) if (cst[k].cnt) { try { cst[k].cnt.el.textContent = cst[k].cnt.text; } catch (e) {} cst[k].cnt = null; }
    cst = {};
    spotHide();
    if (layer) while (layer.firstChild && layer.firstChild !== spot) layer.removeChild(layer.firstChild);
    var l = doc.querySelectorAll('[data-fxu-in]');
    for (var i = 0; i < l.length; i++) l[i].removeAttribute('data-fxu-in');
  }));
  FX.on('design', safe(function () { if (P()) splitLogo(); }));

  safe(function () {
    quietUntil = now() + 900;
    watchBars(); watchSheets();
    if (P()) splitLogo();
  })();
})();
