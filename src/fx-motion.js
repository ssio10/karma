/* fx-motion – Gewicht und Federung rund um die Kartenbewegung (zweite Runde, Vorbild Balatro).
 * Juice (juice.js) bewegt die fliegende Karte selbst: Anlauf, Schräglage, Überschwingen, Stauchen. Diese Datei kümmert
 * sich um alles, was DANEBEN reagiert – in allen drei Spielen gleich, weil alle dieselbe Hand (.hand > .hc > .bob > .card)
 * und dieselben Flüge benutzen:
 *   1. Landung in der Hand: der Flug-Klon verschwindet im Moment der Landung, die echte Karte „schnappt“ ein
 *      (stauchen, strecken, aus dem geschlossenen Fächer aufdrehen) und die Nachbarn zucken als Welle nach außen.
 *   2. Landung auf dem Tisch: die Karten, die schon dort liegen, zittern kurz.
 *   3. Abheben vom Nachziehstapel: der Stapel gibt einen Rückstoß gegen die Flugrichtung und federt nach.
 *   4. Auswählen: die Karte wackelt beim Abheben, die Nachbarn rücken zur Seite, solange sie gewählt ist.
 * Geschrieben werden nur Klassen und CSS-Variablen; bewegt wird in fx-motion.css über translate, rotate und scale
 * (einzelne Eigenschaften – transform und opacity der Karten gehören Juice). Layout wird nie in einer Schleife über
 * Bilder gelesen: nur einmal je Landung bzw. höchstens alle 400 ms für die Stapel. Bei FX.power() === 0 passiert nichts. */
