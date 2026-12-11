'use strict';
/* Durak – unabhängige Prüfung des Regelkerns (src/durak.js) gegen die vom Besitzer festgelegten Regeln
 * (Variante mit Schieben / „Perevodnoy“) plus die im Kopf von durak.js festgehaltenen Auslegungen:
 *  - Durchgang endet von selbst, wenn niemand mehr nachlegen kann (Obergrenze, Hand des Verteidigers,
 *    kein Angreifer mit Karten); sonst muss jeder Angreifer mit Karten „fertig“ sagen.
 *  - „fertig“ nur, wenn alles geschlagen ist oder aufgenommen wird; Aufnehmen nur bei offener Angriffskarte.
 *  - Raus ist man sofort mit der letzten Karte bei leerem Stapel; entschieden wird am Ende des Durchgangs.
 *  - startBy 'after': startSeat = Durak der Vorrunde, der Platz danach greift an.
 *
 * Referenzmodell (refIsLegal / refCandidates / refApply) ist aus dem Regeltext geschrieben, NICHT aus dem Code:
 * Es benutzt keine Funktionen des Regelkerns außer createGame (Start) und vergleicht nach jedem Schritt
 * zufälliger Partien Legalität und Folgezustand.
 *
 * Ausführen:  node --test test/durak.test.cjs
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const E = require(path.join(__dirname, '..', 'src', 'durak.js'));

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const people = (n) => Array.from({ length: n }, (_, i) => ({ name: 'P' + i }));
const clone = (x) => JSON.parse(JSON.stringify(x));
const sorted = (a) => a.slice().sort();

/* ---------- unabhängige Kartenlogik ---------- */
const R = (c) => parseInt(c.slice(1), 10);
const S = (c) => c[0];
function deckOf(size) {
  const lo = size === 36 ? 6 : 2, d = [];
  for (const f of 'SHDC') for (let r = lo; r <= 14; r++) d.push(f + r);
  return d;
}
function refBeats(trump, d, a) {
  if (S(d) === S(a)) return R(d) > R(a);
  return S(d) === trump && S(a) !== trump;
}
function refNext(s, from) {
  const n = s.players.length;
  for (let k = 1; k < n; k++) { const c = (from + k) % n; if (!s.finished.includes(c)) return c; }
  return -1;
}

/* Testzustand von Hand bauen. */
function custom(o) {
  const n = o.hands.length;
  const s = E.createGame(people(n), { rng: mulberry32(7), startBy: 'set', startSeat: 0 });
  s.players.forEach((p, i) => { p.hand = o.hands[i].slice(); });
  s.trump = o.trump || 'C';
  s.stock = (o.stock || []).slice();
  s.trumpCard = o.trumpCard || (s.stock.length ? s.stock[0] : s.trump + '14');
  s.discard = (o.discard || []).slice();
  s.finished = (o.finished || []).slice();
  s.attacker = o.attacker === undefined ? 0 : o.attacker;
  s.defender = o.defender === undefined ? refNext(s, s.attacker) : o.defender;
  s.table = (o.table || []).map((x) => ({ a: x.a, d: x.d || null, by: x.by === undefined ? s.attacker : x.by }));
  s.firstBout = !!o.firstBout;
  s.taking = !!o.taking;
  s.joinIn = !!o.joinIn;
  s.done = o.done || {};
  s.winner = s.finished.length ? s.finished[0] : null;
  const cl = E.clockSeats(s);
  s.turn = cl.length ? cl[0] : -1;
  return s;
}
/* Start-ev mit genauen Werten (nicht nur den Schlüsseln): die UI kündigt daraus Deck, Trumpf und Starter an. */
function checkDealEv(g) {
  assert.deepEqual(g.ev, {
    seq: 1, t: 'deal', attacker: g.attacker, defender: g.defender, trump: g.trump, trumpCard: g.trumpCard,
    deck: g.deck, startBy: g.startBy
  }, 'Start-ev');
  assert.equal(g.startSeat, g.attacker, 'startSeat = wer zuerst angreift');
}
function act(s, seat, a) {
  const r = E.applyAction(s, seat, a);
  assert.ok(r.ok, 'Aktion ' + JSON.stringify(a) + ' von ' + seat + ' sollte gehen: ' + r.err);
  return s.ev;
}
function rejects(s, seat, a, why) {
  const before = JSON.stringify(s);
  const r = E.applyAction(s, seat, a);
  assert.equal(r.ok, false, (why || '') + ': ' + JSON.stringify(a) + ' sollte NICHT gehen');
  assert.equal(typeof r.err, 'string');
  assert.equal(JSON.stringify(s), before, 'ungültige Aktion verändert den Zustand nicht');
  return r.err;
}

/* ---------- Referenzmodell ---------- */
function refCap(s) { return s.firstBout ? 5 : 6; }
function refOpen(s) { return s.table.filter((x) => !x.d).length; }
function refIsLegal(s, seat, a) {
  if (s.phase !== 'play' || s.finished.includes(seat)) return false;
  if (!a || typeof a !== 'object') return false;
  const hand = s.players[seat].hand, def = s.defender, tbl = s.table, cap = refCap(s);
  const open = refOpen(s), defHand = s.players[def].hand.length;
  const own = (cs) => Array.isArray(cs) && cs.length > 0 && cs.every((c, i) => typeof c === 'string' && hand.includes(c) && cs.indexOf(c) === i);
  switch (a.t) {
    case 'attack':
      return seat === s.attacker && tbl.length === 0 && own(a.cards) && a.cards.every((c) => R(c) === R(a.cards[0])) &&
        a.cards.length <= cap && a.cards.length <= defHand;
    case 'throw': {
      if (!tbl.length || seat === def || !own(a.cards)) return false;
      if (!(s.joinIn || seat === s.attacker || s.taking || open === 0)) return false;   // ohne „Mitangreifen“ warten die anderen
      const ranks = new Set();
      tbl.forEach((x) => { ranks.add(R(x.a)); if (x.d) ranks.add(R(x.d)); });
      return a.cards.every((c) => ranks.has(R(c))) && tbl.length + a.cards.length <= cap && open + a.cards.length <= defHand;
    }
    case 'beat':
      return seat === def && !s.taking && typeof a.card === 'string' && hand.includes(a.card) &&
        tbl.some((x) => x.a === a.on && !x.d) && refBeats(s.trump, a.card, a.on);
    case 'transfer': {
      if (seat !== def || s.taking || !tbl.length || typeof a.card !== 'string' || !hand.includes(a.card)) return false;
      if (tbl.some((x) => x.d)) return false;
      const r0 = R(tbl[0].a);
      if (tbl.some((x) => R(x.a) !== r0) || R(a.card) !== r0) return false;
      const to = refNext(s, def);
      if (to < 0 || to === def) return false;
      return tbl.length + 1 <= cap && s.players[to].hand.length >= tbl.length + 1;
    }
    case 'take':
      return seat === def && !s.taking && open > 0;
    case 'done':
      return seat !== def && tbl.length > 0 && (open === 0 || s.taking) && hand.length > 0 && !s.done[seat];
    default:
      return false;
  }
}
function powerset(cards) {
  const res = [];
  for (let m = 1; m < (1 << cards.length); m++) res.push(cards.filter((_, i) => m & (1 << i)));
  return res;
}
/* Alle Teilmengen mit 1..max Elementen. */
function upTo(cards, max) {
  const res = [];
  const rec = (start, cur) => {
    for (let i = start; i < cards.length; i++) {
      cur.push(cards[i]); res.push(cur.slice());
      if (cur.length < max) rec(i + 1, cur);
      cur.pop();
    }
  };
  rec(0, []);
  return res;
}
/* Kandidaten im gleichen Format wie legalActions (Angriff je Wert; Nachlegen jede Teilmenge bis 6 Karten aus den
 * Handkarten, deren Wert auf dem Tisch liegt – auch gemischt), gefiltert durch refIsLegal. */
function refLegal(s, seat) {
  if (s.phase !== 'play' || s.finished.includes(seat)) return [];
  const hand = s.players[seat].hand, cand = [];
  const groups = {};
  hand.forEach((c) => { (groups[R(c)] = groups[R(c)] || []).push(c); });
  Object.values(groups).forEach((g) => powerset(g).forEach((sub) => { cand.push({ t: 'attack', cards: sub }); }));
  const onTable = new Set();
  s.table.forEach((x) => { onTable.add(R(x.a)); if (x.d) onTable.add(R(x.d)); });
  upTo(hand.filter((c) => onTable.has(R(c))), 6).forEach((sub) => cand.push({ t: 'throw', cards: sub }));
  hand.forEach((c) => {
    s.table.forEach((x) => cand.push({ t: 'beat', card: c, on: x.a }));
    cand.push({ t: 'transfer', card: c });
  });
  cand.push({ t: 'take' }, { t: 'done' });
  return cand.filter((a) => refIsLegal(s, seat, a));
}
function key(a) {
  if (a.t === 'attack' || a.t === 'throw') return a.t + ':' + sorted(a.cards).join(',');
  if (a.t === 'beat') return 'beat:' + a.card + '>' + a.on;
  if (a.t === 'transfer') return 'transfer:' + a.card;
  return a.t;
}
const keys = (acts) => sorted(acts.map(key));

/* Referenz-Übergang (nur aus dem Regeltext). */
function refApply(s0, seat, a) {
  const s = clone(s0), n = s.players.length, p = s.players[seat];
  const takeOut = (cs) => cs.forEach((c) => p.hand.splice(p.hand.indexOf(c), 1));
  if (a.t === 'attack' || a.t === 'throw') { takeOut(a.cards); a.cards.forEach((c) => s.table.push({ a: c, d: null, by: seat })); s.done = {}; }
  if (a.t === 'beat') { takeOut([a.card]); s.table.find((x) => x.a === a.on).d = a.card; }
  if (a.t === 'transfer') {
    takeOut([a.card]); s.table.push({ a: a.card, d: null, by: seat });
    s.defender = refNext(s, seat); s.attacker = seat; s.done = {};
  }
  if (a.t === 'take') { s.taking = true; s.done = {}; }
  if (a.t === 'done') s.done[seat] = true;
  // Erwartetes ev (nicht Teil des Zustands): wer raus ist, und – wenn der Durchgang endet – wie er endet.
  const exp = { out: [], end: null };
  Object.defineProperty(s, 'exp', { value: exp, enumerable: false });
  const out = (q) => {
    if (!s.stock.length && !s.players[q].hand.length && !s.finished.includes(q)) {
      s.finished.push(q); exp.out.push(q);
      if (s.winner === null) s.winner = q;
    }
  };
  out(seat);
  // Ende des Durchgangs?
  const open = refOpen(s);
  if (s.table.length && (open === 0 || s.taking)) {
    const roomLeft = Math.min(refCap(s) - s.table.length, s.players[s.defender].hand.length - open);
    const waiting = s.players.some((q, i) => i !== s.defender && !s.finished.includes(i) && q.hand.length > 0 && !s.done[i]);
    if (roomLeft <= 0 || !waiting) {
      const cards = [];
      s.table.forEach((x) => { cards.push(x.a); if (x.d) cards.push(x.d); });
      const def = s.defender, att = s.attacker, took = s.taking;
      if (took) s.players[def].hand.push(...cards); else s.discard.push(...cards);
      s.table = []; s.taking = false; s.done = {}; s.firstBout = false;
      const order = [];
      for (let k = 0; k < n; k++) { const c = (att + k) % n; if (c !== def) order.push(c); }
      order.push(def);
      const draws = [];
      for (const q of order) {
        if (s.finished.includes(q)) continue;
        let k = 0;
        while (s.players[q].hand.length < 6 && s.stock.length) { s.players[q].hand.push(s.stock.pop()); k++; }
        if (k) draws.push({ seat: q, n: k });
      }
      order.forEach(out);
      exp.end = { t: took ? 'took' : 'bita', def, pile: cards, n: cards.length, draws };
      const left = s.players.map((_, i) => i).filter((i) => !s.finished.includes(i));
      if (left.length <= 1) {
        s.phase = 'over'; s.loser = left.length ? left[0] : null; s.draw = left.length === 0;
        Object.assign(exp.end, { over: true, loser: s.loser, draw: s.draw });
      } else {
        const na = took ? refNext(s, def) : (s.finished.includes(def) ? refNext(s, def) : def);
        s.attacker = na; s.defender = refNext(s, na);
      }
    }
  }
  return s;
}
function sameState(engine, ref, msg) {
  const pick = (x) => ({
    hands: x.players.map((p) => sorted(p.hand)), table: x.table, stock: x.stock, discard: sorted(x.discard),
    attacker: x.attacker, defender: x.defender, taking: !!x.taking, done: Object.keys(x.done || {}).filter((k) => x.done[k]).sort(),
    finished: x.finished, phase: x.phase, loser: x.phase === 'over' ? x.loser : null, draw: !!x.draw, firstBout: !!x.firstBout,
    winner: x.winner
  });
  assert.deepEqual(pick(engine), pick(ref), msg);
}
/* ev nach einer Aktion gegen die Referenz: Aktionsfelder, out, Rollen und – bei Durchgangsende – t, def, pile
 * (Tischreihenfolge a,d,a,d…), n, draws (Reihenfolge), over/loser/draw. */
function sameEv(ev, ref, seat, a, msg) {
  const e = ref.exp;
  assert.deepEqual(ev.out, e.out, msg + ': ev.out');
  assert.equal(ev.attacker, ref.attacker, msg + ': ev.attacker');
  assert.equal(ev.defender, ref.defender, msg + ': ev.defender');
  assert.equal(ev.seat, seat, msg + ': ev.seat');
  if (a.t === 'attack' || a.t === 'throw') assert.deepEqual(ev.cards, a.cards, msg + ': ev.cards');
  if (a.t === 'beat' || a.t === 'transfer') assert.equal(ev.card, a.card, msg + ': ev.card');
  if (a.t === 'beat') assert.equal(ev.on, a.on, msg + ': ev.on');
  if (!e.end) {
    assert.equal(ev.t, a.t, msg + ': ev.t');
    return;
  }
  assert.equal(ev.t, e.end.t, msg + ': ev.t');
  assert.equal(ev.act, a.t, msg + ': ev.act');
  assert.equal(ev.def, e.end.def, msg + ': ev.def');
  assert.deepEqual(ev.pile, e.end.pile, msg + ': ev.pile');
  assert.equal(ev.n, e.end.n, msg + ': ev.n');
  assert.deepEqual(ev.draws, e.end.draws, msg + ': ev.draws');
  assert.equal(ev.over, e.end.over, msg + ': ev.over');
  assert.equal(ev.loser, e.end.loser, msg + ': ev.loser');
  assert.equal(ev.draw, e.end.draw, msg + ': ev.draw');
}
/* Uhr aus dem Regeltext: kein Angriff → Hauptangreifer; offene Karte und kein Aufnehmen → Verteidiger; sonst alle
 * Angreifer mit Karten, die noch nicht „fertig“ sind, ab dem Hauptangreifer in Sitzreihenfolge. */
function refClock(s) {
  if (s.phase !== 'play') return [];
  if (!s.table.length) return [s.attacker];
  if (refOpen(s) > 0 && !s.taking) return [s.defender];
  const n = s.players.length, res = [];
  for (let k = 0; k < n; k++) {
    const c = (s.attacker + k) % n;
    if (c !== s.defender && !s.finished.includes(c) && s.players[c].hand.length && !s.done[c]) res.push(c);
  }
  return res;
}
/* Ist die Stellung „lebendig“? Es wird auf jemanden gewartet, der auch etwas tun kann. */
function checkInvariants(s, size) {
  const all = [];
  s.players.forEach((p) => all.push(...p.hand));
  s.table.forEach((x) => { all.push(x.a); if (x.d) all.push(x.d); });
  all.push(...s.stock, ...s.discard);
  assert.equal(all.length, size, 'Kartenzahl bleibt gleich');
  assert.equal(new Set(all).size, size, 'keine Karte doppelt');
  assert.deepEqual(sorted(all), sorted(deckOf(size)), 'genau das Deck');
  assert.equal(new Set(s.finished).size, s.finished.length);
  if (s.phase === 'play') {
    s.players.forEach((p, i) => {
      if (!s.stock.length && !p.hand.length) assert.ok(s.finished.includes(i), 'leere Hand bei leerem Stapel = raus');
    });
    assert.ok(!s.finished.includes(s.attacker) || s.table.length, 'Angreifer zu Beginn ist aktiv');
    assert.notEqual(s.attacker, s.defender);
    assert.ok(s.table.length <= refCap(s));
    assert.ok(refOpen(s) <= s.players[s.defender].hand.length, 'unbeantwortet <= Hand des Verteidigers');
    const cl = E.clockSeats(s);
    assert.deepEqual(cl, refClock(s), 'Uhr wie Referenz');
    assert.ok(cl.length > 0, 'es wird auf jemanden gewartet');
    cl.forEach((q) => assert.ok(refLegal(s, q).length > 0, 'Platz ' + q + ' auf der Uhr kann etwas tun'));
    assert.equal(s.turn, cl[0]);
  } else {
    assert.equal(E.clockSeats(s).length, 0);
    const left = s.players.map((_, i) => i).filter((i) => !s.finished.includes(i));
    assert.ok(left.length <= 1);
    if (left.length) { assert.equal(s.loser, left[0]); assert.equal(s.draw, false); } else { assert.equal(s.loser, null); assert.equal(s.draw, true); }
  }
}

