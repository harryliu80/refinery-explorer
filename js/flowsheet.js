// Flowsheet builder: drag blocks, connect ports, live Nelson Complexity Index
import { getData, CAT_COLORS, abbrTile } from './app.js';
import { save, load } from './store.js';
import { cutOf } from './cuts.js';
import { icon } from './schematic.js';

const BLOCK_W = 148;
const SVGNS = 'http://www.w3.org/2000/svg';

let S = null;          // state {blocks:[{uid,pid,x,y,cap}], edges:[{from,to}], view:{x,y,scale}}
let DATA = null;
let els = {};          // DOM refs
let armedPort = null;  // uid of block whose out-port is armed
let selected = null;   // {type:'block'|'edge', key}
let uidCounter = 1;

function newUid() { return 'b' + (uidCounter++); }

function defaultState() {
  return { blocks: [], edges: [], view: { x: 20, y: 20, scale: 1 } };
}

function persist() { save('flowsheet', S); }

export async function renderFlowsheet(view, titleEl, data) {
  DATA = data;
  titleEl.textContent = 'Flowsheet Builder';
  S = load('flowsheet', null) || defaultState();
  uidCounter = 1 + S.blocks.reduce((m, b) => Math.max(m, parseInt(b.uid.slice(1)) || 0), 0);
  armedPort = null; selected = null;

  view.innerHTML = `
    <div class="fs-wrap">
      <div class="fs-canvas-outer" id="fsOuter">
        <div class="fs-canvas" id="fsCanvas">
          <svg class="fs-edges" id="fsEdges" xmlns="${SVGNS}">
            <defs id="edgeDefs"></defs>
            <g id="edgeGroup"></g>
          </svg>
          <div id="blockLayer"></div>
        </div>
        <div class="empty-hint" id="emptyHint" style="display:none">
          Tap <b>+ Add unit</b> to place process blocks,<br>
          drag them into position, then tap an<br>
          <b>outlet port &rarr; inlet port</b> to connect streams.
        </div>
      </div>
      <div class="fs-toolbar">
        <button class="btn primary" id="btnAdd">+ Add unit</button>
        <button class="btn" id="btnPresets">Presets</button>
        <button class="btn danger" id="btnDelete" style="display:none">Delete</button>
        <button class="btn danger" id="btnClear">Clear</button>
      </div>
      <div class="fs-nci">
        <div class="k">Nelson Complexity Index</div>
        <div class="v" id="nciValue">–</div>
        <div class="hint" id="nciHint"></div>
      </div>
      <div class="fs-zoom">
        <button class="btn" id="zoomIn">+</button>
        <button class="btn" id="zoomOut">&minus;</button>
        <button class="btn" id="zoomFit" style="font-size:12px">Fit</button>
      </div>
    </div>`;

  els = {
    outer: view.querySelector('#fsOuter'),
    canvas: view.querySelector('#fsCanvas'),
    edges: view.querySelector('#edgeGroup'),
    defs: view.querySelector('#edgeDefs'),
    blockLayer: view.querySelector('#blockLayer'),
    nci: view.querySelector('#nciValue'),
    nciHint: view.querySelector('#nciHint'),
    btnDelete: view.querySelector('#btnDelete'),
    emptyHint: view.querySelector('#emptyHint'),
  };

  view.querySelector('#btnAdd').onclick = openPalette;
  view.querySelector('#btnPresets').onclick = openPresets;
  view.querySelector('#btnClear').onclick = () => {
    if (!S.blocks.length) return;
    if (confirm('Remove all blocks and connections?')) { S = defaultState(); redrawAll(); persist(); }
  };
  els.btnDelete.onclick = deleteSelected;
  view.querySelector('#zoomIn').onclick = () => zoomBy(1.2);
  view.querySelector('#zoomOut').onclick = () => zoomBy(1 / 1.2);
  view.querySelector('#zoomFit').onclick = fitView;

  setupPanZoom();
  redrawAll();
}

/* ================= rendering ================= */

function procOf(block) { return DATA.processes.find(p => p.id === block.pid); }

