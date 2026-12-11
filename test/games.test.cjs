'use strict';
/* Karma – mehrere Spiele in einem Raum (KARMA, Durak, Naurang, Tartib) über src/net.js:
 *   - Spiel wechseln in der Lobby (op 'opts', game), Strichliste zurücksetzen, Höchstzahl Spieler je Spiel
 *   - Deck-Wahl je Spiel (KARMA 'auto'|1|1.5|2, Durak 'auto'|36|52), cleanRoom für beide
 *   - „Wer fängt an?“ (op 'opts', start): loser, after, random, set, trump – samt Rückfall ohne Verlierer
 *   - Zeitlimit über E.clockSeats: bei Ablauf zieht der Host für jeden Sitz, auf den gewartet wird
 *   - Bots bei mehreren wartenden Sitzen, Strichliste „wie oft Durak“, Speichern/Fortsetzen
 *   - Aushang meldet das Spiel
 *   - Naurang und Tartib (DESIGN.md 14): Spielwechsel, Stufe und Grenze, Decks je Stufe, reihum nach Spielern,
 *     Uhr je Zug bzw. Fertig-Uhr, Strichliste und Markierung (Rosette, Drachen), Bot-Takt, Speichern, Aushang
 *
 * Durak: bevorzugt der echte Regelkern (src/durak.js); fehlt er, springt ein kleiner Ersatz ein, der dieselbe
 * Schnittstelle hat (fakeDurak). Für die Zeitlimit- und Bot-Reihenfolge-Prüfungen wird immer der Ersatz benutzt,
 * weil dort genau feststeht, auf wen gewartet wird.
 *
 * Ausführen:  node --test test/games.test.cjs
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const E = require(path.join(__dirname, '..', 'src', 'engine.js'));
const N = require(path.join(__dirname, '..', 'src', 'net.js'));
let REAL = null;
try { REAL = require(path.join(__dirname, '..', 'src', 'durak.js')); } catch (e) { REAL = null; }
const NE = require(path.join(__dirname, '..', 'src', 'naurang.js'));
const TE = require(path.join(__dirname, '..', 'src', 'tartib.js'));
if (process.env.KARMA_FAKE_DURAK) REAL = null;   // zum Prüfen der Tests mit dem Ersatz: KARMA_FAKE_DURAK=1 node --test …

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Ersatz-Durak mit der Schnittstelle von DurakEngine. Jeder hat 2 Karten (wer „Dumm“ im Namen trägt: 3).
 * In jedem Durchgang muss jeder, der noch Karten hat, „fertig“ sagen ({t:'done'}, kostet eine Karte) – die Uhr
 * wartet also auf mehrere Sitze gleichzeitig. Wer zuerst leer ist, ist winner; bleibt einer übrig, ist er der Durak;
 * werden die Letzten gleichzeitig leer: Unentschieden. Startsitz wie bei DurakEngine ('after' = Sitz nach startSeat). */
function fakeDurak() {
  const F = {
    id: 'durak', MAX_PLAYERS: 8, DECK_OPTS: ['auto', 36, 52], fake: true,
    deckFor(n, want) { if (want === 52) return 52; if (want === 36 && n <= 6) return 36; return n <= 6 ? 36 : 52; },
    maxPlayers(d) { return d === 36 ? 6 : 8; },
    createGame(players, op) {
      op = op || {};
      const n = players.length, rng = op.rng || Math.random, ss = op.startSeat;
      const valid = Number.isInteger(ss) && ss >= 0 && ss < n;
      let by = op.startBy, att;
      if (by === 'random') att = Math.min(n - 1, Math.floor(rng() * n));
      else if ((by === 'set' || by === 'loser') && valid) att = ss;
      else if (by === 'after' && valid) att = (ss + 1) % n;
      else { by = 'trump'; att = 0; }
      const ps = players.map((p) => ({ name: String(p.name), bot: !!p.bot, hand: /Dumm/.test(p.name) ? ['H6', 'H7', 'H8'] : ['H6', 'H7'], ready: false }));
      const g = { game: 'durak', players: ps, decks: F.deckFor(n, op.deck), mixed: !!op.mixed, holdStart: false, phase: 'play', turn: att,
        startSeat: att, startBy: by, need: [], finished: [], winner: null, loser: null, draw: false, seq: 1, ev: { seq: 1, t: 'deal' } };
      g.need = F._order(g, att);
      return g;
    },
    _order(g, from) {
      const out = [];
      for (let i = 0; i < g.players.length; i++) { const s = (from + i) % g.players.length; if (g.players[s].hand.length) out.push(s); }
      return out;
    },
    clockSeats(s) { return s.phase === 'play' ? s.need.slice() : []; },
    applyAction(s, seat, a) {
      if (s.phase !== 'play' || !a || a.t !== 'done' || s.need.indexOf(seat) < 0) return { ok: false, err: 'not-now' };
      s.players[seat].hand.pop();
      s.need = s.need.filter((x) => x !== seat);
      let ev = { t: 'done', seat };
      if (!s.players[seat].hand.length) { s.finished.push(seat); if (s.winner === null) s.winner = seat; }
      if (!s.need.length) {
        const left = F._order(s, 0);
        if (left.length <= 1) {
          s.phase = 'over'; s.loser = left.length ? left[0] : null; s.draw = !left.length; s.turn = -1;
          ev = { t: 'bita', seat, over: true };
        } else { s.need = F._order(s, left[0]); ev = { t: 'bita', seat }; }
      }
      if (s.phase === 'play') s.turn = s.need[0];
      s.seq++; ev.seq = s.seq; s.ev = ev;
      return { ok: true };
    },
    legalActions(s, seat) { return s.phase === 'play' && s.need.indexOf(seat) >= 0 ? [{ t: 'done' }] : []; },
    botAction(s, seat) { return s.phase === 'play' && s.need.indexOf(seat) >= 0 ? { t: 'done' } : null; },
    autoAction(s, seat) { return s.phase === 'play' && s.need.indexOf(seat) >= 0 ? { t: 'done' } : null; },
    startPlay() { return { ok: false }; },
    viewFor(s, seat) {
      return { game: 'durak', phase: s.phase, turn: s.turn, seq: s.seq, ev: s.ev, decks: s.decks, startSeat: s.startSeat, startBy: s.startBy,
        winner: s.winner, loser: s.loser, draw: s.draw, clock: F.clockSeats(s), hand: (s.players[seat] || { hand: [] }).hand.slice(),
        players: s.players.map((p) => ({ name: p.name, bot: p.bot, n: p.hand.length })) };
    }
  };
  return F;
}
const D = REAL || fakeDurak();

const T_ORIG = Object.assign({}, N.T);
const FAST = { tick: 5, ping: 40, hostDead: 250, playerDead: 250, resend: 20, hello: 20, joinTimeout: 200, bot: 4, sweep: 25, turn: 0, swap: 0, start: 0, mix: false };

/* Künstliche Zeit, fester Zufall; Regelkerne werden umhüllt, damit die Tests sehen, womit ausgeteilt wurde
 * (w.opts) und welche Aktionen der Host anwendet (w.applied). */
function world(t, o) {
  o = o || {};
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1750000000000 });
  Object.assign(N.T, FAST, o.T || {});
  const realRandom = Math.random;
  Math.random = mulberry32(o.seed || 1);
  N.memBus.rooms = {}; N.memBus.drop = 0; N.memBus.delay = 0;
  const w = { games: [], opts: [], applied: [], game: null, dealRng: mulberry32((o.seed || 1) * 7919 + 3) };
  const wrap = (eng) => Object.assign({}, eng, {
    createGame(ps, op) {
      w.opts.push(Object.assign({}, op));
      const g = eng.createGame(ps, Object.assign({}, op, { rng: w.dealRng }));
      w.games.push(g); w.game = g;
      return g;
    },
    applyAction(g, seat, a) {
      const r = eng.applyAction(g, seat, a);
      w.applied.push({ seat, a, ok: r.ok, at: Date.now(), seq: g.seq });
      return r;
    }
  });
  w.karma = wrap(E);
  w.durak = wrap(o.durak || D);
  w.naurang = wrap(NE);
  w.tartib = wrap(TE);
  w.emos = [];
  w.session = (store) => {
    const s = N.createSession({ engine: w.karma, engines: { durak: w.durak, naurang: w.naurang, tartib: w.tartib }, transport: 'mem', storage: store || null,
      onUpdate() { s.updates++; }, onEmo(e) { w.emos.push(e); } });
    s.updates = 0;
    return s;
  };
  w.host = (name, bots) => {
    const h = w.session();
    h.host(name || 'Host');
    for (let i = 0; i < (bots || 0); i++) assert.equal(h.lobby({ op: 'addBot' }), true);
    return h;
  };
  w.tick = (ms) => t.mock.timers.tick(ms);
  w.until = (pred, maxMs, what, step) => {
    step = step || 1;
    for (let i = 0; i <= (maxMs || 3000); i += step) { if (pred()) return i; t.mock.timers.tick(step); }
    assert.fail('Zeitüberschreitung (' + (maxMs || 3000) + ' ms virtuell): ' + (what || pred.toString()));
  };
  /* Runde von außen beenden (für die Startspieler-Prüfungen): Verlierer setzen, Partie vorbei. */
  w.finish = (loser) => { w.game.phase = 'over'; w.game.loser = loser; if (w.game.winner == null) w.game.winner = loser === 0 ? 1 : 0; };
  t.after(() => {
    Math.random = realRandom;
    Object.assign(N.T, T_ORIG);
    N.memBus.rooms = {}; N.memBus.drop = 0; N.memBus.delay = 0;
  });
  return w;
}
const lastOpts = (w) => w.opts[w.opts.length - 1];

/* ================================================================== Regelkern KARMA: Ergänzungen */

test('KarmaEngine: id, clockSeats (nur in der Spielphase der Spieler am Zug), startBy "after" als Kennzeichen', () => {
  assert.equal(E.id, 'karma');
  const g = E.createGame([{ name: 'A' }, { name: 'B' }, { name: 'C' }], { rng: mulberry32(3), startSeat: 2, startBy: 'after' });
  assert.deepEqual([g.startSeat, g.startBy, E.viewFor(g, 0).startBy], [2, 'after', 'after']);
  assert.deepEqual(E.clockSeats(g), [], 'Tauschphase: niemand');
  for (let i = 0; i < 3; i++) E.applyAction(g, i, { t: 'ready' });
  assert.deepEqual(E.clockSeats(g), [2]);
  g.phase = 'over';
  assert.deepEqual(E.clockSeats(g), []);
  if (REAL) { assert.equal(REAL.id, 'durak'); assert.equal(typeof REAL.clockSeats, 'function'); }
});

/* ================================================================== Spiel wechseln */

test('Spiel wechseln: nur in der Lobby, Strichliste und Deck-Wahl werden zurückgesetzt, der Gast sieht das Spiel', (t) => {
  const w = world(t);
  const host = w.host('Sio', 2);
  assert.equal(host.snap.room.game, 'karma');
  assert.equal(host.snap.room.tallyKind, 'wins');
  assert.equal(host.snap.room.max, 12);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby' && anna.snap.room, 500, 'Anna in der Lobby');
  assert.equal(anna.snap.room.game, 'karma');
  // ein Strich für Sitz 1 in KARMA, Deck-Wahl 2
  assert.equal(host.lobby({ op: 'opts', decks: 2 }), true);
  assert.equal(host.lobby({ op: 'start' }), true);
  assert.equal(w.opts.length, 1);
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), false, 'mitten in der Runde: kein Wechsel');
  assert.equal(host.snap.room.game, 'karma');
  assert.equal(host.lobby({ op: 'opts', game: 'karma', mix: false }), true, 'dasselbe Spiel nennen ist kein Wechsel');
  w.game.winner = 1;
  assert.equal(host.lobby({ op: 'design', table: 'hof' }), true);   // irgendein neuer Stand zählt den Strich
  assert.deepEqual(host.snap.room.wins, [0, 1, 0, 0]);
  assert.equal(host.lobby({ op: 'toLobby' }), true);
  assert.equal(host.lobby({ op: 'opts', game: 'poker' }), false);
  assert.equal(host.lobby({ op: 'opts', game: 'durak', decks: 2 }), false, 'KARMA-Deck gilt nicht für Durak – ganzer Befehl abgelehnt');
  assert.equal(host.snap.room.game, 'karma');
  assert.deepEqual(host.snap.room.wins, [0, 1, 0, 0], 'abgelehnt: nichts geändert');
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  assert.equal(host.snap.room.joinIn, false);
  assert.equal(host.lobby({ op: 'opts', joinIn: true }), true);
  assert.equal(host.snap.room.joinIn, true, 'Mitangreifen steht im Raum');
  assert.equal(host.lobby({ op: 'opts', joinIn: false }), true);
  const r = host.snap.room;
  assert.deepEqual([r.game, r.tallyKind, r.decks, r.decksNow, r.max, r.start, r.startSeat], ['durak', 'durak', 'auto', 36, 8, 'loser', -1]);
  assert.deepEqual(r.wins, [0, 0, 0, 0], 'neue Strichliste');
  w.until(() => anna.snap.room && anna.snap.room.game === 'durak', 500, 'Gast sieht Durak');
  assert.deepEqual(anna.snap.room, host.snap.room);
  // Durak-Runde: phase 'play' sofort, der Gast bekommt die Durak-Sicht
  assert.equal(host.lobby({ op: 'start' }), true);
  assert.equal(w.game.phase, 'play');
  assert.equal(lastOpts(w).deck, 36);
  assert.equal(lastOpts(w).holdStart, undefined, 'Durak hat keine Tauschphase');
  assert.equal(lastOpts(w).joinIn, false, 'Mitangreifen: Vorgabe aus');
  w.until(() => anna.snap.stage === 'game' && anna.snap.view && anna.snap.view.seq === w.game.seq, 500, 'Durak-Sicht beim Gast');
  assert.equal(anna.snap.room.game, 'durak');
  assert.deepEqual(anna.snap.view, w.durak.viewFor(w.game, 3));
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), false, 'mitten in der Durak-Runde: kein Wechsel');
  // Partie vorbei, Sitz 2 ist Durak: Strich und Strafe (room.lastDurak) – die bleibt auch in der Lobby
  assert.equal(host.snap.room.lastDurak, -1);
  w.game.phase = 'over'; w.game.loser = 2;
  assert.equal(host.lobby({ op: 'design', table: 'teehaus' }), true);
  assert.deepEqual([host.snap.room.wins, host.snap.room.lastDurak], [[0, 0, 1, 0], 2]);
  assert.equal(host.lobby({ op: 'toLobby' }), true);
  assert.equal(host.snap.room.lastDurak, 2, 'Mütze bleibt in der Lobby');
  w.until(() => anna.snap.room && anna.snap.room.lastDurak === 2, 500, 'Gast sieht die Mütze');
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), true);
  assert.equal(host.snap.room.lastDurak, -1, 'KARMA kennt keine Mütze');
  assert.deepEqual([host.snap.room.game, host.snap.room.decks, host.snap.room.tallyKind], ['karma', 'auto', 'wins']);
  host.lobby({ op: 'start' });
  assert.equal(w.game.phase, 'swap', 'wieder KARMA');
  anna.leave(); host.leave();
});

