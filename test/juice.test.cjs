// Tests für das Bewegungssystem src/juice.js: Federn kommen zur Ruhe, Flüge landen (onLand, Promise),
// hurry() beschleunigt, finishAll() beendet alles sofort, Ruhig-Modus. Ohne Browser: kleines Ersatz-DOM,
// requestAnimationFrame über setTimeout (≈ 60 fps).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fakeNode() {
  const n = {
    style: { setProperty() {}, removeProperty() {} },
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    children: [], parentNode: null, offsetWidth: 60, offsetHeight: 84,
    appendChild(c) { c.parentNode = n; n.children.push(c); return c; },
    removeChild(c) { n.children = n.children.filter(x => x !== c); c.parentNode = null; return c; },
    querySelector() { return null; }
  };
  return n;
}
function load(opts = {}) {
  const store = new Map(opts.store || []);
  const listeners = {};
  const doc = {
    documentElement: fakeNode(), body: fakeNode(), visibilityState: 'visible',
    createElement: () => fakeNode(), getElementById: () => null,
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }
  };
  const t0 = Date.now();
  const win = {
    document: doc,
    performance: { now: () => Date.now() - t0 },
    requestAnimationFrame: f => setTimeout(() => f(Date.now() - t0), 16),
    matchMedia: () => ({ matches: !!opts.reduce, addEventListener() {} }),
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) }
  };
  const ctx = vm.createContext({ window: win, document: doc, Promise, setTimeout, clearTimeout, Math, Date, console, Array, String, Object });
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'juice.js'), 'utf8');
  vm.runInContext(src + '\nwindow.Juice = Juice;', ctx);
  return { J: win.Juice, doc, store, listeners };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('Feder kommt zur Ruhe und schreibt am Ende ganze Pixel (2D)', async () => {
  const { J } = load();
  const n = fakeNode(), b = J.body(n);
  let rested = false;
  J.to(b, { x: 100.4, y: -20 }, 'snap');
  J.on(b, 'rest', () => { rested = true; });
  await sleep(600);
  assert.ok(rested, 'rest-Rückruf');
  assert.strictEqual(b.p.x, 100.4);
  assert.strictEqual(n.style.transform, 'translate(100px,-20px)');
  assert.strictEqual(J.stats().bodies, 0);
});

test('snap ruht nach etwa 210 ms, lift schwingt über', async () => {
  const { J } = load();
  const b1 = J.body(fakeNode()), b2 = J.body(fakeNode());
  let t1 = 0, max = 0;
  const start = Date.now();
  J.to(b1, { x: 100 }, 'snap');
  J.on(b1, 'rest', () => { t1 = Date.now() - start; });
  J.to(b2, { y: -100 }, 'lift');
  for (let i = 0; i < 40; i++) { await sleep(10); max = Math.max(max, -b2.p.y); }
  await sleep(300);
  assert.ok(t1 > 120 && t1 < 420, 'snap ruht nach ' + t1 + ' ms');
  assert.ok(max > 110 && max < 125, 'lift überschwingt ' + max);
});

test('Flug: onLand, Promise, Knoten wird nach der Ruhe entfernt', async () => {
  const { J } = load();
  const layer = fakeNode(), n = fakeNode();
  layer.appendChild(n);
  let landed = 0, ended = 0;
  const p = J.fly(n, { x: 0, y: 0, w: 60, h: 84 }, { x: 200, y: 300, w: 60, h: 84, r: 8 }, { onLand: q => { if (!q) landed++; }, onEnd: () => { ended++; } });
  await p;
  assert.strictEqual(landed, 1);
  assert.strictEqual(Math.round(n._jb.p.x), 200);
  assert.strictEqual(n._jb.p.r, 8);
  await sleep(700);
  assert.strictEqual(ended, 1);
  assert.strictEqual(n.parentNode, null, 'Klon entfernt');
});

test('hurry beschleunigt Flüge und Pausen', async () => {
  const { J } = load();
  const n = fakeNode();
  const t0 = Date.now();
  const p = J.fly(n, { x: 0, y: 0, w: 60, h: 84 }, { x: 600, y: 0, w: 60, h: 84 }, { dur: 400 });
  J.hurry(4);
  await p;
  const dt = Date.now() - t0;
  assert.ok(dt < 250, 'Flug mit hurry(4) dauerte ' + dt + ' ms');
  const t1 = Date.now();
  J.hurry(4);
  const w = J.wait(400);
  J.hurry(4);
  await w;
  assert.ok(Date.now() - t1 < 300, 'wait mit hurry');
});

test('relax: nach hurry läuft ein neuer Flug wieder in normalem Tempo', async () => {
  const { J } = load();
  const a = fakeNode(), b = fakeNode();
  J.fly(a, { x: 0, y: 0, w: 60, h: 84 }, { x: 600, y: 0, w: 60, h: 84 }, { dur: 1000 });
  J.hurry(4);
  J.relax();
  const t0 = Date.now();
  await J.fly(b, { x: 0, y: 0, w: 60, h: 84 }, { x: 600, y: 0, w: 60, h: 84 }, { dur: 300 });
  assert.ok(Date.now() - t0 >= 250, 'Flug nach relax dauerte ' + (Date.now() - t0) + ' ms');
});

