// Multiplexe : l'écran du poste des infirmières. Toutes les chambres, leurs alertes, et le tableau de bord de chacune.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ONGLETS_TRACES, type Chambre, type CouleurAlerte, type Critere, type EtatGlobal, type NiveauRisque, type OngletTrace, type Patient, type Statut } from '../../../shared/types';
import { LIBELLE_INTENTION } from '../../../shared/intentions';
import { REPETITION, debloquerSons, jouerSon, volume, type Son } from '../audio/sons';
import { duree, infirmiere, useEtat, useTic } from '../socket';
import { dansUnChamp, usePleinEcran } from '../hooks';
import Icone from '../components/Icone';
import Logo from '../components/Logo';
import ActiverSon, { dejaActive } from '../components/ActiverSon';

const RISQUE: Record<NiveauRisque, string> = { faible: 'Risque faible', intermediaire: 'Risque intermédiaire', haut: 'Risque haut' };
const STATUT: Record<Statut, { label: string; icone: string }> = {
  repos: { label: 'Calme', icone: 'lune' },
  agite: { label: 'Agité · se réveille', icone: 'onde' },
  assis: { label: 'Assis au bord du lit', icone: 'fauteuil' },
  attente: { label: 'Attend l’infirmière', icone: 'sablier' },
  debout: { label: 'Debout seul', icone: 'personne' },
  chute: { label: 'Chute', icone: 'chute' },
};
const RANG: Record<CouleurAlerte, number> = { jaune: 1, orange: 2, rouge: 3 };
const nomPatient = (p?: Patient) => (p ? `${p.civilite} ${p.prenom} ${p.nom}` : '');

type Onglet = 'direct' | 'ia' | 'dossier' | 'soignants' | 'nuit' | 'acces';

/** Chambre en alerte la plus urgente (rouge non prise en charge d'abord). */
function plusUrgente(chambres: Chambre[]): Chambre | undefined {
  return chambres
    .filter((c) => c.alerte)
    .sort(
      (a, b) =>
        Number(a.soignantEnRoute) - Number(b.soignantEnRoute) ||
        RANG[b.alerte!] - RANG[a.alerte!] ||
        (a.alerteDepuis ?? 0) - (b.alerteDepuis ?? 0),
    )[0];
}

