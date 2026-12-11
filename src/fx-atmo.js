/* fx-atmo – Atmosphäre für den ganzen Bildschirm: gemalter Farbwirbel (WebGL, klein gerechnet und hochgezogen),
 * Vignette, Filmkorn, Staub im Licht, ein Lichtkegel für den Spieler am Zug und kurze Stöße (Blitz, Farbsaum, Zoom)
 * bei großen Momenten. Alles hängt hinter den Karten bzw. als hauchdünne Schicht darüber – das Spiel merkt davon nichts.
 * Stufe 0: nichts. Stufe 1: sparsam (kleiner, langsamer, kein Korn, kein echter Farbsaum). Stufe 2: alles. */
(function () {
  'use strict';
  var win = window, doc = document, root = doc.documentElement, FX = win.FX;
  if (!FX || !doc.body) return;
  var app = doc.getElementById('app');
  if (!app) return;

  function el(tag, cls) { var n = doc.createElement(tag); if (cls) n.className = cls; n.setAttribute('aria-hidden', 'true'); return n; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function mix(a, b, t) { return a + (b - a) * t; }

  /* ---------- Ebenen ---------- */
  /* hinten: direkt über dem Tischbild (#app::before), unter allen Bildschirmen. Kein eigener Stapel-Kontext,
   * damit mix-blend-mode der Kinder wirklich mit dem Tischbild mischt. */
  var back = el('div', 'fxa-back'), top = el('div', 'fxa-top');
  var cv = el('canvas', 'fxa-gl'), nogl = el('div', 'fxa-nogl');
  var spot = el('div', 'fxa-spot'), vig = el('div', 'fxa-vig');
  var dust = [el('div', 'fxa-dust fxa-d1'), el('div', 'fxa-dust fxa-d2')];
  var grain = el('div', 'fxa-grain'), lines = el('div', 'fxa-lines'), flash = el('div', 'fxa-flash'), fringe = el('div', 'fxa-fringe');
  back.id = 'fxaBack'; top.id = 'fxaTop';
  back.appendChild(cv); back.appendChild(nogl); back.appendChild(spot); back.appendChild(dust[0]); back.appendChild(dust[1]); back.appendChild(vig);
  top.appendChild(grain); top.appendChild(lines); top.appendChild(fringe); top.appendChild(flash);
  app.insertBefore(back, app.firstChild);
  app.appendChild(top);

  /* ---------- Farben aus dem Tisch ---------- */
  function hex(s) {
    s = (s || '').trim();
    var m = /^#([0-9a-f]{3})$/i.exec(s);
    if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16)];
    m = /^#([0-9a-f]{6})/i.exec(s);
    if (m) return [parseInt(m[1].substr(0, 2), 16), parseInt(m[1].substr(2, 2), 16), parseInt(m[1].substr(4, 2), 16)];
    m = /(\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(s);
    return m ? [+m[1], +m[2], +m[3]] : null;
  }
  function baseTone() {
    try { return hex(win.getComputedStyle(root).getPropertyValue('--bg0')) || [29, 34, 38]; } catch (e) { return [29, 34, 38]; }
  }
  var light = false;                       /* heller Tisch (ruhig)? Dann dunkler Staub, zarte Vignette */
  var pal = new Float32Array(9), palT = new Float32Array(9), palReady = false;
  var HOT = [.42, .05, .02, 1, .5, .08, .82, .14, .04];   /* Feuer: beim Verbrennen kippt der Wirbel kurz dorthin */
  function readColors() {
    var b = baseTone(), a = FX.accent(), i;
    var lum = (b[0] * .299 + b[1] * .587 + b[2] * .114) / 255;
    light = lum > .6;
    back.classList.toggle('fxa-light', light);
    top.classList.toggle('fxa-light', light);
    for (i = 0; i < 3; i++) {
      var bb = b[i] / 255, aa = a[i] / 255;
      if (light) {
        palT[i] = mix(bb, aa, .1) * .93;                         /* Schatten */
        palT[3 + i] = mix(bb, aa, .42);            /* Akzent-Schlieren */
        palT[6 + i] = Math.min(1, bb * 1.04);      /* Licht */
      } else {
        palT[i] = bb * .42 + .01;
        palT[3 + i] = mix(bb, aa, .62) * .86;
        palT[6 + i] = Math.min(1, bb * 1.25 + aa * .1 + .03);
      }
    }
    if (!palReady) { pal.set(palT); palReady = true; }
    start();
  }

  /* ---------- Zustand des Wirbels (alles federt weich zurück) ---------- */
  var S = { t: Math.random() * 40, spin: 0, kick: 0, pulse: 0, ring: 2, hot: 0, dim: 0, heat: 0, heatHold: 0, ca: 0, mx: 0, my: 0, tx: 0, ty: 0 };
  var play = false;                        /* am Spieltisch (game, swap)? Dann nur dezente Licht-Schicht */

  /* ---------- WebGL ---------- */
  var gl = null, prog = null, U = {}, lost = false, glFail = false;
  var VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  var FS = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
    'uniform vec2 uRes,uOff;uniform float uT,uSpin,uPulse,uRing,uCA,uHeat;uniform vec3 uA,uB,uC;',
    /* Farbe an einer Stelle: erst verdrehen (Strudel um die Mitte), dann mehrfach in sich selbst verbiegen
       (Domain-Warping), am Ende drei Farben mit harten, gemalten Kanten. */
    'vec3 paint(vec2 uv){',
    ' float len=length(uv);',
    ' float d=len-uRing;float wave=exp(-d*d*70.)*uPulse;',          /* Stoßwelle läuft nach außen */
    ' uv+=uv/max(len,.0001)*wave*.05;',
    ' float a=atan(uv.y,uv.x)+uSpin-(2.6+uHeat*1.2)*len;',
    ' vec2 q=vec2(cos(a),sin(a))*len*(3.7+uHeat*.5);',
    ' for(int i=1;i<6;i++){float f=float(i);',
    '  q.x+=.62/f*sin(f*1.45*q.y+uT*.47+.31*f)+.21;',
    '  q.y+=.62/f*cos(f*1.45*q.x-uT*.39+.73*f);}',
    ' float v=.5+.5*sin(q.x+q.y);',
    ' float w=.5+.5*sin(q.x*.7-q.y*1.3+uT*.21);',
    ' float e=.045;',
    ' float k1=smoothstep(.36-e,.36+e,v);',
    ' float k2=smoothstep(.70-e,.70+e,v*(.82+.36*w));',
    ' vec3 c=mix(uA,uB,k1);c=mix(c,uC,k2);',
    ' float gl1=smoothstep(.9,1.,v)*.16+smoothstep(.05,0.,v)*.05;',   /* Glanzlicht auf den Farbkämmen */
    ' c+=gl1*(uC+.25);',
    ' c*=1.-.22*smoothstep(.35,1.05,len);',
    ' c+=wave*(.16+uC*.2)+uPulse*.05;',
    ' return c;}',
    'void main(){',
    ' vec2 uv=(gl_FragCoord.xy-.5*uRes)/length(uRes)-uOff;',
    ' vec3 c;',
    ' if(uCA>.002){vec2 o=normalize(uv+.0001)*uCA*.02;c=vec3(paint(uv+o).r,paint(uv).g,paint(uv-o).b);}',
    ' else c=paint(uv);',
    ' gl_FragColor=vec4(c,1.);}'
  ].join('\n');
  function sh(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  }
  function initGL() {
    if (glFail) return false;
    try {
      var o = { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false };
      gl = gl || cv.getContext('webgl', o) || cv.getContext('experimental-webgl', o);
      if (!gl) throw new Error('kein WebGL');
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
      gl.useProgram(prog);
      var buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);   /* ein großes Dreieck */
      var loc = gl.getAttribLocation(prog, 'p');
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      ['uRes', 'uOff', 'uT', 'uSpin', 'uPulse', 'uRing', 'uCA', 'uHeat', 'uA', 'uB', 'uC'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
      lost = false;
      back.classList.add('fxa-hasgl');
      return true;
    } catch (e) {
      /* kein WebGL: die CSS-Schlieren (.fxa-nogl) übernehmen */
      glFail = true; gl = null; prog = null;
      back.classList.remove('fxa-hasgl');
      return false;
    }
  }
  cv.addEventListener('webglcontextlost', function (e) { e.preventDefault(); lost = true; prog = null; back.classList.remove('fxa-hasgl'); }, false);
  cv.addEventListener('webglcontextrestored', function () { prog = null; if (initGL()) { size(); start(); } }, false);

  var cw = 0, ch = 0;
  function size() {
    var p = FX.power();
    if (!p) return;
    var W = win.innerWidth || 1, H = win.innerHeight || 1, m = p > 1 ? 288 : 192, k = m / Math.max(W, H);
    var w = Math.max(16, Math.round(W * k)), h = Math.max(16, Math.round(H * k));
    if (w === cw && h === ch) return;
    cw = cv.width = w; ch = cv.height = h;
    if (gl && prog) gl.viewport(0, 0, w, h);
  }
  var szT = 0;
  win.addEventListener('resize', function () { clearTimeout(szT); szT = setTimeout(function () { size(); measureSpot(true); }, 150); });

  /* ---------- Schleife: ca. 30 Bilder/s (Stufe 1: 20), schläft bei verstecktem Tab und bei Stufe 0 ---------- */
  var looping = false, accT = 0;
  function start() {
    if (looping || !FX.power() || doc.visibilityState === 'hidden' || (play && FX.lite())) return;
    if (!prog && !lost && !glFail) { initGL(); cw = ch = 0; }
    if (!prog) return;
    size();
    looping = true; accT = 1;
    FX.tick(frame);
  }
  function frame(dt) {
    var p = FX.power();
    if (!p || !prog || lost || doc.visibilityState === 'hidden' || (play && FX.lite())) { looping = false; return false; }
    accT += dt;
    var step = p > 1 ? 1 / 31 : 1 / 21;
    if (accT < step) return;
    var d = Math.min(accT, .12);
    accT = 0;
    update(d);
    draw();
  }
  function update(d) {
    var i, k;
    /* Spannung hält kurz an und klingt dann ab */
    if (S.heatHold > 0) S.heatHold -= d; else S.heat += (0 - S.heat) * Math.min(1, d * .5);
    S.pulse *= Math.exp(-d * 2.6); if (S.pulse < .002) S.pulse = 0;
    if (S.ring < 2) S.ring += d * 1.15;
    S.hot *= Math.exp(-d * 1.15); if (S.hot < .002) S.hot = 0;
    S.dim *= Math.exp(-d * .9); if (S.dim < .002) S.dim = 0;
    S.kick *= Math.exp(-d * 2.2);
    S.ca *= Math.exp(-d * 9); if (S.ca < .002) S.ca = 0;
    var sp = (play ? .5 : .62) * (1 + S.heat * 1.1) + S.pulse * 2.4;
    S.t += d * sp;
    S.spin += d * (.035 + S.heat * .05) + S.kick * d * 1.6;
    S.mx += (S.tx - S.mx) * Math.min(1, d * 2.5); S.my += (S.ty - S.my) * Math.min(1, d * 2.5);
    /* Farben gleiten zum Ziel (Tischwechsel blendet weich über) */
    k = Math.min(1, d * 1.8);
    for (i = 0; i < 9; i++) pal[i] += (palT[i] - pal[i]) * k;
  }
  var out = new Float32Array(9);
  function draw() {
    var i, h = clamp(S.hot * .85 + S.heat * .16, 0, .9), dm = 1 - S.dim * .42;
    for (i = 0; i < 9; i++) out[i] = mix(pal[i], HOT[i], h) * dm;
    /* verloren: Farbe sackt kurz Richtung Grau */
    if (S.dim > .01) for (i = 0; i < 9; i += 3) { var g = (out[i] + out[i + 1] + out[i + 2]) / 3, s = S.dim * .6; out[i] = mix(out[i], g, s); out[i + 1] = mix(out[i + 1], g, s); out[i + 2] = mix(out[i + 2], g, s); }
    gl.uniform2f(U.uRes, cw, ch);
    gl.uniform2f(U.uOff, S.mx * .018, -S.my * .018);
    gl.uniform1f(U.uT, S.t); gl.uniform1f(U.uSpin, S.spin);
    gl.uniform1f(U.uPulse, S.pulse); gl.uniform1f(U.uRing, S.ring * .62);
    gl.uniform1f(U.uCA, S.ca); gl.uniform1f(U.uHeat, S.heat);
    gl.uniform3f(U.uA, out[0], out[1], out[2]); gl.uniform3f(U.uB, out[3], out[4], out[5]); gl.uniform3f(U.uC, out[6], out[7], out[8]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* ---------- Staub: wenige Lichtpunkte in zwei Tiefen, treiben per CSS, Parallaxe zur Maus/Neigung ---------- */
  var dustN = -1;
  function buildDust() {
    var p = FX.power(), n = p > 1 ? 9 : p ? 5 : 0, L, i, d;
    if (n === dustN) return;
    dustN = n;
    for (L = 0; L < 2; L++) {
      dust[L].textContent = '';
      for (i = 0; i < n; i++) {
        d = doc.createElement('i');
        var sz = L ? FX.rand(3, 6.5) : FX.rand(1.6, 3.6);
        d.style.cssText = 'left:' + FX.rand(2, 98).toFixed(1) + '%;top:' + FX.rand(4, 96).toFixed(1) + '%;width:' + sz.toFixed(1) + 'px;height:' + sz.toFixed(1) + 'px;' +
          '--fxa-dx:' + FX.rand(-60, 60).toFixed(0) + 'px;--fxa-dy:' + FX.rand(-110, -30).toFixed(0) + 'px;--fxa-o:' + (L ? FX.rand(.22, .5) : FX.rand(.35, .8)).toFixed(2) + ';' +
          'animation-duration:' + FX.rand(15, 32).toFixed(1) + 's;animation-delay:-' + FX.rand(0, 30).toFixed(1) + 's;';
        dust[L].appendChild(d);
      }
    }
  }
  var parT = 0;
  function parallax(nx, ny) {
    S.tx = nx; S.ty = ny;
    if (!looping) start();
    var now = Date.now();
    if (now - parT < 90 || !FX.power()) return;
    parT = now;
    /* die Schichten gleiten per CSS-Übergang nach – keine eigene Schleife nötig */
    dust[0].style.translate = (-nx * 9).toFixed(1) + 'px ' + (-ny * 7).toFixed(1) + 'px';
    dust[1].style.translate = (-nx * 24).toFixed(1) + 'px ' + (-ny * 18).toFixed(1) + 'px';
  }
  win.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'touch') return;
    parallax(clamp(e.clientX / (win.innerWidth || 1) * 2 - 1, -1, 1), clamp(e.clientY / (win.innerHeight || 1) * 2 - 1, -1, 1));
  }, { passive: true });
  /* Neigung des Handys – nur wo der Browser sie ohne Nachfrage liefert */
  var b0 = null;
  win.addEventListener('deviceorientation', function (e) {
    if (e.gamma == null || e.beta == null) return;
    if (b0 == null) b0 = e.beta;
    b0 += (e.beta - b0) * .02;                 /* die Ruhelage wandert langsam mit */
    parallax(clamp(e.gamma / 28, -1, 1), clamp((e.beta - b0) / 24, -1, 1));
  }, { passive: true });

  /* ---------- Lichtkegel: folgt weich dem Spieler, der dran ist ---------- */
  var spotT = 0, spotKey = '';
  function turnNode() {
    var l = doc.querySelectorAll('.opp.turn, .dkc.wait, .dkc.turn'), i;
    for (i = 0; i < l.length; i++) if (l[i].offsetParent) return l[i];
    return null;
  }
  function measureSpot(force) {
    if (!play || !FX.power()) { if (spotKey) { spotKey = ''; spot.classList.remove('fxa-on'); } return; }
    var n = turnNode(), x, y, key;
    if (n) {
      var c = FX.centerOf(n);
      x = c.x; y = c.y; key = 'o' + Math.round(x) + ':' + Math.round(y);
    } else {
      var me = doc.querySelector('.tbar.me');
      if (me && me.offsetParent) { x = win.innerWidth / 2; y = win.innerHeight * .86; key = 'me' + win.innerWidth + ':' + win.innerHeight; }
    }
    if (!key) { if (spotKey) { spotKey = ''; spot.classList.remove('fxa-on'); } return; }
    if (key === spotKey && !force) return;
    spotKey = key;
    spot.style.translate = Math.round(x) + 'px ' + Math.round(y) + 'px';
    spot.classList.toggle('fxa-me', !n);
    spot.classList.add('fxa-on');
  }
  function spotLoop() {
    clearInterval(spotT); spotT = 0;
    if (play && FX.power()) spotT = setInterval(function () { if (doc.visibilityState !== 'hidden') measureSpot(false); }, 420);
    measureSpot(true);
  }

  /* ---------- Stöße: Blitz, Farbsaum, Zoom ---------- */
  var svgNS = 'http://www.w3.org/2000/svg', caOff = null;
  function buildFilter() {
    /* echter Farbsaum: Rot nach links, Blau nach rechts versetzt, Grün bleibt */
    var s = doc.createElementNS(svgNS, 'svg');
    s.setAttribute('class', 'fxa-svg'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('width', '0'); s.setAttribute('height', '0');
    s.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
    s.innerHTML = '<filter id="fxaCaF" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">' +
      '<feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" result="r"/><feOffset in="r" dx="-4" dy="0" result="ro"/>' +
      '<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0" result="g"/>' +
      '<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0" result="b"/><feOffset in="b" dx="4" dy="0" result="bo"/>' +
      '<feBlend in="ro" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="bo" mode="screen"/></filter>';
    doc.body.appendChild(s);
    caOff = s.querySelectorAll('feOffset');
  }
  var caT1 = 0, caT2 = 0;
  function caClear() { clearTimeout(caT1); clearTimeout(caT2); if (app.style.filter) app.style.filter = ''; }
  function aberrate(str) {
    S.ca = Math.max(S.ca, str);
    if (!looping) start();
    if (fringe.animate) fringe.animate([{ opacity: 0, scale: '1.04 1' }, { opacity: .5 * str, scale: '1 1', offset: .25 }, { opacity: 0, scale: '.99 1' }], { duration: 260, easing: 'ease-out' });
    if (FX.power() < 2) return;
    /* nur zwei feste Schritte (groß, klein, weg) – so wird die Seite nur zweimal neu gerastert */
    try {
      if (!caOff) buildFilter();
      var px = Math.round(mix(2, 5, str));
      caOff[0].setAttribute('dx', -px); caOff[1].setAttribute('dx', px);
      caClear();
      app.style.filter = 'url("#fxaCaF")';
      caT1 = setTimeout(function () { var h = Math.max(1, Math.round(px / 2.5)); caOff[0].setAttribute('dx', -h); caOff[1].setAttribute('dx', h); }, 80);
      caT2 = setTimeout(caClear, 170);
    } catch (e) { caClear(); }
  }
  function flashNow(rgb, a) {
    if (!flash.animate) return;
    flash.style.setProperty('--fxa-fc', rgb.join(', '));
    flash.animate([{ opacity: 0 }, { opacity: a, offset: .18 }, { opacity: 0 }], { duration: 280, easing: 'ease-out' });
  }
  function playNode() {
    var ids = ['game', 'durak', 'naurang', 'swap'], i, n;
    for (i = 0; i < ids.length; i++) { n = doc.getElementById(ids[i]); if (n && n.offsetParent) return n; }
    return null;
  }
  function punch(s) {
    /* Spielfläche: Einzel-Eigenschaft scale (transform gehört Juice). Hintergrund zieht etwas stärker mit. */
    try {
      var n = playNode(), o = { duration: s < 1 ? 520 : 300, easing: 'cubic-bezier(.2,.8,.3,1)' };
      if (n && n.animate) n.animate([{ scale: 1 }, { scale: s, offset: .28 }, { scale: 1 }], o);
      var b = 1 + (s - 1) * 3.2;
      if (cv.animate) cv.animate([{ scale: 1 }, { scale: b, offset: .28 }, { scale: 1 }], { duration: o.duration + 180, easing: o.easing });
    } catch (e) {}
  }
  var hitAt = 0;
  /* o: pulse (0…1 Welle im Wirbel), hot (Feuerfarbe), dim (absacken), heat (Spannung), flash [r,g,b] + fa, ca, punch (Faktor), kick */
  function hit(o) {
    var p = FX.power();
    if (!p) return;
    var now = Date.now(), fresh = now - hitAt > 380;
    if (o.pulse) { if (o.pulse > S.pulse * 1.15 || S.ring > .9) S.ring = 0; S.pulse = Math.max(S.pulse, o.pulse); }
    if (o.hot) S.hot = Math.max(S.hot, o.hot);
    if (o.dim) S.dim = Math.max(S.dim, o.dim);
    if (o.kick) S.kick = Math.max(S.kick, o.kick);
    if (o.heat) { S.heat = Math.min(1, Math.max(S.heat, o.heat)); S.heatHold = Math.max(S.heatHold, o.hold || 2.5); }
    if (!looping) start();
    /* am Tisch ist der Wirbel nur ein Hauch – beim Stoß darf er kurz kräftiger durchscheinen */
    if (o.pulse && play && cv.animate && fresh) {
      var st = win.getComputedStyle(cv).opacity;
      cv.animate([{ opacity: st }, { opacity: Math.min(.9, +st + .3 * o.pulse), offset: .2 }, { opacity: st }], { duration: 900, easing: 'ease-out' });
    }
    if (!fresh) return;                     /* Blitz, Saum und Zoom höchstens alle 0,4 s */
    if (o.flash || o.ca || o.punch) hitAt = now;
    if (o.flash) flashNow(o.flash, (o.fa || .16) * (light ? .8 : 1));
    if (o.ca) aberrate(o.ca);
    if (o.punch) punch(p > 1 ? o.punch : 1 + (o.punch - 1) * .6);
  }

  /* ---------- Anschluss ans Spiel ---------- */
  var FIRE = [255, 150, 60];
  FX.on('snd', function (d) {
    switch (d.name) {
      case 'burn': hit({ pulse: 1, hot: 1, kick: 1, flash: FIRE, fa: .2, ca: 1, punch: 1.016 }); break;
      case 'win': hit({ pulse: 1, kick: 1, flash: FX.accent(), fa: .2, ca: .6, punch: 1.02, heat: .5, hold: 2 }); break;
      case 'lose': case 'wahwah': hit({ pulse: .45, dim: 1, punch: .986 }); break;
      case 'over': hit({ pulse: .8, kick: .6, flash: FX.accent(), fa: .13, punch: 1.012 }); break;
      case 'complete': hit({ pulse: .75, kick: .5, flash: FX.accent(), fa: .13, ca: .4, punch: 1.012 }); break;
      case 'sweep': hit({ pulse: .55, kick: .5, punch: 1.008 }); break;
      case 'stamp': hit({ pulse: .65, ca: .6, punch: 1.012 }); break;
      case 'gong': hit({ pulse: .6, kick: .4, ca: .5 }); break;
      case 'trump': case 'chord': hit({ pulse: .4, kick: .3 }); break;
      case 'pickup': hit({ pulse: .3, dim: .35 }); break;
      case 'timeout': hit({ dim: .6 }); break;
      /* es wird eng: Herzschlag, letzte Sekunden, Schlag auf Schlag */
      case 'heartbeat': hit({ pulse: .32, heat: 1, hold: 3.5 }); break;
      case 'tick': hit({ heat: .75, hold: 1.6 }); break;
      case 'slap': case 'beat': hit({ heat: Math.min(.8, S.heat + .16), hold: 2.2 }); break;
    }
  });
  FX.on('word', function () { hit({ pulse: .8, kick: .5, ca: .7, punch: 1.012 }); });
  function syncScreen() {
    var s = FX.screen();
    play = s === 'game' || s === 'swap';
    back.classList.toggle('fxa-play', play);
    top.classList.toggle('fxa-play', play);
    spotLoop();
  }
  FX.on('screen', function () { syncScreen(); if (FX.power()) { S.pulse = Math.max(S.pulse, .35); S.kick = Math.max(S.kick, .5); } });
  FX.on('design', function () { readColors(); });
  FX.on('level', function (d) {
    if (!d.power) { caClear(); clearInterval(spotT); spotT = 0; spotKey = ''; spot.classList.remove('fxa-on'); return; }
    cw = ch = 0;
    buildDust(); buildGrain(); readColors(); syncScreen(); start();
  });
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState !== 'hidden') start(); });

  /* ---------- Filmkorn: eine kleine Rausch-Kachel, einmal gemalt ---------- */
  var grainDone = false;
  function buildGrain() {
    if (grainDone || FX.power() < 2) return;
    grainDone = true;
    try {
      var c = doc.createElement('canvas'), n = 96, x = c.getContext('2d'), im, i;
      c.width = c.height = n;
      im = x.createImageData(n, n);
      /* schwarze und weiße Körner mit zufälliger Deckkraft – im Mittel neutral, braucht keinen Mischmodus */
      for (i = 0; i < im.data.length; i += 4) { var v = Math.random() < .5 ? 0 : 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = (Math.random() * 255) | 0; }
      x.putImageData(im, 0, 0);
      grain.style.backgroundImage = 'url(' + c.toDataURL('image/png') + ')';
    } catch (e) {}
  }

  buildDust(); buildGrain(); readColors(); syncScreen(); start();
  /* die Tisch-Farben stehen manchmal erst nach dem ersten Bild fest */
  setTimeout(readColors, 600);

  win.FXAtmo = { hit: hit, state: S };
})();
