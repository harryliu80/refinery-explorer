// Stream balance for a flowsheet. Pure functions: no DOM.
//
// Liquids are vol% of the unit's liquid feed (bpd). Gas and hydrogen are
// scf per bbl of feed (MMscf/d). Coke is wt% of feed (t/d).
import { streamQualities, qualityYields } from './quality.js';

const M3_PER_BBL = 0.158987;

export const edgeKey = e => `${e.from}|${e.s}|${e.to}`;

export const isH2Stream = pr => pr.unit === 'h2';

// a yield typed on the unit wins, then one set by feed quality (coker, reformer),
// then the crude assay (CDU/VDU), then the default
export function yieldOf(block, pr, crude, fromQuality) {
  return block.yo?.[pr.short] ?? fromQuality?.[block.uid]?.[pr.short] ?? crude?.[block.pid]?.[pr.short] ?? pr.yield ?? null;
}

export function h2UseOf(block, proc) {
  return block.h2use ?? proc.h2_use ?? 0;
}

// With a crude assay, stream qualities are carried along and some yields follow
// from them, so flows and qualities are solved in turn until they agree.
export function balance(blocks, edges, procById, crude = null) {
  let dyn = {};
  for (let pass = 0; ; pass++) {
    const result = solve(blocks, edges, procById, crude, dyn);
    result.dyn = dyn;
    if (!crude) return result;
    result.quality = streamQualities(blocks, edges, procById, crude, result, (b, pr) => yieldOf(b, pr, crude, dyn));
    const next = qualityYields(blocks, result.quality.feed);
    if (pass >= 4 || JSON.stringify(next) === JSON.stringify(dyn)) return result;
    dyn = next;
  }
}

function solve(blocks, edges, procById, crude, dyn) {
  const byUid = new Map(blocks.map(b => [b.uid, b]));
  const stream = e => procById(byUid.get(e.from).pid).products.find(p => p.short === e.s);
  const liquidIn = new Map(blocks.map(b => [b.uid, []]));
  for (const e of edges) {
    if (stream(e).unit === 'vol') liquidIn.get(e.to).push(e);
  }

  // unit feed: what flows in, or the nameplate capacity for a unit with no liquid inlet.
  // Iterated because of recycle loops (e.g. coker <-> FCC).
  const feed = {};
  for (const b of blocks) feed[b.uid] = liquidIn.get(b.uid).length ? 0 : (b.cap || 0);
  const share = e => (e.share ?? 100) / 100;
  for (let i = 0; i < 80; i++) {
    let change = 0;
    for (const b of blocks) {
      const inlets = liquidIn.get(b.uid);
      if (!inlets.length) continue;
      const v = inlets.reduce((sum, e) =>
        sum + feed[e.from] * (yieldOf(byUid.get(e.from), stream(e), crude, dyn) || 0) / 100 * share(e), 0);
      change = Math.max(change, Math.abs(v - feed[b.uid]));
      feed[b.uid] = v;
    }
    if (change < 0.5) break;
  }

  const flows = {};     // `${uid}|${short}` -> {v, u} or null when not estimated
  for (const b of blocks) {
    for (const pr of procById(b.pid).products) {
      const y = yieldOf(b, pr, crude, dyn), f = feed[b.uid];
      let flow = null;
      if (y != null && f) {
        if (pr.unit === 'vol') flow = { v: f * y / 100, u: 'bpd' };
        else if (pr.unit === 'gas' || pr.unit === 'h2') flow = { v: f * y / 1e6, u: 'MMscf/d' };
        else if (pr.unit === 'wt') flow = { v: f * M3_PER_BBL * pr.sg * y / 100, u: 't/d' };
      }
      flows[`${b.uid}|${pr.short}`] = flow;
    }
  }

  const edgeFlow = {};
  for (const e of edges) {
    const pr = stream(e), f = flows[`${e.from}|${e.s}`];
    if (!isH2Stream(pr)) edgeFlow[edgeKey(e)] = f ? { v: f.v * share(e), u: f.u } : null;
  }

  const h2 = hydrogen(blocks, edges, procById, stream, byUid, feed, flows, edgeFlow);
  return { feed, flows, edgeFlow, h2, fed: new Set(blocks.filter(b => liquidIn.get(b.uid).length).map(b => b.uid)) };
}

