/* BL 考试练习 —— 纯前端，进度存在本机 localStorage（老用户键名 aviEn.v1 绝不改动） */
(function () {
  'use strict';
  const D = window.DATA;
  const $app = document.getElementById('app');
  const $dlg = document.getElementById('dlg');
  const $updBar = document.getElementById('upd-bar');
  const $toast = document.getElementById('toast');

  // ---------- 基础工具 ----------
  const isPlainObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const rev = (a) => (typeof a.toReversed === 'function' ? a.toReversed() : a.slice().reverse());
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let toastTimer = null;
  function showToast(msg, ms) {
    if (!$toast) return;
    $toast.textContent = msg;
    $toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), ms || 3000);
  }

  // ---------- 存储（严格保留老用户 aviEn.v1 键名与数据结构） ----------
  const KEY = 'aviEn.v1';
  const META_KEY = 'aviEn.meta.v1';
  const SNAP_KEY = 'aviEn.backup.prev';
  let saveWarned = false;

  function sanitizeNestedMap(raw) {
    const out = {};
    if (!isPlainObj(raw)) return out;
    Object.keys(raw).forEach((uk) => {
      if (!isPlainObj(raw[uk])) return;
      const bucket = {};
      Object.keys(raw[uk]).forEach((k) => {
        if (raw[uk][k]) bucket[k] = Number(raw[uk][k]) || Date.now();
      });
      if (Object.keys(bucket).length) out[uk] = bucket;
    });
    return out;
  }

  function sanitizeStore(raw) {
    const base = isPlainObj(raw) ? Object.assign({}, raw) : {};
    base.stats = isPlainObj(base.stats) ? base.stats : {};
    base.prefs = isPlainObj(base.prefs) ? base.prefs : {};
    base.exams = Array.isArray(base.exams) ? base.exams : [];
    base.fav = isPlainObj(base.fav) ? base.fav : {};
    base.unitWrong = sanitizeNestedMap(base.unitWrong);
    base.unitFav = sanitizeNestedMap(base.unitFav);
    base._unitBooksReady = Boolean(base._unitBooksReady);
    return base;
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      return sanitizeStore(raw ? JSON.parse(raw) : {});
    } catch (e) {
      return sanitizeStore({});
    }
  }

  function loadMeta() {
    try {
      const raw = localStorage.getItem(META_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return Object.assign(
        { lastBackupAt: 0, practicedSinceBackup: 0, remindSnoozeUntil: 0, installDismissed: false },
        isPlainObj(parsed) ? parsed : {}
      );
    } catch (e) {
      return { lastBackupAt: 0, practicedSinceBackup: 0, remindSnoozeUntil: 0, installDismissed: false };
    }
  }

  const store = load();
  const meta = loadMeta();

  function saveMeta() {
    try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch (e) {}
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(store));
      return true;
    } catch (e) {
      if (!saveWarned) {
        saveWarned = true;
        showToast('本地存储写入失败：请确认未开启无痕模式，建议立即复制备份口令防丢！', 4500);
      }
      return false;
    }
  }

  function saveSnapshot(reason) {
    try {
      const snap = { at: Date.now(), reason: reason || '操作前自动备份', data: structuredClone(store) };
      localStorage.setItem(SNAP_KEY, JSON.stringify(snap));
    } catch (e) {}
  }

  function loadSnapshot() {
    try {
      const raw = localStorage.getItem(SNAP_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return isPlainObj(parsed) && isPlainObj(parsed.data) ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  function bumpPracticed(n) {
    meta.practicedSinceBackup = (meta.practicedSinceBackup || 0) + (n || 1);
    saveMeta();
  }

  function replaceStoreData(nextData) {
    const clean = sanitizeStore(nextData);
    if (!clean._unitBooksReady) migrateUnitBooks(clean);
    Object.keys(store).forEach((k) => {
      if (!(k in clean)) delete store[k];
    });
    Object.assign(store, clean);
    save();
  }

  // ---------- 设备与环境识别 ----------
  const ua = navigator.userAgent || '';
  const isWeChat = /MicroMessenger/i.test(ua);
  const isInAppBrowser = isWeChat || /\bQQ\/|Weibo|DingTalk|AlipayClient/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isStandalone = () =>
    Boolean((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true);

  let deferredInstallPrompt = null;
  let installTab = isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';
  let installExpanded = isInAppBrowser || isIOS || isAndroid;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const btn = document.getElementById('pwa-install-btn');
    if (btn) btn.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    meta.installDismissed = true;
    saveMeta();
    showToast('已添加到主屏幕！若之前在浏览器刷过题，可粘贴备份口令恢复进度', 4200);
    if (currentView === 'home') home();
  });

  // ---------- 题库条目 ----------
  const items = {}; // id -> {id, kind:'word'|'sent'|'mcq', en, zh, src}
  const add = (it) => (items[it.id] = it);
  D.vocab.forEach((w) => {
    let id = 'w:' + w.en;
    if (items[id]) id += '@' + w.page;
    add({ id, kind: 'word', en: w.en, zh: w.zh, page: w.page, src: '词汇表 第' + w.page + '页' });
  });
  D.sentences.shared.forEach((s) => add({ id: 'S:' + s.n, kind: 'sent', en: s.en, zh: s.zh, page: s.page, src: '通用句 ' + s.n }));
  ['AE', 'AV', 'AI'].forEach((b) =>
    (D.sentences[b] || []).forEach((s) => {
      if (s.dupOf) return;
      add({ id: b + ':' + s.n, kind: 'sent', en: s.en, zh: s.zh, page: s.page, book: b, src: b + ' 第' + s.n + '句' });
    })
  );
  Object.keys(D.beisong).forEach((k) =>
    D.beisong[k].forEach((s) =>
      add({ id: 'B' + k + ':' + s.n, kind: 'sent', en: s.en, zh: s.para ? s.en2 : s.zh, zhFirst: !!s.zhFirst, para: !!s.para, src: '背诵' + k + ' 第' + s.n + '句' })
    )
  );

  const WEEKS = (D.weekly || []).map((w) => {
    const k = 'w' + w.id;
    const papers = w.papers.map((p) => {
      const pre = 'W' + w.id + '.' + p.n + ':';
      const src = w.title + ' ' + (p.title || '第' + p.n + '天');
      const words = [], sents = [], mcqs = [];
      (p.items || []).forEach((s, i) => {
        const n = s.n || i + 1;
        const kind = s.kind || (s.en.trim().split(/\s+/).length >= 4 ? 'sent' : 'word');
        add({ id: pre + n, kind, en: s.en, zh: s.zh, wk: w.id, src: src + ' 第' + n + '条' });
        (kind === 'word' ? words : sents).push(pre + n);
      });
      (p.questions || []).forEach((q, i) => {
        const n = q.n || i + 1, ans = q.options[q.answer], optzh = {};
        q.options.forEach((o, j) => { if (q.optzh && q.optzh[j]) optzh[o] = q.optzh[j]; });
        add({
          id: pre + 'q' + n, kind: 'mcq', en: q.q, qzh: q.qzh || '',
          zh: '答案：' + ans + (optzh[ans] ? '（' + optzh[ans] + '）' : ''),
          explain: q.explain || '', options: q.options, optzh, answer: ans, wk: w.id, src: src + ' 第' + n + '题',
        });
        mcqs.push(pre + 'q' + n);
      });
      return { n: p.n, title: p.title || '第' + p.n + '天', words, sents, mcqs };
    });
    return { k, weekly: true, id: w.id, title: w.title, papers };
  });

  const vocabPages = new Set(D.vocab.map((w) => w.page));
  const allWords = Object.values(items).filter((i) => i.kind === 'word' && !i.wk);
  const unitOf = (k) => (typeof k === 'number' ? UNITS[k - 1] : WEEKS.find((w) => w.k === k));

  function bookSentences(book, pages) {
    const out = D.sentences.shared.filter((s) => pages.includes(s.page)).map((s) => 'S:' + s.n);
    (D.sentences[book] || []).forEach((s) => { if (!s.dupOf && pages.includes(s.page)) out.push(book + ':' + s.n); });
    return out;
  }

  // ---------- 25 次考试的单元定义 ----------
  const ALL = [1, 2, 3, 4, 5, 6];
  function sentPages(k, base) {
    const i = k - base;
    if (i <= 5) return [i + 1];
    return [[1, 2, 3], [4, 5, 6], ALL][i - 6];
  }
  const UNITS = [];
  for (let k = 1; k <= 25; k++) {
    const u = { k, title: '第' + k + '次考试' };
    if (k <= 6) {
      u.phase = 1; u.vocabPages = [3 * k - 2, 3 * k - 1, 3 * k];
      u.desc = '词汇表 ' + u.vocabPages[0] + '–' + u.vocabPages[2] + ' 页';
    } else if (k <= 15) {
      u.phase = 2; u.books = ['AE', 'AV']; u.pages = sentPages(k, 7);
      u.desc = 'AE/AV 句子' + pageLabel(u.pages);
    } else if (k <= 24) {
      u.phase = 3; u.books = ['AI']; u.pages = sentPages(k, 16);
      u.desc = 'AI 句子' + pageLabel(u.pages);
    } else {
      u.phase = 4; u.title = '第25次 总决赛'; u.books = ['AE', 'AV', 'AI']; u.pages = ALL; u.allVocab = true;
      u.desc = '全部内容';
    }
    u.desc += ' + 背诵' + k;
    u.zh2enSent = k >= 16;
    UNITS.push(u);
  }
  function pageLabel(p) { return p.length === 6 ? ' 全部' : p.length === 1 ? ' 第' + p[0] + '页' : ' ' + p[0] + '–' + p[p.length - 1] + ' 页'; }

  function unitContent(u, opts) {
    opts = opts || {};
    if (u.weekly) {
      const ps = u.papers.filter((p) => !opts.papers || opts.papers.includes(p.n));
      return { words: ps.flatMap((p) => p.words), sents: ps.flatMap((p) => p.sents), mcqs: ps.flatMap((p) => p.mcqs) };
    }
    let words = [], sents = [];
    if (u.vocabPages) words = allWords.filter((w) => u.vocabPages.includes(w.page)).map((w) => w.id);
    if (u.allVocab || (u.phase >= 2 && opts.mixVocab)) words = allWords.map((w) => w.id);
    if (u.books) {
      const books = u.phase === 2 && opts.books ? opts.books : u.books;
      const set = new Set();
      books.forEach((b) => bookSentences(b, u.pages).forEach((id) => set.add(id)));
      sents = [...set];
    }
    if (u.phase === 4) Object.keys(D.beisong).forEach((k) => D.beisong[k].forEach((s) => sents.push('B' + k + ':' + s.n)));
    else if (D.beisong[u.k]) D.beisong[u.k].forEach((s) => sents.push('B' + u.k + ':' + s.n));
    return { words, sents };
  }
  const paperEmpty = (p) => !p.words.length && !p.sents.length && !p.mcqs.length;
  function unitMissing(u) {
    const m = [];
    if (u.weekly) { u.papers.forEach((p) => paperEmpty(p) && m.push(p.title + '的卷子')); return m; }
    if (u.vocabPages && !u.vocabPages.every((p) => vocabPages.has(p))) m.push('词汇表第' + u.vocabPages.join('、') + '页');
    if (u.phase < 4 && !D.beisong[u.k]) m.push('背诵' + u.k);
    return m;
  }

  // ---------- 题型 ----------
  const TYPES = {
    w_e2c: { label: '单词 英→中', kind: 'word' },
    w_c2e: { label: '单词 中→英', kind: 'word' },
    s_e2c: { label: '句子 英→中', kind: 'sent' },
    s_c2e: { label: '句子 中→英', kind: 'sent' },
    s_par: { label: '句子 同义改写', kind: 'sent' },
    q_mcq: { label: '卷子原题', kind: 'mcq' },
  };
  function unitTypes(u) {
    if (u.weekly) {
      const c = unitContent(u), t = [];
      if (c.words.length) t.push('w_e2c', 'w_c2e');
      if (c.sents.length) t.push('s_e2c', 's_c2e');
      if (c.mcqs.length) t.push('q_mcq');
      return t;
    }
    return u.zh2enSent ? ['w_e2c', 'w_c2e', 's_e2c', 's_c2e'] : ['w_e2c', 'w_c2e', 's_e2c'];
  }
  function keysFor(content, types) {
    const keys = [];
    const special = (id) => items[id] && (items[id].zhFirst || items[id].para);
    types.forEach((t) => {
      if (t === 's_par') return;
      if (t === 'q_mcq') return (content.mcqs || []).forEach((id) => keys.push(t + '|' + id));
      if (TYPES[t].kind === 'word') content.words.forEach((id) => keys.push(t + '|' + id));
      else content.sents.forEach((id) => { if (!special(id)) keys.push(t + '|' + id); });
    });
    if (types.some((t) => TYPES[t].kind === 'sent')) {
      content.sents.forEach((id) => {
        const it = items[id];
        if (it && it.para) keys.push('s_par|' + id);
        else if (it && it.zhFirst) keys.push('s_c2e|' + id);
      });
    }
    return keys;
  }
  const stat = (key) => store.stats[key] || { right: 0, wrong: 0, streak: 0 };
  const mastered = (key) => stat(key).streak >= 2;
  const isWrong = (key) => { const s = store.stats[key]; return s && s.wrong > 0 && s.streak < 2; };

  function unitProgress(u) {
    const keys = keysFor(unitContent(u, { books: u.books }), unitTypes(u));
    const done = keys.filter(mastered).length;
    return { done, total: keys.length };
  }

  // ---------- 单元独立错题本 & 收藏本（月考/周考隔离 + 各单元互不混合） ----------
  const normUnitKey = (k) => (k === null || k === undefined || k === '' ? '' : String(k));
  const isWeekUnitKey = (uk) => typeof uk === 'string' && uk.startsWith('w');
  function itemDayNum(itemId) {
    const m = /^W\d+\.(\d+):/.exec(String(itemId || ''));
    return m ? +m[1] : 0;
  }
  function unitTitleOf(uk) {
    const s = normUnitKey(uk);
    const u = unitOf(/^\d+$/.test(s) ? +s : s);
    return u ? u.title : s;
  }
  function primaryUnitOfItem(itemId) {
    const it = items[itemId];
    if (!it) return '';
    if (it.wk) return 'w' + it.wk;
    const bm = /^B(\d+):/.exec(itemId);
    if (bm) return bm[1];
    if (it.kind === 'word' && it.page) return String(Math.min(6, Math.max(1, Math.ceil(it.page / 3))));
    if (it.book === 'AI' && it.page) return String(15 + Math.min(6, Math.max(1, it.page)));
    if ((it.book === 'AE' || it.book === 'AV' || itemId.startsWith('S:')) && it.page) {
      return String(6 + Math.min(6, Math.max(1, it.page)));
    }
    return '25';
  }
  function syncLegacyFav(d) {
    const flat = {};
    Object.keys(d.unitFav || {}).forEach((uk) => {
      const bucket = d.unitFav[uk];
      if (!isPlainObj(bucket)) return;
      Object.keys(bucket).forEach((id) => {
        const ts = Number(bucket[id]) || Date.now();
        if (!flat[id] || ts > flat[id]) flat[id] = ts;
      });
    });
    d.fav = flat;
  }
  function migrateUnitBooks(d) {
    d.unitWrong = sanitizeNestedMap(d.unitWrong);
    d.unitFav = sanitizeNestedMap(d.unitFav);
    // 将旧版 aviEn.v1 中的错题与收藏自动按所属单元归类，确保老用户零丢失
    Object.keys(d.stats || {}).forEach((qKey) => {
      const s = d.stats[qKey];
      if (!s || !(s.wrong > 0 && s.streak < 2)) return;
      const itemId = qKey.slice(6);
      const uk = primaryUnitOfItem(itemId);
      if (!uk) return;
      if (!d.unitWrong[uk]) d.unitWrong[uk] = {};
      if (!d.unitWrong[uk][qKey]) d.unitWrong[uk][qKey] = Number(s.t) || Date.now();
    });
    Object.keys(d.fav || {}).forEach((itemId) => {
      if (!d.fav[itemId]) return;
      const uk = primaryUnitOfItem(itemId);
      if (!uk) return;
      if (!d.unitFav[uk]) d.unitFav[uk] = {};
      if (!d.unitFav[uk][itemId]) d.unitFav[uk][itemId] = Number(d.fav[itemId]) || Date.now();
    });
    syncLegacyFav(d);
    d._unitBooksReady = true;
    return d;
  }
  if (!store._unitBooksReady) {
    migrateUnitBooks(store);
    save();
  }

  function recordWrongInUnit(qKey, unitKey) {
    const uk = normUnitKey(unitKey) || primaryUnitOfItem(qKey.slice(6));
    if (!uk) return;
    if (!store.unitWrong[uk]) store.unitWrong[uk] = {};
    store.unitWrong[uk][qKey] = Date.now();
  }
  function clearMasteredFromWrong(qKey) {
    Object.keys(store.unitWrong).forEach((uk) => {
      if (store.unitWrong[uk] && store.unitWrong[uk][qKey]) {
        delete store.unitWrong[uk][qKey];
        if (!Object.keys(store.unitWrong[uk]).length) delete store.unitWrong[uk];
      }
    });
  }
  function unitWrongKeys(uk, dayFilter) {
    const bucket = store.unitWrong[normUnitKey(uk)];
    if (!isPlainObj(bucket)) return [];
    const d = Number(dayFilter || 0);
    return Object.keys(bucket)
      .filter((k) => {
        const id = k.slice(6);
        if (!items[id]) return false;
        if (d > 0 && itemDayNum(id) !== d) return false;
        return true;
      })
      .sort((a, b) => (stat(b).wrong - stat(a).wrong) || (Number(bucket[b]) - Number(bucket[a])));
  }
  function orderedUnitKeysForMode(mode) {
    return mode === 'week' ? rev(WEEKS).map((w) => w.k) : UNITS.map((u) => String(u.k));
  }
  function modeWrongEntries(mode) {
    return orderedUnitKeysForMode(mode)
      .map((uk) => ({ uk, title: unitTitleOf(uk), keys: unitWrongKeys(uk) }))
      .filter((g) => g.keys.length > 0);
  }
  function modeWrongCount(mode) {
    return modeWrongEntries(mode).reduce((sum, g) => sum + g.keys.length, 0);
  }
  function isStarredInUnit(itemId, uk) {
    const k = normUnitKey(uk) || primaryUnitOfItem(itemId);
    return Boolean(k && store.unitFav[k] && store.unitFav[k][itemId]);
  }
  function toggleFavInUnit(itemId, uk) {
    const k = normUnitKey(uk) || primaryUnitOfItem(itemId);
    if (!k) return false;
    if (!store.unitFav[k]) store.unitFav[k] = {};
    let on;
    if (store.unitFav[k][itemId]) {
      delete store.unitFav[k][itemId];
      if (!Object.keys(store.unitFav[k]).length) delete store.unitFav[k];
      on = false;
    } else {
      store.unitFav[k][itemId] = Date.now();
      on = true;
    }
    syncLegacyFav(store);
    save();
    return on;
  }
  function unitFavIds(uk, dayFilter) {
    const bucket = store.unitFav[normUnitKey(uk)];
    if (!isPlainObj(bucket)) return [];
    const d = Number(dayFilter || 0);
    return Object.keys(bucket)
      .filter((id) => {
        if (!items[id]) return false;
        if (d > 0 && itemDayNum(id) !== d) return false;
        return true;
      })
      .sort((a, b) => Number(bucket[b]) - Number(bucket[a]));
  }
  function modeFavEntries(mode) {
    return orderedUnitKeysForMode(mode)
      .map((uk) => ({ uk, title: unitTitleOf(uk), ids: unitFavIds(uk) }))
      .filter((g) => g.ids.length > 0);
  }
  function modeFavCount(mode) {
    return modeFavEntries(mode).reduce((sum, g) => sum + g.ids.length, 0);
  }

  function targetUnitKeysForScope(opts) {
    opts = opts || {};
    if (opts.unitKey) return [normUnitKey(opts.unitKey)];
    if (opts.mode === 'month' || opts.mode === 'week') return orderedUnitKeysForMode(opts.mode);
    return orderedUnitKeysForMode('month').concat(orderedUnitKeysForMode('week'));
  }
  function cleanupUnreferencedWrongStats(removedKeys) {
    const stillWrong = new Set();
    Object.keys(store.unitWrong).forEach((uk) => {
      Object.keys(store.unitWrong[uk] || {}).forEach((k) => stillWrong.add(k));
    });
    removedKeys.forEach((k) => {
      if (!stillWrong.has(k) && store.stats[k] && store.stats[k].streak < 2) {
        store.stats[k].wrong = 0;
      }
    });
  }
  function clearWrongNoSave(opts) {
    const uks = targetUnitKeysForScope(opts);
    const dayFilter = Number((opts && opts.day) || 0);
    const removed = new Set();
    uks.forEach((uk) => {
      const bucket = store.unitWrong[uk];
      if (!isPlainObj(bucket)) return;
      Object.keys(bucket).forEach((qKey) => {
        if (dayFilter > 0 && itemDayNum(qKey.slice(6)) !== dayFilter) return;
        delete bucket[qKey];
        removed.add(qKey);
      });
      if (!Object.keys(bucket).length) delete store.unitWrong[uk];
    });
    cleanupUnreferencedWrongStats(removed);
    return removed.size;
  }
  function clearFavNoSave(opts) {
    const uks = targetUnitKeysForScope(opts);
    const dayFilter = Number((opts && opts.day) || 0);
    let removed = 0;
    uks.forEach((uk) => {
      const bucket = store.unitFav[uk];
      if (!isPlainObj(bucket)) return;
      Object.keys(bucket).forEach((id) => {
        if (dayFilter > 0 && itemDayNum(id) !== dayFilter) return;
        delete bucket[id];
        removed++;
      });
      if (!Object.keys(bucket).length) delete store.unitFav[uk];
    });
    syncLegacyFav(store);
    return removed;
  }
  function clearWrongScope(opts, label) {
    saveSnapshot('清空' + (label || '') + '错题本前自动快照');
    const n = clearWrongNoSave(opts);
    save();
    return n;
  }
  function clearFavScope(opts, label) {
    saveSnapshot('清空' + (label || '') + '收藏前自动快照');
    const n = clearFavNoSave(opts);
    save();
    return n;
  }
  function clearBothScope(opts, label) {
    saveSnapshot('一键清空' + (label || '') + '错题本与收藏前自动快照');
    const w = clearWrongNoSave(opts);
    const f = clearFavNoSave(opts);
    save();
    return { wrong: w, fav: f };
  }

  // ---------- 干扰项 ----------
  function lev(a, b) {
    a = a.toLowerCase(); b = b.toLowerCase();
    const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let prev = dp[0]; dp[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const tmp = dp[j];
        dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return dp[b.length];
  }
  function wordSim(a, b) {
    let pre = 0; const x = a.toLowerCase(), y = b.toLowerCase();
    while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++;
    return pre * 2 - lev(x, y) + Math.random() * 1.5;
  }
  const tokens = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2));
  function sentSim(a, b) {
    const A = tokens(a), B = tokens(b); let c = 0;
    A.forEach((w) => B.has(w) && c++);
    return c / Math.sqrt(A.size * B.size + 1) + Math.random() * 0.3;
  }
  function distractors(it, field, pool) {
    const ans = it[field];
    const other = field === 'zh' ? 'en' : 'zh';
    const cands = pool.filter((o) => o.id !== it.id && o[field] !== ans && o[other] !== it[other]);
    const sim = it.kind === 'word' ? (o) => wordSim(it.en, o.en) : (o) => sentSim(it.en, o.en);
    const ranked = cands.map((o) => [sim(o), o]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    const picked = []; const seen = new Set([ans]);
    const take = (o) => { if (o && !seen.has(o[field])) { seen.add(o[field]); picked.push(o); } };
    shuffle(ranked.slice(0, 5)).forEach((o) => picked.length < N_OPT - 1 && take(o));
    shuffle(cands).forEach((o) => picked.length < N_OPT - 1 && take(o));
    return picked;
  }
  const N_OPT = 3; // 月考、周考正式考试都是三选一
  function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  function makeQuestion(key) {
    const [t, id] = [key.slice(0, 5), key.slice(6)];
    const it = items[id]; if (!it) return null;
    if (t === 'q_mcq') {
      const o = shuffle([it.answer, ...shuffle(it.options.filter((x) => x !== it.answer)).slice(0, N_OPT - 1)]);
      return { key, type: t, it, prompt: it.en, promptEn: false, options: o, gloss: o.map((x) => it.optzh[x] || ''), answer: it.answer };
    }
    const grp = (x) => (x.wk ? 'W' + x.wk : x.id[0] === 'B' ? x.id.split(':')[0] : 'book');
    const para = t === 's_par';
    let pool = it.kind === 'word'
      ? (it.wk ? Object.values(items).filter((i) => i.kind === 'word' && i.wk === it.wk) : allWords)
      : para
        ? Object.values(items).filter((i) => i.para)
        : Object.values(items).filter((i) => i.kind === 'sent' && !i.para && grp(i) === grp(it));
    if (it.wk && pool.length < 8) {
      pool = pool.concat(it.kind === 'word' ? allWords : Object.values(items).filter((i) => i.kind === 'sent' && !i.para && !i.wk));
    }
    const e2c = para || t.endsWith('e2c');
    const field = e2c ? 'zh' : 'en';
    const all = shuffle([it, ...distractors(it, field, pool)]);
    return { key, type: t, it, prompt: e2c ? it.en : it.zh, promptEn: e2c, options: all.map((o) => o[field]), gloss: all.map((o) => o[e2c ? 'en' : 'zh']), answer: it[field] };
  }

  // ---------- 出题 ----------
  function weakness(k) { const s = stat(k), n = s.right + s.wrong; return n ? (s.wrong / n) * 4 + Math.min(s.wrong, 5) - s.streak * 1.5 : 0.5; }
  const byWeak = (keys) => keys.map((k) => [weakness(k) + Math.random() * 0.1, k]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
  function buildSession(keys, count, weakFirst) {
    if (weakFirst) { const r = byWeak(keys); return count ? r.slice(0, count) : r; }
    const scored = keys.map((k) => {
      const s = stat(k);
      let p = Math.random();
      if (!mastered(k)) p += 2;
      if (isWrong(k)) p += 2 + Math.min(s.wrong, 5) * 0.5;
      if (s.right + s.wrong === 0) p += 1;
      return [p, k];
    }).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    return shuffle(count ? scored.slice(0, count) : scored);
  }

  // ---------- 备份口令编解码 & 合并恢复 ----------
  const BACKUP_PREFIX = 'BL1:';

  function utf8ToBase64(str) {
    if (typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(str)));
  }

  function base64ToUtf8(b64) {
    const bin = atob(b64);
    if (typeof TextDecoder !== 'undefined') {
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
    return decodeURIComponent(escape(bin));
  }

  function makeBackupPayload() {
    return { v: 1, app: 'aviEn', key: KEY, at: Date.now(), version: D.version, data: store };
  }

  function encodeBackupCode() {
    return BACKUP_PREFIX + utf8ToBase64(JSON.stringify(makeBackupPayload()));
  }

  function parseBackupText(raw) {
    const s = String(raw || '').trim();
    if (!s) throw new Error('请先粘贴备份口令或选择 .json 备份文件');
    let parsed;
    if (s.startsWith(BACKUP_PREFIX)) {
      const body = s.slice(BACKUP_PREFIX.length).replace(/\s+/g, '');
      try {
        parsed = JSON.parse(base64ToUtf8(body));
      } catch (e) {
        throw new Error('备份口令不完整或有误，请确认从 BL1: 开头完整复制');
      }
    } else {
      try {
        parsed = JSON.parse(s);
      } catch (e) {
        throw new Error('无法识别的内容：请粘贴 BL1: 开头的备份口令，或上传导出的 .json 文件');
      }
    }
    if (!isPlainObj(parsed)) throw new Error('备份内容格式无效');
    const data = isPlainObj(parsed.data) ? parsed.data : parsed;
    if (!isPlainObj(data.stats) && !Array.isArray(data.exams) && !isPlainObj(data.fav)) {
      throw new Error('这不是有效的 BL 英语练习进度备份');
    }
    return { at: Number(parsed.at || 0), data: sanitizeStore(data) };
  }

  function summarizeData(d) {
    const statsKeys = Object.keys(d.stats || {});
    let masteredN = 0, wrongN = 0, favN = 0;
    statsKeys.forEach((k) => {
      const s = d.stats[k];
      if (!s) return;
      if (s.streak >= 2) masteredN++;
      else if (!d._unitBooksReady && s.wrong > 0) wrongN++;
    });
    if (d._unitBooksReady && isPlainObj(d.unitWrong)) {
      Object.keys(d.unitWrong).forEach((uk) => { wrongN += Object.keys(d.unitWrong[uk] || {}).length; });
    }
    if (d._unitBooksReady && isPlainObj(d.unitFav)) {
      Object.keys(d.unitFav).forEach((uk) => { favN += Object.keys(d.unitFav[uk] || {}).length; });
    } else {
      favN = Object.keys(d.fav || {}).length;
    }
    return {
      practiced: statsKeys.length,
      mastered: masteredN,
      wrong: wrongN,
      fav: favN,
      exams: Array.isArray(d.exams) ? d.exams.length : 0,
    };
  }

  function mergeBackupData(cur, incoming) {
    const out = sanitizeStore(structuredClone(cur));
    const inc = sanitizeStore(structuredClone(incoming));
    if (!out._unitBooksReady) migrateUnitBooks(out);
    if (!inc._unitBooksReady) migrateUnitBooks(inc);

    Object.keys(inc.stats || {}).forEach((k) => {
      const b = inc.stats[k];
      if (!isPlainObj(b)) return;
      const a = out.stats[k];
      if (!isPlainObj(a)) {
        out.stats[k] = Object.assign({ right: 0, wrong: 0, streak: 0 }, b);
        return;
      }
      out.stats[k] = {
        right: Math.max(Number(a.right || 0), Number(b.right || 0)),
        wrong: Math.max(Number(a.wrong || 0), Number(b.wrong || 0)),
        streak: Math.max(Number(a.streak || 0), Number(b.streak || 0)),
        t: Math.max(Number(a.t || 0), Number(b.t || 0)),
      };
    });
    Object.keys(inc.unitWrong || {}).forEach((uk) => {
      Object.keys(inc.unitWrong[uk] || {}).forEach((qKey) => {
        if (out.stats[qKey] && out.stats[qKey].streak >= 2) return;
        if (!out.unitWrong[uk]) out.unitWrong[uk] = {};
        const ts = Number(inc.unitWrong[uk][qKey]) || Date.now();
        if (!out.unitWrong[uk][qKey] || ts > out.unitWrong[uk][qKey]) out.unitWrong[uk][qKey] = ts;
      });
    });
    Object.keys(out.unitWrong).forEach((uk) => {
      Object.keys(out.unitWrong[uk] || {}).forEach((qKey) => {
        if (out.stats[qKey] && out.stats[qKey].streak >= 2) delete out.unitWrong[uk][qKey];
      });
      if (!Object.keys(out.unitWrong[uk] || {}).length) delete out.unitWrong[uk];
    });
    Object.keys(inc.unitFav || {}).forEach((uk) => {
      Object.keys(inc.unitFav[uk] || {}).forEach((id) => {
        if (!out.unitFav[uk]) out.unitFav[uk] = {};
        const ts = Number(inc.unitFav[uk][id]) || Date.now();
        if (!out.unitFav[uk][id] || ts > out.unitFav[uk][id]) out.unitFav[uk][id] = ts;
      });
    });
    syncLegacyFav(out);
    const seenExams = new Set(out.exams.map((e) => [e.t, e.k, e.day || 0, e.n, e.right].join('|')));
    (inc.exams || []).forEach((e) => {
      if (!isPlainObj(e)) return;
      const sig = [e.t, e.k, e.day || 0, e.n, e.right].join('|');
      if (!seenExams.has(sig)) {
        seenExams.add(sig);
        out.exams.push(e);
      }
    });
    out.exams.sort((a, b) => Number(a.t || 0) - Number(b.t || 0));
    if (out.exams.length > 200) out.exams.splice(0, out.exams.length - 200);
    out.prefs = Object.assign({}, inc.prefs || {}, out.prefs || {});
    out._unitBooksReady = true;
    return out;
  }

  function markBackedUp() {
    meta.lastBackupAt = Date.now();
    meta.practicedSinceBackup = 0;
    meta.remindSnoozeUntil = 0;
    saveMeta();
  }

  function copyTextRobust(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-999px;left:-999px;opacity:0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    if (!ok) throw new Error('copy-failed');
  }

  function downloadBackupFile() {
    const d = new Date();
    const ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    const blob = new Blob([JSON.stringify(makeBackupPayload(), null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bl-english-backup-' + ymd + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    markBackedUp();
    showToast('已导出备份文件 bl-english-backup-' + ymd + '.json');
  }

  // ---------- 原生弹窗辅助（兼容不支持 closedby 的 Safari） ----------
  if ($dlg && !('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const r = $dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    $dlg.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
    $dlg.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e)) $dlg.close(); });
  }

  function showModal(title, bodyHtml) {
    if (!$dlg) return;
    $dlg.innerHTML =
      '<div class="dlg-hd"><h1 id="dlg-title">' + esc(title) + '</h1>' +
      '<button type="button" class="dlg-close" aria-label="关闭" id="dlg-x">×</button></div>' +
      '<div class="dlg-bd">' + bodyHtml + '</div>';
    if (!$dlg.open) {
      if (typeof $dlg.showModal === 'function') $dlg.showModal();
      else $dlg.setAttribute('open', '');
    }
    const x = document.getElementById('dlg-x');
    if (x) x.onclick = () => closeModal();
  }

  function closeModal() {
    if (!$dlg) return;
    if (typeof $dlg.close === 'function' && $dlg.open) $dlg.close();
    else $dlg.removeAttribute('open');
  }

  // ---------- 备份 / 恢复弹窗 ----------
  let pendingBackup = null;

  function openBackupDialog() {
    pendingBackup = null;
    const sum = summarizeData(store);
    const snap = loadSnapshot();
    const lastTxt = meta.lastBackupAt ? '上次备份：' + day(meta.lastBackupAt) : '还没有做过备份';

    let html = '<div class="dlg-sec"><h2>当前本机进度</h2>' +
      '<div class="stat-pill">' +
      '<span>已掌握 ' + sum.mastered + ' 题</span>' +
      '<span>错题 ' + sum.wrong + ' 题</span>' +
      '<span>收藏 ' + sum.fav + ' 条</span>' +
      '<span>考试 ' + sum.exams + ' 次</span>' +
      '</div><p class="dlg-desc" style="margin-top:8px">' + esc(lastTxt) + ' · 进度保存在当前浏览器的本机存储里，切换浏览器或添加到主屏幕前建议先备份。</p></div>';

    html += '<div class="dlg-sec"><h2>方式一：备份口令（发微信最省事）</h2>' +
      '<p class="dlg-desc">点下方按钮一键复制口令，直接发给微信「文件传输助手」；换手机或从桌面图标打开时粘贴回来即可恢复。</p>' +
      '<button type="button" class="btn primary" id="bk-copy">📋 一键复制备份口令</button>' +
      '<div id="bk-manual" hidden><p class="dlg-desc" style="margin-top:8px">若自动复制未成功，可长按下方文本框全选复制：</p>' +
      '<textarea class="code-box" id="bk-out" readonly aria-label="备份口令"></textarea></div>' +
      '<label class="label" for="bk-in" style="display:block;margin-top:12px">粘贴备份口令恢复（先预览，不会立刻覆盖）</label>' +
      '<textarea class="code-box" id="bk-in" placeholder="在此粘贴 BL1: 开头的备份口令..."></textarea>' +
      '<button type="button" class="btn wide" style="margin:0" id="bk-parse">🔍 解析并预览备份内容</button>' +
      '<div id="bk-preview"></div></div>';

    html += '<div class="dlg-sec"><h2>方式二：.json 备份文件（兜底存档）</h2>' +
      '<div class="row-btns">' +
      '<button type="button" class="btn" id="bk-dl">导出 .json 文件</button>' +
      '<button type="button" class="btn" id="bk-up">导入 .json 文件</button>' +
      '</div><input type="file" id="bk-file" accept=".json,application/json" hidden></div>';

    const mWrong = modeWrongCount('month'), mFav = modeFavCount('month');
    const wWrong = modeWrongCount('week'), wFav = modeFavCount('week');
    html += '<div class="dlg-sec"><h2>一键清空错题本与收藏（清空前自动留回退快照）</h2>' +
      '<p class="dlg-desc">月考端与周考端完全独立，清理哪一端都不会影响另一端和已掌握进度。</p>' +
      '<div class="row-btns">' +
      '<button type="button" class="btn sm danger" id="bk-clr-month"' + (mWrong + mFav ? '' : ' disabled') + '>清空月考错题和收藏 (' + (mWrong + mFav) + ')</button>' +
      '<button type="button" class="btn sm danger" id="bk-clr-week"' + (wWrong + wFav ? '' : ' disabled') + '>清空周考错题和收藏 (' + (wWrong + wFav) + ')</button>' +
      '</div></div>';

    if (snap) {
      const sSum = summarizeData(snap.data);
      html += '<div class="dlg-sec"><h2>误操作回退快照</h2>' +
        '<div class="snap-box"><div><strong>' + esc(snap.reason) + '</strong><br>' +
        esc(day(snap.at)) + ' · 含已掌握 ' + sSum.mastered + ' 题 / 收藏 ' + sSum.fav + ' 条 / 考试 ' + sSum.exams + ' 次</div>' +
        '<button type="button" class="btn sm" id="bk-undo">撤销并还原</button></div></div>';
    }

    showModal('进度备份与恢复', html);

    document.getElementById('bk-copy').onclick = () => {
      const code = encodeBackupCode();
      copyTextRobust(code).then(() => {
        markBackedUp();
        showToast('已复制备份口令！快粘贴发给微信「文件传输助手」保存', 3600);
        if (currentView === 'home') home();
      }).catch(() => {
        const wrap = document.getElementById('bk-manual');
        const out = document.getElementById('bk-out');
        if (wrap && out) {
          wrap.hidden = false;
          out.value = code;
          out.focus();
          out.select();
          showToast('请长按文本框全选复制备份口令');
        }
      });
    };

    function renderPreview(parsed) {
      pendingBackup = parsed;
      const ps = summarizeData(parsed.data);
      const box = document.getElementById('bk-preview');
      if (!box) return;
      box.innerHTML =
        '<div class="preview-box"><h3>✓ 备份校验通过（尚未写入）</h3>' +
        '<div>' + (parsed.at ? '备份时间：' + esc(day(parsed.at)) + '<br>' : '') +
        '包含：已练 ' + ps.practiced + ' 题（已掌握 ' + ps.mastered + ' 题、错题 ' + ps.wrong + ' 题）、收藏 ' + ps.fav + ' 条、考试记录 ' + ps.exams + ' 次。</div>' +
        '<p class="dlg-desc" style="margin:6px 0 8px">恢复前会自动给当前进度留一份回退快照，不怕误操作。</p>' +
        '<button type="button" class="btn primary" id="bk-merge">合并恢复（推荐，保留两边最好进度）</button>' +
        '<button type="button" class="btn wide danger" style="margin:8px 0 0" id="bk-overwrite">完全覆盖本机当前进度</button></div>';

      document.getElementById('bk-merge').onclick = () => {
        if (!pendingBackup) return;
        saveSnapshot('合并恢复前自动快照');
        replaceStoreData(mergeBackupData(store, pendingBackup.data));
        closeModal();
        showToast('进度已合并恢复！如想反悔可点「进度备份」撤销', 3600);
        home();
      };
      document.getElementById('bk-overwrite').onclick = (e) => {
        const b = e.currentTarget;
        if (!b.dataset.armed) {
          b.dataset.armed = '1';
          b.textContent = '再点一次确认覆盖（会自动留回退快照）';
          return;
        }
        if (!pendingBackup) return;
        saveSnapshot('覆盖恢复前自动快照');
        replaceStoreData(pendingBackup.data);
        closeModal();
        showToast('已恢复备份！如想反悔可点「进度备份」撤销', 3600);
        home();
      };
    }

    document.getElementById('bk-parse').onclick = () => {
      const box = document.getElementById('bk-preview');
      try {
        renderPreview(parseBackupText(document.getElementById('bk-in').value));
      } catch (err) {
        if (box) box.innerHTML = '<p class="warn" style="margin:8px 0 0;font-size:14px">' + esc(err.message) + '</p>';
      }
    };

    document.getElementById('bk-dl').onclick = () => {
      downloadBackupFile();
      if (currentView === 'home') home();
    };

    const fileInput = document.getElementById('bk-file');
    document.getElementById('bk-up').onclick = () => fileInput && fileInput.click();
    if (fileInput) {
      fileInput.onchange = () => {
        const f = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          const box = document.getElementById('bk-preview');
          try {
            renderPreview(parseBackupText(String(reader.result || '')));
          } catch (err) {
            if (box) box.innerHTML = '<p class="warn" style="margin:8px 0 0;font-size:14px">' + esc(err.message) + '</p>';
          }
        };
        reader.onerror = () => showToast('读取备份文件失败');
        reader.readAsText(f, 'utf-8');
      };
    }

    const undoBtn = document.getElementById('bk-undo');
    if (undoBtn) {
      undoBtn.onclick = () => {
        const s = loadSnapshot();
        if (!s) return;
        replaceStoreData(s.data);
        try { localStorage.removeItem(SNAP_KEY); } catch (e) {}
        closeModal();
        showToast('已还原到操作前的进度！');
        home();
      };
    }

    const bindQuickClear = (id, mode, label) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.onclick = () => {
        if (!btn.dataset.armed) {
          btn.dataset.armed = '1';
          btn.textContent = '再点一次确认清空' + label;
          return;
        }
        const res = clearBothScope({ mode }, label);
        closeModal();
        showToast('已清空' + label + '错题 ' + res.wrong + ' 题、收藏 ' + res.fav + ' 条（可撤销）', 3600);
        home();
      };
    };
    bindQuickClear('bk-clr-month', 'month', '月考');
    bindQuickClear('bk-clr-week', 'week', '周考');
  }

  // ---------- 双端「添加到主屏幕」引导内容 ----------
  function installStepsHtml(tab) {
    let html = '';
    if (isInAppBrowser) {
      html += '<div class="wx-box">⚠️ 你当前正在微信 / 内置浏览器中打开，无法直接添加到桌面。<br>' +
        '请先点右上角 <strong>「…」</strong> → 选择 <strong>「在默认浏览器打开」</strong>（苹果选 Safari，安卓选系统浏览器），再按下方步骤添加！</div>';
    }
    html += '<div class="seg" role="tablist">' +
      [['ios', '苹果 iPhone / iPad'], ['android', '安卓手机'], ['desktop', '电脑']].map(([k, l]) =>
        '<button type="button" role="tab" aria-selected="' + (tab === k) + '" class="' + (tab === k ? 'on' : '') + '" data-instab="' + k + '">' + l + '</button>'
      ).join('') + '</div>';

    if (tab === 'ios') {
      html += '<ol class="steps">' +
        '<li>使用苹果自带的 <strong>Safari 浏览器</strong> 打开本页；</li>' +
        '<li>点击底部的 <strong>「分享」</strong> 图标（iOS 26 / 27 新版布局若没直接看到分享按钮，先点地址栏旁菜单 / <strong>「…」</strong> 再点 <strong>「分享」</strong>）；</li>' +
        '<li>在弹出菜单里向下滑，点 <strong>「添加到主屏幕」</strong>；</li>' +
        '<li>若看到 <strong>「作为网页 App 打开（Open as Web App）」</strong> 开关，请保持<strong>开启</strong>；</li>' +
        '<li>点右上角 <strong>「添加」</strong>，以后从桌面图标打开，断网也能秒开刷题！</li></ol>';
    } else if (tab === 'android') {
      html += '<button type="button" class="btn primary" id="pwa-install-btn"' + (deferredInstallPrompt ? '' : ' hidden') + ' style="margin-bottom:10px">📲 一键安装到桌面</button>';
      html += '<ol class="steps">' +
        '<li><strong>Chrome / Edge 浏览器</strong>：点右上角 <strong>「⋮」</strong> 菜单 → 选 <strong>「安装应用」</strong> 或 <strong>「添加到主屏幕」</strong>；</li>' +
        '<li><strong>华为 / 小米 / OPPO / vivo / 荣耀等自带浏览器</strong>：点底部或右上角菜单 <strong>「≡ / ⋮」</strong> 或工具栏 → 选 <strong>「添加到桌面 / 添加至主屏幕」</strong>；</li>' +
        '<li>按提示确认后，桌面就会出现 BL 图标，地铁弱网也能秒开。</li></ol>' +
        '<div class="tip-box">💡 <strong>温和提醒</strong>：如果添加后桌面没看到图标，通常是系统默认拦截了快捷方式。请到手机「设置 → 应用管理 → 找到该浏览器 → 权限」里开启 <strong>「创建桌面快捷方式」</strong> 权限，再添加一次即可。</div>';
    } else {
      html += '<ol class="steps">' +
        '<li>用 Chrome 或 Edge 打开本页；</li>' +
        '<li>点击地址栏最右侧的 <strong>「安装」</strong> 图标（或在右上角菜单选择「保存和分享 → 安装网页应用」）；</li>' +
        '<li>安装后桌面和开始菜单会出现独立窗口图标，离线也能刷题。</li></ol>';
    }

    html += '<div class="old-warn"><strong>⚠️ 老同学防丢提醒（必看）</strong>' +
      '如果你之前已经在微信或浏览器标签页里背过词，<strong>添加到主屏幕后两边进度可能会分开计算</strong>。建议先点下方按钮复制一份备份口令存到微信，再从桌面图标打开粘贴恢复！' +
      '<div style="margin-top:8px"><button type="button" class="btn sm" data-open-backup="1">📋 先去复制备份口令</button></div></div>';
    return html;
  }

  function triggerNativeInstall() {
    if (!deferredInstallPrompt) return;
    const p = deferredInstallPrompt;
    deferredInstallPrompt = null;
    p.prompt().catch(() => {});
  }

  function openInstallDialog() {
    showModal('添加到主屏幕（离线秒开）', '<div id="dlg-inst">' + installStepsHtml(installTab) + '</div>');
    bindInstallEvents(document.getElementById('dlg-inst'), true);
  }

  function bindInstallEvents(root, inDialog) {
    if (!root) return;
    root.querySelectorAll('[data-instab]').forEach((b) => {
      b.onclick = () => {
        installTab = b.dataset.instab;
        root.innerHTML = installStepsHtml(installTab);
        bindInstallEvents(root, inDialog);
      };
    });
    const pwaBtn = root.querySelector('#pwa-install-btn');
    if (pwaBtn) pwaBtn.onclick = triggerNativeInstall;
    const bkBtn = root.querySelector('[data-open-backup]');
    if (bkBtn) bkBtn.onclick = () => openBackupDialog();
  }

  // ---------- 界面 ----------
  let speakWarned = false;
  function speak(text) {
    if (!('speechSynthesis' in window) || isWeChat) {
      if (!speakWarned) {
        speakWarned = true;
        showToast('当前浏览器不支持朗读，建议在系统浏览器中打开');
      }
      return;
    }
    try {
      const u = new SpeechSynthesisUtterance(
        text.toLowerCase() === text ? text : text.replace(/\b[A-Z]{4,}\b/g, (w) => w.toLowerCase())
      );
      u.lang = 'en-US'; u.rate = 0.9;
      u.onerror = () => {
        if (!speakWarned) {
          speakWarned = true;
          showToast('朗读未能播放，请检查手机静音开关或换系统浏览器');
        }
      };
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch (e) {
      if (!speakWarned) {
        speakWarned = true;
        showToast('当前环境无法播放语音朗读');
      }
    }
  }
  const canSpeak = 'speechSynthesis' in window;
  let currentView = 'home';
  function render(html, viewName) {
    currentView = viewName || '';
    $app.innerHTML = html;
    window.scrollTo(0, 0);
  }
  const star = (id, uk) => {
    const u = normUnitKey(uk) || primaryUnitOfItem(id);
    return '<button type="button" class="star" data-fav="' + esc(id) + '" data-fav-unit="' + esc(u) + '" aria-label="收藏">' + (isStarredInUnit(id, u) ? '★' : '☆') + '</button>';
  };
  const fmt = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const day = (t) => { const d = new Date(t); return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

  const PHASES = { 1: '第一阶段 · 词汇表', 2: '第二阶段 · AE/AV 句子 + 整本词汇', 3: '第三阶段 · AI 句子 + 整本词汇（加考句子中译英）', 4: '总决赛' };

  function shouldRemindBackup() {
    const now = Date.now();
    if (meta.remindSnoozeUntil && now < meta.remindSnoozeUntil) return false;
    const totalPracticed = Object.keys(store.stats).length;
    if (!meta.lastBackupAt) return totalPracticed >= 20 || (meta.practicedSinceBackup || 0) >= 30;
    return now - meta.lastBackupAt > 7 * 86400000 && (meta.practicedSinceBackup || 0) >= 30;
  }

  function home() {
    clearExamTimer();
    const tab = store.prefs.tab === 'week' ? 'week' : 'month';
    const isWeekTab = tab === 'week';
    const tabLabel = isWeekTab ? '周考' : '月考';
    const wrongN = modeWrongCount(tab);
    const favN = modeFavCount(tab);
    const examN = store.exams.filter((e) => (isWeekTab ? typeof e.k === 'string' : typeof e.k === 'number')).length;
    const standalone = isStandalone();
    let html = '<header class="top"><h1>BL 英语练习</h1><p class="sub">按考试场次练习 · 进度保存在本机 · 支持离线使用</p></header>';

    if (shouldRemindBackup()) {
      html += '<div class="banner rem" id="bk-rem"><div class="banner-txt">💡 最近又新练了不少题，花 3 秒复制一份备份口令发给微信，换手机也不怕丢进度。</div>' +
        '<div class="banner-ops"><button type="button" class="banner-btn" id="rem-go">立即备份</button>' +
        '<button type="button" class="banner-x" id="rem-snooze">7天后再说</button></div></div>';
    }

    html += '<div class="tabs" role="tablist">' + [['month', '月考'], ['week', '周考']].map(([v, l]) =>
      '<button type="button" role="tab" aria-selected="' + (tab === v) + '" class="tab' + (tab === v ? ' on' : '') + '" data-tab="' + v + '">' + l + '</button>'
    ).join('') + '</div>';

    if (isWeekTab) {
      html += '<div class="actions three">' +
        '<button type="button" class="btn ghost" data-go="wrong-week"' + (wrongN ? '' : ' disabled') + '>周考错题 <b>' + wrongN + '</b></button>' +
        '<button type="button" class="btn ghost" data-go="fav-week"' + (favN ? '' : ' disabled') + '>周考收藏 <b>' + favN + '</b></button>' +
        '<button type="button" class="btn ghost" data-go="exams-week"' + (examN ? '' : ' disabled') + '>周考记录 <b>' + examN + '</b></button></div>';
    } else {
      html += '<div class="actions">' +
        '<button type="button" class="btn ghost" data-go="wrong-month"' + (wrongN ? '' : ' disabled') + '>月考错题本 <b>' + wrongN + '</b></button>' +
        '<button type="button" class="btn ghost" data-go="mix">多单元混合复习</button>' +
        '<button type="button" class="btn ghost" data-go="fav-month"' + (favN ? '' : ' disabled') + '>月考收藏 <b>' + favN + '</b></button>' +
        '<button type="button" class="btn ghost" data-go="exams-month"' + (examN ? '' : ' disabled') + '>月考记录 <b>' + examN + '</b></button></div>';
    }

    html += '<div class="utils"><button type="button" class="util-btn" data-go="backup">💾 进度备份 / 恢复</button>' +
      (standalone ? '' : '<button type="button" class="util-btn" data-go="install">📲 添加到主屏幕</button>') + '</div>';

    if (!standalone && !meta.installDismissed) {
      html += '<section class="install-card" id="home-inst">' +
        '<div class="install-head">' +
        '<button type="button" class="back" style="padding:4px 0;min-height:36px;text-align:left;flex:1" id="inst-toggle">' +
        '<span class="install-title">📲 ' + (isInAppBrowser ? '微信打开提示：放到桌面离线秒开' : '添加到主屏幕 · 地铁断网也能秒开') + '</span> ' +
        '<span class="sub" style="font-size:12px">' + (installExpanded ? '收起 ▲' : '查看步骤 ▼') + '</span></button>' +
        '<button type="button" class="banner-x" id="inst-dismiss" aria-label="关闭引导">关闭 ×</button></div>' +
        '<div class="install-body" id="home-inst-body"' + (installExpanded ? '' : ' hidden') + '>' + installStepsHtml(installTab) + '</div></section>';
    }

    const card = (u, desc) => {
      const pr = unitProgress(u); const miss = unitMissing(u); const ex = examStats(u.k);
      const pct = pr.total ? Math.round((pr.done / pr.total) * 100) : 0;
      const uw = unitWrongKeys(u.k).length, uf = unitFavIds(u.k).length;
      return '<button type="button" class="unit" data-unit="' + esc(u.k) + '"><div class="u-head"><span class="u-title">' + esc(u.title) + '</span><span class="u-pct">' + (pr.total ? pct + '%' : '') + '</span></div>' +
        '<div class="u-desc">' + esc(desc) + '</div>' +
        (ex.n ? '<div class="u-exam">模拟考 最高 ' + ex.best + ' 分 · 共 ' + ex.n + ' 次</div>' : '') +
        (uw || uf ? '<div class="u-tags">' + (uw ? '<span class="u-tag bad">错题 ' + uw + '</span>' : '') + (uf ? '<span class="u-tag fav">收藏 ' + uf + '</span>' : '') + '</div>' : '') +
        (pr.total ? '<div class="bar"><i style="width:' + pct + '%"></i></div>' : '') +
        (miss.length ? '<div class="u-miss">尚未录入：' + esc(miss.join('、')) + '</div>' : '') + '</button>';
    };
    if (isWeekTab) {
      html += '<p class="sub pad tab-sub">每天一张卷子，考试从本周卷子里出 ' + WEEK_EXAM_N + ' 题（周考错题与收藏与月考完全独立）</p>';
      rev(WEEKS).forEach((w) => {
        const have = w.papers.filter((p) => !paperEmpty(p)).length;
        html += card(w, w.papers.length + ' 张卷子 · 已录入 ' + have + ' 张');
      });
      if (!WEEKS.length) html += '<p class="note">还没有周考题库。</p>';
    } else {
      let phase = 0;
      UNITS.forEach((u) => {
        if (u.phase !== phase) { phase = u.phase; html += '<h2 class="phase">' + esc(PHASES[phase]) + '</h2>'; }
        html += card(u, u.desc);
      });
    }
    html += '<footer class="foot"><span>题库版本 ' + esc(D.version) + '</span>' +
      '<button type="button" class="link" data-go="backup">备份与恢复</button>' +
      '<button type="button" class="link" data-go="install">桌面安装说明</button>' +
      (wrongN + favN ? '<button type="button" class="link" id="clr-tab-both">清空' + tabLabel + '错题和收藏</button>' : '') +
      '<button type="button" class="link" data-go="reset">清空做题记录</button></footer>';
    render(html, 'home');

    const clrTab = document.getElementById('clr-tab-both');
    if (clrTab) {
      clrTab.onclick = () => {
        if (!clrTab.dataset.armed) {
          clrTab.dataset.armed = '1';
          clrTab.textContent = '再点一次清空全部' + tabLabel + '错题和收藏（可撤销）';
          clrTab.classList.add('danger');
          return;
        }
        const res = clearBothScope({ mode: tab }, tabLabel);
        showToast('已清空' + tabLabel + '错题 ' + res.wrong + ' 题、收藏 ' + res.fav + ' 条（可在备份页撤销）', 3600);
        home();
      };
    }

    const remGo = document.getElementById('rem-go');
    if (remGo) remGo.onclick = () => openBackupDialog();
    const remSnooze = document.getElementById('rem-snooze');
    if (remSnooze) remSnooze.onclick = () => {
      meta.remindSnoozeUntil = Date.now() + 7 * 86400000;
      saveMeta();
      const el = document.getElementById('bk-rem');
      if (el) el.remove();
    };
    const instToggle = document.getElementById('inst-toggle');
    if (instToggle) instToggle.onclick = () => {
      installExpanded = !installExpanded;
      home();
    };
    const instDismiss = document.getElementById('inst-dismiss');
    if (instDismiss) instDismiss.onclick = () => {
      meta.installDismissed = true;
      saveMeta();
      const el = document.getElementById('home-inst');
      if (el) el.remove();
      showToast('已隐藏引导，随时可点上方「添加到主屏幕」再看');
    };
    bindInstallEvents(document.getElementById('home-inst-body'), false);
  }

  function unitSheet(k) {
    const u = UNITS[k - 1]; if (!u) return home();
    const uk = normUnitKey(k);
    const uw = unitWrongKeys(uk).length, uf = unitFavIds(uk).length;
    const pref = Object.assign({ types: unitTypes(u), mixVocab: u.phase >= 2 && u.phase < 4, books: u.books || [], count: 20, weak: false }, store.prefs['u' + k] || {});
    const miss = unitMissing(u);
    let html = '<header class="bar-top"><button type="button" class="back" data-go="home">‹ 返回</button><h1>' + esc(u.title) + '</h1></header>';
    html += '<p class="sub pad">' + esc(u.desc) + '</p>';
    html += '<div class="unit-tools">' +
      '<button type="button" class="btn ghost" id="u-wrong"' + (uw ? '' : ' disabled') + '>本单元错题本 <b>' + uw + '</b></button>' +
      '<button type="button" class="btn ghost" id="u-fav"' + (uf ? '' : ' disabled') + '>本单元收藏 <b>' + uf + '</b></button></div>';
    if (uw + uf > 0) {
      html += '<button type="button" class="btn sm wide danger" id="u-clr-both">🗑️ 一键清空本单元错题和收藏</button>';
    }
    if (miss.length) html += '<p class="note pad">尚未录入：' + esc(miss.join('、')) + '。录入后会自动出现在练习里。</p>';
    html += '<form id="opt" class="card">';
    html += '<div class="field"><div class="label">题型</div><div class="chips">' + unitTypes(u).map((t) => chip('type', t, TYPES[t].label, pref.types.includes(t))).join('') + '</div></div>';
    if (u.phase === 2) html += '<div class="field"><div class="label">句子范围</div><div class="chips">' + ['AE', 'AV'].map((b) => chip('book', b, b, pref.books.includes(b))).join('') + '</div></div>';
    if (u.phase === 2 || u.phase === 3) html += '<label class="switch"><input type="checkbox" name="mix"' + (pref.mixVocab ? ' checked' : '') + '><span>混入整本词汇（优先出常错的词）</span></label>';
    html += '<div class="field"><div class="label">题数</div><div class="chips">' + [10, 20, 50, 0].map((n) => radio('count', n, n ? n + ' 题' : '全部', pref.count === n)).join('') + '</div></div>';
    html += '<label class="switch"><input type="checkbox" name="weak"' + (pref.weak ? ' checked' : '') + '><span>薄弱词优先（错得最多的先出）</span></label>';
    html += '<p class="count" id="cnt"></p>';
    html += '<button type="submit" class="btn primary">开始练习</button></form>';
    html += '<button type="button" class="btn ghost wide" data-browse="' + esc(k) + '">浏览本单元全部内容</button>';
    const ex = examStats(k);
    html += '<div class="card"><div class="label">模拟考试</div><p class="sub">不限时，中途不显示对错，交卷后出分数。' + (ex.n ? '已考 ' + ex.n + ' 次，最高 ' + ex.best + ' 分。' : '') + '</p>' +
      '<div class="field"><div class="chips">' + [20, 50, 100].map((n) => radio('exn', n, n + ' 题', n === 50)).join('') + '</div></div>' +
      '<label class="switch"><input type="checkbox" id="exweak"><span>薄弱词优先（多抽常错的题）</span></label>' +
      '<button type="button" class="btn primary" id="exam">开始模拟考试</button></div>';
    render(html, 'unit');
    document.getElementById('u-wrong').onclick = () => wrongBook({ unitKey: uk, back: () => unitSheet(k) });
    document.getElementById('u-fav').onclick = () => favBook({ unitKey: uk, back: () => unitSheet(k) });
    const clrBoth = document.getElementById('u-clr-both');
    if (clrBoth) {
      clrBoth.onclick = () => {
        if (!clrBoth.dataset.armed) {
          clrBoth.dataset.armed = '1';
          clrBoth.textContent = '再点一次确认清空「' + u.title + '」的错题和收藏（可撤销）';
          return;
        }
        const res = clearBothScope({ unitKey: uk }, u.title);
        showToast('已清空「' + u.title + '」错题 ' + res.wrong + ' 题、收藏 ' + res.fav + ' 条（可在备份页撤销）', 3600);
        unitSheet(k);
      };
    }
    document.getElementById('exam').onclick = (e) => {
      if (startExam(k, +document.querySelector('input[name="exn"]:checked').value, document.getElementById('exweak').checked) === false) {
        e.currentTarget.textContent = '这个单元还没有录入题目';
      }
    };
    const form = document.getElementById('opt');
    const read = () => {
      const fd = new FormData(form);
      return { types: fd.getAll('type'), books: u.phase === 2 ? fd.getAll('book') : u.books, mixVocab: !!fd.get('mix'), count: +fd.get('count'), weak: !!fd.get('weak') };
    };
    const upd = () => {
      const o = read(); const n = keysFor(unitContent(u, o), o.types).length;
      document.getElementById('cnt').textContent = '本次可练 ' + n + ' 道题';
    };
    form.addEventListener('change', upd); upd();
    form.addEventListener('submit', (e) => {
      e.preventDefault(); const o = read();
      store.prefs['u' + k] = o; save();
      const c = unitContent(u, o);
      const keys = keysFor(c, o.types);
      if (!keys.length) { document.getElementById('cnt').innerHTML = '<span class="warn">没有可练的题，请至少选一种题型</span>'; return; }
      let session;
      if (u.phase >= 2 && c.words.length && c.sents.length) {
        const core = keysFor({ words: [], sents: c.sents }, o.types);
        const extra = keysFor({ words: c.words, sents: [] }, o.types);
        const n1 = o.count ? Math.min(core.length, Math.ceil(o.count * 0.6)) : 0;
        session = buildSession(core, n1, o.weak).concat(buildSession(extra, o.count ? o.count - n1 : 0, o.weak));
        session = o.weak ? byWeak(session) : shuffle(session);
      } else session = buildSession(keys, o.count, o.weak);
      startQuiz(session, u.title, () => unitSheet(k), { unitKey: uk });
    });
  }
  const openUnit = (k) => (typeof k === 'number' ? unitSheet(k) : weekSheet(k));

  function weekSheet(k) {
    const u = unitOf(k); if (!u) return home();
    const uk = normUnitKey(k);
    const uw = unitWrongKeys(uk).length, uf = unitFavIds(uk).length;
    const types = unitTypes(u);
    const ready = u.papers.filter((p) => !paperEmpty(p));
    const dayKeys = (p) => keysFor(unitContent(u, { papers: [p.n] }), types);
    let html = '<header class="bar-top"><button type="button" class="back" data-go="home">‹ 返回</button><h1>' + esc(u.title) + '</h1></header>';
    html += '<div class="unit-tools">' +
      '<button type="button" class="btn ghost" id="u-wrong"' + (uw ? '' : ' disabled') + '>本次周考错题 <b>' + uw + '</b></button>' +
      '<button type="button" class="btn ghost" id="u-fav"' + (uf ? '' : ' disabled') + '>本次周考收藏 <b>' + uf + '</b></button></div>';
    if (uw + uf > 0) {
      html += '<button type="button" class="btn sm wide danger" id="u-clr-both">🗑️ 一键清空本次周考错题和收藏</button>';
    }
    html += '<h2 class="phase">按天考试 · 选完马上看对错和中文</h2>';
    u.papers.forEach((p) => {
      const n = dayKeys(p).length, st = dayStats(k, p.n);
      const dw = unitWrongKeys(uk, p.n).length, df = unitFavIds(uk, p.n).length;
      html += '<button type="button" class="unit" data-day="' + p.n + '"' + (n ? '' : ' disabled') + '><div class="u-head"><span class="u-title">' + esc(p.title) + '</span><span class="rec-score">' + (st.n ? '最高 ' + st.best + ' 分' : '') + '</span></div>' +
        '<div class="u-desc">' + (n ? n + ' 题' + (st.n ? ' · 考了 ' + st.n + ' 次' : '') : '尚未录入') + '</div>' +
        (dw || df ? '<div class="u-tags">' + (dw ? '<span class="u-tag bad">错题 ' + dw + '</span>' : '') + (df ? '<span class="u-tag fav">收藏 ' + df + '</span>' : '') + '</div>' : '') + '</button>';
    });
    const total = keysFor(unitContent(u), types).length, ex = examStats(k);
    html += '<h2 class="phase">模拟考试 · 交卷后才出分数</h2><div class="card">';
    if (!ready.length) html += '<p class="sub">卷子录入后就能考。</p></div>';
    else {
      const m = Math.min(WEEK_EXAM_N, total);
      html += '<p class="sub">从' + (ready.length < u.papers.length ? '已录入的 ' + ready.length + ' 张' : '全部 ' + u.papers.length + ' 张') + '卷子里抽 ' + m + ' 题' +
        (total < WEEK_EXAM_N ? '（现在一共只有 ' + total + ' 题，录满后是 ' + WEEK_EXAM_N + ' 题）' : '') + '，每题只出一次，不限时。' + (ex.n ? '已考 ' + ex.n + ' 次，最高 ' + ex.best + ' 分。' : '') + '</p>' +
        '<label class="switch"><input type="checkbox" id="exweak"><span>薄弱题优先（多抽常错的题）</span></label>' +
        '<button type="button" class="btn primary" id="exam">开始模拟考试</button></div>';
    }
    if (ready.length) html += '<button type="button" class="btn ghost wide" data-browse="' + esc(k) + '">浏览全部卷子内容</button>';
    render(html, 'week');
    document.getElementById('u-wrong').onclick = () => wrongBook({ unitKey: uk, back: () => weekSheet(k) });
    document.getElementById('u-fav').onclick = () => favBook({ unitKey: uk, back: () => weekSheet(k) });
    const clrBoth = document.getElementById('u-clr-both');
    if (clrBoth) {
      clrBoth.onclick = () => {
        if (!clrBoth.dataset.armed) {
          clrBoth.dataset.armed = '1';
          clrBoth.textContent = '再点一次确认清空「' + u.title + '」的错题和收藏（可撤销）';
          return;
        }
        const res = clearBothScope({ unitKey: uk }, u.title);
        showToast('已清空「' + u.title + '」错题 ' + res.wrong + ' 题、收藏 ' + res.fav + ' 条（可在备份页撤销）', 3600);
        weekSheet(k);
      };
    }
    const b = document.getElementById('exam');
    if (b) b.onclick = () => startExam(k, WEEK_EXAM_N, document.getElementById('exweak').checked);
    document.querySelectorAll('[data-day]').forEach((el) => (el.onclick = () => {
      const p = u.papers.find((x) => x.n === +el.dataset.day);
      startQuiz(dayKeys(p), u.title + ' ' + p.title, () => weekSheet(k), { unitKey: uk, record: { k, day: p.n, title: u.title + ' ' + p.title } });
    }));
  }

  const chip = (name, v, label, on) => '<label class="chip"><input type="checkbox" name="' + esc(name) + '" value="' + esc(v) + '"' + (on ? ' checked' : '') + '><span>' + esc(label) + '</span></label>';
  const radio = (name, v, label, on) => '<label class="chip"><input type="radio" name="' + esc(name) + '" value="' + esc(v) + '"' + (on ? ' checked' : '') + '><span>' + esc(label) + '</span></label>';

  function mixSheet() {
    let html = '<header class="bar-top"><button type="button" class="back" data-go="home">‹ 返回</button><h1>混合复习</h1></header><form id="mix" class="card">';
    html += '<div class="field"><div class="label">选择单元</div><div class="chips">' + UNITS.slice(0, 24).map((u) => chip('unit', u.k, '第' + u.k + '次', false)).join('') + '</div></div>';
    html += '<div class="field"><div class="label">题型</div><div class="chips">' + Object.keys(TYPES).filter((t) => t !== 's_par').map((t) => chip('type', t, TYPES[t].label, t !== 's_c2e')).join('') + '</div></div>';
    html += '<div class="field"><div class="label">题数</div><div class="chips">' + [20, 50, 100].map((n) => radio('count', n, n + ' 题', n === 50)).join('') + '</div></div>';
    html += '<label class="switch"><input type="checkbox" name="weak"><span>薄弱词优先（错得最多的先出）</span></label>';
    html += '<p class="count" id="cnt"></p><button type="submit" class="btn primary">开始</button></form>';
    render(html, 'mix');
    const form = document.getElementById('mix');
    const keysNow = () => {
      const fd = new FormData(form); const types = fd.getAll('type'); const set = new Set();
      fd.getAll('unit').forEach((k) => { const u = UNITS[k - 1]; keysFor(unitContent(u, { books: u.books }), types.filter((t) => t !== 's_c2e' || u.zh2enSent)).forEach((x) => set.add(x)); });
      return { keys: [...set], count: +fd.get('count'), weak: !!fd.get('weak') };
    };
    form.addEventListener('change', () => { document.getElementById('cnt').textContent = '共 ' + keysNow().keys.length + ' 道题可选'; });
    form.addEventListener('submit', (e) => {
      e.preventDefault(); const r = keysNow();
      if (!r.keys.length) { document.getElementById('cnt').innerHTML = '<span class="warn">请先选择单元和题型</span>'; return; }
      startQuiz(buildSession(r.keys, r.count, r.weak), '混合复习', mixSheet);
    });
  }

  function wrongBook(opts) {
    opts = opts || {};
    const singleUk = normUnitKey(opts.unitKey);
    const mode = opts.mode || (singleUk ? (isWeekUnitKey(singleUk) ? 'week' : 'month') : (store.prefs.tab === 'week' ? 'week' : 'month'));
    const modeLabel = mode === 'week' ? '周考' : '月考';
    const backFn = typeof opts.back === 'function' ? opts.back : home;
    const filterUnit = singleUk ? '' : normUnitKey(opts.filterUnit);
    const dayFilter = singleUk && isWeekUnitKey(singleUk) ? Number(opts.day || 0) : 0;

    let groups = [];
    let filterHtml = '';
    let title = '';
    let scopeLabel = '';
    let clearOpts = {};

    if (singleUk) {
      const u = unitOf(/^\d+$/.test(singleUk) ? +singleUk : singleUk);
      const allUnitKeys = unitWrongKeys(singleUk);
      if (!allUnitKeys.length) return backFn();
      const keys = dayFilter ? unitWrongKeys(singleUk, dayFilter) : allUnitKeys;
      if (!keys.length) return wrongBook({ unitKey: singleUk, day: 0, back: backFn });
      title = unitTitleOf(singleUk) + ' · 错题本';
      scopeLabel = unitTitleOf(singleUk) + (dayFilter ? '第' + dayFilter + '天' : '');
      clearOpts = { unitKey: singleUk, day: dayFilter };
      groups = [{ uk: singleUk, title: '', keys }];
      if (u && u.weekly) {
        const days = [...new Set(allUnitKeys.map((k) => itemDayNum(k.slice(6))).filter(Boolean))].sort((a, b) => a - b);
        if (days.length > 1) {
          filterHtml = '<div class="filter-row">' +
            '<button type="button" class="fchip' + (!dayFilter ? ' on' : '') + '" data-wfday="0">全部 (' + allUnitKeys.length + ')</button>' +
            days.map((d) => '<button type="button" class="fchip' + (dayFilter === d ? ' on' : '') + '" data-wfday="' + d + '">第' + d + '天 (' + unitWrongKeys(singleUk, d).length + ')</button>').join('') +
            '</div>';
        }
      }
    } else {
      const allGroups = modeWrongEntries(mode);
      if (!allGroups.length) return backFn();
      const activeUk = filterUnit && allGroups.some((g) => g.uk === filterUnit) ? filterUnit : '';
      groups = activeUk ? allGroups.filter((g) => g.uk === activeUk) : allGroups;
      title = modeLabel + '错题本';
      scopeLabel = activeUk ? unitTitleOf(activeUk) : '全部' + modeLabel;
      clearOpts = activeUk ? { unitKey: activeUk } : { mode };
      if (allGroups.length > 1) {
        const totalAll = allGroups.reduce((s, g) => s + g.keys.length, 0);
        filterHtml = '<div class="filter-row">' +
          '<button type="button" class="fchip' + (!activeUk ? ' on' : '') + '" data-wfu="">全部' + modeLabel + ' (' + totalAll + ')</button>' +
          allGroups.map((g) => '<button type="button" class="fchip' + (activeUk === g.uk ? ' on' : '') + '" data-wfu="' + esc(g.uk) + '">' + esc(g.title) + ' (' + g.keys.length + ')</button>').join('') +
          '</div>';
      }
    }

    const flatKeys = [];
    const unitKeyMap = {};
    groups.forEach((g) => g.keys.forEach((k) => { flatKeys.push(k); unitKeyMap[k] = g.uk; }));
    const totalCount = flatKeys.length;
    const reopen = () => wrongBook({ unitKey: singleUk, mode, filterUnit, day: dayFilter, back: backFn });

    let html = '<header class="bar-top"><button type="button" class="back" id="wb-back">‹ 返回</button><h1>' + esc(title) + '</h1></header>';
    html += '<p class="sub pad">共 ' + totalCount + ' 题（各单元独立，不与' + (mode === 'week' ? '月考' : '周考') + '混合）。连续答对 2 次自动移出。</p>';
    html += filterHtml;
    html += '<div class="book-ops"><button type="button" class="btn primary" id="go">练习当前 ' + totalCount + ' 道错题</button>' +
      '<button type="button" class="btn sm danger" id="wb-clr">🗑️ 一键清空' + esc(scopeLabel) + '错题本</button></div><div class="list">';

    groups.forEach((g) => {
      if (g.title && groups.length > 1) html += '<h2 class="phase">' + esc(g.title) + '（' + g.keys.length + ' 题）</h2>';
      g.keys.forEach((k) => {
        const it = items[k.slice(6)];
        const tMeta = TYPES[k.slice(0, 5)];
        html += '<div class="row"><div class="row-head"><div class="row-en">' + esc(it.en) + '</div>' + star(it.id, g.uk) + '</div><div class="row-zh">' + esc(it.zh) + '</div><div class="row-meta">' + esc(tMeta ? tMeta.label : '') + ' · 错 ' + stat(k).wrong + ' 次 · ' + esc(it.src) + '</div></div>';
      });
    });
    render(html + '</div>', 'wrong');
    document.getElementById('wb-back').onclick = backFn;
    document.getElementById('go').onclick = () => startQuiz(buildSession(flatKeys, 0), title, reopen, { unitKey: singleUk || filterUnit, unitKeyMap });
    const clrBtn = document.getElementById('wb-clr');
    clrBtn.onclick = () => {
      if (!clrBtn.dataset.armed) {
        clrBtn.dataset.armed = '1';
        clrBtn.textContent = '再点一次确认清空「' + scopeLabel + '」错题（可在备份页撤销）';
        return;
      }
      const n = clearWrongScope(clearOpts, scopeLabel);
      showToast('已清空「' + scopeLabel + '」错题 ' + n + ' 题（可在「进度备份」撤销）', 3600);
      if (singleUk && dayFilter && unitWrongKeys(singleUk).length) wrongBook({ unitKey: singleUk, day: 0, back: backFn });
      else if (!singleUk && filterUnit && modeWrongCount(mode)) wrongBook({ mode, back: backFn });
      else backFn();
    };
    document.querySelectorAll('[data-wfday]').forEach((b) => (b.onclick = () => wrongBook({ unitKey: singleUk, day: +b.dataset.wfday, back: backFn })));
    document.querySelectorAll('[data-wfu]').forEach((b) => (b.onclick = () => wrongBook({ mode, filterUnit: b.dataset.wfu, back: backFn })));
  }

  function browse(k) {
    const u = unitOf(k); if (!u) return home();
    const uk = normUnitKey(k);
    const c = unitContent(u, { books: u.books, mixVocab: false });
    let html = '<header class="bar-top"><button type="button" class="back" data-unit="' + esc(k) + '">‹ 返回</button><h1>' + esc(u.title) + ' 内容</h1></header><div class="list">';
    const sec = (title, ids) => {
      if (!ids.length) return;
      html += '<h2 class="phase">' + esc(title) + '（' + ids.length + '）</h2>';
      ids.forEach((id) => {
        const it = items[id];
        const sp = canSpeak && it.kind !== 'mcq';
        html += '<div class="row"><div class="row-head"><div class="row-en">' +
          (sp ? '<button type="button" class="say" aria-label="朗读" data-say="' + esc(it.en) + '">🔊</button>' : '') +
          esc(it.en) + '</div>' + star(id, uk) + '</div>' +
          (it.kind === 'mcq' ? (it.qzh ? '<div class="row-zh">' + esc(it.qzh) + '</div>' : '') + '<div class="row-meta">' + it.options.map((o, j) => 'ABCD'[j] + '. ' + esc(o)).join('<br>') + '</div>' : '') +
          '<div class="row-zh">' + esc(it.zh) + '</div>' +
          (it.explain ? '<div class="row-meta">' + esc(it.explain) + '</div>' : '') +
          '<div class="row-meta">' + esc(it.src) + '</div></div>';
      });
    };
    if (u.weekly) u.papers.forEach((p) => { sec(p.title + ' · 单词', p.words); sec(p.title + ' · 句子', p.sents); sec(p.title + ' · 原题', p.mcqs); });
    else { sec('单词', c.words); sec('句子', c.sents); }
    if (!c.words.length && !c.sents.length && !(c.mcqs || []).length) html += '<p class="note pad">这个单元的资料还没录入。</p>';
    render(html + '</div>', 'browse');
  }

  function favBook(opts) {
    opts = opts || {};
    const singleUk = normUnitKey(opts.unitKey);
    const mode = opts.mode || (singleUk ? (isWeekUnitKey(singleUk) ? 'week' : 'month') : (store.prefs.tab === 'week' ? 'week' : 'month'));
    const modeLabel = mode === 'week' ? '周考' : '月考';
    const backFn = typeof opts.back === 'function' ? opts.back : home;
    const filterUnit = singleUk ? '' : normUnitKey(opts.filterUnit);
    const dayFilter = singleUk && isWeekUnitKey(singleUk) ? Number(opts.day || 0) : 0;

    let groups = [];
    let filterHtml = '';
    let title = '';
    let scopeLabel = '';
    let clearOpts = {};

    if (singleUk) {
      const u = unitOf(/^\d+$/.test(singleUk) ? +singleUk : singleUk);
      const allUnitIds = unitFavIds(singleUk);
      if (!allUnitIds.length) return backFn();
      const ids = dayFilter ? unitFavIds(singleUk, dayFilter) : allUnitIds;
      if (!ids.length) return favBook({ unitKey: singleUk, day: 0, back: backFn });
      title = unitTitleOf(singleUk) + ' · 收藏';
      scopeLabel = unitTitleOf(singleUk) + (dayFilter ? '第' + dayFilter + '天' : '');
      clearOpts = { unitKey: singleUk, day: dayFilter };
      groups = [{ uk: singleUk, title: '', ids }];
      if (u && u.weekly) {
        const days = [...new Set(allUnitIds.map((id) => itemDayNum(id)).filter(Boolean))].sort((a, b) => a - b);
        if (days.length > 1) {
          filterHtml = '<div class="filter-row">' +
            '<button type="button" class="fchip' + (!dayFilter ? ' on' : '') + '" data-ffday="0">全部 (' + allUnitIds.length + ')</button>' +
            days.map((d) => '<button type="button" class="fchip' + (dayFilter === d ? ' on' : '') + '" data-ffday="' + d + '">第' + d + '天 (' + unitFavIds(singleUk, d).length + ')</button>').join('') +
            '</div>';
        }
      }
    } else {
      const allGroups = modeFavEntries(mode);
      if (!allGroups.length) return backFn();
      const activeUk = filterUnit && allGroups.some((g) => g.uk === filterUnit) ? filterUnit : '';
      groups = activeUk ? allGroups.filter((g) => g.uk === activeUk) : allGroups;
      title = modeLabel + '收藏';
      scopeLabel = activeUk ? unitTitleOf(activeUk) : '全部' + modeLabel;
      clearOpts = activeUk ? { unitKey: activeUk } : { mode };
      if (allGroups.length > 1) {
        const totalAll = allGroups.reduce((s, g) => s + g.ids.length, 0);
        filterHtml = '<div class="filter-row">' +
          '<button type="button" class="fchip' + (!activeUk ? ' on' : '') + '" data-ffu="">全部' + modeLabel + ' (' + totalAll + ')</button>' +
          allGroups.map((g) => '<button type="button" class="fchip' + (activeUk === g.uk ? ' on' : '') + '" data-ffu="' + esc(g.uk) + '">' + esc(g.title) + ' (' + g.ids.length + ')</button>').join('') +
          '</div>';
      }
    }

    const totalCount = groups.reduce((s, g) => s + g.ids.length, 0);
    const reopen = () => favBook({ unitKey: singleUk, mode, filterUnit, day: dayFilter, back: backFn });

    let html = '<header class="bar-top"><button type="button" class="back" id="fb-back">‹ 返回</button><h1>' + esc(title) + '</h1></header>';
    html += '<p class="sub pad">共 ' + totalCount + ' 条（各单元独立，不与' + (mode === 'week' ? '月考' : '周考') + '混合）。点 ★ 取消本单元收藏。</p>';
    html += filterHtml;
    html += '<div class="book-ops"><button type="button" class="btn primary" id="go">练习当前 ' + totalCount + ' 条收藏</button>' +
      '<button type="button" class="btn sm danger" id="fb-clr">🗑️ 一键清空' + esc(scopeLabel) + '收藏</button></div><div class="list">';

    groups.forEach((g) => {
      if (g.title && groups.length > 1) html += '<h2 class="phase">' + esc(g.title) + '（' + g.ids.length + ' 条）</h2>';
      g.ids.forEach((id) => {
        const it = items[id];
        html += '<div class="row"><div class="row-head"><div class="row-en">' + esc(it.en) + '</div>' + star(id, g.uk) + '</div><div class="row-zh">' + esc(it.zh) + '</div><div class="row-meta">' + esc(it.src) + '</div></div>';
      });
    });
    render(html + '</div>', 'fav');
    document.getElementById('fb-back').onclick = backFn;
    document.getElementById('go').onclick = () => {
      const keys = [];
      const unitKeyMap = {};
      groups.forEach((g) => {
        g.ids.filter((id) => isStarredInUnit(id, g.uk)).forEach((id) => {
          const it = items[id];
          const ks = it.kind === 'word' ? ['w_e2c|' + id, 'w_c2e|' + id] : it.kind === 'mcq' ? ['q_mcq|' + id] : ['s_e2c|' + id];
          ks.forEach((k) => { keys.push(k); unitKeyMap[k] = g.uk; });
        });
      });
      if (keys.length) startQuiz(buildSession(keys, 0), title, reopen, { unitKey: singleUk || filterUnit, unitKeyMap });
    };
    const clrBtn = document.getElementById('fb-clr');
    clrBtn.onclick = () => {
      if (!clrBtn.dataset.armed) {
        clrBtn.dataset.armed = '1';
        clrBtn.textContent = '再点一次确认清空「' + scopeLabel + '」收藏（可在备份页撤销）';
        return;
      }
      const n = clearFavScope(clearOpts, scopeLabel);
      showToast('已清空「' + scopeLabel + '」收藏 ' + n + ' 条（可在「进度备份」撤销）', 3600);
      if (singleUk && dayFilter && unitFavIds(singleUk).length) favBook({ unitKey: singleUk, day: 0, back: backFn });
      else if (!singleUk && filterUnit && modeFavCount(mode)) favBook({ mode, back: backFn });
      else backFn();
    };
    document.querySelectorAll('[data-ffday]').forEach((b) => (b.onclick = () => favBook({ unitKey: singleUk, day: +b.dataset.ffday, back: backFn })));
    document.querySelectorAll('[data-ffu]').forEach((b) => (b.onclick = () => favBook({ mode, filterUnit: b.dataset.ffu, back: backFn })));
  }

  // ---------- 模拟考试 ----------
  const WEEK_EXAM_N = 30;
  function dayStats(k, d) {
    const r = store.exams.filter((e) => e.k === k && e.day === d);
    return { n: r.length, best: r.length ? Math.max(...r.map((e) => e.score)) : 0 };
  }
  function mcqCard(it) {
    return '<div class="card ans"><div class="row-en">' + esc(it.en) + '</div>' + (it.qzh ? '<div class="row-zh">' + esc(it.qzh) + '</div>' : '') +
      '<div class="row-pick ok">正确答案：' + esc(it.answer) + (it.optzh[it.answer] ? '<br>' + esc(it.optzh[it.answer]) : '') + '</div>' +
      (it.explain ? '<div class="row-zh">' + esc(it.explain) + '</div>' : '') + '<div class="row-meta">' + esc(it.src) + '</div></div>';
  }
  function examStats(k) {
    const r = store.exams.filter((e) => e.k === k && !e.day);
    return { n: r.length, best: r.length ? Math.max(...r.map((e) => e.score)) : 0 };
  }
  function pick(keys, m, weak) {
    const out = [], rest = [], seen = new Set();
    (weak ? byWeak(keys) : shuffle(keys)).forEach((key) => { const id = key.slice(6); if (seen.has(id)) rest.push(key); else { seen.add(id); out.push(key); } });
    return out.concat(rest).slice(0, m);
  }
  function examKeys(u, n, weak) {
    const c = unitContent(u, { books: u.books, mixVocab: u.phase >= 2 && u.phase < 4 });
    const types = unitTypes(u);
    if (u.phase >= 2 && u.phase < 4 && c.words.length && c.sents.length) {
      const core = keysFor({ words: [], sents: c.sents }, types), extra = keysFor({ words: c.words, sents: [] }, types);
      const n1 = Math.min(core.length, Math.ceil(n * 0.6));
      return shuffle(pick(core, n1, weak).concat(pick(extra, n - n1, weak)));
    }
    return shuffle(pick(keysFor(c, types), n, weak));
  }

  let X = null;
  let examAdvanceTimer = null;
  function clearExamTimer() {
    if (examAdvanceTimer !== null) {
      clearTimeout(examAdvanceTimer);
      examAdvanceTimer = null;
    }
  }

  function startExam(k, n, weak) {
    const u = unitOf(k); if (!u) return false;
    const qs = examKeys(u, n, weak).map(makeQuestion).filter(Boolean);
    if (!qs.length) return false;
    clearExamTimer();
    X = { k, unitKey: normUnitKey(k), weak, title: u.title + ' 模拟考' + (weak ? '（薄弱词）' : ''), qs, picks: qs.map(() => null), i: 0, start: Date.now() };
    examQ();
  }
  function examQ() {
    if (!X) return;
    const q = X.qs[X.i], n = X.qs.length, done = X.picks.filter((p) => p !== null).length;
    let html = '<header class="bar-top"><button type="button" class="back" id="xquit">‹ 退出</button><h1>' + esc(X.title) + '</h1><span class="prog">' + done + '/' + n + '</span></header>';
    html += '<div class="bar thin"><i style="width:' + (done / n) * 100 + '%"></i></div>';
    html += '<div class="q card"><div class="q-type"><span>第 ' + (X.i + 1) + ' / ' + n + ' 题 · ' + esc(TYPES[q.type].label) + '</span>' + star(q.it.id, X.unitKey) + '</div><div class="q-prompt ' + (q.it.kind !== 'word' ? 'long' : '') + '">' + esc(q.prompt) +
      (q.promptEn && canSpeak ? ' <button type="button" class="say" aria-label="朗读" data-say="' + esc(q.it.en) + '">🔊</button>' : '') + '</div></div><div class="opts">';
    q.options.forEach((o, j) => { html += '<button type="button" class="opt ' + (q.it.kind !== 'word' ? 'long' : '') + (X.picks[X.i] === j ? ' sel' : '') + '" data-xopt="' + j + '"><span class="k">' + 'ABCD'[j] + '</span><span>' + esc(o) + '</span></button>'; });
    html += '</div><div class="xnav"><button type="button" class="btn" data-xgo="' + (X.i - 1) + '"' + (X.i ? '' : ' disabled') + '>上一题</button>' +
      (X.i < n - 1 ? '<button type="button" class="btn" data-xgo="' + (X.i + 1) + '">下一题</button>' : '<button type="button" class="btn primary xsubmit">交卷</button>') + '</div>';
    html += '<div class="label pad">答题卡（已答 ' + done + ' / ' + n + '）</div><div class="sheet">' +
      X.qs.map((_, j) => '<button type="button" class="cell' + (X.picks[j] !== null ? ' done' : '') + (j === X.i ? ' cur' : '') + '" data-xgo="' + j + '">' + (j + 1) + '</button>').join('') + '</div>';
    html += '<button type="button" class="btn ghost wide xsubmit">交卷</button>';
    render(html, 'exam');
    document.getElementById('xquit').onclick = (e) => {
      const b = e.currentTarget;
      if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = '再点一次退出（不计分）'; b.classList.add('warn'); return; }
      clearExamTimer();
      const k = X.k; X = null; openUnit(k);
    };
    document.querySelectorAll('.xsubmit').forEach((b) => (b.onclick = () => {
      const miss = X.picks.filter((p) => p === null).length;
      if (miss && !b.dataset.armed) { b.dataset.armed = '1'; b.textContent = '还有 ' + miss + ' 题没答，再点一次交卷'; b.classList.add('danger'); return; }
      submitExam();
    }));
  }
  function examPick(j) {
    if (!X) return;
    clearExamTimer();
    const x = X;
    const fromIdx = x.i;
    x.picks[fromIdx] = j;
    if (fromIdx < x.qs.length - 1) {
      examQ();
      examAdvanceTimer = setTimeout(() => {
        examAdvanceTimer = null;
        if (X === x && x.i === fromIdx && x.picks[fromIdx] === j) {
          x.i = fromIdx + 1;
          examQ();
        }
      }, 250);
    } else examQ();
  }
  function submitExam() {
    if (!X) return;
    clearExamTimer();
    const x = X; X = null;
    const prev = examStats(x.k);
    let right = 0; const wrong = [];
    x.qs.forEach((q, j) => {
      const p = x.picks[j]; const ok = p !== null && q.options[p] === q.answer;
      const s = Object.assign({ right: 0, wrong: 0, streak: 0 }, store.stats[q.key]);
      if (ok) {
        right++; s.right++; s.streak++;
        if (s.streak >= 2) clearMasteredFromWrong(q.key);
      } else {
        s.wrong++; s.streak = 0; wrong.push({ q, pick: p });
        recordWrongInUnit(q.key, x.unitKey);
      }
      s.t = Date.now(); store.stats[q.key] = s;
    });
    const rec = { k: x.k, weak: !!x.weak, title: x.title, t: Date.now(), n: x.qs.length, right, score: Math.round((right / x.qs.length) * 100), secs: Math.round((Date.now() - x.start) / 1000) };
    store.exams.push(rec);
    if (store.exams.length > 200) store.exams.splice(0, store.exams.length - 200);
    save();
    bumpPracticed(x.qs.length);
    examResult(rec, wrong, prev);
  }
  function examResult(rec, wrong, prev) {
    const uk = normUnitKey(rec.k);
    let html = '<header class="bar-top"><button type="button" class="back" data-unit="' + esc(rec.k) + '">‹ 返回</button><h1>考试成绩</h1></header>';
    html += '<div class="card score"><div class="big">' + rec.score + '<small>分</small></div><div class="sub">答对 ' + rec.right + ' / ' + rec.n + ' · 用时 ' + fmt(rec.secs * 1000) + '</div>' +
      (prev.n ? '<div class="sub">' + (rec.score > prev.best ? '新纪录！之前最高 ' + prev.best + ' 分' : '历史最高 ' + prev.best + ' 分') + '</div>' : '') + '</div>';
    if (wrong.length) {
      html += '<button type="button" class="btn primary wide" id="redo">练习这 ' + wrong.length + ' 道错题</button><h2 class="phase">错题（' + wrong.length + '）· 已加入本单元错题本</h2><div class="list">';
      wrong.forEach(({ q, pick: p }) => {
        html += '<div class="row"><div class="row-head"><div class="row-en">' + esc(q.prompt) + '</div>' + star(q.it.id, uk) + '</div>' +
          (q.it.qzh ? '<div class="row-zh">' + esc(q.it.qzh) + '</div>' : '') + '<div class="row-pick no">你的答案：' + (p === null ? '未作答' : esc(q.options[p])) + '</div><div class="row-pick ok">正确答案：' + esc(q.answer) + '</div>' +
          '<div class="row-meta">' + esc(TYPES[q.type].label) + ' · ' + esc(q.it.src) + '</div></div>';
      });
      html += '</div>';
    }
    html += '<button type="button" class="btn ghost wide" id="again">再考一次</button><button type="button" class="btn ghost wide" data-go="home">回到首页</button>';
    render(html, 'examResult');
    const r = document.getElementById('redo');
    if (r) r.onclick = () => startQuiz(shuffle(wrong.map((w) => w.q.key)), '考试错题', () => openUnit(rec.k), { unitKey: uk });
    document.getElementById('again').onclick = () => startExam(rec.k, rec.n, rec.weak);
  }
  function examLog(mode) {
    const m = mode === 'week' || mode === 'month' ? mode : (store.prefs.tab === 'week' ? 'week' : 'month');
    const list = store.exams.filter((e) => (m === 'week' ? typeof e.k === 'string' : typeof e.k === 'number'));
    if (!list.length) return home();
    let html = '<header class="bar-top"><button type="button" class="back" data-go="home">‹ 返回</button><h1>' + (m === 'week' ? '周考记录' : '月考记录') + '</h1></header>';
    const ks = [...new Set(list.map((e) => e.k))].filter(unitOf).sort((a, b) => (typeof a === 'number' ? a - b : unitOf(b).id - unitOf(a).id));
    const groups = [];
    ks.forEach((k) => {
      groups.push([k, 0]);
      [...new Set(list.filter((e) => e.k === k && e.day).map((e) => e.day))].sort((a, b) => a - b).forEach((d) => groups.push([k, d]));
    });
    html += '<h2 class="phase">各次考试</h2><div class="list">';
    groups.forEach(([k, d]) => {
      const r = list.filter((e) => e.k === k && (d ? e.day === d : !e.day)), last = r[r.length - 1];
      if (!r.length) return;
      const name = unitOf(k).title + (d ? ' 第' + d + '天' : typeof k === 'number' ? '' : ' 模拟考试');
      html += '<button type="button" class="unit" data-unit="' + esc(k) + '"><div class="u-head"><span class="u-title">' + esc(name) + '</span><span class="rec-score">最高 ' + Math.max(...r.map((e) => e.score)) + ' 分</span></div>' +
        '<div class="u-desc">考了 ' + r.length + ' 次 · 最近一次 ' + last.score + ' 分（' + r.slice(-5).map((e) => e.score).join(' → ') + '）</div></button>';
    });
    html += '</div><h2 class="phase">全部记录</h2><div class="list">';
    rev(list).forEach((e) => {
      html += '<div class="row"><div class="u-head"><span class="u-title">' + esc(e.title) + '</span><span class="rec-score">' + e.score + ' 分</span></div><div class="row-meta">' + esc(day(e.t)) + ' · 答对 ' + e.right + ' / ' + e.n + ' · 用时 ' + fmt(e.secs * 1000) + '</div></div>';
    });
    render(html + '</div>', 'exams');
  }

  // ---------- 答题 ----------
  let Q = null;
  function quizUnitKeyFor(qKey) {
    if (!Q) return primaryUnitOfItem(qKey.slice(6));
    if (Q.unitKeyMap && Q.unitKeyMap[qKey]) return Q.unitKeyMap[qKey];
    if (Q.unitKey) return Q.unitKey;
    return primaryUnitOfItem(qKey.slice(6));
  }
  function startQuiz(keys, title, back, opts) {
    opts = opts || {};
    Q = {
      queue: keys.slice(), i: 0, total: keys.length, right: 0, wrongs: [], retried: new Set(),
      title, back, noRetry: !!opts.record, record: opts.record,
      unitKey: normUnitKey(opts.unitKey), unitKeyMap: opts.unitKeyMap || null,
      start: Date.now(),
    };
    nextQ();
  }
  function nextQ() {
    if (!Q) return;
    if (Q.i >= Q.queue.length) return result();
    const q = makeQuestion(Q.queue[Q.i]); if (!q) { Q.i++; return nextQ(); }
    Q.cur = q;
    const uk = quizUnitKeyFor(q.key);
    const done = Math.min(Q.i, Q.total);
    let html = '<header class="bar-top"><button type="button" class="back" id="quit">‹ 结束</button><h1>' + esc(Q.title) + '</h1><span class="prog">' + (Q.i + 1) + '/' + Q.queue.length + '</span></header>';
    html += '<div class="bar thin"><i style="width:' + (done / Q.queue.length) * 100 + '%"></i></div>';
    html += '<div class="q card"><div class="q-type"><span>' + esc(TYPES[q.type].label) + '</span>' + star(q.it.id, uk) + '</div><div class="q-prompt ' + (q.it.kind !== 'word' ? 'long' : '') + '">' + esc(q.prompt) +
      (q.promptEn && canSpeak ? ' <button type="button" class="say" aria-label="朗读" data-say="' + esc(q.it.en) + '">🔊</button>' : '') + '</div></div><div class="opts">';
    q.options.forEach((o, i) => { html += '<button type="button" class="opt ' + (q.it.kind !== 'word' ? 'long' : '') + '" data-opt="' + i + '"><span class="k">' + 'ABCD'[i] + '</span><span class="opt-t"><span>' + esc(o) + '</span></span></button>'; });
    html += '</div><div id="fb"></div>';
    render(html, 'quiz');
    document.getElementById('quit').onclick = () => (Q.i > 0 ? result() : Q.back());
  }
  function answer(i) {
    if (!Q || !Q.cur) return;
    const q = Q.cur; if (q.answered) return; q.answered = true;
    const uk = quizUnitKeyFor(q.key);
    const ok = q.options[i] === q.answer;
    const s = Object.assign({ right: 0, wrong: 0, streak: 0 }, store.stats[q.key]);
    if (ok) {
      s.right++; s.streak++; Q.right++;
      if (s.streak >= 2) clearMasteredFromWrong(q.key);
    } else {
      s.wrong++; s.streak = 0; Q.wrongs.push(q.key);
      recordWrongInUnit(q.key, uk);
      if (!Q.noRetry && !Q.retried.has(q.key)) {
        Q.retried.add(q.key);
        const pos = Math.min(Q.queue.length, Q.i + 4 + Math.floor(Math.random() * 3));
        Q.queue.splice(pos, 0, q.key);
      }
    }
    s.t = Date.now(); store.stats[q.key] = s; save();
    bumpPracticed(1);
    document.querySelectorAll('.opt').forEach((b, j) => {
      b.disabled = true;
      if (q.options[j] === q.answer) b.classList.add('right'); else if (j === i) b.classList.add('wrong');
      if (q.gloss && q.gloss[j]) b.querySelector('.opt-t').insertAdjacentHTML('beforeend', '<span class="gloss">' + esc(q.gloss[j]) + '</span>');
    });
    const fb = document.getElementById('fb');
    const again = !ok && !Q.noRetry;
    fb.innerHTML = '<div class="fb ' + (ok ? 'ok' : 'no') + '">' + (ok ? '✓ 答对了' : again ? '✗ 答错了，这题稍后会再出一次' : '✗ 答错了') + '</div>' +
      (q.it.kind === 'mcq' ? mcqCard(q.it) : '<div class="card ans"><div class="row-en">' + (canSpeak && q.it.kind !== 'mcq' ? '<button type="button" class="say" aria-label="朗读" data-say="' + esc(q.it.en) + '">🔊</button>' : '') + esc(q.it.en) + '</div><div class="row-zh">' + esc(q.it.zh) + '</div><div class="row-meta">' + esc(q.it.src) + '</div></div>') +
      '<button type="button" class="btn primary wide" id="next">' + (Q.i + 1 < Q.queue.length ? '下一题' : '看成绩') + '</button>';
    document.getElementById('next').onclick = () => { Q.i++; nextQ(); };
    document.getElementById('next').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function result() {
    if (!Q) return;
    const answered = Q.right + Q.wrongs.length;
    const isTest = Q.noRetry, pct = answered ? Math.round((Q.right / answered) * 100) : 0;
    if (Q.record && answered === Q.queue.length) {
      store.exams.push(Object.assign({ t: Date.now(), n: answered, right: Q.right, score: pct, secs: Math.round((Date.now() - Q.start) / 1000) }, Q.record));
      save(); Q.record = null;
    }
    const uniq = [...new Set(Q.wrongs)];
    let html = '<header class="bar-top"><button type="button" class="back" id="bk">‹ 返回</button><h1>' + (isTest ? esc(Q.title) + ' 成绩' : '本轮结果') + '</h1></header>';
    html += '<div class="card score"><div class="big">' + pct + '<small>' + (isTest ? '分' : '%') + '</small></div><div class="sub">答对 ' + Q.right + ' / ' + answered + (isTest ? ' 题' + (answered < Q.queue.length ? '（中途结束，不记成绩）' : '') : ' 次') + '</div></div>';
    if (uniq.length) {
      html += '<button type="button" class="btn primary wide" id="redo">再练这 ' + uniq.length + ' 道错题</button><div class="list">';
      uniq.forEach((k) => { const it = items[k.slice(6)]; html += '<div class="row"><div class="row-en">' + esc(it.en) + '</div><div class="row-zh">' + esc(it.zh) + '</div><div class="row-meta">' + esc(TYPES[k.slice(0, 5)].label) + '</div></div>'; });
      html += '</div>';
    }
    html += '<button type="button" class="btn ghost wide" data-go="home">回到首页</button>';
    render(html, 'result');
    const back = Q.back, uk = Q.unitKey, ukm = Q.unitKeyMap;
    document.getElementById('bk').onclick = back;
    const r = document.getElementById('redo'); if (r) r.onclick = () => startQuiz(shuffle(uniq), '错题重练', back, { unitKey: uk, unitKeyMap: ukm });
  }

  // ---------- 全局点击事件 ----------
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.fav) {
      const id = t.dataset.fav;
      const uk = normUnitKey(t.dataset.favUnit) || primaryUnitOfItem(id);
      const on = toggleFavInUnit(id, uk);
      document.querySelectorAll('.star').forEach((b) => {
        if (b.dataset.fav === id && (normUnitKey(b.dataset.favUnit) || primaryUnitOfItem(id)) === uk) {
          b.textContent = on ? '★' : '☆';
        }
      });
      return;
    }
    if (t.dataset.say) { e.stopPropagation(); return speak(t.dataset.say); }
    if (t.dataset.opt) return answer(+t.dataset.opt);
    if (t.dataset.xopt) return examPick(+t.dataset.xopt);
    if (t.dataset.xgo) {
      if (!X) return;
      clearExamTimer();
      const idx = +t.dataset.xgo;
      if (idx >= 0 && idx < X.qs.length) { X.i = idx; examQ(); }
      return;
    }
    const keyOf = (v) => (/^\d+$/.test(v) ? +v : v);
    if (t.dataset.unit) return openUnit(keyOf(t.dataset.unit));
    if (t.dataset.browse) return browse(keyOf(t.dataset.browse));
    if (t.dataset.tab) { store.prefs.tab = t.dataset.tab; save(); return home(); }
    const go = t.dataset.go;
    if (go === 'home') home();
    else if (go === 'wrong-month') wrongBook({ mode: 'month' });
    else if (go === 'wrong-week') wrongBook({ mode: 'week' });
    else if (go === 'wrong') wrongBook();
    else if (go === 'mix') mixSheet();
    else if (go === 'fav-month') favBook({ mode: 'month' });
    else if (go === 'fav-week') favBook({ mode: 'week' });
    else if (go === 'fav') favBook();
    else if (go === 'exams-month') examLog('month');
    else if (go === 'exams-week') examLog('week');
    else if (go === 'exams') examLog();
    else if (go === 'backup') openBackupDialog();
    else if (go === 'install') openInstallDialog();
    else if (go === 'reset') {
      if (t.dataset.armed) {
        saveSnapshot('清空做题记录前自动快照');
        store.stats = {};
        store.unitWrong = {};
        save();
        showToast('已清空做题统计与错题（收藏/考试记录保留，可在「进度备份」撤销）', 4000);
        home();
      } else {
        t.dataset.armed = '1';
        t.textContent = '再点一次清空做题统计与错题（收藏保留，可撤销）';
        t.classList.add('danger');
      }
    }
  });

  // ---------- 离线缓存注册 & 新版本提示横幅（静默兜底，绝不报错/白屏） ----------
  let swWaiting = null;
  let swReloading = false;

  function showUpdateBanner(worker) {
    swWaiting = worker;
    if (!$updBar || !worker) return;
    $updBar.innerHTML =
      '<div class="banner upd"><div class="banner-txt">✨ 发现新词表 / 新版本，刷新即可使用最新题库</div>' +
      '<div class="banner-ops"><button type="button" class="banner-btn" id="sw-apply">立即刷新</button>' +
      '<button type="button" class="banner-x" id="sw-later" aria-label="稍后">稍后</button></div></div>';
    document.getElementById('sw-apply').onclick = () => {
      if (swWaiting) {
        try { swWaiting.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { location.reload(); }
      } else {
        location.reload();
      }
    };
    document.getElementById('sw-later').onclick = () => { $updBar.replaceChildren(); };
  }

  function registerSW() {
    try {
      const canSW = 'serviceWorker' in navigator &&
        (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1') &&
        !isWeChat;
      if (!canSW) return;

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (swReloading) return;
        swReloading = true;
        location.reload();
      });

      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          showUpdateBanner(reg.waiting);
        }
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              showUpdateBanner(nw);
            }
          });
        });
      }).catch(() => {});
    } catch (e) {}
  }

  home();
  registerSW();
})();
