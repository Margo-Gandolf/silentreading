/* 墨读 · 书库 —— 主程序 */
import { Reader } from './reader.js';
import { ComicReader } from './comic.js';
import { parseEpub } from './epub.js';
import { listCbzImages, naturalSort, guessComicTitle } from './cbz.js';
import * as db from './store.js';
import { progress, marks, settings as settingsStore } from './store.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const COVER_PALETTES = [
  { bg: '#384b5e', fg: '#eef2f6', accent: '#8fb2cf' },
  { bg: '#5b3a32', fg: '#f6e9df', accent: '#c99a7a' },
  { bg: '#3d4a3a', fg: '#eef2e8', accent: '#9fb98c' },
  { bg: '#4a3b52', fg: '#f2eaf6', accent: '#b79bc9' },
  { bg: '#5a4a2c', fg: '#f7efdd', accent: '#c9a961' },
  { bg: '#2f3f45', fg: '#e8f0f2', accent: '#87b0b8' },
  { bg: '#5c2f38', fg: '#f7e6e8', accent: '#c98b96' },
  { bg: '#33405a', fg: '#e9edf7', accent: '#93a4cc' },
];

const state = { library: [], imported: [], busy: false };

/* ---------------- 基础 UI ---------------- */
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2000);
}

function openSheet(id) {
  closeSheets();
  $('#scrim').classList.add('on');
  $('#' + id).classList.add('on');
}
function closeSheets() {
  $('#scrim').classList.remove('on');
  $$('.sheet').forEach((s) => s.classList.remove('on'));
}

/* 构建标记：界面上要能看见，否则永远不知道手机上跑的是哪一版 */
const BUILD = 'b11';

/* 没被接住的错误 → 屏幕上一条可见的红条。
   "点了没反应"这种故障最容易误判，让它自己说出原因。 */
function showFatal(msg) {
  console.error('[墨读]', msg);
  let bar = document.getElementById('errbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'errbar';
    document.body.appendChild(bar);
  }
  bar.textContent = '出错了：' + msg + '（点一下关闭）';
  bar.classList.add('on');
  if (!bar._bound) {
    bar._bound = true;
    bar.addEventListener('click', () => bar.classList.remove('on'));
  }
}

window.addEventListener('error', (e) => {
  const where = e.filename ? ' @' + String(e.filename).split('/').pop() + ':' + e.lineno : '';
  showFatal((e.message || '脚本错误') + where);
});
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  showFatal(String((r && (r.message || r)) || '未知的异步错误'));
});

