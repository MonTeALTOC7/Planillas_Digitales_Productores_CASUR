import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import './style.css';
import Root from './App';

// Actualización controlada: los datos de IndexedDB nunca se borran al actualizar.
const update = registerSW({
  onNeedRefresh() {
    window.dispatchEvent(new CustomEvent('pwa-update', { detail: () => update(true) }));
  },
});

createRoot(document.getElementById('root')!).render(<Root />);
