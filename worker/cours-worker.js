// Relais de cours pour l'application Portefeuille (Cloudflare Workers, offre gratuite).
// Il ne fait que deux choses, en lecture seule : rechercher un titre et renvoyer
// l'historique de son cours (source Yahoo Finance), avec les en-têtes CORS
// nécessaires à l'app. Aucune donnée personnelle ne transite par ici.
//
// Déploiement : dash.cloudflare.com → Workers & Pages → Create → Worker
// → coller ce fichier → Deploy. Copier ensuite l'adresse *.workers.dev
// dans l'app (Réglages → Cours en direct).

const UA = 'Mozilla/5.0 (compatible; portefeuille-cours/1.0)';
const RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'max']);
const INTERVALS = new Set(['5m', '15m', '30m', '60m', '1d', '1wk', '1mo']);
const SYMBOL = /^[A-Za-z0-9.^=\-]{1,20}$/;

const json = (body, status = 200, maxAge = 60) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'cache-control': `public, max-age=${maxAge}`,
  },
});

async function yahoo(path, ctx, maxAge) {
  const cache = caches.default;
  const key = new Request(`https://cache.local${path}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  let res;
  for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
    res = await fetch(`https://${host}${path}`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (res.ok) break;
  }
  if (!res.ok) return json({ error: `source indisponible (${res.status})` }, 502, 0);
  const out = json(await res.json(), 200, maxAge);
  ctx.waitUntil(cache.put(key, out.clone()));
  return out;
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return json({}, 204);
    if (request.method !== 'GET') return json({ error: 'méthode non autorisée' }, 405, 0);
    const url = new URL(request.url);

    if (url.pathname === '/search') {
      const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
      if (!q) return json({ quotes: [] });
      return yahoo(`/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0&lang=fr-FR&region=FR`, ctx, 3600);
    }

    if (url.pathname === '/chart') {
      const symbol = url.searchParams.get('symbol') || '';
      const range = url.searchParams.get('range') || '1mo';
      const interval = url.searchParams.get('interval') || '1d';
      if (!SYMBOL.test(symbol) || !RANGES.has(range) || !INTERVALS.has(interval)) return json({ error: 'paramètres invalides' }, 400, 0);
      const short = range === '1d' || range === '5d';
      return yahoo(`/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`, ctx, short ? 60 : 1800);
    }

    return json({ ok: true, service: 'cours Portefeuille', routes: ['/search?q=', '/chart?symbol=&range=&interval='] });
  },
};
