// Prove senza rete e senza SdI: calcoli, motore, XML valido contro l'XSD ufficiale.
// Se esistono i dati reali (lib/seed.local.mjs) e i PDF originali in ~/Downloads, confronta anche importi e date dei PDF generati.
// Uso: node test/run.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.FATTURE_DATA_DIR = mkdtempSync(join(tmpdir(), 'fatture-test-'));
const { load, seedIfEmpty, haDatiReali } = await import('../lib/store.mjs');
const { calcDoc, calcRiga } = await import('../lib/calc.mjs');
const { renderDoc } = await import('../lib/render.mjs');
const { buildXml } = await import('../lib/xml.mjs');
const { handle } = await import('../lib/engine.mjs');

seedIfEmpty();
const settings = load('settings');
const clients = load('clients');
const docs = load('docs');
const XSD = fileURLToPath(new URL('../xsd/Schema_VFPR12_v1.2.3.locale.xsd', import.meta.url));
const tmp = (nome, testo) => {
  const f = join(process.env.FATTURE_DATA_DIR, nome);
  writeFileSync(f, testo);
  return f;
};

let ok = 0;
const check = (nome, fn) => {
  try {
    fn();
    ok++;
    console.log(`  ok   ${nome}`);
  } catch (e) {
    console.log(`  FAIL ${nome}\n       ${e.message.split('\n')[0]}`);
    process.exitCode = 1;
  }
};
const xsdValido = (xml, nome) => {
  if (!existsSync(XSD)) throw new Error('XSD non trovato in xsd/');
  try {
    execFileSync('xmllint', ['--noout', '--schema', XSD, tmp(nome, xml)], { stdio: 'pipe' });
  } catch (e) {
    throw new Error(String(e.stderr).split('\n').slice(0, 2).join(' | '));
  }
};

console.log('Calcoli');
check('sconto % e € per riga', () => {
  assert.equal(calcRiga({ importo: 1000, quantita: 1, sconto: { tipo: '%', valore: 10 } }).totale, 900);
  assert.equal(calcRiga({ importo: 1000, quantita: 2, sconto: { tipo: '€', valore: 150 } }).totale, 1850);
});
check('arrotondamento a 2 decimali', () => assert.equal(calcRiga({ importo: 33.333, quantita: 3 }).totale, 100));
check('bollo non dovuto sotto soglia', () => assert.equal(calcDoc({ righe: [{ importo: 77.47, quantita: 1, iva: 0 }] }, settings).bollo, 0));
check('bollo dovuto sopra soglia', () => assert.equal(calcDoc({ righe: [{ importo: 77.48, quantita: 1, iva: 0 }] }, settings).bollo, settings.bolloImporto));
check('bollo disattivabile', () => assert.equal(calcDoc({ bollo: false, righe: [{ importo: 500, quantita: 1, iva: 0 }] }, settings).bollo, 0));
check('riga di testo non pesa sul totale', () => assert.equal(calcDoc({ righe: [{ tipo: 'testo', descrizione: 'nota' }, { importo: 100, quantita: 1, iva: 0 }] }, settings).totale, 100));
check('formato italiano con migliaia (4.500,00 €)', () => assert.ok(renderDoc({ tipo: 'proforma', numero: '1/26', data: '2026-01-01', righe: [{ importo: 4500, quantita: 1, iva: 0 }], pagamenti: [] }, settings, clients[0]).includes('4.500,00 €')));