/* ======================================================================= */

test('Decks: 36 Karten bis 6 Spieler, 52 ab 7; Wahl 36/52/auto; höchstens 8 Spieler', () => {
  for (let n = 2; n <= 6; n++) assert.equal(E.deckFor(n, 'auto'), 36);
  for (let n = 7; n <= 8; n++) assert.equal(E.deckFor(n, 'auto'), 52);
  assert.equal(E.deckFor(4, 52), 52);
  assert.equal(E.deckFor(6, 36), 36);
  assert.equal(E.deckFor(7, 36), 52, '36 reicht nicht für 7 → 52');
  assert.equal(E.deckFor(3, 'quatsch'), 36);
  assert.equal(E.maxPlayers(36), 6);
  assert.equal(E.maxPlayers(52), 8);
  assert.equal(E.MAX_PLAYERS, 8);
  assert.deepEqual(E.DECK_OPTS, ['auto', 36, 52]);
  assert.equal(E.id, 'durak');
  assert.deepEqual(sorted(E.fullDeck(36)), sorted(deckOf(36)));
  assert.deepEqual(sorted(E.fullDeck(52)), sorted(deckOf(52)));
  assert.throws(() => E.createGame(people(1)));
  assert.throws(() => E.createGame(people(9)));
  for (let n = 2; n <= 8; n++) for (const deck of ['auto', 36, 52]) {
    const g = E.createGame(people(n), { rng: mulberry32(n * 10), deck });
    const size = E.deckFor(n, deck);
    assert.equal(g.deck, size); assert.equal(g.decks, size);
    checkInvariants(g, size);
  }
  // Kartenfunktionen wie bei KARMA
  assert.equal(E.rank('S14'), 14); assert.equal(E.suit('h7'), 'H');
  assert.equal(E.isJoker('H7'), false); assert.equal(E.isRedJoker('H7'), false); assert.equal(E.isBlackJoker('S7'), false);
});

test('Geben: je 6 Karten, Trumpfkarte unten im Stapel (Index 0), Phase sofort „play“', () => {
  for (let n = 2; n <= 8; n++) {
    const g = E.createGame(people(n), { rng: mulberry32(100 + n) });
    const size = E.deckFor(n, 'auto');
    g.players.forEach((p) => { assert.equal(p.hand.length, 6); assert.equal(p.ready, false); });
    assert.equal(g.stock.length, size - 6 * n);
    assert.equal(g.phase, 'play');
    assert.equal(g.seq, 1);
    assert.equal(g.ev.seq, 1); assert.equal(g.ev.t, 'deal');
    assert.equal(g.holdStart, false);
    assert.equal(g.winner, null); assert.equal(g.loser, null); assert.equal(g.draw, false);
    assert.equal(g.firstBout, true);
    assert.deepEqual(g.table, []); assert.deepEqual(g.finished, []);
    if (g.stock.length) {
      assert.equal(g.trumpCard, g.stock[0], 'unterste Karte ist die Trumpfkarte');
      assert.equal(g.trump, E.suit(g.trumpCard));
    }
    assert.equal(g.defender, (g.attacker + 1) % n);
    assert.deepEqual(E.startPlay(g).ok, false, 'keine Tauschphase');
    checkDealEv(g);
    for (const deck of [36, 52]) {
      const h = E.createGame(people(n), { rng: mulberry32(200 + n), deck, startBy: 'set', startSeat: n - 1 });
      checkDealEv(h);
      assert.equal(h.ev.deck, E.deckFor(n, deck), 'ev.deck nennt das tatsächliche Deck');
      assert.deepEqual([h.ev.attacker, h.ev.defender, h.ev.startBy], [n - 1, 0, 'set']);
    }
  }
});

test('6 Spieler mit 36 Karten: Stapel leer, die zuletzt gegebene Karte bestimmt Trumpf und bleibt sichtbar', () => {
  const g = E.createGame(people(6), { rng: mulberry32(66), deck: 36 });
  assert.equal(g.stock.length, 0);
  assert.equal(g.trumpCard, g.players[5].hand[5], 'letzte gegebene Karte');
  assert.equal(g.trump, E.suit(g.trumpCard));
  for (let i = 0; i < 6; i++) assert.equal(E.viewFor(g, i).trumpCard, g.trumpCard);
  // Auch das Start-ev nennt die Trumpfkarte (die UI zeigt sie daraus an), für jeden Platz
  assert.equal(g.ev.t, 'deal');
  assert.equal(g.ev.trumpCard, g.trumpCard);
  assert.equal(g.ev.trump, g.trump);
  for (let i = 0; i < 6; i++) {
    const v = E.viewFor(g, i);
    assert.equal(v.ev.trumpCard, g.trumpCard, 'Platz ' + i + ' sieht die Trumpfkarte im ev');
    assert.equal(v.ev.trump, g.trump);
  }
});

test('Schlagen: höhere Karte gleicher Farbe, Trumpf auf Nicht-Trumpf, Trumpf nur mit höherem Trumpf', () => {
  assert.equal(E.beats('C', 'H8', 'H7'), true);
  assert.equal(E.beats('C', 'H7', 'H8'), false);
  assert.equal(E.beats('C', 'H7', 'H7'), false);
  assert.equal(E.beats('C', 'S14', 'H6'), false, 'fremde Farbe ohne Trumpf');
  assert.equal(E.beats('C', 'C6', 'H14'), true, 'kleinster Trumpf schlägt Ass');
  assert.equal(E.beats('C', 'H14', 'C6'), false, 'Trumpf nur mit Trumpf');
  assert.equal(E.beats('C', 'C7', 'C6'), true);
  assert.equal(E.beats('C', 'C6', 'C7'), false);
  for (const d of deckOf(52)) for (const a of deckOf(52)) assert.equal(E.beats('H', d, a), refBeats('H', d, a));

  const s = custom({ hands: [['H7', 'C6', 'S9'], ['H6', 'H8', 'C7', 'S14', 'D6']], trump: 'C' });
  act(s, 0, { t: 'attack', cards: ['H7'] });
  rejects(s, 1, { t: 'beat', card: 'H6', on: 'H7' }, 'niedriger');
  rejects(s, 1, { t: 'beat', card: 'S14', on: 'H7' }, 'falsche Farbe');
  rejects(s, 1, { t: 'beat', card: 'H8', on: 'H9' }, 'nicht auf dem Tisch');
  assert.deepEqual(sorted(E.viewFor(s, 1).my.canBeat.H8), ['H7']);
  assert.deepEqual(Object.keys(E.viewFor(s, 1).my.canBeat).sort(), ['C7', 'H8']);
  act(s, 1, { t: 'beat', card: 'H8', on: 'H7' });
  rejects(s, 1, { t: 'beat', card: 'C7', on: 'H7' }, 'schon geschlagen');
  rejects(s, 0, { t: 'throw', cards: ['C6'] }, 'Wert 6 liegt nicht auf dem Tisch');
  // Trumpf gegen Trumpf
  const t = custom({ hands: [['C9', 'H6'], ['C8', 'C10', 'D14']], trump: 'C' });
  act(t, 0, { t: 'attack', cards: ['C9'] });
  rejects(t, 1, { t: 'beat', card: 'C8', on: 'C9' }, 'kleinerer Trumpf');
  rejects(t, 1, { t: 'beat', card: 'D14', on: 'C9' }, 'Ass ohne Trumpf');
  act(t, 1, { t: 'beat', card: 'C10', on: 'C9' });
});

test('Obergrenze: im ersten Durchgang höchstens 5 Angriffskarten, danach 6', () => {
  for (const first of [true, false]) {
    const s = custom({
      firstBout: first, trump: 'C',
      hands: [['H6', 'S6', 'D6', 'C6', 'S7', 'D7', 'H9'], ['H7', 'H8', 'H10', 'H11', 'H12', 'H13', 'H14', 'D8']]
    });
    act(s, 0, { t: 'attack', cards: ['H6', 'S6', 'D6', 'C6'] });
    act(s, 1, { t: 'beat', card: 'H7', on: 'H6' });     // jetzt liegt auch eine 7
    act(s, 0, { t: 'throw', cards: ['S7'] });          // 5. Angriffskarte
    assert.equal(E.viewFor(s, 0).cap, first ? 5 : 6);
    if (first) {
      assert.match(rejects(s, 0, { t: 'throw', cards: ['D7'] }, 'erster Durchgang'), /5/);
      assert.equal(E.legalActions(s, 0).filter((a) => a.t === 'throw').length, 0);
      assert.equal(E.viewFor(s, 0).room, 0);
    } else {
      act(s, 0, { t: 'throw', cards: ['D7'] });
      assert.equal(s.table.length, 6);
      assert.equal(E.room(s), 0);
    }
  }
  // auch mehrere Karten auf einmal zählen
  const t = custom({ firstBout: true, hands: [['H6', 'S6', 'D6', 'S7', 'D7'], ['H7', 'H8', 'H10', 'H11', 'H12', 'H13', 'H14']] });
  act(t, 0, { t: 'attack', cards: ['H6', 'S6', 'D6'] });
  act(t, 1, { t: 'beat', card: 'H7', on: 'H6' });
  act(t, 0, { t: 'throw', cards: ['S7', 'D7'] });   // 3 + 2 = 5 geht genau
  assert.equal(t.table.length, 5);
  const u = custom({ firstBout: true, hands: [['H6', 'S6', 'D6', 'C6', 'S7', 'D7'], ['H7', 'H8', 'H10', 'H11', 'H12', 'H13', 'H14']] });
  act(u, 0, { t: 'attack', cards: ['H6', 'S6', 'D6', 'C6'] });
  act(u, 1, { t: 'beat', card: 'H7', on: 'H6' });
  rejects(u, 0, { t: 'throw', cards: ['S7', 'D7'] }, '4 + 2 > 5');
});

test('Unbeantwortete Karten nie mehr als die Hand des Verteidigers (auch beim Aufnehmen: Tischkarten zählen nicht)', () => {
  const s = custom({ hands: [['H6', 'S6', 'D6', 'H9'], ['C7', 'D10']], trump: 'C', stock: ['C14', 'S14', 'D14'] });
  assert.equal(E.viewFor(s, 0).my.maxAttack, 2);
  rejects(s, 0, { t: 'attack', cards: ['H6', 'S6', 'D6'] }, 'Verteidiger hat nur 2 Karten');
  act(s, 0, { t: 'attack', cards: ['H6', 'S6'] });
  rejects(s, 0, { t: 'throw', cards: ['D6'] }, 'schon 2 offen');
  assert.equal(E.room(s), 0);
  // Aufnehmen bei Platz 0: Durchgang endet sofort
  const ev = act(s, 1, { t: 'take' });
  assert.equal(ev.t, 'took'); assert.equal(ev.act, 'take'); assert.equal(ev.def, 1);
  assert.deepEqual(sorted(ev.pile), ['H6', 'S6']);
  assert.deepEqual(sorted(s.players[1].hand), ['C7', 'D10', 'H6', 'S6']);
  assert.equal(s.attacker, 0, 'zu zweit greift nach dem Aufnehmen wieder der andere an');
  assert.equal(s.defender, 1);

  const t = custom({ hands: [['H6', 'S6', 'D6', 'C6'], ['C7', 'D10', 'S12']], trump: 'H', stock: ['H14', 'S14', 'D14'] });
  act(t, 0, { t: 'attack', cards: ['H6'] });
  act(t, 1, { t: 'take' });
  assert.equal(E.room(t), 2, 'Hand 3, 1 offen → noch 2');
  rejects(t, 0, { t: 'throw', cards: ['S6', 'D6', 'C6'] }, '1 + 3 > 3');
  act(t, 0, { t: 'throw', cards: ['S6'] });
  assert.equal(t.phase, 'play'); assert.equal(t.table.length, 2);
  const ev2 = act(t, 0, { t: 'throw', cards: ['D6'] });
  assert.equal(ev2.t, 'took', 'kein Platz mehr → Durchgang endet sofort');
  assert.equal(ev2.act, 'throw'); assert.deepEqual(ev2.cards, ['D6']);
  assert.equal(t.players[1].hand.length, 6);
});

test('Nachlegen durch jeden Nicht-Verteidiger, „fertig“ wird beim Nachlegen zurückgesetzt, Bita, Nachziehreihenfolge', () => {
  const stock = ['C14', 'C13', 'C12', 'S8', 'D8', 'H8', 'S10', 'D10', 'S11', 'D11', 'S12', 'D12'];
  const s = custom({
    trump: 'C', stock, joinIn: true,
    hands: [['H6', 'S9'], ['H7', 'S7', 'D7', 'C10', 'H10', 'H11'], ['S6', 'D9'], ['D6', 'C7']]
  });
  assert.deepEqual(E.clockSeats(s), [0]);
  act(s, 0, { t: 'attack', cards: ['H6'] });
  assert.deepEqual(E.clockSeats(s), [1]);
  act(s, 2, { t: 'throw', cards: ['S6'] });
  act(s, 3, { t: 'throw', cards: ['D6'] });
  assert.match(rejects(s, 1, { t: 'throw', cards: ['H7'] }, 'Verteidiger'), /Verteidiger/);
  rejects(s, 0, { t: 'done' }, 'fertig erst, wenn alles geschlagen ist');
  rejects(s, 2, { t: 'throw', cards: ['D9'] }, '9 liegt nicht');
  act(s, 1, { t: 'beat', card: 'S7', on: 'S6' });
  act(s, 1, { t: 'beat', card: 'H7', on: 'H6' });
  act(s, 1, { t: 'beat', card: 'D7', on: 'D6' });
  assert.deepEqual(E.clockSeats(s), [0, 2, 3]);
  assert.equal(s.turn, 0);
  act(s, 0, { t: 'done' });
  rejects(s, 0, { t: 'done' }, 'schon fertig');
  act(s, 2, { t: 'done' });
  assert.deepEqual(E.clockSeats(s), [3]);
  const ev = act(s, 3, { t: 'throw', cards: ['C7'] });   // 7 liegt (Verteidigung)
  assert.equal(ev.t, 'throw');
  assert.deepEqual(s.done, {}, 'Nachlegen setzt alle fertig-Marken zurück');
  assert.deepEqual(E.clockSeats(s), [1]);
  act(s, 1, { t: 'beat', card: 'C10', on: 'C7' });
  assert.deepEqual(E.clockSeats(s), [0, 2], 'Platz 3 hat keine Karten mehr und muss nicht fertig sagen');
  act(s, 2, { t: 'done' });
  const end = act(s, 0, { t: 'done' });
  assert.equal(end.t, 'bita'); assert.equal(end.act, 'done'); assert.equal(end.seat, 0); assert.equal(end.def, 1);
  assert.equal(end.n, 8);
  assert.deepEqual(sorted(s.discard), sorted(['H6', 'S6', 'D6', 'C7', 'H7', 'S7', 'D7', 'C10']));
  // Nachziehen: Angreifer 0, dann 2, 3 (ohne Verteidiger), Verteidiger 1 zuletzt
  assert.deepEqual(end.draws, [{ seat: 0, n: 5 }, { seat: 2, n: 5 }, { seat: 3, n: 2 }]);
  assert.deepEqual(sorted(s.players[0].hand), sorted(['S9', 'D12', 'S12', 'D11', 'S11', 'D10']));
  assert.deepEqual(sorted(s.players[2].hand), sorted(['D9', 'S10', 'H8', 'D8', 'S8', 'C12']));
  assert.deepEqual(sorted(s.players[3].hand), ['C13', 'C14'], 'die Trumpfkarte kommt zuletzt');
  assert.deepEqual(sorted(s.players[1].hand), ['H10', 'H11'], 'Verteidiger geht leer aus');
  assert.equal(s.stock.length, 0);
  // Bita → Verteidiger greift an
  assert.equal(s.attacker, 1); assert.equal(s.defender, 2);
  assert.equal(end.attacker, 1); assert.equal(end.defender, 2);
  assert.deepEqual(E.clockSeats(s), [1]);
  assert.equal(s.firstBout, false);
});

