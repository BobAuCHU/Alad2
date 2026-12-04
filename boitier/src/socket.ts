import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import type { MesureBoitier, MouvementBoitier, VueBoitier } from '../../shared/types';

// Le boîtier est une application à part : il se connecte au multiplexe par le réseau.
// Adresse, par ordre de priorité : ?multiplexe=http://ip:3000 dans l'URL (retenue sur ce poste),
// l'adresse retenue, celle donnée par le serveur du boîtier (variable MULTIPLEXE), sinon le port 3000 de cette machine.
const CLE = 'alad2:multiplexe';
const defaut = (window as unknown as { __MULTIPLEXE__?: string }).__MULTIPLEXE__;

/** Adresse http(s) valide, réduite à son origine (pas de chemin). */
export function adresseValide(url: string): string | null {
  try {
    const u = new URL(url.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

// Une adresse passée dans l'URL n'est jamais retenue en silence : un lien piégé pourrait sinon
// brancher le boîtier sur un faux multiplexe. On la fait confirmer, puis on la retire de l'URL.
(() => {
  const u = new URL(location.href);
  const demandee = u.searchParams.get('multiplexe');
  if (demandee === null) return;
  const a = adresseValide(demandee);
  if (a && a !== localStorage.getItem(CLE) && confirm(`Connecter ce boîtier au multiplexe ${a} ?\n\nN’acceptez que si cette adresse est celle du poste infirmier de votre service.`)) {
    localStorage.setItem(CLE, a);
  }
  u.searchParams.delete('multiplexe');
  history.replaceState(null, '', u.toString());
})();

export const multiplexe = adresseValide(localStorage.getItem(CLE) ?? '') ?? defaut ?? `${location.protocol}//${location.hostname}:3000`;

/** Changement d'adresse depuis les réglages (action explicite de l'équipe). Vide = adresse par défaut. */
export function changerMultiplexe(url: string): boolean {
  if (!url.trim()) localStorage.removeItem(CLE);
  else {
    const a = adresseValide(url);
    if (!a) return false;
    localStorage.setItem(CLE, a);
  }
  location.reload();
  return true;
}

// La chambre est annoncée dès la poignée de main : le serveur la connaît avant le premier message,
// même après une reconnexion (socket.io renvoie les messages en attente avant l'événement « connect »).
const chambreAnnoncee = () =>
  (new URLSearchParams(location.search).get('chambre') ?? localStorage.getItem('alad2:chambre') ?? '01').padStart(2, '0').slice(-2);

export const socket = io(multiplexe, { transports: ['websocket'], auth: (cb) => cb({ chambre: chambreAnnoncee() }) });

let derniereVue: VueBoitier | null = null;
socket.on('boitier:vue', (v: VueBoitier | null) => {
  derniereVue = v;
});

/** Le boîtier ne reçoit que sa chambre (la présentation se fait par boitier.hello). */
export function useVueBoitier() {
  const [vue, setVue] = useState<VueBoitier | null>(derniereVue);
  const [connecte, setConnecte] = useState(socket.connected);
  useEffect(() => {
    const surVue = (v: VueBoitier | null) => setVue(v);
    const surCo = () => setConnecte(true);
    const surDeco = () => setConnecte(false);
    socket.on('boitier:vue', surVue);
    socket.on('connect', surCo);
    socket.on('disconnect', surDeco);
    setConnecte(socket.connected);
    return () => {
      socket.off('boitier:vue', surVue);
      socket.off('connect', surCo);
      socket.off('disconnect', surDeco);
    };
  }, []);
  return { vue, connecte };
}

export type Simulation = 'agite' | 'assis' | 'debout' | 'chute' | 'couche' | 'instable';

export const boitier = {
  hello: (chambre: string) => socket.emit('boitier:hello', { chambre }),
  /** Renvoie false si le multiplexe n'est pas joignable (la mesure n'est pas mise en file : elle serait périmée). */
  mesure: (m: MesureBoitier) => {
    if (!socket.connected) return false;
    socket.emit('boitier:mesure', m);
    return true;
  },
  // Le serveur utilise la chambre annoncée par hello ; la chambre envoyée ici n'est qu'indicative.
  mouvement: (m: MouvementBoitier) => socket.emit('boitier:mouvement', m),
  /** Nombre de personnes comptées par la caméra. Plusieurs personnes : image masquée sur le boîtier, alerte en cours levée. */
  presence: (chambre: string, personnes: number) => socket.emit('boitier:presence', { chambre, personnes }),
  parole: (chambre: string, texte: string) => socket.emit('boitier:parole', { chambre, texte }),
  silence: (chambre: string, id: number) => socket.emit('boitier:silence', { chambre, id }),
  etat: (chambre: string, parle: boolean, ecoute: boolean) => socket.emit('boitier:etat', { chambre, parle, ecoute }),
  simuler: (chambre: string, quoi: Simulation) => socket.emit('boitier:simuler', { chambre, quoi }),
  situation: (chambre: string) => socket.emit('boitier:situation', { chambre }),
};
