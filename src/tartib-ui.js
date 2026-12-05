/* Tartib-Tisch (DESIGN.md 13 Tartib, 3 Gesten, 4.1 Grundregeln, 5.4/5.5 Tisch- und Endkarten-Muster, 14 Einbau).
 * Eigener Bildschirm #tartib im Spiel – KARMA (#game), Durak (#durak) und Naurang (#naurang) bleiben unberührt. app.js
 * ruft TartibTisch(K) einmal auf und reicht seine Werkzeuge (K: el, $, rectOf, flatRect, cardFace, Snd, Hap, toast …)
 * herein. Die Sicht kommt aus TartibEngine.viewFor (Kopf von tartib.js); gespielt wird nur über
 * session.act({t:'up'|'flip'|'place', to, card}).
 *
 * Grundsätze wie bei Durak und Naurang: Rendern ist idempotent. Animiert wird nur, wenn view.seq um genau 1 steigt;
 * dann zeigt der Tisch bis zur Landung einen Zwischenstand (ov.S), danach den echten Stand. Eigene Züge sind
 * optimistisch (pend): `up` und `place` fliegen beim Tipp, Aufdecken gleitet verdeckt auf die Kante und dreht sich auf,
 * sobald der Stand kommt; lehnt der Host ab, geht die Karte zurück. Ein Tipp irgendwo kürzt laufende Flüge (hurry 4).
 * Tartib hat 250–650 Aktionen je Partie – darum Tempo mit Lesbarkeit (13.6): jedes Kettenglied wird schneller
 * (max(350, 560 − 32k) ms), liegt aber immer kurz offen. „Gemessen wird selten“: Lage einmal je Größe (L()). */
