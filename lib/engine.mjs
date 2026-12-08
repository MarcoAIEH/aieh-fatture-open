// Logica dell'app (numerazione, emissione, conversioni, anteprime, XML), senza accesso a file né rete.
// Usata dal server locale e dalla demo nel browser: stesso codice, stessi risultati.
import { calcDoc, num, r2 } from './calc.mjs';
import { renderDoc, TITOLI, nomeCliente } from './render.mjs';
import { buildXml } from './xml.mjs';

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// Dati del cedente congelati nella fattura emessa: un cambio di sede non riscrive i documenti già emessi.
const CEDENTE = ['nome', 'cognome', 'piva', 'paeseIva', 'cf', 'indirizzo', 'civico', 'cap', 'comune', 'provincia', 'nazione', 'telefono', 'email', 'pec', 'sito'];
const TIPI = new Set(['fattura', 'proforma', 'preventivo']);
const uuid = () => globalThis.crypto.randomUUID();
const today = () => new Date().toISOString().slice(0, 10);
const clone = (o) => JSON.parse(JSON.stringify(o));

// Numero progressivo. Fatture: assegnato all'emissione (nessun buco). Proforma e preventivi: alla creazione.
export function nextNumber(settings, tipo, now = new Date()) {
  const anno = now.getFullYear();
  const k = settings.contatori[tipo];
  if (k.anno !== anno) {
    k.anno = anno;
    k.ultimo = 0;
  }
  k.ultimo += 1;
  const yy = String(anno).slice(2);
  const numero = tipo === 'fattura' ? `${k.ultimo}/${settings.serieFattura}` : tipo === 'preventivo' ? `PV-${k.ultimo}/${yy}` : `${k.ultimo}/${yy}`;
  return { numero, anno, progressivo: k.ultimo };
}

const newDoc = (tipo, settings, clienteId = '') => ({
  id: uuid(),
  tipo,
  stato: 'bozza',
  numero: '',
  data: today(),
  clienteId,
  bollo: true,
  note: '',
  righe: [{ tipo: 'riga', descrizione: '', importo: 0, quantita: 1, iva: 0 }],
  pagamenti: [{ modalita: 'Bonifico bancario', iban: settings.iban, scadenza: '', importo: 0, pagato: false, auto: true }],
});

export const summary = (d, clients, settings) => {
  const t = calcDoc(d, settings);
  const c = d.clienteSnap || clients.find((x) => x.id === d.clienteId);
  return { ...d, cliente: nomeCliente(c), calc: { totale: t.totale, imponibile: t.imponibile, bollo: t.bollo } };
};

const safeName = (s) => s.replace(/[^\w.-]+/g, '_');

/**
 * req: { method, pathname, query?: URLSearchParams, body?: object }
 * state: { settings, clients, docs } (modificato sul posto)
 * ctx: { logo?: string }
 * Ritorna { status, type: 'json'|'html'|'xml'|'pdf', body, filename?, dirty:Set<'settings'|'clients'|'docs'> }
 */
