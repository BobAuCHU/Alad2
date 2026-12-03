import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import type { EtatGlobal, MesureBoitier } from '../../shared/types';

// Une seule connexion par onglet, même origine (proxy Vite en dev, Fastify en prod).
export const socket = io({ transports: ['websocket', 'polling'] });

let dernierEtat: EtatGlobal | null = null;
/** Décalage horloge serveur − horloge locale (pour les durées affichées). */
let decalage = 0;

socket.on('state', (e: EtatGlobal) => {
  dernierEtat = e;
  decalage = e.serverNow - Date.now();
});

export const maintenantServeur = () => Date.now() + decalage;

export function useEtat() {
  const [etat, setEtat] = useState<EtatGlobal | null>(dernierEtat);
  const [connecte, setConnecte] = useState(socket.connected);
  useEffect(() => {
    const surEtat = (e: EtatGlobal) => setEtat(e);
    const surCo = () => setConnecte(true);
    const surDeco = () => setConnecte(false);
    socket.on('state', surEtat);
    socket.on('connect', surCo);
    socket.on('disconnect', surDeco);
    if (dernierEtat) setEtat(dernierEtat);
    setConnecte(socket.connected);
    return () => {
      socket.off('state', surEtat);
      socket.off('connect', surCo);
      socket.off('disconnect', surDeco);
    };
  }, []);
  return { etat, connecte };
}

/** Rafraîchit l'affichage chaque seconde (durées « depuis »). */
export function useTic(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return maintenantServeur();
}

export type Simulation = 'agite' | 'assis' | 'debout' | 'chute' | 'couche';

export const boitier = {
  hello: (chambre: string) => socket.emit('boitier:hello', { chambre }),
  mesure: (m: MesureBoitier) => socket.emit('boitier:mesure', m),
  parole: (chambre: string, texte: string) => socket.emit('boitier:parole', { chambre, texte }),
  silence: (chambre: string, id: number) => socket.emit('boitier:silence', { chambre, id }),
  etat: (chambre: string, parle: boolean, ecoute: boolean) => socket.emit('boitier:etat', { chambre, parle, ecoute }),
  simuler: (chambre: string, quoi: Simulation) => socket.emit('boitier:simuler', { chambre, quoi }),
};

export const infirmiere = {
  jyvais: (chambre: string) => socket.emit('infirmiere:jyvais', { chambre }),
  priseEnCharge: (chambre: string) => socket.emit('infirmiere:priseEnCharge', { chambre }),
  message: (chambre: string, texte: string) => socket.emit('soignant:message', { chambre, texte }),
  audio: (chambre: string, audio: ArrayBuffer, mime: string, duree: number) =>
    socket.emit('soignant:audio', { chambre, audio, mime, duree }),
  visite: (chambre: string, active: boolean) => socket.emit('chambre:visite', { chambre, active }),
  note: (chambre: string, auteur: string, texte: string) => socket.emit('note:ajouter', { chambre, auteur, texte }),
  reset: () => socket.emit('demo:reset'),
};

/** « 2 min 05 s » */
export const duree = (s: number) => {
  s = Math.max(0, Math.round(s));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
};
