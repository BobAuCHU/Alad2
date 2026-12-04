// Le boîtier Alad'2, simulé sur un PC : lumière douce, haut-parleur, micro, caméra (squelette seulement).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Parole } from '../../../shared/types';
import { Detecteur, type EtatCamera, type Mesure, type PostureCam } from '../camera/detecteur';
import { ecouter, ecouteSurAppareil, messageErreur, verifierSurAppareil } from '../audio/ecoute';
import { debloquerVoix, dire, ecrireReglages, lireReglages, taire, voixFrancaises, voixSoignant, type ReglagesVoix } from '../audio/voix';
import { boitier, socket, useVueBoitier, type Simulation } from '../socket';
import { dansUnChamp } from '../hooks';
import Capteur, { COULEUR_CAM, LIBELLE_CAM } from '../components/Capteur';
import Icone from '../components/Icone';
import Logo from '../components/Logo';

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
  { cle: 'C', label: 'Chute', quoi: 'chute' },
];

export default function Boitier() {
  const chambre = (new URLSearchParams(location.search).get('chambre') ?? '01').padStart(2, '0').slice(-2);
  // Le boîtier ne reçoit que sa chambre et l'appel du patient (pas de dossier médical).
  const { vue, connecte } = useVueBoitier();
  const ch = vue?.chambre.numero === chambre ? vue.chambre : undefined;
  const patient = ch ? vue?.patient : undefined;
  const visiteRef = useRef(false);
  visiteRef.current = !!ch?.visite;

  const [actif, setActif] = useState(false);
  const [reglages, setReglages] = useState<ReglagesVoix>(lireReglages);
  const reglagesRef = useRef(reglages);
  const [voixListe, setVoixListe] = useState<SpeechSynthesisVoice[]>([]);
  const [panneau, setPanneau] = useState(false);
  const [parle, setParle] = useState<{ texte: string; soignant: boolean } | null>(null);
  const [sousTitre, setSousTitre] = useState<{ texte: string; soignant: boolean } | null>(null);
  const [ecoute, setEcoute] = useState(false);
  const [entendu, setEntendu] = useState('');
  const [infoMicro, setInfoMicro] = useState('');
  const [micro, setMicro] = useState<'verification' | 'local' | 'coupe'>('verification');
  const [camEtat, setCamEtat] = useState<EtatCamera>('eteinte');
  const [posture, setPosture] = useState<PostureCam>('absent');
  const [agite, setAgite] = useState(false);
  const [pause, setPause] = useState(false);
  const pauseRef = useRef(false);
  const mesureRef = useRef<Mesure | null>(null);
  const envoye = useRef<{ posture: PostureCam; agitation: boolean } | null>(null);
  const sexeRef = useRef<'H' | 'F'>('H');
  sexeRef.current = patient?.sexe ?? 'H';

  // ───────── Capteur ─────────
  const detecteur = useMemo(
    () =>
      new Detecteur(
        (m) => {
          mesureRef.current = m;
          setPosture((p) => (p === m.posture ? p : m.posture));
          setAgite((a) => (a === m.agitation ? a : m.agitation));
          if (pauseRef.current || m.posture === 'absent') return;
          const e = envoye.current;
          if (e && e.posture === m.posture && e.agitation === m.agitation) return;
          envoye.current = { posture: m.posture, agitation: m.agitation };
          const f = sexeRef.current === 'F';
          const position =
            m.posture !== 'au_sol'
              ? undefined
              : !m.points
                ? 'Au sol, hors du champ du capteur'
                : m.angle > 55
                  ? `${f ? 'Allongée' : 'Allongé'} au sol`
                  : `${f ? 'Assise' : 'Assis'} au sol`;
          boitier.mesure({ chambre, posture: m.posture, agitation: m.agitation, position });
        },
        setCamEtat,
      ),
    [chambre],
  );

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
      const voix = p.soignant ? voixSoignant(reglagesRef.current) : undefined;
      const phrases = p.texte.match(/[^.!?…]+[.!?…]*/g) ?? [p.texte];
      for (const ph of phrases) {
        if (gen !== generation.current) return;
        if (ph.trim()) await dire(ph.trim(), reglagesRef.current, voix);
      }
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
    const hello = () => boitier.hello(chambre);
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
  }, [chambre, ajouter, interrompre, detecteur]);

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

  // Mode visite : la caméra est réellement coupée (voyant éteint), puis relancée à la fin de la visite.
  const coupePourVisite = useRef(false);
  useEffect(() => {
    if (ch?.visite && camEtat === 'active') {
      coupePourVisite.current = true;
      detecteur.arreter();
      mesureRef.current = null;
    } else if (!ch?.visite && coupePourVisite.current) {
      coupePourVisite.current = false;
      envoye.current = null;
      detecteur.reinitialiser();
      void detecteur.demarrer();
    }
  }, [ch?.visite, camEtat, detecteur]);

  useEffect(() => {
    document.title = `Alad’2 · boîtier chambre ${chambre}`;
    (window as unknown as { __alad: unknown }).__alad = { detecteur, chambre };
    return () => detecteur.arreter();
  }, [detecteur, chambre]);

  const activer = () => {
    setActif(true);
    debloquerVoix(reglagesRef.current);
    void verifierSurAppareil().then((ok) => {
      setMicro(ok ? 'local' : 'coupe');
      if (!ok) setInfoMicro(messageErreur('hors-appareil'));
    });
    void detecteur.demarrer();
  };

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
      else if (k === 'D') setPause((p) => !p);
      else if (k === 'V') setPanneau((p) => !p);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [actif, chambre, repondre, ecouterMaintenant]);

  const voixActuelle = voixListe.find((v) => v.voiceURI === reglages.voix) ?? voixListe[0];
  const etatTexte = ch?.visite
    ? 'Mode visite · alertes suspendues'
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
          <span className={`bx-pastille ${camEtat === 'active' ? (pause ? 'pause' : 'ok') : camEtat === 'erreur' ? 'ko' : ch?.visite && coupePourVisite.current ? 'pause' : ''}`}>
            <Icone nom="radar" />{' '}
            {camEtat === 'active'
              ? pause
                ? 'Capteur en pause'
                : 'Capteur actif'
              : camEtat === 'chargement'
                ? 'Démarrage…'
                : camEtat === 'erreur'
                  ? 'Caméra'
                  : ch?.visite
                    ? 'Capteur coupé · visite'
                    : 'Capteur éteint'}
          </span>
          <span className={`bx-pastille ${micro === 'local' && !infoMicro ? 'ok' : micro === 'coupe' ? 'ko' : ''}`}>
            <Icone nom="micro" /> {micro === 'local' ? 'Micro · sur l’appareil' : micro === 'coupe' ? 'Micro coupé · boutons' : 'Micro'}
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
          {actif && voixListe.length === 0 && (
            <p className="bx-info">Aucune voix française installée sur l’appareil : Alad’2 s’affiche en sous-titres (pas de voix en ligne)</p>
          )}
        </div>
      </main>

      <aside className="bx-capteur">
        <div className="bx-capteur-vue">
          <Capteur mesureRef={mesureRef} />
          {camEtat !== 'active' && (
            <div className="bx-capteur-voile">
              {ch?.visite && camEtat !== 'chargement' ? (
                <span>Capteur coupé pendant la visite</span>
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
          {camEtat === 'active' && (
            <span className="bx-capteur-posture" style={{ ['--pc' as string]: COULEUR_CAM[posture] }}>
              {LIBELLE_CAM[posture]}
              {agite && posture !== 'debout' && <em>agité</em>}
            </span>
          )}
        </div>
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
          <button onClick={ecouterMaintenant} className={ecoute ? 'actif' : ''}>
            <Icone nom="micro" /> Parler <kbd>M</kbd>
          </button>
        </div>
      </footer>

      {panneau && (
        <div className="bx-reglages">
          <h3>
            Voix d’Alad’2
            <button className="bx-icone" onClick={() => setPanneau(false)}>
              <Icone nom="fermer" />
            </button>
          </h3>
          <label>
            Voix
            <select value={voixActuelle?.voiceURI ?? ''} onChange={(e) => setReglages((r) => ({ ...r, voix: e.target.value }))}>
              {voixListe.length === 0 && <option value="">Aucune voix française sur l’appareil</option>}
              {voixListe.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Débit <output>{reglages.debit.toFixed(2)}</output>
            <input type="range" min={0.6} max={1.3} step={0.02} value={reglages.debit} onChange={(e) => setReglages((r) => ({ ...r, debit: +e.target.value }))} />
          </label>
          <label>
            Hauteur <output>{reglages.hauteur.toFixed(2)}</output>
            <input type="range" min={0.6} max={1.4} step={0.02} value={reglages.hauteur} onChange={(e) => setReglages((r) => ({ ...r, hauteur: +e.target.value }))} />
          </label>
          <button
            className="bx-essai"
            onClick={() => ajouter({ id: -2, chambre, texte: `Bonsoir${patient ? ` ${patient.civilite === 'M.' ? 'Monsieur' : 'Madame'} ${patient.nom}` : ''}, je suis Alad’2. Je veille sur vous cette nuit.`, interrompre: true })}
          >
            <Icone nom="hautparleur" /> Écouter un essai
          </button>
          <p>
            Voix et reconnaissance vocale sur l’appareil uniquement : rien n’est envoyé en ligne
            {micro === 'coupe' ? ' (micro coupé : reconnaissance locale indisponible)' : ''} · réglages enregistrés sur ce poste.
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
