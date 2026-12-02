'use strict';

/* ==========================================================================
   Marchés : cours et historique des actions / ETF, courbes interactives,
   points d'achat, prix de revient et évolution du portefeuille.
   Sources :
   - history/<SYMBOLE>.json : 5 ans de clôtures des titres suivis (publié chaque jour)
   - prices.json : dernier cours des titres suivis
   - relais « cours en direct » facultatif (Réglages) : recherche de n'importe quel
     titre et cours intrajournaliers (voir worker/cours-worker.js)
   ========================================================================== */

const RANGES = [
  { k: '1J', days: 1, svc: ['1d', '5m'], live: true },
  { k: '1S', days: 7, svc: ['5d', '30m'], live: true },
  { k: '1M', days: 31, svc: ['1mo', '1d'] },
  { k: '6M', days: 183, svc: ['6mo', '1d'] },
  { k: '1A', days: 366, svc: ['1y', '1d'] },
  { k: '5A', days: 1830, svc: ['5y', '1wk'] },
];

const svcUrl = () => String(state.settings.quoteService || '').trim().replace(/\/+$/, '');
const historyFileName = (symbol) => symbol.replace(/[^A-Za-z0-9.-]/g, '_') + '.json';
const chartCache = new Map();

async function getJSON(url, ttl = 5 * 60 * 1000) {
  const c = chartCache.get(url);
  if (c && Date.now() - c.at < ttl) return c.data;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  chartCache.set(url, { at: Date.now(), data });
  return data;
}

/** Normalise une réponse « chart » Yahoo (via le relais). */
function fromYahoo(j) {
  const r = j?.chart?.result?.[0];
  if (!r) throw new Error(j?.chart?.error?.description || j?.error || 'titre introuvable');
  const m = r.meta || {};
  let cur = String(m.currency || '').trim();
  const div = cur === 'GBp' || cur === 'GBX' ? 100 : 1;
  if (div === 100) cur = 'GBP';
  const cl = r.indicators?.quote?.[0]?.close || [];
  const t = [], c = [];
  (r.timestamp || []).forEach((x, i) => { if (typeof cl[i] === 'number') { t.push(x * 1000); c.push(cl[i] / div); } });
  return {
    symbol: m.symbol, name: m.longName || m.shortName || m.symbol, exchange: m.fullExchangeName || m.exchangeName || '',
    currency: cur.toUpperCase() || 'USD', price: (m.regularMarketPrice ?? c[c.length - 1]) / div,
    prevClose: m.chartPreviousClose != null ? m.chartPreviousClose / div : null, t, c,
  };
}

/** Historique d'un titre pour une période. Utilise le relais s'il est configuré, sinon le fichier publié. */
async function getSeries(symbol, rangeKey) {
  const R = RANGES.find((r) => r.k === rangeKey) || RANGES[2];
  const svc = svcUrl();
  if (svc) {
    try {
      return fromYahoo(await getJSON(`${svc}/chart?symbol=${encodeURIComponent(symbol)}&range=${R.svc[0]}&interval=${R.svc[1]}`, R.live ? 60 * 1000 : 30 * 60 * 1000));
    } catch (e) { if (R.live) throw e; /* sinon on tente le fichier publié */ }
  }
  if (R.live) throw new Error('needs-service');
  const h = await getJSON(`./history/${historyFileName(symbol)}?d=${today()}`, 60 * 60 * 1000);
  const from = Date.now() - R.days * 86400000;
  const t = [], c = [];
  h.t.forEach((x, i) => { if (x * 1000 >= from) { t.push(x * 1000); c.push(h.c[i]); } });
  const q = latestQuote(symbol);
  // Ajoute le dernier cours connu s'il est plus récent que l'historique
  if (q && q.time && Date.parse(q.time) > (t[t.length - 1] || 0) + 3600e3) { t.push(Date.parse(q.time)); c.push(num(q.price)); }
  return { symbol, name: h.name || symbol, exchange: '', currency: h.currency, price: c[c.length - 1], prevClose: q?.previousClose ?? null, t, c };
}

let quotesFileCache = null;
async function loadQuotesFile() {
  try { quotesFileCache = await getJSON(`./prices.json?d=${Math.floor(Date.now() / 36e5)}`, 10 * 60 * 1000); } catch { quotesFileCache = null; }
  return quotesFileCache;
}
function latestQuote(symbol) { return quotesFileCache?.quotes?.[symbol] || null; }

