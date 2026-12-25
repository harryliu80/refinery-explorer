// Crude selection: import an assay or an assay library, pick a crude, tune the cuts.
// Assays stay in this browser (localStorage); nothing is uploaded.
import { save, load } from './store.js';
import { parseXlsx, parseText, crudeData, DEFAULT_CUTS, LIB_CUTS, CUT_LABELS } from './assay.js';
import { api, fmtSulfur } from './quality.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const state = () => ({ list: [], lib: [], active: null, cuts: null, libCuts: null, ...load('crudes', {}) });
const find = (s, id) => [...s.list, ...s.lib].find(c => c.id === id);
const cutsOf = (s, assay) => assay.p ? s.libCuts || LIB_CUTS : s.cuts || DEFAULT_CUTS;

export function activeCrude() {
  const s = state();
  const assay = find(s, s.active);
  return assay ? crudeData(assay, cutsOf(s, assay)) : null;
}

// every assay kept in this browser, the one in use and the cut points of table assays
export function allCrudes() {
  const s = state();
  return { list: [...s.list, ...s.lib], active: s.active, cuts: s.libCuts };
}

export function setActiveCrude(id) {
  save('crudes', { ...state(), active: id });
}

// reads an assay file into this browser; returns a sentence describing what was read
export async function importAssayFile(file) {
  const found = /\.xlsx$/i.test(file.name) ? await parseXlsx(await file.arrayBuffer()) : { points: parseText(await file.text()) };
  const s = state();
  if (found.library) {
    s.lib = found.library;
    if (!find(s, s.active)) s.active = null;
    save('crudes', s);
    if (!state().lib.length) throw new Error('This browser has no room to keep the library.');
    const flagged = found.library.filter(x => x.note).length;
    return `Loaded ${found.library.length} crudes.` + (flagged ? ` ${flagged} have a data warning.` : '');
  }
  const name = file.name.replace(/\.\w+$/, '').replace(/\s*assay tables?$/i, '').slice(0, 48);
  const id = 'c' + Date.now().toString(36);
  s.list.push({ id, name, points: found.points, wt: found.wt ?? null, api: found.api ?? null, sulfur: found.sulfur ?? null });
  s.active = id;
  save('crudes', s);
  return `Read ${found.points.length} TBP points${found.sheet ? ` from “${found.sheet}”` : ''}.`
    + (found.flagged ? ` ${found.flagged} sheets are marked as misbound in this file and were ignored.` : '');
}

const meta = c => [
  c.api != null ? `API ${Number(c.api).toFixed(1)}` : null,
  c.sulfur != null ? `S ${Number(c.sulfur).toFixed(2)} wt%` : null,
  c.tag || null,
  c.points ? `TBP to ${c.points[c.points.length - 1][0]}°C` : null,
].filter(Boolean).join(' · ');

function yieldTable(title, yields, q) {
  return `<table class="bal"><thead><tr><th>${title}</th><th>vol%</th><th>API</th><th>Sulfur</th></tr></thead><tbody>${
    Object.entries(yields).map(([k, v]) => `<tr><td>${k}</td><td>${v.toFixed(1)}</td><td>${q[k]?.sg ? api(q[k].sg).toFixed(1) : '–'}</td><td>${q[k]?.s != null ? fmtSulfur(q[k].s) : '–'}</td></tr>`).join('')
  }</tbody></table>`;
}

