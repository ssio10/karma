/* fx-moments – die großen Momente am Tisch (Vorbild Balatro: jeder Moment hat Gewicht und Timing):
 *   1. FXSnd      kurze Zusatztöne aus WebAudio (Wusch, dumpfer Schlag, Glitzern, Serien-Töne, Fanfare, Absturz). Sie liegen
 *                 ÜBER den Tönen des Spiels (KarmaApp.Snd), halten sich an dessen Lautstärke, Effekt-Regler und Stummschalter
 *                 und entstehen erst nach der ersten Berührung.
 *   2. Zugwechsel Lichtkegel schwenkt zum Spieler, der dran ist · sein Platz bekommt einen pulsierenden Ring · bin ich dran:
 *                 Band „DU BIST DRAN“ schlägt ein (genau auf den Glockenton), der Bildschirmrand glüht, solange ich dran bin.
 *   3. Finale     Sieg: Hit-Stop, Lichtblitz, Strahlenkranz, großes Wort mit Wucht, Karten-Fontäne, Plätze poppen einzeln
 *                 mit steigender Tonleiter. Niederlage: die Welt verliert die Farbe, das Wort fällt schwer herab und sinkt weg,
 *                 Plätze kommen mit dumpfem Klopfen. Dazwischen (mittlerer Platz, Unentschieden): kleiner Auftritt.
 * Alles hängt von außen am Spiel (FX-Ereignisse, MutationObserver) – Regeln und Tisch-Code bleiben unberührt.
 * Bei FX.power() === 0 (Effekte aus oder Ruhig-Modus) passiert nichts. */
