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
      </div>
    </details>`;
  };

  const body = `
    <div class="card hero" style="margin:0">
      <div class="label">Plus-value latente</div>
      <div class="big ${latent >= 0 ? 'pos' : 'neg'}" style="font-size:32px">${signedMoney(round2(latent))}</div>
      <div class="muted" style="font-size:14px">${cost ? `${pctSpan(latent, cost)} · ` : ''}valeur ${money(value, true)} pour ${money(cost, true)} investis</div>
      <div class="stats" style="margin-top:12px">
        <div><div class="muted" style="font-size:13px">7 derniers jours</div><div class="v ${w && w.abs < 0 ? 'neg' : 'pos'}" style="font-size:18px">${w ? signedMoney(round2(w.abs)) : '—'}</div></div>
        <div><div class="muted" style="font-size:13px">30 derniers jours</div><div class="v ${m && m.abs < 0 ? 'neg' : 'pos'}" style="font-size:18px">${m ? signedMoney(round2(m.abs)) : '—'}</div></div>
      </div>
      ${realized ? `<div class="muted" style="font-size:14px;margin-top:10px">Gains réalisés (ventes) : <strong class="${realized >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(realized))}</strong> · total ${signedMoney(round2(latent + realized))}</div>` : ''}
      <div style="margin-top:12px">${lineSVG(pts, { gid: 'lg-perf' })}</div>
      <div class="muted" style="font-size:12px">Courbe de la plus-value : un point par jour où vous mettez à jour vos cours (ou importez une capture).</div>
    </div>
    <div class="field"><label>Lignes (${lines.length}) · touchez pour voir les achats</label>
      <div class="card" style="margin:0;padding:0 14px">${lines.map(lineHTML).join('') || '<div class="empty"><p>Aucune ligne.</p></div>'}</div></div>
    ${sells.length ? `<div class="field"><label>Ventes</label><div class="card" style="margin:0;padding:0 14px">${sells.map(({ a, t }) => `
      <div class="row"><div class="main"><div class="title">${esc(t.name)}</div>
        <div class="sub">${esc(fmtShort.format(parseISO(t.date)))} ${parseISO(t.date).getFullYear()} · ${fmtQty.format(t.quantity)} × ${esc(fmtCur(t.unit_price, t.currency))} · ${esc(a.name)}</div></div>
        <div class="amount">${t.realized != null ? `<span class="${t.realized >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(t.realized), a.currency || base())}</span>` : ''}</div></div>`).join('')}</div></div>` : ''}`;
  openSheet('Performance', body, {});
}
