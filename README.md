# Alad’2 – prévention des chutes à la clinique

Démo hackathon IA en santé. **Deux applications séparées** qui se parlent par le réseau :

- **Le multiplexe** (`multiplexe/`, port **3000**) : l’écran du poste des infirmières. Les 30 chambres du dataset, leurs alertes avec la **raison en icône**, des notifications, « J’y vais », parler au patient, et pour chaque chambre : **analyse IA du risque de chute**, dossier, retours soignants, journal de la nuit. C’est aussi le serveur : il décide des alertes et de ce que dit le boîtier.
- **Le boîtier Alad’2 simulé sur PC** (`boitier/`, port **3001**) : lumière, haut-parleur (voix neuronales Piper), micro, caméra (squelette seulement). Il peut tourner sur un autre ordinateur : il se connecte au multiplexe par son adresse.

La caméra ne sert qu’à extraire le **squelette** (MediaPipe Pose, dans le navigateur) : aucune image n’est affichée, enregistrée ni envoyée. Tout tourne en local, y compris la synthèse et la reconnaissance vocales.

**RGPD** : chaque boîtier ne reçoit que sa chambre (jamais le dossier), le mode visite coupe la caméra, et chaque accès au dossier est tracé dans l’onglet **Accès** du multiplexe. Détails et limites du prototype : [RGPD.md](RGPD.md).

## Lancer

```bash
npm install
npm start
```

`npm install` télécharge aussi une fois les 4 voix françaises Piper (≈ 270 Mo, dans `boitier/public/voix`) et le modèle de reconnaissance vocale française Vosk (≈ 42 Mo, dans `boitier/public/vosk`). Pour les retélécharger : `npm run voix`.

Ouvrir dans **Chrome** :

| Application | Adresse | Où |
|---|---|---|
| Multiplexe | http://localhost:3000/ | grand écran / projecteur, `F` plein écran |
| Boîtier | http://localhost:3001/ | une autre fenêtre, ou un autre PC |

Sur le boîtier, cliquer **« Activer le boîtier »** et **autoriser la caméra et le micro**. Sur le multiplexe, cliquer une fois pour activer le son.

**Boîtier sur un autre ordinateur** : sur ce PC, `npm install && npm run boitier`, puis ouvrir `http://localhost:3001/?multiplexe=http://<ip du multiplexe>:3000` et confirmer l’adresse (elle est alors retenue ; elle se change aussi dans les réglages `V`). Chambre surveillée : `?chambre=17` ou les réglages.

