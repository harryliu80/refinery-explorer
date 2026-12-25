// Stream qualities carried through the flowsheet, and the yields that depend on
// them. Pure functions: no DOM.
//
// q = { sg, s (wt%), ccr (wt%), metals (Ni+V ppm), n (ppm), ron, cetane (index), smoke (mm), n2a,
//       olefins, aromatics, benzene (vol%), pour, freeze (°C), visc (cSt at 50 °C) }
import { STREAMS } from './streams.js';
import { coldIndex, coldTemp, viscIndex, viscFromIndex } from './assaylib.js';

const M3_PER_BBL = 0.158987;
const BY_MASS = ['s', 'ccr', 'metals', 'n'];
const BY_VOL = ['ron', 'cetane', 'smoke', 'n2a', 'olefins', 'aromatics', 'benzene'];
const COLD = ['pour', 'freeze'];

// blend of [{t: mass, q}]; a property needs to be known for most of the blend
export function mix(parts) {
  parts = parts.filter(p => p.t > 0 && p.q);
  const total = parts.reduce((s, p) => s + p.t, 0);
  if (!total) return null;
  const vol = p => p.t / (p.q.sg || 0.85);
  const out = {};
  const average = (key, weight, need) => {
    const known = parts.filter(p => p.q[key] != null);
    const have = known.reduce((s, p) => s + weight(p), 0);
    const all = parts.reduce((s, p) => s + weight(p), 0);
    out[key] = have >= need * all && have > 0 ? known.reduce((s, p) => s + weight(p) * p.q[key], 0) / have : null;
  };
  const withSg = parts.filter(p => p.q.sg);
  out.sg = withSg.length ? withSg.reduce((s, p) => s + p.t, 0) / withSg.reduce((s, p) => s + p.t / p.q.sg, 0) : null;
  for (const k of BY_MASS) average(k, p => p.t, 0.8);
  for (const k of BY_VOL) average(k, vol, 0.6);
  for (const k of COLD) {
    const known = parts.filter(p => p.q[k] != null);
    const have = known.reduce((s, p) => s + vol(p), 0);
    const all = parts.reduce((s, p) => s + vol(p), 0);
    out[k] = have >= 0.6 * all && have > 0 ? coldTemp(known.reduce((s, p) => s + vol(p) * coldIndex(p.q[k]), 0) / have) : null;
  }
  const viscous = parts.filter(p => p.q.visc > 0);
  const rated = viscous.reduce((s, p) => s + p.t, 0);
  out.visc = rated >= 0.8 * total ? viscFromIndex(viscous.reduce((s, p) => s + p.t * viscIndex(p.q.visc), 0) / rated) : null;
  return out;
}

/* ---------- conversion and treating rules ----------
   Product quality relative to unit feed. These are typical screening values,
   not book correlations, except where noted. */

const times = (v, k) => v == null ? null : v * k;
const plus = (v, k) => v == null ? null : v + k;
const atMost = (v, max) => v == null ? max : Math.min(v, max);
const clean = extra => () => ({ s: 0, ccr: 0, metals: 0, olefins: 0, aromatics: 0, benzene: 0, ...extra });
const cracked = (s, extra = {}) => f => ({ s: times(f.s, s), ...extra });
const hydrocracked = extra => () => ({ s: 0.001, ccr: 0, metals: 0, n: 10, olefins: 0, ...extra });
// gasoline-range hydrocarbon make-up of a stream, vol%
const pona = (olefins, aromatics, benzene) => ({ olefins, aromatics, benzene });