console.log('XML (valido contro l’XSD ufficiale FPR12 v1.2.3 e allineato a un XML esportato da un servizio di fatturazione)');
const emessa = { ...docs.find((d) => d.tipo === 'fattura' && d.stato !== 'bozza') };
emessa.progressivoInvio ||= 'T0001'; // le fatture storiche non hanno un progressivo reale
const clienteDi = (d) => d.clienteSnap || clients.find((c) => c.id === d.clienteId);
const r = buildXml(emessa, settings, clienteDi(emessa));
check('fattura emessa: nessun errore bloccante', () => assert.deepEqual(r.errors, []));
check('campi del forfettario presenti', () => {
  for (const s of ['<TipoDocumento>TD01</TipoDocumento>', '<RegimeFiscale>RF19</RegimeFiscale>', '<Natura>N2.2</Natura>', '<BolloVirtuale>SI</BolloVirtuale>', `<Numero>${emessa.numero}</Numero>`])
    assert.ok(r.xml.includes(s), `manca: ${s}`);
});
check('valida contro l’XSD ufficiale', () => xsdValido(r.xml, 'emessa.xml'));
check('nome file come richiesto dal SdI: paese + codice fiscale + _ + progressivo di al massimo 5 caratteri', () => assert.match(buildXml({ ...emessa, progressivoInvio: 'AF0000Z' }, settings, clienteDi(emessa)).filename, /^IT[A-Z0-9]{11,16}_[A-Za-z0-9]{1,5}\.xml$/));
check('come l’XML di riferimento: riferimento normativo breve e contatti del cedente', () => {
  assert.ok(r.xml.includes('<RiferimentoNormativo>Art.1, c.54-89, L. 190/2014</RiferimentoNormativo>'));
  assert.match(r.xml, /<\/Sede><Contatti>(<Telefono>[^<]+<\/Telefono>)?(<Email>[^<]+<\/Email>)?<\/Contatti><\/CedentePrestatore>/);
});
check('cliente con PEC e senza codice destinatario → 0000000 + PECDestinatario', () => {
  const c = clients.find((x) => x.pec && !x.codiceDestinatario);
  const x = buildXml({ ...emessa, clienteSnap: c }, settings, c);
  assert.deepEqual(x.errors, []);
  assert.ok(x.xml.includes('<CodiceDestinatario>0000000</CodiceDestinatario>') && x.xml.includes(`<PECDestinatario>${c.pec}</PECDestinatario>`));
  xsdValido(x.xml, 'pec.xml');
});
check('due rate: TP01 e due DettaglioPagamento, valido XSD', () => {
  const metà = Math.round(calcDoc(emessa, settings).totale * 50) / 100;
  const d = { ...emessa, pagamenti: [{ ...emessa.pagamenti[0], importo: metà }, { ...emessa.pagamenti[0], importo: metà }] };
  const x = buildXml(d, settings, clienteDi(emessa));
  assert.deepEqual(x.errors, []);
  assert.equal(x.xml.match(/<DettaglioPagamento>/g).length, 2);
  xsdValido(x.xml, 'rate.xml');
});
check('sconto per riga: valido XSD', () => {
  const d = { ...emessa, righe: [{ tipo: 'riga', descrizione: 'Prova sconto’ con apostrofo', importo: 1000, quantita: 1, iva: 0, sconto: { tipo: '%', valore: 10 } }], pagamenti: [{ ...emessa.pagamenti[0], importo: 900 }] };
  const x = buildXml(d, settings, clienteDi(emessa));
  assert.deepEqual(x.errors, []);
  assert.ok(x.xml.includes('<Percentuale>10.00</Percentuale>') && x.xml.includes('<PrezzoTotale>900.00</PrezzoTotale>'));
  xsdValido(x.xml, 'sconto.xml');
});
check('cliente estero: XXXXXXX, CAP 00000, senza provincia, valido XSD', () => {
  const ext = { ...clienteDi(emessa), tipo: 'azienda', nazione: 'GB', denominazione: 'Esempio Ltd', nome: '', cognome: '', piva: '999999999', cf: '', cap: '', provincia: 'XX', codiceDestinatario: '', pec: 'x@esempio.it' };
  const x = buildXml({ ...emessa, clienteSnap: ext }, settings, ext);
  assert.deepEqual(x.errors, []);
  for (const s of ['<CodiceDestinatario>XXXXXXX</CodiceDestinatario>', '<CAP>00000</CAP>', '<IdPaese>GB</IdPaese>']) assert.ok(x.xml.includes(s), `manca: ${s}`);
  assert.ok(!x.xml.includes('<PECDestinatario>') && !x.xml.includes('<Provincia>XX</Provincia>'));
  assert.ok(x.warnings.some((w) => w.includes('estero')));
  xsdValido(x.xml, 'estero.xml');
});
check('cliente estero senza identificativo fiscale o con nazione errata: rifiutato', () => {
  const base = { ...clienteDi(emessa), nazione: 'GB', piva: '', cf: '' };
  assert.ok(buildXml(emessa, settings, base).errors.some((e) => e.includes('identificativo')));
  assert.ok(buildXml(emessa, settings, { ...base, nazione: 'Regno Unito', piva: '1' }).errors.some((e) => e.includes('Nazione')));
});
check('rifiutato se non emessa', () => assert.ok(buildXml({ ...emessa, progressivoInvio: undefined }, settings, clienteDi(emessa)).errors.length > 0));
check('PA: FPA12 con codice univoco a 6 caratteri, valido XSD', () => {
  const pa = { ...clienteDi(emessa), tipo: 'pa', denominazione: 'Comune di Esempio', nome: '', cognome: '', piva: '', cf: '00000000000', codiceUnivoco: 'UFABCD', codiceDestinatario: '', pec: '' };
  const x = buildXml({ ...emessa, clienteSnap: pa }, settings, pa);
  assert.deepEqual(x.errors, []);
  for (const s of ['versione="FPA12"', '<FormatoTrasmissione>FPA12</FormatoTrasmissione>', '<CodiceDestinatario>UFABCD</CodiceDestinatario>']) assert.ok(x.xml.includes(s), `manca: ${s}`);
  assert.ok(x.warnings.some((w) => w.includes('CIG')));
  xsdValido(x.xml, 'pa.xml');
  assert.ok(buildXml(emessa, settings, { ...pa, codiceUnivoco: 'AB' }).errors.some((e) => e.includes('codice univoco')));
});
check('rifiutato per la PA', () => assert.ok(buildXml(emessa, settings, { ...clienteDi(emessa), tipo: 'pa' }).errors.length > 0));
check('rifiutato se i pagamenti non quadrano', () => assert.ok(buildXml({ ...emessa, pagamenti: [{ ...emessa.pagamenti[0], importo: 1 }] }, settings, clienteDi(emessa)).errors.length > 0));
check('rifiutato con IBAN non valido', () => assert.ok(buildXml({ ...emessa, pagamenti: [{ ...emessa.pagamenti[0], iban: 'x' }] }, settings, clienteDi(emessa)).errors.some((e) => e.includes('IBAN'))));

