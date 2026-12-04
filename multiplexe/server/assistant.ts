// Ce que dit Alad'2 : phrases construites à partir du dossier du patient.
import type { Intention, Patient } from '../../shared/types';

export const appel = (p: Patient) => `${p.civilite === 'M.' ? 'Monsieur' : 'Madame'} ${p.nom}`;
const accord = (p: Patient, m: string, f: string) => (p.dossier.sexe === 'F' ? f : m);

/** Question posée au réveil : « Quelles sont vos intentions ? », avec une suggestion tirée du dossier. */
export function question(p: Patient, suggestion?: Intention): string {
  const sugg =
    suggestion === 'toilettes'
      ? ' Vous avez peut-être besoin d’aller aux toilettes ?'
      : suggestion === 'boire'
        ? ' Vous avez peut-être soif ?'
        : '';
  return `${appel(p)}, c’est Alad’2. Quelles sont vos intentions ?${sugg}`;
}

export const relance = () => 'Je n’ai pas bien entendu. Que souhaitez-vous faire ?';

const REPONSES: Record<Intention, string> = {
  toilettes: 'D’accord, vous devez aller aux toilettes. J’ai prévenu l’infirmière.',
  boire: 'D’accord, vous avez soif. J’ai prévenu l’infirmière, elle vous apporte à boire.',
  manger: 'D’accord, vous avez faim. J’ai prévenu l’infirmière.',
  douleur: 'Vous avez mal. J’ai prévenu l’infirmière, elle vient en priorité.',
  pas_bien: 'Vous ne vous sentez pas bien. J’ai prévenu l’infirmière, elle vient tout de suite.',
  anxiete: 'Je comprends. Vous êtes à la clinique Pasteur, vous êtes en sécurité. J’ai prévenu l’infirmière, elle vient vous voir.',
  marcher: 'Vous voulez marcher. Il fait nuit : l’infirmière va venir vous accompagner.',
  autre: 'D’accord, j’ai transmis votre demande à l’infirmière.',
};

/** Réponse à l'intention + consigne d'attente (texte de la fiche). */
export function reponseIntention(p: Patient, i: Intention): string {
  const attente =
    i === 'pas_bien'
      ? `Restez ${accord(p, 'allongé', 'allongée')}, ne vous levez pas.`
      : `En attendant, veuillez vous redresser et vous mettre confortablement, ${accord(p, 'prêt', 'prête')} pour l’infirmière.`;
  return `${REPONSES[i]} ${attente}`;
}

export const rappelAttente = (p: Patient) =>
  `L’infirmière a été prévenue, elle arrive. Restez bien ${accord(p, 'assis', 'assise')}.`;

export const nonMerci = (p: Patient) =>
  `D’accord. Restez ${accord(p, 'allongé', 'allongée')}, je veille sur vous. Appelez-moi si vous avez besoin.`;

/** Debout seul : conseils pour se déplacer en sécurité selon le dossier et l'aménagement de la chambre. */
export function conseilsDebout(p: Patient, intention?: Intention): string[] {
  const d = p.dossier;
  const ant = d.antecedents.join(' ').toLowerCase();
  const risques = new Set(d.traitements.flatMap((t) => t.risques));
  const a = p.amenagement ?? {};
  const phrases: string[] = [`${appel(p)}, vous êtes debout. J’ai allumé la lumière.`];
  if (risques.has('hypotension') || ant.includes('hypotension'))
    phrases.push('Restez immobile quelques secondes, le temps que la tête ne tourne pas.');
  if (/aide humaine/i.test(d.mobilite)) {
    phrases.push(`Ne marchez pas ${accord(p, 'seul', 'seule')} : rasseyez-vous au bord du lit, l’infirmière va vous aider.`);
  } else {
    const aide = d.aidesTechniques[0];
    if (aide && /déambulateur/i.test(aide)) phrases.push(`Votre déambulateur est ${a.aide ?? 'à côté du lit'} : prenez-le à deux mains.`);
    else if (aide && /canne|béquille/i.test(aide)) phrases.push(`Prenez votre ${aide.toLowerCase().replace(/s$/, '')}, elle est ${a.aide ?? 'à côté du lit'}.`);
    if (ant.includes('parkinson')) phrases.push('Faites de grands pas, tranquillement, et tournez en plusieurs petits pas.');
    if (intention === 'toilettes' && a.toilettes) phrases.push(`Les toilettes sont ${a.toilettes}.`);
  }
  phrases.push('L’infirmière arrive.');
  return phrases;
}

/** Instabilité au lever (hypotension orthostatique ?) : faire rasseoir tout de suite. */
export const instable = (p: Patient) =>
  `${appel(p)}, vous semblez avoir un vertige. Rasseyez-vous doucement au bord du lit, tout de suite. Respirez calmement, l’infirmière arrive.`;

export const rassisBrutal = (p: Patient) =>
  `Restez ${accord(p, 'assis', 'assise')}, ${appel(p)}. Respirez calmement et ne vous relevez pas ${accord(p, 'seul', 'seule')}. J’ai prévenu l’infirmière.`;

export const redressementRapide = (p: Patient) =>
  `Doucement, ${appel(p)}. Restez un moment ${accord(p, 'assis', 'assise')} avant de vous lever, la tête peut tourner.`;

