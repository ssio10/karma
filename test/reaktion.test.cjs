'use strict';
/* Karma – Spaß-Funktionen im Netz (src/net.js, DESIGN.md 5.5 und 7):
 *   - Emoji-Reaktionen: Gast → Host {t:'emo', k, to}, außerhalb von Stand und seq; Host lässt je Spieler höchstens
 *     3 auf einmal durch, dann eine je T.emo (Token-Eimer), und schickt {t:'emo', from, k, to} an alle anderen
 *   - Bots reagieren (selten, mit eigenem Zufall N.emoRandom)
 *   - Durak: Strafe bis zum nächsten Durak (room.lastDurak), Verlaufsstreifen der letzten 10 (room.history)
 *   - Revanche: alle melden sich bereit (act {t:'again'}), dann Countdown (clock.kind 'again'), dann neue Runde
 *   - Wiederverbinden: nach einem Ausfall gehen Reaktionen wieder durch, Strafe und Verlauf kommen mit dem Stand
 *
 * Ausführen:  node --test test/reaktion.test.cjs
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const E = require(path.join(__dirname, '..', 'src', 'engine.js'));
const D = require(path.join(__dirname, '..', 'src', 'durak.js'));
const N = require(path.join(__dirname, '..', 'src', 'net.js'));

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function memStore() {
  const m = {};
  return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } };
}

const T_ORIG = Object.assign({}, N.T);
const FAST = { tick: 5, ping: 40, hostDead: 250, playerDead: 250, resend: 20, hello: 20, joinTimeout: 200, bot: 4, sweep: 25,
  turn: 0, swap: 0, start: 0, mix: false, emo: 1500, botEmo: 900 };

function world(t, o) {
  o = o || {};
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1760000000000 });
  Object.assign(N.T, FAST, o.T || {});
  const realRandom = Math.random, realEmo = N.emoRandom;
  Math.random = mulberry32(o.seed || 1);
  N.emoRandom = () => 0.99;   // Bots reagieren nur, wenn ein Test es will
  N.memBus.rooms = {}; N.memBus.drop = 0; N.memBus.delay = 0;
  const w = { game: null };
  const durak = Object.assign({}, D, {
    createGame(ps, op) { const g = D.createGame(ps, Object.assign({}, op, { rng: mulberry32(7) })); w.game = g; return g; }
  });
  const karma = Object.assign({}, E, {
    createGame(ps, op) { const g = E.createGame(ps, Object.assign({}, op, { rng: mulberry32(7) })); w.game = g; return g; }
  });
  w.session = (name, store) => {
    const s = N.createSession({ engine: karma, engines: { durak }, transport: 'mem', storage: store || null,
      onUpdate() { s.updates++; }, onEmo(e) { s.emos.push(Object.assign({ at: Date.now() }, e)); } });
    s.updates = 0; s.emos = []; s.who = name;
    return s;
  };
  w.tick = (ms) => t.mock.timers.tick(ms);
  w.until = (pred, maxMs, what) => {
    for (let i = 0; i <= (maxMs || 3000); i++) { if (pred()) return i; t.mock.timers.tick(1); }
    assert.fail('Zeitüberschreitung: ' + (what || pred.toString()));
  };
  /* Host + Gäste (+ Bots) in der Lobby; game: 'durak' | 'karma' */
  w.room = (guests, bots, game) => {
    const host = w.session('Host', o.hostStore);
    host.host('Sio');
    if (game === 'durak') assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
    const gs = guests.map((g) => { const s = w.session(g.name || g, g.store); s.join(host.snap.code, g.name || g); return s; });
    w.until(() => host.snap.lobby.players.length === 1 + gs.length, 1000, 'alle Gäste da');
    for (let i = 0; i < (bots || 0); i++) assert.equal(host.lobby({ op: 'addBot' }), true);
    w.until(() => gs.every((s) => s.snap.lobby && s.snap.lobby.players.length === 1 + gs.length + (bots || 0)), 1000, 'Gäste sehen alle');
    return { host, gs };
  };
  /* Partie von außen beenden: Sitz `loser` ist Durak (neues Ereignis, damit Bots und Clients es sehen) */
  w.finish = (host, loser) => {
    const g = w.game;
    g.phase = 'over'; g.loser = loser; g.draw = false; g.seq++;
    g.ev = { seq: g.seq, t: 'bita', act: 'done', seat: (loser + 1) % g.players.length, def: loser, pile: [], n: 0, draws: [], out: [], over: true, loser, draw: false };
    assert.equal(host.lobby({ op: 'design', table: host.snap.room.table === 'teehaus' ? 'datscha' : 'teehaus' }), true);   // neuer Stand
  };
  t.after(() => {
    Math.random = realRandom; N.emoRandom = realEmo;
    Object.assign(N.T, T_ORIG);
    N.memBus.rooms = {}; N.memBus.drop = 0; N.memBus.delay = 0;
  });
  return w;
}

