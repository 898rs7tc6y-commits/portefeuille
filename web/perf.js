'use strict';

/* ==========================================================================
   Performance des investissements : courbe des gains, détail par ligne,
   achats (date, cours d'achat, évolution) et gains réalisés.
   ========================================================================== */

/** Points d'historique de la plus-value latente (valeur − coût d'achat). */
function gainHistory() {
  return state.history.filter((h) => h.inv != null && h.cost != null).map((h) => ({ date: h.date, total: round2(h.inv - h.cost) }));
}

/** Évolution de la plus-value latente sur `days` jours (null si pas assez d'historique). */
function gainDelta(days) {
  const pts = gainHistory();
  if (pts.length < 2) return null;
  const { value, cost } = investTotals();
  const now = value - cost;
  const cutoff = isoDate(addDays(new Date(), -days));
  const past = [...pts].reverse().find((p) => p.date <= cutoff) || pts[0];
  if (past.date === today()) return null;
  return { abs: now - past.total, since: past.date };
}

/** Ligne « cette semaine » affichée sur la carte Investissements de l'accueil. */
function perfWeekLine() {
  const d = gainDelta(7);
  const r = realizedGains();
  const parts = [];
  const td = todayChange();
  if (td != null) parts.push(`Aujourd'hui : <strong class="${td >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(td))}</strong>`);
  if (d) parts.push(`Cette semaine : <strong class="${d.abs >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(d.abs))}</strong>`);
  if (r) parts.push(`Gains réalisés : <strong class="${r >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(r))}</strong>`);
  return parts.length ? `<div class="muted" style="font-size:13px;margin-top:10px">${parts.join(' · ')}</div>` : '';
}

const fmtQty = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });
const pctSpan = (g, base) => (base ? `<span class="${g >= 0 ? 'pos' : 'neg'}">${fmtPct.format(g / base)}</span>` : '');

