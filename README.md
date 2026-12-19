# Cyclocross Analyzer — local first (v0.1)

Analyse de courses de cyclo-cross à partir de fichiers GPX. Tout tourne dans le navigateur : les GPX ne quittent jamais votre machine. Aucune IA à l'exécution : moteur déterministe.

## Lancer
- Sans rien installer : ouvrir `dist/cx-analyzer.html` dans Chrome/Firefox.
- Ou : `node server.js` puis http://localhost:3000 (Node ≥ 18, aucune dépendance).
- `node build.js` régénère `dist/cx-analyzer.html` (fichier unique autonome).

## Flux complet sur une nouvelle course
1. **Circuit** : charger un GPX de référence (un coureur, de préférence propre). Indiquer le fuseau, puis la ligne départ/arrivée : heure locale hh:mm:ss lue sur Strava, ou clic sur la carte. Choisir le tour de référence. Poser les limites de secteurs (heure locale ou clic carte, ou « Suggérer des secteurs »), catégorie roulant/technique, sous-catégorie, nom. Enregistrer (navigateur) et/ou télécharger `circuit.json`.
2. **Course** : choisir le circuit, nommer la course, déposer les GPX (plusieurs d'un coup), saisir nom et groupe (catégorie/départ) de chaque coureur, « Analyser la course ».
3. **Résultats** : synthèse, secteurs, deep dive (carte, courbes d'écart, matrice tour × secteur). Exports `results.json`, `tours.csv`, `secteurs.csv` ; un `results.json` peut être ré-importé.

Un `circuit.json` peut être réutilisé pour toute course sur le même tracé. Exemple : `samples/cx_stains.circuit.json`.

## Départ, tour de départ, fin de course
- La **ligne** (point 0 du circuit) sert à découper les tours ; le **départ** est une position distincte (ex. 187 m après la ligne). Il est détecté dans le GPX (arrêt ≥ 15 s puis démarrage) à l'étape Circuit (bloc 2b) et corrigeable ; sans départ enregistré, il est détecté sur les coureurs de la course.
- **Catégories** (étape Course) : durée en minutes (1-2 : 50, 3-4 : 40, modifiable) et coup de feu (vide = détecté ; saisi = prioritaire). Fin de course = premier passage de ligne après coup de feu + durée.
- Il y a un **tour de départ** seulement si le départ est APRÈS la ligne (distance à couvrir ≥ la moitié d'un tour). Départ juste AVANT la ligne (ex. Stains, ~105 m) : pas de tour de départ, T0 = passage de la ligne. Le coup de feu est détecté aussi quand le compteur était en pause automatique à la grille (trou sans déplacement) et il est recoupé entre coureurs en temps absolu, même si les fichiers ne démarrent pas à la même heure.
- Le **tour de départ** (départ → première ligne) est analysé à part (secteurs entièrement parcourus), exclu des moyennes ; les tours complets vont de ligne à ligne.
- **Classement** : tours (le tour de départ compte), puis temps depuis le coup de feu. Un abandon (fichier arrêté avant l'arrivée) est classé après les arrivants, ses tours complets restent analysés.
- Sans catégorie (anciens appels du moteur) : comportement historique.

## Statuts de qualité
- **analysé** : tout va bien. **à vérifier** : écart latéral > 10 m, trou de signal, etc. **rejeté** : pas de tour complet / circuit différent.
- Secteur « peu fiable » si incertitude estimée / durée > 15 %. L'incertitude (≈ √2·3 m / vitesse) est une **hypothèse**, pas une mesure.

### Fiabilité par secteur et exclusions
Chaque ligne coureur × tour × secteur reçoit `reliability` (**ok / douteux / inutilisable**) et des `reasons` :
- **inutilisable** (exclu par défaut) : trou de signal > 8 s dans le secteur (ou > 3 × l'intervalle médian), saut de position > 25 m/s, ou écart > 25 m au circuit **hors cas systématique**.
- **douteux** (compté, signalé) : trou de 3 à 8 s, écart de 10 à 25 m, secteur très court.
- **Circuit à revoir** : un même secteur à plus de 10 m du circuit dans ≥ 40 % des passages (ou ≥ 60 % des tours d'un coureur) = tracé de référence imprécis, pas mauvais signal : alerte, aucune exclusion automatique.
L'onglet *Secteurs* liste les lignes à examiner (case par ligne pour forcer l'inclusion / l'exclusion, « exclure tous les douteux », « tout remettre par défaut »). Un secteur exclu sort des moyennes, meilleurs temps et comparaisons ; **temps de tour et classement ne changent pas**. Les forçages sont enregistrés dans `results.exclusions` (clé `coureur|tour|secteur`), donc dans `results.json` et la page partageable ; `secteurs.csv` a les colonnes `reliability`, `excluded`, `reasons`.

## Contrats de données
`circuit.json` (`kind: cx-circuit`, `schema_version: 1`) : projection, longueur, tracé de référence à 1 m, ligne, secteurs, hash.
`results.json` (`kind: cx-results`) : version du moteur, empreinte du circuit, coureurs, tours, secteurs, écarts. Heures stockées en UTC, affichées en heure locale.

## Tests
- `npm test` : tests unitaires sur données synthétiques (aucun GPX réel).
- `node test/e2e_start.js` (CX_MM=dossier des 3 GPX Mitry-Mory, CX_CIRCUIT=circuit.json) : départ distinct de la ligne, classement, abandon.
- `node test/e2e.js` (Playwright) et `node scripts/parity.js` (JS vs POC Python) : nécessitent des GPX réels via `CX_FIXTURES=/chemin` ; non fournis (données personnelles).

## Limites connues
- Pas encore de chrono indépendant pour valider la précision (objectif ±2 s non prouvé).
- Un seul circuit/course testé ; les secteurs courts (< 100 m) sont plus bruités.
- Le fond de carte OSM exige internet ; sans lui, le tracé s'affiche seul.

## Développement et publication
- `npm test` (tests unitaires) · `node build.js` (page autonome `dist/cx-analyzer.html`).
- Dépôt Git : les GPX, les résultats de course et les pages partageables sont exclus par `.gitignore` (données personnelles).
- Publication : le workflow `.github/workflows/pages.yml` déploie l'outil sur GitHub Pages (lancement manuel depuis l'onglet Actions, une fois Pages activé : voir `docs/GIT.md`).

### Fichier arrêté avant la ligne

Si un fichier s'arrête à moins de 60 m de la ligne (enregistrement coupé juste avant l'arrivée) alors que le coureur roule encore (≥ 1,5 m/s sur les 15 dernières secondes, passage prévu en moins de 30 s), le dernier passage de ligne est extrapolé à cette vitesse. Le tour est marqué `estimated_end`, signalé dans « Qualité des fichiers », affiché en point creux et exclu des statistiques (le classement le compte).
