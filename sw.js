/**
 * 雀簿Autoのアプリ資産一式を相対パス基準でオフラインキャッシュするService Workerである。
 * サブパス配備に対応する相対資産プリキャッシュ、キャッシュ優先応答、およびキャッシュ障害時のクライアント明示通知を担う。
 */
const CACHE_NAME = 'janbo-auto-shell-a74325a12037';
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
];

/**
 * キャッシュ処理で発生した異常を表示中の全ウィンドウクライアントへ通知する。
 * 例外を隠蔽せずUI側のエラーバナー・トースト表示へ連携するために用いる。
 * @param {'install'|'activate'|'fetch'} phase 失敗が発生したライフサイクル段階
 * @param {unknown} error 発生したエラー
 * @returns {Promise<void>} 通知完了Promise
 */
async function notifyClientsCacheError(phase, error) {
  const message = error instanceof Error ? error.message : String(error);
  if (!self.clients || typeof self.clients.matchAll !== 'function') {
    return;
  }
  const windowClients = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });
  for (const client of windowClients) {
    if (client && typeof client.postMessage === 'function') {
      client.postMessage({
        type: 'JANBO_SW_CACHE_ERROR',
        phase,
        message,
      });
    }
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        const precacheRequests = APP_SHELL_ASSETS.map(
          (asset) => new Request(new URL(asset, self.location.href).href, { cache: 'reload' })
        );
        await cache.addAll(precacheRequests);
        if (typeof self.skipWaiting === 'function') {
          await self.skipWaiting();
        }
      } catch (err) {
        await notifyClientsCacheError('install', err);
        throw err;
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        for (const key of keys) {
          if (key !== CACHE_NAME) {
            await caches.delete(key);
          }
        }
        if (self.clients && typeof self.clients.claim === 'function') {
          await self.clients.claim();
        }
      } catch (err) {
        await notifyClientsCacheError('activate', err);
        throw err;
      }
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!request || request.method !== 'GET') {
    return;
  }
  const requestUrl = new URL(request.url, self.location.href);
  if (requestUrl.origin !== self.location.origin || requestUrl.href === self.location.href) {
    return;
  }

  event.respondWith(
    (async () => {
      let cache;
      try {
        cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request, {
          ignoreSearch: request.mode === 'navigate',
        });
        if (cached) {
          return cached;
        }
      } catch (cacheReadErr) {
        await notifyClientsCacheError('fetch', cacheReadErr);
        throw cacheReadErr;
      }

      try {
        const response = await fetch(request);
        if (response && response.ok) {
          await cache.put(request, response.clone());
        }
        return response;
      } catch (networkErr) {
        if (request.mode === 'navigate') {
          try {
            const shellFallback =
              (await cache.match('./index.html')) || (await cache.match('./'));
            if (shellFallback) {
              return shellFallback;
            }
          } catch (fallbackErr) {
            await notifyClientsCacheError('fetch', fallbackErr);
            throw fallbackErr;
          }
        }
        await notifyClientsCacheError('fetch', networkErr);
        throw networkErr;
      }
    })()
  );
});
