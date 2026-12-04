# Alad’2 et le RGPD

Alad’2 est un **prototype de hackathon**. Les 30 patients du dataset `multiplexe/data/Hackathon_Chutes_30_patients.xlsx` sont **fictifs**. Le prototype a quand même été conçu pour respecter la vie privée dès sa conception (*privacy by design*, art. 25 RGPD) : il ne collecte que le strict nécessaire, traite sur l’appareil, cloisonne les données et trace les accès.

## En bref

- **Aucune image ne quitte le boîtier.** La caméra sert seulement à extraire un squelette, dans le navigateur. Le serveur ne reçoit qu’une posture : *allongé*, *assis*, *debout* ou *au sol*.
- **La voix ne part jamais en ligne.** La reconnaissance vocale et la synthèse (voix neuronales Piper, servies par le boîtier lui-même) se font sur l’appareil. Si c’est impossible, le micro reste coupé et on répond avec des boutons.
- **Chaque boîtier ne connaît que sa chambre.** Le dossier médical n’est envoyé qu’aux postes infirmiers.
- **Mode visite : la caméra est coupée** et rien n’est enregistré.
- **Chaque accès au dossier est tracé** (heure, poste, action), sans le contenu.
- **Rien n’est écrit sur disque.** Ni base de données, ni logs, ni service tiers, ni cookie.

## Données traitées

| Donnée | Produite par | Envoyée à | Conservation |
|---|---|---|---|
| Image de la caméra | Boîtier (navigateur) | **Personne** | Analysée image par image, jamais stockée |
| Squelette (33 points) | Boîtier | **Personne** (affiché seulement dans la vignette du boîtier) | Aucune |
| Posture, agitation, position au sol | Boîtier | Serveur → postes infirmiers | Mémoire du serveur, jusqu’à la remise à zéro |
| Voix du patient | Boîtier | **Personne** (transcrite sur l’appareil) | Aucune |
| Transcription de la réponse du patient | Boîtier | Serveur → postes infirmiers | Mémoire (60 dernières répliques, 200 événements de journal) |
| Message vocal de l’infirmière | Poste infirmier | Serveur (relais) → boîtier de la chambre | Lu puis supprimé, jamais stocké |
| Dossier médical, retours des soignants | Dataset Excel, poste infirmier | Postes infirmiers uniquement | Mémoire |
| Registre des accès | Serveur | Postes infirmiers | Mémoire (300 dernières entrées par chambre) |
| Réglages de voix, identifiant du poste | Navigateur | Stockés dans le navigateur (`localStorage`) | Aucune donnée patient |

## Mesures en place

### 1. La vidéo ne sort jamais du boîtier

- La détection se fait avec MediaPipe Pose, dans le navigateur. Le modèle et les fichiers WebAssembly sont servis en local, sans CDN : [detecteur.ts](boitier/src/camera/detecteur.ts), [preparer-boitier.mjs](scripts/preparer-boitier.mjs).
- La vidéo n’est jamais ajoutée à la page. La vignette ne dessine que le squelette : [Capteur.tsx](boitier/src/Capteur.tsx).
- Le serveur ne reçoit que `{ posture, agitation, position }` : [Boitier.tsx](boitier/src/Boitier.tsx), type `MesureBoitier` dans [types.ts](shared/types.ts).
- Dans le produit visé, la webcam est remplacée par un radar 60 GHz, qui ne produit aucune image.

### 2. La voix reste sur l’appareil

La voix d’un patient (« j’ai mal », « je ne me sens pas bien ») est une donnée de santé.

- **Reconnaissance** : Vosk (modèle français, exécuté dans le navigateur du boîtier, fichiers servis par le boîtier). Aucun service de reconnaissance en ligne n’est appelé : ni celui de Chrome, ni un service distant. Le modèle n’est téléchargé qu’une fois, à l’installation. Sans modèle, le micro reste coupé et les boutons de secours prennent le relais : [ecoute.ts](boitier/src/audio/ecoute.ts).
- **Synthèse** : la voix principale est Piper (modèle ONNX exécuté dans le navigateur, fichiers servis par le boîtier, aucun appel réseau) : [piper.ts](boitier/src/audio/piper.ts). En secours, seules les voix du système installées sur l’appareil sont utilisées. Les voix « en ligne » (comme « Google français ») enverraient à un serveur le nom du patient, les conseils tirés de son dossier et les messages de l’infirmière : elles sont exclues. Sans voix locale, le boîtier affiche des sous-titres : [voix.ts](boitier/src/audio/voix.ts).
- Le boîtier affiche l’état réel du micro : « Micro · sur l’appareil » ou « Micro coupé · boutons ».

### 3. Cloisonnement (minimisation)

