import { calcDoc, num, r2 } from '/lib/calc.mjs';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (n) => `${new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' }).format(n)} €`;
const dmy = (iso) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const TITOLI = { fattura: 'Fattura', proforma: 'Proforma', preventivo: 'Preventivo', nota_credito: 'Nota di credito' };
const PLURALI = { fattura: 'Fatture', proforma: 'Proforma', preventivo: 'Preventivi' };
const nomeCliente = (c) => (c ? c.denominazione || [c.nome, c.cognome].filter(Boolean).join(' ') : '');

let S = null; // { settings, clients, docs }
let E = null; // editor: { doc, locked, timer, dirty }

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status, data: j });
  return j;
}
const refresh = async () => (S = await api('/api/state'));
async function downloadUrl(u) {
  const r = await fetch(u);
  if (!r.ok) return toast((await r.json().catch(() => ({}))).error || 'Download non riuscito', true);
  const nome = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'file';
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await r.blob()), download: nome });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
}

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast${err ? ' err' : ''}`;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), err ? 6000 : 2600);
}

/* ---------- layout ---------- */
function nextNumbers() {
  const y = new Date().getFullYear();
  const c = S.settings.contatori;
  const n = (k) => (c[k].anno === y ? c[k].ultimo : 0) + 1;
  return { fattura: `${n('fattura')}/${S.settings.serieFattura}`, proforma: `${n('proforma')}/${String(y).slice(2)}`, preventivo: `PV-${n('preventivo')}/${String(y).slice(2)}` };
}

function layout(inner, route) {
  const cnt = (f) => S.docs.filter(f).length;
  const nav = (href, label, n) => `<a href="${href}" class="${route === href ? 'on' : ''}">${label}${n != null ? `<span class="count">${n}</span>` : ''}</a>`;
  $('#app').innerHTML = `<div class="shell"><aside class="side">
    <div class="brand"><img src="/assets/logo.png" alt="">AIEH Fatture</div>
    ${nav('#/', 'Inizio')}
    <div class="grp">Crea</div>
    <button class="nav" data-new="fattura">＋ Nuova fattura</button>
    <button class="nav" data-new="proforma">＋ Nuova proforma</button>
    <button class="nav" data-new="preventivo">＋ Nuovo preventivo</button>
    <div class="grp">Documenti</div>
    ${nav('#/lista/bozza', 'Bozze', cnt((d) => d.tipo === 'fattura' && d.stato === 'bozza'))}
    ${nav('#/lista/fattura', 'Fatture', cnt((d) => d.tipo === 'fattura' || d.tipo === 'nota_credito'))}
    ${nav('#/lista/proforma', 'Proforma', cnt((d) => d.tipo === 'proforma'))}
    ${nav('#/lista/preventivo', 'Preventivi', cnt((d) => d.tipo === 'preventivo'))}
    <div class="grp">Archivio</div>
    ${nav('#/clienti', 'Clienti', S.clients.length)}
    ${nav('#/impostazioni', 'Impostazioni')}
    <div class="foot">Dati salvati solo su questo Mac.<br>Nessun invio a SdI: PDF e XML si caricano a mano sul portale AdE.</div>
  </aside><main>${inner}</main></div>`;
}

/* ---------- viste ---------- */
function viewHome() {
  const n = nextNumbers();
  const recenti = [...S.docs].reverse().slice(0, 6);
  layout(
    `<h1>Inizio</h1><p class="sub">Proforma, preventivi e fatture, con le tue serie di numerazione.</p>
    <div class="cards"><div class="stat"><div class="l">Prossima fattura</div><div class="v">${esc(n.fattura)}</div></div>
    <div class="stat"><div class="l">Prossima proforma</div><div class="v">${esc(n.proforma)}</div></div>
    <div class="stat"><div class="l">Prossimo preventivo</div><div class="v">${esc(n.preventivo)}</div></div></div>
    <div class="row" style="margin-bottom:22px"><button class="btn pri" data-new="fattura">Nuova fattura</button><button class="btn" data-new="proforma">Nuova proforma</button><button class="btn" data-new="preventivo">Nuovo preventivo</button></div>
    <h2 style="font-size:16px;margin:0 0 10px">Ultimi documenti</h2>${tabellaDocs(recenti)}`,
    '#/',
  );
}

function tabellaDocs(list) {
  if (!list.length) return '<div class="card empty">Nessun documento.</div>';
  return `<table class="t"><thead><tr><th>Documento</th><th>Data</th><th>Cliente</th><th class="n">Totale</th><th>Stato</th></tr></thead><tbody>${list
    .map(
      (d) =>
        `<tr class="link" data-open="${d.id}"><td><b>${TITOLI[d.tipo]} ${esc(d.numero || 'bozza')}</b></td><td>${dmy(d.data)}</td><td>${esc(d.cliente) || '<span class="saved">—</span>'}</td><td class="n">${eur(d.calc.totale)}</td><td><span class="badge ${d.tipo === 'fattura' ? d.stato : ''}">${d.tipo === 'fattura' ? { bozza: 'Bozza', emessa: 'Emessa', inviata: 'Caricata su AdE' }[d.stato] : TITOLI[d.tipo]}</span></td></tr>`,
    )
    .join('')}</tbody></table>`;
}

function viewList(tipo) {
  const bozze = tipo === 'bozza';
  const list = S.docs.filter((d) => (bozze ? d.tipo === 'fattura' && d.stato === 'bozza' : d.tipo === tipo || (tipo === 'fattura' && d.tipo === 'nota_credito'))).reverse();
  layout(
    `<div class="top"><div><h1>${bozze ? 'Bozze' : PLURALI[tipo]}</h1><p class="sub">${list.length} document${list.length === 1 ? 'o' : 'i'}</p></div><button class="btn pri" data-new="${bozze ? 'fattura' : tipo}">＋ Nuov${tipo === 'preventivo' ? 'o' : 'a'} ${bozze ? 'fattura' : TITOLI[tipo].toLowerCase()}</button></div>${tabellaDocs(list)}`,
    `#/lista/${tipo}`,
  );
}

