// Récupère le dernier cours de clôture des titres listés dans prices/tickers.json
// (source : Yahoo Finance) et écrit web/prices.json, publié avec l'application.
// Usage : node tools/fetch-prices.mjs [--probe SYMBOLE]
// Exécuté par GitHub Actions (.github/workflows/pages.yml) chaque jour de bourse.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
const UA = 'Mozilla/5.0 (compatible; portefeuille-prices/1.0)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Nom de fichier sûr pour un symbole (CW8.PA, ^FCHI…) — même règle que dans l'app. */
export const historyFile = (symbol) => symbol.replace(/[^A-Za-z0-9.-]/g, '_') + '.json';

/** Historique des clôtures quotidiennes (5 ans) : { t: [secondes], c: [cours] }. */
export async function fetchHistory(symbol, fetchImpl = fetch) {
  let lastErr;
  for (const host of HOSTS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=5y&interval=1d`;
        const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
        if (res.status === 429 || res.status >= 500) { lastErr = new Error(`HTTP ${res.status}`); await sleep(1500 * (attempt + 1)); continue; }
        if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); break; }
        const r = (await res.json())?.chart?.result?.[0];
        const ts = r?.timestamp || [], cl = r?.indicators?.quote?.[0]?.close || [];
        let currency = String(r?.meta?.currency || '').trim();
        const div = currency === 'GBp' || currency === 'GBX' ? 100 : 1;
        if (div === 100) currency = 'GBP';
        const t = [], c = [];
        ts.forEach((x, i) => { if (typeof cl[i] === 'number') { t.push(x); c.push(Math.round((cl[i] / div) * 1e4) / 1e4); } });
        if (!t.length) { lastErr = new Error('historique vide'); break; }
        return { symbol, currency: currency.toUpperCase(), t, c };
      } catch (e) { lastErr = e; await sleep(1000); }
    }
  }
  throw lastErr || new Error('échec');
}

export async function fetchQuote(symbol, fetchImpl = fetch) {
  let lastErr;
  for (const host of HOSTS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`;
        const res = await fetchImpl(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
        if (res.status === 429 || res.status >= 500) { lastErr = new Error(`HTTP ${res.status}`); await sleep(1500 * (attempt + 1)); continue; }
        if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); break; }
        const j = await res.json();
        const r = j?.chart?.result?.[0];
        const m = r?.meta;
        if (!m || typeof m.regularMarketPrice !== 'number') { lastErr = new Error(j?.chart?.error?.description || 'réponse sans cours'); break; }
        let currency = String(m.currency || '').trim();
        // Les cotations londoniennes sont en pence (GBp / GBX)
        const div = currency === 'GBp' || currency === 'GBX' ? 100 : 1;
        if (div === 100) currency = 'GBP';
        const closes = r.indicators?.quote?.[0]?.close?.filter((x) => typeof x === 'number') || [];
        const prev = closes.length >= 2 ? closes[closes.length - 2] : (m.chartPreviousClose ?? null);
        const r4 = (n) => Math.round((n / div) * 1e4) / 1e4;
        return {
          price: r4(m.regularMarketPrice),
          previousClose: prev == null ? null : r4(prev),
          currency: currency.toUpperCase(),
          time: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null,
          exchange: m.exchangeName || null,
        };
      } catch (e) { lastErr = e; await sleep(1000); }
    }
  }
  throw lastErr || new Error('échec');
}

async function main() {
  const probe = process.argv.indexOf('--probe');
  if (probe > 0) { console.log(process.argv[probe + 1], await fetchQuote(process.argv[probe + 1])); return; }

  const list = JSON.parse(await readFile(path.join(root, 'prices/tickers.json'), 'utf8'));
  const out = { updatedAt: new Date().toISOString(), source: 'Yahoo Finance (clôture)', quotes: {} };
  let ok = 0, ko = 0;
  await mkdir(path.join(root, 'web/history'), { recursive: true });
  for (const t of list.tickers || []) {
    if (!t.symbol) continue;
    try {
      const q = await fetchQuote(t.symbol);
      out.quotes[t.symbol] = { ...q, name: t.name || null, isin: t.isin || null, aliases: t.aliases || [] };
      console.log(`✓ ${t.symbol} ${q.price} ${q.currency}`);
      ok++;
      try {
        const h = await fetchHistory(t.symbol);
        await writeFile(path.join(root, 'web/history', historyFile(t.symbol)), JSON.stringify({ ...h, name: t.name || null }));
        console.log(`  historique : ${h.t.length} jours`);
      } catch (e) { console.warn(`  historique ${t.symbol} : ${e.message}`); }
    } catch (e) {
      console.warn(`✗ ${t.symbol} : ${e.message}`);
      ko++;
    }
    await sleep(400);
  }
  await writeFile(path.join(root, 'web/prices.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`${ok} cours récupérés, ${ko} échec(s).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