/* ---------------- 数据 ---------------- */
async function loadBuiltinIndex() {
  try {
    const r = await fetch('data/library.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    return j.books || [];
  } catch (e) {
    console.warn('书库索引读取失败', e);
    return [];
  }
}

const importedKey = 'md.imported';
function loadImportedIndex() {
  try { return JSON.parse(localStorage.getItem(importedKey) || '[]'); } catch { return []; }
}
function saveImportedIndex(list) {
  localStorage.setItem(importedKey, JSON.stringify(list));
}

/* ---------------- 书架 ---------------- */
function coverFontSize(title) {
  const n = [...title].length;
  if (n <= 3) return 17;
  if (n <= 5) return 15;
  if (n <= 7) return 13;
  return 11.5;
}

/* 漫画封面：书架上拿第一页当缩略图。按书缓存 URL，避免每次重排都读一次盘 */
const comicCovers = new Map();
async function comicCoverUrl(book) {
  if (comicCovers.has(book.id)) return comicCovers.get(book.id);
  try {
    const rec = await db.getPage(book.id, 0);
    if (!rec || !rec.b) return null;
    const u = URL.createObjectURL(rec.b);
    comicCovers.set(book.id, u);
    return u;
  } catch { return null; }
}

function makeCard(book) {
  const btn = document.createElement('button');
  btn.className = 'book';
  btn.dataset.id = book.id;

  const c = book.cover || COVER_PALETTES[0];
  const p = progress.get(book.id);
  const started = !!p;
  const pct = started ? Math.max(1, Math.min(100, p.pct || 0)) : 0;

  const cover = document.createElement('div');
  cover.className = 'cover';
  cover.style.setProperty('--c-bg', c.bg);
  cover.style.setProperty('--c-fg', c.fg);
  cover.style.setProperty('--c-ac', c.accent || c.fg);

  const rule = document.createElement('span');
  rule.className = 'rule';
  cover.appendChild(rule);

  const vt = document.createElement('span');
  vt.className = 'vtitle';
  vt.style.fontSize = coverFontSize(book.title) + 'px';
  vt.textContent = book.title;
  cover.appendChild(vt);

  const kind = document.createElement('span');
  kind.className = 'kind';
  kind.textContent = book.kind || '';
  cover.appendChild(kind);

  if (started) {
    const pg = document.createElement('div');
    pg.className = 'progress';
    const i = document.createElement('i');
    i.style.width = pct + '%';
    pg.appendChild(i);
    cover.appendChild(pg);
  }

  const t = document.createElement('div');
  t.className = 'bt';
  t.textContent = book.title;

  const a = document.createElement('div');
  a.className = 'ba';
  a.textContent = started ? `读至 ${pct}%` : (book.author || '');

  btn.appendChild(cover);
  btn.appendChild(t);
  btn.appendChild(a);

  if (book.type === 'img') {
    comicCoverUrl(book).then((u) => {
      if (!u || !cover.isConnected) return;
      cover.classList.add('pic');
      cover.style.backgroundImage = `url("${u}")`;
    });
  }

  /* 点击 / 长按：
     iOS Safari 上 click 有时不来（滚动判定、指针捕获），所以 pointerup 也走一次打开，
     用 openOnce 去重；长按出菜单后要压掉紧随其后的 click，否则会连开两次。 */
  let timer = null;
  let long = false;
  let suppressUntil = 0;
  let openedAt = 0;
  let downX = 0;
  let downY = 0;
  let downT = 0;

  const openOnce = () => {
    if (Date.now() - openedAt < 800) return;
    openedAt = Date.now();
    openBook(book);
  };

  btn.addEventListener('pointerdown', (e) => {
    long = false;
    downX = e.clientX || 0;
    downY = e.clientY || 0;
    downT = Date.now();
    clearTimeout(timer);
    timer = setTimeout(() => {
      long = true;
      suppressUntil = Date.now() + 1200;
      bookActions(book);
    }, 550);
  });

  btn.addEventListener('pointerup', (e) => {
    clearTimeout(timer);
    if (long) { long = false; return; }
    const dx = Math.abs((e.clientX || downX) - downX);
    const dy = Math.abs((e.clientY || downY) - downY);
    if (dx > 12 || dy > 12) return;          // 手在滚动，不算点击
    if (Date.now() - downT > 700) return;    // 按住不放
    openOnce();
  });

  btn.addEventListener('pointercancel', () => { clearTimeout(timer); long = false; });
  btn.addEventListener('click', () => {
    if (Date.now() < suppressUntil) return;  // 长按菜单刚弹出
    openOnce();
  });
  btn.addEventListener('contextmenu', (e) => { e.preventDefault(); bookActions(book); });

  return btn;
}

function renderShelf() {
  const grid = $('#grid');
  const items = [...state.library, ...state.imported].sort((a, b) => {
    if (!!a.imported !== !!b.imported) return a.imported ? 1 : -1;
    if (a.imported) return (b.addedAt || 0) - (a.addedAt || 0);
    return 0;
  });

  const frag = document.createDocumentFragment();
  if (!items.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.innerHTML = '书架是空的。<br>点右上角的 ＋ 导入 txt / epub，或添加网页文章。';
    frag.appendChild(e);
  }
  items.forEach((b, i) => {
    const card = makeCard(b);
    card.style.animationDelay = Math.min(i * 26, 320) + 'ms';
    frag.appendChild(card);
  });
  grid.replaceChildren(frag);

  const totalChars = items.reduce((a, b) => a + (b.chars || 0), 0);
  const wan = Math.round(totalChars / 10000);
  const last = items
    .map((b) => ({ b, p: progress.get(b.id) }))
    .filter((x) => x.p && x.p.ts)
    .sort((x, y) => y.p.ts - x.p.ts)[0];
  let sub = `${items.length} 本`;
  if (wan > 0) sub += ` · 约 ${wan} 万字`;
  if (last) sub += ` · 上次读《${last.b.title}》`;
  $('#shelf-sub').textContent = sub + ` · ${BUILD}`;
}

/* ---------------- 打开书 ---------------- */
let loadingBook = false;
let busyAt = 0;
let activeView = null;          // 当前打开的阅读器（文本 / 漫画），顶栏按钮统一分发到这里
const BUSY_TIMEOUT = 60000;     // 上一次打开如果卡死，不能把后续点击永久锁在门外

/* ---------------- 打开进度 ---------------- */
/* 大书的 JSON 有几 MB，手机上可能要几十秒。这段时间必须让用户看见东西，
   否则「点了没反应」和「程序坏了」在他眼里是一回事。 */
function showOpening(title) {
  $('#op-title').textContent = title || '';
  $('#op-bar').style.width = '0%';
  $('#op-sub').textContent = '正在加载正文…';
  $('#opening').classList.add('on');
}
function setOpening(pct, text) {
  if (typeof pct === 'number' && pct >= 0) {
    $('#op-bar').style.width = Math.max(2, Math.min(100, pct)) + '%';
  }
  if (text) $('#op-sub').textContent = text;
}
function hideOpening() { $('#opening').classList.remove('on'); }

/* 流式读取，边下边报进度；45 秒还没完就放弃，别让用户干等 */
async function fetchJsonStream(url, onProgress) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error('正文加载失败 ' + r.status);

    if (!r.body || typeof r.body.getReader !== 'function') return await r.json();

    const total = Number(r.headers.get('content-length')) || 0;
    const reader = r.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      if (onProgress) {
        // gzip 时 content-length 是压缩后的长度，算出来会超过 100，所以只报到 99
        onProgress(total ? Math.min(99, Math.round((got / total) * 100)) : -1, got);
      }
    }
    const buf = new Uint8Array(got);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    return JSON.parse(new TextDecoder().decode(buf));
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('加载超时，网络太慢了');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/* 分册加载：一本书按 ~64KB 切成几册，点开只下第一册 */
const partCache = new Map();
async function loadPart(bookId, part) {
  const key = bookId + '#' + part;
  if (partCache.has(key)) return partCache.get(key);
  const r = await fetch(`data/books/${bookId}/part-${part}.json`);
  if (!r.ok) throw new Error('分册加载失败 ' + r.status);
  const arr = await r.json();
  partCache.set(key, arr);
  if (partCache.size > 24) {
    const first = partCache.keys().next().value;
    if (first !== key) partCache.delete(first);
  }
  return arr;
}