test('Hauptangreifer darf nach der Eröffnung nachlegen; mehrere Werte in einem Wurf, wenn alle schon liegen', () => {
  const s = custom({ trump: 'C', stock: ['C14', 'C13'], hands: [['H6', 'D6', 'S6', 'S8', 'H7'], ['H8', 'D8', 'D10', 'H12', 'S10', 'S12']] });
  act(s, 0, { t: 'attack', cards: ['H6'] });
  rejects(s, 0, { t: 'attack', cards: ['D6'] }, 'Angriff läuft schon');
  act(s, 0, { t: 'throw', cards: ['D6'] });
  rejects(s, 0, { t: 'throw', cards: ['S6', 'S8'] }, '8 liegt noch nicht');
  act(s, 1, { t: 'beat', card: 'H8', on: 'H6' });
  const ev = act(s, 0, { t: 'throw', cards: ['S6', 'S8'] });
  assert.deepEqual(ev.cards, ['S6', 'S8']);
  assert.equal(s.table.length, 4);
  assert.deepEqual(s.players[0].hand, ['H7'], 'beide Karten des gemischten Wurfs verlassen die Hand');
  assert.deepEqual(s.table.map((x) => x.a), ['H6', 'D6', 'S6', 'S8']);
  assert.deepEqual(sorted(s.players[1].hand), sorted(['D8', 'D10', 'H12', 'S10', 'S12']));
  rejects(s, 0, { t: 'throw', cards: ['H7'] }, '7 liegt nicht');
  // legalActions listet Nachlegen je Wert
  const t = custom({ trump: 'C', stock: ['C14'], hands: [['H6', 'D6', 'S6'], ['H8', 'D8', 'S8', 'D10', 'H12', 'S10']] });
  act(t, 0, { t: 'attack', cards: ['H6'] });
  assert.deepEqual(keys(E.legalActions(t, 0)), ['throw:D6', 'throw:D6,S6', 'throw:S6']);
  // … und auch gemischte Würfe, die applyAction annimmt (7 und 9 liegen schon), bis zur Grenze room()
  const m = custom({ trump: 'C', stock: ['C14'], hands: [['H7', 'H11'], ['H9', 'D8', 'D10'], ['S7', 'S9', 'C7', 'H13']] });
  act(m, 0, { t: 'attack', cards: ['H7'] });
  act(m, 1, { t: 'beat', card: 'H9', on: 'H7' });
  assert.equal(E.room(m), 2, 'Verteidiger hat noch 2 Karten');
  const thr = keys(E.legalActions(m, 2).filter((a) => a.t === 'throw'));
  assert.deepEqual(thr, ['throw:C7', 'throw:C7,S7', 'throw:C7,S9', 'throw:S7', 'throw:S7,S9', 'throw:S9']);
  assert.ok(thr.includes(key({ t: 'throw', cards: ['S7', 'S9'] })));
  const mc = clone(m);
  assert.ok(E.applyAction(mc, 2, { t: 'throw', cards: ['S7', 'S9'] }).ok, 'der gelistete gemischte Wurf geht auch');
  rejects(m, 2, { t: 'throw', cards: ['S7', 'S9', 'C7'] }, 'mehr als room()');
});

test('Schieben: nur ohne geschlagene Karte, gleicher Wert, neuer Verteidiger braucht genug Karten', () => {
  // ohne geschlagene Karte
  const a = custom({ trump: 'C', stock: ['C14'], hands: [['S6', 'D6'], ['S7', 'H6', 'C9', 'D10'], ['H9', 'H10', 'H11', 'H12']] });
  act(a, 0, { t: 'attack', cards: ['S6', 'D6'] });
  assert.deepEqual(E.viewFor(a, 1).my.canTransfer, ['H6']);
  assert.equal(E.viewFor(a, 1).my.transferTo, 2);
  act(a, 1, { t: 'beat', card: 'S7', on: 'S6' });
  assert.deepEqual(E.viewFor(a, 1).my.canTransfer, []);
  rejects(a, 1, { t: 'transfer', card: 'H6' }, 'schon eine Karte geschlagen');

  // falscher Wert / nicht auf der Hand / nicht Verteidiger
  const b = custom({ trump: 'C', stock: ['C14'], hands: [['S6', 'H9'], ['H6', 'D7'], ['H10', 'H11', 'H12']] });
  act(b, 0, { t: 'attack', cards: ['S6'] });
  rejects(b, 1, { t: 'transfer', card: 'D7' }, 'falscher Wert');
  rejects(b, 1, { t: 'transfer', card: 'C6' }, 'nicht auf der Hand');
  rejects(b, 2, { t: 'transfer', card: 'H10' }, 'nicht Verteidiger');

  // neuer Verteidiger braucht >= Angriffskarten nach dem Schieben
  for (const [n2, ok] of [[2, false], [3, true]]) {
    const c = custom({ trump: 'C', stock: ['C14'], hands: [['S6', 'D6'], ['H6', 'D9'], ['H10', 'H11', 'H12'].slice(0, n2)] });
    act(c, 0, { t: 'attack', cards: ['S6', 'D6'] });
    if (ok) {
      const ev = act(c, 1, { t: 'transfer', card: 'H6' });
      assert.deepEqual({ t: ev.t, seat: ev.seat, card: ev.card, from: ev.from, to: ev.to }, { t: 'transfer', seat: 1, card: 'H6', from: 1, to: 2 });
      assert.equal(c.attacker, 1, 'alter Verteidiger wird Hauptangreifer');
      assert.equal(c.defender, 2);
      assert.equal(c.table.length, 3);
      assert.equal(c.table[2].by, 1);
      assert.deepEqual(E.clockSeats(c), [2]);
    } else {
      rejects(c, 1, { t: 'transfer', card: 'H6' }, 'Platz 2 hat nur 2 Karten');
    }
  }

  // nach „nehmen“ kein Schieben mehr
  const d = custom({ trump: 'C', stock: ['C14'], hands: [['S6', 'H9'], ['H6', 'D7'], ['H10', 'H11', 'H12']] });
  act(d, 0, { t: 'attack', cards: ['S6'] });
  act(d, 1, { t: 'take' });
  rejects(d, 1, { t: 'transfer', card: 'H6' }, 'nimmt schon');
});

test('Schieben: Ketten, zurück zum ersten Angreifer, zu zweit hin und her, Ausgeschiedene werden übersprungen', () => {
  const s = custom({
    trump: 'C', stock: ['C14'],
    hands: [['S6', 'C6', 'H9', 'D9'], ['H6', 'H10', 'H11', 'H12', 'H13'], ['D6', 'S10', 'S11']]
  });
  act(s, 0, { t: 'attack', cards: ['S6'] });
  act(s, 1, { t: 'transfer', card: 'H6' });      // → 2 (braucht 2)
  assert.equal(s.defender, 2);
  act(s, 2, { t: 'transfer', card: 'D6' });      // → 0 (braucht 3, hat 3)
  assert.equal(s.defender, 0); assert.equal(s.attacker, 2);
  act(s, 0, { t: 'transfer', card: 'C6' });      // → 1 (braucht 4, hat 4)
  assert.equal(s.defender, 1); assert.equal(s.attacker, 0);
  assert.equal(s.table.length, 4);
  assert.deepEqual(s.table.map((x) => x.by), [0, 1, 2, 0]);

  const two = custom({ trump: 'C', stock: ['C14'], hands: [['S6', 'D6', 'H9'], ['H6', 'C10', 'S11', 'D12']] });
  act(two, 0, { t: 'attack', cards: ['S6'] });
  act(two, 1, { t: 'transfer', card: 'H6' });
  assert.equal(two.defender, 0); assert.equal(two.attacker, 1);
  act(two, 0, { t: 'transfer', card: 'D6' });
  assert.equal(two.defender, 1); assert.equal(two.attacker, 0);
  assert.equal(two.table.length, 3);

  // Platz 2 ist raus → Schieben geht von 1 zu 3
  const out = custom({ trump: 'C', finished: [2], hands: [['S6', 'H9'], ['H6', 'D7'], [], ['H10', 'H11', 'H12']] });
  assert.equal(out.defender, 1);
  act(out, 0, { t: 'attack', cards: ['S6'] });
  const ev = act(out, 1, { t: 'transfer', card: 'H6' });
  assert.equal(ev.to, 3); assert.equal(out.defender, 3);

  // zu zweit: wer seine letzte Karte (bei leerem Stapel) angreift, ist raus – Schieben zu sich selbst gibt es nicht
  const last = custom({ trump: 'C', hands: [['S6'], ['H6', 'D7']] });
  act(last, 0, { t: 'attack', cards: ['S6'] });
  assert.deepEqual(last.finished, [0]);
  rejects(last, 1, { t: 'transfer', card: 'H6' }, 'niemand mehr zum Schieben');
});

test('Aufnehmen: Angreifer dürfen danach noch nachlegen, dann nimmt der Verteidiger alles; der Nächste nach ihm greift an', () => {
  const stock = ['C14', 'S14', 'D14', 'H14', 'S13', 'D13', 'H13', 'S12', 'D12', 'H12'];
  const s = custom({
    trump: 'C', stock,
    hands: [['S6', 'H6', 'D9'], ['S7', 'C11', 'D10', 'H10', 'S8'], ['D6', 'H9', 'C6']]
  });
  act(s, 0, { t: 'attack', cards: ['S6'] });
  rejects(s, 1, { t: 'done' }, 'Verteidiger sagt nicht fertig');
  const tk = act(s, 1, { t: 'take' });
  assert.equal(tk.t, 'take'); assert.equal(tk.seat, 1);
  assert.equal(s.taking, true);
  assert.deepEqual(E.clockSeats(s), [0, 2]);
  rejects(s, 1, { t: 'beat', card: 'S7', on: 'S6' }, 'nimmt schon');
  rejects(s, 1, { t: 'take' }, 'schon gesagt');
  act(s, 0, { t: 'done' });
  act(s, 2, { t: 'throw', cards: ['D6'] });
  assert.deepEqual(s.done, {}, 'fertig zurückgesetzt');
  assert.equal(s.taking, true, 'bleibt beim Aufnehmen');
  assert.deepEqual(E.clockSeats(s), [0, 2]);
  act(s, 0, { t: 'done' });
  const ev = act(s, 2, { t: 'done' });
  assert.equal(ev.t, 'took'); assert.equal(ev.act, 'done'); assert.equal(ev.def, 1);
  assert.deepEqual(ev.pile, ['S6', 'D6']);
  assert.deepEqual(sorted(s.players[1].hand), sorted(['S7', 'C11', 'D10', 'H10', 'S8', 'S6', 'D6']));
  assert.deepEqual(ev.draws, [{ seat: 0, n: 4 }, { seat: 2, n: 4 }]);
  assert.equal(s.attacker, 2, 'nächster nach dem Verteidiger');
  assert.equal(s.defender, 0);
  assert.deepEqual(s.table, []); assert.equal(s.taking, false); assert.deepEqual(s.done, {});
});

test('Raus, Durak, unentschieden; Ausgeschiedene werden übersprungen', () => {
  // a) Angreifer legt die letzte Karte → sofort raus; Verteidiger schlägt → Bita → Verteidiger ist Durak
  const a = custom({ trump: 'C', hands: [['H6'], ['H7', 'S8']] });
  const e1 = act(a, 0, { t: 'attack', cards: ['H6'] });
  assert.deepEqual(e1.out, [0]); assert.deepEqual(a.finished, [0]); assert.equal(a.winner, 0);
  assert.equal(a.phase, 'play', 'entschieden wird erst am Ende des Durchgangs');
  const e2 = act(a, 1, { t: 'beat', card: 'H7', on: 'H6' });
  assert.equal(e2.t, 'bita'); assert.equal(e2.over, true); assert.equal(e2.loser, 1); assert.equal(e2.draw, false);
  assert.equal(a.phase, 'over'); assert.equal(a.loser, 1); assert.equal(a.turn, -1);
  assert.deepEqual(E.clockSeats(a), []);
  rejects(a, 1, { t: 'attack', cards: ['S8'] }, 'vorbei');

  // b) beide gleichzeitig leer → unentschieden
  const b = custom({ trump: 'C', hands: [['H6'], ['H7']] });
  act(b, 0, { t: 'attack', cards: ['H6'] });
  const eb = act(b, 1, { t: 'beat', card: 'H7', on: 'H6' });
  assert.deepEqual(eb.out, [1]);
  assert.equal(b.phase, 'over'); assert.equal(b.draw, true); assert.equal(b.loser, null);
  assert.equal(eb.draw, true); assert.equal(eb.loser, null);
  assert.deepEqual(b.finished, [0, 1]);

  // c) aufnehmen ohne weitere Angreifer → sofort genommen → Durak
  const c = custom({ trump: 'C', hands: [['H6'], ['S7']] });
  act(c, 0, { t: 'attack', cards: ['H6'] });
  const ec = act(c, 1, { t: 'take' });
  assert.equal(ec.t, 'took'); assert.equal(c.loser, 1); assert.equal(c.draw, false);

  // d) drei Spieler: Platz 0 raus, danach Bita → Verteidiger 1 greift 2 an; 1 wird leer, 2 nimmt → Durak 2
  const d = custom({ trump: 'C', hands: [['H6'], ['H7', 'S8'], ['D9', 'D10']] });
  act(d, 0, { t: 'attack', cards: ['H6'] });
  act(d, 1, { t: 'beat', card: 'H7', on: 'H6' });
  assert.deepEqual(E.clockSeats(d), [2], 'Platz 0 ist raus, nur 2 muss fertig sagen');
  const ed = act(d, 2, { t: 'done' });
  assert.equal(ed.t, 'bita'); assert.equal(d.phase, 'play');
  assert.equal(d.attacker, 1); assert.equal(d.defender, 2, 'Platz 0 wird übersprungen');
  act(d, 1, { t: 'attack', cards: ['S8'] });
  assert.deepEqual(d.finished, [0, 1]);
  const ed2 = act(d, 2, { t: 'take' });
  assert.equal(ed2.t, 'took'); assert.equal(d.loser, 2); assert.equal(d.phase, 'over');

  // e) Verteidiger schlägt mit seiner letzten Karte (Stapel leer) → raus → der Nächste nach ihm greift an
  const e = custom({ trump: 'C', finished: [0], attacker: 1, hands: [[], ['H6', 'S9'], ['H7'], ['D9', 'D10']] });
  assert.equal(e.defender, 2);
  act(e, 1, { t: 'attack', cards: ['H6'] });
  const ee = act(e, 2, { t: 'beat', card: 'H7', on: 'H6' });
  assert.equal(ee.t, 'bita', 'Verteidiger ohne Karten: niemand kann mehr nachlegen');
  assert.deepEqual(ee.out, [2]);
  assert.deepEqual(e.finished, [0, 2]);
  assert.equal(e.attacker, 3); assert.equal(e.defender, 1, 'Platz 0 und 2 übersprungen');
  assert.equal(e.winner, 0);

  // f) nach Aufnehmen: Nächster nach dem Verteidiger, Ausgeschiedene übersprungen
  const f = custom({ trump: 'C', finished: [2], attacker: 1, defender: 3, stock: ['C14', 'C13'], hands: [['D11', 'D12'], ['H6', 'S9'], [], ['S7', 'D7']] });
  act(f, 1, { t: 'attack', cards: ['H6'] });
  act(f, 3, { t: 'take' });
  act(f, 0, { t: 'done' });
  act(f, 1, { t: 'done' });
  assert.equal(f.attacker, 0); assert.equal(f.defender, 1);
});

test('Erster Angreifer: trump, random, set, loser, after; ungültiger startSeat → trump', () => {
  let noTrumpSeen = false;
  for (let seed = 1; seed <= 400; seed++) {
    const n = 2 + (seed % 7);
    const g = E.createGame(people(n), { rng: mulberry32(seed) });
    let low = 99, holder = -1;
    g.players.forEach((p, i) => p.hand.forEach((c) => { if (S(c) === g.trump && R(c) < low) { low = R(c); holder = i; } }));
    if (holder >= 0) {
      assert.equal(g.startBy, 'trump'); assert.equal(g.attacker, holder, 'niedrigster Trumpf beginnt');
    } else {
      noTrumpSeen = true;
      assert.equal(g.startBy, 'random', 'niemand hat Trumpf → ausgelost');
    }
    assert.equal(g.startSeat, g.attacker);
    assert.equal(g.defender, (g.attacker + 1) % n);
    assert.equal(g.turn, g.attacker);
  }
  // Fall ohne Trumpf gezielt suchen (zu zweit selten, aber möglich)
  for (let seed = 1; !noTrumpSeen && seed < 20000; seed++) {
    const g = E.createGame(people(2), { rng: mulberry32(seed) });
    if (!g.players.some((p) => p.hand.some((c) => S(c) === g.trump))) {
      noTrumpSeen = true;
      assert.equal(g.startBy, 'random');
    }
  }
  assert.ok(noTrumpSeen, 'Fall „niemand hat Trumpf“ geprüft');

  const seen = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const g = E.createGame(people(4), { rng: mulberry32(seed), startBy: 'random' });
    assert.equal(g.startBy, 'random'); seen.add(g.attacker);
    const h = E.createGame(people(4), { rng: mulberry32(seed), startBy: 'random' });
    assert.deepEqual(h, g, 'deterministisch mit gleichem rng');
  }
  assert.equal(seen.size, 4, 'random trifft alle Plätze');

  const set = E.createGame(people(4), { rng: mulberry32(1), startBy: 'set', startSeat: 2 });
  assert.deepEqual([set.startBy, set.attacker, set.defender, set.startSeat], ['set', 2, 3, 2]);
  const loser = E.createGame(people(4), { rng: mulberry32(1), startBy: 'loser', startSeat: 3 });
  assert.deepEqual([loser.startBy, loser.attacker, loser.defender], ['loser', 3, 0]);
  const aft = E.createGame(people(4), { rng: mulberry32(1), startBy: 'after', startSeat: 3 });
  assert.deepEqual([aft.startBy, aft.attacker, aft.defender, aft.startSeat], ['after', 0, 1, 0]);
  const aft2 = E.createGame(people(5), { rng: mulberry32(1), startBy: 'after', startSeat: 1 });
  assert.deepEqual([aft2.attacker, aft2.defender], [2, 3]);
  for (const bad of [9, -1, 1.5, '1', undefined, null]) {
    for (const by of ['set', 'loser', 'after', undefined, 'quatsch']) {
      const g = E.createGame(people(4), { rng: mulberry32(3), startBy: by, startSeat: bad });
      assert.ok(g.startBy === 'trump' || g.startBy === 'random', by + '/' + bad + ' → trump');
    }
  }
  assert.equal(E.createGame(people(3), { rng: mulberry32(5), startBy: 'trump', startSeat: 1 }).startBy !== 'set', true);
});

