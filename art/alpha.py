# Stellt ein Motiv auf weißem (oder Papier-)Grund frei: Der Papierton wird am Bildrand gemessen und weiß gerechnet,
# der Grund ringsum wird per Flutfüllung durchsichtig, mit weichem Rand. Ergebnis: PNG mit Alphakanal, das auf jedem
# Tisch liegen kann (Durak-Strafe, Trumpf-Siegel). Nur Python-Standardbibliothek.
# Aufruf: python3 alpha.py ein.bmp aus.png [faktor] [fläche] [punkte]
#   BMP unkomprimiert, 24 oder 32 Bit; faktor wie in papier.py (Vorgabe 0.95);
#   fläche: ab diesem Anteil der Bildfläche wird auch umschlossenes Papier durchsichtig (Vorgabe 0.04, s. u.);
#   punkte: weitere umschlossene Papierflächen, die durchsichtig werden, als Bruchteile der Bildbreite/-höhe
#   („x,y x,y …“, z. B. „0.14,0.33 0.69,0.46“) – gelten so für jede Ausgabegröße.
import struct, sys, zlib

def load(path):
    b = open(path, 'rb').read()
    off = struct.unpack_from('<I', b, 10)[0]
    w, h = struct.unpack_from('<ii', b, 18)
    n = struct.unpack_from('<H', b, 28)[0] // 8
    flip = h > 0; h = abs(h)
    stride = (w * n + 3) & ~3
    rows = []
    for y in range(h):
        yy = (h - 1 - y) if flip else y
        rows.append(b[off + yy * stride: off + yy * stride + w * n])
    return w, h, n, rows

def png(path, w, h, rows):              # rows: je Zeile w*4 Bytes (RGBA)
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    raw = b''.join(b'\0' + r for r in rows)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
    data += chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    open(path, 'wb').write(data)