const RULES = {
  'khds|Jet / kero': f => ({ visc: f.visc, sg: plus(f.sg, -0.004), s: times(f.s, 0.02), smoke: plus(f.smoke, 2), cetane: f.cetane, pour: f.pour, freeze: f.freeze }),
  'dhds|ULSD': f => ({ visc: f.visc, sg: plus(f.sg, -0.012), s: atMost(f.s, 0.001), cetane: plus(f.cetane, 4), pour: f.pour, freeze: f.freeze, ccr: 0, metals: 0, n: 10 }),
  'dhds|Light ends': clean(),
  // selective HDS: sulfur down to 10 ppm, some olefins saturated, octane slightly lower
  'ghds|Low-S gasoline': f => ({ sg: plus(f.sg, -0.002), s: atMost(f.s, 0.001), ccr: 0, metals: 0, ron: plus(f.ron, -1.5), n2a: f.n2a,
    olefins: times(f.olefins, 0.75), aromatics: f.aromatics, benzene: f.benzene }),
  'hcu|C4 & lighter': hydrocracked(),
  'hcu|HC light naph.': hydrocracked({ ron: 84, aromatics: 2, benzene: 0.5 }),
  'hcu|HC heavy naph.': hydrocracked({ ron: 61, n2a: 70, aromatics: 8, benzene: 0.1 }),
  'hcu|HC kerosene': hydrocracked({ smoke: 27, freeze: -55, pour: -60, visc: 1.5 }),          // book smoke: 23–32 mm
  'hcu|HC gas oil': hydrocracked({ cetane: 65, pour: -15, visc: 4 }),                       // book cetane: 60–70
  'hcu|Unconv. oil': hydrocracked({ visc: 10 }),
  'fcc|C3/C4 olefins': () => ({ s: 0, ccr: 0, metals: 0, ron: 93 }),
  'fcc|FCC naphtha': cracked(0.07, { ron: 92, n2a: 60, ...pona(30, 30, 0.8) }),
  'fcc|LCO': cracked(1.1, { cetane: 25, pour: -10, visc: 3 }),
  'fcc|Decant oil': cracked(2.2, { visc: 100 }),
  'fcc|Coke (burned)': cracked(1),
  'coker|Coker naphtha': cracked(0.2, { ron: 67, n2a: 55, ...pona(30, 10, 1) }),   // book: ~30% olefins
  'coker|Coker distillate': cracked(0.5, { cetane: 40, pour: -10, visc: 3 }),
  'coker|Coker gas oil': cracked(0.85, { ccr: 0.5, metals: 1, visc: 25 }),
  'visbreaker|VB naphtha': cracked(0.2, { ron: 62, n2a: 50, ...pona(30, 10, 0.8) }),
  'visbreaker|VB distillate': cracked(0.5, { cetane: 40, pour: -5, visc: 3 }),
  'visbreaker|VB residue': f => ({ visc: times(f.visc, 0.25), s: times(f.s, 1.03), ccr: times(f.ccr, 1.25), metals: times(f.metals, 1.4), n: times(f.n, 1.3) }),
  'sda|DAO': f => ({ visc: times(f.visc, 0.02), s: times(f.s, 0.65), ccr: times(f.ccr, 0.32), metals: times(f.metals, 0.1), n: times(f.n, 0.4) }),
  'sda|Pitch': f => ({ visc: times(f.visc, 20), s: times(f.s, 1.6), ccr: times(f.ccr, 2.5), metals: times(f.metals, 3), n: times(f.n, 2) }),
  'ref|Reformate': clean({ ron: 98, olefins: 1, aromatics: 60, benzene: 4 }),      // book: aromatics-rich
  'ref|LPG': clean({ ron: 93 }),
  'isom|Isomerate': clean({ ron: 87 }),
  'isom|Isobutane': clean({ ron: 93 }),
  'alky|Alkylate': clean({ ron: 96 }),                                             // book: no aromatics or olefins
  'alky|C3 / nC4': clean({ ron: 93 }),
  'poly|Poly naphtha': clean({ ron: 95, olefins: 95 }),
  'poly|Oligomers': clean({ cetane: 30, pour: -60, visc: 3 }),
  'poly|Unreacted C3/C4': clean({ ron: 93 }),
  'ether|MTBE / ETBE': clean({ ron: 108 }),
  'ether|C4 raffinate': clean({ ron: 93 }),
};
// residue desulfurization: about 87% sulfur, half the carbon residue and 85% of the metals removed
RULES['ards|HT residue'] = f => ({ s: times(f.s, 0.13), ccr: times(f.ccr, 0.5), metals: times(f.metals, 0.15), n: times(f.n, 0.6), visc: times(f.visc, 0.1) });
RULES['ards|ARDS naphtha'] = cracked(0.02, { ron: 62, n2a: 55, ...pona(2, 12, 0.5) });
RULES['ards|ARDS diesel'] = cracked(0.04, { cetane: 42, pour: -10, visc: 4 });
// FCC feed pretreatment: about 85% sulfur removal (5th ed. Table 9.4), the rest assumed
RULES['vgoht|HT VGO'] = f => ({ sg: plus(f.sg, -0.006), s: times(f.s, 0.15), ccr: times(f.ccr, 0.5), metals: times(f.metals, 0.2), n: times(f.n, 0.5), visc: times(f.visc, 0.7) });
RULES['vgoht|LPG'] = clean({ ron: 93 });
for (const unit of ['rhc', 'hoil']) {
  RULES[`${unit}|Naphtha`] = cracked(0.02, { ron: 65, n2a: 60, ...pona(2, 12, 0.5) });
  RULES[`${unit}|Kerosene`] = cracked(0.05, { smoke: 18, freeze: -45, pour: -50, visc: 1.5 });
  for (const s of ['Distillate', 'Gas oil']) RULES[`${unit}|${s}`] = cracked(0.08, { cetane: 45, pour: -12, visc: 4 });
  for (const s of ['HT VGO', 'VGO']) RULES[`${unit}|${s}`] = f => ({ s: times(f.s, 0.2), ccr: times(f.ccr, 0.15), metals: times(f.metals, 0.1), visc: 30 });
  RULES[`${unit}|Unconv. resid`] = f => ({ s: times(f.s, 0.45), ccr: times(f.ccr, 1.2), metals: times(f.metals, 0.8), visc: times(f.visc, 0.15) });
}

