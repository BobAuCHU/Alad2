// Prépare le boîtier pour fonctionner hors ligne :
// - copie les moteurs WebAssembly (MediaPipe, ONNX Runtime, phonétiseur Piper) dans boitier/public ;
// - télécharge les voix neuronales Piper françaises si elles manquent (une seule fois, ~230 Mo).
// Lancé automatiquement après `npm install` ; relançable avec `npm run voix`.
import { cpSync, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const PUB = 'boitier/public';

function copier(src, dst, filtre = () => true) {
  if (!existsSync(src)) return console.warn(`  ! introuvable : ${src}`);
  mkdirSync(dst, { recursive: true });
  for (const f of readdirSync(src)) if (filtre(f)) cpSync(`${src}/${f}`, `${dst}/${f}`, { recursive: true });
}

copier('node_modules/@mediapipe/tasks-vision/wasm', `${PUB}/mediapipe/wasm`);
copier('node_modules/onnxruntime-web/dist', `${PUB}/ort`, (f) => /^ort-wasm-simd-threaded(\.jsep)?\.(wasm|mjs)$/.test(f));
copier('node_modules/@diffusionstudio/piper-wasm/build', `${PUB}/piper`, (f) => f.startsWith('piper_phonemize.'));
console.log('Boîtier : moteurs WebAssembly copiés dans boitier/public');

// Voix (dépôt officiel Piper sur Hugging Face).
const BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR';
const VOIX = ['siwis/medium/fr_FR-siwis-medium', 'tom/medium/fr_FR-tom-medium', 'upmc/medium/fr_FR-upmc-medium', 'gilles/low/fr_FR-gilles-low'];
mkdirSync(`${PUB}/voix`, { recursive: true });

async function telecharger(url, dest) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${res.status} ${url}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(`${dest}.part`));
  renameSync(`${dest}.part`, dest);
}

let manquantes = 0;
for (const v of VOIX) {
  const nom = v.split('/').at(-1);
  for (const ext of ['.onnx.json', '.onnx']) {
    const dest = `${PUB}/voix/${nom}${ext}`;
    if (existsSync(dest) && statSync(dest).size > 0) continue;
    manquantes++;
    process.stdout.write(`  téléchargement ${nom}${ext}… `);
    try {
      await telecharger(`${BASE}/${v}${ext}`, dest);
      console.log(`${(statSync(dest).size / 1e6).toFixed(0)} Mo`);
    } catch (e) {
      console.log(`échec (${e.message}) – le boîtier utilisera les voix du système`);
    }
  }
}
console.log(manquantes ? 'Voix Piper prêtes.' : 'Voix Piper déjà présentes.');
