// Multiplexe : l'écran du poste des infirmières. Toutes les chambres, leurs alertes, et le tableau de bord de chacune.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ONGLETS_TRACES,
  type Chambre,
  type CouleurAlerte,
  type Critere,
  type EtatGlobal,
  type Intention,
  type NiveauRisque,
  type Notification,
  type OngletTrace,
  type Patient,
  type Statut,
} from '../../shared/types';
import { LIBELLE_INTENTION } from '../../shared/intentions';
import { ICONE_INTENTION, MOUVEMENT, RAISON } from '../../shared/alertes';
import { REPETITION, debloquerSons, jouerSon, volume, type Son } from './sons';
import { duree, infirmiere, useEtat, useTic } from './socket';
import { dansUnChamp, usePleinEcran } from './hooks';
import Icone from '../../ui/Icone';
import Logo from '../../ui/Logo';
import ActiverSon, { dejaActive } from './ActiverSon';

const RISQUE: Record<NiveauRisque, string> = { faible: 'Risque faible', intermediaire: 'Risque intermédiaire', haut: 'Risque haut' };
const RISQUE_COURT: Record<NiveauRisque, string> = { faible: 'Faible', intermediaire: 'Inter.', haut: 'Haut' };
const STATUT: Record<Statut, { label: string; icone: string }> = {
  repos: { label: 'Calme', icone: 'lune' },
  agite: { label: 'Agité · se réveille', icone: 'agite' },
  assis: { label: 'Assis au bord du lit', icone: 'assis' },
  attente: { label: 'Attend l’infirmière', icone: 'sablier' },
  debout: { label: 'Debout seul', icone: 'debout' },
  chute: { label: 'Chute', icone: 'chute' },
};
const RANG: Record<CouleurAlerte, number> = { jaune: 1, orange: 2, rouge: 3 };
const nomPatient = (p?: Patient) => (p ? `${p.civilite} ${p.prenom} ${p.nom}` : '');

type Onglet = 'direct' | 'ia' | 'dossier' | 'soignants' | 'nuit' | 'acces';
type Filtre = 'suivi' | 'toutes' | 'alerte' | 'haut' | 'echanges' | string;

/** A eu un échange avec Alad’2 cette nuit (réplique ou demande du patient). */
const aEchange = (c: Chambre) => c.dialogue.length > 0 || c.intentionsNuit.length > 0;
/** Chambre à suivre : alerte en cours, risque haut, ou échange avec Alad’2. C'est le filtre affiché par défaut. */
const aSuivre = (c: Chambre) => !!c.alerte || c.risque.niveau === 'haut' || aEchange(c);

/** Chambres visibles pour un filtre donné. */
function filtrer(chambres: Chambre[], patients: Patient[], filtre: Filtre): Chambre[] {
  switch (filtre) {
    case 'toutes':
      return chambres;
    case 'suivi':
      return chambres.filter(aSuivre);
    case 'alerte':
      return chambres.filter((c) => !!c.alerte);
    case 'haut':
      return chambres.filter((c) => c.risque.niveau === 'haut');
    case 'echanges':
      return chambres.filter(aEchange);
    default:
      return chambres.filter((c) => patients.find((p) => p.id === c.patientId)?.secteur === filtre);
  }
}

/** Chambre en alerte la plus urgente (rouge non prise en charge d'abord). */
function plusUrgente(chambres: Chambre[]): Chambre | undefined {
  return enAlerte(chambres)[0];
}
function enAlerte(chambres: Chambre[]): Chambre[] {
  return chambres
    .filter((c) => c.alerte)
    .sort(
      (a, b) =>
        Number(a.soignantEnRoute) - Number(b.soignantEnRoute) ||
        RANG[b.alerte!] - RANG[a.alerte!] ||
        (a.alerteDepuis ?? 0) - (b.alerteDepuis ?? 0),
    );
}

/** Ce qu'on montre pour expliquer une alerte : une icône pour ce que le capteur a vu, une pour ce que le patient a demandé. */
function raisonDe(c: Chambre): { icone: string; label: string; intention?: Intention } {
  if (c.statut === 'chute') return { icone: 'chute', label: 'Chute' };
  const r = c.alerteRaison ?? (c.statut === 'repos' ? undefined : c.statut === 'attente' ? 'demande' : (c.statut as 'agite' | 'assis' | 'debout'));
  if (r === 'demande' && c.intention) return { icone: ICONE_INTENTION[c.intention], label: LIBELLE_INTENTION[c.intention] };
  const base = r ? RAISON[r] : { icone: STATUT[c.statut].icone, label: STATUT[c.statut].label };
  return { ...base, intention: c.intention };
}

/** Pastille ronde avec une icône : la raison d'une alerte, lisible de loin. */
function Pastille({ icone, couleur, taille = 'm', titre }: { icone: string; couleur?: string; taille?: 's' | 'm' | 'l'; titre?: string }) {
  return (
    <span className={`pastille p-${taille} ${couleur ? `pc-${couleur}` : ''}`} title={titre}>
      <Icone nom={icone} epaisseur={2.2} />
    </span>
  );
}

function IconesAlerte({ c, taille = 'm' }: { c: Chambre; taille?: 's' | 'm' | 'l' }) {
  const r = raisonDe(c);
  return (
    <span className="icones-alerte">
      <Pastille icone={r.icone} couleur={c.alerte} taille={taille} titre={r.label} />
      {r.intention && <Pastille icone={ICONE_INTENTION[r.intention]} couleur="bleu" taille={taille} titre={LIBELLE_INTENTION[r.intention]} />}
    </span>
  );
}

