// Server MCP di AIEH Fatture: lascia a Claude governare l'app (clienti, proforma, fatture, anteprima, PDF, XML).
// È un client sottile dell'API HTTP dell'app: numerazione, blocchi e regole restano in lib/engine.mjs.
// Protocollo MCP su stdio (JSON-RPC, un messaggio per riga), senza dipendenze.
// Variabili: FATTURE_URL (default http://127.0.0.1:4010), FATTURE_USER e FATTURE_PASSWORD (Basic Auth, per l'app online),
// FATTURE_MCP_OUT (cartella dove salvare anteprime, PDF e XML; default una cartella temporanea privata).
// Nessun invio a SdI da qui. Emettere una fattura richiede conferma esplicita.
import { createInterface } from 'node:readline';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calcDoc } from '../lib/calc.mjs';

const BASE = (process.env.FATTURE_URL || 'http://127.0.0.1:4010').replace(/\/$/, '');
const AUTH = process.env.FATTURE_USER ? `Basic ${Buffer.from(`${process.env.FATTURE_USER}:${process.env.FATTURE_PASSWORD || ''}`).toString('base64')}` : '';
const OUT = process.env.FATTURE_MCP_OUT || join(tmpdir(), 'aieh-fatture-mcp');
const ORIGIN = new URL(BASE).origin;

class ToolError extends Error {}

