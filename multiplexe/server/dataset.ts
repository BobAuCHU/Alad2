// Lecture du dataset Excel de l'hackathon (30 patients fictifs) et « lecture IA » de chaque dossier :
// le texte libre (antécédents, historique, mobilité…) est traduit en critères utilisables par l'algorithme de risque.
import { existsSync, readFileSync } from 'node:fs';
import readXlsxFile from 'read-excel-file/node';
import type { Dossier, LigneDataset, Patient, RisqueMedicament, Traitement } from '../../shared/types';

export const FICHIER_DATASET = process.env.DATASET ?? fichier('Hackathon_Chutes_30_patients.xlsx');
const FICHIER_COMPLEMENTS = fichier('complements.json');

function fichier(nom: string) {
  return new URL(`../data/${nom}`, import.meta.url).pathname.replace(/%20/g, ' ');
}

/** Ce que le dataset ne donne pas (identité fictive, sexe, aménagement de la chambre, notes de la veille). */
interface Complement {
  civilite: 'M.' | 'Mme';
  prenom: string;
  nom: string;
  amenagement?: Patient['amenagement'];
  notes?: { auteur: string; texte: string }[];
}

/** Médicaments du dataset : indication et risque de chute associé. */
const MEDICAMENTS: Record<string, { indication: string; risques: RisqueMedicament[] }> = {
  'lévodopa': { indication: 'maladie de Parkinson', risques: ['parkinson', 'hypotension'] },
  amlodipine: { indication: 'hypertension', risques: ['hypotension'] },
  ramipril: { indication: 'hypertension', risques: ['hypotension'] },
  losartan: { indication: 'hypertension', risques: ['hypotension'] },
  valsartan: { indication: 'hypertension', risques: ['hypotension'] },
  bisoprolol: { indication: 'cœur', risques: ['hypotension'] },
  'furosémide': { indication: 'diurétique', risques: ['diuretique', 'hypotension'] },
  indapamide: { indication: 'diurétique', risques: ['diuretique', 'hypotension'] },
  zopiclone: { indication: 'somnifère', risques: ['sedation'] },
  'lorazépam': { indication: 'anxiolytique', risques: ['sedation'] },
  tramadol: { indication: 'antalgique opioïde', risques: ['sedation', 'vertiges'] },
  'prégabaline': { indication: 'douleur neuropathique', risques: ['sedation', 'vertiges'] },
  'mémantine': { indication: 'troubles cognitifs', risques: ['vertiges'] },
  'donépézil': { indication: 'troubles cognitifs', risques: ['vertiges'] },
  'lévétiracétam': { indication: 'épilepsie', risques: ['sedation'] },
  'insuline glargine': { indication: 'diabète', risques: ['hypoglycemie'] },
  apixaban: { indication: 'anticoagulant', risques: ['anticoagulant'] },
  clopidogrel: { indication: 'antiagrégant', risques: ['anticoagulant'] },
  metformine: { indication: 'diabète', risques: [] },
  'paracétamol': { indication: 'douleur', risques: [] },
};

const liste = (t: string) =>
  t
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean);
const maj = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function traitements(t: string): Traitement[] {
  return liste(t).map((nom) => {
    const m = MEDICAMENTS[nom.toLowerCase()];
    return { nom: maj(nom), indication: m?.indication, risques: m?.risques ?? [] };
  });
}

