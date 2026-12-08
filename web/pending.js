'use strict';

/* ==========================================================================
   Opérations en cours : argent à recevoir (ou à débiter) et ordres de bourse
   en attente d'exécution. Elles ne comptent pas dans le patrimoine réel ;
   l'app affiche le montant en attente et le total « réel + en cours ».
   Modèle, par compte :
     acc.pendingCash   = [{ id, label, amount, date }]   (montant dans la devise du compte, négatif = sortie)
     acc.pendingOrders = [{ id, date, side, name, ticker, isin, quantity, unit_price, fees, currency }]
   ========================================================================== */

/** Valeur estimée d'un ordre en attente, dans la devise du compte (achat : titres à recevoir). */
function pendingOrderValue(acc, o) {
  if (o.side !== 'buy') return 0;
  const cur = acc.currency || base();
  const p = findPosition(acc, o);
  const price = p && num(p.price) ? num(p.price) : convert(num(o.unit_price), o.currency || cur, cur);
  return num(o.quantity) * price;
}

/** Total en attente d'un compte, dans sa devise. */
function accountPending(acc) {
  const cash = (acc.pendingCash || []).reduce((s, x) => s + num(x.amount), 0);
  const orders = (acc.pendingOrders || []).reduce((s, o) => s + pendingOrderValue(acc, o), 0);
  return cash + orders;
}
const hasPending = (acc) => (acc.pendingCash || []).length + (acc.pendingOrders || []).length > 0;
function pendingTotal() { return state.accounts.reduce((s, a) => s + toBase(accountPending(a), a.currency), 0); }
function pendingCount() { return state.accounts.reduce((s, a) => s + (a.pendingCash || []).length + (a.pendingOrders || []).length, 0); }

/** Ligne « en attente » sous le patrimoine de l'accueil. */
function pendingHeroLine(total) {
  const n = pendingCount();
  if (!n) return '';
  const p = pendingTotal();
  return `<div class="pending-line" data-action="pending-all">
    <span>⏳ En attente : <strong class="${p >= 0 ? 'pos' : 'neg'}">${signedMoney(round2(p))}</strong> (${n} opération${n > 1 ? 's' : ''})</span>
    <span>Total avec l'en-cours : <strong>${money(total + p)}</strong></span></div>`;
}

/** Petite mention sous le montant d'un compte. */
function pendingRowBadge(acc) {
  if (!hasPending(acc)) return '';
  const p = accountPending(acc);
  return `<div class="sub pending-sub">⏳ ${p >= 0 ? '+' : ''}${esc(fmtCur(p, acc.currency || base()))} en attente</div>`;
}

/* ---------- Feuille de gestion des opérations en cours ---------- */

function pendingSheet(accId) {
  const accounts = accId ? state.accounts.filter((a) => a.id === accId) : state.accounts.filter(hasPending);
  const fq = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });
  const block = (a) => {
    const cur = a.currency || base();
    const cash = (a.pendingCash || []).map((x) => `<div class="row">
        <div class="badge">${num(x.amount) >= 0 ? '📥' : '📤'}</div>
        <div class="main"><div class="title">${esc(x.label || 'Montant en attente')}</div><div class="sub">${x.date ? esc(fmtDateLong.format(parseISO(x.date))) : 'à venir'}</div></div>
        <div class="amount"><span class="${num(x.amount) >= 0 ? 'pos' : 'neg'}">${signedMoney(num(x.amount), cur)}</span>
          <div class="pending-actions"><button type="button" class="mini-btn" data-done-cash="${a.id}:${x.id}">✓ Reçu</button><button type="button" class="mini-btn danger" data-del-cash="${a.id}:${x.id}">✕</button></div></div></div>`).join('');
    const orders = (a.pendingOrders || []).map((o) => `<div class="row">
        <div class="badge">⏳</div>
        <div class="main"><div class="title">${o.side === 'buy' ? 'Achat' : 'Vente'} ${esc(o.name)} <span class="muted" style="font-weight:400">(en attente)</span></div>
          <div class="sub">≈ ${fq.format(num(o.quantity))} × ${esc(fmtCur(num(o.unit_price), o.currency || cur))}${num(o.fees) ? ` · frais ${esc(fmtCur(num(o.fees), o.currency || cur))}` : ''} · ${esc(o.date || '')}</div></div>
        <div class="amount">${money(pendingOrderValue(a, o), false, cur)}
          <div class="pending-actions"><button type="button" class="mini-btn" data-exec="${a.id}:${o.id}">✓ Exécuté</button><button type="button" class="mini-btn danger" data-del-order="${a.id}:${o.id}">✕</button></div></div></div>`).join('');
    return `<div class="field"><label>${esc(a.name)} · ${esc(cur)}</label>
      <div class="card" style="margin:0;padding:0 14px">${cash}${orders || ''}${!cash && !orders ? '<div class="empty" style="padding:14px"><p>Aucune opération en cours.</p></div>' : ''}</div></div>`;
  };
  const one = accounts.length === 1 ? accounts[0] : null;
  const body = `
    <p class="muted" style="margin:0;font-size:14px">Ces montants ne comptent pas encore dans votre patrimoine réel. Touchez <strong>✓</strong> quand l'argent est arrivé ou l'ordre exécuté.</p>
    ${accounts.map(block).join('') || '<div class="card empty" style="margin:0"><p>Aucune opération en cours.</p></div>'}
    ${one ? `<div class="field"><label>Ajouter un montant en attente sur ${esc(one.name)}</label>
      <div class="field-row" style="grid-template-columns:1.4fr 1fr">
        <input name="label" placeholder="ex. Virement salaire" style="border:1px solid var(--line);background:var(--card);border-radius:12px;padding:12px;font-size:16px">
        <input name="amount" inputmode="decimal" placeholder="+ ou − ${esc(sym(one.currency || base()))}" style="border:1px solid var(--line);background:var(--card);border-radius:12px;padding:12px;font-size:16px">
      </div>
      <button type="button" class="btn secondary" data-add-pending style="margin-top:6px">+ Ajouter</button></div>` : ''}`;
  const { form } = openSheet('Opérations en cours', body, {});
  const find = (key) => { const [aid, id] = key.split(':'); const a = state.accounts.find((x) => x.id === aid); return { a, id }; };
  const refresh = (msg) => { save(); render(); closeSheet(); pendingSheet(accId); if (msg) toast(msg); };
  form.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.doneCash) {
      const { a, id } = find(b.dataset.doneCash); const x = a.pendingCash.find((y) => y.id === id);
      a.cash = round2(num(a.cash) + num(x.amount)); a.pendingCash = a.pendingCash.filter((y) => y !== x); a.updatedAt = Date.now();
      logFlow(num(x.amount) >= 0 ? 'income' : 'outflow', a, x.amount, x.label);
      refresh(`${fmtCur(num(x.amount), a.currency || base())} ajouté au solde`);
    } else if (b.dataset.delCash) {
      const { a, id } = find(b.dataset.delCash);
      if (confirm('Supprimer ce montant en attente ?')) { a.pendingCash = a.pendingCash.filter((y) => y.id !== id); refresh(); }
    } else if (b.dataset.exec) {
      const { a, id } = find(b.dataset.exec); closeSheet(); executeOrderSheet(a, a.pendingOrders.find((o) => o.id === id), accId);
    } else if (b.dataset.delOrder) {
      const { a, id } = find(b.dataset.delOrder);
      if (confirm('Supprimer cet ordre (annulé) ?')) { a.pendingOrders = a.pendingOrders.filter((o) => o.id !== id); refresh('Ordre supprimé'); }
    } else if (b.dataset.addPending !== undefined && one) {
      const amount = round2(num(form.amount.value));
      if (!amount) { toast('Montant invalide'); return; }
      (one.pendingCash ||= []).push({ id: uid(), label: form.label.value.trim() || 'Montant en attente', amount, date: '' });
      refresh('Montant en attente ajouté');
    }
  });
}