var TartibTisch = function (K) {
  'use strict';
  var TE = window.TartibEngine, J = K.J, Snd = K.Snd, Hap = K.Hap, doc = document;
  if (!TE || !J) return null;
  var $ = K.$, el = K.el, clear = K.clear, drop = K.drop, rectOf = K.rectOf, flatRect = K.flatRect, svgUse = K.svgUse, suitSvg = K.suitSvg;

  var SUIT_NAME = { S: 'Pik', H: 'Herz', D: 'Karo', C: 'Kreuz' };
  var SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
  var COLS = ['S', 'H', 'C', 'D'];                    // feste Plätze je Farbe, abwechselnd schwarz/rot (13.3)
  var RANK_TXT = { 11: 'B', 12: 'D', 13: 'K', 14: 'A' };
  var OTHER = 0.4;                                     // Aktionen der anderen −8 dB (13.8)

  var cur = null, active = false;
  var ov = null;             // Zwischenstand während einer Animation: {S, held}
  var pend = null;           // eigener, noch unbestätigter Zug {t, seq, after, card, to, wrap, landed, recycle}
  var sel = false;           // meine offene Karte ist gewählt (mehrere Ziele)
  var flipQ = 0;             // ein vorgemerkter Tipp auf den verdeckten Stapel (13.5 „Tippen im Takt“)
  var holdF = null;          // Halten = weiter aufdecken {id, at, t}
  var upGate = -1;           // seq, bei der meine offene Karte spielbar wurde: Vorgemerktes verfällt
  var chips = {};
  var wordNode = null, stampNode = null, bubNode = null;
  var overShown = false, overAt = 0, overTimer = 0, endRun = null, scratchSeq = -1;
  var afterSettle = null, autoSeq = -1, wasMine = false, myTurns = 0, myTurnAt = 0, misses = 0;
  var cnt = { seq: 0, seat: -1, n: 0, loads: {} };   // Kette: gelegte Karten des Spielers am Zug (13.6)
  var lastN = 99, flipTaps = 0, rcyWord = '';
  var evLoad = 0;                                       // Ladungen auf das Ziel des gerade gezeigten Ereignisses
  var tips = {};
  try { tips = JSON.parse(K.lsGet('karma.tips') || '{}') || {}; } catch (e) { tips = {}; }

  /* ---------- kleine Helfer ---------- */
  function rank(c) { return TE.rank(c); }
  function suit(c) { return TE.suit(c); }
  function face(id, extra) { return K.cardFace(id, extra); }
  function back(extra) { return K.cardBack(extra); }
  function view() { return cur && cur.stage === 'game' ? cur.view : null; }
  function short(n) { return String(n || '').replace(/^Bot /, ''); }
  function nameOf(v, s) { return v.players[s] ? short(v.players[s].name) : '?'; }
  function hash(s) { var h = 7; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  /* Lage einer Tischkarte: ±1,5° aus der Karten-ID */
  function tilt(id) { return id ? ((hash(id) % 31) - 15) / 10 : 0; }
  function visible() { return doc.visibilityState !== 'hidden'; }
  function screenOn() { return active && doc.body.getAttribute('data-screen') === 'game'; }
  function center(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
  function box(c, w) { return { x: c.x - w / 2, y: c.y - w * 0.7, w: w, h: w * 1.4, r: 0 }; }
  function cardTxt(c) { return c ? SUIT_SYM[suit(c)] + (RANK_TXT[rank(c)] || rank(c)) : ''; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function inRect(x, y, r, pad) { pad = pad || 0; return r && x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad; }
  /* Kettenglied k (0, 1, 2 …): Aufdrehen, offen liegen, Flug (13.6 „Tempo“) */
  function tFlip(k) { return Math.max(140, 220 - 12 * k); }
  function tLie(k) { return Math.max(40, 80 - 6 * k); }
  function tFly(k) { return Math.max(170, 260 - 14 * k); }

  /* ---------- Tischmitte: welcher Stapel, welcher Platz ---------- */
  /* Index des Stapels, auf den `c` passt (-2: eine 2 eröffnet, -1: passt nicht) – dieselbe Wahl wie der Regelkern
   * (erster Stapel in Eröffnungs-Reihenfolge, 13.2 „Zwillings-Stapel“) */
  function tIndex(c, table) {
    var r = rank(c), f = suit(c);
    if (r === 2) return -2;
    for (var i = 0; i < table.length; i++) if (table[i].s === f && table[i].top && rank(table[i].top) === r - 1) return i;
    return -1;
  }
  /* Platz-Schlüssel je Stapel: Farbe + wievielter Stapel dieser Farbe ('H0', 'H1') */
  function keyOf(table, i) {
    var f = table[i].s, k = 0;
    for (var j = 0; j < i; j++) if (table[j].s === f) k++;
    return f + k;
  }
  function countSuit(table, f) { var k = 0; for (var i = 0; i < table.length; i++) if (table[i].s === f) k++; return k; }
  /* Das eine Tisch-Ziel einer Karte (Schlüssel) oder null */
  function tableTarget(c, table) {
    var i = tIndex(c, table);
    if (i === -2) return suit(c) + countSuit(table, suit(c));
    return i >= 0 ? keyOf(table, i) : null;
  }
  function putT(table, c) {
    var i = tIndex(c, table);
    if (i === -2) table.push({ s: suit(c), top: c, n: 1 });
    else if (i >= 0) { table[i].top = c; table[i].n++; }
  }
  function slotRows(decks) {
    if (decks === 2) return [COLS, COLS];
    if (decks === 1.5) return [COLS, [null, 'H', null, 'D']];
    return [COLS];
  }

  /* ---------- Gemessene Lage (einmal je Größe/Sitzordnung) ---------- */
  var lay = null, layKey = '';
  function still(n) {
    var r = flatRect(n), b = n._jb;
    return { x: r.x - (b ? b.p.x : 0), y: r.y - (b ? b.p.y : 0), w: r.w, h: r.h };
  }
  function L() {
    if (lay) return lay;
    lay = { root: rectOf($('tartib')), mid: rectOf($('ttMid')), center: rectOf($('ttCenter')), band: rectOf($('ttBand')),
      down: still($('ttDown')), slot: still($('ttSlot')), up: still($('ttUp')), piles: rectOf($('ttPiles')), top: rectOf($('ttTop')),
      pile: {}, chip: {} };
    var ps = $('ttMid').querySelectorAll('.tt-pile');
    for (var i = 0; i < ps.length; i++) lay.pile[ps[i].getAttribute('data-k')] = still(ps[i]);
    lay.tw = ps.length ? ps[0].offsetWidth : 60;
    var mr = lay.mid;
    for (var s in chips) {
      var c = chips[s];
      if (!c.parentNode) continue;
      var ar = rectOf(c._av), b = c._av._jb, bx = b ? b.p.x : 0, by = b ? b.p.y : 0;
      var nr = rectOf(c._nm), side = !!(c.parentNode && c.parentNode.classList.contains('dk-side'));
      /* nb: Unterkante des Namensschilds – ist es ausgeblendet (quer in der Kopfzeile, kleine Seiten-Chips), die des Avatars */
      lay.chip[s] = { x: ar.x + ar.w / 2 - bx, y: ar.y + ar.h / 2 - by, w: c._av.offsetWidth, mini: still(c._m), nb: nr.h ? nr.y + nr.h : ar.y + ar.h - by, side: side,
        left: side && c.parentNode.id === 'ttL', box: rectOf(c) };
    }
    if (lay.band.h) doc.documentElement.style.setProperty('--ttt', Math.round(window.innerHeight - lay.band.y + 46) + 'px');
    if (mr.h) doc.documentElement.style.setProperty('--tttt', Math.round(Math.max(lay.top.y + lay.top.h + 4, mr.y - 48)) + 'px');
    return lay;
  }
  var layGen = 0;
  function relayout() { lay = null; layGen++; }
  function tw() { return L().tw || 60; }
  function mw() { return L().slot.w || 90; }

  /* ---------- Anzeigezustand ----------
   * S (Tisch wie gezeigt): phase, turn, step, flip, table [{s, top, n}], P [{down, up, top, out, place}], chain {seat, n}.
   * Ohne ov gilt der echte Stand, darüber legt sich ein offener eigener Zug (pend). top '' = offen, Karte noch unbekannt. */
  function stateOf(v) {
    return {
      phase: v.phase, turn: v.turn, step: v.step, flip: v.flip,
      table: v.table.map(function (x) { return { s: x.s, top: x.top, n: x.cards.length }; }),
      P: v.players.map(function (p) { return { down: p.down, up: p.up, top: p.top, out: p.out, place: p.place }; }),
      chain: cnt.seq === v.seq ? { seat: cnt.seat, n: cnt.n } : { seat: v.turn, n: 0 }, deal: false
    };
  }
  function copyS(S) {
    return { phase: S.phase, turn: S.turn, step: S.step, flip: S.flip, deal: S.deal,
      table: S.table.map(function (x) { return { s: x.s, top: x.top, n: x.n }; }),
      P: S.P.map(function (p) { return { down: p.down, up: p.up, top: p.top, out: p.out, place: p.place }; }),
      chain: { seat: S.chain.seat, n: S.chain.n } };
  }
  function disp() {
    var v = cur.view, me = v.you, o = ov || {}, S = o.S ? o.S : stateOf(v);
    var d = { v: v, me: me, S: S, my: o.S ? (o.held ? null : v.my) : v.my, anim: !!o.S };
    if (pend && !o.S) {
      S = copyS(S);
      d.S = S;
      var P = S.P[me];
      if (pend.t === 'up') {
        if (P.top === pend.card) { P.up--; P.top = P.up > 0 ? '' : null; }
        if (pend.landed) landOn(S, pend.to, pend.card, me);
      } else if (pend.t === 'place') {
        if (S.flip === pend.card) { S.flip = null; S.step = 'own'; }
        if (pend.landed) landOn(S, pend.to, pend.card, me);
      } else if (pend.t === 'flip') {
        if (pend.recycle && P.down === 0) { P.down = P.up; P.up = 0; P.top = null; }
        P.down = Math.max(0, P.down - 1);
      }
      d.my = null;
    }
    return d;
  }
  function landOn(S, to, c, seat) {
    if (to === 'T') putT(S.table, c);
    else if (S.P[to]) { S.P[to].up++; S.P[to].top = c; }
  }
  function nOf(S, i) { return S.P[i].down + S.P[i].up + (S.flip && S.turn === i && S.step === 'place' ? 1 : 0); }
  function myTurnD(d) { return d.S.phase === 'play' && d.S.turn === d.me && !d.S.deal; }
  /* Meine Ziele gerade: Schritt place → Ziele der aufgedeckten Karte, gewählte offene Karte → ihre Ziele */
  function myTargets(d) {
    var my = d.my;
    if (!my || !myTurnD(d) || pend) return [];
    if (my.step === 'place') return my.placeTargets || [];
    if (my.step === 'own' && sel) return my.upTargets || [];
    return [];
  }
  function heldCard(d) {
    var my = d.my;
    if (!my) return null;
    if (my.step === 'place') return my.flip;
    if (my.step === 'own' && sel) return my.upCard;
    return null;
  }

  /* ---------- Rendern ---------- */
  function render() {
    if (!cur || !cur.view) return;
    var d = disp();
    sizeTable(d.v);
    renderTop(d);
    renderOpps(d);
    renderMid(d);
    renderBand(d);
    renderMine(d);
    renderHover(d);
    renderOver(d);
    var ch = myTargets(d).length > 0, tt = $('tartib');
    if (tt.classList.contains('choosing') !== ch) tt.classList.toggle('choosing', ch);
    if (K.tension) K.tension(tension(d));
    tick();
    if (lupe && lupe.open) lupeSync();
  }
  var sizeKey = '';
  function sizeTable(v) {
    var k = v.players.length - 1, wide = K.isWide(), sd = sides(k) > 0;
    var key = v.decks + ':' + k + ':' + (wide ? 1 : 0) + ':' + window.innerWidth + 'x' + window.innerHeight;
    if (key === sizeKey) return;
    sizeKey = key;
    var t = $('tartib');
    t.setAttribute('data-decks', String(v.decks));
    t.classList.toggle('sided', sd);
    $('ttTable').setAttribute('data-k', String(k));
    relayout();
  }

  /* ---------- Spannung (13.8) ---------- */
  function tension(d) {
    var S = d.S, act = [], lo = 99, i;
    if (S.phase !== 'play' || S.deal) return 0;
    for (i = 0; i < S.P.length; i++) if (!S.P[i].out) { act.push(i); lo = Math.min(lo, nOf(S, i)); }
    var anyOut = act.length < S.P.length, lv = 0;
    if (lo <= 6 || anyOut) lv = 1;
    /* „nur noch 3 aktiv“ zählt erst, wenn schon jemand raus ist – sonst stünde eine Partie zu dritt von Anfang an auf 2 */
    if (lo <= 3 || (act.length <= 3 && anyOut)) lv = 2;
    if (lo <= 1 || (act.length <= 2 && lo <= 3)) lv = 3;
    return lv;
  }

  /* ---------- Kopfleiste ---------- */
  var topFlash = '', topFlashT = 0;
  function flashTop(t, ms) {
    topFlash = t;
    clearTimeout(topFlashT);
    topFlashT = setTimeout(function () { topFlash = ''; if (active && cur) renderTop(disp()); }, ms || 1200);
    if (active && cur) renderTop(disp());
  }
  function renderTop(d) {
    var v = d.v, S = d.S, x = $('ttTurnText'), t = $('ttTurn'), txt, mine = false;
    var plate = cur.code || '';
    if ($('ttCode').textContent !== plate) $('ttCode').textContent = plate;
    if (S.phase === 'over') txt = 'Runde vorbei';
    else if (S.deal) txt = 'Es wird gegeben …';
    else if (topFlash) txt = topFlash;
    else if (S.turn === d.me && meAway(d)) txt = 'Bot spielt für dich';   // abwesend: kein Gold, das Band sagt, wie es zurückgeht
    else if (S.turn === d.me) {
      mine = true;
      txt = S.step === 'place' && S.flip ? 'Wohin mit ' + cardTxt(S.flip) + '?' : 'Du bist dran';
    } else if (S.step === 'place' && S.flip) txt = nameOf(v, S.turn) + ' wählt …';
    else txt = nameOf(v, S.turn) + ' ist dran';
    if (x.textContent !== txt) x.textContent = txt;
    var cls = 'tbar' + (mine && S.phase === 'play' ? ' me' : '');
    if (t.className.replace(/ low| rush/g, '') !== cls) t.className = cls + (t.classList.contains('low') ? ' low' : '') + (t.classList.contains('rush') ? ' rush' : '');
  }

  /* ---------- Gegner: Chips (Avatar, Zahl, Zugzeit-Ring, offene Karte daneben) ---------- */
  /* Sitzordnung wie Durak: 1–3 oben; 4 = 1·2·1; 5 = 1·3·1; 6 = 2·2·2; 7 = 2·3·2. Quer: bis 6 alle oben, 7 = 1·5·1 */
  function sides(k) {
    if (K.isWide()) return k >= 7 ? 1 : 0;
    if (k <= 3) return 0;
    return k <= 5 ? 1 : 2;
  }
  function chipNode(seat, p) {
    var c = chips[seat];
    if (c && c._name === p.name && c._bot === !!p.bot) return c;
    if (chips[seat]) drop(chips[seat]);
    c = el('div', 'dkc ttc');
    c._name = p.name; c._bot = !!p.bot;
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
    var rc = el('span', 'ttc-rc');
    rc.innerHTML = svgUse('i-cycle');
    av.appendChild(rc);
    var to = el('span', 'nrc-to');
    to.innerHTML = svgUse('i-clock');
    av.appendChild(to);
    var idl = el('span', 'ttc-idle');
    idl.innerHTML = svgUse('i-bot');
    av.appendChild(idl);
    c.appendChild(av);
    var nm = el('span', 'dkc-name', short(p.name));
    c.appendChild(nm);
    var m = el('span', 'ttc-m');
    c.appendChild(m);
    var ch = el('span', 'ttc-ch');
    c.appendChild(ch);
    c._av = av; c._n = av.querySelector('.dkc-n'); c._clk = clk; c._m = m; c._nm = nm; c._ch = ch; c._pen = av.querySelector('.dkc-pen');
    chips[seat] = c;
    return c;
  }
  function renderOpps(d) {
    var v = d.v, n = v.players.length, k = n - 1, sd = sides(k);
    var want = { top: [], L: [], R: [] }, i, S = d.S;
    /* Ziele: meine Wahl (Goldring, wippt) bzw. die Wahl eines Gegners (schwacher Ring für alle, 13.6) */
    var ts = myTargets(d), weak = [], lo = 99;
    /* Spannung 2+: die Zahl des Knappsten pulst (13.8, CSS über data-tension) */
    for (i = 0; i < n; i++) if (!S.P[i].out) lo = Math.min(lo, nOf(S, i));
    if (S.step === 'place' && S.turn !== d.me && S.flip && S.phase === 'play' && v.ev && v.ev.t === 'flip' && v.ev.choose && v.ev.seat === S.turn) weak = v.ev.choose;
    for (i = 0; i < k; i++) {
      var seat = (d.me + 1 + i) % n;
      var where = i < sd ? 'L' : i >= k - sd ? 'R' : 'top';
      want[where].push(seat);
    }
    want.L.reverse();
    var key = want.top.join(',') + '|' + want.L.join(',') + '|' + want.R.join(',') + '|' + (K.isWide() ? 1 : 0);
    if (key !== layKey) { layKey = key; relayout(); }
    [[$('ttTop'), want.top], [$('ttL'), want.L], [$('ttR'), want.R]].forEach(function (pair) {
      var host = pair[0], list = pair[1];
      list.forEach(function (seat, j) {
        var c = chipNode(seat, v.players[seat]);
        /* Platz am rechten Rand der oberen Reihe: die offene Karte links neben dem Avatar */
        c._edge = host.id === 'ttTop' && list.length > 1 && j === list.length - 1;
        c._tgt = ts.indexOf(seat) >= 0 ? ' tgt' : weak.indexOf(seat) >= 0 ? ' weak' : '';
        c._lo = !S.P[seat].out && nOf(S, seat) === lo && lo <= 3;
        syncChip(c, d, seat, host.id !== 'ttTop');
        if (host.children[j] !== c) host.insertBefore(c, host.children[j] || null);
      });
      while (host.children.length > list.length) host.removeChild(host.lastChild);
    });
    for (var s in chips) if (+s >= n) { drop(chips[s]); delete chips[s]; }
  }
  function idleBubble(seat) {
    var v = view(), G = L().chip[seat];
    if (!v || !G || !v.players[seat] || !active || v.phase !== 'play') return;
    bubble(G.x, G.side ? G.box.y + G.box.h + 20 : G.nb + 22, 'Bot spielt für ' + short(v.players[seat].name), 1600);
  }
  /* Bin ich abwesend (zwei Züge mit Zeitablauf), sagt das Band es mir – ein Tipp darauf, und ich spiele wieder selbst
   * (13.3 „Abwesend“ 3; derselbe Weg wie bei Naurang) */
  var awayOff = 0;
  function meAway(d) {
    var info = cur.lobby && cur.lobby.players[d.me];
    return !!(info && info.idle && d.S.phase === 'play' && !d.S.P[d.me].out && Date.now() - awayOff > 3000);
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
  function kiteOn(seat) {
    var v = cur.view;
    return !!(cur.room && cur.room.lastDurak === seat && (v.phase !== 'over' || !endRun || endRun.done));
  }
  function syncChip(c, d, seat, side) {
    var v = d.v, S = d.S, P = S.P[seat], p = v.players[seat], info = cur.lobby && cur.lobby.players[seat] || {};
    var play = S.phase === 'play' && !S.deal;
    var turn = play && S.turn === seat;
    var off = !p.bot && (info.online === false || !!info.left);
    var tg = c._tgt || '', loser = S.phase === 'over' && v.loser === seat && (!endRun || endRun.done || endRun.stamp);
    /* Abwesend (net.js p.idle, 13.3 „Abwesend“ 2): ein Bot spielt für ihn – Roboter unten links, einmal die Sprechblase */
    var idle = !p.bot && !!info.idle && !info.left;
    if (idle && !c._idle && play && !endRun) setTimeout(function () { idleBubble(seat); }, 2400);   // nach dem Zeitablauf-Toast
    c._idle = idle;
    var cls = 'dkc ttc' + (side ? ' side' : '') + (c._edge ? ' ml' : '') + (turn ? ' turn' : '') + (P.out ? ' out' : '') + (off ? ' off' : '') +
      (info.auto || info.left ? ' auto' : '') + (idle ? ' idle' : '') + (kiteOn(seat) ? ' pen' : '') + (loser ? ' lost' : '') +
      (play && !P.out && P.down === 0 && P.up > 0 ? ' rcy' : '') + (play && c._lo ? ' lo' : '') + tg;
    if (c.className !== cls) c.className = cls;
    var n = nOf(S, seat), ns = P.out ? '' : String(n);
    if (c._nv !== ns && !c._rolling) {
      var up = c._nv != null && ns !== '' && +ns > +c._nv;
      c._nv = ns; c._n.textContent = ns;
      if (c._nv0 && !J.reduced()) { var b = J.body(c._n); J.set(b, { y: up ? 7 : -7, o: 0.3 }); J.to(b, { y: 0, o: 1 }, 'snap'); }
      c._nv0 = true;
    }
    /* offene Karte daneben (bzw. Platz-Marke, wenn raus; gestrichelt, wenn keine) */
    var mk = P.out ? 'p' + P.place : P.top ? 'c' + P.top : P.top === '' ? 'b' : '-';
    if (c._mk !== mk && !c._mHold) setMini(c, mk);
    /* Kette am Chip (klein, ab 3) */
    var chn = S.chain && S.chain.seat === seat && turn && S.chain.n >= 3 ? '×' + S.chain.n : '';
    if (c._ch.textContent !== chn) {
      c._ch.textContent = chn;
      if (chn && !J.reduced()) { var cb = J.body(c._ch); J.set(cb, { s: 1.3 }); J.to(cb, { s: 1 }, 'lift'); }
    }
    c.setAttribute('aria-label', short(p.name) + ': ' + (P.out ? 'raus, Platz ' + P.place : plural(n, 'Karte', 'Karten') + (P.top ? ', offen ' + cardTxt(P.top) : '')));
  }
  function setMini(c, mk) {
    c._mk = mk;
    clear(c._m);
    c._m.className = 'ttc-m' + (mk === '-' ? ' none' : mk.charAt(0) === 'p' ? ' plc' + (mk === 'p1' ? ' gold' : '') : '');
    if (mk === '-') { c._m.appendChild(el('i', 'tt-ring')); return; }
    if (mk.charAt(0) === 'p') { c._m.appendChild(el('b', 'ttc-plc', mk.slice(1) + '.')); return; }
    var m = mk === 'b' ? el('div', 'card mini ttc-mini blank') : face(mk.slice(1), 'mini ttc-mini');
    c._m.appendChild(m);
    c._m.appendChild(el('i', 'tt-ring'));
  }
  function rollChip(seat) {
    var c = chips[seat];
    if (!c || J.reduced()) return;
    var b = J.body(c._n);
    J.set(b, { y: 7, o: 0.3 }); J.to(b, { y: 0, o: 1 }, 'snap');
  }
  function clockMark(seat) {
    var c = chips[seat];
    if (!c) return;
    c.classList.remove('to'); void c.offsetWidth; c.classList.add('to');
    clearTimeout(c._tt);
    c._tt = setTimeout(function () { c.classList.remove('to'); }, 2700);
  }
  function nod(seat, k) { var c = chips[seat]; if (c) J.kick(J.body(c._av), { y: 120 * (k || 1) }, 'soft'); }
  function wobChip(seat, k) { var c = chips[seat]; if (c && !J.reduced()) J.kick(J.body(c._av), { r: 160 * (k || 1) }, 'wobble'); }

  /* ---------- Tischmitte: feste Plätze je Farbe ---------- */
  var midKey = '', piles = {};
  function buildMid(decks) {
    var m = $('ttMid');
    clear(m);
    piles = {};
    slotRows(decks).forEach(function (row, ri) {
      var r = el('div', 'tt-trow');
      row.forEach(function (s) {
        if (!s) { r.appendChild(el('span', 'tt-pile none')); return; }
        var k = s + ri, p = el('div', 'tt-pile' + (s === 'H' || s === 'D' ? ' red' : ''));
        p.setAttribute('data-k', k);
        p.setAttribute('data-s', s);
        var ph = el('span', 'tt-ph');
        ph.innerHTML = '<b>2</b>' + suitSvg(s);
        p.appendChild(ph);
        var ly = el('span', 'tt-lay');
        p.appendChild(ly);
        var tc = el('span', 'tt-tc');
        p.appendChild(tc);
        p.appendChild(el('i', 'tt-seal'));
        p.appendChild(el('i', 'tt-ring'));
        p._ly = ly; p._tc = tc;
        piles[k] = p;
        r.appendChild(p);
      });
      m.appendChild(r);
    });
    relayout();
  }
  function renderMid(d) {
    var v = d.v, S = d.S, key = String(v.decks);
    if (key !== midKey) { midKey = key; buildMid(v.decks); }
    var shown = {}, tgts = myTargets(d), hc = heldCard(d), tk = hc && tgts.indexOf('T') >= 0 ? tableTarget(hc, S.table) : null;
    /* Wahl eines Gegners: seine Ziele leuchten schwach für alle (13.6) */
    var weak = null;
    if (S.step === 'place' && S.turn !== d.me && S.flip && S.phase === 'play') {
      var ch = v.ev && v.ev.t === 'flip' && v.ev.choose && v.ev.seat === S.turn ? v.ev.choose : null;
      if (ch && ch.indexOf('T') >= 0) weak = tableTarget(S.flip, S.table);
    }
    S.table.forEach(function (x, i) { shown[keyOf(S.table, i)] = x; });
    for (var k in piles) {
      var p = piles[k], x = shown[k], n = x ? x.n : 0, top = x ? x.top : null;
      var pk = (top || '') + ':' + n;
      if (p._k !== pk) {
        p._k = pk;
        var lay2 = Math.min(6, Math.floor(n / 2));
        if (p._ly._n !== lay2) {
          p._ly._n = lay2;
          clear(p._ly);
          for (var j = 0; j < lay2; j++) {
            var e = el('i', 'tt-l');
            e.style.transform = 'translate(' + ((j + 1) * 0.6).toFixed(1) + 'px,' + ((j + 1) * 1.5).toFixed(1) + 'px)';
            p._ly.insertBefore(e, p._ly.firstChild);
          }
        }
        clear(p._tc);
        if (top) { var f = face(top); f.style.transform = 'rotate(' + tilt(top) + 'deg)'; p._tc.appendChild(f); }
        p.setAttribute('aria-label', SUIT_NAME[p.getAttribute('data-s')] + ': ' + (top ? 'bis ' + cardTxt(top).slice(1) + (rank(top) === 14 ? ', voll' : '') : 'noch nicht eröffnet'));
      }
      p.classList.toggle('open', !!top);
      p.classList.toggle('full', !!top && rank(top) === 14);
      p.classList.toggle('tgt', tk === k);
      p.classList.toggle('weak', weak === k);
      p.classList.toggle('soon', !top && tk === k);
    }
  }
  function pileTop(k) { var p = piles[k]; return p ? p._tc.firstChild : null; }
  /* Rechteck der obersten Karte eines Tischplatzes (Flugziel) */
  function pileRect(k, id) {
    var r = L().pile[k];
    if (!r) { var m = L().mid; r = box(center(m), tw()); }
    return { x: r.x, y: r.y, w: r.w, h: r.h, r: tilt(id || '') };
  }

  /* ---------- Meine drei Felder: verdeckt · Aufdeck-Feld · offen ---------- */
  function renderMine(d) {
    var v = d.v, S = d.S, me = d.me, P = S.P[me], my = d.my, mine = myTurnD(d), help = K.help();
    var dn = $('ttDown'), sl = $('ttSlot'), up = $('ttUp');
    var out = !!P.out, myN = nOf(S, me), play = S.phase === 'play' && !S.deal;
    $('ttMine').classList.toggle('out', out);
    /* ≤ 3 Karten: meine Zahl pulst; die letzte Karte pulst zweimal golden, Herzschlag (einmal beim Übergang) */
    $('ttMine').classList.toggle('low', play && !out && myN > 0 && myN <= 3);
    if (play && !out && myN === 1 && lastN > 1 && !d.anim) {
      Snd.play('heartbeat', 0, { gain: 0.7 });
      var pl0 = $('ttPiles');
      pl0.classList.remove('lastc'); void pl0.offsetWidth; pl0.classList.add('lastc');
      setTimeout(function () { pl0.classList.remove('lastc'); }, 1700);
    }
    if (!d.anim || myN < lastN) lastN = myN;
    /* verdeckt: Lagen min(10, down/3), Zahl auf dunklem Schild */
    var dl = P.down > 0 ? Math.max(1, Math.min(10, Math.ceil(P.down / 3))) : 0, ds = $('ttDStack');
    if (ds._n !== dl) {
      ds._n = dl;
      clear(ds);
      for (var i = 0; i < dl; i++) {
        var b = back('tt-sc');
        b.style.transform = 'translate(' + (-i * 0.5).toFixed(1) + 'px,' + (-i * 1.2).toFixed(1) + 'px)';
        ds.appendChild(b);
      }
    }
    var dnn = P.down > 0 ? String(P.down) : '';
    if ($('ttDownN').textContent !== dnn) $('ttDownN').textContent = dnn;
    var canFlip = !!(mine && my && my.step === 'own' && my.canFlip && !pend);
    var recycle = !out && P.down === 0 && P.up > 0;
    dn.classList.toggle('empty', P.down === 0);
    dn.classList.toggle('rcy', recycle);
    dn.classList.toggle('glow', canFlip || (!!pend && pend.t === 'flip' && mine));
    dn.setAttribute('aria-label', P.down ? 'Verdeckter Stapel: ' + P.down + ' Karten' + (canFlip ? ' – antippen: aufdecken' : '') : recycle ? 'Leer – antippen: offenen Stapel umdrehen' : 'Verdeckter Stapel leer');
    /* offen: oberste Karte, Lagen min(6, up/3), Zahl darunter */
    var ul = P.up > 1 ? Math.min(6, Math.ceil((P.up - 1) / 3)) : 0, us = $('ttUStack');
    if (us._n !== ul) {
      us._n = ul;
      clear(us);
      for (var j = 0; j < ul; j++) {
        var e = el('i', 'tt-l');
        e.style.transform = 'translate(' + ((j + 1) * 0.7).toFixed(1) + 'px,' + ((j + 1) * 1.5).toFixed(1) + 'px)';
        us.insertBefore(e, us.firstChild);
      }
    }
    var ut = $('ttUTop'), tk = P.top === '' ? '-' : P.top || '';
    if (ut._k !== tk) {
      ut._k = tk;
      clear(ut);
      var tn = P.top === '' ? el('div', 'card blank') : P.top ? face(P.top) : null;
      if (tn) { tn.appendChild(el('i', 'tt-gl')); tn.appendChild(el('i', 'tt-q', '?')); ut.appendChild(tn); }
      ut._b = tn ? J.body(tn) : null;
      ut._lift = 0;
    }
    var upn = P.up > 0 ? String(P.up) : '';
    if ($('ttUpN').textContent !== upn) $('ttUpN').textContent = upn;
    up.classList.toggle('empty', !P.up);
    up.classList.toggle('big', recycle);
    var ups = !!(mine && my && my.step === 'own' && my.upTargets && my.upTargets.length && !pend);
    /* Bin ich ein mögliches Ziel einer Wahl? Dann wippt meine offene Karte und trägt ein „?“ (13.6) */
    var asked = false;
    if (S.step === 'place' && S.turn !== me && S.flip && S.phase === 'play' && v.ev && v.ev.t === 'flip' && v.ev.choose && v.ev.seat === S.turn) asked = v.ev.choose.indexOf(me) >= 0;
    up.classList.toggle('asked', asked);
    up.classList.toggle('sel', ups && sel);
    up.classList.toggle('can', ups);
    up.classList.toggle('help', ups && help);
    /* Lage der offenen Karte: gewählt −21 % ×1,06, spielbar −6 % (mit Spielhilfe −12 %) */
    var lift = ups ? (sel ? 3 : help ? 2 : 1) : 0;
    if (ut._b && ut._lift !== lift) {
      ut._lift = lift;
      var h = mw() * 1.4, Y = [0, -0.06, -0.12, -0.21][lift], Sc = [1, 1, 1.02, 1.06][lift];
      J.to(ut._b, { y: Y * h, s: Sc, lift: lift ? Math.min(1, 0.4 + lift * 0.2) : 0 }, 'lift');
    }
    up.setAttribute('aria-label', P.top ? 'Offener Stapel: ' + cardTxt(P.top) + (P.up > 1 ? ', ' + P.up + ' Karten' : '') : 'Offener Stapel leer');
    /* Aufdeck-Feld: Schwebeplatz der aufgedeckten Karte im Schritt place */
    var fk = mine && S.step === 'place' && S.flip && !(pend && pend.t === 'place') ? S.flip : '';
    var sc = $('ttSlotC');
    if (sc._k !== fk) {
      sc._k = fk;
      clear(sc);
      if (fk) { var fc = face(fk, 'tt-float'); fc.appendChild(el('i', 'tt-gl')); sc.appendChild(fc); }
    }
    sl.classList.toggle('full', !!fk);
    sl.classList.toggle('hidden', !!(sc.firstChild && sc.firstChild._hide));
    sl.setAttribute('aria-label', fk ? 'Aufgedeckt: ' + cardTxt(fk) + ' – Ziel antippen' : 'Aufdeck-Feld');
    /* raus: groß meine Platz-Marke, wo die Stapel waren */
    var pl = $('ttPlace'), pk = out ? String(P.place) : '';
    if (pl._k !== pk) {
      pl._k = pk;
      clear(pl);
      if (pk) { pl.appendChild(el('b', null, pk + '.')); pl.className = 'tt-place on' + (pk === '1' ? ' gold' : ''); }
      else pl.className = 'tt-place';
    }
  }
  function slotRect(lifted) {
    var r = L().slot, w = r.w;
    return { x: r.x, y: r.y - (lifted ? 0.12 * w * 1.4 : 0), w: r.w, h: r.h, r: 0 };
  }
  function upRect(seat) {
    var v = view();
    if (seat === v.you) { var r = L().up; return { x: r.x, y: r.y, w: r.w, h: r.h, r: 0 }; }
    var c = L().chip[seat];
    if (c && c.mini && c.mini.w) return { x: c.mini.x, y: c.mini.y, w: c.mini.w, h: c.mini.h, r: 4 };
    return seatBox(seat, 30);
  }
  function downRect(seat) {
    var v = view();
    if (seat === v.you) { var r = L().down; return { x: r.x, y: r.y, w: r.w, h: r.h, r: 0 }; }
    return seatBox(seat, tw() * 0.4);
  }
  function seatBox(seat, w) {
    var G = L().chip[seat];
    if (!G) { var tr = L().root; return box({ x: tr.x + tr.w / 2, y: tr.y + 60 }, w); }
    return box({ x: G.x, y: G.y }, Math.max(14, w));
  }
  /* Schwebe-Anker eines Gegners (13.3): obere Reihe unter dem Chip (Oberkante 8 pt unter dem Namen), Seiten-Chip über
   * seiner Mini-Karte (10 pt zur Mitte), nie über der Tischmitte. Reicht der Platz unter dem Namen nicht bis zur Mitte
   * (quer, 8 Spieler auf kleinen Bildschirmen): (1) etwas kleiner unter dem Namen (bis 0,62·tw), sonst (2) neben seiner
   * Mini-Karte auf der Außenseite, wenn dort kein anderer Chip steht, sonst (3) auf seiner Mini-Karte – stets mit der
   * Unterkante 6 pt über der Mitte */
  function hoverRect(seat) {
    var v = view();
    if (seat === v.you) return slotRect(true);
    var G = L(), c = G.chip[seat], w = 0.8 * tw(), h = w * 1.4, m = G.mid;
    if (!c) return box(center(G.mid), w);
    var hits = function (r) { return m.w && r.x < m.x + m.w + 4 && r.x + r.w > m.x - 4 && r.y < m.y + m.h && r.y + r.h > m.y - 4; };
    if (c.side) {
      /* Oberkante bündig mit der Mini-Karte: nie über Avatar und Zahl des eigenen Chips */
      var r = { x: c.mini.x + c.mini.w / 2 + (c.left ? 10 : -10) - w / 2, y: c.mini.y - 2, w: w, h: h, r: 0 };
      if (hits(r)) r.x = c.left ? Math.min(r.x, m.x - w - 4) : Math.max(r.x, m.x + m.w + 4);
      return r;
    }
    var lim = m.w ? m.y - 6 : 1e9, y0 = c.nb + 8;
    var r1 = { x: c.x - w / 2, y: y0, w: w, h: h, r: 0 };
    if (!hits(r1)) return r1;
    var hm = lim - (c.nb + 4);
    if (hm >= 0.62 * tw() * 1.4) { var w1 = hm / 1.4; return { x: c.x - w1 / 2, y: c.nb + 4, w: w1, h: hm, r: 0 }; }
    var mc = c.mini.w ? c.mini : { x: c.x, y: c.y, w: 0, h: 0 }, right = mc.x + mc.w / 2 >= c.x;
    var r2 = { x: right ? mc.x + mc.w + 4 : mc.x - 4 - w, y: Math.max(c.box.y, Math.min(lim - h, mc.y + mc.h / 2 - h / 2)), w: w, h: h, r: 0 };
    var free = r2.x >= G.root.x + 2 && r2.x + w <= G.root.x + G.root.w - 2 && r2.y + h <= lim;
    for (var s in G.chip) {
      if (+s === seat || !free) continue;
      var b = G.chip[s].box;
      if (b && r2.x < b.x + b.w && r2.x + w > b.x && r2.y < b.y + b.h && r2.y + h > b.y) free = false;
    }
    if (free) return r2;
    var top = c.box.y, room = lim - top;
    if (room < h) { h = Math.max(0.6 * tw() * 1.4, room); w = h / 1.4; }
    return { x: (mc.w ? mc.x + mc.w / 2 : c.x) - w / 2, y: Math.max(top, lim - h), w: w, h: h, r: 0 };
  }
  /* Rechteck eines Ziels (Tisch, Gegner, ich) für die Karte c im Stand S */
  function targetRect(to, c, S) {
    if (to === 'T') { var k = tableTarget(c, S.table); return pileRect(k, c); }
    return upRect(to);
  }

  /* ---------- Schwebekarte eines Gegners im Schritt place (aus dem Stand abgeleitet, 13.6) ---------- */
  function renderHover(d) {
    var S = d.S, hv = $('ttHover');
    var k = S.phase === 'play' && S.step === 'place' && S.flip && S.turn !== d.me && !(ov && ov.hide) ? S.turn + ':' + S.flip : '';
    if (hv._k === k && (!k || hv._lk === layGen)) return;
    hv._k = k; hv._lk = layGen;
    clear(hv);
    if (!k) return;
    var r = hoverRect(S.turn), root = L().root, f = face(S.flip, 'tt-hc');
    f.style.setProperty('--w', r.w + 'px');
    f.style.left = Math.round(r.x - root.x) + 'px';
    f.style.top = Math.round(r.y - root.y) + 'px';
    hv.appendChild(f);
  }

  /* ---------- Band: Gold im eigenen Zug, Ketten-Pille, Wahl, Hinweis ---------- */
  var flashTxt = '', flashT = 0;
  function flashTip(k, txt, max, ms) {
    if (k && (!K.help() || seen(k) >= (max || 2))) return;
    if (k) count(k);
    flashTxt = txt;
    clearTimeout(flashT);
    flashT = setTimeout(function () { flashTxt = ''; if (active && cur) renderBand(disp()); }, ms || 1500);
    if (active && cur) renderBand(disp());
  }
  /* „Passt nirgends“ u. ä.: die ersten 2 Male auch ohne Spielhilfe */
  function sayMiss(k, txt, max) {
    if (seen(k) >= (max || 2)) return;
    count(k);
    flashTxt = txt;
    clearTimeout(flashT);
    flashT = setTimeout(function () { flashTxt = ''; if (active && cur) renderBand(disp()); }, 1500);
    if (active && cur) renderBand(disp());
  }
  function taskText(d) {
    var my = d.my, help = K.help(), S = d.S;
    if (!my || !myTurnD(d)) return '';
    if (flashTxt) return flashTxt;
    if (my.step === 'place') return 'Wohin?';
    if (S.chain && S.chain.seat === d.me && S.chain.n >= 3) return '';
    var P = S.P[d.me];
    if (help && P.down === 0 && P.up > 0 && !learned('rcy')) return 'Leer? Antippen: umdrehen';
    if (help && !learned('flip')) return 'Stapel antippen: aufdecken';
    if (my.upTargets && my.upTargets.length && sel) return help || myTurns <= 3 ? 'Ziel antippen' : '';
    /* „Aufdecken“ nur in den ersten 3 eigenen Zügen einer Partie (auch mit Spielhilfe): danach sagt das goldene Band
     * allein „du bist dran“ (13.3) */
    return myTurns > 3 ? '' : 'Aufdecken';
  }
  function renderBand(d) {
    var v = d.v, S = d.S, b = $('ttBand'), tag = $('ttTag'), me = d.me, kind = '', txt = '', pill = '';
    var P = S.P[me];
    if (S.phase === 'play' && !S.deal) {
      if (myTurnD(d)) { kind = 'on'; txt = taskText(d); if (S.chain.seat === me && S.chain.n >= 3 && !flashTxt && S.step !== 'place') pill = '×' + S.chain.n; }
      else if (P.out) { kind = 'watch'; txt = 'Zuschauen'; }
      /* Kurz-Uhr nach einem Zeitablauf (net.js T.rush): rot, „Tippen!“ – ein Tipp auf Stapel/Karte spielt selbst weiter */
      if (kind === 'on' && rushMine) { kind = 'on rush'; if (S.step !== 'place') { txt = 'Tippen!'; pill = ''; } }
      /* abwesend: das Schild ist immer gold und antippbar, die Goldlinie nur in meinem Zug (Band „Gold nur im eigenen Zug“) */
      if (meAway(d)) { kind = (myTurnD(d) ? 'on ' : '') + 'away'; txt = 'Du warst weg – tippen zum Weiterspielen'; pill = ''; }
    }
    /* Rundenende: Stempel, Platz-Marke und Endkarte sagen es schon – das Band bleibt ohne Schild (nur rot beim Letzten) */
    if (S.phase === 'over' && (!endRun || endRun.done) && v.loser === me) kind = 'lost';
    var placing = myTurnD(d) && S.step === 'place' && !!S.flip && !pend;
    var pen = kiteOn(me);
    var myName = v.players[me] ? v.players[me].name : '';
    var key = kind + '|' + txt + '|' + pill + '|' + (pen ? 1 : 0) + '|' + myName + '|' + (placing ? 1 : 0);
    if (b._k === key) return;
    if (pen) { $('ttMe').style.setProperty('--av-h', K.avatarHue(myName)); $('ttMeL').textContent = (myName.charAt(0) || '?').toUpperCase(); }
    var was = b._kind, wasTxt = b._txt, wasPill = b._pill;
    b._k = key; b._kind = kind; b._txt = txt; b._pill = pill;
    b.className = 'dk-band tt-band' + (kind ? ' ' + kind : '') + (pen ? ' pen' : '') + (txt || pill ? ' txt' : '') + (placing ? ' place' : '');
    tag.innerHTML = pill ? '<span class="tt-pill">' + pill + '</span>' : txt ? '<span>' + txt + '</span>' : '';
    if (J.reduced()) return;
    var tb = J.body(tag);
    if (pill && pill !== wasPill) { J.set(tb, { s: 1.25 }); J.to(tb, { s: 1 }, 'lift'); }
    else if (txt && (kind !== was || txt !== wasTxt)) { J.set(tb, { y: 8, s: 0.92, o: 0 }); J.to(tb, { y: 0, s: 1, o: 1 }, 'lift'); }
  }

  /* ---------- Einstiegshinweise (13.8): Schlüssel tt-* ---------- */
  function learned(k) { return !!tips['tt-' + k]; }
  function learn(k) { if (tips['tt-' + k]) return; tips['tt-' + k] = 1; K.lsSet('karma.tips', JSON.stringify(tips)); }
  function seen(k) { return +(tips['tt-n-' + k] || 0); }
  var seenAt = {};
  function count(k) {
    var at = cur && cur.view ? cur.code + ':' + cur.view.seq : '';
    if (seenAt[k] === at) return;
    seenAt[k] = at;
    tips['tt-n-' + k] = seen(k) + 1;
    K.lsSet('karma.tips', JSON.stringify(tips));
  }

  /* ---------- Zeitlimit: je Aktion. Ring am Chip erst nach 5 s, Sekunden in der Kopfleiste nur in den letzten 10 s ---------- */
  var tickSec = '', rushMine = false;
  function tick() {
    var v = view();
    if (!active || !v) return;
    if (v.phase === 'over') renderAgain();
    var c = K.clock ? K.clock() : null;
    var left = c ? c.end - Date.now() : 0, secs = Math.max(0, Math.ceil(left / 1000));
    var on = !!c && (c.kind === 'turn' || c.kind === 'rush') && v.phase === 'play';
    var f = on && c.total ? Math.max(0, Math.min(1, left / c.total)) : 0;
    var rush = on && c.kind === 'rush', long = on && (rush || (c.total - left) > 5000);
    var seat = ov && ov.S ? ov.S.turn : v.turn;
    var mine = on && seat === v.you && !(ov && ov.held);
    var sec = $('ttSec'), bar = $('ttBar');
    sec.hidden = !(mine && (secs <= 10 || rush));
    bar.hidden = !(mine && long);
    if (!sec.hidden && sec.textContent !== String(secs)) sec.textContent = rush ? '' : String(secs);
    if (!bar.hidden) bar.style.transform = 'scaleX(' + (rush ? 1 : f).toFixed(3) + ')';
    var low = mine && (rush || secs <= 5);
    $('ttTurn').classList.toggle('low', low);
    $('ttTurn').classList.toggle('rush', mine && rush);
    /* Kurz-Uhr: mein verdeckter Stapel trägt den roten Ring (13.3 „Abwesend“ 1) – außer bei der Wahl, dort ist er nicht das Ziel */
    var step = ov && ov.S ? ov.S.step : v.step;
    $('ttDown').classList.toggle('rush', mine && rush && step !== 'place');
    if (rushMine !== (mine && rush)) { rushMine = mine && rush; if (cur && cur.view) renderBand(disp()); }
    if (mine && !rush && secs >= 1 && secs <= 5 && tickSec !== v.seq + ':' + secs) { tickSec = v.seq + ':' + secs; Snd.play('tick'); if (Snd.tick && Snd.tick()) Hap.fire('tick'); }
    for (var s in chips) {
      var ch = chips[s], w = on && +s === seat && long;
      ch.classList.toggle('clk', w);
      ch.classList.toggle('low', w && (rush || secs <= 5));
      if (!w) continue;
      var deg = f * 360, hs = ch._clk.querySelectorAll('b');
      var rr = 'rotate(' + (Math.min(deg, 180) - 135).toFixed(1) + 'deg)', rl = 'rotate(' + (Math.max(deg, 180) - 135).toFixed(1) + 'deg)';
      if (hs[0].style.transform !== rr) hs[0].style.transform = rr;
      if (hs[1].style.transform !== rl) hs[1].style.transform = rl;
    }
  }

  /* ---------- eigene Züge ---------- */
  function finalMy() {
    var v = view();
    return v && v.phase === 'play' && v.turn === v.you && v.my ? v.my : null;
  }
  /* Eine eigene Aktion beginnt: ein früherer Tipp oder Stau hat das Tempo vielleicht erhöht – die eigene Bewegung
   * (Abheben, Aufdrehen, Umdrehen, Flug) läuft immer in Echtzeit (Review N4) */
  function calmDown() { if (J.relax) J.relax(); }
  function canAct() { return !!(cur && cur.view && cur.view.phase === 'play' && !pend && !endRun); }
  /* Läuft noch ein Zwischenstand, wird er sofort beendet und der Tipp danach ausgeführt (nie länger gesperrt) */
  function whenSettled(fn) {
    if (!ov) { fn(); return; }
    afterSettle = fn;
    J.finishAll();
  }
  function bad(node) {
    if (node) J.wobble(node);
    Hap.fire('bad');
    Snd.play('knock', 0, { gain: 0.8 });
  }
  /* Aufdecken (13.5): pointerdown zählt; die oberste verdeckte Karte gleitet ins Aufdeck-Feld, dreht sich auf die Kante
   * und wartet dort auf den Stand */
  function tapDown(hold) {
    var my = finalMy();
    if (!my) { downBubble(); return false; }
    if (pend) {
      /* eine Aktion ist offen: höchstens ein Tipp wird vorgemerkt */
      if (pend.t === 'flip' || pend.t === 'up' || pend.t === 'place') flipQ = 1;
      return true;
    }
    if (my.step === 'place') { wigSlot(); sayMiss('placefirst', 'Erst die Karte legen', 2); return false; }
    if (my.step !== 'own' || !my.canFlip) return false;
    if (ov) {
      if (upGate === cur.view.seq) return false;
      whenSettled(function () { doFlip(); });
      return true;
    }
    doFlip();
    return true;
  }
  function doFlip() {
    var my = finalMy(), v = view();
    if (!my || my.step !== 'own' || !my.canFlip || !canAct()) return false;
    var d = disp(), me = v.you, P = d.S.P[me];
    var recycle = P.down === 0 && P.up > 0;
    calmDown();
    sel = false;
    learn('flip');
    if (recycle) learn('rcy');
    myTurnAt = Date.now();
    /* nach 5 einzelnen Aufdeck-Tipps (mit Spielhilfe): „Halten: weiter aufdecken“ */
    if (!(holdF && holdF.on) && ++flipTaps === 5 && !learned('hold')) flashTip('holdhint', 'Halten: weiter aufdecken', 1, 1700);
    flipQ = 0;
    pend = { t: 'flip', seq: v.seq, after: K.snapCount(), recycle: recycle, at: Date.now() };
    var p0 = pend;
    var go = function () {
      if (pend !== p0) return;
      var from = downRect(me), w0 = from.w, to = slotRect(false);
      var shell = el('div', 'card');
      var wrap = J.card(shell, w0, back(), $('fx'));
      p0.wrap = wrap; p0.shell = shell;
      J.set(wrap._jb, { x: from.x, y: from.y - (J.reduced() ? 0 : 0.08 * w0 * 1.4), s: 1.04, ry: 180 });
      render();
      var c1 = { x: to.x + to.w / 2 - w0 / 2, y: to.y + to.h / 2 - w0 * 0.7 - 0.06 * w0 * 1.4 };
      p0.p = J.reduced() ? J.tween(wrap._jb, { x: c1.x, y: c1.y, s: 1 }, { dur: 150, ease: 'outQuad' })
        : J.tween(wrap._jb, { x: c1.x, y: c1.y, s: 1.04, ry: 112 }, { dur: 120, ease: 'outCubic' });
      p0.p.then(function () {
        if (pend !== p0 || p0.card) return;
        /* Warten auf den Host: kleines Wippen, nach 600 ms atmen, nach 4 s „Verbindung …“ */
        if (!J.reduced()) wrap.classList.add('tt-wait');
        p0.br = setTimeout(function () { if (pend === p0 && !p0.card) wrap.classList.add('breathe'); }, 600);
        p0.slow = setTimeout(function () { if (pend === p0 && !p0.card) K.toast('Verbindung …'); }, 4000);
      });
    };
    if (recycle) { p0.pre = recycleFx(me, P.up, null, true); p0.pre.then(go); }
    else go();
    render();
    var ok = false;
    try { ok = K.session().act({ t: 'flip' }); } catch (e) { console.error(e); ok = false; }
    calmDown();   // beim Host kommt der neue Stand sofort und beschleunigt (onSnap) – nicht die eigene Bewegung
    if (!ok) rejectPend(true);
    return true;
  }
  /* Meine offene Karte spielen (optimistisch): fliegt sofort zum Ziel */
  function playUp(to, dg) {
    var v = view(), my = finalMy(), d = disp(), me = v.you, c = my && my.upCard;
    if (!c || !canAct() || my.step !== 'own' || (my.upTargets || []).indexOf(to) < 0) return false;
    var tn = $('ttUTop').firstChild, from = tn ? flatRect(tn) : upRect(me);
    var toR = targetRect(to, c, d.S);
    calmDown();
    sel = false;
    learn('up');
    myTurnAt = Date.now();
    var last = d.S.P[me].down + d.S.P[me].up === 1;
    Hap.fire(last ? 'win' : 'tap');
    pend = { t: 'up', seq: v.seq, after: K.snapCount(), card: c, to: to, landed: false };
    var p = pend;
    var wrap = dg ? dg.wrap : J.card(face(c), from.w, null, $('fx'));
    p.wrap = wrap;
    render();
    var o = { dur: dg ? null : tFly(chainK(me)), land: to === 'T' ? 1 : 1.3, onLand: function (quiet) {
      if (quiet && !p.done) return;
      p.landed = true;
      if (pend === p) render();
      landFx(to, c, me, true, d.S, typeof to === 'number' ? (cnt.seat === me ? cnt.loads[to] | 0 : 0) + 1 : 0);
    } };
    if (dg && dg.vel) o.vel = dg.vel; else { o.spin = 0; o.arc = 18; }
    J.fly(wrap, dg ? null : from, toR, o);
    var ok = false;
    try { ok = K.session().act({ t: 'up', to: to, card: c }); } catch (e) { console.error(e); ok = false; }
    calmDown();   // beim Host kommt der neue Stand sofort und beschleunigt (onSnap) – nicht die eigene Bewegung
    if (!ok) rejectPend(true);
    return true;
  }
  /* Aufgedeckte Karte legen (Schritt place, optimistisch) */
  function playPlace(to, dg) {
    var v = view(), my = finalMy(), d = disp(), me = v.you, c = my && my.flip;
    if (!c || !canAct() || my.step !== 'place' || (my.placeTargets || []).indexOf(to) < 0) return false;
    var sn = $('ttSlotC').firstChild, from = sn ? flatRect(sn) : slotRect(true);
    var toR = targetRect(to, c, d.S);
    calmDown();
    learn('place');
    myTurnAt = Date.now();
    var last = d.S.P[me].down + d.S.P[me].up === 0;
    Hap.fire(last ? 'win' : 'tap');
    pend = { t: 'place', seq: v.seq, after: K.snapCount(), card: c, to: to, landed: false };
    var p = pend;
    var wrap = dg ? dg.wrap : J.card(face(c), from.w, null, $('fx'));
    p.wrap = wrap;
    render();
    var o = { dur: dg ? null : tFly(chainK(me)), land: to === 'T' ? 1 : 1.3, onLand: function (quiet) {
      if (quiet && !p.done) return;
      p.landed = true;
      if (pend === p) render();
      landFx(to, c, me, true, d.S, typeof to === 'number' ? (cnt.seat === me ? cnt.loads[to] | 0 : 0) + 1 : 0);
    } };
    if (dg && dg.vel) o.vel = dg.vel; else { o.spin = 0; o.arc = 20; }
    J.fly(wrap, dg ? null : from, toR, o);
    var ok = false;
    try { ok = K.session().act({ t: 'place', to: to, card: c }); } catch (e) { console.error(e); ok = false; }
    calmDown();   // beim Host kommt der neue Stand sofort und beschleunigt (onSnap) – nicht die eigene Bewegung
    if (!ok) rejectPend(true);
    return true;
  }
  function chainK(seat) { var S = ov && ov.S ? ov.S : null, ch = S ? S.chain : cnt; return ch && ch.seat === seat ? ch.n : 0; }
  /* Der Host hat abgelehnt: zurück, wie es war */
  function rejectPend(quiet) {
    var p = pend;
    pend = null;
    if (!p) return;
    flipQ = 0;
    clearTimeout(p.br); clearTimeout(p.slow);
    if (p.t === 'flip') {
      if (p.wrap && p.wrap.parentNode) { p.wrap.classList.remove('tt-wait', 'breathe'); J.fly(p.wrap, null, downRect(view().you), { dur: 260, land: 0, spin: 0, arc: 8 }); }
      render();
      return;
    }
    var from = p.wrap && p.wrap.parentNode && p.wrap._jb ? null : targetRect(p.to, p.card, disp().S);
    var back2 = p.t === 'up' ? upRect(view().you) : slotRect(true);
    if (p.wrap && p.wrap.parentNode) J.fly(p.wrap, from, back2, { dur: 300, land: 0.5, spin: 0, onEnd: function () { render(); } });
    render();
    Snd.play('knock', 0, { gain: 0.7 });
    Hap.fire('bad');
    if (!quiet) K.toast('Das hat nicht geklappt – bitte nochmal');
  }

  /* ---------- Tippen: offene Karte, Ziele, Aufdeck-Feld ---------- */
  function tapUp() {
    var my = finalMy(), d = disp();
    if (!my || !myTurnD(d) || ov) {
      if (ov && my && my.step === 'own' && my.upTargets && my.upTargets.length) { whenSettled(tapUp); return; }
      upBubble(); return;
    }
    if (pend) return;
    if (my.step === 'place') { wigSlot(); return; }
    if (my.step !== 'own') return;
    var ts = my.upTargets || [];
    if (!ts.length) {
      var tn = $('ttUTop').firstChild;
      if (tn) J.wobble(tn);
      Hap.fire('bad');
      sayMiss('nowhere', 'Passt nirgends');
      return;
    }
    if (ts.length === 1) { playUp(ts[0], null); return; }
    sel = !sel;
    Hap.fire('tick');
    Snd.play('flip', 0, { gain: 0.4 });
    if (sel) flashTip('pick', 'Ziel antippen', 2);
    render();
  }
  function unselect() { if (!sel) return; sel = false; render(); }
  function wigSlot() { var sn = $('ttSlotC').firstChild; if (sn) J.kick(J.body(sn), { r: 260 }, 'wobble'); Hap.fire('tick'); }
  /* Tipp auf ein Ziel: Tischplatz (Schlüssel) oder Gegner (Sitz) */
  function tapTarget(kind, val) {
    var my = finalMy(), d = disp();
    var hc = heldCard(d), ts = myTargets(d);
    if (!my || !hc || !ts.length) return false;
    if (ov) { whenSettled(function () { tapTarget(kind, val); }); return true; }
    var to = null;
    if (kind === 'T') {
      var p = piles[val];
      /* Zwilling (2 Decks) oder gleiche Farbe: gilt als Tipp auf das echte Ziel */
      if (ts.indexOf('T') >= 0 && p && p.getAttribute('data-s') === suit(hc)) to = 'T';
    } else if (ts.indexOf(val) >= 0) to = val;
    if (to == null) { missTarget(kind, val, hc, ts, d); return true; }
    if (my.step === 'place') playPlace(to, null); else playUp(to, null);
    return true;
  }
  function missTarget(kind, val, hc, ts, d) {
    Hap.fire('bad');
    Snd.play('knock', 0, { gain: 0.6 });
    ts.forEach(function (t) {
      var n = t === 'T' ? piles[tableTarget(hc, d.S.table)] : chips[t] && chips[t]._m;
      if (n) { n.classList.remove('blink'); void n.offsetWidth; n.classList.add('blink'); setTimeout(function () { n.classList.remove('blink'); }, 500); }
    });
    var card = d.my.step === 'place' ? $('ttSlotC').firstChild : $('ttUTop').firstChild;
    if (card) J.wobble(card);
    if (kind === 'T') sayMiss('missT', 'Gleiche Farbe, eins höher');
    else sayMiss('missO', 'Eins höher!');
  }

  /* ---------- Ziehen mit dem Finger (offene Karte, Schwebekarte) ---------- */
  var od = null;
  function ownPress(e, o) {
    if (od || (e.pointerType === 'mouse' && e.button !== 0)) return;
    od = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, at: Date.now(), o: o, wrap: null, over: null };
    try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
  }
  doc.addEventListener('pointermove', function (e) {
    var p = od;
    if (!p || e.pointerId !== p.id || p.dead) return;
    var dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.wrap) {
      if (dx * dx + dy * dy < 64) return;
      var w = p.o.make ? p.o.make() : null;
      if (!w) { p.dead = true; return; }
      p.wrap = w;
      J.grab(w._jb, p.x, p.y, p.t);
      Hap.fire('tick');
    }
    J.move(p.wrap._jb, e.clientX, e.clientY, e.timeStamp);
    var over = p.o.target(e.clientX, e.clientY);
    var ok = over ? over.k : null;
    if (ok !== (p.over ? p.over.k : null)) {
      if (p.over) p.over.node.classList.remove('hover');
      p.over = over;
      if (over) { over.node.classList.add('hover'); J.magnet(p.wrap._jb, over.land, 120); if (!Hap.ios()) Hap.fire('tick'); }
      else J.magnet(p.wrap._jb, null, 0);
    }
  });
  function ownUp(e, cancel) {
    var p = od;
    if (!p || e.pointerId !== p.id) return;
    od = null;
    if (!p.wrap) {
      var dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (!cancel && !p.dead && dx * dx + dy * dy < 64 && p.o.tap) p.o.tap();
      return;
    }
    var rel = J.release(p.wrap._jb);
    if (p.over) p.over.node.classList.remove('hover');
    var hit = !cancel && (p.o.target(e.clientX, e.clientY) || (rel.flick && p.o.flick ? p.o.flick(e.clientX, e.clientY, rel) : null));
    if (hit && p.o.drop(hit, { wrap: p.wrap, vel: { vx: rel.vx, vy: rel.vy } })) return;
    p.o.cancel(p.wrap);
  }
  doc.addEventListener('pointerup', function (e) { ownUp(e, false); });
  doc.addEventListener('pointercancel', function (e) { ownUp(e, true); });
  function cancelOwn() {
    var p = od;
    if (!p) return;
    od = null;
    if (p.wrap) { J.release(p.wrap._jb); if (p.over) p.over.node.classList.remove('hover'); p.o.cancel(p.wrap); }
  }
  /* Ziele als Treffer-Liste (Tisch: nur das echte Ziel, 13.2; Gegner: der ganze Chip) */
  function dropList(c, ts, S) {
    var out = [];
    ts.forEach(function (t) {
      if (t === 'T') {
        var k = tableTarget(c, S.table), r = L().pile[k];
        if (r) out.push({ k: 'T', to: 'T', node: piles[k], r: r, land: { x: r.x, y: r.y, w: r.w, h: r.h, r: tilt(c) } });
      } else if (chips[t]) {
        var G = L().chip[t];
        if (G) out.push({ k: 's' + t, to: t, node: chips[t]._m, r: G.box, land: upRect(t) });
      }
    });
    return out;
  }
  function nearest(list, x, y, R) {
    var best = null, bd = R * R;
    list.forEach(function (o) {
      if (inRect(x, y, o.r, 10)) { best = o; bd = -1; return; }
      if (bd < 0) return;
      var c = center(o.r), dx = x - c.x, dy = y - c.y, dd = dx * dx + dy * dy;
      if (dd < bd) { bd = dd; best = o; }
    });
    return best;
  }
  function flickHit(list, x, y, rel) {
    var vl = Math.sqrt(rel.vx * rel.vx + rel.vy * rel.vy), best = null, bc = Math.cos(28 * Math.PI / 180);
    if (vl < 0.5) return null;
    list.forEach(function (o) {
      var c = center(o.r), tx = c.x - x, ty = c.y - y, tl = Math.sqrt(tx * tx + ty * ty);
      if (!tl) return;
      var cs = (tx * rel.vx + ty * rel.vy) / (tl * vl);
      if (cs > bc) { bc = cs; best = o; }
    });
    return best;
  }
  function upPress(e) {
    var my = finalMy(), d = disp();
    var can = my && myTurnD(d) && !ov && !pend && my.step === 'own' && my.upTargets && my.upTargets.length;
    if (!can) { ownPress(e, { tap: tapUp, target: function () { return null; }, cancel: function () {} }); return; }
    var c = my.upCard, list = null, tn = $('ttUTop').firstChild;
    ownPress(e, {
      tap: tapUp,
      make: function () {
        if (!canAct() || !tn) return null;
        list = dropList(c, my.upTargets, disp().S);
        sel = true; render();
        var r = flatRect(tn), w = J.card(face(c), r.w, null, $('fx'));
        J.set(w._jb, { x: r.x, y: r.y });
        tn.style.visibility = 'hidden';
        return w;
      },
      target: function (x, y) { return list ? nearest(list, x, y, 70) : null; },
      flick: function (x, y, rel) { return list ? flickHit(list, x, y, rel) : null; },
      drop: function (hit, dg) { if (tn) tn.style.visibility = ''; if (!canAct()) return false; return playUp(hit.to, dg); },
      cancel: function (w) { sel = false; J.fly(w, null, upRect(view().you), { dur: 220, land: 0.3, spin: 0, arc: 6 }).then(function () { if (tn) tn.style.visibility = ''; render(); }); }
    });
  }
  function slotPress(e) {
    var my = finalMy(), d = disp();
    var can = my && myTurnD(d) && !ov && !pend && my.step === 'place' && my.flip;
    if (!can) { ownPress(e, { tap: function () { if (my && my.step === 'place') wigSlot(); }, target: function () { return null; }, cancel: function () {} }); return; }
    var c = my.flip, list = null, sn = $('ttSlotC').firstChild;
    ownPress(e, {
      tap: function () { wigSlot(); flashTip('where', 'Wohin? Ziel antippen', 2); },
      make: function () {
        if (!canAct() || !sn) return null;
        list = dropList(c, my.placeTargets, disp().S);
        var r = flatRect(sn), w = J.card(face(c), r.w, null, $('fx'));
        J.set(w._jb, { x: r.x, y: r.y });
        sn.style.visibility = 'hidden';
        return w;
      },
      target: function (x, y) { return list ? nearest(list, x, y, 70) : null; },
      flick: function (x, y, rel) { return list ? flickHit(list, x, y, rel) : null; },
      drop: function (hit, dg) { if (!canAct()) { if (sn) sn.style.visibility = ''; return false; } return playPlace(hit.to, dg); },
      cancel: function (w) { J.fly(w, null, slotRect(true), { dur: 220, land: 0.3, spin: 0, arc: 6 }).then(function () { if (sn) sn.style.visibility = ''; }); }
    });
  }
  /* verdeckter Stapel: der Tipp zählt bei pointerdown (13.5), Halten deckt weiter auf */
  var downId = null;
  function downPress(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var my = finalMy();
    var did = tapDown();
    downId = e.pointerId;
    var top = $('ttDStack').lastChild;
    if (did && top && !J.reduced() && !pend) J.to(J.body(top), { y: -6, s: 1.04 }, 'lift');
    if (!did || !my) return;
    var h = holdF = { id: e.pointerId, at: Date.now(), on: false, haptic: true };
    h.t = setTimeout(function () { if (holdF === h && !h.dead) { h.on = true; learn('hold'); if (!pend && !ov) afterTap(); } }, 380);
  }
  function downRelease(e) {
    if (downId !== e.pointerId) return;
    downId = null;
    var top = $('ttDStack').lastChild;
    if (top && top._jb) J.to(top._jb, { y: 0, s: 1 }, 'lift');
    if (holdF && holdF.id === e.pointerId) {
      if (holdF.haptic && !holdF.on) Hap.fire('tap');
      clearTimeout(holdF.t); clearTimeout(holdF.n);
      holdF = null;
    }
  }
  doc.addEventListener('pointerup', downRelease);
  doc.addEventListener('pointercancel', downRelease);
  function stopHold() { if (holdF) { clearTimeout(holdF.t); clearTimeout(holdF.n); holdF.on = false; holdF.dead = true; } }
  /* Nach jedem Stand: vorgemerkten Tipp senden bzw. beim Halten weiter aufdecken – nur, wenn es noch gilt */
  function afterTap() {
    var my = finalMy(), v = view();
    var ok = !!(my && my.step === 'own' && my.canFlip && upGate !== v.seq && !pend && !endRun);
    if (flipQ) { flipQ = 0; if (ok) { doFlip(); return; } }
    if (holdF && holdF.on && !holdF.dead) {
      if (!ok) { stopHold(); return; }
      clearTimeout(holdF.n);
      var h = holdF;
      h.n = setTimeout(function () { if (holdF === h && h.on && !h.dead && !pend && !ov) { var m2 = finalMy(); if (m2 && m2.step === 'own' && m2.canFlip && upGate !== view().seq) doFlip(); else stopHold(); } }, 420);
    }
  }

  /* ---------- Sprechblasen ---------- */
  function bubble(x, y, txt, ms) {
    if (bubNode) { drop(bubNode); bubNode = null; }
    var b = el('div', 'dk-bub');
    b.appendChild(el('span', null, txt));
    var W = window.innerWidth;
    b.style.left = Math.round(Math.max(90, Math.min(W - 90, x))) + 'px';
    b.style.top = Math.round(y) + 'px';
    $('fx').appendChild(b);
    bubNode = b;
    var jb = J.body(b, null, { deco: true });
    if (J.reduced()) J.set(jb, { o: 1 }); else { J.set(jb, { s: 0.6, o: 0 }); J.to(jb, { s: 1, o: 1 }, 'lift'); }
    setTimeout(function () {
      if (bubNode !== b) return;
      J.tween(jb, { o: 0, y: -8 }, { dur: 180 }).then(function () { drop(b); if (bubNode === b) bubNode = null; });
    }, ms || 1100);
  }
  function downBubble() {
    var v = view(), d = disp(), P = d.S.P[v.you], r = L().down;
    Hap.fire('tick');
    bubble(r.x + r.w / 2, r.y - 22, P.out ? 'Du bist raus' : P.down ? plural(P.down, 'Karte', 'Karten') + ' verdeckt' : P.up ? 'Leer – dreht beim Aufdecken um' : 'Leer');
  }
  function upBubble() {
    var v = view(), d = disp(), P = d.S.P[v.you], r = L().up;
    Hap.fire('tick');
    var tn = $('ttUTop').firstChild;
    if (tn) J.kick(J.body(tn), { y: -120 }, 'lift');
    bubble(r.x + r.w / 2, r.y - 22, P.top ? plural(P.up, 'Karte', 'Karten') + ' offen' : 'Noch leer');
  }
  function chipTap(e) {
    var c = e.target.closest ? e.target.closest('.ttc') : null;
    if (!c || !cur || !active || Date.now() - lupeAte < 400) return;
    var seat = +c.getAttribute('data-seat');
    if (tapTarget('S', seat)) return;
    var p = cur.lobby && cur.lobby.players[seat];
    if (cur.isHost && p && !p.bot && !p.left && (p.auto || p.online === false)) { K.askAuto(seat, !p.auto); return; }
    var v = view(), G = L().chip[seat];
    if (!v || !v.players[seat] || !G) return;
    Hap.fire('tick');
    J.kick(J.body(c._av), { r: 240 }, 'wobble');
    if (c.classList.contains('pen')) swing(c._pen);
    var d = disp(), P = d.S.P[seat], n = nOf(d.S, seat);
    var txt = P.out ? short(v.players[seat].name) + ': ' + P.place + '. Platz' : plural(n, 'Karte', 'Karten') + ' · ' + (P.top ? 'offen ' + cardTxt(P.top) : P.down ? 'nichts offen' : 'Stapel leer, dreht gleich um');
    if (P.down === 0 && P.up > 0 && !P.out) txt = plural(n, 'Karte', 'Karten') + ' · Stapel leer, dreht gleich um';
    bubble(G.x, G.side ? G.box.y + G.box.h + 20 : G.nb + 22, txt);
  }
  function pileTap(e) {
    var p = e.target.closest ? e.target.closest('.tt-pile') : null;
    if (!p || !cur || !active || p.classList.contains('none') || Date.now() - lupeAte < 400) return;
    var k = p.getAttribute('data-k');
    if (tapTarget('T', k)) return;
    if (sel) { unselect(); return; }
    var top = pileTop(k), r = L().pile[k], s = p.getAttribute('data-s');
    Hap.fire('tick');
    J.kick(J.body(p), { s: 1.2 }, 'lift');
    var cid = top ? top.getAttribute('data-card') : null;
    if (r) bubble(r.x + r.w / 2, r.y + r.h + 18, cid ? (rank(cid) === 14 ? SUIT_SYM[s] + ' voll' : SUIT_SYM[s] + ' bis ' + (RANK_TXT[rank(cid)] || rank(cid)) + ' – als Nächstes ' + (RANK_TXT[rank(cid) + 1] || rank(cid) + 1)) : SUIT_SYM[s] + ' – eine 2 eröffnet');
  }

  /* ---------- Momente: Ton, Feder, Wörter ---------- */
  function seatPoint(seat) {
    var v = view();
    if (!v) return null;
    if (seat === v.you) { var r = L().piles; return { x: r.x + r.w / 2, y: r.y + r.h * 0.45 }; }
    var G = L().chip[seat];
    return G ? { x: G.x, y: G.y } : null;
  }
  function word(text, kind, seat, small) {
    var layer = $('fx'), W = window.innerWidth, c = null, v = view();
    if (seat != null && v && seat !== v.you && chips[seat]) {
      var G = L().chip[seat];
      c = G ? (G.side ? { x: G.x + (G.left ? 60 : -60), y: G.y } : { x: G.x, y: G.nb + 40 }) : null;
    } else if (seat != null && v && seat === v.you) { var br = L().band; c = { x: br.x + br.w / 2, y: br.y - 30 }; }
    if (!c) { var mr = L().center; c = { x: mr.x + mr.w / 2, y: mr.y + mr.h / 2 }; }
    if (wordNode) { var old = wordNode; J.tween(old._jb, { o: 0, y: -12 }, { dur: 150 }).then(function () { drop(old); }); }
    var w = el('div', 'bigword' + (kind ? ' ' + kind : '') + (small ? ' small' : ''));
    w.appendChild(el('span', 'bw-t', text));
    layer.appendChild(w);
    var tw0 = w.firstChild.offsetWidth || 240, half = Math.min(W / 2 - 6, tw0 / 2 + 10);
    if (tw0 + 20 > W) w.firstChild.style.fontSize = Math.floor(parseFloat(getComputedStyle(w.firstChild).fontSize) * (W - 24) / tw0) + 'px';
    c.x = Math.max(half, Math.min(W - half, c.x));
    w.style.left = Math.round(c.x) + 'px';
    w.style.top = Math.round(c.y) + 'px';
    wordNode = w;
    var b = J.body(w, null, { deco: true });
    if (J.reduced()) { J.set(b, { o: 0 }); J.tween(b, { o: 1 }, { dur: 140 }); }
    else { J.set(b, { s: 0.4, o: 0 }); J.to(b, { s: small ? 0.85 : 1, o: 1 }, 'stamp'); }
    J.later(J.reduced() ? 700 : 760, function () {
      if (wordNode !== w) return;
      J.tween(b, { o: 0, y: -20 }, { dur: 180, ease: 'inQuad' }).then(function () { drop(w); if (wordNode === w) wordNode = null; });
    });
  }
  /* Kleine Zahl/Wort, das aufsteigt („+1“, „Voll!“) – ein Schmuck-Körper (deco): zählt nicht für busy(), ein Tipp
   * beschleunigt seinetwegen also keine Karte. Steigt höchstens bis knapp unter die Kopfleiste (rise passt sich an). */
  function pop(x, y, txt, cls) {
    var rise = 24, minY = topEdge() + 14;
    if (y - rise < minY) { y = Math.max(y, minY + 10); rise = Math.max(0, Math.min(rise, y - minY)); }
    var n = el('div', 'tt-pop' + (cls ? ' ' + cls : ''));
    n.appendChild(el('span', null, txt));
    n.style.left = Math.round(Math.max(24, Math.min(window.innerWidth - 24, x))) + 'px';
    n.style.top = Math.round(y) + 'px';
    $('fx').appendChild(n);
    var b = J.body(n, null, { deco: true });
    if (J.reduced()) { J.set(b, { o: 1 }); J.tween(b, { o: 0 }, { dur: 600, delay: 300 }).then(function () { drop(n); }); return; }
    J.set(b, { s: 0.5, o: 0 });
    J.to(b, { s: 1, o: 1 }, 'lift');
    J.tween(b, { y: -rise }, { dur: 700, ease: 'outCubic' }).then(function () { return J.tween(b, { o: 0 }, { dur: 160 }); }).then(function () { drop(n); });
  }
  /* Unterkante der Kopfleiste (quer unter 380 pt: der Chip-Zeile darin) */
  function topEdge() { var r = rectOf(doc.querySelector('#tartib .tt-top')); return r.h ? r.y + r.h : 0; }
  function confetti(seat, n) {
    if (J.reduced()) return;
    var c = seatPoint(seat), layer = $('fx');
    if (!c) return;
    var bits = [];
    for (var i = 0; i < (n || 16); i++) {
      var b = el('i', 'cf c' + (i % 4));
      b.style.left = Math.round(c.x) + 'px';
      b.style.top = Math.round(c.y) + 'px';
      b.style.setProperty('--dx', Math.round((Math.random() - 0.5) * 200) + 'px');
      b.style.setProperty('--dy', Math.round(-50 - Math.random() * 110) + 'px');
      b.style.setProperty('--rot', Math.round((Math.random() - 0.5) * 720) + 'deg');
      b.style.setProperty('--d', (Math.random() * 0.12).toFixed(2) + 's');
      bits.push(b);
      layer.appendChild(b);
    }
    setTimeout(function () { bits.forEach(drop); }, 1400);
  }
  function spotlight(seat, ms) {
    var c = seatPoint(seat);
    if (!c) return null;
    var sp = el('div', 'spot dk-spot');
    var r0 = seat === view().you ? 130 : 58;
    sp.style.background = 'radial-gradient(circle at ' + Math.round(c.x) + 'px ' + Math.round(c.y) + 'px, rgba(0,0,0,0) 0, rgba(0,0,0,0) ' + r0 + 'px, rgba(0,0,0,.6) ' + (r0 + 140) + 'px)';
    $('fx').appendChild(sp);
    var b = J.body(sp, { o: 0 }, { fx: true });
    J.tween(b, { o: 0.7 }, { dur: 200 }).then(function () { return J.wait(ms || 900); }).then(function () {
      return J.tween(b, { o: 0 }, { dur: 320 });
    }).then(function () { drop(sp); });
    return sp;
  }
  function flashEdge(atk) {
    if (!K.glow() || !visible() || !K.turnGlow) return;
    var g = K.turnGlow();
    g.classList.remove('go', 'def', 'tt-hit');
    void g.offsetWidth;
    g.classList.add(atk ? 'tt-hit' : 'go');
  }
  /* Landung einer gelegten Karte: Ton (Tonleiter je Kettenglied), Feder am Ziel, „+1“ bei Gegnern, „Voll!“ beim Ass */
  function landFx(to, c, seat, mine, S, ln) {
    var v = view(), me = v.you, ch = S && S.chain && S.chain.seat === seat ? S.chain.n : 0;
    var semis = mine || ch >= 2 ? Math.min(7, ch) : 0, gain = mine ? 1 : OTHER;
    if (to === 'T') {
      Snd.play('place', 0, { gain: gain, semis: semis });
      var tb = S ? S.table : [], k = null;
      for (var ti = 0; ti < tb.length; ti++) if (tb[ti].top === c) k = keyOf(tb, ti);
      var p = piles[k || tableTarget(c, tb)];
      if (p) J.kick(J.body(p), { s: -1.4 }, 'lift');
      if (rank(c) === 14) {
        Snd.play('ting', 60, { gain: 0.6 }); Snd.play('full', 120);
        if (p) { var r = rectOf(p); pop(r.x + r.w / 2, r.y - 8, 'Voll!', 'full'); p.classList.remove('stamped'); void p.offsetWidth; p.classList.add('stamped'); }
      }
      return;
    }
    /* auf einen Gegner bzw. auf mich: frech */
    var hitMe = to === me;
    Snd.play('load', 0, { gain: hitMe ? 1 : OTHER });
    Snd.play('place', 0, { gain: gain * 0.8, semis: semis });
    var loads = ln || 0;
    if (hitMe) {
      var ut = $('ttUTop').firstChild;
      if (ut && !J.reduced()) J.kick(J.body(ut), { y: 260, s: -1 }, 'lift');
      var ur = L().up;
      pop(ur.x + ur.w / 2, ur.y - 4, '+1', 'me');
      flashEdge(true);
      if (loads === 3) { word('Ladung!', 'bad', me, true); suggest([3, 0, 4], seat, 500); }
    } else {
      var cp = chips[to];
      if (cp) {
        if (!J.reduced()) { J.kick(J.body(cp._av), { r: 90 }, 'wobble'); J.kick(J.body(cp._m), { y: 180, s: -1.3 }, 'lift'); }
        var G = L().chip[to];
        if (G) pop(G.x + (G.side ? 0 : 18), G.y - G.w / 2 - 2, '+1');
        if (loads === 3) {
          word('Ladung!', 'fire', to, true);
          suggest([0, 3, 2], to, 500);
        }
      }
    }
  }
  /* Vorschlags-Chips (13.8): Ladung und Lauf höchstens einmal je 9 s – bei 2 Aktionen pro Sekunde wäre der Tisch sonst
   * laut; Raus und Letzter (force) immer */
  var sugAtT = 0;
  function suggest(ks, seat, delay, force) {
    var now = Date.now();
    if (!force && now - sugAtT < 9000) return;
    sugAtT = now;
    K.emoSuggest(ks, seat, delay);
  }
  function chainFx(seat, n) {
    var v = view();
    /* Eine fremde Kette erreicht „Lauf!“ (6. Glied): Feuer/Klatschen/Schreck als Vorschlag, zusammen mit dem Wort (einmal
     * je Kette; emo.js zeigt sie nie, solange ich dran bin) */
    if (n === 6 && seat !== v.you) suggest([2, 1, 3], seat, 400);
    if (n === 6) word('Lauf!', '', seat, true);
    else if (n === 10) {
      word('Großer Lauf!', 'fire', seat, false);
      if (!J.reduced()) J.shake($('app'), 3);
    }
  }

  /* „Du bist dran“ (13.6, Weckregel): Glocke nur nach > 8 s Wartezeit oder verstecktem Tab, sonst ein leiser Tick */
  var hiddenSince = 0;
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'hidden') hiddenSince = Date.now(); });
  function turnSignal(skip) {
    var v = view();
    if (!v || v.phase !== 'play') { wasMine = false; return; }
    var mine = v.turn === v.you;
    if (!mine) { if (wasMine) myTurnAt = Date.now(); wasMine = false; return; }
    if (wasMine) return;
    wasMine = true;
    myTurns++;
    misses = 0;
    if (K.emoTurn) K.emoTurn();
    if (skip) return;
    var long = !myTurnAt || Date.now() - myTurnAt > 8000 || (hiddenSince && Date.now() - hiddenSince < 60000 && hiddenSince > myTurnAt);
    if (long) { Snd.turn(); Hap.fire('turn'); flashEdge(false); }
    else Snd.play('tick', 0, { gain: 0.5 });
    if (!J.reduced()) {
      var top = $('ttDStack').lastChild;
      J.kick(J.body($('ttDown')), { s: 1.4 }, 'lift');
      if (top) J.later(40, function () { J.kick(J.body(top), { y: -90 }, 'lift'); });
    }
    /* meine offene Karte passt schon am Zuganfang: mit Spielhilfe sagt es das Band (die ersten 2 Male) */
    if (v.my && v.my.upTargets && v.my.upTargets.length) upSign(true);
  }
  /* Meine offene Karte wird spielbar (13.5): ohne Spielhilfe hebt sie sich leise, mit Spielhilfe springt sie und das Band
   * sagt es */
  function upSign(start) {
    if (!K.help()) return;
    var tn = $('ttUTop').firstChild;
    if (tn && !J.reduced()) J.kick(J.body(tn), { y: -300, s: 0.8 }, 'lift');
    if (tn) { tn.classList.remove('shine'); void tn.offsetWidth; tn.classList.add('shine'); }
    Snd.play('tick', 0, { gain: 0.6 });
    flashTip('upfits', 'Deine offene Karte passt!', 2, 1400);
    void start;
  }

  /* ---------- Snapshots: Ereignisse zeigen (13.6) ---------- */
  function owns(snap) { return !!(snap && snap.stage === 'game' && snap.view && snap.view.game === 'tartib'); }
  function reset() {
    lupeKill();
    cancelOwn();
    stopHold();
    ov = null; pend = null; sel = false; afterSettle = null; flipQ = 0; upGate = -1;
    if (endRun) endRun = null;
    if (stampNode) { drop(stampNode); stampNode = null; }
    wordNode = null;
    overShown = false;
    J.finishAll();
    J.instant(false);
    var fxl = $('fx'), kids = Array.prototype.slice.call(fxl.children);
    kids.forEach(function (n) { if (!n.classList.contains('emo-f') && !n.classList.contains('emo-ring')) fxl.removeChild(n); });
    if (K.emoCover) K.emoCover();
    var hv = $('ttHover'); clear(hv); hv._k = '';
  }
  function leave() {
    if (!active) return;
    active = false;
    reset();
    doc.body.removeAttribute('data-game');
    for (var s in chips) drop(chips[s]);
    chips = {}; relayout(); layKey = ''; sizeKey = ''; midKey = '';
    $('ttOver').classList.remove('open', 'shown');
  }
  function settle() {
    ov = null;
    render();
    J.instant(false);
    ghostPlan();
    var f = afterSettle;
    afterSettle = null;
    if (f) f();
    else afterTap();
  }
  /* Kette zählen (13.6): Karten, die der Spieler am Zug in diesem Zug gelegt hat; Ladungen je Gegner */
  function countEv(v) {
    var ev = v.ev;
    if (!ev || ev.seq !== v.seq || ev.seq <= cnt.seq) { if (ev && ev.seq < cnt.seq) cnt = { seq: 0, seat: -1, n: 0, loads: {} }; return; }
    evLoad = 0;
    if (ev.t === 'deal' || ev.seat !== cnt.seat) cnt = { seq: ev.seq, seat: ev.seat, n: 0, loads: {} };
    cnt.seq = ev.seq;
    var act = ev.t === 'out' || ev.t === 'over' ? ev.act : ev.t;
    if (act === 'up' || act === 'place' || (act === 'flip' && ev.to != null)) {
      cnt.n++;
      if (typeof ev.to === 'number') { var L2 = {}; for (var q in cnt.loads) L2[q] = cnt.loads[q]; L2[ev.to] = (L2[ev.to] | 0) + 1; cnt.loads = L2; evLoad = L2[ev.to]; }
    }
    /* nach dem Zug: die nächste Kette beginnt beim nächsten Spieler (sichtbar erst mit seiner ersten Karte) */
    if (ev.next != null && ev.next !== ev.seat) { cnt.seat = ev.next; cnt.n = 0; cnt.loads = {}; }
  }
  function apply(snap, prev, skip) {
    cur = snap;
    if (!active) { active = true; doc.body.setAttribute('data-game', 'tartib'); }
    var v = snap.view, me = v.you;
    var pv = prev && owns(prev) && prev.code === snap.code ? prev.view : null;
    var fresh = !pv || v.seq < pv.seq || (pv.phase === 'over' && v.phase === 'play');
    if (fresh) { reset(); relayout(); myTurns = 0; wasMine = false; cnt = { seq: 0, seat: -1, n: 0, loads: {} }; misses = 0; lastN = 99; rcyWord = ''; }
    var ev = v.ev;
    var oldCnt = { seat: cnt.seat, n: cnt.n, loads: cnt.loads };
    countEv(v);
    /* Meine offene Karte wurde gerade spielbar: Vorgemerktes verfällt, Halten hört auf (13.5) */
    var upWas = pv && pv.my && pv.turn === me && pv.my.upTargets ? pv.my.upTargets.length : 0;
    var upNow = v.my && v.turn === me && v.my.step === 'own' && v.my.upTargets ? v.my.upTargets.length : 0;
    var newUp = !fresh && pv && v.seq > pv.seq && pv.turn === me && v.turn === me && !upWas && upNow > 0;
    if (newUp) { upGate = v.seq; flipQ = 0; stopHold(); }
    if (!(v.turn === me && v.phase === 'play')) { flipQ = 0; stopHold(); sel = false; }
    if (v.my && v.my.step !== 'own') sel = false;
    /* Eigener vorläufiger Zug: bestätigt, abgelehnt oder vom Zeitablauf überholt? */
    var pw = null;
    if (pend) {
      var answered = snap.isHost || (snap.pending === 0 && snap._n > pend.after);
      if (v.seq > pend.seq) {
        var act0 = ev && (ev.t === 'out' || ev.t === 'over') ? ev.act : ev && ev.t;
        var mineEv = ev && ev.seq === v.seq && v.seq === pend.seq + 1 && ev.seat === me && act0 === pend.t && !ev.auto;
        if (mineEv) { pw = pend; pw.done = true; pend = null; clearTimeout(pw.br); clearTimeout(pw.slow); }
        else {
          var po = pend;
          pend = null;
          clearTimeout(po.br); clearTimeout(po.slow);
          if (po.wrap && po.wrap.parentNode) drop(po.wrap);
        }
      } else if (answered) rejectPend(pend.seq < autoSeq);
    }
    if (pv && ev && ev.seq === v.seq && v.seq > pv.seq && !skip && ev.auto) {
      var act1 = ev.t === 'out' || ev.t === 'over' ? ev.act : ev.t;
      /* Kurz-Uhr (net.js): weitere Zeitabläufe im selben Zug folgen alle 1,5 s – Toast und Ton nur beim ersten */
      var rushRun = pv.ev && pv.ev.auto && pv.ev.seat === ev.seat && pv.turn === ev.seat;
      if (!rushRun) {
        K.toast(ev.seat === me ? (act1 === 'flip' ? 'Zeit um – automatisch aufgedeckt' : 'Zeit um – automatisch gelegt') : 'Zeit abgelaufen: Für ' + nameOf(v, ev.seat) + ' wurde gespielt');
        Snd.play('timeout');
      }
      if (ev.seat === me) { if (!rushRun) Hap.fire('bad'); cancelOwn(); autoSeq = v.seq; sel = false; flipQ = 0; stopHold(); if (K.ghostStop) K.ghostStop(); }
      else clockMark(ev.seat);
    }
    if (pv && prev && prev.lobby && snap.lobby && v.seq >= pv.seq) {
      snap.lobby.players.forEach(function (q, i) {
        var was = prev.lobby.players[i];
        if (q.left && was && !was.left && was.name === q.name) K.toast(q.name + ' hat verlassen – ein Bot spielt weiter');
      });
    }
    var anim = !skip && screenOn() && visible();
    if (fresh && anim && pv) J.later(900, swingAll);
    var p = null;
    try {
      if (anim && v.seq === 1 && ev && ev.t === 'deal' && fresh) p = animDeal(v);
      else if (anim && pv && pv.phase === 'play' && ev && ev.seq === v.seq && v.seq === pv.seq + 1) p = animEv(pv, v, pw, oldCnt);
    } catch (e) { console.error(e); p = null; }
    if (!p) {
      if (pw && pw.wrap && pw.wrap.parentNode) drop(pw.wrap);
      if (endRun && !endRun.done) endRun = null;
      if (!visible() || skip || !pv || (v.seq !== pv.seq && v.seq !== pv.seq + 1)) J.finishAll();
      if (v.phase === 'over') overNow();
      settle();
      turnSignal(fresh && !anim);
      return null;
    }
    return p.then(function () { settle(); turnSignal(false); if (newUp && !ov) upSign(false); }, function (e) {
      console.error(e);
      if (endRun) { endRun = null; overNow(); }
      settle();
    });
  }
  /* Wer beginnt, zeigt die Blase „▶ beginnt“ am Chip (bzw. mein goldenes Band) – kein zusätzlicher Toast (wenig Text).
   * Die Blase weicht, sobald die erste Karte des Startspielers kommt (sie läge sonst auf ihr). */
  function startBubGone() {
    var b = bubNode;
    if (!b || !b._start) return;
    bubNode = null;
    J.tween(b._jb, { o: 0, s: 0.9 }, { dur: 140 }).then(function () { drop(b); });
  }

  /* Austeilen (13.6): Bündel fliegen reihum zu den verdeckten Stapeln (≤ 24 Körper), die Zahlen rollen hoch; die letzte
   * Karte fliegt einzeln und langsamer zum Startspieler (≤ 1,8 s) */
  function animDeal(v) {
    var n = v.players.length, me = v.you, S = stateOf(v), counts = v.ev.counts || v.players.map(function (p) { return p.down; });
    S.P.forEach(function (P) { P.down = 0; P.up = 0; P.top = null; });
    S.deal = true;
    S.table = [];
    ov = { S: S, held: true };
    render();
    var G = L(), mc = center(G.mid), w0 = tw(), from = box(mc, w0), mine = ov;
    var waves = Math.max(2, Math.min(8, Math.floor(24 / n))), start = v.ev.start != null ? v.ev.start : v.turn;
    var last = counts.slice();
    last[start] = Math.max(0, last[start] - 1);
    var flights = [], k = 0, gap = Math.min(40, 900 / (waves * n));
    /* Kartenblock in der Mitte */
    var blk = J.card(back('stk'), w0, null, $('fx'));
    J.set(blk._jb, { x: from.x, y: from.y, s: 1, o: 0 });
    J.tween(blk._jb, { o: 1 }, { dur: 120 });
    for (var r = 0; r < waves; r++) {
      for (var j = 0; j < n; j++) {
        (function (seat, k, r) {
          var cntN = Math.floor(last[seat] * (r + 1) / waves) - Math.floor(last[seat] * r / waves);
          if (cntN <= 0) return;
          flights.push(new Promise(function (res) {
            J.later(120 + k * gap, function () {
              if (ov !== mine) return res();
              if (k % 2 === 0) Snd.play('deal', 0, { gain: 0.45 });
              var to = downRect(seat), wb = J.card(back('stk'), w0, null, $('fx'));
              J.fly(wb, from, seat === me ? to : box(center(to), w0 * 0.4), {
                dur: 300, arc: seat === me ? 22 : 14, land: seat === me ? 0.5 : 0, still: true, spin: 0, o: seat === me ? null : 0.2,
                onLand: function () {
                  S.P[seat].down += cntN;
                  render();
                  if (seat === me) J.kick(J.body($('ttDown')), { s: -0.6 }, 'lift'); else rollChip(seat);
                }
              }).then(res, res);
            });
          }));
        })((start + 1 + j) % n, k++, r);
      }
    }
    return Promise.all(flights).then(function () {
      if (ov !== mine) return null;
      /* die letzte Karte: einzeln, langsamer, mit Goldspur zum Startspieler */
      var to = downRect(start), wl = J.card(back('stk tt-last'), w0, null, $('fx'));
      J.tween(blk._jb, { o: 0, s: 0.8 }, { dur: 200 }).then(function () { drop(blk); });
      return J.fly(wl, from, start === me ? to : box(center(to), w0 * 0.45), { dur: 420, arc: 40, land: start === me ? 1 : 0, spin: 0, o: start === me ? null : 0.3, onLand: function () {
        S.P[start].down += 1;
        render();
        Snd.play('ting', 0, { gain: 0.6 });
        if (start === me) J.kick(J.body($('ttDown')), { s: -1.2 }, 'lift');
        else { rollChip(start); nod(start, 1); var G2 = L().chip[start]; if (G2) { bubble(G2.x, G2.side ? G2.box.y + G2.box.h + 18 : G2.nb + 22, '▶ beginnt', 1500); if (bubNode) bubNode._start = true; } }
      } });
    }).then(function () {
      if (ov !== mine) return null;
      S.deal = false;
      S.P.forEach(function (P, i) { P.down = v.players[i].down; });
      render();
      return null;
    });
  }

  /* Ein Ereignis (seq + 1) zeigen */
  function animEv(pv, v, pw, pc) {
    var ev = v.ev, me = v.you, seat = ev.seat;
    var S = stateOf(pv);
    S.chain = { seat: seat, n: pc.seat === seat ? pc.n : 0 };
    /* eigener, schon optimistisch gezeigter Zug: der Zwischenstand beginnt dort, wo das Bild schon ist */
    if (pw && (pw.t === 'up' || pw.t === 'place')) {
      if (pw.t === 'up') { S.P[me].up = v.players[me].up; S.P[me].top = v.players[me].top; }
      else { S.flip = null; S.step = 'own'; }
      if (pw.landed) { landOn(S, pw.to, pw.card, me); pw.pre = true; S.chain.n++; }
    }
    if (pw && pw.t === 'flip' && pw.recycle) { var P0 = S.P[me]; if (P0.down === 0) { P0.down = P0.up; P0.up = 0; P0.top = null; } pw.rcyShown = true; }
    if (pw && pw.t === 'flip') S.P[me].down = Math.max(0, S.P[me].down - 1);
    ov = { S: S, held: !(seat === me && v.turn === me) };
    var act = ev.t === 'out' || ev.t === 'over' ? ev.act : ev.t;
    if (v.phase === 'over') endRun = { done: false };
    render();
    var p;
    if (act === 'up') p = stepUp(ev, S, v, pw);
    else if (act === 'flip') p = stepFlip(ev, S, v, pw);
    else if (act === 'place') p = stepPlace(ev, S, v, pw);
    else p = Promise.resolve();
    return p.then(function () {
      if (!ov || ov.S !== S) return null;
      if (ev.t === 'out') return outFx(ev, S, v, false);
      if (ev.t === 'over') return outFx(ev, S, v, true).then(function () { return endSeq(v, pv); });
      return null;
    });
  }
  function linkDone(S, seat, c, to) {
    S.chain = S.chain && S.chain.seat === seat ? S.chain : { seat: seat, n: 0 };
    S.chain.n++;
    render();
    chainFx(seat, S.chain.n);
    void c; void to;
  }
  /* Offene Karte gespielt */
  function stepUp(ev, S, v, pw) {
    var me = v.you, seat = ev.seat, c = ev.card, to = ev.to, mine = seat === me;
    if (mine && pw && pw.t === 'up') {
      return waitLand(pw).then(function () {
        if (!pw.pre) { landOn(S, to, c, me); S.chain.n++; chainFx(me, S.chain.n); }
        render();
        return null;
      });
    }
    var from = upRect(seat), k = S.chain.n;
    if (!mine) startBubGone();
    S.P[seat].up = v.players[seat].up;
    S.P[seat].top = v.players[seat].top;
    var toR = targetRect(to, c, S);
    render();
    if (!mine) nod(seat, 0.4);
    var w = J.card(face(c), from.w, null, $('fx'));
    return J.fly(w, from, toR, { dur: tFly(k), arc: 18, spin: 0, land: to === 'T' ? 1 : 1.3, onLand: function () {
      landOn(S, to, c, seat);
      landFx(to, c, seat, mine, S, evLoad);
      linkDone(S, seat, c, to);
    } });
  }
  function waitLand(pw) {
    if (pw.landed || !pw.wrap || !pw.wrap.parentNode) return Promise.resolve();
    return new Promise(function (res) { J.on(pw.wrap._jb, 'rest', res); setTimeout(res, 700); });
  }
  /* Aufgedeckt: Pflicht-Legen (forced), Wahl (choose) oder passt nicht (end); vorher ggf. umgedreht (recycle) */
  function stepFlip(ev, S, v, pw) {
    var me = v.you, seat = ev.seat, c = ev.card, mine = seat === me, k = S.chain.n;
    var own = mine && pw && pw.t === 'flip' && pw.wrap && pw.wrap.parentNode;
    var pre = Promise.resolve();
    if (ev.recycle && !(pw && pw.rcyShown)) {
      var P = S.P[seat], upn = P.up;
      pre = recycleFx(seat, upn, S, false);
    }
    var b = null;
    return pre.then(function () {
      if (!ov || ov.S !== S) return null;
      if (!(pw && pw.t === 'flip')) S.P[seat].down = Math.max(0, S.P[seat].down - 1);
      render();
      var gain = mine ? 1 : OTHER;
      if (own) {
        /* meine Karte wartet schon auf der Kante: jetzt ganz aufdrehen */
        b = pw.wrap;
        b.classList.remove('tt-wait', 'breathe');
        var f = face(c);
        pw.shell.className = f.className + ' jb-face';
        pw.shell.innerHTML = f.innerHTML;
        pw.shell.setAttribute('data-card', c);
        Snd.play('flick', 0, { gain: gain });
        if (J.reduced()) { J.set(b._jb, { ry: 0, o: 0.35 }); return J.tween(b._jb, { o: 1, r: 0 }, { dur: 120 }); }
        return (pw.p || Promise.resolve()).then(function () { return J.tween(b._jb, { ry: 0, r: 0 }, { dur: 100, ease: 'outQuad' }); });
      }
      var from = downRect(seat), to = hoverRect(seat), w0 = mine ? from.w : to.w;
      if (!mine) startBubGone();
      b = J.card(face(c), w0, back(), $('fx'));
      Snd.play('flick', 0, { gain: gain });
      if (!mine) nod(seat, 0.5);
      return J.fly(b, mine ? from : box(center(from), w0 * 0.5), mine ? slotRect(true) : to, { dur: tFlip(k), arc: mine ? 10 : 16, flip: true, land: 0.3, spin: 0, keep: true, fromScale: mine ? null : 0.5 });
    }).then(function () {
      if (!ov || ov.S !== S || !b) return null;
      if (ev.to != null) {
        /* passt: kurz offen liegen, dann zum einzigen Ziel */
        return J.wait(tLie(k)).then(function () {
          if (!ov || ov.S !== S) { drop(b); return null; }
          var toR = targetRect(ev.to, c, S);
          return J.fly(b, null, toR, { dur: tFly(k), arc: 16, spin: 0, land: ev.to === 'T' ? 1 : 1.3, onLand: function () {
            landOn(S, ev.to, c, seat);
            landFx(ev.to, c, seat, mine, S, evLoad);
            linkDone(S, seat, c, ev.to);
          } });
        });
      }
      if (ev.choose) {
        /* Wahl: die Karte bleibt schweben (bei mir im Aufdeck-Feld, beim Gegner am Anker) */
        S.step = 'place'; S.flip = c;
        if (mine) {
          learnWhere(ev, me);
          return J.fly(b, null, slotRect(true), { dur: 90, land: 0, spin: 0 }).then(function () { render(); drop(b); });
        }
        render();
        drop(b);
        return null;
      }
      /* passt nirgends: kurz offen, dann auf den eigenen offenen Stapel, dumpfer Plumps, Zug vorbei */
      return J.wait(J.reduced() ? 60 : 160).then(function () {
        if (!ov || ov.S !== S) { drop(b); return null; }
        var toR = upRect(seat);
        return J.fly(b, null, toR, { dur: 240, arc: 8, spin: 0, land: 1.3, onLand: function () {
          S.P[seat].up++; S.P[seat].top = c;
          if (ev.next != null) { S.turn = ev.next; S.step = 'own'; S.flip = null; S.chain = { seat: ev.next, n: 0 }; }
          render();
          Snd.play('knock', 0, { gain: mine ? 0.9 : OTHER });
          if (mine) {
            var ut = $('ttUTop').firstChild;
            if (ut && !J.reduced()) J.kick(J.body(ut), { y: 220 }, 'lift');
            if (K.help() && !learned('end')) { learn('end'); flashTip('', 'Passt nicht: Zug vorbei', 1, 1300); }
          } else if (chips[seat] && !J.reduced()) J.kick(J.body(chips[seat]._m), { y: 160 }, 'lift');
        } }).then(function () { return J.wait(60); });
      });
    });
  }
  function learnWhere(ev, me) {
    if (!K.help()) return;
    var opp = ev.choose.some(function (t) { return t !== 'T'; });
    if (opp && !learned('opp')) { learn('opp'); flashTip('', 'Eins höher: ab zum Gegner', 1, 1600); }
    else flashTip('where', 'Wohin? Ziel antippen', 2, 1500);
    void me;
  }
  /* Ziel gewählt */
  function stepPlace(ev, S, v, pw) {
    var me = v.you, seat = ev.seat, c = ev.card, to = ev.to, mine = seat === me;
    if (mine && pw && pw.t === 'place') {
      return waitLand(pw).then(function () {
        if (!pw.pre) { landOn(S, to, c, me); S.chain.n++; chainFx(me, S.chain.n); }
        render();
        return null;
      });
    }
    var from = mine ? slotRect(true) : hoverRect(seat), k = S.chain.n;
    S.step = 'own'; S.flip = null;
    var toR = targetRect(to, c, S);
    render();
    var w = J.card(face(c), from.w, null, $('fx'));
    return J.fly(w, from, toR, { dur: tFly(k), arc: 18, spin: 0, land: to === 'T' ? 1 : 1.3, onLand: function () {
      landOn(S, to, c, seat);
      landFx(to, c, seat, mine, S, evLoad);
      linkDone(S, seat, c, to);
    } });
  }
  /* Umgedreht (13.6): der offene Stapel hebt als Stapel-Knoten ab, dreht sich um und landet auf dem verdeckten Platz.
   * Bei mir schon beim Tipp (optimistisch); beim Gegner klein am Chip. */
  function recycleFx(seat, upn, S, mineTap) {
    var v = view(), me = v.you, mine = seat === me;
    Snd.play('riffle', 0, { gain: mine ? 0.9 : OTHER });
    if (!mine) {
      if (S) { S.P[seat].down = upn; S.P[seat].up = 0; S.P[seat].top = null; render(); }
      var c = chips[seat];
      if (c && !J.reduced()) { J.kick(J.body(c._m), { s: -1.5, r: 200 }, 'wobble'); }
      return J.wait(J.reduced() ? 60 : 200);
    }
    var ur = upRect(me), dr = downRect(me), top = disp().S.P[me].top;
    var fc = top ? face(top, 'stk') : el('div', 'card blank stk');
    var w = J.card(back('stk'), ur.w, fc, $('fx'));
    if (S) { S.P[me].down = upn; S.P[me].up = 0; S.P[me].top = null; }
    if (mineTap && K.help() && seen('rcyw') < 1) { count('rcyw'); }
    render();
    var lift = $('ttDStack');
    return J.fly(w, ur, dr, { dur: J.reduced() ? 150 : 320, arc: 30, flip: true, land: 1, spin: 0, onLand: function () {
      render();
      var dn = $('ttDownN');
      if (!J.reduced()) { var b = J.body(dn); J.set(b, { s: 1.6 }); J.to(b, { s: 1 }, 'stamp'); }
      J.kick(J.body($('ttDown')), { s: -1.2 }, 'lift');
      var rk = cur.code + ':' + v.startSeat + ':' + v.players.length;
      if (rcyWord !== rk) { rcyWord = rk; var r = L().down; pop(r.x + r.w / 2, r.y - 10, 'Umgedreht', 'word'); }
      void lift;
    } });
  }
  /* Raus (13.6): erst die Aktion, dann fällt die Platz-Marke auf den Chip, Konfetti; bei mir lösen sich die Stapel auf */
  function outFx(ev, S, v, last) {
    var me = v.you, seat = ev.seat, mine = seat === me;
    S.P[seat].out = true; S.P[seat].place = ev.place;
    if (ev.next != null) { S.turn = ev.next; S.step = 'own'; S.flip = null; S.chain = { seat: ev.next, n: 0 }; }
    if (last) { S.turn = -1; S.phase = 'over'; }
    if (mine && !J.reduced()) {
      var pl = $('ttPiles');
      J.tween(J.body(pl), { o: 0.0, s: 0.9 }, { dur: 300 }).then(function () { render(); J.set(J.body(pl), { o: 1, s: 1 }); var pm = $('ttPlace').firstChild; if (pm) { var b = J.body(pm); J.set(b, { s: 1.6, o: 0 }); J.to(b, { s: 1, o: 1 }, 'stamp'); } });
    } else render();
    var c = chips[seat];
    if (c && !mine) { render(); var mb = J.body(c._m); if (!J.reduced()) { J.set(mb, { s: 1.4 }); J.to(mb, { s: 1 }, 'stamp'); } }
    if (!last) {
      word('Raus!', '', seat, true);
      Snd.play('win', 0, { gain: mine ? 1 : 0.6 });
      confetti(seat, 16);
      if (mine) Hap.fire('win');
      else suggest([1, 5, 2], seat, 500, true);
    }
    return J.wait(last ? 80 : J.reduced() ? 200 : 520);
  }

  /* ---------- Rundenende (13.7): Scheinwerfer, Stempel „LETZTER“, zerrissener Drachen, Endkarte ---------- */
  function endSeq(v) {
    var loser = v.loser, me = v.you, mine = loser === me;
    if (K.emoCover) K.emoCover();
    var run = endRun && !endRun.done ? endRun : { done: false };
    endRun = run;
    if (loser == null) { run.done = true; endRun = null; overNow(); return null; }
    if (ov) ov.S.phase = 'over';
    render();
    if (wordNode) { var ow = wordNode; wordNode = null; J.tween(ow._jb, { o: 0, y: -12 }, { dur: 150 }).then(function () { drop(ow); }); }
    return J.wait(160).then(function () {
      spotlight(loser, 900);
      return J.wait(140);
    }).then(function () {
      var c = seatPoint(loser);
      if (!c) return null;
      if (mine) { var pr = L().piles; c = { x: pr.x + pr.w / 2, y: pr.y + pr.h * 0.45 }; }
      var s = el('div', 'dk-stamp tt-stamp' + (mine ? ' big' : ''));
      if (mine) { var pp = el('b', 'pp'); pp.appendChild(el('span', null, 'Letzter')); s.appendChild(pp); }
      else s.appendChild(el('span', null, 'Letzter'));
      $('fx').appendChild(s);
      var inner = s.firstChild, sw0 = inner.offsetWidth || 160, sh0 = inner.offsetHeight || 44;
      var cs = Math.cos(14 * Math.PI / 180), sn = Math.sin(14 * Math.PI / 180), bw = sw0 * cs + sh0 * sn, bh = sw0 * sn + sh0 * cs;
      var top0 = rectOf(doc.querySelector('#tartib .tt-top')), W = window.innerWidth, H = window.innerHeight;
      /* passt der schräge Stempel nicht in die Breite, wird er kleiner. Auf einem Chip am Rand schrumpft er so, dass er um
       * den Avatar herum passt (bis 0,6), und bleibt auf ihm: Die Mitte rückt höchstens 24 pt vom Avatar weg – sonst läge er
       * auf dem Nachbarn oder der Tischmitte, und man sähe nicht, wer verloren hat (mehr nur, solange der Avatar noch ganz
       * unter dem Stempel liegt: am Rand sonst halb abgeschnitten). */
      var fit = Math.min(1, (W - 20) / bw), cx0 = c.x;
      if (!mine) fit = Math.min(fit, Math.max(0.6, (2 * Math.min(c.x, W - c.x) - 12) / bw));
      bw *= fit; bh *= fit;
      var sx = Math.max(bw / 2 + 8, Math.min(W - bw / 2 - 8, c.x));
      if (!mine) { var off = Math.max(24, bw / 2 - 18); sx = Math.max(cx0 - off, Math.min(cx0 + off, sx)); }
      c = { x: sx, y: Math.max(top0.y + top0.h + bh / 2 + 4, Math.min(H - bh / 2 - 8, c.y)) };
      s.style.left = Math.round(c.x) + 'px';
      s.style.top = Math.round(c.y) + 'px';
      if (stampNode) drop(stampNode);
      stampNode = s;
      var b = J.body(s, null, { fx: true });
      if (J.reduced()) { J.set(b, { r: -14, o: 0, s: fit }); J.tween(b, { o: 1 }, { dur: 140 }); }
      else { J.set(b, { s: 3 * fit, r: -4, o: 0 }); J.tween(b, { o: 1 }, { dur: 90 }); J.to(b, { s: fit, r: -14 }, 'stamp'); }
      run.stamp = true;
      return J.wait(140).then(function () {
        Snd.play('stamp');
        Hap.fire(mine ? 'stamp' : 'tick');
        J.shake($('app'), 6);
        run.done = true;
        render();
        return kiteFx(loser);
      });
    }).then(function () {
      if (endRun === run) endRun = null;
      if (stampNode) { var st = stampNode; stampNode = null; J.tween(st._jb, { o: 0 }, { dur: 220 }).then(function () { drop(st); }); }
      overNow();
    });
  }
  /* Drachen (nur Tisch Drachen): stürzt aus der oberen rechten Ecke im Zickzack auf den Platz des Letzten */
  function kiteFx(loser) {
    var table = doc.documentElement.getAttribute('data-table');
    if (table !== 'drachen' || !cur.room || cur.room.lastDurak !== loser) { Snd.play('fall', 0, { gain: 0.7 }); return J.wait(J.reduced() ? 200 : 420); }
    var v = view(), mine = loser === v.you;
    var pn = mine ? doc.querySelector('#ttMe .tt-mykite') : chips[loser] ? chips[loser]._pen : null;
    render();
    if (!pn || !pn.offsetParent) return J.wait(300);
    var tgt = flatRect(pn);
    Snd.play('rip');
    Snd.play('fall', 120);
    if (J.reduced()) return J.wait(300);
    var img = el('div', 'tt-kitefall');
    var kw = 46, kh = 49;
    img.style.width = kw + 'px'; img.style.height = kh + 'px';
    $('fx').appendChild(img);
    pn.style.visibility = 'hidden';
    var W = window.innerWidth, R = L().root, b = J.body(img, null, { fx: true });
    var x0 = W - kw - 14, y0 = R.y + 30, x1 = tgt.x + tgt.w / 2 - kw / 2, y1 = tgt.y + tgt.h / 2 - kh / 2;
    J.set(b, { x: x0, y: y0, r: 12, o: 0, s: 1.1 });
    J.tween(b, { o: 1 }, { dur: 80 });
    /* Zickzack in drei abnehmenden Schwüngen (je ein Tween), dann wird er zum Chip-Drachen */
    var steps = [[0.33, 18, -12], [0.66, -12, 9], [1, 0, -10]], chain = Promise.resolve();
    steps.forEach(function (st, i) {
      chain = chain.then(function () {
        var t = st[0], x = x0 + (x1 - x0) * t + st[1], y = y0 + (y1 - y0) * (t * t * 0.4 + t * 0.6);
        return J.tween(b, { x: x, y: y, r: st[2], s: i === 2 ? tgt.w / kw : 1.1 - i * 0.05 }, { dur: 300, ease: i === 2 ? 'outCubic' : 'inOutQuad' });
      });
    });
    return chain.then(function () {
      drop(img);
      pn.style.visibility = '';
      swing(pn);
      Snd.play('place', 0, { gain: 0.5 });
      if (!mine) wobChip(loser, 0.8);
      return J.wait(160);
    });
  }
  function swingAll() {
    for (var s in chips) if (chips[s].classList.contains('pen')) swing(chips[s]._pen);
    if ($('ttBand').classList.contains('pen')) swing(doc.querySelector('#ttMe .tt-mykite'));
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
    if (first) { overShown = true; overAt = Date.now(); scratchSeq = v.seq; noteStreak(v); }
    render();
    if (!first) return;
    if (K.toastClear) K.toastClear();
    if (K.emoCover) K.emoCover();
    if (v.loser == null) return;
    if (v.loser === v.you) suggest([3, 5, 2], -1, 900, true); else suggest([0, 1, 5], v.loser, 900, true);
  }
  var streak = null;
  function noteStreak(v) {
    var s = {};
    try { s = JSON.parse(K.lsGet('karma.stats') || '{}') || {}; } catch (e) { s = {}; }
    var key = 'tt:' + cur.code + ':' + v.seq + ':' + v.you + ':' + (v.players.map(function (p) { return p.name; }).join(','));
    if (s.ttLastKey === key) { streak = s.ttLastShow || null; return; }
    var lost = v.loser === v.you, was = s.ttSafe | 0;
    s.ttSafe = lost ? 0 : was + 1;
    s.ttBest = Math.max(s.ttBest | 0, s.ttSafe);
    streak = { n: s.ttSafe, best: s.ttBest, lost: lost, was: was };
    s.ttLastKey = key; s.ttLastShow = streak;
    K.lsSet('karma.stats', JSON.stringify(s));
  }
  function renderOver(d) {
    var v = d.v, o = $('ttOver'), me = d.me;
    if (v.phase !== 'over' || !overShown) { o.classList.remove('open', 'shown'); o._k = ''; return; }
    var firstOpen = !o.classList.contains('open');
    var lob = cur.lobby ? cur.lobby.players.map(function (q) { return q.name; }).join(',') : '';
    var hist = cur.room && Array.isArray(cur.room.history) ? cur.room.history : [];
    var key = cur.code + ':' + v.seq + ':' + lob + ':' + v.players.map(function (p, s) { return K.winsOf(s); }).join(',') + ':' + (streak ? streak.n + '/' + streak.best : '') + ':' + hist.join(',');
    renderAgain();
    if (o._k !== key) {
      o._k = key;
      var hero = $('ttOverHero'), list = $('ttOverList'), Ls = v.loser;
      clear(hero); clear(list);
      var since = Date.now() - overAt;
      var scr = function (seat) { return seat === Ls && scratchSeq === v.seq && since < 900 ? Math.max(0, 650 - since) : null; };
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
      hero.className = 'dk-hero tt-hero' + (Ls === me ? ' me' : '') + (firstOpen ? ' drop-in' : '');
      if (Ls != null) {
        var hav = avatar(Ls, 'dk-hav');
        hav.appendChild(el('i', 'tt-hkite'));
        hero.appendChild(el('span', 'dk-hstamp', 'Letzter'));
        hero.appendChild(hav);
        hero.appendChild(el('span', 'dk-hname', nm(Ls)));
        var ht = tally(Ls);
        if (ht) hero.appendChild(ht);
      }
      hero.setAttribute('aria-label', Ls === me ? 'Du bist Letzter' : nm(Ls) + ' ist Letzter');
      /* Plätze in der Reihenfolge, in der sie raus waren */
      var rows = v.finished.slice();
      list.className = 'dk-places' + (rows.length > 3 ? ' two' : '');
      rows.forEach(function (seat, k) {
        var r = el('div', 'dk-place' + (k === 0 ? ' first' : '') + (seat === me ? ' me' : '') + (firstOpen ? ' drop-in' : ''));
        if (firstOpen) r.style.setProperty('--k', String(k));
        r.appendChild(el('b', 'dk-pn', (k + 1) + '.'));
        r.appendChild(avatar(seat, 'dk-pav'));
        r.appendChild(el('span', 'dk-pname', nm(seat)));
        var t = tally(seat);
        if (t) r.appendChild(t);
        list.appendChild(r);
      });
      var hb = $('ttHist');
      clear(hb);
      hb.hidden = hist.length < 2;
      if (hist.length >= 2) {
        hb.appendChild(el('span', 'dk-hl', 'Zuletzt'));
        var row = el('span', 'dk-hrow');
        hist.forEach(function (seat, i) {
          var last = i === hist.length - 1, p = seat >= 0 ? v.players[seat] : null;
          var c = el('span', 'dk-hc' + (last ? ' last' : '') + (seat === me ? ' me' : '') + (p ? '' : ' gone'));
          if (p) { c.style.setProperty('--av-h', K.avatarHue(p.name)); if (p.bot) c.innerHTML = svgUse('i-bot'); else c.textContent = (p.name.charAt(0) || '?').toUpperCase(); }
          else c.textContent = '?';
          if (firstOpen) c.style.setProperty('--k', String(i));
          row.appendChild(c);
        });
        hb.appendChild(row);
        hb.setAttribute('aria-label', 'Die letzten Verlierer: ' + hist.map(function (seat) { return seat >= 0 && v.players[seat] ? nm(seat) : 'weg'; }).join(', '));
      }
      var sk = $('ttStreak');
      sk.hidden = !streak;
      if (streak) {
        sk.className = 'dk-streak' + (streak.lost && streak.was >= 3 ? ' broke' : '');
        if (streak.lost) sk.innerHTML = streak.was >= 3 ? 'Serie gerissen: <s>' + streak.was + ' Runden nicht Letzter</s>' : '';
        else sk.textContent = streak.n >= 2 ? streak.n + ' Runden nicht Letzter' : streak.best >= 2 ? 'Bester: ' + streak.best + ' Runden nicht Letzter' : '';
        sk.hidden = !sk.textContent;
      }
    }
    overFit(v, o);
    if (firstOpen) {
      o.classList.add('open');
      clearTimeout(overTimer);
      overTimer = setTimeout(function () { o.classList.add('shown'); }, 400);
    }
  }
  /* Der Chip des Letzten bleibt über dem Blatt sichtbar (13.7, wie Durak 5.5): quer kommt das Blatt von links, wenn er
   * rechts sitzt; hochkant endet es unter seinem Chip (mindestens 45 % hoch, die Liste scrollt) – reicht das nicht
   * (Seiten-Chip unten), wird das Blatt auf seiner Seite schmaler. Gemessen über L(), einmal je Lage. */
  function overFit(v, o) {
    var lc = v.loser != null && v.loser !== v.you ? chips[v.loser] : null, G = lc && lc.parentNode ? L().chip[v.loser] : null;
    var IW = window.innerWidth, IH = window.innerHeight, fk = (G ? v.loser : -1) + ':' + IW + 'x' + IH + ':' + layGen;
    if (o._fk === fk) return;
    o._fk = fk;
    var ob = o.querySelector('.tt-obox'), lft = false, mh = '', sd = '', m = '';
    if (G) {
      var cr = G.box;
      if (K.isWide()) lft = cr.x + cr.w > IW - 300 - 6;
      else if (cr.y + cr.h > IH * 0.22) {
        var room = Math.round(IH - cr.y - cr.h - 10), fl = Math.round(IH * 0.45);
        mh = 'min(62%, 520px, ' + Math.max(fl, room) + 'px)';
        if (room < fl && G.side) { sd = G.left ? 'sl' : 'sr'; m = Math.round(G.left ? cr.x + cr.w + 6 : IW - cr.x + 6) + 'px'; }
      }
    }
    o.classList.toggle('lft', lft);
    o.classList.toggle('sl', sd === 'sl');
    o.classList.toggle('sr', sd === 'sr');
    if (ob.style.maxHeight !== mh) ob.style.maxHeight = mh;
    if (m) o.style.setProperty('--ob-m', m); else o.style.removeProperty('--ob-m');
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
    var bx = $('ttReady'), key = v.players.map(function (p, s) { return (s === me ? mine : arr[s]) ? 1 : 0; }).join('') + ':' + v.players.map(function (p) { return p.name; }).join(',');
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
    var b = $('ttRematch'), t = $('ttAgainTxt'), cls = 'btn dk-again' + (cd >= 0 ? ' go' : mine ? ' sec on' : ''), txt;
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
    $('ttNow').hidden = !(cur.isHost && mine && cd < 0 && others);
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
    if (on && !J.reduced()) J.kick(J.body($('ttRematch')), { s: -2 }, 'lift');
  }

  /* ---------- Geisterhand (5.6, 13.8): zeigt die erste Geste vor, höchstens 2× je Hinweis ---------- */
  var ghostKey = '';
  function ghostPlan() {
    var v = view();
    if (!v || !K.ghost || !K.help() || v.phase !== 'play' || v.turn !== v.you) return;
    var key = cur.code + ':' + v.seq;
    if (ghostKey === key) return;
    ghostKey = key;
    setTimeout(function () { ghostCheck(key); }, 1400);
  }
  function ghostCheck(key) {
    var v = view();
    if (!v || !active || cur.code + ':' + v.seq !== key || ov || pend || sel || endRun || od || (lupe && lupe.open) || !screenOn() || !visible()) return;
    var my = v.my, d = disp(), P = d.S.P[v.you], k = '', a = null, b = null, card = null;
    if (!my) return;
    /* Ziel als Rechteck: Tischplatz (nur das echte Ziel, 13.2) bzw. Mini-Karte des Gegners */
    var tRect = function (t, c) {
      if (t === 'T') { var pk = tableTarget(c, d.S.table); return pk ? pileRect(pk, '') : null; }
      var G = L().chip[t];
      return G ? { x: G.mini.x, y: G.mini.y, w: G.mini.w, h: G.mini.h, r: 4 } : null;
    };
    if (my.step === 'place' && my.placeTargets && my.placeTargets.length && !learned('place')) {
      /* erste Wahl: die Geisterhand schiebt eine Kopie aus dem Aufdeck-Feld aufs Ziel – mit Gegner-Ziel auf dessen
       * Mini-Karte („Eins höher: ab zum Gegner“), sonst auf den Tischplatz */
      var opp = my.placeTargets.filter(function (t) { return t !== 'T'; }), t1 = opp.length ? opp[0] : 'T';
      var sn = $('ttSlotC').firstChild, to = tRect(t1, my.flip);
      if (sn && to) { k = opp.length ? 'opp' : 'place'; card = { node: sn, r: flatRect(sn), to: to }; a = center(card.r); b = center(to); }
    } else if (my.step === 'own' && my.upTargets && my.upTargets.length && !learned('up')) {
      /* „Deine offene Karte passt!“: die Geisterhand zieht sie aufs Ziel */
      var un = $('ttUTop').firstChild, ts = my.upTargets, t2 = ts.indexOf('T') >= 0 ? 'T' : ts[0], to2 = tRect(t2, my.upCard);
      if (un && to2) { k = 'up'; card = { node: un, r: flatRect(un), to: to2 }; a = center(card.r); b = center(to2); }
    }
    else if (my.step === 'own' && my.canFlip && P.down === 0 && P.up > 0 && !learned('rcy')) { k = 'rcy'; a = center(L().down); }
    else if (my.step === 'own' && my.canFlip && !learned('flip')) { k = 'flip'; a = center(L().down); }
    if (!k || !a) return;
    var n = +(tips['tt-g-' + k] || 0);
    if (n >= 2) return;
    tips['tt-g-' + k] = n + 1;
    K.lsSet('karma.tips', JSON.stringify(tips));
    K.ghost(a, b, 2, card);
  }

  /* ---------- Lupe (7 Rang 11, 13.12): langes Drücken auf einen Gegner-Chip oder einen Tischplatz zeigt groß, was dort
   * klein liegt. Der Finger darf weitergleiten (Fingerlupe): Unter ihm wechselt die Lupe zum nächsten Chip bzw. Platz.
   * Loslassen schließt sie; der Klick danach wird verschluckt (kein Legen, keine Blase). Gemessen wird nur über L(). */
  var lupe = null, lupeAte = 0;
  function lupeKey(x, y) {
    var G = L(), k, s;
    for (k in G.pile) if (inRect(x, y, G.pile[k], 5)) return 'T' + k;
    for (s in G.chip) if (chips[s] && chips[s].parentNode && inRect(x, y, G.chip[s].box, 2)) return 'S' + s;
    return null;
  }
  function lupeStart(e) {
    if (!active || !cur || !cur.view || lupe || od || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (cur.view.phase !== 'play' && cur.view.phase !== 'over') return;
    var key = lupeKey(e.clientX, e.clientY);
    if (!key) return;
    var h = { id: e.pointerId, x: e.clientX, y: e.clientY, fx: e.clientX, fy: e.clientY, key: key, open: false, cards: [] };
    lupe = h;
    h.t = setTimeout(function () { if (lupe === h && !od) lupeOpen(h); }, 380);
  }
  function lupeOpen(h) {
    var v = view();
    if (!v) return;
    h.open = true;
    if (K.ghostStop) K.ghostStop();
    if (!J.reduced() && !Hap.ios()) Hap.fire('tick');
    var dim = el('div', 'spot lupe-dim tt-lupe');
    $('fx').appendChild(dim);
    J.tween(J.body(dim, { o: 0 }, { deco: true }), { o: 1 }, { dur: 140 });
    h.dim = dim;
    lupeShow(h, h.key);
  }
  /* Senkrechte Lage der großen Ansicht: nie unter dem Finger. Bevorzugt darüber (Abstand 44 pt), sonst darunter; die
   * Blase steht auf der vom Finger abgewandten Seite. at: feste Oberkante. Gibt {y: Oberkante, by: Blase} zurück. */
  function lupeY(h, ch, at) {
    var H = window.innerHeight, gap = 44, y;
    if (at != null) y = at;
    else {
      y = h.fy - gap - ch;
      if (y < 52) y = Math.min(H - 8 - ch - 40, h.fy + gap);
    }
    y = Math.max(8, y);
    var by = y + ch < h.fy ? y - 22 : y + ch + 24;
    if (by < 30) by = y + ch + 24;
    return { y: y, by: Math.max(30, Math.min(H - 26, by)) };
  }
  /* Fingerabdruck dessen, was die Lupe zeigt: Ändert er sich, während sie offen ist (die anderen spielen weiter), zeigt
   * sie den neuen Stand (lupeSync aus render) – nie eine veraltete Karte oder Zahl */
  function lupeSig(key, S) {
    var i;
    if (key.charAt(0) === 'T') {
      var k = key.slice(1);
      for (i = 0; i < S.table.length; i++) if (keyOf(S.table, i) === k) return (S.table[i].top || '-') + ':' + S.table[i].n;
      return '-';
    }
    var s = +key.slice(1), P = S.P[s];
    return P ? [P.out ? 'o' + P.place : '', P.top, nOf(S, s), P.down === 0 && P.up > 0 ? 'r' : ''].join(':') : '-';
  }
  function lupeSync() {
    var h = lupe;
    if (!h || !h.open || !cur || !cur.view) return;
    /* hat render die Mini-Karte ersetzt, bleibt auch die neue verborgen (sonst läge dieselbe Karte zweimal da) */
    if (h.hid && h.key.charAt(0) === 'S') {
      var c = chips[+h.key.slice(1)], mn = c ? c._m.querySelector('.card') : null;
      if (mn !== h.hid) { h.hid.style.visibility = ''; h.hid = null; if (mn) { mn.style.visibility = 'hidden'; h.hid = mn; } }
    }
    if (lupeSig(h.key, disp().S) === h.sig) return;
    lupeClear(h);
    lupeShow(h, h.key, true);
  }
  /* Blase der Lupe: über dem Dunkel; beim Auffrischen wird nur der Inhalt getauscht (kein neues Aufploppen) */
  function lupeBub(h, x, y, node) {
    var W = window.innerWidth, b = h.bub;
    x = Math.round(Math.max(90, Math.min(W - 90, x)));
    if (b && b.parentNode) {
      clear(b); b.appendChild(node);
      b.style.left = x + 'px'; b.style.top = Math.round(y) + 'px';
      return;
    }
    b = el('div', 'dk-bub tt-lz');
    b.appendChild(node);
    b.style.left = x + 'px'; b.style.top = Math.round(y) + 'px';
    $('fx').appendChild(b);
    h.bub = b;
    var jb = J.body(b, null, { deco: true });
    if (J.reduced()) J.set(jb, { o: 1 }); else { J.set(jb, { s: 0.6, o: 0 }); J.to(jb, { s: 1, o: 1 }, 'lift'); }
  }
  function lupeBubGone(h, fast) {
    var b = h.bub;
    h.bub = null;
    if (!b) return;
    if (fast || !b._jb) drop(b); else J.tween(b._jb, { o: 0 }, { dur: 120 }).then(function () { drop(b); });
  }
  /* „Als Nächstes“: gestrichelte Geisterkarte (Rang und Farbe) am Ende des Fächers – Symbol statt Satz */
  function lupeNext(h, sym, rk, red, to, delay, nx) {
    var g = el('div', 'tt-lnext tt-lz' + (red ? ' red' : '') + (nx ? ' nx' : ''));
    g.appendChild(el('b', null, rk));
    g.appendChild(el('i', null, sym));
    g.style.width = Math.round(to.w) + 'px'; g.style.height = Math.round(to.h) + 'px';
    g.style.setProperty('--w', Math.round(to.w) + 'px');
    $('fx').appendChild(g);
    var b = J.body(g, null, { deco: true });
    J.set(b, { x: to.x, y: to.y + 6, r: to.r || 0, o: 0 });
    J.tween(b, { o: 1, y: to.y }, { dur: 160, delay: J.reduced() ? 0 : delay });
    h.extra.push(g);
  }
  /* Inhalt der Lupe für einen Chip ('S'+Sitz) oder Tischplatz ('T'+Schlüssel). upd: Auffrischen bei offener Lupe –
   * ohne Ton und Hüpfer; beim Tischplatz fliegt nur die neue oberste Karte vom Platz herein. */
  function lupeShow(h, key, upd) {
    var v = view(), d = disp(), S = d.S, layer = $('fx'), W = window.innerWidth, H = window.innerHeight;
    h.key = key;
    h.cards = [];
    h.extra = [];
    h.sig = lupeSig(key, S);
    var cx = W / 2, bub = null, by;
    if (key.charAt(0) === 'T') {
      var k = key.slice(1), p = piles[k], sh = null, i, s = p ? p.getAttribute('data-s') : '';
      for (i = 0; i < S.table.length; i++) if (keyOf(S.table, i) === k) sh = S.table[i];
      var sy = s ? SUIT_SYM[s] : '', red = s === 'H' || s === 'D';
      var cw = Math.round(Math.max(52, Math.min(112, W * 0.29, H * 0.2))), ch = cw * 1.4;
      if (!sh || !sh.top) {
        /* noch zu: eine gestrichelte 2 dieser Farbe, dazu „noch zu“ */
        var Y0 = lupeY(h, ch);
        lupeNext(h, sy, '2', red, { x: cx - cw / 2, y: Y0.y, w: cw, h: ch, r: 0 }, 0);
        bub = el('span', null, sy + ' noch zu');
        by = Y0.by;
      } else {
        /* Der Stapel ist eine Reihe 2 … oberste Karte derselben Farbe: die letzten (bis 7) als Fächer, die oberste vorn,
         * rechts daneben gestrichelt die nächste Karte (fehlt bei „voll“) */
        var vt = null, tr = rank(sh.top), full = tr === 14;
        for (i = 0; i < v.table.length; i++) if (keyOf(v.table, i) === k) vt = v.table[i];
        var ids = vt && vt.cards && vt.cards.length >= sh.n ? vt.cards.slice(0, sh.n) : [sh.top];
        ids = ids.slice(full ? -7 : -6);
        var n = ids.length, m = n + (full ? 0 : 1), mid = (m - 1) / 2;
        var gap = m > 1 ? Math.min(cw * 0.56, (W - 28 - cw) / (m - 1)) : 0, from = pileRect(k, sh.top);
        var Y = lupeY(h, ch + mid * mid * 1.6);
        var at = function (j) { var t = j - mid; return { x: cx + t * gap - cw / 2, y: Y.y + t * t * 1.6, w: cw, h: ch, r: t * 2.6 }; };
        ids.forEach(function (id, j) {
          var w = J.card(face(id), cw, null, layer), to = at(j);
          w.classList.add('tt-lz');
          if (upd && j < n - 1) J.set(w._jb, { x: to.x, y: to.y, s: 1, r: to.r });
          else J.fly(w, from, to, { dur: 240, delay: upd ? 0 : j * 18, arc: 12, spin: 0, land: 0.3, keep: true });
          h.cards.push({ w: w, from: from });
        });
        if (!full) lupeNext(h, sy, RANK_TXT[tr + 1] || String(tr + 1), red, at(n), upd ? 120 : n * 18 + 140, true);
        else bub = el('span', null, sy + ' voll');
        by = Y.by;
      }
      if (p && !upd) J.kick(J.body(p), { s: 1 }, 'lift');
    } else {
      var seat = +key.slice(1), c = chips[seat], P = S.P[seat], G = L().chip[seat];
      if (!c || !P || !v.players[seat] || !G) return;
      var nm = short(v.players[seat].name), cnt = nOf(S, seat), open = !!(P.top && !P.out);
      /* Name, Zahl als Plakette, ↻ wenn sein Stapel gleich umdreht – Symbole statt Sätze */
      bub = el('span', 'tt-lbub');
      if (P.out) bub.appendChild(doc.createTextNode(nm + ' · ' + P.place + '. Platz'));
      else {
        bub.appendChild(doc.createTextNode(nm));
        bub.appendChild(el('b', 'tt-lcnt', String(cnt)));
        if (P.down === 0 && P.up > 0) bub.appendChild(el('i', 'tt-lrcy', '↻'));
      }
      /* obere Reihe: unter dem Chip; Seiten-Chip: auf Fingerhöhe, zur Mitte hin (der Finger liegt am Rand) */
      var bw = Math.round(Math.max(56, Math.min(132, W * 0.34, (H - 140) / 1.4 * 0.7))), bh = bw * 1.4;
      var Y2 = G.side ? lupeY(h, bh, Math.max(52, Math.min(H - bh - 48, h.fy - bh / 2))) : lupeY(h, bh, G.box.y + G.box.h + 14);
      if (G.side) cx = G.left ? Math.max(cx, G.box.x + G.box.w + 16 + bw / 2) : Math.min(cx, G.box.x - 16 - bw / 2);
      by = open ? (G.side ? Y2.y + bh + 24 : Y2.by) : G.box.y + G.box.h + 22;
      if (open) {
        var mn = c._m.querySelector('.card'), fr = mn ? flatRect(mn) : G.mini;
        fr = { x: fr.x, y: fr.y, w: fr.w, h: fr.h, r: 4 };
        var to2 = { x: cx - bw / 2, y: Y2.y, w: bw, h: bh, r: -3 };
        var big = J.card(face(P.top), bw, null, layer);
        big.classList.add('tt-lz');
        J.fly(big, fr, to2, { dur: upd ? 200 : 260, land: 0.4, keep: true, spin: 0, arc: 16 });
        if (mn) { mn.style.visibility = 'hidden'; h.hid = mn; }
        h.cards.push({ w: big, from: fr });
      } else cx = G.x;
      if (!J.reduced() && !upd) J.kick(J.body(c._av), { y: -120 }, 'lift');
    }
    if (!upd) Snd.play('flip', 0, { gain: 0.4 });
    if (!bub) { lupeBubGone(h, upd); return; }
    var bx = cx, byy = Math.max(30, Math.min(H - 26, by));
    if (upd && h.bub) { lupeBub(h, bx, byy, bub); return; }
    J.later(h.cards.length ? 160 : 0, function () {
      if (lupe !== h || !h.open || h.key !== key) return;
      lupeBub(h, bx, byy, bub);
    });
  }
  /* Auffrischen: alter Inhalt sofort weg (die Blase bleibt und bekommt neuen Inhalt) */
  function lupeClear(h) {
    (h.cards || []).forEach(function (c) { drop(c.w); });
    (h.extra || []).forEach(drop);
    h.cards = []; h.extra = [];
    if (h.hid) { h.hid.style.visibility = ''; h.hid = null; }
  }
  /* Inhalt zurück an seinen Platz (beim Weitergleiten schneller) */
  function lupeBack(h, fast) {
    var list = h.cards || [], hid = h.hid;
    h.cards = []; h.hid = null;
    list.forEach(function (c, k) {
      J.fly(c.w, null, c.from, { dur: fast ? 130 : 180, delay: fast ? 0 : (list.length - 1 - k) * 10, arc: 0, spin: 0, land: 0 }).then(function () {
        if (k === 0 && hid) hid.style.visibility = '';
      });
    });
    if (!list.length && hid) hid.style.visibility = '';
    (h.extra || []).forEach(function (g) { if (g._jb) J.tween(g._jb, { o: 0 }, { dur: 100 }).then(function () { drop(g); }); else drop(g); });
    h.extra = [];
    lupeBubGone(h, false);
  }
  function lupeEnd(e) {
    var h = lupe;
    if (!h || (e && e.pointerId !== h.id)) return;
    lupe = null;
    clearTimeout(h.t);
    if (!h.open) return;
    lupeAte = Date.now();
    h.open = false;
    lupeBack(h, false);
    var dim = h.dim;
    if (dim && dim._jb) J.tween(dim._jb, { o: 0 }, { dur: 160 }).then(function () { drop(dim); });
  }
  /* Neue Runde, Verlassen: sofort weg (reset leert #fx ohnehin) */
  function lupeKill() {
    var h = lupe;
    if (!h) return;
    lupe = null;
    clearTimeout(h.t);
    lupeClear(h);
    if (h.dim) drop(h.dim);
    lupeBubGone(h, true);
  }
  doc.addEventListener('pointermove', function (e) {
    var h = lupe;
    if (!h || e.pointerId !== h.id) return;
    if (!h.open) {
      var dx = e.clientX - h.x, dy = e.clientY - h.y;
      if (dx * dx + dy * dy > 100) { clearTimeout(h.t); lupe = null; }
      return;
    }
    var key = lupeKey(e.clientX, e.clientY);
    if (key && key !== h.key) { h.fx = e.clientX; h.fy = e.clientY; lupeBack(h, true); lupeShow(h, key); Hap.fire('tick'); }
  });
  doc.addEventListener('pointerup', lupeEnd);
  doc.addEventListener('pointercancel', lupeEnd);
  $('ttMid').addEventListener('pointerdown', lupeStart);
  $('ttTop').addEventListener('pointerdown', lupeStart);
  $('ttL').addEventListener('pointerdown', lupeStart);
  $('ttR').addEventListener('pointerdown', lupeStart);
  /* iPhone: langes Drücken soll kein Kontextmenü und keine Textauswahl öffnen */
  ['ttMid', 'ttTop', 'ttL', 'ttR'].forEach(function (id) { $(id).addEventListener('contextmenu', function (e) { e.preventDefault(); }); });

  /* ---------- Ereignisse der Bedienung ---------- */
  $('ttDown').addEventListener('pointerdown', function (e) { if (active) downPress(e); });
  $('ttUp').addEventListener('pointerdown', function (e) { if (active) upPress(e); });
  $('ttSlot').addEventListener('pointerdown', function (e) { if (active) slotPress(e); });
  $('ttRematch').addEventListener('click', againTap);
  $('ttTag').addEventListener('click', awayTap);
  $('ttNow').addEventListener('click', function () { if (overReady()) K.askRematch(); });
  $('ttToLobby').addEventListener('click', function () { if (overReady()) K.session().lobby({ op: 'toLobby' }); });
  $('ttTop').addEventListener('click', chipTap);
  $('ttL').addEventListener('click', chipTap);
  $('ttR').addEventListener('click', chipTap);
  $('ttMid').addEventListener('click', pileTap);
  /* Ein Tipp irgendwo kürzt die Flüge; neben Karte und Zielen hebt er die Wahl auf. Mein eigener Spiel-Tipp (ownTap)
   * beschleunigt nichts: Er beendet über whenSettled höchstens den vorigen Stand (Tippen im Takt, 13.5) – sonst liefe
   * gerade die eigene Aktion (Aufdecken, Umdrehen, Legen) mit vierfachem Tempo. */
  $('tartib').addEventListener('pointerdown', function (e) {
    if ((ov || J.busy() || endRun) && !ownTap(e)) J.hurry(4);
    if (sel && !(e.target.closest && (e.target.closest('#ttUp') || e.target.closest('.tt-pile') || e.target.closest('.ttc')))) unselect();
  }, true);
  /* Ist dieser pointerdown ein eigener Spiel-Tipp? Ich bin dran, und er trifft meinen Stapel, mein Aufdeck-Feld, meine
   * offene Karte oder – während ich wähle – einen Tischplatz bzw. Gegner-Chip. (Auch von app.js gefragt.) */
  function ownTap(e) {
    var t = e && e.target, v = view();
    if (!active || !t || !t.closest || !v || endRun || v.phase !== 'play' || v.turn !== v.you || !v.my) return false;
    if (t.closest('#ttDown') || t.closest('#ttSlot') || t.closest('#ttUp')) return true;
    return (sel || v.my.step === 'place') && !!(t.closest('#ttMid .tt-pile') || t.closest('#tartib .ttc'));
  }

  if (window.ResizeObserver) {
    var roT = 0, ro = new ResizeObserver(function () {
      if (!active || roT) return;
      roT = requestAnimationFrame(function () { roT = 0; resize(); });
    });
    ro.observe($('ttCenter'));
    ro.observe($('ttPiles'));
  }
  function resize() {
    if (!active || !cur || !cur.view) return;
    relayout();
    sizeKey = '';
    var hv = $('ttHover'); hv._lk = -1;
    render();
  }

  /* ---------- Für die Emoji-Reaktionen (emo.js): wo die Plätze sind ---------- */
  function spot(seat) {
    var v = view();
    if (!v || seat == null || seat < 0 || !v.players[seat]) return null;
    if (seat === v.you) {
      var r = rectOf($('ttPiles'));
      if (!r.w) return null;
      return { x: r.x + r.w / 2, y: r.y + r.h * 0.4, r: Math.min(40, r.h / 2), ly: r.y - 16 };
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
    if (seat === v.you) { J.kick(J.body($('ttPiles')), { y: 160 }, 'lift'); return; }
    var c = chips[seat];
    if (c && !J.reduced()) J.kick(J.body(c._av), { r: 120 }, 'wobble');
  }
  function emoBtn() { return $('ttOver').classList.contains('open') ? $('ttOverEmo') : $('ttEmo'); }
  function avoid() { var r = rectOf($('ttMid')); return r.w ? [r] : []; }
  /* Vorschlags-Chips (emo.js K.sugAt): eine Reihe aus drei an einem freien Platz – nie auf Chips und ihren Mini-Karten,
   * Tischplätzen oder meinen Feldern. Hochkant zwischen Mitte und Band, sonst links neben dem Knopf auf dem Band (Vorschläge
   * kommen nie in meinem Zug, das Band ist dann leer); quer rechts neben meinen Feldern; am Rundenende quer neben dem Blatt
   * in der Lücke zwischen Mitte und meinen Feldern, hochkant über dem Blatt, aber nicht auf einem Chip. null: emo.js nimmt
   * seinen Bogen über dem Knopf. Gemessen wird nur hier, einmal je Vorschlag. */
  function sugAt(sheet) {
    var v = view();
    if (!v || !active) return null;
    var G = L(), W = window.innerWidth, wide = K.isWide(), bt = rectOf(emoBtn()), cs = [], i;
    if (!bt.w) return null;
    var by = bt.y + bt.h / 2;
    if (sheet) {
      var B = rectOf($('ttOver').querySelector('.tt-obox'));
      if (!B.w) return null;
      if (wide) cs.push({ x: B.x > W / 2 ? B.x - 96 : B.x + B.w + 96, y: (G.mid.y + G.mid.h + G.down.y) / 2 + 4 });
      else [bt.x + bt.w / 2 + 52, W / 2, W - 92, 92].forEach(function (x) { cs.push({ x: x, y: B.y - 30 }); });
    } else if (wide) {
      var x0 = G.up.x + G.up.w + 12, x1 = bt.x - 8;
      if (x1 - x0 >= 160) cs.push({ x: (x0 + x1) / 2, y: by - 4 });
    } else {
      var y0 = G.mid.y + G.mid.h, y1 = G.band.y;
      if (y1 - y0 >= 60) cs.push({ x: W / 2, y: (y0 + y1) / 2 + 4 });
      cs.push({ x: bt.x - 90, y: by - 6 });
    }
    for (i = 0; i < cs.length; i++) if (rowFree(cs[i], sheet)) return cs[i];
    return null;
  }
  function rowFree(p, sheet) {
    var G = L(), W = window.innerWidth, H = window.innerHeight, r = { x: p.x - 80, y: p.y - 30, w: 160, h: 52 }, s;
    if (r.x < 4 || r.x + r.w > W - 4 || r.y < 40 || r.y + r.h > H - 4) return false;
    var hit = function (b) { return !!(b && b.w && r.x < b.x + b.w && r.x + r.w > b.x && r.y < b.y + b.h && r.y + r.h > b.y); };
    for (s in G.chip) if (chips[s] && chips[s].parentNode && (hit(G.chip[s].box) || hit(G.chip[s].mini))) return false;
    if ((!sheet || K.isWide()) && (hit(G.mid) || hit(G.down) || hit(G.slot) || hit(G.up))) return false;
    return true;
  }

  return {
    owns: owns, apply: apply, leave: leave, render: function () { if (active && cur) render(); }, tick: tick, resize: resize,
    active: function () { return active; }, queueMax: 6, ownTap: ownTap,
    spot: spot, targets: targets, hit: hit, emoBtn: emoBtn, avoid: avoid, sugAt: sugAt
  };
};
