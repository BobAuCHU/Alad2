// Écoute du patient : Web Speech API (Chrome). Sur l'appareil si Chrome le propose, sinon via Internet
// → boutons de secours toujours visibles.

type SR = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

const Ctor = (): (new () => SR) | undefined => {
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

export const reconnaissanceDispo = () => !!Ctor();

/** Reconnaissance sur l'appareil (Chrome récent, pack de langue installé) : vérifiée une fois. */
let surAppareil = false;
export async function verifierSurAppareil(): Promise<boolean> {
  try {
    const C = Ctor() as unknown as { available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> };
    if (C?.available) surAppareil = (await C.available({ langs: ['fr-FR'], processLocally: true })) === 'available';
  } catch {
    surAppareil = false;
  }
  return surAppareil;
}
export const ecouteSurAppareil = () => surAppareil;

export interface RappelsEcoute {
  interim: (texte: string) => void;
  final: (texte: string) => void;
  erreur: (code: string) => void;
  fin: () => void;
}

const MESSAGES: Record<string, string> = {
  'not-allowed': 'Micro refusé – autorisez-le dans Chrome',
  'service-not-allowed': 'Micro refusé – autorisez-le dans Chrome',
  network: 'Pas d’Internet pour la reconnaissance vocale',
  'no-speech': 'Rien entendu',
  'audio-capture': 'Aucun micro détecté',
  aborted: 'Écoute interrompue',
  'non-supporte': 'Reconnaissance vocale non disponible (utilisez Chrome)',
};

export const messageErreur = (code: string) => MESSAGES[code] ?? `Erreur micro (${code})`;

/** Démarre l'écoute ; renvoie une fonction pour l'arrêter. */
export function ecouter(r: RappelsEcoute, dureeMaxMs = 9000): () => void {
  const C = Ctor();
  if (!C) {
    r.erreur('non-supporte');
    r.fin();
    return () => {};
  }
  const rec = new C();
  rec.lang = 'fr-FR';
  if (surAppareil) rec.processLocally = true;
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let termine = false;
  let finalEnvoye = false;
  let dernierInterim = '';

  rec.onresult = (e) => {
    let interim = '';
    let final = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) final += res[0].transcript;
      else interim += res[0].transcript;
    }
    if (interim) {
      dernierInterim = interim;
      r.interim(interim);
    }
    if (final && !finalEnvoye) {
      finalEnvoye = true;
      r.final(final.trim());
    }
  };
  rec.onerror = (e) => r.erreur(e.error);
  rec.onend = () => {
    if (termine) return;
    termine = true;
    clearTimeout(garde);
    // Si Chrome coupe avant le résultat final, on garde le dernier texte entendu.
    if (!finalEnvoye && dernierInterim) {
      finalEnvoye = true;
      r.final(dernierInterim.trim());
    }
    r.fin();
  };
  const garde = setTimeout(() => {
    try {
      rec.stop();
    } catch {
      /* rien */
    }
  }, dureeMaxMs);
  try {
    rec.start();
  } catch {
    r.erreur('aborted');
    termine = true;
    r.fin();
  }
  return () => {
    // Arrêt volontaire (ex. bouton de secours) : on n'envoie rien.
    termine = true;
    clearTimeout(garde);
    try {
      rec.abort();
    } catch {
      /* rien */
    }
  };
}
