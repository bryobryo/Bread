namespace Bread {
  export type Point = [number, number];
  export type Ref = { board: string; hole: string };
  export type Board = {
    id: string;
    x: number;
    y: number;
    columns: number;
    rows: number;
    gap: number;
    railHoles: number;
    split: boolean;
  };
  export type Chip = {
    id: string;
    anchor: Ref;
    kind: 'dip' | 'inline';
    pins: number;
    spacing: number;
    rotation: 0 | 90 | 180 | 270;
  };
  export type Part = { id: string; from: Ref; to: Ref; label: string };
  export type Wire = { id: string; from: Ref; to: Ref; color: string };
  export type Label = {
    id: string;
    text: string;
    x: number;
    y: number;
    color: string;
    size: number;
    target?: string;
  };
  export type Project = {
    version: 3;
    name: string;
    boards: Board[];
    chips: Chip[];
    components: Part[];
    wires: Wire[];
    labels: Label[];
  };
  export type Hole = { id: string; p: Point; net: string; rail?: boolean };
  export type Route = 'straight' | 'orthogonal';
  export type Seg = {
    wire: string;
    i: number;
    a: Point;
    b: Point;
    key: string;
    normal: Point;
    lo: number;
    hi: number;
    lane: number;
    offset: number;
  };
  export const COLORS = [
    '#2563eb',
    '#e5484d',
    '#16865b',
    '#d97706',
    '#8758c7',
    '#1e293b',
    '#0891b2',
    '#c24178',
  ];
  export const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
  export const eq = (a: Point, b: Point) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
  export const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
  export const refKey = (r: Ref) => `${r.board}/${r.hole}`;
  export const id = (prefix: string) =>
    prefix +
    '_' +
    (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)).replace(/-/g, '').slice(0, 12);
  export function preset(size: 170 | 400 | 830, x = 0, y = 0): Board {
    return {
      id: id('b'),
      x,
      y,
      columns: size === 170 ? 17 : size === 400 ? 30 : 63,
      rows: 5,
      gap: 3,
      railHoles: size === 170 ? 0 : size === 400 ? 25 : 50,
      split: false,
    };
  }
  const holeCache = new WeakMap<
    Board,
    { key: string; holes: Hole[]; byId: Map<string, Hole>; byPoint: Map<string, Hole> }
  >();
  export function boardHoles(b: Board): Hole[] {
    const key = [b.x, b.y, b.columns, b.rows, b.gap, b.railHoles, b.split].join(',');
    const cached = holeCache.get(b);
    if (cached?.key === key) return cached.holes;
    const h: Hole[] = [];
    const bottom = 2 * (b.rows - 1) + b.gap;
    for (let r = 0; r < b.rows * 2; r++)
      for (let c = 0; c < b.columns; c++)
        h.push({
          id: String.fromCharCode(65 + r) + (c + 1),
          p: [b.x + c, b.y + (r < b.rows ? r : r - 1 + b.gap)],
          net: `${r < b.rows ? 'A' : 'B'}:${c + 1}`,
        });
    if (b.railHoles) {
      const groups = Math.ceil(b.railHoles / 5);
      const extra = Math.min(groups - 1, b.columns - b.railHoles);
      const span = b.railHoles + extra;
      const start = Math.floor((b.columns - span) / 2);
      for (const [prefix, y] of [
        ['T+', -3],
        ['T-', -2],
        ['B+', bottom + 2],
        ['B-', bottom + 3],
      ] as [string, number][]) {
        for (let i = 0; i < b.railHoles; i++) {
          const c = start + i + Math.min(Math.floor(i / 5), extra);
          h.push({
            id: prefix + (i + 1),
            p: [b.x + c, b.y + y],
            net: prefix + (b.split ? (i < Math.ceil(b.railHoles / 2) ? ':1' : ':2') : ''),
            rail: true,
          });
        }
      }
    }
    holeCache.set(b, {
      key,
      holes: h,
      byId: new Map(h.map((x) => [x.id, x])),
      byPoint: new Map(h.map((x) => [x.p.join(','), x])),
    });
    return h;
  }
  export function boardsOverlap(first: Board, second: Board) {
    const a = boardBounds(first),
      b = boardBounds(second);
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }
  export function boardBounds(b: Board) {
    const bottom = 2 * (b.rows - 1) + b.gap;
    return {
      x: b.x - 1.3,
      y: b.y - (b.railHoles ? 4.1 : 1.5),
      w: b.columns + 1.6,
      h: bottom + (b.railHoles ? 8.2 : 3),
    };
  }
  export function hole(p: Project, r: Ref): Hole | undefined {
    const b = p.boards.find((b) => b.id === r.board);
    if (!b) return;
    boardHoles(b);
    return holeCache.get(b)!.byId.get(r.hole);
  }
  export function holeAt(p: Project, bid: string, pt: Point): Hole | undefined {
    const b = p.boards.find((b) => b.id === bid);
    if (!b) return;
    boardHoles(b);
    return holeCache.get(b)!.byPoint.get(pt.join(','));
  }
  export const snap = (p: Point): Point => [Math.round(p[0]), Math.round(p[1])];
  export function nearestHole(p: Project, pt: Point) {
    // All holes lie on the integer grid. A radius below half a grid unit admits only one point.
    const [x, y] = snap(pt);
    if ((x - pt[0]) ** 2 + (y - pt[1]) ** 2 > 0.47 ** 2) return;
    for (const board of p.boards) {
      const box = boardBounds(board);
      if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) continue;
      const hole = holeAt(p, board.id, [x, y]);
      if (hole) return { ref: { board: board.id, hole: hole.id }, hole };
    }
  }
  export function rotate(p: Point, r: number): Point {
    return r === 90 ? [-p[1], p[0]] : r === 180 ? [-p[0], -p[1]] : r === 270 ? [p[1], -p[0]] : p;
  }
  export function pinOffsets(c: Pick<Chip, 'kind' | 'pins' | 'spacing'>): { number: number; p: Point }[] {
    const out: { number: number; p: Point }[] = [];
    if (c.kind === 'dip') {
      let n = c.pins / 2;
      for (let i = 0; i < n; i++) {
        out.push({ number: c.pins - i, p: [i, 0] }, { number: i + 1, p: [i, c.spacing] });
      }
    } else for (let i = 0; i < c.pins; i++) out.push({ number: i + 1, p: [i, 0] });
    return out;
  }
  export function chipPins(p: Project, c: Chip): { number: number; p: Point; ref: Ref | null }[] {
    const a = hole(p, c.anchor);
    if (!a) return [];
    return pinOffsets(c).map((k) => {
      const pt = add(a.p, rotate(k.p, c.rotation));
      const h = holeAt(p, c.anchor.board, pt);
      return { number: k.number, p: pt, ref: h ? { board: c.anchor.board, hole: h.id } : null };
    });
  }
  export function occupied(p: Project, ignore?: string): Map<string, string> {
    const m = new Map<string, string>();
    for (const c of p.chips)
      if (c.id !== ignore) for (const pin of chipPins(p, c)) if (pin.ref) m.set(refKey(pin.ref), c.id);
    for (const w of [...p.wires, ...p.components])
      if (w.id !== ignore) {
        m.set(refKey(w.from), w.id);
        m.set(refKey(w.to), w.id);
      }
    return m;
  }
  export function canPlace(p: Project, c: Chip): string | null {
    const pins = chipPins(p, c);
    if (pins.length !== c.pins || pins.some((x) => !x.ref)) return '所有引脚必须落在同一块面包板的有效孔位上';
    const used = occupied(p, c.id);
    if (pins.some((x) => used.has(refKey(x.ref!)))) return '引脚孔位已被占用';
    return null;
  }
  export function partError(p: Project, c: Part): string | null {
    if (!hole(p, c.from) || !hole(p, c.to) || refKey(c.from) === refKey(c.to))
      return '元件需要两个不同的有效孔位';
    if (c.from.board !== c.to.board) return '两引脚元件必须位于同一块面包板';
    const used = occupied(p, c.id);
    if (used.has(refKey(c.from)) || used.has(refKey(c.to))) return '元件引脚孔位已占用';
    return null;
  }
  export function partGeometry(p: Project, c: Part) {
    const a = hole(p, c.from)!.p,
      b = hole(p, c.to)!.p,
      dx = b[0] - a[0],
      dy = b[1] - a[1],
      length = Math.hypot(dx, dy),
      mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const width = Math.min(1.9, length * 0.62),
      height = Math.min(0.64, length * 0.48);
    const normal: Point = [-dy / length, dx / length];
    if (normal[1] > 0 || (normal[1] === 0 && normal[0] > 0)) {
      normal[0] *= -1;
      normal[1] *= -1;
    }
    const label: Point = [mid[0] + normal[0] * (height / 2 + 0.43), mid[1] + normal[1] * (height / 2 + 0.43)];
    return { a, b, mid, angle, length, width, height, label };
  }
  export function simplify(pts: Point[]): Point[] {
    const out: Point[] = [];
    for (const p of pts) {
      if (out.length && eq(out[out.length - 1], p)) continue;
      out.push(p);
      while (out.length >= 3) {
        const [a, b, c] = out.slice(-3);
        if (
          (a[0] === b[0] && b[0] === c[0] && (b[1] - a[1]) * (c[1] - b[1]) >= 0) ||
          (a[1] === b[1] && b[1] === c[1] && (b[0] - a[0]) * (c[0] - b[0]) >= 0)
        )
          out.splice(out.length - 2, 1);
        else break;
      }
    }
    return out;
  }
  export function orthogonal(a: Point, b: Point, vertical = false): Point[] {
    return simplify([a, vertical ? [a[0], b[1]] : [b[0], a[1]], b]);
  }
  // Route is a display preference, not part of the electrical connection.
  export function wirePoints(p: Project, w: Wire, route: Route = 'straight'): Point[] {
    const a = hole(p, w.from),
      b = hole(p, w.to);
    if (!a || !b) return [];
    return route === 'orthogonal' ? orthogonal(a.p, b.p) : [a.p, b.p];
  }
  function gcd(a: number, b: number): number {
    a = Math.abs(a);
    b = Math.abs(b);
    while (b) {
      const r = a % b;
      a = b;
      b = r;
    }
    return a;
  }
  // Integer lattice: canonical primitive direction and exact line invariant.
  export function segments(p: Project, route: Route = 'straight'): Seg[] {
    const out: Seg[] = [];
    for (const w of p.wires) {
      const pts = wirePoints(p, w, route);
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i],
          b = pts[i + 1];
        let dx = b[0] - a[0],
          dy = b[1] - a[1];
        if (!dx && !dy) continue;
        const g = gcd(dx, dy);
        dx /= g;
        dy /= g;
        if (dx < 0 || (dx === 0 && dy < 0)) {
          dx = -dx;
          dy = -dy;
        }
        const cross = dx * a[1] - dy * a[0],
          u = dx * a[0] + dy * a[1],
          v = dx * b[0] + dy * b[1],
          len = Math.hypot(dx, dy);
        out.push({
          wire: w.id,
          i,
          a,
          b,
          key: `${dx},${dy}:${cross}`,
          normal: [-dy / len, dx / len],
          lo: Math.min(u, v),
          hi: Math.max(u, v),
          lane: 0,
          offset: 0,
        });
      }
    }
    return out;
  }
  export function overlap(a: Seg, b: Seg): boolean {
    return a.key === b.key && Math.min(a.hi, b.hi) > Math.max(a.lo, b.lo);
  }
  export function layout(p: Project, route: Route = 'straight') {
    const segs = segments(p, route),
      conflicts = new Map<string, Set<string>>(p.wires.map((w) => [w.id, new Set()]));
    const groups = new Map<string, Seg[]>();
    for (const s of segs) {
      if (!groups.has(s.key)) groups.set(s.key, []);
      groups.get(s.key)!.push(s);
    }
    for (const group of groups.values()) {
      const sorted = [...group].sort((a, b) => a.lo - b.lo || a.hi - b.hi);
      let cluster: Seg[] = [];
      let right = -Infinity;
      const assign = () => {
        let max = 0;
        const done: Seg[] = [];
        for (const s of cluster) {
          const used = new Set(done.filter((q) => q.wire !== s.wire && overlap(q, s)).map((q) => q.lane));
          let n = 0;
          while (used.has(n === 0 ? 0 : n % 2 ? Math.ceil(n / 2) : -n / 2)) n++;
          s.lane = n === 0 ? 0 : n % 2 ? Math.ceil(n / 2) : -n / 2;
          max = Math.max(max, Math.abs(s.lane));
          for (const q of done)
            if (q.wire !== s.wire && overlap(q, s)) {
              conflicts.get(s.wire)!.add(q.wire);
              conflicts.get(q.wire)!.add(s.wire);
            }
          done.push(s);
        }
        const step = max ? Math.min(0.19, 0.38 / max) : 0;
        for (const s of cluster) s.offset = s.lane * step;
      };
      for (const s of sorted) {
        if (s.lo >= right && cluster.length) {
          assign();
          cluster = [];
          right = -Infinity;
        }
        cluster.push(s);
        right = Math.max(right, s.hi);
      }
      if (cluster.length) assign();
    }
    const layers = new Map<string, number>();
    for (const w of p.wires) {
      const used = new Set(
        [...conflicts.get(w.id)!].map((x) => layers.get(x)).filter((x) => x !== undefined),
      );
      let l = 0;
      while (used.has(l)) l++;
      layers.set(w.id, l);
    }
    const paths = new Map<string, Point[]>(),
      byWire = new Map<string, Seg[]>();
    for (const s of segs) {
      if (!byWire.has(s.wire)) byWire.set(s.wire, []);
      byWire.get(s.wire)!.push(s);
    }
    const delta = (s: Seg): Point => [s.normal[0] * s.offset, s.normal[1] * s.offset];
    const taper = (s: Seg, fromStart: boolean): Point => {
      const a = fromStart ? s.a : s.b,
        b = fromStart ? s.b : s.a,
        len = Math.hypot(b[0] - a[0], b[1] - a[1]),
        d = Math.min(0.3, len / 4);
      return add(add(a, [((b[0] - a[0]) * d) / len, ((b[1] - a[1]) * d) / len]), delta(s));
    };
    for (const w of p.wires) {
      const ss = byWire.get(w.id) ?? [];
      if (!ss.length) continue;
      const first = ss[0],
        last = ss[ss.length - 1],
        pts: Point[] = [first.a];
      if (first.offset) pts.push(taper(first, true));
      for (let i = 0; i < ss.length - 1; i++) {
        const a = ss[i],
          b = ss[i + 1]; // auto orthogonal routes have only a right-angle join
        pts.push(add(add(a.b, delta(a)), delta(b)));
      }
      if (last.offset) pts.push(taper(last, false));
      pts.push(last.b);
      paths.set(
        w.id,
        pts.filter((q, i) => i === 0 || !eq(q, pts[i - 1])),
      );
    }
    return {
      paths,
      layers,
      conflicts,
      count: p.wires.length ? Math.max(...layers.values()) + 1 : 0,
      overlaps: [...conflicts.values()].filter((x) => x.size).length,
    };
  }
  export function labelPosition(p: Project, l: Label): Point {
    const c = l.target ? p.chips.find((c) => c.id === l.target) : undefined;
    const a = c && hole(p, c.anchor);
    return a ? add(a.p, rotate([l.x, l.y], c!.rotation)) : [l.x, l.y];
  }
  export function bounds(p: Project) {
    const pts: Point[] = [];
    for (const b of p.boards) {
      const r = boardBounds(b);
      pts.push([r.x, r.y], [r.x + r.w, r.y + r.h]);
    }
    for (const w of p.wires) pts.push(...wirePoints(p, w));
    for (const c of p.components) {
      const g = partGeometry(p, c);
      pts.push(
        [g.mid[0] - g.width / 2 - 0.35, g.mid[1] - g.width / 2 - 0.35],
        [g.mid[0] + g.width / 2 + 0.35, g.mid[1] + g.width / 2 + 0.35],
      );
      if (c.label) {
        const width =
          [...c.label].reduce((n, ch) => n + (/[^\u0000-\u00ff]/.test(ch) ? 1.08 : 0.65), 0) * 0.55;
        pts.push([g.label[0] - width / 2, g.label[1] - 0.55], [g.label[0] + width / 2, g.label[1] + 0.55]);
      }
    }
    for (const l of p.labels) {
      const q = labelPosition(p, l),
        width = [...l.text].reduce((n, c) => n + (/[^\u0000-\u00ff]/.test(c) ? 1.08 : 0.65), 0) * l.size;
      pts.push([q[0] - width / 2, q[1] - l.size], [q[0] + width / 2, q[1] + l.size]);
    }
    if (!pts.length) return { x: -3, y: -3, w: 36, h: 22 };
    let loX = Infinity,
      loY = Infinity,
      hiX = -Infinity,
      hiY = -Infinity;
    for (const [x, y] of pts) {
      loX = Math.min(loX, x);
      loY = Math.min(loY, y);
      hiX = Math.max(hiX, x);
      hiY = Math.max(hiY, y);
    }
    const x = loX - 1.1,
      y = loY - 1.1;
    return { x, y, w: hiX - x + 1.1, h: hiY - y + 1.1 };
  }
  export function blank(): Project {
    return {
      version: 3,
      name: '未命名工程',
      boards: [preset(400)],
      chips: [],
      components: [],
      wires: [],
      labels: [],
    };
  }
  export function demo(): Project {
    const b = preset(400);
    b.id = 'board-1';
    const ref = (hole: string): Ref => ({ board: b.id, hole });
    return {
      version: 3,
      name: '重叠导线示例',
      boards: [b],
      chips: [
        { id: 'chip-1', anchor: ref('E5'), kind: 'dip', pins: 14, spacing: 3, rotation: 0 },
        { id: 'chip-2', anchor: ref('E19'), kind: 'dip', pins: 14, spacing: 3, rotation: 0 },
      ],
      components: [
        { id: 'part-1', from: ref('H7'), to: ref('H11'), label: 'R1 · 1 kΩ' },
        { id: 'part-2', from: ref('I21'), to: ref('I25'), label: 'C1 · 100 nF' },
      ],
      wires: [
        { id: 'w1', from: ref('D6'), to: ref('D20'), color: COLORS[0] },
        { id: 'w2', from: ref('D9'), to: ref('D23'), color: COLORS[2] },
        { id: 'w3', from: ref('D13'), to: ref('D26'), color: COLORS[3] },
        { id: 'w4', from: ref('T+4'), to: ref('A5'), color: COLORS[1] },
        { id: 'w5', from: ref('G5'), to: ref('G19'), color: COLORS[4] },
        { id: 'w6', from: ref('J11'), to: ref('B-10'), color: COLORS[5] },
        { id: 'w7', from: ref('C16'), to: ref('J16'), color: COLORS[6] },
      ],
      labels: [
        { id: 'l1', target: 'chip-1', text: 'U1 · DIP-14', x: 3, y: 1.5, size: 0.66, color: '#f8fafc' },
        { id: 'l2', target: 'chip-2', text: 'U2 · DIP-14', x: 3, y: 1.5, size: 0.66, color: '#f8fafc' },
      ],
    };
  }
  export function validate(raw: unknown): Project {
    const fail = (s: string): never => {
      throw Error(s);
    };
    const obj = (v: any) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const n = (v: any, min: number, max: number, int = false) =>
      typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max && (!int || Number.isInteger(v));
    const str = (v: any, max = 100) => typeof v === 'string' && v.length > 0 && v.length <= max;
    const color = (v: any) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
    const fields = (v: any, allowed: string) => Object.keys(v).every((k) => allowed.split(' ').includes(k));
    const ref = (r: any) => obj(r) && fields(r, 'board hole') && str(r.board, 80) && str(r.hole, 20);
    const collections = ['boards', 'chips', 'components', 'wires', 'labels'];
    const q = raw as any;
    if (
      !obj(q) ||
      q.version !== 3 ||
      !str(q.name, 120) ||
      !fields(q, 'version name ' + collections.join(' '))
    )
      fail('不支持的工程格式或版本，需要 Bread v3 JSON');
    for (const k of collections)
      if (!Array.isArray(q[k]) || q[k].length > (k === 'boards' ? 12 : 1000))
        fail('对象数量超出限制或格式错误：' + k);
    const ids = new Set<string>();
    for (const k of collections)
      for (const a of q[k]) {
        if (!obj(a) || !str(a.id, 80) || ids.has(a.id)) fail('对象 ID 缺失或重复');
        ids.add(a.id);
      }
    for (const b of q.boards)
      if (
        !fields(b, 'id x y columns rows gap railHoles split') ||
        !n(b.x, -10000, 10000, true) ||
        !n(b.y, -10000, 10000, true) ||
        !n(b.columns, 4, 100, true) ||
        !n(b.rows, 2, 8, true) ||
        !n(b.gap, 2, 10, true) ||
        !n(b.railHoles, 0, b.columns, true) ||
        typeof b.split !== 'boolean'
      )
        fail('面包板参数无效');
    for (let i = 0; i < q.boards.length; i++)
      for (let j = 0; j < i; j++) {
        if (boardsOverlap(q.boards[i], q.boards[j])) fail('面包板不能相互覆盖');
      }
    for (const c of q.chips)
      if (
        !fields(c, 'id anchor kind pins spacing rotation') ||
        !ref(c.anchor) ||
        !['dip', 'inline'].includes(c.kind) ||
        !n(c.pins, 2, 40, true) ||
        (c.kind === 'dip' && (c.pins < 4 || c.pins % 2)) ||
        !n(c.spacing, 2, 10, true) ||
        ![0, 90, 180, 270].includes(c.rotation)
      )
        fail('元件参数无效');
    for (const c of q.components)
      if (
        !fields(c, 'id from to label') ||
        !ref(c.from) ||
        !ref(c.to) ||
        typeof c.label !== 'string' ||
        c.label.length > 120
      )
        fail('两引脚元件参数无效');
    for (const w of q.wires)
      if (!fields(w, 'id from to color') || !ref(w.from) || !ref(w.to) || !color(w.color))
        fail('导线参数无效');
    for (const l of q.labels)
      if (
        !fields(l, 'id text x y color size target') ||
        !str(l.text, 160) ||
        !n(l.x, -10000, 10000) ||
        !n(l.y, -10000, 10000) ||
        !n(l.size, 0.35, 3) ||
        !color(l.color) ||
        (l.target !== undefined && !q.chips.some((c: any) => c.id === l.target))
      )
        fail('标注参数无效');
    const p = clone(q) as Project;
    const used = new Set<string>();
    for (const c of p.chips) {
      const pins = chipPins(p, c);
      if (pins.length !== c.pins || pins.some((x) => !x.ref)) fail('元件引脚没有落在有效孔位：' + c.id);
      for (const pin of pins) {
        const k = refKey(pin.ref!);
        if (used.has(k)) fail('重复占用孔位：' + k);
        used.add(k);
      }
    }
    for (const c of p.components) {
      if (
        !hole(p, c.from) ||
        !hole(p, c.to) ||
        c.from.board !== c.to.board ||
        refKey(c.from) === refKey(c.to)
      )
        fail('两引脚元件端点无效：' + c.id);
      for (const r of [c.from, c.to]) {
        const k = refKey(r);
        if (used.has(k)) fail('重复占用孔位：' + k);
        used.add(k);
      }
    }
    for (const w of p.wires) {
      if (!hole(p, w.from) || !hole(p, w.to) || refKey(w.from) === refKey(w.to))
        fail('导线端点无效：' + w.id);
      for (const r of [w.from, w.to]) {
        const k = refKey(r);
        if (used.has(k)) fail('重复占用孔位：' + k);
        used.add(k);
      }
    }
    return p;
  }
}