/* 把索引变成一本「按需加载」的书：章节文字没到手上时 p 是 undefined */
function makeLazyBook(idx) {
  const chapters = idx.chapters.map((c) => ({ t: c.t, len: c.len, part: c.part, k: c.k }));
  return {
    ...idx,
    chapters,
    loadChapter: async (i) => {
      const c = idx.chapters[i];
      if (!c) return { t: '', p: [] };
      const arr = await loadPart(idx.id, c.part);
      return arr[c.k] || { t: c.t, p: [] };
    },
  };
}

/* 关闭阅读器：统一入口，顺带把浏览器历史里那条记录弹掉 */
let historyPushed = false;

function closeView() {
  if (!activeView) return;
  const v = activeView;
  activeView = null;                       // 先置空，避免 popstate 再触发一次
  v.close();
  if (historyPushed) {
    historyPushed = false;
    try { history.back(); } catch { /* 忽略 */ }
  }
}

async function openBook(meta) {
  if (loadingBook && Date.now() - busyAt < BUSY_TIMEOUT) return;
  loadingBook = true;
  busyAt = Date.now();
  state.busy = true;
  showOpening(meta.title || '');
  const slowTimer = setTimeout(() => setOpening(-1, '网络较慢，仍在继续加载…'), 8000);

  try {
    let book = null;
    if (meta.imported) {
      book = await db.getBook(meta.id);
      if (!book) { toast('这本书的数据丢失了，请重新导入'); return; }
    } else if (meta._full) {
      book = meta._full;
    } else {
      // 1) 先看本地缓存（索引很小，第二次打开秒开）
      const cached = await db.getBook(meta.id).catch(() => null);
      if (cached && Array.isArray(cached.chapters) && cached.chapters.length) {
        if (Array.isArray(cached.chapters[0].p)) {
          setOpening(100, '从本地读取…');
          book = cached;                       // 旧版缓存的整本书
        } else {
          setOpening(100, '从本地读取…');
          book = makeLazyBook(cached);
        }
      }

      // 2) 没有缓存：只取章节索引（几 KB），不整本下载
      if (!book) {
        let idx = null;
        try {
          idx = await fetchJsonStream(`data/books/${meta.id}/index.json`, (pct) => {
            if (pct >= 0) setOpening(pct, `正在打开 ${pct}%`);
          });
          db.putBook(idx).catch(() => {});
        } catch { /* 老部署没有分册，下面退回整本 */ }

        if (idx && Array.isArray(idx.chapters)) {
          book = makeLazyBook(idx);
        } else {
          book = await fetchJsonStream(`data/books/${meta.id}.json`, (pct, got) => {
            if (pct >= 0) setOpening(pct, `正在加载正文 ${pct}%`);
            else setOpening(-1, `正在加载正文 ${Math.round(got / 1024)} KB`);
          });
          book.kind = book.kind || meta.kind;
          db.putBook(book).catch(() => {});
        }
      }
      meta._full = book;
    }

    // 漫画书没有 chapters（按页存），只有文字书才要求正文结构完整
    if (!book) throw new Error('这本书打不开');
    if (book.type !== 'img' && !Array.isArray(book.chapters)) throw new Error('这本书的正文结构不对');

    activeView = book.type === 'img' ? comic : reader;
    if (book.type === 'img') book.pages = book.pages || meta.pages || 0;
    $('#rd-toc').textContent = book.type === 'img' ? '页码' : '目录';

    setOpening(100, '正在排版…');
    hideOpening();
    await activeView.open(book);

    /* 手机上"回不去"的根源是找不到返回：工具栏默认是隐藏的。
       1) 先顶上工具栏 1.8 秒，让「返回」被看见
       2) 再往浏览器历史里压一条，这样 iOS 的边缘返回手势也能退出阅读 */
    activeView.setChrome(true);
    setTimeout(() => { if (activeView) activeView.setChrome(false); }, 1800);

    if (!historyPushed) {
      try { history.pushState({ modu: 'reader' }, ''); historyPushed = true; } catch { /* 忽略 */ }
    }
  } catch (e) {
    console.error('打开失败', e);
    toast('打开失败：' + (e.message || e));
  } finally {
    clearTimeout(slowTimer);
    hideOpening();
    loadingBook = false;
    state.busy = false;
  }
}

