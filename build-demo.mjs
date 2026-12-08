// Prepara la cartella statica della demo pubblica (tools/fatture/demo-dist/): stesso motore e stessa interfaccia, dati di fantasia.
// Uso: node tools/fatture/build-demo.mjs
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const out = join(root, 'demo-dist');
const p = (...a) => join(root, ...a);

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'lib'), { recursive: true });
mkdirSync(join(out, 'assets'), { recursive: true });

for (const f of ['calc', 'render', 'xml', 'engine']) cpSync(p('lib', `${f}.mjs`), join(out, 'lib', `${f}.mjs`));
cpSync(p('assets/logo.png'), join(out, 'assets/logo.png'));
mkdirSync(join(out, 'icons'), { recursive: true });
for (const f of ['manifest.webmanifest', 'sw.js']) cpSync(p('public', f), join(out, f));
for (const f of readdirSync(p('public/icons'))) cpSync(p('public/icons', f), join(out, 'icons', f));
cpSync(p('demo/shim.js'), join(out, 'demo-shim.js'));
cpSync(p('demo/seed.mjs'), join(out, 'demo-seed.mjs'));

const patch = (s, from, to) => {
  if (!s.includes(from)) throw new Error(`Testo non trovato per la demo: ${from.slice(0, 50)}`);
  return s.replace(from, to);
};

let app = readFileSync(p('public/app.js'), 'utf8');
app = patch(app, 'Dati salvati solo su questo Mac.', 'Dati di fantasia, salvati solo nel tuo browser.');
app = patch(app, 'Logo: sostituisci il file <code>tools/fatture/assets/logo.png</code>. Font Plus Jakarta Sans, palette scura.', 'Nella versione locale il logo si sostituisce con un file. Font Plus Jakarta Sans, palette scura.');
writeFileSync(join(out, 'app.js'), app);

const css = readFileSync(p('public/styles.css'), 'utf8') + `
.demo-bar{position:sticky;top:0;z-index:100;display:flex;justify-content:space-between;gap:12px;align-items:center;background:var(--accent);color:var(--primary);padding:7px 16px;font-size:13px}
.demo-bar button{background:var(--primary);color:#fff;border:0;border-radius:6px;padding:4px 12px;font-weight:700;cursor:pointer;font-size:12.5px}
.side{top:34px;height:calc(100vh - 34px)}
@media (max-width:900px){.side{top:0;height:auto}}
`;
writeFileSync(join(out, 'styles.css'), css);

let html = readFileSync(p('public/index.html'), 'utf8');
html = patch(html, '<script type="module" src="/app.js"></script>', '<script type="module" src="/demo-shim.js"></script>');
html = patch(html, '<title>AIEH Fatture</title>', '<title>AIEH Fatture · demo</title>\n<meta name="description" content="Demo di un’app per proforma, preventivi e fatture in regime forfettario. Dati di fantasia, nessun invio.">\n<meta name="robots" content="noindex">');
writeFileSync(join(out, 'index.html'), html);

writeFileSync(join(out, 'vercel.json'), JSON.stringify({ headers: [{ source: '/(.*)', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'no-referrer' }] }] }, null, 2) + '\n');

console.log('Demo pronta in', out);
