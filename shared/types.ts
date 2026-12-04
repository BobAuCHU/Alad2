// Types partagés entre le multiplexe (serveur + écran) et le boîtier.

export type NiveauRisque = 'faible' | 'intermediaire' | 'haut';

/** Couleur d'alerte du multiplexe : jaune = agité sans raison, orange = tentative de bouger, rouge = debout ou chute. */
export type CouleurAlerte = 'jaune' | 'orange' | 'rouge';

/** Où en est la chambre. */
export type Statut =
  | 'repos' // couché, calme
  | 'agite' // mouvements dans le lit
  | 'assis' // assis au bord du lit
  | 'attente' // a dit ce qu'il veut, attend l'infirmière
  | 'debout' // levé seul
  | 'chute'; // au sol

export type PostureBoitier = 'absent' | 'allongee' | 'assise' | 'debout' | 'au_sol';

export type Intention = 'toilettes' | 'boire' | 'manger' | 'douleur' | 'pas_bien' | 'anxiete' | 'marcher' | 'autre';

/** Mouvements anormaux repérés par l'analyse corporelle du boîtier. */
export type MouvementAnormal =
  | 'instabilite_lever' // balancement / déséquilibre juste après le lever (hypotension orthostatique ?)
  | 'rassis_brutal' // se rassoit lourdement quelques secondes après s'être levé
  | 'tentatives_multiples' // plusieurs tentatives de lever en peu de temps
  | 'redressement_rapide'; // passe de couché à assis très vite

/** Raison affichée d'une alerte : ce que le capteur a vu (+ ce que le patient a dit, voir Intention). */
export type RaisonAlerte = 'agite' | 'assis' | 'debout' | 'chute' | 'instable' | 'demande';

/** Classes de médicaments qui augmentent le risque ou la gravité d'une chute. */
export type RisqueMedicament = 'hypotension' | 'sedation' | 'diuretique' | 'hypoglycemie' | 'anticoagulant' | 'parkinson' | 'vertiges';

export interface Traitement {
  nom: string;
  indication?: string;
  risques: RisqueMedicament[];
}

export interface CriteresFried {
  perteDePoids: boolean;
  epuisement: boolean;
  activiteFaible: boolean;
  lenteur: boolean;
  faiblesse: boolean;
}

/** Ligne du dataset Excel, telle qu'elle a été lue. */
export interface LigneDataset {
  id: string;
  age: number;
  poids: number;
  antecedents: string;
  modeDeVie: string;
  traitements: string;
  aidant: string;
  lit: string;
  secteur: string;
  joursHospit: number;
  historique: string;
  motif: string;
  mobilite: string;
  situation: string;
}

export interface Dossier {
  age: number;
  poids: number;
  sexe: 'H' | 'F';
  antecedents: string[];
  traitements: Traitement[];
  modeDeVie: string;
  activite: string;
  aidant: string;
  historique: string;
  mobilite: string;
  joursHospit: number;
  /** Comportement à tester (colonne « Situation simulée »). */
  situation: string;
  // ── Dérivé du texte du dossier par l'IA locale ──
  chutes12mois: number;
  chutesDetail: string;
  chuteAvecBlessure: boolean;
  incapaciteSeRelever: boolean;
  chuteInexpliquee: boolean;
  fried: CriteresFried;
  instabilite: boolean;
  peurDeTomber: boolean;
  tugS?: number;
  vitesseMarche?: number;
  mobiliteAlteree: boolean;
  aidesTechniques: string[];
  particularites: string[];
}

export interface Patient {
  id: string;
  chambre: string;
  lit: string;
  secteur: string;
  civilite: 'M.' | 'Mme';
  prenom: string;
  nom: string;
  motif: string;
  dossier: Dossier;
  source: LigneDataset;
  /** Aménagement de la chambre, utilisé par le boîtier pour guider le patient. */
  amenagement?: { toilettes?: string; aide?: string };
}

export interface NoteSoignant {
  id: number;
  auteur: string;
  texte: string;
  heure: string;
  at: number;
}

export interface Critere {
  label: string;
  vrai: boolean;
  /** D'où vient l'information. */
  source: 'dossier' | 'soignants' | 'boitier';
  detail?: string;
}

export interface Facteur {
  icone: string;
  texte: string;
}

export interface EvaluationRisque {
  niveau: NiveauRisque;
  /** Pourquoi ce niveau, en une phrase simple. */
  raison: string;
  criteresHaut: Critere[];
  criteresIntermediaire: Critere[];
  /** Ce que l'analyse a repéré dans les retours des soignants. */
  signaux: string[];
  facteurs: Facteur[];
  medicaments: { nom: string; risque: string }[];
  recommandations: string[];
}