export const rassis = (p: Patient) => `Très bien, restez ${accord(p, 'assis', 'assise')}. L’infirmière arrive.`;

export const chute = (p: Patient) =>
  `${appel(p)}, ne bougez pas. Restez au sol, ne vous relevez pas ${accord(p, 'seul', 'seule')}. L’infirmière arrive.`;

/** Conversation pendant que le patient attend au sol : questions utiles à l'infirmière. */
export const QUESTIONS_CHUTE = [
  'Avez-vous mal quelque part ?',
  'Vous êtes-vous cogné la tête ?',
  'Pouvez-vous bouger les bras et les jambes ?',
];

export const rassurer = (p: Patient, i: number) =>
  [
    'Je reste avec vous. L’infirmière arrive.',
    'Respirez calmement. Ne cherchez pas à vous relever.',
    `Vous avez bien fait de ne pas bouger, ${appel(p)}. L’infirmière est en route.`,
  ][i % 3];

/** Zones du corps reconnues dans une réponse au sol (pour dire où le patient a mal). */
const ZONES: [RegExp, string][] = [
  [/hanche/, 'à la hanche'],
  [/genou/, 'au genou'],
  [/poignet/, 'au poignet'],
  [/épaule|epaule/, 'à l’épaule'],
  [/cheville|pied/, 'à la cheville'],
  [/jambe|cuisse/, 'à la jambe'],
  [/bras|coude/, 'au bras'],
  [/dos|lombaire|reins/, 'au dos'],
  [/ventre|abdomen/, 'au ventre'],
  [/côte|cote|thorax/, 'au côté'],
  [/tête|tete|crâne|crane/, 'à la tête'],
];
/** Mots qui disent que la réponse est négative (« non », « pas mal », « rien »…). */
const NIE = /\b(non|pas|rien|aucun|aucune|jamais)\b/;
/** Mots qui annoncent une urgence : on le dit tout de suite à l'infirmière. */
const URGENCE = /saign|respir|étouff|etouff|poitrine|cœur|coeur|vomi/;

/**
 * Réponse d'Alad'2 quand le patient parle au sol. Elle dépend de la question que l'on vient de lui poser
 * (étape 0 : douleur, 1 : coup à la tête, 2 : mobilité) et de ce qu'il a répondu. Règles locales, sans service en ligne.
 */
export function reponseChute(p: Patient, texte: string, etape: number): string {
  const t = texte.toLowerCase();
  const allonge = accord(p, 'allongé', 'allongée');
  const seul = accord(p, 'seul', 'seule');
  if (URGENCE.test(t)) return `Je préviens l’infirmière tout de suite. Restez ${allonge}, ne bougez pas.`;
  if (etape === 0) {
    const zone = ZONES.find(([re]) => re.test(t));
    if (zone && !/^\s*(non|pas)\b/.test(t)) return `Vous avez mal ${zone[1]}. Ne bougez surtout pas, l’infirmière arrive.`;
    if (NIE.test(t) || /n ai pas mal|n’ai pas mal|ça va|ca va/.test(t)) return 'Très bien, pas de douleur signalée. Ne bougez pas, l’infirmière arrive.';
    if (/mal|douleur|fait mal|oui/.test(t)) return 'Je note la douleur. Ne bougez surtout pas, l’infirmière arrive.';
    return 'Je vous ai bien entendu. Ne bougez pas, l’infirmière arrive.';
  }
  if (etape === 1) {
    if (/\b(oui|ouais|cogn|choc|frapp|tomb)\b|tête|tete/.test(t) && !NIE.test(t))
      return `Je note le coup à la tête. Restez immobile et ne bougez pas la tête. Dites-moi si vous avez des nausées ou une vue trouble. L’infirmière arrive.`;
    if (NIE.test(t)) return 'Bien, pas de choc à la tête. Restez calme, l’infirmière arrive.';
    return 'D’accord. Restez immobile, l’infirmière arrive.';
  }
  if (etape === 2) {
    if (/ne peux pas|peux pas|impossible|pas bouger|\bnon\b/.test(t)) return `D’accord, ne forcez pas. Restez ${allonge}, je préviens l’infirmière, elle arrive tout de suite.`;
    if (/\b(oui|peux|bouge|bien|ça va|ca va)\b/.test(t)) return `Très bien. Ne vous relevez pas ${seul}, attendez l’infirmière.`;
    return 'Je note. Ne bougez pas, l’infirmière arrive.';
  }
  return 'Je vous entends, je reste avec vous. L’infirmière arrive.';
}

export const jyvais = () => 'L’infirmière a bien reçu votre appel, elle arrive.';
export const priseEnCharge = () => 'L’infirmière est avec vous. Je reste en veille.';

const OUI = /^\s*(oui|ouais|ouai|volontiers|s il vous pla[iî]t|s'il vous pla[iî]t|exactement|voil[aà]|c est [cç]a|c'est [cç]a|bien s[uû]r|d accord|d'accord)\b/i;
const NON = /^\s*(non|rien|non merci|ça va|ca va|je dors|laisse[sz]?[- ]moi)\b/i;
export const estOui = (t: string) => OUI.test(t);
export const estNon = (t: string) => NON.test(t);
