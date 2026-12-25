// Product blending, hydrogen balance and overall material balance of a flowsheet.
// Pure functions: summarize() computes, reportHtml() renders to a string.
import { isH2Stream } from './balance.js';
import { cutOf } from './cuts.js';
import { STREAMS } from './streams.js';
import { mix, qualityList, fmtSulfur, fmtVisc } from './quality.js';
import { viscIndex } from './assaylib.js';
import { energyBalance } from './energy.js';

const M3_PER_BBL = 0.158987;
const T_PER_MMSCF = 1.1953;                  // tonnes per MMscf, per unit of molecular weight
const MW = { gas: 22, h2: 2.016, ng: 16.04, co2: 44.01 };
const GAS_UNITS = ['gasplant', 'amine', 'sru', 'h2'];   // their outputs are not estimated

export const POOLS = [
  { id: 'lpg', label: 'LPG', liquid: true },
  { id: 'gasoline', label: 'Gasoline', liquid: true },
  { id: 'naphtha', label: 'Naphtha (not blended)', liquid: true },
  { id: 'jet', label: 'Jet / kerosene', liquid: true },
  { id: 'diesel', label: 'Diesel / gas oil', liquid: true },
  { id: 'vgo', label: 'VGO & other intermediates', liquid: true },
  { id: 'fueloil', label: 'Fuel oil / residue', liquid: true },
  { id: 'coke', label: 'Petroleum coke' },
  { id: 'fuelgas', label: 'Fuel gas' },
  { id: 'h2', label: 'Surplus hydrogen' },
  { id: 'burned', label: 'Coke burned in FCC' },
];

// product limits to flag, wt% sulfur
const SPEC = { gasoline: [0.001, '10 ppm gasoline'], jet: [0.3, '0.3 wt% jet'], diesel: [0.0015, '15 ppm diesel'], fueloil: [0.5, '0.5 wt% marine fuel'] };

// gravity of an outside feed to a unit that nothing on the canvas supplies
const FEED_SG = { vdu: 0.96, sda: 1.02, visbreaker: 1.0, coker: 1.02, vgoht: 0.93, ards: 0.96, rhc: 1.0, hoil: 1.02, fcc: 0.92, hcu: 0.93,
  nht: 0.72, ghds: 0.75, khds: 0.80, dhds: 0.86, isom: 0.66, ref: 0.75, alky: 0.59, poly: 0.57, ether: 0.60 };
const DEFAULT_CRUDE_SG = 0.86;

