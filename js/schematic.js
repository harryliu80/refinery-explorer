// Equipment schematics for every process, drawn on a 360-unit wide canvas so
// that labels stay legible on a phone.
import { cutOf } from './cuts.js';

const W = 360;
const END = 252;             // product pipes end here; labels start just right of it
const INK = '#263241';
const LIQ = '#3479b8';       // liquid hold-up
const SOFT = '#bcd5ec';      // liquid on trays / in beds
const VAP = '#e9ecf1';
const FEED = '#263241';
const H2C = '#c4447a';

const f = n => +n.toFixed(1);

/* ---------- text ---------- */
function wrap(s, max) {
  const out = [];
  let line = '';
  for (const w of String(s).split(/\s+/)) {
    if (line && (line + ' ' + w).length > max) { out.push(line); line = w; }
    else line = line ? line + ' ' + w : w;
  }
  if (line) out.push(line);
  return out;
}
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function text(x, y, s, cls = 'eq', anchor = 'middle') {
  return String(s).split('\n').map((l, i) =>
    `<text x="${x}" y="${f(y + i * 11)}" class="${cls}" text-anchor="${anchor}">${esc(l)}</text>`).join('');
}

/* ---------- pipes ---------- */
function pipe(pts, { color = INK, arrow = true, dash = false, width = 1.6 } = {}) {
  let svg = `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round"${dash ? ' stroke-dasharray="4 3"' : ''}/>`;
  if (arrow) {
    const [x2, y2] = pts[pts.length - 1], [x1, y1] = pts[pts.length - 2];
    const a = Math.atan2(y2 - y1, x2 - x1), L = 7, H = 3.6;
    const bx = x2 - L * Math.cos(a), by = y2 - L * Math.sin(a);
    svg += `<path d="M${f(x2)} ${f(y2)} L${f(bx - H * Math.sin(a))} ${f(by + H * Math.cos(a))} L${f(bx + H * Math.sin(a))} ${f(by - H * Math.cos(a))}Z" fill="${color}"/>`;
  }
  return svg;
}
const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="2.4" fill="${INK}"/>`;

/* ---------- equipment ---------- */
const OUT = `stroke="${INK}" stroke-width="1.8"`;

function capsulePath(x, y, w, h, d) {
  return `M${x} ${y + d} A${w / 2} ${d} 0 0 1 ${x + w} ${y + d} V${y + h - d} A${w / 2} ${d} 0 0 1 ${x} ${y + h - d} Z`;
}

// tray column: vapor in the rectifying section, liquid tint in the stripping section
function column(x, y, w, h, { split = 0.5, trays = 8 } = {}) {
  const d = Math.min(14, w / 3);
  const top = y + d, bot = y + h - d, mid = top + (bot - top) * split;
  let s = `<path d="${capsulePath(x, y, w, h, d)}" fill="#fff"/>
    <rect x="${x}" y="${f(top)}" width="${w}" height="${f(mid - top)}" fill="${VAP}"/>
    <rect x="${x}" y="${f(mid)}" width="${w}" height="${f(bot - mid)}" fill="${SOFT}"/>`;
  const step = (bot - top) / (trays + 1);
  for (let i = 1; i <= trays; i++) {
    const ty = f(top + step * i), left = i % 2;
    s += `<path d="M${left ? x + 1 : x + w * 0.2} ${ty} H${left ? x + w * 0.8 : x + w - 1}" stroke="${INK}" stroke-width="1" stroke-dasharray="3 2" fill="none"/>`;
  }
  return s + `<path d="${capsulePath(x, y, w, h, d)}" fill="none" ${OUT}/>`;
}

// reactor / tower internals: 'fixed' catalyst bed, 'ebul' ebullated, 'fluid' fluidized, 'pack', 'empty'
function vessel(x, y, w, h, kind = 'fixed') {
  const d = Math.min(12, w / 3);
  const top = y + d, bot = y + h - d, ih = bot - top;
  let s = `<path d="${capsulePath(x, y, w, h, d)}" fill="#fff"/>`;
  const hatch = (hy, hh) => {
    let p = `<rect x="${x}" y="${f(hy)}" width="${w}" height="${f(hh)}" fill="#dfe3ea"/>`;
    for (let yy = hy + 5; yy < hy + hh; yy += 7) {
      for (let xx = x + 5; xx < x + w - 2; xx += 7) {
        p += `<path d="M${f(xx - 2)} ${f(yy - 2)}l4 4m0 -4l-4 4" stroke="#6b7789" stroke-width="0.8" fill="none"/>`;
      }
    }
    return p + `<path d="M${x} ${f(hy)}h${w}M${x} ${f(hy + hh)}h${w}" stroke="${INK}" stroke-width="1" fill="none"/>`;
  };
  const dots = (hy, hh, gap) => {
    let p = '';
    for (let yy = hy + 5, r = 0; yy < hy + hh - 2; yy += gap, r++) {
      for (let xx = x + 5 + (r % 2) * gap / 2; xx < x + w - 3; xx += gap) p += `<circle cx="${f(xx)}" cy="${f(yy)}" r="1.5" fill="${INK}"/>`;
    }
    return p;
  };
  if (kind === 'fixed') s += hatch(top + ih * 0.08, ih * 0.37) + hatch(top + ih * 0.56, ih * 0.37);
  else if (kind === 'pack') s += hatch(top + ih * 0.25, ih * 0.45);
  else if (kind === 'ebul') s += `<rect x="${x}" y="${f(top + ih * 0.2)}" width="${w}" height="${f(ih * 0.8)}" fill="${SOFT}"/>` + dots(top + ih * 0.28, ih * 0.68, 9);
  else if (kind === 'fluid') s += `<rect x="${x}" y="${f(top + ih * 0.45)}" width="${w}" height="${f(ih * 0.55)}" fill="#f3e3c6"/>` + dots(top + ih * 0.48, ih * 0.52, 8);
  return s + `<path d="${capsulePath(x, y, w, h, d)}" fill="none" ${OUT}/>`;
}

// horizontal drum with liquid level
function drum(x, y, w, h, level = 0.5) {
  const r = h / 2, ly = y + h * (1 - level), id = `d${Math.round(x)}-${Math.round(y)}-${Math.round(w)}`;
  const shape = `x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"`;
  return `<clipPath id="${id}"><rect ${shape}/></clipPath><rect ${shape} fill="#fff"/>
    <rect x="${x}" y="${f(ly)}" width="${w}" height="${f(y + h - ly)}" fill="${LIQ}" clip-path="url(#${id})"/>
    <rect ${shape} fill="none" ${OUT}/>`;
}

