# Bilder für Naurang und Tartib (Google Flow, Nano Banana Pro, 04.12.2026)

Flow-Projekt „Dec 04 - 01:18“, je Motiv 4 Varianten, beste in 2K geladen. Originale liegen unter `art/` (per .gitignore ausgeschlossen).

| Datei | Spiel | Format | Inhalt |
|---|---|---|---|
| `tisch-suzani.jpg` | Naurang | 1536×2752 | Suzani-Stickdecke, cremefarbene ruhige Mitte, Granatapfel-/Tulpenbordüre, Schale mit Maulbeeren/Pistazien oben rechts, Messingteller mit Granatapfelkernen unten links |
| `tisch-drachen.jpg` | Tartib | 1536×2752 | Kabuler Lehmdach, ruhige ockerfarbene Mitte, Drachenspule + Papierdrachen (Magenta/Grün) oben rechts, Kelim mit Fransen unten links |
| `figuren-lapis.jpg` | Naurang | 2400×1792, 3×2 mit feinen Gitterlinien | oben König (Lapis-Gewand, Zepter), Dame (Tulpen), Bube (Falkner); unten Ass-Medaillon (12-Stern), Sieger-Rosette (neun Bänder), Siegel (Granatapfel) |
| `figuren-kaschi.jpg` | Tartib | 2400×1792, Figuren frei auf cremeweißer Kachel | oben König (Schnurrbart, Krone), Dame (türkises Kopftuch, Vogel), Bube (mit Drachen); unten Ass-Stern, zerrissener Drachen (Verlierer-Motiv), Siegel (Sonne über Wasser) |
| `rueck-lapis.jpg` | Naurang | 1792×2400, Karte mit hellem Rand | Girih-Sternmuster, Gold auf Lapisblau |
| `rueck-kaschi.jpg` | Tartib | 1792×2400, Karte mit weißem Rand | Kachelmuster Türkis/Kobalt mit weißen Achtsternen |

Zuschnitt wie bei Miniatur/Lubok (`zuschnitt.sh`): Tische → `t-suzani`, `t-drachen` + Vorschau `s-t-…`; Figuren → `c-lapis-{k,q,j,a}`, `c-lapis-rosette` (Sieger-Motiv, jpg + freigestellt png), `c-lapis-seal`; `c-kaschi-{k,q,j,a}`, `c-kaschi-kite` (Verlierer-Motiv, jpg + png, dazu `c-kaschi-kite-l.png` 360 px für die Schlusskarte), `c-kaschi-seal`; Rückseiten → `c-<satz>-back`; Vorschau `s-c-<satz>`.

Designs je Spiel (Vorschlag): Naurang Tische [suzani, teehaus, ruhig, dunkel], Karten [lapis, miniatur, klassik, onyx]; Tartib Tische [drachen, teehaus, ruhig, dunkel], Karten [kaschi, miniatur, klassik, onyx]. Endkarte: Naurang zeigt beim Sieger die Rosette (Suzani-Tisch), Tartib beim Verlierer den zerrissenen Drachen (Drachen-Tisch), sonst Stempel.

## Prompts

