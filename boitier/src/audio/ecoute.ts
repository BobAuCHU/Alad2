// Écoute du patient : reconnaissance vocale Vosk (Kaldi compilé en WebAssembly), SUR L'APPAREIL UNIQUEMENT.
// Le modèle français est servi par le boîtier lui-même (boitier/public/vosk, téléchargé une fois à l'installation).
// Aucun service de reconnaissance en ligne (ni Google, ni Chrome) n'est sollicité : la voix d'un patient est une donnée de santé.
// Sans modèle, le micro reste coupé et on répond avec les boutons de secours.
import { createModel, type KaldiRecognizer, type Model } from 'vosk-browser';

const MODELE = '/vosk/model.tar.gz';
/** Silence après la dernière parole : au-delà, la phrase est considérée comme terminée. */
const DELAI_FIN_MS = 1000;

let modele: Model | null = null;
let surAppareil = false;
let verification: Promise<boolean> | null = null;

/** Charge le modèle français local, une seule fois. */
export function verifierSurAppareil(): Promise<boolean> {
  verification ??= (async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') return false;
      const m = await createModel(MODELE);
      modele = m;
      return m.ready;
    } catch (e) {
      console.warn('Reconnaissance vocale locale indisponible :', e);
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
  'not-allowed': 'Micro refusé – autorisez-le dans le navigateur',
  'service-not-allowed': 'Micro refusé – autorisez-le dans le navigateur',
  'hors-appareil': 'Reconnaissance vocale locale indisponible (modèle français absent) : micro coupé, rien n’est envoyé en ligne',
  'no-speech': 'Rien entendu',
  'audio-capture': 'Aucun micro détecté',
  aborted: 'Écoute interrompue',
  'non-supporte': 'Reconnaissance vocale non disponible sur ce navigateur : micro coupé',
};

export const messageErreur = (code: string) => MESSAGES[code] ?? `Erreur micro (${code})`;

/** Démarre l'écoute ; renvoie une fonction pour l'arrêter sans rien envoyer. */
export function ecouter(r: RappelsEcoute, dureeMaxMs = 9000): () => void {
  if (!modele || !surAppareil) {
    // Jamais de reconnaissance en ligne. On laisse quand même le temps de répondre avec les boutons de secours.
    r.erreur('hors-appareil');
    const t = setTimeout(r.fin, dureeMaxMs);
    return () => clearTimeout(t);
  }
  const m = modele;

  let fini = false;
  let finalEnvoye = false;
  let attenteFinale = false;
  let dernierInterim = '';
  let flux: MediaStream | null = null;
  let contexte: AudioContext | null = null;
  let noeud: ScriptProcessorNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let rec: KaldiRecognizer | null = null;
  let secours: ReturnType<typeof setTimeout> | undefined;

  /** Coupe le micro : on n'envoie plus d'audio au moteur. */
  const couperMicro = () => {
    if (noeud) noeud.onaudioprocess = null;
    source?.disconnect();
    noeud?.disconnect();
    source = null;
    noeud = null;
    flux?.getTracks().forEach((t) => t.stop());
    flux = null;
    void contexte?.close().catch(() => {});
    contexte = null;
  };

  const liberer = () => {
    clearTimeout(garde);
    clearTimeout(secours);
    couperMicro();
    try {
      rec?.remove();
    } catch {
      /* rien */
    }
    rec = null;
  };

  const envoyerFinal = (texte: string) => {
    const t = texte.trim();
    if (!finalEnvoye && t) {
      finalEnvoye = true;
      r.final(t.charAt(0).toUpperCase() + t.slice(1));
    }
  };

  const terminer = () => {
    if (fini) return;
    fini = true;
    if (!finalEnvoye && dernierInterim) envoyerFinal(dernierInterim);
    liberer();
    r.fin();
  };

  /** Temps écoulé : on demande au moteur le texte restant, puis on termine. */
  const arreterAvecTexte = () => {
    if (fini) return;
    attenteFinale = true;
    couperMicro();
    try {
      rec?.retrieveFinalResult();
    } catch {
      /* le délai de secours s'en charge */
    }
    secours = setTimeout(terminer, 800);
  };

  const garde = setTimeout(arreterAvecTexte, dureeMaxMs);

  void (async () => {
    try {
      flux = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
    } catch (e) {
      if (fini) return;
      const refuse = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      r.erreur(refuse ? 'not-allowed' : 'audio-capture');
      terminer();
      return;
    }
    if (fini) {
      flux.getTracks().forEach((t) => t.stop());
      flux = null;
      return;
    }

    contexte = new AudioContext();
    const taux = contexte.sampleRate;
    rec = new m.KaldiRecognizer(taux);
    rec.on('partialresult', (msg) => {
      if (fini || msg.event !== 'partialresult') return;
      const texte = msg.result.partial.trim();
      if (!texte) return;
      dernierInterim = texte;
      r.interim(texte);
    });
    rec.on('result', (msg) => {
      if (fini || msg.event !== 'result') return;
      const texte = msg.result.text.trim();
      if (texte) {
        // Phrase reconnue : écoute terminée, comme une reconnaissance en un seul énoncé.
        envoyerFinal(texte);
        terminer();
      } else if (attenteFinale) {
        terminer();
      }
    });
    rec.on('error', (msg) => {
      if (fini || msg.event !== 'error') return;
      r.erreur('aborted');
      terminer();
    });

    // Le moteur attend des blocs audio à 16 kHz ou au taux du micro : il rééchantillonne lui-même.
    source = contexte.createMediaStreamSource(flux);
    noeud = contexte.createScriptProcessor(4096, 1, 1);
    noeud.onaudioprocess = (ev) => {
      if (!rec || fini) return;
      try {
        rec.acceptWaveformFloat(ev.inputBuffer.getChannelData(0).slice(), taux);
      } catch {
        /* un bloc raté n'interrompt pas l'écoute */
      }
    };
    source.connect(noeud);
    // Chrome ne déclenche onaudioprocess que si le nœud est relié à la sortie ; il ne produit aucun son.
    noeud.connect(contexte.destination);
  })();

  return () => {
    // Arrêt volontaire (ex. bouton de secours) : on n'envoie rien.
    if (fini) return;
    fini = true;
    liberer();
  };
}
