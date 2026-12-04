# Alad’2 – prévention des chutes à la clinique

Démo hackathon IA en santé. Deux systèmes qui se parlent :

- **Le boîtier Alad’2** (simulé sur un PC) : lumière douce, haut-parleur, micro, caméra. Il voit le patient se réveiller, **lui demande ses intentions**, l’écoute, le conseille, allume la lumière, détecte la **chute** et lui parle en attendant l’infirmière.
- **Le multiplexe** (écran du poste des infirmières) : toutes les chambres, leur statut et leurs alertes, un bouton pour **parler au patient**, et pour chaque chambre un tableau de bord : **analyse IA du risque de chute**, dossier médical, retours des soignants, journal de la nuit, registre des accès.

La caméra ne sert qu’à extraire le **squelette** (MediaPipe Pose, dans le navigateur) : aucune image n’est affichée, enregistrée ni envoyée. La voix est reconnue et synthétisée **sur l’appareil uniquement** : rien ne part vers un service en ligne. Détails : [RGPD.md](RGPD.md).

## Lancer

```bash
npm install
npm start
```

Ouvrir dans **Chrome** :

| Écran | Adresse | Où |
|---|---|---|
| Multiplexe | http://localhost:3000/ | grand écran / projecteur, `F` plein écran |
| Boîtier chambre 01 | http://localhost:3000/boitier | une autre fenêtre (ou un autre PC du réseau : `http://<ip>:3000/boitier`) |

Sur le boîtier, cliquer **« Activer le boîtier »** et **autoriser la caméra et le micro**. Sur le multiplexe, cliquer une fois pour activer le son.

## Installer la scène

1. Le « patient » (un coéquipier) est **allongé sur deux chaises** ou un lit, la caméra du PC boîtier le voit **en entier** (2–3 m).
2. Vérifier la vignette du capteur (en haut à droite du boîtier) : *Allongé* → *Assis* → *Debout* → *Au sol*.
   Vérifier aussi les pastilles du haut : **« Micro · sur l’appareil »** (Chrome récent, pack de langue français). Si elle affiche « Micro coupé · boutons », la reconnaissance locale n’est pas disponible : on répond avec les boutons `1`–`5`, `O`, `N`. Le boîtier ne parle qu’avec une voix **installée sur l’appareil** (macOS : Thomas, Amélie…) ; sans voix française locale, il n’affiche que des sous-titres.
3. `R` `R` sur le multiplexe pour remettre à zéro. Le boîtier se met en surveillance dès qu’il voit le patient **couché**.

## Scénario (patient M. Henri Morel, 84 ans, Parkinson, chambre 01)

**Début commun**
1. Le patient bouge comme s’il se réveillait → la chambre 01 s’allume en **jaune** sur le multiplexe ; Alad’2 : *« Monsieur Morel, c’est Alad’2. Quelles sont vos intentions ? »*
2. Il s’assoit → contour **orange** « Tentative de se lever ».

**Scénario 1 – patient coopératif**
3. Il répond *« Je dois aller aux toilettes »* → le multiplexe affiche **« Aller aux toilettes »** sur la chambre.
4. Alad’2 : *« … En attendant, veuillez vous redresser et vous mettre confortablement, prêt pour l’infirmière. »*
5. L’infirmière clique **J’y vais** (`Espace`), peut **parler au patient** (micro ou message écrit lu par le boîtier), puis **Pris en charge** (`P`) en arrivant.

**Scénario 2 – patient impatient**
3. Il se lève → alarme **rouge** « Debout seul · Aller aux toilettes », la **lumière s’allume**, Alad’2 donne des conseils tirés du dossier et de la chambre (tension, déambulateur au pied du lit, grands pas, toilettes à droite de la porte) et rappelle que l’infirmière arrive.
4. Il tombe → **CHUTE** clignotante ; Alad’2 : *« Ne bougez pas. Restez au sol… »* puis il le fait patienter en posant des questions utiles (*mal quelque part ? cogné la tête ? bouger les jambes ?*).
5. Le multiplexe compte le **temps au sol**, la **position**, les réponses ; à la prise en charge la chute est **ajoutée automatiquement au dossier** et l’analyse IA est mise à jour.

**Bonus pour le jury**
- Onglet **Analyse IA** : l’algorithme de la fiche (haut / intermédiaire / faible) case par case, avec la source de chaque critère (dossier, soignants, boîtier), l’analyse de la nuit et les recommandations.
- Onglet **Soignants** : ajouter un retour d’aide-soignant (ex. chambre 03 : *« Malaise en se levant ce matin »*) → le risque passe de **faible à haut** en direct.
- Bouton **Visite** sur une chambre : plus aucune alerte, et la caméra du boîtier est **coupée** pendant la visite.
- Onglet **Accès** : registre de qui a consulté ou modifié le dossier (heure, poste, action ; jamais le contenu).

## Commandes de secours (si la caméra ou le micro se trompent)

En bas de l’écran du boîtier, ou au clavier :

- Simuler le capteur : `R` couché · `A` agité · `S` assis · `L` debout · `C` chute · `D` pause caméra
- Réponses du patient : `1` toilettes · `2` soif · `3` douleur · `4` pas bien · `5` angoisse · `O` oui · `N` non · `M` ouvrir le micro
- `V` : réglages de la voix (choix parmi les voix françaises du système, débit, hauteur)

Multiplexe : `Espace` J’y vais · `P` pris en charge · `1`–`8` choisir une chambre · `M` son · `F` plein écran · `R` `R` remise à zéro.

## Ce qui est « IA » ici

- **Vision** : MediaPipe Pose (modèle local) → posture allongé / assis / debout / au sol + agitation (`client/src/camera/detecteur.ts`, constante `REGLAGES`).
- **Parole** : synthèse vocale avec les voix installées sur l’appareil uniquement, et reconnaissance vocale de Chrome **sur l’appareil uniquement** (`processLocally`) ; jamais en ligne → sinon boutons de secours.
- **Compréhension** : détection de l’intention (toilettes, boire, manger, douleur, pas bien, angoisse, marcher) dans `shared/intentions.ts`.
- **Risque de chute** : algorithme clinique de la fiche + analyse des retours soignants et des événements du boîtier (`server/risque.ts`), explicable critère par critère.
- **Dialogue** : phrases construites depuis le dossier et l’aménagement de la chambre (`server/assistant.ts`).

## Fichiers

```
server/   index.ts (Fastify + socket.io) · state.ts (chambres, alertes, dialogue, rapports de chute)
          risque.ts (algorithme de risque) · assistant.ts (ce que dit Alad’2)
shared/   types.ts · intentions.ts
client/   pages/Multiplexe.tsx · pages/Boitier.tsx · camera/detecteur.ts · audio/ (voix, écoute, sons)
data/     clinique.json (8 patients, M. Morel en chambre 01, aménagement de sa chambre)
archive/  nocta-v1.tar.gz (version précédente du projet)
```

Développement : `npm run dev` (serveur 3000 + client Vite sur http://localhost:5173) · `npm run typecheck`. Port : `PORT=4000 npm start`.
