'use strict';

/* ==========================================================================
   Évolution du patrimoine : courbe interactive et explication des variations
   (revenus, dépenses, bourse, autres mouvements).
   Journal : state.flows = [{ id, date, kind: 'income'|'outflow'|'adjust', amount, currency, accountId, label, category }]
   - income  : argent reçu (salaire, Uber, remboursement…) — saisi ou « ✓ Reçu »
   - outflow : sortie hors dépenses (ex. prélèvement en attente débité)
   - adjust  : solde modifié à la main ou par fichier (reclassable en revenu)
   Les dépenses viennent de state.expenses (celles déduites d'un compte).
   ========================================================================== */

const INCOME_CATS = {
  salaire: { label: 'Salaire', emoji: '💼' },
  uber: { label: 'Uber / VTC', emoji: '🚗' },
  remboursement: { label: 'Remboursement', emoji: '↩️' },
  virement: { label: 'Virement reçu', emoji: '📥' },
  autre: { label: 'Autre revenu', emoji: '💰' },
};

function guessIncomeCat(label) {
  const l = String(label || '').toLowerCase();
  if (/uber|bolt|didi|ola/.test(l)) return 'uber';
  if (/salaire|paie|payroll|wage|pay\b/.test(l)) return 'salaire';
  if (/rembours|assurance|medicare|refund/.test(l)) return 'remboursement';
  if (/virement|transfer/.test(l)) return 'virement';
  return 'autre';
}

/** Ajoute un mouvement au journal (montant dans la devise du compte). */
function logFlow(kind, acc, amount, label, category) {
  amount = round2(num(amount));
  if (!amount || !acc) return;
  (state.flows ||= []).push({
    id: uid(), date: today(), kind, amount, currency: acc.currency || base(), accountId: acc.id,
    label: String(label || '').trim(), category: category || (kind === 'income' ? guessIncomeCat(label) : ''),
  });
  if (state.flows.length > 3000) state.flows = state.flows.slice(-3000);
}

/** Saisie d'un revenu reçu sur un compte : ajoute au solde et au journal. */
function incomeSheet(acc) {
  const cur = acc.currency || base();
  const body = `
    <div class="field"><label>Montant reçu (${esc(sym(cur))})</label><input name="amount" inputmode="decimal" placeholder="0,00" style="font-size:28px;font-weight:700"></div>
    <div class="field"><label>Type</label>${chipsHTML('category', INCOME_CATS, 'salaire')}</div>
    <div class="field"><label>Libellé</label><input name="label" placeholder="ex. Salaire décembre, Uber semaine 49"></div>
    <div class="field"><label>Date</label><input type="date" name="date" value="${today()}"></div>
    <p class="muted" style="font-size:13px;margin:0">Ajouté au solde de <strong>${esc(acc.name)}</strong> (${esc(fmtCur(num(acc.cash), cur))} actuellement).</p>`;
  const { form } = openSheet('Revenu reçu', body, {
    submitLabel: 'Ajouter le revenu',
    onSubmit(fd) {
      const amount = round2(Math.abs(num(fd.get('amount'))));
      if (!amount) { toast('Montant invalide'); return false; }
      const cat = fd.get('category') || 'autre';
      acc.cash = round2(num(acc.cash) + amount); acc.updatedAt = Date.now();
      logFlow('income', acc, amount, fd.get('label') || INCOME_CATS[cat].label, cat);
      const f = state.flows[state.flows.length - 1]; if (/^\d{4}-\d{2}-\d{2}$/.test(fd.get('date'))) f.date = fd.get('date');
      save(); render(); toast(`+${fmtCur(amount, cur)} sur ${acc.name}`);
      setTimeout(() => accountDetailSheet(acc.id), 60);
    },
  });
  wireChips(form);
  setTimeout(() => form.amount.focus(), 250);
}

/* ---------- Calculs sur une période ---------- */

