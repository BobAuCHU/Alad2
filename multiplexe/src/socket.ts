import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import type { EtatGlobal, OngletTrace } from '../../shared/types';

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

/** Identifiant stable de ce poste infirmier (registre des accès), gardé dans ce navigateur. */
function idPoste() {
  const CLE = 'alad2:poste';
  let id = localStorage.getItem(CLE);
  if (!id) {
    id = Math.random().toString(36).slice(2, 10);
    localStorage.setItem(CLE, id);
  }
  return id;
}

// Le multiplexe se présente comme poste infirmier : sans cela, le serveur n'envoie aucun dossier.
const hello = () => socket.emit('multiplexe:hello', { poste: idPoste() });
socket.on('connect', hello);
if (socket.connected) hello();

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

export const infirmiere = {
  jyvais: (chambre: string) => socket.emit('infirmiere:jyvais', { chambre }),
  priseEnCharge: (chambre: string) => socket.emit('infirmiere:priseEnCharge', { chambre }),
  message: (chambre: string, texte: string) => socket.emit('soignant:message', { chambre, texte }),
  audio: (chambre: string, audio: ArrayBuffer, mime: string, duree: number) =>
    socket.emit('soignant:audio', { chambre, audio, mime, duree }),
  visite: (chambre: string, active: boolean) => socket.emit('chambre:visite', { chambre, active }),
  note: (chambre: string, auteur: string, texte: string) => socket.emit('note:ajouter', { chambre, auteur, texte }),
  consultation: (chambre: string, onglet: OngletTrace) => socket.emit('acces:consultation', { chambre, onglet }),
  reset: () => socket.emit('demo:reset'),
  /** Joue la « situation simulée » du dataset pour cette chambre. */
  situation: (chambre: string) => socket.emit('demo:situation', { chambre }),
};

/** « 2 min 05 s » */
export const duree = (s: number) => {
  s = Math.max(0, Math.round(s));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
};
