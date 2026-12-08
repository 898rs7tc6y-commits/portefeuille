'use strict';

/* ==========================================================================
   Fiches détaillées : fromage interactif, détail d'un compte, répartition
   globale en gros plan avec zoom par catégorie.
   ========================================================================== */

const PALETTE = ['var(--c1)', 'var(--c3)', 'var(--c2)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)'];

/** Nom court d'un ETF / titre pour les légendes (« Amundi PEA Monde (MSCI World) UCITS ETF Acc » → « Monde (MSCI World) »). */
function shortName(n) {
  return String(n || '')
    .replace(/^Amundi PEA\s+/i, '')
    .replace(/\b(UCITS|ETF|Acc|ESG Transition)\b/gi, '')
    .replace(/\s{2,}/g, ' ').trim() || String(n || '');
}

/* ---------- Fromage interactif ---------- */

/**
 * Dessine un fromage cliquable dans `el`.
 * items : [{ label, value, color, sub? }] · opts.fmt(v) · opts.centerTitle · opts.onSelect(i|null)
 * Toucher une part la met en avant ; toucher le centre ou la même part la désélectionne.
 */
function mountDonut(el, items, opts = {}) {
  const cfmt = opts.centerFmt || ((v) => fmtCur(v, base(), true));
  const cmoney = (v) => `<span class="money">${esc(cfmt(v))}</span>`;
  const list = items.filter((x) => x.value > 0);
  const total = list.reduce((s, x) => s + x.value, 0);
  const size = opts.size || 240, cx = size / 2, R = size / 2 - 10, r = R * 0.62;
  const pt = (rad, a) => [cx + rad * Math.cos(a), cx + rad * Math.sin(a)];
  const arc = (a0, a1) => {
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = pt(R, a0), [x1, y1] = pt(R, a1), [x2, y2] = pt(r, a1), [x3, y3] = pt(r, a0);
    return `M${x0.toFixed(2)},${y0.toFixed(2)}A${R},${R} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)}L${x2.toFixed(2)},${y2.toFixed(2)}A${r},${r} 0 ${large} 0 ${x3.toFixed(2)},${y3.toFixed(2)}Z`;
  };
  let a = -Math.PI / 2;
  const gap = list.length > 1 ? 0.012 : 0;
  const segs = list.map((x, i) => {
    const sweep = (x.value / total) * Math.PI * 2;
    const a0 = a + gap / 2, a1 = a + Math.max(sweep - gap / 2, gap / 2 + 0.0001);
    a += sweep;
    // un seul élément : deux demi-anneaux (un arc SVG ne peut pas faire 360°)
    const d = sweep >= Math.PI * 2 - 1e-6 ? arc(-Math.PI / 2, Math.PI / 2) + arc(Math.PI / 2, Math.PI * 1.5 - 1e-4) : arc(a0, a1);
    return { d, mid: (a0 + a1) / 2, i };
  });
  el.innerHTML = `<div class="donut-big">
    <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Répartition">
      ${total ? segs.map((s) => `<path class="seg" data-i="${s.i}" d="${s.d}" fill="${list[s.i].color}"/>`).join('') : `<circle cx="${cx}" cy="${cx}" r="${(R + r) / 2}" fill="none" stroke="var(--line)" stroke-width="${R - r}"/>`}
    </svg>
    <div class="donut-center"><div data-c1 class="muted"></div><div data-c2 class="donut-val"></div><div data-c3 class="muted"></div></div>
  </div>`;
  const svg = el.querySelector('svg'), c1 = el.querySelector('[data-c1]'), c2 = el.querySelector('[data-c2]'), c3 = el.querySelector('[data-c3]');
  let sel = null;
  const show = (i) => {
    sel = i;
    svg.querySelectorAll('.seg').forEach((p) => {
      const k = +p.dataset.i, on = i == null || k === i;
      const s = segs[k];
      p.style.opacity = on ? 1 : 0.35;
      p.style.transform = i === k ? `translate(${(Math.cos(s.mid) * 7).toFixed(1)}px, ${(Math.sin(s.mid) * 7).toFixed(1)}px)` : '';
    });
    if (i == null) { c1.textContent = opts.centerTitle || 'Total'; c2.innerHTML = cmoney(total); c3.textContent = `${list.length} élément${list.length > 1 ? 's' : ''}`; }
    else { c1.textContent = list[i].label; c2.innerHTML = cmoney(list[i].value); c3.textContent = fmtPct.format(list[i].value / total).replace('+', ''); }
    opts.onSelect?.(i == null ? null : list[i], i);
  };
  svg.addEventListener('click', (e) => {
    const p = e.target.closest('.seg');
    show(p && +p.dataset.i !== sel ? +p.dataset.i : null);
  });
  show(null);
  return { select: (i) => show(i === sel ? null : i), items: list, total };
}