console.log('Motore (numerazione, emissione, blocco)');
const st = { settings: load('settings'), clients: load('clients'), docs: load('docs') };
const call = (method, pathname, body = {}) => handle({ method, pathname, body }, st, {});
const fail = (fn) => { try { fn(); } catch (e) { return e; } };
const yy = String(new Date().getFullYear()).slice(2);
const attesa = (k, f) => `${st.settings.contatori[k].ultimo + 1}${f}`;
let nuova;
check('nuova fattura: bozza senza numero', () => { nuova = call('POST', '/api/docs', { tipo: 'fattura', clienteId: clients[0].id }).body; assert.equal(nuova.numero, ''); });
check('proforma: numero alla creazione', () => { const atteso = `${attesa('proforma', '')}/${yy}`; assert.equal(call('POST', '/api/docs', { tipo: 'proforma' }).body.numero, atteso); });
check('preventivo: serie separata PV-N/AA', () => { const atteso = `PV-${attesa('preventivo', '')}/${yy}`; assert.equal(call('POST', '/api/docs', { tipo: 'preventivo' }).body.numero, atteso); });
check('emissione senza pagamento richiede conferma', () => {
  call('PUT', `/api/docs/${nuova.id}`, { righe: [{ tipo: 'riga', descrizione: 'Prova', importo: 100, quantita: 1, iva: 0, sconto: { tipo: '%', valore: 10 } }], pagamenti: [{ modalita: 'Bonifico bancario', iban: 'IT60X0542811101000000123456', scadenza: '', importo: 90, pagato: false }] });
  assert.equal(fail(() => call('POST', `/api/docs/${nuova.id}/emetti`))?.extra?.richiedeConferma, true);
});
check('emissione con conferma: numero progressivo senza buchi', () => {
  const atteso = attesa('fattura', '/FE');
  const e = call('POST', `/api/docs/${nuova.id}/emetti`, { conferma: true }).body;
  assert.equal(e.numero, atteso);
  assert.equal(e.calc.totale, 90);
  assert.match(e.progressivoInvio, /^AF[0-9A-Z]{5}$/);
});
check('fattura emessa non modificabile né eliminabile', () => {
  assert.equal(fail(() => call('PUT', `/api/docs/${nuova.id}`, { note: 'x' }))?.status, 409);
  assert.equal(fail(() => call('DELETE', `/api/docs/${nuova.id}`))?.status, 409);
});
check('XML della fattura appena emessa: valido XSD', () => {
  const x = call('GET', `/api/docs/${nuova.id}/xml`);
  assert.equal(x.type, 'xml');
  xsdValido(x.body, 'nuova.xml');
});
check('converti proforma → fattura con Rif.', () => {
  const pf = st.docs.find((d) => d.tipo === 'proforma');
  const f = call('POST', `/api/docs/${pf.id}/converti`).body;
  assert.equal(f.tipo, 'fattura');
  assert.match(f.note, /^Rif\. Proforma n\.[^ ]+ del \d{2}\/\d{2}\/\d{4}$/);
});
check('cliente con documenti non eliminabile', () => assert.equal(fail(() => call('DELETE', `/api/clients/${clients[0].id}`))?.status, 409));