export function handle(req, state, ctx = {}) {
  const { method, pathname, query = new URLSearchParams(), body = {} } = req;
  const { settings, clients, docs } = state;
  const dirty = new Set();
  const json = (status, b) => ({ status, type: 'json', body: b, dirty });
  let m;

  if (method === 'GET' && pathname === '/api/state') return json(200, { settings, clients, docs: docs.map((d) => summary(d, clients, settings)) });

  if (method === 'PUT' && pathname === '/api/settings') {
    Object.assign(settings, body, { contatori: { ...settings.contatori, ...(body.contatori || {}) } });
    dirty.add('settings');
    return json(200, settings);
  }

  if (method === 'POST' && pathname === '/api/clients') {
    const c = { id: uuid(), nazione: 'IT', tipo: 'azienda', ...body };
    if (!nomeCliente(c) && c.tipo !== 'pa') throw new HttpError(422, 'Serve la denominazione oppure nome e cognome');
    clients.push(c);
    dirty.add('clients');
    return json(201, c);
  }
  if ((m = pathname.match(/^\/api\/clients\/([\w-]+)$/))) {
    const i = clients.findIndex((c) => c.id === m[1]);
    if (i < 0) throw new HttpError(404, 'Cliente non trovato');
    if (method === 'PUT') {
      clients[i] = { ...clients[i], ...body, id: m[1] };
      dirty.add('clients');
      return json(200, clients[i]);
    }
    if (method === 'DELETE') {
      if (docs.some((d) => d.clienteId === m[1])) throw new HttpError(409, 'Il cliente ha documenti collegati: non si elimina');
      clients.splice(i, 1);
      dirty.add('clients');
      return json(200, { ok: true });
    }
  }

  if (method === 'POST' && pathname === '/api/docs') {
    if (!TIPI.has(body.tipo)) throw new HttpError(422, 'Tipo documento non valido');
    const d = newDoc(body.tipo, settings, body.clienteId);
    if (body.tipo !== 'fattura') {
      Object.assign(d, nextNumber(settings, body.tipo));
      dirty.add('settings');
    }
    docs.push(d);
    dirty.add('docs');
    return json(201, summary(d, clients, settings));
  }

  if ((m = pathname.match(/^\/api\/docs\/([\w-]+)(?:\/(emetti|inviata|duplica|converti|xml|pagato))?$/))) {
    const [, id, azione] = m;
    const i = docs.findIndex((d) => d.id === id);
    if (i < 0) throw new HttpError(404, 'Documento non trovato');
    const d = docs[i];
    const locked = (d.tipo === 'fattura' && d.stato !== 'bozza') || d.tipo === 'nota_credito';

    if (!azione && method === 'PUT') {
      if (locked) throw new HttpError(409, d.tipo === 'nota_credito' ? 'Nota di credito importata: non modificabile.' : 'Fattura emessa: non modificabile. Duplicala per correggerla.');
      for (const k of ['data', 'clienteId', 'bollo', 'note', 'righe', 'pagamenti', 'numero']) if (k in body && !(k === 'numero' && d.tipo === 'fattura')) d[k] = body[k];
      dirty.add('docs');
      return json(200, summary(d, clients, settings));
    }
    if (!azione && method === 'DELETE') {
      if (locked) throw new HttpError(409, d.tipo === 'nota_credito' ? 'Una nota di credito importata non si elimina' : 'Una fattura emessa non si elimina');
      docs.splice(i, 1);
      dirty.add('docs');
      return json(200, { ok: true });
    }

    if (azione === 'emetti' && method === 'POST') {
      if (d.tipo !== 'fattura') throw new HttpError(422, 'Si emettono solo le fatture');
      if (d.stato !== 'bozza') throw new HttpError(409, 'Fattura già emessa');
      const c = clients.find((x) => x.id === d.clienteId);
      if (!c) throw new HttpError(422, 'Seleziona il destinatario');
      const t = calcDoc(d, settings);
      if (!(t.totale > 0)) throw new HttpError(422, 'Il totale deve essere maggiore di zero');
      if (t.righe.some((r) => r.tipo !== 'testo' && !String(r.descrizione).trim())) throw new HttpError(422, 'Ogni riga ha bisogno di una descrizione');
      const somma = r2((d.pagamenti || []).reduce((a, p) => a + num(p.importo), 0));
      if ((d.pagamenti || []).length && somma !== t.totale) throw new HttpError(422, `I pagamenti (${somma}) non coincidono con il totale (${t.totale})`);
      const senzaPagamento = !(d.pagamenti || []).some((p) => p.pagato);
      if (senzaPagamento && !body.conferma) throw new HttpError(409, 'Nessun pagamento registrato come ricevuto. Regola dell’app: la fattura si emette dopo il pagamento.', { richiedeConferma: true });
      Object.assign(d, nextNumber(settings, 'fattura'));
      settings.contatori.progressivoInvio = (settings.contatori.progressivoInvio || 0) + 1;
      d.progressivoInvio = `AF${settings.contatori.progressivoInvio.toString(36).toUpperCase().padStart(5, '0')}`; // prefisso AF: non collide con i progressivi del programma usato prima
      d.clienteSnap = { ...c };
      d.cedenteSnap = Object.fromEntries(CEDENTE.filter((k) => k in settings).map((k) => [k, settings[k]]));
      d.stato = 'emessa';
      d.emessaIl = new Date().toISOString();
      dirty.add('settings').add('docs');
      return json(200, summary(d, clients, settings));
    }

    if (azione === 'pagato' && method === 'POST') {
      // Lo stato di incasso non è un dato fiscale: si può correggere anche su documenti bloccati.
      const p = (d.pagamenti || [])[Number(body.indice)];
      if (!p || typeof body.pagato !== 'boolean') throw new HttpError(422, 'Pagamento non valido');
      p.pagato = body.pagato;
      dirty.add('docs');
      return json(200, summary(d, clients, settings));
    }

    if (azione === 'inviata' && method === 'POST') {
      if (d.tipo !== 'fattura' || d.stato === 'bozza') throw new HttpError(409, 'La fattura va prima emessa');
      d.stato = 'inviata';
      d.inviataIl = body.data || today();
      dirty.add('docs');
      return json(200, summary(d, clients, settings));
    }

    if (azione === 'duplica' && method === 'POST') {
      if (d.tipo === 'nota_credito') throw new HttpError(422, 'Una nota di credito importata non si duplica');
      const copia = clone(d);
      Object.assign(copia, { id: uuid(), stato: 'bozza', data: today(), numero: '', anno: undefined, progressivo: undefined, progressivoInvio: undefined, clienteSnap: undefined, emessaIl: undefined, inviataIl: undefined });
      if (copia.tipo !== 'fattura') {
        Object.assign(copia, nextNumber(settings, copia.tipo));
        dirty.add('settings');
      }
      docs.push(copia);
      dirty.add('docs');
      return json(201, summary(copia, clients, settings));
    }

    if (azione === 'converti' && method === 'POST') {
      if (d.tipo === 'fattura') throw new HttpError(422, 'È già una fattura');
      if (d.tipo === 'nota_credito') throw new HttpError(422, 'Una nota di credito non si converte in fattura');
      const f = clone(d);
      Object.assign(f, { id: uuid(), tipo: 'fattura', stato: 'bozza', data: today(), numero: '', anno: undefined, progressivo: undefined, clienteSnap: undefined });
      f.note = `Rif. ${TITOLI[d.tipo]} n.${d.numero} del ${d.data.slice(8, 10)}/${d.data.slice(5, 7)}/${d.data.slice(0, 4)}`;
      docs.push(f);
      dirty.add('docs');
      return json(201, summary(f, clients, settings));
    }

    if (azione === 'xml' && method === 'GET') {
      const c = d.clienteSnap || clients.find((x) => x.id === d.clienteId);
      const r = buildXml(d, settings, c);
      if (query.get('check')) return json(200, { errors: r.errors, warnings: r.warnings });
      if (r.errors.length) throw new HttpError(422, r.errors.join(' '), { errors: r.errors });
      return { status: 200, type: 'xml', body: r.xml, filename: r.filename, dirty };
    }
  }

  if ((m = pathname.match(/^\/doc\/([\w-]+)\/(print|pdf)$/)) && method === 'GET') {
    const d = docs.find((x) => x.id === m[1]);
    if (!d) throw new HttpError(404, 'Documento non trovato');
    const c = d.clienteSnap || clients.find((x) => x.id === d.clienteId);
    const stampa = m[2] === 'print';
    const html = renderDoc(d, settings, c, { logo: ctx.logo || '', toolbar: stampa });
    if (stampa) return { status: 200, type: 'html', body: html, dirty };
    const filename = safeName(`${TITOLI[d.tipo]}-${d.data.slice(0, 4)}_${(d.numero || 'bozza').replace('/', '')}.pdf`);
    return { status: 200, type: 'pdf', body: html, filename, fallback: `/doc/${d.id}/print`, dirty };
  }

  throw new HttpError(404, 'Non trovato');
}
