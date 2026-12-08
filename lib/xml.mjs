// FatturaPA FPR12 (TD01) per il regime forfettario: RF19, Natura N2.2, bollo virtuale.
// STATO: da validare contro l'XSD ufficiale e da confrontare con un XML emesso da un servizio di fatturazione prima dell'uso reale.
import { calcDoc, num } from './calc.mjs';
import { esc as escHtml } from './render.mjs';

// L'XSD accetta solo caratteri Basic Latin e Latin-1: apostrofi e virgolette tipografiche vanno ricondotti ad ASCII.
const latin = (s) =>
  String(s ?? '')
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u20AC/g, 'EUR')
    .replace(/[^\u0000-\u00FF]/g, '?');
const esc = (s) => escHtml(latin(s));

const f2 = (n) => Number(n).toFixed(2);

export function buildXml(doc, settings, client) {
  const warnings = [];
  const errors = [];
  const s = settings;
  const c = client || {};

  if (doc.importata) errors.push('Documento importato da un altro programma: l’XML originale è già stato trasmesso e non si rigenera qui.');
  if (s.regime !== 'RF19') errors.push('Il generatore XML supporta solo il regime forfettario (RF19).');
  if (doc.tipo !== 'fattura') errors.push('Solo le fatture hanno un XML.');
  if (!doc.numero || !doc.progressivoInvio) errors.push('La fattura non è ancora stata emessa: manca il numero.');
  if (!client) errors.push('Manca il destinatario.');
  const pa = c.tipo === 'pa';
  if (pa && !/^[A-Z0-9]{6}$/.test(String(c.codiceUnivoco || '').toUpperCase())) errors.push('Pubblica Amministrazione: serve il codice univoco ufficio (6 caratteri).');
  if (pa && !c.cf && !c.piva) errors.push('Pubblica Amministrazione: serve il codice fiscale dell’ente.');
  const estero = Boolean(c.nazione) && c.nazione !== 'IT';
  if (estero && !/^[A-Z]{2}$/.test(c.nazione)) errors.push(`Nazione del cliente non valida: ${c.nazione} (servono due lettere, es. GB)`);
  if (estero && !c.piva && !c.cf) errors.push('Cliente estero: serve almeno la partita IVA o l’identificativo fiscale del paese.');

  const t = calcDoc(doc, s);
  if (t.righe.some((r) => r.tipo !== 'testo' && num(r.iva) !== 0)) errors.push('Righe con IVA diversa da 0%: non supportate nel forfettario.');
  const sommaPag = Math.round((doc.pagamenti || []).reduce((a, p) => a + num(p.importo), 0) * 100) / 100;
  if ((doc.pagamenti || []).length && sommaPag !== t.totale) errors.push(`I pagamenti (${f2(sommaPag)}) non coincidono con il totale (${f2(t.totale)}).`);
  for (const p of doc.pagamenti || []) if (p.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(String(p.iban).replace(/\s/g, '').toUpperCase())) errors.push(`IBAN non valido: ${p.iban}`);
  if (!(doc.pagamenti || []).length) warnings.push('Nessun dettaglio di pagamento.');
  if (pa) warnings.push('Fattura alla PA (FPA12): CIG, CUP, ordine di acquisto e riferimento amministrazione non sono gestiti. Se il committente li richiede, aggiungili prima di caricarla e confronta con una fattura PA emessa da un servizio di fatturazione.');
  if (estero) warnings.push('Cliente estero: l’XML usa codice destinatario XXXXXXX e CAP 00000. Confronta con una fattura estera emessa da un servizio di fatturazione prima di caricarlo.');
  if (!pa && !estero && !c.codiceDestinatario && !c.pec) warnings.push('Il cliente non ha codice destinatario né PEC: la fattura sarà messa a disposizione nel suo cassetto fiscale (codice 0000000).');
  if (!s.civico) warnings.push('Manca il numero civico della sede: nell’XML viene omesso.');
  if (errors.length) return { errors, warnings };

  const sede = (x) => {
    const ext = Boolean(x.nazione) && x.nazione !== 'IT';
    return `<Sede><Indirizzo>${esc(x.indirizzo)}</Indirizzo>${x.civico ? `<NumeroCivico>${esc(x.civico)}</NumeroCivico>` : ''}<CAP>${esc(ext ? '00000' : x.cap)}</CAP><Comune>${esc(x.comune)}</Comune>${x.provincia && !ext ? `<Provincia>${esc(x.provincia)}</Provincia>` : ''}<Nazione>${esc(x.nazione || 'IT')}</Nazione></Sede>`;
  };
  const contatti = (x) => {
    const tel = String(x.telefono || '').replace(/\s/g, '');
    const mail = String(x.email || '').trim();
    return tel || mail ? `<Contatti>${tel ? `<Telefono>${esc(tel)}</Telefono>` : ''}${mail ? `<Email>${esc(mail)}</Email>` : ''}</Contatti>` : '';
  };
  const anagrafica = (x) => (x.denominazione ? `<Denominazione>${esc(x.denominazione)}</Denominazione>` : `<Nome>${esc(x.nome)}</Nome><Cognome>${esc(x.cognome)}</Cognome>`);

  const codiceDest = pa ? String(c.codiceUnivoco).toUpperCase() : estero ? 'XXXXXXX' : c.codiceDestinatario || '0000000';
  const formato = pa ? 'FPA12' : 'FPR12';
  const pecDest = !pa && !estero && !c.codiceDestinatario && c.pec ? `<PECDestinatario>${esc(c.pec)}</PECDestinatario>` : '';
  const idCliente = c.piva ? `<IdFiscaleIVA><IdPaese>${esc(c.nazione || 'IT')}</IdPaese><IdCodice>${esc(c.piva)}</IdCodice></IdFiscaleIVA>` : '';
  const cfCliente = c.cf ? `<CodiceFiscale>${esc(c.cf)}</CodiceFiscale>` : '';

  const linee = t.righe.filter((r) => r.tipo !== 'testo');
  const dettaglio = linee
    .map((r, i) => {
      const sc = r.scontoImporto > 0 ? `<ScontoMaggiorazione><Tipo>SC</Tipo>${r.sconto.tipo === '€' ? `<Importo>${f2(r.scontoImporto)}</Importo>` : `<Percentuale>${f2(r.sconto.valore)}</Percentuale>`}</ScontoMaggiorazione>` : '';
      return `<DettaglioLinee><NumeroLinea>${i + 1}</NumeroLinea><Descrizione>${esc(r.descrizione)}</Descrizione><Quantita>${f2(r.quantita)}</Quantita><PrezzoUnitario>${f2(r.importo)}</PrezzoUnitario>${sc}<PrezzoTotale>${f2(r.totale)}</PrezzoTotale><AliquotaIVA>0.00</AliquotaIVA><Natura>N2.2</Natura></DettaglioLinee>`;
    })
    .join('');

  const rate = (doc.pagamenti || []).length;
  const pagamenti = rate
    ? `<DatiPagamento><CondizioniPagamento>${rate > 1 ? 'TP01' : 'TP02'}</CondizioniPagamento>${doc.pagamenti
        .map(
          (p) =>
            `<DettaglioPagamento><ModalitaPagamento>${p.modalita === 'Contanti' ? 'MP01' : 'MP05'}</ModalitaPagamento>${p.scadenza ? `<DataScadenzaPagamento>${p.scadenza}</DataScadenzaPagamento>` : ''}<ImportoPagamento>${f2(p.importo)}</ImportoPagamento>${p.iban ? `<IBAN>${esc(p.iban.replace(/\s/g, ''))}</IBAN>` : ''}</DettaglioPagamento>`,
        )
        .join('')}</DatiPagamento>`
    : '';

  const bollo = t.bollo > 0 ? `<DatiBollo><BolloVirtuale>SI</BolloVirtuale><ImportoBollo>${f2(t.bollo)}</ImportoBollo></DatiBollo>` : '';
  const causale = doc.note ? `<Causale>${esc(doc.note.slice(0, 200))}</Causale>` : '';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<p:FatturaElettronica versione="${formato}" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<FatturaElettronicaHeader>
<DatiTrasmissione><IdTrasmittente><IdPaese>${esc(s.paeseIva || 'IT')}</IdPaese><IdCodice>${esc(s.cf)}</IdCodice></IdTrasmittente><ProgressivoInvio>${esc(doc.progressivoInvio)}</ProgressivoInvio><FormatoTrasmissione>${formato}</FormatoTrasmissione><CodiceDestinatario>${esc(codiceDest)}</CodiceDestinatario>${pecDest}</DatiTrasmissione>
<CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>${esc(s.paeseIva || 'IT')}</IdPaese><IdCodice>${esc(s.piva)}</IdCodice></IdFiscaleIVA><CodiceFiscale>${esc(s.cf)}</CodiceFiscale><Anagrafica>${anagrafica(s)}</Anagrafica><RegimeFiscale>RF19</RegimeFiscale></DatiAnagrafici>${sede(s)}${contatti(s)}</CedentePrestatore>
<CessionarioCommittente><DatiAnagrafici>${idCliente}${cfCliente}<Anagrafica>${anagrafica(c)}</Anagrafica></DatiAnagrafici>${sede(c)}</CessionarioCommittente>
</FatturaElettronicaHeader>
<FatturaElettronicaBody>
<DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Divisa>EUR</Divisa><Data>${doc.data}</Data><Numero>${esc(doc.numero)}</Numero>${bollo}<ImportoTotaleDocumento>${f2(t.totale)}</ImportoTotaleDocumento>${causale}</DatiGeneraliDocumento></DatiGenerali>
<DatiBeniServizi>${dettaglio}<DatiRiepilogo><AliquotaIVA>0.00</AliquotaIVA><Natura>N2.2</Natura><ImponibileImporto>${f2(t.esente)}</ImponibileImporto><Imposta>0.00</Imposta><RiferimentoNormativo>${esc(s.regime === 'RF19' ? 'Art.1, c.54-89, L. 190/2014' : String(s.regimeTesto || '').slice(0, 100))}</RiferimentoNormativo></DatiRiepilogo></DatiBeniServizi>
${pagamenti}
</FatturaElettronicaBody>
</p:FatturaElettronica>
`;
  return { xml, filename: `${s.paeseIva || 'IT'}${s.cf}_${String(doc.progressivoInvio || '').replace(/^AF/, '').slice(-5)}.xml`, warnings, errors: [] };
}
