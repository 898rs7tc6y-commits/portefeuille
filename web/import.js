'use strict';

/* ==========================================================================
   Import de transactions boursières (PEA, Revolut, CTO…)
   - par l'IA Claude, à partir de PDF ou de captures d'écran
   - à partir d'un fichier JSON (préparé par exemple par Claude dans le chat)
   Les deux chemins aboutissent au même écran de vérification.
   ========================================================================== */

const API_KEY_STORAGE = 'portefeuille.anthropicKey'; // jamais inclus dans les sauvegardes
const SDK_URL = './vendor/anthropic-sdk-1.10.0.js';
const AI_MODEL = 'claude-opus-5-5';
const PRICE_IN = 4 / 1e6, PRICE_OUT = 20 / 1e6; // $ par token (Claude Opus 5.5)

const getApiKey = () => { try { return localStorage.getItem(API_KEY_STORAGE) || ''; } catch { return ''; } };
const setApiKey = (k) => { try { k ? localStorage.setItem(API_KEY_STORAGE, k) : localStorage.removeItem(API_KEY_STORAGE); } catch {} };

/* ---------- Schéma de sortie (format commun IA / fichier) ---------- */

const nullable = (t) => ({ type: [t, 'null'] });
const EXTRACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['broker', 'account_type', 'currency', 'transactions', 'positions', 'notes'],
  properties: {
    broker: { ...nullable('string'), description: 'Courtier ou banque (ex. Revolut, Boursorama, Fortuneo, Trade Republic)' },
    account_type: { type: 'string', enum: ['pea', 'cto', 'crypto', 'av', 'autre'], description: 'pea = Plan d\'Épargne en Actions ; cto = compte-titres ordinaire / actions Revolut' },
    currency: { ...nullable('string'), description: 'Devise principale du compte, code ISO 4217 (EUR, USD…)' },
    transactions: {
      type: 'array',
      description: 'Achats et ventes de titres exécutés',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['date', 'side', 'name', 'ticker', 'isin', 'quantity', 'unit_price', 'fees', 'currency'],
        properties: {
          date: { type: 'string', description: 'Date d\'exécution AAAA-MM-JJ' },
          side: { type: 'string', enum: ['buy', 'sell'] },
          name: { type: 'string', description: 'Nom du titre' },
          ticker: nullable('string'),
          isin: nullable('string'),
          quantity: { type: 'number', description: 'Nombre de titres (positif, décimales autorisées)' },
          unit_price: { type: 'number', description: 'Prix unitaire d\'exécution, hors frais' },
          fees: { type: 'number', description: 'Frais et taxes de l\'opération (0 si aucun)' },
          currency: { type: 'string', description: 'Devise du prix, code ISO 4217' },
        },
      },
    },
    positions: {
      type: 'array',
      description: 'Positions détenues visibles sur le document (relevé de portefeuille, capture de l\'écran des positions)',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'ticker', 'isin', 'quantity', 'average_price', 'current_price', 'currency'],
        properties: {
          name: { type: 'string' },
          ticker: nullable('string'),
          isin: nullable('string'),
          quantity: { type: 'number' },
          average_price: { ...nullable('number'), description: 'Prix de revient unitaire (PRU) si indiqué' },
          current_price: { ...nullable('number'), description: 'Dernier cours unitaire si indiqué' },
          currency: { type: 'string' },
        },
      },
    },
    notes: { type: 'string', description: 'Remarques courtes en français : éléments illisibles, ambiguïtés, opérations ignorées' },
  },
};

