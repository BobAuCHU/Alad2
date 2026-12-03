import { useEffect, useRef, useState } from 'react';

/** Fait défiler un nombre vers sa nouvelle valeur (score qui « monte »). */
export function useNombreAnime(cible: number, dureeMs = 700): number {
  const [valeur, setValeur] = useState(cible);
  const depart = useRef(cible);
  const courant = useRef(cible);
  useEffect(() => {
    depart.current = courant.current;
    const t0 = performance.now();
    let raf = 0;
    const pas = (t: number) => {
      const p = Math.min(1, (t - t0) / dureeMs);
      const ease = 1 - Math.pow(1 - p, 3);
      const v = depart.current + (cible - depart.current) * ease;
      courant.current = v;
      setValeur(v);
      if (p < 1) raf = requestAnimationFrame(pas);
    };
    raf = requestAnimationFrame(pas);
    return () => cancelAnimationFrame(raf);
  }, [cible, dureeMs]);
  return valeur;
}

/** Vrai si la touche vient d'un champ de saisie (on ne détourne pas la frappe). */
export const dansUnChamp = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.isContentEditable) return true;
  if (t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return true;
  return t instanceof HTMLInputElement && t.type !== 'range';
};

/** Plein écran (touche F). */
export function usePleinEcran() {
  const [actif, setActif] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const maj = () => setActif(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', maj);
    return () => document.removeEventListener('fullscreenchange', maj);
  }, []);
  const basculer = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };
  return { actif, basculer };
}
