namespace Bread {
  type Tool = 'select' | 'board' | 'chip' | 'part' | 'wire' | 'label';
  type Camera = { x: number; y: number; scale: number };
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const svg = document.getElementById('canvas') as unknown as SVGSVGElement,
    sceneEl = document.getElementById('scene')!,
    overlay = document.getElementById('overlay')!,
    gridBG = document.getElementById('grid-bg')!;
  const stage = $('stage'),
    panel = $('inspector'),
    panelBody = $('inspector-content');
  const icons = (name: string) =>
    `<svg class="inline-icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const tools: { key: Tool; name: string; shortcut: string; hint: string }[] = [
    { key: 'select', name: '选择', shortcut: 'V', hint: '拖动空白处平移 · Shift 拖动框选 · Ctrl + 滚轮缩放' },
    { key: 'board', name: '面包板', shortcut: 'B', hint: '设置尺寸，点击画布放置面包板' },
    { key: 'chip', name: '芯片', shortcut: 'C', hint: '点击有效孔位放置封装 · R 旋转' },
    { key: 'part', name: '元件', shortcut: 'P', hint: '点击两个空闲孔位放置两引脚元件' },
    { key: 'wire', name: '导线', shortcut: 'W', hint: '点击空闲孔位开始接线' },
    { key: 'label', name: '标注', shortcut: 'T', hint: '输入文字，点击画布放置标注' },
  ];
  const PREF_KEY = 'bread.settings.v1';
  const PINCH_ZOOM_RATE = { slow: 0.005, normal: 0.008, fast: 0.01 };
  type PinchSensitivity = keyof typeof PINCH_ZOOM_RATE;
  function readPinchSensitivity(value: unknown): PinchSensitivity {
    // Preserve the speed chosen before the three options were relabeled.
    if (value === 'slow' || value === 'medium') return 'slow';
    if (value === 'fast' || value === 'max') return 'fast';
    return 'normal';
  }
  const library = new DraftLibrary();
  const sessions = new Map<string, Project>();
  let activeId = id('draft'),
    dirty = false,
    saveError = '';
  const prefs: { theme: 'light' | 'dark'; autoSave: boolean; pinchSensitivity: PinchSensitivity } = {
    theme: 'light',
    autoSave: false,
    pinchSensitivity: 'normal',
  };
  let project: Project = demo(),
    localOK = true,
    savedSnapshot: string | null = null;
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    prefs.theme = raw.theme === 'dark' ? 'dark' : 'light';
    prefs.autoSave = raw.autoSave === true;
    prefs.pinchSensitivity = readPinchSensitivity(raw.pinchSensitivity);
    library.load(localStorage);
    const latest = library.records[0];
    if (latest) {
      activeId = latest.id;
      project = latest.versions[0].project;
      savedSnapshot = JSON.stringify(project);
    }
  } catch {
    localOK = false;
    prefs.autoSave = false;
  }
  let sideMode: 'properties' | 'layers' = 'properties';
  let partLabel = '';
  let tool: Tool = 'select',
    selection: Selection | null = null,
    camera: Camera = { x: 0, y: 0, scale: 24 },
    fitScale = 24,
    view: View = { offset: true, layer: null, cumulative: false, route: 'straight' },
    derived: ReturnType<typeof layout>,
    used: Map<string, string>;
  let group: Selection[] = [];
  let clipboard: Clip | null = null,
    pasting = false,
    preview = '';
  const selectedItems = () => (selection ? [selection] : group);
  const netEl = $('net-highlight');
  let nets = new Map<string, Hole[]>();
  let past: Project[] = [],
    future: Project[] = [],
    toastTimer = 0,
    space = false,
    controlHeld = false;
  let boardDraft: Board = preset(400),
    chipDraft: Pick<Chip, 'kind' | 'pins' | 'spacing' | 'rotation'> = {
      kind: 'dip',
      pins: 14,
      spacing: 3,
      rotation: 0,
    };
  let wireColor = COLORS[0],
    labelDraft = { text: '标注', color: '#334155', size: 0.72 };
  let draft: { fixed: Ref; replace?: string; end?: 'from' | 'to'; kind?: 'part' } | null = null;
  let lastPointer: Point | null = null;
  type Drag =
    | { kind: 'pan'; sx: number; sy: number; cam: Camera; pendingClick: boolean }
    | { kind: 'box'; start: Point; hit: Selection | null }
    | {
        kind: 'object';
        clip: Clip;
        start: Point;
        candidate: Project | null;
        changed: boolean;
        previous?: Point;
      };
  let drag: Drag | null = null,
    exportBusy = false;
  function notify(msg: string, type = '') {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast ' + type;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (el.hidden = true), 3000);
  }
  function updateSaveState() {
    const el = $('save-indicator');
    const same = savedSnapshot === JSON.stringify(project);
    el.textContent = saveError
      ? '保存失败'
      : same
        ? '已保存'
        : dirty
          ? '未保存'
          : prefs.autoSave
            ? '自动保存开启'
            : '自动保存关闭';
    el.title = saveError || '在「我的工程」查看草稿和历史版本';
    el.classList.toggle('saved', same && !saveError);
    el.classList.toggle('failed', !!saveError);
  }
  function save(force = false) {
    dirty = savedSnapshot !== JSON.stringify(project);
    if (force || prefs.autoSave) {
      try {
        library.save(localStorage, activeId, project);
        savedSnapshot = JSON.stringify(project);
        dirty = false;
        saveError = '';
      } catch (error) {
        saveError =
          error instanceof DOMException
            ? '浏览器存储不可用或空间不足，请导出 JSON'
            : (error as Error).message;
        notify(saveError, 'error');
      }
    }
    updateSaveState();
    return !saveError;
  }
  function manualSave() {
    if (save(true)) notify('草稿已保存', 'success');
  }
  window.addEventListener('beforeunload', (e) => {
    if (dirty || sessions.size) {
      e.preventDefault();
      e.returnValue = true;
    }
  });
  function storePrefs() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    } catch {
      notify('设置无法持久化', 'error');
    }
  }
  function applyTheme() {
    document.documentElement.dataset.theme = prefs.theme;
    ($('theme-choice') as HTMLSelectElement).value = prefs.theme;
  }
  function refreshModel() {
    derived = layout(project, view.route);
    used = occupied(project);
    delete netEl.dataset.key;
    nets.clear();
    for (const b of project.boards)
      for (const h of boardHoles(b)) {
        const key = b.id + '/' + h.net;
        if (!nets.has(key)) nets.set(key, []);
        nets.get(key)!.push(h);
      }
    if (view.layer !== null && view.layer >= derived.count) view.layer = null;
    if (selection && !getSelected()) selection = null;
  }
  function commit(next: Project, msg?: string) {
    try {
      return applyProject(validate(next), msg);
    } catch (e) {
      notify((e as Error).message, 'error');
      return false;
    }
  }
  function applyProject(p: Project, msg?: string) {
    if (JSON.stringify(p) === JSON.stringify(project)) {
      renderAll();
      return true;
    }
    past.push(clone(project));
    if (past.length > 80) past.shift();
    future = [];
    project = p;
    refreshModel();
    save();
    renderAll();
    if (msg && !saveError) notify(msg, 'success');
    return true;
  }
  function update(fn: (p: Project) => void, msg?: string) {
    const p = clone(project);
    fn(p);
    return commit(p, msg);
  }
  function moveHistory(from: Project[], to: Project[], message: string) {
    if (!from.length) return;
    to.push(clone(project));
    project = from.pop()!;
    selection = null;
    group = [];
    pasting = false;
    draft = null;
    refreshModel();
    save();
    renderAll();
    if (!saveError) notify(message);
  }
  function undo() {
    moveHistory(past, future, '已撤销');
  }
  function redo() {
    moveHistory(future, past, '已重做');
  }
  function getSelected() {
    if (!selection) return undefined;
    return (
      selection.type === 'board'
        ? project.boards
        : selection.type === 'chip'
          ? project.chips
          : selection.type === 'wire'
            ? project.wires
            : selection.type === 'part'
              ? project.components
              : project.labels
    ).find((o) => o.id === selection!.id);
  }
  function getTool() {
    return tools.find((t) => t.key === tool)!;
  }
  function setTool(t: Tool) {
    tool = t;
    group = [];
    pasting = false;
    draft = null;
    selection = null;
    sideMode = 'properties';
    panel.classList.remove('hidden');
    if (t === 'wire' || t === 'chip' || t === 'part') view.layer = null;
    renderAll();
  }
  function choose(items: Selection[]) {
    selection = items.length === 1 ? items[0] : null;
    group = items.length > 1 ? items : [];
    sideMode = 'properties';
  }
  function copyPicked() {
    if (!selectedItems().length || draft || pasting) return;
    clipboard = copySelection(project, selectedItems());
    notify('已复制 ' + clipboard.ids.size + ' 个对象，按 Ctrl+V 放置');
    renderPanel();
  }
  function startPaste() {
    if (!clipboard) return notify('请先复制对象');
    choose([]);
    draft = null;
    tool = 'select';
    view.layer = null;
    pasting = true;
    preview = clipPreview(clipboard, view.route);
    renderAll();
  }
  function pasteOffset(p: Point): Point {
    const [x, y] = clipboard!.origin;
    return snap([p[0] - x, p[1] - y]);
  }
  function pasteAt(p: Point) {
    try {
      const result = transformSelection(project, clipboard!, pasteOffset(p), true);
      pasting = false;
      choose(result.items);
      applyProject(result.project, '已粘贴');
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }
  function fit() {
    const b = bounds(project),
      w = stage.clientWidth,
      h = stage.clientHeight;
    const s = Math.min(Math.max(1, w - 100) / b.w, Math.max(1, h - 130) / b.h, 40);
    fitScale = s;
    setView({ x: b.x + b.w / 2, y: b.y + b.h / 2, scale: s });
  }
  function setPointer(p: Point) {
    lastPointer = p;
    $('pointer-pos').textContent = `X ${p[0].toFixed(1)} · Y ${p[1].toFixed(1)}`;
  }
  function setView(next: Camera) {
    // Keep the preview under a stationary cursor when zooming or fitting the view.
    if (lastPointer) {
      const ratio = camera.scale / next.scale;
      setPointer([
        next.x + (lastPointer[0] - camera.x) * ratio,
        next.y + (lastPointer[1] - camera.y) * ratio,
      ]);
    }
    camera = next;
    updateCamera();
    renderOverlay();
  }
  function updateCamera() {
    const w = stage.clientWidth || 1,
      h = stage.clientHeight || 1;
    const vw = w / camera.scale,
      vh = h / camera.scale;
    const x = camera.x - vw / 2,
      y = camera.y - vh / 2;
    svg.setAttribute('viewBox', `${x} ${y} ${vw} ${vh}`);
    gridBG.setAttribute('x', String(x));
    gridBG.setAttribute('y', String(y));
    gridBG.setAttribute('width', String(vw));
    gridBG.setAttribute('height', String(vh));
    $('zoom-value').textContent = Math.round((camera.scale / fitScale) * 100) + '%';
  }
  function world(e: { clientX: number; clientY: number }): Point {
    const r = svg.getBoundingClientRect();
    return [
      camera.x + (e.clientX - r.left - r.width / 2) / camera.scale,
      camera.y + (e.clientY - r.top - r.height / 2) / camera.scale,
    ];
  }
  const nearest = (pt: Point) => nearestHole(project, pt);
  function zoom(f: number, [x, y]: Point = [camera.x, camera.y]) {
    const scale = Math.max(Math.min(0.8, fitScale), Math.min(140, camera.scale * f));
    const ratio = camera.scale / scale;
    setView({ x: x + (camera.x - x) * ratio, y: y + (camera.y - y) * ratio, scale });
  }
  function renderScene(p = project, lay = p === project ? derived : layout(p, view.route)) {
    sceneEl.innerHTML = scene(
      p,
      {
        ...view,
        selected: new Set(selectedItems().map((x) => x.id)),
        editingWire: draft?.kind ? undefined : draft?.replace,
        editingPart: draft?.kind === 'part' ? draft.replace : undefined,
      },
      lay,
    );
  }
  function draftColor() {
    return draft?.kind === 'part' || tool === 'part'
      ? '#636971'
      : draft?.replace
        ? project.wires.find((w) => w.id === draft!.replace)!.color
        : wireColor;
  }
  function allowedHole(ref: Ref) {
    const key = refKey(ref);
    return (!used.has(key) || used.get(key) === draft?.replace) && (!draft || key !== refKey(draft.fixed));
  }
  function holeName(ref: Ref) {
    if (project.boards.length === 1) return ref.hole;
    const number = project.boards.findIndex((b) => b.id === ref.board) + 1;
    return `${number} 号板 · ${ref.hole}`;
  }
  function highlightNet() {
    const hit =
      lastPointer && !drag && !pasting && tool !== 'board' && tool !== 'label' ? nearest(lastPointer) : null;
    const key = hit ? refKey(hit.ref) : '';
    if (netEl.dataset.key === key) return;
    netEl.dataset.key = key;
    if (!hit) {
      netEl.innerHTML = '';
      $('hole-info').textContent = '';
      return;
    }
    const holes = nets.get(hit.ref.board + '/' + hit.hole.net)!;
    let free = 0;
    netEl.innerHTML = holes
      .map((h) => {
        const busy = used.has(refKey({ board: hit.ref.board, hole: h.id }));
        if (!busy) free++;
        const color = busy ? 'var(--occupied)' : 'var(--free)';
        return `<circle cx="${h.p[0]}" cy="${h.p[1]}" r="${h === hit.hole ? 0.4 : 0.31}" fill="${color}" fill-opacity=".19" stroke="${color}" stroke-width=".065" ${busy ? 'stroke-dasharray=".13 .06"' : ''}/>`;
      })
      .join('');
    $('hole-info').textContent = `${holeName(hit.ref)} · 同组 ${holes.length} 孔 · 空闲 ${free}`;
  }
  function renderOverlay() {
    highlightNet();
    if (drag?.kind === 'box' && lastPointer) {
      const [x, y] = drag.start,
        [u, v] = lastPointer;
      overlay.innerHTML = `<rect x="${Math.min(x, u)}" y="${Math.min(y, v)}" width="${Math.abs(x - u)}" height="${Math.abs(y - v)}" stroke="var(--blue)" fill="var(--blue)" fill-opacity=".10" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
      return;
    }
    if (pasting && !drag) {
      overlay.innerHTML = lastPointer
        ? `<g opacity=".65" transform="translate(${xy(pasteOffset(lastPointer))})">${preview}</g>`
        : '';
      return;
    }
    let o = '';
    if (tool === 'select' && (selection?.type === 'wire' || selection?.type === 'part') && !drag && !draft) {
      const w =
        selection.type === 'part'
          ? project.components.find((w) => w.id === selection!.id)
          : project.wires.find((w) => w.id === selection!.id);
      if (w)
        for (const end of ['from', 'to'] as const) {
          const [x, y] = hole(project, w[end])!.p;
          const r = Math.min(0.43, Math.max(0.25, 6 / camera.scale));
          o += `<g data-endpoint="${end}" pointer-events="all" style="cursor:pointer"><circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#2563eb" stroke-width=".085"/><circle cx="${x}" cy="${y}" r=".105" fill="${'color' in w ? w.color : '#636971'}"/><title>${end === 'from' ? '双击更改起点' : '双击更改终点'}</title></g>`;
        }
    }
    if (drag) {
      overlay.innerHTML = o;
      return;
    }
    if (tool === 'wire' || tool === 'part' || draft) {
      const h = lastPointer ? nearest(lastPointer) : undefined;
      const allowed = h && allowedHole(h.ref);
      if (h) {
        const [x, y] = h.hole.p;
        o += `<circle cx="${x}" cy="${y}" r=".37" fill="${allowed ? 'var(--blue)' : 'var(--invalid)'}" fill-opacity=".14" stroke="${allowed ? 'var(--blue)' : 'var(--invalid)'}" stroke-width=".075"/>`;
      }
      if (draft) {
        const fixed = hole(project, draft.fixed)!.p,
          color = draftColor();
        if (lastPointer) {
          const dest = h ? h.hole.p : lastPointer;
          const a = draft.end === 'from' ? dest : fixed,
            b = draft.end === 'from' ? fixed : dest;
          const path = view.route === 'orthogonal' && draft.kind !== 'part' ? orthogonal(a, b) : [a, b];
          if (draft.kind === 'part' && h && allowed) {
            const c: Part = {
              id: 'preview',
              from: draft.end === 'from' ? h.ref : draft.fixed,
              to: draft.end === 'from' ? draft.fixed : h.ref,
              label: draft.replace
                ? project.components.find((c) => c.id === draft!.replace)!.label
                : partLabel,
            };
            o += drawPart(project, c, false, true);
          } else
            o += `<path d="${pathD(path)}" fill="none" class="wire-core" color="${color}" stroke="${color}" stroke-width=".135" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray=".32 .17"/>`;
        }
        o += `<circle cx="${fixed[0]}" cy="${fixed[1]}" r=".23" fill="${color}" stroke="#fff" stroke-width=".06"/>`;
      }
    } else if (lastPointer) {
      const h = tool === 'chip' ? nearest(lastPointer) : undefined,
        pt = snap(lastPointer);
      if (tool === 'chip' && h) {
        const c: Chip = { id: 'ghost', anchor: h.ref, ...chipDraft };
        o += drawChip(project, c, false, true, !!canPlace(project, c));
      } else if (tool === 'board') {
        const b = { ...boardDraft, x: pt[0], y: pt[1] },
          r = boardBounds(b);
        o += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx=".48" fill="#8eb2ff" fill-opacity=".10" stroke="${boardConflict(project, b) ? '#dc2626' : '#4774df'}" stroke-width=".09" stroke-dasharray=".3 .2"/>`;
      } else if (tool === 'label') {
        o += `<text x="${pt[0]}" y="${pt[1]}" text-anchor="middle" dominant-baseline="middle" font-size="${labelDraft.size}" class="label-preview" color="${labelDraft.color}" fill="${labelDraft.color}" opacity=".85" paint-order="stroke" stroke="var(--field)" stroke-width=".08">${esc(labelDraft.text)}</text>`;
      }
    }
    overlay.innerHTML = o;
  }
  function panelSection(title: string, body: string, extra = '') {
    return `<section class="panel-section"><div class="panel-heading"><h2>${title}</h2>${extra}</div>${body}</section>`;
  }
  const numField = (id: string, title: string, value: number, min: number, max: number, step = 1) =>
    `<div class="form-group"><label for="${id}">${title}</label><input id="${id}" type="number" min="${min}" max="${max}" step="${step}" value="${value}"></div>`;
  const inputField = (id: string, title: string, value: string, max = 160) =>
    `<div class="form-group"><label for="${id}">${title}</label><input id="${id}" value="${esc(value)}" maxlength="${max}" spellcheck="false"></div>`;
  const toggle = (id: string, title: string, value: boolean) =>
    `<label class="toggle-row">${title}<input id="${id}" class="toggle" type="checkbox" ${value ? 'checked' : ''}></label>`;
  const btn = (action: string, text: string, cls = '', icon = '') =>
    `<button class="button ${cls}" data-action="${action}">${icon ? icons(icon) : ''}${text}</button>`;
  function colorPicker(color: string, kind: string) {
    return `<div class="color-grid">${COLORS.map((c) => `<button class="swatch ${c === color ? 'active' : ''}" style="--swatch:${c}" title="${c}" data-color="${c}" data-color-kind="${kind}" aria-label="${c}">${c === color ? icons('check') : ''}</button>`).join('')}</div><label class="color-custom"><input type="color" id="${kind}-color-custom" value="${color}"><span>自定义颜色 · ${color.toUpperCase()}</span></label>`;
  }
  function holeCount(b: Board) {
    return 2 * b.rows * b.columns + 4 * b.railHoles;
  }
  function boardSummary(b: Board) {
    const count = holeCount(b);
    return `${count} 孔 · ${b.columns} 列 · ${b.rows * 2} 行<br>间距 2.54 mm · ${b.railHoles ? '4 条电源轨' : '无电源轨'}`;
  }
  function boardFields(b: Board, selected = false) {
    const count = holeCount(b);
    return `<div class="preset-grid">${[170, 400, 830].map((n) => `<button data-preset="${n}" class="preset ${count === n ? 'active' : ''}">${n} 孔<small>${n === 170 ? '迷你' : n === 400 ? '半尺寸' : '全尺寸'}</small></button>`).join('')}</div><div class="form-row">${numField('board-cols', '孔列数', b.columns, 4, 100)}${numField('board-rows', '单侧行数', b.rows, 2, 8)}</div><div class="form-row">${numField('board-gap', '凹槽间距', b.gap, 2, 10)}${numField('board-rails', '单条电源轨孔数', b.railHoles, 0, b.columns)}</div>${toggle('board-split', '电源轨分段', b.split)}<div class="pin-summary" style="margin-top:12px">${boardSummary(b)}</div>${selected ? `<div class="panel-actions">${btn('apply-board', '应用参数', 'primary')}${btn('delete', '删除', 'danger', 'trash')}</div>` : `<button class="button primary wide" data-action="add-board">${icons('plus')}添加面包板</button><p class="muted small" style="margin-top:9px">也可点击画布指定位置。</p>`}`;
  }
  let selectedBoardEdit: Board | null = null;
  function componentFields(c: Pick<Chip, 'kind' | 'pins' | 'spacing' | 'rotation'>, selected = false) {
    return `<div class="segmented"><button data-kind="dip" class="${c.kind === 'dip' ? 'active' : ''}">双列 DIP</button><button data-kind="inline" class="${c.kind === 'inline' ? 'active' : ''}">单排</button></div><div class="preset-grid">${(c.kind === 'dip' ? [8, 14, 16] : [2, 3, 6]).map((n) => `<button class="preset ${n === c.pins ? 'active' : ''}" data-pins="${n}">${n} 针<small>${c.kind === 'dip' ? 'DIP' : 'SIP'}</small></button>`).join('')}</div><div class="form-row">${numField('chip-pins', '引脚数量', c.pins, c.kind === 'dip' ? 4 : 2, 40, c.kind === 'dip' ? 2 : 1)}${c.kind === 'dip' ? numField('chip-spacing', '排距（网格）', c.spacing, 2, 10) : '<div></div>'}</div><div class="toggle-row"><span>旋转角度</span>${btn('rotate', c.rotation + '°', '', 'rotate')}</div>${selected ? `<div class="panel-actions">${btn('attach-label', '添加标注', '', 'label')}${btn('delete', '删除', 'danger', 'trash')}</div>` : '<div class="pin-summary" style="margin-top:13px">所有引脚都要对准空闲孔。</div>'}`;
  }
  function layersPanel() {
    const counts = Array<number>(derived.count).fill(0);
    for (const layer of derived.layers.values()) counts[layer]++;
    const layerRows = Array.from(
      { length: derived.count },
      (_, i) =>
        `<button class="layer-row ${view.layer === i ? 'active' : ''}" data-layer="${i}"><span class="layer-swatch"></span>第 ${i + 1} 层<span class="count">${counts[i]} 根</span></button>`,
    ).join('');
    return panelSection(
      '布线方式',
      `<div class="segmented"><button data-route="straight" class="${view.route === 'straight' ? 'active' : ''}">直线</button><button data-route="orthogonal" class="${view.route === 'orthogonal' ? 'active' : ''}">正交</button></div>${toggle('offset-toggle', '自动错开重叠', view.offset)}<div class="segmented" style="margin-top:12px"><button data-view="single" class="${!view.cumulative ? 'active' : ''}">独立图层</button><button data-view="cumulative" class="${view.cumulative ? 'active' : ''}">逐层累积</button></div><div class="layer-list"><button class="layer-row ${view.layer === null ? 'active' : ''}" data-layer="all">${icons('eye')}全部导线<span class="count">${project.wires.length} 根</span></button>${layerRows || '<p class="empty">暂无导线</p>'}</div><div class="rule-note">${icons('info')}<span>${derived.overlaps ? `${derived.overlaps} 根导线有重叠。` : '暂无共线重叠。'} 交叉点不影响分层。${derived.count > 5 ? ' 重叠较密集，建议独立分层导出。' : ''}</span></div>`,
      `<span class="subtle">${derived.count} 层</span>`,
    );
  }
  function renderPanel() {
    if (sideMode === 'layers') {
      panelBody.innerHTML = layersPanel();
      return;
    }
    if (pasting) {
      panelBody.innerHTML = panelSection(
        '粘贴对象',
        `<p class="pin-summary">移动鼠标预览，点击放置。所有端点需对准空闲孔位。</p>${btn('cancel-paste', '取消粘贴', 'wide')}`,
      );
      return;
    }
    if (group.length) {
      panelBody.innerHTML = panelSection(
        '已选 ' + group.length + ' 个对象',
        `<div class="pin-summary">拖动任一选中对象可整体移动。按住 Shift 单击可增减选择。</div><div class="panel-actions">${btn('copy', '复制', 'primary')}${btn('delete', '删除', 'danger', 'trash')}</div>`,
      );
      return;
    }
    let html = '';
    const obj = getSelected();
    if (tool === 'board') html = panelSection('面包板', boardFields(boardDraft));
    else if (tool === 'chip') html = panelSection('芯片 / 排针', componentFields(chipDraft));
    else if (tool === 'part')
      html = panelSection(
        '两引脚元件',
        `${inputField('part-label', '标注（可留空）', partLabel, 120)}<div class="part-preview"><svg viewBox="0 0 160 46"><path d="M12 23H148" stroke="currentColor" stroke-width="2"/><rect x="58" y="13" width="44" height="20" rx="2" fill="var(--paper)" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="23" r="3"/><circle cx="148" cy="23" r="3"/></svg></div><div class="pin-summary">${draft ? '已选起点 ' + esc(holeName(draft.fixed)) + '，请选择第二个孔位。' : '依次点击两个空闲孔位，可跨板放置。'}</div>${draft ? btn('cancel-draft', '取消', 'wide') : ''}`,
      );
    else if (tool === 'wire')
      html = panelSection(
        '绘制导线',
        `<div class="field-label">导线颜色</div>${colorPicker(wireColor, 'wire')}<div class="pin-summary" style="margin-top:12px">${draft ? `起点 <b>${esc(holeName(draft.fixed))}</b> · 请选择终点` : '选择一个空闲孔位开始接线。'}<br>按 Esc 取消接线。</div>${draft ? btn('cancel-draft', '取消当前导线', 'wide') : '<p class="muted small">连接芯片时，选择与引脚相连的同组空闲孔。</p>'}`,
      );
    else if (tool === 'label')
      html = panelSection(
        '文字标注',
        `${inputField('label-text', '内容', labelDraft.text)}${numField('label-size', '字号（网格单位）', labelDraft.size, 0.35, 3, 0.05)}<div class="field-label">颜色</div>${colorPicker(labelDraft.color, 'label')}<p class="muted small" style="margin-top:12px">点击画布放置文字；选择工具可移动标注。</p>`,
      );
    else if (selection?.type === 'board' && obj) {
      const b = obj as Board;
      if (!selectedBoardEdit || selectedBoardEdit.id !== b.id) selectedBoardEdit = clone(b);
      html = panelSection('面包板参数', boardFields(selectedBoardEdit, true));
    } else if (selection?.type === 'chip' && obj) {
      const c = obj as Chip;
      html = panelSection(
        '芯片 / 排针',
        `<div class="pin-summary">${c.kind === 'dip' ? '双列直插' : '单排'} · ${c.pins} 引脚<br>锚点 ${esc(c.anchor.hole)} · ${c.rotation}°</div>${componentFields(c, true)}`,
      );
    } else if (selection?.type === 'part' && obj) {
      const c = obj as Part;
      html = panelSection(
        '元件属性',
        `<div class="endpoint-list"><div class="endpoint"><span>引脚 1</span><code>${esc(holeName(c.from))}</code></div><div class="endpoint"><span>引脚 2</span><code>${esc(holeName(c.to))}</code></div></div>${inputField('selected-part-label', '标注（可留空）', c.label, 120)}<div class="pin-summary">标注随元件移动。</div><div class="panel-actions">${draft ? btn('cancel-draft', '取消修改', 'wide') : btn('delete', '删除', 'danger', 'trash')}</div>`,
      );
    } else if (selection?.type === 'wire' && obj) {
      const w = obj as Wire;
      html = panelSection(
        '导线属性',
        `<div class="endpoint-list"><div class="endpoint"><span>起点</span><code>${esc(holeName(w.from))}</code></div><div class="endpoint"><span>终点</span><code>${esc(holeName(w.to))}</code></div></div><div class="field-label">颜色</div>${colorPicker(w.color, 'wire-selected')}<div class="pin-summary">第 ${(derived.layers.get(w.id) ?? 0) + 1} 层</div><div class="panel-actions">${draft ? btn('cancel-draft', '取消修改', 'wide') : btn('delete', '删除', 'danger', 'trash')}</div>`,
      );
    } else if (selection?.type === 'label' && obj) {
      const l = obj as Label;
      html = panelSection(
        '文字标注',
        `${inputField('selected-label-text', '内容', l.text)}${numField('selected-label-size', '字号（网格单位）', l.size, 0.35, 3, 0.05)}<div class="field-label">颜色</div>${colorPicker(l.color, 'label-selected')}${l.target ? '<p class="muted small">标注跟随芯片移动。</p>' : ''}<div class="panel-actions">${btn('delete', '删除', 'danger', 'trash')}</div>`,
      );
    } else
      html = panelSection(
        '常用操作',
        `<div class="quick-start">
      <span>点击两孔接线</span><kbd>W</kbd>
      <span>双击端点重新选孔</span><kbd>V</kbd>
      <span>多选 / 框选</span><kbd>Shift</kbd>
      <span>显示全部对象</span><kbd>F</kbd>
    </div>${derived.overlaps ? `<button class="rule-note layer-link" data-action="layers">${icons('layers')}<span>${derived.overlaps} 根导线重叠</span><b>分层查看</b>${icons('chevron')}</button>` : ''}`,
      );
    if (selection && !draft) html += `<div class="edit-actions">${btn('copy', '复制  Ctrl+C', 'wide')}</div>`;
    if (clipboard && !draft && tool === 'select')
      html += `<div class="edit-actions">${btn('paste', '粘贴  Ctrl+V', 'wide')}</div>`;
    if (!selection && tool === 'select')
      html += panelSection(
        '同组孔位',
        `<p class="muted">悬停查看相连的孔位</p><div class="net-key"><span>空闲</span><span>占用</span></div>`,
      );
    panelBody.innerHTML = html;
  }
  function renderAll() {
    $('layers-btn').classList.toggle('active', sideMode === 'layers');
    $('layers-btn').setAttribute('aria-pressed', String(sideMode === 'layers'));
    $('side-title').textContent = sideMode === 'layers' ? '图层与显示' : '工具属性';
    if (selection?.type !== 'board') selectedBoardEdit = null;
    const t = getTool();
    $('tools').innerHTML = tools
      .map(
        (t) =>
          `<button class="tool ${t.key === tool && sideMode === 'properties' ? 'active' : ''}" data-tool="${t.key}" title="${t.name} (${t.shortcut})" aria-label="${t.name}" aria-pressed="${t.key === tool}">${icons(t.key)}<span>${t.name}</span></button>`,
      )
      .join('');
    stage.dataset.tool = pasting ? 'paste' : tool;
    $('mode-icon').innerHTML = icons(tool);
    $('mode-name').textContent = t.name;
    $('mode-hint').textContent = draft
      ? draft.replace
        ? '更改' + (draft.end === 'from' ? '起点' : '终点') + ' · 点击新孔位 · Esc 取消'
        : draft.kind === 'part'
          ? '点击第二个孔位放置元件 · Esc 取消'
          : '点击终点完成接线 · Esc 取消'
      : selection?.type === 'wire' || selection?.type === 'part'
        ? '双击任意端点重新选孔'
        : t.hint;
    if (pasting) {
      $('mode-name').textContent = '粘贴';
      $('mode-hint').textContent = '点击放置 · Esc 取消';
    } else if (group.length) {
      $('mode-name').textContent = '已选 ' + group.length + ' 个对象';
      $('mode-hint').textContent = '拖动移动 · Ctrl+C 复制 · Delete 删除';
    }
    $('view-chip').innerHTML =
      icons('layers') +
      `${view.layer === null ? '全部图层' : (view.cumulative ? '累积至 ' : '') + '第 ' + (view.layer + 1) + ' 层'} · ${view.offset ? '重叠避让' : '原始路径'}`;
    ($('project-name') as HTMLInputElement).value = project.name;
    ($('undo') as HTMLButtonElement).disabled = !past.length;
    ($('redo') as HTMLButtonElement).disabled = !future.length;
    $('status-text').textContent = draft
      ? draft.replace
        ? '正在更改端点'
        : draft.kind === 'part'
          ? '正在放置元件'
          : '正在绘制导线'
      : '就绪';
    $('object-count').textContent =
      `${project.boards.length} 面包板 · ${project.chips.length} 芯片 · ${project.components.length} 元件 · ${project.wires.length} 导线 · ${project.labels.length} 标注`;
    renderScene();
    renderOverlay();
    renderPanel();
    updateCamera();
  }
  function boardConflict(p: Project, b: Board) {
    return p.boards.some((x) => x.id !== b.id && boardsOverlap(x, b));
  }
  function addBoardAt(p?: Point) {
    if (tool === 'board' && $('board-cols')) boardInput(boardDraft);
    const b = { ...boardDraft, id: id('b') };
    if (!p) {
      const right = project.boards.length
        ? Math.max(
            ...project.boards.map((x) => {
              const r = boardBounds(x);
              return r.x + r.w;
            }),
          )
        : 0;
      p = [Math.ceil(right + 3), 0];
      if (!project.boards.length) p = [0, 0];
    }
    b.x = p[0];
    b.y = p[1];
    if (boardConflict(project, b)) {
      notify('面包板不能相互覆盖', 'error');
      return;
    }
    const next = clone(project);
    next.boards.push(b);
    selection = { type: 'board', id: b.id };
    tool = 'select';
    if (commit(next, '已添加面包板')) fit();
  }
  function boardInput(b: Board) {
    const val = (id: string, min: number, max: number) =>
      Math.max(min, Math.min(max, Math.round(Number($<HTMLInputElement>(id).value) || min)));
    b.columns = val('board-cols', 4, 100);
    b.rows = val('board-rows', 2, 8);
    b.gap = val('board-gap', 2, 10);
    b.railHoles = val('board-rails', 0, b.columns);
    b.split = $<HTMLInputElement>('board-split').checked;
  }
  function placeChip(anchor: Ref) {
    const c: Chip = { id: id('c'), anchor, ...chipDraft };
    const error = canPlace(project, c);
    if (error) {
      notify(error, 'error');
      return;
    }
    const next = clone(project);
    next.chips.push(c);
    commit(next, '已放置芯片');
  }
  function wireClick(pt: Point) {
    const h = nearest(pt);
    if (!h) {
      notify('请选择有效孔位');
      return;
    }
    if (!allowedHole(h.ref)) {
      notify(
        draft && refKey(h.ref) === refKey(draft.fixed)
          ? '请选择另一个孔位'
          : '此孔位已占用，请选择其他空闲孔',
        'error',
      );
      return;
    }
    if (!draft) {
      draft = { fixed: h.ref, ...(tool === 'part' ? { kind: 'part' as const } : {}) };
      renderAll();
      return;
    }
    const old = draft,
      next = clone(project);
    if (old.kind === 'part') {
      if (old.replace) next.components.find((c) => c.id === old.replace)![old.end!] = h.ref;
      else next.components.push({ id: id('part'), from: old.fixed, to: h.ref, label: partLabel.trim() });
    } else if (old.replace) {
      const w = next.wires.find((w) => w.id === old.replace)!;
      w[old.end!] = h.ref;
    } else next.wires.push({ id: id('w'), from: old.fixed, to: h.ref, color: wireColor });
    draft = null;
    if (!commit(next, old.replace ? '已更新端点' : old.kind === 'part' ? '已放置元件' : '已完成接线')) {
      draft = old;
      renderAll();
    }
  }
  function reattach(end: 'from' | 'to') {
    const isPart = selection?.type === 'part';
    const w = (isPart ? project.components : project.wires).find((w) => w.id === selection?.id);
    if (!w || draft) return;
    draft = {
      fixed: w[end === 'from' ? 'to' : 'from'],
      replace: w.id,
      end,
      ...(isPart ? { kind: 'part' as const } : {}),
    };
    view.layer = null;
    lastPointer = hole(project, w[end])!.p;
    renderAll();
  }
  function deleteSelected() {
    if (draft) {
      draft = null;
      renderAll();
      return;
    }
    const items = selectedItems();
    if (!items.length) return;
    choose([]);
    commit(withoutSelection(project, items), '已删除对象');
  }
  function editChip(patch: Partial<Chip>) {
    if (selection?.type === 'chip') {
      const c = project.chips.find((c) => c.id === selection!.id)!;
      const next = clone(project);
      const n = next.chips.find((x) => x.id === c.id)!;
      Object.assign(n, patch);
      const error = canPlace(next, n);
      if (error) {
        notify(error, 'error');
        renderPanel();
        return;
      }
      commit(next);
    } else {
      Object.assign(chipDraft, patch);
      renderPanel();
      renderOverlay();
    }
  }
  function rotateSelected() {
    if (selection?.type === 'chip') {
      const c = project.chips.find((c) => c.id === selection!.id)!;
      editChip({ rotation: ((c.rotation + 90) % 360) as Chip['rotation'] });
    } else if (tool === 'chip') editChip({ rotation: ((chipDraft.rotation + 90) % 360) as Chip['rotation'] });
  }
  function addLabel(pt: Point) {
    const text = labelDraft.text.trim();
    if (!text) {
      notify('请输入标注文字', 'error');
      return;
    }
    const l: Label = {
      id: id('l'),
      text,
      x: pt[0],
      y: pt[1],
      size: labelDraft.size,
      color: labelDraft.color,
    };
    update((p) => p.labels.push(l), '已添加标注');
  }
  function colorChange(kind: string, color: string) {
    if (kind === 'wire') {
      wireColor = color;
      renderPanel();
      renderOverlay();
    } else if (kind === 'label') {
      labelDraft.color = color;
      renderPanel();
      renderOverlay();
    } else if (kind === 'wire-selected' && selection) {
      update((p) => (p.wires.find((w) => w.id === selection!.id)!.color = color));
    } else if (kind === 'label-selected' && selection) {
      update((p) => (p.labels.find((l) => l.id === selection!.id)!.color = color));
    }
  }
  function handlePanelClick(e: MouseEvent) {
    const b = (e.target as Element).closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.action === 'layers') return toggleLayers();
    if (d.action === 'copy') return copyPicked();
    if (d.action === 'paste') return startPaste();
    if (d.action === 'cancel-paste') return setTool('select');
    if (d.route) {
      view.route = d.route as Route;
      view.layer = null;
      refreshModel();
      renderAll();
      return;
    }
    if (d.layer !== undefined) {
      group = [];
      draft = null;
      view.layer = d.layer === 'all' ? null : Number(d.layer);
      if (selection?.type === 'wire' && view.layer !== null) {
        const l = derived.layers.get(selection.id);
        if (l !== undefined && !(view.cumulative ? l <= view.layer : l === view.layer)) selection = null;
      }
      renderAll();
      return;
    }
    if (d.view) {
      group = [];
      selection = null;
      view.cumulative = d.view === 'cumulative';
      renderAll();
      return;
    }
    if (d.color && d.colorKind) {
      colorChange(d.colorKind, d.color);
      return;
    }
    if (d.preset) {
      const pre = preset(Number(d.preset) as 170 | 400 | 830);
      if (selection?.type === 'board' && selectedBoardEdit) {
        Object.assign(selectedBoardEdit, {
          columns: pre.columns,
          rows: pre.rows,
          gap: pre.gap,
          railHoles: pre.railHoles,
          split: pre.split,
        });
      } else boardDraft = pre;
      renderPanel();
      renderOverlay();
      return;
    }
    if (d.kind) {
      editChip({ kind: d.kind as Chip['kind'], pins: d.kind === 'dip' ? 14 : 2 });
      return;
    }
    if (d.pins) {
      editChip({ pins: Number(d.pins) });
      return;
    }
    switch (d.action) {
      case 'add-board':
        addBoardAt();
        break;
      case 'apply-board': {
        if (!selectedBoardEdit) return;
        boardInput(selectedBoardEdit);
        const next = clone(project);
        const i = next.boards.findIndex((b) => b.id === selectedBoardEdit!.id);
        next.boards[i] = clone(selectedBoardEdit);
        if (boardConflict(next, next.boards[i])) {
          notify('修改后面包板发生重叠', 'error');
          return;
        }
        commit(next, '已更新面包板');
        break;
      }
      case 'rotate':
        rotateSelected();
        break;
      case 'delete':
        deleteSelected();
        break;
      case 'cancel-draft':
        draft = null;
        renderAll();
        break;
      case 'attach-label': {
        const c = project.chips.find((c) => c.id === selection?.id);
        if (!c) return;
        const l: Label = {
          id: id('l'),
          target: c.id,
          text: '标注',
          x: (c.kind === 'dip' ? c.pins / 2 - 1 : c.pins - 1) / 2,
          y: c.kind === 'dip' ? c.spacing / 2 : -0.85,
          color: c.kind === 'dip' ? '#f8fafc' : '#334155',
          size: 0.65,
        };
        selection = { type: 'label', id: l.id };
        update((p) => p.labels.push(l));
        break;
      }
    }
  }
  function handlePanelChange(e: Event) {
    const input = e.target as HTMLInputElement;
    const k = input.id;
    if (k === 'part-label') {
      partLabel = input.value;
      renderOverlay();
      return;
    }
    if (k === 'selected-part-label' && selection?.type === 'part') {
      update((p) => (p.components.find((c) => c.id === selection!.id)!.label = input.value.trim()));
      return;
    }
    if (k === 'offset-toggle') {
      view.offset = input.checked;
      renderAll();
      return;
    }
    if (k.startsWith('board-')) {
      const b = selection?.type === 'board' ? selectedBoardEdit : boardDraft;
      if (b) {
        boardInput(b);
        const summary = panelBody.querySelector('.pin-summary');
        if (summary) summary.innerHTML = boardSummary(b);
        renderOverlay();
      }
      return;
    }
    if (k === 'chip-pins' || k === 'chip-spacing') {
      const c = selection?.type === 'chip' ? project.chips.find((c) => c.id === selection!.id)! : chipDraft;
      let n = Math.round(Number(input.value) || 2);
      if (k === 'chip-pins') {
        n = Math.max(c.kind === 'dip' ? 4 : 2, Math.min(40, n));
        if (c.kind === 'dip' && n % 2) n++;
        editChip({ pins: n });
      } else editChip({ spacing: Math.max(2, Math.min(10, n)) });
      return;
    }
    if (k.endsWith('-color-custom')) {
      colorChange(k.replace('-color-custom', ''), input.value);
      return;
    }
    if (k === 'label-text') {
      labelDraft.text = input.value;
      renderOverlay();
      return;
    }
    if (k === 'label-size') {
      labelDraft.size = Math.max(0.35, Math.min(3, Number(input.value) || 0.72));
      renderOverlay();
      return;
    }
    if (k.startsWith('selected-label-') && selection) {
      const l = project.labels.find((l) => l.id === selection!.id)!;
      if (k === 'selected-label-text') {
        const text = input.value.trim();
        if (!text) {
          notify('标注不能为空', 'error');
          renderPanel();
          return;
        }
        update((p) => (p.labels.find((x) => x.id === l.id)!.text = text));
      } else if (k === 'selected-label-size')
        update(
          (p) =>
            (p.labels.find((x) => x.id === l.id)!.size = Math.max(
              0.35,
              Math.min(3, Number(input.value) || 0.72),
            )),
        );
    }
  }
  function pickWire(pt: Point): string | undefined {
    let best = Infinity,
      found: string | undefined;
    for (const w of project.wires) {
      const pts = visibleWirePath(project, w, view, derived);
      if (!pts) continue;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i],
          b = pts[i + 1],
          dx = b[0] - a[0],
          dy = b[1] - a[1],
          len = dx * dx + dy * dy;
        const u = len ? Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / len)) : 0;
        const d = (pt[0] - a[0] - u * dx) ** 2 + (pt[1] - a[1] - u * dy) ** 2;
        if (d <= best) {
          best = d;
          found = w.id;
        }
      }
    }
    return found;
  }
  const dragThreshold = 4;
  function finishBox(d: Extract<Drag, { kind: 'box' }>, p: Point) {
    const box = Math.hypot(d.start[0] - p[0], d.start[1] - p[1]) * camera.scale > dragThreshold;
    const hits = box ? inBox(project, d.start, p, view, derived) : d.hit ? [d.hit] : [];
    const picked = new Map(selectedItems().map((x) => [x.id, x]));
    for (const hit of hits) {
      if (!box && picked.has(hit.id)) picked.delete(hit.id);
      else picked.set(hit.id, hit);
    }
    choose([...picked.values()]);
    renderAll();
  }
  function useToolAt(p: Point) {
    if (pasting) return pasteAt(p);
    if (tool === 'wire' || tool === 'part' || draft) wireClick(p);
    else if (tool === 'chip') {
      const h = nearest(p);
      if (h) placeChip(h.ref);
      else notify('请选择一个有效孔位');
    } else if (tool === 'board') addBoardAt(snap(p));
    else if (tool === 'label') addLabel(snap(p));
    else {
      choose([]);
      renderAll();
    }
  }
  svg.addEventListener('pointerdown', (e) => {
    if (drag) return;
    const forcePan = e.button === 1 || e.button === 2 || space;
    const background = e.button === 0 && !e.shiftKey && e.target === svg;
    if (forcePan || background) {
      e.preventDefault();
      // Wait for a drag before consuming a blank click intended for placement or deselection.
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: camera, pendingClick: !forcePan };
      svg.setPointerCapture(e.pointerId);
      if (forcePan) stage.classList.add('panning');
      return;
    }
    if (e.button !== 0) return;
    const p = world(e);
    lastPointer = p;
    if (pasting || draft || tool !== 'select') return useToolAt(p);
    const target = e.target as Element;
    if (target.closest('[data-endpoint]')) return;
    const obj = target.closest('[data-type][data-id]');
    const type = obj?.getAttribute('data-type') as Selection['type'];
    const rawId = obj?.getAttribute('data-id');
    const hit: Selection | null = rawId
      ? { type, id: type === 'wire' ? (pickWire(p) ?? rawId) : rawId }
      : null;
    if (e.shiftKey) {
      drag = { kind: 'box', start: p, hit };
      svg.setPointerCapture(e.pointerId);
      renderOverlay();
      return;
    }
    if (!hit) return;
    if (!selectedItems().some((item) => item.id === hit.id)) {
      choose([hit]);
      renderAll();
    }
    if (group.length || (type !== 'wire' && type !== 'part')) {
      drag = {
        kind: 'object',
        clip: copySelection(project, selectedItems()),
        start: p,
        candidate: null,
        changed: false,
      };
      svg.setPointerCapture(e.pointerId);
    }
  });
  function movePointer(e: MouseEvent) {
    if (drag?.kind === 'pan') {
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (drag.pendingClick) {
        if (Math.hypot(dx, dy) <= dragThreshold) return;
        drag.pendingClick = false;
        stage.classList.add('panning');
      }
      camera = { ...drag.cam, x: drag.cam.x - dx / drag.cam.scale, y: drag.cam.y - dy / drag.cam.scale };
      updateCamera();
    }
    const p = world(e);
    setPointer(p);
    if (drag) {
      if (drag.kind === 'pan') return;
      if (drag.kind === 'box') {
        renderOverlay();
        return;
      }
      const d = drag;
      const delta = snap([p[0] - d.start[0], p[1] - d.start[1]]);
      if (d.previous && eq(d.previous, delta)) return;
      d.previous = delta;
      d.changed = delta[0] !== 0 || delta[1] !== 0;
      try {
        d.candidate = d.changed ? transformSelection(project, d.clip, delta, false).project : project;
      } catch {
        d.candidate = null;
      }
      if (d.candidate) {
        renderScene(d.candidate);
        stage.style.cursor = 'grabbing';
      } else {
        renderScene();
        stage.style.cursor = 'not-allowed';
      }
      renderOverlay();
      return;
    }
    if (tool !== 'select' || draft || pasting) renderOverlay();
    else highlightNet();
  }
  svg.addEventListener('pointermove', movePointer);
  svg.addEventListener('dblclick', (e) => {
    if (tool !== 'select' || draft || (selection?.type !== 'wire' && selection?.type !== 'part')) return;
    const handle = (e.target as Element).closest('[data-endpoint]');
    if (handle) {
      e.preventDefault();
      reattach(handle.getAttribute('data-endpoint') as 'from' | 'to');
    }
  });
  const endDrag = (e: PointerEvent, cancel = false) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    stage.classList.remove('panning');
    stage.style.cursor = '';
    if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
    if (d.kind === 'pan') {
      if (d.pendingClick && !cancel) useToolAt(world({ clientX: d.sx, clientY: d.sy }));
      renderOverlay();
      return;
    }
    if (d.kind === 'box' && !cancel) {
      finishBox(d, world(e));
      return;
    }
    if (d.kind === 'object' && d.changed && !cancel) {
      if (d.candidate) {
        if (selection?.type === 'board') selectedBoardEdit = null;
        applyProject(d.candidate);
        return;
      } else notify('目标位置不可用', 'error');
    }
    renderScene();
    renderOverlay();
  };
  svg.addEventListener('pointerup', (e) => endDrag(e));
  svg.addEventListener('pointercancel', (e) => endDrag(e, true));
  svg.addEventListener('pointerleave', () => {
    if (!drag) {
      lastPointer = null;
      if (tool !== 'select' || draft || pasting) renderOverlay();
      else highlightNet();
    }
  });
  svg.addEventListener('contextmenu', (e) => e.preventDefault());
  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (drag?.kind === 'pan') return;
      // Wheel deltas may be expressed in pixels, lines or pages.
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const page = e.deltaMode === WheelEvent.DOM_DELTA_PAGE;
      const dx = e.deltaX * (page ? stage.clientWidth : unit);
      const dy = e.deltaY * (page ? stage.clientHeight : unit);
      if (e.ctrlKey || e.metaKey) {
        // Chromium represents a trackpad pinch as a pixel wheel event with Ctrl set.
        const pinch = e.ctrlKey && !e.metaKey && !controlHeld && e.deltaMode === WheelEvent.DOM_DELTA_PIXEL;
        const rate = pinch ? PINCH_ZOOM_RATE[prefs.pinchSensitivity] : 0.0015;
        lastPointer = world(e);
        zoom(Math.exp(-dy * rate), lastPointer);
        return;
      }
      const horizontal = e.shiftKey && !dx;
      camera.x += (horizontal ? dy : dx) / camera.scale;
      if (!horizontal) camera.y += dy / camera.scale;
      updateCamera();
      // Scrolling changes the hole under a stationary cursor.
      movePointer(e);
    },
    { passive: false },
  );
  $('tools').addEventListener('click', (e) => {
    const b = (e.target as Element).closest('[data-tool]') as HTMLElement | null;
    if (b) setTool(b.dataset.tool as Tool);
  });
  panelBody.addEventListener('click', handlePanelClick);
  panelBody.addEventListener('change', handlePanelChange);
  panelBody.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.id === 'part-label') {
      partLabel = input.value;
      renderOverlay();
    } else if (input.id === 'label-text') {
      labelDraft.text = input.value;
      renderOverlay();
    } else if (input.id === 'label-size') {
      const n = Number(input.value);
      if (Number.isFinite(n) && n >= 0.35 && n <= 3) {
        labelDraft.size = n;
        renderOverlay();
      }
    }
  });
  function openProject(next: Project, message: string, key = id('draft')) {
    if (dirty) sessions.set(activeId, project);
    const existing = library.records.find((r) => r.id === key);
    activeId = key;
    const temporary = sessions.get(key);
    project = temporary ?? next;
    sessions.delete(key);
    savedSnapshot = existing ? JSON.stringify(existing.versions[0].project) : null;
    dirty = !!temporary;
    saveError = '';
    past = [];
    future = [];
    draft = null;
    selection = null;
    group = [];
    pasting = false;
    lastPointer = null;
    tool = 'select';
    sideMode = 'properties';
    view.layer = null;
    refreshModel();
    if (prefs.autoSave) save();
    else updateSaveState();
    renderAll();
    fit();
    if (!saveError) notify(message, 'success');
  }
  const projects = $<HTMLDialogElement>('projects');
  let browsing = '';
  function renderLibrary(key: string) {
    browsing = key;
    const stored = library.records.find((r) => r.id === key);
    const active = key === activeId;
    const temp = active ? (dirty || !stored ? project : undefined) : sessions.get(key);
    const doc = temp ?? stored?.versions[0].project;
    const keys = new Set([activeId, ...sessions.keys(), ...library.records.map((r) => r.id)]);
    $('draft-list').innerHTML = [...keys]
      .map((k) => {
        const record = library.records.find((r) => r.id === k);
        const p = k === activeId ? project : (sessions.get(k) ?? record!.versions[0].project);
        const pending = k === activeId ? dirty : sessions.has(k);
        return `<button data-draft="${esc(k)}" aria-pressed="${k === key}"><b>${esc(p.name)}</b><small>${k === activeId ? '当前 · ' : ''}${pending || !record ? '未保存' : revisionTime(record.versions[0])}</small></button>`;
      })
      .join('');
    $('revision-list').innerHTML = doc
      ? `<h3>${esc(doc.name)}</h3><p class="muted">${doc.boards.length} 块面包板 · ${doc.chips.length} 个芯片 · ${doc.wires.length} 根导线</p>
      <div class="draft-actions">${active ? '<span>当前工程</span>' : '<button class="button primary" data-open>打开工程</button>'}
      <button class="button" data-copy>另存为副本</button>
      ${active ? '' : '<button class="button danger" data-remove>删除</button>'}</div>
      <h4>历史版本 <small>最近 ${historyLimit} 个</small></h4>
      ${stored?.versions.map((v, i) => `<div class="revision"><div><b>${revisionTime(v)}</b><small>${i === 0 ? '最新 · ' : ''}${esc(v.project.name)} · ${v.project.wires.length} 根导线</small></div><button class="button" data-revision="${i}">恢复为副本</button></div>`).join('') || '<p class="muted">保存后即可在这里查看历史版本。</p>'}`
      : '';
    $('library-info').textContent = saveError || '草稿保存在当前浏览器。恢复为副本会保留原工程。';
  }
  function revisionTime(v: Revision) {
    return v.time ? new Date(v.time).toLocaleString('zh-CN', { hour12: false }) : '旧版草稿';
  }
  $('projects-btn').onclick = () => {
    renderLibrary(activeId);
    projects.showModal();
  };
  $('quick-save').onclick = manualSave;
  $('projects-close').onclick = () => projects.close();
  $('library-save').onclick = () => {
    const ok = save(true);
    renderLibrary(activeId);
    if (ok) $('library-info').textContent = '当前工程已保存';
  };
  $('draft-list').onclick = (e) => {
    const key = (e.target as Element).closest('button')?.dataset.draft;
    if (key) renderLibrary(key);
  };
  $('revision-list').onclick = (e) => {
    const button = (e.target as Element).closest('button');
    if (!button) return;
    const record = library.records.find((r) => r.id === browsing);
    const doc = browsing === activeId ? project : (sessions.get(browsing) ?? record?.versions[0].project);
    if (!doc) return;
    if (button.hasAttribute('data-remove')) {
      if (browsing === activeId || !window.confirm('删除「' + doc.name + '」及其所有版本？此操作无法撤销。'))
        return;
      try {
        if (record) library.remove(localStorage, browsing);
        sessions.delete(browsing);
        renderLibrary(activeId);
      } catch {
        $('library-info').textContent = '删除失败，请导出备份并刷新后重试。';
      }
      return;
    }
    projects.close();
    if (button.hasAttribute('data-open')) openProject(doc, '已打开工程', browsing);
    else {
      const index = button.dataset.revision;
      const source = index === undefined ? doc : record!.versions[Number(index)].project;
      const copy = { ...source, name: source.name.slice(0, 115) + ' · 副本' };
      openProject(copy, '已创建副本');
      if (!prefs.autoSave) manualSave();
    }
  };
  $('new-project').onclick = () => openProject(blank(), '已新建工程');
  $('load-demo').onclick = () => {
    view.offset = true;
    openProject(demo(), '已载入示例');
  };
  $('undo').onclick = undo;
  $('redo').onclick = redo;
  $('zoom-in').onclick = () => zoom(1.2);
  $('zoom-out').onclick = () => zoom(1 / 1.2);
  $('fit').onclick = fit;
  $('zoom-value').onclick = fit;
  $('side-close').onclick = () => {
    panel.classList.add('hidden');
    requestAnimationFrame(updateCamera);
  };
  function toggleLayers() {
    group = [];
    selection = null;
    pasting = false;
    draft = null;
    tool = 'select';
    sideMode = sideMode === 'layers' && !panel.classList.contains('hidden') ? 'properties' : 'layers';
    panel.classList.remove('hidden');
    renderAll();
  }
  $('layers-btn').onclick = toggleLayers;
  $('side-open').onclick = () => {
    panel.classList.remove('hidden');
    requestAnimationFrame(updateCamera);
  };
  $<HTMLInputElement>('project-name').addEventListener('change', (e) => {
    const n = (e.target as HTMLInputElement).value.trim() || '未命名工程';
    update((p) => (p.name = n));
  });
  const dialog = $<HTMLDialogElement>('help-dialog');
  $('help-btn').onclick = () => dialog.showModal();
  $('help-close').onclick = $('help-ok').onclick = () => dialog.close();
  ($('theme-choice') as HTMLSelectElement).onchange = (e) => {
    prefs.theme = (e.target as HTMLSelectElement).value === 'dark' ? 'dark' : 'light';
    applyTheme();
    storePrefs();
  };
  const pinchSensitivitySelect = $<HTMLSelectElement>('pinch-sensitivity');
  pinchSensitivitySelect.value = prefs.pinchSensitivity;
  pinchSensitivitySelect.onchange = () => {
    prefs.pinchSensitivity = readPinchSensitivity(pinchSensitivitySelect.value);
    storePrefs();
  };
  ($('autosave-toggle') as HTMLInputElement).checked = prefs.autoSave;
  $('autosave-toggle').onchange = (e) => {
    prefs.autoSave = (e.target as HTMLInputElement).checked;
    storePrefs();
    save();
  };
  $('save-now').onclick = () => {
    dialog.close();
    manualSave();
  };
  $('restore-draft').onclick = () => {
    dialog.close();
    const record = library.records[0];
    if (!record) return notify('没有可恢复的本地草稿');
    if (sessions.has(record.id) || (record.id === activeId && dirty)) {
      renderLibrary(activeId);
      projects.showModal();
      return;
    }
    openProject(record.versions[0].project, '已打开上次保存的工程', record.id);
  };
  document.querySelectorAll<HTMLButtonElement>('[data-help-tab]').forEach(
    (b) =>
      (b.onclick = () => {
        document.querySelectorAll('[data-help-tab]').forEach((x) => x.classList.toggle('active', x === b));
        document
          .querySelectorAll<HTMLElement>('[data-help-page]')
          .forEach((x) => (x.hidden = x.dataset.helpPage !== b.dataset.helpTab));
      }),
  );
  applyTheme();
  $('import-btn').onclick = () => $<HTMLInputElement>('file-input').click();
  $<HTMLInputElement>('file-input').addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (file.size > 4 * 1024 * 1024) throw Error('工程文件超过 4 MB');
      const raw = JSON.parse(await file.text()),
        p = validate(raw);
      openProject(p, 'JSON 导入成功');
    } catch (e) {
      notify('导入失败：' + (e as Error).message, 'error');
    }
  });
  const menu = $('export-menu');
  function closeMenu() {
    menu.hidden = true;
    $('export-btn').setAttribute('aria-expanded', 'false');
  }
  $('export-btn').onclick = () => {
    menu.hidden = !menu.hidden;
    $('export-btn').setAttribute('aria-expanded', String(!menu.hidden));
  };
  document.addEventListener('click', (e) => {
    if (!(e.target as Element).closest('.export-wrap')) closeMenu();
  });
  menu.addEventListener('click', async (e) => {
    const b = (e.target as Element).closest('[data-export]') as HTMLElement | null;
    if (!b || exportBusy) return;
    closeMenu();
    const type = b.dataset.export,
      name = project.name.replace(/[\\/:*?"<>|]/g, '_') || 'bread';
    const p = clone(project),
      v = { ...view },
      lay = derived;
    exportBusy = true;
    try {
      if (type === 'json')
        download(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }), name + '.json');
      else if (type === 'svg')
        download(new Blob([svgFile(p, v, 36, lay)], { type: 'image/svg+xml;charset=utf-8' }), name + '.svg');
      else if (type === 'png') download(await pngFile(p, v, lay), name + '.png');
      else {
        const { count } = lay;
        if (!count) throw Error('暂无可分层导出的导线');
        if (count > 30) throw Error('图层超过 30 层，请减少重叠后导出');
        const box = bounds(p);
        const files: { name: string; data: Blob }[] = [];
        for (let i = 0; i < count; i++) {
          files.push({
            name: `${type === 'steps' ? 'step' : 'layer'}-${String(i + 1).padStart(2, '0')}.png`,
            data: await pngFile(
              p,
              { ...v, offset: type === 'steps', layer: i, cumulative: type === 'steps' },
              lay,
              box,
            ),
          });
        }
        download(await zipFiles(files), name + (type === 'steps' ? '-steps.zip' : '-layers.zip'));
      }
      notify('导出已生成', 'success');
    } catch (e) {
      notify('导出失败：' + (e as Error).message, 'error');
    } finally {
      exportBusy = false;
    }
  });
  document.addEventListener('keydown', (e) => {
    controlHeld = e.ctrlKey;
    const target = e.target as HTMLElement;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !dialog.open && !projects.open) {
      e.preventDefault();
      if (!drag) {
        target.blur();
        manualSave();
      }
      return;
    }
    if (
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
      target.isContentEditable ||
      dialog.open ||
      projects.open
    )
      return;
    const key = e.key.toLowerCase();
    if (drag) {
      if (key === 'escape') {
        drag = null;
        stage.classList.remove('panning');
        stage.style.cursor = '';
        renderAll();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      if (['c', 'v', 'a'].includes(key)) {
        e.preventDefault();
        if (key === 'c') copyPicked();
        if (key === 'v') startPaste();
        if (key === 'a') {
          draft = null;
          pasting = false;
          tool = 'select';
          choose(inBox(project, [-Infinity, -Infinity], [Infinity, Infinity], view, derived));
          renderAll();
        }
        return;
      }
    }
    if (pasting && key === 'escape') {
      setTool('select');
      return;
    }
    if (key === ' ') {
      e.preventDefault();
      space = true;
    }
    if ((e.ctrlKey || e.metaKey) && key === 'z') {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = tools.find((t) => t.shortcut.toLowerCase() === key);
    if (t) {
      setTool(t.key);
      return;
    }
    if (key === 'escape') {
      closeMenu();
      if (draft) {
        draft = null;
        renderAll();
      } else setTool('select');
    }
    if (key === 'backspace' && draft) {
      e.preventDefault();
      draft = null;
      renderAll();
    } else if (key === 'delete') {
      e.preventDefault();
      deleteSelected();
    }
    if (key === 'r') rotateSelected();
    if (key === 'f') fit();
    if (key === '+' || key === '=') zoom(1.2);
    if (key === '-') zoom(1 / 1.2);
  });
  document.addEventListener('keyup', (e) => {
    controlHeld = e.ctrlKey;
    if (e.key === ' ') space = false;
  });
  window.addEventListener('blur', () => {
    space = false;
    controlHeld = false;
  });
  new ResizeObserver(() => updateCamera()).observe(stage);
  if (window.innerWidth <= 760) panel.classList.add('hidden');
  refreshModel();
  renderAll();
  fit();
  updateSaveState();
  if (!localOK) notify('读取本地设置或草稿失败，自动保存已关闭。原数据未被覆盖。', 'error');
}