const SYSTEM_PROMPT = `Tu extrais des opérations boursières de relevés et de captures d'écran de courtiers (PEA, compte-titres, Revolut, Trade Republic, Boursorama, etc.) pour une application de suivi de patrimoine.

Règles :
- "transactions" : uniquement les achats et ventes de titres réellement exécutés. Ignore dépôts, retraits, dividendes, intérêts, ordres annulés ou en attente, et conversions de devises ; mentionne-les brièvement dans "notes" s'il y en a.
- "positions" : uniquement si le document montre l'état du portefeuille (liste des lignes détenues). Sinon, tableau vide.
- Nombres : utilise le point décimal ("1 234,56 €" devient 1234.56). Quantités positives, y compris pour les ventes.
- "unit_price" est le prix unitaire d'exécution hors frais. Si seul le montant total est indiqué, divise-le par la quantité. "fees" regroupe frais de courtage et taxes (ex. taxe sur les transactions financières).
- Dates au format AAAA-MM-JJ. Devises en code ISO 4217.
- N'invente rien : si une valeur est absente, mets null (ou 0 pour les frais) et signale-le dans "notes". Ne compte pas deux fois une même opération présente sur plusieurs pages ou captures.`;

/* ---------- Lecture des fichiers ---------- */

function readAsBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Réduit les captures très grandes (et convertit HEIC/PNG en JPEG) pour limiter le poids envoyé. */
async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const max = 2000;
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await readAsBase64(blob) } };
  } finally { URL.revokeObjectURL(url); }
}

async function fileToBlock(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) {
    if (file.size > 25 * 1024 * 1024) throw new Error(`${file.name} dépasse 25 Mo`);
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: await readAsBase64(file) } };
  }
  if (file.type.startsWith('image/') || /\.(png|jpe?g|heic|heif|webp|gif)$/i.test(file.name)) return prepareImage(file);
  throw new Error(`Format non pris en charge : ${file.name}`);
}

/* ---------- Appel à Claude ---------- */

async function extractWithClaude(files, onStatus) {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error('Ajoutez d\'abord votre clé API dans Réglages → Clé API Claude.');
  onStatus('Préparation des fichiers…');
  const blocks = [];
  for (const f of files) blocks.push(await fileToBlock(f));
  onStatus('Chargement de l\'IA…');
  const { default: Anthropic } = await import(SDK_URL);
  // Appel direct depuis l'iPhone avec la clé de l'utilisateur, stockée uniquement sur l'appareil.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  onStatus(`Analyse de ${files.length} fichier${files.length > 1 ? 's' : ''} par Claude… (30 s à 2 min)`);
  let res;
  try {
    res = await client.beta.messages.create({
      model: AI_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: EXTRACTION_SCHEMA } },
      system: SYSTEM_PROMPT,
      messages: [{
        role: 'user',
        content: [...blocks, { type: 'text', text: `Extrais les opérations de ${files.length > 1 ? 'ces documents' : 'ce document'}. Date du jour : ${today()}.` }],
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error('Clé API refusée. Vérifiez-la dans Réglages → Clé API Claude.');
    if (err instanceof Anthropic.PermissionDeniedError) throw new Error('Cette clé API n\'a pas accès au modèle. Vérifiez votre compte Anthropic.');
    if (err instanceof Anthropic.RateLimitError) throw new Error('Trop de requêtes ou crédit épuisé. Réessayez plus tard ou rechargez votre crédit Anthropic.');
    if (err instanceof Anthropic.BadRequestError) throw new Error(`Requête refusée : ${err.message}`);
    if (err instanceof Anthropic.APIConnectionError) throw new Error('Pas de connexion Internet.');
    if (err instanceof Anthropic.APIError) throw new Error(`Erreur du service (${err.status ?? '?'}). Réessayez dans un instant.`);
    throw err;
  }
  if (res.stop_reason === 'refusal') throw new Error('L\'IA a refusé d\'analyser ce document.');
  if (res.stop_reason === 'max_tokens') throw new Error('Document trop long : importez-le en plusieurs fois.');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Réponse illisible de l\'IA. Réessayez.'); }
  const u = res.usage || {};
  data._cost = (u.input_tokens || 0) * PRICE_IN + (u.cache_creation_input_tokens || 0) * PRICE_IN * 1.25
    + (u.cache_read_input_tokens || 0) * PRICE_IN * 0.1 + (u.output_tokens || 0) * PRICE_OUT;
  return data;
}

