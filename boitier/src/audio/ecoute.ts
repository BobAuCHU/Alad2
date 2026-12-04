// Écoute du patient : Web Speech API (Chrome), SUR L'APPAREIL UNIQUEMENT.
// La voix d'un patient est une donnée de santé : on ne laisse jamais Chrome l'envoyer à un service en ligne.
// Sans reconnaissance sur l'appareil, le micro reste coupé et on répond avec les boutons de secours.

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

type OptionsLocales = { langs: string[]; processLocally: boolean };
type CtorStatique = {
  available?: (o: OptionsLocales) => Promise<string>;
  install?: (o: OptionsLocales) => Promise<boolean>;
};

/** Reconnaissance sur l'appareil (Chrome récent, pack de langue français) : vérifiée une fois. */
let surAppareil = false;
let verification: Promise<boolean> | null = null;
export function verifierSurAppareil(): Promise<boolean> {
  verification ??= (async () => {
    try {
      const C = Ctor() as unknown as CtorStatique | undefined;
      if (!C?.available) return false;
      const o: OptionsLocales = { langs: ['fr-FR'], processLocally: true };
      let dispo = await C.available(o);
      // Pack de langue à télécharger : on l'installe (seul le modèle est téléchargé, aucune donnée n'est envoyée).
      if ((dispo === 'downloadable' || dispo === 'downloading') && C.install && (await C.install(o))) dispo = await C.available(o);
      return dispo === 'available';
    } catch {
      return false;
    }
  })().then((ok) => (surAppareil = ok));
  return verification;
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
  'hors-appareil': 'Reconnaissance vocale sur l’appareil indisponible : micro coupé, rien n’est envoyé en ligne',
  'language-not-supported': 'Français non disponible sur l’appareil : micro coupé',
  'no-speech': 'Rien entendu',
  'audio-capture': 'Aucun micro détecté',
  aborted: 'Écoute interrompue',
  'non-supporte': 'Reconnaissance vocale non disponible (utilisez Chrome)',
};

export const messageErreur = (code: string) => MESSAGES[code] ?? `Erreur micro (${code})`;

/** Démarre l'écoute ; renvoie une fonction pour l'arrêter. */
export function ecouter(r: RappelsEcoute, dureeMaxMs = 9000): () => void {
  const C = Ctor();
  if (!C || !surAppareil) {
    // Jamais de reconnaissance en ligne. On laisse quand même le temps de répondre avec les boutons de secours.
    r.erreur(C ? 'hors-appareil' : 'non-supporte');
    const t = setTimeout(r.fin, dureeMaxMs);
    return () => clearTimeout(t);
  }
  const rec = new C();
  rec.lang = 'fr-FR';
  rec.processLocally = true; // Chrome refuse alors de passer par ses serveurs.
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