test('ev: jede Aktion beschreibt sich vollständig (seq +1, Rollen, out); Durchgangsende im selben ev', () => {
  const s = custom({ trump: 'C', stock: ['C14', 'S14', 'D14', 'H14'], hands: [['H6', 'D6', 'S9'], ['H7', 'D9', 'C8', 'S6'], ['S7', 'D7', 'H12', 'S12']] });
  let seq = s.seq;
  const step = (seat, a) => { const ev = act(s, seat, a); assert.equal(s.seq, ++seq); assert.equal(ev.seq, s.seq); assert.ok(Array.isArray(ev.out)); return ev; };
  let ev = step(0, { t: 'attack', cards: ['H6', 'D6'] });
  assert.deepEqual(ev, { t: 'attack', seat: 0, cards: ['H6', 'D6'], out: [], attacker: 0, defender: 1, seq });
  ev = step(1, { t: 'transfer', card: 'S6' });
  assert.deepEqual(ev, { t: 'transfer', seat: 1, card: 'S6', from: 1, to: 2, out: [], attacker: 1, defender: 2, seq });
  assert.equal(E.applyAction(s, 2, { t: 'transfer', card: 'S7' }).ok, false);
  ev = step(2, { t: 'take' });
  assert.deepEqual(ev, { t: 'take', seat: 2, out: [], attacker: 1, defender: 2, seq });
  ev = step(1, { t: 'done' });
  assert.deepEqual(ev, { t: 'done', seat: 1, out: [], attacker: 1, defender: 2, seq });
  ev = step(0, { t: 'done' });
  assert.equal(ev.t, 'took'); assert.equal(ev.act, 'done'); assert.equal(ev.seat, 0); assert.equal(ev.def, 2);
  assert.deepEqual(ev.pile, ['H6', 'D6', 'S6']); assert.equal(ev.n, 3);
  assert.deepEqual(ev.draws, [{ seat: 1, n: 3 }, { seat: 0, n: 1 }], 'Hauptangreifer (nach Schieben: 1) zieht zuerst');
  assert.equal(ev.attacker, 0); assert.equal(ev.defender, 1);
  assert.equal(ev.over, undefined);
  // Startereignis
  const g = E.createGame(people(3), { rng: mulberry32(9) });
  assert.deepEqual(Object.keys(g.ev).sort(), ['attacker', 'deck', 'defender', 'seq', 'startBy', 't', 'trump', 'trumpCard'].sort());
});

test('clockSeats, autoAction und botAction', () => {
  const s = custom({ trump: 'C', stock: ['C14', 'S14'], hands: [['C6', 'H9', 'S9', 'D12'], ['H10', 'D7', 'S7'], ['S10', 'C9']] });
  assert.deepEqual(E.clockSeats(s), [0]);
  assert.equal(E.autoAction(s, 1), null, 'nicht auf der Uhr');
  assert.deepEqual(E.autoAction(s, 0), { t: 'attack', cards: ['H9'] }, 'niedrigste Nicht-Trumpf-Karte (H9 vor S9 nach Handreihenfolge)');
  const bot = E.botAction(s, 0);
  assert.equal(bot.t, 'attack');
  assert.deepEqual(sorted(bot.cards), ['H9', 'S9'], 'Bot greift mit dem Paar an');
  act(s, 0, { t: 'attack', cards: ['H9'] });
  assert.deepEqual(E.clockSeats(s), [1]);
  assert.deepEqual(E.autoAction(s, 1), { t: 'take' });
  assert.equal(E.autoAction(s, 0), null);
  assert.deepEqual(E.botAction(s, 1), { t: 'beat', card: 'H10', on: 'H9' });
  act(s, 1, { t: 'beat', card: 'H10', on: 'H9' });
  assert.deepEqual(E.clockSeats(s), [0, 2]);
  assert.deepEqual(E.autoAction(s, 2), { t: 'done' });
  assert.deepEqual(E.botAction(s, 2), { t: 'throw', cards: ['S10'] }, 'Bot legt eine niedrige 10 nach');
  assert.deepEqual(E.botAction(s, 1), null, 'Verteidiger hat nichts zu tun');
  // nur Trümpfe: autoAction nimmt den niedrigsten
  const t = custom({ trump: 'C', stock: ['C14'], hands: [['C9', 'C6', 'C12'], ['H10']] });
  assert.deepEqual(E.autoAction(t, 0), { t: 'attack', cards: ['C6'] });
  assert.equal(E.autoAction(t, 0, Math.random).t, 'attack');
  assert.equal(E.botAction(E.createGame(people(2), { rng: mulberry32(2) }), 5), null);
});

test('viewFor: eigene Hand sichtbar, fremde Hände und Stapel nie; Rollen, Grenzen und Möglichkeiten', () => {
  const s = custom({ trump: 'C', stock: ['C14', 'S14', 'D14'], hands: [['H6', 'S6', 'D9'], ['H7', 'S8', 'C10', 'D6'], ['H8', 'S7']] });
  act(s, 0, { t: 'attack', cards: ['H6'] });
  const v = E.viewFor(s, 1);
  assert.equal(v.game, 'durak');
  assert.deepEqual(v.players[1].hand, ['H7', 'S8', 'C10', 'D6']);
  assert.equal(v.players[0].hand, null); assert.equal(v.players[0].n, 2);
  assert.equal(v.players[2].hand, null); assert.equal(v.players[2].n, 2);
  assert.equal(v.stock, 3); assert.equal(v.discard, 0); assert.equal(v.trumpCard, 'C14'); assert.equal(v.trump, 'C');
  assert.deepEqual(v.table, [{ a: 'H6', d: null, by: 0 }]);
  assert.deepEqual([v.attacker, v.defender, v.taking, v.cap, v.room, v.unbeaten], [0, 1, false, 6, 3, 1]);
  assert.deepEqual(v.players.map((p) => p.role), ['attacker', 'defender', 'thrower']);
  assert.deepEqual(v.clock, [1]);
  assert.equal(v.my.role, 'defender');
  assert.deepEqual(v.my.canBeat, { H7: ['H6'], C10: ['H6'] });
  assert.deepEqual(v.my.canTransfer, ['D6']);
  assert.equal(v.my.canTake, true); assert.equal(v.my.canDone, false); assert.equal(v.my.canThrow, false);
  assert.deepEqual(sorted(v.my.playable), ['C10', 'D6', 'H7']);
  const v0 = E.viewFor(s, 0);
  assert.equal(v0.my.canThrow, true); assert.deepEqual(v0.my.playable, ['S6']); assert.equal(v0.my.canAttack, false);
  assert.equal(E.viewFor(s, 2).my.canThrow, false);
  const spect = E.viewFor(s, -1);
  assert.ok(spect.players.every((p) => p.hand === null)); assert.equal(spect.my, null);
  // Geheimnis: keine fremde Karte im JSON (außer Tisch und Trumpfkarte)
  for (let seat = 0; seat < 3; seat++) {
    const txt = JSON.stringify(E.viewFor(s, seat));
    const ids = new Set((txt.match(/"[SHDC]\d{1,2}"/g) || []).map((x) => x.slice(1, -1)));
    const secret = [...s.stock, ...s.players.flatMap((p, i) => (i === seat ? [] : p.hand))];
    const allowed = new Set([s.trumpCard, ...s.table.flatMap((x) => [x.a, x.d]).filter(Boolean)]);
    secret.forEach((c) => assert.ok(!ids.has(c) || allowed.has(c), 'Platz ' + seat + ' sieht ' + c));
  }
});

test('Ungültige Aktionen verändern nie den Zustand', () => {
  const s = custom({ trump: 'C', stock: ['C14', 'S14'], hands: [['H6', 'S6', 'D9', 'H9', 'C7', 'D10', 'S11'], ['H7', 'S8', 'C10', 'D6'], ['H8', 'S7']] });
  const bad = [
    [0, null], [0, {}], [0, { t: 'quatsch' }], [0, 'attack'], [9, { t: 'take' }], [-1, { t: 'take' }], ['0', { t: 'attack', cards: ['H6'] }],
    [1, { t: 'attack', cards: ['H7'] }], [0, { t: 'attack', cards: ['C14'] }], [0, { t: 'attack', cards: ['H6', 'D9'] }],
    [0, { t: 'attack', cards: ['H6', 'H6'] }], [0, { t: 'attack', cards: [] }], [0, { t: 'attack' }], [0, { t: 'attack', cards: 'H6' }],
    [0, { t: 'attack', cards: ['H6', 'S6', 'D9', 'H9', 'C7', 'D10', 'S11'] }], [0, { t: 'attack', cards: [7] }],
    [0, { t: 'throw', cards: ['H6'] }], [1, { t: 'beat', card: 'H7', on: 'H6' }], [1, { t: 'take' }], [0, { t: 'done' }], [1, { t: 'transfer', card: 'D6' }]
  ];
  bad.forEach(([seat, a]) => rejects(s, seat, a, 'vor dem Angriff'));
  act(s, 0, { t: 'attack', cards: ['H6'] });
  const bad2 = [
    [0, { t: 'attack', cards: ['S6'] }], [1, { t: 'throw', cards: ['D6'] }], [2, { t: 'throw', cards: ['S7'] }],
    [1, { t: 'beat', card: 'S8', on: 'H6' }], [1, { t: 'beat', card: 'H7', on: 'S6' }], [1, { t: 'beat', card: 'H7' }], [1, { t: 'beat', on: 'H6' }],
    [0, { t: 'beat', card: 'H9', on: 'H6' }], [1, { t: 'transfer', card: 'H7' }], [1, { t: 'transfer' }], [0, { t: 'transfer', card: 'S6' }],
    [2, { t: 'take' }], [0, { t: 'done' }], [2, { t: 'done' }], [1, { t: 'done' }], [0, { t: 'throw', cards: ['S6', 'S6'] }]
  ];
  bad2.forEach(([seat, a]) => rejects(s, seat, a, 'nach dem Angriff'));
  // Ausgeschiedener darf nichts
  const o = custom({ trump: 'C', finished: [2], hands: [['H6', 'S6'], ['H7', 'D6'], [], ['S7', 'D10']] });
  act(o, 0, { t: 'attack', cards: ['H6'] });
  rejects(o, 2, { t: 'throw', cards: ['S6'] }, 'raus');
  rejects(o, 2, { t: 'done' }, 'raus');
});

test('Durchgangsende-ev: Nachziehen auch für den Verteidiger, raus beim Nachziehen, winner, Abwurf in Tischreihenfolge', () => {
  // a) Platz 2 wird beim Nachziehen raus (nicht durch die eigene Aktion) → steht in ev.out und wird winner
  const a = custom({ trump: 'C', stock: ['C14'], joinIn: true, hands: [['H6', 'S9'], ['H7', 'S8', 'D14'], ['D6']] });
  act(a, 0, { t: 'attack', cards: ['H6'] });
  const t1 = act(a, 2, { t: 'throw', cards: ['D6'] });
  assert.deepEqual(t1.out, [], 'Stapel noch nicht leer → nicht raus');
  act(a, 1, { t: 'beat', card: 'H7', on: 'H6' });
  act(a, 1, { t: 'beat', card: 'D14', on: 'D6' });
  const ea = act(a, 0, { t: 'done' });
  assert.equal(ea.t, 'bita'); assert.equal(ea.def, 1);
  assert.deepEqual(ea.pile, ['H6', 'H7', 'D6', 'D14'], 'Tischreihenfolge a,d,a,d');
  assert.deepEqual(ea.draws, [{ seat: 0, n: 1 }]);
  assert.deepEqual(ea.out, [2], 'raus beim Nachziehen gehört ins ev');
  assert.deepEqual(a.finished, [2]);
  assert.equal(a.winner, 2, 'erster, der raus ist');
  assert.equal(E.viewFor(a, 0).winner, 2);
  assert.equal(ea.attacker, 1); assert.equal(ea.defender, 0, 'Platz 2 übersprungen');
  assert.equal(ea.over, undefined);

  // b) Bita, bei der auch der Verteidiger (zuletzt) nachzieht
  const b = custom({ trump: 'C', stock: ['C14', 'S14', 'D14', 'H14'], hands: [['H6', 'S9', 'D9', 'H10', 'H11', 'H12'], ['H7', 'S8', 'D10', 'S11', 'D12', 'S13']] });
  act(b, 0, { t: 'attack', cards: ['H6'] });
  act(b, 1, { t: 'beat', card: 'H7', on: 'H6' });
  const eb = act(b, 0, { t: 'done' });
  assert.equal(eb.t, 'bita');
  assert.deepEqual(eb.pile, ['H6', 'H7']);
  assert.deepEqual(eb.draws, [{ seat: 0, n: 1 }, { seat: 1, n: 1 }], 'Angreifer zuerst, Verteidiger zuletzt');
  assert.ok(b.players[0].hand.includes('H14')); assert.ok(b.players[1].hand.includes('D14'));
  assert.deepEqual(b.stock, ['C14', 'S14']);
  assert.deepEqual(eb.out, []);
  assert.equal(b.winner, null);
  assert.equal(eb.attacker, 1); assert.equal(eb.defender, 0);

  // c) erst teilweise geschlagen, dann aufgenommen: pile in Tischreihenfolge a,d,a
  const c = custom({ trump: 'C', stock: ['C14', 'S14'], hands: [['H6', 'S6', 'D9'], ['H7', 'C8', 'D10', 'S12']] });
  act(c, 0, { t: 'attack', cards: ['H6', 'S6'] });
  act(c, 1, { t: 'beat', card: 'H7', on: 'H6' });
  act(c, 1, { t: 'take' });
  const ec = act(c, 0, { t: 'done' });
  assert.equal(ec.t, 'took'); assert.equal(ec.act, 'done'); assert.equal(ec.def, 1);
  assert.deepEqual(ec.pile, ['H6', 'H7', 'S6']); assert.equal(ec.n, 3);
  assert.deepEqual(sorted(c.players[1].hand), sorted(['C8', 'D10', 'S12', 'H6', 'H7', 'S6']));
  assert.deepEqual(ec.draws, [{ seat: 0, n: 2 }]);
  assert.equal(ec.attacker, 0); assert.equal(ec.defender, 1);

  // d) drei Spieler, Platz 2 schon raus: 0 greift mit der letzten Karte an, 1 schlägt mit der letzten → unentschieden
  const d = custom({ trump: 'C', finished: [2], hands: [['H6'], ['H7'], []] });
  const d1 = act(d, 0, { t: 'attack', cards: ['H6'] });
  assert.deepEqual(d1.out, [0]); assert.equal(d.phase, 'play');
  const d2 = act(d, 1, { t: 'beat', card: 'H7', on: 'H6' });
  assert.equal(d2.t, 'bita'); assert.equal(d2.over, true);
  assert.equal(d2.draw, true); assert.equal(d2.loser, null);
  assert.deepEqual(d2.out, [1]);
  assert.equal(d.phase, 'over'); assert.equal(d.draw, true); assert.equal(d.loser, null);
  assert.deepEqual(d.finished, [2, 0, 1]); assert.equal(d.winner, 2);
});