test('Bot-Namen: am Tisch steht ein Bot ohne „Bot “ – heißt ein Mensch schon so, heißt der Bot anders (auch nach dem Beitritt)', (t) => {
  const w = world(t);
  const host = w.host('Ada', 0);
  assert.equal(host.lobby({ op: 'addBot' }), true);
  const names = () => host.snap.lobby.players.map((p) => p.name);
  assert.deepEqual(names(), ['Ada', 'Bot Ben'], 'Bot Ada wäre „Ada“ wie der Host');
  assert.equal(host.lobby({ op: 'addBot' }), true);
  assert.deepEqual(names(), ['Ada', 'Bot Ben', 'Bot Cleo']);
  const ben = w.session();
  ben.join(host.snap.code, 'ben');
  w.until(() => ben.snap.stage === 'lobby' && ben.snap.lobby && ben.snap.lobby.players.length === 4, 500, 'Ben in der Lobby');
  assert.deepEqual(names(), ['Ada', 'Bot Dino', 'Bot Cleo', 'ben'], 'Bot Ben heißt um (Groß-/Kleinschreibung egal)');
  assert.deepEqual(ben.snap.lobby.players.map((p) => p.name), names(), 'der Gast sieht die neuen Namen');
  // In der laufenden Partie bleibt jeder Name, wie er ist
  assert.equal(host.lobby({ op: 'start' }), true);
  assert.deepEqual(w.game.players.map((p) => p.name), ['Ada', 'Bot Dino', 'Bot Cleo', 'ben']);
  ben.leave(); host.leave();
});

test('Höchstzahl je Spiel: Durak höchstens 8 – Wechsel bei mehr Spielern abgelehnt, addBot und Beitritt darüber hinaus auch', (t) => {
  const w = world(t);
  const host = w.host('Sio', 9);   // 10 Spieler
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), false);
  assert.equal(host.snap.room.game, 'karma');
  host.lobby({ op: 'kick', seat: 9 }); host.lobby({ op: 'kick', seat: 8 });
  assert.equal(host.snap.lobby.players.length, 8);
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  assert.equal(host.lobby({ op: 'addBot' }), false, 'voll für Durak');
  const gast = w.session();
  gast.join(host.snap.code, 'Gast');
  w.until(() => gast.snap.stage === 'error', 500, 'Beitritt abgelehnt');
  assert.equal(gast.snap.error, 'full');
  host.lobby({ op: 'kick', seat: 7 });
  const gast2 = w.session();
  gast2.join(host.snap.code, 'Gast2');
  w.until(() => gast2.snap.stage === 'lobby', 500, 'achter Platz frei');
  assert.equal(host.snap.lobby.players.length, 8);
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), true);
  for (let i = 0; i < 4; i++) assert.equal(host.lobby({ op: 'addBot' }), true);
  assert.equal(host.lobby({ op: 'addBot' }), false, 'KARMA: 12');
  gast2.leave(); host.leave();
});

test('Fehlt der Durak-Regelkern, bleibt der Raum bei KARMA (Wechsel abgelehnt, Fortsetzen fällt auf KARMA zurück)', (t) => {
  const w = world(t);
  const savedG = globalThis.DurakEngine;
  delete globalThis.DurakEngine;
  t.after(() => { if (savedG) globalThis.DurakEngine = savedG; });
  const data = {};
  const store = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
  const s = N.createSession({ engine: w.karma, transport: 'mem', storage: store });
  s.host('Sio'); s.lobby({ op: 'addBot' });
  assert.equal(s.lobby({ op: 'opts', game: 'durak' }), false);
  // gespeicherter Durak-Raum (z. B. von einer neueren Version), Regelkern fehlt: KARMA-Lobby
  const saved = JSON.parse(data[N.STORE_KEY]);
  saved.H.opts = { game: 'durak', decks: 52, start: 'trump' };
  saved.H.game = { phase: 'play', players: [], seq: 1 };
  const copy = { [N.STORE_KEY]: JSON.stringify(saved) };
  const store2 = { getItem: (k) => (k in copy ? copy[k] : null), setItem: (k, v) => { copy[k] = String(v); }, removeItem: (k) => { delete copy[k]; } };
  s.leave(true);
  const s2 = N.createSession({ engine: w.karma, transport: 'mem', storage: store2 });
  assert.equal(s2.resume(), true);
  assert.deepEqual([s2.snap.stage, s2.snap.room.game, s2.snap.room.decks, s2.snap.room.start], ['lobby', 'karma', 'auto', 'loser']);
  s2.leave();
});

/* ================================================================== Deck je Spiel */

test('Deck-Wahl je Spiel: KARMA 1/1,5/2, Durak 36/52 (36 nur bis 6 Spieler); room.decks/decksNow passen immer zum Spiel', (t) => {
  const w = world(t);
  const host = w.host('Sio', 2);
  assert.equal(host.lobby({ op: 'opts', decks: 36 }), false);
  assert.equal(host.lobby({ op: 'opts', decks: 1.5 }), true);
  assert.deepEqual([host.snap.room.decks, host.snap.room.decksNow], [1.5, 1.5]);
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  assert.deepEqual([host.snap.room.decks, host.snap.room.decksNow], ['auto', 36], 'Wechsel: Deck zurück auf auto');
  assert.equal(host.lobby({ op: 'opts', decks: 1.5 }), false);
  assert.equal(host.lobby({ op: 'opts', decks: 'x' }), false);
  assert.equal(host.lobby({ op: 'opts', decks: 52 }), true);
  assert.deepEqual([host.snap.room.decks, host.snap.room.decksNow], [52, 52]);
  assert.equal(host.lobby({ op: 'opts', decks: 36 }), true);
  assert.equal(host.snap.room.decksNow, 36);
  for (let i = 0; i < 4; i++) host.lobby({ op: 'addBot' });   // 7 Spieler: 36 Karten reichen nicht
  assert.deepEqual([host.snap.room.decks, host.snap.room.decksNow], [36, 52]);
  host.lobby({ op: 'start' });
  assert.equal(lastOpts(w).deck, 52);
  assert.equal(w.game.decks, 52);
  assert.equal(host.snap.room.decksNow, 52, 'laufende Partie: es gilt, womit ausgeteilt wurde');
  host.lobby({ op: 'toLobby' });
  host.lobby({ op: 'opts', decks: 'auto' });
  assert.equal(host.snap.room.decksNow, 52);
  host.lobby({ op: 'kick', seat: 6 });
  assert.equal(host.snap.room.decksNow, 36, '6 Spieler: 36 Karten');
  host.leave();
});

test('cleanRoom: nimmt beide Spiele an, alles Fremde fällt auf sichere Werte (alte Hosts: KARMA)', () => {
  const old = N.cleanRoom({ table: 'hof', cards: 'hood', wins: [1, 2], decks: 2, decksNow: 2, mix: false, turn: 20 });
  assert.deepEqual(old, { game: 'karma', table: 'hof', cards: 'hood', wins: [1, 2], tallyKind: 'wins', decks: 2, decksNow: 2,
    start: 'loser', startSeat: -1, startNow: '', level: 'normal', max: 12, mix: false, joinIn: false, turn: 20, lastDurak: -1, lastWin: -1, history: [], again: [] });
  assert.deepEqual(N.cleanRoom({ game: 'durak', history: [0, 7, 8, -1, 2.5, 'x', 3, 1, 1, 1, 1, 2] }).history, [8, -1, 2.5, 'x', 3, 1, 1, 1, 1, 2].map((x) => (Number.isInteger(x) && x >= 0 && x < 8 ? x : -1)), 'Verlauf: höchstens 10, nur gültige Sitze');
  assert.deepEqual(N.cleanRoom({ game: 'durak', again: [true, 1, 'ja', false] }).again, [true, false, false, false]);
  assert.deepEqual([N.cleanRoom({ game: 'durak', lastDurak: 3 }).lastDurak, N.cleanRoom({ game: 'durak', lastDurak: 8 }).lastDurak, N.cleanRoom({ lastDurak: 1.5 }).lastDurak], [3, -1, -1]);
  assert.deepEqual([N.cleanRoom({ startNow: 'random' }).startNow, N.cleanRoom({ startNow: 'trump' }).startNow, N.cleanRoom({ startNow: 'x' }).startNow], ['random', 'trump', '']);
  const d = N.cleanRoom({ game: 'durak', decks: 36, decksNow: 52, start: 'trump', startSeat: 3, tallyKind: 'durak', wins: [0, 3] });
  assert.deepEqual([d.game, d.decks, d.decksNow, d.start, d.startSeat, d.tallyKind, d.max, d.wins], ['durak', 36, 52, 'trump', 3, 'durak', 8, [0, 3]]);
  const mixed = N.cleanRoom({ game: 'durak', decks: 1.5, decksNow: 2, start: 'nope', startSeat: 8, tallyKind: 'x' });
  assert.deepEqual([mixed.decks, mixed.decksNow, mixed.start, mixed.startSeat, mixed.tallyKind], ['auto', 36, 'loser', -1, 'wins']);
  const k = N.cleanRoom({ game: 'poker', decks: 36, decksNow: 52, start: 'trump', startSeat: 2.5 });
  assert.deepEqual([k.game, k.decks, k.decksNow, k.start, k.startSeat], ['karma', 'auto', 1, 'loser', -1]);
  assert.deepEqual([N.cleanRoom({ start: 'set', startSeat: 11 }).startSeat, N.cleanRoom({ start: 'set', startSeat: 11 }).start], [11, 'set']);
  assert.equal(N.cleanRoom(null), null);
});

/* ================================================================== Wer fängt an? */

test('Wer fängt an? KARMA: loser (Vorgabe), after, random, set – ohne Verlierer wird ausgelost', (t) => {
  const w = world(t);
  const host = w.host('Sio', 2);
  assert.equal(host.snap.room.start, 'loser');
  assert.equal(host.lobby({ op: 'opts', start: 'trump' }), false, 'Trumpf gibt es nur bei Durak');
  assert.equal(host.lobby({ op: 'opts', start: 'set' }), false, '"set" braucht einen Sitz');
  assert.equal(host.lobby({ op: 'opts', start: 'set', startSeat: 3 }), false);
  assert.equal(host.lobby({ op: 'opts', start: 'set', startSeat: 1.5 }), false);
  // erste Runde, kein Verlierer: ausgelost (auch bei 'after')
  host.lobby({ op: 'opts', start: 'after' });
  assert.equal(host.snap.lobby.starter, -1);
  assert.equal(host.snap.room.startNow, 'random', 'ohne Verlierer: die Lobby sagt „wird ausgelost“');
  host.lobby({ op: 'start' });
  assert.equal(host.snap.room.startNow, '', 'während der Partie offen');
  assert.equal(lastOpts(w).startSeat, undefined);
  assert.equal(w.game.startBy, 'random');
  // after: Sitz nach dem Verlierer
  w.finish(2);
  host.lobby({ op: 'rematch' });
  assert.deepEqual([lastOpts(w).startSeat, lastOpts(w).startBy, w.game.startSeat, w.game.startBy], [0, 'after', 0, 'after']);
  assert.equal(host.snap.view.startBy, 'after');
  w.finish(0);
  host.lobby({ op: 'rematch' });
  assert.deepEqual([w.game.startSeat, w.game.startBy], [1, 'after']);
  // loser
  host.lobby({ op: 'opts', start: 'loser' });
  w.finish(1);
  host.lobby({ op: 'toLobby' });
  assert.equal(host.snap.lobby.starter, 1, 'Lobby zeigt, wer beginnt');
  host.lobby({ op: 'opts', start: 'after' });
  assert.equal(host.snap.lobby.starter, 2);
  host.lobby({ op: 'opts', start: 'loser' });
  host.lobby({ op: 'start' });
  assert.deepEqual([w.game.startSeat, w.game.startBy], [1, 'loser']);
  // random: auch mit Verlierer ausgelost
  host.lobby({ op: 'opts', start: 'random' });
  w.finish(1);
  host.lobby({ op: 'toLobby' });
  assert.equal(host.snap.lobby.starter, -1);
  host.lobby({ op: 'start' });
  assert.equal(lastOpts(w).startSeat, undefined);
  assert.equal(w.game.startBy, 'random');
  // set: fester Spieler (gemerkt über die ID, nicht den Sitz)
  assert.equal(host.lobby({ op: 'opts', start: 'set', startSeat: 2 }), true);
  assert.deepEqual([host.snap.room.start, host.snap.room.startSeat], ['set', 2]);
  w.finish(0);
  host.lobby({ op: 'rematch' });
  assert.deepEqual([w.game.startSeat, w.game.startBy], [2, 'set']);
  assert.equal(host.lobby({ op: 'opts', start: 'set' }), true, 'ohne Sitz: der bisher gewählte Spieler bleibt');
  host.lobby({ op: 'toLobby' });
  assert.equal(host.snap.lobby.starter, 2);
  host.lobby({ op: 'kick', seat: 1 });   // der Gewählte rückt auf Sitz 1
  assert.deepEqual([host.snap.room.startSeat, host.snap.lobby.starter], [1, 1]);
  host.lobby({ op: 'kick', seat: 1 });   // und ist weg: Rückfall auf Auslosen
  assert.deepEqual([host.snap.room.start, host.snap.room.startSeat, host.snap.lobby.starter], ['set', -1, -1]);
  assert.equal(host.lobby({ op: 'opts', start: 'set' }), false, 'der gewählte Spieler ist nicht mehr da');
  host.lobby({ op: 'addBot' });
  host.lobby({ op: 'start' });
  assert.equal(w.game.startBy, 'random');
  // Partie ohne Verlierer (z. B. Endlosschleife): ausgelost
  host.lobby({ op: 'opts', start: 'loser' });
  w.finish(null);
  host.lobby({ op: 'rematch' });
  assert.equal(w.game.startBy, 'random');
  host.leave();
});

