# CLAUDE.md

Leggi `README.md`. App Node senza dipendenze: la logica sta in `lib/engine.mjs`, server e MCP sono sottili.

- Mai dati reali nel repository: stanno in `data/`.
- Nessun invio a SdI. Non aggiungerlo senza una decisione esplicita.
- L'emissione di una fattura è irreversibile: sempre conferma dell'utente.
- Dopo ogni modifica: `npm test`.
- Testi e interfaccia in italiano. Commit solo se richiesti.