function viewClienti() {
  layout(
    `<div class="top"><div><h1>Clienti</h1><p class="sub">Rubrica usata da proforma, preventivi e fatture.</p></div><button class="btn pri" data-cliente="">＋ Nuovo cliente</button></div>
    ${
      S.clients.length
        ? `<table class="t"><thead><tr><th>Nome</th><th>P.IVA / C.F.</th><th>Sede</th><th>Recapito fattura</th></tr></thead><tbody>${S.clients
            .map(
              (c) =>
                `<tr class="link" data-cliente="${c.id}"><td><b>${esc(nomeCliente(c))}</b><div class="saved">${{ azienda: 'Azienda', persona: 'Persona fisica', pa: 'Pubblica Amministrazione' }[c.tipo]}</div></td><td>${esc(c.piva || c.cf)}</td><td>${esc([c.comune, c.provincia && `(${c.provincia})`].filter(Boolean).join(' '))}</td><td>${esc(c.codiceDestinatario || c.pec || '—')}</td></tr>`,
            )
            .join('')}</tbody></table>`
        : '<div class="card empty">Nessun cliente.</div>'
    }`,
    '#/clienti',
  );
}

function viewImpostazioni() {
  const s = S.settings;
  const f = (k, label, type = 'text') => `<div class="field"><label>${label}</label><input type="${type}" data-s="${k}" value="${esc(s[k])}"></div>`;
  const c = (k, label) => `<div class="field"><label>${label}</label><input type="number" min="0" data-c="${k}" value="${s.contatori[k].ultimo}"></div>`;
  layout(
    `<div class="top"><div><h1>Impostazioni</h1><p class="sub">I miei dati, regime fiscale e numerazione.</p></div><button class="btn pri" id="save-settings">Salva impostazioni</button></div>
    <div class="card"><span class="lab u">Dati aziendali</span><div class="body" style="display:grid;gap:12px;margin-top:12px">
      <div class="g2">${f('nome', 'Nome')}${f('cognome', 'Cognome')}</div><div class="g2">${f('piva', 'Partita IVA')}${f('cf', 'Codice fiscale')}</div>
      <span class="lab" style="margin-top:6px">Sede</span><div class="g3">${f('indirizzo', 'Indirizzo')}${f('civico', 'Civico')}${f('cap', 'CAP')}</div><div class="g2">${f('comune', 'Comune')}${f('provincia', 'Provincia')}</div>
      <span class="lab" style="margin-top:6px">Contatti</span><div class="g2">${f('email', 'Email')}${f('telefono', 'Telefono')}</div><div class="g2">${f('pec', 'PEC')}${f('sito', 'Sito web')}</div>
    </div></div>
    <div class="card"><span class="lab u">Regime e pagamento</span><div class="body" style="display:grid;gap:12px;margin-top:12px">
      <div class="g2"><div class="field"><label>Regime fiscale</label><select data-s="regime"><option value="RF19" ${s.regime === 'RF19' ? 'selected' : ''}>RF19 · Forfettario</option></select></div>${f('iban', 'IBAN predefinito')}</div>
      <div class="field"><label>Testo esenzione IVA (in fattura)</label><textarea rows="3" data-s="esenzioneTesto">${esc(s.esenzioneTesto)}</textarea></div>
      <div class="field"><label>Testo regime fiscale (piè di pagina)</label><textarea rows="2" data-s="regimeTesto">${esc(s.regimeTesto)}</textarea></div>
      <div class="g2">${f('bolloImporto', 'Bollo (€)', 'number')}${f('bolloSoglia', 'Soglia bollo (€)', 'number')}</div>
    </div></div>
    <div class="card"><span class="lab u">Numerazione</span><p class="hint">Ultimo numero già usato per ogni serie: il prossimo documento sarà il successivo. Va allineato con il programma usato finora prima del primo uso reale.</p>
      <div class="g3" style="grid-template-columns:repeat(3,1fr);margin-top:12px">${c('fattura', `Ultima fattura (N/${s.serieFattura})`)}${c('proforma', 'Ultima proforma (N/AA)')}${c('preventivo', 'Ultimo preventivo (PV-N/AA)')}</div>
      <p class="hint" style="margin-top:12px">Anno della serie: ${s.contatori.fattura.anno}. Il contatore riparte da 1 a gennaio.</p></div>
    <div class="card"><span class="lab u">Aspetto dei documenti</span><div class="field"><label>Colore titoli (PDF)</label><input type="text" data-s="colore" value="${esc(s.colore)}" style="max-width:160px"></div><p class="hint">Logo: sostituisci il file <code>tools/fatture/assets/logo.png</code>. Font Plus Jakarta Sans, palette scura.</p></div>`,
    '#/impostazioni',
  );
}

