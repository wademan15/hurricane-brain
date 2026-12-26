import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './ui/brand.css';
import './ui/looks.css';
import './ui/signals.css';
import { App } from './App';
import engineWorkerUrl from './engine/worker.ts?worker&url';
import workletUrl from './audio/worklet.ts?worker&url';
import wasmUrl from './wasm/pkg/hb_wasm_bg.wasm?url';
import { FONT_URLS } from './ui/fonts';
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

createServices().then(
  (services: Services) => {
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
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        // Ask the worker to cache every file this page has loaded so far, so a first visit works offline.
        // The engine worker, its WebAssembly and the audio worklet are only fetched when a device
        // connects or a sound starts, so they are named here and cached on the first visit.
        const urls = [...performance.getEntriesByType('resource').map((e) => e.name), engineWorkerUrl, workletUrl, wasmUrl, ...FONT_URLS].map((u) => new URL(u, document.baseURI).href);
        reg.active?.postMessage({ type: 'cache-urls', urls });
      })
      .catch(() => {
        /* the app still works online */
      });
  });
}
