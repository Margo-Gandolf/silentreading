/* 阅读器：多栏分页 + 手势翻页 + 章节/书签/设置 */
import { settings as settingsStore, progress, marks } from './store.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const GAP = 44;

const FONTS = {
  system: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif',
  song: '"Songti SC", "STSong", "SimSun", "Noto Serif SC", serif',
  kai: '"Kaiti SC", "STKaiti", "KaiTi", "Noto Serif SC", serif',
};

export class Reader {
  constructor({ onExit, toast, openSheet, closeSheets }) {
    this.onExit = onExit;
    this.toast = toast;
    this.openSheet = openSheet;
    this.closeSheets = closeSheets;

    this.el = $('#reader');
    this.viewport = $('#rd-viewport');
    this.frame = $('.rd-frame');
    this.flow = $('#rd-flow');
    this.loading = $('#rd-loading');
    this.mini = $('#rd-mini');
    this.bar = $('#rd-bar');
    this.titleEl = $('#rd-title');

    this.book = null;
    this.ci = 0;
    this.page = 0;
    this.pages = 1;
    this.settings = settingsStore.load();
    this.chrome = false;
    this._saveTimer = null;
    this._saveLock = false;
    this._renderToken = 0;

    this._bind();
    this.applySettings(this.settings, false);
  }

  /* ---------------- 绑定 ---------------- */
  _bind() {
    const el = this.el;

    // 手势
    for (const id of ['#hit-l', '#hit-c', '#hit-r']) {
      const hit = $(id);
      hit.addEventListener('pointerdown', (e) => this._down(e));
      hit.addEventListener('pointermove', (e) => this._move(e));
      hit.addEventListener('pointerup', (e) => this._up(e));
      hit.addEventListener('pointercancel', () => this._cancel());
      hit.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    // 顶栏/底栏按钮与键盘由 app.js 统一分发（文本 / 漫画两种阅读器共用一套外壳）
    for (const id of ['#rd-back', '#rd-toc', '#rd-aa', '#rd-marks', '#rd-mark']) {
      $(id).addEventListener('contextmenu', (e) => e.preventDefault());
    }

    window.addEventListener('resize', () => this._relayoutSoon());
    window.addEventListener('orientationchange', () => this._relayoutSoon());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.saveNow();
    });

