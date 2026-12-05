'use strict';
/* Tartib (Arbeitsname) – unabhängige Prüfung des Regelkerns (src/tartib.js) gegen die vom Besitzer bestätigten Regeln
 * (afghan-spiele/SPIEL1-ERGEBNISSE.md) und den Simulator (afghan-spiele/sim/tartib.mjs, rule.load 'plus1', ownUp true),
 * plus die im Kopf von tartib.js festgehaltenen Auslegungen.
 *
 * Referenzmodell (refTargets / refApply / refLegal) ist aus dem Regeltext geschrieben, NICHT aus dem Code: Es benutzt
 * keine Funktionen des Regelkerns außer createGame (Start) und vergleicht nach jedem Schritt zufälliger Partien
 * Legalität, Folgezustand und Ereignis. Dazu eine eigene Nachimplementierung des Simulators (simGame, gleiche
 * Schleife und 'smart'-Bot wie dort), die mit denselben Zufallszahlen denselben Verlauf liefern muss wie der Regelkern
 * mit botAction. Liegt der echte Simulator daneben (../afghan-spiele), wird zusätzlich gegen ihn gerechnet.
 *
 * Ausführen:  node --test test/tartib.test.cjs
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const url = require('node:url');
const E = require(path.join(__dirname, '..', 'src', 'tartib.js'));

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
const S = (c) => c[0].toUpperCase();
const last = (a) => (a.length ? a[a.length - 1] : null);
const SUITS = ['S', 'H', 'D', 'C'];

/* Deck wie in den Regeln: 52; 1,5 = + rote Farben (♥ ♦) eines zweiten Decks, klein; 2 = + zweites Deck klein. */
function refDeck(decks) {
  const d = [];
  for (const f of SUITS) for (let r = 2; r <= 14; r++) d.push(f + r);
  if (decks === 1.5) for (const f of 'hd') for (let r = 2; r <= 14; r++) d.push(f + r);
  if (decks === 2) for (const f of SUITS) for (let r = 2; r <= 14; r++) d.push(f.toLowerCase() + r);
  return d;
}
/* Mischen wie im Simulator (Fisher–Yates von hinten). */
function refShuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function allCards(s) {
  const out = [];
  s.players.forEach((p) => { out.push(...p.down, ...p.up); });
  s.table.forEach((st) => out.push(...st.cards));
  if (s.flip) out.push(s.flip);
  return out;
}

/* ---------- Referenzmodell ---------- */
function refNext(s, from) {
  const n = s.players.length;
  for (let k = 1; k < n; k++) { const c = (from + k) % n; if (!s.finished.includes(c)) return c; }
  return -1;
}
function refFitsTable(s, c) {
  if (R(c) === 2) return true;
  return s.table.some((st) => st.s === S(c) && R(last(st.cards)) === R(c) - 1);
}
/* Ziele: Tisch zuerst, dann Gegner in Sitzreihenfolge; eine 2 nur Tisch; Gegner aktiv, mit offener Karte, genau eins tiefer. */
function refTargets(s, seat, c) {
  const res = [];
  if (refFitsTable(s, c)) res.push('T');
  if (R(c) === 2) return res;
  s.players.forEach((p, i) => {
    if (i === seat || s.finished.includes(i) || !p.up.length) return;
    if (R(c) === R(last(p.up)) + 1) res.push(i);
  });
  return res;
}
function refPut(s, c, to) {
  if (to !== 'T') { s.players[to].up.push(c); return; }
  if (R(c) === 2) { s.table.push({ s: S(c), cards: [c] }); return; }
  s.table.find((st) => st.s === S(c) && R(last(st.cards)) === R(c) - 1).cards.push(c);
}
/* Folgezustand oder null (nicht erlaubt). info: was passiert ist (zum Vergleich mit s.ev). */
function refApply(s, seat, a) {
  if (!a || typeof a !== 'object' || s.phase !== 'play' || seat !== s.turn || s.finished.includes(seat)) return null;
  const t = clone(s), p = t.players[seat];
  const info = { kind: a.t, seat, card: null, to: null, recycle: false, choose: null, end: false, out: false, over: false };
  let endTurn = false;
  if (a.t === 'up') {
    if (t.step !== 'own' || !p.up.length) return null;
    const c = last(p.up);
    if (a.card !== undefined && a.card !== null && a.card !== c) return null;
    if (!refTargets(t, seat, c).includes(a.to)) return null;
    p.up.pop();
    refPut(t, c, a.to);
    info.card = c; info.to = a.to;
  } else if (a.t === 'flip') {
    if (t.step !== 'own') return null;
    if (!p.down.length) { p.down = p.up.reverse(); p.up = []; info.recycle = true; }
    const c = p.down.pop(), ts = refTargets(t, seat, c);
    info.card = c;
    if (!ts.length) { p.up.push(c); endTurn = true; info.end = true; }
    else if (ts.length === 1) { refPut(t, c, ts[0]); info.to = ts[0]; }
    else { t.step = 'place'; t.flip = c; info.choose = ts; }
  } else if (a.t === 'place') {
    if (t.step !== 'place') return null;
    const c = t.flip;
    if (!refTargets(t, seat, c).includes(a.to)) return null;
    refPut(t, c, a.to);
    t.flip = null; t.step = 'own';
    info.card = c; info.to = a.to;
  } else return null;
  if (!p.down.length && !p.up.length && t.step === 'own') {
    t.finished.push(seat);
    if (t.winner === null) t.winner = seat;
    info.out = true;
    const left = t.players.map((_, i) => i).filter((i) => !t.finished.includes(i));
    if (left.length === 1) {
      t.phase = 'over'; t.loser = left[0]; t.turn = -1; t.step = null; t.flip = null; info.over = true;
    } else endTurn = true;
  }
  if (endTurn && t.phase === 'play') { t.turn = refNext(t, seat); t.step = 'own'; t.flip = null; }
  return { s: t, info };
}
function refLegal(s, seat) {
  if (s.phase !== 'play' || seat !== s.turn || s.finished.includes(seat)) return [];
  const p = s.players[seat], acts = [];
  if (s.step === 'own') {
    if (p.up.length) refTargets(s, seat, last(p.up)).forEach((to) => acts.push({ t: 'up', to }));
    acts.push({ t: 'flip' });
  } else refTargets(s, seat, s.flip).forEach((to) => acts.push({ t: 'place', to }));
  return acts;
}
/* Spielrelevanter Zustand (ohne seq/ev) als Text – schneller Vergleich. */
function sig(s) {
  return JSON.stringify([s.players.map((p) => [p.down, p.up]), s.table, s.step, s.flip, s.turn, s.phase,
    s.finished, s.winner, s.loser, s.draw]);
}
/* Prüft s.ev des Regelkerns gegen info des Referenzmodells. */
function checkEv(s, info, seq) {
  const ev = s.ev;
  assert.equal(ev.seq, seq, 'ev.seq');
  assert.equal(ev.act || ev.t, info.kind, 'ev-Art');
  assert.equal(ev.seat, info.seat);
  assert.equal(ev.card, info.card);
  assert.equal(ev.to, info.to);
  assert.equal(!!ev.recycle, info.recycle, 'recycle');
  if (info.kind === 'flip') {
    assert.equal(!!ev.forced, info.to !== null, 'forced');
    assert.deepEqual(ev.choose || null, info.choose, 'choose');
    assert.equal(!!ev.end, info.end, 'end');
  }
  assert.equal(!('auto' in ev), true, 'ev.auto ist für den Zeitablauf (net.js) reserviert');
  if (info.over) {
    assert.equal(ev.t, 'over');
    assert.equal(ev.place, s.finished.length);
    assert.equal(ev.loser, s.loser);
    assert.equal(ev.winner, s.winner);
  } else if (info.out) {
    assert.equal(ev.t, 'out');
    assert.equal(ev.place, s.finished.length);
    assert.equal(ev.next, s.turn);
  } else {
    assert.equal(ev.t, info.kind);
    if (info.end) assert.equal(ev.next, s.turn);
    else assert.equal('next' in ev, false, 'next nur bei Zugwechsel');
  }
}