def main(src, dst, f=0.95, big=0.04, seeds=''):
    w, h, n, rows = load(src)
    ring = []
    for y in range(h):
        xs = range(w) if (y < 4 or y >= h - 4) else list(range(4)) + list(range(w - 4, w))
        r = rows[y]
        for x in xs: ring.append((r[x * n], r[x * n + 1], r[x * n + 2]))
    white = []
    for c in range(3):
        v = sorted(p[c] for p in ring)
        white.append(max(60, v[len(v) // 10] * f))
    # Abstand zum Papier je Pixel (0 = Papier), Farben auf Weiß bezogen (BGR)
    px = [[0.0] * w for _ in range(h)]
    col = [[None] * w for _ in range(h)]
    for y in range(h):
        r = rows[y]
        for x in range(w):
            c = tuple(min(1.0, r[x * n + i] / white[i]) for i in range(3))
            col[y][x] = c
            px[y][x] = max(1 - c[0], 1 - c[1], 1 - c[2])
    # Grund = alles Papierähnliche, das mit dem Rand verbunden ist (Flutfüllung). Was das Motiv umschließt
    # (z. B. das Innere eines Glases), bleibt deckend – wie ein ausgeschnittener Sticker.
    LO, HI = 0.05, 0.16
    bg = [[False] * w for _ in range(h)]
    stack = [(x, y) for x in range(w) for y in (0, h - 1)] + [(x, y) for y in range(h) for x in (0, w - 1)]
    while stack:
        x, y = stack.pop()
        if bg[y][x] or px[y][x] >= HI: continue
        bg[y][x] = True
        if x > 0: stack.append((x - 1, y))
        if x < w - 1: stack.append((x + 1, y))
        if y > 0: stack.append((x, y - 1))
        if y < h - 1: stack.append((x, y + 1))
    # Umschlossenes Papier: Fläche, die das Motiv ganz umschließt (die Schlaufe einer Drachenschnur, die Lücke zwischen
    # Schnur und Drachen), gehört auch zum Grund, wenn sie groß genug ist (Anteil `big` der Bildfläche). Kleine
    # umschlossene Flächen (das Innere eines Glases, weißes Papier im Drachen selbst) bleiben deckend wie beim Sticker.
    need = int(w * h * big)
    seen = [[False] * w for _ in range(h)]
    for y0 in range(h):
        for x0 in range(w):
            if seen[y0][x0] or bg[y0][x0] or px[y0][x0] >= HI: continue
            comp, stack = [], [(x0, y0)]
            seen[y0][x0] = True
            while stack:
                x, y = stack.pop()
                comp.append((x, y))
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    xx, yy = x + dx, y + dy
                    if 0 <= xx < w and 0 <= yy < h and not seen[yy][xx] and not bg[yy][xx] and px[yy][xx] < HI:
                        seen[yy][xx] = True
                        stack.append((xx, yy))
            if len(comp) >= need:
                for x, y in comp: bg[y][x] = True
    # Kleine umschlossene Flächen, die trotzdem Grund sind (kleine Schnur-Schlaufen, ein Loch im Drachen), lassen sich
    # über die Größe nicht vom weißen Papier im Motiv trennen: Sie werden je Motiv mit einem Punkt benannt. Der Punkt
    # muss nicht genau treffen – gesucht wird das nächste Papierpixel im Umkreis von 4 % der Bildbreite.
    for s in seeds.split():
        fx, fy = (float(v) for v in s.split(','))
        sx, sy, R = int(fx * w), int(fy * h), max(2, int(w * .04))
        best = None
        for yy in range(max(0, sy - R), min(h, sy + R + 1)):
            for xx in range(max(0, sx - R), min(w, sx + R + 1)):
                if not bg[yy][xx] and px[yy][xx] < HI:
                    d = (xx - sx) ** 2 + (yy - sy) ** 2
                    if best is None or d < best[0]: best = (d, xx, yy)
        if best is None:
            sys.exit('alpha.py: kein Papier beim Punkt ' + s)
        stack = [(best[1], best[2])]
        while stack:
            x, y = stack.pop()
            if bg[y][x] or px[y][x] >= HI: continue
            bg[y][x] = True
            if x > 0: stack.append((x - 1, y))
            if x < w - 1: stack.append((x + 1, y))
            if y > 0: stack.append((x, y - 1))
            if y < h - 1: stack.append((x, y + 1))
    # Randsaum: Kantenpixel des Motifs (bis 2 px neben dem Grund) sind Mischpixel aus Papier und Strich. Sie werden
    # wie der Grund entmischt, sonst bleibt auf dunklen Tischen ein heller Saum um die Umrisslinie.
    EDGE = 0.5
    band = [[False] * w for _ in range(h)]
    ring1 = [(x, y) for y in range(h) for x in range(w) if bg[y][x]]
    for step in range(2):
        nxt = []
        for x, y in ring1:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                xx, yy = x + dx, y + dy
                if 0 <= xx < w and 0 <= yy < h and not bg[yy][xx] and not band[yy][xx]:
                    band[yy][xx] = True
                    nxt.append((xx, yy))
        ring1 = nxt
    A = [[1.0] * w for _ in range(h)]
    C = [[None] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            c = col[y][x]
            if bg[y][x] or band[y][x]:
                hi = HI if bg[y][x] else EDGE
                t = min(1.0, max(0.0, (px[y][x] - LO) / (hi - LO)))
                a = t * t * (3 - 2 * t) if bg[y][x] else t          # weicher Rand
                if 0 < a < 1: c = tuple(max(0.0, 1 - (1 - v) / max(a, 1e-6)) for v in c)
            else:
                a = 1.0
            A[y][x] = a
            C[y][x] = c
    # Einzelne Flecken im Papier (Staub, Druckpunkte) entfernen: kleine, abgetrennte deckende Inseln werden durchsichtig
    MIN = max(16, w * h // 1500)
    seen = [[False] * w for _ in range(h)]
    for y0 in range(h):
        for x0 in range(w):
            if seen[y0][x0] or A[y0][x0] <= .03: continue
            comp, stack = [], [(x0, y0)]
            seen[y0][x0] = True
            while stack:
                x, y = stack.pop()
                comp.append((x, y))
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        xx, yy = x + dx, y + dy
                        if 0 <= xx < w and 0 <= yy < h and not seen[yy][xx] and A[yy][xx] > .03:
                            seen[yy][xx] = True
                            stack.append((xx, yy))
            if len(comp) < MIN:
                for x, y in comp: A[y][x] = 0.0
    out = []
    for y in range(h):
        o = bytearray(w * 4)
        for x in range(w):
            c, a = C[y][x], A[y][x]
            o[x * 4] = int(255 * c[2] + .5)
            o[x * 4 + 1] = int(255 * c[1] + .5)
            o[x * 4 + 2] = int(255 * c[0] + .5)
            o[x * 4 + 3] = int(255 * a + .5)
        out.append(bytes(o))
    png(dst, w, h, out)

main(sys.argv[1], sys.argv[2], float(sys.argv[3]) if len(sys.argv) > 3 else 0.95, float(sys.argv[4]) if len(sys.argv) > 4 else 0.04,
     sys.argv[5] if len(sys.argv) > 5 else '')
