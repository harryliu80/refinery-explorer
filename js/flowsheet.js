// Flowsheet builder: every product is its own outlet, connected stream by stream
import { CAT_COLORS, abbrTile } from './app.js';
import { save, load } from './store.js';
import { cutOf } from './cuts.js';
import { icon } from './schematic.js';
import { balance, edgeKey, isH2Stream, yieldOf, h2UseOf, addLink, removeLink, setShare } from './balance.js';
import { PRESETS } from './presets.js';
import { activeCrude, openCrudeSheet } from './crude.js';
import { summarize, reportHtml } from './report.js';
import { qualityList, feedWarnings } from './quality.js';
import { STREAMS } from './streams.js';
import { unitEnergy } from './energy.js';
import { listCases, snapshot, keepCase, dropCase, restoreSettings, fileText, readCaseFile } from './cases.js';

const BLOCK_W = 226;
const GAP = 22;
const COL_W = 330;
const GAS_UNITS = ['gasplant', 'amine', 'sru', 'h2'];   // no bpd basis
const ASSAY_UNITS = ['cdu', 'vdu', 'coker', 'ref'];     // yields follow the crude
const SVGNS = 'http://www.w3.org/2000/svg';

let S = null;          // {v:2, blocks:[{uid,pid,x,y,cap}], edges:[{from,s,to}], view:{x,y,scale}}
let SULFUR = 0;          // t/d sulfur removed, for the amine and sulfur units
let DATA = null;
let BAL = null;        // stream balance of the current flowsheet
let CRUDE = null;      // imported assay in use, or null for the default yields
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
const chips = (q, pool) => `<div class="q-chips">${qualityList(q, pool).map(([k, v]) => `<span><i>${k}</i>${v}</span>`).join('')}</div>`;
const warningsOf = b => feedWarnings(b.pid, BAL.quality?.feed[b.uid]);

const num = v => v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v >= 10 || v === 0 ? String(Math.round(v)) : v.toFixed(1);
const fmtFlow = f => !f ? '–' : f.u === 'bpd' ? num(f.v) : `${num(f.v)} ${f.u === 't/d' ? 't/d' : 'MMscf'}`;
const fmtFlowLong = f => !f ? 'not estimated' : `${f.v >= 100 ? Math.round(f.v).toLocaleString('en-US') : num(f.v)} ${f.u}`;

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

function fillShares(state) {
  for (const b of state.blocks) {
    if (typeof b.y === 'number' && Number.isFinite(b.y)) continue;
    if (b.y && typeof b.y === 'object') b.yo = b.y;
    b.y = 20;
  }
  for (const e of state.edges) {
    if (e.share == null) e.share = Math.round(1000 / state.edges.filter(x => x.from === e.from && x.s === e.s).length) / 10;
  }
  return state;
}

let following = false;
function followOtherTabs(view, titleEl, data) {
  if (following) return;
  following = true;
  window.addEventListener('storage', ev => {
    if (ev.key === 'refinery-explorer:flowsheet' && location.hash.startsWith('#/flowsheet')) renderFlowsheet(view, titleEl, data);
  });
}

