'use strict';
/* Naurang – Spaß-Funktionen im Netz (src/net.js botReact, DESIGN.md 12.10):
 *   - Sieg: 30 % je Bot Klatschen für den Sieger (höchstens zwei), erst nach dem Stempel
 *   - Genommen: nimmt jemand die Karte, die ein Bot gerade abgelegt hat, 15 % Schreck vom Bot
 *   - Umgedreht (draw mit flip): 15 % ein Bot (nicht der Zieher) seufzt mit der Schildkröte über sich (to -1)
 *   - Hand komplett bei einem Menschen (Fertig-Uhr): 25 % ein Bot Schreck auf ihn; bei einem Bot nicht
 * Die Ereignisse werden von außen gesetzt (neuer Stand über op 'design'), damit der Zufall der Partie keine Rolle spielt.
 *
 * Ausführen:  node --test test/naurang-spass.test.cjs
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const E = require(path.join(__dirname, '..', 'src', 'engine.js'));
const NE = require(path.join(__dirname, '..', 'src', 'naurang.js'));
const N = require(path.join(__dirname, '..', 'src', 'net.js'));

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const T_ORIG = Object.assign({}, N.T);
/* Bots ziehen nie von selbst (bot sehr groß), keine Zugzeit: nur die gesetzten Ereignisse zählen */
const FAST = { tick: 5, ping: 40, hostDead: 250, playerDead: 250, resend: 20, hello: 20, joinTimeout: 200, bot: 1e9, sweep: 25,
  turn: 0, swap: 0, start: 0, mix: false, emo: 1500, botEmo: 900 };

function world(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1760000000000 });
  Object.assign(N.T, FAST);
  const realRandom = Math.random, realEmo = N.emoRandom;
  Math.random = mulberry32(3);
  N.emoRandom = () => 0.99;
  N.memBus.rooms = {}; N.memBus.drop = 0; N.memBus.delay = 0;
  const w = { game: null };
  const naurang = Object.assign({}, NE, {
    createGame(ps, op) { const g = NE.createGame(ps, Object.assign({}, op, { rng: mulberry32(7) })); w.game = g; return g; }
  });
  w.session = (name) => {
    const s = N.createSession({ engine: E, engines: { naurang }, transport: 'mem', storage: null,
      onUpdate() {}, onEmo(e) { s.emos.push(e); } });
    s.emos = [];
    return s;
  };
  w.tick = (ms) => t.mock.timers.tick(ms);
  w.until = (pred, maxMs, what) => {
    for (let i = 0; i <= (maxMs || 3000); i++) { if (pred()) return i; t.mock.timers.tick(1); }
    assert.fail('Zeitüberschreitung: ' + (what || pred.toString()));
  };
  /* Sio (Host, Sitz 0) + Anna (Gast, Sitz 1) + 1 Bot (Sitz 2) – Naurang ist für höchstens 3 –, gestartet */
  w.room = () => {
    const host = w.session('Host');
    host.host('Sio');
    assert.equal(host.lobby({ op: 'opts', game: 'naurang', start: 'set', startSeat: 0 }), true);
    const anna = w.session('Anna');
    anna.join(host.snap.code, 'Anna');
    w.until(() => host.snap.lobby.players.length === 2, 1000, 'Anna ist da');
    assert.equal(host.lobby({ op: 'addBot' }), true);
    assert.equal(host.lobby({ op: 'addBot' }), false, 'Naurang: höchstens 3');
    assert.equal(host.lobby({ op: 'start' }), true);
    w.until(() => anna.snap.stage === 'game' && anna.snap.view && anna.snap.view.game === 'naurang', 1000, 'Anna am Tisch');
    return { host, anna };
  };
  /* Ein Ereignis von außen setzen und einen neuen Stand schicken */
  let tb = 0;
  w.event = (host, ev, patch) => {
    const g = w.game;
    Object.assign(g, patch || {});
    g.seq++;
    g.ev = Object.assign({ seq: g.seq }, ev);
    tb++;
    assert.equal(host.lobby({ op: 'design', table: tb % 2 ? 'teehaus' : 'suzani' }), true);
  };
  t.after(() => {
    Math.random = realRandom; N.emoRandom = realEmo;
    Object.assign(N.T, T_ORIG);
    N.memBus.rooms = {}; N.memBus.drop = 0; N.memBus.delay = 0;
  });
  return w;
}
const got = (s) => s.emos.map((e) => [e.from, e.k, e.to]);

test('Naurang-Bots: Umgedreht – ein Bot (nicht der Zieher) seufzt mit der Schildkröte über sich; Zufall nein: still', (t) => {
  const w = world(t);
  const { host, anna } = w.room();
  N.emoRandom = () => 0;
  // der Bot selbst dreht um: er seufzt nicht über sich
  w.event(host, { t: 'draw', seat: 2, flip: true, stock: 20 });
  w.tick(2500);
  assert.deepEqual(got(anna), [], 'der Zieher seufzt nicht');
  w.event(host, { t: 'draw', seat: 1, flip: true, stock: 20 });
  w.tick(2500);
  assert.deepEqual(got(anna), [[2, 4, -1]], 'Bot 2 (Anna zog) – Schildkröte ohne Ziel');
  assert.deepEqual(got(host), [[2, 4, -1]]);
  // ohne Umdrehen: nichts
  w.event(host, { t: 'draw', seat: 1, stock: 19 });
  w.tick(2500);
  assert.equal(anna.emos.length, 1);
  // Zufall sagt nein
  N.emoRandom = () => 0.99;
  w.event(host, { t: 'draw', seat: 1, flip: true, stock: 20 });
  w.tick(2500);
  assert.equal(anna.emos.length, 1);
  anna.leave(); host.leave();
});

test('Naurang-Bots: Hand komplett – Schreck auf den Menschen, der fertig ist; nicht bei einem Bot; Genommen wie bisher', (t) => {
  const w = world(t);
  const { host, anna } = w.room();
  N.emoRandom = () => 0;
  w.event(host, { t: 'discard', seat: 1, card: 'H5', next: 2, complete: true }, { step: 'finish', turn: 1 });
  w.tick(2500);
  assert.deepEqual(got(host), [[2, 3, 1]], 'ein Bot erschrickt über Anna');
  assert.deepEqual(got(anna), [[2, 3, 1]], 'auch Anna sieht es');
  // ein Bot ist fertig: keine Reaktion (er drückt gleich „Fertig“)
  w.event(host, { t: 'discard', seat: 2, card: 'H6', next: 0, complete: true }, { step: 'finish', turn: 2 });
  w.tick(2500);
  assert.equal(host.emos.length, 1);
  // ablegen ohne komplett: nichts
  w.event(host, { t: 'discard', seat: 2, card: 'H7', next: 0 }, { step: 'draw', turn: 0 });
  w.tick(2500);
  assert.equal(host.emos.length, 1);
  // Genommen: vor Sio (Sitz 0) sitzt Bot 2 – Sio nimmt die Karte, die Bot 2 abgelegt hat
  w.event(host, { t: 'take', seat: 0, card: 'H7' }, { step: 'discard', turn: 0 });
  w.tick(2500);
  assert.deepEqual(got(anna).slice(1), [[2, 3, 0]], 'Bot 2 erschrickt, weil Sio seine Karte nahm');
  anna.leave(); host.leave();
});
