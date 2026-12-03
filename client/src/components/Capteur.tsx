import { useEffect, useRef } from 'react';
import type { Mesure, PostureCam } from '../camera/detecteur';
import { OS } from '../camera/detecteur';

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

/** Vue du capteur : uniquement le squelette, jamais l'image de la caméra. */
export default function Capteur({ mesureRef }: { mesureRef: React.MutableRefObject<Mesure | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);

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
      ctx.strokeStyle = 'rgba(127, 209, 255, 0.08)';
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
      if (!m || !pts) return;
      const couleur = COULEUR_CAM[m.posture];
      const X = (x: number) => (1 - x) * w; // miroir
      const Y = (y: number) => y * h;
      ctx.lineCap = 'round';
      ctx.strokeStyle = couleur;
      ctx.shadowColor = couleur;
      ctx.shadowBlur = 12;
      ctx.lineWidth = Math.max(4, w / 90);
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
        ctx.arc(X(pts[i].x), Y(pts[i].y), Math.max(3, w / 160), 0, Math.PI * 2);
        ctx.fill();
      }
      if (pts[0].v > 0.4) {
        const r = Math.hypot((pts[11].x - pts[12].x) * w, (pts[11].y - pts[12].y) * h) * 0.32;
        ctx.beginPath();
        ctx.arc(X(pts[0].x), Y(pts[0].y), Math.max(10, r), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    };
    raf = requestAnimationFrame(dessiner);
    return () => cancelAnimationFrame(raf);
  }, [mesureRef]);

  return <canvas ref={canvas} width={640} height={480} />;
}