async function http(method, path, body) {
  const headers = { accept: '*/*' };
  if (AUTH) headers.authorization = AUTH;
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res;
  try {
    res = await fetch(BASE + path, { method, headers: { ...headers, ...(method !== 'GET' ? { origin: ORIGIN } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    throw new ToolError(`App non raggiungibile su ${BASE} (${e.cause?.code || e.message}). Avviala con "npm start" oppure imposta FATTURE_URL.`);
  }
  return res;
}

async function api(method, path, body) {
  const res = await http(method, path, body);
  const testo = await res.text();
  let dati;
  try {
    dati = testo ? JSON.parse(testo) : {};
  } catch {
    dati = { testo };
  }
  if (!res.ok) throw new ToolError(`${dati.error || dati.testo || res.statusText} (HTTP ${res.status})${dati.richiedeConferma ? ' [richiede conferma]' : ''}`);
  return dati;
}

const stato = () => api('GET', '/api/state');
const nome = (c) => (c ? c.denominazione || [c.nome, c.cognome].filter(Boolean).join(' ') : '');
const salva = (file, contenuto) => {
  mkdirSync(OUT, { recursive: true, mode: 0o700 });
  const p = join(OUT, file);
  writeFileSync(p, contenuto, { mode: 0o600 });
  return p;
};
const sicuro = (s) => String(s).replace(/[^\w.-]+/g, '_');

// Compatto per l'elenco: niente righe e pagamenti.
const riga = (d) => ({ id: d.id, tipo: d.tipo, numero: d.numero || '(bozza)', data: d.data, stato: d.stato, cliente: d.cliente, totale: d.calc?.totale, pagato: (d.pagamenti || []).length > 0 && d.pagamenti.every((p) => p.pagato) });

// Se il documento ha un solo pagamento automatico, l'importo segue il totale (come fa l'interfaccia).
async function allineaPagamento(id) {
  const s = await stato();
  const d = s.docs.find((x) => x.id === id);
  if (d && d.pagamenti?.length === 1 && d.pagamenti[0].auto !== false) {
    const totale = calcDoc(d, s.settings).totale;
    if (d.pagamenti[0].importo !== totale) return api('PUT', `/api/docs/${id}`, { pagamenti: [{ ...d.pagamenti[0], importo: totale }] });
  }
  return d;
}

const CAMPI_DOC = ['data', 'clienteId', 'bollo', 'note', 'righe', 'pagamenti', 'numero'];
const pick = (o, ks) => Object.fromEntries(ks.filter((k) => k in o).map((k) => [k, o[k]]));

const RIGA = {
  type: 'object',
  properties: {
    tipo: { type: 'string', enum: ['riga', 'testo'], description: 'riga (default) oppure testo libero' },
    descrizione: { type: 'string' },
    importo: { type: 'number', description: 'Prezzo unitario in euro' },
    quantita: { type: 'number' },
    iva: { type: 'number', description: 'Sempre 0 in forfettario' },
    sconto: { type: 'object', properties: { tipo: { type: 'string', enum: ['%', '€'] }, valore: { type: 'number' } } },
  },
  required: ['descrizione'],
};
const PAGAMENTO = {
  type: 'object',
  properties: { modalita: { type: 'string' }, iban: { type: 'string' }, scadenza: { type: 'string', description: 'AAAA-MM-GG' }, importo: { type: 'number' }, pagato: { type: 'boolean' } },
};
const ID = { type: 'object', properties: { id: { type: 'string', description: 'ID del documento' } }, required: ['id'] };
const CAMPI_CLIENTE = {
  tipo: { type: 'string', enum: ['azienda', 'persona', 'pa'] },
  denominazione: { type: 'string' }, nome: { type: 'string' }, cognome: { type: 'string' },
  piva: { type: 'string' }, cf: { type: 'string' }, nazione: { type: 'string', description: 'Codice paese, es. IT' },
  indirizzo: { type: 'string' }, civico: { type: 'string' }, cap: { type: 'string' }, comune: { type: 'string' }, provincia: { type: 'string' },
  codiceDestinatario: { type: 'string' }, pec: { type: 'string' }, email: { type: 'string' }, telefono: { type: 'string' },
};

const TOOLS = [
  {
    name: 'stato_app',
    description: 'Riepilogo dell’archivio: numero di clienti e documenti, contatori e ultimi numeri usati.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const s = await stato();
      const conta = {};
      for (const d of s.docs) conta[`${d.tipo}:${d.stato}`] = (conta[`${d.tipo}:${d.stato}`] || 0) + 1;
      return { app: BASE, clienti: s.clients.length, documenti: s.docs.length, perTipoEStato: conta, contatori: s.settings.contatori, regime: s.settings.regime };
    },
  },
  {
    name: 'cerca_clienti',
    description: 'Cerca clienti per testo (nome, denominazione, partita IVA, codice fiscale, email, PEC, comune). Senza testo li elenca tutti.',
    inputSchema: { type: 'object', properties: { testo: { type: 'string' } } },
    run: async ({ testo = '' }) => {
      const q = testo.trim().toLowerCase();
      const { clients } = await stato();
      return clients
        .filter((c) => !q || [nome(c), c.piva, c.cf, c.email, c.pec, c.comune, c.codiceDestinatario].some((v) => String(v || '').toLowerCase().includes(q)))
        .map((c) => ({ id: c.id, nome: nome(c), tipo: c.tipo, piva: c.piva, cf: c.cf, comune: c.comune, nazione: c.nazione, codiceDestinatario: c.codiceDestinatario, pec: c.pec, email: c.email }));
    },
  },
  {
    name: 'leggi_cliente',
    description: 'Scheda completa di un cliente.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: async ({ id }) => {
      const c = (await stato()).clients.find((x) => x.id === id);
      if (!c) throw new ToolError('Cliente non trovato');
      return c;
    },
  },
  {
    name: 'crea_cliente',
    description: 'Crea un cliente. Serve la denominazione oppure nome e cognome (non per la PA).',
    inputSchema: { type: 'object', properties: CAMPI_CLIENTE },
    run: async (a) => api('POST', '/api/clients', pick(a, Object.keys(CAMPI_CLIENTE))),
  },
  {
    name: 'modifica_cliente',
    description: 'Aggiorna i campi indicati di un cliente.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, ...CAMPI_CLIENTE }, required: ['id'] },
    run: async ({ id, ...resto }) => api('PUT', `/api/clients/${id}`, pick(resto, Object.keys(CAMPI_CLIENTE))),
  },
  {
    name: 'elenca_documenti',
    description: 'Elenca proforma, preventivi, fatture e note di credito, con filtri facoltativi. Le righe non sono incluse: usa leggi_documento.',
    inputSchema: {
      type: 'object',
      properties: {
        tipo: { type: 'string', enum: ['fattura', 'proforma', 'preventivo', 'nota_credito'] },
        stato: { type: 'string', enum: ['bozza', 'emessa', 'inviata'] },
        anno: { type: 'number' },
        cliente: { type: 'string', description: 'Testo contenuto nel nome del cliente' },
        daIncassare: { type: 'boolean', description: 'Solo documenti con pagamenti non ancora ricevuti' },
      },
    },
    run: async ({ tipo, stato: st, anno, cliente, daIncassare }) => {
      const { docs } = await stato();
      return docs
        .filter((d) => (!tipo || d.tipo === tipo) && (!st || d.stato === st) && (!anno || String(d.data).startsWith(String(anno))) && (!cliente || String(d.cliente).toLowerCase().includes(cliente.toLowerCase())) && (!daIncassare || (d.pagamenti || []).some((p) => !p.pagato)))
        .sort((a, b) => String(b.data).localeCompare(String(a.data)))
        .map(riga);
    },
  },
  {
    name: 'leggi_documento',
    description: 'Documento completo: righe, pagamenti, totali, stato.',
    inputSchema: ID,
    run: async ({ id }) => {
      const d = (await stato()).docs.find((x) => x.id === id);
      if (!d) throw new ToolError('Documento non trovato');
      return d;
    },
  },
  {
    name: 'crea_documento',
    description: 'Crea una proforma, un preventivo o una fattura in bozza (la fattura prende il numero solo all’emissione). Con righe e senza pagamenti, il pagamento unico segue il totale.',
    inputSchema: {
      type: 'object',
      properties: {
        tipo: { type: 'string', enum: ['proforma', 'preventivo', 'fattura'] },
        clienteId: { type: 'string' },
        data: { type: 'string', description: 'AAAA-MM-GG, default oggi' },
        bollo: { type: 'boolean' },
        note: { type: 'string' },
        righe: { type: 'array', items: RIGA },
        pagamenti: { type: 'array', items: PAGAMENTO },
      },
      required: ['tipo'],
    },
    run: async (a) => {
      const creato = await api('POST', '/api/docs', { tipo: a.tipo, clienteId: a.clienteId || '' });
      const campi = pick(a, ['data', 'bollo', 'note', 'righe', 'pagamenti']);
      if (Object.keys(campi).length) await api('PUT', `/api/docs/${creato.id}`, campi);
      return riga(await allineaPagamento(creato.id));
    },
  },
  {
    name: 'modifica_documento',
    description: 'Modifica una bozza, una proforma o un preventivo (le fatture emesse e le note di credito sono bloccate: usa duplica_documento). Le righe passate sostituiscono quelle esistenti.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, clienteId: { type: 'string' }, data: { type: 'string' }, bollo: { type: 'boolean' }, note: { type: 'string' }, righe: { type: 'array', items: RIGA }, pagamenti: { type: 'array', items: PAGAMENTO } },
      required: ['id'],
    },
    run: async ({ id, ...resto }) => {
      await api('PUT', `/api/docs/${id}`, pick(resto, CAMPI_DOC));
      return riga(await allineaPagamento(id));
    },
  },
  {
    name: 'duplica_documento',
    description: 'Crea una copia in bozza (per correggere una fattura emessa o ripetere una proforma).',
    inputSchema: ID,
    run: async ({ id }) => riga(await api('POST', `/api/docs/${id}/duplica`, {})),
  },
  {
    name: 'converti_in_fattura',
    description: 'Converte una proforma o un preventivo in una fattura in bozza con "Rif. Proforma". Non emette nulla.',
    inputSchema: ID,
    run: async ({ id }) => riga(await api('POST', `/api/docs/${id}/converti`, {})),
  },
  {
    name: 'segna_pagato',
    description: 'Segna un pagamento come ricevuto (o no). Consentito anche sui documenti bloccati.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, indice: { type: 'number', description: 'Posizione del pagamento, da 0' }, pagato: { type: 'boolean' } }, required: ['id', 'pagato'] },
    run: async ({ id, indice = 0, pagato }) => riga(await api('POST', `/api/docs/${id}/pagato`, { indice, pagato })),
  },
  {
    name: 'anteprima_documento',
    description: 'Salva l’anteprima di stampa (HTML) del documento e restituisce il percorso del file, apribile nel browser.',
    inputSchema: ID,
    run: async ({ id }) => {
      const res = await http('GET', `/doc/${encodeURIComponent(id)}/print`);
      if (!res.ok) throw new ToolError(`Anteprima non disponibile (HTTP ${res.status})`);
      const file = salva(`anteprima-${sicuro(id)}.html`, await res.text());
      return { file };
    },
  },
  {
    name: 'scarica_pdf',
    description: 'Scarica il PDF del documento e restituisce il percorso. Se il PDF diretto non è disponibile (app online, senza Chrome) salva l’anteprima di stampa da cui fare Stampa → Salva come PDF.',
    inputSchema: ID,
    run: async ({ id }) => {
      const res = await http('GET', `/doc/${encodeURIComponent(id)}/pdf`);
      if (res.ok) {
        const m = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '');
        return { file: salva(m ? sicuro(m[1]) : `documento-${sicuro(id)}.pdf`, Buffer.from(await res.arrayBuffer())) };
      }
      if (res.status === 501) {
        const p = await http('GET', `/doc/${encodeURIComponent(id)}/print`);
        return { pdfDiretto: false, motivo: 'PDF diretto non disponibile su questa app', anteprimaHtml: salva(`anteprima-${sicuro(id)}.html`, await p.text()), come: 'Apri il file nel browser e usa Stampa → Salva come PDF' };
      }
      throw new ToolError(`PDF non disponibile (HTTP ${res.status})`);
    },
  },
  {
    name: 'controlla_xml',
    description: 'Controlla se l’XML FatturaPA del documento si può generare: elenca errori e avvisi senza scaricarlo.',
    inputSchema: ID,
    run: async ({ id }) => api('GET', `/api/docs/${id}/xml?check=1`),
  },
  {
    name: 'scarica_xml',
    description: 'Scarica l’XML FatturaPA di una fattura emessa e restituisce il percorso. Non lo invia a nessuno: lo carica l’utente.',
    inputSchema: ID,
    run: async ({ id }) => {
      const res = await http('GET', `/api/docs/${encodeURIComponent(id)}/xml`);
      if (!res.ok) throw new ToolError(`${(await res.json().catch(() => ({}))).error || 'XML non disponibile'} (HTTP ${res.status})`);
      const m = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '');
      return { file: salva(m ? sicuro(m[1]) : `fattura-${sicuro(id)}.xml`, await res.text()) };
    },
  },
  {
    name: 'emetti_fattura',
    description: 'IRREVERSIBILE: emette una fattura in bozza (assegna il numero, la blocca, congela cliente e cedente). Non la invia a SdI. Prima di chiamarla mostra all’utente cliente, importo e stato dei pagamenti e ottieni il suo OK; regola dell’app: si emette dopo il pagamento ricevuto.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        conferma: { type: 'boolean', description: 'Deve essere true: l’utente ha dato il via libera per questa fattura' },
        confermaSenzaPagamento: { type: 'boolean', description: 'true solo se l’utente accetta di emettere senza pagamento registrato come ricevuto' },
      },
      required: ['id', 'conferma'],
    },
    run: async ({ id, conferma, confermaSenzaPagamento }) => {
      if (conferma !== true) throw new ToolError('Emissione non eseguita: serve conferma: true dopo l’OK esplicito dell’utente.');
      return riga(await api('POST', `/api/docs/${id}/emetti`, { conferma: confermaSenzaPagamento === true }));
    },
  },
  {
    name: 'segna_inviata',
    description: 'Segna come caricata su AdE una fattura emessa (lo si fa a mano dopo il caricamento sul portale). Non invia nulla.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, data: { type: 'string', description: 'AAAA-MM-GG, default oggi' } }, required: ['id'] },
    run: async ({ id, data }) => riga(await api('POST', `/api/docs/${id}/inviata`, data ? { data } : {})),
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));
const ESPOSTI = TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));

