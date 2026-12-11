'use strict';
/* Bots in drei Stärken (src/bots.js) für KARMA, Durak und Naurang.
 *  - Jede Stufe spielt ganze Partien nur mit gültigen Zügen zu Ende (auch gemischt an einem Tisch).
 *  - 'schwach' ist genau der bisherige Bot des Regelkerns; Unbekanntes fällt sicher auf ihn zurück.
 *  - Gedächtnis: Der Regelkern merkt sich offen aufgenommene Karten (KARMA p.known, Durak s.known) und zeigt sie
 *    in keiner Spielersicht.
 *  - Stärke: Mit festen Startwerten gewinnt 'stark' öfter als 'schwach' (KARMA, Naurang) bzw. wird seltener Durak.
 *  - Der Host (net.js) nimmt die Stufe aus den Raum-Einstellungen ({op:'opts', ai}).
 *
 * Ausführen:  node test/bots.test.cjs
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const src = (f) => require(path.join(__dirname, '..', 'src', f));
const B = src('bots.js');
const ENG = { karma: src('engine.js'), durak: src('durak.js'), naurang: src('naurang.js') };
const N = src('net.js');

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clone = (x) => JSON.parse(JSON.stringify(x));

/* Eine ganze Partie: Platz i spielt in der Stufe levels[i]. Jeder Zug muss gültig sein, die Partie muss enden. */
function play(game, levels, seed, each) {
  const E = ENG[game];
  const s = E.createGame(levels.map((_, i) => ({ name: 'P' + i, bot: true })), { rng: mulberry32(seed) });
  if (game === 'karma') levels.forEach((l, i) => assert.equal(E.applyAction(s, i, B.action(game, E, s, i, l)).ok, true, 'Tauschphase'));
  let steps = 0;
  while (s.phase === 'play') {
    assert.ok(++steps < 20000, game + ' ' + seed + ': Partie endet nicht');
    let moved = false;
    for (const seat of E.clockSeats(s)) {
      const a = B.action(game, E, s, seat, levels[seat]);
      if (!a) continue;
      const r = E.applyAction(s, seat, a);
      assert.equal(r.ok, true, game + ' ' + seed + ' Platz ' + seat + ' (' + levels[seat] + '): ' + JSON.stringify(a) + ' → ' + r.err);
      if (each) each(s, E);
      moved = true;
      break;
    }
    assert.ok(moved, game + ' ' + seed + ': niemand zieht');
  }
  return s;
}
/* Viele Partien, Plätze reihum getauscht → {stufe: {seats, win, lose}} */
function series(game, levels, n, seed0) {
  const stat = {};
  levels.forEach((l) => { stat[l] = { seats: 0, win: 0, lose: 0 }; });
  for (let g = 0; g < n; g++) {
    const lv = levels.map((_, i) => levels[(i + g) % levels.length]);
    const s = play(game, lv, seed0 + g);
    lv.forEach((l, i) => { stat[l].seats++; if (s.winner === i) stat[l].win++; if (s.loser === i) stat[l].lose++; });
  }
  return stat;
}
function seeded(t) {
  const real = Math.random;
  Math.random = mulberry32(99);   // der einfache KARMA-Bot würfelt, wenn sich eine Stellung wiederholt
  t.after(() => { Math.random = real; });
}

test('Stufen: schwach, mittel, stark – Unbekanntes heißt mittel', () => {
  assert.deepEqual(B.LEVELS, ['schwach', 'mittel', 'stark']);
  assert.equal(B.levelOf('stark'), 'stark');
  assert.equal(B.levelOf('???'), 'mittel');
  assert.equal(B.levelOf(undefined), 'mittel');
  assert.deepEqual(N.AI_LEVELS, B.LEVELS, 'net.js kennt dieselben Stufen');
});

