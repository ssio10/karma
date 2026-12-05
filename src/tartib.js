/* Tartib (Arbeitsname) – Regelkern. Afghanisches Kindheits-Kartenspiel: Farben von 2 bis Ass in der Tischmitte
 * aufbauen, eigene Karten loswerden, Gegnern Karten auflegen. Regeln wie vom Besitzer bestätigt
 * (afghan-spiele/SPIEL1-ERGEBNISSE.md) und wie im Simulator afghan-spiele/sim/tartib.mjs (rule.load 'plus1', ownUp true).
 * Reine Logik ohne DOM/Netzwerk, läuft im Browser und in Node (gleiche Hülle wie durak.js → globalThis.TartibEngine).
 *
 * Karten-IDs wie bei KARMA/Durak: Farbe + Rang, z. B. "H7", "S14" (Ass); zweites Exemplar (1,5 oder 2 Decks) in
 * Kleinbuchstaben ("h7"). Farben: S ♠, H ♥, D ♦, C ♣. Ränge 2..14. Keine Joker (isJoker() ist immer false).
 *
 * Regeln, wie sie hier umgesetzt sind:
 *  - 52 Karten (Automatik: immer 1 Deck). Host-Option decks: 'auto' | 1 | 1.5 | 2. 1,5 Decks wie in den Regeln:
 *    volles Deck + die roten Farben (♥ ♦, je 2 bis Ass) eines zweiten Decks = 78. 2 Decks = 104. 2 bis 8 Spieler.
 *    NICHT wie KARMA (je Rang eine zufällige schwarze und rote Zusatzkarte): Dann gäbe es Zusatzkarten ohne eigene
 *    Reihe ab der 2 (z. B. ein zweites ♠7 ohne zweite ♠2–♠6) – die könnten nie auf den Tisch, Partien hingen fest.
 *  - Alle Karten werden reihum verdeckt ausgeteilt (Karte 0 zuerst, jede neue Karte oben auf den Stapel). Jeder hat
 *    einen verdeckten Stapel (down, oberste = letzte) und einen eigenen offenen Stapel (up, oberste = letzte).
 *    Wer die LETZTE Karte bekommt, fängt an: Es wird so ausgeteilt, dass der Startplatz die letzte Karte bekommt
 *    (Karte i geht an Platz (start − (Kartenzahl − 1 − i)) mod n). Gehen die Karten nicht auf, haben der Startplatz
 *    und die Plätze direkt vor ihm je eine Karte mehr.
 *  - Tischmitte: Stapel je Farbe von 2 bis Ass. Jede 2 eröffnet sofort einen neuen Stapel (bei 2 Decks zwei pro Farbe).
 *    Eine Karte passt auf den Tisch, wenn ein Stapel ihrer Farbe genau eins tiefer oben hat (Stapel mit Ass ist voll).
 *  - Bei Gegnern auflegen: auf die oberste OFFENE Karte eines noch aktiven Gegners, genau eins höher, Farbe egal.
 *    Eine 2 geht nur auf den Tisch. Ein Gegner ohne offene Karte kann nichts bekommen. Auf sich selbst nie.
 *  - Zug in Schritten (s.step):
 *     'own'   Der Spieler darf seine oberste offene Karte spielen ({t:'up', to}) – auch mehrmals, freiwillig, Ziel
 *             frei wählbar (auch bei nur einem Ziel) – oder aufdecken ({t:'flip'}).
 *             Aufgedeckt (oberste verdeckte Karte): kein Ziel → offen auf den eigenen Stapel, Zug vorbei.
 *             Genau ein Ziel → wird automatisch dorthin gelegt (Pflicht), weiter mit 'own'.
 *             Mehrere Ziele → s.step = 'place', s.flip = die Karte.
 *     'place' Der Spieler wählt das Ziel der aufgedeckten Karte ({t:'place', to}), danach wieder 'own'.
 *    Ziele (to): 'T' = Tisch (der Regelkern wählt den passenden Stapel) oder die Sitznummer eines Gegners.
 *  - Verdeckter Stapel leer beim Aufdecken: der eigene offene Stapel wird UNGEMISCHT umgedreht (down = up umgekehrt,
 *    die unterste offene Karte wird also als Nächstes aufgedeckt).
 *  - Wer keine Karten mehr hat (verdeckt und offen leer, keine aufgedeckte Karte offen), ist sofort raus
 *    (finished[] mit Platz 1, 2, …); der Zug geht zum nächsten aktiven Spieler. Bleibt einer übrig: phase 'over',
 *    loser = dieser, winner = erster Ausgeschiedener. Unentschieden gibt es nicht (draw immer false).
 *  - Zeitablauf (autoAction) und Bots (botAction) = 'smart'-Bot des Simulators: passt die eigene offene Karte, wird
 *    sie gespielt, sonst wird aufgedeckt. Ziel: Tisch, wenn das sofort die nächste eigene offene Karte freispielt
 *    oder kein Gegner passt; sonst der Gegner mit den wenigsten Karten (bei Gleichstand der kleinste Platz).
 *
 * Auslegungen (wo die Vorgabe schweigt):
 *  - Startplatz: startBy 'set' / 'loser' → startSeat beginnt; 'after' → (startSeat + 1) % n beginnt (startSeat ist
 *    der Verlierer der Vorrunde, wie bei durak.js); 'random' oder ungültiger/fehlender startSeat → ausgelost
 *    (s.startBy = 'random'). Unbekanntes startBy mit gültigem startSeat gilt als 'set'. s.startSeat ist immer der
 *    Platz, der tatsächlich beginnt (und die letzte Karte bekommen hat).
 *  - Bei 2 Decks und zwei gleich hohen Stapeln einer Farbe kommt die Karte auf den ersten (gleichwertig).
 *  - Aktionen 'up' und 'place' dürfen optional card mitschicken; dann muss es die oberste eigene offene bzw. die
 *    aufgedeckte Karte sein (Schutz gegen veraltete Aktionen nach einem Zeitablauf, keine Regeländerung).
 *  - Das Ereignis heißt beim automatischen Legen forced:true (nicht auto: ev.auto setzt net.js bei Zeitablauf).
 *
 * Hinweise für den Einbau (net.js/app.js):
 *  - 'after' wie bei Durak: net.js newGame muss bei startBy 'after' den Sitz des VERLIERERS als startSeat schicken
 *    (st.loser, wie im durak-Zweig), nicht den schon weitergezählten st.seat des KARMA-Zweigs – sonst beginnt die
 *    Runde zwei Plätze nach dem Verlierer. gameOf() in net.js kennt bisher nur 'durak'/'karma'.
 *  - 1,5 Decks sind hier ♥/♦ eines zweiten Decks (78 Karten), nicht die KARMA-Zusammensetzung (siehe oben).
 *  - Bei ev.t 'out'/'over' steht die zuletzt gespielte Karte in ev.act/card/to – die UI muss sie von dort animieren.
 *    Pflicht-Legen erkennt die UI an ev.forced (ev.auto heißt nur: Zeitablauf).
 *
 * Aktionen (applyAction(s, seat, a) → {ok:true} | {ok:false, err:'kurzer deutscher Grund'}; s bleibt bei Fehler unverändert):
 *  {t:'up', to, card?}   eigene oberste offene Karte nach `to` ('T' oder Sitz)   – nur im Schritt 'own'
 *  {t:'flip'}            oberste verdeckte Karte aufdecken                        – nur im Schritt 'own'
 *  {t:'place', to, card?} aufgedeckte Karte nach `to`                            – nur im Schritt 'place'
 *
 * Ereignisse (s.ev, immer mit seq):
 *  {t:'deal', start, startBy, decks, cards, counts:[Karten je Platz]}                      Rundenbeginn (seq 1)
 *  {t:'up',    seat, card, to}
 *  {t:'flip',  seat, card, to:'T'|Sitz|null, recycle?:true, forced?:true, choose?:[Ziele], end?:true, next?}
 *     to ≠ null: genau ein Ziel, automatisch gelegt (forced:true). choose: mehrere Ziele, Schritt 'place'.
 *     end:true: passt nirgends, Karte liegt offen beim Spieler, next = wer jetzt dran ist.
 *     recycle:true: vorher wurde der eigene offene Stapel umgedreht.
 *  {t:'place', seat, card, to}
 *  Geht der Spieler durch die Aktion raus, beschreibt DASSELBE ev das:
 *  {t:'out',  act:'up'|'flip'|'place', seat, card, to, …(Felder der Aktion), place, next}
 *  {t:'over', act, seat, card, to, …, place, loser, winner}                                 letzte Aktion der Runde
 *
 * Zustand (reines JSON, wird von net.js gespeichert): siehe createGame.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TartibEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SUITS = ['S', 'H', 'D', 'C'];
  var MAX_PLAYERS = 8;
  var DECK_OPTS = ['auto', 1, 1.5, 2];

  function rank(id) { return +id.slice(1); }
  function suit(id) { return id.charAt(0).toUpperCase(); }
  function isJoker() { return false; }
  function isRedJoker() { return false; }
  function isBlackJoker() { return false; }

  /* Deckwahl: 1 | 1.5 | 2 (auch als Text), sonst null. */
  function normDecks(want) {
    if (want === 1 || want === '1') return 1;
    if (want === 1.5 || want === '1.5') return 1.5;
    if (want === 2 || want === '2') return 2;
    return null;
  }
  /* Jede Deckgröße trägt alle Spielerzahlen (2–8). */
  function maxPlayers() { return MAX_PLAYERS; }
  function decksFor() { return 1; }
  function deckFor(n, want) { return normDecks(want) || 1; }
  function fullDeck() {
    var d = [];
    for (var s = 0; s < 4; s++) for (var r = 2; r <= 14; r++) d.push(SUITS[s] + r);
    return d;
  }
  function buildDeck(decks) {
    var d = fullDeck(), r;
    if (decks === 1.5) {
      // Rote Farben eines zweiten Decks: jede Zusatzkarte hat ihre eigene vollständige Reihe (zweiter ♥- und ♦-Stapel).
      for (r = 2; r <= 14; r++) d.push('h' + r);
      for (r = 2; r <= 14; r++) d.push('d' + r);
    } else if (decks === 2) {
      for (var s = 0; s < 4; s++) for (r = 2; r <= 14; r++) d.push(SUITS[s].toLowerCase() + r);
    }
    return d;
  }

  function defaultRng() {
    var c = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto : null;
    if (!c) return Math.random();
    var a = new Uint32Array(1);
    c.getRandomValues(a);
    return a[0] / 4294967296;
  }
  function pickIdx(rng, n) { return Math.min(n - 1, Math.floor((rng || Math.random)() * n)); }
  function shuffle(a, rng) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = pickIdx(rng, i + 1);
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* players: [{name, bot}] (2–8). opts: {rng, decks ('auto' | 1 | 1.5 | 2; auch opts.deck), startSeat, startBy, mixed} */
  function createGame(players, opts) {
    opts = opts || {};
    var n = players.length;
    if (!(n >= 2 && n <= MAX_PLAYERS)) throw new Error('Tartib braucht 2 bis ' + MAX_PLAYERS + ' Spieler');
    var rng = opts.rng || defaultRng;
    var decks = deckFor(n, opts.decks !== undefined && opts.decks !== null ? opts.decks : opts.deck);
    var cards = shuffle(buildDeck(decks), rng);

    var by = opts.startBy, ss = opts.startSeat, start;
    var valid = typeof ss === 'number' && ss % 1 === 0 && ss >= 0 && ss < n;
    if (by !== 'random' && valid) {
      if (by === 'after') start = (ss + 1) % n;
      else { start = ss; if (by !== 'loser') by = 'set'; }
    } else {
      start = pickIdx(rng, n);
      by = 'random';
    }

    var ps = players.map(function (p) { return { name: String(p.name), bot: !!p.bot, ready: false, down: [], up: [] }; });
    var L = cards.length;
    // Reihum austeilen, so dass der Startplatz die letzte Karte bekommt.
    for (var i = 0; i < L; i++) ps[(((start - (L - 1 - i)) % n) + n) % n].down.push(cards[i]);

    return {
      game: 'tartib',
      players: ps,
      decks: decks,         // 1, 1.5 oder 2
      cards: L,             // Kartenzahl (52, 78, 104)
      mixed: !!opts.mixed,
      holdStart: false,     // keine Tauschphase
      phase: 'play',        // 'play' → 'over'
      turn: start,          // wer am Zug ist; -1 wenn vorbei
      startSeat: start,     // wer tatsächlich beginnt (hat die letzte Karte bekommen)
      startBy: by,          // 'random' | 'set' | 'loser' | 'after'
      step: 'own',          // 'own' | 'place' (null wenn vorbei)
      flip: null,           // aufgedeckte Karte, die noch gelegt werden muss (Schritt 'place')
      table: [],            // Tischstapel [{s: Farbe, cards: [von 2 aufwärts]}], in der Reihenfolge der Eröffnung
      finished: [],         // Plätze in der Reihenfolge, in der sie raus sind
      winner: null,         // erster Platz, der raus war
      loser: null,          // der Letzte mit Karten
      draw: false,          // gibt es hier nicht
      seq: 1,
      ev: { seq: 1, t: 'deal', start: start, startBy: by, decks: decks, cards: L,
        counts: ps.map(function (p) { return p.down.length; }) }
    };
  }

  /* ---------- Hilfsfunktionen ---------- */
  function fail(err) { return { ok: false, err: err }; }
  function top(a) { return a.length ? a[a.length - 1] : null; }
  function isOut(s, seat) { return s.finished.indexOf(seat) >= 0; }
  function validSeat(s, seat) { return typeof seat === 'number' && seat % 1 === 0 && seat >= 0 && seat < s.players.length; }
  function count(p) { return p.down.length + p.up.length; }
  function activeCount(s) {
    var k = 0;
    for (var i = 0; i < s.players.length; i++) if (!isOut(s, i)) k++;
    return k;
  }
  /* Nächster Platz nach `seat` (aufsteigend), der noch nicht raus ist; -1 wenn keiner. */
  function nextActive(s, seat) {
    var n = s.players.length;
    for (var i = 1; i < n; i++) {
      var c = (seat + i) % n;
      if (!isOut(s, c)) return c;
    }
    return -1;
  }
  /* Tischstapel, auf den `c` passt: Index, oder -1 (passt nicht). Eine 2 passt immer (neuer Stapel, Index -2). */
  function tableSlot(s, c) {
    var r = rank(c), f = suit(c);
    if (r === 2) return -2;
    for (var i = 0; i < s.table.length; i++) {
      var st = s.table[i];
      if (st.s === f && rank(top(st.cards)) === r - 1) return i;
    }
    return -1;
  }
  /* Alle Ziele für Karte `c` von Platz `seat`: 'T' zuerst, dann passende Gegner in Sitzreihenfolge (wie im Simulator). */
  function targets(s, seat, c) {
    var res = [];
    if (!c) return res;
    if (tableSlot(s, c) !== -1) res.push('T');
    if (rank(c) === 2) return res;   // eine 2 geht immer nur auf den Tisch
    for (var i = 0; i < s.players.length; i++) {
      if (i === seat || isOut(s, i)) continue;
      var t = top(s.players[i].up);
      if (t && rank(c) === rank(t) + 1) res.push(i);
    }
    return res;
  }
  function put(s, c, to) {
    if (to === 'T') {
      var i = tableSlot(s, c);
      if (i === -2) s.table.push({ s: suit(c), cards: [c] });
      else s.table[i].cards.push(c);
    } else s.players[to].up.push(c);
  }

  /* ---------- Aktionen ---------- */
  function applyAction(s, seat, a) {
    if (!a || typeof a !== 'object') return fail('Ungültige Aktion');
    if (!validSeat(s, seat)) return fail('Ungültiger Platz');
    if (s.phase !== 'play') return fail('Runde ist vorbei');
    if (isOut(s, seat)) return fail('Du bist schon raus');
    if (seat !== s.turn) return fail('Du bist nicht dran');
    var p = s.players[seat], c, ts;

    if (a.t === 'up') {
      if (s.step !== 'own') return fail('Erst die aufgedeckte Karte legen');
      c = top(p.up);
      if (!c) return fail('Keine offene Karte');
      if (a.card !== undefined && a.card !== null && a.card !== c) return fail('Nur die oberste offene Karte');
      ts = targets(s, seat, c);
      if (!ts.length) return fail('Die Karte passt nirgends');
      if (ts.indexOf(a.to) < 0) return fail('Da passt die Karte nicht');
      p.up.pop();
      put(s, c, a.to);
      return after(s, seat, { t: 'up', seat: seat, card: c, to: a.to }, false);
    }

    if (a.t === 'flip') {
      if (s.step !== 'own') return fail('Erst die aufgedeckte Karte legen');
      if (!count(p)) return fail('Keine Karten');
      var recycle = false;
      if (!p.down.length) {
        // Offenen Stapel ungemischt umdrehen: die unterste offene Karte liegt jetzt verdeckt oben.
        p.down = p.up.slice().reverse();
        p.up = [];
        recycle = true;
      }
      c = p.down.pop();
      ts = targets(s, seat, c);
      var ev = { t: 'flip', seat: seat, card: c, to: null };
      if (recycle) ev.recycle = true;
      if (!ts.length) {
        p.up.push(c);
        ev.end = true;
        return after(s, seat, ev, true);
      }
      if (ts.length === 1) {
        put(s, c, ts[0]);
        ev.to = ts[0];
        ev.forced = true;
        return after(s, seat, ev, false);
      }
      s.step = 'place';
      s.flip = c;
      ev.choose = ts;
      return after(s, seat, ev, false);
    }

    if (a.t === 'place') {
      if (s.step !== 'place' || !s.flip) return fail('Keine aufgedeckte Karte zu legen');
      c = s.flip;
      /* Schutz gegen veraltete Aktionen (wie bei 'up'): mitgeschickte Karte muss die aufgedeckte sein */
      if (a.card !== undefined && a.card !== null && a.card !== c) return fail('Nicht die aufgedeckte Karte');
      ts = targets(s, seat, c);
      if (ts.indexOf(a.to) < 0) return fail('Da passt die Karte nicht');
      put(s, c, a.to);
      s.flip = null;
      s.step = 'own';
      return after(s, seat, { t: 'place', seat: seat, card: c, to: a.to }, false);
    }

    return fail('Ungültige Aktion');
  }

  /* Gemeinsamer Abschluss jeder gültigen Aktion: raus?, Spielende?, Zugwechsel, Ereignis. */
  function after(s, seat, ev, endTurn) {
    var p = s.players[seat];
    if (!count(p) && s.step === 'own' && !s.flip) {
      s.finished.push(seat);
      if (s.winner === null) s.winner = seat;
      var out = { t: 'out', act: ev.t };
      Object.keys(ev).forEach(function (k) { if (k !== 't') out[k] = ev[k]; });
      out.place = s.finished.length;
      ev = out;
      if (activeCount(s) <= 1) {
        s.phase = 'over';
        s.loser = nextActive(s, seat);   // der Verlierer kommt nicht in finished[]
        s.turn = -1;
        s.step = null;
        s.flip = null;
        ev.t = 'over';
        ev.loser = s.loser;
        ev.winner = s.winner;
      } else endTurn = true;
    }
    if (endTurn && s.phase === 'play') {
      s.turn = nextActive(s, seat);
      s.step = 'own';
      s.flip = null;
      ev.next = s.turn;
    }
    s.seq++;
    ev.seq = s.seq;
    s.ev = ev;
    return { ok: true };
  }

  /* ---------- Abfragen ---------- */
  /* Auf wen wartet das Spiel? Immer nur auf den Spieler am Zug (die Uhr gilt pro Aktion). */
  function clockSeats(s) { return s.phase === 'play' && s.turn >= 0 ? [s.turn] : []; }

  /* Was darf `seat` gerade tun? (für die Anzeige) */
  function options(s, seat) {
    var o = { step: null, canFlip: false, upCard: null, upTargets: [], flip: null, placeTargets: [] };
    if (!validSeat(s, seat)) return o;
    var p = s.players[seat];
    o.upCard = top(p.up);
    if (s.phase !== 'play' || seat !== s.turn || isOut(s, seat)) return o;
    o.step = s.step;
    if (s.step === 'own') {
      o.canFlip = count(p) > 0;
      o.upTargets = targets(s, seat, o.upCard);
    } else if (s.step === 'place') {
      o.flip = s.flip;
      o.placeTargets = targets(s, seat, s.flip);
    }
    return o;
  }

  function legalActions(s, seat) {
    var acts = [];
    if (s.phase !== 'play' || !validSeat(s, seat) || isOut(s, seat) || seat !== s.turn) return acts;
    var o = options(s, seat);
    o.upTargets.forEach(function (to) { acts.push({ t: 'up', to: to }); });
    if (o.canFlip) acts.push({ t: 'flip' });
    o.placeTargets.forEach(function (to) { acts.push({ t: 'place', to: to }); });
    return acts;
  }

  /* Sicht eines Spielers: von allen nur Anzahl verdeckt, oberste offene Karte und Anzahl offen; die Reihenfolge der
   * verdeckten Stapel und die Karten unter der obersten offenen sieht niemand. Zuschauer: seat = -1. */
  function viewFor(s, seat) {
    return {
      game: 'tartib',
      phase: s.phase,
      decks: s.decks,
      cards: s.cards,
      mixed: !!s.mixed,
      you: seat,
      turn: s.turn,
      clock: clockSeats(s),
      startSeat: s.startSeat,
      startBy: s.startBy,
      step: s.step,
      flip: s.flip,
      table: s.table.map(function (x) { return { s: x.s, cards: x.cards.slice(), top: top(x.cards) }; }),
      finished: s.finished.slice(),
      winner: s.winner,
      loser: s.loser,
      draw: !!s.draw,
      seq: s.seq,
      ev: JSON.parse(JSON.stringify(s.ev)),
      players: s.players.map(function (p, i) {
        return {
          name: p.name,
          bot: p.bot,
          ready: p.ready,
          down: p.down.length,          // Anzahl verdeckt
          up: p.up.length,              // Anzahl offen
          top: top(p.up),               // oberste offene Karte oder null
          n: count(p) + (s.flip && i === s.turn ? 1 : 0),   // alle Karten (mit der aufgedeckten, die noch liegt)
          out: isOut(s, i),
          place: s.finished.indexOf(i) + 1   // 0 = noch im Spiel
        };
      }),
      my: validSeat(s, seat) ? options(s, seat) : null
    };
  }

  /* ---------- Bots und Zeitablauf ---------- */
  /* Zielwahl wie der 'smart'-Bot im Simulator: Tisch, wenn das sofort die nächste eigene offene Karte freispielt
   * (fromUp: die Karte darunter, sonst die oberste) oder kein Gegner passt; sonst der Gegner mit den wenigsten Karten,
   * bei Gleichstand der kleinste Platz. */
  function smartTarget(s, seat, c, ts, fromUp) {
    var p = s.players[seat], opps = [], i;
    for (i = 0; i < ts.length; i++) if (ts[i] !== 'T') opps.push(ts[i]);
    if (ts.indexOf('T') >= 0) {
      var next = fromUp ? p.up[p.up.length - 2] : top(p.up);
      if (next && suit(next) === suit(c) && rank(next) === rank(c) + 1) return 'T';
      if (!opps.length) return 'T';
    }
    var best = opps[0];
    for (i = 1; i < opps.length; i++) if (count(s.players[opps[i]]) < count(s.players[best])) best = opps[i];
    return best;
  }

  /* Bot-Zug (deterministisch; rng wird nicht gebraucht): passende eigene offene Karte spielen, sonst aufdecken;
   * aufgedeckte Karte mit mehreren Zielen nach smartTarget legen. null, wenn dieser Platz nicht dran ist. */
  function botAction(s, seat) {
    if (s.phase !== 'play' || !validSeat(s, seat) || isOut(s, seat) || seat !== s.turn) return null;
    var p = s.players[seat];
    if (s.step === 'place') return { t: 'place', to: smartTarget(s, seat, s.flip, targets(s, seat, s.flip), false) };
    var c = top(p.up);
    if (c) {
      var ts = targets(s, seat, c);
      if (ts.length) return { t: 'up', to: smartTarget(s, seat, c, ts, true) };
    }
    return { t: 'flip' };
  }

  /* Zug bei Zeitablauf: wie der Bot. Nur für den Platz, auf den die Uhr wartet; sonst null. */
  function autoAction(s, seat) {
    if (clockSeats(s).indexOf(seat) < 0) return null;
    return botAction(s, seat);
  }

  /* Keine Tauschphase – nur der Vollständigkeit halber (gleiche Schnittstelle wie KarmaEngine). */
  function startPlay() { return fail('Keine Tauschphase'); }

  return {
    id: 'tartib',
    SUITS: SUITS, MAX_PLAYERS: MAX_PLAYERS, DECK_OPTS: DECK_OPTS,
    rank: rank, suit: suit, isJoker: isJoker, isRedJoker: isRedJoker, isBlackJoker: isBlackJoker,
    fullDeck: fullDeck, buildDeck: buildDeck, deckFor: deckFor, decksFor: decksFor, maxPlayers: maxPlayers,
    createGame: createGame, applyAction: applyAction, viewFor: viewFor, options: options,
    legalActions: legalActions, clockSeats: clockSeats, botAction: botAction, autoAction: autoAction,
    startPlay: startPlay, targets: targets, nextActive: nextActive, isOut: isOut
  };
});