(function () {
  'use strict';
  var win = window, doc = document, root = doc.documentElement, FX = win.FX;
  if (!FX || !doc.body) return;
  var rand = FX.rand, pick = FX.pick, clamp = FX.clamp;
  function P() { return FX.power(); }
  function now() { return win.performance.now(); }
  function $(id) { return doc.getElementById(id); }
  function mk(tag, cls) { var n = doc.createElement(tag); if (cls) n.className = cls; return n; }
  function drop(n) { if (n && n.parentNode) n.parentNode.removeChild(n); }
  function safe(fn) { return function () { try { return fn.apply(this, arguments); } catch (e) { console.error(e); } }; }
  function I() { return win.FXImpact || null; }
  function kit() { var i = I(); return i ? i.kit : null; }
  function view() { var s = FX.snap(); return s && s.view ? s.view : null; }
  function accCss(a) { var c = FX.accent(); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (a == null ? 1 : a) + ')'; }
  function rectOf(n) { try { var r = n.getBoundingClientRect(); return r.width && r.height ? r : null; } catch (e) { return null; } }

  /* ================= 1. Zusatztöne ================= */
  var FXSnd = (function () {
    var AC = win.AudioContext || win.webkitAudioContext, ctx = null, out = null, nbuf = null;
    /* Lautstärke des Spiels: Gesamt (quadratisch wie dort) mal Effekt-Regler; stumm = 0 */
    function master() {
      var S = win.KarmaApp && win.KarmaApp.Snd;
      if (!S) return 0;
      try {
        if (S.muted()) return 0;
        var v = S.vol(), g = S.groupVol('fx');
        if (g == null) g = .8;
        return v * v * g * g;
      } catch (e) { return 0; }
    }
    /* Nur aus einer Nutzer-Geste heraus: Kontext anlegen bzw. wecken (Safari gibt vorher keinen Ton) */
    function unlock() {
      if (!AC) return;
      try {
        if (!ctx) {
          if (!P() || !master()) return;      /* ohne Effekte oder stumm: gar nicht erst anlegen */
          ctx = new AC();
          out = ctx.createGain();
          out.gain.value = 0;
          var comp = ctx.createDynamicsCompressor ? ctx.createDynamicsCompressor() : null;
          if (comp) { comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = .003; comp.release.value = .2; out.connect(comp); comp.connect(ctx.destination); }
          else out.connect(ctx.destination);
        }
        if (ctx.state !== 'running' && ctx.resume) ctx.resume();
      } catch (e) { ctx = null; }
    }
    ['pointerdown', 'touchend', 'keydown'].forEach(function (ev) { doc.addEventListener(ev, unlock, true); });
    /* Startzeit des Tons – oder 0, wenn gerade nichts klingen darf */
    function t0() {
      if (!ctx || ctx.state !== 'running' || doc.visibilityState === 'hidden' || !P()) return 0;
      var m = master();
      if (!m) return 0;
      out.gain.value = m;
      return ctx.currentTime + .008;
    }
    function noise() {
      if (!nbuf) {
        var n = Math.floor(ctx.sampleRate), d;
        nbuf = ctx.createBuffer(1, n, ctx.sampleRate);
        d = nbuf.getChannelData(0);
        for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      }
      return nbuf;
    }
    function hiss(t, dur, type, f0, f1, q, peak, attack) {
      var src = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = noise(); src.loop = true;
      flt.type = type; flt.Q.value = q;
      flt.frequency.setValueAtTime(f0, t);
      if (f1 !== f0) flt.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + (attack || .005));
      g.gain.exponentialRampToValueAtTime(.0001, t + dur);
      src.connect(flt); flt.connect(g); g.connect(out);
      src.start(t, Math.random() * .5); src.stop(t + dur + .03);
    }
    function tone(t, dur, type, f0, f1, peak, attack) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, t);
      if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + (attack || .008));
      g.gain.exponentialRampToValueAtTime(.0001, t + dur);
      o.connect(g); g.connect(out);
      o.start(t); o.stop(t + dur + .03);
    }
    function bell(t, f, dur, peak) { tone(t, dur, 'sine', f, f, peak); tone(t, dur * .5, 'sine', f * 2.01, f * 2.01, peak * .22); }
    /* Dur-Pentatonik ab C5 – Serien und Platzierungen steigen darauf */
    var PENT = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    function step(n) { return 523.25 * Math.pow(2, PENT[Math.min(PENT.length - 1, Math.max(0, n))] / 12); }
    function play(fn) { return function (a, b) { var t = t0(); if (!t) return; try { fn(t, a, b); } catch (e) {} }; }
    return {
      unlock: unlock,
      ready: function () { return !!t0(); },
      /* Luftzug (Band fliegt ein, Schieben) */
      whoosh: play(function (t, k) { k = k || 1; hiss(t, .24, 'bandpass', 500, 3200, 1.1, .22 * k, .09); }),
      swish: play(function (t, k) { k = k || 1; hiss(t, .2, 'bandpass', 900, 3800, 1.6, .2 * k, .05); hiss(t + .08, .16, 'highpass', 5000, 7000, 1, .07 * k, .04); }),
      /* dumpfer Schlag unter einer schweren Landung */
      thud: play(function (t, k) { k = k || .5; tone(t, .17, 'sine', 125, 42, .85 * k, .004); hiss(t, .06, 'lowpass', 700, 160, .7, .4 * k, .003); }),
      /* großer Einschlag (Verbrennen, Sieg-Wort) */
      boom: play(function (t, k) { k = k || 1; tone(t, .75, 'sine', 96, 30, .95 * k, .004); tone(t, .3, 'triangle', 180, 50, .3 * k, .004); hiss(t, .5, 'lowpass', 500, 70, .6, .55 * k, .004); }),
      /* helles Aufblitzen (Sonderkarte, Trumpf) */
      glint: play(function (t, k) { k = k || 1; [2093, 3136, 4186].forEach(function (f, i) { tone(t + i * .028, .26, 'sine', f, f, .075 * k); }); }),
      glitter: play(function (t, n) { n = n || 6; for (var i = 0; i < n; i++) { var f = 2600 + Math.random() * 3400; tone(t + i * .045 + Math.random() * .03, .14, 'sine', f, f, .055); } }),
      /* 7: Ton fällt ab */
      drop: play(function (t, k) { k = k || 1; tone(t, .26, 'sine', 560, 120, .3 * k); tone(t + .02, .2, 'triangle', 280, 60, .2 * k); }),
      /* Serie: n-ter Schlag, die Leiter hinauf */
      combo: play(function (t, n) { var f = step(n); tone(t, .13, 'triangle', f, f, .17); tone(t, .09, 'sine', f * 2, f * 2, .06); }),
      /* „Du bist dran“: Wusch und ein kurzer Einschlag */
      turn: play(function (t, k) { k = k || 1; hiss(t, .16, 'bandpass', 700, 3600, 1.2, .2 * k, .07); tone(t + .13, .12, 'sine', 150, 60, .45 * k, .004); hiss(t + .13, .04, 'highpass', 3500, 3500, 1, .14 * k, .002); }),
      /* Lichtkegel kommt bei einem Gegner an: leises Tippen */
      seat: play(function (t) { tone(t, .06, 'sine', 880, 660, .08); }),
      /* Platz n poppt auf: Sieg hell die Leiter hoch, Niederlage dumpfes Klopfen abwärts */
      row: play(function (t, n, dull) {
        if (dull) { tone(t, .12, 'sine', Math.max(70, 190 - n * 22), 60, .5, .004); hiss(t, .04, 'lowpass', 900, 300, .7, .2, .003); }
        else { bell(t, step(n + 2), .32, .16); hiss(t, .03, 'highpass', 5000, 5000, 1, .05, .002); }
      }),
      /* Sieg: Anlauf (Rauschen schwillt an), Einschlag, Akkord mit Glitzern */
      fanfare: play(function (t) {
        hiss(t, .2, 'bandpass', 400, 5000, .9, .26, .18);
        var s = t + .19;
        tone(s, .8, 'sine', 98, 32, .9, .004); hiss(s, .45, 'lowpass', 600, 80, .6, .5, .004);
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach(function (f, i) { bell(s + .02 + i * .055, f, 1.3 - i * .1, .13); });
        for (var i = 0; i < 9; i++) { var f = 2800 + Math.random() * 3600; tone(s + .15 + i * .06 + Math.random() * .04, .16, 'sine', f, f, .045); }
      }),
      /* Niederlage: schwerer Aufschlag, Ton sackt ab */
      defeat: play(function (t) {
        var s = t + .27;
        hiss(t, .26, 'lowpass', 1800, 300, .7, .16, .2);
        tone(s, 1.1, 'sine', 82, 30, .95, .004); hiss(s, .35, 'lowpass', 420, 70, .6, .6, .004);
        tone(s + .05, 1.3, 'sawtooth', 110, 48, .07, .05); tone(s + .05, 1.3, 'sawtooth', 112.5, 49, .06, .05);
      }),
      /* mittlerer Platz / Unentschieden: zwei ruhige Töne */
      settle: play(function (t) { bell(t + .18, 523.25, .5, .16); bell(t + .3, 392, .7, .14); tone(t + .18, .14, 'sine', 130, 55, .4, .004); })
    };
  })();
  win.FXSnd = FXSnd;

  /* ================= Schichten ================= */
  var layer = null, topLayer = null, edge = null;
  function lay() {
    if (!layer) { layer = mk('div'); layer.id = 'fxmLayer'; layer.setAttribute('aria-hidden', 'true'); doc.body.appendChild(layer); }
    return layer;
  }
  function top() {
    if (!topLayer) { topLayer = mk('div'); topLayer.id = 'fxmTop'; topLayer.setAttribute('aria-hidden', 'true'); doc.body.appendChild(topLayer); }
    return topLayer;
  }
  function edgeNode() {
    if (!edge) { edge = mk('div'); edge.id = 'fxmEdge'; edge.setAttribute('aria-hidden', 'true'); doc.body.appendChild(edge); }
    return edge;
  }

  /* ================= 2. Zugwechsel ================= */
  var G = {
    game: { sec: 'game', bar: 'turn', hand: 'handScroll', mine: 'mine', seat: '.opp.turn', all: '.opp', over: 'over', boxes: ['oppTop', 'oppL', 'oppR'] },
    durak: { sec: 'durak', bar: 'dkTurn', hand: 'dkHandScroll', mine: 'dkMine', seat: '.dkc.wait', all: '.dkc', over: 'dkOver', boxes: ['dkTop', 'dkL', 'dkR'] },
    naurang: { sec: 'naurang', bar: 'nrTurn', hand: 'nrHandScroll', mine: 'nrMine', seat: '.dkc.turn', all: '.dkc', over: 'nrOver', boxes: ['nrTop', 'nrL', 'nrR'] }
  };
  /* Der Bildschirm heißt bei allen drei Spielen „game“ – welcher Tisch offen ist, sagt das laufende Spiel */
  function curG() {
    if (FX.screen() !== 'game') return null;
    var g = FX.game();
    return g === 'durak' ? G.durak : g === 'naurang' ? G.naurang : g ? G.game : null;
  }
  var turnKey = null, lastPt = null, halos = [], dirty = false, quietUntil = 0, lastBanner = -1e9, bannerNode = null, chimeAt = -1e9;
  function seatCore(n) { return n.querySelector('.dkc-av') || n; }
  function clearHalos() { for (var i = 0; i < halos.length; i++) drop(halos[i]); halos.length = 0; }
  function setHalos(seats) {
    var i, r, h;
    while (halos.length > seats.length) drop(halos.pop());
    for (i = 0; i < seats.length; i++) {
      r = rectOf(seatCore(seats[i]));
      if (!r) { if (halos[i]) halos[i].style.display = 'none'; continue; }
      h = halos[i];
      if (!h) { h = halos[i] = mk('i', 'fxm-halo'); lay().appendChild(h); }
      h.style.display = '';
      h.style.left = (r.left - 3).toFixed(1) + 'px'; h.style.top = (r.top - 3).toFixed(1) + 'px';
      h.style.width = (r.width + 6).toFixed(1) + 'px'; h.style.height = (r.height + 6).toFixed(1) + 'px';
      h.style.borderRadius = Math.abs(r.width - r.height) < 8 ? '50%' : '14px';
    }
  }
  function clearTurn() {
    turnKey = null; lastPt = null;
    win.clearTimeout(bannerT); bannerT = 0;
    clearHalos();
    if (edge) edge.classList.remove('on');
  }
  /* Lichtkegel: weicher Schein wandert vom letzten Platz zum neuen und verglüht dort */
  function beam(a, b, mine) {
    if (!win.Element || !Element.prototype.animate) return;
    var n = mk('i', 'fxm-beam' + (mine ? ' me' : '')), S = mine ? 300 : 210;
    if (!a) a = { x: b.x, y: b.y + (mine ? -90 : 60) };
    n.style.width = n.style.height = S + 'px';
    n.style.left = (-S / 2) + 'px'; n.style.top = (-S / 2) + 'px';
    lay().appendChild(n);
    var d = Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y)), dur = clamp(260 + d * .45, 300, 520);
    function tr(p, s) { return 'translate3d(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px,0) scale(' + s + ')'; }
    var an = n.animate([
      { transform: tr(a, .5), opacity: 0 },
      { transform: tr({ x: a.x + (b.x - a.x) * .25, y: a.y + (b.y - a.y) * .25 }, .9), opacity: 1, offset: .2 },
      { transform: tr(b, 1.12), opacity: 1, offset: .62 },
      { transform: tr(b, 1.6), opacity: 0 }
    ], { duration: dur + 420, easing: 'cubic-bezier(.3,.9,.3,1)', fill: 'both' });
    an.onfinish = an.oncancel = function () { drop(n); };
    return dur * .62 + 20;
  }
  function arrive(p, mine) {
    if (!P()) return;
    var k = kit(), col = accCss(1);
    FX.ring(p.x, p.y, { r0: 14, r1: mine ? 150 : 58, life: mine ? .6 : .5, color: col, alpha: mine ? .5 : .7, width: mine ? 4 : 2.5, add: !(k && k.light()) });
    if (mine) {
      FX.ring(p.x, p.y, { r0: 10, r1: 90, life: .45, color: col, alpha: .5, width: 2.5, delay: .1, add: !(k && k.light()) });
      /* Funken laufen flach über die Hand nach beiden Seiten */
      var o = { n: 12, colors: k ? k.sparkCols(.3) : [col, '#fff'], shape: 'spark', speed: [200, 620], life: [.3, .65], size: [1.5, 3], g: 200, drag: .08, add: !(k && k.light()), spread: 26 };
      o.angle = 184; FX.burst(p.x, p.y, o);
      o.angle = -4; FX.burst(p.x, p.y, o);
      if (k) k.stars(p.x, p.y, 8, { jitter: 70, speed: [40, 190], g: -40 });
    } else {
      FX.burst(p.x, p.y, { n: 8, colors: k ? k.sparkCols(.1) : [col, '#fff'], shape: 'dot', speed: [80, 220], life: [.3, .6], size: [1.5, 3], size2: 0, g: 220, add: !(k && k.light()) });
      FXSnd.seat();
    }
  }
  /* Band „DU BIST DRAN“: schlägt knapp über der eigenen Hand ein, hält einen Moment und taucht in die Hand ab.
   * strong = voller Auftritt (nach längerer Pause), sonst die kurze, kleinere Fassung. */
  function banner(g, text, strong) {
    if (!P()) return;
    var t = now();
    if (t - lastBanner < 700) return;
    lastBanner = t;
    var mr = rectOf($(g.mine)), W = win.innerWidth, H = win.innerHeight;
    var y = mr ? clamp(mr.top - 40, 110, H - 150) : H * .55;
    drop(bannerNode);
    var w = bannerNode = mk('div', 'fxm-turn' + (strong ? ' strong' : ''));
    w.style.top = y.toFixed(0) + 'px';
    var b = mk('b', 'fxm-turn-b'), s = mk('span', 'fxm-turn-t');
    s.textContent = text;
    b.appendChild(s); b.appendChild(mk('i', 'fxm-turn-s'));
    w.appendChild(mk('i', 'fxm-turn-l')); w.appendChild(b); w.appendChild(mk('i', 'fxm-turn-r'));
    lay().appendChild(w);
    win.setTimeout(function () { drop(w); if (bannerNode === w) bannerNode = null; }, strong ? 1250 : 900);
    /* Ton nur, wenn das Spiel nicht ohnehin gerade seine Glocke schlägt – sonst nur der leise Luftzug davor */
    FXSnd.turn(t - chimeAt < 200 ? .55 : strong ? 1 : .7);
    var I0 = I();
    win.setTimeout(safe(function () {
      if (!P() || !w.parentNode) return;
      var r = rectOf(b), k = kit();
      if (!r) return;
      var cy = r.top + r.height / 2, o = { n: strong ? 12 : 7, colors: k ? k.sparkCols(.35) : ['#fff', accCss(1)], shape: 'spark', speed: [160, strong ? 520 : 380], life: [.3, .6], size: [1.5, 3], g: 420, drag: .1, add: !(k && k.light()), spread: 110 };
      o.angle = 180; FX.burst(r.left + 4, cy, o);
      o.angle = 0; FX.burst(r.right - 4, cy, o);
      if (k) k.dust({ x: r.left, y: r.top, w: r.width, h: r.height }, strong ? 8 : 4, 1);
      if (I0) { I0.punch(strong ? .012 : .006, strong ? 40 : 0); if (strong) I0.trauma(.14); }
    }), 130);
  }
  function scan() {
    dirty = false;
    var g = curG();
    if (!P() || !g) { clearTurn(); return; }
    var sec = $(g.sec), bar = $(g.bar), ov = $(g.over);
    if (!sec || !bar || (ov && ov.classList.contains('open'))) { clearTurn(); return; }
    var mine = bar.classList.contains('me'), seats = mine ? [] : sec.querySelectorAll(g.seat), key = '', i;
    if (mine) key = 'me';
    else if (seats.length) {
      var all = sec.querySelectorAll(g.all);
      for (i = 0; i < seats.length; i++) key += (key ? ',' : 's') + Array.prototype.indexOf.call(all, seats[i]);
    }
    edgeNode().classList.toggle('on', mine);
    setHalos(seats);
    if (key === turnKey) return;
    var was = turnKey, calm = now() < quietUntil;
    turnKey = key;
    if (!key) return;
    var p = null, r;
    if (mine) { r = rectOf($(g.hand)); if (r) p = { x: r.left + r.width / 2, y: r.top + Math.min(r.height * .5, 54) }; }
    else { r = rectOf(seatCore(seats[0])); if (r) p = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
    if (!p) return;
    var from = lastPt;
    lastPt = p;
    if (calm && !mine) return;
    /* nur ein weiterer Angreifer kam dazu (Durak): kein neuer Schwenk */
    if (!mine && was && was !== 'me' && key.indexOf(was) === 0) return;
    var wait = P() > 1 || mine ? beam(from, p, mine) : 0;
    win.setTimeout(safe(function () { if (turnKey === key) arrive(p, mine); }), wait || 0);
    if (mine) {
      /* Das Band wartet einen Wimpernschlag auf die Glocke des Spiels (kurz nach dem Austeilen länger), damit beide
       * zusammen einschlagen; bleibt sie aus (Klang „Aus“, Naurang im schnellen Wechsel), kommt es von selbst. */
      win.clearTimeout(bannerT);
      bannerT = win.setTimeout(safe(fireBanner), now() < dealUntil ? 3200 : 280);
      if (now() - chimeAt < 120) fireBanner();
    }
  }
  var bannerT = 0, dealUntil = 0;
  function fireBanner() {
    win.clearTimeout(bannerT); bannerT = 0;
    var g = curG(), bar = g && $(g.bar);
    if (!P() || turnKey !== 'me' || !bar || !bar.classList.contains('me')) return;
    banner(g, bar.classList.contains('def') ? 'Verteidige!' : 'Du bist dran', now() - lastBanner > 7000);
  }
  function queue() { if (!dirty) { dirty = true; win.requestAnimationFrame(safe(scan)); } }
  function watchTurn() {
    if (!win.MutationObserver) return;
    var mo = new MutationObserver(queue), k, g, n, i;
    for (k in G) {
      g = G[k];
      n = $(g.bar);
      if (n) mo.observe(n, { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true });
      for (i = 0; i < g.boxes.length; i++) { n = $(g.boxes[i]); if (n) mo.observe(n, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true }); }
      n = $(g.over);
      if (n) mo.observe(n, { attributes: true, attributeFilter: ['class'] });
    }
    win.addEventListener('resize', queue);
  }
  /* Der Glockenton des Spiels („Du bist dran“) ist der Takt: Das Spiel schlägt ihn zusammen mit der Vibration ‚turn‘
   * (Snd.turn() selbst läuft am FX-Kern vorbei) – kommt sie, startet das Band im selben Augenblick. */
  FX.on('hap', function (d) {
    if (d.kind !== 'turn') return;
    chimeAt = now();
    if (!curG()) return;
    dirty = true; safe(scan)();
    if (bannerT) fireBanner();
  });
  FX.on('snd', function (d) { if (d.name === 'glocke' && d.o && d.o.group === 'turn') chimeAt = now(); });
  FX.on('screen', function () { win.clearTimeout(bannerT); bannerT = 0; dealUntil = now() + 4000; clearTurn(); quietUntil = now() + 900; lastBanner = -1e9; drop(bannerNode); bannerNode = null; stopFinale(); queue(); });

  /* ================= 3. Finale: Sieg, Niederlage, dazwischen ================= */
  var fin = null;      /* laufende Inszenierung: { node, kind, timers[], nodes[], stop } */
  function stopFinale() {
    var f = fin;
    if (!f) return;
    fin = null;
    f.stop = true;
    f.timers.forEach(function (t) { win.clearTimeout(t); });
    f.nodes.forEach(drop);
    if (f.node) { f.node.removeAttribute('data-fxm'); }
  }
  function at(f, ms, fn) { f.timers.push(win.setTimeout(safe(function () { if (!f.stop && P()) fn(); }), ms)); }
  function outcome() {
    var v = view(), g = FX.game();
    if (!v || v.phase !== 'over') return null;
    var me = v.you;
    if (v.draw || (v.deadlock && v.winner == null)) return { kind: 'mid', word: 'Unentschieden' };
    if (g === 'durak') {
      if (v.loser == null) return { kind: 'mid', word: 'Unentschieden' };
      if (v.loser === me) return { kind: 'lose', word: 'Verloren' };
      var pl = v.players && v.players[me] ? v.players[me].place : 0;
      return { kind: 'win', word: pl === 1 ? 'Sieg!' : 'Geschafft!' };
    }
    if (v.winner === me) return { kind: 'win', word: 'Sieg!' };
    if (g === 'naurang') return v.winner == null ? { kind: 'mid', word: 'Runde vorbei' } : { kind: 'lose', word: 'Verloren' };
    if (v.loser === me) return { kind: 'lose', word: 'Verloren' };
    var i = v.finished ? v.finished.indexOf(me) : -1;
    return { kind: 'mid', word: i >= 0 ? (i + 1) + '. Platz' : 'Runde vorbei' };
  }
  function bigWord(f, text, kind, y) {
    var W = win.innerWidth, n = mk('div', 'fxm-word ' + kind), s = mk('span', 'fxm-word-t');
    var fs = Math.min(W > 900 ? 150 : 104, W * .88 / (Math.max(4, text.length) * (kind === 'lose' ? .7 : .6)));
    s.textContent = text;
    n.style.top = y.toFixed(0) + 'px';
    n.style.setProperty('--fxm-fs', fs.toFixed(0) + 'px');
    n.appendChild(s);
    top().appendChild(n);
    f.nodes.push(n);
    return n;
  }
  /* Plätze poppen einzeln: Verzögerung je Zeile setzen (CSS in fx-moments.css nimmt sie auf), dazu Ring, Funken, Ton */
  function rows(f, base, stepMs, dull) {
    var l = f.node.querySelectorAll('.rank.drop-in, .dk-place.drop-in'), i;
    for (i = 0; i < l.length; i++) (function (r, i) {
      r.style.animationDelay = (base + i * stepMs) + 'ms';
      at(f, base + i * stepMs + 90, function () {
        var q = rectOf(r), k = kit();
        if (!q || !r.isConnected) return;
        var x = q.left + Math.min(22, q.width * .12), y = q.top + q.height / 2, first = i === 0 && !dull;
        FXSnd.row(i, dull);
        if (dull) { if (k) k.dust({ x: q.left, y: q.top, w: q.width, h: q.height }, 4, .6); return; }
        FX.ring(x, y, { r0: 6, r1: first ? 70 : 38, life: .42, color: accCss(1), alpha: .65, width: first ? 3.5 : 2.2, add: !(k && k.light()) });
        if (k) k.stars(x, y, first ? 9 : 4, { jitter: 10, speed: [50, first ? 260 : 170] });
        if (k && first) k.edgeBurst({ x: q.left, y: q.top, w: q.width, h: q.height }, 14, { colors: k.sparkCols(.5), speed: [90, 300], life: [.3, .6], size: [1.5, 3] });
      });
    })(l[i], i);
    return l.length;
  }
  /* Karten-Fontäne: Karten schießen von unten hoch, trudeln und fallen wieder aus dem Bild (nur transform) */
  var SUITS = ['H', 'S', 'D', 'C'];
  function cascade(f, n) {
    var W = win.innerWidth, H = win.innerHeight, wide = W > 900, cards = [], i, L = lay(), k = Math.min(1.25, Math.max(.8, H / 844));
    for (i = 0; i < n; i++) {
      var su = SUITS[i % 4], c = mk('i', 'fxm-card' + (su === 'H' || su === 'D' ? ' red' : ''));
      c.innerHTML = '<svg viewBox="0 0 24 24"><use href="#s-' + su + '"/></svg>';
      c.style.opacity = '0';
      L.appendChild(c);
      f.nodes.push(c);
      var side = i % 2 ? 1 : -1, a = (-90 + side * rand(4, wide ? 38 : 24)) * Math.PI / 180, v = rand(1150, 1650) * k;
      cards.push({ n: c, x: W / 2 + side * rand(10, wide ? 160 : 50), y: H + 50, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rand(-30, 30), vr: rand(-420, 420), ry: rand(0, 360), vy3: rand(180, 520) * (Math.random() < .5 ? -1 : 1), d: i * (wide ? .045 : .06) + rand(0, .03), on: false });
    }
    FX.tick(function (dt) {
      if (f.stop || !P()) return false;
      var live = 0, j, q;
      for (j = 0; j < cards.length; j++) {
        q = cards[j];
        if (q.done) continue;
        live++;
        if (q.d > 0) { q.d -= dt; continue; }
        if (!q.on) { q.on = true; q.n.style.opacity = '1'; }
        q.vy += 2100 * k * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.r += q.vr * dt; q.ry += q.vy3 * dt;
        if (q.y > H + 90 && q.vy > 0) { q.done = true; drop(q.n); continue; }
        q.n.style.transform = 'translate3d(' + q.x.toFixed(1) + 'px,' + q.y.toFixed(1) + 'px,0) rotate(' + q.r.toFixed(1) + 'deg) rotateY(' + q.ry.toFixed(0) + 'deg)';
      }
      if (!live) return false;
    });
  }
  function finale(node, o) {
    stopFinale();
    var f = fin = { node: node, kind: o.kind, timers: [], nodes: [], stop: false };
    var W = win.innerWidth, H = win.innerHeight, y = Math.max(118, H * (H > W ? .25 : .2)), k = kit(), I0 = I(), full = P() > 1, light = !!(k && k.light());
    node.setAttribute('data-fxm', o.kind);
    if (o.kind === 'win') {
      /* 0 ms Anlauf (Hit-Stop, Blitz) · 190 ms Einschlag des Worts · danach Fontäne, Plätze einzeln, Wort fliegt weg */
      FXSnd.fanfare();
      var fl = mk('i', 'fxm-flash'); top().appendChild(fl); f.nodes.push(fl);
      if (full && !FX.lite()) { var ry = mk('i', 'fxm-rays'); ry.style.top = y.toFixed(0) + 'px'; top().appendChild(ry); f.nodes.push(ry); }
      if (I0) I0.punch(.03, 110);
      var w = bigWord(f, o.word, 'win', y);
      at(f, 190, function () {
        var c = { x: W / 2, y: y }, col = accCss(1);
        FX.ring(c.x, c.y, { r0: 30, r1: Math.max(W, H) * .62, life: .7, color: col, alpha: .7, width: 8, add: !light });
        FX.ring(c.x, c.y, { r0: 20, r1: Math.min(W, 700) * .5, life: .5, color: '#fff', alpha: light ? .3 : .6, width: 4, delay: .08, add: !light });
        FX.burst(c.x, c.y, { n: 44, shape: 'spark', colors: k ? k.sparkCols(.5) : [col, '#fff'], speed: [300, 950], life: [.4, .9], size: [1.6, 3.4], g: 380, drag: .12, add: !light, jitter: 40 });
        if (k) k.stars(c.x, c.y, 18, { jitter: Math.min(W * .35, 240), speed: [80, 360], life: [.7, 1.3], size: [4, 9] });
        if (I0) { I0.trauma(.5); I0.jolt(0, 8, 60); I0.punch(.016); }
      });
      at(f, 320, function () { cascade(f, full ? (W > 900 ? 30 : 20) : 10); });
      var n = rows(f, 1150, 150, false);
      at(f, 1500, function () { w.classList.add('out'); });
      at(f, 1150 + n * 150 + 500, function () { FXSnd.glitter(8); });
    } else if (o.kind === 'lose') {
      /* 0 ms die Farbe weicht, das Wort fällt · 280 ms Aufschlag · 1,9 s Wort sinkt weg · 2,8 s die Farbe kehrt halb zurück */
      FXSnd.defeat();
      var ws = mk('i', 'fxm-wash' + (FX.lite() ? ' plain' : '')); doc.body.appendChild(ws); f.nodes.push(ws);   /* direkt am body: nur dort mischt sich die Entsättigung mit dem Tisch */
      if (I0) I0.punch(-.012);
      var lw = bigWord(f, o.word, 'lose', y);
      at(f, 280, function () {
        var r = rectOf(lw.firstChild) || { left: W * .2, top: y - 40, width: W * .6, height: 80 };
        var rr = { x: r.left, y: r.top + r.height * .55, w: r.width, h: r.height * .45 };
        if (k) { k.dust(rr, 16, 1.8); }
        FX.burst(W / 2, r.top + r.height, { n: 22, shape: 'rect', colors: light ? ['#4a4642', '#6b655f', '#2d2a28'] : ['#9a958f', '#6b6762', '#c2bdb6'], speed: [80, 360], angle: 90, spread: 150, life: [.5, 1.1], size: [2, 5], g: 900, drag: .3, add: false, jitter: r.width * .4 });
        FX.ring(W / 2, r.top + r.height * .8, { r0: 20, r1: Math.min(W, 600) * .55, life: .5, color: light ? '#3a3632' : '#b8b2aa', alpha: .4, width: 5, add: false });
        if (I0) { I0.jolt(0, 13, 90); I0.trauma(.5); I0.punch(-.02, 90); }
      });
      rows(f, 1300, 180, true);
      at(f, 1900, function () { lw.classList.add('out'); });
      at(f, 2800, function () { ws.classList.add('ease'); });
    } else {
      FXSnd.settle();
      var mw = bigWord(f, o.word, 'mid', y);
      at(f, 170, function () {
        FX.ring(W / 2, y, { r0: 20, r1: Math.min(W, 600) * .45, life: .5, color: accCss(1), alpha: .5, width: 4, add: !light });
        if (k) k.stars(W / 2, y, 10, { jitter: Math.min(W * .3, 180), speed: [60, 240] });
        if (I0) { I0.punch(.01, 40); I0.trauma(.2); }
      });
      rows(f, 900, 130, false);
      at(f, 1300, function () { mw.classList.add('out'); });
    }
  }
  function watchOver() {
    if (!win.MutationObserver) return;
    ['over', 'dkOver', 'nrOver'].forEach(function (id) {
      var n = $(id), was = false;
      if (!n) return;
      new MutationObserver(safe(function () {
        var open = n.classList.contains('open');
        if (open === was) return;
        was = open;
        if (!open) { if (fin && fin.node === n) stopFinale(); return; }
        clearTurn();
        if (!P()) return;
        var o = outcome();
        if (o) finale(n, o);
      })).observe(n, { attributes: true, attributeFilter: ['class'] });
    });
  }

  /* ---------- Stufe: bei „Aus“ / Ruhig alles abräumen ---------- */
  FX.on('level', function (d) {
    if (d.power) { queue(); return; }
    stopFinale(); clearTurn();
    drop(bannerNode); bannerNode = null;
    if (layer) layer.textContent = '';
    if (topLayer) topLayer.textContent = '';
    halos.length = 0;
  });
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState !== 'hidden') queue(); });

  watchTurn();
  watchOver();
  queue();
  /* Zum Ausprobieren in der Konsole: FXMoments.banner('Du bist dran'), .finale('win' | 'lose' | 'mid', 'Sieg!') */
  win.FXMoments = {
    banner: function (text, strong) { var g = curG() || G.game; lastBanner = -1e9; banner(g, text || 'Du bist dran', strong !== false); },
    finale: function (kind, word) {
      var g = curG() || G.game, n = $(g.over);
      if (n) finale(n, { kind: kind || 'win', word: word || (kind === 'lose' ? 'Verloren' : kind === 'mid' ? '2. Platz' : 'Sieg!') });
    },
    stop: stopFinale, scan: scan
  };
})();
