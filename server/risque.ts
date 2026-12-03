// Évaluation du risque de chute : algorithme clinique de la fiche hackathon,
// enrichi par l'analyse locale des retours des soignants et des événements du boîtier.
import type { Critere, Dossier, EvaluationRisque, NoteSoignant, RapportChute } from '../shared/types';

const FRIED_LIBELLE: Record<keyof Dossier['fried'], string> = {
  perteDePoids: 'perte de poids',
  epuisement: 'épuisement',
  activiteFaible: 'activité physique faible',
  lenteur: 'lenteur de marche',
  faiblesse: 'faiblesse musculaire',
};

/** Ce que l'analyse cherche dans les notes des soignants (texte libre). */
const SIGNAUX: { cle: string; motifs: RegExp; libelle: string }[] = [
  { cle: 'peur', motifs: /peur de (tomber|chuter)|crainte de (tomber|chuter)|a peur de marcher/i, libelle: 'peur de tomber' },
  { cle: 'instable', motifs: /instable|instabilit|déséquilibr|desequilibr|vacill|titub/i, libelle: 'instabilité à la marche' },
  { cle: 'chute', motifs: /\b(est tombé|est tombée|a chuté|chute)\b/i, libelle: 'chute signalée' },
  { cle: 'relever', motifs: /(pas|plus) (réussi|reussi|pu|arrivé|arrive) à se relever|n'arrive pas à se relever|incapable de se relever/i, libelle: 'incapacité à se relever' },
  { cle: 'syncope', motifs: /malaise|syncope|perte de connaissance|lipothymie/i, libelle: 'malaise / syncope suspectée' },
  { cle: 'epuise', motifs: /épuis|epuis|très fatigu|tres fatigu/i, libelle: 'épuisement' },
  { cle: 'lever', motifs: /levé seul|levée seule|lever nocturne|se lève (seul|la nuit)|debout (seul|la nuit)|retrouvé debout/i, libelle: 'levers seuls la nuit' },
  { cle: 'confus', motifs: /confus|désorient|desorient|agité|agite\b/i, libelle: 'confusion / agitation nocturne' },
  { cle: 'toilettes', motifs: /toilettes|uriner|pipi|wc/i, libelle: 'besoins urinaires fréquents la nuit' },
];

export interface EntreeRisque {
  dossier: Dossier;
  notes: NoteSoignant[];
  chutesClinique: RapportChute[];
  levers: number;
}

export function evaluerRisque({ dossier: d, notes, chutesClinique }: EntreeRisque): EvaluationRisque {
  const texteNotes = notes.map((n) => n.texte).join(' \n ');
  const vu = new Set(SIGNAUX.filter((s) => s.motifs.test(texteNotes)).map((s) => s.cle));
  // Les événements du boîtier ont leur propre synthèse (analyse du boîtier) : ici, seulement les retours soignants.
  const signaux: string[] = SIGNAUX.filter((s) => vu.has(s.cle)).map((s) => s.libelle);

  const chutes = d.chutes12mois + chutesClinique.length;
  const friedVrais = (Object.keys(d.fried) as (keyof Dossier['fried'])[]).filter((k) => d.fried[k] || (k === 'epuisement' && vu.has('epuise')));
  const blessure = d.chuteAvecBlessure;
  const relever = d.incapaciteSeRelever || vu.has('relever');
  const syncope = d.chuteInexpliquee || vu.has('syncope');
  const instable = d.instabilite || vu.has('instable');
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
    { label: 'Chute avec blessure / avis médical / hospitalisation', vrai: blessure, source: 'dossier' },
    { label: 'Incapacité à se relever', vrai: relever, source: src(d.incapaciteSeRelever) },
    { label: 'Chute inexpliquée / syncope suspectée', vrai: syncope, source: src(d.chuteInexpliquee) },
    {
      label: 'Fragilité (≥ 3 critères de Fried)',
      vrai: friedVrais.length >= 3,
      source: 'dossier',
      detail: `${friedVrais.length}/5${friedVrais.length ? ' : ' + friedVrais.map((k) => FRIED_LIBELLE[k]).join(', ') : ''}`,
    },
  ];
  const criteresIntermediaire: Critere[] = [
    { label: '1 chute en 12 mois sans gravité', vrai: chutes === 1 && !blessure, source: 'dossier', detail: d.chutesDetail },
    { label: 'Instabilité ou peur de tomber', vrai: instable || peur, source: src(d.instabilite || d.peurDeTomber), detail: [instable && 'instabilité', peur && 'peur de tomber'].filter(Boolean).join(' + ') || undefined },
    {
      label: 'ET trouble de l’équilibre / de la marche',
      vrai: marche,
      source: 'dossier',
      detail: [d.tugS !== undefined && `TUG ${d.tugS} s`, d.vitesseMarche !== undefined && `vitesse ${d.vitesseMarche} m/s`, d.mobiliteAlteree && 'mobilité très altérée'].filter(Boolean).join(' · ') || undefined,
    },
  ];

  const haut = criteresHaut.filter((c) => c.vrai);
  let niveau: EvaluationRisque['niveau'];
  let raison: string;
  if (haut.length) {
    niveau = 'haut';
    raison = haut.map((c) => (c.detail ? `${c.label.replace(/ \(.*\)/, '')} : ${c.detail}` : c.label)).join(' · ');
  } else if (criteresIntermediaire[0].vrai || ((instable || peur) && marche)) {
    niveau = 'intermediaire';
    raison = criteresIntermediaire[0].vrai ? `1 chute sans gravité en 12 mois` : `${criteresIntermediaire[1].detail} avec trouble de la marche`;
  } else {
    niveau = 'faible';
    raison = 'Aucun critère de chute retrouvé';
  }

  // Facteurs aggravants (dossier)
  const ant = d.antecedents.join(' ').toLowerCase();
  const trt = d.traitements.map((t) => `${t.nom} ${t.indication}`).join(' ').toLowerCase();
  const facteurs: string[] = [];
  if (ant.includes('parkinson')) facteurs.push('Maladie de Parkinson : troubles de la marche, blocages, fluctuations la nuit');
  if (/amlodipine|hta|tamsulosine|furosémide/.test(trt) || ant.includes('hypertension'))
    facteurs.push('Traitement hypotenseur : risque d’hypotension orthostatique au lever');
  if (/zolpidem|benzo|zopiclone|somnif/.test(trt)) facteurs.push('Somnifère : vigilance réduite la nuit');
  if (/furosémide|diurét/.test(trt)) facteurs.push('Diurétique : levers nocturnes pour uriner');
  if (d.particularites.length) facteurs.push(...d.particularites);
  if (d.age >= 80) facteurs.push(`${d.age} ans`);
  if (/seul/i.test(d.modeDeVie)) facteurs.push(`${d.modeDeVie} : habitué à se lever sans aide`);

  // Recommandations
  const reco: string[] = [];
  if (niveau === 'haut') reco.push('Lit en position basse, sonnette et lumière à portée, chaussures fermées antidérapantes');
  if (niveau !== 'faible') reco.push('Boîtier Alad’2 en surveillance nocturne active');
  if (d.aidesTechniques.length) reco.push(`${d.aidesTechniques.join(', ')} à portée de main, du côté de la sortie du lit`);
  if (facteurs.some((f) => f.includes('orthostatique'))) reco.push('Rester assis 30 s au bord du lit avant de se lever ; mesurer la tension couché / debout');
  if (ant.includes('parkinson')) reco.push('Respecter les horaires de la lévodopa ; lever accompagné, grands pas, demi-tours en plusieurs pas');
  if (vu.has('toilettes') || vu.has('lever') || d.particularites.some((p) => /lever/i.test(p)))
    reco.push('Proposer les toilettes avant le coucher et vers 2 h ; urinal ou chaise percée la nuit');
  if (peur) reco.push('Rassurer, kinésithérapie de remise en confiance à la marche');
  if (chutesClinique.length) reco.push('Chute cette nuit : examen médical, recherche de lésion, déclaration d’événement indésirable');
  if (!reco.length) reco.push('Surveillance standard');

  return { niveau, raison, criteresHaut, criteresIntermediaire, signaux, facteurs, recommandations: reco };
}