const NW_RANGES = [['1S', 7], ['1M', 31], ['3M', 92], ['1A', 366], ['Tout', 100000]];

/** Point d'historique le plus proche avant (ou à) une date, sinon le premier. */
function historyAt(dateIso) {
  const h = state.history;
  let best = null;
  for (const p of h) if (p.date <= dateIso) best = p;
  return best || h[0] || null;
}

function periodBreakdown(fromIso) {
  const toIso = today();
  const start = historyAt(fromIso), startDate = start ? (start.date > fromIso ? start.date : fromIso) : fromIso;
  const inRange = (d) => d > startDate && d <= toIso || (start == null && d >= fromIso);
  const flows = (state.flows || []).filter((f) => inRange(f.date));
  const toB = (f) => toBase(num(f.amount), f.currency);
  const income = flows.filter((f) => f.kind === 'income').reduce((s, f) => s + toB(f), 0);
  const outflow = flows.filter((f) => f.kind === 'outflow').reduce((s, f) => s + toB(f), 0);
  const adjust = flows.filter((f) => f.kind === 'adjust').reduce((s, f) => s + toB(f), 0);
  const exps = state.expenses.filter((e) => e.debited && inRange(e.date));
  const spent = exps.reduce((s, e) => s + toBase(num(e.debited.amount), state.accounts.find((a) => a.id === e.debited.accountId)?.currency || base()), 0);
  // Bourse : variation de la plus-value latente + gains réalisés sur la période
  const it = investTotals();
  const gainNow = it.value - it.cost;
  const gainStart = start && start.inv != null ? start.inv - start.cost : gainNow;
  let realized = 0;
  for (const a of state.accounts) for (const t of a.transactions || []) if (t.side === 'sell' && t.realized != null && inRange(t.date)) realized += toBase(num(t.realized), a.currency);
  const market = gainNow - gainStart + realized;
  const nwStart = start ? start.total : netWorth();
  const nwEnd = netWorth();
  const other = nwEnd - nwStart - income - outflow + spent - market - adjust;
  return { startDate, nwStart, nwEnd, income, spent, market, adjust: adjust + outflow, other, flows, exps };
}

/* ---------- Feuille « Évolution du patrimoine » ---------- */

