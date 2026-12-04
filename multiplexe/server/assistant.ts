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

export const accuseReception = (texte: string) =>
  /mal|douleur|cogn|saign|tête|tete/i.test(texte) && !/pas mal|non/i.test(texte)
    ? 'D’accord, je le dis à l’infirmière.'
    : 'Merci.';

export const jyvais = () => 'L’infirmière a bien reçu votre appel, elle arrive.';
export const priseEnCharge = () => 'L’infirmière est avec vous. Je reste en veille.';

const OUI = /^\s*(oui|ouais|ouai|volontiers|s il vous pla[iî]t|s'il vous pla[iî]t|exactement|voil[aà]|c est [cç]a|c'est [cç]a|bien s[uû]r|d accord|d'accord)\b/i;
const NON = /^\s*(non|rien|non merci|ça va|ca va|je dors|laisse[sz]?[- ]moi)\b/i;
export const estOui = (t: string) => OUI.test(t);
export const estNon = (t: string) => NON.test(t);