/* ================================================================== Emoji-Reaktionen */

test('Emoji: Gast wirft – Host und andere Gäste bekommen {from, k, to}, der Absender nicht; nichts davon im Stand', (t) => {
  const w = world(t);
  const { host, gs: [anna, ben] } = w.room(['Anna', 'Ben'], 1, 'karma');
  const upd = [host.updates, anna.updates, ben.updates];
  assert.equal(anna.emo(0, 0), true, 'Lachen auf den Host');
  w.tick(5);
  assert.deepEqual(host.emos.map((e) => [e.from, e.k, e.to]), [[1, 0, 0]]);
  assert.deepEqual(ben.emos.map((e) => [e.from, e.k, e.to]), [[1, 0, 0]]);
  assert.deepEqual(anna.emos, [], 'eigene Reaktion kommt nicht zurück (die Oberfläche zeigt sie sofort)');
  assert.deepEqual([host.updates, anna.updates, ben.updates], upd, 'kein neuer Stand, keine seq');
  // Host wirft: alle Gäste sehen es, der Host selbst nicht
  assert.equal(host.emo(5, -1), true);
  w.tick(5);
  assert.deepEqual(anna.emos.map((e) => [e.from, e.k, e.to]), [[0, 5, -1]]);
  assert.deepEqual(ben.emos.slice(-1).map((e) => [e.from, e.k, e.to]), [[0, 5, -1]]);
  assert.equal(host.emos.length, 1);
  // Unbekannte Form: k außerhalb 0..5 wird abgelehnt; to auf sich selbst oder außerhalb des Tischs heißt -1
  assert.equal(ben.emo(6, 0), false);
  assert.equal(ben.emo(-1, 0), false);
  assert.equal(ben.emo(1.5, 0), false);
  assert.equal(ben.emo(2, 2), true, 'auf sich selbst = über dem eigenen Platz');
  assert.equal(ben.emo(3, 9), true);
  w.tick(5);
  assert.deepEqual(host.emos.slice(-2).map((e) => [e.from, e.k, e.to]), [[2, 2, -1], [2, 3, -1]]);
  assert.deepEqual(N.EMOJI.length, 6);
  anna.leave(); ben.leave(); host.leave();
});