export async function renderFlowsheet(view, titleEl, data) {
  DATA = data;
  titleEl.textContent = 'Flowsheet Builder';
  S = fillShares(migrate(load('flowsheet', null) || defaultState()));
  uidCounter = 1 + S.blocks.reduce((m, b) => Math.max(m, parseInt(b.uid.slice(1)) || 0), 0);
  selected = null;

  view.innerHTML = `
    <div class="fs-layout">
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
          Click <b>+ Add unit</b> or load a <b>Preset</b>.<br>
          Then click any <b>product stream</b><br>
          to choose where it goes, or drag<br>
          its dot onto another unit.
        </div>
      </div>
      <div class="fs-toolbar">
        <button class="btn primary" id="btnAdd">+ Add unit</button>
        <button class="btn" id="btnPresets">Presets</button>
        <button class="btn" id="btnCrude">Crude</button>
        <button class="btn" id="btnCases">Save / load</button>
        <button class="btn danger" id="btnDelete" style="display:none">Delete</button>
        <button class="btn danger" id="btnClear">Clear</button>
        <button class="btn" id="btnSide">Hide results</button>
      </div>
      <div class="fs-nci">
        <div class="k">Nelson Complexity Index</div>
        <div class="v" id="nciValue">–</div>
        <div class="hint" id="nciHint"></div>
        <div class="h2bal" id="h2Bal"></div>
        <button class="btn size" id="btnSize" style="display:none">Size units to feed</button>
      </div>
      <div class="fs-zoom">
        <button class="btn" id="zoomIn">+</button>
        <button class="btn" id="zoomOut">&minus;</button>
        <button class="btn" id="zoomFit" style="font-size:12px">Fit</button>
      </div>
      <div class="fs-help">Drag or scroll to move &middot; &#8984;/Ctrl + scroll to zoom</div>
    </div>
    <aside class="fs-side" id="fsSide">
      <div class="fs-tabs">
        <button data-tab="rep-quality">Quality</button>
        <button data-tab="rep-blend">Blending</button>
        <button data-tab="rep-h2">H&#8322; balance</button>
        <button data-tab="rep-mass">Mass balance</button>
        <button data-tab="rep-energy">Energy</button>
      </div>
      <div class="fs-reports" id="fsReports"></div>
    </aside>
    </div>`;

  els = {
    outer: view.querySelector('#fsOuter'),
    canvas: view.querySelector('#fsCanvas'),
    edges: view.querySelector('#edgeGroup'),
    defs: view.querySelector('#edgeDefs'),
    blockLayer: view.querySelector('#blockLayer'),
    nci: view.querySelector('#nciValue'),
    nciHint: view.querySelector('#nciHint'),
    h2Bal: view.querySelector('#h2Bal'),
    btnSize: view.querySelector('#btnSize'),
    btnDelete: view.querySelector('#btnDelete'),
    emptyHint: view.querySelector('#emptyHint'),
    btnCrude: view.querySelector('#btnCrude'),
    reports: view.querySelector('#fsReports'),
  };

  view.querySelector('#btnAdd').onclick = openPalette;
  view.querySelector('#btnPresets').onclick = openPresets;
  view.querySelector('#btnCases').onclick = openCases;
  els.btnCrude.onclick = () => openCrudeSheet(drawer, {
    onChange: redrawAll,
    hasOverrides: () => S.blocks.some(b => ASSAY_UNITS.includes(b.pid) && b.yo && Object.keys(b.yo).length),
    resetOverrides: () => {
      for (const b of S.blocks) if (ASSAY_UNITS.includes(b.pid)) delete b.yo;
      redrawAll();
      persist();
    },
  });
  view.querySelectorAll('[data-tab]').forEach(btn => {
    btn.onclick = () => { save('tab', btn.dataset.tab); showTab(); };
  });
  const side = view.querySelector('#fsSide');
  const btnSide = view.querySelector('#btnSide');
  const setSide = closed => {
    side.classList.toggle('closed', closed);
    btnSide.textContent = closed ? 'Show results' : 'Hide results';
  };
  setSide(load('sideClosed', false));
  btnSide.onclick = () => {
    const closed = !side.classList.contains('closed');
    save('sideClosed', closed);
    setSide(closed);
    fitView();
  };
  els.reports.addEventListener('change', ev => {
    const key = ev.target.dataset.key;
    if (!key) return;
    save('pools', { ...load('pools', {}), [key]: ev.target.value });
    updateReports();
  });
  view.querySelector('#btnClear').onclick = () => {
    if (!S.blocks.length) return;
    if (confirm('Remove all blocks and connections?')) { S = defaultState(); selected = null; redrawAll(); persist(); }
  };
  els.btnDelete.onclick = deleteSelected;
  els.btnSize.onclick = sizeToFeed;
  view.querySelector('#zoomIn').onclick = () => zoomBy(1.2);
  view.querySelector('#zoomOut').onclick = () => zoomBy(1 / 1.2);
  view.querySelector('#zoomFit').onclick = fitView;

  window.scrollTo(0, 0);
  followOtherTabs(view, titleEl, data);
  setupPanZoom();
  redrawAll();
  if (S.untidy) {
    delete S.untidy;
    tidyOverlaps();
    persist();
  }
  if (load('layout') !== 2) {
    save('layout', 2);
    fitView();
  }
}

/* ================= rendering ================= */