test('Wer fängt an? startSeat allein wählt einen anderen Spieler ("set"); Widersprüche und startPid', (t) => {
  const w = world(t);
  const host = w.host('Sio', 2);
  const room = () => [host.snap.room.start, host.snap.room.startSeat, host.snap.lobby.starter];
  assert.equal(host.lobby({ op: 'opts', start: 'set', startSeat: 1 }), true);
  assert.deepEqual(room(), ['set', 1, 1]);
  // anderer Spieler ohne start: bleibt nicht mehr still beim alten
  assert.equal(host.lobby({ op: 'opts', startSeat: 2 }), true);
  assert.deepEqual(room(), ['set', 2, 2]);
  // startSeat allein schaltet auch von einer anderen Wahl auf 'set'
  host.lobby({ op: 'opts', start: 'random' });
  assert.deepEqual(room(), ['random', -1, -1]);
  assert.equal(host.lobby({ op: 'opts', startSeat: 0 }), true);
  assert.deepEqual(room(), ['set', 0, 0]);
  // ungültiger Sitz allein: abgelehnt, nichts ändert sich
  for (const bad of [3, -1, 1.5, '1']) assert.equal(host.lobby({ op: 'opts', startSeat: bad }), false, 'startSeat ' + JSON.stringify(bad));
  assert.deepEqual(room(), ['set', 0, 0]);
  // Sitz zusammen mit einer anderen Wahl als 'set': Widerspruch, abgelehnt
  assert.equal(host.lobby({ op: 'opts', start: 'loser', startSeat: 1 }), false);
  assert.equal(host.lobby({ op: 'opts', start: 'random', startPid: 'local' }), false);
  assert.deepEqual(room(), ['set', 0, 0]);
  // startPid (Host-interne ID) statt Sitz: der Host selbst heißt 'local'
  host.lobby({ op: 'opts', startSeat: 2 });
  assert.equal(host.lobby({ op: 'opts', start: 'set', startPid: 'local' }), true);
  assert.deepEqual(room(), ['set', 0, 0]);
  assert.equal(host.lobby({ op: 'opts', start: 'set', startPid: 'gibt-es-nicht' }), false, 'unbekannte ID');
  assert.equal(host.lobby({ op: 'opts', start: 'set', startPid: 'local', startSeat: 1 }), false, 'ID und Sitz passen nicht zusammen');
  assert.equal(host.lobby({ op: 'opts', start: 'set', startPid: 'local', startSeat: 0 }), true);
  assert.deepEqual(room(), ['set', 0, 0]);
  // die Spieler-ID geht nie über das Netz: im Raum steht nur der Sitz
  assert.equal('startPid' in host.snap.room, false);
  assert.equal(JSON.stringify(N.cleanRoom(Object.assign({ startPid: 'local' }, host.snap.room))).indexOf('startPid'), -1);
  host.lobby({ op: 'start' });
  assert.deepEqual([w.game.startSeat, w.game.startBy], [0, 'set']);
  host.leave();
});

/* Abweichung vom Plan mit Absicht: der Raum trägt room.startSeat (Sitz), nicht room.startPid. Die Spieler-ID weist
 * einen Gast beim Host aus (wer sie kennt, kann sich als er melden) und darf darum nie in einer Nachricht des Hosts stehen. */
test('Wer fängt an? Gast als Startspieler: der Gast liest room.startSeat, seine Spieler-ID steht in keiner Host-Nachricht', (t) => {
  const w = world(t);
  const host = w.host('Sio', 1);
  const data = {};
  const anna = w.session({ getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } });
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby' && anna.snap.room, 500, 'Anna in der Lobby');
  const seat = host.snap.lobby.players.findIndex((p) => p.name === 'Anna');
  assert.equal(seat, 2);
  // Annas ID: steht in ihrem eigenen Speicher (zum Wiederverbinden)
  const saved = Object.values(data).map((v) => JSON.parse(v)).find((v) => v && v.role === 'client');
  const pid = saved && saved.pid;
  assert.ok(typeof pid === 'string' && pid.length > 0, 'Annas ID gefunden');
  // alles mitschneiden, was ab jetzt über den Bus geht (nur Inhalte, keine Kanalnamen)
  const sent = [];
  const sniff = { _has: () => true, _deliver: (ch, data) => sent.push(data) };
  Object.keys(N.memBus.rooms).forEach((k) => N.memBus.rooms[k].push(sniff));
  // beide Wege des Hosts: Sitz oder Host-interne ID
  assert.equal(host.lobby({ op: 'opts', start: 'set', startSeat: seat }), true);
  w.until(() => anna.snap.room && anna.snap.room.start === 'set', 500, 'Gast sieht die Wahl');
  assert.deepEqual([anna.snap.room.startSeat, anna.snap.lobby.starter, 'startPid' in anna.snap.room], [seat, seat, false]);
  host.lobby({ op: 'opts', start: 'random' });
  w.until(() => anna.snap.room.start === 'random', 500);
  assert.equal(anna.snap.room.startSeat, -1);
  assert.equal(host.lobby({ op: 'opts', start: 'set', startPid: pid }), true);
  w.until(() => anna.snap.room.start === 'set', 500);
  assert.equal(anna.snap.room.startSeat, seat);
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.stage === 'game' && anna.snap.view, 500, 'Runde beim Gast');
  assert.deepEqual([w.game.startSeat, w.game.startBy], [seat, 'set']);
  assert.equal(anna.snap.room.startSeat, seat);
  // keine Nachricht vom Host (alles außer Annas eigenen an 'h') nennt Annas ID
  const fromHost = sent.filter((d) => JSON.parse(d).pid !== pid);
  assert.ok(fromHost.length > 0);
  assert.equal(fromHost.filter((d) => d.indexOf(pid) >= 0).length, 0);
  anna.leave(); host.leave();
});

test('Wer fängt an? Mit gemischten Plätzen steht der Sitz nach dem Verlierer erst nach dem Mischen fest', (t) => {
  const w = world(t);
  const host = w.host('Sio', 4);
  host.lobby({ op: 'opts', mix: true, start: 'after' });
  host.lobby({ op: 'start' });
  w.finish(3);
  const loserName = host.snap.lobby.players[3].name;
  host.lobby({ op: 'toLobby' });
  assert.equal(host.snap.lobby.starter, -1, 'wird erst gemischt');
  assert.equal(host.snap.room.startNow, 'after', 'die Lobby weiß, dass erst gemischt wird');
  host.lobby({ op: 'opts', start: 'loser' });
  assert.equal(host.snap.lobby.starter, 3);
  host.lobby({ op: 'opts', start: 'after' });
  host.lobby({ op: 'start' });
  const names = w.game.players.map((p) => p.name), li = names.indexOf(loserName);
  assert.deepEqual([w.game.startSeat, w.game.startBy], [(li + 1) % names.length, 'after'], 'Sitz nach dem Verlierer in der neuen Ordnung');
  host.leave();
});

test('Wer fängt an? Durak: ohne Verlierer Trumpf; loser, after, set, random, trump; Unentschieden fällt auf Trumpf zurück', (t) => {
  const w = world(t);
  const host = w.host('Sio', 2);
  host.lobby({ op: 'opts', game: 'durak' });
  assert.equal(host.lobby({ op: 'opts', start: 'trump' }), true);
  host.lobby({ op: 'opts', start: 'loser' });
  assert.deepEqual([host.snap.lobby.starter, host.snap.room.startNow], [-1, 'trump'], 'Lobby: noch kein Durak, der Trumpf entscheidet');
  host.lobby({ op: 'start' });
  assert.deepEqual([lastOpts(w).startBy, lastOpts(w).startSeat], ['trump', undefined], 'erste Runde: Trumpf');
  assert.ok(['trump', 'random'].includes(w.game.startBy));   // hat niemand Trumpf, lost der echte Regelkern
  // loser
  w.finish(1);
  host.lobby({ op: 'rematch' });
  assert.deepEqual([w.game.startSeat, w.game.startBy, lastOpts(w).startSeat], [1, 'loser', 1]);
  // after: der Sitz nach dem Verlierer greift an
  host.lobby({ op: 'opts', start: 'after' });
  w.finish(1);
  host.lobby({ op: 'toLobby' });
  assert.equal(host.snap.lobby.starter, 2);
  host.lobby({ op: 'start' });
  assert.deepEqual([w.game.startSeat, w.game.startBy], [2, 'after']);
  w.finish(2);
  host.lobby({ op: 'rematch' });
  assert.deepEqual([w.game.startSeat, w.game.startBy], [0, 'after']);
  // Unentschieden: kein Verlierer → Trumpf
  w.game.phase = 'over'; w.game.loser = null; w.game.draw = true;
  host.lobby({ op: 'rematch' });
  assert.deepEqual([lastOpts(w).startBy, lastOpts(w).startSeat], ['trump', undefined]);
  // set
  host.lobby({ op: 'opts', start: 'set', startSeat: 2 });
  w.finish(0);
  host.lobby({ op: 'rematch' });
  assert.deepEqual([w.game.startSeat, w.game.startBy], [2, 'set']);
  // random
  host.lobby({ op: 'opts', start: 'random' });
  w.finish(0);
  host.lobby({ op: 'rematch' });
  assert.deepEqual([lastOpts(w).startBy, lastOpts(w).startSeat, w.game.startBy], ['random', undefined, 'random']);
  // trump (auch mit Verlierer)
  host.lobby({ op: 'opts', start: 'trump' });
  w.finish(0);
  host.lobby({ op: 'toLobby' });
  assert.equal(host.snap.lobby.starter, -1);
  host.lobby({ op: 'start' });
  assert.deepEqual([lastOpts(w).startBy, lastOpts(w).startSeat], ['trump', undefined]);
  // zurück zu KARMA: 'trump' gibt es dort nicht → 'loser'
  host.lobby({ op: 'toLobby' });
  host.lobby({ op: 'opts', game: 'karma' });
  assert.equal(host.snap.room.start, 'loser');
  host.leave();
});

/* ================================================================== Zeitlimit und Bots über clockSeats */

test('Zeitlimit über clockSeats: bei Ablauf zieht der Host für jeden wartenden Sitz (ev.auto), ein einziger neuer Stand', (t) => {
  const w = world(t, { durak: fakeDurak(), T: { turn: 500, bot: 1e9 } });   // Bots kommen hier nie rechtzeitig
  const host = w.host('Sio', 2);
  host.lobby({ op: 'opts', game: 'durak' });
  host.lobby({ op: 'start' });
  assert.deepEqual(w.durak.clockSeats(w.game), [0, 1, 2], 'alle drei müssen „fertig“ sagen');
  w.tick(1);   // Verbindung steht (eigener Stand)
  const c0 = host.clock();
  assert.deepEqual([c0.kind, c0.total, c0.end - Date.now()], ['turn', 500, 499]);
  const ver = host.updates, seq = w.game.seq;
  w.tick(498);
  assert.equal(w.game.seq, seq, 'noch nicht');
  w.tick(1);
  assert.deepEqual(w.applied.map((x) => [x.seat, x.a.t, x.ok]), [[0, 'done', true], [1, 'done', true], [2, 'done', true]]);
  assert.equal(w.game.seq, seq + 3);
  assert.equal(w.game.ev.auto, true);
  assert.equal(w.game.ev.t, 'bita');
  assert.equal(host.updates, ver + 1, 'einmal neu verschickt');
  // neuer Stand → neue Uhr; ein eigener Zug startet sie ebenfalls neu und trägt kein auto
  assert.equal(host.clock().end - Date.now(), 500);
  w.tick(200);
  assert.equal(host.act({ t: 'done' }), true);
  assert.equal(w.game.ev.auto, undefined);
  assert.equal(host.clock().end - Date.now(), 500, 'seq geändert: Uhr beginnt neu');
  w.tick(500);
  assert.deepEqual(w.applied.slice(4).map((x) => x.seat), [1, 2], 'nur die, auf die noch gewartet wurde');
  assert.equal(w.game.phase, 'over');
  assert.equal(w.game.draw, true);
  assert.equal(host.clock(), null, 'Partie vorbei: keine Uhr');
  assert.deepEqual(host.snap.room.wins, [0, 0, 0], 'Unentschieden: kein Strich');
  host.leave();
});

test('Bots bei mehreren wartenden Sitzen: einer nach dem anderen; nach „Bita“ (Durak) warten sie länger', (t) => {
  const w = world(t, { durak: fakeDurak(), T: { bot: 10 } });
  const host = w.host('Dummi', 2);   // der Host hat eine Karte mehr und bleibt übrig
  host.lobby({ op: 'opts', game: 'durak' });
  host.lobby({ op: 'start' });
  const t0 = Date.now();
  w.until(() => w.applied.length === 2, 100);
  assert.deepEqual(w.applied.map((x) => [x.seat, x.at - t0]), [[1, 10], [2, 20]]);
  w.tick(100);
  assert.equal(w.applied.length, 2, 'jetzt wartet nur noch der Host');
  assert.equal(host.act({ t: 'done' }), true);
  assert.equal(w.game.ev.t, 'bita');
  const t1 = Date.now();
  w.until(() => w.applied.length === 5, 100);
  assert.deepEqual(w.applied.slice(3).map((x) => [x.seat, x.at - t1]), [[1, 17], [2, 27]], 'nach Bita 1,7-fach');
  assert.equal(w.game.phase, 'play');
  assert.equal(host.lobby({ op: 'rematch' }), false, 'Durak: neue Runde erst, wenn die Partie vorbei ist');
  assert.notEqual(w.game.winner, null);
  assert.equal(host.act({ t: 'done' }), true);
  assert.deepEqual([w.game.phase, w.game.loser, w.game.draw], ['over', 0, false]);
  assert.deepEqual(host.snap.room.wins, [1, 0, 0], 'ein Strich für den Durak, keiner für den Ersten');
  assert.equal(host.snap.room.tallyKind, 'durak');
  assert.equal(host.lobby({ op: 'rematch' }), true);
  assert.deepEqual([w.game.startSeat, w.game.startBy], [0, 'loser'], 'der Durak beginnt die nächste Runde');
  host.leave();
});