console.log('Documenti importati (dati di fantasia)');
const importata = {
  id: 'imp-fattura-2025-1', tipo: 'fattura', stato: 'inviata', importata: true, numero: '1/FE', anno: 2025, progressivo: 1, data: '2025-04-09', clienteId: clients[0].id, clienteSnap: clients[0], bollo: true, note: '',
  righe: [{ tipo: 'riga', descrizione: 'Sessione di prova', importo: 150, quantita: 1, iva: 0 }], pagamenti: [{ modalita: 'Bonifico bancario', iban: 'IT60X0542811101000000123456', scadenza: '2025-04-09', importo: 150, pagato: true, auto: false }],
};
const nota = { ...importata, id: 'imp-nota-2025-2', tipo: 'nota_credito', numero: '2/FE', progressivo: 2, data: '2025-05-01', note: 'Rif. Fattura n.1/FE del 09/04/2025' };
st.docs.push(importata, nota);
check('fattura importata: XML rifiutato con messaggio chiaro', () => {
  const e = fail(() => call('GET', `/api/docs/${importata.id}/xml`));
  assert.equal(e?.status, 422);
  assert.match(e.message, /importato da un altro programma/);
});
check('nota di credito: PDF con titolo e stato pagamento', () => {
  const h = call('GET', `/doc/${nota.id}/print`).body;
  assert.ok(h.includes('Nota di credito 2/FE') && h.includes('Totale nota di credito') && h.includes('Rif. Fattura n.1/FE'));
});
check('nota di credito: non modificabile, né eliminabile, duplicabile o convertibile', () => {
  assert.equal(fail(() => call('PUT', `/api/docs/${nota.id}`, { note: 'x' }))?.status, 409);
  assert.equal(fail(() => call('DELETE', `/api/docs/${nota.id}`))?.status, 409);
  assert.equal(fail(() => call('POST', `/api/docs/${nota.id}/duplica`))?.status, 422);
  assert.equal(fail(() => call('POST', `/api/docs/${nota.id}/converti`))?.status, 422);
});
check('stato pagamento correggibile su documento importato, non su dati non validi', () => {
  assert.equal(call('POST', `/api/docs/${importata.id}/pagato`, { indice: 0, pagato: false }).body.pagamenti[0].pagato, false);
  assert.equal(call('POST', `/api/docs/${importata.id}/pagato`, { indice: 0, pagato: true }).body.pagamenti[0].pagato, true);
  assert.equal(fail(() => call('POST', `/api/docs/${importata.id}/pagato`, { indice: 5, pagato: true }))?.status, 422);
  assert.equal(fail(() => call('PUT', `/api/docs/${importata.id}`, { note: 'x' }))?.status, 409);
});
check('fattura emessa: intestazione del cedente congelata anche se la sede cambia', () => {
  const f = call('POST', '/api/docs', { tipo: 'fattura', clienteId: clients[0].id }).body;
  call('PUT', `/api/docs/${f.id}`, { righe: [{ tipo: 'riga', descrizione: 'Prova sede', importo: 100, quantita: 1, iva: 0 }], pagamenti: [{ modalita: 'Bonifico bancario', iban: 'IT60X0542811101000000123456', scadenza: '', importo: 100, pagato: true, auto: false }] });
  call('POST', `/api/docs/${f.id}/emetti`);
  const prima = st.settings.indirizzo;
  st.settings.indirizzo = 'Via Nuova Sede';
  const h = call('GET', `/doc/${f.id}/print`).body;
  st.settings.indirizzo = prima;
  assert.ok(h.includes(prima) && !h.includes('Via Nuova Sede'));
});
check('importa.mjs: unisce senza duplicare e non tocca i dati presenti', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fatture-import-'));
  const arch = join(dir, 'import-archivio.json');
  const nuovoCliente = { ...clients[1], id: 'c-nuovo', piva: '', cf: 'XXXXXX00X00X000X', denominazione: 'Cliente Nuovo S.r.l.' };
  writeFileSync(arch, JSON.stringify({ settings: { ...settings, nome: 'ALTRO', civico: '9', contatori: { fattura: { anno: 2026, ultimo: 99 }, proforma: { anno: 2026, ultimo: 1 }, preventivo: { anno: 2026, ultimo: 0 }, progressivoInvio: 0 } }, clients: [clients[0], nuovoCliente], docs: [{ ...importata, id: 'imp-x', clienteId: 'c-nuovo' }, { ...importata, id: 'imp-y', numero: '3/FE', clienteId: clients[0].id }] }));
  const corri = () => execFileSync('node', [fileURLToPath(new URL('../scripts/importa.mjs', import.meta.url)), arch], { env: { ...process.env, FATTURE_DATA_DIR: dir }, encoding: 'utf8' });
  // archivio vuoto: prende tutto dal file
  assert.match(corri(), /Clienti: 2 nuovi, 0 già presenti\s+Documenti: 2 nuovi/);
  // seconda volta: nulla di nuovo
  assert.match(corri(), /Clienti: 0 nuovi, 2 già presenti\s+Documenti: 0 nuovi, 2 già presenti/);
  const s2 = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
  assert.equal(s2.contatori.fattura.ultimo, 99);
  // impostazioni esistenti: cambiano solo contatori (al rialzo) e campi vuoti
  const modif = { ...s2, nome: 'Luca', civico: '', contatori: { ...s2.contatori, fattura: { anno: 2026, ultimo: 120 } } };
  writeFileSync(join(dir, 'settings.json'), JSON.stringify(modif));
  corri();
  const s3 = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
  assert.equal(s3.nome, 'Luca');
  assert.equal(s3.civico, '9');
  assert.equal(s3.contatori.fattura.ultimo, 120);
  // --impostazioni sostituisce anche la sede; senza, resta quella presente
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ ...s3, indirizzo: 'Via Vecchia' }));
  corri();
  assert.equal(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).indirizzo, 'Via Vecchia');
  execFileSync('node', [fileURLToPath(new URL('../scripts/importa.mjs', import.meta.url)), arch, '--impostazioni'], { env: { ...process.env, FATTURE_DATA_DIR: dir } });
  assert.equal(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).indirizzo, settings.indirizzo);
});