/* ---------- editor ---------- */
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
function setPath(o, p, v) {
  const ks = p.split('.');
  const last = ks.pop();
  ks.reduce((a, k) => a[k], o)[last] = v;
}

function clientBlock(doc) {
  const c = E.locked && doc.clienteSnap ? doc.clienteSnap : S.clients.find((x) => x.id === doc.clienteId);
  const card = c
    ? `<div class="who"><b>${esc(nomeCliente(c))}</b><div>${esc([c.indirizzo, [c.cap, c.comune].filter(Boolean).join(' ') + (c.provincia ? ` (${c.provincia})` : '')].filter(Boolean).join(', '))}</div>${c.piva ? `<div>P.IVA ${esc(c.piva)}</div>` : ''}${c.cf ? `<div>C.F. ${esc(c.cf)}</div>` : ''}${c.codiceDestinatario ? `<div>Cod. Destinatario ${esc(c.codiceDestinatario)}</div>` : c.pec ? `<div>PEC ${esc(c.pec)}</div>` : ''}</div>`
    : '<div class="saved">Cerca un cliente o creane uno nuovo.</div>';
  return `<div class="cli"><span class="lab u">Destinatario</span>
    ${E.locked ? '' : '<input type="text" id="cli-q" placeholder="Cerca cliente…" autocomplete="off" style="margin-bottom:10px"><div class="menu" id="cli-menu" hidden></div>'}
    ${card}${E.locked ? '' : `<div class="links">${c ? `<a data-cliente="${c.id}">MODIFICA</a> <span>|</span> ` : ''}<a data-cliente="">NUOVO CLIENTE +</a></div>`}</div>`;
}

