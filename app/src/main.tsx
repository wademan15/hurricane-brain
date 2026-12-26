import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './ui/brand.css';
import './ui/looks.css';
import './ui/signals.css';
import { App } from './App';
import { ScreenBoundary } from './ui/components/ScreenBoundary';
import { Logo, LogoMark } from './ui/components/Logo';

import { createServices, ServicesProvider, type Services } from './ui/state/app';

const root = createRoot(document.getElementById('root') as HTMLElement);

function Message({ title, text }: { title: string; text: string }) {
  return (
    <div className="app-main" style={{ height: '100%' }}>
      <div className="app-main-inner">
        <h1>{title}</h1>
        <p className="dim">{text}</p>
      </div>
    </div>
  );
}

function Splash() {
  return (
    <div className="splash" role="status" aria-label="Cohereah is opening">
      <LogoMark className="splash-mark" />
      <Logo className="splash-word" />
    </div>
  );
}

root.render(<Splash />);

let sessionRunning = () => false;
createServices().then(
  (services: Services) => {
    sessionRunning = () => !!services.controller.getState().session;
    root.render(
      <StrictMode>
        <ServicesProvider services={services}>
          <ScreenBoundary>
            <App />
          </ScreenBoundary>
        </ServicesProvider>
      </StrictMode>,
    );
  },
  (e: unknown) => {
    root.render(
      <Message
        title="Storage is not available"
        text={`The app keeps everything on this device and needs the browser's local storage. It could not be opened (${e instanceof Error ? e.message : String(e)}). If you are in a private window, open the app in a normal window.`}
      />,
    );
  },
);

// Offline support: a small service worker, registered only in the built app.
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  // When a newer worker takes over a page that an older one served, that page may be an old build:
  // load it again, once.
  const hadWorker = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadWorker || reloaded) return;
    reloaded = true;
    // Never in the middle of a session: the new build shows on the next open.
    if (sessionRunning()) return;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    // The worker caches every file of this build by itself (public/sw.js).
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* the app still works online */
    });
  });
}