test('finishAll: alles sofort am Ziel, Promises aufgelöst, onLand still', async () => {
  const { J } = load();
  const a = fakeNode(), b = fakeNode();
  let quiet = null;
  const p = J.fly(a, { x: 0, y: 0, w: 60, h: 84 }, { x: 300, y: 100, w: 60, h: 84 }, { dur: 400, onLand: q => { quiet = q; } });
  const sb = J.body(b);
  J.to(sb, { x: 50 }, 'soft');
  const w = J.wait(5000);
  let done = false;
  Promise.all([p, w]).then(() => { done = true; });
  await sleep(30);
  J.finishAll();
  await Promise.resolve(); await Promise.resolve();   // Fortsetzung als Microtask – wie die Animationskette in app.js
  assert.ok(done, 'Promises aufgelöst');
  assert.strictEqual(quiet, true, 'onLand still');
  assert.strictEqual(sb.p.x, 50);
  assert.strictEqual(J.stats().bodies, 0);
  // gleich danach (im selben Durchlauf) gestartete Flüge enden sofort
  const p2 = J.fly(fakeNode(), { x: 0, y: 0, w: 60, h: 84 }, { x: 10, y: 0, w: 60, h: 84 });
  let d2 = false;
  p2.then(() => { d2 = true; });
  await Promise.resolve();
  assert.ok(d2, 'Flug im Sofort-Modus');
  await sleep(5);
  const p3 = J.fly(fakeNode(), { x: 0, y: 0, w: 60, h: 84 }, { x: 400, y: 0, w: 60, h: 84 });
  let d3 = false;
  p3.then(() => { d3 = true; });
  await sleep(20);
  assert.ok(!d3, 'danach wieder normale Flüge');
  await p3;
});

test('Ziehen: Karte folgt dem Finger, Wurf wird erkannt', async () => {
  const { J } = load();
  const b = J.body(fakeNode(), null, { fx: true, d3: true });
  J.set(b, { x: 100, y: 500 });
  let t = 1000;
  J.grab(b, 130, 540, t);
  for (let i = 1; i <= 8; i++) { t += 16; J.move(b, 130, 540 - i * 30, t); await sleep(16); }
  const rel = J.release(b);
  assert.ok(rel.flick, 'schnell nach oben = Wurf');
  assert.ok(rel.vy < -1, 'vy ' + rel.vy);
  assert.ok(Math.abs(b.t.y - (500 - 240)) < 1, 'Ziel folgt dem Finger');
  await sleep(500);
});

test('Ruhig-Modus: Einstellung je Gerät, calm-Feder ohne Überschwingen', async () => {
  const { J, store } = load({ store: [['karma.motion', 'ruhig']] });
  assert.ok(J.reduced());
  const b = J.body(fakeNode());
  let max = 0;
  J.to(b, { y: -100 }, 'lift');
  for (let i = 0; i < 30; i++) { await sleep(10); max = Math.max(max, -b.p.y); }
  assert.ok(max <= 100.2, 'kein Überschwingen ' + max);
  J.setCalm(false);
  assert.strictEqual(store.get('karma.motion'), 'voll');
  assert.ok(!J.reduced());
  const r = load({ reduce: true });
  assert.ok(r.J.reduced(), 'prefers-reduced-motion');
});

test('wobble und reflow mit Versatz', async () => {
  const { J } = load();
  const card = fakeNode();
  J.wobble(card);
  assert.ok(card.classList.contains('jbad'));
  await sleep(60);
  assert.ok(card._jb.p.r !== 0, 'wackelt');
  const nodes = [fakeNode(), fakeNode(), fakeNode()];
  J.reflow(nodes, [{ x: 0, y: 0, r: 0 }, { x: 20, y: 0, r: 0 }, { x: 40, y: 0, r: 0 }]);
  assert.strictEqual(nodes[2]._jb.p.x, 40, 'erster Aufbau sofort');
  J.reflow(nodes, [{ x: 0, y: 0, r: 0 }, { x: 30, y: 0, r: 0 }, { x: 60, y: 0, r: 0 }], 1);
  await sleep(700);
  assert.strictEqual(nodes[2]._jb.p.x, 60);
  assert.ok(!card.classList.contains('jbad'));
});

test('finishAll während des Ziehens: Mitläufer folgen weiter dem Anführer', async () => {
  const { J } = load();
  const lead = J.body(fakeNode(), { x: 0, y: 0 }), mate = J.body(fakeNode(), { x: -20, y: 0 });
  J.grab(lead, 0, 0, 0);
  J.trail(mate, lead, -20, 0, 1);
  J.finishAll();
  assert.ok(mate.lead, 'Mitläufer hängt noch am Anführer');
  J.move(lead, 200, 120, 50);
  await sleep(500);
  assert.ok(Math.abs(mate.p.x - (lead.p.x - 20)) < 2, 'folgt in x: ' + mate.p.x + ' / ' + lead.p.x);
  assert.ok(Math.abs(mate.p.y - lead.p.y) < 2, 'folgt in y');
  J.release(lead);
  J.trail(mate, null);
});

