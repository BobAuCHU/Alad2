import { useEffect, useRef } from 'react';
import type { Mesure, PostureCam } from './camera/detecteur';
import { OS } from './camera/detecteur';

export const LIBELLE_CAM: Record<PostureCam, string> = {
  absent: 'Personne en vue',
  allongee: 'Allongé',
  assise: 'Assis',
  debout: 'Debout',
  au_sol: 'Au sol',
};

export const COULEUR_CAM: Record<PostureCam, string> = {
  absent: '#6f7f98',
  allongee: '#7fd1ff',
  assise: '#ffb547',
  debout: '#ff6b7d',
  au_sol: '#ff2e4a',
};

/** Largeur de dessin : assez fine pour rester nette en plein écran, sans recalcul à chaque image. */
const LARGEUR = 960;

/**
 * Vue du capteur : uniquement le squelette, jamais l'image de la caméra.
 * Le canevas prend le ratio réel du flux (`ratio`) : sans cela, le squelette serait déformé dès qu'une caméra
 * ne fournit pas le 4/3 demandé.
 */
export default function Capteur({ mesureRef, ratio }: { mesureRef: React.MutableRefObject<Mesure | null>; ratio: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const hauteur = Math.round(LARGEUR / ratio);

  useEffect(() => {
    let raf = 0;
    const dessiner = () => {
      raf = requestAnimationFrame(dessiner);
      const c = canvas.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      const w = c.width;
      const h = c.height;
      ctx.clearRect(0, 0, w, h);

      // Fond : une lueur au centre plutôt qu'un noir plat.
      const fond = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
      fond.addColorStop(0, '#0e2437');
      fond.addColorStop(1, '#03080f');
      ctx.fillStyle = fond;
      ctx.fillRect(0, 0, w, h);

      // Repères discrets (sol, colonnes).
      ctx.strokeStyle = 'rgba(127, 209, 255, 0.06)';
      ctx.lineWidth = 1;
      for (let x = 0; x <= w; x += w / 8) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y <= h; y += h / 6) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const m = mesureRef.current;
      const pts = m?.points;
      if (!m || !pts) {
        ctx.fillStyle = 'rgba(181, 200, 216, 0.55)';
        ctx.font = `${Math.round(h / 16)}px -apple-system, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('Aucune personne dans le champ', w / 2, h / 2);
        return;
      }
      const couleur = COULEUR_CAM[m.posture];
      const X = (x: number) => (1 - x) * w; // miroir, comme un miroir
      const Y = (y: number) => y * h;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = couleur;
      ctx.shadowColor = couleur;
      ctx.shadowBlur = 10;
      ctx.lineWidth = Math.max(5, w / 110);
      for (const [a, b] of OS) {
        if (pts[a].v < 0.4 || pts[b].v < 0.4) continue;
        ctx.beginPath();
        ctx.moveTo(X(pts[a].x), Y(pts[a].y));
        ctx.lineTo(X(pts[b].x), Y(pts[b].y));
        ctx.stroke();
      }
      ctx.fillStyle = '#fff';
      for (const i of [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
        if (pts[i].v < 0.4) continue;
        ctx.beginPath();
        ctx.arc(X(pts[i].x), Y(pts[i].y), Math.max(4, w / 170), 0, Math.PI * 2);
        ctx.fill();
      }
      if (pts[0].v > 0.4) {
        const r = Math.hypot((pts[11].x - pts[12].x) * w, (pts[11].y - pts[12].y) * h) * 0.32;
        ctx.beginPath();
        ctx.arc(X(pts[0].x), Y(pts[0].y), Math.max(12, r), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    };
    raf = requestAnimationFrame(dessiner);
    return () => cancelAnimationFrame(raf);
  }, [mesureRef]);

  return <canvas ref={canvas} width={LARGEUR} height={hauteur} />;
}