export function summarize({ blocks, edges, procById, bal, crude, pools = {} }) {
  const byUid = new Map(blocks.map(b => [b.uid, b]));
  const crudeSg = crude?.sg || DEFAULT_CRUDE_SG;

  /* product streams: whatever is not piped on to another process unit */
  const items = new Map();
  for (const b of blocks) {
    const p = procById(b.pid);
    for (const pr of p.products) {
      const flow = bal.flows[`${b.uid}|${pr.short}`];
      if (!flow?.v || isH2Stream(pr)) continue;
      const routed = edges.filter(e => e.from === b.uid && e.s === pr.short && !GAS_UNITS.includes(byUid.get(e.to).pid))
        .reduce((s, e) => s + (e.share ?? 100), 0);
      const part = Math.max(0, 1 - routed / 100);
      if (part < 0.002) continue;

      const key = `${b.pid}|${pr.short}`;
      const [pool0, sg0, ron, raw] = STREAMS[key] || [];
      let item = items.get(key);
      if (!item) {
        let pool = pool0;
        if (pr.unit === 'gas') pool = 'fuelgas';
        else if (pr.unit === 'wt') pool = pr.short === 'Coke (burned)' ? 'burned' : 'coke';
        else pool = pools[key] || pool0 || 'vgo';
        item = { key, unit: p.abbr, stream: pr.short, kind: pr.unit, pool, sg0, ron0: ron, raw, color: cutOf(pr.name).color, bpd: 0, tpd: 0, mmscfd: 0, parts: [] };
        items.set(key, item);
      }
      const v = flow.v * part;
      const q = bal.quality?.stream[`${b.uid}|${pr.short}`];
      const sg = q?.sg ?? item.sg0 ?? crudeSg;
      let t = v;
      if (flow.u === 'bpd') { t = v * M3_PER_BBL * sg; item.bpd += v; }
      else if (flow.u === 'MMscf/d') { t = v * T_PER_MMSCF * MW.gas; item.mmscfd += v; }
      item.tpd += t;
      // gas is desulfurized before it is burned, so its sulfur counts as removed
      item.parts.push({ t, q: flow.u === 'MMscf/d' ? { s: 0 } : { ron: item.ron0, ...q, sg: flow.u === 'bpd' ? sg : null } });
    }
  }
  for (const item of items.values()) {
    item.q = mix(item.parts);
    item.ron = item.q?.ron ?? item.ron0;
  }

  /* residue streams that are piped on to a unit, to explain an empty fuel oil pool */
  const residues = [];
  for (const b of blocks) {
    for (const pr of procById(b.pid).products) {
      if (!bal.flows[`${b.uid}|${pr.short}`]?.v || STREAMS[`${b.pid}|${pr.short}`]?.[0] !== 'fueloil') continue;
      const to = edges.filter(e => e.from === b.uid && e.s === pr.short)
        .map(e => `${procById(byUid.get(e.to).pid).abbr} ${Math.round(e.share ?? 100)}%`);
      if (to.length) residues.push(`${procById(b.pid).abbr} · ${pr.short} → ${to.join(', ')}`);
    }
  }

  /* feedstocks: crude, plus anything fed to a unit from outside the canvas */
  const feeds = new Map();
  for (const b of blocks) {
    const f = bal.feed[b.uid];
    if (!f || bal.fed.has(b.uid) || GAS_UNITS.includes(b.pid)) continue;
    const isCrude = b.pid === 'desalter' || b.pid === 'cdu';
    const label = isCrude ? `Crude oil${crude ? ' — ' + crude.name : ''}` : `Outside feed to ${procById(b.pid).abbr}`;
    const item = feeds.get(label) || { label, bpd: 0, tpd: 0, crude: isCrude };
    item.bpd += f;
    item.tpd += f * M3_PER_BBL * (isCrude ? crudeSg : FEED_SG[b.pid] ?? crudeSg);
    feeds.set(label, item);
  }

  /* hydrogen */
  const h = bal.h2;
  const users = Object.entries(h.demand).map(([uid, demand]) => {
    let reformer = 0, plant = 0;
    for (const e of edges) {
      const flow = e.to === uid ? bal.edgeFlow[`${e.from}|${e.s}|${e.to}`] : null;
      const from = byUid.get(e.from);
      if (!flow || !isH2Stream(procById(from.pid).products.find(x => x.short === e.s))) continue;
      if (from.pid === 'h2') plant += flow.v; else reformer += flow.v;
    }
    const short = demand - reformer - plant;
    return { unit: procById(byUid.get(uid).pid).abbr, demand, reformer, plant, short: short < 0.05 ? 0 : short };
  }).sort((a, z) => z.demand - a.demand);
  const surplus = Math.max(0, h.reformerSupply - h.reformerUsed);
  const hydrogen = { users, total: h.total, reformer: h.reformerSupply, used: h.reformerUsed, plant: h.plant, ng: h.ng, short: h.short, surplus: surplus < 0.05 ? 0 : surplus };

  /* pools and overall balance */
  if (hydrogen.surplus) {
    items.set('h2', { key: 'h2', unit: 'REF', stream: 'H2 (net gas)', kind: 'h2', pool: 'h2', color: '#ee7fac',
      bpd: 0, mmscfd: hydrogen.surplus, tpd: hydrogen.surplus * T_PER_MMSCF * MW.h2 });
  }
  const blend = POOLS.map(pool => {
    const list = [...items.values()].filter(i => i.pool === pool.id).sort((a, z) => z.tpd - a.tpd);
    const sum = k => list.reduce((s, i) => s + i[k], 0);
    const bpd = sum('bpd');
    const rated = pool.id === 'gasoline' && bpd > 0 && list.every(i => i.ron);
    const q = pool.liquid && crude ? mix(list.flatMap(i => i.parts)) : null;
    return { ...pool, items: list, bpd, tpd: sum('tpd'), mmscfd: sum('mmscfd'), q,
      ron: rated ? list.reduce((s, i) => s + i.ron * i.bpd, 0) / bpd : null };
  }).filter(p => p.items.length);

  /* hydrogen plant: natural gas and steam go in, CO2 goes out, the hydrogen ends up in products */
  const feedList = [...feeds.values()];
  if (h.plant > 0.05 && h.ng > 0) {
    const tH2 = h.plant * T_PER_MMSCF * MW.h2;
    const tNg = h.ng * T_PER_MMSCF * MW.ng;
    const tCo2 = tH2 * (h.ng / h.plant) * MW.co2 / MW.h2;
    feedList.push({ label: 'Natural gas to H₂ plant', bpd: 0, tpd: tNg, mmscfd: h.ng });
    feedList.push({ label: 'Steam consumed in H₂ plant', bpd: 0, tpd: tCo2 + tH2 - tNg });
    blend.push({ id: 'co2', label: 'CO₂ from H₂ plant (vented)', items: [], bpd: 0, mmscfd: 0, tpd: tCo2 });
  }

  const total = (list, k) => list.reduce((s, x) => s + x[k], 0);

  /* sulfur: what comes in with the crude and does not leave in a product */
  let sulfur = null;
  const crudeS = crude?.whole?.s;
  if (crudeS != null && feedList.every(f => f.crude || !f.bpd)) {
    const products = blend.flatMap(p => p.items).filter(i => i.kind !== 'h2');
    const known = products.filter(i => i.q?.s != null);
    const sin = total(feedList.filter(f => f.crude), 'tpd') * crudeS / 100;
    const sout = known.reduce((t, i) => t + i.tpd * i.q.s / 100, 0);
    if (total(known, 'tpd') >= 0.98 * total(products, 'tpd')) {
      sulfur = { in: sin, out: sout, removed: Math.max(0, sin - sout) };
      if (sulfur.removed > 0.5) blend.push({ id: 'sulfur', label: 'Sulfur removed (to SRU)', items: [], bpd: 0, mmscfd: 0, tpd: sulfur.removed });
    }
  }
  const liquidIn = total(feedList, 'bpd'), liquidOut = total(blend.filter(p => p.liquid), 'bpd');
  const inT = total(feedList, 'tpd'), outT = total(blend, 'tpd');

  for (const f of feedList) if (f.crude) f.s = crudeS || 0;
  const energy = energyBalance({ blocks, procById, bal, blend, feeds: feedList, sulfur });

  return {
    blend, hydrogen, sulfur, energy, residues, hasCrude: !!crude,
    mass: { feeds: feedList, products: blend, inT, outT, diffT: inT - outT, liquidIn, liquidOut,
      crudeBpd: total(feedList.filter(f => f.crude), 'bpd') },
  };
}