function editorHtml() {
  const d = E.doc;
  const s = S.settings;
  const L = E.locked ? 'disabled' : '';
  const righe = d.righe
    .map((r, i) => {
      if (r.tipo === 'testo') {
        return `<div class="ln"><div style="grid-column:1/-5"><input type="text" ${L} data-f="righe.${i}.descrizione" value="${esc(r.descrizione)}" placeholder="Riga di testo (nessun importo)"></div><div></div><div></div><div></div>${menuRiga(i, r)}</div>`;
      }
      return `<div class="ln"><input type="text" ${L} data-f="righe.${i}.descrizione" value="${esc(r.descrizione)}" placeholder="Nome prodotto o servizio">
        <input type="number" step="0.01" ${L} data-f="righe.${i}.importo" data-t="num" value="${r.importo}">
        <input type="number" step="0.01" ${L} data-f="righe.${i}.quantita" data-t="num" value="${r.quantita}">
        <select ${L} data-f="righe.${i}.iva" data-t="num">${(s.regime === 'RF19' ? [0] : [0, 4, 5, 10, 22]).map((v) => `<option value="${v}" ${num(r.iva) === v ? 'selected' : ''}>${v}%</option>`).join('')}</select>
        <div class="tot" id="rt-${i}">0,00 €</div>${menuRiga(i, r)}
        ${r.sconto ? `<div class="sc">Sconto <input type="number" step="0.01" min="0" ${L} data-f="righe.${i}.sconto.valore" data-t="num" value="${r.sconto.valore}"><select ${L} data-f="righe.${i}.sconto.tipo"><option value="%" ${r.sconto.tipo === '%' ? 'selected' : ''}>%</option><option value="€" ${r.sconto.tipo === '€' ? 'selected' : ''}>€</option></select><span id="rs-${i}"></span></div>` : ''}</div>`;
    })
    .join('');
  const pagamenti = d.pagamenti
    .map(
      (p, i) =>
        `<div class="pr"><select ${L} data-f="pagamenti.${i}.modalita">${['Bonifico bancario', 'Contanti', 'Carta di pagamento', 'Assegno'].map((m) => `<option ${p.modalita === m ? 'selected' : ''}>${m}</option>`).join('')}</select>
        <input type="text" ${L} data-f="pagamenti.${i}.iban" value="${esc(p.iban)}" placeholder="IBAN"><input type="date" ${L} data-f="pagamenti.${i}.scadenza" value="${esc(p.scadenza)}">
        <input type="number" step="0.01" ${L} data-f="pagamenti.${i}.importo" data-t="payimp" value="${p.importo}">
        <label class="chk"><input type="checkbox" ${E.locked ? `data-pagato="${i}"` : `${L} data-f="pagamenti.${i}.pagato" data-t="bool"`} ${p.pagato ? 'checked' : ''}>Pagato</label>${E.locked || d.pagamenti.length < 2 ? '<span></span>' : `<button class="x" data-act="pag-del" data-i="${i}" title="Rimuovi">✕</button>`}</div>`,
    )
    .join('');
  return `<div class="doc">
    <div class="dochead"><div><img src="/assets/logo.png" alt=""></div><div class="ti"><b>${TITOLI[d.tipo]} ${esc(d.numero || 'bozza')}</b><div class="saved">del ${dmy(d.data)}</div></div></div>
    <div class="parti"><div class="who"><span class="lab u">Da</span><b>${esc(s.nome)} ${esc(s.cognome)}</b><div>${esc([s.indirizzo, s.civico].filter(Boolean).join(' '))}, ${esc(s.cap)} ${esc(s.comune)} (${esc(s.provincia)})</div><div>P.IVA ${esc(s.paeseIva)}${esc(s.piva)}</div><div>C.F. ${esc(s.cf)}</div><div>${esc(s.email)} · ${esc(s.telefono)}</div><div>PEC: ${esc(s.pec)}</div><div class="links"><a href="#/impostazioni">MODIFICA</a></div></div>${clientBlock(d)}</div>
    <div class="meta"><div class="field"><label>Tipo di documento</label><select disabled><option>${TITOLI[d.tipo]}</option></select></div>
      <div class="field"><label>Numero</label><input type="text" ${d.tipo === 'fattura' ? 'disabled' : L} data-f="numero" value="${esc(d.numero)}" placeholder="${d.tipo === 'fattura' ? 'Assegnato all’emissione' : ''}"></div>
      <div class="field"><label>Data</label><input type="date" ${L} data-f="data" value="${esc(d.data)}"></div></div>
    <div class="lines"><div class="lh"><div>Descrizione</div><div>Imponibile</div><div>Quantità</div><div>IVA</div><div class="n">Totale</div><div></div></div>${righe}</div>
    ${E.locked ? '' : '<button class="btn addline" data-act="riga-add">＋ Aggiungi prodotto/servizio</button>'}
    <div class="chips"><span class="chip dis" title="Non applicabile al regime forfettario">Cassa previdenziale / INPS</span><span class="chip dis" title="Non applicabile al regime forfettario">Ritenuta d’acconto / enasarco</span>
      <span class="chip ${d.note || E.noteOpen ? 'on' : ''}" data-act="note">Note</span><span class="chip dis" title="Non disponibile in questa versione">Allegati</span>
      ${s.regime === 'RF19' ? `<span class="chip ${d.bollo !== false ? 'on' : ''}" data-act="bollo">Bollo</span>` : ''}</div>
    ${d.note || E.noteOpen ? `<div class="notes field"><label>Note${d.tipo === 'fattura' ? ' (nella causale dell’XML)' : ''}</label><textarea rows="2" ${L} data-f="note">${esc(d.note)}</textarea></div>` : ''}
    <div class="exbox" id="exbox"></div>
    <div class="riep"><div class="r"><span>Imponibile</span><span id="riep-imp"></span></div><div class="r" id="riep-iva-row"><span>IVA</span><span id="riep-iva"></span></div><div class="r"><span>Totale ${TITOLI[d.tipo].toLowerCase()}</span><span id="riep-tot"></span></div><div class="dov"><span>Importo dovuto</span><span id="riep-dov"></span></div></div>
    <div class="pay"><div class="ph"><div>Modalità di pagamento</div><div>IBAN</div><div>Data scadenza</div><div>Importo</div><div></div><div></div></div>${pagamenti}
      ${E.locked ? '' : '<button class="btn" style="margin-top:8px" data-act="pag-add">＋ Aggiungi pagamento / rata</button>'}<p class="hint" id="pay-warn" style="margin-top:8px;color:var(--bad)"></p></div></div>`;
}

