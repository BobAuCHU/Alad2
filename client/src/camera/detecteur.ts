// Détection de posture par webcam (MediaPipe Pose, 100 % local, aucune image envoyée).
// Dans la démo, la webcam remplace le radar 60 GHz : on n'affiche jamais la vidéo, seulement le squelette.
import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';

export type PostureCam = 'absent' | 'allongee' | 'assise' | 'debout' | 'au_sol';

export interface Point {
  x: number;
  y: number;
  v: number;
}

export interface Mesure {
  /** Posture stabilisée (ce qu'on utilise pour piloter la démo). */
  posture: PostureCam;
  /** Posture de l'image courante, avant stabilisation. */
  brute: PostureCam;
  /** Points du squelette (coordonnées normalisées 0–1), ou null si personne. */
  points: Point[] | null;
  /** Énergie de mouvement lissée (≈ fraction d'image par seconde). */
  mouvement: number;
  /** Agitation : mouvement soutenu d'une personne non debout. */
  agitation: boolean;
  /** Angle du tronc par rapport à la verticale, en degrés. */
  angle: number;
}

export type EtatCamera = 'eteinte' | 'chargement' | 'active' | 'erreur';

// Réglages (tout est ici pour pouvoir ajuster sur place).
export const REGLAGES = {
  angleCouche: 55, // tronc plus incliné que ça → couché
  angleDroit: 38, // tronc plus droit que ça → assis ou debout
  basImage: 0.55, // hanches plus bas que ça dans l'image (couché) → au sol
  cuisseDebout: 0.55, // longueur verticale de cuisse / tronc au-delà → debout
  cuisseAssise: 0.35, // en-deçà → assise
  monteeDebout: 0.45, // épaules montées de X × tronc depuis la position assise → debout
  seuilAgitation: 0.22, // énergie de mouvement
  dureeAgitationMs: 1200,
  stabilite: { absent: 1500, allongee: 900, assise: 1000, debout: 700, au_sol: 700 } as Record<PostureCam, number>,
};

const mid = (a: NormalizedLandmark, b: NormalizedLandmark) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  v: Math.min(a.visibility ?? 1, b.visibility ?? 1),
});
const vis = (l: NormalizedLandmark | undefined) => (l ? (l.visibility ?? 1) : 0);

export class Detecteur {
  etat: EtatCamera = 'eteinte';
  modeleCharge = false;
  erreur = '';
  private video: HTMLVideoElement | null = null;
  private flux: MediaStream | null = null;
  private pose: PoseLandmarker | null = null;
  private raf = 0;
  private dernierTemps = -1;

  // Suivi
  private candidate: PostureCam = 'absent';
  private depuis = 0;
  private stable: PostureCam = 'absent';
  private precedents: Point[] | null = null;
  private tPrec = 0;
  private energie = 0;
  private agiteDepuis = 0;
  private epaulesAssise: { y: number; tronc: number } | null = null;
  private hanchesRecentes: { t: number; y: number }[] = [];

  constructor(
    private surMesure: (m: Mesure) => void,
    private surEtat: (e: EtatCamera) => void,
  ) {}

  private changerEtat(e: EtatCamera, erreur = '') {
    this.etat = e;
    this.erreur = erreur;
    this.surEtat(e);
  }

