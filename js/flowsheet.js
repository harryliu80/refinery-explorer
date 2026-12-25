// Flowsheet builder: every product is its own outlet, connected stream by stream
import { CAT_COLORS, abbrTile } from './app.js';
import { save, load } from './store.js';
import { cutOf } from './cuts.js';
import { icon } from './schematic.js';

const BLOCK_W = 196;
const GAP = 22;
const COL_W = 290;
const SVGNS = 'http://www.w3.org/2000/svg';

let S = null;          // {v:2, blocks:[{uid,pid,x,y,cap}], edges:[{from,s,to}], view:{x,y,scale}}
let DATA = null;
let els = {};          // DOM refs
let selected = null;   // {type:'block'|'edge', key}
let uidCounter = 1;

function newUid() { return 'b' + (uidCounter++); }

function defaultState() {
  return { v: 2, blocks: [], edges: [], view: { x: 20, y: 70, scale: 1 } };
}

function persist() { save('flowsheet', S); }

const procById = id => DATA.processes.find(p => p.id === id);
const procOf = block => procById(block.pid);
const blockByUid = uid => S.blocks.find(b => b.uid === uid);
const streamOf = (pid, s) => procById(pid).products.find(pr => pr.short === s);
const edgeKey = e => `${e.from}|${e.s}|${e.to}`;

// older saves connected unit to unit: pick the stream that can feed the target
function migrate(state) {
  if (state.v === 2) return state;
  state.edges = state.edges.flatMap(e => {
    const from = state.blocks.find(b => b.uid === e.from);
    const to = state.blocks.find(b => b.uid === e.to);
    const pr = from && to && procById(from.pid).products.find(x => x.to.includes(to.pid));
    return pr ? [{ from: e.from, s: pr.short, to: e.to }] : [];
  });
  state.v = 2;
  state.untidy = true;
  return state;
}

export async function renderFlowsheet(view, titleEl, data) {
  DATA = data;
  titleEl.textContent = 'Flowsheet Builder';
  S = migrate(load('flowsheet', null) || defaultState());
  uidCounter = 1 + S.blocks.reduce((m, b) => Math.max(m, parseInt(b.uid.slice(1)) || 0), 0);
  selected = null;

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
          Tap <b>+ Add unit</b> or load a <b>Preset</b>.<br>
          Then tap any <b>product stream</b><br>
          to choose where it goes, or drag<br>
          its dot onto another unit.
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
    if (confirm('Remove all blocks and connections?')) { S = defaultState(); selected = null; redrawAll(); persist(); }
  };
  els.btnDelete.onclick = deleteSelected;
  view.querySelector('#zoomIn').onclick = () => zoomBy(1.2);
  view.querySelector('#zoomOut').onclick = () => zoomBy(1 / 1.2);
  view.querySelector('#zoomFit').onclick = fitView;

  setupPanZoom();
  redrawAll();
  if (S.untidy) {
    delete S.untidy;
    tidyOverlaps();
    persist();
  }
}

/* ================= rendering ================= */

function redrawAll() {
  els.blockLayer.innerHTML = '';
  for (const b of S.blocks) els.blockLayer.appendChild(makeBlockEl(b));
  drawEdges();
  applyView();
  updateNCI();
  updateSelectionUI();
  els.emptyHint.style.display = S.blocks.length ? 'none' : 'block';
}

function inletsOf(uid) {
  return S.edges.filter(e => e.to === uid).sort((a, z) => {
    const fa = blockByUid(a.from), fz = blockByUid(z.from);
    return fa.y - fz.y || fa.x - fz.x;
  });
}