function redrawAll() {
  els.blockLayer.innerHTML = '';
  for (const b of S.blocks) els.blockLayer.appendChild(makeBlockEl(b));
  drawEdges();
  applyView();
  updateNCI();
  updateSelectionUI();
  els.emptyHint.style.display = S.blocks.length ? 'none' : 'block';
}

function makeBlockEl(b) {
  const p = procOf(b);
  const el = document.createElement('div');
  el.className = 'fs-block';
  el.dataset.uid = b.uid;
  el.style.left = b.x + 'px';
  el.style.top = b.y + 'px';
  el.innerHTML = `
    <div class="b-stripe" style="background:${CAT_COLORS[p.category]}"></div>
    ${icon(p.id)}
    <div class="b-abbr">${p.abbr} <span class="b-nf">${p.nelson_factor ?? ''}</span></div>
    <div class="b-name">${p.name}</div>
    <div class="b-cap">${b.cap ? fmtCap(b.cap) : 'tap to set capacity'}</div>
    <div class="port in" data-port="in" data-uid="${b.uid}"></div>
    <div class="port out" data-port="out" data-uid="${b.uid}"></div>`;
  attachBlockEvents(el, b);
  return el;
}

function fmtCap(c) { return c.toLocaleString('en-US') + ' bpd'; }

function portPos(b, kind) {
  const el = els.blockLayer.querySelector(`.fs-block[data-uid="${b.uid}"]`);
  const h = el ? el.offsetHeight : 64;
  return kind === 'out'
    ? { x: b.x + BLOCK_W, y: b.y + h / 2 }
    : { x: b.x, y: b.y + h / 2 };
}

