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
  /** Descente brusque des hanches juste avant d'arriver au sol (chute, y compris depuis le lit). */
  brusque: boolean;
}

export type EtatCamera = 'eteinte' | 'chargement' | 'active' | 'erreur';

/** Une personne vue : squelette dans l'image (0–1) et, si MediaPipe le fournit, squelette 3D (mètres). */
export interface Personne {
  lm: NormalizedLandmark[];
  monde?: NormalizedLandmark[];
}

// Réglages (tout est ici pour pouvoir ajuster sur place).
export const REGLAGES = {
  angleCouche: 55, // tronc plus incliné que ça → couché
  angleDroit: 38, // tronc plus droit que ça → assis ou debout
  basImage: 0.7, // sans hauteur de lit connue : hanches plus bas que ça dans l'image (couché) → au sol
  sousLit: 0.4, // couché avec les hanches plus bas que le lit de X × tronc (min. 0,1 image) → au sol
  chuteHanches: 0.5, // hanches descendues de X × tronc (min. 0,15 image) en 1,5 s → chute brusque
  // Jambes mesurées dans l'image, en largeurs d'épaules (repli quand MediaPipe ne fournit pas la 3D).
  cuisseDebout: 0.6, // genou nettement sous la hanche → debout
  cuisseAssise: 0.35, // genou à hauteur de hanche → assis
  jambeDebout: 1.6, // hanches → chevilles au-delà → debout
  jambeAssise: 1.3, // hanches → chevilles en-deçà → assis
  jambeSol: 0.5, // chevilles à hauteur de hanche (jambes étendues à plat)…
  solY: 0.85, // …et au niveau du sol de l'image → assis par terre (au sol)
  angleAssisPenche: 75, // tronc incliné jusqu'à ça, chevilles bien plus bas que les hanches → assis penché, pas couché
  jambeAssisPenche: 0.8, // chevilles plus bas que les hanches de X largeurs d'épaules
  // Jambes mesurées en 3D, en longueurs de tronc (≈ 0,5 m) : indépendantes de l'angle de la caméra.
  // Debout : cuisse ≈ 0,9, hanches → chevilles ≈ 1,8. Assis : cuisse ≈ 0, chevilles ≈ 0,9 (pieds sous les genoux) ou 0.
  monde: {
    cuisseDebout: 0.6,
    cuisseAssise: 0.4,
    jambeDebout: 1.4,
    jambeAssise: 1.2,
    jambeSol: 0.5,
    jambeAssisPenche: 0.8,
    hanchesSol: 0.8, // hanches plus bas que ça dans l'image (jambes étendues au sol) → au sol
  },
  aspect: 4 / 3, // ratio par défaut (640 × 480). Le vrai ratio du flux est lu à l'ouverture de la caméra : 1 unité horizontale ≈ `aspect` unité verticale.
  tailleMin: 0.2, // une personne est comptée si son squelette fait au moins X de l'image (couché, il s'étend en largeur)
  memePersonne: 0.08, // deux squelettes dont les épaules sont à moins de X de l'image sont la même personne (doublon de MediaPipe)
  presenceStableMs: 3000, // fenêtre d'observation : le nombre de personnes est celui présent dans au moins la moitié des images de X ms
  monteeDebout: 0.35, // épaules montées de X × tronc depuis la position assise → debout
  visible: 0.5, // visibilité minimale d'un point (MediaPipe invente les points hors champ)
  majorite: 0.6, // part des images d'une posture sur sa durée de stabilité pour l'adopter (résiste aux images parasites)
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
  leveeEpaulesCouche: 0.08, // hanches cachées : épaules remontées de X depuis la position couchée → assis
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
/** Point visible ET dans l'image : hors champ, MediaPipe extrapole des genoux ou des chevilles avec une visibilité moyenne. */
const dansImage = (l: NormalizedLandmark | undefined) => !!l && vis(l) > REGLAGES.visible && l.x > -0.02 && l.x < 1.02 && l.y > -0.02 && l.y < 0.99;
/** Milieu de deux points symétriques, s'ils sont dans l'image (un seul suffit). */
const milieuVu = (a: NormalizedLandmark, b: NormalizedLandmark) =>
  dansImage(a) && dansImage(b) ? mid(a, b) : dansImage(a) ? { x: a.x, y: a.y, v: vis(a) } : dansImage(b) ? { x: b.x, y: b.y, v: vis(b) } : null;

/** Même chose en 3D : on prend les points 3D des côtés qui sont dans l'image. */
function vuEnMonde(lm: NormalizedLandmark[], M: NormalizedLandmark[], a: number, b: number): NormalizedLandmark | null {
  const va = dansImage(lm[a]);
  const vb = dansImage(lm[b]);
  if (va && vb) return { x: (M[a].x + M[b].x) / 2, y: (M[a].y + M[b].y) / 2, z: (M[a].z + M[b].z) / 2, visibility: 1 };
  if (va) return M[a];
  if (vb) return M[b];
  return null;
}

/**
 * Tronc et jambes en 3D (mètres). Le tronc est mesuré par rapport à la verticale (axe y), la cuisse et la cheville
 * par leur hauteur au-dessus ou au-dessous des hanches, rapportées à la longueur du tronc.
 * Une cuisse pointée vers la caméra a ainsi une hauteur nulle (elle n'apparaît plus « debout » dans l'image).
 */
function mesurerDansLEspace(lm: NormalizedLandmark[], M: NormalizedLandmark[]) {
  const epaules = { x: (M[11].x + M[12].x) / 2, y: (M[11].y + M[12].y) / 2, z: (M[11].z + M[12].z) / 2 };
  const hanches = vuEnMonde(lm, M, 23, 24);
  if (!hanches) return null;
  const tx = epaules.x - hanches.x;
  const ty = epaules.y - hanches.y;
  const tz = epaules.z - hanches.z;
  const longueur = Math.hypot(tx, ty, tz) || 0.001;
  const angle = (Math.acos(Math.min(1, Math.abs(ty) / longueur)) * 180) / Math.PI;
  const genoux = vuEnMonde(lm, M, 25, 26);
  const chevilles = vuEnMonde(lm, M, 27, 28);
  return {
    angle,
    cuisse: genoux ? Math.abs(genoux.y - hanches.y) / longueur : null,
    chevilles: chevilles ? Math.abs(chevilles.y - hanches.y) / longueur : null,
  };
}

/** Personnes présentes, parmi les squelettes détectés. Un squelette compte s'il a les épaules visibles et s'il est assez grand. */
export function personnesVues(poses: Personne[]): Personne[] {
  const candidats = poses
    .filter((p) => p.lm && p.lm.length >= 29 && vis(p.lm[11]) > 0.5 && vis(p.lm[12]) > 0.5)
    .map((p) => {
      const pts = p.lm.filter((l) => vis(l) > 0.5);
      const largeur = Math.max(...pts.map((q) => q.x)) - Math.min(...pts.map((q) => q.x));
      const hauteur = Math.max(...pts.map((q) => q.y)) - Math.min(...pts.map((q) => q.y));
      return { p, taille: Math.max(largeur, hauteur), centre: mid(p.lm[11], p.lm[12]) };
    })
    .filter((c) => c.taille >= REGLAGES.tailleMin)
    .sort((a, b) => b.taille - a.taille);
  // Deux squelettes aux épaules au même endroit : une seule personne (le plus grand est gardé).
  const retenus: typeof candidats = [];
  for (const c of candidats) {
    if (retenus.some((r) => Math.hypot(r.centre.x - c.centre.x, r.centre.y - c.centre.y) < REGLAGES.memePersonne)) continue;
    retenus.push(c);
  }
  return retenus.map((r) => r.p);
}

/**
 * La personne suivie : celle dont le centre des épaules est le plus proche de la précédente image,
 * sinon la plus grande (la plus proche de la caméra). Les autres personnes sont comptées mais pas analysées.
 */
export function choisirPrincipal(personnes: Personne[], precedent: { x: number; y: number } | null): Personne | undefined {
  if (!personnes.length) return undefined;
  if (!precedent) return personnes[0];
  let meilleure = personnes[0];
  let meilleureDistance = Infinity;
  for (const p of personnes) {
    const c = mid(p.lm[11], p.lm[12]);
    const d = Math.hypot(c.x - precedent.x, c.y - precedent.y);
    if (d < meilleureDistance) {
      meilleure = p;
      meilleureDistance = d;
    }
  }
  return meilleure;
}

/** Paires de points reliés pour dessiner le squelette. */
export const OS: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [0, 11], [0, 12],
];

