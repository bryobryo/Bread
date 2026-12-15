namespace Bread {
  export type Selection = { type: 'board' | 'chip' | 'part' | 'wire' | 'label'; id: string };
  export function inBox(p: Project, a: Point, b: Point, view: View, lay: ReturnType<typeof layout>) {
    const inside = ([x, y]: Point) =>
      x >= Math.min(a[0], b[0]) &&
      x <= Math.max(a[0], b[0]) &&
      y >= Math.min(a[1], b[1]) &&
      y <= Math.max(a[1], b[1]);
    const result: Selection[] = [];
    for (const c of p.chips)
      if (chipPins(p, c).every((pin) => inside(pin.p))) result.push({ type: 'chip', id: c.id });
    for (const w of p.wires)
      if (visibleWirePath(p, w, view, lay)?.every(inside)) result.push({ type: 'wire', id: w.id });
    for (const c of p.components)
      if (inside(hole(p, c.from)!.p) && inside(hole(p, c.to)!.p)) result.push({ type: 'part', id: c.id });
    for (const l of p.labels) if (inside(labelPosition(p, l))) result.push({ type: 'label', id: l.id });
    return result;
  }

  // Board copies include their contents. External connections only follow moves and deletions.
  export function selectionIds(p: Project, items: Selection[], deleting = false) {
    const ids = new Set(items.map((x) => x.id));
    for (const c of p.chips) if (ids.has(c.anchor.board)) ids.add(c.id);
    for (const l of p.labels) if (l.target && ids.has(l.target)) ids.add(l.id);
    for (const obj of [...p.components, ...p.wires]) {
      const from = ids.has(obj.from.board),
        to = ids.has(obj.to.board);
      if (deleting ? from || to : from && to) ids.add(obj.id);
    }
    return ids;
  }
  export function withoutSelection(p: Project, items: Selection[]): Project {
    const ids = selectionIds(p, items, true);
    const keep = (x: { id: string }) => !ids.has(x.id);
    return {
      ...p,
      boards: p.boards.filter(keep),
      chips: p.chips.filter(keep),
      components: p.components.filter(keep),
      wires: p.wires.filter(keep),
      labels: p.labels.filter(keep),
    };
  }
  export function copySelection(p: Project, items: Selection[]) {
    const ids = selectionIds(p, items);
    const has = (x: { id: string }) => ids.has(x.id);
    const boards = p.boards.filter(has),
      chips = p.chips.filter(has),
      components = p.components.filter(has),
      wires = p.wires.filter(has),
      labels = p.labels.filter(has);
    const first = boards[0],
      anchor = chips[0]?.anchor ?? components[0]?.from ?? wires[0]?.from;
    const origin: Point = first
      ? [first.x, first.y]
      : anchor
        ? hole(p, anchor)!.p
        : snap(labelPosition(p, labels[0]));
    // Work from the original project so anchor references remain resolvable across projects.
    return { source: p, items, ids, origin, boards, chips, components, wires, labels };
  }
  export type Clip = ReturnType<typeof copySelection>;
  export function transformSelection(dest: Project, clip: Clip, delta: Point, copy: boolean) {
    const { source, ids } = clip;
    const next = clone(dest);
    const keys = new Map([...ids].map((key) => [key, copy ? id('obj') : key]));
    const shift = (ref: Ref): Ref => {
      if (keys.has(ref.board)) return { board: keys.get(ref.board)!, hole: ref.hole };
      const hit = nearestHole(next, add(hole(source, ref)!.p, delta));
      if (!hit) throw Error('请将所有端点对准有效孔位');
      return hit.ref;
    };
    function put<T extends { id: string }>(list: T[], value: T) {
      const result = { ...value, id: keys.get(value.id)! };
      if (copy) list.push(result);
      else list[list.findIndex((x) => x.id === value.id)] = result;
    }
    for (const b of clip.boards) put(next.boards, { ...b, x: b.x + delta[0], y: b.y + delta[1] });
    for (const c of clip.chips) put(next.chips, { ...c, anchor: shift(c.anchor) });
    for (const w of clip.wires) put(next.wires, { ...w, from: shift(w.from), to: shift(w.to) });
    for (const c of clip.components) put(next.components, { ...c, from: shift(c.from), to: shift(c.to) });
    for (const l of clip.labels) {
      if (l.target && keys.has(l.target)) put(next.labels, { ...l, target: keys.get(l.target) });
      else if (l.target && copy) {
        const [x, y] = add(labelPosition(source, l), delta);
        put(next.labels, { id: l.id, text: l.text, size: l.size, color: l.color, x, y });
      } else {
        const chip = l.target && source.chips.find((c) => c.id === l.target);
        const [dx, dy] = chip ? rotate(delta, (360 - chip.rotation) % 360) : delta;
        put(next.labels, { ...l, x: l.x + dx, y: l.y + dy });
      }
    }
    return { project: validate(next), items: clip.items.map((x) => ({ ...x, id: keys.get(x.id)! })) };
  }
  export function clipPreview(clip: Clip, route: Route) {
    const { source, boards, chips, components, wires, labels } = clip;
    return (
      boards.map((b) => drawBoard(b, true)).join('') +
      chips.map((c) => drawChip(source, c, true)).join('') +
      components.map((c) => drawPart(source, c, true, true)).join('') +
      wires.map((w) => drawWire(source, w, wirePoints(source, w, route), true)).join('') +
      labels.map((l) => drawLabel(source, l, true)).join('')
    );
  }
}