/* ---------- Normalisation & application ---------- */

const normCur = (c, fallback) => (typeof c === 'string' && /^[A-Za-z]{3}$/.test(c.trim()) ? c.trim().toUpperCase() : fallback);
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const secKey = (x) => String(x.isin || x.ticker || x.name || '').trim().toUpperCase();
const txKey = (t) => [t.date, t.side, secKey(t), round2(num(t.quantity) * 1e4) / 1e4, round2(num(t.unit_price))].join('|');

/** Valide et nettoie les données (IA ou fichier). Lève une erreur si le format est inconnu. */
function normalizeImport(raw) {
  if (!raw || typeof raw !== 'object' || (!Array.isArray(raw.transactions) && !Array.isArray(raw.positions))) {
    throw new Error('Fichier non reconnu : il doit contenir "transactions" ou "positions".');
  }
  const cur = normCur(raw.currency, 'EUR');
  const type = ['pea', 'cto', 'crypto', 'av', 'autre'].includes(raw.account_type) ? raw.account_type : 'cto';
  const transactions = (raw.transactions || []).map((t) => ({
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(t.date)) ? t.date : today(),
    side: t.side === 'sell' ? 'sell' : 'buy',
    name: String(t.name || t.ticker || t.isin || 'Titre').trim(),
    ticker: t.ticker ? String(t.ticker).trim() : '',
    isin: t.isin ? String(t.isin).trim().toUpperCase() : '',
    quantity: Math.abs(num(t.quantity)),
    unit_price: Math.abs(num(t.unit_price)),
    fees: Math.abs(num(t.fees)),
    currency: normCur(t.currency, cur),
  })).filter((t) => t.quantity > 0).sort((a, b) => a.date.localeCompare(b.date));
  const positions = (raw.positions || []).map((p) => ({
    name: String(p.name || p.ticker || p.isin || 'Titre').trim(),
    ticker: p.ticker ? String(p.ticker).trim() : '',
    isin: p.isin ? String(p.isin).trim().toUpperCase() : '',
    quantity: Math.abs(num(p.quantity)),
    average_price: p.average_price == null ? null : Math.abs(num(p.average_price)),
    current_price: p.current_price == null ? null : Math.abs(num(p.current_price)),
    currency: normCur(p.currency, cur),
  })).filter((p) => p.quantity > 0);
  return { broker: raw.broker ? String(raw.broker).trim() : '', account_type: type, currency: cur, transactions, positions, notes: String(raw.notes || '').trim(), cost: raw._cost };
}

function findPosition(acc, x) {
  const k = secKey(x);
  return (acc.positions || []).find((p) =>
    (x.isin && p.isin && p.isin.toUpperCase() === x.isin.toUpperCase()) ||
    (x.ticker && p.ticker && p.ticker.toUpperCase() === x.ticker.toUpperCase()) ||
    secKey(p) === k || String(p.name || '').trim().toUpperCase() === String(x.name || '').trim().toUpperCase());
}

