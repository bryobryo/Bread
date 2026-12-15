namespace Bread {
  export const esc = (v: unknown) =>
    String(v).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
    );
  export const xy = (p: Point) => p.map((n) => Number(n.toFixed(4))).join(',');
  export const pathD = (pts: Point[]) => pts.map((p, i) => (i ? 'L' : 'M') + xy(p)).join(' ');
  export type View = {
    route: Route;
    editingWire?: string;
    editingPart?: string;
    offset: boolean;
    layer: number | null;
    cumulative: boolean;
    selected?: Set<string>;
    exporting?: boolean;
  };
  const t = (x: number, y: number, s: string, sz = 0.43, attrs = '') =>
    `<text x="${x}" y="${y}" font-size="${sz}" text-anchor="middle" dominant-baseline="middle" ${attrs}>${esc(s)}</text>`;
  export function drawBoard(b: Board, selected = false) {
    const r = boardBounds(b),
      last = 2 * (b.rows - 1) + b.gap;
    const holeList = boardHoles(b);
    let o = `<g data-type="board" data-id="${esc(b.id)}"><rect x="${r.x + 0.07}" y="${r.y + 0.12}" width="${r.w}" height="${r.h}" rx=".48" class="board-shadow" fill="#a3a6a7" opacity=".16"/><rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx=".48" class="board-body${selected ? ' picked' : ''}" fill="#f5f3ed" stroke="${selected ? '#2563eb' : '#c5c3bb'}" stroke-width="${selected ? 0.1 : 0.055}"/>`;
    const tx = b.x - 0.72,
      tw = b.columns + 0.44;
    const innerY = b.y - 0.55;
    const midY = b.y + b.rows - 1 + 0.56;
    const midH = b.gap - 1.12;
    o += `<rect x="${tx}" y="${innerY}" width="${tw}" height="${b.rows + 0.1}" rx=".16" class="board-bank" fill="#fbfaf6" stroke="#e6e2d9" stroke-width=".035"/><rect x="${tx}" y="${b.y + b.rows - 1 + b.gap - 0.55}" width="${tw}" height="${b.rows + 0.1}" rx=".16" class="board-bank" fill="#fbfaf6" stroke="#e6e2d9" stroke-width=".035"/><rect x="${tx}" y="${midY}" width="${tw}" height="${midH}" rx=".13" class="board-gap" fill="#dedcd4"/><path d="M${tx + 0.08} ${midY + 0.16}h${tw - 0.16}" class="gap-edge" stroke="#bcbab2" stroke-width=".055"/>`;
    for (let i = 0; i < b.columns; i++) {
      if (i === 0 || i === b.columns - 1 || (i + 1) % 5 === 0) {
        o +=
          t(b.x + i, b.y - 0.89, String(i + 1), 0.39, 'class="board-index" fill="#77766d"') +
          t(b.x + i, b.y + last + 0.88, String(i + 1), 0.39, 'class="board-index" fill="#77766d"');
      }
    }
    for (let i = 0; i < 2 * b.rows; i++) {
      const y = b.y + (i < b.rows ? i : i - 1 + b.gap),
        s = String.fromCharCode(65 + i);
      o += t(b.x - 0.91, y, s, 0.4, 'class="board-index" fill="#77766d"') + t(b.x + b.columns - 0.1, y, s, 0.4, 'class="board-index" fill="#77766d"');
    }
    if (b.railHoles) {
      for (const [pre, y, c] of [
        ['T+', b.y - 3, '#df5253'],
        ['T-', b.y - 2, '#4c79bc'],
        ['B+', b.y + last + 2, '#df5253'],
        ['B-', b.y + last + 3, '#4c79bc'],
      ] as [string, number, string][]) {
        const rail = pre[1] === '+' ? 'rail-positive' : 'rail-negative';
        const h = holeList.filter((h) => h.id.startsWith(pre));
        const lineY = y + (pre[1] === '+' ? -0.47 : 0.47);
        const line = (a: number, z: number) =>
          `<path d="M${a} ${lineY}H${z}" class="${rail}" stroke="${c}" stroke-width=".085" stroke-linecap="round"/>`;
        if (b.split && h.length > 1) {
          const m = Math.ceil(h.length / 2);
          o +=
            line(h[0].p[0] - 0.35, h[m - 1].p[0] + 0.22) +
            line(h[m].p[0] - 0.22, h[h.length - 1].p[0] + 0.35);
        } else o += line(h[0].p[0] - 0.35, h[h.length - 1].p[0] + 0.35);
        o +=
          t(b.x - 0.91, y, pre[1], 0.57, `class="${rail}" fill="${c}" font-weight="650"`) +
          t(b.x + b.columns - 0.1, y, pre[1], 0.57, `class="${rail}" fill="${c}" font-weight="650"`);
      }
    }
    for (const h of holeList) {
      const [x, y] = h.p;
      o += `<g><rect x="${x - 0.18}" y="${y - 0.18}" width=".36" height=".36" rx=".05" fill="#c6c4ba"/><rect x="${x - 0.115}" y="${y - 0.115}" width=".23" height=".23" rx=".035" fill="#74776f"/></g>`;
    }
    return o + '</g>';
  }
  export function drawChip(p: Project, c: Chip, selected = false, ghost = false, invalid = false) {
    const a = hole(p, c.anchor);
    if (!a) return '';
    const pins = pinOffsets(c);
    let o = `<g data-type="chip" data-id="${esc(c.id)}" transform="translate(${xy(a.p)}) rotate(${c.rotation})"${ghost ? ' opacity=".68" pointer-events="none"' : ''}>`;
    const width = c.kind === 'dip' ? c.pins / 2 : c.pins;
    const y = c.kind === 'dip' ? 0.32 : -0.39;
    const height = c.kind === 'dip' ? c.spacing - 0.64 : 0.78;
    for (const pin of pins) {
      const [x, py] = pin.p;
      const dy = c.kind === 'dip' ? (py === 0 ? 0.47 : -0.47) : 0;
      o += `<path d="M${x} ${py}v${dy}" stroke="#9b9da3" stroke-width=".30" stroke-linecap="round"/><rect x="${x - 0.115}" y="${py - 0.115}" width=".23" height=".23" rx=".03" class="chip-pin" fill="#5c6570"/>`;
    }
    o += `<rect x="-.44" y="${y}" width="${width - 0.12}" height="${height}" rx=".15" class="chip-case${selected ? ' picked' : ''}${invalid ? ' invalid' : ''}" fill="${invalid ? '#b84444' : '#343b45'}" stroke="${selected ? '#2563eb' : '#202831'}" stroke-width="${selected ? 0.13 : 0.07}"/><rect x="-.28" y="${y + 0.14}" width="${width - 0.44}" height="${Math.max(0.1, height - 0.28)}" rx=".09" class="chip-face" fill="#404854"/>`;
    if (c.kind === 'dip') {
      const cy = c.spacing / 2;
      o += `<path d="M-.44 ${cy - 0.34}a.34 .34 0 0 1 0 .68" fill="#818995"/><circle cx="-.02" cy="${c.spacing - 0.63}" r=".10" fill="#c7cdd5"/>`;
    }
    for (const pin of pins) {
      const [x, py] = pin.p;
      const yy = c.kind === 'dip' ? (py === 0 ? y + 0.29 : y + height - 0.28) : -0.02;
      o += t(x, yy, String(pin.number), 0.27, 'fill="#d4d8df" font-family="monospace" pointer-events="none"');
    }
    return o + '</g>';
  }
  export function drawPart(p: Project, c: Part, selected = false, ghost = false) {
    const g = partGeometry(p, c),
      { a, b, mid, angle, width, height, label } = g;
    return `<g data-type="part" data-id="${esc(c.id)}"${ghost ? ' opacity=".65" pointer-events="none"' : ''}>${selected ? `<path d="${pathD([a, b])}" stroke="#93c5fd" stroke-width=".45" opacity=".7"/>` : ''}<path d="${pathD([a, b])}" class="part-lead" stroke="#636971" stroke-width=".15" stroke-linecap="round"/><g transform="translate(${xy(mid)}) rotate(${angle})"><rect x="${-width / 2}" y="${-height / 2}" width="${width}" height="${height}" rx=".08" class="part-case${selected ? ' picked' : ''}" fill="#fffdf7" stroke="${selected ? '#2563eb' : '#3b4149'}" stroke-width=".12"/></g>${[a, b].map((q) => `<circle cx="${q[0]}" cy="${q[1]}" r=".17" fill="#636971" stroke="#fff" stroke-width=".04"/>`).join('')}${c.label ? t(label[0], label[1], c.label, 0.55, 'fill="#334155" font-weight="600" paint-order="stroke" stroke="#fbfaf6" stroke-width=".09" stroke-linejoin="round"') : ''}${!ghost ? `<path d="${pathD([a, b])}" fill="none" stroke="transparent" stroke-width=".44" class="wire-hit"/>` : ''}</g>`;
  }
  export function drawWire(p: Project, w: Wire, pts: Point[], selected = false, interactive = false) {
    if (!pts.length) return '';
    const d = pathD(pts);
    // Give very dark wires a light edge on the dark canvas, even for custom colors.
    const rgb = parseInt(w.color.slice(1), 16);
    const dim = (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 < 78;
    const a = hole(p, w.from)!.p,
      b = hole(p, w.to)!.p;
    return `<g data-type="wire" data-id="${esc(w.id)}" color="${w.color}">${selected ? `<path d="${d}" fill="none" stroke="#93c5fd" stroke-width=".36" stroke-linejoin="round" stroke-linecap="round" opacity=".7"/>` : ''}<path d="${d}" fill="none" class="wire-edge${dim ? ' dim' : ''}" stroke="#fbfaf6" stroke-width=".19" stroke-linejoin="round" stroke-linecap="round"/><path d="${d}" fill="none" class="wire-core" stroke="${w.color}" stroke-width=".115" stroke-linejoin="round" stroke-linecap="round"/>${interactive ? `<path d="${d}" fill="none" stroke="transparent" stroke-width=".37" stroke-linejoin="round" stroke-linecap="round" class="wire-hit"/>` : ''}${[a, b].map((q) => `<circle cx="${q[0]}" cy="${q[1]}" r=".185" fill="${w.color}" stroke="#fff" stroke-width=".045"/>`).join('')}</g>`;
  }
  export function drawLabel(p: Project, l: Label, selected = false) {
    const q = labelPosition(p, l);
    const wide = Math.max(0.7, l.text.length * l.size * 0.56);
    return `<g data-type="label" data-id="${esc(l.id)}">${selected ? `<rect x="${q[0] - wide / 2 - 0.2}" y="${q[1] - l.size * 0.65}" width="${wide + 0.4}" height="${l.size * 1.3}" rx=".13" fill="none" stroke="#2563eb" stroke-width=".07" stroke-dasharray=".16 .10"/>` : ''}<text x="${q[0]}" y="${q[1]}" font-size="${l.size}" font-weight="550" color="${l.color}" fill="${l.color}" text-anchor="middle" dominant-baseline="middle" paint-order="stroke" stroke="${l.color === '#f8fafc' ? 'none' : '#fbfaf6'}" stroke-width=".055" stroke-linejoin="round">${esc(l.text)}</text></g>`;
  }
  export function visibleWirePath(p: Project, w: Wire, v: View, lay: ReturnType<typeof layout>) {
    const layer = lay.layers.get(w.id) ?? 0;
    if (v.layer !== null && (v.cumulative ? layer > v.layer : layer !== v.layer)) return;
    return (v.offset && lay.paths.get(w.id)) || wirePoints(p, w, v.route);
  }
  export function scene(p: Project, v: View, lay = layout(p, v.route)) {
    const sel = (id: string) => !v.exporting && !!v.selected?.has(id);
    let out = p.boards.map((b) => drawBoard(b, sel(b.id))).join('');
    out += p.chips.map((c) => drawChip(p, c, sel(c.id))).join('');
    for (const w of p.wires) {
      if (!v.exporting && w.id === v.editingWire) continue;
      const pts = visibleWirePath(p, w, v, lay);
      if (pts) out += drawWire(p, w, pts, sel(w.id), !v.exporting);
    }
    out += p.components
      .filter((c) => v.exporting || c.id !== v.editingPart)
      .map((c) => drawPart(p, c, sel(c.id)))
      .join('');
    out += p.labels.map((l) => drawLabel(p, l, sel(l.id))).join('');
    return out;
  }
  export function svgFile(p: Project, v: View, scale = 36, lay = layout(p, v.route), b = bounds(p)) {
    const w = Math.ceil(b.w * scale),
      h = Math.ceil(b.h * scale);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" font-family="Arial, 'Noto Sans CJK SC', sans-serif" stroke-linecap="round"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#fff"/>${scene(p, { ...v, exporting: true }, lay)}</svg>`;
  }
  export function download(data: Blob, name: string) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(data);
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  export async function pngFile(p: Project, v: View, lay = layout(p, v.route), b = bounds(p)): Promise<Blob> {
    const scale = Math.min(48, 8192 / Math.max(b.w, b.h));
    const svg = svgFile(p, v, scale, lay, b),
      blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
      url = URL.createObjectURL(blob);
    try {
      const im = new Image();
      im.src = url;
      await im.decode();
      const c = document.createElement('canvas');
      c.width = im.naturalWidth;
      c.height = im.naturalHeight;
      const ctx = c.getContext('2d');
      if (!ctx) throw Error('无法创建图片画布');
      ctx.drawImage(im, 0, 0);
      return await new Promise<Blob>((resolve, reject) =>
        c.toBlob((b) => (b ? resolve(b) : reject(Error('PNG 编码失败'))), 'image/png'),
      );
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  // Uncompressed ZIP, UTF-8 file names; no runtime dependency.
  export async function zipFiles(files: { name: string; data: Blob }[]): Promise<Blob> {
    const enc = new TextEncoder();
    const parts: BlobPart[] = [],
      central: BlobPart[] = [];
    let pos = 0,
      centralSize = 0;
    const crc = (a: Uint8Array) => {
      let c = 0xffffffff;
      for (const byte of a) {
        c ^= byte;
        for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
      return (c ^ 0xffffffff) >>> 0;
    };
    for (const f of files) {
      const name = enc.encode(f.name),
        data = new Uint8Array(await f.data.arrayBuffer()),
        check = crc(data);
      const l = new Uint8Array(30 + name.length),
        v = new DataView(l.buffer);
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 20, true);
      v.setUint16(6, 0x800, true);
      v.setUint32(14, check, true);
      v.setUint32(18, data.length, true);
      v.setUint32(22, data.length, true);
      v.setUint16(26, name.length, true);
      l.set(name, 30);
      parts.push(l, data);
      const c = new Uint8Array(46 + name.length),
        d = new DataView(c.buffer);
      d.setUint32(0, 0x02014b50, true);
      d.setUint16(4, 20, true);
      d.setUint16(6, 20, true);
      d.setUint16(8, 0x800, true);
      d.setUint32(16, check, true);
      d.setUint32(20, data.length, true);
      d.setUint32(24, data.length, true);
      d.setUint16(28, name.length, true);
      d.setUint32(42, pos, true);
      c.set(name, 46);
      central.push(c);
      centralSize += c.length;
      pos += l.length + data.length;
    }
    const end = new Uint8Array(22),
      d = new DataView(end.buffer);
    d.setUint32(0, 0x06054b50, true);
    d.setUint16(8, files.length, true);
    d.setUint16(10, files.length, true);
    d.setUint32(12, centralSize, true);
    d.setUint32(16, pos, true);
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }
}
