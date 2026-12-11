/* Bots in drei Stärken für KARMA, Durak und Naurang – reine Logik ohne DOM/Netzwerk (Browser und Node → globalThis.KarmaBots).
 *
 *   KarmaBots.action(game, E, s, seat, level) → Aktion für den Regelkern E oder null (dieser Platz tut gerade nichts)
 *     game:  'karma' | 'durak' | 'naurang' (alles andere: der einfache Bot des Regelkerns)
 *     level: 'schwach' | 'mittel' | 'stark' (unbekannt → 'mittel')
 *
 * Stufen:
 *   schwach  der bisherige Bot des Regelkerns (E.botAction), unverändert.
 *   mittel   denkt mit, aber ohne Gedächtnis: rechnet nur mit dem, was gerade offen auf dem Tisch liegt.
 *   stark    wie mittel, dazu Gedächtnis und Kartenzählen: merkt sich, welche Karten ein Gegner offen aufgenommen hat
 *            (KARMA: p.known, Durak: s.known, Naurang: p.took), welche Karten aus dem Spiel sind, und richtet danach
 *            aus, was er legt oder zurückhält. Durak: im Endspiel zu zweit rechnet er Züge voraus. Naurang: bewertet
 *            die Hand nach „lebenden“ Karten (was noch kommen kann), baut um, wenn ein Plan tot ist, und weiß nach dem
 *            Umdrehen der Ablage, welche Karten im Stapel liegen.
 *
 * Fair bleibt es in jeder Stufe: Die Bots lesen fremde Hände, verdeckte Karten und den Stapel nicht aus dem Zustand,
 * sondern nur, was ein Mensch mit sehr gutem Gedächtnis am Tisch auch wüsste.
 *
 * Sicherheit: Jeder Vorschlag wird an einer Kopie des Zustands geprüft. Ist er ungültig oder wirft die Berechnung
 * einen Fehler (z. B. weil sich Regeln geändert haben), spielt der einfache Bot des Regelkerns. Dessen Sicherheitsnetze
 * gegen Endlosschleifen gelten weiter: Dreht sich eine Partie im Kreis, übernimmt er.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KarmaBots = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var LEVELS = ['schwach', 'mittel', 'stark'];
  var DEFAULT = 'mittel';
  function levelOf(x) { return LEVELS.indexOf(x) >= 0 ? x : DEFAULT; }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function count(arr, fn) { var k = 0; for (var i = 0; i < arr.length; i++) if (fn(arr[i])) k++; return k; }
  function without(arr, cards) {
    var a = arr.slice();
    cards.forEach(function (c) { var i = a.indexOf(c); if (i >= 0) a.splice(i, 1); });
    return a;
  }
  /* Karten aus `known`, die wirklich (noch) auf der Hand liegen. */
  function held(known, hand) { return (known || []).filter(function (c, i, a) { return hand.indexOf(c) >= 0 && a.indexOf(c) === i; }); }
  /* Wahrscheinlichkeit, dass unter h zufälligen Karten aus u keine der b „guten“ ist. */
  function noneOf(u, b, h) {
    if (h <= 0) return 1;
    if (b <= 0) return 1;
    if (h > u - b) return 0;
    var p = 1;
    for (var i = 0; i < h; i++) p *= (u - b - i) / (u - i);
    return p;
  }

  /* ======================================================= KARMA ======================================================= */

  /* Handkarten eines Gegners, die jeder gesehen hat: aufgenommene Stapel und die beim Tauschen eingesteckte offene Karte. */
  function kKnown(p) {
    var k = held(p.known, p.hand);
    if (p.swap && p.swap.was && p.hand.indexOf(p.swap.was) >= 0 && k.indexOf(p.swap.was) < 0) k.push(p.swap.was);
    return k;
  }
  /* Wie ungern der Bot eine Karte hergibt: niedrige Karten zuerst, Sonderkarten zuletzt. Anders als der einfache Bot
   * hebt er die 7 als wertvollste Sonderkarte auf (sie passt auf alles UND zwingt den Nächsten unter 7) – in
   * Testpartien der größte einzelne Unterschied. */
  function kOrder(E, c) {
    var r = E.rank(c);
    return r === 2 ? 20 : r === 10 ? 21 : r === 7 ? 21.5 : r === 15 ? 22 : r === 16 ? 23 : r;
  }
  var K_BLOCK = 6;   // so viel „Kartenwert“ ist es wert, wenn der Nächste sicher aufnehmen muss
  /* Muss der Nächste auf `top` sicher aufnehmen? Mittel: nur, wenn seine offenen Tischkarten das zeigen. Stark: auch,
   * wenn der Bot seine ganze Hand kennt (aufgenommene Karten gemerkt). */
  function kBlocked(E, c, nx, top, strong) {
    if (!top) return false;
    var p = c.players[nx], z = E.zoneOf(p);
    if (z === 'up') return !p.up.some(function (x) { return x && E.canPlayOn(x, top); });
    if (z !== 'hand' || !strong) return false;
    var known = kKnown(p);
    return known.length === p.hand.length && !known.some(function (x) { return E.canPlayOn(x, top); });
  }
  function karma(E, s, seat, strong) {
    var p = s.players[seat];
    if (s.phase === 'swap') {
      // stark: die beste Karte offen auf den Tisch – mit der 7 als Sonderkarte gerechnet
      if (p.ready || !strong) return undefined;
      var hi = null, lo = -1;
      p.hand.forEach(function (c) { if (hi === null || kOrder(E, c) > kOrder(E, hi)) hi = c; });
      p.up.forEach(function (c, i) { if (c && (lo < 0 || kOrder(E, c) < kOrder(E, p.up[lo]))) lo = i; });
      return hi !== null && lo >= 0 && kOrder(E, hi) > kOrder(E, p.up[lo]) ? { t: 'ready', swap: { hand: hi, up: lo } } : { t: 'ready' };
    }
    if (s.phase !== 'play') return undefined;
    var o = E.options(s, seat);
    if (!o) return null;
    if (s.ev && s.ev.repeat) return undefined;            // Stellung wiederholt sich: der einfache Bot würfelt die Schleife auf
    if (o.zone === 'down') return undefined;              // blind aufdecken: nichts zu überlegen
    if (!o.playable.length) return { t: 'pickup' };
    var by = {}, ranks = [];
    o.playable.forEach(function (c) { var r = E.rank(c); if (!by[r]) { by[r] = []; ranks.push(r); } by[r].push(c); });
    var best = null, bestScore = -1e9;
    ranks.forEach(function (r) {
      var v = kOrder(E, by[r][0]);
      // mehrere gleiche nur aus der Hand und nie bei Sonderkarten
      var a = { t: 'play', cards: v < 20 && o.zone === 'hand' ? by[r].slice() : [by[r][0]] }, c = clone(s);
      c.rep = {};
      if (!E.applyAction(c, seat, a).ok) return;
      var score = -v;
      if (E.zoneOf(c.players[seat]) === null) score += 1000;
      else if (c.phase === 'play' && c.turn !== seat && kBlocked(E, c, c.turn, E.topCard(c), strong)) score += K_BLOCK;
      if (score > bestScore) { bestScore = score; best = a; }
    });
    return best || undefined;
  }

  /* ======================================================= Durak ======================================================= */

  var D_TRUMP = 9;
  /* Gewichte, in Testpartien gegen den einfachen Bot abgestimmt (je 1.000–2.000 Partien zu zweit und zu viert). */
  var DP = { lt: 8, et: -3, lb: 8, eb: -3, wThr: 2, wAtk: 0.3, aL: 5, aLK: 0.3, tB: -4, tC: 0.5, tQ: 0.6, bB: 2, bR: 0.4, m2: 0.6 };
  function dVal(E, s, c) { return E.rank(c) + (E.suit(c) === s.trump ? D_TRUMP : 0); }
  function dAvg(s) { return (s.deck === 52 ? 8 : 10) + D_TRUMP / 4; }
  function dKnown(s, q) { return held(s.known && s.known[q], s.players[q].hand); }
  /* Karten, die der Bot nicht sieht (fremde Hände und Stapel). Stark: ohne Abwurf und ohne gemerkte Karten. */
  function dPool(E, s, seat, strong) {
    var gone = {};
    function rm(c) { if (c) gone[c] = true; }
    s.players[seat].hand.forEach(rm);
    s.table.forEach(function (x) { rm(x.a); rm(x.d); });
    if (s.stock.length) rm(s.trumpCard);                  // liegt offen unter dem Stapel
    if (strong) {
      s.discard.forEach(rm);
      s.players.forEach(function (p, i) { if (i !== seat) dKnown(s, i).forEach(rm); });
    }
    return E.fullDeck(s.deck).filter(function (c) { return !gone[c]; });
  }
  /* Wie wahrscheinlich kann `def` die Karte `a` nicht schlagen? */
  function dFail(E, s, def, a, pool, strong) {
    var h = s.players[def].hand, known = strong ? dKnown(s, def) : [];
    if (known.some(function (c) { return E.beats(s.trump, c, a); })) return 0;
    return noneOf(pool.length, count(pool, function (c) { return E.beats(s.trump, c, a); }), h.length - known.length);
  }
  /* Billigste Art, alle offenen Karten zu schlagen: [{card, on}] oder null. Neue Werte auf dem Tisch kosten etwas
   * extra, weil die Angreifer sie nachlegen dürfen. */
  function dPlan(E, s, hand) {
    var open = s.table.filter(function (x) { return !x.d; }).map(function (x) { return x.a; });
    var onTable = {}, best = null, bestCost = 1e9, cur = [];
    s.table.forEach(function (x) { onTable[E.rank(x.a)] = true; if (x.d) onTable[E.rank(x.d)] = true; });
    open.sort(function (x, y) { return dVal(E, s, y) - dVal(E, s, x); });
    (function rec(i, left, cost) {
      if (cost >= bestCost) return;
      if (i === open.length) { bestCost = cost; best = cur.slice(); return; }
      for (var j = 0; j < left.length; j++) {
        var c = left[j];
        if (!E.beats(s.trump, c, open[i])) continue;
        cur.push({ card: c, on: open[i] });
        rec(i + 1, left.slice(0, j).concat(left.slice(j + 1)), cost + dVal(E, s, c) + (onTable[E.rank(c)] ? 0 : 1));
        cur.pop();
      }
    })(0, hand, 0);
    return best;
  }
  /* Endspiel zu zweit bei leerem Stapel: Alle Karten sind bekannt (was nicht bei mir, im Abwurf oder auf dem Tisch
   * liegt, hat der Gegner). Dann wird vorausgerechnet (Alpha-Beta bis zu einer Tiefe und Knotenzahl). */
  function dSearch(E, s, seat) {
    var opp = -1, i;
    for (i = 0; i < s.players.length; i++) if (i !== seat && !E.isOut(s, i)) opp = i;
    if (opp < 0) return undefined;
    var nodes = 0, LIMIT = 1500, cut = false;
    function value(x) {
      if (x.phase !== 'play') return x.draw ? 0 : x.loser === seat ? -1000 : 1000;
      return 10 * (x.players[opp].hand.length - x.players[seat].hand.length);
    }
    function order(x, acts) {
      function cost(a) {
        if (a.t === 'take') return 90;
        if (a.t === 'done') return 40;
        var cs = a.cards || [a.card], v = 0;
        cs.forEach(function (c) { v += dVal(E, x, c); });
        return v / cs.length - cs.length;
      }
      return acts.map(function (a) { return { a: a, c: cost(a) }; }).sort(function (p, q) { return p.c - q.c; }).map(function (p) { return p.a; });
    }
    function rec(x, depth, alpha, beta) {
      if (x.phase !== 'play' || depth === 0) return value(x);
      var cl = E.clockSeats(x);
      if (!cl.length) return value(x);
      var actor = cl[0], acts = order(x, E.legalActions(x, actor)), best = actor === seat ? -1e9 : 1e9;
      for (var k = 0; k < acts.length; k++) {
        if (++nodes > LIMIT) { cut = true; break; }
        var c = clone(x);
        if (!E.applyAction(c, actor, acts[k]).ok) continue;
        var v = rec(c, depth - 1, alpha, beta);
        if (actor === seat) { if (v > best) best = v; if (best > alpha) alpha = best; }
        else { if (v < best) best = v; if (best < beta) beta = best; }
        if (alpha >= beta) break;
      }
      return Math.abs(best) === 1e9 ? value(x) : best;
    }
    var acts = order(s, E.legalActions(s, seat)), pick = null, top = -1e9;
    for (i = 0; i < acts.length; i++) {
      var c = clone(s);
      if (!E.applyAction(c, seat, acts[i]).ok) continue;
      var v = rec(c, 9, top, 1e9);
      if (cut) return undefined;
      if (v > top) { top = v; pick = acts[i]; }
    }
    return pick || undefined;
  }
  function durak(E, s, seat, strong) {
    if (s.phase !== 'play' || E.isOut(s, seat)) return null;
    var n = s.players.length, active = 0, i;
    for (i = 0; i < n; i++) if (!E.isOut(s, i)) active++;
    if (active >= 3 && (s.stall || 0) >= 3 * n) return undefined;   // Sicherheitsnetz des Regelkerns
    var cl = E.clockSeats(s), inClock = cl.indexOf(seat) >= 0;
    var p = s.players[seat], o = E.options(s, seat), late = !s.stock.length, D = dAvg(s);
    var def = s.defender, dh = s.players[def].hand.length;
    function val(c) { return dVal(E, s, c); }
    function isTrump(c) { return E.suit(c) === s.trump; }
    function lowest(cards) { var b = null; cards.forEach(function (c) { if (b === null || val(c) < val(b)) b = c; }); return b; }

    if (strong && late && active === 2 && inClock) {
      var total = 0;
      s.players.forEach(function (q) { total += q.hand.length; });
      if (total <= 12) { var sa = dSearch(E, s, seat); if (sa) return sa; }
    }
    var pool = dPool(E, s, seat, strong);

    /* ---- Eröffnen ---- */
    if (o.canAttack) {
      var groups = {}, rs = [], cands = [];
      p.hand.forEach(function (c) { var r = E.rank(c); if (!groups[r]) { groups[r] = []; rs.push(r); } groups[r].push(c); });
      rs.forEach(function (r) {
        var g = groups[r].slice().sort(function (x, y) { return val(x) - val(y); });
        var plain = g.filter(function (c) { return !isTrump(c); });
        cands.push([g[0]]);
        if (plain.length >= 2) cands.push(plain.slice(0, o.maxAttack));
        if (late && g.length > plain.length && g.length >= 2) cands.push(g.slice(0, o.maxAttack));
      });
      var best = null, bestScore = -1e9;
      cands.forEach(function (cs) {
        var score = 0, k = cs.length;
        cs.forEach(function (c) { score += late ? DP.aL - val(c) * DP.aLK : D - val(c); });
        if (late && dh <= 2 && !strong) score += val(cs[0]) * DP.m2 - (k > 1 ? 2 : 0);   // mittel: einem fast Fertigen Schweres vorlegen
        if (strong) {
          var beatAll = 1;
          cs.forEach(function (c) { beatAll *= 1 - dFail(E, s, def, c, pool, true); });
          var w = (late ? 7 : 2.5) * (active === 2 ? 1.5 : 1) * (late && dh <= 2 ? 2 : 1);
          score += DP.wAtk * w * (1 - beatAll) * Math.sqrt(k);
        }
        if (score > bestScore) { bestScore = score; best = cs; }
      });
      return best ? { t: 'attack', cards: best } : undefined;
    }

    /* ---- Verteidigen ---- */
    if (seat === s.defender) {
      if (s.taking || !E.unbeaten(s)) return null;
      var plan = dPlan(E, s, p.hand);
      if (o.canTransfer.length && (s.stall || 0) < 3 * n) {
        var tc = lowest(o.canTransfer);
        // Mit Trumpf nur schieben, wenn sonst aufgenommen werden müsste und der Trumpf klein ist (oder das Spiel fast vorbei)
        if (!isTrump(tc) || (!plan && (late || E.rank(tc) <= (s.deck === 52 ? 6 : 8)))) return { t: 'transfer', card: tc };
      }
      if (!plan) return { t: 'take' };
      var tableCards = [];
      s.table.forEach(function (x) { tableCards.push(x.a); if (x.d) tableCards.push(x.d); });
      var vBeat = DP.bB, vTake = DP.tB - DP.tC * tableCards.length;
      if (late || s.stock.length <= active) {
        vBeat = 0; vTake = -1;                             // am Ende zählt nur noch, Karten loszuwerden
      } else {
        plan.forEach(function (x) { vBeat += D - val(x.card); });
        tableCards.forEach(function (c) { vTake += (val(c) - D) * DP.tQ; });
        // Wer schlägt, lädt zum Nachlegen ein: je mehr Platz auf dem Tisch, desto teurer kann es noch werden
        vBeat -= DP.bR * Math.max(0, Math.min(E.cap(s) - s.table.length, p.hand.length - plan.length));
      }
      if (vTake > vBeat) return { t: 'take' };
      var step = plan[0];
      plan.forEach(function (x) { if (val(x.card) < val(step.card)) step = x; });
      return { t: 'beat', card: step.card, on: step.on };
    }

    /* ---- Nachlegen ---- */
    /* Mitangreifen (joinIn): auch wer nicht auf der Uhr steht, legt sofort dazu, solange der Verteidiger noch antwortet */
    var early = !inClock && !!s.joinIn && s.table.length > 0 && E.unbeaten(s) > 0 && !s.taking;
    if (!inClock && !early) return null;
    if (o.canThrow) {
      var roomN = E.room(s), scored = [];
      o.throwable.forEach(function (c) {
        var sc;
        if (s.taking) {
          // der Verteidiger nimmt ohnehin: Ballast mitgeben, Gutes behalten
          sc = late ? DP.lt - val(c) * 0.2 - (isTrump(c) && p.hand.length > 2 ? 6 : 0) : D - val(c) - DP.et;
        } else {
          sc = late ? DP.lb - val(c) * 0.3 - (isTrump(c) && p.hand.length > 2 ? 4 : 0) : D - val(c) - DP.eb;
          if (strong) sc += DP.wThr * (late ? 6 : 2.5) * dFail(E, s, def, c, pool, true);
        }
        if (sc > 0) scored.push({ c: c, sc: sc });
      });
      scored.sort(function (x, y) { return y.sc - x.sc; });
      if (scored.length) {
        var take = s.taking ? scored.slice(0, roomN) : scored.slice(0, 1);
        return { t: 'throw', cards: take.map(function (x) { return x.c; }) };
      }
    }
    return o.canDone ? { t: 'done' } : null;
  }

  /* ====================================================== Naurang ====================================================== */

  var N_SUITS = ['S', 'H', 'D', 'C'];
  var NP = { cap: 8, dead: 5, margin: 0.2, lam: 0.8, midLam: 0.4, pile: 0.35, midTake: 1.5 };
  /* Was der Bot über den Verbleib jeder Karte weiß: wie viel ein „Bild“ (z. B. H7) noch wert ist, darauf zu warten. */
  function nrInfo(E, s, seat, strong) {
    var faces = [], total = {}, mine = {}, w = {}, opp = {}, unknown = {};
    var two = s.decks === 2, extra = {};
    (s.extra || []).forEach(function (f) { extra[f] = true; });
    N_SUITS.forEach(function (su) {
      for (var r = 2; r <= 14; r++) { var f = su + r; faces.push(f); total[f] = two || extra[f] ? 2 : 1; mine[f] = 0; opp[f] = 0; }
    });
    var hand = s.players[seat].hand;
    hand.forEach(function (c) { mine[E.face(c)]++; });
    if (!strong) {
      // mittel: zählt nur, was nicht auf der eigenen Hand liegt
      faces.forEach(function (f) { w[f] = Math.max(0, total[f] - mine[f]) * 0.5; });
      return { faces: faces, w: w, exact: null, stockKnown: false };
    }
    var pile = {}, stock = {}, stockKnown = (s.flips || 0) > 0, oppCards = 0, oppKnown = 0;
    faces.forEach(function (f) { pile[f] = 0; stock[f] = 0; });
    s.pile.forEach(function (c) { pile[E.face(c)]++; });
    if (stockKnown) s.stock.forEach(function (c) { stock[E.face(c)]++; });
    s.players.forEach(function (p, i) {
      if (i === seat) return;
      oppCards += p.hand.length;
      (p.took || []).forEach(function (f) { if (total[f] !== undefined && opp[f] < total[f]) { opp[f]++; oppKnown++; } });
    });
    var exact = null;
    if (stockKnown) {
      // nach dem Umdrehen liegt jede Karte fest: Stapel, Ablage, eigene Hand – der Rest ist bei den Gegnern
      exact = [];
      faces.forEach(function (f) {
        var rest = Math.max(0, total[f] - mine[f] - pile[f] - stock[f]);
        for (var k = 0; k < rest; k++) exact.push(f);
        w[f] = stock[f] + pile[f] * 0.4 + rest * 0.05;
        unknown[f] = 0;
      });
    } else {
      var pStock = s.stock.length / Math.max(1, s.stock.length + oppCards - oppKnown);
      faces.forEach(function (f) {
        unknown[f] = Math.max(0, total[f] - mine[f] - pile[f] - opp[f]);
        w[f] = unknown[f] * pStock + pile[f] * NP.pile + opp[f] * 0.05;
      });
    }
    return { faces: faces, w: w, exact: exact, stockKnown: stockKnown, unknown: unknown, opp: opp };
  }
  function nrMissing(E, s, hand) { return E.missing(hand, s.lens, s.decks, s.extra); }
  /* Wert einer Hand: fehlende Karten zählen am meisten, danach wie viele lebende Karten sie verbessern würden. */
  function nrValue(E, s, hand, info, strong) {
    var m = nrMissing(E, s, hand);
    if (m === 0) return 100;
    var outs = 0, h2 = hand.concat([null]), last = hand.length;
    for (var i = 0; i < info.faces.length; i++) {
      var f = info.faces[i];
      if (info.w[f] <= 0) continue;
      h2[last] = f;
      if (nrMissing(E, s, h2) < m) outs += info.w[f];
    }
    var v = -10 * m + Math.min(outs, NP.cap);
    if (strong && outs < 0.3) v -= NP.dead;                     // toter Plan: lieber umbauen
    return v;
  }
  function nrDist(r1, r2) {
    var a = r1 === 14 ? [1, 14] : [r1], b = r2 === 14 ? [1, 14] : [r2], d = 99;
    a.forEach(function (x) { b.forEach(function (y) { d = Math.min(d, Math.abs(x - y)); }); });
    return d;
  }
  /* Wie gefährlich ist es, dem Nächsten dieses Bild hinzulegen? */
  function nrDanger(E, s, seat, f, info, strong) {
    var n = s.players.length, nx = s.players[(seat + 1) % n], v = 0;
    if (strong && info.exact && n === 2) {
      var dm = nrMissing(E, s, info.exact);
      if (nrMissing(E, s, info.exact.concat([f])) < dm) return dm <= 1 ? 40 : dm === 2 ? 6 : 3;
      return 0;
    }
    (nx.took || []).forEach(function (g) {
      if (g.charAt(0) !== f.charAt(0)) return;
      var d = nrDist(E.rank(f), E.rank(g));
      if (d <= 1) v += 2; else if (d === 2) v += 1;
    });
    return v * (strong ? NP.lam : NP.midLam);
  }
  /* Beste Ablage aus `hand` (ohne das gesperrte Bild): {card, v}. */
  function nrBestDiscard(E, s, seat, hand, lock, info, strong, withDanger) {
    var seen = {}, best = null;
    for (var i = 0; i < hand.length; i++) {
      var f = E.face(hand[i]);
      if (f === lock || seen[f]) continue;
      seen[f] = true;
      var rest = hand.slice(0, i).concat(hand.slice(i + 1));
      var v = nrValue(E, s, rest, info, strong);
      if (withDanger && v < 100) v -= nrDanger(E, s, seat, f, info, strong);
      v -= E.rank(hand[i]) * 0.001;                       // bei Gleichstand die niedrigere Karte
      if (!best || v > best.v) best = { card: hand[i], v: v };
    }
    return best;
  }
  function naurang(E, s, seat, strong) {
    if (s.phase !== 'play' || seat !== s.turn) return null;
    if (s.step === 'finish') return { t: 'finish' };
    if ((s.flips || 0) >= (E.STALL_FLIPS2 || 6)) return undefined;   // Partie dreht sich im Kreis: Sicherheitsnetz des Regelkerns
    var hand = s.players[seat].hand, info = nrInfo(E, s, seat, strong);
    if (s.step === 'discard') {
      var d = nrBestDiscard(E, s, seat, hand, s.taken ? E.face(s.taken) : null, info, strong, true);
      return d ? { t: 'discard', card: d.card } : undefined;
    }
    if (s.step !== 'draw') return undefined;
    var top = s.pile.length ? s.pile[s.pile.length - 1] : null;
    var canDraw = s.stock.length > 0 || s.pile.length > 1;
    if (!top) return canDraw ? { t: 'draw' } : undefined;
    if (!canDraw) return { t: 'take' };
    var m = nrMissing(E, s, hand);
    var takeBest = nrBestDiscard(E, s, seat, hand.concat([top]), E.face(top), info, strong, false);
    if (!takeBest) return { t: 'draw' };
    var helps = nrMissing(E, s, hand.concat([top])) < m;
    var base = nrValue(E, s, hand, info, strong);
    if (!strong) return helps || takeBest.v >= base + NP.midTake ? { t: 'take' } : { t: 'draw' };
    // stark: Was bringt Ziehen? Nach dem Umdrehen kennt er die nächste Karte; liegt der Stapel leer, ist es die
    // unterste der Ablage (sie wird ungemischt umgedreht).
    var next = info.stockKnown && s.stock.length ? s.stock[s.stock.length - 1] : !s.stock.length ? s.pile[0] : null, drawV;
    if (next) {
      drawV = Math.max(base, nrBestDiscard(E, s, seat, hand.concat([next]), null, info, true, false).v);
    } else {
      var sum = 0, cnt = 0;
      info.faces.forEach(function (f) {
        var k = info.unknown[f];
        if (!k) return;
        var v = base;
        if (nrMissing(E, s, hand.concat([f])) < m) v = nrBestDiscard(E, s, seat, hand.concat([f]), null, info, true, false).v;
        sum += k * v; cnt += k;
      });
      drawV = cnt ? sum / cnt : base;
    }
    return takeBest.v > drawV + NP.margin ? { t: 'take' } : { t: 'draw' };
  }

  /* ======================================================= Zugang ====================================================== */

  var BRAINS = { karma: karma, durak: durak, naurang: naurang };
  function action(game, E, s, seat, level) {
    level = levelOf(level);
    var brain = level === 'schwach' ? null : BRAINS[game];
    if (brain) {
      try {
        var a = brain(E, s, seat, level === 'stark');
        if (a === null) return null;
        if (a) { var c = clone(s); if (E.applyAction(c, seat, a).ok) return a; }
      } catch (e) { /* unten: einfacher Bot */ }
    }
    return E.botAction(s, seat);
  }

  return { LEVELS: LEVELS, DEFAULT: DEFAULT, levelOf: levelOf, action: action };
});
