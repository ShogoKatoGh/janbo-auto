/**
 * 雀簿Autoのアプリ資産一式を相対パス基準でオフラインキャッシュするService Workerである。
 * サブパス配備に対応する相対資産プリキャッシュ、ページナビゲーションの上限3,000msネットワーク優先取得（オフライン・非正常応答・タイムアウト時のキャッシュフォールバック）、静的資産のキャッシュ優先応答、およびキャッシュ障害時のクライアント明示通知を担う。
 */
const CACHE_NAME = 'janbo-auto-shell-e619bea127a6';
const NAVIGATION_FETCH_TIMEOUT_MS = 3000;
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
];

/**
 * 指定した上限時間付きでネットワーク取得を実行する。
 * 弱電波や通信停止時にナビゲーション応答が長時間待機しないよう、時間超過時は中断してタイムアウトエラーを送出する。
 * @param {Request} request 取得対象リクエスト
 * @param {number} timeoutMs タイムアウト時間（ミリ秒）
 * @returns {Promise<Response>} ネットワーク応答
 */
function fetchWithTimeout(request, timeoutMs) {
  if (typeof setTimeout !== 'function' || typeof clearTimeout !== 'function') {
    return fetch(request);
  }
  const hasAbortController = typeof AbortController === 'function';
  const controller = hasAbortController ? new AbortController() : null;
  let timerId = null;

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      if (controller) {
        controller.abort();
      }
      reject(new Error(`ナビゲーション取得がタイムアウトした (${timeoutMs}ms)`));
    }, timeoutMs);
  });

  const fetchPromise = controller
    ? fetch(request, { signal: controller.signal })
    : fetch(request);

  return Promise.race([fetchPromise, timeoutPromise]).finally(() => {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  });
}

/**
 * ページナビゲーションのフォールバック対象となるプリキャッシュ済みHTMLをキャッシュから探索する。
 * クエリパラメータ付きのPWA起動URLにも対応し、一致しない場合は `./index.html` または `./` を返す。
 * @param {Cache} cache 対象キャッシュ
 * @param {Request} request ナビゲーションリクエスト
 * @returns {Promise<Response|undefined>} 見つかったキャッシュ応答
 */
async function matchNavigationFallback(cache, request) {
  const matched = await cache.match(request, { ignoreSearch: true });
  if (matched) {
    return matched;
  }
  return (await cache.match('./index.html')) || (await cache.match('./'));
}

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
      } catch (cacheOpenErr) {
        await notifyClientsCacheError('fetch', cacheOpenErr);
        throw cacheOpenErr;
      }

      if (request.mode === 'navigate') {
        let navigationResponse = null;
        let navigationError = null;
        try {
          const networkRequest = new Request(requestUrl.href, { cache: 'no-cache' });
          const response = await fetchWithTimeout(networkRequest, NAVIGATION_FETCH_TIMEOUT_MS);
          if (response && response.ok) {
            navigationResponse = response;
          } else {
            const statusLabel = response ? String(response.status) : 'unknown';
            navigationError = new Error(`ナビゲーション取得に失敗した (HTTP ${statusLabel})`);
          }
        } catch (networkErr) {
          navigationError = networkErr;
        }

        if (navigationResponse) {
          try {
            const normalizedNavUrl = new URL(requestUrl.pathname, self.location.href).href;
            await cache.put(normalizedNavUrl, navigationResponse.clone());
          } catch (cacheWriteErr) {
            await notifyClientsCacheError('fetch', cacheWriteErr);
            throw cacheWriteErr;
          }
          return navigationResponse;
        }

        let shellFallback;
        try {
          shellFallback = await matchNavigationFallback(cache, request);
        } catch (fallbackErr) {
          await notifyClientsCacheError('fetch', fallbackErr);
          throw fallbackErr;
        }
        if (shellFallback) {
          return shellFallback;
        }
        await notifyClientsCacheError('fetch', navigationError);
        throw navigationError;
      }

      try {
        const cached = await cache.match(request);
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
        await notifyClientsCacheError('fetch', networkErr);
        throw networkErr;
      }
    })()
  );
});