// the naphtha hydrotreater passes its heaviest feed on as heavy naphtha
function splitNaphtha(parts, heavyShare) {
  const list = parts.filter(p => p.q).map(p => ({ ...p, vol: p.t / (p.q.sg || 0.72) })).sort((a, z) => (z.q.sg || 0) - (a.q.sg || 0));
  let room = list.reduce((s, p) => s + p.vol, 0) * heavyShare;
  const heavy = [], light = [];
  for (const p of list) {
    const take = Math.min(p.vol, Math.max(0, room));
    room -= take;
    if (take > 0) heavy.push({ t: p.t * take / p.vol, q: p.q });
    if (p.vol - take > 1e-9) light.push({ t: p.t * (p.vol - take) / p.vol, q: p.q });
  }
  const treated = q => q && { ...q, s: 0.00005, n: 0.5, metals: 0, ccr: 0, olefins: 0 };   // aromatics pass through
  return { 'HT heavy naph.': treated(mix(heavy)), 'HT light naph.': treated(mix(light)) };
}

function outputs(block, proc, feed, parts, crude, yieldFor) {
  const out = {};
  const nht = block.pid === 'nht' && parts.length ? splitNaphtha(parts, (yieldFor(block, proc.products[0]) || 66) / 100) : null;
  for (const pr of proc.products) {
    const key = `${block.pid}|${pr.short}`;
    const sg = STREAMS[key]?.[1] ?? null;
    let q = null;
    if (block.pid === 'cdu' || block.pid === 'vdu') q = crude.q?.[block.pid]?.[pr.short] ?? { sg };
    else if (block.pid === 'desalter') q = pr.short === 'Desalted crude' ? feed : null;
    else if (nht?.[pr.short]) q = nht[pr.short];
    else if (pr.short === 'Pet coke') {
      // book: about 30% of the feed sulfur and nearly all metals end up in the coke
      const part = (yieldFor(block, pr) || 34) / 100;
      q = { s: times(feed?.s, 0.3 / part), metals: times(feed?.metals, 1 / part) };
    } else if (STREAMS[key] || key === 'fcc|Coke (burned)') {
      const rule = feed && RULES[key]?.(feed);
      q = { sg, ...rule };
      if (q.sg == null) q.sg = sg;
    }
    if (q) out[pr.short] = q;
  }
  return out;
}

// stream and unit-feed qualities; iterated because of recycle loops
export function streamQualities(blocks, edges, procById, crude, bal, yieldFor) {
  const stream = {}, feed = {};
  const byUid = new Map(blocks.map(b => [b.uid, b]));
  const inlets = new Map(blocks.map(b => [b.uid, []]));
  for (const e of edges) {
    if (procById(byUid.get(e.from).pid).products.find(p => p.short === e.s).unit === 'vol') inlets.get(e.to).push(e);
  }
  for (let i = 0; i < 12; i++) {
    for (const b of blocks) {
      const proc = procById(b.pid);
      const parts = inlets.get(b.uid).map(e => {
        const q = stream[`${e.from}|${e.s}`];
        const flow = bal.edgeFlow[`${e.from}|${e.s}|${e.to}`];
        return { t: (flow?.v || 0) * M3_PER_BBL * (q?.sg || 0.85), q };
      }).filter(p => p.t > 0 && p.q);
      feed[b.uid] = parts.length ? mix(parts) : (b.pid === 'desalter' || b.pid === 'cdu') && !inlets.get(b.uid).length ? crude.whole : null;
      for (const [short, q] of Object.entries(outputs(b, proc, feed[b.uid], parts, crude, yieldFor))) stream[`${b.uid}|${short}`] = q;
    }
  }
  return { stream, feed };
}

/* ---------- yields that depend on feed quality (both from the book) ---------- */

