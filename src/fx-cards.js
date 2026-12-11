/* fx-cards – die Karten selbst fühlen sich lebendig an (Vorbild Balatro):
 *   1. Neigung zum Zeiger/Finger mit mitwanderndem Glanzlicht und weichem Zurückfedern
 *   2. Folien-Schimmer in drei Editionen (Foil, Holo, Polychrome) als reine CSS-Schichten
 *   3. gelegentlicher Glanzstreifen auf Kartenrücken
 *   4. Leben in der Hand: Nachbarn weichen aus, Randlicht spielbarer Karten (CSS), Schweben (CSS)
 *   5. Glanz-Schwenk auf fliegenden Karten, Schein um die Karte am Finger
 * Dazu bekommt jede offene Karte eine Schicht <i class="fxc-o"> (siehe fx-cards.css). Karten werden ständig neu
 * gebaut – deshalb hängt alles per Delegation am Dokument und ein MutationObserver setzt die Schicht nach.
 * Juice gehören transform und opacity der Karten; hier werden nur rotate, scale und translate geschrieben.
 * Neigung in der Hand: echte Tiefe (perspective) bekommt nur der Elternknoten der EINEN Karte unter dem Zeiger und
 * nur, solange sie geneigt ist – so entsteht keine Ebene je Handkarte (das war es, was in der Hand flackerte). */
