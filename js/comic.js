/* 漫画阅读器：一屏一页，按需从 IndexedDB 取图，读完即释放 */

import { progress, getPage } from './store.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export class ComicReader {
  constructor({ onExit, toast, openSheet, closeSheets }) {
    this.isComic = true;
    this.onExit = onExit;
    this.toast = toast;
    this.openSheet = openSheet;
    this.closeSheets = closeSheets;

    this.el = $('#reader');
    this.img = $('#rd-comic-img');
    this.stage = $('#rd-comic');
    this.loading = $('#rd-loading');
    this.mini = $('#rd-mini');
    this.bar = $('#rd-bar');
    this.titleEl = $('#rd-title');

    this.book = null;
    this.index = 0;
    this.count = 0;
    this.chrome = false;
    this._url = null;
    this._pre = null;          // 预取下一页 { i, url }
    this._saveTimer = null;
    this._token = 0;           // 防止慢速读盘把已翻过去的页贴回来

    this._bind();
  }

  _bind() {
    for (const id of ['#hit-l', '#hit-c', '#hit-r']) {
      const hit = $(id);
      hit.addEventListener('pointerdown', (e) => this._down(e));
      hit.addEventListener('pointerup', (e) => this._up(e));
      hit.addEventListener('pointercancel', () => this._cancel());
      hit.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    $('#jump-go').addEventListener('click', () => {
      const n = parseInt($('#jump-num').value, 10);
      this.closeSheets();
      if (!Number.isFinite(n)) return;
      this.go(Math.min(this.count, Math.max(1, n)) - 1);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.saveNow();
    });
    window.addEventListener('resize', () => this._updateMini());
  }

  /* ---------------- 打开 / 关闭 ---------------- */
  async open(book) {
    this.book = book;
    this.count = book.pages || 0;
    this.chrome = false;
    this.el.classList.add('open', 'comic');
    this.el.classList.remove('chrome');
    this.titleEl.textContent = book.title;
    this.img.removeAttribute('src');
    this._release();

    if (!this.count) {
      this.toast('这本书没有页面数据');
      this.close();
      return;
    }

    const saved = progress.get(book.id);
    let start = 0;
    if (saved) {
      if (typeof saved.page === 'number') start = saved.page;
      else if (typeof saved.ratio === 'number') start = Math.round(saved.ratio * (this.count - 1));
    }
    start = Math.min(this.count - 1, Math.max(0, start));

    this.loading.classList.remove('gone');
    await this.go(start, { silent: true });
    this.loading.classList.add('gone');
  }

  close() {
    this.saveNow();
    this.el.classList.remove('open', 'comic');
    this.el.classList.remove('chrome');
    this.chrome = false;
    this.closeSheets();
    this._release();
    const book = this.book;
    this.book = null;
    setTimeout(() => { if (this.onExit) this.onExit(book); }, 220);
  }

  /* ---------------- 取图 ---------------- */
  async _blobUrl(i) {
    const rec = await getPage(this.book.id, i);
    if (!rec || !rec.b) throw new Error('第 ' + (i + 1) + ' 页数据丢失');
    return URL.createObjectURL(rec.b);
  }

  _release() {
    if (this._url) { URL.revokeObjectURL(this._url); this._url = null; }
    if (this._pre) { URL.revokeObjectURL(this._pre.url); this._pre = null; }
  }

  async go(i, { silent = false } = {}) {
    if (!this.book || !this.count) return;
    if (i < 0 || i >= this.count) return;

    const token = ++this._token;
    this.index = i;

    let url = null;
    if (this._pre && this._pre.i === i) {
      url = this._pre.url;
      this._pre = null;
    }

    try {
      if (!url) url = await this._blobUrl(i);
    } catch (e) {
      this.toast(e.message || '这一页读不出来');
      return;
    }
    // 期间用户可能已经翻走了，晚到的图不能覆盖当前页
    if (token !== this._token) { URL.revokeObjectURL(url); return; }

    const old = this._url;
    this._url = url;
    this.img.src = url;
    if (old && old !== url) setTimeout(() => URL.revokeObjectURL(old), 600);

    this._updateMini();
    this._scheduleSave();
    if (!silent) this.setChrome(false);
    this._prefetch(i + 1);
  }

  async _prefetch(i) {
    if (!this.book || i >= this.count || i < 0) return;
    if (this._pre && this._pre.i === i) return;
    try {
      const url = await this._blobUrl(i);
      if (this._pre) URL.revokeObjectURL(this._pre.url);
      this._pre = { i, url };
    } catch { /* 预取失败不影响当前页 */ }
  }

  /* ---------------- 翻页 ---------------- */
  next() {
    if (!this.book) return;
    if (this.index >= this.count - 1) { this.toast('已经是最后一页了'); return; }
    this.go(this.index + 1);
  }

  prev() {
    if (!this.book) return;
    if (this.index <= 0) { this.toast('已经是第一页了'); return; }
    this.go(this.index - 1);
  }

  _ratio() {
    return this.count <= 1 ? 0 : this.index / (this.count - 1);
  }

  _updateMini() {
    if (!this.book) return;
    const pct = Math.round(this._ratio() * 100);
    this.mini.textContent = `${this.index + 1} / ${this.count}　·　${pct}%`;
    this.bar.style.width = (pct || 1) + '%';
  }

  _scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.saveNow(), 500);
  }

  saveNow() {
    if (!this.book) return;
    clearTimeout(this._saveTimer);
    this._saveTimer = null;
    progress.set(this.book.id, {
      ci: 0,
      page: this.index,
      ratio: this._ratio(),
      pct: Math.round(this._ratio() * 100),
    });
  }

  setChrome(on) {
    this.chrome = on;
    this.el.classList.toggle('chrome', on);
  }

  /* ---------------- 手势 ---------------- */
  _down(e) {
    if (!this.book) return;
    this.drag = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false, dx: 0 };
    try { e.target.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }

  _up(e) {
    const d = this.drag;
    this.drag = null;
    if (!d || !this.book) return;

    const dx = (e.clientX || d.x) - d.x;
    const dy = (e.clientY || d.y) - d.y;
    const dt = Date.now() - d.t;

    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) this.next(); else this.prev();
      return;
    }
    if (Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx)) return;  // 竖滑不管
    if (dt > 700) return;                                          // 长按不算点

    const rect = this.el.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    if (x < 0.28) this.prev();
    else if (x > 0.72) this.next();
    else this.setChrome(!this.chrome);
  }

  _cancel() {
    this.drag = null;
  }

  /* ---------------- 面板（与文本阅读器同一个外壳） ---------------- */
  showToc() {
    if (!this.book) return;
    const input = $('#jump-num');
    input.max = String(this.count);
    input.value = String(this.index + 1);
    $('#jump-total').textContent = `共 ${this.count} 页`;
    this.openSheet('sheet-jump');
    setTimeout(() => { try { input.select(); } catch { /* ignore */ } }, 260);
  }

  showSettings() {
    this.toast('漫画没有排版设置，左右滑动翻页');
  }

  showMarks() {
    this.toast('漫画暂不支持书签');
  }

  toggleMark() {
    this.toast('漫画暂不支持书签');
  }
}
