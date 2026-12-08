# AIEH Fatture

App per **proforma, preventivi e fatture** in regime forfettario, costruita da zero con Claude Code come strumento personale. È pubblicata come **caso studio**: per vedere come nasce un'app e dove conviene fermarsi.

> ## ⚠️ Non trasmette al Sistema di Interscambio (SdI)
> L'app produce PDF e XML FatturaPA. **Una fattura non è emessa finché non passa da SdI**: va caricata a parte (portale dell'Agenzia delle Entrate, PEC o un servizio di fatturazione). Il controllo XSD non copre tutte le regole di SdI: un file valido qui può essere scartato. Nessuna conservazione a norma. Non è consulenza fiscale e non è mantenuta: usala a tuo rischio e confrontati con il commercialista.

Il progetto è fermo dal 7/12/2026: integrare l'invio via PEC (spedizione, notifiche, scarti, conservazione) era complessità inutile rispetto a un servizio di fatturazione da circa 30 € l'anno più IVA.

## Cosa fa
- Rubrica clienti (azienda, persona fisica, PA, estero), righe con sconto, bollo, rate di pagamento.
- Proforma, preventivi e fatture con serie proprie. Da proforma a fattura con riferimento.
- Fattura emessa = numero assegnato, non più modificabile.
- PDF e XML FatturaPA (FPR12/FPA12, regime RF19, Natura N2.2, bollo virtuale).
- Importazione di un archivio JSON, senza duplicati e con copia di sicurezza.
- Server MCP (`mcp/server.mjs`) per far usare l'app a Claude.

## Avvio
Serve Node 22 o più recente e `xmllint` (già presente su macOS). Nessuna dipendenza npm.

```bash
npm start
```
Poi apri http://127.0.0.1:4010

```bash
npm test
```

Per il PDF diretto serve Chromium di Playwright; senza, l'app offre l'anteprima di stampa.

## Dati
Al primo avvio carica **dati inventati** (`demo/seed.mjs`). I tuoi dati vivono in `data/`, esclusa da Git. Non committarli.

## Claude e l'app (MCP)
Con l'app avviata:
```bash
claude mcp add aieh-fatture -- node "$PWD/mcp/server.mjs"
```
L'emissione di una fattura richiede `conferma: true`, dopo il tuo ok.

## Su un server tuo
Il server accetta connessioni di rete solo con `FATTURE_USER`, `FATTURE_PASSWORD` (Basic Auth, sempre dietro HTTPS) e `FATTURE_ALLOWED_HOSTS`. `Dockerfile.app` usa un volume su `/data`; `Dockerfile.demo` serve la sola demo con dati inventati. Backup e sicurezza sono a tuo carico.

## Struttura
`lib/engine.mjs` logica condivisa · `lib/calc.mjs` calcoli · `lib/render.mjs` documento HTML · `lib/xml.mjs` XML · `lib/pdf.mjs` PDF · `lib/store.mjs` archivio JSON · `server.mjs` server · `public/` interfaccia · `demo/` dati inventati · `scripts/importa.mjs` importazione

## Licenza
Apache 2.0: vedi [LICENSE](LICENSE) e [NOTICE](NOTICE). Gli schemi in `xsd/` restano dei rispettivi titolari.
