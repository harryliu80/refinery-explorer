// Assay library workbooks: one crude per column, one row per property per cut.
// Row codes in column A: <property><cut>, e.g. WBALLN1 = weight fraction of light naphtha.

const CUTS = ['NC1', 'NC2', 'NC3', 'IC4', 'NC4', 'LN1', 'HN1', 'NK1', 'KE1', 'HK1', 'KDS', 'DS1', 'HD1', 'LV1', 'HV1', 'VRS', 'VR1'];
// upper boiling point of each cut; the light ends all count as below 30 °C
const TOPS = [30, 30, 30, 30, 30, 95, 150, 175, 225, 260, 275, 360, 370, 500, 540, 555, Infinity];
const PROPS = { wt: 'WBAL', vol: 'VBAL', sg: 'ISPG', s: 'ISUL', ccr: 'ICCR', ni: 'INIK', v: 'IVAN', n: 'ITNT', ron: 'IRON', cetane: 'ICTI', smoke: 'ISMK', n2a: 'IN2A',
  olefins: 'IOLF', aromatics: 'IARO', benzene: 'IBNZ', pour: 'IPOR', cloud: 'ICLD', visc: 'IV50', par: 'IPAR', nap: 'INAP' };
const CODE = new RegExp(`^\\*?(${Object.values(PROPS).join('|')})(${CUTS.join('|')})$`);

// cut points that match the table's own cuts
export const LIB_CUTS = [30, 95, 175, 260, 360, 500, 555];

// cold-flow points do not blend linearly: blend an index of the absolute temperature
export const coldIndex = c => ((c * 1.8 + 32 + 460) / 287.2) ** 12.5;
export const coldTemp = i => (i ** 0.08 * 287.2 - 460 - 32) / 1.8;
// viscosity (cSt at 50 °C) blends by mass through the index the assay table uses
export const viscIndex = v => 41.107 - 49.083 * Math.log10(Math.log10(Math.max(v, 0.3) + 0.8));
export const viscFromIndex = i => 10 ** (10 ** ((41.107 - i) / 49.083)) - 0.8;
// the table has no freeze point; it sits a few degrees above the cloud point
export const FREEZE_ABOVE_CLOUD = 3;

const sig = v => Number.isFinite(v) ? Number(v.toPrecision(5)) : null;

export function parseLibrary(sheets) {
  for (const sheet of sheets) {
    const rows = {}, info = {};
    for (const row of sheet.rows) {
      const cells = new Map(row.map(c => [c.col, c.value]));
      const code = (cells.get('A') || '').match(CODE);
      if (code) rows[code[1] + code[2]] = cells;        // later (adjusted) rows win
      const label = cells.get('B') || '';
      if (/^crude name/i.test(label)) info.name = cells;
      else if (/^source assay file tag/i.test(label)) info.tag = cells;
      else if (/^crude type/i.test(label)) info.type = cells;
      else if (/^calc api/i.test(label)) info.api = cells;
      else if (/^calc spec/i.test(label)) info.sg = cells;
      else if (/^calc sulfur/i.test(label)) info.sulfur = cells;
      else if (/^nominal tan/i.test(label)) info.tan = cells;
    }
    if (!info.name || !rows.VBALLN1 || !rows.WBALLN1) continue;

    const crudes = [], names = new Map(), seen = new Map();
    for (const [col, name] of info.name) {
      if (col === 'A' || col === 'B') continue;
      const p = {};
      for (const [key, prefix] of Object.entries(PROPS)) {
        p[key] = CUTS.map(cut => sig(parseFloat(rows[prefix + cut]?.get(col))));
      }
      const total = p.vol.reduce((s, v) => s + (v || 0), 0);
      if (/^\W*$/.test(name) || Math.abs(total - 1) > 0.02) continue;   // separators and empty columns

      const count = (names.get(name) || 0) + 1;
      names.set(name, count);
      const sg = sig(parseFloat(info.sg?.get(col)));
      const apiValue = sig(parseFloat(info.api?.get(col)));
      const crude = {
        id: 'L:' + col, name: count > 1 ? `${name} (${count})` : name, tag: info.tag?.get(col) || '',
        type: info.type?.get(col) || '', sg, api: apiValue, sulfur: sig(parseFloat(info.sulfur?.get(col))),
        tan: sig(parseFloat(info.tan?.get(col))), p,
      };
      const notes = [];
      if (sg && apiValue && Math.abs(141.5 / sg - 131.5 - apiValue) > 1) notes.push(`API ${apiValue.toFixed(1)} disagrees with SG ${sg.toFixed(3)}`);
      const signature = p.wt.join();
      if (seen.has(signature) && seen.get(signature) !== name) notes.push(`same cut data as ${seen.get(signature)}`);
      else seen.set(signature, name);
      crude.note = notes.join('; ');
      crudes.push(crude);
    }
    if (crudes.length) return crudes;
  }
  return null;
}