function redrawAll() {
  CRUDE = activeCrude();
  BAL = balance(S.blocks, S.edges, procById, CRUDE);
  els.blockLayer.innerHTML = '';
  for (const b of S.blocks) els.blockLayer.appendChild(makeBlockEl(b));
  drawEdges();
  applyView();
  updateNCI();
  updateBalancePanel();
  updateReports();
  updateSelectionUI();
  els.emptyHint.style.display = S.blocks.length ? 'none' : 'block';
  els.btnCrude.textContent = 'Crude: ' + (!CRUDE ? 'generic' : CRUDE.name.length > 12 ? CRUDE.name.slice(0, 11) + '…' : CRUDE.name);
}

function updateReports() {
  const summary = summarize({ blocks: S.blocks, edges: S.edges, procById, bal: BAL, crude: CRUDE, pools: load('pools', {}) });
  summary.assaySg = !!CRUDE?.sg;
  summary.libraryCrude = !!CRUDE?.library;
  SULFUR = summary.sulfur?.removed || 0;
  els.reports.innerHTML = reportHtml(summary);
  showTab();
}

// one report at a time in the side panel
function showTab() {
  const tab = load('tab', 'rep-quality');
  els.reports.querySelectorAll('.report').forEach(n => n.classList.toggle('on', n.id === tab));
  document.querySelectorAll('.fs-tabs [data-tab]').forEach(n => n.classList.toggle('on', n.dataset.tab === tab));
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
    const pr = streamOf(src.id, e.s);
    const cut = !isH2Stream(pr) && e.share < 100 ? ` ${e.share}%` : '';
    return `<div class="b-in" data-key="${edgeKey(e)}" style="--sc:${cutOf(pr.name).color}">
      <span class="nm">${e.s}</span><span class="src">${src.abbr}${cut}</span>
      <span class="fl">${fmtFlow(BAL.edgeFlow[edgeKey(e)])}</span></div>`;
  }).join('') + (p.energy?.ng_feed ? `<div class="b-in ext" style="--sc:#8a94a3">
      <span class="nm">Natural gas</span><span class="src">feed</span>
      <span class="fl">${fmtFlow({ v: ngFeed(b), u: 'MMscf/d' })}</span></div>` : '');

  const outs = p.products.map(pr => {
    const n = S.edges.filter(e => e.from === b.uid && e.s === pr.short).length;
    const cls = [pr.to.length ? '' : 'final', n ? 'linked' : ''].join(' ');
    return `<div class="b-out ${cls}" data-s="${pr.short}" style="--sc:${cutOf(pr.name).color}">
      ${n > 1 ? `<span class="split">split ${n}</span>` : ''}
      <span class="nm">${pr.short}</span>
      <span class="fl">${fmtFlow(BAL.flows[`${b.uid}|${pr.short}`])}</span>
      <span class="port out"></span></div>`;
  }).join('');

  el.innerHTML = `
    <div class="b-stripe" style="background:${CAT_COLORS[p.category]}"></div>
    <div class="b-head">
      ${icon(p.id)}
      <div class="b-abbr">${p.abbr} <span class="b-nf">${p.nelson_factor ?? ''}</span></div>
      <div class="b-name">${p.name}</div>
      <div class="b-cap ${overloaded(b) ? 'over' : ''}">${capLine(b)}</div>
      ${BAL.h2.demand[b.uid] ? `<div class="b-h2">H&#8322; use ${num(BAL.h2.demand[b.uid])} MMscf/d</div>` : ''}
      ${warningsOf(b).length ? '<div class="b-warn">&#9888; feed over guide limits</div>' : ''}
    </div>
    ${ins ? `<div class="b-ins">${ins}</div>` : ''}
    <div class="b-outs">${outs}</div>`;
  attachBlockEvents(el, b);
  return el;
}

const ngFeed = b => (BAL.flows[`${b.uid}|Makeup H2`]?.v || 0) * (procOf(b).energy?.ng_feed || 0);

function fmtCap(c) { return c.toLocaleString('en-US') + ' bpd'; }

const sizable = b => BAL.fed.has(b.uid) && !GAS_UNITS.includes(b.pid) && BAL.feed[b.uid] > 0;
const overloaded = b => sizable(b) && BAL.feed[b.uid] > (b.cap || 0) * 1.02;

function capLine(b) {
  if (b.pid === 'h2') return `makes ${num(BAL.h2.plant && BAL.flows[`${b.uid}|Makeup H2`]?.v || 0)} MMscf/d`;
  if (GAS_UNITS.includes(b.pid)) return 'gas / sulfur service';
  if (!b.cap && !sizable(b)) return 'click to set capacity';
  return sizable(b) ? `feed ${num(BAL.feed[b.uid])} · cap ${num(b.cap || 0)} bpd` : fmtCap(b.cap);
}

function sizeToFeed() {
  for (const b of S.blocks) if (sizable(b)) b.cap = Math.max(500, Math.ceil(BAL.feed[b.uid] / 500 - 0.02) * 500);
  redrawAll();
  persist();
}

function updateBalancePanel() {
  const h = BAL.h2;
  els.h2Bal.innerHTML = !h.total ? '' : `<b>H&#8322;</b> need ${num(h.total)} · reformer ${num(h.reformerUsed)} · plant ${num(h.plant)} MMscf/d`
    + (h.short ? `<span class="short">${num(h.short)} not supplied</span>` : '');
  const off = S.blocks.some(b => sizable(b) && Math.abs(BAL.feed[b.uid] - (b.cap || 0)) > BAL.feed[b.uid] * 0.02 + 500);
  els.btnSize.style.display = off ? '' : 'none';
}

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
  const liquid = Object.values(BAL.edgeFlow).filter(f => f?.u === 'bpd').map(f => f.v);
  const max = Math.max(1, ...liquid);
  for (const e of S.edges) {
    const from = blockByUid(e.from), to = blockByUid(e.to);
    const key = edgeKey(e);
    const isSel = selected && selected.type === 'edge' && selected.key === key;
    const color = isSel ? '#111827' : cutOf(streamOf(from.pid, e.s).name).color;
    const d = curve(outPos(from, e.s), inPos(to, key));
    const flow = BAL.edgeFlow[key];
    const width = flow?.u === 'bpd' ? 1.4 + 6.6 * Math.sqrt(flow.v / max) : 2;

    els.edges.appendChild(svgPath({ d, class: 'edge' + (isSel ? ' selected' : ''), stroke: color,
      'marker-end': `url(#${arrowFor(color)})`, style: `stroke-width:${width.toFixed(1)}` }));
    const hit = svgPath({ d, class: 'edge-hit' });
    hit.addEventListener('pointerdown', ev => { ev.stopPropagation(); selectEdge(key); });
    els.edges.appendChild(hit);
  }
}

