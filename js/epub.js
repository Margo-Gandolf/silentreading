/* EPUB 解析：手写 ZIP 读取 + deflate 解压，不依赖任何外部库 */

import { inflateRawJS } from './inflate.js';

const SIG_EOCD = 0x06054b50;
const SIG_CD = 0x02014b50;
const SIG_LH = 0x04034b50;

function findEOCD(dv) {
  const max = Math.min(dv.byteLength, 65557);
  for (let i = dv.byteLength - 22; i >= dv.byteLength - max && i >= 0; i--) {
    if (dv.getUint32(i, true) === SIG_EOCD) return i;
  }
  return -1;
}

/* 优先用系统自带的解压（快）；没有或者解不开时，用自带的纯 JS 实现兜底。
   Safari 16.4 之前没有 DecompressionStream('deflate-raw')，
   不兜底的话老 iPhone 上 EPUB / CBZ 一个都导不进来。 */
async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch { /* 落到下面的纯 JS 实现 */ }
  }
  return inflateRawJS(bytes);
}

export class Zip {
  constructor(buf) {
    this.u8 = new Uint8Array(buf);
    this.dv = new DataView(buf);
    const eocd = findEOCD(this.dv);
    if (eocd < 0) throw new Error('不是有效的 EPUB（ZIP 结构缺失）');
    const count = this.dv.getUint16(eocd + 10, true);
    let off = this.dv.getUint32(eocd + 16, true);
    this.entries = new Map();
    for (let i = 0; i < count; i++) {
      if (this.dv.getUint32(off, true) !== SIG_CD) break;
      const method = this.dv.getUint16(off + 10, true);
      const csize = this.dv.getUint32(off + 20, true);
      const nameLen = this.dv.getUint16(off + 28, true);
      const extraLen = this.dv.getUint16(off + 30, true);
      const cmtLen = this.dv.getUint16(off + 32, true);
      const lho = this.dv.getUint32(off + 42, true);
      const name = new TextDecoder('utf-8').decode(this.u8.subarray(off + 46, off + 46 + nameLen));
      this.entries.set(name, { method, csize, lho });
      off += 46 + nameLen + extraLen + cmtLen;
    }
  }

  has(name) { return this.entries.has(name); }

  names() { return [...this.entries.keys()]; }

  async read(name) {
    const e = this.entries.get(name);
    if (!e) return null;
    const dv = this.dv;
    if (dv.getUint32(e.lho, true) !== SIG_LH) return null;
    const nl = dv.getUint16(e.lho + 26, true);
    const el = dv.getUint16(e.lho + 28, true);
    const start = e.lho + 30 + nl + el;
    const raw = this.u8.subarray(start, start + e.csize);
    if (e.method === 0) return raw;
    if (e.method === 8) return inflateRaw(raw);
    throw new Error('不支持的压缩方式：' + e.method);
  }

  async text(name) {
    const bytes = await this.read(name);
    if (!bytes) return null;
    let enc = 'utf-8';
    const head = new TextDecoder('utf-8').decode(bytes.subarray(0, 200));
    const m = /encoding\s*=\s*["']([\w-]+)["']/i.exec(head);
    if (m) enc = m[1];
    try { return new TextDecoder(enc).decode(bytes); }
    catch { return new TextDecoder('utf-8').decode(bytes); }
  }
}

const BLOCK = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'UL', 'OL', 'BLOCKQUOTE',
  'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ASIDE', 'NAV', 'MAIN', 'FIGURE',
  'FIGCAPTION', 'TABLE', 'TR', 'TD', 'TH', 'PRE', 'DL', 'DT', 'DD', 'HR', 'BODY', 'HTML',
]);
const SKIP = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'SVG', 'NOSCRIPT']);

function tidyText(s) {
  return s
    .replace(/\s+/g, ' ')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function blocksFromDoc(doc) {
  const out = [];
  const root = doc.body || doc.documentElement;
  if (!root) return out;
  let buf = [];

  const flush = () => {
    const t = tidyText(buf.join(''));
    buf = [];
    if (t) out.push(t);
  };

  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { buf.push(child.nodeValue); continue; }
      if (child.nodeType !== 1) continue;
      const tag = (child.tagName || '').toUpperCase();
      if (SKIP.has(tag)) continue;
      if (tag === 'BR') { flush(); continue; }
      const isBlock = BLOCK.has(tag);
      if (isBlock) flush();
      walk(child);
      if (isBlock) flush();
    }
  };
  walk(root);
  flush();
  return out;
}

function headingLevel(doc) {
  // 收集所有标题元素文本，用于篇章切分
  const set = new Set();
  doc.querySelectorAll('h1,h2,h3').forEach((el) => {
    const t = tidyText(el.textContent || '');
    if (t && t.length <= 60) set.add(t);
  });
  return set;
}

