// Crude selection: import an assay, pick it, and tune the cut points.
// Assays stay in this browser (localStorage); nothing is uploaded.
import { save, load } from './store.js';
import { parseXlsx, parseText, crudeData, DEFAULT_CUTS, CUT_LABELS } from './assay.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const state = () => load('crudes', null) || { list: [], active: null, cuts: DEFAULT_CUTS };

export function activeCrude() {
  const s = state();
  const assay = s.list.find(c => c.id === s.active);
  return assay ? crudeData(assay, s.cuts) : null;
}

export function openCrudeSheet(drawer, { onChange, hasOverrides, resetOverrides }) {
  const { el, close } = drawer(`
    <h3>Crude for CDU / VDU yields</h3>
    <p class="sheet-sub">Assay files are read on this device and kept in this browser only. Nothing is uploaded.</p>
    <div id="crList"></div>
    <label class="btn primary file-btn">Import assay file (.xlsx, .csv)<input type="file" id="crFile" accept=".xlsx,.csv,.txt"></label>
    <details class="more"><summary>Or paste a TBP table</summary>
      <input class="cap-input" id="crName" placeholder="Crude name">
      <textarea class="cap-input" id="crText" rows="6" placeholder="One point per line: temperature °C, cumulative vol%&#10;90  2.0&#10;150  10.5&#10;…"></textarea>
      <button class="btn" id="crAdd">Add crude</button>
    </details>
    <p class="sheet-sub" id="crMsg" role="status"></p>
    <div id="crYields"></div>
    <details class="more"><summary>Cut points (°C)</summary><div id="crCuts">
      ${CUT_LABELS.map((l, i) => `<label class="cut">${l}<input class="share-in" type="number" inputmode="numeric" step="5" data-i="${i}"></label>`).join('')}
      <button class="btn" id="crCutReset">Restore default cut points</button>
    </div></details>
    <div class="sheet-actions"><button class="btn primary" id="crDone">Done</button></div>`);

  const $ = s => el.querySelector(s);
  const msg = (text, bad) => { $('#crMsg').textContent = text; $('#crMsg').classList.toggle('bad', !!bad); };

  const render = () => {
    const s = state();
    const row = (id, name, meta) => `<div class="dest-row ${s.active === id ? 'on' : ''}">
      <button class="pick" data-id="${id ?? ''}" aria-pressed="${s.active === id}"><b>${esc(name)}</b><span>${esc(meta)}</span></button>
      ${id ? `<button class="da" data-del="${id}">Delete</button>` : ''}</div>`;
    $('#crList').innerHTML = row(null, 'Generic crude', 'Built-in default yields') + s.list.map(c => row(c.id, c.name,
      [c.api != null ? `API ${c.api}` : null, c.sulfur != null ? `S ${c.sulfur} wt%` : null, `TBP to ${c.points[c.points.length - 1][0]}°C`].filter(Boolean).join(' · '))).join('');
    el.querySelectorAll('#crCuts input').forEach(input => { input.value = s.cuts[input.dataset.i]; });

    const crude = activeCrude();
    if (!crude) { $('#crYields').innerHTML = ''; return; }
    const table = (title, obj) => `<table class="bal"><thead><tr><th>${title}</th><th>vol%</th></tr></thead><tbody>${Object.entries(obj).map(([k, v]) => `<tr><td>${k}</td><td>${v.toFixed(1)}</td></tr>`).join('')}</tbody></table>`;
    const assay = s.list.find(c => c.id === s.active);
    const first = assay.points[0][0], last = assay.points[assay.points.length - 1][0];
    const notes = [];
    if (s.cuts.some(t => t < first)) notes.push(`Cuts below ${first}°C are interpolated: the assay starts there.`);
    if (s.cuts.some(t => t > last)) notes.push(`The assay ends at ${last}°C: cuts above it count as residue.`);
    $('#crYields').innerHTML = table('CDU, on crude', crude.cdu) + table('VDU, on atm. residue', crude.vdu)
      + (notes.length ? `<p class="sheet-sub">${notes.join(' ')}</p>` : '')
      + (hasOverrides() ? `<p class="sheet-sub">Some CDU/VDU yields were typed by hand and take priority. <button class="btn" id="crReset">Use assay yields</button></p>` : '');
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
      const name = file.name.replace(/\.\w+$/, '').replace(/\s*assay tables?$/i, '').slice(0, 48);
      const found = /\.xlsx$/i.test(file.name) ? await parseXlsx(await file.arrayBuffer()) : { points: parseText(await file.text()) };
      add({ name, points: found.points, wt: found.wt ?? null, api: found.api ?? null, sulfur: found.sulfur ?? null },
        `Read ${found.points.length} TBP points${found.sheet ? ` from “${found.sheet}”` : ''}.`
        + (found.flagged ? ` ${found.flagged} sheets are marked as misbound in this file and were ignored.` : ''));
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

  el.addEventListener('click', ev => {
    const s = state();
    const pick = ev.target.closest('.pick');
    const del = ev.target.closest('[data-del]');
    if (pick) { s.active = pick.dataset.id || null; msg(''); commit(s); }
    else if (del && confirm('Delete this crude from this browser?')) {
      s.list = s.list.filter(c => c.id !== del.dataset.del);
      if (s.active === del.dataset.del) s.active = null;
      commit(s);
    } else if (ev.target.id === 'crReset') { resetOverrides(); render(); }
    else if (ev.target.id === 'crCutReset') { s.cuts = DEFAULT_CUTS; commit(s); }
  });

  $('#crCuts').addEventListener('change', ev => {
    const s = state();
    const cuts = s.cuts.slice();
    cuts[ev.target.dataset.i] = parseFloat(ev.target.value);
    if (cuts.some((t, i) => !Number.isFinite(t) || (i && t <= cuts[i - 1]))) {
      msg('Cut points must rise from one to the next.', true);
      return render();
    }
    s.cuts = cuts;
    msg('');
    commit(s);
  });

  $('#crDone').onclick = close;
  render();
}
