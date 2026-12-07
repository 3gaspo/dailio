# Dailio

Dailio suit des habitudes quotidiennes et hebdomadaires, ainsi que des tâches ponctuelles. Il permet de consulter et de modifier les périodes passées, de gérer les absences et de suivre la progression.

Le nom affiché dans l’application, les favoris et les métadonnées d’installation web est **Dailio** ; le nom technique npm est `dailio`. Le manifeste est dans `public/manifest.json`, l’icône de l’application dans `public/dailio.svg` et le logo des paramètres dans `public/gaspo_logo.svg`.

Les icônes utilisent un canevas de 512 × 512, un fond noir opaque et des formes gris-blanc `#D9D9D9`. Les PNG `public/dailio-192.png` et `dailio-512.png` sont les exports standard ; `dailio-maskable-512.png` (Android) et `dailio-apple-touch-icon.png` (Apple, 180 × 180) appliquent la même marge de 10 % par côté, avec un symbole à 80 % de sa taille d’origine. Ils dérivent du SVG et sont référencés par le manifeste et les métadonnées Apple. Après modification du SVG, régénérer ces exports.

## Fonctionnalités

- Habitudes quotidiennes ou hebdomadaires, tâches ponctuelles et anti-tâches à éviter.
- Catégories colorées, filtre par catégorie, groupes et réorganisation des habitudes.
- De 1 à 10 sous-étapes par habitude, au quotidien comme à la semaine. Pour un objectif de cinq verres d’eau, par exemple, régler cinq sous-étapes et cocher une case par verre. Après la première validation d’une habitude hebdomadaire ordinaire sans sous-étapes, `+1` permet de compter les réalisations supplémentaires.
- Calendrier mensuel des journées et vue annuelle des semaines, avec édition des périodes et gestion des absences.
- Objectifs quotidiens et hebdomadaires, ratios de complétion et statistiques.
- Export CSV des compteurs quotidiens et hebdomadaires depuis le début de l’année courante.
- Thèmes clair et sombre persistants, connexion locale ou Firebase.

## Écrans

| URL | Écran |
| --- | --- |
| `/today` | Today : habitudes courantes et ajout |
| `/calendar` | Calendar : journées et semaines |
| `/statistics` | Statistics |
| `/settings` | Settings : objectifs, catégories, thème, compte et export |

Dans Settings, ouvrez le volet `Categories`, fermé par défaut, pour afficher et gérer les catégories d’habitudes.

La racine `/` redirige vers l’accueil. La connexion s’affiche lorsqu’aucune session n’est active. Les écrans secondaires sont chargés à la demande.

Un tutoriel présente le but de l’app, puis les fonctions principales de ses quatre onglets avec leurs icônes. Il s’ouvre à la première visite de l’accueil après connexion et sa fermeture est mémorisée pour ce compte dans le navigateur. La section Help de Settings regroupe `View tutorial` et `Detailed functionalities`, qui ouvre un guide des parcours et des calculs de l’app.

Dans le calendrier mensuel, chaque case donne la date complète et, selon la journée, la progression ou l’absence dans son libellé accessible. Le dialogue affiche la date abrégée sur une ligne, par exemple `26 Nov 2026`. Les noms longs d’habitudes et de tâches occupent au plus deux lignes. Le nom complet reste accessible et disponible dans le formulaire d’édition.

### Habitudes de démarrage

`Starter habits` s’ouvre dans Today après le tutoriel automatique de la première connexion suivant l’inscription ou l’entrée en mode invité. Le dialogue en anglais pose trois questions facultatives sur le chien, le sport et l’instrument de musique.

| Fréquence | Suggestions |
| --- | --- |
| Daily | `Drink water` (Hygiene), `Stretch` (Sport), `Do the dishes` (Chores) et `Walk the dog` (Chores) si la réponse est Yes. |
| Weekly | `Clean the house` et `Do the laundry` (Chores), `Read` (Culture), le sport saisi (Sport) et l’instrument sous la forme `Practise guitar` (Culture), selon les réponses. |