/** Confirme l'exécution d'un ordre : quantité, prix et frais réels, puis passage dans le portefeuille. */
function executeOrderSheet(acc, o, backTo) {
  const cur = o.currency || acc.currency || base();
  const body = `
    <p class="muted" style="margin:0;font-size:14px">Corrigez avec les valeurs réelles de l'exécution (visibles dans votre appli bancaire).</p>
    <div class="field"><label>${o.side === 'buy' ? 'Achat' : 'Vente'} · ${esc(o.name)}</label></div>
    <div class="field-row three">
      <div class="field"><label>Quantité</label><input name="q" inputmode="decimal" value="${String(o.quantity).replace('.', ',')}"></div>
      <div class="field"><label>Prix (${esc(sym(cur))})</label><input name="p" inputmode="decimal" value="${String(o.unit_price).replace('.', ',')}"></div>
      <div class="field"><label>Frais</label><input name="f" inputmode="decimal" value="${String(o.fees || 0).replace('.', ',')}"></div>
    </div>
    <div class="field"><label>Date d'exécution</label><input type="date" name="d" value="${esc(today())}"></div>`;
  openSheet('Ordre exécuté', body, {
    submitLabel: 'Ajouter au portefeuille',
    onSubmit(fd) {
      const t = { ...o, quantity: Math.abs(num(fd.get('q'))), unit_price: Math.abs(num(fd.get('p'))), fees: Math.abs(num(fd.get('f'))), date: fd.get('d') || today(), currency: cur };
      if (!t.quantity || !t.unit_price) { toast('Quantité et prix requis'); return false; }
      delete t.id;
      applyImport(acc, [t], []);
      acc.pendingOrders = (acc.pendingOrders || []).filter((x) => x.id !== o.id);
      save(); render(); toast('Ordre ajouté au portefeuille');
      setTimeout(() => pendingSheet(backTo), 50);
    },
  });
}

/** Normalise une liste d'ordres en attente venant d'un fichier. */
function normalizePendingOrders(list, cur) {
  return (list || []).map((o) => ({
    id: uid(), date: /^\d{4}-\d{2}-\d{2}$/.test(String(o.date)) ? o.date : today(),
    side: o.side === 'sell' ? 'sell' : 'buy', name: String(o.name || o.ticker || 'Titre').trim(),
    ticker: o.ticker ? String(o.ticker).trim() : '', isin: o.isin ? String(o.isin).trim().toUpperCase() : '',
    quantity: Math.abs(num(o.quantity)), unit_price: Math.abs(num(o.unit_price)), fees: Math.abs(num(o.fees)),
    currency: normCur(o.currency, cur),
  })).filter((o) => o.quantity > 0);
}
function normalizePendingCash(list) {
  return (list || []).map((x) => ({ id: uid(), label: String(x.label || 'Montant en attente').trim(), amount: round2(num(x.amount)), date: /^\d{4}-\d{2}-\d{2}$/.test(String(x.date)) ? x.date : '' }))
    .filter((x) => x.amount);
}