function performanceSheet() {
  const { value, cost } = investTotals();
  const latent = value - cost;
  const realized = realizedGains();
  const w = gainDelta(7), m = gainDelta(30);
  const pts = gainHistory().slice(-365);

  // Lignes de tous les comptes investis, triées par valeur
  const lines = [];
  for (const a of state.accounts) {
    const cur = a.currency || base();
    for (const p of a.positions || []) {
      const v = num(p.qty) * num(p.price), c = num(p.qty) * num(p.pru);
      const buys = (a.transactions || []).filter((t) => t.side === 'buy' && secKey(t) && findPosition({ positions: [p] }, t) === p);
      lines.push({ a, p, cur, v, c, vBase: toBase(v, cur), buys });
    }
  }
  lines.sort((x, y) => y.vBase - x.vBase);

  const sells = [];
  for (const a of state.accounts) for (const t of a.transactions || []) if (t.side === 'sell') sells.push({ a, t });
  sells.sort((x, y) => y.t.date.localeCompare(x.t.date));

  const lineHTML = ({ a, p, cur, v, c, buys }) => {
    const g = v - c;
    const buyRows = buys.slice().reverse().map((t) => {
      const buyPrice = convert(t.unit_price, t.currency, cur); // en devise du compte
      const evo = num(p.price) && buyPrice ? (num(p.price) - buyPrice) / buyPrice : null;
      return `<div class="row" style="padding:8px 0">
        <div class="main"><div class="sub" style="color:var(--text)">${esc(fmtShort.format(parseISO(t.date)))} ${parseISO(t.date).getFullYear()} · ${fmtQty.format(t.quantity)} × ${esc(fmtCur(t.unit_price, t.currency))}</div>
          <div class="sub">cours actuel ${esc(fmtCur(num(p.price), cur))}</div></div>
        <div class="amount">${evo != null ? `<span class="${evo >= 0 ? 'pos' : 'neg'}">${fmtPct.format(evo)}</span>` : ''}</div></div>`;
    }).join('');
    return `<details class="perf-line">
      <summary class="row" style="cursor:pointer">
        <div class="main"><div class="title">${esc(p.name)}</div>
          <div class="sub">${esc(a.name)} · ${fmtQty.format(num(p.qty))} × ${esc(fmtCur(num(p.price), cur))}</div></div>
        <div class="amount">${money(v, false, cur)}<div class="sub ${g >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(g), cur)} (${c ? fmtPct.format(g / c) : '–'})</div></div>
      </summary>
      <div style="padding:0 0 8px 12px;border-left:2px solid var(--line);margin-bottom:8px">
        <div class="sub muted" style="font-size:13px;padding-top:4px">Prix de revient (PRU) ${esc(fmtCur(num(p.pru), cur))} · investi ${esc(fmtCur(c, cur))}</div>
        ${buyRows || '<div class="sub muted" style="font-size:13px;padding:6px 0">Aucun achat importé pour cette ligne.</div>'}
        <button type="button" class="btn secondary" data-sec="${esc(p.symbol || '')}" data-sec-name="${esc(p.name)}" style="margin-top:8px;padding:8px 12px;font-size:14px">📈 Voir la courbe du cours</button>
      </div>
    </details>`;
  };

  const body = `
    <div class="card hero" style="margin:0">
      <div class="label">Plus-value latente</div>
      <div class="big ${latent >= 0 ? 'pos' : 'neg'}" style="font-size:32px">${signedMoney(round2(latent))}</div>
      <div class="muted" style="font-size:14px">${cost ? `${pctSpan(latent, cost)} · ` : ''}valeur ${money(value, true)} pour ${money(cost, true)} investis</div>
      <div class="stats" style="margin-top:12px;grid-template-columns:1fr 1fr 1fr">
        <div><div class="muted" style="font-size:13px">Aujourd'hui</div><div class="v ${(todayChange() ?? 0) < 0 ? 'neg' : 'pos'}" style="font-size:18px">${todayChange() != null ? signedMoney(round2(todayChange())) : '—'}</div></div>
        <div><div class="muted" style="font-size:13px">7 derniers jours</div><div data-w class="v ${w && w.abs < 0 ? 'neg' : 'pos'}" style="font-size:18px">${w ? signedMoney(round2(w.abs)) : '—'}</div></div>
        <div><div class="muted" style="font-size:13px">30 derniers jours</div><div data-m class="v ${m && m.abs < 0 ? 'neg' : 'pos'}" style="font-size:18px">${m ? signedMoney(round2(m.abs)) : '—'}</div></div>
      </div>
      ${realized ? `<div class="muted" style="font-size:14px;margin-top:10px">Gains réalisés (ventes) : <strong class="${realized >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(realized))}</strong> · total ${signedMoney(round2(latent + realized))}</div>` : ''}
      ${pts.length >= 2 ? `<div style="margin-top:12px">${lineSVG(pts, { gid: 'lg-perf' })}</div>
      <div class="muted" style="font-size:12px">Courbe de la plus-value : un point par jour d'ouverture de l'app.</div>` : ''}
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px">
        <span class="muted" style="font-size:13px">${esc(quotesLabel())}</span>
        <button type="button" class="btn secondary" data-refresh-quotes style="padding:8px 12px;font-size:14px">Actualiser</button>
      </div>
    </div>
    <div class="field"><label>Évolution du portefeuille depuis le premier achat</label>
      <div class="card" style="margin:0">
        <div data-pf-head style="font-size:14px;min-height:20px"></div>
        <div class="chart-box" id="pfchart" style="height:220px;margin-top:6px"></div>
        <div class="muted" style="font-size:12px">— valeur · - - montant investi · ○ achats. Glissez le doigt sur la courbe.</div>
      </div></div>
    <div class="field"><label>Lignes (${lines.length}) · touchez pour voir les achats</label>
      <div class="card" style="margin:0;padding:0 14px">${lines.map(lineHTML).join('') || '<div class="empty"><p>Aucune ligne.</p></div>'}</div></div>
    ${sells.length ? `<div class="field"><label>Ventes</label><div class="card" style="margin:0;padding:0 14px">${sells.map(({ a, t }) => `
      <div class="row"><div class="main"><div class="title">${esc(t.name)}</div>
        <div class="sub">${esc(fmtShort.format(parseISO(t.date)))} ${parseISO(t.date).getFullYear()} · ${fmtQty.format(t.quantity)} × ${esc(fmtCur(t.unit_price, t.currency))} · ${esc(a.name)}</div></div>
        <div class="amount">${t.realized != null ? `<span class="${t.realized >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(t.realized), a.currency || base())}</span>` : ''}</div></div>`).join('')}</div></div>` : ''}`;
  const { form } = openSheet('Performance', body, {});
  mountPortfolioChart(form);
  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sec]'); if (!b) return;
    if (!b.dataset.sec) { toast('Cours pas encore suivi pour ce titre'); return; }
    closeSheet(); securitySheet(b.dataset.sec, b.dataset.secName);
  });
  $('[data-refresh-quotes]', form).addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = '…';
    const n = await refreshQuotes(true);
    closeSheet(); performanceSheet();
    toast(n == null ? 'Cours indisponibles pour le moment' : n ? `${n} cours mis à jour` : 'Aucun titre suivi automatiquement pour l\'instant');
  });
}

/* ---------- Cours automatiques (prices.json publié chaque jour de bourse) ---------- */

const QUOTES_URL = './prices.json';
const r4q = (n) => Math.round(n * 1e4) / 1e4;
const up = (s) => String(s || '').trim().toUpperCase();

function matchQuote(p, quotes) {
  return quotes.find((q) => p.symbol && up(p.symbol) === up(q.symbol))
    || quotes.find((q) => p.isin && q.isin && up(p.isin) === up(q.isin))
    || quotes.find((q) => [q.name, ...(q.aliases || [])].some((n) => n && up(n) === up(p.name)))
    || quotes.find((q) => p.ticker && up(p.ticker) === up(q.symbol));
}

/** Met à jour le cours des lignes à partir de prices.json. Renvoie le nombre de lignes mises à jour, ou null si indisponible. */
async function refreshQuotes(force = false) {
  if (!force && Date.now() - (state.quotesCheckedAt || 0) < 20 * 60 * 1000) return 0;
  let j;
  try {
    const res = await fetch(`${QUOTES_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    j = await res.json();
  } catch { return null; }
  state.quotesCheckedAt = Date.now();
  const quotes = Object.entries(j.quotes || {}).map(([symbol, q]) => ({ symbol, ...q })).filter((q) => num(q.price) > 0);
  let n = 0;
  for (const a of state.accounts) {
    const cur = a.currency || base();
    for (const p of a.positions || []) {
      const q = matchQuote(p, quotes);
      if (!q) continue;
      const qCur = normCur(q.currency, cur);
      if (qCur !== cur && !rateVsEUR(qCur)) continue; // taux de change pas encore connu
      p.price = r4q(convert(num(q.price), qCur, cur));
      p.prevClose = q.previousClose != null ? r4q(convert(num(q.previousClose), qCur, cur)) : null;
      p.priceAt = q.time || j.updatedAt;
      p.symbol = q.symbol;
      n++;
    }
  }
  if (quotes.length) state.quotesUpdatedAt = j.updatedAt;
  save(); render();
  return n;
}

/** Variation du jour des lignes suivies automatiquement, en devise principale. */
function todayChange() {
  let g = 0, any = false;
  for (const a of state.accounts) for (const p of a.positions || []) {
    if (p.prevClose == null || !num(p.price)) continue;
    g += toBase(num(p.qty) * (num(p.price) - num(p.prevClose)), a.currency); any = true;
  }
  return any ? g : null;
}

function quotesLabel() {
  if (!state.quotesUpdatedAt) return 'Cours saisis à la main';
  const d = new Date(state.quotesUpdatedAt);
  return `Cours automatiques du ${fmtShort.format(d)} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
}
