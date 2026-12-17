# etat-po-dashboard (Dongfeng Parts)

Dashboard pièces Dongfeng : `public/index.html` (app complète, fichier unique) + `server.mjs` (sert la page et le proxy du chat IA). Le catalogue et le rapport incluent les stocks de `CWSPDF`, `SPDF`, `SPDFAG`, `SPDFTG`, `SPDFMK` et `SPDFAS`.

## Rapport pièces
L’onglet Rapport présente les données VUL + VP depuis le Google Sheet : quantités et valeurs `VAL` de `disponibilte` pour `CWSPDF`, `SPDF`, `SPDFAG`, `SPDFTG`, `SPDFMK` et `SPDFAS`; rotation calculée à partir des colonnes mensuelles de l’onglet « consommation 12 mois ». Les périodes de rotation sont ancrées au dernier mois complet avant la date du relevé de stock; pour chaque période, le rapport compte les références avec au moins un mouvement, y compris les mois 11 et 12 de l’année précédente si la fenêtre de 12 mois traverse l’année. Trois cartes par magasin présentent, dans l’ordre, la valeur `VAL` (huiles incluses), les références distinctes disponibles et les références disponibles avec mouvement dans les 12 derniers mois. Chaque carte propose un export `.xlsx` détaillé par magasin et référence. Couverture basée sur la consommation 12 mois. Les formules affichées sont : Total réf = VP + VUL; Total PCS = Σ QTY; valeur du stock = Σ (QTY × COST); stock mort (%) = (références sans mouvement ÷ références VUL disponibles) × 100; rotation 12M/6M/3M = COUNT DISTINCT REF avec au moins un mouvement dans la période; références couvertes = stock PCS ÷ consommation mensuelle < 1 (consommation 12M ÷ 12). La carte « Critical Items – Couverture < 1 mois (VUL) » affiche le total distinct de références couvertes avec les sous-totaux VP et VUL. La carte Valeur du stock affiche la valeur totale, la part VP et la part VUL (total − VP); la hausse est indiquée comme +3M MAD (sept26). Des boutons exportent en `.xlsx` les détails des références disponibles, PCS par dépôt, références couvertes, stock mort VUL et rotations par période. La valeur du stock n’a pas d’export détaillé. Les fichiers sont générés localement sans dépendance externe. Les références d’huile `TEXACO ATF`, `TEXACO-004`, `TEXACO-02`, `TEXACO-03`, `TEXACO-04`, `TEXACO-1`, `TEXACO-10`, `TEXACO-20`, `TEXACO-DOT`, `TEXACO-DOT4`, `SHE000B`, `SHE00A`, `SHE00ATF`, `SHE010`, `SHE0600` et `SHE10` sont exclues des indicateurs de quantité, références, couverture, stock mort et rotation, mais restent incluses dans la valeur du stock. La répartition ABC/D reste masquée tant que ses seuils ne sont pas définis.

Le bloc « Lubrifiants et batteries — quantités par site » affiche une colonne Désignation, QTY et UNCF_QTY par référence configurée (UNCF_QTY en rouge, sans libellé d’unité) et propose un export Excel des valeurs par site : TEXACO ATF, TEXACO-02/-03/-04/-1/-10/-20 et les batteries 147789-L, 3703010-L, 7905160, 7905166-L, 7905178-L. Il couvre SPDF, SPDFAS, SPDFAG, SPDFTG, SPDFMK et SPDFLI.

## Lancer en local
```bash
node server.mjs          # Node >= 22, http://localhost:3000
npm test
```

## Variables d'environnement
Configurer les variables dans l’environnement du backend. Sans `AI_API_KEY`, `AI_MODEL`, `APP_ORIGINS` et un token (ou `CHAT_PUBLIC_ACCESS=true`), le chat répond `not_configured`; le reste du dashboard marche.

### Enregistrement des références PO dans Google Sheets
Pour enregistrer une seule fois les références `DFSPLPO-...` détectées par OCR dans la colonne D (`N° PO`), déployer `google-apps-script/Code.gs` comme application Web Apps Script. Le script associe la facture en colonne B au lien Drive en colonne H et écrit en colonne D. Dans les propriétés du script, définir `PO_SHEET_ID`, `PO_SHEET_GID` (par défaut `0`) et `PO_SYNC_TOKEN` (secret aléatoire d’au moins 32 caractères). Déployer l’application pour qu’elle s’exécute en tant que propriétaire du Sheet et choisir l’accès « Anyone »; le secret partagé autorise les écritures.

Configurer ensuite le backend avec `PO_SHEET_WEBHOOK_URL` (URL HTTPS `/macros/s/.../exec`), `PO_SHEET_WEBHOOK_TOKEN` (le même secret que `PO_SYNC_TOKEN`) et `PO_SHEET_WRITE_PASSWORD` (le mot de passe utilisé pour déverrouiller la section PO). Le mot de passe sert à créer une session d’écriture temporaire; les secrets restent côté serveur. Quand le write-back est configuré, l’OCR écrit la valeur dans la colonne D; les synchronisations suivantes lisent cette valeur du Sheet et ne relisent pas le PDF. Sans cette configuration ou sans session autorisée, l’OCR ne démarre pas afin d’éviter des lectures coûteuses non enregistrées.

Les horodatages de synchronisation des PO et du catalogue affichent la dernière modification détectée des données, et ne changent pas lors d’une actualisation sans changement.

## Déploiement
- **Docker / Coolify / Render** : `docker build -t dongfeng . && docker run -p 3000:3000 --env-file .env dongfeng` (healthcheck `/health`).
- **GitHub Pages** (statique, sans chat ni lecture OCR des PDF PO) : workflow `.github/workflows/pages.yml` publie `public/`. Pour activer le chat, déployer le backend ailleurs et mettre son URL dans `<meta name="df-chat-api" content="...">` de `index.html`, puis ajouter l'URL Pages dans `APP_ORIGINS`. L'OCR des références PO et leur enregistrement dans Google Sheets nécessitent le backend `server.mjs` sur la même origine.
