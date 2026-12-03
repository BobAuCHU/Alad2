// Synthèse vocale du boîtier : voix du système (macOS : sur l'appareil, sans Internet), choisie par l'équipe.
export interface ReglagesVoix {
  voix: string; // voiceURI
  debit: number;
  hauteur: number;
}

const CLE = 'alad2:voix';
export const reglagesParDefaut: ReglagesVoix = { voix: '', debit: 0.92, hauteur: 1 };

export function lireReglages(): ReglagesVoix {
  try {
    return { ...reglagesParDefaut, ...JSON.parse(localStorage.getItem(CLE) ?? '{}') };
  } catch {
    return reglagesParDefaut;
  }
}
export const ecrireReglages = (r: ReglagesVoix) => localStorage.setItem(CLE, JSON.stringify(r));

/** Voix françaises disponibles, les voix locales (sur l'appareil) d'abord. */
export function voixFrancaises(): SpeechSynthesisVoice[] {
  if (!('speechSynthesis' in window)) return [];
  return speechSynthesis
    .getVoices()
    .filter((v) => v.lang.toLowerCase().startsWith('fr'))
    .sort((a, b) => Number(b.localService) - Number(a.localService) || score(b) - score(a));
}

// Les voix « naturelles » sonnent mieux : on les préfère par défaut.
const score = (v: SpeechSynthesisVoice) =>
  (/premium|enhanced|amélior|natural|neural/i.test(v.name) ? 4 : 0) +
  (/amélie|thomas|audrey|aurélie|marie|daniel|google/i.test(v.name) ? 2 : 0) +
  (v.lang === 'fr-FR' ? 1 : 0);

export function voixDuReglage(r: ReglagesVoix): SpeechSynthesisVoice | undefined {
  const liste = voixFrancaises();
  return liste.find((v) => v.voiceURI === r.voix) ?? liste[0];
}

/** Voix de l'infirmière (messages tapés) : une autre voix que celle d'Alad'2 si possible. */
export function voixSoignant(r: ReglagesVoix): SpeechSynthesisVoice | undefined {
  const principale = voixDuReglage(r);
  return voixFrancaises().find((v) => v !== principale) ?? principale;
}

/** Dit une phrase ; résout quand elle est finie (ou interrompue). */
export function dire(texte: string, r: ReglagesVoix, voix?: SpeechSynthesisVoice): Promise<void> {
  return new Promise((ok) => {
    if (!('speechSynthesis' in window)) return ok();
    const u = new SpeechSynthesisUtterance(texte);
    u.lang = 'fr-FR';
    const v = voix ?? voixDuReglage(r);
    if (v) u.voice = v;
    u.rate = r.debit;
    u.pitch = r.hauteur;
    let fini = false;
    const fin = () => {
      if (fini) return;
      fini = true;
      clearTimeout(garde);
      ok();
    };
    u.onend = fin;
    u.onerror = fin;
    // Chrome perd parfois l'événement de fin : garde-fou selon la longueur du texte.
    const garde = setTimeout(fin, 2500 + texte.length * 95);
    speechSynthesis.speak(u);
  });
}

export function taire() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