function arrowFor(color) {
  const id = 'arrow-' + color.slice(1);
  if (!els.defs.querySelector('#' + id)) {
    els.defs.insertAdjacentHTML('beforeend', `
      <marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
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
  const found = S.edges.find(e => e.from === from && e.s === s && e.to === to);
  if (found) removeLink(S.edges, found);
  else addLink(S.edges, from, s, to);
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
  for (const e of S.edges.filter(x => x.to === uid)) removeLink(S.edges, e);
  S.edges = S.edges.filter(e => e.from !== uid);
}

function deleteSelected() {
  if (!selected) return;
  if (selected.type === 'edge') {
    const e = S.edges.find(x => edgeKey(x) === selected.key);
    if (e) removeLink(S.edges, e);
  } else removeBlock(selected.key);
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
      else if (inlet?.dataset.key) selectEdge(inlet.dataset.key);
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

  // scrolling moves the drawing; with Ctrl or Cmd (or a trackpad pinch) it zooms at the cursor
  outer.addEventListener('wheel', ev => {
    ev.preventDefault();
    const rect = outer.getBoundingClientRect();
    const unit = ev.deltaMode === 1 ? 16 : 1;
    if (ev.ctrlKey || ev.metaKey) {
      zoomAt(ev.clientX - rect.left, ev.clientY - rect.top, Math.exp(-Math.max(-50, Math.min(50, ev.deltaY * unit)) / 200));
    } else {
      S.view.x -= ev.deltaX * unit;
      S.view.y -= ev.deltaY * unit;
      applyView();
      persist();
    }
  }, { passive: false });
}

// Delete or Backspace removes the selected link or unit
window.addEventListener('keydown', ev => {
  if (!['Delete', 'Backspace'].includes(ev.key) || !selected || !location.hash.startsWith('#/flowsheet')) return;
  if (ev.target.closest?.('input, select, textarea') || document.querySelector('.drawer')) return;
  ev.preventDefault();
  deleteSelected();
});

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
  d.innerHTML = `<button class="drawer-x" aria-label="Close">&times;</button>` + html;
  const onKey = ev => { if (ev.key === 'Escape') close(); };
  const close = () => { scrim.remove(); d.remove(); window.removeEventListener('keydown', onKey); };
  scrim.addEventListener('pointerdown', close);
  d.querySelector('.drawer-x').onclick = close;
  window.addEventListener('keydown', onKey);
  document.body.appendChild(scrim);
  document.body.appendChild(d);
  window.addEventListener('hashchange', close, { once: true });
  return { el: d, close };
}

function yieldField(b, p, pr) {
  if (pr.unit == null) return `<p class="sheet-sub">Quantity not estimated for this stream (depends on composition or sulfur content).</p>`;
  if (b.pid === 'h2') return `<p class="sheet-sub">The plant makes whatever the reformer gas does not cover.</p>`;
  const basis = { vol: 'vol% of', gas: 'scf per bbl of', h2: 'scf per bbl of', wt: 'wt% of' }[pr.unit];
  const fromQuality = BAL.dyn?.[b.uid]?.[pr.short];
  const fromAssay = CRUDE?.[b.pid]?.[pr.short];
  const def = fromQuality ?? fromAssay ?? pr.yield;
  const origin = fromQuality != null
    ? (b.pid === 'coker' ? 'from the feed carbon residue (book Eq. 25.1)' : 'from the feed N+2A (book Figs 31.9–31.12)')
    : fromAssay != null ? 'from the crude assay' : pr.book ? 'from the book' : 'a typical estimate, adjust to your crude or case';
  return `<label class="fld">Yield &mdash; ${basis} ${p.abbr} feed
      <input class="cap-input" id="yInput" type="number" inputmode="decimal" min="0" step="0.1" value="${yieldOf(b, pr, CRUDE, BAL.dyn) ?? ''}" placeholder="${def ?? ''}"></label>
    <p class="sheet-sub">Default ${def}: ${origin}. Clear the box to restore it.</p>`;
}

function openStreamSheet(uid, s) {
  const b = blockByUid(uid);
  const p = procOf(b);
  const pr = streamOf(b.pid, s);
  const h2 = isH2Stream(pr);
  const { el, close } = drawer(`
    <h3><span class="sw" style="background:${cutOf(pr.name).color}"></span>${p.abbr} &middot; ${pr.short}</h3>
    <p class="sheet-sub">${pr.name}${pr.dest ? ` &rarr; ${pr.dest}` : ''}</p>
    <div class="flow-total">Flow <b id="shFlow"></b></div>
    <div id="shQual"></div>
    ${yieldField(b, p, pr)}
    <div id="destList"></div>
    <div class="sheet-actions"><button class="btn primary" id="shDone">Done</button></div>`);

  const list = el.querySelector('#destList');
  const linkTo = to => S.edges.find(e => e.from === uid && e.s === s && e.to === to);

  // values only, so typing in a box never loses focus
  const update = () => {
    el.querySelector('#shFlow').textContent = fmtFlowLong(BAL.flows[`${uid}|${s}`]);
    el.querySelector('#shQual').innerHTML = !CRUDE ? '<p class="sheet-sub">Choose a crude (Crude button) to see stream qualities.</p>'
      : chips(BAL.quality?.stream[`${uid}|${s}`], STREAMS[`${b.pid}|${s}`]?.[0]);
    list.querySelectorAll('.dest-row.on').forEach(row => {
      const e = linkTo(row.dataset.to);
      const input = row.querySelector('.share-in');
      if (input && input !== document.activeElement) input.value = e.share;
      row.querySelector('.dflow').textContent = fmtFlowLong(BAL.edgeFlow[edgeKey(e)]);
    });
    const rest = el.querySelector('#rest');
    if (rest) {
      const left = Math.round((100 - S.edges.filter(e => e.from === uid && e.s === s).reduce((t, e) => t + e.share, 0)) * 10) / 10;
      const flow = BAL.flows[`${uid}|${s}`];
      rest.textContent = left > 0.2 ? `Not routed: ${left}%${flow ? ' · ' + fmtFlowLong({ v: flow.v * left / 100, u: flow.u }) : ''} leaves as product` : '';
    }
  };

  const render = () => {
    if (!pr.to.length) {
      list.innerHTML = `<p class="sheet-sub">Finished or outgoing stream: it leaves the flowsheet here.</p>`;
      return update();
    }
    list.innerHTML = `<div class="dest-k">Send this stream to${h2 ? '' : ' &middot; split %'}</div>` + pr.to.map(pid => {
      const tp = procById(pid);
      const onCanvas = S.blocks.filter(x => x.pid === pid && x.uid !== uid);
      const rows = onCanvas.length ? onCanvas : [null];
      return rows.map((t, i) => {
        const on = t && linkTo(t.uid);
        const label = on ? '✓ On' : t ? 'Connect' : '+ Add';
        return `<div class="dest-row ${on ? 'on' : ''}" data-pid="${pid}" data-to="${t ? t.uid : ''}">
          ${abbrTile(tp)}
          <span class="dn"><b>${tp.abbr}${onCanvas.length > 1 ? ' #' + (i + 1) : ''}</b><span>${on ? '<span class="dflow"></span>' : tp.name}</span></span>
          ${on && !h2 ? `<label class="share"><input class="share-in" type="number" inputmode="decimal" min="0" max="100" step="5" aria-label="Split percent to ${tp.abbr}">%</label>` : ''}
          <button class="da">${label}</button></div>`;
      }).join('');
    }).join('') + (h2 ? '' : `<p class="sheet-sub" id="rest"></p>`);
    update();
  };
  render();

  const apply = () => { redrawAll(); tidyOverlaps(); persist(); update(); };

  list.addEventListener('click', ev => {
    const btn = ev.target.closest('.da');
    if (!btn) return;
    const row = btn.closest('.dest-row');
    const to = row.dataset.to || addBlock(row.dataset.pid, b).uid;
    toggleLink(uid, s, to);
    render();
  });
  list.addEventListener('input', ev => {
    if (!ev.target.classList.contains('share-in') || ev.target.value === '') return;
    setShare(S.edges, linkTo(ev.target.closest('.dest-row').dataset.to), parseFloat(ev.target.value) || 0);
    apply();
  });
  // show the clamped value once the box is left
  list.addEventListener('focusout', () => setTimeout(update, 0));
  el.querySelector('#yInput')?.addEventListener('input', ev => {
    const v = parseFloat(ev.target.value);
    b.yo = b.yo || {};
    if (Number.isFinite(v) && v >= 0) b.yo[s] = v;
    else delete b.yo[s];
    apply();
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
    return `<div class="sheet-kv"><span class="k"><span class="sw" style="background:${cutOf(streamOf(src.id, e.s).name).color}"></span>${e.s}</span><span class="v">from ${src.abbr} &middot; ${fmtFlowLong(BAL.edgeFlow[edgeKey(e)])}</span></div>`;
  }).join('') + (ngFeed(b) > 0 ? `<div class="sheet-kv"><span class="k"><span class="sw" style="background:#8a94a3"></span>Natural gas</span><span class="v">feed &middot; ${fmtFlowLong({ v: ngFeed(b), u: 'MMscf/d' })}</span></div>` : '')
    || `<p class="sheet-sub">No inlet connected. Typical feed: ${p.feed.typical[0]}.</p>`;
  const used = unitEnergy(b, p, BAL, SULFUR);
  const perDay = v => Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1);
  const energy = [['Fuel', used.fuel + used.coke, 'MMBtu/d'], ['Power', used.power / 1000, 'MWh/d'], ['Steam', used.steam / 1000, 'klb/d']]
    .filter(([, v]) => Math.abs(v) >= 0.05)
    .map(([k, v, u]) => `<div class="sheet-kv"><span class="k">${k}</span><span class="v">${perDay(v)} ${u}</span></div>`).join('');

  const outlets = p.products.map(pr => {
    const to = S.edges.filter(e => e.from === uid && e.s === pr.short).map(e => procOf(blockByUid(e.to)).abbr);
    const where = fmtFlowLong(BAL.flows[`${uid}|${pr.short}`]) + (to.length ? ' → ' + to.join(' + ') : pr.to.length ? ' ›' : '');
    return `<button class="sheet-kv stream" data-s="${pr.short}"><span class="k"><span class="sw" style="background:${cutOf(pr.name).color}"></span>${pr.short}</span><span class="v">${where}</span></button>`;
  }).join('');

  const { el, close } = drawer(`
    <h3>${p.abbr} — ${p.name}</h3>
    <label style="font-size:12px;color:var(--text-dim);display:block">Unit capacity (bpd)
      <input class="cap-input" id="capInput" type="number" inputmode="numeric" min="0" step="1000" value="${b.cap || ''}" placeholder="e.g. 100000">
    </label>
    ${sizable(b) ? `<p class="sheet-sub">Streams deliver ${Math.round(BAL.feed[uid]).toLocaleString('en-US')} bpd (${b.cap ? Math.round(BAL.feed[uid] / b.cap * 100) + '% of capacity' : 'no capacity set'}).</p>` : ''}
    ${BAL.quality?.feed[uid] ? `<div class="dest-k">Feed quality</div>${chips(BAL.quality.feed[uid])}` : ''}
    ${warningsOf(b).map(w => `<p class="sheet-sub bad">&#9888; ${w}</p>`).join('')}
    ${p.h2_use ? `<label class="fld">Hydrogen consumption, scf per bbl of feed (${p.h2_use_book ? 'book' : 'typical estimate'}: ${p.h2_use})
      <input class="cap-input" id="h2Input" type="number" inputmode="numeric" min="0" step="50" value="${h2UseOf(b, p)}"></label>` : ''}
    <div class="dest-k">Inlet streams</div>${inlets}
    <div class="dest-k">Outlet streams</div>${outlets}
    ${energy ? `<div class="dest-k">Energy use${used.assumed ? ' (assumed factors)' : ''}</div>${energy}` : ''}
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
    const h2v = parseFloat(el.querySelector('#h2Input')?.value);
    if (Number.isFinite(h2v) && h2v >= 0 && h2v !== p.h2_use) b.h2use = h2v;
    else delete b.h2use;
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

/* ================= saved cases ================= */

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function currentCase(name) {
  return snapshot(name, S, {
    units: S.blocks.length,
    nci: els.nci.textContent,
    crude: CRUDE ? CRUDE.name : 'generic',
  });
}

function download(name, cases) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([fileText(cases)], { type: 'application/json' }));
  a.download = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.refinery.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function openCases() {
  const { el, close } = drawer(`
    <h3>Save or load a case</h3>
    <p class="sheet-sub">A case holds the units, capacities, links, splits, typed values, product pools and the crude.
      Cases saved here stay in this browser only. Save to a file to keep a copy that survives clearing the browser
      or to move it to another computer; the file includes the chosen crude's assay data.</p>
    <label class="fld">Case name<input class="cap-input" id="caseName" maxlength="60" autocomplete="off"></label>
    <div class="sheet-actions">
      <button class="btn primary" id="caseSave">Save case</button>
      <button class="btn" id="caseSaveFile">Save to file</button>
    </div>
    <p class="sheet-sub" id="caseMsg" role="status"></p>
    <div class="dest-k">Saved cases</div>
    <div id="caseList"></div>
    <label class="btn file-btn">Open a case file<input type="file" id="caseFile" accept=".json,application/json"></label>
    <div class="sheet-actions"><button class="btn primary" id="caseDone">Done</button></div>`);

  const $ = s => el.querySelector(s);
  const nameIn = $('#caseName');
  const msg = (t, bad) => { $('#caseMsg').textContent = t; $('#caseMsg').classList.toggle('bad', !!bad); };
  const typed = () => nameIn.value.trim().replace(/[<>"]/g, '') || 'Case ' + (listCases().length + 1);
  const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }); };

  const render = () => {
    const list = listCases();
    $('#caseList').innerHTML = list.length ? list.map((c, i) => `
      <div class="dest-row" data-i="${i}">
        <span class="dn"><b>${esc(c.name)}</b><span>${esc([when(c.saved), c.summary.units + ' units', 'NCI ' + c.summary.nci, c.summary.crude].filter(Boolean).join(' · '))}</span></span>
        <span class="case-acts">
          <button class="da" data-act="load">Load</button>
          <button class="da" data-act="file">File</button>
          <button class="da del" data-act="del">Delete</button>
        </span>
      </div>`).join('') : '<p class="sheet-sub">No saved case yet.</p>';
  };
  const label = () => { $('#caseSave').textContent = listCases().some(c => c.name === nameIn.value.trim()) ? 'Replace case' : 'Save case'; };

  const open = c => {
    const kept = restoreSettings(c);
    S = fillShares(JSON.parse(JSON.stringify(c.flowsheet)));
    uidCounter = 1 + S.blocks.reduce((m, b) => Math.max(m, parseInt(b.uid.slice(1)) || 0), 0);
    selected = null;
    save('caseName', c.name);
    redrawAll();
    fitView();
    nameIn.value = c.name;
    label();
    msg(kept ? `Loaded “${c.name}”.` : `Loaded “${c.name}”, but this browser has no room to keep its crude.`, !kept);
  };

  el.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    const c = listCases()[btn.closest('[data-i]').dataset.i];
    if (btn.dataset.act === 'load') open(c);
    else if (btn.dataset.act === 'file') download(c.name, [c]);
    else if (btn.dataset.sure) { dropCase(c.name); render(); label(); msg(`Deleted “${c.name}”.`); }
    else { btn.dataset.sure = '1'; btn.textContent = 'Really delete?'; }
  });

  $('#caseSave').onclick = () => {
    if (!S.blocks.length) return msg('The flowsheet is empty: add units first.', true);
    const c = currentCase(typed());
    const ok = keepCase(c);
    nameIn.value = c.name;
    save('caseName', c.name);
    render();
    label();
    msg(ok ? `Saved “${c.name}”.` : 'This browser did not keep it. Use “Save to file” instead.', !ok);
  };
  $('#caseSaveFile').onclick = () => {
    if (!S.blocks.length) return msg('The flowsheet is empty: add units first.', true);
    const c = currentCase(typed());
    download(c.name, [c]);
    msg(`Downloaded “${c.name}”.`);
  };
  $('#caseFile').addEventListener('change', async ev => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      const found = readCaseFile(await file.text(), procById);
      // an imported case never silently replaces one saved here
      const names = new Set(listCases().map(c => c.name));
      for (const c of found.reverse()) {
        let name = c.name;
        for (let n = 2; names.has(name); n++) name = `${c.name} (${n})`;
        c.name = name;
        names.add(name);
        keepCase(c);
      }
      render();
      open(found[found.length - 1]);
    } catch (e) { msg(e.message || 'Could not read this file.', true); }
    ev.target.value = '';
  });
  nameIn.addEventListener('input', label);
  $('#caseDone').onclick = close;
  nameIn.value = load('caseName', '');
  render();
  label();
}