/* ---------- Courbe interactive (SVG + glisser le doigt) ---------- */

const fmtDateLong = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtDateTime = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Dessine une courbe dans `el`.
 * opts.series : [{ t:[ms], v:[nombre], color, fill, dash, label }]
 * opts.markers : [{ t, v, label }] (points d'achat) · opts.refs : [{ v, label, color }]
 * opts.fmt(v) : format des valeurs · opts.intraday : dates avec heure · opts.onScrub(info|null)
 */
function mountChart(el, opts) {
  const series = opts.series.filter((s) => s.t.length);
  if (!series.length) { el.innerHTML = '<div class="empty" style="padding:30px 0"><p>Pas de données pour cette période.</p></div>'; return; }
  const W = Math.max(280, el.clientWidth || 340), H = el.clientHeight || 220;
  const padT = 14, padB = 22, padL = 2, padR = 2;
  const allT = series.flatMap((s) => s.t), allV = series.flatMap((s) => s.v).concat((opts.refs || []).map((r) => r.v), (opts.markers || []).map((m) => m.v));
  const x0 = Math.min(...allT), x1 = Math.max(...allT);
  let y0 = Math.min(...allV), y1 = Math.max(...allV);
  if (y0 === y1) { y0 -= 1; y1 += 1; }
  const yp = (y1 - y0) * 0.08; y0 -= yp; y1 += yp;
  const X = (t) => padL + ((t - x0) / (x1 - x0 || 1)) * (W - padL - padR);
  const Y = (v) => padT + (1 - (v - y0) / (y1 - y0)) * (H - padT - padB);
  const fmtX = (t) => (opts.intraday ? fmtDateTime : fmtDateLong).format(new Date(t));
  const paths = series.map((s, si) => {
    const d = s.t.map((t, i) => `${i ? 'L' : 'M'}${X(t).toFixed(1)},${Y(s.v[i]).toFixed(1)}`).join('');
    const area = s.fill ? `<path d="${d}L${X(s.t[s.t.length - 1]).toFixed(1)},${H - padB}L${X(s.t[0]).toFixed(1)},${H - padB}Z" fill="url(#g${el.id}${si})"/>` : '';
    return `<defs><linearGradient id="g${el.id}${si}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${s.color}" stop-opacity=".22"/><stop offset="1" stop-color="${s.color}" stop-opacity="0"/></linearGradient></defs>
      ${area}<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" ${s.dash ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');
  const refs = (opts.refs || []).filter((r) => r.v >= y0 && r.v <= y1).map((r) => `
    <line x1="0" x2="${W}" y1="${Y(r.v).toFixed(1)}" y2="${Y(r.v).toFixed(1)}" stroke="${r.color || 'var(--warn)'}" stroke-dasharray="4 4" stroke-width="1.2"/>
    <text x="${W - 4}" y="${(Y(r.v) - 4).toFixed(1)}" text-anchor="end" style="fill:${r.color || 'var(--warn)'}">${esc(r.label)}</text>`).join('');
  const markers = (opts.markers || []).filter((m) => m.t >= x0 - 86400000 && m.t <= x1 + 86400000).map((m) => `
    <circle cx="${X(Math.min(Math.max(m.t, x0), x1)).toFixed(1)}" cy="${Y(m.v).toFixed(1)}" r="5" fill="var(--card)" stroke="var(--accent)" stroke-width="2.5"><title>${esc(m.label)}</title></circle>`).join('');
  const mid = x0 + (x1 - x0) / 2;
  el.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="touch-action:pan-y">
    <line class="grid" x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}"/>
    ${refs}${paths}${markers}
    <text x="${padL}" y="${H - 6}">${esc(fmtDateLong.format(new Date(x0)))}</text>
    ${x1 - x0 > 5 * 86400000 ? `<text x="${X(mid)}" y="${H - 6}" text-anchor="middle">${esc(fmtDateLong.format(new Date(mid)))}</text>` : ''}
    <text x="${W - padR}" y="${H - 6}" text-anchor="end">${esc(opts.intraday ? fmtDateTime.format(new Date(x1)) : fmtDateLong.format(new Date(x1)))}</text>
    <g data-cross style="display:none">
      <line data-vl y1="${padT - 6}" y2="${H - padB}" stroke="var(--muted)" stroke-width="1"/>
      ${series.map((s, i) => `<circle data-dot="${i}" r="4.5" fill="${s.color}" stroke="var(--card)" stroke-width="2"/>`).join('')}
    </g>
  </svg>`;
  const svg = el.querySelector('svg'), cross = svg.querySelector('[data-cross]'), vl = svg.querySelector('[data-vl]');
  const base = series[0];
  const scrub = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const t = x0 + ((px - padL) / (W - padL - padR)) * (x1 - x0);
    let i = 0, best = Infinity;
    base.t.forEach((x, k) => { const d = Math.abs(x - t); if (d < best) { best = d; i = k; } });
    const tx = X(base.t[i]);
    cross.style.display = ''; vl.setAttribute('x1', tx); vl.setAttribute('x2', tx);
    const values = series.map((s, si) => {
      let j = 0, b = Infinity; s.t.forEach((x, k) => { const d = Math.abs(x - base.t[i]); if (d < b) { b = d; j = k; } });
      const dot = svg.querySelector(`[data-dot="${si}"]`); dot.setAttribute('cx', X(s.t[j])); dot.setAttribute('cy', Y(s.v[j]));
      return { label: s.label, v: s.v[j] };
    });
    opts.onScrub?.({ t: base.t[i], label: fmtX(base.t[i]), values, index: i });
  };
  const stop = () => { cross.style.display = 'none'; opts.onScrub?.(null); };
  svg.addEventListener('pointerdown', (e) => { scrub(e); });
  svg.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons || e.pressure) scrub(e); });
  svg.addEventListener('pointerup', stop); svg.addEventListener('pointerleave', stop); svg.addEventListener('pointercancel', stop);
}