(function () {
  'use strict';
  var doc = document, win = window, FXK = win.FX;
  if (!FXK || !doc.body) return;
  var root = doc.documentElement;

  /* ---------- Schicht und Edition ---------- */
  var ctxAt = -1, ctxGame = '', ctxTrump = '';
  function ctx() {
    var now = win.performance.now();
    if (now - ctxAt < 200) return;
    ctxAt = now;
    ctxGame = FXK.game();
    var s = FXK.snap();
    ctxTrump = ctxGame === 'durak' && s && s.view && s.view.trump ? String(s.view.trump) : '';
  }
  function kid(card, cls) {
    for (var c = card.firstElementChild; c; c = c.nextElementSibling) if (c.classList.contains(cls)) return c;
    return null;
  }
  /* Edition: Joker und die 10 (KARMA) = Polychrome, Wirkungskarten / Trumpf = Holo, Bildkarten = Foil */
  function edition(card) {
    var cl = card.classList;
    if (cl.contains('back')) return '';
    if (cl.contains('jk')) return 'fxc-poly';
    var id = card.getAttribute('data-card') || '';
    ctx();
    if (ctxGame === 'durak') { if (ctxTrump && id.charAt(0) === ctxTrump) return 'fxc-holo'; }
    else if (kid(card, 'fxi')) return parseInt(id.slice(1), 10) === 10 ? 'fxc-poly' : 'fxc-holo';
    return cl.contains('fc') ? 'fxc-foil' : '';
  }
  function layer(card, make) {
    var o = card._fxc;
    if (!o || o.parentNode !== card) o = card._fxc = kid(card, 'fxc-o');
    if (!o && make) {
      o = doc.createElement('i');
      o.className = 'fxc-o';
      o.setAttribute('aria-hidden', 'true');
      o.innerHTML = '<b></b><s></s><u></u>';
      card.appendChild(o);
      card._fxc = o;
      card._fxe = '';
    }
    return o;
  }
  function deco(card, force) {
    if (!card.classList || !card.classList.contains('card')) return null;
    var back = card.classList.contains('back');
    if (back && !force) return null;
    var o = layer(card, true), ed = edition(card);
    if (card._fxe !== ed) {
      if (card._fxe) o.classList.remove(card._fxe);
      o.classList.remove('fxc-foil', 'fxc-holo', 'fxc-poly');
      if (ed) o.classList.add(ed);
      card._fxe = ed;
    }
    return o;
  }
  function decoIn(n, force) {
    if (!n || n.nodeType !== 1) return;
    if (n.classList.contains('card')) { deco(n, force); return; }
    if (!n.firstElementChild || n.classList.contains('fxc-o')) return;
    var l = n.getElementsByClassName('card');
    for (var i = 0; i < l.length; i++) deco(l[i], force);
  }
  function decoAll() { if (FXK.power()) decoIn(doc.body); }

  if (win.MutationObserver) new MutationObserver(function (ms) {
    if (!FXK.power()) return;
    try {
      for (var i = 0; i < ms.length; i++) {
        var m = ms[i], t = m.target;
        if (m.type === 'attributes') { if (t.classList.contains('card')) { t._fxe = null; deco(t); } continue; }
        if (t.nodeType === 1 && t.classList.contains('fxc-o')) continue;
        /* Karte neu beschriftet (innerHTML): Schicht wieder anhängen */
        if (t.nodeType === 1 && t.classList.contains('card')) { if (m.removedNodes.length) deco(t); continue; }
        for (var j = 0; j < m.addedNodes.length; j++) decoIn(m.addedNodes[j]);
      }
    } catch (e) { console.error(e); }
  }).observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-card'] });

  /* ---------- Neigung zum Zeiger ---------- */
  var MAXDEG = 23, live = [], cur = null, ticking = false;
  var ptr = { x: 0, y: 0, down: false, moved: false, x0: 0, y0: 0, type: 'mouse', inside: false };
  function isSC(n) {
    if (!n || n === doc.body) return false;
    var cs = win.getComputedStyle(n);
    return cs.transform !== 'none' || (cs.position !== 'static' && cs.zIndex !== 'auto') || cs.perspective !== 'none' || +cs.opacity < 1;
  }
  /* Tiefe am Elternknoten ist nur sicher, wenn er (oder als Einzelkind sein Elternknoten) ohnehin schon eine eigene
   * Stapel-Ebene bildet – sonst könnte perspective die Reihenfolge überlappender Karten ändern. */
  function canDeep(card) {
    var p = card.parentElement;
    if (!p) return false;
    if (isSC(p)) return true;
    var g = p.parentElement;
    return !!g && g.children.length === 1 && isSC(g);
  }
  function okCard(c) {
    if (!c || !c.classList || !c.isConnected) return false;
    var cl = c.classList;
    if (cl.contains('back') || cl.contains('lifted') || cl.contains('jhide') || cl.contains('inflight') || cl.contains('ghost')) return false;
    if (c.closest('#fx')) return false;
    return true;
  }
  function cardAt(t) {
    var c = t && t.closest ? t.closest('.card') : null;
    return okCard(c) ? c : null;
  }
  function measure(it) {
    var r = it.card.getBoundingClientRect();
    it.cx = r.left + r.width / 2; it.cy = r.top + r.height / 2;
    it.hw = Math.max(8, r.width / 2); it.hh = Math.max(8, r.height / 2);
    it.at = win.performance.now();
  }
  function enter(card, from) {
    var it = null, i;
    for (i = 0; i < live.length; i++) if (live[i].card === card) it = live[i];
    if (!it) {
      it = { card: card, x: 0, y: 0, vx: 0, vy: 0, k: 0, vk: 7, tx: 0, ty: 0, on: 1, deep: false, pp: null, o: null, sr: '', ss: '', sv: '' };
      if (from) { it.x = from.x; it.y = from.y; it.k = from.k; }
      it.o = deco(card) || layer(card, true);
      it.deep = canDeep(card);
      if (it.deep) { it.pp = card.parentElement; it.pp.classList.add('fxc-pp'); }
      card.classList.add('fxc-tilt');
      it.o.classList.add('fxc-on');
      it.small = card.classList.contains('mini');
      live.push(it);
    }
    it.on = 1;
    measure(it);
    cur = it;
    neighbours(card);
    if (!ticking) { ticking = true; FXK.tick(step); }
    return it;
  }
  function leave() {
    if (cur) { cur.on = 0; cur.tx = 0; cur.ty = 0; cur = null; }
    neighbours(null);
  }
  function drop(it) {
    var c = it.card;
    c.style.rotate = ''; c.style.scale = ''; c.style.translate = '';
    c.classList.remove('fxc-tilt');
    if (it.o) { it.o.classList.remove('fxc-on'); it.o.style.removeProperty('--fxc-px'); it.o.style.removeProperty('--fxc-py'); it.o.style.removeProperty('--fxc-k'); }
    if (it.pp) {
      /* Tiefe erst abschalten, wenn keine andere geneigte Karte denselben Elternknoten braucht */
      var used = false;
      for (var i = 0; i < live.length; i++) if (live[i] !== it && live[i].pp === it.pp) used = true;
      if (!used) it.pp.classList.remove('fxc-pp');
    }
    if (cur === it) cur = null;
  }
  function r2(v) { return Math.round(v * 100) / 100; }
  function step(dt) {
    try { return step2(dt); } catch (e) { console.error(e); ticking = false; return false; }
  }
  function step2(dt) {
    for (var i = live.length - 1; i >= 0; i--) {
      var it = live[i], c = it.card;
      if (!c.isConnected) {
        /* neu gerendert, während der Zeiger still steht: die Karte, die jetzt darunter liegt, übernimmt die Neigung */
        var was = it === cur;
        live.splice(i, 1); drop(it);
        if (was && ptr.inside && ptr.type === 'mouse' && !ptr.down && FXK.power()) {
          var n = cardAt(doc.elementFromPoint(ptr.x, ptr.y));
          if (n) { var ni = enter(n, it); aim(ni); }
          else neighbours(null);
        }
        continue;
      }
      if (it.on && (c.classList.contains('lifted') || c.classList.contains('jhide'))) { it.on = 0; it.tx = it.ty = 0; if (cur === it) { cur = null; neighbours(null); } }
      /* Feder: folgt dem Zeiger mit etwas Schwung, pendelt beim Loslassen wie Gelee aus */
      var K = it.on ? 250 : 140, D = it.on ? 17 : 8.5;
      it.vx += ((it.tx - it.x) * K - it.vx * D) * dt; it.x += it.vx * dt;
      it.vy += ((it.ty - it.y) * K - it.vy * D) * dt; it.y += it.vy * dt;
      it.vk += ((it.on - it.k) * 260 - it.vk * 16) * dt; it.k += it.vk * dt;
      if (!it.on && Math.abs(it.x) < .004 && Math.abs(it.y) < .004 && Math.abs(it.k) < .01 && Math.abs(it.vk) < .05 && Math.abs(it.vx) + Math.abs(it.vy) < .05) { live.splice(i, 1); drop(it); continue; }
      var len = Math.sqrt(it.x * it.x + it.y * it.y), k = FXK.clamp(it.k, -.3, 1.4), s;
      if (it.deep) s = len < .002 ? '' : r2(-it.y / len) + ' ' + r2(it.x / len) + ' 0 ' + r2(Math.min(len, 1.3) * MAXDEG * (it.small ? .7 : 1)) + 'deg';
      else s = Math.abs(it.x) < .004 ? '' : r2(it.x * 4) + 'deg';   // ohne Tiefe: nur ein Hauch Drehung, den Rest macht das Glanzlicht
      if (s !== it.sr) { c.style.rotate = s; it.sr = s; }
      s = Math.abs(k) < .004 ? '' : String(Math.round((1 + (it.small ? .12 : .09) * k) * 1000) / 1000);
      if (s !== it.ss) { c.style.scale = s; c.style.translate = s ? '0 ' + r2(-4.5 * k) + '%' : ''; it.ss = s; }
      s = r2(it.x) + '|' + r2(it.y) + '|' + r2(k);
      if (s !== it.sv && it.o) {
        it.sv = s;
        it.o.style.setProperty('--fxc-px', String(r2(it.x)));
        it.o.style.setProperty('--fxc-py', String(r2(it.y)));
        it.o.style.setProperty('--fxc-k', String(r2(FXK.clamp(k, 0, 1))));
      }
    }
    if (!live.length) { ticking = false; return false; }
  }
  function aim(it) {
    it.tx = FXK.clamp((ptr.x - it.cx) / it.hw, -1, 1);
    it.ty = FXK.clamp((ptr.y - it.cy) / it.hh, -1, 1);
  }
  /* Nachbarn in der Hand rücken ein Stück zur Seite (nur Maus). Die Reihenfolge steht in --i / _i, nicht im DOM. */
  var nbHand = null;
  function neighbours(card) {
    var hc = card && ptr.type === 'mouse' ? card.closest('.hc') : null, hand = hc ? hc.parentNode : null, i, l, c, d;
    if (nbHand && nbHand !== hand) {
      l = nbHand.children;
      for (i = 0; i < l.length; i++) l[i].classList.remove('fxc-nl', 'fxc-nr', 'fxc-nl2', 'fxc-nr2');
    }
    nbHand = hand;
    if (!hand || !hand.classList.contains('hand')) { nbHand = null; return; }
    l = hand.children;
    for (i = 0; i < l.length; i++) {
      c = l[i]; d = (c._i == null ? i : c._i) - (hc._i == null ? 0 : hc._i);
      c.classList.toggle('fxc-nl', d === -1); c.classList.toggle('fxc-nr', d === 1);
      c.classList.toggle('fxc-nl2', d === -2); c.classList.toggle('fxc-nr2', d === 2);
    }
  }
  function track(e) {
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.type = e.pointerType || 'mouse'; ptr.inside = true;
  }
  function hover(e) {
    if (!FXK.power()) { if (cur) leave(); return; }
    /* während gezogen wird, gehört die Bewegung dem Spiel */
    if (ptr.down && ptr.moved) { if (cur) leave(); return; }
    if (ptr.type !== 'mouse' && !ptr.down) { if (cur) leave(); return; }
    var c = cardAt(e.target);
    if (cur && c !== cur.card) {
      /* am Rand nicht zappeln: solange der Zeiger im gemessenen Feld der Karte bleibt und nichts anderes darüber liegt */
      if (!c && cur.card.isConnected && Math.abs(ptr.x - cur.cx) <= cur.hw && Math.abs(ptr.y - cur.cy) <= cur.hh) c = cur.card;
      else leave();
    }
    if (!c) return;
    if (!cur) enter(c);
    else if (win.performance.now() - cur.at > 450) measure(cur);
    aim(cur);
  }
  doc.addEventListener('pointermove', function (e) {
    try {
      track(e);
      if (ptr.down && !ptr.moved && Math.abs(e.clientX - ptr.x0) + Math.abs(e.clientY - ptr.y0) > 9) ptr.moved = true;
      hover(e);
    } catch (err) { console.error(err); }
  }, { capture: true, passive: true });   // vor dem Spiel: beim Start des Ziehens steht „moved“ dann schon
  doc.addEventListener('pointerdown', function (e) {
    try {
      track(e);
      ptr.down = true; ptr.moved = false; ptr.x0 = e.clientX; ptr.y0 = e.clientY;
      hover(e);
    } catch (err) { console.error(err); }
  }, { capture: true, passive: true });
  function up(e) {
    ptr.down = false; ptr.moved = false;
    if (e && e.pointerType && e.pointerType !== 'mouse') { ptr.inside = false; if (cur) leave(); }
  }
  doc.addEventListener('pointerup', up, true);
  doc.addEventListener('pointercancel', up, true);
  root.addEventListener('pointerleave', function () { ptr.inside = false; if (cur) leave(); });
  win.addEventListener('blur', function () { ptr.inside = false; ptr.down = false; if (cur) leave(); });

  /* ---------- Fliegende Karten: Glanz-Schwenk; Karte am Finger: Schein ---------- */
  var flights = [];
  FXK.on('fly', function (d) {
    var n = d.node, p = FXK.power();
    if (!p || !n || !n.classList) return;
    /* beim Austeilen fliegen viele zugleich – dann kein Schwenk (keine Ebene je Klon) */
    var now = win.performance.now();
    while (flights.length && now - flights[0] > 320) flights.shift();
    flights.push(now);
    if (flights.length > (p > 1 ? 5 : 2)) return;
    decoIn(n, true);
    n.classList.add(n.querySelector('.jb-in') ? 'fxc-fl2' : 'fxc-fly');
  });
  FXK.on('fxnode', function (d) {
    var n = d.node;
    if (!FXK.power() || !n.classList.contains('jb')) return;
    decoIn(n);
    if (ptr.down && ptr.moved) n.classList.add('fxc-held');
  });

  /* ---------- Kartenrücken: ab und zu läuft ein Glanzstreifen über einen Stapel ---------- */
  var BACKS = '#stockCards .card.back:last-child, .dk-stack .card.back:last-child, .nr-stack .card.back:last-child, .my-table .card.back, .opp-row .card.back, .sw-down .card.back';
  var glintT = 0;
  function glint() {
    glintT = 0;
    var p = FXK.power();
    if (!p) return;
    if (doc.visibilityState !== 'hidden') {
      try {
        var l = doc.querySelectorAll(BACKS), vis = [], i;
        for (i = 0; i < l.length; i++) if (l[i].offsetParent && !l[i].classList.contains('jhide')) vis.push(l[i]);
        /* Stapel öfter als einzelne verdeckte Karten */
        var stacks = vis.filter(function (n) { return !n.closest('.my-table, .opp-row, .sw-down'); });
        var c = stacks.length && Math.random() < .6 ? FXK.pick(stacks) : vis.length ? FXK.pick(vis) : null;
        if (c) {
          var o = deco(c, true);
          o.classList.remove('fxc-glint');
          void o.offsetWidth;
          o.classList.add('fxc-glint');
          setTimeout(function () { o.classList.remove('fxc-glint'); }, 1300);
        }
      } catch (e) { console.error(e); }
    }
    plan();
  }
  function plan() {
    if (glintT || !FXK.power()) return;
    glintT = setTimeout(glint, FXK.power() > 1 ? FXK.rand(2600, 5200) : FXK.rand(5500, 9500));
  }

  /* ---------- Stufe ---------- */
  FXK.on('level', function (d) {
    if (!d.power) {
      for (var i = live.length - 1; i >= 0; i--) drop(live[i]);
      live.length = 0; cur = null;
      neighbours(null);
      if (glintT) { clearTimeout(glintT); glintT = 0; }
    } else { decoAll(); plan(); }
  });
  /* Trumpf steht erst nach dem Austeilen fest; Tisch-/Kartenwechsel baut Karten teils nicht neu */
  function redo() {
    if (!FXK.power()) return;
    ctxAt = -1;
    var l = doc.getElementsByClassName('card');
    for (var i = 0; i < l.length; i++) if (l[i]._fxc || !l[i].classList.contains('back')) { l[i]._fxe = null; deco(l[i], !!l[i]._fxc); }
  }
  FXK.on('screen', function () { setTimeout(redo, 60); setTimeout(redo, 1500); });
  FXK.on('snd', function (d) { if (d.name === 'trump') setTimeout(redo, 80); });

  decoAll();
  plan();
})();