/* ---------- Testhilfen ---------- */
/* Testzustand von Hand: down/up je Platz (oberste = letzte), table als Kartenlisten je Stapel. */
function custom(o) {
  const n = (o.down || o.up).length;
  const s = E.createGame(people(n), { rng: mulberry32(7), startBy: 'set', startSeat: 0 });
  s.players.forEach((p, i) => {
    p.down = ((o.down && o.down[i]) || []).slice();
    p.up = ((o.up && o.up[i]) || []).slice();
  });
  s.table = (o.table || []).map((cs) => ({ s: S(cs[0]), cards: cs.slice() }));
  s.turn = o.turn || 0;
  s.finished = (o.finished || []).slice();
  s.winner = s.finished.length ? s.finished[0] : null;
  s.step = o.step || 'own';
  s.flip = o.flip || null;
  return s;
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
/* Sicht verrät keine verdeckte Karte und keine Karte unter der obersten offenen. */
function checkView(s, seat) {
  const v = E.viewFor(s, seat), txt = JSON.stringify(v);
  const hidden = new Set();
  s.players.forEach((p) => { p.down.forEach((c) => hidden.add(c)); p.up.slice(0, -1).forEach((c) => hidden.add(c)); });
  const m = txt.match(/"[SHDCshdc]\d{1,2}"/g) || [];
  for (const q of m) assert.equal(hidden.has(q.slice(1, -1)), false, 'Sicht von ' + seat + ' verrät ' + q);
  v.players.forEach((vp, i) => {
    const p = s.players[i];
    assert.equal(vp.down, p.down.length);
    assert.equal(vp.up, p.up.length);
    assert.equal(vp.top, last(p.up));
  });
  return v;
}
const sameSet = (a, b) => assert.deepEqual(sorted(a.map((x) => JSON.stringify(x))), sorted(b.map((x) => JSON.stringify(x))));

/* ---------- Grundlagen ---------- */
test('Decks: Automatik immer 1 Deck, Wahl 1/1,5/2, höchstens 8 Spieler, keine Joker', () => {
  assert.equal(E.id, 'tartib');
  assert.equal(globalThis.TartibEngine, E);
  assert.deepEqual(E.DECK_OPTS, ['auto', 1, 1.5, 2]);
  for (let n = 2; n <= 8; n++) {
    assert.equal(E.decksFor(n), 1);
    assert.equal(E.deckFor(n, 'auto'), 1);
    assert.equal(E.deckFor(n), 1);
    assert.equal(E.deckFor(n, 1.5), 1.5);
    assert.equal(E.deckFor(n, '2'), 2);
    assert.equal(E.deckFor(n, 36), 1);
  }
  assert.equal(E.maxPlayers(), 8);
  assert.equal(E.maxPlayers(2), 8);
  assert.throws(() => E.createGame(people(1)));
  assert.throws(() => E.createGame(people(9)));
  for (const [want, size] of [['auto', 52], [1, 52], [1.5, 78], [2, 104], [undefined, 52]]) {
    const s = E.createGame(people(3), { rng: mulberry32(3), decks: want });
    assert.equal(s.cards, size);
    assert.equal(allCards(s).length, size);
    assert.equal(new Set(allCards(s)).size, size, 'keine Karte doppelt');
    allCards(s).forEach((c) => { assert.match(c, /^[SHDCshdc]([2-9]|1[0-4])$/); assert.equal(E.isJoker(c), false); });
  }
  assert.equal(E.createGame(people(3), { rng: mulberry32(3), deck: 2 }).decks, 2, 'opts.deck geht auch');
  // 1,5 Decks: + ♥ und ♦ eines zweiten Decks komplett (klein geschrieben) – jede Zusatzkarte hat ihre eigene Reihe
  // ab der 2. (Nicht wie KARMA mit zufälligen Zusatzkarten je Rang: die könnten nie auf den Tisch.)
  for (let seed = 1; seed < 10; seed++) {
    const cs = sorted(allCards(E.createGame(people(4), { rng: mulberry32(seed), decks: 1.5 })));
    assert.deepEqual(cs, sorted(refDeck(1.5)));
    assert.equal(cs.filter((c) => c[0] === 'h').length, 13);
    assert.equal(cs.filter((c) => c[0] === 'd').length, 13);
    assert.equal(cs.filter((c) => 'sc'.includes(c[0])).length, 0);
  }
  assert.equal(E.rank('h14'), 14); assert.equal(E.suit('h14'), 'H'); assert.equal(E.rank('S2'), 2);
  assert.equal(E.startPlay(E.createGame(people(2))).ok, false, 'keine Tauschphase');
});

test('Austeilen: reihum, der Startplatz bekommt die letzte Karte; Verteilung bei ungleicher Zahl', () => {
  for (const decks of [1, 1.5, 2]) for (let n = 2; n <= 8; n++) for (let start = 0; start < n; start++) {
    const seed = 100 * n + start + decks * 7;
    const s = E.createGame(people(n), { rng: mulberry32(seed), decks, startBy: 'set', startSeat: start });
    const rng = mulberry32(seed), deck = refShuffle(refDeck(decks), rng), L = deck.length;
    // Karte i an den Platz, der so liegt, dass die letzte (L-1) beim Startplatz landet; jede neue Karte oben.
    const want = Array.from({ length: n }, () => []);
    for (let i = L - 1, q = start; i >= 0; i--, q = (q - 1 + n) % n) want[q].unshift(deck[i]);
    s.players.forEach((p, i) => { assert.deepEqual(p.down, want[i], 'verdeckter Stapel ' + i); assert.deepEqual(p.up, []); });
    assert.equal(last(s.players[start].down), deck[L - 1], 'Startplatz hat die letzte Karte oben');
    // Verteilung: Startplatz und die (L % n − 1) Plätze davor haben eine Karte mehr.
    const extra = L % n, base = Math.floor(L / n);
    for (let k = 0; k < n; k++) {
      const seat = (start - k + n) % n;
      assert.equal(s.players[seat].down.length, base + (extra && k < extra ? 1 : 0), 'Karten von Platz ' + seat);
    }
    assert.equal(s.turn, start);
    assert.equal(s.startSeat, start);
    assert.equal(s.phase, 'play');
    assert.equal(s.step, 'own');
    assert.equal(s.holdStart, false);
    assert.ok(s.players.every((p) => p.ready === false));
    assert.deepEqual(s.ev, { seq: 1, t: 'deal', start, startBy: 'set', decks, cards: L, counts: s.players.map((p) => p.down.length) });
  }
  // 52 auf 6: 9/9/9/9/8/8 – mit Start 3 haben 3, 2, 1, 0 je 9.
  const s6 = E.createGame(people(6), { rng: mulberry32(1), startBy: 'set', startSeat: 3 });
  assert.deepEqual(s6.players.map((p) => p.down.length), [9, 9, 9, 9, 8, 8]);
  const s6b = E.createGame(people(6), { rng: mulberry32(1), startBy: 'set', startSeat: 1 });
  assert.deepEqual(s6b.players.map((p) => p.down.length), [9, 9, 8, 8, 9, 9]);
});

test('Wer fängt an: set, loser, after (+1, auch über das Ende), random; ungültiger startSeat → ausgelost', () => {
  const g = (o) => E.createGame(people(4), Object.assign({ rng: mulberry32(9) }, o));
  let s = g({ startBy: 'set', startSeat: 2 }); assert.equal(s.turn, 2); assert.equal(s.startBy, 'set');
  s = g({ startBy: 'loser', startSeat: 1 }); assert.equal(s.turn, 1); assert.equal(s.startBy, 'loser');
  s = g({ startBy: 'after', startSeat: 1 }); assert.equal(s.turn, 2); assert.equal(s.startBy, 'after');
  s = g({ startBy: 'after', startSeat: 3 }); assert.equal(s.turn, 0); assert.equal(s.startSeat, 0);
  s = g({ startSeat: 3 }); assert.equal(s.turn, 3); assert.equal(s.startBy, 'set', 'ohne startBy gilt der Sitz');
  assert.equal(last(s.players[3].down) !== null, true);
  for (const bad of [undefined, -1, 4, 1.5, '2', null]) {
    s = g({ startBy: 'set', startSeat: bad });
    assert.equal(s.startBy, 'random');
    assert.ok(s.turn >= 0 && s.turn < 4);
    assert.equal(s.startSeat, s.turn);
    assert.equal(s.ev.start, s.turn);
  }
  // random verteilt über alle Plätze; der Startplatz hat immer die letzte Karte (meiste Karten).
  const seen = new Set();
  for (let seed = 1; seed < 80; seed++) {
    s = E.createGame(people(3), { rng: mulberry32(seed), startBy: 'random', startSeat: 0 });
    assert.equal(s.startBy, 'random');
    seen.add(s.turn);
    assert.equal(s.players[s.turn].down.length, 18, '52 auf 3: der Startplatz hat 18');
  }
  assert.equal(seen.size, 3);
});

/* ---------- Regeln in gezielten Lagen ---------- */
test('Eine 2 eröffnet sofort einen Tischstapel (automatisch), auch wenn sie sonst nirgends hinkann', () => {
  const s = custom({ down: [['H9', 'S2'], ['C5']], up: [[], ['D14']] });
  let ev = act(s, 0, { t: 'flip' });
  assert.deepEqual(ev, { t: 'flip', seat: 0, card: 'S2', to: 'T', forced: true, seq: 2 });
  assert.deepEqual(s.table, [{ s: 'S', cards: ['S2'] }]);
  assert.equal(s.turn, 0, 'nach passender Karte weiter');
  assert.equal(s.step, 'own');
  // zweite 2 einer anderen Farbe: zweiter Stapel
  s.players[0].down.push('D2');
  act(s, 0, { t: 'flip' });
  assert.deepEqual(s.table.map((x) => x.s), ['S', 'D']);
  // eine 2 geht nie zu einem Gegner – auch nicht, wenn (künstlich) jemand eine 2 oder ein Ass oben hat
  const t = custom({ down: [['H2'], []], up: [['C9'], ['S14']] });
  assert.deepEqual(E.targets(t, 0, 'H2'), ['T']);
  assert.deepEqual(E.targets(t, 0, 'h2'), ['T']);
});

test('Tisch: gleiche Farbe genau eins höher; Ass macht den Stapel voll', () => {
  const s = custom({ down: [[], []], up: [['H4'], ['C9']], table: [['H2', 'H3'], ['S2', 'S3', 'S4']] });
  assert.deepEqual(E.targets(s, 0, 'H4'), ['T']);
  assert.deepEqual(E.targets(s, 0, 'H5'), []);
  assert.deepEqual(E.targets(s, 0, 'D3'), [], 'falsche Farbe');
  assert.deepEqual(E.targets(s, 0, 'S5'), ['T']);
  assert.deepEqual(E.targets(s, 0, 's5'), ['T'], 'zweites Deck gleiche Farbe');
  const full = custom({ down: [[], []], up: [[], []], table: [['C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'C11', 'C12', 'C13', 'C14']] });
  for (const c of ['C2', 'C14', 'c14', 'C3']) assert.ok(!E.targets(full, 0, c).includes('T') || R(c) === 2, c);
});

test('Gegnern auflegen: genau eins höher, Farbe egal; nur auf die oberste offene Karte; nie auf sich selbst', () => {
  const s = custom({ down: [[], ['C3'], ['C4'], ['C5']], up: [['S7'], ['H7'], ['D8'], []] });
  assert.deepEqual(E.targets(s, 0, 'S8'), [1], '8 auf 7, Farbe egal; eigene 7 zählt nicht; Platz 3 ohne offene Karte nie');
  assert.deepEqual(E.targets(s, 0, 'H8'), [1]);
  assert.deepEqual(E.targets(s, 0, 'C9'), [2]);
  assert.deepEqual(E.targets(s, 0, 'C10'), [], 'zwei höher passt nicht');
  assert.deepEqual(E.targets(s, 0, 'C7'), [], 'gleich hoch passt nicht');
  assert.deepEqual(E.targets(s, 0, 'C6'), [], 'tiefer passt nicht');
  assert.deepEqual(E.targets(s, 2, 'S8'), [0, 1], 'mehrere Gegner in Sitzreihenfolge');
  // nur die oberste offene Karte zählt
  s.players[1].up = ['H9', 'H7'];
  assert.deepEqual(E.targets(s, 0, 'S10'), []);
  // Ass auf König
  s.players[1].up = ['S13'];
  assert.deepEqual(E.targets(s, 0, 'h14'), [1]);
  // Ausgeschiedene bekommen nichts (künstlich mit offener Karte)
  s.finished = [1];
  assert.deepEqual(E.targets(s, 0, 'h14'), []);
});

test('Aufgedeckte Karte mit genau einem Ziel wird automatisch gelegt (Pflicht), mit keinem Ziel endet der Zug', () => {
  const s = custom({ down: [['D3', 'C11', 'S9'], ['H5'], ['C6']], up: [[], ['H8'], ['C2']] });
  let ev = act(s, 0, { t: 'flip' });
  assert.deepEqual(ev, { t: 'flip', seat: 0, card: 'S9', to: 1, forced: true, seq: 2 });
  assert.deepEqual(s.players[1].up, ['H8', 'S9']);
  assert.equal(s.turn, 0);
  ev = act(s, 0, { t: 'flip' });   // C11 passt nirgends
  assert.deepEqual(ev, { t: 'flip', seat: 0, card: 'C11', to: null, end: true, next: 1, seq: 3 });
  assert.deepEqual(s.players[0].up, ['C11']);
  assert.deepEqual(s.players[0].down, ['D3']);
  assert.equal(s.turn, 1);
  assert.equal(s.step, 'own');
  rejects(s, 0, { t: 'flip' }, 'nicht mehr dran');
});

test('Mehrere Ziele: Schritt „place“, Wahl frei; up/flip gesperrt, falsche Ziele abgelehnt', () => {
  const s = custom({ down: [['D3', 'H8'], ['H5'], ['C6']], up: [['S4'], ['C7'], ['S7']], table: [['H2', 'H3', 'H4', 'H5', 'H6', 'H7']] });
  let ev = act(s, 0, { t: 'flip' });
  assert.deepEqual(ev, { t: 'flip', seat: 0, card: 'H8', to: null, choose: ['T', 1, 2], seq: 2 });
  assert.equal(s.step, 'place');
  assert.equal(s.flip, 'H8');
  assert.equal(E.viewFor(s, 0).players[0].n, 3, 'die aufgedeckte Karte zählt noch mit');
  rejects(s, 0, { t: 'flip' }, 'erst legen');
  rejects(s, 0, { t: 'up', to: 'T' }, 'erst legen');
  rejects(s, 0, { t: 'place', to: 0 }, 'nicht auf sich selbst');
  rejects(s, 0, { t: 'place', to: '1' }, 'Sitz als Text');
  rejects(s, 0, { t: 'place' }, 'ohne Ziel');
  rejects(s, 1, { t: 'place', to: 2 }, 'nicht dran');
  rejects(s, 0, { t: 'place', to: 2, card: 'D3' }, 'veraltete Aktion: nicht die aufgedeckte Karte');
  assert.deepEqual(E.legalActions(s, 0), [{ t: 'place', to: 'T' }, { t: 'place', to: 1 }, { t: 'place', to: 2 }]);
  ev = act(s, 0, { t: 'place', to: 2, card: 'H8' });
  assert.deepEqual(ev, { t: 'place', seat: 0, card: 'H8', to: 2, seq: 3 });
  assert.deepEqual(s.players[2].up, ['S7', 'H8']);
  assert.equal(s.step, 'own');
  assert.equal(s.flip, null);
  assert.equal(s.turn, 0);
  rejects(s, 0, { t: 'place', to: 'T' }, 'nichts mehr zu legen');
});

test('Eigene offene Karte: freiwillig, mehrmals, Ziel immer frei wählbar (auch bei nur einem Ziel)', () => {
  const s = custom({ down: [['C13'], ['H5'], ['C6']], up: [['D5', 'S3', 'H4'], ['S3'], ['C9']], table: [['H2', 'H3']] });
  assert.deepEqual(E.legalActions(s, 0), [{ t: 'up', to: 'T' }, { t: 'up', to: 1 }, { t: 'flip' }]);
  rejects(s, 0, { t: 'up', to: 2 }, 'passt dort nicht');
  rejects(s, 0, { t: 'up', to: 'T', card: 'S3' }, 'nicht die oberste');
  rejects(s, 0, { t: 'up' }, 'Ziel fehlt');
  let ev = act(s, 0, { t: 'up', to: 'T', card: 'H4' });
  assert.deepEqual(ev, { t: 'up', seat: 0, card: 'H4', to: 'T', seq: 2 });
  assert.deepEqual(s.table[0].cards, ['H2', 'H3', 'H4']);
  // S3 passt nirgends: nur flip
  assert.deepEqual(E.legalActions(s, 0), [{ t: 'flip' }]);
  rejects(s, 0, { t: 'up', to: 'T' }, 'S3 passt nirgends');
  // auch ein einziges Ziel muss gewählt werden; spielen ist freiwillig
  const t = custom({ down: [['C13'], ['H5']], up: [['S4'], ['D3']] });
  assert.deepEqual(E.legalActions(t, 0), [{ t: 'up', to: 1 }, { t: 'flip' }]);
  act(t, 0, { t: 'flip' });   // freiwillig: trotz passender offener Karte aufdecken
  assert.equal(t.turn, 1, 'C13 passt nirgends, Zug vorbei');
  assert.deepEqual(t.players[0].up, ['S4', 'C13']);
});

test('Verdeckter Stapel leer: eigener offener Stapel wird ungemischt umgedreht (unterste offene zuerst)', () => {
  const s = custom({ down: [[], ['H5']], up: [['C9', 'D11', 'S13'], ['H3']] });
  let ev = act(s, 0, { t: 'flip' });   // down = [S13, D11, C9] → C9 aufgedeckt, passt nirgends
  assert.deepEqual(ev, { t: 'flip', seat: 0, card: 'C9', to: null, recycle: true, end: true, next: 1, seq: 2 });
  assert.deepEqual(s.players[0].down, ['S13', 'D11']);
  assert.deepEqual(s.players[0].up, ['C9']);
  // weiter: Platz 1 deckt auf, dann wieder 0: D11, S13 in dieser Reihenfolge
  act(s, 1, { t: 'flip' });
  ev = act(s, 0, { t: 'flip' });
  assert.equal(ev.card, 'D11');
  assert.equal(ev.recycle, undefined);
  // umgedreht wird auch mitten im Zug, und die umgedrehte Karte kann passen
  const t = custom({ down: [[], ['H5']], up: [['H3', 'C8'], ['D7']], table: [['H2']] });
  ev = act(t, 0, { t: 'up', to: 1 });   // C8 auf D7
  ev = act(t, 0, { t: 'up', to: 'T' }); // H3 auf den Tisch → keine Karten mehr: raus (zu zweit: Ende)
  assert.equal(ev.t, 'over');
  const u = custom({ down: [[], ['H5']], up: [['H3', 'S10', 'C8'], ['D7']], table: [['H2']] });
  act(u, 0, { t: 'up', to: 1 });        // C8 → Platz 1; up = [H3, S10]
  ev = act(u, 0, { t: 'flip' });        // down = [S10, H3] → H3 passt genau auf den Tisch
  assert.deepEqual(ev, { t: 'flip', seat: 0, card: 'H3', to: 'T', recycle: true, forced: true, seq: 3 });
  assert.deepEqual(u.players[0].down, ['S10']);
  assert.deepEqual(u.players[0].up, []);
});

test('Ausscheiden mitten im Zug (up, flip, place) – Platz, Zugwechsel, Ausgeschiedene werden übersprungen', () => {
  // per up
  let s = custom({ down: [[], ['H5'], ['C6'], ['D6']], up: [['S3'], [], ['C9'], ['D2']], table: [['S2']] });
  let ev = act(s, 0, { t: 'up', to: 'T' });
  assert.deepEqual(ev, { t: 'out', act: 'up', seat: 0, card: 'S3', to: 'T', place: 1, next: 1, seq: 2 });
  assert.deepEqual(s.finished, [0]);
  assert.equal(s.winner, 0);
  assert.equal(s.turn, 1);
  assert.equal(s.phase, 'play');
  rejects(s, 0, { t: 'flip' }, 'schon raus');
  assert.equal(E.botAction(s, 0), null);
  // per flip (automatisch gelegt), Zug geht am Ausgeschiedenen vorbei
  s = custom({ down: [['C5'], ['H5'], ['C10'], ['D6']], up: [[], [], ['C9'], ['D2']], finished: [1] });
  s.players[1].down = [];
  ev = act(s, 0, { t: 'flip' });   // C5 passt nirgends
  assert.equal(ev.next, 2, 'Platz 1 ist raus und wird übersprungen');
  ev = act(s, 2, { t: 'flip' });   // C10 passt nirgends (auf die eigene C9 geht nicht)
  assert.equal(ev.next, 3);
  s.players[3].down = ['S11'];
  s.players[3].up = [];
  assert.deepEqual(s.players[2].up, ['C9', 'C10']);
  ev = act(s, 3, { t: 'flip' });   // S11 auf C10 (Platz 2) – einziges Ziel → raus
  assert.deepEqual(ev, { t: 'out', act: 'flip', seat: 3, card: 'S11', to: 2, forced: true, place: 2, next: 0, seq: 4 });
  // per place (mehrere Ziele)
  s = custom({ down: [['H8'], ['H5'], ['C6']], up: [['D2'], ['C7'], ['S7']] });
  s.players[0].up = [];
  act(s, 0, { t: 'flip' });
  assert.equal(s.step, 'place');
  ev = act(s, 0, { t: 'place', to: 1 });
  assert.deepEqual(ev, { t: 'out', act: 'place', seat: 0, card: 'H8', to: 1, place: 1, next: 1, seq: 3 });
  assert.equal(s.step, 'own');
  assert.equal(s.flip, null);
});

test('Spielende: der Letzte verliert, winner = erster Ausgeschiedener, danach geht nichts mehr', () => {
  const s = custom({ down: [[], ['H5'], ['C6']], up: [['S3'], [], ['C9']], table: [['S2']], finished: [1] });
  s.players[1].down = [];
  const ev = act(s, 0, { t: 'up', to: 'T' });
  assert.deepEqual(ev, { t: 'over', act: 'up', seat: 0, card: 'S3', to: 'T', place: 2, loser: 2, winner: 1, seq: 2 });
  assert.equal(s.phase, 'over');
  assert.equal(s.loser, 2);
  assert.equal(s.winner, 1);
  assert.deepEqual(s.finished, [1, 0]);
  assert.equal(s.draw, false);
  assert.equal(s.turn, -1);
  assert.equal(s.step, null);
  assert.deepEqual(E.clockSeats(s), []);
  for (let i = 0; i < 3; i++) {
    assert.equal(E.botAction(s, i), null);
    assert.equal(E.autoAction(s, i), null);
    assert.deepEqual(E.legalActions(s, i), []);
    rejects(s, i, { t: 'flip' }, 'vorbei');
  }
  const v = E.viewFor(s, 2);
  assert.equal(v.my.step, null);
  assert.equal(v.loser, 2);
  // zu zweit
  const t = custom({ down: [['H5'], []], up: [[], ['C2']], turn: 1, table: [['C2']] });
  t.players[1].up = ['C3'];
  act(t, 1, { t: 'up', to: 'T' });
  assert.equal(t.phase, 'over');
  assert.equal(t.loser, 0);
  assert.equal(t.winner, 1);
});

test('2 Decks: zwei Stapel pro Farbe, beide wachsen unabhängig', () => {
  const s = custom({ down: [['h3', 'H3', 'h2', 'H2'], ['C5']], up: [[], ['D9']] });
  act(s, 0, { t: 'flip' }); act(s, 0, { t: 'flip' });
  assert.deepEqual(s.table, [{ s: 'H', cards: ['H2'] }, { s: 'H', cards: ['h2'] }]);
  act(s, 0, { t: 'flip' });   // H3 → erster passender Stapel
  assert.deepEqual(s.table, [{ s: 'H', cards: ['H2', 'H3'] }, { s: 'H', cards: ['h2'] }]);
  act(s, 0, { t: 'flip' });   // h3 → nur noch der zweite passt
  assert.deepEqual(s.table, [{ s: 'H', cards: ['H2', 'H3'] }, { s: 'H', cards: ['h2', 'h3'] }]);
  const g = E.createGame(people(8), { rng: mulberry32(5), decks: 2 });
  assert.equal(allCards(g).filter((c) => R(c) === 2).length, 8);
});

test('Ungültige Aktionen verändern nie den Zustand', () => {
  const s = custom({ down: [['H5'], ['C6']], up: [['S9'], ['D8']] });
  for (const a of [null, 5, 'flip', {}, { t: 'x' }, { t: 'up', to: 0 }, { t: 'up', to: 3 }, { t: 'up', to: 'T' },
    { t: 'place', to: 1 }, { t: 'up', to: 1, card: 'H5' }]) rejects(s, 0, a, 'Müll');
  for (const seat of [-1, 2, 1.5, '0', null]) rejects(s, seat, { t: 'flip' }, 'falscher Platz ' + seat);
  rejects(s, 1, { t: 'flip' }, 'nicht dran');
});

/* ---------- Sicht, Uhr, Bots ---------- */
test('viewFor: Zählungen und oberste offene Karte für alle, verdeckt nie; my nur für den Spieler am Zug; Zuschauer', () => {
  const s = custom({ down: [['H5', 'H9'], ['C6', 'C7', 'C8']], up: [['S9', 'D3'], ['D2']], table: [['D2']] });
  s.players[1].up = ['S5', 'C2'];
  const v = checkView(s, 0);
  assert.equal(v.game, 'tartib');
  assert.deepEqual(v.players[0], { name: 'P0', bot: false, ready: false, down: 2, up: 2, top: 'D3', n: 4, out: false, place: 0 });
  assert.deepEqual(v.players[1], { name: 'P1', bot: false, ready: false, down: 3, up: 2, top: 'C2', n: 5, out: false, place: 0 });
  assert.deepEqual(v.table, [{ s: 'D', cards: ['D2'], top: 'D2' }]);
  assert.deepEqual(v.my, { step: 'own', canFlip: true, upCard: 'D3', upTargets: ['T', 1], flip: null, placeTargets: [] });
  assert.deepEqual(v.clock, [0]);
  assert.equal(v.you, 0);
  const v1 = checkView(s, 1);
  assert.deepEqual(v1.my, { step: null, canFlip: false, upCard: 'C2', upTargets: [], flip: null, placeTargets: [] });
  const sp = checkView(s, -1);
  assert.equal(sp.my, null);
  assert.equal(sp.you, -1);
  // Sicht ist eine Kopie
  v.table[0].cards.push('X'); v.ev.t = 'kaputt'; v.finished.push(9);
  assert.deepEqual(s.table[0].cards, ['D2']);
  assert.equal(s.ev.t, 'deal');
  assert.deepEqual(s.finished, []);
  // Namen, Bots, Deck, mixed, „Wer fängt an?“ werden durchgereicht
  const g = E.createGame([{ name: 'Ana' }, { name: 'Bot Ben', bot: true }], { rng: mulberry32(2), decks: 1.5, mixed: true, startBy: 'loser', startSeat: 1 });
  const gv = E.viewFor(g, 0);
  assert.equal(gv.players[1].bot, true); assert.equal(gv.players[0].name, 'Ana');
  assert.equal(gv.decks, 1.5); assert.equal(gv.cards, 78); assert.equal(gv.mixed, true);
  assert.equal(gv.startBy, 'loser'); assert.equal(gv.startSeat, 1); assert.equal(gv.turn, 1);
  assert.deepEqual(gv.ev, g.ev);
  assert.equal(JSON.stringify(gv).match(/"[SHDCshdc]\d{1,2}"/g), null, 'zu Beginn ist keine Karte sichtbar');
});

test('clockSeats, botAction und autoAction (smart-Bot des Simulators)', () => {
  // eigene offene Karte zuerst, Ziel: Tisch, wenn das die nächste eigene Karte freispielt
  let s = custom({ down: [['C13'], ['H5'], ['C6']], up: [['H5', 'H4'], ['S3'], ['D3']], table: [['H2', 'H3']] });
  assert.deepEqual(E.clockSeats(s), [0]);
  assert.deepEqual(E.botAction(s, 0), { t: 'up', to: 'T' });
  assert.deepEqual(E.autoAction(s, 0), { t: 'up', to: 'T' });
  assert.equal(E.autoAction(s, 1), null, 'nur wer dran ist');
  assert.equal(E.botAction(s, 1), null);
  // sonst zum Gegner mit den wenigsten Karten (Gleichstand: kleiner Platz)
  s = custom({ down: [['C13'], ['H5', 'H6'], ['C6']], up: [['S9', 'H4'], ['S3'], ['D3']], table: [['H2', 'H3']] });
  assert.deepEqual(E.botAction(s, 0), { t: 'up', to: 2 });
  s.players[2].down.push('C7');
  assert.deepEqual(E.botAction(s, 0), { t: 'up', to: 1 }, 'Gleichstand → kleinerer Platz');
  // nur Tisch → Tisch; nichts passt → aufdecken
  s = custom({ down: [['C13'], ['H5']], up: [['H4'], ['S9']], table: [['H2', 'H3']] });
  assert.deepEqual(E.botAction(s, 0), { t: 'up', to: 'T' });
  s = custom({ down: [['C13'], ['H5']], up: [['H6'], ['S9']], table: [['H2', 'H3']] });
  assert.deepEqual(E.botAction(s, 0), { t: 'flip' });
  // Schritt place: Vergleich mit der obersten offenen Karte (nicht der darunter)
  s = custom({ down: [['H4'], ['H5'], ['C6']], up: [['H5'], ['S3'], ['D3']], table: [['H2', 'H3']] });
  act(s, 0, { t: 'flip' });
  assert.equal(s.step, 'place');
  assert.deepEqual(E.botAction(s, 0), { t: 'place', to: 'T' });
  s.players[0].up = ['C5'];
  assert.deepEqual(E.autoAction(s, 0), { t: 'place', to: 1 });
  // deterministisch: rng egal
  assert.deepEqual(E.botAction(s, 0, () => 0.99), E.botAction(s, 0, () => 0));
});

/* ---------- Zufallspartien gegen das Referenzmodell ---------- */
function randomGame(n, decks, seed, opts) {
  const rng = mulberry32(seed);
  const s = E.createGame(people(n), { rng, decks, startBy: 'random' });
  const deck0 = sorted(allCards(s));
  let steps = 0;
  while (s.phase === 'play' && steps < 5000) {
    steps++;
    const seat = s.turn;
    const legal = refLegal(s, seat);
    if (opts.compareLegal) sameSet(E.legalActions(s, seat), legal);
    // ungültige Proben
    if (rng() < opts.probe) {
      const other = Math.floor(rng() * n);
      const probes = [
        { t: 'up', to: Math.floor(rng() * (n + 1)) }, { t: 'up', to: 'T' }, { t: 'place', to: 'T' },
        { t: 'place', to: Math.floor(rng() * n) }, { t: 'flip' }, { t: 'up', to: 'T', card: 'S14' }
      ];
      const pa = probes[Math.floor(rng() * probes.length)], ps = rng() < 0.5 ? other : seat;
      const ref = refApply(s, ps, pa), before = JSON.stringify(s);
      if (!ref) {
        const r = E.applyAction(s, ps, pa);
        assert.equal(r.ok, false, 'Probe ' + JSON.stringify(pa) + ' von ' + ps + ' müsste abgelehnt werden');
        assert.equal(JSON.stringify(s), before);
        continue;
      }
    }
    // Wahl: eigene offene Karte mit Wahrscheinlichkeit pUp, sonst aufdecken / legen
    const ups = legal.filter((a) => a.t === 'up'), rest = legal.filter((a) => a.t !== 'up');
    const a = ups.length && rng() < opts.pUp ? ups[Math.floor(rng() * ups.length)] : rest[Math.floor(rng() * rest.length)];
    const ref = refApply(s, seat, a);
    assert.ok(ref, 'Referenz: Aktion aus refLegal muss gehen');
    const seq = s.seq;
    const r = E.applyAction(s, seat, a);
    assert.ok(r.ok, 'Regelkern lehnt ab: ' + JSON.stringify(a) + ' ' + r.err);
    assert.equal(sig(s), sig(ref.s), 'Folgezustand wie Referenz nach ' + JSON.stringify(a));
    assert.equal(s.seq, seq + 1);
    checkEv(s, ref.info, seq + 1);
    assert.deepEqual(sorted(allCards(s)), deck0, 'Karten erhalten');
    if (rng() < opts.view) checkView(s, Math.floor(rng() * (n + 1)) - 1);
  }
  assert.equal(s.phase, 'over', 'Zufallspartie endet (' + n + ' Spieler, ' + decks + ' Decks, Seed ' + seed + ')');
  assert.equal(s.finished.length, n - 1);
  assert.equal(new Set([...s.finished, s.loser]).size, n);
  assert.equal(s.winner, s.finished[0]);
  checkView(s, -1);
  return steps;
}

test('Zufallspartien (2–8 Spieler, 1/1,5/2 Decks): Legalität, Folgezustand und ev wie Referenz, Karten erhalten, Ende', () => {
  let games = 0, steps = 0;
  for (const decks of [1, 1.5, 2]) for (let n = 2; n <= 8; n++) {
    const k = decks === 1 ? 10 : 5;
    for (let g = 0; g < k; g++) {
      steps += randomGame(n, decks, 1 + g * 977 + n * 31 + decks * 7, { probe: 0.15, pUp: [0.3, 0.7, 1][g % 3], view: 0.1, compareLegal: g % 2 === 0 });
      games++;
    }
  }
  assert.ok(games >= 140, games + ' Partien');
  assert.ok(steps > 20000, steps + ' Schritte');
});

test('Nur Bots / nur Zeitablauf: alle Spielerzahlen und Decks enden; jeder Vorschlag ist legal', () => {
  for (const fn of ['botAction', 'autoAction']) for (const decks of [1, 1.5, 2]) for (let n = 2; n <= 8; n++) {
    for (let g = 0; g < 4; g++) {
      const s = E.createGame(people(n), { rng: mulberry32(g * 13 + n + decks * 100), decks });
      const deck0 = sorted(allCards(s));
      let k = 0;
      while (s.phase === 'play') {
        assert.ok(++k < 20000, 'Partie hängt');
        for (let i = 0; i < n; i++) if (i !== s.turn) assert.equal(E[fn](s, i), null);
        const a = E[fn](s, s.turn);
        assert.ok(refApply(s, s.turn, a), fn + ' schlägt Ungültiges vor: ' + JSON.stringify(a));
        assert.ok(E.applyAction(s, s.turn, a).ok);
      }
      assert.deepEqual(sorted(allCards(s)), deck0);
      assert.equal(s.finished.length, n - 1);
    }
  }
});

/* ---------- Nachimplementierung des Simulators ---------- */
/* Wie playGame in sim/tartib.mjs (rule.load 'plus1', ownUp true, alle Bots 'smart'): austeilen i % n, Starter
 * (L-1) % n, Zug = eigene offene Karten spielen solange möglich, dann aufdecken; leer → offenen Stapel umdrehen.
 * Liefert die Spur aller Kartenbewegungen und die Platzierung. */
function simGame(n, decks, seed) {
  const rand = mulberry32(seed);
  const cards = refShuffle(refDeck(decks), rand);
  const players = Array.from({ length: n }, () => ({ down: [], up: [], place: 0 }));
  cards.forEach((c, i) => players[i % n].down.push(c));
  const st = { players, table: [] };
  const trace = [], places = [];
  const count = (p) => p.down.length + p.up.length;
  const fitsTable = (c) => R(c) === 2 || st.table.some((f) => f.s === S(c) && f.r === R(c) - 1);
  const dests = (me, c) => {
    const out = [];
    if (fitsTable(c)) out.push('T');
    if (R(c) === 2) return out;
    for (let i = 0; i < n; i++) {
      const o = players[i], t = last(o.up);
      if (i !== me && !o.place && t && R(c) === R(t) + 1) out.push(i);
    }
    return out;
  };
  const smart = (me, c, opts, fromUp) => {
    const p = players[me], opps = opts.filter((o) => o !== 'T');
    if (opts.includes('T')) {
      const next = fromUp ? p.up[p.up.length - 2] : last(p.up);
      if (next && S(next) === S(c) && R(next) === R(c) + 1) return 'T';
      if (!opps.length) return 'T';
    }
    opps.sort((a, b) => count(players[a]) - count(players[b]));
    return opps[0];
  };
  const play = (me, c, fromUp) => {
    const opts = dests(me, c);
    if (!opts.length) return false;
    const d = smart(me, c, opts, fromUp);
    if (fromUp) players[me].up.pop();
    if (d === 'T') {
      if (R(c) === 2) st.table.push({ s: S(c), r: 2 });
      else st.table.find((f) => f.s === S(c) && f.r === R(c) - 1).r = R(c);
    } else players[d].up.push(c);
    trace.push(['play', me, c, d, fromUp ? 'up' : 'down']);
    return true;
  };
  let placeNo = 0;
  const active = () => players.filter((p) => !p.place).length;
  const finish = (i) => { players[i].place = ++placeNo; places.push(i); trace.push(['out', i]); };
  let cur = (cards.length - 1) % n;
  let turns = 0;
  while (active() > 1) {
    assert.ok(++turns < 20000, 'Simulator-Nachbau hängt');
    const p = players[cur];
    for (;;) {
      let c;
      while ((c = last(p.up)) && play(cur, c, true)) { /* weiter */ }
      if (!count(p)) { finish(cur); break; }
      if (!p.down.length) { p.down = p.up.reverse(); p.up = []; trace.push(['recycle', cur]); }
      c = p.down.pop();
      if (play(cur, c, false)) {
        if (!count(p)) { finish(cur); break; }
        continue;
      }
      p.up.push(c);
      trace.push(['keep', cur, c]);
      break;
    }
    if (active() <= 1) break;
    do cur = (cur + 1) % n; while (players[cur].place);
  }
  places.push(players.findIndex((p) => !p.place));
  return { trace, places, start: (cards.length - 1) % n };
}
/* Dieselbe Partie mit dem Regelkern (botAction) – Spur aus den Ereignissen. */
function engineGame(n, decks, seed, fn) {
  const L = decks * 52;
  const s = E.createGame(people(n), { rng: mulberry32(seed), decks, startBy: 'set', startSeat: (L - 1) % n });
  const trace = [];
  while (s.phase === 'play') {
    assert.ok(E.applyAction(s, s.turn, E[fn](s, s.turn)).ok);
    const ev = s.ev, kind = ev.act || ev.t;
    if (ev.recycle) trace.push(['recycle', ev.seat]);
    if (ev.to !== null && ev.to !== undefined) trace.push(['play', ev.seat, ev.card, ev.to, kind === 'up' ? 'up' : 'down']);
    else if (kind === 'flip' && ev.end) trace.push(['keep', ev.seat, ev.card]);
    if (ev.t === 'out' || ev.t === 'over') trace.push(['out', ev.seat]);
  }
  return { trace, places: s.finished.concat([s.loser]), s };
}

test('Referenzvergleich mit eigener Nachimplementierung des Simulators: gleiche Zufallszahlen → gleicher Verlauf', () => {
  let games = 0;
  for (const decks of [1, 1.5, 2]) for (let n = 2; n <= 8; n++) for (let g = 0; g < 6; g++) {
    const seed = 1000 + g * 7919 + n * 13;
    const sim = simGame(n, decks, seed);
    const eng = engineGame(n, decks, seed, g % 2 ? 'autoAction' : 'botAction');
    assert.equal(eng.s.startSeat, sim.start);
    assert.deepEqual(eng.trace, sim.trace, 'Verlauf ' + n + ' Spieler, ' + decks + ' Decks, Seed ' + seed);
    assert.deepEqual(eng.places, sim.places);
    games++;
  }
  assert.equal(games, 3 * 7 * 6);
});

test('Gegen den echten Simulator (afghan-spiele/sim/tartib.mjs), falls vorhanden: gleiche Kennzahlen', async (t) => {
  const file = path.join(__dirname, '..', '..', 'afghan-spiele', 'sim', 'tartib.mjs');
  if (!fs.existsSync(file)) { t.skip('Simulator nicht vorhanden'); return; }
  const sim = await import(url.pathToFileURL(file).href);
  for (const decks of [1, 2]) for (let n = 2; n <= 8; n++) for (let g = 0; g < 5; g++) {
    const seed = 1000 + g * 7919 + n * 13;
    const want = sim.playGame({ n, decks, rule: { load: 'plus1' }, bots: Array(n).fill(sim.BOTS.smart), seed });
    // Der Simulator mischt mit seinem eigenen Zufall (gleicher Algorithmus): Regelkern mit demselben Zufall.
    const L = decks * 52;
    const s = E.createGame(people(n), { rng: sim.rng(seed), decks, startBy: 'set', startSeat: (L - 1) % n });
    let flips = 0, loads = 0, tablePlays = 0, recycles = 0;
    while (s.phase === 'play') {
      assert.ok(E.applyAction(s, s.turn, E.botAction(s, s.turn)).ok);
      const ev = s.ev;
      if ((ev.act || ev.t) === 'flip') flips++;
      if (ev.recycle) recycles++;
      if (ev.to === 'T') tablePlays++; else if (typeof ev.to === 'number') loads++;
    }
    assert.deepEqual(s.finished.concat([s.loser]), want.places);
    assert.deepEqual([flips, loads, tablePlays, recycles], [want.flips, want.loads, want.tablePlays, want.recycles]);
    assert.equal(s.startSeat, want.starter);
  }
});