/* ================= presets ================= */

function openPresets() {
  const { el, close } = drawer(`
    <h3>Load a typical configuration</h3>
    <div class="pal-grid" style="grid-template-columns:1fr">
      <div class="pal-item" data-preset="hydroskimming"><div class="nm"><b>Hydroskimming refinery</b><br>
        <span style="color:var(--text-dim);font-weight:400">Topping + reformer + hydrotreating. NCI &asymp; 3</span></div></div>
      <div class="pal-item" data-preset="cracking"><div class="nm"><b>Cracking (FCC) refinery</b><br>
        <span style="color:var(--text-dim);font-weight:400">+ VDU, VGO hydrotreating, FCC, alkylation, gasoline desulfurization, H&#8322; plant. NCI &asymp; 8</span></div></div>
      <div class="pal-item" data-preset="coking"><div class="nm"><b>Deep-conversion coking refinery</b><br>
        <span style="color:var(--text-dim);font-weight:400">+ coker, hydrocracker (VGO split between HCU and a hydrotreated FCC feed), H&#8322; plant, SRU. NCI &asymp; 9.5</span></div></div>
      <div class="pal-item" data-preset="residue"><div class="nm"><b>Residue desulfurization (ARDS + FCC) refinery</b><br>
        <span style="color:var(--text-dim);font-weight:400">No coker: atmospheric and vacuum residue go to ARDS, treated residue to the FCC. NCI &asymp; 10</span></div></div>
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
  for (const [f, s, t, share = 100] of P.edges) S.edges.push({ from: uid[f], s, to: uid[t], share });
  redrawAll();
  sizeToFeed();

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
  // too small to read: start at the crude unit and let the user scroll; Fit shows the whole plant
  if (S.view.scale < 0.55) {
    const cdu = blockByUid(uid.cdu);
    const scale = 0.62;
    S.view = { x: 14 - cdu.x * scale, y: 64 - cdu.y * scale, scale };
    applyView();
  }
  persist();
}
