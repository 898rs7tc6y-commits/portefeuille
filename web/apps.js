'use strict';

/* ==========================================================================
   - Applications bancaires : bouton « Ouvrir <banque> » sur la fiche d'un compte
   - Dépenses débitées du compte qui les paie
   - Fusion de comptes
   ========================================================================== */

/**
 * Applications connues. `scheme` : lien qui ouvre l'app directement (documenté par la banque).
 * Sans scheme, on ouvre la fiche App Store de l'app : iOS y affiche « Ouvrir » si elle est installée.
 */
const BANK_APPS = {
  revolut: { name: 'Revolut', scheme: 'revolut://', store: '932493382', color: '#191c1f', match: /revolut/i },
  boursobank: { name: 'BoursoBank', store: '425368900', color: '#d6006f', match: /bourso/i },
  westpac: { name: 'Westpac', store: '299111811', color: '#d5002b', match: /westpac/i },
  creditagricole: { name: 'Ma Banque', store: '376202925', color: '#00775a', match: /cr[ée]dit\s*agricole|\bCA\b/i },
};

/** Application associée à un compte : choisie dans le formulaire, sinon devinée d'après l'établissement / le nom. */
function bankAppFor(acc) {
  if (acc.app === 'none') return null;
  if (acc.app === 'custom') return acc.appUrl ? { key: 'custom', name: acc.appName || acc.institution || 'l\'application', url: acc.appUrl, color: 'var(--accent)' } : null;
  if (acc.app && BANK_APPS[acc.app]) return { key: acc.app, ...BANK_APPS[acc.app] };
  const hay = `${acc.institution || ''} ${acc.name || ''}`;
  for (const [key, app] of Object.entries(BANK_APPS)) if (app.match.test(hay)) return { key, ...app };
  return null;
}

const isIOSDevice = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const storeUrl = (id) => (isIOSDevice() ? `itms-apps://apps.apple.com/app/id${id}` : `https://apps.apple.com/app/id${id}`);

function openBankApp(app) {
  if (!app) return;
  if (app.url) { location.href = app.url; return; }
  if (!app.scheme) { location.href = storeUrl(app.store); return; }
  // Tente le lien direct ; si l'app ne s'ouvre pas (page toujours visible), bascule sur l'App Store.
  let left = false;
  const onHide = () => { if (document.visibilityState === 'hidden') left = true; };
  document.addEventListener('visibilitychange', onHide);
  location.href = app.scheme;
  setTimeout(() => {
    document.removeEventListener('visibilitychange', onHide);
    if (!left && document.visibilityState === 'visible') location.href = storeUrl(app.store);
  }, 1600);
}

function bankAppButtonHTML(acc) {
  const app = bankAppFor(acc);
  if (!app) return '';
  const letter = esc(app.name.replace(/^Ma\s+/i, '').charAt(0).toUpperCase());
  return `<button type="button" class="open-app" data-open-app>
    <span class="open-app-icon" style="background:${app.color}">${letter}</span>
    <span class="open-app-text"><strong>Ouvrir ${esc(app.name)}</strong><span>${app.scheme || app.url ? "Ouvre l'application" : "Via l'App Store · touchez « Ouvrir »"}</span></span>
    <span class="open-app-arrow">↗</span></button>`;
}