function menuRiga(i, r) {
  if (E.locked) return '<div></div>';
  return `<details class="rowmenu"><summary>⋯</summary><div class="pop">
    <button data-act="riga-dup" data-i="${i}">Duplica riga</button>
    ${r.tipo === 'testo' ? '' : `<button data-act="riga-sconto" data-i="${i}">${r.sconto ? 'Rimuovi sconto' : 'Aggiungi sconto'}</button>`}
    <button data-act="riga-testo" data-i="${i}">Aggiungi riga testuale</button>
    ${E.doc.righe.length > 1 ? `<button class="x" data-act="riga-del" data-i="${i}">Elimina riga</button>` : ''}</div></details>`;
}

function updateDerived() {
  const d = E.doc;
  const s = S.settings;
  const t = calcDoc(d, s);
  const forf = s.regime === 'RF19';
  t.righe.forEach((r, i) => {
    const el = $(`#rt-${i}`);
    if (el) el.textContent = eur(r.totale);
    const sc = $(`#rs-${i}`);
    if (sc) sc.textContent = r.scontoImporto ? `−${eur(r.scontoImporto)}` : '';
  });
  if (d.pagamenti.length === 1 && d.pagamenti[0].auto !== false) {
    d.pagamenti[0].importo = t.totale;
    const inp = $('[data-f="pagamenti.0.importo"]');
    if (inp && document.activeElement !== inp) inp.value = t.totale;
  }
  $('#exbox').innerHTML = `${forf && t.esente > 0 ? `<div><b>ESENZIONI IVA</b> ${eur(t.esente)} - ${esc(s.esenzioneTesto)}</div>` : ''}${t.bollo > 0 ? `<div><b>BOLLO</b> Importo: ${eur(t.bollo)} ${esc(s.bolloTesto)}</div>` : ''}${!forf || t.esente <= 0 ? '' : ''}` || '';
  $('#exbox').hidden = !$('#exbox').innerHTML;
  $('#riep-imp').textContent = eur(forf ? 0 : t.imponibile);
  $('#riep-iva-row').hidden = forf || !t.iva;
  $('#riep-iva').textContent = eur(t.iva);
  $('#riep-tot').textContent = eur(t.totale);
  $('#riep-dov').textContent = eur(t.totale);
  const somma = r2(d.pagamenti.reduce((a, p) => a + num(p.importo), 0));
  $('#pay-warn').textContent = d.pagamenti.length && somma !== t.totale ? `I pagamenti (${eur(somma)}) non coincidono con il totale (${eur(t.totale)}).` : '';
}

function topbar() {
  const d = E.doc;
  const btn = (act, label, cls = '') => `<button class="btn ${cls}" data-act="${act}">${label}</button>`;
  const nota = d.tipo === 'nota_credito';
  const emessa = (d.tipo === 'fattura' && d.stato !== 'bozza') || nota;
  return `<div class="top"><div><h1>${E.locked ? '' : 'Modifica '}${TITOLI[d.tipo].toLowerCase()}${d.numero ? ` ${esc(d.numero)}` : ''}</h1><span class="saved" id="saved">${d.tipo === 'fattura' ? { bozza: 'Bozza', emessa: 'Emessa: non modificabile', inviata: `Caricata su AdE il ${dmy(d.inviataIl)}: non modificabile` }[d.stato] : nota ? 'Importata da un altro programma: non modificabile' : 'Salvataggio automatico'}</span></div>
    <div class="row">${btn('anteprima', 'Anteprima')}${btn('pdf', 'Scarica PDF')}${emessa && !d.importata ? btn('xml', 'Esporta XML') : ''}
    ${d.tipo !== 'fattura' && !nota ? btn('converti', 'Converti in fattura') : ''}${nota ? '' : btn('duplica', 'Duplica')}${!emessa ? btn('elimina', 'Elimina', 'danger') : ''}
    ${d.tipo === 'fattura' && d.stato === 'bozza' ? btn('emetti', 'Emetti fattura', 'pri') : ''}${d.tipo === 'fattura' && d.stato === 'emessa' ? btn('inviata', 'Segna come caricata su AdE', 'pri') : ''}</div></div>`;
}

function viewDoc(id) {
  const d = S.docs.find((x) => x.id === id);
  if (!d) return (location.hash = '#/');
  const doc = JSON.parse(JSON.stringify(d));
  delete doc.calc;
  E = { doc, locked: (doc.tipo === 'fattura' && doc.stato !== 'bozza') || doc.tipo === 'nota_credito', timer: null, noteOpen: false };
  layout(`<div id="editor-top">${topbar()}</div><div id="editor">${editorHtml()}</div>`, `#/lista/${doc.tipo === 'fattura' ? (doc.stato === 'bozza' ? 'bozza' : 'fattura') : doc.tipo === 'nota_credito' ? 'fattura' : doc.tipo}`);
  updateDerived();
}
const rerenderEditor = () => {
  const y = scrollY;
  $('#editor').innerHTML = editorHtml();
  $('#editor-top').innerHTML = topbar();
  updateDerived();
  scrollTo(0, y);
};