export class Detecteur {
  etat: EtatCamera = 'eteinte';
  modeleCharge = false;
  erreur = '';
  private video: HTMLVideoElement | null = null;
  private flux: MediaStream | null = null;
  private pose: PoseLandmarker | null = null;
  private raf = 0;
  private dernierTemps = -1;
  /**
   * Chaque démarrage porte un numéro de session. Si `arreter()` est appelé pendant le démarrage (visite),
   * les étapes en attente se rendent compte qu'elles sont périmées et coupent ce qu'elles viennent d'ouvrir :
   * sans cela la caméra se rallumait après la visite.
   */
  private session = 0;

  // Suivi
  private candidate: PostureCam = 'absent';
  private depuis = 0;
  private stable: PostureCam = 'absent';
  private precedents: Point[] | null = null;
  private tPrec = 0;
  private energie = 0;
  private agiteDepuis = 0;
  private epaulesAssise: { y: number; tronc: number } | null = null;
  /** Hauteur des épaules quand la personne est couchée : sert à voir qu'elle se redresse même si les hanches sont cachées. */
  private epaulesCouche: number | null = null;
  /** Hauteur des hanches sur le lit (assis ou couché) : sert à distinguer « couché au lit » de « au sol ». */
  private hanchesLit: number | null = null;
  private dernierTronc = 0.25;
  private hanchesRecentes: { t: number; y: number }[] = [];
  private historique: { t: number; p: PostureCam }[] = [];
  private brusqueA = -Infinity;
  // Analyse des mouvements anormaux
  private dernierCouche = 0;
  private leverA = 0;
  private fenetre: { t0: number; xs: number[]; angles: number[]; images: number } | null = null;
  private tentatives: number[] = [];
  /** Ratio largeur / hauteur du flux de la caméra (lu à l'ouverture). */
  ratio = REGLAGES.aspect;
  /** Nombre de personnes présentes (stabilisé), tel que signalé. */
  personnes = 0;
  private centrePrec: { x: number; y: number } | null = null;
  /** Nombre de personnes vu sur chaque image récente (fenêtre `presenceStableMs`). */
  private echantillons: { t: number; n: number }[] = [];
  private presenceSignalee = -1;

