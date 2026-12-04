// Serveur du multiplexe Alad'2 : Fastify (fichiers du client) + socket.io (temps réel avec les boîtiers).
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { Clinique, type Simulation } from './state';
import type { MesureBoitier, MouvementBoitier } from '../../shared/types';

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
  // Routes du client → index.html. Fichiers manquants → vraie 404.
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
const clinique = await Clinique.creer(io);

const num = (v: unknown) => String(v ?? '').padStart(2, '0').slice(-2);

io.on('connection', (socket) => {
  // L'état complet est renvoyé à chaque connexion : un écran rechargé retrouve tout.
  socket.emit('state', clinique.vue());
  let chambreBoitier: string | null = null;

  // ── Boîtier (simulé sur un PC) ──
  socket.on('boitier:hello', (d: { chambre: string }) => {
    if (chambreBoitier) socket.leave(`boitier:${chambreBoitier}`);
    chambreBoitier = num(d?.chambre);
    socket.join(`boitier:${chambreBoitier}`);
    clinique.boitierConnecte(chambreBoitier, true);
  });
  socket.on('boitier:mesure', (m: MesureBoitier) => m && clinique.mesure({ ...m, chambre: num(m.chambre) }));
  socket.on('boitier:parole', (d: { chambre: string; texte: string }) => clinique.parole(num(d?.chambre), String(d?.texte ?? '')));
  socket.on('boitier:silence', (d: { chambre: string; id: number }) => clinique.silence(num(d?.chambre), Number(d?.id)));
  socket.on('boitier:etat', (d: { chambre: string; parle: boolean; ecoute: boolean }) =>
    clinique.boitierEtat(num(d?.chambre), !!d?.parle, !!d?.ecoute),
  );
  socket.on('boitier:mouvement', (m: MouvementBoitier) => m && clinique.mouvement({ ...m, chambre: num(m.chambre) }));
  socket.on('boitier:simuler', (d: { chambre: string; quoi: Simulation }) =>
    clinique.simuler(num(d?.chambre), d?.quoi),
  );

  // ── Multiplexe (poste des infirmières) ──
  socket.on('demo:situation', (d: { chambre: string }) => clinique.situation(num(d?.chambre)));
  socket.on('infirmiere:jyvais', (d: { chambre: string }) => clinique.jyvais(num(d?.chambre)));
  socket.on('infirmiere:priseEnCharge', (d: { chambre: string }) => clinique.priseEnCharge(num(d?.chambre)));
  socket.on('soignant:message', (d: { chambre: string; texte: string }) => clinique.messageSoignant(num(d?.chambre), String(d?.texte ?? '')));
  socket.on('soignant:audio', (d: { chambre: string; audio: ArrayBuffer; mime: string; duree: number }) =>
    clinique.audioSoignant(num(d?.chambre), d?.audio, String(d?.mime ?? 'audio/webm'), Number(d?.duree ?? 0)),
  );
  socket.on('chambre:visite', (d: { chambre: string; active: boolean }) => clinique.visite(num(d?.chambre), !!d?.active));
  socket.on('note:ajouter', (d: { chambre: string; auteur: string; texte: string }) =>
    clinique.ajouterNote(num(d?.chambre), String(d?.auteur ?? 'Soignant'), String(d?.texte ?? '')),
  );
  socket.on('demo:reset', () => void clinique.reset());

  socket.on('disconnect', () => {
    if (chambreBoitier && !io.sockets.adapter.rooms.get(`boitier:${chambreBoitier}`)?.size) {
      clinique.boitierConnecte(chambreBoitier, false);
    }
  });
});

await app.listen({ port: PORT, host: '0.0.0.0' });

const url = `http://localhost:${PORT}`;
console.log('');
console.log('  Alad’2 · MULTIPLEXE – prévention des chutes · Clinique Pasteur');
if (aUnBuild) console.log(`  Multiplexe (infirmières)   ${url}/`);
else console.log(`  Serveur temps réel sur ${url} – multiplexe de développement sur http://localhost:5173, boîtier sur http://localhost:5174`);
console.log(`  Patients : ${clinique.vue().patients.length} lus dans ${clinique.vue().dataset}`);
console.log(`  Les boîtiers se connectent à http://<ip de ce poste>:${PORT}`);
console.log('');