test('Durak über das Netz bis zum Ende: Bots, Gast und Zeitlimit; Strich für den Durak; Gast sieht dasselbe', (t) => {
  const w = world(t, { T: { bot: 3, turn: 40 }, seed: 5 });
  const host = w.host('Sio', 2);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'durak' });
  host.lobby({ op: 'start' });
  w.until(() => w.game.phase === 'over', 400000, 'Partie endet', 5);
  w.until(() => anna.snap.view && anna.snap.view.seq === w.game.seq, 500, 'Gast hat den Endstand');
  const g = w.game, wins = host.snap.room.wins;
  assert.ok(w.applied.filter((x) => x.ok).length >= (REAL ? 10 : 8), 'eine ganze Partie: ' + w.applied.length + ' Züge');
  assert.ok(w.applied.some((x) => x.seat === 3), 'Anna (abwesend) wurde vom Zeitlimit gezogen');
  assert.ok(w.applied.some((x) => x.seat === 0), 'der Host wurde vom Zeitlimit gezogen');
  if (typeof g.loser === 'number') {
    assert.equal(wins[g.loser], 1);
    assert.equal(wins.reduce((a, b) => a + b, 0), 1);
  } else {
    assert.equal(g.draw, true);
    assert.deepEqual(wins, [0, 0, 0, 0]);
  }
  assert.deepEqual(anna.snap.room.wins, wins);
  assert.equal(anna.snap.room.tallyKind, 'durak');
  assert.equal(host.clock(), null);
  anna.leave(); host.leave();
});

/* ================================================================== Designs je Spiel */

test('Designs je Spiel: Vorgaben, nur Designs des Spiels wählbar, Wechsel merkt sich das Design je Spiel', (t) => {
  assert.deepEqual(N.DESIGNS.karma, { table: ['stahl', 'hof', 'nacht', 'boss', 'ruhig', 'dunkel'], cards: ['stift', 'schwarz', 'tattoo', 'hood', 'klassik', 'onyx'] });
  assert.deepEqual(N.DESIGNS.durak, { table: ['datscha', 'teehaus', 'ruhig', 'dunkel'], cards: ['lubok', 'miniatur', 'klassik', 'onyx'] });
  const w = world(t);
  const host = w.host('Sio', 1);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby' && anna.snap.room, 500, 'Anna in der Lobby');
  const td = (s) => [s.snap.room.table, s.snap.room.cards];
  assert.deepEqual(td(host), ['stahl', 'stift'], 'KARMA-Vorgabe');
  // KARMA: allgemeine Designs ja, Durak-Designs nein (der ganze Befehl wird abgelehnt)
  assert.equal(host.lobby({ op: 'design', table: 'ruhig', cards: 'onyx' }), true);
  assert.deepEqual(td(host), ['ruhig', 'onyx']);
  assert.equal(host.lobby({ op: 'design', table: 'datscha' }), false);
  assert.equal(host.lobby({ op: 'design', cards: 'lubok' }), false);
  assert.equal(host.lobby({ op: 'design', table: 'hof', cards: 'miniatur' }), false);
  assert.deepEqual(td(host), ['ruhig', 'onyx'], 'abgelehnt: nichts geändert');
  // Wechsel zu Durak: dessen Vorgabe Datscha + Lubok, auch der Gast sieht sie
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  assert.deepEqual(td(host), ['datscha', 'lubok']);
  w.until(() => anna.snap.room.game === 'durak', 500, 'Gast sieht Durak');
  assert.deepEqual(td(anna), ['datscha', 'lubok']);
  // Durak: KARMA-Designs nein, eigene und allgemeine ja
  assert.equal(host.lobby({ op: 'design', table: 'stahl' }), false);
  assert.equal(host.lobby({ op: 'design', cards: 'hood' }), false);
  assert.equal(host.lobby({ op: 'design', table: 'teehaus', cards: 'miniatur' }), true);
  assert.deepEqual(td(host), ['teehaus', 'miniatur']);
  assert.equal(host.lobby({ op: 'design', cards: 'klassik' }), true);
  assert.deepEqual(td(host), ['teehaus', 'klassik']);
  // zurück zu KARMA: das dort gewählte Design kommt wieder, und wieder zu Durak: dessen Wahl
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), true);
  assert.deepEqual(td(host), ['ruhig', 'onyx']);
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  assert.deepEqual(td(host), ['teehaus', 'klassik']);
  w.until(() => anna.snap.room.table === 'teehaus', 500, 'Gast sieht das Design');
  assert.deepEqual(td(anna), ['teehaus', 'klassik']);
  anna.leave(); host.leave();
});

test('Designs je Spiel: ein unpassendes gespeichertes Design fällt auf die Vorgabe des Spiels; cleanRoom kennt alle Namen', (t) => {
  const w = world(t);
  const data = {};
  const store = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
  const host = w.session(store);
  host.host('Sio'); host.lobby({ op: 'addBot' });
  assert.equal(host.lobby({ op: 'design', table: 'nacht', cards: 'tattoo' }), true);
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  assert.equal(host.lobby({ op: 'design', table: 'dunkel' }), true);   // nur der Tisch: Karten bleiben bei der Vorgabe
  assert.deepEqual([host.snap.room.table, host.snap.room.cards], ['dunkel', 'lubok']);
  // ein gespeicherter Stand mit einem KARMA-Design im Durak-Raum (z. B. von Hand verändert): Vorgabe des Spiels
  const saved = JSON.parse(data[N.STORE_KEY]);
  saved.H.design = { table: 'stahl', cards: 'hood' };
  host.leave(true);
  const copy = { [N.STORE_KEY]: JSON.stringify(saved) };
  const h2 = w.session({ getItem: (k) => (k in copy ? copy[k] : null), setItem: (k, v) => { copy[k] = String(v); }, removeItem: (k) => { delete copy[k]; } });
  assert.equal(h2.resume(), true);
  assert.deepEqual([h2.snap.room.game, h2.snap.room.table, h2.snap.room.cards], ['durak', 'datscha', 'lubok']);
  assert.equal(h2.lobby({ op: 'opts', game: 'karma' }), true);
  assert.deepEqual([h2.snap.room.table, h2.snap.room.cards], ['nacht', 'tattoo'], 'KARMA-Wahl hat das Neuladen überstanden');
  h2.leave();
  // jeder bekannte Name kommt beim Gast an, Unbekanntes wird zur Vorgabe des Spiels im Raum
  N.DESIGN_ALL.table.forEach((n) => assert.equal(N.cleanRoom({ game: 'durak', table: n }).table, n));
  N.DESIGN_ALL.cards.forEach((n) => assert.equal(N.cleanRoom({ cards: n }).cards, n));
  assert.deepEqual(N.DESIGN_ALL.table.slice().sort(), ['boss', 'datscha', 'drachen', 'dunkel', 'hof', 'nacht', 'ruhig', 'stahl', 'suzani', 'teehaus']);
  assert.deepEqual(N.DESIGN_ALL.cards.slice().sort(), ['hood', 'kaschi', 'klassik', 'lapis', 'lubok', 'miniatur', 'onyx', 'schwarz', 'stift', 'tattoo']);
  const d = N.cleanRoom({ game: 'durak', table: 'quatsch', cards: {} });
  assert.deepEqual([d.table, d.cards], ['datscha', 'lubok']);
  const k = N.cleanRoom({ table: 'quatsch', cards: 'x' });
  assert.deepEqual([k.table, k.cards], ['stahl', 'stift']);
});

/* ================================================================== Speichern / Fortsetzen */

test('Speichern/Fortsetzen: Spiel, Start-Wahl und laufende Durak-Partie überstehen ein Neuladen des Hosts', (t) => {
  const w = world(t);
  const data = {};
  const store = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
  const h1 = w.session(store);
  h1.host('Sio'); h1.lobby({ op: 'addBot' }); h1.lobby({ op: 'addBot' });
  h1.lobby({ op: 'opts', game: 'durak', decks: 52, start: 'set', startSeat: 1 });
  h1.lobby({ op: 'start' });
  const seq = w.game.seq;
  const copy = Object.assign({}, data);
  const store2 = { getItem: (k) => (k in copy ? copy[k] : null), setItem: (k, v) => { copy[k] = String(v); }, removeItem: (k) => { delete copy[k]; } };
  h1.leave(true);
  const h2 = w.session(store2);
  assert.equal(h2.resume(), true);
  const r = h2.snap.room;
  assert.deepEqual([h2.snap.stage, r.game, r.decks, r.decksNow, r.start, r.startSeat, r.tallyKind], ['game', 'durak', 52, 52, 'set', 1, 'durak']);
  assert.equal(h2.snap.view.seq, seq);
  assert.equal(JSON.parse(copy[N.STORE_KEY]).H.opts.game, 'durak');
  assert.deepEqual([r.table, r.cards], ['datscha', 'lubok'], 'Durak-Vorgabe nach dem Fortsetzen');
  h2.leave();
});

/* ================================================================== Aushang */

test('Aushang: der Host meldet das Spiel; alte Hosts ohne Angabe gelten als KARMA; Durak höchstens 8', async () => {
  const saved = Object.assign({}, N.T);
  Object.assign(N.T, { dirBeat: 5000, dirGone: 11000, dirWait: 200, start: 0, swap: 0, turn: 0 });
  N.memBus.rooms = {}; N.memBus.drop = 0; N.memBus.delay = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function until(fn, ms, what) {
    const end = Date.now() + (ms || 1500);
    while (Date.now() < end) { if (fn()) return; await sleep(15); }
    assert.fail('Zeit abgelaufen: ' + (what || fn.toString()));
  }
  let last = { rooms: [] };
  const watch = N.watchRooms({ transport: 'mem', onChange: (o) => { last = o; } });
  const s = N.createSession({ engine: E, engines: { durak: D }, transport: 'mem', announce: true });
  const code = s.host('Sio');
  await until(() => last.rooms.length === 1, 1000, 'Raum erscheint');
  assert.deepEqual(last.rooms[0], { code, host: 'Sio', n: 1, max: 12, state: 'lobby', game: 'karma' });
  assert.equal(s.lobby({ op: 'opts', game: 'durak' }), true);
  await until(() => last.rooms[0] && last.rooms[0].game === 'durak', 1000, 'Spiel im Aushang');
  assert.deepEqual(last.rooms[0], { code, host: 'Sio', n: 1, max: 8, state: 'lobby', game: 'durak' });
  const raw = N.transports.mem('#karma-aushang-1');
  raw.start();
  raw.publish('r', { code: 'QRSTU', host: 'Alt', n: 3, st: 'game' });
  raw.publish('r', { code: 'QRSTV', host: 'Zuviel', n: 9, game: 'durak' });
  raw.publish('r', { code: 'QRSTW', host: 'Neu', n: 9, game: 'poker' });
  await until(() => last.rooms.length === 3, 1000, 'zwei fremde Einträge');
  const by = {};
  last.rooms.forEach((r) => { by[r.code] = r; });
  assert.deepEqual(by.QRSTU, { code: 'QRSTU', host: 'Alt', n: 3, max: 12, state: 'game', game: 'karma' });
  assert.deepEqual(by.QRSTW, { code: 'QRSTW', host: 'Neu', n: 9, max: 12, state: 'lobby', game: 'karma' }, 'unbekanntes Spiel: KARMA');
  assert.equal(by.QRSTV, undefined, 'Durak mit 9 Spielern gibt es nicht');
  raw.close(); s.leave(); watch.close();
  await sleep(350);
  Object.assign(N.T, saved);
});

/* ================================================================== Naurang und Tartib (DESIGN.md 14) */

test('Naurang/Tartib: Spielwechsel – Vorgaben (Start, Design, Strichliste, Höchstzahl, Zugzeit), der Gast sieht dasselbe', (t) => {
  const w = world(t, { T: { turn: 50000, bot: 1e9 } });
  const host = w.host('Sio', 2);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby' && anna.snap.room, 500, 'Anna in der Lobby');
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  let r = host.snap.room;
  assert.deepEqual([r.game, r.start, r.table, r.cards, r.tallyKind, r.level, r.max, r.turn, r.decks, r.decksNow],
    ['naurang', 'after', 'suzani', 'lapis', 'wins', 'normal', 7, 50, 'auto', 1.5]);
  assert.deepEqual([r.lastDurak, r.lastWin, r.history], [-1, -1, []]);
  w.until(() => anna.snap.room && anna.snap.room.game === 'naurang', 500, 'Gast sieht Naurang');
  assert.deepEqual(anna.snap.room, host.snap.room);
  // Naurang kennt kein „Verlierer“ und keinen Trumpf
  assert.equal(host.lobby({ op: 'opts', start: 'loser' }), false);
  assert.equal(host.lobby({ op: 'opts', start: 'trump' }), false);
  assert.equal(host.lobby({ op: 'opts', game: 'tartib' }), true);
  r = host.snap.room;
  assert.deepEqual([r.game, r.start, r.table, r.cards, r.tallyKind, r.max, r.turn, r.decksNow],
    ['tartib', 'loser', 'drachen', 'kaschi', 'loss', 8, 20, 1], 'reihum (Vorgabe Naurang) → Verlierer (Vorgabe Tartib)');
  assert.equal(host.lobby({ op: 'design', table: 'suzani' }), false, 'Suzani gehört zu Naurang');
  assert.equal(host.lobby({ op: 'design', table: 'teehaus', cards: 'miniatur' }), true);
  w.until(() => anna.snap.room && anna.snap.room.game === 'tartib' && anna.snap.room.table === 'teehaus', 500, 'Gast sieht Tartib');
  assert.deepEqual(anna.snap.room, host.snap.room);
  // Zugzeit je Spiel: Tartib 10/20/30 s je Aktion, sonst 20/30/50 s je Zug
  assert.equal(host.lobby({ op: 'opts', turn: 50 }), false);
  assert.equal(host.lobby({ op: 'opts', turn: 10 }), true);
  assert.equal(host.snap.room.turn, 10);
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  assert.deepEqual([host.snap.room.turn, host.snap.room.start], [50, 'loser'], 'Tartib 10 s → Durak: Vorgabe 50 s');
  assert.equal(host.lobby({ op: 'opts', turn: 10 }), false, '10 s nur bei Tartib');
  assert.equal(host.lobby({ op: 'opts', turn: 30, start: 'random' }), true);
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), true);
  assert.deepEqual([host.snap.room.turn, host.snap.room.start], [30, 'random'], 'KARMA ↔ Durak: 30 s und Zufall bleiben');
  assert.equal(host.lobby({ op: 'opts', game: 'tartib' }), true);
  assert.deepEqual([host.snap.room.turn, host.snap.room.start], [20, 'random'], 'zu Tartib: Vorgabe 20 s; Zufall wird mitgenommen');
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  assert.deepEqual([host.snap.room.turn, host.snap.room.start], [50, 'random'], 'Naurang mit Zufall');
  assert.equal(host.lobby({ op: 'opts', start: 'after' }), true);
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), true);
  assert.equal(host.snap.room.start, 'loser', 'reihum war die Vorgabe von Naurang → KARMA: Verlierer');
  assert.equal(host.lobby({ op: 'opts', start: 'after' }), true);
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  assert.equal(host.snap.room.start, 'after', 'KARMA „nach dem Verlierer“ → Durak bleibt');
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  assert.equal(host.snap.room.start, 'after', 'Durak „nach dem Verlierer“ → Naurang: reihum');
  // Runde starten: der Regelkern bekommt Stufe und Decks
  assert.equal(host.lobby({ op: 'start' }), true);
  assert.deepEqual([lastOpts(w).level, lastOpts(w).decks, w.game.game, w.game.phase], ['normal', 1.5, 'naurang', 'play']);
  assert.equal(lastOpts(w).holdStart, undefined, 'keine Tauschphase');
  w.until(() => anna.snap.stage === 'game' && anna.snap.view && anna.snap.view.game === 'naurang', 500, 'Gast bekommt die Naurang-Sicht');
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), false, 'mitten in der Runde: kein Wechsel');
  anna.leave(); host.leave();
});

