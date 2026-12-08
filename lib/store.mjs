// Archivio JSON locale (data/, fuori da Git). Scrittura atomica.
// Al primo avvio carica i dati iniziali: quelli reali da lib/seed.local.mjs (non versionato) se esiste, altrimenti i dati di fantasia di demo/seed.mjs.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const DATA_DIR = process.env.FATTURE_DATA_DIR || fileURLToPath(new URL('../data/', import.meta.url));

mkdirSync(DATA_DIR, { recursive: true });

const origine = await import('./seed.local.mjs').catch(() => import('../demo/seed.mjs'));
export const seed = origine.seed;
export const haDatiReali = existsSync(fileURLToPath(new URL('./seed.local.mjs', import.meta.url)));

export function load(name, fallback) {
  const f = join(DATA_DIR, `${name}.json`);
  if (!existsSync(f)) return fallback;
  return JSON.parse(readFileSync(f, 'utf8'));
}

export function save(name, data) {
  const f = join(DATA_DIR, `${name}.json`);
  writeFileSync(`${f}.tmp`, JSON.stringify(data, null, 2) + '\n');
  renameSync(`${f}.tmp`, f);
}

export function seedIfEmpty() {
  const iniziale = seed();
  for (const k of ['settings', 'clients', 'docs']) if (!existsSync(join(DATA_DIR, `${k}.json`))) save(k, iniziale[k]);
}
