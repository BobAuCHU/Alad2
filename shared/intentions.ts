// Pourquoi le patient veut se lever : détection par mots-clés dans ce qu'il répond au boîtier.
import type { Intention } from './types';

const MOTS: [Intention, string[]][] = [
  ['pas_bien', ['pas bien', 'malaise', 'vertige', 'tête qui tourne', 'tete qui tourne', 'la tête tourne', 'nausée', 'nausee', 'vomir', 'essouffl', 'respire mal', 'oppress']],
  ['douleur', ['mal', 'douleur', 'souffr', 'ça fait mal', 'ca fait mal']],
  ['toilettes', ['toilette', ' wc ', 'w c ', 'pipi', 'uriner', 'mes besoins', 'selle', 'caca', 'vessie', 'faire pipi', 'aller au petit coin']],
  ['boire', ['soif', 'boire', ' eau ', ' d eau', 'verre']],
  ['manger', ['faim', 'manger', 'grignoter', 'repas']],
  ['anxiete', ['peur', 'angoiss', 'inquiet', 'stress', 'anxi', 'où suis', 'ou suis', 'rentrer', 'perdu', 'cauchemar', 'maison']],
  ['marcher', ['marcher', 'dégourdir', 'degourdir', 'promener', 'me lever', 'sortir', 'bouger']],
];

const normaliser = (t: string) =>
  ` ${t
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/[.,!?;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;

export function detecterIntention(texte: string): Intention {
  const t = normaliser(texte);
  for (const [intention, mots] of MOTS) {
    for (const m of mots) {
      // « mal » seul : mot entier (évite « normal », « animal »).
      if (m === 'mal' ? / (mal|j ai mal) /.test(t) : t.includes(m)) return intention;
    }
  }
  return 'autre';
}

export const LIBELLE_INTENTION: Record<Intention, string> = {
  toilettes: 'Aller aux toilettes',
  boire: 'Veut boire',
  manger: 'A faim',
  douleur: 'Douleur',
  pas_bien: 'Ne se sent pas bien',
  anxiete: 'Anxieux',
  marcher: 'Veut marcher',
  autre: 'Autre demande',
};

/** Intentions qui demandent un passage rapide. */
export const INTENTION_PRIORITAIRE: Intention[] = ['pas_bien', 'douleur'];