export function openCrudeSheet(drawer, { onChange, hasOverrides, resetOverrides }) {
  const { el, close } = drawer(`
    <h3>Choose a crude</h3>
    <p class="sheet-sub">Assay files are read on this device and kept in this browser only. Nothing is uploaded.</p>
    <label class="btn primary file-btn">Import assay file (.xlsx, .csv)<input type="file" id="crFile" accept=".xlsx,.csv,.txt"></label>
    <p class="sheet-sub" id="crMsg" role="status"></p>
    <input class="cap-input" id="crSearch" type="search" placeholder="Search crude name or tag" aria-label="Search crudes">
    <div id="crList" class="cr-list"></div>
    <div id="crYields"></div>
    <details class="more"><summary>Paste a TBP table instead</summary>
      <input class="cap-input" id="crName" placeholder="Crude name">
      <textarea class="cap-input" id="crText" rows="6" placeholder="One point per line: temperature °C, cumulative vol%&#10;90  2.0&#10;150  10.5&#10;…"></textarea>
      <button class="btn" id="crAdd">Add crude</button>
    </details>
    <details class="more"><summary>Cut points (°C)</summary><div id="crCuts">
      ${CUT_LABELS.map((l, i) => `<label class="cut">${l}<input class="share-in" type="number" inputmode="numeric" step="5" data-i="${i}"></label>`).join('')}
      <button class="btn" id="crCutReset">Restore default cut points</button>
    </div></details>
    <button class="btn danger" id="crDrop" style="display:none"></button>
    <div class="sheet-actions"><button class="btn primary" id="crDone">Done</button></div>`);

  const $ = s => el.querySelector(s);
  const msg = (text, bad) => { $('#crMsg').textContent = text; $('#crMsg').classList.toggle('bad', !!bad); };

  const renderList = () => {
    const s = state();
    const words = $('#crSearch').value.trim().toLowerCase();
    const row = (id, name, info, note) => `<div class="dest-row ${s.active === id ? 'on' : ''}">
      <button class="pick" data-id="${esc(id ?? '')}" aria-pressed="${s.active === id}"><b>${esc(name)}</b><span>${esc(info)}</span>${note ? `<span class="note">Check data: ${esc(note)}</span>` : ''}</button></div>`;
    const all = [...s.list, ...s.lib].filter(c => !words || `${c.name} ${c.tag || ''}`.toLowerCase().includes(words));
    $('#crList').innerHTML = (words ? '' : row(null, 'Generic crude', 'Built-in default yields, no qualities'))
      + all.map(c => row(c.id, c.name, meta(c), c.note)).join('')
      + (words && !all.length ? '<p class="sheet-sub">No crude matches.</p>' : '');
  };

  const render = () => {
    const s = state();
    renderList();
    const assay = find(s, s.active);
    const cuts = assay ? cutsOf(s, assay) : s.cuts || DEFAULT_CUTS;
    el.querySelectorAll('#crCuts input').forEach(input => { input.value = cuts[input.dataset.i]; });
    const drop = $('#crDrop');
    drop.style.display = assay ? '' : 'none';
    if (assay) drop.textContent = s.lib.some(x => x.id === assay.id) ? `Remove the crude library (${s.lib.length})` : 'Delete this crude';

    const crude = activeCrude();
    if (!crude) { $('#crYields').innerHTML = ''; return; }
    const notes = [];
    if (assay.points) {
      const first = assay.points[0][0], last = assay.points[assay.points.length - 1][0];
      if (cuts.some(t => t < first)) notes.push(`Cuts below ${first}°C are interpolated: the assay starts there.`);
      if (cuts.some(t => t > last)) notes.push(`The assay ends at ${last}°C: cuts above it count as residue.`);
    }
    $('#crYields').innerHTML = `<div class="dest-k">Yields: ${esc(crude.name)}</div>`
      + yieldTable('CDU, on crude', crude.cdu, crude.q.cdu) + yieldTable('VDU, on atm. residue', crude.vdu, crude.q.vdu)
      + (notes.length ? `<p class="sheet-sub">${notes.join(' ')}</p>` : '')
      + (hasOverrides() ? `<p class="sheet-sub">Some yields were typed by hand and take priority. <button class="btn" id="crReset">Use assay yields</button></p>` : '');
  };

  const commit = s => { save('crudes', s); onChange(); render(); };

  const add = (assay, note) => {
    const s = state();
    const id = 'c' + Date.now().toString(36);
    s.list.push({ id, ...assay });
    s.active = id;
    commit(s);
    msg(note);
  };

  $('#crFile').addEventListener('change', async ev => {
    const file = ev.target.files[0];
    if (!file) return;
    msg('Reading…');
    try {
      const text = await importAssayFile(file);
      onChange();
      render();
      msg(state().lib.length && /^Loaded/.test(text) ? text.replace('.', '. Search, then click one.') : text);
    } catch (e) { msg(e.message || 'Could not read this file.', true); }
    ev.target.value = '';
  });

  $('#crAdd').onclick = () => {
    try {
      const points = parseText($('#crText').value);
      add({ name: $('#crName').value.trim() || 'Pasted crude', points, wt: null, api: null, sulfur: null }, `Added ${points.length} TBP points.`);
      $('#crText').value = '';
    } catch (e) { msg(e.message, true); }
  };

  $('#crSearch').addEventListener('input', renderList);

  el.addEventListener('click', ev => {
    const s = state();
    const pick = ev.target.closest('.pick');
    if (pick) { s.active = pick.dataset.id || null; msg(''); commit(s); }
    else if (ev.target.id === 'crDrop') {
      const assay = find(s, s.active);
      const inLib = !!assay && s.lib.some(x => x.id === assay.id);
      if (!assay || !confirm(inLib ? 'Remove the whole crude library from this browser?' : 'Delete this crude from this browser?')) return;
      if (inLib) s.lib = [];
      else s.list = s.list.filter(c => c.id !== assay.id);
      s.active = null;
      commit(s);
    } else if (ev.target.id === 'crReset') { resetOverrides(); render(); }
    else if (ev.target.id === 'crCutReset') { s.cuts = null; s.libCuts = null; commit(s); }
  });

  $('#crCuts').addEventListener('change', ev => {
    const s = state();
    const assay = find(s, s.active);
    const key = assay?.p ? 'libCuts' : 'cuts';
    const cuts = [...el.querySelectorAll('#crCuts input')].map(i => parseFloat(i.value));
    if (cuts.some((t, i) => !Number.isFinite(t) || (i && t <= cuts[i - 1]))) {
      msg('Cut points must rise from one to the next.', true);
      return render();
    }
    s[key] = cuts;
    msg('');
    commit(s);
  });

  $('#crDone').onclick = close;
  render();
}
