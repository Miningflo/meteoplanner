// "Official products": deep links only. Nothing is fetched from skeyes, no credentials are stored.
// ops.skeyes.be requires a login and its deep-link structure has NOT been verified, so every skeyes entry points to the
// product index by default; paste a deep link you know into the field and it is remembered in this browser.
const KEY = 'meteoplanner.products.v1';

export interface Product { id: string; label: string; url: string; note: string }

const SKEYES = 'https://ops.skeyes.be';
export const PRODUCTS: Product[] = [
  { id: 'sk-metar', label: 'skeyes — METAR / TAF', url: SKEYES, note: 'login · index' },
  { id: 'sk-gamet', label: 'skeyes — GAMET', url: SKEYES, note: 'login · index' },
  { id: 'sk-airmet', label: 'skeyes — AIRMET / SIGMET', url: SKEYES, note: 'login · index' },
  { id: 'sk-sigwx', label: 'skeyes — Low Level SIGWX', url: SKEYES, note: 'login · index' },
  { id: 'sk-balloon', label: 'skeyes — Ballooning bulletin', url: SKEYES, note: 'login · index' },
  { id: 'sk-radar', label: 'skeyes — Radar', url: SKEYES, note: 'login · index' },
  { id: 'sk-sat', label: 'skeyes — Satellite', url: SKEYES, note: 'login · index' },
  { id: 'sk-model', label: 'skeyes — model charts, soundings, cross-sections', url: SKEYES, note: 'login · index' },
  { id: 'awc', label: 'aviationweather.gov (open METAR/TAF/SIGMET)', url: 'https://aviationweather.gov/', note: 'open · site index' },
  { id: 'ogimet', label: 'Ogimet (GRAMET, for comparison)', url: 'https://www.ogimet.com/', note: 'open · site index' },
  { id: 'autorouter', label: 'autorouter (GRAMET, for comparison)', url: 'https://www.autorouter.aero/', note: 'login · site index' },
  { id: 'rainviewer', label: 'RainViewer (radar)', url: 'https://www.rainviewer.com/', note: 'open · site index' },
  { id: 'eumetview', label: 'EUMETSAT view (satellite)', url: 'https://view.eumetsat.int/', note: 'open · site index' },
];

function overrides(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>; } catch { return {}; }
}

const isHttp = (u: string) => /^https:\/\//i.test(u);

export function renderProducts(el: HTMLElement) {
  const ov = overrides();
  el.innerHTML = '';
  const grid = document.createElement('div'); grid.className = 'prod';
  for (const p of PRODUCTS) {
    const a = document.createElement('a'); a.target = '_blank'; a.rel = 'noopener noreferrer';
    const set = (u: string) => { a.href = isHttp(u) ? u : p.url; a.textContent = `${p.label}`; a.title = a.href; };
    set(ov[p.id] ?? p.url);
    const wrap = document.createElement('div'); const sm = document.createElement('small'); sm.textContent = ov[p.id] ? 'your deep link' : p.note; wrap.append(a, document.createElement('br'), sm);
    const inp = document.createElement('input'); inp.type = 'url'; inp.placeholder = 'paste a deep link to use instead (https://…)'; inp.value = ov[p.id] ?? '';
    inp.addEventListener('change', () => {
      const o = overrides();
      if (inp.value && isHttp(inp.value)) o[p.id] = inp.value; else { delete o[p.id]; inp.value = ''; }
      try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* storage unavailable */ }
      renderProducts(el);
    });
    grid.append(wrap, inp);
  }
  el.append(grid);
  const n = document.createElement('p'); n.className = 'note';
  n.textContent = 'ops.skeyes.be needs a login and its deep links have not been verified, so skeyes entries open the index. Links to other sites are site indexes, not verified deep links.';
  el.append(n);
}
