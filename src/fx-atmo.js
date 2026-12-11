/* fx-atmo – Atmosphäre für den ganzen Bildschirm: gemalter Farbwirbel in zwei Tiefen (WebGL, halbe Auflösung,
 * hochgezogen) mit Relief-Licht, Korn und Dithering; am Spieltisch wird derselbe Wirbel zur wandernden Licht-und-
 * Schatten-Karte auf dem Tischbild. Dazu Vignette, Staub im Licht, ein Lichtkegel für den Spieler am Zug und kurze
 * Stöße (Blitz, Farbsaum, Zoom) bei großen Momenten. Der Wirbel reagiert auf das Spiel: Wellen dort, wo Karten
 * landen, Flamme beim Verbrennen, Farbrausch beim Sieg, Grau beim Verlieren, warmes Licht wenn man dran ist,
 * Schwung beim Bildschirmwechsel. Alles hängt hinter den Karten bzw. als hauchdünne Schicht darüber.
 * Stufe 0: nichts. Stufe 1: sparsam (kleiner, langsamer, weniger Korn, kein echter Farbsaum). Stufe 2: alles.
 * Bremse (fx-lite): im Menü ein stehendes Bild, am Tisch ruht der Wirbel ganz. */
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
  /* Farbton um deg Grad drehen (0…1 je Kanal) – für die zweite, verwandte Farbe neben dem Akzent */
  function hueTurn(c, deg) {
    var a = deg * Math.PI / 180, co = Math.cos(a), si = Math.sin(a), r = c[0], g = c[1], b = c[2];
    return [
      clamp(r * (.299 + .701 * co + .168 * si) + g * (.587 - .587 * co + .330 * si) + b * (.114 - .114 * co - .497 * si), 0, 1),
      clamp(r * (.299 - .299 * co - .328 * si) + g * (.587 + .413 * co + .035 * si) + b * (.114 - .114 * co + .292 * si), 0, 1),
      clamp(r * (.299 - .300 * co + 1.25 * si) + g * (.587 - .588 * co - 1.05 * si) + b * (.114 + .886 * co - .203 * si), 0, 1)
    ];
  }
  var light = false;                       /* heller Tisch (ruhig)? Dann dunkler Staub, zarte Vignette */
  /* vier Farben: Schatten, Grund, Akzent, Glanz */
  var NP = 12, pal = new Float32Array(NP), palT = new Float32Array(NP), palReady = false;
  var HOT = [.30, .03, .01, .62, .10, .02, 1, .42, .06, 1, .78, .32];   /* Feuer: beim Verbrennen kippt der Wirbel kurz dorthin */
  /* Menü-Farben des neuen Designs (Start, Verbinden, Lobby): fast schwarzer Grund --ds-bg und Glutfarbe --ds-acc-rgb
   * („r, g, b“, je Spiel anders). Fehlen die Variablen, gilt überall die Tisch-Palette. */
  var dsKey = '';
  function dsColors() {
    try {
      /* die Glutfarbe je Spiel steht in der Lobby an #lobby bzw. #app, nicht am body */
      var src = (FX.screen() === 'lobby' && doc.getElementById('lobby')) || doc.getElementById('app') || doc.body;
      var cs = win.getComputedStyle(src), bg = hex(cs.getPropertyValue('--ds-bg')), ac = hex(cs.getPropertyValue('--ds-acc-rgb'));
      return bg && ac ? [bg, ac] : null;
    } catch (e) { return null; }
  }
  function readColors() {
    var ds = play ? null : dsColors(), i;
    dsKey = ds ? ds[0].join() + '|' + ds[1].join() : '';
    if (ds) {
      /* Glut im Schwarz: Grund bleibt nahezu schwarz, die Schlieren glimmen dunkel in der Glutfarbe, nur die Adern leuchten */
      var g = [ds[0][0] / 255, ds[0][1] / 255, ds[0][2] / 255], c = [ds[1][0] / 255, ds[1][1] / 255, ds[1][2] / 255], c2 = hueTurn(c, -10);
      light = (ds[0][0] * .299 + ds[0][1] * .587 + ds[0][2] * .114) / 255 > .6;
      back.classList.toggle('fxa-light', light);
      top.classList.toggle('fxa-light', light);
      for (i = 0; i < 3; i++) {
        palT[i] = g[i] * .45;
        palT[3 + i] = g[i] * 1.15 + c[i] * .012;
        palT[6 + i] = g[i] * 1.2 + c[i] * .15;
        palT[9 + i] = mix(g[i], c2[i], .8);
      }
      if (!palReady) { pal.set(palT); palReady = true; }
      dirty = true;
      start();
      return;
    }
    var b = baseTone(), a = FX.accent();
    var lum = (b[0] * .299 + b[1] * .587 + b[2] * .114) / 255;
    light = lum > .6;
    back.classList.toggle('fxa-light', light);
    top.classList.toggle('fxa-light', light);
    var B = [b[0] / 255, b[1] / 255, b[2] / 255], A = [a[0] / 255, a[1] / 255, a[2] / 255];
    var A2 = hueTurn(A, -8), B2 = hueTurn(B, 22);        /* Nachbarfarben: der Wirbel wird reicher als nur „Grund + Akzent“ */
    /* sehr dunkle Tische (Nacht, Dunkel) bekommen etwas Grundhelligkeit, sonst säuft der Wirbel ab */
    var lift = light ? 0 : clamp(.16 - lum, 0, .16) * .55;
    var mxB = Math.max(B[0], B[1], B[2], .001), lf;
    for (i = 0; i < 3; i++) {
      lf = lift * (.35 + .95 * B[i] / mxB);            /* Aufhellung im Farbton des Tischs, nicht grau */
      if (light) {
        palT[i] = mix(B[i], A[i], .16) * .88;            /* Schatten */
        palT[3 + i] = B[i] * .985;                       /* Grund */
        palT[6 + i] = mix(B[i], A2[i], .34);             /* Akzent-Schlieren */
        palT[9 + i] = Math.min(1, B[i] * 1.06 + .02);    /* Glanz */
      } else {
        palT[i] = B2[i] * .3 + lf * .3 + .006;                          /* Schatten: tief, Farbton leicht gedreht */
        palT[3 + i] = B[i] * .8 + lf;                                   /* Grund */
        palT[6 + i] = mix(Math.min(1, B[i] * 1.25 + lf * 2), A[i], lift > .02 ? .1 : .2);  /* Schlieren: heller, ein Schuss Akzent */
        palT[9 + i] = mix(B[i], A2[i], .8) * .92;                              /* Adern: leuchtender Akzent, nur dünn */
      }
    }
    if (!light) {
      /* die großen Schlieren-Flächen bleiben dunkel genug für helle Schrift darauf */
      var lc = palT[6] * .299 + palT[7] * .587 + palT[8] * .114;
      if (lc > .27) for (i = 6; i < 9; i++) palT[i] *= .27 / lc;
    }
    if (!palReady) { pal.set(palT); palReady = true; }
    dirty = true;
    start();
  }

  /* ---------- Zustand des Wirbels (alles federt weich zurück) ---------- */
  var S = {
    t: Math.random() * 40, spin: Math.random() * 6, kick: 0, hot: 0, flare: 0, fx: 0, fy: 0,
    dim: 0, dimHold: 0, heat: 0, heatHold: 0, joy: 0, joyHold: 0,
    z: 0, zv: 0,                            /* Zoom-Feder (Bildschirmwechsel, Stöße) */
    calm: 0, calmT: 0,                      /* 1 = Bildschirm voller Text (Lobby, Verbinden): Adern und Helligkeit zurücknehmen */
    turn: 0, turnT: 0,                      /* 1 = ich bin dran (wärmeres Licht von unten), 0 = jemand anderes */
    mx: 0, my: 0, tx: 0, ty: 0, fps: 0, scale: 1
  };
  /* bis zu vier Wellen gleichzeitig: x, y (Shader-Koordinaten), r Radius, s Stärke, v Tempo, k Abklingen */
  var RN = 4, R = [], ripU = new Float32Array(RN * 4);
  (function () { for (var i = 0; i < RN; i++) R.push({ x: 0, y: 0, r: 0, s: 0, v: .5, k: 2 }); })();
  var play = false;                        /* am Spieltisch (game, swap)? Dann malt der Shader Licht statt Farbe */
  var dirty = true;                        /* für das stehende Bild (Bremse): neu malen, wenn sich Farbe/Größe ändert */

  /* Bildschirmpunkt -> Shader-Koordinaten (Mitte = 0, Diagonale = 1, y nach oben) */
  function toUV(x, y) {
    var W = win.innerWidth || 1, H = win.innerHeight || 1, dg = Math.sqrt(W * W + H * H);
    return [(x - W / 2) / dg, -(y - H / 2) / dg];
  }
  /* Welle ab einem Bildschirmpunkt (ohne Punkt: Mitte). str 0…1, big = breit und langsam ausrollend */
  function ripple(x, y, str, big) {
    if (!FX.power() || FX.lite()) return;
    var uv = x == null ? [0, 0] : toUV(x, y), i, best = R[0];
    for (i = 1; i < RN; i++) if (R[i].s < best.s) best = R[i];
    if (best.s > str * 1.6) return;          /* alle Plätze mit Größerem belegt */
    best.x = uv[0]; best.y = uv[1]; best.r = 0; best.s = clamp(str, 0, 1.2);
    best.v = big ? .62 : .46; best.k = big ? 1.5 : 2.5;
    start();
  }

  /* ---------- WebGL ---------- */
  var gl = null, prog = null, U = {}, lost = false, glFail = false, progIter = 0;
  var VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  function fragSrc(deriv, iter) {
    return [
      deriv ? '#extension GL_OES_standard_derivatives : enable' : '',
      '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
      'uniform vec2 uRes,uOff;uniform float uT,uSpin,uZoom,uHeat,uJoy,uPlay,uTurn,uAmp,uGrain,uSeed,uCalm;',
      'uniform vec3 uA,uB,uC,uD,uFl;uniform vec4 uRip[4];',
      'float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}',
      'float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}',
      'void main(){',
      ' vec2 uv=(gl_FragCoord.xy-.5*uRes)/length(uRes);',
      ' vec2 raw=uv;',
      /* Wellen: jede schiebt die Farbe ein Stück nach außen und trägt einen hellen Kamm */
      ' float crest=0.;',
      ' for(int i=0;i<4;i++){vec4 r=uRip[i];vec2 d=uv-r.xy;float l=length(d);float x=l-r.z;',
      '  float wv=exp(-x*x*120.)*r.w;uv+=d/max(l,.0001)*wv*.045;crest+=wv;}',
      /* hintere Schicht: große, langsame Wolken. Sie geben Tiefe (Schatten) und verbiegen die vordere Schicht mit. */
      ' vec2 f=(uv-uOff*.35)*2.2;float tf=uT*.21;',
      ' f+=.6*vec2(sin(f.y*1.3+tf),cos(f.x*1.1-tf*.8));',
      ' f+=.32*vec2(sin(f.y*2.3-tf*1.3+1.7),cos(f.x*2.1+tf*1.1+.4));',
      ' float far=.5+.5*sin(f.x+f.y*1.2+uSpin*.5);',
      /* vordere Schicht: Strudel um die Mitte, dann mehrfach in sich selbst verbogen (Domain-Warping) */
      ' vec2 n=uv-uOff;float len=length(n);',
      ' float a=atan(n.y,n.x)+uSpin-(2.6+uHeat*1.2)*len+(far-.5)*.6;',
      ' vec2 q=vec2(cos(a),sin(a))*len*(5.4+uHeat*.6)*uZoom;',
      ' for(int i=1;i<' + (iter + 1) + ';i++){float k=float(i);',
      '  q.x+=.62/k*sin(k*1.45*q.y+uT*.47+.31*k)+.21;',
      '  q.y+=.62/k*cos(k*1.45*q.x-uT*.39+.73*k);}',
      ' float v=.5+.5*sin(q.x+q.y);',
      ' float w=.5+.5*sin(q.x*.7-q.y*1.3+uT*.21);',
      ' float s=v*(.78+.4*w)+(far-.5)*.16;',
      /* vier Farben mit gemalten Kanten; innerhalb jeder Fläche ein weicher Verlauf */
      ' float k1=smoothstep(.16,.36,s),k2=smoothstep(.5,.6,s);',
      ' float k3=smoothstep(.79,.85,s)*(1.-.86*smoothstep(.87,.95,s));',     /* Ader: schmaler leuchtender Saum, dahinter wieder ruhiger */
      ' vec3 c=mix(uA,uB,k1);c=mix(c,uC,k2);c=mix(c,uD,k3*(.85-.6*uCalm));',
      ' c*=.8+.36*s;',
      ' c*=1.-.32*k2*(1.-k2);',                                      /* dünne dunkle Naht an der Farbkante */
      ' c*=mix(.7,1.16,far);',                                       /* Wolkenschatten der hinteren Schicht */
      deriv ? [
        /* Licht von links oben auf „dicker Farbe“: die Steigung des Farbfelds hebt Kämme hervor */
        ' vec2 g=vec2(dFdx(s),dFdy(s))*length(uRes)*.017;',
        ' float lit=clamp(dot(g,vec2(-.55,.83)),-1.,1.);',
        ' c+=max(lit,0.)*.15*(uD+.12);c*=1.+min(lit,0.)*.3;'
      ].join('\n') : ' c+=smoothstep(.9,1.,v)*.1*(uD+.2);',
      ' float lm=dot(c,vec3(.299,.587,.114));',
      ' c=mix(vec3(lm),c,1.+uJoy*.5)*(1.+uJoy*.24);c+=uJoy*k3*.12*uD;',   /* Sieg: satter, heller, Glanz auf den Kämmen */
      ' vec2 fd=raw-uFl.xy;vec3 fl=uFl.z*vec3(1.,.5,.12)*exp(-dot(fd,fd)*8.)*(.5+.7*v);',   /* Aufflammen */
      ' vec3 cr=crest*(.14+uD*.24);',
      ' float rl=length(raw);',
      /* Menü: gemalte Farbe mit Vignette */
      ' vec3 paint=c*(1.-.34*smoothstep(.26,.64,rl))*(1.-.22*uCalm)+cr+fl;',
      /* Spieltisch: Lichtkarte für soft-light – 0.5 lässt den Tisch, wie er ist; darüber Licht, darunter Schatten */
      ' float lf=s*.6+far*.4;',
      ' vec3 lt=vec3(.5)+(lf-.5)*uAmp+(c-lm)*.4+cr*1.5+fl*.9;',
      ' lt-=.1*smoothstep(.2,.62,rl);',
      ' lt+=uTurn*.1*smoothstep(.02,-.44,raw.y)*vec3(1.,.9,.72)-(1.-uTurn)*.02;',   /* ich bin dran: warmes Licht von unten */
      ' c=mix(paint,lt,uPlay);',
      /* Filmkorn (lebt mit) und Dithering gegen Farbstufen */
      ' c+=(hash(gl_FragCoord.xy+uSeed)-.5)*uGrain+(ign(gl_FragCoord.xy)-.5)*(2./255.);',
      ' gl_FragColor=vec4(c,1.);}'
    ].join('\n');
  }
  function sh(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  }
  function build(deriv, iter) {
    var pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fragSrc(deriv, iter)));
    gl.bindAttribLocation(pr, 0, 'p');
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) || 'link');
    return pr;
  }
  function initGL() {
    if (glFail) return false;
    try {
      var o = { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false };
      gl = gl || cv.getContext('webgl', o) || cv.getContext('experimental-webgl', o);
      if (!gl) throw new Error('kein WebGL');
      var iter = FX.power() > 1 ? 5 : 4, deriv = !!gl.getExtension('OES_standard_derivatives');
      try { prog = build(deriv, iter); } catch (e1) { if (!deriv) throw e1; prog = build(false, iter); }   /* ohne Relief-Licht noch einmal */
      progIter = iter;
      gl.useProgram(prog);
      var buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);   /* ein großes Dreieck */
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      ['uRes', 'uOff', 'uT', 'uSpin', 'uZoom', 'uHeat', 'uJoy', 'uPlay', 'uTurn', 'uCalm', 'uAmp', 'uGrain', 'uSeed', 'uA', 'uB', 'uC', 'uD', 'uFl', 'uRip'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
      lost = false; dirty = true;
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
  cv.addEventListener('webglcontextrestored', function () { lost = false; prog = null; if (initGL()) { cw = ch = 0; size(); start(); } }, false);

  /* Rechen-Auflösung: halbe Bildschirm-Auflösung (Stufe 1: gut ein Drittel), gedeckelt. Wird das Gerät langsam,
   * schrumpft sie schrittweise (S.scale) – das Bild wird nur weicher, nicht ruckelig. */
  var cw = 0, ch = 0;
  function size() {
    var p = FX.power();
    if (!p) return;
    var W = win.innerWidth || 1, H = win.innerHeight || 1, L = Math.max(W, H);
    var m = Math.min(L * (p > 1 ? .5 : .36), p > 1 ? 600 : 380) * S.scale, k = m / L;
    var w = Math.max(16, Math.round(W * k)), h = Math.max(16, Math.round(H * k));
    if (w === cw && h === ch) return;
    cw = cv.width = w; ch = cv.height = h;
    if (gl && prog) gl.viewport(0, 0, w, h);
    dirty = true;
  }
  var szT = 0;
  win.addEventListener('resize', function () { clearTimeout(szT); szT = setTimeout(function () { size(); measureSpot(true); start(); }, 150); });

  /* ---------- Schleife ----------
   * Ruhig fließend: 30 Bilder/s (am Tisch 24; Stufe 1: 20 bzw. 15). Solange etwas passiert (Welle, Schwung, Flamme,
   * Sieg, Parallaxe): jedes Bild. Versteckter Tab und Stufe 0: schläft. Bremse (fx-lite): ein stehendes Bild. */
  var looping = false, accT = 0, lastNow = 0, drew = false, ema = 0, emaN = 0, slow = 0, fast = 0, raises = 0, fpsT = 0, fpsN = 0;
  function start() {
    if (looping || !FX.power() || doc.visibilityState === 'hidden') return;
    if (play && FX.lite()) return;           /* am Tisch ruht der Wirbel dann ganz (per CSS ausgeblendet) */
    if (!ready()) return;
    if (FX.lite()) { if (dirty) { update(0); draw(); } return; }
    looping = true; accT = 1; lastNow = 0; drew = false;
    FX.tick(frame);
  }
  /* Programm passend zur Stufe bereit (Stufe 1 rechnet eine Verbiege-Runde weniger) und Leinwand in der richtigen Größe? */
  function ready() {
    if (lost || glFail) return false;
    if (!prog || progIter !== (FX.power() > 1 ? 5 : 4)) { prog = null; if (!initGL()) return false; cw = ch = 0; }
    size();
    return !!prog;
  }
  function busy() {
    var i;
    for (i = 0; i < RN; i++) if (R[i].s > .012) return true;
    return Math.abs(S.kick) > .02 || S.flare > .02 || S.hot > .03 || Math.abs(S.z) > .0015 || Math.abs(S.zv) > .004 ||
      S.joy > .04 || S.heat > .05 || Math.abs(S.calmT - S.calm) > .02 || Math.abs(S.tx - S.mx) + Math.abs(S.ty - S.my) > .012 || Math.abs(S.turnT - S.turn) > .02;
  }
  function frame(dt, now) {
    var p = FX.power();
    if (!p || !prog || lost || doc.visibilityState === 'hidden' || FX.lite()) {
      looping = false;
      if (p && prog && !lost && FX.lite() && !play) { dirty = true; update(0); draw(); }   /* Bremse zog gerade an: ein letztes, stehendes Bild */
      return false;
    }
    /* Messung: Wie lange dauert das Bild NACH einem gemalten Bild? Daran hängt die Rechen-Auflösung. */
    if (lastNow && drew) {
      var iv = now - lastNow;
      if (iv < 250) { ema = emaN ? ema + (iv - ema) * .12 : iv; emaN++; }
      if (emaN >= 40) {
        emaN = 0;
        if (ema > 23) { fast = 0; if (++slow >= 2 && S.scale > .52) { slow = 0; S.scale = Math.max(.5, S.scale * .75); size(); } }
        else if (ema < 17.6) { slow = 0; if (++fast >= 12 && S.scale < 1 && raises < 2) { fast = 0; raises++; S.scale = Math.min(1, S.scale / .85); size(); } }
        else { slow = 0; fast = 0; }
      }
    }
    lastNow = now; drew = false;
    accT += dt;
    var step = busy() ? 0 : play ? (p > 1 ? 1 / 24.5 : 1 / 15.5) : (p > 1 ? 1 / 31 : 1 / 21);
    if (accT < step) return;
    var d = Math.min(accT, .12);
    accT = 0;
    update(d);
    draw();
    drew = true;
    fpsN++;
    if (now - fpsT > 1000) { S.fps = Math.round(fpsN * 1000 / (now - fpsT)); fpsT = now; fpsN = 0; }
  }
  function update(d) {
    var i, k, r, act = 0;
    /* Spannung, Siegesfreude und Verlierer-Grau halten kurz an und klingen dann ab */
    if (S.heatHold > 0) S.heatHold -= d; else S.heat += (0 - S.heat) * Math.min(1, d * .5);
    if (S.joyHold > 0) S.joyHold -= d; else { S.joy *= Math.exp(-d * .7); if (S.joy < .002) S.joy = 0; }
    if (S.dimHold > 0) S.dimHold -= d; else { S.dim *= Math.exp(-d * .8); if (S.dim < .002) S.dim = 0; }
    S.hot *= Math.exp(-d * 1.15); if (S.hot < .002) S.hot = 0;
    S.flare *= Math.exp(-d * 1.7); if (S.flare < .002) S.flare = 0;
    S.kick *= Math.exp(-d * 2.2);
    for (i = 0; i < RN; i++) {
      r = R[i];
      if (r.s <= 0) continue;
      r.r += d * r.v; r.s *= Math.exp(-d * r.k);
      if (r.s < .004 || r.r > 1.3) r.s = 0;
      act += r.s;
    }
    /* Zoom-Feder (schwingt leicht über) – in kleinen Schritten, damit sie auch bei 20 Bildern/s stabil bleibt */
    var n = Math.max(1, Math.ceil(d * 90)), h = d / n;
    for (i = 0; i < n; i++) { S.zv += (-58 * S.z - 6.4 * S.zv) * h; S.z += S.zv * h; }
    S.turn += (S.turnT - S.turn) * Math.min(1, d * 1.7);
    S.calm = d ? S.calm + (S.calmT - S.calm) * Math.min(1, d * 2.2) : S.calmT;
    var sp = (play ? .58 : .7) * (1 + S.heat * 1.1 + S.joy * 1.3) * (1 - S.dim * .5) + act * 1.3 + Math.abs(S.kick) * 1.2;
    S.t += d * sp;
    S.spin += d * (.04 + S.heat * .05 + S.joy * .12) * (1 - S.dim * .6) + S.kick * d * 1.7;
    S.mx += (S.tx - S.mx) * Math.min(1, d * 3); S.my += (S.ty - S.my) * Math.min(1, d * 3);
    /* Farben gleiten zum Ziel (Tischwechsel blendet weich über) */
    k = Math.min(1, d * 1.8);
    for (i = 0; i < NP; i++) pal[i] += (palT[i] - pal[i]) * k;
  }
  var out = new Float32Array(NP);
  function draw() {
    var i, h = clamp(S.hot * .85 + S.heat * .16, 0, .9), dm = 1 - S.dim * .4, p = FX.power();
    for (i = 0; i < NP; i++) out[i] = mix(pal[i], HOT[i], h) * dm;
    /* verloren: Farbe sackt Richtung Grau */
    if (S.dim > .01) for (i = 0; i < NP; i += 3) { var g = (out[i] + out[i + 1] + out[i + 2]) / 3, s = S.dim * .72; out[i] = mix(out[i], g, s); out[i + 1] = mix(out[i + 1], g, s); out[i + 2] = mix(out[i + 2], g, s); }
    for (i = 0; i < RN; i++) { ripU[i * 4] = R[i].x; ripU[i * 4 + 1] = R[i].y; ripU[i * 4 + 2] = R[i].r; ripU[i * 4 + 3] = R[i].s; }
    gl.uniform2f(U.uRes, cw, ch);
    gl.uniform2f(U.uOff, S.mx * .04, -S.my * .04);
    gl.uniform1f(U.uT, S.t); gl.uniform1f(U.uSpin, S.spin);
    gl.uniform1f(U.uZoom, 1 + S.z + .035 * Math.sin(S.t * .31));          /* atmet langsam */
    gl.uniform1f(U.uHeat, S.heat); gl.uniform1f(U.uJoy, S.joy);
    gl.uniform1f(U.uPlay, play ? 1 : 0); gl.uniform1f(U.uTurn, play ? S.turn : 0); gl.uniform1f(U.uCalm, S.calm);
    gl.uniform1f(U.uAmp, (light ? .34 : .5) * (1 - S.dim * .35));
    gl.uniform1f(U.uGrain, FX.lite() ? 0 : play ? .012 : p > 1 ? .03 : .018);
    gl.uniform1f(U.uSeed, (S.t * 61.7) % 289);
    gl.uniform3f(U.uA, out[0], out[1], out[2]); gl.uniform3f(U.uB, out[3], out[4], out[5]);
    gl.uniform3f(U.uC, out[6], out[7], out[8]); gl.uniform3f(U.uD, out[9], out[10], out[11]);
    gl.uniform3f(U.uFl, S.fx, S.fy, S.flare);
    gl.uniform4fv(U.uRip, ripU);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    dirty = false;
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
    if (!play || !FX.power()) { if (spotKey) { spotKey = ''; spot.classList.remove('fxa-on'); } S.turnT = 0; return; }
    var n = turnNode(), x, y, key;
    if (n) {
      var c = FX.centerOf(n);
      x = c.x; y = c.y; key = 'o' + Math.round(x) + ':' + Math.round(y);
    } else {
      var me = doc.querySelector('.tbar.me');
      if (me && me.offsetParent) { x = win.innerWidth / 2; y = win.innerHeight * .86; key = 'me' + win.innerWidth + ':' + win.innerHeight; }
    }
    if (!key) { if (spotKey) { spotKey = ''; spot.classList.remove('fxa-on'); } S.turnT = 0; return; }
    if (key === spotKey && !force) return;
    /* Zugwechsel: das Licht kippt weich um (unten warm = ich), vom neuen Spieler rollt eine leise Welle über den Tisch */
    if (key !== spotKey) { S.turnT = n ? 0 : 1; ripple(x, y, n ? .2 : .3, true); }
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
  var hitAt = 0, lastPt = null, lastPtAt = 0;
  /* Wo ist gerade etwas passiert? (letzte Kartenlandung, höchstens 1,5 s alt) – dort entspringen Wellen und Flammen */
  function origin() { return lastPt && Date.now() - lastPtAt < 1500 ? lastPt : null; }
  /* o: pulse (0…1 Welle im Wirbel), hot (Feuerfarbe), flare (Flamme am Ort), dim (grau absacken) + dhold, joy (Farbrausch) + jhold,
   *    heat (Spannung) + hold, flash [r,g,b] + fa, ca, punch (Faktor), kick (Drehschwung, Vorzeichen = Richtung), zoom (Feder-Stoß), x, y */
  function hit(o) {
    var p = FX.power();
    if (!p) return;
    var now = Date.now(), fresh = now - hitAt > 380, at = o.x != null ? { x: o.x, y: o.y } : origin();
    if (o.pulse) ripple(at ? at.x : null, at ? at.y : null, o.pulse, true);
    if (o.hot) S.hot = Math.max(S.hot, o.hot);
    if (o.flare) { var uv = at ? toUV(at.x, at.y) : [0, 0]; S.fx = uv[0]; S.fy = uv[1]; S.flare = Math.max(S.flare, o.flare); }
    if (o.dim) { S.dim = Math.max(S.dim, o.dim); S.dimHold = Math.max(S.dimHold, o.dhold || 0); }
    if (o.joy) { S.joy = Math.max(S.joy, o.joy); S.joyHold = Math.max(S.joyHold, o.jhold || 0); S.dim = 0; S.dimHold = 0; }
    if (o.kick) S.kick = Math.abs(o.kick) > Math.abs(S.kick) ? o.kick : S.kick;
    if (o.zoom) S.zv += o.zoom;
    if (o.heat) { S.heat = Math.min(1, Math.max(S.heat, o.heat)); S.heatHold = Math.max(S.heatHold, o.hold || 2.5); }
    if (!looping) start();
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
      case 'burn': hit({ pulse: 1, hot: 1, flare: 1, kick: 1, zoom: -.5, flash: FIRE, fa: .2, ca: 1, punch: 1.016 }); break;
      case 'win': hit({ pulse: 1, kick: 1.2, zoom: -.7, joy: 1, jhold: 3.2, flash: FX.accent(), fa: .2, ca: .6, punch: 1.02, heat: .5, hold: 2 }); break;
      case 'lose': case 'wahwah': hit({ pulse: .45, dim: 1, dhold: 2.6, zoom: .35, punch: .986 }); break;
      case 'over': hit({ pulse: .8, kick: .6, zoom: -.4, joy: .5, jhold: 1.2, flash: FX.accent(), fa: .13, punch: 1.012 }); break;
      case 'complete': hit({ pulse: .75, kick: .5, zoom: -.35, joy: .6, jhold: 1, flash: FX.accent(), fa: .13, ca: .4, punch: 1.012 }); break;
      case 'sweep': hit({ pulse: .55, kick: .5, punch: 1.008 }); break;
      case 'stamp': hit({ pulse: .65, zoom: -.3, ca: .6, punch: 1.012 }); break;
      case 'gong': hit({ pulse: .6, kick: .4, ca: .5 }); break;
      case 'trump': case 'chord': hit({ pulse: .4, kick: .3 }); break;
      case 'pickup': hit({ pulse: .3, dim: .4, dhold: .5 }); break;
      case 'timeout': hit({ dim: .6, dhold: .6 }); break;
      /* es wird eng: Herzschlag, letzte Sekunden, Schlag auf Schlag */
      case 'heartbeat': hit({ pulse: .32, heat: 1, hold: 3.5, zoom: -.18 }); break;
      case 'tick': hit({ heat: .75, hold: 1.6 }); break;
      case 'slap': case 'beat': hit({ heat: Math.min(.8, S.heat + .16), hold: 2.2 }); break;
    }
  });
  FX.on('word', function () { hit({ pulse: .8, kick: .5, zoom: -.3, ca: .7, punch: 1.012 }); });
  /* Karte landet: kleine Welle genau dort (beim Austeilen gedrosselt, damit es kein Flimmern wird) */
  var landAt = 0;
  FX.on('land', function (d) {
    var t = d && d.to;
    if (!t || !FX.power()) return;
    var now = Date.now(), x = t.x + (t.w || 0) / 2, y = t.y + (t.h || 0) / 2;
    lastPt = { x: x, y: y }; lastPtAt = now;
    if (now - landAt < 110) return;
    landAt = now;
    ripple(x, y, play ? .34 : .28, false);
  });
  FX.on('shake', function (d) {
    var s = clamp((d.px || 4) / 9, .25, 1), at = origin();
    hit({ pulse: s, kick: (Math.random() < .5 ? -1 : 1) * s * .5, zoom: -.25 * s, x: at ? at.x : null, y: at ? at.y : null });
  });
  FX.on('bad', function () { hit({ dim: .3, dhold: .15 }); });
  FX.on('hap', function (d) {
    /* ich bin dran: Licht kippt sofort zu mir, eine breite Welle rollt von unten herein */
    if (d.kind === 'turn' && play) { S.turnT = 1; ripple(win.innerWidth / 2, win.innerHeight * .9, .42, true); start(); }
  });
  var ORDER = { start: 0, connect: 1, lobby: 2, swap: 3, game: 4 };
  function syncScreen() {
    var s = FX.screen();
    play = s === 'game' || s === 'swap';
    S.calmT = s === 'lobby' || s === 'connect' ? (dsColors() ? .55 : 1) : 0;
    back.classList.toggle('fxa-play', play);
    top.classList.toggle('fxa-play', play);
    dirty = true;
    if (palReady) readColors();              /* Menü und Tisch können verschiedene Paletten haben */
    spotLoop();
  }
  /* Bildschirmwechsel: der Wirbel dreht mit Schwung weiter (vorwärts rechts-, rückwärts linksherum), der Zoom federt
   * durch und eine breite Welle läuft aus der Mitte – der Hintergrund „blättert“ mit um. */
  FX.on('screen', function (d) {
    syncScreen();
    if (!FX.power()) return;
    var fwd = (ORDER[d.id] || 0) >= (ORDER[d.was] || 0) ? 1 : -1;
    hit({ pulse: play ? .5 : .7, kick: fwd * 1.5, zoom: fwd * -.6 });
    start();
  });
  FX.on('design', function () { readColors(); hit({ pulse: .5, kick: .6 }); });
  FX.on('level', function (d) {
    if (!d.power) { caClear(); clearInterval(spotT); spotT = 0; spotKey = ''; spot.classList.remove('fxa-on'); return; }
    cw = ch = 0; dirty = true;
    ready();
    buildDust(); buildGrain(); readColors(); syncScreen(); start();
  });
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState !== 'hidden') start(); });
  /* Spielwechsel in der Lobby ändert die Glutfarbe ohne eigenes Ereignis: im Menü gelegentlich nachsehen */
  setInterval(function () {
    if (play || !FX.power() || doc.visibilityState === 'hidden') return;
    var ds = dsColors(), key = ds ? ds[0].join() + '|' + ds[1].join() : '';
    if (key !== dsKey) { readColors(); hit({ pulse: .5, kick: .6 }); }
  }, 1300);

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

  win.FXAtmo = { hit: hit, ripple: ripple, state: S, info: function () { return { w: cw, h: ch, scale: S.scale, fps: S.fps, gl: !!prog, lite: FX.lite(), play: play }; } };
})();