test('Emoji: Token-Eimer beim Host – 3 auf einmal, dann eine je 1,5 s; Überzähliges verschwindet ohne Antwort', (t) => {
  const w = world(t);
  const store = memStore();
  const { host, gs: [anna, ben] } = w.room([{ name: 'Anna', store }, 'Ben'], 0, 'durak');
  // Der eigene Eimer im Gast hält schon zurück: 3 gehen, die 4. nicht
  assert.deepEqual([0, 1, 2, 3].map((k) => anna.emo(k, -1)), [true, true, true, false]);
  w.tick(5);
  assert.equal(host.emos.length, 3);
  assert.equal(ben.emos.length, 3);
  // Wer am eigenen Eimer vorbei sendet (anderer Client, alter Stand), wird beim Host gebremst
  const pid = JSON.parse(store.getItem(N.STORE_KEY)).pid;
  const raw = N.transports.mem(host.snap.code);
  raw.start();
  for (let i = 0; i < 10; i++) raw.publish('h', { t: 'emo', pid, k: 1, to: -1 });
  w.tick(5);
  assert.equal(host.emos.length, 3, 'Eimer leer: alle 10 verworfen');
  w.tick(1500);
  for (let i = 0; i < 10; i++) raw.publish('h', { t: 'emo', pid, k: 1, to: -1 });
  w.tick(5);
  assert.equal(host.emos.length, 4, 'nach 1,5 s genau eine');
  w.tick(4500);
  for (let i = 0; i < 10; i++) raw.publish('h', { t: 'emo', pid, k: 4, to: 0 });
  w.tick(5);
  assert.equal(host.emos.length, 7, 'nach 4,5 s wieder höchstens 3');
  assert.equal(ben.emos.length, 7, 'die anderen bekommen genau das, was der Host durchlässt');
  // Jeder hat seinen eigenen Eimer: Ben ist davon unberührt
  assert.equal(ben.emo(2, 1), true);
  w.tick(5);
  assert.deepEqual(host.emos.slice(-1).map((e) => [e.from, e.k, e.to]), [[2, 2, 1]]);
  // Fremde (nicht im Raum) und Unsinn werden ignoriert
  raw.publish('h', { t: 'emo', pid: 'fremd', k: 0, to: -1 });
  raw.publish('h', { t: 'emo', pid, k: 'x', to: -1 });
  w.tick(3000);
  raw.publish('h', { t: 'emo', pid, k: 9, to: -1 });
  w.tick(5);
  assert.equal(host.emos.length, 8);
  raw.close();
  anna.leave(); ben.leave(); host.leave();
});

test('Emoji: nach einem Verbindungsausfall gehen Reaktionen wieder durch (verlorene werden nicht nachgeschickt)', (t) => {
  const w = world(t);
  const { host, gs: [anna] } = w.room(['Anna'], 1, 'durak');
  assert.equal(host.lobby({ op: 'start' }), true);
  w.until(() => anna.snap.stage === 'game', 500, 'Partie beim Gast');
  N.memBus.drop = 1;   // Funkloch
  assert.equal(anna.emo(0, 0), true, 'der Absender zeigt sie trotzdem');
  w.tick(400);
  assert.equal(host.snap.lobby.players[1].online, false, 'Host merkt den Ausfall');
  assert.equal(host.emos.length, 0);
  N.memBus.drop = 0;
  w.until(() => host.snap.lobby.players[1].online && anna.snap.hostOnline, 500, 'wieder verbunden');
  assert.equal(host.emos.length, 0, 'nichts wird nachgeschickt');
  assert.equal(anna.emo(1, -1), true);
  w.tick(5);
  assert.deepEqual(host.emos.map((e) => [e.from, e.k, e.to]), [[1, 1, -1]]);
  assert.equal(host.emo(4, 1), true);
  w.tick(5);
  assert.deepEqual(anna.emos.map((e) => [e.from, e.k, e.to]), [[0, 4, 1]]);
  anna.leave(); host.leave();
});

test('Emoji: Bots reagieren – Durak: Lachen über den Durak, mit eigenem Zufall (N.emoRandom), auch über den Eimer', (t) => {
  const w = world(t);
  const { host, gs: [anna] } = w.room(['Anna'], 3, 'durak');
  assert.equal(host.lobby({ op: 'start' }), true);
  w.until(() => anna.snap.stage === 'game', 500);
  N.emoRandom = () => 0;   // jeder Bot will
  w.finish(host, 1);       // Anna ist Durak
  w.tick(2000);
  const got = anna.emos.map((e) => [e.from, e.k, e.to]);
  assert.equal(got.length, 2, 'höchstens zwei Bots lachen');
  got.forEach((e) => { assert.ok(e[0] >= 2, 'von einem Bot'); assert.deepEqual(e.slice(1), [0, 1]); });
  assert.deepEqual(host.emos.map((e) => [e.from, e.k, e.to]), got, 'auch der Host sieht sie');
  // Dasselbe Ereignis noch einmal (neuer Stand ohne neues Ereignis): keine zweite Welle
  host.lobby({ op: 'design', table: 'ruhig' });
  w.tick(2000);
  assert.equal(anna.emos.length, 2);
  // Zufall sagt nein: niemand reagiert
  N.emoRandom = () => 0.99;
  assert.equal(host.lobby({ op: 'rematch' }), true);
  w.finish(host, 0);
  w.tick(2000);
  assert.equal(anna.emos.length, 2);
  anna.leave(); host.leave();
});

