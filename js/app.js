/* 澧ㄨ 路 涔﹀簱 鈥斺€?涓荤▼搴?*/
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

/* ---------------- 鍩虹 UI ---------------- */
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

/* 鏋勫缓鏍囪锛氱晫闈笂瑕佽兘鐪嬭锛屽惁鍒欐案杩滀笉鐭ラ亾鎵嬫満涓婅窇鐨勬槸鍝竴鐗?*/
const BUILD = 'b8';

/* 娌¤鎺ヤ綇鐨勯敊璇?鈫?灞忓箷涓婁竴鏉″彲瑙佺殑绾㈡潯銆?   "鐐逛簡娌″弽搴?杩欑鏁呴殰鏈€瀹规槗璇垽锛岃瀹冭嚜宸辫鍑哄師鍥犮€?*/
function showFatal(msg) {
  console.error('[澧ㄨ]', msg);
  let bar = document.getElementById('errbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'errbar';
    document.body.appendChild(bar);
  }
  bar.textContent = '鍑洪敊浜嗭細' + msg + '锛堢偣涓€涓嬪叧闂級';
  bar.classList.add('on');
  if (!bar._bound) {
    bar._bound = true;
    bar.addEventListener('click', () => bar.classList.remove('on'));
  }
}

window.addEventListener('error', (e) => {
  const where = e.filename ? ' @' + String(e.filename).split('/').pop() + ':' + e.lineno : '';
  showFatal((e.message || '鑴氭湰閿欒') + where);
});
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  showFatal(String((r && (r.message || r)) || '鏈煡鐨勫紓姝ラ敊璇?));
});