Les suggestions sont toutes cochées au départ. `Add habits` enregistre les habitudes encore cochées. `Skip` passe le questionnaire. Une réponse vide ou une réponse comme `NA` ne génère ni sport ni instrument. Les suggestions réutilisent les catégories existantes et sont ajoutées sans catégorie si la catégorie prévue est absente. Une habitude déjà enregistrée sous le même nom et à la même fréquence est écartée des suggestions. Les habitudes ajoutées sont modifiables dans Today. L’ajout ou le passage de l’étape est mémorisé avec les données du compte.

Les questions et la sélection se trouvent dans [StarterHabitsDialog.tsx](src/components/StarterHabitsDialog.tsx), et les suggestions dans [starterHabits.ts](src/utils/starterHabits.ts).

## Stack et organisation

React 19, TypeScript 5.8, Vite 6, Tailwind CSS 4, React Router, Lucide et Firebase Authentication / Firestore, avec Recharts pour les graphiques.

- [src/pages/](src/pages/) : écrans de l’application.
- [src/providers/](src/providers/) : interface commune des fournisseurs et implémentations locales/Firebase.
- [src/components/HabitRow.tsx](src/components/HabitRow.tsx) et [src/components/TaskGroupRow.tsx](src/components/TaskGroupRow.tsx) : habitudes, sous-étapes et groupes.
- [src/utils/habitLogic.ts](src/utils/habitLogic.ts) : complétion, ratios et règles d’absence.
- [src/utils/dateUtils.ts](src/utils/dateUtils.ts) : clés des jours et semaines.
- [tests/history-loading.test.ts](tests/history-loading.test.ts) : règles métier et chargement historique.
- [src/styles/](src/styles/) : imports des styles partagés et styles propres à l’application.

## Installation

Environnement de référence : Node.js 24 et npm. Exécuter les commandes depuis ce dépôt.

```bash
npm ci
npm run dev
```

Le serveur de développement écoute sur le port 3000. Ouvrir `http://localhost:3000`.

## Configuration et données

Sans `VITE_FIREBASE_API_KEY`, Dailio utilise les fournisseurs locaux. Pour une session de développement, la fenêtre de connexion accepte une adresse e-mail ou un nom d’utilisateur. Le fournisseur local ignore le mot de passe saisi. La présence de cette variable active le fournisseur Firebase et nécessite la configuration complète.

Le mode local conserve ses données dans le `localStorage` du navigateur, sans synchronisation entre appareils. Sa session de développement n’est pas une authentification distante. Changer de mode de stockage ne transfère pas automatiquement ces données.

Avec Firebase, `Forgot password?` envoie un lien de réinitialisation à l’adresse saisie. Le formulaire indique qu’une adresse est inconnue si Firebase le signale. Lorsque Firebase protège l’existence des comptes, l’accusé de réception reste générique.

`Continue as guest` ouvre une session de test sans compte. Les données et réglages invités restent dans le `sessionStorage` de l’onglet, sans écriture dans Firestore. Ils sont conservés au rechargement et effacés à la fermeture de l’onglet ou après confirmation avec `End guest session` dans Settings.

Pour utiliser Firebase, copier [.env.example](.env.example) vers `.env.local` et renseigner la configuration de l’application web :

```dotenv
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
```

Activer l’authentification email/mot de passe et Firestore dans le projet Firebase concerné. Ces variables sont lues par Vite au démarrage et lors du build : redémarrer le serveur ou reconstruire après une modification. Conserver les fichiers d’environnement locaux hors Git.

