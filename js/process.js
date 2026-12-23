// Process detail page with tabs
import { abbrTile, CAT_COLORS } from './app.js';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'yields', label: 'Yields' },
  { id: 'utilities', label: 'Utilities & H₂' },
  { id: 'economics', label: 'Economics' },
];

export function renderProcess(view, titleEl, p, data) {
  titleEl.textContent = p.abbr;

  view.innerHTML = `
    <a class="backlink" href="#/">&larr; All processes</a>
    <div class="detail-head">
      ${abbrTile(p)}
      <div>
        <div class="detail-title">${p.name}</div>
        <div class="detail-sub">${catName(data, p.category)} &middot; Nelson factor ${p.nelson_factor ?? '–'}</div>
      </div>
    </div>
    <div class="chips">${(p.tags || []).map(t => `<span class="chip ghost">${t}</span>`).join('')}</div>
    <div class="tabs" id="tabs">
      ${TABS.map((t, i) => `<button class="tab ${i === 0 ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`).join('')}
    </div>
    <div id="tabContent"></div>`;

  const content = view.querySelector('#tabContent');
  const tabsEl = view.querySelector('#tabs');
  tabsEl.addEventListener('click', e => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    tabsEl.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    content.innerHTML = renderTab(btn.dataset.tab, p);
  });
  content.innerHTML = renderTab('overview', p);
  window.scrollTo(0, 0);
}

function catName(data, id) {
  const c = data.categories.find(c => c.id === id);
  return c ? c.name : id;
}

function renderTab(tab, p) {
  if (tab === 'overview') return tabOverview(p);
  if (tab === 'yields') return tabYields(p);
  if (tab === 'utilities') return tabUtilities(p);
  if (tab === 'economics') return tabEconomics(p);
  return '';
}

/* ---------- Block flow diagram ---------- */
function diagram(p) {
  const color = CAT_COLORS[p.category] || 'var(--accent)';

  // hydrogen chip above the unit
  let h2html = '';
  if (p.hydrogen && p.hydrogen.role === 'consumer') {
    const v = p.hydrogen.value ? `${p.hydrogen.value} ${p.hydrogen.unit || ''}` : 'consumer';
    h2html = `<div class="pfd-vert pfd-h2in"><span class="pfd-chip">H&#8322; ${v}</span><span class="varrow">&#8595;</span></div>`;
  } else if (p.hydrogen && p.hydrogen.role === 'producer') {
    const v = p.hydrogen.value ? `${p.hydrogen.value}` : 'producer';
    h2html = `<div class="pfd-vert pfd-h2out"><span class="varrow">&#8593;</span><span class="pfd-chip">H&#8322; ${v}</span></div>`;
  }

  // feed streams (left)
  const feeds = p.feed.typical.map(f => `
    <div class="pfd-stream">
      <span class="lbl">${f}</span>
      <span class="pfd-arrow"></span>
    </div>`).join('');

  // product streams (right)
  const prods = p.products.map(pr => `
    <div class="pfd-stream">
      <span class="pfd-arrow"></span>
      <span class="lbl">${pr.name}${pr.dest ? `<span class="dest">&rarr; ${pr.dest}</span>` : ''}</span>
    </div>`).join('');

  // first two operating conditions inside the unit box
  let conds = '';
  if (p.operating) {
    conds = Object.entries(p.operating).slice(0, 2)
      .map(([k, v]) => `${k}<br><b>${v}</b>`).join('<br>');
  }

  // utility chips below the unit
  let utils = '';
  if (p.utilities && p.utilities.rows && p.utilities.rows.length) {
    const chips = p.utilities.rows.slice(0, 3)
      .map(r => `<span class="pfd-chip">${r.name}</span>`).join('');
    utils = `<div class="pfd-vert" style="color:var(--warn)"><span class="varrow">&#8593;</span></div>
             <div class="pfd-util-chips">${chips}</div>`;
  }

  return `
    <div class="card">
      <h3>Process flow</h3>
      <div class="pfd">
        ${h2html}
        <div class="pfd-mid">
          <div class="pfd-col pfd-feeds">${feeds}</div>
          <div class="pfd-unitbox" style="border-color:${color}">
            <div class="ua">${p.abbr}</div>
            <div class="un">${p.name}</div>
            ${conds ? `<div class="uc">${conds}</div>` : ''}
          </div>
          <div class="pfd-col pfd-prods">${prods}</div>
        </div>
        ${utils}
      </div>
    </div>`;
}

