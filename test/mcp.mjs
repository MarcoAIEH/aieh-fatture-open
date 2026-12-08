// Prova del server MCP contro l'app vera avviata su una porta libera, con dati di fantasia in una cartella temporanea.
// Uso: node test/mcp.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const dati = mkdtempSync(join(tmpdir(), 'fatture-mcp-dati-'));
const out = mkdtempSync(join(tmpdir(), 'fatture-mcp-out-'));
// Solo dati di fantasia, anche se sul Mac esiste lib/seed.local.mjs con quelli reali: la cartella parte già popolata.
const { seed } = await import('../demo/seed.mjs');
const iniziale = seed();
for (const k of ['settings', 'clients', 'docs']) writeFileSync(join(dati, `${k}.json`), JSON.stringify(iniziale[k]));
const porta = await new Promise((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => ok(port));
  });
});

const app = spawn('node', ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(porta), FATTURE_DATA_DIR: dati }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok, ko) => {
  app.stdout.on('data', (b) => String(b).includes('AIEH Fatture su') && ok());
  app.on('exit', () => ko(new Error('App non partita')));
});

const mcp = spawn('node', ['mcp/server.mjs'], { cwd: ROOT, env: { ...process.env, FATTURE_URL: `http://127.0.0.1:${porta}`, FATTURE_MCP_OUT: out }, stdio: ['pipe', 'pipe', 'inherit'] });
const attese = new Map();
let buf = '';
mcp.stdout.on('data', (b) => {
  buf += b;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    attese.get(m.id)?.(m);
  }
});
let n = 0;
const rpc = (method, params) =>
  new Promise((ok) => {
    const id = ++n;
    attese.set(id, ok);
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
const tool = async (name, args = {}) => {
  const r = (await rpc('tools/call', { name, arguments: args })).result;
  const testo = r.content[0].text;
  let dati;
  try {
    dati = JSON.parse(testo);
  } catch {
    dati = testo;
  }
  return { errore: !!r.isError, dati, testo };
};

let ok = 0;
const check = async (nome, fn) => {
  try {
    await fn();
    ok++;
    console.log(`  ok   ${nome}`);
  } catch (e) {
    console.log(`  FAIL ${nome}\n       ${e.message.split('\n')[0]}`);
    process.exitCode = 1;
  }
};

console.log('Server MCP');
try {
  await check('initialize e tools/list', async () => {
    const i = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.equal(i.result.serverInfo.name, 'aieh-fatture');
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const l = (await rpc('tools/list')).result.tools;
    for (const t of ['stato_app', 'cerca_clienti', 'crea_documento', 'anteprima_documento', 'scarica_pdf', 'emetti_fattura']) assert.ok(l.some((x) => x.name === t), t);
    assert.ok(l.every((t) => t.inputSchema?.type === 'object'));
  });
  await check('metodo sconosciuto → errore JSON-RPC', async () => assert.equal((await rpc('boh')).error.code, -32601));
  await check('stato_app', async () => {
    const r = await tool('stato_app');
    assert.ok(!r.errore && r.dati.clienti >= 1);
  });

  let cliente;
  await check('cerca_clienti per testo', async () => {
    const r = await tool('cerca_clienti', { testo: 'verdi' });
    assert.equal(r.dati.length, 1);
    cliente = r.dati[0].id;
  });

  let proforma;
  await check('crea proforma con righe: il pagamento segue il totale', async () => {
    const r = await tool('crea_documento', { tipo: 'proforma', clienteId: cliente, righe: [{ descrizione: 'Consulenza di prova', importo: 500, quantita: 2 }] });
    assert.ok(!r.errore, r.testo);
    assert.equal(r.dati.totale, 1000);
    proforma = r.dati.id;
    const d = (await tool('leggi_documento', { id: proforma })).dati;
    assert.equal(d.pagamenti[0].importo, 1000);
  });

  await check('anteprima e PDF (o ripiego di stampa) salvati su file', async () => {
    const a = await tool('anteprima_documento', { id: proforma });
    assert.ok(existsSync(a.dati.file) && readFileSync(a.dati.file, 'utf8').includes('Consulenza di prova'));
    const p = await tool('scarica_pdf', { id: proforma });
    assert.ok(!p.errore, p.testo);
    assert.ok(existsSync(p.dati.file || p.dati.anteprimaHtml));
  });

  let fattura;
  await check('converti in fattura: bozza senza numero', async () => {
    const r = await tool('converti_in_fattura', { id: proforma });
    assert.ok(!r.errore, r.testo);
    assert.equal(r.dati.stato, 'bozza');
    fattura = r.dati.id;
  });

  await check('emetti_fattura senza conferma non fa nulla', async () => {
    const r = await tool('emetti_fattura', { id: fattura });
    assert.ok(r.errore);
    assert.equal((await tool('leggi_documento', { id: fattura })).dati.stato, 'bozza');
  });

  await check('emetti_fattura: senza pagamento ricevuto chiede un secondo OK', async () => {
    const r = await tool('emetti_fattura', { id: fattura, conferma: true });
    assert.ok(r.errore && r.testo.includes('richiede conferma'), r.testo);
    assert.equal((await tool('leggi_documento', { id: fattura })).dati.stato, 'bozza');
  });

  await check('segna_pagato, poi emetti_fattura assegna il numero', async () => {
    assert.ok(!(await tool('segna_pagato', { id: fattura, indice: 0, pagato: true })).errore);
    const r = await tool('emetti_fattura', { id: fattura, conferma: true });
    assert.ok(!r.errore, r.testo);
    assert.equal(r.dati.stato, 'emessa');
    assert.match(r.dati.numero, /^\d+\/FE$/);
  });

  await check('fattura emessa: non modificabile, XML scaricabile', async () => {
    assert.ok((await tool('modifica_documento', { id: fattura, note: 'x' })).errore);
    const c = await tool('controlla_xml', { id: fattura });
    assert.ok(!c.errore, c.testo);
    const x = await tool('scarica_xml', { id: fattura });
    assert.ok(!x.errore, x.testo);
    assert.ok(readFileSync(x.dati.file, 'utf8').includes('<FatturaElettronica'));
  });

  await check('elenca_documenti con filtri', async () => {
    const r = await tool('elenca_documenti', { tipo: 'fattura', stato: 'emessa' });
    assert.ok(r.dati.some((d) => d.id === fattura));
  });

  await check('crea e modifica cliente', async () => {
    const c = await tool('crea_cliente', { tipo: 'azienda', denominazione: 'Cliente di Prova S.r.l.', piva: '00000000000' });
    assert.ok(!c.errore, c.testo);
    const m = await tool('modifica_cliente', { id: c.dati.id, comune: 'Roma' });
    assert.equal(m.dati.comune, 'Roma');
  });

  await check('app spenta → messaggio chiaro', async () => {
    app.kill();
    await new Promise((r) => app.on('exit', r));
    const r = await tool('stato_app');
    assert.ok(r.errore && r.testo.includes('non raggiungibile'), r.testo);
  });
} finally {
  mcp.kill();
  app.kill();
  console.log(`\n${ok} prove superate${process.exitCode ? ', con errori' : ''}`);
}