- Une connexion ne reçoit **rien** tant qu’elle ne s’est pas présentée comme boîtier ou comme poste infirmier : [index.ts](multiplexe/server/index.ts).
- **Le boîtier** reçoit uniquement l’état de sa chambre, ainsi que la civilité, le nom et le sexe du patient, pour l’appeler et accorder les phrases. Il ne reçoit ni dossier, ni notes, ni aucune autre chambre (type `VueBoitier`, méthode `vueBoitier` dans [state.ts](multiplexe/server/state.ts)).
- **Le boîtier n’agit que sur sa propre chambre.** Le serveur ignore le numéro de chambre que le boîtier envoie et utilise celui qu’il a annoncé à la connexion. Les messages du boîtier sont validés (postures et mouvements connus, textes tronqués).
- **Adresse du multiplexe** : une adresse passée dans le lien du boîtier (`?multiplexe=`) n’est retenue qu’après confirmation explicite, pour qu’un lien piégé ne puisse pas brancher le boîtier sur un faux serveur.
- **Seuls les postes infirmiers** reçoivent les dossiers et peuvent agir : « J’y vais », prise en charge, messages, notes, visite, remise à zéro.

### 4. Mode visite

Pendant une visite lancée à la main, la caméra du boîtier est **réellement arrêtée** (le voyant s’éteint). Le serveur ignore toute mesure et toute parole, et le capteur redémarre à la fin de la visite. Les visiteurs ne sont donc ni analysés ni enregistrés.

**Visite automatique** : quand la caméra compte plusieurs personnes dans la chambre, la visite démarre seule. Dans ce cas la caméra **reste allumée** pour savoir quand la chambre se vide. Seul le **nombre de personnes** est transmis : aucune posture, aucun squelette et aucune image ne sont envoyés pendant la visite, et le serveur ignore les mesures. La visite se termine seule quand il ne reste qu’une personne pendant 20 secondes, ou dès que l’infirmière la reprend à la main (la caméra est alors coupée). Le prototype utilise une webcam à la place du radar : le produit final ne prévoit pas de caméra.

### 5. Traçabilité des accès

Chaque chambre a un **registre des accès**, visible dans l’onglet **Accès** du multiplexe. Il enregistre :

- l’ouverture des onglets *Analyse IA*, *Dossier*, *Soignants* et *Nuit* ;
- « J’y vais », la prise en charge, les messages écrits et vocaux, les retours soignants, le mode visite et la remise à zéro.

Chaque entrée contient seulement l’heure, le poste et l’action, **jamais le contenu**. Les consultations répétées sont regroupées par tranche de 2 minutes.

### 6. Pas de persistance, pas de tiers

- L’état vit en mémoire du serveur. Rien n’est écrit sur disque et les logs sont désactivés (`logger: false`).
- Pas de base de données, de cookie, d’outil de statistiques ou de CDN. Les polices sont embarquées (`@fontsource`).
- La remise à zéro (R R) efface tout.

### 7. Transparence et décision humaine

- L’analyse du risque de chute est **explicable** : chaque critère est affiché avec sa source (dossier, soignants ou boîtier), dans [risque.ts](multiplexe/server/risque.ts).
- C’est une **aide à la décision**. L’infirmière décide toujours. Aucune décision n’est prise automatiquement à l’égard du patient (art. 22).

## Limites assumées du prototype

Ces points sont volontairement hors du périmètre d’un POC de hackathon :

- **Pas d’authentification.** Un appareil du réseau local peut se présenter comme poste infirmier, et le nom du poste n’identifie pas un soignant.
- **HTTP non chiffré.** Le serveur écoute sur tout le réseau local et accepte toutes les origines (CORS).
- **Le registre des accès peut être effacé** par la remise à zéro de la démo, et il n’est pas scellé.
- **Aucune durée de conservation n’est paramétrée.** Les données disparaissent à l’arrêt du serveur.

## Pour un déploiement réel

- **Responsable de traitement** : l’établissement, avec son DPO. Le fabricant du boîtier et l’hébergeur sont des sous-traitants (art. 28) ; leur contrat doit le prévoir.
- **Base légale** (art. 6) et **exception pour les données de santé** (art. 9.2.h, prise en charge sanitaire) : à valider avec le DPO.
- **AIPD obligatoire** : données de santé, personnes vulnérables, surveillance continue, technologie innovante.
- **Hébergement certifié HDS** si le serveur est hébergé hors de l’établissement.
- **Information des patients** (art. 13), adaptée aux troubles cognitifs : personne de confiance, représentant légal, affichage en chambre. Prévoir un **droit d’opposition** : boîtier désactivable par chambre.
- **Sécurité** : authentification individuelle des soignants (carte CPS / Pro Santé Connect), chiffrement TLS, habilitations par service, journal des accès non modifiable.
- **Conservation** : le rapport de chute versé au dossier patient suit les règles du dossier médical. Les transcriptions et le journal de nuit doivent avoir une durée courte définie.
- **Registre des activités de traitement** (art. 30).
- **Hors RGPD, à qualifier aussi** : statut de **dispositif médical** (règlement MDR) et obligations de l’**AI Act**.