test('viewFor: Schieben überspringt Ausgeschiedene, Rolle „out“, Sicht eines Ausgeschiedenen und nach Spielende', () => {
  const s = custom({ trump: 'C', finished: [2], hands: [['S6', 'H9'], ['H6', 'D7'], [], ['H10', 'H11', 'H12']] });
  act(s, 0, { t: 'attack', cards: ['S6'] });
  const v1 = E.viewFor(s, 1);
  assert.equal(v1.my.transferTo, 3, 'Schieben geht an Platz 3, nicht an den ausgeschiedenen Platz 2');
  assert.deepEqual(v1.my.canTransfer, ['H6']);
  assert.deepEqual(v1.transfer, { rank: 6, to: 3 });
  for (let seat = 0; seat < 4; seat++) {
    const v = E.viewFor(s, seat);
    assert.deepEqual(v.players.map((p) => p.role), ['attacker', 'defender', 'out', 'thrower']);
    assert.equal(v.players[2].out, true); assert.equal(v.players[2].place, 1);
    assert.equal(v.players[0].place, 0);
  }
  const v2 = E.viewFor(s, 2);
  assert.equal(v2.my.role, 'out');
  assert.deepEqual(v2.my.playable, []); assert.deepEqual(v2.players[2].hand, []);
  for (const k of ['canAttack', 'canThrow', 'canTake', 'canDone']) assert.equal(v2.my[k], false, k);
  assert.deepEqual(v2.my.canBeat, {}); assert.deepEqual(v2.my.canTransfer, []);
  assert.deepEqual(E.legalActions(s, 2), []);

  // nach Spielende
  const o = custom({ trump: 'C', finished: [2], hands: [['H6'], ['H7', 'S8'], []] });
  act(o, 0, { t: 'attack', cards: ['H6'] });
  act(o, 1, { t: 'beat', card: 'H7', on: 'H6' });
  assert.equal(o.phase, 'over'); assert.equal(o.loser, 1);
  for (let seat = 0; seat < 3; seat++) {
    const v = E.viewFor(o, seat);
    assert.equal(v.phase, 'over');
    assert.deepEqual(v.clock, []); assert.equal(v.turn, -1);
    assert.equal(v.room, 0); assert.equal(v.unbeaten, 0); assert.equal(v.transfer, null);
    assert.equal(v.loser, 1); assert.equal(v.draw, false); assert.equal(v.winner, 2);
    assert.deepEqual(v.finished, [2, 0]);
    assert.deepEqual(v.players.map((p) => p.place), [2, 0, 1]);
    assert.deepEqual(v.players.map((p) => p.out), [true, false, true]);
    assert.deepEqual(v.my.playable, []);
    for (const k of ['canAttack', 'canThrow', 'canTake', 'canDone']) assert.equal(v.my[k], false, seat + ' ' + k);
    assert.deepEqual(v.my.canBeat, {}); assert.deepEqual(v.my.canTransfer, []);
    assert.deepEqual(E.legalActions(o, seat), []);
    assert.equal(E.autoAction(o, seat), null); assert.equal(E.botAction(o, seat), null);
  }
  assert.equal(E.viewFor(o, 0).my.role, 'out');
  assert.equal(E.viewFor(o, 1).players[1].hand.length, 1);
});

test('Bot-Strategie: billig schieben, Trümpfe beim Nachlegen behalten, früh lieber aufnehmen, niedrigste Nicht-Trumpf-Karte', () => {
  // (1) Schieben ginge nur mit Trumpf → lieber billig schlagen
  const a = custom({ trump: 'C', stock: ['C14', 'S14', 'D14'], hands: [['H6', 'S9'], ['C6', 'H9', 'D12'], ['S10', 'S11', 'S12', 'D13']] });
  act(a, 0, { t: 'attack', cards: ['H6'] });
  assert.deepEqual(E.viewFor(a, 1).my.canTransfer, ['C6']);
  assert.deepEqual(E.botAction(a, 1), { t: 'beat', card: 'H9', on: 'H6' }, 'kein Schieben mit Trumpf');
  // ... mit Nicht-Trumpf wird geschoben
  const a2 = custom({ trump: 'C', stock: ['C14', 'S14', 'D14'], hands: [['H6', 'S9'], ['D6', 'H9', 'D12'], ['S10', 'S11', 'S12', 'D13']] });
  act(a2, 0, { t: 'attack', cards: ['H6'] });
  assert.deepEqual(E.botAction(a2, 1), { t: 'transfer', card: 'D6' });

  // (2) Stapel noch voll: hoher Trumpf oder zwei Trümpfe nötig → aufnehmen
  const big = ['C14', 'S14', 'D14', 'H14', 'S13', 'D13', 'H13', 'S12', 'D12', 'H12', 'S11', 'D11'];
  const b = custom({ trump: 'C', stock: big, hands: [['S14', 'H6', 'D7'], ['C13', 'H8', 'D8']] });
  act(b, 0, { t: 'attack', cards: ['S14'] });
  assert.deepEqual(E.botAction(b, 1), { t: 'take' }, 'C13 nicht früh verschwenden');
  const b2 = custom({ trump: 'C', stock: big, hands: [['S9', 'H9', 'D7'], ['C6', 'C7', 'D8', 'S6']] });
  act(b2, 0, { t: 'attack', cards: ['S9', 'H9'] });
  assert.deepEqual(E.botAction(b2, 1), { t: 'take' }, 'zwei Trümpfe früh → aufnehmen');
  // ... bei leerem Stapel wird mit Trumpf geschlagen
  const b3 = custom({ trump: 'C', hands: [['S14', 'H6', 'D7'], ['C13', 'H8', 'D8']] });
  act(b3, 0, { t: 'attack', cards: ['S14'] });
  assert.deepEqual(E.botAction(b3, 1), { t: 'beat', card: 'C13', on: 'S14' });

  // (3) Nachlegen bei vollem Stapel: H7 ja, Trumpf C7 nie
  const c = custom({ trump: 'C', stock: ['C14', 'S14', 'D14'], hands: [['S7', 'D9'], ['S8', 'H11', 'D13'], ['C7', 'H7', 'D12']] });
  act(c, 0, { t: 'attack', cards: ['S7'] });
  act(c, 1, { t: 'beat', card: 'S8', on: 'S7' });
  assert.deepEqual(E.botAction(c, 2), { t: 'throw', cards: ['H7'] });
  const c2 = custom({ trump: 'C', stock: ['C14', 'S14', 'D14'], hands: [['S7', 'D9'], ['S8', 'H11', 'D13'], ['C7', 'D12']] });
  act(c2, 0, { t: 'attack', cards: ['S7'] });
  act(c2, 1, { t: 'beat', card: 'S8', on: 'S7' });
  assert.deepEqual(E.botAction(c2, 2), { t: 'done' }, 'nur ein Trumpf passt → nicht nachlegen');

  // (4) Angriff mit der niedrigsten Nicht-Trumpf-Karte, Trumpf gleichen Werts bleibt
  const d = custom({ trump: 'C', stock: ['C14', 'S14'], hands: [['C6', 'H6', 'S12'], ['H10', 'D7', 'S7']] });
  assert.deepEqual(E.botAction(d, 0), { t: 'attack', cards: ['H6'] });
});

test('Sicherheitsnetz: zählt nur Aufnehmen in Folge (Bita setzt zurück), nur ab 3 aktiven Spielern, kein Zufall', () => {
  // Zähler: Aufnehmen → 1, Bita → 0
  const s = custom({ trump: 'C', stock: ['C14', 'S14', 'D14', 'H14'], hands: [['H6', 'S9', 'D9'], ['H7', 'S8', 'D10']] });
  assert.equal(s.stall, 0);
  act(s, 0, { t: 'attack', cards: ['H6'] });
  act(s, 1, { t: 'take' });
  act(s, 0, { t: 'done' });
  assert.equal(s.stall, 1);
  assert.equal(s.attacker, 0);
  act(s, 0, { t: 'attack', cards: ['S9'] });
  act(s, 1, { t: 'take' });
  act(s, 0, { t: 'done' });
  assert.equal(s.stall, 2);
  act(s, 0, { t: 'attack', cards: [s.players[0].hand.find((c) => c === 'D9')] });
  act(s, 1, { t: 'beat', card: 'D10', on: 'D9' });
  const eb = act(s, 0, { t: 'done' });
  assert.equal(eb.t, 'bita');
  assert.equal(s.stall, 0, 'Bita setzt den Zähler zurück');

  // Zu zweit greift das Netz nie: autoAction bleibt beim vereinbarten Zug (Repro: 6 Aufnahmen in Folge)
  const g = E.createGame(people(2), { rng: mulberry32(42), startBy: 'set', startSeat: 0 });
  for (let b = 0; b < 6; b++) {
    const at = g.attacker;
    act(g, at, { t: 'attack', cards: [g.players[at].hand[0]] });
    act(g, g.defender, { t: 'take' });
    if (g.table.length) act(g, at, { t: 'done' });
  }
  assert.equal(g.stall, 6);
  const hand = g.players[g.attacker].hand;
  let low = null;
  hand.forEach((c) => { const v = R(c) + (S(c) === g.trump ? 20 : 0); if (low === null || v < low.v) low = { c, v }; });
  for (let i = 0; i < 50; i++) assert.deepEqual(E.autoAction(g, g.attacker, mulberry32(i)), { t: 'attack', cards: [low.c] });
  g.stall = 99;
  for (let i = 0; i < 50; i++) assert.deepEqual(E.autoAction(g, g.attacker, mulberry32(i)), { t: 'attack', cards: [low.c] });
  act(g, g.attacker, { t: 'attack', cards: [low.c] });
  for (let i = 0; i < 20; i++) assert.deepEqual(E.autoAction(g, g.defender, mulberry32(i)), { t: 'take' }, 'zu zweit nimmt der Verteidiger');

  // 3 Spieler, Netz aktiv (stall = 3n): fester, vorsichtiger Zug – kein Zufall
  const mk = () => {
    const t = custom({ trump: 'H', stock: ['H13'], hands: [['H7', 'S7', 'D7', 'C9'], ['C14', 'S8', 'D6', 'H6', 'C10'], ['D12', 'S12', 'C12', 'D8']] });
    t.stall = 9;
    return t;
  };
  const t = mk();
  for (let i = 0; i < 30; i++) {
    assert.deepEqual(E.autoAction(t, 0, mulberry32(i)), { t: 'attack', cards: ['S7'] }, 'Eröffner: niedrigste Nicht-Trumpf-Karte, einzeln');
    assert.deepEqual(E.botAction(t, 0, mulberry32(i)), { t: 'attack', cards: ['S7'] });
  }
  act(t, 0, { t: 'attack', cards: ['S7'] });
  // Verteidiger kann alles schlagen → schlägt mit der billigsten Karte (statt aufzunehmen), nie zufällig
  for (let i = 0; i < 30; i++) {
    assert.deepEqual(E.autoAction(t, 1, mulberry32(i)), { t: 'beat', card: 'S8', on: 'S7' });
    assert.deepEqual(E.botAction(t, 1, mulberry32(i)), { t: 'beat', card: 'S8', on: 'S7' });
  }
  act(t, 1, { t: 'beat', card: 'S8', on: 'S7' });
  // Angreifer legen nicht nach (Platz 0 hätte D7, Platz 2 D8), sondern sind fertig
  for (let i = 0; i < 30; i++) {
    assert.deepEqual(E.autoAction(t, 0, mulberry32(i)), { t: 'done' });
    assert.deepEqual(E.autoAction(t, 2, mulberry32(i)), { t: 'done' });
    assert.deepEqual(E.botAction(t, 2, mulberry32(i)), { t: 'done' });
  }
  // Verteidiger kann nicht alles schlagen → nimmt auf
  const u = mk();
  act(u, 0, { t: 'attack', cards: ['H7'] });
  act(u, 0, { t: 'throw', cards: ['D7'] });
  assert.equal(E.autoAction(u, 1).t, 'take', 'H7 (Trumpf) nicht schlagbar → aufnehmen');
  assert.equal(E.botAction(u, 1).t, 'take');
  // Netz aus, sobald nur noch 2 aktiv sind
  const w = custom({ trump: 'H', finished: [2], hands: [['S7', 'D9'], ['S8', 'C10'], []] });
  w.stall = 99;
  act(w, 0, { t: 'attack', cards: ['S7'] });
  assert.deepEqual(E.autoAction(w, 1), { t: 'take' });
});

test('Bots und Zeitablauf sind deterministisch: gleiche Partie bei gleichem Startzustand, egal welcher rng', () => {
  for (let n = 2; n <= 6; n++) {
    const finals = [];
    for (const variant of [0, 1, 2]) {
      const g = E.createGame(people(n), { rng: mulberry32(900 + n) });
      let steps = 0;
      while (g.phase === 'play') {
        assert.ok(++steps < 6000);
        const seat = E.clockSeats(g)[0];
        const rng = variant === 0 ? undefined : mulberry32(variant * 31 + steps);
        // halbe-halbe: gerade Plätze Bot, ungerade Zeitablauf
        const a = seat % 2 ? E.autoAction(g, seat, rng) : E.botAction(g, seat, rng);
        act(g, seat, a);
      }
      finals.push(JSON.stringify(g));
    }
    assert.equal(finals[1], finals[0]); assert.equal(finals[2], finals[0]);
  }
});

/* ---------- Zufallspartien gegen das Referenzmodell ---------- */
function weightOf(a) { return a.t === 'take' ? 0.15 : a.t === 'throw' ? 0.4 : 1; }
function pickWeighted(list, rng) {
  let sum = 0;
  list.forEach((x) => { sum += weightOf(x[1]); });
  let r = rng() * sum;
  for (const x of list) { r -= weightOf(x[1]); if (r <= 0) return x; }
  return list[list.length - 1];
}
function randomProbe(g, rng) {
  const n = g.players.length, seat = Math.floor(rng() * (n + 1)) - (rng() < 0.05 ? 1 : 0);
  const types = ['attack', 'throw', 'beat', 'transfer', 'take', 'done', 'zz'];
  const t = types[Math.floor(rng() * types.length)];
  const hand = g.players[seat] ? g.players[seat].hand : [];
  const deck = E.fullDeck(g.deck);
  const anyCard = () => (rng() < 0.75 && hand.length ? hand[Math.floor(rng() * hand.length)] : deck[Math.floor(rng() * deck.length)]);
  const k = 1 + Math.floor(rng() * 3);
  const cards = Array.from({ length: k }, anyCard);
  const on = g.table.length && rng() < 0.8 ? g.table[Math.floor(rng() * g.table.length)].a : anyCard();
  const a = { t, cards, card: cards[0], on };
  if (!g.players[seat]) {
    assert.equal(E.applyAction(g, seat, a).ok, false);
    return;
  }
  if (refIsLegal(g, seat, a)) {
    // Auch zufällige Würfe (z. B. gemischte Werte) müssen den richtigen Folgezustand ergeben.
    const c = clone(g), msg = 'Probe ' + JSON.stringify(a);
    assert.ok(E.applyAction(c, seat, a).ok, 'Referenz erlaubt ' + JSON.stringify(a));
    const expect = refApply(g, seat, a);
    sameState(c, expect, msg);
    sameEv(c.ev, expect, seat, a, msg);
    checkInvariants(c, c.deck);
  } else {
    rejects(g, seat, a, 'Referenz verbietet');
  }
}
function cardIds(txt) { return new Set((txt.match(/"[SHDC]\d{1,2}"/g) || []).map((x) => x.slice(1, -1))); }
/* Alles, was `seat` nicht sehen darf (fremde Hände, Stapel außer der offenen Trumpfkarte an Index 0), zufällig
 * neu verteilen – Handgrößen und Stapelgröße bleiben. Die Sicht von `seat` darf sich dadurch nicht ändern. */