test('schwach ist genau der Bot des Regelkerns; unbekanntes Spiel und Fehler fallen auf ihn zurück', (t) => {
  seeded(t);
  for (const game of ['karma', 'durak', 'naurang']) {
    play(game, ['schwach', 'schwach', 'schwach'], 5, (s, E) => {
      for (const seat of E.clockSeats(s)) assert.deepEqual(B.action(game, E, s, seat, 'schwach'), E.botAction(s, seat));
    });
  }
  const E = ENG.durak, s = E.createGame([{ name: 'a' }, { name: 'b' }], { rng: mulberry32(1) });
  assert.deepEqual(B.action('gibt-es-nicht', E, s, s.attacker, 'stark'), E.botAction(s, s.attacker));
  // Regelkern, der beim Nachdenken Fehler wirft: der einfache Bot spielt
  const broken = Object.assign({}, E, { options() { throw new Error('kaputt'); } });
  assert.deepEqual(B.action('durak', broken, s, s.attacker, 'stark'), E.botAction(s, s.attacker));
  // Regelkern, der den Vorschlag ablehnt: ebenso
  const strict = Object.assign({}, E, { applyAction() { return { ok: false, err: 'nein' }; } });
  assert.deepEqual(B.action('durak', strict, s, s.attacker, 'mittel'), E.botAction(s, s.attacker));
});

test('Alle Stufen spielen ganze Partien mit gültigen Zügen zu Ende (2 bis 5 Spieler, gemischt)', (t) => {
  seeded(t);
  const tables = [['mittel', 'stark'], ['stark', 'schwach', 'mittel'], ['stark', 'stark', 'mittel', 'mittel'], ['mittel', 'stark', 'schwach', 'stark', 'mittel']];
  for (const game of ['karma', 'durak', 'naurang']) {
    tables.forEach((lv, k) => {
      if (game === 'naurang' && lv.length > 3) return;   // Naurang: höchstens 3 Spieler
      for (let g = 0; g < 12; g++) {
        const s = play(game, lv, 100 * k + g);
        assert.equal(s.phase, 'over');
      }
    });
  }
});

test('Der Zustand bleibt beim Nachdenken unberührt', (t) => {
  seeded(t);
  for (const game of ['karma', 'durak', 'naurang']) {
    play(game, ['stark', 'mittel'], 3, (s, E) => {
      for (const seat of E.clockSeats(s)) {
        const before = JSON.stringify(s);
        B.action(game, E, s, seat, 'stark');
        B.action(game, E, s, seat, 'mittel');
        assert.equal(JSON.stringify(s), before);
      }
    });
  }
});

test('KARMA-Gedächtnis: aufgenommene Karten stehen in p.known, gespielte fallen wieder heraus, keine Sicht zeigt sie', (t) => {
  seeded(t);
  let seen = 0;
  for (let g = 0; g < 10; g++) {
    play('karma', ['mittel', 'stark', 'schwach'], 40 + g, (s, E) => {
      const ev = s.ev;
      s.players.forEach((p, i) => {
        (p.known || []).forEach((c) => assert.equal(E.isJoker(c), false, 'Joker kommen nie auf die Hand'));
        if ((ev.t === 'pickup' || ev.t === 'flipfail') && ev.seat === i) {
          (p.known || []).forEach((c) => assert.ok(p.hand.includes(c), 'gemerkte Karte liegt auf der Hand'));
          if (ev.t === 'pickup' && ev.n > 0) { assert.ok(p.known.length >= ev.n); seen++; }
        }
        const v = E.viewFor(s, i);
        assert.equal(JSON.stringify(v).includes('"known"'), false, 'known steht in keiner Sicht');
      });
    });
  }
  assert.ok(seen > 5, 'es wurde aufgenommen');
});

