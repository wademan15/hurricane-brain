/* Cohereah service worker: offline after the first visit, and quick to open after that.
 *
 * - The page itself comes from the network when there is one, so a new build shows on the next open.
 * - assets/ files carry a hash in their names: once cached they are never fetched again, and the ones
 *   a new build no longer uses are deleted.
 * - Sounds keep their names, so each build lists a hash per sound: a sound is cached when first
 *   played and dropped only when its hash changes.
 * - Anything else is answered from the cache and refreshed behind it.
 * Nothing is sent anywhere: no analytics, no third-party requests.
 */
// Filled in by the build (vite.config.ts, offlineList): { assets: [path], sounds: { path: hash } }.
const FILES = /*BUILD_FILES*/ null;
const SHELL = 'cohereah-v6';
const ASSETS = 'cohereah-assets';
const SOUNDS = 'cohereah-sounds';
const SOUND_LIST = './sounds/.list';
const at = (path) => new URL(path, self.location.href).href;

async function install() {
  const shell = await caches.open(SHELL);
  await shell.addAll(['./', './manifest.webmanifest', './icon.svg', './favicon.svg']).catch(() => undefined);
  if (!FILES) return;
  const assets = await caches.open(ASSETS);
  const have = new Set((await assets.keys()).map((r) => r.url));
  await Promise.all(FILES.assets.map(at).filter((u) => !have.has(u)).map((u) => assets.add(u).catch(() => undefined)));
}

async function activate() {
  const keep = [SHELL, ASSETS, SOUNDS];
  await Promise.all((await caches.keys()).filter((k) => !keep.includes(k)).map((k) => caches.delete(k)));
  if (FILES) {
    const assets = await caches.open(ASSETS);
    const now = new Set(FILES.assets.map(at));
    await Promise.all((await assets.keys()).filter((r) => !now.has(r.url)).map((r) => assets.delete(r)));
    const sounds = await caches.open(SOUNDS);
    const old = await sounds.match(SOUND_LIST).then((r) => (r ? r.json() : {})).catch(() => ({}));
    await Promise.all(Object.keys(old).filter((p) => old[p] !== FILES.sounds[p]).map((p) => sounds.delete(at(p))));
    await sounds.put(SOUND_LIST, new Response(JSON.stringify(FILES.sounds)));
  }
  await self.clients.claim();
}

self.addEventListener('install', (event) => event.waitUntil(install().then(() => self.skipWaiting())));
self.addEventListener('activate', (event) => event.waitUntil(activate()));

const offline = () => new Response('Offline and not cached yet.', { status: 503, statusText: 'Offline' });
const good = (res) => res && res.status === 200 && res.type === 'basic';

async function page(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req, { cache: 'no-store' });
    if (good(res)) cache.put('./', res.clone()).catch(() => undefined);
    return res;
  } catch {
    return (await cache.match('./', { ignoreVary: true })) || offline();
  }
}

/** Files whose content cannot change under their name (or whose changes the build lists). */
async function once(req, name) {
  const cache = await caches.open(name);
  const cached = await cache.match(req, { ignoreVary: true });
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (good(res)) cache.put(req, res.clone()).catch(() => undefined);
    return res;
  } catch {
    return offline();
  }
}

async function refreshed(event) {
  const cache = await caches.open(SHELL);
  const cached = await cache.match(event.request, { ignoreVary: true });
  const network = fetch(event.request)
    .then((res) => {
      if (good(res)) cache.put(event.request, res.clone()).catch(() => undefined);
      return res;
    })
    .catch(() => undefined);
  if (cached) {
    event.waitUntil(network);
    return cached;
  }
  return (await network) || offline();
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') event.respondWith(page(req));
  else if (FILES && url.href.startsWith(at('./assets/'))) event.respondWith(once(req, ASSETS));
  else if (FILES && url.href.startsWith(at('./sounds/'))) event.respondWith(once(req, SOUNDS));
  else event.respondWith(refreshed(event));
});

/* The app names a folder of sounds to keep (the chosen guidance voice), so it plays with no connection. */
self.addEventListener('message', (event) => {
  const m = event.data;
  if (!FILES || !m || m.type !== 'keep-sounds' || typeof m.prefix !== 'string') return;
  event.waitUntil(
    (async () => {
      for (const p of Object.keys(FILES.sounds)) if (p.startsWith(m.prefix)) await once(new Request(at(p)), SOUNDS);
    })(),
  );
});

/* Tapping a reminder opens (or focuses) the app, at the session it invites to when it names one. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const open = event.notification.data && typeof event.notification.data.open === 'string' ? event.notification.data.open : null;
  const target = new URL(open ? `./#/${open.replace(/^#?\/?/, '')}` : './', self.location.href).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).origin === self.location.origin && 'focus' in c) {
          if (open && 'navigate' in c) c.navigate(target).catch(() => undefined);
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