// cumulative curve of the library cuts, as [temperature, cum %] points
export function libraryCurve(crude, key) {
  const total = crude.p[key].reduce((s, v) => s + (v || 0), 0);
  const points = [];
  let sum = 0;
  CUTS.forEach((_, i) => {
    sum += (crude.p[key][i] || 0) / total * 100;
    if (i >= 4 && TOPS[i] !== Infinity) points.push([TOPS[i], Math.min(100, sum)]);
  });
  return points;
}

// quality of everything boiling between lo and hi (null = open end)
export function rangeQuality(crude, lo, hi) {
  const p = crude.p;
  const share = CUTS.map((_, i) => {
    if (i < 5) return lo == null ? 1 : 0;                       // C1–C4
    const from = TOPS[i - 1], to = TOPS[i];
    const a = Math.max(from, lo ?? -Infinity), z = Math.min(to, hi ?? Infinity);
    if (to === Infinity) return hi == null ? 1 : 0;
    return Math.max(0, z - a) / (to - from);
  });
  const sum = f => share.reduce((s, k, i) => s + (k > 0 ? k * f(i) : 0), 0);
  // C1–C4 are sulfur-free here: the table has no sulfur rows for them
  const value = (key, i) => key === 's' && i < 5 ? p.s[i] ?? 0 : p[key]?.[i] ?? null;   // crudes saved earlier lack some properties
  const average = (key, basis, need) => {
    const known = sum(i => value(key, i) != null ? p[basis][i] || 0 : 0);
    const all = sum(i => p[basis][i] || 0);
    return known > 0 && known >= need * all ? sum(i => value(key, i) != null ? (p[basis][i] || 0) * value(key, i) : 0) / known : null;
  };
  const vol = sum(i => p.vol[i] || 0);
  if (vol <= 0) return null;
  // light cuts carry no carbon residue, metals or nitrogen: blank means zero there
  const residual = key => sum(i => (p.wt[i] || 0) * (p[key][i] || 0)) / (sum(i => p.wt[i] || 0) || 1);
  const ni = residual('ni'), v = residual('v');
  const known = key => p[key].some(x => x > 0);
  // a zero carbon residue in the vacuum residue means the table has no data
  const hasCcr = known('ccr') && (p.ccr[16] > 0 || (hi != null));
  const positive = x => x > 0.01 ? x : null;
  // temperature of a cold-flow property, blended by volume through its index
  const cold = key => {
    const has = i => value(key, i) != null;
    const known = sum(i => has(i) ? p.vol[i] || 0 : 0);
    if (!(known > 0) || known < 0.6 * vol) return null;
    return coldTemp(sum(i => has(i) ? (p.vol[i] || 0) * coldIndex(value(key, i)) : 0) / known);
  };
  const cloud = cold('cloud');
  const viscosity = () => {
    const has = i => value('visc', i) > 0;
    const known = sum(i => has(i) ? p.wt[i] || 0 : 0);
    if (!(known > 0) || known < 0.6 * sum(i => p.wt[i] || 0)) return null;
    return viscFromIndex(sum(i => has(i) ? (p.wt[i] || 0) * viscIndex(value('visc', i)) : 0) / known);
  };
  return {
    visc: viscosity(),
    sg: sum(i => (p.vol[i] || 0) * (p.sg[i] || 0)) / vol,
    s: average('s', 'wt', 0.8),
    ccr: hasCcr ? residual('ccr') : null,
    metals: known('ni') || known('v') ? ni + v : null,
    n: known('n') ? residual('n') : null,
    ron: positive(average('ron', 'vol', 0.6)),
    cetane: positive(average('cetane', 'vol', 0.6)),
    smoke: positive(average('smoke', 'vol', 0.6)),
    n2a: positive(average('n2a', 'vol', 0.6)),
    olefins: average('olefins', 'vol', 0.6),
    aromatics: average('aromatics', 'vol', 0.6),
    benzene: average('benzene', 'vol', 0.6),
    par: average('par', 'vol', 0.6),
    nap: average('nap', 'vol', 0.6),
    cloud,
    pour: cold('pour'),
    freeze: cloud == null ? null : cloud + FREEZE_ABOVE_CLOUD,
  };
}