(function () {
  'use strict';
  var doc = document, win = window, FXK = win.FX;
  if (!FXK || !doc.body || !win.MutationObserver) return;
  var HANDS = ['hand', 'dkHand', 'nrHand'], STOCKS = [['stock', 'stockCards'], ['dkStock', 'dkStack'], ['nrStock', 'nrStack']];
  function now() { return win.performance.now(); }
  function live() { return FXK.power() > 0; }

  /* Eine Klassen-Animation (neu) starten, ohne Layout zu erzwingen: Läuft sie schon, wechselt die Klasse fxm-alt auf
   * die gleichlautende zweite Keyframe-Regel – der Browser beginnt dann von vorn. */
  function pulse(n, cls, ms) {
    if (!n || !n.classList) return;
    var T = n._fxmT || (n._fxmT = {});
    if (T[cls]) { clearTimeout(T[cls]); n.classList.toggle('fxm-alt'); }
    else n.classList.add(cls);
    T[cls] = setTimeout(function () { T[cls] = 0; n.classList.remove(cls); }, ms);
  }
  function cardOf(hc) { return hc._card || hc.querySelector('.card'); }
  function idx(hc, fallback) { return hc._i == null ? fallback : hc._i; }

  /* ---------- 1 + 2: Landung ---------- */
  var landed = [], flushT = 0;
  FXK.on('land', function (d) {
    if (!live() || !d.to || !d.node) return;
    var to = d.to;
    landed.push({ node: d.node, cx: to.x + to.w / 2, cy: to.y + to.h / 2, w: to.w, h: to.h, land: d.opt && d.opt.land != null ? d.opt.land : 1, used: false });
    /* Erst kommen (als Mikrotask) die aufgedeckten Handkarten dran, danach der Rest: Karten auf dem Tisch */
    if (!flushT) flushT = setTimeout(flush, 0);
  });
  function flush() {
    flushT = 0;
    var l = landed, i, n, hits = [];
    landed = [];
    if (!live()) return;
    try {
      for (i = 0; i < l.length && hits.length < 3; i++) {
        if (l[i].used || !(l[i].land > 0)) continue;
        var el = doc.elementFromPoint(l[i].cx, l[i].cy), c = el && el.closest ? el.closest('.card') : null;
        if (c && !c.closest('.hand')) hits.push(c);
      }
      for (i = 0; i < hits.length; i++) {
        var kids = hits[i].parentNode ? hits[i].parentNode.children : [], k = 0;
        for (n = kids.length - 1; n >= 0 && k < 5; n--) {
          var s = kids[n];
          if (s === hits[i] || !s.classList.contains('card') || s.classList.contains('inflight') || s.classList.contains('jhide')) continue;
          s.style.setProperty('--fxm-a', (k % 2 ? -1 : 1) * (1 - k * .15));
          pulse(s, 'fxm-jolt', 420);
          k++;
        }
      }
    } catch (e) { console.error(e); }
  }
  /* Eine Handkarte wurde sichtbar (Klasse incoming fiel weg) – gehört dazu ein Klon, der gerade eben gelandet ist? */
  function reveal(list) {
    if (!landed.length || !live()) return;
    var i, j, rs = [];
    for (i = 0; i < list.length; i++) rs.push(list[i].isConnected ? list[i].getBoundingClientRect() : null);
    for (i = 0; i < list.length; i++) {
      var hc = list[i], r = rs[i], best = null, bd = 1e9;
      if (!r || !r.width) continue;
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      for (j = 0; j < landed.length; j++) {
        var L = landed[j], dd = Math.abs(L.cx - cx) + Math.abs(L.cy - cy);
        if (!L.used && Math.abs(L.cx - cx) < L.w * .8 && Math.abs(L.cy - cy) < L.h * .8 && dd < bd) { best = L; bd = dd; }
      }
      if (!best) continue;
      best.used = true;
      /* Übergabe: Der Klon hat seine Arbeit getan (Juice räumt ihn weg, sobald er ruht) – ab jetzt federt die echte Karte */
      best.node.style.visibility = 'hidden';
      snapIn(hc, best.land);
    }
  }
  function snapIn(hc, land) {
    var hand = hc.parentNode, card = cardOf(hc);
    if (!hand || !card) return;
    var kids = hand.children, n = kids.length, me = idx(hc, 0), i;
    /* aus dem geschlossenen Fächer aufdrehen: außen stärker, in der Mitte gerade */
    var t = n > 1 ? me / (n - 1) - .5 : 0;
    card.style.setProperty('--fxm-r', (Math.round(-t * 26 * 10) / 10 || (Math.random() < .5 ? -4 : 4)) + 'deg');
    pulse(card, 'fxm-pop', 560);
    if (FXK.lite()) return;
    var reach = FXK.power() > 1 ? 3 : 2;
    for (i = 0; i < n; i++) {
      var o = kids[i], di = idx(o, i) - me, ad = Math.abs(di);
      if (!di || ad > reach || o.classList.contains('incoming')) continue;
      var oc = cardOf(o);
      if (!oc || oc.classList.contains('lifted')) continue;
      oc.style.setProperty('--fxm-a', String((di < 0 ? -1 : 1) * (1 - (ad - 1) * .3) * Math.min(1.3, .6 + .5 * land)));
      oc.style.setProperty('--fxm-d', (ad - 1) * 42 + 'ms');
      pulse(oc, 'fxm-rip', 520 + ad * 42);
    }
  }

  /* ---------- 4: Auswählen ---------- */
  var dirty = [], dirtyT = false;
  function spread(hand) {
    var kids = hand.children, n = kids.length, i, by = [], any = false;
    for (i = 0; i < n; i++) { by[idx(kids[i], i)] = kids[i]; if (kids[i].classList.contains('sel')) any = true; }
    var on = any && live();
    for (i = 0; i < by.length; i++) {
      var o = by[i];
      if (!o) continue;
      var me = o.classList.contains('sel'), l = by[i - 1], r = by[i + 1];
      /* Nachbar einer gewählten Karte rückt von ihr weg (Karten zwischen zwei gewählten bleiben, wo sie sind) */
      var pl = on && !me && !!r && r.classList.contains('sel'), pr = on && !me && !!l && l.classList.contains('sel');
      if (pl && pr) pl = pr = false;
      if (o._fxmL !== pl) { o._fxmL = pl; o.classList.toggle('fxm-pl', pl); }
      if (o._fxmR !== pr) { o._fxmR = pr; o.classList.toggle('fxm-pr', pr); }
    }
  }
  function mark(hand) {
    if (dirty.indexOf(hand) < 0) dirty.push(hand);
    if (dirtyT) return;
    dirtyT = true;
    win.requestAnimationFrame(function () {
      dirtyT = false;
      var l = dirty;
      dirty = [];
      for (var i = 0; i < l.length; i++) { try { spread(l[i]); } catch (e) { console.error(e); } }
    });
  }
  function seen(hc) {
    hc._fxmIn = hc.classList.contains('incoming');
    hc._fxmSel = hc.classList.contains('sel');
  }
  var mo = new MutationObserver(function (ms) {
    var shown = null, i, j;
    try {
      for (i = 0; i < ms.length; i++) {
        var m = ms[i], t = m.target;
        if (m.type === 'childList') {
          if (!t.classList.contains('hand')) continue;
          for (j = 0; j < m.addedNodes.length; j++) if (m.addedNodes[j].nodeType === 1) seen(m.addedNodes[j]);
          mark(t);
          continue;
        }
        if (!t.classList.contains('hc') || !t.parentNode) continue;
        var inc = t.classList.contains('incoming'), sel = t.classList.contains('sel');
        if (t._fxmIn && !inc) (shown = shown || []).push(t);
        t._fxmIn = inc;
        if (t._fxmSel !== undefined && t._fxmSel !== sel) {
          mark(t.parentNode);
          if (live()) { var c = cardOf(t); if (c && !c.classList.contains('lifted')) pulse(c, sel ? 'fxm-sel' : 'fxm-unsel', sel ? 520 : 320); }
        }
        t._fxmSel = sel;
      }
      if (shown) reveal(shown);
    } catch (e) { console.error(e); }
  });
  HANDS.forEach(function (id) {
    var h = doc.getElementById(id);
    if (!h) return;
    for (var i = 0; i < h.children.length; i++) seen(h.children[i]);
    mo.observe(h, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true });
  });

  /* ---------- 3: Rückstoß des Nachziehstapels ---------- */
  var stockAt = -1e9, stockR = [];
  function stocks() {
    var t = now();
    if (t - stockAt < 400) return stockR;
    stockAt = t;
    stockR = [];
    for (var i = 0; i < STOCKS.length; i++) {
      var n = doc.getElementById(STOCKS[i][0]), r = n ? n.getBoundingClientRect() : null;
      if (r && r.width) stockR.push({ n: doc.getElementById(STOCKS[i][1]) || n, x: r.left, y: r.top, w: r.width, h: r.height, next: 0 });
    }
    return stockR;
  }
  FXK.on('fly', function (d) {
    if (!live() || !d.from || !d.to) return;
    try {
      var f = d.from, cx = f.x + f.w / 2, cy = f.y + f.h / 2, l = stocks(), i;
      for (i = 0; i < l.length; i++) {
        var s = l[i];
        if (cx < s.x || cx > s.x + s.w || cy < s.y || cy > s.y + s.h) continue;
        var dl = Math.max(0, (d.opt && d.opt.delay) || 0), at = now() + dl;
        if (at < s.next) return;                 // im Strom: höchstens ein Ruck je 90 ms
        s.next = at + 90;
        var dx = d.to.x + d.to.w / 2 - cx, dy = d.to.y + d.to.h / 2 - cy, m = Math.sqrt(dx * dx + dy * dy) || 1;
        kick(s.n, -dx / m, -dy / m, dl);
        return;
      }
    } catch (e) { console.error(e); }
  });
  function kick(n, ux, uy, dl) {
    function go() {
      if (!live() || !n.isConnected) return;
      n.style.setProperty('--fxm-x', Math.round(ux * 60) / 10 + 'px');
      n.style.setProperty('--fxm-y', Math.round(uy * 60) / 10 + 'px');
      pulse(n, 'fxm-kick', 460);
    }
    if (dl > 8) setTimeout(go, dl); else go();
  }

  /* 3D-Neigung fliegender Karten (juice.js) nur auf voller Stufe und nicht auf gebremsten Geräten */
  function syncTilt() { if (win.Juice && win.Juice.cfg) win.Juice.cfg.tilt = FXK.power() > 1 && !FXK.lite(); }
  syncTilt();
  FXK.on('level', function (d) {
    syncTilt();
    stockAt = -1e9;
    HANDS.forEach(function (id) { var h = doc.getElementById(id); if (h) mark(h); });
    if (!d.power) landed = [];
  });
})();