/** Traduction du texte libre en critères de l'algorithme (règles explicables). */
export function dossierDepuis(l: LigneDataset, sexe: 'H' | 'F'): Dossier {
  const ant = l.antecedents.toLowerCase();
  const hist = l.historique.toLowerCase();
  const tout = `${ant} ${hist} ${l.motif} ${l.situation} ${l.modeDeVie}`.toLowerCase();
  const mob = l.mobilite.toLowerCase();

  const chutes = /aucune chute|sans chute/.test(hist)
    ? 0
    : /deux chutes|2 chutes/.test(hist)
      ? 2
      : /chutes (répétées|lors)/.test(hist)
        ? 3
        : /chute/.test(hist)
          ? 1
          : 0;
  const [vie, ...act] = liste(l.modeDeVie);
  return {
    age: l.age,
    poids: l.poids,
    sexe,
    antecedents: liste(l.antecedents).map(maj),
    traitements: traitements(l.traitements),
    modeDeVie: vie ?? l.modeDeVie,
    activite: maj(act.join(', ') || '—'),
    aidant: l.aidant,
    historique: l.historique,
    mobilite: l.mobilite,
    joursHospit: l.joursHospit,
    situation: l.situation,
    chutes12mois: chutes,
    chutesDetail: l.historique,
    chuteAvecBlessure: chutes > 0 && /fracture/.test(hist) && !/sans fracture/.test(hist),
    incapaciteSeRelever: false,
    chuteInexpliquee: /malaise|syncope/.test(`${hist} ${l.motif.toLowerCase()}`),
    fried: {
      perteDePoids: /dénutrition/.test(tout) || l.poids < 50,
      epuisement: /anémie|insuffisance cardiaque|fragilité|bpco/.test(tout),
      activiteFaible: /activité faible|sédentaire|dépendance|mobilité réduite/.test(tout),
      lenteur: /déambulateur|aide humaine/.test(mob) || /parkinson/.test(ant),
      faiblesse: /fragilité|hémiparésie|faiblesse|dénutrition/.test(tout),
    },
    instabilite: /parkinson|hémiparésie|avc|vertige|neuropathie|hypotension orthostatique|trouble neurocognitif/.test(tout) || /canne|béquille/.test(mob),
    peurDeTomber: false,
    mobiliteAlteree: /déambulateur|aide humaine/.test(mob),
    aidesTechniques: /autonome/.test(mob) ? [] : [l.mobilite],
    particularites: [l.situation],
  };
}

function texte(v: unknown) {
  return v === null || v === undefined ? '' : String(v).trim();
}

export async function lireDataset(): Promise<{ patients: Patient[]; source: string }> {
  const brut = (await readXlsxFile(FICHIER_DATASET)) as unknown;
  // Selon la version de la bibliothèque : tableau de lignes, ou liste de feuilles { sheet, data }.
  const feuilles = brut as { sheet: string; data: unknown[][] }[];
  const lignes: unknown[][] = Array.isArray(feuilles[0]) ? (brut as unknown[][]) : (feuilles.find((f) => /patient/i.test(f.sheet)) ?? feuilles[0]).data;
  const complements: Record<string, Complement> = existsSync(FICHIER_COMPLEMENTS) ? JSON.parse(readFileSync(FICHIER_COMPLEMENTS, 'utf8')) : {};

  const patients: Patient[] = [];
  for (const r of lignes.slice(1)) {
    const id = texte(r[0]);
    if (!/^P\d+/.test(id)) continue;
    const l: LigneDataset = {
      id,
      age: Number(r[1]) || 0,
      poids: Number(r[2]) || 0,
      antecedents: texte(r[3]),
      modeDeVie: texte(r[4]),
      traitements: texte(r[5]),
      aidant: texte(r[6]),
      lit: texte(r[7]),
      secteur: texte(r[8]),
      joursHospit: Number(r[9]) || 0,
      historique: texte(r[10]),
      motif: texte(r[11]),
      mobilite: texte(r[12]),
      situation: texte(r[13]),
    };
    const c = complements[id] ?? { civilite: 'M.', prenom: '', nom: `Patient ${id}` };
    const num = (l.lit.match(/\d+/)?.[0] ?? id.slice(1)).padStart(2, '0').slice(-2);
    patients.push({
      id,
      chambre: num,
      lit: l.lit || `LIT-${num}`,
      secteur: l.secteur || 'Secteur non renseigné',
      civilite: c.civilite,
      prenom: c.prenom,
      nom: c.nom,
      motif: l.motif,
      dossier: dossierDepuis(l, c.civilite === 'Mme' ? 'F' : 'H'),
      source: l,
      amenagement: c.amenagement ?? { toilettes: 'dans la chambre, à droite de la porte', aide: 'à côté du lit' },
    });
  }
  return { patients, source: FICHIER_DATASET.split('/').at(-1) ?? 'dataset.xlsx' };
}

export function notesInitiales(id: string): { auteur: string; texte: string }[] {
  const complements: Record<string, Complement> = existsSync(FICHIER_COMPLEMENTS) ? JSON.parse(readFileSync(FICHIER_COMPLEMENTS, 'utf8')) : {};
  return complements[id]?.notes ?? [];
}