function bankAppOptions(acc) {
  const cur = acc.app || 'auto';
  const auto = (() => { const a = bankAppFor({ ...acc, app: undefined }); return a ? `Automatique (${a.name})` : 'Automatique (aucune trouvée)'; })();
  return [['auto', auto], ...Object.entries(BANK_APPS).map(([k, v]) => [k, v.name === 'Ma Banque' ? 'Ma Banque (Crédit Agricole)' : v.name]), ['custom', 'Autre (lien personnalisé)'], ['none', 'Aucune']]
    .map(([k, l]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
}

/* ---------- Dépenses débitées du compte ---------- */

/** Retire la dépense du solde du compte qui l'a payée (montant converti dans la devise du compte). */
function applyExpenseDebit(e) {
  const acc = state.accounts.find((a) => a.id === e.accountId);
  if (!acc || ACCOUNT_TYPES[acc.type]?.invest) { delete e.debited; return; }
  const amt = round2(convert(num(e.amount), e.currency || base(), acc.currency || base()));
  acc.cash = round2(num(acc.cash) - amt); acc.updatedAt = Date.now();
  e.debited = { accountId: acc.id, amount: amt };
}
/** Annule le débit d'une dépense (modification ou suppression). Sans effet pour les anciennes dépenses jamais débitées. */
function revertExpenseDebit(e) {
  if (!e?.debited) return;
  const acc = state.accounts.find((a) => a.id === e.debited.accountId);
  if (acc) { acc.cash = round2(num(acc.cash) + num(e.debited.amount)); acc.updatedAt = Date.now(); }
  delete e.debited;
}
/** Compte proposé par défaut pour une nouvelle dépense : le dernier utilisé, sinon Westpac, sinon le 1er compte courant. */
function defaultExpenseAccount() {
  const ok = (a) => a && !ACCOUNT_TYPES[a.type]?.invest;
  const last = state.accounts.find((a) => a.id === state.settings.lastExpenseAccount);
  if (ok(last)) return last;
  return state.accounts.find((a) => ok(a) && /westpac/i.test(`${a.name} ${a.institution}`) && a.type === 'courant')
    || state.accounts.find((a) => ok(a) && a.type === 'courant') || null;
}

/* ---------- Fusion de comptes ---------- */

/** Fusionne `others` dans `target` : soldes, lignes, opérations, en-cours ; relie dépenses et projets. */
function mergeAccounts(target, others, { name, type, institution } = {}) {
  const tc = target.currency || base();
  for (const o of others) {
    if (o === target) continue;
    const oc = o.currency || base();
    const k = convert(1, oc, tc);
    target.cash = round2(num(target.cash) + num(o.cash) * k);
    target.pendingCash = [...(target.pendingCash || []), ...(o.pendingCash || []).map((x) => ({ ...x, amount: round2(num(x.amount) * k), label: x.label }))];
    target.pendingOrders = [...(target.pendingOrders || []), ...(o.pendingOrders || [])];
    for (const p of o.positions || []) {
      const ex = findPosition(target, p);
      const np = { ...p, pru: num(p.pru) * k, price: num(p.price) * k, prevClose: p.prevClose != null ? p.prevClose * k : null };
      if (ex) { const q = num(ex.qty) + num(np.qty); ex.pru = q ? (num(ex.qty) * num(ex.pru) + num(np.qty) * np.pru) / q : 0; ex.qty = q; }
      else (target.positions ||= []).push(np);
    }
    target.transactions = [...(target.transactions || []), ...(o.transactions || [])].sort((x, y) => x.date.localeCompare(y.date));
    for (const e of state.expenses) {
      if (e.accountId === o.id) e.accountId = target.id;
      if (e.debited?.accountId === o.id) e.debited = { accountId: target.id, amount: round2(num(e.debited.amount) * k) };
    }
    for (const g of state.goals) if (g.accountId === o.id) g.accountId = target.id;
    if (state.settings.lastExpenseAccount === o.id) state.settings.lastExpenseAccount = target.id;
  }
  state.accounts = state.accounts.filter((a) => a === target || !others.includes(a));
  if (name) target.name = name;
  if (type && ACCOUNT_TYPES[type]) target.type = type;
  if (institution != null) target.institution = institution;
  target.updatedAt = Date.now();
  return target;
}

/** Fusions décrites dans un fichier : [{ into, accounts: [noms], type?, institution? }]. */
function applyMerges(list) {
  const byName = (n) => state.accounts.find((a) => a.name.trim().toLowerCase() === String(n || '').trim().toLowerCase());
  const plans = [];
  for (const m of list || []) {
    const accs = (m.accounts || []).map(byName).filter(Boolean);
    if (accs.length >= 2) plans.push({ m, accs });
  }
  if (!plans.length) return true; // déjà fusionnés (fichier réimporté) : rien à faire
  const msg = plans.map(({ m, accs }) => `${accs.map((a) => a.name).join(' + ')} → « ${m.into || accs[0].name} »`).join('\n');
  if (!confirm(`Regrouper ces comptes ?\n\n${msg}\n\nSoldes, opérations en cours et dépenses liées sont regroupés.`)) return false;
  for (const { m, accs } of plans) mergeAccounts(accs[0], accs.slice(1), { name: m.into, type: m.type, institution: m.institution });
  return true;
}

function mergeSheet(acc) {
  const others = state.accounts.filter((a) => a !== acc);
  const body = `
    <p class="muted" style="margin:0;font-size:14px">Les soldes, lignes, opérations en cours et dépenses liées de l'autre compte sont ajoutés à <strong>${esc(acc.name)}</strong>, puis l'autre compte est supprimé.</p>
    <div class="field"><label>Regrouper avec</label><select name="other">${others.map((a) => `<option value="${a.id}">${esc(a.name)} (${esc(a.currency || base())})</option>`).join('')}</select></div>
    <div class="field"><label>Nom du compte regroupé</label><input name="name" value="${esc(acc.name)}"></div>`;
  openSheet('Regrouper des comptes', body, {
    submitLabel: 'Regrouper',
    onSubmit(fd) {
      const o = state.accounts.find((a) => a.id === fd.get('other'));
      if (!o) return false;
      mergeAccounts(acc, [o], { name: String(fd.get('name') || '').trim() || acc.name });
      save(); render(); toast('Comptes regroupés');
      setTimeout(() => accountDetailSheet(acc.id), 60);
    },
  });
}
