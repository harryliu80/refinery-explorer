// Crude assay benchmarking: whole-crude quality, cut yields and key cut qualities of
// several crudes side by side. Data comes from the assay file kept in this browser.
import { save, load } from './store.js';
import { cumAt } from './assay.js';
import { libraryCurve, rangeQuality, LIB_CUTS } from './assaylib.js';
import { allCrudes, setActiveCrude, importAssayFile } from './crude.js';
import { fmtVisc } from './quality.js';

const MAX = 6;
// categorical slots in fixed order; a crude keeps its colour while it stays selected
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n0 = v => Math.round(v).toLocaleString('en-US');
const n1 = v => v.toFixed(1);
const n2 = v => v.toFixed(2);
const api = sg => 141.5 / sg - 131.5;

const CUTS = [
  { id: 'lpg', name: 'C4 & lighter', color: '#6a4ce2' },
  { id: 'ln', name: 'Light naphtha', color: '#62b96b' },
  { id: 'hn', name: 'Heavy naphtha', color: '#008a17' },
  { id: 'kero', name: 'Kerosene', color: '#00b894' },
  { id: 'diesel', name: 'Diesel / gas oil', color: '#f2a600' },
  { id: 'vgo', name: 'VGO', color: '#f47230' },
  { id: 'vr', name: 'Vacuum residue', color: '#ec4647' },
];

const WHOLE = [
  ['API gravity', 'api', n1], ['Specific gravity', 'sg', v => v.toFixed(3)], ['Sulfur wt%', 's', n2],
  ['TAN mg KOH/g', 'tan', n2], ['Carbon residue wt%', 'ccr', n1], ['Nitrogen wtppm', 'n', n0],
  ['Ni + V wtppm', 'metals', n0], ['Viscosity cSt @50 °C', 'visc', fmtVisc],
];

// one unit per row, so that values can be compared across
const ppm = ['Sulfur wtppm', 's', v => n0(v * 1e4)];
const wt3 = ['Sulfur wt%', 's', v => v.toFixed(3)];
const wt2 = ['Sulfur wt%', 's', n2];
const degC = v => v.toFixed(0);
const KEY = {
  ln: [['RON', 'ron', n0], ['Paraffins vol%', 'par', n0], ['Benzene vol%', 'benzene', n1], ppm],
  hn: [['N+2A', 'n2a', n0], ['Naphthenes vol%', 'nap', n0], ['Aromatics vol%', 'aromatics', n0], ppm],
  kero: [['Smoke point mm', 'smoke', n0], ['Freeze point °C (est.)', 'freeze', degC], ['Aromatics vol%', 'aromatics', n0], wt3],
  diesel: [['Cetane index', 'cetane', n0], ['Pour point °C', 'pour', degC], ['Cloud point °C', 'cloud', degC], wt3],
  vgo: [['API gravity', 'api', n1], wt2, ['Nitrogen wtppm', 'n', n0], ['Carbon residue wt%', 'ccr', n1], ['Ni + V wtppm', 'metals', n1]],
  vr: [['API gravity', 'api', n1], wt2, ['Carbon residue wt%', 'ccr', n1], ['Ni + V wtppm', 'metals', n0], ['Viscosity cSt @50 °C', 'visc', fmtVisc]],
};

function ranges(c) {
  const [c1, c2, c3, c4, c5, , c7] = c;
  return { lpg: [null, c1], ln: [c1, c2], hn: [c2, c3], kero: [c3, c4], diesel: [c4, c5], vgo: [c5, c7], vr: [c7, null] };
}
const rangeText = ([lo, hi]) => lo == null ? `< ${hi} °C` : hi == null ? `> ${lo} °C` : `${lo}–${hi} °C`;

// everything compared, for one assay; qualities need the assay table format
function measure(assay, cuts) {
  const full = !!assay.p;
  const curve = full ? libraryCurve(assay, 'vol') : assay.points;
  const sg = assay.sg ?? (assay.api != null ? 141.5 / (assay.api + 131.5) : null);
  const whole = full ? rangeQuality(assay, null, null) : {};
  const out = {
    whole: { ...whole, sg, api: assay.api ?? (sg ? api(sg) : null), s: assay.sulfur ?? null, tan: assay.tan ?? null },
    yields: {}, cut: {},
  };
  for (const [id, [lo, hi]] of Object.entries(ranges(cuts))) {
    out.yields[id] = (hi == null ? 100 : cumAt(curve, hi)) - (lo == null ? 0 : cumAt(curve, lo));
    const q = full ? rangeQuality(assay, lo, hi) : null;
    out.cut[id] = q ? { ...q, api: q.sg ? api(q.sg) : null } : {};
  }
  return out;
}