/** Applique les transactions (PRU moyen pondéré, frais inclus) et les positions relevées. */
function applyImport(acc, txs, poss) {
  acc.positions ||= []; acc.transactions ||= [];
  const accCur = acc.currency || base();
  const known = new Set(acc.transactions.map((t) => t.key));
  let added = 0, updated = 0;
  for (const t of txs) {
    const key = txKey(t);
    if (known.has(key)) continue;
    const k = convert(1, t.currency, accCur); // prix exprimé dans la devise du compte
    const price = t.unit_price * k, fees = t.fees * k;
    let p = findPosition(acc, t);
    let realized = null;
    if (!p && t.side === 'buy') {
      p = { id: uid(), name: t.name, ticker: t.ticker, isin: t.isin, qty: 0, pru: 0, price };
      acc.positions.push(p);
    }
    if (p) {
      if (t.side === 'buy') {
        const cost = num(p.qty) * num(p.pru) + t.quantity * price + fees;
        p.qty = num(p.qty) + t.quantity;
        p.pru = p.qty ? r4(cost / p.qty) : 0;
        if (!num(p.price)) p.price = r4(price);
      } else {
        // Gain réalisé = (prix de vente − PRU) × quantité − frais, en devise du compte
        realized = r4((price - num(p.pru)) * Math.min(t.quantity, num(p.qty)) - fees);
        p.qty = Math.max(0, num(p.qty) - t.quantity);
      }
      p.isin ||= t.isin; p.ticker ||= t.ticker;
    }
    acc.transactions.push({ ...t, id: uid(), key, ...(realized != null ? { realized } : {}) });
    known.add(key); added++;
  }
  for (const s of poss) {
    const k = convert(1, s.currency, accCur);
    let p = findPosition(acc, s);
    if (!p) { p = { id: uid(), name: s.name, ticker: s.ticker, isin: s.isin, qty: 0, pru: 0, price: 0 }; acc.positions.push(p); }
    p.qty = s.quantity;
    if (s.average_price != null) p.pru = r4(s.average_price * k);
    if (s.current_price != null) p.price = r4(s.current_price * k);
    p.isin ||= s.isin; p.ticker ||= s.ticker;
    updated++;
  }
  acc.positions = acc.positions.filter((p) => num(p.qty) > 1e-9);
  acc.transactions.sort((a, b) => a.date.localeCompare(b.date));
  acc.updatedAt = Date.now();
  return { added, updated };
}

/* ---------- Écran de vérification ---------- */