test('KARMA: die verdeckt aufgedeckte Karte merkt sich niemand, die letzte offene Karte schon', () => {
  const E = ENG.karma;
  const s = E.createGame([{ name: 'a' }, { name: 'b' }], { rng: mulberry32(2), startSeat: 0 });
  E.applyAction(s, 0, { t: 'ready' }); E.applyAction(s, 1, { t: 'ready' });
  const p = s.players[0];
  s.stock = []; s.pile = ['H9', 'S13'];
  p.hand = []; p.up = [null, null, 'D4']; p.down = ['C5', null, null];
  assert.equal(E.applyAction(s, 0, { t: 'pickup' }).ok, true);
  assert.deepEqual(p.known.slice().sort(), ['D4', 'H9', 'S13'], 'Stapel und die letzte offene Karte');
  s.turn = 0; s.freePlay = false; s.pile = ['S14']; p.hand = []; p.known = [];
  assert.equal(E.applyAction(s, 0, { t: 'flip', slot: 0 }).ok, true);
  assert.deepEqual(p.hand.slice().sort(), ['C5', 'S14']);
  assert.deepEqual(p.known, ['S14'], 'die aufgedeckte C5 sah nur ihr Besitzer');
});

test('Durak-Gedächtnis: wer aufnimmt, dessen Karten stehen in s.known; die gezogene Trumpfkarte auch', (t) => {
  seeded(t);
  let took = 0, trump = 0;
  for (let g = 0; g < 12; g++) {
    play('durak', ['mittel', 'stark', 'schwach'], 70 + g, (s, E) => {
      const ev = s.ev;
      if (ev.t === 'took') {
        took++;
        ev.pile.forEach((c) => assert.ok(s.known[ev.def].includes(c), 'aufgenommene Karte gemerkt'));
      }
      if ((ev.t === 'took' || ev.t === 'bita') && !s.stock.length) {
        s.players.forEach((p, i) => { if (p.hand.includes(s.trumpCard)) { assert.ok(s.known[i].includes(s.trumpCard)); trump++; } });
      }
      assert.equal(JSON.stringify(E.viewFor(s, 0)).includes('"known"'), false, 'known steht in keiner Sicht');
    });
  }
  assert.ok(took > 5 && trump > 0);
});

test('KARMA stark: hebt die 7 auf, legt sie beim Tauschen offen und blockt, wenn der Nächste sicher nicht kann', () => {
  const E = ENG.karma;
  const mk = () => {
    const s = E.createGame([{ name: 'a' }, { name: 'b' }, { name: 'c' }], { rng: mulberry32(4), startSeat: 0 });
    return s;
  };
  let s = mk();
  s.players[0].hand = ['H7', 'S5', 'D9']; s.players[0].up = ['C4', 'S12', 'H13'];
  assert.deepEqual(B.action('karma', E, s, 0, 'stark'), { t: 'ready', swap: { hand: 'H7', up: 0 } }, 'die 7 kommt offen auf den Tisch');
  s.players.forEach((_, i) => E.applyAction(s, i, { t: 'ready' }));
  // 7 und 9 passen auf die 6: der einfache Bot legt die 7, mittel und stark behalten sie
  s.turn = 0; s.pile = ['C6']; s.players[0].hand = ['H7', 'D9', 'S14'];
  assert.deepEqual(E.botAction(s, 0), { t: 'play', cards: ['H7'] });
  assert.deepEqual(B.action('karma', E, s, 0, 'mittel'), { t: 'play', cards: ['D9'] });
  assert.deepEqual(B.action('karma', E, s, 0, 'stark'), { t: 'play', cards: ['D9'] });
  // Der Nächste hat nur noch offene Karten bis zum Buben: ein König zwingt ihn zum Aufnehmen
  s.stock = []; s.players[1].hand = []; s.players[1].up = ['D5', 'C11', null];
  s.players[0].hand = ['D9', 'S13', 'H14'];
  assert.deepEqual(B.action('karma', E, s, 0, 'mittel'), { t: 'play', cards: ['S13'] }, 'mittel sieht die offenen Karten');
  // Gedächtnis: Der Nächste hat einen Stapel aufgenommen, seine ganze Hand ist bekannt (höchstens Dame)
  s.players[1].up = ['D5', 'C11', 'C2']; s.players[1].hand = ['D4', 'H8', 'C12']; s.players[1].known = ['D4', 'H8', 'C12'];
  assert.deepEqual(B.action('karma', E, s, 0, 'mittel'), { t: 'play', cards: ['D9'] }, 'mittel merkt sich nichts');
  assert.deepEqual(B.action('karma', E, s, 0, 'stark'), { t: 'play', cards: ['S13'] }, 'stark weiß, dass er auf den König nichts hat');
});

