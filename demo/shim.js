// Demo nel browser: stesso motore del server locale, dati di fantasia salvati solo in localStorage.
import { handle, HttpError } from '/lib/engine.mjs';
import { seed } from '/demo-seed.mjs';

const KEY = 'aieh-fatture-demo-v1';
const realFetch = window.fetch.bind(window);
const realOpen = window.open.bind(window);

const toDataUrl = (blob) => new Promise((ok) => Object.assign(new FileReader(), { onload() { ok(this.result); } }).readAsDataURL(blob));
const logo = await toDataUrl(await (await realFetch('/assets/logo.png')).blob());

function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s?.settings) return s;
  } catch {}
  const s = seed();
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
  return s;
}
const persist = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
const reply = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json', ...headers } });

window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.origin);
  if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/doc/')) return realFetch(input, init);
  const state = loadState();
  try {
    const r = handle({ method: (init.method || 'GET').toUpperCase(), pathname: url.pathname, query: url.searchParams, body: init.body ? JSON.parse(init.body) : {} }, state, { logo });
    if (r.dirty.size) persist(state);
    if (r.type === 'json') return reply(r.status, r.body);
    if (r.type === 'html') return reply(r.status, r.body, { 'content-type': 'text/html; charset=utf-8' });
    if (r.type === 'xml') return reply(r.status, r.body, { 'content-type': 'application/xml', 'content-disposition': `attachment; filename="${r.filename}"` });
    return reply(501, { error: 'Nella demo il PDF si salva dall’anteprima: Stampa → Salva come PDF.', fallback: r.fallback });
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return reply(e.status, { error: e.message, ...e.extra });
  }
};

// Le anteprime di stampa si aprono come pagina locale (blob), senza server.
window.open = (u, ...rest) => {
  if (typeof u === 'string' && /^\/doc\/[\w-]+\/print$/.test(u)) {
    window.fetch(u).then((r) => r.text()).then((html) => realOpen(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '_blank'));
    return null;
  }
  return realOpen(u, ...rest);
};

document.body.insertAdjacentHTML('afterbegin', '<div class="demo-bar"><span><b>Demo</b> · dati di fantasia, salvati solo nel tuo browser · nessun invio all’Agenzia delle Entrate</span><button id="demo-reset" type="button">Ripristina demo</button></div>');
document.getElementById('demo-reset').addEventListener('click', () => {
  try { localStorage.removeItem(KEY); } catch {}
  location.hash = '#/';
  location.reload();
});

await import('/app.js');