function donutLegend(items, total, { fmt, cur, chevron } = {}) {
  return `<div class="legend legend-tap">${items.filter((x) => x.value > 0).map((x, i) => `
    <div class="legend-item" data-li="${i}" ${x.title ? `title="${esc(x.title)}"` : ''}>
      <span class="dot" style="background:${x.color}"></span>
      <span class="li-label">${esc(x.label)}${x.sub ? `<span class="li-sub">${esc(x.sub)}</span>` : ''}</span>
      <span class="val">${total ? fmtPct.format(x.value / total).replace('+', '') : ''}<strong>${fmt ? fmt(x.value) : money(x.value, true, cur)}</strong></span>
      ${chevron ? '<span class="chev">›</span>' : ''}
    </div>`).join('')}</div>`;
}

/** Relie une légende et un fromage (toucher une ligne = toucher la part). */
function linkLegend(root, donut) {
  root.querySelectorAll('[data-li]').forEach((row) => row.addEventListener('click', () => donut.select(+row.dataset.li)));
}
function highlightLegend(root, i) {
  root.querySelectorAll('[data-li]').forEach((row) => row.classList.toggle('on', i != null && +row.dataset.li === i));
}

/* ---------- Répartition d'un compte ---------- */

/** Parts d'un compte, dans sa devise : lignes de titres + espèces, ou solde seul. */
function accountParts(a) {
  const parts = (a.positions || []).map((p, i) => ({
    label: shortName(p.name), title: p.name, value: num(p.qty) * num(p.price), color: PALETTE[i % PALETTE.length],
    sub: `${fmtQty.format(num(p.qty))} × ${fmtCur(num(p.price), a.currency || base())}`, pos: p,
  }));
  if (num(a.cash) > 0) parts.push({ label: (a.positions || []).length ? 'Espèces' : 'Solde', value: num(a.cash), color: 'var(--c7)' });
  return parts.sort((x, y) => y.value - x.value);
}

/* ---------- Fiche d'un compte ---------- */