Lancer une seule application : `npm run multiplexe` ou `npm run boitier`. Développement : `npm run dev` (multiplexe sur http://localhost:5173, boîtier sur http://localhost:5174).

## Le dataset

Les patients viennent du fichier Excel fourni : `multiplexe/data/Hackathon_Chutes_30_patients.xlsx` (feuille « Patients fictifs », 30 lignes). Autre fichier : `DATASET=/chemin/fichier.xlsx npm start`.

- Chaque ligne est **lue par l’IA locale** : le texte libre (antécédents, historique de chutes, mobilité, traitements…) est traduit en critères de l’algorithme (`multiplexe/server/dataset.ts`, règles explicables).
- Le dataset ne contient pas de nom : `multiplexe/data/complements.json` donne une identité fictive et l’aménagement de la chambre (P001 = M. Henri Morel, chambre 01).
- Onglet **Dossier** : les champs bruts du dataset, et un bouton **Jouer** qui rejoue la « situation simulée » de la ligne (ex. chambre 14 « Vertiges au premier lever », chambre 06 « Besoin urgent d’uriner »). Même chose depuis le boîtier : touche `J`.

## Installer la scène

1. Le « patient » (un coéquipier) est **allongé sur deux chaises** ou un lit, la caméra du PC boîtier le voit **en entier** (2–3 m).
2. Vérifier la vignette du capteur (en haut à droite du boîtier) : *Allongé* → *Assis* → *Debout* → *Au sol*. Sous la vignette, « Transmis au multiplexe : … » confirme que le multiplexe a reçu la posture (le boîtier la renvoie toutes les 3 s). Sur le multiplexe, l’onglet *En direct* affiche « capteur : … ».
3. `R` `R` sur le multiplexe pour remettre à zéro. Le boîtier se met en surveillance dès qu’il voit le patient **couché**. « Couché » ou « au sol » se juge par rapport à la hauteur du lit mémorisée, pas à la place dans l’image : une chute est repérée quand les hanches descendent d’un coup, même depuis le lit.

## Scénario (M. Henri Morel, 84 ans, Parkinson, chambre 01)

**Début commun**
1. Le patient bouge comme s’il se réveillait → tuile 01 **jaune** (icône agité) ; Alad’2 lui demande ce qu’il veut.
2. Il s’assoit → **orange**, icône fauteuil « Tente de se lever ».

**Scénario 1 – patient coopératif**
3. Il répond *« Je dois aller aux toilettes »* → notification bleue avec l’**icône toilettes**, la tuile affiche fauteuil + toilettes.
4. L’infirmière clique **J’y vais** (`Espace`) une seule fois : « Infirmière en route » **reste acquis** même si une nouvelle alerte arrive (la nouvelle raison s’affiche avec « situation aggravée »). L’alerte se **lève toute seule** quand une deuxième personne entre dans la chambre (plus de bouton « Pris en charge »).

**Scénario 2 – patient impatient**
3. Il se lève → **rouge** « Debout seul », la lumière s’allume, Alad’2 donne des conseils tirés du dossier.
4. S’il vacille dans les secondes qui suivent → **« Instable au lever · hypotension orthostatique ? »** (voir plus bas), Alad’2 lui dit de se rasseoir.
5. Il tombe → **CHUTE** clignotante ; Alad’2 le fait patienter avec des questions utiles. À la prise en charge, la chute est ajoutée au dossier.

**Pour le jury**
- Onglet **Analyse IA** : le niveau (Faible / Intermédiaire / Haut) et **pourquoi** en une phrase, les critères remplis avec leur source (dossier, soignants, boîtier), les mouvements anormaux, les facteurs aggravants en icônes, et **4 actions à faire**. L’algorithme complet est replié en bas.
- Onglet **Soignants** : ajouter *« Malaise en se levant ce matin »* → le risque monte en direct.
- Filtres au-dessus des chambres : En alerte, Risque haut, Aile gauche / droite.
- Bouton **Visite** d’une chambre : la caméra du boîtier s’arrête et les alertes sont suspendues. Onglet **Accès** : qui a consulté ou agi sur la chambre, et quand (sans le contenu).

## Voix

Réglages du boîtier (`V`) :
- **Voix neuronales Piper** (locales, sans Internet) : Camille, Jessica (femmes), Tom, Pierre, Gilles (hommes). Une voix pour Alad’2, une autre pour les messages de l’infirmière. Débit réglable, boutons d’essai.
- **Voix du système** : en secours (utilisée automatiquement si les voix Piper ne se chargent pas). Seules les voix installées sur l’ordinateur sont utilisées, jamais les voix en ligne ; sinon, sous-titres seulement.

**Reconnaissance vocale (micro)** : moteur **Vosk** (Kaldi compilé en WebAssembly) avec le modèle français `vosk-model-small-fr-0.22`, exécuté dans le navigateur du boîtier. Le modèle (≈ 42 Mo) est téléchargé une fois à l’installation dans `boitier/public/vosk`, puis servi par le boîtier lui-même : aucun service en ligne, la voix ne quitte jamais l’ordinateur. Si le modèle est absent ou si le micro est refusé, le boîtier affiche « Micro coupé · boutons » : on répond avec les boutons de secours. Pour le relancer : `npm run voix`.

## Analyse corporelle étendue : mouvements anormaux

Le boîtier analyse le squelette autour du lever (`boitier/src/camera/detecteur.ts`, constante `REGLAGES`) :

| Mouvement | Règle | Hypothèse affichée |
|---|---|---|
| Instabilité au lever | balancement des épaules > 35 % du tronc, ou tronc qui oscille, dans les 6 s après s’être levé | hypotension orthostatique ? |
| Rassis brutalement | se rassoit moins de 4 s après s’être levé | malaise / jambes qui lâchent ? |
| Tentatives multiples | 3 tentatives (s’asseoir, se lever) en moins d’une minute | faiblesse, Parkinson ? |
| Redressement brusque | de « à plat » à assis en moins d’1 s | risque de vertige au lever |

Chaque mouvement est envoyé au multiplexe, apparaît dans l’analyse IA et la nuit, peut relever le risque (instabilité) et ajoute la recommandation « mesurer la tension couché puis debout ».

## Commandes de secours (si la caméra ou le micro se trompent)

Boîtier, en bas de l’écran ou au clavier :
- Capteur : `R` couché · `A` agité · `S` assis · `L` debout · `H` instable au lever · `C` chute · `J` situation du dataset · `D` pause caméra
- Réponses : `1` toilettes · `2` soif · `3` douleur · `4` pas bien · `5` angoisse · `O` oui · `N` non · `M` micro
- `V` : réglages (voix, chambre, adresse du multiplexe)

Multiplexe : `Espace` J’y vais (alerte la plus urgente) · `←` `→` chambre précédente / suivante · `M` son · `F` plein écran · `R` `R` remise à zéro.

## Fichiers

```
multiplexe/  server/ index.ts (Fastify + socket.io) · state.ts (chambres, alertes, dialogue) · dataset.ts (lecture Excel)
                     risque.ts (algorithme de risque) · assistant.ts (ce que dit Alad’2)
             src/    Multiplexe.tsx (écran des infirmières) · sons.ts
             data/   Hackathon_Chutes_30_patients.xlsx · complements.json
boitier/     serveur.ts (sert le boîtier, port 3001) · src/ Boitier.tsx · camera/detecteur.ts · audio/ (piper.ts, voix.ts, ecoute.ts)
shared/      types.ts · intentions.ts · alertes.ts (icône et libellé de chaque raison d’alerte)
ui/          Icone.tsx · Logo.tsx · base.css
scripts/     preparer-boitier.mjs (copie les moteurs wasm, télécharge les voix)
```
