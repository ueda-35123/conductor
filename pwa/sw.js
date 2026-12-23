/*
 * オフラインで使えるようにする Service Worker。
 * ビルドのときに vite.config.ts のプラグインが、VERSION と PRECACHE（アプリのファイルの一覧）を埋め込んで dist/sw.js にする。
 *
 * - 入れたときに、アプリのファイルをすべてキャッシュする（電波のない練習室でも開ける）
 * - ページ（index.html）はネットワークを先に見て、つながらなければキャッシュを使う
 * - それ以外（名前にハッシュの付いた JS・CSS、アイコンなど）はキャッシュを先に使う
 * - 新しい版はすぐに有効にするが、開いている画面は再読み込みしない。次に開いたときから新しい版になる
 *   （計測中などに画面が切り替わらないように）
 */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `conductor-${VERSION}`;
/** ページの取得をこれ以上待たずにキャッシュを使う（ミリ秒）。電波の弱い所で開くのが遅くならないように */
const NETWORK_TIMEOUT_MS = 3000;
/** アプリのファイルは URL だけで決まる（? 以降と Vary は見ない） */
const MATCH = { ignoreSearch: true, ignoreVary: true };

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('conductor-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
  } else {
    event.respondWith(cacheFirst(request));
  }
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await withTimeout(fetch(request), NETWORK_TIMEOUT_MS);
    if (response.ok) cache.put('./', response.clone());
    return response;
  } catch {
    // アプリは1ページだけなので、どのページの要求にも index.html を返す
    const cached = (await cache.match('./', MATCH)) ?? (await cache.match('./index.html', MATCH));
    if (cached) return cached;
    throw new Error('offline and not cached');
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  // JS・CSS は Origin を付けて要求されるが、キャッシュには付けずに入れている。
  // サーバーの Vary（Origin で中身が変わりうる）で一致しなくならないように、Vary を見ない
  const cached = await cache.match(request, MATCH);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
