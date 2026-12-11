/* Juice – das Bewegungssystem der Karten (DESIGN.md 2).
 * Eine einzige rAF-Schleife für Federn und Tweens. Sie startet bei der ersten Bewegung und endet von selbst,
 * wenn alles ruht. Geschrieben werden nur transform und opacity (dazu Lage und Deckkraft von Schatten und Glanz);
 * im Loop wird nie Layout gelesen – Rechtecke kommen von außen, gemessen zu Beginn einer Geste oder eines Flugs.
 * Zeitbasiert: dt = min(jetzt − zuletzt, 1/30 s) × Tempo, semi-implizit nach Euler in festen Schritten von 1/240 s.
 * So dauert alles im Stromsparmodus (30 fps) gleich lang und bleibt stabil.
 *
 * Körper (body): gehört zu genau einem DOM-Knoten. Kanäle x, y (px), r (°), s (Skala), sx, sy (Stauchen),
 * rx, ry (3D-Neigung, °), o (Deckkraft), lift (0…1: Schatten und Glanz). Jeder Kanal hat Ziel, Tempo und Feder.
 * Ein Tween (fly/tween) übernimmt einzelne Kanäle für eine feste Zeit und übergibt am Ende an die Federn.
 * Flüge, Warten (wait) und Federn von Effekt-Körpern laufen mit dem Tempo aus hurry(); finishAll() setzt alles
 * sofort ans Ziel und löst alle Promises auf.
 * Schmuck-Körper (deco: Emoji-Reaktionen, Geisterhand) gehören nicht zum Spielablauf: Sie zählen nicht für busy()
 * (ein Tipp beschleunigt ihretwegen keine Karte), laufen immer in Echtzeit (nie mit hurry) und bleiben bei finishAll
 * unberührt – sie enden selbst. */
