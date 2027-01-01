/**
 * Seller tools (My Toko). Live on the main LarisID app: sift doors → URL scrape /
 * kabar → kompetitor → analisis. ?preview=off turns the My Toko chrome off.
 *
 * gpt-app.js calls LarisAlatPreview.attach(host) after boot wiring.
 *
 * Doors:
 *  - Seller baru → questionnaire (no sidebar) → Temukan Produk → Cari Produk
 *  - Sudah punya toko (first time only) → 1/4 URL (enqueue Mac scrape) →
 *    2/4 kabar/kontak (while scrape runs) → 3/4 pantau kompetitor →
 *    4/4 analisis → My Toko.
 *    Extension “Ini toko saya” is the backup if Mac scrape fails.
 * After that door (wizard done, Lewati, Seller baru, or Hapus toko): landing →
 * paste link → full-page fun facts → auto kompetitor → benchmark.
 * The connected page is the benchmark in js/mytoko-bench.js.
 */
(function (global) {
  'use strict';

  var SS_FLAG = 'lid_preview_alat';
  var SS_INTENT = 'lid_alat_intent';
  var PROFILE_KEY = 'lid_alat_shop_v1';
  var CLIENT_KEY = 'lid_alat_client_v1';
  var TRACK_MAX = 30; // Favorit Aku product cap — products + kompetitor checks share this budget
  var LIST_PREVIEW = 40;
  var SCRAPE_WAIT_MS = 90000;
  var SCRAPE_POLL_MS = 2000;
  var BUSY_FACT_MS = 7000;
  // Uneven jumps over 60s — pauses, then a leap. Not a linear timer.
  var BUSY_SPURTS = [
    [900, 6], [2400, 9], [4100, 18], [6800, 21], [9200, 34],
    [12800, 37], [16100, 49], [20500, 52], [24800, 64], [30200, 67],
    [35600, 78], [41800, 82], [47200, 91], [53000, 94], [60000, 100],
  ];
  // Observasi from docs/riset-toko-baru.md (77.013 listing toko baru). Not recipes.
  var BUSY_FACTS = [
    'Hampir setengah listing toko baru di data kami belum pernah terjual sekali pun.',
    'Listing yang harganya pernah diubah tembus 100 unit kira-kira dua kali lebih sering. Itu observasi, bukan resep turunkan harga.',
    'Median sampai terjual pertama sekitar 44 hari. Sampai 100 unit, sekitar 69 hari.',
    '10% tercepat tembus 100 unit dalam sekitar 29 hari.',
    'Hanya sekitar 11% listing toko baru yang tembus 100 unit.',
    'Peluang tembus 100 unit paling tinggi di data kami: Makanan & Minuman, Hewan Peliharaan, dan Kecantikan.',
    'Panjang judul hampir sama antara yang sepi dan yang laris. Yang beda biasanya pilihan katanya.',
    'Di pasar kacang telur, ejaan “telor” jauh lebih sering muncul di listing yang laku daripada yang sepi.',
  ];
  var _busyTimers = [];
  var _busyFactTimer = null;
  var _busyFactIdx = 0;

  var host = null;
  var _shop = null;
  var _shopMeta = null;
  var _listings = [];
  var _peers = [];
  var _peersByKw = Object.create(null);
  var _audits = [];
  var _auditsByItem = Object.create(null);
  var _step = 1;
  var _trackSelected = []; // listing indices, max TRACK_MAX
  var _trackFocus = -1;
  var _peerChecks = Object.create(null); // `${itemIdx}:${shopId}` → true
  var _analyzeFocus = -1;
  var _trackedIds = []; // item_id strings from seller center / wizard
  var _savedProducts = []; // slim rows so a signup round-trip can still write them
  var _alerts = { email: false, wa: false, wa_number: '', cadence: 'daily' };
  var _wizardDone = false;
  var _shopLogo = '';
  var _logoQueuedFor = 0; // shop_id we already asked the Mac to fill
  var _selectedIdx = -1;
  var _detailTab = 'kompetitor'; // 'kompetitor' | 'analisa'
  var _bench = null;
  var _benchFor = 0;
  var _benchLoading = false;
  var _benchErr = '';
  var _benchGen = 0;
  var _benchTab = 'ringkasan';
  var _benchManage = false;
  var _market = null;
  var _marketKw = '';
  var _marketGen = 0;
  var _marketLoading = false;
  var _marketErr = '';
  var _benchItemId = null;
  var _kwLock = false;
  var _manualShop = null;
  var _manualItems = Object.create(null);
  var _prefsReady = false;
  var _hiddenShops = [];
  var _hiddenItems = [];
  var _addedShops = [];
  var _claimSnapId = '';
  var _scrapeJobId = '';
  var _pendingUrl = '';
  var _siftViewLogged = false;
  // Verifikasi toko (docs/mytoko-bench.md). The code and the result both come
  // from the server; nothing here can mark a shop verified.
  var VERIFY_POLL_MS = 2500;        // while a check is fresh
  var VERIFY_WAIT_MS = 90000;       // then slow down
  var VERIFY_SLOW_POLL_MS = 20000;
  var VERIFY_SLOW_MAX_MS = 15 * 60000;
  var VERIFY_QUEUE_HINT_MS = 20000; // after this, say "antre" instead of "mengecek"
  // Seller Centre shop profile page. Confirm against stage 1 step 1.2 of the
  // test plan before go-live.
  var VERIFY_SHOPEE_URL = 'https://seller.shopee.co.id/portal/shop/profile';
  var _verify = freshVerify();
  var _verifyGen = 0;
  var _verifyWatchOn = false;

  function clientId() {
    try {
      var id = localStorage.getItem(CLIENT_KEY);
      if (id && /^[0-9a-f-]{36}$/i.test(id)) return id;
      id = (global.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            var r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
          });
      localStorage.setItem(CLIENT_KEY, id);
      return id;
    } catch (_) {
      return '00000000-0000-4000-8000-000000000001';
    }
  }

  function cwsExtUrl() {
    try {
      if (typeof global.CWS_EXT_URL === 'string' && global.CWS_EXT_URL) return global.CWS_EXT_URL;
    } catch (_) {}
    return 'https://chromewebstore.google.com/detail/ldgcjbnecfnpbgenechgfbdagecnloae';
  }

  /** QA / replay: ?sift=1 clears the door choice and forces #view-sift. */
  function wantsForcedSift() {
    try {
      var q = new URLSearchParams(location.search);
      return q.get('sift') === '1' || q.get('onboarding') === '1';
    } catch (_) {
      return false;
    }
  }

  function clearDoorChoice() {
    try { sessionStorage.removeItem(SS_INTENT); } catch (_) {}
    if (host && host.resetSiftOnboarding) {
      try { host.resetSiftOnboarding(); } catch (_) {}
    }
  }

  function applyFlag() {
    try {
      var q = new URLSearchParams(location.search);
      if (q.get('preview') === 'off') {
        sessionStorage.setItem(SS_FLAG, '0');
      } else if (q.get('preview') === 'alat' || wantsForcedSift()) {
        sessionStorage.setItem(SS_FLAG, '1');
      } else if (sessionStorage.getItem(SS_FLAG) !== '0') {
        // Live default: My Toko doors on unless explicitly turned off.
        sessionStorage.setItem(SS_FLAG, '1');
      }
    } catch (_) {}
    var on = active();
    document.documentElement.classList.toggle('alat-preview', on);
    if (document.body) document.body.classList.toggle('alat-preview', on);
    return on;
  }

  function active() {
    try { return sessionStorage.getItem(SS_FLAG) === '1'; } catch (_) { return false; }
  }

  function $(id) { return host && host.$ ? host.$(id) : document.getElementById(id); }
  function esc(s) { return host && host.esc ? host.esc(s) : String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function user() { return host && host.user ? host.user() : null; }
  function sb() { return host && host.supabase ? host.supabase() : null; }

  function fmtRp(n) {
    var x = Number(n);
    if (!Number.isFinite(x)) return '—';
    return 'Rp ' + Math.round(x).toLocaleString(lidNumLocale());
  }
  function fmtN(n) {
    var x = Number(n);
    if (!Number.isFinite(x)) return '—';
    if (x >= 1e6) return (x / 1e6).toFixed(1).replace(/\.0$/, '') + 'jt';
    if (x >= 1e3) return (x / 1e3).toFixed(1).replace(/\.0$/, '') + 'rb';
    return String(Math.round(x));
  }

  /** Keep logo + Login/Daftar; hide sidebar / composer during sift & wizard. */
  function setFocus(on) {
    if (!document.body) return;
    document.body.classList.toggle('alat-focus', !!on);
  }

  function exitFocus() {
    setFocus(false);
  }

  function forceFinder() {
    return active() && intent() === 'first_time' && document.body.classList.contains('alat-focus');
  }

  function parseShopInput(raw) {
    var s = String(raw || '').trim();
    if (!s) return null;
    if (/shopee\./i.test(s)) {
      var url = /^https?:\/\//i.test(s) ? s : ('https://' + s.replace(/^\/\//, ''));
      var byId = s.match(/\/shop\/(\d+)/i);
      if (byId) return { shopId: Number(byId[1]), url: url };
      var byItem = s.match(/[./-]i\.(\d+)\.(\d+)/i);
      if (byItem) return { shopId: Number(byItem[1]), url: url };
      var bySlug = s.match(/shopee\.[a-z.]+\/([^/?#]+)/i);
      if (bySlug && !/^(product|shop|search)$/i.test(bySlug[1])) {
        return {
          q: decodeURIComponent(bySlug[1]).replace(/[-_]+/g, ' ').trim(),
          url: url,
        };
      }
      return { url: url };
    }
    if (/^\d{4,}$/.test(s)) return { shopId: Number(s), url: 'https://shopee.co.id/shop/' + s };
    return { q: s };
  }

  function rememberShop(shop) {
    _shop = shop;
    persistProfile();
  }

  function persistProfile() {
    try {
      var prev = loadProfileBlob() || {};
      var shopId = _shop && _shop.shop_id != null ? _shop.shop_id : (prev.shop_id || null);
      var storeName = _shop
        ? (_shop.store_name || '')
        : (prev.store_name || '');
      // Allow wizard_done without a shop (Lewati on connect).
      if (!shopId && !_wizardDone) return;
      localStorage.setItem(PROFILE_KEY, JSON.stringify({
        shop_id: shopId,
        store_name: storeName,
        ts: Date.now(),
        wizard_done: !!_wizardDone,
        tracked_item_ids: (_trackedIds || []).slice(0, TRACK_MAX),
        tracked_products: (_savedProducts || []).slice(0, TRACK_MAX),
        snap_id: _claimSnapId || '',
        scrape_job_id: _scrapeJobId || '',
        pending_url: _pendingUrl || '',
        alerts: {
          email: !!_alerts.email,
          wa: !!_alerts.wa,
          wa_number: String(_alerts.wa_number || '').slice(0, 20),
          cadence: _alerts.cadence === 'weekly' ? 'weekly' : 'daily',
        },
      }));
    } catch (_) {}
  }

  function loadProfileBlob() {
    try {
      return JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null') || null;
    } catch (_) { return null; }
  }

  function hydrateProfileFlags(raw) {
    if (!raw) return;
    _wizardDone = !!raw.wizard_done;
    _trackedIds = Array.isArray(raw.tracked_item_ids)
      ? raw.tracked_item_ids.map(String).slice(0, TRACK_MAX)
      : _trackedIds;
    if (Array.isArray(raw.tracked_products)) {
      _savedProducts = raw.tracked_products.filter(function (p) {
        return p && p.item_id != null && p.shop_id != null;
      }).slice(0, TRACK_MAX);
    }
    if (raw.snap_id && /^[0-9a-f-]{36}$/i.test(String(raw.snap_id))) {
      _claimSnapId = String(raw.snap_id);
    }
    if (raw.scrape_job_id && /^[0-9a-f-]{36}$/i.test(String(raw.scrape_job_id))) {
      _scrapeJobId = String(raw.scrape_job_id);
    }
    if (raw.pending_url) _pendingUrl = String(raw.pending_url).slice(0, 600);
    if (raw.alerts && typeof raw.alerts === 'object') {
      _alerts = {
        email: !!raw.alerts.email,
        wa: !!raw.alerts.wa,
        wa_number: String(raw.alerts.wa_number || ''),
        cadence: raw.alerts.cadence === 'weekly' ? 'weekly' : 'daily',
      };
    }
  }

  function rememberedShop() {
    if (_shop) return _shop;
    try {
      var raw = loadProfileBlob();
      if (!raw) return null;
      hydrateProfileFlags(raw);
      if (raw.shop_id) {
        _shop = { shop_id: raw.shop_id, store_name: raw.store_name || '' };
        return _shop;
      }
    } catch (_) {}
    return null;
  }

  function markWizardDone() {
    _wizardDone = true;
    persistProfile();
    syncNavLabels();
  }

  function isWizardDone() {
    if (_wizardDone) return true;
    var raw = loadProfileBlob();
    return !!(raw && raw.wizard_done);
  }

  /** Kabar → kompetitor → analisis only on the first Sudah punya toko door. */
  function wantsFullWizard() {
    return intent() === 'existing' && !isWizardDone();
  }

  /**
   * Prior door choice, My Toko progress, or onboarding experience — normal home.
   * Login alone does NOT count: alat hides #finder-xp-step, so new signups still
   * need the Seller baru / Sudah punya toko doors (see journey-funnel.md).
   */
  function isReturningVisitor() {
    var wiz = isWizardDone();
    var shop = rememberedShop();
    var intentVal = intent();
    var o = host && host.onboarding && host.onboarding();
    var fromOb = !!(o && (o.completedAnon || o.step === 'done'
      || o.experience === 'existing' || o.experience === 'first_time'));
    if (wiz || shop) return true;
    if (intentVal) return true;
    if (fromOb) return true;
    return false;
  }

  /** Existing sellers: Favorit Aku → Product Tracker; Audit → My Toko. */
  function syncNavLabels() {
    if (!active()) return;
    var existing = intent() === 'existing' || isWizardDone();
    var trk = $('btn-tracker');
    if (trk) {
      var lbl = trk.querySelector('.side-btn-label');
      if (existing) {
        trk.title = 'Product Tracker';
        if (lbl) lbl.textContent = 'Product Tracker';
      } else {
        trk.title = 'Favorit Aku';
        if (lbl) lbl.textContent = 'Favorit Aku';
      }
    }
    var aud = $('btn-audit');
    if (aud) {
      var al = aud.querySelector('.side-btn-label');
      aud.title = 'My Toko';
      if (al) al.textContent = 'My Toko';
    }
  }

  function setIntent(kind) {
    try { sessionStorage.setItem(SS_INTENT, kind); } catch (_) {}
    if (!host) return;
    if (kind === 'existing' || kind === 'first_time') {
      host.setExperience(kind);
    }
    syncNavLabels();
  }

  function intent() {
    try { return sessionStorage.getItem(SS_INTENT) || ''; } catch (_) { return ''; }
  }

  function log(name, extra) {
    var props = Object.assign({ ui: 'gpt', surface: 'mytoko' }, extra || {});
    try { host && host.logUserEvent && host.logUserEvent(name, props); } catch (_) {}
    try { host && host.clarityEvt && host.clarityEvt(name, props); } catch (_) {}
  }

  function progressHtml(step, title) {
    var pct = Math.round((step / 4) * 100);
    return (
      '<div class="alat-progress" aria-label="Langkah ' + step + ' dari 4">' +
        '<div class="alat-progress-meta">' +
          '<span class="alat-progress-n">' + step + ' / 4</span>' +
          '<span class="alat-progress-t">' + esc(title) + '</span>' +
        '</div>' +
        '<div class="alat-progress-track"><i style="width:' + pct + '%"></i></div>' +
        '<ol class="alat-progress-steps">' +
          '<li class="' + (step >= 1 ? 'on' : '') + (step === 1 ? ' cur' : '') + '">Toko</li>' +
          '<li class="' + (step >= 2 ? 'on' : '') + (step === 2 ? ' cur' : '') + '">Kabar</li>' +
          '<li class="' + (step >= 3 ? 'on' : '') + (step === 3 ? ' cur' : '') + '">Kompetitor</li>' +
          '<li class="' + (step >= 4 ? 'on' : '') + (step === 4 ? ' cur' : '') + '">Analisis</li>' +
        '</ol>' +
      '</div>'
    );
  }

  function startNewSeller() {
    setIntent('first_time');
    if (host && host.markPendingAlat) host.markPendingAlat(null);
    log('alat_sift', { door: 'first_time' });
    openQuest();
  }

  function openQuest(opts) {
    opts = opts || {};
    setFocus(true);
    if (!opts.resume && host && host.resetFinderForAlat) host.resetFinderForAlat();
    if (host && host.renderHome) host.renderHome();
    else if (host && host.setView) host.setView('home');
  }

  function firstTimeUnfinished() {
    var o = host && host.onboarding && host.onboarding();
    if (o && o.step === 'done') return false;
    if (intent() === 'first_time') return true;
    return !!(o && o.experience === 'first_time' && o.step !== 'idle');
  }

  /** Seller baru answers unfinished, or Sudah punya toko wizard not finished. */
  function doorInProgress() {
    if (!active() || isWizardDone()) return false;
    var o = host && host.onboarding && host.onboarding();
    // Seller baru finished (Temukan Produk). Intent can still say first_time.
    if (o && o.step === 'done' && intent() !== 'existing'
      && !(host && host.pendingAlat && host.pendingAlat() === 'existing')) return false;
    try {
      if (document.body && (document.body.classList.contains('view-sift') || document.body.classList.contains('alat-focus'))) {
        return true;
      }
    } catch (_) {}
    if (firstTimeUnfinished()) return true;
    if (intent() === 'existing') return true;
    if (host && host.pendingAlat && host.pendingAlat() === 'existing') return true;
    if (o && o.experience === 'existing' && rememberedShop()) return true;
    return false;
  }

  function resumeDoor() {
    if (!active() || isWizardDone()) return false;
    var kind = intent();
    var o = host && host.onboarding && host.onboarding();
    if (firstTimeUnfinished()) {
      if (kind !== 'first_time') setIntent('first_time');
      openQuest({ resume: true });
      return true;
    }
    if (kind === 'existing' || (host && host.pendingAlat && host.pendingAlat() === 'existing')
      || (o && o.experience === 'existing' && rememberedShop())) {
      openAudit({ fresh: !rememberedShop(), focus: true });
      return true;
    }
    if (document.body && document.body.classList.contains('view-sift')) {
      openSift();
      return true;
    }
    if (!isReturningVisitor()) {
      openSift();
      return true;
    }
    return false;
  }

  function startExistingSeller() {
    setIntent('existing');
    log('alat_sift', { door: 'existing' });
    openAudit({ fresh: true });
  }

  function shopSourceUrl(shop) {
    var url = String(_pendingUrl || '').trim();
    if (!url && shop && Number(shop.shop_id) > 0) {
      url = 'https://shopee.co.id/shop/' + shop.shop_id;
    }
    return url.slice(0, 600);
  }

  function snapUuid() {
    var id = String(_claimSnapId || '');
    return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
  }

  function slimProduct(p, shop) {
    if (!p || p.item_id == null) return null;
    var sid = Number((shop && shop.shop_id) || p.shop_id);
    if (!(sid > 0)) return null;
    return {
      item_id: Number(p.item_id),
      shop_id: sid,
      product_name: String(p.product_name || '').slice(0, 500),
      keyword: String(p.keyword || '').slice(0, 120),
      image_url: String(p.image_url || '').slice(0, 400),
      price: p.price != null && p.price !== '' ? Number(p.price) : null,
      category: String(p.category || '').slice(0, 80),
      store_name: String((shop && shop.store_name) || p.store_name || '').slice(0, 200),
      total_sold: p.total_sold != null && p.total_sold !== '' ? Number(p.total_sold) : null,
    };
  }

  function writeError(res) {
    var err = res && res.error;
    if (!err) return null;
    return String(err.message || err.details || err.code || 'write failed').slice(0, 240);
  }

  async function saveStoreProfile(shop) {
    var client = sb();
    var u = user();
    if (!client || !u || !shop || !(Number(shop.shop_id) > 0)) {
      return { storeError: 'no-session-or-shop', profileError: 'no-session-or-shop' };
    }
    var url = shopSourceUrl(shop);
    var name = shop.store_name || '';
    var now = new Date().toISOString();
    var storeRes = await client.from('user_store_profiles').upsert({
      user_id: u.id,
      shopee_store_name: name,
      shopee_shop_id: shop.shop_id,
      source_url: url || null,
      snap_id: snapUuid(),
      updated_at: now,
    }, { onConflict: 'user_id' });
    var profileRes = await client.from('user_profiles').upsert({
      user_id: u.id,
      shopee_store_name: name,
      shopee_store_url: url || null,
      seller_status: 'existing',
      updated_at: now,
    }, { onConflict: 'user_id' });
    return { storeError: writeError(storeRes), profileError: writeError(profileRes) };
  }

  async function flushSelectedProducts(shop) {
    if (!user() || !host || !host.addTrackedProduct) return 0;
    if (!_savedProducts.length) syncTrackedFromSelection();
    var rows = _savedProducts.slice(0, TRACK_MAX);
    var n = 0;
    for (var i = 0; i < rows.length; i++) {
      var ok = await host.addTrackedProduct(rows[i], { ensure: true, quiet: true });
      if (ok) n++;
    }
    return n;
  }

  async function flushAccount() {
    rememberedShop();
    var shop = _shop;
    var u = user();
    if (!u || !shop || !(Number(shop.shop_id) > 0)) return { ok: false, reason: 'no-session-or-shop' };
    var saved = await saveStoreProfile(shop);
    var tracked = await flushSelectedProducts(shop);
    var client = sb();
    var profile = null;
    var store = null;
    var products = null;
    var readError = null;
    if (client) {
      var p = await client.from('user_profiles')
        .select('shopee_store_url,shopee_store_name,seller_status')
        .eq('user_id', u.id)
        .maybeSingle();
      var s = await client.from('user_store_profiles')
        .select('shopee_shop_id,shopee_store_name,source_url,snap_id')
        .eq('user_id', u.id)
        .maybeSingle();
      var t = await client.from('user_tracked_products')
        .select('item_id,shop_id,product_name')
        .eq('user_id', u.id);
      profile = p && p.data || null;
      store = s && s.data || null;
      products = t && t.data || null;
      readError = writeError(p) || writeError(s) || writeError(t);
    }
    return {
      ok: !saved.storeError && !saved.profileError && !readError,
      storeError: saved.storeError,
      profileError: saved.profileError,
      readError: readError,
      tracked: tracked,
      profile: profile,
      store: store,
      products: products,
    };
  }

  async function loadProfileFromDb() {
    var client = sb();
    var u = user();
    if (!client || !u) return rememberedShop();
    try {
      var res = await client.from('user_store_profiles')
        .select('shopee_store_name,shopee_shop_id,snap_id')
        .eq('user_id', u.id)
        .maybeSingle();
      var row = res && res.data;
      if (row && row.shopee_shop_id) {
        if (row.snap_id) _claimSnapId = String(row.snap_id);
        rememberShop({ shop_id: row.shopee_shop_id, store_name: row.shopee_store_name || '' });
        return _shop;
      }
    } catch (_) {}
    return rememberedShop();
  }

  /**
   * Second device: a finished account (completed prefs or a saved shop) skips
   * the doors. An in-progress door on this browser is left alone.
   */
  async function hydrateServerVisitor() {
    var client = sb();
    var u = user();
    if (!client || !u) return;
    var localDoor = !!intent() || !!(document.body && document.body.classList.contains('alat-focus'));
    try {
      var shopRes = await client.from('user_store_profiles')
        .select('shopee_store_name,shopee_shop_id,snap_id')
        .eq('user_id', u.id)
        .maybeSingle();
      var row = shopRes && shopRes.data;
      if (row && row.snap_id) _claimSnapId = String(row.snap_id);
      if (row && row.shopee_shop_id && !rememberedShop()) {
        rememberShop({ shop_id: row.shopee_shop_id, store_name: row.shopee_store_name || '' });
      }
      if (localDoor) return;
      var prefRes = await client.from('user_onboarding_prefs')
        .select('completed_at,seller_status')
        .eq('user_id', u.id)
        .maybeSingle();
      var pref = prefRes && prefRes.data;
      if (pref && pref.completed_at && host && host.markOnboardingDone) {
        host.markOnboardingDone(pref.seller_status || '');
      }
      if (row && row.shopee_shop_id) markWizardDone();
    } catch (_) {}
  }

  var _landTimer = 0;
  var _landGen = 0;

  function stopLandLoop() {
    _landGen += 1;
    if (_landTimer) {
      clearTimeout(_landTimer);
      _landTimer = 0;
    }
  }

  function startLandLoop(root) {
    stopLandLoop();
    var gen = _landGen;
    var land = root.querySelector('#myt-land') || root;
    var typeEl = land.querySelector('#myt-land-type');
    var rankEl = land.querySelector('#myt-land-rank');
    var pctEl = land.querySelector('#myt-land-pct');
    var spider = land.querySelector('#myt-land-spider');
    var text = 'shopee.co.id/kaospolosmurah.id';
    var charMs = 110;
    var typeMs = text.length * charMs + 700;
    var loadMs = 2000;
    var playMs = 5600;
    var holdMs = 8400;
    var spiderEvery = 4000;
    var total = typeMs + loadMs + playMs + holdMs;
    var spiderShapes = [
      '160,52 224,92 200,178 120,168 96,92',
      '160,40 236,86 194,186 112,164 84,98',
      '160,60 218,100 210,172 128,184 102,86',
      '160,46 230,90 186,182 108,158 88,104'
    ];
    var reduced = false;
    try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) {}
    function setNums(rank, top) {
      if (rankEl) rankEl.textContent = '#' + rank;
      if (pctEl) pctEl.textContent = 'Top ' + top + '%';
    }
    function setSpider(idx) {
      if (!spider) return;
      spider.setAttribute('points', spiderShapes[idx % spiderShapes.length]);
    }
    if (reduced) {
      land.setAttribute('data-phase', 'still');
      if (typeEl) typeEl.textContent = text;
      setNums(3, 13);
      setSpider(0);
      return;
    }
    var elapsed = 0;
    var last = Date.now();
    var lastSpider = -1;
    function tick() {
      if (gen !== _landGen) return;
      if (!land.isConnected) {
        stopLandLoop();
        return;
      }
      var now = Date.now();
      var input = land.querySelector('#alat-shop-q');
      var paused = !input || document.activeElement === input || String(input.value || '').trim().length > 0;
      land.classList.toggle('is-paused', paused);
      if (!paused) elapsed += now - last;
      last = now;
      if (elapsed >= total) elapsed = 0;
      var phase = 'type';
      var local = elapsed;
      if (local < typeMs) {
        if (typeEl) typeEl.textContent = text.slice(0, Math.min(text.length, Math.floor(local / charMs)));
        if (local < 50) setNums(0, 0);
      } else if (local < typeMs + loadMs) {
        phase = 'load';
        if (typeEl) typeEl.textContent = 'Membandingkan…';
      } else if (local < typeMs + loadMs + playMs) {
        phase = 'play';
        var p = (local - typeMs - loadMs) / playMs;
        var ease = 1 - Math.pow(1 - Math.min(1, p), 3);
        setNums(Math.max(1, Math.round(3 * ease)), Math.max(1, Math.round(13 * ease)));
        setSpider(0);
      } else {
        phase = 'hold';
        setNums(3, 13);
        if (!paused) {
          var holdLocal = local - typeMs - loadMs - playMs;
          var spiderIdx = Math.floor(holdLocal / spiderEvery) % spiderShapes.length;
          if (spiderIdx !== lastSpider) {
            lastSpider = spiderIdx;
            setSpider(spiderIdx);
          }
        }
      }
      if (land.getAttribute('data-phase') !== phase) land.setAttribute('data-phase', phase);
      _landTimer = setTimeout(tick, 40);
    }
    land.setAttribute('data-phase', 'type');
    if (typeEl) typeEl.textContent = '';
    setNums(0, 0);
    setSpider(0);
    tick();
  }

  function renderConnect() {
    var root = $('alat-root');
    if (!root) return;
    stopLandLoop();
    root.className = 'alat-page myt-land-page';
    _step = 1;
    root.innerHTML =
      '<div class="myt-land" id="myt-land">' +
        '<header class="myt-land-hero">' +
          '<p class="myt-land-kicker">My Toko</p>' +
          '<h2>Benchmark toko dan produkmu dengan <em>kompetitor</em></h2>' +
          '<p class="myt-land-lead">Lihat posisi tokomu di satu kata kunci.</p>' +
        '</header>' +
        '<div class="myt-land-bar">' +
          '<input type="text" id="alat-shop-q" class="alat-input" placeholder="https://shopee.co.id/namatoko" autocomplete="off" enterkeyhint="go">' +
          '<button type="button" class="btn-primary" id="alat-shop-go">Analisis toko</button>' +
        '</div>' +
        '<p class="alat-err" id="alat-shop-err" hidden></p>' +
        '<div id="alat-shop-picker" class="alat-picker" hidden></div>' +
        '<section class="myt-land-stage" aria-hidden="true">' +
          '<article class="myt-land-card">' +
            '<div class="myt-land-chip"><span id="myt-land-type"></span><i class="myt-land-caret"></i></div>' +
            '<header class="myt-land-shop">' +
              '<span class="myt-land-avatar">' +
                '<img src="/images/dir-cats/fashion.webp" alt="" width="40" height="40" loading="lazy" decoding="async">' +
              '</span>' +
              '<div>' +
                '<b><img class="myt-land-shopee" src="/images/suppliers/shopee.svg" alt="" width="14" height="14">Kaos Polos Murah ID</b>' +
                '<small>contoh</small>' +
              '</div>' +
            '</header>' +
            '<div class="myt-land-tabs"><span class="is-on">Ringkasan</span><span>Produk</span><span>Kompetitor</span></div>' +
            '<div class="myt-land-live">' +
              '<p class="myt-lay-kw">di kata kunci ini · kaos polos oversize</p>' +
              '<div class="myt-lay-top">' +
                '<section class="myt-bench-card myt-lay-posisi">' +
                  '<h3>Posisi toko</h3>' +
                  '<b class="myt-lay-rank" id="myt-land-rank">#0</b>' +
                  '<span>dari 24 toko</span>' +
                '</section>' +
                '<section class="myt-bench-card">' +
                  '<h3>Peringkat penjualan</h3>' +
                  '<div class="myt-lay-rankrow">' +
                    '<ol class="myt-lay-ol">' +
                      '<li class="is-r1"><b class="myt-lay-place">1</b><span class="myt-lay-name">KaosBasic Store</span><b class="myt-lay-amt">8,6 jt</b></li>' +
                      '<li class="is-r2"><b class="myt-lay-place">2</b><span class="myt-lay-name">PolosSupply Indo</span><b class="myt-lay-amt">6,1 jt</b></li>' +
                      '<li class="is-r3 is-mine"><b class="myt-lay-place">3</b><span class="myt-lay-name">Kaos Polos Murah ID (Kamu)</span><b class="myt-lay-amt">4,2 jt</b></li>' +
                    '</ol>' +
                    '<div class="myt-lay-pct"><b id="myt-land-pct">Top 0%</b><span>di kata kunci ini</span></div>' +
                  '</div>' +
                '</section>' +
              '</div>' +
              '<div class="myt-bench-split">' +
                '<section class="myt-bench-card">' +
                  '<h3>Perbandingan</h3>' +
                  '<table class="myt-bench-table myt-cmp">' +
                    '<thead><tr><th>Metrik</th><th>Toko kamu</th><th>Rata-rata</th><th></th></tr></thead>' +
                    '<tbody>' +
                      '<tr><td>Penjualan</td><td><b>4,2 jt</b><small>perkiraan</small></td><td>3,1 jt</td><td><span class="myt-bench-delta is-up">↑ +35%</span></td></tr>' +
                      '<tr><td>Jumlah produk</td><td>14</td><td>18</td><td><span class="myt-bench-delta is-down">↓ -22%</span></td></tr>' +
                      '<tr><td>Penilaian</td><td>4,9</td><td>4,7</td><td><span class="myt-bench-delta is-up">↑ +4%</span></td></tr>' +
                      '<tr><td>Ulasan</td><td>12,4 rb</td><td>9,8 rb</td><td><span class="myt-bench-delta is-up">↑ +27%</span></td></tr>' +
                      '<tr><td>Harga rata-rata</td><td>Rp 45 rb</td><td>Rp 52 rb</td><td><span class="myt-bench-delta is-up">↑ -13%</span></td></tr>' +
                    '</tbody>' +
                  '</table>' +
                '</section>' +
                '<section class="myt-bench-card">' +
                  '<h3>Indeks</h3>' +
                  '<svg class="myt-chart myt-land-spider-svg" viewBox="0 0 320 236" aria-hidden="true">' +
                    '<g stroke="#E8E8E8" stroke-width="1">' +
                      '<line x1="160" y1="118" x2="160" y2="50"/>' +
                      '<line x1="160" y1="118" x2="224" y2="92"/>' +
                      '<line x1="160" y1="118" x2="200" y2="178"/>' +
                      '<line x1="160" y1="118" x2="120" y2="178"/>' +
                      '<line x1="160" y1="118" x2="96" y2="92"/>' +
                    '</g>' +
                    '<circle cx="160" cy="118" r="45" fill="#E8E0D4" fill-opacity="0.45" stroke="#C8C2B4"/>' +
                    '<polygon class="myt-land-spider" id="myt-land-spider" points="160,52 224,92 200,178 120,168 96,92" fill="#B5202A" fill-opacity="0.18" stroke="#B5202A" stroke-width="2"/>' +
                    '<text x="160" y="36" text-anchor="middle" font-size="10" fill="#1A1A1A">Penjualan <tspan fill="#16A34A" font-weight="700">135</tspan></text>' +
                    '<text x="250" y="90" text-anchor="start" font-size="10" fill="#1A1A1A">Produk <tspan fill="#DC2626" font-weight="700">78</tspan></text>' +
                    '<text x="220" y="198" text-anchor="middle" font-size="10" fill="#1A1A1A">Penilaian <tspan fill="#16A34A" font-weight="700">104</tspan></text>' +
                    '<text x="100" y="198" text-anchor="middle" font-size="10" fill="#1A1A1A">Ulasan <tspan fill="#16A34A" font-weight="700">127</tspan></text>' +
                    '<text x="70" y="90" text-anchor="end" font-size="10" fill="#1A1A1A">Harga <tspan fill="#16A34A" font-weight="700">87</tspan></text>' +
                  '</svg>' +
                  '<p class="myt-lay-legend"><i class="is-you"></i> Kamu <i class="is-avg"></i> Rata-rata = 100</p>' +
                '</section>' +
              '</div>' +
              '<div class="myt-bench-split">' +
                '<section class="myt-bench-card">' +
                  '<h3>Peringkat kompetitor</h3>' +
                  '<table class="myt-bench-table">' +
                    '<thead><tr><th>#</th><th>Toko</th><th>Penjualan</th><th>Produk</th><th>Nilai</th></tr></thead>' +
                    '<tbody>' +
                      '<tr class="myt-land-row"><td>1</td><td><span class="myt-land-shopcell"><i style="background:#F3D6A5">K</i>KaosBasic Store</span></td><td>8,6 jt<small>perkiraan</small></td><td>28</td><td>4,8</td></tr>' +
                      '<tr class="myt-land-row"><td>2</td><td><span class="myt-land-shopcell"><i style="background:#D8E4F0">P</i>PolosSupply Indo</span></td><td>6,1 jt<small>perkiraan</small></td><td>19</td><td>4,9</td></tr>' +
                      '<tr class="myt-land-row is-mine"><td>3</td><td><span class="myt-land-shopcell"><i class="is-photo"><img src="/images/dir-cats/fashion.webp" alt=""></i>Kaos Polos Murah ID<small>Kamu</small></span></td><td>4,2 jt<small>perkiraan</small></td><td>14</td><td>4,9</td></tr>' +
                      '<tr class="myt-land-row"><td>4</td><td><span class="myt-land-shopcell"><i style="background:#E8D5F0">O</i>Oversize Official</span></td><td>3,4 jt<small>perkiraan</small></td><td>22</td><td>4,7</td></tr>' +
                      '<tr class="myt-land-row"><td>5</td><td><span class="myt-land-shopcell"><i style="background:#D9E8D4">C</i>Cotton House ID</span></td><td>2,8 jt<small>perkiraan</small></td><td>11</td><td>4,8</td></tr>' +
                    '</tbody>' +
                  '</table>' +
                '</section>' +
                '<section class="myt-bench-card">' +
                  '<h3>Tren penjualan</h3>' +
                  '<div class="myt-tren">' +
                  '<svg class="myt-chart" viewBox="0 0 300 168" aria-hidden="true">' +
                    '<g stroke="rgba(0,0,0,.06)" stroke-width="1">' +
                      '<line x1="40" y1="24" x2="288" y2="24"/>' +
                      '<line x1="40" y1="64" x2="288" y2="64"/>' +
                      '<line x1="40" y1="104" x2="288" y2="104"/>' +
                      '<line x1="40" y1="144" x2="288" y2="144"/>' +
                    '</g>' +
                    '<text x="36" y="27" text-anchor="end" font-size="10" fill="#9CA3AF">4jt</text>' +
                    '<text x="36" y="147" text-anchor="end" font-size="10" fill="#9CA3AF">0</text>' +
                    '<path class="myt-land-line-peer" d="M40 120 C80 112, 130 100, 180 92 S250 78, 288 70" fill="none" stroke="#C9974B" stroke-width="2"/>' +
                    '<path class="myt-land-line-peer" d="M40 132 C90 128, 150 118, 210 110 S260 98, 288 96" fill="none" stroke="#8A8A8A" stroke-width="2"/>' +
                    '<path d="M40 140 C65 148, 88 88, 118 108 S158 150, 188 72 S228 40, 258 118 S275 132, 288 58 L288 144 L40 144 Z" fill="rgba(181,32,42,.06)" stroke="none"/>' +
                    '<path class="myt-land-line-you" d="M40 140 C65 148, 88 88, 118 108 S158 150, 188 72 S228 40, 258 118 S275 132, 288 58" fill="none" stroke="#B5202A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
                    '<circle cx="40" cy="140" r="3" fill="#B5202A" stroke="#B5202A"/>' +
                    '<circle cx="118" cy="108" r="3" fill="#B5202A"/>' +
                    '<circle cx="188" cy="72" r="3" fill="#B5202A"/>' +
                    '<circle cx="258" cy="118" r="3" fill="#fff" stroke="#B5202A" stroke-width="1.5"/>' +
                    '<circle cx="288" cy="58" r="3" fill="#B5202A"/>' +
                    '<text x="40" y="160" font-size="10" fill="#9CA3AF">1 Okt</text>' +
                    '<text x="164" y="160" text-anchor="middle" font-size="10" fill="#9CA3AF">15 Okt</text>' +
                    '<text x="288" y="160" text-anchor="end" font-size="10" fill="#9CA3AF">29 Okt</text>' +
                  '</svg>' +
                  '<ul class="myt-tren-legend chart-legend">' +
                    '<li class="row"><i class="swatch" style="background:#B5202A"></i><span>Kaos Polos Murah ID</span></li>' +
                    '<li class="row"><i class="swatch" style="background:#C9974B"></i><span>Kompetitor</span></li>' +
                  '</ul>' +
                  '</div>' +
                '</section>' +
              '</div>' +
            '</div>' +
          '</article>' +
        '</section>' +
      '</div>';
    $('alat-shop-go')?.addEventListener('click', function () { void searchShop(); });
    $('alat-shop-q')?.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); void searchShop(); }
    });
    startLandLoop(root);
  }

  /** Connect step → door choice (or Beranda if wizard already finished). */
  function backFromConnect() {
    log('alat_connect_back', {});
    if (!isWizardDone()) {
      clearDoorChoice();
      exitFocus();
      openSift();
      return;
    }
    exitFocus();
    dismissSignupCta();
    if (host && host.renderLanding) host.renderLanding();
    else if (host && host.setView) host.setView('landing');
  }

  function skipConnect() {
    log('alat_connect_skipped', {});
    markWizardDone();
    exitFocus();
    dismissSignupCta();
    if (host && host.showToast) {
      host.showToast('Oke — tempel toko kapan saja di My Toko.');
    }
    if (host && host.renderLanding) host.renderLanding();
    else if (host && host.setView) host.setView('landing');
  }

  function showErr(msg) {
    var el = $('alat-shop-err');
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || '';
  }

  async function searchShop() {
    var client = sb();
    if (!client) { showErr('Koneksi data belum siap. Muat ulang sebentar.'); return; }
    var parsed = parseShopInput($('alat-shop-q')?.value);
    if (!parsed) { showErr('Masukkan nama toko atau link Shopee.'); return; }
    showErr('');
    var go = $('alat-shop-go');
    if (go) { go.disabled = true; go.textContent = 'Mencari…'; }
    try {
      if (parsed.shopId) {
        var hit = await lookupShopId(parsed.shopId);
        if (hit) {
          await beginOnboard(hit, parsed.url || ('https://shopee.co.id/shop/' + parsed.shopId), false);
          return;
        }
        await beginOnboard(
          { shop_id: parsed.shopId, store_name: 'Toko ' + parsed.shopId },
          parsed.url || ('https://shopee.co.id/shop/' + parsed.shopId),
          true
        );
        return;
      }
      if (parsed.url) {
        var nameHint = parsed.q || '';
        if (nameHint) {
          var named = await findShopsByName(nameHint, 8);
          var exactName = named.filter(function (r) { return r.match_kind === 'exact'; });
          if (exactName.length === 1) {
            await beginOnboard(
              exactName[0],
              'https://shopee.co.id/shop/' + exactName[0].shop_id,
              true
            );
            return;
          }
        }
        await beginOnboard(
          { shop_id: null, store_name: nameHint || 'Toko Shopee' },
          parsed.url,
          true
        );
        return;
      }
      var rows = await findShopsByName(parsed.q, 8);
      if (!rows.length) {
        showErr('Toko "' + parsed.q + '" belum ada di data kami. Tempel link toko Shopee lengkap supaya kami ambil produknya sekarang.');
        return;
      }
      var exact = rows.filter(function (r) { return r.match_kind === 'exact'; });
      if (exact.length === 1) {
        await beginOnboard(exact[0], 'https://shopee.co.id/shop/' + exact[0].shop_id, false);
        return;
      }
      renderPicker(rows);
    } finally {
      if (go) { go.disabled = false; go.textContent = 'Analisis toko'; }
    }
  }

  async function requestShopScrape(url, shop) {
    var client = sb();
    if (!client || !url) return null;
    try {
      var res = await client.rpc('request_shop_scrape', {
        p_client: clientId(),
        p_source_url: url,
        p_shop_id: shop && shop.shop_id ? Number(shop.shop_id) : null,
        p_store_name: (shop && shop.store_name) || '',
      });
      var d = res && res.data;
      if (d && d.ok && d.job_id) return d;
      if (d && d.reason === 'rate_limited') return d;
    } catch (_) {}
    return null;
  }

  async function pollScrapeJob(jobId, onTick) {
    var client = sb();
    if (!client || !jobId) return null;
    var started = Date.now();
    while (Date.now() - started < SCRAPE_WAIT_MS) {
      try {
        var res = await client.rpc('get_shop_scrape_job', {
          p_job_id: jobId,
          p_client: clientId(),
        });
        var d = res && res.data;
        if (d && d.ok) {
          if (typeof onTick === 'function') onTick(d);
          if (d.status === 'done' || d.status === 'failed') return d;
        }
      } catch (_) {}
      await new Promise(function (r) { setTimeout(r, SCRAPE_POLL_MS); });
    }
    return { ok: true, status: 'timeout', job_id: jobId };
  }

  async function beginOnboard(row, url, needScrape) {
    var shop = {
      shop_id: row.shop_id != null ? row.shop_id : null,
      store_name: row.store_name || (row.shop_id ? ('Toko ' + row.shop_id) : 'Toko Shopee'),
    };
    _pendingUrl = url || '';
    _scrapeJobId = '';
    if (shop.shop_id) {
      rememberShop(shop);
      await saveStoreProfile(shop);
      log('alat_shop_claimed', { shop_id: shop.shop_id, via: needScrape ? 'url_scrape' : 'db' });
    } else {
      _shop = shop;
      persistProfile();
    }
    if (needScrape && url) {
      var queued = await requestShopScrape(url, shop);
      if (queued && queued.job_id) {
        _scrapeJobId = String(queued.job_id);
        persistProfile();
      }
    } else if (url && shop.shop_id) {
      // Known shop: still queue a soft refresh when URL was pasted (best-effort).
      var soft = await requestShopScrape(url, shop);
      if (soft && soft.job_id) {
        _scrapeJobId = String(soft.job_id);
        persistProfile();
      }
    }
    if (wantsFullWizard()) renderPersonalInfo(shop);
    else await beginQuickConnect(shop);
  }

  function readAlertsFromForm() {
    _alerts.email = !!$('alat-alert-email')?.checked;
    _alerts.wa = !!$('alat-alert-wa')?.checked;
    _alerts.wa_number = String($('alat-wa-num')?.value || '').replace(/\D/g, '').slice(0, 20);
    var cad = document.querySelector('input[name="alat-cadence"]:checked');
    _alerts.cadence = cad && cad.value === 'weekly' ? 'weekly' : 'daily';
    persistProfile();
  }

  function renderPersonalInfo(shop) {
    var root = $('alat-root');
    if (!root) return;
    root.className = 'alat-page';
    _step = 2;
    var scrapeNote = _scrapeJobId
      ? '<p class="alat-hint" id="alat-scrape-status">Sedang mengambil produk toko di latar… isi kabar di bawah, tidak perlu menunggu.</p>'
      : '<p class="alat-hint" id="alat-scrape-status">Toko sudah dikenal di data kami — lanjut isi kabar, lalu pilih produk.</p>';
    root.innerHTML =
      progressHtml(2, 'Kabar kompetitor') +
      '<section class="alat-card">' +
        '<p class="alat-kicker">' + esc(shop.store_name || 'Toko') + '</p>' +
        '<h2>Mau dikabari perubahan kompetitor?</h2>' +
        '<p class="alat-lead">Opsional. Preferensi tersimpan di perangkat ini. Produk toko tetap diambil meski kamu lewati.</p>' +
        scrapeNote +
        '<div class="myt-alert-channels" style="margin-top:12px">' +
          '<label class="myt-alert-card' + (_alerts.email ? ' is-on' : '') + '">' +
            '<input type="checkbox" id="alat-alert-email"' + (_alerts.email ? ' checked' : '') + '>' +
            '<span><b>Email</b><small>Ke email akun LarisID</small></span>' +
          '</label>' +
          '<label class="myt-alert-card' + (_alerts.wa ? ' is-on' : '') + '">' +
            '<input type="checkbox" id="alat-alert-wa"' + (_alerts.wa ? ' checked' : '') + '>' +
            '<span><b>WhatsApp</b><small>Pesan harian singkat</small></span>' +
          '</label>' +
        '</div>' +
        '<div class="alat-row" id="alat-wa-row"' + (_alerts.wa ? '' : ' hidden') + ' style="margin-top:12px">' +
          '<label class="alat-label" for="alat-wa-num" style="width:100%;margin:0">Nomor WhatsApp</label>' +
          '<input type="tel" id="alat-wa-num" class="alat-input" inputmode="tel" placeholder="0812xxxxxxxx" value="' + esc(_alerts.wa_number || '') + '">' +
        '</div>' +
        '<fieldset class="myt-cadence">' +
          '<legend>Frekuensi</legend>' +
          '<label><input type="radio" name="alat-cadence" value="daily"' +
            (_alerts.cadence !== 'weekly' ? ' checked' : '') + '> Setiap hari</label>' +
          '<label><input type="radio" name="alat-cadence" value="weekly"' +
            (_alerts.cadence === 'weekly' ? ' checked' : '') + '> Sekali seminggu</label>' +
        '</fieldset>' +
        '<div class="alat-row alat-row-end" style="margin-top:16px">' +
          '<button type="button" class="btn-ghost" id="alat-kabar-back">Ganti toko</button>' +
          '<button type="button" class="btn-primary" id="alat-kabar-go">Lanjut</button>' +
        '</div>' +
        '<p class="alat-err" id="alat-kabar-err" hidden></p>' +
      '</section>';

    function syncCards() {
      document.querySelectorAll('.myt-alert-card').forEach(function (lab) {
        var on = !!lab.querySelector('input')?.checked;
        lab.classList.toggle('is-on', on);
      });
      var row = $('alat-wa-row');
      if (row) row.hidden = !$('alat-alert-wa')?.checked;
    }
    $('alat-alert-email')?.addEventListener('change', syncCards);
    $('alat-alert-wa')?.addEventListener('change', syncCards);
    $('alat-kabar-back')?.addEventListener('click', function () { clearShopAndReconnect(); });
    $('alat-kabar-go')?.addEventListener('click', function () { void finishPersonalInfo(shop); });
  }

  function busyMotionReduced() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function stopBusyChrome() {
    _busyTimers.forEach(function (t) { clearTimeout(t); });
    _busyTimers = [];
    if (_busyFactTimer) {
      clearInterval(_busyFactTimer);
      _busyFactTimer = null;
    }
  }

  function paintBusyFact(i, instant) {
    var el = $('alat-busy-fact');
    if (!el || !BUSY_FACTS.length) return;
    var text = BUSY_FACTS[i % BUSY_FACTS.length];
    if (instant || busyMotionReduced()) {
      el.classList.remove('is-swap');
      el.textContent = text;
      return;
    }
    el.classList.add('is-swap');
    var swap = setTimeout(function () {
      var node = $('alat-busy-fact');
      if (!node) return;
      node.textContent = text;
      node.classList.remove('is-swap');
    }, 180);
    _busyTimers.push(swap);
  }

  function startBusyChrome() {
    stopBusyChrome();
    _busyFactIdx = Math.floor(Math.random() * BUSY_FACTS.length);
    paintBusyFact(_busyFactIdx, true);
    _busyFactTimer = setInterval(function () {
      _busyFactIdx = (_busyFactIdx + 1) % BUSY_FACTS.length;
      paintBusyFact(_busyFactIdx);
    }, BUSY_FACT_MS);

    var fill = $('alat-busy-fill');
    if (!fill) return;
    fill.style.transition = busyMotionReduced() ? 'none' : 'width .32s ease-out';
    fill.style.width = '0%';
    BUSY_SPURTS.forEach(function (pair) {
      var t = setTimeout(function () {
        var node = $('alat-busy-fill');
        if (node) node.style.width = pair[1] + '%';
      }, pair[0]);
      _busyTimers.push(t);
    });
  }

  function busyChromeHtml() {
    return '<div class="alat-busy" id="alat-kabar-busy" role="status" aria-live="polite">' +
      '<div class="alat-busy-bar" aria-hidden="true"><span class="alat-busy-fill" id="alat-busy-fill"></span></div>' +
      '<span class="alat-busy-spin" aria-hidden="true"></span>' +
      '<p class="alat-busy-title">Menganalisis produk...</p>' +
      '<p class="alat-busy-eta">Biasanya selesai sekitar 45 detik.</p>' +
      '<p class="alat-busy-msg" id="alat-kabar-busy-msg"></p>' +
      '<div class="alat-busy-factwrap">' +
        '<img class="alat-busy-mascot" src="/images/brand/mascot-ask-face.webp" alt="" width="72" height="72">' +
        '<div class="alat-busy-factbody">' +
          '<p class="alat-busy-factkicker">Tahu nggak?</p>' +
          '<p class="alat-busy-fact" id="alat-busy-fact"></p>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function setBusyStatus(msg) {
    var text = msg || 'Menyiapkan produk toko…';
    var label = $('alat-kabar-busy-msg');
    if (label) label.textContent = text;
    var status = $('alat-scrape-status');
    if (status) status.textContent = text;
  }

  /** Full-page fun-facts wait. Not the kabar form. */
  function renderBusyWait(shop, msg) {
    stopBusyChrome();
    var root = $('alat-root');
    if (!root) return;
    root.className = 'alat-page';
    root.innerHTML =
      '<section class="alat-card is-busy">' +
        '<p class="alat-kicker">' + esc((shop && shop.store_name) || 'Toko') + '</p>' +
        busyChromeHtml() +
      '</section>';
    setBusyStatus(msg);
    startBusyChrome();
  }

  function setKabarBusy(msg) {
    var card = document.querySelector('#alat-root .alat-card');
    if (!card) return null;
    var busy = $('alat-kabar-busy');
    var fresh = !busy;
    if (!busy) {
      card.insertAdjacentHTML('beforeend', busyChromeHtml());
      busy = $('alat-kabar-busy');
    }
    card.classList.add('is-busy');
    var go = $('alat-kabar-go');
    var back = $('alat-kabar-back');
    if (go) { go.disabled = true; go.setAttribute('aria-busy', 'true'); }
    if (back) back.disabled = true;
    document.querySelectorAll('#alat-root .alat-card input, #alat-root .alat-card label').forEach(function (el) {
      if (el.tagName === 'INPUT') el.disabled = true;
      else el.setAttribute('aria-disabled', 'true');
    });
    setBusyStatus(msg);
    if (fresh) startBusyChrome();
    return busy;
  }

  function sayBusy(msg) {
    if ($('alat-kabar-busy')) setBusyStatus(msg);
    else setKabarBusy(msg);
  }

  /**
   * Poll the Mac shop scrape, then load listings.
   * Returns loadShopWork's 'center' | 'track' | 'backup', or 'backup' on ext fallback.
   */
  async function awaitScrapeThenLoad(shop, loadOpts) {
    loadOpts = loadOpts || { freshListings: true };
    sayBusy('Menyiapkan produk toko…');

    if (_scrapeJobId) {
      var already = [];
      if (shop.shop_id) {
        try { already = await fetchTokoListings(shop.shop_id); } catch (_) { already = []; }
      }
      // Always wait the full scrape budget. Keyword-DB "already" is often 1–few
      // products (whatever hit our scrapes), not the full toko — a 12s early exit
      // left sellers stuck with that partial set while the Mac snap finished later.
      sayBusy(already.length
        ? 'Mengambil semua produk toko…'
        : 'Mengambil produk toko…');
      var job = await pollScrapeJob(_scrapeJobId, function (d) {
        if (!d) return;
        if (d.status === 'claimed' || d.status === 'pending') {
          sayBusy('Mac kami sedang membuka halaman toko…');
        } else if (d.status === 'done') {
          sayBusy('Produk toko siap…');
        } else if (d.status === 'failed') {
          sayBusy('Ambil otomatis gagal — menyiapkan cadangan…');
        }
      });
      if (!job || (job.status !== 'done' && job.status !== 'failed')) {
        job = { ok: true, status: 'timeout', job_id: _scrapeJobId };
      }
      if (job && job.status === 'done' && job.snap_id) {
        _claimSnapId = String(job.snap_id);
        if (job.shop_id) shop.shop_id = job.shop_id;
        if (job.store_name) shop.store_name = job.store_name;
        rememberShop(shop);
        sayBusy('Menyimpan toko…');
        await saveStoreProfile(shop);
        persistProfile();
        sayBusy('Memuat produk toko…');
        return loadShopWork(shop, loadOpts);
      }
      if (job && (job.status === 'failed' || job.status === 'timeout') && !already.length) {
        // Fall through to extension if nothing in DB.
      } else if (already.length) {
        rememberShop(shop);
        sayBusy('Memuat produk toko…');
        return loadShopWork(shop, loadOpts);
      }
    }

    if (!shop.shop_id) {
      renderExtBackup(shop, 'Belum dapat shop id dari link itu.');
      return 'backup';
    }
    rememberShop(shop);
    sayBusy('Memuat produk toko…');
    return loadShopWork(shop, loadOpts);
  }

  async function finishPersonalInfo(shop) {
    readAlertsFromForm();
    var err = $('alat-kabar-err');
    if (err) { err.hidden = true; err.textContent = ''; }
    await awaitScrapeThenLoad(shop, { freshListings: true });
  }

  /** Past onboarding: fun facts, then the bench. No kabar / track / analisis UI. */
  async function beginQuickConnect(shop) {
    renderBusyWait(shop, 'Menyiapkan produk toko…');
    var where = await awaitScrapeThenLoad(shop, {
      center: true,
      freshListings: true,
      autoPeers: true,
      keepBusy: true,
    });
    if (where === 'center') markWizardDone();
  }

  function renderExtBackup(shop, reason) {
    stopBusyChrome();
    var root = $('alat-root');
    if (!root) return;
    root.className = 'alat-page';
    var wizard = wantsFullWizard();
    var tail = wizard
      ? ' Preferensi kabar sudah tersimpan.'
      : '';
    root.innerHTML =
      (wizard ? progressHtml(2, 'Cadangan ekstensi') : '') +
      '<section class="alat-card">' +
        '<p class="alat-kicker">' + esc(shop.store_name || 'Toko') + '</p>' +
        '<h2>Ambil lewat ekstensi LarisID</h2>' +
        '<p class="alat-lead">' + esc(reason || 'Sapuan otomatis belum berhasil.') +
          ' Pasang ekstensi, buka halaman toko Shopee-mu, ketuk “Ini toko saya”.' + tail + '</p>' +
        '<div class="alat-row" style="margin-top:12px">' +
          '<a class="btn-primary" id="alat-ext-cws" href="' + esc(cwsExtUrl()) + '" target="_blank" rel="noopener">Pasang ekstensi</a>' +
          '<button type="button" class="btn-ghost" id="alat-ext-retry">Coba link lagi</button>' +
        '</div>' +
      '</section>';
    $('alat-ext-retry')?.addEventListener('click', function () { clearShopAndReconnect(); });
  }

  async function findShopsByName(q, limit) {
    var client = sb();
    var needle = String(q || '').trim();
    if (!client || !needle) return [];
    // Prefer RPC when signed in; anon falls through to public mv_shops.
    if (user()) {
      try {
        var res = await client.rpc('find_shops_by_name', { p_q: needle, p_limit: limit || 8 });
        if (!res.error) return res.data || [];
      } catch (_) {}
    }
    var low = needle.toLowerCase();
    var res2 = await client.from('mv_shops')
      .select('shop_id,store_name,n_listings,total_sold,location')
      .ilike('store_name', '%' + needle + '%')
      .order('n_listings', { ascending: false })
      .limit(limit || 8);
    return (res2.data || []).map(function (r) {
      var name = String(r.store_name || '').toLowerCase();
      return Object.assign({}, r, {
        match_kind: name === low ? 'exact' : (name.indexOf(low) === 0 ? 'prefix' : 'contains'),
      });
    });
  }

  async function lookupShopId(shopId) {
    var client = sb();
    if (!client) return null;
    var res = await client.from('mv_shops')
      .select('shop_id,store_name,n_listings,total_sold,location,canonical_category,last_seen_at')
      .eq('shop_id', shopId)
      .limit(1);
    var row = res && res.data && res.data[0];
    return row || null;
  }

  async function fetchShopLogo(shopId) {
    if (host && typeof host.getShopLogo === 'function') {
      try {
        var url = await host.getShopLogo(shopId);
        if (url) return String(url);
      } catch (_) {}
    }
    var client = sb();
    if (!client || !shopId) return '';
    try {
      var cached = await client.from('shop_logo_cache')
        .select('logo_url')
        .eq('shop_id', Number(shopId))
        .maybeSingle();
      if (cached && cached.data && cached.data.logo_url) return cached.data.logo_url;
    } catch (_) {}
    try {
      var inv = await client.functions.invoke('get-shop-logo', { body: { shop_id: Number(shopId) } });
      var d = inv && inv.data;
      if (d && (d.logo_url || d.logo)) return d.logo_url || d.logo;
    } catch (_) {}
    return '';
  }

  function thumb(url) {
    if (host && typeof host.imgThumb === 'function') return host.imgThumb(url) || url;
    var u = String(url || '');
    return /^https:\/\/cf\.shopee\.co\.id\/file\/[\w-]+$/.test(u) ? u + '_tn.webp' : u;
  }

  function shopInitials(name) {
    var words = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    if (/^\d+$/.test(words[0])) return words[0].slice(0, 2);
    return (words[0][0] + (words[1] ? words[1][0] : '')).toUpperCase();
  }

  async function fetchTokoListings(shopId) {
    var client = sb();
    if (!client) return [];
    if (user()) {
      try {
        var res = await client.rpc('get_toko_listings', { p_shop_id: Number(shopId) });
        if (!res.error && res.data) return res.data;
      } catch (_) {}
    }
    var res2 = await client.from('listings_deduped')
      .select('item_id,product_name,price,total_sold,rating,reviews,image_url,category,keyword')
      .eq('shop_id', Number(shopId))
      .eq('is_offtopic', false)
      .order('total_sold', { ascending: false })
      .limit(50);
    return res2.data || [];
  }

  async function fetchClaimSnapshot(snapId) {
    var client = sb();
    if (!client || !snapId) return null;
    try {
      var res = await client.rpc('get_shop_claim_snapshot', { p_snap_id: snapId });
      var d = res && res.data;
      if (d && d.ok) return d;
    } catch (_) {}
    return null;
  }

  function mergeTokoListings(scraped, snapRows) {
    var byId = Object.create(null);
    (scraped || []).forEach(function (p) {
      if (!p || p.item_id == null) return;
      byId[String(p.item_id)] = Object.assign({}, p, { from_snapshot: false });
    });
    (snapRows || []).forEach(function (p) {
      if (!p || p.item_id == null) return;
      var id = String(p.item_id);
      if (byId[id]) {
        if (!byId[id].image_url && p.image_url) byId[id].image_url = p.image_url;
        if (!byId[id].keyword && p.keyword) byId[id].keyword = p.keyword;
        return;
      }
      byId[id] = {
        item_id: p.item_id,
        product_name: p.product_name || '',
        price: p.price,
        total_sold: p.total_sold,
        reviews: p.reviews,
        rating: p.rating,
        image_url: p.image_url || '',
        category: p.category || '',
        keyword: p.keyword || '',
        from_snapshot: true,
      };
    });
    return Object.keys(byId).map(function (k) { return byId[k]; }).sort(function (a, b) {
      return (Number(b.total_sold) || 0) - (Number(a.total_sold) || 0);
    });
  }

  async function attachKeywords(listings) {
    var need = (listings || []).filter(function (p) {
      return p && p.item_id && !String(p.keyword || '').trim();
    });
    if (!need.length) return;
    var client = sb();
    if (!client) return;
    try {
      var res = await client.rpc('match_titles_to_keywords', {
        p_titles: need.map(function (p) {
          return {
            item_id: p.item_id,
            product_name: p.product_name || '',
            category: p.category || '',
          };
        }),
      });
      var map = res && res.data;
      if (typeof map === 'string') {
        try { map = JSON.parse(map); } catch (_) { map = {}; }
      }
      if (!map || typeof map !== 'object') return;
      listings.forEach(function (p) {
        if (!p || String(p.keyword || '').trim()) return;
        var kw = map[String(p.item_id)] || map[p.item_id];
        if (kw) p.keyword = kw;
      });
    } catch (_) {}
  }

  function anySnapshotListing() {
    return (_listings || []).some(function (p) { return p && p.from_snapshot; });
  }

  async function fetchCompetitivePosition(kw, shopId, itemId) {
    var client = sb();
    if (!client) return null;
    if (user()) {
      try {
        var res = await client.rpc('get_competitive_position', {
          p_keyword: kw,
          p_shop_id: Number(shopId),
          p_item_id: Number(itemId),
        });
        if (!res.error) return res.data;
      } catch (_) {}
    }
    var q = await client.from('listings_deduped')
      .select('item_id,shop_id,product_name,price,total_sold,reviews')
      .eq('keyword', kw)
      .eq('is_offtopic', false)
      .gt('total_sold', 0)
      .order('total_sold', { ascending: false })
      .limit(80);
    var rows = q.data || [];
    if (!rows.length) return { found: false };
    var prices = rows.map(function (r) { return Number(r.price); }).filter(Number.isFinite).sort(function (a, b) { return a - b; });
    var median = prices.length ? prices[Math.floor(prices.length / 2)] : null;
    var mineIdx = rows.findIndex(function (r) {
      return Number(r.shop_id) === Number(shopId) && (itemId == null || Number(r.item_id) === Number(itemId));
    });
    if (mineIdx < 0) {
      mineIdx = rows.findIndex(function (r) { return Number(r.shop_id) === Number(shopId); });
    }
    if (mineIdx < 0) return { found: false, total_sellers: rows.length, median_price: median };
    var mine = rows[mineIdx];
    var marketTotal = rows.reduce(function (s, r) { return s + (Number(r.total_sold) || 0); }, 0);
    var top3 = rows.slice(0, 3);
    var top3Reviews = top3.reduce(function (s, r) { return s + (Number(r.reviews) || 0); }, 0) / Math.max(top3.length, 1);
    var top3Price = top3.reduce(function (s, r) { return s + (Number(r.price) || 0); }, 0) / Math.max(top3.length, 1);
    return {
      found: true,
      my_rank: mineIdx + 1,
      total_sellers: rows.length,
      my_sold: mine.total_sold,
      market_total: marketTotal,
      market_share: marketTotal ? Math.round((Number(mine.total_sold) / marketTotal) * 1000) / 10 : null,
      my_price: mine.price,
      median_price: median != null ? Math.round(median) : null,
      my_reviews: mine.reviews,
      top3_reviews: Math.round(top3Reviews),
      top3_price: Math.round(top3Price),
      my_name: mine.product_name,
    };
  }

  function renderPicker(rows) {
    var box = $('alat-shop-picker');
    if (!box) return;
    box.hidden = false;
    box.innerHTML = rows.map(function (r, i) {
      var meta = [fmtN(r.n_listings || r.n_products) + ' listing', r.location || ''].filter(Boolean).join(' · ');
      return '<button type="button" class="alat-pick" data-alat-pick="' + i + '">' +
        '<span class="alat-pick-name">' + esc(r.store_name || ('Toko ' + r.shop_id)) + '</span>' +
        '<span class="alat-pick-meta">' + esc(meta) + '</span></button>';
    }).join('');
    box._rows = rows;
    box.querySelectorAll('[data-alat-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var row = box._rows[Number(btn.getAttribute('data-alat-pick'))];
        if (row) void pickShop(row);
      });
    });
  }

  async function pickShop(row) {
    await beginOnboard(row, 'https://shopee.co.id/shop/' + row.shop_id, false);
  }

  /** If the kabar step bailed before the Mac finished, adopt the snap on reopen. */
  async function maybeAdoptScrapeSnap(shop) {
    if (_claimSnapId || !_scrapeJobId) return shop;
    var client = sb();
    if (!client) return shop;
    try {
      var res = await client.rpc('get_shop_scrape_job', {
        p_job_id: _scrapeJobId,
        p_client: clientId(),
      });
      var job = res && res.data;
      if (!(job && job.ok && job.status === 'done' && job.snap_id)) return shop;
      _claimSnapId = String(job.snap_id);
      if (job.shop_id) shop.shop_id = job.shop_id;
      if (job.store_name) shop.store_name = job.store_name;
      rememberShop(shop);
      persistProfile();
    } catch (_) {}
    return shop;
  }

  /** First listing + top 2 peers. Same defaults as the kompetitor step, no UI. */
  async function autoSelectPeers(shop) {
    if (!_listings.length) return;
    _peerChecks = Object.create(null);
    _trackedIds = [];
    _trackSelected = [0];
    _trackFocus = 0;
    var mine = _listings[0];
    var rows = [];
    try { rows = await peersForKeyword(shop, mine && mine.keyword); } catch (_) { rows = []; }
    rows.slice(0, 2).forEach(function (r) {
      if (!r || r.shop_id == null) return;
      if (trackBudgetUsed() >= TRACK_MAX) return;
      _peerChecks[peerKey(0, r.shop_id)] = true;
    });
    await confirmTracks(shop, false, { quiet: true });
  }

  async function loadShopWork(shop, opts) {
    opts = opts || {};
    if (!opts.keepBusy) stopBusyChrome();
    var root = $('alat-root');
    if (!root) return;
    var wantCenter = !!(opts.center || (isWizardDone() && !opts.forceWizard));
    root.className = wantCenter ? 'alat-page alat-page--wide' : 'alat-page';
    if (opts.keepBusy) {
      setBusyStatus('Memuat produk toko…');
    } else if (wantCenter) {
      root.innerHTML =
        '<div class="myt-center"><p class="alat-lead agent-wait" style="padding:24px 4px">Memuat My Toko…</p></div>';
    } else {
      root.innerHTML = progressHtml(1, 'Hubungkan toko') +
        '<p class="alat-lead" style="padding:8px 4px">Memuat listing toko…</p>';
    }

    shop = await maybeAdoptScrapeSnap(shop);

    // Reuse in-memory listings when reopening the same shop (nav / finish).
    var sameShop = _shop && Number(_shop.shop_id) === Number(shop.shop_id) && _listings.length;
    if (!sameShop || opts.freshListings) {
      var scraped = [];
      try { scraped = await fetchTokoListings(shop.shop_id); } catch (_) { scraped = []; }
      var snapRows = [];
      if (_claimSnapId) {
        try {
          var snap = await fetchClaimSnapshot(_claimSnapId);
          if (snap && snap.ok) {
            snapRows = Array.isArray(snap.listings) ? snap.listings : [];
            if (snap.store_name && !shop.store_name) shop.store_name = snap.store_name;
            if (snap.shop_id && !shop.shop_id) {
              shop.shop_id = snap.shop_id;
              rememberShop(shop);
            }
          }
        } catch (_) {}
      }
      _listings = mergeTokoListings(scraped, snapRows);
      await attachKeywords(_listings);
      try { _shopMeta = await lookupShopId(shop.shop_id); } catch (_) { _shopMeta = null; }
      try { _shopLogo = await fetchShopLogo(shop.shop_id); } catch (_) { _shopLogo = ''; }
    }
    // Do not fall back to a product photo — docs/mytoko-bench.md. Portrait
    // comes from shop_logo_cache (Mac scrape). Missing → initials until then.
    if (_shopMeta && _shopMeta.store_name && !shop.store_name) {
      shop.store_name = _shopMeta.store_name;
      rememberShop(shop);
    }
    if (!_listings.length) {
      renderExtBackup(shop, 'Belum ada listing toko ini di sapuan kami, dan ambil otomatis belum mengisi produk.');
      return 'backup';
    }
    // Restore tracked selection from profile when revisiting.
    if (_trackedIds.length) {
      _trackSelected = [];
      _listings.forEach(function (p, i) {
        if (_trackedIds.indexOf(String(p.item_id)) >= 0 && _trackSelected.length < TRACK_MAX) {
          _trackSelected.push(i);
        }
      });
    }
    if (!_trackSelected.length) {
      _trackSelected = [];
      _trackFocus = -1;
    } else if (_trackFocus < 0) {
      _trackFocus = _trackSelected[0];
    }

    if (wantCenter) {
      var shopChanged = Number(_benchFor) !== Number(shop.shop_id);
      if (shopChanged) {
        _benchTab = 'ringkasan';
        _benchManage = false;
        _selectedIdx = -1;
      }
      if (opts.freshListings || shopChanged) {
        _bench = null;
        _benchErr = '';
        _benchFor = Number(shop.shop_id) || 0;
        _market = null;
        _marketKw = '';
        _marketErr = '';
        _kwLock = false;
        _benchItemId = null;
        if (shopChanged) {
          _manualShop = null;
          _manualItems = Object.create(null);
          _prefsReady = false;
        }
      }
      var needBench = !!(opts.freshListings || shopChanged || !_bench);
      if (needBench) _benchLoading = true;
      if (needBench || !_market) _marketLoading = true;
      if (opts.autoPeers) {
        setBusyStatus('Memilih kompetitor…');
        try { await autoSelectPeers(shop); } catch (_) {}
      }
      stopBusyChrome();
      renderSellerCenter(shop);
      void loadTokoPrefs(shop);
      if (needBench) {
        void loadBenchmark(shop).then(function () { return ensureMarket(shop, { force: true }); });
      } else {
        void ensureMarket(shop, {});
      }
      return 'center';
    }
    stopBusyChrome();
    _peerChecks = Object.create(null);
    _auditsByItem = Object.create(null);
    _peers = await suggestPeers(shop, _listings);
    renderTrackStep(shop);
    void prepareAudits(shop, _listings);
    return 'track';
  }

  function clearShopAndReconnect() {
    try { localStorage.removeItem(PROFILE_KEY); } catch (_) {}
    _shop = null;
    _shopMeta = null;
    _shopLogo = '';
    _logoQueuedFor = 0;
    _selectedIdx = -1;
    _bench = null;
    _benchFor = 0;
    _benchLoading = false;
    _benchErr = '';
    _benchGen++;
    _benchTab = 'ringkasan';
    _benchManage = false;
    _market = null;
    _marketKw = '';
    _marketLoading = false;
    _marketErr = '';
    _benchItemId = null;
    _kwLock = false;
    _manualShop = null;
    _manualItems = Object.create(null);
    _prefsReady = false;
    _hiddenShops = [];
    _hiddenItems = [];
    _addedShops = [];
    _listings = [];
    _trackedIds = [];
    _claimSnapId = '';
    _scrapeJobId = '';
    _pendingUrl = '';
    _trackSelected = [];
    _savedProducts = [];
    // Verification is stored per shop on the server. Reconnecting the same
    // shop shows it verified again; a different shop starts unverified.
    resetVerify();
    // Keep wizard_done so Hapus returns to the landing short path, not kabar.
    if (_wizardDone) persistProfile();
    renderConnect();
    var client = sb();
    var u = user();
    if (!client || !u) return;
    client.from('user_store_profiles').delete().eq('user_id', u.id).then(function () {}, function () {});
    client.from('user_profiles').update({
      shopee_store_name: null,
      shopee_store_url: null,
      updated_at: new Date().toISOString(),
    }).eq('user_id', u.id).then(function () {}, function () {});
  }

  async function peersForKeyword(shop, keyword) {
    var kw = String(keyword || '').trim();
    if (!kw) return [];
    if (_peersByKw[kw]) return _peersByKw[kw];
    var client = sb();
    if (!client) return [];
    try {
      var q = await client.from('listings_deduped')
        .select('shop_id,store_name,item_id,product_name,price,total_sold,image_url,keyword,category,reviews')
        .eq('keyword', kw)
        .eq('is_offtopic', false)
        .gt('total_sold', 0)
        .order('total_sold', { ascending: false })
        .limit(10);
      var rows = (q.data || []).filter(function (r) {
        return Number(r.shop_id) !== Number(shop.shop_id);
      }).slice(0, 6);
      _peersByKw[kw] = rows;
      return rows;
    } catch (_) {
      _peersByKw[kw] = [];
      return [];
    }
  }

  async function suggestPeers(shop, listings) {
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < Math.min(listings.length, 8); i++) {
      var rows = await peersForKeyword(shop, listings[i].keyword);
      rows.forEach(function (r) {
        var id = String(r.shop_id);
        if (seen[id]) return;
        seen[id] = true;
        out.push(r);
      });
      if (out.length >= 8) break;
    }
    return out.slice(0, 8);
  }

  function productCardHtml(p, idx, opts) {
    opts = opts || {};
    var selected = !!opts.selected;
    var focused = !!opts.focused;
    var cls = 'alat-pcard' + (selected ? ' is-selected' : '') + (focused ? ' is-focus' : '');
    return (
      '<button type="button" class="' + cls + '" data-alat-pcard="' + idx + '" aria-pressed="' + (selected ? 'true' : 'false') + '">' +
        (p.image_url
          ? '<img class="alat-pcard-img" src="' + esc(p.image_url) + '" alt="">'
          : '<span class="alat-pcard-img alat-ph"></span>') +
        '<span class="alat-pcard-body">' +
          '<span class="alat-pcard-name">' + esc((p.product_name || '').slice(0, 48)) + '</span>' +
          '<span class="alat-pcard-meta">' + esc(p.keyword || '') + '</span>' +
          '<span class="alat-pcard-price">' + fmtRp(p.price) + ' · ' + fmtN(p.total_sold) + ' terjual</span>' +
        '</span>' +
      '</button>'
    );
  }

  function peerCountFor(mineIdx) {
    var n = 0;
    var prefix = String(mineIdx) + ':';
    Object.keys(_peerChecks).forEach(function (k) {
      if (_peerChecks[k] && k.indexOf(prefix) === 0) n++;
    });
    return n;
  }

  /** Selected own products + kompetitor checks (only for selected products). */
  function trackBudgetUsed() {
    var peers = 0;
    Object.keys(_peerChecks).forEach(function (k) {
      if (!_peerChecks[k]) return;
      var mineIdx = Number(k.split(':')[0]);
      if (_trackSelected.indexOf(mineIdx) >= 0) peers++;
    });
    // Own products already tracked (profile) that are not in the current selection
    // still consume Favorit slots.
    var trackedExtra = 0;
    var selectedIds = Object.create(null);
    _trackSelected.forEach(function (i) {
      var p = _listings[i];
      if (p) selectedIds[String(p.item_id)] = true;
    });
    (_trackedIds || []).forEach(function (id) {
      if (!selectedIds[String(id)]) trackedExtra++;
    });
    return _trackSelected.length + peers + trackedExtra;
  }

  function trackBudgetLabel() {
    return trackBudgetUsed() + ' / ' + TRACK_MAX;
  }

  function selectedStripHtml(mine) {
    if (!_trackSelected.length) {
      return '<div class="alat-sel-strip" id="alat-sel-strip" hidden></div>';
    }
    var cards = _trackSelected.map(function (idx) {
      var p = mine[idx] || _listings[idx];
      if (!p) return '';
      var focused = idx === _trackFocus;
      var peers = peerCountFor(idx);
      return (
        '<button type="button" class="alat-sel-card' + (focused ? ' is-focus' : '') + '" data-alat-sel="' + idx + '" aria-pressed="' + (focused ? 'true' : 'false') + '">' +
          (p.image_url
            ? '<img class="alat-sel-img" src="' + esc(p.image_url) + '" alt="">'
            : '<span class="alat-sel-img alat-ph"></span>') +
          (focused
            ? '<span class="alat-sel-meta">' +
                '<span class="alat-sel-peers">' + peers + ' kompetitor</span>' +
                '<span class="alat-sel-budget" id="alat-sel-budget">' + trackBudgetLabel() + '</span>' +
              '</span>'
            : (peers
              ? '<span class="alat-sel-peers-mini">' + peers + '</span>'
              : '')) +
        '</button>'
      );
    }).join('');
    return (
      '<div class="alat-sel-strip" id="alat-sel-strip">' +
        '<div class="alat-sel-strip-head">' +
          '<span class="alat-hint" style="margin:0">Dipilih · ketuk untuk pilih kompetitor</span>' +
          '<span class="alat-sel-budget-top" id="alat-sel-budget-top">' + trackBudgetLabel() + '</span>' +
        '</div>' +
        '<div class="alat-sel-rail" role="list">' + cards + '</div>' +
      '</div>'
    );
  }

  function renderTrackStep(shop) {
    var root = $('alat-root');
    if (!root) return;
    root.className = 'alat-page';
    _step = 3;
    var mine = _listings.slice(0, LIST_PREVIEW);
    if (!_trackSelected.length && mine.length) {
      _trackSelected = [0];
      _trackFocus = 0;
      // default-check top 2 peers for first product once loaded
      void peersForKeyword(shop, mine[0].keyword).then(function (rows) {
        rows.slice(0, 2).forEach(function (r) {
          if (trackBudgetUsed() >= TRACK_MAX) return;
          _peerChecks[peerKey(0, r.shop_id)] = true;
        });
        refreshSelectedStrip(shop, mine);
        paintTrackPeers(shop);
      });
    }
    if (_trackFocus < 0 && _trackSelected.length) _trackFocus = _trackSelected[0];

    var html = progressHtml(3, 'Pantau kompetitor') +
      '<section class="alat-card">' +
        '<p class="alat-kicker">Toko · ' + esc(shop.store_name) + '</p>' +
        '<h2>Pilih produk &amp; kompetitor</h2>' +
        '<p class="alat-lead">Ketuk kartu di carousel untuk memilih. Produk terpilih muncul di bawah — yang aktif sedikit lebih besar untuk pilih kompetitor. Kuota pantauan ' + TRACK_MAX + ' (produk + kompetitor).</p>' +
        '<div class="alat-pcard-rail" id="alat-mine-rail" role="list">' +
          mine.map(function (p, i) {
            return productCardHtml(p, i, {
              selected: _trackSelected.indexOf(i) >= 0,
              focused: i === _trackFocus,
            });
          }).join('') +
        '</div>' +
        selectedStripHtml(mine) +
        '<div id="alat-peer-panel"></div>' +
        '<div class="alat-row alat-row-end">' +
          '<button type="button" class="btn-ghost" id="alat-back-kabar">Kembali</button>' +
          '<button type="button" class="btn-ghost" id="alat-skip-track">Lewati</button>' +
          '<button type="button" class="btn-primary" id="alat-confirm">Simpan &amp; lanjut</button>' +
        '</div>' +
      '</section>';
    root.innerHTML = html;
    wireTrackCards(shop, mine);
    wireSelectedStrip(shop, mine);
    paintTrackPeers(shop);
    $('alat-back-kabar')?.addEventListener('click', function () {
      log('alat_track_back', {});
      renderPersonalInfo(shop);
    });
    $('alat-confirm')?.addEventListener('click', function () { void confirmTracks(shop, true); });
    $('alat-skip-track')?.addEventListener('click', function () {
      log('alat_tracks_skipped', {});
      renderAnalyzeStep(shop);
    });
  }

  function peerKey(mineIdx, shopId) {
    return String(mineIdx) + ':' + String(shopId);
  }

  function wireTrackCards(shop, mine) {
    var rail = $('alat-mine-rail');
    if (!rail) return;
    rail.querySelectorAll('[data-alat-pcard]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-alat-pcard'));
        var pos = _trackSelected.indexOf(idx);
        if (pos >= 0) {
          if (_trackFocus === idx) {
            // deselect focused — drop its peer checks too
            _trackSelected.splice(pos, 1);
            Object.keys(_peerChecks).forEach(function (k) {
              if (k.indexOf(String(idx) + ':') === 0) delete _peerChecks[k];
            });
            _trackFocus = _trackSelected.length ? _trackSelected[_trackSelected.length - 1] : -1;
          } else {
            _trackFocus = idx;
          }
        } else {
          if (trackBudgetUsed() >= TRACK_MAX) {
            if (host && host.showToast) host.showToast('Kuota pantauan penuh (' + TRACK_MAX + ').');
            return;
          }
          _trackSelected.push(idx);
          _trackFocus = idx;
        }
        refreshTrackRail(shop, mine);
        paintTrackPeers(shop);
      });
    });
  }

  function wireSelectedStrip(shop, mine) {
    var strip = $('alat-sel-strip');
    if (!strip) return;
    strip.querySelectorAll('[data-alat-sel]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-alat-sel'));
        if (_trackSelected.indexOf(idx) < 0) return;
        _trackFocus = idx;
        refreshTrackRail(shop, mine);
        paintTrackPeers(shop);
      });
    });
  }

  function refreshSelectedStrip(shop, mine) {
    var hostEl = $('alat-sel-strip');
    var rail = $('alat-mine-rail');
    if (!rail) return;
    var html = selectedStripHtml(mine);
    if (hostEl) {
      hostEl.outerHTML = html;
    } else {
      rail.insertAdjacentHTML('afterend', html);
    }
    wireSelectedStrip(shop, mine);
  }

  function refreshTrackRail(shop, mine) {
    var rail = $('alat-mine-rail');
    if (!rail) return;
    rail.innerHTML = mine.map(function (p, i) {
      return productCardHtml(p, i, {
        selected: _trackSelected.indexOf(i) >= 0,
        focused: i === _trackFocus,
      });
    }).join('');
    wireTrackCards(shop, mine);
    refreshSelectedStrip(shop, mine);
  }

  function paintTrackPeers(shop) {
    var panel = $('alat-peer-panel');
    if (!panel) return;
    if (_trackFocus < 0 || _trackSelected.indexOf(_trackFocus) < 0) {
      panel.innerHTML = '<p class="alat-hint">Pilih satu produk di atas untuk melihat kompetitor.</p>';
      return;
    }
    var mine = _listings[_trackFocus];
    if (!mine) {
      panel.innerHTML = '';
      return;
    }
    var listMine = _listings.slice(0, LIST_PREVIEW);
    panel.innerHTML =
      '<h3 class="alat-h3">Kompetitor untuk “' + esc((mine.product_name || '').slice(0, 36)) + '”</h3>' +
      '<p class="alat-hint">Keyword: ' + esc(mine.keyword || '—') +
        ' · <span id="alat-peer-budget">' + trackBudgetLabel() + '</span></p>' +
      '<div class="alat-list" id="alat-peers"><p class="alat-lead">Memuat kompetitor…</p></div>';
    void peersForKeyword(shop, mine.keyword).then(function (rows) {
      var box = $('alat-peers');
      if (!box) return;
      if (!rows.length) {
        box.innerHTML = '<p class="alat-hint">Belum ketemu kompetitor di keyword yang sama.</p>';
        return;
      }
      box.innerHTML = rows.map(function (r, i) {
        var key = peerKey(_trackFocus, r.shop_id);
        var checked = _peerChecks[key] ? ' checked' : '';
        return '<label class="alat-check">' +
          '<input type="checkbox" data-alat-peer-key="' + esc(key) + '" data-alat-peer-i="' + i + '"' + checked + '>' +
          (r.image_url ? '<img src="' + esc(r.image_url) + '" alt="">' : '<span class="alat-ph"></span>') +
          '<span><b>' + esc(r.store_name || ('Toko ' + r.shop_id)) + '</b>' +
          '<small>' + esc((r.product_name || '').slice(0, 56)) + ' · ' + fmtRp(r.price) +
          ' · ' + fmtN(r.total_sold) + ' terjual</small></span></label>';
      }).join('');
      box._rows = rows;
      box.querySelectorAll('input[data-alat-peer-key]').forEach(function (inp) {
        inp.addEventListener('change', function () {
          var k = inp.getAttribute('data-alat-peer-key');
          if (inp.checked) {
            if (!_peerChecks[k] && trackBudgetUsed() >= TRACK_MAX) {
              inp.checked = false;
              if (host && host.showToast) host.showToast('Kuota pantauan penuh (' + TRACK_MAX + ').');
              return;
            }
            _peerChecks[k] = true;
          } else {
            delete _peerChecks[k];
          }
          refreshSelectedStrip(shop, listMine);
          var bud = $('alat-peer-budget');
          if (bud) bud.textContent = trackBudgetLabel();
        });
      });
    });
  }

  async function confirmTracks(shop, goNext, opts) {
    opts = opts || {};
    if (!host) return;
    var btn = $('alat-confirm');
    if (btn) { btn.disabled = true; btn.textContent = 'Menyimpan…'; }
    var nProd = 0;
    var nToko = 0;
    var trackedShops = Object.create(null);
    // Guests: keep selection locally and continue the wizard. Server Favorit /
    // tracked-store RPCs open auth mid-flow — signup CTA is only after Selesai.
    if (!user()) {
      syncTrackedFromSelection();
      log('alat_tracks_confirmed', { products: 0, stores: 0, guest_local: true });
      if (goNext) renderAnalyzeStep(shop);
      else if (btn) { btn.disabled = false; btn.textContent = 'Simpan & lanjut'; }
      return;
    }
    for (var i = 0; i < _trackSelected.length; i++) {
      var p = _listings[_trackSelected[i]];
      if (!p) continue;
      var ok = await host.addTrackedProduct({
        item_id: p.item_id,
        shop_id: shop.shop_id,
        product_name: p.product_name,
        keyword: p.keyword,
        image_url: p.image_url,
        price: p.price,
        category: p.category,
        store_name: shop.store_name,
        total_sold: p.total_sold,
      });
      if (ok) nProd++;
    }
    var keys = Object.keys(_peerChecks);
    for (var j = 0; j < keys.length; j++) {
      if (!_peerChecks[keys[j]]) continue;
      var parts = keys[j].split(':');
      var mineIdx = Number(parts[0]);
      var shopId = Number(parts[1]);
      if (_trackSelected.indexOf(mineIdx) < 0) continue;
      if (trackedShops[shopId]) continue;
      var mine = _listings[mineIdx];
      var rows = mine ? await peersForKeyword(shop, mine.keyword) : [];
      var peer = rows.find(function (r) { return Number(r.shop_id) === shopId; });
      var st = await host.addTrackedStore(shopId, (peer && peer.store_name) || '');
      if (st && st.ok !== false) {
        trackedShops[shopId] = true;
        nToko++;
      }
    }
    log('alat_tracks_confirmed', { products: nProd, stores: nToko, quiet: !!opts.quiet });
    syncTrackedFromSelection();
    if (host.showToast && !opts.quiet) {
      host.showToast(nProd + ' listing dan ' + nToko + ' toko masuk pantauan.');
    }
    if (goNext) renderAnalyzeStep(shop);
    else if (btn) { btn.disabled = false; btn.textContent = 'Simpan & lanjut'; }
  }

  function syncTrackedFromSelection() {
    var shop = _shop || {};
    var rows = [];
    _trackedIds = _trackSelected.map(function (i) {
      var slim = slimProduct(_listings[i], shop);
      if (slim) rows.push(slim);
      return _listings[i] && String(_listings[i].item_id);
    }).filter(Boolean).slice(0, TRACK_MAX);
    if (rows.length) _savedProducts = rows.slice(0, TRACK_MAX);
    persistProfile();
  }

  async function prepareAudits(shop, listings) {
    var targets = _trackSelected.length
      ? _trackSelected.map(function (i) { return listings[i]; }).filter(Boolean)
      : listings.slice(0, 6);
    _audits = [];
    _auditsByItem = Object.create(null);
    for (var i = 0; i < targets.length; i++) {
      var mine = targets[i];
      if (!mine) continue;
      var pos = await fetchCompetitivePosition(mine.keyword, shop.shop_id, mine.item_id);
      var peers = await peersForKeyword(shop, mine.keyword);
      var entry = { keyword: mine.keyword, mine: mine, pos: pos, peers: peers.slice(0, 3) };
      _audits.push(entry);
      _auditsByItem[String(mine.item_id)] = entry;
    }
  }

  function titleKeywordScore(name, keyword) {
    var n = String(name || '').toLowerCase();
    var parts = String(keyword || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!parts.length || !n) return { hit: 0, total: 0, missing: [] };
    var missing = [];
    var hit = 0;
    parts.forEach(function (w) {
      if (n.indexOf(w) >= 0) hit++;
      else missing.push(w);
    });
    return { hit: hit, total: parts.length, missing: missing };
  }

  function buildInsights(a) {
    var p = a.pos || {};
    var mine = a.mine || {};
    var out = [];
    if (p.found && p.my_price != null && p.median_price != null) {
      var delta = Number(p.my_price) - Number(p.median_price);
      var pct = Number(p.median_price) ? Math.round((delta / Number(p.median_price)) * 100) : 0;
      if (Math.abs(pct) < 5) {
        out.push({ tone: 'ok', label: 'Harga', text: 'Harga kamu dekat median pasar (' + fmtRp(p.median_price) + ').' });
      } else if (pct > 0) {
        out.push({ tone: 'warn', label: 'Harga', text: 'Harga kamu ~' + pct + '% di atas median (' + fmtRp(p.my_price) + ' vs ' + fmtRp(p.median_price) + '). Cek apakah nilai / bundling cukup jelas.' });
      } else {
        out.push({ tone: 'ok', label: 'Harga', text: 'Harga kamu ~' + Math.abs(pct) + '% di bawah median. Pastikan margin dan biaya iklan masih masuk.' });
      }
    } else if (mine.price != null) {
      out.push({ tone: 'mute', label: 'Harga', text: 'Harga listing ' + fmtRp(mine.price) + '. Bandingkan dengan 2–3 kompetitor di keyword yang sama.' });
    }
    if (p.found && p.my_rank != null) {
      out.push({
        tone: p.my_rank <= 10 ? 'ok' : 'warn',
        label: 'Penjualan vs pasar',
        text: 'Peringkat terjual #' + p.my_rank + ' dari ' + (p.total_sellers || '—') + ' listing' +
          (p.market_share != null ? ' · pangsa ~' + p.market_share + '%' : '') +
          (p.my_sold != null ? ' · terjual ' + fmtN(p.my_sold) : '') + '.',
      });
    }
    var tk = titleKeywordScore(mine.product_name || p.my_name, a.keyword);
    if (tk.total) {
      if (tk.missing.length === 0) {
        out.push({ tone: 'ok', label: 'Keyword', text: 'Judul sudah memuat kata kunci “' + a.keyword + '”.' });
      } else {
        out.push({
          tone: 'warn',
          label: 'Keyword',
          text: 'Judul belum memuat: ' + tk.missing.map(function (w) { return '“' + w + '”'; }).join(', ') +
            '. Tambahkan di judul (bukan spam) supaya lebih cocok dengan pencarian pembeli.',
        });
      }
    }
    var peers = a.peers || [];
    if (peers.length) {
      var lines = peers.slice(0, 3).map(function (r) {
        return (r.store_name || 'Toko') + ' · ' + fmtRp(r.price) + ' · ' + fmtN(r.total_sold) + ' terjual';
      });
      out.push({
        tone: 'mute',
        label: 'Kompetitor serupa',
        text: lines.join(' · '),
      });
    }
    return out;
  }

  function buildSuggestions(a) {
    var insights = buildInsights(a);
    var mine = a.mine || {};
    var suggestions = [];
    insights.forEach(function (ins) {
      if (ins.tone === 'warn') {
        if (ins.label === 'Harga') {
          suggestions.push({
            title: 'Sesuaikan harga',
            text: ins.text,
            action: 'Cek 2–3 kompetitor teratas, lalu uji harga ±5–10% selama 1 minggu.',
          });
        } else if (ins.label === 'Keyword') {
          suggestions.push({
            title: 'Perkuat judul & keyword',
            text: ins.text,
            action: 'Masukkan kata kunci pencarian di judul tanpa spam — satu frasa utama di depan.',
          });
        } else if (ins.label.indexOf('Penjualan') === 0) {
          suggestions.push({
            title: 'Naikkan daya saing listing',
            text: ins.text,
            action: 'Perbaiki foto utama, bundling, dan gratis ongkir jika kompetitor di atas sudah memakainya.',
          });
        } else {
          suggestions.push({ title: ins.label, text: ins.text, action: 'Tinjau listing dan bandingkan dengan kompetitor di keyword yang sama.' });
        }
      } else if (ins.tone === 'ok') {
        suggestions.push({
          title: 'Pertahankan: ' + ins.label.toLowerCase(),
          text: ins.text,
          action: 'Jaga kualitas listing; pantau kompetitor kalau mereka potong harga.',
        });
      }
    });
    if (!suggestions.length) {
      suggestions.push({
        title: 'Pantau kompetitor rutin',
        text: 'Data untuk “' + (mine.product_name || a.keyword || 'produk ini') + '” masih tipis.',
        action: 'Simpan produk & 2 toko peer ke Favorit supaya kami bisa kabari perubahan.',
      });
    }
    return suggestions.slice(0, 4);
  }

  function analyzeProducts() {
    if (_trackSelected.length) {
      return _trackSelected.map(function (i) { return { idx: i, p: _listings[i] }; }).filter(function (x) { return x.p; });
    }
    return _listings.slice(0, Math.min(6, TRACK_MAX)).map(function (p, i) { return { idx: i, p: p }; });
  }

  function renderAnalyzeStep(shop) {
    var root = $('alat-root');
    if (!root) return;
    root.className = 'alat-page';
    _step = 4;
    var products = analyzeProducts();
    root.innerHTML =
      progressHtml(4, 'Analisis listing') +
      '<section class="alat-card alat-analyze-card">' +
        '<p class="alat-kicker">Analisis Laris · ' + esc(shop.store_name) + '</p>' +
        '<h2>Menganalisis produkmu</h2>' +
        '<p class="alat-lead">Kami bandingkan harga, keyword, dan penjualan kompetitor dari data sapuan.</p>' +
        '<div id="alat-think-host" class="alat-think-host"></div>' +
        '<div id="alat-suggest-host" class="alat-suggest-host" hidden></div>' +
        '<div class="alat-row alat-row-end" id="alat-analyze-actions" hidden style="margin-top:20px">' +
          '<button type="button" class="btn-ghost" id="alat-back-track">Kembali</button>' +
          '<button type="button" class="btn-primary" id="alat-finish">Selesai</button>' +
        '</div>' +
      '</section>';
    $('alat-back-track')?.addEventListener('click', function () {
      log('alat_analyze_back', {});
      renderTrackStep(shop);
    });
    $('alat-finish')?.addEventListener('click', function () {
      log('alat_analyze_done', { products: products.length });
      finishAuditWizard();
    });
    void runAnalyzeThinking(shop, products);
  }

  function sleep(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  async function runAnalyzeThinking(shop, products) {
    var hostEl = $('alat-think-host');
    if (!hostEl) return;
    var steps = [
      'Membaca listing toko kamu',
      'Membandingkan harga vs pasar',
      'Cek keyword di judul',
      'Menyusun saran tindakan',
    ];
    hostEl.innerHTML =
      '<details class="ai-think agent-think" open>' +
        '<summary>Proses berpikir</summary>' +
        '<div id="alat-think-trace" class="agent-wait">Memulai analisis…</div>' +
      '</details>' +
      '<ol class="agent-plan" id="alat-think-plan">' +
        steps.map(function (t, i) {
          return '<li class="agent-step" data-state="pending" data-alat-step="' + i + '">' +
            '<div class="agent-step-head">' +
              '<span class="agent-step-mark"><i class="agent-step-spin"></i></span>' +
              '<span class="agent-step-label">' + esc(t) + '</span>' +
              '<span class="agent-step-count">' + (i + 1) + '/' + steps.length + '</span>' +
            '</div>' +
          '</li>';
        }).join('') +
      '</ol>';

    var trace = $('alat-think-trace');
    var thinkLines = [
      'Mengambil ' + products.length + ' produk yang dipilih…',
      'Melihat median harga dan peringkat terjual di keyword masing-masing…',
      'Mencocokkan kata kunci di judul listing…',
      'Menyusun saran yang bisa langsung dicoba…',
    ];

    function setStep(i, state) {
      var li = hostEl.querySelector('[data-alat-step="' + i + '"]');
      if (!li) return;
      li.setAttribute('data-state', state);
      if (state === 'active') li.setAttribute('data-open', '1');
    }

    // Kick off data fetch in parallel with the staged thinking UI.
    var dataPromise = prepareAudits(shop, _listings);

    for (var i = 0; i < steps.length; i++) {
      setStep(i, 'running');
      if (trace) trace.textContent = thinkLines[i];
      await sleep(650 + Math.min(i, 2) * 200);
      // Ensure data is ready before the last step finishes.
      if (i === steps.length - 2) await dataPromise;
      setStep(i, 'done');
    }
    await dataPromise;

    var details = hostEl.querySelector('.ai-think');
    if (details) details.open = false;
    if (trace) {
      trace.classList.remove('agent-wait');
      trace.textContent = 'Selesai. Berikut saran berdasarkan data sapuan.';
    }
    hostEl.querySelector('.agent-plan')?.setAttribute('data-done', '1');

    renderSuggestions(shop, products);
  }

  function renderSuggestions(shop, products) {
    var suggest = $('alat-suggest-host');
    var actions = $('alat-analyze-actions');
    if (!suggest) return;
    suggest.hidden = false;
    if (actions) actions.hidden = false;

    if (!products.length) {
      suggest.innerHTML = '<p class="alat-hint">Belum ada produk untuk dianalisis. Kembali dan pilih listing.</p>';
      return;
    }

    var html = '<h3 class="alat-h3">Saran untuk toko kamu</h3>';
    products.forEach(function (x) {
      var a = _auditsByItem[String(x.p.item_id)] || {
        keyword: x.p.keyword,
        mine: x.p,
        pos: {},
        peers: [],
      };
      var suggestions = buildSuggestions(a);
      html +=
        '<article class="alat-suggest-block">' +
          '<div class="alat-suggest-head">' +
            (x.p.image_url
              ? '<img src="' + esc(x.p.image_url) + '" alt="">'
              : '<span class="alat-ph"></span>') +
            '<div>' +
              '<b>' + esc((x.p.product_name || '').slice(0, 64)) + '</b>' +
              '<small>' + esc(x.p.keyword || '') + ' · ' + fmtRp(x.p.price) + '</small>' +
            '</div>' +
          '</div>' +
          '<ul class="alat-suggest-list">' +
            suggestions.map(function (s) {
              return '<li>' +
                '<b>' + esc(s.title) + '</b>' +
                '<span>' + esc(s.text) + '</span>' +
                '<em>' + esc(s.action) + '</em>' +
              '</li>';
            }).join('') +
          '</ul>' +
        '</article>';
    });
    suggest.innerHTML = html;
  }

  function finishAuditWizard() {
    markWizardDone();
    syncTrackedFromSelection();
    exitFocus();
    openSellerCenter();
    if (user()) {
      void flushAccount();
    } else {
      if (host && host.markPendingAlat) host.markPendingAlat('existing');
      showSignupCta();
    }
  }

  function openSellerCenter() {
    setIntent('existing');
    exitFocus();
    if (host && host.setView) host.setView('audit');
    var shop = rememberedShop();
    if (!shop || !shop.shop_id) {
      renderConnect();
      return;
    }
    void loadShopWork(shop, { center: true });
  }

  function auditVisible() {
    return !!(document.body && document.body.classList.contains('view-audit'));
  }

  function mergeBenchFields(listings, bench) {
    if (!bench || !Array.isArray(bench.listings)) return;
    var byId = Object.create(null);
    bench.listings.forEach(function (p) {
      if (p && p.item_id != null) byId[String(p.item_id)] = p;
    });
    (listings || []).forEach(function (p) {
      var b = byId[String(p.item_id)];
      if (!b) return;
      if (b.nowcast_omset_monthly != null) p.nowcast_omset_monthly = b.nowcast_omset_monthly;
      if (b.nowcast_method) p.nowcast_method = b.nowcast_method;
      if (b.nowcast_velocity_daily != null) p.nowcast_velocity_daily = b.nowcast_velocity_daily;
      if (b.listing_date && !p.listing_date) p.listing_date = b.listing_date;
      if (!p.category && b.category) p.category = b.category;
      if (!p.keyword && b.keyword) p.keyword = b.keyword;
    });
  }

  async function loadBenchmark(shop) {
    if (!shop || !shop.shop_id) return;
    var gen = ++_benchGen;
    _benchLoading = true;
    _benchErr = '';
    if (!user() || !sb()) {
      if (gen !== _benchGen) return;
      _benchLoading = false;
      _bench = null;
      _benchErr = 'Masuk untuk membandingkan dengan kompetitor.';
      if (auditVisible()) renderSellerCenter(shop, { quiet: true });
      return;
    }
    var kws = [];
    var seen = Object.create(null);
    (_listings || []).forEach(function (p) {
      var k = String(p.keyword || '').trim();
      if (!k || seen[k] || kws.length >= 25) return;
      seen[k] = true;
      kws.push(k);
    });
    try {
      var res = await sb().rpc('get_toko_benchmark', {
        p_shop_id: Number(shop.shop_id),
        p_extra_keywords: kws,
      });
      if (gen !== _benchGen) return;
      if (res.error) throw res.error;
      var data = res.data;
      if (data && data.ok === false) throw new Error(data.reason || 'benchmark');
      _bench = data || null;
      mergeBenchFields(_listings, _bench);
    } catch (e) {
      if (gen !== _benchGen) return;
      _bench = null;
      _benchErr = 'Perbandingan kompetitor belum bisa dimuat. Coba Analisis ulang.';
      console.error('[My Toko] benchmark', e);
    }
    if (gen !== _benchGen) return;
    _benchLoading = false;
    if (auditVisible()) renderSellerCenter(shop, { quiet: true });
  }

  function itemInKeyword(itemId, keyword) {
    var found = null;
    (_listings || []).forEach(function (p) {
      if (String(p.item_id) === String(itemId)) found = p;
    });
    if (!found) return false;
    if (_hiddenItems.some(function (id) { return String(id) === String(itemId); })) return false;
    return String(found.keyword || '') === String(keyword || '');
  }

  function bestItemInKeyword(keyword) {
    var best = null;
    (_listings || []).forEach(function (p) {
      if (String(p.keyword || '') !== String(keyword || '')) return;
      if (_hiddenItems.some(function (id) { return String(id) === String(p.item_id); })) return;
      var o = Number(p.nowcast_omset_monthly) || 0;
      var sold = Number(p.total_sold) || 0;
      if (!best || o > best.o || (o === best.o && sold > best.sold)) {
        best = { id: p.item_id, o: o, sold: sold };
      }
    });
    return best ? Number(best.id) : null;
  }

  async function fetchMarket(shop, keyword, itemId) {
    var gen = ++_marketGen;
    _marketLoading = true;
    _marketErr = '';
    if (!user() || !sb()) {
      if (gen !== _marketGen) return null;
      _marketLoading = false;
      _market = null;
      _marketErr = 'Masuk untuk membandingkan dengan kompetitor.';
      if (auditVisible()) renderSellerCenter(shop, { quiet: true });
      return null;
    }
    try {
      var res = await sb().rpc('get_toko_market', {
        p_shop_id: Number(shop.shop_id),
        p_keyword: keyword,
        p_item_id: itemId || null,
      });
      if (gen !== _marketGen) return null;
      if (res.error) throw res.error;
      var data = res.data;
      if (!data || data.ok === false) throw new Error((data && data.reason) || 'market');
      return data;
    } catch (e) {
      if (gen !== _marketGen) return null;
      _marketLoading = false;
      _marketErr = 'Perbandingan kata kunci belum bisa dimuat. Coba Analisis ulang.';
      console.error('[My Toko] market', e);
      if (auditVisible()) renderSellerCenter(shop, { quiet: true });
      return null;
    }
  }

  async function ensureMarket(shop, opts) {
    opts = opts || {};
    if (!shop || !shop.shop_id || !global.LarisMyTokoBench) return;
    if (!opts.force && _market && _market.keyword === _marketKw && !opts.itemChanged) return;
    var choice = global.LarisMyTokoBench.keywordChoices(_listings, _bench, _hiddenItems.reduce(function (m, id) {
      m[String(id)] = true;
      return m;
    }, Object.create(null)));
    var order = [];
    if (_kwLock && _marketKw) order.push(_marketKw);
    if (choice.primary) order.push(choice.primary);
    (choice.choices || []).forEach(function (c) { if (c && c.keyword) order.push(c.keyword); });
    var seen = Object.create(null);
    var tries = [];
    order.forEach(function (k) {
      if (!k || seen[k]) return;
      seen[k] = true;
      tries.push(k);
    });
    if (!tries.length) {
      _marketLoading = false;
      _market = null;
      if (auditVisible()) renderSellerCenter(shop, { quiet: true });
      return;
    }
    var picked = null;
    var i;
    for (i = 0; i < tries.length && i < 3; i++) {
      var itemId = itemInKeyword(_benchItemId, tries[i]) ? Number(_benchItemId) : bestItemInKeyword(tries[i]);
      var data = await fetchMarket(shop, tries[i], itemId);
      if (!data) return;
      picked = { data: data, keyword: tries[i], itemId: itemId };
      if (Number(data.peer_count) >= 5 || i === tries.length - 1 || i === 2) break;
    }
    if (!picked) return;
    _market = picked.data;
    _marketKw = picked.keyword;
    _benchItemId = picked.itemId;
    _marketLoading = false;
    if (auditVisible()) renderSellerCenter(shop, { quiet: true });
  }

  async function loadTokoPrefs(shop) {
    var u = user();
    var client = sb();
    if (!u || !client || !shop || !shop.shop_id) return;
    var sid = Number(shop.shop_id);
    try {
      var man = await client.from('user_toko_manual_omzet').select('item_id,omzet_rp')
        .eq('user_id', u.id).eq('shop_id', sid).eq('window_days', 30);
      var hidS = await client.from('user_toko_hidden_shops').select('rival_shop_id')
        .eq('user_id', u.id).eq('shop_id', sid);
      var hidI = await client.from('user_toko_hidden_items').select('item_id')
        .eq('user_id', u.id).eq('shop_id', sid);
      var added = await client.from('user_toko_added_shops').select('rival_shop_id,store_name,location')
        .eq('user_id', u.id).eq('shop_id', sid);
      if (!_shop || Number(_shop.shop_id) !== sid) return;
      _manualShop = null;
      _manualItems = Object.create(null);
      ((man && man.data) || []).forEach(function (row) {
        if (!row) return;
        if (Number(row.item_id) === 0) _manualShop = Number(row.omzet_rp);
        else _manualItems[String(row.item_id)] = Number(row.omzet_rp);
      });
      _hiddenShops = ((hidS && hidS.data) || []).map(function (r) { return r.rival_shop_id; });
      _hiddenItems = ((hidI && hidI.data) || []).map(function (r) { return r.item_id; });
      _addedShops = ((added && added.data) || []).map(function (r) {
        return { shop_id: r.rival_shop_id, store_name: r.store_name, location: r.location };
      });
      _prefsReady = true;
      if (auditVisible()) renderSellerCenter(shop, { quiet: true });
    } catch (e) {
      console.error('[My Toko] prefs', e);
      _prefsReady = true;
      if (auditVisible()) renderSellerCenter(shop, { quiet: true });
    }
  }

  // ── Verifikasi toko ──────────────────────────────────────────────────────
  // The seller adds a code to their Shopee shop description; the Mac worker
  // reads the public storefront and SQL does the match. This file only asks
  // and shows. It never gates anything on the answer.
  function freshVerify() {
    return {
      shopId: 0,
      userId: '',
      loaded: false,     // status asked at least once for this shop + user
      loading: false,
      error: false,
      verified: false,
      code: '',
      job: null,         // open check: { id, status, created_at }
      jobSeenAt: 0,      // when this browser first saw that job
      result: '',        // last outcome to show
      checksLeft: null,
      armed: false,      // seller left for Shopee; check once when they return
      autoAt: 0,
      starting: false,   // shop_verify_start in flight
      asking: false,     // shop_verify_check in flight
      polling: false,
    };
  }

  function verifyPanelOpen() {
    var panel = $('myt-manage');
    if (!panel || panel.hasAttribute('hidden')) return false;
    var view = panel.querySelector('[data-pop-view="verifikasi"]');
    return !!view && !view.hidden;
  }

  function resetVerify() {
    _verifyGen++;
    _verify = freshVerify();
  }

  function verifyCtx() {
    var v = _verify;
    var waited = v.job && v.jobSeenAt ? Date.now() - v.jobSeenAt : 0;
    return {
      signedIn: !!user(),
      loading: v.loading,
      error: v.error,
      verified: v.verified,
      code: v.code,
      checking: !!v.job,
      queuedLong: !!v.job && waited >= VERIFY_QUEUE_HINT_MS,
      result: v.result,
      checksLeft: v.checksLeft,
      shopeeUrl: VERIFY_SHOPEE_URL,
    };
  }

  function verifyHandlers(shop) {
    return {
      verify: verifyCtx(),
      onVerifyOpen: function () { void openVerify(shop); },
      onVerifyCopy: function (code) { return copyVerifyCode(code); },
      onVerifyLeave: function () {
        _verify.armed = true;
        log('alat_verify_open_shopee', { shop_id: Number(shop.shop_id) });
      },
      onVerifyCheck: function () { void checkVerify(shop, { auto: false }); },
      onVerifyLogin: function () {
        if (host && host.openAuthModal) host.openAuthModal('login', 'alat_verify');
      },
    };
  }

  function paintVerify(shop) {
    if (!auditVisible() || !_shop || Number(_shop.shop_id) !== Number(shop.shop_id)) return;
    var root = $('alat-root');
    if (!root || !global.LarisMyTokoBench || !global.LarisMyTokoBench.paintVerify) return;
    global.LarisMyTokoBench.paintVerify(root, verifyHandlers(shop));
  }

  /** Keep _verify pointed at the shop and account on screen. */
  function ensureVerifyFor(shop) {
    var sid = Number(shop && shop.shop_id) || 0;
    var u = user();
    var uid = u ? String(u.id) : '';
    if (_verify.shopId !== sid || _verify.userId !== uid) {
      resetVerify();
      _verify.shopId = sid;
      _verify.userId = uid;
    }
    // One light read so a verified shop shows its mark without opening the panel.
    if (uid && sid && !_verify.loaded && !_verify.loading) void loadVerifyStatus(shop);
  }

  async function verifyRpc(name) {
    var client = sb();
    if (!client) return null;
    try {
      var res = await client.rpc(name);
      if (res && res.error) {
        console.error('[My Toko] ' + name, res.error);
        return null;
      }
      return (res && res.data) || null;
    } catch (e) {
      console.error('[My Toko] ' + name, e);
      return null;
    }
  }

  /** Fold a server payload into _verify. Returns false when it is not for this shop. */
  function applyVerifyState(d, shop) {
    var v = _verify;
    if (!d) { v.error = true; return false; }
    if (d.ok === false && d.reason !== 'rate_limited' && d.reason !== 'busy') {
      // no_shop / no_code / not_signed_in: nothing to show yet, not an error.
      v.verified = false; v.code = ''; v.job = null;
      return false;
    }
    if (Number(d.shop_id) !== Number(shop.shop_id)) {
      v.verified = false; v.code = ''; v.job = null;
      return false;
    }
    v.error = false;
    v.verified = !!d.verified;
    v.code = d.code || '';
    v.checksLeft = d.checks_left == null ? null : Number(d.checks_left);
    var job = d.job && d.job.id ? d.job : null;
    if (job && (!v.job || v.job.id !== job.id)) v.jobSeenAt = Date.now();
    v.job = job;
    if (d.ok === false) v.result = d.reason;
    else if (job) v.result = '';
    else if (v.verified) v.result = 'verified';
    else v.result = d.last_result || '';
    return true;
  }

  async function loadVerifyStatus(shop) {
    var gen = _verifyGen;
    _verify.loading = true;
    var d = await verifyRpc('shop_verify_status');
    if (gen !== _verifyGen) return;
    _verify.loading = false;
    _verify.loaded = true;
    if (d) applyVerifyState(d, shop);
    // A missing RPC or a network error is not shown here: the header simply
    // has no mark. The panel reports it when the seller opens it.
    _verify.error = false;
    paintVerify(shop);
    if (_verify.job) void pollVerify(shop);
    // Signed in while the panel was open: it is waiting for a code.
    else if (verifyPanelOpen() && !_verify.verified && !_verify.code) void openVerify(shop);
  }

  /**
   * shop_verify_start reads the shop from user_store_profiles. If this browser
   * shows a different shop than the saved row (swap, second device), save the
   * store row first. Only that row: the public profile is left alone.
   */
  async function syncStoreRowForVerify(shop) {
    var client = sb();
    var u = user();
    if (!client || !u || !(Number(shop.shop_id) > 0)) return false;
    try {
      var res = await client.from('user_store_profiles').upsert({
        user_id: u.id,
        shopee_store_name: shop.store_name || '',
        shopee_shop_id: Number(shop.shop_id),
        source_url: shopSourceUrl(shop) || null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
      return !(res && res.error);
    } catch (_) {
      return false;
    }
  }

  async function startVerifyCode(shop) {
    var d = await verifyRpc('shop_verify_start');
    var wrongShop = d && (d.reason === 'no_shop' || (d.ok && Number(d.shop_id) !== Number(shop.shop_id)));
    if (wrongShop && await syncStoreRowForVerify(shop)) {
      d = await verifyRpc('shop_verify_start');
    }
    return d;
  }

  async function openVerify(shop) {
    ensureVerifyFor(shop);
    if (!user()) { paintVerify(shop); return; }
    if (_verify.verified || _verify.code || _verify.starting) return;
    var gen = _verifyGen;
    _verify.starting = true;
    _verify.error = false;
    paintVerify(shop);
    var d = await startVerifyCode(shop);
    if (gen !== _verifyGen) return;
    _verify.starting = false;
    _verify.loaded = true;
    var ok = applyVerifyState(d, shop);
    if (!ok || (!_verify.code && !_verify.verified)) _verify.error = true;
    log('alat_verify_open', { shop_id: Number(shop.shop_id), ok: !_verify.error, verified: _verify.verified });
    paintVerify(shop);
    if (_verify.job) void pollVerify(shop);
  }

  async function copyVerifyCode(code) {
    code = String(code || '');
    if (!code) return false;
    var ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(code);
        ok = true;
      }
    } catch (_) {}
    if (!ok) {
      try {
        var ta = document.createElement('textarea');
        ta.value = code;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch (_) { ok = false; }
    }
    if (ok) _verify.armed = true;
    log('alat_verify_copy', { ok: ok });
    return ok;
  }

  async function checkVerify(shop, opts) {
    opts = opts || {};
    ensureVerifyFor(shop);
    if (!user() || _verify.verified || _verify.job || _verify.asking) return;
    var gen = _verifyGen;
    _verify.asking = true;
    _verify.armed = false;
    _verify.result = '';
    // Show "mengecek" straight away; the real job replaces this placeholder.
    _verify.job = { id: '', status: 'pending' };
    _verify.jobSeenAt = Date.now();
    paintVerify(shop);
    var d = await verifyRpc('shop_verify_check');
    if (d && d.reason === 'no_code') {
      // Code expired or the shop row moved. Get a code, then ask again once.
      var started = await startVerifyCode(shop);
      if (started && started.ok) d = await verifyRpc('shop_verify_check');
    }
    if (gen !== _verifyGen) return;
    var otherShop = !!d && (d.reason === 'no_shop' || (d.ok !== false && Number(d.shop_id) !== Number(shop.shop_id)));
    if (otherShop) {
      // The saved store row is not the shop on screen (changed on another
      // device). Point it back here and hand out this shop's code. The seller
      // presses check again: the code they pasted may belong to the other shop.
      var fresh = await startVerifyCode(shop);
      if (gen !== _verifyGen) return;
      _verify.asking = false;
      _verify.job = null;
      if (applyVerifyState(fresh, shop) && (_verify.code || _verify.verified)) {
        if (!_verify.verified && !_verify.job) _verify.result = 'shop_mismatch';
      } else {
        _verify.error = true;
      }
    } else {
      _verify.asking = false;
      _verify.job = null;
      if (!applyVerifyState(d, shop)) {
        // The ask itself failed. Keep the code on screen and say so.
        _verify.error = false;
        _verify.result = 'error';
      }
    }
    // Never leave the panel on "Menyiapkan kode…" with nothing in flight.
    if (!_verify.code && !_verify.verified) _verify.error = true;
    log('alat_verify_check', {
      shop_id: Number(shop.shop_id),
      auto: !!opts.auto,
      queued: !!_verify.job,
      reason: _verify.job ? '' : _verify.result,
    });
    paintVerify(shop);
    if (_verify.job) void pollVerify(shop);
  }

  async function pollVerify(shop) {
    if (_verify.polling) return;
    var gen = _verifyGen;
    _verify.polling = true;
    var started = Date.now();
    var hinted = false;
    try {
      while (gen === _verifyGen && _verify.job) {
        var age = Date.now() - started;
        if (age > VERIFY_WAIT_MS + VERIFY_SLOW_MAX_MS) break;
        await new Promise(function (r) {
          setTimeout(r, age < VERIFY_WAIT_MS ? VERIFY_POLL_MS : VERIFY_SLOW_POLL_MS);
        });
        if (gen !== _verifyGen) return;
        // A hidden tab does not need the answer yet. It is fetched on return.
        if (document.hidden) continue;
        var d = await verifyRpc('shop_verify_status');
        if (gen !== _verifyGen) return;
        if (!d) continue;
        var hadJob = !!_verify.job;
        // Not this shop any more (store row changed elsewhere): show the retry
        // instead of a code that will never arrive.
        if (!applyVerifyState(d, shop)) _verify.error = true;
        var nowHint = !!_verify.job && Date.now() - _verify.jobSeenAt >= VERIFY_QUEUE_HINT_MS;
        if (hadJob && !_verify.job) {
          log('alat_verify_result', { shop_id: Number(shop.shop_id), result: _verify.result });
          if (_verify.verified && host && host.showToast) host.showToast('Toko terverifikasi.');
          paintVerify(shop);
        } else if (nowHint && !hinted) {
          hinted = true;
          paintVerify(shop);
        }
      }
    } finally {
      if (gen === _verifyGen) _verify.polling = false;
    }
  }

  /** Back from the Shopee tab: check once by ourselves, or pick up a waiting result. */
  function onVerifyReturn() {
    if (document.hidden || !auditVisible() || !_shop || !user()) return;
    var shop = _shop;
    if (_verify.shopId !== Number(shop.shop_id) || _verify.verified) return;
    // visibilitychange and focus often fire together. One of them is enough.
    if (_verify.asking || _verify.starting || _verify.loading) return;
    if (_verify.job) {
      if (!_verify.polling) void loadVerifyStatus(shop);
      return;
    }
    if (!_verify.armed || !_verify.code) return;
    if (Date.now() - _verify.autoAt < 5000) return;
    _verify.autoAt = Date.now();
    void checkVerify(shop, { auto: true });
  }

  function watchVerifyReturn() {
    if (_verifyWatchOn) return;
    _verifyWatchOn = true;
    document.addEventListener('visibilitychange', onVerifyReturn);
    // Switching windows (not tabs) fires focus, not visibilitychange.
    global.addEventListener('focus', onVerifyReturn);
  }

  async function saveManualOmzet(shop, itemId, amount) {
    var u = user();
    var client = sb();
    var value = Math.round(Number(amount));
    if (!u || !client || !shop || !(value > 0)) return;
    itemId = Number(itemId) || 0;
    if (itemId === 0) _manualShop = value;
    else _manualItems[String(itemId)] = value;
    renderSellerCenter(shop, { quiet: true });
    var res = await client.from('user_toko_manual_omzet').upsert({
      user_id: u.id,
      shop_id: Number(shop.shop_id),
      item_id: itemId,
      window_days: 30,
      omzet_rp: value,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,shop_id,item_id,window_days' });
    if (res.error) console.error('[My Toko] manual', res.error);
  }

  async function toggleHiddenItem(shop, itemId, hide) {
    var u = user();
    var client = sb();
    if (!u || !client || !shop || !itemId) return;
    var id = Number(itemId);
    if (hide) {
      if (!_hiddenItems.some(function (x) { return String(x) === String(id); })) _hiddenItems.push(id);
      if (String(_benchItemId) === String(id)) _benchItemId = null;
    } else {
      _hiddenItems = _hiddenItems.filter(function (x) { return String(x) !== String(id); });
    }
    renderSellerCenter(shop, { quiet: true });
    var q = client.from('user_toko_hidden_items');
    var res = hide
      ? await q.insert({ user_id: u.id, shop_id: Number(shop.shop_id), item_id: id })
      : await q.delete().eq('user_id', u.id).eq('shop_id', Number(shop.shop_id)).eq('item_id', id);
    if (res.error && !(hide && /duplicate|23505/.test(String(res.error.code || res.error.message || '')))) {
      console.error('[My Toko] hide item', res.error);
    }
    void ensureMarket(shop, { force: true });
  }

  async function hideRival(shop, rivalId) {
    var u = user();
    var client = sb();
    if (!u || !client || !shop || !rivalId) return;
    var id = Number(rivalId);
    if (id === Number(shop.shop_id)) return;
    if (!_hiddenShops.some(function (x) { return String(x) === String(id); })) _hiddenShops.push(id);
    _addedShops = _addedShops.filter(function (s) { return Number(s.shop_id) !== id; });
    renderSellerCenter(shop, { quiet: true });
    await client.from('user_toko_added_shops').delete()
      .eq('user_id', u.id).eq('shop_id', Number(shop.shop_id)).eq('rival_shop_id', id);
    var res = await client.from('user_toko_hidden_shops').insert({
      user_id: u.id,
      shop_id: Number(shop.shop_id),
      rival_shop_id: id,
    });
    if (res.error && !/duplicate|23505/.test(String(res.error.code || res.error.message || ''))) {
      console.error('[My Toko] hide shop', res.error);
    }
  }

  async function addRival(shop, row) {
    var u = user();
    var client = sb();
    if (!u || !client || !shop || !row || !row.shop_id) return;
    var id = Number(row.shop_id);
    if (id === Number(shop.shop_id)) return;
    _hiddenShops = _hiddenShops.filter(function (x) { return Number(x) !== id; });
    if (!_addedShops.some(function (s) { return Number(s.shop_id) === id; })) {
      _addedShops.push({
        shop_id: id,
        store_name: row.store_name || 'Toko',
        location: row.location || '',
      });
    }
    renderSellerCenter(shop, { quiet: true });
    await client.from('user_toko_hidden_shops').delete()
      .eq('user_id', u.id).eq('shop_id', Number(shop.shop_id)).eq('rival_shop_id', id);
    var res = await client.from('user_toko_added_shops').upsert({
      user_id: u.id,
      shop_id: Number(shop.shop_id),
      rival_shop_id: id,
      store_name: String(row.store_name || '').slice(0, 120),
      location: String(row.location || '').slice(0, 120),
    }, { onConflict: 'user_id,shop_id,rival_shop_id' });
    if (res.error) console.error('[My Toko] add shop', res.error);
  }

  function renderSellerCenter(shop, opts) {
    opts = opts || {};
    var root = $('alat-root');
    if (!root) return;
    root.className = 'alat-page alat-page--wide';
    if (!opts.quiet) {
      exitFocus();
      syncNavLabels();
    }
    var trackedSet = Object.create(null);
    _trackedIds.forEach(function (id) { trackedSet[String(id)] = true; });
    _trackSelected = [];
    _listings.forEach(function (p, i) {
      if (trackedSet[String(p.item_id)] && _trackSelected.length < TRACK_MAX) {
        _trackSelected.push(i);
      }
    });
    if (_selectedIdx >= _listings.length) _selectedIdx = -1;
    if (!global.LarisMyTokoBench) {
      root.innerHTML = '<p class="alat-hint">My Toko belum selesai dimuat. Muat ulang halaman.</p>';
      return;
    }
    var kwChoice = global.LarisMyTokoBench.keywordChoices(_listings, _bench, _hiddenItems.reduce(function (m, id) {
      m[String(id)] = true;
      return m;
    }, Object.create(null)));
    ensureVerifyFor(shop);
    watchVerifyReturn();
    global.LarisMyTokoBench.mount(root, Object.assign(verifyHandlers(shop), {
      shop: shop,
      shopMeta: _shopMeta,
      shopLogo: _shopLogo,
      listings: _listings,
      trackedIds: _trackedIds,
      trackMax: TRACK_MAX,
      benchmark: _bench,
      loading: _benchLoading,
      error: _benchErr,
      market: _market,
      marketLoading: _marketLoading,
      marketError: _marketErr,
      keyword: _marketKw || kwChoice.primary,
      keywordChoices: kwChoice.choices,
      manual: { shop: _manualShop, items: _manualItems },
      shopInDb: !!_shopMeta,
      prefsReady: _prefsReady,
      hiddenShops: _hiddenShops,
      hiddenItems: _hiddenItems,
      addedShops: _addedShops,
      selectedItemId: _benchItemId,
      settingsOpen: _benchManage,
      extUrl: cwsExtUrl(),
      tab: _benchTab,
      alerts: _alerts,
      onTab: function (tab) {
        _benchTab = tab === 'produk' || tab === 'kompetitor' ? tab : 'ringkasan';
        renderSellerCenter(shop, { quiet: true });
      },
      onSettings: function (open) { _benchManage = !!open; },
      onRefresh: function () {
        void loadShopWork(shop, { center: true, freshListings: true });
      },
      onRemoveShop: function () { clearShopAndReconnect(); },
      onKeyword: function (keyword) {
        _kwLock = true;
        _marketKw = keyword;
        _benchItemId = bestItemInKeyword(keyword);
        void ensureMarket(shop, { force: true });
      },
      onSelectItem: function (itemId) {
        _benchItemId = itemId;
        var row = null;
        _listings.forEach(function (p) {
          if (String(p.item_id) === String(itemId)) row = p;
        });
        if (row && row.keyword && row.keyword !== _marketKw) {
          _kwLock = true;
          _marketKw = row.keyword;
          void ensureMarket(shop, { force: true });
          return;
        }
        void ensureMarket(shop, { force: true, itemChanged: true });
      },
      onOpenDetail: function (itemId) {
        var idx = -1;
        _listings.forEach(function (p, i) {
          if (String(p.item_id) === String(itemId)) idx = i;
        });
        _selectedIdx = idx;
        _detailTab = 'kompetitor';
        renderSellerCenter(shop, { quiet: true });
      },
      onHideItem: function (itemId, hide) {
        void toggleHiddenItem(shop, itemId, hide);
      },
      onHideShop: function (rivalId) {
        void hideRival(shop, rivalId);
      },
      onFindShops: function (q) { return findShopsByName(q, 8); },
      onAddShop: function (row) { void addRival(shop, row); },
      onSaveManual: function (itemId, amount) { void saveManualOmzet(shop, itemId, amount); },
    }));
    wireSellerCenter(shop);
    if (_selectedIdx >= 0) paintProductDetail(shop);
    if (!_shopLogo) void ensureShopLogoBackground(shop);
  }

  function paintShopLogo(url) {
    if (!url) return;
    _shopLogo = url;
    var box = document.querySelector('.myt-bench .myt-logo');
    if (!box || box.querySelector('.myt-logo-img')) return;
    var img = document.createElement('img');
    img.className = 'myt-logo-img';
    img.src = thumb(url);
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.onerror = function () { img.remove(); };
    box.appendChild(img);
  }

  /**
   * Contabo get-shop-logo is blocked by Shopee. On cache miss, queue a soft
   * Mac shop scrape (same path as paste-URL) and poll shop_logo_cache until
   * the portrait lands or we time out. Never blocks the bench render.
   */
  async function ensureShopLogoBackground(shop) {
    if (!shop || !shop.shop_id) return;
    var sid = Number(shop.shop_id);
    if (!sid) return;
    try {
      var cached = await fetchShopLogo(sid);
      if (cached) {
        if (_shop === shop) paintShopLogo(cached);
        return;
      }
    } catch (_) {}
    if (_logoQueuedFor === sid) return;
    _logoQueuedFor = sid;
    var urlHint = _pendingUrl || ('https://shopee.co.id/shop/' + sid);
    try { await requestShopScrape(urlHint, shop); } catch (_) {}
    var started = Date.now();
    while (Date.now() - started < 120000) {
      await new Promise(function (r) { setTimeout(r, 4000); });
      if (_shop !== shop) return;
      try {
        var url = await fetchShopLogo(sid);
        if (url) {
          paintShopLogo(url);
          return;
        }
      } catch (_) {}
    }
  }


  function wireSellerCenter(shop) {
    var countEl = $('myt-track-count');
    function refreshCount() {
      if (countEl) {
        countEl.textContent = _trackedIds.length + ' / ' + TRACK_MAX + ' dipantau · ketuk kartu untuk detail';
      }
    }

    document.querySelectorAll('[data-myt-card]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-myt-card'));
        if (_selectedIdx === idx) {
          // Toggle off
          _selectedIdx = -1;
          document.querySelectorAll('.myt-pcard').forEach(function (el) { el.classList.remove('is-selected'); });
          var det = $('myt-detail');
          if (det) { det.hidden = true; det.innerHTML = ''; }
          return;
        }
        _selectedIdx = idx;
        _detailTab = 'kompetitor';
        document.querySelectorAll('.myt-pcard').forEach(function (el) {
          el.classList.toggle('is-selected', Number(el.getAttribute('data-myt-card')) === idx);
        });
        paintProductDetail(shop);
        log('alat_myt_select_product', { item_id: _listings[idx] && _listings[idx].item_id });
      });
    });

    $('myt-swap-go')?.addEventListener('click', function () { void swapShop(); });
    $('myt-swap-q')?.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); void swapShop(); }
    });

    var waRow = $('myt-wa-row');
    $('myt-alert-wa')?.addEventListener('change', function () {
      if (waRow) waRow.hidden = !$('myt-alert-wa').checked;
      $('myt-alert-wa')?.closest('.myt-alert-card')?.classList.toggle('is-on', $('myt-alert-wa').checked);
    });
    $('myt-alert-email')?.addEventListener('change', function () {
      $('myt-alert-email')?.closest('.myt-alert-card')?.classList.toggle('is-on', $('myt-alert-email').checked);
    });
    $('myt-alert-save')?.addEventListener('click', function () {
      _alerts.email = !!$('myt-alert-email')?.checked;
      _alerts.wa = !!$('myt-alert-wa')?.checked;
      _alerts.wa_number = String($('myt-wa-num')?.value || '').trim();
      var cad = document.querySelector('input[name="myt-cadence"]:checked');
      _alerts.cadence = cad && cad.value === 'weekly' ? 'weekly' : 'daily';
      if (_alerts.wa && !_alerts.wa_number) {
        var msg = $('myt-alert-msg');
        if (msg) { msg.hidden = false; msg.textContent = 'Isi nomor WhatsApp dulu.'; msg.className = 'alat-err'; }
        return;
      }
      persistProfile();
      log('alat_myt_alerts_save', {
        email: _alerts.email,
        wa: _alerts.wa,
        cadence: _alerts.cadence,
      });
      var ok = $('myt-alert-msg');
      if (ok) {
        ok.hidden = false;
        ok.className = 'alat-hint';
        ok.textContent = 'Preferensi kabar disimpan' +
          (_alerts.email || _alerts.wa
            ? ' — kami akan kirim ringkasan kompetitor ' + (_alerts.cadence === 'weekly' ? 'mingguan' : 'harian') + '.'
            : ' (tidak ada saluran aktif).');
      }
      if (host && host.showToast) host.showToast('Preferensi kabar disimpan.');
    });

    wireSellerCenter._refreshCount = refreshCount;
  }

  function paintProductDetail(shop) {
    var det = $('myt-detail');
    if (!det) return;
    var p = _listings[_selectedIdx];
    if (!p) {
      det.hidden = true;
      det.innerHTML = '';
      return;
    }
    det.hidden = false;
    var tracked = _trackedIds.indexOf(String(p.item_id)) >= 0;
    det.innerHTML =
      '<div class="myt-detail-head">' +
        (p.image_url ? '<img src="' + esc(thumb(p.image_url)) + '" alt="">' : '<span class="alat-ph"></span>') +
        '<div>' +
          '<b>' + esc((p.product_name || '').slice(0, 72)) + '</b>' +
          '<small>' + esc(p.keyword || '') + ' · ' + fmtRp(p.price) + ' · ' + fmtN(p.total_sold) + ' terjual' +
            (p.from_snapshot ? ' · snapshot halaman' : '') + '</small>' +
        '</div>' +
        '<button type="button" class="btn-primary myt-track-btn' + (tracked ? ' is-on' : '') + '" id="myt-track-one">' +
          (tracked ? '✓ Dipantau' : 'Pantau produk') +
        '</button>' +
      '</div>' +
      '<div class="myt-tabs" role="tablist">' +
        '<button type="button" role="tab" class="myt-tab' + (_detailTab === 'kompetitor' ? ' is-on' : '') + '" data-myt-tab="kompetitor" aria-selected="' + (_detailTab === 'kompetitor') + '">Kompetitor</button>' +
        '<button type="button" role="tab" class="myt-tab' + (_detailTab === 'analisa' ? ' is-on' : '') + '" data-myt-tab="analisa" aria-selected="' + (_detailTab === 'analisa') + '">Analisa</button>' +
      '</div>' +
      '<div class="myt-tab-panel" id="myt-tab-panel"></div>';

    det.querySelectorAll('[data-myt-tab]').forEach(function (tab) {
      tab.addEventListener('click', function () {
        _detailTab = tab.getAttribute('data-myt-tab') || 'kompetitor';
        paintProductDetail(shop);
      });
    });
    $('myt-track-one')?.addEventListener('click', function () {
      toggleTrackProduct(shop, _selectedIdx);
      renderSellerCenter(shop, { quiet: true });
    });

    var panel = $('myt-tab-panel');
    if (_detailTab === 'analisa') {
      void fillAnalisaTab(shop, panel, _selectedIdx);
    } else {
      void fillKompetitorTab(shop, panel, _selectedIdx);
    }
    det.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function toggleTrackProduct(shop, idx) {
    var p = _listings[idx];
    if (!p) return;
    var id = String(p.item_id);
    var pos = _trackedIds.indexOf(id);
    if (pos >= 0) {
      _trackedIds.splice(pos, 1);
      persistProfile();
      log('alat_myt_track_toggle', { on: false, item_id: p.item_id });
      return;
    }
    if (_trackedIds.length >= TRACK_MAX) {
      if (host && host.showToast) host.showToast('Maksimal ' + TRACK_MAX + ' produk.');
      return;
    }
    _trackedIds.push(id);
    persistProfile();
    if (host && host.addTrackedProduct) {
      void host.addTrackedProduct({
        item_id: p.item_id,
        shop_id: shop.shop_id,
        product_name: p.product_name,
        keyword: p.keyword,
        image_url: p.image_url,
        price: p.price,
        category: p.category,
        store_name: shop.store_name,
        total_sold: p.total_sold,
      });
    }
    log('alat_myt_track_toggle', { on: true, item_id: p.item_id });
  }

  async function fillKompetitorTab(shop, panel, idx) {
    if (!panel) return;
    var mine = _listings[idx];
    if (!mine) { panel.innerHTML = ''; return; }
    if (!mine.keyword) {
      panel.innerHTML = '<p class="alat-hint">Belum ada pasar sejenis di sapuan kami untuk judul ini.</p>';
      return;
    }
    panel.innerHTML = '<p class="alat-lead agent-wait">Memuat kompetitor di keyword “' + esc(mine.keyword || '') + '”…</p>';
    var rows = await peersForKeyword(shop, mine.keyword);
    if (_selectedIdx !== idx || _detailTab !== 'kompetitor') return;
    if (!rows.length) {
      panel.innerHTML = '<p class="alat-hint">Belum ada pasar sejenis di sapuan kami untuk judul ini.</p>';
      return;
    }
    panel.innerHTML =
      '<p class="alat-hint" style="margin-top:0">Centang toko peer untuk dipantau (masuk Product Tracker).</p>' +
      '<div class="alat-list" id="myt-peers">' +
        rows.map(function (r, i) {
          var key = peerKey(idx, r.shop_id);
          var checked = _peerChecks[key] ? ' checked' : '';
          return '<label class="alat-check">' +
            '<input type="checkbox" data-myt-peer-key="' + esc(key) + '" data-myt-peer-i="' + i + '"' + checked + '>' +
            (r.image_url ? '<img src="' + esc(thumb(r.image_url)) + '" alt="">' : '<span class="alat-ph"></span>') +
            '<span><b>' + esc(r.store_name || ('Toko ' + r.shop_id)) + '</b>' +
            '<small>' + esc((r.product_name || '').slice(0, 56)) + ' · ' + fmtRp(r.price) +
            ' · ' + fmtN(r.total_sold) + ' terjual</small></span></label>';
        }).join('') +
      '</div>' +
      '<div class="alat-row alat-row-end" style="margin-top:12px">' +
        '<button type="button" class="btn-primary" id="myt-save-peers">Simpan pantauan kompetitor</button>' +
      '</div>';
    panel.querySelectorAll('input[data-myt-peer-key]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var k = inp.getAttribute('data-myt-peer-key');
        if (inp.checked) _peerChecks[k] = true;
        else delete _peerChecks[k];
      });
    });
    $('myt-save-peers')?.addEventListener('click', function () {
      void saveSelectedPeers(shop, idx, rows);
    });
  }

  async function saveSelectedPeers(shop, idx, rows) {
    if (!host || !host.addTrackedStore) return;
    var n = 0;
    var seen = Object.create(null);
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var key = peerKey(idx, r.shop_id);
      if (!_peerChecks[key] || seen[r.shop_id]) continue;
      seen[r.shop_id] = true;
      var st = await host.addTrackedStore(r.shop_id, r.store_name || '');
      if (st && st.ok !== false) n++;
    }
    // Also ensure the product itself is tracked.
    toggleTrackProductEnsureOn(shop, idx);
    if (host.showToast) host.showToast(n + ' toko kompetitor dipantau.');
    log('alat_myt_peers_saved', { n: n });
    paintProductDetail(shop);
  }

  function toggleTrackProductEnsureOn(shop, idx) {
    var p = _listings[idx];
    if (!p) return;
    if (_trackedIds.indexOf(String(p.item_id)) < 0) toggleTrackProduct(shop, idx);
  }

  async function fillAnalisaTab(shop, panel, idx) {
    if (!panel) return;
    var mine = _listings[idx];
    if (!mine) { panel.innerHTML = ''; return; }
    if (!String(mine.keyword || '').trim()) {
      panel.innerHTML =
        '<h3 class="alat-h3" style="margin-top:0">Ringkasan posisi</h3>' +
        '<p class="alat-hint">Harga listing ' + fmtRp(mine.price) +
        '. Belum ada pasar sejenis di sapuan kami untuk judul ini — Analisa kompetitor muncul setelah keyword cocok.</p>';
      return;
    }
    panel.innerHTML =
      '<details class="ai-think agent-think" open>' +
        '<summary>Proses berpikir</summary>' +
        '<div class="agent-wait">Membandingkan harga, keyword, dan penjualan kompetitor…</div>' +
      '</details>';
    _trackSelected = [idx];
    await prepareAudits(shop, _listings);
    if (_selectedIdx !== idx || _detailTab !== 'analisa') return;

    var a = _auditsByItem[String(mine.item_id)] || {
      keyword: mine.keyword, mine: mine, pos: {}, peers: [],
    };
    var pos = a.pos || {};
    var suggestions = buildSuggestions(a);
    var breakdown =
      '<div class="myt-break">' +
        '<div class="myt-break-item"><span>Peringkat di keyword</span><b>' +
          (pos.found ? ('#' + pos.my_rank + ' / ' + pos.total_sellers) : '—') + '</b></div>' +
        '<div class="myt-break-item"><span>Harga kamu</span><b>' + fmtRp(pos.my_price || mine.price) + '</b></div>' +
        '<div class="myt-break-item"><span>Median pasar</span><b>' + fmtRp(pos.median_price) + '</b></div>' +
        '<div class="myt-break-item"><span>Share (perkiraan)</span><b>' +
          (pos.market_share != null ? (String(pos.market_share).replace('.', ',') + '%') : '—') + '</b></div>' +
        '<div class="myt-break-item"><span>Ulasan kamu</span><b>' + fmtN(pos.my_reviews || mine.reviews) + '</b></div>' +
        '<div class="myt-break-item"><span>Ulasan top 3</span><b>' + fmtN(pos.top3_reviews) + '</b></div>' +
      '</div>';

    var think = panel.querySelector('.ai-think');
    if (think) think.open = false;
    panel.innerHTML =
      '<h3 class="alat-h3" style="margin-top:0">Ringkasan posisi</h3>' +
      breakdown +
      '<h3 class="alat-h3">Saran tindakan</h3>' +
      '<ul class="alat-suggest-list">' +
        suggestions.map(function (s) {
          return '<li><b>' + esc(s.title) + '</b><span>' + esc(s.text) + '</span><em>' + esc(s.action) + '</em></li>';
        }).join('') +
      '</ul>';
    log('alat_myt_analyze', { n: 1, item_id: mine.item_id });
  }

  async function runCenterAnalyze(shop, idxs) {
    if (!idxs || !idxs.length) return;
    _selectedIdx = idxs[0];
    _detailTab = 'analisa';
    paintProductDetail(shop);
  }

  async function swapShop() {
    var err = $('myt-swap-err');
    function showSwapErr(msg) {
      if (!err) return;
      err.hidden = !msg;
      err.textContent = msg || '';
    }
    var parsed = parseShopInput($('myt-swap-q')?.value);
    if (!parsed) { showSwapErr('Masukkan nama toko atau link Shopee.'); return; }
    showSwapErr('');
    var go = $('myt-swap-go');
    if (go) { go.disabled = true; go.textContent = 'Mencari…'; }
    try {
      var hit = null;
      if (parsed.shopId) {
        hit = await lookupShopId(parsed.shopId);
        if (!hit) {
          showSwapErr('Toko dari link itu belum ada di database LarisID.');
          return;
        }
        await applySwapShop(hit);
        return;
      }
      var rows = await findShopsByName(parsed.q, 8);
      if (!rows.length) {
        showSwapErr('Toko belum ketemu di data kami. Coba nama lebih pendek atau tempel link.');
        return;
      }
      var exact = rows.filter(function (r) { return r.match_kind === 'exact'; });
      if (exact.length === 1) { await applySwapShop(exact[0]); return; }
      var box = $('myt-swap-picker');
      if (!box) return;
      box.hidden = false;
      box.innerHTML = rows.map(function (r, i) {
        var meta = [fmtN(r.n_listings || r.n_products) + ' listing', r.location || ''].filter(Boolean).join(' · ');
        return '<button type="button" class="alat-pick" data-myt-swap="' + i + '">' +
          '<span class="alat-pick-name">' + esc(r.store_name || ('Toko ' + r.shop_id)) + '</span>' +
          '<span class="alat-pick-meta">' + esc(meta) + '</span></button>';
      }).join('');
      box._rows = rows;
      box.querySelectorAll('[data-myt-swap]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var row = box._rows[Number(btn.getAttribute('data-myt-swap'))];
          if (row) void applySwapShop(row);
        });
      });
    } finally {
      if (go) { go.disabled = false; go.textContent = 'Ganti toko'; }
    }
  }

  async function applySwapShop(row) {
    _trackedIds = [];
    _trackSelected = [];
    _selectedIdx = -1;
    _shopLogo = '';
    _logoQueuedFor = 0;
    _listings = [];
    _peersByKw = Object.create(null);
    _claimSnapId = '';
    _wizardDone = true; // stay on seller center after swap
    var shop = {
      shop_id: row.shop_id,
      store_name: row.store_name || ('Toko ' + row.shop_id),
    };
    rememberShop(shop);
    await saveStoreProfile(shop);
    log('alat_myt_swap_shop', { shop_id: shop.shop_id });
    if (host && host.showToast) host.showToast('Toko diganti. Hanya 1 toko aktif.');
    await loadShopWork(shop, { center: true, freshListings: true });
  }

  function showSignupCta() {
    var existing = document.getElementById('alat-signup-cta');
    if (existing) existing.remove();
    var el = document.createElement('div');
    el.id = 'alat-signup-cta';
    el.className = 'alat-signup-cta';
    el.innerHTML =
      '<div class="alat-signup-cta-card" role="dialog" aria-labelledby="alat-signup-title">' +
        '<p class="alat-kicker">Hampir selesai</p>' +
        '<h2 id="alat-signup-title">Daftar gratis untuk simpan My Toko</h2>' +
        '<p class="alat-lead">Pantau kompetitor, dapatkan kabar harian, dan lanjut riset di Cari Produk — tanpa kartu kredit.</p>' +
        '<div class="alat-row alat-row-end">' +
          '<button type="button" class="btn-ghost" id="alat-signup-later">Nanti saja</button>' +
          '<button type="button" class="btn-primary" id="alat-signup-go">Daftar Gratis</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(el);
    el.addEventListener('click', function (e) {
      if (e.target === el) dismissSignupCta();
    });
    $('alat-signup-later')?.addEventListener('click', dismissSignupCta);
    $('alat-signup-go')?.addEventListener('click', function () {
      dismissSignupCta();
      if (host && host.markPendingAlat) host.markPendingAlat('existing');
      if (host && host.openAuthModal) host.openAuthModal('signup', 'alat_analyze_cta');
    });
    log('alat_signup_cta_shown', {});
  }

  function dismissSignupCta() {
    var el = document.getElementById('alat-signup-cta');
    if (el) el.remove();
  }

  function consumeClaimQuery() {
    try {
      var q = new URLSearchParams(location.search);
      var shopId = q.get('claim_shop');
      var name = q.get('claim_name') || '';
      var snapId = q.get('claim_snap');
      var had = false;
      if (snapId && /^[0-9a-f-]{36}$/i.test(snapId)) {
        _claimSnapId = snapId;
        had = true;
      }
      if (shopId && /^\d{4,}$/.test(shopId)) {
        rememberShop({ shop_id: Number(shopId), store_name: name });
        setIntent('existing');
        had = true;
      } else if (had) {
        setIntent('existing');
      }
      if (q.has('claim_shop') || q.has('claim_name') || q.has('claim_snap')) {
        q.delete('claim_shop');
        q.delete('claim_name');
        q.delete('claim_snap');
        var qs = q.toString();
        history.replaceState({}, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
      }
      if (had) persistProfile();
      return had;
    } catch (_) { return false; }
  }

  function openAudit(opts) {
    opts = opts || {};
    var wantCenter = !opts.fresh && (opts.center || isWizardDone());
    if (opts.focus === false || wantCenter) exitFocus();
    else setFocus(true);
    if (host && host.setView) host.setView('audit');
    syncNavLabels();
    if (opts.fresh) {
      _wizardDone = false;
      renderConnect();
      return;
    }
    consumeClaimQuery();
    var claimed = rememberedShop();
    if ((!claimed || !claimed.shop_id) && _claimSnapId) {
      void (async function () {
        var snap = await fetchClaimSnapshot(_claimSnapId);
        if (snap && snap.ok && snap.shop_id) {
          var shop = {
            shop_id: snap.shop_id,
            store_name: snap.store_name || '',
          };
          rememberShop(shop);
          await saveStoreProfile(shop);
          await loadShopWork(shop, { center: wantCenter, freshListings: true });
          return;
        }
        renderConnect();
      })();
      return;
    }
    if (claimed && claimed.shop_id) {
      void (async function () {
        await saveStoreProfile(claimed);
        await loadShopWork(claimed, { center: wantCenter, freshListings: !!_claimSnapId });
      })();
      return;
    }
    void (async function () {
      var fromDb = await loadProfileFromDb();
      if (fromDb && fromDb.shop_id) await loadShopWork(fromDb, { center: wantCenter });
      else renderConnect();
    })();
  }

  function shouldTakeBoot() {
    if (!active()) return false;
    if (intent() === 'existing') return true;
    if (host && host.pendingAlat && host.pendingAlat() === 'existing') return true;
    try {
      var q = new URLSearchParams(location.search);
      if (q.get('claim_shop') || q.get('claim_snap')) return true;
    } catch (_) {}
    var o = host && host.onboarding && host.onboarding();
    return !!(o && o.experience === 'existing' && rememberedShop());
  }

  function openSift() {
    exitFocus();
    if (host && host.setView) host.setView('sift');
    if (!_siftViewLogged) {
      _siftViewLogged = true;
      log('alat_sift_view', {});
    }
  }

  function onBoot() {
    if (!active()) return false;
    stripExpor();
    rememberedShop(); // hydrate tracked / alerts / wizard flag before gates
    syncNavLabels();
    try {
      var q = new URLSearchParams(location.search);
      if (q.get('claim_shop') || q.get('claim_snap')) { openAudit(); return true; }
    } catch (_) {}
    // Force the Seller baru / Sudah punya toko doors (clears a prior door pick).
    if (wantsForcedSift()) {
      clearDoorChoice();
      openSift();
      return true;
    }
    // Leaders and platform admins are not gated into the doors.
    if (host && host.isPlatformAdmin && host.isPlatformAdmin()) return false;
    if (document.body.classList.contains('view-audit') && $('alat-root')?.querySelector('.myt-store, #alat-shop-q, .alat-progress')) {
      return true;
    }
    if (isWizardDone()) return false;
    var o = host && host.onboarding && host.onboarding();
    if (o && o.step === 'done') return false;
    // Resume the door they already chose — including after a reload, when
    // alat-focus is gone but session intent / saved experience is still set.
    if (resumeDoor()) return true;
    if (!isReturningVisitor()) {
      openSift();
      return true;
    }
    return false;
  }

  function hideFinderXp() {
    var step = document.getElementById('finder-xp-step');
    if (step) step.hidden = active();
  }

  function wireLanding() {
    document.querySelectorAll('[data-alat-door]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var door = btn.getAttribute('data-alat-door');
        if (door === 'existing') startExistingSeller();
        else startNewSeller();
      });
    });
    $('alat-sift-login')?.addEventListener('click', function () {
      if (host && host.openAuthModal) host.openAuthModal('login', 'alat_sift_login');
    });
    $('alat-sift-signup')?.addEventListener('click', function () {
      if (host && host.openAuthModal) host.openAuthModal('signup', 'alat_sift_signup');
    });
  }

  function stripExpor() {
    if (!active()) return;
    try {
      document.body.classList.remove('expor-lab');
      document.body.classList.remove('pasar-expor');
      document.body.classList.add('pasar-shopee');
    } catch (_) {}
    document.querySelectorAll('.side-links a[href="/expor/"], .expor-tab').forEach(function (el) {
      el.hidden = true;
      el.style.display = 'none';
    });
  }

  function attach(h) {
    host = h || {};
    if (!applyFlag()) return;
    stripExpor();
    hideFinderXp();
    wireLanding();
    rememberedShop(); // hydrate tracked / alerts / wizard flag
    syncNavLabels();
    document.querySelectorAll('.alat-nav').forEach(function (el) { el.hidden = false; });
    $('btn-audit')?.addEventListener('click', function () {
      if (isWizardDone()) openSellerCenter();
      else openAudit({ fresh: false, focus: false });
    });
    if (consumeClaimQuery()) {
      openAudit();
    }
  }

  applyFlag();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      document.body.classList.toggle('alat-preview', active());
    });
  } else if (document.body) {
    document.body.classList.toggle('alat-preview', active());
  }

  global.LarisAlatPreview = {
    active: active,
    attach: attach,
    openAudit: openAudit,
    flushAccount: flushAccount,
    openSellerCenter: openSellerCenter,
    openSift: openSift,
    openQuest: openQuest,
    shouldTakeBoot: shouldTakeBoot,
    onBoot: onBoot,
    doorInProgress: doorInProgress,
    resumeDoor: resumeDoor,
    hydrateServerVisitor: hydrateServerVisitor,
    startNewSeller: startNewSeller,
    startExistingSeller: startExistingSeller,
    hideFinderXp: hideFinderXp,
    intent: intent,
    forceFinder: forceFinder,
    exitFocus: exitFocus,
    setFocus: setFocus,
    syncNavLabels: syncNavLabels,
    isWizardDone: isWizardDone,
    isReturningVisitor: isReturningVisitor,
  };
})(window);
