/* fx-impact – Wucht und Partikel bei allem, was im Spiel passiert (Vorbild Balatro):
 * Landung mit Staub, Funken und Druckwelle · Leuchtspur hinter fliegenden Karten · Luftzug beim Ziehen/Austeilen ·
 * Blitz beim Umdrehen · große Feuer-Explosion beim Verbrennen · rote Splitter (Aufnehmen, ungültig) · Hieb und
 * Trumpf im Durak · Glitzerlauf über fertige Reihen im Naurang · Wackeln mit „Trauma“-Modell (translate/rotate am
 * #app) · Kombo-Steigerung · Feuerwerk beim Sieg, Asche bei der Niederlage · Funkenspur am Finger.
 * Zweite Runde: Zoom-Stoß mit Hit-Stop (scale am #app, rein optisch, klingt in gut 100 ms ab) · eigene Handschrift
 * für die Sonderkarten (2 Eis-Implosion, 3 Funkenwirbel, 7 Druck nach unten, Joker Sternregen) · sichtbarer
 * Serien-Zähler „×3“ mit steigender Tonhöhe · Zusatztöne über FXSnd (fx-moments.js), immer auf den Moment des Tons.
 * Alles hängt an den Ereignissen aus fx-core.js; am Spiel selbst wird nichts verändert. */