    // 设置面板
    $$('#themes button').forEach((b) =>
      b.addEventListener('click', () => this.applySettings({ ...this.settings, theme: b.dataset.v })));
    $$('#fonts button').forEach((b) =>
      b.addEventListener('click', () => this.applySettings({ ...this.settings, font: b.dataset.v })));
    $$('#lh button').forEach((b) =>
      b.addEventListener('click', () => this.applySettings({ ...this.settings, lh: Number(b.dataset.v) })));
    $$('#anim button').forEach((b) =>
      b.addEventListener('click', () => this.applySettings({ ...this.settings, anim: b.dataset.v === 'slide' })));
    $$('#fs button').forEach((b) =>
      b.addEventListener('click', () => {
        const next = Math.min(28, Math.max(14, this.settings.fs + Number(b.dataset.d)));
        this.applySettings({ ...this.settings, fs: next });
      }));
  }

  /* ---------------- 打开 / 关闭 ---------------- */
  async open(book) {
    this.book = book;
    this._prepare();
    this.loading.classList.remove('gone');
    this.mini.textContent = '';
    this.el.classList.add('open');
    this.setChrome(false);

    const saved = progress.get(book.id);
    this.ci = Math.min(saved ? saved.ci : 0, book.chapters.length - 1);
    const ratio = saved ? Math.min(Math.max(saved.ratio || 0, 0), 1) : 0;

    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await this._renderChapter(this.ci);
    this._layout();
    this.page = Math.min(this.pages - 1, Math.round(ratio * (this.pages - 1)));
    this._applyPage(false);

    this.loading.classList.add('gone');
    this.titleEl.textContent = book.title;
    this._updateMini();
    this._refreshMarkBtn();
  }

  close() {
    this.saveNow(true);
    this.el.classList.remove('open');
    this.setChrome(false);
    this.closeSheets();
    setTimeout(() => {
      this.flow.replaceChildren();
      if (this.onExit) this.onExit(this.book);
    }, 220);
  }

  /* ---------------- 内部 ---------------- */
  _prepare() {
    const b = this.book;
    // 分册书的章节只有长度（len），没有正文；按需加载的章节 p 是 undefined
    const lens = b.chapters.map((c) => {
      if (typeof c.len === 'number') return c.len;
      const body = Array.isArray(c.p) ? c.p.join('').length : 0;
      return body + (c.t || '').length;
    });
    const pre = [0];
    for (let i = 0; i < lens.length; i++) pre.push(pre[i] + lens[i]);
    this.lens = lens;
    this.pre = pre;
    this.total = pre[pre.length - 1] || 1;
    this._saveTimer = null;
  }

  async _renderChapter(ci) {
    const ch = this.book.chapters[ci];
    const token = ++this._renderToken;

    // 正文还没到手：按需取一次（分册书就是在这里加载的）
    if (!Array.isArray(ch.p) && typeof this.book.loadChapter === 'function') {
      let full = null;
      try {
        full = await this.book.loadChapter(ci);
      } catch (e) {
        this.toast('第 ' + (ci + 1) + ' 章加载失败');
      }
      if (token !== this._renderToken) return;   // 期间用户又翻走了
      ch.p = (full && full.p) || [];
      if (full && full.t && !ch.t) ch.t = full.t;
    }
    const paras = Array.isArray(ch.p) ? ch.p : [];

    const wrap = document.createElement('div');
    wrap.className = 'rd-chapter' + (this.book.kind === '诗集' ? ' verse' : '');

    const h = document.createElement('h2');
    h.textContent = ch.t;
    wrap.appendChild(h);

    for (const p of paras) {
      const el = document.createElement('p');
      el.textContent = p;
      wrap.appendChild(el);
    }
    if (ci === this.book.chapters.length - 1) {
      const c = document.createElement('p');
      c.className = 'colophon';
      c.textContent = '— 全书完 —';
      wrap.appendChild(c);
    }
    this.flow.replaceChildren(wrap);
    this.flow.style.transform = 'translateX(0)';
  }

  _layout() {
    const w = this.frame.clientWidth;
    const h = this.frame.clientHeight;
    if (w < 40 || h < 40) { this.pages = 1; this.step = w + GAP; return; }
    const gap = w > 520 ? 56 : GAP;
    this.step = w + gap;
    this.flow.style.columnWidth = w + 'px';
    this.flow.style.columnGap = gap + 'px';
    this.flow.style.height = h + 'px';

    // 先清掉上次的居中留白，否则量出来的列数会偏多
    const chapterEl = this.flow.firstElementChild;
    if (chapterEl) chapterEl.style.paddingTop = '';

    // 用最后一个段落的位置推算总列宽
    const flowRect = this.flow.getBoundingClientRect();
    const chapter = this.flow.firstElementChild;
    const last = chapter ? chapter.lastElementChild : null;
    let totalW = Math.max(this.flow.scrollWidth || 0, w);
    if (last) {
      const r = last.getBoundingClientRect();
      const overflow = r.right - flowRect.right;
      if (overflow > 0) totalW = Math.max(totalW, w + overflow);
    }
    this.pages = Math.max(1, Math.ceil((totalW - 1) / this.step));
    this._centerVerse(h);
  }

  /* 单页诗：垂直居中，避免整页只有四句诗悬在顶上 */
  _centerVerse(frameH) {
    const ch = this.flow.firstElementChild;
    if (!ch) return;
    if (this.book.kind !== '诗集' || this.pages !== 1) return;
    const h = ch.getBoundingClientRect().height;
    if (!h || h >= frameH) return;
    ch.style.paddingTop = Math.max(0, Math.floor((frameH - h) / 2) - 12) + 'px';
  }

  _applyPage(animate = true) {
    this.flow.style.transition = animate && this.settings.anim
      ? 'transform .26s cubic-bezier(.32,.72,0,1)' : 'none';
    this.flow.style.transform = `translateX(${-this.page * this.step}px)`;
    this._updateMini();
    this._scheduleSave();
  }

  _ratio() {
    return this.pages <= 1 ? 0 : this.page / (this.pages - 1);
  }

  _globalRatio() {
    const within = this._ratio() * (this.lens[this.ci] || 0);
    return Math.min(1, (this.pre[this.ci] + within) / this.total);
  }

  _updateMini() {
    const pct = Math.round(this._globalRatio() * 100);
    this.mini.textContent = `${this.page + 1} / ${this.pages}　·　${pct}%`;
    this.bar.style.width = (pct || 1) + '%';
  }

  _scheduleSave() {
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.saveNow(), 500);
  }

  saveNow(withPage = false) {
    if (!this.book) return;
    this._saveTimer = null;
    const data = { ci: this.ci, ratio: this._ratio(), pct: Math.round(this._globalRatio() * 100) };
    if (withPage) data.page = this.page;
    progress.set(this.book.id, data);
  }

  /* ---------------- 翻页 ---------------- */
  next() {
    if (!this.book) return;
    if (this.page < this.pages - 1) {
      this.page++;
      this._applyPage();
      return;
    }
    if (this.ci < this.book.chapters.length - 1) {
      this._goChapter(this.ci + 1, 0);
    } else {
      this.toast('已经是最后一页了');
    }
  }

  prev() {
    if (!this.book) return;
    if (this.page > 0) {
      this.page--;
      this._applyPage();
      return;
    }
    if (this.ci > 0) {
      this._goChapter(this.ci - 1, 1);
    } else {
      this.toast('已经是第一页了');
    }
  }

  async _goChapter(ci, ratio) {
    this.ci = ci;
    const needFetch = !Array.isArray(this.book.chapters[ci].p);
    if (needFetch) this.loading.classList.remove('gone');
    await this._renderChapter(ci);
    this.loading.classList.add('gone');
    this._layout();
    this.page = Math.min(this.pages - 1, Math.round(ratio * (this.pages - 1)));
    this._applyPage(false);
    this._refreshMarkBtn();
  }

  _relayoutSoon() {
    if (!this.book || !this.el.classList.contains('open') || this.el.classList.contains('comic')) return;
    clearTimeout(this._rl);
    this._rl = setTimeout(() => {
      const ratio = this._ratio();
      this._layout();
      this.page = Math.min(this.pages - 1, Math.round(ratio * (this.pages - 1)));
      this._applyPage(false);
    }, 140);
  }

  /* ---------------- 手势 ---------------- */
  _down(e) {
    if (!this.book || !this.el.classList.contains('open')) return;
    this.drag = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false, dx: 0 };
    this.baseX = -this.page * this.step;
    try { e.target.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }

  _move(e) {
    const d = this.drag;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
      d.moved = true;
      this.flow.style.transition = 'none';
    }
    if (d.moved) {
      d.dx = dx;
      // 首尾回弹
      let off = dx;
      if ((this.page === 0 && dx > 0) || (this.page === this.pages - 1 && dx < 0)) off = dx * 0.32;
      this.flow.style.transform = `translateX(${this.baseX + off}px)`;
    }
  }

  _up(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    const dx = d.dx || 0;
    const dt = Date.now() - d.t;

    if (d.moved) {
      const th = Math.min(90, this.frame.clientWidth * 0.16);
      const flick = dt < 280 && Math.abs(dx) > 34;
      if (dx < -th || (flick && dx < 0)) this.next();
      else if (dx > th || (flick && dx > 0)) this.prev();
      else this._applyPage();
      return;
    }

    if (Date.now() - d.t > 700) return; // 长按不算点击
    const rect = this.el.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    if (x < 0.28) this.prev();
    else if (x > 0.72) this.next();
    else this.setChrome(!this.chrome);
  }

  _cancel() {
    this.drag = null;
    this._applyPage();
  }

  setChrome(on) {
    this.chrome = on;
    this.el.classList.toggle('chrome', on);
  }

  /* ---------------- 面板 ---------------- */
  showToc() {
    if (!this.book) return;
    const list = $('#toc-list');
    $('#toc-count').textContent = `共 ${this.book.chapters.length} 章`;
    const frag = document.createDocumentFragment();
    this.book.chapters.forEach((c, i) => {
      const li = document.createElement('li');
      if (i === this.ci) li.className = 'cur';
      li.innerHTML = `<span class="n">${i + 1}</span><span class="t"></span>`;
      li.querySelector('.t').textContent = c.t;
      li.addEventListener('click', () => {
        this.closeSheets();
        this._goChapter(i, 0);
        this.setChrome(false);
      });
      frag.appendChild(li);
    });
    list.replaceChildren(frag);
    requestAnimationFrame(() => {
      // 只滚动面板内部，绝不能用 scrollIntoView（会把 body 一起滚走）
      const body = list.parentElement;
      const cur = list.querySelector('li.cur');
      if (!body || !cur) return;
      const br = body.getBoundingClientRect();
      const cr = cur.getBoundingClientRect();
      body.scrollTop += (cr.top - br.top) - (br.height - cr.height) / 2;
    });
    this.openSheet('sheet-toc');
  }

  showSettings() {
    this._syncSettingsUi();
    this.openSheet('sheet-settings');
  }

  _syncSettingsUi() {
    const s = this.settings;
    $$('#themes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === s.theme)));
    $$('#fonts button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === s.font)));
    $$('#lh button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.v) === s.lh)));
    $$('#anim button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.v === 'slide') === s.anim)));
    $('#fs-val').textContent = s.fs;
  }

  applySettings(next, relayout = true) {
    this.settings = next;
    settingsStore.save(next);
    this.el.dataset.theme = next.theme;
    this.flow.style.fontFamily = FONTS[next.font] || FONTS.system;
    this.flow.style.fontSize = next.fs + 'px';
    this.flow.style.setProperty('--rd-lh', String(next.lh));
    this._syncSettingsUi();

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      // 状态栏颜色要跟阅读底色一致，否则切主题后顶部会出现一条突兀的色带
      meta.setAttribute('content', {
        light: '#fbf9f4', xuan: '#f6efe1', sepia: '#efe2c8', news: '#eeece3',
        green: '#dfe8d7', mist: '#e9edf0', dark: '#131416', indigo: '#141a26',
        mocha: '#241d19', oled: '#000000',
      }[next.theme] || '#f6f2e9');
    }
    if (relayout && this.book) {
      const ratio = this._ratio();
      this._layout();
      this.page = Math.min(this.pages - 1, Math.round(ratio * (this.pages - 1)));
      this._applyPage(false);
    }
  }

  /* ---------------- 书签 ---------------- */
  _refreshMarkBtn() {
    const on = this.book && marks.has(this.book.id, this.ci, this._ratio());
    $('#rd-mark').classList.toggle('on', !!on);
  }

  toggleMark() {
    if (!this.book) return;
    const btn = $('#rd-mark');
    if (marks.has(this.book.id, this.ci, this._ratio())) {
      const list = marks.all(this.book.id);
      const idx = list.findIndex((x) => x.ci === this.ci && Math.abs(x.ratio - this._ratio()) < 0.02);
      if (idx >= 0) marks.remove(this.book.id, idx);
      btn.classList.remove('on');
      this.toast('已取消书签');
      return;
    }
    const ch = this.book.chapters[this.ci];
    const ratio = this._ratio();
    marks.add(this.book.id, {
      ci: this.ci,
      ratio,
      t: ch.t,
      pct: Math.round(this._globalRatio() * 100),
      text: ratio <= 0.02 ? '' : (Array.isArray(ch.p) && ch.p[0] ? ch.p[0] : '').slice(0, 40),
    });
    btn.classList.add('on');
    this.toast('已加书签');
  }

  showMarks() {
    if (!this.book) return;
    const list = marks.all(this.book.id);
    $('#marks-count').textContent = `${list.length} 条`;
    const ul = $('#marks-list');
    if (!list.length) {
      ul.innerHTML = '<li class="none">还没有书签。翻到想记住的那页，点右上角的书签。</li>';
    } else {
      const frag = document.createDocumentFragment();
      list.forEach((m, i) => {
        const li = document.createElement('li');
        const box = document.createElement('div');
        box.className = 'txt';
        box.textContent = m.t;
        const meta = document.createElement('div');
        meta.className = 'meta';
        meta.textContent = `${m.pct}% · ${new Date().toLocaleDateString('zh-CN')}`;
        box.appendChild(meta);
        const del = document.createElement('button');
        del.className = 'del';
        del.textContent = '删除';
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          marks.remove(this.book.id, i);
          this.showMarks();
        });
        li.appendChild(box);
        li.appendChild(del);
        li.addEventListener('click', () => {
          this.closeSheets();
          this._goChapter(m.ci, m.ratio);
          this.setChrome(false);
        });
        frag.appendChild(li);
      });
      ul.replaceChildren(frag);
    }
    this.openSheet('sheet-marks');
  }
}
