// État du multiplexe : toutes les chambres, en mémoire. Les boîtiers envoient ce que voit leur capteur
// et ce que dit le patient ; ici on décide des alertes et de ce que répond Alad'2.
import type { Server } from 'socket.io';
import type {
  Chambre,
  CouleurAlerte,
  EtatGlobal,
  EvtJournal,
  Intention,
  MesureBoitier,
  MouvementBoitier,
  NoteSoignant,
  Notification,
  Parole,
  Patient,
  PostureBoitier,
  RaisonAlerte,
  RapportChute,
  Replique,
  VueBoitier,
} from '../../shared/types';
import { ONGLETS_TRACES, type OngletTrace } from '../../shared/types';
import { INTENTION_PRIORITAIRE, LIBELLE_INTENTION, detecterIntention } from '../../shared/intentions';
import { MOUVEMENT } from '../../shared/alertes';
import { evaluerRisque } from './risque';
import { lireDataset, notesInitiales } from './dataset';
import * as A from './assistant';

export const heure = (t = Date.now()) =>
  new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

const duree = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`);

type Contexte = 'intention' | 'chute' | 'libre';

interface Interne {
  ch: Omit<Chambre, 'risque' | 'analyseBoitier'>;
  patient: Patient;
  minuteurs: Set<NodeJS.Timeout>;
  attente?: { id: number; contexte: Contexte };
  suggestion?: Intention;
  relances: number;
  etapeChute: number;
  calme?: NodeJS.Timeout;
  /** Minuteurs de la situation du dataset en cours de lecture. */
  scenario: NodeJS.Timeout[];
  /** Nombre de personnes dans la chambre, tel que compté par le boîtier. */
  personnes?: number;
}

const LIBELLE_POSTURE: Record<PostureBoitier, string> = {
  absent: 'hors champ',
  allongee: 'allongé',
  assise: 'assis au bord du lit',
  debout: 'debout',
  au_sol: 'au sol',
};

export type Simulation = 'agite' | 'assis' | 'debout' | 'chute' | 'couche' | 'instable';

export class Clinique {
  private chambres = new Map<string, Interne>();
  private notifications: Notification[] = [];
  private source = '';
  private seq = 1;
  private diffusionPrevue = false;

  private constructor(private io: Server) {}

  static async creer(io: Server) {
    const c = new Clinique(io);
    await c.reset();
    return c;
  }

  // ───────────── Outils ─────────────

  private id = () => this.seq++;

  private r(n: string) {
    return this.chambres.get(n);
  }

  /** Diffuse l'état complet (regroupé : un seul envoi par tour de boucle). */
  diffuser() {
    if (this.diffusionPrevue) return;
    this.diffusionPrevue = true;
    setImmediate(() => {
      this.diffusionPrevue = false;
      // Le dossier complet ne part qu'aux postes infirmiers ; chaque boîtier ne reçoit que sa chambre.
      this.io.to('multiplexe').emit('state', this.vue());
      for (const n of this.chambres.keys()) this.io.to(`boitier:${n}`).emit('boitier:vue', this.vueBoitier(n));
    });
  }

  private plus(r: Interne, ms: number, f: () => void) {
    const t = setTimeout(() => {
      r.minuteurs.delete(t);
      f();
    }, ms);
    r.minuteurs.add(t);
  }

  private annulerMinuteurs(r: Interne) {
    r.minuteurs.forEach(clearTimeout);
    r.minuteurs.clear();
    if (r.calme) clearTimeout(r.calme);
    r.calme = undefined;
  }

  private journal(r: Interne, type: string, texte: string, couleur?: EvtJournal['couleur']) {
    r.ch.journal.push({ id: this.id(), at: Date.now(), heure: heure(), type, texte, couleur });
    if (r.ch.journal.length > 200) r.ch.journal.shift();
  }

  /** Registre des accès : heure, poste et action, jamais le contenu. */
  private tracer(r: Interne, poste: string, action: string) {
    const t = Date.now();
    r.ch.acces.push({ id: this.id(), at: t, heure: heure(t), poste, action });
    if (r.ch.acces.length > 300) r.ch.acces.shift();
  }

  private notifier(r: Interne, n: Omit<Notification, 'id' | 'at' | 'chambre'>) {
    this.notifications.push({ ...n, id: this.id(), at: Date.now(), chambre: r.ch.numero });
    if (this.notifications.length > 40) this.notifications.shift();
  }

  private replique(r: Interne, de: Replique['de'], texte: string) {
    r.ch.dialogue.push({ id: this.id(), de, texte, heure: heure() });
    if (r.ch.dialogue.length > 60) r.ch.dialogue.shift();
  }

  /** Demande au boîtier de la chambre de parler (et éventuellement d'écouter la réponse). */
  private dire(r: Interne, texte: string, o: { ecouter?: Contexte; interrompre?: boolean } = {}) {
    const p: Parole = { id: this.id(), chambre: r.ch.numero, texte, ecouter: !!o.ecouter, interrompre: o.interrompre };
    if (o.ecouter) r.attente = { id: p.id, contexte: o.ecouter };
    else if (o.interrompre) r.attente = undefined;
    this.replique(r, 'alad', texte);
    this.io.to(`boitier:${r.ch.numero}`).emit('boitier:dire', p);
    return p.id;
  }

  /**
   * Lève ou aggrave l'alerte d'une chambre. « J'y vais » reste acquis jusqu'à la prise en charge :
   * l'infirmière n'a pas à recliquer si la situation s'aggrave, elle voit seulement la nouvelle raison.
   */
  private alerter(r: Interne, couleur: CouleurAlerte, titre: string, raison: RaisonAlerte, nouvelle = false, notifierAlerte = true) {
    const rang = { jaune: 1, orange: 2, rouge: 3 };
    const monte = nouvelle || !r.ch.alerte || rang[couleur] > rang[r.ch.alerte];
    if (monte || r.ch.alerte !== couleur) r.ch.alerteDepuis = Date.now();
    r.ch.alerte = couleur;
    r.ch.alerteTitre = titre;
    r.ch.alerteRaison = raison;
    if (monte && notifierAlerte) {
      this.notifier(r, {
        couleur,
        raison,
        intention: r.ch.intention,
        titre,
        detail: r.ch.soignantEnRoute ? 'Infirmière déjà en route' : undefined,
      });
    }
  }

  private remettreAuCalme(r: Interne) {
    this.annulerMinuteurs(r);
    Object.assign(r.ch, {
      statut: 'repos',
      alerte: undefined,
      alerteTitre: undefined,
      alerteRaison: undefined,
      alerteDepuis: undefined,
      soignantEnRoute: false,
      soignantEnRouteAt: undefined,
      intention: undefined,
      intentionTexte: undefined,
      question: false,
      lumiere: false,
      chuteEnCours: undefined,
    });
    r.attente = undefined;
    r.relances = 0;
    r.etapeChute = 0;
  }

  // ───────────── Vue diffusée ─────────────

  vue(): EtatGlobal {
    return {
      serverNow: Date.now(),
      etablissement: 'Clinique Pasteur',
      service: 'Prévention des chutes · nuit',
      dataset: this.source,
      patients: [...this.chambres.values()].map((r) => r.patient),
      chambres: [...this.chambres.values()].map((r) => ({
        ...r.ch,
        risque: this.risque(r),
        analyseBoitier: this.analyseBoitier(r),
      })),
      notifications: this.notifications.slice(-12),
    };
  }

  /** Vue minimale pour le boîtier d'une chambre. */
  vueBoitier(n: string): VueBoitier | null {
    const r = this.r(n);
    if (!r) return null;
    const { numero, statut, alerte, lumiere, visite, visiteAuto, soignantEnRoute, arme } = r.ch;
    const { civilite, nom, dossier } = r.patient;
    return {
      serverNow: Date.now(),
      chambre: { numero, statut, alerte, lumiere, visite, visiteAuto, soignantEnRoute, arme },
      patient: { civilite, nom, sexe: dossier.sexe },
      chambres: [...this.chambres.keys()],
    };
  }

  private risque(r: Interne) {
    return evaluerRisque({ dossier: r.patient.dossier, notes: r.ch.notes, chutesClinique: r.ch.chutes, mouvements: r.ch.mouvements });
  }

  /** Synthèse de la nuit vue par le boîtier. */
  private analyseBoitier(r: Interne): string[] {
    const c = r.ch;
    const lignes: string[] = [];
    if (!c.levers && !c.chutes.length && !c.intentionsNuit.length && !c.chuteEnCours && !c.mouvements.length) {
      return [c.boitier ? 'Nuit calme : aucun mouvement à risque.' : 'Aucun événement cette nuit.'];
    }
    if (c.intentionsNuit.length) {
      const parMotif = new Map<Intention, string[]>();
      for (const i of c.intentionsNuit) parMotif.set(i.intention, [...(parMotif.get(i.intention) ?? []), i.heure]);
      for (const [motif, heures] of parMotif) lignes.push(`${LIBELLE_INTENTION[motif]} (${heures.length}×, ${heures.join(', ')})`);
    }
    if (c.levers) lignes.push(`${c.levers} lever${c.levers > 1 ? 's' : ''} seul${c.levers > 1 ? 's' : ''}`);
    for (const m of c.mouvements) lignes.push(`${MOUVEMENT[m.type].label} à ${m.heure} (${m.detail})`);
    for (const ch of c.chutes)
      lignes.push(
        `Chute à ${ch.heure}, au sol ${duree(ch.dureeAuSolS ?? 0)}` + (ch.soignantPrevenuS !== undefined ? `, prise en charge en ${duree(ch.soignantPrevenuS)}` : ''),
      );
    if (c.chuteEnCours) lignes.push(`Chute en cours depuis ${c.chuteEnCours.heure}`);
    const toilettes = c.intentionsNuit.filter((i) => i.intention === 'toilettes');
    if (toilettes.length) {
      const [h, m] = toilettes[0].heure.split(':').map(Number);
      const t = (h * 60 + m - 20 + 1440) % 1440;
      lignes.push(`Suggestion : proposer les toilettes vers ${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
    }
    return lignes;
  }

  // ───────────── Remise à zéro ─────────────

  async reset(poste?: string) {
    for (const r of this.chambres.values()) {
      this.annulerMinuteurs(r);
      r.scenario.forEach(clearTimeout);
    }
    const connectes = new Map([...this.chambres].map(([n, r]) => [n, r.ch.boitier]));
    const { patients, source } = await lireDataset();
    this.source = source;
    this.chambres.clear();
    this.notifications = [];
    const t = Date.now();
    for (const patient of patients) {
      const n = patient.chambre;
      this.chambres.set(n, {
        patient,
        minuteurs: new Set(),
        scenario: [],
        relances: 0,
        etapeChute: 0,
        ch: {
          numero: n,
          patientId: patient.id,
          statut: 'repos',
          posture: 'absent',
          arme: false,
          soignantEnRoute: false,
          question: false,
          visite: false,
          visiteAuto: false,
          lumiere: false,
          boitier: connectes.get(n) ?? false,
          parle: false,
          ecoute: false,
          agitation: false,
          dialogue: [],
          journal: [{ id: this.id(), at: t, heure: heure(t), type: 'debut', texte: 'Début de la surveillance de nuit', couleur: 'vert' }],
          notes: notesInitiales(patient.id).map((x, i): NoteSoignant => ({ id: this.id(), auteur: x.auteur, texte: x.texte, heure: 'Hier', at: t - 3_600_000 * (8 - i) })),
          chutes: [],
          mouvements: [],
          levers: 0,
          intentionsNuit: [],
          acces: [],
        },
      });
      if (poste) this.tracer(this.chambres.get(n)!, poste, 'Remise à zéro de la démo');
    }
    this.io.emit('boitier:reset');
    this.diffuser();
  }

  // ───────────── Boîtier ─────────────

  boitierConnecte(n: string, connecte: boolean) {
    const r = this.r(n);
    if (!r) return;
    r.ch.boitier = connecte;
    if (!connecte) {
      r.ch.parle = false;
      r.ch.ecoute = false;
    }
    this.journal(r, 'boitier', connecte ? 'Boîtier Alad’2 connecté' : 'Boîtier Alad’2 déconnecté', connecte ? 'vert' : undefined);
    this.diffuser();
  }

  boitierEtat(n: string, parle: boolean, ecoute: boolean) {
    const r = this.r(n);
    if (!r) return;
    r.ch.parle = parle;
    r.ch.ecoute = ecoute;
    this.diffuser();
  }

  /** Ce que voit le capteur : posture stabilisée et agitation. */
  mesure(m: MesureBoitier) {
    const r = this.r(m.chambre);
    if (!r) return;
    const c = r.ch;
    // Mode visite : le capteur est coupé, et on n'enregistre rien de ce qui arriverait quand même.
    if (c.visite) return;
    // Le boîtier renvoie sa posture toutes les 3 s : on ne rediffuse que si quelque chose a changé.
    const cle = () => JSON.stringify([c.posture, c.agitation, c.arme, c.statut, c.alerte, c.journal.length]);
    const cleAvant = cle();
    const diffuser = () => cle() !== cleAvant && this.diffuser();
    const avant = c.posture;
    if (m.posture !== 'absent') c.posture = m.posture;
    c.agitation = m.agitation;

    // Notifications de transition, dès la première fois et même si la surveillance n'est pas encore armée :
    // lever → alerte rouge ; s'asseoir → alerte non urgente (jaune).
    if (m.posture !== avant && m.posture === 'debout') {
      c.levers++;
      const n = c.levers === 1 ? 'Premier lever de la nuit' : `Lever n° ${c.levers} de la nuit`;
      this.notifier(r, { couleur: 'rouge', raison: 'debout', titre: 'Debout seul', detail: c.soignantEnRoute ? `${n} · infirmière déjà en route` : n });
    } else if (m.posture !== avant && m.posture === 'assise') {
      this.notifier(r, { couleur: 'jaune', raison: 'assis', titre: 'Assis au bord du lit', detail: c.soignantEnRoute ? 'Infirmière déjà en route' : undefined });
    }

    // Chute brusque (hanches tombées d'un coup) : on alerte toujours, même hors surveillance (ex. juste après une prise en charge).
    if (m.posture === 'au_sol' && m.brusque && c.statut !== 'chute') {
      c.arme = true;
      this.chute(r, avant, m.position);
      return diffuser();
    }

    if (!c.arme) {
      if (m.posture === 'allongee' || (m.posture === 'au_sol' && c.statut === 'repos')) {
        c.arme = true;
        this.journal(r, 'arme', 'Patient couché : surveillance active', 'vert');
      }
      return diffuser();
    }

    const s = c.statut;
    switch (m.posture) {
      case 'allongee':
        if (s === 'assis' && !c.intention && !c.soignantEnRoute) {
          this.journal(r, 'recouche', 'S’est recouché', 'vert');
          this.remettreAuCalme(r);
        } else if (s === 'repos' && m.agitation) {
          this.agite(r);
        }
        if (c.statut === 'agite') this.surveillerCalme(r);
        break;
      case 'au_sol':
        // Au sol après avoir été assis ou debout : chute. Sinon c'est le capteur qui hésite sur un patient couché.
        if (s === 'assis' || s === 'attente' || s === 'debout' || avant === 'assise' || avant === 'debout') {
          if (s !== 'chute') this.chute(r, avant, m.position);
        } else if (s === 'repos' && m.agitation) this.agite(r);
        break;
      case 'assise':
        if (s === 'repos' || s === 'agite') this.assis(r);
        else if (s === 'debout') this.rassis(r);
        break;
      case 'debout':
        if (s !== 'debout' && s !== 'chute') this.debout(r);
        break;
    }
    diffuser();
  }

  /** Mouvement anormal repéré par l'analyse corporelle du boîtier. */
  mouvement(m: MouvementBoitier) {
    const r = this.r(m.chambre);
    if (!r || r.ch.visite || !Object.hasOwn(MOUVEMENT, m.type)) return;
    const c = r.ch;
    const info = MOUVEMENT[m.type];
    const t = Date.now();
    // Un même mouvement n'est compté qu'une fois toutes les 20 s.
    if (c.mouvements.some((x) => x.type === m.type && t - x.at < 20_000)) return;
    c.mouvements.push({ id: this.id(), at: t, heure: heure(t), type: m.type, detail: m.detail });
    this.journal(r, 'mouvement', `${info.label} (${m.detail}) → ${info.hypothese}`, 'orange');

    if (m.type === 'instabilite_lever' && (c.statut === 'debout' || c.statut === 'assis' || c.statut === 'attente')) {
      this.alerter(r, 'rouge', `Instable au lever · ${info.hypothese}`, 'instable', true);
      this.dire(r, A.instable(r.patient), { interrompre: true });
    } else if (m.type === 'rassis_brutal') {
      this.alerter(r, c.alerte === 'rouge' ? 'rouge' : 'orange', `S’est rassis brutalement · ${info.hypothese}`, 'instable', true);
      this.dire(r, A.rassisBrutal(r.patient), { interrompre: true });
    } else if (m.type === 'tentatives_multiples' && c.statut !== 'chute' && c.statut !== 'debout') {
      this.alerter(r, 'orange', 'Plusieurs tentatives de lever', 'instable', true);
    } else if (m.type === 'redressement_rapide' && c.statut !== 'chute' && c.statut !== 'debout') {
      this.dire(r, A.redressementRapide(r.patient));
    } else {
      this.notifier(r, { couleur: 'orange', raison: 'instable', titre: info.label, detail: info.hypothese });
    }
    this.diffuser();
  }

  private surveillerCalme(r: Interne) {
    if (r.calme) clearTimeout(r.calme);
    r.calme = undefined;
    if (r.ch.agitation || r.ch.statut !== 'agite') return;
    r.calme = setTimeout(() => {
      r.calme = undefined;
      if (r.ch.statut === 'agite' && !r.ch.agitation && r.ch.posture === 'allongee' && !r.attente && !r.ch.soignantEnRoute) {
        this.journal(r, 'calme', 'S’est rendormi', 'vert');
        this.remettreAuCalme(r);
        this.diffuser();
      }
    }, 25_000);
  }

  private suggestion(r: Interne): Intention | undefined {
    const textes = [...r.ch.notes.map((n) => n.texte), r.patient.dossier.situation, ...r.patient.dossier.particularites].join(' ');
    const deja = r.ch.intentionsNuit.at(-1)?.intention;
    if (deja === 'toilettes' || deja === 'boire') return deja;
    if (/toilette|uriner|pipi|wc|mictionnel|lever nocturne/i.test(textes) || r.patient.dossier.traitements.some((t) => t.risques.includes('diuretique')))
      return 'toilettes';
    return undefined;
  }

  private poserQuestion(r: Interne) {
    r.ch.question = true;
    r.relances = 0;
    r.suggestion = this.suggestion(r);
    this.dire(r, A.question(r.patient, r.suggestion), { ecouter: 'intention' });
  }

  private agite(r: Interne) {
    r.ch.statut = 'agite';
    this.alerter(r, 'jaune', 'Agité · se réveille', 'agite');
    this.journal(r, 'agite', 'Mouvements dans le lit : réveil probable', 'jaune');
    this.poserQuestion(r);
  }

  private assis(r: Interne) {
    r.ch.statut = r.ch.intention ? 'attente' : 'assis';
    // Assis au bord du lit : alerte non urgente (jaune). La notification est émise à la transition, dans mesure().
    this.alerter(r, 'jaune', r.ch.intention ? LIBELLE_INTENTION[r.ch.intention] : 'Assis au bord du lit', 'assis', false, false);
    this.journal(r, 'assis', 'S’assoit au bord du lit', 'orange');
    if (!r.ch.intention && !r.attente) this.poserQuestion(r);
  }

  private rassis(r: Interne) {
    r.ch.statut = r.ch.intention ? 'attente' : 'assis';
    r.ch.alerteTitre = r.ch.intention ? `${LIBELLE_INTENTION[r.ch.intention]} · s’est rassis` : 'S’est rassis au bord du lit';
    this.journal(r, 'rassis', 'S’est rassis', 'orange');
    this.dire(r, A.rassis(r.patient), { interrompre: true });
  }

  private debout(r: Interne) {
    const c = r.ch;
    c.statut = 'debout';
    c.lumiere = true;
    const motif = c.intention ? LIBELLE_INTENTION[c.intention] : 'motif inconnu';
    // La notification « debout » est émise à la transition, dans mesure() (y compris hors surveillance).
    this.alerter(r, 'rouge', `Debout seul · ${motif}`, 'debout', false, false);
    this.journal(r, 'debout', `Debout seul avant l’arrivée de l’infirmière (${motif.toLowerCase()}) · lumière allumée`, 'rouge');
    this.dire(r, A.conseilsDebout(r.patient, c.intention).join(' '), { interrompre: true });
  }

  private chute(r: Interne, avant: PostureBoitier, position?: string) {
    const c = r.ch;
    const t = Date.now();
    c.statut = 'chute';
    c.lumiere = true;
    c.chuteEnCours = {
      id: this.id(),
      at: t,
      heure: heure(t),
      position: position ?? 'Allongé au sol',
      depuis: LIBELLE_POSTURE[avant] ?? 'debout',
      intention: c.intention ? LIBELLE_INTENTION[c.intention] : undefined,
      reponses: [],
    };
    this.alerter(r, 'rouge', 'CHUTE', 'chute', true);
    this.journal(r, 'chute', `Chute détectée (${c.chuteEnCours.position.toLowerCase()}, était ${c.chuteEnCours.depuis})`, 'rouge');
    r.etapeChute = 0;
    this.dire(r, A.chute(r.patient), { interrompre: true });
    this.dire(r, A.QUESTIONS_CHUTE[0], { ecouter: 'chute' });
  }

  /** Suite de la conversation au sol : questions, puis paroles rassurantes jusqu'à l'arrivée de l'infirmière. */
  private suiteChute(r: Interne, delaiMs: number) {
    this.plus(r, delaiMs, () => {
      if (r.ch.statut !== 'chute') return;
      r.etapeChute++;
      const q = A.QUESTIONS_CHUTE[r.etapeChute];
      if (q) this.dire(r, q, { ecouter: 'chute' });
      else this.dire(r, A.rassurer(r.patient, r.etapeChute - A.QUESTIONS_CHUTE.length), { ecouter: 'chute' });
      this.diffuser();
    });
  }

  /** Le patient a parlé (micro du boîtier, ou bouton de secours). */
  parole(n: string, texte: string) {
    const r = this.r(n);
    texte = (texte ?? '').trim();
    if (!r || !texte || r.ch.visite) return;
    const c = r.ch;
    this.replique(r, 'patient', texte);
    const contexte = r.attente?.contexte;
    r.attente = undefined;

    if (c.statut === 'chute' && c.chuteEnCours) {
      const q = A.QUESTIONS_CHUTE[r.etapeChute];
      c.chuteEnCours.reponses.push(q ? `${q} → « ${texte} »` : `« ${texte} »`);
      this.journal(r, 'reponse', `Au sol : « ${texte} »`, 'rouge');
      this.dire(r, A.reponseChute(r.patient, texte, r.etapeChute));
      this.suiteChute(r, q ? 1500 : 14_000);
      return this.diffuser();
    }

    let i = detecterIntention(texte);
    if (i === 'autre' && A.estOui(texte) && r.suggestion) i = r.suggestion;
    if (i === 'autre' && A.estNon(texte) && contexte === 'intention' && (c.statut === 'agite' || c.statut === 'repos')) {
      this.dire(r, A.nonMerci(r.patient));
      this.journal(r, 'reponse', `« ${texte} » : pas de besoin`, 'vert');
      this.remettreAuCalme(r);
      return this.diffuser();
    }
    this.intention(r, i, texte);
    this.diffuser();
  }

  private intention(r: Interne, i: Intention, texte: string) {
    const c = r.ch;
    c.intention = i;
    c.intentionTexte = texte;
    c.intentionsNuit.push({ heure: heure(), intention: i });
    const prio = INTENTION_PRIORITAIRE.includes(i);
    this.journal(r, 'intention', `Demande : ${LIBELLE_INTENTION[i]} – « ${texte} »`, 'bleu');
    this.notifier(r, { couleur: prio ? 'orange' : 'bleu', raison: 'demande', intention: i, titre: LIBELLE_INTENTION[i], detail: `« ${texte} »` });
    if (c.statut === 'debout') {
      c.alerteTitre = `Debout seul · ${LIBELLE_INTENTION[i]}`;
      this.dire(r, `D’accord. ${A.conseilsDebout(r.patient, i).slice(-2).join(' ')}`);
      return;
    }
    const couleur: CouleurAlerte = c.statut === 'assis' || c.statut === 'attente' || prio ? 'orange' : 'jaune';
    c.statut = 'attente';
    this.alerter(r, couleur, `${LIBELLE_INTENTION[i]}${prio ? ' · prioritaire' : ''}`, 'demande');
    this.dire(r, A.reponseIntention(r.patient, i));
    // Si personne n'a encore répondu, Alad'2 rassure le patient pour qu'il ne se lève pas.
    this.plus(r, 30_000, () => {
      if (c.statut === 'attente' && !c.soignantEnRoute) {
        this.dire(r, A.rappelAttente(r.patient));
        this.diffuser();
      }
    });
  }

  /** Rien entendu après une question. */
  silence(n: string, id: number) {
    const r = this.r(n);
    if (!r || r.attente?.id !== id) return;
    const contexte = r.attente.contexte;
    r.attente = undefined;
    if (contexte === 'chute') {
      if (r.ch.chuteEnCours && A.QUESTIONS_CHUTE[r.etapeChute]) r.ch.chuteEnCours.reponses.push(`${A.QUESTIONS_CHUTE[r.etapeChute]} → pas de réponse`);
      this.suiteChute(r, A.QUESTIONS_CHUTE[r.etapeChute] ? 2500 : 14_000);
    } else if (contexte === 'intention' && r.relances < 1 && (r.ch.statut === 'agite' || r.ch.statut === 'assis')) {
      r.relances++;
      this.plus(r, 1200, () => {
        if ((r.ch.statut === 'agite' || r.ch.statut === 'assis') && !r.ch.intention) {
          this.dire(r, A.relance(), { ecouter: 'intention' });
          this.diffuser();
        }
      });
    } else if (r.ch.statut === 'agite') {
      this.surveillerCalme(r);
    }
    this.diffuser();
  }

  // ───────────── Multiplexe (infirmières) ─────────────

  jyvais(n: string, poste: string) {
    const r = this.r(n);
    if (!r || !r.ch.alerte || r.ch.soignantEnRoute) return;
    this.tracer(r, poste, '« J’y vais »');
    const t = Date.now();
    r.ch.soignantEnRoute = true;
    r.ch.soignantEnRouteAt = t;
    const delai = Math.round((t - (r.ch.alerteDepuis ?? t)) / 1000);
    if (r.ch.chuteEnCours && r.ch.chuteEnCours.soignantPrevenuS === undefined) r.ch.chuteEnCours.soignantPrevenuS = Math.round((t - r.ch.chuteEnCours.at) / 1000);
    this.journal(r, 'jyvais', `« J’y vais » – alerte prise en ${duree(delai)}`, 'vert');
    this.notifier(r, { couleur: 'vert', raison: 'jyvais', titre: 'Infirmière en route', detail: `alerte prise en ${duree(delai)}` });
    this.dire(r, A.jyvais(), { interrompre: r.ch.statut !== 'chute' });
    this.diffuser();
  }

  /**
   * Clôt l'alerte en cours : la chambre revient au calme et une chute en cours rejoint le dossier.
   * `parSoignant` : l'infirmière est arrivée (le délai d'arrivée est noté). Sinon, c'est une deuxième personne
   * entrée dans la chambre : rien n'est dit au patient et aucun délai d'appel n'est inventé.
   * Renvoie vrai s'il y avait une alerte.
   */
  private clore(r: Interne, parSoignant: boolean): boolean {
    const c = r.ch;
    const avait = !!c.alerte;
    const t = Date.now();
    if (c.chuteEnCours) {
      const rapport: RapportChute = {
        ...c.chuteEnCours,
        finAt: t,
        dureeAuSolS: Math.round((t - c.chuteEnCours.at) / 1000),
        soignantPrevenuS: parSoignant ? (c.chuteEnCours.soignantPrevenuS ?? Math.round((t - c.chuteEnCours.at) / 1000)) : c.chuteEnCours.soignantPrevenuS,
        cloture: parSoignant ? 'soignant' : 'presence',
      };
      c.chutes.push(rapport);
      this.journal(r, 'rapport', `Chute ajoutée au dossier : au sol ${duree(rapport.dureeAuSolS!)}, ${rapport.position.toLowerCase()}`, 'rouge');
    }
    this.remettreAuCalme(r);
    // Le patient doit être revu couché pour réarmer : pas de nouvelle alerte tant qu'il ne s'est pas recouché.
    c.arme = false;
    return avait;
  }

  /** L'infirmière a pris en charge la chambre (appelé à la fin d'une visite manuelle, qui vaut prise en charge). */
  priseEnCharge(n: string, poste: string) {
    const r = this.r(n);
    if (!r) return;
    if (r.ch.alerte) this.tracer(r, poste, 'Prise en charge');
    if (this.clore(r, true)) {
      this.journal(r, 'pris', 'Patient pris en charge par l’infirmière', 'vert');
      this.dire(r, A.priseEnCharge(), { interrompre: true });
    }
    this.diffuser();
  }

  /**
   * Plusieurs personnes dans la chambre (comptées par la caméra) : l'image est masquée sur le boîtier, et si une
   * alerte est en cours elle est levée (la personne qui entre est là). Le masque se lève dès qu'il ne reste plus
   * qu'une personne. Une visite manuelle prime sur ce masque.
   */
  presence(n: string, personnes: number) {
    const r = this.r(n);
    if (!r || r.personnes === personnes) return;
    r.personnes = personnes;
    if (r.ch.visite) return;
    const masquer = personnes >= 2;
    if (masquer === !!r.ch.visiteAuto) return;
    r.ch.visiteAuto = masquer;
    if (masquer) {
      const levee = this.clore(r, false);
      this.journal(
        r,
        'visite',
        levee ? `Plusieurs personnes (${personnes}) : alerte levée · image masquée sur le boîtier` : `Plusieurs personnes (${personnes}) : image masquée sur le boîtier`,
        'bleu',
      );
      this.notifier(r, {
        couleur: 'bleu',
        raison: 'visite',
        titre: 'Plusieurs personnes',
        detail: levee ? `${personnes} personnes · alerte levée` : `${personnes} personnes dans la chambre`,
      });
    } else {
      this.journal(r, 'visite', 'Une seule personne : image de nouveau visible', 'vert');
    }
    this.diffuser();
  }

  /** Mode visite manuel : caméra coupée, alertes suspendues. C'est le seul mode qui coupe le capteur. */
  visite(n: string, active: boolean, poste: string) {
    const r = this.r(n);
    if (!r || r.ch.visite === active) return;
    if (active && r.ch.alerte) this.priseEnCharge(n, poste);
    r.ch.visite = active;
    // Fin de visite manuelle : le masque automatique revient si deux personnes sont toujours là.
    r.ch.visiteAuto = !active && (r.personnes ?? 0) >= 2;
    r.ch.arme = false;
    if (active) {
      r.ch.agitation = false;
      r.scenario.forEach(clearTimeout);
      r.scenario = [];
    }
    this.tracer(r, poste, active ? 'Début du mode visite' : 'Fin du mode visite');
    this.journal(r, 'visite', active ? 'Mode visite : capteur coupé, alertes suspendues' : 'Fin du mode visite', active ? undefined : 'vert');
    this.io.to(`boitier:${n}`).emit('boitier:stop');
    this.diffuser();
  }

  messageSoignant(n: string, texte: string, poste: string) {
    const r = this.r(n);
    texte = (texte ?? '').trim().slice(0, 500);
    if (!r || !texte) return;
    this.tracer(r, poste, 'Message écrit au patient');
    this.replique(r, 'soignant', texte);
    this.journal(r, 'message', `Infirmière : « ${texte} »`, 'bleu');
    const p: Parole = { id: this.id(), chambre: n, texte, soignant: true, ecouter: r.ch.statut !== 'repos' };
    if (p.ecouter) r.attente = { id: p.id, contexte: r.ch.statut === 'chute' ? 'chute' : 'libre' };
    this.io.to(`boitier:${n}`).emit('boitier:dire', p);
    this.diffuser();
  }

  audioSoignant(n: string, audio: ArrayBuffer, mime: string, dureeS: number, poste: string) {
    const r = this.r(n);
    if (!r || !audio) return;
    this.tracer(r, poste, 'Message vocal au patient');
    this.replique(r, 'soignant', `Message vocal (${Math.max(1, Math.round(dureeS))} s)`);
    this.journal(r, 'message', 'Infirmière : message vocal', 'bleu');
    this.io.to(`boitier:${n}`).emit('boitier:audio', { chambre: n, audio, mime });
    this.diffuser();
  }

  ajouterNote(n: string, auteur: string, texte: string, poste: string) {
    const r = this.r(n);
    texte = (texte ?? '').trim().slice(0, 600);
    if (!r || !texte) return;
    this.tracer(r, poste, `Retour soignant ajouté (${(auteur ?? 'Soignant').slice(0, 40)})`);
    const avant = this.risque(r).niveau;
    const t = Date.now();
    r.ch.notes.push({ id: this.id(), auteur: (auteur ?? 'Soignant').slice(0, 40), texte, heure: heure(t), at: t });
    const apres = this.risque(r).niveau;
    this.journal(r, 'note', `Retour ${auteur.toLowerCase()} : « ${texte} »`);
    if (avant !== apres) {
      const nom = { faible: 'faible', intermediaire: 'intermédiaire', haut: 'haut' };
      this.journal(r, 'risque', `Analyse IA : risque ${nom[avant]} → ${nom[apres]}`, apres === 'haut' ? 'rouge' : 'orange');
    }
    this.diffuser();
  }

  /** Un poste infirmier ouvre un onglet du dossier : tracé (une fois toutes les 2 min par poste et onglet). */
  consultation(n: string, onglet: string, poste: string) {
    const r = this.r(n);
    if (!r || !(onglet in ONGLETS_TRACES)) return;
    const action = `Consultation : ${ONGLETS_TRACES[onglet as OngletTrace]}`;
    const deja = r.ch.acces.filter((a) => a.poste === poste && a.action === action).at(-1);
    if (deja && Date.now() - deja.at < 120_000) return;
    this.tracer(r, poste, action);
    this.diffuser();
  }

  /**
   * Joue la « situation simulée » du dataset pour cette chambre : une suite de postures, de mouvements
   * et de réponses du patient, comme si le boîtier les voyait et les entendait.
   */
  situation(n: string, poste?: string) {
    const r = this.r(n);
    if (!r || r.ch.visite) return;
    if (poste) this.tracer(r, poste, 'Situation du dataset rejouée (démo)');
    const s = r.patient.dossier.situation.toLowerCase();
    type Pas = [number, () => void];
    const sim = (q: Simulation) => () => this.simuler(n, q);
    const dit = (t: string) => () => this.parole(n, t);
    const mvt = (type: MouvementBoitier['type'], detail: string) => () => this.mouvement({ chambre: n, type, detail });
    let pas: Pas[];
    if (/tentatives répétées/.test(s))
      pas = [[0, sim('assis')], [2500, sim('couche')], [4500, sim('assis')], [6500, sim('couche')], [8000, sim('assis')], [8600, mvt('tentatives_multiples', '3 tentatives en 8 s')]];
    else if (/vertige|premier lever/.test(s)) pas = [[0, sim('assis')], [2500, sim('debout')], [4000, mvt('instabilite_lever', 'balancement 21 % du tronc dans les 5 s après le lever')]];
    else if (/redressement rapide/.test(s)) pas = [[0, sim('assis')], [400, mvt('redressement_rapide', 'couché → assis en 0,5 s')]];
    else if (/faiblesse|essoufflement/.test(s)) pas = [[0, sim('assis')], [2500, sim('debout')], [4500, sim('assis')], [4700, mvt('rassis_brutal', 'rassis 2 s après le lever')]];
    else if (/uriner|mictionnel|toilettes/.test(s)) pas = [[0, sim('assis')], [5500, dit('Il faut que j’aille aux toilettes, vite')]];
    else if (/douleur/.test(s)) pas = [[0, sim('assis')], [5500, dit('J’ai mal à la hanche quand je bouge')]];
    else if (/sueurs/.test(s)) pas = [[0, sim('agite')], [5500, dit('Je ne me sens pas bien, je transpire')]];
    else if (/désorientation|sortie|appels/.test(s))
      pas = [[0, sim('agite')], [5500, dit('Où suis-je ? Je veux rentrer à la maison')], [9000, sim('assis')], ...(/lever|sortie/.test(s) ? ([[13000, sim('debout')]] as Pas[]) : [])];
    else if (/glissement/.test(s)) pas = [[0, sim('agite')], [3000, sim('assis')]];
    else if (/lunettes/.test(s)) pas = [[0, sim('assis')], [5500, dit('Je cherche mes lunettes')]];
    else if (/aide avant lever|sonnette/.test(s)) pas = [[0, sim('assis')], [5500, dit('Vous pouvez m’aider à me lever ?')]];
    else if (/lever|transfert|chaussage/.test(s) && !/autoris/.test(s)) pas = [[0, sim('assis')], [3000, sim('debout')]];
    else if (/somnolence/.test(s)) pas = [[0, sim('agite')]];
    else pas = [[0, sim('couche')]];
    this.journal(r, 'situation', `Situation du dataset jouée : « ${r.patient.dossier.situation} »`);
    if (!r.ch.arme) this.mesure({ chambre: n, posture: 'allongee', agitation: false });
    // Minuteurs à part : se recoucher entre deux tentatives remet la chambre au calme sans arrêter le scénario.
    r.scenario.forEach(clearTimeout);
    r.scenario = pas.map(([ms, f]) =>
      setTimeout(() => {
        if (this.r(n) !== r) return;
        f();
        this.diffuser();
      }, ms),
    );
    this.diffuser();
  }

  /** Commandes de secours du boîtier : simuler ce que verrait le capteur. */
  simuler(n: string, quoi: Simulation) {
    const r = this.r(n);
    if (!r) return;
    if (!r.ch.arme && quoi !== 'couche') this.mesure({ chambre: n, posture: 'allongee', agitation: false });
    if (quoi === 'instable') {
      if (r.ch.statut !== 'debout') {
        if (r.ch.statut === 'repos' || r.ch.statut === 'agite') this.mesure({ chambre: n, posture: 'assise', agitation: false });
        this.mesure({ chambre: n, posture: 'debout', agitation: false });
      }
      return this.mouvement({ chambre: n, type: 'instabilite_lever', detail: 'balancement 18 % du tronc dans les 5 s après le lever' });
    }
    const m: Record<Exclude<Simulation, 'instable'>, MesureBoitier> = {
      couche: { chambre: n, posture: 'allongee', agitation: false },
      agite: { chambre: n, posture: 'allongee', agitation: true },
      assis: { chambre: n, posture: 'assise', agitation: false },
      debout: { chambre: n, posture: 'debout', agitation: false },
      chute: { chambre: n, posture: 'au_sol', agitation: false, position: `${r.patient.dossier.sexe === 'F' ? 'Allongée' : 'Allongé'} au sol, sur le côté` },
    };
    if (quoi === 'chute' && r.ch.statut !== 'chute' && (r.ch.statut === 'repos' || r.ch.statut === 'agite')) {
      // Une chute vient forcément d'une position debout ou assise.
      this.mesure({ chambre: n, posture: 'debout', agitation: false });
    }
    this.mesure(m[quoi]);
  }
}
