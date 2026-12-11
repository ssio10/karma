/* FX – gemeinsamer Kern für alle Schmuck-Effekte (Shader, Partikel, Neigung, Menü-Bewegung).
 * Die Effekte hängen sich von außen an das Spiel: Dieser Kern lauscht an Juice (Flüge, Wackeln), an den Tönen und
 * der Vibration (die sagen, WAS gerade passiert: 'place', 'burn', 'win' …) und am DOM (Bildschirmwechsel, große Wörter).
 * So bleibt der Regel- und Tisch-Code unberührt. Jede Effekt-Datei (fx-*.js) meldet sich mit FX.on(...) an.
 *
 * Stufe (je Gerät, karma.fx): 'aus' | 'normal' | 'voll'. Im Ruhig-Modus (Juice.reduced()) ist die Stufe immer 0.
 * Am <html> steht dazu die Klasse fx-0, fx-1 oder fx-2 – CSS der Effekte hängt sich daran (html.fx-1, html.fx-2).
 *
 * Ereignisse (FX.on(typ, fn)):
 *   'snd'    {name, o}            ein Ton beginnt (nach seiner Verzögerung) – z. B. place, draw, flip, deal, burn, win, lose
 *   'hap'    {kind}               Vibration: tap, tick, bad, turn, win
 *   'fly'    {node, from, to, opt} eine Karte hebt ab (Rechtecke in Bildschirm-px: x, y, w, h)
 *   'land'   {node, to, opt}      eine Karte landet (nicht bei übersprungenen Flügen)
 *   'shake'  {node, px}           der Tisch wackelt
 *   'bad'    {node}               ein ungültiger Zug (Karte schüttelt sich)
 *   'word'   {node, text}         ein großes Wort erscheint (Raus!, Verbrannt! …)
 *   'fxnode' {node}               irgendein Knoten kommt in die Effekt-Ebene #fx
 *   'screen' {id, was}            Bildschirmwechsel (start, connect, lobby, swap, game, durak, naurang)
 *   'design' {table, cards}       Tisch oder Karten gewechselt
 *   'level'  {power}              Stufe geändert (0, 1, 2)
 * Partikel: eine gemeinsame Leinwand über allem (FX.burst, FX.ring, FX.spawn). Sie läuft nur, solange etwas fliegt. */
