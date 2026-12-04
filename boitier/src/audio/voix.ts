// Voix du boîtier : synthèse neuronale Piper (locale, plusieurs voix au choix),
// avec repli sur une voix du système INSTALLÉE SUR L'APPAREIL. Les voix « en ligne » de Chrome
// (ex. « Google français ») enverraient à un serveur le nom du patient et les conseils tirés de son dossier :
// elles sont exclues. Sans voix locale, le boîtier n'affiche que les sous-titres.
import { VOIX_PIPER, arreter, debloquerAudio, jouer, prechauffer, synthetiser, voixPiperParId, type Son } from './piper';

export type Moteur = 'piper' | 'systeme';

export interface ReglagesVoix {
  moteur: Moteur;
  /** Voix Piper d'Alad'2. */
  piper: string;
  /** Voix Piper des messages de l'infirmière. */
  piperSoignant: string;
  /** Voix du système (voiceURI), pour le moteur « système ». */
  voix: string;
  debit: number;
  hauteur: number;
}

const CLE = 'alad2:voix:v2';
export const reglagesParDefaut: ReglagesVoix = { moteur: 'piper', piper: 'camille', piperSoignant: 'tom', voix: '', debit: 0.95, hauteur: 1 };

export function lireReglages(): ReglagesVoix {
  try {
    return { ...reglagesParDefaut, ...JSON.parse(localStorage.getItem(CLE) ?? '{}') };
  } catch {
    return reglagesParDefaut;
  }
}
export const ecrireReglages = (r: ReglagesVoix) => localStorage.setItem(CLE, JSON.stringify(r));

export { VOIX_PIPER };

// ───────────── État du moteur Piper ─────────────

export type EtatPiper = 'inactif' | 'chargement' | 'pret' | 'erreur';
let etatPiper: EtatPiper = 'inactif';
let erreurPiper = '';
const abonnes = new Set<(e: EtatPiper) => void>();
const changer = (e: EtatPiper) => {
  etatPiper = e;
  abonnes.forEach((f) => f(e));
};
export const lireEtatPiper = () => ({ etat: etatPiper, erreur: erreurPiper });
export function surEtatPiper(f: (e: EtatPiper) => void) {
  abonnes.add(f);
  return () => abonnes.delete(f);
}

/** À appeler au clic d'activation : débloque l'audio et charge les voix choisies. */
export async function preparer(r: ReglagesVoix) {
  debloquerAudio();
  const v = voixSysteme(r, false);
  if (v) {
    try {
      const u = new SpeechSynthesisUtterance('');
      u.voice = v;
      speechSynthesis.speak(u);
    } catch {
      /* pas de synthèse système */
    }
  }
  if (r.moteur !== 'piper') return;
  if (etatPiper !== 'pret') changer('chargement');
  try {
    await prechauffer([voixPiperParId(r.piper), voixPiperParId(r.piperSoignant)]);
    erreurPiper = '';
    changer('pret');
  } catch (e) {
    erreurPiper = e instanceof Error ? e.message : String(e);
    console.warn('Piper indisponible :', e);
    changer('erreur');
  }
}

// ───────────── Voix du système (repli) ─────────────

/** Voix françaises installées sur l'appareil (jamais de voix en ligne). */
export function voixFrancaises(): SpeechSynthesisVoice[] {
  if (!('speechSynthesis' in window)) return [];
  return speechSynthesis
    .getVoices()
    .filter((v) => v.localService && v.lang.toLowerCase().startsWith('fr'))
    .sort((a, b) => score(b) - score(a));
}
const score = (v: SpeechSynthesisVoice) =>
  (/premium|enhanced|amélior|natural|neural/i.test(v.name) ? 4 : 0) + (/amélie|thomas|audrey|aurélie|marie|daniel/i.test(v.name) ? 2 : 0) + (v.lang === 'fr-FR' ? 1 : 0);

function voixSysteme(r: ReglagesVoix, soignant: boolean): SpeechSynthesisVoice | undefined {
  const liste = voixFrancaises();
  const principale = liste.find((v) => v.voiceURI === r.voix) ?? liste[0];
  return soignant ? (liste.find((v) => v !== principale) ?? principale) : principale;
}

function direSysteme(texte: string, r: ReglagesVoix, soignant: boolean): Promise<void> {
  return new Promise((ok) => {
    const v = 'speechSynthesis' in window ? voixSysteme(r, soignant) : undefined;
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

// ───────────── Parler ─────────────

const decouper = (t: string) =>
  (t.match(/[^.!?…]+[.!?…]*/g) ?? [t]).map((x) => x.trim()).filter(Boolean);

/**
 * Dit un texte phrase par phrase. La phrase suivante est calculée pendant que la précédente est jouée,
 * pour qu'il n'y ait pas de blanc. `annule()` permet de couper net (interruption par le multiplexe).
 */
export async function parler(texte: string, r: ReglagesVoix, o: { soignant?: boolean; annule: () => boolean }): Promise<void> {
  const phrases = decouper(texte);
  if (!phrases.length) return;
  if (r.moteur === 'piper' && etatPiper !== 'erreur') {
    const v = voixPiperParId(o.soignant ? r.piperSoignant : r.piper);
    let dites = 0;
    try {
      let suivante: Promise<Son> = synthetiser(phrases[0], v, r.debit);
      for (let i = 0; i < phrases.length; i++) {
        const son = await suivante;
        if (o.annule()) return;
        if (i + 1 < phrases.length) {
          suivante = synthetiser(phrases[i + 1], v, r.debit);
          suivante.catch(() => {});
        }
        await jouer(son);
        dites++;
        if (o.annule()) return;
      }
      return;
    } catch (e) {
      console.warn('Piper : repli sur la voix du système', e);
      erreurPiper = e instanceof Error ? e.message : String(e);
      changer('erreur');
      phrases.splice(0, dites);
    }
  }
  for (const ph of phrases) {
    if (o.annule()) return;
    await direSysteme(ph, r, !!o.soignant);
  }
}

export function taire() {
  arreter();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
