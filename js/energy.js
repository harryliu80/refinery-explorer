// Energy balance of a flowsheet. Pure functions: no DOM.
//
// Fuel is MMBtu/d (lower heating value), power kWh/d, steam lb/d.
import { h2UseOf } from './balance.js';

const BTU_PER_KWH = 3412;                    // electricity as delivered
const HEAT_RATE = 9000;                      // Btu of fuel to make 1 kWh, for unit totals
const MMBTU_PER_MLB = 1.2;                   // boiler fuel per 1,000 lb of steam
export const BTU_SCF = { gas: 1150, h2: 274, ng: 930 };
const COKE = 31.3;                           // MMBtu per tonne
const LB_H2_PER_MMSCF = 5312;
const T_PER_LONG_TON = 1.016;
const M3_PER_BBL = 0.158987;

// net heating value of an oil from its gravity and sulfur (Cragoe), MMBtu per tonne
export function heatingValue(sg, s = 0) {
  return ((46.423 - 8.792 * sg * sg + 3.170 * sg) * (1 - 0.01 * s) + 0.0942 * s) / 1.055056;
}

// table rows are [hydrogen use, fuel, power, steam]; straight lines between them
function byH2(rows, h2) {
  const x = Math.min(rows.at(-1)[0], Math.max(rows[0][0], h2));
  const i = Math.max(1, rows.findIndex(r => r[0] >= x));
  const a = rows[i - 1], z = rows[i], k = (x - a[0]) / (z[0] - a[0]);
  return [1, 2, 3].map(j => a[j] + (z[j] - a[j]) * k);
}

// consumption of one unit on the flowsheet
export function unitEnergy(block, proc, bal, sulfurShare = 0) {
  const e = proc.energy;
  const out = { fuel: 0, coke: 0, power: 0, steam: 0, ng: 0, assumed: !!e?.assumed };
  if (!e) return out;
  const flow = s => bal.flows[`${block.uid}|${s}`]?.v || 0;
  if (e.per === 'h2') {
    const made = flow('Makeup H2'), lb = made * LB_H2_PER_MMSCF;
    out.fuel = lb * e.fuel_btu_lb / 1e6;
    out.power = lb * e.power_lb;
    out.ng = made * e.ng_feed;
    return out;
  }
  if (e.per === 'sulfur') {
    const t = sulfurShare, lt = t / T_PER_LONG_TON;
    out.fuel = t * (e.fuel_t || 0);
    out.power = t * (e.power_t || 0) + lt * (e.power_lt || 0);
    out.steam = lt * (e.steam_lt || 0);
    return out;
  }
  const bbl = e.per === 'product' ? e.streams.reduce((s, x) => s + flow(x), 0) : bal.feed[block.uid] || 0;
  const [fuel, power, steam] = e.by_h2 ? byH2(e.by_h2, h2UseOf(block, proc)) : [e.fuel, e.power, e.steam];
  out.fuel = bbl * fuel;
  out.power = bbl * power;
  out.steam = bbl * steam;
  if (e.power_t_coke) {
    out.power += flow('Pet coke') * e.power_t_coke;
    out.steam += flow('Pet coke') * e.steam_t_coke;
  }
  out.coke = flow('Coke (burned)') * COKE;
  return out;
}

export function energyBalance({ blocks, procById, bal, blend, feeds, sulfur }) {
  const count = pid => blocks.filter(b => b.pid === pid).length;
  const units = blocks.map(b => {
    const proc = procById(b.pid);
    const u = unitEnergy(b, proc, bal, (sulfur?.removed || 0) / count(b.pid));
    u.total = u.fuel + u.coke + u.power * HEAT_RATE / 1e6 + u.steam / 1000 * MMBTU_PER_MLB;
    return { ...u, uid: b.uid, pid: b.pid, label: proc.abbr };
  }).filter(u => u.fuel || u.coke || u.power || u.steam);

  const sum = k => units.reduce((s, u) => s + u[k], 0);
  const fired = sum('fuel'), coke = sum('coke'), power = sum('power'), steam = sum('steam'), ngFeed = sum('ng');
  const boiler = Math.max(0, steam) / 1000 * MMBTU_PER_MLB;

  // refinery gas and spare reformer hydrogen are burned first, natural gas fills the gap
  const pool = id => blend.find(p => p.id === id);
  const gasMade = (pool('fuelgas')?.mmscfd || 0) * BTU_SCF.gas;
  const h2Spare = (pool('h2')?.mmscfd || 0) * BTU_SCF.h2;
  const need = fired + boiler;
  const internal = Math.min(need, gasMade + h2Spare);
  const share = gasMade + h2Spare ? internal / (gasMade + h2Spare) : 0;
  const bought = need - internal, surplusGas = gasMade + h2Spare - internal;
  const fuel = {
    need, boiler, coke, gas: gasMade * share, h2: h2Spare * share, bought, surplus: surplusGas,
    ngFeed, ngFuel: bought / BTU_SCF.ng,
  };

  /* energy in against energy out */
  const oil = f => heatingValue(f.bpd ? f.tpd / (f.bpd * M3_PER_BBL) : 0.86, f.crude ? f.s || 0 : 0) * f.tpd;
  const total = list => list.reduce((s, x) => s + x.mmbtu, 0);
  const inputs = feeds.filter(f => f.bpd).map(f => ({ label: f.label, mmbtu: oil(f) }));
  const crudeEnergy = feeds.filter(f => f.crude).reduce((s, f) => s + oil(f), 0);
  const ngIn = (ngFeed + fuel.ngFuel) * BTU_SCF.ng;
  if (ngIn > 0.5) inputs.push({ label: 'Natural gas', mmbtu: ngIn });
  if (power > 0.5) inputs.push({ label: 'Purchased electricity', mmbtu: power * BTU_PER_KWH / 1e6 });

  const outputs = blend.filter(p => p.liquid || p.id === 'coke').map(p => ({
    label: p.label,
    mmbtu: p.items.reduce((s, i) => s + i.tpd * (p.id === 'coke' ? COKE : heatingValue(i.q?.sg ?? i.sg0 ?? 0.86, i.q?.s || 0)), 0),
  }));
  if (surplusGas > 0.5) outputs.push({ label: 'Surplus fuel gas', mmbtu: surplusGas });
  const inT = total(inputs), productT = total(outputs);
  const used = [{ label: 'Fuel burned in the refinery', mmbtu: need + coke }];
  if (power > 0.5) used.push({ label: 'Electricity used', mmbtu: power * BTU_PER_KWH / 1e6 });
  used.push({ label: 'Losses and unaccounted (balance)', mmbtu: inT - productT - total(used) });

  const use = units.reduce((s, u) => s + u.total, 0);
  const crudeBpd = feeds.filter(f => f.crude).reduce((s, f) => s + f.bpd, 0);
  return {
    units: units.sort((a, z) => z.total - a.total), fired, coke, power, steam, use, fuel,
    perBbl: crudeBpd ? use / crudeBpd * 1000 : null,
    ofCrude: crudeEnergy ? use / crudeEnergy * 100 : null,
    inputs, outputs, used, inT, productT, efficiency: inT ? productT / inT * 100 : null,
  };
}
