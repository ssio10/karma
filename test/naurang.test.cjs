'use strict';
/* Naurang – unabhängige Prüfung des Regelkerns (src/naurang.js) gegen die Regeln im Kopf von naurang.js:
 *  - Immer ein Deck (52 Karten), 2 oder 3 Spieler, jeder 10 Karten, Ziel 4 + 3 + 3 (keine Karte bleibt übrig).
 *  - Elfte Karte (opts.elf, Vorgabe an): der Startspieler bekommt 11 Karten und legt zuerst ab; aus: alle 10 Karten,
 *    der Startspieler zieht zuerst.
 *  - Nach 'take' ist die genommene Karte gesperrt.
 *  - Ohne Stapel und ohne umdrehbare Karten ist nur 'take' erlaubt.
 *  - Zeitablauf: {t:'auto'} spielt den ganzen restlichen Zug (ein Zeitablauf = ein Zug), ev = letzter Schritt mit
 *    den früheren in ev.steps. Die Automatik legt streng worstCard ab; nur wenn sich die Partie nachweislich
 *    wiederholt (s.stall), greift das Sicherheitsnetz.
 *  - Unwichtigste Karte: wenigste fehlende Karten danach, dann wenigste Nachbarn (Abstand 1–2, Ass neben 2 und K),
 *    dann niedrigerer Rang (Ass hoch), dann Farbe S, H, D, C.
 *
 * Referenzmodell (refLegal / refApply / refWin / refMissing) ist aus dem Regeltext geschrieben, NICHT aus dem Code:
 * Es benutzt vom Regelkern nur createGame (Start) und vergleicht nach jedem Schritt zufälliger Partien Legalität,
 * Folgezustand und Ereignis.
 *
 * Ausführen:  node --test test/naurang.test.cjs
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const E = require(path.join(__dirname, '..', 'src', 'naurang.js'));

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const people = (n) => Array.from({ length: n }, (_, i) => ({ name: 'P' + i, bot: i % 2 === 1 }));
const clone = (x) => JSON.parse(JSON.stringify(x));
const sorted = (a) => a.slice().sort();
const HAND = 10, LENS = [4, 3, 3];

/* ---------- unabhängige Kartenlogik ---------- */
const RK = (c) => parseInt(c.slice(1), 10);
const SU = (c) => c[0].toUpperCase();
const FACE = (c) => SU(c) + RK(c);
const SUITS = ['S', 'H', 'D', 'C'];
function allFaces() { const d = []; for (const f of SUITS) for (let r = 2; r <= 14; r++) d.push(f + r); return d; }
/* Alle möglichen Reihen einer Länge als Bildlisten: Ass als 1 (unten) oder 14 (oben), nie über die Ecke. */
function refRuns(L) {
  const out = [];
  for (const f of SUITS) for (let lo = 1; lo + L - 1 <= 14; lo++) {
    const run = [];
    for (let r = lo; r < lo + L; r++) run.push(f + (r === 1 ? 14 : r));
    out.push(run);
  }
  return out;
}
const RUNS = { 3: refRuns(3), 4: refRuns(4) };
function countFaces(hand) { const m = new Map(); hand.forEach((c) => m.set(FACE(c), (m.get(FACE(c)) || 0) + 1)); return m; }
/* Sieg: die Längen als getrennte Reihen aus der Hand (jede physische Karte höchstens einmal). */
function refWin(hand, lens) {
  const cnt = countFaces(hand);
  const need = lens.slice().sort((a, b) => a - b);   // kurze zuerst – andere Reihenfolge als der Regelkern
  const cand = [];
  for (const L of new Set(need)) RUNS[L].forEach((run, i) => { if (run.every((f) => cnt.get(f) > 0)) cand.push({ L, run, i }); });
  function go(k, from) {
    if (k === need.length) return true;
    const L = need[k], start = k > 0 && need[k - 1] === L ? from : 0;
    for (let j = start; j < cand.length; j++) {
      const c = cand[j];
      if (c.L !== L || !c.run.every((f) => cnt.get(f) > 0)) continue;
      c.run.forEach((f) => cnt.set(f, cnt.get(f) - 1));
      const ok = go(k + 1, j);
      c.run.forEach((f) => cnt.set(f, cnt.get(f) + 1));
      if (ok) return true;
    }
    return false;
  }
  return go(0, 0);
}
/* Fehlende Karten: alle Reihen-Kombinationen der Längen (mit Lücken), jedes Bild höchstens einmal verplant. */
function refMissing(hand, lens) {
  const capOf = () => 1;
  const cnt = countFaces(hand), use = new Map(), need = lens.slice().sort((a, b) => a - b);
  let best = Infinity;
  // cost = Summe über alle Bilder max(0, verplant − auf der Hand); wächst nur, daher Abbruch bei cost ≥ best
  function go(k, from, cost) {
    if (cost >= best) return;
    if (k === need.length) { best = cost; return; }
    const L = need[k], list = RUNS[L], start = k > 0 && need[k - 1] === L ? from : 0;
    for (let j = start; j < list.length; j++) {
      const run = list[j];
      if (run.some((f) => (use.get(f) || 0) >= capOf(f))) continue;
      let add = 0;
      run.forEach((f) => { const u = use.get(f) || 0; if (u >= (cnt.get(f) || 0)) add++; use.set(f, u + 1); });
      go(k + 1, j, cost + add);
      run.forEach((f) => use.set(f, use.get(f) - 1));
    }
  }
  go(0, 0, 0);
  return best;
}
function refDist(a, b) {
  const pa = a === 14 ? [1, 14] : [a], pb = b === 14 ? [1, 14] : [b];
  return Math.min(...pa.flatMap((x) => pb.map((y) => Math.abs(x - y))));
}
/* Unwichtigste Karte (Abschnitt 4 + Auslegung): Bild mit der kleinsten Fehlzahl danach, dann wenigste Nachbarn. */
function refWorst(hand, lens, forbid) {
  const seen = new Set(), list = [];
  for (const c of hand) {
    const f = FACE(c);
    if (seen.has(f) || (forbid && f === FACE(forbid))) continue;
    seen.add(f);
    const rest = hand.slice(); rest.splice(rest.indexOf(c), 1);
    const nb = rest.filter((x) => SU(x) === SU(c) && [1, 2].includes(refDist(RK(x), RK(c)))).length;
    list.push({ c, m: refMissing(rest, lens), nb, r: RK(c), s: SUITS.indexOf(SU(c)) });
  }
  list.sort((a, b) => a.m - b.m || a.nb - b.nb || a.r - b.r || a.s - b.s);
  return list.length ? list[0].c : null;
}
/* Ist rows eine gültige Zerlegung von (einem Teil von) hand in die Längen lens? */
function checkRows(hand, rows, lens, msg) {
  assert.deepEqual(rows.map((r) => r.length).sort(), lens.slice().sort(), msg + ': Längen');
  const used = new Set();
  rows.forEach((row) => {
    row.forEach((c) => {
      assert.ok(hand.includes(c), msg + ': Karte aus der Hand ' + c);
      assert.ok(!used.has(c), msg + ': Karte nur einmal ' + c);
      used.add(c);
    });
    assert.ok(row.every((c) => SU(c) === SU(row[0])), msg + ': eine Farbe');
    const rs = row.map(RK);
    const lowAce = rs.map((r, i) => (r === 14 && i === 0 ? 1 : r));
    for (let i = 1; i < lowAce.length; i++) assert.equal(lowAce[i], lowAce[i - 1] + 1, msg + ': lückenlos ' + row.join(' '));
  });
}