function netWorthSheet() {
  let range = '1M', serie = 'total';
  const body = `
    <div>
      <div class="muted" style="font-size:14px" data-nw-label>Patrimoine</div>
      <div data-nw-val style="font-size:32px;font-weight:700;letter-spacing:-.02em"></div>
      <div data-nw-delta class="delta"></div>
    </div>
    <div class="chips" data-series>
      <button type="button" class="chip on" data-s="total">Total</button>
      <button type="button" class="chip" data-s="cash">Liquidités</button>
      <button type="button" class="chip" data-s="inv">Bourse</button>
    </div>
    <div class="chart-box" id="nwchart" style="height:220px"></div>
    <div class="chips" data-nw-ranges style="justify-content:space-between">${NW_RANGES.map(([k]) => `<button type="button" class="chip ${k === range ? 'on' : ''}" data-r="${k}">${k}</button>`).join('')}</div>
    <div data-bridge></div>
    <div data-flows></div>
    <p class="muted" style="font-size:12px;margin:0">La courbe gagne un point chaque jour où l'app est ouverte. Ajoutez vos revenus avec <strong>Compte → ＋ Ajouter → Un revenu reçu</strong> pour qu'ils apparaissent ici.</p>`;
  const { form } = openSheet('Évolution du patrimoine', body, { closeLabel: 'Fermer' });
  const valEl = $('[data-nw-val]', form), deltaEl = $('[data-nw-delta]', form), labelEl = $('[data-nw-label]', form);

  const draw = () => {
    const days = NW_RANGES.find(([k]) => k === range)[1];
    const fromIso = isoDate(addDays(new Date(), -days));
    const pts = state.history.filter((h) => h.date >= fromIso);
    const val = (h) => serie === 'total' ? h.total : serie === 'inv' ? (h.inv ?? 0) : h.total - (h.inv ?? 0);
    const label = { total: 'Patrimoine total', cash: 'Liquidités (comptes et espèces)', inv: 'Valeur en bourse' }[serie];
    const t = pts.map((h) => parseISO(h.date).getTime() + 12 * 3600e3), v = pts.map(val);
    // point du jour à jour
    const it = investTotals(), nowV = serie === 'total' ? netWorth() : serie === 'inv' ? it.value : netWorth() - it.value;
    if (!pts.length || pts[pts.length - 1].date !== today()) { t.push(Date.now()); v.push(nowV); } else v[v.length - 1] = nowV;
    const first = v[0];
    const setHead = (x, lbl) => {
      labelEl.textContent = label;
      valEl.innerHTML = money(x);
      const d = x - first;
      deltaEl.className = `delta ${d >= 0 ? 'pos' : 'neg'}`;
      deltaEl.innerHTML = `${signedMoney(round2(d))}${first ? ` (${fmtPct.format(d / Math.abs(first))})` : ''} <span class="muted" style="font-weight:400">${esc(lbl)}</span>`;
    };
    const rangeLbl = range === 'Tout' ? 'depuis le début' : `sur ${({ '1S': '1 semaine', '1M': '1 mois', '3M': '3 mois', '1A': '1 an' })[range]}`;
    setHead(nowV, rangeLbl);
    const color = nowV >= first ? 'var(--pos)' : 'var(--neg)';
    const markers = (state.flows || []).filter((f) => f.kind === 'income' && f.date >= fromIso).map((f) => {
      const ts = parseISO(f.date).getTime() + 12 * 3600e3;
      let k = 0; t.forEach((x, i) => { if (x <= ts + 864e5) k = i; });
      return { t: t[k], v: v[k], label: `${f.label} : +${fmtCur(num(f.amount), f.currency)}` };
    });
    if (t.length < 2) $('#nwchart', form).innerHTML = '<div class="empty" style="padding:40px 0"><p>Pas encore assez de jours enregistrés : la courbe se remplit chaque jour d\'ouverture de l\'app.</p></div>';
    else mountChart($('#nwchart', form), {
      series: [{ t, v, color, fill: true, label }], markers: serie === 'inv' ? [] : markers,
      onScrub: (info) => info ? setHead(info.values[0].v, info.label) : setHead(nowV, rangeLbl),
    });
    drawBridge(fromIso);
  };

  const drawBridge = (fromIso) => {
    const b = periodBreakdown(fromIso);
    const rows = [
      ['Revenus', b.income, '💰'], ['Dépenses', -b.spent, '🧾'], ['Bourse', b.market, '📈'],
      ['Soldes modifiés', b.adjust, '✏️'], ['Change & autres', b.other, '💱'],
    ].filter(([, x]) => Math.abs(x) >= 0.5);
    const max = Math.max(1, ...rows.map(([, x]) => Math.abs(x)));
    $('[data-bridge]', form).innerHTML = `<div class="card" style="margin:0">
      <h2>Ce qui a fait bouger votre argent</h2>
      <div class="bridge-row"><span>Au ${esc(fmtShort.format(parseISO(b.startDate)))}</span><strong>${money(b.nwStart)}</strong></div>
      ${rows.map(([l, x, e]) => `<div class="bridge-row">
        <span>${e} ${l}</span>
        <span class="bridge-bar"><span style="width:${(Math.abs(x) / max) * 100}%;background:${x >= 0 ? 'var(--pos)' : 'var(--neg)'}"></span></span>
        <strong class="${x >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(x))}</strong></div>`).join('') || '<p class="muted" style="margin:6px 0">Aucun mouvement enregistré sur la période.</p>'}
      <div class="bridge-row total"><span>Aujourd'hui</span><strong>${money(b.nwEnd)}</strong></div>
      ${Math.abs(b.other) >= 0.5 ? `<p class="muted" style="font-size:12px;margin:6px 0 0">« Change & autres » : effet des taux de change (AUD, USD) et changements non expliqués.</p>` : ''}
    </div>`;
    // Détail
    const toB = (f) => toBase(num(f.amount), f.currency);
    const incomes = b.flows.filter((f) => f.kind === 'income').sort((x, y) => y.date.localeCompare(x.date));
    const adjusts = b.flows.filter((f) => f.kind === 'adjust' || f.kind === 'outflow').sort((x, y) => y.date.localeCompare(x.date));
    const byCat = {};
    for (const e of b.exps) byCat[e.category] = (byCat[e.category] || 0) + toBase(num(e.debited.amount), state.accounts.find((a) => a.id === e.debited.accountId)?.currency || base());
    const accName = (id) => state.accounts.find((a) => a.id === id)?.name || '';
    const flowRow = (f, btn) => `<div class="row"><div class="badge">${f.kind === 'income' ? (INCOME_CATS[f.category]?.emoji || '💰') : '✏️'}</div>
      <div class="main"><div class="title">${esc(f.label || (f.kind === 'income' ? 'Revenu' : 'Solde modifié'))}</div><div class="sub">${esc(fmtShort.format(parseISO(f.date)))} · ${esc(accName(f.accountId))}</div></div>
      <div class="amount"><span class="${f.amount >= 0 ? 'pos' : 'neg'}">${signedMoney(num(f.amount), f.currency)}</span>${f.currency !== base() ? `<div class="sub">≈ ${signedMoney(round2(toB(f)))}</div>` : ''}${btn || ''}</div></div>`;
    $('[data-flows]', form).innerHTML = `
      ${incomes.length ? `<div class="field"><label>Revenus (${incomes.length})</label><div class="card" style="margin:0;padding:0 14px">${incomes.map((f) => flowRow(f)).join('')}</div></div>` : ''}
      ${Object.keys(byCat).length ? `<div class="field"><label>Dépenses déduites par catégorie</label><div class="card" style="margin:0;padding:0 14px">${Object.entries(byCat).sort((x, y) => y[1] - x[1]).map(([c, x]) => `
        <div class="row"><div class="badge">${EXPENSE_CATEGORIES[c]?.emoji || '🧾'}</div><div class="main"><div class="title">${esc(EXPENSE_CATEGORIES[c]?.label || c)}</div></div><div class="amount neg">${signedMoney(-round2(x))}</div></div>`).join('')}</div></div>` : ''}
      ${adjusts.length ? `<div class="field"><label>Soldes modifiés · touchez « Revenu » si c'était un salaire, un virement…</label><div class="card" style="margin:0;padding:0 14px">${adjusts.map((f) => flowRow(f, f.amount > 0 ? `<div class="pending-actions"><button type="button" class="mini-btn" data-as-income="${f.id}">C'est un revenu</button></div>` : '')).join('')}</div></div>` : ''}`;
  };

  form.addEventListener('click', (e) => {
    const r = e.target.closest('[data-nw-ranges] [data-r]');
    if (r) { range = r.dataset.r; form.querySelectorAll('[data-nw-ranges] [data-r]').forEach((x) => x.classList.toggle('on', x === r)); draw(); return; }
    const s = e.target.closest('[data-series] [data-s]');
    if (s) { serie = s.dataset.s; form.querySelectorAll('[data-series] [data-s]').forEach((x) => x.classList.toggle('on', x === s)); draw(); return; }
    const inc = e.target.closest('[data-as-income]');
    if (inc) {
      const f = (state.flows || []).find((x) => x.id === inc.dataset.asIncome);
      if (f) { f.kind = 'income'; f.category = guessIncomeCat(f.label); if (!f.label || /^Solde/.test(f.label)) f.label = 'Revenu'; save(); draw(); toast('Classé comme revenu'); }
    }
  });
  draw();
}
