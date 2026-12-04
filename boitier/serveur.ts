// Serveur du boîtier Alad'2 simulé sur PC : sert l'application du boîtier (caméra, micro, voix) en local.
// Le boîtier se connecte ensuite au multiplexe par le réseau (adresse réglable dans l'application).
// Servi depuis localhost, il a droit à la caméra et au micro même si le multiplexe est sur une autre machine.
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT_BOITIER ?? 3001);
const MULTIPLEXE = process.env.MULTIPLEXE ?? 'http://localhost:3000';
const dist = fileURLToPath(new URL('./dist', import.meta.url));
// Voix, modèles et moteurs wasm : servis tels quels depuis le dossier public (pas recopiés au build).
const publics = fileURLToPath(new URL('./public', import.meta.url));

if (!existsSync(`${dist}/index.html`)) {
  console.error('Boîtier non construit : lancez `npm run boitier` (ou `npm start`).');
  process.exit(1);
}

const app = Fastify({ logger: false });
await app.register(fastifyStatic, {
  root: [dist, publics],
  prefix: '/',
  setHeaders: (res, chemin) => {
    // Isolation cross-origin : la synthèse vocale (ONNX) peut utiliser plusieurs cœurs.
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (chemin.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
    if (chemin.endsWith('.mjs')) res.setHeader('Content-Type', 'text/javascript');
    // Les voix et modèles ne changent pas : cache long.
    if (/\.(onnx|task|data|wasm)$/.test(chemin)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  },
});
app.setNotFoundHandler((req, reply) => {
  const chemin = req.url.split('?')[0];
  if (req.method !== 'GET' || /\.[a-z0-9]+$/i.test(chemin)) return reply.code(404).send({ erreur: 'introuvable' });
  return reply
    .header('Cross-Origin-Opener-Policy', 'same-origin')
    .header('Cross-Origin-Embedder-Policy', 'require-corp')
    .sendFile('index.html');
});
// L'adresse du multiplexe par défaut est donnée à l'application.
app.get('/config.json', async (_req, reply) =>
  reply.header('Cross-Origin-Resource-Policy', 'same-origin').send({ multiplexe: MULTIPLEXE }),
);

await app.listen({ port: PORT, host: '127.0.0.1' });
console.log('');
console.log('  Alad’2 · BOÎTIER (simulé sur PC)');
console.log(`  Boîtier chambre 01   http://localhost:${PORT}/          (Chrome, autoriser caméra + micro)`);
console.log(`  Autre chambre        http://localhost:${PORT}/?chambre=17`);
console.log(`  Multiplexe visé      ${MULTIPLEXE}   (MULTIPLEXE=http://<ip>:3000 pour une autre machine)`);
console.log('');