function scheduleSave() {
  if (E.locked) return;
  clearTimeout(E.timer);
  E.dirty = true;
  const s = $('#saved');
  if (s) s.textContent = 'Modifiche non salvate…';
  E.timer = setTimeout(saveNow, 500);
}
async function saveNow() {
  if (!E?.dirty || E.locked) return;
  clearTimeout(E.timer);
  E.dirty = false;
  const { data, clienteId, bollo, note, righe, pagamenti, numero } = E.doc;
  try {
    const u = await api(`/api/docs/${E.doc.id}`, { method: 'PUT', body: { data, clienteId, bollo, note, righe, pagamenti, numero } });
    const i = S.docs.findIndex((x) => x.id === u.id);
    S.docs[i] = u;
    const s = $('#saved');
    if (s) s.textContent = 'Salvato';
  } catch (e) {
    toast(e.message, true);
  }
}

/* ---------- modali ---------- */
function openModal(html, onReady) {
  const m = $('#modal');
  m.innerHTML = `<div class="mbox">${html}</div>`;
  m.hidden = false;
  onReady?.(m);
}
const closeModal = () => ($('#modal').hidden = true);

function clienteModal(id) {
  const base = { tipo: 'azienda', nazione: 'IT', denominazione: '', nome: '', cognome: '', piva: '', cf: '', indirizzo: '', cap: '', comune: '', provincia: '', codiceDestinatario: '', pec: '', email: '', telefono: '', codiceUnivoco: '' };
  const c = { ...base, ...(S.clients.find((x) => x.id === id) || {}) };
  const draw = () => {
    const f = (k, label, extra = '') => `<div class="field"><label>${label}</label><input type="text" data-k="${k}" value="${esc(c[k])}" ${extra}></div>`;
    $('#modal .mbox').innerHTML = `<header>${id ? 'Modifica cliente' : 'Nuovo cliente'}<button class="x" data-act="close">✕</button></header><div class="body">
      <div class="radios">${[['azienda', 'Azienda'], ['persona', 'Persona fisica'], ['pa', 'Pubblica Amministrazione']].map(([v, l]) => `<label><input type="radio" name="tipo" value="${v}" ${c.tipo === v ? 'checked' : ''}>${l}</label>`).join('')}</div>
      ${c.tipo === 'azienda' ? `${f('denominazione', 'Denominazione *')}<div class="g2">${f('piva', 'Partita IVA')}${f('cf', 'Codice fiscale')}</div>` : ''}
      ${c.tipo === 'persona' ? `<div class="g2">${f('nome', 'Nome *')}${f('cognome', 'Cognome *')}</div><div class="g2">${f('cf', 'Codice fiscale')}${f('piva', 'Partita IVA (se ce l’ha)')}</div>` : ''}
      ${c.tipo === 'pa' ? `${f('denominazione', 'Ente o ufficio *')}<div class="g2">${f('codiceUnivoco', 'Codice univoco ufficio')}${f('cf', 'Codice fiscale')}</div><p class="hint">Le fatture alla PA usano il formato FPA12: serve il codice univoco ufficio (6 caratteri). CIG e CUP non sono gestiti.</p>` : ''}
      <div class="g3">${f('indirizzo', 'Indirizzo (via e civico)')}${f('cap', 'CAP')}${f('provincia', 'Prov.')}</div><div class="g2">${f('comune', 'Comune')}${f('nazione', 'Nazione (2 lettere, es. IT, GB)', 'maxlength="2"')}</div>
      ${c.tipo !== 'pa' ? `<div class="g2">${f('codiceDestinatario', 'Codice destinatario (7 caratteri)', 'maxlength="7"')}${f('pec', 'PEC')}</div>` : ''}
      <div class="g2">${f('email', 'Email')}${f('telefono', 'Telefono')}</div></div>
      <footer><div>${id ? '<button class="btn danger" data-act="cliente-del">Elimina</button>' : ''}</div><div class="row"><button class="btn" data-act="close">Annulla</button><button class="btn pri" data-act="cliente-save">Salva cliente</button></div></footer>`;
    $$('#modal [name=tipo]').forEach((r) => r.addEventListener('change', () => { collect(); c.tipo = r.value; draw(); }));
  };
  const collect = () => $$('#modal [data-k]').forEach((i) => (c[i.dataset.k] = i.dataset.k === 'nazione' ? i.value.trim().toUpperCase() : i.value.trim()));
  openModal('', () => draw());
  $('#modal').onclick = async (ev) => {
    const a = ev.target.closest('[data-act]')?.dataset.act;
    if (ev.target === $('#modal') || a === 'close') return closeModal();
    if (a === 'cliente-save') {
      collect();
      try {
        const saved = id ? await api(`/api/clients/${id}`, { method: 'PUT', body: c }) : await api('/api/clients', { method: 'POST', body: c });
        await refresh();
        closeModal();
        if (E && !id) {
          E.doc.clienteId = saved.id;
          scheduleSave();
          rerenderEditor();
        } else route();
        toast('Cliente salvato');
      } catch (e) {
        toast(e.message, true);
      }
    }
    if (a === 'cliente-del' && confirm('Eliminare il cliente?')) {
      try {
        await api(`/api/clients/${id}`, { method: 'DELETE' });
        await refresh();
        closeModal();
        route();
      } catch (e) {
        toast(e.message, true);
      }
    }
  };
}