test('Naurang-Stufe: Grenze 7/6/5 für Stufe, Bots, Beitritt (mit Grenze in der Absage), Start; Rückfall auf Normal', (t) => {
  const w = world(t);
  const host = w.host('Sio', 5);   // 6 Spieler
  assert.equal(host.lobby({ op: 'level', level: 'schwer' }), false, 'kein eigener Befehl');
  assert.equal(host.lobby({ op: 'opts', level: 'schwer' }), false, 'KARMA hat keine Stufe');
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  assert.equal(host.lobby({ op: 'opts', level: 'sehr' }), false, 'Sehr schwer: höchstens 5');
  assert.equal(host.lobby({ op: 'opts', level: 'leicht' }), false);
  assert.equal(host.lobby({ op: 'opts', level: 'schwer' }), true);
  assert.deepEqual([host.snap.room.level, host.snap.room.max], ['schwer', 6]);
  assert.equal(host.lobby({ op: 'addBot' }), false, 'Schwer: voll mit 6');
  const gast = w.session();
  gast.join(host.snap.code, 'Gast');
  w.until(() => gast.snap.stage === 'error', 500, 'Beitritt abgelehnt');
  assert.deepEqual([gast.snap.error, gast.snap.errInfo], ['full', { max: 6, level: 'schwer' }]);
  assert.equal(host.lobby({ op: 'opts', level: 'normal' }), true);
  assert.equal(host.snap.room.max, 7);
  const ben = w.session();
  ben.join(host.snap.code, 'Ben');
  w.until(() => ben.snap.stage === 'lobby' && ben.snap.room, 500, 'siebter Platz frei');
  assert.deepEqual([ben.snap.room.level, ben.snap.room.max], ['normal', 7], 'der Gast kennt Stufe und Grenze');
  assert.equal(host.lobby({ op: 'opts', level: 'schwer' }), false, '7 Spieler: nur Normal');
  assert.equal(host.lobby({ op: 'addBot' }), false);
  host.lobby({ op: 'kick', seat: 6 });
  host.lobby({ op: 'kick', seat: 5 });
  assert.equal(host.lobby({ op: 'opts', level: 'sehr' }), true);
  w.until(() => ben.snap.stage === 'error', 500, 'Ben wurde entfernt');
  assert.equal(host.lobby({ op: 'start' }), true);
  assert.equal(lastOpts(w).level, 'sehr', 'der Regelkern bekommt die Stufe');
  assert.equal(w.game.hand, 14);
  assert.equal(host.lobby({ op: 'opts', level: 'normal' }), false, 'nur in der Lobby');
  assert.equal(host.lobby({ op: 'toLobby' }), true);
  // Wechsel weg und zurück: die Stufe bleibt gespeichert, passt sie nicht mehr zur Spielerzahl, gilt Normal
  assert.equal(host.lobby({ op: 'opts', game: 'tartib' }), true);
  assert.deepEqual([host.snap.room.level, host.snap.room.max], ['normal', 8], 'Tartib kennt keine Stufe');
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  assert.deepEqual([host.snap.room.level, host.snap.room.max], ['sehr', 5]);
  assert.equal(host.lobby({ op: 'opts', game: 'tartib' }), true);
  host.lobby({ op: 'addBot' });   // 6 Spieler
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  assert.deepEqual([host.snap.room.level, host.snap.room.max], ['normal', 7], 'Sehr schwer erlaubt keine 6: Normal');
  host.lobby({ op: 'addBot' }); host.lobby({ op: 'opts', game: 'tartib' }); host.lobby({ op: 'addBot' });   // 8 Spieler
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), false, 'Naurang höchstens 7');
  gast.leave(); ben.leave(); host.leave();
});

test('Naurang-Stufe: ein gespeicherter Raum über der Grenze startet nicht; Decks je Stufe (Handwahl gilt wieder, sobald sie passt)', (t) => {
  const w = world(t);
  const data = {};
  const store = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
  const h1 = w.session(store);
  h1.host('Sio');
  for (let i = 0; i < 3; i++) h1.lobby({ op: 'addBot' });
  assert.equal(h1.lobby({ op: 'opts', game: 'naurang', decks: 1 }), true);
  assert.deepEqual([h1.snap.room.decks, h1.snap.room.decksNow], [1, 1], 'Normal, 4 Spieler: 48 Karten reichen für 1 Deck');
  h1.lobby({ op: 'addBot' });
  assert.deepEqual([h1.snap.room.decks, h1.snap.room.decksNow], [1, 1.5], '5 Spieler: Automatik, die Wahl bleibt gespeichert');
  h1.lobby({ op: 'kick', seat: 4 });
  assert.deepEqual([h1.snap.room.decks, h1.snap.room.decksNow], [1, 1], '4 Spieler: wieder 1 Deck');
  h1.lobby({ op: 'opts', decks: 'auto' });
  assert.equal(h1.snap.room.decksNow, 1.5, 'Automatik nach Tabelle: 4 Spieler 1½');
  h1.lobby({ op: 'opts', level: 'schwer' });
  assert.equal(h1.snap.room.decksNow, 1.5);
  h1.lobby({ op: 'addBot' }); h1.lobby({ op: 'addBot' });
  assert.equal(h1.snap.room.decksNow, 2, 'Schwer, 6 Spieler: 2 Decks');
  // gespeichert mit zu vielen Spielern für die Stufe (älteres Gerät): kein Start
  const saved = JSON.parse(data[N.STORE_KEY]);
  saved.H.opts.level = 'sehr';
  const copy = { [N.STORE_KEY]: JSON.stringify(saved) };
  h1.leave(true);
  const h2 = w.session({ getItem: (k) => (k in copy ? copy[k] : null), setItem: (k, v) => { copy[k] = String(v); }, removeItem: (k) => { delete copy[k]; } });
  assert.equal(h2.resume(), true);
  assert.deepEqual([h2.snap.room.game, h2.snap.room.level, h2.snap.room.max, h2.snap.lobby.players.length], ['naurang', 'sehr', 5, 6]);
  assert.equal(h2.lobby({ op: 'start' }), false, 'über der Grenze der Stufe');
  h2.lobby({ op: 'kick', seat: 5 });
  assert.equal(h2.lobby({ op: 'start' }), true);
  assert.equal(lastOpts(w).level, 'sehr');
  h2.leave();
});

test('Naurang reihum: folgt Spielern, nicht Sitzen – mit Mischen beginnt in n Runden jeder einmal, nie zweimal hintereinander', (t) => {
  const w = world(t, { T: { mix: true, bot: 1e9 }, seed: 3 });
  const host = w.host('Sio', 2);
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  assert.deepEqual([host.snap.room.start, host.snap.room.startNow, host.snap.lobby.starter], ['after', 'random', -1], 'erste Runde: ausgelost');
  const starters = [], seatsMoved = [];
  for (let r = 0; r < 6; r++) {
    if (r === 0) assert.equal(host.lobby({ op: 'start' }), true);
    else {
      const before = w.game.players[w.game.startSeat].name;
      if (r === 3) {   // einmal über die Lobby: dort ist der Nächste schon vor dem Mischen angesagt
        assert.equal(host.lobby({ op: 'toLobby' }), true);
        assert.equal(host.snap.room.startNow, 'after');
        const want = host.snap.lobby.players[host.snap.lobby.starter].name;
        assert.notEqual(want, before);
        assert.equal(host.lobby({ op: 'start' }), true);
        assert.equal(w.game.players[w.game.startSeat].name, want, 'beginnt, wer in der Lobby angesagt war');
      } else assert.equal(host.lobby({ op: 'rematch' }), true);
      assert.deepEqual([w.game.startBy, lastOpts(w).startBy], ['set', 'set'], 'reihum geht als „set“ an den Regelkern');
      assert.equal(host.snap.room.start, 'after');
    }
    starters.push(w.game.players[w.game.startSeat].name);
    seatsMoved.push(w.game.players.map((p) => p.name).join(','));
    w.game.phase = 'over'; w.game.winner = w.game.startSeat;
  }
  const count = {};
  starters.forEach((n) => { count[n] = (count[n] || 0) + 1; });
  assert.deepEqual(Object.values(count), [2, 2, 2], 'jeder zweimal: ' + starters.join(' '));
  for (let i = 1; i < starters.length; i++) assert.notEqual(starters[i], starters[i - 1]);
  assert.ok(new Set(seatsMoved).size > 1, 'die Plätze wurden wirklich gemischt');
  host.leave();
});

test('Naurang reihum: zu zweit abwechselnd; geht der Starter, beginnt der nach ihm Beigetretene', (t) => {
  const w = world(t, { T: { mix: false, bot: 1e9 }, seed: 11 });
  const host = w.host('Sio', 1);
  host.lobby({ op: 'opts', game: 'naurang' });
  const seq = [];
  for (let r = 0; r < 4; r++) {
    host.lobby({ op: r ? 'rematch' : 'start' });
    seq.push(w.game.startSeat);
    w.game.phase = 'over'; w.game.winner = 0;
  }
  assert.deepEqual(seq.slice(1), seq.slice(1).map((x, i) => (seq[0] + i + 1) % 2), 'abwechselnd: ' + seq.join(''));
  host.lobby({ op: 'toLobby' });
  for (let i = 0; i < 3; i++) host.lobby({ op: 'addBot' });   // Beitritts-Reihenfolge: Sio, Ada, Ben, Cleo, Dino
  const names = () => host.snap.lobby.players.map((p) => p.name);
  assert.deepEqual(names(), ['Sio', 'Bot Ada', 'Bot Ben', 'Bot Cleo', 'Bot Dino']);
  // Runden spielen, bis ein Bot (nicht der Host) beginnt, dann geht dieser Bot
  let guard = 0;
  do {
    host.lobby({ op: 'start' });
    w.game.phase = 'over'; w.game.winner = 0;
    host.lobby({ op: 'toLobby' });
  } while (w.game.startSeat === 0 && ++guard < 10);
  const order = ['Sio', 'Bot Ada', 'Bot Ben', 'Bot Cleo', 'Bot Dino'];
  const gone = w.game.players[w.game.startSeat].name;
  const expect = order[(order.indexOf(gone) + 1) % order.length];
  assert.equal(host.lobby({ op: 'kick', seat: names().indexOf(gone) }), true);
  assert.equal(host.snap.lobby.players[host.snap.lobby.starter].name, expect, 'angesagt: der nach ' + gone);
  host.lobby({ op: 'start' });
  assert.equal(w.game.players[w.game.startSeat].name, expect);
  host.leave();
});

test('Naurang: Uhr je Zug (turnSeq) – Ziehen startet sie nicht neu; Ablauf spielt den ganzen Zug ({t:"auto"}); Fertig-Uhr 7 s', (t) => {
  const w = world(t, { T: { turn: 500, bot: 1e9, finish: 70 } });
  const host = w.host('Sio', 1);
  host.lobby({ op: 'opts', game: 'naurang', start: 'set', startSeat: 0 });
  host.lobby({ op: 'start' });
  assert.deepEqual([w.game.turn, w.game.step], [0, 'draw']);
  w.tick(1);
  const end = host.clock().end;
  assert.deepEqual([host.clock().kind, host.clock().total], ['turn', 500]);
  w.tick(200);
  assert.equal(host.act({ t: 'draw' }), true);
  assert.equal(w.game.step, 'discard');
  assert.equal(host.clock().end, end, 'derselbe Zug: dieselbe Uhr');
  w.tick(end - Date.now());
  const last = w.applied[w.applied.length - 1];
  assert.deepEqual([last.seat, last.a.t, last.ok], [0, 'auto', true], 'ein einziger Aufruf für den Rest des Zugs');
  assert.deepEqual([w.game.turn, w.game.ev.t, w.game.ev.auto], [1, 'discard', true]);
  assert.equal(host.clock().end - Date.now(), 500, 'neuer Zug, neue Uhr');
  // Fertig-Uhr: Hand komplett nach dem Ablegen → nur noch „Fertig“, eigene kurze Uhr
  w.game.turn = 0; w.game.step = 'discard'; w.game.taken = null; w.game.drawn = null;
  w.game.players[0].hand = ['H2', 'H3', 'H4', 'H5', 'S7', 'S8', 'S9', 'D10', 'D11', 'D12', 'C2', 'C9', 'C13'];
  assert.equal(host.act({ t: 'discard', card: 'C13' }), true);
  assert.equal(w.game.step, 'finish');
  assert.deepEqual([host.clock().kind, host.clock().total], ['rush', 70]);
  w.tick(70);
  assert.deepEqual([w.game.phase, w.game.winner, w.applied[w.applied.length - 1].a.t], ['over', 0, 'finish']);
  assert.deepEqual([host.snap.room.wins, host.snap.room.lastWin, host.snap.room.history, host.snap.room.tallyKind], [[1, 0], 0, [0], 'wins']);
  assert.equal(host.clock(), null);
  host.leave();
});

