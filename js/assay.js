// Crude assay import and CDU/VDU yields from the TBP curve.
// Everything runs in the browser: assay files are never uploaded.
import { parseLibrary, libraryCurve, rangeQuality, LIB_CUTS } from './assaylib.js';
export { LIB_CUTS };

export const DEFAULT_CUTS = [30, 80, 180, 240, 350, 425, 520];
export const CUT_LABELS = [
  'C4 / light naphtha', 'Light / heavy naphtha', 'Naphtha / kerosene', 'Kerosene / gas oil',
  'Gas oil / atm. residue', 'Light / heavy VGO', 'VGO / vacuum residue',
];

/* ---------- curve ---------- */

// cumulative vol% distilled at temperature t, from [temperature, cum vol%] points
export function cumAt(points, t) {
  const [t0, v0] = points[0];
  if (t <= t0) {
    const start = Math.min(30, t0 - 1);      // nothing boils below this
    return Math.max(0, v0 * (t - start) / (t0 - start));
  }
  for (let i = 1; i < points.length; i++) {
    const [t2, v2] = points[i], [t1, v1] = points[i - 1];
    if (t <= t2) return v1 + (v2 - v1) * (t - t1) / (t2 - t1);
  }
  return points[points.length - 1][1];
}

const round = v => Math.round(v * 100) / 100;

// yields keyed by the stream names of the CDU (vol% crude) and VDU (vol% atm. residue)
export function assayYields(points, cuts = DEFAULT_CUTS) {
  const [c1, c2, c3, c4, c5, c6, c7] = cuts.map(t => cumAt(points, t));
  const residue = 100 - c5;
  const onResidue = v => residue > 0 ? round(v / residue * 100) : 0;
  return {
    cdu: {
      'C4 & lighter': round(c1),
      'Light naphtha': round(c2 - c1),
      'Heavy naphtha': round(c3 - c2),
      'Kerosene': round(c4 - c3),
      'Distillate / AGO': round(c5 - c4),
      'Atm. residue': round(residue),
    },
    vdu: {
      'Light VGO': onResidue(c6 - c5),
      'Heavy VGO': onResidue(c7 - c6),
      'Vacuum residue': onResidue(100 - c7),
    },
  };
}

// specific gravity of each CDU/VDU cut from the wt% and vol% curves
function cutGravity(points, wt, sg, cuts) {
  const out = { cdu: {}, vdu: {} };
  if (!wt || !sg) return out;
  const [c1, c2, c3, c4, c5, c6, c7] = cuts;
  const spans = {
    cdu: { 'C4 & lighter': [null, c1], 'Light naphtha': [c1, c2], 'Heavy naphtha': [c2, c3], 'Kerosene': [c3, c4], 'Distillate / AGO': [c4, c5], 'Atm. residue': [c5, null] },
    vdu: { 'Light VGO': [c5, c6], 'Heavy VGO': [c6, c7], 'Vacuum residue': [c7, null] },
  };
  const at = (curve, t, end) => t == null ? end : cumAt(curve, t);
  for (const [unit, streams] of Object.entries(spans)) {
    for (const [name, [lo, hi]] of Object.entries(streams)) {
      const vol = at(points, hi, 100) - at(points, lo, 0);
      const mass = at(wt, hi, 100) - at(wt, lo, 0);
      const value = sg * mass / vol;
      // tiny cuts are too noisy to give a meaningful density
      if (vol >= 0.5 && value > 0.5 && value < 1.25) out[unit][name] = Math.round(value * 1000) / 1000;
    }
  }
  return out;
}

// boiling range of every CDU and VDU product for a set of cut points
function spans([c1, c2, c3, c4, c5, c6, c7]) {
  return {
    cdu: { 'C4 & lighter': [null, c1], 'Light naphtha': [c1, c2], 'Heavy naphtha': [c2, c3], 'Kerosene': [c3, c4], 'Distillate / AGO': [c4, c5], 'Atm. residue': [c5, null] },
    vdu: { 'Light VGO': [c5, c6], 'Heavy VGO': [c6, c7], 'Vacuum residue': [c7, null] },
  };
}