function reshuffleHidden(g, seat, rng) {
  const s = clone(g);
  const keepBottom = s.stock.length > 0 && s.stock[0] === s.trumpCard;
  const pool = [];
  s.players.forEach((p, i) => { if (i !== seat) pool.push(...p.hand); });
  pool.push(...s.stock.slice(keepBottom ? 1 : 0));
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  s.players.forEach((p, i) => { if (i !== seat) p.hand = pool.splice(0, p.hand.length); });
  s.stock = (keepBottom ? [s.trumpCard] : []).concat(pool.splice(0, s.stock.length - (keepBottom ? 1 : 0)));
  assert.equal(pool.length, 0);
  return s;
}
function checkViewInvariance(g, rng) {
  for (let seat = 0; seat < g.players.length; seat++) {
    const s2 = reshuffleHidden(g, seat, rng);
    assert.deepEqual(E.viewFor(s2, seat), E.viewFor(g, seat), 'Sicht von Platz ' + seat + ' hängt nur an öffentlicher Information');
  }
}
/* Sicht ohne ev: keine fremde Handkarte, keine Stapelkarte – außer Tischkarten und der offenen Trumpfkarte. */
function checkSecrecy(g) {
  for (let seat = 0; seat < g.players.length; seat++) {
    const v = E.viewFor(g, seat);
    delete v.ev;
    const ids = cardIds(JSON.stringify(v));
    const allowed = new Set([g.trumpCard, ...g.table.flatMap((x) => [x.a, x.d]).filter(Boolean), ...g.players[seat].hand]);
    ids.forEach((c) => assert.ok(allowed.has(c), 'Platz ' + seat + ' sieht fremde Karte ' + c));
  }
}
/* Schieben aus dem Regeltext: {rank, to} oder null. */
function refTransfer(s) {
  if (s.phase !== 'play' || s.taking || !s.table.length || s.table.some((x) => x.d)) return null;
  const r0 = R(s.table[0].a);
  if (s.table.some((x) => R(x.a) !== r0)) return null;
  const to = refNext(s, s.defender);
  if (to < 0 || to === s.defender || s.table.length + 1 > refCap(s) || s.players[to].hand.length < s.table.length + 1) return null;
  return { rank: r0, to };
}
/* Öffentliche Felder der Sicht gegen Zustand und Referenz (net.js schickt genau diese Sicht an die Geräte). */
function checkView(g, seat, legal) {
  const v = E.viewFor(g, seat), play = g.phase === 'play';
  const open = play ? refOpen(g) : 0;
  // Durchgereichte Felder (net.js zeigt Namen, Bot-Marken, Deckgröße und „Wer fängt an?“ daraus an)
  assert.equal(v.game, 'durak'); assert.equal(v.phase, g.phase, 'v.phase'); assert.equal(v.you, seat, 'v.you');
  assert.equal(v.seq, g.seq, 'v.seq');
  assert.equal(v.deck, g.deck, 'v.deck'); assert.equal(v.decks, g.decks, 'v.decks'); assert.equal(v.mixed, !!g.mixed, 'v.mixed');
  assert.equal(v.startSeat, g.startSeat, 'v.startSeat'); assert.equal(v.startBy, g.startBy, 'v.startBy');
  assert.equal(v.trump, g.trump, 'v.trump'); assert.equal(v.trumpCard, g.trumpCard, 'v.trumpCard');
  assert.equal(v.loser, g.loser, 'v.loser'); assert.equal(v.draw, !!g.draw, 'v.draw');
  assert.deepEqual(v.ev, g.ev, 'v.ev');
  assert.equal(v.players.length, g.players.length);
  v.players.forEach((p, i) => {
    assert.equal(p.name, g.players[i].name, 'players[' + i + '].name');
    assert.equal(p.bot, g.players[i].bot, 'players[' + i + '].bot');
    assert.equal(p.ready, g.players[i].ready, 'players[' + i + '].ready');
    assert.deepEqual(p.hand, i === seat ? g.players[i].hand : null, 'players[' + i + '].hand');
  });
  assert.deepEqual(v.clock, refClock(g), 'v.clock');
  assert.equal(v.turn, g.turn);
  assert.equal(v.unbeaten, open, 'v.unbeaten');
  assert.equal(v.cap, refCap(g), 'v.cap');
  assert.equal(v.room, play ? Math.max(0, Math.min(refCap(g) - g.table.length, g.players[g.defender].hand.length - open)) : 0, 'v.room');
  assert.equal(v.taking, !!g.taking, 'v.taking');
  assert.equal(v.stock, g.stock.length, 'v.stock');
  assert.equal(v.discard, g.discard.length, 'v.discard');
  assert.equal(v.firstBout, !!g.firstBout, 'v.firstBout');
  assert.deepEqual(v.table, g.table.map((x) => ({ a: x.a, d: x.d, by: x.by })));
  assert.equal(v.attacker, g.attacker); assert.equal(v.defender, g.defender);
  assert.deepEqual(v.finished, g.finished); assert.equal(v.winner, g.winner);
  const doneSet = Object.keys(g.done || {}).filter((k) => g.done[k]).sort();
  assert.deepEqual(Object.keys(v.done).filter((k) => v.done[k]).sort(), doneSet, 'v.done');
  v.players.forEach((p, i) => {
    const out = g.finished.includes(i);
    assert.equal(p.n, g.players[i].hand.length, 'players[' + i + '].n');
    assert.equal(p.out, out);
    assert.equal(p.place, g.finished.indexOf(i) + 1, 'players[' + i + '].place');
    assert.equal(p.role, out ? 'out' : i === g.defender ? 'defender' : i === g.attacker ? 'attacker' : 'thrower', 'players[' + i + '].role');
    assert.equal(p.done, !!(g.done && g.done[i]), 'players[' + i + '].done');
  });
  assert.deepEqual(v.transfer, refTransfer(g), 'v.transfer');
  // Möglichkeiten des Platzes = genau die Karten/Züge aus den legalen Zügen der Referenz
  const cardsOf = (t) => sorted([...new Set(legal.filter((a) => !t || a.t === t).flatMap((a) => a.cards || (a.card ? [a.card] : [])))]);
  const m = v.my;
  assert.deepEqual(sorted(m.playable), cardsOf(null), 'my.playable');
  assert.equal(m.canThrow, legal.some((a) => a.t === 'throw'), 'my.canThrow');
  assert.deepEqual(sorted(m.throwable), cardsOf('throw'), 'my.throwable');
  assert.equal(m.canAttack, legal.some((a) => a.t === 'attack'), 'my.canAttack');
  assert.equal(m.canTake, legal.some((a) => a.t === 'take'), 'my.canTake');
  assert.equal(m.canDone, legal.some((a) => a.t === 'done'), 'my.canDone');
  assert.deepEqual(sorted(m.canTransfer), cardsOf('transfer'), 'my.canTransfer');
  const beatMap = {};
  legal.filter((a) => a.t === 'beat').forEach((a) => { (beatMap[a.card] = beatMap[a.card] || []).push(a.on); });
  const engMap = {};
  Object.keys(m.canBeat).forEach((c) => { engMap[c] = sorted(m.canBeat[c]); });
  Object.keys(beatMap).forEach((c) => { beatMap[c] = sorted(beatMap[c]); });
  assert.deepEqual(engMap, beatMap, 'my.canBeat');
  if (m.canTransfer.length) assert.equal(m.transferTo, refTransfer(g).to, 'my.transferTo');
}
let randomGames = 0;
function randomGame(n, deck, rng, opts) {
  const startBy = ['trump', 'random', 'set', 'loser', 'after'][Math.floor(rng() * 5)];
  const startSeat = Math.floor(rng() * n);
  // Namen und Bot-Marken verschieden je Platz, mixed je Spielerzahl (ohne rng: Zufallsfolge bleibt gleich)
  const ps = Array.from({ length: n }, (_, i) => ({ name: 'Spieler ' + i + '/' + n, bot: (i + n) % 3 === 0 }));
  // „Mitangreifen“ abwechselnd an und aus (Zähler statt rng: die Zufallsfolge bleibt gleich)
  const joinIn = randomGames++ % 2 === 0;
  const g = E.createGame(ps, { rng, deck, startBy, startSeat, mixed: n % 2 === 0, joinIn });
  assert.equal(g.joinIn, joinIn);
  assert.equal(g.deck, E.deckFor(n, deck));
  assert.equal(g.mixed, n % 2 === 0);
  g.players.forEach((p, i) => { assert.equal(p.name, ps[i].name); assert.equal(p.bot, ps[i].bot); });
  checkDealEv(g);
  walk(g, rng, opts);
}
/* Zufälliger Gang durch eine Partie: jeder Schritt gegen Referenz, Invarianten, Sicht und Geheimhaltung. */
function walk(g, rng, opts) {
  const n = g.players.length, size = g.deck;
  const trumpCard0 = g.trumpCard, trump0 = g.trump;
  checkInvariants(g, size);
  let steps = 0;
  while (g.phase === 'play') {
    assert.ok(++steps < 4000, 'Partie endet');
    const all = [];
    for (let i = 0; i < n; i++) {
      const eng = E.legalActions(g, i);
      if (opts.compare) {
        const ref = refLegal(g, i);
        assert.deepEqual(keys(eng), keys(ref), 'legale Züge von Platz ' + i);
        checkView(g, i, ref);
      }
      eng.forEach((a) => all.push([i, a]));
    }
    assert.ok(all.length > 0);
    if (opts.probe) randomProbe(g, rng);
    if (opts.compare) checkSecrecy(g);
    if (opts.compare && steps % 5 === 1) checkViewInvariance(g, rng);
    const [seat, a] = pickWeighted(all, rng);
    assert.ok(refIsLegal(g, seat, a), 'legalActions schlägt nur Erlaubtes vor: ' + JSON.stringify(a));
    const expect = refApply(g, seat, a);
    const publicBefore = new Set([g.trumpCard, ...g.table.flatMap((x) => [x.a, x.d]).filter(Boolean), ...(a.cards || []), a.card].filter(Boolean));
    const seq = g.seq, stockBefore = g.stock.slice();
    const pre = { table: g.table.length, open: refOpen(g), defHand: g.players[g.defender].hand.length, cap: refCap(g),
      first: !!g.firstBout, active: n - g.finished.length, attacker: g.attacker, stock: g.stock.length };
    if (!g.table.length) { bout.opener = seat; bout.transfers = 0; }
    const r = E.applyAction(g, seat, a);
    assert.ok(r.ok, JSON.stringify(a) + ' ' + r.err);
    assert.equal(g.seq, seq + 1, 'seq genau +1');
    assert.equal(g.ev.seq, g.seq);
    sameState(g, expect, 'Folgezustand wie Referenz nach ' + JSON.stringify(a));
    sameEv(g.ev, expect, seat, a, 'ev nach ' + JSON.stringify(a));
    checkInvariants(g, size);
    // Die Trumpfkarte bleibt bekannt – auch nachdem sie gezogen ist (bis zum Ende der Runde)
    assert.equal(g.trumpCard, trumpCard0, 'trumpCard bleibt');
    assert.equal(g.trump, trump0, 'trump bleibt');
    if (opts.compare || (stockBefore.length && !g.stock.length)) {
      for (let i = 0; i < n; i++) {
        const v = E.viewFor(g, i);
        assert.equal(v.trumpCard, trumpCard0, 'Platz ' + i + ' sieht die Trumpfkarte');
        assert.equal(v.trump, trump0);
      }
    }
    assert.deepEqual(clone(g), g, 'Zustand ist reines JSON (net.js speichert ihn)');
    // Gezogene Karten tauchen in keinem ev auf
    const drawn = stockBefore.filter((c) => !g.stock.includes(c) && c !== g.trumpCard);
    const evTxt = JSON.stringify(g.ev);
    drawn.forEach((c) => assert.ok(!evTxt.includes('"' + c + '"'), 'ev verrät gezogene Karte ' + c));
    cardIds(evTxt).forEach((c) => assert.ok(publicBefore.has(c), 'ev enthält nur öffentliche Karten: ' + c));
    if (g.ev.t === 'bita' || g.ev.t === 'took') stats.ends[g.ev.t]++;
    if (g.ev.t === 'transfer') stats.transfers++;
    countCases(g, seat, a, pre);
  }
  stats.steps += steps;
  if (opts.compare) checkViewInvariance(g, rng);
  if (g.draw) { stats.draws++; if (n >= 3) stats.draws3++; } else stats.durak++;
}
const stats = { steps: 0, draws: 0, draws3: 0, durak: 0, transfers: 0, ends: { bita: 0, took: 0 } };
/* Seltene Fälle zählen, damit eine Änderung an Gewichten, Seed oder Logik sie nicht unbemerkt verliert. */
const bout = { opener: -1, transfers: 0 };
const cases = {
  transferChain: 0, transferBack2: 0, transferOut: 0, throwerOutMidBout: 0, bitaDefOut: 0, skipOutSeat: 0,
  tookHandLimit: 0, tookCap: 0, firstBout5: 0, twoOutAtEnd: 0
};
function countCases(g, seat, a, pre) {
  const ev = g.ev, end = ev.t === 'bita' || ev.t === 'took';
  const added = a.t === 'attack' || a.t === 'throw' ? a.cards.length : a.t === 'transfer' ? 1 : 0;
  if (a.t === 'transfer') {
    bout.transfers++;
    if (bout.transfers >= 2) cases.transferChain++;
    if (pre.active === 2 && ev.to === bout.opener) cases.transferBack2++;
    if (ev.out.includes(seat)) cases.transferOut++;
  }
  if (a.t === 'throw' && !end && ev.out.includes(seat) && seat !== pre.attacker) cases.throwerOutMidBout++;
  if (pre.first && pre.table + added === 5) cases.firstBout5++;
  if (!end) return;
  if (ev.t === 'bita' && ev.out.includes(ev.def)) cases.bitaDefOut++;
  if (!ev.over && ev.defender !== (ev.attacker + 1) % g.players.length) cases.skipOutSeat++;
  if (ev.t === 'took' && a.t !== 'done') {
    const tl = pre.table + (a.t === 'throw' ? added : 0), op = pre.open + (a.t === 'throw' ? added : 0);
    if (tl >= pre.cap) cases.tookCap++;
    else if (op >= pre.defHand) cases.tookHandLimit++;
  }
  // zwei (oder mehr) Spieler erst beim Nachziehen am Durchgangsende raus (vorher lag noch etwas im Stapel)
  if (pre.stock > 0 && ev.out.length >= 2) cases.twoOutAtEnd++;
}

test('Zufallspartien (2–8 Spieler, beide Decks): Karten erhalten, Legalität und Folgezustand wie Referenz, seq +1, Ende', () => {
  const rng = mulberry32(20261204);
  let games = 0;
  for (let round = 0; round < 300; round++) {
    for (let n = 2; n <= 8; n++) {
      const deck = n <= 6 && rng() < 0.5 ? 36 : 52;
      randomGame(n, deck, rng, { compare: round % 6 === 0, probe: round % 3 === 0 });
      games++;
    }
  }
  assert.ok(games >= 2000);
  assert.ok(stats.transfers > 100, 'Schieben kommt vor');
  assert.ok(stats.ends.bita > 100 && stats.ends.took > 100);
  assert.ok(stats.draws > 0, 'Unentschieden kommt vor');
  assert.ok(stats.draws3 > 0, 'Unentschieden kommt auch mit 3+ Spielern vor');
  if (process.env.DURAK_CASES) console.log(JSON.stringify(cases));
  Object.keys(cases).forEach((k) => { if (k !== 'twoOutAtEnd') assert.ok(cases[k] > 0, 'seltener Fall kommt vor: ' + k); });
});

test('Zufällige Endspiele (kleiner Stapel, kleine Hände): seltene Enden wie Referenz, zwei raus am selben Durchgangsende', () => {
  // Aus vollen Partien kommt „zwei gehen beim Nachziehen gleichzeitig raus“ praktisch nie vor – hier gezielt.
  const rng = mulberry32(4711);
  const before = Object.assign({}, cases);
  let games = 0;
  for (let i = 0; i < 1200; i++) {
    const n = 3 + Math.floor(rng() * 4), size = rng() < 0.5 ? 36 : 52;
    const cards = deckOf(size);
    for (let j = cards.length - 1; j > 0; j--) { const r = Math.floor(rng() * (j + 1)); [cards[j], cards[r]] = [cards[r], cards[j]]; }
    const hands = Array.from({ length: n }, () => cards.splice(0, 1 + Math.floor(rng() * 3)));
    const stock = cards.splice(0, Math.floor(rng() * 4));
    const trump = stock.length ? S(stock[0]) : 'SHDC'[Math.floor(rng() * 4)];
    const g = custom({ trump, stock, trumpCard: stock.length ? stock[0] : trump + '14', discard: cards, hands,
      attacker: Math.floor(rng() * n), firstBout: rng() < 0.2 });
    g.deck = g.decks = size;
    bout.opener = -1; bout.transfers = 0;
    walk(g, rng, { compare: true, probe: i % 2 === 0 });
    games++;
  }
  assert.equal(games, 1200);
  if (process.env.DURAK_CASES) console.log(JSON.stringify(cases));
  assert.ok(cases.twoOutAtEnd > before.twoOutAtEnd, 'zwei Spieler gehen am selben Durchgangsende raus');
  assert.ok(cases.bitaDefOut > before.bitaDefOut && cases.throwerOutMidBout > before.throwerOutMidBout);
});

/* ---------- Bots und Zeitablauf allein ---------- */
function driveGame(n, deck, rng, chooser) {
  const g = E.createGame(people(n), { rng, deck });
  const size = g.deck;
  let steps = 0;
  while (g.phase === 'play') {
    assert.ok(++steps < 6000, 'Partie endet (' + n + ' Spieler)');
    const cl = E.clockSeats(g);
    assert.ok(cl.length > 0);
    // Jeder Vorschlag ist null oder legal
    for (let i = 0; i < n; i++) {
      const a = chooser(g, i, rng);
      if (a) assert.ok(refIsLegal(g, i, a), 'Vorschlag legal: ' + JSON.stringify(a));
      if (cl.includes(i)) assert.ok(a, 'Platz auf der Uhr macht immer etwas');
    }
    const seat = cl[Math.floor(rng() * cl.length)];
    const r = E.applyAction(g, seat, chooser(g, seat, rng));
    assert.ok(r.ok, r.err);
    checkInvariants(g, size);
  }
  return { g, steps };
}

