/* Emoji-Reaktionen (DESIGN.md 7) – für KARMA und Durak gleich. app.js ruft KarmaEmo(K) einmal auf und reicht herein:
 *   K.J, K.Snd, K.Hap, K.el, K.drop, K.rectOf, K.lsGet/lsSet, K.session() (session.emo(k, to))
 *   K.button()        sichtbarer Emoji-Knopf des laufenden Spiels (KARMA #emoBtn, Durak #dkEmo, Naurang #nrEmo, Tartib #ttEmo)
 *                     oder null
 *   K.me()            eigener Sitz (oder -1)
 *   K.spot(seat)      Mitte eines Platzes {x, y, r} – Gegner: Avatar/Panel, ich: eigene Auslage bzw. Rollenband
 *   K.targets()       Gegner, auf die man werfen kann: [{seat, x, y, r}]
 *   K.hit(seat)       Gegner wurde getroffen (Avatar wackelt 3°)
 *   K.busy()          ich bin gerade am Zug (angreifen/verteidigen bzw. KARMA dran): keine Vorschlags-Chips über Hand und Feld
 *   K.avoid()         Rechtecke, auf die der Wurf-Hinweis nicht soll (Durak: Paar-Zähler) – optional
 *   K.sugAt(sheet)    Mitte der Vorschlags-Reihe {x, y}, wenn der Tisch einen freien Platz kennt (Naurang am Rundenende:
 *                     über der Vergleichshand bzw. auf der leeren Hand) – optional; null = wie unten beschrieben
 *   K.hold(seat)      ms, die eine fremde Reaktion auf diesen Sitz noch warten soll (Naurang: solange der Stempel auf
 *                     dem Sieger liegt) – optional; 0 = sofort
 *
 * Bedienung: Tipp auf den Knopf öffnet einen Fächer mit 6 Reaktionen (Bogen, Feder lift). Tipp auf eine Reaktion: sie
 * steigt über dem eigenen Platz auf. Auf einen Gegner ziehen (oder in seine Richtung werfen): sie fliegt im Bogen
 * hin, klatscht auf und bleibt 1,5 s. Nach großen Momenten bietet suggest() drei passende Reaktionen als Chips an.
 * Netz: session.emo(k, to) – der Absender zeigt seine Reaktion sofort; fremde kommen über got(e). Alles hier ist nur
 * Bild und Ton, es sperrt nie die Eingabe (Ebenen pointer-events: none, nur Knopf, Fächer und Chips sind tippbar).
 * Alle Körper hier sind Schmuck (Juice deco): Sie beschleunigen keine Karte, werden nicht beschleunigt und enden selbst,
 * auch wenn der Tisch per finishAll springt. Pausen laufen darum über setTimeout, nicht über J.wait.
 * Ein offener Fächer fängt keine Tipps: Ein Tipp daneben klappt ihn zu und kommt trotzdem am Tisch an. */