// everything the flowsheet needs to know about one imported crude:
// CDU/VDU yields, and the quality of each of those streams and of the whole crude
export function crudeData(assay, cuts) {
  const library = !!assay.p;
  cuts = cuts || (library ? LIB_CUTS : DEFAULT_CUTS);
  const sg = assay.sg ?? (assay.api != null ? 141.5 / (assay.api + 131.5) : null);
  const points = library ? libraryCurve(assay, 'vol') : assay.points;
  const gravity = library ? null : cutGravity(points, assay.wt, sg, cuts);
  const q = { cdu: {}, vdu: {} };
  for (const [unit, streams] of Object.entries(spans(cuts))) {
    for (const [name, [lo, hi]] of Object.entries(streams)) {
      const found = library ? rangeQuality(assay, lo, hi) : gravity[unit][name] ? { sg: gravity[unit][name] } : null;
      if (found) q[unit][name] = found;
    }
  }
  // octane, cetane and the like mean nothing for a whole crude
  const whole = library ? { ...rangeQuality(assay, null, null), s: assay.sulfur, ron: null, cetane: null, smoke: null, n2a: null, olefins: null, aromatics: null, benzene: null, pour: null, freeze: null } : { sg, s: assay.sulfur ?? null };
  if (sg) whole.sg = sg;
  return { name: assay.name, api: assay.api, sg, library, ...assayYields(points, cuts), q, whole };
}

function checkPoints(points) {
  if (points.length < 5) throw new Error('Need at least 5 temperature points.');
  for (let i = 0; i < points.length; i++) {
    const [t, v] = points[i];
    if (v < 0 || v > 100) throw new Error(`Cumulative vol% out of range at ${t}°C.`);
    if (i && (t <= points[i - 1][0] || v < points[i - 1][1] - 0.001)) {
      throw new Error(`Temperatures and cumulative vol% must rise steadily (check ${t}°C).`);
    }
  }
  return points;
}

// upper temperature of "IBP-90", "340 - 350" or a plain number; null for residue and text
function upperTemp(s) {
  const m = String(s).trim().match(/^(?:IBP|\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)\s*(?:°?C)?$/i)
    || String(s).trim().match(/^(\d+(?:\.\d+)?)\s*(?:°?C)?$/);
  return m ? parseFloat(m[1]) : null;
}

// pasted text: one point per line, temperature (or range) first, cumulative vol% last
export function parseText(text) {
  const points = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.trim().split(/\t|;|,|\s{2,}|\s(?=[\d.]+\s*%?$)/).map(c => c.trim()).filter(Boolean);
    if (cells.length < 2) continue;
    const t = upperTemp(cells[0]);
    const v = parseFloat(cells[cells.length - 1]);
    if (t != null && Number.isFinite(v)) points.push([t, v]);
  }
  return checkPoints(points);
}

/* ---------- .xlsx ---------- */

