// 离线缓存：首次联网打开后，断网或弱网也能秒开。数据更新时 build.py 会自动改 VERSION。
const VERSION = '202612191404';
const CACHE = 'avi-en-' + VERSION;
const CACHE_PREFIX = 'avi-en-';
const FILES = ['./', 'index.html', 'app.js', 'data.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const NET_TIMEOUT_MS = 2000;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        FILES.map((url) =>
          fetch(new Request(url, { cache: 'reload' }))
            .then((res) => {
              if (res && res.ok) return cache.put(url, res);
            })
            .catch(() => {})
        )
      )
    ).then(() => {
      // 首次安装立即接管；已有旧版本时等待用户点“立即刷新”，避免做题中途切换版本
      if (!self.registration || !self.registration.active) {
        return self.skipWaiting();
      }
    })
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// 联网优先（拿最新题库）+ 弱网 2 秒超时秒出缓存 + 后台静默更新；仅缓存同源成功响应
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  const isNav = req.mode === 'navigate';

  const networkPromise = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res && res.ok && (res.type === 'basic' || res.type === 'cors')) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  });

  const cachedFallback = () =>
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      if (isNav) {
        return caches.match('index.html').then((idx) => idx || caches.match('./'));
      }
      return null;
    });

  e.respondWith(
    cachedFallback().then((cached) => {
      if (!cached) {
        return networkPromise.catch(() => new Response('离线状态下暂未缓存该资源', { status: 503 }));
      }
      // 已有缓存时：正常网络优先拿新版；若 2 秒还没回来，立刻出缓存，网络请求在后台继续更新缓存
      let settled = false;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(cached);
          }
        }, NET_TIMEOUT_MS);

        networkPromise
          .then((res) => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              resolve(res && res.ok ? res : cached);
            }
          })
          .catch(() => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              resolve(cached);
            }
          });

        e.waitUntil(networkPromise.catch(() => {}));
      });
    })
  );
});