/* ---------- azioni ---------- */
async function azione(a, el) {
  const d = E?.doc;
  const i = Number(el?.dataset.i);
  const edit = (fn) => { fn(); rerenderEditor(); scheduleSave(); };
  switch (a) {
    case 'riga-add': return edit(() => d.righe.push({ tipo: 'riga', descrizione: '', importo: 0, quantita: 1, iva: 0 }));
    case 'riga-dup': return edit(() => d.righe.splice(i + 1, 0, JSON.parse(JSON.stringify(d.righe[i]))));
    case 'riga-del': return edit(() => d.righe.splice(i, 1));
    case 'riga-testo': return edit(() => d.righe.splice(i + 1, 0, { tipo: 'testo', descrizione: '' }));
    case 'riga-sconto': return edit(() => { if (d.righe[i].sconto) delete d.righe[i].sconto; else d.righe[i].sconto = { tipo: '%', valore: 0 }; });
    case 'pag-add': return edit(() => { d.pagamenti[0] && (d.pagamenti[0].auto = false); d.pagamenti.push({ modalita: 'Bonifico bancario', iban: S.settings.iban, scadenza: '', importo: 0, pagato: false, auto: false }); });
    case 'pag-del': return edit(() => d.pagamenti.splice(i, 1));
    case 'note': return edit(() => (E.noteOpen = !E.noteOpen));
    case 'bollo': return edit(() => (d.bollo = d.bollo === false));
    case 'anteprima': await saveNow(); return window.open(`/doc/${d.id}/print`, '_blank');
    case 'pdf': {
      await saveNow();
      const r = await fetch(`/doc/${d.id}/pdf`);
      if (r.status === 501) {
        const j = await r.json();
        toast(j.error, true);
        return window.open(j.fallback, '_blank');
      }
      if (!r.ok) return toast((await r.json()).error, true);
      const b = await r.blob();
      const nome = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] || 'documento.pdf';
      const u = URL.createObjectURL(b);
      Object.assign(document.createElement('a'), { href: u, download: nome }).click();
      return URL.revokeObjectURL(u);
    }
    case 'xml': {
      const chk = await api(`/api/docs/${d.id}/xml?check=1`);
      if (chk.errors.length) return toast(chk.errors.join(' '), true);
      if (chk.warnings.length && !confirm(`Attenzione:\n\n• ${chk.warnings.join('\n• ')}\n\nL’XML è una bozza da validare con l’XSD ufficiale prima del caricamento su AdE. Scaricarlo comunque?`)) return;
      if (!chk.warnings.length && !confirm('L’XML è una bozza da validare con l’XSD ufficiale prima del caricamento su AdE. Scaricarlo?')) return;
      return downloadUrl(`/api/docs/${d.id}/xml`);
    }
    case 'converti': { await saveNow(); const f = await api(`/api/docs/${d.id}/converti`, { method: 'POST' }); await refresh(); return (location.hash = `#/doc/${f.id}`); }
    case 'duplica': { await saveNow(); const f = await api(`/api/docs/${d.id}/duplica`, { method: 'POST' }); await refresh(); return (location.hash = `#/doc/${f.id}`); }
    case 'elimina': {
      if (!confirm('Eliminare questo documento?')) return;
      E.dirty = false;
      await api(`/api/docs/${d.id}`, { method: 'DELETE' });
      await refresh();
      return (location.hash = '#/');
    }
    case 'emetti': {
      await saveNow();
      const emetti = (conferma) => api(`/api/docs/${d.id}/emetti`, { method: 'POST', body: { conferma } });
      try {
        await emetti(false);
      } catch (e) {
        if (!e.data?.richiedeConferma) return toast(e.message, true);
        if (!confirm(`${e.message}\n\nEmettere comunque la fattura?`)) return;
        try { await emetti(true); } catch (e2) { return toast(e2.message, true); }
      }
      await refresh();
      toast('Fattura emessa. Esporta PDF e XML.');
      return route();
    }
    case 'inviata': {
      if (!confirm('Confermi di aver caricato la fattura sul portale dell’Agenzia delle Entrate?')) return;
      await api(`/api/docs/${d.id}/inviata`, { method: 'POST', body: {} });
      await refresh();
      return route();
    }
  }
}

