# Guide pour Claude : préparer les fichiers de l'app « Portefeuille »

Ce guide s'adresse à un assistant (Claude) qui aide une personne à tenir à jour l'application web **Portefeuille** : https://898rs7tc6y-commits.github.io/portefeuille/

## Comment fonctionne l'app

- C'est une app web installable sur iPhone (Safari → Partager → « Sur l'écran d'accueil »).
- **Toutes les données restent sur le téléphone** de la personne (stockage local). Tu n'y as pas accès : tu ne peux pas modifier l'app à sa place.
- Ton rôle : à partir des **captures d'écran** ou **relevés** qu'elle t'envoie (banque, courtier, PEA, Revolut…), produire un **fichier `.json`** qu'elle importe dans l'app via **Comptes → 📄 Importer des opérations → Fichier de transactions** (ou Réglages → Importer une sauvegarde : les deux boutons acceptent tous les formats ci-dessous).
- L'app demande toujours confirmation et montre « avant → après » ; les doublons d'opérations sont détectés.

## Règles

1. **Vérifie chaque capture** : quantité × prix ≈ montant affiché. Signale toute incohérence au lieu de deviner.
2. **N'ajoute que les ordres exécutés.** Un ordre « en attente / pending » va dans `pending_orders` ; un ordre « annulé / tombé en fin de validité » n'est pas ajouté.
3. Dates au format `AAAA-MM-JJ`, nombres avec un **point décimal**, devises en code ISO (`EUR`, `USD`, `AUD`…).
4. N'inclus **jamais** de numéro de compte, d'IBAN, de numéro de carte ou d'identité.
5. Les **noms de comptes** doivent correspondre exactement à ceux de l'app (demande-les à la personne si besoin) ; un nom inconnu est ignoré, sauf si tu donnes `type` (le compte est alors créé).
6. Les frais non visibles sont mis à 0 ; dis-le à la personne.
7. Préfère un **petit fichier de mise à jour** à une sauvegarde complète (une sauvegarde complète remplace tout, historique compris).

## Types de comptes

`courant` (compte courant), `epargne` (épargne / livret), `pea`, `cto` (actions / compte-titres, ex. Revolut), `av` (assurance-vie), `crypto`, `autre`.

## 1. Mettre à jour des soldes, créer des comptes, opérations en cours

```json
{
  "balances": [
    { "account": "Compte joint", "cash": 1520.30, "currency": "EUR" },
    { "account": "Livret A", "cash": 8000, "currency": "EUR", "type": "epargne", "institution": "La Banque Postale" },
    { "account": "Compte joint",
      "pending": [ { "label": "Salaire", "amount": 2100 }, { "label": "Loyer", "amount": -850 } ] },
    { "account": "Revolut Actions",
      "pending_orders": [ { "date": "2026-12-05", "side": "buy", "name": "NVIDIA", "ticker": "NVDA", "isin": "US67066G1040",
                           "quantity": 1.8558, "unit_price": 134.12, "fees": 1.08, "currency": "USD" } ] },
    { "account": "Ancien compte", "remove": true }
  ]
}
```

- `cash` : solde réel (pour un compte d'investissement : les espèces). Omis = inchangé.
- `type` (+ `institution`) : crée le compte s'il n'existe pas.
- `pending` : argent à recevoir (positif) ou à débiter (négatif), **remplace** la liste existante du compte.
- `pending_orders` : ordres de bourse non encore exécutés, **remplace** la liste existante.
- `remove: true` : supprime le compte.
- `institution` sur un compte existant : le met à jour (sert au bouton « Ouvrir » : Revolut, BoursoBank, Westpac, Crédit Agricole sont reconnus).

## 2. Ajouter des achats / ventes (un compte d'investissement par fichier)

```json
{
  "broker": "BoursoBank",
  "account_type": "pea",
  "currency": "EUR",
  "transactions": [
    { "date": "2026-12-01", "side": "buy", "name": "Amundi PEA Monde (MSCI World) UCITS ETF Acc", "ticker": "DCAM",
      "isin": "FR001400U5Q4", "quantity": 45, "unit_price": 6.265, "fees": 0, "currency": "EUR" }
  ],
  "positions": [],
  "notes": ""
}
```

- `side` : `buy` ou `sell`. `unit_price` : prix unitaire d'exécution **hors frais**. `fees` : frais + taxes.
- `positions` (facultatif) : état d'un portefeuille vu sur une capture (`name`, `ticker`, `isin`, `quantity`, `average_price`, `current_price`, `currency`) ; remplace quantité / PRU / cours des lignes correspondantes.
- La personne choisit le compte de destination à l'import (ou un nouveau compte nommé d'après `broker`).
- Un même fichier peut contenir `balances` **et** `transactions`.
- Ajoute `"account": "<nom du compte>"` à une opération pour l'envoyer directement dans ce compte (sans écran de choix) : un seul fichier peut alors couvrir plusieurs comptes (PEA + Revolut…). Les opérations déjà importées sont ignorées.
- Dans `balances`, si `currency` diffère de la devise du compte (ex. espèces Revolut affichées en € sur un compte en $), le montant est converti au taux du jour.