function reviewImportSheet(data, sourceLabel) {
  const invest = state.accounts.filter((a) => ACCOUNT_TYPES[a.type]?.invest);
  const guess = invest.find((a) => a.type === data.account_type && data.broker && (a.institution + ' ' + a.name).toLowerCase().includes(data.broker.toLowerCase()))
    || invest.find((a) => a.type === data.account_type);
  const fmtNum = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });
  const existingKeys = (accId) => new Set((state.accounts.find((a) => a.id === accId)?.transactions || []).map((t) => t.key));
  const txRow = (t, i, dup) => `<label class="row" style="cursor:pointer">
      <input type="checkbox" name="tx" value="${i}" ${dup ? '' : 'checked'} style="width:22px;height:22px;flex:none">
      <div class="main"><div class="title">${t.side === 'buy' ? '🟢 Achat' : '🔴 Vente'} · ${esc(t.name)}</div>
        <div class="sub">${esc(fmtShort.format(parseISO(t.date)))} ${parseISO(t.date).getFullYear()} · ${fmtNum.format(t.quantity)} × ${esc(fmtCur(t.unit_price, t.currency))}${t.fees ? ` · frais ${esc(fmtCur(t.fees, t.currency))}` : ''}${dup ? ' · <strong>déjà importée</strong>' : ''}</div></div>
      <div class="amount">${money(t.quantity * t.unit_price + (t.side === 'buy' ? t.fees : -t.fees), false, t.currency)}</div></label>`;
  const posRow = (p, i) => `<label class="row" style="cursor:pointer">
      <input type="checkbox" name="pos" value="${i}" checked style="width:22px;height:22px;flex:none">
      <div class="main"><div class="title">${esc(p.name)}</div>
        <div class="sub">${fmtNum.format(p.quantity)} titres${p.average_price != null ? ` · PRU ${esc(fmtCur(p.average_price, p.currency))}` : ''}${p.current_price != null ? ` · cours ${esc(fmtCur(p.current_price, p.currency))}` : ''}</div></div></label>`;
  const renderLists = (accId) => {
    const keys = existingKeys(accId);
    return `${data.transactions.length ? `<div class="field"><label>Transactions (${data.transactions.length})</label>
        <div class="card" style="margin:0;padding:0 14px">${data.transactions.map((t, i) => txRow(t, i, keys.has(txKey(t)))).join('')}</div></div>` : ''}
      ${data.positions.length ? `<div class="field"><label>Positions relevées (${data.positions.length}) · remplacent la quantité, le PRU et le cours</label>
        <div class="card" style="margin:0;padding:0 14px">${data.positions.map(posRow).join('')}</div></div>` : ''}`;
  };
  const body = `
    <p class="muted" style="margin:0;font-size:14px">${esc(sourceLabel)}${data.cost != null ? ` · coût de l'analyse ≈ ${esc(new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'USD' }).format(data.cost))}` : ''}</p>
    ${!data.transactions.length && !data.positions.length ? '<div class="card empty" style="margin:0"><p>Aucune opération trouvée dans ce document.</p></div>' : ''}
    ${data.notes ? `<div class="card install-tip" style="margin:0"><p>ℹ️ ${esc(data.notes)}</p></div>` : ''}
    <div class="field"><label>Ajouter au compte</label><select name="target">
      ${invest.map((a) => `<option value="${a.id}" ${a === guess ? 'selected' : ''}>${esc(a.name)} (${esc(ACCOUNT_TYPES[a.type].label)}, ${esc(a.currency || base())})</option>`).join('')}
      <option value="__new" ${guess ? '' : 'selected'}>➕ Nouveau compte : ${esc(data.broker || 'Investissements')} (${esc(ACCOUNT_TYPES[data.account_type].label)}, ${esc(data.currency)})</option>
    </select></div>
    <div data-lists>${renderLists(guess?.id)}</div>
    <p class="muted" style="font-size:13px;margin:0">Vérifiez les montants avant de valider : le prix de revient (PRU) est recalculé, frais inclus. Vous pourrez corriger chaque ligne ensuite dans le compte.</p>`;
  const { form } = openSheet('Vérifier l\'import', body, {
    submitLabel: 'Ajouter au compte',
    onSubmit(fd) {
      const txs = fd.getAll('tx').map((i) => data.transactions[+i]);
      const poss = fd.getAll('pos').map((i) => data.positions[+i]);
      if (!txs.length && !poss.length) { toast('Rien de sélectionné'); return false; }
      let acc;
      if (fd.get('target') === '__new') {
        acc = { id: uid(), name: data.broker || 'Investissements', institution: data.broker || '', type: data.account_type, currency: data.currency, cash: 0, positions: [], transactions: [] };
        state.accounts.push(acc);
      } else acc = state.accounts.find((a) => a.id === fd.get('target'));
      const r = applyImport(acc, txs, poss);
      save(); go('accounts');
      toast(`${r.added} transaction${r.added > 1 ? 's' : ''} ajoutée${r.added > 1 ? 's' : ''}${r.updated ? `, ${r.updated} position${r.updated > 1 ? 's' : ''} mise${r.updated > 1 ? 's' : ''} à jour` : ''}`);
    },
  });
  form.target.addEventListener('change', () => { $('[data-lists]', form).innerHTML = renderLists(form.target.value); });
}

/* ---------- Feuilles d'entrée ---------- */

function aiImportSheet() {
  const hasKey = !!getApiKey();
  const body = `
    <div class="card" style="margin:0">
      <p style="margin:0 0 8px"><strong>📄 Relevés PDF ou 📸 captures d'écran</strong></p>
      <p class="muted" style="margin:0;font-size:14px">Avis d'opéré, relevé de portefeuille PEA, historique ou écran des positions Revolut… Vous pouvez en choisir plusieurs à la fois.</p>
    </div>
    ${hasKey ? '' : `<div class="card install-tip" style="margin:0"><p>🔑 Une clé API Claude est nécessaire. <a href="#" data-key>Ajouter ma clé</a></p></div>`}
    <input type="file" class="file-input" data-ai-files multiple accept="application/pdf,.pdf,image/*">
    <button type="button" class="btn block" data-pick ${hasKey ? '' : 'disabled style="opacity:.5"'}>Choisir des fichiers</button>
    <div data-status class="muted" style="text-align:center;font-size:14px;min-height:20px"></div>
    <p class="muted" style="font-size:12px;margin:0">🔒 Les fichiers choisis sont envoyés à Anthropic (Claude) uniquement pour cette analyse, avec votre clé. Ils ne sont pas conservés dans l'app. Coût habituel : quelques centimes par document. Alternative gratuite : envoyez vos documents à Claude dans le chat et importez le fichier qu'il vous renvoie (Réglages → Importer un fichier de transactions).</p>`;
  const { form } = openSheet('Importer avec l\'IA', body, {});
  $('[data-key]', form)?.addEventListener('click', (e) => { e.preventDefault(); closeSheet(); apiKeySheet(aiImportSheet); });
  const input = $('[data-ai-files]', form);
  const status = $('[data-status]', form);
  const pick = $('[data-pick]', form);
  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const files = [...input.files]; if (!files.length) return;
    pick.disabled = true; pick.textContent = 'Analyse en cours…';
    try {
      const raw = await extractWithClaude(files, (s) => { status.textContent = s; });
      const data = normalizeImport(raw);
      closeSheet();
      reviewImportSheet(data, `${files.length} fichier${files.length > 1 ? 's' : ''} analysé${files.length > 1 ? 's' : ''} par Claude`);
    } catch (err) {
      status.innerHTML = `<span class="neg">⚠️ ${esc(err.message || String(err))}</span>`;
      pick.disabled = false; pick.textContent = 'Choisir des fichiers'; input.value = '';
    }
  });
}

function apiKeySheet(after) {
  const k = getApiKey();
  const body = `
    <div class="field"><label>Clé API Anthropic</label>
      <input name="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-…" value="${esc(k)}"></div>
    <div class="card" style="margin:0"><p class="muted" style="margin:0;font-size:14px">
      1. Créez un compte sur <strong>console.anthropic.com</strong> et ajoutez quelques euros de crédit.<br>
      2. Menu <strong>API Keys → Create Key</strong>, puis copiez la clé ici.<br><br>
      🔒 La clé reste uniquement sur cet iPhone (elle n'est pas incluse dans les sauvegardes). Conseil : fixez une limite de dépense mensuelle basse dans la console Anthropic.</p></div>`;
  openSheet('Clé API Claude', body, {
    onSubmit(fd) {
      const v = String(fd.get('key') || '').trim();
      if (v && !/^sk-ant-/.test(v)) { toast('La clé doit commencer par sk-ant-'); return false; }
      setApiKey(v); toast(v ? 'Clé enregistrée' : 'Clé supprimée');
      if (after) setTimeout(after, 50);
    },
    onDelete: k ? () => { setApiKey(''); toast('Clé supprimée'); } : null,
  });
}