/* ================= rendering ================= */

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const int = v => Math.round(v).toLocaleString('en-US');
const dec = v => v >= 100 ? int(v) : v.toFixed(1);
const dec2 = v => Math.abs(v) >= 100 ? int(v) : v.toFixed(1);
const pct = (v, of) => of ? (v / of * 100).toFixed(1) + '%' : '–';

// why there is no fuel oil, and how to get some
function noFuelOil(s) {
  if (!s.residues.length) return '<p class="sheet-sub">No residue stream on the flowsheet yet.</p>';
  return `<p class="sheet-sub">None is made here: all residue goes on to another unit (${s.residues.join('; ')}).</p>
    <p class="sheet-sub">To make fuel oil, click the residue stream’s name on the flowsheet and lower its split %: what is left becomes fuel oil. Then add cutter to the pool in the Blending tab, for example kerosene from the jet pool.</p>`;
}

function blendHtml(s) {
  const base = s.mass.crudeBpd || s.mass.liquidIn;
  const options = sel => POOLS.filter(p => p.liquid).map(p => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${p.label}</option>`).join('');
  const pools = s.blend.filter(p => p.liquid).map(p => `
    <div class="pool">
      <div class="pool-h"><b>${p.label}</b><span>${int(p.bpd)} bpd · ${pct(p.bpd, base)} of crude</span></div>
      ${poolNote(p)}
      ${p.items.map(i => `
        <div class="blend-row">
          <div class="nm"><i class="sw" style="background:${i.color}"></i><span>${i.unit} · ${i.stream}${i.raw && ['gasoline', 'jet', 'diesel'].includes(p.id) ? ' <em>untreated</em>' : ''}</span></div>
          <div class="q">${int(i.bpd)} bpd</div>
          <div class="bar"><i style="width:${(i.bpd / (p.bpd || 1) * 100).toFixed(1)}%;background:${i.color}"></i></div>
          <div class="q dim">${pct(i.bpd, p.bpd)}</div>
          <select data-key="${esc(i.key)}" aria-label="Pool for ${i.unit} ${i.stream}">${options(p.id)}</select>
        </div>`).join('')}
    </div>`).join('');
  const empty = s.blend.some(p => p.id === 'fueloil') || !s.mass.liquidIn ? ''
    : `<div class="pool"><div class="pool-h"><b>Fuel oil / residue</b><span>0 bpd</span></div>${noFuelOil(s)}</div>`;
  return pools + empty || '<p class="sheet-sub">No liquid products yet.</p>';
}

// qualities that matter for each pool, and whether it misses its sulfur limit
function poolNote(p) {
  const only = { RON: 'gasoline', CCR: 'fueloil', 'Ni+V': 'fueloil' };
  const list = qualityList(p.q, p.id === 'fueloil' ? p.id : undefined)
    .filter(([k]) => !['SG', 'N+2A', 'Nitrogen', 'RON', 'Cetane idx', 'Smoke pt'].includes(k) && (!only[k] || only[k] === p.id))
    .map(([k, v]) => `${k} ${v}`);
  if (p.ron) list.unshift(`RON ≈ ${p.ron.toFixed(1)}`);
  if (!list.length) return '';
  const spec = SPEC[p.id];
  const off = spec && p.q?.s > spec[0];
  return `<div class="pool-note">${list.join(' · ')}</div>${off ? `<div class="pool-note bad">Sulfur ${fmtSulfur(p.q.s)} is above the ${spec[1]} limit</div>` : ''}`;
}

// finished products against typical specifications (Euro 5 gasoline and diesel, Jet A-1, RMG 380 fuel oil)
const signed = v => v.toFixed(0);
const one = v => v.toFixed(1);
const ppm = s => int(s * 1e4);
const PRODUCTS = [
  { id: 'gasoline', label: 'Gasoline', note: 'Euro 5 (EN 228)', cols: [
    { key: 's', head: 'Sulfur ppm', fmt: ppm, max: 0.001, spec: '≤10' },
    { key: 'olefins', head: 'Olefins vol%', fmt: one, max: 18, spec: '≤18' },
    { key: 'aromatics', head: 'Arom. vol%', fmt: one, max: 35, spec: '≤35' },
    { key: 'benzene', head: 'Benzene vol%', fmt: one, max: 1, spec: '≤1.0' }] },
  { id: 'diesel', label: 'Diesel', note: 'Euro 5 (EN 590); pour point varies with season', cols: [
    { key: 'cetane', head: 'Cetane index', fmt: signed, min: 46, spec: '≥46' },
    { key: 'pour', head: 'Pour pt °C', fmt: signed, max: -6, spec: '≤−6' },
    { key: 's', head: 'Sulfur ppm', fmt: ppm, max: 0.001, spec: '≤10' }] },
  { id: 'jet', label: 'Jet fuel', note: 'Jet A-1; freeze point estimated as cloud point + 3 °C', cols: [
    { key: 'freeze', head: 'Freeze pt °C', fmt: signed, max: -47, spec: '≤−47' },
    { key: 'smoke', head: 'Smoke pt mm', fmt: signed, min: 25, spec: '≥25' },
    { key: 's', head: 'Sulfur wt%', fmt: s => s.toFixed(2), max: 0.3, spec: '≤0.30' }] },
  { id: 'fueloil', label: 'Fuel oil', note: 'Marine fuel oil (ISO 8217 RMG 380, IMO 2020 sulfur cap). Ships with scrubbers may burn up to 3.5 wt% sulfur. Viscosity at 50 °C', cols: [
    { key: 's', head: 'Sulfur wt%', fmt: s => s.toFixed(2), max: 0.5, spec: '≤0.50' },
    { key: 'visc', head: 'Viscosity cSt', fmt: fmtVisc, max: 380, spec: '≤380' }] },
];

// distillate cutter needed to bring a fuel oil pool down to the viscosity limit
const CUTTER = { visc: 3, sg: 0.85 };
function cutterNote(pool) {
  const v = pool.q?.visc;
  if (!(v > 380)) return '';
  const perTonne = (viscIndex(380) - viscIndex(v)) / (viscIndex(CUTTER.visc) - viscIndex(380));
  const bpd = perTonne * pool.tpd / (CUTTER.sg * M3_PER_BBL);
  return `<p class="sheet-sub">To reach 380 cSt, blend in about <b>${int(bpd)} bpd</b> of distillate cutter (≈${CUTTER.visc} cSt), for example by moving LCO, kerosene or gas oil to this pool in the Blending tab.</p>`;
}
const offSpec = (c, v) => v != null && (c.max != null ? v > c.max * (c.max > 0 ? 1.001 : 1) : v < c.min);

function qualityHtml(s) {
  if (!s.hasCrude) return '<p class="sheet-sub">Choose a crude (Crude button above the flowsheet) to see finished-product quality.</p>';
  const missing = new Set();
  const cards = PRODUCTS.map(prod => {
    const pool = s.blend.find(p => p.id === prod.id);
    if (!pool) return `<div class="pool"><div class="pool-h"><b>${prod.label}</b><span>not produced</span></div>${prod.id === 'fueloil' ? noFuelOil(s) : ''}</div>`;
    const cell = (c, q, check) => {
      const v = q?.[c.key];
      if (v == null) { if (check) missing.add(c.head); return '<td class="na">–</td>'; }
      return `<td class="${check && offSpec(c, v) ? 'bad' : ''}">${c.fmt(v)}</td>`;
    };
    const bad = prod.cols.filter(c => offSpec(c, pool.q?.[c.key])).map(c => c.head.replace(/ (vol%|wt%|ppm|mm|°C|cSt)$/, ''));
    const unknown = prod.cols.filter(c => pool.q?.[c.key] == null).length;
    const verdict = bad.length ? `<span class="tag bad">Off spec: ${bad.join(', ')}</span>`
      : unknown ? '<span class="tag">Incomplete data</span>' : '<span class="tag ok">On spec</span>';
    return `<div class="pool">
      <div class="pool-h"><b>${prod.label}</b><span>${int(pool.bpd)} bpd${pool.ron ? ` · RON ≈ ${pool.ron.toFixed(1)}` : ''}</span></div>
      ${verdict}
      <table class="bal qual"><thead><tr><th>Stream</th><th>vol%</th>${prod.cols.map(c => `<th>${c.head}</th>`).join('')}</tr></thead><tbody>
        ${pool.items.map(i => `<tr><td><i class="sw" style="background:${i.color}"></i>${i.unit} · ${i.stream}</td><td>${(i.bpd / (pool.bpd || 1) * 100).toFixed(0)}</td>${prod.cols.map(c => cell(c, i.q, false)).join('')}</tr>`).join('')}
        <tr class="sum"><td>Finished blend</td><td>100</td>${prod.cols.map(c => cell(c, pool.q, true)).join('')}</tr>
        <tr class="diff"><td>Specification</td><td></td>${prod.cols.map(c => `<td>${c.spec}</td>`).join('')}</tr>
      </tbody></table>
      ${prod.id === 'fueloil' ? cutterNote(pool) : ''}
      <p class="sheet-sub">${prod.note}</p>
    </div>`;
  }).join('');
  return `${cards}
    ${missing.size ? `<p class="sheet-sub bad">No data for: ${[...missing].join(', ')}. ${s.libraryCrude ? 'If the crude table was imported before this update, import it again (Crude button).' : 'This assay does not report it; a crude from the assay table does.'}</p>` : ''}
    <p class="sheet-sub">Straight-run values come from the crude assay. Values for cracked, reformed and treated streams are typical screening assumptions. Blending is by volume (sulfur by mass; pour and freeze points through a blending index) and takes no account of additives.</p>`;
}

function hydrogenHtml(s) {
  const h = s.hydrogen;
  if (!h.total && !h.reformer) return '<p class="sheet-sub">No unit on the flowsheet makes or uses hydrogen.</p>';
  const supply = h.reformer + h.plant;
  const max = Math.max(h.total, supply, 0.001);
  const seg = (v, color, label) => v > 0.05 ? `<i style="width:${v / max * 100}%;background:${color}" title="${label}: ${dec(v)} MMscf/d"></i>` : '';
  const key = (color, label, v) => `<span><i class="sw" style="background:${color}"></i>${label} ${dec(v)}</span>`;
  return `
    <div class="h2row"><span class="k">Supply ${dec(supply)}</span><div class="stack">${seg(h.reformer, '#ee7fac', 'Reformer')}${seg(h.plant, '#6a4ce2', 'H2 plant')}</div></div>
    <div class="h2row"><span class="k">Demand ${dec(h.total)}</span><div class="stack">${seg(h.total - h.short, '#5f7085', 'Supplied demand')}${seg(h.short, '#c23b3b', 'Not supplied')}</div></div>
    <div class="legend">${key('#ee7fac', 'Reformer', h.reformer)}${key('#6a4ce2', 'H₂ plant', h.plant)}${key('#5f7085', 'Supplied demand', h.total - h.short)}${h.short ? key('#c23b3b', 'Not supplied', h.short) : ''}</div>
    <table class="bal"><thead><tr><th>Consumer</th><th>Demand</th><th>Reformer</th><th>Plant</th><th>Short</th></tr></thead><tbody>
      ${h.users.map(u => `<tr><td>${u.unit}</td><td>${dec(u.demand)}</td><td>${dec(u.reformer)}</td><td>${dec(u.plant)}</td><td class="${u.short ? 'bad' : ''}">${u.short ? dec(u.short) : '–'}</td></tr>`).join('')}
      <tr class="sum"><td>Total</td><td>${dec(h.total)}</td><td>${dec(h.used)}</td><td>${dec(h.plant)}</td><td class="${h.short ? 'bad' : ''}">${h.short ? dec(h.short) : '–'}</td></tr>
    </tbody></table>
    <p class="sheet-sub">All in MMscf/d. Surplus reformer hydrogen (to fuel): ${dec(h.surplus)}.${h.plant > 0.05 ? ` The H₂ plant takes ${dec(h.ng)} MMscf/d of natural gas as feed.` : ''}${h.short ? ' To close the shortfall, pipe a hydrogen plant’s “Makeup H2” to the unit.' : ''}</p>`;
}

function massHtml(s) {
  const m = s.mass;
  if (!m.inT) return '<p class="sheet-sub">No feed yet: set a capacity on the crude unit.</p>';
  const row = (label, bpd, tpd, cls = '') => `<tr class="${cls}"><td>${esc(label)}</td><td>${bpd ? int(bpd) : '–'}</td><td>${int(tpd)}</td><td>${pct(tpd, m.inT)}</td></tr>`;
  const head = name => `<thead><tr><th>${name}</th><th>bpd</th><th>t/d</th><th>wt%</th></tr></thead>`;
  const gas = p => p.mmscfd ? ` (${dec(p.mmscfd)} MMscf/d)` : '';
  const gain = m.liquidIn ? (m.liquidOut / m.liquidIn - 1) * 100 : 0;
  return `
    <table class="bal">${head('Feedstocks')}<tbody>
      ${m.feeds.map(f => row(f.label + gas(f), f.bpd, f.tpd)).join('')}
      ${row('Total feed', m.liquidIn, m.inT, 'sum')}
    </tbody></table>
    <table class="bal">${head('Products')}<tbody>
      ${m.products.map(p => row(p.label + gas(p), p.bpd, p.tpd)).join('')}
      ${row('Total products', m.liquidOut, m.outT, 'sum')}
      ${row('Not accounted (feed − products)', 0, m.diffT, 'diff')}
    </tbody></table>
    ${s.sulfur ? `<table class="bal"><thead><tr><th>Sulfur</th><th>t/d</th></tr></thead><tbody>
      <tr><td>In with the crude</td><td>${dec(s.sulfur.in)}</td></tr>
      <tr><td>Left in products</td><td>${dec(s.sulfur.out)}</td></tr>
      <tr class="sum"><td>Removed, to sulfur recovery</td><td>${dec(s.sulfur.removed)}</td></tr></tbody></table>` : ''}
    <p class="sheet-sub">Liquid volume ${gain >= 0 ? 'gain' : 'loss'}: ${Math.abs(gain).toFixed(1)}%. Masses use typical stream densities${s.assaySg ? ' (crude and CDU/VDU cuts from the assay)' : ''} and a fuel-gas molecular weight of ${MW.gas}. The unaccounted line covers sulfur and water removed, streams that are not estimated, and yield assumptions that do not close exactly.</p>`;
}

function energyHtml(s) {
  const e = s.energy;
  if (!e.units.length) return '<p class="sheet-sub">No unit with a feed yet.</p>';
  const stat = (k, v, u) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div><div class="u">${u}</div></div>`;
  const cell = v => Math.abs(v) < 0.05 ? '–' : dec2(v);
  const flows = (title, list, sum, of) => `<table class="bal"><thead><tr><th>${title}</th><th>MMBtu/d</th><th>%</th></tr></thead><tbody>
    ${list.map(x => `<tr><td>${esc(x.label)}</td><td>${int(x.mmbtu)}</td><td>${pct(x.mmbtu, of)}</td></tr>`).join('')}
    <tr class="sum"><td>${sum[0]}</td><td>${int(sum[1])}</td><td>${pct(sum[1], of)}</td></tr></tbody></table>`;
  const f = e.fuel;
  const source = (label, v, note = '') => v > 0.5 ? `<tr><td>${label}${note}</td><td>${int(v)}</td></tr>` : '';
  const assumed = e.units.filter(u => u.assumed).map(u => u.label);
  return `
    <div class="stat-row">
      ${stat('Energy use', int(e.use), 'MMBtu/d')}
      ${e.perBbl != null ? stat('Intensity', int(e.perBbl), 'MBtu per bbl crude') : ''}
      ${e.efficiency != null ? stat('Efficiency', e.efficiency.toFixed(1) + '%', 'products / energy in') : ''}
    </div>
    <table class="bal"><thead><tr><th>Unit</th><th>Fuel MMBtu/d</th><th>Power MWh/d</th><th>Steam klb/d</th><th>Total MMBtu/d</th></tr></thead><tbody>
      ${e.units.map(u => `<tr><td>${u.label}${u.assumed ? '&nbsp;*' : ''}</td><td>${cell(u.fuel + u.coke)}</td><td>${cell(u.power / 1000)}</td><td>${cell(u.steam / 1000)}</td><td>${int(u.total)}</td></tr>`).join('')}
      <tr class="sum"><td>Total</td><td>${cell(e.fired + e.coke)}</td><td>${cell(e.power / 1000)}</td><td>${cell(e.steam / 1000)}</td><td>${int(e.use)}</td></tr>
    </tbody></table>
    <table class="bal"><thead><tr><th>Fuel supply</th><th>MMBtu/d</th></tr></thead><tbody>
      ${source('Coke burned in FCC regenerator', f.coke)}
      ${source('Refinery fuel gas', f.gas)}
      ${source('Spare reformer hydrogen', f.h2)}
      ${source('Natural gas bought as fuel', f.bought, ` (${dec(f.ngFuel)} MMscf/d)`)}
      <tr class="sum"><td>Total fuel, incl. ${int(f.boiler)} for steam boilers</td><td>${int(f.need + f.coke)}</td></tr>
    </tbody></table>
    ${f.ngFeed + f.ngFuel > 0.05 ? `<p class="sheet-sub">Natural gas bought: ${dec(f.ngFeed)} MMscf/d as hydrogen plant feed + ${dec(f.ngFuel)} MMscf/d as fuel = <b>${dec(f.ngFeed + f.ngFuel)} MMscf/d</b>.</p>` : ''}
    ${flows('Energy in', e.inputs, ['Total in', e.inT], e.inT)}
    ${flows('Energy out', [...e.outputs, ...e.used], ['Total out', e.inT], e.inT)}
    <p class="sheet-sub">Unit consumption factors are from the 5th edition of Gary, Handwerk &amp; Kaiser${assumed.length ? `; * ${assumed.join(', ')} ${assumed.length > 1 ? 'use' : 'uses'} assumed values` : ''}. Unit totals count electricity at 9,000 Btu of fuel per kWh and steam at 1.2 MMBtu per 1,000 lb; the in/out table counts electricity as delivered. Heating values are net. Negative steam is export. The last line of the in/out table is the balancing figure; it can be slightly negative because the yields do not close exactly. The gas plant and utility offsites (cooling water, tankage, flare) are not included.</p>`;
}

export function reportHtml(s) {
  const section = (id, title, body) => `<section class="report" id="${id}"><h2>${title}</h2>${body}</section>`;
  return section('rep-quality', 'Finished product quality', qualityHtml(s))
    + section('rep-blend', 'Product blending', `<p class="sheet-sub">Every stream that is not sent to another unit lands in a product pool. Change the pool to re-blend it.</p>${blendHtml(s)}`)
    + section('rep-h2', 'Hydrogen balance', hydrogenHtml(s))
    + section('rep-mass', 'Overall material balance', massHtml(s))
    + section('rep-energy', 'Energy balance', energyHtml(s));
}