// vertical separator / surge drum
function vdrum(x, y, w, h, level = 0.35) {
  const d = Math.min(9, w / 3), ly = y + h - h * level;
  return `<path d="${capsulePath(x, y, w, h, d)}" fill="#fff"/>
    <path d="M${x} ${f(ly)} H${x + w} V${y + h - d} A${w / 2} ${d} 0 0 1 ${x} ${y + h - d} Z" fill="${LIQ}"/>
    <path d="${capsulePath(x, y, w, h, d)}" fill="none" ${OUT}/>`;
}

// cooler / condenser / exchanger
function cooler(cx, cy, r = 11) {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" ${OUT}/>
    <path d="M${cx - r} ${cy} h${r * 0.5} l${r * 0.3} ${-r * 0.5} l${r * 0.4} ${r} l${r * 0.3} ${-r * 0.5} h${r * 0.5}" fill="none" stroke="${INK}" stroke-width="1.5"/>`;
}

function furnace(x, y, w, h) {
  const sh = h * 0.25;
  let coil = `M${x} ${y + sh + 9}`;
  const n = 4, seg = (w - 10) / n;
  coil += ` h5`;
  for (let i = 0; i < n; i++) coil += ` l${f(seg / 2)} ${i % 2 ? 8 : -8} l${f(seg / 2)} ${i % 2 ? -8 : 8}`;
  coil += ` h5`;
  return `<path d="M${x} ${y + h} V${y + sh} L${x + w * 0.3} ${y} H${x + w * 0.7} L${x + w} ${y + sh} V${y + h} Z" fill="#fff" ${OUT}/>
    <path d="${coil}" fill="none" stroke="${INK}" stroke-width="1.3"/>
    <path d="M${x + w / 2} ${y + h - 4} c-9 0 -8 -9 -2 -14 c0 5 4 5 4 1 c5 4 8 13 -2 13 Z" fill="#f59e42"/>`;
}

function comp(cx, cy) {
  return `<path d="M${cx + 10} ${cy - 10} L${cx - 9} ${cy - 5} V${cy + 5} L${cx + 10} ${cy + 10} Z" fill="#fff" ${OUT}/>`;
}

// kettle reboiler (as in a textbook distillation sketch)
function reboiler(x, y) {
  const d = `M${x} ${y + 8} h12 l8 -8 h24 a12 12 0 0 1 12 12 v6 a6 6 0 0 1 -6 6 H${x} a6 6 0 0 1 0 -16 Z`;
  return `<path d="${d}" fill="#fff"/>
    <rect x="${x - 2}" y="${y + 14}" width="44" height="9" fill="${LIQ}"/>
    <rect x="${x + 44}" y="${y + 18}" width="10" height="5" fill="${LIQ}"/>
    <path d="M${x + 42} ${y + 11} V${y + 24}" stroke="${INK}" stroke-width="1.4"/>
    <path d="${d}" fill="none" ${OUT}/>`;
}

// condenser + reflux drum on top of a column; returns drawing and take-off points
function overhead(colCx, colTop, colRight, cx) {
  const y = colTop - 20;
  const dx = cx + 16, dy = y + 12;
  const svg = pipe([[colCx, colTop], [colCx, y], [cx - 11, y]]) + cooler(cx, y)
    + pipe([[cx + 11, y], [dx + 17, y], [dx + 17, dy]])
    + drum(dx, dy, 34, 18)
    + pipe([[dx + 17, dy + 18], [dx + 17, dy + 34], [colRight, dy + 34]]) + dot(dx + 17, dy + 34);
  return { svg, vapor: [dx + 34, dy + 9], liquid: [dx + 17, dy + 34] };
}

/* ---------- shared layouts ---------- */

// product outlets leaving a tall column at evenly spread levels, top to bottom
function columnOuts(x, w, y, h, ys, order) {
  const outs = [];
  order.forEach((pi, i) => {
    const ly = ys[i], cx = x + w / 2;
    if (i === 0) outs[pi] = [[cx, y], [cx, ly], [END, ly]];
    else if (i === order.length - 1) outs[pi] = [[cx, y + h], [cx, ly], [END, ly]];
    else outs[pi] = [[x + w, ly], [END, ly]];
  });
  return outs;
}

// heater -> reactor(s) -> cooler -> HP separator (H2 recycle) -> stripper / fractionator
function hydro({ feed, reactors = 1, kind = 'fixed', order, reactorName, columnName }) {
  const n = order.length;
  const step = n >= 5 ? 48 : n === 4 ? 62 : n === 3 ? 94 : 178;
  const ys = order.map((_, i) => 40 + i * step);
  const last = ys[n - 1];
  const colY = 56, colH = Math.max(170, last - 16 - colY);
  const two = reactors === 2;
  const rx = two ? [86, 118] : [100];
  const rw = two ? 24 : 32;
  const sepX = two ? 164 : 160, colX = 204;
  let s = text(2, 176, wrap(feed, 10).join('\n'), 'feed', 'start')
    + pipe([[2, 162 + 0], [50, 162]], { color: FEED, arrow: false })
    + furnace(50, 134, 28, 52) + text(64, 199, 'Heater');
  // hydrogen: makeup joins the recycle loop ahead of the heater
  s += pipe([[2, 30], [36, 30]], { color: H2C }) + text(2, 22, 'H₂ makeup', 'h2', 'start')
    + pipe([[sepX + 12, 70], [sepX + 12, 30], [126, 30]], { color: H2C })
    + comp(116, 30) + text(116, 14, 'Recycle compressor')
    + pipe([[106, 30], [36, 30], [36, 162]], { color: H2C, arrow: false }) + dot(36, 162);
  let from = [64, 134];
  rx.forEach((x, i) => {
    const cx = x + rw / 2;
    if (i === 0) s += pipe([from, [64, 56], [cx, 56], [cx, 70]]);
    else s += pipe([from, [from[0], 232], [x - 5, 232], [x - 5, 56], [cx, 56], [cx, 70]]);
    s += vessel(x, 70, rw, 146, kind);
    if (kind === 'ebul') {
      s += pipe([[x + rw, 200], [x + rw + 3, 200]], { arrow: false });
      s += pipe([[x + rw / 2 - 9, 64], [x + rw / 2 - 3, 74]], { color: '#8a6d1f' });
    }
    from = [cx, 216];
  });
  const lastCx = from[0];
  s += pipe([from, [lastCx, 244], [sepX + 12, 244], [sepX + 12, 162]])
    + cooler((lastCx + sepX + 12) / 2, 244, 9)
    + vdrum(sepX, 70, 24, 92)
    + pipe([[sepX + 24, 146], [colX - 6, 146], [colX - 6, 120], [colX, 120]])
    + column(colX, colY, 24, colH, { trays: Math.round(colH / 24) })
    + text((rx[0] + rx[rx.length - 1] + rw) / 2, 262, reactorName)
    + text(sepX + 12, 96, 'HP\nsep.')
    + text(colX + 12, colY + colH + 58, columnName);
  if (kind === 'ebul') s += text(rx[0] + rw / 2, 50, 'catalyst in', 'eq');
  const outs = columnOuts(colX, 24, colY, colH, ys, order);
  return { s, outs, h: Math.max(284, last + 40, colY + colH + 76) };
}

/* ---------- per-process drawings ---------- */
const DRAW = {
  desalter() {
    let s = text(2, 62, 'Raw crude', 'feed', 'start') + pipe([[2, 80], [58, 80]])
      + text(2, 150, 'Wash\nwater', 'feed', 'start') + pipe([[2, 140], [68, 140], [68, 90]])
      + `<circle cx="68" cy="80" r="10" fill="#fff" ${OUT}/><path d="M61 73l14 14M75 73l-14 14" stroke="${INK}" stroke-width="1.3"/>`
      + text(78, 100, 'Mixer', 'eq', 'start') + pipe([[78, 80], [96, 80]])
      + drum(96, 48, 122, 68, 0.3)
      + `<path d="M116 68H198M116 80H198" stroke="${INK}" stroke-width="1.4" stroke-dasharray="7 4"/>
         <path d="M140 68V40" stroke="#b98a12" stroke-width="1.6"/>`
      + text(140, 36, '⚡ grid') + text(140, 132, 'Electrostatic desalter');
    return { s, h: 186, outs: [
      [[180, 48], [180, 30], [END, 30]],
      [[196, 116], [196, 160], [END, 160]],
    ] };
  },

  cdu() {
    const x = 98, w = 46, y = 62, h = 318;
    const oh = overhead(x + w / 2, y, x + w, 164);
    let s = text(2, 344, 'Desalted\ncrude', 'feed', 'start') + pipe([[2, 328], [52, 328]])
      + furnace(52, 298, 34, 58) + text(69, 370, 'Furnace')
      + pipe([[86, 328], [x, 328]])
      + column(x, y, w, h, { split: 0.62, trays: 13 }) + oh.svg
      + pipe([[62, 392], [112, 392], [112, 374]], { dash: true }) + text(40, 395, 'Steam')
      + text(x + w / 2, y + 150, 'Crude\ncolumn', 'eq strong')
      + text(164, 24, 'Condenser') + text(202, 88, 'Reflux drum', 'eq', 'start');
    // kerosene and diesel side strippers
    const strip = (sy) => pipe([[x + w, sy], [181, sy], [181, sy + 8]]) + vdrum(172, sy + 8, 18, 34);
    s += strip(196) + strip(268) + text(210, 222, 'Side\nstripper');
    return { s, h: 420, outs: [
      [oh.vapor, [222, oh.vapor[1]], [222, 34], [END, 34]],
      [oh.liquid, [oh.liquid[0], 104], [END, 104]],
      [[x + w, 156], [END, 156]],
      [[181, 238], [181, 248], [END, 248]],
      [[181, 310], [181, 320], [END, 320]],
      [[x + w / 2 + 6, y + h - 1], [x + w / 2 + 6, 404], [END, 404]],
    ] };
  },

  vdu() {
    const x = 98, w = 54, y = 70, h = 226;
    let s = text(2, 250, 'Atm.\nresidue', 'feed', 'start') + pipe([[2, 234], [48, 234]])
      + furnace(48, 204, 36, 58) + text(66, 276, 'Furnace') + pipe([[84, 234], [x, 234]])
      + column(x, y, w, h, { split: 0.7, trays: 7 })
      + pipe([[x + w / 2, y], [x + w / 2, 30], [168, 30]])
      + `<path d="M168 20 L190 27 V33 L168 40 Z" fill="#fff" ${OUT}/>` + pipe([[190, 30], [236, 30]], { dash: true })
      + text(214, 22, 'to vacuum') + text(178, 54, 'Ejector')
      + pipe([[62, 310], [112, 310], [112, 292]], { dash: true }) + text(40, 313, 'Steam')
      + text(x + w / 2, 158, 'Vacuum\ncolumn', 'eq strong')
      + cooler(194, 120, 10) + cooler(194, 196, 10);
    return { s, h: 350, outs: [
      [[x + w, 120], [END, 120]],
      [[x + w, 196], [END, 196]],
      [[x + w / 2 + 6, y + h - 1], [x + w / 2 + 6, 326], [END, 326]],
    ] };
  },

  sda() {
    let s = text(2, 82, 'Vacuum\nresidue', 'feed', 'start') + pipe([[2, 112], [80, 112]])
      + column(80, 62, 44, 190, { split: 0.45, trays: 9 }) + text(102, 278, 'Extractor')
      + pipe([[102, 62], [102, 36], [180, 36], [180, 56]])
      + vdrum(164, 56, 32, 74, 0.3) + text(202, 96, 'Solvent\nrecovery', 'eq', 'start')
      + pipe([[180, 130], [180, 144], [END, 144]], { arrow: false })
      + pipe([[196, 74], [208, 74], [208, 18], [176, 18]], { dash: true }) + cooler(164, 18, 10)
      + pipe([[154, 18], [50, 18], [50, 226], [80, 226]], { dash: true }) + text(46, 210, 'Solvent', 'eq', 'end')
      + pipe([[102, 252], [102, 260], [152, 260], [152, 182], [180, 182], [180, 196]])
      + vdrum(166, 196, 28, 58, 0.45) + text(212, 222, 'Pitch\nstripper');
    return { s, h: 300, outs: [
      [[180, 130], [180, 144], [END, 144]],
      [[180, 254], [180, 274], [END, 274]],
    ] };
  },

  visbreaker() {
    const x = 146, w = 38, y = 70, h = 208;
    const oh = overhead(x + w / 2, y, x + w, 196);
    let s = text(2, 244, 'Residue', 'feed', 'start') + pipe([[2, 228], [22, 228]])
      + furnace(22, 200, 34, 56) + text(39, 270, 'Heater')
      + pipe([[56, 228], [68, 228], [68, 262], [92, 262], [92, 238]])
      + vessel(76, 90, 32, 148, 'empty')
      + `<rect x="77" y="150" width="30" height="76" fill="${SOFT}"/>` + text(92, 122, 'Soaker', 'eq strong')
      + pipe([[92, 90], [92, 78], [126, 78], [126, 212], [x, 212]]) + cooler(126, 148, 9) + text(126, 68, 'Quench')
      + column(x, y, w, h, { split: 0.6, trays: 8 }) + oh.svg
      + text(x + w / 2, 318, 'Fractionator');
    return { s, h: 326, outs: [
      [oh.vapor, [248, oh.vapor[1]], [248, 34], [END + 2, 34]],
      [oh.liquid, [oh.liquid[0], 108], [END, 108]],
      [[x + w, 184], [END, 184]],
      [[x + w / 2, y + h], [x + w / 2, 296], [END, 296]],
    ] };
  },

  coker() {
    const x = 150, w = 36, y = 70, h = 200;
    const oh = overhead(x + w / 2, y, x + w, 196);
    const coke = dx => vessel(dx, 120, 30, 132, 'empty')
      + `<rect x="${dx + 1}" y="178" width="28" height="62" fill="#4b5563"/>`;
    let s = text(2, 24, 'Vacuum\nresidue', 'feed', 'start')
      + pipe([[2, 48], [132, 48], [132, 232], [x, 232]])
      + coke(18) + coke(64) + text(56, 86, 'Coke drums')
      + pipe([[33, 120], [33, 94], [116, 94], [116, 206], [x, 206]]) + pipe([[79, 120], [79, 94]], { arrow: false }) + dot(79, 94)
      + pipe([[x + w / 2, y + h], [x + w / 2, 306], [144, 306]])
      + furnace(108, 278, 36, 56) + text(126, 348, 'Heater')
      + pipe([[108, 306], [79, 306], [79, 252]]) + pipe([[79, 270], [33, 270], [33, 252]]) + dot(79, 270)
      + column(x, y, w, h, { split: 0.62, trays: 8 }) + oh.svg
      + text(204, 282, 'Frac-\ntionator');
    return { s, h: 390, outs: [
      [oh.vapor, [248, oh.vapor[1]], [248, 34], [END + 2, 34]],
      [oh.liquid, [oh.liquid[0], 108], [END, 108]],
      [[x + w, 176], [END, 176]],
      [[x + w, 244], [END, 244]],
      [[24, 250], [24, 368], [END, 368]],
    ] };
  },

  fcc() {
    const x = 178, w = 36, y = 56, h = 250;
    let s = vessel(20, 168, 58, 108, 'fluid') + text(49, 162, 'Regenerator')
      + vessel(96, 70, 44, 100, 'fluid') + text(118, 62, 'Reactor')
      // riser and catalyst standpipes
      + pipe([[76, 262], [118, 298], [118, 170]], { color: '#8a6d1f', width: 5, arrow: false })
      + pipe([[96, 148], [62, 176]], { color: '#8a6d1f', width: 4 })
      + text(134, 232, 'Riser', 'eq', 'start')
      + pipe([[2, 318], [118, 318], [118, 296]]) + text(16, 334, 'VGO feed', 'feed', 'start')
      + pipe([[2, 292], [49, 292], [49, 276]], { dash: true }) + text(16, 286, 'Air', 'feed', 'start')
      + pipe([[128, 74], [128, 46], [160, 46], [160, 270], [x, 270]])
      + column(x, y, w, h, { split: 0.68, trays: 10 })
      + text(x + w / 2, 372, 'Main\nfractionator');
    return { s, h: 410, outs: [
      [[x + w / 2, y], [x + w / 2, 30], [END, 30]],
      [[x + w, 84], [END, 84]],
      [[x + w, 142], [END, 142]],
      [[x + w, 222], [END, 222]],
      [[x + w / 2, y + h], [x + w / 2, 326], [END, 326]],
      [[28, 182], [10, 182], [10, 396], [END, 396]],
    ] };
  },

  hcu() {
    return hydro({ feed: 'VGO feed', reactors: 2, order: [0, 1, 2, 3, 4, 5],
      reactorName: 'Hydrotreat + cracking\nreactors', columnName: 'Frac-\ntionator' });
  },
  hoil() {
    return hydro({ feed: 'Vacuum residue', reactors: 2, kind: 'ebul', order: [0, 1, 2, 3, 4, 5],
      reactorName: 'Ebullated-bed\nreactors in series', columnName: 'Frac-\ntionator' });
  },
  rhc() {
    return hydro({ feed: 'Resid feed', order: [0, 1, 2, 3], reactorName: 'Fixed-bed\nreactor', columnName: 'Frac-\ntionator' });
  },
  ards() {
    return hydro({ feed: 'AR / VR feed', reactors: 2, order: [0, 1, 2, 3], reactorName: 'Guard + HDS\nreactors', columnName: 'Frac-\ntionator' });
  },
  nht() {
    return hydro({ feed: 'Naphtha feed', order: [2, 1, 0], reactorName: 'Fixed-bed\nreactor', columnName: 'Stripper' });
  },
  vgoht() {
    return hydro({ feed: 'VGO feed', order: [3, 2, 1, 0], reactorName: 'Fixed-bed\nreactor', columnName: 'Frac-\ntionator' });
  },
  ghds() {
    return hydro({ feed: 'FCC naphtha', order: [1, 0], reactorName: 'Selective HDS\nreactor', columnName: 'Stripper' });
  },
  khds() {
    return hydro({ feed: 'Kerosene feed', order: [1, 0], reactorName: 'Fixed-bed\nreactor', columnName: 'Stripper' });
  },
  dhds() {
    return hydro({ feed: 'Gas oil feed', order: [1, 2, 0], reactorName: 'Fixed-bed\nreactor', columnName: 'Stripper' });
  },

  isom() {
    const x = 184, w = 32, y = 92, h = 154;
    const oh = overhead(x + w / 2, y, x + w, 206);
    let s = text(2, 228, 'Light\nnaphtha', 'feed', 'start') + pipe([[2, 188], [32, 188]])
      + cooler(44, 188, 12) + text(44, 214, 'Heater')
      + pipe([[2, 40], [28, 40], [28, 188]], { color: H2C, arrow: false }) + dot(28, 188) + text(2, 30, 'H₂', 'h2', 'start')
      + pipe([[56, 188], [66, 188], [66, 80], [88, 80], [88, 96]])
      + vessel(74, 96, 28, 122, 'fixed')
      + pipe([[88, 218], [88, 232], [112, 232], [112, 80], [138, 80], [138, 96]])
      + vessel(124, 96, 28, 122, 'fixed')
      + pipe([[138, 218], [138, 232], [166, 232], [166, 168], [x, 168]])
      + text(112, 252, 'Two isomerization\nreactors')
      + column(x, y, w, h, { trays: 6 }) + oh.svg + text(200, 286, 'Stabilizer');
    return { s, h: 296, outs: [
      [[x + w / 2, y + h], [x + w / 2, 266], [END, 266]],
      [oh.liquid, [oh.liquid[0], 144], [END, 144]],
      [oh.vapor, [248, oh.vapor[1]], [248, 44], [END + 2, 44]],
    ] };
  },

  ref() {
    const x = 196, w = 28, y = 108, h = 146;
    let s = text(2, 294, 'HT heavy\nnaphtha', 'feed', 'start') + pipe([[2, 246], [30, 246]])
      + `<rect x="30" y="200" width="112" height="62" rx="6" fill="#fff" ${OUT}/>`
      + `<path d="M38 222 l8 -8 l12 16 l12 -16 l12 16 l12 -16 l12 16 l12 -16 l8 8" fill="none" stroke="${INK}" stroke-width="1.3"/>`
      + `<path d="M86 256c-9 0-8-9-2-14 0 5 4 5 4 1 5 4 8 13-2 13Z" fill="#f59e42"/>`
      + text(86, 276, 'Fired heaters');
    [28, 74, 120].forEach((rx, i) => {
      const cx = rx + 11;
      s += pipe([[cx, 200], [cx, 172]]) + vessel(rx, 90, 22, 82, 'fixed') + text(cx, 186, 'R' + (i + 1), 'eq', 'end');
      if (i < 2) s += pipe([[cx, 90], [cx, 76], [rx + 34, 76], [rx + 34, 200]]);
    });
    s += pipe([[131, 90], [131, 62], [164, 62], [164, 148]]) + cooler(164, 100, 10)
      + vdrum(152, 148, 24, 76, 0.4) + text(164, 238, 'Sep.')
      + pipe([[176, 162], [184, 162], [184, 30], [126, 30]], { color: H2C }) + comp(116, 30)
      + pipe([[106, 30], [12, 30], [12, 246]], { color: H2C, arrow: false }) + dot(12, 246)
      + text(116, 14, 'H₂ recycle compressor')
      + pipe([[164, 224], [164, 290], [188, 290], [188, 190], [x, 190]])
      + column(x, y, w, h, { trays: 6 }) + text(210, 306, 'Stabilizer');
    return { s, h: 316, outs: [
      [[x + w / 2, y + h], [x + w / 2, 272], [END, 272]],
      [[184, 30], [END, 30]],
      [[x + w, 150], [END, 150]],
      [[x + w / 2, y], [x + w / 2, 90], [END, 90]],
    ] };
  },

  alky() {
    const x = 188, w = 32, y = 62, h = 212;
    let s = text(2, 76, 'Olefins +\niC4', 'feed', 'start') + pipe([[2, 106], [28, 106]])
      + cooler(40, 106, 12) + text(40, 130, 'Chiller') + pipe([[52, 106], [66, 106]])
      + drum(66, 86, 82, 42, 0.75)
      + `<path d="M84 107h46M107 70v37M99 114l16 -14" stroke="${INK}" stroke-width="1.6" fill="none"/><circle cx="107" cy="66" r="6" fill="#fff" ${OUT}/>`
      + text(107, 144, 'Acid contactor')
      + pipe([[136, 128], [136, 176]]) + drum(80, 176, 80, 34, 0.55) + text(128, 224, 'Acid settler')
      + pipe([[88, 208], [88, 236], [56, 236], [56, 118], [68, 118]], { dash: true }) + text(56, 250, 'Acid recycle')
      + pipe([[160, 193], [174, 193], [174, 168], [x, 168]])
      + column(x, y, w, h, { trays: 9 })
      + pipe([[232, 118], [232, 48], [136, 48], [136, 87]], { dash: true }) + dot(232, 118) + text(174, 40, 'iC4 recycle')
      + text(204, 326, 'Fractionator');
    return { s, h: 336, outs: [
      [[x + w / 2, y + h], [x + w / 2, 298], [END, 298]],
      [[x + w / 2, y], [x + w / 2, 28], [END, 28]],
      [[x + w, 118], [END, 118]],
    ] };
  },

  poly() {
    const x = 170, w = 34, y = 62, h = 186;
    let s = text(2, 118, 'C3/C4\nolefins', 'feed', 'start') + pipe([[2, 148], [30, 148]])
      + cooler(42, 148, 12) + text(42, 174, 'Heater') + pipe([[54, 148], [64, 148], [64, 62], [96, 62], [96, 76]])
      + vessel(78, 76, 36, 150, 'fixed') + text(96, 262, 'Catalyst\nreactor')
      + pipe([[96, 226], [96, 238], [142, 238], [142, 164], [x, 164]]) + cooler(142, 200, 10)
      + column(x, y, w, h, { trays: 7 }) + text(187, 296, 'Stabilizer');
    return { s, h: 306, outs: [
      [[x + w, 140], [END, 140]],
      [[x + w / 2, y + h], [x + w / 2, 270], [END, 270]],
      [[x + w / 2, y], [x + w / 2, 30], [END, 30]],
    ] };
  },

  ether() {
    const x = 162, w = 40, y = 56, h = 208;
    let s = text(2, 82, 'FCC C4\nstream', 'feed', 'start') + pipe([[2, 112], [50, 112], [50, 84], [92, 84], [92, 98]])
      + text(2, 178, 'Methanol', 'feed', 'start') + pipe([[2, 164], [50, 164], [50, 112]], { arrow: false }) + dot(50, 112)
      + vessel(74, 98, 36, 126, 'fixed') + text(92, 260, 'Guard\nreactor')
      + pipe([[92, 224], [92, 238], [134, 238], [134, 170], [x, 170]])
      + column(x, y, w, h, { trays: 8 })
      + `<rect x="${x + 1}" y="98" width="${w - 2}" height="46" fill="#dfe3ea"/>
         <path d="M${x + 4} 102l32 38M${x + 36} 102l-32 38" stroke="#6b7789" stroke-width="1" fill="none"/>
         <path d="M${x} 98h${w}M${x} 144h${w}" stroke="${INK}" stroke-width="1"/>`
      + text(182, 312, 'Catalytic\ndistillation');
    return { s, h: 334, outs: [
      [[x + w / 2, y + h], [x + w / 2, 284], [END, 284]],
      [[x + w / 2, y], [x + w / 2, 30], [END, 30]],
    ] };
  },

  h2() {
    let s = text(2, 68, 'Natural\ngas', 'feed', 'start') + pipe([[2, 98], [34, 98]])
      + text(2, 150, 'Steam', 'feed', 'start') + pipe([[2, 136], [34, 136]])
      + `<path d="M34 80 L50 62 H86 L102 80 V176 H34 Z" fill="#fff" ${OUT}/>`
      + `<path d="M34 98 H50 V152 H62 V92 H74 V152 H86 V120 H102" fill="none" stroke="${INK}" stroke-width="2"/>`
      + `<path d="M34 136 H50" stroke="${INK}" stroke-width="1.6"/>`
      + `<path d="M68 172c-10 0-9-10-2-15 0 6 4 6 4 1 6 4 9 14-2 14Z" fill="#f59e42"/>`
      + text(68, 192, 'Reformer\nfurnace')
      + pipe([[102, 120], [116, 120], [116, 70], [140, 70], [140, 84]]) + cooler(116, 96, 9)
      + vessel(124, 84, 32, 100, 'pack') + text(140, 200, 'Shift\nreactor')
      + pipe([[140, 184], [140, 190], [160, 190], [160, 172], [180, 172], [180, 160]])
      + vessel(169, 70, 22, 90, 'pack') + vessel(201, 70, 22, 90, 'pack')
      + pipe([[180, 172], [212, 172], [212, 160]], { arrow: false }) + text(196, 210, 'PSA\nadsorbers')
      + pipe([[180, 70], [180, 40], [212, 40], [212, 70]], { arrow: false });
    return { s, h: 262, outs: [
      [[212, 40], [END, 40]],
      [[68, 62], [68, 26], [32, 26], [32, 12], [236, 12], [236, 240], [END, 240]],
    ] };
  },

  gasplant() {
    let s = text(2, 144, 'Off-\ngases', 'feed', 'start') + pipe([[2, 174], [30, 174]])
      + comp(42, 174) + text(42, 200, 'Comp.') + pipe([[52, 174], [66, 174], [66, 206], [82, 206]])
      + column(82, 72, 36, 164, { split: 0.4, trays: 8 }) + text(100, 270, 'Absorber')
      + pipe([[62, 96], [82, 96]], { dash: true }) + text(58, 92, 'Lean oil', 'eq', 'end')
      + pipe([[100, 236], [100, 250], [140, 250], [140, 176], [164, 176]])
      + column(164, 96, 36, 156, { trays: 7 }) + text(177, 268, 'Debutanizer', 'eq', 'end');
    return { s, h: 318, outs: [
      [[200, 126], [END, 126]],
      [[182, 252], [182, 300], [END, 300]],
      [[100, 72], [100, 36], [END, 36]],
    ] };
  },

  amine() {
    let s = text(2, 232, 'Sour\ngas', 'feed', 'start') + pipe([[2, 214], [52, 214]])
      + column(52, 66, 38, 180, { split: 0.35, trays: 9 }) + text(71, 284, 'Absorber')
      + column(170, 108, 38, 138, { split: 0.45, trays: 6 })
      + pipe([[71, 246], [71, 262], [130, 262], [130, 140], [170, 140]]) + text(101, 258, 'Rich amine')
      + pipe([[189, 246], [189, 266], [200, 266]]) + reboiler(200, 252)
      + pipe([[234, 252], [234, 222], [208, 222]]) + text(222, 290, 'Reboiler')
      + pipe([[200, 275], [150, 275], [150, 296], [40, 296], [40, 96], [52, 96]]) + cooler(40, 156, 10)
      + text(96, 310, 'Lean amine') + text(213, 190, 'Regenerator', 'eq', 'start');
    return { s, h: 318, outs: [
      [[71, 66], [71, 32], [END, 32]],
      [[189, 108], [189, 82], [END, 82]],
    ] };
  },

  sru() {
    let s = text(2, 74, 'Acid gas\n+ air', 'feed', 'start') + pipe([[2, 104], [26, 104]])
      + drum(26, 86, 62, 38, 0.15)
      + `<path d="M46 116c-10 0-9-10-2-15 0 6 4 6 4 1 6 4 9 14-2 14Z" fill="#f59e42"/>`
      + text(57, 138, 'Reaction\nfurnace')
      + pipe([[88, 105], [102, 105]]) + cooler(113, 105, 11) + text(113, 84, 'Boiler')
      + pipe([[124, 105], [134, 105]]) + vessel(134, 70, 30, 72, 'fixed')
      + pipe([[164, 105], [174, 105]]) + cooler(185, 105, 11) + pipe([[196, 105], [204, 105]])
      + vessel(204, 70, 30, 72, 'fixed') + text(168, 58, 'Claus converters')
      + pipe([[113, 116], [113, 196]], { dash: true }) + pipe([[185, 116], [185, 196]], { dash: true })
      + pipe([[219, 142], [219, 196]], { dash: true })
      + drum(94, 196, 136, 28, 0.6) + text(162, 240, 'Sulfur pit');
    return { s, h: 290, outs: [
      [[230, 210], [END, 210]],
      [[219, 70], [219, 32], [END, 32]],
      [[105, 113], [90, 128], [90, 266], [END, 266]],
    ] };
  },
};

/* ---------- full diagram ---------- */
export function schematic(p) {
  const d = (DRAW[p.id] || DRAW.poly)();
  let s = d.s, h = d.h;
  p.products.forEach((pr, i) => {
    const pts = d.outs[i];
    if (!pts) return;
    const color = cutOf(pr.name).color;
    s += pipe(pts, { color, width: 2.4 });
    const y = pts[pts.length - 1][1];
    const name = wrap(pr.name, 17);
    const dest = pr.dest ? wrap('→ ' + pr.dest, 21) : [];
    let ty = y + 3.5 - ((name.length - 1) * 11.5 + dest.length * 10) / 2;
    for (const l of name) { s += `<text x="${END + 4}" y="${f(ty)}" class="prod">${esc(l)}</text>`; ty += 11.5; }
    for (const l of dest) { s += `<text x="${END + 4}" y="${f(ty - 0.5)}" class="dest">${esc(l)}</text>`; ty += 10; }
    h = Math.max(h, ty + 4);
  });
  return `<svg class="schem" viewBox="0 0 ${W} ${f(h)}" role="img" aria-label="${esc(p.name)} schematic">${s}</svg>`;
}

/* ---------- small equipment icon (flowsheet blocks, cards) ---------- */
function iconBody(pid) {
  const mini = (x, w) => column(x, 6, w, 36, { trays: 4 });
  switch (pid) {
    case 'cdu': case 'vdu': return mini(13, 14) + cooler(32, 8, 5) + pipe([[20, 6], [20, 2], [32, 2], [32, 3]], { arrow: false })
      + pipe([[27, 16], [38, 16]]) + pipe([[27, 26], [38, 26]]) + pipe([[27, 36], [38, 36]]);
    case 'sda': case 'gasplant': case 'amine': return mini(6, 12) + mini(24, 12) + pipe([[18, 30], [24, 20]]);
    case 'nht': case 'ghds': case 'khds': case 'dhds': case 'vgoht': case 'ards': case 'rhc': case 'poly': case 'ether':
      return vessel(12, 6, 16, 36, 'fixed') + pipe([[20, 1], [20, 6]]) + pipe([[20, 42], [20, 47], [34, 47]]);
    case 'hcu': case 'isom': return vessel(5, 8, 13, 34, 'fixed') + vessel(23, 8, 13, 34, 'fixed') + pipe([[18, 30], [23, 18]]);
    case 'hoil': return vessel(5, 8, 13, 34, 'ebul') + vessel(23, 8, 13, 34, 'ebul') + pipe([[18, 30], [23, 18]]);
    case 'ref': return vessel(2, 10, 10, 30, 'fixed') + vessel(15, 10, 10, 30, 'fixed') + vessel(28, 10, 10, 30, 'fixed');
    case 'coker': return vessel(6, 6, 12, 36, 'empty') + vessel(22, 6, 12, 36, 'empty')
      + `<rect x="7" y="22" width="10" height="16" fill="#4b5563"/><rect x="23" y="22" width="10" height="16" fill="#4b5563"/>`;
    case 'fcc': return vessel(3, 20, 18, 26, 'fluid') + vessel(23, 4, 15, 26, 'fluid')
      + pipe([[20, 40], [30, 46], [30, 30]], { color: '#8a6d1f', width: 2.4, arrow: false });
    case 'visbreaker': return furnace(3, 18, 18, 26) + vessel(25, 6, 12, 38, 'empty');
    case 'h2': return furnace(5, 8, 30, 36);
    case 'desalter': return drum(3, 14, 34, 22, 0.35) + `<path d="M11 22h18M11 27h18" stroke="${INK}" stroke-width="1" stroke-dasharray="4 2"/>`;
    case 'alky': return drum(2, 20, 20, 14, 0.7) + mini(26, 12);
    case 'sru': return drum(2, 10, 18, 14, 0.2) + vessel(24, 6, 13, 24, 'fixed') + drum(5, 34, 30, 11, 0.6);
    default: return mini(13, 14);
  }
}

export function icon(pid) {
  return `<svg class="eq-icon" viewBox="0 0 40 50" aria-hidden="true">${iconBody(pid)}</svg>`;
}