var Juice = (function () {
  'use strict';
  var doc = document, win = window;
  var perf = win.performance;
  var clock = perf && perf.now ? function () { return perf.now(); } : function () { return Date.now(); };
  var rAF = win.requestAnimationFrame ? function (f) { win.requestAnimationFrame(f); } : function (f) { setTimeout(f, 16); };

  /* Federn [k, c] bei Masse 1 (Tabelle 2.2). calm ersetzt im Ruhig-Modus alle anderen. */
  var PRESET = {
    snap: [700, 38], soft: [260, 26], lift: [520, 22], follow: [1150, 54], tilt: [300, 14],
    wobble: [900, 18], stamp: [300, 20], calm: [1600, 80], shake: [4900, 34],
    /* zweite Runde: hand = Umsortieren mit sichtbarem Überschwingen, thump = Nachwippen nach der Landung,
     * sway = Auspendeln der 3D-Neigung nach Flug und Ziehen */
    hand: [470, 24], thump: [440, 16], sway: [260, 12]
  };
  var CH = ['x', 'y', 'r', 's', 'sx', 'sy', 'rx', 'ry', 'o', 'lift'];
  var DEF = { s: 1, sx: 1, sy: 1, o: 1 };
  /* Ruhe: Abstand zum Ziel und Tempo (je Sekunde) klein genug – dann wird exakt aufs Ziel gesetzt */
  var EPS = { x: .1, y: .1, r: .05, rx: .05, ry: .05, s: .001, sx: .001, sy: .001, o: .003, lift: .003 };
  var VEPS = { x: 2, y: 2, r: 2, rx: 2, ry: 2, s: .02, sx: .02, sy: .02, o: .05, lift: .05 };
  var STEP = 1 / 240, ANT = .17;
  /* Schalter von außen (fx-motion.js): tilt = 3D-Neigung im Flug – auf schwachen Geräten und Stufe „normal“ aus */
  var CFG = { tilt: true };

  /* ---------- Ruhig-Modus: prefers-reduced-motion oder Einstellung „Bewegung: Ruhig“ (je Gerät) ---------- */
  var mq = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var calmPref = false;
  try { calmPref = win.localStorage.getItem('karma.motion') === 'ruhig'; } catch (e) { calmPref = false; }
  function reduced() { return calmPref || !!(mq && mq.matches); }
  function syncCalm() { try { doc.documentElement.classList.toggle('calm', reduced()); } catch (e) {} }
  syncCalm();
  if (mq) {
    try { mq.addEventListener('change', syncCalm); } catch (e) { try { mq.addListener(syncCalm); } catch (e2) {} }
  }
  function setCalm(on) {
    calmPref = !!on;
    try { win.localStorage.setItem('karma.motion', calmPref ? 'ruhig' : 'voll'); } catch (e) {}
    syncCalm();
  }

  /* ---------- Zustand der Schleife ---------- */
  var awake = [], waits = [], timers = [], running = false, last = 0, speed = 1, instant = false;
  var st = { frames: 0, sum: 0, slow: 0, max: 0 };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function r2(n) { return Math.round(n * 100) / 100; }
  function r3(n) { return Math.round(n * 1000) / 1000; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  var EASE = {
    linear: function (t) { return t; },
    outCubic: function (t) { var u = 1 - t; return 1 - u * u * u; },
    outQuad: function (t) { return 1 - (1 - t) * (1 - t); },
    inOutQuad: function (t) { return t < .5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t); },
    inQuad: function (t) { return t * t; },
    inOutCubic: function (t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  };
  /* Flug mit Federende: weicher Anlauf (k^1,3), dann schießt die Karte über das Ziel hinaus und setzt sich bei
   * k = 1 genau darauf – das Überschwingen liegt IM Flug, die Promise löst also nicht später auf als bisher.
   * q = Überschwingen als Anteil der Strecke. Maximum von outBack: 4·c³ / (27·(c+1)²) -> c per Bisektion. */
  function backC(q) {
    var lo = 0, hi = 3, i, m;
    for (i = 0; i < 14; i++) { m = (lo + hi) / 2; if (4 * m * m * m / (27 * (m + 1) * (m + 1)) < q) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  function springEase(q) {
    var c1 = backC(q), c3 = c1 + 1;
    return function (k) { var u = Math.pow(k, 1.3) - 1; return 1 + c3 * u * u * u + c1 * u * u; };
  }

  /* ---------- Körper ---------- */
  function Body(node, opt) {
    opt = opt || {};
    this.node = node;
    this.inner = opt.inner || null;   // bekommt rx/ry (3D) getrennt – der Schatten neigt sich so nicht mit
    this.d3 = !!opt.d3;               // 3D nur auf Klonen in #fx, nie in der Hand (dort flackert es)
    this.deco = !!opt.deco;           // Schmuck: kein busy(), kein hurry(), kein finishAll()
    this.fx = !!opt.fx || this.deco;  // Effekt-Körper: Tempo aus hurry() gilt (außer Schmuck)
    this.loose = !!opt.loose;         // gröbere Ruheschwelle (Klone, die danach verschwinden)
    this.sh = opt.sh || null;
    this.gl = opt.gl || null;
    this.p = {}; this.t = {}; this.v = {}; this.k = {}; this.c = {}; this.on = {}; this.hold = {};
    for (var i = 0; i < CH.length; i++) {
      var ch = CH[i], d = DEF[ch] || 0;
      this.p[ch] = d; this.t[ch] = d; this.v[ch] = 0; this.k[ch] = 700; this.c[ch] = 38; this.on[ch] = false; this.hold[ch] = 0;
    }
    this.tw = null;      // laufender Tween
    this.g = null;       // wird gezogen (grab)
    this.lead = null;    // läuft einem anderen Körper nach (Mitläufer)
    this.rest = [];      // Rückrufe, wenn alles ruht
    this.after = null;   // Aufräumen nach einem Flug (Knoten entfernen, onEnd)
    this.awake = false;
    this.str = null; this.istr = null; this.os = null; this.shs = null; this.sho = null; this.gls = null; this.glo = null; this.wc = false;
    node._jb = this;
  }
  function body(node, init, opt) {
    if (!node) return null;
    var b = node._jb || new Body(node, opt);
    if (init) set(b, init);
    return b;
  }
  function presetOf(p) {
    if (reduced()) return PRESET.calm;
    if (Array.isArray(p)) return p;
    return PRESET[p] || PRESET.snap;
  }
  function wake(b) {
    if (!b.awake) {
      b.awake = true;
      awake.push(b);
      if (b.fx && !b.wc) { b.node.style.willChange = 'transform'; b.wc = true; }
    }
    start();
  }
  function start() {
    if (running) return;
    running = true;
    last = clock();
    rAF(frame);
  }
  function set(b, vals) {
    for (var ch in vals) {
      if (!(ch in b.p) || vals[ch] == null) continue;
      b.p[ch] = vals[ch]; b.t[ch] = vals[ch]; b.v[ch] = 0; b.on[ch] = false; b.hold[ch] = 0;
      if (b.tw && b.tw.ch[ch]) delete b.tw.ch[ch];
    }
    write(b, !b.awake);
    return b;
  }
  function to(b, tg, preset, vel) {
    if (!b) return b;
    var kc = presetOf(preset), any = false;
    for (var ch in tg) {
      if (!(ch in b.p) || tg[ch] == null) continue;
      if (b.tw && b.tw.ch[ch]) delete b.tw.ch[ch];
      b.t[ch] = tg[ch];
      b.k[ch] = kc[0]; b.c[ch] = kc[1];
      if (vel && vel[ch] != null) b.v[ch] = vel[ch];
      b.on[ch] = true;
      any = true;
    }
    if (any) wake(b);
    return b;
  }
  function kick(b, imp, preset) {
    if (!b) return b;
    var kc = preset ? presetOf(preset) : null;
    for (var ch in imp) {
      if (!(ch in b.p)) continue;
      b.v[ch] += imp[ch];
      if (kc) { b.k[ch] = kc[0]; b.c[ch] = kc[1]; }
      b.on[ch] = true;
    }
    wake(b);
    return b;
  }
  function onRest(b, ev, fn) {
    if (!b || ev !== 'rest' || typeof fn !== 'function') return;
    if (!b.awake) { Promise.resolve().then(fn); return; }
    b.rest.push(fn);
  }

  /* ---------- Schreiben: nur wenn sich der String ändert ----------
   * translate3d (eigene Ebene) nur für wache Effekt-Körper in #fx; Handkarten, Stapel und Panels bleiben 2D –
   * sonst entstünde bei jeder Welle und jedem Reflow eine Ebene je Karte (DESIGN.md 2.10, 10.2).
   * Schatten (2.5): Versatz y = 4 + 24·lift, x = 2 + 8·lift − ry·0,5, Skala 1 + 0,16·lift, Deckkraft 0,30 + 0,22·lift.
   * Ruhiger Schatten (shFix, Mitläufer in einem Strom) wird einmal 2D geschrieben und bewegt sich nicht.
   * Glanz: 0,08 + 0,32·lift, wandert mit ry und rx – nur auf dem Körper unter dem Finger (glLive) und dem, der aus
   * der Hand geworfen wurde; Flüge bekommen ihn einmal fest gesetzt (kein Neuzeichnen der Kartenfläche je Bild) –
   * ohne transform, sonst würde der Glanz im 3D-Kontext eines Umdreh-Klons eine eigene Ebene (2.10).
   * Deckkraft: o = 1 wird als '' geschrieben (Stylesheet gilt). Darum dürfen Knoten, die Juice ein- oder ausblendet,
   * im CSS keine Deckkraft ≠ 1 haben – sonst springt der Knoten bei o = 1 auf den CSS-Wert zurück. */
  var GL_FIX = '0.14', GL_FIXT = '';
  function write(b, sleep) {
    var p = b.p, node = b.node, d2 = sleep || !b.fx;
    var x = sleep ? Math.round(p.x) : r2(p.x), y = sleep ? Math.round(p.y) : r2(p.y);
    var r = r2(p.r), sx = r3(p.s * p.sx), sy = r3(p.s * p.sy), d3 = '';
    if (b.d3) {
      var rx = r2(p.rx), ry = r2(p.ry);
      if (rx || ry) d3 = 'perspective(800px) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg)';
    }
    var s = '';
    if (x || y) s = d2 ? 'translate(' + x + 'px,' + y + 'px)' : 'translate3d(' + x + 'px,' + y + 'px,0)';
    if (r) s += (s ? ' ' : '') + 'rotate(' + r + 'deg)';
    if (d3 && !b.inner) s += (s ? ' ' : '') + d3;
    if (sx !== 1 || sy !== 1) s += (s ? ' ' : '') + (sx === sy ? 'scale(' + sx + ')' : 'scale(' + sx + ',' + sy + ')');
    if (s !== b.str) { node.style.transform = s; b.str = s; }
    if (b.inner && d3 !== b.istr) { b.inner.style.transform = d3; b.istr = d3; }
    var o = p.o >= .999 ? '' : String(r3(clamp(p.o, 0, 1)));
    if (o !== b.os) { node.style.opacity = o; b.os = o; }
    if (b.sh || b.gl) {
      var L = clamp(p.lift, 0, 1.3), ryv = b.d3 ? p.ry : 0, rxv = b.d3 ? p.rx : 0;
      if (b.sh) {
        /* Neigung für den Schatten: beim Umdrehen (ry bis 180°) zählt nur die Schräglage, höchstens ±20° */
        var fix = b.shFix != null, Ls = fix ? b.shFix : L, rs = fix ? 0 : clamp((((ryv + 90) % 180) + 180) % 180 - 90, -20, 20);
        var sx2 = r2(2 + 8 * Ls - rs * .5), sy2 = r2(4 + 24 * Ls), sc = r3(1 + .16 * Ls);
        /* Umdrehen: Steht die Karte hochkant zur Kamera, ist auch ihr Schatten schmal (Breite × |cos ry|) */
        var cx = fix || !ryv ? 1 : r3(Math.max(.1, Math.abs(Math.cos(ryv * Math.PI / 180))));
        var ss = (fix || sleep ? 'translate(' + sx2 + 'px,' + sy2 + 'px)' : 'translate3d(' + sx2 + 'px,' + sy2 + 'px,0)') + (cx === 1 ? ' scale(' + sc + ')' : ' scale(' + r3(sc * cx) + ',' + sc + ')');
        var so = String(r3(clamp(.30 + .22 * Ls, 0, 1)));
        if (ss !== b.shs) { b.sh.style.transform = ss; b.shs = ss; }
        if (so !== b.sho) { b.sh.style.opacity = so; b.sho = so; }
      }
      if (b.gl) {
        var gs, go;
        if (b.glLive) {
          gs = 'translateX(' + r2(clamp(ryv * 3.2 + rxv * 1.6, -60, 60)) + '%)';
          go = String(r3(clamp(.08 + .32 * L, 0, 1)));
        } else { gs = GL_FIXT; go = GL_FIX; }
        if (gs !== b.gls) { b.gl.style.transform = gs; b.gls = gs; }
        if (go !== b.glo) { b.gl.style.opacity = go; b.glo = go; }
      }
    }
  }

  /* ---------- Federn ---------- */
  function stepSprings(b, d) {
    var n = Math.max(1, Math.ceil(d / STEP - 1e-6)), h = d / n, any = false, m = b.loose ? 4 : 1;
    for (var i = 0; i < CH.length; i++) {
      var ch = CH[i];
      if (!b.on[ch] || (b.tw && b.tw.ch[ch])) continue;
      if (b.hold[ch] > 0) { b.hold[ch] -= d * 1000; any = true; continue; }
      var x = b.p[ch], v = b.v[ch], t = b.t[ch], k = b.k[ch], c = b.c[ch];
      for (var j = 0; j < n; j++) { v += (-k * (x - t) - c * v) * h; x += v * h; }
      if (Math.abs(x - t) < EPS[ch] * m && Math.abs(v) < VEPS[ch] * m) { x = t; v = 0; b.on[ch] = false; }
      else any = true;
      b.p[ch] = x; b.v[ch] = v;
    }
    return any;
  }

  /* ---------- Tweens und Flüge ---------- */
  function stepTween(b, d) {
    var w = b.tw;
    w.el += d * 1000;
    var k = (w.el - w.delay) / w.dur;
    if (k < 0) return;
    if (!w.started) { w.started = true; if (w.onStart) { try { w.onStart(); } catch (e) { console.error(e); } } }
    if (k > 1) k = 1;
    applyTween(b, w, k);
    if (k >= 1) land(b, w, false);
  }
  function applyTween(b, w, k) {
    var e = w.ease(k), f = w.from, t = w.to, p = b.p, sn = Math.sin(Math.PI * k);
    for (var ch in w.ch) {
      var v;
      if ((ch === 'x' || ch === 'y') && w.herm) {
        /* Hermite: Startgeschwindigkeit aus dem Wurf, am Ziel ruhig */
        var k2 = k * k, k3 = k2 * k, m0 = (ch === 'x' ? w.herm.vx : w.herm.vy) * w.dur;
        v = (2 * k3 - 3 * k2 + 1) * f[ch] + (k3 - 2 * k2 + k) * m0 + (-2 * k3 + 3 * k2) * t[ch];
      } else if (ch === 'ry' && w.flip) {
        v = lerp(f.ry, t.ry, EASE.inOutQuad(k));
      } else if (ch === 'lift' && w.liftArc) {
        v = Math.max(f.lift * (1 - e), w.liftArc * sn);   // vom Finger kommend: aus der Höhe weiter, nicht erst absetzen
      } else v = lerp(f[ch], t[ch], e);
      if (ch === 'y' && w.arc) v -= w.arc * sn;
      if (ch === 'r' && w.spin) v += w.spin * sn;
      if (ch === 's' && w.bump) v += w.bump * sn;
      /* Anlauf: im ersten Sechstel holt die Karte kurz gegen die Flugrichtung aus */
      if (w.ant && k < ANT && (ch === 'x' || ch === 'y')) v -= (ch === 'x' ? w.ant.x : w.ant.y) * Math.sin(Math.PI * k / ANT);
      /* 3D-Neigung in Flugrichtung: am stärksten in der schnellen Mitte, am Ziel 0 (dort pendelt die Feder aus) */
      if (ch === 'rx' && w.tx) v += w.tx * sn;
      if (ch === 'ry' && w.ty && !w.flip) v += w.ty * sn;
      p[ch] = v;
    }
  }
  /* Landung (t = 1): Endwerte, Stauchen, Übergabe an die Federn, onLand, Promise. quiet = durch finishAll */
  function land(b, w, quiet) {
    if (b.tw !== w) return;
    b.tw = null;
    for (var ch in w.ch) {
      b.p[ch] = w.to[ch]; b.t[ch] = w.to[ch]; b.v[ch] = 0; b.on[ch] = false;
    }
    if (!quiet && !reduced()) {
      if (w.land > 0) {
        /* Aufschlag: deutlich stauchen (kurz gehalten = Treffer-Bild), dann wippt die Karte nach; dazu ein kleiner
         * Dreh-Ruck in Flugrichtung und die 3D-Neigung pendelt aus. Läuft nach der Promise weiter. */
        var L = Math.min(w.land, 1.8), sq = .11 * L, TH = PRESET.thump, SW = PRESET.sway;
        b.p.sx = 1 + sq; b.p.sy = 1 - sq;
        b.t.sx = 1; b.t.sy = 1; b.v.sx = b.v.sy = 0;
        b.hold.sx = b.hold.sy = 40;
        b.k.sx = b.k.sy = TH[0]; b.c.sx = b.c.sy = TH[1];
        b.on.sx = b.on.sy = true;
        if (w.dir) {
          /* hold 1 ms: im Bild der Landung steht die Karte noch genau am Ziel (wer auf die Promise wartet, misst dort) */
          b.v.r = w.dir * 70 * L; b.k.r = TH[0]; b.c.r = TH[1]; b.on.r = true; b.hold.r = 1;
          if (b.d3 && w.tx) { b.v.rx = -w.tx * 16; b.k.rx = SW[0]; b.c.rx = SW[1]; b.on.rx = true; b.hold.rx = 1; }
          if (b.d3 && w.ty && !w.flip) { b.v.ry = -w.ty * 16; b.k.ry = SW[0]; b.c.ry = SW[1]; b.on.ry = true; b.hold.ry = 1; }
        }
      }
      if (w.flip && w.own.ry) { b.v.ry = -245; b.k.ry = PRESET.lift[0]; b.c.ry = PRESET.lift[1]; b.on.ry = true; }
    }
    if (w.onLand) { try { w.onLand(quiet); } catch (e) { console.error(e); } }
    w.resolve();
    if (w.remove || w.onEnd) {
      var prev = b.after;
      b.after = function () {
        if (prev) prev();
        if (w.remove && b.node.parentNode) b.node.parentNode.removeChild(b.node);
        if (w.onEnd) { try { w.onEnd(); } catch (e) { console.error(e); } }
      };
    }
  }
  /* Ein neuer Tween oder Griff übernimmt den Körper: der alte endet still, ohne den Knoten zu entfernen */
  function takeOver(b) {
    if (b.tw) land(b, b.tw, true);
    b.after = null;
  }
  function makeTween(b, from, to, opt, extra) {
    var w = {
      el: 0, delay: opt.delay || 0, dur: Math.max(1, opt.dur || 300), ease: EASE[opt.ease] || opt.ease || EASE.outCubic,
      from: from, to: to, ch: {}, own: {}, arc: 0, spin: 0, bump: 0, liftArc: 0, flip: false, herm: null, land: 0,
      ant: null, tx: 0, ty: 0, dir: 0,
      onLand: opt.onLand || null, onStart: opt.onStart || null, onEnd: opt.onEnd || null, remove: !!opt.remove, started: false
    };
    for (var ch in to) { w.ch[ch] = 1; w.own[ch] = 1; }
    if (extra) for (var x in extra) w[x] = extra[x];
    var pr = new Promise(function (res) { w.resolve = res; });
    takeOver(b);
    for (var c2 in from) { b.p[c2] = from[c2]; b.on[c2] = false; b.v[c2] = 0; }
    b.tw = w;
    if (instant && !b.deco) { land(b, w, true); finishBody(b); return pr; }
    write(b, false);
    wake(b);
    return pr;
  }
  /* Allgemeiner Tween auf beliebigen Kanälen: Juice.tween(b, {o: 0, y: -20}, {dur, ease, delay}) -> Promise */
  function tween(b, tg, opt) {
    opt = opt || {};
    if (b && !b.p) b = body(b);
    var from = {}, to2 = {};
    for (var ch in tg) { if (ch in b.p && tg[ch] != null) { from[ch] = b.p[ch]; to2[ch] = tg[ch]; } }
    if (reduced() && opt.dur > 150) opt.dur = Math.min(opt.dur, 180);
    return makeTween(b, from, to2, opt, null);
  }
  /* Klon-Körper für #fx: Hülle .jb mit Schatten, Karte mit Lackglanz; back = Rückseite (Umdrehen im Flug).
   * w = Kartenbreite in px. Gibt die Hülle zurück (Körper hängt an hülle._jb). */
  function card(face, w, back, layer) {
    var h = Math.round(w * 1.4 * 100) / 100;
    var jb = doc.createElement('div'), sh = doc.createElement('div'), inner = face;
    jb.className = 'jb';
    sh.className = 'jb-sh';
    jb.appendChild(sh);
    face.style.setProperty('--w', w + 'px');
    /* Umdreh-Klone ohne Glanz: im 3D-Kontext würde er eine eigene Ebene (Austeilen: viele Klone zugleich, 2.10) */
    var gl = null;
    if (!back) {
      gl = doc.createElement('i');
      gl.className = 'gl';
      face.appendChild(gl);
    }
    if (back) {
      back.style.setProperty('--w', w + 'px');
      back.classList.add('jb-back');
      face.classList.add('jb-face');
      inner = doc.createElement('div');
      inner.className = 'jb-in';
      inner.appendChild(face);
      inner.appendChild(back);
    }
    jb.appendChild(inner);
    jb.style.width = w + 'px';
    jb.style.height = h + 'px';
    jb._jw = w; jb._jh = h;
    (layer || doc.getElementById('fx') || doc.body).appendChild(jb);
    new Body(jb, { d3: true, fx: true, loose: true, inner: inner, sh: sh, gl: gl });
    return jb;
  }
  function centerBox(r, bw, bh) {
    return { x: r.x + r.w / 2 - bw / 2, y: r.y + r.h / 2 - bh / 2 };
  }
  /* Flug von `from` nach `to` ({x, y, w, h, r} in Bildschirm-px; from = null: vom aktuellen Zustand).
   * Optionen (2.6): dur, arc, ease, spin, flip, land, delay, onLand(quiet), onStart, onEnd, fromScale,
   * vel {vx, vy} in px/ms (Wurf), o (Ziel-Deckkraft), keep (Knoten nach der Ruhe nicht entfernen). -> Promise */
  function fly(node, from, to, opt) {
    opt = opt || {};
    var b = node._jb || new Body(node, { d3: true, fx: true, loose: true, inner: node.querySelector('.jb-in') || null, sh: node.querySelector('.jb-sh'), gl: node.querySelector('.gl') });
    var bw = node._jw || node.offsetWidth || to.w, bh = node._jh || node.offsetHeight || to.h;
    var f = {}, t = {}, calm = reduced();
    if (from) {
      var c0 = centerBox(from, bw, bh);
      f.x = c0.x; f.y = c0.y; f.s = opt.fromScale != null ? opt.fromScale : from.w / bw; f.r = from.r || 0;
    } else { f.x = b.p.x; f.y = b.p.y; f.s = b.p.s; f.r = b.p.r; }
    var c1 = centerBox(to, bw, bh);
    t.x = c1.x; t.y = c1.y; t.s = to.w / bw; t.r = to.r || 0;
    var dist = Math.sqrt((t.x - f.x) * (t.x - f.x) + (t.y - f.y) * (t.y - f.y));
    var ex = { land: opt.land != null ? opt.land : 1 };
    f.lift = from ? 0 : b.p.lift; t.lift = 0;
    f.rx = from ? 0 : b.p.rx; t.rx = 0;
    f.ry = from ? 0 : b.p.ry; t.ry = 0;
    if (opt.o != null) { f.o = from ? (opt.fromO != null ? opt.fromO : 1) : b.p.o; t.o = opt.o; }
    else if (opt.fromO != null) { f.o = opt.fromO; t.o = 1; }
    /* still: Mitläufer in einem Strom – fester Schatten, keine eigene Ebene dafür (2.10) */
    b.shFix = opt.still ? .45 : null;
    var o2 = { delay: opt.delay || 0, onLand: opt.onLand, onStart: opt.onStart, onEnd: opt.onEnd, remove: !opt.keep };
    if (calm) {
      /* Ruhig: 150 ms gerades Gleiten; Umdrehen als Überblendung */
      o2.dur = 150; o2.ease = 'outQuad'; o2.delay = Math.min(o2.delay, 120);
      ex.land = 0;
      if (opt.flip) { f.ry = 0; if (f.o == null) { f.o = .35; t.o = 1; } }
      f.rx = t.rx = 0;
    } else {
      o2.dur = opt.dur || clamp(220 + dist * .35, 260, 460);
      var dx = t.x - f.x, dy = t.y - f.y, ux = dist > 1 ? dx / dist : 0, uy = dist > 1 ? dy / dist : 0, far = Math.min(1, dist / 220);
      var sgn = dx >= 0 ? 1 : -1;
      /* Federende: bis zu 16 px über das Ziel hinaus (höchstens 10 % der Strecke); eigene ease bleibt, wie sie ist */
      o2.ease = opt.ease || (opt.vel || dist < 6 ? 'outCubic' : springEase(clamp(16 / dist, .014, .1)));
      ex.arc = opt.arc != null ? opt.arc : Math.min(84, dist * .19);
      ex.spin = opt.spin != null ? opt.spin : sgn * (10 + Math.random() * 12);
      /* Schräglage in Flugrichtung – auch dort, wo der Aufrufer den zufälligen Drall abgeschaltet hat */
      ex.spin += (opt.lean != null ? opt.lean : 7) * ux * far;
      ex.liftArc = opt.lift != null ? opt.lift : 1;
      ex.bump = (opt.flip ? .14 : .1) * (.4 + .6 * far);
      ex.dir = sgn * far;
      if (!opt.ease && !opt.vel && dist > 40) { var an = Math.min(11, dist * .05); ex.ant = { x: ux * an, y: uy * an }; }
      /* 3D-Neigung nur für die Karte, die allein oder als letzte eines Stroms fliegt: Mitläufer (still) bleiben flach –
       * beim Austeilen wären sonst Dutzende geneigte Ebenen zugleich unterwegs (2.10) */
      if (!opt.still && CFG.tilt) { ex.tx = -uy * 15 * far; ex.ty = ux * 17 * far; }
      if (opt.flip) { ex.flip = true; f.ry = 180; t.ry = 0; ex.liftArc = Math.max(.8, ex.liftArc); }
      if (opt.vel) { ex.herm = { vx: opt.vel.vx, vy: opt.vel.vy }; ex.arc = opt.arc || 0; }
    }
    return makeTween(b, f, t, o2, ex);
  }

  /* ---------- Ziehen ----------
   * Die Karte hängt am Finger wie an einem Faden: Sie folgt mit etwas Trägheit (follow), kippt und dreht sich nach
   * dem Tempo (bis ±24°) und pendelt beim Anhalten weich aus (tilt). */
  var GRAB_S = 1.15;
  function grab(b, x, y, t) {
    takeOver(b);
    b.glLive = true; b.shFix = null;
    b.g = { ox: b.p.x - x, oy: b.p.y - y, lx: x, ly: y, lt: t, vx: 0, vy: 0, mt: clock(), mag: null, R: 0 };
    to(b, { s: GRAB_S, lift: 1 }, 'lift');
    /* Zupfen: die Karte schnappt mit einem kleinen Ruck an den Finger */
    if (!reduced()) kick(b, { s: 1.1, r: (Math.random() < .5 ? -1 : 1) * 60 });
    wake(b);
  }
  function aim(b) {
    var g = b.g, tx = g.lx + g.ox, ty = g.ly + g.oy, s = GRAB_S, r = 0, calm = reduced(), sn = 0;
    if (g.mag) {
      var M = g.mag, cx = M.x + M.w / 2, cy = M.y + M.h / 2, dx = cx - g.lx, dy = cy - g.ly, d = Math.sqrt(dx * dx + dy * dy);
      if (d < g.R) {
        var q = 1 - d / g.R, m = .35 * q * q;
        tx += dx * m; ty += dy * m;
        s = GRAB_S - (GRAB_S - 1) * Math.min(1, q * 1.6) + (M.s ? (M.s - 1) * q : 0);
        r = (M.r || 0) * Math.min(1, q * 1.4);
        /* Einrasten (M.snap): in der inneren Hälfte sitzt die Karte fast genau dort, wo sie landen wird – in
         * Feldgröße und Schräglage; außen zieht der Magnet weich (35 %). Kurzer Übergang statt Sprung (q .45–.6). */
        if (M.snap) {
          sn = clamp((q - .45) / .15, 0, 1);
          if (sn > 0) {
            var bw = b.node._jw || b.node.offsetWidth || M.w, bh = b.node._jh || b.node.offsetHeight || M.h, k = .92 * sn;
            tx += (cx - bw / 2 - tx) * k; ty += (cy - bh / 2 - ty) * k;
            s += ((M.s || 1) - s) * sn;
            r += ((M.r || 0) - r) * sn;
          }
        }
      }
    }
    /* Beim Einrasten ein kurzes „Klack“: die Karte setzt sich (Maßstab federt einmal ein) */
    var inSnap = sn >= 1;
    if (inSnap && !g.snapped && !calm) kick(b, { s: -1.6 }, 'stamp');
    g.snapped = inSnap;
    to(b, { x: tx, y: ty }, 'follow');
    to(b, { s: s }, 'lift');
    if (calm) to(b, { r: 0, rx: 0, ry: 0 }, 'tilt');
    else { var tl = 1 - .7 * sn; to(b, { r: r + clamp(g.vx * 15, -24, 24) * tl, ry: clamp(g.vx * 13, -20, 20) * tl, rx: clamp(-g.vy * 13, -18, 18) * tl }, 'tilt'); }
  }
  function move(b, x, y, t) {
    var g = b && b.g;
    if (!g) return;
    var dt = t - g.lt;
    if (dt > 0 && dt < 200) {
      var ivx = (x - g.lx) / dt, ivy = (y - g.ly) / dt;
      g.vx += .35 * (ivx - g.vx); g.vy += .35 * (ivy - g.vy);
    } else if (dt >= 200) { g.vx = 0; g.vy = 0; }
    g.lx = x; g.ly = y; g.lt = t; g.mt = clock();
    aim(b);
  }
  function magnet(b, rect, R) {
    if (!b || !b.g) return;
    b.g.mag = rect || null;
    b.g.R = rect ? (R || Math.max(90, 1.2 * rect.w)) : 0;
  }
  /* Ohne neue Bewegung klingt das Tempo ab – die Neigung geht in Ruhe auf 0 */
  function grabTick(b, now, d) {
    var g = b.g;
    if (now - g.mt > 34 && (g.vx || g.vy)) {
      var f = Math.exp(-d / .06);
      g.vx *= f; g.vy *= f;
      if (Math.abs(g.vx) < .01 && Math.abs(g.vy) < .01) { g.vx = 0; g.vy = 0; }
      aim(b);
    }
  }
  function release(b) {
    var g = b && b.g;
    if (!g) return { vx: 0, vy: 0, flick: false };
    b.g = null;
    var stale = clock() - g.mt > 90, vx = stale ? 0 : g.vx, vy = stale ? 0 : g.vy;
    return { vx: vx, vy: vy, flick: Math.sqrt(vx * vx + vy * vy) > .9 };
  }
  /* Mitläufer bei Mehrfachauswahl: folgt dem Anführer im Abstand (dx, dy), Feder trail (600 − 15 % je Platz) */
  function trail(b, leader, dx, dy, i) {
    b.lead = leader ? { b: leader, dx: dx, dy: dy, kc: [460 * Math.max(.4, 1 - .15 * (i || 0)), 26] } : null;
    if (leader) wake(b);
  }
  function stepLead(b) {
    var L = b.lead, P = L.b.p, kc = reduced() ? PRESET.calm : L.kc;
    b.t.x = P.x + L.dx; b.t.y = P.y + L.dy;
    b.t.r = P.r * .8; b.t.rx = P.rx; b.t.ry = P.ry; b.t.s = P.s; b.t.lift = P.lift;
    ['x', 'y', 'r', 'rx', 'ry', 's', 'lift'].forEach(function (ch) { b.k[ch] = kc[0]; b.c[ch] = kc[1]; b.on[ch] = true; });
  }

  /* ---------- Fertige Bausteine ---------- */
  /* Ungültig: kurzes Wackeln und roter Rand (Ruhig: nur der Rand, 200 ms) */
  function flash(node) {
    if (!node || !node.classList) return;
    clearTimeout(node._jbad);
    node.classList.add('jbad');
    node._jbad = setTimeout(function () { node.classList.remove('jbad'); }, reduced() ? 200 : 140);
  }
  function wobble(node) {
    if (!node) return;
    flash(node);
    if (reduced()) return;
    var b = body(node), dir = Math.random() < .5 ? -1 : 1;
    kick(b, { r: 220 * dir, x: -300 * dir }, 'wobble');
  }
  /* Tischwackeln: höchstens 6 px, ≈ 180 ms, vier abklingende Ausschläge. Der Knoten wird dafür ein Effekt-Körper:
   * solange er wackelt, eigene Ebene (translate3d, will-change) – sonst würde die ganze Fläche je Bild neu gemalt. */
  function shake(node, px) {
    if (!node || reduced()) return;
    var b = body(node, null, { fx: true });
    kick(b, { x: (Math.random() < .5 ? -1 : 1) * Math.min(6, px || 4) * 70 }, 'shake');
  }
  /* Hand neu ordnen: je Knoten Ziel {x, y, r} per Feder hand (schwingt sichtbar über), 18 ms Versatz vom Loch nach außen */
  function reflow(nodes, tfs, gap) {
    var calm = reduced();
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i], tf = tfs[i], b = n._jb;
      if (!b) { b = new Body(n, {}); b._rf = tf; set(b, tf); continue; }
      b._rf = tf;                     // ein noch wartender älterer Versatz-Timer gilt nicht mehr
      if (b.t.x === tf.x && b.t.y === tf.y && b.t.r === tf.r && !b.on.x && !b.on.y && !b.on.r) {
        if (b.p.x === tf.x && b.p.y === tf.y && b.p.r === tf.r) continue;
      }
      var dl = gap == null || gap < 0 || calm ? 0 : Math.min(200, Math.abs(i - gap) * 18);
      if (dl) later(dl, aimFn(b, tf)); else to(b, { x: tf.x, y: tf.y, r: tf.r }, 'hand');
    }
  }
  function aimFn(b, tf) { return function () { if (b._rf === tf) to(b, { x: tf.x, y: tf.y, r: tf.r }, 'hand'); }; }

  /* ---------- Zeit: warten, später, beschleunigen, alles beenden ---------- */
  function wait(ms) {
    if (instant || !(ms > 0)) return Promise.resolve();
    return new Promise(function (res) { waits.push({ left: ms, res: res }); start(); });
  }
  function later(ms, fn) {
    timers.push({ at: clock() + ms, fn: fn });
    start();
  }
  function hurry(f) {
    f = f || 1;
    if (f > speed) speed = f;
  }
  /* Tempo zurück auf 1 (z. B. wenn eine eigene Aktion beginnt, nachdem ein Tipp oder ein Stau beschleunigt hat) */
  function relax() { speed = 1; }
  function finishBody(b) {
    if (!b) return;
    if (b.g) return;                  // unter dem Finger: nicht wegreißen
    if (b.lead && b.lead.b.g) return; // Mitläufer einer gezogenen Karte: folgt weiter dem Finger
    if (b.tw) land(b, b.tw, true);
    b.lead = null;
    for (var i = 0; i < CH.length; i++) {
      var ch = CH[i];
      b.p[ch] = b.t[ch]; b.v[ch] = 0; b.on[ch] = false; b.hold[ch] = 0;
    }
    write(b, true);
    if (b.awake) sleep(b);
    else runAfter(b);
  }
  function finishAll() {
    instant = true;
    setTimeout(function () { instant = false; }, 0);
    var tl = timers; timers = [];
    tl.forEach(function (t) { try { t.fn(); } catch (e) { console.error(e); } });
    var wl = waits; waits = [];
    wl.forEach(function (w) { w.res(); });
    var list = awake.slice();
    for (var i = 0; i < list.length; i++) if (!list[i].deco) finishBody(list[i]);
  }
  function setInstant(on) { instant = !!on; }
  function busy() {
    if (waits.length) return true;
    for (var i = 0; i < awake.length; i++) {
      var b = awake[i];
      if (!b.deco && (b.tw || (b.fx && !b.g))) return true;
    }
    return false;
  }
  function stats(reset) {
    var o = { frames: st.frames, avgDt: st.frames ? r2(st.sum / st.frames) : 0, slow: st.slow, max: r2(st.max), bodies: awake.length };
    if (reset) st = { frames: 0, sum: 0, slow: 0, max: 0 };
    return o;
  }

  /* ---------- Schleife ---------- */
  function sleep(b) {
    b.awake = false;
    var i = awake.indexOf(b);
    if (i >= 0) awake.splice(i, 1);
    if (b.wc) { b.node.style.willChange = ''; b.wc = false; }
    b.glLive = false;
    write(b, true);
    var cbs = b.rest;
    b.rest = [];
    cbs.forEach(function (f) { try { f(); } catch (e) { console.error(e); } });
    runAfter(b);
  }
  function runAfter(b) {
    var a = b.after;
    b.after = null;
    if (a) a();
  }
  function frame() {
    var now = clock(), raw = now - last;
    last = now;
    if (raw > 0) { st.frames++; st.sum += raw; if (raw > 20) st.slow++; if (raw > st.max) st.max = raw; }
    var d = Math.min(raw, 1000 / 30) / 1000, df = d * speed, i;
    if (timers.length) {
      var due = [], keep = [];
      for (i = 0; i < timers.length; i++) (timers[i].at <= now ? due : keep).push(timers[i]);
      timers = keep;
      due.forEach(function (t) { try { t.fn(); } catch (e) { console.error(e); } });
    }
    if (waits.length) {
      var wl = waits, done = [];
      waits = [];
      for (i = 0; i < wl.length; i++) { wl[i].left -= df * 1000; (wl[i].left <= 0 ? done : waits).push(wl[i]); }
      done.forEach(function (w) { w.res(); });
    }
    var list = awake.slice(), tw = 0;
    for (i = 0; i < list.length; i++) {
      var b = list[i];
      if (!b.awake) continue;
      var dd = b.fx && !b.deco && !b.g && !b.lead ? df : d, act = false;
      if (b.tw) stepTween(b, dd);
      if (b.g) { grabTick(b, now, d); act = true; }
      if (b.lead) { stepLead(b); act = true; }
      if (stepSprings(b, dd)) act = true;
      if (b.tw) { act = true; if (!b.deco) tw++; }
      if (act) write(b, false);
      else sleep(b);
    }
    if (!tw && !waits.length) speed = 1;
    if (awake.length || waits.length || timers.length) rAF(frame);
    else running = false;
  }

  /* Hintergrund-Tab: alles sofort fertig (sonst holt die Schleife später alles auf einmal nach) */
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'hidden') finishAll(); });

  return {
    PRESET: PRESET, cfg: CFG,
    body: body, to: to, kick: kick, set: set, on: onRest,
    fly: fly, tween: tween, card: card,
    grab: grab, move: move, magnet: magnet, release: release, trail: trail,
    wobble: wobble, flash: flash, shake: shake, reflow: reflow,
    wait: wait, later: later, hurry: hurry, relax: relax, finish: finishBody, finishAll: finishAll, instant: setInstant, busy: busy,
    reduced: reduced, setCalm: setCalm, calm: function () { return calmPref; },
    stats: stats
  };
})();
