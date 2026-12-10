/* LarisID interface language.
   Indonesian is the source and loads no dictionary.
   English and Simplified Chinese replace a text node only when the whole
   Indonesian string is in the dictionary. A saved choice beats country. */
(function () {
  var KEY = '_lid_lang_v1';
  var SHOWN_KEY = '_lid_lang_shown';
  var PENDING_SWITCH = '_lid_lang_pending_switch';
  var GEO_KEY = '_lid_geo';
  var GEO_TTL = 7 * 24 * 60 * 60 * 1000;
  var VER = '20261210h';
  var LANGS = { id: 1, en: 1, zh: 1 };
  var SHORT = { id: 'ID', en: 'EN', zh: '中文' };
  var NAMES = { id: 'Bahasa Indonesia', en: 'English', zh: '简体中文' };
  var HTML_LANG = { id: 'id', en: 'en', zh: 'zh-Hans' };
  var SUPA = 'https://api.larisid.com';
  var ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzg0MzM2Njc5LCJleHAiOjI0MTUwNTY2Nzl9.IuuxcLjM-ljEyrn2lInAqzESImYfMXlBBTZI2i671Ec';
  var ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  var SKIP = '.prod-card-name,.lrow-name,.lrow-toko,.lrow-chip,.msg.user,.msb-title,.msb-body,.msb-comments,.msb-comment,.hl-sp-name,[data-no-i18n],[data-city],[data-coverage],#view-admin,.lang-switch';

  var EXTRA = {
    en: {
      '{0} menit lalu': '{0} min ago',
      '{0} jam lalu': '{0} hr ago',
      '{0} hari lalu': '{0} days ago',
      '{0} jam {1} menit': '{0} hr {1} min',
      '{0} jam': '{0} hr',
      '{0} menit': '{0} min',
      '{0} mnt': '{0} min',
      '{0} hr': '{0}d',
      '{0} bln': '{0} mo',
      '{0} th': '{0} yr',
      'Baru saja': 'Just now',
      '1 dari 3': '1 of 3',
      '2 dari 3': '2 of 3',
      '3 dari 3': '3 of 3',
      'Menampilkan {0} dari {1} produk': 'Showing {0} of {1} products',
      '{0} terjual · {1} review · {2} · NO.1 TOKO': '{0} sold · {1} reviews · {2} · NO.1 SHOP',
      '{0} terjual · {1} review · {2} · {3}': '{0} sold · {1} reviews · {2} · {3}',
      'Yang Laku di {0}': 'What sells in {0}',
      'Produk {0} Terlaris': 'Best-selling {0}',
      'Peringkat {0}, {1}': 'Rank {0}, {1}',
      'Omset turun {0}: minggu {1} ({2}) vs minggu {3} ({4}). Minggu berjalan masih perkiraan, seri yang sama dengan grafik Tren Produk.': 'Sales down {0}: week of {1} ({2}) vs week of {3} ({4}). The current week is still an estimate, the same series as the Product trend chart.',
      'Omset naik {0}: minggu {1} ({2}) vs minggu {3} ({4}). Minggu berjalan masih perkiraan, seri yang sama dengan grafik Tren Produk.': 'Sales up {0}: week of {1} ({2}) vs week of {3} ({4}). The current week is still an estimate, the same series as the Product trend chart.',
      'Omset stabil {0}: minggu {1} ({2}) vs minggu {3} ({4}). Minggu berjalan masih perkiraan, seri yang sama dengan grafik Tren Produk.': 'Sales flat {0}: week of {1} ({2}) vs week of {3} ({4}). The current week is still an estimate, the same series as the Product trend chart.',
      'Omset turun {0}: minggu {1} ({2}) vs minggu {3} ({4}). Hari setelah scrape terakhir diisi perkiraan, seri yang sama dengan grafik Tren Produk.': 'Sales down {0}: week of {1} ({2}) vs week of {3} ({4}). Days after the last scrape are an estimate, the same series as the Product trend chart.',
      'Omset naik {0}: minggu {1} ({2}) vs minggu {3} ({4}). Hari setelah scrape terakhir diisi perkiraan, seri yang sama dengan grafik Tren Produk.': 'Sales up {0}: week of {1} ({2}) vs week of {3} ({4}). Days after the last scrape are an estimate, the same series as the Product trend chart.',
      'Omset stabil {0}: minggu {1} ({2}) vs minggu {3} ({4}). Hari setelah scrape terakhir diisi perkiraan, seri yang sama dengan grafik Tren Produk.': 'Sales flat {0}: week of {1} ({2}) vs week of {3} ({4}). Days after the last scrape are an estimate, the same series as the Product trend chart.'
    },
    zh: {
      '{0} menit lalu': '{0}分钟前',
      '{0} jam lalu': '{0}小时前',
      '{0} hari lalu': '{0}天前',
      '{0} jam {1} menit': '{0}小时{1}分钟',
      '{0} jam': '{0}小时',
      '{0} menit': '{0}分钟',
      '{0} mnt': '{0}分钟',
      '{0} hr': '{0}天',
      '{0} bln': '{0}个月',
      '{0} th': '{0}年',
      'Baru saja': '刚刚',
      '1 dari 3': '1/3',
      '2 dari 3': '2/3',
      '3 dari 3': '3/3',
      'Menampilkan {0} dari {1} produk': '显示 {1} 个产品中的 {0} 个',
      '{0} terjual · {1} review · {2} · NO.1 TOKO': '{0} 已售 · {1} 条评价 · {2} · 第一名店铺',
      '{0} terjual · {1} review · {2} · {3}': '{0} 已售 · {1} 条评价 · {2} · {3}',
      'Yang Laku di {0}': '{0}的热卖',
      'Produk {0} Terlaris': '最畅销的{0}',
      'Peringkat {0}, {1}': '第 {0} 名，{1}',
      'Omset turun {0}: minggu {1} ({2}) vs minggu {3} ({4}). Minggu berjalan masih perkiraan, seri yang sama dengan grafik Tren Produk.': '销售额下降 {0}：{1} 那周（{2}）对比 {3} 那周（{4}）。本周仍是估算，和产品趋势图是同一组数据。',
      'Omset naik {0}: minggu {1} ({2}) vs minggu {3} ({4}). Minggu berjalan masih perkiraan, seri yang sama dengan grafik Tren Produk.': '销售额上升 {0}：{1} 那周（{2}）对比 {3} 那周（{4}）。本周仍是估算，和产品趋势图是同一组数据。',
      'Omset stabil {0}: minggu {1} ({2}) vs minggu {3} ({4}). Minggu berjalan masih perkiraan, seri yang sama dengan grafik Tren Produk.': '销售额持平 {0}：{1} 那周（{2}）对比 {3} 那周（{4}）。本周仍是估算，和产品趋势图是同一组数据。',
      'Omset turun {0}: minggu {1} ({2}) vs minggu {3} ({4}). Hari setelah scrape terakhir diisi perkiraan, seri yang sama dengan grafik Tren Produk.': '销售额下降 {0}：{1} 那周（{2}）对比 {3} 那周（{4}）。最后一次抓取之后的天数是估算，和产品趋势图是同一组数据。',
      'Omset naik {0}: minggu {1} ({2}) vs minggu {3} ({4}). Hari setelah scrape terakhir diisi perkiraan, seri yang sama dengan grafik Tren Produk.': '销售额上升 {0}：{1} 那周（{2}）对比 {3} 那周（{4}）。最后一次抓取之后的天数是估算，和产品趋势图是同一组数据。',
      'Omset stabil {0}: minggu {1} ({2}) vs minggu {3} ({4}). Hari setelah scrape terakhir diisi perkiraan, seri yang sama dengan grafik Tren Produk.': '销售额持平 {0}：{1} 那周（{2}）对比 {3} 那周（{4}）。最后一次抓取之后的天数是估算，和产品趋势图是同一组数据。'
    }
  };

  function readSaved() {
    try {
      var v = localStorage.getItem(KEY);
      return LANGS[v] ? v : null;
    } catch (e) { return null; }
  }
  function tzGuess() {
    var tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    if (/Jakarta|Makassar|Jayapura|Pontianak|Kuala_Lumpur/.test(tz)) return 'id';
    if (/Shanghai|Chongqing|Harbin|Urumqi|Hong_Kong/.test(tz)) return 'zh';
    return 'en';
  }
  function langForCountry(cc) {
    cc = String(cc || '').toUpperCase();
    if (cc === 'ID' || cc === 'MY') return 'id';
    if (cc === 'CN' || cc === 'HK') return 'zh';
    if (cc) return 'en';
    return null;
  }

  var saved = readSaved();
  var lang = saved || tzGuess();
  var source = saved ? 'saved' : 'tz';
  var manual = !!saved;
  var country = null;
  var geoSettled = false;
  var reported = false;
  var dict = null;
  var dictLang = null;
  var patterns = [];
  var origText = typeof WeakMap === 'function' ? new WeakMap() : null;
  var origAttr = typeof WeakMap === 'function' ? new WeakMap() : null;
  var misses = [];
  var debug = false;
  try { debug = new URLSearchParams(location.search).get('i18n') === 'debug'; } catch (e) {}

  function paintRoot() {
    var root = document.documentElement;
    root.lang = HTML_LANG[lang] || 'id';
    root.dataset.lidLang = lang;
    root.dataset.lidLangSource = manual ? 'saved' : source;
  }
  paintRoot();

  var style = document.createElement('style');
  style.id = 'lid-i18n-style';
  style.textContent = [
    'html[data-lid-lang]:not([data-lid-lang="id"]):not(.lid-i18n-ready) body{visibility:hidden}',
    '.lang-switch{position:relative;flex:none}',
    '.main-top .lang-switch{margin-left:auto}',
    '.site-header .lang-switch{margin-left:12px}',
    '.lang-switch-btn{display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:32px;padding:0 10px;border-radius:999px;border:1px solid rgba(0,0,0,.14);background:transparent;font:600 .75rem/1 "Plus Jakarta Sans",system-ui,sans-serif;color:inherit;cursor:pointer}',
    '.site-header .lang-switch-btn{border-color:rgba(255,255,255,.4);color:#fff;background:transparent}',
    '.lang-switch-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:80;min-width:188px;margin:0;padding:6px;list-style:none;background:#fff;color:#1a1a1a;border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.16)}',
    '.lang-switch-menu button{display:block;width:100%;text-align:left;padding:8px 10px;border:0;border-radius:8px;background:transparent;font:600 .8125rem/1.3 "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer;color:#1a1a1a}',
    '.lang-switch-menu button[aria-selected="true"]{background:#f4efe6}',
    '.lang-switch-menu button:hover{background:#f6f6f6}',
    '.lid-search-hint{margin:4px 0 0;font-size:.75rem;line-height:1.35;color:#6b6b6b}',
    'html[data-lid-lang="id"] .lid-search-hint{display:none!important}',
    'html[data-lid-lang="zh"] body{font-family:"Plus Jakarta Sans","PingFang SC","Hiragino Sans GB","Noto Sans SC","Microsoft YaHei",sans-serif}',
    'html[data-lid-lang="en"] body.alat-focus.view-home .home-finder::before{content:"Short preferences"}',
    'html[data-lid-lang="zh"] body.alat-focus.view-home .home-finder::before{content:"简短偏好"}',
    'html[data-lid-lang="en"] .cohort-badge-chip.verified::after{content:"from the shop"}',
    'html[data-lid-lang="zh"] .cohort-badge-chip.verified::after{content:"来自店铺"}',
    '#lid-i18n-debug{position:fixed;right:8px;bottom:8px;z-index:99999;max-width:min(420px,92vw);max-height:42vh;overflow:auto;background:#111;color:#fff;font:12px/1.4 ui-monospace,monospace;padding:8px 10px;border-radius:8px;white-space:pre-wrap}'
  ].join('');
  document.documentElement.appendChild(style);
  if (lang === 'id') document.documentElement.classList.add('lid-i18n-ready');
  else setTimeout(function () { document.documentElement.classList.add('lid-i18n-ready'); }, 2500);

  function norm(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }
  function escRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  function compile(map) {
    dict = Object.create(null);
    patterns = [];
    var extra = EXTRA[lang] || {};
    var merged = {};
    var k;
    for (k in map) if (Object.prototype.hasOwnProperty.call(map, k)) merged[k] = map[k];
    for (k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) merged[k] = extra[k];
    Object.keys(merged).forEach(function (key) {
      var val = merged[key];
      key = norm(key);
      if (!key || val == null || val === key) return;
      if (key.indexOf('{0}') !== -1) {
        var parts = key.split(/\{(\d+)\}/);
        var re = '';
        for (var i = 0; i < parts.length; i++) re += (i % 2 === 1) ? '(.+?)' : escRe(parts[i]);
        patterns.push({ re: new RegExp('^' + re + '$'), to: String(val), len: key.length });
      } else dict[key] = String(val);
    });
    patterns.sort(function (a, b) { return b.len - a.len; });
    dictLang = lang;
  }
  function lookup(s) {
    if (lang === 'id' || !dict) return null;
    var n = norm(s);
    if (!n) return null;
    if (Object.prototype.hasOwnProperty.call(dict, n)) return dict[n];
    for (var i = 0; i < patterns.length; i++) {
      var m = n.match(patterns[i].re);
      if (!m) continue;
      var out = patterns[i].to;
      for (var g = 1; g < m.length; g++) out = out.split('{' + (g - 1) + '}').join(m[g]);
      return out;
    }
    return null;
  }
  function skipped(el) {
    if (!el || el.nodeType !== 1) return true;
    if (el.classList && el.classList.contains('chat-item')) return true;
    if (el.closest && el.closest(SKIP)) return true;
    if (el.getAttribute && el.getAttribute('translate') === 'no') return true;
    var tag = el.tagName;
    return tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEXTAREA' || tag === 'CODE' || tag === 'PRE';
  }
  function noteMiss(text) {
    if (!debug) return;
    var n = norm(text);
    if (!n || n.length < 2) return;
    if (/^[\w./:#?&=%+-]+$/.test(n)) return;
    if (!/\b(yang|dan|untuk|dengan|ini|kamu|tidak|sudah|belum|produk|harga|dari|atau|ada|bisa|akan|kami|kita|seller|toko|gratis|cari|lihat|masuk|daftar|simpan|hapus|pilih|semua|baru|minggu|bulan|omset|perkiraan|terukur)\b/i.test(n)) return;
    if (misses.indexOf(n) !== -1) return;
    misses.push(n);
    var box = document.getElementById('lid-i18n-debug');
    if (!box && document.body) {
      box = document.createElement('div');
      box.id = 'lid-i18n-debug';
      box.setAttribute('data-no-i18n', '');
      document.body.appendChild(box);
    }
    if (box) box.textContent = misses.length + ' untranslated\n' + misses.slice(0, 80).join('\n');
  }
  function translateTextNode(node) {
    var parent = node.parentElement;
    if (!parent || skipped(parent)) return;
    var raw = node.nodeValue;
    if (!raw || !norm(raw)) return;
    if (origText && !origText.has(node)) origText.set(node, raw);
    var src = origText ? origText.get(node) : raw;
    var lead = (String(src).match(/^\s*/) || [''])[0];
    var trail = (String(src).match(/\s*$/) || [''])[0];
    if (lead.length + trail.length >= String(src).length && norm(src) === '') return;
    if (lang === 'id') {
      if (node.nodeValue !== src) node.nodeValue = src;
      return;
    }
    var hit = lookup(src);
    if (hit == null) {
      if (dict && !(parent.closest && parent.closest('.prod-card,.lrow,.trend-now-row,.msb'))) noteMiss(src);
      return;
    }
    var next = lead + hit + trail;
    if (node.nodeValue !== next) node.nodeValue = next;
  }
  function translateAttrs(el) {
    if (!el || el.nodeType !== 1 || skipped(el)) return;
    var store = origAttr ? origAttr.get(el) : null;
    if (!store) { store = {}; if (origAttr) origAttr.set(el, store); }
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i];
      if (!el.hasAttribute(a)) continue;
      if (store[a] == null) store[a] = el.getAttribute(a);
      var src = store[a];
      if (lang === 'id') {
        if (el.getAttribute(a) !== src) el.setAttribute(a, src);
        continue;
      }
      var hit = lookup(src);
      if (hit == null) {
        if (dict && !(el.closest && el.closest('.prod-card,.lrow,.trend-now-row,.msb'))) noteMiss(src);
        continue;
      }
      if (el.getAttribute(a) !== hit) el.setAttribute(a, hit);
    }
  }
  function walk(root) {
    if (!root) return;
    var scope = root.nodeType === 1 || root.nodeType === 11 ? root : document.body;
    if (!scope) return;
    if (scope.nodeType === 1) translateAttrs(scope);
    var walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        var p = n.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        var tag = p.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var n;
    while ((n = walker.nextNode())) translateTextNode(n);
    if (scope.querySelectorAll) scope.querySelectorAll('*').forEach(translateAttrs);
  }
  function markReady() {
    updateSwitcher();
    updateHints();
    document.documentElement.classList.add('lid-i18n-ready');
  }
  function apply(root) {
    if (lang === 'id') {
      if (origText) walk(root || document.body);
      markReady();
      return;
    }
    walk(root || document.body);
    markReady();
  }

  var queued = false;
  var obs = null;
  function watch() {
    if (obs || !document.body) return;
    obs = new MutationObserver(function (recs) {
      for (var i = 0; i < recs.length; i++) {
        var rec = recs[i];
        if (rec.type === 'childList') {
          rec.addedNodes.forEach(function (node) {
            if (node.nodeType === 3) translateTextNode(node);
            else if (node.nodeType === 1) walk(node);
          });
        } else if (rec.type === 'characterData' && lang !== 'id') {
          var node = rec.target;
          var src = origText && origText.get(node);
          var hit = src != null ? lookup(src) : null;
          if (hit != null && norm(node.nodeValue) === norm(hit)) continue;
          if (src != null && node.nodeValue !== src) origText.set(node, node.nodeValue);
          translateTextNode(node);
        } else if (rec.type === 'attributes' && lang !== 'id') {
          var el = rec.target;
          var a = rec.attributeName;
          var store = origAttr && origAttr.get(el);
          if (store && store[a] != null) {
            var h = lookup(store[a]);
            if (h != null && el.getAttribute(a) === h) continue;
            if (el.getAttribute(a) !== store[a]) store[a] = el.getAttribute(a);
          }
          translateAttrs(el);
        }
      }
    });
    obs.observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS
    });
  }

  function loadDict() {
    if (lang === 'id') return Promise.resolve(null);
    if (dict && dictLang === lang) return Promise.resolve(dict);
    return fetch('/js/i18n/' + lang + '.json?v=' + VER, { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error('dict'); return r.json(); })
      .then(function (map) { compile(map || {}); return dict; })
      .catch(function () { compile({}); markReady(); return null; });
  }

  function emit(event, props) {
    try {
      if (typeof window.logClientEvent === 'function') {
        window.logClientEvent(event, props);
        return;
      }
    } catch (e) {}
    if (event === 'lang_switch') {
      try { localStorage.setItem(PENDING_SWITCH, JSON.stringify(props)); } catch (e2) {}
    }
  }
  function flushTrack() {
    if (typeof window.logClientEvent !== 'function') return;
    try {
      var raw = localStorage.getItem(PENDING_SWITCH);
      if (raw) {
        window.logClientEvent('lang_switch', JSON.parse(raw));
        localStorage.removeItem(PENDING_SWITCH);
      }
    } catch (e) {}
  }
  function reportShown() {
    if (reported) return;
    try { if (sessionStorage.getItem(SHOWN_KEY)) { reported = true; return; } } catch (e) {}
    reported = true;
    try { sessionStorage.setItem(SHOWN_KEY, '1'); } catch (e2) {}
    var src = source === 'tz' ? 'fallback' : source;
    if (manual) src = 'saved';
    emit('lang_shown', { lang: lang, source: src, country: country || null });
  }
  function applyCountry(cc) {
    if (geoSettled) return;
    geoSettled = true;
    country = cc ? String(cc).toUpperCase().slice(0, 2) : null;
    if (!manual) {
      var next = langForCountry(country);
      if (next) {
        source = 'country';
        if (next !== lang) { setLang(next, { source: 'country' }); return; }
      } else source = 'fallback';
      paintRoot();
    }
    reportShown();
  }
  function setLang(next, opts) {
    opts = opts || {};
    if (!LANGS[next]) return;
    var prev = lang;
    lang = next;
    if (opts.manual) {
      manual = true;
      source = 'saved';
      try { localStorage.setItem(KEY, next); } catch (e) {}
      if (prev !== next) emit('lang_switch', { from: prev, to: next, country: country || null });
    } else if (opts.source) source = opts.source;
    paintRoot();
    misses = [];
    var finish = function () {
      apply(document.body);
      try {
        window.dispatchEvent(new CustomEvent('lid-lang', { detail: { lang: lang, prev: prev } }));
      } catch (e) {}
      if (opts.source === 'country' || opts.manual) reportShown();
    };
    if (lang === 'id') { dict = null; dictLang = null; patterns = []; finish(); return; }
    loadDict().then(finish, finish);
  }

  function switcherHtml() {
    return '<button type="button" class="lang-switch-btn" id="lang-switch-btn" aria-haspopup="listbox" aria-expanded="false" aria-label="' + NAMES[lang] + '"><span id="lang-switch-label">' + SHORT[lang] + '</span></button>'
      + '<ul class="lang-switch-menu" id="lang-switch-menu" role="listbox" hidden>'
      + '<li role="none"><button type="button" role="option" data-lang="id">Bahasa Indonesia</button></li>'
      + '<li role="none"><button type="button" role="option" data-lang="en">English</button></li>'
      + '<li role="none"><button type="button" role="option" data-lang="zh">简体中文</button></li>'
      + '</ul>';
  }
  function updateSwitcher() {
    var lab = document.getElementById('lang-switch-label');
    if (lab) lab.textContent = SHORT[lang];
    var btn = document.getElementById('lang-switch-btn');
    if (btn) {
      btn.setAttribute('aria-label', NAMES[lang]);
    }
    document.querySelectorAll('#lang-switch-menu [data-lang]').forEach(function (b) {
      b.setAttribute('aria-selected', b.getAttribute('data-lang') === lang ? 'true' : 'false');
    });
  }
  function updateHints() {
    document.querySelectorAll('.lid-search-hint').forEach(function (el) {
      if (lang === 'id') el.setAttribute('hidden', '');
      else el.removeAttribute('hidden');
    });
  }
  function closeMenu() {
    var menu = document.getElementById('lang-switch-menu');
    var btn = document.getElementById('lang-switch-btn');
    if (menu) menu.setAttribute('hidden', '');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  function bindSwitcher() {
    var btn = document.getElementById('lang-switch-btn');
    var menu = document.getElementById('lang-switch-menu');
    if (!btn || !menu || btn.dataset.lidBound) return;
    btn.dataset.lidBound = '1';
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = menu.hasAttribute('hidden');
      if (open) menu.removeAttribute('hidden'); else menu.setAttribute('hidden', '');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    menu.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-lang]') : null;
      if (!b) return;
      e.stopPropagation();
      closeMenu();
      setLang(b.getAttribute('data-lang'), { manual: true });
    });
  }
  function ensureSwitcher() {
    if (document.getElementById('lang-switch')) { bindSwitcher(); updateSwitcher(); return; }
    var host = document.querySelector('.site-header') || document.querySelector('header');
    if (!host) return;
    var wrap = document.createElement('div');
    wrap.className = 'lang-switch';
    wrap.id = 'lang-switch';
    wrap.setAttribute('data-no-i18n', '');
    wrap.innerHTML = switcherHtml();
    var nav = host.querySelector('nav');
    if (nav) host.insertBefore(wrap, nav);
    else host.appendChild(wrap);
    bindSwitcher();
    updateSwitcher();
  }
  function readGeoCache() {
    try {
      var raw = localStorage.getItem(GEO_KEY);
      if (!raw) return undefined;
      var o = JSON.parse(raw);
      if (!o || typeof o.ts !== 'number' || Date.now() - o.ts > GEO_TTL) return undefined;
      return o.geo || null;
    } catch (e) { return undefined; }
  }
  function fetchGeo() {
    var cached = readGeoCache();
    if (cached !== undefined) {
      applyCountry(cached && cached.country);
      return;
    }
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 2500) : null;
    fetch(SUPA + '/functions/v1/geo-locate', {
      method: 'POST',
      headers: { apikey: ANON, Authorization: 'Bearer ' + ANON, 'Content-Type': 'application/json' },
      body: '{}',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (timer) clearTimeout(timer);
      var c = j && j.ok === true ? (j.country || null) : null;
      if (j && j.ok === true) {
        try {
          localStorage.setItem(GEO_KEY, JSON.stringify({
            ts: Date.now(),
            geo: { city: j.city || null, region: j.region || null, country: c, lat: j.lat == null ? null : j.lat, lon: j.lon == null ? null : j.lon }
          }));
        } catch (e) {}
      }
      applyCountry(c);
    }).catch(function () { if (timer) clearTimeout(timer); applyCountry(null); });
  }
  function boot() {
    ensureSwitcher();
    bindSwitcher();
    watch();
    flushTrack();
    document.addEventListener('click', closeMenu);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
    var start = function () {
      if (lang === 'id') markReady();
      else loadDict().then(function () { apply(document.body); }, function () { markReady(); });
    };
    start();
    if (!document.getElementById('btn-login')) fetchGeo();
    setTimeout(function () {
      if (!geoSettled) applyCountry(null);
    }, 4500);
  }

  window.lidNumLocale = function () {
    return lang === 'zh' ? 'zh-CN' : lang === 'en' ? 'en-US' : 'id-ID';
  };
  window.lidT = function (s) {
    if (lang === 'id' || s == null) return s;
    var hit = lookup(String(s));
    return hit == null ? s : hit;
  };
  window.LarisI18n = {
    get lang() { return lang; },
    get source() { return manual ? 'saved' : source; },
    t: function (s) { return window.lidT(s); },
    setLang: function (l) { setLang(l, { manual: true }); },
    applyCountry: applyCountry,
    apply: apply,
    flushTrack: flushTrack,
    misses: function () { return misses.slice(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
