/* Naurang-Tisch (DESIGN.md 12 Naurang, 3 Gesten, 4.1 Grundregeln, 5.4/5.5 Tisch- und Endkarten-Muster, 14 Einbau).
 * Eigener Bildschirm #naurang im Spiel – KARMA (#game) und Durak (#durak) bleiben unberührt. app.js ruft
 * NaurangTisch(K) einmal auf und reicht seine Werkzeuge (K: el, $, rectOf, flatRect, cardFace, Snd, Hap, toast,
 * startPress …) herein. Die Sicht kommt aus NaurangEngine.viewFor (Kopf von naurang.js); gezogen wird nur über
 * session.act({t:'draw'|'take'|'discard'|'finish', …}).
 *
 * Grundsätze wie bei Durak (durak-ui.js): Rendern ist idempotent. Animiert wird nur, wenn view.seq um genau 1 steigt;
 * dann zeigt der Tisch bis zur Landung einen Zwischenstand (ov.S), danach den echten Stand. Ein Zeitablauf ({t:'auto'})
 * bringt seine früheren Schritte in ev.steps mit – sie laufen der Reihe nach vom Zwischenstand aus. Eigene Züge sind
 * optimistisch (pend): Die Karte fliegt sofort; lehnt der Host ab, fliegt sie zurück. Ein Tipp irgendwo kürzt laufende
 * Flüge (hurry 4); „Gemessen wird selten“: Lage einmal je Größe/Sitzordnung (L()). */