/* ================================================================== Durak: Strafe, Verlauf, Revanche */

test('Durak: Strafe bis zum nächsten Durak (lastDurak), Verlauf der letzten 10 (history), auch beim Gast und nach dem Neuladen', (t) => {
  const w = world(t);
  const store = memStore();
  const { host, gs: [anna] } = w.room([{ name: 'Anna', store }], 2, 'durak');
  assert.deepEqual([host.snap.room.lastDurak, host.snap.room.history], [-1, []]);
  const losers = [2, 1, 1, 3, 0, 2, 2, 1, 3, 0, 3];
  losers.forEach((L, i) => {
    assert.equal(host.lobby({ op: i ? 'rematch' : 'start' }), true);
    w.finish(host, L);
    assert.equal(host.snap.room.lastDurak, L);
  });
  assert.deepEqual(host.snap.room.history, losers.slice(-10), 'höchstens 10, ältester zuerst');
  assert.deepEqual(host.snap.room.wins, [2, 3, 3, 3]);
  w.until(() => anna.snap.room && anna.snap.room.history.length === 10 && anna.snap.room.lastDurak === 3, 500, 'Gast sieht Verlauf und Strafe');
  assert.deepEqual(anna.snap.room.history, host.snap.room.history);
  // Neuladen beim Gast (gleiche Spieler-ID aus dem Speicher): Strafe und Verlauf kommen mit dem Stand
  const anna2 = w.session('Anna2', store);
  assert.equal(anna2.resume(), true);
  w.until(() => anna2.snap.room && anna2.snap.room.history.length === 10, 500, 'nach dem Neuladen');
  assert.deepEqual([anna2.snap.seat, anna2.snap.room.lastDurak], [1, 3]);
  // In der Lobby bleibt beides; geht ein Spieler, steht im Verlauf -1 statt seines Sitzes
  assert.equal(host.lobby({ op: 'toLobby' }), true);
  assert.equal(host.lobby({ op: 'kick', seat: 3 }), true);
  assert.deepEqual(host.snap.room.history, losers.slice(-10).map((s) => (s === 3 ? -1 : s)));
  assert.equal(host.snap.room.lastDurak, -1, 'der Durak ist weg: keine Strafe mehr');
  // Unentschieden ändert nichts
  assert.equal(host.lobby({ op: 'start' }), true);
  const before = host.snap.room.history.slice();
  w.game.phase = 'over'; w.game.loser = null; w.game.draw = true; w.game.seq++;
  host.lobby({ op: 'design', table: 'ruhig' });
  assert.deepEqual(host.snap.room.history, before);
  // Spielwechsel löscht Strafe und Verlauf; KARMA kennt beides nicht
  assert.equal(host.lobby({ op: 'toLobby' }), true);
  assert.equal(host.lobby({ op: 'opts', game: 'karma' }), true);
  assert.deepEqual([host.snap.room.lastDurak, host.snap.room.history, host.snap.room.again], [-1, [], []]);
  assert.equal(host.lobby({ op: 'opts', game: 'durak' }), true);
  assert.deepEqual(host.snap.room.history, [], 'zurück bei Durak: neuer Verlauf');
  anna.leave(); anna2.leave(); host.leave();
});

