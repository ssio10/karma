/* Naurang (vorläufiger Name) – Regelkern nach NAURANG.md (Regelentwurf, nicht im Repo) (Abschnitte 1–4).
 * Reine Logik ohne DOM/Netzwerk, läuft im Browser und in Node (gleiche Hülle wie engine.js → globalThis.NaurangEngine).
 *
 * Karten-IDs wie bei KARMA: Farbe + Rang, z. B. "H7", "S14" (Ass). Farben: S ♠, H ♥, D ♦, C ♣. Ränge 2..14
 * (11 B, 12 D, 13 K, 14 Ass). Keine Joker. Bei mehr als einem Deck trägt das zweite Exemplar dieselbe ID in
 * Kleinbuchstaben ("h7"); für die Regeln sind beide Exemplare gleich („Bild“ = face(), z. B. "H7").
 *
 * Regeln, wie sie hier umgesetzt sind:
 *  - Stufen (opts.level): 'normal' 12 Karten, Reihen 4+3+3 · 'schwer' 13 Karten, 4+3+3+3 · 'sehr' 14 Karten, 4+4+3+3.
 *    Höchstens 7 / 6 / 5 Spieler.
 *  - Reihe = Karten derselben Farbe lückenlos hintereinander; Ass unten (A-2-3) oder oben (Q-K-A), nicht über die
 *    Ecke (K-A-2). Mehrere Reihen gleicher Farbe erlaubt; dasselbe Bild nie zweimal in einer Reihe, Duplikate dürfen
 *    in verschiedene Reihen. Längere Folgen teilen sich (Herz 2–8 → 4er + 3er). Übrige Karten sind egal.
 *  - Decks (opts.decks): 'auto' | 1 | 1.5 | 2. 1,5 Decks = volles Deck + Herz und Pik ein zweites Mal
 *    (wie in der Simulation, NAURANG.md) = 78 Karten; 2 Decks = 104. Automatik nach Tabelle
 *    (decksFor). Handwahl gilt nur, wenn Spieler × Handkarten ≤ Kartenzahl − 4 (deckOk), sonst Automatik.
 *  - Austeilen: jeder die Handkarten der Stufe, Rest verdeckt als Stapel (gezogen wird vom Ende), Ablage leer.
 *  - Zug in Schritten (s.step):
 *      'draw'    → {t:'draw'} verdeckt ziehen oder {t:'take'} oberste offene Karte nehmen (nur wenn vorhanden)
 *      'discard' → {t:'discard', card}: nach 'take' ist die genommene Karte gesperrt (s.taken), nach 'draw' darf
 *                  jede Karte abgelegt werden, auch die gezogene (s.drawn).
 *      Danach: Hand komplett → 'finish' (derselbe Platz, Uhr läuft weiter), nur {t:'finish'} → Sieg;
 *      sonst ist der nächste Platz dran (Uhrzeigersinn = Sitz + 1) mit Schritt 'draw'.
 *  - Stapel leer beim Ziehen: alle offenen Karten außer der obersten werden UNGEMISCHT umgedreht (die unterste
 *    offene liegt dann oben auf dem Stapel), die oberste bleibt offen; ev.flip = true.
 *  - Sieg: Runde endet sofort, genau ein Sieger (winner), loser = null. Die Hand des Siegers sehen danach alle
 *    (s.reveal / viewFor().reveal = {seat, rows, rest}).
 *  - Startspieler (opts.startBy): 'random' | 'set' / 'loser' (startSeat beginnt) | 'after' (startSeat + 1 beginnt;
 *    die App reicht den letzten Startplatz herein → Start wandert reihum). Ungültiger/fehlender startSeat → Zufall.
 *
 * Auslegungen (wo die Regeln schweigen):
 *  - Gesperrt ist nach 'take' das BILD der genommenen Karte: Liegt bei 2 Decks dasselbe Bild schon auf der Hand, darf
 *    auch dieses Exemplar in diesem Zug nicht abgelegt werden (es wäre dieselbe Karte zurück auf den Stapel).
 *  - Gibt es weder Stapel noch umdrehbare Karten (höchstens eine offene Karte), ist nur 'take' erlaubt. Hängen bleibt
 *    das Spiel dabei nie: Nach jedem Ablegen liegt mindestens eine offene Karte, die der Nächste nehmen kann.
 *  - Spielhilfe, Automatik und Bots verplanen jedes Bild nur so oft, wie es im Spiel vorkommt (Abschnitt 4): 1 Deck
 *    einmal, 2 Decks zweimal, 1,5 Decks laut tatsächlicher Zusammensetzung (s.extra = doppelt vorhandene Bilder, steht
 *    nicht in viewFor). Die Hilfsfunktionen missing/worstCard/planOf ohne extra rechnen bei 1,5 Decks mit zweimal.
 *  - Unwichtigste Karte bei Gleichstand: wenigste Nachbarn gleicher Farbe im Abstand 1–2 (jedes Exemplar zählt, Ass
 *    neben 2 und K), dann der niedrigere Rang (Ass zählt hoch), dann Farbe in der Reihenfolge S, H, D, C. Kein Zufall.
 *  - Bot (botAction) = Automatik + Gedächtnis: Unter gleich guten Ablagekarten meidet er Karten, die zu dem passen
 *    (gleiche Farbe, Abstand 0–2), was der nächste Spieler zuletzt offen genommen hat (öffentlich sichtbar).
 *  - Zeitablauf: autoAction liefert {t:'auto'} (im Schritt 'finish' {t:'finish'}); applyAction spielt damit den
 *    GANZEN restlichen Zug nach Abschnitt 3 (nehmen/ziehen, unwichtigste Karte ablegen, bei kompletter Hand „Fertig“).
 *    net.js ruft autoAction pro Zeitablauf genau einmal – so kostet ein Zug höchstens einen Zeitablauf. s.turnSeq =
 *    seq zu Beginn des laufenden Zugs (ändert sich nicht zwischen ziehen, ablegen und „Fertig“): Wer die Uhr pro Zug
 *    statt pro Spielstand führen will, nimmt turnSeq statt seq als Schlüssel.
 *  - Sicherheitsnetz (siehe chooseDiscard): Ohne Mischen kehrt die Ablage in gleicher Reihenfolge zurück; mit festen
 *    Regeln liefen einzelne Partien (Sehr schwer, 2–3 Spieler) ewig. Bots wählen ab 3 Umdrehungen unter gleich guten
 *    Karten per Prüfsumme aus seq/Platz/Bild und geben ab 6 Umdrehungen jeden dritten Zug auch eine Karte her, die eine
 *    Lücke mehr kostet. Die Automatik (Zeitablauf eines Menschen) folgt streng worstCard und weicht erst ab, wenn sich
 *    der Spielstand beim Umdrehen nachweislich wiederholt hat (s.stall) – sonst endete die Partie nie. Kein
 *    Zufallsgenerator: gleicher Zustand → gleicher Zug.
 *
 * Aktionen (applyAction(s, seat, a) → {ok:true} | {ok:false, err}; s bleibt bei Fehler unverändert):
 *  {t:'draw'} · {t:'take'} · {t:'discard', card} · {t:'finish'} · {t:'auto'} (Rest des Zugs wie die Automatik)
 *
 * Ereignisse (s.ev, immer mit seq):
 *  {t:'deal', start, startBy, level, decks, hand, lens}                              Rundenbeginn (seq 1)
 *  {t:'draw', seat, card, stock, flip?}      card sieht in viewFor nur der Zieher
 *  {t:'take', seat, card}
 *  {t:'discard', seat, card, next, complete?}   next = wer jetzt dran ist (bei complete derselbe Platz)
 *  {t:'finish', seat, rows, rest, over:true, winner}
 *  Nach {t:'auto'} ist ev der letzte Schritt, die früheren stehen ohne seq in ev.steps (gezogene Karte auch dort nur
 *  für den Zieher).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.NaurangEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SUITS = ['S', 'H', 'D', 'C'];
  var SIDX = { S: 0, H: 1, D: 2, C: 3 };
  var DECKS = [1, 1.5, 2];
  var DECK_OPTS = ['auto', 1, 1.5, 2];
  var LEVEL_IDS = ['normal', 'schwer', 'sehr'];
  /* auto: [Spieler-bis, Decks] – erste passende Zeile gilt (Tabelle aus Abschnitt 2). */
  var LEVELS = {
    normal: { id: 'normal', name: 'Normal', hand: 12, lens: [4, 3, 3], max: 7, auto: [[3, 1], [5, 1.5], [7, 2]] },
    schwer: { id: 'schwer', name: 'Schwer', hand: 13, lens: [4, 3, 3, 3], max: 6, auto: [[2, 1], [4, 1.5], [6, 2]] },
    sehr: { id: 'sehr', name: 'Sehr schwer', hand: 14, lens: [4, 4, 3, 3], max: 5, auto: [[2, 1], [3, 1.5], [5, 2]] }
  };
  var MAX_PLAYERS = 7;

  function rank(id) { return +id.slice(1); }
  function suit(id) { return id.charAt(0).toUpperCase(); }
  function face(id) { return id.charAt(0).toUpperCase() + id.slice(1); }
  function isJoker() { return false; }
  function isRedJoker() { return false; }
  function isBlackJoker() { return false; }

  function levelOf(level) { return LEVELS[level] || LEVELS.normal; }
  function levelId(level) { return LEVELS[level] ? level : 'normal'; }
  function cardsOf(decks) { return decks === 2 ? 104 : decks === 1.5 ? 78 : 52; }
  function maxPlayers(level) { return levelOf(level).max; }
  function decksFor(n, level) {
    var t = levelOf(level).auto;
    for (var i = 0; i < t.length; i++) if (n <= t[i][0]) return t[i][1];
    return 2;
  }
  function normDecks(d) {
    if (typeof d === 'string' && d !== 'auto' && d !== '') d = +d;
    return DECKS.indexOf(d) >= 0 ? d : null;
  }
  /* Reicht diese Deckzahl für n Spieler? (Spieler × Handkarten ≤ Kartenzahl − 4) */
  function deckOk(n, decks, level) {
    var d = normDecks(decks);
    return d !== null && n * levelOf(level).hand <= cardsOf(d) - 4;
  }
  /* Tatsächliche Deckzahl für n Spieler bei Wunsch `want` ('auto' | 1 | 1.5 | 2). */
  function deckFor(n, want, level) {
    var d = normDecks(want);
    return d !== null && deckOk(n, d, level) ? d : decksFor(n, level);
  }

  function fullDeck() {
    var d = [];
    for (var s = 0; s < 4; s++) for (var r = 2; r <= 14; r++) d.push(SUITS[s] + r);
    return d;
  }
  function buildDeck(decks, rng) {
    var d = fullDeck(), r;
    if (decks === 1.5) {
      // Herz und Pik ein zweites Mal (wie simuliert; die KARMA-Mischung macht Schwer/Sehr schwer zu lang)
      for (r = 2; r <= 14; r++) { d.push('h' + r); d.push('s' + r); }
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

  /* ================= Bewertung einer Hand (Abschnitt 4) ================= */

  /* Position in einer Reihe (1..14, 1 und 14 = Ass) → Rang der Karte (2..14). */
  function posRank(p) { return p === 1 ? 14 : p; }
  function sortLens(lens) { return lens.slice().sort(function (a, b) { return b - a; }); }

  /* Bildzählung einer Hand: Int8Array(60), Index Farbe·15 + Rang. */
  function countsOf(hand) {
    var c = new Int8Array(60);
    for (var i = 0; i < hand.length; i++) {
      var si = SIDX[suit(hand[i])], r = rank(hand[i]);
      if (si === undefined || !(r >= 2 && r <= 14)) continue;
      c[si * 15 + r]++;
    }
    return c;
  }

  /* Wenigste Lücken, wenn die Reihen `lens` (absteigend) in EINE Farbe gelegt werden. cnt: Zählung je Rang
   * (Index 2..14, ab Offset off), caps: wie oft ein Bild verplant werden darf (gleicher Index wie cnt).
   * want → {cost, starts}. 99 = geht nicht. */
  function suitMiss(cnt, off, caps, lens, want) {
    var use = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], best = 99, bestStarts = null, starts = [];
    var k = lens.length;
    function rec(i, minStart, cost) {
      if (cost >= best) return;
      if (i === k) { best = cost; if (want) bestStarts = starts.slice(); return; }
      var L = lens[i], ms = i > 0 && lens[i - 1] === L ? minStart : 1, q, r;
      for (var st = ms; st <= 15 - L; st++) {
        var ok = true, add = 0;
        for (q = 0; q < L; q++) { r = posRank(st + q); if (use[r] >= caps[off + r]) { ok = false; break; } }
        if (!ok) continue;
        for (q = 0; q < L; q++) { r = posRank(st + q); if (use[r] >= cnt[off + r]) add++; use[r]++; }
        starts.push(st);
        rec(i + 1, st, cost + add);
        starts.pop();
        for (q = 0; q < L; q++) use[posRank(st + q)]--;
      }
    }
    rec(0, 1, 0);
    return want ? { cost: best, starts: bestStarts } : best;
  }

  /* Vorbereitung je Längenliste: alle Teillisten (je Farbe) und alle Verteilungen der Reihen auf die 4 Farben. */
  var PREP = {};
  function prep(lens) {
    var sl = sortLens(lens), key = sl.join(',');
    if (PREP[key]) return PREP[key];
    var k = sl.length, subIdx = {}, subs = [], asgSeen = {}, asg = [];
    function idxOf(list) {
      var kk = list.join(',');
      if (subIdx[kk] === undefined) { subIdx[kk] = subs.length; subs.push(list.slice()); }
      return subIdx[kk];
    }
    var total = Math.pow(4, k);
    for (var a = 0; a < total; a++) {
      var per = [[], [], [], []], x = a;
      for (var i = 0; i < k; i++) { per[x % 4].push(sl[i]); x = Math.floor(x / 4); }
      var t = per.map(idxOf), tk = t.join(',');
      if (!asgSeen[tk]) { asgSeen[tk] = true; asg.push(t); }
    }
    PREP[key] = { lens: sl, key: key, subs: subs, asg: asg, cache: {} };
    return PREP[key];
  }
  /* Wie oft darf jedes Bild verplant werden? Int8Array(60) wie countsOf. 1 Deck: einmal, 2 Decks: zweimal.
   * 1,5 Decks: mit `extra` (Bilder, die es im Spiel doppelt gibt – die Engine kennt sie aus dem Austeilen) genau so
   * oft, wie es die Karte gibt; ohne `extra` (Zusammensetzung unbekannt) zweimal. */
  var CAPS = {}, capsN = 0, lastEx = null, lastCaps = null;
  function capsOf(decks, extra) {
    var one = decks === 1 || decks === '1' || decks == null;
    var use = !one && (decks === 1.5 || decks === '1.5') && extra && extra.length;
    if (use && extra === lastEx) return lastCaps;   // gleiche Liste wie beim letzten Aufruf (s.extra): schnell
    var c = capsFor(one, use ? extra.map(face).sort() : null);
    if (use) { lastEx = extra; lastCaps = c; }
    return c;
  }
  function capsFor(one, ex) {
    var key = one ? '1' : ex ? ex.join(',') : '2';
    if (CAPS[key]) return CAPS[key];
    if (capsN > 200) { CAPS = {}; capsN = 0; }
    var c = new Int8Array(60);
    for (var si = 0; si < 4; si++) for (var r = 2; r <= 14; r++) c[si * 15 + r] = one || ex ? 1 : 2;
    if (ex) ex.forEach(function (f) { var i = SIDX[f.charAt(0)] * 15 + rank(f); if (i >= 0 && c[i] < 2) c[i]++; });
    capsN++;
    return (CAPS[key] = c);
  }

  var cacheSize = 0;
  /* Vektor „fehlende Karten je Teilliste“ für Farbe si (zwischengespeichert nach Bildmuster und Häufigkeiten der Farbe). */
  function suitVec(P, caps, counts, si) {
    var off = si * 15, pat = 0, mask = 0;
    for (var r = 14; r >= 2; r--) {
      var c = counts[off + r];
      pat = pat * 3 + (c > 2 ? 2 : c < 0 ? 0 : c);
      mask = mask * 2 + (caps[off + r] > 1 ? 1 : 0);
    }
    var cache = P.cache[mask] || (P.cache[mask] = {});
    var v = cache[pat];
    if (!v) {
      if (cacheSize > 300000) { Object.keys(PREP).forEach(function (kk) { PREP[kk].cache = {}; }); cacheSize = 0; cache = P.cache[mask] = {}; }
      v = new Int8Array(P.subs.length);
      for (var i = 0; i < P.subs.length; i++) v[i] = suitMiss(counts, off, caps, P.subs[i], false);
      cache[pat] = v;
      cacheSize++;
    }
    return v;
  }
  function combine(P, v0, v1, v2, v3) {
    var best = 99, A = P.asg;
    for (var i = 0; i < A.length; i++) {
      var a = A[i], d = v0[a[0]] + v1[a[1]] + v2[a[2]] + v3[a[3]];
      if (d < best) best = d;
    }
    return best;
  }
  function vecsOf(P, caps, counts) {
    return [suitVec(P, caps, counts, 0), suitVec(P, caps, counts, 1), suitVec(P, caps, counts, 2), suitVec(P, caps, counts, 3)];
  }

  /* Wie viele Karten fehlen der Hand noch zu den Reihen `lens`? 0 = gewonnen. decks: 1 → jedes Bild einmal verplanbar,
   * 2 → zweimal, 1.5 → so oft, wie es die Karte gibt (extra = doppelt vorhandene Bilder, s.extra; ohne extra zweimal). */
  function missing(hand, lens, decks, extra) {
    var P = prep(lens), caps = capsOf(decks, extra), counts = countsOf(hand), v = vecsOf(P, caps, counts);
    return combine(P, v[0], v[1], v[2], v[3]);
  }

  /* Nachbarn gleicher Farbe im Abstand 1–2 (Ass steht neben 2 und K), jedes Exemplar zählt. */
  function dist(r1, r2) {
    var a = r1 === 14 ? [1, 14] : [r1], b = r2 === 14 ? [1, 14] : [r2], d = 99;
    for (var i = 0; i < a.length; i++) for (var j = 0; j < b.length; j++) d = Math.min(d, Math.abs(a[i] - b[j]));
    return d;
  }
  function neighbors(counts, si, r) {
    var nb = 0, off = si * 15;
    for (var r2 = 2; r2 <= 14; r2++) {
      if (r2 === r || !counts[off + r2]) continue;
      var d = dist(r, r2);
      if (d === 1 || d === 2) nb += counts[off + r2];
    }
    return nb;
  }

  /* Alle ablegbaren Bilder mit Bewertung: [{id, face, m (fehlende Karten danach), nb, r, si}] in Handreihenfolge. */
  function discardScores(hand, lens, decks, forbid, extra) {
    var P = prep(lens), caps = capsOf(decks, extra), counts = countsOf(hand), v = vecsOf(P, caps, counts);
    var ff = forbid ? face(forbid) : null, seen = {}, res = [];
    for (var i = 0; i < hand.length; i++) {
      var f = face(hand[i]);
      if (f === ff || seen[f]) continue;
      seen[f] = true;
      var si = SIDX[f.charAt(0)], r = rank(f), idx = si * 15 + r;
      counts[idx]--;
      var w = v.slice();
      w[si] = suitVec(P, caps, counts, si);
      var m = combine(P, w[0], w[1], w[2], w[3]);
      var nb = neighbors(counts, si, r);
      counts[idx]++;
      res.push({ id: hand[i], face: f, m: m, nb: nb, r: r, si: si });
    }
    return res;
  }
  function better(a, b) {
    if (a.m !== b.m) return a.m < b.m;
    if (a.nb !== b.nb) return a.nb < b.nb;
    if (a.r !== b.r) return a.r < b.r;
    return a.si < b.si;
  }
  /* Unwichtigste Karte (ID aus der Hand) – ohne das Bild `forbid`. null, wenn nichts ablegbar ist. extra wie missing. */
  function worstCard(hand, lens, decks, forbid, extra) {
    var sc = discardScores(hand, lens, decks, forbid, extra), best = null;
    for (var i = 0; i < sc.length; i++) if (!best || better(sc[i], best)) best = sc[i];
    return best ? best.id : null;
  }

  /* Reihen der Hand nach Abschnitt 4 (Backtracking) → [[IDs], …] in der Reihenfolge der (absteigenden) Längen,
   * jede Reihe aufsteigend (Ass unten zuerst bzw. oben zuletzt); null, wenn die Hand nicht komplett ist. */
  function rowsOf(hand, lens) {
    var sl = sortLens(lens), pool = {}, i;
    for (i = 0; i < hand.length; i++) { var f = face(hand[i]); (pool[f] || (pool[f] = [])).push(hand[i]); }
    var rows = [];
    function rec(j, minKey) {
      if (j === sl.length) return true;
      var L = sl[j], mk = j > 0 && sl[j - 1] === L ? minKey : 0;
      for (var si = 0; si < 4; si++) {
        for (var st = 1; st <= 15 - L; st++) {
          var key = si * 16 + st;
          if (key < mk) continue;
          var fs = [], ok = true;
          for (var q = 0; q < L; q++) {
            var ff = SUITS[si] + posRank(st + q);
            if (!pool[ff] || !pool[ff].length) { ok = false; break; }
            fs.push(ff);
          }
          if (!ok) continue;
          var row = fs.map(function (x) { return pool[x].shift(); });
          rows.push(row);
          if (rec(j + 1, key)) return true;
          rows.pop();
          for (q = row.length - 1; q >= 0; q--) pool[fs[q]].unshift(row[q]);
        }
      }
      return false;
    }
    return rec(0, 0) ? rows.map(function (r) { return r.slice(); }) : null;
  }
  /* Rest einer Hand ohne die Karten in rows (Handreihenfolge). */
  function restOf(hand, rows) {
    var used = {};
    rows.forEach(function (r) { r.forEach(function (c) { if (c) used[c] = true; }); });
    return hand.filter(function (c) { return !used[c]; });
  }

  /* Beste Verteilung für die Spielhilfe: {missing, rows:[[ID | null (Lücke)], …], rest:[IDs]}. */
  function planOf(hand, lens, decks, extra) {
    var P = prep(lens), caps = capsOf(decks, extra), counts = countsOf(hand), v = vecsOf(P, caps, counts);
    var best = 99, bt = null, i;
    for (i = 0; i < P.asg.length; i++) {
      var a = P.asg[i], d = v[0][a[0]] + v[1][a[1]] + v[2][a[2]] + v[3][a[3]];
      if (d < best) { best = d; bt = a; }
    }
    if (!bt || best >= 99) return { missing: best, rows: [], rest: hand.slice() };
    var pool = {};
    hand.forEach(function (c) { var f = face(c); (pool[f] || (pool[f] = [])).push(c); });
    var rows = [];
    for (var si = 0; si < 4; si++) {
      var sub = P.subs[bt[si]];
      if (!sub.length) continue;
      var tr = suitMiss(counts, si * 15, caps, sub, true);
      for (var j = 0; j < sub.length; j++) rows.push({ L: sub[j], si: si, st: tr.starts[j] });
    }
    rows.sort(function (x, y) { return y.L - x.L || x.si - y.si || x.st - y.st; });
    // Erst die vorhandenen Karten verteilen (Reihe für Reihe), fehlende bleiben null.
    var out = rows.map(function (x) {
      var row = [];
      for (var q = 0; q < x.L; q++) {
        var f = SUITS[x.si] + posRank(x.st + q);
        row.push(pool[f] && pool[f].length ? pool[f].shift() : null);
      }
      return row;
    });
    return { missing: best, rows: out, rest: restOf(hand, out) };
  }

  /* ================= Spiel ================= */

  /* players: [{name, bot}] (2 bis maxPlayers(level)). opts: {rng, level, decks ('auto' | 1 | 1.5 | 2),
   * startSeat, startBy ('random' | 'set' | 'loser' | 'after'), mixed} */
  function createGame(players, opts) {
    opts = opts || {};
    var n = players.length, lid = levelId(opts.level), L = LEVELS[lid];
    if (!(n >= 2 && n <= L.max)) throw new Error('Naurang (' + L.name + ') braucht 2 bis ' + L.max + ' Spieler');
    var rng = opts.rng || defaultRng;
    var decks = deckFor(n, opts.decks, lid);
    var deck = shuffle(buildDeck(decks, rng), rng);
    // 1,5 Decks: welche Bilder es doppelt gibt (für Spielhilfe/Automatik, Abschnitt 4: nur so oft verplanen, wie es sie gibt)
    var extra = decks === 1.5 ? deck.filter(function (c) { return c !== face(c); }).map(face).sort() : null;
    var ps = players.map(function (p) {
      return { name: String(p.name), bot: !!p.bot, hand: [], ready: false, last: null, took: [] };
    });
    for (var k = 0; k < L.hand; k++) for (var i = 0; i < n; i++) ps[i].hand.push(deck.pop());

    var by = opts.startBy, ss = opts.startSeat, start;
    var valid = typeof ss === 'number' && ss % 1 === 0 && ss >= 0 && ss < n;
    if (by !== 'random' && valid) {
      if (by === 'after') start = (ss + 1) % n;
      else { start = ss; by = by === 'loser' ? 'loser' : 'set'; }
    } else {
      start = pickIdx(rng, n);
      by = 'random';
    }
    return {
      game: 'naurang',
      level: lid,
      hand: L.hand,          // Handkarten der Stufe
      lens: L.lens.slice(),  // geforderte Reihen
      players: ps,           // hand, last ({how:'take', card} | {how:'draw'} | null), took (zuletzt offen genommene Bilder)
      decks: decks,          // 1, 1.5 oder 2
      cards: cardsOf(decks),
      extra: extra,          // nur 1,5 Decks: doppelt vorhandene Bilder (sonst null)
      mixed: !!opts.mixed,
      holdStart: false,      // keine Tauschphase
      phase: 'play',         // 'play' → 'over'
      step: 'draw',          // 'draw' → 'discard' → ('finish')
      turn: start,
      startSeat: start,      // wer tatsächlich beginnt
      startBy: by,
      stock: deck,           // verdeckter Stapel, gezogen wird vom Ende
      pile: [],              // offene Ablage, letzte Karte liegt oben
      taken: null,           // in diesem Zug offen genommene Karte (gesperrt)
      drawn: null,           // in diesem Zug verdeckt gezogene Karte (nur für den Zieher)
      turns: 0,              // beendete Züge
      flips: 0,              // wie oft der Stapel umgedreht wurde
      loops: [],             // Fingerabdrücke beim Umdrehen (Schleifen-Erkennung, siehe loopKey)
      stall: false,          // true: die Partie hat sich nachweislich wiederholt (nur dann weicht die Automatik ab)
      turnSeq: 1,            // seq zu Beginn des laufenden Zugs (für eine Uhr pro Zug statt pro Schritt)
      winner: null,
      loser: null,           // gibt es bei Naurang nicht
      draw: false,
      winRows: null,         // Reihen des Siegers
      reveal: null,          // {seat, rows, rest} nach dem Sieg
      seq: 1,
      ev: { seq: 1, t: 'deal', start: start, startBy: by, level: lid, decks: decks, hand: L.hand, lens: L.lens.slice() }
    };
  }

  /* ---------- Hilfsfunktionen ---------- */
  function fail(err) { return { ok: false, err: err }; }
  function validSeat(s, seat) { return typeof seat === 'number' && seat % 1 === 0 && seat >= 0 && seat < s.players.length; }
  function top(s) { return s.pile.length ? s.pile[s.pile.length - 1] : null; }
  function canDraw(s) { return s.stock.length > 0 || s.pile.length > 1; }
  function canTake(s) { return s.pile.length > 0; }
  function clockSeats(s) { return s.phase === 'play' ? [s.turn] : []; }

  function endTurn(s, seat) {
    s.taken = null;
    s.drawn = null;
    s.turns++;
    s.turn = (seat + 1) % s.players.length;
    s.step = 'draw';
  }

  /* ---------- Aktionen ---------- */
  /* Fingerabdruck des Spielstands beim Umdrehen (Hände, Stapel, Ablage, wer dran ist, Bot-Gedächtnis). Wiederholt er
   * sich, dreht sich die Partie nachweislich im Kreis (ohne Mischen kehrt die Ablage in gleicher Reihenfolge zurück). */
  function fnv(str, h) {
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function loopKey(s) {
    var j = JSON.stringify([s.turn, s.stock, s.pile, s.players.map(function (p) { return [p.hand, p.took]; })]);
    return fnv(j, 2166136261) + '.' + fnv(j, 374761393);
  }

  /* Ein einzelner Schritt (ohne seq/ev). Liefert das Ereignis oder {err}. s bleibt bei Fehler unverändert. */
  function doStep(s, seat, a) {
    var p = s.players[seat];

    if (a.t === 'draw') {
      if (s.step !== 'draw') return { err: 'Du hast schon eine Karte' };
      if (!canDraw(s)) return { err: 'Der Stapel ist leer' };
      var flip = false;
      if (!s.stock.length) {
        // alle offenen Karten außer der obersten ungemischt umdrehen: die unterste liegt dann oben
        var t = s.pile.pop();
        s.stock = s.pile.reverse();
        s.pile = [t];
        s.flips++;
        flip = true;
      }
      var c = s.stock.pop();
      p.hand.push(c);
      s.drawn = c;
      s.taken = null;
      s.step = 'discard';
      p.last = { how: 'draw' };
      if (flip) {
        var key = loopKey(s);
        var loops = s.loops || (s.loops = []);
        if (loops.indexOf(key) >= 0) s.stall = true;
        else loops.push(key);
      }
      var ev = { t: 'draw', seat: seat, card: c, stock: s.stock.length };
      if (flip) ev.flip = true;
      return ev;
    }

    if (a.t === 'take') {
      if (s.step !== 'draw') return { err: 'Du hast schon eine Karte' };
      if (!canTake(s)) return { err: 'Keine offene Karte' };
      var tc = s.pile.pop();
      p.hand.push(tc);
      s.taken = tc;
      s.drawn = null;
      s.step = 'discard';
      p.last = { how: 'take', card: tc };
      p.took.push(face(tc));
      if (p.took.length > 8) p.took.shift();
      return { t: 'take', seat: seat, card: tc };
    }

    if (a.t === 'discard') {
      if (s.step !== 'discard') return { err: s.step === 'draw' ? 'Erst ziehen oder die offene Karte nehmen' : 'Drück „Fertig“' };
      var card = a.card;
      if (typeof card !== 'string' || p.hand.indexOf(card) < 0) return { err: 'Karte nicht auf der Hand' };
      if (s.taken && face(card) === face(s.taken)) return { err: 'Die genommene Karte darfst du nicht gleich wieder ablegen' };
      p.hand.splice(p.hand.indexOf(card), 1);
      s.pile.push(card);
      var ti = p.took.indexOf(face(card));
      if (ti >= 0) p.took.splice(ti, 1);
      var dev = { t: 'discard', seat: seat, card: card };
      if (rowsOf(p.hand, s.lens)) {
        s.step = 'finish';
        s.taken = null;
        s.drawn = null;
        dev.complete = true;
        dev.next = seat;
        return dev;
      }
      endTurn(s, seat);
      dev.next = s.turn;
      return dev;
    }

    if (a.t === 'finish') {
      if (s.step !== 'finish') return { err: 'Deine Reihen sind noch nicht komplett' };
      var rows = rowsOf(p.hand, s.lens);
      if (!rows) return { err: 'Deine Reihen sind noch nicht komplett' };
      var rest = restOf(p.hand, rows);
      s.phase = 'over';
      s.winner = seat;
      s.loser = null;
      s.turn = -1;
      s.turns++;
      s.winRows = rows;
      s.reveal = { seat: seat, rows: rows.map(function (r) { return r.slice(); }), rest: rest.slice() };
      return { t: 'finish', seat: seat, rows: rows.map(function (r) { return r.slice(); }), rest: rest, over: true, winner: seat };
    }

    return { err: 'Ungültige Aktion' };
  }

  function applyAction(s, seat, a) {
    if (!a || typeof a !== 'object') return fail('Ungültige Aktion');
    if (!validSeat(s, seat)) return fail('Ungültiger Platz');
    if (s.phase !== 'play') return fail('Runde ist vorbei');
    if (seat !== s.turn) return fail('Du bist nicht dran');

    if (a.t === 'auto') {
      // Zeitablauf (Abschnitt 3): den ganzen restlichen Zug auf einmal – ziehen/nehmen, ablegen und bei kompletter
      // Hand „Fertig“. Ein Aufruf = ein Zeitablauf; ev = letzter Schritt, die früheren stehen in ev.steps.
      var steps = [], turns = s.turns, x, e;
      while (s.phase === 'play' && s.turn === seat && s.turns === turns && (x = autoStep(s, seat))) {
        e = doStep(s, seat, x);
        if (e.err) break;   // kommt nicht vor: autoStep schlägt nur gültige Schritte vor
        steps.push(e);
      }
      if (!steps.length) return fail('Ungültige Aktion');
      var last = steps.pop();
      if (steps.length) last.steps = steps;
      return bump(s, last);
    }

    var ev = doStep(s, seat, a);
    if (ev.err) return fail(ev.err);
    return bump(s, ev);
  }
  /* Wie bump, merkt sich aber den Beginn jedes Zugs (s.turnSeq): ziehen → ablegen → „Fertig“ ist EIN Zug. */
  function bump(s, ev) {
    s.seq++;
    ev.seq = s.seq;
    s.ev = ev;
    if (s.phase !== 'play' || ev.t === 'discard' && !ev.complete) s.turnSeq = s.seq;
    return { ok: true };
  }

  /* ---------- Abfragen ---------- */
  /* Was darf `seat` gerade tun? Dazu die Spielhilfe (fehlende Karten, erkannte Reihen) für die eigene Hand. */
  function options(s, seat) {
    var o = {
      myTurn: false, step: null, canDraw: false, canTake: false, take: null, canDiscard: false, discardable: [],
      locked: null, drawn: null, canFinish: false, missing: null, rows: [], rest: []
    };
    if (!validSeat(s, seat)) return o;
    var hand = s.players[seat].hand, pl = planOf(hand, s.lens, s.decks, s.extra);
    o.missing = pl.missing;
    o.rows = pl.rows;
    o.rest = pl.rest;
    if (s.phase !== 'play' || s.turn !== seat) return o;
    o.myTurn = true;
    o.step = s.step;
    if (s.step === 'draw') {
      o.canDraw = canDraw(s);
      o.canTake = canTake(s);
      o.take = top(s);
    } else if (s.step === 'discard') {
      o.canDiscard = true;
      o.locked = s.taken;
      o.drawn = s.drawn;
      o.discardable = hand.filter(function (c) { return !s.taken || face(c) !== face(s.taken); });
    } else if (s.step === 'finish') {
      o.canFinish = true;
    }
    return o;
  }

  function legalActions(s, seat) {
    var acts = [];
    if (s.phase !== 'play' || !validSeat(s, seat) || seat !== s.turn) return acts;
    if (s.step === 'draw') {
      if (canDraw(s)) acts.push({ t: 'draw' });
      if (canTake(s)) acts.push({ t: 'take' });
    } else if (s.step === 'discard') {
      s.players[seat].hand.forEach(function (c) {
        if (!s.taken || face(c) !== face(s.taken)) acts.push({ t: 'discard', card: c });
      });
    } else if (s.step === 'finish') acts.push({ t: 'finish' });
    return acts;
  }

  /* Sicht eines Spielers: eigene Hand ja, fremde Hände und Stapel nie (außer der Hand des Siegers nach dem Ende).
   * seat = -1: Zuschauer. */
  function viewFor(s, seat) {
    var ev = JSON.parse(JSON.stringify(s.ev));
    var hide = function (e) { if (e && e.t === 'draw' && e.seat !== seat) delete e.card; };
    hide(ev);
    if (ev && ev.steps) ev.steps.forEach(hide);
    var over = s.phase === 'over';
    return {
      game: 'naurang',
      phase: s.phase,
      level: s.level,
      hand: s.hand,
      lens: s.lens.slice(),
      decks: s.decks,
      cards: s.cards,
      mixed: !!s.mixed,
      you: seat,
      turn: s.turn,
      clock: clockSeats(s),
      step: s.phase === 'play' ? s.step : null,
      startSeat: s.startSeat,
      startBy: s.startBy,
      stock: s.stock.length,
      pile: s.pile.length,
      top: top(s),
      taken: s.taken,
      flips: s.flips,
      turns: s.turns,
      turnSeq: s.turnSeq,
      winner: s.winner,
      loser: s.loser,
      draw: !!s.draw,
      reveal: s.reveal ? JSON.parse(JSON.stringify(s.reveal)) : null,
      seq: s.seq,
      ev: ev,
      players: s.players.map(function (p, i) {
        return {
          name: p.name,
          bot: p.bot,
          n: p.hand.length,
          hand: i === seat || (over && i === s.winner) ? p.hand.slice() : null,
          ready: p.ready,
          last: p.last ? JSON.parse(JSON.stringify(p.last)) : null
        };
      }),
      my: validSeat(s, seat) ? options(s, seat) : null
    };
  }

  /* ---------- Automatik (Zeitablauf) und Bots ---------- */
  /* Senkt die offene Karte die Zahl der fehlenden Karten (beste Ablage danach, ohne die genommene)? */
  function takeHelps(s, hand, t) {
    var now = missing(hand, s.lens, s.decks, s.extra);
    if (now === 0) return false;
    var h2 = hand.concat([t]), sc = discardScores(h2, s.lens, s.decks, t, s.extra), best = 99;
    for (var i = 0; i < sc.length; i++) if (sc[i].m < best) best = sc[i].m;
    return best < now;
  }
  function drawStep(s, seat) {
    var t = top(s);
    if (t && takeHelps(s, s.players[seat].hand, t)) return { t: 'take' };
    if (canDraw(s)) return { t: 'draw' };
    return canTake(s) ? { t: 'take' } : null;
  }

  /* Sicherheitsnetz gegen Endlosschleifen. Ohne Mischen kehrt die Ablage in derselben Reihenfolge zurück; mit festen
   * Regeln kann so dieselbe Karte immer beim Falschen landen und die Partie endet nie.
   *  - Bots: ab STALL_FLIPS Umdrehungen wählen sie unter gleich guten Ablagekarten per Prüfsumme aus seq, Platz und
   *    Bild (gleicher Zustand → gleicher Zug, kein Zufallsgenerator); ab STALL_FLIPS2 Umdrehungen geben sie jeden
   *    dritten Zug auch eine Karte her, die eine Lücke mehr kostet.
   *  - Automatik (Zeitablauf eines Menschen): hält sich streng an Abschnitt 4 (worstCard). Erst wenn sich der
   *    Spielstand beim Umdrehen nachweislich wiederholt hat (s.stall, siehe loopKey) – die Partie also sonst nie
   *    enden würde –, greift dasselbe Netz wie bei den Bots. */
  var STALL_FLIPS = 3, STALL_FLIPS2 = 6;
  function mix(seq, seat, f) {
    var h = 2166136261 ^ (seq * 977 + seat * 131);
    for (var i = 0; i < f.length; i++) { h ^= f.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
    return h >>> 0;
  }
  function chooseDiscard(s, seat, bot) {
    var sc = discardScores(s.players[seat].hand, s.lens, s.decks, s.taken, s.extra);
    if (!sc.length) return null;
    var i, best = null, bm = 99;
    for (i = 0; i < sc.length; i++) if (sc[i].m < bm) bm = sc[i].m;
    if (bot ? (s.flips || 0) >= STALL_FLIPS : s.stall) {
      var lim = bm;
      if ((bot ? s.flips >= STALL_FLIPS2 : true) && bm > 0 && mix(s.seq, seat, '#') % 3 === 0) lim = bm + 1;
      var hb = -1;
      for (i = 0; i < sc.length; i++) {
        if (sc[i].m > lim) continue;
        var hv = mix(s.seq, seat, sc[i].face);
        if (hv > hb) { hb = hv; best = sc[i]; }
      }
      return best.id;
    }
    var bd = 0;
    for (i = 0; i < sc.length; i++) {
      var x = sc[i];
      if (x.m !== bm) continue;
      var dx = bot ? danger(s, seat, x.face) : 0;
      if (!best || dx < bd || (dx === bd && better(x, best))) { best = x; bd = dx; }
    }
    return best.id;
  }

  /* Nächster Einzelschritt der Automatik (Abschnitt 3): offene Karte nehmen, wenn sie hilft, sonst ziehen;
   * unwichtigste Karte ablegen (worstCard); Hand komplett → „Fertig“. Nur für den Platz am Zug, sonst null. */
  function autoStep(s, seat) {
    if (s.phase !== 'play' || !validSeat(s, seat) || seat !== s.turn) return null;
    if (s.step === 'finish') return { t: 'finish' };
    if (s.step === 'draw') return drawStep(s, seat);
    var c = chooseDiscard(s, seat, false);
    return c ? { t: 'discard', card: c } : null;
  }
  /* Zug bei Zeitablauf: {t:'auto'} spielt den ganzen restlichen Zug (net.js ruft autoAction pro Zeitablauf genau
   * einmal); im Schritt 'finish' einfach {t:'finish'}. Nur für den Platz am Zug, sonst null. */
  function autoAction(s, seat) {
    if (s.phase !== 'play' || !validSeat(s, seat) || seat !== s.turn) return null;
    if (s.step === 'finish') return { t: 'finish' };
    if (s.step === 'draw' && !canDraw(s) && !canTake(s)) return null;
    return { t: 'auto' };   // die eigentliche Wahl trifft applyAction Schritt für Schritt mit autoStep
  }

  /* Gefahr einer Ablagekarte für den nächsten Spieler: passt sie zu dem, was er zuletzt offen genommen hat? */
  function danger(s, seat, f) {
    var nx = s.players[(seat + 1) % s.players.length], si = f.charAt(0), r = rank(f), v = 0;
    (nx.took || []).forEach(function (g) {
      if (g.charAt(0) !== si) return;
      var d = dist(r, rank(g));
      if (d <= 1) v += 2; else if (d === 2) v += 1;
    });
    return v;
  }
  /* Bot: Schritt für Schritt wie die Automatik, mit etwas Gedächtnis beim Ablegen (deterministisch, rng wird nicht
   * gebraucht). */
  function botAction(s, seat) {
    if (s.phase !== 'play' || !validSeat(s, seat) || seat !== s.turn) return null;
    if (s.step === 'finish') return { t: 'finish' };
    if (s.step === 'draw') return drawStep(s, seat);
    var c = chooseDiscard(s, seat, true);
    return c ? { t: 'discard', card: c } : null;
  }

  /* Keine Tauschphase – nur der Vollständigkeit halber (gleiche Schnittstelle wie KarmaEngine). */
  function startPlay() { return fail('Keine Tauschphase'); }

  return {
    id: 'naurang',
    SUITS: SUITS, DECKS: DECKS, DECK_OPTS: DECK_OPTS, LEVELS: LEVELS, LEVEL_IDS: LEVEL_IDS, MAX_PLAYERS: MAX_PLAYERS,
    rank: rank, suit: suit, face: face, isJoker: isJoker, isRedJoker: isRedJoker, isBlackJoker: isBlackJoker,
    fullDeck: fullDeck, buildDeck: buildDeck, cardsOf: cardsOf,
    decksFor: decksFor, deckFor: deckFor, deckOk: deckOk, maxPlayers: maxPlayers,
    createGame: createGame, applyAction: applyAction, viewFor: viewFor, options: options,
    legalActions: legalActions, clockSeats: clockSeats, botAction: botAction, autoAction: autoAction, autoStep: autoStep,
    startPlay: startPlay, STALL_FLIPS: STALL_FLIPS, STALL_FLIPS2: STALL_FLIPS2,
    rowsOf: rowsOf, missing: missing, worstCard: worstCard, planOf: planOf
  };
});