/* ---------- eventi ---------- */
document.addEventListener('click', async (ev) => {
  const t = ev.target;
  const nuovo = t.closest('[data-new]');
  if (nuovo) {
    try {
      const d = await api('/api/docs', { method: 'POST', body: { tipo: nuovo.dataset.new } });
      await refresh();
      location.hash = `#/doc/${d.id}`;
    } catch (e) { toast(e.message, true); }
    return;
  }
  const open = t.closest('[data-open]');
  if (open) return (location.hash = `#/doc/${open.dataset.open}`);
  const cli = t.closest('[data-cliente]');
  if (cli) return clienteModal(cli.dataset.cliente);
  const it = t.closest('[data-pick]');
  if (it && E) {
    E.doc.clienteId = it.dataset.pick;
    rerenderEditor();
    return scheduleSave();
  }
  const act = t.closest('#editor [data-act], #editor-top [data-act]');
  if (act) {
    try { await azione(act.dataset.act, act); } catch (e) { toast(e.message, true); }
    return;
  }
  if (t.id === 'save-settings') return saveSettings();
  if (!t.closest('.cli')) $('#cli-menu')?.setAttribute('hidden', '');
});

document.addEventListener('input', (ev) => {
  const t = ev.target;
  if (t.id === 'cli-q' && E) {
    const q = t.value.toLowerCase();
    const list = S.clients.filter((c) => !q || `${nomeCliente(c)} ${c.piva} ${c.cf}`.toLowerCase().includes(q));
    const m = $('#cli-menu');
    m.innerHTML = list.length ? list.map((c) => `<button data-pick="${c.id}">${esc(nomeCliente(c))}<small>${esc(c.piva || c.cf)} · ${esc(c.comune)}</small></button>`).join('') : '<button disabled>Nessun cliente: usa “Nuovo cliente”</button>';
    m.hidden = false;
    return;
  }
  const f = t.dataset?.f;
  if (!f || !E || E.locked) return;
  const tipo = t.dataset.t;
  let v = t.value;
  if (tipo === 'num') v = v === '' ? 0 : Number(v);
  if (tipo === 'bool') v = t.checked;
  if (tipo === 'payimp') {
    v = v === '' ? 0 : Number(v);
    E.doc.pagamenti[Number(f.split('.')[1])].auto = false;
  }
  setPath(E.doc, f, v);
  updateDerived();
  scheduleSave();
});
document.addEventListener('change', async (ev) => {
  const i = ev.target.dataset?.pagato;
  if (i === undefined || !E) return;
  try {
    await api(`/api/docs/${E.doc.id}/pagato`, { method: 'POST', body: { indice: Number(i), pagato: ev.target.checked } });
    E.doc.pagamenti[Number(i)].pagato = ev.target.checked;
    await refresh();
    toast('Stato del pagamento aggiornato');
  } catch (err) { ev.target.checked = !ev.target.checked; toast(err.message, true); }
});
document.addEventListener('focusin', (ev) => {
  if (ev.target.id === 'cli-q') ev.target.dispatchEvent(new Event('input', { bubbles: true }));
});

async function saveSettings() {
  const s = structuredClone(S.settings);
  $$('[data-s]').forEach((i) => (s[i.dataset.s] = i.type === 'number' ? Number(i.value) : i.value.trim()));
  $$('[data-c]').forEach((i) => (s.contatori[i.dataset.c].ultimo = Number(i.value)));
  try {
    await api('/api/settings', { method: 'PUT', body: s });
    await refresh();
    toast('Impostazioni salvate');
  } catch (e) { toast(e.message, true); }
}

/* ---------- router ---------- */
async function route() {
  await saveNow();
  E = null;
  if (!S) await refresh();
  const h = location.hash || '#/';
  let m;
  if ((m = h.match(/^#\/doc\/([\w-]+)/))) return viewDoc(m[1]);
  if ((m = h.match(/^#\/lista\/(\w+)/))) return viewList(m[1]);
  if (h === '#/clienti') return viewClienti();
  if (h === '#/impostazioni') return viewImpostazioni();
  return viewHome();
}
addEventListener('hashchange', route);
addEventListener('beforeunload', () => { if (E?.dirty) saveNow(); });
route();
