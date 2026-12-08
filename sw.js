// Cache the complete shell before making the game available offline.
const SCOPE = self.registration.scope;
const CACHE_PREFIX = `rakhtkan:${new URL(SCOPE).pathname}:`;
const VERSION = CACHE_PREFIX + 'v5';
const APP_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles/main.css',
  './styles/player.css',
  './assets/fonts/Vazirmatn.woff2',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './src/accountPanel.js',
  './src/achievements.js',
  './src/ads.js',
  './src/adsConfig.js',
  './src/audio.js',
  './src/backendConfig.js',
  './src/clubData.js',
  './src/clubPanel.js',
  './src/clubs.js',
  './src/dailies.js',
  './src/dailyPanel.js',
  './src/dialogues.js',
  './src/football.js',
  './src/friends.js',
  './src/friendsPanel.js',
  './src/haptics.js',
  './src/hud.js',
  './src/icons.js',
  './src/items.js',
  './src/kid.js',
  './src/leaguePanel.js',
  './src/leagues.js',
  './src/main.js',
  './src/medalData.js',
  './src/medalPanel.js',
  './src/online.js',
  './src/parentReport.js',
  './src/parentReportPanel.js',
  './src/payments.js',
  './src/playerAppearance.js',
  './src/playerFace.js',
  './src/playerGear.js',
  './src/playerGeometry.js',
  './src/playerStage.js',
  './src/products.js',
  './src/progression.js',
  './src/scene.js',
  './src/scenes/HeadballScene.js',
  './src/scenes/LockerScene.js',
  './src/scenes/MemoryScene.js',
  './src/scenes/PenaltyScene.js',
  './src/scenes/SelectScene.js',
  './src/scenes/ShopScene.js',
  './src/scenes/SlideScene.js',
  './src/sponsorAds.js',
  './src/sponsorPanel.js',
  './src/state.js',
  './src/stats.js',
  './src/statsPanel.js',
  './src/storePanel.js',
  './src/theme.js',
  './src/ui.js',
  './vendor/symbols.js',
  './vendor/three/three.core.min.js',
  './vendor/three/three.module.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(APP_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys
      .filter((key) => key !== VERSION && (key.startsWith(CACHE_PREFIX) || key === 'rakhtkan-v4'))
      .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(SCOPE)) return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const response = await fetch(request);
      if (response.ok) event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
      return response;
    } catch {
      const saved = await cache.match(request);
      if (saved) return saved;
      return request.mode === 'navigate'
        ? await cache.match('./index.html') || Response.error()
        : Response.error();
    }
  })());
});
