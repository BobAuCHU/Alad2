// Copie les fichiers WebAssembly de MediaPipe dans client/public pour que la détection
// fonctionne hors ligne (aucun CDN pendant la démo).
import { cpSync, existsSync, mkdirSync } from 'node:fs';
const src = 'node_modules/@mediapipe/tasks-vision/wasm';
const dst = 'client/public/mediapipe/wasm';
if (existsSync(src)) {
  mkdirSync(dst, { recursive: true });
  cpSync(src, dst, { recursive: true });
  console.log('MediaPipe : fichiers wasm copiés dans', dst);
}