// Hydrogen is demand-driven: reformer gas is used first (shared pro rata among
// the consumers it is piped to), the hydrogen plant tops up the shortfall.
function hydrogen(blocks, edges, procById, stream, byUid, feed, flows, edgeFlow) {
  const demand = {}, open = {};
  for (const b of blocks) {
    const use = h2UseOf(b, procById(b.pid));
    if (use && feed[b.uid]) demand[b.uid] = open[b.uid] = feed[b.uid] * use / 1e6;
  }
  const h2Edges = edges.filter(e => isH2Stream(stream(e)));
  for (const e of h2Edges) edgeFlow[edgeKey(e)] = { v: 0, u: 'MMscf/d' };

  // users with no hydrogen plant behind them get reformer gas first
  const backed = new Set(h2Edges.filter(e => byUid.get(e.from).pid === 'h2').map(e => e.to));
  let reformerSupply = 0, reformerUsed = 0;
  for (const b of blocks.filter(x => x.pid !== 'h2')) {
    for (const pr of procById(b.pid).products.filter(isH2Stream)) {
      let left = flows[`${b.uid}|${pr.short}`]?.v || 0;
      reformerSupply += left;
      for (const group of [false, true]) {
        const out = h2Edges.filter(e => e.from === b.uid && backed.has(e.to) === group);
        const want = out.reduce((s, e) => s + (open[e.to] || 0), 0);
        if (!want) continue;
        const part = Math.min(1, left / want);
        for (const e of out) {
          const v = (open[e.to] || 0) * part;
          edgeFlow[edgeKey(e)].v += v;
          if (open[e.to]) open[e.to] -= v;
          reformerUsed += v;
          left -= v;
        }
      }
    }
  }

  let plant = 0, ng = 0;
  for (const b of blocks.filter(x => x.pid === 'h2')) {
    let made = 0;
    for (const e of h2Edges.filter(x => x.from === b.uid)) {
      const v = open[e.to] || 0;
      edgeFlow[edgeKey(e)].v = v;
      if (v) open[e.to] = 0;
      made += v;
    }
    for (const pr of procById(b.pid).products.filter(isH2Stream)) {
      flows[`${b.uid}|${pr.short}`] = { v: made, u: 'MMscf/d' };
    }
    plant += made;
    ng += made * (procById(b.pid).energy?.ng_feed || 0);    // natural gas feed, MMscf/d
  }

  const total = Object.values(demand).reduce((s, v) => s + v, 0);
  const short = Object.values(open).reduce((s, v) => s + v, 0);
  return { demand, total, reformerSupply, reformerUsed, plant, ng, short: short < 0.05 ? 0 : short };
}

/* ---------- split shares ---------- */

const siblings = (edges, e) => edges.filter(x => x.from === e.from && x.s === e.s && x !== e);
const round = v => Math.round(v * 10) / 10;

// a new destination takes what is left of the stream, or an equal cut if nothing is left
export function addLink(edges, from, s, to) {
  const e = { from, s, to, share: 100 };
  const others = siblings(edges, e);
  const used = others.reduce((t, x) => t + x.share, 0);
  if (used < 99.95) e.share = round(100 - used);
  else {
    e.share = round(100 / (others.length + 1));
    for (const x of others) x.share = round(x.share * (100 - e.share) / used);
  }
  edges.push(e);
}

// the remaining destinations keep the same total between them
export function removeLink(edges, e) {
  const others = siblings(edges, e);
  const kept = others.reduce((t, x) => t + x.share, 0);
  if (kept > 0) for (const x of others) x.share = round(x.share * (kept + e.share) / kept);
  else for (const x of others) x.share = round(e.share / others.length);
  edges.splice(edges.indexOf(e), 1);
}

// with two destinations the other one takes the rest; with more, they only give way
export function setShare(edges, e, value) {
  e.share = round(Math.min(100, Math.max(0, value)));
  const others = siblings(edges, e);
  if (others.length === 1) others[0].share = round(100 - e.share);
  else {
    const used = others.reduce((t, x) => t + x.share, 0);
    if (used > 100 - e.share) for (const x of others) x.share = round(x.share * (100 - e.share) / used);
  }
}