const XHTML = 'application/xhtml+xml';

function parseXml(str) {
  let doc = null;
  try { doc = new DOMParser().parseFromString(str, XHTML); } catch { /* ignore */ }
  if (!doc || doc.getElementsByTagName('parsererror').length) {
    doc = new DOMParser().parseFromString(str, 'text/html');
  }
  return doc;
}

function dirname(p) {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i + 1);
}

function resolve(base, href) {
  href = decodeURIComponent(href);
  if (!base) return href;
  const parts = (base + href).split('/');
  const st = [];
  for (const p of parts) {
    if (p === '..') st.pop();
    else if (p !== '.' && p !== '') st.push(p);
  }
  return st.join('/');
}

export async function parseEpub(arrayBuffer) {
  const zip = new Zip(arrayBuffer);

  let opfPath = null;
  const containerTxt = await zip.text('META-INF/container.xml');
  if (containerTxt) {
    const cdoc = parseXml(containerTxt);
    const rf = cdoc.querySelector('rootfile');
    if (rf) opfPath = rf.getAttribute('full-path');
  }
  if (!opfPath) {
    const guess = zip.names().find((n) => n.toLowerCase().endsWith('.opf'));
    if (!guess) throw new Error('EPUB 结构异常：找不到 .opf');
    opfPath = guess;
  }

  const opfTxt = await zip.text(opfPath);
  if (!opfTxt) throw new Error('EPUB 结构异常：无法读取 ' + opfPath);
  const opf = parseXml(opfTxt);
  const base = dirname(opfPath);

  const pick = (sel) => {
    const el = opf.querySelector(sel);
    return el ? tidyText(el.textContent || '') : '';
  };
  const title = pick('metadata > dc\\:title') || pick('dc\\:title') || pick('title') || '';
  const author = pick('metadata > dc\\:creator') || pick('dc\\:creator') || pick('creator') || '';

  const manifest = new Map();
  opf.querySelectorAll('manifest > item').forEach((it) => {
    manifest.set(it.getAttribute('id'), {
      href: resolve(base, it.getAttribute('href') || ''),
      type: it.getAttribute('media-type') || '',
    });
  });

  const order = [];
  opf.querySelectorAll('spine > itemref').forEach((ir) => {
    const id = ir.getAttribute('idref');
    const it = manifest.get(id);
    if (it) order.push(it);
  });

  const chapters = [];
  const seen = new Set();

  for (const item of order) {
    if (!/x?html/i.test(item.type) && !/\.x?html?$/i.test(item.href)) continue;
    if (seen.has(item.href)) continue;
    seen.add(item.href);
    const txt = await zip.text(item.href);
    if (!txt) continue;
    const doc = parseXml(txt);
    const blocks = blocksFromDoc(doc);
    if (!blocks.length) continue;
    const heads = headingLevel(doc);

    let cur = null;
    for (const b of blocks) {
      const isHead = heads.has(b);
      if (isHead || !cur) {
        if (cur && cur.p.length) chapters.push(cur);
        cur = { t: isHead ? b : '正文', p: [] };
      } else {
        cur.p.push(b);
      }
    }
    if (cur && cur.p.length) chapters.push(cur);
  }

  // 去掉空章 / 合并极短章
  const merged = [];
  for (const c of chapters) {
    const len = c.p.join('').length;
    if (merged.length && len < 40) {
      merged[merged.length - 1].p.push(...c.p);
    } else if (len > 0) {
      merged.push(c);
    }
  }

  if (!merged.length) {
    /* 抽不到文字的情况很常见：图片版 EPUB（扫描书 / 漫画 / 画册）每一"章"就是一页图，
       没有文字可抽。这不是坏文件，应该按图片书导入，而不是报错。 */
    const IMG_RE = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
    const names = zip.names()
      .filter((n) => IMG_RE.test(n) && !/^__MACOSX\//i.test(n) && !/(^|\/)\._/.test(n));
    names.sort((a, b) => String(a).localeCompare(String(b), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }));

    if (names.length >= 3) {
      const MIME = {
        jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
        webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
      };
      return {
        title: title || '未命名',
        author,
        chapters: [],
        images: {
          total: names.length,
          names,
          read: async (name) => {
            const bytes = await zip.read(name);
            if (!bytes || !bytes.length) return null;
            const ext = (name.split('.').pop() || '').toLowerCase();
            return new Blob([bytes], { type: MIME[ext] || 'application/octet-stream' });
          },
        },
      };
    }

    if (zip.has('META-INF/encryption.xml')) {
      throw new Error('这本 EPUB 带加密（DRM），浏览器里解不开，请用 Calibre 去 DRM 后再导');
    }
    throw new Error(`EPUB 里没有正文也没有图片（0 章，图片 ${names.length} 张），这个文件可能不完整`);
  }

  return { title: title || '未命名', author, chapters: merged };
}
