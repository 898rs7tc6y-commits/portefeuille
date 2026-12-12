'use strict';

/* ==========================================================================
   Prévision : revenus par boulot et par semaine, dépenses fixes, épargne projetée
   jusqu'à des dates cibles (départ en voyage, fin d'une saison de travail…).

   state.forecast = {
     currency: 'AUD',
     startAmount: '',                    // '' = somme des comptes courant + épargne
     jobs:       [{ id, name, emoji, rate, taxRate, withheld }],   // rate = brut/h moyen (facultatif)
     expenses:   [{ id, name, emoji, amount }],                    // dépenses fixes par semaine
     weeks:      { 'AAAA-MM-JJ (lundi)': { entries: { [jobId]: { hours, gross } }, saved } },
     typical:    { [jobId]: { hours, gross } },                    // semaine type (semaines sans saisie)
     milestones: [{ id, name, emoji, date, needed }],              // dates cibles
     phases:     [{ id, name, emoji, from, to, income, expenses }] // périodes avec un revenu net / sem.
   }

   Pour une semaine donnée, la prévision utilise dans l'ordre : la saisie de la semaine,
   sinon la phase qui la couvre, sinon la semaine type.
   ========================================================================== */

const FC_LIQUID = ['courant', 'epargne'];
const FC_JOB_EMOJIS = ['🍸', '🚗', '🐴', '🌾', '💼', '🛵', '☕', '🧑‍🍳', '🏗️', '🛠️'];
const FC_EXP_EMOJIS = ['🏠', '🚲', '🛒', '📱', '🚌', '🍽️', '🏋️', '💊', '🎬', '💸'];
const FC_MS_EMOJIS = ['✈️', '🏖️', '🏠', '🚗', '🎓', '🎯', '🛟', '🎉'];
const FC_PHASE_EMOJIS = ['🌾', '🐴', '💼', '🏗️', '☕', '🏖️', '✈️', '🎓'];
const fcEmojiOpts = (list) => Object.fromEntries(list.map((e) => [e, { emoji: e, label: '' }]));
const fcFmtH = (h) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(h) + ' h';
const fcFmtDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
let fcWeeksShown = 8;

/* ---------- Données ---------- */

function fcDefault() {
  return {
    currency: 'AUD', startAmount: '',
    jobs: [
      { id: uid(), name: 'Bar', emoji: '🍸', rate: '', taxRate: 15, withheld: true },
      { id: uid(), name: 'Uber', emoji: '🚗', rate: '', taxRate: 15, withheld: false },
    ],
    expenses: [
      { id: uid(), name: 'Loyer', emoji: '🏠', amount: '' },
      { id: uid(), name: 'Location vélo', emoji: '🚲', amount: '' },
      { id: uid(), name: 'Courses', emoji: '🛒', amount: '' },
    ],
    weeks: {}, typical: {}, milestones: [], phases: [],
  };
}

function fcData() {
  if (!state.forecast || typeof state.forecast !== 'object') state.forecast = fcDefault();
  const f = state.forecast;
  f.jobs ||= []; f.expenses ||= []; f.weeks ||= {}; f.typical ||= {};
  f.milestones ||= []; f.phases ||= []; f.currency ||= 'AUD';
  if (f.startAmount === undefined || f.startAmount === null) f.startAmount = '';
  return f;
}

const fcCur = () => fcData().currency;
const fcMoney = (n, compact = false) => money(n, compact, fcCur());
const fcWeekKey = (d) => isoDate(weekStart(d));
const fcHasValue = (v) => v !== '' && v !== null && v !== undefined;

/** Solde de départ : saisi à la main, sinon comptes courant + épargne convertis dans la devise de la prévision. */
function fcStart() {
  const f = fcData();
  if (fcHasValue(f.startAmount)) return num(f.startAmount);
  return state.accounts.filter((a) => FC_LIQUID.includes(a.type))
    .reduce((s, a) => s + convert(accountValue(a), a.currency || base(), f.currency), 0);
}

function fcRecurring() {
  return fcData().expenses.reduce((s, e) => s + num(e.amount), 0);
}

/** Revenu brut d'une ligne (heures, brut) : le brut saisi, sinon heures × taux horaire du boulot. */
function fcGross(job, ent) {
  if (!ent) return 0;
  if (fcHasValue(ent.gross)) return num(ent.gross);
  return round2(num(ent.hours) * num(job.rate));
}

function fcRows(entries) {
  const f = fcData();
  const rows = [];
  for (const job of f.jobs) {
    const ent = entries?.[job.id];
    if (!ent || (!num(ent.hours) && !fcHasValue(ent.gross))) continue;
    const gross = fcGross(job, ent);
    if (!gross && !num(ent.hours)) continue;
    const tax = gross * Math.max(0, num(job.taxRate)) / 100;
    rows.push({ job, hours: num(ent.hours), gross, tax, net: gross - tax, bank: job.withheld ? gross - tax : gross });
  }
  return rows;
}

function fcPhaseFor(key) {
  const end = isoDate(addDays(parseISO(key), 6));
  return fcData().phases.find((p) => p.from && p.to && p.from <= end && p.to >= key) || null;
}