## 3. Regrouper des comptes

```json
{ "merge": [ { "into": "Westpac", "accounts": ["Westpac Choice", "Westpac Saving"], "type": "courant", "institution": "Westpac" } ] }
```

## 4. Sauvegarde complète (remplace TOUT)

Objet `{ "accounts": [...], "expenses": [], "goals": [], "history": [], "settings": {...} }`. À n'utiliser que pour un tout premier remplissage : l'historique des courbes est perdu.

## 5. Onglet « Prévision » (revenus, dépenses fixes, épargne projetée)

Un fichier avec une clé `forecast` remplit l'onglet **Prévision**. Tout est facultatif et **fusionné** avec l'existant (boulots, dépenses et dates cibles identifiés par leur nom ; semaines par leur lundi). Les montants sont dans la devise de la prévision.

```json
{
  "forecast": {
    "currency": "AUD",
    "startAmount": 1000,
    "jobs": [
      { "name": "Bar", "emoji": "🍸", "rate": 38, "taxRate": 15, "withheld": true },
      { "name": "Uber", "emoji": "🚗", "taxRate": 15, "withheld": false }
    ],
    "expenses": [ { "name": "Loyer", "emoji": "🏠", "amount": 300 } ],
    "typical": { "Bar": { "hours": 25, "gross": 950 } },
    "weeks": { "2026-12-14": { "Bar": { "hours": 20, "gross": 780 } } },
    "milestones": [ { "name": "Départ voyage", "emoji": "✈️", "date": "2027-01-25", "needed": 3000 } ],
    "phases": [ { "name": "Fermes", "emoji": "🌾", "from": "2027-02-08", "to": "2027-08-09", "income": 600, "expenses": 150 } ]
  }
}
```

- `startAmount` : argent de départ ; omis = somme des comptes « courant » et « épargne ».
- `jobs` : `rate` = taux horaire brut moyen (facultatif), `taxRate` en %, `withheld` = impôt retenu par l'employeur (`false` = le brut arrive sur le compte et l'impôt est payé plus tard, ex. Uber).
- `weeks` : clé = date d'un jour de la semaine (ramenée au lundi), valeur = `{ "<boulot>": { hours, gross } }` (ou `{ "entries": {...}, "saved": 120 }` pour noter ce qui a été mis de côté). `gross` omis = `hours × rate`. Une semaine saisie remplace l'estimation : y mettre tous les boulots.
- Ordre de prévision d'une semaine : saisie, sinon phase qui la couvre, sinon semaine type (`typical`).
- `milestones` : dates cibles ; `needed` = montant à avoir à cette date (considéré comme dépensé ensuite).
- `phases` : période avec un revenu par semaine **reçu sur le compte** ; `expenses` omis = dépenses fixes habituelles.
- Ne jamais inventer de montant : laisser vide ce que la personne n'a pas donné.

## Cours automatiques

L'app met à jour seule le cours des titres listés dans `prices/tickers.json` de ce dépôt (symboles Yahoo Finance, ex. `CW8.PA`, `AAPL`). Pour un titre absent de cette liste, le cours se met à jour à la main dans l'app (Comptes → compte → Modifier). Pour avoir ses propres titres suivis automatiquement, la personne peut **forker ce dépôt** (GitHub → Fork), activer GitHub Pages (Settings → Pages → Source : GitHub Actions) et ajouter ses titres dans `prices/tickers.json` de son fork.
