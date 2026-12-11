/* Durak-Tisch (DESIGN.md 5.4 Tisch, 3 Gesten, 4.2 Ereignisse, 4.4 Spielende, 5.5 Endkarte).
 * Eigener Bildschirm #durak im Spiel – der KARMA-Tisch (#game) bleibt unberührt. app.js ruft DurakTisch(K) einmal
 * auf und reicht seine Werkzeuge (K: el, $, rectOf, flatRect, cardFace, Snd, Hap, toast, startPress …) herein.
 * Die Sicht kommt aus DurakEngine.viewFor (siehe Kopf von durak.js); gezogen wird nur über session.act().
 *
 * Grundsätze wie in app.js: Rendern ist idempotent. Animiert wird nur, wenn view.seq um genau 1 steigt; dann zeigt
 * der Tisch bis zur Landung einen Zwischenstand (ov), danach den echten Stand. Ein Tipp irgendwo kürzt (hurry 4)
 * und gibt die Bedienung sofort frei (ov.held). Die „Momente“ (Trumpf geschlagen, Mauer, letzte Karte …) leitet
 * der Client aus dem Ereignis ab – für alle gleich, ohne zu raten (DESIGN.md 4.1, wie „Vierling“ bei KARMA). */
var DurakTisch = function (K) {
  'use strict';
  var D = window.DurakEngine, J = K.J, Snd = K.Snd, Hap = K.Hap, doc = document;
  if (!D || !J) return null;
  var $ = K.$, el = K.el, clear = K.clear, drop = K.drop, rectOf = K.rectOf, flatRect = K.flatRect, svgUse = K.svgUse, suitSvg = K.suitSvg;

  var SUIT_NAME = { S: 'Pik', H: 'Herz', D: 'Karo', C: 'Kreuz' };
  var SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };
  /* Anheben in der Hand (Anteil der Kartenhöhe, Skala) – wie bei KARMA (DESIGN.md 3) */
  var LIFT = { ok: [-.10, 1], sel: [-.21, 1.06], tgt: [-.14, 1.02] };
  var LIFT_SCROLL = { ok: [-.08, 1], sel: [-.15, 1.04], tgt: [-.11, 1.02] };

  var cur = null;            // zuletzt gezeigter Snapshot
  var active = false;
  var ov = null;             // Anzeige-Zwischenstand während einer Animation (siehe disp)
  var sel = null;            // Auswahl beim Verteidigen: {card} (Karte zuerst) | {on} (Ziel zuerst) | {shove: true}
  var pend = null;           // gesendeter, noch unbestätigter eigener Zug {seq, after, t, card, on, wrap}
  var optSeen = {};          // eigene Karten, die schon vorläufig liegen: deren Ereignis fliegt nicht noch einmal
  var clones = {};           // Flug-Klone je Karte, die nach der Landung noch ausfedern (Bito/Nehmen räumt sie weg)
  var handNodes = {}, handOrder = [], handTf = {}, handStep = 0, handScrolls = false, incoming = {};
  var slots = [], cardNodes = {}, fieldGeo = null, fieldN = 0;
  var chips = {}, chipSig = {};
  var arrowB = null, shaftB = null, headB = null, arrowKey = '';
  var wordNode = null, stampNode = null;
  var overShown = false, overAt = 0, overTimer = 0, endRun = null, scratchSeq = -1;
  var turnKey = '', tickSec = '', boutNotes = 0, chain = 0;
  var tips = {};
  var relief = false;        // Spannung: nach Bito/Nehmen eine Stufe tiefer, bis wieder Karten liegen (DESIGN.md 4.7)
  var lastBito = [];         // Karten des letzten Bito (öffentlich, alle haben sie gesehen) – Lupe auf der Ablage
  var pipsEl = $('dkPips');   // Paar-Zähler: steht im Feld direkt unter den Reihen (überlebt das Leeren des Felds)
  try { tips = JSON.parse(K.lsGet('karma.tips') || '{}') || {}; } catch (e) { tips = {}; }

  /* ---------- kleine Helfer ---------- */
  function rank(c) { return D.rank(c); }
  function suit(c) { return D.suit(c); }
  function face(id, extra) { return K.cardFace(id, extra); }
  function back(extra) { return K.cardBack(extra); }
  function view() { return cur && cur.stage === 'game' ? cur.view : null; }
  function nameOf(v, s) { return v.players[s] ? short(v.players[s].name) : '?'; }
  function short(n) { return String(n || '').replace(/^Bot /, ''); }
  function hash(s) { var h = 7; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  /* Angriffskarte liegt leicht schräg (±2°, aus der Karten-ID – bei allen gleich), die Abwehr +7° */
  function tiltOf(id) { return ((hash(id) % 41) - 20) / 10; }
  function isTrump(v, c) { return suit(c) === v.trump; }
  function visible() { return doc.visibilityState !== 'hidden'; }
  function screenOn() { return active && doc.body.getAttribute('data-screen') === 'game'; }
  function sortHand(ids, trump) {
    return ids.slice().sort(function (x, y) {
      var tx = suit(x) === trump ? 1 : 0, ty = suit(y) === trump ? 1 : 0;
      return tx - ty || SUIT_ORDER[suit(x)] - SUIT_ORDER[suit(y)] || rank(x) - rank(y);
    });
  }
  function center(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
  function box(c, w) { return { x: c.x - w / 2, y: c.y - w * 0.7, w: w, h: w * 1.4 }; }
  function cardW() { return L().cw; }
  function fw() { return fieldGeo ? fieldGeo.fw : 60; }

  /* ---------- Gemessene Lage (DESIGN.md 10.7) ----------
   * Feldgröße, Kartenbreite, Handbreite, Band und Chip-Mitten werden EINMAL gemessen und gemerkt – neu erst nach
   * einer Größenänderung, einem Sitzwechsel oder wenn die eigene Hand verschwindet (raus). So liest render() kein
   * Layout zwischen seinen Schreibzugriffen, und der Pfeil misst keine Chips, die gerade federn. */
  var lay = null, layKey = '';
  function L() {
    if (lay) return lay;
    var f = $('dkField'), fr = rectOf(f), bd = rectOf($('dkBand'));
    lay = { W: f.clientWidth, H: f.clientHeight, x: fr.x, y: fr.y, cw: $('dkCw').offsetWidth || 64, hw: $('dkHandScroll').clientWidth, root: rectOf($('durak')), band: bd, chip: {} };
    for (var s in chips) {
      var c = chips[s];
      if (!c.parentNode) continue;
      /* Mitte ohne die Federn des Avatars (Verteidiger 1,15×, Nicken) */
      var r = rectOf(c._av), b = c._av._jb;
      lay.chip[s] = { x: r.x + r.w / 2 - (b ? b.p.x : 0), y: r.y + r.h / 2 - (b ? b.p.y : 0), w: c._av.offsetWidth };
    }
    /* Meldungen (toast) stehen über dem Band – nicht auf den Gegnern */
    if (bd.h) doc.documentElement.style.setProperty('--dkt', Math.round(window.innerHeight - bd.y + 8) + 'px');
    return lay;
  }
  function relayout() { lay = null; }

  /* ---------- Anzeigezustand ----------
   * ov (während Animationen): table (Feld wie gezeigt), fhide {Karte} (noch im Flug), hhide {Karte} (Hand: noch
   * unterwegs), hold {Sitz: n} (Karten, die zum Gegner noch fliegen), stock, disc (Zähler wie gezeigt),
   * roles (Rollen des alten Stands), held (Bedienung ruht, bis die Karte liegt), tc (Trumpfkarte noch zu sehen) */
  function disp() {
    var v = cur.view, me = v.you, o = ov || {}, p = v.players[me];
    var roles = o.roles || { attacker: v.attacker, defender: v.defender, taking: v.taking, done: v.done || {}, clock: v.clock || [] };
    var table = o.table || v.table, fhide = {}, hhide = {}, k;
    for (k in (o.fhide || {})) fhide[k] = 1;
    for (k in (o.hhide || {})) hhide[k] = 1;
    if (pend && pend.card && !o.table) {
      hhide[pend.card] = 1;
      if (pend.t === 'beat') table = table.map(function (x) { return x.a === pend.on && !x.d ? { a: x.a, d: pend.card, by: x.by, pend: true } : x; });
      else if (table.every(function (x) { return x.a !== pend.card && x.d !== pend.card; })) table = table.concat([{ a: pend.card, d: null, by: me, pend: true }]);
      if (!pend.landed) fhide[pend.card] = 1;
    }
    var my = o.held || v.phase !== 'play' ? null : v.my;
    return {
      v: v, me: me, p: p, roles: roles, table: table, fhide: fhide, my: my,
      hand: sortHand(p.hand.filter(function (c) { return !hhide[c]; }), v.trump),
      stock: o.stock != null ? o.stock : v.stock,
      disc: o.disc != null ? o.disc : v.discard,
      hold: o.hold || {},
      tc: o.tc != null ? o.tc : v.stock > 0,
      deal: !!o.deal, tpw: !!o.tpw,
      sweep: o.sweep || ''      // 'bita' | 'took', solange die Karten vom Feld gehen
    };
  }
  function countOf(d, seat) {
    var n = d.v.players[seat].n - (d.hold[seat] || 0);
    return n < 0 ? 0 : n;
  }
  /* Was ich gerade tun soll (für Kopfleiste, Band und Signal) */
  function myNeed(d) {
    var my = d.my;
    if (!my) return '';
    if (my.canAttack) return 'attack';
    if (my.role === 'defender' && d.v.table.length && !d.v.taking && d.v.unbeaten > 0) return 'defend';
    if (my.canDone) return 'done';
    if (my.canThrow) return 'throw';
    return '';
  }

  /* ---------- Von selbst „Fertig“ (mit Spielhilfe) ----------
   * Die Engine verlangt „fertig“ von jedem Angreifer mit Karten (sonst verriete das Spiel die Hand). Passt bei mir
   * nichts mehr, sagt es der Client nach 0,9–1,8 s (zufällig, damit niemand daraus etwas liest) selbst; das Band
   * zeigt „Nichts passt“, der Knopf füllt sich bis dahin. Ohne Spielhilfe bleibt es beim Tippen. */
  var autoT = 0, autoKey = '', autoMs = 0;
  function autoWant() {
    var v = cur && cur.view, my = v && v.my, info = v && cur.lobby && cur.lobby.players[v.you];
    /* abwesend (net.js p.idle): der Bot des Hosts spielt – der Client sagt dann nichts von selbst */
    if (info && info.idle) return false;
    return !!(K.help() && v && v.phase === 'play' && my && my.canDone && my.role !== 'defender' &&
      !(my.canThrow && my.throwable && my.throwable.length) && !endRun);
  }
  function autoPlan() {
    var want = autoWant(), key = want ? cur.code + ':' + cur.view.seq : '';
    if (key === autoKey || (!want && autoKey.indexOf('sent:') === 0)) return;
    clearTimeout(autoT); autoT = 0; autoKey = key;
    if (!want) return;
    autoMs = 900 + Math.floor(Math.random() * 900);
    autoT = setTimeout(function () {
      autoT = 0;
      if (autoKey !== key || !autoWant() || !canAct()) return;
      autoKey = 'sent:' + key;
      send({ t: 'done', auto: true }, null);   // auto: zählt beim Host nicht als eigener Zug (net.js noteOwn)
    }, autoMs);
  }
  function autoOn() { return !!autoKey && autoKey.indexOf('sent:') !== 0; }
  function autoStop() { clearTimeout(autoT); autoT = 0; autoKey = ''; }

  /* ---------- Rendern ---------- */
  function render() {
    if (!cur || !cur.view) return;
    autoPlan();
    var d = disp();
    renderTop(d);
    renderOpps(d);
    renderStrip(d);
    renderField(d);
    renderBand(d);
    renderHand(d);
    renderActs(d);
    renderArrow(d);
    renderOver(d);
    if (K.tension) K.tension(tension(d));
    tick();
  }
  /* ---------- Spannung (DESIGN.md 4.7) ----------
   * 1: Stapel 6–12 oder ≥ 3 Paare · 2: Stapel 1–5, leer oder ≥ 5 Paare · 3: Stapel leer und ≤ 3 Spieler mit Karten oder
   * jemand hat nur noch 1 Karte. Nach Bito oder Nehmen eine Stufe tiefer, bis wieder angegriffen wird. */
  function tension(d) {
    var v = d.v, st = d.stock, pairs = d.table.length, lv = 0, act = 0, one = false;
    if (v.phase !== 'play' || d.deal) return 0;
    v.players.forEach(function (p, s) { if (p.out) return; var n = countOf(d, s); if (n > 0) act++; if (n === 1) one = true; });
    if (st <= 12 || pairs >= 3) lv = 1;
    if (st <= 5 || pairs >= 5) lv = 2;
    if (st <= 0 && (act <= 3 || one)) lv = 3;
    if (v.table.length) relief = false;
    if (relief && lv > 0) lv--;
    return lv;
  }

  function renderTop(d) {
    var v = d.v, t = $('dkTurn'), x = $('dkTurnText'), r = d.roles, txt, me = d.me, mine = false;
    var plate = cur.code || '';
    if ($('dkCode').textContent !== plate) $('dkCode').textContent = plate;
    var need = myNeed(d);
    /* Die Kopfleiste nennt die Lage aus Sicht des Tischs; meine Rolle steht im Band über der Hand (kein Text doppelt) */
    var A = short(nameOf(v, r.attacker)), Df = short(nameOf(v, r.defender));
    /* Spielende: Bis der Stempel fällt, bleibt die alte Zeile stehen – der Stempel verrät den Durak, nicht die Kopfleiste.
     * Danach nennt sie den Durak nicht noch einmal (das tun Stempel und Endkarte) */
    if (v.phase === 'over' && endRun && !endRun.done) txt = x.textContent;
    else if (v.phase === 'over') txt = v.draw || v.loser == null ? 'Unentschieden' : 'Runde vorbei';
    else if (d.deal) txt = 'Es wird gegeben …';
    else if (d.sweep) txt = d.sweep === 'bita' ? 'Alles geschlagen' : r.defender === me ? 'Du nimmst' : Df + ' nimmt';
    /* abwesend: Wird auf mich gewartet, spielt der Bot – kein Gold, das Band sagt, wie es zurückgeht */
    else if (need && meAway(d)) txt = 'Bot spielt für dich';
    /* raus: Das sagt das Schild unten – oben steht weiter die Lage am Tisch */
    else if (r.defender === me && r.taking) {
      /* Ich nehme (steht im Band): oben steht, wer noch nachlegen darf */
      var w = r.clock.filter(function (s) { return s !== me; });
      txt = w.length === 1 ? short(nameOf(v, w[0])) + ' legt nach …' : w.length ? 'Die anderen legen nach …' : 'Du nimmst';
    }
    else if (r.defender === me) { txt = A + ' greift an'; mine = need === 'defend'; }
    else if (r.attacker === me && !d.table.length) { txt = 'Angriff auf ' + Df; mine = true; }
    else if (need === 'done') { txt = r.taking ? Df + ' nimmt' : 'Alles geschlagen'; mine = !autoOn(); }
    else if (r.taking) txt = Df + ' nimmt';
    else if (r.attacker === me) txt = Df + ' verteidigt';
    else txt = A + ' greift ' + Df + ' an';
    if (x.textContent !== txt) x.textContent = txt;
    t.className = 'tbar' + (mine && v.phase === 'play' ? ' me' : '') + (r.defender === me && v.phase === 'play' && !d.p.out ? ' def' : '');
    /* Trumpf-Pille: Farbsymbol, ab Spielbeginn immer da – auch bei leerem Stapel */
    /* Trumpf-Pille: die Trumpfkarte in klein, quer gelegt (Wert oben links, Farbe groß). Nach dem Austeilen fliegt
     * sie vom Stapel hinein (ov.tpw), bis dahin ist die Pille leer. */
    var tp = $('dkTrump'), key = v.trumpCard + (d.deal || d.tpw ? '-' : '');
    if (tp._k !== key) {
      tp._k = key;
      tp.className = 'dk-trump' + (v.trump === 'H' || v.trump === 'D' ? ' red' : '') + (d.deal || d.tpw ? ' wait' : '');
      var rk = face(v.trumpCard).querySelector('.rk');
      tp.innerHTML = '<span class="tp-c"><b class="tp-r">' + (rk ? rk.textContent : '') + '</b>' + suitSvg(v.trump) + '</span>';
      tp.setAttribute('aria-label', 'Trumpf: ' + SUIT_NAME[v.trump]);
    }
  }

  /* --- Gegner: Chips (Avatar mit Rollenring, Kartenfächer, Zähler, Zugzeit-Ring) --- */
  function sides(k) {
    if (K.isWide()) return k <= 6 ? 0 : 1;
    if (k <= 3) return 0;
    return k <= 5 ? 1 : 2;
  }
  function chipNode(seat, p) {
    var c = chips[seat];
    if (c && c._name === p.name) return c;
    c = el('div', 'dkc');
    c._name = p.name;
    /* neuer Chip für diesen Platz (anderer Spieler, etwa nach der Revanche): Rolle neu zeichnen */
    delete chipSig[seat];
    if (chips[seat]) drop(chips[seat]);
    c.setAttribute('data-seat', seat);
    var av = el('div', 'dkc-av');
    av.style.setProperty('--av-h', K.avatarHue(p.name));
    var fan = el('span', 'dkc-fan');
    for (var i = 0; i < 6; i++) fan.appendChild(el('i', 'dkc-b'));
    c.appendChild(fan);
    c.appendChild(el('span', 'dkc-pud'));
    if (p.bot) av.innerHTML = svgUse('i-bot');
    else av.appendChild(el('span', 'av-l', (p.name.charAt(0) || '?').toUpperCase()));
    var clk = el('span', 'dkc-clk');
    clk.innerHTML = '<i class="h r"><b></b></i><i class="h l"><b></b></i>';
    av.appendChild(clk);
    av.appendChild(el('span', 'dkc-role'));
    av.appendChild(el('span', 'dkc-n'));
    av.appendChild(el('span', 'dkc-pen'));
    var ib = el('span', 'dkc-idle');
    ib.innerHTML = svgUse('i-bot');
    av.appendChild(ib);
    c.appendChild(av);
    c.appendChild(el('span', 'dkc-name', short(p.name)));
    c._av = av; c._fan = fan; c._n = av.querySelector('.dkc-n'); c._role = av.querySelector('.dkc-role'); c._clk = clk;
    chips[seat] = c;
    return c;
  }
  function renderOpps(d) {
    var v = d.v, n = v.players.length, k = n - 1, sd = sides(k), top = $('dkTop'), L = $('dkL'), R = $('dkR');
    var want = { top: [], L: [], R: [] }, i;
    if ($('dkTable').getAttribute('data-k') !== String(k)) $('dkTable').setAttribute('data-k', k);
    for (i = 0; i < k; i++) {
      var seat = (d.me + 1 + i) % n;
      /* im Uhrzeigersinn: der Nächste sitzt links (unten), dann hinauf, oben herum und rechts herunter */
      var where = i < sd ? 'L' : i >= k - sd ? 'R' : 'top';
      want[where].push(seat);
    }
    want.L.reverse();
    /* Sitzordnung geändert → Lage neu messen */
    var key = want.top.join(',') + '|' + want.L.join(',') + '|' + want.R.join(',') + '|' + (K.isWide() ? 1 : 0);
    if (key !== layKey) { layKey = key; relayout(); }
    [[top, want.top], [L, want.L], [R, want.R]].forEach(function (pair) {
      var host = pair[0], list = pair[1];
      list.forEach(function (seat, j) {
        var c = chipNode(seat, v.players[seat]);
        syncChip(c, d, seat);
        if (host.children[j] !== c) host.insertBefore(c, host.children[j] || null);
      });
      while (host.children.length > list.length) host.removeChild(host.lastChild);
    });
    for (var s in chips) if (+s >= n) { drop(chips[s]); delete chips[s]; }
  }
  function syncChip(c, d, seat) {
    var v = d.v, p = v.players[seat], r = d.roles, info = cur.lobby && cur.lobby.players[seat] || {};
    /* Nach dem Stempel hat niemand mehr eine Rolle: Den Durak markiert nur noch seine Strafe (bzw. der Stempel),
     * kein blauer Ring und kein Schild daneben. Die Plätze der anderen bleiben stehen. */
    var calm = v.phase === 'over' && (!endRun || endRun.done);
    var role = p.out ? 'out' : calm ? 'idle' : seat === r.defender ? 'def' : seat === r.attacker ? 'atk' : 'thr';
    var done = !calm && !!(r.done && r.done[seat]) && !p.out && role !== 'def';
    var taking = role === 'def' && r.taking;
    var off = !p.bot && (info.online === false || !!info.left);
    var n = countOf(d, seat), lost = v.phase === 'over' && v.loser === seat;
    var pen = cur.room && cur.room.lastDurak === seat && (v.phase !== 'over' || !endRun || endRun.done);
    /* Abwesend (net.js p.idle): ein Bot spielt für ihn – kleines Roboter-Symbol unten links, einmal die Sprechblase */
    var idle = !p.bot && !!info.idle && !info.left && !p.out;
    if (idle && !c._idle && v.phase === 'play' && !endRun) setTimeout(function () { idleBubble(seat); }, 2400);   // nach dem Zeitablauf-Toast
    c._idle = idle;
    var cls = 'dkc ' + role + (done ? ' done' : '') + (taking ? ' taking' : '') + (off ? ' off' : '') + (info.auto || info.left ? ' auto' : '') + (idle ? ' idle' : '') +
      (lost ? ' lost' : '') + (pen ? ' pen' : '') + (v.phase === 'play' && d.roles.clock.indexOf(seat) >= 0 && !d.deal ? ' wait' : '');
    if (c.className !== cls) c.className = cls;
    var sig = role + '|' + (done ? 1 : 0) + '|' + (taking ? 1 : 0) + '|' + p.place;
    if (chipSig[seat] !== sig) {
      chipSig[seat] = sig;
      var ic = p.out ? '' : done ? 'i-check' : taking ? 'i-take' : role === 'def' ? 'i-shield' : role === 'atk' ? 'i-sword' : '';
      c._role.innerHTML = p.out ? '<b>' + p.place + '</b>' : ic ? svgUse(ic) : '';
      /* Verteidiger sitzt 1,15× größer (Feder lift) */
      J.to(J.body(c._av), { s: role === 'def' ? 1.15 : 1 }, 'lift');
    }
    var ns = String(n);
    if (c._n.textContent !== ns && !c._rolling) c._n.textContent = ns;
    var fanN = Math.min(6, Math.max(0, n));
    if (c._fanN !== fanN) { c._fanN = fanN; c._fan.setAttribute('data-n', fanN); }
    c.setAttribute('aria-label', short(p.name) + ': ' + n + ' Karten' + (role === 'def' ? ', verteidigt' : role === 'atk' ? ', greift an' : '') + (p.out ? ', raus, Platz ' + p.place : ''));
  }
  function idleBubble(seat) {
    var v = view(), G = L().chip[seat];
    if (!v || !G || !v.players[seat] || !active) return;
    bubble(G.x, G.y + G.w / 2 + 34, 'Bot spielt für ' + short(v.players[seat].name), 1600);
  }
  /* Bin ich abwesend (Zeitabläufe in zwei Durchgängen ohne eigene Aktion), sagt das Band es mir – ein Tipp darauf,
   * und ich spiele wieder selbst. Nach dem Tipp 3 s Ruhe, bis der Host es bestätigt hat. */
  var awayOff = 0;
  function meAway(d) {
    var info = cur.lobby && cur.lobby.players[d.me];
    return !!(info && info.idle && !info.left && d.v.phase === 'play' && !d.p.out && Date.now() - awayOff > 3000);
  }
  function awayTap() {
    var d = cur && cur.view ? disp() : null;
    if (!d || !meAway(d)) return;
    awayOff = Date.now();
    Hap.fire('tap');
    Snd.play('tick');
    try { K.session().act({ t: 'idle', on: false }); } catch (e) { /* nichts */ }
    renderBand(disp());
    renderTop(disp());
  }
  /* Zähler am Chip zählt eine Stelle weiter; die Ziffer springt kurz von unten herein */
  function rollChip(seat, k) {
    var c = chips[seat];
    if (!ov || !ov.hold || !ov.hold[seat]) return;
    k = Math.min(ov.hold[seat], k || 1);
    ov.hold[seat] -= k;
    if (!c) return;
    var n = countOf(disp(), seat);
    c._n.textContent = String(n);
    var fanN = Math.min(6, n);
    if (c._fanN !== fanN) { c._fanN = fanN; c._fan.setAttribute('data-n', fanN); }
    if (!J.reduced()) { var b = J.body(c._n); J.set(b, { y: 7, o: 0.3 }); J.to(b, { y: 0, o: 1 }, 'snap'); }
  }
  function nod(seat, k) { var c = chips[seat]; if (c) J.kick(J.body(c._av), { y: 120 * (k || 1) }, 'soft'); }
  function bump(seat, s) { var c = chips[seat]; if (c) J.kick(J.body(c._av), { s: s || 2.4 }, 'lift'); }

  /* --- Stapel mit Trumpf, Paar-Zähler, Ablage --- */
  function renderStrip(d) {
    var v = d.v, st = $('dkStock'), stack = $('dkStack'), tc = $('dkTrumpCard');
    var nStack = d.stock - (d.tc ? 1 : 0), layers = Math.max(0, Math.min(3, Math.ceil(nStack / 6)));
    if (stack._n !== layers) {
      stack._n = layers;
      clear(stack);
      for (var i = 0; i < layers; i++) stack.appendChild(back('dk-sc'));
    }
    var tkey = v.trumpCard + (d.tc ? '1' : d.deal ? 'd' : '0');
    if (tc._k !== tkey) {
      tc._k = tkey;
      clear(tc);
      if (d.tc) tc.appendChild(face(v.trumpCard, 'dk-tcard'));
      else if (!d.deal) { var sym = el('span', 'dk-tsym' + (v.trump === 'H' || v.trump === 'D' ? ' red' : '')); sym.innerHTML = suitSvg(v.trump); tc.appendChild(sym); }
    }
    st.classList.toggle('empty', d.stock <= 0);
    /* nur noch der Trumpf liegt da: Die Zahl steht auf ihm, nicht auf dem leeren Platz der Rückseiten */
    st.classList.toggle('last', d.stock > 0 && nStack <= 0);
    var sn = d.stock > 0 ? String(d.stock) : '';
    if ($('dkStockN').textContent !== sn) $('dkStockN').textContent = sn;
    st.setAttribute('aria-label', d.stock ? 'Nachziehstapel: ' + d.stock + ' Karten, Trumpf ' + SUIT_NAME[v.trump] : 'Stapel leer, Trumpf ' + SUIT_NAME[v.trump]);
    /* Ablage: verdeckt, schräg geschichtet; Dicke min(8, n/4) Lagen */
    var ds = $('dkDiscStack'), dl = d.disc ? Math.max(1, Math.min(8, Math.ceil(d.disc / 4))) : 0;
    if (ds._n !== dl) {
      ds._n = dl;
      clear(ds);
      for (var j = 0; j < dl; j++) {
        var b = back('dk-dc');
        b.style.transform = 'translate(' + (j * 0.6) + 'px,' + (-j * 1.5) + 'px) rotate(' + (((hash('d' + j) % 15) - 7)) + 'deg)';
        ds.appendChild(b);
      }
    }
    $('dkDisc').classList.toggle('empty', !d.disc);
    var dn = d.disc ? String(d.disc) : '';
    if ($('dkDiscN').textContent !== dn) $('dkDiscN').textContent = dn;
    $('dkDisc').setAttribute('aria-label', d.disc ? 'Ablage: ' + d.disc + ' Karten' : 'Ablage leer');
    renderPips(d);
  }
  /* Paar-Zähler: belegt / noch erlaubt / gesperrt (bis zur Obergrenze 5 bzw. 6) */
  function renderPips(d) {
    var v = d.v, pips = pipsEl, cap = v.cap || 6, used = d.table.length;
    var room = v.phase === 'play' && !d.deal ? Math.max(0, Math.min(cap - used, (v.room | 0))) : 0;
    if (d.table !== v.table) room = Math.max(0, Math.min(cap - used, room));
    var key = cap + ':' + used + ':' + room + ':' + (v.phase === 'play' ? 1 : 0);
    if (pips._k === key) return;
    var was = pips._used || 0;
    pips._k = key; pips._used = used;
    clear(pips);
    if (v.phase !== 'play' || d.deal) return;
    for (var i = 0; i < cap; i++) {
      var dot = el('i', i < used ? 'on' : i < used + room ? 'free' : 'off');
      pips.appendChild(dot);
      if (i < used && i >= was && used > was && !J.reduced()) { var b = J.body(dot); J.set(b, { s: 1.6 }); J.to(b, { s: 1 }, 'lift'); }
    }
    pips.setAttribute('aria-label', used + ' von ' + (used + room) + ' Paaren');
  }

  /* --- Feld: bis zu 6 Paare, Geisterfelder --- */
  /* Platz unter den Reihen für den Paar-Zähler (er steht direkt unter dem Feld, DESIGN.md 5.4) */
  var PIPS_H = 26;
  function geo(n) {
    var G = L(), W = G.W, H = G.H, wide = K.isWide() || K.isDesk();   // Mac/Desktop: wie quer eine Reihe mit bis zu 6 Paaren
    var cols = wide ? 6 : 3, rows = wide ? 1 : 2;
    var pw = 1.3, ph = 1.4 * 1.24, gx = 0.14, gy = 0.16;
    /* Bei wenigen Gegnern ist oben Platz: Feldkarten bis 92 px (sonst 84) */
    var few = !wide && cur && cur.view && cur.view.players.length <= 4;
    /* Mac/Desktop: Feldkarten wachsen mit dem Fenster (bis 128 px) */
    var cap = K.isDesk() ? Math.max(92, Math.min(128, window.innerHeight * 0.14)) : few ? 92 : 84;
    var w = Math.min(cap, (W - 8) / (cols * pw + (cols - 1) * gx), (H - 8 - PIPS_H) / (rows * ph + (rows - 1) * gy));
    w = Math.max(34, Math.floor(w));
    /* Spalten oben links → rechts → zweite Reihe; jede Reihe steht waagerecht mittig (1–2 Paare hängen nicht links).
     * Senkrecht steht das Feld etwas unter der Mitte (≈ goldener Schnitt, näher an der Hand); darunter der Zähler.
     * Kommt ein Paar dazu, gleiten die Plätze (Feder snap). */
    var one = wide || n <= 3, used = one ? 1 : 2, pos = [];
    var sw = w * pw, sh = w * ph, tot = used * sh + (used - 1) * gy * w, y0 = Math.max(0, (H - PIPS_H - tot) * (wide ? 0.5 : 0.58));
    var inRow = [Math.max(1, Math.min(cols, n)), Math.max(1, n - cols)];
    for (var i = 0; i < 6; i++) {
      var row = i < cols ? 0 : 1, col = i % cols, c = inRow[row];
      if (col >= c) c = col + 1;
      var x0 = (W - (c * sw + (c - 1) * gx * w)) / 2;
      pos.push({ x: Math.round(x0 + col * (sw + gx * w)), y: Math.round(y0 + row * (sh + gy * w)) });
    }
    return { fw: w, W: W, H: H, pos: pos, sw: sw, sh: sh, pipY: Math.round(y0 + tot + 4) };
  }
  function slotNode(i) {
    var s = slots[i];
    if (s) return s;
    s = el('div', 'dkp');
    s.setAttribute('data-slot', i);
    var g = el('div', 'dkg');
    g.innerHTML = '<span class="dkg-in">' + svgUse('i-plus') + '</span>';
    s.appendChild(g);
    s._g = g;
    $('dkField').appendChild(s);
    slots[i] = s;
    return s;
  }
  function cardNode(id) {
    var c = cardNodes[id];
    if (!c) {
      c = face(id, 'dkf');
      /* Goldring für Ziele: fest gemalt, es pulst nur seine Deckkraft (keine animierte box-shadow, DESIGN.md 2.10) */
      c.appendChild(el('i', 'dk-ring'));
      cardNodes[id] = c;
    }
    return c;
  }
  function renderField(d) {
    var v = d.v, f = $('dkField'), t = d.table, my = d.my, need = myNeed(d);
    var live = v.phase === 'play' && !d.deal && !d.sweep;
    var room = live ? Math.max(0, Math.min((v.cap || 6) - v.table.length, v.room | 0)) : 0;
    var canPlay = !!(my && (my.canAttack || (my.canThrow && my.throwable.length)));
    /* Geisterfelder kommen aus den echten Möglichkeiten (v.my) – auch solange die Bedienung während eines Flugs ruht.
     * Leeres Feld: genau ein Geisterfeld, mittig (5.4). Sonst bis zum Limit, aber erst die erste Reihe füllen: Die
     * zweite Reihe (und das Hochrücken der ersten) kommt erst, wenn wirklich ein viertes Paar möglich ist. */
    function ghostsOf(m) {
      if (!m) return 0;
      if (m.canAttack) return 1;
      var g = m.canThrow && m.throwable.length ? room : m.canTransfer && m.canTransfer.length ? 1 : 0;
      return Math.max(0, Math.min(g, t.length < 3 ? 3 - t.length : 6 - t.length));
    }
    var lv = live && d.table === v.table ? v.my : null, m = my || lv;
    var shove = !!(m && m.canTransfer && m.canTransfer.length) && !canPlay;
    /* Solange ein Zug gezeigt wird (vorläufig gelegt, Ereignis-Flug, Bito/Nehmen), bleibt die Aufteilung genau so,
     * wie sie vorher war (sie wächst nur, wenn mehr Karten liegen): Die Karte landet dort, wo das Geisterfeld sie
     * versprochen hat, und nichts rutscht, solange sie fliegt (DESIGN.md 1.2). Erst in Ruhe wächst die Reihe – einmal,
     * wenn wirklich ein neues Geisterfeld dazukommt. */
    var frozen = d.table !== v.table || !!ov;
    var n = frozen ? Math.min(6, Math.max(t.length, fieldN)) : Math.min(6, t.length + ghostsOf(lv));
    fieldN = n;
    var ghosts = live ? Math.max(0, Math.min(n - t.length, ghostsOf(lv || my))) : 0;
    var g = geo(Math.max(n, t.length));
    var first = !fieldGeo;
    fieldGeo = g;
    f.style.setProperty('--fw', g.fw + 'px');
    var pp = pipsEl;
    if (pp._y !== g.pipY) { pp._y = g.pipY; pp.style.top = g.pipY + 'px'; }
    /* Rechteck der Paare (samt Geisterfeldern und Zähler) – davor endet der Pfeil-Stummel */
    var GL = L(), bx0 = 1e9, bx1 = -1e9, nn = Math.max(1, Math.max(n, t.length));
    for (var q = 0; q < nn; q++) { bx0 = Math.min(bx0, g.pos[q].x); bx1 = Math.max(bx1, g.pos[q].x + g.sw); }
    fieldBox = { x: GL.x + bx0, y: GL.y + g.pos[0].y, w: bx1 - bx0, h: g.pipY + 22 - g.pos[0].y };
    f.classList.toggle('taking', !!d.roles.taking && t.length > 0);
    f.classList.toggle('can', canPlay);
    /* Rechtecke vor dem Umbau: Karten, die ihren Platz wechseln (vorläufig gelegt, dann anders einsortiert), gleiten */
    var before = {};
    for (var id in cardNodes) if (cardNodes[id].parentNode && cardNodes[id]._slot != null) before[id] = { slot: cardNodes[id]._slot, d: cardNodes[id]._def };
    var keep = {}, open = targetsOf(d);
    for (var i = 0; i < 6; i++) {
      var s = slotNode(i), x = t[i], b = J.body(s), p = g.pos[i];
      if (first || s._fresh !== false) { J.set(b, { x: p.x, y: p.y }); s._fresh = false; }
      else if (b.t.x !== p.x || b.t.y !== p.y) J.to(b, { x: p.x, y: p.y }, 'snap');
      var ghost = !x && i < t.length + ghosts, sv = ghost && i === t.length && shove;
      /* Schiebe-Feld: blau; mit gewählter Karte, die schieben kann, „zielt“ es (fester Ring, Pfeil gleitet) –
       * kann die gewählte Karte nicht schieben, ist es grau und still (sonst verspräche es etwas, das nicht geht) */
      var svSel = sv && my && sel && sel.card ? my.canTransfer.indexOf(sel.card) >= 0 : null;
      s.className = 'dkp' + (x ? ' full' : '') + (ghost ? ' ghost' : '') + (ghost && i === t.length && canPlay ? ' next' : '') +
        (sv ? ' shove' : '') + (sv && my && sel && (sel.shove || svSel === true) ? ' aim' : '') + (svSel === false ? ' off' : '');
      if (sv) {
        var to = m.transferTo != null ? m.transferTo : -1;
        var lab = to >= 0 ? (to === d.me ? 'Du' : short(nameOf(v, to))) : '';
        if (s._g._lab !== lab) { s._g._lab = lab; s._g.innerHTML = '<span class="dkg-in">' + svgUse('i-arrow') + '</span><span class="dkg-to">' + lab + '</span>'; }
      } else if (s._g._lab !== '') { s._g._lab = ''; s._g.innerHTML = '<span class="dkg-in">' + svgUse('i-plus') + '</span>'; }
      if (!x) continue;
      var a = cardNode(x.a);
      placeCard(a, s, i, false, x.a, d, open, need);
      keep[x.a] = 1;
      if (x.d) { var dc = cardNode(x.d); placeCard(dc, s, i, true, x.d, d, open, need); keep[x.d] = 1; }
      a.classList.toggle('beaten', !!x.d);
    }
    for (var k in cardNodes) if (!keep[k]) { drop(cardNodes[k]); delete cardNodes[k]; }
    /* Vorschau (DESIGN.md 3): Hat die gewählte Karte genau ein Ziel, liegt sie als 35-%-Geist schon darauf */
    var pvOn = need === 'defend' && sel && sel.card && my.canBeat[sel.card] && my.canBeat[sel.card].length === 1 ? my.canBeat[sel.card][0] : null;
    var pvKey = pvOn ? sel.card + '>' + pvOn + ':' + g.fw : '';
    if (f._pvKey !== pvKey) {
      f._pvKey = pvKey;
      if (f._pv) { drop(f._pv); f._pv = null; }
      var tn = pvOn ? cardNodes[pvOn] : null;
      if (tn && tn.parentNode) {
        var w = g.fw, gh = face(sel.card, 'dk-pv');
        gh.style.transform = 'translate(' + Math.round(w * 0.22) + 'px,' + Math.round(w * 1.4 * 0.26) + 'px) rotate(7deg)';
        tn.parentNode.appendChild(gh);
        f._pv = gh;
      }
    }
    /* Gleiten für Karten mit neuem Platz (FLIP), nicht für Karten im Flug */
    for (var m in before) {
      var nd = cardNodes[m];
      if (!nd || !keep[m] || nd._slot === before[m].slot || d.fhide[m]) continue;
      var dx = g.pos[before[m].slot].x - g.pos[nd._slot].x, dy = g.pos[before[m].slot].y - g.pos[nd._slot].y, cb = J.body(nd);
      J.set(cb, { x: cb.p.x + dx, y: cb.p.y + dy });
      J.to(cb, { x: nd._x, y: nd._y }, 'snap');
    }
  }
  function placeCard(c, s, i, def, id, d, open, need) {
    var w = fw(), r = def ? 7 : tiltOf(id), x = def ? Math.round(w * 0.22) : 0, y = def ? Math.round(w * 1.4 * 0.26) : 0;
    if (c.parentNode !== s) { s.appendChild(c); J.set(J.body(c), { x: x, y: y, r: r }); }
    else if (c._x !== x || c._y !== y) J.to(J.body(c), { x: x, y: y, r: r }, 'snap');
    c._slot = i; c._def = def; c._x = x; c._y = y; c._r = r;
    c.classList.toggle('d', def);
    c.classList.toggle('inflight', !!d.fhide[id]);
    c.classList.toggle('pend', !!(pend && pend.card === id));
    /* Verteidigen: offene Angriffskarten mit dünnem Rand, mögliche Ziele der Auswahl mit Goldring */
    var openA = !def && need === 'defend' && open.all.indexOf(id) >= 0;
    c.classList.toggle('open', openA);
    c.classList.toggle('tgt', !def && open.sel.indexOf(id) >= 0);
    c.classList.toggle('pick', !!(sel && sel.on === id));
  }
  /* Ziele beim Verteidigen: all = ungeschlagene Angriffskarten, sel = Ziele der gewählten Karte */
  function targetsOf(d) {
    var o = { all: [], sel: [] };
    if (myNeed(d) !== 'defend') return o;
    d.table.forEach(function (x) { if (!x.d) o.all.push(x.a); });
    if (sel && sel.card && d.my.canBeat[sel.card]) o.sel = d.my.canBeat[sel.card].slice();
    return o;
  }
  /* Rechteck einer Feldkarte (ohne Drehung) und ihr Winkel – Flugziel */
  function fieldRect(id) {
    var c = cardNodes[id];
    if (!c || !c.parentNode || c._slot == null) return null;
    /* gerechnet aus Ziel-Lage (Platz + Versatz), nicht gemessen: Der Platz gleitet evtl. gerade an seine neue Stelle */
    var G = L(), s = slots[c._slot], sb = s ? J.body(s) : null, w = fw();
    if (!sb) return null;
    return { x: G.x + sb.t.x + c._x, y: G.y + sb.t.y + c._y, w: w, h: w * 1.4, r: c._r || 0 };
  }

  /* --- eigene Rolle: farbiges Band über der Hand --- */
  function renderBand(d) {
    var v = d.v, r = d.roles, b = $('dkBand'), tag = $('dkTag'), me = d.me, kind = '', txt = '', ic = '';
    /* Während Bito/Nehmen gezeigt wird, hat niemand eine Rolle (sonst stünde kurz „Du greifst an“ da) */
    if (v.phase === 'play' && !d.p.out && !d.deal && !d.sweep) {
      if (r.defender === me) { kind = 'def'; ic = r.taking ? 'i-take' : 'i-shield'; txt = r.taking ? 'Du nimmst' : 'Du verteidigst'; }
      else if (r.attacker === me) { kind = 'atk'; ic = 'i-sword'; txt = 'Du greifst an'; }
      else if (d.my && d.my.canThrow) { kind = 'thr'; ic = 'i-plus'; txt = 'Du darfst beilegen'; }
    }
    /* Ich bin Durak: Nach dem Stempel steht es im Band (rot), die Strafe sitzt daneben */
    var lost = v.phase === 'over' && !v.draw && v.loser === me && (!endRun || endRun.done);
    if (lost) { kind = 'lost'; ic = ''; txt = 'Durak'; }
    var pen = cur.room && cur.room.lastDurak === me && (v.phase !== 'over' || !endRun || endRun.done);
    /* Einstiegshinweis (DESIGN.md 5.6) steht im Band, solange er gilt – Farbe und Symbol sagen weiter die Rolle */
    var tip = kind && !lost ? tipFor(d) : '';
    if (tip) txt = tip;
    /* Nichts passt mehr: Das Band sagt es (Häkchen), „Fertig“ geht gleich von selbst (autoPass) */
    if (kind && !lost && autoOn()) { ic = 'i-check'; txt = 'Nichts passt'; }
    /* Abwesend: Das Band sagt es (gold, antippbar) – auch, wenn ich gerade keine Rolle habe */
    if (!lost && !d.deal && meAway(d)) { kind = 'away'; ic = 'i-bot'; txt = 'Du warst weg – tippen zum Weiterspielen'; tip = ''; }
    var myName = v.players[me] ? v.players[me].name : '';
    var key = kind + '|' + txt + '|' + ic + '|' + (pen ? 1 : 0) + '|' + myName;
    if (b._k === key) return;
    /* Die Strafe sitzt auf einem kleinen eigenen Platz-Plättchen (Farbe und Buchstabe wie mein Avatar) am linken
     * Ende des Bandes – wie bei den Gegnern auf dem Avatar, nicht lose auf dem Tisch (DESIGN.md 5.4) */
    if (pen) { $('dkMe').style.setProperty('--av-h', K.avatarHue(myName)); $('dkMeL').textContent = (myName.charAt(0) || '?').toUpperCase(); }
    var was = b._kind;
    b._k = key; b._kind = kind;
    b.className = 'dk-band' + (kind ? ' ' + kind : '') + (pen ? ' pen' : '') + (tip ? ' tip' : '');
    tag.innerHTML = kind ? (ic ? svgUse(ic) : '') + '<span>' + txt + '</span>' : '';
    /* Band fährt ein, wenn sich meine Rolle ändert */
    if (kind && kind !== was && !J.reduced()) { var tb = J.body(tag); J.set(tb, { y: 10, s: 0.9, o: 0 }); J.to(tb, { y: 0, s: 1, o: 1 }, 'lift'); }
  }

  /* --- Hand: sortiert, Trümpfe rechts mit Eckmarke, spielbare gehoben --- */
  function handGeom(n) {
    /* Rand: 16 px je Seite (Systemgesten am Bildschirmrand, DESIGN.md 3/10.5) plus Platz für den gedrehten Fächer */
    var cw = cardW(), avail = L().hw - 56, step = 0;
    if (n > 1) step = Math.max(14, Math.min(cw + 6, (avail - cw) / (Math.min(n, 12) - 1)));
    var total = n ? cw + step * (n - 1) : 0;
    return { cw: cw, avail: avail, step: step, total: total, scrolls: total > avail + 1 };
  }
  function layoutHand(gap) {
    var sc = $('dkHandScroll'), bx = $('dkHand'), n = handOrder.length, G = handGeom(n), cw = G.cw;
    handStep = G.step;
    bx.style.width = Math.ceil(G.total) + 'px';
    sc.classList.toggle('scrolls', G.scrolls);
    if (G.scrolls) edgeSoon(); else sc.classList.remove('at-s', 'at-e');
    var fan = n > 1 && !G.scrolls ? Math.min(2.6 * (n - 1), 13) : 0, nodes = [], tfs = [];
    handTf = {};
    for (var i = 0; i < n; i++) {
      var t = n > 1 ? i / (n - 1) - 0.5 : 0;
      var tf = { x: Math.round(i * G.step * 10) / 10, y: Math.round(fan * t * t * cw * 0.085) / 10, r: fan ? Math.round(fan * t * 100) / 100 : 0 };
      handTf[handOrder[i]] = tf;
      nodes.push(handNodes[handOrder[i]]);
      tfs.push(tf);
    }
    J.reflow(nodes, tfs, gap);
  }
  /* Rollt die Hand (mehr als 12 Karten), laufen die Ränder weich aus, solange dort noch Karten liegen (CSS-Maske) –
   * so sieht man, dass es weitergeht. Gelesen wird erst im nächsten Bild bzw. beim Rollen. */
  var edgeRaf = 0;
  function edgeNow() {
    edgeRaf = 0;
    var sc = $('dkHandScroll');
    if (!sc.classList.contains('scrolls')) return;
    var x = sc.scrollLeft, max = sc.scrollWidth - sc.clientWidth;
    sc.classList.toggle('at-s', x <= 2);
    sc.classList.toggle('at-e', x >= max - 2);
  }
  function edgeSoon() { if (!edgeRaf) edgeRaf = requestAnimationFrame(edgeNow); }
  function cardState(d, id) {
    var my = d.my, need = myNeed(d);
    if (!my || !need) return '';
    if (sel && sel.card === id) return 'sel';
    var help = K.help();
    if (need === 'defend') {
      if (sel && sel.on) return (my.canBeat[id] || []).indexOf(sel.on) >= 0 ? 'tgt' : help ? 'no' : '';
      if (sel && sel.shove) return my.canTransfer.indexOf(id) >= 0 ? 'tgt' : help ? 'no' : '';
      /* Eine Karte ist gewählt: Die anderen spielbaren sinken zurück und werden leicht blass – so sind „gewählt“
       * (gehoben, Goldrand) und die Ziele auf dem Feld (Goldring) die einzigen goldenen Signale */
      if (sel && sel.card) return my.playable.indexOf(id) >= 0 ? 'dim' : help ? 'no' : '';
      if (my.playable.indexOf(id) >= 0) return help ? 'ok' : '';
      return help ? 'no' : '';
    }
    if (my.playable.indexOf(id) >= 0) return help ? 'ok' : '';
    return help && (need === 'attack' || need === 'throw' || need === 'done') ? 'no' : '';
  }
  var ST = ['ok', 'no', 'sel', 'tgt', 'dim'];
  function renderHand(d) {
    var bx = $('dkHand'), ids = d.hand, keep = {}, fresh = [], first = !bx.firstChild && !handOrder.length;
    var old = handOrder, gap = -1, g, h = cardW() * 1.4, v = d.v, my = d.my;
    for (g = 0; g < Math.max(old.length, ids.length); g++) if (old[g] !== ids[g]) { gap = g; break; }
    handScrolls = handGeom(ids.length).scrolls;
    var tbl = handScrolls ? LIFT_SCROLL : LIFT, need = myNeed(d), br = {};
    /* Atmen nur im eigenen Zug, höchstens 3 Karten */
    if (need && K.help()) {
      var pl = ids.filter(function (c) { return my.playable.indexOf(c) >= 0; });
      if (pl.length > 6) pl = pl.filter(function (c, i) { return i % 2 === 0; }).slice(0, 3);
      pl.forEach(function (c) { br[c] = 1; });
    }
    var tfs = my && my.canTransfer ? my.canTransfer : [];
    ids.forEach(function (id, i) {
      var hc = handNodes[id];
      if (!hc) {
        hc = el('div', 'hc');
        hc.setAttribute('data-id', id);
        var bob = el('div', 'bob'), c = face(id);
        var tm = el('i', 'dk-tm');
        tm.innerHTML = '<b>' + suitSvg(suit(id)) + '</b>';
        c.appendChild(tm);
        c.appendChild(el('i', 'dk-sv'));
        c.appendChild(el('i', 'dk-sh'));
        bob.appendChild(c);
        hc.appendChild(bob);
        hc._card = c;
        handNodes[id] = hc;
        fresh.push(hc);
      }
      keep[id] = 1;
      var st = cardState(d, id);
      for (var q = 0; q < ST.length; q++) hc.classList.toggle(ST[q], ST[q] === st);
      hc.classList.toggle('br', !!br[id] && st === 'ok');
      hc.classList.toggle('tr', isTrump(v, id));
      hc.classList.toggle('tf', tfs.indexOf(id) >= 0 && !!need);
      hc.classList.toggle('incoming', !!incoming[id]);
      if (hc._i !== i) { hc._i = i; hc.style.zIndex = String(i + 1); hc.style.setProperty('--i', String(i)); }
      hc._card._gx = 0;
      K.liftCard(hc._card, st === 'no' ? '' : st, h, tbl, fresh.indexOf(hc) >= 0);
    });
    for (var k in handNodes) if (!keep[k]) { drop(handNodes[k]); delete handNodes[k]; delete incoming[k]; }
    handOrder = ids;
    fresh.forEach(function (n) { bx.appendChild(n); });
    layoutHand(gap);
    if (fresh.length && !first) {
      fresh.forEach(function (n, j) {
        if (incoming[n.getAttribute('data-id')]) return;
        var cb = J.body(n._card), ty = cb.t.y;
        J.set(cb, { y: ty + h * 0.4, o: 0 });
        J.later(j * 25, function () { J.to(cb, { y: ty, o: 1 }, 'snap'); });
      });
    }
    $('dkMine').classList.toggle('acting', !!need);
  }
  /* Platz einer Karte in der Hand (gerechnet, nicht gemessen – die Federn laufen evtl. noch) */
  function handSlotRect(id) {
    var tf = handTf[id], hc = handNodes[id];
    if (!tf || !hc) return null;
    var hb = rectOf($('dkHand')), sr = rectOf($('dkHandScroll')), w = cardW(), h = w * 1.4, a = tf.r * Math.PI / 180;
    var cx = hb.x + tf.x + w / 2 + (h / 2) * Math.sin(a);
    var cy = hb.y + tf.y + h - (h / 2) * Math.cos(a);
    cx = Math.max(sr.x + w * 0.45, Math.min(sr.x + sr.w - w * 0.45, cx));
    return { x: cx - w / 2, y: cy - h / 2, w: w, h: h, r: tf.r };
  }
  function handCenter() {
    var r = rectOf($('dkHandScroll')), w = cardW();
    return box(center(r), w);
  }
  function reveal(id) { delete incoming[id]; if (handNodes[id]) handNodes[id].classList.remove('incoming'); }

  /* --- Aktionsleiste: höchstens ein Hauptknopf (gefüllt) --- */
  function renderActs(d) {
    var my = d.my, need = myNeed(d), bT = $('dkTake'), bS = $('dkShove'), bD = $('dkDone'), hint = $('dkHint');
    var showT = false, showS = false, showD = false, prim = '', text = '', pulse = false;
    var out = d.p.out && d.v.phase === 'play';
    if (my && need) {
      showT = !!my.canTake;
      showS = !!(my.canTransfer && my.canTransfer.length);
      showD = !!my.canDone;
      var beats = Object.keys(my.canBeat || {}).length > 0;
      if (showD) prim = 'D';
      else if (need === 'defend' && !beats && showS) prim = 'S';
      else if (need === 'defend' && !beats && !showS && showT) { prim = 'T'; pulse = true; }
    } else if (d.v.phase === 'play' && !out && !d.deal && !ov) {
      /* Wen die Kopfleiste schon nennt (Angreifer, Verteidiger), steht hier nicht noch einmal (kein Text doppelt) */
      var named = d.roles.taking ? [d.roles.defender] : [d.roles.attacker, d.roles.defender];
      var w = d.roles.clock.filter(function (s) { return s !== d.me; });
      if (w.every(function (s) { return named.indexOf(s) >= 0; })) w = [];
      if (d.roles.defender === d.me && d.roles.taking) w = [];   // „Ben legt nach …“ steht schon oben
      if (w.length === 1) text = 'Warte auf ' + short(nameOf(d.v, w[0])) + ' …';
      else if (w.length > 1) text = 'Warte auf ' + w.length + ' Spieler …';
    }
    setBtn(bT, showT, prim === 'T', pulse);
    setBtn(bS, showS, prim === 'S', false);
    setBtn(bD, showD, prim === 'D', false);
    /* geht gleich von selbst: Der Knopf füllt sich (nur transform), Tippen sagt es sofort */
    var ak = showD && autoOn() ? autoKey : '';
    if (bD._ak !== ak) { bD._ak = ak; bD.classList.remove('auto'); if (ak) { bD.style.setProperty('--am', autoMs + 'ms'); void bD.offsetWidth; bD.classList.add('auto'); } }
    bD.classList.toggle('dk-pop', showD && !bD._was);
    bD._was = showD;
    if (hint.textContent !== text) hint.textContent = text;
    var ob = $('dkOutBox');
    ob.hidden = !out;
    if (out) {
      var t = 'Raus – Platz ' + d.p.place;
      if (ob.textContent !== t) { ob.innerHTML = '<span class="dk-seal"></span><b>' + t + '</b><small>Du schaust zu, bis der Durak feststeht</small>'; }
    }
    if ($('dkMine').classList.contains('out') !== !!out) { $('dkMine').classList.toggle('out', !!out); relayout(); }
  }
  function setBtn(b, show, primary, pulse) {
    b.hidden = !show;
    var cls = 'btn' + (primary ? '' : ' sec') + (pulse ? ' pulse slow' : '') + (b._ak ? ' auto' : '');
    if (b.className !== cls) b.className = cls;
  }
  /* Einstiegshinweise (DESIGN.md 5.6): einer zur Zeit, ≤ 28 Zeichen, gelernt sobald die Aktion einmal klappte */
  function tipFor(d) {
    var my = d.my, need = myNeed(d);
    if (!K.help() || !my || !need) return '';
    if (flashTxt) return flashTxt;
    var beats = Object.keys(my.canBeat || {}).length > 0, canS = !!(my.canTransfer && my.canTransfer.length);
    if (need === 'attack') return learned('att') ? '' : 'Karte antippen: Angriff';
    if (need === 'defend') {
      if (sel && sel.card) {
        var tg = my.canBeat[sel.card] || [], both = tg.length && my.canTransfer.indexOf(sel.card) >= 0;
        if (both) return seen('bs') < 3 ? 'Schlagen oder schieben?' : '';
        return tg.length > 1 ? 'Welche Karte schlagen?' : '';
      }
      if (!beats && !canS) return learned('take') ? '' : 'Passt nichts? Nehmen';
      if (canS && !learned('shove')) return 'Gleicher Wert? Schieben!';
      if (!learned('beat')) return 'Höhere Karte drauf';
      /* Nur noch Trümpfe schlagen (gegen Nicht-Trumpf): einmal sagen, dass das geht */
      var onlyT = beats && Object.keys(my.canBeat).every(function (c) { return isTrump(d.v, c); }) &&
        d.table.some(function (x) { return !x.d && !isTrump(d.v, x.a); });
      return onlyT && !learned('trump') ? 'Trumpf schlägt alles' : '';
    }
    if (need === 'done') return my.canThrow && my.throwable.length ? (learned('throw') ? '' : 'Du darfst beilegen') : '';
    return '';
  }
  function learned(k) { return !!tips['dk-' + k]; }
  function learn(k) {
    if (tips['dk-' + k]) return;
    tips['dk-' + k] = 1;
    K.lsSet('karma.tips', JSON.stringify(tips));
  }
  /* Wie oft ein Hinweis schon gezeigt wurde (zählt höchstens einmal je Zug) */
  var seenAt = {};
  function seen(k) { return +(tips['dk-n-' + k] || 0); }
  function count(k) {
    var at = cur && cur.view ? cur.code + ':' + cur.view.seq : '';
    if (seenAt[k] === at) return;
    seenAt[k] = at;
    tips['dk-n-' + k] = seen(k) + 1;
    K.lsSet('karma.tips', JSON.stringify(tips));
  }
  /* Kurzer Hinweis im Band nach einem Fehltipp („Zu niedrig“ / „Falsche Farbe“), je höchstens zweimal */
  var flashTxt = '', flashT = 0;
  function flashTip(k, txt) {
    if (!K.help() || seen(k) >= 2) return;
    count(k);
    flashTxt = txt;
    clearTimeout(flashT);
    flashT = setTimeout(function () { flashTxt = ''; if (active && cur) renderBand(disp()); }, 1700);
    renderBand(disp());
  }
  /* Ziel blinkt kurz weiß (Fehltipp: „hierauf müsste es passen“) – nur Deckkraft */
  function blink(node) {
    if (!node) return;
    clearTimeout(node._bl);
    node.classList.add('blink');
    node._bl = setTimeout(function () { node.classList.remove('blink'); }, 260);
  }
  /* Warum eine Karte nicht schlägt: gleiche Farbe, aber zu niedrig – oder falsche Farbe (kein Trumpf) */
  function whyNot(d, id) {
    var open = d.table.filter(function (x) { return !x.d; }).map(function (x) { return x.a; });
    if (!open.length) return null;
    var same = open.filter(function (a) { return suit(a) === suit(id); });
    if (same.length) return ['low', 'Zu niedrig'];
    return ['suit', 'Falsche Farbe'];
  }

  /* --- Angriffspfeil: Angreifer → Verteidiger (nur transform: translate, rotate, scaleX) --- */
  var fieldBox = null;
  /* Länge des Stummels: höchstens max, aber er endet 8 px vor dem Rechteck der Paare (Strahl-Rechteck-Schnitt) */
  function stubLen(p, ux, uy, max) {
    var b = fieldBox, t = max;
    if (!b) return t;
    var lo = 0, hi = 1e9, ok = true;
    [[p.x, ux, b.x, b.x + b.w], [p.y, uy, b.y, b.y + b.h]].forEach(function (q) {
      if (!ok) return;
      if (Math.abs(q[1]) < 1e-6) { if (q[0] < q[2] || q[0] > q[3]) ok = false; return; }
      var t1 = (q[2] - q[0]) / q[1], t2 = (q[3] - q[0]) / q[1];
      if (t1 > t2) { var tt = t1; t1 = t2; t2 = tt; }
      lo = Math.max(lo, t1); hi = Math.min(hi, t2);
    });
    if (ok && lo <= hi && lo < t + 8) t = Math.max(28, lo - 8);
    return t;
  }
  function anchorOf(seat, d) {
    var G = L();
    if (seat === d.me) {
      /* das Band-Schild steht mittig im Band – seine Mitte ist die Bandmitte */
      var t = G.band;
      if (!t.w) return null;
      return { c: { x: t.x + t.w / 2, y: t.y + t.h / 2 }, r: 17, me: true };
    }
    var c = G.chip[seat];
    if (!c) return null;
    return { c: { x: c.x, y: c.y }, r: c.w / 2 + 6 };
  }
  function renderArrow(d) {
    var a = $('dkArrow'), r = d.roles, v = d.v;
    var on = v.phase === 'play' && !d.deal && !d.sweep && r.attacker >= 0 && r.defender >= 0 && r.attacker !== r.defender;
    if (!arrowB) { arrowB = J.body(a); shaftB = J.body(a.querySelector('.dk-shaft')); headB = J.body(a.querySelector('.dk-head')); }
    if (!on) { a.classList.remove('on'); arrowKey = ''; return; }
    var A = anchorOf(r.attacker, d), B = anchorOf(r.defender, d);
    /* Verteidige ich, sagen Band („Du verteidigst“), Kopfleiste („Cleo greift an“) und Schwert am Chip schon alles. Ein
     * Stummel, der vom Gegner-Chip ins Leere zeigt, läse sich bei Eck-Chips wie „geht zur Ablage“ – also keiner. */
    if (!A || !B || B.me) { a.classList.remove('on'); arrowKey = ''; return; }
    var root = L().root, P0, P1, stub = !!(A.me || B.me);
    if (stub) {
      /* Greife ich an, sagt das Band meine Rolle schon. Der Pfeil ist dann nur ein kurzer Stummel am Verteidiger-Chip
       * (≈ 58 px, aus meiner Richtung von unten hinein) – kein langer Strich quer durch Geisterfelder und Karten. Er
       * endet vor den Paaren auf dem Feld. */
      var o = A.me ? B : A, mc = (A.me ? A : B).c;
      var ox = mc.x - o.c.x, oy = mc.y - o.c.y, ol = Math.sqrt(ox * ox + oy * oy) || 1;
      var ux0 = ox / ol, uy0 = oy / ol, r0 = o.r + (uy0 > 0 ? 24 * uy0 : 0);
      var s0 = { x: o.c.x + ux0 * r0, y: o.c.y + uy0 * r0 }, sl = stubLen(s0, ux0, uy0, 58);
      var s1 = { x: s0.x + ux0 * sl, y: s0.y + uy0 * sl };
      if (A.me) { P0 = s1; P1 = s0; } else { P0 = s0; P1 = s1; }
    } else {
      var dx0 = B.c.x - A.c.x, dy0 = B.c.y - A.c.y, len0 = Math.sqrt(dx0 * dx0 + dy0 * dy0);
      var ux1 = dx0 / len0, uy1 = dy0 / len0;
      /* Unter dem Avatar steht das Namensschild: Kommt der Pfeil von unten (oder geht er nach unten weg), endet bzw.
       * beginnt er unter dem Schild – sonst verschwände die Spitze darunter */
      if (uy1 < 0) B.r += 24 * -uy1;
      if (uy1 > 0) A.r += 24 * uy1;
      if (len0 < A.r + B.r + 12) { a.classList.remove('on'); return; }
      P0 = { x: A.c.x + ux1 * A.r, y: A.c.y + uy1 * A.r };
      P1 = { x: B.c.x - ux1 * B.r, y: B.c.y - uy1 * B.r };
    }
    var dx = P1.x - P0.x, dy = P1.y - P0.y, L2 = Math.sqrt(dx * dx + dy * dy), ang = Math.atan2(dy, dx) * 180 / Math.PI;
    var x = P0.x - root.x, y = P0.y - root.y;
    a.classList.toggle('stub', stub);
    var key = Math.round(x) + ',' + Math.round(y) + ',' + Math.round(ang) + ',' + Math.round(L2);
    var fresh = !a.classList.contains('on');
    a.classList.add('on');
    a.classList.toggle('taking', !!r.taking);
    if (key === arrowKey) return;
    arrowKey = key;
    /* kürzester Drehweg */
    var cr = arrowB.t.r || 0;
    while (ang - cr > 180) ang -= 360;
    while (ang - cr < -180) ang += 360;
    if (fresh || J.reduced()) { J.set(arrowB, { x: x, y: y, r: ang }); J.set(shaftB, { sx: L2 / 100 }); J.set(headB, { x: L2 }); }
    else { J.to(arrowB, { x: x, y: y, r: ang }, 'snap'); J.to(shaftB, { sx: L2 / 100 }, 'snap'); J.to(headB, { x: L2 }, 'snap'); }
  }

  /* ---------- Zeitlimit: Ring um den Avatar, Kopfleiste ---------- */
  function tick() {
    var v = view();
    if (!active || !v) return;
    if (v.phase === 'over') renderAgain();
    var c = K.session().clock ? K.session().clock() : null;
    var left = c ? c.end - Date.now() : 0, secs = Math.max(0, Math.ceil(left / 1000));
    var on = !!c && c.kind === 'turn' && v.phase === 'play';
    var f = on && c.total ? Math.max(0, Math.min(1, left / c.total)) : 0;
    var clockSeats = (ov && ov.roles ? ov.roles.clock : v.clock) || [];
    var mine = on && clockSeats.indexOf(v.you) >= 0 && !(ov && ov.held);
    var sec = $('dkSec'), bar = $('dkBar');
    sec.hidden = bar.hidden = !mine;
    if (mine) {
      if (sec.textContent !== String(secs)) sec.textContent = String(secs);
      bar.style.transform = 'scaleX(' + f.toFixed(3) + ')';
    }
    $('dkTurn').classList.toggle('low', mine && secs <= 5);
    if (mine && secs >= 1 && secs <= 5 && tickSec !== v.seq + ':' + secs) { tickSec = v.seq + ':' + secs; Snd.play('tick'); if (Snd.tick()) Hap.fire('tick'); }
    for (var s in chips) {
      var ch = chips[s], w = on && clockSeats.indexOf(+s) >= 0;
      ch.classList.toggle('low', w && secs <= 5);
      if (!w) continue;
      var deg = f * 360, hs = ch._clk.querySelectorAll('b');
      var rr = 'rotate(' + (Math.min(deg, 180) - 135).toFixed(1) + 'deg)', rl = 'rotate(' + (Math.max(deg, 180) - 135).toFixed(1) + 'deg)';
      if (hs[0].style.transform !== rr) hs[0].style.transform = rr;
      if (hs[1].style.transform !== rl) hs[1].style.transform = rl;
    }
  }

  /* ---------- eigene Züge: Tippen zuerst (DESIGN.md 3) ---------- */
  function canAct() { return !!(cur && cur.view && cur.view.phase === 'play' && !pend && !endRun); }
  function bad(node, why) {
    if (node) J.wobble(node);
    Hap.fire('bad');
    Snd.play('knock', 0, { gain: 0.8 });
    if (why) K.toast(why);
  }
  function tapHand(id) {
    if (!canAct()) return;
    if (ov && ov.held) { ov.held = false; render(); }
    var d = disp(), my = d.my, node = handNodes[id] && handNodes[id]._card, need = myNeed(d);
    if (!my || !need) { if (node) J.wobble(node); return; }
    if (my.canAttack) return send({ t: 'attack', cards: [id] }, id);
    if (need === 'defend') return defendTap(d, id, node);
    if (my.canThrow && my.throwable.indexOf(id) >= 0) return send({ t: 'throw', cards: [id] }, id);
    bad(node);
  }
  function defendTap(d, id, node) {
    var my = d.my, tg = my.canBeat[id] || [], tf = my.canTransfer.indexOf(id) >= 0;
    if (sel && sel.on && tg.indexOf(sel.on) >= 0) return send({ t: 'beat', card: id, on: sel.on }, id);
    if (sel && sel.shove && tf) return send({ t: 'transfer', card: id }, id);
    if (sel && sel.card === id) { sel = null; Hap.fire('tick'); Snd.play('flip', 0, { gain: 0.4 }); render(); return; }
    if (!tg.length && !tf) {
      bad(node);
      var why = whyNot(d, id);
      if (why) { var ob = d.table.filter(function (x) { return !x.d; }); ob.forEach(function (x) { blink(cardNodes[x.a]); }); flashTip(why[0], why[1]); }
      return;
    }
    if (tg.length === 1 && !tf) return send({ t: 'beat', card: id, on: tg[0] }, id);
    if (!tg.length && tf) return send({ t: 'transfer', card: id }, id);
    /* mehrere Ziele (oder Schlagen und Schieben): Karte wählen, Ziele leuchten golden, das Schiebe-Feld blau */
    if (tf) count('bs');
    sel = { card: id };
    Hap.fire('tick');
    Snd.play('flip', 0, { gain: 0.5 });
    render();
  }
  function tapField(e) {
    if (!canAct()) return;
    if (ov && ov.held) { ov.held = false; render(); }
    var d = disp(), my = d.my, need = myNeed(d);
    var c = e.target.closest ? e.target.closest('.card[data-card]') : null, s = e.target.closest ? e.target.closest('.dkp') : null;
    if (need === 'defend') {
      if (c && !c.classList.contains('d')) {
        var id = c.getAttribute('data-card'), x = d.table.filter(function (q) { return q.a === id; })[0];
        if (!x || x.d) return;
        if (sel && sel.card && (my.canBeat[sel.card] || []).indexOf(id) >= 0) { send({ t: 'beat', card: sel.card, on: id }, sel.card); return; }
        if (sel && sel.on === id) { sel = null; render(); return; }
        /* Ziel zuerst: nur Karten, die sie schlagen, bleiben gehoben */
        var any = Object.keys(my.canBeat).some(function (k) { return my.canBeat[k].indexOf(id) >= 0; });
        if (!any) { bad(c); return; }
        sel = { on: id };
        Hap.fire('tick');
        render();
        return;
      }
      if (s && s.classList.contains('shove')) { shoveTap(d); return; }
      if (sel) { sel = null; render(); }
      return;
    }
    if (s && s.classList.contains('ghost') && (my && (my.canAttack || my.canThrow))) {
      /* Geisterfeld angetippt: Die Hand zeigt, was geht (kurzes Wippen der spielbaren Karten) */
      handOrder.forEach(function (hid, i) { if (my.playable.indexOf(hid) >= 0 && handNodes[hid]) J.later(i * 30, function () { if (handNodes[hid]) J.kick(J.body(handNodes[hid]._card), { y: -260 }, 'lift'); }); });
    }
  }
  function shoveTap(d) {
    d = d || disp();
    var my = d.my;
    if (!my || !my.canTransfer.length) return;
    if (sel && sel.card) {
      if (my.canTransfer.indexOf(sel.card) >= 0) return send({ t: 'transfer', card: sel.card }, sel.card);
      /* Die gewählte Karte kann nicht schieben: nie mit einer anderen Karte schieben, als ich gewählt habe.
       * Das Feld wackelt, die Karten, die schieben könnten, hüpfen blau auf. */
      var slot = slots[d.table.length];
      bad(slot ? slot._g : null);
      hintShove(my);
      flashTip('shv', 'Nur gleicher Wert');
      return;
    }
    if (my.canTransfer.length === 1) return send({ t: 'transfer', card: my.canTransfer[0] }, my.canTransfer[0]);
    sel = { shove: true };
    Hap.fire('tick');
    render();
  }
  /* Karten, die schieben können: hüpfen kurz, ihr blaues Eckzeichen leuchtet auf */
  function hintShove(my) {
    my.canTransfer.forEach(function (c, i) {
      var hc = handNodes[c];
      if (!hc) return;
      J.later(i * 40, function () { if (handNodes[c]) J.kick(J.body(handNodes[c]._card), { y: -300 }, 'lift'); });
      hc.classList.remove('svf'); void hc.offsetWidth; hc.classList.add('svf');
      clearTimeout(hc._svf);
      hc._svf = setTimeout(function () { hc.classList.remove('svf'); }, 900);
    });
  }
  function takeTap() {
    if (!canAct()) return;
    var d = disp();
    if (!d.my || !d.my.canTake) return;
    Hap.fire('tap');
    send({ t: 'take' }, null);
  }
  function doneTap() {
    if (!canAct()) return;
    var d = disp();
    if (!d.my || !d.my.canDone) return;
    Hap.fire('tap');
    send({ t: 'done' }, null);
  }
  /* Zug senden. Karten fliegen sofort (vorläufig) an ihren Platz; lehnt der Host ab, fliegen sie zurück. */
  function send(a, card, drag) {
    var d = disp(), v = d.v, me = d.me;
    var from = null, hc = card ? handNodes[card] : null;
    if (card && !drag && hc) { from = flatRect(hc._card); from.r = handTf[card] ? handTf[card].r : 0; }
    sel = null;
    pend = { seq: v.seq, after: K.snapCount(), t: a.t, card: card, on: a.on, wrap: null, landed: false };
    if (card) {
      Hap.fire('tap');
      render();                    // Karte verlässt die Hand, ihr Platz auf dem Feld entsteht (noch unsichtbar)
      var to = fieldRect(card);
      var wrap = drag ? drag.wrap : J.card(face(card), fw(), null, $('fx'));
      pend.wrap = wrap;
      clones[card] = wrap;
      optSeen[card] = 1;
      if (to) {
        var p = pend;
        var o = {
          land: a.t === 'beat' ? 1.5 : 1, dur: drag ? null : 300, keep: false,
          onLand: function (quiet) {
            if (quiet) return;          // übernommen (bestätigt, fliegt weiter) oder abgebrochen
            p.landed = true;
            if (pend === p && cardNodes[card]) cardNodes[card].classList.remove('inflight');
            landFx(a.t, card, a.on, me, d);
          }
        };
        if (drag && drag.vel) { o.vel = drag.vel; o.spin = (drag.vel.vx >= 0 ? 1 : -1) * Math.min(24, Math.sqrt(drag.vel.vx * drag.vel.vx + drag.vel.vy * drag.vel.vy) * 12); }
        J.fly(wrap, drag ? null : from, to, o);
      } else { drop(wrap); pend.landed = true; }
    } else render();
    var ok = false;
    try { ok = K.session().act(a); } catch (e) { console.error(e); ok = false; }
    if (!ok) reject('Das geht gerade nicht');
    else if (a.t !== 'take' && a.t !== 'done') learn(a.t === 'attack' ? 'att' : a.t === 'throw' ? 'throw' : a.t === 'transfer' ? 'shove' : 'beat');
    if (ok && a.t === 'beat' && isTrump(v, a.card) && a.on && !isTrump(v, a.on)) learn('trump');
    else if (ok && a.t === 'take') learn('take');
  }
  /* Der Host hat abgelehnt (zu spät beigelegt, Zug inzwischen ungültig): Karte fliegt sanft zurück in die Hand */
  function reject(msg) {
    var p = pend;
    pend = null;
    if (!p) return;
    var from = p.card ? fieldRect(p.card) : null;
    if (p.wrap) drop(p.wrap);
    delete optSeen[p.card];
    render();
    if (p.card && from && handNodes[p.card]) {
      var hc = handNodes[p.card], to = handSlotRect(p.card);
      hc.classList.add('incoming'); incoming[p.card] = 1;
      var w = J.card(face(p.card), from.w, null, $('fx'));
      J.fly(w, from, to || handCenter(), { dur: 320, land: 0.5, spin: 0, onLand: function () { reveal(p.card); if (handNodes[p.card]) J.wobble(handNodes[p.card]._card); } });
    }
    Snd.play('knock', 0, { gain: 0.7 });
    Hap.fire('bad');
    if (msg) K.toast(msg);
  }

  /* --- Ziehen als Bonus (DESIGN.md 3): Karte aufs Feld bzw. auf die Angriffskarte ziehen, Magnet, Wurf --- */
  function dragInfo(id, hc) {
    var node = hc._card;
    return {
      id: id, node: node,
      pan: $('dkHandScroll').classList.contains('scrolls'),
      /* Fingerlupe (DESIGN.md 3): dieselbe wie bei KARMA (app.js), nur mit der Durak-Hand */
      loupe: function () {
        if (handScrolls || handOrder.length < 2 || !(handStep > 0) || handStep >= 0.6 * cardW()) return null;
        return { box: $('dkHand'), order: function () { return handOrder; }, nodes: function () { return handNodes; }, step: handStep, cw: cardW(),
          tap: function (cid) { tapHand(cid); },
          info: function (cid) { var h = handNodes[cid]; return h ? dragInfo(cid, h) : null; } };
      },
      canDrag: function () { var d = disp(); return canAct() && !!myNeed(d) && (d.my.playable.indexOf(id) >= 0); },
      ids: function () { return [id]; },
      nodeFor: function (c) { return handNodes[c] ? handNodes[c]._card : null; },
      rotOf: function (c) { return handTf[c] ? handTf[c].r : 0; },
      lift: function (on, long) { K.pressLift(node, on, long); },
      tap: function () { tapHand(id); },
      measure: function () {
        var d = disp(), my = d.my, list = [], fr = rectOf($('dkField')), w = fw(), sc = w / (cardW() || w);
        this.fr = fr;
        this.list = list;
        if (!my) return;
        /* land = Stelle, an der die Karte liegen wird (dorthin zieht der Magnet, die Karte schrumpft auf Feldgröße) */
        if (myNeed(d) === 'defend') {
          (my.canBeat[id] || []).forEach(function (on) {
            var r = fieldRect(on);
            if (r) list.push({ t: 'b:' + on, c: center(r), r: r, land: { x: r.x + Math.round(w * 0.22), y: r.y + Math.round(w * 1.4 * 0.26), w: r.w, h: r.h, r: 7, s: sc, snap: true } });
          });
          if (my.canTransfer.indexOf(id) >= 0) {
            var g = slots[d.table.length];
            if (g) { var gr = rectOf(g._g); list.push({ t: 'shove', c: center(gr), r: gr, land: { x: gr.x, y: gr.y, w: gr.w, h: gr.h, r: tiltOf(id), s: sc, snap: true } }); }
          }
        } else if (my.playable.indexOf(id) >= 0) {
          var s = slots[Math.min(5, d.table.length)];
          if (s) { var sr = rectOf(s._g); list.push({ t: 'play', c: center(sr), r: sr, zone: fr, land: { x: sr.x, y: sr.y, w: sr.w, h: sr.h, r: tiltOf(id), s: sc, snap: true } }); }
        }
        this.R = Math.max(80, fw() * 1.3);
      },
      near: function (x, y) {
        if (!this.list) this.measure();
        var best = null, bd = 1e9, R = this.R;
        this.list.forEach(function (o) {
          var dx = x - o.c.x, dy = y - o.c.y, dd = Math.sqrt(dx * dx + dy * dy);
          var inZone = o.zone && x >= o.zone.x && x <= o.zone.x + o.zone.w && y >= o.zone.y - 20 && y <= o.zone.y + o.zone.h;
          if ((dd < R || inZone) && dd < bd) { bd = dd; best = o; }
        });
        return best;
      },
      target: function (x, y, dist) { var o = dist > 34 ? this.near(x, y) : null; return o ? o.t : null; },
      glow: function () {},
      flick: function (x, y, rel, dist) {
        if (dist < 40 || !this.list || !this.list.length) return null;
        var vl = Math.sqrt(rel.vx * rel.vx + rel.vy * rel.vy), best = null, bc = Math.cos(35 * Math.PI / 180);
        if (!vl) return null;
        this.list.forEach(function (o) {
          var tx = o.c.x - x, ty = o.c.y - y, tl = Math.sqrt(tx * tx + ty * ty);
          if (!tl) return;
          var cs = (tx * rel.vx + ty * rel.vy) / (tl * vl);
          if (cs >= bc) { bc = cs; best = o; }
        });
        return best ? best.t : null;
      },
      magnet: function () { if (!this.list) this.measure(); return this.list && this.list.length === 1 ? this.list[0].land : null; },
      /* Einrasten: Über einem Ziel zieht der Magnet die Karte an genau die Stelle, an der sie landen wird – bei mehreren
       * Zielen an das, über dem der Finger gerade ist (sonst an das einzige) */
      hover: function (t, dg) {
        if (dg && this.list) {
          var hit = null;
          this.list.forEach(function (o) { if (o.t === t) hit = o; });
          J.magnet(dg.main, hit ? hit.land : this.list.length === 1 ? this.list[0].land : null);
        }
        $('dkField').classList.toggle('drop', !!t);
        for (var k in cardNodes) cardNodes[k].classList.toggle('hover', !!t && t === 'b:' + k);
        slots.forEach(function (s) { s.classList.toggle('hover', !!t && (t === 'play' || t === 'shove') && s.classList.contains(t === 'play' ? 'next' : 'shove')); });
      },
      drop: function (t, dg, rel) {
        var it = dg.items[0], d = disp();
        if (!it || !canAct() || !d.my) return false;
        var a = t === 'shove' ? { t: 'transfer', card: id } : t.indexOf('b:') === 0 ? { t: 'beat', card: id, on: t.slice(2) }
          : d.my.canAttack ? { t: 'attack', cards: [id] } : { t: 'throw', cards: [id] };
        send(a, id, { wrap: it.wrap, vel: { vx: rel.vx, vy: rel.vy } });
        return true;
      }
    };
  }

  /* ---------- Momente: Ton, Feder, großes Wort ---------- */
  function landFx(t, card, on, seat, d) {
    var v = d ? d.v : cur.view, me = v.you, gain = seat === me ? 1 : 0.6;
    if (t === 'beat') {
      Snd.play('beat', 0, { gain: gain });
      var a = cardNodes[on];
      if (a) J.kick(J.body(a), { y: 90 }, 'lift');
      if (isTrump(v, card) && !isTrump(v, on)) { Snd.play('ting', 60); glint(card); }
    } else {
      Snd.play(t === 'attack' ? 'slap' : 'place', 0, { gain: gain, semis: Math.min(7, boutNotes) });
      boutNotes++;
    }
    var c = cardNodes[card];
    if (c && c.parentNode) J.kick(J.body(c.parentNode), { s: -0.9 }, 'lift');
  }
  /* Glanzstreifen über eine Trumpfkarte (vorgerenderter Verlauf, nur translateX) */
  function glint(card) {
    var c = cardNodes[card];
    if (!c || J.reduced()) return;
    var g = el('i', 'dk-glint');
    c.appendChild(g);
    setTimeout(function () { drop(g); }, 520);
  }
  function seatPoint(seat) {
    var v = view();
    if (!v) return null;
    if (seat === v.you) { var r = rectOf($('dkHandScroll')); return { x: r.x + r.w / 2, y: r.y + r.h * 0.3 }; }
    var c = chips[seat];
    if (!c || !c.parentNode) return null;
    var ar = rectOf(c._av);
    return { x: ar.x + ar.w / 2, y: ar.y + ar.h / 2 };
  }
  /* Großes Wort (DESIGN.md 4.1): am Platz des Handelnden (knapp unter dem Chip) oder über dem Feld */
  function word(text, kind, seat) {
    var layer = $('fx'), W = window.innerWidth, c = null;
    var v = view();
    if (seat != null && v && seat !== v.you && chips[seat]) { var cr = rectOf(chips[seat]); c = { x: cr.x + cr.w / 2, y: cr.y + cr.h + 26 }; }
    else if (seat != null && v && seat === v.you) { var br = rectOf($('dkBand')); c = { x: br.x + br.w / 2, y: br.y - 30 }; }
    if (!c) { var fr = rectOf($('dkField')); c = { x: fr.x + fr.w / 2, y: fr.y + fr.h / 2 }; }
    if (wordNode) { var old = wordNode; J.tween(old._jb, { o: 0, y: -12 }, { dur: 150 }).then(function () { drop(old); }); }
    var w = el('div', 'bigword' + (kind ? ' ' + kind : ''));
    w.appendChild(el('span', 'bw-t', text));
    layer.appendChild(w);
    /* ganz im Bild: Breite einmal messen (das Wort steht schräg, −6°) */
    var tw = w.firstChild.offsetWidth || 240, half = Math.min(W / 2 - 6, tw / 2 + 10);
    if (tw + 20 > W) w.firstChild.style.fontSize = Math.floor(parseFloat(getComputedStyle(w.firstChild).fontSize) * (W - 24) / tw) + 'px';
    c.x = Math.max(half, Math.min(W - half, c.x));
    w.style.left = Math.round(c.x) + 'px';
    w.style.top = Math.round(c.y) + 'px';
    wordNode = w;
    var b = J.body(w, null, { fx: true });
    if (J.reduced()) { J.set(b, { o: 0 }); J.tween(b, { o: 1 }, { dur: 140 }); }
    else { J.set(b, { s: 0.4, o: 0 }); J.to(b, { s: 1, o: 1 }, 'stamp'); }
    J.later(J.reduced() ? 700 : 750, function () {
      if (wordNode !== w) return;
      J.tween(b, { o: 0, y: -20 }, { dur: 180, ease: 'inQuad' }).then(function () { drop(w); if (wordNode === w) wordNode = null; });
    });
  }
  function confetti(seat) {
    if (J.reduced()) return;
    var c = seatPoint(seat), layer = $('fx');
    if (!c) return;
    var bits = [];
    for (var i = 0; i < 18; i++) {
      var n = el('i', 'cf c' + (i % 4));
      n.style.left = Math.round(c.x) + 'px';
      n.style.top = Math.round(c.y) + 'px';
      n.style.setProperty('--dx', Math.round((Math.random() - 0.5) * 220) + 'px');
      n.style.setProperty('--dy', Math.round(-60 - Math.random() * 120) + 'px');
      n.style.setProperty('--rot', Math.round((Math.random() - 0.5) * 720) + 'deg');
      n.style.setProperty('--d', (Math.random() * 0.12).toFixed(2) + 's');
      bits.push(n);
      layer.appendChild(n);
    }
    setTimeout(function () { bits.forEach(drop); }, 1400);
  }
  function spotlight(seat, ms) {
    var c = seatPoint(seat);
    if (!c) return null;
    var sp = el('div', 'spot dk-spot');
    sp.style.background = 'radial-gradient(circle at ' + Math.round(c.x) + 'px ' + Math.round(c.y) + 'px, rgba(0,0,0,0) 0, rgba(0,0,0,0) 58px, rgba(0,0,0,.62) 190px)';
    $('fx').appendChild(sp);
    var b = J.body(sp, { o: 0 }, { fx: true });
    J.tween(b, { o: 1 }, { dur: 200 }).then(function () { return J.wait(ms || 900); }).then(function () {
      return J.tween(b, { o: 0 }, { dur: 320 });
    }).then(function () { drop(sp); });
    return sp;
  }
  function flashEdge(cls) {
    if (!K.glow() || !visible()) return;
    var g = $('turnGlow');
    g.classList.remove('go', 'def');
    void g.offsetWidth;
    g.classList.add('go');
    if (cls) g.classList.add(cls);
  }
  function handWave() {
    if (J.reduced() || !visible()) return;
    var bx = $('dkHand'), n = handOrder.length, mid = (n - 1) / 2, max = 0;
    handOrder.forEach(function (id, i) {
      var hc = handNodes[id], dl = Math.round(Math.abs(i - mid) * 25);
      if (!hc) return;
      if (dl > max) max = dl;
      hc.style.setProperty('--wd', dl + 'ms');
    });
    bx.classList.remove('wave');
    void bx.offsetWidth;
    bx.classList.add('wave');
    setTimeout(function () { bx.classList.remove('wave'); }, max + 520);
  }
  /* „Du bist dran“: einmal, wenn ich angreifen oder verteidigen muss (Ton, Vibration, Rand, Hand-Welle) */
  function turnSignal(prevKey) {
    var v = view();
    if (!v || v.phase !== 'play') { turnKey = ''; return; }
    var d = disp(), need = myNeed(d);
    /* je Durchgang (lastClose) und Verteidiger einmal – Schieben macht einen neuen Verteidiger */
    var key = need === 'attack' || need === 'defend' ? need + ':' + v.defender + ':' + lastClose : '';
    if (!key || key === turnKey) { if (!key) turnKey = ''; return; }
    turnKey = key;
    if (K.emoTurn) K.emoTurn();     // offener Reaktionsfächer klappt zu, Vorschlags-Chips weichen – die Hand ist frei
    if (prevKey === 'skip') return;
    if (need === 'defend') Snd.play('glocke', 0, { semis: -4, group: 'turn' }); else Snd.turn();
    Hap.fire('turn');
    flashEdge(need === 'defend' ? 'def' : '');
    handWave();
  }

  /* ---------- Snapshots: Ereignisse zeigen (DESIGN.md 4.2) ---------- */
  function owns(snap) { return !!(snap && snap.stage === 'game' && snap.view && snap.view.game === 'durak'); }
  function reset() {
    autoStop();
    ov = null; sel = null; pend = null; optSeen = {}; clones = {}; incoming = {}; boutNotes = 0; chain = 0; fieldN = 0;
    if (endRun) endRun = null;
    if (stampNode) { drop(stampNode); stampNode = null; }
    wordNode = null;
    overShown = false;
    J.finishAll();
    J.instant(false);
    /* Effekte weg – nur laufende Emoji-Reaktionen (und ihr Zielring) dürfen zu Ende steigen (sie enden selbst) */
    var fxl = $('fx'), kids = Array.prototype.slice.call(fxl.children);
    kids.forEach(function (n) { if (!n.classList.contains('emo-f') && !n.classList.contains('emo-ring')) fxl.removeChild(n); });
    /* Neue Runde (Revanche, „Ohne Warten starten“): Chips der Endkarte und ein offener Fächer weichen */
    if (K.emoCover) K.emoCover();
  }
  function leave() {
    if (!active) return;
    active = false;
    reset();
    doc.body.removeAttribute('data-game');
    clear($('dkHand')); handNodes = {}; handOrder = [];
    clear($('dkField')); $('dkField').appendChild(pipsEl); slots = []; cardNodes = {}; fieldGeo = null; relayout(); layKey = '';
    for (var s in chips) drop(chips[s]);
    chips = {}; chipSig = {}; arrowKey = '';
    $('dkOver').classList.remove('open', 'shown');
  }
  function settle() {
    ov = null;
    for (var c in clones) if (!clones[c].parentNode) delete clones[c];
    for (var id in incoming) reveal(id);
    render();
    J.instant(false);
    ghostPlan();
  }
  function apply(snap, prev, skip) {
    var pc = cur;
    cur = snap;
    if (!active) { active = true; doc.body.setAttribute('data-game', 'durak'); }
    var v = snap.view, me = v.you;
    var pv = prev && owns(prev) && prev.code === snap.code ? prev.view : null;
    /* neue Runde oder Sprung zurück */
    var fresh = !pv || v.seq < pv.seq || (pv.phase === 'over' && v.phase === 'play');
    if (fresh) { reset(); fieldGeo = null; relayout(); }
    var ev = v.ev;
    if (fresh) { lastClose = -1; relief = false; lastBito = []; }
    if (ev && (ev.t === 'bita' || ev.t === 'took')) {
      if (lastClose !== ev.seq && ev.seq === v.seq) relief = true;
      lastClose = ev.seq;
      if (ev.t === 'bita' && Array.isArray(ev.pile)) lastBito = ev.pile.slice();
    }
    /* Eigener vorläufiger Zug: bestätigt (seq gestiegen) oder abgelehnt? */
    var bounce = false;
    pendWrap = null;
    if (pend) {
      /* Beantwortet ist der Zug erst, wenn der Host ihn bestätigt hat (Gast: keine offene Aktion mehr). Kommt vorher
       * der Zug eines anderen an (bei Durak legen mehrere gleichzeitig), wird weiter gewartet. */
      var answered = snap.isHost || (snap.pending === 0 && snap._n > pend.after);
      if (answered) {
        var onTable = pend.card && v.table.some(function (x) { return x.a === pend.card || x.d === pend.card; });
        var inHand = pend.card && v.players[me].hand.indexOf(pend.card) >= 0;
        if (v.seq === pend.seq || (pend.card && inHand && !onTable)) bounce = true;
        else {
          /* bestätigt: Ist der vorläufige Klon noch unterwegs, fliegt er im Ereignis an den echten Platz weiter */
          var mineEv = ev && ev.seq === v.seq && v.seq === pend.seq + 1 && ev.seat === me && (ev.act || ev.t) === pend.t;
          var pw = pend;
          pend = null;
          if (mineEv && pw.wrap && !pw.landed && pw.wrap.parentNode) pendWrap = pw;
          else if (pw.wrap && !pw.landed) drop(pw.wrap);
        }
      }
    }
    if (bounce) reject(pend && pend.card ? 'Zu spät – schon vergeben' : 'Das hat nicht geklappt – bitte nochmal');
    if (sel && (!v.my || v.my.role !== 'defender' || (sel.card && v.players[me].hand.indexOf(sel.card) < 0) ||
      (sel.on && !v.table.some(function (x) { return x.a === sel.on && !x.d; })))) sel = null;

    if (pv && ev && ev.seq === v.seq && v.seq > pv.seq && !skip && ev.auto) {
      K.toast(ev.seat === me ? 'Zeit abgelaufen – es wurde für dich gespielt' : 'Zeit abgelaufen: Für ' + nameOf(v, ev.seat) + ' wurde gespielt');
      Snd.play('timeout');
      if (ev.seat === me) Hap.fire('bad');
    }
    /* Jemand hat die laufende Partie verlassen */
    if (pv && prev && prev.lobby && snap.lobby && v.seq >= pv.seq) {
      snap.lobby.players.forEach(function (q, i) {
        var was = prev.lobby.players[i];
        if (q.left && was && !was.left && was.name === q.name) K.toast(q.name + ' hat verlassen – ein Bot spielt weiter');
      });
    }
    var anim = !skip && screenOn() && visible();
    /* neue Runde: Die Strafe des letzten Durak meldet sich einmal (Ohren schlenkern) */
    if (fresh && anim && pv) J.later(900, wigAll);
    var p = null;
    try {
      if (anim && v.seq === 1 && ev && ev.t === 'deal' && (fresh || !pv)) p = animDeal(v);
      else if (anim && pv && pv.phase === 'play' && ev && ev.seq === v.seq && v.seq === pv.seq + 1) p = animEv(pv, v);
    } catch (e) { console.error(e); p = null; }
    if (!p) {
      if (!pend) optSeen = {};
      if (endRun && !endRun.done) endRun = null;
      if (pendWrap) { if (pendWrap.wrap) drop(pendWrap.wrap); pendWrap = null; }
      if (!visible() || skip || !pv || (v.seq !== pv.seq && v.seq !== pv.seq + 1)) J.finishAll();
      if (v.phase === 'over') overNow();
      settle();
      turnSignal(fresh && !anim ? 'skip' : '');
      return null;
    }
    var lastNow = isLastCard(pv, v);
    return p.then(function () { settle(); turnSignal(); if (lastNow) lastCard(); }, function (e) {
      console.error(e);
      if (endRun) { endRun = null; overNow(); }
      settle();
    });
  }
  /* Letzte Karte (4.2, fx last): Der Stapel ist leer und ich habe nur noch eine Karte – sie pulst golden, der Rand
   * schimmert einmal, zwei tiefe Herzschläge. Einmal je Runde und nur beim Übergang auf eine Karte. */
  function isLastCard(pv, v) {
    if (!pv || v.phase !== 'play') return false;
    var me = v.you, p = v.players[me], q = pv.players[me];
    if (!p || p.out || v.stock > 0 || p.hand.length !== 1) return false;
    return !(q && pv.stock === 0 && q.hand.length === 1);
  }
  function lastCard() {
    var v = view();
    if (!v || v.players[v.you].hand.length !== 1) return;
    var id = v.players[v.you].hand[0], hc = handNodes[id];
    Snd.play('heartbeat');
    flashEdge('');
    if (!hc) return;
    hc.classList.remove('lastc'); void hc.offsetWidth; hc.classList.add('lastc');
    if (!J.reduced()) { J.kick(J.body(hc._card), { s: 1.2 }, 'lift'); J.later(240, function () { if (handNodes[id]) J.kick(J.body(handNodes[id]._card), { s: 0.9 }, 'lift'); }); }
    setTimeout(function () { hc.classList.remove('lastc'); }, 1700);
  }
  var lastClose = -1;    // seq des letzten beendeten Durchgangs (für „Du bist dran“)
  var pendWrap = null;   // bestätigter eigener Zug: der vorläufige Klon wird im Ereignis weitergeführt

  /* Austeilen: 6 Karten je Spieler im Kreis vom Stapel, eigene drehen sich um; dann dreht sich der Trumpf auf */
  function animDeal(v) {
    var me = v.you, n = v.players.length, total = 6 * n, hold = {};
    v.players.forEach(function (p, i) { if (i !== me) hold[i] = p.n; });
    v.players[me].hand.forEach(function (c) { incoming[c] = 1; });
    ov = { hold: hold, hhide: {}, stock: v.stock + total, tc: false, held: true, deal: true, table: [] };
    render();
    var from = rectOf($('dkStack'));
    if (!from.w) from = rectOf($('dkStock'));
    var step = Math.min(70, 1500 / total), flights = [], k = 0, mine = ov;
    /* Jeder Klon entsteht erst, wenn seine Karte losfliegt (J.later, wie KARMA): Sonst lägen bei 8 Spielern 48 Klone
     * mit eigener Ebene gleichzeitig auf dem Stapel (DESIGN.md 2.10: höchstens 24 wache Körper, ≈ 40 Ebenen) */
    for (var r = 0; r < 6; r++) {
      for (var j = 0; j < n; j++) {
        (function (seat, k, r) {
          var id = seat === me ? v.players[me].hand[r] : null;
          var to = id ? (handSlotRect(id) || handCenter()) : seatBox(seat, from.w || 40);
          flights.push(new Promise(function (res) {
            J.later(k * step, function () {
              /* abgebrochen (neue Runde, Sprung): nichts mehr anlegen */
              if (ov !== mine) { if (id) reveal(id); return res(); }
              if (ov) { ov.stock = Math.max(v.stock, ov.stock - 1); $('dkStockN').textContent = String(ov.stock); }
              if (k % 2 === 0) Snd.play('deal', 0, { gain: 0.5 });
              var w = id ? J.card(face(id), cardW(), back(), $('fx')) : J.card(back(), from.w || 40, null, $('fx'));
              J.fly(w, from, to, {
                dur: 260, arc: id ? 30 : 18, flip: !!id, land: id ? 0.6 : 0, still: k < total - 1, spin: 0,
                onLand: function () { if (id) reveal(id); else { rollChip(seat); sink(w); } }
              }).then(res, res);
            });
          }));
        })(j, k++, r);
      }
    }
    return Promise.all(flights).then(function () {
      if (!ov || ov !== mine) return null;
      /* Trumpf dreht sich auf und rutscht quer unter den Stapel; dann fliegt eine kleine Kopie in die Trumpf-Pille
       * (so ist klar, was die Pille oben bedeutet) */
      ov.tc = true; ov.deal = false; ov.tpw = true;
      render();
      var tcNode = $('dkTrumpCard').firstChild;
      if (!tcNode || !visible()) return null;
      var to = flatRect(tcNode); to.r = 90;
      tcNode.classList.add('inflight');
      var w = J.card(face(v.trumpCard), to.w, back(), $('fx'));
      var sr = rectOf($('dkStock')), mid = { x: sr.x + sr.w / 2 - to.w / 2, y: sr.y + sr.h / 2 - to.h / 2 - 6, w: to.w, h: to.h, r: 0 };
      return J.fly(w, mid, to, { flip: true, dur: 540, arc: 22, land: 0.8, spin: 0, onLand: function () { tcNode.classList.remove('inflight'); Snd.play('trump'); } }).then(function () {
        var pc = $('dkTrump').querySelector('.tp-c');
        if (!pc || !ov || ov !== mine) return null;
        var pr = rectOf(pc), cx = pr.x + pr.w / 2, cy = pr.y + pr.h / 2, mw = pc.offsetHeight || 27;
        var mini = J.card(face(v.trumpCard), mw, null, $('fx'));
        return J.fly(mini, to, { x: cx - mw / 2, y: cy - mw * 0.7, w: mw, h: mw * 1.4, r: 83 }, { dur: 420, arc: 40, land: 0.4, spin: 0, onLand: function () {
          if (ov) ov.tpw = false;
          renderTop(disp());
          pulseTrump();
          Snd.play('flip', 0, { gain: 0.4 });
        } });
      });
    });
  }
  /* Eine Karte, die beim Gegner ankommt (Austeilen, Nachziehen, Nehmen), schlüpft in seinen Avatar: kleiner und
   * ausgeblendet – sie bleibt nicht auf Gesicht und Kartenzahl liegen, solange der Strom noch läuft */
  function sink(w) {
    var b = w && w._jb;
    if (b) J.tween(b, { o: 0, s: b.p.s * 0.55 }, { dur: 120, ease: 'outQuad', remove: true });
  }
  function seatBox(seat, w) {
    var v = view(), c = chips[seat];
    if (v && seat === v.you) return handCenter();
    if (!c || !c.parentNode) { var tr = rectOf($('dkTable')); return box({ x: tr.x + tr.w / 2, y: tr.y }, w * 0.35); }
    var r = rectOf(c._av), sw = Math.max(14, w * 0.35);
    return box(center(r), sw);
  }

  /* Ein Ereignis (seq + 1) zeigen. Ablauf: Handlung (Flug aufs Feld) → Moment → ggf. Bito / Nehmen → Nachziehen → Raus → Ende */
  function animEv(pv, v) {
    var ev = v.ev, me = v.you, close = ev.t === 'bita' || ev.t === 'took', act = close ? ev.act : ev.t, seat = ev.seat;
    var placed = [], table = pv.table.map(function (x) { return { a: x.a, d: x.d, by: x.by }; });
    if (act === 'attack' || act === 'throw') (ev.cards || []).forEach(function (c) { placed.push({ id: c, def: false }); table.push({ a: c, d: null, by: seat }); });
    else if (act === 'beat') { placed.push({ id: ev.card, def: true, on: ev.on }); table.forEach(function (x) { if (x.a === ev.on) x.d = ev.card; }); }
    else if (act === 'transfer') { placed.push({ id: ev.card, def: false }); table.push({ a: ev.card, d: null, by: seat }); }
    var fhide = {}, hold = {}, hhide = {};
    var pw = pendWrap; pendWrap = null;
    /* Eigene Karten, die schon vorläufig liegen, fliegen nicht noch einmal; ein noch fliegender Klon fliegt weiter */
    placed.forEach(function (x) { if (!(seat === me && optSeen[x.id]) || (pw && pw.card === x.id)) fhide[x.id] = 1; });
    var seen = optSeen;
    if (!pend) optSeen = {};   // gilt nur für genau diesen Zug (später, etwa per Zeitablauf gelegt, fliegt die Karte wieder)
    var drawn = close ? (ev.draws || []) : [];
    var stockBefore = v.stock;
    drawn.forEach(function (q) { stockBefore += q.n; if (q.seat !== me) hold[q.seat] = (hold[q.seat] || 0) + q.n; });
    /* Eigene neue Karten (aufgenommen oder gezogen) bleiben verborgen, bis sie landen */
    var oldHand = {};
    pv.players[me].hand.forEach(function (c) { oldHand[c] = 1; });
    var gotTaken = [], gotDrawn = [];
    v.players[me].hand.forEach(function (c) {
      if (oldHand[c]) return;
      if (ev.t === 'took' && ev.def === me && (ev.pile || []).indexOf(c) >= 0) gotTaken.push(c);
      else gotDrawn.push(c);
    });
    gotTaken.concat(gotDrawn).forEach(function (c) { incoming[c] = 1; });
    if (ev.t === 'took' && ev.def !== me) hold[ev.def] = (hold[ev.def] || 0) + (ev.n || 0);
    var roles = { attacker: pv.attacker, defender: pv.defender, taking: pv.taking, done: pv.done || {}, clock: pv.clock || [] };
    /* Endet die Partie mit diesem Zug, kommt die Strafe erst mit dem Stempel (nicht schon beim Flug) */
    if (v.phase === 'over') endRun = { done: false };
    ov = {
      table: close ? table : null, fhide: fhide, hold: hold, hhide: hhide, held: true, roles: roles,
      stock: close ? stockBefore : null, disc: close && ev.t === 'bita' ? pv.discard : null, tc: pv.stock > 0
    };
    render();
    var chainP = Promise.resolve();
    /* 1. Handlung */
    if (placed.length) chainP = flyPlaced(placed, seat, pw, v, act, seen);
    chainP = chainP.then(function () { return moment(act, ev, pv, v); });
    /* 2. Bito oder Nehmen */
    if (close) chainP = chainP.then(function () { return sweep(ev, pv, v, gotTaken); });
    /* 3. Nachziehen */
    if (drawn.length) chainP = chainP.then(function () { return animDraws(ev, pv, v, gotDrawn); });
    /* 4. Rollen springen um (Pfeil dreht), Raus, Ende */
    chainP = chainP.then(function () {
      if (!ov) return null;
      ov.roles = null;
      if (close) { boutNotes = 0; }
      render();
      var outs = (ev.out || []).filter(function (s) { return !(v.phase === 'over' && s === v.loser); });
      if (outs.length && !(v.phase === 'over')) { outs.forEach(function (s, i) { J.later(i * 160, function () { outFx(s); }); }); return J.wait(420); }
      if (outs.length && v.phase === 'over') outs.forEach(function (s) { outFx(s, true); });
      return null;
    });
    if (v.phase === 'over') chainP = chainP.then(function () { return endSeq(v, pv); });
    return chainP;
  }
  /* Karten fliegen aufs Feld: eigene aus der Hand (oder vom vorläufigen Klon), fremde klein vom Chip, aufgedeckt */
  function flyPlaced(placed, seat, pw, v, act, seen) {
    var me = v.you, flights = [];
    placed.forEach(function (x, i) {
      var to = fieldRect(x.id), node = cardNodes[x.id];
      if (!to || !node) { if (node) node.classList.remove('inflight'); return; }
      if (seat === me && seen[x.id] && !(pw && pw.card === x.id)) return;   // liegt schon (vorläufig gelandet)
      var mineClone = pw && pw.card === x.id && pw.wrap && pw.wrap.parentNode ? pw.wrap : null;
      var t = x.def ? 'beat' : act === 'attack' && i === 0 ? 'attack' : 'throw';
      var o = {
        delay: i * 60, land: x.def ? 1.5 : i === placed.length - 1 && placed.length > 1 ? 1.35 : 1,
        onLand: function (quiet) {
          if (ov && ov.fhide) delete ov.fhide[x.id];
          node.classList.remove('inflight');
          if (!quiet) landFx(t, x.id, x.on, seat, null);
        }
      };
      if (mineClone) { o.dur = 170; o.arc = 0; o.spin = 0; clones[x.id] = mineClone; flights.push(J.fly(mineClone, null, to, o)); return; }
      var from;
      if (seat === me) { from = handCenter(); }
      else { from = seatBox(seat, to.w); o.flip = true; o.fromScale = 0.35; nod(seat, 0.6); }
      var w = J.card(face(x.id), to.w, seat === me ? null : back(), $('fx'));
      clones[x.id] = w;
      flights.push(J.fly(w, from, to, o));
    });
    return Promise.all(flights);
  }
  /* Was der Zug bedeutet – nach der Landung */
  function moment(act, ev, pv, v) {
    var me = v.you, seat = ev.seat;
    if (act === 'transfer') {
      chain++;
      if (seat === me) learn('shove');
      /* Pfeil dreht zum neuen Verteidiger, Schild und Schwert tauschen */
      if (ov) ov.roles = { attacker: v.attacker, defender: v.defender, taking: v.taking, done: v.done || {}, clock: v.clock || [] };
      render();
      var big = chain >= 3 ? 'Dreifach!' : chain === 2 ? 'Doppelt geschoben!' : 'Geschoben!';
      word(big, chain >= 2 ? 'chain' : 'def', ev.to === me ? me : ev.to);
      if (chain >= 2 && ev.to !== me) K.emoSuggest([3, 2, 0], ev.to);
      Snd.play('shove', 0, { semis: (chain - 1) * 5 });
      if (chain >= 3) J.later(200, function () { J.shake($('app'), 4); });
      if (ev.to === me && seat !== me) { flashEdge('def'); }
      return J.wait(260);
    }
    if (act !== 'transfer') chain = 0;
    if (act === 'take') {
      if (ov) ov.roles = { attacker: pv.attacker, defender: pv.defender, taking: true, done: pv.done || {}, clock: pv.clock || [] };
      render();
      word('Nimmt!', 'mute', seat);
      if (seat !== me) K.emoSuggest([0, 4, 1], seat);
      Snd.play('knock', 0, { gain: 0.6 });
      bump(seat, 1.6);
      return J.wait(ev.t === 'took' ? 220 : 120);
    }
    if (act === 'done') {
      if (ov) { var dn = {}; for (var k in (pv.done || {})) dn[k] = 1; dn[seat] = true; ov.roles = { attacker: pv.attacker, defender: pv.defender, taking: pv.taking, done: dn, clock: pv.clock || [] }; }
      render();
      bump(seat, 1.8);
      Snd.play('flip', 0, { gain: 0.5 });
      return ev.t === 'bita' || ev.t === 'took' ? J.wait(140) : null;
    }
    return null;
  }
  /* Bito: Paare schieben sich zusammen und gleiten gedreht zur Ablage. Nehmen: Sammeln, dann Strom zum Nehmer. */
  function sweep(ev, pv, v, gotTaken) {
    var me = v.you, ids = (ev.pile || []).slice(), layer = $('fx'), list = [];
    /* Klone, die gerade erst gelandet sind und noch ausfedern, weichen den Sammel-Klonen (sonst läge die Karte doppelt) */
    ids.forEach(function (id) { if (clones[id]) { drop(clones[id]); delete clones[id]; } });
    /* Bito: Nur die obersten 4 Karten drehen sich im Flug um (3D, zwei Seiten); die darunter gleiten flach und
     * verblassen in den Stapel – so bleiben es bei 6 Paaren nicht 12 Umdreh-Klone (DESIGN.md 2.10) */
    var flipFrom = ids.length - 4;
    ids.forEach(function (id, i) {
      var r = fieldRect(id);
      if (!r) return;
      var fl = ev.t === 'bita' && !J.reduced() && i >= flipFrom;
      /* Vorderseite zuerst (als „Rückseite“ des Klons bei ry 180), unterwegs dreht sie sich auf die Rückseite */
      var w = fl ? J.card(back(), r.w, face(id), layer) : J.card(face(id), r.w, null, layer);
      J.set(w._jb, fl ? { x: r.x, y: r.y, r: r.r, ry: 180 } : { x: r.x, y: r.y, r: r.r });
      list.push({ id: id, w: w, r: r, flip: fl });
    });
    if (ov) { ov.table = []; ov.sweep = ev.t; ov.roles = { attacker: pv.attacker, defender: pv.defender, taking: ev.t === 'took', done: {}, clock: [] }; }
    render();
    if (!list.length) return null;
    var fr = rectOf($('dkField')), mid = { x: fr.x + fr.w / 2, y: fr.y + fr.h / 2 };
    if (ev.t === 'bita') {
      var pairs = Math.floor(ids.length / 2), perfect = pairs >= 5 && pairs >= (pv.cap || 6);
      word(perfect ? 'Mauer!' : 'Bito!', perfect ? '' : '', null);
      if (perfect) K.emoSuggest([1, 2, 3], ev.def);
      if (perfect) { Snd.play('chord'); Snd.play('sparkle', 120); } else Snd.play('sweep');
      var dr = rectOf($('dkDiscStack'));
      if (!dr.w) dr = rectOf($('dkDisc'));
      var to = { x: dr.x, y: dr.y, w: dr.w, h: dr.h, r: -8 };
      /* Paare rücken zusammen (120 ms), dann gleiten sie schräg zur Ablage und drehen sich unterwegs um */
      var gather = J.reduced() ? Promise.resolve() : Promise.all(list.map(function (o) {
        return J.tween(o.w._jb, { x: o.r.x + (mid.x - o.r.x - o.r.w / 2) * 0.12, y: o.r.y + (mid.y - o.r.y - o.r.h / 2) * 0.12, r: o.r.r * 0.5, lift: 0.2 }, { dur: 120, ease: 'outQuad' });
      }));
      return gather.then(function () {
        var n = list.length;
        return Promise.all(list.map(function (o, i) {
          return J.fly(o.w, null, { x: to.x, y: to.y, w: to.w, h: to.h, r: to.r + ((hash(o.id) % 9) - 4) }, {
            delay: i * 22, dur: 360, arc: 30, land: 0, still: i < n - 1, flip: o.flip, o: J.reduced() || !o.flip ? 0 : null,
            onLand: function () { if (ov) { ov.disc = (ov.disc || 0) + 1; var dn = String(ov.disc); $('dkDiscN').textContent = dn; } if (i === n - 1) { render(); J.kick(J.body($('dkDisc')), { s: -1.4 }, 'lift'); Snd.play('place', 0, { gain: 0.4 }); } }
          });
        }));
      });
    }
    /* Nehmen */
    var taker = ev.def, mine = taker === me;
    /* „Nimmt!“ kam schon beim Ansagen (take, DESIGN.md 5.4) – am Ende des Durchgangs folgt nur noch der Strom.
     * Nur wenn das Nehmen nie angesagt wurde (Sicherheitsnetz), steht das Wort hier. */
    if (ev.act !== 'take' && !pv.taking) { word('Nimmt!', 'mute', taker); }
    Snd.play('gather', 0, { n: ids.length, gain: mine ? 1 : 0.7 });
    var g2 = J.reduced() ? Promise.resolve() : Promise.all(list.map(function (o, i) {
      return J.tween(o.w._jb, { x: mid.x - o.r.w / 2 + (i - list.length / 2) * 1.2, y: mid.y - o.r.h / 2 - i * 0.9, r: 0, lift: 0.15 }, { dur: 120, ease: 'outQuad' });
    }));
    return g2.then(function () {
      if (mine) render();   // Platz in der Hand entsteht (noch unsichtbar)
      var n = list.length, left = ev.n || n;
      return Promise.all(list.slice().reverse().map(function (o, k) {
        var to = mine ? (handSlotRect(o.id) || handCenter()) : seatBox(taker, o.r.w);
        return J.fly(o.w, null, to, {
          delay: k * 35, land: mine ? 0.6 : 0, dur: mine ? null : 360, still: k < n - 1,
          onLand: function () { if (mine) reveal(o.id); else { rollChip(taker, 1); left--; sink(o.w); } }
        });
      })).then(function () {
        if (mine) J.kick(J.body($('dkHand')), { y: 260 }, 'lift'); else bump(taker, 2.4);
      });
    });
  }
  /* Nachziehen: Hauptangreifer, Mitangreifer, Verteidiger zuletzt; Karte für Karte vom Stapel, 70 ms Versatz.
   * Ist der Stapel danach leer, war die letzte Karte die offene Trumpfkarte: Sie richtet sich auf und fliegt offen. */
  function animDraws(ev, pv, v, gotDrawn) {
    var me = v.you, list = [], drawn = ev.draws || [], k = 0;
    var lastTrump = pv.stock > 0 && v.stock === 0;
    var myIds = gotDrawn.slice();
    /* Reihenfolge meiner gezogenen Karten = Reihenfolge vom Stapel (unbekannt) – Platz in der Hand genügt */
    drawn.forEach(function (q) {
      for (var i = 0; i < q.n; i++) list.push({ seat: q.seat, id: q.seat === me ? myIds.shift() || null : null });
    });
    if (!list.length) return null;
    if (lastTrump) list[list.length - 1].trump = true;
    var from = rectOf($('dkStack'));
    if (!from.w) from = rectOf($('dkStock'));
    var low = v.stock <= 5;
    var flights = list.map(function (o, i) {
      var mine = o.seat === me, isT = !!o.trump;
      var id = isT ? v.trumpCard : o.id;
      var to = mine && o.id ? (handSlotRect(o.id) || handCenter()) : seatBox(o.seat, from.w || 40);
      var src = from, w;
      if (isT) {
        var tn = $('dkTrumpCard').firstChild;
        if (tn) { src = flatRect(tn); src.r = 90; tn.classList.add('inflight'); }
        w = J.card(face(v.trumpCard), mine ? cardW() : src.w, null, $('fx'));
      } else w = mine && id ? J.card(face(id), cardW(), back(), $('fx')) : J.card(back(), from.w || 40, null, $('fx'));
      return J.fly(w, src, to, {
        delay: 60 + i * 70, dur: isT ? 380 : 260, arc: mine ? 26 : 18, flip: !!(mine && id && !isT), land: mine ? 0.7 : 0, still: i < list.length - 1, spin: isT ? 0 : null,
        onStart: function () {
          if (ov) { ov.stock = Math.max(v.stock, (ov.stock || 0) - 1); var sn = ov.stock > 0 ? String(ov.stock) : ''; $('dkStockN').textContent = sn; if (ov.stock - (ov.tc ? 1 : 0) <= 0 || isT) renderStripOnly(); }
          Snd.play('draw', 0, { gain: mine ? 1 : 0.5, semis: low ? 2 : 0 });
          if (isT) { word('Letzte Karte!', 'small', null); Snd.play('glocke', 0, { semis: -12, group: 'fx', gain: 0.6 }); pulseTrump(); }
        },
        onLand: function () {
          if (mine && o.id) {
            reveal(o.id);
            var hc = handNodes[o.id];
            if (hc) { hc.classList.add('fresh'); setTimeout(function () { hc.classList.remove('fresh'); }, 2400); }
          } else if (!mine) { rollChip(o.seat, 1); sink(w); }
        }
      });
    });
    return Promise.all(flights).then(function () { if (ov) { ov.tc = false; } });
  }
  function renderStripOnly() { if (cur && cur.view) renderStrip(disp()); }
  function pulseTrump() { var t = $('dkTrump'); J.kick(J.body(t), { s: 3 }, 'lift'); }
  function outFx(seat, quiet) {
    var v = view();
    if (!v) return;
    /* quiet: Dieser Zug beendet auch die Runde – dann gehört der große Moment allein dem Durak-Stempel (4.1: nur ein
     * großer Moment zur Zeit). Kein Wort, kein Konfetti; nur die Platzzahl springt an den Chip. Ist die Runde
     * inzwischen vorbei (auch unentschieden), gilt das ebenso. */
    if (v.phase === 'over') quiet = true;
    if (!quiet) { word('Raus!', '', seat); Snd.play('win'); confetti(seat); if (seat !== v.you) K.emoSuggest([1, 5, 2], seat); }
    var c = chips[seat];
    if (c) { var b = J.body(c._role); J.set(b, { s: 1.4 }); J.to(b, { s: 1 }, 'stamp'); }
  }

  /* ---------- Spielende (DESIGN.md 4.4): Scheinwerfer, Stempel „DURAK“, Strafe, Wah-wah, dann Endkarte ----------
   * Zusammen ≈ 1,1 s bis zur Endkarte (ein Tipp kürzt alles auf ein Viertel). Bin ich der Durak, fällt der Stempel
   * groß auf meine Hand und die Strafe springt ans Band; sonst auf den Chip. */
  function endSeq(v, pv) {
    var loser = v.loser, me = v.you;
    /* Der Stempel (oder „Unentschieden“) ist jetzt der einzige große Moment: offene Reaktions-Vorschläge weichen */
    if (K.emoCover) K.emoCover();
    var run = endRun && !endRun.done ? endRun : { done: false };
    endRun = run;
    if (v.draw || loser == null) {
      word('Unentschieden', 'mute', null);
      return J.wait(700).then(function () { run.done = true; endRun = null; render(); overNow(); });
    }
    render();
    spotlight(loser, 650);
    /* Nur ein großer Moment zur Zeit (4.1): Ein noch stehendes Wort („Nimmt!“, „Bito!“) blendet aus, bevor der
     * Stempel fällt */
    if (wordNode) { var ow = wordNode; wordNode = null; J.tween(ow._jb, { o: 0, y: -12 }, { dur: 150 }).then(function () { drop(ow); }); }
    return J.wait(160).then(function () {
      var c = seatPoint(loser);
      if (!c) return null;
      var mine = loser === me;
      if (mine) { var hr = rectOf($('dkHandScroll')); c = { x: hr.x + hr.w / 2, y: hr.y + hr.h * 0.55 }; }
      var s = el('div', 'dk-stamp' + (mine ? ' big' : ''));
      if (mine) { var pp = el('b', 'pp'); pp.appendChild(el('span', null, 'Durak')); s.appendChild(pp); }
      else s.appendChild(el('span', null, 'Durak'));
      $('fx').appendChild(s);
      /* ganz im Bild halten (Chips am Rand): Breite und Höhe des gedrehten (−14°) Stempels einmal messen */
      var inner = s.firstChild, sw0 = inner.offsetWidth || 160, sh0 = inner.offsetHeight || 44;
      var cs = Math.cos(14 * Math.PI / 180), sn = Math.sin(14 * Math.PI / 180), bw = sw0 * cs + sh0 * sn, bh = sw0 * sn + sh0 * cs;
      var top0 = rectOf(doc.querySelector('#durak .dk-top')), W = window.innerWidth, H = window.innerHeight;
      c = { x: Math.max(bw / 2 + 8, Math.min(W - bw / 2 - 8, c.x)), y: Math.max(top0.y + top0.h + bh / 2 + 4, Math.min(H - bh / 2 - 8, c.y)) };
      s.style.left = Math.round(c.x) + 'px';
      s.style.top = Math.round(c.y) + 'px';
      if (stampNode) drop(stampNode);
      stampNode = s;
      var b = J.body(s, null, { fx: true });
      if (J.reduced()) { J.set(b, { r: -14, o: 0 }); J.tween(b, { o: 1 }, { dur: 140 }); }
      else { J.set(b, { s: 3, r: -4, o: 0 }); J.tween(b, { o: 1 }, { dur: 90 }); J.to(b, { s: 1, r: -14 }, 'stamp'); }
      return J.wait(140).then(function () {
        Snd.play('stamp');
        Hap.fire(mine ? 'stamp' : 'tick');
        J.shake($('app'), 6);
      });
    }).then(function () {
      /* Jetzt ist es heraus: Kopfleiste, Band und Strafe springen um */
      run.done = true;
      /* Die Strafe erscheint jetzt (display) – ihre Ohren schlenkern dreimal (ohne .wig, das wäre nur ein Durchgang) */
      var pens = doc.querySelectorAll('#durak .wig');
      for (var pi = 0; pi < pens.length; pi++) pens[pi].classList.remove('wig');
      render();
      var pn = loser === me ? $('dkPen') : chips[loser] ? chips[loser].querySelector('.dkc-pen') : null;
      if (pn && cur.room && cur.room.lastDurak === loser && !J.reduced()) {
        var pb = J.body(pn);
        J.set(pb, { y: -30, s: 0.4, r: -10 }); J.to(pb, { y: 0, s: 1, r: 0 }, 'lift');
        J.later(300, function () { J.kick(pb, { r: 160 }, 'wobble'); });
      }
      Snd.play('wahwah');
      return J.wait(J.reduced() ? 300 : 700);
    }).then(function () {
      /* Pogony (selten, 4.4 Schritt 7): Wurde der Durak zuletzt mit Sechsen erledigt, fliegen sie ihm als
       * Schulterklappen links und rechts an den Platz */
      var six = pogonyOf(pv, v);
      if (!six.length) return null;
      if (stampNode) { var st0 = stampNode; stampNode = null; J.tween(st0._jb, { o: 0 }, { dur: 160 }).then(function () { drop(st0); }); }
      return pogony(loser, six);
    }).then(function () {
      if (endRun === run) endRun = null;
      if (stampNode) { var st = stampNode; stampNode = null; J.tween(st._jb, { o: 0 }, { dur: 220 }).then(function () { drop(st); }); }
      overNow();
    });
  }
  /* Pogony: Die Runde endet damit, dass der Durak Sechsen nicht mehr loswird – er nimmt am Schluss einen Angriff mit
   * Sechsen auf, oder der letzte Zug gegen ihn legt Sechsen. Gezählt werden die zuletzt gelegten Angriffskarten der
   * anderen (höchstens 2). */
  function pogonyOf(pv, v) {
    var ev = v.ev, Ls = v.loser;
    if (!pv || !ev || v.draw || Ls == null) return [];
    var act = ev.t === 'bita' || ev.t === 'took' ? ev.act : ev.t;
    var placed = ev.seat !== Ls && (act === 'attack' || act === 'throw') ? (ev.cards || []) : ev.seat !== Ls && act === 'transfer' ? [ev.card] : [];
    var att = placed;
    if (ev.t === 'took' && ev.def === Ls) {
      att = pv.table.filter(function (x) { return x.by !== Ls; }).map(function (x) { return x.a; }).concat(placed);
    }
    return att.filter(function (c) { return c && rank(c) === 6; }).slice(-2);
  }
  function pogony(seat, six) {
    var v = view(), me = v ? v.you : -1, c, half;
    if (seat === me) { var tr = rectOf($('dkTag')); c = { x: tr.x + tr.w / 2, y: tr.y + tr.h / 2 }; half = tr.w / 2 + 4; }
    else { var ch = chips[seat]; if (!ch || !ch.parentNode) return null; var ar = rectOf(ch._av); c = { x: ar.x + ar.w / 2, y: ar.y + ar.h / 2 }; half = ar.w / 2; }
    word('Pogony!', '', seat);
    Snd.play('slap', 0, { gain: 0.8 });
    if (J.reduced()) return J.wait(600);
    var fr = rectOf($('dkField')), w0 = fw(), from = box({ x: fr.x + fr.w / 2, y: fr.y + fr.h * 0.45 }, w0), tw = 24, flights = [];
    [-1, 1].forEach(function (side, i) {
      var id = six[i % six.length], cl = J.card(face(id), tw, null, $('fx'));
      var to = { x: c.x + side * (half + 6) - tw / 2, y: c.y - half * 0.55 - tw * 0.7, w: tw, h: tw * 1.4, r: side * 74 };
      flights.push(J.fly(cl, from, to, { delay: i * 120, dur: 400, arc: 60, land: 1.2, keep: true, onLand: function () { Snd.play('place', 0, { gain: 0.6 }); bump(seat, 1.4); } }));
    });
    return Promise.all(flights).then(function () { return J.wait(450); });
  }
  function overNow() {
    var v = view();
    if (!v || v.phase !== 'over') return;
    var first = !overShown;
    if (first) { overShown = true; overAt = Date.now(); scratchSeq = v.seq; noteStreak(v); }
    renderOver(disp());
    if (!first) return;
    /* Die Endkarte gleitet herein: Meldungen und alte Vorschläge (am Tisch-Knopf) räumen ihr den Platz. Erst wenn sie
     * steht, bieten sich am Knopf unten links drei Reaktionen an – Schadenfreude mit Herz: Lachen, Klatschen, Prost;
     * bin ich selbst Durak: Schreck, Prost, Feuer über mir. Unentschieden: nichts, der Stempel genügt. */
    if (K.toastClear) K.toastClear();
    if (K.emoCover) K.emoCover();
    if (v.draw || v.loser == null) return;
    if (v.loser === v.you) K.emoSuggest([3, 5, 2], -1, 900); else K.emoSuggest([0, 1, 5], v.loser, 900);
  }
  /* Persönliche Serie (nur auf diesem Gerät): Runden ohne Durak */
  var streak = null;
  function noteStreak(v) {
    var s = {};
    try { s = JSON.parse(K.lsGet('karma.stats') || '{}') || {}; } catch (e) { s = {}; }
    var key = cur.code + ':' + v.seq + ':' + v.you + ':' + (v.players.map(function (p) { return p.name; }).join(','));
    if (s.lastKey === key) { streak = s.lastShow || null; return; }
    var was = s.dkStreak | 0, broke = !v.draw && v.loser === v.you;
    s.dkStreak = broke ? 0 : v.draw ? was : was + 1;
    streak = { n: broke ? was : s.dkStreak, broke: broke };
    s.lastKey = key; s.lastShow = streak;
    K.lsSet('karma.stats', JSON.stringify(s));
  }
  function renderOver(d) {
    var v = d.v, o = $('dkOver'), me = d.me;
    if (v.phase !== 'over' || !overShown) { o.classList.remove('open', 'shown'); o._k = ''; return; }
    var firstOpen = !o.classList.contains('open');
    var lob = cur.lobby ? cur.lobby.players.map(function (q) { return q.name; }).join(',') : '';
    var hist = cur.room && Array.isArray(cur.room.history) ? cur.room.history : [];
    var key = cur.code + ':' + v.seq + ':' + lob + ':' + v.players.map(function (p, s) { return K.winsOf(s); }).join(',') + ':' + (streak ? streak.n + (streak.broke ? 'b' : '') : '') + ':' + hist.join(',');
    renderAgain();
    if (o._k === key) return;
    o._k = key;
    var hero = $('dkOverHero'), list = $('dkOverList'), draw = !!v.draw || v.loser == null;
    clear(hero); clear(list);
    /* der neue Strich wird geritzt, sobald die Karte steht */
    var since = Date.now() - overAt;
    function scr(seat) { return seat === v.loser && scratchSeq === v.seq && since < 900 ? Math.max(0, 650 - since) : null; }
    function avatar(seat, cls) {
      var p = v.players[seat], av = el('span', cls);
      av.style.setProperty('--av-h', K.avatarHue(p.name));
      if (p.bot) av.innerHTML = svgUse('i-bot'); else av.appendChild(el('span', 'av-l', (p.name.charAt(0) || '?').toUpperCase()));
      return av;
    }
    /* Durak-Strichliste als Kreide direkt hinter dem Namen, mit kleiner Zahl davor („1×“) – ein einzelner Strich
     * allein sah aus wie ein Darstellungsfehler */
    function tally(seat) {
      var n = K.winsOf(seat);
      if (!n) return null;
      var w = el('span', 'dk-tl');
      w.appendChild(el('b', 'dk-tn', n + '×'));
      w.appendChild(K.tallyNode(n, scr(seat)));
      return w;
    }
    function nm(seat) { return seat === me ? 'Du' : short(v.players[seat].name); }
    /* Kopf: der Stempel IST die Überschrift – Durak mit großem Avatar, Strafe und Strichliste */
    hero.className = 'dk-hero' + (draw ? ' draw' : '') + (!draw && v.loser === me ? ' me' : '') + (firstOpen ? ' drop-in' : '');
    if (draw) hero.appendChild(el('span', 'dk-hstamp', 'Unentschieden'));
    else {
      hero.appendChild(el('span', 'dk-hstamp', 'Durak'));
      var hav = avatar(v.loser, 'dk-hav');
      hav.appendChild(el('i', 'dk-hpen'));
      hero.appendChild(hav);
      hero.appendChild(el('span', 'dk-hname', nm(v.loser)));
      var ht = tally(v.loser);
      if (ht) hero.appendChild(ht);
    }
    hero.setAttribute('aria-label', draw ? 'Unentschieden' : (v.loser === me ? 'Du bist' : nm(v.loser) + ' ist') + ' Durak');
    /* Plätze: ab 4 Zeilen zweispaltig (8 Spieler passen ohne Scrollen) */
    var rows = [];
    var tie = draw && v.ev && v.ev.over && Array.isArray(v.ev.out) ? v.ev.out : [];
    v.finished.forEach(function (seat, i) { var t = tie.indexOf(seat) >= 0; rows.push({ seat: seat, place: t ? '–' : (i + 1) + '.', cls: i === 0 && !t ? 'first' : t ? 'draw' : '' }); });
    if (draw) v.players.forEach(function (p, seat) { if (!p.out && v.finished.indexOf(seat) < 0) rows.push({ seat: seat, place: '–', cls: 'draw' }); });
    list.className = 'dk-places' + (rows.length > 3 ? ' two' : '');
    rows.forEach(function (x, k) {
      var r = el('div', 'dk-place' + (x.cls ? ' ' + x.cls : '') + (x.seat === me ? ' me' : '') + (firstOpen ? ' drop-in' : ''));
      if (firstOpen) r.style.setProperty('--k', String(k));
      r.appendChild(el('b', 'dk-pn', x.place));
      r.appendChild(avatar(x.seat, 'dk-pav'));
      r.appendChild(el('span', 'dk-pname', nm(x.seat)));
      var t = tally(x.seat);
      if (t) r.appendChild(t);
      list.appendChild(r);
    });
    /* Verlaufsstreifen (5.5): die letzten 10 Durak als kleine Avatare, ältester links, der neueste größer. Erst ab zwei
     * Runden – mit einer sagt es schon der Stempel. Wer gegangen ist, steht als blasses „?“ */
    var hb = $('dkHist');
    clear(hb);
    hb.hidden = hist.length < 2;
    if (hist.length >= 2) {
      hb.appendChild(el('span', 'dk-hl', 'Zuletzt'));
      var row = el('span', 'dk-hrow');
      hist.forEach(function (seat, i) {
        var last = i === hist.length - 1, p = seat >= 0 ? v.players[seat] : null;
        var c = el('span', 'dk-hc' + (last ? ' last' : '') + (seat === me ? ' me' : '') + (p ? '' : ' gone'));
        if (p) { c.style.setProperty('--av-h', K.avatarHue(p.name)); if (p.bot) c.innerHTML = svgUse('i-bot'); else c.textContent = (p.name.charAt(0) || '?').toUpperCase(); }
        else c.textContent = '?';
        if (firstOpen) c.style.setProperty('--k', String(i));
        row.appendChild(c);
      });
      hb.appendChild(row);
      hb.setAttribute('aria-label', 'Die letzten Durak: ' + hist.map(function (seat) { return seat >= 0 && v.players[seat] ? nm(seat) : 'weg'; }).join(', '));
    }
    var sk = $('dkStreak');
    sk.hidden = !streak || !streak.n;
    if (streak) {
      sk.className = 'dk-streak' + (streak.broke ? ' broke' : '');
      var st = 'Serie: ' + streak.n + (streak.n === 1 ? ' Runde' : ' Runden') + ' ohne Durak';
      sk.innerHTML = streak.broke ? '<s>' + st + '</s>' : st;
    }
    /* Der Durak-Chip (mit Strafe) bleibt über dem Blatt sichtbar (5.5): Hochkant endet das Blatt unter seinem
     * Chip (die Liste scrollt dann), quer kommt es von links, wenn der Chip rechts sitzt */
    var ob = o.querySelector('.dk-obox'), lc = !draw && v.loser !== me ? chips[v.loser] : null, lft = false, mh = '';
    if (lc && lc.parentNode) {
      var cr = rectOf(lc), IW = window.innerWidth, IH = window.innerHeight;
      if (K.isWide()) lft = cr.x + cr.w > IW - Math.min(380, IW * 0.52) - 6;
      else if (cr.y + cr.h > IH * 0.22) mh = 'min(78%, 560px, ' + Math.max(250, Math.round(IH - cr.y - cr.h - 12)) + 'px)';
    }
    o.classList.toggle('lft', lft);
    if (ob.style.maxHeight !== mh) ob.style.maxHeight = mh;
    if (firstOpen) { o.classList.add('open'); clearTimeout(overTimer); overTimer = setTimeout(function () { o.classList.add('shown'); }, 400); }
  }
  function overReady() { return Date.now() - overAt > 450; }
  /* ---------- Revanche: alle melden sich bereit, dann 3-s-Countdown (DESIGN.md 5.5, net.js room.again) ----------
   * Jeder (auch Gäste) tippt „Revanche“ und ist bereit; nochmal tippen nimmt es zurück – auch im Countdown. Die Chips
   * zeigen, wer bereit ist (Bots und Abwesende immer). Der Host kann ohne Warten starten. */
  var againWant = null, cdEnd = 0, cdSec = -1;
  function againMine() {
    var v = view(), arr = cur && cur.room && cur.room.again || [], mine = !!(v && arr[v.you] === true);
    if (againWant) { if (againWant.on === mine || Date.now() - againWant.at > 3000) againWant = null; else mine = againWant.on; }
    return mine;
  }
  function renderAgain() {
    var v = view();
    if (!v || v.phase !== 'over' || !overShown) { cdEnd = 0; return; }
    var arr = cur.room && cur.room.again || [], me = v.you, mine = againMine();
    var c = K.clock ? K.clock() : null, cd = c && c.kind === 'again' && mine ? Math.max(0, c.end - Date.now()) : -1;
    /* Chips: wer bereit ist */
    var box = $('dkReady'), key = v.players.map(function (p, s) { return (s === me ? mine : arr[s]) ? 1 : 0; }).join('') + ':' + v.players.map(function (p) { return p.name; }).join(',');
    if (box._k !== key) {
      var was = box._k ? box._k.split(':')[0] : '';
      box._k = key;
      clear(box);
      v.players.forEach(function (p, s) {
        var on = s === me ? mine : arr[s] === true;
        var ch = el('span', 'dk-rc' + (on ? ' on' : '') + (s === me ? ' me' : ''));
        ch.style.setProperty('--av-h', K.avatarHue(p.name));
        if (p.bot) ch.innerHTML = svgUse('i-bot'); else ch.appendChild(el('b', null, (p.name.charAt(0) || '?').toUpperCase()));
        ch.appendChild(el('i', 'dk-rk'));
        ch.setAttribute('aria-label', (s === me ? 'Du' : p.name) + (on ? ': bereit' : ': noch nicht bereit'));
        box.appendChild(ch);
        if (on && was && was.charAt(s) === '0' && !J.reduced()) { var b = J.body(ch); J.set(b, { s: 1.35 }); J.to(b, { s: 1 }, 'lift'); }
      });
    }
    /* Knopf: Revanche → Bereit (umrandet) → Countdown (füllt sich leer) */
    var b = $('dkRematch'), t = $('dkAgainTxt'), cls = 'btn dk-again' + (cd >= 0 ? ' go' : mine ? ' sec on' : ''), txt;
    var secs = cd >= 0 ? Math.max(1, Math.ceil(cd / 1000)) : 0;
    txt = cd >= 0 ? 'Los in ' + secs : mine ? 'Bereit' : 'Revanche';
    if (b.className !== cls) b.className = cls;
    if (t.textContent !== txt) t.textContent = txt;
    b.setAttribute('aria-pressed', mine ? 'true' : 'false');
    var bar = b.querySelector('.dk-cd');
    if (cd >= 0 && c.end !== cdEnd) {
      cdEnd = c.end;
      bar.style.transition = 'none';
      bar.style.transform = 'scaleX(' + Math.min(1, cd / (c.total || 3000)).toFixed(3) + ')';
      void bar.offsetWidth;
      bar.style.transition = 'transform ' + Math.round(cd) + 'ms linear';
      bar.style.transform = 'scaleX(0)';
    } else if (cd < 0 && cdEnd) { cdEnd = 0; bar.style.transition = 'none'; bar.style.transform = 'scaleX(0)'; }
    if (cd >= 0 && secs !== cdSec) { cdSec = secs; Snd.play('tick', 0, { gain: 0.8 }); }
    if (cd < 0) cdSec = -1;
    var others = v.players.some(function (p, s) { return s !== me && arr[s] !== true; });
    $('dkNow').hidden = !(cur.isHost && mine && cd < 0 && others);
  }
  function againTap() {
    var v = view();
    if (!v || v.phase !== 'over' || !overReady()) return;
    var on = !againMine();
    againWant = { on: on, at: Date.now() };
    Hap.fire('tap');
    Snd.play(on ? 'place' : 'flip', 0, { gain: 0.6 });
    var ok = false;
    try { ok = K.session().act({ t: 'again', on: on }); } catch (e) { ok = false; }
    if (!ok) againWant = null;
    if (on && K.emoCover) K.emoCover();   // bereit: die Reaktions-Chips der Endkarte haben ausgedient
    renderAgain();
    if (on && !J.reduced()) J.kick(J.body($('dkRematch')), { s: -2 }, 'lift');
  }

  /* ---------- Geisterhand (DESIGN.md 5.6): zeigt die erste Geste vor, höchstens 2× je Hinweis ---------- */
  var ghostKey = '';
  function ghostPlan() {
    var v = view();
    if (!v || !K.ghost || !K.help() || v.phase !== 'play') return;
    var key = cur.code + ':' + v.seq;
    if (ghostKey === key) return;
    ghostKey = key;
    setTimeout(function () { ghostCheck(key); }, 1100);
  }
  function handPoint(id) {
    var hc = handNodes[id];
    if (!hc) return null;
    var r = rectOf(hc._card), vis = handStep > 0 ? Math.min(handStep, r.w) : r.w;
    return { x: r.x + vis * 0.5, y: r.y + r.h * 0.3 };
  }
  function ghostCheck(key) {
    var v = view();
    if (!v || !active || cur.code + ':' + v.seq !== key || ov || pend || sel || endRun || hold || !screenOn() || !visible()) return;
    var d = disp(), my = d.my, need = myNeed(d), k = '', a = null, b = null, cid = null;
    if (!my || !need) return;
    function low(list) { return sortHand(list, v.trump)[0]; }
    /* Ziel als Rechteck: Die Kopie der Karte landet genau im Geisterfeld bzw. auf der Angriffskarte (nicht daneben,
     * nicht über dem Paar-Zähler) */
    var to = null;
    function slotC(i) { var sl = slots[i]; if (!sl || !sl._g) return null; var r = rectOf(sl._g); if (!r.w) return null; to = r; return center(r); }
    if (need === 'attack' && !learned('att')) { k = 'att'; cid = low(my.playable); b = slotC(d.table.length); }
    else if (need === 'defend') {
      var beats = Object.keys(my.canBeat || {}), canS = !!(my.canTransfer && my.canTransfer.length);
      if (!beats.length && !canS && !learned('take')) { k = 'take'; var tr = rectOf($('dkTake')); a = tr.w ? center(tr) : null; }
      else if (canS && !learned('shove')) { k = 'shove'; cid = my.canTransfer[0]; b = slotC(d.table.length); }
      else if (beats.length && !learned('beat')) { var c0 = low(beats), fr = fieldRect(my.canBeat[c0][0]); k = 'beat'; cid = c0; b = fr ? center(fr) : null; to = fr; }
    } else if (need === 'done' && my.canThrow && my.throwable && my.throwable.length && !learned('throw')) { k = 'throw'; cid = low(my.throwable); b = slotC(d.table.length); }
    if (cid) a = handPoint(cid);
    if (!k || !a || (k !== 'take' && !b)) return;
    var n = +(tips['dk-g-' + k] || 0);
    if (n >= 2) return;
    tips['dk-g-' + k] = n + 1;
    K.lsSet('karma.tips', JSON.stringify(tips));
    /* Die Karte reist als blasse Kopie mit dem Finger mit */
    var hn = cid && handNodes[cid], cr = null;
    if (hn) { cr = flatRect(hn._card); cr.r = handTf[cid] ? handTf[cid].r : 0; }
    K.ghost(a, b, 2, hn ? { node: hn._card, r: cr, to: to } : null);
  }

  /* ---------- Lupe bei langem Drücken: Ablage (letztes Bito) und Stapel (Trumpf) – DESIGN.md 3 ---------- */
  var hold = null, holdAte = 0;
  function holdStart(e, kind) {
    if (!active || !cur || !cur.view || hold || (e.pointerType === 'mouse' && e.button !== 0)) return;
    var h = { kind: kind, id: e.pointerId, x: e.clientX, y: e.clientY, open: false };
    hold = h;
    h.t = setTimeout(function () { if (hold === h) holdOpen(h); }, 380);
  }
  function holdEnd(e) {
    var h = hold;
    if (!h || (e && e.pointerId !== h.id)) return;
    hold = null;
    clearTimeout(h.t);
    if (h.open) { holdAte = Date.now(); holdClose(h); }
  }
  function holdOpen(h) {
    var v = view();
    if (!v || trumpShow) return;
    h.open = true;
    var layer = $('fx'), G = L(), W = window.innerWidth;
    if (!J.reduced() && !Hap.ios()) Hap.fire('tick');
    var dim = el('div', 'spot lupe-dim');
    layer.appendChild(dim);
    J.tween(J.body(dim, { o: 0 }, { fx: true }), { o: 1 }, { dur: 140 });
    h.dim = dim;
    h.cards = [];
    if (h.kind === 'disc') {
      var ids = lastBito.slice(-12), dr = rectOf($('dkDiscStack'));
      if (!dr.w) dr = rectOf($('dkDisc'));
      if (!ids.length) { var n0 = disp().disc; bubble(dr.x + dr.w / 2, dr.y + dr.h + 22, n0 ? plural(n0, 'Karte', 'Karten') + ' weg' : 'Noch leer'); return; }
      var n = ids.length, mid = (n - 1) / 2, cw = Math.min(fw() * 1.12, W * 0.21), ch = cw * 1.4;
      var gap = Math.min(cw * 0.62, (W - 24 - cw) / Math.max(1, n - 1)), cy = G.y + G.H * 0.46;
      ids.forEach(function (id, k) {
        var t = k - mid, from = { x: dr.x, y: dr.y, w: dr.w, h: dr.h, r: -8 };
        var w = J.card(face(id), cw, null, layer);
        /* Paare bleiben erkennbar: die Abwehrkarte liegt etwas tiefer */
        var to = { x: W / 2 + t * gap - cw / 2, y: cy - ch / 2 + (k % 2 ? ch * 0.14 : 0) + t * t * 1.4, w: cw, h: ch, r: t * 3 + (k % 2 ? 4 : 0) };
        J.fly(w, from, to, { dur: 240, delay: k * 16, arc: 10, spin: 0, land: 0.3, keep: true });
        h.cards.push({ w: w, from: from });
      });
      Snd.play('deal', 0, { gain: 0.35 });
      return;
    }
    /* Stapel: die Trumpfkarte groß in die Mitte, die Zahl darunter, solange der Finger liegt */
    var tn = $('dkTrumpCard').firstChild, from;
    if (tn && tn.classList.contains('card')) { from = flatRect(tn); from.r = 90; tn.classList.add('inflight'); h.tn = tn; }
    else { var tr = rectOf($('dkStock')); from = { x: tr.x, y: tr.y, w: tr.w * 0.8, h: tr.w * 1.12, r: 0 }; }
    var bw = Math.round(Math.min(150, G.W * 0.4, G.H * 0.5)), to = { x: G.x + G.W / 2 - bw / 2, y: G.y + G.H / 2 - bw * 0.7, w: bw, h: bw * 1.4, r: -4 };
    var big = J.card(face(v.trumpCard), bw, null, layer);
    J.fly(big, from, to, { dur: 280, land: 0.4, keep: true, spin: 0, arc: 18 });
    h.cards.push({ w: big, from: from });
    var sn = disp().stock;
    J.later(200, function () { if (h.open) bubble(to.x + bw / 2, to.y + bw * 1.4 + 18, sn ? 'Trumpf · ' + plural(sn, 'Karte', 'Karten') + ' im Stapel' : 'Stapel leer'); });
    Snd.play('flip', 0, { gain: 0.5 });
  }
  function holdClose(h) {
    h.open = false;
    var list = h.cards || [];
    list.forEach(function (c, k) {
      J.fly(c.w, null, c.from, { dur: 180, delay: (list.length - 1 - k) * 10, arc: 0, spin: 0, land: 0 }).then(function () {
        if (k === 0 && h.tn) h.tn.classList.remove('inflight');
      });
    });
    var dim = h.dim;
    if (dim && dim._jb) J.tween(dim._jb, { o: 0 }, { dur: 160 }).then(function () { drop(dim); });
  }
  $('dkStock').addEventListener('pointerdown', function (e) { holdStart(e, 'stock'); });
  $('dkDisc').addEventListener('pointerdown', function (e) { holdStart(e, 'disc'); });
  doc.addEventListener('pointermove', function (e) {
    var h = hold;
    if (!h || e.pointerId !== h.id || h.open) return;
    var dx = e.clientX - h.x, dy = e.clientY - h.y;
    if (dx * dx + dy * dy > 100) { clearTimeout(h.t); hold = null; }
  });
  doc.addEventListener('pointerup', holdEnd);
  doc.addEventListener('pointercancel', holdEnd);

  /* ---------- Ereignisse der Bedienung ---------- */
  $('dkHand').addEventListener('pointerdown', function (e) {
    var hc = e.target.closest ? e.target.closest('.hc') : null;
    if (!hc || !cur || !active) return;
    var id = hc.getAttribute('data-id');
    if (incoming[id]) return;
    K.startPress(e, dragInfo(id, hc));
  });
  $('dkHandScroll').addEventListener('scroll', edgeSoon, { passive: true });
  $('dkField').addEventListener('click', function (e) { if (active) tapField(e); });
  $('dkTake').addEventListener('click', takeTap);
  $('dkTag').addEventListener('click', awayTap);
  $('dkDone').addEventListener('click', doneTap);
  $('dkShove').addEventListener('click', function () { if (canAct()) shoveTap(); });
  $('dkTrump').addEventListener('click', showTrump);
  $('dkStock').addEventListener('click', function () { if (Date.now() - holdAte > 400) showTrump(); });
  $('dkDisc').addEventListener('click', function () { if (Date.now() - holdAte > 400) discTap(); });
  pipsEl.addEventListener('click', function (e) { e.stopPropagation(); pipsTap(); });
  $('dkRematch').addEventListener('click', againTap);
  $('dkNow').addEventListener('click', function () { if (overReady()) K.askRematch(); });
  $('dkToLobby').addEventListener('click', function () { if (overReady()) K.session().lobby({ op: 'toLobby' }); });
  $('dkTop').addEventListener('click', chipTap);
  $('dkL').addEventListener('click', chipTap);
  $('dkR').addEventListener('click', chipTap);
  /* Ein Tipp irgendwo gibt die Bedienung frei (der neue Stand gilt sofort), die Flüge laufen schnell zu Ende */
  $('durak').addEventListener('pointerdown', function () {
    if (ov && ov.held && !(ov.deal)) { ov.held = false; ov.roles = null; ov.sweep = ''; render(); }
    /* Spielende: ein Tipp kürzt den ganzen Ablauf bis zur Endkarte (Flüge, Warten, Stempel) */
    if (endRun) J.hurry(4);
  }, true);
  /* Tipp auf den Trumpf (Pille oder Stapel): Die Trumpfkarte kippt heraus, fliegt groß in die Mitte, liegt dort
   * kurz und gleitet zurück unter den Stapel */
  var trumpShow = null;
  function showTrump() {
    var v = view();
    if (!v || !active) return;
    Hap.fire('tick');
    pulseTrump();
    if (trumpShow || J.reduced() && !visible()) return;
    var tn = $('dkTrumpCard').firstChild, from;
    if (tn && tn.classList.contains('card')) { from = flatRect(tn); from.r = 90; }
    else { var tr = rectOf($('dkTrump')); from = { x: tr.x, y: tr.y, w: tr.w * 0.8, h: tr.w * 1.12, r: 0 }; tn = null; }
    var G = L(), w = Math.round(Math.min(150, G.W * 0.4, G.H * 0.5)), to = { x: G.x + G.W / 2 - w / 2, y: G.y + G.H / 2 - w * 0.7, w: w, h: w * 1.4, r: -4 };
    var big = J.card(face(v.trumpCard), w, null, $('fx'));
    trumpShow = big;
    if (tn) tn.classList.add('inflight');
    Snd.play('flip', 0, { gain: 0.5 });
    J.fly(big, from, to, { dur: 300, land: 0.4, keep: true, spin: 0, arc: 20 }).then(function () {
      return J.wait(v.stock ? 850 : 1100);
    }).then(function () {
      return J.fly(big, null, from, { dur: 260, land: 0, spin: 0, arc: 10 });
    }).then(function () {
      trumpShow = null;
      if (tn) tn.classList.remove('inflight');
    });
    if (!v.stock) J.later(320, function () { bubble(to.x + w / 2, to.y + w * 1.4 + 18, 'Stapel leer'); });
  }
  /* Kleine Sprechblase (Zahl zu Chip, Ablage, Paar-Zähler) – ein Wort, erscheint federnd, verblasst nach 1 s */
  var bubNode = null;
  function bubble(x, y, txt) {
    if (bubNode) { drop(bubNode); bubNode = null; }
    var b = el('div', 'dk-bub');
    b.appendChild(el('span', null, txt));
    var W = window.innerWidth;
    b.style.left = Math.round(Math.max(60, Math.min(W - 60, x))) + 'px';
    b.style.top = Math.round(y) + 'px';
    $('fx').appendChild(b);
    bubNode = b;
    var jb = J.body(b, null, { fx: true });
    if (J.reduced()) J.set(jb, { o: 1 }); else { J.set(jb, { s: 0.6, o: 0 }); J.to(jb, { s: 1, o: 1 }, 'lift'); }
    setTimeout(function () {
      if (bubNode !== b) return;
      J.tween(jb, { o: 0, y: -8 }, { dur: 180 }).then(function () { drop(b); if (bubNode === b) bubNode = null; });
    }, 1100);
  }
  /* Eselsohren schlenkern noch einmal (CSS .wig, ein Durchgang) */
  function wig(node) {
    if (!node) return;
    node.classList.remove('wig');
    void node.offsetWidth;
    node.classList.add('wig');
  }
  function wigAll() {
    for (var s in chips) if (chips[s].classList.contains('pen')) wig(chips[s].querySelector('.dkc-pen'));
    if ($('dkBand').classList.contains('pen')) wig($('dkPen'));
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function chipTap(e) {
    var c = e.target.closest ? e.target.closest('.dkc') : null;
    if (!c || !cur || !active) return;
    var seat = +c.getAttribute('data-seat'), p = cur.lobby && cur.lobby.players[seat];
    /* Host: abwesende Mitspieler übernimmt ein Bot (oder kommen zurück) */
    if (cur.isHost && p && !p.bot && !p.left && (p.auto || p.online === false)) {
      if (p.auto) K.askAuto(seat, false); else K.askAuto(seat, true);
      return;
    }
    var v = view(), G = L().chip[seat];
    if (!v || !v.players[seat] || !G) return;
    Hap.fire('tick');
    J.kick(J.body(c._av), { r: 240 }, 'wobble');
    if (c.classList.contains('pen')) wig(c.querySelector('.dkc-pen'));
    var q = v.players[seat];
    bubble(G.x, G.y + G.w / 2 + 34, q.out ? 'Raus · Platz ' + q.place : plural(countOf(disp(), seat), 'Karte', 'Karten'));
  }
  function discTap() {
    var v = view();
    if (!v || !active) return;
    Hap.fire('tick');
    J.kick(J.body($('dkDiscStack')), { y: -160, r: 90 }, 'lift');
    var r = rectOf($('dkDisc')), n = disp().disc;
    bubble(r.x + r.w / 2, r.y + r.h + 22, n ? plural(n, 'Karte', 'Karten') + ' weg' : 'Noch leer');
  }
  function pipsTap() {
    var v = view();
    if (!v || !active || v.phase !== 'play') return;
    Hap.fire('tick');
    var dots = pipsEl.children;
    var d = disp(), used = d.table.length, room = Math.max(0, Math.min((v.cap || 6) - used, v.room | 0));
    /* Punkte hüpfen nacheinander, und mit jedem belegten Punkt federt sein Paar auf dem Feld */
    for (var i = 0; i < dots.length; i++) (function (dot, k) {
      J.later(k * 40, function () {
        J.kick(J.body(dot), { s: 9 }, 'lift');
        if (k < used && slots[k]) J.kick(J.body(slots[k]), { s: -0.9 }, 'lift');
      });
    })(dots[i], i);
    var r = rectOf(pipsEl);
    bubble(r.x + r.w / 2, r.y + r.h + 22, used + ' / ' + (used + room) + ' Paare');
  }
  /* Sicherheitsnetz: Ändert sich die Größe von Feld oder Hand (Sitze, raus, Hoch/Quer), wird neu gemessen */
  if (window.ResizeObserver) {
    var roT = 0, ro = new ResizeObserver(function () {
      if (!active) return;
      if (roT) return;
      roT = requestAnimationFrame(function () { roT = 0; if (lay && (lay.W !== $('dkField').clientWidth || lay.H !== $('dkField').clientHeight || lay.hw !== $('dkHandScroll').clientWidth)) resize(); });
    });
    ro.observe($('dkField'));
    ro.observe($('dkHandScroll'));
  }
  function resize() {
    if (!active || !cur || !cur.view) return;
    fieldGeo = null;
    relayout();
    slots.forEach(function (s) { s._fresh = true; });
    arrowKey = '';
    render();
  }

  /* ---------- Für die Emoji-Reaktionen (emo.js): wo die Plätze sind ---------- */
  function spot(seat) {
    var v = view();
    if (!v || seat == null || seat < 0 || !v.players[seat]) return null;
    if (seat === v.you) {
      /* Ich: das Rollenband (mit Etikett dessen Mitte, sonst die Bandlinie) – ly: dort landet ein Wurf auf mich, knapp
       * über der Hand, damit die Karten lesbar bleiben */
      var t = $('dkTag'), tag = t && t.offsetParent && t.offsetWidth, r = tag ? rectOf(t) : rectOf($('dkBand'));
      if (!r.w) r = rectOf($('dkHandScroll'));
      if (!r.w) return null;
      var cy = tag ? r.y + r.h / 2 : r.y + Math.min(r.h / 2, 12);
      return { x: r.x + r.w / 2, y: cy, r: Math.min(22, Math.max(10, r.h / 2)), ly: cy - 30 };
    }
    var c = chips[seat];
    if (!c || !c.parentNode) return null;
    var ar = rectOf(c._av);
    return ar.w ? { x: ar.x + ar.w / 2, y: ar.y + ar.h / 2, r: ar.w / 2 } : null;
  }
  function targets() {
    var v = view(), out = [];
    if (!v) return out;
    for (var s in chips) { var c = spot(+s); if (c && +s !== v.you) { c.seat = +s; out.push(c); } }
    return out;
  }
  function hit(seat) {
    var v = view();
    if (!v) return;
    if (seat === v.you) { J.kick(J.body($('dkTag')), { y: 160 }, 'lift'); return; }
    var c = chips[seat];
    if (c && !J.reduced()) J.kick(J.body(c._av), { r: 120 }, 'wobble');
  }
  function emoBtn() { return $('dkOver').classList.contains('open') ? $('dkOverEmo') : $('dkEmo'); }
  function avoid() { var r = rectOf($('dkPips')); return r.w ? [r] : []; }

  return {
    owns: owns, apply: apply, leave: leave, render: function () { if (active && cur) render(); }, tick: tick, resize: resize,
    active: function () { return active; },
    spot: spot, targets: targets, hit: hit, emoBtn: emoBtn, avoid: avoid
  };
};