async function callTool(name, args) {
  const t = BY_NAME.get(name);
  if (!t) return { isError: true, content: [{ type: 'text', text: `Strumento sconosciuto: ${name}` }] };
  try {
    const r = await t.run(args || {});
    return { content: [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r, null, 2) }] };
  } catch (e) {
    if (!(e instanceof ToolError)) console.error(e);
    return { isError: true, content: [{ type: 'text', text: e instanceof ToolError ? e.message : `Errore interno: ${e.message}` }] };
  }
}

const rispondi = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

async function gestisci(m) {
  const { id, method, params } = m;
  if (id === undefined) return; // notifiche (es. notifications/initialized): nessuna risposta
  switch (method) {
    case 'initialize':
      return rispondi({ id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'aieh-fatture', version: '0.1.0' } } });
    case 'ping':
      return rispondi({ id, result: {} });
    case 'tools/list':
      return rispondi({ id, result: { tools: ESPOSTI } });
    case 'tools/call':
      return rispondi({ id, result: await callTool(params?.name, params?.arguments) });
    default:
      return rispondi({ id, error: { code: -32601, message: `Metodo non supportato: ${method}` } });
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return rispondi({ id: null, error: { code: -32700, message: 'JSON non valido' } });
  }
  gestisci(m).catch((e) => {
    console.error(e);
    if (m.id !== undefined) rispondi({ id: m.id, error: { code: -32603, message: e.message } });
  });
});
