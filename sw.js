/* 澧ㄨ 路 绂荤嚎缂撳瓨 */
const VERSION = 'modu-v7';
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/reader.js',
  'js/comic.js',
  'js/cbz.js',
  'js/inflate.js',
  'js/store.js',
  'js/epub.js',
  'data/library.json',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 瀵艰埅璇锋眰锛氬厛璧扮綉缁滐紝鏂綉鎵嶅洖钀藉埌缂撳瓨鐨勫３
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).catch(() => caches.match('index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  /* 浠ｇ爜鍜屾牱寮忚蛋銆岀綉缁滀紭鍏堛€嶏細鏀逛簡灏辫兘绔嬪埢鐢熸晥銆?     涔嬪墠鏄紦瀛樹紭鍏堬紝鏀瑰畬鎵嬫満涓婁竴鐩磋窇鏃х増鏈紝鎺掓煡闂鏃朵細琚瀵笺€?*/
  const isShell = /\.(?:js|css|html|webmanifest)$/i.test(url.pathname);
  if (isShell) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // 涔︽鏂?/ 鍥炬爣锛氱紦瀛樹紭鍏堬紝鐪佹祦閲忋€佺绾垮彲璇?  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
