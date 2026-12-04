// Évaluation du risque de chute : algorithme clinique de la fiche hackathon,
// enrichi par l'analyse locale des retours des soignants et des événements du boîtier.
import type { Critere, Dossier, EvaluationRisque, EvtMouvement, Facteur, NoteSoignant, RapportChute } from '../../shared/types';

const FRIED_LIBELLE: Record<keyof Dossier['fried'], string> = {
  perteDePoids: 'perte de poids',
  epuisement: 'épuisement',
  activiteFaible: 'activité faible',
  lenteur: 'lenteur',
  faiblesse: 'faiblesse',
};

/** Ce que l'analyse cherche dans les notes des soignants (texte libre). */
const SIGNAUX: { cle: string; motifs: RegExp; libelle: string }[] = [
  { cle: 'peur', motifs: /peur de (tomber|chuter|marcher)|crainte de (tomber|chuter)/i, libelle: 'Peur de tomber' },
  { cle: 'instable', motifs: /instable|instabilit|déséquilibr|desequilibr|vacill|titub/i, libelle: 'Marche instable' },
  { cle: 'chute', motifs: /\b(est tombée?|a chuté|chute)\b/i, libelle: 'Chute signalée' },
  { cle: 'relever', motifs: /(pas|plus) (réussi|reussi|pu|arrivé|arrive) à se relever|n.arrive pas à se relever|incapable de se relever/i, libelle: 'N’arrive pas à se relever' },
  { cle: 'syncope', motifs: /malaise|syncope|perte de connaissance|lipothymie|vertige/i, libelle: 'Malaise / vertige' },
  { cle: 'epuise', motifs: /épuis|epuis|très fatigu|tres fatigu/i, libelle: 'Épuisement' },
  { cle: 'lever', motifs: /levée? seule?|lever nocturne|se lève (seul|la nuit)|debout (seul|la nuit)|retrouvée? debout/i, libelle: 'Se lève seul la nuit' },
  { cle: 'confus', motifs: /confus|désorient|desorient|agitée?\b/i, libelle: 'Confusion la nuit' },
  { cle: 'toilettes', motifs: /toilettes|uriner|pipi|wc/i, libelle: 'Va souvent aux toilettes la nuit' },
];

export interface EntreeRisque {
  dossier: Dossier;
  notes: NoteSoignant[];
  chutesClinique: RapportChute[];
  mouvements: EvtMouvement[];
}

