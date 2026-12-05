const CACHE_NAME = 'edge-field-assistant-v5';
const BG_FETCH_PREFIX = 'twinrover-model::';
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/schemas/index.json',
  '/schemas/twincover-cope.json',
  '/schemas/bc-residential-archetype.json',
  '/schemas/oceanfalls-facility.json',
  '/schemas/twinflow-lead-intake.json',
  '/schemas/general-voice-notes.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Never intercept or cache multi-GB model weights or Hugging Face CDN requests;
  // weights stream directly into OPFS on the client.
  if (
    url.pathname.endsWith('.litertlm') ||
    url.hostname === 'huggingface.co' ||
    url.hostname.endsWith('.huggingface.co') ||
    url.hostname === 'hf.co' ||
    url.hostname.endsWith('.hf.co')
  ) {
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Never cache API endpoints; always go straight to the Worker/D1 network.
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // Network-first for HTML navigations so new deployments never serve stale index.html
  // pointing to old hashed /assets/ bundles.
  if (
    event.request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html'
  ) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match('/index.html');
          return cached || new Response('Offline', { status: 503, statusText: 'Offline' });
        })
    );
    return;
  }

  // Cache-first for hashed /assets/, /wasm/, and /schemas/ with network fallback.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          if (
            response.ok &&
            (url.pathname.startsWith('/wasm/') ||
              url.pathname.startsWith('/schemas/') ||
              url.pathname.startsWith('/assets/'))
          ) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
          }
          return response;
        })
        .catch(() => new Response('', { status: 504, statusText: 'Gateway Timeout' }));
    })
  );
});

async function notifyAllClients(message) {
  const allClients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  for (const client of allClients) {
    client.postMessage(message);
  }
}

self.addEventListener('backgroundfetchsuccess', (event) => {
  const regId = event.registration.id || '';
  if (!regId.startsWith(BG_FETCH_PREFIX)) return;
  const filename = regId.slice(BG_FETCH_PREFIX.length);

  event.waitUntil(
    (async () => {
      try {
        const records = await event.registration.matchAll();
        if (!records || records.length === 0) {
          throw new Error('Background Fetch returned no records.');
        }
        const response = await records[0].responseReady;
        if (!response.ok || !response.body) {
          throw new Error(`Background Fetch HTTP ${response.status}`);
        }

        const root = await navigator.storage.getDirectory();
        const tempName = `${filename}.bgwrite`;
        const tempHandle = await root.getFileHandle(tempName, { create: true });
        const tempWritable = await tempHandle.createWritable();
        await response.body.pipeTo(tempWritable);

        const finalHandle = await root.getFileHandle(filename, { create: true });
        const finalWritable = await finalHandle.createWritable();
        const tempFile = await tempHandle.getFile();
        await tempFile.stream().pipeTo(finalWritable);

        await root.removeEntry(tempName).catch(() => {});
        await root.removeEntry(`${filename}.downloading`).catch(() => {});

        await event.updateUI({ title: 'TwinRover AI Model Ready (100% Offline)' });
        await notifyAllClients({ type: 'MODEL_BG_FETCH_COMPLETE', filename });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        await event.updateUI({ title: 'TwinRover AI save failed — tap to retry' });
        await notifyAllClients({ type: 'MODEL_BG_FETCH_FAILED', filename, reason });
      }
    })()
  );
});

self.addEventListener('backgroundfetchfail', (event) => {
  const regId = event.registration.id || '';
  if (!regId.startsWith(BG_FETCH_PREFIX)) return;
  const filename = regId.slice(BG_FETCH_PREFIX.length);
  const reason = event.registration.failureReason || 'network_error';

  event.waitUntil(
    (async () => {
      await event.updateUI({ title: 'TwinRover AI download interrupted — tap to resume' });
      await notifyAllClients({ type: 'MODEL_BG_FETCH_FAILED', filename, reason });
    })()
  );
});

self.addEventListener('backgroundfetchabort', (event) => {
  const regId = event.registration.id || '';
  if (!regId.startsWith(BG_FETCH_PREFIX)) return;
  const filename = regId.slice(BG_FETCH_PREFIX.length);

  event.waitUntil(notifyAllClients({ type: 'MODEL_BG_FETCH_FAILED', filename, reason: 'aborted' }));
});

self.addEventListener('backgroundfetchclick', (event) => {
  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of allClients) {
        if ('focus' in client) {
          await client.focus();
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow('/app');
      }
    })()
  );
});