test('Nur Bots: alle Spielerzahlen und Decks enden; jeder Bot-Vorschlag ist legal', () => {
  const rng = mulberry32(4242);
  for (let n = 2; n <= 8; n++) for (const deck of ['auto', 52]) {
    for (let k = 0; k < 12; k++) {
      const { g } = driveGame(n, deck, rng, (s, i, r) => E.botAction(s, i, r));
      assert.equal(g.phase, 'over');
    }
  }
});

test('Nur Zeitablauf (autoAction): alle Spielerzahlen enden – Sicherheitsnetz gegen Endlosschleifen', () => {
  const rng = mulberry32(777);
  let stalledSeen = 0;
  for (let n = 2; n <= 8; n++) for (const deck of ['auto', 52]) {
    for (let k = 0; k < 8; k++) {
      const { g } = driveGame(n, deck, rng, (s, i, r) => {
        if (s.stall >= 3 * s.players.length && s.players.filter((_, i) => !s.finished.includes(i)).length >= 3) stalledSeen++;
        return E.autoAction(s, i, r);
      });
      assert.equal(g.phase, 'over');
    }
  }
  assert.ok(stalledSeen > 0, 'das Sicherheitsnetz wurde gebraucht (3+ Spieler, Verteidiger nimmt immer)');
});

test('Zwei Spieler gehen am selben Durchgangsende raus: Reihenfolge wie beim Nachziehen (Hauptangreifer zuerst)', () => {
  // Platz 3 und 0 legen ihre letzte Karte, solange der Stapel noch eine Karte hat (also noch nicht raus).
  // Beim Bita zieht Platz 1 (Hauptangreifer) die letzte Karte; danach sind 3 und 0 leer – in Nachziehreihenfolge
  // 1, 3, 0 (Verteidiger 2 zuletzt) → out [3, 0], nicht nach Platznummer.
  const s = custom({
    trump: 'C', stock: ['C14'], attacker: 1, defender: 2, joinIn: true,
    hands: [['H6'], ['S6', 'D9'], ['H7', 'S7', 'D7', 'H10', 'S10', 'D10'], ['D6']]
  });
  act(s, 1, { t: 'attack', cards: ['S6'] });
  assert.deepEqual(act(s, 3, { t: 'throw', cards: ['D6'] }).out, [], 'Stapel nicht leer: noch nicht raus');
  assert.deepEqual(act(s, 0, { t: 'throw', cards: ['H6'] }).out, []);
  act(s, 2, { t: 'beat', card: 'S7', on: 'S6' });
  act(s, 2, { t: 'beat', card: 'D7', on: 'D6' });
  act(s, 2, { t: 'beat', card: 'H7', on: 'H6' });
  assert.deepEqual(E.clockSeats(s), [1]);
  const ev = act(s, 1, { t: 'done' });
  assert.equal(ev.t, 'bita');
  assert.deepEqual(ev.draws, [{ seat: 1, n: 1 }]);
  assert.deepEqual(ev.out, [3, 0]);
  assert.deepEqual(s.finished, [3, 0]);
  assert.equal(s.winner, 3, 'zuerst raus ist, wer in der Nachziehreihenfolge zuerst kommt');
  assert.equal(s.phase, 'play');
  assert.equal(s.attacker, 2, 'Verteidiger nach Bita greift an'); assert.equal(s.defender, 1, '3 und 0 übersprungen');
  assert.deepEqual(E.viewFor(s, 1).players.map((p) => p.place), [2, 0, 0, 1]);
});

/* Endstellung mit leerem Stapel; alle übrigen Karten des 52er-Blatts liegen auf dem Abwurf. */
function endgame(o) {
  const used = new Set([].concat(...o.hands));
  const s = custom(Object.assign({ discard: deckOf(52).filter((c) => !used.has(c)) }, o));
  s.deck = s.decks = 52;
  s.stall = o.stall || 0;
  return s;
}
/* Spielt nur mit `who` (botAction/autoAction) für den ersten Platz auf der Uhr – wie net.js. */
function playOut(s, who, limit) {
  let steps = 0;
  while (s.phase === 'play' && steps < limit) {
    steps++;
    const q = E.clockSeats(s)[0], a = E[who](s, q);
    assert.ok(a, who + ': Platz ' + q + ' auf der Uhr macht etwas');
    assert.ok(refIsLegal(s, q, a), who + ' legal: ' + JSON.stringify(a));
    act(s, q, a);
    checkInvariants(s, 52);
  }
  return steps;
}

test('Sicherheitsnetz endet selbst: Eröffner wählt eine schlagbare Karte statt immer der niedrigsten', () => {
  // Gefundene Endlosschleife: Trumpf Pik, aber kein Pik mehr im Spiel; mit „immer die niedrigste Karte“ wanderten
  // C3/C7 ewig 1 → 2 → 0 (jeder Durchgang endete mit Aufnehmen, nichts ging auf den Abwurf).
  const loop = (stall) => endgame({ trump: 'S', trumpCard: 'S9', stall, hands: [['C7', 'D11', 'D12'], ['H8', 'C3'], ['H12', 'H13', 'D13']] });
  for (const who of ['autoAction', 'botAction']) for (const stall of [0, 99]) {
    const s = loop(stall);
    playOut(s, who, 2000);
    assert.equal(s.phase, 'over', who + ' (stall ' + stall + ') beendet die Runde');
  }
  // Eröffner im Netz, wenn niemand eine seiner Karten schlagen kann: reihum durch die nach Wert sortierte Hand
  const a = loop(99);
  a.attacker = 2; a.defender = 0; a.turn = 2;
  // 0 hat C7, D11, D12: schlägt D13? nein; H12/H13? nein → Verteidiger 0 kann nichts von 2 schlagen.
  // Nächster nach 0 ist 1 (H8, C3): schlägt auch nichts von 2 → reihum durch die sortierte Hand von 2.
  const sortedHand = ['H12', 'D13', 'H13'];   // nach Wert, bei Gleichstand nach Karten-ID
  for (let k = 0; k < 6; k++) {
    a.stall = 99 + 3 * k;
    assert.deepEqual(E.autoAction(a, 2), { t: 'attack', cards: [sortedHand[Math.floor((99 + 3 * k) / 3) % 3]] },
      'wechselt mit jedem eigenen Angriff (floor(stall / aktive Spieler))');
  }
  const b = loop(99);   // 0 greift 1 an: 1 (H8, C3) schlägt nichts; 2 (nach 1) hat D13 → D11 ist für 2 schlagbar
  assert.deepEqual(E.autoAction(b, 0), { t: 'attack', cards: ['D11'] }, 'Karte, die der Nächste nach dem Verteidiger schlagen kann');
  const c = endgame({ trump: 'S', trumpCard: 'S9', stall: 99, hands: [['C7', 'D11', 'H9'], ['H10', 'C3'], ['H12', 'D13']] });
  assert.deepEqual(E.autoAction(c, 0), { t: 'attack', cards: ['H9'] }, 'H9 schlägt der Verteidiger (H10) → Bita möglich');
  assert.deepEqual(E.botAction(c, 0), { t: 'attack', cards: ['H9'] });

  // Zweite gefundene Schleife (3 Spieler, Trumpf Herz, nur noch H10 als Trumpf im Spiel)
  for (const who of ['autoAction', 'botAction']) {
    const s = endgame({ trump: 'H', trumpCard: 'H14', stall: 99, attacker: 2, defender: 0, hands: [['S12'], ['S9', 'S2', 'H10'], ['D10', 'C10']] });
    playOut(s, who, 2000);
    assert.equal(s.phase, 'over', who);
  }
});

test('Zu zweit schiebt der Bot nach 3·n Aufnahmen in Folge nicht mehr (sonst ewiges Hin-und-her-Schieben)', () => {
  // Gefunden: Platz 0 raus, 1 und 2 schieben sich die Fünfen endlos zu; jeder Durchgang endet mit Aufnehmen.
  const mk = (stall) => endgame({
    trump: 'D', trumpCard: 'D14', stall, finished: [0], attacker: 1, defender: 2,
    hands: [[], ['S9', 'S11', 'H5'], ['C10', 'C12', 'S5', 'C5']]
  });
  const s = mk(0);
  act(s, 1, { t: 'attack', cards: ['H5'] });
  assert.deepEqual(E.botAction(s, 2), { t: 'transfer', card: 'S5' }, 'normal: billig schieben');
  const t = mk(9);   // 3 Plätze (einer raus) → Grenze 3·3
  act(t, 1, { t: 'attack', cards: ['H5'] });
  assert.deepEqual(E.botAction(t, 2), { t: 'take' }, 'nach 3·n Aufnahmen: nicht mehr schieben');
  const u = mk(0);
  playOut(u, 'botAction', 2000);
  assert.equal(u.phase, 'over');
});

test('Netz und Bots beenden auch zufällige Endstellungen und die gefundene 8-Spieler-Partie', () => {
  // Natürlich gefundene Schleife: 8 Bots, Deck 36 (→ 52), immer der erste Platz auf der Uhr (wie net.js)
  const g = E.createGame(people(8), { rng: mulberry32(1093 * 7919 + 8 * 13), deck: 36 });
  let steps = 0;
  while (g.phase === 'play') {
    assert.ok(++steps < 6000, 'Partie endet');
    const q = E.clockSeats(g)[0];
    act(g, q, E.botAction(g, q));
  }
  const rng = mulberry32(31337);
  let runs = 0;
  for (let i = 0; i < 250; i++) {
    const k = 2 + Math.floor(rng() * 7);
    const cards = deckOf(52);
    for (let j = cards.length - 1; j > 0; j--) { const r = Math.floor(rng() * (j + 1)); [cards[j], cards[r]] = [cards[r], cards[j]]; }
    const trump = 'SHDC'[Math.floor(rng() * 4)];
    let pool = cards.slice(0, k * (1 + Math.floor(rng() * 5)));
    if (rng() < 0.5) pool = pool.filter((c) => S(c) !== trump);   // oft kein Trumpf mehr im Spiel
    const hands = Array.from({ length: k }, () => []);
    pool.forEach((c, j) => hands[j % k].push(c));
    if (hands.some((h) => !h.length)) continue;
    for (const who of ['autoAction', 'botAction']) {
      const s = endgame({ trump, trumpCard: trump + '14', stall: rng() < 0.5 ? 99 : 0, hands });
      const st = playOut(s, who, 4000);
      assert.equal(s.phase, 'over', who + ' Endstellung ' + i + ' endet (' + st + ' Schritte)');
      runs++;
    }
  }
  assert.ok(runs > 300);
});

/* ---------- Gezielte Fälle, die sonst nur Zufallspartien abdecken ---------- */

test('Trumpfkarte bleibt bekannt, nachdem sie gezogen ist (Stapel leer) – im Zustand und in jeder Sicht', () => {
  // a) von Hand: die offene C14 wird beim Nachziehen als letzte Karte gezogen (Verteidiger zieht zuletzt)
  const s = custom({
    trump: 'C', stock: ['C14', 'S13'],
    hands: [['H6', 'S9', 'D9', 'H10', 'H11', 'H12'], ['H7', 'S8', 'D10', 'S11', 'D12', 'S12']]
  });
  assert.equal(s.trumpCard, 'C14');
  act(s, 0, { t: 'attack', cards: ['H6'] });
  act(s, 1, { t: 'beat', card: 'H7', on: 'H6' });
  const ev = act(s, 0, { t: 'done' });
  assert.equal(ev.t, 'bita');
  assert.deepEqual(ev.draws, [{ seat: 0, n: 1 }, { seat: 1, n: 1 }]);
  assert.equal(s.stock.length, 0);
  assert.ok(s.players[1].hand.includes('C14'), 'die Trumpfkarte ist jetzt in einer Hand');
  const check = (g, card, tr) => {
    assert.equal(g.trumpCard, card, 'trumpCard im Zustand'); assert.equal(g.trump, tr);
    for (let i = -1; i < g.players.length; i++) {
      const v = E.viewFor(g, i);
      assert.equal(v.trumpCard, card, 'Platz ' + i + ' sieht die Trumpfkarte'); assert.equal(v.trump, tr);
      assert.equal(v.stock, g.stock.length);
    }
  };
  check(s, 'C14', 'C');
  // auch noch einen Durchgang später und nach Spielende
  act(s, 1, { t: 'attack', cards: ['S8'] });
  act(s, 0, { t: 'beat', card: 'S9', on: 'S8' });
  act(s, 1, { t: 'done' });
  check(s, 'C14', 'C');

  // b) echte Partien mit Bots: ab dem Moment, in dem die Trumpfkarte gezogen wird, bis zum Ende
  for (let n = 2; n <= 5; n++) {
    for (let seed = 1; seed <= 6; seed++) {
      const g = E.createGame(people(n), { rng: mulberry32(seed * 100 + n) });
      const card = g.trumpCard, tr = g.trump;
      let drawnSeen = false, steps = 0;
      while (g.phase === 'play') {
        assert.ok(++steps < 6000);
        const q = E.clockSeats(g)[0];
        act(g, q, E.botAction(g, q));
        if (!g.stock.length) { drawnSeen = true; check(g, card, tr); }
      }
      assert.ok(drawnSeen, 'Stapel wurde leer');
      check(g, card, tr);
    }
  }
});

test('Seltene Regelecken: erster Durchgang endet auch mit Aufnehmen; beim Aufnehmen zählen Verteidigungswerte und die 5er-Grenze; 7. Karte nie', () => {
  // (a) Der erste Durchgang endet mit „took“ → danach gilt die Grenze 6
  const a = custom({ firstBout: true, trump: 'C', stock: ['C14', 'S14', 'D14', 'H14'], hands: [['H9', 'S9'], ['H7', 'S8', 'D10']] });
  assert.equal(E.cap(a), 5);
  act(a, 0, { t: 'attack', cards: ['H9'] });
  act(a, 1, { t: 'take' });
  const ea = act(a, 0, { t: 'done' });
  assert.equal(ea.t, 'took');
  assert.equal(a.firstBout, false, 'auch ein aufgenommener Durchgang war der erste');
  assert.equal(E.cap(a), 6); assert.equal(E.viewFor(a, 0).cap, 6); assert.equal(E.viewFor(a, 0).firstBout, false);
  assert.equal(a.attacker, 0); assert.equal(a.defender, 1);
  a.players[0].hand = ['H6', 'S6', 'D6', 'C6', 'S7', 'D7', 'D9'];
  a.players[1].hand = ['H7', 'H8', 'H10', 'H11', 'H12', 'H13', 'H14', 'D8'];
  act(a, 0, { t: 'attack', cards: ['H6', 'S6', 'D6', 'C6'] });
  act(a, 1, { t: 'beat', card: 'H7', on: 'H6' });
  act(a, 0, { t: 'throw', cards: ['S7'] });
  act(a, 0, { t: 'throw', cards: ['D7'] });
  assert.equal(a.table.length, 6, '6. Angriffskarte im zweiten Durchgang');

  // (b) Beim Aufnehmen darf ein Wert nachgelegt werden, der nur als Verteidigungskarte liegt
  const b = custom({ trump: 'C', stock: ['C14', 'S14'], hands: [['H6', 'S6', 'S9'], ['H9', 'D7', 'D8', 'D10']] });
  act(b, 0, { t: 'attack', cards: ['H6', 'S6'] });
  act(b, 1, { t: 'beat', card: 'H9', on: 'H6' });
  act(b, 1, { t: 'take' });
  assert.deepEqual(E.viewFor(b, 0).my.throwable, ['S9']);
  assert.ok(keys(E.legalActions(b, 0)).includes('throw:S9'));
  const eb = act(b, 0, { t: 'throw', cards: ['S9'] });
  assert.equal(eb.t, 'took', 'Platz 0 hat nichts mehr → Durchgang endet');
  assert.deepEqual(eb.cards, ['S9']);
  assert.deepEqual(eb.pile, ['H6', 'H9', 'S6', 'S9']);
  assert.ok(b.players[1].hand.includes('S9'));

  // (c) Erster Durchgang, Verteidiger nimmt: die Grenze bleibt 5 (nicht 6)
  const c = custom({ firstBout: true, trump: 'C', stock: ['C14', 'S14'], hands: [['H6', 'S6', 'D6', 'S7', 'D7', 'C7'], ['H7', 'H8', 'H10', 'H11', 'H12', 'H13', 'D8']] });
  act(c, 0, { t: 'attack', cards: ['H6', 'S6', 'D6'] });
  act(c, 1, { t: 'beat', card: 'H7', on: 'H6' });
  act(c, 1, { t: 'take' });
  assert.equal(E.room(c), 2, '5 − 3 Karten; Hand 6 − 2 offen wäre mehr');
  assert.equal(E.viewFor(c, 0).cap, 5);
  assert.match(rejects(c, 0, { t: 'throw', cards: ['S7', 'D7', 'C7'] }, '3 + 3 > 5 auch beim Aufnehmen'), /5/);
  act(c, 0, { t: 'throw', cards: ['S7'] });
  assert.equal(c.phase, 'play'); assert.equal(c.table.length, 4);
  const ec = act(c, 0, { t: 'throw', cards: ['D7'] });
  assert.equal(ec.t, 'took', '5. Karte füllt die Grenze → Durchgang endet sofort');
  assert.equal(ec.act, 'throw'); assert.equal(ec.n, 6);
  assert.ok(c.players[0].hand.includes('C7'), 'C7 blieb auf der Hand');

  // (d) Später Durchgang: applyAction selbst lehnt einen Wurf ab, der 7 Angriffskarten ergäbe (nicht nur legalActions)
  const d = custom({ trump: 'C', stock: ['C14'], hands: [['H6', 'S6', 'D6', 'C6', 'S7', 'D7', 'C7', 'D9'], ['H7', 'H8', 'H10', 'H11', 'H12', 'H13', 'H14', 'D8']] });
  act(d, 0, { t: 'attack', cards: ['H6', 'S6', 'D6', 'C6'] });
  act(d, 1, { t: 'beat', card: 'H7', on: 'H6' });
  act(d, 0, { t: 'throw', cards: ['S7'] });
  assert.equal(E.room(d), 1, 'Hand des Verteidigers (7) würde 2 erlauben, die Grenze 6 nur 1');
  assert.ok(!E.legalActions(d, 0).some((x) => x.t === 'throw' && x.cards.length > 1));
  assert.match(rejects(d, 0, { t: 'throw', cards: ['D7', 'C7'] }, '5 + 2 > 6'), /6/);
  act(d, 0, { t: 'throw', cards: ['D7'] });
  assert.equal(d.table.length, 6);
  rejects(d, 0, { t: 'throw', cards: ['C7'] }, '7. Karte');
});

