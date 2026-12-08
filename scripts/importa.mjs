// Importa in data/ un archivio storico (clienti, proforma, fatture) senza duplicare né sovrascrivere.
// Il file da importare contiene dati reali: tienilo in data/ (ignorato da Git), mai nel repository.
// Uso: node scripts/importa.mjs data/import-archivio.json [--prova] [--impostazioni]
//   --impostazioni  sostituisce anche i dati del cedente (sede, contatti, IBAN) con quelli del file; i contatori non scendono mai
//
// Regole di unione:
// - clienti: stesso cliente se coincidono partita IVA o codice fiscale (altrimenti la denominazione); quello già presente non cambia
// - documenti: stesso documento se coincidono tipo, numero e anno; quello già presente non cambia
// - impostazioni: se non esistono, si usano quelle del file; se esistono si aggiornano solo i contatori (mai al ribasso) e i campi vuoti (con --impostazioni anche gli altri campi)
// Prima di scrivere copia data/ in data/backup-AAAAMMGG-HHMMSS/.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, load, save } from '../lib/store.mjs';

const args = process.argv.slice(2);
const prova = args.includes('--prova');
const sovrascriviImpostazioni = args.includes('--impostazioni');
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('Uso: node scripts/importa.mjs <archivio.json> [--prova]');
  process.exit(1);
}
const arch = JSON.parse(readFileSync(file, 'utf8'));

const nome = (c) => (c.denominazione || [c.nome, c.cognome].filter(Boolean).join(' ')).trim().toLowerCase();
const finto = (v) => !v || v === '999999999';
const stessoCliente = (a, b) => (!finto(a.piva) && a.piva === b.piva) || (a.cf && a.cf === b.cf) || (finto(a.piva) && !a.cf && nome(a) === nome(b));
const chiaveDoc = (d) => `${d.tipo}|${d.numero}|${String(d.data).slice(0, 4)}`;

const haSettings = existsSync(join(DATA_DIR, 'settings.json'));
const settings = haSettings ? load('settings') : arch.settings;
const clients = existsSync(join(DATA_DIR, 'clients.json')) ? load('clients') : [];
const docs = existsSync(join(DATA_DIR, 'docs.json')) ? load('docs') : [];

const rep = { clientiNuovi: 0, clientiGiaPresenti: 0, docNuovi: 0, docGiaPresenti: 0, cedenteCompletati: 0, contatori: [] };

// clienti: mappa gli id del file sugli id presenti in archivio
const idDi = new Map();
for (const c of arch.clients || []) {
  const esiste = clients.find((x) => stessoCliente(x, c));
  if (esiste) {
    idDi.set(c.id, esiste.id);
    rep.clientiGiaPresenti++;
  } else {
    clients.push(c);
    idDi.set(c.id, c.id);
    rep.clientiNuovi++;
  }
}

const presenti = new Map(docs.map((d) => [chiaveDoc(d), d]));
for (const d of arch.docs || []) {
  const esiste = presenti.get(chiaveDoc(d));
  if (esiste) {
    rep.docGiaPresenti++;
    // L'unica aggiunta ammessa su un documento presente: l'intestazione del cedente com'era all'emissione.
    if (d.cedenteSnap && !esiste.cedenteSnap && esiste.tipo !== 'proforma') {
      esiste.cedenteSnap = d.cedenteSnap;
      rep.cedenteCompletati++;
    }
    continue;
  }
  const nuovo = { ...d, clienteId: idDi.get(d.clienteId) || d.clienteId };
  if (nuovo.clienteSnap) nuovo.clienteSnap = { ...nuovo.clienteSnap, id: nuovo.clienteId };
  docs.push(nuovo);
  presenti.set(chiaveDoc(d), nuovo);
  rep.docNuovi++;
}
docs.sort((a, b) => String(a.data).localeCompare(String(b.data)));

if (haSettings && arch.settings) {
  for (const [k, v] of Object.entries(arch.settings)) {
    if (k === 'contatori') continue;
    if (sovrascriviImpostazioni || settings[k] === undefined || settings[k] === '') settings[k] = v;
  }
  settings.contatori ||= {};
  for (const [k, v] of Object.entries(arch.settings.contatori || {})) {
    const cur = settings.contatori[k];
    if (typeof v === 'number') {
      if (!(cur >= v)) { settings.contatori[k] = v; rep.contatori.push(`${k}: ${cur ?? '—'} → ${v}`); }
    } else if (!cur || cur.anno < v.anno || (cur.anno === v.anno && cur.ultimo < v.ultimo)) {
      settings.contatori[k] = { ...v };
      rep.contatori.push(`${k}: ${cur ? `${cur.ultimo}/${cur.anno}` : '—'} → ${v.ultimo}/${v.anno}`);
    }
  }
}

console.log(`Clienti: ${rep.clientiNuovi} nuovi, ${rep.clientiGiaPresenti} già presenti`);
console.log(`Documenti: ${rep.docNuovi} nuovi, ${rep.docGiaPresenti} già presenti`);
if (rep.cedenteCompletati) console.log(`Intestazione del cedente aggiunta a ${rep.cedenteCompletati} documenti già presenti`);
console.log(`Contatori aggiornati: ${rep.contatori.join('; ') || 'nessuno'}`);
if (prova) {
  console.log('Prova: nulla è stato scritto.');
  process.exit(0);
}

const esistenti = ['settings', 'clients', 'docs'].filter((k) => existsSync(join(DATA_DIR, `${k}.json`)));
if (esistenti.length) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dest = join(DATA_DIR, `backup-${stamp}`);
  mkdirSync(dest, { recursive: true });
  for (const k of esistenti) copyFileSync(join(DATA_DIR, `${k}.json`), join(dest, `${k}.json`));
  console.log(`Copia di sicurezza: ${dest}`);
}
save('settings', settings);
save('clients', clients);
save('docs', docs);
console.log('Fatto.');