function accountDetailSheet(id) {
  const a = state.accounts.find((x) => x.id === id);
  if (!a) return;
  const t = ACCOUNT_TYPES[a.type] || ACCOUNT_TYPES.autre;
  const cur = a.currency || base();
  const v = accountValue(a), vBase = toBase(v, cur);
  const nw = netWorth();
  const invest = (a.positions || []).length > 0;
  const pv = positionsValue(a), pc = positionsCost(a), g = pv - pc;
  let today = null;
  for (const p of a.positions || []) if (p.prevClose != null && num(p.price)) today = (today || 0) + num(p.qty) * (num(p.price) - num(p.prevClose));
  const pend = typeof accountPending === 'function' ? accountPending(a) : 0;
  const nPend = (a.pendingCash || []).length + (a.pendingOrders || []).length;
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const spentMonth = state.expenses.filter((e) => e.accountId === a.id && e.date >= isoDate(monthStart)).reduce((s, e) => s + convert(num(e.amount), e.currency || base(), cur), 0);
  const txs = (a.transactions || []).slice().sort((x, y) => y.date.localeCompare(x.date)).slice(0, 6);
  const goals = state.goals.filter((gl) => gl.accountId === a.id);

  const stat = (label, val, cls = '') => `<div><div class="muted" style="font-size:13px">${label}</div><div class="v ${cls}" style="font-size:18px">${val}</div></div>`;
  const stats = invest ? [
    stat('Valeur des titres', money(pv, false, cur)),
    stat('Espèces', money(num(a.cash), false, cur)),
    stat('Investi (PRU)', money(pc, false, cur)),
    stat('Plus-value', `${signedMoney(round2(g), cur)}<div class="delta ${g >= 0 ? 'pos' : 'neg'}">${pc ? fmtPct.format(g / pc) : ''}</div>`, g >= 0 ? 'pos' : 'neg'),
    ...(today != null ? [stat("Aujourd'hui", signedMoney(round2(today), cur), today >= 0 ? 'pos' : 'neg')] : []),
    stat('Part du patrimoine', nw ? fmtPct.format(vBase / nw).replace('+', '') : '—'),
  ] : [
    stat('Solde', money(v, false, cur)),
    stat('En attente', nPend ? signedMoney(round2(pend), cur) : '—', pend > 0 ? 'pos' : pend < 0 ? 'neg' : ''),
    stat('Dépensé ce mois-ci', spentMonth ? money(spentMonth, false, cur) : '—'),
    stat('Part du patrimoine', nw ? fmtPct.format(vBase / nw).replace('+', '') : '—'),
  ];

  // Fromage : lignes du compte, ou part du compte dans le patrimoine
  const parts = invest ? accountParts(a) : state.accounts
    .map((x) => ({ label: x.name, sub: x === a ? 'ce compte' : (ACCOUNT_TYPES[x.type]?.label || ''), value: accountValueBase(x), color: x === a ? t.color : 'var(--muted)', self: x === a }))
    .filter((x) => x.value > 0).sort((x, y) => (y.self - x.self) || (y.value - x.value));
  const donutFmt = invest ? (x) => fmtCur(x, cur) : (x) => fmtCur(x);

  const body = `
    <div class="acc-head">
      <div class="badge" style="width:48px;height:48px;font-size:24px">${t.emoji}</div>
      <div style="flex:1;min-width:0"><div class="muted" style="font-size:14px">${esc(t.label)}${a.institution ? ` · ${esc(a.institution)}` : ''} · ${esc(cur)}</div>
        <div style="font-size:30px;font-weight:700;letter-spacing:-.02em">${money(v, false, cur)}</div>
        ${cur !== base() ? `<div class="muted" style="font-size:14px">≈ ${money(vBase)}</div>` : ''}</div>
    </div>
    ${bankAppButtonHTML(a)}
    <div class="acc-actions">
      <button type="button" class="btn secondary" data-edit>✏️ Modifier</button>
      <button type="button" class="btn" data-add>＋ Ajouter</button>
    </div>
    ${nPend ? `<div class="pending-line" data-open-pending><span>⏳ En attente : <strong class="${pend >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(pend), cur)}</strong> (${nPend})</span><span>Total avec l'en-cours : <strong>${money(v + pend, false, cur)}</strong></span></div>` : ''}
    <div class="card" style="margin:0">
      <h2>${invest ? 'Répartition du compte' : 'Poids dans votre patrimoine'}</h2>
      <div id="accdonut"></div>
      <div data-acc-legend>${donutLegend(parts, parts.reduce((s, x) => s + x.value, 0), { fmt: donutFmt })}</div>
      <div data-acc-sel class="sel-info"></div>
    </div>
    <div class="card" style="margin:0"><div class="stats">${stats.join('')}</div>
      <div class="muted" style="font-size:12px;margin-top:10px">${a.updatedAt ? `Mis à jour le ${esc(fmtShort.format(new Date(a.updatedAt)))}` : ''}${a.positions?.some((p) => p.priceAt) && typeof quotesLabel === 'function' ? ` · ${esc(quotesLabel())}` : ''}</div></div>
    ${txs.length ? `<div class="field"><label>Dernières opérations</label><div class="card" style="margin:0;padding:0 14px">${txs.map((x) => `
      <div class="row"><div class="main"><div class="title" style="font-size:15px">${x.side === 'buy' ? '🟢 Achat' : '🔴 Vente'} · ${esc(shortName(x.name))}</div>
        <div class="sub">${esc(fmtShort.format(parseISO(x.date)))} ${parseISO(x.date).getFullYear()} · ${fmtQty.format(x.quantity)} × ${esc(fmtCur(x.unit_price, x.currency))}</div></div>
        <div class="amount">${money(x.quantity * x.unit_price + (x.side === 'buy' ? x.fees : -x.fees), false, x.currency)}</div></div>`).join('')}</div></div>` : ''}
    ${goals.length ? `<div class="field"><label>Projets suivis avec ce compte</label><div class="card" style="margin:0">${goals.map(goalHTML).join('')}</div></div>` : ''}`;
  const { form } = openSheet(a.name, body, { closeLabel: 'Fermer' });

  const legendEl = $('[data-acc-legend]', form), selEl = $('[data-acc-sel]', form);
  const donut = mountDonut($('#accdonut', form), parts, {
    centerFmt: invest ? (x) => fmtCur(x, cur, true) : undefined, centerTitle: invest ? 'Valeur du compte' : 'Patrimoine',
    onSelect: (item, i) => {
      highlightLegend(legendEl, i);
      if (!item || !item.pos) { selEl.innerHTML = ''; return; }
      const p = item.pos, pv1 = num(p.qty) * num(p.price), pc1 = num(p.qty) * num(p.pru), g1 = pv1 - pc1;
      selEl.innerHTML = `<div class="sel-card"><strong title="${esc(p.name)}">${esc(p.name)}</strong>
        <div class="muted" style="font-size:13px">${fmtQty.format(num(p.qty))} titres · PRU ${esc(fmtCur(num(p.pru), cur))} · cours ${esc(fmtCur(num(p.price), cur))}</div>
        <div>Gain : <strong class="${g1 >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(g1), cur)} (${pc1 ? fmtPct.format(g1 / pc1) : '–'})</strong></div>
        ${p.symbol ? `<button type="button" class="mini-btn" data-sec="${esc(p.symbol)}" data-sec-name="${esc(p.name)}" style="margin-top:6px">📈 Voir la courbe</button>` : ''}</div>`;
    },
  });
  linkLegend(legendEl, donut);
  if (!invest) { const k = donut.items.findIndex((x) => x.self); if (k >= 0) donut.select(k); }
  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sec]');
    if (b) { closeSheet(); securitySheet(b.dataset.sec, b.dataset.secName); }
  });
  $('[data-edit]', form).addEventListener('click', () => { closeSheet(); accountForm(a); });
  $('[data-open-app]', form)?.addEventListener('click', () => openBankApp(bankAppFor(a)));
  $('[data-open-pending]', form)?.addEventListener('click', () => { closeSheet(); pendingSheet(a.id); });
  $('[data-add]', form).addEventListener('click', () => { closeSheet(); accountAddSheet(a); });
}

/** Menu « Ajouter » d'un compte. */
function accountAddSheet(a) {
  const invest = ACCOUNT_TYPES[a.type]?.invest;
  const opt = (k, emoji, title, sub) => `<div class="row" data-k="${k}" style="cursor:pointer"><div class="badge">${emoji}</div><div class="main"><div class="title">${title}</div><div class="sub">${sub}</div></div><span class="chev">›</span></div>`;
  const body = `<div class="card settings-list" style="padding:4px 16px;margin:0">
    ${invest ? opt('pos', '📈', 'Une ligne (action, ETF…)', 'Quantité, prix de revient, cours') : ''}
    ${invest ? opt('import', '📄', 'Des opérations depuis un fichier', 'Fichier préparé par Claude') : ''}
    ${opt('pending', '⏳', 'Un montant en attente', 'Virement à recevoir, prélèvement à venir…')}
    ${!invest ? opt('expense', '🧾', 'Une dépense payée avec ce compte', 'Compte dans le budget de la semaine') : ''}
    ${!invest ? opt('income', '💰', 'Un revenu reçu', 'Salaire, Uber, remboursement… ajouté au solde') : ''}
    ${opt('balance', '✏️', invest ? 'Modifier les espèces' : 'Modifier le solde', 'Saisir le montant actuel')}
  </div>`;
  const { form } = openSheet(`Ajouter · ${a.name}`, body, {});
  form.addEventListener('click', (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
    closeSheet();
    if (k === 'pos' || k === 'balance') {
      accountForm(a);
      setTimeout(() => {
        if (k === 'pos') $('#sheet [data-add-pos]')?.click();
        else { const c = $('#sheet [name=cash]'); c?.focus(); c?.select?.(); }
      }, 80);
    } else if (k === 'income') incomeSheet(a);
    else if (k === 'import') pickTransactionsFile();
    else if (k === 'pending') pendingSheet(a.id);
    else if (k === 'expense') {
      expenseForm();
      setTimeout(() => { const s = $('#sheet [name=accountId]'); if (s) { s.value = a.id; s.dispatchEvent(new Event('change')); } }, 50);
    }
  });
}

/* ---------- Répartition globale en gros plan ---------- */

/** Détail d'une catégorie : chaque compte, et pour les comptes investis chaque ligne + espèces (en devise principale). */
function categoryParts(type) {
  const out = [];
  for (const a of state.accounts.filter((x) => x.type === type)) {
    const cur = a.currency || base();
    if ((a.positions || []).length) {
      for (const p of a.positions) out.push({ label: shortName(p.name), title: p.name, sub: a.name, value: toBase(num(p.qty) * num(p.price), cur), acc: a, pos: p });
      if (num(a.cash) > 0) out.push({ label: 'Espèces', sub: a.name, value: toBase(num(a.cash), cur), acc: a });
    } else out.push({ label: a.name, sub: a.institution || cur, value: toBase(accountValue(a), cur), acc: a });
  }
  return out.sort((x, y) => y.value - x.value).map((x, i) => ({ ...x, color: PALETTE[i % PALETTE.length] }));
}

function allocationSheet(startType = null) {
  let level = startType; // null = toutes catégories, sinon type de compte
  const body = `
    <div data-crumb class="crumb"></div>
    <div id="alldonut"></div>
    <div data-all-legend></div>
    <div data-all-detail></div>
    <div class="acc-actions">
      <button type="button" class="btn secondary" data-go-accounts>✏️ Modifier mes comptes</button>
      <button type="button" class="btn" data-new-acc>＋ Ajouter un compte</button>
    </div>
    <p class="muted" style="font-size:12px;margin:0">Touchez une part ou une ligne pour la mettre en avant, puis « Zoomer » pour voir son contenu.</p>`;
  const { form } = openSheet('Répartition', body, { closeLabel: 'Fermer' });
  const crumb = $('[data-crumb]', form), legend = $('[data-all-legend]', form), detail = $('[data-all-detail]', form);

  const draw = () => {
    const nw = netWorth();
    const items = level ? categoryParts(level) : allocationByType().map((x) => ({ ...x }));
    const total = items.reduce((s, x) => s + x.value, 0);
    crumb.innerHTML = level
      ? `<button type="button" class="mini-btn" data-back>‹ Toutes les catégories</button> <strong>${esc(ACCOUNT_TYPES[level]?.label || level)}</strong> <span class="muted">· ${money(total, true)} · ${nw ? fmtPct.format(total / nw).replace('+', '') : ''} du patrimoine</span>`
      : `<strong>Patrimoine</strong> <span class="muted">· ${money(nw, true)} · ${items.length} catégorie${items.length > 1 ? 's' : ''}</span>`;
    legend.innerHTML = donutLegend(items, total, { chevron: !level });
    detail.innerHTML = '';
    const donut = mountDonut($('#alldonut', form), items, {
      size: 260, centerTitle: level ? (ACCOUNT_TYPES[level]?.label || 'Total') : 'Patrimoine',
      onSelect: (item, i) => {
        highlightLegend(legend, i);
        if (!item) { detail.innerHTML = ''; return; }
        if (!level) {
          // Aperçu de la catégorie touchée + bouton zoom
          const sub = categoryParts(item.key);
          detail.innerHTML = `<div class="sel-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><strong>${esc(item.label)}</strong>
              <button type="button" class="mini-btn" data-zoom="${esc(item.key)}">🔍 Zoomer</button></div>
            ${sub.map((x) => `<div class="mini-row"><span>${esc(x.label)} <span class="muted">· ${esc(x.sub || '')}</span></span><span>${fmtPct.format(x.value / item.value).replace('+', '')} · <strong>${money(x.value, true)}</strong></span></div>`).join('')}
          </div>`;
        } else {
          const a = item.acc, p = item.pos, cur = a.currency || base();
          let extra = '';
          if (p) {
            const pv1 = num(p.qty) * num(p.price), pc1 = num(p.qty) * num(p.pru), g1 = pv1 - pc1;
            extra = `<div class="muted" style="font-size:13px">${fmtQty.format(num(p.qty))} titres · PRU ${esc(fmtCur(num(p.pru), cur))} · cours ${esc(fmtCur(num(p.price), cur))}</div>
              <div>Gain : <strong class="${g1 >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(g1), cur)} (${pc1 ? fmtPct.format(g1 / pc1) : '–'})</strong></div>`;
          }
          detail.innerHTML = `<div class="sel-card"><strong title="${esc(item.title || item.label)}">${esc(item.title || item.label)}</strong>
            <div class="muted" style="font-size:13px">${esc(a.name)} · ${fmtPct.format(item.value / nw).replace('+', '')} du patrimoine</div>${extra}
            <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">
              <button type="button" class="mini-btn" data-open-acc="${a.id}">Voir le compte ›</button>
              ${p?.symbol ? `<button type="button" class="mini-btn" data-sec="${esc(p.symbol)}" data-sec-name="${esc(p.name)}">📈 Courbe</button>` : ''}
            </div></div>`;
        }
      },
    });
    // 1er toucher sur une catégorie = sélection, 2e toucher = zoom dedans
    legend.querySelectorAll('[data-li]').forEach((row) => row.addEventListener('click', () => {
      const i = +row.dataset.li;
      if (!level && row.classList.contains('on')) { level = donut.items[i].key; draw(); return; }
      donut.select(i);
    }));
  };

  form.addEventListener('click', (e) => {
    const z = e.target.closest('[data-zoom]'); if (z) { level = z.dataset.zoom; draw(); return; }
    if (e.target.closest('[data-back]')) { level = null; draw(); return; }
    const o = e.target.closest('[data-open-acc]'); if (o) { closeSheet(); accountDetailSheet(o.dataset.openAcc); return; }
    const s = e.target.closest('[data-sec]'); if (s) { closeSheet(); securitySheet(s.dataset.sec, s.dataset.secName); return; }
    if (e.target.closest('[data-go-accounts]')) { closeSheet(); go('accounts'); return; }
    if (e.target.closest('[data-new-acc]')) { closeSheet(); accountForm(); }
  });
  draw();
}
