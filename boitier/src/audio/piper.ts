// Synthèse vocale neuronale Piper, 100 % locale dans le navigateur :
// espeak-ng (wasm) transforme le texte en phonèmes, puis le modèle de voix (ONNX) produit le son.
// Aucun appel réseau : les voix sont servies par le boîtier lui-même (dossier /voix).
import * as ort from 'onnxruntime-web/wasm';

export interface VoixPiper {
  id: string;
  nom: string;
  genre: 'F' | 'M';
  modele: string;
  /** Pour les modèles à plusieurs locuteurs. */
  locuteur?: number;
  description: string;
}

export const VOIX_PIPER: VoixPiper[] = [
  { id: 'camille', nom: 'Camille', genre: 'F', modele: 'fr_FR-siwis-medium', description: 'Femme · voix claire et douce' },
  { id: 'jessica', nom: 'Jessica', genre: 'F', modele: 'fr_FR-upmc-medium', locuteur: 0, description: 'Femme · voix posée' },
  { id: 'tom', nom: 'Tom', genre: 'M', modele: 'fr_FR-tom-medium', description: 'Homme · voix chaleureuse' },
  { id: 'pierre', nom: 'Pierre', genre: 'M', modele: 'fr_FR-upmc-medium', locuteur: 1, description: 'Homme · voix calme' },
  { id: 'gilles', nom: 'Gilles', genre: 'M', modele: 'fr_FR-gilles-low', description: 'Homme · plus léger, plus rapide' },
];

export const voixPiperParId = (id: string) => VOIX_PIPER.find((v) => v.id === id) ?? VOIX_PIPER[0];

interface ConfigVoix {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: { noise_scale: number; length_scale: number; noise_w: number };
  speaker_id_map?: Record<string, number>;
}

interface Modele {
  session: ort.InferenceSession;
  config: ConfigVoix;
  /** Une seule inférence à la fois par modèle. */
  file: Promise<unknown>;
}

// Plusieurs cœurs si la page est isolée (en-têtes COOP/COEP du serveur du boîtier).
ort.env.wasm.wasmPaths = '/ort/';
ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;

// ───────────── Phonèmes (espeak-ng) ─────────────

interface ModulePhonemes {
  callMain(args: string[]): void;
}
type CreerPhonemiseur = (o: { print: (d: string) => void; printErr: (d: string) => void; locateFile: (u: string) => string }) => Promise<ModulePhonemes>;

let phonemiseur: Promise<{ m: ModulePhonemes; sortie: { cb: ((ids: number[]) => void) | null } }> | null = null;

function chargerScript(src: string) {
  return new Promise<void>((ok, ko) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => ok();
    s.onerror = () => ko(new Error(`Impossible de charger ${src}`));
    document.head.appendChild(s);
  });
}

function phonemiseurPret() {
  phonemiseur ??= (async () => {
    await chargerScript('/piper/piper_phonemize.js');
    const creer = (window as unknown as { createPiperPhonemize: CreerPhonemiseur }).createPiperPhonemize;
    const sortie: { cb: ((ids: number[]) => void) | null } = { cb: null };
    const m = await creer({
      print: (d) => sortie.cb?.(JSON.parse(d).phoneme_ids),
      printErr: () => {},
      locateFile: (u) => `/piper/${u}`,
    });
    return { m, sortie };
  })().catch((e) => {
    phonemiseur = null;
    throw e;
  });
  return phonemiseur;
}

async function phonemes(texte: string, langue: string): Promise<number[][]> {
  const { m, sortie } = await phonemiseurPret();
  const res: number[][] = [];
  sortie.cb = (ids) => res.push(ids);
  try {
    m.callMain(['-l', langue, '--input', JSON.stringify([{ text: texte }]), '--espeak_data', '/espeak-ng-data']);
  } finally {
    sortie.cb = null;
  }
  return res;
}

// ───────────── Modèles de voix ─────────────

const modeles = new Map<string, Promise<Modele>>();

