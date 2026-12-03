import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import Multiplexe from './pages/Multiplexe';
import Boitier from './pages/Boitier';
import '@fontsource-variable/inter';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/boitier" element={<Boitier />} />
        <Route path="*" element={<Multiplexe />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
