import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import type { EtatGlobal, MesureBoitier, MouvementBoitier } from '../../shared/types';

// Le boîtier est une application à part : il se connecte au multiplexe par le réseau.
// Adresse, par ordre de priorité : ?multiplexe=http://ip:3000 dans l'URL (retenue sur ce poste),
// l'adresse retenue, celle donnée par le serveur du boîtier (variable MULTIPLEXE), sinon le port 3000 de cette machine.
const CLE = 'alad2:multiplexe';
const parUrl = new URLSearchParams(location.search).get('multiplexe');
if (parUrl) localStorage.setItem(CLE, parUrl);
const defaut = (window as unknown as { __MULTIPLEXE__?: string }).__MULTIPLEXE__;

export const multiplexe = parUrl || localStorage.getItem(CLE) || defaut || `${location.protocol}//${location.hostname}:3000`;

export function changerMultiplexe(url: string) {
  if (url.trim()) localStorage.setItem(CLE, url.trim());
  else localStorage.removeItem(CLE);
  const u = new URL(location.href);
  u.searchParams.delete('multiplexe');
  location.href = u.toString();
}

export const socket = io(multiplexe, { transports: ['websocket'] });

let dernierEtat: EtatGlobal | null = null;
socket.on('state', (e: EtatGlobal) => {
  dernierEtat = e;
});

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

export type Simulation = 'agite' | 'assis' | 'debout' | 'chute' | 'couche' | 'instable';

export const boitier = {
  hello: (chambre: string) => socket.emit('boitier:hello', { chambre }),
  mesure: (m: MesureBoitier) => socket.emit('boitier:mesure', m),
  mouvement: (m: MouvementBoitier) => socket.emit('boitier:mouvement', m),
  parole: (chambre: string, texte: string) => socket.emit('boitier:parole', { chambre, texte }),
  silence: (chambre: string, id: number) => socket.emit('boitier:silence', { chambre, id }),
  etat: (chambre: string, parle: boolean, ecoute: boolean) => socket.emit('boitier:etat', { chambre, parle, ecoute }),
  simuler: (chambre: string, quoi: Simulation) => socket.emit('boitier:simuler', { chambre, quoi }),
  situation: (chambre: string) => socket.emit('demo:situation', { chambre }),
};