test('Effekt-Körper mit Deckkraft 1 schreibt keine Deckkraft (CSS darf keine andere setzen)', async () => {
  const { J } = load();
  const n = fakeNode(), b = J.body(n, { o: 0 }, { fx: true });
  assert.strictEqual(n.style.opacity, '0');
  await J.tween(b, { o: 1 }, { dur: 60 });
  assert.strictEqual(n.style.opacity, '');
});

test('Schmuck-Körper (deco): kein busy, kein hurry, finishAll lässt sie laufen', async () => {
  const { J } = load();
  const n = fakeNode(), b = J.body(n, { x: 0 }, { fx: true, deco: true });
  const t0 = Date.now();
  const p = J.tween(b, { x: 100 }, { dur: 300 });
  await sleep(20);
  assert.strictEqual(J.busy(), false, 'eine Reaktion macht den Tisch nicht „beschäftigt“');
  // eine Karte fliegt gleichzeitig: hurry gilt nur für sie
  const c = fakeNode();
  const pc = J.fly(c, { x: 0, y: 0, w: 60, h: 84 }, { x: 600, y: 0, w: 60, h: 84 }, { dur: 400 });
  assert.strictEqual(J.busy(), true);
  J.finishAll();
  await pc;
  assert.ok(b.tw, 'finishAll beendet den Schmuck nicht');
  J.hurry(4);
  await p;
  assert.ok(Date.now() - t0 >= 280, 'Schmuck läuft in Echtzeit: ' + (Date.now() - t0) + ' ms');
  // ein Tween, der direkt nach finishAll beginnt, läuft trotzdem normal
  J.finishAll();
  let d = false;
  J.tween(b, { x: 0 }, { dur: 100 }).then(() => { d = true; });
  await Promise.resolve();
  assert.ok(!d, 'kein Sofort-Modus für Schmuck');
  // und eine Karte, die danach fliegt, wird vom Schmuck nicht beschleunigt
  await sleep(5);
  J.hurry(4);
  await sleep(150);
  const t1 = Date.now();
  await J.fly(fakeNode(), { x: 0, y: 0, w: 60, h: 84 }, { x: 600, y: 0, w: 60, h: 84 }, { dur: 300 });
  assert.ok(Date.now() - t1 >= 260, 'Flug nach dem Schmuck in normalem Tempo: ' + (Date.now() - t1) + ' ms');
});

test('Magnet mit Einrasten: außen weicher Zug, innen sitzt die Karte an der Landestelle (Größe, Schräglage)', async () => {
  const { J } = load();
  /* Handkarte 60 × 84, Landestelle: Feldkarte 50 × 70 bei (300, 200), +7°, Maßstab 50/60 */
  const land = { x: 300, y: 200, w: 50, h: 70, r: 7, s: 50 / 60, snap: true };
  const b = J.body(fakeNode(), null, { fx: true, d3: true });
  J.set(b, { x: 0, y: 600 });
  let t = 1000;
  J.grab(b, 30, 642, t);
  J.magnet(b, land);
  /* weit weg: kein Zug */
  J.move(b, 30, 400, t += 300);
  assert.ok(Math.abs(b.t.x - 0) < 0.5 && Math.abs(b.t.y - 358) < 0.5, 'außerhalb folgt die Karte nur dem Finger');
  /* äußerer Ring (d ≈ 0,7 R): höchstens 35 % Zug, kein Einrasten */
  const cx = 325, cy = 235, R = 90;
  J.move(b, cx - 0.7 * R, cy, t += 300);
  const free = cx - 0.7 * R - 30;
  assert.ok(b.t.x > free && b.t.x - free < 0.35 * 0.7 * R, 'weicher Zug außen: ' + b.t.x);
  /* innen (Finger 20 px neben der Mitte): Karte sitzt mit ihrer Mitte fast genau auf der Landestelle */
  J.move(b, cx + 20, cy - 10, t += 300);
  assert.ok(Math.abs(b.t.x + 30 - cx) < 3 && Math.abs(b.t.y + 42 - cy) < 3, 'eingerastet: ' + b.t.x + ',' + b.t.y);
  assert.ok(Math.abs(b.t.s - 50 / 60) < 0.01, 'Feldgröße: ' + b.t.s);
  assert.ok(Math.abs(b.t.r - 7) < 0.5, 'Schräglage der Landestelle: ' + b.t.r);
  /* ohne snap (KARMA-Stapel): weiterhin nur weicher Zug */
  J.magnet(b, { x: 300, y: 200, w: 50, h: 70 });
  J.move(b, cx + 20, cy - 10, t += 300);
  assert.ok(Math.abs(b.t.x + 30 - cx) > 10, 'ohne snap kein Einrasten: ' + b.t.x);
  J.release(b);
  await sleep(500);
});