/* ---------- Données du portefeuille ---------- */

/** Titres détenus (avec symbole connu), regroupés par symbole. */
function holdings() {
  const out = [];
  for (const a of state.accounts) {
    for (const p of a.positions || []) {
      const txs = (a.transactions || []).filter((t) => findPosition({ positions: [p] }, t) === p).sort((x, y) => x.date.localeCompare(y.date));
      out.push({ a, p, symbol: p.symbol || '', txs, cur: a.currency || base() });
    }
  }
  return out;
}

/* ---------- Onglet Marchés ---------- */

function viewMarkets() {
  const mine = holdings().filter((h) => h.symbol);
  const watch = (state.watchlist || []).filter((w) => !mine.some((h) => h.symbol === w.symbol));
  const svc = svcUrl();
  const row = (symbol, name, sub) => `<div class="row tappable" data-action="security" data-symbol="${esc(symbol)}" data-name="${esc(name)}">
      <div class="badge" style="font-size:12px;font-weight:700">${esc(symbol.split('.')[0].slice(0, 4))}</div>
      <div class="main"><div class="title">${esc(name)}</div><div class="sub">${esc(sub)}</div></div>
      <div class="spark" data-spark="${esc(symbol)}"></div>
      <div class="amount" data-quote="${esc(symbol)}"><span class="muted">…</span></div></div>`;
  setTimeout(fillMarketRows, 0);
  return `
    <div class="card" style="padding:10px 12px">
      <form data-search-form style="display:flex;gap:8px;margin:0">
        <input name="q" type="search" placeholder="${svc ? 'Rechercher une action, un ETF… (ex. Airbus, CW8)' : 'Recherche : activez le relais dans Réglages'}" autocomplete="off"
          style="flex:1;min-width:0;border:1px solid var(--line);background:var(--bg);border-radius:10px;padding:10px 12px;font-size:16px" ${svc ? '' : 'disabled'}>
        <button class="btn" style="padding:10px 14px" ${svc ? '' : 'disabled'}>OK</button>
      </form>
      <div data-search-results></div>
      ${svc ? '' : `<p class="muted" style="font-size:13px;margin:8px 2px 0">Pour chercher <strong>n'importe quelle</strong> action ou ETF et voir le cours en direct, activez le relais gratuit : <a href="#" data-action="service-help">comment faire</a>.</p>`}
    </div>
    <div class="section-title"><h2>Mes titres</h2></div>
    <div class="card" style="padding-top:4px;padding-bottom:4px">${mine.map((h) => row(h.symbol, h.p.name, `${h.a.name} · ${fmtQty.format(num(h.p.qty))} titres`)).join('') || '<div class="empty"><p>Importez vos opérations pour voir vos titres ici.</p></div>'}</div>
    ${watch.length ? `<div class="section-title"><h2>Favoris</h2></div>
      <div class="card" style="padding-top:4px;padding-bottom:4px">${watch.map((w) => row(w.symbol, w.name, w.exchange || w.symbol)).join('')}</div>` : ''}
    <p class="muted" style="font-size:12px;text-align:center">${svc ? 'Cours Yahoo Finance via votre relais (différé possible de 15 min).' : 'Cours de clôture, mis à jour chaque jour de bourse.'}</p>`;
}

async function fillMarketRows() {
  await loadQuotesFile();
  for (const el of document.querySelectorAll('[data-quote]')) {
    const symbol = el.dataset.quote;
    try {
      let s;
      try { s = await getSeries(symbol, '1J'); } catch { s = await getSeries(symbol, '1M'); }
      const prev = s.prevClose ?? (s.c.length > 1 ? s.c[s.c.length - 2] : null);
      const chg = prev ? (s.price - prev) / prev : null;
      el.innerHTML = `${money(s.price, false, s.currency)}${chg != null ? `<div class="sub ${chg >= 0 ? 'pos' : 'neg'}">${fmtPct.format(chg)}</div>` : ''}`;
      const sp = document.querySelector(`[data-spark="${CSS.escape(symbol)}"]`);
      if (sp && s.c.length > 1) {
        const lo = Math.min(...s.c), hi = Math.max(...s.c) || 1;
        const pts = s.c.map((v, i) => `${(i / (s.c.length - 1)) * 60},${22 - ((v - lo) / (hi - lo || 1)) * 20}`).join(' ');
        sp.innerHTML = `<svg viewBox="0 0 60 24" width="60" height="24"><polyline points="${pts}" fill="none" stroke="${s.c[s.c.length - 1] >= s.c[0] ? 'var(--pos)' : 'var(--neg)'}" stroke-width="1.6"/></svg>`;
      }
    } catch { el.innerHTML = '<span class="muted" style="font-size:13px">indisponible</span>'; }
  }
}

async function runSearch(q, box) {
  const svc = svcUrl(); if (!svc || !q.trim()) return;
  box.innerHTML = '<p class="muted" style="margin:10px 2px">Recherche…</p>';
  try {
    const j = await getJSON(`${svc}/search?q=${encodeURIComponent(q.trim())}`, 60 * 60 * 1000);
    const items = (j.quotes || []).filter((x) => x.symbol && ['EQUITY', 'ETF', 'MUTUALFUND', 'INDEX', 'CRYPTOCURRENCY'].includes(x.quoteType));
    box.innerHTML = items.length ? items.map((x) => `<div class="row tappable" data-action="security" data-symbol="${esc(x.symbol)}" data-name="${esc(x.longname || x.shortname || x.symbol)}" data-exchange="${esc(x.exchDisp || '')}">
        <div class="main"><div class="title">${esc(x.longname || x.shortname || x.symbol)}</div>
        <div class="sub">${esc(x.symbol)} · ${esc(x.exchDisp || '')} · ${esc({ EQUITY: 'Action', ETF: 'ETF', MUTUALFUND: 'Fonds', INDEX: 'Indice', CRYPTOCURRENCY: 'Crypto' }[x.quoteType] || x.quoteType)}</div></div></div>`).join('')
      : '<p class="muted" style="margin:10px 2px">Aucun résultat.</p>';
  } catch { box.innerHTML = '<p class="neg" style="margin:10px 2px">Relais injoignable. Vérifiez son adresse dans Réglages.</p>'; }
}

/* ---------- Fiche d'un titre (façon appli de courtage) ---------- */

async function securitySheet(symbol, name, exchange = '') {
  await loadQuotesFile();
  const held = holdings().filter((h) => h.symbol === symbol || (!h.symbol && up(h.p.name) === up(name)));
  const fav = (state.watchlist || []).some((w) => w.symbol === symbol);
  const live = !!svcUrl();
  let range = live ? '1J' : '1M';
  const body = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
      <div><div class="muted" style="font-size:14px">${esc(symbol)}${exchange ? ` · ${esc(exchange)}` : ''}</div>
        <div data-sec-price style="font-size:34px;font-weight:700;letter-spacing:-.02em">…</div>
        <div data-sec-change class="delta"></div></div>
      <button type="button" class="icon-btn" data-fav aria-label="Favori" style="font-size:22px">${fav ? '★' : '☆'}</button>
    </div>
    <div class="chart-box" id="secchart" style="height:230px"></div>
    <div class="chips" data-ranges style="justify-content:space-between">${RANGES.map((r) => `<button type="button" class="chip ${r.k === range ? 'on' : ''}" data-r="${r.k}" ${r.live && !live ? 'disabled style="opacity:.35"' : ''}>${r.k}</button>`).join('')}</div>
    ${held.length ? held.map((h) => {
      const v = num(h.p.qty) * num(h.p.price), c = num(h.p.qty) * num(h.p.pru), g = v - c;
      return `<div class="card" style="margin:0">
        <h2>Ma position · ${esc(h.a.name)}</h2>
        <div class="stats">
          <div><div class="muted" style="font-size:13px">Valeur</div><div class="v" style="font-size:20px">${money(v, false, h.cur)}</div><div class="muted" style="font-size:13px">${fmtQty.format(num(h.p.qty))} titres</div></div>
          <div><div class="muted" style="font-size:13px">Gain</div><div class="v ${g >= 0 ? 'pos' : 'neg'}" style="font-size:20px">${signedMoney(round2(g), h.cur)}</div><div class="delta ${g >= 0 ? 'pos' : 'neg'}">${c ? fmtPct.format(g / c) : ''}</div></div>
        </div>
        <div class="muted" style="font-size:13px;margin-top:8px">Prix de revient (PRU) ${esc(fmtCur(num(h.p.pru), h.cur))} · investi ${esc(fmtCur(c, h.cur))}</div>
        ${h.txs.length ? `<div style="margin-top:8px">${h.txs.slice().reverse().map((t) => {
          const bp = convert(t.unit_price, t.currency, h.cur), evo = bp ? (num(h.p.price) - bp) / bp : null;
          return `<div class="row" style="padding:8px 0"><div class="badge" style="width:30px;height:30px;font-size:14px">${t.side === 'buy' ? '🟢' : '🔴'}</div>
            <div class="main"><div class="title" style="font-size:15px">${t.side === 'buy' ? 'Achat' : 'Vente'} · ${esc(fmtDateLong.format(parseISO(t.date)))}</div>
            <div class="sub">${fmtQty.format(t.quantity)} × ${esc(fmtCur(t.unit_price, t.currency))} = ${esc(fmtCur(t.quantity * t.unit_price + t.fees, t.currency))}</div></div>
            <div class="amount">${t.side === 'buy' && evo != null ? `<span class="${evo >= 0 ? 'pos' : 'neg'}">${fmtPct.format(evo)}</span><div class="sub">depuis l'achat</div>` : ''}</div></div>`;
        }).join('')}</div>` : ''}
      </div>`;
    }).join('') : ''}
    <p class="muted" style="font-size:12px;margin:0">Glissez le doigt sur la courbe pour voir le cours à une date. ${held.some((h) => h.txs.length) ? 'Les ronds indiquent vos achats, la ligne pointillée votre prix de revient.' : ''}</p>`;
  const { form } = openSheet(name || symbol, body, {});
  const priceEl = $('[data-sec-price]', form), chgEl = $('[data-sec-change]', form), box = $('#secchart', form);

  const draw = async () => {
    box.innerHTML = '<div class="empty" style="padding:60px 0"><p>Chargement…</p></div>';
    let s;
    try { s = await getSeries(symbol, range); } catch (e) {
      box.innerHTML = `<div class="empty" style="padding:40px 0"><p>${e.message === 'needs-service' ? 'Le 1J et le 1S demandent le relais « cours en direct » (Réglages).' : 'Historique indisponible pour ce titre. Il sera disponible après sa prochaine mise à jour si vous le détenez, ou via le relais « cours en direct ».'}</p></div>`;
      priceEl.textContent = '—'; return;
    }
    const first = range === '1J' && s.prevClose ? s.prevClose : s.c[0];
    const last = s.c[s.c.length - 1];
    const setHeader = (v, label) => {
      const d = v - first;
      priceEl.innerHTML = money(v, false, s.currency);
      chgEl.className = `delta ${d >= 0 ? 'pos' : 'neg'}`;
      chgEl.innerHTML = `${signedMoney(round2(d), s.currency)} (${fmtPct.format(first ? d / first : 0)}) <span class="muted" style="font-weight:400">${esc(label)}</span>`;
    };
    const rangeLabel = { '1J': "aujourd'hui", '1S': 'sur 1 semaine', '1M': 'sur 1 mois', '6M': 'sur 6 mois', '1A': 'sur 1 an', '5A': 'sur 5 ans' }[range];
    setHeader(s.price ?? last, rangeLabel);
    const color = last >= first ? 'var(--pos)' : 'var(--neg)';
    const markers = [], refs = [];
    for (const h of held) {
      for (const t of h.txs) if (t.side === 'buy') markers.push({ t: parseISO(t.date).getTime() + 16 * 3600e3, v: convert(t.unit_price, t.currency, s.currency), label: `Achat ${t.date} à ${fmtCur(t.unit_price, t.currency)}` });
      if (num(h.p.pru)) refs.push({ v: convert(num(h.p.pru), h.cur, s.currency), label: `PRU ${fmtCur(convert(num(h.p.pru), h.cur, s.currency), s.currency)}` });
    }
    mountChart(box, {
      series: [{ t: s.t, v: s.c, color, fill: true, label: 'Cours' }],
      markers, refs, intraday: range === '1J' || range === '1S',
      onScrub: (info) => info ? setHeader(info.values[0].v, info.label) : setHeader(s.price ?? last, rangeLabel),
    });
  };
  $('[data-ranges]', form).addEventListener('click', (e) => {
    const b = e.target.closest('[data-r]'); if (!b || b.disabled) return;
    range = b.dataset.r;
    form.querySelectorAll('[data-r]').forEach((x) => x.classList.toggle('on', x === b));
    draw();
  });
  $('[data-fav]', form).addEventListener('click', (e) => {
    state.watchlist ||= [];
    const i = state.watchlist.findIndex((w) => w.symbol === symbol);
    if (i >= 0) state.watchlist.splice(i, 1); else state.watchlist.push({ symbol, name: name || symbol, exchange });
    e.currentTarget.textContent = i >= 0 ? '☆' : '★';
    save(); if (currentTab === 'markets') render();
    toast(i >= 0 ? 'Retiré des favoris' : 'Ajouté aux favoris');
  });
  draw();
}

