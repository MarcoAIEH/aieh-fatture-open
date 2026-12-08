// Dati di FANTASIA per la demo pubblica. Nessun dato reale: nomi, partite IVA, codici fiscali e IBAN sono d'esempio.
const iso = (d) => d.toISOString().slice(0, 10);
const giorni = (n) => iso(new Date(Date.now() - n * 86400000));
const IBAN = 'IT60X0542811101000000123456'; // IBAN d'esempio usato nella documentazione

export function seed() {
  const anno = new Date().getFullYear();
  const settings = {
    nome: 'Mario', cognome: 'Rossi', piva: '12345678903', paeseIva: 'IT', cf: 'RSSMRA80A01H501U',
    indirizzo: 'Via Esempio', civico: '1', cap: '20100', comune: 'Milano', provincia: 'MI', nazione: 'IT',
    email: 'mario@esempio.it', telefono: '3330000000', pec: 'mario@pec.esempio.it', sito: 'esempio.it',
    regime: 'RF19',
    regimeTesto: 'Regime forfettario Art.1, c. 54-89, L. 190/2014 non soggetta ad IVA né a ritenuta ai sensi dell’Art. 1, C. 67',
    esenzioneTesto: 'Non soggetto - Regime forfettario Art.1, c. 54-89, L. 190/2014 non soggetta ad IVA né a ritenuta ai sensi dell’Art. 1, C. 67 L. 190/2014 e successive modificazioni',
    bolloImporto: 2, bolloSoglia: 77.47, bolloTesto: 'assolto ai sensi del Decreto MEF 28 dicembre 2018',
    iban: IBAN, colore: '#0F172A', serieFattura: 'FE',
    contatori: { fattura: { anno, ultimo: 2 }, proforma: { anno, ultimo: 3 }, preventivo: { anno, ultimo: 0 }, progressivoInvio: 2 },
  };
  const clients = [
    { id: 'c-rossi-pack', tipo: 'azienda', nazione: 'IT', denominazione: 'Verdi Packaging S.r.l.', piva: '01234567897', cf: '', indirizzo: 'Via delle Prove 12', cap: '40100', comune: 'Bologna', provincia: 'BO', codiceDestinatario: 'ABC1234', pec: '', email: '', telefono: '' },
    { id: 'c-bianchi', tipo: 'persona', nazione: 'IT', denominazione: '', nome: 'Anna', cognome: 'Bianchi', piva: '', cf: 'BNCNNA85C41F205Z', indirizzo: 'Corso Esempio 5', cap: '10100', comune: 'Torino', provincia: 'TO', codiceDestinatario: '', pec: 'anna.bianchi@pec.esempio.it', email: '', telefono: '' },
    { id: 'c-studio', tipo: 'azienda', nazione: 'IT', denominazione: 'Studio Neri & Associati', piva: '09876543217', cf: '', indirizzo: 'Piazza Demo 3', cap: '50100', comune: 'Firenze', provincia: 'FI', codiceDestinatario: '', pec: 'studioneri@pec.esempio.it', email: '', telefono: '' },
  ];
  const pag = (importo, scadenza, pagato) => ({ modalita: 'Bonifico bancario', iban: IBAN, scadenza, importo, pagato, auto: false });
  const docs = [
    {
      id: 'd-demo-fe2', tipo: 'fattura', stato: 'emessa', numero: '2/FE', anno, progressivo: 2, progressivoInvio: '00002', emessaIl: new Date().toISOString(),
      data: giorni(12), clienteId: 'c-rossi-pack', clienteSnap: clients[0], bollo: true, note: `Rif. Proforma n.2/${String(anno).slice(2)} del ${giorni(20).split('-').reverse().join('/')}`,
      righe: [{ tipo: 'riga', descrizione: 'Workshop di governo dell’AI per il team operativo', importo: 1800, quantita: 1, iva: 0 }],
      pagamenti: [pag(1800, giorni(12), true)],
    },
    {
      id: 'd-demo-pf3', tipo: 'proforma', stato: 'bozza', numero: `3/${String(anno).slice(2)}`, anno, progressivo: 3,
      data: giorni(1), clienteId: 'c-studio', bollo: true, note: '',
      righe: [
        { tipo: 'riga', descrizione: 'Mappa dei processi e priorità di automazione', importo: 1500, quantita: 1, iva: 0 },
        { tipo: 'riga', descrizione: 'Sessione di formazione per il team', importo: 400, quantita: 2, iva: 0, sconto: { tipo: '%', valore: 10 } },
      ],
      pagamenti: [pag(2220, giorni(-7), false)],
    },
  ];
  return { settings, clients, docs };
}