/* ---------- Overview ---------- */
function tabOverview(p) {
  let html = diagram(p) + `
    <div class="card">
      <h3>Purpose</h3>
      <p>${p.purpose}</p>
      ${p.description.map(d => `<p>${d}</p>`).join('')}
    </div>
    <div class="card">
      <h3>Feed</h3>
      <p>${p.feed.typical.join('; ')}</p>
      ${p.feed.notes ? `<p class="note">${p.feed.notes}</p>` : ''}
    </div>`;

  if (p.operating) {
    html += `<div class="card"><h3>Operating conditions</h3><table class="data"><tbody>`;
    for (const [k, v] of Object.entries(p.operating)) {
      html += `<tr><td>${k}</td><td class="num">${v}</td></tr>`;
    }
    html += `</tbody></table></div>`;
  }

  html += `
    <div class="card">
      <h3>Products</h3>
      <table class="data"><thead><tr><th>Product</th><th>Typical disposition</th></tr></thead><tbody>
      ${p.products.map(pr => `<tr><td>${pr.name}</td><td>${pr.dest || ''}</td></tr>`).join('')}
      </tbody></table>
    </div>`;
  return html;
}

/* ---------- Yields ---------- */
function tabYields(p) {
  if (!p.yields) return `<div class="card"><p>No representative yield table for this unit.</p></div>`;
  const y = p.yields;
  const maxVal = Math.max(...y.rows.map(r => Math.abs(r.value)));
  let html = `
    <div class="card">
      <h3>Representative yields</h3>
      <p class="note" style="margin-top:0;margin-bottom:10px">${y.basis}</p>`;
  for (const r of y.rows) {
    const w = Math.max(2, Math.abs(r.value) / maxVal * 100);
    const color = r.value < 0 ? 'var(--warn)' : 'var(--accent)';
    html += `
      <div class="ybar-row">
        <div class="ybar-label">${r.product}</div>
        <div class="ybar-track"><div class="ybar-fill" style="width:${w}%;background:${color}"></div></div>
        <div class="ybar-val">${r.value}${r.unit || '%'}</div>
      </div>`;
  }
  if (y.note) html += `<p class="note">${y.note}</p>`;
  html += `</div>`;
  if (y.extra) html += `<div class="card"><h3>Notes on yields</h3>${y.extra.map(t => `<p>${t}</p>`).join('')}</div>`;
  return html;
}

/* ---------- Utilities & hydrogen ---------- */
function tabUtilities(p) {
  let html = '';
  if (p.utilities) {
    html += `
      <div class="card">
        <h3>Utility requirements <span style="color:var(--text-dim);font-weight:400">(${p.utilities.per})</span></h3>
        <table class="data"><thead><tr><th>Utility</th><th style="text-align:right">Typical</th></tr></thead><tbody>
        ${p.utilities.rows.map(r => `<tr><td>${r.name}${r.sub ? `<span class="sub">${r.sub}</span>` : ''}</td><td class="num">${r.value} ${r.unit}</td></tr>`).join('')}
        </tbody></table>
        ${p.utilities.note ? `<p class="note">${p.utilities.note}</p>` : ''}
      </div>`;
  }
  if (p.hydrogen) {
    const h = p.hydrogen;
    const roleColor = h.role === 'producer' ? 'var(--ok)' : h.role === 'consumer' ? 'var(--danger)' : 'var(--text-dim)';
    html += `
      <div class="card">
        <h3>Hydrogen balance</h3>
        <div class="stat-row" style="margin-bottom:10px">
          <div class="stat"><div class="k">Role</div><div class="v" style="color:${roleColor};text-transform:capitalize">${h.role}</div></div>
          ${h.value ? `<div class="stat"><div class="k">${h.role === 'producer' ? 'Production' : 'Consumption'}</div><div class="v">${h.value}</div><div class="u">${h.unit}</div></div>` : ''}
        </div>
        ${h.notes ? `<p class="note">${h.notes}</p>` : ''}
      </div>`;
  }
  if (!html) html = `<div class="card"><p>No utility data recorded for this unit.</p></div>`;
  return html;
}

/* ---------- Economics ---------- */
function tabEconomics(p) {
  if (!p.economics) return `<div class="card"><p>No economics data recorded.</p></div>`;
  const e = p.economics;
  let html = `
    <div class="stat-row" style="margin-bottom:12px">
      <div class="stat"><div class="k">Investment (ISBL)</div><div class="v">${e.capex.value}</div><div class="u">${e.capex.unit}</div></div>
      <div class="stat"><div class="k">Nelson factor</div><div class="v" style="color:var(--warn)">${p.nelson_factor ?? '–'}</div><div class="u">vs. crude unit = 1.0</div></div>
      ${e.opex ? `<div class="stat"><div class="k">Direct opex</div><div class="v">${e.opex.value}</div><div class="u">${e.opex.unit}</div></div>` : ''}
      ${e.royalty ? `<div class="stat"><div class="k">Royalty / license</div><div class="v">${e.royalty.value}</div><div class="u">${e.royalty.unit}</div></div>` : ''}
    </div>
    <div class="card">
      <h3>Capital cost</h3>
      <p>${e.capex.notes}</p>
      <p class="note">${e.basis || ''}</p>
    </div>`;
  if (e.opex && e.opex.notes) {
    html += `<div class="card"><h3>Operating cost</h3><p>${e.opex.notes}</p></div>`;
  }
  if (e.drivers) {
    html += `<div class="card"><h3>Main cost drivers</h3><p>${e.drivers}</p></div>`;
  }
  return html;
}