/* ---------------- 长按菜单 ---------------- */
function bookActions(book) {
  const title = $('#act-title');
  const list = $('#act-list');
  title.textContent = book.title;
  list.replaceChildren();

  const add = (label, sub, fn, danger) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    if (danger) b.className = 'danger';
    b.textContent = label;
    if (sub) {
      const s = document.createElement('span');
      s.className = 'sub';
      s.textContent = sub;
      b.appendChild(s);
    }
    b.addEventListener('click', () => { closeSheets(); fn(); });
    li.appendChild(b);
    list.appendChild(li);
  };

  add('开始阅读', '', () => openBook(book));
  if (book.intro) add('内容简介', '', () => showIntro(book));
  if (book.imported) {
    add('从书架移除', '本地文件', () => removeBook(book), true);
  } else {
    add('内置书籍', '不可移除', () => toast('内置书籍不能从书架移除'), false);
  }
  openSheet('sheet-actions');
}

function showIntro(book) {
  $('#act-title').textContent = book.title + (book.author ? ' · ' + book.author : '');
  const list = $('#act-list');
  list.replaceChildren();
  const li = document.createElement('li');
  const p = document.createElement('div');
  p.style.cssText = 'font-size:13.5px;line-height:1.9;color:#4a4238;padding:4px 0 8px';
  p.textContent = book.intro || '';
  li.appendChild(p);
  list.appendChild(li);

  const p2 = document.createElement('div');
  p2.style.cssText = 'font-size:11.5px;color:#a49a8c;padding:2px 0 10px';
  p2.textContent = book.type === 'img'
    ? `${book.pages || 0} 页 · 漫画`
    : `${book.chapters || (book.chapters === 0 ? 0 : '—')} 章 · 约 ${Math.round((book.chars || 0) / 10000)} 万字`;
  list.appendChild(p2);
  openSheet('sheet-actions');
}

async function removeBook(book) {
  if (!confirm(`确定把《${book.title}》从书架移除吗？\n（只是删掉本地副本，不会影响其他书）`)) return;
  const u = comicCovers.get(book.id);
  if (u) { URL.revokeObjectURL(u); comicCovers.delete(book.id); }
  await db.deleteBook(book.id);
  state.imported = state.imported.filter((b) => b.id !== book.id);
  saveImportedIndex(state.imported);
  progress.clear(book.id);
  renderShelf();
  toast('已移除');
}

/* ---------------- 导入 ---------------- */
function pickCover(seed) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return COVER_PALETTES[h % COVER_PALETTES.length];
}

function decodeText(buf) {
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(u8);
  } catch {
    for (const enc of ['gb18030', 'gbk', 'big5']) {
      try {
        const t = new TextDecoder(enc).decode(u8);
        if (t && !t.includes('\uFFFD')) return t;
      } catch { /* 不支持该编码 */ }
    }
    return new TextDecoder('utf-8').decode(u8);
  }
}

const CHAPTER_RE = /^\s*(?:第[0-9０-９〇零一二三四五六七八九十百千两]{1,12}[章回节卷篇集部]|Chapter\s+[0-9IVXLCivxlc]+|CHAPTER\s+[0-9IVXLCivxlc]+|[序楔]子|序章|引子|前言|后记|尾声|终章)[^\n]{0,40}$/;

function splitTxt(text, fallbackTitle) {
  const norm = text.replace(/\r\n?/g, '\n').replace(/\u3000/g, ' ');
  const rawLines = norm.split('\n');

  const idx = [];
  rawLines.forEach((l, i) => {
    const t = l.trim();
    if (t && t.length <= 46 && CHAPTER_RE.test(t)) idx.push(i);
  });

  if (idx.length >= 2) {
    const chapters = [];
    const pre = rawLines.slice(0, idx[0]).map((s) => s.trim()).filter(Boolean);
    for (let k = 0; k < idx.length; k++) {
      const start = idx[k];
      const end = k + 1 < idx.length ? idx[k + 1] : rawLines.length;
      const head = rawLines[start].trim();
      const body = [];
      if (k === 0 && pre.length) body.push(...pre);
      for (let j = start + 1; j < end; j++) {
        const s = rawLines[j].trim();
        if (s) body.push(s);
      }
      if (body.length) chapters.push({ t: head, p: body });
    }
    if (chapters.length >= 2) return chapters;
  }

  // 没有明显章节：按段落聚合成 ~2600 字一节
  const paras = rawLines.map((s) => s.trim()).filter(Boolean);
  const out = [];
  let cur = [];
  let size = 0;
  for (const p of paras) {
    cur.push(p);
    size += p.length;
    if (size >= 2600) {
      out.push({ t: `${out.length + 1}`, p: cur });
      cur = [];
      size = 0;
    }
  }
  if (cur.length) out.push({ t: `${out.length + 1}`, p: cur });
  return out.length ? out : [{ t: fallbackTitle || '正文', p: [norm.slice(0, 4000)] }];
}

/* ---------------- 导入前的格式嗅探 ---------------- */
/* 目的：认不出来的格式明确报错，绝不把 PDF / MOBI 的二进制静默解码成一本乱码书。
   嗅探只看文件头（magic bytes），扩展名只作参考——改扩展名骗不过去。 */