const median = values => {
  const v = values.filter(x => x != null && Number.isFinite(x)).sort((a, z) => a - z);
  return v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : null;
};

const grade = w => [
  w.api == null ? null : w.api > 31.1 ? 'Light' : w.api >= 22.3 ? 'Medium' : 'Heavy',
  w.s == null ? null : w.s <= 0.5 ? 'sweet' : 'sour',
].filter(Boolean).join(' ');

export function renderBench(view, titleEl) {
  titleEl.textContent = 'Assay Benchmarking';
  let crudes = [];              // [{id, name, assay, m}]
  let selected = [];            // [{id, slot}]
  let sort = load('benchSort', { key: 'name', dir: 1 });
  let cuts = LIB_CUTS;
  let medians = null;

  const read = () => {
    const state = allCrudes();
    cuts = state.cuts || LIB_CUTS;
    crudes = state.list.map(a => ({ id: a.id, name: a.name, assay: a, m: measure(a, cuts) }));
    const stored = load('bench', null);
    const wanted = stored || (state.active ? [{ id: state.active, slot: 0 }] : []);
    selected = wanted.filter(x => {
      const c = crudes.find(y => y.id === x.id);
      return c && (!x.name || x.name === c.name);
    }).slice(0, MAX);
    const pick = (group, sub, key) => median(crudes.map(c => sub ? c.m[group][sub][key] : c.m[group][key]));
    medians = {
      whole: Object.fromEntries(WHOLE.map(([, k]) => [k, pick('whole', null, k)])),
      yields: Object.fromEntries(CUTS.map(c => [c.id, pick('yields', null, c.id)])),
      cut: Object.fromEntries(Object.entries(KEY).map(([id, rows]) => [id, Object.fromEntries(rows.map(([, k]) => [k, pick('cut', id, k)]))])),
    };
  };

  const byId = id => crudes.find(c => c.id === id);
  const chosen = () => selected.map(x => ({ ...byId(x.id), color: SERIES[x.slot] })).sort((a, z) => SERIES.indexOf(a.color) - SERIES.indexOf(z.color));

  const toggle = id => {
    const at = selected.findIndex(x => x.id === id);
    if (at >= 0) selected.splice(at, 1);
    else if (selected.length < MAX) {
      const slot = SERIES.findIndex((_, i) => !selected.some(x => x.slot === i));
      selected.push({ id, slot, name: byId(id).name });
    } else return flash(`Up to ${MAX} crudes at a time: untick one first.`);
    save('bench', selected);
    drawList();
    drawCompare();
  };

  const flash = (text, bad = true) => {
    const el = view.querySelector('#bnMsg');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('bad', bad);
  };

  const importFile = async file => {
    flash('Reading…', false);
    try {
      const text = await importAssayFile(file);
      draw();
      flash(text, false);
    } catch (e) { flash(e.message || 'Could not read this file.'); }
  };

  /* ---------- picker ---------- */
  const SORTS = {
    name: c => c.name.toLowerCase(), api: c => c.m.whole.api, s: c => c.m.whole.s,
    vr: c => c.m.yields.vr,
  };
  const drawList = () => {
    const words = view.querySelector('#bnSearch').value.trim().toLowerCase();
    const value = SORTS[sort.key] || SORTS.name;
    const rows = crudes.filter(c => !words || `${c.name} ${c.assay.tag || ''} ${c.assay.type || ''}`.toLowerCase().includes(words))
      .sort((a, z) => {
        const x = value(a), y = value(z);
        if (x == null || y == null) return (x == null) - (y == null);
        return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
      });
    const head = (key, label) => `<th><button data-sort="${key}" class="${sort.key === key ? 'on' : ''}">${label}${sort.key === key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`;
    view.querySelector('#bnList').innerHTML = `<table class="bal pick-table"><thead><tr>${head('name', 'Crude')}${head('api', 'API')}${head('s', 'S wt%')}${head('vr', 'Vac. resid %')}</tr></thead><tbody>
      ${rows.map(c => {
        const sel = selected.find(x => x.id === c.id);
        return `<tr data-id="${esc(c.id)}" class="${sel ? 'on' : ''}">
          <td><label><input type="checkbox" ${sel ? 'checked' : ''}><i class="sw" style="background:${sel ? SERIES[sel.slot] : 'transparent'}"></i>${esc(c.name)}</label></td>
          <td>${c.m.whole.api != null ? n1(c.m.whole.api) : '–'}</td><td>${c.m.whole.s != null ? n2(c.m.whole.s) : '–'}</td><td>${n1(c.m.yields.vr)}</td></tr>`;
      }).join('')}</tbody></table>${rows.length ? '' : '<p class="note">No crude matches.</p>'}`;
    view.querySelector('#bnCount').textContent = `${selected.length} of ${MAX} selected · ${crudes.length} crudes`;
  };

  /* ---------- scatter: API against sulfur ---------- */
  const scatter = () => {
    const W = 760, H = 340, L = 46, R = 16, T = 14, B = 40;
    const pts = crudes.filter(c => c.m.whole.api != null && c.m.whole.s != null);
    if (!pts.length) return '';
    const lo = Math.floor(Math.min(...pts.map(c => c.m.whole.api), 20) / 5) * 5;
    const hi = Math.ceil(Math.max(...pts.map(c => c.m.whole.api), 40) / 5) * 5;
    const top = Math.ceil(Math.max(...pts.map(c => c.m.whole.s), 1));
    const x = v => L + (v - lo) / (hi - lo) * (W - L - R);
    const y = v => H - B - v / top * (H - T - B);
    const grid = [];
    for (let v = lo; v <= hi; v += 10) grid.push(`<line x1="${x(v)}" x2="${x(v)}" y1="${T}" y2="${H - B}" class="grid"/><text x="${x(v)}" y="${H - B + 15}" text-anchor="middle">${v}</text>`);
    for (let v = 0; v <= top; v++) grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 7}" y="${y(v) + 4}" text-anchor="end">${v}</text>`);
    const guides = [22.3, 31.1].filter(v => v > lo && v < hi).map(v => `<line x1="${x(v)}" x2="${x(v)}" y1="${T}" y2="${H - B}" class="guide"/>`).join('')
      + `<line x1="${L}" x2="${W - R}" y1="${y(0.5)}" y2="${y(0.5)}" class="guide"/>
         <text x="${W - R - 4}" y="${y(0.5) - 5}" text-anchor="end" class="faint">sweet below 0.5 wt%</text>
         <text x="${x(Math.max(lo, 22.3)) - 6}" y="${T + 11}" text-anchor="end" class="faint">heavy</text>
         <text x="${x(31.1) + 6}" y="${T + 11}" class="faint">light</text>`;
    const picked = chosen().filter(c => c.m.whole.api != null && c.m.whole.s != null);
    const dot = (c, color, r) => `<g class="dot" data-id="${esc(c.id)}" data-tip="${esc(`${c.name} · API ${n1(c.m.whole.api)} · S ${n2(c.m.whole.s)} wt%`)}">
      <circle cx="${x(c.m.whole.api)}" cy="${y(c.m.whole.s)}" r="10" fill="transparent"/>
      <circle cx="${x(c.m.whole.api)}" cy="${y(c.m.whole.s)}" r="${r}" fill="${color}" stroke="#fff" stroke-width="${r > 5 ? 2 : 1}"/></g>`;
    // direct labels, nudged apart so they stay readable
    const labels = picked.map(c => ({ c, px: x(c.m.whole.api), py: y(c.m.whole.s) })).sort((a, z) => a.py - z.py);
    for (let i = 1; i < labels.length; i++) {
      const a = labels[i - 1], z = labels[i];
      if (z.py - a.py < 14 && Math.abs(z.px - a.px) < 160) z.py = a.py + 14;
    }
    const text = labels.map(l => {
      const left = l.px > W - 170;
      return `<text x="${l.px + (left ? -10 : 10)}" y="${l.py + 4}" text-anchor="${left ? 'end' : 'start'}" class="lab">${esc(l.c.name)}</text>`;
    }).join('');
    return `<div class="card"><h3>Crude quality map</h3>
      <p class="note" style="margin-top:0">Every crude in the table; the selected ones in colour. Click a dot to add or remove it.</p>
      <div class="viz"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="API gravity against sulfur content for all crudes">
        ${grid.join('')}${guides}
        ${pts.filter(c => !selected.some(s => s.id === c.id)).map(c => dot(c, '#b4bfcd', 4.5)).join('')}
        ${picked.map(c => dot(c, c.color, 7)).join('')}${text}
        <text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle">API gravity</text>
        <text transform="translate(12 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">Sulfur, wt%</text>
      </svg><div class="viz-tip" hidden></div></div></div>`;
  };

  /* ---------- comparison tables ---------- */
  const table = (first, list, rows) => `<div class="bn-scroll"><table class="bal cmp"><thead><tr><th>${first}</th>
    ${list.map(c => `<th><i class="sw" style="background:${c.color}"></i>${esc(c.name)}</th>`).join('')}<th class="med">Table median</th></tr></thead><tbody>
    ${rows.map(([label, values, med, fmt]) => `<tr><td>${label}</td>${values.map(v => `<td>${v == null ? '–' : fmt(v)}</td>`).join('')}<td class="med">${med == null ? '–' : fmt(med)}</td></tr>`).join('')}
  </tbody></table></div>`;

  const yieldBars = list => {
    const bar = (name, yields, swatch) => `<div class="yb-row"><span class="yb-name">${swatch}${esc(name)}</span><div class="yb">${
      CUTS.map(c => {
        const v = yields[c.id] || 0;
        return v <= 0 ? '' : `<i style="flex:${v};background:${c.color}" data-tip="${esc(`${name} · ${c.name}: ${n1(v)} vol%`)}">${v >= 6 ? `<b>${n0(v)}</b>` : ''}</i>`;
      }).join('')}</div></div>`;
    return `<div class="legend">${CUTS.map(c => `<span><i class="sw" style="background:${c.color}"></i>${c.name}</span>`).join('')}</div>
      <div class="viz">${list.map(c => bar(c.name, c.m.yields, `<i class="sw" style="background:${c.color}"></i>`)).join('')}
      ${bar('Table median', medians.yields, '')}<div class="viz-tip" hidden></div></div>`;
  };

  const drawCompare = () => {
    const list = chosen();
    const box = view.querySelector('#bnCompare');
    if (!list.length) {
      box.innerHTML = scatter() + '<div class="card"><p class="note" style="margin:0">Tick crudes in the list, or click dots on the map, to compare their yields and qualities.</p></div>';
      return wireTips();
    }
    const r = ranges(cuts);
    box.innerHTML = scatter()
      + `<div class="card"><h3>Whole crude</h3>
          ${table('Property', list, WHOLE.map(([label, key, fmt]) => [label, list.map(c => c.m.whole[key]), medians.whole[key], fmt]))}
          <div class="bn-tags">${list.map(c => `<span><i class="sw" style="background:${c.color}"></i>${esc(c.name)}: <b>${grade(c.m.whole) || '–'}</b>${c.assay.note ? ` <em>check data: ${esc(c.assay.note)}</em>` : ''}</span>`).join('')}</div>
          <div class="bn-tags">${list.map(c => `<button class="btn" data-use="${esc(c.id)}">Run ${esc(c.name)} in flowsheet</button>`).join('')}</div>
          <p class="note">TAN is the nominal value in row 8 of the assay table (“Nominal TAN, source file”); – means that cell is empty.</p>
        </div>
        <div class="card"><h3>Cut yields, vol% of crude</h3>
          ${yieldBars(list)}
          ${table('Cut', list, CUTS.map(c => [`<i class="sw" style="background:${c.color}"></i>${c.name} <small>${rangeText(r[c.id])}</small>`, list.map(x => x.m.yields[c.id]), medians.yields[c.id], n1]))}
        </div>
        <h2 class="section">Key cut qualities</h2>
        <div class="bn-cuts">${Object.entries(KEY).map(([id, rows]) => {
          const cut = CUTS.find(c => c.id === id);
          return `<div class="card"><h3><i class="sw" style="background:${cut.color}"></i>${cut.name} <small>${rangeText(r[id])}</small></h3>
            ${table('Property', list, [['Yield vol%', list.map(c => c.m.yields[id]), medians.yields[id], n1],
              ...rows.map(([label, key, fmt]) => [label, list.map(c => c.m.cut[id][key]), medians.cut[id][key], fmt])])}</div>`;
        }).join('')}</div>
        <p class="note">Cut qualities are blended from the assay's narrow cuts (sulfur and residue properties by weight, octane and cetane by volume, pour, cloud and viscosity through blending indices). Freeze point is estimated as cloud point + 3 °C. The cut points follow the ones set under Crude on the flowsheet. The median is over every crude in the table.</p>`;
    wireTips();
  };

  const wireTips = () => {
    view.querySelectorAll('.viz').forEach(viz => {
      const tip = viz.querySelector('.viz-tip');
      viz.addEventListener('pointermove', ev => {
        const mark = ev.target.closest('[data-tip]');
        tip.hidden = !mark;
        if (!mark) return;
        tip.textContent = mark.dataset.tip;
        const box = viz.getBoundingClientRect();
        tip.style.left = Math.min(ev.clientX - box.left + 12, box.width - tip.offsetWidth - 4) + 'px';
        tip.style.top = ev.clientY - box.top - 30 + 'px';
      });
      viz.addEventListener('pointerleave', () => { tip.hidden = true; });
    });
  };

  const fileButton = label => `<label class="btn primary file-btn">${label}<input type="file" class="bn-file" accept=".xlsx,.csv,.txt"></label>`;

  const draw = () => {
    read();
    const stale = crudes.some(c => c.assay.p && (c.assay.tan === undefined || !c.assay.p.visc || !c.assay.p.par));
    const banner = !stale ? '' : `<div class="card bn-stale"><p><b>TAN and some other properties are empty</b> because the table saved in this browser was imported
      before the site could read them. Import the same Excel file once more to fill them in.</p>${fileButton('Import the assay file again')}</div>`;
    view.innerHTML = !crudes.length
      ? `<div class="card bn-empty"><h3>Import your assay table</h3>
          <p>Benchmarking uses the assay file on your computer. It is read in this browser and kept here only: nothing is uploaded, and the public site contains no assay data.</p>
          ${fileButton('Import assay file (.xlsx, .csv)')}<p class="note" id="bnMsg" role="status"></p></div>`
      : `${banner}<div class="bench">
          <aside class="bn-pick card">
            <input class="cap-input" id="bnSearch" type="search" placeholder="Search crude name, tag or type" aria-label="Search crudes">
            <div class="bn-count"><span id="bnCount"></span><button class="btn" id="bnNone">Clear selection</button></div>
            <div id="bnList" class="bn-list"></div>
            ${fileButton('Import another assay file')}<p class="note" id="bnMsg" role="status"></p>
          </aside>
          <div id="bnCompare"></div>
        </div>`;
    view.querySelectorAll('.bn-file').forEach(input => input.addEventListener('change', ev => ev.target.files[0] && importFile(ev.target.files[0])));
    if (!crudes.length) return;
    view.querySelector('#bnSearch').addEventListener('input', drawList);
    view.querySelector('#bnNone').onclick = () => { selected = []; save('bench', selected); drawList(); drawCompare(); };
    const list = view.querySelector('#bnList');
    list.addEventListener('click', ev => {
      const head = ev.target.closest('[data-sort]');
      if (!head) return;
      sort = { key: head.dataset.sort, dir: sort.key === head.dataset.sort ? -sort.dir : 1 };
      save('benchSort', sort);
      drawList();
    });
    list.addEventListener('change', ev => toggle(ev.target.closest('tr').dataset.id));
    view.querySelector('#bnCompare').addEventListener('click', ev => {
      const use = ev.target.closest('[data-use]');
      if (use) { setActiveCrude(use.dataset.use); location.hash = '#/flowsheet'; return; }
      const dot = ev.target.closest('.dot');
      if (dot) toggle(dot.dataset.id);
    });
    drawList();
    drawCompare();
  };

  draw();
  window.scrollTo(0, 0);
}