export default function Multiplexe() {
  const { etat, connecte } = useEtat();
  const [sel, setSel] = useState('01');
  const [onglet, setOnglet] = useState<Onglet>('direct');
  const [sonActif, setSonActif] = useState(dejaActive());
  const [muet, setMuet] = useState(false);
  const plein = usePleinEcran();
  const maintenant = useTic(1000);

  useEffect(() => {
    document.title = 'Alad’2 · Multiplexe';
    document.documentElement.classList.add('html-mx');
    return () => document.documentElement.classList.remove('html-mx');
  }, []);

  // ───────── Sons : un motif par alerte nouvelle, répétition tant que personne n'y va ─────────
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
          const s: Son = c.statut === 'chute' ? 'chute' : c.alerte;
          if (!son || ordreSon(s) > ordreSon(son)) son = s;
          aSelectionner = c.numero;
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
      // Le boîtier parle sur le même haut-parleur : on se tait pendant qu'il parle.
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
  const charge = !!etat;
  useEffect(() => {
    if (charge && onglet in ONGLETS_TRACES) infirmiere.consultation(sel, onglet as OngletTrace);
  }, [charge, sel, onglet]);

  // ───────── Clavier ─────────
  const dernierR = useRef(0);
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (dansUnChamp(e) || e.metaKey || e.ctrlKey || e.altKey || !etatRef.current) return;
      const u = plusUrgente(etatRef.current.chambres);
      const k = e.key.toLowerCase();
      if (k === ' ' && u && !u.soignantEnRoute) infirmiere.jyvais(u.numero);
      else if (k === 'p' && u) infirmiere.priseEnCharge(u.numero);
      else if (k === 'f') plein.basculer();
      else if (k === 'm') setMuet((m) => !m);
      else if (/^[1-8]$/.test(k)) setSel(`0${k}`);
      else if (k === 'r') {
        if (Date.now() - dernierR.current < 1000) infirmiere.reset();
        dernierR.current = Date.now();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [plein]);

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
  const urgente = plusUrgente(etat.chambres);
  const enAlerte = etat.chambres.filter((c) => c.alerte).length;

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
        <div className="mx-service">{etat.service}</div>
        <div className="mx-legende">
          <span className="l-jaune">Agité sans raison</span>
          <span className="l-orange">Tente de bouger</span>
          <span className="l-rouge">Debout ou chute</span>
        </div>
        <div className="mx-horloge">
          {new Date(maintenant).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
          <small>{enAlerte ? `${enAlerte} alerte${enAlerte > 1 ? 's' : ''}` : 'aucune alerte'}</small>
        </div>
        <div className="mx-outils">
          <span className={`mx-co ${connecte ? 'ok' : 'ko'}`} title={connecte ? 'Connecté' : 'Déconnecté'}>
            <Icone nom={connecte ? 'wifi' : 'wifioff'} />
          </span>
          <button onClick={() => setMuet((m) => !m)} title="Son (M)">
            <Icone nom={muet ? 'silence' : 'hautparleur'} />
          </button>
          <button onClick={plein.basculer} title="Plein écran (F)">
            <Icone nom={plein.actif ? 'reduire' : 'pleinecran'} />
          </button>
          <BoutonReset />
        </div>
      </header>

      <Bandeau chambre={urgente} patients={etat.patients} maintenant={maintenant} onVoir={(n) => { setSel(n); setOnglet('direct'); }} />

      <main className="mx-corps">
        <section className="mx-plan" aria-label="Chambres">
          {etat.chambres.map((c) => (
            <CarteChambre
              key={c.numero}
              c={c}
              p={etat.patients.find((p) => p.id === c.patientId)}
              choisie={c.numero === chambre.numero}
              maintenant={maintenant}
              onChoisir={() => setSel(c.numero)}
              onParler={() => {
                setSel(c.numero);
                setOnglet('direct');
              }}
            />
          ))}
        </section>

        <aside className="mx-fiche">
          <FicheEntete c={chambre} p={patient} />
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
                {id === 'nuit' && chambre.chutes.length > 0 && <i className="rouge">{chambre.chutes.length}</i>}
              </button>
            ))}
          </nav>
          <div className="mx-fiche-corps">
            {onglet === 'direct' && <Direct c={chambre} p={patient} maintenant={maintenant} />}
            {onglet === 'ia' && <AnalyseIA c={chambre} />}
            {onglet === 'dossier' && patient && <DossierVue c={chambre} p={patient} />}
            {onglet === 'soignants' && <Soignants c={chambre} />}
            {onglet === 'nuit' && <Nuit c={chambre} />}
            {onglet === 'acces' && <Acces c={chambre} />}
          </div>
        </aside>
      </main>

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