export interface RapportChute {
  id: number;
  at: number;
  heure: string;
  /** Position au sol estimée par le capteur. */
  position: string;
  /** Posture juste avant la chute. */
  depuis: string;
  intention?: string;
  reponses: string[];
  finAt?: number;
  dureeAuSolS?: number;
  soignantPrevenuS?: number;
  /** Comment la chute a été close : par l'infirmière, ou levée à l'arrivée d'une deuxième personne. */
  cloture?: 'soignant' | 'presence';
}

export interface EvtMouvement {
  id: number;
  at: number;
  heure: string;
  type: MouvementAnormal;
  detail: string;
}

export interface Replique {
  id: number;
  de: 'alad' | 'patient' | 'soignant';
  texte: string;
  heure: string;
}

export interface EvtJournal {
  id: number;
  at: number;
  heure: string;
  type: string;
  texte: string;
  couleur?: CouleurAlerte | 'vert' | 'bleu';
}

/** Registre des accès (traçabilité) : qui a consulté ou agi sur le dossier. Jamais le contenu. */
export interface EvtAcces {
  id: number;
  at: number;
  heure: string;
  poste: string;
  action: string;
}

/** Notification affichée sur le multiplexe (pile en haut à droite). */
export interface Notification {
  id: number;
  at: number;
  chambre: string;
  couleur: CouleurAlerte | 'bleu' | 'vert';
  raison: RaisonAlerte | 'jyvais' | 'message' | 'visite';
  intention?: Intention;
  titre: string;
  detail?: string;
}

export interface Chambre {
  numero: string;
  patientId: string;
  statut: Statut;
  posture: PostureBoitier;
  /** Surveillance active : le patient a été vu couché. */
  arme: boolean;
  alerte?: CouleurAlerte;
  alerteTitre?: string;
  alerteRaison?: RaisonAlerte;
  alerteDepuis?: number;
  /** « J'y vais » cliqué : reste vrai jusqu'à la prise en charge, même si l'alerte s'aggrave. */
  soignantEnRoute: boolean;
  soignantEnRouteAt?: number;
  intention?: Intention;
  intentionTexte?: string;
  question: boolean;
  visite: boolean;
  /** Plusieurs personnes comptées : image masquée sur le boîtier, et l'alerte en cours est levée. */
  visiteAuto?: boolean;
  lumiere: boolean;
  boitier: boolean;
  parle: boolean;
  ecoute: boolean;
  chuteEnCours?: RapportChute;
  dialogue: Replique[];
  journal: EvtJournal[];
  notes: NoteSoignant[];
  chutes: RapportChute[];
  mouvements: EvtMouvement[];
  levers: number;
  agitation: boolean;
  intentionsNuit: { heure: string; intention: Intention }[];
  /** Traçabilité des accès au dossier de cette chambre. */
  acces: EvtAcces[];
  risque: EvaluationRisque;
  analyseBoitier: string[];
}

export interface EtatGlobal {
  serverNow: number;
  etablissement: string;
  service: string;
  dataset: string;
  patients: Patient[];
  chambres: Chambre[];
  notifications: Notification[];
}

/**
 * Ce que reçoit un boîtier : sa chambre uniquement, et du patient seulement ce qu'il faut pour lui parler
 * (minimisation : ni dossier médical, ni notes, ni autres chambres).
 */
export interface VueBoitier {
  serverNow: number;
  chambre: Pick<Chambre, 'numero' | 'statut' | 'alerte' | 'lumiere' | 'visite' | 'visiteAuto' | 'soignantEnRoute' | 'arme'>;
  patient?: Pick<Patient, 'civilite' | 'nom'> & { sexe: Dossier['sexe'] };
  /** Numéros des chambres équipables, pour choisir la sienne (sans aucune donnée patient). */
  chambres: string[];
}

/** Onglets du multiplexe dont la consultation est tracée. */
export const ONGLETS_TRACES = { ia: 'Analyse IA', dossier: 'Dossier médical', soignants: 'Retours soignants', nuit: 'Journal de la nuit' } as const;
export type OngletTrace = keyof typeof ONGLETS_TRACES;

/** Ce que le multiplexe demande au boîtier de dire. */
export interface Parole {
  id: number;
  chambre: string;
  texte: string;
  /** Écouter la réponse du patient une fois la phrase dite. */
  ecouter?: boolean;
  /** Couper ce qui est en cours avant de parler. */
  interrompre?: boolean;
  /** Message de l'infirmière (autre voix). */
  soignant?: boolean;
}

/** Ce que le boîtier envoie quand la posture ou l'agitation change. */
export interface MesureBoitier {
  chambre: string;
  posture: PostureBoitier;
  agitation: boolean;
  /** Position au sol décrite par le capteur. */
  position?: string;
  /** Arrivée au sol après une descente brusque des hanches (chute, même depuis le lit). */
  brusque?: boolean;
}

export interface MouvementBoitier {
  chambre: string;
  type: MouvementAnormal;
  detail: string;
}