export function evaluerRisque({ dossier: d, notes, chutesClinique, mouvements }: EntreeRisque): EvaluationRisque {
  const texteNotes = notes.map((n) => n.texte).join(' \n ');
  const vu = new Set(SIGNAUX.filter((s) => s.motifs.test(texteNotes)).map((s) => s.cle));
  const signaux = SIGNAUX.filter((s) => vu.has(s.cle)).map((s) => s.libelle);
  const instableBoitier = mouvements.some((m) => m.type === 'instabilite_lever' || m.type === 'rassis_brutal');

  const chutes = d.chutes12mois + chutesClinique.length;
  const friedVrais = (Object.keys(d.fried) as (keyof Dossier['fried'])[]).filter((k) => d.fried[k] || (k === 'epuisement' && vu.has('epuise')));
  const blessure = d.chuteAvecBlessure;
  const relever = d.incapaciteSeRelever || vu.has('relever');
  const syncope = d.chuteInexpliquee || vu.has('syncope');
  const instable = d.instabilite || vu.has('instable') || instableBoitier;
  const peur = d.peurDeTomber || vu.has('peur');
  const marche = (d.tugS ?? 0) > 15 || (d.vitesseMarche !== undefined && d.vitesseMarche < 0.8) || d.mobiliteAlteree;
  const src = (dossier: boolean): Critere['source'] => (dossier ? 'dossier' : 'soignants');

  const criteresHaut: Critere[] = [
    {
      label: 'Chutes répétées (≥ 2 en 12 mois)',
      vrai: chutes >= 2,
      source: chutesClinique.length && d.chutes12mois < 2 ? 'boitier' : 'dossier',
      detail: chutesClinique.length ? `${d.chutesDetail} + ${chutesClinique.length} à la clinique` : d.chutesDetail,
    },
    { label: 'Chute avec blessure', vrai: blessure, source: 'dossier', detail: blessure ? d.chutesDetail : undefined },
    { label: 'Incapacité à se relever', vrai: relever, source: src(d.incapaciteSeRelever) },
    { label: 'Chute inexpliquée / malaise', vrai: syncope, source: src(d.chuteInexpliquee), detail: d.chuteInexpliquee ? `${d.historique} · ${d.situation}`.replace(/ · $/, '') : undefined },
    {
      label: 'Fragilité (≥ 3 critères de Fried)',
      vrai: friedVrais.length >= 3,
      source: 'dossier',
      detail: `${friedVrais.length}/5${friedVrais.length ? ' : ' + friedVrais.map((k) => FRIED_LIBELLE[k]).join(', ') : ''}`,
    },
  ];
  const criteresIntermediaire: Critere[] = [
    { label: '1 chute sans gravité en 12 mois', vrai: chutes === 1 && !blessure, source: 'dossier', detail: d.chutesDetail },
    {
      label: 'Instabilité ou peur de tomber',
      vrai: instable || peur,
      source: d.instabilite || d.peurDeTomber ? 'dossier' : instableBoitier ? 'boitier' : 'soignants',
      detail: [instable && (instableBoitier && !d.instabilite ? 'instabilité vue par le boîtier' : 'instabilité'), peur && 'peur de tomber'].filter(Boolean).join(' + ') || undefined,
    },
    {
      label: 'Trouble de la marche',
      vrai: marche,
      source: 'dossier',
      detail: [d.tugS !== undefined && `TUG ${d.tugS} s`, d.vitesseMarche !== undefined && `vitesse ${d.vitesseMarche} m/s`, d.mobiliteAlteree && d.mobilite].filter(Boolean).join(' · ') || undefined,
    },
  ];

  const haut = criteresHaut.filter((c) => c.vrai);
  let niveau: EvaluationRisque['niveau'];
  let raison: string;
  if (haut.length) {
    niveau = 'haut';
    raison = haut.map((c) => c.label.replace(/ \(.*\)/, '')).join(' · ');
  } else if (criteresIntermediaire[0].vrai || ((instable || peur) && marche)) {
    niveau = 'intermediaire';
    raison = criteresIntermediaire[0].vrai ? '1 chute sans gravité en 12 mois' : `${criteresIntermediaire[1].detail} + trouble de la marche`;
  } else {
    niveau = 'faible';
    raison = 'Aucun critère de chute retrouvé';
  }

  // Médicaments à surveiller
  const RISQUE_MED: Record<string, string> = {
    hypotension: 'tension basse au lever',
    sedation: 'somnolence',
    diuretique: 'levers pour uriner',
    hypoglycemie: 'hypoglycémie',
    anticoagulant: 'saignement si chute',
    parkinson: 'blocages, fluctuations',
    vertiges: 'vertiges',
  };
  const medicaments = d.traitements.filter((t) => t.risques.length).map((t) => ({ nom: t.nom, risque: t.risques.map((r) => RISQUE_MED[r]).join(', ') }));
  const risques = new Set(d.traitements.flatMap((t) => t.risques));

  // Facteurs aggravants
  const ant = d.antecedents.join(' ').toLowerCase();
  const facteurs: Facteur[] = [];
  if (d.age >= 80) facteurs.push({ icone: 'age', texte: `${d.age} ans` });
  if (ant.includes('parkinson')) facteurs.push({ icone: 'onde', texte: 'Parkinson : marche et équilibre fragiles' });
  if (ant.includes('hypotension orthostatique') || risques.has('hypotension') || instableBoitier)
    facteurs.push({ icone: 'tension', texte: 'Tension qui peut chuter au lever' });
  if (risques.has('sedation')) facteurs.push({ icone: 'lune', texte: 'Traitement qui endort' });
  if (risques.has('diuretique') || /incontinence|urin/.test(`${ant} ${d.situation.toLowerCase()}`)) facteurs.push({ icone: 'toilettes', texte: 'Besoins urinaires la nuit' });
  if (/neurocognitif|désorient/.test(`${ant} ${d.situation.toLowerCase()}`)) facteurs.push({ icone: 'cerveau', texte: 'Troubles cognitifs : oublie d’appeler' });
  if (/ostéoporose/.test(ant) || risques.has('anticoagulant')) facteurs.push({ icone: 'bandage', texte: risques.has('anticoagulant') ? 'Anticoagulant : chute plus grave' : 'Ostéoporose : risque de fracture' });
  if (/non/i.test(d.aidant) || /seule?/i.test(d.modeDeVie)) facteurs.push({ icone: 'personne', texte: 'Vit seul, habitué à se lever sans aide' });
  if (vu.has('lever') || /lever/i.test(d.situation)) facteurs.push({ icone: 'debout', texte: 'Se lève seul la nuit' });

  // Recommandations, des plus utiles aux moins utiles
  const reco: string[] = [];
  if (chutesClinique.length) reco.push('Chute cette nuit : examen médical et déclaration d’événement indésirable');
  if (instableBoitier) reco.push('Instabilité au lever vue par le boîtier : mesurer la tension couché puis debout');
  if (niveau === 'haut') reco.push('Lit bas, sonnette et lumière à portée, chaussures fermées');
  if (vu.has('toilettes') || risques.has('diuretique') || /urin|toilettes/i.test(d.situation)) reco.push('Proposer les toilettes au coucher et vers 2 h');
  if (risques.has('hypotension') && !instableBoitier) reco.push('Rester assis 30 s au bord du lit avant de se lever');
  if (d.aidesTechniques.length && !/aide humaine/i.test(d.mobilite)) reco.push(`${d.aidesTechniques.join(', ')} à portée de main`);
  if (/aide humaine/i.test(d.mobilite)) reco.push('Lever uniquement avec un soignant');
  if (ant.includes('parkinson')) reco.push('Respecter les horaires de la lévodopa');
  if (risques.has('sedation')) reco.push('Réévaluer le traitement sédatif avec le médecin');
  if (peur) reco.push('Rassurer, kiné de remise en confiance à la marche');
  if (!reco.length) reco.push('Surveillance standard');

  return { niveau, raison, criteresHaut, criteresIntermediaire, signaux, facteurs, medicaments, recommandations: reco };
}
