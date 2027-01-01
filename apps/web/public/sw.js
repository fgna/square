/*
 * Offline navigation fallback. Only anonymous static files are ever stored:
 * the Core's offline page, and the offline page a plugin ships
 * (docs/PLUGINS.md). No API response or personal page is cached.
 */
'use strict';
const CACHE_NAME = 'community-offline-v3';
const OFFLINE_URL = '/offline.html';
const SESSION_URL = '/offline-session.js';
const PLUGIN_ID = /^[a-z][a-z0-9-]{1,39}$/;
const PLUGIN_FILES = '/plugin-offline/';
const PLUGIN_CACHE = 'plugin-offline:';
// A dropped VPN or a dead mobile link gives no error for minutes.
const PATIENCE_MS = 10000;
const FILE_PATIENCE_MS = 2000;

/** The network's answer, or a rejection once the patience is used up. */
function answer(request, patience) {
  const network = fetch(request);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No answer')), patience);
    network.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll([OFFLINE_URL, '/offline.css']))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith('community-offline-') && key !== CACHE_NAME)
        .map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

const manifestUrl = (id) => `${PLUGIN_FILES}${id}/manifest.json`;
const cachesOf = async (id) => (await caches.keys()).filter((key) => key.startsWith(`${PLUGIN_CACHE}${id}@`));

/** The complete stored version of a plugin's page. The manifest is written last. */
async function storedPage(id) {
  for (const key of await cachesOf(id)) {
    const cache = await caches.open(key);
    const manifest = await cache.match(manifestUrl(id));
    if (manifest) return { key, cache, manifest: await manifest.json() };
  }
  return null;
}

async function storePage(id) {
  const response = await fetch(manifestUrl(id), { cache: 'no-store' });
  if (response.status === 404) {
    await Promise.all((await cachesOf(id)).map((key) => caches.delete(key)));
    return;
  }
  if (!response.ok) return;
  const manifest = await response.clone().json();
  const stored = await storedPage(id);
  const key = `${PLUGIN_CACHE}${id}@${manifest.version}`;
  if (stored?.key !== key) {
    // An interrupted attempt starts again; the previous version stays until this one is complete.
    await caches.delete(key);
    const cache = await caches.open(key);
    const files = manifest.files.map((file) => `${PLUGIN_FILES}${id}/${file}`);
    // The page may be loading the same files right now. 'reload' would replace the browser's
    // cache entry under it and break off a large download, so leave that cache alone.
    await cache.addAll([SESSION_URL, ...files].map((url) => new Request(url, { cache: 'no-store' })));
    // A new version published meanwhile would mix files: check again before accepting them.
    const again = await fetch(manifestUrl(id), { cache: 'no-store' });
    if (!again.ok || (await again.json()).version !== manifest.version) {
      await caches.delete(key);
      return;
    }
    await cache.put(manifestUrl(id), response);
  }
  await Promise.all((await cachesOf(id)).filter((other) => other !== key).map((other) => caches.delete(other)));
}

// One update at a time, so two tabs cannot remove each other's files.
let updates = Promise.resolve();
self.addEventListener('message', (event) => {
  const { type, plugin } = event.data ?? {};
  if (type !== 'store-offline-page' || typeof plugin !== 'string' || !PLUGIN_ID.test(plugin)) return;
  updates = updates.then(() => storePage(plugin)).catch(() => {
    // The next visit tries again.
  });
  event.waitUntil(updates);
});

/** The plugin page that answers for this address: its own, or the start page plugin's for "/" and "/login". */
async function pageFor(pathname) {
  const own = /^\/p\/([^/]+)(?:\/|$)/.exec(pathname)?.[1];
  if (own) return PLUGIN_ID.test(own) ? storedPage(own) : null;
  if (pathname !== '/' && pathname !== '/login') return null;
  const ids = (await caches.keys()).filter((key) => key.startsWith(PLUGIN_CACHE))
    .map((key) => key.slice(PLUGIN_CACHE.length).split('@')[0]);
  for (const id of ids) {
    const page = await storedPage(id);
    if (page?.manifest.home === true) return page;
  }
  return null;
}

async function navigate(request, pathname) {
  const page = await pageFor(pathname);
  try {
    return await (page ? answer(request, PATIENCE_MS) : fetch(request));
  } catch {
    const index = page && await page.cache.match(`${PLUGIN_FILES}${page.manifest.id}/index.html`);
    return index || (await (await caches.open(CACHE_NAME)).match(OFFLINE_URL)) ||
      new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

async function pluginFile(request, pathname) {
  const id = pathname.slice(PLUGIN_FILES.length).split('/')[0];
  const cached = await (await storedPage(id))?.cache.match(pathname);
  return cached || fetch(request);
}

async function sessionFile(request) {
  const cached = await caches.match(SESSION_URL);
  if (!cached) return fetch(request);
  return answer(request, FILE_PATIENCE_MS).catch(() => cached);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Only full-page GET navigations and the anonymous files above are handled.
  // API and data requests go straight to the network and are never stored.
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/offline.css') {
    event.respondWith(caches.open(CACHE_NAME).then((cache) =>
      cache.match('/offline.css').then((cached) => cached || fetch(request))
    ));
  } else if (url.pathname === SESSION_URL) {
    event.respondWith(sessionFile(request));
  } else if (url.pathname.startsWith(PLUGIN_FILES) && !url.pathname.endsWith('/manifest.json')) {
    event.respondWith(pluginFile(request, url.pathname));
  } else if (request.mode === 'navigate') {
    event.respondWith(navigate(request, url.pathname));
  }
});
