/* CBZ / ZIP 漫画包读取：复用 epub.js 里的 ZIP 实现，只取图片条目 */

import { Zip } from './epub.js';

const IMG_RE = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;

const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
};

function mimeOf(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return MIME[ext] || 'application/octet-stream';
}

/* 自然排序：001.jpg < 002.jpg < 010.jpg，而不是字典序的 001 < 01 < 010 */
export function naturalSort(a, b) {
  return String(a).localeCompare(String(b), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
}

function isJunk(name) {
  if (/^__MACOSX\//i.test(name)) return true;
  if (/(^|\/)\._/.test(name)) return true;            // macOS 资源分叉
  if (/(^|\/)(Thumbs\.db|desktop\.ini|ComicInfo\.xml)$/i.test(name)) return true;
  return false;
}

/* 从「海贼王 第001话.jpg」这种文件名里猜书名：去掉扩展名和尾部的页码 */
export function guessComicTitle(name) {
  let s = String(name || '').replace(/\.[^.]+$/, '');
  s = s.replace(/[\s_\-·.]*(?:第|vol\.?|v|no\.?)?\s*\d+[\s_\-·.]*(?:话|回|集|卷|页|章)?[\s_\-·.]*$/i, '');
  s = s.replace(/[\s_\-·.]+$/, '').trim();
  return s || '未命名漫画';
}

/**
 * 只读目录，不读内容——这样几百页的包不用一次性把图片全解出来。
 * 返回的 read(name) 才真正解压，读一张丢一张，内存峰值只有一张图。
 */
export function listCbzImages(buf) {
  let zip;
  try {
    zip = new Zip(buf);
  } catch {
    throw new Error('不是有效的 ZIP / CBZ：文件头对不上，或者包已损坏');
  }

  const names = zip.names().filter((n) => IMG_RE.test(n) && !isJunk(n));
  if (!names.length) throw new Error('压缩包里没有找到图片（支持 jpg / png / webp / gif）');
  names.sort(naturalSort);

  return {
    total: names.length,
    names,
    read: async (name) => {
      const bytes = await zip.read(name);
      if (!bytes || !bytes.length) return null;
      return new Blob([bytes], { type: mimeOf(name) });
    },
  };
}