/*---sniff-begin---*/

function asciiAt(u8, start, len) {
  let s = '';
  for (let i = start; i < start + len && i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return s;
}

function sniffFormat(buf, fileName) {
  const u8 = new Uint8Array(buf);
  const ext = String(fileName || '').split('.').pop().toLowerCase();

  if (u8.length >= 4) {
    // %PDF
    if (u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46) return 'pdf';
    // Rar!
    if (u8[0] === 0x52 && u8[1] === 0x61 && u8[2] === 0x72 && u8[3] === 0x21) return 'rar';
    // PNG / GIF / RIFF(WEBP) / JPEG
    if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) return 'image';
    if (u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46) return 'image';
    if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46) return 'image';
    if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'image';
    // ZIP 系：EPUB / CBZ / 普通 zip 都是它
    if (u8[0] === 0x50 && u8[1] === 0x4b) {
      if (ext === 'epub') return 'epub';
      if (asciiAt(u8, 30, 8) === 'mimetype' && asciiAt(u8, 38, 20) === 'application/epub+zip') return 'epub';
      if (/^(cbz|zip)$/.test(ext)) return 'zip';
      return 'zip';
    }
  }
  // Palm Database 容器：MOBI / AZW3 都在 60 字节处放 BOOKMOBI
  if (asciiAt(u8, 60, 8) === 'BOOKMOBI') {
    const head = asciiAt(u8, 0, Math.min(u8.length, 8192));
    return head.includes('KF8') ? 'azw3' : 'mobi';
  }
  if (asciiAt(u8, 60, 8) === 'TEXtREAd') return 'mobi';
  return 'text';
}

/* 不支持的格式：告诉用户下一步怎么办，而不是抛一个英文异常 */
const UNSUPPORTED = {
  pdf: 'PDF 还读不了：文字书用 Calibre 转成 EPUB，漫画转成 CBZ 或图片',
  mobi: 'Kindle 的 .mobi 正文是压缩流，直读会乱码：用 ebook-convert 书.mobi 书.epub 转一下',
  azw3: 'Kindle 的 .azw3 多为 KF8 或带 DRM：建议先用 Calibre 转成 EPUB',
  rar: '这是 RAR 压缩的 .cbr，浏览器解不开：解压成图片，或用 Calibre 转成 .cbz',
  zip: '这是个 ZIP 压缩包。漫画请确认扩展名是 .cbz；EPUB 请确认是 .epub',
  image: '单张图片不能成书：请一次多选整本的图片，或打包成 .cbz',
};
/*---sniff-end---*/

/* ---------------- 漫画：写页 + 建书 ---------------- */
const MAX_CBZ_BYTES = 480 * 1024 * 1024;
const PAGE_CHUNK = 6;

/* 逐页读、逐页写：内存里同时只有几张图，几百页的包也不会把页面撑爆 */
async function writeComic(title, total, readPage, extra = {}) {
  const id = 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  let written = 0;
  let batch = [];
  let broken = 0;

  const flush = async () => {
    if (!batch.length) return;
    await db.putPages(id, written, batch);
    written += batch.length;
    batch = [];
  };

  for (let i = 0; i < total; i++) {
    let blob = null;
    try { blob = await readPage(i); } catch { blob = null; }
    if (!blob) { broken++; continue; }         // 坏页跳过，不因一张图废掉整本
    batch.push(blob);
    if (batch.length >= PAGE_CHUNK) {
      await flush();
      toast(`正在导入 ${written}/${total} 页…`);
    }
  }
  await flush();

  if (!written) throw new Error('一页都没读出来，这个包可能加密了或图片格式不支持');

  const rec = {
    id,
    title,
    type: 'img',
    author: extra.author || '本地文件',
    kind: extra.kind || '漫画',
    intro: (extra.intro || `本地导入的${extra.source || '图片'}`) + `　${written} 页`
      + (broken ? `（${broken} 页读取失败）` : ''),
    cover: pickCover(title || id),
    chapters: 0,
    chars: 0,
    pages: written,
    imported: true,
    addedAt: Date.now(),
  };
  await db.putBook(rec);
  state.imported.unshift(rec);
  saveImportedIndex(state.imported);
  return rec;
}

async function importCbz(file, buf) {
  if (buf.byteLength > MAX_CBZ_BYTES) {
    throw new Error('这个包超过 480MB，先在电脑上拆成几册再导');
  }
  const list = listCbzImages(buf);
  const title = file.name.replace(/\.(cbz|zip)$/i, '') || '未命名漫画';
  return writeComic(title, list.total, (i) => list.read(list.names[i]), { source: 'CBZ' });
}

/* 一次多选的整本散图 = 一本书 */
async function importImageSet(files) {
  const sorted = [...files].sort((a, b) => naturalSort(a.name, b.name));
  const title = guessComicTitle(sorted[0].name);
  toast(`正在导入《${title}》${sorted.length} 页…`);
  await writeComic(title, sorted.length, (i) => sorted[i], { source: '图片' });
  renderShelf();
  toast(`已导入《${title}》${sorted.length} 页`);
}