test('Ende des Durchgangs – Beispieltabelle aus dem Regeltext (unabhängig vom Referenzmodell)', () => {
  // Jede Zeile: Ausgangsstellung, Züge, erwartete Rollen des nächsten Durchgangs, Nachziehen, raus.
  const rows = [
    {
      name: 'Bita, Verteidiger raus und der Platz nach ihm schon raus → übernächster greift an',
      st: { trump: 'C', finished: [3], attacker: 1, defender: 2, hands: [['D9', 'D10'], ['H6', 'S9'], ['H7'], [], ['C8', 'D11']] },
      moves: [[1, { t: 'attack', cards: ['H6'] }], [2, { t: 'beat', card: 'H7', on: 'H6' }]],
      end: 'bita', attacker: 4, defender: 0, draws: [], out: [2], finished: [3, 2]
    },
    {
      name: 'Aufnehmen, der Platz nach dem Verteidiger ist raus → der danach greift an',
      st: { trump: 'C', finished: [3], attacker: 1, defender: 2, hands: [['D9', 'D10'], ['H6', 'S9'], ['S7', 'C8'], []] },
      moves: [[1, { t: 'attack', cards: ['H6'] }], [2, { t: 'take' }], [1, { t: 'done' }], [0, { t: 'done' }]],
      end: 'took', attacker: 0, defender: 1, draws: [], out: [], finished: [3]
    },
    {
      name: 'Bita mit 4 Spielern, Angreifer 2: Nachziehen 2, 0, 1, Verteidiger 3 zuletzt (Stapel reicht nicht für alle)',
      st: {
        trump: 'C', attacker: 2, defender: 3,
        stock: ['C14', 'C13', 'C12', 'C11', 'C10', 'C9', 'C8', 'C7', 'H14', 'H13', 'H12', 'H11'],
        hands: [['D9'], ['S9', 'S10'], ['H6', 'D12'], ['H7', 'S8', 'S11', 'S12', 'S13', 'D13']]
      },
      moves: [[2, { t: 'attack', cards: ['H6'] }], [3, { t: 'beat', card: 'H7', on: 'H6' }], [2, { t: 'done' }], [0, { t: 'done' }], [1, { t: 'done' }]],
      end: 'bita', attacker: 3, defender: 0, draws: [{ seat: 2, n: 5 }, { seat: 0, n: 5 }, { seat: 1, n: 2 }], out: [], finished: [],
      after: (s) => {
        assert.ok(s.players[1].hand.includes('C14'), 'die Trumpfkarte zieht, wer als Letzter etwas bekommt');
        assert.equal(s.players[3].hand.length, 5, 'Verteidiger bekommt nichts mehr');
      }
    },
    {
      name: 'Schieben, dann Aufnehmen: neuer Hauptangreifer zieht zuerst, der Platz nach dem neuen Verteidiger greift an',
      st: { trump: 'C', stock: ['C14', 'C13', 'C12', 'H14', 'H13', 'H12'], hands: [['S6', 'C9'], ['H6', 'D9', 'D10'], ['S7', 'S8', 'S10']] },
      moves: [[0, { t: 'attack', cards: ['S6'] }], [1, { t: 'transfer', card: 'H6' }], [2, { t: 'take' }], [1, { t: 'done' }], [0, { t: 'done' }]],
      end: 'took', attacker: 0, defender: 1, draws: [{ seat: 1, n: 4 }, { seat: 0, n: 2 }], out: [], finished: [],
      after: (s) => {
        assert.deepEqual(sorted(s.players[2].hand), sorted(['S7', 'S8', 'S10', 'S6', 'H6']));
        assert.deepEqual(sorted(s.players[0].hand), sorted(['C9', 'C13', 'C14']));
      }
    },
    {
      name: 'Bita, Angreifer mitten im Durchgang raus: Verteidiger greift an, der ausgeschiedene Angreifer wird übersprungen',
      st: { trump: 'C', hands: [['H6'], ['H7', 'S8'], ['D9', 'D10']] },
      moves: [[0, { t: 'attack', cards: ['H6'] }], [1, { t: 'beat', card: 'H7', on: 'H6' }], [2, { t: 'done' }]],
      end: 'bita', attacker: 1, defender: 2, draws: [], out: [], finished: [0]
    }
  ];
  for (const row of rows) {
    const s = custom(row.st);
    let ev;
    row.moves.forEach(([seat, a], k) => {
      ev = act(s, seat, a);
      if (k < row.moves.length - 1) assert.ok(ev.t !== 'bita' && ev.t !== 'took', row.name + ': Durchgang endet zu früh');
    });
    assert.equal(ev.t, row.end, row.name + ': Ende');
    assert.equal(s.phase, 'play', row.name);
    assert.deepEqual([s.attacker, s.defender], [row.attacker, row.defender], row.name + ': Rollen');
    assert.deepEqual([ev.attacker, ev.defender], [row.attacker, row.defender], row.name + ': Rollen im ev');
    assert.deepEqual(ev.draws, row.draws, row.name + ': Nachziehen');
    assert.deepEqual(ev.out, row.out, row.name + ': raus');
    assert.deepEqual(s.finished, row.finished, row.name + ': finished');
    assert.deepEqual(E.clockSeats(s), [row.attacker], row.name + ': Uhr beim neuen Angreifer');
    if (row.after) row.after(s);
  }
});

test('viewFor reicht Namen, Bot-Marken, Deck, mixed und „Wer fängt an?“ unverändert durch', () => {
  const ps = [{ name: 'Ana', bot: false }, { name: 'Bot 1', bot: true }, { name: 'Céline', bot: false }, { name: 'Bot 3', bot: true }];
  const runs = [
    { deck: 52, mixed: true, startBy: 'after', startSeat: 1, att: 2 },
    { deck: 36, mixed: false, startBy: 'set', startSeat: 3, att: 3 },
    { deck: 'auto', mixed: true, startBy: 'loser', startSeat: 2, att: 2 }
  ];
  for (const r of runs) {
    const g = E.createGame(ps, { rng: mulberry32(5), deck: r.deck, mixed: r.mixed, startBy: r.startBy, startSeat: r.startSeat });
    const size = E.deckFor(4, r.deck);
    checkDealEv(g);
    assert.equal(g.ev.deck, size, 'Start-ev nennt das gewählte Deck');
    assert.deepEqual([g.attacker, g.startSeat, g.startBy, g.mixed], [r.att, r.att, r.startBy, r.mixed]);
    for (let seat = -1; seat < 4; seat++) {
      const v = E.viewFor(g, seat);
      assert.deepEqual(v.players.map((p) => p.name), ps.map((p) => p.name));
      assert.deepEqual(v.players.map((p) => p.bot), ps.map((p) => p.bot));
      assert.deepEqual([v.deck, v.decks, v.mixed, v.startSeat, v.startBy], [size, size, r.mixed, r.att, r.startBy]);
      assert.equal(v.ev.deck, size);
    }
  }
});

test('viewFor gibt Kopien heraus: Änderungen an der Sicht (z. B. durch die Host-UI) ändern den Zustand nie', () => {
  const s = custom({ trump: 'C', stock: ['C14', 'S14', 'D14'], hands: [['H6', 'S6', 'D9'], ['H7', 'S8', 'C10', 'D6'], ['H8', 'S7']] });
  const scribble = (seat) => {
    const before = JSON.stringify(s);
    const v = E.viewFor(s, seat);
    v.table.push({ a: 'X', d: null, by: 0 });
    v.table.forEach((x) => { x.d = 'X'; x.a = 'Y'; x.by = 9; });
    v.done[9] = true; Object.keys(v.done).forEach((k) => { v.done[k] = false; });
    v.finished.push(7);
    v.clock.push(9);
    if (v.transfer) v.transfer.to = 99;
    v.ev.t = 'x'; v.ev.extra = 1;
    ['pile', 'out', 'cards'].forEach((k) => { if (Array.isArray(v.ev[k])) v.ev[k].push('X'); });
    if (Array.isArray(v.ev.draws)) v.ev.draws.forEach((d) => { d.n = 99; });
    v.players.forEach((p) => { if (p.hand) { p.hand.pop(); p.hand.push('Z'); } p.name = 'x'; });
    if (v.my) {
      v.my.playable.pop(); v.my.playable.push('Z'); v.my.throwable.push('Z'); v.my.canTransfer.push('Z');
      Object.keys(v.my.canBeat).forEach((k) => v.my.canBeat[k].push('Z'));
    }
    assert.equal(JSON.stringify(s), before, 'Sicht von Platz ' + seat + ' ist vom Zustand getrennt');
  };
  const all = () => { for (let seat = -1; seat < 3; seat++) scribble(seat); };
  all();
  act(s, 0, { t: 'attack', cards: ['H6'] });
  all();
  act(s, 1, { t: 'beat', card: 'H7', on: 'H6' });
  act(s, 0, { t: 'done' });
  assert.deepEqual(s.done, { 0: true });
  all();
  const ev = act(s, 2, { t: 'done' });
  assert.equal(ev.t, 'bita');
  assert.ok(ev.pile.length && ev.draws.length);
  all();
  // Ende mit Ausgeschiedenen (finished nicht leer)
  const o = custom({ trump: 'C', finished: [2], hands: [['H6'], ['H7', 'S8'], []] });
  act(o, 0, { t: 'attack', cards: ['H6'] });
  for (let seat = -1; seat < 3; seat++) {
    const before = JSON.stringify(o);
    const v = E.viewFor(o, seat);
    v.finished.length = 0; v.ev.out.push(5); v.table.length = 0;
    v.players.forEach((p) => { if (p.hand) p.hand.length = 0; });
    assert.equal(JSON.stringify(o), before);
  }
});

/* ---------- Option „Mitangreifen“ (joinIn) ---------- */
test('Mitangreifen AUS: die anderen warten, bis der Verteidiger geantwortet hat; der Hauptangreifer darf nachlegen', () => {
  const mk = (joinIn) => custom({
    trump: 'C', stock: ['C14', 'C13', 'C12', 'S8', 'D8', 'H8'], joinIn,
    hands: [['H6', 'C6', 'S9'], ['H7', 'S7', 'D7', 'C10', 'H10', 'H11'], ['S6', 'D9'], ['D6', 'C7']]
  });
  const s = mk(false);
  assert.equal(E.createGame(people(3), { rng: mulberry32(1) }).joinIn, false, 'Vorgabe: aus');
  assert.equal(E.viewFor(s, 2).joinIn, false);
  act(s, 0, { t: 'attack', cards: ['H6'] });
  assert.match(rejects(s, 2, { t: 'throw', cards: ['S6'] }, 'Mitangreifer wartet'), /Verteidiger/);
  assert.equal(E.options(s, 2).canThrow, false);
  assert.deepEqual(E.options(s, 2).playable, []);
  assert.deepEqual(E.legalActions(s, 2), []);
  assert.equal(E.botAction(s, 2), null, 'Bot wartet auch');
  assert.deepEqual(E.botSeats(s), [1], 'nur der Verteidiger ist dran');
  assert.equal(E.options(s, 0).canThrow, true, 'der Hauptangreifer darf seine zweite 6 gleich dazulegen');
  act(s, 0, { t: 'throw', cards: ['C6'] });
  act(s, 1, { t: 'beat', card: 'H7', on: 'H6' });
  rejects(s, 2, { t: 'throw', cards: ['S6'] }, 'noch eine Karte offen');
  act(s, 1, { t: 'beat', card: 'C10', on: 'C6' });
  assert.equal(E.options(s, 2).canThrow, true, 'alles geschlagen: jetzt dürfen alle');
  act(s, 2, { t: 'throw', cards: ['S6'] });
  rejects(s, 3, { t: 'throw', cards: ['D6'] }, 'wieder offen: warten');
  act(s, 1, { t: 'take' });
  act(s, 3, { t: 'throw', cards: ['D6'] });   // der Verteidiger nimmt: alle dürfen dazulegen
});

test('Mitangreifen AN: alle legen sofort dazu, höchstens so viele offene Karten wie der Verteidiger Handkarten hat', () => {
  const s = custom({
    trump: 'C', stock: ['C14', 'C13', 'C12', 'S8', 'D8', 'H8'], joinIn: true,
    hands: [['H6', 'S9'], ['H7', 'S7', 'C10'], ['S6', 'D9', 'S11'], ['D6', 'C6', 'H12']]
  });
  assert.equal(E.viewFor(s, 2).joinIn, true);
  act(s, 0, { t: 'attack', cards: ['H6'] });
  assert.deepEqual(E.clockSeats(s), [1], 'die Uhr wartet weiter nur auf den Verteidiger');
  assert.deepEqual(E.botSeats(s), [0, 2, 3, 1], 'nach dem Angriff: erst die Mitangreifer, dann der Verteidiger');
  assert.equal(E.options(s, 2).canThrow, true);
  assert.deepEqual(E.botAction(s, 2), { t: 'throw', cards: ['S6'] }, 'Bot legt sofort dazu');
  assert.equal(E.botAction(s, 0), null, 'wer nichts Passendes hat, tut nichts (und sagt nicht „fertig“)');
  act(s, 2, { t: 'throw', cards: ['S6'] });
  assert.deepEqual(E.botSeats(s), [1, 0, 2, 3], 'nach dem Dazulegen kommt zuerst der Verteidiger');
  act(s, 3, { t: 'throw', cards: ['D6'] });
  assert.match(rejects(s, 3, { t: 'throw', cards: ['C6'] }, '3 offen, Verteidiger hat 3 Karten'), /zu wenige/);
  assert.equal(E.options(s, 3).canThrow, false);
  assert.equal(E.botAction(s, 3), null);
  act(s, 1, { t: 'beat', card: 'H7', on: 'H6' });
  rejects(s, 3, { t: 'throw', cards: ['C6'] }, '2 offen, Verteidiger hat noch 2 Karten');
  act(s, 1, { t: 'take' });
  assert.deepEqual(E.botSeats(s), E.clockSeats(s), 'nach „nehmen“ gilt wieder die Uhr');
});

/* Bots spielen wie in net.js (driveBots): der erste Sitz aus botSeats, dessen Bot etwas tun will. */
test('Mitangreifen: reine Bot-Partien enden mit und ohne Option, mit Option legen Bots früh dazu', () => {
  let early = 0;
  for (const joinIn of [false, true]) {
    for (let n = 2; n <= 8; n++) for (let seed = 1; seed <= 40; seed++) {
      const g = E.createGame(people(n), { rng: mulberry32(seed * 31 + n), joinIn });
      let steps = 0;
      while (g.phase === 'play') {
        assert.ok(++steps < 6000, 'Partie endet (n=' + n + ', seed=' + seed + ', joinIn=' + joinIn + ')');
        const seats = E.botSeats(g), cl = E.clockSeats(g);
        let moved = false;
        for (const seat of seats) {
          const a = E.botAction(g, seat);
          if (!a) continue;
          if (cl.indexOf(seat) < 0) { assert.ok(joinIn && a.t === 'throw', 'außerhalb der Uhr nur Dazulegen mit Option'); early++; }
          assert.ok(E.applyAction(g, seat, a).ok, JSON.stringify(a));
          moved = true;
          break;
        }
        assert.ok(moved, 'kein Bot bleibt hängen (n=' + n + ', seed=' + seed + ', joinIn=' + joinIn + ')');
      }
    }
  }
  assert.ok(early > 100, 'frühes Dazulegen kommt vor: ' + early);
});