function Bandeau({ chambre: c, patients, maintenant, onVoir }: { chambre?: Chambre; patients: Patient[]; maintenant: number; onVoir: (n: string) => void }) {
  if (!c || !c.alerte) {
    return (
      <div className="mx-bandeau calme">
        <Icone nom="bouclier" /> Toutes les chambres sont calmes · les boîtiers Alad’2 veillent
      </div>
    );
  }
  const p = patients.find((x) => x.id === c.patientId);
  const chute = c.statut === 'chute';
  return (
    <div className={`mx-bandeau a-${c.alerte} ${chute ? 'chute' : ''} ${c.soignantEnRoute ? 'en-route' : ''}`} onClick={() => onVoir(c.numero)}>
      <span className="mx-bandeau-ch">Ch. {c.numero}</span>
      <span className="mx-bandeau-titre">
        <strong>{chute ? 'CHUTE' : c.alerteTitre}</strong>
        <small>
          {nomPatient(p)} · {STATUT[c.statut].label}
          {chute && c.chuteEnCours ? ` · au sol depuis ${duree((maintenant - c.chuteEnCours.at) / 1000)}` : ` · depuis ${duree((maintenant - (c.alerteDepuis ?? maintenant)) / 1000)}`}
        </small>
      </span>
      {c.soignantEnRoute ? (
        <span className="mx-bandeau-route">
          <Icone nom="pas" /> Infirmière en route · {duree((maintenant - (c.soignantEnRouteAt ?? maintenant)) / 1000)}
        </span>
      ) : (
        <button
          className="btn-jyvais"
          onClick={(e) => {
            e.stopPropagation();
            infirmiere.jyvais(c.numero);
          }}
        >
          J’y vais <kbd>Espace</kbd>
        </button>
      )}
      <button
        className="btn-pris"
        onClick={(e) => {
          e.stopPropagation();
          infirmiere.priseEnCharge(c.numero);
        }}
      >
        <Icone nom="pris" /> Pris en charge <kbd>P</kbd>
      </button>
    </div>
  );
}

// ───────────────────────── Carte d'une chambre ─────────────────────────

function CarteChambre({
  c,
  p,
  choisie,
  maintenant,
  onChoisir,
  onParler,
}: {
  c: Chambre;
  p?: Patient;
  choisie: boolean;
  maintenant: number;
  onChoisir: () => void;
  onParler: () => void;
}) {
  const st = STATUT[c.statut];
  const statut = c.visite
    ? { label: 'Visite en cours', icone: 'visite' }
    : c.statut === 'repos' && c.boitier && !c.arme
      ? { label: 'En attente du patient couché', icone: 'lit' }
      : c.statut === 'repos' && c.arme
        ? { label: 'Calme · couché', icone: 'lune' }
        : st;
  return (
    <article
      className={`carte ${c.alerte ? `a-${c.alerte}` : ''} ${c.statut === 'chute' ? 'chute' : ''} ${choisie ? 'choisie' : ''} ${c.visite ? 'visite' : ''}`}
      onClick={onChoisir}
    >
      <header>
        <span className="carte-num">{c.numero}</span>
        <span className="carte-patient">
          <strong>{p ? `${p.civilite} ${p.nom}` : '—'}</strong>
          <small>
            {p?.dossier.age} ans · {p?.motif}
          </small>
        </span>
        <span className={`risque r-${c.risque.niveau}`} title={c.risque.raison}>
          {RISQUE[c.risque.niveau].replace('Risque ', '')}
        </span>
      </header>
      <div className="carte-statut">
        <Icone nom={statut.icone} />
        <span>{statut.label}</span>
        {c.lumiere && (
          <span className="carte-lumiere" title="Lumière allumée">
            <Icone nom="ampoule" />
          </span>
        )}
        {c.boitier && (
          <span className={`carte-boitier ${c.parle ? 'parle' : c.ecoute ? 'ecoute' : ''}`} title="Boîtier connecté">
            <Icone nom={c.parle ? 'hautparleur' : c.ecoute ? 'oreille' : 'radar'} />
          </span>
        )}
      </div>
      {c.alerte && (
        <div className="carte-alerte">
          <strong>{c.statut === 'chute' ? 'CHUTE' : c.alerteTitre}</strong>
          {c.intentionTexte && c.statut !== 'chute' && <q>{c.intentionTexte}</q>}
          {c.soignantEnRoute && (
            <span className="carte-route">
              <Icone nom="pas" /> En route · {duree((maintenant - (c.soignantEnRouteAt ?? maintenant)) / 1000)}
            </span>
          )}
        </div>
      )}
      <footer onClick={(e) => e.stopPropagation()}>
        {c.alerte && !c.soignantEnRoute && (
          <button className="btn-jyvais petit" onClick={() => infirmiere.jyvais(c.numero)}>
            J’y vais
          </button>
        )}
        {c.alerte && (
          <button className="btn-pris petit" onClick={() => infirmiere.priseEnCharge(c.numero)}>
            Pris en charge
          </button>
        )}
        <button className="btn-leger" onClick={onParler} title="Parler au patient">
          <Icone nom="micro" /> Parler
        </button>
        <button className={`btn-leger ${c.visite ? 'actif' : ''}`} onClick={() => infirmiere.visite(c.numero, !c.visite)} title="Mode visite : pas d’alerte">
          <Icone nom="visite" /> {c.visite ? 'Fin visite' : 'Visite'}
        </button>
      </footer>
    </article>
  );
}