/* ---------------- 导入 ---------------- */
/* 把 EPUB 解析结果写成一本书（zip 兜底路径也会用到） */
async function importEpub(file, buf) {
  const parsed = await parseEpub(buf);
  const title = parsed.title && parsed.title !== '未命名'
    ? parsed.title : file.name.replace(/\.(epub|zip)$/i, '');

  /* 图片版 EPUB：没有文字，每页是图 —— 按漫画导入 */
  if (parsed.images && parsed.images.total) {
    const list = parsed.images;
    await writeComic(title || '未命名', list.total, (i) => list.read(list.names[i]), {
      author: parsed.author || '本地文件',
      kind: '漫画',
      source: '图片版 EPUB',
    });
    return null;
  }

  const chapters = parsed.chapters;
  const now = Date.now();
  const id = 'u_' + now.toString(36) + Math.random().toString(36).slice(2, 6);
  const chars = chapters.reduce((a, c) => a + c.p.join('').length, 0);
  const rec = {
    id,
    title: title || '未命名',
    author: parsed.author || '本地文件',
    kind: '导入',
    intro: '本地导入的 EPUB',
    cover: pickCover(title || id),
    chapters: chapters.length,
    chars,
    imported: true,
    addedAt: now,
  };
  await db.putBook({ ...rec, chapters });
  state.imported.unshift(rec);
  saveImportedIndex(state.imported);
  return rec;
}

async function importFiles(files) {
  if (!files || !files.length) return;
  let ok = 0;
  const fails = [];

  // 先只看每个文件的头 512 字节做判定，别为了判断格式把整本读进内存
  const heads = await Promise.all(files.map((f) => f.slice(0, 512).arrayBuffer()));
  const kinds = heads.map((h, i) => sniffFormat(h, files[i].name));

  // 多选一堆图片 → 合成一本漫画
  if (files.length > 1 && kinds.every((k) => k === 'image')) {
    try {
      await importImageSet(files);
    } catch (e) {
      console.error('导入图片失败', e);
      toast(e.message || '导入失败');
    }
    return;
  }

  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi];
    try {
      const fmt = kinds[fi];

      if (fmt === 'zip') {
        const buf = await file.arrayBuffer();
        try {
          await importCbz(file, buf);
          ok++;
          continue;
        } catch (cbzErr) {
          // 有些 EPUB 的第一个条目不是 mimetype，会被格式嗅探判成漫画包。
          // 这里再按 EPUB 试一次，别让一本正常电子书被当漫画拒掉。
          try {
            await importEpub(file, buf);
            ok++;
            continue;
          } catch {
            throw cbzErr;
          }
        }
      }

      if (fmt !== 'epub' && fmt !== 'text') {
        throw new Error(UNSUPPORTED[fmt] || '认不出这个文件格式');
      }

      const buf = await file.arrayBuffer();
      let book;

      if (fmt === 'epub') {
        await importEpub(file, buf);
        ok++;
        continue;
      } else {
        const text = decodeText(buf);
        const base = file.name.replace(/\.(txt|md|text)$/i, '');
        const chapters = splitTxt(text, base);
        const firstLine = text.replace(/\r\n?/g, '\n').split('\n').map((s) => s.trim()).find(Boolean) || '';
        const looksTitle = firstLine && firstLine.length <= 24 && !/[。，！？：；]/.test(firstLine) && chapters.length > 1 && !CHAPTER_RE.test(firstLine);
        book = {
          title: looksTitle ? firstLine : base,
          author: '',
          kind: '导入',
          intro: '本地导入的 TXT',
          chapters,
        };
      }

      const now = Date.now();
      const id = 'u_' + now.toString(36) + Math.random().toString(36).slice(2, 6);
      const chars = book.chapters.reduce((a, c) => a + c.p.join('').length, 0);
      const rec = {
        id,
        title: book.title || '未命名',
        author: book.author || '本地文件',
        kind: book.kind || '导入',
        intro: book.intro || '',
        cover: pickCover(book.title || id),
        chapters: book.chapters.length,
        chars,
        imported: true,
        addedAt: now,
      };
      await db.putBook({ ...rec, chapters: book.chapters });
      state.imported.unshift(rec);
      saveImportedIndex(state.imported);
      ok++;
    } catch (e) {
      console.error('导入失败', file.name, e);
      // 把判定结果也带上：不然"导入失败"四个字排查不了任何东西
      const kb = Math.max(1, Math.round((file.size || 0) / 1024));
      const kind = kinds[fi] || '?';
      const msg = e && e.message ? e.message : String(e || '解析失败');
      fails.push(`${file.name}（${kind} ${kb}KB）：${msg}`);
    }
  }

  renderShelf();
  if (ok && !fails.length) toast(`已导入 ${ok} 本`);
  else if (ok) toast(`导入 ${ok} 本，${fails.length} 个失败`);
  else toast(fails[0] || '导入失败');
}