/* ---------- Évolution du portefeuille (reconstituée depuis le 1er achat) ---------- */

/** Valeur quotidienne du portefeuille et montant investi, à partir des achats/ventes et de l'historique des cours. */
async function portfolioEvolution() {
  const hs = holdings().filter((h) => h.symbol && h.txs.length);
  if (!hs.length) return null;
  const hist = {};
  for (const h of hs) {
    if (hist[h.symbol]) continue;
    try { hist[h.symbol] = await getSeries(h.symbol, '5A'); } catch { /* titre ignoré */ }
  }
  const start = Math.min(...hs.map((h) => parseISO(h.txs[0].date).getTime()));
  const days = new Set();
  Object.values(hist).forEach((s) => s.t.forEach((t) => { if (t >= start - 86400000) days.add(new Date(t).toDateString()); }));
  const dates = [...days].map((d) => new Date(d).getTime()).sort((a, b) => a - b);
  if (!dates.length) return null;
  dates.push(new Date(new Date().toDateString()).getTime());
  const T = [], V = [], I = [];
  for (const d of dates) {
    let v = 0, inv = 0;
    for (const h of hs) {
      const s = hist[h.symbol]; if (!s) continue;
      let qty = 0, cost = 0;
      for (const t of h.txs) {
        if (parseISO(t.date).getTime() > d) break;
        const price = convert(t.unit_price, t.currency, h.cur), fees = convert(t.fees, t.currency, h.cur);
        if (t.side === 'buy') { cost += t.quantity * price + fees; qty += t.quantity; }
        else { const pru = qty ? cost / qty : 0; qty = Math.max(0, qty - t.quantity); cost = pru * qty; }
      }
      if (!qty && !cost) continue;
      // dernier cours connu à cette date (le jour même pour les achats, cours d'achat à défaut)
      let close = null;
      for (let k = s.t.length - 1; k >= 0; k--) if (s.t[k] <= d + 86400000) { close = convert(s.c[k], s.currency, h.cur); break; }
      if (close == null) close = qty ? cost / qty : 0;
      if (d >= dates[dates.length - 1] && num(h.p.price)) close = num(h.p.price);
      v += toBase(qty * close, h.cur); inv += toBase(cost, h.cur);
    }
    if (!inv && !T.length) continue; // pas encore investi
    T.push(d); V.push(round2(v)); I.push(round2(inv));
  }
  const markers = [];
  for (const h of hs) for (const t of h.txs) if (t.side === 'buy') {
    const d = parseISO(t.date).getTime(); let k = T.findIndex((x) => x >= d); if (k < 0) k = T.length - 1;
    markers.push({ t: T[k], v: V[k], label: `${h.p.name} : achat du ${t.date}` });
  }
  return { T, V, I, markers };
}

