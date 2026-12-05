#!/bin/sh
# Schneidet die Originalbilder aus art/ für das Spiel zu (macOS, braucht nur sips). Aufruf: sh art/zuschnitt.sh
cd "$(dirname "$0")/.." || exit 1
O=src/img; mkdir -p $O
TMP=$(mktemp -d)
# crop <quelle> <x> <y> <breite> <höhe> <ziel> <zielbreite> <zielhöhe> <qualität> [weißpunkt]
# Mit einem Weißpunkt als letztem Wert wird der Papiergrund weiß gerechnet (art/papier.py), für Bilder, die im Spiel aufs Kartenpapier gelegt werden.
crop() {
  sips -c "$5" "$4" --cropOffset "$3" "$2" "art/$1" --out "$TMP/c.png" -s format png >/dev/null 2>&1
  IN="$TMP/c.png"
  if [ -n "${10}" ]; then
    sips -s format bmp "$TMP/c.png" --out "$TMP/c.bmp" >/dev/null 2>&1
    python3 art/papier.py "$TMP/c.bmp" "$TMP/w.bmp" "${10}" || exit 1
    IN="$TMP/w.bmp"
  fi
  sips -z "$8" "$7" "$IN" -s format jpeg -s formatOptions "$9" --out "$O/$6" >/dev/null 2>&1
}
# Freisteller als PNG mit Transparenz (Weiß wird durchsichtig, art/alpha.py): für Motive, die frei auf dem Tisch liegen
# freistellen <quelle> <x> <y> <breite> <höhe> <ziel.png> <zielbreite> <zielhöhe> [weißpunkt] [punkte]
# Vom Motiv umschlossenes Papier wird ab 4 % der Bildfläche auch durchsichtig (die große Schlaufe der Drachenschnur),
# kleinere umschlossene Flächen bleiben deckend (das Innere des Teeglases, das weiße Papier im Drachen). Kleine Flächen,
# die trotzdem Grund sind, nennt [punkte]: „x,y x,y …“ als Bruchteile von Breite und Höhe (gilt für jede Zielgröße).
freistellen() {
  sips -c "$5" "$4" --cropOffset "$3" "$2" "art/$1" --out "$TMP/f.png" -s format png >/dev/null 2>&1
  sips -z "$8" "$7" "$TMP/f.png" -s format bmp --out "$TMP/f.bmp" >/dev/null 2>&1
  python3 art/alpha.py "$TMP/f.bmp" "$O/$6" "${9:-0.95}" 0.04 "${10}" || exit 1
}
# Tische (alle hochkant 9 : 16; Qualität so, dass jedes Bild unter 300 kB bleibt)
for t in stahl hof nacht boss; do sips -z 1720 960 -s format jpeg -s formatOptions 62 "art/tisch-$t.jpg" --out "$O/t-$t.jpg" >/dev/null 2>&1; done
for t in ruhig dunkel teehaus datscha suzani drachen; do
  case $t in ruhig|datscha) q=40 ;; teehaus) q=42 ;; suzani|drachen) q=44 ;; *) q=60 ;; esac
  sips -z 1720 960 -s format jpeg -s formatOptions $q "art/tisch-$t.jpg" --out "$O/t-$t.jpg" >/dev/null 2>&1