(function () {
  'use strict';
  var win = window, doc = document, root = doc.documentElement, FX = win.FX;
  if (!FX) return;
  var rand = FX.rand, pick = FX.pick, clamp = FX.clamp;
  function P() { return FX.power(); }
  function now() { return win.performance.now(); }
  function $(id) { return doc.getElementById(id); }
  /* Menge: Stufe 1 ist sparsamer */
  function Q(n) { return Math.max(1, Math.round(n * (P() < 2 ? .6 : 1))); }
  /* Zusatztöne (fx-moments.js lädt später – deshalb erst beim Aufruf nachsehen) */
  function Sd(name, a, b) { var S = win.FXSnd; if (S && S[name]) { try { S[name](a, b); } catch (e) {} } }
  function later(ms, fn) { return setTimeout(function () { if (!P()) return; try { fn(); } catch (e) { console.error(e); } }, ms); }

  /* ---------- Farben: Akzent des Tischs, heller Tisch = deckende, dunklere Teilchen ---------- */
  /* helle Tische (gemessen): dort wird nicht leuchtend addiert, sondern deckend und dunkler gemalt */
  var LIGHT = { ruhig: 1, datscha: 1, suzani: 1, drachen: 1 };
  var acc = null, isLight = false;
  function rgb(c, a) { return a == null ? 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')' : 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')'; }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  var WHITE = [255, 255, 255], BLACK = [20, 14, 8], GOLD = [255, 205, 90], HOT = [255, 110, 40], RED = [226, 54, 44];
  function palette() {
    acc = FX.accent();
    isLight = !!LIGHT[root.getAttribute('data-table') || ''];
  }
  function A() { if (!acc) palette(); return acc; }
  /* Funkenfarben; hot 0…1 (Kombo) schiebt sie Richtung Glut/Gold, c = Grundfarbe (Vorgabe: Akzent) */
  function sparkCols(hot, c) {
    c = c || A(); hot = hot || 0;
    var h = mix(c, hot > .6 ? HOT : GOLD, Math.min(1, hot));
    if (isLight) return [rgb(mix(h, BLACK, .15)), rgb(mix(h, BLACK, .4)), rgb(mix(c, BLACK, .55)), rgb(h)];
    return [rgb(mix(h, WHITE, .75)), rgb(mix(h, WHITE, .4)), rgb(h), '#fff'];
  }
  function dustCol() { return isLight ? 'rgb(122,96,66)' : 'rgb(235,228,215)'; }
  function fireCols() {
    return isLight ? ['#ff8a1c', '#ee5210', '#c92a0a', '#ffae00', '#8a2206'] : ['#fff3c4', '#ffd166', '#ff9a3c', '#ff5a1f', '#e0301e'];
  }
  function festCols() {
    var c = A();
    return isLight ? [rgb(mix(c, BLACK, .2)), '#c8172f', '#1c62c4', '#128a4a', '#c98a00', '#7a2fb0']
      : [rgb(mix(c, WHITE, .3)), '#ff5d73', '#5db4ff', '#6fe39a', '#ffd35c', '#c98bff', '#fff'];
  }
  FX.on('design', palette);
  FX.on('screen', function () { palette(); combo = 0; });

  /* ---------- Bausteine ---------- */
  function mid(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
  function rectOfId(id) { var n = $(id); if (!n) return null; var r = FX.rectOf(n); return r.w && r.h ? r : null; }
  function firstRect(ids) { for (var i = 0; i < ids.length; i++) { var r = rectOfId(ids[i]); if (r) return r; } return null; }
  /* Teilchen starten am Rand des Rechtecks und fliegen nach außen (Karte knallt auf den Tisch) */
  function edgeBurst(r, n, o) {
    var sp = o.speed || [80, 240], lf = o.life || [.3, .6], sz = o.size || [1.5, 3], per = 2 * (r.w + r.h), i, d, x, y, a, v;
    n = Q(n);
    for (i = 0; i < n; i++) {
      d = Math.random() * per;
      if (d < r.w) { x = r.x + d; y = r.y; a = -90; }
      else if (d < r.w + r.h) { x = r.x + r.w; y = r.y + d - r.w; a = 0; }
      else if (d < 2 * r.w + r.h) { x = r.x + d - r.w - r.h; y = r.y + r.h; a = 90; }
      else { x = r.x; y = r.y + d - 2 * r.w - r.h; a = 180; }
      a = (a + rand(-42, 42)) * Math.PI / 180; v = rand(sp[0], sp[1]);
      FX.spawn({
        x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: o.g == null ? 420 : o.g, drag: o.drag == null ? .12 : o.drag,
        life: rand(lf[0], lf[1]), size: rand(sz[0], sz[1]), size2: o.size2, color: o.colors ? pick(o.colors) : o.color,
        shape: o.shape || 'spark', add: o.add == null ? !isLight : o.add, alpha: o.alpha, rot: rand(0, 360), vr: rand(-500, 500),
        delay: o.delay ? rand(0, o.delay) : 0, fade: o.fade
      });
    }
  }
  /* Staubwölkchen: weiche Punkte, die wachsen und verwehen */
  function dust(r, n, s) {
    edgeBurst(r, n, { shape: 'glow', color: dustCol(), alpha: isLight ? .2 : .2, speed: [30, 70 + 60 * s], life: [.4, .8], size: [4, 7], size2: 15 + 12 * s, g: -18, drag: .03, add: false });
  }
  function ring(x, y, r0, r1, o) {
    o = o || {};
    FX.ring(x, y, { r0: r0, r1: r1, life: o.life || .4, color: o.color || (isLight ? rgb(mix(A(), BLACK, .3)) : rgb(mix(A(), WHITE, .55))), alpha: o.alpha == null ? (isLight ? .55 : .5) : o.alpha, width: o.width || 3, add: !isLight, delay: o.delay });
  }
  function glow(x, y, size, col, alpha, life) {
    FX.spawn({ x: x, y: y, shape: 'glow', size: size * .5, size2: size, color: col, alpha: alpha == null ? .5 : alpha, life: life || .3, add: !isLight });
  }
  function stars(x, y, n, o) {
    o = o || {};
    FX.burst(x, y, { n: n, shape: 'star', colors: o.colors || sparkCols(.4), speed: o.speed || [40, 170], life: o.life || [.5, 1], size: o.size || [3, 6.5], size2: 0, g: o.g == null ? 60 : o.g, drag: .15, add: !isLight, jitter: o.jitter || 0, delay: o.delay || 0, fade: 'inout', spread: o.spread, angle: o.angle });
  }
  /* Rote Splitter (Aufnehmen, ungültiger Zug) */
  function shards(x, y, n, s) {
    var c = isLight ? ['#b3121f', '#d8303a', '#7d0c16'] : ['#ff5a5f', '#ff8d7a', '#e0262e', '#ffd0c8'];
    FX.burst(x, y, { n: n, shape: 'rect', colors: c, speed: [90 * s, 260 * s], life: [.35, .7], size: [2, 4.2], size2: 1, g: 720, drag: .25, add: false, jitter: 8 });
    FX.burst(x, y, { n: Math.ceil(n * .5), shape: 'spark', colors: c, speed: [140 * s, 320 * s], life: [.2, .4], size: [1.4, 2.2], g: 300, add: !isLight });
  }

  /* ---------- Eigene DOM-Schicht (nur für den Hieb) ---------- */
  var layer = null;
  function lay() {
    if (layer) return layer;
    layer = doc.createElement('div');
    layer.id = 'fxiLayer';
    layer.setAttribute('aria-hidden', 'true');
    doc.body.appendChild(layer);
    return layer;
  }
  function slash(r, col, big) {
    var c = mid(r), n = doc.createElement('i'), dir = Math.random() < .5 ? 1 : -1, ang = dir * rand(28, 44);
    n.className = 'fxi-slash' + (big ? ' fxi-big' : '') + (isLight ? ' fxi-ink' : '');
    n.style.left = c.x.toFixed(1) + 'px'; n.style.top = c.y.toFixed(1) + 'px';
    n.style.setProperty('--fxi-l', (Math.sqrt(r.w * r.w + r.h * r.h) * (big ? 1.7 : 1.4)).toFixed(0) + 'px');
    n.style.setProperty('--fxi-a', ang.toFixed(1) + 'deg');
    n.style.setProperty('--fxi-c', col);
    lay().appendChild(n);
    setTimeout(function () { if (n.parentNode) n.parentNode.removeChild(n); }, 520);
    /* Funken stieben in Hiebrichtung */
    FX.burst(c.x, c.y, { n: big ? 16 : 9, shape: 'spark', colors: sparkCols(big ? .5 : .1, big ? A() : null), speed: [160, big ? 520 : 380], angle: ang, spread: 30, life: [.22, .5], size: [1.5, 2.8], g: 260, drag: .1, add: !isLight, jitter: r.w * .2 });
    FX.burst(c.x, c.y, { n: big ? 8 : 4, shape: 'spark', colors: sparkCols(0), speed: [120, 300], angle: ang + 180, spread: 40, life: [.2, .4], size: [1.3, 2.2], g: 260, add: !isLight, jitter: r.w * .2 });
  }

  /* ---------- 7. Wackeln mit Trauma: klingt ab, Verschiebung + leichte Drehung am #app (translate/rotate) ---------- */
  /* Zoom-Stoß: der ganze Tisch springt einen Hauch auf die Kamera zu (scale am #app, höchstens 3,5 %) und federt in
   * gut 100 ms zurück. Kartenflüge messen ihre Rechtecke beim Abheben – bei 1 % Zoom liegt der Fehler am Rand eines
   * iPhones unter 2 px und ist weg, bevor der nächste Zug startet. Während des Hit-Stops steht der Stoß still. */
  var trauma = 0, joltX = 0, joltY = 0, hold = 0, shaking = false, seed = 0, app = null, zoom = 0;
  function shakeTick(dt, t) {
    if (!P() || !app) { stopShake(); return false; }
    if (hold > 0) hold -= dt;                 /* Hit-Stop: der Ruck steht einen Wimpernschlag */
    else {
      trauma = Math.max(0, trauma - dt * 1.55);
      var k = Math.pow(.0004, dt);
      joltX *= k; joltY *= k;
      zoom *= Math.pow(.0000008, dt);
    }
    if (trauma <= .004 && Math.abs(joltX) + Math.abs(joltY) < .25 && Math.abs(zoom) < .0007) { stopShake(); return false; }
    var s = trauma * trauma, tm = t / 1000, big = Math.min(win.innerWidth, win.innerHeight) < 520 ? .7 : 1;
    var mo = (P() < 2 ? 8 : 13) * big, mr = (P() < 2 ? .2 : .34) * (win.innerWidth > 900 ? .8 : 1);
    var ox = joltX + mo * s * (Math.sin(tm * 53 + seed) + Math.sin(tm * 31.7 + seed * 2.3)) * .5;
    var oy = joltY + mo * s * (Math.sin(tm * 47 + seed * 1.7) + Math.sin(tm * 29.3 + seed * .6)) * .5;
    var rt = mr * s * Math.sin(tm * 41 + seed * 3.1);
    app.style.translate = ox.toFixed(2) + 'px ' + oy.toFixed(2) + 'px';
    app.style.rotate = rt.toFixed(3) + 'deg';
    app.style.scale = Math.abs(zoom) > .0004 ? (1 + zoom).toFixed(4) : '';
  }
  function stopShake() {
    shaking = false; trauma = 0; joltX = joltY = 0; hold = 0; zoom = 0;
    if (app) { app.style.translate = ''; app.style.rotate = ''; app.style.scale = ''; }
  }
  function startShake() {
    if (shaking) return;
    app = app || $('app');
    if (!app) return;
    shaking = true; seed = Math.random() * 100;
    FX.tick(shakeTick);
  }
  function addTrauma(a) {
    if (!P()) return;
    trauma = Math.min(1, trauma + a);
    startShake();
  }
  /* Ruck (px) – bei ganz großen Momenten mit kurzem Halt davor */
  function jolt(x, y, holdMs) {
    if (!P()) return;
    joltX += x; joltY += y;
    if (holdMs) hold = Math.max(hold, holdMs / 1000);
    startShake();
  }
  /* Zoom-Stoß (a: Anteil, z. B. .012 = 1,2 %; negativ = der Tisch sackt weg), holdMs: Hit-Stop davor */
  function punch(a, holdMs) {
    if (!P() || !a) return;
    if (P() < 2) a *= .7;
    zoom = clamp(zoom + a, -.03, .035);
    if (holdMs) hold = Math.max(hold, Math.min(120, holdMs) / 1000);
    startShake();
  }
  /* Juice wackelt schon selbst (transform): nur eine Spur Drehung dazu, nicht doppelt schieben */
  FX.on('shake', function (d) { addTrauma(clamp((d.px || 4) * .035, .08, .24)); });

  /* ---------- 8. Kombo: schnell hintereinander gelegte Karten heizen auf ---------- */
  var combo = 0, comboT = 0;
  function bumpCombo() {
    var t = now();
    combo = t - comboT < 1500 ? Math.min(7, combo + 1) : 0;
    comboT = t;
    return combo;
  }

  /* ---------- Karte am fliegenden Knoten erkennen ---------- */
  function cardOf(node) {
    try { var c = node.getAttribute && node.getAttribute('data-card') ? node : node.querySelector('[data-card]'); return c ? c.getAttribute('data-card') : ''; } catch (e) { return ''; }
  }
  function rankOf(id) { var n = parseInt(String(id || '').slice(1), 10); return isNaN(n) ? 0 : n; }
  function view() { var s = FX.snap(); return s && s.view ? s.view : null; }
  function trumpSuit() { var v = view(); return v && v.game === 'durak' ? v.trump : ''; }

  /* ---------- 2. Spur hinter fliegenden Karten + 3. Blitz beim Umdrehen ---------- */
  var flights = [], trailOn = false, fxOff = null;
  function layerOff() {
    if (fxOff) return fxOff;
    var l = $('fx'), r = l ? FX.rectOf(l) : { x: 0, y: 0 };
    fxOff = { x: r.x, y: r.y };
    return fxOff;
  }
  win.addEventListener('resize', function () { fxOff = null; });
  FX.on('screen', function () { fxOff = null; });
  function trailTick(dt, t) {
    if (!P()) { flights.length = 0; trailOn = false; return false; }
    var off = layerOff(), i, f, b, x, y, dx, dy, d, v, n, j, k, cols;
    for (i = flights.length - 1; i >= 0; i--) {
      f = flights[i]; b = f.node._jb;
      if (f.done || t > f.end || !f.node.parentNode && t - f.t0 > 80) { flights.splice(i, 1); continue; }
      if (!b) continue;
      x = b.p.x + off.x + f.bw / 2; y = b.p.y + off.y + f.bh / 2;
      if (f.lx == null) { f.lx = x; f.ly = y; continue; }
      dx = x - f.lx; dy = y - f.ly; d = Math.sqrt(dx * dx + dy * dy); v = d / Math.max(dt, .004);
      /* Umdrehen: Blitz an der Kante, wenn die Karte gerade hochkant steht */
      if (f.flip && !f.flipped && b.p.ry != null && Math.abs(b.p.ry) < 95 && d > .5) {
        f.flipped = true;
        if (f.w > 30 || P() > 1) flipFlash(x, y, f.h * (b.p.s || 1));
      }
      if (v > 260 && d > 1.5) {
        cols = f.cols || (f.cols = sparkCols(f.hot, f.col));
        n = f.thin ? (Math.random() < .6 ? 1 : 0) : (P() < 2 ? 1 : 3);
        for (j = 0; j < n; j++) {
          k = Math.random();
          FX.spawn({
            x: f.lx + dx * k + rand(-.32, .32) * f.w, y: f.ly + dy * k + rand(-.32, .32) * f.h, vx: dx / dt * .16, vy: dy / dt * .16,
            drag: .02, life: rand(.2, .4), size: f.thin ? 1.4 : rand(1.6, 3), color: pick(cols), shape: 'spark', add: !isLight, alpha: f.thin ? .6 : .85
          });
        }
        if (!f.thin && Math.random() < (f.mine ? .5 : .22)) FX.spawn({
          x: x + rand(-.4, .4) * f.w, y: y + rand(-.4, .4) * f.h, vx: rand(-40, 40), vy: rand(-30, 50), g: 260, drag: .3,
          life: rand(.35, .7), size: rand(1.6, 3.2), size2: 0, color: pick(cols), shape: Math.random() < .3 ? 'star' : 'dot', add: !isLight
        });
      }
      f.lx = x; f.ly = y;
    }
    if (!flights.length) { trailOn = false; return false; }
  }
  function flipFlash(x, y, h) {
    var c = isLight ? rgb(mix(A(), BLACK, .2)) : '#fff', v = h * 9;
    FX.spawn({ x: x, y: y, vx: 0, vy: -v, drag: .0001, life: .2, size: 2.4, color: c, shape: 'spark', add: !isLight, alpha: .9 });
    FX.spawn({ x: x, y: y, vx: 0, vy: v, drag: .0001, life: .2, size: 2.4, color: c, shape: 'spark', add: !isLight, alpha: .9 });
    glow(x, y, h * .7, isLight ? rgb(A(), .5) : 'rgba(255,255,255,.8)', .55, .2);
    if (P() > 1) FX.burst(x, y, { n: 4, shape: 'spark', colors: sparkCols(.2), speed: [60, 160], life: [.18, .35], size: [1.2, 2], g: 120, add: !isLight, jitter: 4 });
  }
  var recent = [];   /* letzte Flüge (für Ziehen: Richtung des Luftzugs) */
  FX.on('fly', function (d) {
    if (!P() || !d.node || !d.to) return;
    var o = d.opt || {}, t = now(), delay = o.delay || 0, cap = P() < 2 ? 8 : 18;
    recent.push({ from: d.from, to: d.to, t: t + delay });
    if (recent.length > 24) recent.shift();
    if (d.node.classList && !d.node.classList.contains('jb')) return;     /* nur Karten, keine Emojis o. ä. */
    if (flights.length >= cap) return;
    var id = cardOf(d.node), w = d.to.w || 60, bw = d.node._jw || d.node.offsetWidth || w;
    var bh = d.node._jh || d.node.offsetHeight || d.to.h || w * 1.4;
    var f = {
      node: d.node, t0: t, end: t + delay + (o.dur || 460) + 500, bw: bw, bh: bh, w: Math.max(w, d.from ? d.from.w || 0 : 0), h: 0,
      flip: !!o.flip, thin: w < 34 && (!d.from || d.from.w < 60), mine: !!o.vel, hot: Math.min(1, combo / 6), id: id
    };
    f.h = f.w * 1.4;
    d.node._fxi = f;
    flights.push(f);
    if (!trailOn) { trailOn = true; FX.tick(trailTick); }
  });

  /* ---------- 1. Landung: Ton und Landung kommen im selben Augenblick – der Ton sagt, was es war ---------- */
  var pend = null, lastLand = 0, multi = 0;
  var LANDSND = { place: 1, slap: 1, beat: 1, trump: 1, rowclick: 1 };
  FX.on('land', function (d) {
    var f = d.node && d.node._fxi, t = now(), o = d.opt || {}, r = d.to;
    if (f) f.done = true;
    if (!P() || !r || !r.w) { pend = null; return; }
    var s = pend && t - pend.t < 34 ? pend : null;   /* Ton und Landung liegen gemessen 0–13 ms auseinander (zwei Bilder Luft) */
    pend = null;
    if (!s) {
      /* stille Landung: Karte kommt in der eigenen Hand an – ein Hauch */
      if (o.land > 0 && r.w > 40 && P() > 1) {
        var c0 = mid(r);
        FX.burst(c0.x, r.y + r.h * .15, { n: 3, shape: 'star', colors: sparkCols(0), speed: [20, 70], life: [.3, .55], size: [2, 3.6], size2: 0, g: -30, add: !isLight, jitter: r.w * .3, fade: 'inout' });
      }
      return;
    }
    landed(r, s, o, f);
  });
  function landed(r, s, o, f) {
    var t = now(), g = s.o && s.o.gain, mine = g == null || g >= .95, id = f ? f.id : '', rk = rankOf(id), c = mid(r), game = FX.game();
    var ts = trumpSuit(), isTrump = !!(ts && id && id.charAt(0) === ts);
    multi = t - lastLand < 170 ? multi + 1 : 0;
    lastLand = t;
    if (s.name === 'rowclick') {
      /* Naurang: Reihe rastet ein – Sterne, kleiner Ring, ein Hauch Zoom; die Tonhöhe steigt mit dem Spiel selbst */
      stars(c.x, c.y, 7, { jitter: r.w * .3, colors: sparkCols(.6) });
      ring(c.x, c.y, r.w * .3, r.w * .95, { life: .35, width: 2, alpha: .45 });
      punch(.004);
      return;
    }
    if (s.name === 'trump') { trumpReveal(r); return; }
    if (r.w < 30) { if (P() > 1) FX.burst(c.x, c.y, { n: 4, shape: 'spark', colors: sparkCols(0), speed: [40, 120], life: [.2, .4], size: [1.2, 2], add: !isLight }); return; }
    var cb = bumpCombo(), hot = Math.min(1, cb / 6);
    /* Stärke: eigener Zug kräftiger, mehrere Karten und hohe/besondere Karten legen drauf */
    var k = (mine ? 1 : .55) * clamp(o.land == null ? 1 : o.land, .6, 1.7) + Math.min(.6, multi * .22) + hot * .35;
    var special = game === 'karma' ? (rk === 10 || rk === 2 || rk === 3 || rk === 7 || id.charAt(0) === 'J' && rk !== 11) : isTrump;
    if (rk >= 13) k += .18;
    if (special) k += .25;
    if (s.name === 'slap') k += .25;
    if (g != null && g <= .45) k *= .6;            /* Ablage im Durak: nur ein Stäubchen */
    var col = special && !isLight ? mix(A(), GOLD, .35) : null;
    edgeBurst(r, 3 + 7 * k * (1 + hot * .8), { colors: sparkCols(hot, col), speed: [60 + 70 * k, 150 + 230 * k], life: [.22, .36 + .2 * k], size: [1.3, 1.8 + k], g: 460 });
    dust(r, 3 + 4 * k, k);
    ring(c.x, c.y, r.w * .5, r.w * (.72 + .38 * k), { life: .3 + .1 * k, width: 1.5 + 2 * k, alpha: (isLight ? .5 : .42) * Math.min(1, .45 + k * .45) });
    if (k > 1.15) glow(c.x, c.y, r.w * (1.2 + k * .5), isLight ? rgb(A(), .35) : rgb(mix(A(), WHITE, .5), .7), .35, .24);
    if (hot > .45 || special && mine) stars(c.x, c.y, 2 + Math.round(hot * 5), { jitter: r.w * .35, colors: sparkCols(hot, col) });
    if (hot >= .5 && P() > 1) ring(c.x, c.y, r.w * .3, r.w * (1.1 + hot * .6), { life: .5, width: 2, alpha: .3, delay: .06, color: rgb(mix(A(), HOT, hot)) });
    /* Wackeln: nur spürbare Momente */
    if (mine && k > .95 || k > 1.35) { addTrauma(clamp((k - .7) * .22, .06, .34)); if (mine) jolt(0, 1.5 + k * 1.5); }
    /* Zoom-Stoß: jede hörbare Landung drückt den Tisch einen Hauch nach vorn, eigene und starke mit Hit-Stop */
    if (g == null || g > .45) punch(clamp(.003 + (k - .5) * .008, .003, .016) * (mine ? 1 : .6), mine && k > 1.3 ? 40 : 0);
    if (k > 1.2) Sd('thud', clamp((k - .9) * .55, .12, .6));
    /* Serie: ab dem zweiten Schlag steigt ein Ton die Leiter hoch, ab dem dritten zählt „×3“ sichtbar mit */
    /* gezählt wird je Seite (ich / die anderen): wechselt der Spieler, beginnt die Serie neu */
    ser = t - serT < 1500 && serMine === mine ? ser + 1 : 1;
    serT = t; serMine = mine;
    if (ser >= 2 && (g == null || g > .45)) Sd('combo', ser - 1);
    if (ser >= 3) comboTag(r, ser, Math.min(1, ser / 6));
    if (game === 'karma' && special) signature(rk, id.charAt(0) === 'J' && rk !== 11, r, c, mine);
    else if (isTrump && s.name !== 'beat' && mine) Sd('glint', .6);
    if (s.name === 'beat') {
      /* Durak: Schlagen = Hieb über die Karte; Trumpf in Akzentfarbe und größer */
      var tc = isTrump ? rgb(isLight ? mix(A(), BLACK, .15) : mix(A(), WHITE, .25)) : isLight ? '#3b2d20' : '#ffffff';
      slash(r, tc, isTrump);
      if (isTrump) { stars(c.x, c.y, 6, { jitter: r.w * .3, colors: sparkCols(.3, A()) }); addTrauma(mine ? .2 : .1); punch(mine ? .008 : .004, mine ? 45 : 0); Sd('glint', mine ? .8 : .45); }
    }
  }
  /* ---------- Sonderkarten (KARMA): jede hat ihre eigene Handschrift, 10 brennt ohnehin (burn) ---------- */
  function tint(cols) { return isLight ? cols.map(function (c) { return rgb(mix(c, BLACK, .38)); }) : cols.map(function (c) { return rgb(c); }); }
  function signature(rk, joker, r, c, mine) {
    var w = r.w, s = mine ? 1 : .65, cols, i, n, a, v;
    if (joker) {
      /* Joker: Sternregen in allen Farben, doppelter Ring */
      cols = festCols();
      FX.burst(c.x, c.y, { n: Math.round(18 * s), shape: 'star', colors: cols, speed: [90, 330], life: [.55, 1.1], size: [3.5, 7.5], size2: 0, g: 160, drag: .2, add: !isLight, jitter: w * .3, fade: 'inout' });
      ring(c.x, c.y, w * .4, w * 1.9, { life: .55, width: 4, color: cols[0], alpha: .7 });
      ring(c.x, c.y, w * .3, w * 1.3, { life: .45, width: 2.5, color: cols[4 % cols.length], alpha: .6, delay: .1 });
      glow(c.x, c.y, w * 2.6, isLight ? rgb(A(), .4) : 'rgba(255,240,200,.8)', .5, .35);
      addTrauma(.22 * s); punch(.012 * s, mine ? 50 : 0); Sd('glint', 1); Sd('thud', .4 * s);
    } else if (rk === 2) {
      /* 2 = frei: Eis – ein Ring zieht sich zusammen, dann steigen kühle Sterne auf */
      cols = tint([[190, 233, 255], [120, 205, 255], [255, 255, 255], [90, 170, 255]]);
      FX.ring(c.x, c.y, { r0: w * 1.7, r1: w * .35, life: .26, color: cols[1], alpha: .75, width: 3, add: !isLight });
      FX.ring(c.x, c.y, { r0: w * .35, r1: w * 1.5, life: .5, color: cols[0], alpha: .6, width: 2.5, add: !isLight, delay: .22 });
      FX.burst(c.x, c.y, { n: Math.round(14 * s), shape: 'star', colors: cols, speed: [70, 260], angle: -90, spread: 100, life: [.6, 1.1], size: [2.5, 6], size2: 0, g: -140, drag: .3, add: !isLight, jitter: w * .4, delay: .2, fade: 'inout' });
      glow(c.x, c.y, w * 2, isLight ? 'rgba(60,150,230,.4)' : 'rgba(170,225,255,.8)', .45, .3);
      punch(-.006 * s); Sd('glint', .7 * s);
    } else if (rk === 3) {
      /* 3 = Richtungswechsel: Funken wirbeln im Kreis um den Stapel */
      cols = sparkCols(.5);
      n = Q(Math.round(22 * s)); var dir = Math.random() < .5 ? 1 : -1, rad = w * .85;
      for (i = 0; i < n; i++) {
        a = i / n * 6.2832; v = rand(300, 520) * dir;
        FX.spawn({ x: c.x + Math.cos(a) * rad, y: c.y + Math.sin(a) * rad, vx: -Math.sin(a) * v + Math.cos(a) * 60, vy: Math.cos(a) * v + Math.sin(a) * 60, g: 0, drag: .04, life: rand(.3, .55), size: rand(1.6, 3), color: pick(cols), shape: 'spark', add: !isLight, delay: i / n * .12 });
      }
      ring(c.x, c.y, w * .6, w * 1.25, { life: .45, width: 2.5, alpha: .55 });
      jolt(dir * 5 * s, 0); punch(.006 * s); Sd('swish', .8 * s);
    } else if (rk === 7) {
      /* 7 = tiefer: Druck nach unten – Funken schlagen abwärts, der Tisch sackt kurz */
      cols = tint([[190, 165, 255], [130, 110, 255], [255, 255, 255]]);
      FX.burst(c.x, r.y + r.h * .8, { n: Math.round(18 * s), shape: 'spark', colors: cols, speed: [220, 620], angle: 90, spread: 64, life: [.28, .6], size: [1.5, 3], g: 700, drag: .1, add: !isLight, jitter: w * .3 });
      for (i = 0; i < 3; i++) FX.ring(c.x, c.y + i * r.h * .22, { r0: w * (.5 + i * .12), r1: w * (.9 + i * .3), life: .4, color: cols[i % 2], alpha: .55 - i * .12, width: 2.5, add: !isLight, delay: i * .07 });
      jolt(0, 7 * s, mine ? 40 : 0); punch(-.009 * s); addTrauma(.14 * s); Sd('drop', .8 * s);
    }
  }
  /* ---------- Serien-Zähler: „×3“ springt neben der Karte auf, wird mit jeder weiteren größer und heißer ---------- */
  var tagNode = null, tagT = 0, ser = 0, serT = 0, serMine = false;
  function comboTag(r, n, hot) {
    if (!P()) return;
    var L = lay(), W = win.innerWidth, x = clamp(r.x + r.w + 14, 40, W - 44), y = Math.max(56, r.y - 4);
    if (tagNode && tagNode.parentNode) tagNode.parentNode.removeChild(tagNode);
    var t = tagNode = doc.createElement('b');
    t.className = 'fxi-combo' + (hot > .45 ? ' fxi-hot' : '') + (isLight ? ' fxi-ink' : '');
    t.textContent = '×' + n;
    t.style.left = x.toFixed(0) + 'px'; t.style.top = y.toFixed(0) + 'px';
    t.style.setProperty('--fxi-s', (22 + Math.min(7, n) * 4.5).toFixed(0) + 'px');
    t.style.setProperty('--fxi-r', rand(-9, 9).toFixed(1) + 'deg');
    L.appendChild(t);
    win.clearTimeout(tagT);
    tagT = win.setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); if (tagNode === t) tagNode = null; }, 1150);
    stars(x, y, 2 + Math.min(6, n), { jitter: 14, colors: sparkCols(hot), speed: [60, 200 + n * 20] });
  }
  function trumpReveal(r) {
    var c = mid(r);
    ring(c.x, c.y, r.w * .4, r.w * 1.5, { life: .6, width: 3, color: rgb(isLight ? mix(A(), BLACK, .2) : mix(A(), WHITE, .2)), alpha: .7 });
    ring(c.x, c.y, r.w * .3, r.w * 1.05, { life: .5, width: 2, delay: .12, alpha: .5 });
    stars(c.x, c.y, 12, { jitter: r.w * .4, colors: sparkCols(.3, A()), speed: [50, 220] });
    glow(c.x, c.y, r.w * 2.2, rgb(A(), isLight ? .4 : .7), .45, .4);
    addTrauma(.14);
  }

  /* ---------- 3. Ziehen / Austeilen: Luftzug und Glitzer am Stapel ---------- */
  var STOCK = ['stock', 'dkStock', 'nrStock'], PILE = ['pile', 'nrPile', 'dkField'];
  function stockRect() { return firstRect(STOCK); }
  function whoosh(from, to, mine) {
    var a = mid(from), b = to ? mid(to) : null, ang = b ? Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI : 90;
    FX.burst(a.x, a.y, { n: mine ? 6 : 3, shape: 'spark', colors: sparkCols(0, isLight ? null : mix(A(), WHITE, .6)), speed: [140, mine ? 420 : 300], angle: ang, spread: 34, life: [.16, .34], size: [1.1, 1.9], g: 0, drag: .06, add: !isLight, alpha: .6, jitter: from.w * .25 });
    if (mine || P() > 1) stars(a.x, a.y, mine ? 4 : 2, { jitter: from.w * .35, speed: [20, 80], life: [.3, .6], size: [2, 4] });
  }
  var lastDeal = 0;
  function onDraw(o) {
    var t = now(), mine = !(o.gain < .95), i, best = null;
    for (i = recent.length - 1; i >= 0; i--) if (Math.abs(recent[i].t - t) < 60 && recent[i].from) { best = recent[i]; break; }
    var sr = best ? best.from : stockRect();
    if (sr) whoosh(sr, best ? best.to : null, mine);
  }
  function onDeal(o) {
    /* nur das echte Austeilen (volle bzw. halbe Lautstärke), nicht das „tk“ beim Auswählen */
    if (o.gain != null && o.gain !== .5) return;
    if (FX.screen() !== 'game' && !FX.game()) return;
    var t = now();
    if (t - lastDeal < 90) return;
    lastDeal = t;
    var sr = stockRect() || firstRect(['center', 'dkCenter', 'nrCenter']);
    if (!sr) return;
    var c = mid(sr);
    stars(c.x, c.y, 4, { jitter: sr.w * .4, speed: [40, 150], life: [.3, .6], size: [2, 4.2] });
    FX.burst(c.x, c.y, { n: 4, shape: 'glow', color: dustCol(), alpha: .2, speed: [30, 90], life: [.4, .7], size: [5, 8], size2: 18, g: -10, drag: .05, add: false, jitter: sr.w * .3 });
  }

  /* ---------- 4. Verbrennen: DER große Moment ---------- */
  function burn() {
    var r = rectOfId('pile') || firstRect(['center']);
    if (!r) return;
    var c = mid(r), cols = fireCols(), w = r.w, full = P() > 1, i;
    /* Hit-Stop: Ruck nach unten, ein Wimpernschlag Halt, dann bebt der Tisch */
    jolt(rand(-3, 3), 9, 70);
    addTrauma(full ? .85 : .6);
    punch(.028, 80); Sd('boom', 1);
    glow(c.x, c.y, w * 5, isLight ? 'rgba(255,140,30,.55)' : 'rgba(255,190,90,.9)', .7, .5);
    glow(c.x, c.y, w * 2.4, isLight ? 'rgba(255,90,20,.7)' : 'rgba(255,255,230,1)', .9, .28);
    ring(c.x, c.y, w * .4, w * 3.2, { life: .6, width: 7, color: isLight ? '#e8480c' : '#ffd9a0', alpha: .8 });
    ring(c.x, c.y, w * .3, w * 2.1, { life: .5, width: 4, color: isLight ? '#c0260a' : '#ff8a3c', alpha: .7, delay: .09 });
    ring(c.x, c.y, w * .3, w * 4.4, { life: .9, width: 2, color: isLight ? '#8a2206' : '#fff1d0', alpha: .35, delay: .16 });
    /* Explosion: Funken rundum, schnelle Glutbrocken */
    FX.burst(c.x, c.y, { n: 46, shape: 'spark', colors: cols, speed: [220, 760], life: [.4, .95], size: [1.6, 3.4], g: 520, drag: .12, add: !isLight, jitter: w * .25 });
    FX.burst(c.x, c.y, { n: 18, shape: 'dot', colors: cols, speed: [120, 420], life: [.6, 1.2], size: [1.6, 3.2], size2: 0, g: 380, drag: .18, add: !isLight, jitter: w * .3 });
    /* Flammensäule: steigt eine gute halbe Sekunde aus dem Stapel */
    var left = .62;
    FX.tick(function (dt) {
      if (!P()) return false;
      left -= dt;
      var n = full ? 4 : 2;
      for (var j = 0; j < n; j++) FX.spawn({
        x: c.x + rand(-.42, .42) * w, y: r.y + r.h * rand(.45, .95), vx: rand(-50, 50), vy: rand(-340, -120), g: -260, drag: .25,
        life: rand(.4, .8), size: rand(w * .26, w * .46), size2: w * .06, color: pick(cols), shape: 'glow', add: !isLight, alpha: isLight ? .8 : .7
      });
      if (left <= 0) return false;
    });
    /* Rauch: große, träge Schwaden */
    for (i = 0; i < Q(10); i++) FX.spawn({
      x: c.x + rand(-.5, .5) * w, y: c.y + rand(-.3, .3) * r.h, vx: rand(-55, 55), vy: rand(-130, -50), g: -30, drag: .35,
      life: rand(1.1, 2), size: w * rand(.35, .5), size2: w * rand(.9, 1.4), color: isLight ? 'rgb(58,50,46)' : 'rgb(24,20,20)', shape: 'glow', add: false,
      alpha: isLight ? .26 : .34, delay: rand(.12, .5), fade: 'inout'
    });
    /* Funkenregen: hoch geschleudert, fällt breit zurück */
    FX.burst(c.x, c.y - r.h * .2, { n: full ? 34 : 14, shape: 'spark', colors: cols, speed: [380, 820], angle: -90, spread: 70, life: [1, 1.9], size: [1.3, 2.4], g: 900, drag: .35, add: !isLight, delay: .12 });
    /* Glut schwebt nach */
    FX.burst(c.x, c.y, { n: 16, shape: 'dot', colors: cols, speed: [20, 120], life: [1.2, 2.4], size: [1.4, 3], size2: 0, g: -70, drag: .5, add: !isLight, jitter: w * .7, delay: .5, fade: 'inout', angle: -90, spread: 200 });
    stars(c.x, c.y, 8, { jitter: w * .5, colors: cols, speed: [120, 380], life: [.5, 1] });
  }

  /* ---------- 5. Aufnehmen, ungültiger Zug ---------- */
  function pickup(o, ids) {
    var r = firstRect(ids);
    if (!r) return;
    var c = mid(r), mine = !(o.gain < .95), n = o.n || 6;
    shards(c.x, c.y, mine ? 16 : 9, mine ? 1.15 : .8);
    ring(c.x, c.y, Math.min(r.w, 90) * .4, Math.min(r.w, 90) * 1.5, { life: .45, width: 3, color: isLight ? '#b3121f' : '#ff6a63', alpha: .6 });
    FX.burst(c.x, c.y, { n: 5 + Math.min(8, n), shape: 'glow', color: dustCol(), alpha: .22, speed: [40, 140], life: [.5, .9], size: [5, 9], size2: 24, g: -12, drag: .05, add: false, jitter: 14 });
    if (mine) { addTrauma(.3); jolt(0, 4); punch(-.014, 50); Sd('thud', .7); } else { addTrauma(.1); punch(-.005); }
  }
  var lastBad = 0;
  FX.on('bad', function (d) {
    if (!P() || !d.node) return;
    var t = now();
    if (t - lastBad < 180) return;
    lastBad = t;
    var c;
    try { c = FX.centerOf(d.node); } catch (e) { return; }
    if (!c.x && !c.y) return;
    shards(c.x, c.y, 7, .7);
    ring(c.x, c.y, 8, 44, { life: .32, width: 2.5, color: isLight ? '#b3121f' : '#ff6a63', alpha: .65 });
    addTrauma(.12); punch(-.004);
  });

  /* ---------- 6. Durak: Schieben, Bito, Mauer, Stempel; Naurang: Reihen ---------- */
  function sweepField(dir, n, hot) {
    var r = rectOfId('dkField');
    if (!r) return;
    var y0 = r.y + r.h * .25, h = r.h * .5, i, cols = sparkCols(hot);
    for (i = 0; i < Q(n); i++) FX.spawn({
      x: (dir > 0 ? r.x : r.x + r.w) + rand(-10, 30) * dir, y: y0 + Math.random() * h, vx: dir * rand(520, 1100), vy: rand(-30, 30), drag: .12,
      life: rand(.3, .6), size: rand(1.4, 2.8), color: pick(cols), shape: 'spark', add: !isLight, delay: rand(0, .12), alpha: .8
    });
  }
  function shove(o) {
    var chain = Math.round((o.semis || 0) / 5), dir = Math.random() < .5 ? 1 : -1;
    sweepField(dir, 14 + chain * 10, Math.min(1, chain * .45));
    if (chain >= 1) { later(110, function () { sweepField(-dir, 10 + chain * 6, 1); }); addTrauma(.14 + chain * .1); }
    jolt(dir * (4 + chain * 2), 0);
    punch(.006 + chain * .004); Sd('swish', .6 + chain * .2);
  }
  function bito() {
    var r = rectOfId('dkField'), dr = firstRect(['dkDiscStack', 'dkDisc']);
    if (!r) return;
    var c = mid(r), to = dr ? mid(dr) : { x: r.x, y: c.y }, ang = Math.atan2(to.y - c.y, to.x - c.x) * 180 / Math.PI;
    FX.burst(c.x, c.y, { n: 14, shape: 'glow', color: dustCol(), alpha: .22, speed: [120, 420], angle: ang, spread: 50, life: [.4, .8], size: [5, 9], size2: 22, g: -10, drag: .08, add: false, jitter: r.w * .22 });
    FX.burst(c.x, c.y, { n: 10, shape: 'spark', colors: sparkCols(0), speed: [200, 560], angle: ang, spread: 36, life: [.25, .5], size: [1.3, 2.2], g: 60, add: !isLight, jitter: r.w * .2, alpha: .7 });
    /* Bito: der Durchgang ist abgewehrt – Ring über dem Feld, ein Stoß */
    ring(c.x, c.y, r.w * .15, Math.min(r.w, 360) * .6, { life: .45, width: 3, alpha: .45 });
    punch(.007);
  }
  function shower(r, n, hot) {
    if (!r) return;
    var i, cols = sparkCols(hot == null ? .5 : hot);
    for (i = 0; i < Q(n); i++) FX.spawn({
      x: r.x + Math.random() * r.w, y: r.y + Math.random() * r.h, vx: rand(-20, 20), vy: rand(-50, 10), g: 50, drag: .4,
      life: rand(.5, 1.1), size: rand(2.5, 6.5), size2: 0, color: pick(cols), shape: 'star', add: !isLight, delay: rand(0, .5), fade: 'inout', rot: rand(0, 90), vr: rand(-120, 120)
    });
  }
  function stamp() {
    var n = doc.querySelector('.dk-stamp, .nr-stamp'), r = null;
    try { if (n) r = FX.rectOf(n); } catch (e) {}
    if (!r || !r.w) { r = { x: win.innerWidth / 2 - 60, y: win.innerHeight * .4 - 30, w: 120, h: 60 }; }
    var c = mid(r);
    dust(r, 12, 1.6);
    ring(c.x, c.y, r.w * .4, r.w * 1.15, { life: .5, width: 5, alpha: .55 });
    edgeBurst(r, 16, { colors: sparkCols(.2), speed: [160, 460], life: [.25, .55], size: [1.5, 3] });
    addTrauma(.3); jolt(0, 6, 40); punch(.016, 60); Sd('thud', .8);
  }
  /* Naurang: Glitzer läuft über die Karten einer Reihe bzw. über die ganze Hand */
  function handCards(ids) {
    var box = $('nrHand'), out = [], i, n;
    if (!box) return out;
    if (ids) for (i = 0; i < ids.length; i++) { if (!ids[i]) continue; n = box.querySelector('[data-card="' + ids[i] + '"]'); if (n) out.push(n); }
    else { var l = box.querySelectorAll('[data-card]'); for (i = 0; i < l.length; i++) out.push(l[i]); }
    return out;
  }
  function glitterRun(nodes, step, hot) {
    var rs = [], i;
    for (i = 0; i < nodes.length; i++) { try { var r = FX.rectOf(nodes[i]); if (r.w) rs.push(r); } catch (e) {} }
    rs.sort(function (a, b) { return Math.abs(a.y - b.y) > a.h * .4 ? a.y - b.y : a.x - b.x; });
    rs.forEach(function (r, k) {
      later(k * step, function () {
        var c = mid(r);
        stars(c.x, c.y, 3, { jitter: r.w * .35, colors: sparkCols(hot), speed: [20, 90], life: [.35, .7], size: [2.5, 5.5], g: -20 });
        FX.spawn({ x: c.x, y: r.y + r.h * .5, vx: 0, vy: 0, life: .3, size: r.w * .3, size2: r.w * .75, shape: 'glow', color: isLight ? rgb(A(), .35) : rgb(mix(A(), WHITE, .6), .6), alpha: .4, add: !isLight });
      });
    });
    return rs.length;
  }
  var rowN = 0, rowT = 0;
  function rowclick() {
    /* ohne Landung: eine Reihe der eigenen Hand rastet ein – der Reihe nach */
    var t = now(), v = view(), rows = v && v.my && v.my.rows;
    if (t - rowT > 1600) rowN = 0;
    rowT = t;
    if (!rows || !rows.length || FX.game() !== 'naurang') return;
    var full = rows.filter(function (r) { return r && r.every(function (c) { return !!c; }); });
    if (!full.length) return;
    glitterRun(handCards(full[rowN % full.length]), 45, .3 + .2 * (rowN % 4));
    rowN++;
  }
  function complete() {
    var nodes = handCards(null), n = glitterRun(nodes, 38, .8), hr = rectOfId('nrHand');
    if (hr && n) later(n * 38 + 80, function () {
      var c = mid(hr);
      ring(c.x, c.y, 20, Math.min(hr.w, 520) * .6, { life: .7, width: 4, alpha: .5 });
      shower(hr, 22, .8);
      addTrauma(.25); punch(.014, 50); Sd('glitter', 10);
    });
  }

  /* ---------- 9. Gewinnen: Feuerwerk, Konfetti-Kanonen von den Seiten; Verlieren: Asche ---------- */
  function rocket(tx, ty, big) {
    var H = win.innerHeight, T = rand(.45, .7), cols = festCols(), col = pick(cols), col2 = pick(cols);
    if (!P()) return;
    FX.spawn({ x: tx, y: H + 10, vx: 0, vy: (ty - H - 10) / T, life: T, size: 2.6, color: isLight ? col : '#fff', shape: 'spark', add: !isLight, drag: 1, g: 0 });
    later(T * 1000, function () {
      var n = big ? 46 : 26, i, a, v, sp = big ? rand(230, 330) : rand(150, 220);
      for (i = 0; i < Q(n); i++) {
        a = i / n * 6.2832 + rand(-.08, .08); v = sp * (Math.random() < .3 ? rand(.45, .7) : rand(.9, 1.08));
        FX.spawn({ x: tx, y: ty, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 150, drag: .22, life: rand(.8, 1.35), size: rand(1.6, 2.8), color: i % 3 ? col : col2, shape: 'spark', add: !isLight });
      }
      glow(tx, ty, big ? 260 : 150, isLight ? col : 'rgba(255,255,255,.9)', isLight ? .3 : .55, .3);
      ring(tx, ty, 6, big ? 120 : 70, { life: .5, width: 2.5, color: col, alpha: .55 });
      stars(tx, ty, big ? 9 : 5, { colors: [col, col2], speed: [40, 200], life: [.7, 1.3], size: [3, 7], g: 90 });
    });
  }
  /* Kanone von einer Bildschirmseite (side −1 links, 1 rechts) */
  function cannon(side, n) {
    var W = win.innerWidth, H = win.innerHeight, x = side < 0 ? -6 : W + 6, y = H * .78, k = Math.min(1.15, Math.max(.6, H / 800)) * (W > 900 ? 1.2 : 1);
    if (W > 900) n = Math.round(n * 1.4);
    FX.burst(x, y, { n: n, shape: 'rect', colors: festCols(), speed: [520 * k, 1250 * k], angle: side < 0 ? -58 : -122, spread: 34, life: [1.5, 2.6], size: W > 900 ? [4, 8] : [3, 6], g: 760, drag: .3, add: false, vr: rand(-720, 720) });
    FX.burst(x, y, { n: Math.ceil(n * .3), shape: 'star', colors: festCols(), speed: [420 * k, 1050 * k], angle: side < 0 ? -58 : -122, spread: 40, life: [1.1, 1.9], size: [3.5, 7], size2: 1, g: 620, drag: .3, add: !isLight });
    FX.burst(x, y, { n: 8, shape: 'spark', colors: sparkCols(.4), speed: [300, 800], angle: side < 0 ? -50 : -130, spread: 50, life: [.3, .6], size: [1.5, 2.5], g: 300, add: !isLight });
  }
  function skySpot(big) {
    var W = win.innerWidth, H = win.innerHeight;
    return { x: rand(W * .14, W * .86), y: rand(H * .12, H * (big ? .4 : .34)) };
  }
  function winFx(mine) {
    var i, p;
    if (!mine) {
      /* ein anderer ist raus: eine kleine Rakete, mehr nicht */
      p = skySpot(false); rocket(p.x, p.y, false);
      if (P() > 1) later(260, function () { var q = skySpot(false); rocket(q.x, q.y, false); });
      return;
    }
    punch(.02, 70); Sd('boom', .7); Sd('glitter', 8);
    cannon(-1, 34); cannon(1, 34);
    later(420, function () { cannon(-1, 22); cannon(1, 22); });
    for (i = 0; i < (P() > 1 ? 5 : 3); i++) (function (i) { later(120 + i * 300, function () { var q = skySpot(true); rocket(q.x, q.y, i % 2 === 0); }); })(i);
    addTrauma(.3);
  }
  /* Längere Feier bzw. Asche auf dem Ergebnis-Bildschirm; läuft nur, solange der Bildschirm offen ist */
  var party = null;
  function stopParty() { if (party) { party.stop = true; party = null; } }
  function startParty(kind, node) {
    stopParty();
    var p = party = { stop: false }, left = kind === 'win' ? 7 : 5, acc1 = 0, acc2 = kind === 'win' ? 2.2 : 0, W = win.innerWidth, H = win.innerHeight;
    if (kind === 'win') { cannon(-1, 30); cannon(1, 30); }
    FX.tick(function (dt) {
      if (p.stop || !P() || !node.classList.contains('open')) { if (party === p) party = null; return false; }
      left -= dt; acc1 += dt;
      if (kind === 'win') {
        acc2 += dt;
        if (acc1 > (P() > 1 ? .32 : .7)) { acc1 = rand(-.15, .1); var q = skySpot(true); rocket(q.x, q.y, Math.random() < .5); }
        if (acc2 > 3) { acc2 = 0; cannon(-1, 20); cannon(1, 20); }
      } else if (acc1 > (P() > 1 ? .035 : .07)) {
        acc1 = 0;
        /* Asche: graue Flocken sinken, dazwischen ein letztes Glimmen */
        FX.spawn({
          x: rand(0, W), y: rand(-10, H * .6), vx: rand(-26, 26), vy: rand(40, 110), g: 6, drag: .9, life: rand(2.6, 4.2), size: rand(2.2, 5),
          color: isLight ? pick(['rgb(70,66,62)', 'rgb(105,98,92)', 'rgb(45,42,40)']) : pick(['rgb(150,146,142)', 'rgb(105,101,98)', 'rgb(190,186,180)']),
          shape: 'rect', add: false, alpha: isLight ? .62 : .7, vr: rand(-140, 140), rot: rand(0, 360), fade: 'inout'
        });
        if (Math.random() < .1) FX.spawn({ x: rand(0, W), y: rand(H * .5, H), vx: rand(-12, 12), vy: rand(-50, -20), g: -8, life: rand(1.2, 2.2), size: rand(1.2, 2.2), size2: 0, color: isLight ? '#c0260a' : '#ff7a3c', shape: 'dot', add: !isLight, fade: 'inout' });
      }
      if (left <= 0) { if (party === p) party = null; return false; }
    });
  }
  function watchOver() {
    if (!win.MutationObserver) return;
    ['over', 'dkOver', 'nrOver'].forEach(function (id) {
      var n = $(id), was = false;
      if (!n) return;
      new MutationObserver(function () {
        var open = n.classList.contains('open');
        if (open === was) return;
        was = open;
        if (!open) { stopParty(); return; }
        if (!P()) return;
        var v = view();
        if (!v || v.phase !== 'over' || v.draw) return;
        if (v.winner === v.you) startParty('win', n);
        else if (v.loser === v.you) startParty('lose', n);
      }).observe(n, { attributes: true, attributeFilter: ['class'] });
    });
  }
  function loseFx(mine) {
    var W = win.innerWidth, i;
    for (i = 0; i < Q(mine ? 26 : 10); i++) FX.spawn({
      x: rand(0, W), y: rand(-20, win.innerHeight * .5), vx: rand(-20, 20), vy: rand(60, 150), g: 10, drag: .85, life: rand(2, 3.4), size: rand(2.2, 4.6),
      color: isLight ? 'rgb(74,70,66)' : 'rgb(160,156,150)', shape: 'rect', add: false, alpha: .55, vr: rand(-160, 160), delay: rand(0, .8), fade: 'inout'
    });
    if (mine) { addTrauma(.2); jolt(0, 5); punch(-.012, 60); }
  }

  /* ---------- Töne verteilen ---------- */
  var hapWin = 0, outSeen = false;
  FX.on('hap', function (d) { if (d.kind === 'win') hapWin = now(); });
  function iAmOut() {
    var v = view();
    if (!v) return false;
    if (v.winner === v.you) return true;
    if (v.finished && v.finished.indexOf(v.you) >= 0) return true;
    var p = v.players && v.players[v.you];
    return !!(p && p.out);
  }
  FX.on('snd', function (d) {
    if (!P()) return;
    var n = d.name, o = d.o || {};
    if (LANDSND[n]) {
      pend = { name: n, o: o, t: now() };
      if (n === 'rowclick') setTimeout(function () { if (pend && pend.name === 'rowclick') { pend = null; if (P()) rowclick(); } }, 0);
      return;
    }
    switch (n) {
      case 'draw': onDraw(o); break;
      case 'snatch': var pr = rectOfId('nrPile'); if (pr) whoosh(pr, null, !(o.gain < .95)); break;
      case 'deal': onDeal(o); break;
      case 'burn': burn(); break;
      case 'pickup': pickup(o, ['pile', 'center']); break;
      case 'gather': pickup(o, ['dkField']); break;
      case 'shove': shove(o); break;
      case 'sweep': if (FX.game() === 'durak') bito(); break;
      case 'sparkle': shower(firstRect(['dkField', 'nrHand', 'center']), 28, .7); break;
      case 'ting': break;                       /* Trumpf schlägt: steckt schon im Hieb */
      case 'stamp': stamp(); break;
      case 'complete': complete(); break;
      case 'rosette': var rr = rectOfId('nrRos'); if (rr) { var rc = mid(rr); stars(rc.x, rc.y, 14, { jitter: rr.w * .4, speed: [60, 240] }); ring(rc.x, rc.y, 6, rr.w * 1.6, { life: .6 }); } break;
      case 'riffle': var sr = stockRect(); if (sr) { var sc = mid(sr); stars(sc.x, sc.y, 6, { jitter: sr.w * .4 }); dust(sr, 6, 1); } break;
      case 'drum': addTrauma(.12); break;
      case 'win':
        /* „Raus!“ bzw. Sieg: meiner (Vibration ‚win‘ oder ich bin eben fertig geworden) groß, fremder klein */
        setTimeout(function () {
          if (!P()) return;
          var out = iAmOut(), mine = now() - hapWin < 60 || out && !outSeen;
          if (out) outSeen = true;
          winFx(mine);
        }, 0);
        break;
      case 'lose': loseFx(true); break;
      case 'wahwah': var v = view(); loseFx(!!(v && v.loser === v.you)); break;
    }
  });
  FX.on('screen', function () { outSeen = false; stopParty(); });
  /* neue Runde: „ich bin raus“ wieder scharf stellen */
  FX.on('snd', function (d) { if (d.name === 'deal' && (d.o.gain == null) && !iAmOut()) outSeen = false; });

  /* ---------- 10. Zeigerspur: gezogene Karte zieht feine Funken nach ---------- */
  var drag = null;
  function onDown(e) {
    drag = null;
    if (!P()) return;
    var t = e.target;
    if (!t || !t.closest || !t.closest('#hand, #dkHand, #nrHand, #myTable, #swHand, #swUp')) return;
    if (!t.closest('.card, [data-card]')) return;
    drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, on: false, id: e.pointerId };
  }
  function onMove(e) {
    var d = drag;
    if (!d || e.pointerId !== d.id) return;
    if (!P()) { drag = null; return; }
    var dx = e.clientX - d.x, dy = e.clientY - d.y, dist = Math.sqrt(dx * dx + dy * dy);
    if (!d.on) { if (Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) < 14) return; d.on = true; }
    if (dist < 12) return;
    var n = Math.min(3, Math.floor(dist / 12)), i, k, cols = sparkCols(.15);
    for (i = 0; i < n; i++) {
      k = (i + 1) / n;
      FX.spawn({
        x: d.x + dx * k + rand(-5, 5), y: d.y + dy * k + rand(-5, 5), vx: -dx * rand(.6, 1.6) + rand(-25, 25), vy: -dy * rand(.6, 1.6) + rand(-25, 25), g: 220, drag: .1,
        life: rand(.28, .55), size: rand(1.4, 3), size2: 0, color: pick(cols), shape: Math.random() < .25 ? 'star' : 'dot', add: !isLight, alpha: .85
      });
    }
    d.x = e.clientX; d.y = e.clientY;
  }
  function onUp() { drag = null; }
  doc.addEventListener('pointerdown', onDown, { passive: true, capture: true });
  doc.addEventListener('pointermove', onMove, { passive: true, capture: true });
  doc.addEventListener('pointerup', onUp, { passive: true, capture: true });
  doc.addEventListener('pointercancel', onUp, { passive: true, capture: true });

  /* ---------- Stufe: bei „Aus“ alles anhalten ---------- */
  FX.on('level', function (d) {
    if (d.power) return;
    stopShake(); stopParty();
    flights.length = 0; drag = null; pend = null; combo = 0; tagNode = null;
    if (layer) layer.textContent = '';
  });
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'hidden') { stopShake(); flights.length = 0; } });

  watchOver();
  /* Zum Ausprobieren in der Konsole: FXImpact.burn(), .win(true), .party('win') … */
  win.FXImpact = {
    punch: punch, combo: comboTag, signature: function (rk, joker) { var r = rectOfId('pile') || firstRect(PILE); if (r) signature(rk, !!joker, r, mid(r), true); },
    /* Bausteine für fx-moments.js */
    kit: { sparkCols: sparkCols, festCols: festCols, stars: stars, ring: ring, glow: glow, edgeBurst: edgeBurst, dust: dust, shards: shards, light: function () { A(); return isLight; }, acc: A, rgb: rgb, mix: mix },
    burn: burn, win: winFx, lose: loseFx, trauma: addTrauma, jolt: jolt, rocket: rocket, cannon: cannon, stamp: stamp, complete: complete,
    party: function (kind, node) { var n = node || $(FX.game() === 'durak' ? 'dkOver' : FX.game() === 'naurang' ? 'nrOver' : 'over'); if (n) startParty(kind || 'win', n); }
  };
})();