async function mountPortfolioChart(form) {
  const box = $('#pfchart', form), head = $('[data-pf-head]', form);
  if (!box) return;
  box.innerHTML = '<div class="empty" style="padding:50px 0"><p>Chargement de l\'historique…</p></div>';
  await loadQuotesFile();
  const evo = await portfolioEvolution();
  if (!evo || evo.T.length < 2) { box.innerHTML = '<div class="empty" style="padding:30px 0"><p>La courbe apparaîtra dès que l\'historique de vos titres sera publié (le soir du prochain jour de bourse).</p></div>'; return; }
  const setHead = (i, label) => {
    const g = evo.V[i] - evo.I[i];
    head.innerHTML = `<strong>${money(evo.V[i])}</strong> valeur · ${money(evo.I[i])} investis · <span class="${g >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(g))}${evo.I[i] ? ` (${fmtPct.format(g / evo.I[i])})` : ''}</span> <span class="muted">${esc(label)}</span>`;
  };
  setHead(evo.T.length - 1, "aujourd'hui");
  // Variation sur 7 / 30 jours calculée depuis l'historique des cours si l'app n'a pas encore son propre historique
  const n = evo.T.length - 1, gainAt = (k) => evo.V[k] - evo.I[k];
  for (const [sel, days] of [['[data-w]', 7], ['[data-m]', 30]]) {
    const el = $(sel, form); if (!el || el.textContent.trim() !== '—') continue;
    const cut = evo.T[n] - days * 86400000;
    let k = 0; for (let i = 0; i <= n; i++) if (evo.T[i] <= cut) k = i;
    const d = gainAt(n) - gainAt(k);
    el.className = `v ${d < 0 ? 'neg' : 'pos'}`; el.innerHTML = signedMoney(round2(d));
  }
  mountChart(box, {
    series: [
      { t: evo.T, v: evo.V, color: 'var(--accent)', fill: true, label: 'Valeur' },
      { t: evo.T, v: evo.I, color: 'var(--muted)', dash: true, label: 'Investi' },
    ],
    markers: evo.markers,
    onScrub: (info) => info ? setHead(info.index, info.label) : setHead(evo.T.length - 1, "aujourd'hui"),
  });
}

