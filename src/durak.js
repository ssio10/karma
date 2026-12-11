/* Durak – Regelkern (Variante „Perevodnoy“ / mit Schieben), wie vom Besitzer festgelegt.
 * Reine Logik ohne DOM/Netzwerk, läuft im Browser und in Node (gleiche Hülle wie engine.js → globalThis.DurakEngine).
 *
 * Karten-IDs wie bei KARMA: Farbe + Rang, z. B. "H7", "S14" (Ass). Farben: S ♠, H ♥, D ♦, C ♣.
 * Ränge 6..14 (36 Karten) bzw. 2..14 (52 Karten). Keine Joker (isJoker() ist immer false).
 *
 * Regeln, wie sie hier umgesetzt sind:
 *  - 2–6 Spieler: 36 Karten (6 bis Ass); 7–8 Spieler: automatisch 52 Karten (2 bis Ass). Host-Option deck:
 *    'auto' | 36 | 52 – 52 geht immer, 36 nur bis 6 Spieler (sonst 52). Höchstens 8 Spieler.
 *  - Jeder bekommt 6 Karten (reihum ab Platz 0). Die unterste Karte des Stapels (stock[0]) liegt offen und
 *    bestimmt Trumpf; sie wird als letzte gezogen. Ist der Stapel nach dem Geben leer (36 Karten, 6 Spieler),
 *    bestimmt die zuletzt gegebene Karte (Platz n-1) Trumpf; trumpCard bleibt für alle sichtbar.
 *  - Angriff: Der Hauptangreifer eröffnet mit einer Karte oder mehreren Karten gleichen Werts.
 *  - Nachlegen: ALLE aktiven Spieler außer dem Verteidiger dürfen jederzeit im Durchgang Karten legen, deren
 *    Wert schon auf dem Tisch liegt (Angriffs- oder Verteidigungskarte). Wer zuerst kommt, legt zuerst.
 *    Host-Option joinIn („Mitangreifen“): AUS (Vorgabe) – solange der Verteidiger noch offene Karten vor sich hat
 *    und nicht aufnimmt, darf nur der Hauptangreifer nachlegen; die anderen warten, bis er geantwortet hat.
 *    AN – alle dürfen sofort mit angreifen, auch bevor der Verteidiger geantwortet hat (auch die Bots tun das).
 *  - Grenzen: höchstens 6 Angriffskarten pro Durchgang, im allerersten Durchgang höchstens 5. Unbeantwortete
 *    Angriffskarten dürfen nie mehr sein als der Verteidiger gerade auf der Hand hat.
 *  - Schlagen: höhere Karte derselben Farbe oder (gegen Nicht-Trumpf) irgendein Trumpf; Trumpf nur mit
 *    höherem Trumpf. Jede Verteidigungskarte schlägt genau eine Angriffskarte, der Verteidiger wählt welche.
 *  - Schieben: nur solange noch keine Angriffskarte geschlagen ist und alle Angriffskarten denselben Wert haben.
 *    Der Verteidiger LEGT eine Karte dieses Werts als weitere Angriffskarte; Verteidiger wird der nächste aktive
 *    Spieler nach ihm (Sitzreihenfolge). Nur wenn der neue Verteidiger mindestens so viele Karten hat, wie danach
 *    Angriffskarten liegen, und die Obergrenze (5/6) nicht überschritten wird. Der alte Verteidiger wird
 *    Hauptangreifer. Schieben darf sich wiederholen, zu zweit auch zurück zum ursprünglichen Angreifer.
 *  - Aufnehmen: Der Verteidiger sagt „nehmen“. Danach dürfen die Angreifer noch nachlegen (Obergrenze; unbeantwortete
 *    Karten <= aktuelle Handkarten des Verteidigers, die Tischkarten zählen nicht mit). Haben alle Angreifer
 *    „fertig“ gesagt, nimmt der Verteidiger ALLE Tischkarten. Nächster Hauptangreifer: der nächste aktive
 *    Spieler nach dem Verteidiger.
 *  - Bita: Sind alle Angriffskarten geschlagen und haben alle Angreifer (jeder aktive Nicht-Verteidiger mit Karten)
 *    „fertig“ gesagt, gehen die Tischkarten auf den Abwurf. Der Verteidiger greift als Nächster an.
 *    Nachlegen setzt alle „fertig“-Marken zurück.
 *  - Nachziehen nach jedem Durchgang auf 6: zuerst der Hauptangreifer, dann die anderen in Sitzreihenfolge ab dem
 *    Hauptangreifer (ohne Verteidiger), der Verteidiger zuletzt; solange der Stapel reicht (Trumpfkarte zuletzt).
 *  - Raus: Wer bei leerem Stapel keine Karten hat, ist raus (sicher) und kommt in finished[]. Der Letzte mit Karten
 *    ist der Durak (loser). Werden die letzten Spieler gleichzeitig leer, ist die Runde unentschieden
 *    (loser = null, draw = true).
 *  - Wäre der nächste Angreifer/Verteidiger schon raus, wird zum nächsten aktiven Spieler weitergegangen.
 *  - Erster Angreifer (opts.startBy): 'trump' (niedrigster Trumpf auf der Hand; hat niemand Trumpf: ausgelost),
 *    'random', 'set' (opts.startSeat), 'loser' (opts.startSeat = Durak der Vorrunde greift an), 'after'
 *    (opts.startSeat = Durak der Vorrunde, der Platz NACH ihm greift an). Ohne gültigen startSeat: 'trump'.
 *    Verteidiger ist immer der nächste aktive Spieler nach dem Angreifer.
 *
 * Auslegungen (wo die Vorgabe schweigt):
 *  - 'after': opts.startSeat ist der Platz des Durak der Vorrunde (wie bei 'loser'); angreifen darf (startSeat+1) % n.
 *    s.startSeat ist danach immer der Platz, der tatsächlich zuerst angreift. Findet 'trump' keinen Trumpf,
 *    wird ausgelost und s.startBy = 'random'.
 *  - Der Durchgang endet von selbst (ohne weitere „fertig“), sobald niemand mehr nachlegen kann, und zwar nur
 *    aufgrund öffentlicher Information: Obergrenze erreicht, Verteidiger hat keine Karten mehr für weitere
 *    unbeantwortete Karten, oder kein Angreifer hat überhaupt noch Karten. Wer Karten hat, muss sonst „fertig“
 *    sagen (auch wenn er nichts Passendes hat – sonst würde das Spiel seine Hand verraten).
 *  - „fertig“ geht nur, wenn alles geschlagen ist oder der Verteidiger aufnimmt (also wenn auf die Angreifer
 *    gewartet wird). Nachlegen geht dagegen jederzeit im Durchgang.
 *  - Aufnehmen geht nur, solange mindestens eine Angriffskarte unbeantwortet ist und noch nicht aufgenommen wird.
 *    Nach „nehmen“ kann der Verteidiger weder schlagen noch schieben.
 *  - Schieben mit genau einer Karte pro Aktion; danach darf der neue Hauptangreifer wie jeder Angreifer nachlegen.
 *  - Mehrere Karten in einem Nachlegen dürfen verschiedene Werte haben, jeder Wert muss aber schon auf dem Tisch
 *    liegen (vor diesem Zug). legalActions() listet alle diese Würfe (jede Teilmenge bis zur Grenze room()).
 *  - Raus ist man sofort, wenn man bei leerem Stapel die letzte Karte legt (auch mitten im Durchgang);
 *    entschieden (Durak/unentschieden) wird erst am Ende des Durchgangs.
 *  - Sicherheitsnetz gegen Endlosschleifen nur für Bots/Zeitablauf: Enden 3·n Durchgänge hintereinander mit
 *    Aufnehmen (s.stall; Bita setzt zurück) und sind noch mindestens 3 Spieler aktiv, spielen botAction und
 *    autoAction den festen, vorsichtigen Zug safeAction: Eröffner legt eine einzelne Karte, die der Verteidiger
 *    schlagen kann (sonst eine, die ein späterer Verteidiger schlagen kann, sonst reihum wechselnd – safeOpener),
 *    Angreifer sagen „fertig“, der Verteidiger SCHLÄGT, wenn er alle offenen Karten schlagen kann (billigste
 *    zuerst), sonst nimmt er. Das gilt bewusst auch für einen Menschen, dessen Zeit abläuft (net.js nutzt
 *    autoAction): Sonst endet eine Runde nie, in der 3+ Spieler nur noch per Zeitablauf ziehen.
 *    Kein Zufall – die Regeln selbst ändern sich nicht. Grund: Mit „Verteidiger nimmt immer“ drehen sich 3+ Spieler
 *    sonst ewig im Kreis (jeder hat >= 6 Karten, niemand zieht, niemand wird leer). Zu zweit braucht es das Netz
 *    nicht: nach dem Aufnehmen greift derselbe wieder an und wird zwangsläufig leer – außer ein Bot schiebt jedes
 *    Mal zurück; deshalb schiebt botAction nach 3·n Aufnahmen in Folge nicht mehr (auch zu zweit).
 *
 * Aktionen (applyAction(s, seat, a) → {ok:true} | {ok:false, err:'kurzer deutscher Grund'}; s bleibt bei Fehler unverändert):
 *  {t:'attack', cards:[...]}   Hauptangreifer eröffnet (Tisch leer), eine oder mehrere Karten gleichen Werts
 *  {t:'throw', cards:[...]}    jeder außer dem Verteidiger legt nach (auch der Hauptangreifer nach der Eröffnung)
 *  {t:'beat', card, on}        Verteidiger schlägt die Angriffskarte `on` mit `card`
 *  {t:'transfer', card}        Verteidiger schiebt
 *  {t:'take'}                  Verteidiger nimmt auf
 *  {t:'done'}                  Angreifer ist fertig (passt)
 *
 * Ereignisse (s.ev, immer mit seq; attacker/defender = Rollen NACH dem Schritt, out = Plätze, die dadurch raus sind):
 *  {t:'deal', attacker, defender, trump, trumpCard, deck, startBy}                       Rundenbeginn (seq 1)
 *  {t:'attack', seat, cards, attacker, defender, out}
 *  {t:'throw',  seat, cards, attacker, defender, out}
 *  {t:'beat',   seat, card, on, attacker, defender, out}
 *  {t:'transfer', seat, card, from, to, attacker, defender, out}   from = alter, to = neuer Verteidiger
 *  {t:'take',   seat, attacker, defender, out}
 *  {t:'done',   seat, attacker, defender, out}
 *  Schließt eine Aktion den Durchgang, beschreibt DASSELBE ev das Ende:
 *  {t:'bita'|'took', act:'beat'|'done'|'take'|'throw', seat (wer gehandelt hat), card?, on?, cards? (Felder der Aktion),
 *   def (Verteidiger des Durchgangs), pile:[alle Tischkarten in Tischreihenfolge a,d,a,d…], n (Anzahl),
 *   draws:[{seat, n}] (wer wie viele nachzog, in Reihenfolge), out:[…], attacker, defender (Rollen des nächsten
 *   Durchgangs), over:true?, loser, draw}
 *
 * Zustand (reines JSON, wird von net.js gespeichert): siehe createGame.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.DurakEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SUITS = ['S', 'H', 'D', 'C'];
  var HAND_SIZE = 6;
  var MAX_PLAYERS = 8;
  var DECK_OPTS = ['auto', 36, 52];

  function rank(id) { return +id.slice(1); }
  function suit(id) { return id.charAt(0).toUpperCase(); }
  function isJoker() { return false; }
  function isRedJoker() { return false; }
  function isBlackJoker() { return false; }

  /* Wie viele Spieler ein Deck trägt und welches Deck eine Runde bekommt. */
  function maxPlayers(deck) { return deck === 36 || deck === '36' ? 6 : 8; }
  function deckFor(n, want) {
    if (want === 52 || want === '52') return 52;
    if ((want === 36 || want === '36') && n <= 6) return 36;
    return n <= 6 ? 36 : 52;
  }
  function decksFor(n) { return deckFor(n, 'auto'); }
  function fullDeck(size) {
    var lo = size === 52 ? 2 : 6, d = [];
    for (var s = 0; s < 4; s++) for (var r = lo; r <= 14; r++) d.push(SUITS[s] + r);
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

  /* players: [{name, bot}] (2–8). opts: {rng, deck ('auto' | 36 | 52), startSeat, startBy, mixed, joinIn} */
  function createGame(players, opts) {
    opts = opts || {};
    var n = players.length;
    if (!(n >= 2 && n <= MAX_PLAYERS)) throw new Error('Durak braucht 2 bis ' + MAX_PLAYERS + ' Spieler');
    var rng = opts.rng || defaultRng;
    var size = deckFor(n, opts.deck);
    var deck = shuffle(fullDeck(size), rng);
    var ps = players.map(function (p) { return { name: String(p.name), bot: !!p.bot, hand: [], ready: false }; });
    for (var k = 0; k < HAND_SIZE; k++) for (var i = 0; i < n; i++) ps[i].hand.push(deck.pop());
    // Unterste Karte des Stapels (wird zuletzt gezogen); ist der Stapel leer, die zuletzt gegebene Karte.
    var trumpCard = deck.length ? deck[0] : ps[n - 1].hand[HAND_SIZE - 1];
    var trump = suit(trumpCard);

    var by = opts.startBy, ss = opts.startSeat, att = -1;
    var valid = typeof ss === 'number' && ss % 1 === 0 && ss >= 0 && ss < n;
    if (by === 'random') att = pickIdx(rng, n);
    else if ((by === 'set' || by === 'loser') && valid) att = ss;
    else if (by === 'after' && valid) att = (ss + 1) % n;
    else {
      by = 'trump';
      var low = 99;
      ps.forEach(function (p, seat) {
        p.hand.forEach(function (c) { if (suit(c) === trump && rank(c) < low) { low = rank(c); att = seat; } });
      });
      if (att < 0) { att = pickIdx(rng, n); by = 'random'; }
    }
    var def = (att + 1) % n;
    return {
      game: 'durak',
      players: ps,
      deck: size,           // 36 oder 52
      decks: size,          // dasselbe, Name wie bei KARMA (net.js)
      mixed: !!opts.mixed,
      joinIn: !!opts.joinIn, // „Mitangreifen“: alle dürfen sofort nachlegen, ohne auf den Verteidiger zu warten
      holdStart: false,     // keine Tauschphase
      phase: 'play',        // 'play' → 'over'
      turn: att,            // Sitz, auf den die Uhr vor allem wartet (Hervorhebung); -1 wenn vorbei
      startSeat: att,       // wer tatsächlich zuerst angreift
      startBy: by,          // 'trump' | 'random' | 'set' | 'loser' | 'after'
      trump: trump,         // Trumpffarbe
      trumpCard: trumpCard, // offen liegende Trumpfkarte (bleibt bekannt, auch wenn sie gezogen ist)
      stock: deck,          // Nachziehstapel, gezogen wird vom Ende, Trumpfkarte an Index 0
      discard: [],          // Abwurf (Bita)
      table: [],            // [{a: Angriffskarte, d: Verteidigungskarte|null, by: Sitz, der sie gelegt hat}]
      attacker: att,        // Hauptangreifer
      defender: def,
      taking: false,        // Verteidiger hat „nehmen“ gesagt
      done: {},             // {Sitz: true} – Angreifer, die „fertig“ gesagt haben
      firstBout: true,      // erster Durchgang der Partie (höchstens 5 Angriffskarten)
      bouts: 0,             // beendete Durchgänge
      stall: 0,             // Durchgänge in Folge, die mit Aufnehmen endeten (Sicherheitsnetz für Bots/Zeitablauf)
      finished: [],         // Plätze in der Reihenfolge, in der sie raus sind
      winner: null,         // erster Platz, der raus war
      loser: null,          // Durak
      draw: false,          // unentschieden (die Letzten wurden gleichzeitig leer)
      seq: 1,
      ev: { seq: 1, t: 'deal', attacker: att, defender: def, trump: trump, trumpCard: trumpCard, deck: size, startBy: by }
    };
  }

  /* ---------- Hilfsfunktionen ---------- */
  function fail(err) { return { ok: false, err: err }; }
  function isOut(s, seat) { return s.finished.indexOf(seat) >= 0; }
  function validSeat(s, seat) { return typeof seat === 'number' && seat % 1 === 0 && seat >= 0 && seat < s.players.length; }
  /* Nächster Platz nach `seat` (im Uhrzeigersinn = aufsteigend), der noch nicht raus ist; -1 wenn keiner. */
  function nextActive(s, seat) {
    var n = s.players.length;
    for (var i = 1; i <= n; i++) {
      var c = (seat + i) % n;
      if (!isOut(s, c)) return c;
    }
    return -1;
  }
  function cap(s) { return s.firstBout ? 5 : 6; }
  function unbeaten(s) {
    var k = 0;
    for (var i = 0; i < s.table.length; i++) if (!s.table[i].d) k++;
    return k;
  }
  /* Wie viele Karten dürfen jetzt noch auf den Tisch (Obergrenze und Handkarten des Verteidigers)? */
  function room(s) {
    if (s.phase !== 'play') return 0;
    var dh = s.players[s.defender].hand.length;
    return Math.max(0, Math.min(cap(s) - s.table.length, dh - unbeaten(s)));
  }
  function tableRanks(s) {
    var r = {};
    s.table.forEach(function (x) { r[rank(x.a)] = true; if (x.d) r[rank(x.d)] = true; });
    return r;
  }
  /* Schlägt `d` die Angriffskarte `a` bei Trumpf `trump`? */
  function beats(trump, d, a) {
    if (suit(d) === suit(a)) return rank(d) > rank(a);
    return suit(d) === trump && suit(a) !== trump;
  }
  /* Schieben möglich? → {rank, to} oder null */
  function transferInfo(s) {
    if (s.phase !== 'play' || s.taking || !s.table.length) return null;
    var r = rank(s.table[0].a);
    for (var i = 0; i < s.table.length; i++) if (s.table[i].d || rank(s.table[i].a) !== r) return null;
    var to = nextActive(s, s.defender);
    if (to < 0 || to === s.defender) return null;
    var need = s.table.length + 1;
    if (need > cap(s) || s.players[to].hand.length < need) return null;
    return { rank: r, to: to };
  }
  /* Darf `seat` jetzt nachlegen (vom Zeitpunkt her)? Ohne joinIn warten alle außer dem Hauptangreifer, bis der
   * Verteidiger geantwortet hat (alles geschlagen oder er nimmt). */
  function throwOpen(s, seat) {
    if (seat === s.defender || !s.table.length) return false;
    return !!s.joinIn || seat === s.attacker || !!s.taking || !unbeaten(s);
  }
  /* Angreifer, auf deren „fertig“ gewartet wird (ab dem Hauptangreifer in Sitzreihenfolge). */
  function waitingAttackers(s) {
    var n = s.players.length, res = [];
    for (var i = 0; i < n; i++) {
      var c = (s.attacker + i) % n;
      if (c === s.defender || isOut(s, c) || !s.players[c].hand.length || s.done[c]) continue;
      res.push(c);
    }
    return res;
  }
  /* Auf wen wartet das Spiel? */
  function clockSeats(s) {
    if (s.phase !== 'play') return [];
    if (!s.table.length) return [s.attacker];
    if (unbeaten(s) > 0 && !s.taking) return [s.defender];
    return waitingAttackers(s);
  }
  function activeCount(s) {
    var k = 0;
    for (var i = 0; i < s.players.length; i++) if (!isOut(s, i)) k++;
    return k;
  }
  function stallLimit(s) { return 3 * s.players.length; }
  /* Sicherheitsnetz nur, wo eine Endlosschleife überhaupt möglich ist: mindestens 3 aktive Spieler (zu zweit
   * greift nach dem Aufnehmen derselbe wieder an und wird zwangsläufig leer), nach 3·n Aufnahmen in Folge. */
  function stalled(s) { return activeCount(s) >= 3 && (s.stall || 0) >= stallLimit(s); }

  /* Karten-Liste prüfen: Array, 1..6 verschiedene Karten aus der Hand. */
  function checkCards(hand, cards) {
    if (!Array.isArray(cards) || !cards.length || cards.length > 6) return 'Keine Karten gewählt';
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      if (typeof c !== 'string' || hand.indexOf(c) < 0) return 'Karte nicht auf der Hand';
      if (cards.indexOf(c) !== i) return 'Karte doppelt gewählt';
    }
    return null;
  }
  function removeCards(hand, cards) {
    cards.forEach(function (c) { hand.splice(hand.indexOf(c), 1); });
  }

  /* ---------- Aktionen ---------- */
  function applyAction(s, seat, a) {
    if (!a || typeof a !== 'object') return fail('Ungültige Aktion');
    if (!validSeat(s, seat)) return fail('Ungültiger Platz');
    if (s.phase !== 'play') return fail('Runde ist vorbei');
    if (isOut(s, seat)) return fail('Du bist schon raus');
    var p = s.players[seat], err, ev;
    var isDef = seat === s.defender;

    if (a.t === 'attack') {
      if (seat !== s.attacker) return fail('Du greifst nicht an');
      if (s.table.length) return fail('Angriff läuft schon');
      if ((err = checkCards(p.hand, a.cards))) return fail(err);
      var r0 = rank(a.cards[0]);
      for (var i = 1; i < a.cards.length; i++) if (rank(a.cards[i]) !== r0) return fail('Nur Karten gleichen Werts');
      if (a.cards.length > cap(s)) return fail('Höchstens ' + cap(s) + ' Karten');
      if (a.cards.length > s.players[s.defender].hand.length) return fail('Verteidiger hat zu wenige Karten');
      var ac = a.cards.slice();
      removeCards(p.hand, ac);
      ac.forEach(function (c) { s.table.push({ a: c, d: null, by: seat }); });
      s.done = {};
      return after(s, seat, { t: 'attack', seat: seat, cards: ac });
    }

    if (a.t === 'throw') {
      if (!s.table.length) return fail('Noch kein Angriff');
      if (isDef) return fail('Der Verteidiger legt nicht nach');
      if (!throwOpen(s, seat)) return fail('Erst antwortet der Verteidiger');
      if ((err = checkCards(p.hand, a.cards))) return fail(err);
      var tr = tableRanks(s);
      for (var j = 0; j < a.cards.length; j++) if (!tr[rank(a.cards[j])]) return fail('Wert liegt nicht auf dem Tisch');
      if (s.table.length + a.cards.length > cap(s)) return fail('Höchstens ' + cap(s) + ' Karten');
      if (unbeaten(s) + a.cards.length > s.players[s.defender].hand.length) return fail('Verteidiger hat zu wenige Karten');
      var tc = a.cards.slice();
      removeCards(p.hand, tc);
      tc.forEach(function (c) { s.table.push({ a: c, d: null, by: seat }); });
      s.done = {};
      return after(s, seat, { t: 'throw', seat: seat, cards: tc });
    }

    if (a.t === 'beat') {
      if (!isDef) return fail('Du verteidigst nicht');
      if (s.taking) return fail('Du nimmst schon auf');
      if (typeof a.card !== 'string' || p.hand.indexOf(a.card) < 0) return fail('Karte nicht auf der Hand');
      var slot = -1;
      for (var k = 0; k < s.table.length; k++) if (s.table[k].a === a.on && !s.table[k].d) slot = k;
      if (slot < 0) return fail('Diese Karte ist nicht offen');
      if (!beats(s.trump, a.card, a.on)) return fail('Die Karte schlägt nicht');
      removeCards(p.hand, [a.card]);
      s.table[slot].d = a.card;
      return after(s, seat, { t: 'beat', seat: seat, card: a.card, on: a.on });
    }

    if (a.t === 'transfer') {
      if (!isDef) return fail('Du verteidigst nicht');
      if (typeof a.card !== 'string' || p.hand.indexOf(a.card) < 0) return fail('Karte nicht auf der Hand');
      var ti = transferInfo(s);
      if (!ti) return fail('Schieben geht nicht');
      if (rank(a.card) !== ti.rank) return fail('Schieben nur mit gleichem Wert');
      removeCards(p.hand, [a.card]);
      s.table.push({ a: a.card, d: null, by: seat });
      s.attacker = seat;
      s.defender = ti.to;
      s.done = {};
      return after(s, seat, { t: 'transfer', seat: seat, card: a.card, from: seat, to: ti.to });
    }

    if (a.t === 'take') {
      if (!isDef) return fail('Du verteidigst nicht');
      if (s.taking) return fail('Du nimmst schon auf');
      if (!unbeaten(s)) return fail('Nichts zum Aufnehmen');
      s.taking = true;
      s.done = {};
      return after(s, seat, { t: 'take', seat: seat });
    }

    if (a.t === 'done') {
      if (isDef) return fail('Der Verteidiger ist nicht fertig');
      if (!s.table.length) return fail('Noch kein Angriff');
      if (unbeaten(s) > 0 && !s.taking) return fail('Der Verteidiger ist dran');
      if (!p.hand.length) return fail('Du hast keine Karten');
      if (s.done[seat]) return fail('Schon fertig');
      s.done[seat] = true;
      return after(s, seat, { t: 'done', seat: seat });
    }

    return fail('Ungültige Aktion');
  }

  function markOut(s, seat, out) {
    if (!s.stock.length && !s.players[seat].hand.length && !isOut(s, seat)) {
      s.finished.push(seat);
      out.push(seat);
      if (s.winner === null) s.winner = seat;
    }
  }
  function shouldClose(s) {
    if (!s.table.length) return false;
    if (unbeaten(s) > 0 && !s.taking) return false;
    if (room(s) <= 0) return true;
    return waitingAttackers(s).length === 0;
  }
  /* Gemeinsamer Abschluss jeder gültigen Aktion: raus?, Durchgang zu Ende?, Uhr, Ereignis. */
  function after(s, seat, ev) {
    var out = [];
    markOut(s, seat, out);
    if (shouldClose(s)) ev = closeBout(s, ev, out);
    ev.out = out;
    ev.attacker = s.attacker;
    ev.defender = s.defender;
    var cl = clockSeats(s);
    s.turn = cl.length ? cl[0] : -1;
    s.seq++;
    ev.seq = s.seq;
    s.ev = ev;
    return { ok: true };
  }
  function closeBout(s, act, out) {
    var n = s.players.length, took = s.taking, def = s.defender, att = s.attacker;
    var pile = [];
    s.table.forEach(function (x) { pile.push(x.a); if (x.d) pile.push(x.d); });
    if (took) Array.prototype.push.apply(s.players[def].hand, pile);
    // Gedächtnis für starke Bots (src/bots.js): Karten, die jeder offen auf eine Hand gehen sah. Steht nicht in viewFor.
    var known = s.known || (s.known = {});
    function note(q, cards) {
      var h = s.players[q].hand;
      known[q] = (known[q] || []).filter(function (c) { return h.indexOf(c) >= 0; }).concat(cards);
    }
    if (took) note(def, pile);
    else Array.prototype.push.apply(s.discard, pile);
    s.table = [];
    s.taking = false;
    s.done = {};
    s.firstBout = false;
    s.bouts = (s.bouts || 0) + 1;

    // Nachziehen: Hauptangreifer, dann reihum (ohne Verteidiger), Verteidiger zuletzt.
    var order = [], draws = [];
    for (var i = 0; i < n; i++) { var c = (att + i) % n; if (c !== def) order.push(c); }
    order.push(def);
    order.forEach(function (q) {
      if (isOut(s, q)) return;
      var h = s.players[q].hand, k = 0;
      while (h.length < HAND_SIZE && s.stock.length) { h.push(s.stock.pop()); k++; }
      if (k && !s.stock.length && h[h.length - 1] === s.trumpCard) note(q, [s.trumpCard]);   // die offene Trumpfkarte
      if (k) draws.push({ seat: q, n: k });
    });
    order.forEach(function (q) { markOut(s, q, out); });

    var ev = { t: took ? 'took' : 'bita', act: act.t };
    Object.keys(act).forEach(function (key) { if (key !== 't') ev[key] = act[key]; });
    ev.def = def;
    ev.pile = pile;
    ev.n = pile.length;
    ev.draws = draws;

    s.stall = took ? (s.stall || 0) + 1 : 0;

    var left = [];
    for (var j = 0; j < n; j++) if (!isOut(s, j)) left.push(j);
    if (left.length <= 1) {
      s.phase = 'over';
      s.loser = left.length ? left[0] : null;
      s.draw = !left.length;
      ev.over = true;
      ev.loser = s.loser;
      ev.draw = s.draw;
      return ev;
    }
    var na = took ? nextActive(s, def) : (isOut(s, def) ? nextActive(s, def) : def);
    s.attacker = na;
    s.defender = nextActive(s, na);
    return ev;
  }

  /* ---------- Abfragen ---------- */
  function subsets(cards, max) {
    var res = [], m = cards.length;
    for (var mask = 1; mask < (1 << m); mask++) {
      var sub = [];
      for (var i = 0; i < m; i++) if (mask & (1 << i)) sub.push(cards[i]);
      if (sub.length <= max) res.push(sub);
    }
    return res;
  }
  /* Alle Teilmengen von `cards` mit 1..max Karten (Reihenfolge wie in `cards`). */
  function combos(cards, max) {
    var res = [];
    (function rec(start, cur) {
      for (var i = start; i < cards.length; i++) {
        cur.push(cards[i]);
        res.push(cur.slice());
        if (cur.length < max) rec(i + 1, cur);
        cur.pop();
      }
    })(0, []);
    return res;
  }
  function byRank(cards) {
    var g = {}, order = [];
    cards.forEach(function (c) { var r = rank(c); if (!g[r]) { g[r] = []; order.push(r); } g[r].push(c); });
    return order.map(function (r) { return g[r]; });
  }
  function beatTargets(s, card) {
    var res = [];
    s.table.forEach(function (x) { if (!x.d && beats(s.trump, card, x.a)) res.push(x.a); });
    return res;
  }

  /* Was darf `seat` gerade tun? (für die Anzeige) */
  function options(s, seat) {
    var o = {
      role: null, canAttack: false, maxAttack: 0, canThrow: false, throwable: [], canBeat: {}, canTransfer: [],
      canTake: false, canDone: false, playable: []
    };
    if (!validSeat(s, seat)) return o;
    if (isOut(s, seat)) { o.role = 'out'; return o; }
    if (s.phase !== 'play') return o;
    var p = s.players[seat], play = {};
    o.role = seat === s.defender ? 'defender' : seat === s.attacker ? 'attacker' : 'thrower';
    if (seat === s.attacker && !s.table.length) {
      o.maxAttack = Math.min(cap(s), s.players[s.defender].hand.length);
      o.canAttack = o.maxAttack > 0 && p.hand.length > 0;
      if (o.canAttack) p.hand.forEach(function (c) { play[c] = true; });
    }
    if (throwOpen(s, seat) && room(s) > 0) {
      var tr = tableRanks(s);
      o.throwable = p.hand.filter(function (c) { return tr[rank(c)]; });
      o.canThrow = o.throwable.length > 0;
      o.throwable.forEach(function (c) { play[c] = true; });
    }
    if (seat === s.defender && s.table.length && !s.taking) {
      p.hand.forEach(function (c) {
        var t = beatTargets(s, c);
        if (t.length) { o.canBeat[c] = t; play[c] = true; }
      });
      var ti = transferInfo(s);
      if (ti) {
        o.canTransfer = p.hand.filter(function (c) { return rank(c) === ti.rank; });
        o.transferTo = ti.to;
        o.canTransfer.forEach(function (c) { play[c] = true; });
      }
      o.canTake = unbeaten(s) > 0;
    }
    if (seat !== s.defender && s.table.length && (s.taking || !unbeaten(s)) && p.hand.length && !s.done[seat]) o.canDone = true;
    o.playable = p.hand.filter(function (c) { return play[c]; });
    return o;
  }

  /* Alle erlaubten Aktionen von `seat`: Angriff alle Teilmengen je Wert, Nachlegen alle Teilmengen der passenden
   * Karten bis zur Grenze room() – auch gemischte Werte, wie applyAction sie annimmt. */
  function legalActions(s, seat) {
    var acts = [];
    if (s.phase !== 'play' || !validSeat(s, seat) || isOut(s, seat)) return acts;
    var o = options(s, seat), p = s.players[seat];
    if (o.canAttack) byRank(p.hand).forEach(function (g) {
      subsets(g, o.maxAttack).forEach(function (sub) { acts.push({ t: 'attack', cards: sub }); });
    });
    if (o.canThrow) combos(o.throwable, room(s)).forEach(function (sub) { acts.push({ t: 'throw', cards: sub }); });
    Object.keys(o.canBeat).forEach(function (c) {
      o.canBeat[c].forEach(function (on) { acts.push({ t: 'beat', card: c, on: on }); });
    });
    o.canTransfer.forEach(function (c) { acts.push({ t: 'transfer', card: c }); });
    if (o.canTake) acts.push({ t: 'take' });
    if (o.canDone) acts.push({ t: 'done' });
    return acts;
  }

  /* Sicht eines Spielers: eigene Hand ja, fremde Hände und Stapelreihenfolge nie. */
  function viewFor(s, seat) {
    var cl = clockSeats(s);
    var ub = s.phase === 'play' ? unbeaten(s) : 0;
    return {
      game: 'durak',
      phase: s.phase,
      deck: s.deck,
      decks: s.decks,
      mixed: !!s.mixed,
      joinIn: !!s.joinIn,
      you: seat,
      turn: s.turn,
      clock: cl,
      startSeat: s.startSeat,
      startBy: s.startBy,
      trump: s.trump,
      trumpCard: s.trumpCard,
      stock: s.stock.length,
      discard: s.discard.length,
      table: s.table.map(function (x) { return { a: x.a, d: x.d, by: x.by }; }),
      attacker: s.attacker,
      defender: s.defender,
      taking: !!s.taking,
      done: JSON.parse(JSON.stringify(s.done || {})),
      firstBout: !!s.firstBout,
      cap: cap(s),
      room: room(s),
      unbeaten: ub,
      transfer: transferInfo(s),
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
          n: p.hand.length,
          hand: i === seat ? p.hand.slice() : null,
          ready: p.ready,
          out: isOut(s, i),
          place: s.finished.indexOf(i) + 1,   // 0 = noch im Spiel
          role: isOut(s, i) ? 'out' : i === s.defender ? 'defender' : i === s.attacker ? 'attacker' : 'thrower',
          done: !!(s.done && s.done[i])
        };
      }),
      my: validSeat(s, seat) ? options(s, seat) : null
    };
  }

  /* ---------- Bots und Zeitablauf ---------- */
  function value(s, c) { return rank(c) + (suit(c) === s.trump ? 20 : 0); }
  function lowest(s, cards) {
    var best = null;
    cards.forEach(function (c) { if (best === null || value(s, c) < value(s, best)) best = c; });
    return best;
  }
  /* Billigste Karte, die `a` schlägt (aus `hand`), oder null. */
  function cheapestBeater(s, hand, a) {
    return lowest(s, hand.filter(function (c) { return beats(s.trump, c, a); }));
  }
  /* Gierige Verteidigung: teuerste Angriffskarte zuerst mit der billigsten passenden Karte. null = geht nicht. */
  function defensePlan(s, hand) {
    var open = s.table.filter(function (x) { return !x.d; }).map(function (x) { return x.a; });
    open.sort(function (x, y) { return value(s, y) - value(s, x); });
    var left = hand.slice(), plan = [];
    for (var i = 0; i < open.length; i++) {
      var c = cheapestBeater(s, left, open[i]);
      if (!c) return null;
      left.splice(left.indexOf(c), 1);
      plan.push({ card: c, on: open[i] });
    }
    return plan;
  }
  /* Eröffnungskarte im Sicherheitsnetz (der Host kennt alle Hände): die billigste Karte, die der Verteidiger
   * schlagen KANN – dann endet der Durchgang mit Bita und Karten verlassen das Spiel. Sonst die billigste Karte,
   * die der nächste aktive Spieler nach dem Verteidiger schlagen kann (dann der übernächste …): Nach dem Aufnehmen
   * wandern die Karten genau in diese Richtung weiter. Kann niemand eine Karte des Eröffners schlagen, wechselt die
   * Karte mit jedem eigenen Angriff (floor(stall / aktive Spieler)) durch die nach Wert sortierte Hand.
   * Mit „immer die niedrigste Karte“ konnte das Netz selbst ewig laufen (z. B. 3 Spieler, kein Trumpf mehr). */
  function safeOpener(s, hand) {
    var n = s.players.length, q = s.defender;
    for (var i = 0; i < n; i++) {
      if (q === s.attacker) break;
      var h = s.players[q].hand;
      var ok = hand.filter(function (c) { return h.some(function (d) { return beats(s.trump, d, c); }); });
      if (ok.length) return lowest(s, ok);
      q = nextActive(s, q);
    }
    var all = hand.slice().sort(function (x, y) { return value(s, x) - value(s, y) || (x < y ? -1 : x > y ? 1 : 0); });
    return all[Math.floor((s.stall || 0) / activeCount(s)) % all.length];
  }
  /* Zug im Sicherheitsnetz (deterministisch, kein Zufall): wie autoAction, nur schlägt der Verteidiger, wenn er
   * ALLE offenen Karten schlagen kann (billigste Karten zuerst), statt aufzunehmen. Der Eröffner legt eine Karte,
   * die der Verteidiger schlagen kann (safeOpener), Angreifer legen nie nach. Nur für Plätze auf der Uhr. */
  function safeAction(s, seat) {
    var p = s.players[seat];
    if (!s.table.length) return seat === s.attacker && p.hand.length ? { t: 'attack', cards: [safeOpener(s, p.hand)] } : null;
    if (seat === s.defender) {
      if (s.taking || !unbeaten(s)) return null;
      var plan = defensePlan(s, p.hand);
      return plan ? { t: 'beat', card: plan[0].card, on: plan[0].on } : { t: 'take' };
    }
    return options(s, seat).canDone ? { t: 'done' } : null;
  }

  /* Einfacher Bot (deterministisch; rng wird nicht gebraucht). Gibt null zurück, wenn dieser Platz gerade nichts
   * tun will/muss. */
  function botAction(s, seat) {
    if (s.phase !== 'play' || !validSeat(s, seat) || isOut(s, seat)) return null;
    var cl = clockSeats(s), inClock = cl.indexOf(seat) >= 0;
    if (stalled(s)) return inClock ? safeAction(s, seat) : null;
    var p = s.players[seat], o = options(s, seat);
    var stockEmpty = !s.stock.length;

    if (o.canAttack) {
      var c = lowest(s, p.hand);
      var group = suit(c) !== s.trump && (rank(c) <= 10 || stockEmpty)
        ? p.hand.filter(function (x) { return rank(x) === rank(c) && suit(x) !== s.trump; }) : [c];
      return { t: 'attack', cards: group.slice(0, o.maxAttack) };
    }

    if (seat === s.defender) {
      if (s.taking || !unbeaten(s)) return null;
      if (o.canTransfer.length && (s.stall || 0) < stallLimit(s)) {
        var tcard = lowest(s, o.canTransfer);
        if (suit(tcard) !== s.trump) return { t: 'transfer', card: tcard };
      }
      var plan = defensePlan(s, p.hand);
      if (!plan) return { t: 'take' };
      if (!stockEmpty) {
        // Früh im Spiel keine hohen Trümpfe verschwenden: lieber aufnehmen.
        var trumps = plan.filter(function (x) { return suit(x.card) === s.trump; });
        var expensive = trumps.some(function (x) { return rank(x.card) >= 12; });
        if (s.stock.length > s.players.length && (expensive || trumps.length > 1)) return { t: 'take' };
      }
      return { t: 'beat', card: plan[0].card, on: plan[0].on };
    }

    /* Mitangreifen: auch wer nicht auf der Uhr steht, legt sofort dazu, solange der Verteidiger noch antwortet */
    var early = !inClock && !!s.joinIn && s.table.length > 0 && unbeaten(s) > 0 && !s.taking;
    if (!inClock && !early) return null;
    if (o.canThrow) {
      var cand = o.throwable.filter(function (x) {
        if (suit(x) !== s.trump) return rank(x) <= 11 || stockEmpty;
        return stockEmpty && rank(x) <= 9;
      });
      if (cand.length) return { t: 'throw', cards: [lowest(s, cand)] };
    }
    return o.canDone ? { t: 'done' } : null;
  }
  /* Sitze, deren Bot jetzt etwas tun könnte (für net.js): die Sitze auf der Uhr und – mit joinIn – alle, die sofort
   * mit angreifen dürfen. Nach einem Angriff, Schlagen oder Schieben kommen die Mitangreifer zuerst, nach einem
   * Nachlegen der Verteidiger: so wechseln sich Bots ab, statt dass einer alles auf einmal erledigt. */
  function botSeats(s) {
    var cl = clockSeats(s);
    if (!s.joinIn || s.phase !== 'play' || !s.table.length || !unbeaten(s) || s.taking || stalled(s)) return cl;
    var extra = [], n = s.players.length;
    for (var i = 0; i < n; i++) {
      var c = (s.attacker + i) % n;
      if (c !== s.defender && !isOut(s, c) && cl.indexOf(c) < 0) extra.push(c);
    }
    return s.ev && s.ev.t === 'throw' ? cl.concat(extra) : extra.concat(cl);
  }

  /* Zug bei Zeitablauf: Verteidiger nimmt, Angreifer sind fertig, der Eröffner legt seine niedrigste Karte
   * (Nicht-Trumpf bevorzugt). Nur für Plätze, auf die die Uhr wartet; sonst null. Im Sicherheitsnetz (stalled)
   * gilt safeAction: der Verteidiger schlägt, wenn er alles schlagen kann, und der Eröffner wählt seine Karte mit
   * safeOpener – sonst bleibt alles gleich. */
  function autoAction(s, seat) {
    if (s.phase !== 'play' || !validSeat(s, seat)) return null;
    if (clockSeats(s).indexOf(seat) < 0) return null;
    if (stalled(s)) return safeAction(s, seat);
    var p = s.players[seat];
    if (!s.table.length) return { t: 'attack', cards: [lowest(s, p.hand)] };
    if (seat === s.defender) return { t: 'take' };
    return { t: 'done' };
  }

  /* Keine Tauschphase – nur der Vollständigkeit halber (gleiche Schnittstelle wie KarmaEngine). */
  function startPlay() { return fail('Keine Tauschphase'); }

  return {
    id: 'durak',
    SUITS: SUITS, HAND_SIZE: HAND_SIZE, MAX_PLAYERS: MAX_PLAYERS, DECK_OPTS: DECK_OPTS,
    rank: rank, suit: suit, isJoker: isJoker, isRedJoker: isRedJoker, isBlackJoker: isBlackJoker,
    fullDeck: fullDeck, deckFor: deckFor, decksFor: decksFor, maxPlayers: maxPlayers,
    createGame: createGame, applyAction: applyAction, viewFor: viewFor, options: options,
    legalActions: legalActions, clockSeats: clockSeats, botSeats: botSeats, botAction: botAction, autoAction: autoAction,
    startPlay: startPlay, beats: beats, cap: cap, room: room, unbeaten: unbeaten, nextActive: nextActive,
    transferInfo: transferInfo, isOut: isOut
  };
});
