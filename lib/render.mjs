// HTML del documento (proforma, preventivo, fattura). Impaginazione propria: totale e scadenza in testa, emittente in coda.
import { calcDoc } from './calc.mjs';

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const eur = (n) => `${new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' }).format(n)} €`;
export const dmy = (iso) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const qty = (n) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 }).format(n);

export const TITOLI = { fattura: 'Fattura', proforma: 'Proforma', preventivo: 'Preventivo', nota_credito: 'Nota di credito' };

export function nomeCliente(c) {
  if (!c) return '';
  return c.denominazione || [c.nome, c.cognome].filter(Boolean).join(' ');
}

export function indirizzo(x) {
  const via = [x.indirizzo, x.civico].filter(Boolean).join(' ');
  const loc = [x.cap, x.comune].filter(Boolean).join(' ') + (x.provincia ? ` (${x.provincia})` : '');
  return [via, loc.trim()].filter(Boolean).join(', ');
}

export function renderDoc(doc, settings, client, { logo = '', toolbar = false } = {}) {
  const t = calcDoc(doc, settings);
  const titolo = TITOLI[doc.tipo] ?? 'Documento';
  const isFattura = doc.tipo === 'fattura' || doc.tipo === 'nota_credito';
  const numero = doc.numero || 'Bozza';
  const forf = settings.regime === 'RF19';
  const c = client || {};
  const s = doc.cedenteSnap ? { ...settings, ...doc.cedenteSnap } : settings; // intestazione com'era al momento dell'emissione

  const mio = [
    `<div class="nome">${esc(s.nome)} ${esc(s.cognome)}</div>`,
    `<div>${esc(indirizzo(s))}</div>`,
    s.piva ? `<div>P.IVA ${esc(s.paeseIva || 'IT')}${esc(s.piva)}</div>` : '',
    s.cf ? `<div>C.F. ${esc(s.cf)}</div>` : '',
    s.telefono ? `<div>Telefono: ${esc(s.telefono)}</div>` : '',
    s.email ? `<div>${esc(s.email)}</div>` : '',
    s.pec ? `<div>PEC: ${esc(s.pec)}</div>` : '',
    s.sito ? `<div>Sito WEB: ${esc(s.sito)}</div>` : '',
  ].join('');

  const cli = client
    ? [
        `<div class="nome">${esc(nomeCliente(c))}</div>`,
        `<div>${esc(indirizzo(c))}</div>`,
        c.piva ? `<div>P.IVA ${esc(c.piva)}</div>` : '',
        c.cf ? `<div>C.F. ${esc(c.cf)}</div>` : '',
        c.codiceDestinatario ? `<div>Cod. Destinatario ${esc(c.codiceDestinatario)}</div>` : '',
        !c.codiceDestinatario && c.pec ? `<div>PEC ${esc(c.pec)}</div>` : '',
        c.tipo === 'pa' && c.codiceUnivoco ? `<div>Cod. univoco ufficio ${esc(c.codiceUnivoco)}</div>` : '',
      ].join('')
    : '<div class="muted">Nessun destinatario selezionato</div>';

  let n = 0;
  const righe = t.righe
    .map((r) => {
      if (r.tipo === 'testo') return `<li class="testo">${esc(r.descrizione)}</li>`;
      const sc = r.scontoImporto > 0 ? ` · sconto ${r.sconto.tipo === '€' ? eur(r.sconto.valore) : `${qty(r.sconto.valore)}%`} (−${eur(r.scontoImporto)})` : '';
      n += 1;
      return `<li><span class="num">${String(n).padStart(2, '0')}</span><div><div class="desc">${esc(r.descrizione)}</div><div class="calc">${qty(r.quantita)} × ${eur(r.importo)}${sc} · IVA ${qty(r.iva)}%</div></div><span class="val">${eur(r.totale)}</span></li>`;
    })
    .join('');

  const note = [
    doc.note ? `<p>${esc(doc.note)}</p>` : '',
    forf && t.esente > 0 ? `<p>Operazione esente da IVA per ${eur(t.esente)}. ${esc(s.esenzioneTesto)}</p>` : '',
    t.bollo > 0 ? `<p>Imposta di bollo ${eur(t.bollo)}, ${esc(s.bolloTesto)}</p>` : '',
    doc.tipo === 'proforma' ? '<p>Documento non fiscale. La fattura sarà emessa dopo la ricezione del pagamento.</p>' : '',
    doc.tipo === 'preventivo' ? '<p>Documento non fiscale. Preventivo non vincolante fino ad accettazione scritta.</p>' : '',
  ].join('');

  const conStato = isFattura;
  const pagamenti = (doc.pagamenti || [])
    .map(
      (p) =>
        `<div class="rata"><b>${eur(p.importo)}</b> con ${esc(p.modalita.toLowerCase())}${p.scadenza ? `, entro il ${esc(dmy(p.scadenza))}` : ''}${conStato && p.pagato ? ' <span class="ok">Pagata</span>' : ''}${p.iban ? `<div class="iban">IBAN ${esc(p.iban)}</div>` : ''}</div>`,
    )
    .join('');
  const scadenza = (doc.pagamenti || []).map((p) => p.scadenza).filter(Boolean).sort()[0];

  return `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><title>${esc(titolo)} ${esc(numero)}</title>
<style>
:root{--primary:${esc(s.colore || '#0F172A')};--line:#D6DBE1;--muted:#5B6673}
*{box-sizing:border-box}
@page{size:A4;margin:0}
body{margin:0;background:#E8ECF1;font-family:-apple-system,'Segoe UI','Helvetica Neue',Arial,sans-serif;color:#10151C;font-size:11.5px;line-height:1.5}
.page{width:210mm;min-height:297mm;margin:0 auto;background:#fff;padding:18mm 18mm 14mm 24mm;display:flex;flex-direction:column;border-left:6mm solid var(--primary)}
header{display:flex;justify-content:space-between;align-items:flex-start}
header h1{margin:0;font-size:30px;font-weight:300;color:var(--primary)}header h1 b{font-weight:700}
header img{width:14mm;height:14mm;border-radius:3mm}
.sintesi{display:flex;gap:14mm;margin-top:8mm;padding:5mm 0;border-top:2px solid var(--primary);border-bottom:1px solid var(--line)}
.sintesi small,h2{display:block;margin:0 0 1mm;font-size:10px;font-weight:600;color:var(--muted)}
.sintesi strong{font-size:15px}.sintesi div:last-child{margin-left:auto;text-align:right}.sintesi div:last-child strong{font-size:22px;color:var(--primary)}
.cliente{margin-top:8mm}.nome{font-size:14px;font-weight:700}.muted{color:var(--muted)}
ul{list-style:none;margin:10mm 0 0;padding:0}
li{display:grid;grid-template-columns:10mm 1fr 34mm;gap:3mm;padding:3.5mm 0;border-bottom:1px dotted var(--line)}
li.testo{display:block;color:var(--muted);padding-left:13mm}
.num{color:var(--muted);font-variant-numeric:tabular-nums}.desc{font-weight:600}.calc{color:var(--muted);font-size:10.5px}.val{text-align:right;font-weight:700}
.totali{margin:5mm 0 0 auto;width:78mm}.totali div{display:flex;justify-content:space-between;padding:1mm 0}.totali .fine{border-top:2px solid var(--primary);margin-top:1mm;padding-top:2mm;font-size:14px;font-weight:700}
.spacer{flex:1;min-height:10mm}
.rata{margin-bottom:2.5mm}.iban{color:var(--muted);letter-spacing:.04em}.ok{font-weight:700;color:var(--primary)}
.note{margin-top:6mm;color:var(--muted);font-size:10.5px}.note p{margin:1mm 0}
footer{margin-top:7mm;padding-top:4mm;border-top:1px solid var(--line);display:grid;grid-template-columns:1fr 1fr;gap:8mm;font-size:10.5px}
footer .nome{font-size:12px}footer .legale{color:var(--muted);font-size:10px}
.bar{position:sticky;top:0;background:var(--primary);color:#fff;padding:8px 16px;display:flex;gap:12px;align-items:center;font-size:13px}
.bar button{background:#fff;border:0;border-radius:6px;padding:6px 12px;font-weight:700;cursor:pointer;color:#0F172A}
@media print{body{background:#fff}.page{width:auto;margin:0}.bar{display:none}}
</style></head><body>
${toolbar ? `<div class="bar"><span>Anteprima ${esc(titolo)} ${esc(numero)}</span><button onclick="window.print()">Stampa / Salva come PDF</button></div>` : ''}
<div class="page">
<header><h1>${esc(titolo)} <b>${esc(numero)}</b></h1>${logo ? `<img src="${logo}" alt="Logo">` : ''}</header>
<div class="sintesi"><div><small>Data</small><strong>${esc(dmy(doc.data))}</strong></div>${scadenza ? `<div><small>Scadenza</small><strong>${esc(dmy(scadenza))}</strong></div>` : ''}<div><small>Totale dovuto</small><strong>${eur(t.totale)}</strong></div></div>
<div class="cliente"><h2>Intestato a</h2>${cli}</div>
<ul>${righe}</ul>
<div class="totali"><div><span>Imponibile</span><span>${eur(forf ? 0 : t.imponibile)}</span></div>${!forf && t.iva ? `<div><span>IVA</span><span>${eur(t.iva)}</span></div>` : ''}<div class="fine"><span>Totale ${esc(titolo.toLowerCase())}</span><span>${eur(t.totale)}</span></div></div>
<div class="spacer"></div>
${pagamenti ? `<section><h2>Come pagare</h2>${pagamenti}</section>` : ''}
<div class="note">${note}</div>
<footer><div>${mio}</div><div class="legale">Regime fiscale: ${esc(s.regimeTesto)}<br><br>${isFattura ? 'Copia di cortesia. Questa app non trasmette al Sistema di Interscambio (SdI): la fattura va inviata a parte.' : `Documento ${esc(titolo.toLowerCase())} non fiscale generato con AIEH Fatture.`}</div></footer>
</div></body></html>`;
}