if (haDatiReali) {
  console.log('Fedeltà ai PDF originali (solo con dati reali e PDF in ~/Downloads)');
  const originali = { 'd-fe7': 'Fattura-2026_7FE.pdf', 'd-fe8': 'Fattura-2026_8FE.pdf', 'd-pf5': 'Proforma-2026_526.pdf' };
  const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const set = (s, re) => [...new Set(s.match(re) || [])].sort();
  for (const [id, file] of Object.entries(originali)) {
    const f = join(homedir(), 'Downloads', file);
    const d = docs.find((x) => x.id === id);
    if (!d || !existsSync(f)) { console.log(`  --   ${file}: non trovato, saltato`); continue; }
    const html = text(renderDoc(d, settings, clienteDi(d)));
    const orig = execFileSync('pdftotext', [f, '-'], { encoding: 'utf8' });
    check(`${file}: importi uguali`, () => assert.deepEqual(set(html, /\d{1,3}(?:\.\d{3})*,\d{2} €/g), set(orig, /\d{1,3}(?:\.\d{3})*,\d{2} €/g)));
    check(`${file}: date uguali`, () => assert.deepEqual(set(html, /\d{2}\/\d{2}\/\d{4}/g), set(orig, /\d{2}\/\d{2}\/\d{4}/g)));
  }
}

console.log(`\n${ok} controlli superati${process.exitCode ? ', ALCUNI FALLITI' : ''}${haDatiReali ? '' : ' (dati di fantasia: il confronto con i PDF originali richiede lib/seed.local.mjs)'}`);