test('Durak stark: rechnet das Endspiel zu zweit aus', () => {
  const E = ENG.durak;
  const s = E.createGame([{ name: 'a' }, { name: 'b' }], { rng: mulberry32(7), startBy: 'set', startSeat: 0 });
  s.trump = 'C'; s.trumpCard = 'C6'; s.stock = []; s.firstBout = false;
  s.discard = E.fullDeck(36).filter((c) => !['H6', 'C14', 'H10', 'D7'].includes(c));
  // Die niedrige Herz 6 würde geschlagen (Herz 10), danach schlägt nichts das Trumpf-Ass … aber erst das Ass, dann die 6
  // verliert nie: Der Gegner muss das Ass nehmen. Wichtig ist nur, dass der Bot einen Gewinnweg findet.
  s.players[0].hand = ['H6', 'C14']; s.players[1].hand = ['H10', 'D7'];
  s.attacker = 0; s.defender = 1; s.turn = 0;
  let steps = 0;
  while (s.phase === 'play' && steps++ < 50) {
    for (const seat of E.clockSeats(s)) {
      const a = seat === 0 ? B.action('durak', E, s, 0, 'stark') : E.botAction(s, 1);
      if (a && E.applyAction(s, seat, a).ok) break;
    }
  }
  assert.equal(s.phase, 'over');
  assert.notEqual(s.loser, 0, 'der starke Bot wird hier nicht Durak');
});

test('Naurang stark: nimmt die Karte, die fehlt, und gibt dem Gegner nicht die Karte, die ihm zum Sieg fehlt', () => {
  const E = ENG.naurang;
  const s = E.createGame([{ name: 'a' }, { name: 'b' }], { rng: mulberry32(3), startBy: 'set', startSeat: 0, elf: false });
  const p = s.players[0];
  // Reihen 4+3+3 mit 10 Karten: Herz 2–5, Pik 7–9, Kreuz 10 und Bube (Dame fehlt), dazu eine übrige Karte
  p.hand = ['H2', 'H3', 'H4', 'H5', 'S7', 'S8', 'S9', 'C10', 'C11', 'D3'];
  s.stock = s.stock.filter((c) => !p.hand.includes(c) && c !== 'C12');
  s.pile = ['D13', 'C12'];
  for (const lvl of ['mittel', 'stark']) assert.deepEqual(B.action('naurang', E, s, 0, lvl), { t: 'take' }, lvl + ' nimmt die Kreuz-Dame');
  const c = clone(s);
  assert.equal(E.applyAction(c, 0, { t: 'take' }).ok, true);
  const d = B.action('naurang', E, c, 0, 'stark');
  assert.equal(d.t, 'discard');
  assert.equal(d.card, 'D3', 'die übrige Karte geht weg');
  assert.equal(E.applyAction(c, 0, d).ok, true);
  assert.deepEqual(B.action('naurang', E, c, 0, 'stark'), { t: 'finish' });
});

test('Stärke: stark gewinnt KARMA öfter als schwach und mittel liegt dazwischen', (t) => {
  seeded(t);
  const a = series('karma', ['schwach', 'stark'], 300, 1000);
  assert.ok(a.stark.win > a.schwach.win * 1.3, 'stark ' + a.stark.win + ' : schwach ' + a.schwach.win);
  const b = series('karma', ['schwach', 'mittel'], 300, 1000);
  assert.ok(b.mittel.win > b.schwach.win * 1.15, 'mittel ' + b.mittel.win + ' : schwach ' + b.schwach.win);
  const c = series('karma', ['schwach', 'stark', 'schwach', 'stark'], 200, 3000);
  assert.ok(c.stark.lose < c.schwach.lose, 'zu viert verliert stark seltener: ' + c.stark.lose + ' : ' + c.schwach.lose);
});