  async demarrer() {
    if (this.etat === 'active' || this.etat === 'chargement') return;
    this.changerEtat('chargement');
    try {
      // 1. Le modèle (local) d'abord : c'est le plus long.
      if (!this.pose) {
        const fichiers = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
        const options = (delegate: 'GPU' | 'CPU') => ({
          baseOptions: { modelAssetPath: '/mediapipe/pose_landmarker_lite.task', delegate },
          runningMode: 'VIDEO' as const,
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        try {
          this.pose = await PoseLandmarker.createFromOptions(fichiers, options('GPU'));
        } catch {
          this.pose = await PoseLandmarker.createFromOptions(fichiers, options('CPU'));
        }
      }
      this.modeleCharge = true;
      // 2. La caméra.
      this.flux = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = this.flux;
      await video.play();
      this.video = video;
      this.changerEtat('active');
      this.boucle();
    } catch (e) {
      const nom = (e as DOMException)?.name;
      const msg =
        nom === 'NotAllowedError'
          ? 'Accès à la caméra refusé – autorisez-la dans le navigateur'
          : nom === 'NotFoundError'
            ? 'Aucune caméra trouvée'
            : `Caméra indisponible (${nom ?? (e as Error)?.message ?? 'erreur'})`;
      this.arreter();
      this.changerEtat('erreur', msg);
    }
  }

  arreter() {
    cancelAnimationFrame(this.raf);
    this.flux?.getTracks().forEach((t) => t.stop());
    this.flux = null;
    this.video = null;
    this.dernierTemps = -1;
    if (this.etat !== 'erreur') this.changerEtat('eteinte');
  }

  /** Oublie la position assise de référence (nouvelle démo). */
  reinitialiser() {
    this.epaulesAssise = null;
    this.stable = 'absent';
    this.candidate = 'absent';
  }

  private boucle = () => {
    this.raf = requestAnimationFrame(this.boucle);
    const v = this.video;
    if (!v || !this.pose || v.readyState < 2 || v.currentTime === this.dernierTemps) return;
    this.dernierTemps = v.currentTime;
    const now = performance.now();
    let res;
    try {
      res = this.pose.detectForVideo(v, now);
    } catch {
      return;
    }
    const lm = res.landmarks?.[0];
    this.analyser(lm, now);
  };

  /** Public pour les tests (squelettes simulés). */
  analyser(lm: NormalizedLandmark[] | undefined, now: number) {
    let brute: PostureCam = 'absent';
    let angle = 0;
    let points: Point[] | null = null;

    if (lm && lm.length >= 29 && vis(lm[11]) > 0.4 && vis(lm[12]) > 0.4) {
      points = lm.map((l) => ({ x: l.x, y: l.y, v: l.visibility ?? 1 }));
      const S = mid(lm[11], lm[12]);
      const hanchesVues = vis(lm[23]) > 0.4 || vis(lm[24]) > 0.4;
      const H = hanchesVues ? mid(lm[23], lm[24]) : null;

      if (H) {
        const dx = S.x - H.x;
        const dy = S.y - H.y;
        const tronc = Math.hypot(dx, dy) || 0.001;
        angle = (Math.atan2(Math.abs(dx), Math.abs(dy)) * 180) / Math.PI;
        // Tête plus basse que les hanches : forcément couché / au sol
        const teteEnBas = vis(lm[0]) > 0.4 && lm[0].y > H.y + 0.05;

        this.hanchesRecentes.push({ t: now, y: H.y });
        this.hanchesRecentes = this.hanchesRecentes.filter((h) => now - h.t < 800);

        if (angle > REGLAGES.angleCouche || teteEnBas) {
          brute = H.y > REGLAGES.basImage || this.stable === 'debout' || this.stable === 'au_sol' ? 'au_sol' : 'allongee';
        } else if (angle < REGLAGES.angleDroit) {
          const genouxVus = vis(lm[25]) > 0.45 || vis(lm[26]) > 0.45;
          if (genouxVus) {
            const K = mid(lm[25], lm[26]);
            const cuisse = (K.y - H.y) / tronc;
            if (cuisse > REGLAGES.cuisseDebout) brute = 'debout';
            else if (cuisse < REGLAGES.cuisseAssise) brute = 'assise';
            else brute = this.stable === 'debout' || this.stable === 'assise' ? this.stable : 'assise';
          } else {
            // Caméra proche (genoux hors champ) : assise, sauf si les épaules sont nettement montées.
            const ref = this.epaulesAssise;
            brute = ref && S.y < ref.y - REGLAGES.monteeDebout * ref.tronc ? 'debout' : 'assise';
          }
          if (brute === 'assise' && this.stable === 'assise') {
            this.epaulesAssise = { y: S.y, tronc };
          }
        } else {
          brute = this.stable === 'absent' ? 'assise' : this.stable;
        }
      } else {
        // Hanches hors champ : épaules seules.
        const ref = this.epaulesAssise;
        brute = ref && S.y < ref.y - REGLAGES.monteeDebout * ref.tronc ? 'debout' : this.stable === 'absent' ? 'assise' : this.stable;
      }
    } else if (this.stable === 'debout' || this.stable === 'au_sol') {
      // Personne perdue juste après une descente rapide → elle est tombée hors champ.
      const h = this.hanchesRecentes;
      const descente = h.length >= 2 && h[h.length - 1].y - h[0].y > 0.18;
      brute = descente || this.stable === 'au_sol' ? 'au_sol' : 'absent';
    } else if (this.stable === 'assise' && this.epaulesAssise) {
      // Assise puis disparition par le haut de l'image : elle s'est levée.
      brute = 'debout';
    }

    // Mouvement
    const dt = this.tPrec ? Math.min(0.5, (now - this.tPrec) / 1000) : 0;
    this.tPrec = now;
    if (points && this.precedents && dt > 0) {
      const idx = [0, 11, 12, 13, 14, 15, 16];
      let d = 0;
      for (const i of idx) d += Math.hypot(points[i].x - this.precedents[i].x, points[i].y - this.precedents[i].y);
      const vitesse = d / idx.length / dt;
      this.energie = this.energie * 0.85 + vitesse * 0.15;
    } else {
      this.energie *= 0.9;
    }
    this.precedents = points;
    if (points && brute !== 'debout' && this.energie > REGLAGES.seuilAgitation) {
      if (!this.agiteDepuis) this.agiteDepuis = now;
    } else if (this.energie < REGLAGES.seuilAgitation * 0.6) {
      this.agiteDepuis = 0;
    }
    const agitation = !!this.agiteDepuis && now - this.agiteDepuis > REGLAGES.dureeAgitationMs;

    // Stabilisation
    if (brute !== this.candidate) {
      this.candidate = brute;
      this.depuis = now;
    } else if (brute !== this.stable && now - this.depuis >= REGLAGES.stabilite[brute]) {
      this.stable = brute;
    }

    this.surMesure({ posture: this.stable, brute, points, mouvement: this.energie, agitation, angle });
  }
}

/** Paires de points reliés pour dessiner le squelette. */
export const OS: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [0, 11], [0, 12],
];
