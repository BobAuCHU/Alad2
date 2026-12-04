// Sons d'alerte du multiplexe, synthétisés avec Web Audio (aucun fichier, aucun réseau).
let ctx: AudioContext | null = null;
let master: GainNode | null = null;

export type Son = 'jaune' | 'orange' | 'demande' | 'rouge' | 'chute' | 'ack';

export function debloquerSons() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    /* pas d'audio : la démo reste visuelle */
  }
}

export const sonsPrets = () => !!ctx && ctx.state === 'running';

export function volume(v: number) {
  if (master) master.gain.value = v;
}

function bip(freq: number, debut: number, dureeS: number, o: { type?: OscillatorType; gain?: number; freqFin?: number } = {}) {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime + debut;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  const gain = o.gain ?? 0.2;
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  if (o.freqFin) osc.frequency.linearRampToValueAtTime(o.freqFin, t0 + dureeS);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  g.gain.setValueAtTime(gain, Math.max(t0 + 0.02, t0 + dureeS - 0.06));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dureeS);
  osc.connect(g).connect(master);
  osc.start(t0);
  osc.stop(t0 + dureeS + 0.05);
}

const MOTIFS: Record<Son, () => void> = {
  // Note douce : agité
  jaune: () => bip(587, 0, 0.6, { gain: 0.18 }),
  // Carillon « ding-dong » : tentative de se lever
  orange: () => {
    bip(659, 0, 0.45, { gain: 0.25 });
    bip(523, 0.4, 0.7, { gain: 0.22 });
  },
  // Trois notes montantes : le patient a dit ce qu'il veut
  demande: () => {
    bip(880, 0, 0.16, { gain: 0.22 });
    bip(1047, 0.18, 0.16, { gain: 0.22 });
    bip(1319, 0.36, 0.3, { gain: 0.22 });
  },
  // Bips rapides : debout seul
  rouge: () => {
    for (let i = 0; i < 3; i++) bip(1046, i * 0.18, 0.11, { type: 'square', gain: 0.12 });
  },
  // Deux tons alternés : chute
  chute: () => {
    for (let i = 0; i < 4; i++) bip(i % 2 ? 698 : 988, i * 0.22, 0.2, { type: 'square', gain: 0.16 });
  },
  ack: () => {
    bip(523, 0, 0.14, { gain: 0.2 });
    bip(784, 0.13, 0.3, { gain: 0.2 });
  },
};

/** Période de répétition (ms) des alertes qui sonnent jusqu'au « J'y vais ». */
export const REPETITION: Partial<Record<Son, number>> = { rouge: 2400, chute: 2000 };

export function jouerSon(s: Son) {
  debloquerSons();
  MOTIFS[s]?.();
}