var NaurangTisch = function (K) {
  'use strict';
  var NE = window.NaurangEngine, J = K.J, Snd = K.Snd, Hap = K.Hap, doc = document;
  if (!NE || !J) return null;
  var $ = K.$, el = K.el, clear = K.clear, drop = K.drop, rectOf = K.rectOf, flatRect = K.flatRect, svgUse = K.svgUse, suitSvg = K.suitSvg;

  var SUIT_NAME = { S: 'Pik', H: 'Herz', D: 'Karo', C: 'Kreuz' };
  var SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
  var SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };          // abwechselnd schwarz/rot wie Durak
  var RANK_TXT = { 11: 'B', 12: 'D', 13: 'K', 14: 'A' };
  /* Anheben in der Hand: gewählt (−21 %, ×1,06), frisch gezogen (−8 %) */
  var LIFT = { sel: [-.21, 1.06], drawn: [-.08, 1], ok: [0, 1] };
  var LIFT_SCROLL = { sel: [-.15, 1.04], drawn: [-.06, 1], ok: [0, 1] };

  var cur = null, active = false;
  var ov = null;             // Zwischenstand während einer Animation: {S: Tischstand wie gezeigt, held, deal, down}
  var pend = null;           // eigener, noch unbestätigter Zug {seq, after, t, card, wrap, landed, fly}
  var peek = null;           // gezogene Karte am Blick-Punkt {b, id, phase, p, flip}
  var sel = null;            // gewählte Handkarte (Schritt discard)
  var handNodes = {}, handOrder = [], handTf = {}, handStep = 0, handScrolls = false, incoming = {}, handMode = '';
  var chips = {}, chipSig = {};
  var wordNode = null, stampNode = null, bubNode = null;
  var overShown = false, overAt = 0, overTimer = 0, endRun = null, scratchSeq = -1, sheetFull = false;
  var turnKey = '', tickSec = '', drumKey = '', rowsArmed = false, autoSeq = -1;
  var drawnId = null;        // frisch gezogene Karte (weißer Ring, gehoben) – bis ich ablege
  var lastDisc = null;       // zuletzt von mir abgelegte Karte (für „Genommen!“)
  var myTurns = 0, myTurnAt = 0, flipShown = '', afterSettle = null, rowsDone = {}, warned = '';
  var downAt = 0, drawMiss = 0;
  var tips = {};
  try { tips = JSON.parse(K.lsGet('karma.tips') || '{}') || {}; } catch (e) { tips = {}; }

  /* ---------- kleine Helfer ---------- */
  function rank(c) { return NE.rank(c); }
  function suit(c) { return NE.suit(c); }
  function faceOf(c) { return NE.face(c); }
  function face(id, extra) { return K.cardFace(id, extra); }
  function back(extra) { return K.cardBack(extra); }
  function view() { return cur && cur.stage === 'game' ? cur.view : null; }
  function short(n) { return String(n || '').replace(/^Bot /, ''); }
  function nameOf(v, s) { return v.players[s] ? short(v.players[s].name) : '?'; }
  function hash(s) { var h = 7; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  /* Lage der offenen Karte: ±4° aus der Karten-ID (bei allen gleich) */
  function spotOf(id) { return id ? ((hash(faceOf(id) + id) % 81) - 40) / 10 : 0; }
  function visible() { return doc.visibilityState !== 'hidden'; }
  function screenOn() { return active && doc.body.getAttribute('data-screen') === 'game'; }
  function center(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
  function box(c, w) { return { x: c.x - w / 2, y: c.y - w * 0.7, w: w, h: w * 1.4 }; }
  function cardTxt(c) { return SUIT_SYM[suit(c)] + (RANK_TXT[rank(c)] || rank(c)); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function sortRS(ids) {
    return ids.slice().sort(function (x, y) { return SUIT_ORDER[suit(x)] - SUIT_ORDER[suit(y)] || rank(x) - rank(y) || (x < y ? -1 : 1); });
  }
  var planKey = '', planVal = null;
  function planFor(v, hand) {
    var k = hand.slice().sort().join(',') + '|' + v.lens.join('');
    if (k === planKey) return planVal;
    planKey = k;
    try { planVal = NE.planOf(hand, v.lens); } catch (e) { planVal = { missing: 99, rows: [], rest: hand.slice() }; }
    return planVal;
  }
  function myHand(v) { var p = v.players[v.you]; return p && p.hand ? p.hand : []; }

  /* ---------- Gemessene Lage (einmal je Größe/Sitzordnung) ---------- */
  var lay = null, layKey = '';
  function L() {
    if (lay) return lay;
    var hs = $('nrHandScroll');
    lay = { root: rectOf($('naurang')), stock: rectOf($('nrStock')), pile: rectOf($('nrPile')), hand: rectOf($('nrHand')), hs: rectOf(hs), hw: hs.clientWidth,
      band: rectOf($('nrBand')), center: rectOf($('nrCenter')), top: rectOf($('nrTop')), mine: rectOf($('nrMine')), mid: rectOf($('nrMid')), chip: {}, mark: {} };
    for (var s in chips) {
      var c = chips[s];
      if (!c.parentNode) continue;
      var r = rectOf(c._av), b = c._av._jb;
      lay.chip[s] = { x: r.x + r.w / 2 - (b ? b.p.x : 0), y: r.y + r.h / 2 - (b ? b.p.y : 0), w: c._av.offsetWidth };
      var mr = flatRect(c._mark);
      lay.mark[s] = { x: mr.x - (b ? b.p.x : 0), y: mr.y - (b ? b.p.y : 0), w: mr.w, h: mr.h, r: 8 };
    }
    missSpot(lay);
    if (lay.band.h) doc.documentElement.style.setProperty('--nrt', Math.round(window.innerHeight - lay.band.y + 46) + 'px');
    /* Meldungen hochkant über der Mitte (nicht über Band, Fehl-Pille und Blick-Punkt, wo die eigene Karte landet) */
    var tb = rectOf($('naurang').querySelector('.nr-top'));
    if (lay.mid.h) doc.documentElement.style.setProperty('--nrtt', Math.round(Math.max(tb.y + tb.h + 4, lay.mid.y - 52)) + 'px');
    return lay;
  }
  function relayout() { lay = null; }
  /* Fehl-Pille: links über der Hand – liegen dort Hufeisen-Chips (375 × 548, 6–7 Spieler), rückt sie in die Mitte unter
   * den Stapel (Schrumpf-Schritt 1 aus 12.3). Einmal je Lage gerechnet. */
  function missSpot(G) {
    var ms = $('nrMiss'), mid = false, side = $('nrL');
    if (!K.isWide() && side.children.length && G.stock.w) {
      var top = G.mine.y - 34, right = G.mine.x + 120;
      for (var i = 0; i < side.children.length; i++) {
        var r = rectOf(side.children[i]);
        if (r.w && r.y + r.h > top && r.x < right) mid = true;
      }
    }
    ms.classList.toggle('atmid', mid);
    ms.style.left = mid ? Math.round(G.stock.x + G.stock.w / 2 - G.mine.x) + 'px' : '';
    ms.style.top = mid ? Math.round(G.stock.y + G.stock.h + 12 - G.mine.y) + 'px' : '';
  }

  /* Kartenbreite der Hand: fest für die ganze Runde (N = Handkarten + 1, DESIGN.md 12.3) */
  var cwKey = '', cwNow = 64;
  function sizeHand(v) {
    var N = (v && v.hand ? v.hand : 12) + 1, W = window.innerWidth, H = window.innerHeight, wide = K.isWide();
    var k = W + 'x' + H + ':' + N + ':' + (wide ? 1 : 0) + ':' + handMode;
    if (k === cwKey) return cwNow;
    cwKey = k;
    var cw;
    if (wide) cw = Math.max(40, Math.min(70, H * 0.17));
    else if (K.isDesk()) cw = Math.max(76, Math.min(124, H * 0.135, (Math.min(W, 1120) - 64) / (1 + 0.42 * (N - 1))));   // Mac/Desktop: Bühne, große Hand
    else cw = Math.max(56, Math.min(76, (W - 32) / (1 + 0.35 * (N - 1))));
    cwNow = Math.floor(cw * 10) / 10;
    $('naurang').style.setProperty('--cw', cwNow + 'px');
    relayout();
    return cwNow;
  }
  var cwHand = 0;             // Rundenende: meine Hand in Reihen + Lücken darf bis 44 pt schrumpfen (12.7)
  function cardW() { return cwHand || cwNow; }
  function nw() { var r = L().stock; return r.w || 76; }

  /* ---------- Anzeigezustand ----------
   * S (Tisch wie gezeigt): stock, pile, top ('' = Kante ohne bekannte Karte), flips, turn, step, phase, n[], last[],
   * hand (meine Karten). Ohne ov gilt der echte Stand, darüber legt sich ein offener eigener Zug (pend). */
  function stateOf(v) {
    return {
      stock: v.stock, pile: v.pile, top: v.top, flips: v.flips, turn: v.turn, step: v.step, phase: v.phase,
      n: v.players.map(function (p) { return p.n; }), last: v.players.map(function (p) { return p.last; }), hand: myHand(v).slice()
    };
  }
  function disp() {
    var v = cur.view, me = v.you, o = ov || {}, S = o.S || stateOf(v);
    var d = { v: v, me: me, stock: S.stock, pile: S.pile, top: S.top, flips: S.flips, turn: S.turn, step: S.step, phase: S.phase,
      n: S.n.slice(), last: S.last.slice(), hand: handMode === 'won' ? [] : S.hand.slice(), my: o.held ? null : v.my, deal: !!o.deal, down: !!o.down };
    if (pend && !o.S) {
      if (pend.t === 'take') {
        if (d.hand.indexOf(pend.card) < 0) { d.hand.push(pend.card); d.pile = Math.max(0, d.pile - 1); d.top = d.pile ? '' : null; d.n[me]++; }
        d.last[me] = { how: 'take', card: pend.card }; d.step = 'discard';
      } else if (pend.t === 'discard') {
        var i = d.hand.indexOf(pend.card);
        if (i >= 0) { d.hand.splice(i, 1); d.n[me]--; }
        if (pend.landed) { d.pile++; d.top = pend.card; }
      } else if (pend.t === 'draw') {
        if (pend.flip) { d.stock = Math.max(0, d.pile - 1); d.pile = Math.min(1, d.pile); d.flips++; }
        d.stock = Math.max(0, d.stock - 1);
      }
      d.my = null;
    }
    return d;
  }
  function myTurn(d) { return d.phase === 'play' && d.turn === d.me && !d.deal; }
  /* Was ich gerade tun soll: 'draw' | 'discard' | 'finish' | '' */
  function myNeed(d) { return d.my && d.my.myTurn ? d.my.step : ''; }

  /* ---------- Rendern ---------- */
  function render() {
    if (!cur || !cur.view) return;
    var d = disp();
    sizeHand(d.v);
    renderTop(d);
    renderOpps(d);
    renderCenter(d);
    renderBand(d);
    renderHand(d);
    renderActs(d);
    renderPeek();
    renderReveal(d);
    renderOver(d);
    if (K.tension) K.tension(tension(d));
    tick();
  }

  /* ---------- Spannung (DESIGN.md 12.8): Runde 6 → 1, Runde 9 → 2, jemand ist fertig → 3 ---------- */
  function roundOf(v) { return Math.floor((v.turns || 0) / Math.max(1, v.players.length)) + 1; }
  var roundShown = 0;
  function tension(d) {
    var v = d.v, lv = 0, help = K.help(), miss = v.my ? v.my.missing : 99;
    if (d.phase !== 'play' || d.deal) return 0;
    var rd = roundOf(v);
    /* lange Partie: ab der 6. Runde – oder sobald der Stapel zum zweiten Mal umgedreht ist (öffentlich; bei 2 Spielern
     * und 1 Deck ist das frühestens in Runde 13, bei 7 Spielern und 2 Decks etwa ab Runde 5) */
    if (rd >= 6 || d.flips >= 2) lv = 1;
    if (rd >= 9 || (help && miss === 1)) lv = 2;
    if ((d.step === 'finish' && d.turn !== d.me) || (help && miss === 1 && d.turn === d.me)) lv = 3;
    if (rd >= 9 && roundShown < 9 && !ov) { roundShown = 9; flashTop('Runde ' + rd); }
    return lv;
  }
  var topFlash = '', topFlashT = 0;
  function flashTop(t) {
    topFlash = t;
    clearTimeout(topFlashT);
    topFlashT = setTimeout(function () { topFlash = ''; if (active && cur) renderTop(disp()); }, 1200);
  }

  function renderTop(d) {
    var v = d.v, x = $('nrTurnText'), t = $('nrTurn'), txt, mine = false;
    var plate = cur.code || '';
    if ($('nrCode').textContent !== plate) $('nrCode').textContent = plate;
    if (d.phase === 'over' && endRun && !endRun.done && !endRun.stamp) txt = x.textContent;
    else if (d.phase === 'over') txt = 'Runde vorbei';
    else if (d.deal) txt = 'Es wird gegeben …';
    else if (topFlash) txt = topFlash;
    else if (d.turn === d.me && meAway(d)) txt = 'Bot spielt für dich';   // abwesend: kein Gold, das Band sagt, wie es zurückgeht
    else if (d.turn === d.me) { mine = true; txt = 'Du bist dran'; }
    else if (d.step === 'finish') txt = nameOf(v, d.turn) + ' ist fertig';
    else txt = nameOf(v, d.turn) + ' ist dran';
    if (x.textContent !== txt) x.textContent = txt;
    var cls = 'tbar' + (mine && d.phase === 'play' ? ' me' : '') + (d.step === 'finish' && d.phase === 'play' ? ' fin' : '');
    if (t.className.replace(/ low/, '') !== cls) t.className = cls + (t.classList.contains('low') ? ' low' : '');
    /* Ziel-Pille: die geforderten Reihen als Balkengruppen (zeigt keinen Fortschritt) */
    var g = $('nrGoal'), gk = v.lens.join('');
    if (g._k !== gk) {
      g._k = gk;
      g.innerHTML = '<span class="nr-gp">' + v.lens.map(function (L) { var s = '<span class="nr-gg">'; for (var i = 0; i < L; i++) s += '<i></i>'; return s + '</span>'; }).join('') + '</span>';
      g.setAttribute('aria-label', 'Ziel: Reihen ' + v.lens.join(' + '));
    }
  }

  /* --- Gegner: Chips (Avatar, Kartenzahl, „Zuletzt“-Marke, Zugzeit-Ring, Haken am Nächsten) --- */
  function sides(k) {
    if (K.isWide()) return 0;
    if (k <= 3) return 0;
    return k <= 5 ? 1 : 2;
  }
  function chipNode(seat, p) {
    var c = chips[seat];
    if (c && c._name === p.name) return c;
    c = el('div', 'dkc nrc');
    c._name = p.name;
    delete chipSig[seat];
    if (chips[seat]) drop(chips[seat]);
    c.setAttribute('data-seat', seat);
    var av = el('div', 'dkc-av');
    av.style.setProperty('--av-h', K.avatarHue(p.name));
    if (p.bot) av.innerHTML = svgUse('i-bot');
    else av.appendChild(el('span', 'av-l', (p.name.charAt(0) || '?').toUpperCase()));
    var clk = el('span', 'dkc-clk');
    clk.innerHTML = '<i class="h r"><b></b></i><i class="h l"><b></b></i>';
    av.appendChild(clk);
    av.appendChild(el('span', 'dkc-n'));
    av.appendChild(el('span', 'dkc-pen'));
    var nx = el('span', 'nrc-next');
    nx.innerHTML = svgUse('i-next');
    av.appendChild(nx);
    var ib = el('span', 'nrc-idle');
    ib.innerHTML = svgUse('i-bot');
    av.appendChild(ib);
    var mk = el('span', 'nrc-last');
    av.appendChild(mk);
    var to = el('span', 'nrc-to');
    to.innerHTML = svgUse('i-clock');
    av.appendChild(to);
    c.appendChild(av);
    c.appendChild(el('span', 'dkc-name', short(p.name)));
    c._av = av; c._n = av.querySelector('.dkc-n'); c._clk = clk; c._mark = mk; c._pen = av.querySelector('.dkc-pen');
    chips[seat] = c;
    return c;
  }
  function renderOpps(d) {
    var v = d.v, n = v.players.length, k = n - 1, sd = sides(k);
    var want = { top: [], L: [], R: [] }, i;
    var tb = $('nrTable');
    if (tb.getAttribute('data-k') !== String(k)) tb.setAttribute('data-k', k);
    for (i = 0; i < k; i++) {
      var seat = (d.me + 1 + i) % n;
      var where = i < sd ? 'L' : i >= k - sd ? 'R' : 'top';
      want[where].push(seat);
    }
    want.L.reverse();
    var key = want.top.join(',') + '|' + want.L.join(',') + '|' + want.R.join(',') + '|' + (K.isWide() ? 1 : 0);
    if (key !== layKey) { layKey = key; relayout(); }
    [[$('nrTop'), want.top], [$('nrL'), want.L], [$('nrR'), want.R]].forEach(function (pair) {
      var host = pair[0], list = pair[1];
      list.forEach(function (seat, j) {
        var c = chipNode(seat, v.players[seat]);
        syncChip(c, d, seat);
        if (host.children[j] !== c) host.insertBefore(c, host.children[j] || null);
      });
      while (host.children.length > list.length) host.removeChild(host.lastChild);
    });
    for (var s in chips) if (+s >= n) { drop(chips[s]); delete chips[s]; }
  }
  function rosOn(seat) {
    var v = cur.view;
    return !!(cur.room && cur.room.lastWin === seat && (v.phase !== 'over' || !endRun || endRun.ros || endRun.done));
  }
  function syncChip(c, d, seat) {
    var v = d.v, p = v.players[seat], info = cur.lobby && cur.lobby.players[seat] || {};
    var play = d.phase === 'play' && !d.deal;
    var turn = play && d.turn === seat, fin = turn && d.step === 'finish';
    var off = !p.bot && (info.online === false || !!info.left);
    /* Klasse „champ“, nicht „won“: .won ist KARMAs Sieg-Overlay (padding, pointer-events: none, z-index) */
    var won = d.phase === 'over' && v.winner === seat && (!endRun || endRun.done || endRun.stamp);
    var next = play && seat === (d.me + 1) % v.players.length;
    /* Abwesend (net.js p.idle): ein Bot spielt für ihn – kleines Roboter-Symbol unten links, einmal die Sprechblase */
    var idle = !p.bot && !!info.idle && !info.left;
    if (idle && !c._idle && play && !endRun) setTimeout(function () { idleBubble(seat); }, 2400);   // nach dem Zeitablauf-Toast
    c._idle = idle;
    var cls = 'dkc nrc' + (turn ? ' turn' : '') + (fin ? ' fin' : '') + (off ? ' off' : '') + (info.auto || info.left ? ' auto' : '') + (idle ? ' idle' : '') +
      (rosOn(seat) ? ' pen' : '') + (won ? ' champ' : '') + (next ? ' nx' : '') + (turn && !fin ? ' wait' : '') + (fin ? ' wait' : '') + (c._toOn ? ' to' : '');
    if (c.className !== cls) c.className = cls;
    var n = d.n[seat], ns = String(n);
    if (c._n.textContent !== ns && !c._rolling) c._n.textContent = ns;
    /* „Zuletzt“-Marke: offen = genommen, Rückseite = gezogen, leer bei Rundenbeginn */
    var last = d.last[seat], mk = last ? (last.how === 'take' ? 't:' + last.card : 'd') : '';
    if (c._mk !== mk && !c._markHold) setMark(c, mk);
    c.setAttribute('aria-label', short(p.name) + ': ' + n + ' Karten' + (last ? (last.how === 'take' ? ', nahm ' + cardTxt(last.card) : ', zog verdeckt') : ''));
  }
  function idleBubble(seat) {
    var v = view(), G = L().chip[seat];
    if (!v || !G || !v.players[seat] || !active) return;
    bubble(G.x, G.y + G.w / 2 + 34, 'Bot spielt für ' + short(v.players[seat].name), 1600);
  }
  /* Bin ich abwesend (zwei Züge mit Zeitablauf), sagt das Band es mir – ein Tipp darauf, und ich spiele wieder selbst */
  var awayOff = 0;
  function meAway(d) {
    var info = cur.lobby && cur.lobby.players[d.me];
    return !!(info && info.idle && d.phase === 'play' && Date.now() - awayOff > 3000);
  }
  function awayTap() {
    var d = cur && cur.view ? disp() : null;
    if (!d || !meAway(d)) return;
    awayOff = Date.now();
    Hap.fire('tap');
    Snd.play('tick');
    try { K.session().act({ t: 'idle', on: false }); } catch (e) { /* nichts */ }
    renderBand(disp());
    renderTop(disp());
  }
  function setMark(c, mk) {
    c._mk = mk;
    clear(c._mark);
    c._mark.classList.toggle('on', !!mk);
    if (!mk) return;
    var m = mk === 'd' ? back('nrc-mini') : face(mk.slice(2), 'nrc-mini');
    c._mark.appendChild(m);
  }
  function rollChip(seat) {
    var c = chips[seat];
    if (!c || J.reduced()) return;
    var b = J.body(c._n);
    J.set(b, { y: 7, o: 0.3 }); J.to(b, { y: 0, o: 1 }, 'snap');
  }
  /* Zeitablauf (12.6): ein Uhr-Symbol klappt auf den Chip und bleibt kurz */
  function clockMark(seat) {
    var c = chips[seat];
    if (!c) return;
    c._toOn = false; c.classList.remove('to'); void c.offsetWidth; c._toOn = true; c.classList.add('to');
    clearTimeout(c._tt);
    c._tt = setTimeout(function () { c._toOn = false; c.classList.remove('to'); }, 2700);
  }
  function nod(seat, k) { var c = chips[seat]; if (c) J.kick(J.body(c._av), { y: 120 * (k || 1) }, 'soft'); }
  function bump(seat, s) { var c = chips[seat]; if (c) J.kick(J.body(c._av), { s: s || 2.4 }, 'lift'); }
  function popMark(seat, gold) {
    var c = chips[seat];
    if (!c) return;
    if (!J.reduced()) { var b = J.body(c._mark); J.set(b, { s: 1.35 }); J.to(b, { s: 1 }, 'stamp'); }
    if (gold) { c._mark.classList.remove('gold'); void c._mark.offsetWidth; c._mark.classList.add('gold'); clearTimeout(c._gt); c._gt = setTimeout(function () { c._mark.classList.remove('gold'); }, 650); }
  }

  /* --- Mitte: Stapel (verdeckt, Zahl, ↻) und offene Karte --- */
  function renderCenter(d) {
    var v = d.v, st = $('nrStock'), stack = $('nrStack'), need = myNeed(d);
    var layers = d.stock > 0 ? Math.max(1, Math.min(8, Math.ceil(d.stock / 6))) : 0;
    if (stack._n !== layers) {
      stack._n = layers;
      clear(stack);
      for (var i = 0; i < layers; i++) {
        var b = back('nr-sc');
        b.style.transform = 'translate(' + (i * 1.5) + 'px,' + (i * 1.5) + 'px)';
        stack.insertBefore(b, stack.firstChild);
      }
    }
    var canFlip = d.stock <= 0 && d.pile >= 2;
    st.classList.toggle('empty', d.stock <= 0);
    st.classList.toggle('can', canFlip);
    var drawStep = need === 'draw' && !pend && !peek;
    st.classList.toggle('glow', drawStep && !!(d.my && d.my.canDraw));
    var sn = d.stock > 0 ? String(d.stock) : '';
    if ($('nrStockN').textContent !== sn) $('nrStockN').textContent = sn;
    var bk = canFlip ? String(d.pile - 1) : '';
    if ($('nrBack').textContent !== bk) $('nrBack').textContent = bk;
    var fl = d.flips > 0 ? '↻ ' + d.flips : '';
    if ($('nrFlips').textContent !== fl) $('nrFlips').textContent = fl;
    st.setAttribute('aria-label', d.stock ? 'Stapel: ' + d.stock + ' Karten' : canFlip ? 'Stapel leer – antippen: Ablage umdrehen (' + (d.pile - 1) + ' Karten)' : 'Stapel leer');
    /* Ablage: nur die oberste offen, darunter je 5 Karten eine Kante (höchstens 6) */
    var pl = $('nrPile'), under = $('nrUnder'), topc = $('nrTopC');
    var ul = d.pile > 1 ? Math.min(6, Math.ceil((d.pile - 1) / 5)) : 0;
    if (under._n !== ul) {
      under._n = ul;
      clear(under);
      for (var j = 0; j < ul; j++) {
        var e = el('i', 'nr-edge-l');
        e.style.transform = 'translate(' + (-(j + 1) * 1.2) + 'px,' + ((j + 1) * 1.6) + 'px) rotate(' + (((hash('u' + j) % 9) - 4)) + 'deg)';
        under.appendChild(e);
      }
    }
    var tk = d.top === '' ? '-' : d.top || '';
    if (topc._k !== tk) {
      topc._k = tk;
      clear(topc);
      var tn = d.top === '' ? el('div', 'card blank') : d.top ? face(d.top) : null;
      if (tn) { tn.style.transform = 'rotate(' + spotOf(d.top || '') + 'deg)'; topc.appendChild(tn); }
    }
    pl.classList.toggle('empty', !d.pile);
    pl.classList.toggle('glow', drawStep && !!(d.my && d.my.canTake));
    pl.classList.toggle('tgt', need === 'discard' && !pend);
    pl.setAttribute('aria-label', d.top ? 'Offene Karte: ' + SUIT_NAME[suit(d.top)] + ' ' + (RANK_TXT[rank(d.top)] || rank(d.top)) + (d.pile > 1 ? ', ' + (d.pile - 1) + ' darunter' : '') : 'Ablage leer');
    var ended = d.phase === 'over' && !!(v.reveal) && revealOn;
    $('nrMid').classList.toggle('ended', ended);
    $('naurang').classList.toggle('rv', ended);
    if (!ended && $('nrMid').style.transform) $('nrMid').style.transform = '';
  }
  function pileTopNode() { return $('nrTopC').firstChild; }
  /* Rechteck der offenen Karte (ohne Drehung) – Flugziel; Winkel aus der Karten-ID */
  function pileRect(id) {
    var r = L().pile;
    return { x: r.x, y: r.y, w: r.w, h: r.h, r: spotOf(id || '') };
  }
  function stockRect() { var r = L().stock; return { x: r.x, y: r.y, w: r.w, h: r.h, r: 0 }; }
  function markRect(seat) {
    var m = L().mark[seat];
    if (m && m.w) return { x: m.x, y: m.y, w: m.w, h: m.h, r: 8 };
    return seatBox(seat, 26);
  }
  function seatBox(seat, w) {
    var v = view(), G = L().chip[seat];
    if (v && seat === v.you) return handCenter();
    if (!G) { var tr = L().root; return box({ x: tr.x + tr.w / 2, y: tr.y + 40 }, w * 0.35); }
    return box({ x: G.x, y: G.y }, Math.max(14, w));
  }
  /* Blick-Punkt (DESIGN.md 12.5): Kartenmitte 0,6·nw über der Hand-Oberkante, Breite 1,2·cw, mittig über der Hand */
  function peekRect() {
    var G = L(), w = cardW() * 1.2, h = w * 1.4, hs = G.hs;
    var cy = G.hand.y - 0.6 * nw() + (K.isWide() ? 18 : 0);
    var cx = hs.x + hs.w / 2;
    return { x: cx - w / 2, y: cy - h / 2, w: w, h: h, r: 0 };
  }

  /* --- Band über der Hand: Gold im eigenen Zug, Aufgabe (nur mit Spielhilfe oder in den ersten 3 eigenen Zügen) --- */
  function taskText(d) {
    var need = myNeed(d), help = K.help();
    if (!need) return '';
    /* Schritt finish: Knopf „Fertig!“ und das große Wort sagen es schon – das Band bleibt golden, aber ohne Text */
    if (need === 'finish') return '';
    if (flashTxt) return flashTxt;
    if (!help && myTurns > 3) return '';
    if (need === 'draw') {
      var tip = help ? tipFor(d) : '';
      if (tip) return tip;
      if (!d.my.canTake) return 'Stapel antippen';
      if (!d.my.canDraw) return 'Offene Karte nehmen';
      return 'Ziehen oder nehmen';
    }
    if (need === 'discard') {
      var t2 = help ? tipFor(d) : '';
      if (t2) return t2;
      if (help && d.my.missing === 0) return 'Freie Karte ablegen';
      return 'Karte ablegen';
    }
    return '';
  }
  function renderBand(d) {
    var v = d.v, b = $('nrBand'), tag = $('nrTag'), me = d.me, kind = '', txt = '';
    if (d.phase === 'play' && d.turn === me && !d.deal) { kind = 'on'; txt = taskText(d); }
    if (d.phase === 'play' && !d.deal && meAway(d)) { kind = (kind === 'on' ? 'on ' : '') + 'away'; txt = 'Du warst weg – tippen zum Weiterspielen'; }
    if (d.phase === 'over' && (!endRun || endRun.done)) {
      if (v.winner === me) { kind = 'win'; txt = stampNode ? '' : 'Naurang!'; }
      else if (v.my && v.my.missing > 0 && v.my.missing < 99) { kind = 'miss'; txt = 'Dir fehlten ' + v.my.missing; }
    }
    if (peek || pendWait()) txt = kind === 'on' ? '' : txt;
    var pen = rosOn(me);
    var myName = v.players[me] ? v.players[me].name : '';
    var key = kind + '|' + txt + '|' + (pen ? 1 : 0) + '|' + myName;
    if (b._k === key) return;
    if (pen) { $('nrMe').style.setProperty('--av-h', K.avatarHue(myName)); $('nrMeL').textContent = (myName.charAt(0) || '?').toUpperCase(); }
    var was = b._kind, wasTxt = b._txt;
    b._k = key; b._kind = kind; b._txt = txt;
    b.className = 'dk-band nr-band' + (kind ? ' ' + kind : '') + (pen ? ' pen' : '') + (txt ? ' txt' : '');
    tag.innerHTML = txt ? '<span>' + txt + '</span>' : '';
    if (txt && (kind !== was || txt !== wasTxt) && !J.reduced()) { var tb = J.body(tag); J.set(tb, { y: 8, s: 0.92, o: 0 }); J.to(tb, { y: 0, s: 1, o: 1 }, 'lift'); }
  }
  function pendWait() { return !!(pend && pend.t === 'draw'); }

  /* --- Hand: sortiert (ohne Hilfe Farbe und Rang, mit Hilfe nach Plan in Reihen-Blöcken), Lücken zwischen Gruppen ---
   * Lücken-Arten in br: 0 keine, 1 klein (zwischen Reihen bzw. vor dem Rest einer Farbe), 2 groß (Farbwechsel mit der
   * Spielhilfe; Rest am Rundenende bzw. bei kompletter Hand). */
  var prevRow = {};
  function orderOf(d) {
    var v = d.v, hand = d.hand.slice(), help = K.help();
    if (d.down) return { ids: hand.slice(), br: hand.map(function () { return 0; }), row: {} };
    var out = { ids: [], br: [], row: {}, ph: {}, rs: {} };
    var reveal = handMode === 'reveal' && v.my;
    /* Hand komplett (Schritt finish bei mir): die Karten schieben sich in Reihen + Rest – auch ohne Spielhilfe */
    var fin = d.phase === 'play' && d.turn === d.me && d.step === 'finish';
    out.fin = fin;
    if (!help && !reveal && !fin) {
      var s = sortRS(hand), ls = '';
      s.forEach(function (c) { out.ids.push(c); out.br.push(ls && suit(c) !== ls ? 1 : 0); ls = suit(c); });
      return out;
    }
    var pl = reveal ? { rows: v.my.rows, rest: v.my.rest, missing: v.my.missing } : planFor(v, hand);
    var rows = pl.rows.map(function (r) { return r.slice(); }), rest = pl.rest.slice();
    /* Stabil bleiben: Zwillinge (gleiches Bild) behalten ihren Platz in der Reihe */
    rows.forEach(function (r) {
      r.forEach(function (c, j) {
        if (!c || prevRow[c]) return;
        for (var q = 0; q < rest.length; q++) {
          var t = rest[q];
          if (t !== c && faceOf(t) === faceOf(c) && prevRow[t]) { r[j] = t; rest[q] = c; break; }
        }
      });
    });
    /* bisheriger Platz jeder Karte (aus der zuletzt gezeigten Hand) – Blöcke behalten damit ihre Reihenfolge */
    var was = {};
    handOrder.forEach(function (id, i) { if (id.indexOf('ph:') !== 0) was[id] = i; });
    function startOf(r) {
      for (var k = 0; k < r.length; k++) if (r[k]) { var rk = rank(r[k]); var pos = rk === 14 ? (k === 0 ? 1 : 14) : rk; return pos - k; }
      return 99;
    }
    function suitOfRow(r) { for (var k = 0; k < r.length; k++) if (r[k]) return suit(r[k]); return 'S'; }
    function minWas(r) { var m = Infinity; r.forEach(function (c) { if (c && was[c] != null && was[c] < m) m = was[c]; }); return m; }
    var blocks = rows.map(function (r, k) { return { r: r, s: suitOfRow(r), st: startOf(r), k: k, pm: minWas(r) }; });
    /* Farben in SUIT_ORDER; innerhalb einer Farbe Blöcke in ihrer bisherigen Reihenfolge (nur ganz neue nach Rang) */
    blocks.sort(function (a, b) {
      return SUIT_ORDER[a.s] - SUIT_ORDER[b.s] || (a.pm < Infinity && b.pm < Infinity ? a.pm - b.pm : a.st - b.st) || a.st - b.st || a.k - b.k;
    });
    var first = true, lastSuit = '';
    prevRow = {};
    function putBlock(bl, bi) {
      var ok = bl.r.every(Boolean), startBlock = true;
      bl.r.forEach(function (c, j) {
        var id = c;
        if (!c) {
          if (!reveal) return;
          id = 'ph:' + bi + ':' + j;
          var pos = bl.st + j, rk = pos === 1 ? 14 : pos;
          out.ph[id] = bl.st < 99 && rk >= 2 && rk <= 14 ? { s: bl.s, r: rk } : { s: bl.s, r: 0 };
        } else prevRow[c] = 1;
        out.ids.push(id);
        out.br.push(first ? 0 : startBlock ? (!reveal && !fin && bl.s !== lastSuit ? 2 : 1) : 0);
        out.row[id] = { k: bi, ok: ok };
        first = false; startBlock = false;
      });
      lastSuit = bl.s;
    }
    var restS = sortRS(rest);
    if (reveal || fin) {
      /* Rundenende und komplette Hand: erst alle Reihen, dann der Rest abgesetzt (der Lernmoment bzw. das Einrasten) */
      blocks.forEach(putBlock);
      restS.forEach(function (c, j) { out.ids.push(c); out.br.push(!first && j === 0 ? 2 : 0); out.rs[c] = 1; first = false; });
    } else {
      /* Im Spiel mit der Spielhilfe: Farb-Bereiche – je Farbe erst ihre Reihen, dann ihre übrigen Karten. So steht nie
       * eine Karte zwischen einer anderen Farbe, und neu verplante Karten wandern nur innerhalb ihrer Farbe. */
      ['S', 'H', 'C', 'D'].forEach(function (su) {
        blocks.forEach(function (bl, bi) { if (bl.s === su) putBlock(bl, bi); });
        var startRest = true;
        restS.forEach(function (c) {
          if (suit(c) !== su) return;
          out.ids.push(c);
          out.br.push(first ? 0 : startRest ? (lastSuit !== su ? 2 : 1) : 0);
          out.rs[c] = 1;
          first = false; startRest = false; lastSuit = su;
        });
      });
    }
    out.rest = rest;
    out.missing = pl.missing;
    return out;
  }
  /* Lage der Hand: Schritt 0,35·cw, Lücken 0,12·cw (Reihen) und 0,2·cw (Farbwechsel; am Ende/bei kompletter Hand
   * 0,25 und 0,4·cw). Passt es nicht, sinkt zuerst der Schritt bis 0,32·cw (der Index bleibt frei), dann schrumpfen die
   * kleinen Lücken, dann die großen, erst danach sinkt der Schritt bis 0,30·cw, darunter rollt die Hand. Rest-Karten
   * (mit Reihen-Anzeige) liegen REST_Y tiefer – so liest man die Gruppen auch, wenn für Lücken kein Platz ist. */
  var REST_Y = 5;
  function handAvail() { return Math.max(120, L().hw - 40); }
  function handGeom(ord) {
    var n = ord.ids.length, cw = cardW(), avail = handAvail(), rv = handMode === 'reveal';
    var step = 0.35 * cw, g = [0, 0.12 * cw, 0.2 * cw], g1 = 0, g2 = 0, i;
    if (rv || ord.fin) g = [0, 0.25 * cw, 0.4 * cw];
    /* Rundenende, zu breit für eine Zeile (12.7 Schritt 5): die Rest-Karten stehen in einer zweiten Zeile davor */
    var split = n;
    if (rv && revFit && revFit.two) for (i = 1; i < n; i++) if (ord.br[i] === 2) { split = i; break; }
    var two = split < n;
    for (i = 0; i < split; i++) { if (ord.br[i] === 1) g1 += g[1]; else if (ord.br[i] === 2) g2 += g[2]; }
    /* Vollständige Reihe (Spielhilfe, Hand komplett, Rundenende): ihre Karten rücken zusammen – nur so weit, dass der
     * Index ganz frei bleibt (Schritt nie unter 0,32·cw) */
    var tight = Math.max(0, Math.min(0.03 * cw, step - 0.32 * cw)), tl = [], tsum = 0;
    for (i = 0; i < split; i++) {
      var a = ord.row[ord.ids[i]], b = i ? ord.row[ord.ids[i - 1]] : null;
      var t = a && b && a.ok && b.k === a.k && !ord.br[i] && (K.help() || rv || ord.fin) ? tight : 0;
      tl.push(t); tsum += t;
    }
    var k1 = 1, k2 = 1, m = Math.max(1, split - 1);
    var total = split ? cw + step * (split - 1) + g1 + g2 - tsum : 0;
    if (total > avail && split > 1) {
      var base = cw + 0.32 * cw * (split - 1) - tsum, room = avail - base;
      if (room >= g1 + g2) step = (avail - cw - g1 - g2 + tsum) / m;
      else {
        step = 0.32 * cw;
        if (room >= g2) k1 = g1 ? (room - g2) / g1 : 0;
        else { k1 = 0; k2 = room > 0 && g2 ? room / g2 : 0; }
        if (room < 0) step = Math.max(0.3 * cw, (avail - cw + tsum) / m);
      }
      total = cw + step * (split - 1) + g1 * k1 + g2 * k2 - tsum;
    }
    var xs = [], ys = [], x = 0;
    for (i = 0; i < split; i++) {
      if (i) x += step + (ord.br[i] === 1 ? g[1] * k1 : ord.br[i] === 2 ? g[2] * k2 : 0) - tl[i];
      xs.push(x); ys.push(ord.rs && ord.rs[ord.ids[i]] && !rv ? REST_Y : 0);
    }
    var h = cw * 1.4;
    if (two) {
      var st2 = 0.3 * cw, y2 = TWO_Y * cw * 1.4, w2 = 0.8 * cw + st2 * (n - split - 1), x2 = 0;
      /* Rest-Zeile links oder rechts bündig – dort, wo sie weniger Platzhalter (fehlende Karten) deckt */
      if (ord.ph) {
        var cntL = 0, cntR = 0, right = Math.max(0, total - w2);
        for (i = 0; i < split; i++) if (ord.ph[ord.ids[i]]) { if (xs[i] < w2) cntL++; if (xs[i] + cw > right) cntR++; }
        if (cntR < cntL) x2 = right;
      }
      for (i = split; i < n; i++) { xs.push(x2 + (i - split) * st2); ys.push(y2); }
      total = Math.max(total, x2 + w2);
      h = y2 + 0.8 * cw * 1.4;
    }
    return { cw: cw, step: step, xs: xs, ys: ys, two: two, split: split, h: h, total: total, avail: avail, scrolls: total > avail + 1 };
  }
  /* Vergleichshand am Rundenende (12.7 Schritt 5): Kartenbreite einmal aus den Plätzen gerechnet (keine Messung je Bild).
   * Schritt 0,35·cw (Index frei); cw schrumpft bis 44 pt; passt es dann noch nicht, rückt der Rest in eine zweite Zeile
   * (s 0,8, Schritt 0,3·cw, links bündig, um TWO_Y·ch versetzt – die Indizes der Reihen bleiben darüber frei). */
  var TWO_Y = 0.56, revFit = null;
  function revealFit(v) {
    var my = v.my;
    if (!my || !my.rows) return null;
    var rows = my.rows, rest = my.rest || [], avail = handAvail(), nr = 0;
    rows.forEach(function (r) { nr += r.length; });
    var m = rest.length, n = nr + m, gR = 0.25 * Math.max(0, rows.length - 1), gA = gR + (m && nr ? 0.4 : 0);
    var cw1 = avail / (1 + 0.35 * (n - 1) + gA), out;
    if (cw1 >= 44 || !m || !nr) out = { cw: Math.min(cwNow, Math.max(44, cw1)), two: false };
    else {
      var cwR = avail / (1 + 0.35 * (nr - 1) + gR), cwS = avail / (0.8 + 0.3 * (m - 1));
      out = { cw: Math.min(cwNow, Math.max(44, Math.min(cwR, cwS))), two: true };
    }
    out.cw = Math.floor(out.cw * 10) / 10;
    out.h = out.two ? out.cw * 1.4 * (TWO_Y + 0.8) : out.cw * 1.4;
    return out;
  }
  /* Hand komplett (12.6): Reihen + Rest mit Lücken 0,25/0,4·cw passen in eine Zeile – cw schrumpft dafür bis 56 pt,
   * einmal aus den Plätzen gerechnet wie revealFit (die Hand rollt nie, das Einrasten bleibt sichtbar) */
  function finFit(ord) {
    var n = ord.ids.length, gaps = 0;
    ord.br.forEach(function (b) { gaps += b === 1 ? 0.25 : b === 2 ? 0.4 : 0; });
    var cw = handAvail() / (1 + 0.35 * (n - 1) + gaps);
    return Math.floor(Math.min(cwNow, Math.max(56, cw)) * 10) / 10;
  }
  function layoutHand(gap, G) {
    var sc = $('nrHandScroll'), bx = $('nrHand'), n = handOrder.length, cw = cardW();
    G = G || handGeom(curOrd);
    handStep = n > 1 ? (G.total - cw) / (n - 1) : 0;
    bx.style.width = Math.ceil(G.total) + 'px';
    var hh = G.two ? Math.ceil(G.h) + 'px' : '';
    if (bx.style.height !== hh) bx.style.height = hh;
    sc.classList.toggle('scrolls', G.scrolls);
    if (G.scrolls) edgeSoon(); else sc.classList.remove('at-s', 'at-e');
    var fan = n > 1 && !G.scrolls && handMode !== 'reveal' ? Math.min(0.75 * (n - 1), 9) : 0, nodes = [], tfs = [];
    handTf = {};
    for (var i = 0; i < n; i++) {
      var t = n > 1 ? G.xs[i] / Math.max(1, G.total - cw) - 0.5 : 0;
      var tf = { x: Math.round(G.xs[i] * 10) / 10, y: Math.round(fan * t * t * cw * 0.085) / 10 + (G.ys[i] || 0), r: fan ? Math.round(fan * t * 100) / 100 : 0 };
      handTf[handOrder[i]] = tf;
      var hn = handNodes[handOrder[i]];
      hn.classList.toggle('r2', i >= G.split);
      nodes.push(hn);
      tfs.push(tf);
    }
    J.reflow(nodes, tfs, gap);
  }
  var edgeRaf = 0;
  function edgeNow() {
    edgeRaf = 0;
    var sc = $('nrHandScroll');
    if (!sc.classList.contains('scrolls')) return;
    var x = sc.scrollLeft, max = sc.scrollWidth - sc.clientWidth;
    sc.classList.toggle('at-s', x <= 2);
    sc.classList.toggle('at-e', x >= max - 2);
  }
  function edgeSoon() { if (!edgeRaf) edgeRaf = requestAnimationFrame(edgeNow); }
  var curOrd = { ids: [], br: [], row: {} };
  function handCard(id, ph) {
    var hc = el('div', 'hc' + (ph ? ' ph' : ''));
    hc.setAttribute('data-id', id);
    var bob = el('div', 'bob'), c;
    if (ph) {
      c = el('div', 'card nr-ph' + (ph.s === 'H' || ph.s === 'D' ? ' red' : ''));
      c.innerHTML = ph.r ? '<div class="ci"><span class="rk' + (ph.r === 10 ? ' ten' : '') + '">' + (RANK_TXT[ph.r] || ph.r) + '</span>' + suitSvg(ph.s) + '</div>' : '<div class="ci"><span class="rk">?</span></div>';
      c.setAttribute('aria-label', 'Fehlt: ' + SUIT_NAME[ph.s] + ' ' + (ph.r ? (RANK_TXT[ph.r] || ph.r) : ''));
    } else {
      c = face(id);
      c.appendChild(el('i', 'nr-bk'));
      c.appendChild(el('i', 'nr-edge'));
      c.appendChild(el('i', 'nr-free'));
      c.appendChild(el('i', 'nr-wr'));
      c.appendChild(el('i', 'dk-sh'));
      var lk = el('i', 'nr-lock');
      lk.innerHTML = svgUse('i-lock');
      c.appendChild(lk);
    }
    bob.appendChild(c);
    hc.appendChild(bob);
    hc._card = c;
    return hc;
  }
  function cardState(d, id) {
    if (sel === id) return 'sel';
    if (drawnId === id && myNeed(d) === 'discard') return 'drawn';
    return 'ok';
  }
  function renderHand(d) {
    var bx = $('nrHand'), ord = orderOf(d), ids = ord.ids, keep = {}, fresh = [], first = !bx.firstChild && !handOrder.length;
    revFit = handMode === 'reveal' && ids.length ? revealFit(d.v) : null;
    var fitW = revFit ? revFit.cw : ord.fin && ids.length ? finFit(ord) : 0;
    if (fitW) {
      if (fitW !== cwHand) { cwHand = fitW; $('nrMine').style.setProperty('--cw', cwHand + 'px'); }
    } else if (cwHand) { cwHand = 0; $('nrMine').style.removeProperty('--cw'); }
    var old = handOrder, gap = -1, g, h = cardW() * 1.4, need = myNeed(d), my = d.my, help = K.help();
    for (g = 0; g < Math.max(old.length, ids.length); g++) if (old[g] !== ids[g]) { gap = g; break; }
    curOrd = ord;
    var G = handGeom(ord);
    handScrolls = G.scrolls;
    var tbl = handScrolls ? LIFT_SCROLL : LIFT;
    var lt = d.last[d.me], lockF = d.turn === d.me && d.step === 'discard' && d.phase === 'play' && lt && lt.how === 'take' ? faceOf(lt.card) : '';
    var free = help && need === 'discard' && my && my.missing === 0;
    var newOk = [];
    ids.forEach(function (id, i) {
      var hc = handNodes[id];
      if (!hc) {
        hc = handCard(id, ord.ph && ord.ph[id]);
        handNodes[id] = hc;
        fresh.push(hc);
      }
      keep[id] = 1;
      if (ord.ph && ord.ph[id]) { if (hc._i !== i) { hc._i = i; hc.style.zIndex = String(i + 1); } return; }
      var st = cardState(d, id), rw = ord.row[id];
      hc.classList.toggle('sel', st === 'sel');
      hc.classList.toggle('drawn', st === 'drawn');
      hc.classList.toggle('down', !!d.down);
      hc.classList.toggle('lock', !!lockF && faceOf(id) === lockF);
      var showRow = (help || handMode === 'reveal' || ord.fin) && rw && !d.down;
      hc.classList.toggle('rk-ok', !!(showRow && rw.ok));
      hc.classList.toggle('rk-part', !!(showRow && !rw.ok));
      hc.classList.toggle('free', !!(free && !rw));
      hc.classList.toggle('incoming', !!incoming[id]);
      if (showRow && rw.ok && !rowsDone[id]) newOk.push(id);
      if (hc._i !== i) { hc._i = i; hc.style.zIndex = String(i + 1); hc.style.setProperty('--i', String(i)); }
      hc._card._gx = 0;
      K.liftCard(hc._card, st, h, tbl, fresh.indexOf(hc) >= 0);
    });
    for (var k in handNodes) if (!keep[k]) { drop(handNodes[k]); delete handNodes[k]; delete incoming[k]; }
    handOrder = ids;
    fresh.forEach(function (n) { bx.appendChild(n); });
    layoutHand(gap, G);
    if (fresh.length && !first && !d.deal) {
      fresh.forEach(function (n, j) {
        var id = n.getAttribute('data-id');
        if (incoming[id] || n.classList.contains('ph')) return;
        var cb = J.body(n._card), ty = cb.t.y;
        J.set(cb, { y: ty + h * 0.4, o: 0 });
        J.later(j * 25, function () { J.to(cb, { y: ty, o: 1 }, 'snap'); });
      });
    }
    /* Reihe wird vollständig (Spielhilfe): ihre Karten klicken nacheinander ein */
    var okNow = {};
    ids.forEach(function (id) { var rw = ord.row[id]; if (rw && rw.ok && (help || handMode === 'reveal')) okNow[id] = 1; });
    if (newOk.length && rowsArmed && !d.deal && handMode === '' && !(ov && ov.held)) rowClick(newOk);
    rowsDone = okNow;
    rowsArmed = !d.deal && !d.down;
    $('nrMine').classList.toggle('acting', !!need);
    /* Fehl-Pille (nur Spielhilfe) */
    renderMiss(d, ord);
  }
  /* Reihe rastet ein (12.1 „Reihen rasten ein“): die Karten ziehen sich wie Perlen zur Mitte der Reihe zusammen (Stoß nach
   * innen, federt in die engere Lage), heben kurz an und klicken nacheinander */
  function rowClick(ids) {
    if (J.reduced() || !visible()) return;
    var mid = {}, cnt = {};
    ids.forEach(function (id) { var rw = curOrd.row[id], tf = handTf[id]; if (!rw || !tf) return; mid[rw.k] = (mid[rw.k] || 0) + tf.x; cnt[rw.k] = (cnt[rw.k] || 0) + 1; });
    ids.forEach(function (id, i) {
      J.later(i * 60, function () {
        var hc = handNodes[id], rw = curOrd.row[id], tf = handTf[id];
        if (!hc) return;
        var dx = rw && tf && cnt[rw.k] ? mid[rw.k] / cnt[rw.k] - tf.x : 0;
        J.kick(J.body(hc._card), { y: -140, x: Math.max(-160, Math.min(160, dx * 6)) }, 'lift');
        Snd.play('rowclick', 0, { semis: i * 2 });
      });
    });
  }
  function renderMiss(d, ord) {
    var m = $('nrMiss'), help = K.help(), v = d.v;
    var miss = d.phase === 'play' && help && !d.deal && !d.down ? (ord.missing != null ? ord.missing : planFor(v, d.hand).missing) : 0;
    if (miss >= 99) miss = 0;
    var txt = miss > 0 ? (miss === 1 ? 'Noch 1!' : 'Noch ' + miss) : '';
    m.classList.toggle('one', miss === 1);
    m.classList.toggle('hide', !!(peek || pendWait()));
    if (m._t === txt) return;
    var was = m._t;
    m._t = txt;
    m.innerHTML = txt ? '<span>' + txt + '</span>' : '';
    if (txt && was && !J.reduced()) { var sp = m.firstChild, b = J.body(sp); J.set(b, { y: 14, o: 0 }); J.to(b, { y: 0, o: 1 }, 'snap'); }
  }
  /* Platz einer Karte in der Hand (gerechnet, nicht gemessen – die Federn laufen evtl. noch) */
  function handSlotRect(id) {
    var tf = handTf[id], hc = handNodes[id];
    if (!tf || !hc) return null;
    var hb = rectOf($('nrHand')), sr = L().hs, w = cardW(), h = w * 1.4, a = tf.r * Math.PI / 180;
    var cx = hb.x + tf.x + w / 2 + (h / 2) * Math.sin(a);
    var cy = hb.y + tf.y + h - (h / 2) * Math.cos(a);
    cx = Math.max(sr.x + w * 0.45, Math.min(sr.x + sr.w - w * 0.45, cx));
    return { x: cx - w / 2, y: cy - h / 2, w: w, h: h, r: tf.r };
  }
  function handCenter() {
    var r = L().hs, w = cardW();
    return box(center(r), w);
  }
  function reveal(id) { delete incoming[id]; if (handNodes[id]) handNodes[id].classList.remove('incoming'); }

  /* --- Aktionsleiste: genau ein Knopf, nur im Schritt finish: „Fertig!“ --- */
  function renderActs(d) {
    var b = $('nrFinish'), need = myNeed(d), show = need === 'finish' && !pend;
    var was = !b.hidden;
    b.hidden = !show;
    if (show !== was) { $('nrMine').classList.toggle('fin', show); J.later(280, relayout); }
    if (show && !was && !J.reduced()) { var bb = J.body(b); J.set(bb, { y: 40, o: 0 }); J.to(bb, { y: 0, o: 1 }, 'lift'); }
  }

  /* ---------- Einstiegshinweise (DESIGN.md 12.9): einer zur Zeit, gelernt sobald die Aktion einmal klappte ---------- */
  function learned(k) { return !!tips['nr-' + k]; }
  function learn(k) { if (tips['nr-' + k]) return; tips['nr-' + k] = 1; K.lsSet('karma.tips', JSON.stringify(tips)); }
  function seen(k) { return +(tips['nr-n-' + k] || 0); }
  var seenAt = {};
  function count(k) {
    var at = cur && cur.view ? cur.code + ':' + cur.view.seq : '';
    if (seenAt[k] === at) return;
    seenAt[k] = at;
    tips['nr-n-' + k] = seen(k) + 1;
    K.lsSet('karma.tips', JSON.stringify(tips));
  }
  function tipFor(d) {
    var need = myNeed(d), my = d.my;
    if (!need || !my) return '';
    if (need === 'draw') {
      if (!learned('goal')) { goalSoon(); return 'Sammle Reihen: ' + d.v.lens.join(' · '); }
      if (d.stock <= 0 && d.pile >= 2 && !learned('flip')) return 'Leer? Antippen: umdrehen';
      if (!learned('draw')) return 'Stapel antippen: ziehen';
      if (my.canTake && !learned('take') && myTurns <= 3) return 'Oder offene Karte nehmen';
      return '';
    }
    if (need === 'discard') {
      /* elfte Karte: mein erster Zug der Runde ist gleich das Ablegen – das Ziel steht trotzdem zuerst da */
      if (!learned('goal') && !d.last[d.me]) { goalSoon(); return 'Sammle Reihen: ' + d.v.lens.join(' · '); }
      if (!d.last[d.me] && d.v.elf && myTurns <= 1) return 'Eine Karte zu viel: leg eine ab';
      if (!learned('flick') && !learned('disc') && myTurns <= 4) return 'Karte nach oben schnippen';
      /* wer immer wirft, erfährt einmal, dass ein Tipp auch reicht (12.9) */
      if (!learned('disc') && seen('flk') >= 2 && seen('ortap') < 1) { count('ortap'); return 'Oder einfach antippen'; }
      if (!learned('disc') && seenAt.ortap === (cur.code + ':' + d.v.seq)) return 'Oder einfach antippen';
      return '';
    }
    return '';
  }
  /* „Sammle Reihen“ steht 3 s (die Ziel-Pille blinkt einmal mit), dann folgt „Stapel antippen: ziehen“ (12.9) */
  var goalT = 0;
  function goalSoon() {
    if (goalT) return;
    if (!J.reduced()) J.later(200, function () { J.kick(J.body($('nrGoal')), { s: 2.4 }, 'lift'); });
    goalT = setTimeout(function () {
      goalT = 0;
      learn('goal');
      if (active && cur && cur.view) renderBand(disp());
      /* erst jetzt (Band sagt „Stapel antippen“) darf die Geisterhand vorführen */
      ghostKey = '';
      ghostPlan();
    }, 3000);
  }
  var flashTxt = '', flashT = 0;
  function flashTip(k, txt, max) {
    if (!K.help() || seen(k) >= (max || 2)) return;
    count(k);
    flashTxt = txt;
    clearTimeout(flashT);
    flashT = setTimeout(function () { flashTxt = ''; if (active && cur) renderBand(disp()); }, 1700);
    renderBand(disp());
  }

  /* ---------- Zeitlimit: Ring am Chip, Kopfleiste, Fertig-Uhr am Knopf ---------- */
  function tick() {
    var v = view();
    if (!active || !v) return;
    if (v.phase === 'over') renderAgain();
    var c = K.clock ? K.clock() : null;
    var left = c ? c.end - Date.now() : 0, secs = Math.max(0, Math.ceil(left / 1000));
    var on = !!c && (c.kind === 'turn' || c.kind === 'rush') && v.phase === 'play';
    var f = on && c.total ? Math.max(0, Math.min(1, left / c.total)) : 0;
    var d = ov && ov.S ? null : v, seat = ov && ov.S ? ov.S.turn : v.turn;
    var mine = on && seat === v.you && !(ov && ov.held) && !!d;
    var sec = $('nrSec'), bar = $('nrBar');
    sec.hidden = bar.hidden = !mine;
    if (mine) {
      if (sec.textContent !== String(secs)) sec.textContent = String(secs);
      bar.style.transform = 'scaleX(' + f.toFixed(3) + ')';
    }
    var low = mine && secs <= (c && c.kind === 'rush' ? 2 : 5);
    $('nrTurn').classList.toggle('low', low);
    var rb = $('nrRush');
    if (mine && c.kind === 'rush') { rb.style.transform = 'scaleX(' + f.toFixed(3) + ')'; rb.classList.toggle('low', secs <= 2); }
    else rb.style.transform = 'scaleX(0)';
    if (mine && c.kind === 'turn' && secs >= 1 && secs <= 5 && tickSec !== v.turnSeq + ':' + secs) { tickSec = v.turnSeq + ':' + secs; Snd.play('tick'); if (Snd.tick()) Hap.fire('tick'); }
    for (var s in chips) {
      var ch = chips[s], w = on && +s === seat;
      ch.classList.toggle('low', w && secs <= 5);
      if (!w) continue;
      var deg = f * 360, hs = ch._clk.querySelectorAll('b');
      var rr = 'rotate(' + (Math.min(deg, 180) - 135).toFixed(1) + 'deg)', rl = 'rotate(' + (Math.max(deg, 180) - 135).toFixed(1) + 'deg)';
      if (hs[0].style.transform !== rr) hs[0].style.transform = rr;
      if (hs[1].style.transform !== rl) hs[1].style.transform = rl;
    }
  }

  /* ---------- eigene Züge ---------- */
  function canAct() { return !!(cur && cur.view && cur.view.phase === 'play' && !pend && !(peek && !peek.id) && !endRun); }
  /* Läuft noch ein Zwischenstand, wird er sofort beendet und der Tipp danach ausgeführt (nie länger gesperrt) */
  function whenSettled(fn) {
    if (!ov) { fn(); return; }
    afterSettle = fn;
    J.finishAll();
  }
  function bad(node, why) {
    if (node) J.wobble(node);
    Hap.fire('bad');
    Snd.play('knock', 0, { gain: 0.8 });
    if (why) K.toast(why);
  }
  function sayMiss(k, txt, max) { flashTip(k, txt, max); }
  function tapStock() {
    whenSettled(function () {
      var d = disp(), need = myNeed(d);
      if (!d.my || !myTurn(d)) return;
      if (need === 'discard') { wigCenter(); sayMiss('first', 'Erst ablegen'); return; }
      if (need !== 'draw' || !canAct()) return;
      if (!d.my.canDraw) { bad($('nrStock')); return; }
      drawNow(null);
    });
  }
  function tapPile() {
    whenSettled(function () {
      var d = disp(), need = myNeed(d);
      if (!d.my || !myTurn(d)) { pileBubble(); return; }
      if (need === 'discard') { if (sel) discardNow(sel, null); else if (canAct()) { wigCenter(); sayMiss('first', 'Erst ablegen'); } return; }
      if (need !== 'draw' || !canAct()) return;
      if (!d.my.canTake) { if (!d.pile) bad($('nrPile')); return; }
      takeNow(null);
    });
  }
  function wigCenter() { J.wobble($('nrStock')); J.wobble($('nrPile')); Hap.fire('bad'); }
  /* Tipp auf eine Handkarte. clean = sauberer Tipp (< 8 px, < 350 ms); pick = nur wählen (Gleiten, Lupe) */
  function tapHand(id, clean, pick) {
    whenSettled(function () {
      var d = disp(), need = myNeed(d), hc = handNodes[id], node = hc && hc._card;
      if (!hc) return;
      if (!myTurn(d) || !d.my) { if (node) J.kick(J.body(node), { y: -220 }, 'lift'); return; }
      if (need === 'draw') {
        if (node) J.kick(J.body(node), { y: -260 }, 'lift');
        drawMiss++;
        if (drawMiss >= 3) sayMiss('drawfirst', 'Erst ziehen oder nehmen', 1);
        return;
      }
      if (need !== 'discard' || !canAct()) return;
      if (d.my.discardable.indexOf(id) < 0) {
        bad(node);
        sayMiss('locked', 'Gerade genommen');
        return;
      }
      if (sel === id && !pick) { discardNow(id, null); return; }
      if (clean && !pick && !sel) {
        if (neighborWarn(d, id)) { select(id); return; }
        discardNow(id, null);
        return;
      }
      if (sel !== id) { select(id); if (pick) neighborWarn(d, id); }
    });
  }
  function select(id) {
    sel = id;
    Hap.fire('tick');
    Snd.play('flip', 0, { gain: 0.4 });
    render();
    showGhost(id);
  }
  function unselect() { if (!sel) return; sel = null; hideGhost(); render(); }
  /* Geist der gewählten bzw. gedrückten Karte auf der Ablage (35 %) – Vorschau, wohin sie ginge */
  var ghostNode = null;
  function showGhost(id) {
    var d = disp();
    if (myNeed(d) !== 'discard' || !id || id.indexOf('ph:') === 0) { hideGhost(); return; }
    var tc = $('nrTopC');
    /* Die Geisterhand (Hinweis „schnippen“) trägt ihre eigene blasse Karte zur Ablage – sobald ich selbst wähle, geht sie */
    if (K.ghostStop) K.ghostStop();
    if (ghostNode && ghostNode._id === id) return;
    hideGhost();
    var g = face(id, 'nr-pv');
    g._id = id;
    g.style.transform = 'rotate(' + spotOf(id) + 'deg)';
    tc.appendChild(g);
    ghostNode = g;
  }
  function hideGhost() { if (ghostNode) { drop(ghostNode); ghostNode = null; } }
  /* Nachbar-Hilfe (12.9, nur Spielhilfe): passt die Karte zu dem, was der Nächste zuletzt offen nahm? */
  function neighborWarn(d, id) {
    if (!K.help()) return false;
    var v = d.v, nx = (d.me + 1) % v.players.length, last = d.last[nx];
    if (!last || last.how !== 'take' || nx === d.me) return false;
    var key = cur.code + ':' + v.turnSeq;
    if (warned === key) return false;
    var a = last.card;
    if (suit(a) !== suit(id)) return false;
    var r1 = rank(a), r2 = rank(id), dd = Math.abs(r1 - r2);
    if (r1 === 14 || r2 === 14) dd = Math.min(dd, Math.abs((r1 === 14 ? 1 : r1) - (r2 === 14 ? 1 : r2)));
    if (dd > 2) return false;
    warned = key;
    var c = chips[nx];
    if (c) { c._mark.classList.remove('warn'); void c._mark.offsetWidth; c._mark.classList.add('warn'); setTimeout(function () { c._mark.classList.remove('warn'); }, 1300); }
    flashTxt = nameOf(v, nx) + ' nahm ' + cardTxt(a);
    clearTimeout(flashT);
    flashT = setTimeout(function () { flashTxt = ''; if (active && cur) renderBand(disp()); }, 1600);
    renderBand(disp());
    return true;
  }

  /* Ziehen vom Stapel: die oberste Karte fliegt verdeckt zum Blick-Punkt und wartet dort auf den Stand */
  function drawNow(drag) {
    var d = disp(), v = d.v, flip = d.stock <= 0 && d.pile >= 2;
    sel = null; hideGhost();
    pend = { seq: v.seq, after: K.snapCount(), t: 'draw', flip: flip, turnSeq: v.turnSeq };
    var p0 = pend;
    Hap.fire('tap');
    Snd.play('draw', 0, { gain: 1 });
    learn('draw'); learn('goal');
    var go = function () {
      /* schon beantwortet, während das Umdrehen lief: die Karte kommt dann direkt vom Stapel (stepDraw) */
      if (pend !== p0) { if (drag && drag.wrap) drop(drag.wrap); return; }
      var w0 = nw(), from = stockRect();
      var shell = el('div', 'card');
      var b = drag ? drag.wrap : J.card(shell, w0, back(), $('fx'));
      if (drag) shell = b.querySelector('.jb-face');
      peek = { b: b, shell: shell, id: null, phase: 'fly', p: null };
      var pr = peekRect(), sc = pr.w / w0;
      if (!drag) J.set(b._jb, { x: from.x, y: from.y, s: 1, ry: 180 });
      var c1 = { x: pr.x + pr.w / 2 - w0 / 2, y: pr.y + pr.h / 2 - w0 * 0.7 };
      peek.p = J.reduced() ? J.tween(b._jb, { x: c1.x, y: c1.y, s: sc }, { dur: 150, ease: 'outQuad' })
        : J.tween(b._jb, { x: c1.x, y: c1.y, s: sc, ry: 180 }, { dur: 260, ease: 'outCubic' });
      var pk = peek;
      peek.p.then(function () {
        if (peek !== pk) return;
        if (pk.phase === 'fly') pk.phase = 'wait';
        if (pk.id) return;
        /* Warten: atmet nach 600 ms, Toast nach 4 s – die Karte bewegt sich nicht zurück */
        pk.br = setTimeout(function () { if (peek === pk && !pk.id && !J.reduced()) { pk.b.classList.add('breathe'); } }, 600);
        pk.slow = setTimeout(function () { if (peek === pk && !pk.id) K.toast('Verbindung …'); }, 4000);
      });
      render();
    };
    render();
    if (flip) { drawPre = flipFx(d.pile, true); drawPre.then(go); } else { drawPre = null; go(); }
    var ok = false;
    try { ok = K.session().act({ t: 'draw' }); } catch (e) { console.error(e); ok = false; }
    if (!ok) rejectPend(true);
  }
  /* Nehmen: die offene Karte fliegt offen an ihren Platz in der Hand (Bogen, Landung, Schloss) */
  function takeNow(drag) {
    var d = disp(), v = d.v, id = d.top, me = d.me;
    if (!id) return;
    sel = null; hideGhost();
    var tn = pileTopNode(), from = tn ? flatRect(tn) : pileRect(id);
    from.r = spotOf(id);
    pend = { seq: v.seq, after: K.snapCount(), t: 'take', card: id, wrap: null, landed: false };
    incoming[id] = 1;
    Hap.fire('tap');
    Snd.play('snatch', 0, { gain: 1 });
    learn('take'); learn('goal');
    render();
    var to = handSlotRect(id) || handCenter();
    var wrap = drag ? drag.wrap : J.card(face(id), from.w, null, $('fx'));
    pend.wrap = wrap;
    var p = pend;
    var o = { dur: drag ? null : 360, land: 1.2, onLand: function (quiet) {
      if (quiet && !p.done) return;
      p.landed = true;
      reveal(id);
      lockPop(id);
    } };
    if (drag && drag.vel) o.vel = drag.vel;
    else o.spin = (to.x >= from.x ? 1 : -1) * 8;
    J.fly(wrap, drag ? null : from, to, o);
    var ok = false;
    try { ok = K.session().act({ t: 'take' }); } catch (e) { console.error(e); ok = false; }
    if (!ok) rejectPend(true);
  }
  function lockPop(id) {
    var hc = handNodes[id];
    if (!hc) return;
    var lk = hc._card.querySelector('.nr-lock');
    if (lk && !J.reduced()) { var b = J.body(lk); J.set(b, { s: 0.2, y: 6 }); J.to(b, { s: 1, y: 0 }, 'lift'); }
  }
  /* Ablegen: die Karte verlässt die Hand (die Lücke schließt sich) und fliegt auf die Ablage */
  function discardNow(id, drag) {
    var d = disp(), v = d.v, me = d.me, hc = handNodes[id];
    var from = null;
    if (!drag && hc) { from = flatRect(hc._card); from.r = handTf[id] ? handTf[id].r : 0; }
    sel = null; hideGhost();
    if (drawnId === id) drawnId = null;
    var willComplete = false;
    try { willComplete = !!NE.rowsOf(d.hand.filter(function (c) { return c !== id; }), v.lens); } catch (e) { willComplete = false; }
    Hap.fire(willComplete ? 'win' : 'tap');
    pend = { seq: v.seq, after: K.snapCount(), t: 'discard', card: id, wrap: null, landed: false };
    lastDisc = id;
    myTurnAt = Date.now();
    learn(drag ? 'flick' : 'disc');
    if (drag) count('flk');
    render();
    var to = pileRect(id);
    var wrap = drag ? drag.wrap : J.card(face(id), from ? from.w : cardW(), null, $('fx'));
    pend.wrap = wrap;
    var p = pend;
    var o = { land: 1, dur: drag ? null : 300, onLand: function (quiet) {
      if (quiet && !p.done) return;
      p.landed = true;
      if (pend === p) render();
      landFx('discard', me);
    } };
    if (drag && drag.vel) { o.vel = drag.vel; o.spin = (drag.vel.vx >= 0 ? 1 : -1) * Math.min(20, Math.sqrt(drag.vel.vx * drag.vel.vx + drag.vel.vy * drag.vel.vy) * 10); }
    J.fly(wrap, drag ? null : from, to, o);
    var ok = false;
    try { ok = K.session().act({ t: 'discard', card: id }); } catch (e) { console.error(e); ok = false; }
    if (!ok) rejectPend(true);
  }
  function finishNow() {
    whenSettled(function () {
      var d = disp();
      if (myNeed(d) !== 'finish' || !canAct()) return;
      learn('fin');
      Hap.fire('win');
      pend = { seq: d.v.seq, after: K.snapCount(), t: 'finish' };
      render();
      var ok = false;
      try { ok = K.session().act({ t: 'finish' }); } catch (e) { ok = false; }
      if (!ok) rejectPend(true);
    });
  }
  /* Der Host hat abgelehnt: zurück, wie es war (Ziehen: Karte sinkt auf den Stapel, ohne Toast) */
  function rejectPend(quiet) {
    var p = pend;
    pend = null;
    if (!p) return;
    if (p.t === 'draw') {
      var pk = peek;
      killPeek();
      if (pk && pk.b && pk.b.parentNode) J.fly(pk.b, null, stockRect(), { dur: 240, land: 0, spin: 0, arc: 10 });
      render();
      return;
    }
    if (p.t === 'take') {
      var hr = handSlotRect(p.card);
      if (p.wrap) drop(p.wrap);
      delete incoming[p.card];
      render();
      if (hr) { var w = J.card(face(p.card), hr.w, null, $('fx')); J.fly(w, hr, pileRect(p.card), { dur: 300, land: 0.5, spin: 0 }); }
    } else if (p.t === 'discard') {
      var from = pileRect(p.card);
      if (p.wrap) drop(p.wrap);
      render();
      if (handNodes[p.card]) {
        incoming[p.card] = 1; handNodes[p.card].classList.add('incoming');
        var w2 = J.card(face(p.card), from.w, null, $('fx'));
        J.fly(w2, from, handSlotRect(p.card) || handCenter(), { dur: 320, land: 0.5, spin: 0, onLand: function () { reveal(p.card); if (handNodes[p.card]) J.wobble(handNodes[p.card]._card); } });
      }
    } else render();
    Snd.play('knock', 0, { gain: 0.7 });
    Hap.fire('bad');
    if (!quiet) K.toast('Das hat nicht geklappt – bitte nochmal');
  }
  function killPeek() {
    var pk = peek;
    peek = null;
    if (!pk) return;
    clearTimeout(pk.br); clearTimeout(pk.slow);
    if (pk.b) pk.b.classList.remove('breathe');
    renderPeek();
  }
  /* Trefferfläche am Blick-Punkt (#fx nimmt keine Tipps) */
  function renderPeek() {
    var b = $('nrPeek'), on = !!(peek && peek.b && peek.b.parentNode);
    if (b.hidden === !on) { if (!on) return; }
    b.hidden = !on;
    if (!on) return;
    var r = peekRect(), root = L().root;
    b.style.left = Math.round(r.x - root.x - 6) + 'px';
    b.style.top = Math.round(r.y - root.y - 6) + 'px';
    b.style.width = Math.round(Math.max(44, r.w + 12)) + 'px';
    b.style.height = Math.round(Math.max(44, r.h + 12)) + 'px';
  }

  /* ---------- Ziehen mit dem Finger (Stapel, offene Karte, Blick-Punkt) – Handkarten laufen über K.startPress ---------- */
  var od = null;
  function ownPress(e, o) {
    if (od || (e.pointerType === 'mouse' && e.button !== 0)) return;
    od = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, at: Date.now(), o: o, wrap: null, over: false };
    try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
    if (o.down) o.down();
  }
  function handZone() { var r = L().mine; return { x: r.x, y: r.y - 30, w: r.w, h: r.h + 30 }; }
  function inRect(x, y, r) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
  doc.addEventListener('pointermove', function (e) {
    var p = od;
    if (!p || e.pointerId !== p.id || p.dead) return;
    var dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.wrap) {
      if (dx * dx + dy * dy < 64) return;
      if (p.o.up) p.o.up();
      var w = p.o.make ? p.o.make() : null;
      if (!w) { p.dead = true; return; }
      p.wrap = w;
      J.grab(w._jb, p.x, p.y, p.t);
      var m = p.o.magnet ? p.o.magnet() : null;
      if (m) J.magnet(w._jb, m, m.R);
      Hap.fire('tick');
    }
    J.move(p.wrap._jb, e.clientX, e.clientY, e.timeStamp);
    var over = !!p.o.target(e.clientX, e.clientY);
    if (over !== p.over) { p.over = over; if (p.o.hover) p.o.hover(over); if (over && !Hap.ios()) Hap.fire('tick'); }
  });
  function ownUp(e, cancel) {
    var p = od;
    if (!p || e.pointerId !== p.id) return;
    od = null;
    if (p.o.up) p.o.up();
    if (!p.wrap) {
      var dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (!cancel && !p.dead && dx * dx + dy * dy < 64 && p.o.tap) p.o.tap(Date.now() - p.at);
      return;
    }
    var rel = J.release(p.wrap._jb);
    if (p.o.hover) p.o.hover(false);
    var hit = !cancel && (p.o.target(e.clientX, e.clientY) || (rel.flick && p.o.flick && p.o.flick(rel)));
    if (hit && p.o.drop({ wrap: p.wrap, vel: { vx: rel.vx, vy: rel.vy } })) return;
    p.o.cancel(p.wrap, rel);
  }
  doc.addEventListener('pointerup', function (e) { ownUp(e, false); });
  doc.addEventListener('pointercancel', function (e) { ownUp(e, true); });
  function cancelOwn() {
    var p = od;
    if (!p) return;
    od = null;
    if (p.wrap) { J.release(p.wrap._jb); p.o.cancel(p.wrap, { vx: 0, vy: 0 }); }
    if (p.o.up) p.o.up();
  }
  function stockPress(e) {
    holdStart(e, 'stock');
    var d0 = disp();
    if (myNeed(d0) !== 'draw' || !canAct() || !d0.my.canDraw) { ownPress(e, { tap: function () { if (Date.now() - holdAte > 400) tapStock(); }, target: function () { return false; }, cancel: function () {} }); return; }
    var top = $('nrStack').lastChild;
    if (top && !J.reduced()) J.to(J.body(top), { y: -6, s: 1.04, lift: 0.4 }, 'lift');
    ownPress(e, {
      up: function () { if (top) J.to(J.body(top), { y: 0, s: 1, lift: 0 }, 'lift'); },
      tap: function () { if (Date.now() - holdAte > 400) tapStock(); },
      make: function () {
        var d = disp();
        if (d.stock <= 0 || !canAct()) return null;
        var r = stockRect(), shell = el('div', 'card'), w = J.card(shell, r.w, back(), $('fx'));
        J.set(w._jb, { x: r.x, y: r.y, ry: 180 });
        return w;
      },
      magnet: function () { var r = peekRect(); return { x: r.x, y: r.y, w: r.w, h: r.h, R: 140 }; },
      target: function (x, y) { return inRect(x, y, handZone()); },
      flick: function (rel) { return rel.vy > 0.5; },
      hover: function (on) { $('nrMine').classList.toggle('drop', on); },
      drop: function (dg) { if (!canAct()) return false; drawNow({ wrap: dg.wrap }); return true; },
      cancel: function (w) { J.fly(w, null, stockRect(), { dur: 220, land: 0, spin: 0, arc: 6 }); }
    });
  }
  function pilePress(e) {
    holdStart(e, 'pile');
    var d0 = disp(), need = myNeed(d0);
    if (need !== 'draw' || !canAct() || !d0.my.canTake || !d0.top) { ownPress(e, { tap: function () { if (Date.now() - holdAte > 400) tapPile(); }, target: function () { return false; }, cancel: function () {} }); return; }
    var id = d0.top, tn = pileTopNode();
    if (tn && !J.reduced()) J.to(J.body(tn), { y: -6, s: 1.04 }, 'lift');
    ownPress(e, {
      up: function () { if (tn) J.to(J.body(tn), { y: 0, s: 1 }, 'lift'); },
      tap: function () { if (Date.now() - holdAte > 400) tapPile(); },
      make: function () {
        if (!canAct()) return null;
        var r = tn ? flatRect(tn) : pileRect(id), w = J.card(face(id), r.w, null, $('fx'));
        J.set(w._jb, { x: r.x, y: r.y, r: spotOf(id) });
        if (tn) tn.style.visibility = 'hidden';
        return w;
      },
      target: function (x, y) { return inRect(x, y, handZone()); },
      flick: function (rel) { return rel.vy > 0.5; },
      hover: function (on) { $('nrMine').classList.toggle('drop', on); },
      drop: function (dg) { if (tn) tn.style.visibility = ''; if (!canAct()) return false; takeNow(dg); return true; },
      cancel: function (w) {
        J.fly(w, null, pileRect(id), { dur: 220, land: 0.3, spin: 0, arc: 6 }).then(function () { if (tn) tn.style.visibility = ''; });
      }
    });
  }
  /* Blick-Punkt: Tipp legt die gezogene Karte gleich wieder ab (sobald sie offen ist), Ziehen/Wurf nach oben ebenso */
  function peekPress(e) {
    var pk = peek;
    if (!pk || !pk.id) return;
    ownPress(e, {
      tap: function (ms) { if (peek === pk && pk.id) peekDiscard(pk, null); },
      make: function () { if (peek !== pk || !pk.id) return null; pk.cancel = true; return pk.b; },
      target: function (x, y) { var r = L().pile; return Math.abs(x - (r.x + r.w / 2)) < Math.max(90, r.w * 1.3) && Math.abs(y - (r.y + r.h / 2)) < Math.max(90, r.h); },
      flick: function (rel) { return rel.vy < -0.5; },
      hover: function (on) { $('nrPile').classList.toggle('drop', on); },
      drop: function (dg) { return peekDiscard(pk, dg); },
      cancel: function () { if (peek === pk) peekLand(pk); }
    });
  }
  function peekDiscard(pk, dg) {
    var d = disp();
    if (myNeed(d) !== 'discard' || pend) return false;
    if (d.my.discardable.indexOf(pk.id) < 0) return false;
    pk.cancel = true;
    var w = pk.b;
    J.finish(w._jb);
    peek = null;
    clearTimeout(pk.br); clearTimeout(pk.slow);
    w.classList.remove('breathe');
    reveal(pk.id);
    discardNow(pk.id, { wrap: w, vel: dg ? dg.vel : null });
    return true;
  }

  /* ---------- Ziehen der Handkarten (DESIGN.md 12.5 „Ablegen: Tippen, Gleiten, Halten“) ---------- */
  function dragInfo(id, hc) {
    var node = hc._card;
    return {
      id: id, node: node,
      pan: $('nrHandScroll').classList.contains('scrolls'),
      loupe: function () {
        if (handScrolls || handOrder.length < 2 || !(handStep > 0) || handStep >= 0.6 * cardW()) return null;
        return { box: $('nrHand'), order: function () { return handOrder; }, nodes: function () { return handNodes; }, step: handStep, cw: cardW(),
          tap: function (cid) { tapHand(cid, false, true); },
          info: function (cid) { var h = handNodes[cid]; return h && !h.classList.contains('ph') ? dragInfo(cid, h) : null; } };
      },
      canDrag: function () { var d = disp(); return canAct() && myNeed(d) === 'discard' && d.my.discardable.indexOf(id) >= 0; },
      ids: function () { return [id]; },
      nodeFor: function (c) { return handNodes[c] ? handNodes[c]._card : null; },
      rotOf: function (c) { return handTf[c] ? handTf[c].r : 0; },
      lift: function (on, long) {
        K.pressLift(node, on, long);
        if (on) showGhost(id); else if (sel !== id) hideGhost();
      },
      tap: function () { tapHand(id, Date.now() - downAt < 350, false); },
      measure: function () {
        var r = L().pile, w = r.w, sc = w / (cardW() || w);
        this.list = [{ t: 'pile', c: center(r), land: { x: r.x, y: r.y, w: r.w, h: r.h, r: spotOf(id), s: sc, snap: true } }];
        this.R = Math.max(90, w * 1.3);
        var d = disp();
        neighborWarn(d, id);
      },
      near: function (x, y) {
        if (!this.list) this.measure();
        var o = this.list[0], dx = x - o.c.x, dy = y - o.c.y;
        return Math.sqrt(dx * dx + dy * dy) < this.R ? o : null;
      },
      target: function (x, y, dist) { var o = dist > 34 ? this.near(x, y) : null; return o ? o.t : null; },
      glow: function () {},
      flick: function (x, y, rel, dist) {
        if (dist < 30 || !this.list) return null;
        /* Wurf nach oben zur Ablage: Im Schritt discard ist die Ablage das einzige Ziel – jeder klare Wurf nach oben gilt,
         * auch senkrecht von einer Karte ganz links (die Ablage liegt rechts der Mitte; ein Winkel-Kegel ab der Loslass-
         * Stelle verfehlte sie). Schräge Würfe zählen, wenn sie ungefähr auf die Ablage zielen. */
        if (rel.vy < -0.6 && Math.abs(rel.vy) > Math.abs(rel.vx)) return 'pile';
        var o = this.list[0], vl = Math.sqrt(rel.vx * rel.vx + rel.vy * rel.vy), tx = o.c.x - x, ty = o.c.y - y, tl = Math.sqrt(tx * tx + ty * ty);
        if (!vl || !tl || rel.vy > -0.3) return null;
        return (tx * rel.vx + ty * rel.vy) / (tl * vl) > Math.cos(40 * Math.PI / 180) ? 'pile' : null;
      },
      magnet: function () { if (!this.list) this.measure(); return this.list[0].land; },
      hover: function (t) { $('nrPile').classList.toggle('drop', !!t); },
      drop: function (t, dg, rel) {
        var it = dg.items[0], d = disp();
        if (!it || !canAct() || myNeed(d) !== 'discard') return false;
        discardNow(id, { wrap: it.wrap, vel: { vx: rel.vx, vy: rel.vy } });
        return true;
      }
    };
  }

  /* ---------- Momente: Ton, Feder, großes Wort ---------- */
  function landFx(t, seat) {
    var v = view(), gain = v && seat === v.you ? 1 : 0.5;
    if (t === 'discard') {
      Snd.play('place', 0, { gain: gain });
      J.kick(J.body($('nrTopC')), { s: -1.2 }, 'lift');
    }
  }
  function seatPoint(seat) {
    var v = view();
    if (!v) return null;
    if (seat === v.you) { var r = L().hs; return { x: r.x + r.w / 2, y: r.y + r.h * 0.45 }; }
    var G = L().chip[seat];
    return G ? { x: G.x, y: G.y } : null;
  }
  function word(text, kind, seat, small) {
    var layer = $('fx'), W = window.innerWidth, c = null, v = view();
    if (seat === 'stock') { var sr = L().stock; c = { x: sr.x + sr.w / 2, y: sr.y - 18 }; }
    else if (seat != null && v && seat !== v.you && chips[seat]) { var cr = rectOf(chips[seat]); c = { x: cr.x + cr.w / 2, y: cr.y + cr.h + 26 }; }
    else if (seat != null && v && seat === v.you) { var br = L().band; c = { x: br.x + br.w / 2, y: br.y - 36 }; }
    if (!c) { var mr = L().center; c = { x: mr.x + mr.w / 2, y: mr.y + mr.h / 2 }; }
    if (wordNode) { var old = wordNode; J.tween(old._jb, { o: 0, y: -12 }, { dur: 150 }).then(function () { drop(old); }); }
    var w = el('div', 'bigword' + (kind ? ' ' + kind : '') + (small ? ' small' : ''));
    w.appendChild(el('span', 'bw-t', text));
    layer.appendChild(w);
    var tw = w.firstChild.offsetWidth || 240, half = Math.min(W / 2 - 6, tw / 2 + 10);
    if (tw + 20 > W) w.firstChild.style.fontSize = Math.floor(parseFloat(getComputedStyle(w.firstChild).fontSize) * (W - 24) / tw) + 'px';
    c.x = Math.max(half, Math.min(W - half, c.x));
    w.style.left = Math.round(c.x) + 'px';
    w.style.top = Math.round(c.y) + 'px';
    wordNode = w;
    var b = J.body(w, null, { fx: true });
    if (J.reduced()) { J.set(b, { o: 0 }); J.tween(b, { o: 1 }, { dur: 140 }); }
    else { J.set(b, { s: 0.4, o: 0 }); J.to(b, { s: small ? 0.85 : 1, o: 1 }, 'stamp'); }
    J.later(J.reduced() ? 700 : 760, function () {
      if (wordNode !== w) return;
      J.tween(b, { o: 0, y: -20 }, { dur: 180, ease: 'inQuad' }).then(function () { drop(w); if (wordNode === w) wordNode = null; });
    });
  }
  function confetti(seat) {
    if (J.reduced()) return;
    var c = seatPoint(seat), layer = $('fx');
    if (!c) return;
    var bits = [];
    for (var i = 0; i < 18; i++) {
      var n = el('i', 'cf c' + (i % 4));
      n.style.left = Math.round(c.x) + 'px';
      n.style.top = Math.round(c.y) + 'px';
      n.style.setProperty('--dx', Math.round((Math.random() - 0.5) * 220) + 'px');
      n.style.setProperty('--dy', Math.round(-60 - Math.random() * 120) + 'px');
      n.style.setProperty('--rot', Math.round((Math.random() - 0.5) * 720) + 'deg');
      n.style.setProperty('--d', (Math.random() * 0.12).toFixed(2) + 's');
      bits.push(n);
      layer.appendChild(n);
    }
    setTimeout(function () { bits.forEach(drop); }, 1400);
  }
  function spotlight(seat, ms) {
    var c = seatPoint(seat);
    if (!c) return null;
    var sp = el('div', 'spot dk-spot');
    var r0 = seat === view().you ? 120 : 58;
    sp.style.background = 'radial-gradient(circle at ' + Math.round(c.x) + 'px ' + Math.round(c.y) + 'px, rgba(0,0,0,0) 0, rgba(0,0,0,0) ' + r0 + 'px, rgba(0,0,0,.6) ' + (r0 + 140) + 'px)';
    $('fx').appendChild(sp);
    var b = J.body(sp, { o: 0 }, { fx: true });
    J.tween(b, { o: 1 }, { dur: 200 }).then(function () { return J.wait(ms || 900); }).then(function () {
      return J.tween(b, { o: 0 }, { dur: 320 });
    }).then(function () { drop(sp); });
    return sp;
  }
  function flashEdge() {
    if (!K.glow() || !visible() || !K.turnGlow) return;
    var g = K.turnGlow();
    g.classList.remove('go', 'def');
    void g.offsetWidth;
    g.classList.add('go');
  }
  function handWave() {
    if (J.reduced() || !visible()) return;
    var bx = $('nrHand'), n = handOrder.length, mid = (n - 1) / 2, max = 0;
    handOrder.forEach(function (id, i) {
      var hc = handNodes[id], dl = Math.round(Math.abs(i - mid) * 22);
      if (!hc) return;
      if (dl > max) max = dl;
      hc.style.setProperty('--wd', dl + 'ms');
    });
    bx.classList.remove('wave');
    void bx.offsetWidth;
    bx.classList.add('wave');
    setTimeout(function () { bx.classList.remove('wave'); }, max + 520);
  }
  /* „Du bist dran“ (12.6, Weckregel): Glocke nur nach > 8 s Wartezeit oder verstecktem Tab, sonst ein leiser Tick */
  var hiddenSince = 0;
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'hidden') hiddenSince = Date.now(); });
  function turnSignal(skip) {
    var v = view();
    if (!v || v.phase !== 'play') { turnKey = ''; return; }
    var d = disp(), need = myNeed(d);
    var key = need === 'draw' ? cur.code + ':' + v.turnSeq : '';
    if (!key || key === turnKey) { if (!need) turnKey = ''; return; }
    turnKey = key;
    myTurns++;
    drawMiss = 0;
    if (K.emoTurn) K.emoTurn();
    if (skip) return;
    var long = !myTurnAt || Date.now() - myTurnAt > 8000 || (hiddenSince && Date.now() - hiddenSince < 60000 && hiddenSince > myTurnAt);
    if (long) { Snd.turn(); Hap.fire('turn'); flashEdge(); }
    else Snd.play('tick', 0, { gain: 0.5 });
    handWave();
    if (!J.reduced()) { J.kick(J.body($('nrStock')), { s: 1.2 }, 'lift'); J.later(60, function () { J.kick(J.body($('nrPile')), { s: 1.2 }, 'lift'); }); }
  }

  /* ---------- Snapshots: Ereignisse zeigen (DESIGN.md 12.6) ---------- */
  function owns(snap) { return !!(snap && snap.stage === 'game' && snap.view && snap.view.game === 'naurang'); }
  function reset() {
    cancelOwn();
    ov = null; pend = null; sel = null; incoming = {}; drawnId = null; lastDisc = null; afterSettle = null;
    killPeek();
    hideGhost();
    if (endRun) endRun = null;
    if (stampNode) { drop(stampNode); stampNode = null; }
    wordNode = null;
    overShown = false; sheetFull = false;
    handMode = ''; revealOn = false; revealKey = '';
    clear($('nrReveal'));
    J.finishAll();
    J.instant(false);
    var fxl = $('fx'), kids = Array.prototype.slice.call(fxl.children);
    kids.forEach(function (n) { if (!n.classList.contains('emo-f') && !n.classList.contains('emo-ring')) fxl.removeChild(n); });
    if (K.emoCover) K.emoCover();
    unlift();
  }
  function unlift() { var mn = $('nrMine'); if (mn._ly || (mn._jb && mn._jb.p.y)) { mn._ly = 0; J.set(J.body(mn), { y: 0 }); } }
  function leave() {
    if (!active) return;
    active = false;
    reset();
    doc.body.removeAttribute('data-game');
    clear($('nrHand')); handNodes = {}; handOrder = [];
    for (var s in chips) drop(chips[s]);
    chips = {}; chipSig = {}; relayout(); layKey = ''; cwKey = '';
    $('nrOver').classList.remove('open', 'shown', 'full');
  }
  function settle() {
    ov = null;
    if (peek && !peek.id && !(pend && pend.t === 'draw')) sinkPeek();
    for (var id in incoming) if (!(pend && pend.card === id && !pend.landed)) reveal(id);
    render();
    J.instant(false);
    ghostPlan();
    var f = afterSettle;
    afterSettle = null;
    if (f) f();
  }
  function apply(snap, prev, skip) {
    cur = snap;
    if (!active) { active = true; doc.body.setAttribute('data-game', 'naurang'); }
    var v = snap.view, me = v.you;
    var pv = prev && owns(prev) && prev.code === snap.code ? prev.view : null;
    var fresh = !pv || v.seq < pv.seq || (pv.phase === 'over' && v.phase === 'play');
    if (fresh) { reset(); relayout(); cwKey = ''; myTurns = 0; roundShown = 0; flipShown = ''; rowsDone = {}; prevRow = {}; rowsArmed = false; }
    var ev = v.ev;
    /* Eigener vorläufiger Zug: bestätigt, abgelehnt oder vom Zeitablauf überholt? */
    var pw = null;
    if (pend) {
      var answered = snap.isHost || (snap.pending === 0 && snap._n > pend.after);
      if (v.seq > pend.seq) {
        var mineEv = ev && ev.seq === v.seq && v.seq === pend.seq + 1 && ev.seat === me && ev.t === pend.t && !ev.auto;
        if (mineEv) { pw = pend; pw.done = true; pend = null; }
        else {
          /* überholt (Zeitablauf, Sprung): still aufräumen – kein Toast, kein Zurückfliegen */
          var po = pend;
          pend = null;
          if (po.wrap && !po.landed) drop(po.wrap);
          if (po.t === 'take') delete incoming[po.card];
          if (po.t === 'draw' && peek && !(ev && ev.auto && ev.seat === me)) { var pk0 = peek; killPeek(); if (pk0.b) J.fly(pk0.b, null, stockRect(), { dur: 240, land: 0, spin: 0 }); }
        }
      } else if (answered) rejectPend(pend.seq < autoSeq);
    }
    if (sel && (!v.my || v.my.step !== 'discard' || myHand(v).indexOf(sel) < 0)) { sel = null; hideGhost(); }
    if (pv && ev && ev.seq === v.seq && v.seq > pv.seq && !skip && ev.auto) {
      K.toast(ev.seat === me ? 'Zeit um – automatisch gespielt' : 'Zeit abgelaufen: Für ' + nameOf(v, ev.seat) + ' wurde gespielt');
      Snd.play('timeout');
      if (ev.seat === me) { Hap.fire('bad'); cancelOwn(); autoSeq = v.seq; sel = null; hideGhost(); }
      else clockMark(ev.seat);
    }
    if (pv && prev && prev.lobby && snap.lobby && v.seq >= pv.seq) {
      snap.lobby.players.forEach(function (q, i) {
        var was = prev.lobby.players[i];
        if (q.left && was && !was.left && was.name === q.name) K.toast(q.name + ' hat verlassen – ein Bot spielt weiter');
      });
    }
    var anim = !skip && screenOn() && visible();
    /* neue Runde: die Rosette des letzten Siegers schwingt einmal */
    if (fresh && anim && pv) J.later(1000, swingAll);
    var p = null;
    try {
      if (anim && v.seq === 1 && ev && ev.t === 'deal' && fresh) p = animDeal(v);
      else if (anim && pv && pv.phase === 'play' && ev && ev.seq === v.seq && v.seq === pv.seq + 1) p = animEv(pv, v, pw);
    } catch (e) { console.error(e); p = null; }
    if (!p) {
      if (pw && pw.wrap && !pw.landed) J.finish(pw.wrap._jb);
      if (peek && !(pend && pend.t === 'draw')) { var pk1 = peek; killPeek(); if (pk1.b) drop(pk1.b); }
      if (endRun && !endRun.done) endRun = null;
      if (!visible() || skip || !pv || (v.seq !== pv.seq && v.seq !== pv.seq + 1)) J.finishAll();
      if (v.phase === 'over') { handMode = v.winner === me ? 'won' : 'reveal'; revealOn = true; revealHide = {}; cwKey = ''; run0(); overNow(); }
      if (fresh && v.phase === 'play' && v.seq === 1 && !skip) announce(v);
      settle();
      turnSignal(fresh && !anim);
      return null;
    }
    return p.then(function () { if (peek && !peek.id && !pend) sinkPeek(); settle(); turnSignal(false); }, function (e) {
      console.error(e);
      if (endRun) { endRun = null; overNow(); }
      settle();
    });
  }
  function announce(v) {
    if (!K.startText) return;
    J.later(J.reduced() ? 200 : 500, function () { if (active && cur && cur.view && cur.view.seq <= 2) K.toast(K.startText(cur.view)); });
  }

  /* Austeilen (12.6): Päckchen zu 3 Karten im Kreis vom Stapel; meine landen verdeckt, drehen sich als Welle um und
   * sortieren sich dann sichtbar (≤ 1,6 s) */
  function animDeal(v) {
    var me = v.you, n = v.players.length, H = v.hand, packs = Math.ceil(H / 3);
    var S = stateOf(v);
    var total = 0;
    v.players.forEach(function (p) { total += p.n; });
    S.stock = v.stock + total; S.n = v.players.map(function () { return 0; }); S.hand = [];
    S.last = v.players.map(function () { return null; });
    var mineAll = myHand(v).slice();
    ov = { S: S, held: true, deal: true, down: true };
    render();
    /* Päckchen reihum; mit elfter Karte bekommt der Startspieler zum Schluss eine einzelne Karte dazu */
    var jobs = [];
    for (var r = 0; r < packs; r++) {
      for (var j = 0; j < n; j++) if (H - r * 3 > 0) jobs.push({ seat: j, off: r * 3, cnt: Math.min(3, H - r * 3) });
    }
    if (v.elf && v.players[v.startSeat] && v.players[v.startSeat].n > H) jobs.push({ seat: v.startSeat, off: H, cnt: 1 });
    var from = stockRect(), flights = [], mine = ov, step = Math.min(55, 1000 / jobs.length);
    jobs.forEach(function (job, k) {
        (function (seat, k, off, cnt) {
          flights.push(new Promise(function (res) {
            J.later(k * step, function () {
              if (ov !== mine) return res();
              S.stock -= cnt;
              $('nrStockN').textContent = String(Math.max(0, S.stock));
              if (k % 2 === 0) Snd.play('deal', 0, { gain: 0.5 });
              var ids = seat === me ? mineAll.slice(off, off + cnt) : null;
              if (ids) { S.hand = S.hand.concat(ids); ids.forEach(function (c) { incoming[c] = 1; }); renderHand(disp()); }
              var to = ids ? (handSlotRect(ids[0]) || handCenter()) : seatBox(seat, from.w * 0.35);
              var w = J.card(back('stk'), from.w, null, $('fx'));
              J.fly(w, from, to, {
                dur: 240, arc: ids ? 26 : 16, land: ids ? 0.5 : 0, still: k < jobs.length - 1, spin: 0, o: ids ? null : 0,
                onLand: function () {
                  if (ids) ids.forEach(reveal);
                  else { S.n[seat] += cnt; var c = chips[seat]; if (c) { c._n.textContent = String(S.n[seat]); rollChip(seat); } }
                }
              }).then(res, res);
            });
          }));
        })(job.seat, k, job.off, job.cnt);
    });
    return Promise.all(flights).then(function () {
      if (ov !== mine) return null;
      S.n = v.players.map(function (p) { return p.n; });
      S.stock = v.stock;
      render();
      /* Welle: verdeckt → offen (2D-Stauchen, keine 3D-Ebenen in der Hand) */
      var ids = handOrder.slice();
      return Promise.all(ids.map(function (id, i) {
        return new Promise(function (res) {
          J.later(i * 40, function () {
            var hc = handNodes[id];
            if (!hc || ov !== mine) return res();
            var cb = J.body(hc._card);
            if (J.reduced()) { hc.classList.remove('down'); return res(); }
            J.tween(cb, { sx: 0.05 }, { dur: 80, ease: 'inQuad' }).then(function () {
              hc.classList.remove('down');
              return J.tween(cb, { sx: 1 }, { dur: 110, ease: 'outQuad' });
            }).then(res, res);
          });
        });
      }));
    }).then(function () {
      if (ov !== mine) return null;
      ov.down = false;
      Snd.play('sweep', 0, { gain: 0.5 });
      render();
      return J.wait(J.reduced() ? 100 : 380);
    }).then(function () {
      if (ov !== mine) return null;
      Snd.play('riffle', 0, { gain: 0.5 });
      announce(v);
      return null;
    });
  }

  /* Ein Ereignis (seq + 1) zeigen; ein Zeitablauf bringt seine früheren Schritte in ev.steps mit */
  function animEv(pv, v, pw) {
    var ev = v.ev, steps = (ev.steps || []).concat([ev]), me = v.you;
    var S = stateOf(pv);
    /* eigener, schon optimistisch gezeigter Zug: der Zwischenstand beginnt dort, wo das Bild schon ist */
    if (pw && pw.t === 'take') { S.hand = S.hand.concat([pw.card]); S.pile = Math.max(0, S.pile - 1); S.top = v.top; S.n[me]++; S.last[me] = { how: 'take', card: pw.card }; afterGet(S, me); }
    if (pw && pw.t === 'discard') { var pi = S.hand.indexOf(pw.card); if (pi >= 0) { S.hand.splice(pi, 1); S.n[me]--; } if (pw.landed) { S.pile++; S.top = pw.card; pw.pre = true; } }
    if (pw && pw.t === 'draw' && pendFlip) { S.stock = Math.max(0, S.pile - 1); S.pile = Math.min(1, S.pile); S.flips++; }
    ov = { S: S, held: !pw };
    if (v.phase === 'over') endRun = { done: false };
    render();
    var chain = Promise.resolve();
    steps.forEach(function (st, i) {
      var last = i === steps.length - 1;
      chain = chain.then(function () {
        if (!ov || ov.S !== S) return null;
        return runStep(st, S, last, v, pv, pw);
      });
      if (ev.auto && !last) chain = chain.then(function () { return J.wait(140); });
    });
    return chain;
  }
  function runStep(st, S, last, v, pv, pw) {
    var me = v.you, seat = st.seat, mine = seat === me;
    var own = !!(pw && mine && st.t === pw.t && last);
    if (st.t === 'draw') return stepDraw(st, S, last, v, own);
    if (st.t === 'take') return stepTake(st, S, last, v, own ? pw : null);
    if (st.t === 'discard') return stepDiscard(st, S, last, v, own ? pw : null);
    if (st.t === 'finish') return endSeq(v, pv);
    return null;
  }
  function afterGet(S, seat) { S.step = 'discard'; S.turn = seat; }
  function stepDraw(st, S, last, v, own) {
    var me = v.you, seat = st.seat, mine = seat === me, pre = Promise.resolve();
    var shownFlip = flipShown === cur.code + ':' + v.turnSeq + ':' + seat || (own && pendFlip);
    if (st.flip && !shownFlip) {
      var pileN = S.pile;
      pre = flipFx(pileN, false, S);
      /* Umgedreht (ein Gegner): der Tisch stöhnt – Schildkröte/Lachen/Schreck auf den, der umgedreht hat (12.10) */
      if (!mine) K.emoSuggest([4, 0, 3], seat, 500);
    } else if (st.flip) { S.stock = Math.max(0, S.pile - 1); S.pile = Math.min(1, S.pile); S.flips++; }
    pendFlip = false;
    if (own && drawPre) { var dp = drawPre; drawPre = null; pre = pre.then(function () { return dp; }); }
    return pre.then(function () {
      S.stock = st.stock;
      if (mine) {
        var id = st.card;
        if (!id) { afterGet(S, seat); return null; }
        S.hand = S.hand.concat([id]);
        S.n[seat]++;
        S.last[seat] = { how: 'draw' };
        drawnId = id;
        incoming[id] = 1;
        var pk = peek;
        if (pk && pk.b && pk.b.parentNode && !pk.id) return peekReveal(pk, id, S, seat);
        render();
        var to = handSlotRect(id) || handCenter(), from = stockRect();
        Snd.play('draw', 0, { gain: 1 });
        var w = J.card(face(id), cardW(), back(), $('fx'));
        return J.fly(w, from, to, { dur: 320, arc: 30, flip: true, land: 0.8, onLand: function () { reveal(id); freshMark(id); } }).then(function () { afterGet(S, seat); render(); });
      }
      render();
      Snd.play('draw', 0, { gain: 0.5 });
      var from2 = stockRect(), to2 = seatBox(seat, from2.w * 0.35);
      var w2 = J.card(back(), from2.w, null, $('fx'));
      return J.fly(w2, from2, to2, { dur: 280, arc: 18, land: 0, spin: 0, o: 0.2, onLand: function () {
        S.n[seat]++; S.last[seat] = { how: 'draw' };
        afterGet(S, seat);
        render(); rollChip(seat); nod(seat, 0.6); popMark(seat, false);
      } }).then(function () { return J.wait(60); });
    });
  }
  var pendFlip = false, drawPre = null;
  /* Gezogene Karte am Blick-Punkt: aufdrehen (260 ms), 140 ms offen liegen, dann an ihren Platz gleiten */
  function peekReveal(pk, id, S, seat) {
    pk.id = id;
    clearTimeout(pk.br); clearTimeout(pk.slow);
    pk.b.classList.remove('breathe');
    var f = face(id);
    pk.shell.className = f.className + ' jb-face';
    pk.shell.innerHTML = f.innerHTML;
    pk.shell.setAttribute('data-card', id);
    renderPeek();
    return pk.p.then(function () {
      if (peek !== pk || pk.cancel) return null;
      pk.phase = 'open';
      Snd.play('flip', 0, { gain: 0.6 });
      if (J.reduced()) { J.set(pk.b._jb, { ry: 0, o: 0.35 }); return J.tween(pk.b._jb, { o: 1 }, { dur: 120 }); }
      return J.tween(pk.b._jb, { ry: 0 }, { dur: 260, ease: 'outCubic' });
    }).then(function () {
      if (peek !== pk || pk.cancel) return null;
      afterGet(S, seat);
      ov.held = false;     // offen ist sie schon eine Handkarte (Schnellweg über #nrPeek)
      render();
      return J.wait(140);
    }).then(function () {
      if (peek !== pk || pk.cancel) return null;
      pk.phase = 'glide';
      render();
      var to = handSlotRect(id) || handCenter();
      return J.wait(60).then(function () {
        if (peek !== pk || pk.cancel) return null;
        return J.fly(pk.b, null, to, { dur: 300, arc: 16, land: 1, spin: 0, onLand: function () { if (peek === pk) { reveal(id); freshMark(id); } } });
      });
    }).then(function () {
      if (peek === pk) { peek = null; renderPeek(); reveal(id); }
      afterGet(S, seat);
      return null;
    });
  }
  function sinkPeek() {
    var pk = peek;
    killPeek();
    if (pk && pk.b && pk.b.parentNode) J.fly(pk.b, null, stockRect(), { dur: 240, land: 0, spin: 0, arc: 8 });
  }
  /* Rundenende per Sprung: alles liegt sofort da (Sieger-Hand, Rosette), das Blatt ist offen */
  function run0() { endRun = null; }
  function peekLand(pk) {
    if (!pk.id) return;
    var to = handSlotRect(pk.id) || handCenter();
    J.fly(pk.b, null, to, { dur: 260, land: 0.8, spin: 0, onLand: function () { if (peek === pk) { peek = null; renderPeek(); } reveal(pk.id); freshMark(pk.id); } });
  }
  function freshMark(id) {
    var hc = handNodes[id];
    if (!hc) return;
    hc.classList.remove('fresh'); void hc.offsetWidth; hc.classList.add('fresh');
    setTimeout(function () { hc.classList.remove('fresh'); }, 900);
  }
  function stepTake(st, S, last, v, pw) {
    var me = v.you, seat = st.seat, id = st.card, mine = seat === me;
    if (mine && pw) {
      /* schon unterwegs bzw. gelandet (optimistisch, in animEv vorweggenommen) */
      render();
      if (pw.landed || !pw.wrap || !pw.wrap.parentNode) { reveal(id); return null; }
      return new Promise(function (res) { J.on(pw.wrap._jb, 'rest', res); setTimeout(res, 700); }).then(function () { reveal(id); render(); });
    }
    if (mine && peek && !peek.id) sinkPeek();
    var tn = pileTopNode(), from = tn && tn.getAttribute('data-card') === id ? flatRect(tn) : pileRect(id);
    from.r = spotOf(id);
    S.pile = Math.max(0, S.pile - 1);
    S.top = last ? v.top : (S.pile > 0 ? '' : null);
    if (mine) {
      S.n[seat]++; S.last[seat] = { how: 'take', card: id };
      if (S.hand.indexOf(id) < 0) S.hand = S.hand.concat([id]);
      afterGet(S, seat);
      incoming[id] = 1;
      render();
      Snd.play('snatch', 0, { gain: 1 });
      var to = handSlotRect(id) || handCenter(), w = J.card(face(id), from.w, null, $('fx'));
      return J.fly(w, from, to, { dur: 340, land: 1.2, onLand: function () { reveal(id); lockPop(id); } });
    }
    render();
    Snd.play('snatch', 0, { gain: 0.5 });
    var tgt = markRect(seat), w2 = J.card(face(id), from.w, null, $('fx'));
    var c = chips[seat];
    if (c) c._markHold = true;
    var wasMine = lastDisc === id;
    return J.fly(w2, from, tgt, { dur: 340, arc: 26, land: 0, spin: 4, onLand: function () {
      S.n[seat]++; S.last[seat] = { how: 'take', card: id };
      afterGet(S, seat);
      if (c) c._markHold = false;
      render(); rollChip(seat); popMark(seat, true);
      if (wasMine) { word('Genommen!', 'mute', seat, true); K.emoSuggest([3, 0, 4], seat, 300); lastDisc = null; }
    } }).then(function () { return J.wait(80); });
  }
  function stepDiscard(st, S, last, v, pw) {
    var me = v.you, seat = st.seat, id = st.card, mine = seat === me;
    var done = function () {
      if (st.complete) { S.step = 'finish'; S.turn = seat; }
      else { S.turn = st.next; S.step = 'draw'; }
      if (mine && drawnId) drawnId = null;
    };
    if (mine) {
      var i = S.hand.indexOf(id), from = null;
      if (pw) {
        var landP = pw.landed || !pw.wrap || !pw.wrap.parentNode ? Promise.resolve() : new Promise(function (res) { J.on(pw.wrap._jb, 'rest', res); setTimeout(res, 700); });
        return landP.then(function () {
          if (!pw.pre) { S.pile++; S.top = id; }
          done();
          render();
          if (st.complete) return completeFx(v);
          return null;
        });
      }
      var hc = handNodes[id];
      if (hc) { from = flatRect(hc._card); from.r = handTf[id] ? handTf[id].r : 0; }
      if (i >= 0) S.hand.splice(i, 1);
      S.n[seat]--;
      lastDisc = id;
      render();
      var w = J.card(face(id), from ? from.w : cardW(), null, $('fx'));
      return J.fly(w, from || handCenter(), pileRect(id), { dur: 300, land: 1, onLand: function () {
        S.pile++; S.top = id; render(); landFx('discard', seat);
      } }).then(function () { done(); render(); return st.complete ? completeFx(v) : null; });
    }
    S.n[seat]--;
    lastDisc = null;
    render();
    nod(seat, 0.5);
    var to = pileRect(id), fr = seatBox(seat, to.w * 0.35);
    var w2 = J.card(face(id), to.w, back(), $('fx'));
    return J.fly(w2, fr, to, { dur: 320, flip: true, fromScale: 0.35, land: 1, onLand: function () {
      S.pile++; S.top = id; render(); landFx('discard', seat);
    } }).then(function () {
      done();
      render();
      if (st.complete) {
        /* Gegner ist fertig: goldener Puls am Chip, Trommelwirbel */
        bump(seat, 2);
        /* Schreck/Feuer/Klatschen auf den, der fertig ist (12.10) – nur bei Menschen: ein Bot drückt „Fertig“ nach
         * ≈ 1,4 s, die Chips wichen dann sofort wieder dem Rundenende */
        if (!v.players[seat].bot) K.emoSuggest([3, 2, 1], seat, 900);
        var dk = cur.code + ':' + st.seat + ':' + v.seq;
        if (drumKey !== dk) { drumKey = dk; Snd.play('drum'); }
      }
      return null;
    });
  }
  /* Hand komplett (ich): Reihen rasten nacheinander ein, „Fertig!“ springt herein */
  function completeFx(v) {
    var ord = curOrd, rows = {};
    ord.ids.forEach(function (id) { var rw = ord.row[id]; if (rw) (rows[rw.k] = rows[rw.k] || []).push(id); });
    var keys = Object.keys(rows);
    keys.forEach(function (k, i) {
      J.later(i * 90, function () {
        rows[k].forEach(function (id) { var hc = handNodes[id]; if (hc && !J.reduced()) J.kick(J.body(hc._card), { y: -200 }, 'lift'); });
        Snd.play('rowclick', 0, { semis: i * 3 });
      });
    });
    Snd.play('complete', keys.length * 90, { n: Math.max(3, keys.length) });
    word('Fertig!', '', v.you);
    return J.wait(J.reduced() ? 150 : keys.length * 90 + 200);
  }
  /* Umgedreht (12.6): die Ablage außer der obersten hebt als ein Stapel-Knoten ab, dreht sich um und landet auf dem
   * Stapelplatz. mine: eigenes Ziehen (optimistisch, 600 ms) */
  function flipFx(pileN, mine, S) {
    var v = view();
    if (v) flipShown = cur.code + ':' + v.turnSeq + ':' + v.turn;
    if (mine) pendFlip = true;
    var pr = pileRect(''), sr = stockRect();
    var w = J.card(back('stk'), sr.w, el('div', 'card stk nr-paper'), $('fx'));
    if (S) { S.pile = 1; render(); }
    else render();
    word('Umgedreht!', '', 'stock', true);
    Snd.play('riffle');
    var dur = mine ? 420 : 520;
    return J.fly(w, { x: pr.x + 3, y: pr.y + 4, w: pr.w, h: pr.h, r: -3 }, sr, { dur: dur, arc: 34, flip: true, land: 1.3, spin: 0, onLand: function () {
      if (S) { S.stock = Math.max(0, pileN - 1); S.flips++; }
      render();
      var fl = $('nrFlips');
      if (!J.reduced()) { var b = J.body(fl); J.set(b, { s: 1.6 }); J.to(b, { s: 1 }, 'stamp'); }
      J.kick(J.body($('nrStock')), { s: -1.4 }, 'lift');
      learn('flip');
    } });
  }

  /* ---------- Rundenende (12.7): Scheinwerfer, Sieger-Hand in Reihen, Stempel „NAURANG“, Rosette, Endkarte ---------- */
  var revealOn = false, revealKey = '';
  /* Höhe des Vorschau-Blatts (12.10; muss zu .nr-obox in style.css passen): offen gemessen, sonst geschätzt */
  function sheetH() {
    var o = $('nrOver'), ob = o.querySelector('.nr-obox');
    if (o.classList.contains('open') && !sheetFull && ob.offsetHeight) return ob.offsetHeight;
    var pb = parseFloat(getComputedStyle($('nrMine')).paddingBottom) || 8;
    return (window.innerHeight < 600 && !K.isWide() ? 160 : 200) + Math.max(0, pb - 8);
  }
  /* Sieger-Hand in der Mitte (12.7 Schritt 2). Hochkant über die ganze Tischbreite (die Seiten-Chips blenden ab),
   * zwischen Kopf-Chips und meiner hochgerückten Vergleichshand; quer links neben dem Blatt. Größe: die größte
   * Kartenbreite rw (Spalten 2, sonst 3), die passt – bin ich der Sieger, ist meine Hand leer, und die Reihen dürfen bis
   * fast Handkarten-Größe wachsen (der eine goldene Moment). Passt auch rw 40 in drei Spalten nicht, bleibt der Block so,
   * und meine Hand rückt nur so weit hoch, dass sie ihn nicht deckt (liftHand). */
  function revealGeo(v) {
    var rv = v.reveal;
    if (!rv) return null;
    var G = L(), W = window.innerWidth, H = window.innerHeight, wide = K.isWide(), meWon = v.winner === v.you, cb = G.center;
    var area, lo = 0, hi = 0;
    if (wide) {
      area = { x: cb.x, y: cb.y, w: Math.min(cb.w, W - 320 - cb.x), h: cb.h }; hi = area.w;
      /* Safari quer (Chips in der Kopfzeile): das Namensschild des Siegers beginnt unter den Namen der Chips */
      var nb = 0;
      for (var s in chips) { var nn = chips[s].parentNode === $('nrTop') && chips[s].lastChild; if (nn && nn.offsetParent) { var nr = rectOf(nn); nb = Math.max(nb, nr.y + nr.h); } }
      if (nb + 4 > area.y) { var dy = Math.min(nb + 4 - area.y, area.h * 0.25); area.y += dy; area.h -= dy; }
    }
    else {
      var bot;
      /* bin ich Sieger, steht das Band (mit der Rosette) über dem Vorschau-Blatt und darunter bleibt die Lücke für die
       * Emoji-Vorschläge (liftHand, sugAt) – der Block endet über dem Band */
      if (meWon) bot = Math.min(G.band.y, H - sheetH() - SUG_GAP - G.band.h) - 6;
      else {
        /* die Endkarte nimmt der Hand den Hebe-Raum oben und die 20 pt Versatz (style.css #naurang.ended) */
        var hsEl = $('nrHandScroll'), padNow = parseFloat(getComputedStyle(hsEl).paddingTop) || 0, wr = rectOf($('nrWrap'));
        var endGain = $('naurang').classList.contains('ended') ? 0 : Math.max(0, padNow - 8) + Math.max(0, (rectOf(hsEl).y - wr.y));
        var f = revealFit(v), dh = (f ? f.h - G.hand.h : 0) - endGain;
        var lift = Math.min(0, H - sheetH() - 12 - (G.hs.y + G.hs.h + dh));
        bot = G.mine.y + lift - 4;
      }
      area = { x: G.root.x + 8, y: cb.y, w: G.root.w - 16, h: Math.max(60, bot - cb.y) };
      hi = area.w;
      /* Sieger sitzt seitlich im Hufeisen: sein Chip bleibt voll sichtbar – der Block bleibt mittig, wo er kann, und
       * rückt sonst nur so weit zur Seite, dass er den Chip nicht berührt (gerechnet über die freie Breite lo…hi) */
      var wc = chips[v.winner];
      if (wc && wc.parentNode && wc.parentNode.classList.contains('dk-side')) {
        var cr = rectOf(wc);
        if (wc.parentNode.id === 'nrL') lo = Math.max(lo, cr.x + cr.w + 4 - area.x); else hi = Math.min(hi, cr.x - 4 - area.x);
        if (hi - lo < area.w * 0.6) { lo = 0; hi = area.w; }
      }
    }
    var rows = rv.rows, rest = rv.rest || [];
    function build(rw, per) {
      var st = 0.45 * rw, ch = rw * 1.4, gap = 0.3 * rw, lines = [], i;
      for (i = 0; i < rows.length; i += per) lines.push(rows.slice(i, i + per));
      var items = [], y = 24, maxW = 0, ln = 0;
      lines.forEach(function (line) {
        var widths = line.map(function (r) { return rw + st * (r.length - 1); }), lw = widths.reduce(function (a, b) { return a + b; }, 0) + gap * (line.length - 1);
        maxW = Math.max(maxW, lw);
        var x = (area.w - lw) / 2;
        line.forEach(function (r, k) {
          r.forEach(function (c, j) { items.push({ id: c, x: x + j * st, y: y, w: rw, s: 1, rest: false, row: ln * per + k }); });
          x += widths[k] + gap;
        });
        y += ch + 0.16 * rw;
        ln++;
      });
      if (rest.length) {
        var rs = rw * 0.85, rst = 0.45 * rs, rwid = rs + rst * (rest.length - 1), x0 = (area.w - rwid) / 2;
        maxW = Math.max(maxW, rwid);
        rest.forEach(function (c, j) { items.push({ id: c, x: x0 + j * rst, y: y, w: rs, s: 0.85, rest: true, row: -1 }); });
        y += rs * 1.4;
      }
      return { items: items, h: y, w: maxW, rw: rw };
    }
    var cands = meWon && !wide ? [[70, 2], [64, 2], [58, 2], [52, 2], [46, 2], [52, 3], [46, 3], [40, 2], [40, 3]]
      : [[Math.max(40, Math.min(52, W * 0.12)), 2], [46, 2], [40, 2], [46, 3], [40, 3]];
    var layout = null, small = null;
    for (var ci = 0; ci < cands.length && !layout; ci++) {
      var t = build(cands[ci][0], cands[ci][1]);
      if (t.w > hi - lo) continue;
      if (!small || t.h < small.h) small = t;
      if (t.h <= area.h) layout = t;
    }
    layout = layout || small || build(40, 3);
    /* Platz unter dem Block: Stapel und offene Karte rücken darunter (klein, 30 %), sonst blenden sie aus. Bin ich der
     * Sieger, steht der Block senkrecht mittig (die Mitte blendet aus). */
    var midH = G.mid.h * 0.72, free = area.h - layout.h, oy;
    if (meWon && !wide) { oy = Math.max(0, free * 0.42); layout.midY = null; }
    else if (free > midH + 24) { oy = Math.max(4, (free - midH - 16) * 0.3); layout.midY = area.y + oy + layout.h + (area.h - oy - layout.h) / 2; }
    else { oy = Math.max(0, free * 0.4); layout.midY = null; }
    var ox = area.x - cb.x, oyy = area.y - cb.y + oy;
    var minX = Infinity, maxX = -Infinity, sx = 0;
    layout.items.forEach(function (it) { minX = Math.min(minX, it.x); maxX = Math.max(maxX, it.x + it.w * it.s); });
    if (minX < lo) sx = lo - minX; else if (maxX > hi) sx = hi - maxX;
    layout.items.forEach(function (it) { it.x += ox + sx; it.y += oyy; });
    layout.ny = oyy;
    layout.cx = ox + area.w / 2 + sx;
    layout.bottom = area.y + oy + layout.h;    // absolut (Bildschirm), für liftHand
    layout.area = area;
    return layout;
  }
  function renderReveal(d) {
    var v = d.v, box2 = $('nrReveal');
    if (v.phase !== 'over' || !v.reveal || !revealOn) { if (box2.firstChild && v.phase !== 'over') { clear(box2); revealKey = ''; } return; }
    var key = cur.code + ':' + v.seq + ':' + window.innerWidth + 'x' + window.innerHeight;
    if (revealKey === key) return;
    revealKey = key;
    clear(box2);
    var g = revealGeo(v);
    if (!g) return;
    var p = v.players[v.winner], tag = el('div', 'nr-rname');
    var av = el('span', 'nr-rav');
    av.style.setProperty('--av-h', K.avatarHue(p.name));
    av.textContent = (p.name.charAt(0) || '?').toUpperCase();
    tag.appendChild(av);
    tag.appendChild(el('span', null, v.winner === v.you ? 'Deine Hand' : short(p.name)));
    tag.style.top = Math.round(g.ny) + 'px';
    tag.style.left = Math.round(g.cx) + 'px';
    box2.appendChild(tag);
    g.items.forEach(function (it, i) {
      var c = face(it.id, 'nr-rc' + (it.rest ? ' rest' : ''));
      c.style.setProperty('--w', it.w + 'px');
      c.style.transform = 'translate(' + Math.round(it.x) + 'px,' + Math.round(it.y) + 'px)';
      c.style.zIndex = String(i + 1);
      if (revealHide[it.id]) c.classList.add('jhide');
      box2.appendChild(c);
      it.node = c;
    });
    box2._g = g;
    var mid = $('nrMid'), mr = L().mid;
    mid.style.transform = g.midY != null && mr.h ? 'translateY(' + Math.round(g.midY - (mr.y + mr.h / 2)) + 'px) scale(.72)' : 'scale(.7)';
    mid.classList.toggle('far', g.midY == null);
  }
  var revealHide = {};
  function endSeq(v, pv) {
    var w = v.winner, me = v.you, mine = w === me;
    if (K.emoCover) K.emoCover();
    var run = endRun && !endRun.done ? endRun : { done: false };
    endRun = run;
    if (w == null || !v.reveal) { run.done = true; endRun = null; overNow(); return null; }
    if (ov) ov.S.phase = 'over';
    render();
    spotlight(w, 900);
    if (wordNode) { var ow = wordNode; wordNode = null; J.tween(ow._jb, { o: 0, y: -12 }, { dur: 150 }).then(function () { drop(ow); }); }
    /* Hand des Siegers: Karten fliegen aus dem Chip (bzw. aus meiner Hand) in die Mitte und legen sich als Reihen */
    var all = [];
    v.reveal.rows.forEach(function (r) { r.forEach(function (c) { all.push(c); }); });
    (v.reveal.rest || []).forEach(function (c) { all.push(c); });
    revealHide = {};
    all.forEach(function (c) { revealHide[c] = 1; });
    var fromRects = {};
    if (mine) all.forEach(function (c) { var hc = handNodes[c]; if (hc) { var r = flatRect(hc._card); r.r = handTf[c] ? handTf[c].r : 0; fromRects[c] = r; } });
    return J.wait(120).then(function () {
      revealOn = true;
      if (mine) { handMode = 'won'; ov.S.hand = []; }
      render();
      var g = $('nrReveal')._g;
      if (!g) return null;
      var base = rectOf($('nrReveal')), flights = [], rowsSeen = {};
      g.items.forEach(function (it, i) {
        var to = { x: base.x + it.x, y: base.y + it.y, w: it.w, h: it.w * 1.4, r: 0 };
        var from = mine ? (fromRects[it.id] || handCenter()) : seatBox(w, it.w * 0.35);
        var cl = J.card(face(it.id), it.w, mine ? null : back(), $('fx'));
        flights.push(J.fly(cl, from, to, { delay: i * 40, dur: 300, arc: 24, flip: !mine, fromScale: mine ? null : 0.35, land: 0.4, still: i < g.items.length - 1, spin: 0, onLand: function () {
          delete revealHide[it.id];
          if (it.node) it.node.classList.remove('jhide');
          var rk = it.rest ? 'rest' : 'r' + Math.floor(i / 3);
          if (!it.rest && !rowsSeen[it.y + ':' + it.row]) { rowsSeen[it.y + ':' + it.row] = 1; Snd.play('rowclick', 0, { semis: Object.keys(rowsSeen).length * 2 }); }
        } }));
      });
      return Promise.all(flights).then(function () { return rowsUp(g); });
    }).then(function () {
      /* Stempel „NAURANG“ auf den Chip des Siegers (bei mir über die Reihen) */
      run.stamp = true;
      var c = seatPoint(w);
      if (!c) return null;
      if (mine) {
        /* bei mir: über den Reihen (nicht auf dem Band – dort steht danach „Naurang!“) */
        var rg = $('nrReveal')._g, rb = rectOf($('nrReveal'));
        c = rg ? { x: rb.x + rg.cx, y: rb.y + rg.ny + Math.min(rg.h * 0.45, 120) } : { x: L().band.x + L().band.w / 2, y: L().band.y - 6 };
      } else c = { x: c.x, y: c.y + 4 };
      var s = el('div', 'dk-stamp nr-stamp' + (mine ? ' big' : ''));
      s.appendChild(el('span', null, 'Naurang'));
      $('fx').appendChild(s);
      var inner = s.firstChild, sw0 = inner.offsetWidth || 160, sh0 = inner.offsetHeight || 44, W = window.innerWidth;
      c = { x: Math.max(sw0 / 2 + 10, Math.min(W - sw0 / 2 - 10, c.x)), y: Math.max(L().root.y + 50 + sh0 / 2, c.y) };
      s.style.left = Math.round(c.x) + 'px';
      s.style.top = Math.round(c.y) + 'px';
      if (stampNode) drop(stampNode);
      stampNode = s;
      var b = J.body(s, null, { fx: true });
      if (J.reduced()) { J.set(b, { r: -10, o: 0 }); J.tween(b, { o: 1 }, { dur: 140 }); }
      else { J.set(b, { s: 3, r: -4, o: 0 }); J.tween(b, { o: 1 }, { dur: 90 }); J.to(b, { s: 1, r: -10 }, 'stamp'); }
      render();
      return J.wait(140).then(function () {
        Snd.play('stamp');
        Hap.fire(mine ? 'stamp' : 'tick');
        J.shake($('app'), 4);
        return J.wait(200);
      }).then(function () { return rosetteFx(w, c, run); });
    }).then(function () {
      if (mine) confettiRows();
      /* Zum Vergleich: meine Hand ordnet sich in Reihen + Rest, fehlende Karten als Platzhalter */
      if (!mine) { handMode = 'reveal'; cwKey = ''; }
      run.done = true;
      render();
      if (!mine && v.my && v.my.missing > 0 && v.my.missing < 99) Snd.play('sweep', 0, { gain: 0.5 });
      return J.wait(J.reduced() ? 400 : 900);
    }).then(function () {
      if (endRun === run) endRun = null;
      if (stampNode) { var st = stampNode; stampNode = null; J.tween(st._jb, { o: 0 }, { dur: 240 }).then(function () { drop(st); }); }
      overNow();
    });
  }
  /* Die gelandeten Reihen klicken nacheinander aufwärts (12.1 Punkt 2) – Rhythmus vor dem Stempel */
  function rowsUp(g) {
    if (!g || J.reduced() || !visible()) return null;
    var by = {}, keys = [];
    g.items.forEach(function (it) { if (!it.node || it.rest) return; var k = String(it.row); if (!by[k]) { by[k] = []; keys.push(k); } by[k].push(it); });
    keys.forEach(function (k, i) {
      J.later(i * 85, function () {
        by[k].forEach(function (it, j) {
          if (!it.node || !it.node.parentNode) return;
          var b = it.node._jb || J.body(it.node, { x: Math.round(it.x), y: Math.round(it.y) });
          J.later(j * 18, function () { J.kick(b, { y: -150 }, 'lift'); });
        });
        Snd.play('rowclick', 0, { semis: 2 + i * 3 });
      });
    });
    return J.wait(keys.length * 85 + 120);
  }
  /* Eigener Sieg: Konfetti aus der Mitte der Reihen, weit nach außen */
  function confettiRows() {
    var rg = $('nrReveal')._g, rb = rectOf($('nrReveal'));
    if (!rg || J.reduced()) { confetti(view().you); return; }
    var layer = $('fx'), cx = rb.x + rg.cx, cy = rb.y + rg.ny + rg.h * 0.4, bits = [];
    for (var i = 0; i < 30; i++) {
      var n = el('i', 'cf c' + (i % 4)), a = (i / 30) * Math.PI * 2 + Math.random() * 0.4, sp = 150 + Math.random() * 170;
      n.style.left = Math.round(cx + Math.cos(a) * 30) + 'px';
      n.style.top = Math.round(cy + Math.sin(a) * 20) + 'px';
      n.style.setProperty('--dx', Math.round(Math.cos(a) * sp) + 'px');
      n.style.setProperty('--dy', Math.round(Math.sin(a) * sp * 0.8 - 90) + 'px');
      n.style.setProperty('--rot', Math.round((Math.random() - 0.5) * 900) + 'deg');
      n.style.setProperty('--d', (Math.random() * 0.15).toFixed(2) + 's');
      n.style.animationDuration = '1.5s';
      bits.push(n);
      layer.appendChild(n);
    }
    setTimeout(function () { bits.forEach(drop); }, 1900);
  }
  /* Rosette (nur Suzani): fällt aus dem Stempel und heftet sich oben links an den Avatar; die Bänder schwingen */
  function rosetteFx(w, c, run) {
    var table = doc.documentElement.getAttribute('data-table');
    if (table !== 'suzani' || !cur.room || cur.room.lastWin !== w) { run.ros = true; render(); return null; }
    var v = view(), mine = w === v.you, tgt = null;
    run.ros = true;
    render();
    var pn = mine ? $('nrRos') : chips[w] ? chips[w]._pen : null;
    if (!pn || !pn.offsetParent) return null;
    tgt = flatRect(pn);
    Snd.play('rosette');
    if (J.reduced()) return J.wait(200);
    var img = el('div', 'nr-rosfall');
    img.style.width = tgt.w + 'px'; img.style.height = tgt.h + 'px';
    $('fx').appendChild(img);
    pn.style.visibility = 'hidden';
    var b = J.body(img, null, { fx: true });
    J.set(b, { x: c.x - tgt.w / 2, y: c.y - tgt.h / 2, s: 1.8, r: 20, o: 0 });
    J.tween(b, { o: 1 }, { dur: 80 });
    return J.tween(b, { x: tgt.x, y: tgt.y, s: 1, r: -8 }, { dur: 420, ease: 'outCubic' }).then(function () {
      drop(img);
      pn.style.visibility = '';
      swing(pn);
      bump(w, 1.4);
      return J.wait(200);
    });
  }
  function swingAll() {
    for (var s in chips) if (chips[s].classList.contains('pen')) swing(chips[s]._pen);
    if ($('nrBand').classList.contains('pen')) swing($('nrRos'));
  }
  function swing(node) {
    if (!node) return;
    node.classList.remove('swing');
    void node.offsetWidth;
    node.classList.add('swing');
  }
  function overNow() {
    var v = view();
    if (!v || v.phase !== 'over') return;
    var first = !overShown;
    if (first) { overShown = true; overAt = Date.now(); scratchSeq = v.seq; noteStreak(v); revealOn = true; if (handMode === '') handMode = v.winner === v.you ? 'won' : 'reveal'; }
    render();
    if (!first) return;
    if (K.toastClear) K.toastClear();
    if (K.emoCover) K.emoCover();
    if (v.winner == null) return;
    if (v.winner === v.you) K.emoSuggest([2, 5, 1], -1, 900); else K.emoSuggest([1, 2, 5], v.winner, 900);
  }
  var streak = null;
  function noteStreak(v) {
    var s = {};
    try { s = JSON.parse(K.lsGet('karma.stats') || '{}') || {}; } catch (e) { s = {}; }
    var key = 'nr:' + cur.code + ':' + v.seq + ':' + v.you + ':' + (v.players.map(function (p) { return p.name; }).join(','));
    if (s.nrLastKey === key) { streak = s.nrLastShow || null; return; }
    var won = v.winner === v.you, was = s.nrStreak | 0;
    s.nrStreak = won ? was + 1 : 0;
    s.nrBest = Math.max(s.nrBest | 0, s.nrStreak);
    streak = { n: s.nrStreak, best: s.nrBest, won: won };
    s.nrLastKey = key; s.nrLastShow = streak;
    K.lsSet('karma.stats', JSON.stringify(s));
  }
  function renderOver(d) {
    var v = d.v, o = $('nrOver'), me = d.me;
    if (v.phase !== 'over' || !overShown) {
      o.classList.remove('open', 'shown', 'full'); o._k = '';
      if ($('naurang').classList.contains('ended')) { $('naurang').classList.remove('ended'); relayout(); }
      unlift();
      return;
    }
    var firstOpen = !o.classList.contains('open');
    var lob = cur.lobby ? cur.lobby.players.map(function (q) { return q.name; }).join(',') : '';
    var hist = cur.room && Array.isArray(cur.room.history) ? cur.room.history : [];
    var key = cur.code + ':' + v.seq + ':' + lob + ':' + v.players.map(function (p, s) { return K.winsOf(s); }).join(',') + ':' + (streak ? streak.n + '/' + streak.best : '') + ':' + hist.join(',');
    renderAgain();
    o.classList.toggle('full', sheetFull);
    if (o._k !== key) {
      o._k = key;
      var hero = $('nrOverHero'), list = $('nrOverList'), w = v.winner;
      clear(hero); clear(list);
      var since = Date.now() - overAt;
      var scr = function (seat) { return seat === w && scratchSeq === v.seq && since < 900 ? Math.max(0, 650 - since) : null; };
      var avatar = function (seat, cls) {
        var p = v.players[seat], av = el('span', cls);
        av.style.setProperty('--av-h', K.avatarHue(p.name));
        if (p.bot) av.innerHTML = svgUse('i-bot'); else av.appendChild(el('span', 'av-l', (p.name.charAt(0) || '?').toUpperCase()));
        return av;
      };
      var tally = function (seat) {
        var n = K.winsOf(seat);
        if (!n) return null;
        var t = el('span', 'dk-tl');
        t.appendChild(el('b', 'dk-tn', n + '×'));
        t.appendChild(K.tallyNode(n, scr(seat)));
        return t;
      };
      var nm = function (seat) { return seat === me ? 'Du' : short(v.players[seat].name); };
      hero.className = 'dk-hero nr-hero' + (w === me ? ' me' : '') + (firstOpen ? ' drop-in' : '');
      if (w != null) {
        var hav = avatar(w, 'dk-hav');
        hav.appendChild(el('i', 'nr-hros'));
        hero.appendChild(hav);
        var col = el('span', 'nr-hcol');
        col.appendChild(el('span', 'dk-hstamp nr-hstamp', 'Naurang'));
        col.appendChild(el('span', 'dk-hname', nm(w)));
        hero.appendChild(col);
        var ht = tally(w);
        if (ht) hero.appendChild(ht);
      }
      hero.setAttribute('aria-label', w === me ? 'Du hast gewonnen' : nm(w) + ' hat gewonnen');
      var rows = v.players.map(function (p, s) { return s; }).sort(function (a, b) { return K.winsOf(b) - K.winsOf(a) || (a === w ? -1 : b === w ? 1 : a - b); });
      list.className = 'dk-places' + (rows.length > 3 ? ' two' : '');
      rows.forEach(function (seat, k) {
        var r = el('div', 'dk-place' + (seat === w ? ' first' : '') + (seat === me ? ' me' : '') + (firstOpen ? ' drop-in' : ''));
        if (firstOpen) r.style.setProperty('--k', String(k));
        r.appendChild(avatar(seat, 'dk-pav'));
        r.appendChild(el('span', 'dk-pname', nm(seat)));
        var t = tally(seat);
        if (t) r.appendChild(t);
        list.appendChild(r);
      });
      var hb = $('nrHist');
      clear(hb);
      hb.hidden = hist.length < 2;
      if (hist.length >= 2) {
        hb.appendChild(el('span', 'dk-hl', 'Zuletzt'));
        var row = el('span', 'dk-hrow');
        hist.forEach(function (seat, i) {
          var last = i === hist.length - 1, p = seat >= 0 ? v.players[seat] : null;
          var c = el('span', 'dk-hc nr-hc' + (last ? ' last' : '') + (seat === me ? ' me' : '') + (p ? '' : ' gone'));
          if (p) { c.style.setProperty('--av-h', K.avatarHue(p.name)); if (p.bot) c.innerHTML = svgUse('i-bot'); else c.textContent = (p.name.charAt(0) || '?').toUpperCase(); }
          else c.textContent = '?';
          if (firstOpen) c.style.setProperty('--k', String(i));
          row.appendChild(c);
        });
        hb.appendChild(row);
        hb.setAttribute('aria-label', 'Die letzten Sieger: ' + hist.map(function (seat) { return seat >= 0 && v.players[seat] ? nm(seat) : 'weg'; }).join(', '));
      }
      var sk = $('nrStreak');
      sk.hidden = !streak || (!streak.n && !streak.best);
      if (streak) {
        sk.className = 'dk-streak';
        sk.textContent = streak.n >= 2 ? streak.n + ' Siege in Folge' : streak.n === 1 ? 'Sieg! Bester: ' + streak.best : streak.best ? 'Bester: ' + plural(streak.best, 'Sieg', 'Siege') + ' in Folge' : '';
        sk.hidden = !sk.textContent;
      }
    }
    var nb = $('naurang');
    if (!nb.classList.contains('ended')) {
      /* die Hand verliert oben Hebe-Raum und Versatz: ohne Sprung – der Unterschied geht in den Körper von #nrMine, von
       * dort federt liftHand sie an ihren Platz */
      var mnE = $('nrMine'), y0 = rectOf($('nrHandScroll')).y, cx0 = {}, sc;
      /* quer rücken die Gegner-Chips links neben das Blatt (sonst lägen rechte Chips darunter) – gleitend, nicht springend */
      if (K.isWide()) for (sc in chips) if (chips[sc].parentNode) cx0[sc] = rectOf(chips[sc]).x;
      nb.classList.add('ended');
      var y1 = rectOf($('nrHandScroll')).y;
      if (!K.isWide() && Math.abs(y0 - y1) > 0.5) { var mb = J.body(mnE); J.set(mb, { y: mb.p.y + (y0 - y1) }); mnE._ly = null; }
      for (sc in cx0) {
        var dx = cx0[sc] - rectOf(chips[sc]).x;
        if (Math.abs(dx) < 1 || J.reduced()) continue;
        var cb = J.body(chips[sc]);
        J.set(cb, { x: dx });
        J.to(cb, { x: 0 }, 'snap');
      }
      relayout(); cwKey = ''; if (K.isWide()) J.later(30, function () { if (active && cur) { relayout(); render(); } }); }
    if (firstOpen) {
      o.classList.add('open');
      clearTimeout(overTimer);
      overTimer = setTimeout(function () { o.classList.add('shown'); liftHand(); }, 400);
      liftHand();
    } else liftHand();
  }
  /* Beim Aufgehen der Endkarte gleitet meine Hand nach oben, bis sie 12 pt über der Blattkante steht */
  function liftHand() {
    var o = $('nrOver'), ob = o.querySelector('.nr-obox'), mn = $('nrMine');
    var won = handMode === 'won';
    if (!o.classList.contains('open') || K.isWide() || (handMode !== 'reveal' && !won)) { if (mn._ly) { mn._ly = 0; J.to(J.body(mn), { y: 0 }, 'snap'); } return; }
    if (sheetFull && mn._ly) return;   // ganz offen: das Blatt deckt die Hand, sie bleibt, wo sie in der Vorschau stand
    var sh = ob.offsetHeight, H = window.innerHeight, hs = $('nrHandScroll');
    var hb = hs.getBoundingClientRect(), b = mn._jb, cy = b ? b.p.y : 0;
    var bottom = hb.bottom - cy, tgt = Math.min(0, (H - sh - 12) - bottom);
    /* bin ich Sieger, ist die Hand leer: das Band („Naurang!“, Rosette an #nrMe) steht über dem Blatt, darunter die
     * Lücke für die Emoji-Vorschläge */
    if (won) tgt = Math.min(0, Math.round((H - sh - SUG_GAP) - ($('nrBand').getBoundingClientRect().bottom - cy)));
    /* nie über die Sieger-Hand: Band und Hand bleiben unter dem Block (bei Platznot liegt der untere Teil meiner Hand dann
     * unter dem Blatt – die Indizes oben bleiben lesbar) */
    var g = $('nrReveal')._g, top0 = mn.getBoundingClientRect().top - cy;
    if (g && g.bottom && top0 + tgt < g.bottom + 2) tgt = Math.min(0, Math.round(g.bottom + 2 - top0));
    if (mn._ly === tgt) return;
    mn._ly = tgt;
    J.to(J.body(mn), { y: tgt }, 'snap');
  }
  function overReady() { return Date.now() - overAt > 450; }
  var againWant = null, cdEnd = 0, cdSec = -1;
  function againMine() {
    var v = view(), arr = cur && cur.room && cur.room.again || [], mine = !!(v && arr[v.you] === true);
    if (againWant) { if (againWant.on === mine || Date.now() - againWant.at > 3000) againWant = null; else mine = againWant.on; }
    return mine;
  }
  function renderAgain() {
    var v = view();
    if (!v || v.phase !== 'over' || !overShown) { cdEnd = 0; return; }
    var arr = cur.room && cur.room.again || [], me = v.you, mine = againMine();
    var c = K.clock ? K.clock() : null, cd = c && c.kind === 'again' && mine ? Math.max(0, c.end - Date.now()) : -1;
    var bx = $('nrReady'), key = v.players.map(function (p, s) { return (s === me ? mine : arr[s]) ? 1 : 0; }).join('') + ':' + v.players.map(function (p) { return p.name; }).join(',');
    if (bx._k !== key) {
      var was = bx._k ? bx._k.split(':')[0] : '';
      bx._k = key;
      clear(bx);
      v.players.forEach(function (p, s) {
        var on = s === me ? mine : arr[s] === true;
        var ch = el('span', 'dk-rc' + (on ? ' on' : '') + (s === me ? ' me' : ''));
        ch.style.setProperty('--av-h', K.avatarHue(p.name));
        if (p.bot) ch.innerHTML = svgUse('i-bot'); else ch.appendChild(el('b', null, (p.name.charAt(0) || '?').toUpperCase()));
        ch.appendChild(el('i', 'dk-rk'));
        ch.setAttribute('aria-label', (s === me ? 'Du' : p.name) + (on ? ': bereit' : ': noch nicht bereit'));
        bx.appendChild(ch);
        if (on && was && was.charAt(s) === '0' && !J.reduced()) { var b = J.body(ch); J.set(b, { s: 1.35 }); J.to(b, { s: 1 }, 'lift'); }
      });
    }
    var b = $('nrRematch'), t = $('nrAgainTxt'), cls = 'btn dk-again' + (cd >= 0 ? ' go' : mine ? ' sec on' : ''), txt;
    var secs = cd >= 0 ? Math.max(1, Math.ceil(cd / 1000)) : 0;
    txt = cd >= 0 ? 'Los in ' + secs : mine ? 'Bereit' : 'Revanche';
    if (b.className !== cls) b.className = cls;
    if (t.textContent !== txt) t.textContent = txt;
    b.setAttribute('aria-pressed', mine ? 'true' : 'false');
    var bar = b.querySelector('.dk-cd');
    if (cd >= 0 && c.end !== cdEnd) {
      cdEnd = c.end;
      bar.style.transition = 'none';
      bar.style.transform = 'scaleX(' + Math.min(1, cd / (c.total || 3000)).toFixed(3) + ')';
      void bar.offsetWidth;
      bar.style.transition = 'transform ' + Math.round(cd) + 'ms linear';
      bar.style.transform = 'scaleX(0)';
    } else if (cd < 0 && cdEnd) { cdEnd = 0; bar.style.transition = 'none'; bar.style.transform = 'scaleX(0)'; }
    if (cd >= 0 && secs !== cdSec) { cdSec = secs; Snd.play('tick', 0, { gain: 0.8 }); }
    if (cd < 0) cdSec = -1;
    var others = v.players.some(function (p, s) { return s !== me && arr[s] !== true; });
    $('nrNow').hidden = !(cur.isHost && mine && cd < 0 && others);
  }
  function againTap() {
    var v = view();
    if (!v || v.phase !== 'over' || !overReady()) return;
    var on = !againMine();
    againWant = { on: on, at: Date.now() };
    Hap.fire('tap');
    Snd.play(on ? 'place' : 'flip', 0, { gain: 0.6 });
    var ok = false;
    try { ok = K.session().act({ t: 'again', on: on }); } catch (e) { ok = false; }
    if (!ok) againWant = null;
    if (on && K.emoCover) K.emoCover();
    renderAgain();
    if (on && !J.reduced()) J.kick(J.body($('nrRematch')), { s: -2 }, 'lift');
  }
  function sheetToggle(full) {
    sheetFull = full == null ? !sheetFull : !!full;
    $('nrOver').classList.toggle('full', sheetFull);
    Hap.fire('tick');
    /* ganz offen deckt das Blatt die Stelle der Vorschläge (Sieger-Held, Bereit-Chips): sie weichen */
    if (sheetFull && K.emoCover) K.emoCover();
    setTimeout(liftHand, 30);
  }

  /* ---------- Geisterhand (5.6, 12.9): zeigt die erste Geste vor, höchstens 2× je Hinweis ---------- */
  var ghostKey = '';
  function ghostPlan() {
    var v = view();
    if (!v || !K.ghost || !K.help() || v.phase !== 'play') return;
    var key = cur.code + ':' + v.seq;
    if (ghostKey === key) return;
    ghostKey = key;
    setTimeout(function () { ghostCheck(key); }, 1300);
  }
  function ghostCheck(key) {
    var v = view();
    if (!v || !active || cur.code + ':' + v.seq !== key || ov || pend || peek || sel || endRun || od || !screenOn() || !visible()) return;
    /* solange „Sammle Reihen“ im Band steht, wartet die Geisterhand (goalSoon plant sie danach neu) */
    if (goalT) return;
    var d = disp(), need = myNeed(d), k = '', a = null, b = null, card = null;
    if (need === 'draw' && !learned('draw')) { k = 'draw'; var sr = L().stock; a = center(sr); }
    else if (need === 'draw' && d.stock <= 0 && d.pile >= 2 && !learned('flip')) { k = 'flip'; a = center(L().stock); }
    else if (need === 'draw' && d.my.canTake && d.top && !learned('take') && myTurns <= 3) {
      /* „Oder offene Karte nehmen“: der Finger zieht eine blasse Kopie der offenen Karte an ihren Platz in der Hand */
      var tn = pileTopNode(), pr0 = L().pile;
      a = center(pr0);
      /* Ziel: mitten auf die Hand (die mittlere Karte), nicht in den Hebe-Raum darüber */
      var mh = handNodes[handOrder[handOrder.length >> 1]], hb = handCenter();
      if (mh) { var mr = rectOf(mh._card); hb = box({ x: mr.x + mr.w / 2, y: mr.y + mr.h / 2 }, cardW()); }
      b = center(hb);
      if (tn) { var tr = flatRect(tn); tr.r = spotOf(d.top); card = { node: tn, r: tr, to: { x: hb.x, y: hb.y, w: hb.w, h: hb.h } }; }
      k = 'take';
    }
    else if (need === 'finish' && !learned('fin') && !$('nrFinish').hidden) {
      /* „Alle Reihen! Fertig drücken“: der Finger tippt auf den Knopf (ohne Text – Knopf und großes Wort sagen es) */
      var fr = rectOf($('nrFinish'));
      if (fr.w) { a = { x: fr.x + fr.w * 0.62, y: fr.y + fr.h * 0.5 }; k = 'fin'; }
    }
    else if (need === 'discard' && !learned('flick') && !learned('disc')) {
      var id = d.my.discardable[0];
      if (drawnId && d.my.discardable.indexOf(drawnId) >= 0) id = drawnId;
      var hc = id && handNodes[id];
      if (hc) {
        var r = rectOf(hc._card), vis = handStep > 0 ? Math.min(handStep, r.w) : r.w;
        a = { x: r.x + vis * 0.5, y: r.y + r.h * 0.3 };
        var pr = L().pile;
        b = center(pr);
        var cr = flatRect(hc._card); cr.r = handTf[id] ? handTf[id].r : 0;
        card = { node: hc._card, r: cr, to: { x: pr.x, y: pr.y, w: pr.w, h: pr.h } };
        k = 'flick';
      }
    }
    if (!k || !a) return;
    var n = +(tips['nr-g-' + k] || 0);
    if (n >= 2) return;
    tips['nr-g-' + k] = n + 1;
    K.lsSet('karma.tips', JSON.stringify(tips));
    K.ghost(a, b, 2, card);
  }

  /* ---------- Lupe bei langem Drücken auf die Ablage: die oberste Karte groß, darunter „12 Karten darunter“ ---------- */
  var hold = null, holdAte = 0;
  function holdStart(e, kind, seat) {
    if (!active || !cur || !cur.view || hold || (e.pointerType === 'mouse' && e.button !== 0)) return;
    var h = { kind: kind, id: e.pointerId, x: e.clientX, y: e.clientY, open: false, seat: seat };
    hold = h;
    h.t = setTimeout(function () { if (hold === h && !(od && od.wrap)) holdOpen(h); }, 380);
  }
  function holdEnd(e) {
    var h = hold;
    if (!h || (e && e.pointerId !== h.id)) return;
    hold = null;
    clearTimeout(h.t);
    if (h.open) { holdAte = Date.now(); holdClose(h); }
  }
  function holdOpen(h) {
    var d = disp();
    h.open = true;
    if (od && od.id === h.id) od.dead = true;
    if (!J.reduced() && !Hap.ios()) Hap.fire('tick');
    if (h.kind === 'stock') {
      var sr = L().stock;
      bubble(sr.x + sr.w / 2, sr.y + sr.h + 22, d.stock ? plural(d.stock, 'Karte', 'Karten') + (d.flips ? ' · ' + d.flips + '× umgedreht' : '') : d.pile >= 2 ? 'Leer – antippen dreht um' : 'Leer');
      return;
    }
    if (h.kind === 'chip') { holdMark(h, d); return; }
    if (!d.top) { var pr0 = L().pile; bubble(pr0.x + pr0.w / 2, pr0.y + pr0.h + 22, 'Noch leer'); return; }
    var layer = $('fx'), G = L(), W = window.innerWidth;
    var dim = el('div', 'spot lupe-dim');
    layer.appendChild(dim);
    J.tween(J.body(dim, { o: 0 }, { fx: true }), { o: 1 }, { dur: 140 });
    h.dim = dim;
    var tn = pileTopNode(), from = tn ? flatRect(tn) : pileRect(d.top);
    from.r = spotOf(d.top);
    if (tn) tn.style.visibility = 'hidden';
    h.tn = tn;
    var bw = Math.round(Math.min(150, W * 0.4, G.center.h * 0.6)), cx = G.center.x + G.center.w / 2, cy = G.center.y + G.center.h / 2;
    var to = { x: cx - bw / 2, y: cy - bw * 0.7, w: bw, h: bw * 1.4, r: -3 };
    var big = J.card(face(d.top), bw, null, layer);
    J.fly(big, from, to, { dur: 260, land: 0.4, keep: true, spin: 0, arc: 16 });
    h.big = big; h.from = from;
    var under = d.pile - 1;
    J.later(200, function () { if (h.open) bubble(cx, to.y + bw * 1.4 + 18, under > 0 ? plural(under, 'Karte', 'Karten') + ' darunter' : 'Nichts darunter'); });
    Snd.play('flip', 0, { gain: 0.5 });
  }
  /* Lupe auf die „Zuletzt“-Marke eines Gegners (26 × 36 pt): langes Drücken auf den Chip – die genommene Karte groß
   * unter dem Chip (zur Tischmitte hin), darunter „Ada nahm ♥7“; gezogen bzw. leer: nur die Sprechblase */
  function holdMark(h, d) {
    var seat = h.seat, v = d.v, c = chips[seat], G = L().chip[seat];
    if (!c || !G || !v.players[seat]) return;
    var last = d.last[seat], nm = nameOf(v, seat), mn = c._mark.firstChild;
    J.kick(J.body(c._av), { s: 1.6 }, 'lift');
    if (!last || last.how !== 'take' || !mn) {
      bubble(G.x, G.y + G.w / 2 + 34, last ? nm + ' zog verdeckt' : nm + ': ' + plural(d.n[seat], 'Karte', 'Karten'));
      return;
    }
    var layer = $('fx'), W = window.innerWidth, H = window.innerHeight;
    var dim = el('div', 'spot lupe-dim');
    layer.appendChild(dim);
    J.tween(J.body(dim, { o: 0 }, { fx: true }), { o: 1 }, { dur: 140 });
    h.dim = dim;
    var from = flatRect(mn);
    from.r = K.isWide() ? 5 : c.parentNode === $('nrR') ? -8 : 8;
    mn.style.visibility = 'hidden';
    h.tn = mn;
    var bw = Math.round(Math.min(108, W * 0.28, H * 0.22)), bh = bw * 1.4;
    /* unter dem Chip, zur Mitte hin versetzt; Seiten-Chips (Hufeisen) daneben */
    var cx = G.x, top = G.y + G.w / 2 + 22;
    if (c.parentNode === $('nrL')) { cx = G.x + G.w / 2 + bw / 2 + 14; top = G.y - bh / 2; }
    else if (c.parentNode === $('nrR')) { cx = G.x - G.w / 2 - bw / 2 - 14; top = G.y - bh / 2; }
    cx = Math.max(bw / 2 + 10, Math.min(W - bw / 2 - 10, cx));
    top = Math.max(8, Math.min(H - bh - 48, top));
    var to = { x: cx - bw / 2, y: top, w: bw, h: bh, r: -3 };
    var big = J.card(face(last.card), bw, null, layer);
    J.fly(big, from, to, { dur: 240, land: 0.4, keep: true, spin: 0, arc: 10 });
    h.big = big; h.from = from;
    /* das Schild hängt an der Unterkante der großen Karte (nicht auf Stapel und Ablage darunter) */
    J.later(180, function () { if (h.open) bubble(cx, top + bh - 2, nm + ' nahm ' + cardTxt(last.card), 1400); });
    Snd.play('flip', 0, { gain: 0.5 });
  }
  function holdClose(h) {
    h.open = false;
    if (h.big) J.fly(h.big, null, h.from, { dur: 180, arc: 0, spin: 0, land: 0 }).then(function () { if (h.tn) h.tn.style.visibility = ''; });
    var dim = h.dim;
    if (dim && dim._jb) J.tween(dim._jb, { o: 0 }, { dur: 160 }).then(function () { drop(dim); });
    /* das Schild („Ben nahm ♣9“, „12 Karten darunter“) gehört zur großen Karte: es geht mit ihr */
    var b = bubNode;
    if (h.big && b) {
      bubNode = null;
      if (b._jb) J.tween(b._jb, { o: 0 }, { dur: 120 }).then(function () { drop(b); }); else drop(b);
    }
  }
  doc.addEventListener('pointermove', function (e) {
    var h = hold;
    if (!h || e.pointerId !== h.id || h.open) return;
    var dx = e.clientX - h.x, dy = e.clientY - h.y;
    if (dx * dx + dy * dy > 100) { clearTimeout(h.t); hold = null; }
  });
  doc.addEventListener('pointerup', holdEnd);
  doc.addEventListener('pointercancel', holdEnd);

  /* Kleine Sprechblase (ein Wort, federt herein, verblasst nach 1,1 s) */
  function bubble(x, y, txt, ms) {
    if (bubNode) { drop(bubNode); bubNode = null; }
    var b = el('div', 'dk-bub nr-bub');
    b.appendChild(el('span', null, txt));
    var W = window.innerWidth;
    b.style.top = Math.round(y) + 'px';
    $('fx').appendChild(b);
    /* Breite einmal messen (ein Wort bis ein ganzer Satz): die Blase bleibt ganz auf dem Bildschirm, 8 pt Rand */
    var hw = Math.min(W / 2, (b.firstChild.offsetWidth || 160) / 2 + 8);
    b.style.left = Math.round(Math.max(hw, Math.min(W - hw, x))) + 'px';
    bubNode = b;
    var jb = J.body(b, null, { fx: true });
    if (J.reduced()) J.set(jb, { o: 1 }); else { J.set(jb, { s: 0.6, o: 0 }); J.to(jb, { s: 1, o: 1 }, 'lift'); }
    setTimeout(function () {
      if (bubNode !== b) return;
      J.tween(jb, { o: 0, y: -8 }, { dur: 180 }).then(function () { drop(b); if (bubNode === b) bubNode = null; });
    }, ms || 1100);
  }
  function pileBubble() {
    var d = disp(), pr = L().pile;
    Hap.fire('tick');
    J.kick(J.body($('nrPile')), { y: -120 }, 'lift');
    bubble(pr.x + pr.w / 2, pr.y + pr.h + 22, d.top ? (d.pile > 1 ? plural(d.pile - 1, 'Karte', 'Karten') + ' darunter' : 'Nur diese') : 'Noch leer');
  }
  function chipTap(e) {
    var c = e.target.closest ? e.target.closest('.nrc') : null;
    if (!c || !cur || !active || Date.now() - holdAte < 400) return;
    var seat = +c.getAttribute('data-seat'), p = cur.lobby && cur.lobby.players[seat];
    if (cur.isHost && p && !p.bot && !p.left && (p.auto || p.online === false)) { K.askAuto(seat, !p.auto); return; }
    var v = view(), G = L().chip[seat];
    if (!v || !v.players[seat] || !G) return;
    Hap.fire('tick');
    J.kick(J.body(c._av), { r: 240 }, 'wobble');
    if (c.classList.contains('pen')) swing(c._pen);
    var d = disp(), last = d.last[seat], nm = short(v.players[seat].name);
    var txt = last ? (last.how === 'take' ? nm + ' nahm ' + cardTxt(last.card) : nm + ' zog verdeckt') : nm + ': ' + plural(d.n[seat], 'Karte', 'Karten');
    bubble(G.x, G.y + G.w / 2 + 34, txt);
  }
  function goalTap() {
    var v = view();
    if (!v || !active) return;
    Hap.fire('tick');
    var g = $('nrGoal'), r = rectOf(g);
    J.kick(J.body(g), { s: 2 }, 'lift');
    bubble(r.x + r.w / 2, r.y + r.h + 22, v.hand + ' Karten · Reihen ' + v.lens.join(' + '), 1400);
  }

  /* ---------- Ereignisse der Bedienung ---------- */
  $('nrHand').addEventListener('pointerdown', function (e) {
    var hc = e.target.closest ? e.target.closest('.hc') : null;
    if (!hc || !cur || !active || hc.classList.contains('ph')) return;
    var id = hc.getAttribute('data-id');
    if (incoming[id]) return;
    downAt = Date.now();
    K.startPress(e, dragInfo(id, hc));
  });
  $('nrHandScroll').addEventListener('scroll', edgeSoon, { passive: true });
  $('nrStock').addEventListener('pointerdown', function (e) { if (active) stockPress(e); });
  $('nrPile').addEventListener('pointerdown', function (e) { if (active) pilePress(e); });
  $('nrPeek').addEventListener('pointerdown', function (e) { if (active) peekPress(e); });
  $('nrFinish').addEventListener('click', finishNow);
  $('nrGoal').addEventListener('click', goalTap);
  $('nrTag').addEventListener('click', awayTap);
  $('nrRematch').addEventListener('click', againTap);
  $('nrNow').addEventListener('click', function () { if (overReady()) K.askRematch(); });
  $('nrToLobby').addEventListener('click', function () { if (overReady()) K.session().lobby({ op: 'toLobby' }); });
  $('nrGrip').addEventListener('click', function () { sheetToggle(); });
  (function () {
    var g0 = null;
    $('nrGrip').addEventListener('pointerdown', function (e) { g0 = { y: e.clientY, id: e.pointerId }; });
    doc.addEventListener('pointerup', function (e) {
      if (!g0 || e.pointerId !== g0.id) return;
      var dy = e.clientY - g0.y;
      g0 = null;
      if (dy < -24) sheetToggle(true); else if (dy > 24) sheetToggle(false);
    });
  })();
  /* langes Drücken auf einen Gegner-Chip: Lupe auf seine „Zuletzt“-Marke */
  ['nrTop', 'nrL', 'nrR'].forEach(function (k) {
    $(k).addEventListener('pointerdown', function (e) {
      var c = e.target.closest ? e.target.closest('.nrc') : null;
      if (c && active) holdStart(e, 'chip', +c.getAttribute('data-seat'));
    });
  });
  $('nrTop').addEventListener('click', chipTap);
  $('nrL').addEventListener('click', chipTap);
  $('nrR').addEventListener('click', chipTap);
  /* Ein Tipp irgendwo kürzt die Flüge; neben Hand und Ablage hebt er die Wahl auf */
  $('naurang').addEventListener('pointerdown', function (e) {
    if (ov || J.busy()) J.hurry(4);
    if (endRun) J.hurry(4);
    if (sel && !(e.target.closest && (e.target.closest('#nrHand') || e.target.closest('#nrPile') || e.target.closest('#nrPeek')))) unselect();
  }, true);

  /* Sicherheitsnetz: Ändert sich die Größe von Mitte oder Hand, wird neu gemessen */
  if (window.ResizeObserver) {
    var roT = 0, ro = new ResizeObserver(function () {
      if (!active || roT) return;
      roT = requestAnimationFrame(function () { roT = 0; if (lay && lay.hw !== $('nrHandScroll').clientWidth) resize(); });
    });
    ro.observe($('nrHandScroll'));
    ro.observe($('nrCenter'));
  }
  function resize() {
    if (!active || !cur || !cur.view) return;
    relayout();
    cwKey = '';
    revealKey = '';
    render();
    renderPeek();
  }

  /* ---------- Für die Emoji-Reaktionen (emo.js): wo die Plätze sind ---------- */
  function spot(seat) {
    var v = view();
    if (!v || seat == null || seat < 0 || !v.players[seat]) return null;
    /* Rundenende, ich bin Sieger: Reaktionen auf mich landen über meinen Reihen (über dem Namensschild), nicht auf dem Text */
    var rg = seat === v.you && v.phase === 'over' && v.winner === v.you ? $('nrReveal')._g : null;
    if (rg) { var rb = rectOf($('nrReveal')), ry = rb.y + rg.ny - 20; return { x: rb.x + rg.cx, y: ry, r: 16, ly: ry }; }
    if (seat === v.you) {
      var t = $('nrTag'), tag = t && t.offsetParent && t.offsetWidth, r = tag ? rectOf(t) : rectOf($('nrBand'));
      if (!r.w) r = rectOf($('nrHandScroll'));
      if (!r.w) return null;
      var cy = tag ? r.y + r.h / 2 : r.y + Math.min(r.h / 2, 12);
      return { x: r.x + r.w / 2, y: cy, r: Math.min(22, Math.max(10, r.h / 2)), ly: cy - 30 };
    }
    var c = chips[seat];
    if (!c || !c.parentNode) return null;
    var ar = rectOf(c._av);
    return ar.w ? { x: ar.x + ar.w / 2, y: ar.y + ar.h / 2, r: ar.w / 2 } : null;
  }
  function targets() {
    var v = view(), out = [];
    if (!v) return out;
    for (var s in chips) { var c = spot(+s); if (c && +s !== v.you) { c.seat = +s; out.push(c); } }
    return out;
  }
  function hit(seat) {
    var v = view();
    if (!v) return;
    if (seat === v.you) { J.kick(J.body($('nrTag')), { y: 160 }, 'lift'); return; }
    var c = chips[seat];
    if (c && !J.reduced()) J.kick(J.body(c._av), { r: 120 }, 'wobble');
  }
  function emoBtn() { return $('nrOver').classList.contains('open') ? $('nrOverEmo') : $('nrEmo'); }
  /* Vorschlags-Chips (emo.js suggest): drei Chips in einer Reihe (≈ 144 × 46 pt) an einer freien Stelle.
   * Rundenende hochkant: bin ich Sieger, zwischen Band und Blatt (liftHand hält dort SUG_GAP frei); sonst in die Lücke
   * zwischen Sieger-Hand und Band; ist keine frei, auf die Oberkante des Blatts (dort liegt nur der untere Teil meiner
   * Karten). Ganz offenes Blatt: keine (sheetToggle). Im Spiel: der freie Filz zwischen Mitte und Band (bzw. über der
   * Mitte), nie über Chips, „Zuletzt“-Marken oder der Fehl-Pille – sonst wie emo.js es macht (Bogen über dem Knopf). */
  var SUG_GAP = 56;
  function sugAt() {
    var v = view();
    if (!v || !active || K.isWide()) return null;
    if (v.phase !== 'over') return playSpot();
    if (sheetFull) return null;
    var x = window.innerWidth / 2, H = window.innerHeight, sTop = H - sheetH(), mn = $('nrMine');
    var dy = (mn._ly || 0) - (mn._jb ? mn._jb.p.y : 0), br = rectOf($('nrBand')), bTop = br.y + dy, bBot = br.y + br.h + dy;
    if (v.winner === v.you && sTop - bBot >= 48) return { x: x, y: (bBot + sTop) / 2 + 3 };
    var g = $('nrReveal')._g;
    if (g && g.bottom && bTop - g.bottom >= 52) return { x: x, y: (g.bottom + bTop) / 2 + 4 };
    return { x: x, y: sTop + 4 };
  }
  function obstacles() {
    var out = [], m = $('nrMiss').firstChild;
    for (var s in chips) {
      var c = chips[s];
      if (!c.parentNode) continue;
      out.push(rectOf(c));
      if (c._mark.classList.contains('on')) out.push(rectOf(c._mark));
    }
    if (m && !$('nrMiss').classList.contains('hide')) out.push(rectOf(m));
    return out.filter(function (r) { return r && r.w; });
  }
  function playSpot() {
    var W = window.innerWidth, mid = rectOf($('nrMid')), band = rectOf($('nrBand')), top = rectOf($('naurang').querySelector('.nr-top'));
    if (!mid.w || !band.w) return null;
    var obs = obstacles().concat([mid, rectOf($('nrEmo'))]), tag = $('nrTag');
    if (tag.firstChild) obs.push(rectOf(tag));
    /* nicht dran: das Band ist unsichtbar – frei ist der Filz bis zur Oberkante der Karten */
    var hb = rectOf($('nrHand')), low = $('nrBand').classList.contains('on') || !hb.h ? band.y : Math.max(band.y, hb.y - 6);
    var ys = [], hiTop = top.y + top.h;
    for (var s in chips) { var cr = rectOf(chips[s]); if (cr.w && chips[s].parentNode === $('nrTop')) hiTop = Math.max(hiTop, cr.y + cr.h); }
    if (low - (mid.y + mid.h) >= 50) ys.push((mid.y + mid.h + low) / 2 + 2);
    if (mid.y - hiTop >= 50) ys.push((hiTop + mid.y) / 2 + 2);
    var xs = [W / 2, W / 2 + 46, W / 2 - 46, W / 2 + 90, W / 2 - 90];
    for (var i = 0; i < ys.length; i++) {
      for (var j = 0; j < xs.length; j++) {
        var r = { x: xs[j] - 76, y: ys[i] - 30, w: 152, h: 54 };
        if (r.x < 6 || r.x + r.w > W - 6) continue;
        var hit = obs.some(function (o) { return r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y; });
        if (!hit) return { x: xs[j], y: ys[i] };
      }
    }
    return null;
  }
  function avoid() { var r = rectOf($('nrMid')); return (r.w ? [r] : []).concat(obstacles()); }
  /* Applaus der Bots (12.7) kommt erst nach dem Stempel: Reaktionen auf den Sieger warten, solange Reihen fliegen
   * und „NAURANG“ auf seinem Chip liegt */
  function emoHold(seat) {
    var v = view();
    if (!active || !v || v.phase !== 'over' || seat !== v.winner) return 0;
    return stampNode || (endRun && !endRun.done) ? 250 : 0;
  }

  return {
    owns: owns, apply: apply, leave: leave, render: function () { if (active && cur) render(); }, tick: tick, resize: resize,
    active: function () { return active; },
    spot: spot, targets: targets, hit: hit, emoBtn: emoBtn, avoid: avoid, sugAt: sugAt, emoHold: emoHold
  };
};
