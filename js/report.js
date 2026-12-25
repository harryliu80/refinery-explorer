// Product blending, hydrogen balance and overall material balance of a flowsheet.
// Pure functions: summarize() computes, reportHtml() renders to a string.
import { isH2Stream } from './balance.js';
import { cutOf } from './cuts.js';
import { STREAMS } from './streams.js';
import { mix, qualityList, fmtSulfur } from './quality.js';

const M3_PER_BBL = 0.158987;
const T_PER_MMSCF = 1.1953;                  // tonnes per MMscf, per unit of molecular weight
const MW = { gas: 22, h2: 2.016 };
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
const FEED_SG = { vdu: 0.96, sda: 1.02, visbreaker: 1.0, coker: 1.02, rhc: 1.0, hoil: 1.02, fcc: 0.92, hcu: 0.93,
  nht: 0.72, khds: 0.80, dhds: 0.86, isom: 0.66, ref: 0.75, alky: 0.59, poly: 0.57, ether: 0.60 };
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
  const hydrogen = { users, total: h.total, reformer: h.reformerSupply, used: h.reformerUsed, plant: h.plant, short: h.short, surplus: surplus < 0.05 ? 0 : surplus };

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

  const feedList = [...feeds.values()];
  if (h.plant > 0.05) feedList.push({ label: 'Hydrogen from H₂ plant', bpd: 0, tpd: h.plant * T_PER_MMSCF * MW.h2, mmscfd: h.plant });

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

  return {
    blend, hydrogen, sulfur,
    mass: { feeds: feedList, products: blend, inT, outT, diffT: inT - outT, liquidIn, liquidOut,
      crudeBpd: total(feedList.filter(f => f.crude), 'bpd') },
  };
}

/* ================= rendering ================= */

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const int = v => Math.round(v).toLocaleString('en-US');
const dec = v => v >= 100 ? int(v) : v.toFixed(1);
const pct = (v, of) => of ? (v / of * 100).toFixed(1) + '%' : '–';

function blendHtml(s) {
  const base = s.mass.crudeBpd || s.mass.liquidIn;
  const options = sel => POOLS.filter(p => p.liquid).map(p => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${p.label}</option>`).join('');
  return s.blend.filter(p => p.liquid).map(p => `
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
    </div>`).join('') || '<p class="sheet-sub">No liquid products yet.</p>';
}

// qualities that matter for each pool, and whether it misses its sulfur limit
function poolNote(p) {
  const only = { RON: 'gasoline', Cetane: 'diesel', 'Smoke pt': 'jet', CCR: 'fueloil', 'Ni+V': 'fueloil' };
  const list = qualityList(p.q)
    .filter(([k]) => !['SG', 'N+2A', 'Nitrogen', 'RON'].includes(k) && (!only[k] || only[k] === p.id))
    .map(([k, v]) => `${k} ${v}`);
  if (p.ron) list.unshift(`RON ≈ ${p.ron.toFixed(1)}`);
  if (!list.length) return '';
  const spec = SPEC[p.id];
  const off = spec && p.q?.s > spec[0];
  return `<div class="pool-note">${list.join(' · ')}</div>${off ? `<div class="pool-note bad">Sulfur ${fmtSulfur(p.q.s)} is above the ${spec[1]} limit</div>` : ''}`;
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
    <p class="sheet-sub">All in MMscf/d. Surplus reformer hydrogen (to fuel): ${dec(h.surplus)}.${h.short ? ' To close the shortfall, pipe a hydrogen plant’s “Makeup H2” to the unit.' : ''}</p>`;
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

export function reportHtml(s) {
  const section = (id, title, body) => `<section class="report" id="${id}"><h2>${title}</h2>${body}</section>`;
  return section('rep-blend', 'Product blending', `<p class="sheet-sub">Every stream that is not sent to another unit lands in a product pool. Change the pool to re-blend it.</p>${blendHtml(s)}`)
    + section('rep-h2', 'Hydrogen balance', hydrogenHtml(s))
    + section('rep-mass', 'Overall material balance', massHtml(s));
}