/** Prévision d'une semaine (clé = lundi) : revenus, impôt, dépenses, reste à mettre de côté. */
function fcWeekPlan(key) {
  const f = fcData();
  const w = f.weeks[key];
  const manual = fcRows(w?.entries);
  let src, rows, phase = null, net, bank, expenses = fcRecurring();
  if (manual.length) { src = 'saisie'; rows = manual; }
  else if ((phase = fcPhaseFor(key))) { src = 'phase'; rows = []; }
  else { src = 'type'; rows = fcRows(f.typical); }
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  if (src === 'phase') {
    net = bank = num(phase.income);
    if (fcHasValue(phase.expenses)) expenses = num(phase.expenses);
  } else { net = sum('net'); bank = sum('bank'); }
  // impôt encore à payer plus tard sur les revenus non retenus (ex. Uber)
  const taxSet = rows.filter((r) => !r.job.withheld).reduce((s, r) => s + r.tax, 0);
  return {
    key, src, phase, rows, hours: sum('hours'), gross: sum('gross'), tax: sum('tax'),
    net, bank, taxSet, expenses, left: bank - expenses, saved: w?.saved,
  };
}

/** Cumul des restes hebdomadaires entre la semaine en cours et `untilISO` (la dernière semaine est proratisée). */
function fcFlowUntil(untilISO) {
  const end = parseISO(untilISO);
  let total = 0, weeks = 0;
  for (let d = weekStart(new Date()); d < end; d = addDays(d, 7)) {
    const days = Math.round((end - d) / 86400000);
    const frac = Math.min(7, days) / 7;
    total += fcWeekPlan(isoDate(d)).left * frac;
    weeks += frac;
  }
  return { total, weeks };
}

/** Dates cibles triées, avec l'épargne projetée (les montants « nécessaires » des cibles précédentes sont déjà dépensés). */
function fcMilestones() {
  const f = fcData();
  const start = fcStart();
  let spent = 0;
  return [...f.milestones].filter((m) => m.date).sort((a, b) => a.date.localeCompare(b.date)).map((m) => {
    const { total, weeks } = fcFlowUntil(m.date);
    const avail = start + total - spent;
    const needed = num(m.needed);
    const margin = avail - needed;
    spent += needed;
    return { ...m, flow: total, weeks, avail, needed, margin, extra: margin < 0 && weeks > 0 ? -margin / weeks : 0 };
  });
}

/* ---------- Vue ---------- */

function fcWeekRange(key) {
  const s = parseISO(key), e = addDays(s, 6);
  if (s.getMonth() === e.getMonth()) return `${s.getDate()} – ${fmtShort.format(e)}`;
  return `${fmtShort.format(s)} – ${fmtShort.format(e)}`;
}

