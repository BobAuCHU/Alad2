import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import '../../ui/base.css';
import './styles.css';

// L'adresse du multiplexe par défaut vient du serveur du boîtier (absent en mode dev) : on la lit avant de se connecter.
fetch('/config.json')
  .then((r) => (r.ok ? r.json() : {}))
  .catch(() => ({}))
  .then((c: { multiplexe?: string }) => {
    (window as unknown as { __MULTIPLEXE__?: string }).__MULTIPLEXE__ = c.multiplexe;
    return import('./Boitier');
  })
  .then(({ default: Boitier }) => {
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <Boitier />
      </React.StrictMode>,
    );
  });