export function qualityYields(blocks, feed) {
  const out = {};
  const r = v => Math.round(v * 10) / 10;
  for (const b of blocks) {
    const f = feed[b.uid];
    if (!f) continue;
    // Delayed coking, Eq. 25.1: wt% from feed Conradson carbon, valid below 18 °API
    if (b.pid === 'coker' && f.ccr > 0 && f.sg > 0.946) {
      const coke = 1.6 * f.ccr, gas = 7.8 + 0.144 * f.ccr, naphtha = 11.29 + 0.343 * f.ccr;
      const oil = Math.max(5, 100 - coke - gas - naphtha);
      const vol = (wt, sg) => r(wt * f.sg / sg);
      out[b.uid] = {
        'Coker gas': Math.round(gas / 100 * M3_PER_BBL * f.sg * 1000 / 22 * 836.6),
        'Coker naphtha': vol(naphtha, 0.74),
        'Coker distillate': vol(oil * 30 / 54, 0.87),
        'Coker gas oil': vol(oil * 24 / 54, 0.95),
        'Pet coke': r(coke),
      };
    }
    // Reforming, Figs 31.9–31.12: reformate falls as the feed gets leaner (N+2A)
    if (b.pid === 'ref' && f.n2a != null) {
      out[b.uid] = { 'Reformate': r(Math.min(90, Math.max(74, 87 + (f.n2a - 80) * 0.225))) };
    }
  }
  return out;
}

/* ---------- feed limits quoted in the book ---------- */

const LIMITS = {
  fcc: { ccr: 4, metals: 10, n: 800 },
  hcu: { ccr: 1, metals: 5, n: 1000 },
  rhc: { metals: 150 },
  ards: { metals: 150 },
  hoil: { metals: 1500 },
};
const NAMES = { ccr: ['CCR', 'wt%'], metals: ['Ni+V', 'ppm'], n: ['N', 'ppm'] };

export function feedWarnings(pid, f) {
  if (!f) return [];
  if (pid === 'desalter') return f.sg > 0.9659 ? ['Crude below 15 °API: may need gas-oil diluent'] : [];
  return Object.entries(LIMITS[pid] || {}).filter(([k, max]) => f[k] != null && f[k] > max * 1.05)
    .map(([k, max]) => `${NAMES[k][0]} ${fmtNum(f[k])} ${NAMES[k][1]} (guide ≤${max})`);
}

/* ---------- formatting ---------- */

const fmtNum = v => v >= 100 ? Math.round(v).toLocaleString('en-US') : v >= 10 ? v.toFixed(0) : v.toFixed(1);
export const fmtSulfur = s => s >= 0.05 ? `${s.toFixed(2)} wt%` : `${fmtNum(s * 1e4)} ppm`;
export const api = sg => 141.5 / sg - 131.5;
export const fmtVisc = v => fmtNum(v);

const degC = t => `${t.toFixed(0)} °C`;
export const fmtPct = v => v >= 10 ? `${v.toFixed(0)} vol%` : `${v.toFixed(1)} vol%`;

// pool: which finished product the stream belongs to, to pick the qualities shown
export function qualityList(q, pool) {
  if (!q) return [];
  const gasoline = pool === 'gasoline' || pool === 'naphtha';
  return [
    q.sg ? ['API', api(q.sg).toFixed(1)] : null,
    q.sg ? ['SG', q.sg.toFixed(3)] : null,
    q.s != null ? ['Sulfur', fmtSulfur(q.s)] : null,
    pool === 'fueloil' && q.visc != null ? ['Visc. 50 °C', `${fmtVisc(q.visc)} cSt`] : null,
    q.ccr > 0.05 ? ['CCR', `${fmtNum(q.ccr)} wt%`] : null,
    q.metals > 0.5 ? ['Ni+V', `${fmtNum(q.metals)} ppm`] : null,
    q.n > 1 ? ['Nitrogen', `${fmtNum(q.n)} ppm`] : null,
    q.ron > 0 ? ['RON', q.ron.toFixed(0)] : null,
    gasoline && q.olefins != null ? ['Olefins', fmtPct(q.olefins)] : null,
    gasoline && q.aromatics != null ? ['Aromatics', fmtPct(q.aromatics)] : null,
    gasoline && q.benzene != null ? ['Benzene', fmtPct(q.benzene)] : null,
    q.cetane > 0 ? ['Cetane idx', q.cetane.toFixed(0)] : null,
    pool === 'diesel' && q.pour != null ? ['Pour pt', degC(q.pour)] : null,
    pool === 'jet' && q.freeze != null ? ['Freeze pt (est.)', degC(q.freeze)] : null,
    q.smoke > 0 ? ['Smoke pt', `${q.smoke.toFixed(0)} mm`] : null,
    q.n2a > 0 ? ['N+2A', q.n2a.toFixed(0)] : null,
  ].filter(Boolean);
}