test('Tartib: Uhr je Aktion (seq), „nach dem Verlierer“ schickt den Verlierer, Strich und Drachen für den Letzten bis zum nächsten', (t) => {
  const w = world(t, { T: { turn: 0, bot: 1e9, mix: false } });
  const host = w.host('Sio', 2);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'tartib' });
  assert.equal(host.lobby({ op: 'start' }), true);
  assert.equal(w.game.game, 'tartib');
  assert.deepEqual([lastOpts(w).decks, lastOpts(w).startBy], [1, undefined], 'erste Runde: ausgelost');
  // Runde 1: Sitz 2 verliert
  w.game.phase = 'over'; w.game.loser = 2; w.game.winner = 0;
  host.lobby({ op: 'design', table: 'teehaus' });
  let r = host.snap.room;
  assert.deepEqual([r.wins, r.tallyKind, r.lastDurak, r.history, r.lastWin], [[0, 0, 1, 0], 'loss', 2, [2], -1]);
  w.until(() => anna.snap.room && anna.snap.room.lastDurak === 2, 500, 'Gast sieht den Drachen');
  assert.equal(anna.snap.room.tallyKind, 'loss');
  assert.equal(host.lobby({ op: 'rematch' }), true);
  assert.deepEqual([w.game.startSeat, w.game.startBy], [2, 'loser'], 'der Letzte beginnt (Vorgabe)');
  assert.equal(host.snap.room.lastDurak, 2, 'der Drachen bleibt, bis es einen neuen Letzten gibt');
  w.game.phase = 'over'; w.game.loser = 1; w.game.winner = 0;
  host.lobby({ op: 'opts', start: 'after' });
  r = host.snap.room;
  assert.deepEqual([r.wins, r.lastDurak, r.history], [[0, 1, 1, 0], 1, [2, 1]]);
  assert.equal(host.lobby({ op: 'rematch' }), true);
  assert.deepEqual([lastOpts(w).startSeat, lastOpts(w).startBy, w.game.startSeat], [1, 'after', 2], 'Regelkern rechnet +1 selbst');
  assert.equal(host.lobby({ op: 'toLobby' }), true);
  assert.equal(host.snap.room.lastDurak, 1, 'Drachen bleibt in der Lobby');
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  assert.deepEqual([host.snap.room.lastDurak, host.snap.room.history, host.snap.room.wins], [-1, [], [0, 0, 0, 0]], 'neues Spiel, neue Liste');
  anna.leave(); host.leave();
});

test('Tartib-Uhr je Aktion: jede Aktion startet sie neu; Ablauf spielt genau eine Aktion', (t) => {
  const w = world(t, { T: { turn: 0, bot: 1e9 } });
  const host = w.host('Sio', 1);
  host.lobby({ op: 'opts', game: 'tartib', start: 'set', startSeat: 0, turn: 10 });
  N.T.turn = 50000;   // Limit an: es gilt die Wahl des Hosts (10 s je Aktion)
  host.lobby({ op: 'start' });
  w.tick(1);
  assert.deepEqual([host.clock().kind, host.clock().total], ['turn', 10000]);
  const n = w.applied.length, seq = w.game.seq;
  w.tick(10000);
  assert.equal(w.applied.length, n + 1, 'eine Aktion');
  assert.equal(w.game.seq, seq + 1);
  assert.equal(w.game.ev.auto, true);
  // N6: Bleibt derselbe Spieler am Zug, läuft der Rest dieses Zugs mit der Kurz-Uhr (DESIGN.md 13.3 „Abwesend“ 1)
  if (w.game.turn === 0 && w.game.phase === 'play') assert.deepEqual([host.clock().kind, host.clock().end - Date.now()], ['rush', 1500], 'neue Aktion, Kurz-Uhr');
  host.leave();
});

/* Tartib-Zustand für die Abwesend-Prüfung: der Spieler am Zug bekommt 2, 3, 4 einer Farbe, die noch nicht auf dem
 * Tisch liegt, oben auf seinen offenen Stapel (die 2 zuoberst) – jede Automatik-Aktion legt eine davon auf den Tisch,
 * und er bleibt am Zug */
function rigRun(g, seat) {
  const su = ['S', 'H', 'D', 'C'].find((x) => !g.table.some((t) => t.s === x));
  const want = [su + '4', su + '3', su + '2'];
  g.players.forEach((p) => { p.down = p.down.filter((c) => !want.includes(c)); p.up = p.up.filter((c) => !want.includes(c)); });
  g.players[seat].up = g.players[seat].up.concat(want);
  return want;
}

test('Tartib abwesend (N6): Kurz-Uhr nach dem ersten Zeitablauf eines Zugs, Ende mit eigener Aktion; nach zwei Zügen mit Zeitablauf spielt ein Bot', (t) => {
  const w = world(t, { T: { turn: 0, bot: 30, rush: 1500 } });
  const host = w.host('Sio', 0);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'tartib', start: 'set', startSeat: 0, turn: 10 });
  N.T.turn = 50000;   // Limit an: 10 s je Aktion (Wahl des Hosts)
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.view && anna.snap.view.game === 'tartib', 500);
  const idle = (s, seat) => !!(s.snap.lobby.players[seat].idle);
  const g = w.game;
  rigRun(g, 0);
  w.tick(1);
  assert.deepEqual([g.turn, host.clock().kind, host.clock().total], [0, 'turn', 10000]);
  // erster Zeitablauf: eine Aktion (♠2 auf den Tisch), Sio bleibt am Zug → Kurz-Uhr
  w.tick(10000);
  assert.deepEqual([g.turn, g.ev.t, g.ev.card, g.ev.auto], [0, 'up', 'S2', true]);
  assert.deepEqual([host.clock().kind, host.clock().total], ['rush', 1500]);
  w.until(() => anna.clock() && anna.clock().kind === 'rush', 200, 'der Gast sieht die Kurz-Uhr');
  // nächste Automatik-Aktion schon nach 1,5 s
  w.tick(1500);
  assert.deepEqual([g.turn, g.ev.card, g.ev.auto, host.clock().kind], [0, 'S3', true, 'rush']);
  // eine eigene Aktion beendet die Kurz-Uhr: die nächste Aktion hat wieder die volle Zeit
  assert.equal(host.act({ t: 'up', to: 'T', card: 'S4' }), true);
  assert.equal(g.ev.auto, undefined);
  if (g.turn === 0) assert.deepEqual([host.clock().kind, host.clock().total], ['turn', 10000], 'eigene Aktion: wieder volle Zeit');
  assert.equal(idle(host, 0), false);
  // Sio lässt den Rest des Zugs ablaufen: viele Zeitabläufe in EINEM Zug zählen einmal
  w.until(() => g.turn === 1, 200000, 'Sios Zug endet', 50);
  assert.equal(idle(host, 0), false, 'ein Zug mit Zeitablauf: noch nicht abwesend');
  assert.deepEqual([host.clock().kind, host.clock().total], ['turn', 10000], 'neuer Zug beginnt ohne Kurz-Uhr');
  // Anna: Zeitablauf, dann {t:'idle', on:false} (Tipp aufs Band) beendet ihre Kurz-Uhr
  rigRun(g, 1);
  w.tick(10000);
  assert.deepEqual([g.turn, host.clock().kind], [1, 'rush']);
  assert.equal(anna.act({ t: 'idle', on: false }), true);
  w.until(() => host.clock() && host.clock().kind === 'turn', 300, 'Band-Tipp beendet die Kurz-Uhr');
  assert.equal(host.clock().total, 10000);
  w.until(() => g.turn === 0, 300000, 'Annas Zug endet', 50);
  // Sio: zweiter Zug in Folge mit Zeitablauf → abwesend; der Gast sieht es
  rigRun(g, 0);
  w.tick(10000);
  assert.equal(idle(host, 0), true, 'zwei Züge in Folge mit Zeitablauf');
  w.until(() => idle(anna, 0), 200, 'der Gast sieht „abwesend“');
  assert.equal(host.snap.lobby.players[1].idle, undefined, 'Anna nicht (ihr Zähler begann neu)');
  // ab jetzt spielt der Bot für Sio im Bot-Takt, nicht im Takt der Kurz-Uhr
  assert.deepEqual([g.phase, g.turn], ['play', 0]);
  const n = w.applied.length;
  w.until(() => w.applied.length > n, 400, 'Bot spielt für den Abwesenden (Bot-Takt, lange vor der Kurz-Uhr von 1,5 s)');
  assert.equal(w.applied[n].seat, 0);
  w.tick(300);
  assert.equal(idle(host, 0), true, 'ping beendet „abwesend“ nicht');
  // Tipp aufs Band beendet es; selbst abwesend setzen geht nicht
  assert.equal(host.act({ t: 'idle', on: false }), true);
  assert.equal(idle(host, 0), false);
  assert.equal(host.act({ t: 'idle', on: true }), false);
  anna.leave(); host.leave();
});

test('Abwesend nach Spielwechsel (N6): „idle“ aus Tartib endet mit dem Wechsel zu KARMA – kein Bot spielt unbemerkt für den Spieler', (t) => {
  const w = world(t, { T: { turn: 0, bot: 30, rush: 1500 } });
  const host = w.host('Sio', 0);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'tartib', start: 'set', startSeat: 0, turn: 10 });
  N.T.turn = 50000;
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.view && anna.snap.view.game === 'tartib', 500);
  const idle = (s, seat) => !!(s.snap.lobby.players[seat].idle);
  // niemand tippt: nach zwei Zügen mit Zeitablauf sind beide abwesend
  w.until(() => idle(host, 0) && idle(host, 1), 2000000, 'beide abwesend', 250);
  w.until(() => idle(anna, 1), 300, 'Anna sieht es');
  // zurück in die Lobby, Wechsel zu KARMA: „abwesend“ ist weg (Host und Gast)
  assert.equal(host.lobby({ op: 'toLobby' }), true);
  assert.equal(host.snap.lobby.players[1].idle, true, 'in der Lobby desselben Spiels bleibt es (endet nicht mit der Runde)');
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), true);
  assert.deepEqual(host.snap.lobby.players.map((p) => p.idle), [undefined, undefined]);
  w.until(() => anna.snap.lobby && anna.snap.lobby.players[1].idle === undefined, 300, 'der Gast sieht kein „abwesend“ mehr');
  assert.equal(host.snap.room.game, 'karma');
  // KARMA: niemand wird beim Tauschen automatisch bereit, kein Bot spielt für einen der beiden
  N.T.turn = 0;
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.view && anna.snap.view.phase === 'swap', 500);
  const n = w.applied.length;
  w.tick(8000);
  assert.deepEqual(w.game.players.map((p) => !!p.ready), [false, false], 'keiner automatisch bereit');
  assert.equal(w.applied.length, n, 'keine Aktion ohne Eingabe');
  // zurück zu Tartib: auch dort beginnt es neu (der Wechsel hat den Zähler gelöscht)
  assert.equal(host.lobby({ op: 'toLobby' }), true);
  assert.equal(host.lobby({ op: 'opts', game: 'tartib' }), true);
  assert.deepEqual(host.snap.lobby.players.map((p) => p.idle), [undefined, undefined]);
  anna.leave(); host.leave();
});

test('Bot-Takt: Tartib-Ketten werden schneller (≥ 350 ms), Wahl/Zugende/Raus eigene Zeiten; Naurang menschlich; KARMA/Durak wie bisher', () => {
  const saved = N.T.bot;
  N.T.bot = 900;
  const chain = [1, 2, 3, 5, 8, 12, 20].map((k) => N.botDelay('tartib', { t: 'up', seat: 1, to: 'T' }, k));
  assert.equal(chain[0], 560);
  for (let i = 1; i < chain.length; i++) assert.ok(chain[i] <= chain[i - 1] && chain[i] >= 350, chain.join(' '));
  assert.equal(chain[chain.length - 1], 350);
  assert.equal(N.botDelay('tartib', { t: 'flip', seat: 1, card: 'H5', to: 'T', forced: true }, 2), 528);
  assert.equal(N.botDelay('tartib', { t: 'flip', seat: 1, card: 'H5', choose: ['T', 2] }, 0), 600);
  assert.equal(N.botDelay('tartib', { t: 'flip', seat: 1, card: 'H5', to: null, end: true, next: 2 }, 3), 750);
  assert.equal(N.botDelay('tartib', { t: 'out', act: 'up', seat: 1 }, 3), 1100);
  assert.equal(N.botDelay('naurang', { t: 'draw', seat: 1 }), 900);
  assert.equal(N.botDelay('naurang', { t: 'discard', seat: 1, next: 2 }), 1080);
  assert.equal(N.botDelay('naurang', { t: 'discard', seat: 1, complete: true }), 1440);
  assert.equal(N.botDelay('karma', { t: 'play' }), 900);
  assert.equal(N.botDelay('karma', { t: 'pickup' }), 1530);
  assert.equal(N.botDelay('durak', { t: 'bita' }), 1530);
  assert.equal(N.botDelay('durak', { t: 'attack' }), 900);
  N.T.bot = 100;
  assert.equal(N.botDelay('tartib', { t: 'up', seat: 1, to: 'T' }, 1), 62, 'skaliert mit T.bot');
  N.T.bot = saved;
});

test('Tartib über das Netz bis zum Ende: Bots, Gast (Zeitlimit je Aktion), Strich für den Letzten, Bots lachen über ihn', (t) => {
  const w = world(t, { T: { bot: 4, turn: 30, emo: 1, botEmo: 1 }, seed: 7 });
  const realR = N.emoRandom;
  N.emoRandom = () => 0;   // Bots reagieren immer, wo sie dürfen
  t.after(() => { N.emoRandom = realR; });
  const host = w.host('Sio', 2);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'tartib' });
  host.lobby({ op: 'start' });
  w.until(() => w.game.phase === 'over', 2000000, 'Partie endet', 20);
  w.until(() => anna.snap.view && anna.snap.view.seq === w.game.seq, 500, 'Gast hat den Endstand');
  const g = w.game, wins = host.snap.room.wins;
  assert.ok(w.applied.filter((x) => x.ok).length > 60, 'eine ganze Partie: ' + w.applied.length + ' Aktionen');
  assert.ok(w.applied.some((x) => x.seat === 3), 'Anna (abwesend) wurde vom Zeitlimit gespielt');
  assert.equal(wins[g.loser], 1);
  assert.equal(wins.reduce((a, b) => a + b, 0), 1);
  assert.deepEqual(anna.snap.room.wins, wins);
  assert.deepEqual([anna.snap.room.lastDurak, anna.snap.room.tallyKind], [g.loser, 'loss']);
  w.tick(50);
  const laugh = w.emos.filter((e) => e.k === 0 && e.to === g.loser);
  assert.ok(laugh.length >= 1 && laugh.length <= 2, 'Bots lachen über den Letzten (höchstens zwei): ' + JSON.stringify(w.emos));
  // N5T: Raus → ein anderer Bot klatscht; 8. Glied einer Kette → ein anderer Bot zeigt Feuer (nie auf sich selbst)
  const bots = host.snap.lobby.players.map((p, i) => (p.bot ? i : -1)).filter((i) => i >= 0);
  const claps = w.emos.filter((e) => e.k === 1), fire = w.emos.filter((e) => e.k === 2);
  assert.ok(claps.length >= 1, 'Bots klatschen, wenn jemand rausgeht: ' + JSON.stringify(w.emos));
  claps.concat(fire).forEach((e) => { assert.ok(bots.includes(e.from) && e.from !== e.to, 'von einem anderen Bot: ' + JSON.stringify(e)); });
  anna.leave(); host.leave();
});