function drawEdges() {
  els.edges.innerHTML = '';
  for (const e of S.edges) {
    const from = S.blocks.find(b => b.uid === e.from);
    const to = S.blocks.find(b => b.uid === e.to);
    if (!from || !to) continue;
    const a = portPos(from, 'out'), z = portPos(to, 'in');
    const dx = Math.max(40, Math.abs(z.x - a.x) * 0.45);
    const d = `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${z.x - dx} ${z.y}, ${z.x} ${z.y}`;
    const key = e.from + '>' + e.to;
    const isSel = selected && selected.type === 'edge' && selected.key === key;

    const label = streamLabel(from, to);
    const color = cutOf(label).color;

    const path = document.createElementNS(SVGNS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('class', 'edge' + (isSel ? ' selected' : ''));
    path.setAttribute('stroke', isSel ? '#1d4ed8' : color);
    path.setAttribute('marker-end', `url(#${arrowFor(isSel ? '#1d4ed8' : color)})`);
    path.addEventListener('pointerdown', ev => { ev.stopPropagation(); selectEdge(key); });
    els.edges.appendChild(path);

    if (label) {
      const t = document.createElementNS(SVGNS, 'text');
      t.setAttribute('x', (a.x + z.x) / 2);
      t.setAttribute('y', (a.y + z.y) / 2 - 7);
      t.setAttribute('text-anchor', 'middle');
      t.textContent = label;
      els.edges.appendChild(t);
    }
  }
}

function arrowFor(color) {
  const id = 'arrow-' + color.slice(1);
  if (!els.defs.querySelector('#' + id)) {
    els.defs.insertAdjacentHTML('beforeend', `
      <marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="${color}"></path>
      </marker>`);
  }
  return id;
}

function streamLabel(from, to) {
  const key = from.pid + '>' + to.pid;
  return (DATA.streams && DATA.streams[key]) || '';
}

/* ================= selection ================= */

function selectBlock(uid) {
  selected = { type: 'block', key: uid };
  updateSelectionUI();
  openBlockSheet(uid);
}

function selectEdge(key) {
  selected = { type: 'edge', key };
  disarmPorts();
  drawEdges();
  updateSelectionUI();
}

function clearSelection() {
  selected = null;
  updateSelectionUI();
  drawEdges();
}

function updateSelectionUI() {
  els.blockLayer.querySelectorAll('.fs-block').forEach(el => {
    el.classList.toggle('selected', !!(selected && selected.type === 'block' && selected.key === el.dataset.uid));
  });
  els.btnDelete.style.display = selected ? '' : 'none';
  els.btnDelete.textContent = selected ? (selected.type === 'edge' ? 'Delete link' : 'Delete unit') : 'Delete';
}

function deleteSelected() {
  if (!selected) return;
  if (selected.type === 'edge') {
    const [f, t] = selected.key.split('>');
    S.edges = S.edges.filter(e => !(e.from === f && e.to === t));
  } else {
    S.blocks = S.blocks.filter(b => b.uid !== selected.key);
    S.edges = S.edges.filter(e => e.from !== selected.key && e.to !== selected.key);
  }
  selected = null;
  redrawAll();
  persist();
}

/* ================= block drag & tap ================= */

function attachBlockEvents(el, b) {
  // ports
  el.querySelectorAll('.port').forEach(port => {
    port.addEventListener('pointerdown', ev => {
      ev.stopPropagation();
      ev.preventDefault();
      handlePortTap(port.dataset.uid, port.dataset.port);
    });
  });

  el.addEventListener('pointerdown', ev => {
    if (ev.target.classList.contains('port')) return;
    ev.stopPropagation();
    ev.preventDefault();
    const startX = ev.clientX, startY = ev.clientY;
    const origX = b.x, origY = b.y;
    let moved = false;
    el.setPointerCapture(ev.pointerId);

    const onMove = mv => {
      const dx = (mv.clientX - startX) / S.view.scale;
      const dy = (mv.clientY - startY) / S.view.scale;
      if (!moved && Math.hypot(mv.clientX - startX, mv.clientY - startY) > 6) moved = true;
      if (moved) {
        b.x = Math.max(0, origX + dx);
        b.y = Math.max(0, origY + dy);
        el.style.left = b.x + 'px';
        el.style.top = b.y + 'px';
        drawEdges();
      }
    };
    const onUp = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      if (moved) persist();
      else selectBlock(b.uid);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  });
}

/* ================= port connection ================= */

function disarmPorts() {
  armedPort = null;
  els.blockLayer.querySelectorAll('.port').forEach(p => p.classList.remove('armed', 'candidate'));
}

function handlePortTap(uid, kind) {
  if (kind === 'out') {
    if (armedPort === uid) { disarmPorts(); return; }
    disarmPorts();
    armedPort = uid;
    els.blockLayer.querySelector(`.port.out[data-uid="${uid}"]`)?.classList.add('armed');
    els.blockLayer.querySelectorAll(`.port.in`).forEach(p => {
      if (p.dataset.uid !== uid) p.classList.add('candidate');
    });
  } else { // in
    if (!armedPort || armedPort === uid) return;
    const exists = S.edges.some(e => e.from === armedPort && e.to === uid);
    if (!exists) {
      S.edges.push({ from: armedPort, to: uid });
      persist();
    }
    disarmPorts();
    drawEdges();
  }
}

/* ================= pan & zoom ================= */

function applyView() {
  const v = S.view;
  els.canvas.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.scale})`;
}

function zoomBy(f) {
  const rect = els.outer.getBoundingClientRect();
  zoomAt(rect.width / 2, rect.height / 2, f);
}

function zoomAt(cx, cy, f) {
  const v = S.view;
  const ns = Math.min(2.2, Math.max(0.35, v.scale * f));
  const k = ns / v.scale;
  v.x = cx - (cx - v.x) * k;
  v.y = cy - (cy - v.y) * k;
  v.scale = ns;
  applyView();
  persist();
}

function fitView() {
  if (!S.blocks.length) { S.view = { x: 20, y: 20, scale: 1 }; applyView(); return; }
  const rect = els.outer.getBoundingClientRect();
  const xs = S.blocks.map(b => b.x), ys = S.blocks.map(b => b.y);
  const minX = Math.min(...xs) - 30, minY = Math.min(...ys) - 30;
  const maxX = Math.max(...xs) + BLOCK_W + 30, maxY = Math.max(...ys) + 110;
  const scale = Math.min(2, Math.max(0.35, Math.min(rect.width / (maxX - minX), rect.height / (maxY - minY))));
  S.view = {
    x: -minX * scale + (rect.width - (maxX - minX) * scale) / 2,
    y: -minY * scale + Math.max(10, (rect.height - (maxY - minY) * scale) / 2),
    scale
  };
  applyView();
  persist();
}

function setupPanZoom() {
  const outer = els.outer;
  const pointers = new Map();
  let panStart = null, pinchStart = null;

  outer.addEventListener('pointerdown', ev => {
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 1) {
      panStart = { x: ev.clientX, y: ev.clientY, vx: S.view.x, vy: S.view.y };
      clearSelection();
      disarmPorts();
    } else if (pointers.size === 2) {
      const [a, z] = [...pointers.values()];
      pinchStart = { dist: Math.hypot(a.x - z.x, a.y - z.y), scale: S.view.scale,
                     cx: (a.x + z.x) / 2, cy: (a.y + z.y) / 2, vx: S.view.x, vy: S.view.y };
      panStart = null;
    }
  });

  outer.addEventListener('pointermove', ev => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pinchStart && pointers.size === 2) {
      const [a, z] = [...pointers.values()];
      const dist = Math.hypot(a.x - z.x, a.y - z.y);
      const f = dist / pinchStart.dist;
      const ns = Math.min(2.2, Math.max(0.35, pinchStart.scale * f));
      const k = ns / pinchStart.scale;
      S.view.scale = ns;
      S.view.x = pinchStart.cx - (pinchStart.cx - pinchStart.vx) * k;
      S.view.y = pinchStart.cy - (pinchStart.cy - pinchStart.vy) * k;
      applyView();
    } else if (panStart && pointers.size === 1) {
      S.view.x = panStart.vx + (ev.clientX - panStart.x);
      S.view.y = panStart.vy + (ev.clientY - panStart.y);
      applyView();
    }
  });

  const end = ev => {
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) pinchStart = null;
    if (pointers.size === 0) { panStart = null; persist(); }
  };
  outer.addEventListener('pointerup', end);
  outer.addEventListener('pointercancel', end);
}

/* ================= NCI ================= */

function updateNCI() {
  const cduCap = S.blocks.filter(b => b.pid === 'cdu').reduce((s, b) => s + (b.cap || 0), 0);
  if (!cduCap) {
    els.nci.textContent = '–';
    els.nciHint.textContent = S.blocks.length ? 'Add a crude unit (CDU) and set capacities' : '';
    return;
  }
  let sum = 0;
  for (const b of S.blocks) {
    const p = procOf(b);
    if (p.nelson_factor == null || !b.cap) continue;
    const basis = p.nci_basis === 'bpd' || !p.nci_basis ? b.cap : b.cap; // all bpd-based here
    sum += p.nelson_factor * basis;
  }
  const nci = sum / cduCap;
  els.nci.textContent = nci.toFixed(2);
  els.nciHint.textContent = 'basis: CDU ' + fmtCap(cduCap);
}

/* ================= palette & sheets ================= */

function drawer(html) {
  const scrim = document.createElement('div');
  scrim.className = 'drawer-scrim';
  const d = document.createElement('div');
  d.className = 'drawer';
  d.innerHTML = `<div class="grabber"></div>` + html;
  const close = () => { scrim.remove(); d.remove(); };
  scrim.addEventListener('pointerdown', close);
  document.body.appendChild(scrim);
  document.body.appendChild(d);
  return { el: d, close };
}

function openPalette() {
  const cats = DATA.categories;
  let html = `<h3>Add a process unit</h3>`;
  for (const cat of cats) {
    const procs = DATA.processes.filter(p => p.category === cat.id);
    if (!procs.length) continue;
    html += `<h2 class="section" style="margin-top:14px">${cat.name}</h2><div class="pal-grid">`;
    html += procs.map(p => `
      <div class="pal-item" data-pid="${p.id}">
        ${abbrTile(p)}
        <div class="nm">${p.abbr}<br><span style="color:var(--text-dim);font-weight:400">${p.name}</span></div>
      </div>`).join('');
    html += `</div>`;
  }
  const { el, close } = drawer(html);
  el.addEventListener('click', e => {
    const item = e.target.closest('.pal-item');
    if (!item) return;
    addBlock(item.dataset.pid);
    close();
  });
}

function addBlock(pid) {
  const rect = els.outer.getBoundingClientRect();
  const v = S.view;
  const x = (rect.width / 2 - v.x) / v.scale - BLOCK_W / 2 + (Math.random() * 40 - 20);
  const y = (rect.height / 2.4 - v.y) / v.scale + (Math.random() * 40 - 20);
  const p = DATA.processes.find(pp => pp.id === pid);
  S.blocks.push({ uid: newUid(), pid, x: Math.max(0, x), y: Math.max(0, y), cap: p.default_capacity || 0 });
  redrawAll();
  persist();
}

function openBlockSheet(uid) {
  const b = S.blocks.find(x => x.uid === uid);
  if (!b) return;
  const p = procOf(b);
  const h = p.hydrogen ? (p.hydrogen.role === 'consumer' ? `consumes ${p.hydrogen.value || ''} ${p.hydrogen.unit || ''}` :
             p.hydrogen.role === 'producer' ? `produces ${p.hydrogen.value || ''} ${p.hydrogen.unit || ''}` : 'none') : 'none';
  const { el, close } = drawer(`
    <h3>${p.abbr} — ${p.name}</h3>
    <div class="sheet-kv"><span class="k">Nelson factor</span><span class="v">${p.nelson_factor ?? 'not counted'}</span></div>
    <div class="sheet-kv"><span class="k">Feed</span><span class="v">${p.feed.typical[0]}</span></div>
    <div class="sheet-kv"><span class="k">Hydrogen</span><span class="v">${h}</span></div>
    <div class="sheet-kv"><span class="k">Investment</span><span class="v">${p.economics ? p.economics.capex.value + ' ' + p.economics.capex.unit : '–'}</span></div>
    <label style="font-size:12px;color:var(--text-dim);display:block;margin-top:12px">Unit capacity (bpd)
      <input class="cap-input" id="capInput" type="number" inputmode="numeric" min="0" step="1000" value="${b.cap || ''}" placeholder="e.g. 100000">
    </label>
    <div class="sheet-actions">
      <a class="btn" href="#/process/${p.id}">Full details</a>
      <button class="btn danger" id="shDelete">Remove unit</button>
      <button class="btn primary" id="shDone">Done</button>
    </div>`);

  const capInput = el.querySelector('#capInput');
  const commit = () => {
    b.cap = parseInt(capInput.value) || 0;
    redrawAll();
    persist();
  };
  el.querySelector('#shDone').onclick = () => { commit(); close(); clearSelection(); };
  el.querySelector('#shDelete').onclick = () => {
    close();
    S.blocks = S.blocks.filter(x => x.uid !== uid);
    S.edges = S.edges.filter(e => e.from !== uid && e.to !== uid);
    selected = null;
    redrawAll();
    persist();
  };
  el.querySelector('a.btn').addEventListener('click', () => { commit(); close(); });
}

/* ================= presets ================= */

function openPresets() {
  const { el, close } = drawer(`
    <h3>Load a typical configuration</h3>
    <div class="pal-grid" style="grid-template-columns:1fr">
      <div class="pal-item" data-preset="hydroskimming"><div class="nm"><b>Hydroskimming refinery</b><br>
        <span style="color:var(--text-dim);font-weight:400">Topping + reformer + hydrotreating. NCI &asymp; 3&ndash;4</span></div></div>
      <div class="pal-item" data-preset="cracking"><div class="nm"><b>Cracking (FCC) refinery</b><br>
        <span style="color:var(--text-dim);font-weight:400">+ VDU, FCC, alkylation. NCI &asymp; 6&ndash;8</span></div></div>
      <div class="pal-item" data-preset="coking"><div class="nm"><b>Deep-conversion coking refinery</b><br>
        <span style="color:var(--text-dim);font-weight:400">+ coker, hydrocracker, H&#8322; plant, SRU. NCI &asymp; 9&ndash;13</span></div></div>
    </div>`);
  el.addEventListener('click', e => {
    const item = e.target.closest('.pal-item');
    if (!item) return;
    loadPreset(item.dataset.preset);
    close();
  });
}

function loadPreset(name) {
  const P = PRESETS[name];
  if (!P) return;
  S = defaultState();
  const uidByKey = {};
  P.blocks.forEach((bl, i) => {
    const uid = newUid();
    uidByKey[bl.k || bl.pid] = uid;
    S.blocks.push({ uid, pid: bl.pid, x: bl.x, y: bl.y, cap: bl.cap });
  });
  for (const [f, t] of P.edges) {
    S.edges.push({ from: uidByKey[f], to: uidByKey[t] });
  }
  redrawAll();
  // fit after blocks have rendered (heights known)
  requestAnimationFrame(() => { drawEdges(); fitView(); });
  persist();
}

const COL = [20, 240, 460, 680, 900];
const PRESETS = {
  hydroskimming: {
    blocks: [
      { pid: 'desalter', x: COL[0], y: 220, cap: 100000 },
      { pid: 'cdu', x: COL[1], y: 220, cap: 100000 },
      { pid: 'nht', x: COL[2], y: 80, cap: 22000 },
      { pid: 'ref', x: COL[3], y: 80, cap: 20000 },
      { pid: 'khds', x: COL[2], y: 230, cap: 15000 },
      { pid: 'dhds', x: COL[2], y: 380, cap: 25000 },
    ],
    edges: [['desalter', 'cdu'], ['cdu', 'nht'], ['nht', 'ref'], ['cdu', 'khds'], ['cdu', 'dhds']],
  },
  cracking: {
    blocks: [
      { pid: 'desalter', x: COL[0], y: 300, cap: 100000 },
      { pid: 'cdu', x: COL[1], y: 300, cap: 100000 },
      { pid: 'nht', x: COL[2], y: 60, cap: 22000 },
      { pid: 'ref', x: COL[3], y: 60, cap: 20000 },
      { pid: 'isom', x: COL[3], y: 180, cap: 8000 },
      { pid: 'dhds', x: COL[2], y: 300, cap: 30000 },
      { pid: 'vdu', x: COL[2], y: 470, cap: 45000 },
      { pid: 'fcc', x: COL[3], y: 470, cap: 32000 },
      { pid: 'alky', x: COL[4], y: 560, cap: 7000 },
    ],
    edges: [['desalter', 'cdu'], ['cdu', 'nht'], ['nht', 'ref'], ['nht', 'isom'], ['cdu', 'dhds'],
            ['cdu', 'vdu'], ['vdu', 'fcc'], ['fcc', 'alky']],
  },
  coking: {
    blocks: [
      { pid: 'desalter', x: COL[0], y: 340, cap: 200000 },
      { pid: 'cdu', x: COL[1], y: 340, cap: 200000 },
      { pid: 'nht', x: COL[2], y: 40, cap: 45000 },
      { pid: 'ref', x: COL[3], y: 40, cap: 40000 },
      { pid: 'isom', x: COL[3], y: 160, cap: 15000 },
      { pid: 'dhds', x: COL[2], y: 280, cap: 60000 },
      { pid: 'vdu', x: COL[2], y: 450, cap: 95000 },
      { pid: 'fcc', x: COL[3], y: 400, cap: 55000 },
      { pid: 'alky', x: COL[4], y: 400, cap: 12000 },
      { pid: 'hcu', x: COL[3], y: 540, cap: 35000 },
      { pid: 'coker', x: COL[2], y: 640, cap: 40000 },
      { pid: 'h2', x: COL[1], y: 620, cap: 0 },
      { pid: 'sru', x: COL[4], y: 650, cap: 0 },
    ],
    edges: [['desalter', 'cdu'], ['cdu', 'nht'], ['nht', 'ref'], ['nht', 'isom'], ['cdu', 'dhds'],
            ['cdu', 'vdu'], ['vdu', 'fcc'], ['vdu', 'hcu'], ['vdu', 'coker'], ['fcc', 'alky'],
            ['h2', 'hcu'], ['coker', 'fcc'], ['hcu', 'ref'], ['dhds', 'sru']],
  },
};