/* ---------------- 鏁版嵁 ---------------- */
async function loadBuiltinIndex() {
  try {
    const r = await fetch('data/library.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    return j.books || [];
  } catch (e) {
    console.warn('涔﹀簱绱㈠紩璇诲彇澶辫触', e);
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

/* ---------------- 涔︽灦 ---------------- */
function coverFontSize(title) {
  const n = [...title].length;
  if (n <= 3) return 17;
  if (n <= 5) return 15;
  if (n <= 7) return 13;
  return 11.5;
}

/* 婕敾灏侀潰锛氫功鏋朵笂鎷跨涓€椤靛綋缂╃暐鍥俱€傛寜涔︾紦瀛?URL锛岄伩鍏嶆瘡娆￠噸鎺掗兘璇讳竴娆＄洏 */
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
  a.textContent = started ? `璇昏嚦 ${pct}%` : (book.author || '');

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

  /* 鐐瑰嚮 / 闀挎寜锛?     iOS Safari 涓?click 鏈夋椂涓嶆潵锛堟粴鍔ㄥ垽瀹氥€佹寚閽堟崟鑾凤級锛屾墍浠?pointerup 涔熻蛋涓€娆℃墦寮€锛?     鐢?openOnce 鍘婚噸锛涢暱鎸夊嚭鑿滃崟鍚庤鍘嬫帀绱ч殢鍏跺悗鐨?click锛屽惁鍒欎細杩炲紑涓ゆ銆?*/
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
    if (dx > 12 || dy > 12) return;          // 鎵嬪湪婊氬姩锛屼笉绠楃偣鍑?    if (Date.now() - downT > 700) return;    // 鎸変綇涓嶆斁
    openOnce();
  });

  btn.addEventListener('pointercancel', () => { clearTimeout(timer); long = false; });
  btn.addEventListener('click', () => {
    if (Date.now() < suppressUntil) return;  // 闀挎寜鑿滃崟鍒氬脊鍑?    openOnce();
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
    e.innerHTML = '涔︽灦鏄┖鐨勩€?br>鐐瑰彸涓婅鐨?锛?瀵煎叆 txt / epub锛屾垨娣诲姞缃戦〉鏂囩珷銆?;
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
  let sub = `${items.length} 鏈琡;
  if (wan > 0) sub += ` 路 绾?${wan} 涓囧瓧`;
  if (last) sub += ` 路 涓婃璇汇€?{last.b.title}銆媊;
  $('#shelf-sub').textContent = sub + ` 路 ${BUILD}`;
}

/* ---------------- 鎵撳紑涔?---------------- */
let loadingBook = false;
let busyAt = 0;
let activeView = null;          // 褰撳墠鎵撳紑鐨勯槄璇诲櫒锛堟枃鏈?/ 婕敾锛夛紝椤舵爮鎸夐挳缁熶竴鍒嗗彂鍒拌繖閲?const BUSY_TIMEOUT = 60000;     // 涓婁竴娆℃墦寮€濡傛灉鍗℃锛屼笉鑳芥妸鍚庣画鐐瑰嚮姘镐箙閿佸湪闂ㄥ

/* ---------------- 鎵撳紑杩涘害 ---------------- */
/* 澶т功鐨?JSON 鏈夊嚑 MB锛屾墜鏈轰笂鍙兘瑕佸嚑鍗佺銆傝繖娈垫椂闂村繀椤昏鐢ㄦ埛鐪嬭涓滆タ锛?   鍚﹀垯銆岀偣浜嗘病鍙嶅簲銆嶅拰銆岀▼搴忓潖浜嗐€嶅湪浠栫溂閲屾槸涓€鍥炰簨銆?*/
function showOpening(title) {
  $('#op-title').textContent = title || '';
  $('#op-bar').style.width = '0%';
  $('#op-sub').textContent = '姝ｅ湪鍔犺浇姝ｆ枃鈥?;
  $('#opening').classList.add('on');
}
function setOpening(pct, text) {
  if (typeof pct === 'number' && pct >= 0) {
    $('#op-bar').style.width = Math.max(2, Math.min(100, pct)) + '%';
  }
  if (text) $('#op-sub').textContent = text;
}
function hideOpening() { $('#opening').classList.remove('on'); }

/* 娴佸紡璇诲彇锛岃竟涓嬭竟鎶ヨ繘搴︼紱45 绉掕繕娌″畬灏辨斁寮冿紝鍒鐢ㄦ埛骞茬瓑 */
async function fetchJsonStream(url, onProgress) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error('姝ｆ枃鍔犺浇澶辫触 ' + r.status);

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
        // gzip 鏃?content-length 鏄帇缂╁悗鐨勯暱搴︼紝绠楀嚭鏉ヤ細瓒呰繃 100锛屾墍浠ュ彧鎶ュ埌 99
        onProgress(total ? Math.min(99, Math.round((got / total) * 100)) : -1, got);
      }
    }
    const buf = new Uint8Array(got);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    return JSON.parse(new TextDecoder().decode(buf));
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('鍔犺浇瓒呮椂锛岀綉缁滃お鎱簡');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/* 鍒嗗唽鍔犺浇锛氫竴鏈功鎸?~64KB 鍒囨垚鍑犲唽锛岀偣寮€鍙笅绗竴鍐?*/
const partCache = new Map();
async function loadPart(bookId, part) {
  const key = bookId + '#' + part;
  if (partCache.has(key)) return partCache.get(key);
  const r = await fetch(`data/books/${bookId}/part-${part}.json`);
  if (!r.ok) throw new Error('鍒嗗唽鍔犺浇澶辫触 ' + r.status);
  const arr = await r.json();
  partCache.set(key, arr);
  if (partCache.size > 24) {
    const first = partCache.keys().next().value;
    if (first !== key) partCache.delete(first);
  }
  return arr;
}

/* 鎶婄储寮曞彉鎴愪竴鏈€屾寜闇€鍔犺浇銆嶇殑涔︼細绔犺妭鏂囧瓧娌″埌鎵嬩笂鏃?p 鏄?undefined */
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