function makeBlockEl(b) {
  const p = procOf(b);
  const el = document.createElement('div');
  el.className = 'fs-block';
  el.dataset.uid = b.uid;
  el.style.left = b.x + 'px';
  el.style.top = b.y + 'px';

  const ins = inletsOf(b.uid).map(e => {
    const src = procOf(blockByUid(e.from));
    const color = cutOf(streamOf(src.id, e.s).name).color;
    return `<div class="b-in" data-key="${edgeKey(e)}" style="--sc:${color}">
      <span class="nm">${e.s}</span><span class="src">${src.abbr}</span></div>`;
  }).join('');

  const outs = p.products.map(pr => {
    const n = S.edges.filter(e => e.from === b.uid && e.s === pr.short).length;
    const cls = [pr.to.length ? '' : 'final', n ? 'linked' : ''].join(' ');
    return `<div class="b-out ${cls}" data-s="${pr.short}" style="--sc:${cutOf(pr.name).color}">
      ${n > 1 ? `<span class="split">split ${n}</span>` : ''}
      <span class="nm">${pr.short}</span>
      <span class="port out"></span></div>`;
  }).join('');

  el.innerHTML = `
    <div class="b-stripe" style="background:${CAT_COLORS[p.category]}"></div>
    <div class="b-head">
      ${icon(p.id)}
      <div class="b-abbr">${p.abbr} <span class="b-nf">${p.nelson_factor ?? ''}</span></div>
      <div class="b-name">${p.name}</div>
      <div class="b-cap">${b.cap ? fmtCap(b.cap) : 'tap to set capacity'}</div>
    </div>
    ${ins ? `<div class="b-ins">${ins}</div>` : ''}
    <div class="b-outs">${outs}</div>`;
  attachBlockEvents(el, b);
  return el;
}

function fmtCap(c) { return c.toLocaleString('en-US') + ' bpd'; }

const blockEl = uid => els.blockLayer.querySelector(`.fs-block[data-uid="${uid}"]`);

function outPos(b, s) {
  const row = blockEl(b.uid).querySelector(`.b-out[data-s="${s}"]`);
  return { x: b.x + BLOCK_W, y: b.y + row.offsetTop + row.offsetHeight / 2 };
}

function inPos(b, key) {
  const row = blockEl(b.uid).querySelector(`.b-in[data-key="${key}"]`);
  return { x: b.x, y: b.y + row.offsetTop + row.offsetHeight / 2 };
}

