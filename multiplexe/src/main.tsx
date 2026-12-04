import React from 'react';
import ReactDOM from 'react-dom/client';
import Multiplexe from './Multiplexe';
import '@fontsource-variable/inter';
import '../../ui/base.css';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Multiplexe />
  </React.StrictMode>,
);