function viewForecast() {
  const f = fcData();
  const cur = f.currency;
  const start = fcStart();
  const ms = fcMilestones();
  const todayISO = today();
  const next = ms.find((m) => m.date >= todayISO) || ms[ms.length - 1];
  const thisWeek = weekStart(new Date());
  const configured = f.milestones.length || Object.keys(f.weeks).length || Object.keys(f.typical).length || f.phases.length;

  // moyennes sur les 4 prochaines semaines
  const upcoming = [0, 1, 2, 3].map((i) => fcWeekPlan(isoDate(addDays(thisWeek, 7 * i))));
  const avgBank = upcoming.reduce((s, w) => s + w.bank, 0) / 4;
  const avgLeft = upcoming.reduce((s, w) => s + w.left, 0) / 4;
  const taxToSet = upcoming.reduce((s, w) => s + w.taxSet, 0);

  const savedWeeks = Object.entries(f.weeks).filter(([, w]) => fcHasValue(w.saved));
  const savedTotal = savedWeeks.reduce((s, [, w]) => s + num(w.saved), 0);

  let hero;
  if (next) {
    const when = fcFmtDate.format(parseISO(next.date));
    const ok = next.needed > 0 ? next.margin >= 0 : null;
    hero = `<div class="card hero">
      <div class="label">${esc(next.emoji || '🎯')} Épargne prévue · ${esc(next.name)}</div>
      <div class="big">${fcMoney(next.avail, true)}</div>
      ${cur !== base() ? `<div class="muted" style="font-size:13px">≈ ${money(convert(next.avail, cur, base()), true)}</div>` : ''}
      <div class="muted" style="font-size:14px;margin-top:2px">au ${esc(when)} · départ ${fcMoney(start, true)} · ${fcMoney(next.flow, true)} épargnés d'ici là</div>
      ${ok === null ? '' : `<div class="delta ${ok ? 'pos' : 'neg'}" style="margin-top:6px">${ok
        ? `Objectif de ${fcMoney(next.needed, true)} atteint · marge ${fcMoney(next.margin, true)}`
        : `Il manque ${fcMoney(-next.margin, true)} · soit ${fcMoney(next.extra, true)} de plus par semaine`}</div>`}
    </div>`;
  } else {
    const horizon = fcFlowUntil(isoDate(addDays(thisWeek, 56)));
    hero = `<div class="card hero">
      <div class="label">Épargne prévue dans 8 semaines</div>
      <div class="big">${fcMoney(start + horizon.total, true)}</div>
      <div class="muted" style="font-size:14px">départ ${fcMoney(start, true)} · ajoutez une date cible pour viser un objectif précis</div>
    </div>`;
  }

  const stats = `<div class="stats" style="margin-bottom:12px">
    <div class="card"><div class="muted" style="font-size:13px">Sur le compte / sem.</div><div class="v">${fcMoney(avgBank, true)}</div>
      <div class="muted" style="font-size:12px">moyenne 4 sem. (Uber en brut)</div></div>
    <div class="card"><div class="muted" style="font-size:13px">Reste / sem.</div><div class="v ${avgLeft < 0 ? 'neg' : ''}">${fcMoney(avgLeft, true)}</div>
      <div class="muted" style="font-size:12px">à mettre de côté, après ${fcMoney(fcRecurring(), true)} de dépenses</div></div>
  </div>
  ${taxToSet > 0 ? `<div class="pending-line" style="margin-top:0;margin-bottom:12px"><span>🧾 Impôt à payer plus tard (Uber, 4 prochaines sem.)</span><strong>${fcMoney(taxToSet, true)}</strong></div>` : ''}
  ${savedWeeks.length ? `<div class="pending-line" style="margin-top:0;margin-bottom:12px"><span>✅ Déjà mis de côté (suivi)</span><strong>${fcMoney(savedTotal, true)}</strong></div>` : ''}`;

  const guide = configured ? '' : `<div class="card install-tip"><p><strong>Pour démarrer :</strong> 1) touchez « Semaine type » pour indiquer vos heures et gains habituels par boulot, 2) renseignez vos dépenses fixes par semaine plus bas, 3) ajoutez une date cible (ex. départ du 25 janvier).</p></div>`;

  const milestones = `
    <div class="section-title"><h2>Dates cibles</h2><button class="link" data-fc="add-ms">＋ Ajouter</button></div>
    ${ms.length ? `<div class="card" style="padding-top:4px;padding-bottom:4px">${ms.map(fcMilestoneHTML).join('')}</div>`
      : `<div class="card empty"><p>Ajoutez une date (ex. « Départ Thaïlande », 25 janvier) pour voir combien vous aurez à ce moment-là.</p><button class="btn" data-fc="add-ms">Ajouter une date cible</button></div>`}`;

  const weekKeys = [];
  for (let i = -1; i < fcWeeksShown; i++) weekKeys.push(isoDate(addDays(thisWeek, 7 * i)));
  const weeks = `
    <div class="section-title"><h2>Semaine par semaine</h2><button class="link" data-fc="typical">Semaine type</button></div>
    <div class="card" style="padding-top:4px;padding-bottom:4px">${weekKeys.map((k) => fcWeekRowHTML(k, k === isoDate(thisWeek))).join('')}</div>
    <div style="text-align:center;margin:-2px 0 12px"><button class="btn secondary" data-fc="more-weeks">Afficher 8 semaines de plus</button></div>`;

  const phases = `
    <div class="section-title"><h2>Phases</h2><button class="link" data-fc="add-phase">＋ Ajouter</button></div>
    ${f.phases.length ? `<div class="card" style="padding-top:4px;padding-bottom:4px">${[...f.phases].sort((a, b) => (a.from || '').localeCompare(b.from || '')).map(fcPhaseHTML).join('')}</div>`
      : `<div class="card empty"><p>Une phase = une période avec un revenu net fixe par semaine (ex. 6 mois de ferme ou d'écurie).</p><button class="btn secondary" data-fc="add-phase">Ajouter une phase</button></div>`}`;

  const jobs = `
    <div class="section-title"><h2>Boulots</h2><button class="link" data-fc="add-job">＋ Ajouter</button></div>
    <div class="card" style="padding-top:4px;padding-bottom:4px">${f.jobs.length ? f.jobs.map(fcJobHTML).join('') : '<div class="muted" style="padding:12px 0">Aucun boulot.</div>'}</div>`;

  const exps = `
    <div class="section-title"><h2>Dépenses par semaine</h2><button class="link" data-fc="add-exp">＋ Ajouter</button></div>
    <div class="card" style="padding-top:4px;padding-bottom:4px">${f.expenses.map(fcExpHTML).join('')}
      <div class="row"><div class="main"><div class="title">Total par semaine</div></div><div class="amount">${fcMoney(fcRecurring())}</div></div></div>`;

  return `${hero}${stats}${guide}${milestones}${weeks}${phases}${jobs}${exps}
    <div style="text-align:center;margin:8px 0 16px"><button class="btn secondary" data-fc="settings">⚙︎ Réglages de la prévision</button></div>
    <p class="muted" style="font-size:12px;text-align:center;margin:0 8px 12px">Estimation : « sur le compte » = net pour les boulots avec impôt retenu, brut pour les autres (ex. Uber, impôt à payer plus tard). La semaine en cours compte en entier ; la retraite (super) payée par l'employeur n'est pas incluse.</p>`;
}

function fcMilestoneHTML(m) {
  const pct = m.needed > 0 ? Math.max(0, Math.min(1, m.avail / m.needed)) : 0;
  const days = Math.round((parseISO(m.date) - parseISO(today())) / 86400000);
  const left = days > 0 ? `dans ${Math.ceil(days / 7)} sem.` : days === 0 ? "aujourd'hui" : 'date passée';
  return `<div class="row tappable" data-fc="edit-ms" data-id="${m.id}" style="align-items:flex-start">
    <div class="badge">${esc(m.emoji || '🎯')}</div>
    <div class="main"><div class="title">${esc(m.name)}</div>
      <div class="sub">${esc(fcFmtDate.format(parseISO(m.date)))} · ${left}</div>
      ${m.needed > 0 ? `<div class="progress ${m.margin >= 0 ? 'done' : ''}" style="margin-top:6px"><div style="width:${pct * 100}%"></div></div>
        <div class="sub ${m.margin >= 0 ? 'pos' : 'neg'}">${m.margin >= 0 ? `Marge ${fcMoney(m.margin, true)}` : `Manque ${fcMoney(-m.margin, true)} (${fcMoney(m.extra, true)}/sem.)`} · objectif ${fcMoney(m.needed, true)}</div>` : ''}</div>
    <div class="amount">${fcMoney(m.avail, true)}<div class="sub">prévu</div></div></div>`;
}

const fcInt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const fcPlain = (n) => `<span class="money">${fcInt.format(n)}</span>`;

function fcWeekRowHTML(key, isNow) {
  const w = fcWeekPlan(key);
  const isPast = key < fcWeekKey(new Date());
  const icon = w.src === 'saisie' ? '✍️' : w.src === 'phase' ? esc(w.phase.emoji || '🌾') : '🔮';
  const tag = [];
  if (isNow) tag.push('en cours');
  if (w.src === 'phase') tag.push(esc(w.phase.name));
  else if (w.src === 'type') tag.push('estimation');
  if (w.hours) tag.push(esc(fcFmtH(w.hours)));
  const amounts = w.src === 'phase' ? `net ${fcPlain(w.net)}` : `brut ${fcPlain(w.gross)} · net ${fcPlain(w.net)}`;
  const done = fcHasValue(w.saved);
  const rest = done ? `✓ ${fcPlain(num(w.saved))} mis de côté` : `reste ${fcPlain(w.left)}`;
  return `<div class="row tappable" data-fc="edit-week" data-key="${key}">
    <div class="badge">${icon}</div>
    <div class="main"><div class="title">S${isoWeekNumber(parseISO(key))} <span class="muted" style="font-weight:400;font-size:13px">${esc(fcWeekRange(key))}</span></div>
      <div class="sub">${amounts}</div>
      <div class="sub ${done ? 'pos' : w.left < 0 ? 'neg' : ''}">${[rest, ...tag].join(' · ')}</div></div>
    <div class="amount">${fcMoney(w.bank, true)}<div class="sub">sur le compte</div></div>
    ${(isPast || isNow) ? `<button class="mini-btn" data-fc="toggle-saved" data-key="${key}" aria-label="Marquer comme mis de côté">${done ? '✓' : '○'}</button>` : ''}</div>`;
}

function fcPhaseHTML(p) {
  const end = p.to || '';
  const res = end ? fcFlowUntil(end) : null;
  const projected = res ? fcStart() + res.total : null;
  const dates = p.from && p.to ? `${fmtShort.format(parseISO(p.from))} – ${fmtShort.format(parseISO(p.to))}` : 'dates à définir';
  const weeks = p.from && p.to ? Math.max(1, Math.round((parseISO(p.to) - parseISO(p.from)) / (7 * 86400000))) : 0;
  return `<div class="row tappable" data-fc="edit-phase" data-id="${p.id}">
    <div class="badge">${esc(p.emoji || '🌾')}</div>
    <div class="main"><div class="title">${esc(p.name)}</div>
      <div class="sub">${esc(dates)}${weeks ? ` · ${weeks} sem.` : ''}</div>
      <div class="sub">Revenu net ${fcMoney(num(p.income), true)}/sem.${fcHasValue(p.expenses) ? ` · dépenses ${fcMoney(num(p.expenses), true)}/sem.` : ''}</div></div>
    ${projected !== null ? `<div class="amount">${fcMoney(projected, true)}<div class="sub">épargne à la fin</div></div>` : ''}</div>`;
}

function fcJobHTML(j) {
  const t = fcData().typical[j.id];
  const g = t ? fcGross(j, t) : 0;
  const bits = [];
  if (t && num(t.hours)) bits.push(esc(fcFmtH(num(t.hours))) + '/sem.');
  if (g) bits.push(`${fcMoney(g, true)} brut`);
  bits.push(`impôt ${esc(num(j.taxRate))} %${j.withheld ? '' : ' (non retenu)'}`);
  return `<div class="row tappable" data-fc="edit-job" data-id="${j.id}">
    <div class="badge">${esc(j.emoji || '💼')}</div>
    <div class="main"><div class="title">${esc(j.name)}</div><div class="sub">${bits.join(' · ')}</div></div>
    <span class="chev">›</span></div>`;
}

function fcExpHTML(e) {
  return `<div class="row tappable" data-fc="edit-exp" data-id="${e.id}">
    <div class="badge">${esc(e.emoji || '💸')}</div>
    <div class="main"><div class="title">${esc(e.name)}</div></div>
    <div class="amount">${fcHasValue(e.amount) && num(e.amount) ? fcMoney(num(e.amount)) : '<span class="muted">à renseigner</span>'}</div></div>`;
}

/* ---------- Formulaires ---------- */

const fcDec = (v) => (fcHasValue(v) && v !== 0 ? String(v).replace('.', ',') : '');

function fcJobForm(job) {
  const f = fcData();
  const isNew = !job;
  const j = job ? { ...job } : { id: uid(), name: '', emoji: '💼', rate: '', taxRate: 15, withheld: true };
  const body = `
    <div class="field"><label>Icône</label>${chipsHTML('emoji', fcEmojiOpts(FC_JOB_EMOJIS), j.emoji)}</div>
    <div class="field"><label>Nom du boulot</label><input name="name" placeholder="ex. Bar, Uber, Ferme" value="${esc(j.name)}"></div>
    <div class="field-row">
      <div class="field"><label>Taux horaire brut moyen (${esc(sym(f.currency))})</label><input name="rate" inputmode="decimal" placeholder="facultatif" value="${fcDec(j.rate)}"></div>
      <div class="field"><label>Impôt (%)</label><input name="taxRate" inputmode="decimal" placeholder="15" value="${fcDec(j.taxRate)}"></div>
    </div>
    <div class="field"><label>Impôt</label><select name="withheld">
      <option value="1" ${j.withheld ? 'selected' : ''}>Retenu par l'employeur (déjà déduit du virement)</option>
      <option value="0" ${!j.withheld ? 'selected' : ''}>Non retenu (je le paie moi-même plus tard)</option>
    </select></div>
    <p class="muted" style="font-size:13px;margin:0">Avec un visa Working Holiday en Australie, l'employeur retient 15 % dès le premier dollar. Pour Uber, le brut arrive sur le compte et l'impôt reste à payer plus tard.</p>`;
  const { form } = openSheet(isNew ? 'Nouveau boulot' : 'Modifier le boulot', body, {
    onSubmit(fd) {
      const name = String(fd.get('name') || '').trim();
      if (!name) { toast('Donnez un nom au boulot'); return false; }
      Object.assign(j, {
        name, emoji: fd.get('emoji') || '💼', rate: fd.get('rate') ? round2(num(fd.get('rate'))) : '',
        taxRate: round2(Math.min(100, Math.max(0, num(fd.get('taxRate'))))), withheld: fd.get('withheld') !== '0',
      });
      if (isNew) f.jobs.push(j); else f.jobs[f.jobs.findIndex((x) => x.id === j.id)] = j;
      save(); render(); toast('Boulot enregistré');
    },
    onDelete: isNew ? null : () => {
      f.jobs = f.jobs.filter((x) => x.id !== j.id); delete f.typical[j.id];
      Object.values(f.weeks).forEach((w) => { if (w.entries) delete w.entries[j.id]; });
      save(); render();
    },
  });
  wireChips(form);
}

function fcExpForm(exp) {
  const f = fcData();
  const isNew = !exp;
  const e = exp ? { ...exp } : { id: uid(), name: '', emoji: '💸', amount: '' };
  const body = `
    <div class="field"><label>Icône</label>${chipsHTML('emoji', fcEmojiOpts(FC_EXP_EMOJIS), e.emoji)}</div>
    <div class="field"><label>Dépense</label><input name="name" placeholder="ex. Loyer, Location vélo, Courses" value="${esc(e.name)}"></div>
    <div class="field"><label>Montant par semaine (${esc(sym(f.currency))})</label><input name="amount" inputmode="decimal" placeholder="0" value="${fcDec(e.amount)}"></div>`;
  const { form } = openSheet(isNew ? 'Nouvelle dépense' : 'Modifier la dépense', body, {
    onSubmit(fd) {
      const name = String(fd.get('name') || '').trim();
      if (!name) { toast('Donnez un nom à la dépense'); return false; }
      Object.assign(e, { name, emoji: fd.get('emoji') || '💸', amount: fd.get('amount') ? round2(Math.abs(num(fd.get('amount')))) : '' });
      if (isNew) f.expenses.push(e); else f.expenses[f.expenses.findIndex((x) => x.id === e.id)] = e;
      save(); render(); toast('Dépense enregistrée');
    },
    onDelete: isNew ? null : () => { f.expenses = f.expenses.filter((x) => x.id !== e.id); save(); render(); },
  });
  wireChips(form);
}

function fcMilestoneForm(ms) {
  const f = fcData();
  const isNew = !ms;
  const m = ms ? { ...ms } : { id: uid(), name: '', emoji: '✈️', date: '', needed: '' };
  const body = `
    <div class="field"><label>Icône</label>${chipsHTML('emoji', fcEmojiOpts(FC_MS_EMOJIS), m.emoji)}</div>
    <div class="field"><label>Nom</label><input name="name" placeholder="ex. Départ Thaïlande" value="${esc(m.name)}"></div>
    <div class="field"><label>Date</label><input type="date" name="date" value="${esc(m.date)}"></div>
    <div class="field"><label>Montant à avoir à cette date (${esc(sym(f.currency))})</label><input name="needed" inputmode="decimal" placeholder="facultatif (vols, budget du voyage…)" value="${fcDec(m.needed)}"></div>
    <p class="muted" style="font-size:13px;margin:0">Ce montant est considéré comme dépensé après la date : il est retiré de la projection des dates suivantes.</p>`;
  const { form } = openSheet(isNew ? 'Nouvelle date cible' : 'Modifier la date cible', body, {
    onSubmit(fd) {
      const name = String(fd.get('name') || '').trim();
      const date = String(fd.get('date') || '');
      if (!name) { toast('Donnez un nom à la date'); return false; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast('Choisissez une date'); return false; }
      Object.assign(m, { name, date, emoji: fd.get('emoji') || '🎯', needed: fd.get('needed') ? round2(Math.abs(num(fd.get('needed')))) : '' });
      if (isNew) f.milestones.push(m); else f.milestones[f.milestones.findIndex((x) => x.id === m.id)] = m;
      save(); render(); toast('Date cible enregistrée');
    },
    onDelete: isNew ? null : () => { f.milestones = f.milestones.filter((x) => x.id !== m.id); save(); render(); },
  });
  wireChips(form);
}

function fcPhaseForm(ph) {
  const f = fcData();
  const isNew = !ph;
  const p = ph ? { ...ph } : { id: uid(), name: '', emoji: '🌾', from: '', to: '', income: '', expenses: '' };
  const body = `
    <div class="field"><label>Icône</label>${chipsHTML('emoji', fcEmojiOpts(FC_PHASE_EMOJIS), p.emoji)}</div>
    <div class="field"><label>Nom de la phase</label><input name="name" placeholder="ex. Fermes, Écurie" value="${esc(p.name)}"></div>
    <div class="field-row">
      <div class="field"><label>Début</label><input type="date" name="from" value="${esc(p.from)}"></div>
      <div class="field"><label>Fin</label><input type="date" name="to" value="${esc(p.to)}"></div>
    </div>
    <div class="field"><label>Revenu reçu sur le compte par semaine (${esc(sym(f.currency))})</label><input name="income" inputmode="decimal" placeholder="0" value="${fcDec(p.income)}"></div>
    <div class="field"><label>Dépenses par semaine (${esc(sym(f.currency))})</label><input name="expenses" inputmode="decimal" placeholder="vide = mêmes dépenses fixes (${esc(fmtCur(fcRecurring(), f.currency, true))})" value="${fcHasValue(p.expenses) ? fcDec(p.expenses) || '0' : ''}"></div>
    <p class="muted" style="font-size:13px;margin:0">Les semaines couvertes par la phase utilisent ces montants, sauf si vous saisissez vos heures pour une semaine précise.</p>`;
  const { form } = openSheet(isNew ? 'Nouvelle phase' : 'Modifier la phase', body, {
    onSubmit(fd) {
      const name = String(fd.get('name') || '').trim();
      const from = String(fd.get('from') || ''), to = String(fd.get('to') || '');
      if (!name) { toast('Donnez un nom à la phase'); return false; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) { toast('Choisissez les dates de début et de fin'); return false; }
      if (to < from) { toast('La fin est avant le début'); return false; }
      Object.assign(p, {
        name, from, to, emoji: fd.get('emoji') || '🌾', income: fd.get('income') ? round2(num(fd.get('income'))) : '',
        expenses: String(fd.get('expenses') || '').trim() === '' ? '' : round2(Math.abs(num(fd.get('expenses')))),
      });
      if (isNew) f.phases.push(p); else f.phases[f.phases.findIndex((x) => x.id === p.id)] = p;
      save(); render(); toast('Phase enregistrée');
    },
    onDelete: isNew ? null : () => { f.phases = f.phases.filter((x) => x.id !== p.id); save(); render(); },
  });
  wireChips(form);
}

/** Champs heures + brut pour chaque boulot (semaine précise ou semaine type). */
function fcEntryFields(entries) {
  const f = fcData();
  if (!f.jobs.length) return '<p class="muted">Ajoutez d\'abord un boulot.</p>';
  return f.jobs.map((j) => {
    const e = entries?.[j.id] || {};
    return `<div class="card" style="margin:0" data-job="${j.id}">
      <div style="font-weight:600;margin-bottom:8px">${esc(j.emoji || '💼')} ${esc(j.name)}</div>
      <div class="field-row">
        <div class="field"><label>Heures</label><input name="h_${j.id}" inputmode="decimal" placeholder="0" value="${fcDec(e.hours)}"></div>
        <div class="field"><label>Brut (${esc(sym(f.currency))})</label><input name="g_${j.id}" inputmode="decimal" placeholder="${num(j.rate) ? 'auto (×' + String(j.rate).replace('.', ',') + ')' : '0'}" value="${fcDec(e.gross)}"></div>
      </div>
      <div class="muted" style="font-size:13px;margin-top:6px" data-net="${j.id}"></div></div>`;
  }).join('');
}

function fcReadEntries(fd) {
  const out = {};
  for (const j of fcData().jobs) {
    const h = String(fd.get('h_' + j.id) || '').trim(), g = String(fd.get('g_' + j.id) || '').trim();
    if (!h && !g) continue;
    out[j.id] = { hours: h ? round2(num(h)) : '', gross: g ? round2(num(g)) : '' };
  }
  return out;
}

/** Affiche le net de chaque ligne et le total pendant la saisie. */
function fcWireEntryPreview(form, totalSel) {
  const f = fcData();
  const refresh = () => {
    const entries = fcReadEntries(new FormData(form));
    const rows = fcRows(entries);
    for (const j of f.jobs) {
      const r = rows.find((x) => x.job.id === j.id);
      const el = $(`[data-net="${j.id}"]`, form);
      if (el) el.innerHTML = r ? `Net ≈ ${fcMoney(r.net)} · sur le compte ${fcMoney(r.bank)}${j.withheld ? '' : ` (impôt ${fcMoney(r.tax)} à payer plus tard)`}` : '';
    }
    const t = $(totalSel, form);
    if (t) {
      const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
      t.innerHTML = rows.length
        ? `<div>${fcMoney(sum('bank'))} sur le compte</div><div class="sub">brut ${fcMoney(sum('gross'))} · net ${fcMoney(sum('net'))} · ${fcFmtH(sum('hours'))}</div>` : '—';
    }
  };
  form.addEventListener('input', refresh);
  refresh();
}

function fcWeekSheet(key) {
  const f = fcData();
  const w = f.weeks[key] || { entries: {} };
  const plan = fcWeekPlan(key);
  const title = `Semaine du ${fcWeekRange(key)}`;
  const note = plan.src === 'phase' && !plan.rows.length
    ? `Cette semaine suit la phase « ${esc(plan.phase.name)} » (${fcMoney(num(plan.phase.income), true)} net). Saisir des heures ci-dessous la remplace.`
    : plan.src === 'type' ? 'Estimation d\'après la semaine type. Saisissez vos heures réelles pour la préciser.' : '';
  const body = `
    ${note ? `<p class="muted" style="font-size:13px;margin:0">${note}</p>` : ''}
    <p class="muted" style="font-size:13px;margin:0">Une semaine saisie remplace l'estimation : indiquez tous vos boulots de la semaine.</p>
    ${fcEntryFields(w.entries)}
    <div class="card" style="margin:0"><div class="row" style="padding:4px 0"><div class="main"><div class="title">Total de la semaine</div></div><div class="amount" data-total>—</div></div>
      <div class="row" style="padding:4px 0"><div class="main"><div class="title">Dépenses fixes</div></div><div class="amount">${fcMoney(plan.expenses)}</div></div></div>
    <div class="field"><label>Mis de côté (réel, ${esc(sym(f.currency))})</label><input name="saved" inputmode="decimal" placeholder="vide = pas encore fait" value="${fcHasValue(w.saved) ? String(w.saved).replace('.', ',') : ''}"></div>
    <button class="btn secondary block" type="button" data-fill-typical>Remplir avec la semaine type</button>`;
  const { form } = openSheet(title, body, {
    onSubmit(fd) {
      const entries = fcReadEntries(fd);
      const saved = String(fd.get('saved') || '').trim();
      const next = { entries };
      if (saved) next.saved = round2(num(saved));
      if (Object.keys(entries).length || next.saved !== undefined) f.weeks[key] = next; else delete f.weeks[key];
      save(); render(); toast('Semaine enregistrée');
    },
    onDelete: f.weeks[key] ? () => { delete f.weeks[key]; save(); render(); } : null,
  });
  fcWireEntryPreview(form, '[data-total]');
  $('[data-fill-typical]', form).addEventListener('click', () => {
    for (const j of f.jobs) {
      const t = f.typical[j.id] || {};
      if (form['h_' + j.id]) form['h_' + j.id].value = fcDec(t.hours);
      if (form['g_' + j.id]) form['g_' + j.id].value = fcDec(t.gross);
    }
    form.dispatchEvent(new Event('input'));
  });
}

function fcTypicalSheet() {
  const f = fcData();
  const body = `
    <p class="muted" style="font-size:13px;margin:0">Vos heures et gains bruts habituels sur une semaine normale. Ils servent pour toutes les semaines où vous n'avez rien saisi.</p>
    ${fcEntryFields(f.typical)}
    <div class="card" style="margin:0"><div class="row" style="padding:4px 0"><div class="main"><div class="title">Total par semaine</div></div><div class="amount" data-total>—</div></div></div>`;
  const { form } = openSheet('Semaine type', body, {
    onSubmit(fd) { f.typical = fcReadEntries(fd); save(); render(); toast('Semaine type enregistrée'); },
  });
  fcWireEntryPreview(form, '[data-total]');
}

function fcSettingsSheet() {
  const f = fcData();
  const auto = state.accounts.filter((a) => FC_LIQUID.includes(a.type))
    .reduce((s, a) => s + convert(accountValue(a), a.currency || base(), f.currency), 0);
  const body = `
    <div class="field"><label>Devise de la prévision</label><select name="currency">${currencyOptions(f.currency)}</select></div>
    <div class="field"><label>Argent de départ (${esc(sym(f.currency))})</label>
      <input name="start" inputmode="decimal" placeholder="vide = comptes courant + épargne" value="${fcHasValue(f.startAmount) ? String(f.startAmount).replace('.', ',') : ''}"></div>
    <p class="muted" style="font-size:13px;margin:0">Laissé vide, l'app additionne vos comptes « courant » et « épargne » : ${esc(fmtCur(auto, f.currency))} actuellement.</p>`;
  openSheet('Réglages de la prévision', body, {
    onSubmit(fd) {
      f.currency = fd.get('currency') || 'AUD';
      f.startAmount = String(fd.get('start') || '').trim() === '' ? '' : round2(num(fd.get('start')));
      save(); render(); toast('Réglages enregistrés');
    },
  });
}

/* ---------- Import (fichier JSON préparé par Claude) ---------- */

/** Fusionne un bloc `forecast` partiel : les listes sont fusionnées par nom / date, le reste est remplacé. */
function importForecast(data) {
  const f = fcData();
  const jobByName = (n) => f.jobs.find((j) => j.name.trim().toLowerCase() === String(n || '').trim().toLowerCase());
  if (!confirm('Importer ces données dans l\'onglet Prévision ?')) return false;
  if (data.currency) f.currency = String(data.currency);
  if (fcHasValue(data.startAmount)) f.startAmount = round2(num(data.startAmount));
  for (const j of data.jobs || []) {
    if (!j?.name) continue;
    const cur = jobByName(j.name);
    const item = { id: cur?.id || uid(), name: String(j.name), emoji: j.emoji || cur?.emoji || '💼', rate: fcHasValue(j.rate) ? num(j.rate) : (cur?.rate ?? ''),
      taxRate: fcHasValue(j.taxRate) ? num(j.taxRate) : (cur?.taxRate ?? 15), withheld: j.withheld !== undefined ? !!j.withheld : (cur?.withheld ?? true) };
    if (cur) f.jobs[f.jobs.indexOf(cur)] = item; else f.jobs.push(item);
  }
  for (const e of data.expenses || []) {
    if (!e?.name) continue;
    const cur = f.expenses.find((x) => x.name.trim().toLowerCase() === String(e.name).trim().toLowerCase());
    const item = { id: cur?.id || uid(), name: String(e.name), emoji: e.emoji || cur?.emoji || '💸', amount: fcHasValue(e.amount) ? num(e.amount) : (cur?.amount ?? '') };
    if (cur) f.expenses[f.expenses.indexOf(cur)] = item; else f.expenses.push(item);
  }
  const entriesOf = (obj) => {
    const out = {};
    for (const [name, v] of Object.entries(obj || {})) {
      const j = jobByName(name); if (!j) continue;
      out[j.id] = { hours: fcHasValue(v.hours) ? num(v.hours) : '', gross: fcHasValue(v.gross) ? num(v.gross) : '' };
    }
    return out;
  };
  if (data.typical) f.typical = entriesOf(data.typical);
  for (const [week, v] of Object.entries(data.weeks || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) continue;
    const key = fcWeekKey(parseISO(week));
    f.weeks[key] = { ...(f.weeks[key] || {}), entries: entriesOf(v.entries || v) };
    if (fcHasValue(v.saved)) f.weeks[key].saved = num(v.saved);
  }
  for (const m of data.milestones || []) {
    if (!m?.name || !m.date) continue;
    const cur = f.milestones.find((x) => x.name.trim().toLowerCase() === String(m.name).trim().toLowerCase());
    const item = { id: cur?.id || uid(), name: String(m.name), emoji: m.emoji || cur?.emoji || '🎯', date: String(m.date), needed: fcHasValue(m.needed) ? num(m.needed) : (cur?.needed ?? '') };
    if (cur) f.milestones[f.milestones.indexOf(cur)] = item; else f.milestones.push(item);
  }
  for (const p of data.phases || []) {
    if (!p?.name || !p.from || !p.to) continue;
    const cur = f.phases.find((x) => x.name.trim().toLowerCase() === String(p.name).trim().toLowerCase());
    const item = { id: cur?.id || uid(), name: String(p.name), emoji: p.emoji || cur?.emoji || '🌾', from: String(p.from), to: String(p.to),
      income: fcHasValue(p.income) ? num(p.income) : '', expenses: fcHasValue(p.expenses) ? num(p.expenses) : '' };
    if (cur) f.phases[f.phases.indexOf(cur)] = item; else f.phases.push(item);
  }
  save();
  return true;
}

/* ---------- Événements ---------- */

$('#view').addEventListener('click', (e) => {
  const el = e.target.closest('[data-fc]'); if (!el) return;
  const f = fcData();
  const id = el.dataset.id, key = el.dataset.key;
  switch (el.dataset.fc) {
    case 'add-ms': fcMilestoneForm(); break;
    case 'edit-ms': fcMilestoneForm(f.milestones.find((x) => x.id === id)); break;
    case 'add-phase': fcPhaseForm(); break;
    case 'edit-phase': fcPhaseForm(f.phases.find((x) => x.id === id)); break;
    case 'add-job': fcJobForm(); break;
    case 'edit-job': fcJobForm(f.jobs.find((x) => x.id === id)); break;
    case 'add-exp': fcExpForm(); break;
    case 'edit-exp': fcExpForm(f.expenses.find((x) => x.id === id)); break;
    case 'edit-week': fcWeekSheet(key); break;
    case 'typical': fcTypicalSheet(); break;
    case 'settings': fcSettingsSheet(); break;
    case 'more-weeks': fcWeeksShown += 8; render(); break;
    case 'toggle-saved': {
      const w = f.weeks[key] || (f.weeks[key] = { entries: {} });
      if (fcHasValue(w.saved)) delete w.saved;
      else w.saved = Math.max(0, round2(fcWeekPlan(key).left));
      if (!Object.keys(w.entries || {}).length && !fcHasValue(w.saved)) delete f.weeks[key];
      save(); render(); break;
    }
  }
});