/* ---------- Testzustände ---------- */
function custom(o) {
  const n = o.hands.length;
  const s = E.createGame(people(n), { rng: mulberry32(7), elf: false, startBy: 'set', startSeat: 0 });
  s.players.forEach((p, i) => { p.hand = o.hands[i].slice(); });
  s.stock = (o.stock || []).slice();
  s.pile = (o.pile || []).slice();
  s.turn = o.turn || 0;
  s.step = o.step || 'draw';
  s.taken = o.taken || null;
  s.drawn = o.drawn || null;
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
/* Eine komplette Hand 4+3+3: Herz A-2-3-4, Pik 5-6-7, Karo 9-10-B. */
const WIN_NORMAL = ['H14', 'H2', 'H3', 'H4', 'S5', 'S6', 'S7', 'D9', 'D10', 'D11'];
/* Fast fertig: D11 fehlt, S13 ist zu viel. */
const ALMOST = WIN_NORMAL.filter((c) => c !== 'D11').concat(['S13']);
/* Hände ohne Reihen (je 10 Karten, zusammen mit ALMOST/WIN_NORMAL ohne doppelte Karte) */
const JUNK = [
  ['H5', 'H6', 'H12', 'S2', 'S8', 'S12', 'D4', 'D5', 'C10', 'C3'],
  ['H7', 'H8', 'H13', 'S3', 'S9', 'S10', 'D3', 'D8', 'C11', 'C5']
];

/* ---------- Referenzmodell ---------- */
function refLegal(s, seat, a) {
  if (s.phase !== 'play' || seat !== s.turn || !a || typeof a !== 'object') return false;
  const hand = s.players[seat].hand;
  switch (a.t) {
    case 'draw': return s.step === 'draw' && (s.stock.length > 0 || s.pile.length >= 2);
    case 'take': return s.step === 'draw' && s.pile.length > 0;
    case 'discard':
      return s.step === 'discard' && typeof a.card === 'string' && hand.includes(a.card) && !(s.taken && FACE(a.card) === FACE(s.taken));
    case 'finish': return s.step === 'finish';
    case 'auto': return true;
    default: return false;
  }
}
/* Wendet a auf eine Kopie an (nur die Felder, die die Regeln betreffen) und liefert {st, ev}. */
/* post (nur für 'auto'): Zustand des Regelkerns danach. Die Einzelschritte werden aus post.ev (ev.steps + letzter
 * Schritt) gelesen, jeder muss laut Referenz legal sein und wird mit der Referenz nachgespielt; jeder vierte Zug wird
 * zusätzlich mit E.autoStep verglichen (dass autoStep der Regel folgt, prüfen eigene Tests). Ohne post: E.autoStep. */
function refApply(s0, seat, a, post) {
  if (a.t === 'auto') {
    let st = clone(s0);
    const evs = [], turns = st.turns;
    const plan = post ? (post.ev.steps || []).concat([post.ev]).map((e) =>
      e.t === 'discard' ? { t: 'discard', card: e.card } : { t: e.t }) : null;
    while (st.phase === 'play' && st.turn === seat && st.turns === turns) {
      const x = plan ? plan[evs.length] : E.autoStep(st, seat);
      if (!plan || s0.seq % 4 === 0) assert.deepEqual(x, E.autoStep(st, seat), 'Automatik-Schritt');
      assert.ok(x && refLegal(st, seat, x) && x.t !== 'auto', 'Automatik-Schritt legal: ' + JSON.stringify(x));
      const r = refApply(st, seat, x);
      st = r.st; st.seq--;
      if (r.ev.flip && post) st.stall = post.stall;
      delete r.ev.seq;
      evs.push(r.ev);
    }
    if (plan) assert.equal(evs.length, plan.length, 'Zahl der Schritte');
    st.seq++;
    const ev = evs.pop();
    if (evs.length) ev.steps = evs;
    ev.seq = st.seq;
    return { st, ev };
  }
  const s = clone(s0), n = s.players.length, p = s.players[seat];
  let ev;
  if (a.t === 'draw') {
    let flip = false;
    if (!s.stock.length) {
      const keep = s.pile[s.pile.length - 1], st = [];
      for (let i = s.pile.length - 2; i >= 0; i--) st.push(s.pile[i]);   // unterste offene zuletzt hinein = oben
      s.stock = st; s.pile = [keep]; s.flips++; flip = true;
    }
    const c = s.stock.pop();
    p.hand.push(c);
    s.step = 'discard'; s.drawn = c; s.taken = null; p.last = { how: 'draw' };
    ev = { t: 'draw', seat, card: c, stock: s.stock.length };
    if (flip) ev.flip = true;
  } else if (a.t === 'take') {
    const c = s.pile.pop();
    p.hand.push(c);
    s.step = 'discard'; s.taken = c; s.drawn = null; p.last = { how: 'take', card: c };
    ev = { t: 'take', seat, card: c };
  } else if (a.t === 'discard') {
    p.hand.splice(p.hand.indexOf(a.card), 1);
    s.pile.push(a.card);
    s.taken = null; s.drawn = null;
    ev = { t: 'discard', seat, card: a.card };
    if (refWin(p.hand, s.lens)) { s.step = 'finish'; ev.complete = true; ev.next = seat; }
    else { s.turn = (seat + 1) % n; s.step = 'draw'; s.turns++; ev.next = s.turn; }
  } else if (a.t === 'finish') {
    s.phase = 'over'; s.winner = seat; s.turn = -1; s.turns++;
    ev = { t: 'finish', seat, over: true, winner: seat };
  }
  if (s.phase !== 'play' || ev.t === 'discard' && !ev.complete) s.turnSeq = s.seq + 1;
  s.seq++;
  ev.seq = s.seq;
  return { st: s, ev };
}
function sameState(g, r, msg) {
  assert.deepEqual(g.players.map((p) => p.hand), r.players.map((p) => p.hand), msg + ': Hände');
  assert.deepEqual(g.players.map((p) => p.last), r.players.map((p) => p.last), msg + ': zuletzt genommen');
  assert.deepEqual(g.stock, r.stock, msg + ': Stapel');
  assert.deepEqual(g.pile, r.pile, msg + ': Ablage');
  for (const k of ['phase', 'step', 'turn', 'taken', 'drawn', 'winner', 'flips', 'seq', 'turns', 'turnSeq']) {
    if (k === 'step' && g.phase === 'over') continue;
    assert.deepEqual(g[k], r[k], msg + ': ' + k);
  }
  assert.equal(g.loser, null);
}
function sameEv(gev, rev, g, msg) {
  if (rev.t === 'finish') {
    const { rows, rest, ...restEv } = gev;
    assert.deepEqual(restEv, rev, msg);
    const hand = g.players[rev.seat].hand;
    checkRows(hand, rows, g.lens, msg + ' Siegreihen');
    assert.deepEqual(sorted(rest.concat(rows.flat())), sorted(hand), msg + ': Reihen + Rest = Hand');
    assert.deepEqual(g.reveal, { seat: rev.seat, rows, rest }, msg + ': reveal');
    assert.deepEqual(g.winRows, rows);
  } else assert.deepEqual(gev, rev, msg);
}

/* ---------- Invarianten und Sicht ---------- */
function checkCards(g, deck0) {
  const all = g.stock.concat(g.pile, ...g.players.map((p) => p.hand));
  assert.deepEqual(sorted(all), deck0, 'keine Karte verschwindet oder verdoppelt sich');
  g.players.forEach((p, i) => {
    const extra = g.phase === 'play' && i === g.turn && g.step === 'discard' ? 1 : 0;
    assert.equal(p.hand.length, g.hand + extra, 'Handgröße Platz ' + i);
  });
}
const ID_RE = /"([SHDCshdc](?:1[0-4]|[2-9]))"/g;
function idsIn(txt) { const out = []; let m; while ((m = ID_RE.exec(txt))) out.push(m[1]); return out; }
/* viewFor verrät nichts: nur eigene Hand, oberste offene Karte, öffentlich genommene Karten, öffentliche ev-Karten
 * und nach dem Ende die Hand des Siegers. */
function checkView(g, seat) {
  const v = E.viewFor(g, seat);
  const ok = new Set();
  if (seat >= 0) g.players[seat].hand.forEach((c) => ok.add(c));
  if (g.pile.length) ok.add(g.pile[g.pile.length - 1]);
  g.players.forEach((p) => { if (p.last && p.last.card) ok.add(p.last.card); });
  [g.ev].concat(g.ev.steps || []).forEach((e) => {
    if (e.t === 'take' || e.t === 'discard') ok.add(e.card);
    if (e.t === 'draw' && e.seat === seat) ok.add(e.card);
  });
  if (g.phase === 'over' && g.winner !== null) g.players[g.winner].hand.forEach((c) => ok.add(c));
  idsIn(JSON.stringify(v)).forEach((c) => assert.ok(ok.has(c), 'Sicht von ' + seat + ' verrät ' + c));
  v.players.forEach((p, i) => {
    const visible = i === seat || (g.phase === 'over' && i === g.winner);
    assert.deepEqual(p.hand, visible ? g.players[i].hand : null, 'Hand ' + i + ' für ' + seat);
    assert.equal(p.n, g.players[i].hand.length);
  });
  assert.equal(v.stock, g.stock.length);
  assert.equal(v.pile, g.pile.length);
  assert.equal(v.top, g.pile.length ? g.pile[g.pile.length - 1] : null);
  if (g.ev.t === 'draw') assert.equal('card' in v.ev, g.ev.seat === seat, 'gezogene Karte nur für den Zieher');
  (g.ev.steps || []).forEach((e, i) => {
    if (e.t === 'draw') assert.equal('card' in v.ev.steps[i], e.seat === seat, 'Automatik: gezogene Karte nur für den Zieher');
  });
  assert.equal(v.turnSeq, g.turnSeq);
  return v;
}

/* =================== Tests =================== */

test('Export, Vertrag und Kartenhelfer', () => {
  assert.equal(E.id, 'naurang');
  assert.equal(globalThis.NaurangEngine, E);
  assert.deepEqual(E.DECK_OPTS, ['auto']);
  assert.equal(E.HAND, HAND);
  assert.deepEqual(E.LENS, LENS);
  assert.equal(E.LENS.reduce((a, b) => a + b, 0), E.HAND, 'die Hand passt genau auf die Reihen');
  assert.equal(E.MAX_PLAYERS, 3);
  assert.equal(E.maxPlayers(), 3);
  assert.equal(E.rank('S14'), 14); assert.equal(E.suit('H7'), 'H'); assert.equal(E.face('D12'), 'D12');
  assert.equal(E.isJoker('H7'), false);
  const s = E.createGame(people(2), { rng: mulberry32(1) });
  assert.deepEqual(E.startPlay(s), { ok: false, err: 'Keine Tauschphase' });
  for (const f of ['createGame', 'applyAction', 'viewFor', 'botAction', 'autoAction', 'autoStep', 'clockSeats', 'decksFor', 'deckFor',
    'deckOk', 'startPlay', 'legalActions', 'maxPlayers', 'options', 'rowsOf', 'missing', 'worstCard']) {
    assert.equal(typeof E[f], 'function', f);
  }
});

test('Immer ein Deck: 52 Karten, jede einmal, keine Joker – egal was gewünscht wird', () => {
  assert.deepEqual(sorted(E.buildDeck()), sorted(allFaces()));
  assert.equal(E.cardsOf(), 52);
  for (const n of [2, 3]) for (const want of ['auto', 1, 1.5, 2, undefined]) {
    assert.equal(E.decksFor(n), 1);
    assert.equal(E.deckFor(n, want), 1);
    const g = E.createGame(people(n), { rng: mulberry32(n), decks: want });
    assert.equal(g.decks, 1);
    assert.equal(g.cards, 52);
    const all = g.stock.concat(...g.players.map((p) => p.hand));
    assert.deepEqual(sorted(all), sorted(allFaces()));
  }
});

test('Spielergrenzen: nur 2 oder 3 Spieler', () => {
  for (const n of [0, 1, 4, 5, 7]) assert.throws(() => E.createGame(people(n), {}), /2 oder 3/);
  for (const n of [2, 3]) assert.doesNotThrow(() => E.createGame(people(n), {}));
});

test('Austeilen: jeder 10 Karten, mit elfter Karte der Startspieler 11; Rest verdeckt, Ablage leer, Start-ev, kein Tausch', () => {
  for (const n of [2, 3]) for (const elf of [true, false, undefined]) for (let k = 0; k < 6; k++) {
    const on = elf !== false;
    const g = E.createGame(people(n), { rng: mulberry32(n * 11 + k), elf, mixed: true });
    g.players.forEach((p, i) => {
      assert.equal(p.hand.length, HAND + (on && i === g.startSeat ? 1 : 0), 'Handkarten Platz ' + i);
      assert.equal(p.ready, false);
      assert.equal(p.name, 'P' + i);
      assert.equal(p.bot, i % 2 === 1);
      assert.equal(p.last, null);
    });
    assert.equal(g.stock.length, 52 - n * HAND - (on ? 1 : 0));
    assert.deepEqual(g.pile, []);
    assert.equal(g.phase, 'play');
    assert.equal(g.elf, on);
    assert.equal(g.step, on ? 'discard' : 'draw');
    assert.equal(g.taken, null); assert.equal(g.drawn, null);
    assert.equal(g.holdStart, false);
    assert.equal(g.mixed, true);
    assert.equal(g.turn, g.startSeat);
    assert.equal(g.winner, null);
    assert.equal(g.loser, null);
    assert.deepEqual(g.ev, { seq: 1, t: 'deal', start: g.startSeat, startBy: g.startBy, decks: 1, hand: HAND, lens: LENS, elf: on });
    assert.equal(g.seq, 1);
    assert.deepEqual(E.clockSeats(g), [g.startSeat]);
    if (on) {
      // elfte Karte: der Startspieler legt zuerst ab – jede seiner 11 Karten ist erlaubt, ziehen/nehmen nicht
      assert.deepEqual(E.legalActions(g, g.turn), g.players[g.turn].hand.map((c) => ({ t: 'discard', card: c })));
      rejects(g, g.turn, { t: 'draw' }, 'elfte Karte: erst ablegen');
      rejects(g, g.turn, { t: 'take' }, 'elfte Karte: erst ablegen');
    } else {
      // alle 10: der Startspieler hat keine offene Karte, nur ziehen
      assert.deepEqual(E.legalActions(g, g.turn), [{ t: 'draw' }]);
    }
    assert.deepEqual(clone(g), g, 'reines JSON');
    for (let i = -1; i < n; i++) { const v = checkView(g, i); assert.equal(v.elf, on); assert.equal(v.players[g.startSeat].n, HAND + (on ? 1 : 0)); }
  }
});

test('Elfte Karte: Startspieler legt ab, der Nächste nimmt sie oder zieht; die gezogene Karte darf gleich wieder weg', () => {
  const g = E.createGame(people(3), { rng: mulberry32(5), startBy: 'set', startSeat: 1 });
  const first = g.players[1].hand[4];
  let ev = act(g, 1, { t: 'discard', card: first });
  assert.equal(ev.t, 'discard'); assert.equal(ev.seat, 1); assert.equal(ev.card, first);
  if (ev.complete) return;   // (bei diesem Startwert nicht der Fall – sonst wäre der Rest nicht prüfbar)
  assert.equal(ev.next, 2);
  assert.equal(g.players[1].hand.length, HAND);
  assert.deepEqual(g.pile, [first]);
  assert.equal(g.turn, 2); assert.equal(g.step, 'draw'); assert.equal(g.turns, 1);
  assert.deepEqual(E.legalActions(g, 2), [{ t: 'draw' }, { t: 'take' }]);
  // Variante A: die abgelegte Karte nehmen → sie ist in diesem Zug gesperrt
  const a = clone(g);
  act(a, 2, { t: 'take' });
  assert.equal(a.players[2].hand.length, HAND + 1);
  rejects(a, 2, { t: 'discard', card: first }, 'genommene Karte');
  act(a, 2, { t: 'discard', card: a.players[2].hand[0] });
  // Variante B: verdeckt ziehen → genau diese Karte darf wieder abgelegt werden
  act(g, 2, { t: 'draw' });
  const drawn = g.drawn;
  assert.ok(E.legalActions(g, 2).some((x) => x.card === drawn));
  act(g, 2, { t: 'discard', card: drawn });
  assert.deepEqual(g.pile, [first, drawn]);
  assert.equal(g.turn, 0);
  // Der Startspieler kann schon mit dem ersten Ablegen komplett sein
  const w = E.createGame(people(2), { rng: mulberry32(6), startBy: 'set', startSeat: 0 });
  w.players[0].hand = WIN_NORMAL.concat(['C9']);
  ev = act(w, 0, { t: 'discard', card: 'C9' });
  assert.equal(ev.complete, true); assert.equal(w.step, 'finish');
  act(w, 0, { t: 'finish' });
  assert.equal(w.winner, 0);
  assert.deepEqual(w.reveal.rest, [], 'keine Karte übrig');
});

test('Elfte Karte an oder aus: gleiche Mischung → der Startspieler hat nach „Ziehen“ dieselben Karten wie mit elfter Karte', () => {
  for (let k = 0; k < 20; k++) {
    const a = E.createGame(people(2 + (k % 2)), { rng: mulberry32(k), elf: true, startBy: 'set', startSeat: 0 });
    const b = E.createGame(people(2 + (k % 2)), { rng: mulberry32(k), elf: false, startBy: 'set', startSeat: 0 });
    act(b, 0, { t: 'draw' });
    assert.deepEqual(b.players.map((p) => p.hand), a.players.map((p) => p.hand));
    assert.deepEqual(b.stock, a.stock);
  }
});

test('Startspieler: after (Platz nach startSeat), set, loser, random, ungültiger startSeat → Zufall', () => {
  for (let n = 2; n <= 3; n++) for (let ss = 0; ss < n; ss++) {
    let g = E.createGame(people(n), { rng: mulberry32(ss), startBy: 'after', startSeat: ss });
    assert.equal(g.startSeat, (ss + 1) % n); assert.equal(g.turn, (ss + 1) % n); assert.equal(g.startBy, 'after');
    assert.equal(g.ev.start, (ss + 1) % n);
    assert.equal(g.players[(ss + 1) % n].hand.length, HAND + 1, 'die elfte Karte geht an den, der wirklich beginnt');
    g = E.createGame(people(n), { rng: mulberry32(ss), startBy: 'set', startSeat: ss });
    assert.equal(g.startSeat, ss); assert.equal(g.startBy, 'set');
    g = E.createGame(people(n), { rng: mulberry32(ss), startBy: 'loser', startSeat: ss });
    assert.equal(g.startSeat, ss); assert.equal(g.startBy, 'loser');
  }
  // reihum über mehrere Runden: wie net.js – der letzte Startplatz kommt mit 'after' herein
  let last = 2;
  const seen = [];
  for (let r = 0; r < 8; r++) {
    const g = E.createGame(people(3), { rng: mulberry32(r), startBy: 'after', startSeat: last });
    seen.push(g.startSeat);
    last = g.startSeat;
  }
  assert.deepEqual(seen, [0, 1, 2, 0, 1, 2, 0, 1]);
  const counts = [0, 0, 0];
  const rng = mulberry32(99);
  for (let k = 0; k < 50; k++) {
    for (const bad of [undefined, -1, 3, 1.5, 'x', null]) {
      const g = E.createGame(people(3), { rng, startBy: k % 2 ? 'after' : 'set', startSeat: bad });
      assert.equal(g.startBy, 'random');
      assert.equal(g.turn, g.startSeat);
      assert.equal(g.players[g.startSeat].hand.length, HAND + 1);
    }
    const g = E.createGame(people(3), { rng, startBy: 'random', startSeat: 1 });
    assert.equal(g.startBy, 'random');
    counts[g.startSeat]++;
  }
  assert.ok(counts.every((c) => c > 8), 'Zufall verteilt: ' + counts);
});

test('Siegprüfung: Ass unten und oben, K-A-2 ungültig, zwei Reihen gleicher Farbe, lange Folge teilt sich', () => {
  const N = [4, 3, 3];
  const yes = (h, lens, why) => {
    const rows = E.rowsOf(h, lens);
    assert.ok(rows, why);
    checkRows(h, rows, lens, why);
    assert.equal(E.missing(h, lens), 0, why + ' missing');
    assert.equal(refWin(h, lens), true, why + ' Referenz');
    assert.deepEqual(sorted(rows.flat()), sorted(h), why + ': alle 10 Karten stehen in Reihen');
  };
  const no = (h, lens, why) => {
    assert.equal(E.rowsOf(h, lens), null, why);
    assert.ok(E.missing(h, lens) > 0, why + ' missing');
    assert.equal(refWin(h, lens), false, why + ' Referenz');
  };
  yes(WIN_NORMAL, N, 'Ass unten A-2-3-4');
  yes(['H11', 'H12', 'H13', 'H14', 'S5', 'S6', 'S7', 'D9', 'D10', 'D11'], N, 'Ass oben B-D-K-A');
  yes(['S12', 'S13', 'S14', 'H2', 'H3', 'H4', 'H5', 'D9', 'D10', 'D11'], N, 'D-K-A als 3er');
  no(['H13', 'H14', 'H2', 'H3', 'S5', 'S6', 'S7', 'D9', 'D10', 'D11'], N, 'K-A-2-3 ist keine Reihe');
  no(['H13', 'H14', 'H2', 'S4', 'S5', 'S6', 'S7', 'D9', 'D10', 'D11'], N, 'K-A-2 ist keine 3er-Reihe');
  yes(['H2', 'H3', 'H4', 'H5', 'H9', 'H10', 'H11', 'D9', 'D10', 'D11'], N, 'zwei Reihen gleicher Farbe');
  yes(['H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9', 'H10', 'H11'], N, 'eine Farbe, drei Reihen');
  yes(['H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'S2', 'S3', 'S4'], N, 'Herz 2-8 → 4er + 3er');
  const r = E.rowsOf(['H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'S2', 'S3', 'S4'], N);
  assert.deepEqual(r.map((x) => x.length), [4, 3, 3], 'Reihen in der Reihenfolge der Längen');
  no(['H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'S2', 'S3', 'S9', 'C2'], N, 'Herz 2-7 reicht nur für 4er + 2');
  no(['H2', 'H3', 'H4', 'H5', 'S5', 'S6', 'D7', 'D9', 'D10', 'D11'], N, 'Farben gemischt zählen nicht');
  no(['H14', 'H2', 'H3', 'H4', 'H12', 'H13', 'C5', 'D9', 'D10', 'D11'], N, 'ein Ass nur in einer Reihe');
  no(['H14', 'H2', 'H3', 'S5', 'S6', 'S7', 'D9', 'D10', 'D11', 'C2'], N, 'drei 3er-Reihen sind kein 4 + 3 + 3');
});

test('missing: jede Karte gibt es einmal – ein Bild wird nur in einer Reihe verplant', () => {
  assert.equal(E.missing(['H5', 'H6', 'H7'], [3, 3]), 3);
  assert.equal(E.missing(['H5', 'H6', 'H7', 'H8'], [3, 3]), 2, '5-6-7 + 8-9-10 oder 3-4-5 + 6-7-8');
  assert.equal(refMissing(['H5', 'H6', 'H7', 'H8'], [3, 3]), 2);
  assert.equal(E.missing([], [4, 3, 3]), 10);
  assert.equal(E.missing(WIN_NORMAL, [4, 3, 3]), 0);
  assert.equal(E.missing(ALMOST, [4, 3, 3]), 1);
  assert.equal(E.missing(WIN_NORMAL.concat(['C9']), [4, 3, 3]), 0, '11 Karten: eine zu viel stört nicht');
});

test('missing, rowsOf, worstCard und planOf stimmen mit der Referenz überein (Zufallshände)', () => {
  const rng = mulberry32(5150);
  let wins = 0;
  for (let k = 0; k < 400; k++) {
    const deck = E.buildDeck();
    // gemischt mit Hang zu Reihen: eine Farbe bevorzugen, damit auch fast fertige Hände vorkommen
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    let hand;
    if (k % 4 === 3) {
      // sicher komplett: drei zufällige Reihen ohne gemeinsame Karte
      hand = [];
      for (const L of LENS) {
        for (;;) {
          const run = RUNS[L][Math.floor(rng() * RUNS[L].length)];
          if (run.some((f) => hand.includes(f))) continue;
          hand.push(...run);
          break;
        }
      }
    } else if (k % 2) {
      const bySuit = deck.slice().sort((a, b) => (SU(a) < SU(b) ? -1 : SU(a) > SU(b) ? 1 : RK(a) - RK(b)));
      const st = Math.floor(rng() * (bySuit.length - HAND - 4));
      hand = bySuit.slice(st, st + HAND + 6).filter(() => rng() < 0.85).slice(0, HAND);
      while (hand.length < HAND) { const c = deck.find((x) => !hand.includes(x)); hand.push(c); }
    } else hand = deck.slice(0, HAND);
    const m = E.missing(hand, LENS);
    assert.equal(m, refMissing(hand, LENS), 'missing: ' + hand.join(' '));
    const rows = E.rowsOf(hand, LENS);
    assert.equal(!!rows, m === 0, 'rowsOf ⇔ missing 0');
    assert.equal(!!rows, refWin(hand, LENS));
    if (rows) { wins++; checkRows(hand, rows, LENS, 'rowsOf'); }
    const pl = E.planOf(hand, LENS);
    assert.equal(pl.missing, m);
    assert.equal(pl.rows.flat().filter((c) => c === null).length, m, 'Lücken im Plan = fehlende Karten');
    const used = pl.rows.flat().filter(Boolean);
    assert.equal(new Set(used).size, used.length);
    assert.deepEqual(sorted(used.concat(pl.rest)), sorted(hand), 'Plan + Rest = Hand');
    assert.equal(pl.rest.length, m, 'ohne übrige Karten: so viele Karten zu viel wie Lücken');
    if (rng() < 0.4) {
      const h1 = hand.concat([deck.find((c) => !hand.includes(c))]);
      const forbid = rng() < 0.5 ? h1[h1.length - 1] : null;
      const w = E.worstCard(h1, LENS, forbid);
      assert.equal(w, refWorst(h1, LENS, forbid), 'worstCard ' + h1.join(' ') + ' ohne ' + forbid);
    }
  }
  assert.ok(wins > 20, 'auch komplette Hände geprüft: ' + wins);
});

test('worstCard: Gleichstand → wenigste Nachbarn (Ass neben 2 und K), gesperrte Karte nie', () => {
  // Reihen komplett, dazu C2, C3, C9 – alle ohne Einfluss auf die Fehlzahl
  const h = ['H14', 'H2', 'H3', 'H4', 'S5', 'S6', 'S7', 'D9', 'D10', 'D11', 'C2', 'C9', 'C3'];
  // C2 und C3 sind Nachbarn (je 1), C9 hat keinen → C9
  assert.equal(E.worstCard(h, [4, 3, 3], null), 'C9');
  assert.equal(E.worstCard(h, [4, 3, 3], 'C9'), 'C2', 'ohne C9: C2 (niedrigerer Rang als C3)');
  // Ass zählt neben K/D: S14 und S12 sind Nachbarn (Abstand 2), C13 hat keinen
  const h2 = ['H14', 'H2', 'H3', 'H4', 'S5', 'S6', 'S7', 'D9', 'D10', 'D11', 'S14', 'C13', 'S12'];
  assert.equal(E.worstCard(h2, [4, 3, 3], null), 'C13');
  assert.equal(E.worstCard(h2, [4, 3, 3], 'C13'), 'S12', 'S12 und S14 je 1 Nachbar → niedriger Rang');
  // 11 Karten, eine zu viel: genau die geht
  assert.equal(E.worstCard(WIN_NORMAL.concat(['C9']), [4, 3, 3], null), 'C9');
  // … außer sie ist gesperrt (gerade offen genommen): dann eine andere, nie die gesperrte
  assert.notEqual(E.worstCard(WIN_NORMAL.concat(['C9']), [4, 3, 3], 'C9'), 'C9');
});

test('Zugablauf: ziehen → ablegen (auch die gezogene), nehmen → andere ablegen; Sperre der genommenen Karte', () => {
  const hands = [
    ['H2', 'H3', 'H9', 'S5', 'S6', 'S11', 'D2', 'D7', 'D13', 'C4'],
    ['H5', 'H6', 'H12', 'S2', 'S8', 'S13', 'D4', 'D5', 'D10', 'C3'],
    ['H7', 'H8', 'H13', 'S3', 'S9', 'S14', 'D3', 'D8', 'D11', 'C5']
  ];
  const g = custom({ hands, stock: ['C2', 'D6', 'S10', 'H4'], pile: [] });
  rejects(g, 1, { t: 'draw' }, 'nicht dran');
  rejects(g, 0, { t: 'take' }, 'keine offene Karte');
  rejects(g, 0, { t: 'discard', card: 'H2' }, 'erst ziehen');
  rejects(g, 0, { t: 'finish' }, 'nicht komplett');
  rejects(g, 0, { t: 'nix' });
  rejects(g, 0, null);
  let ev = act(g, 0, { t: 'draw' });
  assert.deepEqual(ev, { seq: 2, t: 'draw', seat: 0, card: 'H4', stock: 3 });
  assert.equal(g.step, 'discard'); assert.equal(g.drawn, 'H4'); assert.equal(g.taken, null);
  assert.deepEqual(E.clockSeats(g), [0]);
  rejects(g, 0, { t: 'draw' }, 'zweimal ziehen');
  rejects(g, 0, { t: 'discard', card: 'S2' }, 'fremde Karte');
  const v0 = E.viewFor(g, 0);
  assert.equal(v0.my.drawn, 'H4'); assert.equal(v0.my.canDiscard, true); assert.equal(v0.my.locked, null);
  assert.equal(v0.my.discardable.length, 11, 'auch die gezogene Karte darf weg');
  assert.equal(E.viewFor(g, 1).ev.card, undefined, 'andere sehen die gezogene Karte nicht');
  assert.deepEqual(E.viewFor(g, 1).players[0].last, { how: 'draw' });
  ev = act(g, 0, { t: 'discard', card: 'H4' });
  assert.deepEqual(ev, { seq: 3, t: 'discard', seat: 0, card: 'H4', next: 1 });
  assert.equal(g.turn, 1); assert.equal(g.step, 'draw'); assert.deepEqual(g.pile, ['H4']);
  const v1 = E.viewFor(g, 1);
  assert.equal(v1.my.canTake, true); assert.equal(v1.my.take, 'H4'); assert.equal(v1.my.canDraw, true);
  assert.deepEqual(E.legalActions(g, 1), [{ t: 'draw' }, { t: 'take' }]);
  ev = act(g, 1, { t: 'take' });
  assert.deepEqual(ev, { seq: 4, t: 'take', seat: 1, card: 'H4' });
  assert.equal(g.taken, 'H4');
  const err = rejects(g, 1, { t: 'discard', card: 'H4' }, 'genommene Karte');
  assert.match(err, /genommene/);
  assert.equal(E.viewFor(g, 1).my.locked, 'H4');
  assert.ok(!E.legalActions(g, 1).some((a) => a.card === 'H4'));
  assert.equal(E.legalActions(g, 1).length, 10);
  assert.deepEqual(E.viewFor(g, 2).players[1].last, { how: 'take', card: 'H4' }, 'offen genommen: alle sehen die Karte');
  act(g, 1, { t: 'discard', card: 'C3' });
  assert.equal(g.turn, 2); assert.equal(g.taken, null);
  act(g, 2, { t: 'draw' });
  act(g, 2, { t: 'discard', card: 'S10' });
  assert.equal(g.turn, 0, 'Uhrzeigersinn: nach dem letzten Platz wieder Platz 0');
  assert.equal(g.turns, 3);
});

test('Stapel leer: offene Karten außer der obersten ungemischt umdrehen – die unterste liegt oben', () => {
  const hands = [
    ['H2', 'H3', 'H9', 'S5', 'S6', 'S11', 'D2', 'D7', 'D13', 'C4'],
    ['H5', 'H6', 'H12', 'S2', 'S8', 'S13', 'D4', 'D5', 'D10', 'C3']
  ];
  const g = custom({ hands, stock: [], pile: ['D9', 'S4', 'C11', 'H14', 'D12'], turn: 0 });
  const ev = act(g, 0, { t: 'draw' });
  assert.deepEqual(ev, { seq: 2, t: 'draw', seat: 0, card: 'D9', stock: 3, flip: true });
  assert.deepEqual(g.pile, ['D12'], 'oberste bleibt offen');
  assert.deepEqual(g.stock, ['H14', 'C11', 'S4'], 'nächste Karte oben: S4, dann C11, dann H14');
  assert.equal(g.flips, 1);
  assert.equal(E.viewFor(g, 1).ev.flip, true, 'alle sehen das Umdrehen');
  assert.equal(E.viewFor(g, 1).ev.card, undefined);
  act(g, 0, { t: 'discard', card: 'D9' });
  act(g, 1, { t: 'draw' });
  assert.equal(g.drawn, 'S4');
  act(g, 1, { t: 'discard', card: 'S4' });
  act(g, 0, { t: 'draw' });
  assert.equal(g.drawn, 'C11');
  // Nur noch eine offene Karte und kein Stapel: nur nehmen
  const h = custom({ hands, stock: [], pile: ['D12'], turn: 1 });
  rejects(h, 1, { t: 'draw' }, 'nichts zum Umdrehen');
  assert.deepEqual(E.legalActions(h, 1), [{ t: 'take' }]);
  assert.equal(E.viewFor(h, 1).my.canDraw, false);
  assert.deepEqual(E.autoStep(h, 1), { t: 'take' });
  assert.deepEqual(E.autoAction(h, 1), { t: 'auto' });
  assert.deepEqual(E.botAction(h, 1), { t: 'take' });
  act(h, 1, { t: 'take' });
  act(h, 1, { t: 'discard', card: 'C3' });
  assert.deepEqual(E.legalActions(h, 0), [{ t: 'take' }]);
});

test('Fertig nur bei kompletter Hand: Schritt „finish“, Uhr bleibt, Sieg, Hand des Siegers für alle offen', () => {
  const g = custom({
    hands: [ALMOST, JUNK[0], JUNK[1]],   // D11 fehlt, S13 ist zu viel
    stock: ['C12', 'D6'], pile: ['H9', 'D11'], turn: 0
  });
  assert.equal(E.viewFor(g, 0).my.missing, 1);
  act(g, 0, { t: 'take' });
  // eine Karte ablegen, die die Hand NICHT komplett lässt → weiter zum Nächsten
  const k = clone(g);
  act(k, 0, { t: 'discard', card: 'H2' });
  assert.equal(k.step, 'draw'); assert.equal(k.turn, 1); assert.equal(k.ev.complete, undefined);
  // die überzählige ablegen → komplett
  const ev = act(g, 0, { t: 'discard', card: 'S13' });
  assert.deepEqual(ev, { seq: 3, t: 'discard', seat: 0, card: 'S13', complete: true, next: 0 });
  assert.equal(g.step, 'finish'); assert.equal(g.turn, 0); assert.equal(g.phase, 'play');
  assert.deepEqual(E.clockSeats(g), [0], 'Uhr läuft weiter beim Fertigen');
  assert.deepEqual(E.legalActions(g, 0), [{ t: 'finish' }]);
  rejects(g, 0, { t: 'draw' }); rejects(g, 0, { t: 'discard', card: 'H2' }); rejects(g, 1, { t: 'finish' });
  const v = E.viewFor(g, 0);
  assert.equal(v.my.canFinish, true); assert.equal(v.my.missing, 0);
  checkRows(g.players[0].hand, v.my.rows, [4, 3, 3], 'Spielhilfe');
  assert.deepEqual(E.autoAction(g, 0), { t: 'finish' }, 'Zeitablauf: gewinnt automatisch');
  assert.deepEqual(E.botAction(g, 0), { t: 'finish' });
  assert.equal(E.autoAction(g, 1), null);
  const fe = act(g, 0, { t: 'finish' });
  assert.equal(fe.t, 'finish'); assert.equal(fe.over, true); assert.equal(fe.winner, 0); assert.equal(fe.seat, 0);
  assert.equal(g.phase, 'over'); assert.equal(g.winner, 0); assert.equal(g.loser, null); assert.equal(g.turn, -1);
  checkRows(g.players[0].hand, g.winRows, [4, 3, 3], 'winRows');
  assert.deepEqual(sorted(g.reveal.rest.concat(g.reveal.rows.flat())), sorted(g.players[0].hand));
  assert.deepEqual(g.reveal.rest, [], 'die Hand passt genau: keine Karte übrig');
  assert.deepEqual(E.clockSeats(g), []);
  for (const seat of [-1, 0, 1, 2]) {
    const vv = checkView(g, seat);
    assert.deepEqual(vv.players[0].hand, g.players[0].hand, 'Siegerhand für ' + seat);
    assert.deepEqual(vv.reveal, g.reveal);
    assert.equal(vv.phase, 'over');
    assert.equal(vv.winner, 0);
  }
  assert.equal(E.viewFor(g, 1).players[2].hand, null, 'Hände der anderen bleiben verdeckt');
  rejects(g, 1, { t: 'draw' }, 'Runde vorbei');
  assert.equal(E.autoAction(g, 0), null); assert.equal(E.botAction(g, 0), null);
  assert.deepEqual(E.legalActions(g, 0), []);
});

test('Zeitablauf-Automatik: nimmt hilfreiche offene Karte, legt Unwichtigste ab und gewinnt bei kompletter Hand', () => {
  const mk = () => custom({
    hands: [JUNK[0], ALMOST],
    stock: ['C12', 'D6'], pile: ['H9', 'D11'], turn: 1
  });
  // Einzelschritte (Regel, Abschnitt 3)
  const g = mk();
  let a = E.autoStep(g, 1);
  assert.deepEqual(a, { t: 'take' }, 'D11 senkt die Fehlzahl');
  assert.equal(E.autoStep(g, 0), null, 'nur der Platz am Zug');
  assert.equal(E.autoAction(g, 0), null, 'nur der Platz am Zug');
  act(g, 1, a);
  a = E.autoStep(g, 1);
  assert.deepEqual(a, { t: 'discard', card: 'S13' }, 'nur ohne S13 ist die Hand komplett');
  act(g, 1, a);
  assert.deepEqual(E.autoStep(g, 1), { t: 'finish' });
  act(g, 1, E.autoStep(g, 1));
  assert.equal(g.phase, 'over'); assert.equal(g.winner, 1);
  // EIN Zeitablauf spielt den ganzen Zug: nehmen, ablegen, „Fertig“ → Sieg (Abschnitt 3, Punkt 3)
  const z = mk();
  assert.deepEqual(E.autoAction(z, 1), { t: 'auto' });
  const ev = act(z, 1, E.autoAction(z, 1));
  assert.equal(z.phase, 'over'); assert.equal(z.winner, 1); assert.equal(z.seq, 2, 'ein Zeitablauf = eine Aktion');
  assert.equal(ev.t, 'finish'); assert.equal(ev.seq, 2);
  assert.deepEqual(ev.steps, [{ t: 'take', seat: 1, card: 'D11' }, { t: 'discard', seat: 1, card: 'S13', complete: true, next: 1 }]);
  assert.deepEqual(z.players[1].hand, g.players[1].hand, 'gleiches Ergebnis wie Schritt für Schritt');
  // offene Karte hilft nicht → ziehen; gezogene unnütze Karte wieder ab
  const u = custom({ hands: [ALMOST, JUNK[0]], stock: ['C12', 'D6'], pile: ['H9', 'C5'], turn: 0 });
  assert.deepEqual(E.autoStep(u, 0), { t: 'draw' }, 'C5 hilft nicht');
  act(u, 0, { t: 'draw' });
  assert.equal(u.drawn, 'D6');
  const du = E.autoStep(u, 0);
  assert.equal(du.t, 'discard');
  assert.equal(E.missing(u.players[0].hand.filter((c) => c !== du.card), [4, 3, 3]), 1, 'die Fehlzahl wird nicht schlechter');
  const eu = act(u, 0, { t: 'auto' });
  assert.equal(eu.t, 'discard'); assert.equal(eu.steps, undefined); assert.equal(u.turn, 1); assert.equal(u.phase, 'play');
  // die fehlende Karte kommt verdeckt vom Stapel
  const h = custom({ hands: [ALMOST, JUNK[0]], stock: ['C12', 'D11'], pile: ['H9', 'C5'], turn: 0 });
  assert.deepEqual(E.autoStep(h, 0), { t: 'draw' });
  act(h, 0, { t: 'draw' });
  assert.equal(h.drawn, 'D11');
  const d = E.autoStep(h, 0);
  assert.deepEqual(d, { t: 'discard', card: 'S13' });
  // Zeitablauf mitten im Zug (schon gezogen): Rest des Zugs in einer Aktion
  assert.deepEqual(E.autoAction(h, 0), { t: 'auto' });
  const e2 = act(h, 0, { t: 'auto' });
  assert.equal(h.phase, 'over'); assert.equal(e2.t, 'finish');
  assert.deepEqual(e2.steps, [{ t: 'discard', seat: 0, card: d.card, complete: true, next: 0 }]);
});

test('Zeitablauf: ein Zeitablauf pro Zug, Uhr pro Zug (turnSeq), gezogene Karte in ev.steps nur für den Zieher', () => {
  const rng = mulberry32(404);
  for (let k = 0; k < 30; k++) {
    const g = E.createGame(people(2 + (k % 2)), { rng, elf: k % 3 !== 0 });
    for (let t = 0; t < 25 && g.phase === 'play'; t++) {
      const seat = g.turn, turns = g.turns, seq = g.seq;
      assert.equal(g.turnSeq, g.seq, 'Zugbeginn: turnSeq = seq');
      const a = E.autoAction(g, seat);
      act(g, seat, a);
      assert.ok(g.phase === 'over' || g.turns === turns + 1, 'ein Zeitablauf beendet den Zug');
      assert.equal(g.seq, seq + 1);
      assert.equal(g.turnSeq, g.seq, 'neuer Zug: turnSeq = seq');
      const steps = g.ev.steps || [];
      // (mit elfter Karte ist der erste Zug nur das Ablegen – oder Ablegen und „Fertig“)
      if (t === 0 && g.elf) assert.ok(g.ev.t === 'discard' || (g.ev.t === 'finish' && steps.length === 1 && steps[0].t === 'discard'));
      else assert.ok(steps.length >= 1 && ['draw', 'take'].includes(steps[0].t));
      for (let i = -1; i < g.players.length; i++) checkView(g, i);
    }
  }
  // turnSeq bleibt innerhalb eines Zugs (ziehen → ablegen → „Fertig“) gleich
  const g = custom({ hands: [ALMOST, JUNK[0]],
    stock: ['C12', 'D6'], pile: ['H9', 'D11'], turn: 0 });
  const ts = g.turnSeq;
  act(g, 0, { t: 'take' });
  assert.equal(g.turnSeq, ts);
  act(g, 0, { t: 'discard', card: 'S13' });
  assert.equal(g.step, 'finish'); assert.equal(g.turnSeq, ts, '„Fertig“ gehört noch zum selben Zug');
  assert.equal(E.viewFor(g, 1).turnSeq, ts);
  act(g, 0, { t: 'finish' });
  assert.equal(g.turnSeq, g.seq);
  // 'auto' ist kein Zug für Fremde und nach dem Ende ungültig
  rejects(g, 0, { t: 'auto' }, 'Runde vorbei');
  const h = E.createGame(people(3), { rng: mulberry32(9), startBy: 'set', startSeat: 0 });
  rejects(h, 1, { t: 'auto' }, 'nicht dran');
});

test('Automatik legt streng die unwichtigste Karte ab – auch nach vielem Umdrehen (Befund: Prüfsumme/Lücke mehr)', () => {
  // Prüfer-Lage: 8× umgedreht, seq 62 – früher legte die Automatik H2 ab und brach Herz A-2-3 auf
  const hand = ['H14', 'H2', 'S11', 'S9', 'C5', 'S7', 'D10', 'S13', 'S14', 'H3', 'D3', 'S3', 'C3'];
  const s = E.createGame(people(3), { startBy: 'set', startSeat: 1, rng: mulberry32(1) });
  s.players[1].hand = hand.slice(); s.step = 'discard'; s.taken = null; s.flips = 8; s.seq = 62;
  assert.equal(E.worstCard(hand, s.lens, null), 'D3');
  assert.equal(refWorst(hand, s.lens, null), 'D3');
  assert.deepEqual(E.autoStep(s, 1), { t: 'discard', card: 'D3' });
  for (let f = 0; f < 20; f++) { s.flips = f; s.seq = 50 + f; assert.equal(E.autoStep(s, 1).card, 'D3'); }
  // Zeitablauf-Partien Schritt für Schritt: vor einer nachgewiesenen Wiederholung immer worstCard
  const rng = mulberry32(8080);
  let checked = 0, flipped = 0;
  for (let k = 0; k < 60; k++) {
    const g = E.createGame(people(2 + (k % 2)), { rng, elf: k % 4 < 2 });
    // echte Partien drehen den Stapel selten dreimal um: jede zweite beginnt so, als wäre das schon geschehen
    if (k % 2) g.flips = E.STALL_FLIPS + 3;
    for (let st = 0; st < 1500 && g.phase === 'play'; st++) {
      const a = E.autoStep(g, g.turn);
      if (a.t === 'discard' && !g.stall) {
        const p = g.players[g.turn];
        assert.equal(a.card, E.worstCard(p.hand, g.lens, g.taken), 'Automatik = worstCard');
        checked++;
        if (g.flips >= E.STALL_FLIPS) flipped++;
      }
      act(g, g.turn, a);
    }
  }
  assert.ok(checked > 300 && flipped > 50, 'geprüft ' + checked + ', davon nach vielem Umdrehen ' + flipped);
});

test('Schleifen-Erkennung: nur eine echte Wiederholung schaltet das Sicherheitsnetz der Automatik ein', () => {
  // Zwei Spieler, die sich gegenseitig nichts nützen: Stapel leer, Ablage kehrt ungemischt zurück
  const rng = mulberry32(2718);
  let stalls = 0;
  for (let k = 0; k < 200 && stalls < 3; k++) {
    const g = E.createGame(people(2 + (k % 2)), { rng });
    let turns = 0;
    while (g.phase === 'play') {
      assert.ok(++turns < 20000, 'Partie endet');
      const before = g.stall;
      act(g, g.turn, E.autoAction(g, g.turn));
      if (!before && g.stall) {
        assert.equal(g.ev.steps[0].t, 'draw'); assert.equal(g.ev.steps[0].flip, true, 'erkannt wird beim Umdrehen');
        assert.equal(new Set(g.loops).size, g.loops.length, 'Fingerabdrücke eindeutig');
        stalls++;
      }
    }
    assert.deepEqual(clone(g), g, 'reines JSON');
  }
  // (echte Wiederholungen sind mit 10 Karten selten; die gebaute Lage unten prüft die Erkennung sicher)
  // gleicher Stand zweimal beim Umdrehen → stall
  const hands = [
    ['H2', 'H3', 'H9', 'S5', 'S6', 'S11', 'D2', 'D7', 'D13', 'C4'],
    ['H5', 'H6', 'H12', 'S2', 'S8', 'S13', 'D4', 'D5', 'D10', 'C3']
  ];
  const g = custom({ hands, stock: [], pile: ['D9', 'S4', 'D12'], turn: 0 });
  const snap = clone(g);
  act(g, 0, { t: 'draw' });
  assert.equal(g.stall, false); assert.equal(g.loops.length, 1);
  const h = clone(snap); h.loops = g.loops.slice();
  act(h, 0, { t: 'draw' });
  assert.equal(h.stall, true, 'derselbe Stand beim Umdrehen → Wiederholung');
});

test('Ungültige Aktionen verändern nie den Zustand; falsche Plätze und Formen', () => {
  const g = E.createGame(people(3), { rng: mulberry32(8), elf: false });
  const t = g.turn;
  for (const seat of [-1, 3, 1.5, 'x', null]) rejects(g, seat, { t: 'draw' });
  rejects(g, (t + 1) % 3, { t: 'draw' });
  rejects(g, t, { t: 'discard', card: g.players[t].hand[0] });
  rejects(g, t, { t: 'discard' });
  rejects(g, t, 'draw');
  act(g, t, { t: 'draw' });
  rejects(g, t, { t: 'discard', card: 42 });
  rejects(g, t, { t: 'discard', card: g.players[(t + 1) % 3].hand[0] });
  rejects(g, t, { t: 'finish' });
});

/* ---------- Zufallspartien gegen das Referenzmodell ---------- */
const stats = { games: 0, steps: 0, wins: 0, flips: 0, takes: 0, finishSteps: 0, rejected: 0, flipOnlyTake: 0 };
function randomAction(g, rng) {
  const n = g.players.length, all = g.stock.concat(g.pile, ...g.players.map((p) => p.hand));
  const seat = rng() < 0.8 ? g.turn : Math.floor(rng() * (n + 1)) - (rng() < 0.1 ? 1 : 0);
  const k = Math.floor(rng() * 5);
  const a = k === 0 ? { t: 'draw' } : k === 1 ? { t: 'take' } : k === 2 ? { t: 'finish' } : k === 3 ? { t: 'zz' } :
    { t: 'discard', card: rng() < 0.7 && g.players[g.turn] ? g.players[g.turn].hand[Math.floor(rng() * g.players[g.turn].hand.length)] : all[Math.floor(rng() * all.length)] };
  return { seat, a };
}
function playRandom(n, elf, rng, opt) {
  const g = E.createGame(people(n), { rng, elf, startBy: 'after', startSeat: Math.floor(rng() * n) });
  const deck0 = sorted(g.stock.concat(...g.players.map((p) => p.hand)));
  assert.deepEqual(deck0, sorted(allFaces()));
  let steps = 0;
  while (g.phase === 'play' && steps < opt.max) {
    steps++;
    // ab und zu eine zufällige (oft ungültige) Aktion: Legalität wie Referenz, Ablehnung ändert nichts
    if (rng() < 0.15) {
      const { seat, a } = randomAction(g, rng);
      const legal = typeof seat === 'number' && seat >= 0 && seat < n ? refLegal(g, seat, a) : false;
      if (!legal) { rejects(g, seat, a, 'Referenz: ungültig'); stats.rejected++; continue; }
    }
    const seat = g.turn;
    // Vorschläge: legal laut Referenz, null für alle anderen Plätze
    for (let i = 0; i < n; i++) {
      const b = E.botAction(g, i), au = E.autoAction(g, i);
      if (i === seat) {   // die Einzelschritte von 'auto' prüft refApply (legal laut Referenz)
        assert.ok(refLegal(g, i, b), 'Bot legal: ' + JSON.stringify(b));
        assert.deepEqual(au, g.step === 'finish' ? { t: 'finish' } : { t: 'auto' });
      } else { assert.equal(b, null); assert.equal(au, null); assert.equal(E.autoStep(g, i), null); }
    }
    const legal = E.legalActions(g, seat);
    // legalActions = genau die Aktionen, die die Referenz erlaubt
    const refList = [{ t: 'draw' }, { t: 'take' }, { t: 'finish' }].filter((a) => refLegal(g, seat, a))
      .concat(g.players[seat].hand.map((c) => ({ t: 'discard', card: c })).filter((a) => refLegal(g, seat, a)));
    assert.deepEqual(legal.map((a) => JSON.stringify(a)).sort(), refList.map((a) => JSON.stringify(a)).sort(), 'legalActions');
    if (g.step === 'draw' && !g.stock.length && g.pile.length < 2) stats.flipOnlyTake++;
    const r = rng();
    const a = r < opt.bot ? E.botAction(g, seat) : r < opt.bot + 0.15 ? E.autoAction(g, seat) : legal[Math.floor(rng() * legal.length)];
    const pre = clone(g);
    if (a.t === 'finish') stats.finishSteps++;
    if (a.t === 'take') stats.takes++;
    const res = E.applyAction(g, seat, a);
    const expect = refApply(pre, seat, a, g);
    assert.ok(res.ok, JSON.stringify(a) + ' ' + res.err);
    sameState(g, expect.st, 'Folgezustand nach ' + JSON.stringify(a));
    sameEv(g.ev, expect.ev, g, 'ev nach ' + JSON.stringify(a));
    checkCards(g, deck0);
    if (opt.views || g.ev.t === 'draw' || g.phase === 'over') for (let i = -1; i < n; i++) checkView(g, i);
    if (g.ev.flip) stats.flips++;
  }
  // Zustand ist reines JSON (net.js speichert ihn)
  assert.deepEqual(clone(g), g);
  stats.games++;
  stats.steps += steps;
  if (g.phase === 'over') {
    stats.wins++;
    assert.equal(g.reveal.seat, g.winner);
    assert.ok(refWin(g.players[g.winner].hand, LENS));
    assert.equal(g.players[g.winner].hand.length, HAND);
    assert.deepEqual(g.reveal.rest, []);
  }
  return g;
}

test('Zufallspartien (2 und 3 Spieler, mit und ohne elfte Karte): Legalität, Folgezustand und ev wie Referenz, Karten erhalten', () => {
  const rng = mulberry32(20261204);
  for (let round = 0; round < 40; round++) {
    for (const n of [2, 3]) for (const elf of [true, false]) {
      playRandom(n, elf, rng, { max: 250, bot: round % 2 ? 0.8 : 0.4, views: round % 5 === 0 });
    }
  }
  assert.ok(stats.games >= 160, 'Partien: ' + stats.games);
  assert.ok(stats.wins > 60, 'Siege: ' + stats.wins);
  assert.ok(stats.flips > 30, 'Umdrehen kommt vor: ' + stats.flips);
  assert.ok(stats.takes > 500 && stats.rejected > 1000 && stats.finishSteps > 40, JSON.stringify(stats));
  if (process.env.NAURANG_STATS) console.log(JSON.stringify(stats));
});

test('Lange Stapel-Zyklen: Nehmen-nur-Lage aus kleinen Restmengen wie Referenz', () => {
  // Hände groß, Stapel klein: viele Umdrehungen und die Lage „nur eine offene Karte, kein Stapel“
  const rng = mulberry32(31337);
  const before = stats.flipOnlyTake;
  for (let k = 0; k < 150; k++) {
    const n = 2 + (k % 2);
    const deck = E.buildDeck();
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const hands = Array.from({ length: n }, () => deck.splice(0, HAND));
    const g = custom({ hands, stock: deck.splice(0, Math.floor(rng() * 2)), pile: deck.splice(0, 1 + Math.floor(rng() * 2)), turn: k % n });
    const deck0 = sorted(g.stock.concat(g.pile, ...g.players.map((p) => p.hand)));
    for (let st = 0; st < 120 && g.phase === 'play'; st++) {
      const seat = g.turn, legal = E.legalActions(g, seat);
      if (g.step === 'draw' && !g.stock.length && g.pile.length < 2) stats.flipOnlyTake++;
      const a = rng() < 0.5 ? E.autoAction(g, seat) : legal[Math.floor(rng() * legal.length)];
      assert.ok(refLegal(g, seat, a));
      const pre = clone(g);
      act(g, seat, a);
      const expect = refApply(pre, seat, a, g);
      sameState(g, expect.st, 'Restlage');
      sameEv(g.ev, expect.ev, g, 'Restlage ev');
      checkCards(g, deck0);
    }
  }
  assert.ok(stats.flipOnlyTake > before + 50, 'Nehmen-nur-Lage kommt vor');
});

/* ---------- Bots und Zeitablauf allein ---------- */
function drive(n, elf, rng, chooser, limit) {
  const g = E.createGame(people(n), { rng, elf });
  const deck0 = sorted(g.stock.concat(...g.players.map((p) => p.hand)));
  let steps = 0;
  while (g.phase === 'play') {
    assert.ok(++steps < limit, 'Partie endet (' + n + ' Spieler)');
    const seat = g.turn;
    assert.deepEqual(E.clockSeats(g), [seat]);
    const a = chooser(g, seat);
    assert.ok(a && refLegal(g, seat, a), 'Vorschlag legal: ' + JSON.stringify(a));
    act(g, seat, a);
  }
  checkCards(g, deck0);
  assert.ok(refWin(g.players[g.winner].hand, g.lens));
  return g;
}

test('Nur Bots und nur Zeitablauf: 2 und 3 Spieler, mit und ohne elfte Karte, enden immer mit einem Sieger', () => {
  const rng = mulberry32(4242);
  let games = 0, net = 0, turns = 0;
  for (let k = 0; k < 400; k++) {
    const bot = k % 2 === 1, g = drive(2 + ((k >> 1) % 2), (k >> 2) % 2 === 0, rng, bot ? E.botAction : E.autoAction, 30000);
    if (bot ? g.flips >= E.STALL_FLIPS : g.stall) net++;
    games++; turns += g.turns;
  }
  assert.ok(games >= 400);
  assert.ok(turns / games < 60, 'Partien bleiben kurz: im Mittel ' + (turns / games).toFixed(1) + ' Züge');
  if (process.env.NAURANG_STATS) console.log('Sicherheitsnetz gebraucht: ' + net + ', Züge im Mittel ' + (turns / games).toFixed(1));
});

test('Automatik und Bots sind deterministisch (gleicher Zustand → gleicher Zug, kein Zufall nötig)', () => {
  const rng = mulberry32(55);
  for (let k = 0; k < 40; k++) {
    const g = E.createGame(people(3), { rng, elf: k % 2 === 0 });
    for (let st = 0; st < 60 && g.phase === 'play'; st++) {
      const c = clone(g);
      const a1 = E.autoStep(g, g.turn), a2 = E.autoStep(c, c.turn);
      assert.deepEqual(a1, a2);
      assert.deepEqual(E.autoAction(g, g.turn), E.autoAction(c, c.turn));
      assert.deepEqual(E.botAction(g, g.turn), E.botAction(c, c.turn, mulberry32(st)));
      assert.deepEqual(c, g, 'Vorschlag ändert den Zustand nicht');
      act(g, g.turn, st % 2 ? a1 : E.botAction(g, g.turn));
    }
  }
});

test('Bot-Gedächtnis: legt bei Gleichstand nicht ab, was der Nächste zuletzt offen genommen hat', () => {
  // Platz 0 fehlt D11; C5 und die gezogene S13 sind gleich unwichtig (beide ohne Nachbarn).
  const g = custom({
    hands: [['H14', 'H2', 'H3', 'H4', 'S5', 'S6', 'S7', 'D9', 'D10', 'C5'], JUNK[0].map((c) => (c === 'C3' ? 'C7' : c))],
    stock: ['C12', 'D6', 'S13'], pile: ['H8'], turn: 0
  });
  act(g, 0, { t: 'draw' });   // S13
  // Automatik (ohne Gedächtnis): nach Nachbarn/Rang
  const auto = E.autoStep(g, 0).card;
  assert.equal(auto, 'C5');
  g.players[1].took = [E.face(auto)];   // der Nächste hat genau dieses Bild zuletzt genommen
  const bot = E.botAction(g, 0).card;
  assert.equal(bot, 'S13', 'Bot meidet das Bild, das der Nächste sammelt');
  assert.equal(E.missing(g.players[0].hand.filter((c) => c !== bot), [4, 3, 3]), E.missing(g.players[0].hand.filter((c) => c !== auto), [4, 3, 3]));
});

test('viewFor: Zuschauer, eigene Hand, Spielhilfe, Kopien statt Verweise', () => {
  const g = E.createGame(people(3), { rng: mulberry32(12), elf: false, startBy: 'set', startSeat: 1 });
  const vs = checkView(g, -1);
  assert.equal(vs.my, null);
  assert.ok(vs.players.every((p) => p.hand === null));
  assert.equal(vs.game, 'naurang'); assert.equal(vs.decks, 1); assert.equal(vs.cards, 52); assert.equal(vs.elf, false);
  assert.ok(!('level' in vs), 'keine Stufen mehr');
  assert.deepEqual(vs.lens, [4, 3, 3]); assert.equal(vs.hand, 10); assert.equal(vs.top, null);
  assert.deepEqual(vs.clock, [1]); assert.equal(vs.step, 'draw'); assert.equal(vs.startBy, 'set');
  const v1 = checkView(g, 1);
  assert.equal(v1.my.myTurn, true); assert.equal(v1.my.step, 'draw'); assert.equal(v1.my.canDraw, true);
  assert.equal(v1.my.canTake, false); assert.equal(v1.my.take, null);
  assert.equal(v1.my.missing, E.missing(g.players[1].hand, [4, 3, 3]));
  const v0 = checkView(g, 0);
  assert.equal(v0.my.myTurn, false); assert.equal(v0.my.step, null); assert.equal(v0.my.canDraw, false);
  assert.equal(typeof v0.my.missing, 'number');
  // elfte Karte: der Startspieler sieht „ablegen“, alle 11 Karten erlaubt, nichts gesperrt
  const e = E.createGame(people(2), { rng: mulberry32(13), startBy: 'set', startSeat: 0 });
  const ve = checkView(e, 0);
  assert.equal(ve.step, 'discard'); assert.equal(ve.my.canDiscard, true); assert.equal(ve.my.locked, null); assert.equal(ve.my.drawn, null);
  assert.equal(ve.my.discardable.length, 11); assert.equal(ve.players[0].n, 11); assert.equal(ve.players[1].n, 10);
  // Änderungen an der Sicht ändern den Zustand nicht
  const before = JSON.stringify(g);
  v1.players[1].hand.push('X'); v1.ev.t = 'kaputt'; v1.lens.push(9); v1.my.rows.push(['Y']);
  assert.equal(JSON.stringify(g), before);
});

test('Laufzeit: missing für 11-Karten-Hände bleibt schnell (Mittel < 2 ms)', () => {
  const rng = mulberry32(777);
  const deck = E.buildDeck();
  let worst = 0;
  const t0 = process.hrtime.bigint();
  const N = 400;
  for (let k = 0; k < N; k++) {
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const t = process.hrtime.bigint();
    E.missing(deck.slice(0, 11), [4, 3, 3]);
    worst = Math.max(worst, Number(process.hrtime.bigint() - t) / 1e6);
  }
  const avg = Number(process.hrtime.bigint() - t0) / 1e6 / N;
  assert.ok(avg < 2, 'Mittel ' + avg.toFixed(3) + ' ms');
  assert.ok(worst < 50, 'langsamster Aufruf ' + worst.toFixed(1) + ' ms');
});
