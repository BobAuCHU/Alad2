// Le boîtier Alad'2, simulé sur un PC : lumière douce, haut-parleur, micro, caméra (squelette seulement).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Parole } from '../../shared/types';
import { MOUVEMENT } from '../../shared/alertes';
import { Detecteur, type EtatCamera, type Mesure, type PostureCam } from './camera/detecteur';
import { ecouter, ecouteSurAppareil, messageErreur, verifierSurAppareil } from './audio/ecoute';
import {
  VOIX_PIPER,
  ecrireReglages,
  lireEtatPiper,
  lireReglages,
  parler,
  preparer,
  surEtatPiper,
  taire,
  voixFrancaises,
  type EtatPiper,
  type ReglagesVoix,
} from './audio/voix';
import { boitier, changerMultiplexe, multiplexe, socket, useVueBoitier, type Simulation } from './socket';
import { dansUnChamp } from '../../ui/clavier';
import Capteur, { COULEUR_CAM, LIBELLE_CAM } from './Capteur';
import Icone from '../../ui/Icone';
import Logo from '../../ui/Logo';

type Item = Parole & { audioUrl?: string };

const REPONSES: { cle: string; label: string; texte: string }[] = [
  { cle: '1', label: 'Toilettes', texte: 'Je dois aller aux toilettes' },
  { cle: '2', label: 'Soif', texte: 'J’ai soif' },
  { cle: '3', label: 'Douleur', texte: 'J’ai mal au dos' },
  { cle: '4', label: 'Pas bien', texte: 'Je ne me sens pas bien' },
  { cle: '5', label: 'Angoisse', texte: 'J’ai peur, je veux rentrer chez moi' },
  { cle: 'O', label: 'Oui', texte: 'Oui' },
  { cle: 'N', label: 'Non', texte: 'Non' },
];

const SIMULATIONS: { cle: string; label: string; quoi: Simulation }[] = [
  { cle: 'R', label: 'Couché', quoi: 'couche' },
  { cle: 'A', label: 'Agité', quoi: 'agite' },
  { cle: 'S', label: 'Assis', quoi: 'assis' },
  { cle: 'L', label: 'Debout', quoi: 'debout' },
  { cle: 'H', label: 'Instable', quoi: 'instable' },
  { cle: 'C', label: 'Chute', quoi: 'chute' },
];

const CLE_CHAMBRE = 'alad2:chambre';
function chambreInitiale() {
  const parUrl = new URLSearchParams(location.search).get('chambre');
  if (parUrl) localStorage.setItem(CLE_CHAMBRE, parUrl);
  return (parUrl ?? localStorage.getItem(CLE_CHAMBRE) ?? '01').padStart(2, '0').slice(-2);
}
function changerChambre(n: string) {
  localStorage.setItem(CLE_CHAMBRE, n);
  const u = new URL(location.href);
  u.searchParams.set('chambre', n);
  location.href = u.toString();
}