function curve(a, z) {
  const dx = Math.max(46, Math.abs(z.x - a.x) * 0.45);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${z.x - dx} ${z.y}, ${z.x} ${z.y}`;
}

function svgPath(attrs) {
  const path = document.createElementNS(SVGNS, 'path');
  for (const [k, v] of Object.entries(attrs)) path.setAttribute(k, v);
  return path;
}

function drawEdges() {
  els.edges.innerHTML = '';
  for (const e of S.edges) {
    const from = blockByUid(e.from), to = blockByUid(e.to);
    const key = edgeKey(e);
    const isSel = selected && selected.type === 'edge' && selected.key === key;
    const color = isSel ? '#111827' : cutOf(streamOf(from.pid, e.s).name).color;
    const d = curve(outPos(from, e.s), inPos(to, key));

    els.edges.appendChild(svgPath({ d, class: 'edge' + (isSel ? ' selected' : ''), stroke: color,
      'marker-end': `url(#${arrowFor(color)})` }));
    const hit = svgPath({ d, class: 'edge-hit' });
    hit.addEventListener('pointerdown', ev => { ev.stopPropagation(); selectEdge(key); });
    els.edges.appendChild(hit);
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

/* ---------- layout ---------- */

const heightOf = b => blockEl(b.uid)?.offsetHeight || 120;

function moveBlock(b) {
  const el = blockEl(b.uid);
  el.style.left = b.x + 'px';
  el.style.top = b.y + 'px';
}

// push blocks down until none sit on top of each other
function tidyOverlaps() {
  const placed = [];
  for (const b of S.blocks.slice().sort((a, z) => a.y - z.y)) {
    let hit;
    while ((hit = placed.find(o => Math.abs(o.x - b.x) < BLOCK_W + 10 &&
        b.y < o.y + heightOf(o) + GAP && o.y < b.y + heightOf(b) + GAP))) {
      b.y = hit.y + heightOf(hit) + GAP;
    }
    placed.push(b);
    moveBlock(b);
  }
  drawEdges();
}

/* ================= connections ================= */

function toggleLink(from, s, to) {
  const i = S.edges.findIndex(e => e.from === from && e.s === s && e.to === to);
  if (i >= 0) S.edges.splice(i, 1);
  else S.edges.push({ from, s, to });
  redrawAll();
  tidyOverlaps();
  persist();
}

function canFeed(fromUid, s, toUid) {
  return fromUid !== toUid && streamOf(blockByUid(fromUid).pid, s).to.includes(blockByUid(toUid).pid);
}

/* ================= selection ================= */

function selectBlock(uid) {
  selected = { type: 'block', key: uid };
  updateSelectionUI();
  drawEdges();
  openBlockSheet(uid);
}

function selectEdge(key) {
  selected = { type: 'edge', key };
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
  els.blockLayer.querySelectorAll('.b-in').forEach(el => {
    el.classList.toggle('selected', !!(selected && selected.type === 'edge' && selected.key === el.dataset.key));
  });
  els.btnDelete.style.display = selected ? '' : 'none';
  els.btnDelete.textContent = selected ? (selected.type === 'edge' ? 'Delete link' : 'Delete unit') : 'Delete';
}

function removeBlock(uid) {
  S.blocks = S.blocks.filter(b => b.uid !== uid);
  S.edges = S.edges.filter(e => e.from !== uid && e.to !== uid);
}

function deleteSelected() {
  if (!selected) return;
  if (selected.type === 'edge') S.edges = S.edges.filter(e => edgeKey(e) !== selected.key);
  else removeBlock(selected.key);
  selected = null;
  redrawAll();
  persist();
}

/* ================= pointer: move, tap, drag-to-connect ================= */

function trackPointer(el, ev, onMove, onEnd) {
  const startX = ev.clientX, startY = ev.clientY;
  let moved = false;
  el.setPointerCapture(ev.pointerId);
  const move = mv => {
    if (!moved && Math.hypot(mv.clientX - startX, mv.clientY - startY) > 6) moved = true;
    if (moved) onMove(mv, mv.clientX - startX, mv.clientY - startY);
  };
  const up = e => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    onEnd(e, moved);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}

// open sheets after the tap's click event has passed, so it cannot hit a sheet button
const later = fn => setTimeout(fn, 40);

function attachBlockEvents(el, b) {
  el.querySelectorAll('.port.out').forEach(port => {
    port.addEventListener('pointerdown', ev => {
      ev.stopPropagation();
      ev.preventDefault();
      startConnect(port, ev, b, port.parentElement.dataset.s);
    });
  });

  el.addEventListener('pointerdown', ev => {
    ev.stopPropagation();
    ev.preventDefault();
    const target = ev.target;
    const origX = b.x, origY = b.y;
    trackPointer(el, ev, (mv, dx, dy) => {
      b.x = Math.max(0, origX + dx / S.view.scale);
      b.y = Math.max(0, origY + dy / S.view.scale);
      moveBlock(b);
      drawEdges();
    }, (e, moved) => {
      if (moved) return persist();
      if (e.type === 'pointercancel') return;
      const out = target.closest('.b-out');
      const inlet = target.closest('.b-in');
      if (out) later(() => openStreamSheet(b.uid, out.dataset.s));
      else if (inlet) selectEdge(inlet.dataset.key);
      else later(() => selectBlock(b.uid));
    });
  });
}

function startConnect(port, ev, b, s) {
  let ghost = null, target = null;
  const canvasPoint = mv => {
    const r = els.canvas.getBoundingClientRect();
    return { x: (mv.clientX - r.left) / S.view.scale, y: (mv.clientY - r.top) / S.view.scale };
  };
  const unmark = () => els.blockLayer.querySelectorAll('.fs-block').forEach(n => n.classList.remove('compat', 'dim', 'over'));

  trackPointer(port, ev, mv => {
    if (!ghost) {
      ghost = svgPath({ class: 'edge ghost', stroke: cutOf(streamOf(b.pid, s).name).color });
      els.edges.appendChild(ghost);
      els.blockLayer.querySelectorAll('.fs-block').forEach(n => {
        if (n.dataset.uid !== b.uid) n.classList.add(canFeed(b.uid, s, n.dataset.uid) ? 'compat' : 'dim');
      });
    }
    ghost.setAttribute('d', curve(outPos(b, s), canvasPoint(mv)));
    const over = document.elementFromPoint(mv.clientX, mv.clientY)?.closest('.fs-block.compat');
    if (over !== target) {
      target?.classList.remove('over');
      over?.classList.add('over');
      target = over;
    }
  }, (e, moved) => {
    if (!moved) return e.type === 'pointerup' && later(() => openStreamSheet(b.uid, s));
    ghost?.remove();
    unmark();
    const to = target?.dataset.uid;
    if (to && !S.edges.some(x => x.from === b.uid && x.s === s && x.to === to)) toggleLink(b.uid, s, to);
  });
}

/* ================= pan & zoom ================= */

const clampScale = s => Math.min(2.2, Math.max(0.25, s));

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
  const ns = clampScale(v.scale * f);
  const k = ns / v.scale;
  v.x = cx - (cx - v.x) * k;
  v.y = cy - (cy - v.y) * k;
  v.scale = ns;
  applyView();
  persist();
}

function fitView() {
  if (!S.blocks.length) { S.view = defaultState().view; applyView(); return; }
  const rect = els.outer.getBoundingClientRect();
  const minX = Math.min(...S.blocks.map(b => b.x)) - 20;
  const minY = Math.min(...S.blocks.map(b => b.y)) - 20;
  const maxX = Math.max(...S.blocks.map(b => b.x + BLOCK_W)) + 20;
  const maxY = Math.max(...S.blocks.map(b => b.y + heightOf(b))) + 20;
  const top = 58; // toolbar
  const scale = clampScale(Math.min(rect.width / (maxX - minX), (rect.height - top) / (maxY - minY)));
  S.view = {
    x: -minX * scale + (rect.width - (maxX - minX) * scale) / 2,
    y: -minY * scale + top + Math.max(0, (rect.height - top - (maxY - minY) * scale) / 2),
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
      const ns = clampScale(pinchStart.scale * dist / pinchStart.dist);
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
    if (p.nelson_factor != null && b.cap) sum += p.nelson_factor * b.cap;
  }
  els.nci.textContent = (sum / cduCap).toFixed(2);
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
  window.addEventListener('hashchange', close, { once: true });
  return { el: d, close };
}

function openStreamSheet(uid, s) {
  const b = blockByUid(uid);
  const p = procOf(b);
  const pr = streamOf(b.pid, s);
  const { el, close } = drawer(`
    <h3><span class="sw" style="background:${cutOf(pr.name).color}"></span>${p.abbr} &middot; ${pr.short}</h3>
    <p class="sheet-sub">${pr.name}${pr.dest ? ` &rarr; ${pr.dest}` : ''}</p>
    <div id="destList"></div>
    <div class="sheet-actions"><button class="btn primary" id="shDone">Done</button></div>`);

  const list = el.querySelector('#destList');
  const render = () => {
    if (!pr.to.length) {
      list.innerHTML = `<p class="sheet-sub">Finished or outgoing stream: it leaves the flowsheet here.</p>`;
      return;
    }
    list.innerHTML = `<div class="dest-k">Send this stream to</div>` + pr.to.map(pid => {
      const tp = procById(pid);
      const onCanvas = S.blocks.filter(x => x.pid === pid && x.uid !== uid);
      const rows = onCanvas.length ? onCanvas : [null];
      return rows.map((t, i) => {
        const on = t && S.edges.some(e => e.from === uid && e.s === s && e.to === t.uid);
        const label = on ? '✓ Connected' : t ? 'Connect' : '+ Add & connect';
        return `<button class="dest-row ${on ? 'on' : ''}" data-pid="${pid}" data-to="${t ? t.uid : ''}">
          ${abbrTile(tp)}
          <span class="dn"><b>${tp.abbr}${onCanvas.length > 1 ? ' #' + (i + 1) : ''}</b><span>${tp.name}</span></span>
          <span class="da">${label}</span></button>`;
      }).join('');
    }).join('');
  };
  render();

  list.addEventListener('click', ev => {
    const row = ev.target.closest('.dest-row');
    if (!row) return;
    const to = row.dataset.to || addBlock(row.dataset.pid, b).uid;
    toggleLink(uid, s, to);
    render();
  });
  el.querySelector('#shDone').onclick = close;
}

function openPalette() {
  let html = `<h3>Add a process unit</h3>`;
  for (const cat of DATA.categories) {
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

// new unit goes to the right of `source`, or to the middle of the screen
function addBlock(pid, source) {
  const rect = els.outer.getBoundingClientRect();
  const v = S.view;
  const x = source ? source.x + COL_W : (rect.width / 2 - v.x) / v.scale - BLOCK_W / 2;
  const y = source ? source.y : (rect.height / 4 - v.y) / v.scale;
  const b = { uid: newUid(), pid, x: Math.max(0, x), y: Math.max(0, y), cap: procById(pid).default_capacity || 0 };
  S.blocks.push(b);
  redrawAll();
  // the newcomer yields to units already placed
  const others = S.blocks.filter(o => o !== b);
  let hit;
  while ((hit = others.find(o => Math.abs(o.x - b.x) < BLOCK_W + 10 &&
      b.y < o.y + heightOf(o) + GAP && o.y < b.y + heightOf(b) + GAP))) {
    b.y = hit.y + heightOf(hit) + GAP;
  }
  moveBlock(b);
  persist();
  return b;
}

function openBlockSheet(uid) {
  const b = blockByUid(uid);
  if (!b) return;
  const p = procOf(b);
  const h = p.hydrogen && p.hydrogen.role !== 'none'
    ? `${p.hydrogen.role === 'consumer' ? 'consumes' : 'produces'} ${p.hydrogen.value || ''} ${p.hydrogen.unit || ''}`
    : 'none';

  const inlets = inletsOf(uid).map(e => {
    const src = procOf(blockByUid(e.from));
    return `<div class="sheet-kv"><span class="k"><span class="sw" style="background:${cutOf(streamOf(src.id, e.s).name).color}"></span>${e.s}</span><span class="v">from ${src.abbr}</span></div>`;
  }).join('') || `<p class="sheet-sub">No inlet connected. Typical feed: ${p.feed.typical[0]}.</p>`;

  const outlets = p.products.map(pr => {
    const to = S.edges.filter(e => e.from === uid && e.s === pr.short).map(e => procOf(blockByUid(e.to)).abbr);
    const where = to.length ? '→ ' + to.join(' + ') : pr.to.length ? 'choose ›' : 'product';
    return `<button class="sheet-kv stream" data-s="${pr.short}"><span class="k"><span class="sw" style="background:${cutOf(pr.name).color}"></span>${pr.short}</span><span class="v">${where}</span></button>`;
  }).join('');

  const { el, close } = drawer(`
    <h3>${p.abbr} — ${p.name}</h3>
    <label style="font-size:12px;color:var(--text-dim);display:block">Unit capacity (bpd)
      <input class="cap-input" id="capInput" type="number" inputmode="numeric" min="0" step="1000" value="${b.cap || ''}" placeholder="e.g. 100000">
    </label>
    <div class="dest-k">Inlet streams</div>${inlets}
    <div class="dest-k">Outlet streams</div>${outlets}
    <div class="dest-k">Unit data</div>
    <div class="sheet-kv"><span class="k">Nelson factor</span><span class="v">${p.nelson_factor ?? 'not counted'}</span></div>
    <div class="sheet-kv"><span class="k">Hydrogen</span><span class="v">${h}</span></div>
    <div class="sheet-kv"><span class="k">Investment</span><span class="v">${p.economics ? p.economics.capex.value + ' ' + p.economics.capex.unit : '–'}</span></div>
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
  el.querySelectorAll('.stream').forEach(row => {
    row.onclick = () => { commit(); close(); clearSelection(); openStreamSheet(uid, row.dataset.s); };
  });
  el.querySelector('#shDone').onclick = () => { commit(); close(); clearSelection(); };
  el.querySelector('#shDelete').onclick = () => {
    close();
    removeBlock(uid);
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
        <span style="color:var(--text-dim);font-weight:400">+ coker, hydrocracker (VGO split FCC / HCU), H&#8322; plant, SRU. NCI &asymp; 9&ndash;13</span></div></div>
    </div>`);
  el.addEventListener('click', e => {
    const item = e.target.closest('.pal-item');
    if (!item) return;
    loadPreset(item.dataset.preset);
    close();
  });
}

// cols: units stacked per column as [process, capacity]; edges as [from, stream, to]
function loadPreset(name) {
  const P = PRESETS[name];
  if (!P) return;
  S = defaultState();
  selected = null;
  const uid = {};
  P.cols.forEach((col, c) => col.forEach(([pid, cap], r) => {
    uid[pid] = newUid();
    S.blocks.push({ uid: uid[pid], pid, x: 20 + c * COL_W, y: 20 + r, cap });
  }));
  for (const [f, s, t] of P.edges) S.edges.push({ from: uid[f], s, to: uid[t] });
  redrawAll();

  // stack each column now that block heights are known
  P.cols.forEach(col => {
    let y = 20;
    for (const [pid] of col) {
      const b = blockByUid(uid[pid]);
      b.y = y;
      moveBlock(b);
      y += heightOf(b) + GAP * 2;
    }
  });
  drawEdges();
  fitView();
  // on a phone the whole plant is unreadable: start at the crude unit instead
  if (S.view.scale < 0.6) {
    const cdu = blockByUid(uid.cdu);
    const scale = 0.68;
    S.view = { x: 14 - cdu.x * scale, y: 64 - cdu.y * scale, scale };
    applyView();
  }
  persist();
}

const PRESETS = {
  hydroskimming: {
    cols: [
      [['desalter', 100000]],
      [['cdu', 100000]],
      [['nht', 22000], ['khds', 15000], ['dhds', 25000]],
      [['ref', 20000]],
    ],
    edges: [
      ['desalter', 'Desalted crude', 'cdu'],
      ['cdu', 'Light naphtha', 'nht'], ['cdu', 'Heavy naphtha', 'nht'],
      ['cdu', 'Kerosene', 'khds'], ['cdu', 'Distillate / AGO', 'dhds'],
      ['nht', 'HT heavy naph.', 'ref'],
      ['ref', 'H2 (net gas)', 'nht'], ['ref', 'H2 (net gas)', 'khds'], ['ref', 'H2 (net gas)', 'dhds'],
    ],
  },
  cracking: {
    cols: [
      [['desalter', 100000]],
      [['cdu', 100000]],
      [['nht', 22000], ['dhds', 30000], ['vdu', 45000]],
      [['ref', 20000], ['isom', 8000], ['fcc', 32000]],
      [['alky', 7000]],
    ],
    edges: [
      ['desalter', 'Desalted crude', 'cdu'],
      ['cdu', 'Light naphtha', 'nht'], ['cdu', 'Heavy naphtha', 'nht'],
      ['cdu', 'Distillate / AGO', 'dhds'], ['cdu', 'Atm. residue', 'vdu'],
      ['nht', 'HT heavy naph.', 'ref'], ['nht', 'HT light naph.', 'isom'],
      ['vdu', 'Light VGO', 'fcc'], ['vdu', 'Heavy VGO', 'fcc'],
      ['fcc', 'C3/C4 olefins', 'alky'], ['fcc', 'LCO', 'dhds'], ['isom', 'Isobutane', 'alky'],
      ['ref', 'H2 (net gas)', 'nht'], ['ref', 'H2 (net gas)', 'dhds'],
    ],
  },
  coking: {
    cols: [
      [['desalter', 200000]],
      [['cdu', 200000], ['h2', 0]],
      [['nht', 45000], ['dhds', 60000], ['vdu', 95000], ['coker', 40000]],
      [['ref', 40000], ['isom', 15000], ['fcc', 55000], ['hcu', 35000]],
      [['alky', 12000], ['amine', 0]],
      [['sru', 0]],
    ],
    edges: [
      ['desalter', 'Desalted crude', 'cdu'],
      ['cdu', 'Light naphtha', 'nht'], ['cdu', 'Heavy naphtha', 'nht'],
      ['cdu', 'Distillate / AGO', 'dhds'], ['cdu', 'Atm. residue', 'vdu'],
      ['vdu', 'Light VGO', 'fcc'], ['vdu', 'Heavy VGO', 'hcu'], ['vdu', 'Vacuum residue', 'coker'],
      ['nht', 'HT heavy naph.', 'ref'], ['nht', 'HT light naph.', 'isom'],
      ['coker', 'Coker naphtha', 'nht'], ['coker', 'Coker distillate', 'dhds'], ['coker', 'Coker gas oil', 'fcc'],
      ['fcc', 'C3/C4 olefins', 'alky'], ['fcc', 'LCO', 'dhds'], ['fcc', 'Decant oil', 'coker'],
      ['hcu', 'HC heavy naph.', 'ref'], ['hcu', 'HC light naph.', 'isom'],
      ['isom', 'Isobutane', 'alky'],
      ['h2', 'Makeup H2', 'hcu'], ['ref', 'H2 (net gas)', 'nht'], ['ref', 'H2 (net gas)', 'dhds'],
      ['nht', 'Sour off-gas', 'amine'], ['dhds', 'Sour off-gas', 'amine'], ['amine', 'Acid gas', 'sru'],
    ],
  },
};