export default function Multiplexe() {
  const { etat, connecte } = useEtat();
  const [sel, setSel] = useState('01');
  const [onglet, setOnglet] = useState<Onglet>('direct');
  const [filtre, setFiltre] = useState<Filtre>('suivi');
  // La fiche de la chambre est fermée par défaut : on l'ouvre avec un clic sur une chambre ou le bouton « Fiche ».
  const [ficheOuverte, setFicheOuverte] = useState(false);
  const [sonActif, setSonActif] = useState(dejaActive());
  const [muet, setMuet] = useState(false);
  const plein = usePleinEcran();
  const maintenant = useTic(1000);
  const vocal = useMessageVocal();

  useEffect(() => {
    document.documentElement.classList.add('html-mx');
    return () => document.documentElement.classList.remove('html-mx');
  }, []);

  // ───────── Sons : un motif par alerte nouvelle ou aggravée, répétition tant que personne n'y va ─────────
  const vus = useRef(new Map<string, { alerte?: string; depuis?: number; demandes: number; enRoute: boolean }>());
  const etatRef = useRef<EtatGlobal | null>(null);
  etatRef.current = etat;
  useEffect(() => {
    if (!etat) return;
    let son: Son | null = null;
    let aSelectionner: string | null = null;
    for (const c of etat.chambres) {
      const prev = vus.current.get(c.numero);
      const cur = { alerte: c.alerte, depuis: c.alerteDepuis, demandes: c.intentionsNuit.length, enRoute: c.soignantEnRoute };
      if (prev) {
        if (c.alerte && (c.alerte !== prev.alerte || c.alerteDepuis !== prev.depuis)) {
          // Une seule fois si l'infirmière est déjà en route : elle est prévenue sans devoir recliquer.
          const s: Son = c.statut === 'chute' ? 'chute' : c.alerte;
          if (!son || ordreSon(s) > ordreSon(son)) son = s;
          if (!c.soignantEnRoute) aSelectionner = c.numero;
        } else if (cur.demandes > prev.demandes && c.alerte) {
          son = son ?? 'demande';
          aSelectionner = aSelectionner ?? c.numero;
        }
        if (cur.enRoute && !prev.enRoute) son = son ?? 'ack';
      }
      vus.current.set(c.numero, cur);
    }
    if (son && !muet) jouerSon(son);
    if (aSelectionner && !(document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLInputElement)) {
      setSel(aSelectionner);
      setOnglet('direct');
    }
  }, [etat, muet]);

  useEffect(() => {
    let dernier = 0;
    const t = setInterval(() => {
      const e = etatRef.current;
      if (!e || muet) return;
      const c = e.chambres.find((x) => x.alerte === 'rouge' && !x.soignantEnRoute && !x.visite);
      if (!c) return;
      const s: Son = c.statut === 'chute' ? 'chute' : 'rouge';
      // Le boîtier parle peut-être sur le même haut-parleur : on se tait pendant qu'il parle.
      if (e.chambres.some((x) => x.parle)) return;
      if (Date.now() - dernier > (REPETITION[s] ?? 2400)) {
        dernier = Date.now();
        jouerSon(s);
      }
    }, 300);
    return () => clearInterval(t);
  }, [muet]);

  useEffect(() => volume(muet ? 0 : 0.9), [muet]);

  // Traçabilité : chaque ouverture d'un onglet du dossier est inscrite au registre des accès de la chambre.
  // Seulement si la fiche est réellement affichée : une fiche fermée n'est pas consultée.
  const charge = !!etat;
  useEffect(() => {
    if (charge && ficheOuverte && onglet in ONGLETS_TRACES) infirmiere.consultation(sel, onglet as OngletTrace);
  }, [charge, ficheOuverte, sel, onglet]);

  // ───────── Clavier ─────────
  const dernierR = useRef(0);
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      const etat = etatRef.current;
      if (dansUnChamp(e) || e.metaKey || e.ctrlKey || e.altKey || !etat) return;
      const u = plusUrgente(etat.chambres);
      const k = e.key.toLowerCase();
      if (k === ' ' && u && !u.soignantEnRoute) infirmiere.jyvais(u.numero);
      else if (k === 'p' && u) infirmiere.priseEnCharge(u.numero);
      else if (k === 'f') plein.basculer();
      else if (k === 'm') setMuet((m) => !m);
      else if (k === 'i') setFicheOuverte((o) => !o);
      else if (k === 'escape' && ficheOuverte) setFicheOuverte(false);
      else if (k === 'arrowright' || k === 'arrowleft') {
        // Les flèches ne parcourent que les chambres affichées par le filtre.
        const nums = filtrer(etat.chambres, etat.patients, filtre).map((c) => c.numero);
        if (nums.length)
          setSel((s) => {
            const i = nums.indexOf(s);
            return nums[i < 0 ? 0 : (i + (k === 'arrowright' ? 1 : -1) + nums.length) % nums.length];
          });
      } else if (k === 'r') {
        if (Date.now() - dernierR.current < 1000) infirmiere.reset();
        dernierR.current = Date.now();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [plein, filtre, ficheOuverte]);

  if (!etat) {
    return (
      <div className="chargement">
        <Logo taille={64} />
        Connexion au multiplexe…
      </div>
    );
  }

  const chambre = etat.chambres.find((c) => c.numero === sel) ?? etat.chambres[0];
  const patient = etat.patients.find((p) => p.id === chambre.patientId);
  const alertes = enAlerte(etat.chambres);
  const secteurs = [...new Set(etat.patients.map((p) => p.secteur))].sort();
  const visibles = filtrer(etat.chambres, etat.patients, filtre);
  const compte = (f: Filtre) => filtrer(etat.chambres, etat.patients, f).length;
  // Sans la fiche, la grille a toute la largeur : on y met davantage de colonnes.
  const n = visibles.length;
  // Tuiles lisibles avant tout : on garde assez de place pour le texte, quitte à faire défiler.
  const colonnes = ficheOuverte ? (n > 4 ? 3 : 2) : n > 12 ? 5 : n > 6 ? 4 : 3;
  const voir = (num: string) => {
    setSel(num);
    setOnglet('direct');
    setFicheOuverte(true);
  };

  return (
    <div className="mx">
      <header className="mx-entete">
        <div className="mx-marque">
          <Logo taille={40} />
          <div>
            <strong>Alad’2</strong>
            <span>Multiplexe · {etat.etablissement}</span>
          </div>
        </div>
        <div className="mx-service">
          {etat.service}
          <small>
            <Icone nom="donnees" /> {etat.chambres.length} patients · {etat.dataset}
          </small>
        </div>
        <div className="mx-legende">
          <span className="l-jaune">
            <Icone nom="agite" /> Agité
          </span>
          <span className="l-orange">
            <Icone nom="assis" /> Tente de se lever
          </span>
          <span className="l-rouge">
            <Icone nom="debout" /> Debout · chute
          </span>
          <span className="l-bleu">
            <Icone nom="cloche" /> Demande
          </span>
        </div>
        <div className="mx-horloge">
          {new Date(maintenant).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
          <small>{alertes.length ? `${alertes.length} alerte${alertes.length > 1 ? 's' : ''}` : 'aucune alerte'}</small>
        </div>
        <div className="mx-outils">
          <span className={`mx-co ${connecte ? 'ok' : 'ko'}`} title={connecte ? 'Connecté' : 'Déconnecté'}>
            <Icone nom={connecte ? 'wifi' : 'wifioff'} />
          </span>
          <button onClick={() => setMuet((m) => !m)} title="Son (M)">
            <Icone nom={muet ? 'silence' : 'hautparleur'} />
          </button>
          <button className={ficheOuverte ? 'actif' : ''} onClick={() => setFicheOuverte((o) => !o)} aria-pressed={ficheOuverte} title="Fiche de la chambre (I)">
            <Icone nom="dossier" /> Fiche
          </button>
          <button onClick={plein.basculer} title="Plein écran (F)">
            <Icone nom={plein.actif ? 'reduire' : 'pleinecran'} />
          </button>
          <BoutonReset />
        </div>
      </header>

      <Bandeau alertes={alertes} patients={etat.patients} maintenant={maintenant} onVoir={voir} />

      <main className={`mx-corps ${ficheOuverte ? 'avec-fiche' : ''}`}>
        <section className="mx-gauche">
          <nav className="mx-filtres" aria-label="Filtrer les chambres">
            <Icone nom="filtre" />
            {(
              [
                ['suivi', `À suivre · ${compte('suivi')}`],
                ['toutes', `Toutes · ${etat.chambres.length}`],
                ['alerte', `En alerte · ${alertes.length}`],
                ['haut', `Risque haut · ${compte('haut')}`],
                ['echanges', `Échanges Alad’2 · ${compte('echanges')}`],
                ...secteurs.map((s) => [s, s.replace('Secteur non renseigné', 'Sans secteur')]),
              ] as [Filtre, string][]
            ).map(([id, label]) => (
              <button key={id} className={`${filtre === id ? 'actif' : ''} ${id === 'alerte' && alertes.length ? 'alerte' : ''}`} onClick={() => setFiltre(id)}>
                {label}
              </button>
            ))}
          </nav>
          <div className="mx-plan" style={{ gridTemplateColumns: `repeat(${colonnes}, minmax(0, 1fr))` }}>
            {visibles.length === 0 && (
              <p className="vide">{filtre === 'suivi' ? 'Aucune chambre à suivre : tout est calme.' : 'Aucune chambre dans ce filtre.'}</p>
            )}
            {visibles.map((c) => (
              <Tuile
                key={c.numero}
                c={c}
                p={etat.patients.find((p) => p.id === c.patientId)}
                choisie={c.numero === chambre.numero}
                maintenant={maintenant}
                onChoisir={() => {
                  setSel(c.numero);
                  setFicheOuverte(true);
                }}
              />
            ))}
          </div>
        </section>

        {ficheOuverte && (
          <aside className="mx-fiche">
            <FicheEntete c={chambre} p={patient} maintenant={maintenant} vocal={vocal} onFermer={() => setFicheOuverte(false)} />
            <nav className="mx-onglets">
              {(
                [
                  ['direct', 'dialogue', 'En direct'],
                  ['ia', 'ia', 'Analyse IA'],
                  ['dossier', 'dossier', 'Dossier'],
                  ['soignants', 'note', 'Soignants'],
                  ['nuit', 'historique', 'Nuit'],
                  ['acces', 'bouclier', 'Accès'],
                ] as [Onglet, string, string][]
              ).map(([id, ic, label]) => (
                <button key={id} className={onglet === id ? 'actif' : ''} onClick={() => setOnglet(id)}>
                  <Icone nom={ic} /> {label}
                  {id === 'soignants' && chambre.notes.length > 0 && <i>{chambre.notes.length}</i>}
                  {id === 'ia' && chambre.mouvements.length > 0 && <i className="orange">{chambre.mouvements.length}</i>}
                  {id === 'nuit' && chambre.chutes.length > 0 && <i className="rouge">{chambre.chutes.length}</i>}
                </button>
              ))}
            </nav>
            <div className="mx-fiche-corps">
              {onglet === 'direct' && <Direct c={chambre} p={patient} maintenant={maintenant} />}
              {onglet === 'ia' && <AnalyseIA c={chambre} />}
              {onglet === 'dossier' && patient && <DossierVue c={chambre} p={patient} dataset={etat.dataset} />}
              {onglet === 'soignants' && <Soignants c={chambre} />}
              {onglet === 'nuit' && <Nuit c={chambre} />}
              {onglet === 'acces' && <Acces c={chambre} />}
            </div>
          </aside>
        )}
      </main>

      <Notifications etat={etat} maintenant={maintenant} onVoir={voir} />

      {!sonActif && (
        <ActiverSon
          titre="Activer le son du multiplexe"
          detail="Les alertes sont sonores : un clic suffit."
          onActiver={() => {
            debloquerSons();
            setSonActif(true);
          }}
        />
      )}
    </div>
  );
}

const ordreSon = (s: Son) => ({ ack: 0, demande: 1, jaune: 2, orange: 3, rouge: 4, chute: 5 })[s];

function BoutonReset() {
  const [arme, setArme] = useState(false);
  useEffect(() => {
    if (!arme) return;
    const t = setTimeout(() => setArme(false), 3000);
    return () => clearTimeout(t);
  }, [arme]);
  return (
    <button
      className={arme ? 'confirmer' : ''}
      title="Réinitialiser la démo (R R)"
      onClick={() => {
        if (arme) {
          infirmiere.reset();
          setArme(false);
        } else setArme(true);
      }}
    >
      <Icone nom="reset" /> {arme ? 'Confirmer' : ''}
    </button>
  );
}

// ───────────────────────── Bandeau d'alerte ─────────────────────────

function EnRoute({ c, maintenant, court }: { c: Chambre; maintenant: number; court?: boolean }) {
  // L'alerte s'est aggravée après le « J'y vais » : l'infirmière reste en route, on montre la nouvelle raison.
  const aggravee = (c.alerteDepuis ?? 0) > (c.soignantEnRouteAt ?? Infinity);
  return (
    <span className={`en-route ${aggravee ? 'aggravee' : ''}`}>
      <Icone nom="pas" /> {court ? 'En route' : 'Infirmière en route'} · {duree((maintenant - (c.soignantEnRouteAt ?? maintenant)) / 1000)}
      {aggravee && !court && <em>situation aggravée</em>}
    </span>
  );
}

function BoutonJyvais({ c, petit, kbd }: { c: Chambre; petit?: boolean; kbd?: boolean }) {
  return (
    <button
      className={`btn-jyvais ${petit ? 'petit' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        infirmiere.jyvais(c.numero);
      }}
    >
      J’y vais {kbd && <kbd>Espace</kbd>}
    </button>
  );
}

/** Nombre de cartes d'alerte affichées en haut : au-delà, un bouton « + N ». */
const CARTES_MAX = 4;

function Bandeau({ alertes, patients, maintenant, onVoir }: { alertes: Chambre[]; patients: Patient[]; maintenant: number; onVoir: (n: string) => void }) {
  if (!alertes.length) {
    return (
      <div className="mx-bandeau calme" role="status">
        <Icone nom="bouclier" /> <span>Toutes les chambres sont calmes · les boîtiers Alad’2 veillent</span>
      </div>
    );
  }
  const visibles = alertes.slice(0, CARTES_MAX);
  const reste = alertes.length - visibles.length;
  return (
    <section className="mx-alertes" aria-label={`${alertes.length} alerte${alertes.length > 1 ? 's' : ''} en cours`} aria-live="polite">
      {visibles.map((c, i) => (
        <CarteAlerte key={c.numero} c={c} p={patients.find((x) => x.id === c.patientId)} maintenant={maintenant} principale={i === 0} onVoir={onVoir} />
      ))}
      {reste > 0 && (
        <button className="mx-alertes-plus" onClick={() => onVoir(alertes[CARTES_MAX].numero)}>
          + {reste} autre{reste > 1 ? 's' : ''} alerte{reste > 1 ? 's' : ''}
        </button>
      )}
    </section>
  );
}

/**
 * Une alerte, lisible de loin : le numéro de chambre, ce que le capteur a vu (icône + mot), depuis quand.
 * La couleur n'est jamais seule : l'icône et le texte disent la même chose.
 */
function CarteAlerte({ c, p, maintenant, principale, onVoir }: { c: Chambre; p?: Patient; maintenant: number; principale: boolean; onVoir: (n: string) => void }) {
  const chute = c.statut === 'chute';
  const r = raisonDe(c);
  const titre = chute ? 'CHUTE' : c.alerteTitre ?? r.label;
  const depuis = duree((maintenant - (c.alerteDepuis ?? maintenant)) / 1000);
  return (
    <article className={`carte-alerte a-${c.alerte} ${chute ? 'chute' : ''} ${c.soignantEnRoute ? 'en-route' : ''} ${principale ? 'principale' : ''}`}>
      <button className="carte-voir" onClick={() => onVoir(c.numero)} aria-label={`Chambre ${c.numero} : ${titre}, ${nomPatient(p) || 'patient'}, depuis ${depuis}. Ouvrir la fiche`}>
        <span className="carte-ch">
          <small>Chambre</small>
          {c.numero}
        </span>
        <Pastille icone={r.icone} couleur={c.alerte} taille="l" />
        <span className="carte-texte">
          <strong>{titre}</strong>
          <span>
            {nomPatient(p)} · depuis {depuis}
            {c.soignantEnRoute ? ' · infirmière en route' : ''}
          </span>
        </span>
      </button>
      {principale && (
        <div className="carte-actions">
          {c.soignantEnRoute ? <EnRoute c={c} maintenant={maintenant} /> : <BoutonJyvais c={c} kbd />}
          <button className="btn-pris" onClick={() => infirmiere.priseEnCharge(c.numero)}>
            <Icone nom="pris" /> Pris en charge <kbd>P</kbd>
          </button>
        </div>
      )}
    </article>
  );
}

/** Ce que voit le capteur du boîtier, en direct (même avant la mise en surveillance). */
const POSTURE_CAPTEUR: Record<Chambre['posture'], string> = { absent: 'personne', allongee: 'couché', assise: 'assis', debout: 'debout', au_sol: 'au sol' };

// ───────────────────────── Tuile d'une chambre ─────────────────────────

/** Ce que la tuile dit d'un coup d'œil : un libellé, une icône, une précision. Toujours écrit, jamais seulement coloré. */
function etatTuile(c: Chambre, maintenant: number): { label: string; detail: string; icone: string } {
  if (c.alerte) {
    const r = raisonDe(c);
    const depuis = duree((maintenant - (c.alerteDepuis ?? maintenant)) / 1000);
    return {
      label: c.statut === 'chute' ? 'CHUTE' : c.alerteTitre ?? r.label,
      detail: c.soignantEnRoute ? `Infirmière en route · ${depuis}` : `Depuis ${depuis}`,
      icone: r.icone,
    };
  }
  if (c.visite) return { label: 'Visite', detail: 'Alertes suspendues · caméra coupée', icone: 'visite' };
  if (!c.boitier) return { label: 'Pas de boîtier', detail: 'Aucune surveillance', icone: 'lune' };
  if (c.arme) return { label: 'Calme · couché', detail: 'Surveillance active', icone: 'lune' };
  return { label: 'Attend le coucher', detail: 'Surveillance pas encore armée', icone: 'lit' };
}

function Tuile({ c, p, choisie, maintenant, onChoisir }: { c: Chambre; p?: Patient; choisie: boolean; maintenant: number; onChoisir: () => void }) {
  const etat = etatTuile(c, maintenant);
  const dernier = c.journal[c.journal.length - 1];
  return (
    <article
      className={`tuile ${c.alerte ? `a-${c.alerte}` : ''} ${c.statut === 'chute' ? 'chute' : ''} ${choisie ? 'choisie' : ''} ${c.visite ? 'visite' : ''} ${c.soignantEnRoute ? 'en-route' : ''}`}
      onClick={onChoisir}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onChoisir();
        }
      }}
      tabIndex={0}
      aria-current={choisie ? 'true' : undefined}
      aria-label={`Chambre ${c.numero}, ${p ? nomPatient(p) : 'patient inconnu'}, ${etat.label}. ${etat.detail}`}
    >
      <header>
        <span className="tuile-num">{c.numero}</span>
        <span className="tuile-patient">
          <strong>{p ? `${p.civilite} ${p.nom}` : '—'}</strong>
          <small>{p ? `${p.dossier.age} ans` : ''}</small>
        </span>
        <span className={`risque r-${c.risque.niveau}`} title={`${RISQUE[c.risque.niveau]} : ${c.risque.raison}`}>
          {RISQUE_COURT[c.risque.niveau]}
        </span>
      </header>
      <div className="tuile-etat">
        <Pastille icone={etat.icone} couleur={c.alerte} taille="m" />
        <div>
          <strong>{etat.label}</strong>
          <small>{etat.detail}</small>
        </div>
      </div>
      <footer>
        {c.alerte && (c.soignantEnRoute ? <EnRoute c={c} maintenant={maintenant} court /> : <BoutonJyvais c={c} petit />)}
        {c.visiteAuto && !c.visite && <span className="tuile-mvt">Plusieurs personnes · image masquée</span>}
        {c.mouvements.length > 0 && !c.alerte && (
          <span className="tuile-mvt" title={c.mouvements.map((m) => MOUVEMENT[m.type].label).join(', ')}>
            <Icone nom="vertige" /> {c.mouvements.length} mouvement{c.mouvements.length > 1 ? 's' : ''}
          </span>
        )}
        <span className={`tuile-boitier ${c.parle ? 'parle' : c.ecoute ? 'ecoute' : ''} ${c.boitier ? '' : 'absent'}`}>
          <Icone nom={c.parle ? 'hautparleur' : c.ecoute ? 'oreille' : 'radar'} />
          {c.parle ? 'Alad’2 parle' : c.ecoute ? 'Alad’2 écoute' : c.boitier ? 'Boîtier' : 'Hors ligne'}
        </span>
      </footer>
      {dernier && (
        <p className="tuile-dernier">
          <time>{dernier.heure}</time> {dernier.texte}
        </p>
      )}
    </article>
  );
}

// ───────────────────────── Notifications ─────────────────────────

const DUREE_NOTIF: Record<Notification['couleur'], number> = { vert: 5000, bleu: 9000, jaune: 8000, orange: 10000, rouge: 12000 };

function Notifications({ etat, maintenant, onVoir }: { etat: EtatGlobal; maintenant: number; onVoir: (n: string) => void }) {
  const [fermees, setFermees] = useState<Set<number>>(new Set());
  // Une même alerte répétée (ex. plusieurs tentatives de lever) n'apparaît qu'une fois : la plus récente.
  const derniere = new Map<string, number>();
  for (const n of etat.notifications) derniere.set(`${n.chambre}|${n.titre}`, n.id);
  const visibles = etat.notifications
    .filter((n) => derniere.get(`${n.chambre}|${n.titre}`) === n.id)
    .filter((n) => {
      if (fermees.has(n.id)) return false;
      const c = etat.chambres.find((x) => x.numero === n.chambre);
      // Une alerte rouge reste affichée tant que personne n'y va.
      if (n.couleur === 'rouge' && c?.alerte === 'rouge' && !c.soignantEnRoute && maintenant - n.at < 120_000) return true;
      return maintenant - n.at < DUREE_NOTIF[n.couleur];
    })
    .slice(-5)
    .reverse();
  if (!visibles.length) return null;
  return (
    <div className="notifs" aria-live="polite">
      {visibles.map((n) => {
        const p = etat.patients.find((x) => x.chambre === n.chambre);
        const icone =
          n.raison === 'jyvais' ? 'pas' : n.raison === 'message' ? 'message' : n.raison === 'visite' ? 'visite' : n.raison === 'demande' && n.intention ? ICONE_INTENTION[n.intention] : RAISON[n.raison].icone;
        return (
          <div key={n.id} className={`notif n-${n.couleur}`} onClick={() => onVoir(n.chambre)}>
            <Pastille icone={icone} couleur={n.couleur} taille="m" />
            {n.intention && n.raison !== 'demande' && <Pastille icone={ICONE_INTENTION[n.intention]} couleur="bleu" taille="s" />}
            <div>
              <strong>
                Ch. {n.chambre} · {n.titre}
              </strong>
              <span>
                {p ? `${p.civilite} ${p.nom}` : ''}
                {n.detail ? ` · ${n.detail}` : ''}
              </span>
            </div>
            <button
              title="Fermer"
              onClick={(e) => {
                e.stopPropagation();
                setFermees((f) => new Set(f).add(n.id));
              }}
            >
              <Icone nom="fermer" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

// ───────────────────────── Fiche (tableau de bord d'une chambre) ─────────────────────────

function FicheEntete({ c, p, maintenant, vocal, onFermer }: { c: Chambre; p?: Patient; maintenant: number; vocal: Vocal; onFermer: () => void }) {
  return (
    <div className={`fiche-entete ${c.alerte ? `a-${c.alerte}` : ''}`}>
      <div className="fiche-haut">
        <div className="fiche-ch">
          <small>Chambre</small>
          {c.numero}
        </div>
        <div className="fiche-id">
          <strong>{nomPatient(p)}</strong>
          <span>
            {p?.dossier.age} ans · {p?.motif} · {p?.secteur.replace('Secteur non renseigné', 'secteur non renseigné')}
          </span>
        </div>
        <span className={`risque gros r-${c.risque.niveau}`}>{RISQUE[c.risque.niveau]}</span>
        <button className="fiche-fermer" onClick={onFermer} title="Fermer la fiche (Échap)" aria-label="Fermer la fiche">
          <Icone nom="fermer" />
        </button>
      </div>
      <div className="fiche-parler">
        <BoutonParler c={c} vocal={vocal} gros />
        {vocal.erreur && <p className="parler-erreur">{vocal.erreur}</p>}
      </div>
      <div className="fiche-actions">
        {c.alerte && <IconesAlerte c={c} taille="s" />}
        {c.alerte && <span className="fiche-alerte">{c.statut === 'chute' ? 'CHUTE' : c.alerteTitre}</span>}
        <span className="fiche-espace" />
        {c.alerte && (c.soignantEnRoute ? <EnRoute c={c} maintenant={maintenant} court /> : <BoutonJyvais c={c} petit />)}
        {c.alerte && (
          <button className="btn-pris petit" onClick={() => infirmiere.priseEnCharge(c.numero)}>
            <Icone nom="pris" /> Pris en charge
          </button>
        )}
        <button className={`btn-leger ${c.visite ? 'actif' : ''}`} onClick={() => infirmiere.visite(c.numero, !c.visite)} title="Mode visite : pas d’alerte">
          <Icone nom="visite" /> {c.visite ? 'Fin visite' : 'Visite'}
        </button>
      </div>
    </div>
  );
}

function Direct({ c, p, maintenant }: { c: Chambre; p?: Patient; maintenant: number }) {
  const fin = useRef<HTMLDivElement>(null);
  useEffect(() => {
    fin.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [c.dialogue.length]);
  const st = STATUT[c.statut];
  return (
    <div className="direct">
      <div className={`direct-statut ${c.alerte ? `a-${c.alerte}` : ''}`}>
        <Icone nom={c.visite ? 'visite' : st.icone} taille="2rem" />
        <div>
          <strong>{c.visite ? 'Visite en cours' : c.visiteAuto ? 'Plusieurs personnes' : st.label}</strong>
          <span>
            {c.intention ? `Motif : ${LIBELLE_INTENTION[c.intention]}` : c.boitier ? (c.arme ? 'Surveillance active' : 'Boîtier en attente du patient couché') : 'Pas de boîtier connecté'}
            {c.lumiere ? ' · lumière allumée' : ''}
            {c.visiteAuto && !c.visite ? ' · image masquée, alertes actives' : ''}
            {c.boitier && !c.visite && c.posture !== 'absent' ? ` · capteur : ${POSTURE_CAPTEUR[c.posture]}` : ''}
          </span>
        </div>
        {c.boitier && (
          <span className={`direct-boitier ${c.parle ? 'parle' : c.ecoute ? 'ecoute' : ''}`}>
            {c.parle ? 'Alad’2 parle' : c.ecoute ? 'Alad’2 écoute' : 'Boîtier connecté'}
          </span>
        )}
      </div>

      {c.chuteEnCours && (
        <div className="direct-chute">
          <div>
            <small>Au sol depuis</small>
            <strong>{duree((maintenant - c.chuteEnCours.at) / 1000)}</strong>
          </div>
          <div>
            <small>Position</small>
            <strong>{c.chuteEnCours.position}</strong>
          </div>
          <div>
            <small>Avant la chute</small>
            <strong>
              {c.chuteEnCours.depuis}
              {c.chuteEnCours.intention ? ` · ${c.chuteEnCours.intention.toLowerCase()}` : ''}
            </strong>
          </div>
          {c.chuteEnCours.reponses.length > 0 && (
            <ul>
              {c.chuteEnCours.reponses.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="direct-dialogue">
        {c.dialogue.length === 0 && <p className="vide">Aucun échange cette nuit. Alad’2 parle au patient dès qu’il se réveille.</p>}
        {c.dialogue.map((d) => (
          <div key={d.id} className={`bulle ${d.de}`}>
            <span>
              {d.de === 'alad' ? 'Alad’2' : d.de === 'patient' ? (p ? `${p.civilite} ${p.nom}` : 'Patient') : 'Infirmière'} · {d.heure}
            </span>
            <p>{d.texte}</p>
          </div>
        ))}
        <div ref={fin} />
      </div>

      <Parler c={c} />
    </div>
  );
}

const MESSAGES_RAPIDES = ['J’arrive tout de suite.', 'Restez assis, j’arrive.', 'Ne bougez pas, je suis là dans un instant.', 'Je vous apporte à boire.'];

/**
 * Message vocal vers le boîtier : un clic pour commencer à parler, un clic pour envoyer.
 * L'enregistrement est partagé par le bouton de la fiche (toujours visible) et le panneau « En direct ».
 */
function useMessageVocal() {
  const [enreg, setEnreg] = useState<{ debut: number; chambre: string } | null>(null);
  const [erreur, setErreur] = useState('');
  const mr = useRef<MediaRecorder | null>(null);
  const annule = useRef(false);
  useTic(enreg ? 250 : 60_000);

  const demarrer = async (numero: string) => {
    if (mr.current) return;
    setErreur('');
    try {
      const flux = await navigator.mediaDevices.getUserMedia({ audio: true });
      const m = new MediaRecorder(flux);
      const morceaux: Blob[] = [];
      const debut = Date.now();
      annule.current = false;
      m.ondataavailable = (e) => e.data.size && morceaux.push(e.data);
      m.onstop = async () => {
        flux.getTracks().forEach((t) => t.stop());
        const d = (Date.now() - debut) / 1000;
        if (annule.current || d < 0.5) return;
        const blob = new Blob(morceaux, { type: m.mimeType || 'audio/webm' });
        infirmiere.audio(numero, await blob.arrayBuffer(), blob.type, d);
      };
      m.start();
      mr.current = m;
      setEnreg({ debut, chambre: numero });
    } catch {
      setErreur('Micro indisponible : autorisez-le dans Chrome, ou envoyez un message écrit.');
    }
  };
  const arreter = (envoyer: boolean) => {
    annule.current = !envoyer;
    mr.current?.stop();
    mr.current = null;
    setEnreg(null);
  };
  useEffect(() => () => mr.current?.stop(), []);
  return { enreg, erreur, demarrer, arreter };
}
type Vocal = ReturnType<typeof useMessageVocal>;

function BoutonParler({ c, vocal, gros }: { c: Chambre; vocal: Vocal; gros?: boolean }) {
  const { enreg } = vocal;
  const ici = enreg?.chambre === c.numero;
  const ailleurs = !!enreg && !ici;
  const taille = gros ? 'gros' : '';
  if (ici) {
    return (
      <span className="parler-en-cours">
        <button className={`btn-micro enreg ${taille}`} onClick={() => vocal.arreter(true)} title="Envoyer le message au boîtier">
          <Icone nom="envoyer" /> Envoyer · {duree((Date.now() - enreg.debut) / 1000)}
        </button>
        <button className="btn-leger" onClick={() => vocal.arreter(false)}>
          Annuler
        </button>
      </span>
    );
  }
  return (
    <button
      className={`btn-micro ${taille}`}
      onClick={() => void vocal.demarrer(c.numero)}
      disabled={!c.boitier || ailleurs}
      title={!c.boitier ? 'Aucun boîtier connecté dans cette chambre' : ailleurs ? `Un message est déjà en cours pour la chambre ${enreg?.chambre}` : 'Parler au patient'}
    >
      <Icone nom="micro" /> {ailleurs ? `Message en cours · ch. ${enreg?.chambre}` : 'Parler au patient'}
    </button>
  );
}

function Parler({ c }: { c: Chambre }) {
  const [texte, setTexte] = useState('');

  const envoyer = (t: string) => {
    if (!t.trim()) return;
    infirmiere.message(c.numero, t);
    setTexte('');
  };

  return (
    <div className="parler">
      <div className="parler-ligne">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            envoyer(texte);
          }}
        >
          <input value={texte} onChange={(e) => setTexte(e.target.value)} placeholder={c.boitier ? 'Message lu par le boîtier…' : 'Aucun boîtier connecté'} disabled={!c.boitier} />
          <button type="submit" disabled={!c.boitier || !texte.trim()} title="Envoyer">
            <Icone nom="envoyer" />
          </button>
        </form>
      </div>
      <div className="parler-rapides">
        {MESSAGES_RAPIDES.map((m) => (
          <button key={m} onClick={() => envoyer(m)} disabled={!c.boitier}>
            {m}
          </button>
        ))}
      </div>
    </div>
  );
}

// ───────────────────────── Analyse IA ─────────────────────────

const SOURCE: Record<Critere['source'], { label: string; icone: string }> = {
  dossier: { label: 'Dossier', icone: 'dossier' },
  soignants: { label: 'Soignants', icone: 'note' },
  boitier: { label: 'Boîtier', icone: 'radar' },
};

function SourceChip({ s }: { s: Critere['source'] }) {
  return (
    <span className={`source s-${s}`}>
      <Icone nom={SOURCE[s].icone} /> {SOURCE[s].label}
    </span>
  );
}

function Criteres({ titre, liste, mode }: { titre: string; liste: Critere[]; mode: 'ou' | 'inter' }) {
  return (
    <div className="criteres">
      <h5>{titre}</h5>
      <ul>
        {liste.map((cr, i) => (
          <li key={i} className={cr.vrai ? 'vrai' : ''}>
            <span className="coche">{cr.vrai ? <Icone nom="check" /> : null}</span>
            <span className="crit-txt">
              {mode === 'ou' && i > 0 && <em>OU </em>}
              {cr.label}
              {cr.detail && <small>{cr.detail}</small>}
            </span>
            {cr.vrai && <SourceChip s={cr.source} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Icône d'une ligne de l'analyse du boîtier. */
const iconeLigne = (l: string) =>
  /^Suggestion/.test(l)
    ? 'ampoule'
    : /^Chute/.test(l)
      ? 'chute'
      : /Instabilit|rassis|tentatives|Redressement/i.test(l)
        ? 'vertige'
        : /lever/.test(l)
          ? 'debout'
          : /toilettes/i.test(l)
            ? 'toilettes'
            : /boire/i.test(l)
              ? 'boire'
              : /Nuit calme|Aucun/.test(l)
                ? 'lune'
                : 'radar';

function AnalyseIA({ c }: { c: Chambre }) {
  const r = c.risque;
  const [flash, setFlash] = useState(false);
  const precedent = useRef(r.niveau);
  useEffect(() => {
    if (precedent.current !== r.niveau) {
      setFlash(true);
      const t = setTimeout(() => setFlash(false), 2500);
      precedent.current = r.niveau;
      return () => clearTimeout(t);
    }
  }, [r.niveau]);
  const vrais = [...r.criteresHaut.filter((x) => x.vrai).map((x) => ({ ...x, haut: true })), ...r.criteresIntermediaire.filter((x) => x.vrai).map((x) => ({ ...x, haut: false }))];
  const niveaux: NiveauRisque[] = ['faible', 'intermediaire', 'haut'];
  return (
    <div className="ia">
      <section className={`ia-verdict r-${r.niveau} ${flash ? 'flash' : ''}`}>
        <div className="ia-verdict-haut">
          <div>
            <small>Risque de chute</small>
            <strong>{RISQUE[r.niveau].replace('Risque ', '').toUpperCase()}</strong>
          </div>
          <div className="ia-echelle" aria-hidden="true">
            {niveaux.map((n) => (
              <span key={n} className={`${n === r.niveau ? 'actif' : ''} e-${n}`}>
                {RISQUE_COURT[n]}
              </span>
            ))}
          </div>
        </div>
        <p>
          <b>Pourquoi :</b> {r.raison}
        </p>
      </section>

      {c.mouvements.length > 0 && (
        <section className="ia-mouvements">
          <h4>
            <Icone nom="vertige" /> Mouvements anormaux vus par le boîtier
          </h4>
          {c.mouvements
            .slice()
            .reverse()
            .map((m) => (
              <div key={m.id} className="ia-mvt">
                <Pastille icone={m.type === 'rassis_brutal' ? 'rassis' : m.type === 'tentatives_multiples' ? 'reset' : 'vertige'} couleur="orange" taille="m" />
                <div>
                  <strong>{MOUVEMENT[m.type].label}</strong>
                  <span>
                    {m.heure} · {m.detail}
                  </span>
                </div>
                <em>{MOUVEMENT[m.type].hypothese}</em>
              </div>
            ))}
        </section>
      )}

      <section>
        <h4>
          <Icone nom="liste" /> Ce qui fait ce niveau
        </h4>
        {vrais.length ? (
          <div className="ia-cartes">
            {vrais.map((cr, i) => (
              <div key={i} className={`ia-carte ${cr.haut ? 'haut' : 'inter'}`}>
                <span className="ia-carte-tag">{cr.haut ? 'Critère haut risque' : 'Critère intermédiaire'}</span>
                <strong>{cr.label}</strong>
                {cr.detail && <small>{cr.detail}</small>}
                <SourceChip s={cr.source} />
              </div>
            ))}
          </div>
        ) : (
          <p className="vide">Aucun critère de l’algorithme n’est rempli.</p>
        )}
      </section>

      {(r.facteurs.length > 0 || r.medicaments.length > 0) && (
        <section>
          <h4>
            <Icone nom="alerte" /> Facteurs aggravants
          </h4>
          <div className="ia-facteurs">
            {r.facteurs.map((f, i) => (
              <span key={i} className="ia-facteur">
                <Icone nom={f.icone} /> {f.texte}
              </span>
            ))}
          </div>
          {r.medicaments.length > 0 && (
            <div className="ia-meds">
              {r.medicaments.map((m) => (
                <span key={m.nom} className="ia-med">
                  <Icone nom="pilule" /> <b>{m.nom}</b> {m.risque}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="ia-deux">
        <section>
          <h4>
            <Icone nom="radar" /> Cette nuit
          </h4>
          <ul className="ia-lignes">
            {c.analyseBoitier.map((l, i) => (
              <li key={i} className={l.startsWith('Suggestion') ? 'suggestion' : ''}>
                <Icone nom={iconeLigne(l)} /> {l}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h4>
            <Icone nom="note" /> Retours soignants
          </h4>
          {r.signaux.length ? (
            <div className="ia-signaux">
              {r.signaux.map((s, i) => (
                <span key={i}>{s}</span>
              ))}
            </div>
          ) : (
            <p className="vide">Rien de particulier relevé.</p>
          )}
        </section>
      </div>

      <section className="ia-afaire">
        <h4>
          <Icone nom="check" /> À faire
        </h4>
        <ol>
          {r.recommandations.slice(0, 4).map((f, i) => (
            <li key={i}>{f}</li>
          ))}
        </ol>
        {r.recommandations.length > 4 && (
          <details>
            <summary>{r.recommandations.length - 4} autre(s)</summary>
            <ol start={5}>
              {r.recommandations.slice(4).map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ol>
          </details>
        )}
      </section>

      <details className="ia-algo">
        <summary>
          <Icone nom="chevron" /> Voir l’algorithme complet
        </summary>
        <div className="ia-grille">
          <Criteres titre="Haut risque si au moins un :" liste={r.criteresHaut} mode="ou" />
          <Criteres titre="Sinon, intermédiaire si :" liste={r.criteresIntermediaire} mode="inter" />
        </div>
      </details>

      <p className="ia-mention">
        <Icone nom="ia" /> IA locale et explicable : algorithme clinique + lecture du dossier, des retours soignants et du boîtier. Aucune donnée ne quitte la
        clinique. Aide à la décision, validée par l’équipe médicale.
      </p>
    </div>
  );
}

// ───────────────────────── Dossier (dataset) ─────────────────────────

const FRIED: [keyof Patient['dossier']['fried'], string][] = [
  ['perteDePoids', 'Perte de poids'],
  ['epuisement', 'Épuisement'],
  ['activiteFaible', 'Activité faible'],
  ['lenteur', 'Lenteur de marche'],
  ['faiblesse', 'Faiblesse musculaire'],
];

function DossierVue({ c, p, dataset }: { c: Chambre; p: Patient; dataset: string }) {
  const d = p.dossier;
  const l = p.source;
  const lignes: [string, React.ReactNode][] = [
    ['Patient', `${nomPatient(p)} · ${d.age} ans · ${d.poids} kg`],
    ['Lit · secteur', `${l.lit || '—'} · ${l.secteur || 'non renseigné'} · J+${l.joursHospit} d’hospitalisation`],
    ['Motif', l.motif],
    ['Antécédents', l.antecedents || '—'],
    [
      'Traitements',
      <span className="dossier-traitements">
        {d.traitements.length
          ? d.traitements.map((t) => (
              <span key={t.nom} className={t.risques.length ? 'a-risque' : ''} title={t.indication}>
                <Icone nom="pilule" /> {t.nom}
              </span>
            ))
          : '—'}
      </span>,
    ],
    ['Mode de vie', l.modeDeVie],
    ['Aidant', l.aidant || '—'],
    ['Historique de chutes', l.historique],
    ['Mobilité', l.mobilite],
  ];
  if (p.amenagement) lignes.push(['Chambre', [p.amenagement.aide && `aide ${p.amenagement.aide}`, p.amenagement.toilettes && `toilettes ${p.amenagement.toilettes}`].filter(Boolean).join(' · ')]);
  return (
    <div className="dossier">
      <div className="dossier-source">
        <Icone nom="donnees" />
        <span>
          Ligne <b>{p.id}</b> du dataset <b>{dataset}</b>
        </span>
      </div>
      <div className="dossier-situation">
        <div>
          <small>Situation simulée (dataset)</small>
          <strong>{d.situation || '—'}</strong>
        </div>
        <button className="btn-principal" onClick={() => infirmiere.situation(c.numero)} title="Rejoue cette situation comme si le boîtier la voyait">
          <Icone nom="jouer" /> Jouer
        </button>
      </div>
      <dl>
        {lignes.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <h4>
        <Icone nom="ia" /> Lecture IA du dossier
      </h4>
      <div className="fried">
        <span className={d.chutes12mois ? 'oui' : ''}>{d.chutes12mois ? `${d.chutes12mois >= 3 ? '≥ 3' : d.chutes12mois} chute(s) / 12 mois` : 'Aucune chute'}</span>
        {d.instabilite && <span className="oui">Instabilité</span>}
        {d.mobiliteAlteree && <span className="oui">Mobilité très altérée</span>}
        {d.chuteInexpliquee && <span className="oui">Malaise / syncope</span>}
      </div>
      <h5>Critères de fragilité de Fried</h5>
      <div className="fried">
        {FRIED.map(([k, lab]) => (
          <span key={k} className={d.fried[k] ? 'oui' : ''}>
            {d.fried[k] && <Icone nom="check" />} {lab}
          </span>
        ))}
      </div>
      <h4>Chutes enregistrées par Alad’2</h4>
      {c.chutes.length === 0 && !c.chuteEnCours ? (
        <p className="vide">Aucune chute à la clinique.</p>
      ) : (
        <div className="rapports">
          {c.chuteEnCours && (
            <div className="rapport en-cours">
              <strong>Chute en cours · {c.chuteEnCours.heure}</strong>
              <span>{c.chuteEnCours.position}</span>
            </div>
          )}
          {c.chutes.map((ch) => (
            <div key={ch.id} className="rapport">
              <strong>
                Chute du {new Date(ch.at).toLocaleDateString('fr-FR')} à {ch.heure}
              </strong>
              <span>
                {ch.position} · était {ch.depuis}
                {ch.intention ? ` (${ch.intention.toLowerCase()})` : ''}
              </span>
              <span>
                Au sol {duree(ch.dureeAuSolS ?? 0)} · appel pris en {duree(ch.soignantPrevenuS ?? 0)}
              </span>
              {ch.reponses.length > 0 && (
                <ul>
                  {ch.reponses.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
              <small>Ajouté automatiquement au dossier</small>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const AUTEURS = ['Aide-soignant(e)', 'IDE', 'Médecin', 'Kinésithérapeute'];
const EXEMPLES = ['A peur de tomber en marchant', 'Malaise en se levant ce matin', 'N’arrive pas à se relever seul du fauteuil', 'Très fatigué, épuisé'];

function Soignants({ c }: { c: Chambre }) {
  const [auteur, setAuteur] = useState(AUTEURS[0]);
  const [texte, setTexte] = useState('');
  const notes = useMemo(() => [...c.notes].reverse(), [c.notes]);
  const envoyer = () => {
    if (!texte.trim()) return;
    infirmiere.note(c.numero, auteur, texte);
    setTexte('');
  };
  return (
    <div className="soignants">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          envoyer();
        }}
      >
        <div className="soignants-ligne">
          <select value={auteur} onChange={(e) => setAuteur(e.target.value)}>
            {AUTEURS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
          <span>L’analyse IA du risque se met à jour avec chaque retour.</span>
        </div>
        <textarea
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          placeholder="Retour d’observation (marche, levers, comportement la nuit…)"
          rows={3}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              envoyer();
            }
          }}
        />
        <div className="soignants-ligne">
          <span className="exemples">
            {EXEMPLES.map((x) => (
              <button type="button" key={x} onClick={() => setTexte(x)}>
                {x}
              </button>
            ))}
          </span>
          <button type="submit" className="btn-principal" disabled={!texte.trim()}>
            Ajouter
          </button>
        </div>
      </form>
      <div className="notes">
        {notes.length === 0 && <p className="vide">Aucun retour pour ce patient.</p>}
        {notes.map((n) => (
          <div key={n.id} className="note">
            <span>
              <strong>{n.auteur}</strong> · {n.heure}
            </span>
            <p>{n.texte}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function Nuit({ c }: { c: Chambre }) {
  const j = useMemo(() => [...c.journal].reverse(), [c.journal]);
  return (
    <ol className="journal">
      {j.map((e) => (
        <li key={e.id} className={e.couleur ? `j-${e.couleur}` : ''}>
          <time>{e.heure}</time>
          <span>{e.texte}</span>
        </li>
      ))}
    </ol>
  );
}

/** Registre des accès (RGPD) : qui a consulté ou agi sur ce dossier, sans le contenu. */
function Acces({ c }: { c: Chambre }) {
  const a = useMemo(() => [...c.acces].reverse(), [c.acces]);
  return (
    <div className="acces">
      <p className="acces-intro">
        Qui a consulté ou modifié ce dossier cette nuit. Seuls l’heure, le poste et l’action sont enregistrés, jamais le contenu.
      </p>
      {a.length === 0 && <p className="vide">Aucun accès enregistré.</p>}
      <ol className="journal">
        {a.map((e) => (
          <li key={e.id}>
            <time>{e.heure}</time>
            <span>
              <strong>{e.poste}</strong> · {e.action}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