test('Stärke: stark wird seltener Durak als mittel, mittel seltener als schwach', (t) => {
  seeded(t);
  const a = series('durak', ['schwach', 'mittel'], 300, 1000);
  assert.ok(a.mittel.lose < a.schwach.lose * 0.9, 'mittel ' + a.mittel.lose + ' : schwach ' + a.schwach.lose);
  const b = series('durak', ['mittel', 'stark'], 150, 1000);
  assert.ok(b.stark.lose < b.mittel.lose * 0.85, 'stark ' + b.stark.lose + ' : mittel ' + b.mittel.lose);
});

test('Stärke: stark gewinnt Naurang öfter als schwach', (t) => {
  seeded(t);
  const a = series('naurang', ['schwach', 'stark'], 200, 1000);
  assert.ok(a.stark.win > a.schwach.win, 'stark ' + a.stark.win + ' : schwach ' + a.schwach.win);
});

test('Host: {op:"opts", ai} stellt die Stufe ein, steht im Raum, und die Bots ziehen in dieser Stufe', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1750000000000 });
  const T0 = Object.assign({}, N.T), realRandom = Math.random, had = globalThis.KarmaBots;
  Object.assign(N.T, { tick: 5, ping: 40, bot: 4, sweep: 25, turn: 0, swap: 0, start: 0 });
  Math.random = mulberry32(1);
  N.memBus.rooms = {};
  const seen = [];
  globalThis.KarmaBots = Object.assign({}, B, { action(game, E, s, seat, level) { seen.push(game + ':' + level); return B.action(game, E, s, seat, level); } });
  t.after(() => { Math.random = realRandom; Object.assign(N.T, T0); N.memBus.rooms = {}; globalThis.KarmaBots = had; });
  const host = N.createSession({ transport: 'mem' });
  host.host('Host');
  const snap = () => host.snap;
  assert.equal(snap().room.ai, 'mittel', 'Vorgabe');
  assert.equal(host.lobby({ op: 'opts', ai: 'unfug' }), false);
  assert.equal(host.lobby({ op: 'opts', ai: 'stark' }), true);
  assert.equal(snap().room.ai, 'stark');
  assert.equal(host.lobby({ op: 'addBot' }), true);
  assert.equal(host.lobby({ op: 'addBot' }), true);
  assert.equal(host.lobby({ op: 'start' }), true);
  for (let i = 0; i < 200; i++) t.mock.timers.tick(1);
  assert.ok(seen.length >= 2 && seen.every((x) => x === 'karma:stark'), 'Bots fragen KarmaBots in der gewählten Stufe: ' + seen.slice(0, 4));
  assert.equal(host.lobby({ op: 'opts', ai: 'schwach' }), true, 'auch während der Partie');
  assert.equal(snap().room.ai, 'schwach');
  assert.equal(host.lobby({ op: 'opts', mix: false }), true);
  assert.equal(snap().room.ai, 'schwach', 'andere Einstellungen lassen die Stufe stehen');
});

test('Durak „Mitlegen: Sofort“: mittel und stark legen sofort mit dazu, ohne auf den Verteidiger zu warten; die Partie endet', (t) => {
  seeded(t);
  const E = ENG.durak;
  for (const lv of [['mittel', 'mittel', 'mittel'], ['stark', 'mittel', 'schwach', 'stark']]) {
    let early = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const s = E.createGame(lv.map((_, i) => ({ name: 'P' + i, bot: true })), { rng: mulberry32(seed), joinIn: true });
      let steps = 0;
      while (s.phase === 'play') {
        assert.ok(++steps < 20000, 'Partie endet nicht');
        let moved = false;
        for (const seat of E.botSeats(s)) {
          const a = B.action('durak', E, s, seat, lv[seat]);
          if (!a) continue;
          const onClock = E.clockSeats(s).includes(seat);
          assert.equal(E.applyAction(s, seat, a).ok, true, 'Platz ' + seat + ': ' + JSON.stringify(a));
          if (!onClock && a.t === 'throw' && lv[seat] !== 'schwach') early++;
          moved = true;
          break;
        }
        assert.ok(moved, 'niemand zieht');
      }
    }
    assert.ok(early > 0, lv.join('/') + ': mindestens einmal sofort mit angegriffen');
  }
});