- Suzani: Top-down photograph of a low wooden floor table in an Afghan home covered with a hand-embroidered suzani cloth: a large calm field of warm undyed cream cotton fills the middle with only a faint, very low-contrast stitched texture, a richly embroidered border of pomegranates, tulips and vines in saffron, madder red, indigo and leaf green silk runs only along the image edges, at the top right corner a small blue and white ceramic bowl with dried mulberries and green pistachios partly in frame, at the bottom left corner a few pomegranate seeds on a small engraved brass plate partly in frame, warm afternoon light from the upper left, soft gentle shadows, cozy and colorful yet calm, the center 60 percent of the image is calm and even with no objects, 9:16 portrait, no text, no letters, no numbers, no logos, no watermark, no playing cards, no people, no hands
- Drachen: Top-down photograph of a flat traditional rooftop in Kabul made of smooth sun-warmed clay and straw plaster, a large calm, even, light ochre clay surface fills the center with only a fine, very low-contrast texture and no objects, at the top right corner a traditional wooden kite string spool wound with colorful string and the corner of a bright paper kite in magenta and green tissue paper partly in frame, at the bottom left corner the edge of a woven kilim mat with a red and indigo geometric pattern partly in frame, low golden late afternoon light from the upper left, soft long shadows only at the edges, nostalgic childhood mood, warm and calm, the center 60 percent of the image is calm and even, 9:16 portrait, (+ Standard-Verbote)
- Lapis-Figuren (4:3): Sheet of six illustrations in a 3 by 2 grid on a pure white background … Herat school illuminated manuscript: precise fine ink linework, flat areas of deep lapis lazuli blue, saffron yellow and soft rose with delicate gold leaf accents … Top row: king in lapis blue robe with tall gold-trimmed cap, queen with embroidered shawl and red tulips, young jack falconer. Bottom row: round ace medallion with twelve-pointed star, winner's rosette of nine colored silk ribbons, round seal with a pomegranate.
- Kaschi-Figuren (4:3): … hand-painted glazed ceramic tiles from Herat and Istalif: cobalt blue, turquoise and white glaze with thin manganese brown outlines and touches of warm yellow … Top row: cheerful king with curled moustache and small crown, queen in turquoise headscarf with a songbird, young jack holding a paper kite string. Bottom row: ace emblem with eight-pointed star, torn paper kite tangled in its string, turquoise seal with a radiant sun.
- Lapis-Rückseite (3:4): symmetrical Central Asian geometric girih star pattern with fine gold lines on deep lapis lazuli blue, small ivory and saffron details, narrow ivory border …
- Kaschi-Rückseite (3:4): symmetrical pattern of hand-painted turquoise and cobalt blue glazed ceramic tiles with white eight-pointed stars and small warm yellow details, Istalif pottery style, glossy glaze with subtle fine crackle, narrow white border …

## Einbau-Hinweise aus dem Regelbau (04.12.2026)

- net.js: `gameOf()`/`engineOf()`/`GAMES`/`DECKS_NOW` um `naurang` und `tartib` erweitern. Vorschläge:
  - `naurang: {max: 7 (je Stufe 7/6/5), decks: ['auto',1,1.5,2], start: ['after','random','set']}`, Vorgabe `after` mit dem letzten Startplatz (reihum).
  - `tartib: {max: 8, decks: ['auto',1,1.5,2], start: ['loser','after','random','set']}`.
- `'after'`: Die Engine rechnet selbst +1. Wie im Durak-Zweig muss net den Verliererplatz senden (Naurang: den letzten Startplatz), nicht `st.seat`.
- Uhr: Naurang hat `g.turnSeq`. `armClock` muss `(g.turnSeq != null ? g.turnSeq : g.seq)` als Schlüssel nehmen, sonst gilt die Zugzeit pro Schritt statt pro Zug. Bei Tartib ist die Uhr pro Aktion gewollt.
- Naurang `autoAction` liefert `{t:'auto'}` (ganzer Restzug in einer Aktion, `ev.steps`).
- Tartib: Pflicht-Legen heißt `ev.forced`, weil net.js `ev.auto` für den Zeitablauf setzt. `out`/`over` tragen die letzte Karte in `ev.act`/`card`/`to`.
- 1,5 Decks:
  - Tartib nimmt Herz und Karo eines zweiten Decks (78 Karten). Die KARMA-Mischung lässt Partien hängen, weil es Zusatzkarten ohne eigene 2 gibt.
  - Naurang nimmt Herz und Pik ein zweites Mal (Entscheidung des Nutzers, 04.12.2026, wie in NAURANG.md simuliert). Mit der KARMA-Mischung dauerten Schwer und Sehr schwer zu dritt mit den Bots 17–30 % länger (Sehr schwer: 17,9 statt 13,5 Runden).
- Strichliste: Naurang zählt Siege (`tallyKind 'wins'`), Tartib Verlierer wie Durak.
