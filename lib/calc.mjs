// Calcoli di documento: righe, sconti, IVA, bollo. Una sola fonte, usata da server, PDF, XML e test.
export const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const num = (v) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

export function calcRiga(r) {
  if (r.tipo === 'testo') return { ...r, lordo: 0, scontoImporto: 0, totale: 0 };
  const lordo = r2(num(r.importo) * num(r.quantita ?? 1));
  const v = num(r.sconto?.valore);
  const sconto = v > 0 ? r2(r.sconto.tipo === '€' ? v : (lordo * v) / 100) : 0;
  return { ...r, lordo, scontoImporto: sconto, totale: r2(lordo - sconto) };
}

export function calcDoc(doc, settings) {
  const righe = (doc.righe || []).map(calcRiga);
  const imponibile = r2(righe.reduce((s, r) => s + r.totale, 0));
  const basi = {};
  for (const r of righe) {
    if (r.tipo === 'testo') continue;
    const a = num(r.iva);
    basi[a] = r2((basi[a] ?? 0) + r.totale);
  }
  const iva = r2(Object.entries(basi).reduce((s, [a, base]) => s + (base * Number(a)) / 100, 0));
  const totale = r2(imponibile + iva);
  const forfettario = settings.regime === 'RF19';
  const esente = r2(basi[0] ?? 0);
  const bollo = forfettario && doc.bollo !== false && esente > settings.bolloSoglia ? settings.bolloImporto : 0;
  return { righe, imponibile, iva, totale, basi, esente, bollo };
}
