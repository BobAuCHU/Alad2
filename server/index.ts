// Serveur du multiplexe Alad'2 : Fastify (fichiers du client) + socket.io (temps réel avec les boîtiers).
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { Clinique } from './state';
import type { MesureBoitier } from '../shared/types';

const PORT = Number(process.env.PORT ?? 3000);
const app = Fastify({ logger: false });
const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const aUnBuild = existsSync(`${distDir}/index.html`);

if (aUnBuild) {
  await app.register(fastifyStatic, {
    root: distDir,
    prefix: '/',
    setHeaders: (res, chemin) => {
      if (chemin.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
    },
  });
  // Routes du client (/boitier…) → index.html. Fichiers manquants → vraie 404.
  app.setNotFoundHandler((req, reply) => {
    const chemin = req.url.split('?')[0];
    if (req.method !== 'GET' || /\.[a-z0-9]+$/i.test(chemin) || chemin.startsWith('/socket.io')) {
      return reply.code(404).send({ erreur: 'introuvable' });
    }
    return reply.sendFile('index.html');
  });
} else {
  app.get('/', async (_req, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .send('<p>Multiplexe Alad’2 actif. En développement : <a href="http://localhost:5173">http://localhost:5173</a>. Pour la démo : <code>npm start</code>.</p>'),
  );
}

app.get('/api/sante', async () => ({ ok: true }));

// Messages vocaux de l'infirmière : jusqu'à 5 Mo.
const io = new Server(app.server, { cors: { origin: '*' }, maxHttpBufferSize: 5e6 });
const clinique = new Clinique(io);

const num = (v: unknown) => String(v ?? '').padStart(2, '0').slice(-2);

/** Identifiant de navigateur → nom du poste infirmier (pour le registre des accès). */
const postes = new Map<string, string>();

io.on('connection', (socket) => {
  // Rien n'est envoyé tant que la connexion ne s'est pas présentée (poste infirmier ou boîtier).
  let chambreBoitier: string | null = null;
  let poste: string | null = null;

  // ── Boîtier (simulé sur un PC) : il ne reçoit et n'agit que sur sa propre chambre ──
  socket.on('boitier:hello', (d: { chambre: string }) => {
    if (chambreBoitier) socket.leave(`boitier:${chambreBoitier}`);
    chambreBoitier = num(d?.chambre);
    socket.join(`boitier:${chambreBoitier}`);
    clinique.boitierConnecte(chambreBoitier, true);
    socket.emit('boitier:vue', clinique.vueBoitier(chambreBoitier));
  });
  const boitier =
    <T>(f: (d: T, chambre: string) => void) =>
    (d: T) => {
      if (chambreBoitier) f(d, chambreBoitier);
    };
  socket.on('boitier:mesure', boitier((m: MesureBoitier, n) => m && clinique.mesure({ ...m, chambre: n })));
  socket.on('boitier:parole', boitier((d: { texte: string }, n) => clinique.parole(n, String(d?.texte ?? ''))));
  socket.on('boitier:silence', boitier((d: { id: number }, n) => clinique.silence(n, Number(d?.id))));
  socket.on('boitier:etat', boitier((d: { parle: boolean; ecoute: boolean }, n) => clinique.boitierEtat(n, !!d?.parle, !!d?.ecoute)));
  socket.on(
    'boitier:simuler',
    boitier((d: { quoi: 'agite' | 'assis' | 'debout' | 'chute' | 'couche' }, n) => clinique.simuler(n, d?.quoi)),
  );

  // ── Multiplexe (poste des infirmières) : seul destinataire des dossiers ──
  socket.on('multiplexe:hello', (d: { poste?: string }) => {
    const cle = String(d?.poste || socket.id).slice(0, 40);
    if (!postes.has(cle)) postes.set(cle, `Poste infirmier ${postes.size + 1}`);
    poste = postes.get(cle)!;
    socket.join('multiplexe');
    // L'état complet est renvoyé à chaque connexion : un écran rechargé retrouve tout.
    socket.emit('state', clinique.vue());
  });
  const infirmier =
    <T>(f: (d: T, poste: string) => void) =>
    (d: T) => {
      if (poste) f(d, poste);
    };
  socket.on('infirmiere:jyvais', infirmier((d: { chambre: string }, p) => clinique.jyvais(num(d?.chambre), p)));
  socket.on('infirmiere:priseEnCharge', infirmier((d: { chambre: string }, p) => clinique.priseEnCharge(num(d?.chambre), p)));
  socket.on(
    'soignant:message',
    infirmier((d: { chambre: string; texte: string }, p) => clinique.messageSoignant(num(d?.chambre), String(d?.texte ?? ''), p)),
  );
  socket.on(
    'soignant:audio',
    infirmier((d: { chambre: string; audio: ArrayBuffer; mime: string; duree: number }, p) =>
      clinique.audioSoignant(num(d?.chambre), d?.audio, String(d?.mime ?? 'audio/webm'), Number(d?.duree ?? 0), p),
    ),
  );
  socket.on('chambre:visite', infirmier((d: { chambre: string; active: boolean }, p) => clinique.visite(num(d?.chambre), !!d?.active, p)));
  socket.on(
    'note:ajouter',
    infirmier((d: { chambre: string; auteur: string; texte: string }, p) =>
      clinique.ajouterNote(num(d?.chambre), String(d?.auteur ?? 'Soignant'), String(d?.texte ?? ''), p),
    ),
  );
  socket.on(
    'acces:consultation',
    infirmier((d: { chambre: string; onglet: string }, p) => clinique.consultation(num(d?.chambre), String(d?.onglet ?? ''), p)),
  );
  socket.on('demo:reset', infirmier((_d: unknown, p) => clinique.reset(p)));

  socket.on('disconnect', () => {
    if (chambreBoitier && !io.sockets.adapter.rooms.get(`boitier:${chambreBoitier}`)?.size) {
      clinique.boitierConnecte(chambreBoitier, false);
    }
  });
});

await app.listen({ port: PORT, host: '0.0.0.0' });

const url = `http://localhost:${PORT}`;
console.log('');
console.log('  Alad’2 – prévention des chutes · Clinique Pasteur');
if (aUnBuild) {
  console.log(`  Multiplexe (infirmières)   ${url}/`);
  console.log(`  Boîtier chambre 01         ${url}/boitier     (Chrome, autoriser caméra + micro)`);
} else {
  console.log(`  Serveur temps réel sur ${url} – client de développement sur http://localhost:5173`);
}
console.log('');