async function unzip(buffer) {
  const d = new DataView(buffer), bytes = new Uint8Array(buffer), text = new TextDecoder();
  let end = buffer.byteLength - 22;
  while (end >= 0 && d.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Not an .xlsx file.');
  const files = {};
  let at = d.getUint32(end + 16, true);
  for (let i = d.getUint16(end + 10, true); i > 0; i--) {
    const method = d.getUint16(at + 10, true), size = d.getUint32(at + 20, true);
    const nameLen = d.getUint16(at + 28, true), local = d.getUint32(at + 42, true);
    const name = text.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    const data = local + 30 + d.getUint16(local + 26, true) + d.getUint16(local + 28, true);
    files[name] = { method, raw: bytes.subarray(data, data + size) };
    at += 46 + nameLen + d.getUint16(at + 30, true) + d.getUint16(at + 32, true);
  }
  return async name => {
    const f = files[name];
    if (!f) return '';
    if (f.method === 0) return text.decode(f.raw);
    const stream = new Blob([f.raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  };
}

const unescapeXml = s => s.replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const xmlText = s => unescapeXml([...s.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));
const attr = (s, name) => s.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];
const clean = s => s.replace(/<(\/?)x:/g, '<$1');

// each sheet as rows of cells: [{col, value}]
async function readSheets(buffer) {
  const read = await unzip(buffer);
  const shared = [...clean(await read('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => xmlText(m[1]));
  const rels = {};
  for (const m of clean(await read('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\s([^>]*?)\/?>/g)) {
    rels[attr(m[1], 'Id')] = attr(m[1], 'Target').replace(/^\/?(xl\/)?/, 'xl/');
  }
  const sheets = [];
  for (const m of clean(await read('xl/workbook.xml')).matchAll(/<sheet\s([^>]*?)\/?>/g)) {
    const xml = clean(await read(rels[attr(m[1], 'r:id')]));
    const rows = new Map();
    for (const c of xml.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1], 'r').match(/([A-Z]+)(\d+)/), type = attr(c[1], 't'), body = c[2] || '';
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const value = type === 's' ? shared[+v] : type === 'inlineStr' ? xmlText(body) : v == null ? '' : unescapeXml(v);
      if (value == null || String(value).trim() === '') continue;
      const row = +ref[2];
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push({ col: ref[1], value: String(value).trim() });
    }
    sheets.push({ name: unescapeXml(attr(m[1], 'name')), rows: [...rows.entries()].sort((a, b) => a[0] - b[0]).map(r => r[1]) });
  }
  return sheets;
}

// a TBP table: a "cumulative vol%" (and ideally wt%) column next to a temperature (range) column
function tbpFrom(sheet, unitRe = /vol/i) {
  const all = sheet.rows.flat();
  if (all.some(c => /MISBOUND/i.test(c.value))) return null;
  const heads = all.filter(c => /cum/i.test(c.value) && unitRe.test(c.value));
  // temperature column: the one full of ranges ("90-100"), else one headed "Temp…" or "°C"
  const ranges = {};
  for (const c of all) {
    if (/^(IBP|\d+(\.\d+)?)\s*[-–—]\s*\d+/i.test(c.value)) ranges[c.col] = (ranges[c.col] || 0) + 1;
  }
  const [rangeCol, hits] = Object.entries(ranges).sort((a, b) => b[1] - a[1])[0] || [null, 0];
  const tempCol = hits >= 5 ? rangeCol : all.find(c => /temp|°C/i.test(c.value) && c.value.length < 30)?.col;
  if (!tempCol) return null;
  let best = null;
  for (const col of new Set(heads.map(h => h.col))) {
    const points = [];
    for (const row of sheet.rows) {
      const v = parseFloat(row.find(c => c.col === col)?.value);
      const tCell = col !== tempCol && row.find(c => c.col === tempCol);
      const t = tCell ? upperTemp(tCell.value) : null;
      if (t != null && Number.isFinite(v)) points.push([t, Math.round(v * 1000) / 1000]);
    }
    try {
      checkPoints(points);
      if (!best || points.length > best.length) best = points;
    } catch { /* not a single rising curve, e.g. a two-pressure distillation */ }
  }
  return best;
}

function labelled(sheets, re) {
  for (const sheet of sheets) {
    for (const row of sheet.rows) {
      const i = row.findIndex(c => re.test(c.value));
      if (i < 0) continue;
      const num = row.slice(i + 1).map(c => parseFloat(c.value)).find(Number.isFinite);
      if (num != null) return Math.round(num * 1000) / 1000;
    }
  }
  return null;
}

export async function parseXlsx(buffer) {
  const sheets = await readSheets(buffer);
  const library = parseLibrary(sheets);
  if (library) return { library };
  const title = s => s.name + ' ' + s.rows.slice(0, 2).flat().map(c => c.value).join(' ');
  const found = sheets.map(s => ({ sheet: s, points: tbpFrom(s), tbp: /TBP|TRUE BOILING/i.test(title(s)) }))
    .filter(x => x.points)
    .sort((a, b) => b.tbp - a.tbp || b.points.length - a.points.length)[0];
  if (!found) throw new Error('No table with a cumulative vol% column and temperatures was found.');

  // general-property sheets first: product sheets repeat these labels for each cut
  const general = [...sheets].sort((a, b) => /general|character/i.test(title(b)) - /general|character/i.test(title(a)));
  return {
    points: found.points,
    wt: tbpFrom(found.sheet, /wt|weight|mass/i),
    sheet: found.sheet.name,
    api: labelled(general, /API/i),
    sulfur: labelled(general, /sul(ph|f)ur content/i),
    flagged: sheets.filter(s => s.rows.flat().some(c => /MISBOUND/i.test(c.value))).length,
  };
}