/* ---------- Aide relais ---------- */

function serviceSheet() {
  const body = `
    <div class="field"><label>Adresse du relais « cours en direct »</label>
      <input name="svc" type="url" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://cours.xxxx.workers.dev" value="${esc(svcUrl())}"></div>
    <div class="card" style="margin:0"><p class="muted" style="margin:0;font-size:14px">
      Ce relais gratuit permet de chercher <strong>n'importe quelle action ou ETF</strong> et d'afficher le cours du jour (1J, 1S).
      Il ne reçoit que des noms de titres, jamais vos montants.<br><br>
      Mise en place (5 min, gratuit) : créez un compte sur <strong>dash.cloudflare.com</strong>, puis <strong>Workers &amp; Pages → Create → Worker</strong>, remplacez le code par celui du fichier <strong>worker/cours-worker.js</strong> du dépôt, touchez <strong>Deploy</strong> et collez ici l'adresse obtenue.</p></div>`;
  openSheet('Cours en direct', body, {
    async onSubmit(fd) {
      const v = String(fd.get('svc') || '').trim().replace(/\/+$/, '');
      if (v && !/^https:\/\//.test(v)) { toast('L\'adresse doit commencer par https://'); return false; }
      state.settings.quoteService = v; chartCache.clear(); save(); render();
      if (v) { try { await getJSON(`${v}/`, 0); toast('Relais connecté'); } catch { toast('Relais injoignable : vérifiez l\'adresse'); } }
      else toast('Relais désactivé');
    },
  });
}