/* ---------------- 网页文章 / 粘贴正文 ---------------- */
function newId(prefix) {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

async function saveRecord(rec, chapters) {
  await db.putBook({ ...rec, chapters });
  state.imported.unshift(rec);
  saveImportedIndex(state.imported);
  renderShelf();
  return rec;
}

function metaFor(title, chapters, extra) {
  return {
    id: newId('w'),
    title: title || '未命名',
    author: extra.author || '网页',
    kind: extra.kind || '网页',
    intro: extra.intro || '',
    sourceUrl: extra.sourceUrl || '',
    cover: pickCover(title || String(Date.now())),
    chapters: chapters.length,
    chars: chapters.reduce((a, c) => a + c.p.join('').length, 0),
    imported: true,
    addedAt: Date.now(),
  };
}

function normalizeUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) s = 'https:' + s;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { return new URL(s).href; } catch { return ''; }
}

function setHint(text, cls = '') {
  const el = $('#web-hint');
  el.textContent = text;
  el.className = 'hint' + (cls ? ' ' + cls : '');
}

async function addFromUrl(raw) {
  const url = normalizeUrl(raw);
  if (!url) { setHint('这个链接看不太对，检查一下？', 'err'); return; }

  const dup = state.imported.find((b) => b.sourceUrl === url);
  if (dup) {
    closeSheets();
    toast('这篇已经在书架里了');
    openBook(dup);
    return;
  }

  const btn = $('#web-go');
  btn.disabled = true;
  btn.textContent = '抓取中…';
  setHint('正在下载并提取正文…', 'busy');

  try {
    const res = await fetch('api/article?url=' + encodeURIComponent(url));
    let data = null;
    try { data = await res.json(); } catch { /* 静态托管时会返回 404 页面 */ }

    if (!res.ok || !data || data.error) {
      if (!data) {
        setHint('这台服务器没有抓取功能（如果是静态托管就是这样）。可以改用「粘贴正文」。', 'err');
      } else {
        setHint(data.error || '抓取失败，换「粘贴正文」试试', 'err');
      }
      return;
    }
    if (!data.paragraphs || !data.paragraphs.length) {
      setHint('没抽到正文，可能要登录或是靠 JS 渲染的页面。可以改用「粘贴正文」。', 'err');
      return;
    }

    const chapters = [{ t: data.title || '正文', p: data.paragraphs }];
    const site = data.site || '';
    const rec = metaFor(data.title, chapters, {
      author: data.author || site || '网页',
      kind: '网页',
      intro: `来自 ${site}${data.author ? ' · ' + data.author : ''}　${new Date().toLocaleDateString('zh-CN')}`,
      sourceUrl: data.url || url,
    });
    await saveRecord(rec, chapters);
    closeSheets();
    toast(`已保存 ${rec.chars > 0 ? '约 ' + Math.round(rec.chars / 1000) + ' 千字' : ''}`.trim());
    openBook(rec);
  } catch (e) {
    console.error(e);
    setHint('连不上抓取服务：' + (e.message || '网络异常'), 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '抓取并保存';
  }
}

async function addFromPaste(title, text) {
  const body = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (body.length < 20) { toast('正文太短了'); return; }

  const paras = body.split('\n').map((s) => s.trim()).filter(Boolean);
  const firstLine = paras[0] || '';
  const guessTitle = (title || '').trim()
    || (firstLine.length <= 30 && !/[。！？；]/.test(firstLine) ? firstLine : '')
    || '摘录 ' + new Date().toLocaleDateString('zh-CN');
  const chapters = [{ t: guessTitle, p: paras }];

  const rec = metaFor(guessTitle, chapters, {
    author: '粘贴',
    kind: '摘录',
    intro: '手动粘贴保存　' + new Date().toLocaleDateString('zh-CN'),
  });
  await saveRecord(rec, chapters);
  closeSheets();
  $('#paste-title').value = '';
  $('#paste-text').value = '';
  toast('已保存');
  openBook(rec);
}

/* ---------------- 启动 ---------------- */
const reader = new Reader({
  onExit: () => { activeView = null; renderShelf(); },
  toast,
  openSheet,
  closeSheets,
});

const comic = new ComicReader({
  onExit: () => { activeView = null; renderShelf(); },
  toast,
  openSheet,
  closeSheets,
});

/* 调试钩子：手机上出问题时，能在控制台直接看内部状态，不用猜 */
window.__modu = {
  state,
  build: BUILD,
  openBook,
  get loading() { return loadingBook; },
  get busyAt() { return busyAt; },
  get activeView() { return activeView; },
  get reader() { return reader; },
  get comic() { return comic; },
};

async function boot() {
  $('#scrim').addEventListener('click', closeSheets);

  /* 顶栏 / 底栏统一分发：文本和漫画两个阅读器共用同一套外壳，
     谁在打开状态就把按钮交给谁，避免两边抢同一批事件 */
  const dispatch = (fn) => () => { if (activeView) fn(activeView); };
  $('#rd-back').addEventListener('click', () => closeView());
  $('#rd-toc').addEventListener('click', dispatch((v) => v.showToc()));
  $('#rd-aa').addEventListener('click', dispatch((v) => v.showSettings()));
  $('#rd-marks').addEventListener('click', dispatch((v) => v.showMarks()));
  $('#rd-mark').addEventListener('click', dispatch((v) => v.toggleMark()));

  /* iOS 的"从边缘往右滑"会触发浏览器的后退；接住它，退出阅读器而不是关掉页面 */
  window.addEventListener('popstate', () => {
    if (!activeView) { historyPushed = false; return; }
    const v = activeView;
    activeView = null;
    historyPushed = false;
    v.close();
  });

  document.addEventListener('keydown', (e) => {
    if (!activeView || !$('#reader').classList.contains('open')) return;
    const sheetOpen = document.querySelector('.sheet.on');
    if (e.key === 'Escape') {
      if (sheetOpen) closeSheets();
      else closeView();
      return;
    }
    if (sheetOpen) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
      e.preventDefault();
      activeView.next();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      activeView.prev();
    }
  });

  // ＋ → 添加面板
  $('#btn-import').addEventListener('click', () => openSheet('sheet-add'));
  $('#add-file').addEventListener('click', () => $('#file-input').click());
  $('#add-web').addEventListener('click', async () => {
    openSheet('sheet-web');
    setHint('把文章链接粘进来，正文会抓下来存进书架，之后离线也能读。');
    const input = $('#web-url');
    input.value = '';
    try {
      const txt = await navigator.clipboard.readText();
      if (txt && /^https?:\/\/\S+$/i.test(txt.trim()) && txt.trim().length < 500) input.value = txt.trim();
    } catch { /* 没权限就算了 */ }
    setTimeout(() => input.focus(), 260);
  });
  $('#add-paste').addEventListener('click', () => {
    openSheet('sheet-paste');
    setTimeout(() => $('#paste-text').focus(), 260);
  });

  $('#web-go').addEventListener('click', () => addFromUrl($('#web-url').value));
  $('#web-url').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addFromUrl($('#web-url').value); }
  });
  $('#paste-go').addEventListener('click', () => addFromPaste($('#paste-title').value, $('#paste-text').value));

  $('#file-input').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) {
      closeSheets();
      toast(`正在解析 ${files.length} 个文件…`);
      await importFiles(files);
    }
  });
  $('#btn-shelf-settings').addEventListener('click', () => {
    reader._syncSettingsUi();
    openSheet('sheet-settings');
  });

  /* 检查更新：把 Service Worker 和缓存全清掉再重载。
     手机上"改了代码却没生效"基本都是缓存，给用户一个自己救的按钮。 */
  const upd = $('#force-update');
  if (upd) {
    upd.textContent = '检查更新 · ' + BUILD;
    upd.addEventListener('click', async () => {
      upd.textContent = '正在清理…';
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
        }
        if (window.caches) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
        }
      } catch { /* 清不干净也继续刷新 */ }
      location.replace(location.pathname + '?v=' + Date.now());
    });
  }

  // 设置面板复用于书架：改变后同步到阅读器
  const s0 = settingsStore.load();
  reader.applySettings(s0, false);

  const [builtin] = await Promise.all([loadBuiltinIndex()]);
  state.library = builtin;
  state.imported = loadImportedIndex();
  renderShelf();

  // 支持 ?add=<链接> 直接收一篇：booklib/?add=https%3A%2F%2F...
  const qs = new URLSearchParams(location.search);
  const auto = qs.get('add') || qs.get('url');
  if (auto) {
    history.replaceState(null, '', location.pathname);
    setTimeout(() => addFromUrl(auto), 150);
  }

  // 后台预热：把内置书也存一份到 IDB，离线可用
  warmCache(builtin);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW 注册失败', e));
    });
  }
  installTip();
}

