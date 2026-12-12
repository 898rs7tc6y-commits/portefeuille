# Portefeuille

Application iPhone (PWA) pour suivre en un seul endroit :

- **Patrimoine** : comptes bancaires, livrets, PEA, actions Revolut / CTO, assurance-vie, crypto — avec lignes (quantité, PRU, cours) et plus/moins-values, répartition et courbe d'évolution.
- **Dépenses par semaine** : saisie rapide, budget hebdo, catégories, historique sur 8 semaines, import CSV.
- **Performance** : plus-value latente et gains réalisés, courbe de la plus-value, variation sur 7 et 30 jours, détail de chaque achat (date, cours d'achat, évolution depuis).
- **Prévision** : revenus par boulot et par semaine (heures, brut, impôt), dépenses fixes par semaine (loyer, location, courses…), semaine type, dates cibles (« combien aurai-je au 25 janvier ? »), phases (ex. 6 mois de ferme à revenu net fixe) et suivi de ce qui est mis de côté. Import possible par fichier (voir [GUIDE-CLAUDE.md](GUIDE-CLAUDE.md), section 5).
- **Projets financiers** : objectif, échéance, épargne mensuelle nécessaire, suivi manuel ou lié au solde d'un compte.

**Multi-devises** : chaque compte et chaque dépense a sa devise (USD, GBP, CHF…), avec l'équivalent dans la devise principale (EUR par défaut). Taux de référence BCE téléchargés automatiquement (via Frankfurter), modifiables à la main.

Les données restent **uniquement sur l'appareil** (stockage local du navigateur). Aucun serveur, aucun compte. Fonctionne hors ligne (avec les derniers taux connus). Requêtes réseau : les taux de change (aucune donnée personnelle) et, seulement si vous l'utilisez, l'import par IA (les fichiers choisis sont envoyés à Anthropic pour analyse).

> Vous aidez quelqu'un avec Claude ? Voir [GUIDE-CLAUDE.md](GUIDE-CLAUDE.md) pour les formats de fichiers à préparer.

## Installer sur iPhone

1. Activer GitHub Pages : *Settings → Pages → Source : GitHub Actions* (le workflow `.github/workflows/pages.yml` déploie le dossier `web/` à chaque push sur `main`).
2. Ouvrir l'URL Pages dans **Safari** sur l'iPhone.
3. Toucher **Partager → Sur l'écran d'accueil**. L'app s'ouvre ensuite en plein écran comme une app native.

> Pensez à exporter une sauvegarde (Réglages → Exporter) de temps en temps : effacer les données de Safari ou supprimer l'app de l'écran d'accueil efface aussi les données.

## Développement local

Aucune dépendance ni étape de build :

```sh
cd web && python3 -m http.server 8000
```

Régénérer les icônes : `node tools/make-icons.js` (nécessite Playwright).

## Import des opérations (PEA, Revolut…)

Onglet **Comptes → 📄 Importer des opérations** :

- **Avec l'IA** : choisissez des relevés PDF ou des captures d'écran. Claude (modèle `claude-opus-5-5`, appelé directement depuis l'iPhone avec votre propre clé API Anthropic) en extrait les achats/ventes et les positions. Un écran de vérification permet de cocher les lignes avant de les ajouter. Le PRU est recalculé (moyenne pondérée, frais inclus) et les doublons sont détectés.
- **Fichier de transactions (.json)** : même écran de vérification, à partir d'un fichier au format ci-dessous (par exemple préparé par Claude dans une conversation).

La clé API est stockée uniquement sur l'appareil et n'est jamais incluse dans les sauvegardes.

```json
{
  "broker": "Revolut",
  "account_type": "cto",
  "currency": "USD",
  "transactions": [
    { "date": "2026-11-05", "side": "buy", "name": "Apple", "ticker": "AAPL", "isin": "US0378331005",
      "quantity": 2, "unit_price": 220.0, "fees": 1.0, "currency": "USD" }
  ],
  "positions": [
    { "name": "Air Liquide", "ticker": "AI", "isin": "FR0000120073", "quantity": 12,
      "average_price": 150.0, "current_price": 170.5, "currency": "EUR" }
  ],
  "notes": ""
}
```

`account_type` : `pea`, `cto`, `crypto`, `av` ou `autre`. `side` : `buy` ou `sell`. Les `positions` (facultatives) remplacent la quantité, le PRU et le cours des lignes correspondantes.

Le SDK Anthropic est intégré dans `web/vendor/` (bundle ESM de `@anthropic-ai/sdk@1.10.0`, chargé uniquement lors d'un import IA) :

```sh
npm i @anthropic-ai/sdk@1.10.0 esbuild
echo 'export { default } from "@anthropic-ai/sdk";' > entry.js
npx esbuild entry.js --bundle --format=esm --platform=browser --minify --outfile=web/vendor/anthropic-sdk-1.10.0.js
```

## Cours automatiques

À chaque mise en ligne et chaque jour de bourse (après la clôture de Paris puis de New York), le workflow `.github/workflows/pages.yml` exécute `tools/fetch-prices.mjs`. Ce script récupère le dernier cours des titres listés dans `prices/tickers.json` (Yahoo Finance) et publie `web/prices.json` avec l'application. À l'ouverture, l'app met à jour le cours des lignes correspondantes (par ISIN, symbole ou nom) et calcule la variation du jour.

`prices/tickers.json` ne contient que les noms et symboles des titres, jamais les quantités ni les montants :

```json
{ "tickers": [ { "symbol": "CW8.PA", "isin": "LU1681043599", "name": "Amundi MSCI World", "aliases": ["ETF MSCI World"] } ] }
```

## Marchés et courbes

- Onglet **Marchés** : vos titres avec cours, variation du jour et mini-courbe ; fiche de chaque titre façon appli de courtage (courbe interactive 1M/6M/1A/5A, ronds aux dates d'achat, ligne du prix de revient, détail de chaque achat).
- **Performance** : évolution du portefeuille reconstituée depuis le premier achat (valeur comparée au montant investi).
- L'historique (5 ans de clôtures) des titres de `prices/tickers.json` est publié dans `web/history/` à chaque mise à jour des cours.
- **Recherche de n'importe quelle action / ETF et cours du jour (1J, 1S)** : nécessite le relais gratuit `worker/cours-worker.js` (Cloudflare Workers). Déploiement : dash.cloudflare.com → Workers & Pages → Create → Worker → coller le fichier → Deploy, puis coller l'adresse `*.workers.dev` dans l'app (Réglages → Cours en direct). Le relais ne fait que rechercher des titres et renvoyer leurs cours (lecture seule).

## Mise à jour des soldes

Un fichier `{"balances": [{"account": "Westpac Choice", "cash": 14.00}]}` importé par n'importe quel bouton d'import met à jour le solde des comptes nommés, sans effacer le reste (historique, transactions).

## Opérations en cours

Chaque compte peut avoir de l'argent en attente (`pendingCash`) et des ordres de bourse en attente (`pendingOrders`). Ils ne comptent pas dans le patrimoine réel : l'accueil affiche le montant en attente et le total « réel + en cours ». Les boutons « Reçu » et « Exécuté » les font passer dans le réel. Dans un fichier d'import, une entrée de `balances` accepte `pending: [{label, amount}]`, `pending_orders: [...]`, ainsi que `type`/`institution` pour créer un compte et `remove: true` pour en supprimer un.

## Dépenses, regroupement de comptes, applications bancaires

- Une dépense « payée avec » un compte est déduite de son solde (convertie dans sa devise) ; la modifier ou la supprimer corrige le solde. Le dernier compte utilisé est proposé par défaut.
- **Regrouper** deux comptes (fiche du compte → Modifier → 🔗 Regrouper) ou par fichier : `{"merge": [{"into": "Westpac", "accounts": ["Westpac Choice", "Westpac Saving"], "type": "courant"}]}`.
- Bouton **« Ouvrir <banque> »** sur la fiche d'un compte : Revolut s'ouvre directement (`revolut://`) ; BoursoBank, Westpac et Crédit Agricole (Ma Banque) ouvrent leur fiche App Store, qui propose « Ouvrir » si l'app est installée. Application choisie dans le formulaire du compte (ou lien personnalisé).

## Évolution du patrimoine

Toucher la courbe de l'accueil ouvre une vue détaillée : courbe interactive (Total / Liquidités / Bourse, 1S à Tout) et « Ce qui a fait bouger votre argent » sur la période (revenus, dépenses déduites, bourse, soldes modifiés, change). L'app tient un journal `state.flows` : revenus saisis (Compte → ＋ Ajouter → Un revenu reçu), montants en attente reçus, et modifications de solde (reclassables en revenu).

## Import CSV des dépenses

Une ligne par dépense, séparateur `;` ou `,` :

```
date;montant;catégorie;note
2026-11-20;12,50;restaurant;Déjeuner
21/11/2026;-45,30;courses;Carrefour
```

Catégories reconnues : courses, restaurant, transport, logement, loisirs, shopping, sante, abonnements, autre.