/** Import d'un fichier JSON de transactions (par ex. préparé par Claude dans le chat). */
function pickTransactionsFile() {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'application/json,.json,.txt';
  input.addEventListener('change', async () => {
    const f = input.files[0]; if (!f) return;
    try {
      const data = normalizeImport(JSON.parse(await f.text()));
      closeSheet(); reviewImportSheet(data, `Fichier « ${f.name} »`);
    } catch (err) { toast(err instanceof SyntaxError ? 'Fichier JSON invalide' : err.message); }
  });
  input.click();
}

/** Choix de la méthode d'import, depuis l'onglet Comptes. */
function importChooserSheet() {
  const body = `
    <div class="card settings-list" style="padding:4px 16px;margin:0">
      <div class="row" data-m="ai"><div class="badge">✨</div><div class="main"><div class="title">Avec l'IA (PDF ou captures)</div><div class="sub">Automatique · clé API Claude, quelques centimes</div></div></div>
      <div class="row" data-m="file"><div class="badge">📥</div><div class="main"><div class="title">Fichier de transactions (.json)</div><div class="sub">Préparé par Claude dans le chat · gratuit</div></div></div>
    </div>`;
  const { form } = openSheet('Importer des opérations', body, {});
  form.addEventListener('click', (e) => {
    const r = e.target.closest('[data-m]'); if (!r) return;
    if (r.dataset.m === 'ai') { closeSheet(); aiImportSheet(); } else pickTransactionsFile();
  });
}