test('Naurang über das Netz bis zum Ende: Bots und Gast, Strich und Rosette für den Sieger', (t) => {
  const w = world(t, { T: { bot: 4, turn: 30, finish: 10 }, seed: 9 });
  const host = w.host('Sio', 2);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'naurang' });
  host.lobby({ op: 'start' });
  w.until(() => w.game.phase === 'over', 4000000, 'Partie endet', 20);
  w.until(() => anna.snap.view && anna.snap.view.seq === w.game.seq, 500, 'Gast hat den Endstand');
  const g = w.game, r = host.snap.room;
  assert.equal(typeof g.winner, 'number');
  assert.equal(r.wins[g.winner], 1);
  assert.equal(r.wins.reduce((a, b) => a + b, 0), 1);
  assert.deepEqual([r.lastWin, r.history, r.lastDurak, r.tallyKind], [g.winner, [g.winner], -1, 'wins']);
  assert.deepEqual(anna.snap.room.lastWin, g.winner);
  assert.equal(anna.snap.view.reveal.seat, g.winner, 'alle sehen die Hand des Siegers');
  anna.leave(); host.leave();
});

test('Naurang abwesend (p.idle): nach zwei Zügen in Folge mit Zeitablauf spielt ein Bot; Ende nur durch eigene Aktion oder {t:"idle"}', (t) => {
  const w = world(t, { T: { turn: 500, bot: 100, finish: 70 } });
  const host = w.host('Sio', 0);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'naurang', start: 'set', startSeat: 0 });
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.view && anna.snap.view.game === 'naurang', 500);
  const idle = (s, seat) => !!(s.snap.lobby.players[seat].idle);
  // Zug 1 Sio: Zeitablauf → noch nicht abwesend; Zug 1 Anna: Zeitablauf; Zug 2 Sio: Zeitablauf → abwesend
  w.tick(501);
  assert.deepEqual([w.game.turn, w.game.ev.auto, idle(host, 0)], [1, true, false]);
  w.tick(501);
  assert.deepEqual([w.game.turn, idle(host, 1)], [0, false]);
  w.tick(501);
  assert.equal(idle(host, 0), true, 'Sio: zwei Züge in Folge mit Zeitablauf');
  w.until(() => idle(anna, 0), 200, 'der Gast sieht „abwesend“ in der Spielerliste');
  assert.equal(host.snap.lobby.players[1].idle, undefined, 'nur gesetzt, wenn wahr');
  // Anna: zweiter Zeitablauf → abwesend; ping/hello (alle T.ping) beenden das nicht
  w.tick(501);
  assert.equal(idle(host, 1), true);
  w.until(() => idle(anna, 1), 200);
  // Ab jetzt spielt der Bot für beide (Bot-Takt statt Zugzeit)
  const at = Date.now(), seq = w.game.seq;
  w.until(() => w.game.seq >= seq + 2, 300, 'ein Bot spielt für den Abwesenden');
  assert.ok(Date.now() - at < 500, 'schneller als die Zugzeit');
  assert.ok(w.applied.slice(-2).every((x) => x.a.t !== 'auto'), 'Bot-Züge, keine Zeitabläufe');
  w.tick(200);
  assert.equal(idle(host, 1), true, 'ping beendet „abwesend“ nicht');
  // Sio: {t:'idle', on:false} (Tipp auf das Band) beendet es; ein Gast darf sich nicht selbst abwesend setzen
  assert.equal(host.act({ t: 'idle', on: false }), true);
  assert.equal(idle(host, 0), false);
  assert.equal(host.act({ t: 'idle', on: true }), false, 'abwesend setzt nur der Host aus Zeitabläufen');
  // Anna: eine eigene Spielaktion in ihrem Zug beendet es
  w.until(() => w.game.phase === 'play' && w.game.turn === 1 && w.game.step === 'draw', 3000, 'Anna ist dran');
  assert.equal(anna.act({ t: 'draw' }), true);
  w.until(() => !idle(host, 1), 300, 'eigene Aktion beendet „abwesend“');
  w.until(() => !idle(anna, 1), 300);
  // eigener Zug ohne Zeitablauf setzt den Zähler zurück: ein einzelner Zeitablauf danach macht nicht abwesend
  w.until(() => w.game.turn === 1 && w.game.step === 'discard' && anna.snap.view.my.step === 'discard', 300);
  anna.act({ t: 'discard', card: anna.snap.view.my.discardable[0] });
  w.until(() => w.game.turn === 0, 300);
  w.tick(501);
  w.until(() => w.game.turn === 1, 50);
  w.tick(501);
  assert.equal(idle(host, 1), false, 'nach eigenem Zug zählt ein Zeitablauf wieder als erster');
  anna.leave(); host.leave();
});

test('KARMA abwesend (p.idle): nach zwei eigenen Zügen in Folge mit Zeitablauf spielt ein Bot; Ende durch eigene Aktion oder {t:"idle"}', (t) => {
  const w = world(t, { T: { turn: 500, bot: 100 } });
  const host = w.host('Sio', 0);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'karma', start: 'set', startSeat: 0 });
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.view && anna.snap.view.phase === 'swap', 500);
  assert.equal(host.act({ t: 'ready' }), true);
  assert.equal(anna.act({ t: 'ready' }), true);
  w.until(() => w.game.phase === 'play', 500, 'Runde beginnt');
  const idle = (s, seat) => !!(s.snap.lobby.players[seat].idle);
  const g = w.game, s0 = g.turn, s1 = 1 - s0;
  // erster eigener Zug mit Zeitablauf: noch nicht abwesend
  w.tick(501);
  assert.equal(g.ev.auto, true);
  assert.equal(idle(host, s0), false, 'ein Zug mit Zeitablauf: noch nicht abwesend');
  // bis der Spieler wieder dran ist (der andere lässt die Zeit auch ablaufen), dann der zweite Zeitablauf
  w.until(() => g.turn === s0 || g.phase !== 'play', 2000, 'wieder dran', 50);
  assert.equal(g.phase, 'play');
  assert.equal(idle(host, s1), false, 'der andere hatte erst einen Zug mit Zeitablauf');
  w.until(() => idle(host, s0), 600, 'zwei Züge in Folge mit Zeitablauf', 10);
  w.until(() => idle(anna, s0), 200, 'der Gast sieht „abwesend“');
  // ab jetzt spielt der Bot für ihn im Bot-Takt, nicht erst nach der Zugzeit
  w.until(() => g.turn !== s0 || g.phase !== 'play', 400, 'Bot zieht', 5);
  w.until(() => g.turn === s0 || g.phase !== 'play', 2000, 'wieder dran', 5);
  if (g.phase === 'play') {
    const n = w.applied.length, at = Date.now();
    w.until(() => w.applied.length > n, 400, 'Bot spielt für den Abwesenden', 5);
    assert.equal(w.applied[n].seat, s0);
    assert.ok(Date.now() - at < 500, 'schneller als die Zugzeit');
    assert.notEqual(g.ev.auto, true, 'Bot-Zug, kein Zeitablauf');
  }
  assert.equal(idle(host, s0), true, 'ping beendet „abwesend“ nicht');
  // Tipp auf „Du warst weg“ beendet es; selbst abwesend setzen geht nicht
  const who = s0 === 0 ? host : anna;
  assert.equal(who.act({ t: 'idle', on: false }), true);
  w.until(() => !idle(host, s0), 300);
  assert.equal(host.act({ t: 'idle', on: true }), false, 'abwesend setzt nur der Host aus Zeitabläufen');
  anna.leave(); host.leave();
});

test('KARMA abwesend: in der Tauschphase der nächsten Runde macht der Bot den Abwesenden bereit; „Zurück“ beendet es', (t) => {
  const w = world(t, { T: { turn: 300, bot: 30, start: 1000 } });   // alle bereit → 1 s Countdown, bis dahin geht „Zurück“
  const host = w.host('Sio', 0);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'karma', start: 'set', startSeat: 0 });
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.view && anna.snap.view.phase === 'swap', 500);
  host.act({ t: 'ready' }); anna.act({ t: 'ready' });
  w.until(() => w.game.phase === 'play', 1500);
  const idle = (s, seat) => !!(s.snap.lobby.players[seat].idle);
  // niemand tippt: beide werden abwesend, die Bots spielen die Runde zu Ende
  w.until(() => idle(host, 0) && idle(host, 1), 20000, 'beide abwesend', 20);
  w.until(() => w.game.phase === 'over', 400000, 'Runde zu Ende', 50);
  assert.equal(host.lobby({ op: 'rematch' }), true);
  w.until(() => w.game.phase === 'swap' && w.game.players.every((p) => p.ready), 500, 'Bots drücken „Bereit“ für die Abwesenden');
  assert.equal(idle(host, 1), true, '„abwesend“ endet nicht mit der Runde');
  w.until(() => anna.snap.view.phase === 'swap' && anna.snap.view.players[1].ready, 300, 'Anna sieht die neue Tauschphase');
  assert.equal(anna.act({ t: 'unready' }), true);
  w.until(() => !idle(host, 1), 300, 'eigene Aktion („Zurück“) beendet „abwesend“');
  assert.equal(w.game.phase, 'swap');
  w.tick(1500);
  assert.deepEqual([w.game.phase, w.game.players[1].ready], ['swap', false], 'Anna spielt wieder selbst: kein Bot drückt „Bereit“');
  anna.leave(); host.leave();
});

test('KARMA abwesend: Tippen auf „Revanche“ beendet es – auch das erste Tippen, das {t:"again", on:false} sendet', (t) => {
  const w = world(t, { T: { turn: 300, bot: 30, start: 1000 } });
  const host = w.host('Sio', 0);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'karma', start: 'set', startSeat: 0 });
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.view && anna.snap.view.phase === 'swap', 500);
  host.act({ t: 'ready' }); anna.act({ t: 'ready' });
  w.until(() => w.game.phase === 'play', 1500);
  const idle = (s, seat) => !!(s.snap.lobby.players[seat].idle);
  w.until(() => idle(host, 0) && idle(host, 1), 20000, 'beide abwesend', 20);
  w.until(() => w.game.phase === 'over', 400000, 'Runde zu Ende', 50);
  // Abwesende gelten als bereit (der Knopf zeigt „Bereit“) – der erste Tipp wählt also ab
  assert.deepEqual(host.snap.room.again, [true, true]);
  assert.equal(host.act({ t: 'again', on: false }), true);
  assert.equal(idle(host, 0), false, 'Host: Tippen ist ein Lebenszeichen');
  assert.equal(idle(host, 1), true, 'Anna hat nicht getippt');
  assert.equal(anna.act({ t: 'again', on: true }), true);
  w.until(() => !idle(host, 1), 300, 'Gast: Tippen ist ein Lebenszeichen');
  anna.leave(); host.leave();
});

test('Durak abwesend (p.idle): ein Durchgang ist ein Zug – abwesend nach Zeitabläufen in zwei Durchgängen; Bot spielt; Ende durch eigene Aktion', (t) => {
  const w = world(t, { T: { turn: 500, bot: 100 } });
  const host = w.host('Sio', 0);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'durak', start: 'set', startSeat: 0 });
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.view && anna.snap.view.game === 'durak', 500);
  const idle = (s, seat) => !!(s.snap.lobby.players[seat].idle);
  const g = w.game, a = g.attacker, d = g.defender;
  assert.deepEqual([g.bouts, g.table.length], [0, 0]);
  // Durchgang 1: Angreifer eröffnet (Zeitablauf), Verteidiger nimmt (Zeitablauf), Angreifer „fertig“ (Zeitablauf)
  w.tick(501);
  assert.deepEqual([g.ev.t, g.ev.auto], ['attack', true]);
  w.tick(501);
  assert.deepEqual([g.ev.t, g.ev.auto], ['take', true]);
  w.until(() => g.bouts === 1, 1200, 'Durchgang endet', 50);
  assert.deepEqual([idle(host, a), idle(host, d)], [false, false], 'mehrere Zeitabläufe im selben Durchgang zählen einmal');
  // Durchgang 2: derselbe greift wieder an (Verteidiger hat genommen) – zweiter Durchgang mit Zeitablauf → abwesend
  assert.equal(g.attacker, a);
  w.tick(501);
  assert.equal(g.ev.auto, true);
  assert.equal(idle(host, a), true, 'Zeitabläufe in zwei Durchgängen in Folge');
  w.until(() => idle(anna, a), 200, 'der Gast sieht „abwesend“');
  assert.equal(host.snap.lobby.players[d].idle, undefined, 'der Verteidiger hatte erst einen Durchgang mit Zeitablauf');
  // der Verteidiger hat nun auch abgewartet: der Bot spielt für beide, schneller als die Zugzeit
  w.tick(501);
  assert.equal(idle(host, d), true);
  const n = w.applied.length, at = Date.now();
  w.until(() => w.applied.length > n, 400, 'Bot spielt für den Abwesenden', 5);
  assert.ok(Date.now() - at < 500, 'schneller als die Zugzeit');
  assert.notEqual(g.ev.auto, true, 'Bot-Zug, kein Zeitablauf');
  // {t:'idle', on:false} (Tipp aufs Band) beendet es
  const sa = a === 0 ? host : anna;
  assert.equal(sa.act({ t: 'idle', on: false }), true);
  w.until(() => !idle(host, a), 300);
  assert.equal(host.act({ t: 'idle', on: true }), false, 'abwesend setzt nur der Host aus Zeitabläufen');
  anna.leave(); host.leave();
});

