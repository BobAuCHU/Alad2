import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Boîtier Alad'2 simulé sur PC : application à part, qui se connecte au multiplexe par le réseau.
// Isolation cross-origin : permet à la synthèse vocale (ONNX) d'utiliser plusieurs cœurs.
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  // Les voix et modèles (≈ 350 Mo, dossier public) ne sont pas recopiés : le serveur du boîtier les sert directement.
  build: { outDir: fileURLToPath(new URL('./dist', import.meta.url)), emptyOutDir: true, copyPublicDir: false },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  server: { port: 5174, headers: isolation },
  preview: { headers: isolation },
});