var FX = (function () {
  'use strict';
  var doc = document, win = window, root = doc.documentElement, J = win.Juice;
  var subs = {};
  function on(type, fn) { (subs[type] = subs[type] || []).push(fn); return fn; }
  function emit(type, d) {
    var l = subs[type];
    if (!l) return;
    d = d || {};
    for (var i = 0; i < l.length; i++) { try { l[i](d); } catch (e) { console.error(e); } }
  }

  /* ---------- Stufe ---------- */
  var LEVELS = { aus: 0, normal: 1, voll: 2 };
  var pref = 'voll', shown = -1;
  try { var sv = win.localStorage.getItem('karma.fx'); if (sv in LEVELS) pref = sv; } catch (e) {}
  /* Bremse: Ruckelt das Gerät mit Effekten dauerhaft (unter ca. 25 Bildern/s), sinkt die Stufe für diese Sitzung
   * von selbst – erst voll -> normal, dann „lite“ (Klasse fx-lite: die teuren Vollbild-Schichten am Tisch ruhen). */
  var cap = 2, lite = false;
  function power() { return J && J.reduced() ? 0 : Math.min(LEVELS[pref], cap); }
  function isLite() { return lite; }
  function guard() {
    if (!win.requestAnimationFrame || !win.performance) return;
    var strikes = 0;
    function sample() {
      if (lite) return;
      if (!power() || doc.visibilityState === 'hidden') { setTimeout(sample, 8000); return; }
      var fr = [], l = 0;
      win.requestAnimationFrame(function f(now) {
        if (l) fr.push(now - l);
        l = now;
        if (fr.length < 90 && doc.visibilityState !== 'hidden') { win.requestAnimationFrame(f); return; }
        if (fr.length >= 90) {
          fr.sort(function (a, b) { return a - b; });
          strikes = fr[45] > 40 ? strikes + 1 : 0;
          if (strikes >= 2) {
            strikes = 0;
            if (power() > 1) cap = 1;
            else { lite = true; root.classList.add('fx-lite'); shown = -1; }
            syncLevel();
          }
        }
        setTimeout(sample, strikes ? 2500 : 8000);
      });
    }
    setTimeout(sample, 5000);
  }
  function syncLevel() {
    var p = power();
    if (p === shown) return;
    root.classList.remove('fx-0', 'fx-1', 'fx-2');
    root.classList.add('fx-' + p);
    shown = p;
    emit('level', { power: p });
  }
  function setLevel(l) {
    if (!(l in LEVELS)) return;
    pref = l;
    try { win.localStorage.setItem('karma.fx', l); } catch (e) {}
    cap = 2; lite = false; root.classList.remove('fx-lite');   /* ausdrücklich gewählt: Bremse lösen, neu messen */
    shown = -1;
    syncLevel();
    syncSeg();
  }
  function syncSeg() {
    var seg = doc.getElementById('segFx');
    if (!seg) return;
    var bs = seg.querySelectorAll('button');
    for (var i = 0; i < bs.length; i++) bs[i].setAttribute('aria-pressed', bs[i].getAttribute('data-fx') === pref ? 'true' : 'false');
    var note = doc.getElementById('fxNote');
    if (note) note.textContent = J && J.reduced() ? 'Bewegung steht auf Ruhig – deshalb sind die Effekte aus.' : pref === 'aus' ? 'Keine Partikel, kein Schimmer, kein lebendiger Hintergrund.' : pref === 'normal' ? 'Schimmer, Partikel und Hintergrund – etwas sparsamer.' : 'Alles: Schimmer, Funken, lebendiger Hintergrund, Wackeln.';
  }

  /* ---------- Hilfen ---------- */
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(a) { return a[(Math.random() * a.length) | 0]; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rectOf(n) { var r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }
  function centerOf(n) { var r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  function mid(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
  function snap() { try { return win.KarmaApp && win.KarmaApp.snap(); } catch (e) { return null; } }
  /* Welches Spiel läuft gerade: 'karma' | 'durak' | 'naurang' | '' (kein Spiel) */
  function game() { var s = snap(); return s && s.room && s.room.game ? s.room.game : s && s.view ? 'karma' : ''; }
  function screen() { return doc.body ? doc.body.getAttribute('data-screen') || '' : ''; }
  /* Akzentfarbe des Tischs als [r, g, b] (CSS-Variable --acc: „r, g, b“) */
  function accent() {
    try {
      var m = /(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(win.getComputedStyle(root).getPropertyValue('--acc'));
      if (m) return [+m[1], +m[2], +m[3]];
    } catch (e) {}
    return [255, 122, 26];
  }

  /* ---------- Takt: eine rAF-Schleife für alle Effekte; sie schläft, wenn niemand etwas zu tun hat ---------- */
  var ticks = [], parts = [], running = false, last = 0, cv = null, cx = null, dpr = 1, cw = 0, ch = 0;
  /* fn(dt in s, jetzt in ms) – gibt sie false zurück, wird sie abgemeldet. Rückgabe von tick(): Funktion zum Abmelden */
  function tick(fn) {
    ticks.push(fn);
    wake();
    return function () { var i = ticks.indexOf(fn); if (i >= 0) ticks.splice(i, 1); };
  }
  function wake() {
    if (running) return;
    running = true;
    last = win.performance.now();
    win.requestAnimationFrame(frame);
  }
  function frame(now) {
    var dt = Math.min((now - last) / 1000, 1 / 20);
    last = now;
    for (var i = ticks.length - 1; i >= 0; i--) {
      var keep;
      try { keep = ticks[i](dt, now); } catch (e) { console.error(e); keep = false; }
      if (keep === false) ticks.splice(i, 1);
    }
    drawParts(dt);
    if (ticks.length || parts.length) win.requestAnimationFrame(frame);
    else running = false;
  }
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'hidden') { parts.length = 0; if (cx) cx.clearRect(0, 0, cw, ch); } });

  /* ---------- Partikel-Leinwand ---------- */
  var MAXP = 700;
  function canvas() {
    if (cv) return cv;
    cv = doc.createElement('canvas');
    cv.id = 'fxCanvas';
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:58;';
    doc.body.appendChild(cv);
    cx = cv.getContext('2d');
    size();
    win.addEventListener('resize', size);
    return cv;
  }
  function size() {
    if (!cv) return;
    dpr = Math.min(win.devicePixelRatio || 1, 2);
    cw = win.innerWidth; ch = win.innerHeight;
    cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  /* Ein Teilchen. Felder (alle optional außer x, y):
   *   vx, vy (px/s), g (Schwerkraft px/s²), drag (0…1 je Sekunde bleibt übrig), life (s), size (px), size2 (Endgröße),
   *   color ('#rrggbb' oder 'rgb(…)'), alpha (Start-Deckkraft), shape: 'dot' | 'spark' | 'rect' | 'ring' | 'star' | 'glow',
   *   rot, vr (°/s), add (true = leuchtend addieren), delay (s), width (Ring-Strichstärke), fade ('out' | 'inout') */
  function spawn(p) {
    if (!power()) return null;
    canvas();
    if (parts.length >= MAXP) parts.shift();
    p.vx = p.vx || 0; p.vy = p.vy || 0; p.g = p.g || 0; p.drag = p.drag == null ? 1 : p.drag;
    p.life = p.life || .6; p.age = -(p.delay || 0); p.size = p.size || 4; p.size2 = p.size2 == null ? p.size : p.size2;
    p.alpha = p.alpha == null ? 1 : p.alpha; p.rot = p.rot || 0; p.vr = p.vr || 0; p.shape = p.shape || 'dot';
    p.color = p.color || '#fff';
    parts.push(p);
    wake();
    return p;
  }
  /* Schwall aus n Teilchen ab (x, y). o: n, colors[], speed [min, max], angle (° – 0 = rechts, −90 = oben),
   * spread (° Gesamtbreite, 360 = rundum), life [min, max], size [min, max], dazu alles aus spawn() als Vorgabe. */
  function burst(x, y, o) {
    o = o || {};
    if (!power()) return;
    var n = o.n || 12, sp = o.speed || [80, 260], lf = o.life || [.4, .9], sz = o.size || [2, 5];
    if (power() < 2) n = Math.ceil(n * .6);
    var a0 = (o.angle == null ? -90 : o.angle) * Math.PI / 180, sprd = (o.spread == null ? 360 : o.spread) * Math.PI / 180;
    for (var i = 0; i < n; i++) {
      var a = a0 + (Math.random() - .5) * sprd, v = rand(sp[0], sp[1]);
      spawn({
        x: x + (o.jitter ? rand(-o.jitter, o.jitter) : 0), y: y + (o.jitter ? rand(-o.jitter, o.jitter) : 0),
        vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: o.g == null ? 500 : o.g, drag: o.drag == null ? .2 : o.drag,
        life: rand(lf[0], lf[1]), size: rand(sz[0], sz[1]), size2: o.size2, color: o.colors ? pick(o.colors) : o.color,
        shape: o.shape, add: o.add, alpha: o.alpha, rot: rand(0, 360), vr: o.vr == null ? rand(-540, 540) : o.vr,
        delay: o.delay ? rand(0, o.delay) : 0, fade: o.fade, width: o.width
      });
    }
  }
  /* Druckwelle: ein Ring, der von r0 auf r1 wächst und verblasst */
  function ring(x, y, o) {
    o = o || {};
    return spawn({ x: x, y: y, shape: 'ring', size: o.r0 || 6, size2: o.r1 || 90, life: o.life || .45, color: o.color || '#fff', alpha: o.alpha == null ? .7 : o.alpha, width: o.width || 3, add: o.add !== false, delay: o.delay });
  }
  function drawParts(dt) {
    if (!cx) return;
    cx.clearRect(0, 0, cw, ch);
    if (!parts.length) return;
    var keep = [], i, p, k, a, s;
    for (i = 0; i < parts.length; i++) {
      p = parts[i];
      p.age += dt;
      if (p.age < 0) { keep.push(p); continue; }
      if (p.age >= p.life) continue;
      keep.push(p);
      var dr = Math.pow(p.drag, dt);
      p.vx *= dr; p.vy = p.vy * dr + p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      k = p.age / p.life;
      a = p.alpha * (p.fade === 'inout' ? Math.sin(k * Math.PI) : 1 - k * k);
      s = p.size + (p.size2 - p.size) * (p.shape === 'ring' ? 1 - (1 - k) * (1 - k) : k);
      if (a <= .004 || s <= 0) continue;
      cx.globalAlpha = a;
      cx.globalCompositeOperation = p.add ? 'lighter' : 'source-over';
      cx.fillStyle = cx.strokeStyle = p.color;
      if (p.shape === 'ring') {
        cx.lineWidth = p.width * (1 - k * .7);
        cx.beginPath(); cx.arc(p.x, p.y, s, 0, 6.2832); cx.stroke();
      } else if (p.shape === 'spark') {
        /* Strich in Flugrichtung – je schneller, desto länger */
        var v = Math.sqrt(p.vx * p.vx + p.vy * p.vy) || 1, len = Math.min(26, v * .045) + s;
        cx.lineWidth = s; cx.lineCap = 'round';
        cx.beginPath(); cx.moveTo(p.x, p.y); cx.lineTo(p.x - p.vx / v * len, p.y - p.vy / v * len); cx.stroke();
      } else if (p.shape === 'rect') {
        cx.save(); cx.translate(p.x, p.y); cx.rotate(p.rot * Math.PI / 180);
        cx.scale(1, Math.cos(p.rot * Math.PI / 90));   /* flattert wie Papier */
        cx.fillRect(-s, -s * .6, s * 2, s * 1.2); cx.restore();
      } else if (p.shape === 'star') {
        cx.save(); cx.translate(p.x, p.y); cx.rotate(p.rot * Math.PI / 180);
        cx.beginPath();
        for (var j = 0; j < 8; j++) { var rr = j % 2 ? s * .38 : s, an = j * Math.PI / 4; cx[j ? 'lineTo' : 'moveTo'](Math.cos(an) * rr, Math.sin(an) * rr); }
        cx.closePath(); cx.fill(); cx.restore();
      } else if (p.shape === 'glow') {
        var gr = cx.createRadialGradient(p.x, p.y, 0, p.x, p.y, s);
        gr.addColorStop(0, p.color); gr.addColorStop(1, 'rgba(0,0,0,0)');
        cx.fillStyle = gr;
        cx.beginPath(); cx.arc(p.x, p.y, s, 0, 6.2832); cx.fill();
      } else {
        cx.beginPath(); cx.arc(p.x, p.y, s, 0, 6.2832); cx.fill();
      }
    }
    cx.globalAlpha = 1; cx.globalCompositeOperation = 'source-over';
    parts = keep;
  }

  /* ---------- Anschlüsse ans Spiel ---------- */
  function hookJuice() {
    if (!J || J._fx) return;
    J._fx = true;
    var fly0 = J.fly, shake0 = J.shake, wobble0 = J.wobble;
    J.fly = function (node, from, to, opt) {
      var o = {}, k;
      for (k in (opt || {})) o[k] = opt[k];
      var land0 = o.onLand;
      o.onLand = function (quiet) {
        if (land0) land0.apply(this, arguments);
        if (!quiet) emit('land', { node: node, to: to, opt: o });
      };
      emit('fly', { node: node, from: from, to: to, opt: o });
      return fly0.call(J, node, from, to, o);
    };
    J.shake = function (node, px) { emit('shake', { node: node, px: px || 4 }); return shake0.apply(J, arguments); };
    J.wobble = function (node) { emit('bad', { node: node }); return wobble0.apply(J, arguments); };
  }
  function hookApp() {
    var A = win.KarmaApp;
    if (!A || A._fx) return;
    A._fx = true;
    if (A.Snd && A.Snd.play) {
      var play0 = A.Snd.play;
      A.Snd.play = function (name, delayMs, o) {
        var d = { name: name, o: o || {} };
        if (delayMs > 0) setTimeout(function () { emit('snd', d); }, delayMs);
        else emit('snd', d);
        return play0.apply(A.Snd, arguments);
      };
    }
    if (A.Hap && A.Hap.fire) {
      var fire0 = A.Hap.fire;
      A.Hap.fire = function (kind) { emit('hap', { kind: kind }); return fire0.apply(A.Hap, arguments); };
    }
  }
  function hookDom() {
    if (!win.MutationObserver) return;
    var layer = doc.getElementById('fx');
    if (layer) new MutationObserver(function (ms) {
      for (var i = 0; i < ms.length; i++) for (var j = 0; j < ms[i].addedNodes.length; j++) {
        var n = ms[i].addedNodes[j];
        if (n.nodeType !== 1) continue;
        emit('fxnode', { node: n });
        if (n.classList.contains('bigword')) emit('word', { node: n, text: n.textContent || '' });
      }
    }).observe(layer, { childList: true });
    var scr = screen();
    new MutationObserver(function () {
      var s = screen();
      if (s !== scr) { var was = scr; scr = s; emit('screen', { id: s, was: was }); }
    }).observe(doc.body, { attributes: true, attributeFilter: ['data-screen'] });
    new MutationObserver(function (ms) {
      for (var i = 0; i < ms.length; i++) {
        if (ms[i].attributeName === 'class') { syncLevel(); syncSeg(); }
        else { emit('design', { table: root.getAttribute('data-table'), cards: root.getAttribute('data-cards') }); break; }
      }
    }).observe(root, { attributes: true, attributeFilter: ['class', 'data-table', 'data-cards'] });
  }
  function hookSettings() {
    var seg = doc.getElementById('segFx');
    if (!seg) return;
    seg.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('button[data-fx]') : null;
      if (b) setLevel(b.getAttribute('data-fx'));
    });
    syncSeg();
  }

  hookJuice();
  hookApp();
  hookDom();
  hookSettings();
  syncLevel();
  guard();

  return {
    on: on, emit: emit, power: power, lite: isLite, level: function () { return pref; }, setLevel: setLevel,
    tick: tick, spawn: spawn, burst: burst, ring: ring, canvas: canvas,
    rand: rand, pick: pick, clamp: clamp, rectOf: rectOf, centerOf: centerOf, mid: mid,
    snap: snap, game: game, screen: screen, accent: accent
  };
})();