done
# Figuren: Boss = König, Queen = Dame, Runner = Bube, Dealer = schwarzer Joker, Wärter = roter Joker, Emblem = Ass
crop figuren-hood.jpg   13   9 644 728 c-hood-k.jpg 340 384 70
crop figuren-hood.jpg  678   9 644 728 c-hood-q.jpg 340 384 70
crop figuren-hood.jpg 1343   9 644 728 c-hood-j.jpg 340 384 70
crop figuren-hood.jpg   13 756 644 728 c-hood-jb.jpg 340 384 70
crop figuren-hood.jpg  678 756 644 728 c-hood-jr.jpg 340 384 70
crop figuren-hood.jpg 1343 756 644 728 c-hood-a.jpg 340 384 70
crop figuren-schwarz.jpg    5   4 652 734 c-schwarz-k.jpg 340 382 70
crop figuren-schwarz.jpg  674   4 652 734 c-schwarz-q.jpg 340 382 70
crop figuren-schwarz.jpg 1342   4 652 734 c-schwarz-j.jpg 340 382 70
crop figuren-schwarz.jpg    5 754 652 734 c-schwarz-jb.jpg 340 382 70
crop figuren-schwarz.jpg  674 754 652 734 c-schwarz-jr.jpg 340 382 70
crop figuren-schwarz.jpg 1342 754 652 734 c-schwarz-a.jpg 340 382 70
crop figuren-stift.jpg   44  30 610 660 c-stift-k.jpg 340 368 70 0.88
crop figuren-stift.jpg  682  30 610 660 c-stift-q.jpg 340 368 70 0.88
crop figuren-stift.jpg 1364  35 610 660 c-stift-j.jpg 340 368 70 0.88
crop figuren-stift.jpg   40 770 610 660 c-stift-jb.jpg 340 368 70 0.88
crop figuren-stift.jpg  715 770 610 660 c-stift-jr.jpg 340 368 70 0.88
crop figuren-stift.jpg 1354 790 610 660 c-stift-a.jpg 340 368 70 0.88
crop figuren-tattoo.jpg   30  18 448 494 c-tattoo-k.jpg  340 375 74 0.955
crop figuren-tattoo.jpg  523  18 448 494 c-tattoo-q.jpg  340 375 74 0.955
crop figuren-tattoo.jpg 1022  18 448 494 c-tattoo-j.jpg  340 375 74 0.955
crop figuren-tattoo.jpg   31 563 448 492 c-tattoo-jb.jpg 340 373 74 0.955
crop figuren-tattoo.jpg  526 563 448 492 c-tattoo-jr.jpg 340 373 74 0.955
crop figuren-tattoo.jpg 1024 584 448 494 c-tattoo-a.jpg  340 375 74 0.955
# Klassik: Holzschnitt-Vignetten auf einem Papierbogen (Zellen 575 × 782, Linien bei x 922/1498, y 893); Weißpunkt wegen Licht und Schatten
crop figuren-klassik.jpg  383  215 500 565 c-klassik-k.jpg  340 384 72 0.9
crop figuren-klassik.jpg  960  215 500 565 c-klassik-q.jpg  340 384 72 0.9
crop figuren-klassik.jpg 1534  215 500 565 c-klassik-j.jpg  340 384 72 0.9
crop figuren-klassik.jpg  385 1003 500 565 c-klassik-jb.jpg 340 384 72 0.9
crop figuren-klassik.jpg  959 1003 500 565 c-klassik-jr.jpg 340 384 72 0.9
crop figuren-klassik.jpg 1536 1003 500 565 c-klassik-a.jpg  340 384 72 0.9
# Onyx: Goldlinien auf Schwarz, ohne Weißpunkt (im Spiel per „screen“ aufs schwarze Kartenpapier). Gitterlinien bei x 864/1542, y 896 bleiben draußen.
crop figuren-onyx.jpg  245  131 560 633 c-onyx-k.jpg  340 384 72
crop figuren-onyx.jpg  897  120 560 633 c-onyx-q.jpg  340 384 72
crop figuren-onyx.jpg 1604  123 560 633 c-onyx-j.jpg  340 384 72
crop figuren-onyx.jpg  242  929 560 633 c-onyx-jb.jpg 340 384 72
crop figuren-onyx.jpg  922  929 560 633 c-onyx-jr.jpg 340 384 72
crop figuren-onyx.jpg 1599 1003 560 633 c-onyx-a.jpg  340 384 72
# Miniatur (Durak, ohne Joker): unten Ass-Medaillon, umgekipptes Teeglas (Durak-Strafe im Teehaus), Sonnensiegel (Trumpf).
# Feine Gitterlinien bei x 799/1600, y 896 bleiben draußen.
crop figuren-miniatur.jpg   58   13 673 760 c-miniatur-k.jpg 340 384 72 0.93
crop figuren-miniatur.jpg  853   28 673 760 c-miniatur-q.jpg 340 384 72 0.93
crop figuren-miniatur.jpg 1707   69 673 760 c-miniatur-j.jpg 340 384 72 0.93
crop figuren-miniatur.jpg   63  963 673 760 c-miniatur-a.jpg 340 384 72 0.93
crop figuren-miniatur.jpg  956 1185 480 360 c-miniatur-hat.jpg 320 240 72 0.93
crop figuren-miniatur.jpg 1749 1093 500 500 c-miniatur-seal.jpg 240 240 72 0.93
freistellen figuren-miniatur.jpg  956 1185 480 360 c-miniatur-hat.png 240 180
freistellen figuren-miniatur.jpg 1749 1093 500 500 c-miniatur-seal.png 160 160
# Lubok (Durak, ohne Joker): Figuren in schwarzen Kästen – innerhalb der Rahmen schneiden (der Rahmen kommt im Spiel aus CSS).
# Unten Ass-Ornament, Eselsmütze (Durak-Strafe in der Datscha, im Kasten), Sonnenblumen-Siegel (Trumpf).
crop figuren-lubok.jpg  137  137 615 695 c-lubok-k.jpg 340 384 72 0.92
crop figuren-lubok.jpg  898  137 615 695 c-lubok-q.jpg 340 384 72 0.92
crop figuren-lubok.jpg 1658  137 615 695 c-lubok-j.jpg 340 384 72 0.92
crop figuren-lubok.jpg   80  901 740 836 c-lubok-a.jpg 340 384 72 0.92
crop figuren-lubok.jpg  888  978 640 680 c-lubok-hat.jpg 240 255 72 0.92
crop figuren-lubok.jpg 1639  987 660 660 c-lubok-seal.jpg 240 240 72 0.92
freistellen figuren-lubok.jpg  888  978 640 680 c-lubok-hat.png 180 191
freistellen figuren-lubok.jpg 1639  987 660 660 c-lubok-seal.png 160 160
# Lapis (Naurang, Herater Buchmalerei, ohne Joker): Gitterlinien bei x 800/1600, y 894 bleiben draußen.
# Unten Ass-Medaillon, Sieger-Rosette (Naurang-Sieger auf dem Suzani-Tisch), Granatapfel-Siegel.
crop figuren-lapis.jpg   50   52 700 790 c-lapis-k.jpg 340 384 72 0.93
crop figuren-lapis.jpg  850   52 700 790 c-lapis-q.jpg 340 384 72 0.93
crop figuren-lapis.jpg 1650   52 700 790 c-lapis-j.jpg 340 384 72 0.93
crop figuren-lapis.jpg   50  948 700 790 c-lapis-a.jpg 340 384 72 0.93
crop figuren-lapis.jpg  920  975 560 680 c-lapis-rosette.jpg 240 291 72 0.93
crop figuren-lapis.jpg 1710 1000 580 580 c-lapis-seal.jpg 240 240 72 0.93
freistellen figuren-lapis.jpg  920  975 560 680 c-lapis-rosette.png 180 219
freistellen figuren-lapis.jpg 1710 1000 580 580 c-lapis-seal.png 160 160
# Kaschi (Tartib, bemalte Kacheln aus Istalif, ohne Joker): Figuren frei auf einer cremeweißen Kachel, innerhalb der
# Kachelkante schneiden. Unten Ass-Stern, zerrissener Drachen (Tartib-Verlierer auf dem Drachen-Tisch), Sonnen-Siegel.
crop figuren-kaschi.jpg  150  174 640 723 c-kaschi-k.jpg 340 384 72 0.9
crop figuren-kaschi.jpg  900  174 640 723 c-kaschi-q.jpg 340 384 72 0.9
crop figuren-kaschi.jpg 1615  174 640 723 c-kaschi-j.jpg 340 384 72 0.9
crop figuren-kaschi.jpg  150  908 640 723 c-kaschi-a.jpg 340 384 72 0.9
crop figuren-kaschi.jpg  915  937 600 640 c-kaschi-kite.jpg 240 256 72 0.9
crop figuren-kaschi.jpg 1637  960 600 600 c-kaschi-seal.jpg 240 240 72 0.9
# Drachen: drei kleine Schnur-Schlaufen (links, rechts, unter dem Drachen) und das Loch unten im Drachen werden durchsichtig.
# Groß (-l, 360 px) für die Tartib-Schlusskarte, klein für den Chip am Avatar.
KITE="0.136,0.326 0.694,0.456 0.333,0.604 0.461,0.617"
freistellen figuren-kaschi.jpg  915  937 600 640 c-kaschi-kite.png 180 192 0.9 "$KITE"
freistellen figuren-kaschi.jpg  915  937 600 640 c-kaschi-kite-l.png 360 384 0.9 "$KITE"
# Chip am Avatar (40 pt): nur der Drachenkörper mit den Rissen und kurzen Schnurstücken, aus dem großen Freisteller
# geschnitten (ein eigener Zuschnitt aus dem Original hätte am Bildrand zu wenig Papier, um den Papierton zu messen).
sips -c 270 258 --cropOffset 24 24 "$O/c-kaschi-kite-l.png" --out "$TMP/k.png" >/dev/null 2>&1
sips -z 126 120 "$TMP/k.png" --out "$O/c-kaschi-kite-s.png" >/dev/null 2>&1
freistellen figuren-kaschi.jpg 1637  960 600 600 c-kaschi-seal.png 160 160 0.9
# Rückseiten, auf das Kartenformat 1 : 1,4
crop rueck-stift.jpg    40 35 1045 1435 c-stift-back.jpg 340 476 70
crop rueck-schwarz.jpg  45 20 1403 1964 c-schwarz-back.jpg 340 476 70
crop rueck-hood.jpg     45 30 1030 1440 c-hood-back.jpg 340 476 70
crop rueck-tattoo.jpg   75 60 1345 1883 c-tattoo-back.jpg 340 476 70
crop rueck-klassik.jpg  129 126 1534 2148 c-klassik-back.jpg 340 476 70     # Doppellinie mit schmalem Papierrand, ohne den fleckigen Kartenrand
crop rueck-onyx.jpg      47  46  802 1104 c-onyx-back.jpg 340 476 72        # knapp um den Goldrahmen
crop rueck-miniatur.jpg  22  26 1748 2349 c-miniatur-back.jpg 340 476 66   # ganzer Teppich, etwas gestreckt; die runden Ecken schneidet die Karte ab
crop rueck-lubok.jpg     26  24  846 1150 c-lubok-back.jpg 340 476 70       # Muster mit gleich breitem Papierrand
crop rueck-lapis.jpg     72  46 1648 2307 c-lapis-back.jpg 340 476 68       # knapp innerhalb der runden Kartenecken, schmaler heller Rand
crop rueck-kaschi.jpg    72  46 1648 2307 c-kaschi-back.jpg 340 476 68
# Vorschaubilder für die Design-Auswahl (Lobby und Menü): Tisch-Ausschnitt und je Kartensatz der Boss
# Ruhig und Dunkel sind in der Fläche fast einfarbig: dort die erkennbare Ecke zeigen (Lavendel und Schale; Messing-Ecke im Lichtkegel)
for t in stahl hof nacht boss ruhig dunkel teehaus datscha suzani drachen; do
  case $t in
    ruhig)  sips -c 420 580 --cropOffset 0 380 "$O/t-$t.jpg" --out "$TMP/s.png" -s format png >/dev/null 2>&1 ;;
    dunkel) sips -c 470 640 --cropOffset 30 0 "$O/t-$t.jpg" --out "$TMP/s.png" -s format png >/dev/null 2>&1 ;;
    # Suzani und Drachen: die Ecke oben rechts (Schale mit Maulbeeren bzw. Drachenspule), die Mitte ist fast einfarbig
    suzani|drachen) sips -c 510 700 --cropOffset 0 260 "$O/t-$t.jpg" --out "$TMP/s.png" -s format png >/dev/null 2>&1 ;;
    *)      sips -c 700 960 "$O/t-$t.jpg" --out "$TMP/s.png" -s format png >/dev/null 2>&1 ;;
  esac
  sips -z 140 192 "$TMP/s.png" -s format jpeg -s formatOptions 60 --out "$O/s-t-$t.jpg" >/dev/null 2>&1
done
for c in stift schwarz tattoo hood klassik onyx miniatur lubok lapis kaschi; do
  sips --resampleWidth 132 "$O/c-$c-k.jpg" -s format jpeg -s formatOptions 64 --out "$O/s-c-$c.jpg" >/dev/null 2>&1
done
rm -rf "$TMP"
ls -la $O | awk '{s+=$5} END {print NR-3 " Dateien, " int(s/1024) " kB"}'
ls -la $O/t-*.jpg | awk '$5 > 300*1024 {print "Achtung, über 300 kB: " $9}'