var KarmaEmo = function (K) {
  'use strict';
  var J = K.J, Snd = K.Snd, Hap = K.Hap, el = K.el, drop = K.drop, rectOf = K.rectOf, doc = document;
  var N = window.KarmaNet;
  var LIST = N && N.EMOJI ? N.EMOJI : ['😂', '👏', '🔥', '😱', '🐢', '🍵'];
  var NAMES = ['Lachen', 'Klatschen', 'Feuer', 'Schreck', 'Beeil dich!', 'Prost'];
  var layer = doc.getElementById('emo'), fx = doc.getElementById('fx');
  var show = K.lsGet('karma.emo') !== '0';   // Reaktionen anderer zeigen (je Gerät)
  var fan = null, sug = null, ring = null, live = [];
  var MAX_LIVE = 8;

  function W() { return window.innerWidth; }
  function H() { return window.innerHeight; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function center(n) { var r = rectOf(n); return { x: r.x + r.w / 2, y: r.y + r.h / 2, r: Math.max(r.w, r.h) / 2 }; }
  function tipN() { var n = +(K.lsGet('karma.emoTip') || 0); return n >= 0 ? n : 0; }
  function pause(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  function deco(n) { return J.body(n, null, { fx: true, deco: true }); }

  /* ---------- Bild: eine Reaktion in #fx ---------- */
  function node(k, size) {
    var n = el('div', 'emo-f');
    var i = el('i', null, LIST[k]);
    n.appendChild(i);
    n.style.width = n.style.height = size + 'px';
    n.style.fontSize = Math.round(size * 0.78) + 'px';
    n._jw = n._jh = size;
    fx.appendChild(n);
    deco(n);
    live.push(n);
    /* Nie mehr als 8 auf einmal: die älteste verschwindet */
    while (live.length > MAX_LIVE) { var old = live.shift(); drop(old); }
    return n;
  }
  function gone(n) {
    var i = live.indexOf(n);
    if (i >= 0) live.splice(i, 1);
    drop(n);
  }
  function box(c, s) { return { x: c.x - s / 2, y: c.y - s / 2, w: s, h: s }; }
  /* Steigt über einem Platz auf (1,2 s, 60 px, leichtes Schwanken per CSS) */
  function rise(k, c, big) {
    if (!c) return;
    var s = big ? 52 : 40, n = node(k, s), b = n._jb;
    n.classList.add('rise');
    /* Start knapp über dem Platz, steigt 60 px; ganz oben (Gegner in der ersten Reihe) beginnt es auf dem Avatar und
     * bleibt unter der Kopfleiste */
    var top = 50, x = c.x - s / 2 + (Math.random() - 0.5) * 10, y = c.y - (c.r || 20) - s * 0.35, rise = 60;
    if (y - rise < top) { y = Math.max(top, c.y - s * 0.6); rise = Math.max(14, Math.min(60, y - top + 14)); }
    y = clamp(y, top, H() - s - 8);
    x = clamp(x, 6, W() - s - 6);
    if (J.reduced()) {
      J.set(b, { x: x, y: y, o: 0 });
      J.tween(b, { o: 1 }, { dur: 140 }).then(function () { return pause(900); }).then(function () { return J.tween(b, { o: 0 }, { dur: 200 }); }).then(function () { gone(n); });
      return;
    }
    J.set(b, { x: x, y: y + 10, s: 0.3, o: 0 });
    J.to(b, { s: 1, o: 1 }, 'lift');
    J.tween(b, { y: y - rise }, { dur: 1200, ease: 'outQuad' }).then(function () {
      return J.tween(b, { o: 0, s: 0.8 }, { dur: 220 });
    }).then(function () { gone(n); });
  }
  /* Fliegt im Bogen von a nach b, klatscht auf (s 1,4 → 1), der Getroffene wackelt, bleibt 1,5 s */
  function hurl(k, from, to, seat, big, n0) {
    if (!to) return;
    /* Trifft es mich, landet es knapp über der Hand (to.ly) und bleibt kürzer – meine Karten bleiben lesbar */
    var me = seat != null && seat === K.me(), s = me ? 46 : big ? 54 : 42, n = n0 || node(k, s);
    /* nie genau aufeinander: kleiner Versatz und Drehung, damit drei schnelle Würfe drei Treffer zeigen */
    var jx = (Math.random() - 0.5) * 26, jy = me ? 0 : (Math.random() - 0.5) * 16, ty = me && to.ly != null ? to.ly : to.y;
    var dst = box({ x: clamp(to.x + jx, s / 2 + 4, W() - s / 2 - 4), y: clamp(ty + jy, s / 2 + 30, H() - s / 2 - 4) }, s);
    dst.r = (Math.random() - 0.5) * 24;
    var src = from ? box(from, s) : null;
    /* Bogen nach Strecke (≤ 70 px) und nie über die Kopfleiste; aus dem Ziehen direkt auf dem Ziel losgelassen: kein
     * Flug, es klatscht an Ort und Stelle auf */
    var p0 = src || (n._jb ? { x: n._jb.p.x, y: n._jb.p.y } : dst), dist = Math.sqrt((dst.x - p0.x) * (dst.x - p0.x) + (dst.y - p0.y) * (dst.y - p0.y));
    var arc = Math.max(0, Math.min(70, dist * 0.35, Math.min(p0.y, dst.y) - 44));
    function landed(quiet) {
      if (quiet) return;
      Snd.play('emoPop', 0, { gain: 0.9 });
      var b = n._jb;
      if (!J.reduced()) { J.set(b, { s: 1.4 }); J.to(b, { s: 1 }, 'stamp'); }
      if (seat != null && seat >= 0) K.hit(seat);
    }
    var go;
    if (!src && dist < 40) {
      var b0 = n._jb;
      J.to(b0, { x: dst.x, y: dst.y, r: dst.r, rx: 0, ry: 0, lift: 0 }, 'snap');
      landed(false);
      go = Promise.resolve();
    } else {
      go = J.fly(n, src, dst, { dur: J.reduced() ? null : 420, arc: arc, spin: (dst.x >= p0.x ? 1 : -1) * 18, land: 0, keep: true, onLand: landed });
    }
    go.then(function () {
      return pause(me ? 1000 : 1500);
    }).then(function () {
      return J.tween(n._jb, { o: 0, y: n._jb.p.y - 12 }, { dur: 240 });
    }).then(function () { gone(n); });
  }
  /* Eine Reaktion zeigen: from = Sitz des Absenders, to = Ziel-Sitz oder -1 */
  function play(k, from, to, start) {
    var me = K.me();
    if (to >= 0 && to !== from) {
      var a = start || K.spot(from), b = K.spot(to);
      if (!b) return;
      if (!a) a = { x: W() / 2, y: -30 };
      hurl(k, a, b, to, to === me, null);
    } else {
      rise(k, K.spot(from), from === me);
      Snd.play('emoPop', 0, { gain: 0.7 });
    }
  }

  /* Fremde Reaktion: Hält der Tisch den Ziel-Sitz gerade frei (Stempel), wartet sie – höchstens etwa 4 s */
  function deliver(e, n) {
    var w = K.hold ? K.hold(e.to) : 0;
    if (w > 0 && n < 16) {
      setTimeout(function () { if (show && doc.visibilityState !== 'hidden' && K.button()) deliver(e, n + 1); }, w);
      return;
    }
    play(e.k, e.from, e.to, null);
  }

  /* ---------- Senden ---------- */
  function send(k, to, start) {
    var ok = false;
    try { ok = K.session().emo(k, to); } catch (e) { ok = false; }
    if (!ok) {
      /* zu viele auf einmal (Token-Eimer) oder kein Raum: Knopf wackelt kurz, sonst nichts */
      var bt = K.button();
      if (bt) J.wobble(bt);
      Hap.fire('bad');
      return false;
    }
    Hap.fire('tick');
    play(k, K.me(), to, start);
    return true;
  }

  /* ---------- Fächer ---------- */
  function open() {
    var bt = K.button();
    if (!bt || fan) return;
    hideSug();
    var c = center(bt), items = [], n = LIST.length;
    /* Fächer wie ein Kartenblatt: flacher Bogen über dem Knopf, zur Bildschirmmitte hin versetzt, jede Reaktion leicht
     * schräg (±5° je Platz). Abstand 52 px – breit genug für den Daumen. */
    var box = bt.closest ? bt.closest('.over-box') : null, mid = box ? center(box).x : W() / 2;
    var gap = 52, half = gap * (n - 1) / 2 + 26, side = c.x > mid ? -1 : 1;
    var fx0 = clamp(c.x + side * (half - 30), half + 6, W() - half - 6), fy0 = c.y - 70;
    if (fy0 < 70) fy0 = c.y + 70;
    /* Quer am Tisch sitzt der Knopf rechts unter dem Feld: Ein Bogen nach links läge auf den Karten, die ich schlagen
     * muss. Dort steht der Fächer als kleiner Stapel 2 × 3 rechts über dem Knopf (Teeglas-Ecke), die zweite Spalte
     * etwas höher, wie zwei aufgefächerte Kartenreihen. */
    var pts = [], k, t, stack = !box && W() > H() && c.x > W() * 0.6;
    if (stack) {
      var cx0 = c.x + 40, cx1 = c.x + 92, sh = Math.max(0, cx1 + 29 - W());
      cx0 -= sh; cx1 -= sh;
      for (k = 0; k < n; k++) {
        var row = 2 - Math.floor(k / 2), col = k % 2;
        pts.push({ x: col ? cx1 : cx0, y: Math.max(76, c.y - 56 - row * 50 - (col ? 12 : 0)), r: col ? 5 : -5 });
      }
    } else {
      for (k = 0; k < n; k++) { t = k - (n - 1) / 2; pts.push({ x: fx0 + t * gap, y: fy0 + t * t * 4, r: t * 5 }); }
    }
    fan = { items: items, c: c, at: Date.now(), bt: bt };
    layer.classList.add('open');
    bt.classList.add('on');
    for (k = 0; k < n; k++) {
      var x = pts[k].x, y = pts[k].y;
      var it = el('button', 'emo-it');
      it.type = 'button';
      it.setAttribute('data-k', k);
      it.setAttribute('aria-label', NAMES[k]);
      it.appendChild(el('i', null, LIST[k]));
      layer.appendChild(it);
      it._x = x - 23; it._y = y - 23; it._r = pts[k].r;
      var b = deco(it);
      if (J.reduced()) { J.set(b, { x: it._x, y: it._y, o: 0 }); J.tween(b, { o: 1 }, { dur: 120 }); }
      else {
        J.set(b, { x: c.x - 23, y: c.y - 23, s: 0.3, o: 0, r: -side * 40 });
        /* vom Knopf aus nacheinander (der nächste zuerst) */
        (function (b, it, k) { J.later(k * 22, function () { J.to(b, { x: it._x, y: it._y, s: 1, o: 1, r: it._r }, 'lift'); }); })(b, it, side < 0 ? n - 1 - k : k);
      }
      items.push(it);
    }
    /* Die ersten zwei Male: ein Wort, wie man wirft */
    if (tipN() < 2 && K.targets().length) {
      K.lsSet('karma.emoTip', String(tipN() + 1));
      var tp = el('div', 'emo-tip', 'Auf einen Gegner ziehen: werfen');
      layer.appendChild(tp);
      var tw = tp.offsetWidth || 230, th = tp.offsetHeight || 26, tx, ty;
      if (stack) {
        /* quer (Stapel rechts): zweizeilig neben dem Knopf, zur freien Seite hin – nie aufs Feld */
        tp.classList.add('two');
        tw = tp.offsetWidth || 150; th = tp.offsetHeight || 40;
        var right = W() - (c.x + 28) >= tw + 8;
        tx = right ? c.x + 28 + tw / 2 : c.x - 28 - tw / 2;
        ty = c.y;
      } else {
        /* über dem höchsten Platz des Bogens; liegt dort etwas, das man lesen muss (Durak: Paar-Zähler), darüber */
        tx = clamp(fx0, tw / 2 + 8, W() - tw / 2 - 8);
        ty = Math.max(40, fy0 - 50);
        var av = K.avoid ? K.avoid() : [];
        av.forEach(function (r) {
          if (!r || !r.w) return;
          if (tx + tw / 2 > r.x && tx - tw / 2 < r.x + r.w && ty + th / 2 > r.y && ty - th / 2 < r.y + r.h) ty = Math.max(40, r.y - th / 2 - 6);
        });
      }
      tp.style.left = Math.round(clamp(tx, tw / 2 + 8, W() - tw / 2 - 8)) + 'px';
      tp.style.top = Math.round(ty) + 'px';
      fan.tip = tp;
    }
    Snd.play('flip', 0, { gain: 0.35 });
  }
  /* Zuklappen: die übrigen Reaktionen falten sich in den Knopf zurück (130 ms). chosen = die gewählte – sie springt
   * kurz auf und verlischt (Tipp) oder ist schon unterwegs (Wurf, chosen._gone); die anderen folgen von ihr aus. */
  function close(fast, chosen) {
    if (!fan) return;
    var f = fan;
    fan = null;
    layer.classList.remove('open');
    if (f.bt) f.bt.classList.remove('on');
    if (f.tip) drop(f.tip);
    var ci = f.items.indexOf(chosen), n = f.items.length;
    f.items.forEach(function (it, k) {
      var b = it._jb;
      it.classList.add('out');
      if (it._gone || fast || J.reduced()) { drop(it); return; }
      if (it === chosen) {
        J.tween(b, { s: 1.35, o: 0, y: b.p.y - 10 }, { dur: 160, ease: 'outQuad' }).then(function () { drop(it); });
        return;
      }
      var dl = ci >= 0 ? Math.abs(k - ci) * 18 : (n - 1 - k) * 10;
      J.tween(b, { x: f.c.x - 23, y: f.c.y - 23, s: 0.3, o: 0, r: 0 }, { dur: 130, delay: dl, ease: 'inQuad' }).then(function () { drop(it); });
    });
  }

  /* ---------- Ziehen und Werfen aus dem Fächer ---------- */
  var press = null;
  function targetAt(x, y, list) {
    var best = null, bd = 1e9;
    list.forEach(function (t) {
      var dx = x - t.x, dy = y - t.y, d = Math.sqrt(dx * dx + dy * dy), R = Math.max(56, t.r * 1.7);
      if (d < R && d < bd) { bd = d; best = t; }
    });
    return best;
  }
  function flickAt(x, y, rel, list) {
    var vl = Math.sqrt(rel.vx * rel.vx + rel.vy * rel.vy), best = null, bc = Math.cos(28 * Math.PI / 180);
    if (!rel.flick || !vl) return null;
    list.forEach(function (t) {
      var tx = t.x - x, ty = t.y - y, tl = Math.sqrt(tx * tx + ty * ty);
      if (!tl) return;
      var cs = (tx * rel.vx + ty * rel.vy) / (tl * vl);
      if (cs >= bc) { bc = cs; best = t; }
    });
    return best;
  }
  function aim(t) {
    /* #fx wird beim Spielstart geleert: ein abgehängter Ring wird neu angelegt */
    if (!ring || !ring.isConnected) { ring = el('div', 'emo-ring'); fx.appendChild(ring); }
    if (!t) { ring.classList.remove('on'); return; }
    var s = Math.round(Math.max(52, t.r * 2 + 14));
    ring.style.width = ring.style.height = s + 'px';
    ring.style.left = Math.round(t.x - s / 2) + 'px';
    ring.style.top = Math.round(t.y - s / 2) + 'px';
    ring.classList.add('on');
  }
  function down(e) {
    var it = e.target.closest ? e.target.closest('.emo-it, .emo-sug') : null;
    if (!it || press) return;
    e.preventDefault();
    press = { it: it, id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, drag: null, sug: it.classList.contains('emo-sug') };
    try { it.setPointerCapture(e.pointerId); } catch (err) {}
    J.kick(it._jb, { s: -2.5 }, 'lift');
  }
  function move(e) {
    var p = press;
    if (!p || e.pointerId !== p.id) return;
    var dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.drag) {
      if (dx * dx + dy * dy < 64 || p.sug) return;
      /* Abheben: eine Kopie folgt dem Finger, neigt sich mit dem Tempo (wie eine Karte) */
      var k = +p.it.getAttribute('data-k'), r = rectOf(p.it), n = node(k, 46);
      n.classList.add('held');
      var b = n._jb;
      J.set(b, { x: r.x, y: r.y });
      J.grab(b, p.x, p.y, p.t);
      p.it.style.visibility = 'hidden';
      p.drag = { n: n, b: b, k: k, list: K.targets(), over: null };
      Hap.fire('tick');
    }
    J.move(p.drag.b, e.clientX, e.clientY, e.timeStamp);
    var t = targetAt(e.clientX, e.clientY, p.drag.list);
    if (t !== p.drag.over) { p.drag.over = t; aim(t); if (t && !Hap.ios()) Hap.fire('tick'); }
  }
  function up(e) {
    var p = press;
    if (!p || e.pointerId !== p.id) return;
    press = null;
    try { p.it.releasePointerCapture(e.pointerId); } catch (err) {}
    var k = +p.it.getAttribute('data-k');
    if (!p.drag) {
      if (e.type === 'pointercancel') return;
      /* Tipp: Fächer → steigt über mir auf; Vorschlag → fliegt zu dem, dem er gilt */
      if (p.sug) { var to = sug ? sug.to : -1, c = center(p.it); hideSug(false, p.it); send(k, to, c); }
      else { close(false, p.it); send(k, -1); }
      return;
    }
    var d = p.drag, rel = J.release(d.b);
    aim(null);
    var t = e.type === 'pointercancel' ? null : targetAt(e.clientX, e.clientY, d.list) || flickAt(e.clientX, e.clientY, rel, d.list);
    if (t) {
      var ok = false;
      try { ok = K.session().emo(k, t.seat); } catch (err) { ok = false; }
      if (ok) {
        Hap.fire('tap');
        d.n.classList.remove('held');
        hurl(k, null, t, t.seat, false, d.n);
        p.it._gone = true;
        close(false, p.it);
        return;
      }
      Hap.fire('bad');
    }
    /* kein Ziel: zurück in den Fächer */
    var it = p.it;
    J.to(d.b, { x: it._x, y: it._y, r: it._r || 0, rx: 0, ry: 0, s: 1, lift: 0 }, 'snap', { x: rel.vx * 1000, y: rel.vy * 1000 });
    J.on(d.b, 'rest', function () { gone(d.n); it.style.visibility = ''; });
  }

  /* ---------- Vorschläge nach großen Momenten ---------- */
  function hideSug(fast, chosen) {
    if (!sug) return;
    var s = sug;
    sug = null;
    clearTimeout(s.t);
    s.items.forEach(function (it, i) {
      it.classList.add('out');   // verblassend: fängt keinen Tipp mehr ab (er geht an die Karte darunter)
      if (fast || J.reduced()) { drop(it); return; }
      var b = it._jb;
      if (it === chosen) { J.tween(b, { s: 1.35, o: 0 }, { dur: 160, ease: 'outQuad' }).then(function () { drop(it); }); return; }
      J.tween(b, { s: 0.4, o: 0 }, { dur: 140, delay: i * 20 }).then(function () { drop(it); });
    });
  }
  /* ks = drei Reaktionen, to = Sitz, dem sie gelten (-1 = über mir); erscheinen 2 s nach dem Moment für 4 s */
  var sugT = 0;
  function suggest(ks, to, delay) {
    clearTimeout(sugT);
    sugT = setTimeout(function () {
      var bt = K.button();
      if (!bt || fan || press || !bt.offsetParent || doc.visibilityState === 'hidden') return;
      /* Ich bin am Zug: Hand und Feld gehören mir – keine Chips, die einen Tipp auf eine Karte abfangen */
      var box = bt.closest ? bt.closest('.over-box') : null;
      if (!box && K.busy && K.busy()) return;
      if (to >= 0 && to === K.me()) to = -1;
      if (to >= 0 && !K.spot(to)) return;
      hideSug(true);
      var c = center(bt), items = [], pts, at = K.sugAt ? K.sugAt(!!box) : null;
      sug = { items: items, to: to };
      if (at) {
        /* Der Tisch kennt einen freien Platz: drei Chips in einer Reihe, die mittlere etwas höher */
        pts = ks.slice(0, 3).map(function (k, i) { return { k: k, x: at.x + (i - 1) * 52, y: at.y - (i === 1 ? 6 : 0) }; });
      } else if (box) {
        /* Endkarte: Auf ihr ist kein Platz frei (Rangliste, Verlauf, Bereit-Chips) – die Chips stehen draußen am Rand
         * zum Tisch hin: hochkant als Reihe über der Oberkante (beim Knopf beginnend), quer als Spalte links neben dem
         * Blatt auf halber Höhe. Sie springen trotzdem aus dem Knopf heraus. */
        var B = rectOf(box), gap = 52;
        if (B.y >= 92) {
          var x0 = clamp(c.x, 26, W() - 26 - 2 * gap);
          pts = ks.slice(0, 3).map(function (k, i) { return { k: k, x: x0 + i * gap, y: B.y - 30 - (i === 1 ? 6 : 0) }; });
        } else {
          var lx = B.x >= 56 ? B.x - 30 : B.x + B.w + 30 <= W() - 26 ? B.x + B.w + 30 : c.x, my = B.y + B.h / 2;
          pts = ks.slice(0, 3).map(function (k, i) { return { k: k, x: lx - (i === 1 ? 6 : 0), y: my + (1 - i) * gap }; });
        }
      } else {
        /* am Tisch: drei Chips im Bogen über dem Knopf, zur Bildschirmmitte hin geneigt – ganz über ihm, damit sie nie
         * auf den Knöpfen daneben liegen */
        var side = c.x > W() / 2 ? -1 : 1;
        pts = ks.slice(0, 3).map(function (k, i) {
          var a = (-90 - side * (25 - i * 35)) * Math.PI / 180;
          return { k: k, x: c.x + Math.cos(a) * 74, y: c.y + Math.sin(a) * 74 };
        });
      }
      /* am Rand als Ganzes verschieben (nicht einzeln an den Rand drücken – sonst lägen zwei aufeinander) */
      var x0 = Math.min.apply(null, pts.map(function (p) { return p.x; })), x1 = Math.max.apply(null, pts.map(function (p) { return p.x; }));
      var y0 = Math.min.apply(null, pts.map(function (p) { return p.y; }));
      var sx = x0 < 24 ? 24 - x0 : x1 > W() - 24 ? W() - 24 - x1 : 0, sy = y0 < 40 ? 40 - y0 : 0;
      pts.forEach(function (p, i) {
        var k = p.k, x = p.x + sx, y = Math.min(p.y + sy, H() - 24);
        var it = el('button', 'emo-sug');
        it.type = 'button';
        it.setAttribute('data-k', k);
        it.setAttribute('aria-label', NAMES[k]);
        it.appendChild(el('i', null, LIST[k]));
        layer.appendChild(it);
        it._x = x - 20; it._y = y - 20;
        var b = deco(it);
        if (J.reduced()) { J.set(b, { x: it._x, y: it._y, o: 0 }); J.tween(b, { o: 1 }, { dur: 120 }); }
        else { J.set(b, { x: c.x - 20, y: c.y - 20, s: 0.3, o: 0 }); J.later(i * 40, function () { J.to(b, { x: it._x, y: it._y, s: 1, o: 1 }, 'lift'); }); }
        items.push(it);
      });
      sug.t = setTimeout(function () { hideSug(false); }, 4000);
    }, delay == null ? 2000 : delay);
  }

  /* ---------- Bedienung ---------- */
  function btnTap(e) {
    e.preventDefault();
    if (fan) { close(false); return; }
    Hap.fire('tick');
    open();
  }
  ['emoBtn', 'overEmo', 'dkEmo', 'dkOverEmo'].forEach(function (id) {
    var b = doc.getElementById(id);
    if (b) b.addEventListener('click', btnTap);
  });
  layer.addEventListener('pointerdown', down);
  /* Tipp neben den offenen Fächer: zuklappen – der Tipp selbst geht durch an den Tisch (Karte, Knopf …) */
  doc.addEventListener('pointerdown', function (e) {
    if (!fan || press) return;
    var t = e.target;
    if (t && t.closest && t.closest('.emo-it, .emo-btn')) return;
    close(false);
  }, true);
  /* Naurang (#nrEmo am Band, #nrOverEmo auf der Endkarte) und Tartib (#ttEmo, #ttOverEmo) – eigene Zeile, die Liste
   * oben bleibt für KARMA/Durak */
  ['nrEmo', 'nrOverEmo', 'ttEmo', 'ttOverEmo'].forEach(function (id) {
    var b = doc.getElementById(id);
    if (b) b.addEventListener('click', btnTap);
  });
  /* Hintergrund: laufende Reaktionen sofort weg (sie sollen nicht später mitten im Flug weiterlaufen) */
  doc.addEventListener('visibilitychange', function () {
    if (doc.visibilityState !== 'hidden') return;
    live.slice().forEach(function (n) { if (n._jb) J.finish(n._jb); gone(n); });
    close(true); hideSug(true);
  });
  doc.addEventListener('pointermove', move);
  doc.addEventListener('pointerup', up);
  doc.addEventListener('pointercancel', up);

  return {
    /* Reaktion eines anderen (session onEmo) */
    got: function (e) {
      if (!show || !e || doc.visibilityState === 'hidden' || !K.button()) return;
      deliver(e, 0);
    },
    suggest: suggest,
    /* Bildschirm wechselt / Spiel endet: Fächer und Vorschläge weg */
    reset: function () { close(true); hideSug(true); clearTimeout(sugT); aim(null); },
    /* Ein Blatt (Endkarte) geht auf, oder ich bin dran: Fächer klappt sichtbar zu, Vorschläge weichen */
    cover: function () { close(false); hideSug(false); clearTimeout(sugT); },
    close: function () { close(false); },
    /* Ich bin dran: Fächer zu, Chips weg (ein noch wartender Vorschlag prüft selbst K.busy) */
    turn: function () { close(false); hideSug(false); },
    /* Nur die Chips weg (ein neuer Stand macht mich zum Spieler am Zug) – der Fächer bleibt, wenn ich ihn offen habe */
    clearSug: function () { hideSug(false); },
    shown: function () { return show; },
    setShown: function (on) { show = !!on; K.lsSet('karma.emo', show ? '1' : '0'); },
    isOpen: function () { return !!fan; }
  };
};
