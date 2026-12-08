// AIEH Fatture: proforma, preventivi e fatture. Server locale senza dipendenze, solo su 127.0.0.1.
// Nessun invio a SdI: la fattura si esporta in PDF e XML e si carica a mano sul portale dell'Agenzia delle Entrate.
// La logica sta in lib/engine.mjs (condivisa con la demo nel browser); qui solo rete, file e PDF.
import http from 'node:http';
import { readFileSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, extname } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { load, save, seedIfEmpty, DATA_DIR } from './lib/store.mjs';
import { handle, HttpError } from './lib/engine.mjs';
import { htmlToPdf } from './lib/pdf.mjs';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 4010);
const HOST = process.env.FATTURE_HOST || '127.0.0.1';
// Su un server raggiungibile da internet: FATTURE_HOST=0.0.0.0, FATTURE_USER e FATTURE_PASSWORD (Basic Auth, sempre dietro HTTPS)
// e FATTURE_ALLOWED_HOSTS=nome.dominio.it (anche più nomi, separati da virgola). Senza credenziali il server si rifiuta di partire.
const USER = process.env.FATTURE_USER || '';
const PASSWORD = process.env.FATTURE_PASSWORD || '';
const LOCALE = ['127.0.0.1', '::1', 'localhost'].includes(HOST);
if (!LOCALE && !(USER && PASSWORD)) {
  console.error('Con FATTURE_HOST non locale servono FATTURE_USER e FATTURE_PASSWORD: i dati sono reali, niente accesso aperto.');
  process.exit(1);
}
const EXTRA_HOSTS = (process.env.FATTURE_ALLOWED_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean);
const HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`, ...EXTRA_HOSTS];
const ORIGINS = [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`, ...EXTRA_HOSTS.flatMap((h) => [`https://${h}`, `http://${h}`])];
const uguali = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const autorizzato = (req) => {
  if (!USER) return true;
  const m = /^Basic (.+)$/.exec(req.headers.authorization || '');
  if (!m) return false;
  const [u, ...p] = Buffer.from(m[1], 'base64').toString('utf8').split(':');
  return uguali(u, USER) & uguali(p.join(':'), PASSWORD);
};

// Importazione iniziale dell'archivio reale sul server: FATTURE_ABILITA_IMPORT=1 (da togliere subito dopo) e Basic Auth attivo.
// Con l'importazione abilitata l'archivio parte vuoto, senza dati di fantasia.
const IMPORTA = process.env.FATTURE_ABILITA_IMPORT === '1';
if (!IMPORTA) seedIfEmpty();

const logoDataUrl = () => {
  const f = join(ROOT, 'assets/logo.png');
  return existsSync(f) ? `data:image/png;base64,${readFileSync(f).toString('base64')}` : '';
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 1_000_000) reject(new HttpError(413, 'Richiesta troppo grande'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new HttpError(400, 'JSON non valido'));
      }
    });
  });

const send = (res, status, body, headers = {}) => {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, { 'content-type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json; charset=utf-8' };
const STATIC = {
  '/': 'public/index.html',
  '/app.js': 'public/app.js',
  '/styles.css': 'public/styles.css',
  '/assets/logo.png': 'assets/logo.png',
  '/lib/calc.mjs': 'lib/calc.mjs',
  '/manifest.webmanifest': 'public/manifest.webmanifest',
  '/sw.js': 'public/sw.js',
};
function serveStatic(res, pathname) {
  // icone dell'app: solo nomi semplici in public/icons (nessun percorso con '/' o '..')
  const icona = /^\/icons\/[a-z0-9-]+\.(png|svg)$/.test(pathname) && existsSync(join(ROOT, 'public', pathname)) ? `public${pathname}` : null;
  const rel = icona ?? STATIC[pathname];
  if (!rel) return false;
  res.writeHead(200, { 'content-type': MIME[extname(rel)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(readFileSync(join(ROOT, rel)));
  return true;
}

async function route(req, res) {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const { pathname } = url;
  const method = req.method;

  if (pathname === '/health') return send(res, 200, 'ok');

  // Difesa da pagine web esterne (DNS rebinding / CSRF): solo host consentiti, e per le scritture solo stessa origine.
  if (!HOSTS.includes(req.headers.host)) throw new HttpError(403, 'Host non consentito');
  if (!autorizzato(req)) return send(res, 401, 'Accesso riservato', { 'www-authenticate': 'Basic realm="AIEH Fatture", charset="UTF-8"' });
  if (method !== 'GET' && req.headers.origin && !ORIGINS.includes(req.headers.origin)) throw new HttpError(403, 'Origine non consentita');

  if (method === 'POST' && pathname === '/api/importa-archivio') {
    if (!IMPORTA) throw new HttpError(404, 'Non trovato');
    if (!USER) throw new HttpError(403, 'Importazione consentita solo con Basic Auth attivo');
    const arch = await readBody(req);
    if (!arch.settings || !Array.isArray(arch.clients) || !Array.isArray(arch.docs)) throw new HttpError(422, 'Archivio non valido: servono settings, clients e docs');
    const esistenti = ['settings', 'clients', 'docs'].filter((k) => existsSync(join(DATA_DIR, `${k}.json`)));
    if (esistenti.length) {
      const dest = join(DATA_DIR, `backup-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}`);
      mkdirSync(dest, { recursive: true });
      for (const k of esistenti) copyFileSync(join(DATA_DIR, `${k}.json`), join(dest, `${k}.json`));
    }
    save('settings', arch.settings);
    save('clients', arch.clients);
    save('docs', arch.docs);
    return send(res, 200, { clienti: arch.clients.length, documenti: arch.docs.length, copiaDiSicurezza: esistenti.length > 0 });
  }

  if (method === 'GET' && serveStatic(res, pathname)) return;

  const state = { settings: load('settings'), clients: load('clients', []), docs: load('docs', []) };
  const body = method === 'GET' || method === 'DELETE' ? {} : await readBody(req);
  const r = handle({ method, pathname, query: url.searchParams, body }, state, { logo: logoDataUrl() });
  for (const k of r.dirty) save(k, state[k]);

  if (r.type === 'json') return send(res, r.status, r.body);
  if (r.type === 'html') return send(res, r.status, r.body, { 'content-type': 'text/html; charset=utf-8' });
  if (r.type === 'xml') return send(res, r.status, r.body, { 'content-type': 'application/xml; charset=utf-8', 'content-disposition': `attachment; filename="${r.filename}"` });
  if (r.type === 'pdf') {
    try {
      const pdf = await htmlToPdf(r.body);
      return send(res, 200, pdf, { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${r.filename}"` });
    } catch (e) {
      if (e.code === 'PDF_UNAVAILABLE') throw new HttpError(501, 'PDF diretto non disponibile su questo Mac: usa l’anteprima di stampa (Stampa → Salva come PDF).', { fallback: r.fallback });
      throw e;
    }
  }
}

http
  .createServer(async (req, res) => {
    try {
      await route(req, res);
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      send(res, status, { error: e.message, ...(e.extra || {}) });
    }
  })
  .listen(PORT, HOST, () => console.log(`AIEH Fatture su http://${HOST}:${PORT}`));