// ───────────────────────── Fiche (tableau de bord d'une chambre) ─────────────────────────

function FicheEntete({ c, p }: { c: Chambre; p?: Patient }) {
  return (
    <div className={`fiche-entete ${c.alerte ? `a-${c.alerte}` : ''}`}>
      <div className="fiche-ch">
        <small>Chambre</small>
        {c.numero}
      </div>
      <div className="fiche-id">
        <strong>{nomPatient(p)}</strong>
        <span>
          {p?.dossier.age} ans · {p?.dossier.poids} kg · lit {p?.lit} · {p?.motif}
        </span>
      </div>
      <span className={`risque gros r-${c.risque.niveau}`}>{RISQUE[c.risque.niveau]}</span>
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
          <strong>{c.visite ? 'Visite en cours' : st.label}</strong>
          <span>
            {c.intention ? `Motif : ${LIBELLE_INTENTION[c.intention]}` : c.boitier ? (c.arme ? 'Surveillance active' : 'Boîtier en attente du patient couché') : 'Pas de boîtier connecté'}
            {c.lumiere ? ' · lumière allumée' : ''}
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

function Parler({ c }: { c: Chambre }) {
  const [texte, setTexte] = useState('');
  const [enreg, setEnreg] = useState<{ debut: number } | null>(null);
  const [erreur, setErreur] = useState('');
  const mr = useRef<MediaRecorder | null>(null);
  const annule = useRef(false);
  useTic(enreg ? 250 : 60_000);

  const demarrer = async () => {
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
        infirmiere.audio(c.numero, await blob.arrayBuffer(), blob.type, d);
      };
      m.start();
      mr.current = m;
      setEnreg({ debut });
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

  const envoyer = (t: string) => {
    if (!t.trim()) return;
    infirmiere.message(c.numero, t);
    setTexte('');
  };

  return (
    <div className="parler">
      <div className="parler-ligne">
        {enreg ? (
          <>
            <button className="btn-micro enreg" onClick={() => arreter(true)}>
              <Icone nom="envoyer" /> Envoyer · {duree((Date.now() - enreg.debut) / 1000)}
            </button>
            <button className="btn-leger" onClick={() => arreter(false)}>
              Annuler
            </button>
          </>
        ) : (
          <button className="btn-micro" onClick={() => void demarrer()} disabled={!c.boitier} title={c.boitier ? '' : 'Aucun boîtier connecté dans cette chambre'}>
            <Icone nom="micro" /> Parler au patient
          </button>
        )}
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
      {erreur && <p className="parler-erreur">{erreur}</p>}
    </div>
  );
}

function SourceChip({ s }: { s: Critere['source'] }) {
  return <span className={`source s-${s}`}>{s === 'dossier' ? 'Dossier' : s === 'soignants' ? 'Soignants' : 'Boîtier'}</span>;
}

function Criteres({ titre, liste, mode }: { titre: string; liste: Critere[]; mode: 'ou' | 'inter' }) {
  return (
    <div className="criteres">
      <h4>{titre}</h4>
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
  return (
    <div className="ia">
      <div className={`ia-verdict r-${r.niveau} ${flash ? 'flash' : ''}`}>
        <small>Évaluation du risque de chute</small>
        <strong>{RISQUE[r.niveau]}</strong>
        <p>{r.raison}</p>
      </div>
      <div className="ia-grille">
        <Criteres titre="Haut risque si au moins un :" liste={r.criteresHaut} mode="ou" />
        <Criteres titre="Sinon, intermédiaire si :" liste={r.criteresIntermediaire} mode="inter" />
      </div>
      <div className="ia-grille">
        <section>
          <h4>
            <Icone nom="radar" /> Analyse du boîtier cette nuit
          </h4>
          <ul className="puces">
            {c.analyseBoitier.map((l, i) => (
              <li key={i} className={l.startsWith('Suggestion') ? 'suggestion' : ''}>
                {l}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h4>
            <Icone nom="note" /> Relevé dans les retours soignants
          </h4>
          {r.signaux.length ? (
            <ul className="puces">
              {r.signaux.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          ) : (
            <p className="vide">Rien de particulier.</p>
          )}
        </section>
      </div>
      <div className="ia-grille">
        <section>
          <h4>Facteurs aggravants</h4>
          <ul className="puces">
            {r.facteurs.length ? r.facteurs.map((f, i) => <li key={i}>{f}</li>) : <li>Aucun</li>}
          </ul>
        </section>
        <section>
          <h4>Recommandations</h4>
          <ul className="puces reco">
            {r.recommandations.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </section>
      </div>
      <p className="ia-mention">
        <Icone nom="ia" /> IA locale : algorithme clinique explicable + analyse des retours soignants et du boîtier. Aucune donnée ne quitte la clinique. Aide à la décision, validée par l’équipe médicale.
      </p>
    </div>
  );
}

const FRIED: [keyof Patient['dossier']['fried'], string][] = [
  ['perteDePoids', 'Perte de poids'],
  ['epuisement', 'Épuisement'],
  ['activiteFaible', 'Activité faible'],
  ['lenteur', 'Lenteur de marche'],
  ['faiblesse', 'Faiblesse musculaire'],
];

function DossierVue({ c, p }: { c: Chambre; p: Patient }) {
  const d = p.dossier;
  const lignes: [string, React.ReactNode][] = [
    ['Patient', `${nomPatient(p)} · ${d.sexe === 'F' ? 'femme' : 'homme'} · ${d.age} ans · ${d.poids} kg`],
    ['Motif', p.motif],
    ['Antécédents', d.antecedents.join(' · ') || '—'],
    ['Traitements', d.traitements.map((t) => `${t.nom} (${t.indication})`).join(' · ') || '—'],
    ['Mode de vie', `${d.modeDeVie} · ${d.activite}`],
    ['Chutes (12 mois)', d.chutesDetail],
    ['Équilibre / marche', [d.instabilite && 'instabilité', d.peurDeTomber && 'peur de tomber', d.tugS !== undefined && `TUG ${d.tugS} s`, d.vitesseMarche !== undefined && `vitesse ${d.vitesseMarche} m/s`, d.mobiliteAlteree && 'mobilité très altérée'].filter(Boolean).join(' · ') || 'Normal'],
    ['Aides techniques', d.aidesTechniques.join(' · ') || 'Aucune'],
    ['Particularités', d.particularites.join(' · ') || '—'],
  ];
  if (p.amenagement) lignes.push(['Chambre', [p.amenagement.aide && `aide ${p.amenagement.aide}`, p.amenagement.toilettes && `toilettes ${p.amenagement.toilettes}`].filter(Boolean).join(' · ')]);
  return (
    <div className="dossier">
      <dl>
        {lignes.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <h4>Critères de fragilité de Fried</h4>
      <div className="fried">
        {FRIED.map(([k, l]) => (
          <span key={k} className={d.fried[k] ? 'oui' : ''}>
            {d.fried[k] && <Icone nom="check" />} {l}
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
