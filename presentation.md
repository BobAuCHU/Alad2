Pitch de Alad'2 pour le hackathon
 
1. Accroche (20 s)
Partir d'un problème concret, sans chiffres inventés :
 
« Chaque nuit, un patient âgé qui veut se lever seul peut chuter avant que quelqu'un arrive. Aujourd'hui, l'équipe soignante ne sait ni pourquoi il bouge, ni à quel point c'est urgent. Alad'2 répond à ces deux questions. »
 
Vérifiez les statistiques de chutes en établissement avant de les citer, et sourcez-les si vous les utilisez.
 
2. Problème et solution (40 s)
Problème : alarmes peu informatives, faux positifs, pas de compréhension du motif du mouvement, et pas de dialogue avec le patient avant l'arrivée du soignant.
Solution : deux briques complémentaires.
Boîtier au chevet : détecte le mouvement, pose des questions sur les intentions, parle au patient, et permet à l'infirmière de lui parler directement.
Multiplexe : vue de toutes les chambres, niveau d'alerte (jaune, orange, rouge), motif, dossier médical et évaluation IA du risque de chute.
 
3. Démo en direct (90 s) : le scénario est votre meilleur argument
Déroulez le scénario de la chambre 01 dans l'ordre. Chaque étape montre une fonctionnalité :
Le patient bouge, le boîtier détecte le mouvement et demande « Quelles sont vos intentions ? ».
Le multiplexe passe la chambre en contour (alerte).
Moment clé : affichez le score de risque calculé. Le patient a 2 chutes en 6 mois, donc le critère « chutes répétées (≥2/12 mois) » est rempli et le résultat est HAUT RISQUE. Montrez aussi les facteurs du dossier : Parkinson, déambulateur, lévodopa, activité faible.
Scénario 1 (patient coopératif) : « Je dois aller aux toilettes » → l'infirmière est prévenue avec le motif → le boîtier demande au patient de se redresser et d'attendre → l'infirmière arrive.
Scénario 2 (patient impatient) : il se lève → alarme rouge avec motif → lumière allumée automatiquement → conseils de déplacement adaptés au dossier → rappel de l'arrivée de l'infirmière → chute → alerte, consignes de rester au sol, horodatage et position ajoutés au dossier, conversation proposée pour le rassurer.
 
Le scénario 2 est le plus impressionnant, car il montre tout le cycle : détection, action, chute, documentation.
 
4. Pourquoi c'est techniquement intéressant (40 s)
IA locale et on-device : reconnaissance et synthèse vocales sur l'appareil, ce qui protège les données de santé.
Architecture en deux parties : le boîtier simule un dispositif réel sur PC, le multiplexe centralise les données.
Explicabilité : les règles de risque sont transparentes (critères SI/SINON), et l'IA ne fait que compléter l'évaluation.
Boucle de retour : les retours des soignants alimentent l'évaluation du risque.
 
5. Impact et suite (30 s)
Moins de chutes et d'alarmes inutiles, donc moins de charge pour le personnel de nuit.
Mode visite pour éviter les faux signalements.
Pistes : intégration au dossier patient informatisé, validation clinique, certification dispositif médical.
 
6. Conclusion et demande (15 s)
Rappelez le problème, le résultat de la démo et ce que vous demandez au jury (feedback, mise en relation avec un établissement, etc.).
 
Répartition du temps (5 minutes)
Partie	Durée
Accroche et problème	1 min
Solution	30 s
Démo	2 min
Technique	40 s
Impact et suite	30 s
Conclusion	15 s
 
Conseils pratiques
Préparez une vidéo de secours de la démo. Le Wi-Fi, la caméra ou le micro peuvent lâcher le jour J.
Répétez à voix haute avec un chronomètre. Visez 4 minutes pour garder de la marge.
Un seul message fort : « Alad'2 transforme une alarme en information et une attente en dialogue. »
Anticipez les questions du jury :
Faux positifs et faux négatifs ? Expliquez le mode visite et le niveau de confiance des alertes.
Données de santé et RGPD ? Mettez en avant le traitement local et la minimisation des données.
Caméra dans une chambre, acceptabilité ? Précisez qu'il s'agit d'un suivi local et de la finalité de sécurité.
Statut de dispositif médical ? Reconnaissez que c'est une étape réglementaire à prévoir, sans affirmer de conformité.
Pourquoi ne pas utiliser les solutions existantes ? Comparez-vous à ce qui se fait aujourd'hui (alarmes de lit, rondes), sans citer de produits que vous n'avez pas évalués.