export default function Boitier() {
  const [chambre] = useState(chambreInitiale);
  // RGPD : le boîtier ne reçoit que sa chambre (statut, alerte, civilité et nom), jamais le dossier.
  const { vue, connecte } = useVueBoitier();
  const ch = vue?.chambre.numero === chambre ? vue.chambre : undefined;
  const patient = ch ? vue?.patient : undefined;

  const [actif, setActif] = useState(false);
  const [reglages, setReglages] = useState<ReglagesVoix>(lireReglages);
  const reglagesRef = useRef(reglages);
  const [voixListe, setVoixListe] = useState<SpeechSynthesisVoice[]>([]);
  const [panneau, setPanneau] = useState(false);
  const [piper, setPiper] = useState<EtatPiper>(lireEtatPiper().etat);
  const [adresse, setAdresse] = useState(multiplexe);
  const [dernierMvt, setDernierMvt] = useState<string>('');
  const [parle, setParle] = useState<{ texte: string; soignant: boolean } | null>(null);
  const [sousTitre, setSousTitre] = useState<{ texte: string; soignant: boolean } | null>(null);
  const [ecoute, setEcoute] = useState(false);
  const [entendu, setEntendu] = useState('');
  const [infoMicro, setInfoMicro] = useState('');
  const [micro, setMicro] = useState<'inactif' | 'verification' | 'local' | 'coupe'>('inactif');
  const [adresseRefusee, setAdresseRefusee] = useState(false);
  const visiteRef = useRef(false);
  visiteRef.current = !!ch?.visite;
  const [camEtat, setCamEtat] = useState<EtatCamera>('eteinte');
  const [posture, setPosture] = useState<PostureCam>('absent');
  // Nombre de personnes comptées par la caméra (affiché pour vérifier la détection sur place).
  const [nbPersonnes, setNbPersonnes] = useState(0);
  const personnesRef = useRef(0);
  const [agite, setAgite] = useState(false);
  const [pause, setPause] = useState(false);
  const pauseRef = useRef(false);
  const mesureRef = useRef<Mesure | null>(null);
  const envoye = useRef<{ posture: PostureCam; agitation: boolean; at: number } | null>(null);
  const [transmis, setTransmis] = useState<{ posture: PostureCam; ok: boolean } | null>(null);
  const sexeRef = useRef<'H' | 'F'>('H');
  sexeRef.current = patient?.sexe ?? 'H';

  // ───────── Capteur ─────────
  /**
   * Envoie la posture au multiplexe quand elle change, et la renvoie régulièrement (force) :
   * après une reconnexion, un redémarrage du serveur ou une prise en charge, le multiplexe retrouve
   * tout de suite ce que voit le capteur au lieu d'attendre le prochain changement.
   */
  const transmettre = useCallback(
    (m: Mesure, force: boolean) => {
      // Pendant une visite, rien de ce que voit la caméra (posture, agitation) ne part : seul le nombre compte.
      if (pauseRef.current || visiteRef.current || m.posture === 'absent') return;
      const e = envoye.current;
      if (!force && e && e.posture === m.posture && e.agitation === m.agitation) return;
      const f = sexeRef.current === 'F';
      const position =
        m.posture !== 'au_sol'
          ? undefined
          : !m.points
            ? 'Au sol, hors du champ du capteur'
            : m.angle > 55
              ? `${f ? 'Allongée' : 'Allongé'} au sol`
              : `${f ? 'Assise' : 'Assis'} au sol`;
      const ok = boitier.mesure({ chambre, posture: m.posture, agitation: m.agitation, position, brusque: m.brusque });
      // Hors ligne : rien n'est marqué comme envoyé, la posture partira dès la reconnexion.
      envoye.current = ok ? { posture: m.posture, agitation: m.agitation, at: Date.now() } : null;
      setTransmis((t) => (t?.posture === m.posture && t.ok === ok ? t : { posture: m.posture, ok }));
    },
    [chambre],
  );

  const detecteur = useMemo(
    () =>
      new Detecteur(
        (m) => {
          mesureRef.current = m;
          setPosture((p) => (p === m.posture ? p : m.posture));
          setAgite((a) => (a === m.agitation ? a : m.agitation));
          transmettre(m, false);
        },
        setCamEtat,
        (type, detail) => {
          if (pauseRef.current || visiteRef.current) return;
          setDernierMvt(`${MOUVEMENT[type].label} · ${detail}`);
          boitier.mouvement({ chambre, type, detail });
        },
        (personnes) => {
          personnesRef.current = personnes;
          setNbPersonnes(personnes);
          boitier.presence(chambre, personnes);
        },
      ),
    [chambre, transmettre],
  );

  // Renvoi régulier de la posture courante (toutes les 3 s).
  useEffect(() => {
    const t = setInterval(() => {
      const m = mesureRef.current;
      if (m && detecteur.etat === 'active' && Date.now() - (envoye.current?.at ?? 0) > 2500) transmettre(m, true);
    }, 1000);
    return () => clearInterval(t);
  }, [detecteur, transmettre]);

  // ───────── Voix : file d'attente des phrases ─────────
  const file = useRef<Item[]>([]);
  const occupe = useRef(false);
  const generation = useRef(0);
  const arretEcoute = useRef<(() => void) | null>(null);
  const finEcoute = useRef<(() => void) | null>(null);
  const audioEl = useRef<HTMLAudioElement | null>(null);

  const signaler = useCallback((p: boolean, e: boolean) => boitier.etat(chambre, p, e), [chambre]);

  const interrompre = useCallback(() => {
    generation.current++;
    file.current = [];
    taire();
    arretEcoute.current?.();
    arretEcoute.current = null;
    finEcoute.current?.();
    finEcoute.current = null;
    audioEl.current?.pause();
    occupe.current = false;
    setParle(null);
    setEcoute(false);
    signaler(false, false);
  }, [signaler]);

  const ecouterReponse = useCallback(
    (id: number, gen: number) =>
      new Promise<void>((ok) => {
        setEcoute(true);
        setEntendu('');
        signaler(false, true);
        let recu = false;
        let fini = false;
        const terminer = () => {
          if (fini) return;
          fini = true;
          arretEcoute.current = null;
          finEcoute.current = null;
          setEcoute(false);
          ok();
        };
        finEcoute.current = terminer;
        arretEcoute.current = ecouter(
          {
            interim: (t) => setEntendu(t),
            final: (t) => {
              recu = true;
              setEntendu(t);
              boitier.parole(chambre, t);
            },
            erreur: (code) => {
              if (code !== 'no-speech' && code !== 'aborted') setInfoMicro(messageErreur(code));
            },
            fin: () => {
              if (!recu && gen === generation.current && !fini) boitier.silence(chambre, id);
              terminer();
            },
          },
          8000,
        );
      }),
    [chambre, signaler],
  );

  const traiter = useCallback(async () => {
    if (occupe.current) return;
    const p = file.current.shift();
    if (!p) return;
    occupe.current = true;
    const gen = generation.current;
    const soignant = !!p.soignant || !!p.audioUrl;
    const texte = p.audioUrl ? 'Message vocal de l’infirmière' : p.texte;
    setParle({ texte, soignant });
    setSousTitre({ texte, soignant });
    signaler(true, false);
    if (p.audioUrl) {
      const a = new Audio(p.audioUrl);
      audioEl.current = a;
      await new Promise<void>((ok) => {
        a.onended = () => ok();
        a.onerror = () => ok();
        a.play().catch(() => ok());
      });
      URL.revokeObjectURL(p.audioUrl);
    } else {
      await parler(p.texte, reglagesRef.current, { soignant: !!p.soignant, annule: () => gen !== generation.current });
    }
    if (gen !== generation.current) return;
    setParle(null);
    if (p.ecouter) await ecouterReponse(p.id, gen);
    if (gen !== generation.current) return;
    signaler(false, false);
    occupe.current = false;
    void traiter();
  }, [ecouterReponse, signaler]);

  const ajouter = useCallback(
    (p: Item) => {
      if (p.interrompre) interrompre();
      file.current.push(p);
      void traiter();
    },
    [interrompre, traiter],
  );

  /** Le patient répond (bouton de secours ou micro manuel). */
  const repondre = useCallback(
    (texte: string) => {
      arretEcoute.current?.();
      arretEcoute.current = null;
      setEntendu(texte);
      boitier.parole(chambre, texte);
      finEcoute.current?.();
    },
    [chambre],
  );

  /** Micro ouvert à la demande (le patient appelle Alad'2). */
  const ecouterMaintenant = useCallback(() => {
    if (arretEcoute.current || visiteRef.current) return;
    if (!ecouteSurAppareil()) {
      setInfoMicro(messageErreur('hors-appareil'));
      return;
    }
    setEcoute(true);
    setEntendu('');
    signaler(false, true);
    arretEcoute.current = ecouter(
      {
        interim: setEntendu,
        final: (t) => {
          setEntendu(t);
          boitier.parole(chambre, t);
        },
        erreur: (code) => code !== 'no-speech' && code !== 'aborted' && setInfoMicro(messageErreur(code)),
        fin: () => {
          arretEcoute.current = null;
          setEcoute(false);
          signaler(false, false);
        },
      },
      8000,
    );
  }, [chambre, signaler]);

  // ───────── Connexion au multiplexe ─────────
  useEffect(() => {
    const hello = () => {
      boitier.hello(chambre);
      // Nouvelle connexion : on renvoie la posture et le nombre de personnes tout de suite.
      envoye.current = null;
      if (mesureRef.current) transmettre(mesureRef.current, true);
      if (detecteur.etat === 'active') boitier.presence(chambre, personnesRef.current);
    };
    if (socket.connected) hello();
    socket.on('connect', hello);
    const surDire = (p: Parole) => p.chambre === chambre && ajouter(p);
    const surAudio = (d: { chambre: string; audio: ArrayBuffer; mime: string }) => {
      if (d.chambre !== chambre) return;
      const url = URL.createObjectURL(new Blob([d.audio], { type: d.mime }));
      ajouter({ id: -1, chambre, texte: '', audioUrl: url, interrompre: false });
    };
    const surStop = () => interrompre();
    const surReset = () => {
      interrompre();
      setSousTitre(null);
      setEntendu('');
      envoye.current = null;
      detecteur.reinitialiser();
    };
    socket.on('boitier:dire', surDire);
    socket.on('boitier:audio', surAudio);
    socket.on('boitier:stop', surStop);
    socket.on('boitier:reset', surReset);
    return () => {
      socket.off('connect', hello);
      socket.off('boitier:dire', surDire);
      socket.off('boitier:audio', surAudio);
      socket.off('boitier:stop', surStop);
      socket.off('boitier:reset', surReset);
    };
  }, [chambre, ajouter, interrompre, detecteur, transmettre]);

  useEffect(() => {
    const fin = surEtatPiper(setPiper);
    return () => void fin();
  }, []);

  // Voix disponibles
  useEffect(() => {
    const maj = () => setVoixListe(voixFrancaises());
    maj();
    speechSynthesis?.addEventListener?.('voiceschanged', maj);
    return () => speechSynthesis?.removeEventListener?.('voiceschanged', maj);
  }, []);

  useEffect(() => {
    reglagesRef.current = reglages;
    ecrireReglages(reglages);
  }, [reglages]);

  useEffect(() => {
    pauseRef.current = pause;
    if (!pause) envoye.current = null; // renvoyer la posture actuelle à la reprise
  }, [pause]);

  useEffect(() => {
    document.title = `Alad’2 · boîtier chambre ${chambre}`;
    (window as unknown as { __alad: unknown }).__alad = { detecteur, chambre };
    return () => detecteur.arreter();
  }, [detecteur, chambre]);

  const activer = () => {
    setActif(true);
    // Débloque l'audio (Chrome exige un clic) et charge les voix.
    void preparer(reglagesRef.current);
    setMicro('verification');
    void verifierSurAppareil().then((ok) => {
      setMicro(ok ? 'local' : 'coupe');
      if (!ok) setInfoMicro(messageErreur('hors-appareil'));
    });
    if (!visiteRef.current) void detecteur.demarrer();
  };

  // ───────── Mode visite : le capteur est coupé (vie privée du patient et de ses proches) ─────────
  // Vaut pour la visite manuelle comme pour la visite automatique (plusieurs personnes détectées).
  const visite = !!ch?.visite;
  const visiteAuto = !!ch?.visiteAuto;
  useEffect(() => {
    if (!actif) return;
    if (visite) {
      detecteur.arreter();
      arretEcoute.current?.();
      envoye.current = null;
    } else {
      detecteur.reinitialiser();
      void detecteur.demarrer();
    }
  }, [visite, actif, detecteur]);

  // ───────── Clavier ─────────
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (dansUnChamp(e) || e.metaKey || e.ctrlKey || e.altKey || !actif) return;
      const k = e.key.toUpperCase();
      const sim = SIMULATIONS.find((s) => s.cle === k);
      const rep = REPONSES.find((r) => r.cle === k);
      if (sim) boitier.simuler(chambre, sim.quoi);
      else if (rep) repondre(rep.texte);
      else if (k === 'M') ecouterMaintenant();
      else if (k === 'J') boitier.situation(chambre);
      else if (k === 'D') setPause((p) => !p);
      else if (k === 'V') setPanneau((p) => !p);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [actif, chambre, repondre, ecouterMaintenant]);

  const voixActuelle = voixListe.find((v) => v.voiceURI === reglages.voix) ?? voixListe[0];
  const essai = (soignant = false) =>
    ajouter({
      id: -2,
      chambre,
      soignant,
      interrompre: true,
      texte: soignant
        ? 'Bonsoir, c’est l’infirmière. Restez assis, j’arrive dans un instant.'
        : `Bonsoir${patient ? ` ${patient.civilite === 'M.' ? 'Monsieur' : 'Madame'} ${patient.nom}` : ''}, je suis Alad’2. Je veille sur vous cette nuit. Si vous voulez vous lever, appelez-moi.`,
    });
  const changerVoix = (r: Partial<ReglagesVoix>) => {
    const n = { ...reglagesRef.current, ...r };
    setReglages(n);
    reglagesRef.current = n;
    if (actif) void preparer(n);
  };
  const etatTexte = ch?.visite
    ? 'Mode visite · capteur coupé, alertes suspendues'
    : visiteAuto
      ? 'Plusieurs personnes · image masquée'
      : parle
      ? parle.soignant
        ? 'L’infirmière vous parle'
        : 'Alad’2 vous parle'
      : ecoute
        ? 'Je vous écoute…'
        : ch?.soignantEnRoute
          ? 'L’infirmière arrive'
          : ch?.arme
            ? 'Je veille sur vous'
            : 'En attente : patient couché';

  return (
    <div
      className={`bx ${ch?.lumiere ? 'bx-lumiere' : ''} ${ch?.alerte ? `bx-alerte-${ch.alerte}` : ''} ${ch?.statut === 'chute' ? 'bx-chute' : ''}`}
    >
      <header className="bx-haut">
        <div className="bx-marque">
          <Logo />
          <span>
            <strong>Alad’2</strong>
            <small>
              Chambre {chambre}
              {patient ? ` · ${patient.civilite} ${patient.nom}` : ''}
            </small>
          </span>
        </div>
        <div className="bx-etats">
          <span className={`bx-pastille ${connecte ? 'ok' : 'ko'}`}>
            <Icone nom={connecte ? 'wifi' : 'wifioff'} /> {connecte ? 'Multiplexe' : 'Hors ligne'}
          </span>
          <span className={`bx-pastille ${visite ? 'pause' : camEtat === 'active' ? (pause ? 'pause' : 'ok') : camEtat === 'erreur' ? 'ko' : ''}`}>
            <Icone nom="radar" />{' '}
            {visite
              ? 'Capteur coupé · visite'
              : visiteAuto
                ? 'Image masquée · plusieurs personnes'
                : camEtat === 'active'
                ? pause
                  ? 'Capteur en pause'
                  : 'Capteur actif'
                : camEtat === 'chargement'
                  ? 'Démarrage…'
                  : camEtat === 'erreur'
                    ? 'Caméra'
                    : 'Capteur éteint'}
          </span>
          <span className={`bx-pastille ${micro === 'local' ? 'ok' : micro === 'coupe' ? 'ko' : ''}`} title="Reconnaissance vocale sur l’appareil uniquement">
            <Icone nom="micro" /> {micro === 'local' ? 'Micro · sur l’appareil' : micro === 'coupe' ? 'Micro coupé · boutons' : micro === 'verification' ? 'Micro…' : 'Micro'}
          </span>
          <span className={`bx-pastille ${reglages.moteur === 'systeme' ? '' : piper === 'pret' ? 'ok' : piper === 'erreur' ? 'ko' : 'pause'}`}>
            <Icone nom="hautparleur" />{' '}
            {reglages.moteur === 'systeme'
              ? 'Voix du système'
              : piper === 'pret'
                ? `Voix ${VOIX_PIPER.find((v) => v.id === reglages.piper)?.nom ?? ''}`
                : piper === 'erreur'
                  ? 'Voix de secours'
                  : piper === 'chargement'
                    ? 'Chargement des voix…'
                    : 'Voix'}
          </span>
          <button className="bx-icone" onClick={() => setPanneau((p) => !p)} title="Réglages (V)">
            <Icone nom="reglages" />
          </button>
        </div>
      </header>

      <main className="bx-centre">
        <div className={`bx-galet ${parle ? 'parle' : ''} ${ecoute ? 'ecoute' : ''}`} aria-hidden="true">
          <div className="bx-halo" />
          <div className="bx-corps">
            <div className="bx-lumiere-int" />
            <div className="bx-grille">
              {Array.from({ length: 5 }, (_, i) => (
                <i key={i} style={{ animationDelay: `${i * 0.12}s` }} />
              ))}
            </div>
          </div>
        </div>
        <p className="bx-etat">
          {ecoute && <Icone nom="oreille" />} {etatTexte}
        </p>
        <div className="bx-sous-titres">
          {sousTitre && (
            <p className={`bx-alad ${parle ? 'actif' : ''} ${sousTitre.soignant ? 'soignant' : ''}`}>
              {sousTitre.soignant && <em>Infirmière · </em>}
              {sousTitre.texte}
            </p>
          )}
          {entendu && <p className="bx-patient">« {entendu} »</p>}
          {infoMicro && <p className="bx-info">{infoMicro} – utilisez les réponses ci-dessous</p>}
          {actif && voixListe.length === 0 && !(reglages.moteur === 'piper' && piper === 'pret') && (
            <p className="bx-info">Aucune voix française disponible : Alad’2 s’affiche en sous-titres</p>
          )}
          {dernierMvt && <p className="bx-mvt"><Icone nom="vertige" /> {dernierMvt}</p>}
        </div>
      </main>

      <aside className="bx-capteur">
        <div className="bx-capteur-titre">
          <span>Capteur de posture</span>
          <span className={camEtat === 'active' && !visite ? '' : 'off'}>{visite ? 'Visite' : visiteAuto ? 'Image masquée' : camEtat === 'active' ? 'En direct' : 'Éteint'}</span>
        </div>
        <div className="bx-capteur-vue">
          <Capteur mesureRef={mesureRef} ratio={detecteur.ratio} />
          {(camEtat !== 'active' || visite || visiteAuto) && (
            <div className={`bx-capteur-voile ${visite || visiteAuto ? 'opaque' : ''}`}>
              {visite ? (
                <span>Mode visite : capteur coupé</span>
              ) : visiteAuto ? (
                <span>Image masquée : plusieurs personnes.</span>
              ) : camEtat === 'erreur' ? (
                <>
                  <span>{detecteur.erreur}</span>
                  <button onClick={() => void detecteur.demarrer()}>Réessayer</button>
                </>
              ) : camEtat === 'chargement' ? (
                <span>Démarrage du capteur…</span>
              ) : (
                <button onClick={() => void detecteur.demarrer()}>Activer le capteur</button>
              )}
            </div>
          )}
          {camEtat === 'active' && !visite && (
            <span className="bx-capteur-posture" style={{ ['--pc' as string]: COULEUR_CAM[posture] }}>
              {LIBELLE_CAM[posture]}
              {agite && posture !== 'debout' && <em>agité</em>}
            </span>
          )}
        </div>
        {camEtat === 'active' && !visite && transmis && (
          <small className={`bx-transmis ${transmis.ok ? 'ok' : 'ko'}`}>
            {transmis.ok ? `Transmis au multiplexe : ${LIBELLE_CAM[transmis.posture]}` : `Non transmis (hors ligne) : ${LIBELLE_CAM[transmis.posture]}`}
          </small>
        )}
        <small className="bx-personnes">Personnes comptées : {camEtat === 'active' && !visite ? nbPersonnes : '–'}</small>
        <small>Squelette seulement · aucune image enregistrée ni transmise</small>
      </aside>

      <footer className="bx-secours">
        <div className="bx-groupe">
          <span>Simuler le capteur</span>
          {SIMULATIONS.map((s) => (
            <button key={s.quoi} onClick={() => boitier.simuler(chambre, s.quoi)} className={s.quoi === 'chute' ? 'danger' : ''}>
              {s.label} <kbd>{s.cle}</kbd>
            </button>
          ))}
          <button onClick={() => boitier.situation(chambre)} title="Rejoue la situation de ce patient décrite dans le dataset">
            <Icone nom="jouer" /> Situation du dataset <kbd>J</kbd>
          </button>
          <button onClick={() => setPause((p) => !p)} className={pause ? 'actif' : ''} disabled={camEtat !== 'active'}>
            {pause ? 'Reprendre caméra' : 'Pause caméra'} <kbd>D</kbd>
          </button>
        </div>
        <div className="bx-groupe">
          <span>Le patient répond</span>
          {REPONSES.map((r) => (
            <button key={r.cle} onClick={() => repondre(r.texte)} title={r.texte}>
              {r.label} <kbd>{r.cle}</kbd>
            </button>
          ))}
          <button onClick={ecouterMaintenant} className={ecoute ? 'actif' : ''} disabled={visite}>
            <Icone nom="micro" /> Parler <kbd>M</kbd>
          </button>
        </div>
      </footer>

      {panneau && (
        <div className="bx-reglages">
          <h3>
            Réglages du boîtier
            <button className="bx-icone" onClick={() => setPanneau(false)}>
              <Icone nom="fermer" />
            </button>
          </h3>

          <div className="bx-moteur">
            <button className={reglages.moteur === 'piper' ? 'actif' : ''} onClick={() => changerVoix({ moteur: 'piper' })}>
              Voix neuronales <small>locales · naturelles</small>
            </button>
            <button className={reglages.moteur === 'systeme' ? 'actif' : ''} onClick={() => changerVoix({ moteur: 'systeme' })}>
              Voix du système <small>secours</small>
            </button>
          </div>

          {reglages.moteur === 'piper' ? (
            <>
              <div className="bx-voix-liste" role="radiogroup" aria-label="Voix d’Alad’2">
                {VOIX_PIPER.map((v) => (
                  <button key={v.id} role="radio" aria-checked={reglages.piper === v.id} className={reglages.piper === v.id ? 'actif' : ''} onClick={() => changerVoix({ piper: v.id })}>
                    <strong>{v.nom}</strong>
                    <small>{v.description}</small>
                  </button>
                ))}
              </div>
              <label>
                Voix de l’infirmière (messages tapés)
                <select value={reglages.piperSoignant} onChange={(e) => changerVoix({ piperSoignant: e.target.value })}>
                  {VOIX_PIPER.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.nom} · {v.description}
                    </option>
                  ))}
                </select>
              </label>
              {piper === 'erreur' && <p className="bx-erreur">{lireEtatPiper().erreur || 'Voix neuronales indisponibles'} : voix du système utilisée.</p>}
              {piper === 'chargement' && <p>Chargement des voix (une fois, quelques secondes)…</p>}
            </>
          ) : (
            <>
              <label>
                Voix du système
                <select value={voixActuelle?.voiceURI ?? ''} onChange={(e) => changerVoix({ voix: e.target.value })}>
                  {voixListe.length === 0 && <option value="">Aucune voix française sur l’appareil</option>}
                  {voixListe.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Hauteur <output>{reglages.hauteur.toFixed(2)}</output>
                <input type="range" min={0.6} max={1.4} step={0.02} value={reglages.hauteur} onChange={(e) => changerVoix({ hauteur: +e.target.value })} />
              </label>
            </>
          )}
          <label>
            Débit <output>{reglages.debit.toFixed(2)}</output>
            <input type="range" min={0.7} max={1.3} step={0.05} value={reglages.debit} onChange={(e) => changerVoix({ debit: +e.target.value })} />
          </label>
          <div className="bx-essais">
            <button className="bx-essai" onClick={() => essai(false)}>
              <Icone nom="hautparleur" /> Essai Alad’2
            </button>
            <button className="bx-essai secondaire" onClick={() => essai(true)}>
              <Icone nom="message" /> Essai infirmière
            </button>
          </div>

          <h3>Connexion</h3>
          <label>
            Chambre surveillée
            <select value={chambre} onChange={(e) => changerChambre(e.target.value)}>
              {/* Numéros seulement : le boîtier ne connaît pas les autres patients. */}
              {(vue?.chambres.includes(chambre) ? vue.chambres : [chambre, ...(vue?.chambres ?? [])]).map((n) => (
                <option key={n} value={n}>
                  Chambre {n}
                </option>
              ))}
            </select>
          </label>
          <form
            className="bx-adresse"
            onSubmit={(e) => {
              e.preventDefault();
              setAdresseRefusee(!changerMultiplexe(adresse));
            }}
          >
            <label>
              Adresse du multiplexe
              <input
                value={adresse}
                onChange={(e) => {
                  setAdresse(e.target.value);
                  setAdresseRefusee(false);
                }}
                placeholder="http://192.168.1.20:3000"
                spellCheck={false}
              />
            </label>
            <button type="submit" disabled={adresse === multiplexe}>
              Se connecter
            </button>
          </form>
          {adresseRefusee && <p className="bx-info">Adresse invalide : indiquez une adresse http:// ou https://</p>}
          <p>
            {connecte ? 'Connecté' : 'Non connecté'} au multiplexe <b>{multiplexe}</b>.
          </p>
          <p>
            Voix et reconnaissance vocale sur l’appareil uniquement : rien n’est envoyé en ligne.
            {micro === 'coupe' && ' Reconnaissance locale indisponible ici : micro coupé, répondez avec les boutons.'}
          </p>
        </div>
      )}

      {!actif && (
        <button className="bx-activer" onClick={activer} autoFocus>
          <Logo taille={88} />
          <strong>Activer le boîtier Alad’2</strong>
          <span>Chambre {chambre} · autorisez la caméra et le micro</span>
          <span className="bx-activer-cta">Cliquer pour démarrer</span>
        </button>
      )}
    </div>
  );
}