Dans Firebase Console → Authentication → Templates → Password reset, renseigner `Dailio` dans le champ `Sender name`. [Paramètres du modèle Firebase](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config#EmailTemplate)

## Commandes et validation

| Commande | Rôle |
| --- | --- |
| `npm ci` | Installer les versions du lockfile, y compris l’archive UI locale |
| `npm run dev` | Lancer le serveur de développement sur le port 3000 |
| `npm run lint` | Vérifier les types avec `tsc --noEmit` |
| `npm run check:ui` | Vérifier l’archive UI, son empreinte, le lockfile et les réexports |
| `npm run build` | Exécuter `prebuild` puis générer le site statique dans `dist/` |
| `npm run preview` | Prévisualiser le dernier build localement |

`npm test` vérifie les règles de complétion, d’absence et de rappel, ainsi que les lectures de l’historique.

## Périodes et chargement

Une période passée sans données saisies est considérée absente automatiquement ; un choix explicite d’absence ou de présence est prioritaire. Les anti-tâches sont considérées accomplies tant que leur comportement à éviter n’est pas signalé.

L’accueil charge les habitudes courantes avant les rappels `Catch up`. Un contour ambre signale les habitudes à rattraper et les groupes fermés qui en contiennent. Au quotidien, seules les habitudes déjà en place et manquées la veille peuvent être signalées. Une absence déclarée ou automatique coupe le rappel au lendemain. Le rappel hebdomadaire utilise la dernière semaine active. Le repère disparaît une fois l’habitude cochée.

Le calendrier lit d’un coup les périodes visibles du mois, y compris les jours adjacents, ou les semaines de l’année. Il conserve les habitudes chargées lors de la navigation du calendrier et utilise les catégories déjà chargées par l’application.

Les clés hebdomadaires utilisent l’année ISO : le 29 décembre 2025 appartient à `2026-W01`. Les anciennes clés écrites avec une année incorrecte sont conservées ; aucune migration automatique n’est effectuée, car une même clé peut déjà contenir des saisies de deux semaines différentes. Une reprise de ces données nécessite une sauvegarde et une vérification des collisions.

## Chargement et données initiales

Dans Today, la complétion d’un groupe s’affiche après confirmation de l’enregistrement. En cas d’échec, `Retry` reprend la même action à partir de l’état enregistré.

Un échec de lecture affiche un message bref avec la commande `Reload page`, sans présenter une fausse liste vide. Le rechargement relance la lecture des données existantes. Les échecs d'enregistrement conservent leurs messages et parcours de nouvelle tentative dans le formulaire ou l'action concernés.

Les catégories par défaut sont ajoutées à la première connexion. Les suppressions sont conservées dans le stockage choisi, y compris si toutes les catégories sont supprimées. Une reconnexion ou un autre client Firebase ne complète pas automatiquement la liste ; les habitudes et leur historique sont conservés. Seule une réinitialisation complète explicite rétablit les catégories initiales.


L’accueil se réactualise à minuit local et au retour dans l’onglet. Les commandes attendent le chargement des nouvelles périodes avant d’enregistrer ; les journées et semaines précédentes restent distinctes.

## Interface partagée

L’application utilise `@3gaspo/app-ui`, actuellement en version 0.1.23, pour la navigation, les titres, dialogues, formulaires, commandes, retours d’état et formats visibles. Inter et Source Sans 3 sont hébergées avec l’application. Source Sans 3 sert au titre portant le nom de l’app, et Inter au reste de l’interface. Les dates affichées utilisent `en-GB` et les heures le format 24 h ; les formats de stockage et d’export restent propres à l’application.

L’archive est incluse dans [vendor/](vendor/) et référencée par `package.json` et `package-lock.json`. Ce dépôt est installable et déployable seul : aucun accès au dépôt source voisin `app-ui` ni à un registre privé n’est nécessaire. Relancer `npm ci` après un pull qui change les dépendances. La vérification du package partagé s’exécute automatiquement avant le build.

## Déploiement

Le site statique est servi par Firebase Hosting depuis `dist/`. [firebase.json](firebase.json) redirige les routes de l’application vers `index.html` et déclare aussi les règles et index Firestore.

Après avoir authentifié la CLI Firebase et sélectionné le bon projet :

```bash
git pull
npm ci
npm run build
firebase deploy --only hosting
```

Ajouter `--project ID_DU_PROJET` si aucun projet n’est sélectionné. Un `firebase deploy` sans restriction peut aussi publier les règles et index Firestore déclarés. Un retour à une version conservée dans l’historique Firebase Hosting restaure le site, pas les données.

## Corrections du 28 novembre 2026

Les champs du formulaire d’édition d’habitude sont associés à leurs libellés ; les commandes de catégorie, de groupe, de tâche ponctuelle, d’anti-tâche et de sous-étapes ont un nom accessible.

`Uncategorized` est un regroupement virtuel, visible uniquement lorsqu'il contient des entrées. Il n'apparaît pas dans la gestion des catégories/types et ne peut pas y être créé, modifié ou supprimé. Les anciennes références restent conservées.