function modele(nom: string) {
  let p = modeles.get(nom);
  if (!p) {
    p = (async () => {
      const [config, binaire] = await Promise.all([
        fetch(`/voix/${nom}.onnx.json`).then((r) => {
          if (!r.ok) throw new Error(`Voix ${nom} absente (npm run voix)`);
          return r.json() as Promise<ConfigVoix>;
        }),
        fetch(`/voix/${nom}.onnx`).then((r) => {
          if (!r.ok) throw new Error(`Voix ${nom} absente (npm run voix)`);
          return r.arrayBuffer();
        }),
      ]);
      const session = await ort.InferenceSession.create(new Uint8Array(binaire), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      return { session, config, file: Promise.resolve() };
    })();
    p.catch(() => modeles.delete(nom));
    modeles.set(nom, p);
  }
  return p;
}

/** Texte → ce qu'espeak lit bien. */
const normaliser = (t: string) =>
  t
    .replace(/Alad[’']?2/gi, 'Alad deux')
    .replace(/[’]/g, "'")
    .replace(/[«»“”"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export interface Son {
  pcm: Float32Array;
  frequence: number;
}

/** Produit le son d'une phrase. `vitesse` > 1 parle plus vite. */
export async function synthetiser(texte: string, v: VoixPiper, vitesse = 1): Promise<Son> {
  const mod = await modele(v.modele);
  const groupes = await phonemes(normaliser(texte), mod.config.espeak.voice);
  const { noise_scale, length_scale, noise_w } = mod.config.inference;
  const morceaux: Float32Array[] = [];
  for (const ids of groupes) {
    if (!ids.length) continue;
    const feeds: Record<string, ort.Tensor> = {
      input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
      scales: new ort.Tensor('float32', Float32Array.from([noise_scale, length_scale / vitesse, noise_w]), [3]),
    };
    if (mod.config.speaker_id_map && Object.keys(mod.config.speaker_id_map).length) {
      feeds.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(v.locuteur ?? 0)]), [1]);
    }
    const tour = mod.file.then(() => mod.session.run(feeds));
    mod.file = tour.catch(() => {});
    const sortie = await tour;
    morceaux.push(sortie.output.data as Float32Array);
  }
  const total = morceaux.reduce((n, m) => n + m.length, 0);
  const pcm = new Float32Array(total);
  let i = 0;
  for (const m of morceaux) {
    pcm.set(m, i);
    i += m.length;
  }
  return { pcm, frequence: mod.config.audio.sample_rate };
}

/** Charge le phonémiseur et les modèles, puis fait une petite synthèse pour que la première vraie phrase parte vite. */
export async function prechauffer(voix: VoixPiper[]) {
  await phonemiseurPret();
  await Promise.all([...new Set(voix.map((v) => v.modele))].map((m) => modele(m)));
  await synthetiser('Bonsoir.', voix[0]);
}

// ───────────── Lecture ─────────────

let ctx: AudioContext | null = null;
let enCours: { source: AudioBufferSourceNode; fin: () => void } | null = null;

export function debloquerAudio() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
}

export function jouer(son: Son): Promise<void> {
  debloquerAudio();
  const c = ctx!;
  return new Promise((ok) => {
    const buf = c.createBuffer(1, son.pcm.length, son.frequence);
    buf.copyToChannel(son.pcm as Float32Array<ArrayBuffer>, 0);
    const source = c.createBufferSource();
    source.buffer = buf;
    // Léger gain : plus audible sur un petit haut-parleur.
    const gain = c.createGain();
    gain.gain.value = 1.15;
    source.connect(gain).connect(c.destination);
    const fin = () => {
      if (enCours?.source === source) enCours = null;
      ok();
    };
    source.onended = fin;
    enCours = { source, fin };
    source.start();
  });
}

export function arreter() {
  const e = enCours;
  enCours = null;
  if (!e) return;
  try {
    e.source.stop();
  } catch {
    /* déjà fini */
  }
  e.fin();
}
