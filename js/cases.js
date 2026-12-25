// Saved cases: named snapshots of the flowsheet (units, links, splits, typed values,
// product pools and the crude), kept in this browser and exchangeable as files.
import { save, load } from './store.js';

const APP = 'refinery-explorer';
const crudeState = () => ({ list: [], lib: [], active: null, cuts: null, libCuts: null, ...load('crudes', {}) });

export const listCases = () => load('cases', []);

// false when the browser refused to store it
function writeCases(list) {
  save('cases', list);
  return JSON.stringify(load('cases', [])) === JSON.stringify(list);
}

export function snapshot(name, flowsheet, summary) {
  const s = crudeState();
  const assay = [...s.list, ...s.lib].find(c => c.id === s.active);
  return JSON.parse(JSON.stringify({
    name, saved: new Date().toISOString(), summary, flowsheet,
    pools: load('pools', {}),
    crude: assay ? { assay, cuts: (assay.p ? s.libCuts : s.cuts) || null } : null,
  }));
}

// saves under its name, replacing a case that already has it
export const keepCase = c => writeCases([c, ...listCases().filter(x => x.name !== c.name)]);

export const dropCase = name => writeCases(listCases().filter(x => x.name !== name));

// put the case's crude and product pools back; the caller loads its flowsheet
export function restoreSettings(c) {
  save('pools', c.pools || {});
  const s = crudeState();
  if (!c.crude) s.active = null;
  else {
    const body = ({ id, ...rest }) => JSON.stringify(rest);
    const { id, ...data } = c.crude.assay;
    let found = [...s.list, ...s.lib].find(x => body(x) === body(c.crude.assay));
    if (!found) {
      found = { id: 'c' + Date.now().toString(36), ...data };
      s.list.push(found);
    }
    s.active = found.id;
    s[found.p ? 'libCuts' : 'cuts'] = c.crude.cuts;
  }
  save('crudes', s);
  return !c.crude || crudeState().active === s.active;
}

export const fileText = cases => JSON.stringify({ app: APP, version: 1, cases }, null, 1);

/* A file can come from anywhere, so only known fields with the expected types get through. */
const text = (v, n = 60) => String(v ?? '').replace(/[<>"]/g, '').trim().slice(0, n);
const isNum = v => typeof v === 'number' && Number.isFinite(v);

function cleanFlowsheet(f, procById) {
  if (!Array.isArray(f?.blocks) || !Array.isArray(f?.edges)) return null;
  const blocks = f.blocks
    .filter(b => /^b\d+$/.test(b?.uid) && procById(b.pid) && isNum(b.x) && isNum(b.y))
    .map(b => {
      const out = { uid: b.uid, pid: b.pid, x: b.x, y: b.y, cap: isNum(b.cap) ? b.cap : 0 };
      if (isNum(b.h2use)) out.h2use = b.h2use;
      const yo = Object.entries(b.yo || {}).filter(([k, v]) => procById(b.pid).products.some(p => p.short === k) && isNum(v));
      if (yo.length) out.yo = Object.fromEntries(yo);
      return out;
    });
  const byUid = Object.fromEntries(blocks.map(b => [b.uid, b]));
  const edges = f.edges
    .filter(e => byUid[e?.from] && byUid[e.to] && procById(byUid[e.from].pid).products.some(p => p.short === e.s))
    .map(e => ({ from: e.from, s: e.s, to: e.to, ...(isNum(e.share) ? { share: e.share } : {}) }));
  const v = f.view || {};
  return { v: 2, blocks, edges, view: isNum(v.x) && isNum(v.y) && v.scale > 0 ? { x: v.x, y: v.y, scale: v.scale } : { x: 20, y: 70, scale: 1 } };
}

function cleanCrude(crude) {
  const a = crude?.assay;
  if (!a || typeof a !== 'object') return null;
  const assay = JSON.parse(JSON.stringify(a, (k, v) => typeof v === 'string' ? text(v, 300) : v));
  const cuts = Array.isArray(crude.cuts) && crude.cuts.every(isNum) ? crude.cuts : null;
  return assay.p || Array.isArray(assay.points) ? { assay, cuts } : null;
}

export function readCaseFile(content, procById) {
  let data;
  try { data = JSON.parse(content); } catch (e) { throw new Error('This is not a case file.'); }
  if (data?.app !== APP || !Array.isArray(data.cases)) throw new Error('This is not a case file from this site.');
  const out = [];
  for (const c of data.cases) {
    const flowsheet = cleanFlowsheet(c?.flowsheet, procById);
    if (!flowsheet) continue;
    const pools = Object.entries(c.pools || {}).map(([k, v]) => [text(k, 80), text(v, 20)]);
    out.push({
      name: text(c.name) || 'Imported case',
      saved: text(c.saved, 30),
      summary: { units: flowsheet.blocks.length, nci: text(c.summary?.nci, 8), crude: text(c.summary?.crude) },
      flowsheet,
      pools: Object.fromEntries(pools),
      crude: cleanCrude(c.crude),
    });
  }
  if (!out.length) throw new Error('The file has no readable case.');
  return out;
}
