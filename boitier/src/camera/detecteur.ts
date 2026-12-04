// Détection de posture par webcam (MediaPipe Pose, 100 % local, aucune image envoyée).
// Dans la démo, la webcam remplace le radar 60 GHz : on n'affiche jamais la vidéo, seulement le squelette.
import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { MouvementAnormal } from '../../../shared/types';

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
  seuilAgitation: 0.55, // énergie de mouvement
  dureeAgitationMs: 1200,
  stabilite: { absent: 1500, allongee: 900, assise: 1000, debout: 700, au_sol: 700 } as Record<PostureCam, number>,
  // ── Mouvements anormaux (analyse corporelle étendue) ──
  fenetreLeverMs: 6000, // on observe l'équilibre pendant 6 s après le lever
  balancementMax: 0.35, // amplitude latérale des épaules / longueur du tronc au-delà → instable
  oscillationAngleMax: 7, // écart-type de l'inclinaison du tronc (degrés) au-delà → instable
  rassisMs: 4000, // se rassoit moins de 4 s après s'être levé → rassis brutalement
  angleAllongeFranc: 70, // tronc vraiment à plat
  redressementMs: 1000, // passe de « à plat » à assis en moins de 1 s → redressement brusque (un sujet âgé met 2 à 4 s)
  tentatives: 3, // nombre de tentatives (s'asseoir depuis couché, se mettre debout)…
  tentativesMs: 60_000, // …dans cette durée → tentatives multiples
};

/** Écart-type. */
const ecart = (v: number[]) => {
  if (v.length < 2) return 0;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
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
  // Analyse des mouvements anormaux
  private dernierCouche = 0;
  private leverA = 0;
  private fenetre: { t0: number; xs: number[]; angles: number[]; images: number } | null = null;
  private tentatives: number[] = [];

  constructor(
    private surMesure: (m: Mesure) => void,
    private surEtat: (e: EtatCamera) => void,
    private surMouvement: (type: MouvementAnormal, detail: string) => void = () => { },
  ) { }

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
    this.fenetre = null;
    this.tentatives = [];
    this.leverA = 0;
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
    const avant = this.stable;
    if (brute !== this.candidate) {
      this.candidate = brute;
      this.depuis = now;
    } else if (brute !== this.stable && now - this.depuis >= REGLAGES.stabilite[brute]) {
      this.stable = brute;
    }
    if (points && angle > REGLAGES.angleAllongeFranc) this.dernierCouche = now;
    this.mouvementsAnormaux(avant, now, points, angle);

    this.surMesure({ posture: this.stable, brute, points, mouvement: this.energie, agitation, angle });
  }

  /**
   * Analyse corporelle étendue : repère les mouvements qui annoncent une chute,
   * en particulier l'instabilité juste après le lever (évoque une hypotension orthostatique).
   */
  private mouvementsAnormaux(avant: PostureCam, now: number, points: Point[] | null, angle: number) {
    const R = REGLAGES;
    const apres: PostureCam = this.stable;
    if (apres !== avant) {
      // Couché → assis très vite
      if (avant === 'allongee' && apres === 'assise') {
        // Temps entre la dernière image « à plat » et la première image « assis ».
        const duree = this.depuis - this.dernierCouche;
        if (this.dernierCouche && duree >= 0 && duree < R.redressementMs) {
          this.surMouvement('redressement_rapide', `couché → assis en ${(Math.max(duree, 100) / 1000).toFixed(1).replace('.', ',')} s`);
        }
      }
      // Tentatives de lever
      if ((avant === 'allongee' && apres === 'assise') || apres === 'debout') {
        this.tentatives = [...this.tentatives.filter((t) => now - t < R.tentativesMs), now];
        if (this.tentatives.length >= R.tentatives) {
          this.surMouvement('tentatives_multiples', `${this.tentatives.length} tentatives en ${Math.round((now - this.tentatives[0]) / 1000)} s`);
          this.tentatives = [];
        }
      }
      // Lever : on ouvre la fenêtre d'observation de l'équilibre
      if (apres === 'debout' && (avant === 'assise' || avant === 'allongee')) {
        this.leverA = now;
        this.fenetre = { t0: now, xs: [], angles: [], images: 0 };
      }
      // Rassis peu après le lever : les jambes ont pu lâcher
      if (avant === 'debout' && apres === 'assise' && this.leverA && now - this.leverA < R.rassisMs) {
        this.surMouvement('rassis_brutal', `rassis ${((now - this.leverA) / 1000).toFixed(1).replace('.', ',')} s après le lever`);
        this.fenetre = null;
      }
      if (apres !== 'debout' && this.fenetre) this.fenetre = null;
    }

    // Équilibre dans les secondes qui suivent le lever
    const f = this.fenetre;
    if (f && this.stable === 'debout') {
      f.images++;
      if (points && points[11].v > 0.4 && points[12].v > 0.4 && points[23].v > 0.4) {
        const sx = (points[11].x + points[12].x) / 2;
        const sy = (points[11].y + points[12].y) / 2;
        const hx = (points[23].x + points[24].x) / 2;
        const hy = (points[23].y + points[24].y) / 2;
        const tronc = Math.hypot(sx - hx, sy - hy) || 0.001;
        // Position latérale des épaules par rapport aux hanches, en longueurs de tronc : se balancer, pas marcher.
        f.xs.push((sx - hx) / tronc);
        f.angles.push(angle);
      }
      if (now - f.t0 >= R.fenetreLeverMs) {
        this.fenetre = null;
        if (f.xs.length >= Math.max(8, f.images * 0.4)) {
          const amplitude = Math.max(...f.xs) - Math.min(...f.xs);
          const oscillation = ecart(f.angles);
          if (amplitude > R.balancementMax || oscillation > R.oscillationAngleMax) {
            this.surMouvement(
              'instabilite_lever',
              amplitude > R.balancementMax
                ? `balancement ${Math.round(amplitude * 100)} % du tronc dans les ${R.fenetreLeverMs / 1000} s après le lever`
                : `tronc qui oscille (± ${oscillation.toFixed(0)}°) après le lever`,
            );
          }
        }
      }
    }
  }
}

/** Paires de points reliés pour dessiner le squelette. */
export const OS: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [0, 11], [0, 12],
];
