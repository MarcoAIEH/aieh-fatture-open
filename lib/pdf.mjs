// HTML → PDF. Usa Playwright/Chromium se disponibile; altrimenti l'app offre l'anteprima di stampa (Stampa → Salva come PDF).
// Prova ogni copia di Playwright trovata finché una trova il suo Chromium (le revisioni dei browser cambiano tra versioni).
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const require = createRequire(import.meta.url);

function candidates() {
  const list = [process.env.PLAYWRIGHT_PATH, 'playwright'];
  try {
    const root = execSync('npm root -g', { encoding: 'utf8' }).trim();
    list.push(`${root}/@playwright/mcp/node_modules/playwright`, `${root}/playwright`);
  } catch {}
  return list.filter(Boolean);
}

async function launch() {
  let ultimo;
  for (const c of candidates()) {
    let pw;
    try {
      pw = require(c);
    } catch {
      continue;
    }
    try {
      return await pw.chromium.launch();
    } catch (e) {
      ultimo = e;
    }
  }
  throw Object.assign(new Error(ultimo ? 'Chromium non installato per Playwright' : 'Playwright non trovato'), { code: 'PDF_UNAVAILABLE', cause: ultimo });
}

export async function htmlToPdf(html) {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle' }).catch(() => {});
    return await page.pdf({ format: 'A4', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  } finally {
    await browser.close();
  }
}
