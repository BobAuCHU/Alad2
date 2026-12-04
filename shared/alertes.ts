// Comment chaque raison d'alerte est montrée : une icône et un mot, partout pareil.
import type { Intention, MouvementAnormal, RaisonAlerte } from './types';

export const RAISON: Record<RaisonAlerte, { icone: string; label: string }> = {
  agite: { icone: 'agite', label: 'Agité' },
  assis: { icone: 'assis', label: 'Tente de se lever' },
  debout: { icone: 'debout', label: 'Debout seul' },
  chute: { icone: 'chute', label: 'Chute' },
  instable: { icone: 'vertige', label: 'Instable au lever' },
  demande: { icone: 'cloche', label: 'Demande' },
};

export const ICONE_INTENTION: Record<Intention, string> = {
  toilettes: 'toilettes',
  boire: 'boire',
  manger: 'manger',
  douleur: 'douleur',
  pas_bien: 'malaise',
  anxiete: 'anxiete',
  marcher: 'marcher',
  autre: 'question',
};

export const MOUVEMENT: Record<MouvementAnormal, { label: string; hypothese: string }> = {
  instabilite_lever: { label: 'Instabilité au lever', hypothese: 'hypotension orthostatique ?' },
  rassis_brutal: { label: 'S’est rassis brutalement après le lever', hypothese: 'malaise / jambes qui lâchent ?' },
  tentatives_multiples: { label: 'Plusieurs tentatives de lever', hypothese: 'faiblesse, Parkinson ?' },
  redressement_rapide: { label: 'Redressement brusque dans le lit', hypothese: 'risque de vertige au lever' },
};
