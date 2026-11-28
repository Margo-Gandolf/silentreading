/* 本地存储：IndexedDB 存书，localStorage 存设置/进度/书签 */

const DB_NAME = 'modu';
const DB_VER = 2;
let dbp = null;

function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
      // v2：漫画按页存 Blob，key = "<bookId>/<6位页序>"，避免整本塞进一条记录
      if (!db.objectStoreNames.contains('pages')) db.createObjectStore('pages', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const os = t.objectStore(store);
    let out;
    try { out = fn(os); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const putBook = (book) => tx('books', 'readwrite', (os) => os.put(book));
export const getBook = (id) => tx('books', 'readonly', (os) => os.get(id));

/* ---------- 漫画页（Blob） ---------- */
const pageKey = (bookId, i) => bookId + '/' + String(i).padStart(6, '0');

/* 一次事务写一批，比逐页开事务快一个量级 */
export async function putPages(bookId, startIndex, blobs) {
  return tx('pages', 'readwrite', (os) => {
    for (let i = 0; i < blobs.length; i++) {
      os.put({ k: pageKey(bookId, startIndex + i), b: blobs[i] });
    }
  });
}

export const getPage = (bookId, index) => tx('pages', 'readonly', (os) => os.get(pageKey(bookId, index)));

export async function deletePages(bookId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction('pages', 'readwrite');
    // 前缀区间删除：bookId + '/' 到 bookId + '/\uffff'
    t.objectStore('pages').delete(IDBKeyRange.bound(bookId + '/', bookId + '/\uffff'));
    t.oncomplete = () => resolve(true);
    t.onerror = () => reject(t.error);
  });
}

export async function deleteBook(id) {
  await tx('books', 'readwrite', (os) => os.delete(id));
  await deletePages(id);
}

/* 已占用体积，用来在导入前提示容量 */
export async function usedBytes() {
  try {
    const est = await navigator.storage.estimate();
    return est.usage || 0;
  } catch { return 0; }
}

export async function listBooks() {
  const all = await tx('books', 'readonly', (os) => os.getAll());
  return Array.isArray(all) ? all : [];
}

/* ---------- localStorage ---------- */
const LS = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v ? JSON.parse(v) : d;
    } catch { return d; }
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 满了就算了 */ }
  },
};

const DEFAULT_SETTINGS = {
  theme: 'light',
  fs: 19,
  font: 'system',
  lh: 1.85,
  anim: true,
};

export const settings = {
  load() { return { ...DEFAULT_SETTINGS, ...LS.get('md.settings', {}) }; },
  save(s) { LS.set('md.settings', s); },
};

export const progress = {
  all() { return LS.get('md.progress', {}); },
  get(id) { return LS.get('md.progress', {})[id] || null; },
  set(id, v) {
    const all = this.all();
    all[id] = { ...v, ts: Date.now() };
    LS.set('md.progress', all);
  },
  clear(id) {
    const all = this.all();
    delete all[id];
    LS.set('md.progress', all);
  },
};

export const marks = {
  all(id) { return LS.get('md.marks', {})[id] || []; },
  add(id, m) {
    const all = LS.get('md.marks', {});
    const list = all[id] || [];
    if (!list.some((x) => x.ci === m.ci && Math.abs(x.ratio - m.ratio) < 0.01)) list.push(m);
    list.sort((a, b) => (a.ci - b.ci) || (a.ratio - b.ratio));
    all[id] = list;
    LS.set('md.marks', all);
  },
  remove(id, idx) {
    const all = LS.get('md.marks', {});
    if (all[id]) { all[id].splice(idx, 1); LS.set('md.marks', all); }
  },
  has(id, ci, ratio) {
    return this.all(id).some((x) => x.ci === ci && Math.abs(x.ratio - ratio) < 0.02);
  },
};

export const removedBuiltins = {
  all() { return LS.get('md.removed', []); },
  add(id) { const a = this.all(); if (!a.includes(id)) { a.push(id); LS.set('md.removed', a); } },
};
