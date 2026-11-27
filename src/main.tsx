import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { SiteSettingsProvider } from './context/SiteSettingsContext.tsx';
import { VisualEditorProvider } from './context/VisualEditorContext.tsx';
import { LayoutConfigProvider } from './context/LayoutConfigContext.tsx';
import './index.css';
import { initAppPing } from './lib/appPing';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SiteSettingsProvider>
      <VisualEditorProvider>
        <LayoutConfigProvider>
          <App />
        </LayoutConfigProvider>
      </VisualEditorProvider>
    </SiteSettingsProvider>
  </StrictMode>,
);

// Abertura pelo ícone do aplicativo (conta aparelhos com o app, sem dados pessoais)
initAppPing();

// Serviço do aplicativo (instalação e avisos no celular; não guarda nada em cache)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