function installTip() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (standalone || !isIOS) return;
  if (localStorage.getItem('md.tip') === '1') return;

  const bar = document.createElement('div');
  bar.className = 'install-tip';
  const span = document.createElement('span');
  span.innerHTML = '点 <b>分享</b> → <b>添加到主屏幕</b><br>就能全屏当 App 用，还能离线读';
  const btn = document.createElement('button');
  btn.textContent = '知道了';
  bar.appendChild(span);
  bar.appendChild(btn);
  document.body.appendChild(bar);
  requestAnimationFrame(() => bar.classList.add('on'));
  btn.addEventListener('click', () => {
    localStorage.setItem('md.tip', '1');
    bar.classList.remove('on');
    setTimeout(() => bar.remove(), 320);
  });
}

async function warmCache(books) {
  if (!navigator.onLine) return;
  // 启动时先别抢带宽：延后 12 秒再预热，用户已经在读了就彻底放弃
  await new Promise((r) => setTimeout(r, 12000));
  for (const b of books) {
    if (activeView || loadingBook) return;
    // 只预热短书（诗集/经典），长篇小说第一次打开时再加载
    if ((b.chars || 0) > 300000) continue;
    if (await db.getBook(b.id).catch(() => null)) continue;   // 已经有本地副本
    try {
      const book = await fetchJsonStream('data/books/' + b.id + '.json', null);
      await db.putBook(book).catch(() => {});
    } catch { /* 离线或超时就跳过 */ }
    await new Promise((r) => setTimeout(r, 900));
  }
}

boot();
