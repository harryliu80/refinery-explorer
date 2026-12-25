// App shell: routing + data loading
import { renderProcess } from './process.js';
import { renderFlowsheet } from './flowsheet.js';
import { renderBench } from './bench.js';
import { icon } from './schematic.js';

let DATA = null;

export async function getData() {
  if (DATA) return DATA;
  const res = await fetch('data/processes.json', { cache: 'no-store' });
  DATA = await res.json();
  return DATA;
}

export const CAT_COLORS = {
  separation: 'var(--cat-separation)',
  conversion: 'var(--cat-conversion)',
  upgrading: 'var(--cat-upgrading)',
  treating: 'var(--cat-treating)',
  support: 'var(--cat-support)',
};

export function abbrTile(p, extraClass = '') {
  return `<span class="proc-abbr ${extraClass}" style="--cat:${CAT_COLORS[p.category] || 'var(--cat-support)'}">${icon(p.id)}<span class="ab">${p.abbr}</span></span>`;
}

const view = document.getElementById('view');
const titleEl = document.getElementById('appbarTitle');

function setNav(name) {
  document.querySelectorAll('.nav-item').forEach(a => {
    a.classList.toggle('active', a.dataset.nav === name);
  });
}

async function renderHome() {
  const data = await getData();
  titleEl.textContent = 'Refinery Process Explorer';
  view.className = 'view';
  setNav('home');

  const cats = data.categories;
  let html = '';
  for (const cat of cats) {
    const procs = data.processes.filter(p => p.category === cat.id);
    if (!procs.length) continue;
    html += `<h2 class="section">${cat.name}</h2><div class="proc-grid">`;
    for (const p of procs) {
      html += `
        <a class="proc-card" href="#/process/${p.id}">
          ${abbrTile(p)}
          <div class="proc-card-body">
            <div class="proc-card-name">${p.name}</div>
            <div class="proc-card-purpose">${p.purpose}</div>
          </div>
          <div class="proc-card-nci">
            <span class="nci-value">${p.nelson_factor ?? '–'}</span>
            <span class="nci-badge">NCI</span>
          </div>
        </a>`;
    }
    html += `</div>`;
  }
  view.innerHTML = html;
  window.scrollTo(0, 0);
}

async function renderAbout() {
  const data = await getData();
  titleEl.textContent = 'About';
  view.className = 'view about';
  setNav('about');
  view.innerHTML = `
    <div class="card">
      <h3>Data source</h3>
      <p>${data.meta.source}</p>
      <p class="note">${data.meta.cost_basis}</p>
    </div>
    <div class="card">
      <h3>Nelson Complexity Index</h3>
      <p>Each process carries a Nelson complexity factor: its capital cost intensity relative to
      atmospheric crude distillation (factor = 1.0). A refinery's complexity index is the
      capacity-weighted sum of the factors of all its units divided by crude distillation capacity.
      Simple hydroskimming refineries score ~2&ndash;4; deep-conversion coking refineries score 9&ndash;13+.</p>
      <p class="note">Build a configuration in the Flowsheet tab and the complexity index is computed live from the unit capacities you enter.</p>
    </div>
    <div class="card">
      <h3>How to use</h3>
      <p>1. Browse each process: feed, product yields, utility consumption, hydrogen balance, operating cost and investment.</p>
      <p>2. In the Flowsheet tab, add units or load a preset. Click a product stream to choose where it goes, or drag its dot onto another unit. A stream can be split between several units by percentage. Scroll to move the drawing, Cmd/Ctrl + scroll to zoom, and press Delete to remove a selected link. The flowsheet is kept in this browser as you work; use <b>Save / load</b> to keep named cases or save one to a file.</p>
      <p>3. Flows are computed from the crude capacity, each unit's yields and the split percentages. Click a stream to change its yield; click a unit to change capacity or hydrogen use.</p>
      <p>4. Click <b>Crude</b> to import an assay file (a single TBP assay, or a table with one crude per column) and pick a crude. CDU and VDU yields are cut from its distillation curve, and its qualities (gravity, sulfur, carbon residue, metals, octane, cetane) are carried stream by stream. Coker yields follow the feed carbon residue and reformate yield follows feed N+2A. The file is read on your device and never uploaded.</p>
      <p>5. In the results panel beside the flowsheet: finished product quality (gasoline sulfur, olefins, aromatics and benzene; diesel cetane index and pour point; jet freeze and smoke point; fuel oil sulfur and viscosity) against typical specifications, product blending, hydrogen balance, material balance and energy balance. The hydrogen plant runs on natural gas.</p>
      <p>6. In <b>Assay benchmarking</b>, tick up to six crudes from your assay table to compare whole-crude quality, cut yields and the key qualities of each cut against the table median.</p>
      <p class="note">These are screening estimates, not a rigorous simulation. Utility consumption in the energy balance follows the 5th edition of the book. Many default yields and hydrogen consumptions are typical assumptions rather than book values (each stream says which). Gas plant, amine and sulfur unit outputs are not estimated.</p>
    </div>`;
  window.scrollTo(0, 0);
}

async function route() {
  const hash = location.hash || '#/';
  const data = await getData();

  if (hash.startsWith('#/process/')) {
    const id = hash.split('/')[2];
    const p = data.processes.find(x => x.id === id);
    if (p) {
      setNav('home');
      view.className = 'view detail';
      renderProcess(view, titleEl, p, data);
      return;
    }
  }
  if (hash.startsWith('#/flowsheet')) {
    setNav('flowsheet');
    view.className = 'view fullbleed';
    renderFlowsheet(view, titleEl, data);
    return;
  }
  if (hash.startsWith('#/assays')) {
    setNav('assays');
    view.className = 'view benchmark';
    renderBench(view, titleEl);
    return;
  }
  if (hash.startsWith('#/about')) { renderAbout(); return; }
  renderHome();
}

window.addEventListener('hashchange', route);
route();