async function openBook(meta) {
  if (loadingBook && Date.now() - busyAt < BUSY_TIMEOUT) return;
  loadingBook = true;
  busyAt = Date.now();
  state.busy = true;
  showOpening(meta.title || '');
  const slowTimer = setTimeout(() => setOpening(-1, '缃戠粶杈冩參锛屼粛鍦ㄧ户缁姞杞解€?), 8000);

  try {
    let book = null;
    if (meta.imported) {
      book = await db.getBook(meta.id);
      if (!book) { toast('杩欐湰涔︾殑鏁版嵁涓㈠け浜嗭紝璇烽噸鏂板鍏?); return; }
    } else if (meta._full) {
      book = meta._full;
    } else {
      // 1) 鍏堢湅鏈湴缂撳瓨锛堢储寮曞緢灏忥紝绗簩娆℃墦寮€绉掑紑锛?      const cached = await db.getBook(meta.id).catch(() => null);
      if (cached && Array.isArray(cached.chapters) && cached.chapters.length) {
        if (Array.isArray(cached.chapters[0].p)) {
          setOpening(100, '浠庢湰鍦拌鍙栤€?);
          book = cached;                       // 鏃х増缂撳瓨鐨勬暣鏈功
        } else {
          setOpening(100, '浠庢湰鍦拌鍙栤€?);
          book = makeLazyBook(cached);
        }
      }

      // 2) 娌℃湁缂撳瓨锛氬彧鍙栫珷鑺傜储寮曪紙鍑?KB锛夛紝涓嶆暣鏈笅杞?      if (!book) {
        let idx = null;
        try {
          idx = await fetchJsonStream(`data/books/${meta.id}/index.json`, (pct) => {
            if (pct >= 0) setOpening(pct, `姝ｅ湪鎵撳紑 ${pct}%`);
          });
          db.putBook(idx).catch(() => {});
        } catch { /* 鑰侀儴缃叉病鏈夊垎鍐岋紝涓嬮潰閫€鍥炴暣鏈?*/ }

        if (idx && Array.isArray(idx.chapters)) {
          book = makeLazyBook(idx);
        } else {
          book = await fetchJsonStream(`data/books/${meta.id}.json`, (pct, got) => {
            if (pct >= 0) setOpening(pct, `姝ｅ湪鍔犺浇姝ｆ枃 ${pct}%`);
            else setOpening(-1, `姝ｅ湪鍔犺浇姝ｆ枃 ${Math.round(got / 1024)} KB`);
          });
          book.kind = book.kind || meta.kind;
          db.putBook(book).catch(() => {});
        }
      }
      meta._full = book;
    }

    if (!book || !Array.isArray(book.chapters)) throw new Error('杩欐湰涔︾殑姝ｆ枃缁撴瀯涓嶅');

    activeView = book.type === 'img' ? comic : reader;
    if (book.type === 'img') book.pages = book.pages || meta.pages || 0;
    $('#rd-toc').textContent = book.type === 'img' ? '椤电爜' : '鐩綍';

    setOpening(100, '姝ｅ湪鎺掔増鈥?);
    hideOpening();
    await activeView.open(book);
  } catch (e) {
    console.error('鎵撳紑澶辫触', e);
    toast('鎵撳紑澶辫触锛? + (e.message || e));
  } finally {
    clearTimeout(slowTimer);
    hideOpening();
    loadingBook = false;
    state.busy = false;
  }
}

/* ---------------- 闀挎寜鑿滃崟 ---------------- */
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

  add('寮€濮嬮槄璇?, '', () => openBook(book));
  if (book.intro) add('鍐呭绠€浠?, '', () => showIntro(book));
  if (book.imported) {
    add('浠庝功鏋剁Щ闄?, '鏈湴鏂囦欢', () => removeBook(book), true);
  } else {
    add('鍐呯疆涔︾睄', '涓嶅彲绉婚櫎', () => toast('鍐呯疆涔︾睄涓嶈兘浠庝功鏋剁Щ闄?), false);
  }
  openSheet('sheet-actions');
}

function showIntro(book) {
  $('#act-title').textContent = book.title + (book.author ? ' 路 ' + book.author : '');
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
    ? `${book.pages || 0} 椤?路 婕敾`
    : `${book.chapters || (book.chapters === 0 ? 0 : '鈥?)} 绔?路 绾?${Math.round((book.chars || 0) / 10000)} 涓囧瓧`;
  list.appendChild(p2);
  openSheet('sheet-actions');
}

async function removeBook(book) {
  if (!confirm(`纭畾鎶娿€?{book.title}銆嬩粠涔︽灦绉婚櫎鍚楋紵\n锛堝彧鏄垹鎺夋湰鍦板壇鏈紝涓嶄細褰卞搷鍏朵粬涔︼級`)) return;
  const u = comicCovers.get(book.id);
  if (u) { URL.revokeObjectURL(u); comicCovers.delete(book.id); }
  await db.deleteBook(book.id);
  state.imported = state.imported.filter((b) => b.id !== book.id);
  saveImportedIndex(state.imported);
  progress.clear(book.id);
  renderShelf();
  toast('宸茬Щ闄?);
}

/* ---------------- 瀵煎叆 ---------------- */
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
      } catch { /* 涓嶆敮鎸佽缂栫爜 */ }
    }
    return new TextDecoder('utf-8').decode(u8);
  }
}

const CHAPTER_RE = /^\s*(?:绗琜0-9锛?锛欍€囬浂涓€浜屼笁鍥涗簲鍏竷鍏節鍗佺櫨鍗冧袱]{1,12}[绔犲洖鑺傚嵎绡囬泦閮╙|Chapter\s+[0-9IVXLCivxlc]+|CHAPTER\s+[0-9IVXLCivxlc]+|[搴忔]瀛恷搴忕珷|寮曞瓙|鍓嶈█|鍚庤|灏惧０|缁堢珷)[^\n]{0,40}$/;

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

  // 娌℃湁鏄庢樉绔犺妭锛氭寜娈佃惤鑱氬悎鎴?~2600 瀛椾竴鑺?  const paras = rawLines.map((s) => s.trim()).filter(Boolean);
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
  return out.length ? out : [{ t: fallbackTitle || '姝ｆ枃', p: [norm.slice(0, 4000)] }];
}

/* ---------------- 瀵煎叆鍓嶇殑鏍煎紡鍡呮帰 ---------------- */
/* 鐩殑锛氳涓嶅嚭鏉ョ殑鏍煎紡鏄庣‘鎶ラ敊锛岀粷涓嶆妸 PDF / MOBI 鐨勪簩杩涘埗闈欓粯瑙ｇ爜鎴愪竴鏈贡鐮佷功銆?   鍡呮帰鍙湅鏂囦欢澶达紙magic bytes锛夛紝鎵╁睍鍚嶅彧浣滃弬鑰冣€斺€旀敼鎵╁睍鍚嶉獥涓嶈繃鍘汇€?*/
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
    // ZIP 绯伙細EPUB / CBZ / 鏅€?zip 閮芥槸瀹?    if (u8[0] === 0x50 && u8[1] === 0x4b) {
      if (ext === 'epub') return 'epub';
      if (asciiAt(u8, 30, 8) === 'mimetype' && asciiAt(u8, 38, 20) === 'application/epub+zip') return 'epub';
      if (/^(cbz|zip)$/.test(ext)) return 'zip';
      return 'zip';
    }
  }
  // Palm Database 瀹瑰櫒锛歁OBI / AZW3 閮藉湪 60 瀛楄妭澶勬斁 BOOKMOBI
  if (asciiAt(u8, 60, 8) === 'BOOKMOBI') {
    const head = asciiAt(u8, 0, Math.min(u8.length, 8192));
    return head.includes('KF8') ? 'azw3' : 'mobi';
  }
  if (asciiAt(u8, 60, 8) === 'TEXtREAd') return 'mobi';
  return 'text';
}

/* 涓嶆敮鎸佺殑鏍煎紡锛氬憡璇夌敤鎴蜂笅涓€姝ユ€庝箞鍔烇紝鑰屼笉鏄姏涓€涓嫳鏂囧紓甯?*/
const UNSUPPORTED = {
  pdf: 'PDF 杩樿涓嶄簡锛氭枃瀛椾功鐢?Calibre 杞垚 EPUB锛屾极鐢昏浆鎴?CBZ 鎴栧浘鐗?,
  mobi: 'Kindle 鐨?.mobi 姝ｆ枃鏄帇缂╂祦锛岀洿璇讳細涔辩爜锛氱敤 ebook-convert 涔?mobi 涔?epub 杞竴涓?,
  azw3: 'Kindle 鐨?.azw3 澶氫负 KF8 鎴栧甫 DRM锛氬缓璁厛鐢?Calibre 杞垚 EPUB',
  rar: '杩欐槸 RAR 鍘嬬缉鐨?.cbr锛屾祻瑙堝櫒瑙ｄ笉寮€锛氳В鍘嬫垚鍥剧墖锛屾垨鐢?Calibre 杞垚 .cbz',
  zip: '杩欐槸涓?ZIP 鍘嬬缉鍖呫€傛极鐢昏纭鎵╁睍鍚嶆槸 .cbz锛汦PUB 璇风‘璁ゆ槸 .epub',
  image: '鍗曞紶鍥剧墖涓嶈兘鎴愪功锛氳涓€娆″閫夋暣鏈殑鍥剧墖锛屾垨鎵撳寘鎴?.cbz',
};
/*---sniff-end---*/

/* ---------------- 婕敾锛氬啓椤?+ 寤轰功 ---------------- */
const MAX_CBZ_BYTES = 480 * 1024 * 1024;
const PAGE_CHUNK = 6;

/* 閫愰〉璇汇€侀€愰〉鍐欙細鍐呭瓨閲屽悓鏃跺彧鏈夊嚑寮犲浘锛屽嚑鐧鹃〉鐨勫寘涔熶笉浼氭妸椤甸潰鎾戠垎 */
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
    if (!blob) { broken++; continue; }         // 鍧忛〉璺宠繃锛屼笉鍥犱竴寮犲浘搴熸帀鏁存湰
    batch.push(blob);
    if (batch.length >= PAGE_CHUNK) {
      await flush();
      toast(`姝ｅ湪瀵煎叆 ${written}/${total} 椤碘€);
    }
  }
  await flush();

  if (!written) throw new Error('涓€椤甸兘娌¤鍑烘潵锛岃繖涓寘鍙兘鍔犲瘑浜嗘垨鍥剧墖鏍煎紡涓嶆敮鎸?);

  const rec = {
    id,
    title,
    type: 'img',
    author: extra.author || '鏈湴鏂囦欢',
    kind: extra.kind || '婕敾',
    intro: (extra.intro || `鏈湴瀵煎叆鐨?{extra.source || '鍥剧墖'}`) + `銆€${written} 椤礰
      + (broken ? `锛?{broken} 椤佃鍙栧け璐ワ級` : ''),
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
    throw new Error('杩欎釜鍖呰秴杩?480MB锛屽厛鍦ㄧ數鑴戜笂鎷嗘垚鍑犲唽鍐嶅');
  }
  const list = listCbzImages(buf);
  const title = file.name.replace(/\.(cbz|zip)$/i, '') || '鏈懡鍚嶆极鐢?;
  return writeComic(title, list.total, (i) => list.read(list.names[i]), { source: 'CBZ' });
}

/* 涓€娆″閫夌殑鏁存湰鏁ｅ浘 = 涓€鏈功 */
async function importImageSet(files) {
  const sorted = [...files].sort((a, b) => naturalSort(a.name, b.name));
  const title = guessComicTitle(sorted[0].name);
  toast(`姝ｅ湪瀵煎叆銆?{title}銆?{sorted.length} 椤碘€);
  await writeComic(title, sorted.length, (i) => sorted[i], { source: '鍥剧墖' });
  renderShelf();
  toast(`宸插鍏ャ€?{title}銆?{sorted.length} 椤礰);
}

/* ---------------- 瀵煎叆 ---------------- */
async function importFiles(files) {
  if (!files || !files.length) return;
  let ok = 0;
  const fails = [];

  // 鍏堝彧鐪嬫瘡涓枃浠剁殑澶?512 瀛楄妭鍋氬垽瀹氾紝鍒负浜嗗垽鏂牸寮忔妸鏁存湰璇昏繘鍐呭瓨
  const heads = await Promise.all(files.map((f) => f.slice(0, 512).arrayBuffer()));
  const kinds = heads.map((h, i) => sniffFormat(h, files[i].name));

  // 澶氶€変竴鍫嗗浘鐗?鈫?鍚堟垚涓€鏈极鐢?  if (files.length > 1 && kinds.every((k) => k === 'image')) {
    try {
      await importImageSet(files);
    } catch (e) {
      console.error('瀵煎叆鍥剧墖澶辫触', e);
      toast(e.message || '瀵煎叆澶辫触');
    }
    return;
  }

  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi];
    try {
      const fmt = kinds[fi];

      if (fmt === 'zip') {
        const buf = await file.arrayBuffer();
        await importCbz(file, buf);
        ok++;
        continue;
      }

      if (fmt !== 'epub' && fmt !== 'text') {
        throw new Error(UNSUPPORTED[fmt] || '璁や笉鍑鸿繖涓枃浠舵牸寮?);
      }

      const buf = await file.arrayBuffer();
      let book;

      if (fmt === 'epub') {
        const parsed = await parseEpub(buf);
        const title = parsed.title && parsed.title !== '鏈懡鍚?
          ? parsed.title : file.name.replace(/\.epub$/i, '');
        book = {
          title,
          author: parsed.author || '',
          kind: '瀵煎叆',
          intro: '鏈湴瀵煎叆鐨?EPUB',
          chapters: parsed.chapters,
        };
      } else {
        const text = decodeText(buf);
        const base = file.name.replace(/\.(txt|md|text)$/i, '');
        const chapters = splitTxt(text, base);
        const firstLine = text.replace(/\r\n?/g, '\n').split('\n').map((s) => s.trim()).find(Boolean) || '';
        const looksTitle = firstLine && firstLine.length <= 24 && !/[銆傦紝锛侊紵锛氾紱]/.test(firstLine) && chapters.length > 1 && !CHAPTER_RE.test(firstLine);
        book = {
          title: looksTitle ? firstLine : base,
          author: '',
          kind: '瀵煎叆',
          intro: '鏈湴瀵煎叆鐨?TXT',
          chapters,
        };
      }

      const now = Date.now();
      const id = 'u_' + now.toString(36) + Math.random().toString(36).slice(2, 6);
      const chars = book.chapters.reduce((a, c) => a + c.p.join('').length, 0);
      const rec = {
        id,
        title: book.title || '鏈懡鍚?,
        author: book.author || '鏈湴鏂囦欢',
        kind: book.kind || '瀵煎叆',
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
      console.error('瀵煎叆澶辫触', file.name, e);
      fails.push(`${file.name}锛?{e.message || '瑙ｆ瀽澶辫触'}`);
    }
  }

  renderShelf();
  if (ok && !fails.length) toast(`宸插鍏?${ok} 鏈琡);
  else if (ok) toast(`瀵煎叆 ${ok} 鏈紝${fails.length} 涓け璐);
  else toast(fails[0] || '瀵煎叆澶辫触');
}

/* ---------------- 缃戦〉鏂囩珷 / 绮樿创姝ｆ枃 ---------------- */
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
    title: title || '鏈懡鍚?,
    author: extra.author || '缃戦〉',
    kind: extra.kind || '缃戦〉',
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
  if (!url) { setHint('杩欎釜閾炬帴鐪嬩笉澶锛屾鏌ヤ竴涓嬶紵', 'err'); return; }

  const dup = state.imported.find((b) => b.sourceUrl === url);
  if (dup) {
    closeSheets();
    toast('杩欑瘒宸茬粡鍦ㄤ功鏋堕噷浜?);
    openBook(dup);
    return;
  }

  const btn = $('#web-go');
  btn.disabled = true;
  btn.textContent = '鎶撳彇涓€?;
  setHint('姝ｅ湪涓嬭浇骞舵彁鍙栨鏂団€?, 'busy');

  try {
    const res = await fetch('api/article?url=' + encodeURIComponent(url));
    let data = null;
    try { data = await res.json(); } catch { /* 闈欐€佹墭绠℃椂浼氳繑鍥?404 椤甸潰 */ }

    if (!res.ok || !data || data.error) {
      if (!data) {
        setHint('杩欏彴鏈嶅姟鍣ㄦ病鏈夋姄鍙栧姛鑳斤紙濡傛灉鏄潤鎬佹墭绠″氨鏄繖鏍凤級銆傚彲浠ユ敼鐢ㄣ€岀矘璐存鏂囥€嶃€?, 'err');
      } else {
        setHint(data.error || '鎶撳彇澶辫触锛屾崲銆岀矘璐存鏂囥€嶈瘯璇?, 'err');
      }
      return;
    }
    if (!data.paragraphs || !data.paragraphs.length) {
      setHint('娌℃娊鍒版鏂囷紝鍙兘瑕佺櫥褰曟垨鏄潬 JS 娓叉煋鐨勯〉闈€傚彲浠ユ敼鐢ㄣ€岀矘璐存鏂囥€嶃€?, 'err');
      return;
    }

    const chapters = [{ t: data.title || '姝ｆ枃', p: data.paragraphs }];
    const site = data.site || '';
    const rec = metaFor(data.title, chapters, {
      author: data.author || site || '缃戦〉',
      kind: '缃戦〉',
      intro: `鏉ヨ嚜 ${site}${data.author ? ' 路 ' + data.author : ''}銆€${new Date().toLocaleDateString('zh-CN')}`,
      sourceUrl: data.url || url,
    });
    await saveRecord(rec, chapters);
    closeSheets();
    toast(`宸蹭繚瀛?${rec.chars > 0 ? '绾?' + Math.round(rec.chars / 1000) + ' 鍗冨瓧' : ''}`.trim());
    openBook(rec);
  } catch (e) {
    console.error(e);
    setHint('杩炰笉涓婃姄鍙栨湇鍔★細' + (e.message || '缃戠粶寮傚父'), 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '鎶撳彇骞朵繚瀛?;
  }
}

async function addFromPaste(title, text) {
  const body = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (body.length < 20) { toast('姝ｆ枃澶煭浜?); return; }

  const paras = body.split('\n').map((s) => s.trim()).filter(Boolean);
  const firstLine = paras[0] || '';
  const guessTitle = (title || '').trim()
    || (firstLine.length <= 30 && !/[銆傦紒锛燂紱]/.test(firstLine) ? firstLine : '')
    || '鎽樺綍 ' + new Date().toLocaleDateString('zh-CN');
  const chapters = [{ t: guessTitle, p: paras }];

  const rec = metaFor(guessTitle, chapters, {
    author: '绮樿创',
    kind: '鎽樺綍',
    intro: '鎵嬪姩绮樿创淇濆瓨銆€' + new Date().toLocaleDateString('zh-CN'),
  });
  await saveRecord(rec, chapters);
  closeSheets();
  $('#paste-title').value = '';
  $('#paste-text').value = '';
  toast('宸蹭繚瀛?);
  openBook(rec);
}

/* ---------------- 鍚姩 ---------------- */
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

/* 璋冭瘯閽╁瓙锛氭墜鏈轰笂鍑洪棶棰樻椂锛岃兘鍦ㄦ帶鍒跺彴鐩存帴鐪嬪唴閮ㄧ姸鎬侊紝涓嶇敤鐚?*/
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

  /* 椤舵爮 / 搴曟爮缁熶竴鍒嗗彂锛氭枃鏈拰婕敾涓や釜闃呰鍣ㄥ叡鐢ㄥ悓涓€濂楀澹筹紝
     璋佸湪鎵撳紑鐘舵€佸氨鎶婃寜閽氦缁欒皝锛岄伩鍏嶄袱杈规姠鍚屼竴鎵逛簨浠?*/
  const dispatch = (fn) => () => { if (activeView) fn(activeView); };
  $('#rd-back').addEventListener('click', dispatch((v) => v.close()));
  $('#rd-toc').addEventListener('click', dispatch((v) => v.showToc()));
  $('#rd-aa').addEventListener('click', dispatch((v) => v.showSettings()));
  $('#rd-marks').addEventListener('click', dispatch((v) => v.showMarks()));
  $('#rd-mark').addEventListener('click', dispatch((v) => v.toggleMark()));

  document.addEventListener('keydown', (e) => {
    if (!activeView || !$('#reader').classList.contains('open')) return;
    const sheetOpen = document.querySelector('.sheet.on');
    if (e.key === 'Escape') {
      if (sheetOpen) closeSheets();
      else activeView.close();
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

  // 锛?鈫?娣诲姞闈㈡澘
  $('#btn-import').addEventListener('click', () => openSheet('sheet-add'));
  $('#add-file').addEventListener('click', () => $('#file-input').click());
  $('#add-web').addEventListener('click', async () => {
    openSheet('sheet-web');
    setHint('鎶婃枃绔犻摼鎺ョ矘杩涙潵锛屾鏂囦細鎶撲笅鏉ュ瓨杩涗功鏋讹紝涔嬪悗绂荤嚎涔熻兘璇汇€?);
    const input = $('#web-url');
    input.value = '';
    try {
      const txt = await navigator.clipboard.readText();
      if (txt && /^https?:\/\/\S+$/i.test(txt.trim()) && txt.trim().length < 500) input.value = txt.trim();
    } catch { /* 娌℃潈闄愬氨绠椾簡 */ }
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
      toast(`姝ｅ湪瑙ｆ瀽 ${files.length} 涓枃浠垛€);
      await importFiles(files);
    }
  });
  $('#btn-shelf-settings').addEventListener('click', () => {
    reader._syncSettingsUi();
    openSheet('sheet-settings');
  });

  /* 妫€鏌ユ洿鏂帮細鎶?Service Worker 鍜岀紦瀛樺叏娓呮帀鍐嶉噸杞姐€?     鎵嬫満涓?鏀逛簡浠ｇ爜鍗存病鐢熸晥"鍩烘湰閮芥槸缂撳瓨锛岀粰鐢ㄦ埛涓€涓嚜宸辨晳鐨勬寜閽€?*/
  const upd = $('#force-update');
  if (upd) {
    upd.textContent = '妫€鏌ユ洿鏂?路 ' + BUILD;
    upd.addEventListener('click', async () => {
      upd.textContent = '姝ｅ湪娓呯悊鈥?;
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
        }
        if (window.caches) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k).catch(() => {})));
        }
      } catch { /* 娓呬笉骞插噣涔熺户缁埛鏂?*/ }
      location.replace(location.pathname + '?v=' + Date.now());
    });
  }

  // 璁剧疆闈㈡澘澶嶇敤浜庝功鏋讹細鏀瑰彉鍚庡悓姝ュ埌闃呰鍣?  const s0 = settingsStore.load();
  reader.applySettings(s0, false);

  const [builtin] = await Promise.all([loadBuiltinIndex()]);
  state.library = builtin;
  state.imported = loadImportedIndex();
  renderShelf();

  // 鏀寔 ?add=<閾炬帴> 鐩存帴鏀朵竴绡囷細booklib/?add=https%3A%2F%2F...
  const qs = new URLSearchParams(location.search);
  const auto = qs.get('add') || qs.get('url');
  if (auto) {
    history.replaceState(null, '', location.pathname);
    setTimeout(() => addFromUrl(auto), 150);
  }

  // 鍚庡彴棰勭儹锛氭妸鍐呯疆涔︿篃瀛樹竴浠藉埌 IDB锛岀绾垮彲鐢?  warmCache(builtin);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW 娉ㄥ唽澶辫触', e));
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
  span.innerHTML = '鐐?<b>鍒嗕韩</b> 鈫?<b>娣诲姞鍒颁富灞忓箷</b><br>灏辫兘鍏ㄥ睆褰?App 鐢紝杩樿兘绂荤嚎璇?;
  const btn = document.createElement('button');
  btn.textContent = '鐭ラ亾浜?;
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
  // 鍚姩鏃跺厛鍒姠甯﹀锛氬欢鍚?12 绉掑啀棰勭儹锛岀敤鎴峰凡缁忓湪璇讳簡灏卞交搴曟斁寮?  await new Promise((r) => setTimeout(r, 12000));
  for (const b of books) {
    if (activeView || loadingBook) return;
    // 鍙鐑煭涔︼紙璇楅泦/缁忓吀锛夛紝闀跨瘒灏忚绗竴娆℃墦寮€鏃跺啀鍔犺浇
    if ((b.chars || 0) > 300000) continue;
    if (await db.getBook(b.id).catch(() => null)) continue;   // 宸茬粡鏈夋湰鍦板壇鏈?    try {
      const book = await fetchJsonStream('data/books/' + b.id + '.json', null);
      await db.putBook(book).catch(() => {});
    } catch { /* 绂荤嚎鎴栬秴鏃跺氨璺宠繃 */ }
    await new Promise((r) => setTimeout(r, 900));
  }
}

boot();