test('Revanche: alle bereit → Countdown (clock again, T.start), Zurücknehmen bricht ab, danach neue Runde', (t) => {
  const w = world(t, { T: { start: 3000 } });
  const { host, gs: [anna, ben] } = w.room(['Anna', 'Ben'], 1, 'durak');
  assert.equal(host.lobby({ op: 'start' }), true);
  w.until(() => anna.snap.stage === 'game' && ben.snap.stage === 'game', 500);
  assert.equal(host.act({ t: 'again', on: true }), false, 'während der Partie gibt es nichts zu melden');
  assert.deepEqual(host.snap.room.again, []);
  w.finish(host, 2);
  assert.deepEqual(host.snap.room.again, [false, false, false, true], 'der Bot ist immer bereit');
  assert.equal(host.act({ t: 'again', on: true }), true);
  assert.deepEqual(host.snap.room.again, [true, false, false, true]);
  assert.equal(host.clock(), null, 'noch nicht alle');
  anna.act({ t: 'again', on: true });
  ben.act({ t: 'again', on: true });
  w.until(() => host.clock() && host.clock().kind === 'again', 500, 'Countdown beginnt');
  assert.deepEqual(host.snap.room.again, [true, true, true, true]);
  w.until(() => anna.clock() && anna.clock().kind === 'again', 200, 'Gast sieht den Countdown');
  assert.ok(Math.abs(anna.clock().end - host.clock().end) < 50);
  // Ben nimmt zurück: Countdown weg, die Partie bleibt vorbei
  w.tick(1000);
  ben.act({ t: 'again', on: false });
  w.until(() => host.clock() === null, 500, 'abgebrochen');
  w.tick(4000);
  assert.equal(w.game.phase, 'over');
  assert.deepEqual(host.snap.room.again, [true, true, false, true]);
  // Wieder bereit: der Countdown beginnt von vorn und endet mit der Revanche
  const r0 = w.game;
  ben.act({ t: 'again', on: true });
  w.until(() => host.clock() && host.clock().kind === 'again', 500);
  w.tick(2900);
  assert.equal(w.game, r0, 'noch nicht');
  w.tick(200);
  assert.notEqual(w.game, r0, 'neue Runde');
  assert.equal(w.game.phase, 'play');
  assert.deepEqual(host.snap.room.again, [], 'neue Runde: niemand mehr bereit');
  w.until(() => anna.snap.view && anna.snap.view.seq === w.game.seq && anna.snap.view.phase === 'play', 500, 'Gast spielt');
  // Wer geht, hält nicht auf: Ben verlässt nach der nächsten Partie den Raum, Host + Anna reichen
  w.finish(host, 1);
  ben.leave();
  w.until(() => host.snap.lobby.players[2].left, 500);
  assert.equal(host.snap.room.again[2], true);
  host.act({ t: 'again', on: true });
  anna.act({ t: 'again', on: true });
  w.until(() => w.game.phase === 'play', 4000, 'Revanche ohne Ben');
  assert.equal(host.snap.lobby.players.length, 3);
  anna.leave(); host.leave();
});

test('Revanche: Nur Bots bereit startet nichts; der Host kann jederzeit sofort neu starten (op rematch)', (t) => {
  const w = world(t, { T: { start: 3000 } });
  const { host } = w.room([], 2, 'durak');
  assert.equal(host.lobby({ op: 'start' }), true);
  w.finish(host, 1);
  w.tick(5000);
  assert.equal(w.game.phase, 'over', 'Bots allein beginnen keine Runde');
  assert.equal(host.clock(), null);
  host.act({ t: 'again', on: true });
  assert.equal(host.clock().kind, 'again', 'Host allein unter Bots: kurzer Takt');
  assert.ok(host.clock().end - Date.now() <= 450, 'kein 3-s-Countdown, wenn niemand sonst bereit werden muss');
  assert.equal(host.act({ t: 'again', on: false }), true);
  assert.equal(host.clock(), null);
  assert.equal(host.lobby({ op: 'rematch' }), true);
  assert.equal(w.game.phase, 'play');
  // nächste Partie: Revanche antippen reicht – nach dem kurzen Takt beginnt sie
  w.finish(host, 1);
  const r1 = w.game;
  host.act({ t: 'again', on: true });
  w.tick(500);
  assert.notEqual(w.game, r1, 'Revanche gegen Bots ohne Wartezeit');
  assert.equal(w.game.phase, 'play');
  host.leave();
});
