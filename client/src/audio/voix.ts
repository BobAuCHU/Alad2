// Synthèse vocale du boîtier : voix installées sur l'appareil UNIQUEMENT.
// Les voix « en ligne » de Chrome (ex. « Google français ») envoient le texte à un serveur : nom du patient,
// conseils tirés du dossier, messages de l'infirmière… Elles sont exclues. Sans voix locale : sous-titres seuls.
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

/** Voix françaises installées sur l'appareil (jamais de voix en ligne). */
export function voixFrancaises(): SpeechSynthesisVoice[] {
  if (!('speechSynthesis' in window)) return [];
  return speechSynthesis
    .getVoices()
    .filter((v) => v.localService && v.lang.toLowerCase().startsWith('fr'))
    .sort((a, b) => score(b) - score(a));
}

// Les voix « naturelles » sonnent mieux : on les préfère par défaut.
const score = (v: SpeechSynthesisVoice) =>
  (/premium|enhanced|amélior|natural|neural/i.test(v.name) ? 4 : 0) +
  (/amélie|thomas|audrey|aurélie|marie|daniel/i.test(v.name) ? 2 : 0) +
  (v.lang === 'fr-FR' ? 1 : 0);

export function voixDuReglage(r: ReglagesVoix): SpeechSynthesisVoice | undefined {
  const liste = voixFrancaises();
  return liste.find((v) => v.voiceURI === r.voix) ?? liste[0];
}

/** Voix de l'infirmière (messages tapés) : une autre voix locale que celle d'Alad'2 si possible. */
export function voixSoignant(r: ReglagesVoix): SpeechSynthesisVoice | undefined {
  const principale = voixDuReglage(r);
  return voixFrancaises().find((v) => v !== principale) ?? principale;
}

/** Dit une phrase ; résout quand elle est finie (ou interrompue). */
export function dire(texte: string, r: ReglagesVoix, voix?: SpeechSynthesisVoice): Promise<void> {
  return new Promise((ok) => {
    if (!('speechSynthesis' in window)) return ok();
    const v = voix ?? voixDuReglage(r);
    // Pas de voix locale : on ne laisse pas Chrome choisir une voix en ligne. Temps de lecture des sous-titres.
    if (!v) {
      setTimeout(ok, 1200 + texte.length * 60);
      return;
    }
    const u = new SpeechSynthesisUtterance(texte);
    u.lang = 'fr-FR';
    u.voice = v;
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

/** Débloque la synthèse (Chrome exige un clic), avec une voix locale seulement. */
export function debloquerVoix(r: ReglagesVoix) {
  const v = voixDuReglage(r);
  if (!v) return;
  try {
    const u = new SpeechSynthesisUtterance('');
    u.voice = v;
    speechSynthesis.speak(u);
  } catch {
    /* rien */
  }
}

export function taire() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
