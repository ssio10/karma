/* Karma – Oberfläche.
 * Der Zustand kommt als Snapshot aus KarmaNet (siehe net.js). Rendern ist idempotent:
 * derselbe Snapshot darf mehrfach ankommen. Animationen laufen nur, wenn view.seq um genau 1 gestiegen ist.
 */
(function () {
  'use strict';
  var E = window.KarmaEngine, N = window.KarmaNet, J = window.Juice, doc = document, body = doc.body;

  function $(id) { return doc.getElementById(id); }
  function el(tag, cls, txt) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function drop(n) { if (n && n.parentNode) n.parentNode.removeChild(n); }
  function rectOf(n) { var r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }
  /* Wie rectOf, aber ohne Drehung: Karten im aufgefächerten Blatt liegen schräg, ihr Umriss wäre sonst zu groß. */
  function flatRect(n) {
    var r = n.getBoundingClientRect(), w = n.offsetWidth || r.width, h = n.offsetHeight || r.height;
    return { x: r.left + r.width / 2 - w / 2, y: r.top + r.height / 2 - h / 2, w: w, h: h };
  }
  function svgUse(id) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#' + id + '"/></svg>'; }

  /* Farbsymbol einer Karte: gedruckt (u-s) und mit Stift gezeichnet (u-p); welches zu sehen ist, entscheidet das Karten-Design per CSS. */
  function suitSvg(k) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><use class="u-s" href="#s-' + k + '"/><use class="u-p" href="#p-' + k + '"/></svg>'; }

  if (!E || !N || !J) {
    var se = $('startErr');
    se.hidden = false;
    se.textContent = 'Das Spiel konnte nicht geladen werden. Bitte lade die Seite neu.';
    return;
  }

  /* ---------- Karten ---------- */

  var RANK_LABEL = { 11: 'B', 12: 'D', 13: 'K', 14: 'A' };
  var RANK_NAME = { 11: 'Bube', 12: 'Dame', 13: 'König', 14: 'Ass' };
  /* Bildkarten: Bube = Läufer, Dame = Queen, König = Boss, Ass = Emblem; schwarzer Joker = Dealer, roter Joker = Wärter. */
  var FIG_OF = { 11: 'j', 12: 'q', 13: 'k', 14: 'a' };
  /* Karten mit Wirkung tragen unten links ein kleines Zeichen: 2 = frei, 3 = Richtungswechsel, 7 = tiefer, 10 = Stapel brennt. */
  var EFFECT = { 2: 1, 3: 1, 7: 1, 10: 1 };
  var SUIT_NAME = { S: 'Pik', H: 'Herz', D: 'Karo', C: 'Kreuz' };
  var SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3, J: 4 };
  function rankName(r) { return RANK_NAME[r] || String(r); }
  function sortCards(a) {
    return a.slice().sort(function (x, y) {
      return E.rank(x) - E.rank(y) || SUIT_ORDER[E.suit(x)] - SUIT_ORDER[E.suit(y)];
    });
  }
  function cardFace(id, extra) {
    var d = el('div', 'card' + (extra ? ' ' + extra : ''));
    d.setAttribute('data-card', id);
    if (E.isJoker(id)) {
      d.className += ' jk fc ' + (E.isRedJoker(id) ? 'red f-jr' : 'f-jb');
      d.innerHTML = '<div class="fig"></div><div class="ci">' + suitSvg('J') + '<span class="jt">JOKER</span></div>';
      d.setAttribute('aria-label', E.isRedJoker(id) ? 'Roter Joker' : 'Schwarzer Joker');
    } else {
      var s = E.suit(id), r = E.rank(id);
      if (s === 'H' || s === 'D') d.className += ' red';
      if (FIG_OF[r]) d.className += ' fc f-' + FIG_OF[r];
      /* Wirkungszeichen nur bei KARMA – in den anderen Spielen haben 2, 7 und 10 keine Sonderrolle */
      var fxi = EFFECT[r] && !(cur && cur.room && cur.room.game && cur.room.game !== 'karma');
      d.innerHTML = (FIG_OF[r] ? '<div class="fig"></div>' : '') + '<div class="ci"><span class="rk' + (r === 10 ? ' ten' : '') + '">' + (RANK_LABEL[r] || r) + '</span>' + suitSvg(s) + '</div>' + (FIG_OF[r] ? '' : '<div class="big">' + suitSvg(s) + '</div>') + (fxi ? '<div class="fxi">' + svgUse('e-' + r) + '</div>' : '');
      d.setAttribute('aria-label', SUIT_NAME[s] + ' ' + rankName(r));
    }
    return d;
  }
  function cardBack(extra) { return el('div', 'card back' + (extra ? ' ' + extra : '')); }

  /* ---------- Speicher ---------- */

  function storeOf(name) {
    try { var s = window[name]; if (!s) return null; s.getItem('karma.probe'); return s; } catch (e) { return null; }
  }
  var SS = storeOf('sessionStorage'), LS = storeOf('localStorage');
  function sGet(st, k) { try { return st ? st.getItem(k) : null; } catch (e) { return null; } }
  function sSet(st, k, v) { try { if (st) st.setItem(k, v); } catch (e) {} }
  function sDel(st, k) { try { if (st) st.removeItem(k); } catch (e) {} }
  /* Tab-eigener Speicher zuerst: zwei Tabs im selben Browser können so zwei verschiedene Spieler sein. */
  var storage = {
    getItem: function (k) { var v = sGet(SS, k); return v != null ? v : sGet(LS, k); },
    setItem: function (k, v) { sSet(SS, k, v); sSet(LS, k, v); },
    /* Die dauerhafte Kopie gehört dem Tab, der zuletzt geschrieben hat: Sie geht nur mit, wenn sie dieselbe ist */
    removeItem: function (k) { var v = sGet(SS, k); if (v == null || v === sGet(LS, k)) sDel(LS, k); sDel(SS, k); }
  };
  var NAME_KEY = 'karma.name';

  /* ---------- Töne: im Code erzeugt (Web Audio), keine Dateien ----------
   * Alles gilt pro Gerät: Gesamtlautstärke und Stumm-Schalter (karma.vol, karma.mute), dazu eigene Regler für
   * den „Du bist dran“-Ton (karma.vol.turn) und die Kartentöne (karma.vol.cards), die Wahl des Klangs
   * (karma.chime) und das Ticken der letzten Sekunden (karma.tick). Safari gibt erst nach einer Berührung
   * Ton aus – der Audio-Kontext entsteht deshalb beim ersten Antippen. */
  var CHIME_NAME = { glocke: 'Glocke', holz: 'Holz', klopfen: 'Klopfen', gong: 'Gong', aus: 'Aus' };
  /* Klang (DESIGN.md 4.5): Jeder Kartenton variiert leicht (±40 Cent, ±1,5 dB), damit nichts nach Automat klingt.
   * play(name, delayMs, {semis, gain, n, group}) – semis = Tonleiter (+1 Halbton je Karte), gain = lauter/leiser
   * (fremde Züge 0,5 = −6 dB), n = Anzahl (Riffeln beim Sammeln). Vor dem Lautsprecher sitzt ein Kompressor,
   * höchstens 14 Stimmen klingen gleichzeitig (darüber fällt der neueste kleine Ton weg). Lautstärke-Gruppen:
   * turn („Du bist dran“), cards (Karten), fx (große Momente, Reaktionen). Klangfarbe je Tisch über TIMBRE. */
  var Snd = (function () {
    var AC = window.AudioContext || window.webkitAudioContext, ctx = null, out = null, nbuf = null, bus = {}, dst = null;
    var tfilt = null, tshelf = null, timbreKey = '', FM = 1, GM = 1, voices = [];
    function num(key, def) { var v = parseFloat(sGet(LS, key)); return v >= 0 && v <= 1 ? v : def; }
    var vol = num('karma.vol', 0.7), mute = sGet(LS, 'karma.mute') === '1';
    var gv = { turn: num('karma.vol.turn', 0.8), cards: num('karma.vol.cards', 0.7), fx: num('karma.vol.fx', 0.8) };
    var chime = sGet(LS, 'karma.chime'), tickOn = sGet(LS, 'karma.tick') !== '0';
    /* Spannung (DESIGN.md 4.7): ab Stufe 2 klingen Kartentöne 2 Halbtöne höher; Stufe 3 brummt leise (nur wenn eingeschaltet,
     * Vorgabe aus – Entscheidung des Nutzers 11.3) */
    var tnsLvl = 0, humOn = sGet(LS, 'karma.hum') === '1', hum = null;
    if (!CHIME_NAME[chime]) chime = 'glocke';
    var GROUP = {
      place: 'cards', draw: 'cards', deal: 'cards', flip: 'cards', pickup: 'cards', burn: 'cards', slap: 'cards', beat: 'cards',
      shove: 'cards', gather: 'cards', sweep: 'cards', knock: 'cards', ratchet: 'cards', blade: 'cards',
      glocke: 'turn', holz: 'turn', klopfen: 'turn', gong: 'turn',
      trump: 'fx', ting: 'fx', stamp: 'fx', wahwah: 'fx', chord: 'fx', sparkle: 'fx', heartbeat: 'fx', emoPop: 'fx',
      snatch: 'cards', riffle: 'cards', rowclick: 'cards', complete: 'fx', rosette: 'fx', drum: 'fx'
    };
    /* ungefähre Länge je Ton (Sekunden) – für die Stimmen-Grenze */
    var DUR = { burn: 1, glocke: 1.4, gong: 1.7, holz: .6, klopfen: .6, win: .9, over: 1, lose: 1, pickup: .45, wahwah: 2.2, chord: 1.3, stamp: .45, gather: .5, sweep: .45, sparkle: .6, heartbeat: .6, trump: .6, ting: .5, shove: .5, timeout: .55, riffle: .6, complete: 1.4, rosette: 1.3, drum: 2.1 };
    /* Klangfarbe je Tisch: Tiefpass (Teppich dämpft), Bass (Ebenholz), Holzklopfen (Datscha). Gefängnis-Tische: wie bisher. */
    var TIMBRE = { teehaus: { lp: 1800 }, ruhig: { lp: 2600, g: 0.8 }, dunkel: { lp: 6000, bass: 4 }, datscha: { lp: 4200, wood: 1 },
      suzani: { lp: 3000, g: 0.9 },          // weich wie auf Stoff
      drachen: { lp: 3400, wood: 1 } };      // draußen auf dem Lehmdach: trocken und kurz, Legen mit „tock“
    function level() { return mute ? 0 : vol * vol; }   // quadratisch: der Regler wirkt so gleichmäßiger
    function unlock() {
      if (!AC) return;
      try {
        if (!ctx) {
          ctx = new AC();
          try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) { /* nicht überall */ }
          out = ctx.createGain();
          out.gain.value = level();
          tfilt = ctx.createBiquadFilter();
          tfilt.type = 'lowpass'; tfilt.frequency.value = 20000; tfilt.Q.value = 0.5;
          tshelf = ctx.createBiquadFilter();
          tshelf.type = 'lowshelf'; tshelf.frequency.value = 220; tshelf.gain.value = 0;
          var comp = ctx.createDynamicsCompressor ? ctx.createDynamicsCompressor() : null;
          out.connect(tfilt); tfilt.connect(tshelf);
          if (comp) {
            comp.threshold.value = -14; comp.ratio.value = 4; comp.knee.value = 12; comp.attack.value = 0.003; comp.release.value = 0.2;
            tshelf.connect(comp); comp.connect(ctx.destination);
          } else tshelf.connect(ctx.destination);
          ['turn', 'cards', 'fx'].forEach(function (g) {
            bus[g] = ctx.createGain();
            bus[g].gain.value = gv[g] * gv[g];
            bus[g].connect(out);
          });
          applyTimbre();
        }
        if (ctx.state !== 'running' && ctx.resume) ctx.resume();
      } catch (e) { ctx = null; }
    }
    ['pointerdown', 'touchend', 'keydown'].forEach(function (ev) { doc.addEventListener(ev, unlock, true); });
    function applyTimbre() {
      if (!ctx) return;
      var T = TIMBRE[timbreKey] || {};
      try {
        tfilt.frequency.setValueAtTime(T.lp || 20000, ctx.currentTime);
        tshelf.gain.setValueAtTime(T.bass || 0, ctx.currentTime);
      } catch (e) {}
    }
    function noise() {
      if (!nbuf) {
        var n = Math.floor(ctx.sampleRate), d;
        nbuf = ctx.createBuffer(1, n, ctx.sampleRate);
        d = nbuf.getChannelData(0);
        for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      }
      return nbuf;
    }
    /* gefiltertes Rauschen: Papier, Wischen, Feuer. FM/GM = Variation des gerade gespielten Tons. */
    function hiss(t, dur, type, f0, f1, q, peak, attack) {
      var src = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = noise(); src.loop = true;
      flt.type = type; flt.Q.value = q;
      flt.frequency.setValueAtTime(f0 * FM, t);
      if (f1 !== f0) flt.frequency.exponentialRampToValueAtTime(f1 * FM, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak * GM, t + (attack || 0.005));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(flt); flt.connect(g); g.connect(dst);
      src.start(t, Math.random() * 0.5);
      src.stop(t + dur + 0.03);
    }
    function tone(t, dur, type, f0, f1, peak) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0 * FM, t);
      if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1 * FM, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak * GM, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(dst);
      o.start(t);
      o.stop(t + dur + 0.03);
    }
    function notes(t, list, gap, last) {
      list.forEach(function (f, i) { tone(t + i * gap, i === list.length - 1 ? last : gap * 1.5, 'triangle', f, f, 0.28); });
    }
    /* weicher Glockenton: Grundton mit zwei leisen, schneller verklingenden Obertönen */
    function bell(t, f, dur, peak) {
      tone(t, dur, 'sine', f, f, peak);
      tone(t, dur * 0.55, 'sine', f * 2.01, f * 2.01, peak * 0.22);
      tone(t, dur * 0.3, 'sine', f * 3.02, f * 3.02, peak * 0.08);
    }
    function knock(t, peak) { tone(t, 0.11, 'sine', 210, 95, peak); hiss(t, 0.05, 'lowpass', 1400, 500, 0.7, peak * 0.5); }
    var S = {
      place: function (t) {                                                                                                  // Karte landet auf dem Stapel
        hiss(t, 0.07, 'bandpass', 2600, 900, 0.8, 0.55); tone(t, 0.09, 'sine', 170, 70, 0.5);
        if ((TIMBRE[timbreKey] || {}).wood) knock(t, 0.35);
      },
      draw: function (t) { hiss(t, 0.13, 'bandpass', 1400, 4200, 1.2, 0.3, 0.05); },                                          // Karte gleitet vom Nachziehstapel
      deal: function (t) { hiss(t, 0.09, 'bandpass', 3000, 1500, 1, 0.28, 0.01); tone(t + 0.05, 0.05, 'sine', 140, 90, 0.2); },
      flip: function (t) { hiss(t, 0.09, 'highpass', 2500, 5000, 0.7, 0.25, 0.03); },
      pickup: function (t) { for (var i = 0; i < 4; i++) hiss(t + i * 0.06, 0.1, 'bandpass', 2400 - i * 350, 900, 1, 0.32, 0.015); tone(t + 0.26, 0.14, 'sine', 120, 55, 0.5); },
      burn: function (t) {
        hiss(t, 0.95, 'bandpass', 300, 2600, 0.6, 0.6, 0.12);
        hiss(t + 0.1, 0.8, 'lowpass', 900, 200, 0.5, 0.5, 0.2);
        for (var i = 0; i < 7; i++) hiss(t + 0.12 + Math.random() * 0.7, 0.03, 'highpass', 3500, 3500, 1, 0.35);
      },
      tick: function (t) { tone(t, 0.05, 'square', 990, 990, 0.12); },                                                         // die letzten Sekunden des eigenen Zugs
      timeout: function (t) { tone(t, 0.16, 'sawtooth', 220, 200, 0.2); tone(t + 0.2, 0.3, 'sawtooth', 165, 140, 0.2); },     // Zeit abgelaufen
      win: function (t) { notes(t, [523, 659, 784, 1047], 0.11, 0.5); },                                                       // der Erste ist fertig
      over: function (t) { notes(t, [392, 523, 659], 0.14, 0.55); tone(t + 0.28, 0.6, 'sine', 196, 196, 0.18); },              // Runde vorbei
      lose: function (t) { notes(t, [392, 330, 262], 0.17, 0.6); },                                                            // Runde vorbei, selbst verloren
      /* „Du bist dran“ – vier Klänge zur Wahl */
      glocke: function (t) { bell(t, 880, 0.9, 0.4); bell(t + 0.17, 1318.5, 1.2, 0.36); },
      holz: function (t) { [523.25, 659.25, 783.99].forEach(function (f, i) { tone(t + i * 0.1, 0.28, 'triangle', f, f, 0.42); tone(t + i * 0.1, 0.07, 'sine', f * 4, f * 4, 0.1); }); },
      klopfen: function (t) { knock(t, 0.85); knock(t + 0.16, 0.7); knock(t + 0.42, 0.9); },
      gong: function (t) { bell(t, 196, 1.6, 0.5); bell(t + 0.02, 293.66, 1.3, 0.3); tone(t, 1.1, 'sine', 98, 98, 0.3); },
      /* neu (DESIGN.md 4.5) – alles synthetisch aus Rauschen, Tönen und Glocken */
      knock: function (t) { knock(t, 0.7); },                                                                                   // dumpfes „geht nicht“
      ratchet: function (t) { knock(t, 0.5); knock(t + 0.055, 0.55); knock(t + 0.11, 0.65); hiss(t, 0.16, 'highpass', 3000, 5000, 1, 0.12); },   // Richtungswechsel
      slap: function (t) { hiss(t, 0.06, 'bandpass', 1900, 700, 0.9, 0.7); tone(t, 0.1, 'sine', 150, 55, 0.6); },               // Karte klatscht aufs Feld
      beat: function (t) { hiss(t, 0.025, 'highpass', 3200, 3200, 1, 0.45); hiss(t + 0.045, 0.06, 'bandpass', 1500, 800, 1, 0.5); tone(t + 0.045, 0.08, 'sine', 300, 150, 0.35); },
      shove: function (t) { hiss(t, 0.26, 'bandpass', 400, 1600, 1.4, 0.35, 0.06); bell(t + 0.16, 659.25, 0.3, 0.18); bell(t + 0.26, 880, 0.4, 0.18); },
      gather: function (t, o) {                                                                                                // Riffeln aus n Papierkörnern, dann ein tiefer Plumps
        var n = Math.max(2, Math.min(8, (o && o.n) || 5)), i;
        for (i = 0; i < n; i++) hiss(t + i * 0.028, 0.035, 'bandpass', 2600 - i * 140, 1800, 1.2, 0.3, 0.004);
        tone(t + n * 0.028 + 0.03, 0.15, 'sine', 115, 50, 0.55);
      },
      sweep: function (t) { hiss(t, 0.3, 'lowpass', 3200, 600, 0.8, 0.32, 0.05); tone(t + 0.26, 0.08, 'sine', 260, 170, 0.35); },
      trump: function (t) { bell(t, 1318.5, 0.35, 0.22); bell(t + 0.09, 1760, 0.45, 0.22); },
      ting: function (t) { tone(t, 0.4, 'sine', 2600, 2600, 0.14); tone(t, 0.4, 'sine', 5300, 5300, 0.06); },
      blade: function (t) { hiss(t, 0.14, 'highpass', 5000, 9000, 1.5, 0.3, 0.01); },
      stamp: function (t) { hiss(t, 0.2, 'lowpass', 900, 200, 0.7, 0.75, 0.004); tone(t, 0.26, 'sine', 80, 48, 0.9); },
      chord: function (t) { [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) { bell(t + i * 0.035, f, 1.1, 0.16); }); hiss(t + 0.1, 0.5, 'highpass', 6000, 6000, 1, 0.05, 0.1); },
      sparkle: function (t) { for (var i = 0; i < 6; i++) tone(t + i * 0.05 + Math.random() * 0.03, 0.12, 'sine', 2800 + Math.random() * 3000, 2800 + Math.random() * 3000, 0.07); },
      heartbeat: function (t) { tone(t, 0.12, 'sine', 70, 45, 0.7); tone(t + 0.24, 0.14, 'sine', 66, 42, 0.6); },
      emoPop: function (t) { tone(t, 0.07, 'sine', 600, 900, 0.3); },
      /* Naurang (DESIGN.md 12.8) */
      snatch: function (t) { hiss(t, 0.09, 'bandpass', 1200, 2400, 1.1, 0.34, 0.02); tone(t + 0.07, 0.03, 'sine', 1900, 1500, 0.12); },   // Karte wird von der Ablage gerissen
      riffle: function (t) {                                                                                                  // Ablage wird umgedreht: Riffeln, tiefer Plumps
        for (var i = 0; i < 14; i++) hiss(t + i * 0.022, 0.03, 'bandpass', 2800 - i * 90, 1900, 1.2, 0.26, 0.004);
        tone(t + 0.34, 0.2, 'sine', 95, 42, 0.7);
      },
      rowclick: function (t) { tone(t, 0.025, 'square', 2800, 2600, 0.05); hiss(t, 0.02, 'highpass', 4000, 4000, 1, 0.08); },  // Reihe rastet ein (leise)
      complete: function (t, o) {                                                                                             // je Reihe ein Ton aufwärts, dann Glocke
        var n = Math.max(1, Math.min(5, (o && o.n) || 3)), pent = [523.25, 587.33, 659.25, 783.99, 880];
        for (var i = 0; i < n; i++) tone(t + i * 0.07, 0.16, 'triangle', pent[i], pent[i], 0.24);
        bell(t + n * 0.07 + 0.05, 1046.5, 0.9, 0.3);
      },
      rosette: function (t) {                                                                                                 // Rosette heftet sich an: Funkeln und zwei Glocken
        for (var i = 0; i < 6; i++) tone(t + i * 0.05 + Math.random() * 0.03, 0.12, 'sine', 2800 + Math.random() * 3000, 2800 + Math.random() * 3000, 0.06);
        bell(t + 0.12, 783.99, 0.8, 0.28); bell(t + 0.3, 1046.5, 1, 0.28);
      },
      drum: function (t) {                                                                                                    // leiser Trommelwirbel (2 s)
        var src = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), g = ctx.createGain(), am = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
        src.buffer = noise(); src.loop = true;
        flt.type = 'lowpass'; flt.frequency.value = 300; flt.Q.value = 0.8;
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.2 * GM, t + 0.5); g.gain.setValueAtTime(0.2 * GM, t + 1.6); g.gain.exponentialRampToValueAtTime(0.0001, t + 2);
        am.gain.value = 0.55; lfo.frequency.value = 14; lg.gain.value = 0.45;
        lfo.connect(lg); lg.connect(am.gain);
        src.connect(flt); flt.connect(am); am.connect(g); g.connect(dst);
        src.start(t); src.stop(t + 2.05); lfo.start(t); lfo.stop(t + 2.05);
      },
      wahwah: function (t) {                                                                                                  // Wah-wah-wah-waaah (Durak)
        var fs = [392, 369.99, 349.23, 329.63];
        fs.forEach(function (f, i) {
          var st0 = t + i * 0.34, dur = i === 3 ? 0.75 : 0.3;
          var o = ctx.createOscillator(), flt = ctx.createBiquadFilter(), g = ctx.createGain();
          o.type = 'sawtooth'; o.frequency.setValueAtTime(f * FM, st0);
          flt.type = 'lowpass'; flt.Q.value = 3;
          flt.frequency.setValueAtTime(450, st0); flt.frequency.linearRampToValueAtTime(1200, st0 + 0.12);
          g.gain.setValueAtTime(0.0001, st0); g.gain.linearRampToValueAtTime(0.2 * GM, st0 + 0.03);
          g.gain.setValueAtTime(0.2 * GM, st0 + dur - 0.08); g.gain.exponentialRampToValueAtTime(0.0001, st0 + dur);
          if (i === 3) {
            var lfo = ctx.createOscillator(), lg = ctx.createGain();
            lfo.frequency.value = 6; lg.gain.value = 9;
            lfo.connect(lg); lg.connect(o.frequency); lfo.start(st0); lfo.stop(st0 + dur + 0.05);
          }
          o.connect(flt); flt.connect(g); g.connect(dst);
          o.start(st0); o.stop(st0 + dur + 0.05);
        });
      }
    };
    function play(name, delayMs, o) {
      if (!ctx || mute || ctx.state !== 'running' || doc.visibilityState === 'hidden' || !S[name]) return;
      if (name === 'tick' && !tickOn) return;
      o = o || {};
      var g = o.group || GROUP[name], now = ctx.currentTime;
      /* Stimmen-Grenze: kleine Kartentöne fallen weg, wenn schon 14 klingen */
      voices = voices.filter(function (e) { return e > now; });
      if (voices.length >= 14 && g === 'cards') return;
      var t = now + (delayMs > 0 ? delayMs / 1000 : 0) + 0.01;
      voices.push(t + (DUR[name] || 0.25));
      dst = bus[g] || out;
      FM = 1; GM = 1;
      if (g === 'cards') {
        FM = Math.pow(2, (Math.random() * 80 - 40) / 1200);
        GM = Math.pow(10, (Math.random() * 3 - 1.5) / 20);
        if (o.spread) t += Math.random() * 0.008;
      }
      if (o.semis) FM *= Math.pow(2, o.semis / 12);
      if (g === 'cards' && tnsLvl >= 2) FM *= Math.pow(2, 2 / 12);
      if (o.gain) GM *= o.gain;
      if (g !== 'turn' && (TIMBRE[timbreKey] || {}).g) GM *= TIMBRE[timbreKey].g;
      try { S[name](t, o); } catch (e) {}
      FM = 1; GM = 1;
    }
    /* Tartib (DESIGN.md 13.8): eigene Töne – Papierschnippen, frecher Plopp beim Abladen, Glocken beim vollen Stapel,
     * Reißen und fallender Pfeifton für den Drachen */
    S.flick = function (t) { hiss(t, 0.035, 'highpass', 3000, 3000, 0.9, 0.3, 0.002); };
    S.load = function (t) { tone(t, 0.09, 'sine', 380, 760, 0.42); hiss(t + 0.07, 0.05, 'bandpass', 2200, 900, 0.9, 0.42, 0.003); };
    S.full = function (t) { bell(t, 1318.5, 0.6, 0.24); bell(t + 0.13, 1046.5, 0.8, 0.24); };
    S.rip = function (t) { for (var i = 0; i < 9; i++) hiss(t + i * 0.026 + Math.random() * 0.01, 0.04, 'bandpass', 2000 + Math.random() * 4000, 3000, 1.4, 0.3, 0.002); hiss(t, 0.25, 'bandpass', 2500, 5500, 0.8, 0.18, 0.01); };
    S.fall = function (t) {
      var o = ctx.createOscillator(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(880 * FM, t); o.frequency.exponentialRampToValueAtTime(220 * FM, t + 0.8);
      lfo.frequency.value = 5; lg.gain.value = 14; lfo.connect(lg); lg.connect(o.frequency);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.16 * GM, t + 0.04); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
      o.connect(g); g.connect(dst); o.start(t); o.stop(t + 0.85); lfo.start(t); lfo.stop(t + 0.85);
    };
    GROUP.flick = 'cards'; GROUP.load = 'cards'; GROUP.full = 'fx'; GROUP.rip = 'fx'; GROUP.fall = 'fx';
    DUR.full = 0.9; DUR.rip = 0.3; DUR.fall = 0.85;
    /* Brummton: zwei tiefe, leicht verstimmte Sinustöne, langsam atmend (0,25 Hz), sehr leise; blendet ein und aus */
    function humSet(on) {
      on = !!(on && humOn && ctx && !mute && ctx.state === 'running' && doc.visibilityState !== 'hidden');
      if (!!hum === on) return;
      var now = ctx ? ctx.currentTime : 0;
      if (!on) {
        var h = hum;
        hum = null;
        try { h.g.gain.cancelScheduledValues(now); h.g.gain.setValueAtTime(h.g.gain.value, now); h.g.gain.linearRampToValueAtTime(0.0001, now + 0.6); } catch (e) {}
        h.osc.forEach(function (o) { try { o.stop(now + 0.7); } catch (e) {} });
        return;
      }
      try {
        var g = ctx.createGain(), lp = ctx.createBiquadFilter(), am = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain(), osc = [];
        lp.type = 'lowpass'; lp.frequency.value = 240;
        g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(0.06, now + 1.4);
        am.gain.value = 0.7; lfo.frequency.value = 0.25; lg.gain.value = 0.3;
        lfo.connect(lg); lg.connect(am.gain);
        [55, 55.6, 82.4].forEach(function (f, i) {
          var o = ctx.createOscillator();
          o.type = i === 2 ? 'triangle' : 'sine'; o.frequency.value = f;
          o.connect(lp); o.start(now); osc.push(o);
        });
        lfo.start(now); osc.push(lfo);
        lp.connect(am); am.connect(g); g.connect(bus.fx || out);
        hum = { g: g, osc: osc };
      } catch (e) { hum = null; }
    }
    doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'hidden') humSet(false); else humSet(tnsLvl >= 3); });
    return {
      play: play,
      /* Spannungsstufe 0–3 des Tischs (Tonhöhe der Kartentöne, Brummen bei 3) */
      tension: function (lv) { tnsLvl = lv | 0; humSet(tnsLvl >= 3); },
      hum: function () { return humOn; },
      setHum: function (on) { humOn = !!on; sSet(LS, 'karma.hum', humOn ? '1' : '0'); humSet(tnsLvl >= 3); },
      /* „Du bist dran“ mit dem gewählten Klang (oder gar nicht, wenn „Aus“ gewählt ist) */
      turn: function () { if (chime !== 'aus') play(chime); },
      resume: function () { try { if (ctx && ctx.state !== 'running' && ctx.resume) ctx.resume(); } catch (e) {} },
      timbre: function (table) { timbreKey = table || ''; applyTimbre(); },
      vol: function () { return vol; },
      muted: function () { return mute; },
      setVol: function (v) {
        vol = Math.max(0, Math.min(1, +v || 0));
        sSet(LS, 'karma.vol', String(vol));
        if (out) out.gain.value = level();
      },
      setMute: function (m) {
        mute = !!m;
        sSet(LS, 'karma.mute', mute ? '1' : '0');
        if (out) out.gain.value = level();
        humSet(tnsLvl >= 3);
      },
      groupVol: function (g) { return gv[g]; },
      setGroupVol: function (g, v) {
        if (!(g in gv)) return;
        gv[g] = Math.max(0, Math.min(1, +v || 0));
        sSet(LS, 'karma.vol.' + g, String(gv[g]));
        if (bus[g]) bus[g].gain.value = gv[g] * gv[g];
      },
      chime: function () { return chime; },
      setChime: function (c) { if (CHIME_NAME[c]) { chime = c; sSet(LS, 'karma.chime', c); } },
      tick: function () { return tickOn; },
      setTick: function (on) { tickOn = !!on; sSet(LS, 'karma.tick', tickOn ? '1' : '0'); }
    };
  })();

  /* ---------- Vibration (pro Gerät: karma.hap = 0 aus, 1 leicht, 2 stark) ----------
   * Android: navigator.vibrate. Das iPhone kennt das im Browser nicht; dort gibt ein unsichtbarer Schalter
   * (<input type="checkbox" switch>) beim Umlegen einen kurzen Tipp – das klappt ab iOS 18 und im Wesentlichen
   * nur als direkte Folge einer Berührung. Wo beides fehlt, passiert einfach nichts. */
  var Hap = (function () {
    var lvl = parseInt(sGet(LS, 'karma.hap'), 10), last = 0;
    if (!(lvl >= 0 && lvl <= 2)) lvl = 1;
    var canVib = typeof navigator.vibrate === 'function';
    var ios = /iP(hone|ad|od)/.test(navigator.userAgent || '') || (/Mac/.test(navigator.platform || '') && navigator.maxTouchPoints > 1);
    /* Muster (DESIGN.md 4.6): Android vibriert danach, das iPhone nur über die Anzahl der Tipps (≥ 120 ms Abstand) */
    var PAT = { tick: [8], tap: [14], turn: [45, 70, 45], bad: [18, 45, 18], win: [30, 60, 30, 60, 90], stamp: [60], chain: [20, 40, 20, 40, 20] };
    var IOS_N = { tick: 1, tap: 1, turn: 2, bad: 2, win: 3, stamp: 1, chain: 3 };
    function iosTick() {
      try {
        var lab = doc.createElement('label'), inp = doc.createElement('input');
        lab.setAttribute('aria-hidden', 'true');
        lab.style.display = 'none';
        inp.type = 'checkbox';
        inp.setAttribute('switch', '');
        lab.appendChild(inp);
        doc.head.appendChild(lab);
        lab.click();
        doc.head.removeChild(lab);
      } catch (e) {}
    }
    function fire(kind, force) {
      if ((!lvl && !force) || !PAT[kind]) return;
      var now = Date.now();
      if (kind === 'tick' && now - last < 45) return;
      last = now;
      if (canVib) {
        var k = lvl === 2 ? 2.4 : 1;
        try { navigator.vibrate(PAT[kind].map(function (ms, i) { return i % 2 ? ms : Math.round(ms * k); })); } catch (e) {}
      } else if (ios) {
        for (var i = 0; i < IOS_N[kind]; i++) { if (i) setTimeout(iosTick, i * 120); else iosTick(); }
      }
    }
    return {
      fire: fire,
      level: function () { return lvl; },
      setLevel: function (n) { lvl = n === 2 ? 2 : n === 1 ? 1 : 0; sSet(LS, 'karma.hap', String(lvl)); },
      supported: function () { return canVib || ios; },
      ios: function () { return ios && !canVib; }
    };
  })();

  /* ---------- Spiele ----------
   * Was die Oberfläche je Spiel wissen muss. designs = Tische und Kartensätze, die der Host wählen kann (aus net.js,
   * der erste Eintrag ist die Vorgabe des Spiels); mark = Buchstabe im Abzeichen (Offene Lobbys), blurb = eine Zeile
   * auf der Spiel-Kachel. table: Gibt es den Spieltisch schon? Solange nicht, lässt sich das Spiel wählen, aber nicht
   * starten (der Durak-Tisch kommt mit DESIGN.md 9, Schritt 9 – dann hier auf true). Höchstzahl, Decks und
   * Startregeln stehen in KarmaNet.GAMES. */
  var GAMES = {
    karma: { name: 'KARMA', designs: N.DESIGNS.karma, mark: 'K', blurb: 'Alle Karten loswerden', table: true },
    durak: { name: 'Durak', designs: N.DESIGNS.durak, mark: 'D', blurb: 'Bloß nicht der Letzte sein', table: !!window.DurakTisch },
    /* Naurang und Tartib (DESIGN.md 12–14): Tische kommen mit naurang-ui.js bzw. tartib-ui.js */
    naurang: { name: 'Naurang', designs: N.DESIGNS.naurang, mark: 'N', blurb: 'Reihen sammeln, als Erster fertig', table: !!window.NaurangTisch },
    tartib: { name: 'Tartib', designs: N.DESIGNS.tartib, mark: 'T', blurb: 'Aufdecken, anlegen, loswerden', table: !!window.TartibTisch }
  };
  /* Hat das Spiel einen Verlierer, der gezählt wird? (Strichliste = Niederlagen, Strafe am Avatar) */
  function loserGame(g) { return !!(N.GAMES[g] && N.GAMES[g].loser); }
  var LEVEL_NAME = { normal: 'Normal', schwer: 'Schwer', sehr: 'Sehr schwer' };
  /* Das Spiel im Raum (ohne Raum: KARMA) */
  function gameNow() { var g = cur && cur.room && cur.room.game; return GAMES[g] ? g : 'karma'; }

  /* ---------- Design: Tisch und Karten ----------
   * Der Host stellt beides ein, es gilt für alle im Raum (kommt mit jedem Stand als snap.room).
   * Das zuletzt gesehene Design merkt sich das Gerät, damit auch die Startseite so aussieht.
   * Die vier Gefängnis-Tische (KARMA) tragen html.prison (eigene Schriften, Strichliste); die übrigen Designs
   * nutzen die gemeinsamen Schriften und Bedeutungsfarben (DESIGN.md 6). */
  var TABLE_NAME = { stahl: 'Stahl', hof: 'Hof', nacht: 'Nacht', boss: 'Boss', ruhig: 'Ruhig', dunkel: 'Dunkel', teehaus: 'Teehaus', datscha: 'Datscha', suzani: 'Suzani', drachen: 'Drachen' };
  var CARDS_NAME = { stift: 'Stift', schwarz: 'Schwarz', tattoo: 'Tattoo', hood: 'Hood', klassik: 'Klassik', onyx: 'Onyx', miniatur: 'Miniatur', lubok: 'Lubok', lapis: 'Lapis', kaschi: 'Kaschi' };
  var THEME_COLOR = { stahl: '#1d2226', hof: '#5a4630', nacht: '#070a12', boss: '#2a110d', ruhig: '#E9E4D8', dunkel: '#0E0F12', teehaus: '#3A1414', datscha: '#5B3A22', suzani: '#2A2846', drachen: '#1A3440' };
  var PRISON = { stahl: 1, hof: 1, nacht: 1, boss: 1 };
  /* Bilder liegen als eigene Dateien im Ordner img/ neben der Seite: je Tisch eines, je Kartensatz die Figuren
   * (König, Dame, Bube, Ass; KARMA-Sätze dazu zwei Joker) und die Rückseite. Durak-, Naurang- und Tartib-Sätze haben
   * keine Joker. */
  var FIGS_ALL = ['k', 'q', 'j', 'a', 'jb', 'jr', 'back'];
  var FIGS_NJ = ['k', 'q', 'j', 'a', 'back'];
  var FIGS_OF = { miniatur: FIGS_NJ, lubok: FIGS_NJ, lapis: FIGS_NJ, kaschi: FIGS_NJ };
  /* Siegel des Kartensatzes (Durak: Trumpf; Lapis: Fertig-Knopf; Kaschi: voller Tischstapel) und das Motiv am Avatar je
   * Spiel und Tisch (freigestellt, liegt frei auf dem Tisch; DESIGN.md 11, 14): Durak Teehaus = umgekipptes Teeglas,
   * Datscha = Eselsmütze; Tartib Drachen = zerrissener Drachen (Verlierer); Naurang Suzani = Rosette (Sieger). Alle
   * anderen Paare zeigen nur den Stempel. */
  var SEAL_OF = { miniatur: 'img/c-miniatur-seal.png', lubok: 'img/c-lubok-seal.png', lapis: 'img/c-lapis-seal.png', kaschi: 'img/c-kaschi-seal.png' };
  var MOTIF_OF = {
    durak: { teehaus: 'img/c-miniatur-hat.png', datscha: 'img/c-lubok-hat.png' },
    tartib: { drachen: 'img/c-kaschi-kite-s.png' },   // Chip: nur der Körper; der ganze Drachen (-l) gehört auf die Schlusskarte
    naurang: { suzani: 'img/c-lapis-rosette.png' }
  };
  /* Motiv am Avatar für das Spiel g auf dem Tisch t (sonst ''); ohne Raum: das Spiel, zu dem der Tisch gehört */
  function motifOf(g, t) { var m = MOTIF_OF[g]; return (m && m[t]) || ''; }
  /* Zu welchem Spiel gehört ein Design? (Startseite: Regeln und Motiv nach dem zuletzt gesehenen Design) */
  var DESIGN_GAME = { datscha: 'durak', lubok: 'durak', suzani: 'naurang', lapis: 'naurang', drachen: 'tartib', kaschi: 'tartib', teehaus: 'durak', miniatur: 'durak' };
  function gameOfDesign() {
    var t = DESIGN_GAME[design.table], c = DESIGN_GAME[design.cards];
    if (t && design.table !== 'teehaus') return t;   // eigene Tische zuerst, Teehaus teilen sich drei Spiele
    return c && design.cards !== 'miniatur' ? c : t || c || 'karma';
  }
  var design = { table: '', cards: '' };
  function cssUrl(root, name, src) {
    if (src) root.style.setProperty(name, 'url("' + src + '")'); else root.style.removeProperty(name);
  }
  /* Fächer (Startseite, Lobby der Gäste): Bube, König, Joker, Dame, Ass – Kartensätze ohne Joker (Durak) zeigen
   * ein Herz-Ass. Er zeigt immer den Kartensatz, der gerade gilt. */
  function fillLogoFan(jokers) {
    var fans = doc.querySelectorAll('.logo-fan');
    for (var f = 0; f < fans.length; f++) {
      var fan = fans[f];
      clear(fan);
      ['S11', 'S13', jokers ? 'JR' : 'H14', 'H12', 'S14'].forEach(function (id) {
        var slot = el('span', 'fan-slot');
        slot.appendChild(cardFace(id));
        fan.appendChild(slot);
      });
    }
  }
  /* Der Fächer lässt sich anfassen: Tipp schnippt eine Karte hoch (Juice lift, kippt zur Seite), Wischen über den
   * Fächer schnippt jede Karte unter dem Finger nacheinander – wie mit dem Daumen über ein Blatt. Ruhig: kurzer Puls. */
  function flickFan(slot, dir, move) {
    var c = slot && slot.firstChild;
    if (!c) return;
    var b = J.body(c), i = Array.prototype.indexOf.call(slot.parentNode.children, slot);
    if (J.reduced()) { J.set(b, { s: 1.06 }); J.to(b, { s: 1 }, 'calm'); }
    else {
      var side = dir || (i < 2 ? -1 : i > 2 ? 1 : (Math.random() < .5 ? -1 : 1));
      /* hoch und zur Seite gekippt (snap), dann fällt sie zurück und federt einmal nach (lift) */
      clearTimeout(c._flick);
      J.to(b, { y: -44, r: side * 12, s: 1.08 }, 'snap', { y: -1000 });
      c._flick = setTimeout(function () { J.to(b, { y: 0, r: 0, s: 1 }, 'lift'); }, 130);
    }
    Snd.play('flip', 0, { gain: .5 });
    if (!move || !Hap.ios()) Hap.fire('tick');   // iPhone: Haptik nur direkt aus der Berührung, nicht beim Wischen
  }
  function fanTouch(fan) {
    var drag = null;
    if (!fan) return;
    function slotAt(x) {
      var r = fan.getBoundingClientRect(), n = fan.children.length;
      if (!n || x < r.left - 10 || x > r.right + 10) return null;
      return fan.children[Math.max(0, Math.min(n - 1, Math.floor((x - r.left) / r.width * n)))];
    }
    /* jede Berührung im Fächer zählt – auch in den Lücken zwischen den Kartenecken: dann die Karte darüber */
    fan.addEventListener('pointerdown', function (e) {
      var slot = (e.target.closest ? e.target.closest('.fan-slot') : null) || slotAt(e.clientX);
      if (!slot) return;
      drag = { id: e.pointerId, x: e.clientX, last: slot };
      flickFan(slot);
    });
    fan.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var slot = slotAt(e.clientX);
      if (slot && slot !== drag.last) { flickFan(slot, e.clientX > drag.x ? 1 : -1, true); drag.last = slot; }
      drag.x = e.clientX;
    });
    function end(e) { if (drag && e.pointerId === drag.id) drag = null; }
    fan.addEventListener('pointerup', end);
    fan.addEventListener('pointercancel', end);
  }
  fanTouch($('logoFan'));
  fanTouch($('lobbyFan'));
  /* Tischwechsel (DESIGN.md 5.3, 280 ms): kurz in die Grundfarbe des neuen Tischs und wieder heraus. Der Wechsel
   * selbst (Attribute, Bilder) passiert unter der vollen Farbe – nie sind altes Tischbild und neue Farben zugleich
   * zu sehen. Es animiert nur die Deckkraft; bei „Bewegung reduzieren“ wird hart geschnitten. */
  var dipEl = null, dipTimer = 0, dipping = false;
  function dipTo(color, paint) {
    if (!body || J.reduced()) { paint(); return; }
    dipping = true;
    if (!dipEl) {
      dipEl = el('div', 'tbl-dip');
      dipEl.setAttribute('aria-hidden', 'true');
      body.appendChild(dipEl);
    }
    dipEl.style.backgroundColor = color;
    clearTimeout(dipTimer);
    dipEl.offsetWidth;
    dipEl.classList.add('on');
    dipTimer = setTimeout(function () {
      dipping = false;
      paint();
      dipEl.offsetWidth;
      dipEl.classList.remove('on');
    }, 120);
  }
  /* Was gerade zu sehen ist (design = gewählt; beim Überblenden kommt shown 120 ms später nach) */
  var shown = { table: '', cards: '', pen: null };
  function paintDesign() {
    var table = design.table, cards = design.cards;
    var root = doc.documentElement, meta = doc.querySelector('meta[name="theme-color"]');
    if (cards !== shown.cards) {
      var figs = FIGS_OF[cards] || FIGS_ALL;
      fillLogoFan(figs.indexOf('jr') >= 0);
      FIGS_ALL.forEach(function (k) {
        var src = figs.indexOf(k) >= 0 ? 'img/c-' + cards + '-' + k + '.jpg' : '';
        cssUrl(root, '--fig-' + k, src);
        if (src) try { new Image().src = src; } catch (e) { /* nur Vorladen */ }
      });
      cssUrl(root, '--seal-img', SEAL_OF[cards]);
    }
    if (table !== shown.table) Snd.timbre(PRISON[table] ? '' : table);
    shown.table = table; shown.cards = cards;
    syncPen();
    root.setAttribute('data-table', table);
    root.setAttribute('data-cards', cards);
    root.classList.toggle('prison', !!PRISON[table]);
    if (meta) meta.setAttribute('content', THEME_COLOR[table]);
  }
  /* Motiv am Avatar (Mütze, Teeglas, Drachen, Rosette) hängt an Spiel und Tisch: bei jedem Wechsel von beidem angleichen */
  function syncPen() {
    var pen = motifOf(cur && cur.room ? gameNow() : gameOfDesign(), shown.table);
    if (pen !== shown.pen) { cssUrl(doc.documentElement, '--pen-img', pen); shown.pen = pen; }
  }
  /* Spielwechsel des Hosts: Solange das Spiel-Sheet noch offen ist (Häkchen federt, Sheet gleitet hinaus), wartet
   * ein Tischwechsel – erst danach taucht die Lobby ins neue Design (pickGame → releaseGame). */
  var gameHold = false, heldDesign = null;
  function applyDesign(table, cards) {
    if (!TABLE_NAME[table]) table = GAMES.karma.designs.table[0];
    if (!CARDS_NAME[cards]) cards = GAMES.karma.designs.cards[0];
    if (gameHold && design.table && table !== design.table) { heldDesign = [table, cards]; return; }
    heldDesign = null;
    if (table === design.table && cards === design.cards) return;
    var dip = !!design.table && table !== design.table;
    design.table = table; design.cards = cards;
    sSet(LS, 'karma.design', table + '|' + cards);
    if (dip) {
      try { new Image().src = 'img/t-' + table + '.jpg'; } catch (e) { /* nur Vorladen */ }
      /* unter der vollen Farbe auch die Lobby des neuen Spiels zeichnen (Banner teilt aus, Einstellungen gleiten ein) */
      dipTo(THEME_COLOR[table], function () { paintDesign(); if (cur && body.getAttribute('data-screen') === 'lobby') renderAll(); });
    } else paintDesign();
  }
  (function () { var d = (sGet(LS, 'karma.design') || '').split('|'); applyDesign(d[0], d[1]); })();
  /* Strichliste: je fünf Striche ein Bündel (vier Striche und ein Querstrich). KARMA zählt Siege, Durak wie oft
   * jemand Durak war (room.tallyKind). */
  var TALLY_SVG = ' fill="none" stroke="currentColor" stroke-width="2.9" stroke-linecap="round" aria-hidden="true"><path d="';
  /* fresh: Der neueste Strich wird „geritzt“ (DESIGN.md 4.3: Querstrich scaleX 0 → 1, senkrechter Strich von oben, 300 ms) */
  function tallyNode(n, delay) {
    var fresh = delay != null, st = fresh ? ' style="animation-delay:' + Math.round(delay) + 'ms"' : '';
    n = Math.max(0, Math.min(60, n | 0));
    var box = el('span', 'tally'), html = '', rest = n % 5, i, d = '', full = Math.floor(n / 5);
    for (i = 0; i < full; i++) {
      var crossNew = fresh && !rest && i === full - 1;
      html += '<svg viewBox="0 0 26 20"' + TALLY_SVG + 'M4.5 3 4 17M9.3 2.5 9 17.5M13.8 3.2 14.2 17M19 2.8 18.6 17.3' + (crossNew ? '"/><path class="scr x"' + st + ' d="' : '') + 'M1 14.5 24.5 5.5"/></svg>';
    }
    var stroke = function (k) { return 'M' + (3 + k * 5) + ' ' + (3 - (k % 2) * 0.5) + 'L' + (3.4 + k * 5 - (k % 2) * 0.7) + ' 17'; };
    for (i = 0; i < rest - (fresh ? 1 : 0); i++) d += stroke(i);
    if (rest) html += '<svg viewBox="0 0 ' + (rest * 5 + 1) + ' 20"' + TALLY_SVG + (d || 'M0 0') + '"/>' + (fresh ? '<path class="scr"' + st + ' d="' + stroke(rest - 1) + '"/>' : '') + '</svg>';
    box.innerHTML = html;
    /* nach dem Ritzen hüpft die ganze Strichliste einmal (Kreide sitzt) */
    if (fresh) { box.classList.add('fresh'); box.style.setProperty('--sd', Math.round(delay + 260) + 'ms'); }
    box.setAttribute('role', 'img');
    /* Durak und Tartib zählen Niederlagen, KARMA und Naurang Siege (room.tallyKind) */
    var tk = cur && cur.room && cur.room.tallyKind;
    box.setAttribute('aria-label', tk === 'durak' ? n + '× Durak' : tk === 'loss' ? n + '× Letzter' : n === 1 ? '1 Sieg' : n + ' Siege');
    return box;
  }
  function winsOf(seat) { var w = cur && cur.room && cur.room.wins; return w && w[seat] > 0 ? w[seat] : 0; }

  /* ---------- Zustand ---------- */

  var netKind = /(^|&)net=bc(&|$)/.test(location.search.replace(/^\?/, '')) ? 'bc' : 'mqtt';
  var soloOnly = false;
  if (typeof N.transports[netKind] !== 'function' || (netKind === 'bc' && typeof BroadcastChannel === 'undefined')) {
    /* Fehlt das Verbindungsmodul (mqtt.js nicht geladen), bleibt das Spiel benutzbar:
     * ein Raum nur auf diesem Gerät, gegen Bots. Der Transport verschickt dann schlicht nichts. */
    N.transports.solo = function () {
      var t = { onMessage: null, onStatus: null }, open = false;
      t.start = function () { open = true; setTimeout(function () { if (open && t.onStatus) t.onStatus(true); }, 0); };
      t.subscribe = function () {};
      t.publish = function () {};
      t.kick = function () {};
      t.close = function () { open = false; };
      return t;
    };
    netKind = 'solo';
    soloOnly = true;
  }
  var session = null;
  var cur = null;                 // zuletzt verarbeiteter Snapshot
  var queue = [], pumping = false, pumpQueued = false, snapCount = 0;
  var sel = [];                   // gewählte Karten (eigener Zug)
  var opt = null;                 // gesendete, noch unbestätigte Aktion {kind, seq, after, cards|slot}
  var giving = null;              // „Aufgeben“ ist gesendet und noch nicht beantwortet {after}
  var optFly = null;              // läuft noch: Flug der eigenen Karten zum Stapel
  var ov = null;                  // Anzeige-Zwischenstand während einer Animation {pile, holdSeat, holdN, req, burned, stock, drawSeat, drawN, hide}
  var won = null, wonTimer = 0, wonTurnTimer = 0;   // Sieger-Hinweis, solange die Runde weiterläuft {seat, at}
  var overAt = 0, overTimer = 0;  // wann die Rangliste erschienen ist (Schutz vor versehentlichem Tippen)
  var lock = false, afterLock = null;
  /* Solange ein fremder (oder eigener) Zug noch fliegt, gilt in der Anzeige der alte Zug-Stand: wer dran ist, welche
   * Anforderung gilt, ob ich spielen kann. Erst wenn die Karte gelandet ist, ist der Nächste dran (DESIGN.md 4.1).
   * {turn, req}: req wird schon bei der Landung frei (null). Ein Tipp irgendwo löst es sofort. */
  var held = null;
  /* Karten, die gerade zum Stapel fliegen: Der Zähler am Stapel zählt sie erst bei der Landung */
  var inAir = {};
  var handNodes = {}, handOrder = [], pileNodes = {};
  var swapSel = null, swapPrev = null;
  var dealNow = false, dealt = false;   // Rundenstart: die eigenen Karten werden gleich ausgeteilt (animDeal), einmal je Runde
  /* Spielhilfe (pro Gerät): Hinweis am Stapel, welche Karten passen, und unpassende Karten abgedunkelt. */
  var help = sGet(LS, 'karma.help') !== '0';
  /* Randleuchten, wenn man drankommt (pro Gerät abschaltbar). */
  var glow = sGet(LS, 'karma.glow') !== '0';
  var turnOpen = false;           // „Du bist dran“ wurde für den laufenden eigenen Zug schon gemeldet
  var tipShown = false;           // Hinweis „Handy drehen“ kam in dieser Sitzung schon
  var press = null, drag = null, dragDone = null;
  var cwCache = 0;
  var hashOwned = false;

  /* ---------- Hinweise ---------- */

  var toastTimer = 0, gToastTimer = 0;
  /* text: eine Zeile oder mehrere (Array) */
  function showToast(node, text, cls, ms) {
    node.className = cls;
    clear(node);
    var box = el('span'), lines = Array.isArray(text) ? text : [text];
    lines.forEach(function (t, i) { box.appendChild(el('i', i ? 'more' : null, t)); });
    node.appendChild(box);
    void node.offsetWidth;
    node.classList.add('show');
    return setTimeout(function () { node.classList.remove('show'); }, ms);
  }
  function toast(text) { clearTimeout(toastTimer); toastTimer = showToast($('toast'), text, 'toast', 2600); }
  function gToast(text, bad, ms) {
    var node = $('gToast');
    clearTimeout(gToastTimer);
    gToastTimer = showToast(node, text, 'g-toast' + (bad ? ' bad' : ''), ms || 1400);
    /* Die Meldung steht normalerweise im freien Raum unter der Anforderung. Fehlt der Platz
     * (sehr niedrige Bildschirme), rückt sie an den oberen Rand des Tischs, über den Ablagestapel –
     * Stapel und Anforderung bleiben so frei. Nur wenn auch dort kein Platz ist, steht sie direkt
     * über der Anforderung; verdecken darf sie die nie. */
    try {
      var tb = $('table').getBoundingClientRect(), rq = $('req').getBoundingClientRect(), pl = $('pileTap').getBoundingClientRect(), h = node.offsetHeight;
      var top = false, bottom = 4;
      if (tb.bottom - rq.bottom < h + 8) {
        if (pl.top - tb.top >= h + 8) top = true;
        else bottom = Math.round(tb.bottom - rq.top + 4);
      }
      node.style.top = top ? '4px' : '';
      node.style.bottom = top ? 'auto' : bottom + 'px';
    } catch (e) {}
  }
  /* Ungültig: kurzes Wackeln mit rotem Rand (Juice, DESIGN.md 3) */
  function shake(node) { J.wobble(node); }
  function flashReq() {
    var c = $('req');
    c.classList.remove('flash');
    void c.offsetWidth;
    c.classList.add('flash');
  }

  /* ---------- Sheets ---------- */

  var openSheetId = null, cfCb = null, cfTag = '';
  function openSheet(id) {
    closeSheet();
    var w = $(id);
    clearTimeout(w._shut);
    w.classList.remove('closing');
    sheetOf(w).style.transform = '';
    openSheetId = id;
    w._openAt = Date.now();
    w.classList.add('open');
    $('app').scrollTop = 0;   // falls doch etwas #app verschoben hat
    if (id === 'sheetMenu') renderMenu();
    if (id === 'sheetSet') renderSettings();
  }
  function sheetOf(w) { return w.querySelector('.sheet') || w; }
  /* soft: der Nutzer schließt selbst (X, Tipp daneben, Wischen) – das Sheet gleitet hinaus statt zu verschwinden */
  function closeSheet(soft) {
    if (!openSheetId) return;
    var w = $(openSheetId), a = doc.activeElement;
    openSheetId = null;
    nameThen = null;
    if (a && a.blur && w.contains(a)) try { a.blur(); } catch (e) {}
    if (soft && !J.reduced()) {
      w.classList.add('closing');
      w._shut = setTimeout(function () { w.classList.remove('open', 'closing'); sheetOf(w).style.transform = ''; }, 190);
    } else {
      w.classList.remove('open', 'closing');
      sheetOf(w).style.transform = '';
    }
  }
  /* Sheets am Griff oder Kopf nach unten wischen schließt sie (DESIGN.md 5.2); nicht weit genug: federt zurück */
  var sheetDrag = null;
  doc.addEventListener('pointerdown', function (e) {
    var t = e.target, h = t && t.closest ? t.closest('.sheet-grip, .sheet-head, .mini-title') : null;
    if (!h || !openSheetId || (t.closest('button, input') && !t.closest('.sheet-grip'))) return;
    var sh = sheetOf($(openSheetId));
    if (!sh.contains(h)) return;
    sheetDrag = { id: e.pointerId, y0: e.clientY, dy: 0, t: Date.now(), v: 0, sh: sh };
    sh.style.transition = 'none';
  });
  doc.addEventListener('pointermove', function (e) {
    var d = sheetDrag;
    if (!d || e.pointerId !== d.id) return;
    var dy = e.clientY - d.y0, now = Date.now();
    dy = dy < 0 ? dy * .25 : dy;   // nach oben nur ein wenig (Gummiband)
    d.v = (dy - d.dy) / Math.max(1, now - d.t);
    d.dy = dy; d.t = now;
    d.sh.style.transform = 'translateY(' + Math.round(dy) + 'px)';
  });
  function endSheetDrag(e) {
    var d = sheetDrag;
    if (!d || e.pointerId !== d.id) return;
    sheetDrag = null;
    d.sh.style.transition = '';
    if (d.dy > 110 || (d.dy > 36 && d.v > .55)) { Hap.fire('tick'); closeSheet(true); }
    else d.sh.style.transform = '';
  }
  doc.addEventListener('pointerup', endSheetDrag);
  doc.addEventListener('pointercancel', endSheetDrag);
  /* Tastatur (iPhone): Sheets mit Eingabefeld rücken über die Tastatur */
  (function () {
    var vv = window.visualViewport;
    if (!vv) return;
    function syncKb() {
      var kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      doc.documentElement.style.setProperty('--kb', (kb > 60 ? kb : 0) + 'px');
    }
    vv.addEventListener('resize', syncKb);
    vv.addEventListener('scroll', syncKb);
  })();
  /* tag: Kennung, über die sich die Rückfrage wieder schließen lässt, wenn sie sich erledigt hat */
  function confirmBox(title, text, yes, cb, danger, tag) {
    cfTag = tag || '';
    $('cfTitle').textContent = title;
    $('cfText').textContent = text || '';
    var y = $('cfYes');
    y.textContent = yes;
    y.className = 'btn' + (danger ? ' danger' : '');
    cfCb = cb;
    $('confirm').classList.add('open');
  }
  function closeConfirm() { $('confirm').classList.remove('open'); cfCb = null; cfTag = ''; }
  /* Regeln je Spiel: Reiter oben, geöffnet wird das Spiel im Raum (Startseite: das zuletzt gesehene) */
  var rulesGame = '';
  function showRules(g) {
    if (!GAMES[g]) g = 'karma';
    var ts = doc.querySelectorAll('[data-rules-of]');
    for (var i = 0; i < ts.length; i++) ts[i].hidden = ts[i].getAttribute('data-rules-of') !== g;
    pressSeg('segRules', 'data-rules', g);
    if (g !== rulesGame) { var sh = sheetOf($('sheetRules')); sh.scrollTop = 0; }
    rulesGame = g;
  }
  function openRules() {
    openSheet('sheetRules');
    showRules(cur && cur.room ? gameNow() : gameOfDesign());
  }

  /* ---------- Start (DESIGN.md 5.1) ----------
   * Genau ein gefüllter Knopf je Zustand: Einladungslink > letztes Spiel fortsetzen > Raum erstellen.
   * Der Name wird erst beim ersten Erstellen oder Beitreten in einem Sheet abgefragt, danach steht er als Chip da. */

  function startError(msg) {
    var e = $('startErr');
    e.hidden = !msg;
    e.textContent = msg || '';
  }
  var SOLO_NOTE = 'Online-Spiel ist gerade nicht verfügbar. Du kannst trotzdem einen Raum erstellen und gegen Bots spielen. Lade die Seite neu, um es online nochmal zu versuchen.';
  function cleanName(n) { return String(n || '').replace(/\s+/g, ' ').trim().slice(0, 14); }
  function savedName() { return cleanName(sGet(LS, NAME_KEY)); }
  function renderNameChip() {
    var n = savedName();
    $('nameChip').hidden = !n;
    $('nameShow').textContent = n;
  }
  /* fn(name) läuft, sobald ein Name da ist – sofort oder nach dem Namens-Sheet */
  var nameThen = null;
  function withName(fn) {
    var n = savedName();
    if (n) fn(n); else askName(fn);
  }
  function askName(fn) {
    var had = savedName(), inp = $('inName');
    inp.value = had;
    nameErr('');
    $('nameTitle').textContent = had && !fn ? 'Dein Name' : 'Wie heißt du?';
    $('btnNameOk').textContent = fn ? 'Weiter' : 'Fertig';
    openSheet('sheetName');
    nameThen = fn || null;
    /* iOS öffnet die Tastatur nur, wenn der Fokus noch in derselben Berührung gesetzt wird */
    focusIn(inp);
    if (had) try { inp.select(); } catch (e) {}
  }
  /* Fokus ohne Mitscrollen: Das Sheet gleitet noch herein (translateY), der Browser würde sonst #app oder die
   * Seite verschieben, um das Feld zu zeigen – die Seite springt, das Sheet stünde sofort. Bleibt in derselben
   * Berührung, die Tastatur hebt sich also trotzdem. */
  function focusIn(inp) {
    try { inp.focus({ preventScroll: true }); } catch (e) { try { inp.focus(); } catch (e2) {} }
  }
  /* Fehler steht als eine Zeile unter dem Feld (wie beim Code) – ein Toast würde das Feld verdecken */
  function nameErr(msg) { setText($('nameErr'), msg || ''); }
  function nameOk() {
    var inp = $('inName'), n = cleanName(inp.value);
    if (!n) { shake(inp); Hap.fire('bad'); nameErr('Wie sollen dich die anderen nennen?'); focusIn(inp); return; }
    nameErr('');
    sSet(LS, NAME_KEY, n);
    var fn = nameThen;
    nameThen = null;
    try { inp.blur(); } catch (e) {}
    closeSheet(!fn);
    renderNameChip();
    Hap.fire('tick');
    if (fn) fn(n);
  }
  function hashCode() {
    var m = /[#&]r=([^&]+)/.exec(location.hash || '');
    var c = m ? N.normalizeCode(decodeURIComponent(m[1])) : '';
    return c.length === 5 ? c : '';
  }
  function syncStartBtns() {
    var link = hashCode(), resume = !$('btnResume').hidden;
    $('btnLink').hidden = !link;
    if (link) $('btnLink').textContent = 'Raum ' + link + ' beitreten';
    var main = link ? 'btnLink' : resume ? 'btnResume' : 'btnCreate';
    ['btnLink', 'btnResume', 'btnCreate'].forEach(function (id) { $(id).className = 'btn big' + (id === main ? '' : ' sec'); });
    $('btnLobbies').hidden = soloOnly;
  }
  function savedSession(st) {
    var o = null;
    try { o = JSON.parse(sGet(st, N.STORE_KEY) || 'null'); } catch (e) { o = null; }
    if (!o || !o.at || Date.now() - o.at > 12 * 3600 * 1000) return null;
    return o;
  }
  function idleNow() { return !cur || cur.stage === 'idle'; }
  function doCreate() {
    if (!idleNow()) return;   // schon in einem Raum (z. B. zweiter Tipp, bevor das Sheet zu ist)
    withName(function (n) {
      if (!idleNow()) return;
      try { session.host(n); } catch (e) { console.error(e); startError('Der Raum konnte nicht erstellt werden. Bitte versuche es nochmal.'); }
    });
  }
  function joinCode(code) {
    if (soloOnly) { toast('Beitreten geht nur mit Online-Verbindung.'); return; }
    if (!idleNow()) return;
    withName(function (n) {
      if (!idleNow()) return;
      try { session.join(code, n); } catch (e) { console.error(e); startError('Beitreten hat nicht geklappt. Bitte versuche es nochmal.'); }
    });
  }
  function doResume() {
    var ok = false;
    try { ok = session.resume(); } catch (e) { console.error(e); }
    if (!ok) { $('btnResume').hidden = true; syncStartBtns(); toast('Das letzte Spiel ist nicht mehr verfügbar.'); }
  }

  /* ---------- Mit Code beitreten: fünf Felder, beim fünften Zeichen geht es los ---------- */
  var codeTimer = 0;
  /* Ohne Namen kommt zuerst das Namens-Sheet; „Weiter“ öffnet dann das Code-Sheet noch in derselben Berührung.
   * So setzt jedes Sheet seinen Fokus in einem Tipp – iOS hebt die Tastatur nur dann. */
  function openCode() {
    if (soloOnly) { toast('Beitreten geht nur mit Online-Verbindung.'); return; }
    withName(showCode);
  }
  function showCode() {
    var inp = $('inCode');
    clearTimeout(codeTimer);
    inp.value = '';
    codeErr('');
    syncCodeBoxes();
    openSheet('sheetCode');
    focusIn(inp);
  }
  function codeErr(msg) { $('codeErr').textContent = msg || ''; }
  function syncCodeBoxes(fresh) {
    var c = $('inCode').value, bx = $('codeBoxes').querySelectorAll('.cbx');
    for (var i = 0; i < bx.length; i++) {
      bx[i].textContent = c.charAt(i);
      bx[i].classList.toggle('on', i < c.length);
      bx[i].classList.toggle('cur', i === Math.min(c.length, 4) && c.length < 5);
      if (fresh && i === c.length - 1) { bx[i].classList.remove('pop'); bx[i].offsetWidth; bx[i].classList.add('pop'); }
    }
    $('codeBoxes').classList.toggle('full', c.length === 5);
  }
  function onCodeInput() {
    var inp = $('inCode'), raw = inp.value, was = inp.getAttribute('data-was') || '';
    /* ein eingefügter Einladungslink: den Code daraus nehmen */
    var m = /[#&?]r=([A-Za-z0-9]{5})/.exec(raw);
    var code = N.normalizeCode(m ? m[1] : raw);
    var bad = !m && raw.replace(/[\s-]/g, '').length > code.length && code.length < 5;
    if (inp.value !== code) inp.value = code;
    inp.setAttribute('data-was', code);
    if (bad) { J.wobble($('codeBoxes')); Hap.fire('bad'); codeErr('Nur Buchstaben und Ziffern – ohne I, O, 0 und 1.'); }
    else if (code.length !== was.length) codeErr('');
    syncCodeBoxes(code.length > was.length);
    if (code.length > was.length) Hap.fire('tick');
    clearTimeout(codeTimer);
    if (code.length === 5) {
      /* kurz zeigen, dass das fünfte Zeichen sitzt, dann beitreten */
      codeTimer = setTimeout(function () {
        if ($('inCode').value !== code || openSheetId !== 'sheetCode') return;
        try { $('inCode').blur(); } catch (e) {}
        joinCode(code);
      }, 220);
    }
  }

  /* ---------- Offene Lobbys (DESIGN.md 5.2) ----------
   * Solange die Startseite zu sehen ist, hört die App am Aushang mit (KarmaNet.watchRooms): Der Knopf zählt die
   * wartenden Räume, das Sheet listet alle. Wartende zuerst, dann die neuesten; laufende und volle sind nicht tippbar. */
  var watcher = null, roomState = { searching: true, rooms: [] }, roomSeen = {}, roomOpen = -1, watchShut = 0;
  function syncWatch() {
    var want = body.getAttribute('data-screen') === 'start' && !soloOnly && doc.visibilityState !== 'hidden';
    if (want && !watcher) {
      /* Kurz weg gewesen (andere App, anderer Tab): die bekannte Liste bleibt stehen, bis der neue Aushang sie
       * bestätigt – sonst blenden alle Zeilen aus, das Skelett blitzt auf und dieselben Zeilen fliegen wieder ein */
      var seed = watchShut && Date.now() - watchShut < 300000 ? roomState.rooms : [];
      if (!seed.length) roomState = { searching: true, rooms: [] };
      try { watcher = N.watchRooms({ transport: netKind, seed: seed, onChange: function (o) { roomState = o; renderRooms(); } }); } catch (e) { console.error(e); watcher = null; }
      renderRooms();
    } else if (!want && watcher) { watcher.close(); watcher = null; watchShut = doc.visibilityState === 'hidden' ? Date.now() : 0; }
  }
  function roomIsOpen(r) { return r.state !== 'game' && r.n < r.max; }
  /* „Mias Raum“, „Hans’ Raum“ */
  function roomName(host) { return host + (/[sßxz]$/i.test(host) ? '’' : 's') + ' Raum'; }
  function occNode(r) {
    var o = el('span', 'occ');
    o.setAttribute('aria-hidden', 'true');
    if (r.max > 8) { o.classList.add('num'); o.textContent = r.n + '/' + r.max; return o; }
    for (var i = 0; i < r.max; i++) o.appendChild(el('i', i < r.n ? 'on' : null));
    return o;
  }
  function gameBadge(game) {
    var G = GAMES[game] || GAMES.karma, b = el('span', 'gbadge ' + G.mark.toLowerCase(), G.mark);
    b.setAttribute('aria-hidden', 'true');
    return b;
  }
  function fillRoomRow(row, r) {
    var open = roomIsOpen(r), G = GAMES[r.game] || GAMES.karma;
    var key = [r.host, r.game, r.n, r.max, r.state, r.level || ''].join('|');
    if (row.getAttribute('data-key') === key) return;
    var was = +(row.getAttribute('data-n') || 0);
    row.setAttribute('data-key', key);
    row.setAttribute('data-n', r.n);
    row.className = 'rrow' + (open ? '' : ' busy') + (row.classList.contains('enter') ? ' enter' : '');
    row.setAttribute('aria-disabled', open ? 'false' : 'true');
    clear(row);
    row.appendChild(gameBadge(r.game));
    var mid = el('span', 'rmain');
    mid.appendChild(el('b', null, roomName(r.host)));
    var sub = el('span', 'rsub');
    /* Naurang: Stufe dazu, wenn nicht Normal („Naurang · Schwer“) */
    var lv = r.level && r.level !== 'normal';
    if (lv) sub.classList.add('tight');
    sub.appendChild(el('span', 'rgame', G.name + (lv ? ' · ' + LEVEL_NAME[r.level] : '')));
    var occ = occNode(r);
    sub.appendChild(occ);
    mid.appendChild(sub);
    row.appendChild(mid);
    /* Zustand leise als Punkt und Wort; laut ist nur der Pfeil rechts – er sagt: Tipp tritt bei */
    var st = r.state === 'game' ? ['st-run', 'läuft'] : r.n >= r.max ? ['st-full', 'voll'] : ['st-wait', 'wartet'];
    var stn = el('span', 'rstate ' + st[0]);
    stn.appendChild(el('i'));
    stn.appendChild(doc.createTextNode(st[1]));
    row.appendChild(stn);
    if (open) {
      var go = el('span', 'rgo');
      go.setAttribute('aria-hidden', 'true');
      go.innerHTML = svgUse('i-chev');
      row.appendChild(go);
    }
    row.setAttribute('aria-label', roomName(r.host) + ', ' + G.name + ', ' + r.n + ' von ' + r.max + ' Plätzen, ' + st[1]);
    /* neue Mitspieler: ihr Punkt füllt sich mit einer Feder */
    if (was && r.n > was && !occ.classList.contains('num')) {
      var dots = occ.children;
      for (var i = was; i < r.n && i < dots.length; i++) { J.set(J.body(dots[i]), { s: .2 }); J.to(J.body(dots[i]), { s: 1 }, 'lift'); }
    }
  }
  function renderRooms() {
    var sh = sheetOf($('sheetRooms')), shTop = openSheetId === 'sheetRooms' ? sh.getBoundingClientRect().top : null;
    var rooms = roomState.rooms.slice(), now = Date.now();
    rooms.forEach(function (r) { if (!roomSeen[r.code]) roomSeen[r.code] = now; });
    rooms.sort(function (a, b) { return roomIsOpen(b) - roomIsOpen(a) || roomSeen[b.code] - roomSeen[a.code] || (a.code < b.code ? -1 : 1); });
    /* Zähler am Knopf: nur wartende Räume mit freiem Platz; kommt einer dazu, pulst er einmal */
    var nOpen = rooms.filter(roomIsOpen).length, cnt = $('lobCount');
    cnt.hidden = !nOpen || soloOnly;
    cnt.textContent = nOpen;
    if (roomOpen >= 0 && nOpen > roomOpen && !cnt.hidden) { var cb = J.body(cnt); J.set(cb, { s: 1.15 }); J.to(cb, { s: 1 }, 'lift'); }
    roomOpen = nOpen;
    var list = $('roomList'), have = {}, i, ch = list.children;
    for (i = 0; i < ch.length; i++) if (!ch[i].classList.contains('leave')) have[ch[i].getAttribute('data-code')] = ch[i];
    var keep = {}, first = !list.hasAttribute('data-filled'), calm = J.reduced();
    var tops = flipTops(list);
    var prev = null;
    rooms.forEach(function (r) {
      var row = have[r.code];
      if (!row) {
        row = el('button', 'rrow');
        row.setAttribute('role', 'listitem');
        row.setAttribute('data-code', r.code);
        if (!first && !calm) {
          row.classList.add('enter');
          row.addEventListener('animationend', function () { this.classList.remove('enter'); });
        }
      }
      keep[r.code] = 1;
      fillRoomRow(row, r);
      /* nur verschieben, was nicht an seiner Stelle steht; ausblendende Zeilen bleiben, wo sie sind */
      var at = prev ? prev.nextSibling : list.firstChild;
      while (at && at !== row && at.classList.contains('leave')) at = at.nextSibling;
      if (at !== row) list.insertBefore(row, at);
      prev = row;
    });
    list.setAttribute('data-filled', '1');
    Object.keys(have).forEach(function (c) {
      if (keep[c]) return;
      var row = have[c];
      if (calm) { drop(row); return; }
      row.classList.remove('enter');
      row.classList.add('leave');
      row.disabled = true;
      setTimeout(function () { var t = flipTops(list); drop(row); flipPlay(list, t); }, 230);
    });
    flipPlay(list, tops);
    var empty = !rooms.length && !roomState.searching && !soloOnly;
    $('roomEmpty').hidden = !empty;
    $('roomSkel').hidden = !(!rooms.length && roomState.searching && !soloOnly);
    $('roomNote').textContent = soloOnly ? 'Ohne Online-Verbindung gibt es keine offenen Lobbys.' : '';
    /* Mindesthöhe nur für die Leer-Zeichnung; sonst ist das Sheet so hoch wie seine Zeilen */
    sh.classList.toggle('is-empty', empty);
    if (shTop != null) sheetFlip($('sheetRooms'), shTop);
  }
  /* Ändert ein offenes Sheet seine Höhe, springt seine Oberkante nicht, sondern federt per transform an die neue
   * Stelle (FLIP). Wird es kleiner, deckt kurz ein Streifen in Sheet-Farbe die Lücke darunter. */
  function sheetFlip(w, top0) {
    var sh = sheetOf(w);
    if (J.reduced() || sheetDrag || w.classList.contains('closing') || Date.now() - (w._openAt || 0) < 420) return;
    var dy = top0 - sh.getBoundingClientRect().top;
    if (Math.abs(dy) < 2) return;
    if (dy < 0) {
      var r = sh.getBoundingClientRect(), fill = w._fill || (w._fill = el('i', 'sheet-fill'));
      fill.style.left = (r.left - w.getBoundingClientRect().left) + 'px';
      fill.style.width = r.width + 'px';
      fill.style.height = Math.ceil(-dy + 2) + 'px';
      if (fill.parentNode !== w) w.insertBefore(fill, sh);
      clearTimeout(w._fillT);
      w._fillT = setTimeout(function () { drop(fill); }, 380);
    }
    sh.style.transition = 'none';
    sh.style.transform = 'translateY(' + Math.round(dy) + 'px)';
    void sh.offsetWidth;
    sh.style.transition = '';
    sh.style.transform = '';
  }
  /* FLIP für die Raumliste: Lage vorher merken, nach dem Umstellen von dort an den neuen Platz federn (Juice snap) */
  function flipTops(list) {
    var m = {}, ch = list.children;
    for (var i = 0; i < ch.length; i++) if (!ch[i].classList.contains('leave')) m[ch[i].getAttribute('data-code')] = ch[i].offsetTop;
    return m;
  }
  function flipPlay(list, tops) {
    if (J.reduced() || !list.offsetParent) return;
    var ch = list.children;
    for (var i = 0; i < ch.length; i++) {
      var row = ch[i], c = row.getAttribute('data-code');
      if (row.classList.contains('leave') || row.classList.contains('enter') || tops[c] == null) continue;
      var dy = tops[c] - row.offsetTop;
      if (Math.abs(dy) < 1) continue;
      var b = J.body(row);
      J.set(b, { y: b.p.y + dy });
      J.to(b, { y: 0 }, 'snap');
    }
  }
  function openRooms() {
    openSheet('sheetRooms');
    renderRooms();
    if (watcher) watcher.kick();
  }
  /* Zeilen fühlen sich an wie Karten: beim Antippen heben sie sich (−2 px, 1,02), beim Loslassen federn sie zurück */
  (function () {
    var list = $('roomList'), held = null;
    function up() { if (held) { J.to(J.body(held), { y: 0, s: 1 }, 'lift'); held = null; } }
    list.addEventListener('pointerdown', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.rrow') : null;
      if (!b || b.classList.contains('busy') || b.classList.contains('leave') || J.reduced()) return;
      up();
      held = b;
      J.to(J.body(b), { y: -2, s: 1.02 }, 'snap');
    });
    list.addEventListener('pointerup', up);
    list.addEventListener('pointercancel', up);
    list.addEventListener('pointerleave', up);
  })();
  function joinListed(e) {
    var b = e.target && e.target.closest ? e.target.closest('.rrow') : null;
    if (!b) return;
    if (b.classList.contains('busy') || b.classList.contains('leave')) { J.wobble(b); return; }
    Hap.fire('tap');
    joinCode(b.getAttribute('data-code'));
  }

  /* ---------- Rahmen: Banner, Wake Lock, Adresse ---------- */

  var bannerTimer = 0, bannerMsg = '';
  function syncBanner(s) {
    var msg = '';
    if (s.stage === 'lobby' || s.stage === 'game') {
      if (s.conn !== 'online') msg = 'Verbindung wird wiederhergestellt …';
      else if (!s.isHost && !s.hostOnline) msg = 'Host ist nicht erreichbar – warte …';
    }
    if (msg === bannerMsg) return;
    bannerMsg = msg;
    clearTimeout(bannerTimer);
    var b = $('net');
    if (!msg) { b.classList.remove('show'); body.classList.remove('net-warn'); return; }
    bannerTimer = setTimeout(function () {
      b.textContent = bannerMsg;
      b.classList.add('show');
      body.classList.add('net-warn');
    }, b.classList.contains('show') ? 0 : 1200);
  }
  var wl = null, wlBusy = false;
  function syncWakeLock() {
    var want = !!(cur && cur.stage === 'game' && doc.visibilityState === 'visible');
    if (want && !wl && !wlBusy && navigator.wakeLock && navigator.wakeLock.request) {
      wlBusy = true;
      try {
        navigator.wakeLock.request('screen').then(function (l) {
          wlBusy = false;
          wl = l;
          l.addEventListener('release', function () { if (wl === l) wl = null; });
          syncWakeLock();
        }, function () { wlBusy = false; });
      } catch (e) { wlBusy = false; }
    } else if (!want && wl) {
      var old = wl;
      wl = null;
      try { old.release().catch(function () {}); } catch (e) {}
    }
  }
  function syncHash(s) {
    try {
      var base = location.pathname + location.search;
      if (s.code && (s.stage === 'lobby' || s.stage === 'game')) {
        var want = '#r=' + s.code;
        if (location.hash !== want) history.replaceState(null, '', base + want);
        hashOwned = true;
      } else if (s.stage === 'idle' && hashOwned) {
        hashOwned = false;
        history.replaceState(null, '', base);
        syncStartBtns();
      }
    } catch (e) {}
  }
  function syncChrome(s) {
    body.classList.toggle('is-host', !!s.isHost);
    if (s.room) applyDesign(s.room.table, s.room.cards);
    syncBanner(s);
    syncHash(s);
    syncWakeLock();
  }
  function shareLink() {
    if (!cur || !cur.code) return;
    var url = location.origin + location.pathname + location.search + '#r=' + cur.code;
    function showLink() { $('linkOut').value = url; openSheet('sheetLink'); }
    function copy() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () { toast('Link kopiert'); }, showLink);
      } else showLink();
    }
    if (navigator.share) {
      try {
        navigator.share({ title: 'Karma', text: 'Spiel mit mir Karma – Raum ' + cur.code, url: url }).catch(function (e) {
          if (!e || e.name !== 'AbortError') copy();
        });
        return;
      } catch (e) { /* weiter mit Kopieren */ }
    }
    copy();
  }

  /* ---------- Rendern: Bildschirmwahl ---------- */

  /* Läuft ein Spiel, dessen Tisch auf diesem Gerät (noch) fehlt? Dann bleibt die Lobby stehen, statt den KARMA-Tisch
   * mit fremden Daten zu füttern (Naurang/Tartib bis zu ihren Tischen, ältere Geräte). */
  function noTable(v) { return !!(v && v.game && v.game !== 'karma' && v.game !== 'durak' && !(GAMES[v.game] && GAMES[v.game].table)); }
  function screenFor(s) {
    if (!s || s.stage === 'idle') return 'start';
    if (s.stage === 'connecting' || s.stage === 'error') return 'connect';
    if (s.stage === 'lobby' || !s.view || noTable(s.view)) return 'lobby';
    return s.view.phase === 'swap' ? 'swap' : 'game';
  }
  /* Bildschirmwechsel: Startseite, Verbinden und Lobby kommen gestaffelt herein (hochgleiten und einblenden, je
   * 40 ms versetzt; DESIGN.md 5.3) – statt eines harten Schnitts. Ruhig: nur kurz einblenden (CSS). */
  function screenIn(scr, was) {
    if (!was || (scr !== 'start' && scr !== 'lobby' && scr !== 'connect')) return;
    var node = $(scr);
    clearTimeout(node._enter);
    node.classList.remove('enter');
    void node.offsetWidth;
    node.classList.add('enter');
    node._enter = setTimeout(function () { node.classList.remove('enter'); }, 800);
  }
  function renderAll() {
    var s = cur, scr = screenFor(s), was = body.getAttribute('data-screen');
    syncPen();
    if (was !== scr) {
      body.setAttribute('data-screen', scr);
      /* Sheets der Startseite (Offene Lobbys, Name, Code …) gehören zu ihr: Verlässt man sie – auch direkt in die
       * eigene Lobby –, gehen sie zu. */
      if (scr === 'start' || scr === 'connect' || was === 'start') { closeSheet(); closeConfirm(); }
      screenIn(scr, was);
      if (scr !== 'game') { clear($('fx')); if (Emo) Emo.reset(); setTension(0, null); }
      cwCache = 0;
    }
    if (scr === 'start') renderStart();
    else if (scr === 'connect') renderConnect();
    else if (scr === 'lobby') renderLobby();
    else if (scr === 'swap') renderSwap();
    else if (tableOf(s)) tableOf(s).render();
    else renderGame();
    if (openSheetId === 'sheetMenu') renderMenu();
    syncGiveUp();
    syncWatch();
  }
  /* ---------- Spannung (DESIGN.md 4.7): eine Stufe 0–3 je Stand, den Rest macht CSS ----------
   * #tns (fest, über dem Tisch): Vignette (nur opacity), ab 3 glimmt der Rand; data-tension auf dem Bildschirm lässt ab
   * Stufe 2 den Stapelzähler pulsen. Ton: Kartentöne +2 Halbtöne ab 2, Brummen bei 3 (nur wenn eingeschaltet). */
  var tnsNow = -1, tnsScr = null;
  function setTension(lv, scr) {
    lv = lv | 0;
    if (lv !== tnsNow) { tnsNow = lv; $('tns').setAttribute('data-t', String(lv)); Snd.tension(lv); }
    if (tnsScr && tnsScr !== scr) tnsScr.removeAttribute('data-tension');
    tnsScr = scr || null;
    if (scr && scr.getAttribute('data-tension') !== String(lv)) scr.setAttribute('data-tension', String(lv));
  }
  /* KARMA: 1 ab 8 Karten auf dem Stapel, 2 wenn der Nachziehstapel leer ist, 3 wenn jemand verdeckt spielt */
  function karmaTension(d) {
    var v = d.v, lv = 0;
    if (v.phase !== 'play') return 0;
    if (d.pile.length >= 8) lv = 1;
    if (d.stock <= 0) lv = 2;
    if (v.players.some(function (q) { return !q.place && q.zone === 'down'; })) lv = 3;
    return lv;
  }
  function renderStart() {
    var only = !sGet(SS, N.STORE_KEY) && savedSession(LS);
    /* Ohne Online-Verbindung lässt sich nur ein eigener Raum (gegen Bots) fortsetzen. */
    if (only && soloOnly && only.role !== 'host') only = null;
    $('btnResume').hidden = !only;
    syncStartBtns();
    renderNameChip();
  }
  var ERR_TEXT = {
    full: ['Raum ist voll', 'In diesem Raum ist kein Platz mehr frei.'],
    running: ['Spiel läuft bereits', 'Du kannst dazukommen, sobald der Host wieder in der Lobby ist.'],
    kicked: ['Du wurdest entfernt', 'Der Host hat dich aus dem Raum genommen.'],
    closed: ['Raum geschlossen', 'Der Host hat den Raum beendet.'],
    unknown: ['Sitzung abgelaufen', 'Der Raum kennt dich nicht mehr. Tritt einfach neu bei.'],
    update: ['Bitte App neu laden', 'Dieses Spiel kennt dein Gerät noch nicht. Lade die Seite neu und tritt dann bei.']
  };
  function renderConnect() {
    var s = cur, t = $('conTitle'), m = $('conMsg'), sp = $('conSpin'), back = $('btnConBack');
    if (s.stage === 'error') {
      var e = ERR_TEXT[s.error] || ERR_TEXT.unknown, fi = s.error === 'full' && s.errInfo;
      t.textContent = e[0];
      m.textContent = e[1];
      /* Naurang: voll heißt „die Stufe erlaubt nicht mehr“ – darunter „Schwer: bis 6 Spieler.“ und die Plätze als
       * Punkte, alle besetzt (wie in den Offenen Lobbys) */
      if (fi && fi.level && fi.level !== 'normal') {
        m.textContent = LEVEL_NAME[fi.level] + ': bis ' + fi.max + ' Spieler.';
        m.appendChild(occNode({ n: fi.max, max: fi.max }));
      }
      sp.classList.add('off');
      back.className = 'btn';
      back.textContent = 'Zur Startseite';
    } else if (s.error === 'not-found') {
      t.textContent = 'Raum antwortet nicht';
      m.textContent = 'Der Host muss die Seite geöffnet haben. Ich versuche es weiter … (Raum ' + s.code + ')';
      sp.classList.remove('off');
      back.className = 'btn sec';
      back.textContent = 'Abbrechen';
    } else {
      t.textContent = 'Verbinde …';
      m.textContent = s.code ? 'Raum ' + s.code : '';
      sp.classList.remove('off');
      back.className = 'btn sec';
      back.textContent = 'Abbrechen';
    }
  }

  /* ---------- Spielerzeile (Menü) ---------- */

  /* o: {you, place (0 = noch im Spiel), game (läuft eine Partie?), starts (beginnt die nächste Runde), lost (Verlierer der Runde)} */
  function playerRow(p, seat, o) {
    var gone = !!p.left, off = gone || p.online === false;
    var row = el('div', 'prow' + (off ? ' off' : '') + (gone ? ' gone' : ''));
    var main = el('div', 'prow-main');
    main.appendChild(el('span', 'dot'));
    var mid = el('span', 'pmain'), nm = el('span', 'pname');
    nm.appendChild(el('span', null, shownName(p.name)));
    if (o.you) nm.appendChild(el('span', 'badge gold', 'Du'));
    if (seat === 0) nm.appendChild(el('span', 'badge', 'Host'));
    if (p.bot) nm.appendChild(el('span', 'badge', 'Bot'));
    if (p.auto && !gone) nm.appendChild(el('span', 'badge', 'Bot spielt'));
    if (o.place) nm.appendChild(el('span', 'badge gold', 'Platz ' + o.place));
    if (o.lost) nm.appendChild(el('span', 'badge red', 'Verlierer'));
    if (o.starts) nm.appendChild(el('span', 'badge gold', 'beginnt'));
    if (winsOf(seat)) nm.appendChild(tallyNode(winsOf(seat)));
    mid.appendChild(nm);
    if (gone) mid.appendChild(el('span', 'psub grey', o.game ? 'hat verlassen – Bot spielt' : 'hat verlassen'));
    else if (off) mid.appendChild(el('span', 'psub grey', 'offline'));
    main.appendChild(mid);
    row.appendChild(main);
    return row;
  }
  /* ---------- Lobby (DESIGN.md 5.3) ----------
   * Oben das Spiel (Host: Tipp öffnet die Spielwahl, Gäste sehen ein Banner), darunter Raumcode und Plätze
   * (Avatare; Host: „+“ = Bot, Tipp auf einen Mitspieler = entfernen), dann nur die Einstellungen dieses Spiels
   * (aus KarmaNet.GAMES) und die Design-Kacheln des Spiels. */

  /* Kleines Bild des Spiels: Tischausschnitt mit Rückseite und König seines Standard-Designs */
  function gameArt(game) {
    var D = GAMES[game].designs, c = D.cards[0];
    var art = el('span', 'g-art');
    art.setAttribute('aria-hidden', 'true');
    art.style.backgroundImage = 'url("img/s-t-' + D.table[0] + '.jpg")';
    var back = el('i', 'g-card back'), fig = el('i', 'g-card fig');
    back.style.backgroundImage = 'url("img/c-' + c + '-back.jpg")';
    fig.style.backgroundImage = 'url("img/c-' + c + '-k.jpg")';
    fig.setAttribute('data-cards', c);
    fig.appendChild(el('b', null, 'K'));
    art.appendChild(back);
    art.appendChild(fig);
    return art;
  }
  function playersWord(game) { return '2–' + N.GAMES[game].max + ' Spieler'; }
  var bannerGame = '';
  function renderGameBanner() {
    var g = gameNow(), b = $('gameBanner'), host = !!cur.isHost;
    b.disabled = !host;
    b.classList.toggle('host', host);
    if (bannerGame === g && b.firstChild) return;
    var was = bannerGame;
    bannerGame = g;
    clear(b);
    b.appendChild(gameArt(g));
    var tx = el('span', 'gb-text');
    tx.appendChild(el('small', null, 'Spiel'));
    tx.appendChild(el('b', null, GAMES[g].name));
    b.appendChild(tx);
    if (host) {
      var ch = el('span', 'gb-go');
      ch.innerHTML = svgUse('i-chev');
      b.appendChild(ch);
    }
    b.setAttribute('aria-label', 'Spiel: ' + GAMES[g].name + (host ? ' – ändern' : ''));
    /* Spielwechsel: die zwei Karten des neuen Spiels werden neu „ausgeteilt“ und federn ein */
    if (was && was !== g && !J.reduced()) {
      var cs = b.querySelectorAll('.g-card');
      for (var i = 0; i < cs.length; i++) {
        var cb = J.body(cs[i]);
        J.set(cb, { y: -26, r: i ? 18 : -18, s: .7, o: 0 });
        J.to(cb, { y: 0, r: 0, s: 1, o: 1 }, i ? 'lift' : 'snap');
      }
      Snd.play('deal');
    }
  }
  /* Spielwahl (Host): große Kacheln, Platz für weitere Spiele (Raster 2 Spalten) */
  function buildGameTiles() {
    var box = $('gameTiles');
    clear(box);
    Object.keys(GAMES).forEach(function (k) {
      var t = el('button', 'game-tile');
      t.setAttribute('data-game', k);
      t.setAttribute('role', 'radio');
      t.appendChild(gameArt(k));
      var tx = el('span', 'gt-text');
      tx.appendChild(el('b', 'gt-name', GAMES[k].name));
      tx.appendChild(el('span', 'gt-blurb', GAMES[k].blurb));
      tx.appendChild(el('small', 'gt-meta', playersWord(k)));
      t.appendChild(tx);
      var ok = el('span', 'gt-check');
      ok.innerHTML = svgUse('i-check');
      t.appendChild(ok);
      box.appendChild(t);
    });
  }
  function syncGameTiles() {
    var g = gameNow(), ts = $('gameTiles').children, n = cur && cur.lobby ? cur.lobby.players.length : 0;
    for (var i = 0; i < ts.length; i++) {
      var k = ts[i].getAttribute('data-game'), on = k === g;
      ts[i].setAttribute('aria-checked', on ? 'true' : 'false');
      ts[i].classList.toggle('full', n > N.GAMES[k].max);
    }
  }
  function openGamePick() {
    if (!cur || !cur.isHost || cur.stage !== 'lobby') return;
    syncGameTiles();
    openSheet('sheetGame');
  }
  var gameShut = 0;
  function pickGame(e) {
    var t = e.target && e.target.closest ? e.target.closest('.game-tile') : null;
    if (!t || !cur || !cur.isHost) return;
    var g = t.getAttribute('data-game'), n = cur.lobby ? cur.lobby.players.length : 0;
    if (g === gameNow()) { Hap.fire('tick'); closeSheet(true); return; }
    if (n > N.GAMES[g].max) { tileWhy(t, g, 'Nur bis ' + N.GAMES[g].max + ' Spieler'); return; }
    gameHold = true;
    if (!session.lobby({ op: 'opts', game: g })) {
      gameHold = false;
      /* Ein Mitspieler hat eine ältere App, die das Spiel nicht kennt (net.js lehnt den Wechsel ab) */
      var old = cur.lobby && cur.lobby.players.filter(function (p) { return p.old && !p.left; })[0];
      if (old) tileWhy(t, g, shownName(old.name) + ': App neu laden');
      else { J.wobble(t); toast('Das Spiel lässt sich gerade nicht wechseln.'); }
      return;
    }
    Hap.fire('tap');
    /* Häkchen springt sofort um und die Kachel hebt sich; dann gleitet das Sheet hinaus, und erst dahinter taucht
     * die Lobby ins Design des Spiels (sonst läge die Farbe über dem Sheet und man sähe die Wahl nie landen). */
    syncGameTiles();
    clearTimeout(gameShut);
    var calm = J.reduced();
    gameShut = setTimeout(function () {
      if (openSheetId === 'sheetGame') closeSheet(true);
      gameShut = setTimeout(releaseGame, calm ? 0 : 170);
    }, calm ? 140 : 260);
  }
  /* Der Grund, warum ein Spiel nicht geht, steht 1,8 s rot in der Kachel selbst (statt „2–7 Spieler“) – nicht als
   * Toast über den unteren Kacheln */
  function tileWhy(t, g, text) {
    J.wobble(t);
    Hap.fire('bad');
    var meta = t.querySelector('.gt-meta');
    meta.textContent = text;
    t.classList.add('why');
    clearTimeout(t._why);
    t._why = setTimeout(function () { t.classList.remove('why'); meta.textContent = playersWord(g); }, 1800);
  }
  function releaseGame() {
    gameHold = false;
    var h = heldDesign;
    heldDesign = null;
    if (h) applyDesign(h[0], h[1]);
    if (!dipping && cur) renderAll();
  }

  /* Avatar-Farbe aus dem Namen: gedeckte Töne, in jedem Design lesbar (weiße Schrift) */
  /* Bots stehen überall ohne „Bot “ („Ben“, DESIGN.md 5.3); net.js hält die kurzen Namen eindeutig */
  function shownName(n) { return String(n || '').replace(/^Bot /, ''); }
  function avatarHue(name) {
    var h = 0;
    for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
    return h;
  }
  var seatKeys = null;
  function seatNode(p, i, s, lob, fresh) {
    var gone = !!p.left, off = gone || p.online === false, host = s.isHost && i > 0 && s.stage === 'lobby';
    var b = el(host ? 'button' : 'div', 'seat' + (i === s.seat ? ' me' : '') + (off ? ' off' : '') + (gone ? ' gone' : '') + (p.bot ? ' bot' : '') + (fresh ? ' pop' : ''));
    if (host) { b.setAttribute('data-kick', i); b.setAttribute('aria-label', shownName(p.name) + ' entfernen'); }
    var av = el('span', 'av');
    av.style.setProperty('--av-h', avatarHue(p.name));
    if (p.bot) av.innerHTML = svgUse('i-bot');
    else av.appendChild(el('span', 'av-l', (p.name.charAt(0) || '?').toUpperCase()));
    if (i === 0) { var cr = el('span', 'av-crown'); cr.innerHTML = svgUse('i-crown'); av.appendChild(cr); }
    if (!p.bot) av.appendChild(el('i', 'av-dot'));
    if (host) { var x = el('span', 'av-x'); x.innerHTML = svgUse('i-x'); av.appendChild(x); }
    /* Das Motiv des letzten Verlierers (Durak: Mütze, Teeglas; Tartib: Drachen) bzw. Siegers (Naurang: Rosette) bleibt
     * auch in der Lobby, bis es einen neuen gibt – nur auf den Tischen, die ein Motiv haben */
    if (seatMarked(s.room, i)) { b.classList.add('pen'); av.appendChild(el('span', 'av-pen')); }
    b.appendChild(av);
    b.appendChild(el('span', 'sn', i === s.seat ? 'Du' : shownName(p.name)));
    var w = winsOf(i);
    if (lob.starter === i) {
      var st = el('span', 'sx start');
      st.innerHTML = svgUse('i-play');
      st.appendChild(el('span', null, s.room && s.room.game === 'durak' ? 'greift an' : 'beginnt'));
      b.appendChild(st);
    } else if (w) b.appendChild(tallyNode(w));
    else if (gone) b.appendChild(el('span', 'sx', 'weg'));
    else if (off) b.appendChild(el('span', 'sx', 'offline'));
    return b;
  }
  function seatMarked(r, i) {
    if (!r || !motifOf(r.game, design.table)) return false;
    return N.GAMES[r.game] && N.GAMES[r.game].winMark ? r.lastWin === i : loserGame(r.game) && r.lastDurak === i;
  }
  /* Plätze an Ort und Stelle angleichen: Ein Platz wird nur neu gebaut, wenn sich an ihm etwas ändert, und nur
   * verschoben, wenn er nicht an seiner Stelle steht – ein Tipp, der gerade läuft, geht so nicht verloren. */
  function renderSeats() {
    var s = cur, lob = s.lobby, r = s.room, list = $('lobbyList'), n = lob.players.length, max = r ? r.max : N.MAX_PLAYERS;
    var old = {}, ch = list.children, i, seen = {}, want = [], names = [];
    for (i = 0; i < ch.length; i++) if (ch[i].hasAttribute('data-id')) old[ch[i].getAttribute('data-id')] = ch[i];
    lob.players.forEach(function (p, i) {
      var id = p.name + '\u0001' + (seen[p.name] = (seen[p.name] || 0) + 1);
      var sig = [i, i === s.seat ? 1 : 0, p.left ? 1 : 0, p.online === false ? 1 : 0, p.bot ? 1 : 0, lob.starter === i ? 1 : 0,
        winsOf(i), s.isHost && s.stage === 'lobby' ? 1 : 0, s.room && s.room.game, seatMarked(s.room, i) ? 1 : 0].join('|');
      var node = old[id];
      if (!node || node.getAttribute('data-sig') !== sig) {
        node = seatNode(p, i, s, lob, !!seatKeys && seatKeys.indexOf(p.name) < 0);
        node.setAttribute('data-id', id);
        node.setAttribute('data-sig', sig);
      }
      names.push(p.name);
      want.push(node);
    });
    seatKeys = names;
    if (s.isHost && n < max) {
      var g = list.querySelector('[data-add]');
      if (!g) {
        g = el('button', 'seat ghost');
        g.setAttribute('data-add', '1');
        g.setAttribute('aria-label', 'Bot hinzufügen');
        var av = el('span', 'av');
        av.innerHTML = svgUse('i-plus');
        g.appendChild(av);
        g.appendChild(el('span', 'sn', 'Bot'));
      }
      want.push(g);
    }
    for (i = 0; i < want.length; i++) if (list.children[i] !== want[i]) list.insertBefore(want[i], list.children[i] || null);
    while (list.children.length > want.length) list.removeChild(list.lastChild);
    setText($('seatCount'), n + '/' + max);
    var any = lob.players.some(function (p, i) { return winsOf(i) > 0; });
    $('seatCount').setAttribute('data-key', any ? (r && r.tallyKind === 'durak' ? 'Striche = Durak' : r && r.tallyKind === 'loss' ? 'Striche = Letzter' : 'Striche = Siege') : '');
  }
  function renderLobby() {
    var s = cur, lob = s.lobby;
    if (!lob) return;
    var g = gameNow(), n = lob.players.length;
    /* Spielwechsel: die Lobby des neuen Spiels erst zeigen, wenn das Spiel-Sheet weg ist bzw. unter voller Farbe */
    if (bannerGame && g !== bannerGame && (gameHold || dipping)) { if (openSheetId === 'sheetGame') syncGameTiles(); return; }
    renderGameBanner();
    $('lobbyCode').textContent = s.code || '';
    setText($('codeLabel'), PRISON[design.table] ? 'Häftlingsnummer' : 'Raumcode');
    renderSeats();
    var hint = '';
    if (s.stage === 'game') hint = GAMES[g].name + ' läuft – der Tisch dafür kommt mit dem nächsten Update.';
    else if (soloOnly) hint = 'Ohne Online-Verbindung: Tippe auf +, um Bots dazuzuholen.';
    else if (s.isHost && n < 2) hint = 'Teile den Code – oder tippe auf + für einen Bot.';
    $('lobbyHint').textContent = hint;
    $('btnShare').hidden = soloOnly;
    /* Gäste: unten wartet der Host (sein Avatar atmet), darüber der Fächer des Kartensatzes, der gilt */
    if (!s.isHost) {
      var hp = lob.players[0], wait = $('lobbyWait'), wav = wait.querySelector('.wait-av');
      if (hp) {
        wav.style.setProperty('--av-h', avatarHue(hp.name));
        setText(wav, (hp.name.charAt(0) || '?').toUpperCase());
      }
      setText(wait.querySelector('.wait-t'), hp ? 'Warte auf ' + hp.name : 'Warte auf den Host');
      setText($('lobbyLook'), TABLE_NAME[design.table] + ' · ' + CARDS_NAME[design.cards]);
    }
    var box = $('lobbyOpts'), was = box.getAttribute('data-game');
    renderRoomOpts(box);
    if (was && was !== g && !J.reduced()) { box.classList.remove('fresh'); box.offsetWidth; box.classList.add('fresh'); }
    syncDesignPick();
    if (openSheetId === 'sheetGame') syncGameTiles();
    /* Hauptknopf: gesperrt bleibt er satt (gedämpft, ohne Durchscheinen), „folgt bald“ mit Schloss */
    var r = s.room, over = !!(r && n > r.max);   // Naurang: mehr Spieler, als die Stufe erlaubt (net.js lehnt den Start ab)
    var bs = $('btnStart'), ready = GAMES[g].table, bkey = [g, ready ? 1 : 0, n, over ? r.level : ''].join('|');
    bs.disabled = n < 2 || !ready || over;
    bs.classList.toggle('soon', !ready || over);
    if (bs.getAttribute('data-key') !== bkey) {
      bs.setAttribute('data-key', bkey);
      clear(bs);
      if (!ready || over) { var lk = el('span', 'btn-lock'); lk.innerHTML = svgUse('i-lock'); bs.appendChild(lk); }
      bs.appendChild(el('span', null, !ready ? GAMES[g].name + '-Tisch folgt bald' : over ? LEVEL_NAME[r.level] + ': bis ' + r.max + ' Spieler' : n < 2 ? 'Mindestens 2 Spieler' : 'Spiel starten'));
      if (ready && n >= 2) bs.appendChild(el('b', 'btn-count', String(n)));
    }
  }

  /* ---------- Spiel-Einstellungen des Hosts: Karten, Wer fängt an?, Plätze mischen, Zugzeit ----------
   * Gebaut aus KarmaNet.GAMES[room.game] (welche Decks, welche Startregeln es gibt). Der Host sieht Schalter, alle
   * anderen kleine Schilder mit dem, was gilt. Steht in der Lobby und im Menü. */
  var DECK_LABEL = { auto: 'Auto', 1: '1', 1.5: '1,5', 2: '2' };
  var DECK_LABEL_N = { auto: 'Auto', 1: '1', 1.5: '1½', 2: '2' };   // Naurang, Tartib (DESIGN.md 5.3)
  var DECK_CARDS = { 1: '54 Karten, 2 Joker', 1.5: '81 Karten, 3 Joker', 2: '108 Karten, 4 Joker' };
  function deckWord(d) { return d === 1 ? '1 Deck' : DECK_LABEL[d] + ' Decks'; }
  function deckWordN(d) { return d === 1 ? '1 Deck' : DECK_LABEL_N[d] + ' Decks'; }
  /* Durak spielt mit 36 oder 52 Karten statt mit Decks */
  var DURAK_DECK = { 36: '6 bis Ass', 52: '2 bis Ass' };
  /* Naurang und Tartib: Karten je Deckzahl (1½ = Herz und Pik bzw. Herz und Karo ein zweites Mal) */
  var NR_CARDS = { 1: '52 Karten', 1.5: '78 Karten (♥ ♠ doppelt)', 2: '104 Karten' };
  var TT_CARDS = { 1: '52 Karten', 1.5: '78 Karten (♥ ♦ doppelt)', 2: '104 Karten' };
  var TT_TIME = { 1: '≈ 5–8 Min', 1.5: '≈ 8–12 Min', 2: '≈ 10–15 Min' };
  /* Naurang: Dauer einer Runde bei der Automatik (NAURANG.md 2) – [bis Spieler, Minuten] je Stufe */
  var NR_TIME = { normal: [[3, '1,5–2,5'], [5, '3–4'], [7, '5–7']], schwer: [[2, '≈ 2'], [4, '3–4,5'], [6, '5,5–7']], sehr: [[2, '≈ 2'], [3, '≈ 3,5'], [5, '5–6,5']] };
  function nrLevel(l) { var L = window.NaurangEngine && NaurangEngine.LEVELS; return L && L[l] ? L[l] : { hand: { normal: 12, schwer: 13, sehr: 14 }[l] || 12, lens: { schwer: [4, 3, 3, 3], sehr: [4, 4, 3, 3] }[l] || [4, 3, 3], max: N.LEVEL_MAX[l] || 7 }; }
  function nrAuto(n, l) { var E = window.NaurangEngine; return E ? E.decksFor(Math.max(2, n), l) : 1.5; }
  function nrDeckOk(n, d, l) { var E = window.NaurangEngine; return !E || E.deckOk(Math.max(2, n), d, l); }
  function nrTime(n, l, d) {
    if (d < nrAuto(n, l)) return 'dauert länger';
    var t = NR_TIME[l] || NR_TIME.normal;
    for (var i = 0; i < t.length; i++) if (n <= t[i][0]) return (t[i][1].charAt(0) === '≈' ? '' : '≈ ') + t[i][1] + ' Min';
    return '';
  }
  /* „12 Karten · Reihen 4 + 3 + 3“ */
  function levelLine(l) { var L = nrLevel(l); return L.hand + ' Karten · Reihen ' + L.lens.join(' + '); }
  /* „Wer fängt an?“ – Reihenfolge der Knöpfe; welche es gibt, sagt KarmaNet.GAMES[game].start */
  var START_ORDER = ['loser', 'after', 'trump', 'random', 'set'];
  var START_LABEL = { loser: 'Verlierer', after: 'Nach dem Verlierer', trump: 'Kleinster Trumpf', random: 'Zufall', set: 'Bestimmter Spieler' };
  /* Naurang hat keinen Verlierer: „after“ heißt dort reihum (net.js folgt den Spielern, nicht den Sitzen) */
  function startLabel(game, k) { return game === 'naurang' && k === 'after' ? 'Reihum' : START_LABEL[k]; }
  /* Eine Reihe gleich breiter Knöpfe; die Markierung (.seg-hi) gleitet unter ihnen zum gewählten (nur transform) */
  function segRow(label, attr, items, cls) {
    var row = el('div', 'set-row' + (cls ? ' ' + cls : '')), seg = el('div', 'seg slide n' + items.length), hi = el('i', 'seg-hi off');
    row.appendChild(el('span', null, label));
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', label);
    hi.setAttribute('aria-hidden', 'true');
    seg.appendChild(hi);
    items.forEach(function (it) {
      var b = el('button', null);
      b.appendChild(el('span', 'seg-t', it[1]));
      b.setAttribute(attr, String(it[0]));
      b.setAttribute('aria-pressed', 'false');
      seg.appendChild(b);
    });
    row.appendChild(seg);
    return row;
  }
  /* Gewählten Knopf markieren – an Ort und Stelle, ohne die Knöpfe neu zu bauen (ein Tipp geht so nie verloren) */
  function pressIn(box, attr, val) {
    var bs = box.querySelectorAll('[' + attr + ']'), k = -1, i;
    for (i = 0; i < bs.length; i++) {
      var on = bs[i].getAttribute(attr) === String(val);
      if (bs[i].getAttribute('aria-pressed') !== (on ? 'true' : 'false')) bs[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      if (on) k = i;
    }
    var hi = bs.length ? bs[0].parentNode.querySelector('.seg-hi') : null;
    if (hi) { hi.style.setProperty('--i', Math.max(0, k)); hi.classList.toggle('off', k < 0); }
  }
  /* Gesperrte Knöpfe (Naurang: Stufe oder Decks passen nicht zur Spielerzahl): halb durchsichtig, kleines Schloss
   * vor dem Wort, kein Goldring; ein Tipp wackelt und sagt in der Zeile darunter kurz, warum (pickRoomOpt) */
  function lockIn(box, attr, isLocked) {
    var bs = box.querySelectorAll('[' + attr + ']');
    for (var i = 0; i < bs.length; i++) {
      var b = bs[i], lk = !!isLocked(b.getAttribute(attr));
      if (b.classList.contains('locked') === lk) continue;
      b.classList.toggle('locked', lk);
      b.setAttribute('aria-disabled', lk ? 'true' : 'false');
      var ic = b.querySelector('.seg-lock');
      if (lk && !ic) { ic = el('span', 'seg-lock'); ic.innerHTML = svgUse('i-lock'); b.insertBefore(ic, b.firstChild); }
      else if (!lk && ic) b.removeChild(ic);
    }
  }
  function setText(node, t) { if (node && node.textContent !== t) node.textContent = t; }
  function anyTally(r) { return !!(r.wins && r.wins.some(function (w) { return w > 0; })); }
  /* Eine Zeile unter einer Reihe sagt 1,8 s lang etwas anderes (gesperrter Knopf, Automatik übernimmt) – in beiden
   * Kopien der Einstellungen (Lobby und Menü) gleich; danach werden beide wieder auf den Stand gebracht. */
  var noteFlash = {}, noteTimer = {}, autoAt = null;
  function flashNote(cls, text) {
    noteFlash[cls] = { text: text, until: Date.now() + 1800 };
    var ns = doc.querySelectorAll('.room-opts .' + cls);
    for (var i = 0; i < ns.length; i++) { ns[i].classList.add('warn'); setText(ns[i], text); }
    clearTimeout(noteTimer[cls]);
    noteTimer[cls] = setTimeout(function () {
      delete noteFlash[cls];
      var ms = doc.querySelectorAll('.room-opts .' + cls);
      for (var j = 0; j < ms.length; j++) ms[j].classList.remove('warn');
      if (cur) { renderRoomOpts($('lobbyOpts')); renderRoomOpts($('menuOpts')); }
    }, 1800);
  }
  function noteText(cls, text) { var f = noteFlash[cls]; return f && f.until > Date.now() ? f.text : text; }
  function setNote(box, cls, text) {
    var n = box.querySelector('.' + cls);
    if (!n) return;
    setText(n, noteText(cls, text));
    n.classList.toggle('warn', !!noteFlash[cls]);
  }
  /* Wer die nächste Runde beginnt, in einem Satz – nur wenn es das Schild „▶ beginnt“ am Platz nicht schon sagt.
   * lobby.starter: feststehender Sitz (sonst -1); room.startNow: wie die Runde wirklich beginnt ('random'/'trump',
   * solange es keinen Verlierer gibt; 'after' mit starter -1 = steht erst nach dem Mischen fest). */
  function starterNote(s, r) {
    var lob = s.lobby, durak = r.game === 'durak', nr = r.game === 'naurang', act = durak ? ' greift an.' : ' beginnt.';
    /* (Tartib: dass der Startspieler die letzte Karte bekommt, steht in den Regeln und zeigt das Austeilen – nicht hier) */
    if (s.stage === 'game') {
      var p = lob && lob.players[r.startSeat];
      switch (r.start) {
        case 'loser': return 'Nächste Runde: ' + (durak ? 'Der Durak greift an.' : r.game === 'tartib' ? 'Der Letzte beginnt.' : 'Wer verliert, beginnt.');
        case 'after': return nr ? 'Nächste Runde: Reihum, der Nächste beginnt.' : 'Nächste Runde: Der Platz nach dem Verlierer' + act;
        case 'set': return p ? 'Nächste Runde: ' + (r.startSeat === s.seat ? (durak ? 'Du greifst an.' : 'Du beginnst.') : shownName(p.name) + act) : '';
        case 'trump': return 'Nächste Runde: Der kleinste Trumpf greift an.';
        default: return 'Nächste Runde: wird ausgelost.';
      }
    }
    var st = lob && typeof lob.starter === 'number' && lob.players[lob.starter] ? lob.starter : -1;
    if (st >= 0) return '';
    var by = r.startNow || r.start;
    if (nr && r.start === 'after') return 'Reihum – die erste Runde wird ausgelost.';
    if (by === 'after') return 'Steht fest, sobald die Plätze gemischt sind.';
    var none = by !== r.start ? (r.start === 'set' ? 'Spieler fehlt: ' : 'Noch kein Verlierer: ') : '';
    if (by === 'trump') return none + 'Der kleinste Trumpf greift an.';
    if (by === 'random') return none ? none + 'wird ausgelost.' : 'Wird ausgelost.';
    return '';
  }
  /* Gäste: ein Schild für „Wer fängt an?“ */
  function startFact(s, r) {
    var lob = s.lobby, durak = r.game === 'durak', p = lob && lob.players[r.startSeat];
    var by = s.stage !== 'game' && r.startNow;
    if (r.start === 'set' && p && !p.left) return r.startSeat === s.seat ? (durak ? 'Du greifst an' : 'Du beginnst') : shownName(p.name) + (durak ? ' greift an' : ' beginnt');
    if (r.game === 'naurang') return r.start === 'after' ? 'Reihum' : 'Zufall';
    if (by && by !== r.start && by !== 'after') return (anyTally(r) ? 'Diesmal: ' : 'Erste Runde: ') + (by === 'trump' ? 'Kleinster Trumpf' : 'Zufall');
    return { loser: durak ? 'Der Durak greift an' : 'Verlierer beginnt', after: 'Nach dem Verlierer', trump: 'Kleinster Trumpf', random: 'Zufall' }[r.start] || 'Verlierer beginnt';
  }
  /* Was die Kartenwahl gerade bedeutet – eine kurze Zeile */
  function deckNote(s, r, n) {
    var g = r.game, now = r.decksNow, running = s.stage === 'game', what;
    if (g === 'naurang') {
      what = deckWordN(now) + ' · ' + NR_CARDS[now];
      var tm = running ? '' : nrTime(n, r.level, now);
      if (tm) what += ' · ' + tm;
    } else if (g === 'tartib') {
      var all = { 1: 52, 1.5: 78, 2: 104 }[now] || 52, lo = Math.floor(all / Math.max(2, n)), hi = Math.ceil(all / Math.max(2, n));
      what = deckWordN(now) + ' · ' + TT_CARDS[now] + ' · je ' + (lo === hi ? lo : lo + '–' + hi) + ' · ' + TT_TIME[now];
    } else if (g === 'durak') what = now + ' Karten · ' + (DURAK_DECK[now] || '');
    else what = deckWord(now) + ' · ' + DECK_CARDS[now];
    if (running) return 'Diese Runde: ' + what + (r.decks !== 'auto' && r.decks !== now ? ' · deine Wahl gilt danach' : '');
    if (typeof r.decks === 'number' && r.decks < now) return 'Zu wenig für ' + n + ' Spieler → ' + (g === 'durak' ? now + ' Karten' : deckWord(now));
    if (r.decks === 'auto' || g === 'naurang' || g === 'tartib') return (r.decks === 'auto' ? '→ ' : '') + what;
    return g === 'durak' ? DURAK_DECK[now] || '' : DECK_CARDS[now];
  }
  /* „Wer fängt an?“ klappt auf (Host): zu sieht man nur die Wahl, auf alle Möglichkeiten */
  var startOpen = false, startShut = 0;
  function syncStartOpen() {
    var bs = doc.querySelectorAll('.start-block');
    for (var i = 0; i < bs.length; i++) {
      bs[i].classList.toggle('open', startOpen);
      bs[i].firstChild.setAttribute('aria-expanded', startOpen ? 'true' : 'false');
    }
  }
  function shutStartSoon() {
    clearTimeout(startShut);
    startShut = setTimeout(function () { startOpen = false; syncStartOpen(); }, 280);
  }
  function buildHostOpts(box, G, game) {
    var durak = game === 'durak', afg = game === 'naurang' || game === 'tartib';
    /* Naurang: zuerst die Stufe, darunter was sie bedeutet (Handkarten, Reihen) */
    if (G.levels) {
      /* volle Breite, die Beschriftung darüber: „Sehr schwer“ (mit Schloss) passt so auch auf 375 pt in ein Drittel */
      box.appendChild(segRow('Stufe', 'data-level', N.LEVELS.map(function (l) { return [l, LEVEL_NAME[l]]; }), 'stack'));
      box.appendChild(el('p', 'set-note level-note'));
    }
    box.appendChild(segRow(durak || afg ? 'Karten' : 'Decks', 'data-decks', G.decks.map(function (d) {
      return [d, durak ? (d === 'auto' ? 'Auto' : String(d)) : afg ? DECK_LABEL_N[d] : DECK_LABEL[d]];
    })));
    box.appendChild(el('p', 'set-note deck-note'));
    var blk = el('div', 'opt-block start-block' + (startOpen ? ' open' : '')), head = el('button', 'opt-head');
    head.setAttribute('data-start-open', '1');
    head.setAttribute('aria-expanded', startOpen ? 'true' : 'false');
    head.appendChild(el('span', 'opt-label', 'Wer fängt an?'));
    head.appendChild(el('b', 'opt-val'));
    var chev = el('span', 'opt-chev');
    chev.innerHTML = svgUse('i-chev');
    head.appendChild(chev);
    blk.appendChild(head);
    var bodyEl = el('div', 'opt-body'), pick = el('div', 'pick');
    pick.setAttribute('role', 'group');
    pick.setAttribute('aria-label', 'Wer fängt an?');
    START_ORDER.forEach(function (k) {
      if (G.start.indexOf(k) < 0) return;
      var b = el('button', null, startLabel(game, k));
      b.setAttribute('data-start', k);
      b.setAttribute('aria-pressed', 'false');
      pick.appendChild(b);
    });
    bodyEl.appendChild(pick);
    var who = el('div', 'pick who');
    who.setAttribute('role', 'group');
    who.setAttribute('aria-label', 'Wer beginnt');
    bodyEl.appendChild(who);
    blk.appendChild(bodyEl);
    blk.appendChild(el('p', 'set-note start-note'));
    box.appendChild(blk);
    box.appendChild(segRow('Plätze', 'data-mix', [[1, 'Mischen'], [0, 'Fest']]));
    /* Durak „Mitangreifen“: Sofort = alle dürfen gleich dazulegen; Warten = erst wenn der Verteidiger geantwortet hat */
    if (durak) {
      box.appendChild(segRow('Mitlegen', 'data-join', [[1, 'Sofort'], [0, 'Warten']]));
      box.appendChild(el('p', 'set-note join-note'));
    }
    /* Tartib: die Uhr läuft je Aktion (je aufgedeckter oder gelegter Karte) – das sagt die Beschriftung selbst,
     * zweizeilig „Zeit / je Karte“, ohne eigene Erklärzeile */
    var tr = segRow(G.perAction ? 'Zeit' : 'Zugzeit', 'data-turn', G.turns.map(function (t) { return [t, t + ' s']; }));
    if (G.perAction) tr.firstChild.appendChild(el('small', null, 'je Karte'));
    box.appendChild(tr);
  }
  /* Einstellungen des Spiels (Lobby und Menü). Gebaut wird nur, wenn sich das Gerüst ändert (Spiel, Host/Gast,
   * Partie läuft); sonst werden Markierung und Texte an Ort und Stelle angeglichen. */
  function renderRoomOpts(box) {
    var s = cur, r = s && s.room;
    box.hidden = !r;
    if (!r) { clear(box); box.removeAttribute('data-struct'); autoAt = null; return; }
    var G = N.GAMES[r.game] || N.GAMES.karma, durak = r.game === 'durak', nr = r.game === 'naurang', afg = nr || r.game === 'tartib';
    var running = s.stage === 'game', host = !!s.isHost;
    var players = s.lobby ? s.lobby.players : [];
    var n = players.filter(function (p) { return !p.left; }).length;
    var key = [r.game, host ? 'h' : 'g', running ? 1 : 0].join('|');
    if (box.getAttribute('data-struct') !== key) {
      /* neues Spiel: „Wer fängt an?“ startet zugeklappt – sonst schöbe die offene Liste alles unter den Startknopf */
      var wasGame = box.getAttribute('data-game');
      if (wasGame && wasGame !== r.game) { clearTimeout(startShut); startOpen = false; }
      clear(box);
      box.setAttribute('data-struct', key);
      box.setAttribute('data-game', r.game);
      if (host) buildHostOpts(box, G, r.game);
      else {
        var f = el('div', 'facts');
        for (var j = 0; j < 6; j++) f.appendChild(el('span', 'fact'));
        box.appendChild(f);
      }
    }
    if (!host) {
      var fs = box.querySelectorAll('.fact');
      setText(fs[0], nr ? LEVEL_NAME[r.level] || 'Normal' : '');
      setText(fs[1], durak ? r.decksNow + ' Karten' : afg ? deckWordN(r.decksNow) : deckWord(r.decksNow));
      setText(fs[2], startFact(s, r));
      setText(fs[3], afg ? '' : r.mix ? 'Plätze mischen' : 'Feste Plätze');
      setText(fs[4], r.turn > 0 ? r.turn + (G.perAction ? ' s je Karte' : ' s pro Zug') : 'Ohne Zeitlimit');
      setText(fs[5], durak ? (r.joinIn ? 'Sofort mitangreifen' : 'Mitangreifen nach Antwort') : '');
      return;
    }
    if (G.levels) {
      pressIn(box, 'data-level', r.level);
      /* Stufen, die weniger Spieler erlauben, als da sind, sind gesperrt (net.js lehnt sie ohnehin ab) */
      lockIn(box, 'data-level', function (l) { return running || (N.LEVEL_MAX[l] || 7) < n; });
      setNote(box, 'level-note', levelLine(r.level));
    }
    /* Naurang: Decks, die für diese Spielerzahl nicht reichen, sind gesperrt; ist die gewählte zu klein geworden, gilt
     * sichtbar die Automatik (Markierung auf „Auto“), die Wahl des Hosts bleibt gespeichert */
    var autoNow = nr && typeof r.decks === 'number' && r.decks !== r.decksNow && !running;
    pressIn(box, 'data-decks', autoNow ? 'auto' : r.decks);
    lockIn(box, 'data-decks', function (d) { return nr && d !== 'auto' && !nrDeckOk(n, parseFloat(d), r.level); });
    if (autoNow && autoAt !== n && !noteFlash['deck-note']) {
      autoAt = n;
      flashNote('deck-note', 'Zu wenig Karten für ' + n + ' – jetzt Auto');
    } else if (!autoNow) autoAt = null;
    setNote(box, 'deck-note', deckNote(s, autoNow ? Object.assign({}, r, { decks: 'auto' }) : r, n));
    pressIn(box, 'data-start', r.start);
    var sp = r.start === 'set' ? players[r.startSeat] : null;
    setText(box.querySelector('.opt-val'), sp ? (r.startSeat === s.seat ? 'Ich' : shownName(sp.name)) : startLabel(r.game, r.start) || START_LABEL.loser);
    /* „Bestimmter Spieler“: darunter die Spieler – neu gebaut nur, wenn sich die Runde ändert */
    var who = box.querySelector('.pick.who');
    who.hidden = r.start !== 'set';
    var wkey = players.map(function (p) { return p.left ? '' : p.name; }).join('\u0001') + '|' + s.seat;
    if (who.getAttribute('data-key') !== wkey) {
      who.setAttribute('data-key', wkey);
      clear(who);
      players.forEach(function (p, i) {
        if (p.left) return;
        var b = el('button', null, i === s.seat ? 'Ich' : shownName(p.name));
        b.setAttribute('data-start-seat', i);
        who.appendChild(b);
      });
    }
    pressIn(who, 'data-start-seat', r.start === 'set' ? r.startSeat : -1);
    var note = starterNote(s, r), ne = box.querySelector('.start-note');
    setText(ne, note);
    ne.hidden = !note;
    pressIn(box, 'data-mix', r.mix ? 1 : 0);
    if (durak) {
      pressIn(box, 'data-join', r.joinIn ? 1 : 0);
      setNote(box, 'join-note', (r.joinIn ? 'Alle dürfen sofort dazulegen, ohne auf den Verteidiger zu warten.'
        : 'Die anderen legen erst dazu, wenn der Verteidiger geantwortet hat.') + (running ? ' Gilt ab der nächsten Runde.' : ''));
    }
    var tr = box.querySelector('[data-turn]');
    if (tr) tr.parentNode.parentNode.hidden = !(r.turn > 0);
    pressIn(box, 'data-turn', r.turn);
  }
  function pickRoomOpt(e) {
    var b = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!b || !cur || !cur.isHost) return;
    if (b.hasAttribute('data-start-open')) {
      clearTimeout(startShut);
      startOpen = !startOpen;
      syncStartOpen();
      Hap.fire('tick');
      return;
    }
    var box = b.closest('.room-opts'), r = cur.room, n = cur.lobby ? cur.lobby.players.filter(function (p) { return !p.left; }).length : 0;
    /* Gesperrt: wackeln und sagen, warum („Schwer: bis 6 Spieler“, „Zu wenig Karten für 5 Spieler“) */
    if (b.classList.contains('locked')) {
      J.wobble(b);
      Hap.fire('bad');
      if (b.hasAttribute('data-level')) {
        var l = b.getAttribute('data-level');
        flashNote('level-note', cur.stage === 'game' ? 'Die Stufe gilt ab der Lobby.' : LEVEL_NAME[l] + ': bis ' + N.LEVEL_MAX[l] + ' Spieler');
      } else if (b.hasAttribute('data-decks')) flashNote('deck-note', 'Zu wenig Karten für ' + n + ' Spieler');
      return;
    }
    var op = { op: 'opts' }, lob = cur.lobby, shut = false;
    if (b.hasAttribute('data-level')) op.level = b.getAttribute('data-level');
    else if (b.hasAttribute('data-decks')) { var d = b.getAttribute('data-decks'); op.decks = d === 'auto' ? 'auto' : parseFloat(d); }
    else if (b.hasAttribute('data-turn')) op.turn = parseInt(b.getAttribute('data-turn'), 10);
    else if (b.hasAttribute('data-mix')) op.mix = b.getAttribute('data-mix') === '1';
    else if (b.hasAttribute('data-join')) op.joinIn = b.getAttribute('data-join') === '1';
    else if (b.hasAttribute('data-start-seat')) { op.start = 'set'; op.startSeat = parseInt(b.getAttribute('data-start-seat'), 10); shut = true; }
    else if (b.hasAttribute('data-start')) {
      op.start = b.getAttribute('data-start');
      shut = op.start !== 'set';
      /* „Bestimmter Spieler“: zuerst der, der ohnehin beginnen würde – sonst ich */
      if (op.start === 'set') {
        if (cur.room && cur.room.start === 'set') return;
        op.startSeat = lob && lob.players[lob.starter] && !lob.players[lob.starter].left ? lob.starter : Math.max(0, cur.seat);
      }
    } else return;
    /* Naurang: „Auto“ ist markiert, weil die gewählten Decks nicht mehr reichen – ein Tipp darauf macht Auto zur Wahl */
    var shownAuto = op.decks === 'auto' && r && r.game === 'naurang' && typeof r.decks === 'number' && r.decks !== r.decksNow;
    if (b.getAttribute('aria-pressed') === 'true' && !shownAuto) { if (shut) shutStartSoon(); return; }
    if (!session.lobby(op)) { J.wobble(b); Hap.fire('bad'); return; }
    Hap.fire('tick');
    if (shut) shutStartSoon();
  }

  /* ---------- Tauschphase ---------- */

  function myPlayer() { return cur.view.players[cur.view.you]; }
  function swapEditable() {
    return !!(cur && cur.stage === 'game' && cur.view && cur.view.phase === 'swap' && !myPlayer().ready && !(opt && opt.kind === 'ready'));
  }
  function swapShown() {
    var p = myPlayer(), hand = p.hand.slice(), up = p.up.slice(), moved = {};
    if (swapPrev && !p.ready) {
      var hi = hand.indexOf(swapPrev.hand), sl = swapPrev.up;
      if (hi >= 0 && up[sl]) {
        moved[hand[hi]] = 1; moved[up[sl]] = 1;
        var t = hand[hi]; hand[hi] = up[sl]; up[sl] = t;
      } else swapPrev = null;
    }
    return { hand: hand, up: up, moved: moved };
  }
  function renderSwap() {
    var v = cur.view, p = myPlayer(), d = swapShown(), edit = swapEditable();
    var rows = [[$('swUp'), d.up, 'up'], [$('swHand'), d.hand, 'hand']];
    rows.forEach(function (r) {
      clear(r[0]);
      r[0].className = 'sw-row' + (edit ? '' : ' locked');
      r[1].forEach(function (id, k) {
        if (!id) return;
        var c = cardFace(id);
        c.setAttribute('data-zone', r[2]);
        /* noch im Flug (Austeilen, Tauschen): unsichtbar, bis der Klon landet – auch nach dem Neuzeichnen */
        if (swapHide[id]) c.classList.add('jhide');
        if (id === swapSel && edit) c.classList.add('sel');
        if (d.moved[id]) c.classList.add('swapped');
        r[0].appendChild(c);
      });
    });
    var hint;
    if (opt && (opt.kind === 'ready' || opt.kind === 'unready')) hint = 'Wird gesendet …';
    else if (p.ready && meAway()) hint = 'Du warst weg – ein Bot hat für dich „Bereit“ gedrückt. Mit „Zurück“ spielst du wieder selbst.';
    else if (p.ready) hint = (v.allReady ? 'Alle sind bereit, gleich geht es los.' : 'Du bist bereit. Warte auf die anderen …') + ' Mit „Zurück“ kannst du noch einmal tauschen.';
    else if (swapPrev) hint = 'Getauscht! Passt das so? Dann tippe auf „Bereit“.';
    else if (swapSel) hint = 'Jetzt die Karte antippen, mit der du tauschen willst.';
    else hint = 'Du darfst genau eine Handkarte mit einer offenen Karte tauschen. Antippen oder ziehen.';
    $('swHint').textContent = hint;
    $('btnUndo').disabled = !(edit && swapPrev);
    var back = p.ready && !(opt && opt.kind === 'ready');
    $('btnReady').disabled = back ? !!opt : !edit;
    $('btnReady').textContent = back ? 'Zurück' : 'Bereit';
    $('btnReady').className = back ? 'btn sec' : 'btn';
    tickClock();
    var chips = $('swReady');
    clear(chips);
    v.players.forEach(function (q, i) {
      var c = el('span', 'pchip' + (q.ready ? ' ok' : ''));
      if (q.ready) c.innerHTML = svgUse('i-check'); else c.appendChild(el('i', null, '…'));
      c.appendChild(el('span', null, i === v.you ? 'Du' : shownName(q.name)));
      chips.appendChild(c);
    });
    $('swStart').textContent = (v.mixed ? 'Die Plätze wurden neu gemischt. ' : '') + startText(v);
  }
  /* Wer die Runde beginnt und warum (view.startBy, „Wer fängt an?“ des Hosts): der Verlierer der letzten Runde,
   * der Sitz nach ihm, ein gewählter Spieler, (Durak) der kleinste Trumpf oder ausgelost. Bei Durak greift er an. */
  function startText(v) {
    var mine = v.startSeat === v.you, name = nameOf(v, v.startSeat), durak = v.game === 'durak';
    var who = mine ? (durak ? 'Du greifst an.' : 'Du beginnst.') : name + (durak ? ' greift an.' : ' beginnt.');
    /* Naurang reihum: net.js schickt den nächsten Spieler als 'set' an den Regelkern – gemeint ist aber „reihum“ */
    var rot = v.game === 'naurang' && cur && cur.room && cur.room.start === 'after';
    if (rot && v.startBy === 'set') return 'Reihum: ' + who;
    if (rot && v.startBy === 'random') return 'Reihum – ausgelost: ' + who;
    switch (v.startBy) {
      case 'loser':
        if (durak) return mine ? 'Du warst Durak und greifst an.' : name + ' war Durak und greift an.';
        if (v.game === 'tartib') return mine ? 'Du warst Letzter und beginnst.' : name + ' war Letzter und beginnt.';
        return mine ? 'Du hast die letzte Runde verloren und beginnst.' : name + ' hat die letzte Runde verloren und beginnt.';
      case 'after': return 'Nach dem Verlierer: ' + who;
      case 'set': return 'Vom Host gewählt: ' + who;
      case 'trump': return 'Kleinster Trumpf: ' + who;
      default: return 'Ausgelost: ' + who;
    }
  }
  function origZone(id) { return myPlayer().hand.indexOf(id) >= 0 ? 'hand' : 'up'; }
  /* Zwei angezeigte Karten aus verschiedenen Reihen sollen die Plätze tauschen – erlaubt ist insgesamt nur ein Tausch. */
  function setSwap(a, b) {
    var p = myPlayer(), X = swapPrev ? swapPrev.hand : null, s0 = swapPrev ? swapPrev.up : -1, Y = swapPrev ? p.up[s0] : null;
    var za = origZone(a), zb = origZone(b), next = null;
    if (swapPrev && ((a === X && b === Y) || (a === Y && b === X))) next = null;
    else if (za !== zb) next = { hand: za === 'hand' ? a : b, up: p.up.indexOf(za === 'hand' ? b : a) };
    else if (za === 'hand' && swapPrev) next = { hand: a === X ? b : a, up: s0 };
    swapPrev = next;
    swapSel = null;
    renderSwap();
  }
  function shownZone(id) {
    var n = $('swap').querySelector('.card[data-card="' + id + '"]');
    return n ? n.getAttribute('data-zone') : null;
  }
  function swapTap(id) {
    if (!swapEditable()) return;
    if (!swapSel || shownZone(swapSel) == null) swapSel = id;
    else if (swapSel === id) swapSel = null;
    else if (shownZone(swapSel) === shownZone(id)) swapSel = id;
    else { var a = swapSel; Hap.fire('tap'); return swapMorph([a, id], function () { setSwap(a, id); }); }
    Hap.fire('tick');
    renderSwap();
  }
  function doReady() {
    if (!swapEditable()) return;
    var a = { t: 'ready' };
    if (swapPrev) a.swap = { hand: swapPrev.hand, up: swapPrev.up };
    opt = { kind: 'ready', seq: cur.view.seq, after: snapCount };
    Hap.fire('tap');
    swapSel = null;
    renderSwap();
    if (!session.act(a)) { opt = null; renderSwap(); }
  }
  /* „Bereit“ zurücknehmen: geht, bis die Runde läuft. Der Tausch ist dann wieder offen. */
  function doUnready() {
    if (!cur || cur.stage !== 'game' || !cur.view || cur.view.phase !== 'swap' || !myPlayer().ready || opt) return;
    opt = { kind: 'unready', seq: cur.view.seq, after: snapCount };
    renderSwap();
    if (!session.act({ t: 'unready' })) { opt = null; renderSwap(); }
  }
  function readyButton() {
    if (cur && cur.stage === 'game' && cur.view && cur.view.phase === 'swap' && myPlayer().ready) doUnready(); else doReady();
  }

  /* ---------- Spieltisch: Anzeigezustand ---------- */

  function display() {
    var v = cur.view, me = v.you, p = v.players[me], hide = {};
    var pile = ov ? ov.pile : v.pile;
    if (ov && ov.holdSeat === me) ov.pile.forEach(function (c) { hide[c] = 1; });
    if (ov && ov.hide) ov.hide.forEach(function (c) { hide[c] = 1; });
    var o = opt && opt.kind !== 'ready' && opt.kind !== 'unready' && opt.seq === v.seq ? opt : null;
    if (o && o.kind === 'play') {
      pile = pile.concat(o.cards);
      o.cards.forEach(function (c) { hide[c] = 1; });
    }
    return {
      v: v, me: me, p: p, pile: pile, opt: o,
      stock: ov && ov.stock != null ? ov.stock : v.stock,
      hand: sortCards(p.hand.filter(function (c) { return !hide[c]; })),
      up: p.up.map(function (c) { return c && !hide[c] ? c : null; }),
      turn: held ? held.turn : v.turn,
      my: v.phase === 'play' && !held && v.turn === me && v.my && !o ? v.my : null
    };
  }
  var STATES = ['ok', 'no', 'sel', 'match'];
  function cardState(d, id) {
    if (sel.indexOf(id) >= 0) return 'sel';
    if (d.my.playable.indexOf(id) < 0) return help ? 'no' : 'ok';   // ohne Spielhilfe sehen alle Karten gleich aus
    if (d.my.zone === 'hand' && sel.length && E.rank(sel[0]) === E.rank(id)) return 'match';   // mehrere gleiche nur aus der Hand
    return 'ok';
  }
  function setState(node, st) {
    for (var i = 0; i < STATES.length; i++) node.classList.toggle(STATES[i], STATES[i] === st);
  }
  /* Zustand → Feder der Karte (DESIGN.md 3): spielbar hebt sich, gleicher Wert etwas mehr, gewählt am höchsten und
   * etwas größer. Werte: [Anteil der Kartenhöhe, Skala]. Hand und eigene Auslage haben eigene Höhen.
   * Gedrückt (press) hebt sofort ein Stück mehr an, langes Drücken (long) ganz. */
  var LIFT_HAND = { ok: [-.10, 1], match: [-.14, 1], sel: [-.21, 1.06] };
  var LIFT_TABLE = { ok: [-.05, 1], match: [-.08, 1], sel: [-.14, 1.04] };
  /* Wischbares Blatt (über 12 Karten): Es schneidet oben ab (overflow) – dort heben die Karten etwas weniger und
   * federn mit weniger Überschwingen, damit Goldrand und Ecken ganz zu sehen bleiben. */
  var LIFT_SCROLL = { ok: [-.08, 1], match: [-.12, 1], sel: [-.15, 1.04] }, SPRING_SCROLL = [600, 34];
  var handScrolls = false;
  function liftCard(node, st, h, tbl, now) {
    if (!node) return;
    node._st = st; node._h = h; node._tbl = tbl;
    var narrow = tbl === LIFT_HAND && handScrolls;
    var L = (narrow ? LIFT_SCROLL : tbl || LIFT_HAND)[st] || [0, 1], y = L[0] * h, sc = L[1], gx = node._gx || 0;
    if (node._long) { y = Math.min(y, (narrow ? -.17 : -.21) * h); sc = narrow ? 1.06 : 1.12; }
    else if (node._press) { y -= (narrow ? .02 : .06) * h; sc *= narrow ? 1.015 : 1.04; }
    /* Fingerlupe (DESIGN.md 3): Die Karte unter dem Finger hebt sich um 12 % und wächst um 8 %, Nachbarn nach Gauß */
    var mag = node._mag || 0;
    if (mag) { y = Math.round((y - .12 * h * mag) * 10) / 10; sc = Math.round(sc * (1 + .08 * mag) * 1000) / 1000; }
    var b = J.body(node);
    if (now) { J.set(b, { x: gx, y: y, s: sc }); return; }
    if (b.t.y === y && b.t.s === sc && b.t.x === gx) return;
    J.to(b, { x: gx, y: y, s: sc }, node._magOn ? 'snap' : narrow ? SPRING_SCROLL : 'lift');
  }
  function pressLift(node, on, long) {
    if (!node || node._st == null) return;
    node._press = !!on;
    node._long = !!(on && long);
    liftCard(node, node._st, node._h, node._tbl);
  }
  /* Was jetzt passt – nur zur Anzeige. Ob eine Karte wirklich geht, sagt allein die Engine (view.my.playable).
   * Die Sonderkarten 2, 7, 10 und Joker gehen immer – sie werden immer alle genannt. */
  var ALWAYS = 'immer: 2 · 7 · 10 · Joker';
  /* [Hauptzeile, kleine Zeile darunter] */
  function reqText(req) {
    switch (req.k) {
      case 'min': return [req.rank >= 14 ? 'Ass' : rankName(req.rank) + ' oder höher', ALWAYS];
      case 'seven': return ['Unter 7 (3 bis 6)', ALWAYS];
      case 'jokerB': return ['Schwarzer Joker', 'aufnehmen oder mit Rot kontern'];
      case 'jokerR': return ['Roter Joker', 'du musst aufnehmen'];
      default: return ['Beliebige Karte', ''];
    }
  }
  function nameOf(v, seat) { return v.players[seat] ? shownName(v.players[seat].name) : '?'; }
  function cardsLeft(p) { return p.n + p.up.filter(Boolean).length + p.down.filter(Boolean).length; }
  function countText(n) { return n === 1 ? '1 Karte' : n + ' Karten'; }

  /* ---------- Spieltisch: Rendern ---------- */

  function renderGame() {
    var d = display(), plate = cur.code || '';
    if ($('gCode').textContent !== plate) $('gCode').textContent = plate;
    $('gCode').setAttribute('data-act', soloOnly ? 'menu' : 'share');
    renderTop(d);
    renderOpps(d);
    renderCenter(d);
    renderMineWith(d);
    renderWon(d);
    renderOver(d);
    setTension(karmaTension(d), $('game'));
  }
  function renderMine() { renderMineWith(display()); }
  function renderMineWith(d) {
    var done = d.p.place > 0;
    $('mine').classList.toggle('done', done);
    if (done) renderDone(d);
    renderMyTable(d);
    renderHand(d);
    renderActions(d);
    renderGhost(d);
    $('center').classList.toggle('can', !!(d.my && sel.length));
  }
  /* Vorschau (DESIGN.md 3): Es gibt genau ein Ziel (den Stapel) – die gewählte Karte liegt dort schon als
   * Geisterkopie (35 %), genau an der Stelle, an der sie landen wird. Ohne data-card: zählt nicht zum Stapel. */
  var ghost = null;
  function renderGhost(d) {
    var box = $('pile'), id = d.my && sel.length && !d.opt && d.v.phase === 'play' ? sel[sel.length - 1] : null;
    if (ghost && (!id || ghost._id !== id || ghost.parentNode !== box)) { drop(ghost); ghost = null; }
    box.classList.toggle('ghosted', !!id);
    if (!id) return;
    var pile = d.pile.concat(sel), sp = pileSpot(pile, pile.length - 1);
    if (!ghost) {
      ghost = cardFace(id, 'ghost');
      ghost.removeAttribute('data-card');
      ghost.setAttribute('aria-hidden', 'true');
      ghost._id = id;
    }
    var tf = 'translate(' + sp.x + '%,' + sp.y + '%) rotate(' + sp.r + 'deg)';
    if (ghost.style.transform !== tf) ghost.style.transform = tf;
    if (box.lastChild !== ghost) box.appendChild(ghost);
  }
  /* Du hast keine Karten mehr und schaust zu. */
  function renderDone(d) {
    var running = d.v.phase === 'play';
    $('doneTitle').textContent = 'Du bist fertig – Platz ' + d.p.place;
    $('doneText').textContent = !running ? '' : cur.isHost
      ? 'Du schaust jetzt zu, bis die Runde zu Ende ist – oder startest gleich eine neue.'
      : 'Du schaust jetzt zu, bis die Runde zu Ende ist. Der Host kann auch gleich eine neue starten.';
    $('btnDoneRematch').hidden = !running;
  }
  function renderTop(d) {
    var v = d.v, t = $('turn'), x = $('turnText');
    if (v.phase === 'over') { t.className = 'tbar'; x.textContent = 'Runde beendet'; }
    else if (d.turn === d.me && meAway()) { t.className = 'tbar'; x.textContent = 'Bot spielt für dich'; }   // abwesend: kein Gold, der Knopf unten sagt, wie es zurückgeht
    else if (d.turn === d.me) { t.className = 'tbar me'; x.textContent = 'Du bist dran'; }
    else { t.className = 'tbar'; x.textContent = nameOf(v, d.turn) + ' ist dran'; }
    tickClock();
  }
  /* Abwesend (net.js p.idle): Nach zwei eigenen Zügen in Folge mit Zeitablauf spielt ein Bot für mich. Ein Tipp auf
   * „Du warst weg“ (oder jede eigene Spielaktion) beendet das. Nach dem Tipp 3 s Ruhe, bis der Host es bestätigt hat. */
  var awayOff = 0;
  function meAway() {
    var info = cur && cur.lobby && cur.lobby.players[cur.seat];
    return !!(info && info.idle && !info.left && Date.now() - awayOff > 3000);
  }
  function awayTap() {
    if (!meAway()) return;
    awayOff = Date.now();
    Hap.fire('tap');
    Snd.play('tick');
    try { session.act({ t: 'idle', on: false }); } catch (e) { /* nichts */ }
    renderAll();
  }

  /* ---------- Zeitlimit: Anzeige ---------- */

  /* Die Uhr führt der Host; session.clock() gibt das Ende auf der eigenen Uhr. Viermal pro Sekunde nachgeführt. */
  function tickClock() {
    if (tableOf(cur)) { tableOf(cur).tick(); return; }
    var v = cur && cur.stage === 'game' ? cur.view : null, c = v && session.clock ? session.clock() : null;
    var left = c ? c.end - Date.now() : 0, secs = Math.max(0, Math.ceil(left / 1000));
    var turn = !!c && c.kind === 'turn' && v.phase === 'play';
    var t = $('turn'), sec = $('turnSec'), bar = $('turnBar');
    sec.hidden = bar.hidden = !turn;
    if (turn) {
      if (sec.textContent !== String(secs)) sec.textContent = String(secs);
      bar.style.transform = 'scaleX(' + Math.max(0, Math.min(1, left / c.total)).toFixed(3) + ')';
    }
    t.classList.toggle('low', turn && secs <= 10);
    if (turn && v.turn === v.you && secs >= 1 && secs <= 5 && tickSec !== v.seq + ':' + secs) { tickSec = v.seq + ':' + secs; Snd.play('tick'); if (Snd.tick()) Hap.fire('tick'); }
    var txt = '', go = false;
    if (c && v.phase === 'swap') {
      go = c.kind === 'start';
      txt = go ? 'Alle bereit – los geht’s in ' + Math.max(1, secs) + ' …'
        : c.kind === 'swap' ? 'Noch ' + secs + (secs === 1 ? ' Sekunde' : ' Sekunden') + ' zum Tauschen' : '';
    }
    var sw = $('swClock');
    if (sw.textContent !== txt) sw.textContent = txt;
    sw.className = 'sw-clock' + (go ? ' go' : c && c.kind === 'swap' && secs <= 10 ? ' low' : '');
  }
  var tickSec = '';
  setInterval(tickClock, 250);
  function oppPanel(d, seat) {
    var v = d.v, p = v.players[seat], info = cur.lobby && cur.lobby.players[seat] || {};
    var box = el('div', 'opp');
    box.setAttribute('data-seat', seat);
    if (v.phase === 'play' && d.turn === seat) box.classList.add('turn');
    var head = el('div', 'opp-head');
    head.appendChild(el('span', 'opp-name', shownName(p.name)));
    box.appendChild(head);
    if (p.place) {
      /* fertig: bleibt am Tisch sitzen, mit Platz, und wird übersprungen */
      box.classList.add('done');
      if (p.place === 1) box.classList.add('first');
      var dn = el('div', 'opp-done');
      dn.appendChild(el('small', null, 'fertig'));
      dn.appendChild(el('b', null, 'Platz ' + p.place));
      box.appendChild(dn);
      box.setAttribute('aria-label', shownName(p.name) + ': fertig, Platz ' + p.place);
      return box;
    }
    var off = !p.bot && (info.online === false || !!info.left);
    if (off) box.classList.add('off');
    if (info.idle && !info.left) box.classList.add('idle');
    var n = p.n - (ov && ov.holdSeat === seat ? (ov.holdN != null ? ov.holdN : ov.pile.length) : 0) - (ov && ov.drawSeat === seat ? ov.drawN : 0) - (rollHold[seat] || 0);
    if (n < 0) n = 0;
    var hb = el('span', 'opp-hand' + (n ? '' : ' zero'));
    hb.appendChild(cardBack());
    hb.appendChild(el('span', 'opp-n', String(n)));
    hb.setAttribute('aria-label', n + ' Handkarten');
    head.appendChild(hb);
    var row = el('div', 'opp-row');
    for (var i = 0; i < 3; i++) {
      var slot = el('div', 'slot');
      if (p.down[i]) { var b = cardBack('mini dn'); b.setAttribute('data-down', i); slot.appendChild(b); }
      if (p.up[i]) slot.appendChild(cardFace(p.up[i], 'mini up'));
      row.appendChild(slot);
    }
    box.appendChild(row);
    if (info.left) box.appendChild(el('span', 'opp-tag auto gone', 'hat verlassen – Bot spielt'));
    else if (info.auto) box.appendChild(el('span', 'opp-tag auto', 'Bot spielt'));
    else if (info.idle) box.appendChild(el('span', 'opp-tag auto', 'abwesend – Bot spielt'));
    else if (off) box.appendChild(el('span', 'opp-tag', cur.isHost ? 'offline – tippen' : 'offline'));
    return box;
  }
  /* Wie viele Gegner an jeder Seite sitzen (der Rest oben): bis 5 Gegner je einer, bis 7 je zwei, darüber je drei. */
  /* Querformat am Telefon: breit und flach. Dort sitzen die Gegner in einer Reihe oben; erst ab 7 Gegnern rücken welche an die Seiten. */
  var WIDE_Q = '(orientation: landscape) and (max-height: 520px) and (min-width: 520px)';
  function isWide() { return !!(window.matchMedia && window.matchMedia(WIDE_Q).matches); }
  function sideCount(k) {
    if (isWide()) return k <= 6 ? 0 : k <= 9 ? 1 : 2;
    return k < 3 ? 0 : k <= 5 ? 1 : k <= 7 ? 2 : 3;
  }
  function renderOpps(d) {
    var n = d.v.players.length, k = n - 1, top = $('oppTop'), L = $('oppL'), R = $('oppR'), side = sideCount(k);
    clear(top); clear(L); clear(R);
    $('table').setAttribute('data-k', k);
    for (var i = 0; i < k; i++) {
      var seat = (d.me + 1 + i) % n, box = top;
      /* im Uhrzeigersinn: der nächste Spieler sitzt links unten neben dir, dann links hinauf, oben herum und rechts wieder herunter */
      if (i < side) box = L; else if (i >= k - side) box = R;
      box.appendChild(oppPanel(d, seat));
    }
    /* Viele Mitspieler: im Querformat sind alle deutlich größer – einmal darauf hinweisen. */
    if (k >= 7 && !tipShown && window.innerHeight > window.innerWidth && window.innerWidth < 520) {
      tipShown = true;
      setTimeout(function () { toast(['Tipp: Dreh dein Handy', 'Im Querformat sind alle Mitspieler größer zu sehen']); }, 1200);
    }
  }
  /* Lage einer Karte auf dem Ablagestapel: Versatz in % der Kartengröße und Drehung – fest aus Karte und Platz,
   * also bei allen gleich. Konter: Der rote Joker liegt quer (+12°) über dem schwarzen. */
  function pileSpot(pile, idx) {
    var id = pile[idx];
    if (idx > 0 && E.isRedJoker(id) && E.isBlackJoker(pile[idx - 1])) { var u = pileSpot(pile, idx - 1); return { x: u.x, y: u.y, r: u.r + 12 }; }
    var s = id + ':' + idx, h = 7;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return { x: ((h >>> 5) % 17) - 8, y: ((h >>> 10) % 11) - 5, r: (h % 25) - 12 };
  }
  function renderPile(pile) {
    var box = $('pile'), from = Math.max(0, pile.length - 6), keep = {}, pos = 0;
    for (var i = from; i < pile.length; i++) {
      var id = pile[i], node = pileNodes[id];
      /* Die Lage wird nur beim Hinlegen bestimmt: Bleibt ein Joker allein zurück, während der Rest
       * aufgenommen wird, darf er nicht verrutschen. */
      if (!node) {
        var sp = pileSpot(pile, i);
        node = cardFace(id);
        node._spot = sp;
        node.style.transform = 'translate3d(' + sp.x + '%,' + sp.y + '%,0) rotate(' + sp.r + 'deg)';
        pileNodes[id] = node;
      }
      keep[id] = 1;
      if (box.children[pos] !== node) box.insertBefore(node, box.children[pos] || null);
      pos++;
    }
    for (var k in pileNodes) if (!keep[k]) { drop(pileNodes[k]); delete pileNodes[k]; }
    box.classList.toggle('empty', !pile.length);
    pileShown = pile;
    syncPileCount();
  }
  /* Zähler am Stapel: Karten im Flug zählen erst, wenn sie liegen */
  var pileShown = [];
  function syncPileCount() {
    var n = 0;
    for (var i = 0; i < pileShown.length; i++) if (!inAir[pileShown[i]]) n++;
    var t = n > 1 ? String(n) : '', pc = $('pileCount');
    if (pc.textContent !== t) pc.textContent = t;
  }
  function renderStock(n) {
    var box = $('stock'), cards = $('stockCards'), want = n <= 0 ? 0 : n === 1 ? 1 : n <= 6 ? 2 : 3;
    while (cards.children.length > want) cards.removeChild(cards.lastChild);
    while (cards.children.length < want) cards.appendChild(cardBack());
    box.classList.toggle('empty', n <= 0);
    $('stockCount').textContent = n > 0 ? String(n) : '';
    box.setAttribute('aria-label', n > 0 ? 'Nachziehstapel: ' + countText(n) : 'Nachziehstapel leer');
  }
  function renderCenter(d) {
    var v = d.v, chip = $('req'), ring = $('ring'), n = v.players.length;
    var req = ov && ov.req ? ov.req : held && held.req ? held.req : v.req;   // während einer Animation gilt noch die alte Anforderung
    renderPile(d.pile);
    renderStock(d.stock);
    var ended = v.phase === 'over' && !ov;
    var rq = ended ? ['Runde beendet', ''] : reqText(req), rkey = rq.join('|');
    if (chip.getAttribute('data-t') !== rkey) {
      chip.setAttribute('data-t', rkey);
      clear(chip);
      chip.appendChild(el('b', null, rq[0]));
      if (rq[1]) chip.appendChild(el('small', null, rq[1]));
    }
    chip.className = 'chip' + (ended ? '' : req.k === 'jokerR' ? ' warn' : req.k === 'jokerB' ? ' dark' : '') + (!help && !ended ? ' off' : '');
    setRing(ringHold != null ? ringHold : v.dir, false);
    ring.classList.toggle('none', n < 3);
    var info = $('tinfo'), again = v.phase === 'play' && !!v.ev && v.ev.repeat >= 2, parts = [];
    if (again) parts.push('Die Stellung wiederholt sich');
    else {
      /* Die Richtung zeigt der Ring; in Worten nur kurz nach Rundenbeginn und nach einem Richtungswechsel */
      if (n > 2 && Date.now() < dirUntil) parts.push(v.dir === 1 ? '\u21bb\ufe0e im Uhrzeigersinn' : '\u21ba\ufe0e gegen den Uhrzeigersinn');
      var burned = ov && ov.burned != null ? ov.burned : v.burned;
      if (burned) parts.push(burned + ' aus dem Spiel');
    }
    info.textContent = parts.join(' · ');
    info.classList.toggle('rep', again);
  }
  var dirUntil = 0, dirTimer = 0;
  function noteDir() {
    dirUntil = Date.now() + 3200;
    clearTimeout(dirTimer);
    /* Läuft inzwischen ein anderes Spiel (Durak), gehört der Tisch nicht mehr KARMA */
    dirTimer = setTimeout(function () { if (cur && cur.stage === 'game' && cur.view && !ov && !tableOf(cur)) renderCenter(display()); }, 3300);
  }
  function renderMyTable(d) {
    var box = $('myTable'), zone = d.my ? d.my.zone : null, i;
    if (box.children.length !== 3) {
      clear(box);
      for (i = 0; i < 3; i++) box.appendChild(el('div', 'slot'));
    }
    /* Knoten bleiben erhalten, damit eine gerade berührte Karte nicht unter dem Finger ersetzt wird */
    for (i = 0; i < 3; i++) {
      var slot = box.children[i], dn = slot.querySelector('.dn'), up = slot.querySelector('.up'), want = d.up[i];
      if (d.p.down[i]) {
        if (!dn) {
          dn = cardBack('dn');
          dn.setAttribute('data-down', i);
          slot.insertBefore(dn, slot.firstChild);
        }
        dn.classList.toggle('flip-ok', zone === 'down' && d.my.canFlip);
        dn.classList.toggle('pend', !!(d.opt && d.opt.kind === 'flip' && d.opt.slot === i));
      } else if (dn) drop(dn);
      if (up && up.getAttribute('data-card') !== want) { drop(up); up = null; }
      if (want) {
        var fresh = !up;
        if (!up) { up = cardFace(want, 'up'); slot.appendChild(up); }
        var ust = zone === 'up' ? cardState(d, want) : '';
        setState(up, ust);
        liftCard(up, ust, up.offsetHeight || cardW() * 1.12, LIFT_TABLE, fresh);
      }
    }
  }
  function cardW() {
    if (!cwCache) cwCache = $('cwProbe').offsetWidth || 56;
    return cwCache;
  }
  /* Ziel jeder Handkarte {x, y, r} relativ zum Blatt (für Flüge an den richtigen Platz) */
  var handTf = {};
  /* gap: Stelle, an der sich das Blatt geändert hat – von dort läuft die Welle nach außen (15 ms je Karte) */
  function handGeom(n) {
    var cw = cardW(), avail = $('handScroll').clientWidth - 16, step = 0;
    if (n > 1) step = Math.max(14, Math.min(cw + 6, (avail - cw) / (Math.min(n, 12) - 1)));
    var total = n ? cw + step * (n - 1) : 0;
    return { cw: cw, avail: avail, step: step, total: total, scrolls: total > avail + 1 };
  }
  function layoutHand(gap) {
    var sc = $('handScroll'), box = $('hand'), n = handOrder.length, G = handGeom(n), cw = G.cw, avail = G.avail, step = G.step, total = G.total;
    handStep = step;
    box.style.width = Math.ceil(total) + 'px';
    sc.classList.toggle('scrolls', G.scrolls);
    if (handScrolls !== G.scrolls) {
      handScrolls = G.scrolls;
      handOrder.forEach(function (id) { var c = handNodes[id] && handNodes[id]._card; if (c && c._st != null) liftCard(c, c._st, c._h, c._tbl); });
    }
    /* Passt das Blatt auf den Bildschirm, liegt es leicht aufgefächert: außen schräger und etwas tiefer. */
    var fan = n > 1 && total <= avail + 1 ? Math.min(2.6 * (n - 1), 13) : 0, nodes = [], tfs = [];
    handTf = {};
    for (var i = 0; i < n; i++) {
      var t = n > 1 ? i / (n - 1) - 0.5 : 0;
      var tf = { x: Math.round(i * step * 10) / 10, y: Math.round(fan * t * t * cw * 0.085) / 10, r: fan ? Math.round(fan * t * 100) / 100 : 0 };
      handTf[handOrder[i]] = tf;
      nodes.push(handNodes[handOrder[i]]);
      tfs.push(tf);
    }
    J.reflow(nodes, tfs, gap);
    var info = $('handInfo');
    info.hidden = n <= 12;
    if (n > 12) info.textContent = n + ' Karten \u2190 wischen \u2192';
  }
  /* Blättert man durch ein großes Blatt, tickt es bei jeder Karte, die vorbeizieht. */
  var handStep = 0, handIdx = -1;
  $('handScroll').addEventListener('scroll', function () {
    if (!handStep || !this.classList.contains('scrolls')) return;
    var i = Math.round(this.scrollLeft / handStep);
    if (i !== handIdx) { if (handIdx >= 0) Hap.fire('tick'); handIdx = i; }
  }, { passive: true });
  /* Atmen (DESIGN.md 3): nur spielbare Karten im eigenen Zug; bei mehr als 6 nur jede zweite, höchstens 3.
   * Ohne Spielhilfe sehen alle Karten gleich aus – dann atmen Karten unabhängig davon, ob sie passen (sonst
   * verriete das Atmen, was die Spielhilfe verbergen soll). */
  function breathers(d, ids, inHand) {
    var o = {};
    if (!inHand) return o;
    var pl = ids.filter(function (id) { return (!help || d.my.playable.indexOf(id) >= 0) && sel.indexOf(id) < 0; });
    if (!help && pl.length > 3) {
      var spread = [];
      for (var q = 0; q < 3; q++) spread.push(pl[Math.floor((q + 0.5) * pl.length / 3)]);
      pl = spread;
    }
    if (pl.length > 6) pl = pl.filter(function (x, i) { return i % 2 === 0; }).slice(0, 3);
    pl.forEach(function (id) { o[id] = 1; });
    return o;
  }
  /* Karten, die gerade an ihren Platz in der Hand fliegen: bis zur Landung unsichtbar */
  var incoming = {};
  function renderHand(d) {
    var box = $('hand'), ids = d.hand, keep = {}, fresh = [], inHand = !!(d.my && d.my.zone === 'hand');
    var first = !box.firstChild && !handOrder.length;   // erster Aufbau: sofort sichtbar, ohne Einblenden
    var old = handOrder, gap = -1, h = cardW() * 1.4, br = breathers(d, ids, inHand), g;
    for (g = 0; g < Math.max(old.length, ids.length); g++) if (old[g] !== ids[g]) { gap = g; break; }
    handScrolls = handGeom(ids.length).scrolls;
    /* Gleiche Werte gewählt: Die Gruppe rückt zur gemeinsamen Mitte zusammen (DESIGN.md 3) */
    var gat = {}, si = [];
    if (inHand && sel.length > 1) {
      sel.forEach(function (id) { var k = ids.indexOf(id); if (k >= 0) si.push(k); });
      var mid = si.reduce(function (a, k) { return a + k; }, 0) / (si.length || 1);
      si.forEach(function (k) { gat[ids[k]] = Math.round((mid - k) * handStep * 0.3 * 10) / 10; });
    }
    ids.forEach(function (id, i) {
      var hc = handNodes[id];
      if (!hc) {
        hc = el('div', 'hc');
        hc.setAttribute('data-id', id);
        var bob = el('div', 'bob'), c = cardFace(id);
        bob.appendChild(c);
        hc.appendChild(bob);
        hc._card = c;
        handNodes[id] = hc;
        fresh.push(hc);
      }
      keep[id] = 1;
      var st = inHand ? cardState(d, id) : '';
      setState(hc, st);
      hc.classList.toggle('br', !!br[id]);
      hc.classList.toggle('incoming', !!incoming[id]);
      if (hc._i !== i) { hc._i = i; hc.style.zIndex = String(i + 1); hc.style.setProperty('--i', String(i)); }
      hc._card._gx = gat[id] || 0;
      liftCard(hc._card, st, h, LIFT_HAND, fresh.indexOf(hc) >= 0);
    });
    for (var k in handNodes) if (!keep[k]) { drop(handNodes[k]); delete handNodes[k]; delete incoming[k]; }
    handOrder = ids;
    fresh.forEach(function (n) { box.appendChild(n); });
    layoutHand(gap);
    /* Neu in der Hand (ohne Flug): von unten einfedern */
    if (fresh.length && !first) {
      fresh.forEach(function (n, j) {
        if (incoming[n.getAttribute('data-id')]) return;
        var cb = J.body(n._card), ty = cb.t.y;
        J.set(cb, { y: ty + h * 0.4, o: 0 });
        J.later(j * 25, function () { J.to(cb, { y: ty, o: 1 }, 'snap'); });
      });
    }
  }
  function renderActions(d) {
    var v = d.v, bP = $('btnPickup'), bL = $('btnPlay'), hint = $('actHint'), bB = $('btnBack');
    /* Abwesend: Die Leiste gehört dem Knopf „Du warst weg“ – Karten wählen und legen geht trotzdem (beendet es auch) */
    var away = v.phase === 'play' && !d.p.place && !d.opt && meAway();
    bB.hidden = !away;
    if (away) { bP.hidden = bL.hidden = hint.hidden = true; return; }
    var text = '', showP = false, showL = false, pulse = false, strong = false, counter = false, quiet = false;
    var top = v.pile.length ? v.pile[v.pile.length - 1] : null;
    /* Liegen nur Joker auf dem Stapel, gibt es nichts aufzunehmen: Der Joker wird bloß abgeräumt. */
    var bare = v.pile.length > 0 && v.pile.every(E.isJoker);
    if (v.phase !== 'play' || d.opt || d.p.place || (ov && ov.holdSeat === d.me)) text = '';   // auch solange die aufgedeckte Karte noch gezeigt wird
    else if (!d.my) {
      /* Wer aufgenommen hat und ausspielt, sagen schon Meldung bzw. „Nimmt!“ und die Kopfleiste – hier nur warten */
      if (d.turn !== d.me) text = 'Warte auf ' + nameOf(v, d.turn) + ' …';
    } else if (d.my.zone === 'down') {
      showP = d.my.canPickup;
      pulse = d.my.forced;
      quiet = showP && isVoluntary(d);   // statt aufzudecken freiwillig aufnehmen: geht, steht aber im Hintergrund
      if (d.my.forced) text = bare ? 'Roter Joker: du musst ihn abräumen' : 'Roter Joker: du musst aufnehmen';
      else if (showP && !quiet) text = (bare ? 'Abräumen' : 'Aufnehmen') + ' – oder eine verdeckte Karte antippen';
      else if (v.freePlay) { text = 'Du spielst aus – decke eine verdeckte Karte auf'; strong = true; }
      else text = 'Tippe eine verdeckte Karte an';
    } else {
      var lastUp = d.my.zone === 'up' && d.up.filter(Boolean).length === 1;
      showL = d.my.playable.length > 0;
      showP = d.my.canPickup;
      /* Aufnehmen geht immer, solange etwas liegt. Dringend ist es nur, wenn nichts anderes geht (forced).
       * Schwarzer Joker oben und der rote ist spielbar: Aufnehmen und Kontern stehen gleichwertig nebeneinander.
       * Sonst ist es ein freiwilliger, taktischer Zug – klein und mit Rückfrage. */
      counter = showL && showP && E.isBlackJoker(top);
      quiet = showL && showP && !counter;
      pulse = d.my.forced;
      if (d.my.forced && help && E.isJoker(top) && !bare && !lastUp) text = '';   // das sagt schon die Anforderung („Roter Joker – du musst aufnehmen“)
      else if (d.my.forced) {
        text = lastUp ? (E.isJoker(top) ? 'Joker – ' : 'Passt nicht – ') + 'die letzte offene Karte kommt mit'
          : !E.isJoker(top) ? 'Keine Karte passt' : bare ? 'Joker: darunter liegt nichts' : 'Joker: du musst aufnehmen';
      } else if (v.freePlay) {
        text = 'Du spielst aus – ' + (d.my.zone === 'up' ? 'eine offene Karte' : 'jede Karte');
        strong = true;
      } else if (!sel.length && tipTurns <= 3) text = d.my.zone === 'up' ? 'Offene Karte wählen oder ziehen' : 'Karte wählen oder ziehen';
    }
    /* Nach dem Aufnehmen steht der Hinweis über die ganze Breite, bis eine Karte gewählt ist. */
    var wide = strong && !sel.length;
    bP.hidden = !showP;
    bP.className = 'btn' + (pulse ? ' pulse' : quiet ? ' sec quiet' : ' sec');
    bP.textContent = bare && !(d.my && d.my.forced && lastUp) ? 'Joker abräumen' : 'Stapel aufnehmen';
    /* „Legen“ erscheint erst, wenn eine Karte gewählt ist (Kontern: sofort) – bis dahin gehört die Leiste dem Hinweis. */
    bL.hidden = !showL || wide || (!sel.length && !counter);
    bL.disabled = !sel.length && !counter;
    bL.textContent = counter ? 'Mit Rot kontern' : sel.length > 1 ? sel.length + ' Karten legen' : 'Legen';
    hint.textContent = text;
    hint.className = 'act-hint' + (strong ? ' strong' : '');
    hint.hidden = counter || (showL && sel.length > 0);
  }
  /* Freiwillig aufnehmen: Es gäbe einen anderen Zug, und kein Joker verlangt das Aufnehmen. */
  function isVoluntary(d) {
    var pile = d.v.pile, top = pile.length ? pile[pile.length - 1] : null;
    return !!(d.my && d.my.canPickup && !d.my.forced && !E.isJoker(top));
  }
  /* Sieger-Hinweis, während die anderen weiterspielen (erscheint nur beim Ereignis selbst). */
  var WON_MIN = 2400, WON_MAX = 7000;
  function showWon(seat) {
    won = { seat: seat, at: Date.now() };
    clearTimeout(wonTimer);
    clearTimeout(wonTurnTimer);
    wonTimer = setTimeout(hideWon, WON_MAX);
    wonTurnTimer = setTimeout(wonCheckTurn, WON_MIN + 50);
  }
  function hideWon() {
    clearTimeout(wonTimer);
    clearTimeout(wonTurnTimer);
    if (!won) return;
    won = null;
    $('won').classList.remove('open');
  }
  /* Der Hinweis liegt über der Tischmitte: Wer selbst am Zug ist, soll nicht lange darunter suchen müssen. */
  function wonBlocksMe() {
    var v = cur && cur.stage === 'game' ? cur.view : null;
    return !!(won && v && v.phase === 'play' && v.turn === v.you && Date.now() - won.at >= WON_MIN);
  }
  function wonCheckTurn() { if (wonBlocksMe()) hideWon(); }
  function renderWon(d) {
    var v = d.v, box = $('won');
    if (!won || v.phase !== 'play' || v.winner !== won.seat || wonBlocksMe()) { hideWon(); box.classList.remove('open'); return; }
    var mine = won.seat === d.me;
    $('wonTitle').textContent = mine ? 'Du hast gewonnen!' : nameOf(v, won.seat) + ' hat gewonnen!';
    $('wonText').textContent = (mine ? 'Platz 1! Die anderen spielen noch um die weiteren Plätze.' : 'Platz 1 ist vergeben – ihr spielt um die weiteren Plätze.') +
      (cur.isHost ? '' : ' Der Host kann jetzt eine neue Runde starten.');
    $('btnWonClose').textContent = mine ? 'Zuschauen' : 'Weiterspielen';
    box.classList.add('open');
  }
  var scratchSeq = -1;   // Stand, in dem die Runde eben zu Ende ging: dort wird der neue Strich geritzt
  /* Verzögerung (ms) des Ritzens; zeichnet die Endkarte zwischendurch neu, läuft es an derselben Stelle weiter */
  function scratchDelay(v) {
    var el2 = Date.now() - overAt;
    return scratchSeq === v.seq && el2 < 1450 ? 1150 - el2 : null;
  }
  function renderOver(d) {
    var v = d.v, o = $('over'), me = d.me;
    if (v.phase !== 'over') { clearTimeout(overTimer); o.classList.remove('open', 'shown'); return; }
    var firstOpen = !o.classList.contains('open');
    if (firstOpen) {
      overAt = Date.now();
      if (Emo) Emo.cover();          // Vorschläge und Fächer weichen der Endkarte
      /* Wenn die Karte steht: drei Reaktionen für den Sieger (Klatschen, Feuer, Prost) – habe ich gewonnen, über mir */
      if (!v.deadlock && v.winner != null) emoSuggest(v.winner === me ? [2, 5, 1] : [1, 2, 5], v.winner === me ? -1 : v.winner, 1700);
      /* Sicherheitsnetz, falls die Einblend-Animation nicht läuft: danach steht die Rangliste fest da. */
      clearTimeout(overTimer);
      overTimer = setTimeout(function () { o.classList.add('shown'); }, 1000);
    }
    var title, note = '', gave = typeof v.gaveUp === 'number' ? v.gaveUp : -1;
    if (v.deadlock) {
      title = v.winner == null ? 'Unentschieden' : 'Runde festgefahren';
      note = 'Die Runde hat sich festgefahren – es gibt keinen Zug mehr, der das Spiel voranbringt.';
    } else if (v.winner == null) title = 'Runde beendet';
    else title = v.winner === me ? 'Du hast gewonnen!' : nameOf(v, v.winner) + ' gewinnt!';
    if (gave >= 0) note = gave === me ? 'Du hast aufgegeben.' : nameOf(v, gave) + ' hat aufgegeben.';
    $('overTitle').textContent = title;
    $('overNote').textContent = note;
    $('overNote').hidden = !note;
    $('overStar').style.display = v.deadlock ? 'none' : '';
    var list = $('overList');
    clear(list);
    /* Plätze in einer eigenen Spalte – quer stehen sie links, die Strichliste rechts daneben */
    var ranks = el('div', 'over-ranks');
    list.appendChild(ranks);
    /* sub: zweite Zeile unter dem Namen (nur beim Verlierer) */
    var rowK = 0;
    function row(place, seat, tag, cls, sub) {
      var r = el('div', 'rank' + (cls ? ' ' + cls : '') + (seat === me ? ' me' : '') + (firstOpen ? ' drop-in' : ''));
      if (firstOpen) r.style.setProperty('--k', String(rowK++));
      r.appendChild(el('b', null, place));
      r.appendChild(el('span', 'rank-name', seat === me ? 'Du' : nameOf(v, seat)));
      r.appendChild(el('span', 'rank-tag', tag));
      if (sub) r.appendChild(el('span', 'rank-sub', sub));
      ranks.appendChild(r);
    }
    /* Plätze in der Reihenfolge, in der die Spieler fertig wurden. Wer übrig bleibt, hat verloren. */
    v.finished.forEach(function (seat, i) {
      /* Nach einer Aufgabe hat der Gegner seinen Platz bekommen, ohne die Karten los zu sein. */
      var byGiveUp = gave >= 0 && i === v.finished.length - 1;
      row((i + 1) + '.', seat, i === 0 ? (byGiveUp ? 'Sieger durch Aufgabe' : 'Sieger') : byGiveUp ? 'durch Aufgabe' : '', i === 0 ? 'first' : '');
    });
    v.players.forEach(function (p, seat) {
      if (p.place) return;
      var left = 'noch ' + countText(cardsLeft(p));
      if (v.deadlock) { row('–', seat, 'unentschieden · ' + left, 'draw'); return; }
      /* Wer die Partie verlassen hat, ist in der nächsten Runde nicht mehr dabei. */
      var info = cur.lobby && cur.lobby.players[seat], stays = !(info && info.left);
      var sub = !stays ? 'Verlierer' : seat === me ? 'Verlierer · du fängst an' : 'Verlierer · fängt an';
      row((v.finished.length + 1) + '.', seat, seat === gave ? 'hat aufgegeben' : left, 'last', sub);
    });
    /* Die Wand: ein Strich für jede gewonnene Runde in diesem Raum. */
    {
      /* Überschrift nur als Zeichen (ein Fünferbündel) – die Striche neben den Namen erklären sich selbst; leer bleibt leer */
      var wall = el('div', 'wall'), wt = el('div', 'wall-title');
      wt.innerHTML = '<svg viewBox="0 0 26 20"' + TALLY_SVG + 'M4.5 3 4 17M9.3 2.5 9 17.5M13.8 3.2 14.2 17M19 2.8 18.6 17.3M1 14.5 24.5 5.5"/></svg>';
      wt.setAttribute('role', 'img');
      wt.setAttribute('aria-label', 'Strichliste: gewonnene Runden in diesem Raum');
      wall.appendChild(wt);
      v.players.forEach(function (p, seat) {
        var r = el('div', 'wall-row' + (seat === v.winner ? ' win' : ''));
        r.appendChild(el('span', null, seat === me ? 'Du' : shownName(p.name)));
        if (winsOf(seat)) r.appendChild(tallyNode(winsOf(seat), seat === v.winner ? scratchDelay(v) : null));
        wall.appendChild(r);
      });
      list.appendChild(wall);
    }
    o.classList.add('open');
  }

  /* ---------- Menü ---------- */

  function renderMenu() {
    var s = cur, list = $('menuList');
    clear(list);
    if (!s || !s.lobby) { closeSheet(); return; }
    var v = s.stage === 'game' ? s.view : null;
    $('menuCode').textContent = s.code || '';
    s.lobby.players.forEach(function (p, i) {
      var row = playerRow(p, i, {
        you: i === s.seat, game: !!v, place: v && v.players[i] ? v.players[i].place : 0,
        lost: !!(v && v.phase === 'over' && v.loser === i)
      });
      if (s.isHost && v && i !== s.seat && !p.bot && !p.left && (p.auto || p.online === false)) {
        var b = el('button', 'btn sec small', p.auto ? 'Bot aus' : 'Bot übernimmt');
        b.setAttribute('data-auto', i);
        b.setAttribute('data-on', p.auto ? '0' : '1');
        row.appendChild(b);
      }
      list.appendChild(row);
    });
    var canNew = !!(v && (v.phase === 'over' || ((!v.game || v.game === 'karma') && v.winner != null)));   // nur KARMA: Revanche schon mit Sieger
    $('btnMenuRematch').hidden = !(s.isHost && canNew);
    $('menuNote').hidden = !(canNew && !s.isHost);
    $('menuNote').textContent = 'Es gibt einen Sieger: Der Host kann jetzt eine neue Runde starten.';
    $('btnMenuGiveUp').hidden = !canGive();
    $('btnMenuGiveUp').disabled = !!giving;
    $('btnMenuLobby').hidden = !(s.isHost && s.stage === 'game');
    $('btnLeave').textContent = s.isHost ? 'Raum schließen' : 'Spiel verlassen';
    renderRoomOpts($('menuOpts'));
    syncDesignPick();
    $('designNote').textContent = cur && cur.isHost ? 'Tisch und Karten gelten für alle im Raum.'
      : 'Design: Tisch ' + TABLE_NAME[design.table] + ', Karten ' + CARDS_NAME[design.cards] + '. Das stellt der Host ein.';
  }
  /* Design-Auswahl des Hosts (Lobby und Menü): Kacheln mit Vorschaubild für Tisch und Karten – nur die Designs
   * des Spiels im Raum, erst die eigenen, dann die allgemeinen. Wechselt das Spiel, werden die Kacheln neu gelegt. */
  function buildDesignPick(box) {
    box.addEventListener('click', pickDesign);
    fillDesignPick(box, gameNow());
  }
  var previewsLoaded = {};
  function fillDesignPick(box, game) {
    var D = GAMES[game].designs;
    clear(box);
    /* Vorschaubilder des Spiels vorladen, damit die Kacheln nicht erst als leere Farbflächen erscheinen */
    if (!previewsLoaded[game]) {
      previewsLoaded[game] = 1;
      D.table.forEach(function (k) { try { new Image().src = 'img/s-t-' + k + '.jpg'; } catch (e) { /* nur Vorladen */ } });
      D.cards.forEach(function (k) { try { new Image().src = 'img/s-c-' + k + '.jpg'; } catch (e) { /* nur Vorladen */ } });
    }
    box.setAttribute('data-game', game);
    [['Tisch', 'data-table', D.table, TABLE_NAME], ['Karten', 'data-cards', D.cards, CARDS_NAME]].forEach(function (g) {
      var row = el('div', 'dz n' + g[2].length);
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', g[0] + '-Design für alle');
      g[2].forEach(function (k) {
        var b = el('button');
        b.setAttribute(g[1], k);
        b.appendChild(el('i'));
        b.appendChild(el('span', null, g[3][k]));
        row.appendChild(b);
      });
      box.appendChild(el('h3', 'set-head', g[0]));
      box.appendChild(row);
    });
  }
  function syncDesignPick() {
    var game = gameNow();
    ['lobbyDesign', 'menuDesign'].forEach(function (id) {
      var box = $(id);
      if (box && box.getAttribute('data-game') !== game) fillDesignPick(box, game);
    });
    var bs = doc.querySelectorAll('.dz button');
    for (var i = 0; i < bs.length; i++) {
      var on = bs[i].getAttribute('data-table') === design.table || bs[i].getAttribute('data-cards') === design.cards;
      bs[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  function pressSeg(id, attr, val) {
    var bs = $(id).children;
    for (var i = 0; i < bs.length; i++) bs[i].setAttribute('aria-pressed', bs[i].getAttribute(attr) === String(val) ? 'true' : 'false');
  }
  function onOff(id, label, on) {
    var b = $(id);
    b.textContent = label + ': ' + (on ? 'an' : 'aus');
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  /* Einstellungen (pro Gerät): Töne, Vibration, Randleuchten, Spielhilfe. */
  function renderSettings() {
    var m = Snd.muted();
    onOff('btnMute', 'Ton', !m);
    [['rngVol', Snd.vol()], ['rngVolTurn', Snd.groupVol('turn')], ['rngVolCards', Snd.groupVol('cards')], ['rngVolFx', Snd.groupVol('fx')]].forEach(function (x) {
      var r = $(x[0]);
      if (!r) return;
      r.disabled = m;
      if (doc.activeElement !== r) r.value = String(Math.round(x[1] * 100));
    });
    pressSeg('segChime', 'data-chime', Snd.chime());
    onOff('btnTick', 'Ticken', Snd.tick());
    pressSeg('segHap', 'data-hap', Hap.level());
    $('hapNote').textContent = !Hap.supported() ? 'Dieses Gerät kann im Browser nicht vibrieren.'
      : Hap.ios() ? 'Am iPhone gibt es im Browser nur einen kurzen Tipp beim Antippen (ab iOS 18). Ob es bei „Du bist dran“ klappt, hängt vom Gerät ab.'
        : 'Vibriert, wenn du dran bist, beim Wählen, Legen und Aufnehmen.';
    onOff('btnGlow', 'Randleuchten', glow);
    onOff('btnHelp', 'Spielhilfe', help);
    onOff('btnHum', 'Spannungston', Snd.hum());
    if (Emo) onOff('btnEmo', 'Reaktionen', Emo.shown());
    if ($('segMotion')) {
      pressSeg('segMotion', 'data-motion', J.calm() ? 'ruhig' : 'voll');
      var sys = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      $('motionNote').textContent = sys ? 'Dein Gerät wünscht weniger Bewegung – deshalb bewegt sich alles ruhig.' : J.calm() ? 'Karten gleiten kurz und gerade, nichts wackelt.' : 'Karten fliegen, federn und neigen sich.';
    }
  }
  /* Neue Runde: sofort, wenn die Runde vorbei ist – mit Rückfrage, solange noch gespielt wird. */
  function askRematch() {
    var v = cur && cur.stage === 'game' ? cur.view : null;
    if (!v || !cur.isHost) return;
    if (v.phase === 'over') { closeSheet(); session.lobby({ op: 'rematch' }); return; }
    if (v.winner == null) return;
    confirmBox('Neue Runde starten?', 'Die laufende Runde wird für alle beendet und es wird neu ausgeteilt.', 'Neue Runde', function () {
      closeSheet();
      session.lobby({ op: 'rematch' });
    });
  }
  /* Aufgeben: nur solange genau zwei Spieler noch Karten haben – auch außerhalb des eigenen Zugs. */
  function canGive() {
    var v = cur && cur.stage === 'game' ? cur.view : null;
    return !!(v && v.phase === 'play' && v.canGiveUp);
  }
  function syncGiveUp() {
    var can = canGive(), b = $('btnGiveUp');
    b.hidden = !can;
    b.disabled = !!giving;
    if (!can && cfTag === 'giveup') closeConfirm();
    /* Die Rückfrage zum freiwilligen Aufnehmen gilt nur für genau diese Stellung. */
    if (cfTag.indexOf('pickup:') === 0) {
      var v = cur && cur.stage === 'game' ? cur.view : null;
      if (!v || v.phase !== 'play' || v.turn !== v.you || cfTag !== 'pickup:' + v.seq) closeConfirm();
    }
  }
  function askGiveUp() {
    if (!canGive() || giving) return;
    var v = cur.view, other = -1, place = v.finished.length + 1;
    v.players.forEach(function (p, i) { if (i !== v.you && !p.place && p.zone) other = i; });
    var text = 'Du wirst Letzter und beginnst die nächste Runde.';
    if (other >= 0) text += ' ' + nameOf(v, other) + (place === 1 ? ' gewinnt.' : ' bekommt Platz ' + place + '.');
    confirmBox('Aufgeben?', text, 'Aufgeben', doGiveUp, true, 'giveup');
  }
  function doGiveUp() {
    closeSheet();
    if (!canGive() || giving) return;
    giving = { after: snapCount };
    var ok = false;
    try { ok = session.act({ t: 'giveup' }); } catch (e) { console.error(e); }
    if (!ok) { giving = null; toast('Aufgeben ist gerade nicht möglich.'); }
    syncGiveUp();
  }
  function askAuto(seat, on) {
    var p = cur && cur.lobby && cur.lobby.players[seat];
    if (!p || !cur.isHost) return;
    if (on) confirmBox('Bot für ' + p.name + '?', 'Ein Bot spielt weiter, bis ' + p.name + ' wieder da ist.', 'Bot an', function () { session.lobby({ op: 'auto', seat: seat, on: true }); });
    else confirmBox('Bot ausschalten?', p.name + ' muss dann wieder selbst spielen.', 'Bot aus', function () { session.lobby({ op: 'auto', seat: seat, on: false }); });
  }
  function askLeave() {
    var s = cur;
    if (!s) return;
    var text = s.isHost ? 'Du bist der Host: Der Raum wird für alle geschlossen.'
      : s.stage === 'game' ? 'Ein Bot spielt deine Karten zu Ende. In die laufende Runde kannst du danach nicht mehr zurück.' : '';
    confirmBox(s.isHost ? 'Raum schließen?' : 'Spiel verlassen?', text, s.isHost ? 'Schließen' : 'Verlassen', function () {
      closeSheet();
      session.leave();
    }, true);
  }

  /* ---------- Snapshots verarbeiten ---------- */

  function onSnap(s) {
    s._n = ++snapCount;
    queue.push(s);
    /* Neuer Spielstand, während noch ein Zug gezeigt wird: schneller zeigen (hurry 2,5); stauen sich mehr als 3
     * Stände, sofort ans Ende springen – Stände warten nie in einer Schlange auf Animationen (DESIGN.md 2.8). */
    /* Während ein Finger auf einer Karte liegt, staut sich die Schlange absichtlich (pump wartet) – dann nur beschleunigen;
     * das Springen ans Ende übernimmt apply(), sobald der Finger loslässt. */
    if (pumping && cur && cur.view && s.view && s.view.seq !== cur.view.seq) {
      /* Schwelle je Tisch (DESIGN.md 13.6): KARMA, Durak, Naurang 3; Tartib meldet queueMax 6 und beschleunigt sanft */
      var qt = tableOf(cur), qm = (qt && qt.queueMax) || 3;
      if (doc.visibilityState === 'hidden' || (queue.length > qm && !drag && !press)) J.finishAll(); else J.hurry(qt && qt.queueMax ? Math.min(4, 1 + 0.6 * queue.length) : 2.5);
    }
    if (!pumpQueued) { pumpQueued = true; Promise.resolve().then(pump); }
    /* Werde ich mit diesem Stand dran, weichen Vorschlags-Chips sofort – nicht erst, wenn die Flüge gezeigt sind */
    if (Emo && myTurnIn(s)) Emo.clearSug();
  }
  /* Bin ich in diesem Stand am Zug? Durak: angreifen oder verteidigen; KARMA: ich bin dran */
  function myTurnIn(s) {
    var v = s && s.stage === 'game' ? s.view : null, m = v && v.my;
    if (!v || v.phase !== 'play') return false;
    if (v.game === 'durak') return !!(m && (m.canAttack || (m.role === 'defender' && v.table.length && !v.taking && v.unbeaten > 0)));
    return v.turn === v.you;
  }
  function pump() {
    pumpQueued = false;
    if (pumping) return;
    pumping = true;
    (function next() {
      if (!queue.length) { pumping = false; return; }
      /* nichts unter dem Finger umbauen: erst das Ziehen (bzw. in der Tauschphase das Antippen) abwarten */
      if (drag || (press && body.getAttribute('data-screen') === 'swap')) { dragDone = next; return; }
      var s = queue.shift(), p = null;
      try { p = apply(s, queue.length >= 2); } catch (e) { console.error(e); p = null; }
      if (p && p.then) p.then(next, function (e) { console.error(e); next(); });
      else next();
    })();
  }
  function resetGame() {
    sel = []; swapSel = null; swapPrev = null; ov = null; lock = false; afterLock = null; optFly = null;
    incoming = {}; swapHide = {}; returning = {}; optWraps = {}; ringHold = null; wordNode = null; rollHold = {}; held = null; inAir = {};
    hideWon();
    J.finishAll();
    J.instant(false);
    /* Effekte weg – laufende Emoji-Reaktionen (und ihr Zielring) dürfen zu Ende laufen; Chips der Endkarte weichen */
    Array.prototype.slice.call($('fx').children).forEach(function (n) { if (!n.classList.contains('emo-f') && !n.classList.contains('emo-ring')) drop(n); });
    if (Emo) Emo.cover();
    $('center').classList.remove('burning', 'drop', 'can');
  }
  function settle() {
    ov = null;
    held = null;
    inAir = {};
    rollHold = {};
    lock = false;
    ringHold = null;
    flushIncoming();
    renderAll();
    $('center').classList.remove('burning');
    J.instant(false);
    var f = afterLock;
    afterLock = null;
    if (f) f();
  }
  function apply(snap, skip) {
    var prev = cur;
    cur = snap;
    J.instant(false);
    syncChrome(snap);
    /* Durak und Naurang haben eigene Tische (durak-ui.js, naurang-ui.js); KARMA bleibt, wie es ist */
    var TB = tableOf(snap);
    if (TB) {
      if (prev && prev.view && prev.view.game !== snap.view.game) resetGame();
      giving = null; opt = null; turnOpen = false;
      TABLES.forEach(function (t) { if (t !== TB) t.leave(); });
      /* erst den Bildschirm zeigen (#durak, #naurang), dann messen und animieren */
      body.setAttribute('data-game', snap.view.game);
      if (body.getAttribute('data-screen') !== 'game') renderAll();
      var dp = TB.apply(snap, prev, skip);
      var side = function () { if (openSheetId === 'sheetMenu') renderMenu(); syncGiveUp(); syncWatch(); };
      side();
      return dp ? dp.then(side) : null;
    }
    TABLES.forEach(function (t) { t.leave(); });
    var v = snap.stage === 'game' && !noTable(snap.view) ? snap.view : null;
    var pv = prev && prev.stage === 'game' && prev.view && prev.code === snap.code ? prev.view : null;
    if (giving) {
      if (!v || v.phase !== 'play' || !v.canGiveUp) giving = null;
      else if (snap._n > giving.after && (snap.isHost || snap.pending === 0)) { giving = null; toast('Aufgeben hat nicht geklappt – bitte nochmal.'); }
    }
    if (!v) { opt = null; turnOpen = false; resetGame(); renderAll(); return null; }
    var had = null, me = v.players[v.you], bounce = null;
    /* „Du bist dran“: einmal je eigenem Zug – nicht nach dem eigenen Aufnehmen oder der eigenen 3, und erst,
     * wenn der Zug davor zu Ende gezeigt ist. Übersprungene Zwischenstände melden nichts. */
    var signal = false;
    if (v.phase === 'play' && v.turn === v.you) { if (!turnOpen && !skip) { turnOpen = true; signal = true; } }
    else turnOpen = false;
    if (opt) {
      var answered = !snap.isHost && snap.pending === 0 && snap._n > opt.after;
      if (opt.kind === 'ready') { if (v.phase !== 'swap' || (me && me.ready) || answered) opt = null; }
      else if (opt.kind === 'unready') { if (v.phase !== 'swap' || (me && !me.ready) || answered) opt = null; }
      else if (v.seq !== opt.seq) { had = opt; opt = null; }
      else if (answered) { if (opt.kind === 'play') bounce = opt.cards; opt = null; toast('Das hat nicht geklappt – bitte nochmal.'); }
    }
    if (!pv || v.seq < pv.seq || (v.phase === 'swap' && pv.phase !== 'swap')) resetGame();
    /* Neue Runde: Die sechs eigenen Karten werden sichtbar ausgeteilt. */
    /* einmal je Runde, auch wenn der erste Stand der Tauschphase übersprungen wurde (Host: mehrere Stände auf einmal) */
    if (v.phase !== 'swap') dealt = false;
    else if (!dealt) { dealt = true; if (doc.visibilityState !== 'hidden' && me && !me.ready) dealNow = true; }
    if (v.phase === 'play' && v.turn === v.you && v.my) sel = sel.filter(function (c) { return v.my.playable.indexOf(c) >= 0; });
    else sel = [];
    /* Jemand hat die laufende Partie verlassen oder ist abwesend (ein Bot spielt für ihn): kurz Bescheid sagen. */
    var idleMsg = null;
    if (pv && prev.lobby && snap.lobby && v.seq >= pv.seq) {
      snap.lobby.players.forEach(function (q, i) {
        var was = prev.lobby.players[i];
        if (q.left && was && !was.left && was.name === q.name) toast(q.name + ' hat verlassen – ein Bot spielt weiter');
        else if (q.idle && was && !was.idle && was.name === q.name && !q.left) idleMsg = i === v.you ? ['Du warst weg', 'Ein Bot spielt für dich, bis du wieder tippst'] : 'Bot spielt für ' + q.name;
      });
    }

    var ev = v.ev, p = null;
    if (pv && ev && ev.seq === v.seq && v.seq > pv.seq && !skip) {
      if (ev.auto) { toast(ev.seat === v.you ? 'Zeit abgelaufen – es wurde für dich gespielt' : 'Zeit abgelaufen: Für ' + nameOf(v, ev.seat) + ' wurde gespielt'); Snd.play('timeout'); if (ev.seat === v.you) Hap.fire('bad'); }
      else if (ev.t === 'start' && ev.forced) { toast('Zeit abgelaufen – die Runde beginnt'); Snd.play('timeout'); }
    }
    if (idleMsg) toast(idleMsg);   // nach der Zeitablauf-Meldung desselben Stands: sie sagt mehr
    if (pv && pv.phase === 'play' && v.phase === 'over' && !skip) { Snd.play(v.loser === v.you ? 'lose' : 'over', 650); scratchSeq = v.seq; }
    var anim = !skip && pv && pv.phase === 'play' && ev && ev.seq === v.seq && v.seq === pv.seq + 1 && pv.turn === ev.seat &&
      doc.visibilityState !== 'hidden' && body.getAttribute('data-screen') === 'game';
    if (anim) {
      held = { turn: pv.turn, req: pv.req };
      try {
        if (ev.t === 'play') p = animPlay(pv, v, had);
        else if (ev.t === 'pickup') p = animPickup(pv, v);
        else if (ev.t === 'flipfail') p = animFlipFail(pv, v);
      } catch (e) { console.error(e); p = null; }
      if (!p) held = null;
    }
    /* Auch nach dem eigenen Aufnehmen oder einer 3 zu zweit bin ich (wieder) am Zug. */
    var myTurnNow = v.phase === 'play' && v.turn === v.you && !!pv && (pv.phase !== 'play' || pv.turn !== v.you || v.seq !== pv.seq);
    if (!p) {
      /* Sprung, übersprungener Stand oder Tab versteckt: laufende Bewegungen sofort ans Ende. In der Tauschphase
       * nicht: Dort laufen nur Austeilen und Tauschen, und die „Bereit“-Stände der Bots kommen gebündelt –
       * sie würden das Austeilen sonst abwürgen. */
      var swapping = v.phase === 'swap' && !!pv && pv.phase === 'swap';
      if (doc.visibilityState === 'hidden' || (!swapping && (skip || !pv || (v.seq !== pv.seq && v.seq !== pv.seq + 1)))) J.finishAll();
      settle();
      if (bounce) bounceBack(bounce);
      if (dealNow) { dealNow = false; if (body.getAttribute('data-screen') === 'swap') animDeal(); }
      if (pv && pv.phase === 'swap' && v.phase === 'play') { noteDir(); renderCenter(display()); }
      /* Beginne ich, sagen es Kopfleiste und Hand-Welle – keine Meldung */
      if (pv && pv.phase === 'swap' && v.phase === 'play' && !skip && v.turn !== v.you) gToast(nameOf(v, v.turn) + ' beginnt');
      /* Aufgeben kommt auch außerhalb des eigenen Zugs: allen kurz sagen, warum die Runde vorbei ist. */
      if (pv && pv.phase === 'play' && v.phase === 'over' && ev && ev.t === 'giveup' && ev.seq === v.seq) {
        gToast(ev.seat === v.you ? 'Du hast aufgegeben' : nameOf(v, ev.seat) + ' hat aufgegeben', false, 2400);
      }
      if (myTurnNow) revealPlayable();
      if (signal) turnSignal();
      return null;
    }
    return p.then(function () { settle(); if (myTurnNow) revealPlayable(); if (signal) turnSignal(); }, function (e) { console.error(e); settle(); });
  }
  /* Wie oft ich schon dran war (je Gerät): Der Hinweis „Karte wählen oder ziehen“ kommt nur in den ersten Zügen. */
  var tipTurns = +(sGet(LS, 'karma.tipTurns') || 0) || 0;

  /* ---------- Geisterhand (DESIGN.md 5.6) ----------
   * Ein halb durchsichtiger Finger zeigt eine Geste vor: setzt auf a auf und gleitet nach b (Ziehen) – ohne b tippt er
   * nur auf a. Zwei Durchläufe à ≈ 1,2 s, dann ist er weg; jede Berührung des Bildschirms nimmt ihn sofort weg.
   * Er ist Schmuck (Juice deco): Solange er zeigt, beschleunigt ein Tipp keine Karte; Pausen über setTimeout. */
  var HAND_SVG = '<svg viewBox="0 0 40 48" aria-hidden="true"><path d="M15 5a3.6 3.6 0 0 1 7.2 0v14.4l1.3-.6a3.3 3.3 0 0 1 4.4 1.7l.2.4 1.1-.4a3.2 3.2 0 0 1 4.1 2l.2.5.6-.2a3 3 0 0 1 3.9 2.8V35c0 6.4-4.7 11.4-10.8 11.4h-4.9c-3.4 0-6.5-1.7-8.4-4.6L6.3 30.4a3.3 3.3 0 0 1 5-4.3L15 29.9z" fill="#FFFDF8" stroke="#2A2420" stroke-width="2.2" stroke-linejoin="round"/></svg>';
  var ghostNow = null;
  function ghostStop() {
    var g = ghostNow;
    if (!g) return;
    ghostNow = null; g.alive = false;
    [g.n, g.c].forEach(function (n) {
      if (!n) return;
      if (n._jb) J.finish(n._jb);
      drop(n);
    });
  }
  /* card (optional): { node: die echte Karte, r: ihr Rechteck } – eine blasse Kopie (35 %, so wie sie gerade zu sehen ist –
   * verdeckte bleiben verdeckt) hebt unter dem Finger
   * ab und reist mit ihm zum Ziel: So ist die Geste unmissverständlich „diese Karte dorthin“. Ruhig-Modus: kein Gleiten –
   * der Finger erscheint still auf a (und dann auf b) und pulsiert zweimal in der Deckkraft. */
  function ghostHand(a, b, runs, card) {
    ghostStop();
    if (!a || doc.visibilityState === 'hidden') return;
    var n = el('div', 'ghand'), TX = 18.6, TY = 1.5, calm = J.reduced();
    n.innerHTML = HAND_SVG;
    var c = null, cb = null, ox = 0, oy = 0;
    if (card && card.node && card.r && card.r.w && b) {
      var fc = card.node.cloneNode(true);
      fc.removeAttribute('id');
      ['ok', 'no', 'sel', 'tgt', 'dim', 'match', 'lifted', 'shake', 'hover', 'pick'].forEach(function (k) { fc.classList.remove(k); });
      fc.style.cssText = '';
      fc.style.setProperty('--w', card.r.w + 'px');
      c = el('div', 'gcard');
      c.style.width = card.r.w + 'px';
      c.style.height = card.r.h + 'px';
      c.appendChild(fc);
      $('fx').appendChild(c);
      cb = J.body(c, { x: card.r.x, y: card.r.y, r: card.r.r || 0, o: 0 }, { fx: true, deco: true });
      ox = card.r.x - a.x; oy = card.r.y - a.y;
    }
    /* card.to (optional): Rechteck des Ziels – die Kopie landet genau darauf (mittig, auf seine Größe verkleinert), der
     * Finger hält sie dabei an derselben Stelle wie am Anfang */
    var to = cb && card.to && card.to.w ? card.to : null, end = null;
    if (to) {
      var k = to.w / card.r.w;
      end = { x: to.x + to.w / 2 - card.r.w / 2, y: to.y + to.h / 2 - card.r.h / 2, s: k, r: to.r || 0,
        fx: to.x + to.w / 2 - (ox + card.r.w / 2) * k, fy: to.y + to.h / 2 - (oy + card.r.h / 2) * k };
    }
    $('fx').appendChild(n);
    var g = { n: n, c: c, alive: true }, bd = J.body(n, null, { fx: true, deco: true }), i = 0;
    ghostNow = g;
    runs = runs || 2;
    function pause(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
    function pulse(p) {
      J.set(bd, { x: p.x - TX, y: p.y - TY, s: 1, o: 0 });
      return J.tween(bd, { o: 0.92 }, { dur: 150 }).then(function () { return g.alive ? pause(260) : null; })
        .then(function () { return g.alive ? J.tween(bd, { o: 0.35 }, { dur: 150 }) : null; })
        .then(function () { return g.alive ? J.tween(bd, { o: 0.92 }, { dur: 150 }) : null; })
        .then(function () { return g.alive ? pause(320) : null; })
        .then(function () { return g.alive ? J.tween(bd, { o: 0 }, { dur: 150 }) : null; });
    }
    (function run() {
      if (!g.alive) return;
      if (i++ >= runs) { if (ghostNow === g) ghostStop(); return; }
      if (calm) {
        pulse(a).then(function () { return g.alive && b ? pulse(b) : null; }).then(function () { return g.alive ? pause(400) : null; }).then(run);
        return;
      }
      J.set(bd, { x: a.x - TX, y: a.y - TY + 22, s: 1.12, o: 0 });
      if (cb) J.set(cb, { x: card.r.x, y: card.r.y, s: 1, r: card.r.r || 0, o: 0 });
      J.tween(bd, { o: 0.92, y: a.y - TY, s: 1 }, { dur: 220, ease: 'outQuad' }).then(function () {
        return g.alive ? J.tween(bd, { s: 0.88 }, { dur: 110, ease: 'outQuad' }) : null;
      }).then(function () {
        if (!g.alive) return null;
        if (!b) return J.tween(bd, { s: 1 }, { dur: 160 }).then(function () { return pause(260); });
        /* Die Kopie hebt unter dem Finger ab (leicht größer, schräg) und gleitet mit ihm, im selben Abstand */
        if (cb) { J.tween(cb, { o: 0.35, s: 1.06, y: card.r.y - 6 }, { dur: 120, ease: 'outQuad' }); }
        return pause(cb ? 90 : 0).then(function () {
          if (!g.alive) return null;
          if (end) {
            J.tween(cb, { x: end.x, y: end.y, s: end.s, r: end.r }, { dur: 560, ease: 'inOutQuad' });
            return J.tween(bd, { x: end.fx - TX, y: end.fy - TY }, { dur: 560, ease: 'inOutQuad' });
          }
          if (cb) J.tween(cb, { x: b.x + ox, y: b.y + oy - 6, r: 6 }, { dur: 560, ease: 'inOutQuad' });
          return J.tween(bd, { x: b.x - TX, y: b.y - TY }, { dur: 560, ease: 'inOutQuad' });
        });
      }).then(function () {
        if (!g.alive) return null;
        if (cb) J.tween(cb, { o: 0, s: end ? end.s : 1 }, { dur: 200 });
        return J.tween(bd, { o: 0, s: 1.08 }, { dur: 200 });
      }).then(function () { return g.alive ? pause(280) : null; }).then(run);
    })();
  }
  doc.addEventListener('pointerdown', ghostStop, true);
  /* KARMA: in den ersten zwei eigenen Zügen (mit Spielhilfe) zeigt die Geisterhand, wie man eine Karte auf den Stapel zieht */
  function ghostKarma() {
    var d = cur && cur.stage === 'game' && cur.view && !tableOf(cur) ? display() : null;
    if (!d || !d.my || sel.length || drag || press || held || !help) return;
    var id = d.my.playable[0], node = id ? myCardNode(id) : null;
    if (!node || !node.isConnected) return;
    var r = rectOf(node), pr = pileBox();
    if (!r.w || !pr.w) return;
    ghostHand({ x: r.x + Math.min(r.w * 0.5, 26), y: r.y + r.h * 0.32 }, { x: pr.x + pr.w / 2, y: pr.y + pr.h / 2 }, 2, { node: node, r: r });
  }
  /* Ton, Vibration und ein kurzes Leuchten am Bildschirmrand – nur beim Spieler, der dran ist. */
  function turnSignal() {
    var v = cur && cur.stage === 'game' ? cur.view : null;
    if (!v || v.phase !== 'play' || v.turn !== v.you) return;
    if (tipTurns <= 3) { tipTurns++; sSet(LS, 'karma.tipTurns', String(tipTurns)); }
    if (tipTurns <= 2 && help) setTimeout(ghostKarma, 900);
    if (Emo) Emo.turn();             // offener Reaktionsfächer klappt zu, Vorschlags-Chips weichen – die Hand ist frei
    Snd.turn();
    Hap.fire('turn');
    if (glow && doc.visibilityState !== 'hidden') flashEdge();
    handWave();
  }
  /* Du bist dran: Welle durch die Hand – jede Karte hebt sich kurz (−8 px), 25 ms Versatz von der Mitte nach außen.
   * Als CSS-Keyframe auf .bob (nicht per Juice): läuft auf dem Compositor, statt die ganze Hand je Bild neu zu malen. */
  var waveTimer = 0;
  function handWave() {
    if (J.reduced() || doc.visibilityState === 'hidden') return;
    var box = $('hand'), n = handOrder.length, mid = (n - 1) / 2, max = 0;
    handOrder.forEach(function (id, i) {
      var hc = handNodes[id], dl = Math.round(Math.abs(i - mid) * 25);
      if (!hc) return;
      if (dl > max) max = dl;
      hc.style.setProperty('--wd', dl + 'ms');
    });
    box.classList.remove('wave');
    void box.offsetWidth;            // Keyframe neu starten
    box.classList.add('wave');
    clearTimeout(waveTimer);
    waveTimer = setTimeout(function () { box.classList.remove('wave'); }, max + 520);
  }
  function flashEdge() {
    var g = $('turnGlow');
    g.classList.remove('go');
    void g.offsetWidth;
    g.classList.add('go');
  }
  function revealPlayable() {
    var sc = $('handScroll'), v = cur && cur.view;
    if (!help || !v || !v.my || v.my.zone !== 'hand' || !sc.classList.contains('scrolls')) return;
    var first = -1;
    for (var i = 0; i < handOrder.length && first < 0; i++) if (v.my.playable.indexOf(handOrder[i]) >= 0) first = i;
    if (first < 0) return;
    var n = handOrder.length, total = $('hand').offsetWidth, x = total * first / n - sc.clientWidth * 0.3;
    x = Math.max(0, Math.min(x, sc.scrollWidth - sc.clientWidth));
    try { sc.scrollTo({ left: x, behavior: 'smooth' }); } catch (e) { sc.scrollLeft = x; }
  }

  /* ---------- Animationen (Juice, DESIGN.md 2.6 und 4.3) ----------
   * Flüge sind Tweens mit Federende und dauern bei allen gleich lang. Töne kommen aus onLand, damit sie auch nach
   * hurry() passen. Jede Funktion gibt eine Promise zurück, die apply() verkettet. Pausen laufen über J.wait – so
   * kürzen hurry() und finishAll() auch sie, und nichts sperrt die Eingabe länger als nötig. */

  var BURN = 950;
  function sameCards(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (b.indexOf(a[i]) < 0) return false;
    return true;
  }
  function oppPanelNode(seat) { return $('table').querySelector('.opp[data-seat="' + seat + '"]'); }
  function myCardNode(id) {
    if (handNodes[id]) return handNodes[id]._card;
    return $('myTable').querySelector('.card[data-card="' + id + '"]');
  }
  function srcRect(seat, from, id, slot, me) {
    var node = null, exact = true;
    if (seat === me) {
      if (from === 'down') node = $('myTable').querySelector('[data-down="' + slot + '"]');
      else node = myCardNode(id);
      if (!node) { node = $('handScroll'); exact = false; }
    } else {
      var panel = oppPanelNode(seat);
      if (!panel) return null;
      if (from === 'hand') node = panel.querySelector('.opp-hand .card');
      else if (from === 'up') node = panel.querySelector('[data-card="' + id + '"]');
      else node = panel.querySelector('[data-down="' + slot + '"]');
      if (!node) { node = panel; exact = false; }
    }
    var r = exact && seat === me ? flatRect(node) : rectOf(node);
    if (!exact) r = { x: r.x + r.w / 2 - 12, y: r.y + r.h / 2 - 17, w: 24, h: 34 };
    return r;
  }
  function centerOf(n) { var r = rectOf(n); return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
  /* Ablagestapel ohne Drehung und ohne das Nachfedern der Landung */
  function pileBox() { return flatRect($('pile')); }
  function spotRect(sp, pr) {
    sp = sp || { x: 0, y: 0, r: 0 };
    return { x: pr.x + sp.x / 100 * pr.w, y: pr.y + sp.y / 100 * pr.h, w: pr.w, h: pr.h, r: sp.r };
  }
  /* Der Stapel gibt unter der Landung kurz nach */
  function thud(k) { J.kick(J.body($('pile')), { s: -1.3 * (k || 1) }, 'lift'); }
  /* Flugziel einer Karte in der eigenen Hand: aus der Lage des Blatts gerechnet (nicht gemessen – die Federn
   * laufen evtl. noch). Liegt der Platz außerhalb des sichtbaren Ausschnitts, landet sie am Rand. */
  function handSlotRect(id) {
    var tf = handTf[id], hc = handNodes[id];
    if (!tf || !hc) return null;
    var hb = rectOf($('hand')), sr = rectOf($('handScroll')), w = cardW(), h = w * 1.4, a = tf.r * Math.PI / 180;
    var cb = hc._card && hc._card._jb, ly = cb ? cb.t.y : 0, ls = cb ? cb.t.s : 1;
    var cx = hb.x + tf.x + w / 2 + (h / 2 - ly) * Math.sin(a);
    var cy = hb.y + tf.y + h - (h / 2 - ly) * Math.cos(a);
    cx = Math.max(sr.x + w * 0.45, Math.min(sr.x + sr.w - w * 0.45, cx));
    return { x: cx - w * ls / 2, y: cy - h * ls / 2, w: w * ls, h: h * ls, r: tf.r };
  }
  /* Wohin genommene Karten fliegen: zu mir in die Mitte der Hand, zum Gegner klein an sein Panel (s 0,3) */
  function seatTarget(seat, me, w) {
    if (seat === me) {
      var hr = rectOf($('handScroll')), cw = cardW();
      return { x: hr.x + hr.w / 2 - cw / 2, y: hr.y + hr.h / 2 - cw * 0.7, w: cw, h: cw * 1.4 };
    }
    var panel = oppPanelNode(seat), node = panel && (panel.querySelector('.opp-hand .card') || panel);
    var r = node ? rectOf(node) : rectOf($('table')), sw = w * 0.3;
    return { x: r.x + r.w / 2 - sw / 2, y: r.y + r.h / 2 - sw * 0.7, w: sw, h: sw * 1.4 };
  }
  /* Eine Karte ist an ihrem Platz in der Hand gelandet: sichtbar machen */
  function reveal(id) {
    delete incoming[id];
    if (handNodes[id]) handNodes[id].classList.remove('incoming');
  }
  /* Sicherheitsnetz: was nach einem Zug noch „unterwegs“ ist, wird sichtbar */
  function flushIncoming() { for (var id in incoming) reveal(id); }
  /* Hand sackt ab und federt (eigenes Aufnehmen), Panel wippt (fremdes) */
  function sag() { J.kick(J.body($('hand')), { y: 260 }, 'lift'); }
  function nod(seat) { var p = oppPanelNode(seat); if (p) J.kick(J.body(p), { s: 2.4 }, 'lift'); }
  /* Zähler rollt hoch (DESIGN.md 4.3): rollHold[seat] Karten sind noch unterwegs zum Panel; jede gelandete zählt
   * eine Stelle weiter, die Ziffer springt kurz von unten herein. */
  var rollHold = {};
  function rollOne(seat, k) {
    if (!rollHold[seat]) return;
    k = Math.min(rollHold[seat], k || 1);
    rollHold[seat] -= k;
    var v = cur && cur.view, p = oppPanelNode(seat), span = p && p.querySelector('.opp-n');
    if (!span || !v || !v.players[seat]) return;
    var hb = span.parentNode, n = Math.max(0, +span.textContent + k);
    span.textContent = String(n);
    hb.classList.toggle('zero', !n);
    if (!J.reduced()) { var b = J.body(span); J.set(b, { y: 7, o: 0.3 }); J.to(b, { y: 0, o: 1 }, 'snap'); }
  }
  function capVel(v) {
    var m = Math.sqrt(v.vx * v.vx + v.vy * v.vy), k = m > 3 ? 3 / m : 1;
    return { vx: v.vx * k, vy: v.vy * k };
  }

  /* Gelegte Karten fliegen an ihren Platz auf dem Stapel; im DOM liegen sie dort schon (versteckt: .inflight).
   * o.wraps: die gezogenen Klone fliegen mit ihrem Schwung weiter (o.vel in px/ms), sonst neue Klone ab rects.
   * flip: Rückseite zuerst (fremde Hand, verdeckte Karte). o.gain: Lautstärke (fremde Züge 0,5 = −6 dB, Wurf 1,1),
   * o.land: Härte der letzten Landung (10: 1,6), o.arc: Faktor für den Bogen (Sieg 1,4), o.keep: Klon bleibt
   * liegen (o.kept[id]), o.track: merkt sich die Klone, o.after(id, wrap, quiet): nach der Landung. */
  function flyToPile(ids, rects, flip, o) {
    o = o || {};
    var pr = pileBox(), layer = $('fx'), n = ids.length, flights = [];
    if (!pr.w) { (o.wraps || []).forEach(function (w) { if (w) drop(w); }); return Promise.resolve(); }
    ids.forEach(function (id, i) {
      var node = pileNodes[id], wrap = o.wraps ? o.wraps[i] : null, from = wrap ? null : rects && rects[i];
      if (!node || (!wrap && !from)) { if (wrap) drop(wrap); return; }
      node.classList.add('inflight');
      inAir[id] = 1;
      var to = spotRect(node._spot, pr), last = i === n - 1;
      if (!wrap) wrap = J.card(cardFace(id), pr.w, flip ? cardBack() : null, layer);
      var opt = {
        delay: i * (o.wraps ? 45 : 60), flip: !!flip, still: n > 1 && !last,
        land: last ? (o.land || (n > 1 ? 1.35 : 1)) : 1,
        onLand: function (quiet) {
          delete inAir[id];
          syncPileCount();
          if (!quiet) { Snd.play('place', 0, { gain: o.gain, spread: n > 1 }); thud(last ? 1.2 : 0.7); }
          if (o.after) o.after(id, wrap, quiet);
        },
        onEnd: function () { if (!o.keep) node.classList.remove('inflight'); }
      };
      if (o.arc) {
        /* Bogen-Faktor (Sieg 1,4): Strecke ab Startrechteck bzw. ab der Lage des gezogenen Klons */
        var bp = wrap && wrap._jb ? wrap._jb.p : null, fx0 = from ? from.x : bp ? bp.x : to.x, fy0 = from ? from.y : bp ? bp.y : to.y;
        var dx = to.x - fx0, dy = to.y - fy0;
        opt.arc = Math.min(70, Math.sqrt(dx * dx + dy * dy) * 0.16) * o.arc;
      }
      if (o.vel && o.wraps) {
        var v = capVel(o.vel), m = Math.sqrt(v.vx * v.vx + v.vy * v.vy);
        opt.vel = v;
        opt.spin = (v.vx >= 0 ? 1 : -1) * Math.min(24, m * 12);
      }
      if (o.keep) { opt.keep = true; if (o.kept) o.kept[id] = wrap; }
      if (o.track) o.track[id] = wrap;
      flights.push(J.fly(wrap, from, to, opt));
    });
    syncPileCount();
    if (flip && flights.length) Snd.play('flip', 0, { gain: o.gain });
    return Promise.all(flights);
  }
  /* Der Stapel verbrennt (10) bzw. verbrauchte Joker verschwinden: Glut, Flammen und Funken über dem Stapel. */
  function burnFx() {
    var layer = $('fx'), r = rectOf($('pile')), bits = [], i, n, fh;
    $('center').classList.add('burning');
    Snd.play('burn');
    if (!r.w || J.reduced()) return;   // Ruhig: keine Partikel, nur das Ausblenden des Stapels (CSS)
    for (i = 0; i < 5; i++) {
      n = el('i', 'flame');
      fh = r.h * (0.62 + Math.random() * 0.42);
      n.style.setProperty('--fw', (r.w * (0.42 + Math.random() * 0.3)).toFixed(1) + 'px');
      n.style.setProperty('--fh', fh.toFixed(1) + 'px');
      n.style.setProperty('--d', (i * 0.05).toFixed(2) + 's');
      n.style.left = (r.x + r.w * (0.12 + i * 0.19)).toFixed(1) + 'px';
      n.style.top = (r.y + r.h * 1.02 - fh).toFixed(1) + 'px';
      bits.push(n);
    }
    for (i = 0; i < 14; i++) {
      n = el('i', 'ember');
      n.style.left = (r.x + Math.random() * r.w).toFixed(1) + 'px';
      n.style.top = (r.y + r.h * (0.2 + Math.random() * 0.7)).toFixed(1) + 'px';
      n.style.setProperty('--dx', ((Math.random() - 0.5) * r.w * 1.6).toFixed(0) + 'px');
      n.style.setProperty('--dy', (-r.h * (0.6 + Math.random() * 1.1)).toFixed(0) + 'px');
      n.style.setProperty('--d', (0.1 + Math.random() * 0.45).toFixed(2) + 's');
      n.style.setProperty('--t', (0.6 + Math.random() * 0.5).toFixed(2) + 's');
      bits.push(n);
    }
    bits.forEach(function (b) { layer.appendChild(b); });
    setTimeout(function () { bits.forEach(drop); }, 1800);
  }
  /* Aufnehmen, Schritt 1: Klone der sichtbaren Stapelkarten anlegen – vor dem Neuzeichnen, solange sie noch
   * liegen. Verbrauchte Joker (skip) bleiben liegen; kept = Klone, die schon auf dem Stapel liegen.
   * taken: alle Karten, die zum Spieler gehen. Zu sehen sind nur die obersten 6 – sie fliegen einzeln; der Rest
   * fliegt als ein Stapel-Knoten (DESIGN.md 2.10: höchstens 12 einzeln, der Rest gebündelt). */
  function pilePrep(skip, kept, taken) {
    var box = $('pile'), pr = pileBox(), layer = $('fx'), list = [], used = [], seen = {};
    for (var i = 0; i < box.children.length; i++) {
      var c = box.children[i], id = c.getAttribute('data-card');
      if (!id || (skip && skip.indexOf(id) >= 0)) continue;
      var w = kept && kept[id];
      if (!w || !w.parentNode) {
        w = J.card(cardFace(id), pr.w, null, layer);
        var sr = spotRect(c._spot, pr);
        J.set(w._jb, { x: sr.x, y: sr.y, r: sr.r });
      }
      used.push(w);
      list.push({ id: id, w: w });
      seen[id] = 1;
    }
    if (kept) for (var k in kept) if (kept[k] && used.indexOf(kept[k]) < 0) drop(kept[k]);
    var rest = (taken || []).filter(function (c) { return !seen[c]; }), stack = null;
    if (rest.length && pr.w) {
      stack = J.card(cardBack('stk'), pr.w, null, layer);
      if (list.length) layer.insertBefore(stack, list[0].w);
      J.set(stack._jb, { x: pr.x, y: pr.y + 2 });
    }
    return { list: list, pr: pr, rest: rest, stack: stack };
  }
  /* Schritt 2: Sammeln – die Karten rutschen zur Mitte und richten sich gerade (120 ms). Dann der Strom: die
   * oberste zuerst, 35 ms Versatz, im Bogen zum Spieler – zu mir an ihren Platz in der Hand, zum Gegner klein. */
  function pileGo(prep, seat, me) {
    var list = prep.list, n = list.length, pr = prep.pr, mine = seat === me, rest = prep.rest || [], stack = prep.stack;
    if (!n && !stack) return Promise.resolve();
    /* Zähler beim Gegner: jede Landung zählt ihren Anteil, so rollt er gleichmäßig bis zur Gesamtzahl */
    var cardsLeft = n + rest.length, flightsLeft = n + (stack ? 1 : 0);
    function landed() {
      var k = Math.ceil(cardsLeft / Math.max(1, flightsLeft));
      cardsLeft -= k; flightsLeft--;
      rollOne(seat, k);
    }
    var gather = J.reduced() ? Promise.resolve() : Promise.all(list.map(function (o, i) {
      return J.tween(o.w._jb, { x: pr.x + (i - n / 2) * 0.8, y: pr.y - i * 0.9, r: 0, lift: 0.15 }, { dur: 120, ease: 'outQuad' });
    }));
    return gather.then(function () {
      Snd.play('pickup', 0, { gain: mine ? 1 : 0.6 });
      var flights = [], m = n + (stack ? 1 : 0);
      for (var k = 0; k < n; k++) {
        (function (o, k) {
          var to = mine ? (handSlotRect(o.id) || seatTarget(seat, me, pr.w)) : seatTarget(seat, me, pr.w);
          flights.push(J.fly(o.w, null, to, {
            delay: k * 35, land: mine ? 0.6 : 0, dur: mine ? null : 360, still: k < m - 1,
            onLand: function () { if (mine) reveal(o.id); else landed(); }
          }));
        })(list[n - 1 - k], k);
      }
      /* Der Rest als ein Stapel zuletzt (die unteren Karten): bei mir in die Mitte seiner Plätze, dann aufgedeckt */
      if (stack) {
        var mid = rest[Math.floor(rest.length / 2)], to = mine ? (handSlotRect(mid) || seatTarget(seat, me, pr.w)) : seatTarget(seat, me, pr.w);
        flights.push(J.fly(stack, null, to, {
          delay: n * 35, land: mine ? 0.9 : 0, dur: mine ? null : 380,
          onLand: function () { if (mine) rest.forEach(reveal); else landed(); }
        }));
      }
      return Promise.all(flights).then(function () { if (mine) sag(); else nod(seat); });
    });
  }
  /* Eine einzelne offene Karte geht mit auf die Hand (letzte offene Karte beim Aufnehmen). */
  function flyCardTo(id, from, seat, me) {
    if (!from) { reveal(id); return Promise.resolve(); }
    var mine = seat === me, to = mine ? handSlotRect(id) || seatTarget(seat, me, from.w) : seatTarget(seat, me, from.w);
    var w = J.card(cardFace(id), mine ? cardW() : from.w, null, $('fx'));
    return J.fly(w, from, to, { delay: 90, land: mine ? 0.6 : 0, onLand: function () { if (mine) reveal(id); else rollOne(seat); } });
  }
  /* Eine verdeckte Karte fliegt verdeckt zu ihrem Besitzer (fremder Blindzug, der nicht passt). */
  function flyBackTo(from, seat, me) {
    if (!from) return Promise.resolve();
    var w = J.card(cardBack(), from.w, null, $('fx'));
    return J.fly(w, from, seatTarget(seat, me, from.w), { delay: 120, land: 0, dur: 380 });
  }

  /* --- Nachziehen: Die Karten sind im neuen Stand schon da; bis der Zug gezeigt ist, bleiben sie
   *     verborgen (ov.stock / ov.drawN / ov.hide) und fliegen dann sichtbar vom Nachziehstapel. --- */
  function drawInfo(pv, v) {
    var ev = v.ev, me = v.you, ids = [];
    if (!ev.drew) return null;
    if (ev.seat === me) {
      var old = {};
      pv.players[me].hand.forEach(function (c) { old[c] = 1; });
      pv.pile.forEach(function (c) { old[c] = 1; });
      if (ev.card) old[ev.card] = 1;
      if (ev.upCard) old[ev.upCard] = 1;
      ids = v.players[me].hand.filter(function (c) { return !old[c]; });
      if (ids.length !== ev.drew) ids = [];
    }
    return { seat: ev.seat, n: ev.drew, ids: ids, stock: v.stock + ev.drew };
  }
  function holdDraw(o, dr) {
    if (dr) { o.stock = dr.stock; o.drawSeat = dr.seat; o.drawN = dr.n; o.hide = dr.ids; }
    return o;
  }
  /* Die Hand macht Platz (neue Karten noch unsichtbar), dann fliegt Karte für Karte vom Stapel: 70 ms Versatz,
   * meine drehen sich beim Eintritt um und leuchten kurz; fremde fliegen klein ans Panel. */
  function animDraw(dr) {
    if (!dr) return null;
    var me = cur.view.you, from = rectOf($('stock')), mine = dr.seat === me, i;
    if (mine) dr.ids.forEach(function (id) { incoming[id] = 1; });
    if (ov) { ov.stock = null; ov.drawSeat = -1; ov.drawN = 0; ov.hide = null; }
    renderGame();     // Zähler des Nachziehstapels und die Hand zeigen jetzt den neuen Stand
    if (!from.w) { flushIncoming(); return null; }
    var layer = $('fx'), flights = [], n = mine && dr.ids.length ? dr.ids.length : dr.n, cw = cardW();
    for (i = 0; i < n; i++) {
      (function (k) {
        var id = mine ? dr.ids[k] : null, to = id ? handSlotRect(id) : null;
        if (!to) to = seatTarget(dr.seat, me, from.w * 1.4);
        var w = id ? J.card(cardFace(id), cw, cardBack(), layer) : J.card(cardBack(), from.w, null, layer);
        flights.push(J.fly(w, from, to, {
          delay: 60 + k * 70, dur: 260, arc: mine ? 26 : 18, flip: !!id, land: id ? 0.7 : 0, still: k < n - 1,
          onStart: function () { Snd.play('draw', 0, { gain: mine ? 1 : 0.5 }); },
          onLand: function () {
            if (!id) return;
            reveal(id);
            var hc = handNodes[id];
            if (hc) { hc.classList.add('fresh'); setTimeout(function () { hc.classList.remove('fresh'); }, 2400); }
          }
        }));
      })(i);
    }
    return Promise.all(flights);
  }

  /* ---------- Große Momente (DESIGN.md 4.1): ein großes Wort, Lichtkegel, Tischwackeln, Konfetti ----------
   * Es läuft höchstens ein großes Wort; kommt ein neues, blendet das alte in 150 ms aus. Alles pointer-events: none. */
  var wordNode = null;
  /* Lage: über dem Stapel (das Wort verdeckt nicht, was es beschreibt) oder at = {x, y} am Platz des Handelnden */
  /* Mitte des Platzes eines Spielers (ich: Auslage, sonst Panel); null, wenn nicht zu sehen (z. B. ich bin fertig) */
  function seatPoint(seat) {
    var v = cur && cur.view;
    if (!v || seat == null || seat < 0) return null;
    var node = seat === v.you ? $('myTable') : oppPanelNode(seat), r = node ? rectOf(node) : null;
    return r && r.w ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null;
  }
  function wordSpot(seat) {
    var W = window.innerWidth, v = cur && cur.view, c = seatPoint(seat);
    /* Gegner: knapp unter seinem Panel – so sagt das Wort, wer, und der Kartenzähler im Panel bleibt zu sehen */
    if (c && v && seat !== v.you) { var pr = rectOf(oppPanelNode(seat)); c.y = pr.y + pr.h + 22; }
    if (!c) {
      /* Hochformat: über dem Stapel; quer ist darüber die Gegnerreihe – dort links neben dem Stapel */
      var r = rectOf($('pileTap'));
      c = isWide() ? { x: r.x / 2 + 12, y: r.y + r.h / 2 } : { x: r.x + r.w / 2, y: r.y + r.h / 2 - r.h * 0.75 };
    }
    var half = Math.min(150, W * 0.36), top = rectOf($('table')).y + 34;
    return { x: Math.max(half, Math.min(W - half, c.x)), y: Math.max(top, c.y) };
  }
  function bigWord(text, kind, seat) {
    var layer = $('fx'), c = wordSpot(seat);
    if (wordNode) {
      var old = wordNode;
      J.tween(old._jb, { o: 0, y: -12 }, { dur: 150 }).then(function () { drop(old); });
    }
    var w = el('div', 'bigword' + (kind ? ' ' + kind : ''));
    w.appendChild(el('span', 'bw-t', text));
    w.style.left = Math.round(c.x) + 'px';
    w.style.top = Math.round(c.y) + 'px';
    layer.appendChild(w);
    wordNode = w;
    var b = J.body(w, null, { fx: true });
    if (J.reduced()) { J.set(b, { o: 0 }); J.tween(b, { o: 1 }, { dur: 140 }); }
    else { J.set(b, { s: 0.4, o: 0 }); J.to(b, { s: 1, o: 1 }, 'stamp'); }
    J.later(J.reduced() ? 700 : 750, function () {
      if (wordNode !== w) return;
      J.tween(b, { o: 0, y: -20 }, { dur: 180, ease: 'inQuad' }).then(function () {
        drop(w);
        if (wordNode === w) wordNode = null;
      });
    });
  }
  /* Licht fällt auf den, der aufnehmen muss (Joker): Vignette mit Loch über seinem Platz, nur Deckkraft */
  function spotlight(seat) {
    var v = cur && cur.view;
    if (!v || seat == null || seat < 0) return;
    var node = seat === v.you ? $('handScroll') : oppPanelNode(seat);
    if (!node) return;
    var c = centerOf(node), sp = el('div', 'spot');
    sp.style.background = 'radial-gradient(circle at ' + Math.round(c.x) + 'px ' + Math.round(c.y) + 'px, rgba(0,0,0,0) 0, rgba(0,0,0,0) 64px, rgba(0,0,0,.58) 200px)';
    $('fx').appendChild(sp);
    var b = J.body(sp, { o: 0 }, { fx: true });
    J.tween(b, { o: 1 }, { dur: 160 }).then(function () { return J.wait(700); }).then(function () {
      return J.tween(b, { o: 0 }, { dur: 320 });
    }).then(function () { drop(sp); });
  }
  /* Konfetti (Raus!): höchstens 16 Teilchen, nur CSS-Keyframes auf transform/opacity */
  function confetti(seat) {
    var v = cur && cur.view;
    if (!v || J.reduced()) return;
    var c = seatPoint(seat) || centerOf($('pileTap')), layer = $('fx'), bits = [];
    for (var i = 0; i < 16; i++) {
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
  /* Richtungswechsel: Der Ring dreht sich um die Hochachse (Feder stamp); ringHold hält die alte Richtung, bis die 3 liegt */
  var ringHold = null;
  function setRing(dir, anim) {
    var b = J.body($('ring'), null, { d3: true }), ry = dir === -1 ? 180 : 0;
    if (b.t.ry === ry && !b.on.ry) return;
    if (anim && !J.reduced()) J.to(b, { ry: ry }, 'stamp'); else J.set(b, { ry: ry });
  }
  /* Vier gleiche oben auf dem Stapel (ohne Verbrennen) */
  function fourOf(pv, ev) {
    if (E.isJoker(ev.cards[0])) return false;
    var pile = pv.pile.concat(ev.cards), r = E.rank(ev.cards[0]), n = 0;
    for (var i = pile.length - 1; i >= 0 && !E.isJoker(pile[i]) && E.rank(pile[i]) === r; i--) n++;
    return n >= 4;
  }
  /* Tischwackeln erst, wenn keine Flüge mehr laufen (DESIGN.md 4.1) – sonst stimmen gemessene Rechtecke nicht */
  var shakeAfter = 0;
  function shakeNow() {
    if (shakeAfter) J.shake($('app'), shakeAfter);
    shakeAfter = 0;
  }
  /* Was ein gelegter Zug auslöst – Bild und Ton, nach der Landung. Ein Wort je Moment (das wichtigste). */
  function feedbackPlay(pv, v) {
    var ev = v.ev, fx = ev.fx || [];
    function has(f) { return fx.indexOf(f) >= 0; }
    if (has('reverse')) { ringHold = null; setRing(v.dir, true); Snd.play('ratchet'); noteDir(); }
    /* Nach großen Momenten bieten sich drei passende Reaktionen an (DESIGN.md 7) */
    if (has('out') && !has('over') && v.phase === 'play') { bigWord('Raus!', '', ev.seat); Snd.play('win'); confetti(ev.seat); emoSuggest([1, 5, 2], ev.seat); }
    else if (has('counter')) { bigWord('Konter!', 'bad'); Snd.play('gong', 0, { group: 'fx' }); Snd.play('blade', 140); spotlight(v.turn); emoSuggest([3, 2, 0], ev.seat); }
    else if (has('joker')) { bigWord('Joker!'); Snd.play('gong', 0, { group: 'fx' }); spotlight(v.turn); emoSuggest([0, 3, 4], v.turn); }
    else if (has('burn')) { bigWord('Verbrannt!', 'fire'); emoSuggest([2, 1, 3], ev.seat); }
    else if (fourOf(pv, ev)) { bigWord('Vierling!'); Snd.play('chord'); shakeAfter = 3; }
    else if (has('again')) { bigWord('Nochmal', 'small'); Snd.play('knock'); J.kick(J.body($('pile')), { y: -240 }, 'lift'); }
  }

  /* Meldungen zu einem gelegten Zug (klein, unter dem Stapel); was das große Wort schon sagt, steht hier nicht. */
  function playLines(ev, v) {
    var me = v.you, fx = ev.fx, lines = [];
    function has(f) { return fx.indexOf(f) >= 0; }
    /* Der erste Fertige bekommt bei laufender Runde den Sieger-Hinweis statt einer Zeile hier. */
    if (ev.place && !(has('win') && v.phase === 'play')) lines.push(ev.seat === me ? 'Du bist fertig – Platz ' + ev.place : nameOf(v, ev.seat) + ' ist fertig – Platz ' + ev.place);
    /* Endet die Runde mit diesem Zug, muss niemand mehr aufnehmen. */
    /* Joker auf leerem Stapel: Es gibt nichts aufzunehmen, der Nächste räumt ihn nur ab. */
    /* Wer aufnehmen muss, zeigen Lichtkegel und Anforderung – eine Zeile nur, wenn darunter nichts liegt. */
    if ((has('joker') || has('counter')) && v.turn >= 0 && v.pile.length && v.pile.every(E.isJoker)) lines.push('Darunter liegt nichts');
    return lines;
  }
  function animPlay(pv, v, had) {
    var ev = v.ev, me = v.you, burn = ev.fx.indexOf('burn') >= 0, dr = drawInfo(pv, v);
    var mine = !!(had && had.kind === 'play' && ev.seat === me && sameCards(had.cards, ev.cards));
    var from = mine ? null : ev.cards.map(function (id) { return srcRect(ev.seat, ev.from, id, ev.slot, me); });
    if (burn || dr) ov = holdDraw({ pile: burn ? pv.pile.concat(ev.cards) : v.pile, holdSeat: -1, req: burn ? pv.req : null, burned: burn ? pv.burned : null }, dr);
    if (burn) lock = true;
    if (ev.fx.indexOf('reverse') >= 0) ringHold = pv.dir;
    renderGame();
    var winning = ev.fx.indexOf('win') >= 0;
    /* Fremde Karten starten klein am Panel; aus der Hand oder verdeckt drehen sie sich im Flug um. */
    var fly = mine ? (optFly || Promise.resolve()) : flyToPile(ev.cards, from, ev.from !== 'up', { gain: 0.5, land: burn ? 1.6 : null, arc: winning ? 1.4 : 0 });
    return fly.then(function () {
      /* Die Karte liegt: Jetzt gilt die neue Anforderung (beim Verbrennen erst, wenn der Stapel weg ist) */
      if (held) { held.req = null; renderCenter(display()); }
      feedbackPlay(pv, v);
      var lines = playLines(ev, v);
      if (lines.length) gToast(lines, false, ev.place ? 2400 : 1400);
      if (!burn) return null;
      burnFx();
      return J.wait(BURN).then(function () {
        if (ov) { ov.pile = v.pile; ov.req = v.req; ov.burned = null; }
        renderGame();
        $('center').classList.remove('burning');
      });
    }).then(function () {
      return animDraw(dr);
    }).then(function () {
      shakeNow();
      if (!ev.place || v.phase !== 'play') return null;
      if (winning) { showWon(ev.seat); renderWon(display()); Snd.play('win'); if (ev.seat === me) Hap.fire('win'); }
      return J.wait(500);            // kurz stehen lassen, bevor der Nächste zieht
    });
  }
  /* Joker, die mit diesem Aufnehmen verbraucht sind (sie kommen nicht auf die Hand). */
  function goneOf(ev) { return Array.isArray(ev.gone) ? ev.gone : []; }
  function goneLine(ev) {
    var k = goneOf(ev).length;
    return !k ? '' : k > 2 ? 'Alle ' + k + ' Joker sind aus dem Spiel' : k > 1 ? 'Beide Joker sind aus dem Spiel' : 'Joker ist aus dem Spiel';
  }
  /* Ein großes Wort je Moment (DESIGN.md 1.3): Nimmt ein anderer ab 5 Karten auf, steht „Nimmt!“ an seinem Panel –
   * dann keine Zeile. Beim eigenen Aufnehmen sagt es die Hand (Karten fliegen hinein, sie sackt ab). */
  function takesWord(ev, v) { return ev.seat !== v.you && ev.n >= 5; }
  function takesLine(ev, v) {
    if (ev.seat === v.you || takesWord(ev, v)) return '';
    return nameOf(v, ev.seat) + ' nimmt ' + countText(ev.n) + ' auf';
  }
  function pickupLines(ev, v) {
    var mine = ev.seat === v.you, who = nameOf(v, ev.seat), gone = goneLine(ev), lines = [];
    if (ev.n) {
      var tl = takesLine(ev, v);
      if (tl) lines.push(tl + (ev.upCard ? ' – und die letzte offene' : ''));
    } else if (ev.upCard && !mine) lines.push(who + ' nimmt die letzte offene Karte auf');
    if (gone) lines.push(gone);
    /* Unter dem Joker lag nichts: Er verschwindet, und der Spieler legt einfach los. */
    if (!ev.n && !ev.upCard) lines.push(mine ? 'Nichts aufzunehmen – du spielst aus' : 'Nichts aufzunehmen – ' + who + ' spielt aus');
    return lines;
  }
  /* Aufnehmen zeigen. `shown` ist der Stapel, wie er gerade zu sehen ist: Seine Karten fliegen zum
   * Spieler. Verbrauchte Joker bleiben dabei liegen und verschwinden danach wie ein mit der 10
   * entfernter Stapel – erst dann steigt der Zähler „aus dem Spiel“. kept: Klone, die schon liegen. */
  function takeAway(pv, v, shown, dr, upFrom, kept) {
    var ev = v.ev, me = v.you, mine = ev.seat === me;
    var gone = shown.filter(function (c) { return goneOf(ev).indexOf(c) >= 0; });
    var taken = shown.filter(function (c) { return gone.indexOf(c) < 0; });
    var prep = pilePrep(gone, kept, taken);
    if (mine) {
      /* alle Karten, die kommen – auch die unteren, die als Stapel fliegen: Die Hand macht Platz, sie bleiben bis zur Landung unsichtbar */
      taken.forEach(function (c) { incoming[c] = 1; });
      if (ev.upCard && upFrom) incoming[ev.upCard] = 1;
    }
    if (gone.length) ov = holdDraw({ pile: gone, holdSeat: -1, req: pv.req, burned: pv.burned }, dr);
    else ov = dr ? holdDraw({ pile: v.pile, holdSeat: -1, req: null }, dr) : null;
    if (!mine) rollHold[ev.seat] = prep.list.length + prep.rest.length + (ev.upCard && upFrom ? 1 : 0);
    renderGame();
    if (takesWord(ev, v)) { bigWord('Nimmt!', 'mute', ev.seat); emoSuggest([0, 4, 1], ev.seat); }
    return Promise.all([pileGo(prep, ev.seat, me), ev.upCard ? flyCardTo(ev.upCard, upFrom, ev.seat, me) : null]).then(function () {
      if (!gone.length) return null;
      burnFx();
      return J.wait(BURN).then(function () {
        if (ov) { ov.pile = v.pile; ov.req = v.req; ov.burned = null; }
        renderGame();
        $('center').classList.remove('burning');
      });
    }).then(function () {
      return animDraw(dr);
    });
  }
  function animPickup(pv, v) {
    var ev = v.ev, me = v.you, dr = drawInfo(pv, v), lines = pickupLines(ev, v);
    lock = true;
    var upFrom = ev.upCard ? srcRect(ev.seat, 'up', ev.upCard, ev.slot, me) : null;
    if (lines.length) gToast(lines, false, lines.length > 1 ? 2000 : 1400);
    return takeAway(pv, v, pv.pile, dr, upFrom, null);
  }
  /* Blind passt nicht: Die verdeckte Karte zittert kurz (Spannung), dreht sich im Flug auf, landet, kippt um –
   * dann geht der Stapel samt ihr auf die Hand. */
  function animFlipFail(pv, v) {
    var ev = v.ev, me = v.you, dr = drawInfo(pv, v);
    lock = true;
    var from = srcRect(ev.seat, 'down', ev.card, ev.slot, me);
    if (!ev.card) {
      /* Fremde verdeckte Karte, die nicht passt: Sie bleibt geheim und geht verdeckt mit dem Stapel auf die Hand. */
      var hl = [nameOf(v, ev.seat) + ': verdeckte Karte passt nicht'], hg = goneLine(ev), ht = takesLine(ev, v);
      if (ht) hl.push(ht);
      if (hg) hl.push(hg);
      gToast(hl, false, hg ? 2100 : 1700);
      return Promise.all([takeAway(pv, v, pv.pile, dr, null, null), flyBackTo(from, ev.seat, me)]);
    }
    var shown = pv.pile.concat([ev.card]), kept = {};
    ov = holdDraw({ pile: shown, holdSeat: ev.seat, holdN: ev.n, req: pv.req, burned: pv.burned }, dr);
    renderGame();
    var pr = pileBox();
    if (!from || !pr.w) return J.wait(600).then(function () { return takeAway(pv, v, shown, dr, null, null); });
    var w = J.card(cardFace(ev.card), pr.w, cardBack(), $('fx'));
    J.set(w._jb, { x: from.x + from.w / 2 - pr.w / 2, y: from.y + from.h / 2 - pr.h / 2, s: from.w / pr.w, ry: 180 });
    if (!J.reduced()) J.kick(w._jb, { r: 160 }, 'wobble');
    return J.wait(250).then(function () {
      return flyToPile([ev.card], null, true, {
        wraps: [w], keep: true, kept: kept, land: 1.2,
        after: function (id, wrap, quiet) {
          if (quiet) return;
          var node = pileNodes[id], sp = node && node._spot;
          J.to(wrap._jb, { r: (sp ? sp.r : 0) - 14 }, 'wobble');
          Snd.play('knock', 90);
        }
      });
    }).then(function () {
      var lines = ['Passt nicht!'], gone = goneLine(ev), tl = takesLine(ev, v);
      if (tl) lines.push(tl);
      if (gone) lines.push(gone);
      gToast(lines, true, gone ? 2100 : 1700);
      if (ev.seat === me) Hap.fire('bad');
      return J.wait(700);
    }).then(function () {
      return takeAway(pv, v, shown, dr, null, kept);
    });
  }

  /* Neue Runde: die sechs eigenen Karten werden ausgeteilt – von oben, verdeckt, sie drehen sich im Flug um.
   * Bis zur Landung sind die Karten der Tauschphase unsichtbar (swapHide, überlebt Neuzeichnen). */
  var swapHide = {};
  function swapNodeOf(id) { return $('swap').querySelector('.card[data-card="' + id + '"]'); }
  /* Jeder Klon entsteht erst, wenn seine Karte losfliegt (J.later) – sonst warteten alle mit eigener Ebene
   * außerhalb des Bildes. Nur die letzte Karte bekommt den wandernden Schatten (still), DESIGN.md 2.10. */
  function animDeal() {
    var nodes = [].slice.call($('swUp').children).concat([].slice.call($('swHand').children));
    var W = window.innerWidth, layer = $('fx'), jobs = [];
    nodes.forEach(function (c) {
      var id = c.getAttribute('data-card');
      if (!id) return;
      var r = flatRect(c);
      if (!r.w) return;
      swapHide[id] = 1;
      c.classList.add('jhide');
      jobs.push({ id: id, r: r });
    });
    jobs.forEach(function (o, k) {
      J.later(120 + k * 80, function () {
        if (!swapHide[o.id]) { var h = swapNodeOf(o.id); if (h) h.classList.remove('jhide'); return; }   // schon aufgelöst (neue Runde)
        var r = o.r, id = o.id, w = J.card(cardFace(id), r.w, cardBack(), layer);
        var from = { x: W / 2 - r.w * 0.3, y: -r.h * 0.9, w: r.w * 0.6, h: r.h * 0.6, r: -24 };
        J.fly(w, from, r, {
          dur: 420, arc: 24, spin: (k % 2 ? 1 : -1) * 10, flip: true, land: 0.8, still: k < jobs.length - 1,
          onLand: function (quiet) {
            delete swapHide[id];
            var n = swapNodeOf(id);
            if (n) n.classList.remove('jhide');
            if (!quiet) Snd.play('deal');
          }
        });
      });
    });
  }
  /* Tauschen sichtbar machen: Lage der Karten merken, neu zeichnen (fn), dann fliegen die, die den Platz
   * gewechselt haben, von der alten an die neue Stelle. wraps: schon vorhandene Klone (gezogene Karte). */
  function swapMorph(ids, fn, wraps) {
    var old = {};
    ids.forEach(function (id) { var n = swapNodeOf(id); if (n) old[id] = flatRect(n); });
    fn();
    ids.forEach(function (id) {
      var n = swapNodeOf(id), w = wraps && wraps[id], r0 = old[id];
      if (!n || !r0) { if (w) drop(w); return; }
      var r1 = flatRect(n);
      if (!w && Math.abs(r1.x - r0.x) + Math.abs(r1.y - r0.y) < 2) return;
      if (!w) {
        w = J.card(cardFace(id), r0.w, null, $('fx'));
        J.set(w._jb, { x: r0.x, y: r0.y });
      }
      swapHide[id] = 1;
      n.classList.add('jhide');
      J.fly(w, null, r1, {
        dur: 300, arc: 22, land: 0.8,
        onLand: function (quiet) {
          delete swapHide[id];
          var m = swapNodeOf(id);
          if (m) m.classList.remove('jhide');
          if (!quiet) Snd.play('place', 0, { gain: 0.7 });
        }
      });
    });
  }

  /* ---------- eigene Züge ---------- */

  /* Doppeltipp (< 300 ms, DESIGN.md 3): Es gibt nur ein Ziel – der zweite Tipp legt die Auswahl, zu der die Karte gehört. */
  var lastTap = null;
  function tapCard(id, zone) {
    var d = display(), now = Date.now(), lt = lastTap;
    lastTap = null;
    if (!d.my || d.my.zone !== zone) return;
    if (lt && lt.id === id && now - lt.t < 300 && d.my.playable.indexOf(id) >= 0) {
      var ids = lt.after.indexOf(id) >= 0 ? lt.after : lt.before.indexOf(id) >= 0 ? lt.before : [id];
      tryPlay(ids.slice(), null);
      return;
    }
    var before = sel.slice();
    if (d.my.playable.indexOf(id) < 0) { Hap.fire('bad'); Snd.play('knock', 0, { gain: 0.6 }); shake(myCardNode(id)); if (help) flashReq(); else toast('Diese Karte passt nicht'); return; }
    Hap.fire('tick');
    var i = sel.indexOf(id);
    if (i >= 0) sel.splice(i, 1);
    else if (zone === 'hand' && sel.length && E.rank(sel[0]) === E.rank(id)) sel.push(id);   // offene Karten: nur eine pro Zug
    else sel = [id];
    /* Papier-„tk“; gleiche Werte dazugewählt: einen Halbton höher je Karte */
    if (i < 0) Snd.play('deal', 0, { gain: 0.45, semis: sel.length - 1 });
    lastTap = { id: id, t: now, before: before, after: sel.slice() };
    renderMineWith(d);
    /* dazugewählt: Die Gruppe pulst einmal (s ≈ 1,03) */
    if (i < 0 && sel.length > 1 && !J.reduced()) sel.forEach(function (c) { var n = myCardNode(c); if (n && n._jb) J.kick(n._jb, { s: 0.9 }); });
  }
  /* Abgelehnte eigene Karten fliegen zurück in die Hand (statt neu gezeichnet zu werden) */
  var optWraps = {};
  function bounceBack(ids) {
    var pr = pileBox();
    ids.forEach(function (id, i) {
      var w = optWraps[id], to = handSlotRect(id);
      if (!to) { if (w) drop(w); return; }
      incoming[id] = 1;
      if (handNodes[id]) handNodes[id].classList.add('incoming');
      if (!w || !w.parentNode || !w._jb) {
        w = J.card(cardFace(id), pr.w, null, $('fx'));
        J.set(w._jb, { x: pr.x, y: pr.y });
      }
      J.fly(w, null, to, { dur: 300, land: 0.5, delay: i * 40, still: i < ids.length - 1, onLand: function () { reveal(id); } });
    });
    optWraps = {};
  }
  /* true, wenn der Zug angenommen (gesendet) wurde, 'later', wenn er nach der laufenden Animation kommt.
   * rects: Startpositionen für den Flug; dg: das Ziehen (seine Klone fliegen weiter), rel: Wurf-Tempo. */
  function tryPlay(ids, rects, dg, rel) {
    var d = display();
    if (!ids.length || !d.my || d.my.zone === 'down') return false;
    if (d.my.zone === 'up' && ids.length > 1) ids = ids.slice(0, 1);   // offene Karten: nur eine pro Zug
    for (var i = 0; i < ids.length; i++) {
      if (d.my.playable.indexOf(ids[i]) < 0 || E.rank(ids[i]) !== E.rank(ids[0])) {
        if (help) flashReq(); else if (!dg) { var bad = myCardNode(ids[i]); if (bad) shake(bad); toast('Diese Karte passt nicht'); } else toast('Diese Karte passt nicht');
        return false;
      }
    }
    /* Läuft noch eine Animation (Aufnehmen, Verbrennen): sofort fertig zeigen, dann gleich legen */
    if (lock) {
      afterLock = function () {
        /* Geht der Zug jetzt nicht mehr (z. B. Zeit abgelaufen), kehren die gezogenen Klone zurück in die Hand */
        if (tryPlay(ids, null, dg, rel) !== true && dg) dg.items.forEach(function (it) { drop(it.wrap); it.node.classList.remove('lifted'); });
      };
      J.finishAll();
      return 'later';
    }
    if (!rects && !dg) rects = ids.map(function (id) { var n = myCardNode(id); return n ? flatRect(n) : null; });
    opt = { kind: 'play', cards: ids.slice(), seq: d.v.seq, after: snapCount };
    Hap.fire('tap');
    sel = [];
    renderGame();
    optWraps = {};
    var throwIt = !!(rel && rel.flick);
    /* Landung und Bogen aus der Regel (DESIGN.md 4.3): die 10 verbrennt → 1,6; vier gleiche → 1,35;
     * die letzte eigene Karte (danach bin ich fertig) fliegt mit 1,4-fachem Bogen. */
    var left = d.p.hand.length + d.p.up.filter(Boolean).length + d.p.down.filter(Boolean).length;
    var last = left === ids.length && (d.my.zone !== 'hand' || !d.stock);
    var land = E.isJoker(ids[0]) ? null : E.rank(ids[0]) === 10 ? 1.6 : fourOf({ pile: d.pile }, { cards: ids }) ? 1.35 : null;
    var fly = flyToPile(ids, rects, false, {
      wraps: dg ? dg.items.map(function (it) { return it.wrap; }) : null,
      vel: rel || null, gain: throwIt ? 1.1 : 1, track: optWraps,
      land: land, arc: last ? 1.4 : 0
    });
    optFly = fly;
    fly.then(function () { if (optFly === fly) optFly = null; });
    if (!session.act({ t: 'play', cards: ids.slice() })) { opt = null; renderGame(); bounceBack(ids); toast('Das hat nicht geklappt – bitte nochmal.'); }
    return true;
  }
  /* Freiwilliges Aufnehmen ist auf dem Telefon schnell versehentlich getippt: erst nachfragen. */
  function askPickup() {
    var d = display();
    if (!d.my || !d.my.canPickup) return;
    if (!isVoluntary(d)) { doPickup(); return; }
    var n = d.v.pile.length;
    var text = (d.my.zone === 'down' ? 'Du könntest auch eine verdeckte Karte aufdecken. ' : 'Du könntest auch eine Karte legen. ') +
      'Du nimmst ' + (n === 1 ? 'die Karte' : n === 2 ? 'beide Karten' : 'alle ' + n + ' Karten') + ' vom Ablagestapel auf die Hand und spielst danach selbst aus.';
    confirmBox('Stapel freiwillig aufnehmen?', text, 'Aufnehmen', doPickup, false, 'pickup:' + d.v.seq);
  }
  function doPickup() {
    var d = display();
    if (!d.my || !d.my.canPickup) return;
    if (lock) { afterLock = doPickup; J.finishAll(); return; }
    opt = { kind: 'pickup', seq: d.v.seq, after: snapCount };
    Hap.fire('tap');
    sel = [];
    renderMine();
    if (!session.act({ t: 'pickup' })) { opt = null; renderMine(); }
  }
  function doFlip(slot) {
    var d = display();
    if (!d.my || d.my.zone !== 'down' || !d.p.down[slot]) return;
    if (!d.my.canFlip) { flashReq(); return; }
    if (lock) { afterLock = function () { doFlip(slot); }; J.finishAll(); return; }
    opt = { kind: 'flip', slot: slot, seq: d.v.seq, after: snapCount };
    Hap.fire('tap');
    renderMine();
    if (!session.act({ t: 'flip', slot: slot })) { opt = null; renderMine(); }
  }
  function playSelection() {
    if (sel.length) tryPlay(sel.slice(), null);
    else if (display().my) { flashReq(); }
  }
  /* Knopf „Legen“ – beim Kontern (nur der rote Joker passt) auch ohne vorherige Auswahl. */
  function playButton() {
    var d = display();
    var top = d.v.pile.length ? d.v.pile[d.v.pile.length - 1] : null;
    if (!sel.length && d.my && d.my.zone !== 'down' && E.isBlackJoker(top) && d.my.playable.length) tryPlay(d.my.playable.slice(0, 1), null);
    else playSelection();
  }

  /* ---------- Zeiger: Tippen und Ziehen (DESIGN.md 3) ----------
   * Gedrückt: Die Karte hebt sich sofort ein Stück (Antizipation). Ab 8 px Bewegung hebt ein Klon in #fx ab:
   * folgt dem Finger per Feder, neigt sich mit dem Tempo, Schatten und Lackglanz wandern mit, nahe am Ziel zieht
   * ihn ein Magnet hin. Loslassen über dem Ziel oder ein Wurf in seine Richtung legt die Karten, sonst federn sie
   * mit Schwung zurück (und wackeln, wenn die Regel nein sagt). Haptik synchron im pointerup. */
  var returning = {};   // Klone, die gerade zurückfedern (je Karte)

  function startPress(e, info) {
    if (press || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, info: info, far: false, touch: e.pointerType === 'touch', last: Date.now() };
    /* Kein Ziehen vom äußersten Rand (dort beginnen Systemgesten) – Tippen geht trotzdem */
    if (press.touch && (e.clientX < 16 || e.clientX > window.innerWidth - 16)) press.edge = true;
    try { info.node.setPointerCapture(e.pointerId); } catch (err) {}
    if (info.lift) {
      info.lift(true, false);
      var p = press;
      /* Langes Drücken (380 ms ohne Bewegung): Karte hebt ganz an, bereit zum Ziehen; ohne Bewegung losgelassen → keine Auswahl */
      p.holdT = setTimeout(function () {
        if (press !== p || p.far || drag) return;
        p.long = true;
        info.lift(true, true);
        if (!Hap.ios()) Hap.fire('tick');
      }, 380);
    }
    watchPress(press);
  }
  function endPress(p) {
    if (!p) return;
    clearTimeout(p.holdT);
    if (p.info.lift) p.info.lift(false, false);
  }
  /* Sicherheitsnetz: geht das Loslassen verloren (z. B. weil das System die Geste übernimmt), nach 8 s Stillstand abbrechen */
  function watchPress(p) {
    setTimeout(function () {
      if (press !== p) return;
      if (Date.now() - p.last < 8000) return watchPress(p);
      press = null;
      endPress(p);
      if (drag && !drag.ending) { drag.ending = true; endDrag(0, 0, 0, true); }
      else pressDone();
    }, 3000);
  }
  function pressDone() {
    var f = dragDone;
    dragDone = null;
    if (f) f();
  }
  function beginDrag(e) {
    var info = press.info, ids = info.ids(), layer = $('fx'), items = [];
    ids.forEach(function (id) {
      var r0 = returning[id];
      if (r0) J.finish(r0.b);
    });
    endPress(press);
    ids.forEach(function (id) {
      var node = info.nodeFor(id);
      if (!node) return;
      var r = flatRect(node), cb = node._jb;
      if (!r.w) return;
      var wrap = J.card(cardFace(id), r.w, null, layer);
      J.set(wrap._jb, { x: r.x, y: r.y, s: cb ? cb.p.s : 1, r: info.rotOf ? info.rotOf(id) : 0 });
      node.classList.add('lifted');
      items.push({ id: id, node: node, wrap: wrap, b: wrap._jb, r: r });
    });
    if (!items.length) return false;
    var mi = 0;
    items.forEach(function (it, k) { if (it.id === info.id) mi = k; });
    var main = items[mi];
    main.wrap.style.zIndex = '5';
    J.grab(main.b, press.x, press.y, press.t);
    J.move(main.b, e.clientX, e.clientY, e.timeStamp);
    items.forEach(function (it, k) {
      if (k === mi) return;
      it.wrap.style.zIndex = String(4 - Math.min(3, Math.abs(k - mi)));
      J.trail(it.b, main.b, (k - mi) * main.r.w * 0.32, 0, Math.abs(k - mi));
    });
    if (info.measure) info.measure();
    if (info.magnet) { var m = info.magnet(info.id); if (m) J.magnet(main.b, m); }
    drag = { items: items, ids: items.map(function (it) { return it.id; }), info: info, over: null, main: main.b };
    Hap.fire('tick');
    body.classList.add('dragging');
    return true;
  }
  function finishDrag() {
    body.classList.remove('dragging');
    pressDone();
  }
  function endDrag(x, y, dist, cancelled) {
    var d = drag, info = d.info, rel = J.release(d.main);
    d.items.forEach(function (it) { J.trail(it.b, null); });
    var target = cancelled ? null : info.target(x, y, dist);
    /* Wurf: schnell genug, in Richtung des Ziels, weit genug – zählt als Ablegen auch außerhalb der Zone */
    if (!target && !cancelled && rel.flick && info.flick) target = info.flick(x, y, rel, dist);
    info.hover(null);
    var ok = false;
    if (target) {
      try { ok = info.drop(target, d, rel); } catch (e) { console.error(e); ok = false; }
    }
    drag = null;
    finishDrag();
    if (ok) return;                  // Klone gehören jetzt dem Flug (oder warten auf ihn: 'later')
    var bad = !!target && !cancelled;
    if (bad) { Hap.fire('bad'); Snd.play('knock', 0, { gain: 0.8 }); }
    d.items.forEach(function (it) {
      var home = it.node.isConnected ? flatRect(it.node) : it.r, cb = it.node._jb;
      if (!home.w) home = it.r;
      var vel = it.b === d.main && !cancelled ? { x: rel.vx * 1000, y: rel.vy * 1000 } : null;
      J.to(it.b, { x: home.x, y: home.y, r: info.rotOf ? info.rotOf(it.id) : 0, rx: 0, ry: 0, s: cb ? cb.t.s : 1, lift: 0 }, 'snap', vel);
      returning[it.id] = it;
      J.on(it.b, 'rest', function () {
        drop(it.wrap);
        it.node.classList.remove('lifted');
        if (returning[it.id] === it) delete returning[it.id];
        if (bad && it.node.isConnected) J.wobble(it.node);
      });
    });
  }
  /* ---------- Fingerlupe (DESIGN.md 3) ----------
   * Nur wenn das Blatt nicht scrollt und die Karten eng liegen (handStep < 0,6·cw). Der Finger gleitet waagerecht:
   * die Karte darunter hebt sich (−12 %, ×1,08) und kommt nach vorn, die Nachbarn nach Gauß (σ = 0,8 Kartenabstände).
   * Gerechnet wird mit handStep und dem einmal zu Beginn gemessenen Blatt. Zieht der Finger nach oben, wird aus der
   * Lupe ein Ziehen der Karte unter ihm.
   * Die Hand beschreibt ein Lupen-Geber (info.loupe() → lp oder null): {box, order(), nodes(), step, cw, tap(id), info(id)} –
   * KARMA (karmaLoupe) und Durak (durak-ui.js) teilen sich so dieselbe Lupe. */
  var LOUPE_S2 = 2 * 0.8 * 0.8;
  function loupeOk() {
    return !$('handScroll').classList.contains('scrolls') && handOrder.length > 1 && handStep > 0 && handStep < 0.6 * cardW();
  }
  function karmaLoupe() {
    if (!loupeOk()) return null;
    return { box: $('hand'), order: function () { return handOrder; }, nodes: function () { return handNodes; }, step: handStep, cw: cardW(),
      tap: function (id) { tapCard(id, 'hand'); },
      info: function (id) { var hc = handNodes[id]; return hc ? playInfo(id, hc._card, 'hand') : null; } };
  }
  function loupeStart(e, lp) {
    var hb = rectOf(lp.box);
    press.loupe = { lp: lp, x0: hb.x, cw: lp.cw, step: lp.step, idx: -1, y0: e.clientY, front: null };
    var ns = lp.nodes();
    lp.order().forEach(function (id) { var c = ns[id] && ns[id]._card; if (c) c._magOn = true; });
    loupeMove(e);
  }
  function loupeMove(e) {
    var L = press.loupe, lp = L.lp, order = lp.order(), nodes = lp.nodes(), n = order.length;
    if (!n) return;
    var f = Math.max(0, Math.min(n - 1, (e.clientX - L.x0 - L.cw / 2) / L.step)), i = Math.round(f);
    order.forEach(function (id, j) {
      var hc = nodes[id], c = hc && hc._card, dj = j - f;
      if (!c) return;
      var m = Math.abs(dj) > 3 ? 0 : Math.round(Math.exp(-dj * dj / LOUPE_S2) * 20) / 20;
      if (m === (c._mag || 0)) return;
      c._mag = m;
      c._magOn = true;
      if (c._st != null) liftCard(c, c._st, c._h, c._tbl);
    });
    if (i !== L.idx) {
      if (L.front) L.front.style.zIndex = String(L.front._i + 1);
      L.front = nodes[order[i]] || null;
      if (L.front) L.front.style.zIndex = '200';
      if (L.idx >= 0) { Snd.play('deal', 0, { gain: 0.2 }); if (!Hap.ios()) Hap.fire('tick'); }
      L.idx = i;
    }
    /* nach oben ziehen: die Karte unter dem Finger wird gezogen (nur im eigenen Zug, wie sonst auch) */
    if (L.y0 - e.clientY > 34) {
      var info = lp.info(order[i]);
      if (info && info.canDrag()) {
        loupeEnd(press);
        press.info = info;
        press.x = e.clientX; press.y = e.clientY; press.t = e.timeStamp;
        if (!beginDrag(e)) press.noDrag = true;
        return;
      }
    }
    L.y1 = e.clientY;
  }
  function loupeEnd(p) {
    var L = p.loupe;
    if (!L) return;
    p.loupe = null;
    if (L.front) L.front.style.zIndex = String(L.front._i + 1);
    var ns = L.lp.nodes();
    L.lp.order().forEach(function (id) {
      var c = ns[id] && ns[id]._card;
      if (!c) return;
      c._magOn = false;
      if (c._mag) { c._mag = 0; if (c._st != null) liftCard(c, c._st, c._h, c._tbl); }
    });
  }
  function onMove(e) {
    if (!press || e.pointerId !== press.id) return;
    var dx = e.clientX - press.x, dy = e.clientY - press.y, dist = Math.sqrt(dx * dx + dy * dy);
    press.last = Date.now();
    if (!drag && press.loupe) { loupeMove(e); return; }
    if (!drag) {
      if (dist < 8) return;
      if (!press.far) { press.far = true; if (!press.long) endPress(press); }
      /* Waagerecht über ein enges Blatt gleiten: Fingerlupe statt Ziehen */
      var lp = !press.long && press.info.loupe && Math.abs(dx) > Math.abs(dy) ? press.info.loupe() : null;
      if (lp) { loupeStart(e, lp); return; }
      if (press.noDrag || press.edge || !press.info.canDrag()) { press.noDrag = true; return; }
      /* im wischbaren Blatt hebt nur eine überwiegend senkrechte Bewegung die Karte an */
      if (press.touch && press.info.pan && Math.abs(dy) <= Math.abs(dx) && !press.long) { press.noDrag = true; return; }
      if (!beginDrag(e)) { press.noDrag = true; return; }
    }
    J.move(drag.main, e.clientX, e.clientY, e.timeStamp);
    var t = press.info.target(e.clientX, e.clientY, dist);
    if (press.info.glow) press.info.glow(e.clientX, e.clientY);
    if (t !== drag.over) {
      drag.over = t;
      press.info.hover(t, drag);
      if (t && !Hap.ios()) Hap.fire('tick');   // Magnet-Tick: iPhone kann das in pointermove nicht
    }
  }
  function onUp(e) {
    if (!press || e.pointerId !== press.id) return;
    var p = press, dx = e.clientX - p.x, dy = e.clientY - p.y;
    press = null;
    clearTimeout(p.holdT);
    try { p.info.node.releasePointerCapture(e.pointerId); } catch (err) {}
    if (drag) { drag.ending = true; endDrag(e.clientX, e.clientY, Math.sqrt(dx * dx + dy * dy), false); return; }
    if (p.loupe) {
      /* Loslassen ohne senkrechte Bewegung = Tipp auf die Karte unter dem Finger (Haptik hier synchron im pointerup) */
      var lp0 = p.loupe.lp, lid = Math.abs(e.clientY - p.loupe.y0) < 34 ? lp0.order()[p.loupe.idx] : null;
      loupeEnd(p);
      if (lid) { try { lp0.tap(lid); } catch (err) { console.error(err); } }
      pressDone();
      return;
    }
    var tap = !p.far && !p.long;
    if (tap) {
      if (p.info.lift) { var n = p.info.node; n._press = false; n._long = false; }
      try { p.info.tap(); } catch (err) { console.error(err); }
    }
    endPress(p);
    pressDone();
  }
  function onCancel(e) {
    if (!press || e.pointerId !== press.id) return;
    var p = press;
    press = null;
    if (p.loupe) loupeEnd(p);
    endPress(p);
    if (drag) { drag.ending = true; endDrag(0, 0, 0, true); }
    else pressDone();
  }
  doc.addEventListener('pointermove', onMove);
  doc.addEventListener('pointerup', onUp);
  doc.addEventListener('pointercancel', onCancel);
  /* Ein Tipp irgendwo kürzt laufende Flüge (hurry 4, DESIGN.md 2.10) */
  /* Wer während eines Zugs tippt, will handeln: Der neue Zug-Stand gilt sofort (held los), die Flüge laufen schnell zu Ende.
   * Ein Tisch kann eigene Spiel-Tipps ausnehmen (ownTap, Tartib): die eigene Aktion läuft dann in normalem Tempo. */
  doc.addEventListener('pointerdown', function (e) {
    var ot = cur && cur.stage === 'game' ? tableOf(cur) : null;
    if (J.busy() && !(ot && ot.ownTap && ot.ownTap(e))) J.hurry(4);
    if (held) { held = null; if (cur && cur.stage === 'game' && cur.view) renderGame(); }
  }, true);

  function playInfo(id, node, zone) {
    return {
      id: id, node: node,
      pan: zone === 'hand' && $('handScroll').classList.contains('scrolls'),
      loupe: zone === 'hand' ? karmaLoupe : null,
      canDrag: function () { var d = display(); return !!(d.my && d.my.zone === zone) && cur.view.phase === 'play'; },
      ids: function () { return sel.indexOf(id) >= 0 ? sel.slice() : [id]; },
      nodeFor: myCardNode,
      rotOf: function (c) { return zone === 'hand' && handTf[c] ? handTf[c].r : 0; },
      lift: function (on, long) { pressLift(node, on, long); },
      tap: function () { tapCard(id, zone); },
      /* Layout wird nur zu Beginn des Ziehens gemessen (und bei resize) – nie in pointermove (DESIGN.md 2.1, 10.7) */
      /* Ziel: Finger näher als R = max(90 px, 1,2·Stapelbreite) an der Stapelmitte (wie der Magnet). Weiter weg legt
       * nur ein Wurf (flick) – so legt niemand aus Versehen, der eine Karte nur anhebt, um sie anzusehen. */
      measure: function () {
        var pr = pileBox();
        this.pc = pr.w ? { x: pr.x + pr.w / 2, y: pr.y + pr.h / 2 } : centerOf($('pileTap'));
        this.R = Math.max(90, 1.2 * (pr.w || 60));
      },
      near: function (x, y) {
        var c = this.pc || (this.measure(), this.pc), dx = x - c.x, dy = y - c.y;
        return Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / this.R);
      },
      target: function (x, y, dist) { return dist > 34 && this.near(x, y) > 0 ? 'pile' : null; },
      /* Goldring: Deckkraft und Größe folgen der Nähe (in Stufen von 0,05, damit nicht jede Bewegung neu stylt) */
      glow: function (x, y) {
        var k = Math.round(this.near(x, y) * 20) / 20;
        if (k !== this.k0) { this.k0 = k; $('pileTap').style.setProperty('--near', String(k)); }
      },
      /* Wurf zählt, wenn die Richtung höchstens 35° neben dem Stapel liegt und die Strecke über 40 px ist */
      flick: function (x, y, rel, dist) {
        if (dist < 40) return null;
        var c = this.pc || (this.measure(), this.pc), tx = c.x - x, ty = c.y - y, tl = Math.sqrt(tx * tx + ty * ty), vl = Math.sqrt(rel.vx * rel.vx + rel.vy * rel.vy);
        if (!tl || !vl) return null;
        var cos = (tx * rel.vx + ty * rel.vy) / (tl * vl);
        return cos >= Math.cos(35 * Math.PI / 180) ? 'pile' : null;
      },
      /* Magnet: die Stelle, an der die Karte landen würde */
      magnet: function (cid) {
        var pr = pileBox(), pile = display().pile.concat([cid]);
        return pr.w ? spotRect(pileSpot(pile, pile.length - 1), pr) : null;
      },
      hover: function (t) { $('center').classList.toggle('drop', !!t); },
      drop: function (t, d, rel) { return tryPlay(d.ids, null, d, rel); }
    };
  }
  $('hand').addEventListener('pointerdown', function (e) {
    var hc = e.target.closest ? e.target.closest('.hc') : null;
    if (!hc || !cur || !cur.view) return;
    hideWon();
    startPress(e, playInfo(hc.getAttribute('data-id'), hc._card, 'hand'));
  });
  $('myTable').addEventListener('pointerdown', function (e) {
    var c = e.target.closest ? e.target.closest('.card') : null;
    if (!c || !cur || !cur.view) return;
    hideWon();
    if (c.hasAttribute('data-down')) {
      var slot = +c.getAttribute('data-down');
      startPress(e, { id: null, node: c, pan: false, canDrag: function () { return false; }, tap: function () { doFlip(slot); } });
    } else startPress(e, playInfo(c.getAttribute('data-card'), c, 'up'));
  });
  /* ---------- Lupe auf dem Ablagestapel (DESIGN.md 3, langes Drücken) ----------
   * 380 ms ohne Bewegung auf dem Stapel: Die obersten 6 Karten fächern groß darüber auf, solange der Finger liegt;
   * beim Loslassen gleiten sie zurück. Der Klick danach legt nichts (sonst würde eine gewählte Karte gelegt). */
  var pileLupe = null, lupeAte = 0;
  function lupeOpen(p) {
    var d = display(), pile = d.pile.slice(-6), pr = pileBox();
    if (!pile.length || !pr.w || drag || press) return;
    p.open = true;
    var layer = $('fx'), n = pile.length, mid = (n - 1) / 2, W = window.innerWidth, Hh = window.innerHeight;
    var cw = Math.min(pr.w * 1.45, W * 0.27), ch = cw * 1.4, gap = Math.min(cw * 0.62, (W - 24 - cw) / Math.max(1, n - 1));
    var cy = pr.y + pr.h / 2 - ch * 0.55;
    if (cy - ch / 2 < rectOf($('table')).y + 8) cy = pr.y + pr.h / 2;   // quer: kein Platz darüber → mittig
    cy = Math.min(cy, Hh - ch / 2 - 8);
    var dim = el('div', 'spot lupe-dim');
    layer.appendChild(dim);
    J.tween(J.body(dim, { o: 0 }, { fx: true }), { o: 1 }, { dur: 140 });
    p.dim = dim;
    p.cards = pile.map(function (id, k) {
      var node = pileNodes[id], from = spotRect(node && node._spot, pr);
      var w = J.card(cardFace(id), cw, null, layer), t = k - mid;
      var to = { x: W / 2 + t * gap - cw / 2, y: cy - ch / 2 + t * t * 3, w: cw, h: ch, r: t * 5 };
      J.fly(w, from, to, { dur: 220, delay: k * 18, arc: 0, spin: 0, land: 0.4, keep: true });
      return { w: w, from: from };
    });
    Snd.play('deal', 0, { gain: 0.35 });
    if (!Hap.ios()) Hap.fire('tick');
  }
  function lupeClose(p) {
    if (!p.open) return;
    p.open = false;
    lupeAte = Date.now();
    (p.cards || []).forEach(function (c, k) {
      J.fly(c.w, null, c.from, { dur: 180, delay: (p.cards.length - 1 - k) * 12, arc: 0, spin: 0, land: 0 });
    });
    var dim = p.dim;
    if (dim && dim._jb) J.tween(dim._jb, { o: 0 }, { dur: 160 }).then(function () { drop(dim); });
  }
  $('pileTap').addEventListener('pointerdown', function (e) {
    if (!cur || !cur.view || cur.view.phase !== 'play' || drag || press || pileLupe) return;
    var p = { id: e.pointerId, x: e.clientX, y: e.clientY, open: false };
    p.t = setTimeout(function () { if (pileLupe === p) lupeOpen(p); }, 380);
    pileLupe = p;
  });
  function lupeEnd(e) {
    var p = pileLupe;
    if (!p || e.pointerId !== p.id) return;
    if (e.type === 'pointermove') {
      if (p.open) return;
      var dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (dx * dx + dy * dy < 64) return;
    }
    clearTimeout(p.t);
    pileLupe = null;
    lupeClose(p);
  }
  doc.addEventListener('pointermove', lupeEnd);
  doc.addEventListener('pointerup', lupeEnd);
  doc.addEventListener('pointercancel', lupeEnd);
  doc.addEventListener('click', function (e) {
    if (lupeAte && Date.now() - lupeAte < 450 && e.target.closest && e.target.closest('#pileTap')) { e.stopPropagation(); e.preventDefault(); }
    lupeAte = 0;
  }, true);
  function swapPress(e) {
    var c = e.target.closest ? e.target.closest('.card') : null;
    if (!c || !swapEditable()) return;
    var id = c.getAttribute('data-card'), zone = c.getAttribute('data-zone'), hot = null;
    startPress(e, {
      id: id, node: c, pan: false,
      canDrag: swapEditable,
      ids: function () { return [id]; },
      nodeFor: function () { return c; },
      tap: function () { swapTap(id); },
      measure: function () {
        var list = $(zone === 'hand' ? 'swUp' : 'swHand').children, rs = [];
        for (var i = 0; i < list.length; i++) rs.push({ id: list[i].getAttribute('data-card'), r: list[i].getBoundingClientRect() });
        this.rs = rs;
      },
      target: function (x, y) {
        if (!this.rs) this.measure();
        for (var i = 0; i < this.rs.length; i++) {
          var r = this.rs[i].r;
          if (x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 12 && y <= r.bottom + 12) return this.rs[i].id;
        }
        return null;
      },
      hover: function (t) {
        if (hot) hot.classList.remove('drop');
        hot = t ? $('swap').querySelector('.card[data-card="' + t + '"]') : null;
        if (hot) hot.classList.add('drop');
      },
      drop: function (t, d) {
        var wraps = {};
        d.items.forEach(function (it) { wraps[it.id] = it.wrap; it.node.classList.remove('lifted'); });
        Hap.fire('tap');
        swapMorph([id, t], function () { setSwap(id, t); }, wraps);
        return true;
      }
    });
  }
  $('swUp').addEventListener('pointerdown', swapPress);
  $('swHand').addEventListener('pointerdown', swapPress);


  /* ---------- Knöpfe ---------- */

  function on(id, fn) { $(id).addEventListener('click', fn); }
  on('btnCreate', doCreate);
  on('btnEmptyCreate', doCreate);
  on('btnLink', function () { var c = hashCode(); if (c) joinCode(c); });
  on('btnCode', openCode);
  on('btnLobbies', openRooms);
  on('nameChip', function () { askName(null); });
  on('btnNameOk', nameOk);
  on('roomList', joinListed);
  on('btnResume', doResume);
  on('btnConBack', function () { session.leave(); });
  on('btnStart', function () { session.lobby({ op: 'start' }); });
  on('btnUndo', function () {
    if (!swapEditable() || !swapPrev) return;
    var p = myPlayer(), ids = [swapPrev.hand, p.up[swapPrev.up]];
    swapMorph(ids, function () { swapPrev = null; swapSel = null; renderSwap(); });
  });
  on('btnReady', readyButton);
  on('btnHelp', function () {
    help = !help;
    sSet(LS, 'karma.help', help ? '1' : '0');
    body.classList.toggle('no-help', !help);
    renderSettings();
    if (cur && cur.stage === 'game') renderAll();
    toast(help ? 'Spielhilfe an: Du siehst, welche Karten passen' : 'Spielhilfe aus: keine Hinweise, keine grauen Karten');
  });
  on('btnGlow', function () {
    glow = !glow;
    sSet(LS, 'karma.glow', glow ? '1' : '0');
    renderSettings();
    if (glow) flashEdge();
  });
  on('btnTick', function () { Snd.setTick(!Snd.tick()); renderSettings(); Snd.play('tick'); });
  on('btnHum', function () { Snd.setHum(!Snd.hum()); renderSettings(); if (Snd.hum()) toast('Brummt leise, wenn es ganz knapp wird'); });
  on('btnEmo', function () { if (!Emo) return; Emo.setShown(!Emo.shown()); renderSettings(); Snd.play('emoPop'); });
  on('segChime', function (e) {
    var b = e.target.closest ? e.target.closest('button') : null;
    if (!b) return;
    Snd.setChime(b.getAttribute('data-chime'));
    renderSettings();
    Snd.turn();   // gleich vorspielen
  });
  on('segHap', function (e) {
    var b = e.target.closest ? e.target.closest('button') : null;
    if (!b) return;
    Hap.setLevel(parseInt(b.getAttribute('data-hap'), 10));
    renderSettings();
    Hap.fire('turn');
  });
  $('lobbyOpts').addEventListener('click', pickRoomOpt);
  $('menuOpts').addEventListener('click', pickRoomOpt);
  function pickDesign(e) {
    var b = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!b || !cur || !cur.isHost) return;
    Hap.fire('tick');
    session.lobby({ op: 'design', table: b.getAttribute('data-table'), cards: b.getAttribute('data-cards') });
  }
  buildDesignPick($('lobbyDesign'));
  buildDesignPick($('menuDesign'));
  on('btnMute', function () {
    Snd.setMute(!Snd.muted());
    renderSettings();
    Snd.play('place');
  });
  $('rngVol').addEventListener('input', function () { Snd.setVol(this.value / 100); });
  $('rngVol').addEventListener('change', function () { Snd.setVol(this.value / 100); Snd.play('place'); });
  $('rngVolTurn').addEventListener('input', function () { Snd.setGroupVol('turn', this.value / 100); });
  $('rngVolTurn').addEventListener('change', function () { Snd.setGroupVol('turn', this.value / 100); Snd.play(Snd.chime() === 'aus' ? 'glocke' : Snd.chime()); });
  $('rngVolCards').addEventListener('input', function () { Snd.setGroupVol('cards', this.value / 100); });
  $('rngVolCards').addEventListener('change', function () { Snd.setGroupVol('cards', this.value / 100); Snd.play('place'); });
  if ($('rngVolFx')) {
    $('rngVolFx').addEventListener('input', function () { Snd.setGroupVol('fx', this.value / 100); });
    $('rngVolFx').addEventListener('change', function () { Snd.setGroupVol('fx', this.value / 100); Snd.play('chord'); });
  }
  if ($('segMotion')) on('segMotion', function (e) {
    var b = e.target.closest ? e.target.closest('button') : null;
    if (!b) return;
    J.setCalm(b.getAttribute('data-motion') === 'ruhig');
    Hap.fire('tick');
    renderSettings();
  });
  on('btnPickup', askPickup);
  on('btnBack', awayTap);
  on('btnPlay', playButton);
  on('pileTap', playSelection);
  /* Die Rangliste erscheint mitten im Spiel: Ein Tipp, der noch einer Karte galt, darf keinen Knopf auslösen. */
  function overReady() { return Date.now() - overAt > 1100; }
  on('btnRematch', function () { if (overReady()) askRematch(); });
  on('btnMenuRematch', askRematch);
  on('btnDoneRematch', askRematch);
  on('btnWonRematch', askRematch);
  on('btnWonClose', hideWon);
  on('btnToLobby', function () { if (overReady()) session.lobby({ op: 'toLobby' }); });
  on('btnMenuLobby', function () {
    confirmBox('Zurück zur Lobby?', 'Die laufende Runde wird für alle beendet.', 'Zur Lobby', function () {
      closeSheet();
      session.lobby({ op: 'toLobby' });
    });
  });
  on('btnLeave', askLeave);
  on('btnGiveUp', askGiveUp);
  on('btnMenuGiveUp', askGiveUp);
  on('cfNo', closeConfirm);
  on('cfYes', function () { var f = cfCb; closeConfirm(); if (f) f(); });
  /* Plätze: „+“ holt einen Bot, Tipp auf einen Mitspieler fragt, ob er gehen soll (nur Host, nur in der Lobby) */
  on('lobbyList', function (e) {
    if (!cur || !cur.isHost || !cur.lobby) return;
    var a = e.target.closest('[data-add]'), k = e.target.closest('[data-kick]');
    if (a) {
      if (!session.lobby({ op: 'addBot' })) { J.wobble(a); Hap.fire('bad'); return; }
      Hap.fire('tick');
      Snd.play('deal');
    } else if (k) {
      var seat = +k.getAttribute('data-kick'), p = cur.lobby.players[seat];
      if (!p) return;
      Hap.fire('tick');
      if (p.bot) { session.lobby({ op: 'kick', seat: seat }); return; }
      confirmBox(shownName(p.name) + ' entfernen?', 'Mit diesem Gerät kann ' + shownName(p.name) + ' dann nicht wieder beitreten.', 'Entfernen', function () {
        var q = cur && cur.lobby && cur.lobby.players[seat];
        if (q && q.name === p.name) session.lobby({ op: 'kick', seat: seat });
      }, true);
    }
  });
  on('gameBanner', openGamePick);
  on('gameTiles', pickGame);
  buildGameTiles();
  on('segRules', function (e) {
    var b = e.target.closest ? e.target.closest('button') : null;
    if (b) { Hap.fire('tick'); showRules(b.getAttribute('data-rules')); }
  });
  on('menuList', function (e) {
    var b = e.target.closest('[data-auto]');
    if (b) askAuto(+b.getAttribute('data-auto'), b.getAttribute('data-on') === '1');
  });
  on('table', function (e) {
    var o = e.target.closest('.opp');
    if (!o || !cur || !cur.isHost || !cur.lobby) return;
    var seat = +o.getAttribute('data-seat'), p = cur.lobby.players[seat];
    if (!p || p.bot || p.left) return;
    if (p.auto) askAuto(seat, false);
    else if (p.online === false) askAuto(seat, true);
  });
  doc.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-act]') : null;
    if (t) {
      var a = t.getAttribute('data-act');
      if (a === 'menu') openSheet('sheetMenu');
      else if (a === 'rules') openRules();
      else if (a === 'settings') openSheet('sheetSet');
      else if (a === 'share') shareLink();
      else if (a === 'close') closeSheet(true);
      return;
    }
    if (e.target.hasAttribute && e.target.hasAttribute('data-sheet')) closeSheet(true);
  });
  $('inName').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); nameOk(); } });
  $('inName').addEventListener('input', function () { nameErr(''); });
  $('inCode').addEventListener('input', onCodeInput);
  $('inCode').addEventListener('focus', function () { $('codeBoxes').classList.add('focus'); });
  $('inCode').addEventListener('blur', function () { $('codeBoxes').classList.remove('focus'); });
  $('inCode').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    var c = this.value;
    if (c.length === 5) joinCode(c);
    else { J.wobble($('codeBoxes')); codeErr('Der Raumcode hat 5 Zeichen.'); }
  });
  $('linkOut').addEventListener('focus', function () { try { this.select(); } catch (e) {} });
  /* iOS lässt die Seite nach dem Schließen der Tastatur manchmal verschoben stehen */
  function resetScroll() { setTimeout(function () { try { window.scrollTo(0, 0); } catch (e) {} }, 60); }
  $('inName').addEventListener('blur', resetScroll);
  $('inCode').addEventListener('blur', resetScroll);
  window.addEventListener('hashchange', function () {
    var c = hashCode();
    if (c && (!cur || cur.stage === 'idle')) syncStartBtns();
  });

  /* ---------- Gerät: kein Scrollen/Zoomen der Seite, Aufwachen, Größe ---------- */

  doc.addEventListener('touchmove', function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('.scrolly, .scrollx, textarea')) return;
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  doc.addEventListener('gesturestart', function (e) { e.preventDefault(); });
  doc.addEventListener('dblclick', function (e) { e.preventDefault(); });
  doc.addEventListener('contextmenu', function (e) {
    if (e.target && e.target.closest && e.target.closest('input, textarea, .rules-text, .code-big')) return;
    e.preventDefault();
  });
  /* ---------- Dunkelmodus-Erweiterungen (Noir, Dark Reader …) ----------
   * Sie schreiben die Farben der Seite um und entfernen Hintergrundbilder; abstellen lässt sich das von der Seite aus nicht
   * zuverlässig. Deshalb: am Messpunkt #dmProbe nachsehen, ob seine festen Farben noch stimmen, und sonst sagen, woran es liegt. */
  var dmOff = false;
  function dmAltered() {
    var p = $('dmProbe');
    if (!p || !window.getComputedStyle) return false;
    var cs = getComputedStyle(p);
    var rgb = function (v) { var m = /(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(v || ''); return m ? m[1] + ',' + m[2] + ',' + m[3] : ''; };
    if (rgb(cs.backgroundColor) !== '249,236,192' || rgb(cs.color) !== '30,42,120') return true;
    if (!/url\(/.test(cs.backgroundImage || '')) return true;
    return !!(cs.filter && cs.filter !== 'none') || !!(getComputedStyle(doc.documentElement).filter || '').replace('none', '');
  }
  function dmCheck() {
    var bad = false;
    try { bad = dmAltered(); } catch (e) { bad = false; }
    $('dmNote').hidden = dmOff || !bad;
  }
  $('dmOk').addEventListener('click', function () { dmOff = true; dmCheck(); });
  // Erweiterungen greifen oft erst kurz nach dem Laden ein – und wieder, wenn man sie umschaltet
  [300, 1500, 4000, 9000].forEach(function (ms) { setTimeout(dmCheck, ms); });

  function wake() {
    try { session.wake(); } catch (e) {}
    syncWakeLock();
    syncWatch();
    if (watcher) watcher.kick();
    setTimeout(dmCheck, 600);
  }
  doc.addEventListener('visibilitychange', function () {
    if (doc.visibilityState === 'visible') { Snd.resume(); wake(); }
    else { J.finishAll(); syncWakeLock(); syncWatch(); }
  });
  window.addEventListener('pageshow', wake);
  window.addEventListener('online', wake);
  var resizeTimer = 0, wasWide = isWide();
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      cwCache = 0;
      if (drag && drag.info.measure) drag.info.measure();
      if (body.getAttribute('data-screen') === 'game' && cur && cur.view) {
        if (tableOf(cur)) { wasWide = isWide(); tableOf(cur).resize(); return; }
        if (isWide() !== wasWide) { wasWide = isWide(); renderAll(); }   // Hoch ↔ quer: die Gegner sitzen anders
        layoutHand();
      }
    }, 60);
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  /* ---------- Durak-Tisch (durak-ui.js) und Naurang-Tisch (naurang-ui.js) ----------
   * Bekommen die Werkzeuge dieser Datei (K); KARMA-Zustand (sel, opt, ov …) bleibt davon unberührt. */
  var KT = {
    $: $, el: el, clear: clear, drop: drop, rectOf: rectOf, flatRect: flatRect, svgUse: svgUse, suitSvg: suitSvg,
    cardFace: cardFace, cardBack: cardBack, J: J, Snd: Snd, Hap: Hap, toast: toast, avatarHue: avatarHue,
    tallyNode: tallyNode, winsOf: winsOf, startPress: startPress, liftCard: liftCard, pressLift: pressLift,
    session: function () { return session; }, snapCount: function () { return snapCount; },
    help: function () { return help; }, glow: function () { return glow; }, isWide: isWide,
    askRematch: askRematch, askAuto: askAuto,
    lsGet: function (k) { return sGet(LS, k); }, lsSet: function (k, v) { sSet(LS, k, v); },
    emoSuggest: function (ks, seat, delay) { emoSuggest(ks, seat, delay); },
    emoCover: function () { if (Emo) Emo.cover(); }, emoClose: function () { if (Emo) Emo.close(); }, emoTurn: function () { if (Emo) Emo.turn(); },
    toastClear: function () { clearTimeout(toastTimer); $('toast').classList.remove('show'); },
    ghost: ghostHand, ghostStop: ghostStop, clock: function () { return session.clock ? session.clock() : null; },
    startText: startText, nameOf: nameOf, turnGlow: function () { return $('turnGlow'); }
  };
  function kitFor(screen) {
    var k = {};
    for (var q in KT) k[q] = KT[q];
    k.tension = function (lv) { setTension(lv, $(screen)); };
    return k;
  }
  var DK = window.DurakTisch ? window.DurakTisch(kitFor('durak')) : null;
  var NR = window.NaurangTisch ? window.NaurangTisch(kitFor('naurang')) : null;
  var TT = window.TartibTisch ? window.TartibTisch(kitFor('tartib')) : null;   // Tartib-Tisch (tartib-ui.js, DESIGN.md 13)
  var TABLES = [DK, NR, TT].filter(Boolean);
  /* Welcher eigene Tisch zeigt diesen Stand? (null: KARMA) */
  function tableOf(s) {
    for (var i = 0; i < TABLES.length; i++) if (TABLES[i].owns(s)) return TABLES[i];
    return null;
  }

  /* ---------- Emoji-Reaktionen (emo.js, DESIGN.md 7) ----------
   * Gleich für KARMA und Durak; wo die Plätze sind, sagt der jeweilige Tisch (KARMA: Panels, Durak: Chips). */
  function emoSuggest(ks, seat, delay) { if (Emo) Emo.suggest(ks, seat, delay); }
  function karmaSpot(seat) {
    var v = cur && cur.view;
    if (!v || seat == null || seat < 0 || !v.players[seat]) return null;
    var node = seat === v.you ? ($('mine').classList.contains('done') ? $('donePanel') : $('myTable')) : oppPanelNode(seat);
    var r = node ? rectOf(node) : null;
    if (!r || !r.w) return null;
    /* ly: Ein Wurf auf mich landet knapp über meiner Auslage, nicht auf ihren Karten */
    return { x: r.x + r.w / 2, y: r.y + r.h / 2, r: Math.min(r.w, r.h) / 2, ly: seat === v.you ? r.y - 14 : null };
  }
  var Emo = window.KarmaEmo ? window.KarmaEmo({
    J: J, Snd: Snd, Hap: Hap, el: el, drop: drop, rectOf: rectOf,
    lsGet: function (k) { return sGet(LS, k); }, lsSet: function (k, v) { sSet(LS, k, v); },
    session: function () { return session; },
    button: function () {
      if (!cur || cur.stage !== 'game' || !cur.view || body.getAttribute('data-screen') !== 'game') return null;
      var b = tableOf(cur) ? tableOf(cur).emoBtn() : $('over').classList.contains('open') ? $('overEmo') : $('emoBtn');
      return b && b.offsetParent ? b : null;
    },
    me: function () { return cur && cur.view ? cur.view.you : -1; },
    /* Bin ich gerade dran? Dann keine Vorschlags-Chips (sie lägen über Hand oder Auslage) */
    busy: function () { return myTurnIn(cur) || myTurnIn(queue[queue.length - 1]); },
    avoid: function () { return tableOf(cur) ? tableOf(cur).avoid() : []; },
    sugAt: function (sheet) { var t = tableOf(cur); return t && t.sugAt ? t.sugAt(sheet) : null; },
    hold: function (seat) { var t = tableOf(cur); return t && t.emoHold ? t.emoHold(seat) : 0; },
    spot: function (seat) { return tableOf(cur) ? tableOf(cur).spot(seat) : karmaSpot(seat); },
    targets: function () {
      if (tableOf(cur)) return tableOf(cur).targets();
      var v = cur && cur.view, out = [];
      if (!v) return out;
      v.players.forEach(function (q, s) { if (s === v.you) return; var c = karmaSpot(s); if (c) { c.seat = s; out.push(c); } });
      return out;
    },
    hit: function (seat) {
      if (tableOf(cur)) { tableOf(cur).hit(seat); return; }
      var n = oppPanelNode(seat);
      if (n && !J.reduced()) J.kick(J.body(n), { r: 110 }, 'wobble');
    }
  }) : null;

  /* ---------- Los ---------- */

  (function init() {
    body.classList.toggle('no-help', !help);
    session = N.createSession({ engine: E, storage: storage, transport: netKind, onUpdate: onSnap, announce: true,
      onEmo: function (e) { if (Emo) Emo.got(e); } });
    cur = session.snap;
    renderAll();
    if (soloOnly) startError(SOLO_NOTE);
    if (sGet(SS, N.STORE_KEY)) {
      try { session.resume(); } catch (e) { console.error(e); }
    }
  })();

  window.KarmaApp = { session: session, snap: function () { return cur; }, net: netKind, debug: function () { return session.debug(); } };
})();
