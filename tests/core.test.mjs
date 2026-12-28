import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
const dir = mkdtempSync(join(tmpdir(), 'bread-test-'));
const ctx = vm.createContext({ crypto: globalThis.crypto });
try {
  execSync(
    'tsc src/core.ts src/render.ts src/selection.ts src/library.ts --target ES2022 --module none --strict --lib ES2022,DOM --outFile "' +
      join(dir, 'core.js') +
      '"',
    { stdio: 'inherit' },
  );
  vm.runInContext(readFileSync(join(dir, 'core.js'), 'utf8'), ctx);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const Bread = ctx.Bread;
const plain = (x) => JSON.parse(JSON.stringify(x));
const p = () => Bread.demo();
test('presets generate exactly 170/350/730 holes; hole IDs are unique', () => {
  for (const size of [170, 350, 730]) {
    const b = Bread.preset(size);
    const hs = Bread.boardHoles(b);
    assert.equal(hs.length, size);
    assert.equal(new Set(hs.map((h) => h.id)).size, size);
    assert.equal(new Set(hs.map((h) => h.p.join(','))).size, size);
    const railHoles = hs.filter((h) => h.rail);
    assert.deepEqual([...new Set(railHoles.map((h) => h.net))], size === 170 ? [] : ['T+', 'B-']);
    const svg = Bread.drawBoard(b);
    assert.equal((svg.match(/<path [^>]*class="rail-(positive|negative)"/g) ?? []).length, size === 170 ? 0 : 2);
  }
});
test('grid picking respects the snap radius, gaps, power rails and moved boards', () => {
  const doc = Bread.blank();
  const board = Bread.preset(730, -80, -5);
  doc.boards.push(board);
  for (const hole of Bread.boardHoles(board)) {
    const [x, y] = hole.p;
    const hit = Bread.nearestHole(doc, [x - 0.3, y + 0.3]);
    assert.deepEqual(plain(hit.ref), { board: board.id, hole: hole.id });
  }
  assert.equal(Bread.nearestHole(doc, [0.47, 0]).ref.hole, 'A1');
  assert.equal(Bread.nearestHole(doc, [0.48, 0]), undefined);
  assert.equal(Bread.nearestHole(doc, [0.4, 0.4]), undefined);
  assert.equal(Bread.nearestHole(doc, [0, 5]), undefined);
  board.x = 60;
  assert.equal(Bread.nearestHole(doc, [-80, -5]), undefined);
  assert.equal(Bread.nearestHole(doc, [60, -5]).ref.board, board.id);
});
test('custom geometry and split power rails are represented correctly', () => {
  const b = { ...Bread.preset(350), columns: 20, rows: 4, gap: 4, railHoles: 12, split: true };
  const hs = Bread.boardHoles(b);
  assert.equal(hs.length, 184);
  assert.notEqual(hs.find((h) => h.id === 'T+1').net, hs.find((h) => h.id === 'T+12').net);
  assert.notEqual(hs.find((h) => h.id === 'B-1').net, hs.find((h) => h.id === 'B-12').net);
  assert.equal(hs.find((h) => h.id === 'D1').p[1], 3);
  assert.equal(hs.find((h) => h.id === 'E1').p[1], 7);
});
test('the removed inner rail holes are invalid wire endpoints', () => {
  const doc = p();
  for (const hole of ['T-4', 'B+4']) {
    doc.wires[3].from.hole = hole;
    assert.throws(() => Bread.validate(doc), /导线端点无效/);
  }
});
test('DIP pin geometry and pin numbering, rotated coordinates', () => {
  const doc = p(),
    c = doc.chips[0],
    pins = Bread.chipPins(doc, c);
  assert.equal(pins.length, 14);
  assert.equal(pins.find((x) => x.number === 1).ref.hole, 'F5');
  assert.equal(pins.find((x) => x.number === 14).ref.hole, 'E5');
  assert.deepEqual(plain(Bread.rotate([2, 3], 90)), [-3, 2]);
});
test('demo validates; JSON round trip is lossless', () => {
  const doc = p(),
    data = JSON.stringify(doc),
    result = Bread.validate(JSON.parse(data));
  assert.equal(JSON.stringify(result), data);
  assert.equal(result.wires.length, 7);
});
test('positive-length collinear overlaps only, for arbitrary slopes and reversed directions', () => {
  const doc = p(),
    l = Bread.layout(doc);
  assert.equal(l.count, 3);
  assert.equal(l.overlaps, 3);
  assert.equal(l.conflicts.get('w1').has('w2'), true);
  assert.equal(l.conflicts.get('w1').has('w3'), true);
  assert.equal(l.conflicts.get('w5').has('w7'), false);
  assert.equal(l.conflicts.get('w7').size, 0);
  const seg = (key, lo, hi) => ({ key, lo, hi });
  assert.equal(Bread.overlap(seg('h:1', 0, 5), seg('h:1', 5, 9)), false);
  assert.equal(Bread.overlap(seg('h:1', 0, 5), seg('h:2', 1, 4)), false);
  assert.equal(Bread.overlap(seg('h:1', 0, 5), seg('v:2', 0, 3)), false);
  assert.equal(Bread.overlap(seg('h:1', 0, 5), seg('h:1', 2, 4)), true);
  const d = Bread.blank(),
    ref = (hole) => ({ board: d.boards[0].id, hole }),
    w = (id, a, b) => ({ id, from: ref(a), to: ref(b), color: '#2563eb' });
  d.wires = [w('a', 'A1', 'E5'), w('b', 'D4', 'B2'), w('c', 'A5', 'E1'), w('d', 'A2', 'E6')];
  Bread.validate(d);
  const s = Bread.segments(d);
  assert.equal(Bread.overlap(s[0], s[1]), true);
  assert.equal(Bread.overlap(s[0], s[2]), false);
  assert.equal(Bread.overlap(s[0], s[3]), false);
  const lay = Bread.layout(d);
  assert.notEqual(lay.layers.get('a'), lay.layers.get('b'));
  assert.equal(lay.conflicts.get('c').size, 0);
  assert.equal(lay.conflicts.get('d').size, 0);
  assert.ok(lay.paths.get('b').length > 2);
});
test('automatic offset leaves endpoints and project unchanged, separates all tracks', () => {
  const doc = p(),
    snapshot = JSON.stringify(doc),
    l = Bread.layout(doc);
  assert.equal(JSON.stringify(doc), snapshot);
  const tracks = [];
  for (const w of doc.wires) {
    const a = l.paths.get(w.id),
      raw = Bread.wirePoints(doc, w);
    assert.deepEqual(plain(a[0]), plain(raw[0]));
    assert.deepEqual(plain(a.at(-1)), plain(raw.at(-1)));
    if (['w1', 'w2', 'w3'].includes(w.id)) {
      const segment = a
        .slice(1)
        .map((q, i) => [a[i], q])
        .find(([u, v]) => u[1] === v[1] && Math.min(u[0], v[0]) <= 13 && Math.max(u[0], v[0]) >= 17);
      assert.ok(segment);
      tracks.push(segment[0][1]);
    }
  }
  assert.equal(new Set(tracks).size, 3);
});
test('straight and automatic orthogonal display share identical endpoint-only JSON', () => {
  const d = p(),
    before = JSON.stringify(d),
    w = d.wires[3];
  assert.equal(Bread.wirePoints(d, w).length, 2);
  const path = Bread.wirePoints(d, w, 'orthogonal');
  assert.equal(path.length, 3);
  for (let i = 1; i < path.length; i++)
    assert.ok(path[i][0] === path[i - 1][0] || path[i][1] === path[i - 1][1]);
  for (const route of ['straight', 'orthogonal']) {
    const l = Bread.layout(d, route);
    for (const wire of d.wires) {
      const pts = l.paths.get(wire.id);
      assert.deepEqual(plain(pts[0]), plain(Bread.hole(d, wire.from).p));
      assert.deepEqual(plain(pts.at(-1)), plain(Bread.hole(d, wire.to).p));
    }
  }
  assert.equal(JSON.stringify(d), before);
});
test('every pair of conflicting wires is assigned different layers', () => {
  const l = Bread.layout(p());
  for (const [id, others] of l.conflicts)
    for (const q of others) assert.notEqual(l.layers.get(id), l.layers.get(q));
});
test('reject invalid JSON, bad pin anchors, duplicate holes, identical endpoints and board overlap', () => {
  assert.throws(() => Bread.validate({ version: 2 }));
  let d = p();
  d.chips[0].anchor.hole = 'Z99';
  assert.throws(() => Bread.validate(d));
  d = p();
  d.wires[1].from = d.wires[0].from;
  assert.throws(() => Bread.validate(d));
  d = p();
  d.wires[0].to = d.wires[0].from;
  assert.throws(() => Bread.validate(d));
  d = p();
  d.boards.push({ ...d.boards[0], id: 'other' });
  assert.throws(() => Bread.validate(d));
});
test('cache remains correct when board geometry changes', () => {
  const b = Bread.preset(170);
  assert.equal(Bread.boardHoles(b).length, 170);
  b.columns = 20;
  assert.equal(Bread.boardHoles(b).length, 200);
  b.x = 10;
  assert.equal(Bread.boardHoles(b)[0].p[0], 10);
});

test('two-pin components have real endpoints, a central body and independent labels', () => {
  const d = p(),
    part = d.components[0],
    g = Bread.partGeometry(d, part);
  assert.equal(g.length, 4);
  assert.equal(g.width, 1.9);
  assert.deepEqual(plain(g.mid), [8, 9]);
  assert.equal(Bread.partError(d, part), null);
  assert.equal(Bread.occupied(d).get(Bread.refKey(part.from)), part.id);
  assert.equal(Bread.layout(d).layers.has(part.id), false);
  assert.deepEqual(plain(Bread.validate(plain(d)).components), plain(d.components));
});
test('two-pin components reject collisions, same-hole and missing endpoints', () => {
  let d = p();
  d.components[0].from = d.wires[0].from;
  assert.throws(() => Bread.validate(d));
  d = p();
  d.components[0].to = d.components[0].from;
  assert.throws(() => Bread.validate(d));
  d = p();
  d.components[0].to = { board: 'missing', hole: 'A1' };
  assert.throws(() => Bread.validate(d));
});
test('wires and two-pin components can connect identically named holes on separate boards', () => {
  const d = Bread.blank();
  const left = d.boards[0], right = Bread.preset(170, 50, 2);
  d.boards.push(right);
  const ends = (hole) => ({ from: { board: left.id, hole }, to: { board: right.id, hole } });
  d.wires.push({ id: 'wire', ...ends('A1'), color: '#123456' });
  d.components.push({ id: 'part', ...ends('B1'), label: 'R' });
  assert.equal(Bread.partError(d, d.components[0]), null);
  const saved = Bread.validate(plain(d));
  assert.equal(Bread.occupied(saved).size, 4);
  assert.deepEqual(plain(Bread.wirePoints(saved, saved.wires[0])), [[0, 0], [50, 2]]);
  assert.deepEqual(plain(Bread.partGeometry(saved, saved.components[0]).mid), [25, 2]);

  const board = [{ type: 'board', id: right.id }];
  const moved = Bread.transformSelection(saved, Bread.copySelection(saved, board), [4, 0], false).project;
  assert.deepEqual(plain(Bread.wirePoints(moved, moved.wires[0])), [[0, 0], [54, 2]]);
  assert.deepEqual(plain(Bread.partGeometry(moved, moved.components[0]).b), [54, 3]);
  const deleted = Bread.withoutSelection(moved, board);
  assert.equal(deleted.components.length + deleted.wires.length, 0);

  d.components[0].to = d.wires[0].to;
  assert.throws(() => Bread.validate(d), /重复占用/);
});
test('accept only the current project schema; reject unsupported versions and extra fields', () => {
  for (const version of [1, 2, 4]) assert.throws(() => Bread.validate({ ...plain(p()), version }), /版本/);
  let d = p();
  d.wires[0].via = [[1, 2]];
  assert.throws(() => Bread.validate(d));
  d = p();
  delete d.chips;
  assert.throws(() => Bread.validate(d));
});

test('selection transforms are atomic, keep relative positions, and remap chip labels', () => {
  const doc = p();
  const clip = Bread.copySelection(doc, [{ type: 'chip', id: 'chip-1' }]);
  const copy = Bread.transformSelection(doc, clip, [0, 0], false).project;
  assert.deepEqual(plain(copy), plain(doc));
  const blank = Bread.blank();
  const result = Bread.transformSelection(blank, clip, [3, 0], true);
  const chip = result.project.chips[0];
  assert.notEqual(chip.id, 'chip-1');
  assert.equal(chip.anchor.hole, 'E8');
  assert.equal(result.project.labels[0].target, chip.id);
  assert.equal(result.items[0].id, chip.id);
  assert.throws(() => Bread.transformSelection(doc, clip, [0, 0], true));
  assert.equal(doc.chips.length, 2);
  const wires = Bread.copySelection(doc, [
    { type: 'wire', id: 'w1' },
    { type: 'wire', id: 'w2' },
  ]);
  const moved = Bread.transformSelection(doc, wires, [0, -1], false).project;
  assert.deepEqual(plain(moved.wires.slice(0, 2).map((w) => w.from.hole)), ['C6', 'C9']);
  assert.throws(() => Bread.transformSelection(doc, wires, [0, 2], false));
  assert.equal(doc.wires[0].from.hole, 'D6');
});
test('box selection respects visible wires, and board copies include attached components', () => {
  const doc = p();
  const items = Bread.inBox(
    doc,
    [-4, -6],
    [40, 22],
    { layer: 1, offset: true, route: 'straight', cumulative: false },
    Bread.layout(doc),
  );
  assert.equal(items.filter((x) => x.type === 'wire').length, 1);
  assert.ok(!items.some((x) => x.type === 'board'));
  const board = [{ id: 'board-1', type: 'board' }];
  const copy = Bread.transformSelection(doc, Bread.copySelection(doc, board), [40, 0], true).project;
  assert.equal(copy.boards.length, 2);
  assert.equal(copy.wires.length, 14);
  assert.equal(copy.components[3].from.board, copy.boards[1].id);
  assert.equal(copy.labels[3].target, copy.chips[3].id);
  assert.deepEqual(plain(Bread.withoutSelection(copy, board)).wires.length, 7);
  assert.throws(() => Bread.transformSelection(doc, Bread.copySelection(doc, board), [1, 0], true));
});
test('library keeps ten distinct versions, detects stale writers and preserves data on quota errors', () => {
  let raw = null;
  const store = {
    getItem: (key) => (key === 'bread.library.v1' ? raw : null),
    setItem: (_, value) => {
      raw = value;
    },
  };
  const a = new Bread.DraftLibrary(),
    b = new Bread.DraftLibrary();
  a.load(store);
  b.load(store);
  for (let i = 0; i < 12; i++) a.save(store, 'a', { ...p(), name: 'revision ' + i });
  a.save(store, 'a', a.records[0].versions[0].project);
  assert.equal(a.records[0].versions.length, 10);
  assert.equal(a.records[0].versions.at(-1).project.name, 'revision 2');
  assert.throws(() => b.save(store, 'b', p()));
  const before = raw;
  store.setItem = () => {
    throw Error('quota');
  };
  assert.throws(() => a.save(store, 'a', p()));
  assert.equal(raw, before);
  assert.equal(a.records[0].versions[0].project.name, 'revision 11');
});