test('Durak abwesend: das selbsttätige „Fertig“ der Spielhilfe ({t:"done", auto:true}) zählt nicht als eigener Zug', (t) => {
  const w = world(t, { T: { turn: 500, bot: 100 } });
  const host = w.host('Sio', 0);
  const anna = w.session();
  anna.join(host.snap.code, 'Anna');
  w.until(() => anna.snap.stage === 'lobby', 500);
  host.lobby({ op: 'opts', game: 'durak', start: 'set', startSeat: 0 });
  host.lobby({ op: 'start' });
  w.until(() => anna.snap.view && anna.snap.view.game === 'durak', 500);
  const idle = (s, seat) => !!(s.snap.lobby.players[seat].idle);
  const g = w.game, a = g.attacker;
  const sa = a === 0 ? host : anna;
  // Durchgang 1: Eröffnung und Nehmen laufen ab; das „Fertig“ des Angreifers schickt sein Gerät von selbst
  w.tick(501);
  assert.deepEqual([g.ev.t, g.ev.auto], ['attack', true]);
  w.tick(501);
  assert.deepEqual([g.ev.t, g.ev.auto], ['take', true]);
  assert.equal(sa.act({ t: 'done', auto: true }), true);
  w.until(() => g.bouts === 1, 400, 'Durchgang endet', 10);
  assert.equal(idle(host, a), false);
  // Durchgang 2: wieder Zeitablauf → abwesend (der Zähler wurde vom selbsttätigen „Fertig“ nicht zurückgesetzt)
  assert.equal(g.attacker, a);
  w.tick(501);
  assert.equal(g.ev.auto, true);
  assert.equal(idle(host, a), true, 'zwei Durchgänge mit Zeitablauf trotz selbsttätigem „Fertig“');
  anna.leave(); host.leave();
});

test('Naurang: Bots klatschen für den Sieger erst, wenn der Stempel sitzt (frühestens 2,5 × T.botEmo nach dem Ende)', (t) => {
  const w = world(t, { T: { bot: 4, turn: 30, finish: 10, emo: 1, botEmo: 100 }, seed: 9 });
  const realR = N.emoRandom;
  N.emoRandom = () => 0;   // Bots reagieren immer, wo sie dürfen (Verzögerung dann genau T.botEmo + Zuschlag)
  t.after(() => { N.emoRandom = realR; });
  const host = w.host('Sio', 3);
  host.lobby({ op: 'opts', game: 'naurang' });
  host.lobby({ op: 'start' });
  w.until(() => w.game.phase === 'over', 4000000, 'Partie endet', 20);
  const t0 = Date.now(), at = new Map();
  for (let i = 0; i < 1400; i += 10) { w.tick(10); w.emos.forEach((e) => { if (!at.has(e)) at.set(e, Date.now() - t0); }); }
  const clap = w.emos.filter((e) => e.k === 1 && e.to === w.game.winner);
  assert.ok(clap.length >= 1 && clap.length <= 2, 'Bots klatschen für den Sieger (höchstens zwei): ' + JSON.stringify(w.emos));
  assert.ok(clap.every((e) => at.get(e) >= 220), 'nicht vor dem Stempel: ' + clap.map((e) => at.get(e)).join(', '));
  host.leave();
});

test('Naurang/Tartib: Speichern/Fortsetzen mit Stufe, reihum (Starter) und laufender Partie; cleanRoom für die neuen Felder', (t) => {
  const w = world(t, { T: { bot: 1e9 } });
  const data = {};
  const store = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
  const h1 = w.session(store);
  h1.host('Sio'); h1.lobby({ op: 'addBot' }); h1.lobby({ op: 'addBot' });
  h1.lobby({ op: 'opts', game: 'naurang', level: 'schwer', decks: 2 });
  h1.lobby({ op: 'start' });
  const starter = w.game.players[w.game.startSeat].name, seq = w.game.seq;
  const copy = Object.assign({}, data);
  h1.leave(true);
  const h2 = w.session({ getItem: (k) => (k in copy ? copy[k] : null), setItem: (k, v) => { copy[k] = String(v); }, removeItem: (k) => { delete copy[k]; } });
  assert.equal(h2.resume(), true);
  const r = h2.snap.room;
  assert.deepEqual([h2.snap.stage, r.game, r.level, r.max, r.decks, r.decksNow, r.start, r.table, r.cards], ['game', 'naurang', 'schwer', 6, 2, 2, 'after', 'suzani', 'lapis']);
  assert.equal(h2.snap.view.seq, seq);
  const H = JSON.parse(copy[N.STORE_KEY]).H;
  assert.equal(H.players.find((p) => p.pid === H.starterPid).name, starter, 'der Starter ist gespeichert');
  assert.equal(H.turnOrder.length, 3);
  h2.leave();
  // cleanRoom: Stufe, Grenze, Siegermarke, Strichliste „loss“; Fremdes fällt auf sichere Werte
  const n = N.cleanRoom({ game: 'naurang', level: 'sehr', max: 5, lastWin: 2, start: 'loser', turn: 'x', tallyKind: 'loss' });
  assert.deepEqual([n.game, n.level, n.max, n.lastWin, n.start, n.turn, n.tallyKind, n.table, n.cards], ['naurang', 'sehr', 5, 2, 'after', 50, 'loss', 'suzani', 'lapis']);
  const bad = N.cleanRoom({ game: 'naurang', level: 'hart', max: 9, lastWin: 7 });
  assert.deepEqual([bad.level, bad.max, bad.lastWin], ['normal', 7, -1]);
  const tt = N.cleanRoom({ game: 'tartib', decks: 1.5, decksNow: 1.5, start: 'trump', lastDurak: 7 });
  assert.deepEqual([tt.decks, tt.decksNow, tt.start, tt.turn, tt.lastDurak, tt.max], [1.5, 1.5, 'loser', 20, 7, 8]);
  assert.equal(N.cleanRoom({ game: 'durak', max: 12 }).max, 8);
});

test('Aushang: Naurang meldet die Grenze der Stufe (und die Stufe), Tartib 8; Einträge über der gemeldeten Grenze fallen weg', async () => {
  const saved = Object.assign({}, N.T);
  Object.assign(N.T, { dirBeat: 5000, dirGone: 11000, dirWait: 200, start: 0, swap: 0, turn: 0 });
  N.memBus.rooms = {}; N.memBus.drop = 0; N.memBus.delay = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function until(fn, ms, what) {
    const end = Date.now() + (ms || 1500);
    while (Date.now() < end) { if (fn()) return; await sleep(15); }
    assert.fail('Zeit abgelaufen: ' + (what || fn.toString()));
  }
  let last = { rooms: [] };
  const watch = N.watchRooms({ transport: 'mem', onChange: (o) => { last = o; } });
  const s = N.createSession({ engine: E, engines: { durak: D, naurang: NE, tartib: TE }, transport: 'mem', announce: true });
  const code = s.host('Sio');
  assert.equal(s.lobby({ op: 'opts', game: 'naurang', level: 'schwer' }), true);
  await until(() => last.rooms[0] && last.rooms[0].game === 'naurang', 1000, 'Naurang im Aushang');
  assert.deepEqual(last.rooms[0], { code, host: 'Sio', n: 1, max: 6, state: 'lobby', game: 'naurang', level: 'schwer' });
  assert.equal(s.lobby({ op: 'opts', game: 'tartib' }), true);
  await until(() => last.rooms[0] && last.rooms[0].game === 'tartib', 1000, 'Tartib im Aushang');
  assert.deepEqual(last.rooms[0], { code, host: 'Sio', n: 1, max: 8, state: 'lobby', game: 'tartib' });
  const raw = N.transports.mem('#karma-aushang-1');
  raw.start();
  raw.publish('r', { code: 'QRSTU', host: 'Alt', n: 3, game: 'naurang' });
  raw.publish('r', { code: 'QRSTV', host: 'Voll', n: 6, game: 'naurang', max: 5, level: 'sehr' });
  raw.publish('r', { code: 'QRSTW', host: 'Hart', n: 5, game: 'naurang', max: 6, level: 'schwer' });
  raw.publish('r', { code: 'QRSTX', host: 'Komisch', n: 2, game: 'tartib', max: 40, level: 'sehr' });
  await until(() => last.rooms.length === 4, 1000, 'drei fremde Einträge');
  const by = {};
  last.rooms.forEach((r) => { by[r.code] = r; });
  assert.deepEqual(by.QRSTU, { code: 'QRSTU', host: 'Alt', n: 3, max: 7, state: 'lobby', game: 'naurang', level: 'normal' });
  assert.equal(by.QRSTV, undefined, '6 Spieler bei Grenze 5 gibt es nicht');
  assert.deepEqual(by.QRSTW, { code: 'QRSTW', host: 'Hart', n: 5, max: 6, state: 'lobby', game: 'naurang', level: 'schwer' });
  assert.deepEqual(by.QRSTX, { code: 'QRSTX', host: 'Komisch', n: 2, max: 8, state: 'lobby', game: 'tartib' });
  raw.close(); s.leave(); watch.close();
  await sleep(350);
  Object.assign(N.T, saved);
});

test('Ältere App ohne hello.games: kommt nur in KARMA-Räume ("update" sonst), blockiert den Wechsel zu einem Spiel, das sie nicht kennt', (t) => {
  const w = world(t);
  const host = w.host('Sio', 1);
  const code = host.snap.code;
  /* Eine alte App: eigenes Postfach abhören, hello ohne games schicken */
  const old = N.transports.mem(code), got = [];
  old.onMessage = (ch, m) => { if (ch === 'p/alt-1') got.push(m); };
  old.start();
  old.subscribe('p/alt-1');
  /* 1. Naurang-Raum: abgelehnt mit 'update' */
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  old.publish('h', { pid: 'alt-1', t: 'hello', name: 'Opa' });
  w.tick(20);
  assert.equal(host.snap.lobby.players.length, 2, 'nicht aufgenommen');
  assert.deepEqual(got.map((m) => m.t + ':' + m.why), ['deny:update']);
  /* Der neue Gast bekommt den Fehler sauber gemeldet */
  const neu = w.session();
  assert.equal(host.lobby({ op: 'opts', game: 'tartib' }), true);
  neu.join(code, 'Neu');
  w.until(() => neu.snap.stage === 'lobby', 800, 'neue App kommt in den Tartib-Raum');
  assert.equal(neu.snap.lobby.players[neu.snap.seat].old, undefined, 'neue App kennt alle Spiele');
  /* 2. KARMA-Raum: die alte App darf rein, ist als "old" markiert, und der Wechsel zu Durak/Naurang/Tartib wird abgelehnt */
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), true);
  old.publish('h', { pid: 'alt-1', t: 'hello', name: 'Opa' });
  w.tick(20);
  const ps = host.snap.lobby.players;
  assert.equal(ps.length, 4);
  assert.equal(ps[3].name, 'Opa');
  assert.equal(ps[3].old, true);
  for (const g of ['durak', 'naurang', 'tartib']) assert.equal(host.lobby({ op: 'opts', game: g }), false, g + ' abgelehnt');
  assert.equal(host.snap.room.game, 'karma');
  /* Lädt das Gerät neu (hello mit games), geht der Wechsel wieder */
  old.publish('h', { pid: 'alt-1', t: 'hello', name: 'Opa', games: ['karma', 'durak', 'naurang', 'tartib'] });
  w.tick(20);
  assert.equal(host.snap.lobby.players[3].old, undefined);
  assert.equal(host.lobby({ op: 'opts', game: 'tartib' }), true);
  old.close(); neu.leave(); host.leave();
});

test('Gerät ohne ein Spiel in hello.games (Zwischenversion): Fehler "update" an sein Postfach, kein Platz im Raum', (t) => {
  const w = world(t);
  const host = w.host('Sio', 1);
  assert.equal(host.lobby({ op: 'opts', game: 'naurang' }), true);
  const raw = N.transports.mem(host.snap.code), got = [];
  raw.onMessage = (ch, m) => { if (ch === 'p/zw-1') got.push(m); };
  raw.start();
  raw.subscribe('p/zw-1');
  raw.publish('h', { pid: 'zw-1', t: 'hello', name: 'Zwischen', games: ['karma', 'durak'] });
  w.tick(20);
  assert.deepEqual(got.map((m) => m.t + ':' + m.why), ['deny:update']);
  assert.equal(host.snap.lobby.players.length, 2);
  /* Durak kennt es: im Durak-Raum kommt es hinein */
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  raw.publish('h', { pid: 'zw-1', t: 'hello', name: 'Zwischen', games: ['karma', 'durak'] });
  w.tick(20);
  assert.equal(host.snap.lobby.players.length, 3);
  assert.equal(host.snap.lobby.players[2].old, true, 'kennt nicht alle Spiele');
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), true, 'KARMA kennt es');
  assert.equal(host.lobby({ op: 'opts', game: 'tartib' }), false, 'Tartib nicht');
  raw.close(); host.leave();
});

test('Fortsetzen eines alten Stands ohne games-Liste: der verbundene Gast meldet seine Spiele im ping und ist nicht mehr "old"', (t) => {
  const w = world(t);
  const data = {};
  const store = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } };
  const h1 = w.session(store);
  h1.host('Sio');
  const guest = w.session();
  guest.join(h1.snap.code, 'Anna');
  w.until(() => guest.snap.stage === 'lobby' && h1.snap.lobby.players.length === 2, 800, 'Gast in der Lobby');
  /* Stand wie von einer älteren Version gespeichert: Spielereinträge ohne games */
  const saved = JSON.parse(data[N.STORE_KEY]);
  saved.H.players.forEach((p) => { delete p.games; });
  N.memBus.drop = 1;   // Host lädt neu (Absturz): sein „closed“ erreicht den Gast nicht
  h1.leave(true);
  N.memBus.drop = 0;
  const copy = { [N.STORE_KEY]: JSON.stringify(saved) };
  const h2 = w.session({ getItem: (k) => (k in copy ? copy[k] : null), setItem: (k, v) => { copy[k] = String(v); }, removeItem: (k) => { delete copy[k]; } });
  assert.equal(h2.resume(), true);
  assert.equal(h2.snap.lobby.players[1].old, true, 'direkt nach dem Fortsetzen: unbekannt, gilt als KARMA-only');
  assert.equal(h2.lobby({ op: 'opts', game: 'tartib' }), false);
  /* Der Gast bleibt verbunden und schickt nur pings (kein neues hello) – der ping trägt die Spiele */
  w.until(() => h2.snap.lobby.players[1].old === undefined, 400, 'ping mit games hebt "old" auf');
  assert.equal(h2.lobby({ op: 'opts', game: 'tartib' }), true);
  w.until(() => guest.snap.room && guest.snap.room.game === 'tartib', 400, 'Gast sieht Tartib');
  /* Ein ping ohne games (ältere App) lässt die bekannte Liste unverändert */
  const raw = N.transports.mem(h2.snap.code);
  raw.start();
  raw.publish('h', { pid: saved.H.players[1].pid, t: 'ping', ver: 0, epoch: 'x' });
  w.tick(20);
  assert.equal(h2.snap.lobby.players[1].old, undefined);
  raw.close(); guest.leave(); h2.leave();
});