  constructor(
    private surMesure: (m: Mesure) => void,
    private surEtat: (e: EtatCamera) => void,
    private surMouvement: (type: MouvementAnormal, detail: string) => void = () => { },
    /** Appelé quand le nombre de personnes présentes change (stabilisé), y compris 0. */
    private surPresence: (n: number) => void = () => { },
  ) { }

  private changerEtat(e: EtatCamera, erreur = '') {
    this.etat = e;
    this.erreur = erreur;
    this.surEtat(e);
  }

  async demarrer() {
    if (this.etat === 'active' || this.etat === 'chargement') return;
    const s = ++this.session;
    const perime = () => s !== this.session;
    this.changerEtat('chargement');
    try {
      // 1. Le modèle (local) d'abord : c'est le plus long.
      if (!this.pose) {
        const fichiers = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
        const options = (delegate: 'GPU' | 'CPU') => ({
          baseOptions: { modelAssetPath: '/mediapipe/pose_landmarker_lite.task', delegate },
          runningMode: 'VIDEO' as const,
          // Plusieurs personnes possibles : on compte, on n'analyse que la personne suivie.
          numPoses: 3,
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
      if (perime()) return;
      this.modeleCharge = true;
      // 2. La caméra.
      const flux = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      if (perime()) {
        flux.getTracks().forEach((t) => t.stop());
        return;
      }
      this.flux = flux;
      const reglages = this.flux.getVideoTracks()[0]?.getSettings();
      if (reglages?.width && reglages?.height) this.ratio = reglages.width / reglages.height;
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = this.flux;
      await video.play();
      if (perime()) {
        this.arreter();
        return;
      }
      this.video = video;
      this.changerEtat('active');
      this.boucle();
    } catch (e) {
      if (perime()) return;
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
    this.session++; // annule un démarrage en cours
    cancelAnimationFrame(this.raf);
    this.flux?.getTracks().forEach((t) => t.stop());
    this.flux = null;
    this.video = null;
    this.dernierTemps = -1;
    this.centrePrec = null;
    this.personnes = 0;
    this.echantillons = [];
    this.presenceSignalee = -1;
    if (this.etat !== 'erreur') this.changerEtat('eteinte');
  }

  /** Oublie la position assise de référence (nouvelle démo). */
  reinitialiser() {
    this.epaulesAssise = null;
    this.epaulesCouche = null;
    this.hanchesLit = null;
    this.historique = [];
    this.brusqueA = -Infinity;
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
    const poses: Personne[] = (res.landmarks ?? []).map((lm, i) => ({
      lm: lm as NormalizedLandmark[],
      monde: res.worldLandmarks?.[i] as NormalizedLandmark[] | undefined,
    }));
    const personnes = personnesVues(poses);
    this.compterPresence(personnes.length, now);
    const principal = choisirPrincipal(personnes, this.centrePrec);
    this.centrePrec = principal ? mid(principal.lm[11], principal.lm[12]) : null;
    this.analyser(principal?.lm, now, principal?.monde);
  };

  /**
   * Nombre de personnes présentes. Une image isolée ne compte pas (pas de faux positif), mais la détection
   * clignote souvent entre 1 et 2 personnes : une exigence « le même nombre pendant 3 s » ne se stabilisait
   * presque jamais. On prend donc le plus grand nombre présent dans au moins la moitié des images de la fenêtre.
   */
  private compterPresence(n: number, now: number) {
    const e = this.echantillons;
    e.push({ t: now, n });
    while (e.length && now - e[0].t > REGLAGES.presenceStableMs) e.shift();
    // Pas de décision tant que la fenêtre n'est pas à peu près pleine.
    if (now - e[0].t < REGLAGES.presenceStableMs * 0.9) return;
    let estime = 0;
    for (let k = 1; k <= 9; k++) {
      const part = e.filter((s) => s.n >= k).length / e.length;
      if (part < 0.5) break;
      estime = k;
    }
    this.personnes = estime;
    if (estime !== this.presenceSignalee) {
      this.presenceSignalee = estime;
      this.surPresence(estime);
    }
  }

  /**
   * Public pour les tests. `lm` : squelette dans l'image. `monde` : squelette 3D (mètres), si disponible :
   * la posture se lit alors dans le vrai espace, ce qui ne dépend pas de l'angle de la caméra.
   */
  analyser(lm: NormalizedLandmark[] | undefined, now: number, monde?: NormalizedLandmark[]) {
    let brute: PostureCam = 'absent';
    let angle = 0;
    let points: Point[] | null = null;

    if (lm && lm.length >= 29 && vis(lm[11]) > 0.4 && vis(lm[12]) > 0.4) {
      points = lm.map((l) => ({ x: l.x, y: l.y, v: l.visibility ?? 1 }));
      const S = mid(lm[11], lm[12]);
      const H = milieuVu(lm[23], lm[24]);
      const R = REGLAGES;
      const M = monde && monde.length >= 29 && vis(monde[11]) > 0.4 && vis(monde[12]) > 0.4 ? monde : null;

      if (H) {
        const dx = S.x - H.x;
        const dy = S.y - H.y;
        const tronc = Math.hypot(dx, dy) || 0.001;
        const angleImage = (Math.atan2(Math.abs(dx), Math.abs(dy)) * 180) / Math.PI;
        // Tête plus basse que les hanches : forcément couché / au sol
        const teteEnBas = vis(lm[0]) > 0.4 && lm[0].y > H.y + 0.05;

        // Mesures en 3D si disponibles, sinon en image.
        const mesure = M ? mesurerDansLEspace(lm, M) : null;
        angle = mesure ? mesure.angle : angleImage;
        // Image (position dans la pièce : lit, sol) et jambes en repli. Unité : largeur d'épaules, sinon le tronc.
        const largeur = Math.abs(lm[11].x - lm[12].x) * this.ratio;
        const unite = Math.max(largeur, tronc * 0.8);
        const A = milieuVu(lm[27], lm[28]);
        const K = milieuVu(lm[25], lm[26]);
        const cuisse = mesure ? mesure.cuisse : K ? (K.y - H.y) / unite : null;
        const chevilles = mesure ? mesure.chevilles : A ? (A.y - H.y) / unite : null;
        const seuils = mesure ? R.monde : { cuisseDebout: R.cuisseDebout, cuisseAssise: R.cuisseAssise, jambeDebout: R.jambeDebout, jambeAssise: R.jambeAssise, jambeSol: R.jambeSol, jambeAssisPenche: R.jambeAssisPenche };
        // Assis penché vers l'avant ou sur le côté : chevilles bien plus bas que les hanches, tronc pas à plat.
        const assisPenche = chevilles !== null && chevilles > seuils.jambeAssisPenche && angle < R.angleAssisPenche;
        // Au sol assis ou jambes étendues au sol : chevilles à hauteur des hanches, et hanches près du sol.
        const sol = mesure
          ? chevilles !== null && chevilles < seuils.jambeSol && H.y > R.monde.hanchesSol
          : chevilles !== null && A !== null && chevilles < seuils.jambeSol && A.y > R.solY;

        this.hanchesRecentes.push({ t: now, y: H.y });
        this.hanchesRecentes = this.hanchesRecentes.filter((h) => now - h.t < 1500);
        // Chute brusque : les hanches viennent de descendre nettement (on garde l'information 2 s).
        const plusHaut = Math.min(...this.hanchesRecentes.map((h) => h.y));
        if (H.y - plusHaut > Math.max(0.15, R.chuteHanches * this.dernierTronc)) this.brusqueA = now;
        const brusque = now - this.brusqueA < 2000;

        if (!assisPenche && (angle > R.angleCouche || teteEnBas)) {
          // Couché : au lit ou au sol ? On compare à la hauteur du lit plutôt qu'à une position fixe dans l'image.
          const lit = this.hanchesLit;
          const sousLeLit = lit !== null ? H.y > lit + Math.max(0.1, R.sousLit * this.dernierTronc) : H.y > R.basImage;
          brute = sousLeLit || brusque || this.stable === 'debout' || this.stable === 'au_sol' ? 'au_sol' : 'allongee';
          if (brute === 'allongee' && this.stable === 'allongee') {
            this.epaulesCouche = this.epaulesCouche === null ? S.y : this.epaulesCouche * 0.95 + S.y * 0.05;
            this.hanchesLit = this.hanchesLit === null ? H.y : this.hanchesLit * 0.95 + H.y * 0.05;
          }
        } else {
          // Tout le reste : assis, debout, penché, même si le tronc est incliné de 40 à 55°.
          this.dernierTronc = this.dernierTronc * 0.9 + tronc * 0.1;
          const jambesVues = cuisse !== null || chevilles !== null;
          const debout = (cuisse !== null && cuisse > seuils.cuisseDebout) || (chevilles !== null && chevilles > seuils.jambeDebout);
          const assise = (cuisse !== null && cuisse < seuils.cuisseAssise) || (chevilles !== null && chevilles < seuils.jambeAssise);
          if (debout) brute = 'debout';
          else if (sol) brute = 'au_sol';
          else if (assise) brute = 'assise';
          else if (jambesVues) brute = this.stable === 'debout' || this.stable === 'assise' ? this.stable : 'assise';
          else {
            // Caméra proche (jambes hors champ) : assise, sauf si les épaules sont nettement montées depuis la position assise.
            const ref = this.epaulesAssise;
            brute = ref && S.y < ref.y - R.monteeDebout * ref.tronc ? 'debout' : this.stable === 'debout' ? 'debout' : 'assise';
            // Debout puis épaules revenues à la hauteur assise : rassis.
            if (ref && this.stable === 'debout' && S.y > ref.y - 0.15 * ref.tronc) brute = 'assise';
          }
          // Référence lissée (une image parasite ne la déplace pas). Mise à jour seulement quand les jambes
          // confirment la position assise : sinon elle suivrait les épaules pendant le lever et le masquerait.
          if (brute === 'assise' && this.stable === 'assise' && jambesVues) {
            const r = this.epaulesAssise;
            this.epaulesAssise = r ? { y: r.y * 0.9 + S.y * 0.1, tronc: r.tronc * 0.9 + tronc * 0.1 } : { y: S.y, tronc };
            this.hanchesLit = this.hanchesLit === null ? H.y : this.hanchesLit * 0.9 + H.y * 0.1;
          }
        }
      } else {
        // Hanches cachées (couverture, bord du lit) : on ne se fie qu'aux épaules.
        const ref = this.epaulesAssise;
        const remontees = this.epaulesCouche !== null && S.y < this.epaulesCouche - R.leveeEpaulesCouche;
        if (ref && S.y < ref.y - R.monteeDebout * ref.tronc) brute = 'debout';
        // Couché et épaules remontées : il s'est assis. Sans cela, la posture « couché » resterait figée.
        else if (this.stable === 'allongee' || this.stable === 'au_sol') brute = remontees ? 'assise' : this.stable;
        else brute = this.stable === 'absent' ? 'assise' : this.stable;
      }
    } else if (this.stable === 'debout' || this.stable === 'au_sol') {
      // Personne perdue juste après une descente rapide → elle est tombée hors champ.
      const h = this.hanchesRecentes;
      const descente = h.length >= 2 && h[h.length - 1].y - h[0].y > 0.18;
      if (descente) this.brusqueA = now;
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

    // Stabilisation par vote : une posture est adoptée quand elle domine sur sa durée de stabilité.
    // Quelques images parasites (bras devant le corps, point mal placé) ne bloquent plus le changement.
    const avant = this.stable;
    if (brute !== this.candidate) {
      this.candidate = brute;
      this.depuis = now;
    }
    this.historique.push({ t: now, p: brute });
    this.historique = this.historique.filter((h) => now - h.t <= 2500);
    const premier = this.historique[0].t;
    const comptes = new Map<PostureCam, number>();
    for (const h of this.historique) comptes.set(h.p, (comptes.get(h.p) ?? 0) + 1);
    for (const [p] of [...comptes].sort((x, y) => y[1] - x[1])) {
      if (p === this.stable) break;
      const duree = REGLAGES.stabilite[p];
      if (now - premier < duree) continue; // pas encore assez d'images
      const fenetre = this.historique.filter((h) => now - h.t <= duree);
      const part = fenetre.filter((h) => h.p === p).length / fenetre.length;
      if (part >= (p === 'absent' ? 0.85 : REGLAGES.majorite)) {
        this.stable = p;
        // Début réel de la nouvelle posture (sert à mesurer la vitesse du redressement).
        this.depuis = fenetre.find((h) => h.p === p)!.t;
        break;
      }
    }
    if (points && angle > REGLAGES.angleAllongeFranc) this.dernierCouche = now;
    this.mouvementsAnormaux(avant, now, points, angle);

    const brusque = this.stable === 'au_sol' && now - this.brusqueA < 4000;
    this.surMesure({ posture: this.stable, brute, points, mouvement: this.energie, agitation, angle, brusque });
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
