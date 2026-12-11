/* Karma – Raum-Logik (Host/Mitspieler) über einen austauschbaren Transport.
 *
 * Ein Gerät ist Host und führt den Spielstand (KarmaEngine). Mitspieler schicken Aktionen,
 * der Host schickt jedem seine eigene Sicht zurück. Alle Nachrichten gelten als verlierbar:
 *  - Mitspieler wiederholen Aktionen, bis der Host sie bestätigt (ack).
 *  - Mitspieler pingen mit ihrer Versionsnummer (und den Spielen, die ihr Gerät kennt); weicht sie ab, schickt der Host den Stand neu.
 *
 * Transport-Schnittstelle (KarmaNet.transports[kind](roomCode) liefert so ein Objekt):
 *   start()                 verbinden (und bei Abbruch selbstständig neu verbinden)
 *   subscribe(chan)         Kanal abonnieren ('h' oder 'p/<pid>'); vor oder nach start() erlaubt
 *   publish(chan, obj)      JSON-Objekt senden, best effort; nie an sich selbst zustellen
 *   kick()                  Verbindung prüfen / sofort neu verbinden (z. B. nach App-Wechsel)
 *   close()                 alles beenden
 *   onMessage(chan, obj)    wird vom Transport aufgerufen (Duplikate bereits entfernt)
 *   onStatus(online)        wird vom Transport aufgerufen, wenn sich die Verbindung ändert
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.KarmaNet = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var CODE_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var ID_ALPHA = 'abcdefghijklmnopqrstuvwxyz0123456789';
  var STORE_KEY = 'karma.session.v1';
  var MAX_AGE = 12 * 3600 * 1000;
  var BOT_NAMES = ['Bot Ada', 'Bot Ben', 'Bot Cleo', 'Bot Dino', 'Bot Elli', 'Bot Finn', 'Bot Gina', 'Bot Hugo', 'Bot Ida', 'Bot Jo', 'Bot Kim'];
  var MAX_PLAYERS = 12;
  var AI_LEVELS = ['schwach', 'mittel', 'stark'];   // Stärke der Bots (src/bots.js), wählt der Host
  var AI_DEFAULT = 'mittel';
  function aiOf(x) { return AI_LEVELS.indexOf(x) >= 0 ? x : AI_DEFAULT; }
  var TURN_SECS = [20, 30, 50];       // Zugzeit, die der Host wählen kann
  var DECK_OPTS = ['auto', 1, 1.5, 2];
  /* Spiele im Raum: Höchstzahl Spieler, Deck-Wahl des Hosts und wer anfangen kann ("Wer fängt an?", der erste Eintrag
   * ist die Vorgabe des Spiels). Die Vorgabe ist KARMA – alte Hosts schicken kein Spiel mit.
   *  turns:   Zugzeiten, die der Host wählen kann; turn = Vorgabe in s (Tartib: je Aktion, sonst je Zug)
   *  loser:   das Spiel hat einen Verlierer, der gezählt und markiert wird (Strichliste = Niederlagen, room.lastDurak:
   *           Mütze/Teeglas bei Durak, zerrissener Drachen bei Tartib, Verlaufsstreifen der letzten Verlierer)
   *  winMark: der Sieger wird markiert (Naurang: Rosette, room.lastWin, Verlaufsstreifen der letzten Sieger)
   *  noLoser: wie die Runde ohne Verlierer beginnt ('trump' bei Durak, sonst ausgelost)
   *  after1:  der Regelkern rechnet bei startBy 'after' selbst einen Sitz weiter (dann kommt der Verlierer mit)
   *  rotate:  'after' heißt „reihum“ und folgt Spielern, nicht Sitzen (Naurang, siehe nextStarter)
   *  swap:    Tauschphase vor der Runde (nur KARMA: holdStart); early: Revanche schon, wenn der Sieger feststeht
   *  levels:  Stufen (Naurang); die Höchstzahl Spieler hängt dann an der Stufe (LEVEL_MAX) */
  var GAMES = {
    karma: { max: 12, decks: DECK_OPTS, start: ['loser', 'after', 'random', 'set'], turns: TURN_SECS, turn: 50, swap: true, early: true },
    durak: { max: 8, decks: ['auto', 36, 52], start: ['loser', 'after', 'random', 'set', 'trump'], turns: TURN_SECS, turn: 50, loser: true, noLoser: 'trump', after1: true },
    naurang: { max: 7, decks: DECK_OPTS, start: ['after', 'random', 'set'], turns: TURN_SECS, turn: 50, winMark: true, rotate: true, levels: true },
    tartib: { max: 8, decks: DECK_OPTS, start: ['loser', 'after', 'random', 'set'], turns: [10, 20, 30], turn: 20, perAction: true, loser: true, after1: true }
  };
  var DECKS_NOW = { karma: [1, 1.5, 2], durak: [36, 52], naurang: [1, 1.5, 2], tartib: [1, 1.5, 2] };
  /* Naurang-Stufen und ihre Höchstzahl Spieler (wie NaurangEngine.LEVELS; hier fest, damit Gäste ohne Regelkern prüfen
   * können). Fertig-Uhr: Steht ein Naurang-Spieler im Schritt 'finish', drückt die Automatik nach T.finish. */
  var LEVELS = ['normal', 'schwer', 'sehr'];
  var LEVEL_MAX = { normal: 7, schwer: 6, sehr: 5 };
  var TALLY = ['wins', 'durak', 'loss'];
  function levelOf(x) { return LEVELS.indexOf(x) >= 0 ? x : 'normal'; }
  /* Höchstzahl Spieler je Spiel (Naurang: je Stufe) */
  function maxOf(game, level) { return GAMES[game].levels ? LEVEL_MAX[levelOf(level)] : GAMES[game].max; }
  /* Emoji-Reaktionen (DESIGN.md 7): sechs feste, kein Freitext. Index = k in {t:'emo', k, to}. */
  var EMOJI = ['\uD83D\uDE02', '\uD83D\uDC4F', '\uD83D\uDD25', '\uD83D\uDE31', '\uD83D\uDC22', '\uD83C\uDF75'];
  var AGAIN_SOLO = 450;   // Revanche allein unter Bots: kurzer Takt statt Countdown
  var EMO_BURST = 3;   // Token-Eimer je Spieler: 3 auf einmal, dann eine je T.emo
  var HISTORY = 10;    // Verlaufsstreifen: die letzten 10 Verlierer (Durak, Tartib) bzw. Sieger (Naurang)
  /* Welche Spiele ein Gerät kennt (hello.games). Ältere Apps schicken die Liste nicht – sie kennen nur KARMA und
   * würden ein Naurang-/Tartib-/Durak-Bild in den KARMA-Tisch füttern (cleanRoom macht aus Unbekanntem 'karma'). */
  function knownGames(m) {
    if (!m || !Array.isArray(m.games)) return ['karma'];
    return m.games.filter(function (g) { return typeof g === 'string' && g.length < 20; }).slice(0, 20);
  }
  function gameOf(x) { return typeof x === 'string' && Object.prototype.hasOwnProperty.call(GAMES, x) ? x : 'karma'; }
  /* Regelkern je Spiel – erst bei Bedarf nachschlagen: DurakEngine & Co. können nach net.js geladen werden oder fehlen. */
  var ENGINES = {};
  var ENGINE_NAME = { karma: 'KarmaEngine', durak: 'DurakEngine', naurang: 'NaurangEngine', tartib: 'TartibEngine' };
  function engineOf(game) {
    if (ENGINES[game]) return ENGINES[game];
    return ENGINE_NAME[game] ? root[ENGINE_NAME[game]] || null : null;
  }
  /* Takt der Bots (ms bis zur nächsten Bot-Aktion nach dem Ereignis ev; chain = Karten, die der Spieler am Zug in diesem
   * Zug schon gelegt hat – nur Tartib). Alle Werte skalieren mit T.bot (Vorgabe 900 ms).
   *  KARMA/Durak: T.bot, nach Joker, Konter, Aufnehmen, Schieben und Bito 1,7-fach (die Meldung soll lesbar bleiben).
   *  Naurang: Menschen-Tempo – Holen → Ablegen T.bot, neuer Zug 1,2-fach, Hand komplett → „Fertig“ 1,6-fach,
   *           nach dem Austeilen 1,9-fach (die Hand sortiert sich erst).
   *  Tartib (DESIGN.md 13.6): Host-Takt = Dauer eines Kettenglieds am Tisch, max(350, 560 − 32k) ms – Ketten werden
   *           schneller statt länger; Wahl 600 ms, neuer Zug nach „passt nicht“ 750 ms, nach „raus“ 1100 ms. */
  var SLOW_EV = ['pickup', 'flipfail', 'take', 'took', 'transfer', 'bita'];
  function botDelay(game, ev, chain) {
    var f = T.bot / 900, t = ev && ev.t;
    if (game === 'tartib') {
      if (!ev) return T.bot;
      if (t === 'deal') return Math.round(2000 * f);
      if (t === 'out') return Math.round(1100 * f);
      if (t === 'flip' && ev.choose) return Math.round(600 * f);
      if (t === 'flip' && ev.end) return Math.round(750 * f);
      var k = Math.max(0, (chain | 0) - 1);
      return Math.round(Math.max(350, 560 - 32 * k) * f);
    }
    if (game === 'naurang') {
      if (t === 'deal') return Math.round(T.bot * 1.9);
      if (t === 'discard') return Math.round(T.bot * (ev.complete ? 1.6 : 1.2));
      return T.bot;
    }
    var fx = ev && ev.fx;
    var slow = ev && (SLOW_EV.indexOf(t) >= 0 || (fx && (fx.indexOf('joker') >= 0 || fx.indexOf('counter') >= 0)));
    return slow ? Math.round(T.bot * 1.7) : T.bot;
  }
  /* Zeiten in ms – in Tests überschreibbar */
  var T = { tick: 400, ping: 3000, hostDead: 10000, playerDead: 10000, resend: 1200, hello: 1500, joinTimeout: 9000, bot: 900, sweep: 2000,
    turn: 50000,    // Zeit pro Zug; danach zieht der Host automatisch (0 = kein Zeitlimit)
    finish: 7000,   // Naurang: Hand komplett, nur noch „Fertig“ möglich – so lange, dann drückt die Automatik
    rush: 1500,     // Tartib: Kurz-Uhr je Aktion für den Rest eines Zugs nach einem Zeitablauf (DESIGN.md 13.3 „Abwesend“ 1)
    swap: 60000,    // Zeit für die Tauschphase; danach beginnt die Runde, auch wenn nicht alle bereit sind (0 = kein Limit)
    start: 3000,    // sind alle bereit: so lange kann man „Bereit“ noch zurücknehmen (0 = Runde beginnt sofort)
    mix: true,      // Plätze nach jeder Runde mischen, solange der Host nichts anderes einstellt
    emo: 1500,      // Reaktionen: so oft gibt es eine neue (Token-Eimer, höchstens EMO_BURST auf einmal)
    botEmo: 900,    // Reaktionen der Bots: frühestens so lange nach dem Ereignis (plus Zufall bis 1,5×)
    dirBeat: 4000,  // Aushang: so oft meldet der Host seinen Raum
    dirGone: 11000, // Aushang: so lange ohne Meldung, dann gilt ein Raum als geschlossen
    dirWait: 2500 };// Aushang: so lange nach dem Verbinden gilt die Liste noch als „wird gesucht“

  function randId(len, alpha) {
    alpha = alpha || ID_ALPHA;
    var out = '', c = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto : null;
    var buf = new Uint8Array(len);
    if (c) c.getRandomValues(buf); else for (var i = 0; i < len; i++) buf[i] = Math.floor(Math.random() * 256);
    for (var j = 0; j < len; j++) out += alpha.charAt(buf[j] % alpha.length);
    return out;
  }
  function normalizeCode(str) {
    var s = String(str || '').toUpperCase(), out = '';
    for (var i = 0; i < s.length; i++) if (CODE_ALPHA.indexOf(s.charAt(i)) >= 0) out += s.charAt(i);
    return out.slice(0, 5);
  }
  function cleanName(n) {
    n = (typeof n === 'string' || typeof n === 'number' ? String(n) : '').replace(/\s+/g, ' ').trim().slice(0, 14);
    return n || 'Spieler';
  }

  var transports = {};

  /* In-Process-Bus für Tests (Node). drop = Verlustrate 0..1, delay = ms. */
  var memBus = { rooms: {}, drop: 0, delay: 0 };
  transports.mem = function (code) {
    var t = { onMessage: null, onStatus: null }, subs = {}, open = false;
    t.start = function () {
      (memBus.rooms[code] = memBus.rooms[code] || []).push(t);
      open = true;
      setTimeout(function () { if (open && t.onStatus) t.onStatus(true); }, 0);
    };
    t.subscribe = function (ch) { subs[ch] = true; };
    t._has = function (ch) { return open && subs[ch]; };
    t._deliver = function (ch, data) { if (open && t.onMessage) t.onMessage(ch, JSON.parse(data)); };
    t.publish = function (ch, obj) {
      if (!open) return;
      var data = JSON.stringify(obj);
      (memBus.rooms[code] || []).forEach(function (o) {
        if (o === t || !o._has(ch)) return;
        if (memBus.drop && Math.random() < memBus.drop) return;
        setTimeout(function () { o._deliver(ch, data); }, memBus.delay);
      });
    };
    t.kick = function () {};
    t.close = function () {
      open = false;
      var list = memBus.rooms[code] || [], i = list.indexOf(t);
      if (i >= 0) list.splice(i, 1);
    };
    return t;
  };

  /* BroadcastChannel: mehrere Tabs desselben Browsers, ohne Internet (zum lokalen Testen). */
  transports.bc = function (code) {
    var t = { onMessage: null, onStatus: null }, subs = {}, bc = null;
    t.start = function () {
      bc = new BroadcastChannel('karma-room-' + code);
      bc.onmessage = function (e) {
        var m = e.data;
        if (m && subs[m.ch] && t.onMessage) t.onMessage(m.ch, JSON.parse(m.d));
      };
      setTimeout(function () { if (bc && t.onStatus) t.onStatus(true); }, 0);
    };
    t.subscribe = function (ch) { subs[ch] = true; };
    t.publish = function (ch, obj) { if (bc) bc.postMessage({ ch: ch, d: JSON.stringify(obj) }); };
    t.kick = function () {};
    t.close = function () { if (bc) { bc.close(); bc = null; } };
    return t;
  };

  /* Designs je Spiel: Tisch und Kartensatz, der jeweils erste Eintrag ist die Vorgabe des Spiels. Erst die eigenen
   * Designs des Spiels, dann die allgemeinen (ruhig/dunkel, klassik/onyx), die es in jedem Spiel gibt. */
  var DESIGNS = {
    karma: { table: ['stahl', 'hof', 'nacht', 'boss', 'ruhig', 'dunkel'], cards: ['stift', 'schwarz', 'tattoo', 'hood', 'klassik', 'onyx'] },
    durak: { table: ['datscha', 'teehaus', 'ruhig', 'dunkel'], cards: ['lubok', 'miniatur', 'klassik', 'onyx'] },
    naurang: { table: ['suzani', 'teehaus', 'ruhig', 'dunkel'], cards: ['lapis', 'miniatur', 'klassik', 'onyx'] },
    tartib: { table: ['drachen', 'teehaus', 'ruhig', 'dunkel'], cards: ['kaschi', 'miniatur', 'klassik', 'onyx'] }
  };
  /* Alle bekannten Namen (für Stände vom Host: ein neuerer Host darf jedes bekannte Design schicken). */
  var DESIGN_ALL = { table: [], cards: [] };
  Object.keys(DESIGNS).forEach(function (g) {
    ['table', 'cards'].forEach(function (k) {
      DESIGNS[g][k].forEach(function (n) { if (DESIGN_ALL[k].indexOf(n) < 0) DESIGN_ALL[k].push(n); });
    });
  });
  /* Passt das Design zum Spiel? Sonst gilt die Vorgabe des Spiels. kind = 'table' | 'cards' */
  function designFor(game, kind, name) {
    var list = DESIGNS[gameOf(game)][kind];
    return list.indexOf(name) >= 0 ? name : list[0];
  }
  var START_NOW = ['', 'loser', 'after', 'set', 'random', 'trump'];
  function seatOr(x, max) { return typeof x === 'number' && x % 1 === 0 && x >= 0 && x < max ? x : -1; }
  /* Was vom Host kommt, wird nur in bekannter Form übernommen. */
  function cleanRoom(r) {
    if (!r || typeof r !== 'object') return null;
    var game = gameOf(r.game), G = GAMES[game], now = DECKS_NOW[game], ss = r.startSeat, mx = r.max;
    return {
      game: game,
      table: DESIGN_ALL.table.indexOf(r.table) >= 0 ? r.table : DESIGNS[game].table[0],
      cards: DESIGN_ALL.cards.indexOf(r.cards) >= 0 ? r.cards : DESIGNS[game].cards[0],
      wins: Array.isArray(r.wins) ? r.wins.slice(0, MAX_PLAYERS).map(function (n) { return typeof n === 'number' && n > 0 ? Math.min(999, n | 0) : 0; }) : [],
      tallyKind: TALLY.indexOf(r.tallyKind) >= 0 ? r.tallyKind : 'wins',
      decks: G.decks.indexOf(r.decks) >= 0 ? r.decks : 'auto',
      decksNow: now.indexOf(r.decksNow) >= 0 ? r.decksNow : now[0],
      start: G.start.indexOf(r.start) >= 0 ? r.start : G.start[0],
      startSeat: typeof ss === 'number' && ss % 1 === 0 && ss >= 0 && ss < G.max ? ss : -1,
      startNow: START_NOW.indexOf(r.startNow) >= 0 ? r.startNow : '',
      level: levelOf(r.level),
      ai: AI_LEVELS.indexOf(r.ai) >= 0 ? r.ai : 'schwach',   // ältere Hosts kennen nur den einfachen Bot
      max: typeof mx === 'number' && mx % 1 === 0 && mx >= 2 && mx <= G.max ? mx : G.max,
      mix: r.mix !== false,
      turn: typeof r.turn === 'number' && r.turn >= 0 && r.turn <= 600 ? r.turn : G.turn,
      lastDurak: seatOr(r.lastDurak, G.max),
      lastWin: seatOr(r.lastWin, G.max),
      history: Array.isArray(r.history) ? r.history.slice(-HISTORY).map(function (x) { return seatOr(x, G.max); }) : [],
      again: Array.isArray(r.again) ? r.again.slice(0, G.max).map(function (x) { return x === true; }) : []
    };
  }
  /* Neue Sitzordnung für die nächste Runde. ids = bisherige Reihenfolge im Kreis. Gesucht ist eine
   * Reihenfolge, in der möglichst niemand denselben Nachbarn behält: derselbe Hintermann zählt doppelt,
   * derselbe Nachbar auf der anderen Seite einfach. Zu zweit gibt es nichts zu mischen, zu dritt nur die
   * umgekehrte Richtung, ab fünf geht es meist ganz ohne alte Nachbarn. Sitz 0 bleibt, wo er ist (der Kreis
   * wird nur gedreht) – am Tisch zählt allein, wer neben wem sitzt. */
  function mixOrder(ids, rand) {
    var n = ids.length, i, k;
    if (n < 3) return ids.slice();
    rand = rand || Math.random;
    var next = {}, prev = {};
    for (i = 0; i < n; i++) { next[ids[i]] = ids[(i + 1) % n]; prev[ids[i]] = ids[(i + n - 1) % n]; }
    function score(a) {
      var sc = 0;
      for (var j = 0; j < n; j++) {
        var nx = a[(j + 1) % n];
        if (next[a[j]] === nx) sc += 2; else if (prev[a[j]] === nx) sc += 1;
      }
      return sc;
    }
    var best = null, bestSc = Infinity;
    for (k = 0; k < 400 && bestSc > 0; k++) {
      var a = ids.slice(1);
      for (i = a.length - 1; i > 0; i--) {
        var r = rand(), j = r >= 0 && r < 1 ? Math.floor(r * (i + 1)) : 0, t = a[i]; a[i] = a[j]; a[j] = t;
      }
      a.unshift(ids[0]);
      var sc = score(a);
      if (sc < bestSc) { best = a; bestSc = sc; }
    }
    return best;
  }
  /* ---------- Aushang: Liste der offenen Räume ----------
   * Jeder Host meldet seinen Raum auf einem festen, allen bekannten Kanal: Code, Name des Hosts, Zahl der
   * Spieler und ob gerade gespielt wird. Die Startseite hört dort zu und zeigt die Liste. Es gibt keinen
   * Server, der sich etwas merkt: Der Host meldet sich alle T.dirBeat neu und sofort, wenn jemand fragt
   * (Kanal 'q'); bleibt die Meldung T.dirGone lang aus, verschwindet der Raum aus der Liste.
   * Der Kanal ist nicht geheim – wer die Seite kennt, sieht die Räume und kann beitreten. So gewollt. */
  var DIR_CODE = '#karma-aushang-1';   // kein gültiger Raumcode: kann mit keinem Raum zusammenfallen
  var DIR_OPTS = { max: 3 };           // für den Aushang reichen drei der Relays
  function cleanEntry(m) {
    if (!m || typeof m !== 'object') return null;
    var code = normalizeCode(m.code), n = m.n | 0, game = gameOf(m.game);
    if (code.length !== 5 || code !== m.code) return null;
    if (m.gone) return { code: code, gone: true };
    var G = GAMES[game], max = typeof m.max === 'number' && m.max % 1 === 0 && m.max >= 2 && m.max <= G.max ? m.max : G.max;
    if (n < 1 || n > max) return null;
    var e = { code: code, host: cleanName(m.host), n: n, max: max, state: m.st === 'game' ? 'game' : 'lobby', game: game };
    if (G.levels) e.level = levelOf(m.level);   // Naurang: „Naurang · Schwer“
    return e;
  }
  /* opts: { transport: 'mqtt'|'bc'|'mem', onChange({searching, rooms: [{code, host, n, max, state, game}]}),
   *         seed: rooms einer früheren Liste (optional) }
   * game: 'karma' | 'durak' | 'naurang' | 'tartib' (alte Hosts melden kein Spiel: 'karma'); max meldet der Host (Naurang: je
   *       Stufe, dann auch level), sonst die Höchstzahl des Spiels.
   * seed: Kommt die Seite aus dem Hintergrund zurück, startet die App den Aushang neu und gibt die zuletzt gezeigte
   *       Liste mit. Diese Räume stehen sofort wieder da (keine Leer-Zeichnung, kein Aus- und Einblenden); wer sich
   *       nicht binnen T.dirWait nach dem Verbinden erneut meldet, fällt heraus – spätestens nach T.dirGone.
   * Liefert { close(), kick() }. rooms: Lobbys zuerst, dann nach Name. */
  function watchRooms(opts) {
    opts = opts || {};
    var make = transports[opts.transport || 'mqtt'], onChange = opts.onChange || function () {};
    if (!make) throw new Error('Unbekannter Transport: ' + opts.transport);
    var tr = make(DIR_CODE, DIR_OPTS), rooms = {}, closed = false, since = 0, last = '', timer = null;
    (opts.seed || []).forEach(function (r) {
      var e = r && cleanEntry({ code: r.code, host: r.host, n: r.n, st: r.state, game: r.game, max: r.max, level: r.level });
      if (e && !e.gone) rooms[e.code] = { e: e, seen: Date.now(), seed: true };
    });
    function report() {
      if (closed) return;
      var now = Date.now(), list = [];
      for (var c in rooms) {
        var x = rooms[c];
        if (now - x.seen > T.dirGone || (x.seed && since && now - since > T.dirWait)) delete rooms[c]; else list.push(x.e);
      }
      list.sort(function (a, b) {
        return (a.state === 'game') - (b.state === 'game') || (a.host < b.host ? -1 : a.host > b.host ? 1 : 0) || (a.code < b.code ? -1 : 1);
      });
      var out = { searching: !since || (!list.length && now - since < T.dirWait), rooms: list }, key = JSON.stringify(out);
      if (key === last) return;
      last = key;
      try { onChange(out); } catch (e) { if (typeof console !== 'undefined') console.error(e); }
    }
    tr.onMessage = function (ch, m) {
      var e = ch === 'r' ? cleanEntry(m) : null;
      if (!e) return;
      if (e.gone) delete rooms[e.code]; else rooms[e.code] = { e: e, seen: Date.now() };
      report();
    };
    tr.onStatus = function (on) {
      if (!on || closed) return;
      if (!since) since = Date.now();
      tr.publish('q', { t: 'who' });
      report();
    };
    tr.subscribe('r');
    tr.start();
    timer = setInterval(report, 1000);
    return {
      close: function () {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        tr.onMessage = null; tr.onStatus = null;
        try { tr.close(); } catch (e) {}
      },
      kick: function () { if (!closed) { tr.kick(); tr.publish('q', { t: 'who' }); } }
    };
  }

  function idleSnap() {
    return { stage: 'idle', error: null, code: null, isHost: false, seat: -1, conn: 'offline', hostOnline: false, pending: 0, lobby: null, view: null, room: null };
  }

  /* opts: { engine (ersetzt den KARMA-Regelkern, für Tests), engines: {karma, durak} (ersetzt einzelne Regelkerne),
   *         storage (localStorage-artig, optional), transport: 'mqtt'|'bc'|'mem', onUpdate(snap),
   *         announce: true = als Host den Raum im Aushang melden (siehe watchRooms) }
   *
   * snap = {
   *   stage: 'idle' | 'connecting' | 'lobby' | 'game' | 'error',
   *   error: null | 'not-found' (Raum antwortet nicht – es wird weiter versucht) |
   *          'full' | 'running' | 'kicked' | 'closed' | 'unknown' |
   *          'update' (das Gerät kennt das Spiel im Raum nicht – ältere App-Version: neu laden),
   *   code, isHost, seat,
   *   conn: 'offline' | 'connecting' | 'online'     eigene Verbindung zum Relay
   *   hostOnline: bool                              Host antwortet (für den Host immer true)
   *   pending: Anzahl noch unbestätigter eigener Aktionen
   *   lobby: { starter, players: [{name, bot, auto, online, left, old, idle}] }   old: Gerät kennt nicht alle Spiele (ältere App)
   *          idle: abwesend – nach zwei Zügen in Folge mit Zeitablauf spielt ein Bot für ihn (nur wenn wahr gesetzt)   Sitzreihenfolge = Uhrzeigersinn; starter = Sitz, der die nächste Runde
   *          beginnt (nach room.start), sonst -1 (wird ausgelost, Trumpf entscheidet oder steht erst nach dem Mischen der Plätze fest)
   *   view: viewFor(...) des Regelkerns (KarmaEngine bzw. DurakEngine) oder null (in der Lobby)
   *   room: { game: 'karma'|'durak'|'naurang'|'tartib' (welches Spiel der Raum spielt; wechseln nur in der Lobby),
   *           table, cards, wins: [Striche je Sitz],  Design (stellt der Host ein, gilt für alle) und Strichliste
   *           tallyKind: 'wins' (KARMA, Naurang: Siege) | 'durak' (Durak: wie oft jemand Durak war) | 'loss' (Tartib: wie
   *                      oft jemand Letzter war),
   *           decks: Wahl des Hosts – KARMA/Naurang/Tartib 'auto'|1|1.5|2, Durak 'auto'|36|52,
   *           decksNow: was gerade gilt bzw. bei dieser Spielerzahl gelten würde – Durak 36|52, sonst 1|1.5|2,
   *           level: Naurang-Stufe 'normal'|'schwer'|'sehr' (andere Spiele: 'normal'),
   *           start: 'loser'|'after'|'random'|'set' (+ 'trump' bei Durak; Naurang ohne 'loser', 'after' = reihum) –
   *                  „Wer fängt an?“,
   *           startSeat: bei start 'set' der gewählte Sitz, sonst -1,
   *           startNow: wie die nächste Runde tatsächlich beginnt – wie start, außer es gibt (noch) keinen Verlierer bzw. der
   *                     gewählte Spieler ist weg: dann 'random' (KARMA) oder 'trump' (Durak); '' während einer Partie.
   *                     lobby.starter -1 mit startNow 'after' heißt: steht erst nach dem Mischen der Plätze fest,
   *           max: Höchstzahl Spieler (KARMA 12, Durak 8, Naurang je Stufe 7/6/5, Tartib 8),
   *           mix: bool (Plätze nach jeder Runde mischen), turn: Sekunden pro Zug bzw. bei Tartib je Aktion (0 = kein Limit),
   *           lastDurak: Spiele mit Verlierer (Durak, Tartib): Sitz dessen, der zuletzt verloren hat (Mütze/Teeglas bzw.
   *                      Drachen bleiben bis zum nächsten Verlierer), sonst -1,
   *           lastWin: Naurang: Sitz des letzten Siegers (Rosette bis zum nächsten Sieger), sonst -1,
   *           history: Durak/Tartib: die letzten 10 Verlierer, Naurang: die letzten 10 Sieger (Sitze, ältester zuerst;
   *                    -1 = hat den Raum verlassen), KARMA [],
   *           again: nach einer Partie (phase 'over'): je Sitz, ob er für die Revanche bereit ist (Bots, Abwesende und
   *                  Spieler, für die ein Bot spielt, zählen als bereit); sonst []. Sind alle bereit, läuft ein
   *                  Countdown (clock.kind 'again', T.start), danach beginnt die Revanche. Bereit melden: act({t:'again', on}) }
   * }
   *
   * opts.onEmo({from, k, to}): Emoji-Reaktion eines anderen Spielers (from = Sitz, k = 0..5 siehe EMOJI, to = Sitz
   * oder -1 = steigt über dem eigenen Platz auf). Eigene Reaktionen (session.emo) zeigt die Oberfläche sofort selbst.
   */
  function createSession(opts) {
    opts = opts || {};
    /* Regelkern des laufenden Spiels; wechselt mit H.opts.game (siehe useGame). */
    function engineFor(game) {
      var own = opts.engines && Object.prototype.hasOwnProperty.call(opts.engines, game) ? opts.engines[game] : null;
      if (own) return own;
      if (game === 'karma' && opts.engine) return opts.engine;
      return engineOf(game);
    }
    var E = engineFor('karma');
    var store = opts.storage || null;
    var kind = opts.transport || 'mqtt';
    var onUpdate = opts.onUpdate || function () {};
    var onEmo = opts.onEmo || function () {};
    var announce = !!opts.announce;
    var dir = null, dirTimer = null, dirSoon = null, dirLast = '';   // Host: Verbindung zum Aushang

    var role = null, tr = null, online = false, tickTimer = null, botTimer = null, closeTimer = null;
    var clock = null, clockTimer = null;   // Host: laufendes Zeitlimit {key, base, swapEnd, end, total, kind: 'turn'|'swap'|'start'}
    var H = null;   // Host:  {code, epoch, ver, players:[{pid,name,bot,local,auto,left,online,seen,ack}], kicked:[pid], game}
    var C = null;   // Gast:  {code, pid, name, epoch, ver, got, seat, lobby, view, error, pending, seq, started, hostSeen, nextPing, nextHello, nextResend, hostOnline}
    var session = { snap: idleSnap() };

    function buildSnap() {
      var s = idleSnap();
      if (role === 'host' && H) {
        s.stage = H.game ? 'game' : 'lobby';
        s.code = H.code; s.isHost = true; s.seat = 0;
        s.conn = online ? 'online' : 'connecting';
        s.hostOnline = true;
        s.lobby = lobbyInfo();
        s.view = H.game ? E.viewFor(H.game, 0) : null;
        s.room = roomInfo();
      } else if (role === 'client' && C) {
        s.code = C.code; s.seat = C.seat;
        s.conn = online ? 'online' : 'connecting';
        s.error = C.error;
        if (C.errInfo) s.errInfo = C.errInfo;   // 'full': {max, level} – „Raum voll (Schwer: bis 6)“
        s.pending = C.pending.length;
        if (C.error && C.error !== 'not-found') s.stage = 'error';
        else if (!C.got) s.stage = 'connecting';
        else {
          s.stage = C.view ? 'game' : 'lobby';
          s.hostOnline = C.hostOnline;
          s.lobby = C.lobby; s.view = C.view; s.room = C.room || null;
        }
      }
      return s;
    }
    function emit() {
      session.snap = buildSnap();
      try { onUpdate(session.snap); } catch (e) { if (typeof console !== 'undefined') console.error(e); }
    }

    function save() {
      if (!store) return;
      try {
        if (role === 'host' && H) store.setItem(STORE_KEY, JSON.stringify({ role: 'host', at: Date.now(), H: H }));
        else if (role === 'client' && C) store.setItem(STORE_KEY, JSON.stringify({ role: 'client', at: Date.now(), code: C.code, pid: C.pid, name: C.name }));
      } catch (e) { /* Speicher voll oder gesperrt: Spiel läuft trotzdem weiter */ }
    }
    /* Nur löschen, was zu dieser Sitzung gehört (ein zweiter Tab kann denselben Speicher nutzen). */
    function forget() {
      if (!store) return;
      try {
        var cur = JSON.parse(store.getItem(STORE_KEY) || 'null');
        var mine = !cur || !role ||
          (role === 'host' && H && cur.role === 'host' && cur.H && cur.H.epoch === H.epoch) ||
          (role === 'client' && C && cur.role === 'client' && cur.pid === C.pid);
        if (mine) store.removeItem(STORE_KEY);
      } catch (e) { try { store.removeItem(STORE_KEY); } catch (e2) {} }
    }

    function openTransport(code, chan, onMsg) {
      var make = transports[kind];
      if (!make) throw new Error('Unbekannter Transport: ' + kind);
      online = false;
      tr = make(code);
      tr.onMessage = function (ch, m) {
        try { onMsg(ch, m); } catch (e) { if (typeof console !== 'undefined') console.error('Karma: Nachricht verworfen', e); }
      };
      tr.onStatus = function (on) {
        on = !!on;
        if (on === online) return;
        online = on;
        if (on && role === 'client' && C) { C.nextHello = 0; C.nextPing = 0; C.nextResend = 0; clientTick(); }
        // Was der Host offline verschickt hat, ging verloren: nach dem Wiederverbinden allen den Stand schicken.
        if (on && role === 'host' && H) { for (var i = 0; i < H.players.length; i++) sendState(i); }
        emit();
      };
      tr.subscribe(chan);
      tr.start();
      if (tickTimer) clearInterval(tickTimer);
      tickTimer = setInterval(role === 'host' ? hostTick : clientTick, role === 'host' ? T.sweep : T.tick);
    }
    /* ---------- Host: Raum im Aushang melden ---------- */
    function dirEntry() {
      var e = { code: H.code, host: H.players[0] ? H.players[0].name : '', n: H.players.filter(function (p) { return !p.left; }).length, st: H.game ? 'game' : 'lobby', game: gameId(), max: maxNow() };
      if (GAMES[gameId()].levels) e.level = levelNow();
      return e;
    }
    function dirSend() {
      if (!dir || role !== 'host' || !H) return;
      var e = dirEntry();
      dirLast = JSON.stringify(e);
      dir.publish('r', e);
    }
    /* Nach einer Frage oder Änderung: gleich melden, aber mehrere Anlässe kurz hintereinander nur einmal. */
    function dirSendSoon() {
      if (!dir || dirSoon) return;
      dirSoon = setTimeout(function () { dirSoon = null; dirSend(); }, 150);
    }
    function dirOpen() {
      if (!announce || dir || !transports[kind]) return;
      dir = transports[kind](DIR_CODE, DIR_OPTS);
      dir.onMessage = function (ch) { if (ch === 'q') dirSendSoon(); };
      dir.onStatus = function (on) { if (on) dirSendSoon(); };
      dir.subscribe('q');
      dir.start();
      dirTimer = setInterval(dirSend, T.dirBeat);
    }
    function dirClose(bye) {
      if (dirTimer) { clearInterval(dirTimer); dirTimer = null; }
      if (dirSoon) { clearTimeout(dirSoon); dirSoon = null; }
      var old = dir;
      dir = null; dirLast = '';
      if (!old) return;
      old.onMessage = null; old.onStatus = null;
      if (bye && H) {   // Abschied noch hinausschicken, dann schließen
        old.publish('r', { code: H.code, gone: true });
        setTimeout(function () { try { old.close(); } catch (e) {} }, 300);
      } else { try { old.close(); } catch (e) {} }
    }

    function teardown() {
      dirClose(false);
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
      if (botTimer) { clearTimeout(botTimer); botTimer = null; }
      if (clockTimer) { clearTimeout(clockTimer); clockTimer = null; }
      clock = null;
      if (tr) { var old = tr; tr = null; old.onMessage = null; old.onStatus = null; try { old.close(); } catch (e) {} }
      online = false;
    }

    /* ---------- Host ---------- */

    function lobbyInfo() {
      var starter = -1;   // Sitz, der die nächste Runde beginnt (siehe resolveStart), sonst -1 = wird ausgelost / Trumpf / steht noch nicht fest
      if (!H.game) {
        var st = resolveStart(H.players);
        // „Sitz nach dem Verlierer“ steht erst fest, wenn die Plätze für die nächste Runde gemischt sind (reihum
        // bei Naurang folgt Spielern: der steht schon fest).
        starter = st.by === 'after' && !st.rot && willMix() ? -1 : st.seat;
      }
      return {
        starter: starter,
        players: H.players.map(function (p) {
          var o = { name: p.name, bot: !!p.bot, auto: !!p.auto, left: !!p.left, online: p.bot || p.local ? true : !!p.online };
          if (oldDevice(p)) o.old = true;
          if (p.idle && IDLE_GAMES[gameId()]) o.idle = true;
          return o;
        })
      };
    }
    /* Design und Strichliste: gehören zum Raum, nicht zur Runde. */
    function roomInfo() {
      var d = H.design || {};
      var o = H.opts || {};
      var game = gameId(), G = GAMES[game], how = startOpt();
      return {
        game: game,
        table: designFor(game, 'table', d.table),
        cards: designFor(game, 'cards', d.cards),
        wins: H.players.map(function (p) { return p.wins | 0; }),
        tallyKind: game === 'durak' ? 'durak' : G.loser ? 'loss' : 'wins',
        decks: G.decks.indexOf(o.decks) >= 0 ? o.decks : 'auto',
        decksNow: H.game ? (H.game.decks || DECKS_NOW[game][0]) : decksNow(H.players.length),
        start: how,
        startSeat: how === 'set' ? seatOfPid(H.players, o.startPid) : -1,
        startNow: H.game ? '' : resolveStart(H.players).by,
        level: levelNow(),
        ai: aiNow(),
        max: maxNow(),
        mix: mixOn(),
        turn: Math.round(turnMs() / 1000),
        lastDurak: G.loser ? seatOfPid(H.players, H.durakPid) : -1,   // wer zuletzt verloren hat (Mütze, Drachen bis zum nächsten)
        lastWin: G.winMark ? seatOfPid(H.players, H.winPid) : -1,     // Naurang: Rosette des letzten Siegers
        history: G.loser || G.winMark ? (H.history || []).map(function (pid) { return seatOfPid(H.players, pid); }) : [],
        again: H.game && H.game.phase === 'over' ? H.players.map(function (p) { return againOf(p); }) : []
      };
    }
    function mixOn() { var m = H.opts && H.opts.mix; return m == null ? !!T.mix : !!m; }
    /* Werden die Plätze vor der nächsten Runde gemischt? (wie mixSeats, ohne zu mischen) */
    function willMix() { return H.round > 0 && mixOn() && H.players.filter(function (p) { return !p.left; }).length >= 3; }
    /* Welches Spiel der Raum spielt ('karma' | 'durak' | 'naurang' | 'tartib'); ohne Wahl KARMA. */
    function gameId() { return gameOf(H && H.opts && H.opts.game); }
    /* Naurang-Stufe (andere Spiele: 'normal') */
    /* Ein Mitspieler, dessen Gerät nicht alle Spiele kennt (ältere App, ohne hello.games: nur KARMA) */
    function oldDevice(p, game) {
      if (p.bot || p.local || p.left) return false;
      var kn = Array.isArray(p.games) ? p.games : ['karma'];
      if (game) return kn.indexOf(game) < 0;
      return Object.keys(GAMES).some(function (g) { return kn.indexOf(g) < 0; });
    }
    function aiNow() { return aiOf(H && H.opts && H.opts.ai); }
    /* Zug eines Bots (auch für Abwesende): in der Stärke, die der Host gewählt hat. Fehlt bots.js, spielt der einfache Bot. */
    function botMove(g, i) {
      var B = root.KarmaBots;
      return B && typeof B.action === 'function' ? B.action(gameId(), E, g, i, aiNow()) : E.botAction(g, i);
    }
    function levelNow() { return GAMES[gameId()].levels ? levelOf(H && H.opts && H.opts.level) : 'normal'; }
    function maxNow() { return maxOf(gameId(), levelNow()); }
    /* Regelkern passend zum Spiel des Raums einsetzen. Fehlt er (Durak & Co. nicht geladen), zurück zu KARMA. */
    function useGame() {
      var e = engineFor(gameId());
      if (!e && H) {
        var was = gameId();
        H.opts = Object.assign({}, H.opts, { game: 'karma', decks: 'auto' });
        if (GAMES.karma.start.indexOf(H.opts.start) < 0 || H.opts.start === GAMES[was].start[0]) H.opts.start = 'loser';
        if (!(H.opts.turn in { 20: 1, 30: 1, 50: 1 })) delete H.opts.turn;
        H.game = null;
        e = engineFor('karma');
      }
      E = e;
    }
    /* Das Deck für n Spieler: die Wahl des Hosts, wenn sie reicht – sonst das kleinste, das reicht. */
    function decksNow(n) {
      var want = H.opts && H.opts.decks, game = gameId();
      if (game !== 'karma') {
        want = GAMES[game].decks.indexOf(want) > 0 ? want : 'auto';
        /* Naurang rechnet mit der Stufe (weniger Decks als die Automatik, wenn die Karten reichen), Tartib nimmt die Wahl */
        if (typeof E.deckFor === 'function') return E.deckFor(Math.max(2, n), want, levelNow());
        if (game !== 'durak') return typeof want === 'number' ? want : 1;
        return typeof want === 'number' && n * 6 <= want ? want : n <= 6 ? 36 : 52;
      }
      var need = E.decksFor(Math.max(2, n));
      return typeof want === 'number' && want >= need ? want : need;
    }
    /* „Wer fängt an?“ – Wahl des Hosts; ohne (gültige) Wahl die Vorgabe des Spiels (Verlierer, Naurang: reihum). */
    function startOpt() {
      var s = H.opts && H.opts.start, G = GAMES[gameId()];
      return G.start.indexOf(s) >= 0 ? s : G.start[0];
    }
    function seatOfPid(ps, pid) {
      if (!pid) return -1;
      for (var i = 0; i < ps.length; i++) if (ps[i].pid === pid && !ps[i].left) return i;
      return -1;
    }
    /* Startsitz für eine Runde mit der Sitzordnung ps: {seat (-1 = entscheidet der Regelkern), by}.
     *  loser  – der Verlierer der letzten Runde (gemerkt über seine Spieler-ID)
     *  after  – der Sitz nach ihm (in der neuen Sitzordnung)
     *  set    – der Spieler, den der Host gewählt hat
     *  random – ausgelost;  trump (nur Durak) – wer den niedrigsten Trumpf hat
     *  after bei Naurang (rotate) – reihum: der nächste anwesende Spieler nach dem letzten Starter in der Beitritts-
     *          Reihenfolge (nextStarter), egal wo er nach dem Mischen sitzt; rot: true
     * Gibt es keinen Verlierer (erste Runde, Unentschieden, abgebrochen) oder ist der gewählte Spieler weg:
     * Durak geht nach Trumpf, die anderen losen aus. */
    function resolveStart(ps) {
      var how = startOpt(), G = GAMES[gameId()], i;
      if (how === 'set') {
        i = seatOfPid(ps, H.opts && H.opts.startPid);
        if (i >= 0) return { seat: i, by: 'set' };
      } else if (how === 'after' && G.rotate) {
        i = nextStarter(ps);
        if (i >= 0) return { seat: i, by: 'after', rot: true };
        return { seat: -1, by: 'random' };
      } else if (how === 'loser' || how === 'after') {
        i = seatOfPid(ps, H.loserPid);
        if (i >= 0) return { seat: how === 'after' ? (i + 1) % ps.length : i, by: how, loser: i };
      } else return { seat: -1, by: how };
      return { seat: -1, by: G.noLoser || 'random' };
    }
    /* Reihum (Naurang): H.turnOrder = Spieler-IDs in Beitritts-Reihenfolge (Neue hinten, Gegangene fallen heraus, Mischen
     * ändert nichts); H.starterPid = wer die letzte Runde begonnen hat (auch ausgelost). Ist der letzte Starter gegangen,
     * bleibt seine ID in der Folge stehen, bis ein neuer beginnt – dann beginnt der nach ihm Beigetretene. */
    function syncOrder() {
      var here = {}, o = [], i;
      H.players.forEach(function (p) { if (!p.left) here[p.pid] = true; });
      (Array.isArray(H.turnOrder) ? H.turnOrder : []).forEach(function (pid) {
        if ((here[pid] || pid === H.starterPid) && o.indexOf(pid) < 0) o.push(pid);
      });
      for (i = 0; i < H.players.length; i++) if (here[H.players[i].pid] && o.indexOf(H.players[i].pid) < 0) o.push(H.players[i].pid);
      H.turnOrder = o;
      return o;
    }
    function nextStarter(ps) {
      if (!H.starterPid) return -1;
      var o = syncOrder(), k = o.indexOf(H.starterPid);
      if (k < 0) return -1;
      for (var j = 1; j <= o.length; j++) {
        var s = seatOfPid(ps, o[(k + j) % o.length]);
        if (s >= 0) return s;
      }
      return -1;
    }
    /* Zeit pro Zug (Tartib: je Aktion): stellt der Host ein (GAMES[game].turns); ohne Wahl gilt T.turn (Vorgabe 50 s je
     * Zug), je Aktion im selben Verhältnis wie die Vorgaben (Tartib 20 von 50 s). T.turn = 0 schaltet das Limit ganz ab. */
    function turnMs() {
      var sec = H && H.opts && H.opts.turn, G = GAMES[gameId()];
      if (!(T.turn > 0)) return T.turn;
      if (G.turns.indexOf(sec) >= 0) return sec * 1000;
      return Math.round(T.turn * G.turn / 50);
    }
    /* Ein Strich pro Runde, sobald er feststeht: KARMA und Naurang für den Sieger (KARMA schon, während die anderen
     * weiterspielen), Spiele mit Verlierer (Durak, Tartib) für den Verlierer, wenn die Partie vorbei ist (Unentschieden:
     * kein Strich). Sitze und H.players decken sich während einer Partie. */
    function countWin() {
      var g = H.game, G = GAMES[gameId()];
      if (!g) return;
      var seat = G.loser ? (g.phase === 'over' ? g.loser : null) : g.winner;
      if (seat === null || seat === undefined || H.wonRound === (H.round || 0) || !H.players[seat]) return;
      H.wonRound = H.round || 0;
      H.players[seat].wins = (H.players[seat].wins | 0) + 1;
      var pid = H.players[seat].pid;
      if (G.loser) H.durakPid = pid;       // Strafe (Mütze, Teeglas, Drachen) bleibt bis zum nächsten Verlierer
      else if (G.winMark) H.winPid = pid;  // Naurang: Rosette bis zum nächsten Sieger
      if (G.loser || G.winMark) H.history = (H.history || []).concat([pid]).slice(-HISTORY);   // Verlaufsstreifen
    }
    /* ---------- Revanche: alle melden sich bereit, dann Countdown ----------
     * Bots, Spieler, für die ein Bot spielt, Gegangene und gerade Abwesende halten niemanden auf. Beginnen kann der
     * Countdown erst, wenn mindestens ein Mensch bereit ist (sonst startete eine reine Bot-Runde von selbst). */
    function againOf(p) { return !!(p.bot || p.auto || p.idle || p.left || (!p.local && !p.online) || (H.again && H.again[p.pid])); }
    function againAll() {
      var g = H.game;
      if (!g || g.phase !== 'over') return false;
      var any = false;
      for (var i = 0; i < H.players.length; i++) {
        var p = H.players[i];
        if (!againOf(p)) return false;
        if (H.again && H.again[p.pid] && !p.bot) any = true;
      }
      return any;
    }
    /* Anwesende Menschen: kein Bot, kein Bot-Vertreter, nicht gegangen, gerade verbunden (oder dieses Gerät) */
    function humansHere() {
      var n = 0;
      for (var i = 0; i < H.players.length; i++) {
        var p = H.players[i];
        if (!p.bot && !p.auto && !p.idle && !p.left && (p.local || p.online)) n++;
      }
      return n;
    }
    function setAgain(i, on) {
      var p = H.players[i];
      if (!p || !H.game || H.game.phase !== 'over' || p.bot) return false;
      H.again = H.again || {};
      if (on) H.again[p.pid] = true; else delete H.again[p.pid];
      return true;
    }
    /* Sitze, auf die gerade gewartet wird (Zeitlimit, Bots). Durak: oft mehrere (alle Angreifer müssen „fertig“ sagen). */
    function waitSeats(g) {
      if (!g || g.phase !== 'play') return [];
      var s = typeof E.clockSeats === 'function' ? E.clockSeats(g) : [g.turn];
      return Array.isArray(s) ? s.filter(function (x) { return typeof x === 'number' && x >= 0 && x < g.players.length; }) : [];
    }
    function sendState(i) {
      var p = H.players[i];
      if (!p || p.bot || p.local || !tr) return;
      tr.publish('p/' + p.pid, {
        t: 'state', epoch: H.epoch, ver: H.ver, round: H.round || 0, ack: p.ack || 0, seat: i,
        lobby: lobbyInfo(), view: H.game ? E.viewFor(H.game, i) : null, clock: clockMsg(), room: roomInfo()
      });
    }

    /* ---------- Zeitlimit (führt der Host) ----------
     * Zug: T.turn ab jedem neuen Spielstand; läuft die Zeit ab, zieht der Host für jeden Sitz, auf den noch
     * gewartet wird (E.clockSeats – bei KARMA nur der Spieler am Zug), mit E.autoAction.
     * Tauschphase: T.swap ab Rundenbeginn; danach beginnt die Runde, auch wenn nicht alle bereit sind.
     * Sind alle bereit, beginnt sie nach T.start – bis dahin kann jeder „Bereit“ noch zurücknehmen.
     * Die Gäste bekommen mit jedem Stand die Restzeit und rechnen sie auf ihre eigene Uhr um. */
    function clockMsg() {
      if (!clock || !clock.end) return null;
      return { left: Math.max(0, clock.end - Date.now()), total: clock.total, kind: clock.kind };
    }
    function armClock() {
      if (role !== 'host' || !H) return;
      var g = H.game, now = Date.now(), next = null;
      if (g && g.phase === 'swap') {
        var base = 'swap:' + (H.round || 0);
        var swapEnd = clock && clock.base === base ? clock.swapEnd : (T.swap > 0 ? now + T.swap : 0);
        var all = g.holdStart && g.players.every(function (q) { return q.ready; });
        if (all) {
          var goEnd = clock && clock.key === base + ':go' ? clock.end : now + T.start;
          if (swapEnd && swapEnd < goEnd) goEnd = swapEnd;
          next = { key: base + ':go', base: base, swapEnd: swapEnd, end: goEnd, total: T.start, kind: 'start' };
        } else {
          next = { key: base, base: base, swapEnd: swapEnd, end: swapEnd, total: T.swap, kind: 'swap' };
        }
      } else if (againAll()) {
        /* Allein unter Bots (kein anderer anwesender Mensch): niemand muss noch zurücknehmen können – nur ein kurzer
         * Takt, damit der Knopf sichtbar „Los“ sagt, dann gleich die Revanche */
        var ak = 'again:' + (H.round || 0), at = humansHere() > 1 ? T.start : Math.min(T.start, AGAIN_SOLO);
        next = clock && clock.key === ak ? clock : { key: ak, end: now + at, total: at, kind: 'again' };
      } else if (g && g.phase === 'play' && turnMs() > 0 && waitSeats(g).length) {
        /* Naurang führt die Uhr je Zug (turnSeq bleibt zwischen Holen, Ablegen und „Fertig“ gleich), die anderen je
         * Spielstand. Naurang-Fertig-Uhr: Hand komplett, nur noch „Fertig“ möglich → eigene kurze Uhr (T.finish).
         * Tartib-Kurz-Uhr: nach einem Zeitablauf läuft der Rest dieses Zugs mit T.rush je Aktion (rushOn). */
        var fin = g.game === 'naurang' && g.step === 'finish', rush = !fin && rushOn(g);
        var key = 'play:' + (H.round || 0) + ':' + (typeof g.turnSeq === 'number' ? 't' + g.turnSeq : g.seq) + (fin ? ':fin' : rush ? ':rush' : '');
        var ms = fin ? Math.min(T.finish, turnMs()) : rush ? Math.min(T.rush, turnMs()) : turnMs();
        next = clock && clock.key === key ? clock : { key: key, end: now + ms, total: ms, kind: fin || rush ? 'rush' : 'turn' };
      }
      clock = next;
      if (clockTimer) { clearTimeout(clockTimer); clockTimer = null; }
      if (clock && clock.end) clockTimer = setTimeout(onClock, Math.max(0, clock.end - now));
    }
    function onClock() {
      clockTimer = null;
      if (role !== 'host' || !H || !H.game || !clock || !clock.end) return;
      if (Date.now() < clock.end) return armClock();
      var g = H.game;
      if (clock.kind === 'again') {
        clock = null;
        if (againAll()) session.lobby({ op: 'rematch' });
        return;
      }
      if (g.phase === 'swap') {
        if (E.startPlay(g, clock.kind !== 'start').ok) return bump();
      } else if (g.phase === 'play') {
        var seats = waitSeats(g), moved = false;
        for (var k = 0; k < seats.length && g.phase === 'play'; k++) {
          var a = E.autoAction(g, seats[k]), tk = turnKey(g), tn = g.game === 'tartib' ? ttTurn(g) : 0;
          if (a && E.applyAction(g, seats[k], a).ok) {
            g.ev.auto = true; moved = true; noteTimeout(seats[k], tk);
            if (tn) H.rush = { seat: seats[k], turn: tn };   // Tartib: Rest dieses Zugs mit Kurz-Uhr
          }
        }
        if (moved) return bump();
      }
      clock.end = 0;   // nichts zu tun: nicht in einer Schleife weiter feuern
    }
    /* ---------- Emoji-Reaktionen (DESIGN.md 7) ----------
     * Laufen außerhalb von Stand und seq: Gast → Host {t:'emo', k, to}, keine Bestätigung, kein erneutes Senden. Der
     * Host lässt je Spieler höchstens EMO_BURST auf einmal durch, dann eine je T.emo (Token-Eimer), und schickt sie
     * als {t:'emo', from, k, to} an alle anderen. Der Absender zeigt seine Reaktion sofort selbst. */
    var emoB = {};
    function emoTake(key) {
      var now = Date.now(), b = emoB[key];
      if (!b) b = emoB[key] = { n: EMO_BURST, at: now };
      b.n = Math.min(EMO_BURST, b.n + Math.max(0, now - b.at) / T.emo);
      b.at = now;
      if (b.n < 1) return false;
      b.n -= 1;
      return true;
    }
    /* Nur bekannte Form: k 0..5, to ein anderer Sitz oder -1 */
    function emoClean(k, to, from, n) {
      if (typeof k !== 'number' || k % 1 !== 0 || k < 0 || k >= EMOJI.length) return null;
      if (typeof to !== 'number' || to % 1 !== 0 || to < 0 || to >= n || to === from) to = -1;
      return { from: from, k: k, to: to };
    }
    function hostEmo(e) {
      if (!H) return;
      for (var j = 0; j < H.players.length; j++) {
        var q = H.players[j];
        if (j === e.from || q.bot || q.local || q.left || !tr) continue;
        tr.publish('p/' + q.pid, { t: 'emo', from: e.from, k: e.k, to: e.to });
      }
      if (e.from !== 0) { try { onEmo(e); } catch (err) { if (typeof console !== 'undefined') console.error(err); } }
    }
    /* Bots reagieren auch, selten (Durak: 30 % Lachen über den Durak, 15 % Klatschen nach eigenem Bito) */
    function botReact() {
      var g = H && H.game, ev = g && g.ev;
      if (role !== 'host' || !ev || typeof ev.seq !== 'number') return;
      var key = (H.round || 0) + ':' + ev.seq;
      if (H.emoKey === key) return;
      H.emoKey = key;
      var bots = [], plan = [], R = api.emoRandom, i, late = 0;
      for (i = 0; i < H.players.length; i++) if (H.players[i].bot) bots.push(i);
      if (!bots.length) return;
      function other(not) { var c = bots.filter(function (b) { return b !== not; }); return c.length ? c[Math.floor(R() * c.length) % c.length] : -1; }
      var over = g.phase === 'over' && !g.draw && typeof g.loser === 'number' && g.loser >= 0, n = H.players.length;
      function isBot(i) { return !!(H.players[i] && H.players[i].bot); }
      if (gameId() === 'naurang') {
        /* Sieg: 30 % je Bot Klatschen für den Sieger (höchstens zwei); nimmt jemand die Karte, die ein Bot gerade
         * abgelegt hat (der Platz vor ihm), 15 % Schreck */
        var won = g.phase === 'over' && typeof g.winner === 'number' && g.winner >= 0;
        if (won) bots.forEach(function (b) { if (b !== g.winner && plan.length < 2 && R() < 0.3) plan.push({ from: b, k: 1, to: g.winner }); });
        /* Das Klatschen kommt erst, wenn der Stempel „NAURANG“ gesessen hat (Reihen ≈ 0,9 s + Stempel), sonst landete es
         * auf den Buchstaben (DESIGN.md 12.10) */
        if (won) late = Math.round(T.botEmo * 1.5);
        else if (ev.t === 'take') { i = (ev.seat + n - 1) % n; if (i !== ev.seat && isBot(i) && R() < 0.15) plan.push({ from: i, k: 3, to: ev.seat }); }
        /* Stapel umgedreht: 15 % ein Bot (nicht der Zieher) seufzt mit der Schildkröte über sich; Hand komplett bei einem
         * Menschen (Fertig-Uhr läuft): 25 % ein Bot Schreck auf ihn (bei Bots drückt „Fertig“ gleich, das Ende folgt) */
        else if (ev.t === 'draw' && ev.flip && R() < 0.15) { i = other(ev.seat); if (i >= 0) plan.push({ from: i, k: 4, to: -1 }); }
        else if (ev.t === 'discard' && ev.complete && !isBot(ev.seat) && R() < 0.25) { i = other(ev.seat); if (i >= 0) plan.push({ from: i, k: 3, to: ev.seat }); }
      } else if (gameId() === 'tartib') {
        /* Letzter: 30 % je Bot Lachen über ihn (höchstens zwei); bekommt ein Bot im selben Zug die dritte Karte
         * aufgeladen, 20 % Schreck auf den Lader; geht jemand raus, 20 % Klatschen eines anderen Bots; legt jemand die
         * 8. Karte einer Kette, 15 % Feuer eines anderen Bots (N5T) */
        if (over) bots.forEach(function (b) { if (b !== g.loser && plan.length < 2 && R() < 0.3) plan.push({ from: b, k: 0, to: g.loser }); });
        else if (H.loaded >= 0 && isBot(H.loaded) && R() < 0.2) plan.push({ from: H.loaded, k: 3, to: ev.seat });
        else if (ev.t === 'out' && R() < 0.2) { i = other(ev.seat); if (i >= 0) plan.push({ from: i, k: 1, to: ev.seat }); }
        else if (H.laid && H.chain === 8 && R() < 0.15) { i = other(ev.seat); if (i >= 0) plan.push({ from: i, k: 2, to: ev.seat }); }
      } else if (gameId() === 'durak') {
        if (over) bots.forEach(function (b) { if (b !== g.loser && plan.length < 2 && R() < 0.3) plan.push({ from: b, k: 0, to: g.loser }); });
        else if (ev.t === 'bita' && H.players[ev.def] && H.players[ev.def].bot && R() < 0.15) plan.push({ from: ev.def, k: 1, to: -1 });
        else if (ev.t === 'took' && (ev.n | 0) >= 6 && R() < 0.2) { i = other(ev.def); if (i >= 0) plan.push({ from: i, k: 0, to: ev.def }); }
      } else {
        if (over && R() < 0.25) { i = other(g.loser); if (i >= 0) plan.push({ from: i, k: 0, to: g.loser }); }
        else if (ev.t === 'pickup' && (ev.n | 0) >= 5 && R() < 0.25) { i = other(ev.seat); if (i >= 0) plan.push({ from: i, k: 0, to: ev.seat }); }
      }
      plan.forEach(function (e, j) {
        var pid = H.players[e.from].pid;
        setTimeout(function () {
          if (role !== 'host' || !H || !H.players[e.from] || H.players[e.from].pid !== pid) return;
          if (emoTake(pid)) hostEmo(emoClean(e.k, e.to, e.from, H.players.length));
        }, Math.round(T.botEmo * (1 + 0.5 * R())) + late + j * 450);
      });
    }
    function deny(pid, why, more) { if (tr) tr.publish('p/' + pid, Object.assign({ t: 'deny', why: why }, more || {})); }
    /* Tartib: Kettenglieder des Spielers am Zug zählen (für den Bot-Takt, DESIGN.md 13.6) und Karten, die er in diesem
     * Zug bei einem Gegner abgeladen hat (H.loaded = Sitz, der gerade die dritte bekommen hat, sonst -1; H.laid: dieses
     * Ereignis hat eine Karte gelegt). */
    var LAY = { up: 1, place: 1 };
    function countChain(g) {
      var ev = g && g.ev;
      H.loaded = -1;
      H.laid = false;
      if (gameId() !== 'tartib' || !ev || ev.seq === H.chainSeq) return;
      H.chainSeq = ev.seq;
      if (ev.t === 'deal' || ev.seat !== H.chainSeat) { H.chainSeat = ev.seat; H.chain = 0; H.loads = {}; }
      var act = ev.t === 'out' || ev.t === 'over' ? ev.act : ev.t;
      var laid = LAY[act] || (act === 'flip' && ev.to != null);
      if (laid) {
        H.laid = true;
        H.chain = (H.chain | 0) + 1;
        if (typeof ev.to === 'number') {
          H.loads = H.loads || {};
          H.loads[ev.to] = (H.loads[ev.to] | 0) + 1;
          if (H.loads[ev.to] === 3) H.loaded = ev.to;
        }
      }
    }
    function bump() {
      H.ver++;
      syncOrder();
      if (H.game) countChain(H.game);
      if (H.game && (H.game.game === 'tartib' || H.game.game === 'karma') && H.game.phase === 'play') ttTurn(H.game);
      countWin();
      armClock();
      save();
      for (var i = 0; i < H.players.length; i++) sendState(i);
      if (dir && JSON.stringify(dirEntry()) !== dirLast) dirSendSoon();
      emit();
      driveBots();
      botReact();
    }
    /* idle zählt nur in Spielen, die es kennen (IDLE_GAMES) – nur dort gibt es Band und Roboter, um es zu sehen und zu beenden */
    function isAuto(i) { var p = H.players[i]; return !!(p && (p.bot || p.auto || (p.idle && IDLE_GAMES[gameId()]))); }
    /* ---------- Abwesend (DESIGN.md 13.3 „Abwesend“ 2–5, 11.8 f) ----------
     * Naurang: Hatte derselbe Spieler in zwei Zügen in Folge einen Zeitablauf, setzt der Host p.idle – ab dann spielt
     * ein Bot für ihn (isAuto). p.idle endet nur mit einer eigenen Spielaktion oder mit {t:'idle', on:false} (Tipp auf
     * das Band „Du warst weg“) – nicht mit ping/hello und nicht mit der Runde. Ein eigener Zug ohne Zeitablauf (jede
     * eigene Spielaktion) setzt den Zähler auf 0. p.auto (selbst gewählt bzw. bei Gegangenen) bleibt davon getrennt.
     * Tartib (N6) dasselbe je Zug – ein Zug sind dort viele Aktionen mit eigener Uhr (seq) – plus Kurz-Uhr: Nach dem
     * ersten Zeitablauf eines Zugs läuft dessen Rest mit T.rush je Aktion (H.rush = {seat, turn}), bis der Spieler
     * selbst eine Aktion schickt (noteOwn) oder das Band antippt (setIdle). Ein neuer Zug beginnt ohne Kurz-Uhr.
     * KARMA: ein Zug wie bei Tartib (ttTurn – nach dem Aufdecken bleibt der Spieler am Zug, das zählt einmal), ohne
     * Kurz-Uhr. In der Tauschphase macht der Bot einen Abwesenden gleich bereit (driveBots).
     * Durak: ein Zug = ein Durchgang (g.bouts) – mehrere Zeitabläufe im selben Durchgang (eröffnen, dann „fertig“)
     * zählen einmal; abwesend erst nach Zeitabläufen in zwei Durchgängen ohne eigene Aktion dazwischen. */
    var IDLE_GAMES = { karma: true, durak: true, naurang: true, tartib: true };
    /* Tartib und KARMA kennen kein turnSeq: Der Host zählt die Züge selbst mit (ein neuer Zug = ein anderer Sitz am
     * Zug oder eine neue Runde). Wird bei jedem Stand (bump) und vor jedem Zeitablauf gefragt. */
    function ttTurn(g) {
      var r = H.round || 0;
      if (!H.ttT || H.ttR !== r || H.ttS !== g.turn) { H.ttT = (H.ttT | 0) + 1; H.ttR = r; H.ttS = g.turn; }
      return H.ttT;
    }
    function rushOn(g) { return g.game === 'tartib' && !!H.rush && H.rush.seat === g.turn && H.rush.turn === ttTurn(g); }
    function turnKey(g) {
      return (H.round || 0) + ':' + (g.game === 'tartib' || g.game === 'karma' ? 'z' + ttTurn(g) : g.game === 'durak' ? 'b' + (g.bouts | 0)
        : typeof g.turnSeq === 'number' ? g.turnSeq : g.seq);
    }
    function noteTimeout(i, key) {
      var p = H.players[i];
      if (!p || p.bot || p.auto || !IDLE_GAMES[gameId()] || p.toKey === key) return;
      p.toKey = key;
      p.toN = (p.toN | 0) + 1;
      if (p.toN >= 2) p.idle = true;
    }
    function noteOwn(i, a) {
      var p = H.players[i];
      /* Das selbsttätige „Fertig“ der Spielhilfe (Durak, a.auto) ist kein Lebenszeichen. Jedes Tippen auf „Revanche“
       * ist eines – auch das Abwählen: Ein Abwesender gilt schon als bereit (againOf), sein erster Tipp sendet on:false */
      if (!p || !a || a.auto) return;
      p.toN = 0;
      p.toKey = null;   // Tartib: läuft der Rest dieses Zugs danach doch ab, zählt der Zug wieder als einer mit Zeitablauf
      p.idle = false;
      if (H.rush && H.rush.seat === i) H.rush = null;
    }
    function setIdle(i, on) {
      var p = H.players[i];
      if (!p || p.bot || on) return false;   // abwesend setzt nur der Host selbst (Zeitabläufe)
      p.toN = 0;
      p.toKey = null;
      p.idle = false;
      if (H.rush && H.rush.seat === i) H.rush = null;
      return true;
    }
    function driveBots() {
      if (!H || !H.game) return;
      var g = H.game;
      if (g.phase === 'swap') {
        var changed = false;
        for (var i = 0; i < g.players.length; i++) {
          if (isAuto(i) && !g.players[i].ready) {
            var a = botMove(g, i);
            if (a && E.applyAction(g, i, a).ok) changed = true;
          }
        }
        if (changed) bump();
        return;
      }
      // Ein Bot-Zug nach dem anderen: der erste Bot unter den Sitzen, auf die gewartet wird; nach seinem Zug
      // (bump) geht es von vorn los – so kommen bei Durak nacheinander alle Bots dran, die noch etwas tun müssen.
      if (g.phase === 'play' && !botTimer && waitSeats(g).some(isAuto)) {
        botTimer = setTimeout(function () {
          botTimer = null;
          if (!H || !H.game || H.game.phase !== 'play') return;
          var seats = waitSeats(H.game);
          for (var k = 0; k < seats.length; k++) {
            if (!isAuto(seats[k])) continue;
            var act = botMove(H.game, seats[k]);
            if (act && E.applyAction(H.game, seats[k], act).ok) return bump();
          }
        }, botDelay(gameId(), g.ev, H.chain));
      }
    }
    /* Der Verlierer der letzten Runde (KARMA: wer übrig bleibt, Durak: der Durak) – für „Wer fängt an?“.
     * Gemerkt wird er über seine Spieler-ID, weil sich die Sitze ändern können (Mischen, jemand ist gegangen). */
    function rememberLoser() {
      var g = H.game;
      H.loserPid = null;
      if (g && g.phase === 'over' && typeof g.loser === 'number' && H.players[g.loser]) H.loserPid = H.players[g.loser].pid;
    }
    /* Nach jeder gespielten Runde werden die Plätze neu gemischt (abschaltbar). Die Strichliste hängt am
     * Spieler, nicht am Platz. true, wenn sich die Reihenfolge geändert hat. */
    function mixSeats() {
      if (!(H.round > 0) || !mixOn() || H.players.length < 3) return false;
      var by = {}, ids = H.players.map(function (p, i) { by[i] = p; return i; });
      var order = mixOrder(ids, api.random);
      var same = order.every(function (x, i) { return x === i; });
      if (!same) H.players = order.map(function (i) { return by[i]; });
      return !same;
    }
    function newGame() {
      dropLeft();
      syncOrder();   // Beitritts-Reihenfolge festhalten, bevor gemischt wird (reihum folgt Spielern, nicht Sitzen)
      var mixed = mixSeats();
      var game = gameId(), G = GAMES[game], ps = H.players, st = resolveStart(ps), opts;
      if (game === 'durak') {
        opts = { deck: decksNow(ps.length), startBy: st.by };   // ohne startSeat entscheidet der Regelkern (Trumpf bzw. Los)
      } else {
        opts = { decks: decksNow(ps.length) };
        if (G.levels) opts.level = levelNow();
        if (st.seat >= 0) opts.startBy = st.by;                 // sonst lost der Regelkern aus
      }
      if (st.seat >= 0) {
        // Durak und Tartib rechnen bei 'after' selbst einen Sitz weiter: dort kommt der Sitz des Verlierers mit.
        // Naurang reihum: der Starter steht schon fest (nextStarter) und geht als 'set' an den Regelkern.
        opts.startSeat = st.by === 'after' && G.after1 ? st.loser : st.seat;
        if (st.rot) opts.startBy = 'set';
      }
      H.loserPid = null;
      H.round = (H.round || 0) + 1;   // Aktionen tragen die Rundennummer: Nachzügler aus einer alten Runde zählen nicht
      if (T.start > 0 && G.swap) opts.holdStart = true;   // alle bereit → kurzer Countdown, erst dann beginnt die Runde (siehe armClock)
      if (mixed) opts.mixed = true;
      var g = E.createGame(ps.map(function (q) { return { name: q.name, bot: !!q.bot }; }), opts);
      if (g && typeof g.startSeat === 'number' && ps[g.startSeat]) H.starterPid = ps[g.startSeat].pid;   // für reihum
      H.chain = 0; H.chainSeat = -1; H.chainSeq = 0; H.loads = {}; H.rush = null;
      return g;
    }
    function removePlayer(i) { H.players.splice(i, 1); }
    /* Neue Runde erlaubt? Wenn die Partie vorbei ist – bei KARMA schon, sobald der Sieger feststeht. */
    function rematchOk(g) { return g.phase === 'over' || (!!GAMES[gameId()].early && g.winner !== null && g.winner !== undefined); }
    /* Spieler, die mitten in der Partie gegangen sind, vor der nächsten Runde entfernen. */
    function dropLeft() {
      H.players = H.players.filter(function (p) { return !p.left; });
    }
    function hostOnMsg(ch, m) {
      if (!H || ch !== 'h' || !m || typeof m.pid !== 'string' || !m.pid) return;
      var i = -1;
      for (var k = 0; k < H.players.length; k++) if (H.players[k].pid === m.pid && !H.players[k].bot && !H.players[k].local) i = k;
      var now = Date.now();
      if (i < 0) {
        if (m.t === 'bye') return;
        if (H.kicked && H.kicked.indexOf(m.pid) >= 0) return deny(m.pid, 'kicked');
        if (m.t !== 'hello' || m.pid === 'local' || m.pid.indexOf('bot-') === 0) return deny(m.pid, 'unknown');
        if (H.game) return deny(m.pid, 'running');
        var kn = knownGames(m);
        if (kn.indexOf(gameId()) < 0) return deny(m.pid, 'update');
        if (H.players.length >= maxNow()) return deny(m.pid, 'full', { max: maxNow(), level: levelNow() });
        H.players.push({ pid: m.pid, name: cleanName(m.name), online: true, seen: now, ack: 0, games: kn });
        fixBotNames();
        return bump();
      }
      var p = H.players[i], changed = false;
      if (m.t === 'bye') {
        // In der Lobby verschwindet der Spieler; in einer laufenden Partie spielt ein Bot für ihn zu Ende.
        if (H.game) { p.online = false; p.left = true; p.auto = true; } else removePlayer(i);
        return bump();
      }
      if (p.left) return deny(m.pid, 'unknown');
      p.seen = now;
      if (!p.online) { p.online = true; changed = true; }
      if (m.t === 'emo') {
        var e = emoTake(p.pid) ? emoClean(m.k, m.to, i, H.players.length) : null;
        if (e) hostEmo(e);
        if (changed) bump();
        return;
      }
      if (p.auto) { p.auto = false; changed = true; }
      // Welche Spiele das Gerät kennt, steht in hello und (seit Naurang/Tartib) in jedem ping: so wird ein Gast, dessen
      // gespeicherter Eintrag nach einem Fortsetzen des Hosts keine Liste hat, ohne neues hello wieder als aktuell erkannt.
      if ((m.t === 'hello' || m.t === 'ping') && Array.isArray(m.games)) {
        var kg = knownGames(m);
        if (String(kg) !== String(p.games)) { p.games = kg; changed = true; }
      }
      if (m.t === 'hello') {
        if (!H.game && m.name != null && cleanName(m.name) !== p.name) { p.name = cleanName(m.name); fixBotNames(); changed = true; }
        if (changed) bump(); else sendState(i);
        return;
      }
      if (m.t === 'ping') {
        if (changed) return bump();
        if (m.ver !== H.ver || m.epoch !== H.epoch) sendState(i);
        else tr.publish('p/' + p.pid, { t: 'pong', ver: H.ver });
        return;
      }
      if (m.t === 'act') {
        var n = typeof m.n === 'number' ? m.n | 0 : 0;
        if (n === (p.ack || 0) + 1) {
          p.ack = n;
          var stale = typeof m.r === 'number' && m.r !== (H.round || 0);
          var r = !H.game || stale ? { ok: false } : m.a && m.a.t === 'again' ? { ok: setAgain(i, !!m.a.on) }
            : m.a && m.a.t === 'idle' ? { ok: setIdle(i, !!m.a.on) } : E.applyAction(H.game, i, m.a);
          if (r.ok && m.a.t !== 'idle') noteOwn(i, m.a);
          if (r.ok || changed) return bump();
          save();
          return sendState(i);
        }
        if (changed) return bump();
        return sendState(i);   // Duplikat oder Lücke: Stand erneut schicken
      }
      if (changed) bump();
    }
    function hostTick() {
      if (!H) return;
      var now = Date.now(), changed = false;
      H.players.forEach(function (p) {
        if (p.bot || p.local) return;
        if (p.online && now - (p.seen || 0) > T.playerDead) { p.online = false; changed = true; }
      });
      // Falls der Zeitgeber des Zeitlimits verschluckt wurde (Seite war im Hintergrund): hier nachholen.
      if (clock && clock.end && now >= clock.end) onClock();
      if (changed) bump();
    }
    /* Am Tisch und in der Lobby steht ein Bot ohne „Bot “ („Ben“). Heißt schon jemand so, nimmt der Bot einen
     * anderen Namen – sonst stünde dort „Ben greift Ben an“. */
    function shortName(n) { return String(n || '').replace(/^Bot /, '').toLowerCase(); }
    function botNameFree(name, skip) {
      var sn = shortName(name);
      for (var k = 0; k < H.players.length; k++) {
        if (k !== skip && (H.players[k].name === name || shortName(H.players[k].name) === sn)) return false;
      }
      return true;
    }
    function nextBotName(skip) {
      for (var i = 0; i < BOT_NAMES.length; i++) if (botNameFree(BOT_NAMES[i], skip)) return BOT_NAMES[i];
      return 'Bot ' + randId(3);
    }
    /* Kommt in der Lobby ein Mensch mit dem Namen eines Bots dazu (oder benennt sich so), heißt der Bot um. */
    function fixBotNames() {
      if (!H || H.game) return;
      H.players.forEach(function (p, i) { if (p.bot && !botNameFree(p.name, i)) p.name = nextBotName(i); });
    }
    function startHost() {
      role = 'host';
      useGame();
      openTransport(H.code, 'h', hostOnMsg);
      dirOpen();
      armClock();
      save();
      emit();
      driveBots();
    }

    /* Raum eröffnen. Der Host sitzt auf Platz 0. */
    session.host = function (name) {
      session.leave(true);
      H = {
        code: randId(5, CODE_ALPHA), epoch: randId(8), ver: 1,
        players: [{ pid: 'local', local: true, name: cleanName(name) }],
        kicked: [], game: null
      };
      startHost();
      return H.code;
    };

    /* Host-Befehle:
     *  {op:'addBot'}  {op:'kick', seat}            nur in der Lobby
     *  {op:'start'}                                Partie starten (2 bis room.max Spieler; wer beginnt, regelt room.start)
     *  {op:'rematch'}                              neue Runde, sobald die Partie vorbei ist (KARMA: schon sobald es einen Sieger gibt)
     *  {op:'toLobby'}                              Partie abbrechen / zurück in die Lobby
     *  {op:'auto', seat, on}                       Bot übernimmt für einen abwesenden Spieler
     *  {op:'design', table, cards}                 Tisch- und Karten-Design für alle (jederzeit; fehlt ein Wert, bleibt er).
     *                                              Nur Designs des Spiels im Raum (DESIGNS[game]). Beim Spielwechsel gilt das
     *                                              zuletzt für dieses Spiel gewählte Design, sonst seine Vorgabe.
     *  {op:'opts', decks, mix, turn}               Spiel-Einstellungen (jederzeit; fehlt ein Wert, bleibt er): decks (Durak 'auto'|36|52,
     *                                              sonst 'auto'|1|1.5|2) und mix (Plätze mischen) gelten ab der nächsten Runde, turn
     *                                              (GAMES[game].turns: 20|30|50 s je Zug, Tartib 10|20|30 s je Aktion) ab dem nächsten Zug
     *  {op:'opts', ai}                             Stärke der Bots 'schwach'|'mittel'|'stark' (jederzeit, gilt ab dem nächsten Bot-Zug,
     *                                              auch für Bots, die für Abwesende spielen)
     *  {op:'opts', level}                          Naurang-Stufe 'normal'|'schwer'|'sehr' – nur in der Lobby; abgelehnt, wenn schon mehr
     *                                              Spieler im Raum sind, als die Stufe erlaubt (7/6/5). Die Grenze gilt dann für Beitritt,
     *                                              Bots, Aushang und Start.
     *  {op:'opts', game}                           Spiel wechseln: 'karma'|'durak'|'naurang'|'tartib' – nur in der Lobby und nur, wenn die
     *                                              Spielerzahl passt (Durak/Tartib höchstens 8, Naurang 7). Setzt die Strichliste zurück und
     *                                              die Deck-Wahl auf 'auto'; „Wer fängt an?“ war die Vorgabe des alten Spiels → Vorgabe des
     *                                              neuen; die Zugzeit bleibt nur zwischen Spielen mit derselben Uhr-Art.
     *  {op:'opts', start, startSeat}               „Wer fängt an?“ (ab der nächsten Runde): 'loser' (Vorgabe), 'after' (Sitz nach dem
     *                                              Verlierer), 'random', 'set' (mit startSeat = Sitz des gewählten Spielers) und bei
     *                                              Durak 'trump'. Ohne Verlierer: KARMA lost aus, Durak nach Trumpf.
     *                                              startSeat allein (ohne start) wählt einen anderen Spieler und heißt 'set'; startSeat
     *                                              zusammen mit einer anderen Wahl als 'set' wird abgelehnt. Statt startSeat geht auch
     *                                              startPid (Host-interne Spieler-ID); im Raum steht immer nur room.startSeat.
     * Ein ungültiger Wert lehnt den ganzen Befehl ab (false), es ändert sich dann nichts.
     */
    session.lobby = function (op) {
      if (role !== 'host' || !H || !op) return false;
      var seat = op.seat | 0, p = H.players[seat];
      switch (op.op) {
        case 'addBot':
          if (H.game || H.players.length >= maxNow()) return false;
          H.players.push({ pid: 'bot-' + randId(6), name: nextBotName(), bot: true });
          break;
        case 'kick':
          if (H.game || seat <= 0 || !p) return false;
          removePlayer(seat);
          if (!p.bot) {
            H.kicked = (H.kicked || []).concat([p.pid]).slice(-12);
            deny(p.pid, 'kicked');
          }
          break;
        case 'start':
        case 'rematch':
          if (op.op === 'start' && H.game) return false;
          if (op.op === 'rematch' && !(H.game && rematchOk(H.game))) return false;
          if (H.players.filter(function (q) { return !q.left; }).length > maxNow()) return false;   // Naurang: Grenze der Stufe
          if (H.players.filter(function (q) { return !q.left; }).length < 2) {
            if (op.op === 'start' || !H.game) return false;
            rememberLoser();
            H.game = null;                // zu wenige übrig: zurück in die Lobby
          } else {
            if (op.op === 'rematch') rememberLoser();
            H.game = newGame();
          }
          dropLeft();
          H.players.forEach(function (q) { q.auto = false; });
          H.again = {};
          break;
        case 'toLobby':
          if (!H.game) return false;
          rememberLoser();
          H.game = null;
          dropLeft();
          H.players.forEach(function (q) { q.auto = false; });
          H.again = {};
          break;
        case 'auto':
          if (!H.game || !p || p.bot || p.local || p.left) return false;
          if (op.on && p.online) return false;   // nur für abwesende Spieler
          p.auto = !!op.on;
          break;
        case 'design':
          var cd = roomInfo();
          var nt = op.table == null ? cd.table : op.table, nc = op.cards == null ? cd.cards : op.cards;
          var DG = DESIGNS[cd.game];                                        // nur Designs des Spiels im Raum
          if (DG.table.indexOf(nt) < 0 || DG.cards.indexOf(nc) < 0) return false;
          if (nt === cd.table && nc === cd.cards) return true;
          H.design = { table: nt, cards: nc };
          break;
        case 'opts':
          var o = H.opts || {}, cur = gameId(), np = H.players.length;
          var no = { game: cur, decks: GAMES[cur].decks.indexOf(o.decks) >= 0 ? o.decks : 'auto', mix: o.mix, turn: o.turn,
            start: startOpt(), startPid: o.startPid || null, level: levelOf(o.level), ai: aiOf(o.ai) };
          var switched = op.game != null && op.game !== cur;
          if (switched) {
            if (!Object.prototype.hasOwnProperty.call(GAMES, op.game)) return false;
            if (H.game || !engineFor(op.game)) return false;              // nur in der Lobby, und der Regelkern muss da sein
            if (np > GAMES[op.game].max) return false;                     // zu viele Spieler für dieses Spiel
            if (H.players.some(function (p) { return oldDevice(p, op.game); })) return false;   // ein Gerät kennt das Spiel nicht
            var GO = GAMES[cur], GN = GAMES[op.game];
            no.game = op.game; no.decks = 'auto';
            /* Vorgabe des alten Spiels (oder unbekannt im neuen) → Vorgabe des neuen; eine andere Wahl wird mitgenommen */
            if (no.start === GO.start[0] || GN.start.indexOf(no.start) < 0) no.start = GN.start[0];
            /* Zugzeit bleibt nur bei gleicher Uhr-Art (je Zug ↔ je Zug); von und zu Tartib gilt die Vorgabe */
            if (!!GO.perAction !== !!GN.perAction || GN.turns.indexOf(no.turn) < 0) delete no.turn;
            /* Naurang: erlaubt die gespeicherte Stufe so viele Spieler nicht, gilt wieder Normal */
            if (GN.levels && maxOf(op.game, no.level) < np) no.level = 'normal';
          }
          var G = GAMES[no.game];
          if (op.decks != null) { if (G.decks.indexOf(op.decks) < 0) return false; no.decks = op.decks; }
          if (op.mix != null) no.mix = !!op.mix;
          if (op.ai != null) { if (AI_LEVELS.indexOf(op.ai) < 0) return false; no.ai = op.ai; }
          if (op.turn != null) { if (G.turns.indexOf(op.turn) < 0) return false; no.turn = op.turn; }
          if (op.level != null) {
            /* Stufe (nur Naurang, nur in der Lobby): nicht, wenn schon mehr Spieler da sind, als sie erlaubt */
            if (!G.levels || H.game || LEVELS.indexOf(op.level) < 0 || maxOf(no.game, op.level) < np) return false;
            no.level = op.level;
          }
          /* Ein gewählter Spieler (startSeat bzw. startPid) ohne start heißt „der fängt an“, also 'set'. Mit einer anderen
           * Wahl als 'set' widerspricht er sich: abgelehnt, statt still nichts zu tun. startPid ist nur die Host-interne
           * Spieler-ID (ein Ersatz für startSeat); über das Netz geht nur der Sitz, denn die ID weist Gäste beim Host aus. */
          var picked = op.startSeat != null || op.startPid != null;
          var want = op.start != null ? op.start : picked ? 'set' : null;
          if (want != null) {
            if (G.start.indexOf(want) < 0) return false;
            if (want === 'set') {
              var ss = op.startSeat;
              if (ss != null && (typeof ss !== 'number' || ss % 1 !== 0 || !H.players[ss] || H.players[ss].left)) return false;
              if (op.startPid != null) {
                var ps = seatOfPid(H.players, op.startPid);
                if (ps < 0 || (ss != null && ss !== ps)) return false;   // unbekannt, gegangen oder passt nicht zum Sitz
                ss = ps;
              }
              if (ss != null) no.startPid = H.players[ss].pid;
              else if (seatOfPid(H.players, no.startPid) < 0) return false;   // ohne Sitz: der bisher gewählte Spieler muss noch da sein
            } else if (picked) return false;
            no.start = want;
          }
          if (no.start !== 'set') no.startPid = null;
          H.opts = no;
          if (switched) {
            /* neue Strichliste für das neue Spiel; „abwesend“ aus dem alten Spiel gilt im neuen nicht – jeder
             * beginnt die erste Partie selbst */
            H.players.forEach(function (q) { q.wins = 0; q.idle = false; q.toN = 0; q.toKey = null; });
            H.rush = null;
            H.loserPid = null;                                  // ein Verlierer aus dem anderen Spiel zählt nicht
            H.durakPid = null;
            H.winPid = null;
            H.starterPid = null;                                // reihum beginnt neu (erste Runde ausgelost)
            H.history = [];
            /* Jedes Spiel merkt sich sein Design: beim ersten Wechsel gilt die Vorgabe des neuen Spiels (Durak:
             * Datscha + Lubok), beim Zurückwechseln wieder das zuletzt gewählte. */
            var by = H.designBy && typeof H.designBy === 'object' ? H.designBy : {};
            if (H.design) by[cur] = H.design;
            H.design = by[no.game] || null;
            H.designBy = by;
            useGame();
          }
          break;
        default:
          return false;
      }
      bump();
      return true;
    };

    /* ---------- Mitspieler ---------- */

    function clientSend(m) { if (tr && C) { m.pid = C.pid; tr.publish('h', m); } }
    function clientFail(why, info) {
      var code = C.code, pid = C.pid;
      teardown();
      forget();
      C = { code: code, pid: pid, error: why, errInfo: info || null, pending: [], got: false, seat: -1 };
      emit();
    }
    function clientOnMsg(ch, m) {
      if (!C || C.error && C.error !== 'not-found' || ch !== 'p/' + C.pid || !m) return;
      var wasOnline = C.hostOnline;
      C.hostSeen = Date.now();
      C.hostOnline = true;
      if (m.t === 'deny') {
        if (m.why === 'unknown' && !C.got) return;   // Antwort auf einen alten Ping – hello läuft noch
        var info = m.why === 'full' && typeof m.max === 'number' ? { max: m.max | 0, level: levelOf(m.level) } : null;
        return clientFail(typeof m.why === 'string' && m.why ? m.why : 'unknown', info);
      }
      if (m.t === 'state') {
        if (C.got && C.epoch === m.epoch && m.ver < C.ver) return;
        var fresh = !C.got || C.epoch !== m.epoch || C.ver !== m.ver;
        var before = C.pending.length;
        C.epoch = m.epoch; C.ver = m.ver; C.got = true; C.error = null;
        C.seat = m.seat; C.lobby = m.lobby; C.view = m.view;
        C.room = cleanRoom(m.room);
        C.round = typeof m.round === 'number' ? m.round : 0;
        C.clock = m.clock && typeof m.clock.left === 'number'
          ? { end: Date.now() + m.clock.left, total: m.clock.total, kind: m.clock.kind } : null;
        var ack = typeof m.ack === 'number' ? m.ack | 0 : 0;
        C.pending = C.pending.filter(function (x) { return x.n > ack; });
        if (C.seq < ack) C.seq = ack;
        if (fresh || before !== C.pending.length || !wasOnline) emit();
        return;
      }
      if (m.t === 'emo') {
        var n = C.lobby && C.lobby.players ? C.lobby.players.length : 0;
        var e = typeof m.from === 'number' && m.from % 1 === 0 && m.from >= 0 && m.from < n && m.from !== C.seat ? emoClean(m.k, m.to, m.from, n) : null;
        if (!wasOnline) emit();
        if (e) { try { onEmo(e); } catch (err) { if (typeof console !== 'undefined') console.error(err); } }
        return;
      }
      if (!wasOnline) emit();
    }
    function clientTick() {
      if (!C || !tr || C.error && C.error !== 'not-found') return;
      var now = Date.now(), changed = false;
      if (!C.got) {
        if (now >= C.nextHello) { C.nextHello = now + T.hello; clientSend({ t: 'hello', name: C.name, games: Object.keys(GAMES) }); }
        if (!C.error && now - C.started > T.joinTimeout) { C.error = 'not-found'; changed = true; }
      } else {
        if (now >= C.nextPing) { C.nextPing = now + T.ping; clientSend({ t: 'ping', ver: C.ver, epoch: C.epoch, games: Object.keys(GAMES) }); }
        if (C.pending.length && now >= C.nextResend) {
          C.nextResend = now + T.resend;
          C.pending.forEach(function (x) { clientSend({ t: 'act', n: x.n, r: x.r, a: x.a }); });
        }
        var alive = now - C.hostSeen < T.hostDead;
        if (alive !== C.hostOnline) { C.hostOnline = alive; changed = true; }
      }
      if (changed) emit();
    }
    function startClient(code, name, pid) {
      role = 'client';
      C = {
        code: code, pid: pid || randId(12), name: cleanName(name),
        epoch: null, ver: 0, got: false, seat: -1, lobby: null, view: null, error: null,
        pending: [], seq: 0, started: Date.now(), hostSeen: 0, hostOnline: false,
        nextPing: 0, nextHello: 0, nextResend: 0
      };
      openTransport(code, 'p/' + C.pid, clientOnMsg);
      save();
      emit();
    }

    /* Raum beitreten. Gibt false zurück, wenn der Code nicht 5 Zeichen hat. */
    session.join = function (code, name) {
      code = normalizeCode(code);
      if (code.length !== 5) return false;
      session.leave(true);
      startClient(code, name, null);
      return true;
    };

    /* ---------- gemeinsam ---------- */

    /* Spielaktion für den eigenen Sitz (siehe KarmaEngine.applyAction). Daneben auf demselben Weg (bestätigt, neu gesendet):
     * {t:'again', on} (Revanche bereit) und {t:'idle', on:false} („Du warst weg – tippen zum Weiterspielen“). */
    session.act = function (a) {
      if (role === 'host' && H) {
        if (!H.game) return false;
        var r = a && a.t === 'again' ? { ok: setAgain(0, !!a.on) } : a && a.t === 'idle' ? { ok: setIdle(0, !!a.on) } : E.applyAction(H.game, 0, a);
        if (r.ok && a.t !== 'idle') noteOwn(0, a);
        if (r.ok) bump();
        return r.ok;
      }
      if (role === 'client' && C && C.got) {
        var n = ++C.seq;
        var rd = C.round || 0;
        C.pending.push({ n: n, r: rd, a: a });
        C.nextResend = Date.now() + T.resend;
        clientSend({ t: 'act', n: n, r: rd, a: a });
        emit();
        return true;
      }
      return false;
    };

    /* Emoji-Reaktion senden: k = 0..5 (EMOJI), to = Sitz eines anderen Spielers oder -1 (steigt über dem eigenen Platz
     * auf). false, wenn es gerade nicht geht (kein Raum) oder zu viele auf einmal kamen (Token-Eimer wie beim Host) –
     * dann zeigt die Oberfläche sie auch nicht. */
    session.emo = function (k, to) {
      if (role === 'host' && H) {
        var e = emoClean(k, to, 0, H.players.length);
        if (!e || !emoTake('local')) return false;
        hostEmo(e);
        return true;
      }
      if (role === 'client' && C && C.got && C.seat >= 0) {
        var n = C.lobby && C.lobby.players ? C.lobby.players.length : 0, c = emoClean(k, to, C.seat, n);
        if (!c || !emoTake('me')) return false;
        clientSend({ t: 'emo', k: c.k, to: c.to });
        return true;
      }
      return false;
    };

    /* Gespeicherte Sitzung (nach Neuladen) fortsetzen. true, wenn eine gefunden wurde. */
    session.resume = function () {
      if (!store || role) return false;
      var saved = null;
      try { saved = JSON.parse(store.getItem(STORE_KEY) || 'null'); } catch (e) { saved = null; }
      if (!saved || !saved.at || Date.now() - saved.at > MAX_AGE) { forget(); return false; }
      if (saved.role === 'host' && saved.H && saved.H.code && Array.isArray(saved.H.players)) {
        H = saved.H;
        if (!Array.isArray(H.kicked)) H.kicked = [];
        // Anwesenheit wie gespeichert übernehmen; wer wirklich weg ist, fällt nach T.playerDead heraus.
        H.players.forEach(function (p) { if (!p.bot && !p.local) p.seen = Date.now(); });
        startHost();
        return true;
      }
      if (saved.role === 'client' && saved.code && saved.pid) {
        startClient(saved.code, saved.name, saved.pid);
        return true;
      }
      forget();
      return false;
    };

    /* Raum verlassen (Host: Raum schließen). */
    session.leave = function (silent) {
      if (role === 'client' && C && tr && !C.error) clientSend({ t: 'bye' });
      if (role === 'host' && H && tr) H.players.forEach(function (p) { if (!p.bot && !p.local) deny(p.pid, 'closed'); });
      if (role === 'host' && H) dirClose(true);
      var old = tr;
      if (old) {   // kurz offen lassen, damit der Abschied noch rausgeht
        tr = null; old.onMessage = null; old.onStatus = null;
        setTimeout(function () { try { old.close(); } catch (e) {} }, 300);
      }
      teardown();
      forget();
      role = null; H = null; C = null;
      if (!silent) emit(); else session.snap = idleSnap();
    };

    /* Nach App-Wechsel / Bildschirm an: Verbindung prüfen und sofort neu abgleichen. */
    session.wake = function () {
      if (tr) tr.kick();
      if (dir) { dir.kick(); dirSendSoon(); }
      if (role === 'client' && C) { C.nextPing = 0; C.nextHello = 0; C.nextResend = 0; clientTick(); }
    };

    /* Laufendes Zeitlimit auf der eigenen Uhr: {end (ms), total (ms), kind: 'turn'|'swap'|'start'} oder null. */
    session.clock = function () {
      if (role === 'host') return clock && clock.end ? { end: clock.end, total: clock.total, kind: clock.kind } : null;
      if (role === 'client' && C && C.got) return C.clock || null;
      return null;
    };

    /* Diagnose: Zustand der Relay-Verbindungen (falls der Transport das anbietet). */
    session.debug = function () { return tr && tr._brokers ? tr._brokers() : null; };

    return session;
  }

  var api = {
    createSession: createSession, watchRooms: watchRooms, transports: transports, memBus: memBus, T: T,
    normalizeCode: normalizeCode, cleanName: cleanName, randId: randId,
    CODE_ALPHA: CODE_ALPHA, STORE_KEY: STORE_KEY, DESIGNS: DESIGNS, DESIGN_ALL: DESIGN_ALL,
    MAX_PLAYERS: MAX_PLAYERS, TURN_SECS: TURN_SECS, AI_LEVELS: AI_LEVELS, DECK_OPTS: DECK_OPTS, GAMES: GAMES, DECKS_NOW: DECKS_NOW,
    LEVELS: LEVELS, LEVEL_MAX: LEVEL_MAX, maxOf: maxOf, botDelay: botDelay,
    ENGINES: ENGINES,   // Regelkerne je Spiel überschreiben (Tests); sonst gelten root.KarmaEngine, DurakEngine, NaurangEngine, TartibEngine
    cleanRoom: cleanRoom,
    EMOJI: EMOJI, EMO_BURST: EMO_BURST,
    mixOrder: mixOrder, random: Math.random,   // random: in Tests überschreibbar
    emoRandom: Math.random                     // Zufall der Bot-Reaktionen (eigener, damit er random nicht verschiebt)
  };
  return api;
});
