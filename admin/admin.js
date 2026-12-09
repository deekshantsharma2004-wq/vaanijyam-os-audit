'use strict';
/* Vaanijyam Admin OS. All business logic lives in core.js (window.AdminCore). */
(function () {
  var LS_KEY = 'vaanijyam_admin_os_v4';
  var TOKEN_KEY = 'vaanijyam_admin_token';
  var USER_KEY = 'vaanijyam_admin_user';
  var OLD_SIGNIN_KEY = 'vaanijyam_admin_os_signed_in';
  var API_BASE = 'https://vaanijyam-api.vaanijyam.workers.dev';
  var Core = window.AdminCore || null;

  var state = null;
  var stateVersion = 0;
  var catalogue = [];
  var authToken = null;
  var currentUser = null;
  var PAGE_SIZE = 25;
  var stateNotice = null;
  var ui = {
    module: 'action',
    orderFilter: 'all',
    expandedOrder: null,
    invSearch: '', invLowOnly: false, invConfirmOnly: false, expandedInv: null, invPage: 1,
    prodSearch: '', prodPage: 1,
    returnFilter: 'all',
    selectedCustomer: null,
    selectedChat: null, inboxShowPane: false,
    intelDays: 28, leadFilter: 'all', postFilter: 'all',
    segmentFilter: 'all', issueFilter: 'open', campaignSegment: 'repeat',
    shipTab: 'to-pack', previewRole: null, signedInName: '',
    auditArea: 'all', auditActor: 'all', auditQ: '', auditPage: 1,
    inboxFilter: 'all', taskFilter: 'all', purchaseFilter: 'all', reviewFilter: 'all', highlightId: null, highlightSelector: null, listPage: {},
    importPreview: null, importState: null, acShowAll: false, openCreateOrder: false,
    opsPrintMode: null, opsPrintIds: []
  };

  /* [key, label, group, iconId] */
  var MODULES = [
    ['action', 'Action Centre', 'Today', 'i-action'],
    ['copilot', 'AI Copilot', 'Today', 'i-copilot'],
    ['tasks', 'Tasks', 'Today', 'i-tasks'],
    ['orders', 'Orders', 'Sell', 'i-orders'],
    ['shipping', 'Shipping', 'Sell', 'i-shipping'],
    ['returns', 'Returns & Exchange', 'Sell', 'i-returns'],
    ['leads', 'Leads', 'Sell', 'i-leads'],
    ['inbox', 'Inbox', 'Sell', 'i-inbox'],
    ['support', 'Support', 'Sell', 'i-support'],
    ['customers', 'Customers', 'Customers', 'i-customers'],
    ['reviews', 'Reviews & Feedback', 'Customers', 'i-reviews'],
    ['outreach', 'Outreach', 'Customers', 'i-outreach'],
    ['intelligence', 'Intelligence', 'Grow', 'i-intelligence'],
    ['socials', 'Socials', 'Grow', 'i-socials'],
    ['sitecontent', 'Site Content', 'Grow', 'i-content'],
    ['automations', 'Automations', 'Grow', 'i-automations'],
    ['inventory', 'Inventory', 'Stock & Catalogue', 'i-inventory'],
    ['products', 'Products', 'Stock & Catalogue', 'i-products'],
    ['purchases', 'Purchases', 'Stock & Catalogue', 'i-purchases'],
    ['finance', 'Finance', 'Money', 'i-finance'],
    ['integrations', 'Integrations', 'System', 'i-integrations'],
    ['staff', 'Staff & Roles', 'System', 'i-staff'],
    ['auditlog', 'Audit Log', 'System', 'i-audit'],
    ['backup', 'Data & Backup', 'System', 'i-backup'],
    ['health', 'Site Health', 'System', 'i-health'],
    ['settings', 'Settings', 'System', 'i-settings']
  ];
  function moduleLabel(key) {
    if (key === 'notifications') return 'Notification Centre';
    var m = MODULES.filter(function (x) { return x[0] === key; })[0];
    return m ? m[1] : key;
  }

  /* ---------- helpers ---------- */
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function money(v) {
    var n = Number(v);
    if (!isFinite(n)) return '₹—';
    return '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function label(v) {
    return String(v == null ? '—' : v).replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, function (c) { return c.toUpperCase(); })
      .replace(/\bCod\b/g, 'COD').replace(/\bWhatsapp\b/g, 'WhatsApp');
  }
  function norm(v) { return String(v == null ? '' : v).toLowerCase().replace(/[\s-]+/g, '_'); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(v) {
    if (!v) return '—';
    var str = String(v);
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.slice(0, 10));
    if (m && str.length === 10) {
      // Date-only: render as a date, no fake time, no timezone day-shift.
      return Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1];
    }
    var d = new Date(v);
    if (isNaN(d.getTime())) return esc(v);
    return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function shortDate(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').slice(0, 10));
    return m ? Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] : String(v || '');
  }
  function compactMoney(v) {
    try {
      return '₹' + new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
    } catch (e) { return money(v); }
  }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function $(id) { return document.getElementById(id); }
  function customerById(id) { return arr(state && state.customers).filter(function (c) { return c.id === id; })[0] || null; }
  function productById(id) { return arr(state && state.products).filter(function (p) { return p.id === id; })[0] || null; }
  function orderById(id) { return arr(state && state.orders).filter(function (o) { return o.id === id; })[0] || null; }
  function productSizes(p) {
    return arr(p && p.sizes).map(function (s) { return (s && typeof s === 'object') ? String(s.size) : String(s); })
      .concat(arr(p && p.sizesAvailable).map(String))
      .filter(function (s, i, a) { return s && a.indexOf(s) === i; });
  }
  function productImage(p) {
    var img = (p && (p.image || (arr(p.images)[0]))) || null;
    return img ? '../' + String(img).replace(/^\.?\//, '') : null;
  }
  function isVisible(p) { return p && p.visible !== false && p.hidden !== true && norm(p.visibility) !== 'hidden'; }
  /* Display name only — catalogue data keeps its raw category value. */
  function displayCategory(cat) {
    return cat === 'Tyohaar-Festive wear' ? 'Tyohaar \u2014 Festive Wear' : (cat || '\u2014');
  }
  /* Computed catalogue/listing counts (D4): listed = visible with a photo,
     which is what the storefront shows; the rest await photos. */
  function catalogueCounts(products) {
    var visible = products.filter(isVisible);
    var listed = visible.filter(function (p) { return !!productImage(p); }).length;
    return { catalogue: products.length, visible: visible.length, listed: listed,
      awaitingPhotos: visible.length - listed, hidden: products.length - visible.length };
  }
  function stockOf(p) {
    var s = {};
    try { s = (Core && Core.productStock(state, p.id)) || {}; } catch (e) { s = {}; }
    return {
      available: num(s.available != null ? s.available : s.avail),
      reserved: num(s.reserved),
      quarantine: num(s.quarantine != null ? s.quarantine : s.quarantined),
      onHand: num(s.onHand != null ? s.onHand : (s.on_hand != null ? s.on_hand : s.total))
    };
  }
  function sizeBalances(p, size) {
    var s = {};
    try { s = (Core && Core.balances(state, p.id, size)) || {}; } catch (e) { s = {}; }
    return {
      available: num(s.available != null ? s.available : s.avail),
      reserved: num(s.reserved),
      quarantine: num(s.quarantine != null ? s.quarantine : s.quarantined),
      onHand: num(s.onHand != null ? s.onHand : (s.on_hand != null ? s.on_hand : s.total))
    };
  }
  function stockFlaggedIds() {
    var map = {};
    try {
      (Core.stockAnomalies(state) || []).forEach(function (a) { map[a.productId] = a; });
    } catch (e) { /* no flags */ }
    return map;
  }
  function badge(text, kind) { return '<span class="badge' + (kind ? ' badge-' + kind : '') + '">' + esc(text) + '</span>'; }
  /* Sample (demo) honesty: seeded records carry demo:true in core; real
     records (live website orders/leads/events, real catalogue) do not.
     Every list/detail row for a demo record shows this badge so sample
     and real records are never indistinguishable. */
  function demoBadge(record) {
    return (record && record.demo)
      ? ' <span class="badge badge-sample" title="Sample record \u2014 not a real record. Remove sample data (owner) removes samples and preserves real records.">Sample</span>'
      : '';
  }
  var SAMPLE_COLLECTIONS = ['orders', 'customers', 'chats', 'payments', 'returns',
    'credits', 'expenses', 'tasks', 'audit', 'events', 'leads', 'contentPosts',
    'customerNotes', 'automations', 'automationRuns', 'reviews', 'feedback',
    'campaigns', 'issues', 'messageTemplates', 'flows', 'waitlist', 'staff',
    'shipments', 'sitePages', 'siteBanners', 'vendors', 'purchaseOrders', 'backupLog', 'dayCloses'];
  function hasDemoRecords(keys) {
    if (!state) return false;
    if ((keys || SAMPLE_COLLECTIONS)
      .some(function (k) { return arr(state[k]).some(function (r) { return r && r.demo; }); })) return true;
    if (keys) return false;
    /* Legacy seeded sample vendors/POs may lack the sample flag (core
       purge identifies them by seed id + sample markers). */
    var legacyVendor = arr(state.vendors).some(function (v) {
      return ['VENDOR-101', 'VENDOR-102', 'VENDOR-103'].indexOf(v.id) !== -1 &&
        /^Sample Vendor [ABC] \(demo\)$/.test(String(v.name || ''));
    });
    return legacyVendor || arr(state.purchaseOrders).some(function (po) {
      return ['PO-101', 'PO-102', 'PO-103', 'PO-104'].indexOf(po.id) !== -1 &&
        Array.isArray(po.lines) && po.lines.length &&
        po.lines.every(function (l) { return l && l.sampleCost === true; });
    });
  }
  /* Aggregate labelling: core totals are NOT recomputed (reconciliation
     stays intact); when samples are present the headline says so. */
  function sampleMixNote(keys) {
    return hasDemoRecords(keys)
      ? ' Includes sample records.'
      : '';
  }
  function statusBadge(status) {
    var s = norm(status);
    var kind = '';
    if (/delivered|collected|paid|approved|completed|done|visible|active|resolved|converted|published|scheduled|logged|qualified/.test(s)) kind = 'ok';
    else if (/cancel|reject|failed|exception|overdue|hidden|unpaid/.test(s)) kind = 'bad';
    else if (/pending|new|requested|inspect|unverified|due|received|review|waiting|follow/.test(s)) kind = 'warn';
    return badge(label(status), kind);
  }
  function emptyBox(msg) { return '<div class="empty">' + esc(msg) + '</div>'; }

  var toastTimer = null;
  function toast(msg, isError) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 4200);
  }

  /* ---------- API + persistence ----------
     The server is the source of truth. localStorage is only a cache of the
     last server state; the auth token lives in sessionStorage. */
  function api(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json' };
    if (opts.auth && authToken) headers.Authorization = 'Bearer ' + authToken;
    return fetch(API_BASE + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.text().then(function (t) {
        var data = null;
        try { data = t ? JSON.parse(t) : null; } catch (e) { data = null; }
        return { status: r.status, data: data };
      });
    });
  }
  function serverError(res, fallback) {
    return (res && res.data && typeof res.data.error === 'string' && res.data.error)
      ? res.data.error : fallback;
  }
  function storeSession(token, user) {
    authToken = token;
    currentUser = user;
    try {
      sessionStorage.setItem(TOKEN_KEY, token);
      sessionStorage.setItem(USER_KEY, JSON.stringify(user));
      sessionStorage.removeItem(OLD_SIGNIN_KEY);
    } catch (e) { /* storage blocked: session lasts for this page only */ }
  }
  function clearSession() {
    authToken = null;
    currentUser = null;
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(USER_KEY);
      sessionStorage.removeItem(OLD_SIGNIN_KEY);
      localStorage.removeItem(LS_KEY);
    } catch (e) { /* ignore */ }
  }
  function cacheState() {
    // Workspace state contains customer PII and finance data: it is kept
    // in memory only, never cached in localStorage.
    try { localStorage.removeItem(LS_KEY); } catch (e) { /* ignore */ }
  }
  function validState(s) {
    return !!(Core && Core.validateState && Core.validateState(s).ok);
  }
  function setSyncStatus(text) {
    var a = $('sync-status'); if (a) a.textContent = text;
    var b = $('sync-status-side'); if (b) b.textContent = text;
  }

  var syncTimer = null;
  var syncInFlight = false;
  var syncDirty = false;
  var syncGen = 0;
  var offlineToastShown = false;
  var syncRetryMs = 5000;

  function save() {
    cacheState();
    if (!authToken || !state) return;
    syncDirty = true;
    syncGen += 1;
    setSyncStatus('Saving…');
    clearTimeout(syncTimer);
    syncTimer = setTimeout(pushState, 700);
  }
  function pushState() {
    if (syncInFlight || !syncDirty || !authToken || !state) return;
    syncInFlight = true;
    var gen = syncGen;
    setSyncStatus('Saving…');
    api('/api/admin/state', { method: 'PUT', auth: true, body: { state: state, version: stateVersion } })
      .then(function (res) {
        syncInFlight = false;
        if (res.status === 401) { handleUnauthorized(); return; }
        if (res.status >= 200 && res.status < 300 && res.data && res.data.ok) {
          stateVersion = num(res.data.version);
          offlineToastShown = false; syncRetryMs = 5000;
          if (syncGen === gen) {
            if (res.data.restampedAudit && res.data.restampedAudit.length) {
              var n = res.data.restampedAudit.length;
              state.audit.splice(state.audit.length - n, n);
              res.data.restampedAudit.forEach(function (e) { state.audit.push(e); });
            }
            if (res.data.serverAudit) state.audit.push(res.data.serverAudit);
            syncDirty = false; setSyncStatus('Saved');
          }
          else pushState();
          return;
        }
        if (res.status === 409) {
          syncDirty = false;
          if (window.confirm('Workspace was updated elsewhere. Download a copy of your unsaved local version before refreshing?')) {
            var blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
            var url = URL.createObjectURL(blob); var a = document.createElement('a');
            a.href = url; a.download = 'vaanijyam-unsaved-local-copy.json';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
          }
          toast('Workspace was updated elsewhere — refreshed.', true);
          reloadState();
          return;
        }
        /* Role guard or other server rejection: surface it, then resync so
           this device does not keep retrying a change the server refused. */
        syncDirty = false;
        toast(serverError(res, 'The server refused that change for your role.'), true);
        reloadState();
      })
      .catch(function () {
        syncInFlight = false;
        setSyncStatus('Offline — changes on this device');
        if (!offlineToastShown) {
          offlineToastShown = true;
          toast('Could not save to server — changes kept on this device and will retry automatically.', true);
        }
        clearTimeout(syncTimer);
        syncTimer = setTimeout(pushState, syncRetryMs);
        syncRetryMs = Math.min(60000, syncRetryMs * 2);
      });
  }
  /* Replace local state with the server copy (after conflict / rejection /
     reset). Never seeds silently: invalid server data is an honest error. */
  function reloadState() {
    return api('/api/admin/state', { auth: true }).then(function (res) {
      if (res.status === 401) { handleUnauthorized(); return false; }
      if (!(res.data && res.data.ok) || !validState(res.data.state)) {
        toast('Workspace data from the server could not be validated, so it has not been loaded.', true);
        setSyncStatus('Offline — changes on this device');
        return false;
      }
      state = res.data.state;
      stateVersion = num(res.data.version);
      syncDirty = false;
      if (currentUser && Core.setActor) Core.setActor(state, currentUser.name);
      cacheState();
      setSyncStatus('Saved');
      render();
      return true;
    }).catch(function () {
      toast('Could not reach the server to refresh the workspace.', true);
      setSyncStatus('Offline — changes on this device');
      return false;
    });
  }

  /* ---------- auth gate ---------- */
  var CONN_ERROR = 'Could not connect to the server. Check your internet connection and try again.';
  function setAuthMessage(msg) {
    var el = $('auth-message');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }
  /* mode: loading | setup | login | error */
  function showAuth(mode, message) {
    $('app').hidden = true;
    $('signin').hidden = false;
    $('setup-form').hidden = mode !== 'setup';
    $('login-form').hidden = mode !== 'login';
    $('auth-retry').hidden = mode !== 'error';
    $('auth-signout').hidden = !(mode === 'error' && authToken);
    setAuthMessage(message || (mode === 'loading' ? 'Checking sign-in…' : ''));
  }
  function handleUnauthorized() {
    clearTimeout(syncTimer);
    syncDirty = false;
    state = null;
    clearSession();
    showAuth('login', 'Your session has expired. Please sign in again.');
  }
  function checkAuthStatus(message) {
    api('/api/auth/status').then(function (res) {
      if (res.data && res.data.ok) {
        showAuth(res.data.setupRequired ? 'setup' : 'login', message || '');
      } else {
        showAuth('error', serverError(res, CONN_ERROR));
      }
    }).catch(function () { showAuth('error', CONN_ERROR); });
  }
  function initAuth() {
    showAuth('loading');
    var token = null;
    try {
      sessionStorage.removeItem(OLD_SIGNIN_KEY);
      token = sessionStorage.getItem(TOKEN_KEY);
    } catch (e) { token = null; }
    if (!token) { checkAuthStatus(); return; }
    authToken = token;
    api('/api/auth/me', { auth: true }).then(function (res) {
      if (res.data && res.data.ok && res.data.user) {
        storeSession(token, res.data.user);
        enterWorkspace();
      } else if (res.status === 401) {
        clearSession();
        checkAuthStatus('Your session has expired. Please sign in again.');
      } else {
        showAuth('error', serverError(res, CONN_ERROR));
      }
    }).catch(function () { showAuth('error', CONN_ERROR); });
  }
  function enterWorkspace() {
    showAuth('loading', 'Loading workspace…');
    api('/api/admin/state', { auth: true }).then(function (res) {
      if (res.status === 401) { handleUnauthorized(); return; }
      if (!(res.data && res.data.ok)) {
        showAuth('error', serverError(res, 'The workspace could not be loaded from the server.'));
        return;
      }
      if (!validState(res.data.state)) {
        showAuth('error', 'Saved workspace data was invalid on the server, so it has not been loaded. Nothing was changed. Please contact the owner.');
        return;
      }
      state = res.data.state;
      stateVersion = num(res.data.version);
      syncDirty = false;
      offlineToastShown = false;
      if (currentUser && Core.setActor) Core.setActor(state, currentUser.name);
      ui.signedInName = currentUser ? currentUser.name : '';
      if (!catalogue.length && arr(state.products).length) catalogue = state.products;
      cacheState();
      showApp(currentUser);
      setSyncStatus('Saved');
    }).catch(function () { showAuth('error', CONN_ERROR); });
  }
  function authSubmit(path, body, fallbackError, btn) {
    if (btn) btn.disabled = true;
    setAuthMessage('');
    api(path, { method: 'POST', body: body }).then(function (res) {
      if (btn) btn.disabled = false;
      if (res.data && res.data.ok && res.data.token && res.data.user) {
        storeSession(res.data.token, res.data.user);
        enterWorkspace();
      } else {
        setAuthMessage(serverError(res, fallbackError));
      }
    }).catch(function () {
      if (btn) btn.disabled = false;
      setAuthMessage(CONN_ERROR);
    });
  }

  /* Run a core mutator, persist + toast + re-render. Returns true on success. */
  function isReadOnly() {
    return !!ui.previewRole || !!(currentUser && currentUser.role === 'viewer');
  }
  function mutate(result, successMsg) {
    if (result && result.ok) {
      save();
      toast((successMsg || 'Saved.') + ' Syncing to server…');
      render();
      return true;
    }
    toast((result && result.error) ? String(result.error) : 'That action could not be completed.', true);
    return false;
  }
  function callCore(fn, successMsg) {
    if (isReadOnly()) {
      toast(ui.previewRole ? 'Preview is read-only. Exit preview to make changes.' : 'Viewer accounts are read-only.', true);
      return false;
    }
    if (!Core) { toast('Admin OS could not start. Please reload the page.', true); return false; }
    var result;
    try { result = fn(); } catch (e) { toast('Action failed: ' + (e && e.message ? e.message : e), true); return false; }
    return mutate(result, successMsg);
  }

  /* ---------- navigation / shell ---------- */
  function counts() {
    try { return Core.actionCounts(state); } catch (e) { return null; }
  }
  function navCount(key, c) {
    if (!c) return 0;
    var map = { orders: num(c.newOrders) + num(c.toPack), returns: c.returnsPending,
      inbox: c.unreadChats, inventory: c.lowStock, action: c.pendingApprovals,
      finance: c.paymentExceptions, tasks: c.openTasks, leads: c.leadsNeedingAction,
      support: c.issuesOpen, reviews: c.reviewsToModerate, shipping: c.shippingAction,
      sitecontent: c.siteContentIssues, purchases: c.purchaseAction,
      backup: c.exportOverdue, socials: c.contentGap };
    return num(map[key]);
  }
  function visibleModules() {
    if (!Core.modulesForRole) return MODULES;
    var real = currentUser ? Core.modulesForRole(currentUser.role) : MODULES.map(function (m) { return m[0]; });
    var allowed = real;
    if (ui.previewRole) {
      var prev = Core.modulesForRole(ui.previewRole);
      allowed = real.filter(function (k) { return prev.indexOf(k) !== -1; });
    }
    return MODULES.filter(function (m) { return allowed.indexOf(m[0]) !== -1; });
  }
  function canViewModule(key) {
    // Notification Centre is a topbar view (not a sidebar module);
    // core filters its items to the signed-in role's modules.
    if (key === 'notifications') return !!currentUser;
    return visibleModules().some(function (m) { return m[0] === key; });
  }
  function capCount(n) { return n > 99 ? '99+' : String(n); }
  function renderNav() {
    var c = counts();
    var html = '', lastGroup = null;
    visibleModules().forEach(function (m) {
      if (m[2] !== lastGroup) {
        html += '<p class="nav-group" aria-hidden="true">' + esc(m[2]) + '</p>';
        lastGroup = m[2];
      }
      var n = navCount(m[0], c);
      var alert = c && ((m[0] === 'finance' && c.paymentExceptions > 0) ||
        (m[0] === 'returns' && c.overdueReturns > 0) ||
        (m[0] === 'support' && c.issuesBreached > 0) ||
        (m[0] === 'shipping' && c.shippingNdr > 0));
      var aria = m[1] + (n > 0 ? ', ' + n + ' needing attention' : '');
      var navTitle = m[1];
      if (m[0] === 'action' && n > 0) {
        aria = m[1] + ', ' + n + ' pending approvals (returns awaiting inspection plus payment exceptions)';
        navTitle = aria;
      }
      html += '<button type="button" data-nav="' + m[0] + '" aria-label="' + esc(aria) + '" title="' + esc(navTitle) + '"' +
        (ui.module === m[0] ? ' class="active" aria-current="page"' : '') + '>' +
        '<svg class="icon" aria-hidden="true"><use href="#' + m[3] + '"/></svg>' +
        '<span class="nav-label">' + esc(m[1]) + '</span>' +
        (m[0] === 'integrations'
          ? '<span class="count" title="4 of 15 connections live (catalogue, website orders, website leads, website events); external providers not connected">4/15</span>'
          : (n > 0 ? '<span class="count' + (alert ? ' alert' : '') + '">' + capCount(n) + '</span>' : '')) + '</button>';
    });
    $('nav').innerHTML = html;
  }
  function go(module, apply) {
    if (!canViewModule(module)) module = 'action';
    ui.module = module;
    if (apply) apply();
    $('search-results').hidden = true;
    var gs = $('global-search'); if (gs) gs.value = '';
    var ds = $('drawer-search'); if (ds) ds.value = '';
    var dr = $('drawer-search-results'); if (dr) dr.hidden = true;
    closeDrawer(false);
    var topbar = document.querySelector('.topbar');
    if (topbar) topbar.classList.remove('search-open');
    var st = $('search-toggle'); if (st) st.setAttribute('aria-expanded', 'false');
    render();
    $('view').focus({ preventScroll: true });
    window.scrollTo(0, 0);
    if (ui.highlightId || ui.highlightSelector) {
      var hid = ui.highlightId; ui.highlightId = null;
      var hsel = ui.highlightSelector; ui.highlightSelector = null;
      setTimeout(function () {
        var el = hsel ? document.querySelector(hsel) : null;
        if (!el && hid) {
          el = document.querySelector('#view [data-row-id="' + hid + '"]');
        }
        if (!el && hid) {
          var rows = document.querySelectorAll('#view .row-card, #view tr, #view article');
          for (var i = 0; i < rows.length; i++) {
            if (rows[i].textContent.indexOf(hid) !== -1) { el = rows[i]; break; }
          }
        }
        if (el) {
          el.classList.add('highlight-row');
          el.scrollIntoView({ block: 'start' });
        }
      }, 30);
    }
  }
  function pageHead(title, sub) {
    return '<div class="page-head"><h2>' + esc(title) + '</h2>' +
      (sub ? '<p>' + esc(sub) + '</p>' : '') + '</div>';
  }
  function pagerHtml(kind, page, totalItems, size) {
    size = size || PAGE_SIZE;
    var pages = Math.max(1, Math.ceil(totalItems / size));
    var from = totalItems === 0 ? 0 : (page - 1) * size + 1;
    var to = Math.min(totalItems, page * size);
    return '<div class="pager"><span class="pager-info">Showing ' + from + '–' + to + ' of ' + totalItems + '</span>' +
      '<span><button type="button" class="btn btn-ghost btn-sm" data-pager="' + kind + '" data-page="' + (page - 1) + '"' +
      (page <= 1 ? ' disabled' : '') + '>Previous</button> ' +
      '<span class="pager-info">Page ' + page + ' of ' + pages + '</span> ' +
      '<button type="button" class="btn btn-ghost btn-sm" data-pager="' + kind + '" data-page="' + (page + 1) + '"' +
      (page >= pages ? ' disabled' : '') + '>Next</button></span></div>';
  }
  function pageSlice(list, page, size) {
    size = size || PAGE_SIZE;
    var pages = Math.max(1, Math.ceil(list.length / size));
    var p = Math.min(Math.max(1, page), pages);
    return { page: p, items: list.slice((p - 1) * size, p * size) };
  }
  function render() {
    if (!state) return;
    if (!canViewModule(ui.module)) ui.module = 'action';
    renderNav();
    var views = {
      action: viewAction, copilot: viewCopilot, orders: viewOrders, inventory: viewInventory, finance: viewFinance,
      returns: viewReturns, customers: viewCustomers, inbox: viewInbox, products: viewProducts,
      tasks: viewTasks, integrations: viewIntegrations, health: viewHealth, settings: viewSettings,
      intelligence: viewIntelligence, leads: viewLeads, socials: viewSocials,
      automations: viewAutomations, reviews: viewReviews, outreach: viewOutreach,
      support: viewSupport, shipping: viewShipping, sitecontent: viewSiteContent,
      purchases: viewPurchases, staff: viewStaff, auditlog: viewAuditLog, backup: viewBackup,
      notifications: viewNotifications
    };
    $('topbar-title').textContent = moduleLabel(ui.module);
    Array.prototype.forEach.call(document.querySelectorAll('[data-quick]'), function (b) {
      var on = b.getAttribute('data-quick') === ui.module;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    var qdot = $('quick-inbox-dot');
    if (qdot) { var cc = counts(); qdot.hidden = !(cc && cc.unreadChats > 0); }
    var bellCount = $('bell-count');
    if (bellCount && Core.notificationCentre) {
      try {
        var ncUnread = Core.notificationCentre(state,
          { roleKey: currentRole(), userName: currentName() }).unreadCount;
        bellCount.textContent = capCount(ncUnread);
        bellCount.hidden = !ncUnread;
      } catch (e) { bellCount.hidden = true; }
    }
    var chip = $('workspace-chip');
    if (chip) chip.textContent = hasDemoRecords()
      ? 'Live workspace · sample records flagged' : 'Live workspace';
    var notice = $('state-notice');
    if (stateNotice) { notice.textContent = stateNotice; notice.hidden = false; }
    else notice.hidden = true;
    try {
      var previewBanner = ui.previewRole
        ? '<div class="note mb preview-banner"><strong>Previewing as ' + esc(label(ui.previewRole)) +
          ' (read-only preview).</strong> Sidebar and search show only this role\u2019s modules and changes are disabled. ' +
          'Your real login role is enforced by the server; this preview only changes what is shown. ' +
          '<button type="button" class="btn btn-ghost btn-sm" data-preview-role="">Exit preview</button></div>'
        : '';
      $('view').innerHTML = previewBanner + festivalBannerHtml() + (views[ui.module] || viewAction)();
    } catch (e) {
      $('view').innerHTML = pageHead(moduleLabel(ui.module)) +
        '<div class="empty" role="alert">This view could not be loaded from the records. Counts are hidden rather than shown as zero. Please reload the page.</div>';
    }
    bindView();
  }


  /* ---------- charts (inline SVG, computed in core) ---------- */
  function chartCard(title, caption, svg, ariaLabel, tableHead, tableRows, legend) {
    return '<div class="card chart-card"><h3>' + esc(title) + '</h3>' +
      '<div role="img" aria-label="' + esc(ariaLabel) + '">' + svg + '</div>' +
      (legend || '') +
      '<p class="chart-caption">' + esc(caption) + '</p>' +
      '<details class="data-table"><summary>Data table</summary><div class="table-wrap"><table><thead><tr>' +
      tableHead.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + tableRows.join('') + '</tbody></table></div></details></div>';
  }
  /* Vertical bars; series: [{label, value, title}] or stacked [{label, parts:[{value,color,title}]}] */
  function svgBars(series, opts) {
    opts = opts || {};
    var W = 560, H = 220, padL = 52, padB = 28, padT = 12;
    var max = 0;
    series.forEach(function (d) {
      var total = d.parts ? d.parts.reduce(function (n, x) { return n + x.value; }, 0) : d.value;
      if (total > max) max = total;
    });
    if (max <= 0) max = 1;
    var plotW = W - padL - 10, plotH = H - padB - padT;
    var slot = plotW / Math.max(1, series.length);
    var barW = Math.min(30, slot * 0.62);
    var out = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">';
    for (var g = 0; g <= 3; g++) {
      var gy = padT + plotH - (plotH * g / 3);
      out += '<line x1="' + padL + '" y1="' + gy + '" x2="' + (W - 10) + '" y2="' + gy + '" stroke="#E4D8C3" stroke-width="1"/>' +
        '<text x="' + (padL - 6) + '" y="' + (gy + 4) + '" text-anchor="end" font-size="11" fill="#6E5F58">' +
        esc(opts.moneyAxis ? compactMoney(max * g / 3) : String(Math.round(max * g / 3))) + '</text>';
    }
    series.forEach(function (d, i) {
      var x = padL + slot * i + (slot - barW) / 2;
      var parts = d.parts || [{ value: d.value, color: d.color || '#5C1A24', title: d.title }];
      var yCursor = padT + plotH;
      parts.forEach(function (part) {
        if (part.value <= 0) return;
        var h = Math.max(2, plotH * part.value / max);
        yCursor -= h;
        out += '<rect x="' + x.toFixed(1) + '" y="' + yCursor.toFixed(1) + '" width="' + barW.toFixed(1) +
          '" height="' + h.toFixed(1) + '" rx="3" fill="' + part.color + '"><title>' + esc(part.title || '') + '</title></rect>';
      });
      if (i % (opts.labelEvery || 1) === 0 || i === series.length - 1) {
        out += '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="10.5" fill="#6E5F58">' + esc(d.label) + '</text>';
      }
    });
    return out + '</svg>';
  }
  /* Horizontal bars as responsive HTML; rows: [{label, value, display, color, title}] */
  function svgHBars(rows) {
    var max = rows.reduce(function (n, r) { return Math.max(n, r.value); }, 0) || 1;
    return '<div class="hbars" aria-hidden="true">' + rows.map(function (r) {
      var pct = r.value > 0 ? Math.max(1.5, 100 * r.value / max) : 0;
      return '<div class="hbar" title="' + esc(r.title || (r.label + ': ' + r.display)) + '">' +
        '<span class="hbar-label">' + esc(r.label) + '</span>' +
        '<span class="hbar-track"><span class="hbar-fill" style="display:block;width:' + pct.toFixed(1) +
        '%;background:' + (r.color || '#5C1A24') + '"></span></span>' +
        '<span class="hbar-value">' + esc(r.display) + '</span></div>';
    }).join('') + '</div>';
  }
  function pipelineChart() {
    var rows = Core.orderStatusCounts(state);
    var colors = { new: '#856017', confirmed: '#7A2434', packed: '#5C1A24', shipped: '#42121A', delivered: '#1E6B3A', cancelled: '#9B2226' };
    var total = rows.reduce(function (n, r) { return n + r.count; }, 0);
    if (!total) return '<div class="card chart-card"><h3>Order pipeline</h3>' + emptyBox('No orders yet.') + '</div>';
    var hrows = rows.map(function (r) {
      return { label: label(r.status), value: r.count, display: String(r.count), color: colors[r.status],
        title: label(r.status) + ': ' + r.count + ' orders' };
    });
    return chartCard('Order pipeline', 'Orders by lifecycle stage.',
      svgHBars(hrows),
      'Order pipeline: ' + rows.map(function (r) { return label(r.status) + ' ' + r.count; }).join(', ') + '.',
      ['Stage', 'Orders'],
      rows.map(function (r) { return '<tr><td>' + esc(label(r.status)) + '</td><td class="num">' + r.count + '</td></tr>'; }));
  }
  function salesChart() {
    var series = Core.salesSeries(state, 14);
    var total = series.reduce(function (n, d) { return n + d.value; }, 0);
    var orders = series.reduce(function (n, d) { return n + d.orders; }, 0);
    if (!total) return '<div class="card chart-card"><h3>Sales — last 14 days</h3>' + emptyBox('No sales recorded in the last 14 days yet.') + '</div>';
    var best = series.slice().sort(function (a, b) { return b.value - a.value; })[0];
    return chartCard('Sales — last 14 days',
      'Order value by order date, cancelled orders excluded.',
      svgBars(series.map(function (d) {
        return { label: shortDate(d.date), value: d.value,
          title: fmtDate(d.date) + ': ' + money(d.value) + ' across ' + d.orders + ' orders' };
      }), { moneyAxis: true, labelEvery: 2 }),
      'Sales last 14 days: total ' + money(total) + ' across ' + orders + ' orders, highest ' +
        money(best.value) + ' on ' + fmtDate(best.date) + '.',
      ['Date', 'Order value', 'Orders'],
      series.map(function (d) {
        return '<tr><td>' + fmtDate(d.date) + '</td><td class="num">' + money(d.value) + '</td><td class="num">' + d.orders + '</td></tr>';
      }));
  }

  /* ---------- Action Centre (founder reference design, compact) ----------
     Every number below is computed from records at render time.
     Delta chips show records that arrived today (record date == today).
     No health score is shown: only computed 7-day figures. */
  function auditText(e) {
    if (typeof e === 'string') return e;
    if (!e || typeof e !== 'object') return '';
    var text = e.detail || e.event || e.message || e.description || label(e.action || e.type || 'Activity');
    return e.ref ? text + ' (' + e.ref + ')' : text;
  }
  function auditAt(e) { return (e && typeof e === 'object') ? (e.at || e.time || e.date || e.createdAt) : null; }
  function iconChip(icon, tint) {
    return '<span class="icon-chip tint-' + tint + '" aria-hidden="true"><svg class="icon"><use href="#' + icon + '"/></svg></span>';
  }
  function chev() { return '<svg class="icon chev-r" aria-hidden="true"><use href="#i-chev-r"/></svg>'; }
  function todayStr() { return String(state.today || new Date().toISOString().slice(0, 10)).slice(0, 10); }
  function ageDays(dateStr) {
    var a = Date.parse(String(dateStr || '').slice(0, 10) + 'T00:00:00Z');
    var b = Date.parse(todayStr() + 'T00:00:00Z');
    return isNaN(a) || isNaN(b) ? null : Math.round((b - a) / 86400000);
  }
  function itemCount(o) {
    return arr(o.items).reduce(function (n, it) { return n + num(it.qty || 1); }, 0);
  }
  function priorityForAge(age) { return age !== null && age >= 2 ? ['High', 0] : age === 1 ? ['Medium', 1] : ['Low', 2]; }
  /* The exact task queue behind the banner + stat cards: one row per
     task (an order can carry two, e.g. payment review + blocked
     confirm), so banner total == sum of the four stat cards. */
  function pendingItems() {
    var items = [];
    var exceptions = [];
    try { exceptions = Core.paymentExceptionOrders(state); } catch (e) { exceptions = []; }
    exceptions.forEach(function (o) {
      var why = o.paymentStatus === 'failed' ? 'Payment failed'
        : o.paymentMethod === 'COD' ? 'COD not collected' : 'Payment pending';
      items.push({ kind: 'payment', id: o.id, record: o, icon: 'i-card', tint: 'purple',
        type: 'Payment issue', detail: why + ' · ' + label(o.paymentMethod),
        amount: num(o.total), date: o.createdAt, priority: 'High', pr: 0,
        actionLabel: 'Review', nav: 'finance', filter: 'exceptions' });
    });
    arr(state.returns).filter(function (r) { return r.status === 'pending_inspection'; })
      .forEach(function (r) {
        var age = ageDays(r.requestedAt);
        items.push({ kind: 'return', id: r.id, record: r, icon: 'i-returns', tint: 'green',
          type: 'Return (inspect)', detail: 'Order ' + r.orderId + (age !== null && age > 2 ? ' · overdue' : ''),
          amount: num(r.creditAmount), date: r.requestedAt,
          priority: age !== null && age > 2 ? 'High' : 'Medium', pr: age !== null && age > 2 ? 0 : 1,
          actionLabel: 'Inspect', nav: 'returns', filter: 'pending' });
      });
    arr(state.orders).filter(function (o) { return o.status === 'new'; }).forEach(function (o) {
      var avail = {};
      try { avail = Core.orderActionAvailability(state, o) || {}; } catch (e) { avail = {}; }
      var p = priorityForAge(ageDays(o.createdAt));
      items.push({ kind: 'new', id: o.id, record: o, icon: 'i-cart', tint: 'rose',
        type: 'New order', detail: itemCount(o) + (itemCount(o) === 1 ? ' item' : ' items'),
        amount: num(o.total), date: o.createdAt, priority: p[0], pr: p[1],
        actionLabel: 'Confirm', orderAction: 'confirm',
        blocked: avail.confirm && !avail.confirm.allowed ? avail.confirm.reason : null });
    });
    arr(state.orders).filter(function (o) { return o.status === 'confirmed'; }).forEach(function (o) {
      var avail = {};
      try { avail = Core.orderActionAvailability(state, o) || {}; } catch (e) { avail = {}; }
      var p = priorityForAge(ageDays(o.createdAt));
      items.push({ kind: 'pack', id: o.id, record: o, icon: 'i-box', tint: 'amber',
        type: 'To pack', detail: itemCount(o) + (itemCount(o) === 1 ? ' item' : ' items'),
        amount: num(o.total), date: o.createdAt, priority: p[0], pr: p[1],
        actionLabel: 'Pack', orderAction: 'pack',
        blocked: avail.pack && !avail.pack.allowed ? avail.pack.reason : null });
    });
    var kindRank = { payment: 0, 'return': 1, 'new': 2, pack: 3 };
    items.sort(function (a, b) {
      return a.pr - b.pr || String(a.date).localeCompare(String(b.date)) ||
        kindRank[a.kind] - kindRank[b.kind] || String(a.id).localeCompare(String(b.id));
    });
    return items;
  }
  function pendingActionBtn(it, primary) {
    if (it.orderAction) {
      return '<span class="action-with-reason"><button type="button" class="btn btn-sm ac-act' +
        (primary ? ' btn-primary' : '') + '" data-order-action="' + it.orderAction +
        '" data-order-id="' + esc(it.id) + '"' +
        (it.blocked ? ' disabled title="' + esc(it.blocked) + '"' : '') + '>' + esc(it.actionLabel) + '</button>' +
        (it.blocked ? '<span class="blocked-reason">' + esc(it.blocked) + '</span>' : '') + '</span>';
    }
    return '<button type="button" class="btn btn-sm ac-act" data-pending-nav="' + it.nav +
      '" data-pending-filter="' + esc(it.filter || '') + '" data-pending-id="' + esc(it.id) + '">' +
      esc(it.actionLabel) + '</button>';
  }
  function viewAction() {
    var c = counts();
    if (!c) {
      return pageHead('Action Centre') +
        '<div class="empty" role="alert">Counts could not be loaded from the records, so none are shown. Please reload the page.</div>';
    }
    var today = todayStr();
    var items = pendingItems();
    var shownItems = ui.acShowAll ? items : items.slice(0, 5);
    var unreadChatsCount = arr(state.chats).filter(function (ch) { return num(ch.unread) > 0; }).length;
    function arrivedToday(list, field) {
      return list.filter(function (r) { return String(r[field] || '').slice(0, 10) === today; }).length;
    }
    var exceptions = [];
    try { exceptions = Core.paymentExceptionOrders(state); } catch (e) { exceptions = []; }
    function deltaChip(n) {
      return '<span class="delta-chip" title="Arrived today, from record dates">' +
        (n > 0 ? '↑ +' + n + ' today' : '→ 0 today') + '</span>';
    }
    function statCard(title, value, module, filter, icon, tint, delta) {
      return '<button type="button" class="card stat-card" data-action-card="' + module +
        '" data-action-filter="' + esc(filter || '') + '">' + iconChip(icon, tint) +
        '<span class="stat-main"><span class="stat-top"><span class="stat-name">' + esc(title) + '</span>' + chev() +
        '</span><span class="stat-bottom"><span class="stat-num">' + num(value) + '</span>' + deltaChip(delta) +
        '</span></span></button>';
    }
    /* Today + last 7 days, computed from order/customer record dates. */
    var todayOrders = arr(state.orders).filter(function (o) {
      return o.status !== 'cancelled' && String(o.createdAt || '').slice(0, 10) === today;
    });
    var todayOrderValue = todayOrders.reduce(function (n, o) { return n + num(o.total); }, 0);
    var todayCustomers = arr(state.customers).filter(function (cu) {
      return String(cu.joined || '').slice(0, 10) === today;
    }).length;
    var series14 = [];
    try { series14 = Core.salesSeries(state, 14); } catch (e) { series14 = []; }
    var last7 = series14.slice(-7), prev7 = series14.slice(0, 7);
    function sumSeries(list, key) { return list.reduce(function (n, d) { return n + num(d[key]); }, 0); }
    var rev7 = sumSeries(last7, 'value'), ord7 = sumSeries(last7, 'orders');
    var revPrev = sumSeries(prev7, 'value');
    var cutoff = new Date(Date.parse(today + 'T00:00:00Z') - 6 * 86400000).toISOString().slice(0, 10);
    var cust7 = arr(state.customers).filter(function (cu) {
      var j = String(cu.joined || '').slice(0, 10); return j >= cutoff && j <= today;
    }).length;
    function pctDelta(now, before) {
      if (!before) return '';
      var pct = Math.round(100 * (now - before) / before);
      return '<span class="delta-chip" title="Versus the previous 7 days">' +
        (pct >= 0 ? '↑ +' : '↓ ') + pct + '%</span>';
    }
    var sampleTag = hasDemoRecords(['orders', 'customers'])
      ? ' <span class="badge badge-sample" title="Totals include sample records">Sample</span>' : '';
    var maxDay = last7.reduce(function (n, d) { return Math.max(n, num(d.value)); }, 0) || 1;
    var trend = '<div class="trend" role="img" aria-label="Order value trend, last 7 days: ' +
      last7.map(function (d) { return fmtDate(d.date) + ' ' + money(d.value); }).join(', ') + '">' +
      last7.map(function (d) {
        var h = Math.max(4, Math.round(100 * num(d.value) / maxDay));
        return '<span class="trend-col" title="' + esc(fmtDate(d.date) + ': ' + money(d.value)) + '">' +
          '<span class="trend-bar" style="height:' + h + '%"></span>' +
          '<span class="trend-day">' + esc(shortDate(d.date).split(' ')[0]) + '</span></span>';
      }).join('') + '</div>';
    var audit = arr(state.audit).slice(-6).reverse();
    function watchRow(title, value, module, filter, hint) {
      return '<button type="button" class="watch-row" data-action-card="' + module +
        '" data-action-filter="' + esc(filter || '') + '" title="' + esc(hint) + '">' +
        '<span class="watch-name">' + esc(title) + '</span>' +
        '<span class="watch-count">' + num(value) + '</span>' + chev() + '</button>';
    }
    var quick = [
      ['confirm', 'Confirm Orders', 'i-cart'], ['pack', 'Pack Orders', 'i-box'],
      ['review', 'Review Payments', 'i-card'], ['inspect', 'Inspect Returns', 'i-returns'],
      ['create', 'Create Order', 'i-plus']
    ].map(function (q) {
      return '<button type="button" class="quick-tile" data-quick-action="' + q[0] + '">' +
        '<svg class="icon" aria-hidden="true"><use href="#' + q[2] + '"/></svg><span>' + esc(q[1]) + '</span></button>';
    }).join('');
    var phoneRows = shownItems.map(function (it, i) {
      return '<div class="pending-row">' + iconChip(it.icon, it.tint) +
        '<span class="pending-main"><span class="pending-id">' + esc(it.id) + demoBadge(it.record) + '</span>' +
        '<span class="pending-detail">' + esc(it.type) + ' · ' + money(it.amount) + ' · ' + esc(it.detail) + '</span></span>' +
        pendingActionBtn(it, i === 0 && !it.blocked) + '</div>';
    }).join('');
    var tableRows = shownItems.map(function (it) {
      return '<tr><td><span class="pending-id">' + esc(it.id) + '</span>' + demoBadge(it.record) +
        '<div class="muted small">' + esc(fmtDate(it.date)) + '</div></td>' +
        '<td><span class="badge type-' + it.kind + '">' + esc(it.type) + '</span></td>' +
        '<td class="num"><strong>' + money(it.amount) + '</strong></td>' +
        '<td class="muted">' + esc(it.detail) + '</td>' +
        '<td><span class="badge prio-' + it.priority.toLowerCase() + '">' +
        (it.priority === 'High' ? '↑ ' : it.priority === 'Medium' ? '→ ' : '↓ ') + it.priority + '</span></td>' +
        '<td class="pending-act-cell">' + pendingActionBtn(it, true) + '</td></tr>';
    }).join('');
    return '<div class="ac">' +
      '<div class="ac-head"><p class="eyebrow">Action Centre</p><h2>Action Centre</h2>' +
      '<p>Your business operations, in one place.' + sampleMixNote() + '</p></div>' +
      '<button type="button" class="pulse-banner" data-ac-scroll aria-label="Business Pulse: ' +
      items.length + ' items need attention today. Jump to priority tasks.">' +
      '<span class="pulse-icon" aria-hidden="true"><svg class="icon"><use href="#i-chart"/></svg></span>' +
      '<span class="pulse-main"><span class="pulse-title">Business Pulse</span>' +
      '<span class="pulse-sub">' + items.length + (items.length === 1 ? ' item needs' : ' items need') +
      ' attention today.</span></span>' +
      '<span class="pulse-side" aria-hidden="true">' +
      '<span><strong>' + money(rev7) + '</strong> Order value (7D)</span>' +
      '<span><strong>' + ord7 + '</strong> Orders (7D)</span>' +
      '<span><strong>' + cust7 + '</strong> New customers (7D)</span></span>' +
      '<span class="pulse-chev" aria-hidden="true"><svg class="icon"><use href="#i-chev-r"/></svg></span></button>' +
      lane2ActionHtml() + myQueueSection() + dayCloseSection() +
      '<div class="ac-grid">' +
      '<div class="ac-stats">' +
      statCard('New Orders', c.newOrders, 'orders', 'new', 'i-cart', 'rose',
        arrivedToday(arr(state.orders).filter(function (o) { return o.status === 'new'; }), 'createdAt')) +
      statCard('Orders to Pack', c.toPack, 'orders', 'confirmed', 'i-box', 'amber',
        arrivedToday(arr(state.orders).filter(function (o) { return o.status === 'confirmed'; }), 'createdAt')) +
      statCard('Payment Exceptions', c.paymentExceptions, 'finance', 'exceptions', 'i-card', 'purple',
        arrivedToday(exceptions, 'createdAt')) +
      statCard('Returns Pending', c.returnsPending, 'returns', 'pending', 'i-returns', 'green',
        arrivedToday(arr(state.returns).filter(function (r) { return r.status === 'pending_inspection'; }), 'requestedAt')) +
      '</div>' +
      '<section class="card ac-card ac-priority" id="ac-priority">' +
      '<div class="ac-card-head"><h3><svg class="icon" aria-hidden="true"><use href="#i-target"/></svg> ' +
      '<span class="ac-phone-only">Priority Tasks</span><span class="ac-laptop-only">Pending Items (' + items.length + ')</span></h3>' +
      (items.length > 5
        ? '<button type="button" class="link-btn" data-ac-toggle>' + (ui.acShowAll ? 'Show less' : 'View All (' + items.length + ')') + ' ›</button>'
        : '') + '</div>' +
      (items.length
        ? '<div class="pending-list">' + phoneRows + '</div>' +
          '<div class="table-wrap pending-table"><table><thead><tr><th>Item</th><th>Type</th>' +
          '<th class="num">Amount</th><th>Details</th><th>Priority</th><th></th></tr></thead><tbody>' +
          tableRows + '</tbody></table></div>'
        : emptyBox('Nothing needs attention right now. New orders, packing, payment issues and returns will appear here.')) +
      '</section>' +
      '<section class="card ac-card ac-quick"><div class="ac-card-head"><h3>' +
      '<svg class="icon" aria-hidden="true"><use href="#i-bolt"/></svg> Quick Actions</h3></div>' +
      '<div class="quick-grid">' + quick + '</div></section>' +
      '<section class="card ac-card ac-today"><div class="ac-card-head"><h3>' +
      '<svg class="icon" aria-hidden="true"><use href="#i-calendar"/></svg> Today’s Summary' + sampleTag + '</h3>' +
      '<span class="badge">' + esc(shortDate(today)) + '</span></div>' +
      '<div class="today-grid">' +
      '<div class="today-cell">' + iconChip('i-orders', 'green') + '<span><strong>' + todayOrders.length + '</strong><small>Orders</small></span></div>' +
      '<div class="today-cell">' + iconChip('i-finance', 'green') + '<span><strong>' + money(todayOrderValue) + '</strong><small>Order value</small></span></div>' +
      '<div class="today-cell">' + iconChip('i-customers', 'rose') + '<span><strong>' + todayCustomers + '</strong><small>New Customers</small></span></div>' +
      '</div><p class="muted small ac-note">Orders placed today, cancelled excluded.' +
      (hasDemoRecords(['orders', 'customers']) ? ' Includes sample records.' : '') + '</p></section>' +
      '<section class="card ac-card ac-watch"><div class="ac-card-head"><h3>Watch</h3></div><div class="watch-grid">' +
      watchRow('Overdue returns', c.overdueReturns, 'returns', 'overdue', 'Pending returns requested over 2 days ago') +
      watchRow('Failed deliveries', c.shippingNdr || 0, 'shipping', 'ndr', 'Needs reattempt, address fix or RTO') +
      watchRow('COD cash pending', c.codRemittancePendingCount || 0, 'shipping', 'cod', money(c.codRemittancePendingAmount || 0) + ' — reconciles to Finance') +
      watchRow('Out / low stock', c.lowStock, 'inventory', 'low', 'Visible products with a size at 2 or less') +
      watchRow('Unread messages', c.unreadChats, 'inbox', 'unread', 'Across ' + unreadChatsCount + ' conversations') +
      watchRow('Open tasks', c.openTasks, 'tasks', 'open', 'Tasks not yet marked done') +
      watchRow('Leads to act on', c.leadsNeedingAction || 0, 'leads', 'needing-action', 'Stale new leads plus follow-ups due') +
      watchRow('Support issues', c.issuesOpen || 0, 'support', 'open', (c.issuesBreached || 0) + ' past the response target') +
      watchRow('Reviews to check', c.reviewsToModerate || 0, 'reviews', 'received', 'Received reviews waiting to publish') +
      watchRow('Stock to confirm', c.stockNeedsConfirmation || 0, 'inventory', 'confirm', 'Recorded stock figures that need confirmation') +
      watchRow('Site content issues', c.siteContentIssues || 0, 'sitecontent', '', 'SEO, stale policy, banner and contact checks') +
      watchRow('Purchases to act on', c.purchaseAction || 0, 'purchases', 'action', 'Overdue incoming or payable purchase orders') +
      watchRow('Export overdue', c.exportOverdue || 0, 'backup', '', 'No recent export file recorded') +
      '</div></section>' +
      '<section class="card ac-card ac-health"><div class="ac-card-head"><h3>' +
      '<svg class="icon" aria-hidden="true"><use href="#i-chart"/></svg> Last 7 Days' + sampleTag + '</h3>' +
      '<span class="badge">Computed</span></div>' +
      '<div class="health-grid"><div class="health-nums">' +
      '<div><span>Orders</span><strong>' + ord7 + '</strong></div>' +
      '<div><span>Order value</span><strong>' + money(rev7) + '</strong> ' + pctDelta(rev7, revPrev) + '</div>' +
      '<div><span>New customers</span><strong>' + cust7 + '</strong></div>' +
      '<div><span>Returns pending</span><strong>' + num(c.returnsPending) + '</strong></div>' +
      '</div>' + trend + '</div>' +
      '<p class="muted small ac-note">Order value is gross order total by order date (incl. unpaid COD), cancelled excluded. Not collected cash.' +
      (hasDemoRecords(['orders', 'customers']) ? ' Includes sample records.' : '') + '</p></section>' +
      '<section class="card ac-card ac-activity"><div class="ac-card-head"><h3>Activity Timeline</h3>' +
      '<button type="button" class="link-btn" data-go-module="auditlog">View All ›</button></div>' +
      (audit.length
        ? '<ul class="activity-list">' + audit.map(function (e) {
            return '<li><span class="activity-dot" aria-hidden="true"></span><span class="activity-main">' +
              esc(auditText(e)) + demoBadge(e) +
              '<small>' + esc(e.actor || '—') + (auditAt(e) ? ' · ' + esc(fmtDate(auditAt(e))) : '') + '</small></span></li>';
          }).join('') + '</ul>'
        : emptyBox('No activity recorded yet.')) +
      '</section>' +
      '</div></div>';
  }

  /* ---------- Lane 2: notifications, digest, guard, saved views,
     festival banner, Copilot drafts (logic in core.js) ---------- */
  function currentRole() { return currentUser ? currentUser.role : 'viewer'; }
  function currentName() {
    return (currentUser && currentUser.name) || ui.signedInName || 'Admin';
  }
  /* Role gates mirroring the server (worker.js authorizeNonOwnerPut):
     money transitions owner/staff/sales/warehouse (server replays the
     finance records); approvals owner/manager; settings owner. */
  function canMoney() {
    return ['owner', 'staff', 'sales', 'warehouse'].indexOf(currentRole()) !== -1 && !ui.previewRole;
  }
  function canApprove() {
    return ['owner', 'manager'].indexOf(currentRole()) !== -1 && !ui.previewRole;
  }
  function isOwnerRole() { return currentRole() === 'owner' && !ui.previewRole; }
  function evidenceBtn(e) {
    return '<button type="button" class="btn btn-ghost btn-sm" data-evidence-module="' +
      esc(e.module) + '" data-evidence-ref="' + esc(e.refId) + '">' + esc(e.label) +
      (e.demo ? ' (Sample)' : '') + '</button>';
  }
  function festivalBannerHtml() {
    if (!Core.festivalStatus) return '';
    var f;
    try { f = Core.festivalStatus(state); } catch (e) { return ''; }
    if (!f.enabled) return '';
    return '<div class="festival-banner" role="status"><strong>Festival mode</strong> ' +
      esc(f.banner) + '</div>';
  }
  function lane2ActionHtml() {
    var html = '';
    try {
      var nc = Core.notificationCentre(state, { roleKey: currentRole(), userName: currentName() });
      html += '<section class="card lane2-strip"><div class="lane2-main">' +
        '<strong>Notifications</strong><span class="muted small">' + nc.unreadCount +
        ' unread of ' + nc.totalCount + ' computed from current records. Nothing is sent externally.</span></div>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-go-module="notifications">Open Notification Centre</button></section>';
    } catch (e) { /* strip hidden rather than showing wrong counts */ }
    var digest = null;
    try { digest = Core.ownerExceptionDigest(state, currentRole()); } catch (e) { digest = null; }
    if (digest) {
      html += '<section class="card lane2-digest"><div class="ac-card-head"><h3>Owner exception digest</h3>' +
        '<span class="badge">Computed ' + esc(fmtDate(digest.generatedAt)) + '</span></div>' +
        (digest.sections.length
          ? '<div class="lane2-list">' + digest.sections.map(function (s) {
              return '<div class="lane2-row"><div class="lane2-main"><strong>' + esc(s.title) +
                '</strong><span class="muted small">' + s.count + ' record(s)' +
                (s.amount != null ? ' · ' + money(s.amount) : '') + ' — ' + esc(s.detail) +
                '</span><span class="lane2-evidence">' + s.evidence.map(evidenceBtn).join(' ') +
                '</span></div><button type="button" class="btn btn-ghost btn-sm" data-go-module="' +
                esc(s.module) + '">Open</button></div>';
            }).join('') + '</div>'
          : emptyBox('No exceptions in the current records.')) +
        '<p class="muted small">' + esc(digest.basis) + '</p></section>';
    }
    return html;
  }
  function viewNotifications() {
    var nc = Core.notificationCentre(state, { roleKey: currentRole(), userName: currentName() });
    var rows = nc.items.map(function (n) {
      var kind = n.severity === 'high' ? 'bad' : n.severity === 'medium' ? 'warn' : '';
      return '<article class="row-card lane2-row' + (n.read ? ' lane2-read' : '') + '">' +
        '<div class="lane2-main"><span class="row-title">' + esc(n.title) + '</span> ' +
        badge(label(n.severity), kind) + demoBadge(n) +
        (n.read ? ' ' + badge('Read', 'ok') : '') +
        '<div class="muted small">' + esc(n.detail) +
        (n.at ? ' · ' + esc(fmtDate(n.at)) : '') + '</div></div>' +
        '<div class="actions">' + evidenceBtn({ label: 'Open record', module: n.module, refId: n.refId }) +
        (n.read || isReadOnly() ? '' :
          '<button type="button" class="btn btn-ghost btn-sm" data-notif-read="' + esc(n.id) + '">Mark read</button>') +
        '</div></article>';
    }).join('');
    return pageHead('Notification Centre',
        'Computed from current records for your role. Nothing is sent externally.' +
        sampleMixNote()) +
      '<div class="toolbar"><span class="muted small">' + nc.unreadCount + ' unread of ' +
      nc.totalCount + ' notification(s)' +
      (nc.totalCount > nc.items.length ? ' (showing first ' + nc.items.length + ')' : '') +
      '</span>' + (nc.unreadCount && !isReadOnly()
        ? '<button type="button" class="btn btn-primary btn-sm" data-notif-read-all="1">Mark all read</button>' : '') +
      '</div>' +
      (rows ? '<div class="row-list">' + rows + '</div>'
        : emptyBox('No notifications from the current records for your role.')) +
      '<p class="muted small">' + esc(nc.basis) + ' Read state is saved per user.</p>';
  }
  function guardVisible() {
    return currentRole() !== 'warehouse' && currentRole() !== 'viewer';
  }
  function orderGuardOf(o) {
    if (!guardVisible() || !Core.orderGuard) return null;
    try { return Core.orderGuard(state, o); } catch (e) { return null; }
  }
  function guardBadge(o) {
    var g = orderGuardOf(o);
    if (!g || g.level === 'clear' || g.level === 'low') return '';
    return ' ' + badge('Guard: ' + g.flags.length + ' flag(s)',
      g.level === 'high' ? 'bad' : 'warn');
  }
  function guardHtml(o) {
    var g = orderGuardOf(o);
    if (!g) return '';
    if (!g.flags.length) {
      return '<h3>Order guard</h3><p class="muted small">No address, duplicate or RTO flags on this order.</p>';
    }
    return '<h3>Order guard — review before dispatch</h3><ul class="timeline">' +
      g.flags.map(function (f) {
        return '<li>' + badge(label(f.severity), f.severity === 'high' ? 'bad' : f.severity === 'medium' ? 'warn' : '') +
          ' <strong>' + esc(f.label) + '</strong> — ' + esc(f.detail) +
          ' <span class="muted small">Evidence: ' + esc(f.evidence.join(', ')) + '</span></li>';
      }).join('') + '</ul>';
  }
  function currentFilters(module) {
    var map = {
      orders: { orderFilter: ui.orderFilter }, returns: { returnFilter: ui.returnFilter },
      leads: { leadFilter: ui.leadFilter }, tasks: { taskFilter: ui.taskFilter },
      shipping: { shipTab: ui.shipTab }, support: { issueFilter: ui.issueFilter },
      inventory: { invLowOnly: !!ui.invLowOnly, invConfirmOnly: !!ui.invConfirmOnly, invSearch: ui.invSearch || '' },
      reviews: { reviewFilter: ui.reviewFilter }, purchases: { purchaseFilter: ui.purchaseFilter },
      inbox: { inboxFilter: ui.inboxFilter }
    };
    return map[module] || {};
  }
  function applySavedFilters(module, filters) {
    var f = filters || {};
    if (module === 'orders' && f.orderFilter) ui.orderFilter = f.orderFilter;
    if (module === 'returns' && f.returnFilter) ui.returnFilter = f.returnFilter;
    if (module === 'leads' && f.leadFilter) ui.leadFilter = f.leadFilter;
    if (module === 'tasks' && f.taskFilter) ui.taskFilter = f.taskFilter;
    if (module === 'shipping' && f.shipTab) ui.shipTab = f.shipTab;
    if (module === 'support' && f.issueFilter) ui.issueFilter = f.issueFilter;
    if (module === 'reviews' && f.reviewFilter) ui.reviewFilter = f.reviewFilter;
    if (module === 'purchases' && f.purchaseFilter) ui.purchaseFilter = f.purchaseFilter;
    if (module === 'inbox' && f.inboxFilter) ui.inboxFilter = f.inboxFilter;
    if (module === 'inventory') {
      ui.invLowOnly = !!f.invLowOnly; ui.invConfirmOnly = !!f.invConfirmOnly;
      ui.invSearch = f.invSearch || ''; ui.invPage = 1;
    }
  }
  function savedViewsBar(module) {
    if (!Core.listSavedViews) return '';
    var views = [];
    try { views = Core.listSavedViews(state, module); } catch (e) { views = []; }
    var chips = views.map(function (v) {
      var mine = v.createdBy === currentName() ||
        currentRole() === 'owner' || currentRole() === 'manager';
      return '<span class="saved-view-chip"><button type="button" class="chip" data-saved-view="' +
        esc(v.id) + '" data-saved-module="' + esc(module) + '" title="Saved by ' +
        esc(v.createdBy) + '">' + esc(v.name) + '</button>' +
        (mine && !isReadOnly()
          ? '<button type="button" class="chip saved-view-del" data-saved-view-del="' + esc(v.id) +
            '" aria-label="Delete saved view ' + esc(v.name) + '">×</button>' : '') + '</span>';
    }).join('');
    return '<div class="saved-views"><span class="muted small">Saved views</span>' +
      (chips || '<span class="muted small">none yet</span>') +
      (isReadOnly() ? '' :
        '<form class="inline-form saved-view-form" data-saved-view-form="' + esc(module) + '">' +
        '<label class="sr-only" for="sv-' + esc(module) + '">Saved view name</label>' +
        '<input id="sv-' + esc(module) + '" name="name" type="text" maxlength="60" placeholder="Name this filter view" required>' +
        '<button type="submit" class="btn btn-ghost btn-sm">Save current filters</button></form>') +
      '</div>';
  }
  function copilotDraftsHtml() {
    var drafts = arr(state.settings && state.settings.copilotDrafts).slice().reverse();
    var open = drafts.filter(function (d) { return d.status === 'draft'; }).length;
    var rows = drafts.slice(0, 20).map(function (d) {
      var kind = d.status === 'approved' ? 'ok' : d.status === 'rejected' ? 'bad' : 'warn';
      return '<article class="row-card"><div class="row-head"><div><span class="row-title">' +
        esc(d.title) + '</span> ' + badge(label(d.status), kind) +
        '<div class="muted small">Proposed by ' + esc(d.createdBy) + ' · ' + esc(fmtDate(d.createdAt)) +
        (d.decidedBy ? ' · decided by ' + esc(d.decidedBy) + ' · ' + esc(fmtDate(d.decidedAt)) : '') +
        '</div></div></div><p class="muted small">' + esc(d.body) + '</p>' +
        '<div class="actions">' + arr(d.evidence).map(evidenceBtn).join(' ') +
        (d.status === 'draft' && currentRole() === 'owner' && !isReadOnly()
          ? '<button type="button" class="btn btn-primary btn-sm" data-draft-decide="approved" data-draft-id="' +
            esc(d.id) + '">Approve (records decision only)</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-draft-decide="rejected" data-draft-id="' +
            esc(d.id) + '">Reject</button>'
          : d.status === 'draft'
            ? '<span class="muted small">Owner approval required. Approval never executes the action.</span>' : '') +
        '</div></article>';
    }).join('');
    return '<section class="section"><div class="ac-card-head"><h3>Action drafts (' + open +
      ' awaiting owner approval)</h3>' +
      (isReadOnly() ? '' :
        '<button type="button" class="btn btn-ghost btn-sm" data-draft-generate="1">Generate drafts from records</button>') +
      '</div><p class="muted small">Drafts are proposals computed from records. ' +
      'Approving records the owner decision in the audit log — it never sends a message, ' +
      'moves money, or changes an order. Do the approved action in its module.</p>' +
      (rows ? '<div class="row-list">' + rows + '</div>'
        : emptyBox('No action drafts yet. Generate drafts from current records.')) + '</section>';
  }
  function festivalSettingsHtml() {
    var f = (state.settings && state.settings.festival) || {};
    var status = null;
    try { status = Core.festivalStatus(state); } catch (e) { status = null; }
    if (!isOwnerRole()) return '<section class="section card"><h3>Festival mode</h3>' +
      '<p class="muted small">Festival mode is owner-only. Current state: ' +
      esc(status && status.enabled ? status.banner : 'off') + '</p></section>';
    return '<section class="section card"><h3>Festival mode</h3>' +
      '<p class="muted small">Internal admin banner with cutoff/capacity state. ' +
      'It is not published to the storefront and does not block orders.</p>' +
      (status && status.enabled ? '<p class="muted small">' + esc(status.banner) + '</p>' : '') +
      '<form id="festival-form" class="form-grid">' +
      '<div><label for="fest-enabled">Festival mode</label><select id="fest-enabled">' +
      '<option value="off"' + (!f.enabled ? ' selected' : '') + '>Off</option>' +
      '<option value="on"' + (f.enabled ? ' selected' : '') + '>On</option></select></div>' +
      '<div><label for="fest-name">Festival name</label><input id="fest-name" type="text" maxlength="80" value="' +
      esc(f.name || '') + '" placeholder="e.g. Diwali"></div>' +
      '<div><label for="fest-starts">Starts</label><input id="fest-starts" type="date" value="' +
      esc(f.startsDate || '') + '"></div>' +
      '<div><label for="fest-cutoff">Order cutoff date</label><input id="fest-cutoff" type="date" value="' +
      esc(f.cutoffDate || '') + '"></div>' +
      '<div><label for="fest-capacity">Capacity (orders, blank = not set)</label>' +
      '<input id="fest-capacity" type="number" min="1" max="100000" step="1" value="' +
      esc(f.capacityOrders == null ? '' : f.capacityOrders) + '"></div>' +
      '</div><div class="actions"><button type="submit" class="btn btn-primary">Save festival mode</button></div></form></section>';
  }

  /* ---------- Orders ---------- */
  function isCod(order) { return /cod|cash/.test(norm(order.paymentMethod)); }
  /* ---------- Lane 1 operations UI (COD desk, bulk/pick/print, NDR,
     day-close, My Queue, returns QC/exchange hold). Logic in core.js;
     this layer only renders records + evidence and calls core. ------- */
  function opsRole() {
    return (typeof currentRole === 'function') ? currentRole()
      : (currentUser ? currentUser.role : 'viewer');
  }
  function activeStaff() {
    return arr(state.staff).filter(function (m) { return m.status === 'active'; });
  }
  function slaChip(record, hours) {
    if (!Core.slaStatus) return '';
    var s;
    try { s = Core.slaStatus(record, { now: todayStr(), slaHours: hours }); }
    catch (e) { return ''; }
    if (!s || s.status === 'unknown' || s.status === 'closed') return '';
    var kind = s.status === 'breached' ? 'bad' : (s.status === 'due-soon' ? 'warn' : 'ok');
    return ' ' + badge('SLA ' + label(s.status), kind);
  }
  function assignControl(kind, record, hours) {
    var staff = activeStaff();
    var current = record.assignedTo || record.assignee || '';
    var opts = '<option value="">Unassigned</option>' + staff.map(function (m) {
      return '<option value="' + esc(m.id) + '"' +
        (current === m.name ? ' selected' : '') + '>' + esc(m.name) +
        ' (' + esc(label(m.roleKey)) + ')</option>';
    }).join('');
    return '<span class="ops-assign"><span class="muted small">Assigned: ' +
      esc(current || 'nobody') + '</span>' + slaChip(record, hours || 24) +
      (isReadOnly() ? '' :
        ' <label class="sr-only" for="assign-' + esc(kind) + '-' + esc(record.id) +
        '">Assign ' + esc(record.id) + '</label>' +
        '<select id="assign-' + esc(kind) + '-' + esc(record.id) + '" data-assign-select="' +
        esc(kind) + ':' + esc(record.id) + '">' + opts + '</select>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-assign-btn="' +
        esc(kind) + ':' + esc(record.id) + '">Assign</button>') + '</span>';
  }
  function phoneLinks(order, cust) {
    var raw = order.customerPhone || (cust && cust.phone) || '';
    var digits = String(raw).replace(/\D/g, '').slice(-10);
    if (digits.length !== 10) {
      return '<span class="muted small">Phone not available for your role / not on record.</span>';
    }
    var text = encodeURIComponent('Hello, please confirm your Cash on Delivery order ' +
      order.id + ' of Rs ' + Math.max(0, num(order.total) - num(order.creditApplied)) +
      '. Reply Confirm, Change address, or Cancel.');
    return '<a class="btn btn-ghost btn-sm" href="tel:+91' + digits + '">Call ' +
      esc(raw) + '</a> ' +
      '<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://wa.me/91' +
      digits + '?text=' + text + '">WhatsApp (opens app)</a>';
  }
  function codDeskSection() {
    if (!Core.codDeskQueue) return '';
    var queue = [], metrics = null;
    try { queue = Core.codDeskQueue(state); metrics = Core.codConfirmationMetrics(state); }
    catch (e) { return ''; }
    var shown = queue.slice(0, 25);
    var rows = shown.map(function (row) {
      var o = row.order, cust = row.customer, conf = row.confirmation;
      var last = conf.attempts.length ? conf.attempts[conf.attempts.length - 1] : null;
      var riskKind = row.risk.band === 'high' ? 'bad' : (row.risk.band === 'medium' ? 'warn' : 'ok');
      return '<article class="row-card ops-cod-row" data-row-id="' + esc(o.id) + '">' +
        '<div class="row-head"><div><span class="row-title">' + esc(o.id) + '</span> ' +
        statusBadge(o.status) + demoBadge(o) + ' ' +
        badge('Risk ' + row.risk.score + ' · ' + label(row.risk.band), riskKind) +
        (row.risk.managerConfirmRequired ? ' ' + badge('Manager must confirm', 'bad') : '') +
        '<div class="muted small">' + esc(cust ? cust.name : 'Unknown customer') +
        (cust && cust.city ? ' · ' + esc(cust.city) : '') + ' · ordered ' +
        fmtDate(o.createdAt) + ' · ' + row.ageDays + 'd waiting</div>' +
        '<div class="small">' + arr(o.items).map(function (it) {
          return esc(it.name || it.productId) + ' (' + esc(it.size) + ' × ' + num(it.qty) + ')';
        }).join(', ') + '</div>' +
        (row.risk.reasons.length
          ? '<ul class="ops-evidence">' + row.risk.reasons.map(function (r) {
              return '<li>+' + r.points + ' ' + esc(r.evidence) + '</li>';
            }).join('') + '</ul>'
          : '<p class="muted small">No risk signals on record.</p>') +
        '<p class="muted small">Attempts: ' + conf.attempts.length +
        (last ? ' · last: ' + esc(label(last.outcome)) + ' via ' + esc(label(last.channel)) +
          ' on ' + fmtDate(last.at) + ' by ' + esc(last.by || '—') : ' · none logged yet') +
        (conf.nextRetryAt ? ' · retry ' + esc(fmtDate(conf.nextRetryAt)) : '') +
        ' · status ' + esc(label(conf.status)) + '</p>' +
        '<p>' + phoneLinks(o, cust) + '</p>' + assignControl('order', o, 24) +
        '</div><div><strong>' + money(row.risk.codDue) + '</strong>' +
        '<div class="muted small">COD due</div></div></div>' +
        (isReadOnly() ? '' :
          '<form class="ops-form" data-cod-attempt-form="' + esc(o.id) + '">' +
          '<label>Channel<select name="channel"><option value="call">Call</option>' +
          '<option value="whatsapp">WhatsApp (manual)</option><option value="in-person">In person</option></select></label>' +
          '<label>Outcome<select name="outcome">' +
          [['confirmed', 'Customer confirmed'], ['no-answer', 'No answer'],
           ['wrong-number', 'Wrong number'], ['retry-later', 'Retry later'],
           ['address-fixed', 'Address fixed'], ['cancelled-by-customer', 'Customer cancelled']]
            .map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') +
          '</select></label>' +
          '<label>Note<input name="note" type="text" maxlength="300" placeholder="What did the customer say?"></label>' +
          '<label>Retry date<input name="nextRetryAt" type="date"></label>' +
          '<details class="ops-fix"><summary>Address fix (only for “Address fixed”)</summary>' +
          '<label>Address<input name="fixAddress" type="text" maxlength="300"></label>' +
          '<label>City<input name="fixCity" type="text" maxlength="80"></label>' +
          '<label>PIN<input name="fixPin" type="text" inputmode="numeric" maxlength="6"></label></details>' +
          '<button type="submit" class="btn btn-primary btn-sm">Log attempt</button></form>') +
        '</article>';
    }).join('');
    return '<section class="section ops-section" id="cod-desk"><div class="row-head">' +
      '<h3>COD Confirmation Desk (' + queue.length + ' to confirm)</h3>' +
      '<span class="muted small">Sorted by risk, then wait. No confirmation, no dispatch. ' +
      'WhatsApp links open the app on this device — WhatsApp API is not connected.</span></div>' +
      (metrics ? '<p class="muted small">Attempts logged: ' + metrics.attempts +
        ' · confirmed: ' + metrics.confirmed +
        (metrics.confirmationRatePct != null
          ? ' · confirmation rate ' + metrics.confirmationRatePct + '%' : '') +
        (metrics.attemptsPerConfirmed != null
          ? ' · ' + metrics.attemptsPerConfirmed + ' attempts/confirmed' : '') +
        ' · cancelled at confirmation: ' + metrics.cancelledByCustomer +
        ' · unreachable: ' + metrics.unreachable +
        '. Rate counts resolved confirmations only; pre-desk confirmations have no attempt log.' +
        sampleMixNote(['orders']) + '</p>' : '') +
      (queue.length > shown.length
        ? '<p class="muted small">Showing first ' + shown.length + ' of ' + queue.length + '.</p>' : '') +
      (rows ? '<div class="row-list">' + rows + '</div>'
        : emptyBox('No COD orders waiting for confirmation.')) + '</section>';
  }
  function bulkBarHtml(scope) {
    if (isReadOnly()) return '';
    var staffOpts = '<option value="">Assign selected to…</option>' + activeStaff().map(function (m) {
      return '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>';
    }).join('');
    return '<div class="toolbar ops-bulk" role="group" aria-label="Bulk actions">' +
      '<span class="muted small">Select orders below, then:</span>' +
      (scope === 'orders'
        ? '<button type="button" class="btn btn-primary btn-sm" data-bulk-action="confirm">Bulk confirm</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-bulk-action="pack">Bulk pack</button>'
        : '<button type="button" class="btn btn-primary btn-sm" data-bulk-action="pack">Bulk pack</button>') +
      '<label class="sr-only" for="bulk-assign-' + scope + '">Bulk assign</label>' +
      '<select id="bulk-assign-' + scope + '" data-bulk-assign-select>' + staffOpts + '</select>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-bulk-assign>Bulk assign</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ops-print="pick">Pick list</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ops-print="labels">Labels / packing slips</button>' +
      '<span class="muted small" data-bulk-result></span></div>';
  }
  function opsPrintSection() {
    if (!ui.opsPrintMode || !Core.pickList) return '';
    var ids = arr(ui.opsPrintIds);
    var head = '<div class="toolbar ops-no-print"><strong>' +
      (ui.opsPrintMode === 'pick' ? 'Pick list' : 'Labels / packing slips') + '</strong>' +
      '<button type="button" class="btn btn-primary btn-sm" data-ops-do-print>Print</button>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ops-print-close>Close print view</button>' +
      '<span class="muted small">Courier not connected — AWB is manual entry only.</span></div>';
    if (ui.opsPrintMode === 'pick') {
      var pick = Core.pickList(state, ids);
      return '<section class="section ops-print" id="ops-print">' + head +
        '<p class="muted small">' + pick.orderIds.length + ' order(s), ' + pick.totalUnits +
        ' unit(s). Walk the shelf once, tick each line.' +
        (pick.skipped.length ? ' Skipped: ' + pick.skipped.map(function (s) {
          return esc(s.id) + ' (' + esc(s.reason) + ')'; }).join('; ') : '') + '</p>' +
        (pick.rows.length
          ? '<div class="table-wrap"><table><thead><tr><th>☐</th><th>Product</th><th>Size</th>' +
            '<th class="num">Qty</th><th>Orders</th></tr></thead><tbody>' +
            pick.rows.map(function (r) {
              return '<tr><td>☐</td><td>' + esc(r.name) + '</td><td>' + esc(r.size) +
                '</td><td class="num">' + r.qty + '</td><td>' + esc(r.orderIds.join(', ')) + '</td></tr>';
            }).join('') + '</tbody></table></div>'
          : emptyBox('Nothing pickable in the selection. Select confirmed orders first.')) +
        '</section>';
    }
    var slips = Core.packingSlips(state, ids);
    return '<section class="section ops-print" id="ops-print">' + head +
      (slips.length ? '<div class="ops-labels">' + slips.map(function (s) {
        if (!s.ok) return '<article class="ops-label">' + esc(s.id) + ' — ' + esc(s.error) + '</article>';
        return '<article class="ops-label"><div class="row-head"><span class="row-title">' +
          esc(s.id) + '</span>' + (s.demo ? ' ' + badge('Sample', 'sample') : '') +
          '<strong>' + (s.paymentMethod === 'COD' ? 'COD ' + money(s.codDue) : 'Prepaid') +
          '</strong></div>' +
          '<p><strong>' + esc(s.customerName || 'Name not available for your role') + '</strong>' +
          (s.phone ? ' · ' + esc(s.phone) : '') + '<br>' +
          (s.address ? esc(s.address) + '<br>' : '<span class="muted">Address not on record / masked for your role — do not dispatch from this label alone.</span><br>') +
          esc(s.city || '') + (s.pin ? ' — ' + esc(s.pin) : '') + '</p>' +
          '<ul class="timeline">' + s.items.map(function (it) {
            return '<li>☐ ' + esc(it.name) + ' · size ' + esc(it.size) + ' · qty ' + num(it.qty) + '</li>';
          }).join('') + '</ul>' +
          '<p class="muted small">Total ' + money(s.total) + ' · AWB: ' +
          esc(s.awb || 'manual entry — courier not connected') + '</p></article>';
      }).join('') + '</div>'
        : emptyBox('Select orders first, then open labels.')) + '</section>';
  }
  function ndrOpsHtml(row) {
    var sh = row.shipment, o = row.order;
    if (!sh || sh.status !== 'ndr' || !Core.ndrQueue) return '';
    var q = Core.ndrQueue(state).filter(function (r) { return r.shipment.id === sh.id; })[0];
    if (!q) return '';
    return '<div class="ops-ndr"><p class="small"><strong>NDR playbook — ' +
      esc(label(q.reason || 'no reason')) + '</strong> · attempt ' + q.attempts + '/3' +
      (q.ageDays != null ? ' · ' + q.ageDays + 'd in NDR' : '') +
      (q.deadlineDate ? ' · courier deadline ' + fmtDate(q.deadlineDate) +
        ' (owner window ' + q.windowDays + 'd)'
        : ' · no owner NDR window set, so no deadline is shown') + '</p>' +
      '<ul class="ops-evidence">' + q.playbook.map(function (step) {
        return '<li>' + esc(step) + '</li>'; }).join('') + '</ul>' +
      (q.log.length ? '<ul class="timeline">' + q.log.map(function (e) {
        return '<li>' + esc(label(e.outcome)) + ' via ' + esc(label(e.channel)) + ' · ' +
          fmtDate(e.at) + ' · ' + esc(e.by || '—') +
          (e.note ? ' — ' + esc(e.note) : '') + '</li>';
      }).join('') + '</ul>' : '<p class="muted small">No NDR contact logged yet.</p>') +
      '<p>' + phoneLinks(o, q.customer) + '</p>' + assignControl('shipment', sh, 24) +
      (isReadOnly() ? '' :
        '<form class="ops-form" data-ndr-contact-form="' + esc(sh.id) + '">' +
        '<label>Channel<select name="channel"><option value="call">Call</option>' +
        '<option value="whatsapp">WhatsApp (manual)</option><option value="in-person">In person</option></select></label>' +
        '<label>Outcome<select name="outcome">' +
        [['customer-agreed-reattempt', 'Customer agreed reattempt'],
         ['address-corrected', 'Address corrected'], ['alternate-number', 'Alternate number'],
         ['redelivery-date', 'Redelivery date chosen'], ['unreachable', 'Still unreachable'],
         ['refused', 'Refused']]
          .map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') +
        '</select></label>' +
        '<label>Note<input name="note" type="text" maxlength="300"></label>' +
        '<label>Alternate phone<input name="alternatePhone" type="tel" maxlength="15"></label>' +
        '<label>Redelivery date<input name="redeliveryDate" type="date"></label>' +
        '<details class="ops-fix"><summary>Corrected address</summary>' +
        '<label>Address<input name="fixAddress" type="text" maxlength="300"></label>' +
        '<label>City<input name="fixCity" type="text" maxlength="80"></label>' +
        '<label>PIN<input name="fixPin" type="text" inputmode="numeric" maxlength="6"></label></details>' +
        '<label class="ops-check"><input name="reattempt" type="checkbox"> Reattempt now</label>' +
        '<button type="submit" class="btn btn-primary btn-sm">Log NDR contact</button></form>') +
      '</div>';
  }
  function returnOpsHtml(r) {
    var pending = r.status === 'pending_inspection';
    var hold = r.exchangeHold;
    var info = '';
    if (r.reasonCode) info += '<p class="muted small">Reason: ' + esc(label(r.reasonCode)) + '</p>';
    if (r.qc) {
      info += '<p class="muted small">QC by ' + esc(r.qc.checkedBy || '—') + ' on ' +
        fmtDate(r.qc.checkedAt) + ': tags ' + (r.qc.tagsPresent ? 'present' : 'missing') +
        ', worn ' + (r.qc.worn ? 'yes' : 'no') + ', damaged ' + (r.qc.damaged ? 'yes' : 'no') +
        ', smell ' + (r.qc.smell ? 'yes' : 'no') +
        ', photo note ' + (r.qc.photoNoteTaken ? 'taken on staff phone' : 'not recorded') +
        (r.qc.note ? ' — ' + esc(r.qc.note) : '') + '</p>';
    }
    if (hold) {
      info += '<p class="small">Exchange hold: <strong>' + esc(hold.name) + ' size ' +
        esc(hold.size) + ' × ' + num(hold.qty) + '</strong> · ' + esc(label(hold.status)) +
        (hold.status === 'held' ? ' · held until ' + fmtDate(hold.expiresAt) : '') +
        (hold.exchangeOrderId ? ' · exchange order ' + esc(hold.exchangeOrderId) : '') + '</p>';
    }
    info += '<p>' + assignControl('return', r, 48) + '</p>';
    if (isReadOnly()) return info;
    var first = arr(r.items)[0] || {};
    var prod = productById(first.productId);
    var sizeOpts = prod ? arr(prod.sizes).map(function (s) {
      var v = (s && typeof s === 'object') ? s.size : s;
      return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
    }).join('') : '';
    var forms = '';
    if (pending) {
      forms += '<form class="ops-form" data-return-qc-form="' + esc(r.id) + '">' +
        '<label>Reason<select name="reasonCode">' +
        [['size-fit', 'Size / fit'], ['fabric', 'Fabric'], ['damage', 'Damage'],
         ['wrong-item', 'Wrong item'], ['changed-mind', 'Changed mind'], ['other', 'Other']]
          .map(function (x) {
            return '<option value="' + x[0] + '"' +
              (r.reasonCode === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
          }).join('') + '</select></label>' +
        '<label class="ops-check"><input name="tagsPresent" type="checkbox"> Tags present</label>' +
        '<label class="ops-check"><input name="worn" type="checkbox"> Worn</label>' +
        '<label class="ops-check"><input name="damaged" type="checkbox"> Damaged</label>' +
        '<label class="ops-check"><input name="smell" type="checkbox"> Smell</label>' +
        '<label class="ops-check"><input name="photoNoteTaken" type="checkbox"> Photo taken on staff phone</label>' +
        '<label>QC note<input name="note" type="text" maxlength="300"></label>' +
        '<button type="submit" class="btn btn-ghost btn-sm">Save QC</button></form>';
    }
    if ((pending || r.status === 'approved') && !(hold && hold.status === 'held') && prod) {
      forms += '<form class="ops-form" data-exchange-hold-form="' + esc(r.id) + '">' +
        '<span class="muted small">Hold exchange size of ' + esc(prod.name) + ':</span>' +
        '<label>Size<select name="size">' + sizeOpts + '</select></label>' +
        '<button type="submit" class="btn btn-ghost btn-sm">Hold exchange size</button></form>';
    }
    if (hold && hold.status === 'held') {
      forms += '<div class="actions">' +
        (r.status === 'approved'
          ? (['owner', 'manager'].indexOf(opsRole()) !== -1
              ? '<button type="button" class="btn btn-primary btn-sm" data-exchange-convert="' +
                esc(r.id) + '">Create exchange order from hold</button>'
              : '<span class="muted small">Exchange order creation is owner/manager only.</span>')
          : '') +
        '<button type="button" class="btn btn-ghost btn-sm" data-exchange-release="' +
        esc(r.id) + '">Release hold</button></div>';
    }
    return info + forms;
  }
  function myQueueSection() {
    if (!Core.myQueue) return '';
    var me = (typeof currentName === 'function') ? currentName() : (currentUser && currentUser.name);
    var q = null;
    try { q = Core.myQueue(state, me); } catch (e) { q = null; }
    var body = '';
    if (q && q.ok) {
      var rows = []
        .concat(q.orders.map(function (o) {
          return { id: o.id, text: 'Order ' + o.id + ' · ' + label(o.status), record: o, hours: 24, sampleFlag: o.demo };
        }))
        .concat(q.shipments.map(function (sh) {
          return { id: sh.id, text: 'Shipment ' + sh.id + ' · ' + label(sh.status) + ' · order ' + sh.orderId, record: sh, hours: 24, sampleFlag: sh.demo };
        }))
        .concat(q.returns.map(function (r) {
          return { id: r.id, text: 'Return ' + r.id + ' · inspect', record: r, hours: 48, sampleFlag: r.demo };
        }))
        .concat(q.tasks.map(function (t) {
          return { id: t.id, text: 'Task: ' + t.title, record: t, hours: 24, sampleFlag: t.demo };
        }))
        .concat(q.leads.map(function (l) {
          return { id: l.id, text: 'Lead ' + (l.name || l.id) + ' · ' + label(l.status), record: l, hours: 24, sampleFlag: l.demo };
        }))
        .concat(q.issues.map(function (i) {
          return { id: i.id, text: 'Support: ' + i.title, record: i, hours: 24, sampleFlag: i.demo };
        }));
      body = '<p class="muted small">' + q.total + ' open item(s) assigned to ' + esc(q.assignee) +
        ' — orders ' + q.counts.orders + ', shipments ' + q.counts.shipments +
        ', returns ' + q.counts.returns + ', tasks ' + q.counts.tasks +
        ', leads ' + q.counts.leads + ', support ' + q.counts.issues + '.</p>' +
        (rows.length ? '<ul class="timeline">' + rows.slice(0, 12).map(function (r) {
          return '<li>' + esc(r.text) + (r.sampleFlag ? demoBadge(r.record) : '') +
            slaChip(r.record, r.hours) + '</li>';
        }).join('') + '</ul>' : emptyBox('Nothing assigned to you right now.'));
    } else {
      var team = activeStaff().map(function (m) {
        var mq = Core.myQueue(state, m.id);
        return '<li>' + esc(m.name) + ' (' + esc(label(m.roleKey)) + '): ' +
          (mq && mq.ok ? mq.total + ' open' : '—') + '</li>';
      }).join('');
      var unassigned = arr(state.orders).filter(function (o) {
        return ['new', 'confirmed', 'packed'].indexOf(o.status) !== -1 &&
          !o.assignedTo && !o.assignee;
      }).length;
      body = '<p class="muted small">Your login name (' + esc(me || '—') +
        ') is not in the Staff list, so no personal queue can be shown. ' +
        unassigned + ' open order(s) are unassigned. Assign work from Orders / Shipping / Returns.</p>' +
        (team ? '<ul class="timeline">' + team + '</ul>' : '');
    }
    return '<section class="card ops-section" id="my-queue"><div class="row-head">' +
      '<h3>My Queue</h3><span class="muted small">Assignment + SLA (date precision unless a time was recorded)</span></div>' +
      body + '</section>';
  }
  function dayCloseSection() {
    if (!Core.dayCloseSummary) return '';
    var s, latest = null;
    try { s = Core.dayCloseSummary(state); latest = Core.latestHandover(state); }
    catch (e) { return ''; }
    var canClose = opsRole() === 'owner' && !ui.previewRole;
    var carry = 'Packed not dispatched: ' + s.packedNotDispatched.length +
      ' · unconfirmed COD: ' + s.unconfirmedCod.length +
      ' · NDR pending: ' + s.ndrPending.length +
      ' · returns uninspected: ' + s.returnsUninspected.length +
      ' · open tasks due: ' + s.openTasksDue +
      ' · last export: ' + (s.lastExportAt ? fmtDate(s.lastExportAt) : 'none recorded');
    return '<section class="card ops-section" id="day-close"><div class="row-head">' +
      '<h3>Day-close &amp; handover</h3><span class="muted small">' + fmtDate(s.date) +
      (s.alreadyClosed ? ' · closed' : ' · not closed yet') + '</span></div>' +
      '<p class="muted small">' + esc(carry) + sampleMixNote(['orders', 'returns']) + '</p>' +
      (latest ? '<p class="small"><strong>Latest handover (' + fmtDate(latest.date) +
        ', by ' + esc(latest.closedBy || '—') + '):</strong> ' + esc(latest.handoverNote) +
        (canClose ? ' · counted ' + money(latest.countedCash) + ' vs system ' +
          money(latest.expectedCodCash) + ' (variance ' + money(latest.variance) + ')' : '') +
        '</p>' : '<p class="muted small">No handover recorded yet.</p>') +
      (canClose && !s.alreadyClosed && !isReadOnly()
        ? '<p class="small">System COD cash collected today: <strong>' +
          money(s.codCollectedToday) + '</strong> (' + s.codCollectedCount + ' collection(s)). ' +
          'Count the cash, then close.</p>' +
          '<form class="ops-form" data-day-close-form>' +
          '<label>Counted cash (₹)<input name="countedCash" type="number" min="0" step="1" required></label>' +
          '<label>Variance reason (if mismatch)<input name="varianceReason" type="text" maxlength="300"></label>' +
          '<label>Handover note<textarea name="handoverNote" maxlength="1000" required ' +
          'placeholder="What must the next shift know?"></textarea></label>' +
          '<button type="submit" class="btn btn-primary btn-sm">Close the day</button></form>'
        : (canClose ? '' : '<p class="muted small">Cash day-close is owner only (money record).</p>')) +
      '</section>';
  }

  function orderActions(o) {
    var s = norm(o.status);
    var avail = Core.orderActionAvailability ? Core.orderActionAvailability(state, o) : {};
    function act(action, labelText) {
      var a = avail[action];
      return [action, labelText, a && !a.allowed ? a.reason : null];
    }
    var acts = [];
    if (canMoney() && norm(o.paymentMethod) === 'prepaid' && /pending|failed/.test(norm(o.paymentStatus)) &&
        /new|confirmed|packed/.test(s)) acts.push(act('capture_prepaid', 'Mark prepaid received'));
    if (s === 'new') acts.push(act('confirm', 'Confirm order'));
    if (s === 'confirmed') acts.push(act('pack', 'Pack order'));
    if (s === 'packed') acts.push(act('ship', 'Ship order'));
    if (s === 'shipped') acts.push(act('deliver', 'Mark delivered'));
    if (canMoney() && isCod(o) && s === 'delivered' && !/collected|paid/.test(norm(o.paymentStatus))) acts.push(act('collect_cod', 'Collect COD'));
    if (/new|confirmed|packed/.test(s) && (norm(o.paymentStatus) !== 'paid' || canMoney())) acts.push(act('cancel', 'Cancel order'));
    if (s === 'delivered') acts.push(act('create_return', 'Create return'));
    return acts;
  }
  function viewOrders() {
    var orders = arr(state.orders);
    var present = orders.map(function (o) { return norm(o.status); })
      .filter(function (s, i, a) { return s && a.indexOf(s) === i; });
    var statuses = ['all'].concat(['new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled']
      .filter(function (s) { return present.indexOf(s) !== -1; }))
      .concat(present.filter(function (s) {
        return ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'].indexOf(s) === -1;
      }));
    var statusCount = function (s) {
      return s === 'all' ? orders.length
        : orders.filter(function (o) { return norm(o.status) === s; }).length;
    };
    if (statuses.indexOf(ui.orderFilter) === -1) ui.orderFilter = 'all';
    var shown = orders.filter(function (o) { return ui.orderFilter === 'all' || norm(o.status) === ui.orderFilter; })
      .slice().sort(function (a, b) {
        return String(b.createdAt) < String(a.createdAt) ? -1
          : String(b.createdAt) > String(a.createdAt) ? 1
          : String(b.id).localeCompare(String(a.id));
      });

    var customerOpts = arr(state.customers).map(function (c) {
      return '<option value="' + esc(c.id) + '">' + esc(c.name) + (c.demo ? ' (Sample)' : '') + (c.city ? ' — ' + esc(c.city) : '') + '</option>';
    }).join('');
    var productOpts = arr(state.products).filter(isVisible).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + (productImage(p) ? '' : ' (awaiting photo — not listed on storefront)') + ' — ' + money(p.price) + '</option>';
    }).join('');

    if (ui.expandedOrder) {
      var expIdx = shown.map(function (o) { return o.id; }).indexOf(ui.expandedOrder);
      if (expIdx !== -1 && ui.listPage) ui.listPage.orders = Math.floor(expIdx / PAGE_SIZE) + 1;
    }
    var orderPaged = pageSlice(shown, (ui.listPage && ui.listPage.orders) || 1); if (ui.listPage) ui.listPage.orders = orderPaged.page;
    function orderDetail(o) {
      var open = true;
        return '<div class="detail mx-drawer-body"><h3>Items</h3><div class="table-wrap"><table><thead><tr><th>Product</th><th>Size</th><th>Qty</th><th>Unit price</th><th>Line total</th></tr></thead><tbody>' +
          arr(o.items).map(function (it) {
            return '<tr><td>' + esc(it.name || (productById(it.productId) || {}).name || it.productId) + '</td><td>' + esc(it.size) + '</td><td>' + num(it.qty) + '</td><td>' + money(it.unitPrice) + '</td><td>' + money(num(it.qty) * num(it.unitPrice)) + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
          '<dl class="kv"><div><dt>Order total</dt><dd>' + money(o.total) + '</dd></div>' +
          (norm(o.status) === 'cancelled' && num(o.creditRestored) > 0
            ? '<div><dt>Store credit restored</dt><dd>' + money(o.creditRestored) + ' returned to the customer</dd></div>'
            : num(o.creditApplied) > 0 && norm(o.status) !== 'cancelled'
              ? '<div><dt>Store credit applied</dt><dd>' + money(o.creditApplied) +
                ' · due ' + money(num(o.total) - num(o.creditApplied)) + '</dd></div>' : '') +
          '<div><dt>Payment</dt><dd>' + esc(label(o.paymentMethod)) + ' — ' + esc(label(o.paymentStatus)) + (isCod(o) ? (o.codVerified ? ' · COD verified' : ' · COD not verified') : '') + '</dd></div>' +
          '<div><dt>Channel</dt><dd>' + esc(label(o.channel)) + '</dd></div>' +
          (o.deliveredAt ? '<div><dt>Delivered</dt><dd>' + fmtDate(o.deliveredAt) + '</dd></div>' : '') + '</dl>' +
          guardHtml(o) +
          '<h3>Timeline</h3>' + (arr(o.timeline).length
            ? '<ul class="timeline">' + arr(o.timeline).map(function (t) {
                return '<li>' + esc(typeof t === 'string' ? t : (t.event || t.action || t.message || 'Update')) +
                  ((t && t.at) ? ' <span class="muted small">· ' + fmtDate(t.at) + '</span>' : '') + '</li>';
              }).join('') + '</ul>'
            : '<p class="muted">No timeline events recorded.</p>') +
          '<div class="actions">' + (orderActions(o).length ? orderActions(o).map(function (a) {
            return '<span class="action-with-reason"><button type="button" class="btn btn-sm' +
              (a[0] === 'cancel' ? ' btn-danger' : ' btn-primary') + '" data-order-action="' + a[0] +
              '" data-order-id="' + esc(o.id) + '"' + (a[2] ? ' disabled title="' + esc(a[2]) + '"' : '') +
              '>' + esc(a[1]) + '</button>' +
              (a[2] ? '<span class="muted small">' + esc(a[2]) + '</span>' : '') + '</span>';
          }).join('') : '<span class="muted small">No actions available for a ' + esc(label(o.status)) + ' order.</span>') +
          '</div></div>';
    }
    var orderTableRows = orderPaged.items.map(function (o) {
      var cust = customerById(o.customerId);
      var open = ui.expandedOrder === o.id;
      return '<tr data-row-id="' + esc(o.id) + '"' + (open ? ' class="mx-row-open"' : '') + '>' +
        '<td data-label="Order"><label class="ops-check"><input type="checkbox" data-ops-select="' + esc(o.id) + '" aria-label="Select order ' + esc(o.id) + '"></label> <span class="row-title">' + esc(o.id) + '</span>' + demoBadge(o) + guardBadge(o) +
        '<div class="muted small">' + fmtDate(o.createdAt) + '</div></td>' +
        '<td data-label="Customer">' + esc(cust ? cust.name : 'Unknown customer') +
        '<div class="muted small">' + esc(label(o.channel)) + '</div></td>' +
        '<td data-label="Status">' + statusBadge(o.status) + '</td>' +
        '<td data-label="Payment">' + badge(label(o.paymentMethod) + ' · ' + label(o.paymentStatus),
          /exception|unpaid|failed/.test(norm(o.paymentStatus)) ? 'bad' : '') + '</td>' +
        '<td data-label="Total" class="num"><strong>' + money(o.total) + '</strong></td>' +
        '<td data-label=""><button type="button" class="btn btn-ghost btn-sm" data-toggle-order="' + esc(o.id) +
        '" aria-expanded="' + open + '">' + (open ? 'Hide details' : 'View details') + '</button></td></tr>';
    }).join('');
    var rows = orderPaged.items.map(function (o) {
      var cust = customerById(o.customerId);
      var open = ui.expandedOrder === o.id;
      return '<article class="row-card mx-order-card" data-row-id="' + esc(o.id) + '"><div class="row-head"><div>' +
        '<label class="ops-check"><input type="checkbox" data-ops-select="' + esc(o.id) + '" aria-label="Select order ' + esc(o.id) + '"></label> ' +
        '<span class="row-title">' + esc(o.id) + '</span> ' + statusBadge(o.status) + demoBadge(o) + guardBadge(o) + ' ' +
        badge(label(o.paymentMethod) + ' · ' + label(o.paymentStatus), /exception|unpaid|failed/.test(norm(o.paymentStatus)) ? 'bad' : '') +
        '<div class="muted small">' + esc(cust ? cust.name : 'Unknown customer') + ' · ' + esc(label(o.channel)) + ' · ' + fmtDate(o.createdAt) + '</div></div>' +
        '<div class="mx-card-side"><strong>' + money(o.total) + '</strong>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-toggle-order="' + esc(o.id) + '" aria-expanded="' + open + '">' + (open ? 'Hide details' : 'View details') + '</button></div></div></article>';
    }).join('');
    var drawerOrder = ui.expandedOrder ? orderById(ui.expandedOrder) : null;
    var orderDrawer = drawerOrder
      ? '<div class="mx-drawer-scrim" data-toggle-order="' + esc(drawerOrder.id) + '" aria-hidden="true"></div>' +
        '<aside class="mx-drawer" role="dialog" aria-label="Order ' + esc(drawerOrder.id) + ' details">' +
        '<div class="mx-drawer-head"><div><span class="row-title">' + esc(drawerOrder.id) + '</span> ' +
        statusBadge(drawerOrder.status) + demoBadge(drawerOrder) +
        '<div class="muted small">' + esc((customerById(drawerOrder.customerId) || {}).name || 'Unknown customer') +
        ' · ' + money(drawerOrder.total) + '</div></div>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-toggle-order="' + esc(drawerOrder.id) + '">Close</button></div>' +
        orderDetail(drawerOrder) + '</aside>'
      : '';

    var channels = Core.channelCounts(state);
    var channelChart = channels.length ? chartCard('Orders by channel',
      'Non-cancelled orders by channel.',
      svgHBars(channels.map(function (r) {
        return { label: r.channel, value: r.count, display: r.count + ' · ' + money(r.value),
          title: r.channel + ': ' + r.count + ' orders, ' + money(r.value) };
      })),
      'Orders by channel: ' + channels.map(function (r) { return r.channel + ' ' + r.count; }).join(', ') + '.',
      ['Channel', 'Orders', 'Value'],
      channels.map(function (r) {
        return '<tr><td>' + esc(r.channel) + '</td><td class="num">' + r.count + '</td><td class="num">' + money(r.value) + '</td></tr>';
      })) : '';
    return pageHead('Orders', 'Website and store orders.' + sampleMixNote(['orders', 'customers'])) +
      codDeskSection() + bulkBarHtml('orders') + opsPrintSection() +
      '<details class="card create-order" id="create-order-details"' + (ui.openCreateOrder ? ' open' : '') + '><summary>+ New order</summary>' +
      '<p class="muted small">Quantity is limited to available stock. Prepaid orders start as payment pending — mark the payment received on the order once it is confirmed.</p>' +
      '<form id="create-order" class="form-grid">' +
      '<div><label for="co-customer">Customer</label><select id="co-customer" required><option value="">Choose customer…</option>' + customerOpts + '</select></div>' +
      '<div><label for="co-product">Product</label><select id="co-product" required><option value="">Choose product…</option>' + productOpts + '</select></div>' +
      '<div><label for="co-size">Size</label><select id="co-size" required></select></div>' +
      '<div><label for="co-qty">Quantity</label><input id="co-qty" type="number" min="1" step="1" value="1" required></div>' +
      '<div><label for="co-payment">Payment method</label><select id="co-payment"><option value="COD">Cash on Delivery (COD)</option><option value="Prepaid">Prepaid (online payment)</option></select></div>' +
      '<div><label for="co-channel">Channel</label><select id="co-channel"><option>Website</option><option>WhatsApp</option><option>Instagram</option><option>Store</option></select></div>' +
      '<div><label>Order total</label><p id="co-total" class="co-total">Choose a product to see the total.</p></div>' +
      '<button type="submit" class="btn btn-primary">Create order</button></form></details>' +
      (channelChart ? '<details class="mb"><summary>Channel overview</summary><div class="chart-grid">' + channelChart + '</div></details>' : '') +
      savedViewsBar('orders') +
      '<div class="toolbar mx-tabs-bar"><div class="chips mx-tabs" role="group" aria-label="Filter orders by status">' +
      statuses.map(function (s) {
        return '<button type="button" class="chip mx-tab' + (ui.orderFilter === s ? ' active' : '') + '" data-order-filter="' + esc(s) + '" aria-pressed="' + (ui.orderFilter === s) + '">' +
          esc(s === 'all' ? 'All orders' : label(s)) + ' <span class="mx-tab-count">' + statusCount(s) + '</span></button>';
      }).join('') + '</div></div>' +
      (shown.length
        ? '<div class="table-wrap card-table mx-orders-table"><table><thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Payment</th><th class="num">Total</th><th></th></tr></thead><tbody>' +
          orderTableRows + '</tbody></table></div>' +
          '<div class="row-list mx-orders-cards">' + rows + '</div>' +
          pagerHtml('orders', orderPaged.page, shown.length)
        : emptyBox('No orders with this status.')) + orderDrawer;
  }
  function updateOrderTotal() {
    var el = $('co-total'); if (!el) return;
    var sel = $('co-product'), sizeSel = $('co-size'), qtyEl = $('co-qty');
    var product = sel && sel.value ? productById(sel.value) : null;
    if (!product) { el.textContent = 'Choose a product to see the total.'; return; }
    var price = product.price;
    var sizeRows = arr(product.sizes).filter(function (s) { return s && typeof s === 'object'; });
    var row = sizeRows.filter(function (s) { return sizeSel && s.size === sizeSel.value; })[0];
    if (row && row.price != null) price = row.price;
    var qty = Math.max(1, num(qtyEl && qtyEl.value) || 1);
    el.textContent = money(num(price) * qty) + ' (' + money(price) + ' × ' + qty + ')';
  }
  function fillOrderSizes() {
    var sel = $('co-product'), sizeSel = $('co-size');
    if (!sel || !sizeSel) return;
    if (!sel.value) { sizeSel.innerHTML = '<option value="">Choose product first</option>'; updateOrderTotal(); return; }
    var product = productById(sel.value);
    var sizeRows = arr(product && product.sizes).filter(function (s) { return s && typeof s === 'object'; });
    if (sizeRows.length) {
      sizeSel.innerHTML = sizeRows.map(function (s) {
        var price = s.price != null ? s.price : (product ? product.price : null);
        return '<option value="' + esc(s.size) + '">' + esc(s.size) +
          (price != null ? ' — ' + money(price) : '') + '</option>';
      }).join('');
      updateOrderTotal();
      return;
    }
    var sizes = productSizes(product);
    sizeSel.innerHTML = sizes.length
      ? sizes.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join('')
      : '<option value="">No sizes listed</option>';
    updateOrderTotal();
  }

  /* ---------- Inventory ---------- */
  function isLowStock(p) {
    if (!isVisible(p)) return false;
    var sizes = productSizes(p);
    return !sizes.length || sizes.some(function (size) { return sizeBalances(p, size).available <= 2; });
  }
  function stockHealthChart() {
    var h = Core.stockHealth(state);
    var rows = [
      { label: 'Out of stock (a size at zero)', value: h.out, display: String(h.out), color: '#9B2226', title: 'Out of stock (a size at zero): ' + h.out + ' products' },
      { label: 'Low (1–2)', value: h.low, display: String(h.low), color: '#856017', title: 'Low: ' + h.low + ' products' },
      { label: 'Healthy (3+)', value: h.healthy, display: String(h.healthy), color: '#1E6B3A', title: 'Healthy: ' + h.healthy + ' products' }
    ];
    if (h.needsConfirmation) rows.push({ label: 'Needs confirmation', value: h.needsConfirmation,
      display: String(h.needsConfirmation), color: '#C9A24B',
      title: 'Stock needs confirmation: ' + h.needsConfirmation + ' products' });
    var chart = chartCard('Stock health',
      'Visible products by worst size available (product counts, never total units)' +
        (h.needsConfirmation ? ' · recorded figures needing confirmation are excluded from Healthy' : '') +
        (h.hidden ? ' · ' + h.hidden + ' hidden products excluded' : '') + '.',
      svgHBars(rows),
      'Stock health: out of stock ' + h.out + ', low ' + h.low + ', healthy ' + h.healthy +
        (h.needsConfirmation ? ', needs confirmation ' + h.needsConfirmation : '') +
        ' of ' + h.total + ' visible products.',
      ['Bucket', 'Products'],
      rows.map(function (r) { return '<tr><td>' + esc(r.label) + '</td><td class="num">' + r.value + '</td></tr>'; }));
    var lowest = '<div class="card"><h3>Lowest stock</h3>' +
      (h.lowest.length ? '<ul class="timeline">' + h.lowest.map(function (r) {
        return '<li><button type="button" class="chip" data-low-product="' + esc(r.productId) + '" data-low-name="' + esc(r.name) + '">' +
          esc(r.name) + '</button> size ' + esc(r.size || '—') + ' · ' + r.available + ' available</li>';
      }).join('') + '</ul>' : '<p class="muted">No visible products.</p>') + '</div>';
    return '<div class="chart-grid">' + chart + lowest + '</div>';
  }
  function incomingForProduct(productId) {
    var map = {};
    try { map = Core.incomingBySize(state); } catch (e) { map = {}; }
    return Object.keys(map).filter(function (k) { return k.indexOf(productId + '|') === 0; })
      .reduce(function (n, k) { return n + map[k]; }, 0);
  }
  function viewInventory() {
    var q = ui.invSearch.trim().toLowerCase();
    var flagged = stockFlaggedIds();
    var rows = arr(state.products).map(function (p) { return { p: p, s: stockOf(p) }; })
      .filter(function (r) {
        if (ui.invConfirmOnly && !flagged[r.p.id]) return false;
        if (ui.invLowOnly && !isLowStock(r.p)) return false;
        if (q && (String(r.p.name) + ' ' + String(r.p.category || '') + ' ' + displayCategory(r.p.category)).toLowerCase().indexOf(q) === -1) return false;
        return true;
      });
    var invTotals = rows.reduce(function (t, r) {
      /* Flagged figures need confirmation: never sum them into Available. */
      if (flagged[r.p.id]) t.flagged += 1; else t.available += r.s.available;
      t.reserved += r.s.reserved; t.quarantine += r.s.quarantine;
      if (isLowStock(r.p)) t.low += 1;
      return t;
    }, { available: 0, reserved: 0, quarantine: 0, low: 0, flagged: 0 });
    var invDetail = '';
    var paged = pageSlice(rows, ui.invPage);
    ui.invPage = paged.page;
    var body = paged.items.map(function (r) {
      var p = r.p, s = r.s, open = ui.expandedInv === p.id;
      var flag = flagged[p.id];
      var html = '<tr data-row-id="' + esc(p.id) + '"><td data-label="Product"><strong>' + esc(p.name) + '</strong>' +
        (flag ? ' ' + badge('Stock needs confirmation', 'warn') : (isLowStock(p) ? ' ' + badge('Out / low stock', 'warn') : '')) + '</td>' +
        '<td data-label="Category">' + esc(displayCategory(p.category)) + '</td>' +
        (flag
          ? '<td data-label="Available" class="num" title="Recorded figure needs confirmation">—</td><td data-label="Reserved" class="num">' + s.reserved + '</td><td data-label="Damaged / quarantine" class="num">' + s.quarantine + '</td><td data-label="On hand" class="num" title="Recorded figure needs confirmation">—</td>'
          : '<td data-label="Available" class="num">' + s.available + '</td><td data-label="Reserved" class="num">' + s.reserved + '</td><td data-label="Damaged / quarantine" class="num">' + s.quarantine + '</td><td data-label="On hand" class="num">' + s.onHand + '</td>') +
        '<td data-label="Incoming (PO)" class="num" title="Ordered on purchase orders, not yet received — never counted as available">' +
        incomingForProduct(p.id) + '</td>' +
        '<td data-label=""><button type="button" class="btn btn-ghost btn-sm" data-toggle-inv="' + esc(p.id) + '" aria-expanded="' + open + '">' + (open ? 'Hide' : 'Sizes & ledger') + '</button></td></tr>';
      if (open) {
        var sizes = productSizes(p);
        var ledger = arr(state.ledger).filter(function (e) { return e.productId === p.id; }).slice(-10).reverse();
        invDetail = '<section class="card mx-inv-detail"><h3>' + esc(p.name) + '</h3><div class="detail flush">' +
          (flag ? '<p class="note"><strong>Stock needs confirmation.</strong> The recorded figure for this product (' +
            flag.sizes.map(function (x) { return 'size ' + esc(x.size) + ': ' + num(x.available).toLocaleString('en-IN'); }).join(' · ') +
            ') looks incorrect, so it is excluded from stock-health totals until the actual stock is confirmed. The catalogue figure has not been changed.</p>' : '') +
          '<h3>Stock by size</h3>' + (sizes.length
            ? '<div class="table-wrap mx-size-matrix"><table><thead><tr><th>Size</th><th class="num">Available</th><th class="num">Reserved</th><th class="num">Damaged / quarantine</th><th class="num">On hand</th></tr></thead><tbody>' +
              sizes.map(function (size) {
                var b = sizeBalances(p, size);
                return '<tr><td>' + esc(size) + (b.available <= 2 ? ' ' + badge('Low', 'warn') : '') +
                  '</td><td class="num' + (b.available <= 2 ? ' mx-low' : '') + '">' + b.available +
                  '</td><td class="num">' + b.reserved + '</td><td class="num">' + b.quarantine +
                  '</td><td class="num">' + b.onHand + '</td></tr>';
              }).join('') + '</tbody></table></div>'
            : '<p class="muted">No sizes listed for this product.</p>') +
          '<h3 class="mt">Recent ledger entries</h3>' + (ledger.length
            ? '<ul class="timeline">' + ledger.map(function (e) {
                return '<li>' + esc(label(e.type || e.event || 'Movement')) + ' · size ' + esc(e.size || '—') + ' · qty ' + esc(e.qty != null ? e.qty : (e.quantity != null ? e.quantity : '—')) +
                  (e.note ? ' · ' + esc(e.note) : '') + ((e.at || e.createdAt) ? ' <span class="muted small">· ' + fmtDate(e.at || e.createdAt) + '</span>' : '') + '</li>';
              }).join('') + '</ul>'
            : '<p class="muted">No ledger entries for this product yet.</p>') +
          '<h3 class="mt">Adjust stock</h3>' +
          '<form class="form-grid" data-adjust-form="' + esc(p.id) + '">' +
          '<div><label>Size</label><select name="size" required>' + sizes.map(function (size) { return '<option value="' + esc(size) + '">' + esc(size) + '</option>'; }).join('') + '</select></div>' +
          '<div><label>Adjustment type</label><select name="type"><option value="receiving">Receiving (new stock in)</option><option value="adjustment_in">Adjustment in</option><option value="adjustment_out">Adjustment out</option><option value="damage">Damage</option><option value="quarantine">Move to quarantine</option><option value="release_quarantine">Release from quarantine</option></select></div>' +
          '<div><label>Quantity</label><input name="qty" type="number" min="1" step="1" value="1" required></div>' +
          '<div><label>Reason (required)</label><input name="note" type="text" required placeholder="Reason for adjustment"></div>' +
          '<button type="submit" class="btn btn-primary">Apply adjustment</button></form>' +
          '</div></section>';
      }
      return html;
    }).join('');
    return pageHead('Inventory', 'Stock balances from the ledger.') + savedViewsBar('inventory') +
      '<details class="card mb stock-health"><summary>Stock health &amp; lowest stock <span class="chev" aria-hidden="true">▾</span></summary>' +
      stockHealthChart() + '</details>' +
      '<div class="toolbar"><div class="grow"><label class="sr-only" for="inv-search">Search inventory</label>' +
      '<input id="inv-search" type="search" placeholder="Search product or category…" value="' + esc(ui.invSearch) + '"></div>' +
      '<button type="button" class="chip' + (ui.invLowOnly ? ' active' : '') + '" id="inv-low" aria-pressed="' + ui.invLowOnly + '">Out / low stock only (a size at 2 or less)</button>' +
      '<button type="button" class="chip' + (ui.invConfirmOnly ? ' active' : '') + '" id="inv-confirm" aria-pressed="' + ui.invConfirmOnly + '">Stock to confirm only</button></div>' +
      '<div class="mx-matrix" role="group" aria-label="Stock totals for shown products">' +
      [['Available', invTotals.available], ['Reserved', invTotals.reserved],
       ['Damaged / quarantine', invTotals.quarantine], ['Low-stock products', invTotals.low]]
        .map(function (c) {
          return '<div class="mx-matrix-cell"><span class="mx-matrix-num">' + c[1] + '</span>' +
            '<span class="mx-matrix-label">' + c[0] + '</span></div>';
        }).join('') +
      '<p class="muted small mx-matrix-note">Totals across ' + rows.length + ' shown product(s); available excludes reserved and damaged/quarantine stock' +
      (invTotals.flagged ? ' and ' + invTotals.flagged + ' product(s) whose recorded stock needs confirmation' : '') + '.</p></div>' +
      (rows.length
        ? '<div class="table-wrap card-table mx-inv-table"><table><thead><tr><th>Product</th><th>Category</th><th class="num">Available</th><th class="num">Reserved</th><th class="num">Damaged / quarantine</th><th class="num">On hand</th><th class="num">Incoming (PO)</th><th></th></tr></thead><tbody>' + body + '</tbody></table></div>' +
          '<div class="row-list mx-inv-cards">' + paged.items.map(function (r) {
            var p = r.p, s = r.s, flag = flagged[p.id];
            return '<article class="row-card mx-inv-card" data-row-id="' + esc(p.id) + '">' +
              '<div class="row-head"><div><strong>' + esc(p.name) + '</strong>' +
              (flag ? ' ' + badge('Stock needs confirmation', 'warn') : (isLowStock(p) ? ' ' + badge('Out / low stock', 'warn') : '')) +
              '<div class="muted small">' + esc(displayCategory(p.category)) + ' · incoming (PO) ' + incomingForProduct(p.id) + '</div></div>' +
              '<button type="button" class="btn btn-ghost btn-sm" data-toggle-inv="' + esc(p.id) + '" aria-expanded="' + (ui.expandedInv === p.id) + '">' +
              (ui.expandedInv === p.id ? 'Hide' : 'Sizes & ledger') + '</button></div>' +
              '<div class="mx-stock-grid">' +
              '<div><span class="mx-stock-num">' + (flag ? '—' : s.available) + '</span><span class="mx-stock-label">Available</span></div>' +
              '<div><span class="mx-stock-num">' + s.reserved + '</span><span class="mx-stock-label">Reserved</span></div>' +
              '<div><span class="mx-stock-num">' + s.quarantine + '</span><span class="mx-stock-label">Damaged / quarantine</span></div>' +
              '<div><span class="mx-stock-num">' + (flag ? '—' : s.onHand) + '</span><span class="mx-stock-label">On hand</span></div>' +
              '</div></article>';
          }).join('') + '</div>' +
          pagerHtml('inventory', ui.invPage, rows.length) + invDetail
        : emptyBox('No products match this inventory filter.'));
  }

  /* ---------- Finance ---------- */
  function viewFinance() {
    var f = Core.financeSummary(state);
    var missing = arr(f.missingCosts);
    var honesty = missing.length
      ? '<p class="note"><strong>Contribution incomplete</strong> — missing cost categories: ' + esc(missing.join(', ')) +
        '. Sales are not profit; do not read contribution as final until real costs are recorded.</p>'
      : '<p class="note"><strong>Contribution not verified complete</strong> — both cost categories have entries, but amounts and coverage are not verified (no per-order product cost recorded), so contribution is not confirmed profit.</p>';
    var exceptions = Core.paymentExceptionOrders(state);
    var exceptionRows = exceptions.map(function (o) {
      var cust = customerById(o.customerId);
      var action = '';
      if (o.paymentMethod === 'COD' && o.status === 'delivered' && o.paymentStatus !== 'collected') {
        action = '<button type="button" class="btn btn-primary btn-sm" data-order-action="collect_cod" data-order-id="' + esc(o.id) + '">Collect COD</button>';
      } else if (o.paymentMethod === 'Prepaid' && /pending|failed/.test(norm(o.paymentStatus))) {
        action = '<button type="button" class="btn btn-primary btn-sm" data-order-action="capture_prepaid" data-order-id="' + esc(o.id) + '">Mark prepaid received</button>';
      }
      return '<article class="row-card" data-row-id="' + esc(o.id) + '"><div class="row-head"><div><span class="row-title">' + esc(o.id) + '</span> ' +
        statusBadge(o.status) + demoBadge(o) + ' ' + badge(label(o.paymentMethod) + ' · ' + label(o.paymentStatus), 'bad') +
        '<div class="muted small">' + esc(cust ? cust.name : 'Unknown customer') + ' · ' + fmtDate(o.createdAt) + '</div></div>' +
        '<div><strong>' + money(o.total) + '</strong> ' + action +
        ' <button type="button" class="btn btn-ghost btn-sm" data-open-order="' + esc(o.id) + '">Open order</button></div></div></article>';
    }).join('');

    var coll = Core.collectionSeries(state, 14);
    var collTotal = coll.reduce(function (n, d) { return n + d.total; }, 0);
    var collectionChart = collTotal ? chartCard('Collections — last 14 days',
      'Prepaid captured and COD collected, by payment date.',
      svgBars(coll.map(function (d) {
        return { label: shortDate(d.date), parts: [
          { value: d.prepaid, color: '#5C1A24', title: fmtDate(d.date) + ' prepaid: ' + money(d.prepaid) },
          { value: d.cod, color: '#C9A24B', title: fmtDate(d.date) + ' COD collected: ' + money(d.cod) }
        ] };
      }), { moneyAxis: true, labelEvery: 2 }),
      'Collections last 14 days total ' + money(collTotal) + '.',
      ['Date', 'Prepaid', 'COD collected'],
      coll.map(function (d) {
        return '<tr><td>' + fmtDate(d.date) + '</td><td class="num">' + money(d.prepaid) + '</td><td class="num">' + money(d.cod) + '</td></tr>';
      }),
      '<div class="chart-legend"><span><span class="swatch" style="background:#5C1A24"></span>Prepaid</span>' +
      '<span><span class="swatch" style="background:#C9A24B"></span>COD collected</span></div>')
      : '<div class="card chart-card"><h3>Collections — last 14 days</h3>' + emptyBox('No collections recorded in the last 14 days yet.') + '</div>';

    var position = [
      { label: 'Collected', value: f.collectedTotal, color: '#1E6B3A' },
      { label: 'COD pending', value: f.codPendingCourier, color: '#856017' },
      { label: 'Refunds pending', value: f.refundsPending, color: '#9B2226' },
      { label: 'Credit outstanding', value: f.storeCreditOutstanding, color: '#7A2434' },
      { label: 'Expenses', value: f.expensesTotal, color: '#6E5F58' }
    ];
    var positionChart = chartCard('Money position',
      'Where the money stands now. These are separate figures, not parts of one whole.',
      svgHBars(position.map(function (r) {
        return { label: r.label, value: r.value, display: money(r.value), color: r.color,
          title: r.label + ': ' + money(r.value) };
      })),
      'Money position: ' + position.map(function (r) { return r.label + ' ' + money(r.value); }).join(', ') + '.',
      ['Item', 'Amount'],
      position.map(function (r) { return '<tr><td>' + esc(r.label) + '</td><td class="num">' + money(r.value) + '</td></tr>'; }));

    var compact = [
      ['Vendor payables (received goods)', f.vendorPayableTotal || 0],
      ['Purchase payments recorded', f.purchasePaymentsTotal || 0],
      ['COD shortfall recorded', f.codShortfallTotal || 0],
      ['Cash retained', f.cashRetained]
    ];
    var payments = arr(state.payments).slice().reverse();
    var expenses = arr(state.expenses).slice().reverse();
    return pageHead('Finance', 'Money in, money out.' + sampleMixNote(['orders', 'payments', 'expenses', 'credits'])) +
      '<section class="section" id="payment-exceptions"><h3>Payment exceptions (' + exceptions.length + ')</h3>' +
      (exceptions.length ? '<div class="row-list">' + exceptionRows + '</div>'
        : emptyBox('No payment exceptions. Every non-cancelled order payment is settled or awaiting delivery.')) + '</section>' +
      '<div class="mx-fin-grid">' +
      '<section class="card mx-fin-panel"><h3 class="mx-fin-title">Sales — demand</h3>' +
      '<div class="stat-label">Gross order value</div><div class="stat-num">' + money(f.grossOrderValue) + '</div>' +
      '<dl class="mx-fin-rows"><div><dt>Delivered order value</dt><dd>' + money(f.deliveredOrderValue) + '</dd></div></dl>' +
      '<p class="muted small">Non-cancelled order totals, incl. unpaid COD. Not collected cash, not profit.</p></section>' +
      '<section class="card mx-fin-panel"><h3 class="mx-fin-title">Collected — cash in</h3>' +
      '<div class="stat-label">Total collected</div><div class="stat-num">' + money(f.collectedTotal) + '</div>' +
      '<dl class="mx-fin-rows">' +
      '<div><dt>Prepaid collected</dt><dd>' + money(f.gatewayCollected) + '</dd></div>' +
      '<div><dt>COD collected</dt><dd>' + money(f.codCollected) + '</dd></div>' +
      '<div><dt>COD pending</dt><dd>' + money(f.codPendingCourier) + '</dd></div>' +
      '<div><dt class="mx-fin-sub">in transit / delivered uncollected</dt><dd>' + money(f.codInTransit || 0) + ' / ' + money(f.codDeliveredUncollected || 0) + '</dd></div>' +
      '<div><dt>Refunds pending (' + (f.refundsPendingCount || 0) + (f.oldestRefundAgeDays ? ', oldest ' + f.oldestRefundAgeDays + 'd' : '') + ')</dt><dd>' + money(f.refundsPending) + '</dd></div></dl></section>' +
      '<section class="card mx-fin-panel mx-fin-profit"><h3 class="mx-fin-title">Profit — incomplete</h3>' +
      '<div class="stat-label">Contribution (not profit)</div><div class="stat-num">' + money(f.contribution) + '</div>' +
      '<dl class="mx-fin-rows">' +
      '<div><dt>Expenses recorded</dt><dd>' + money(f.expensesTotal) + '</dd></div>' +
      '<div><dt>Store credit outstanding</dt><dd>' + money(f.storeCreditOutstanding) + '</dd></div></dl>' +
      '<p class="muted small">Cash retained (collected − refunds paid/pending) − expenses − store credit issued (outstanding + redeemed).</p>' +
      honesty + '</section></div>' +
      '<div class="compact-strip">' + compact.map(function (c) {
        return '<div class="card"><div class="stat-label">' + esc(c[0]) + '</div><div class="stat-num small-num">' + money(c[1]) + '</div></div>';
      }).join('') + '</div>' +
      '<div class="chart-grid">' + collectionChart + positionChart + '</div>' +
      financeCodSection() +
      '<section class="section"><h3>Payments</h3>' + (payments.length
        ? '<div class="table-wrap card-table"><table><thead><tr><th>Payment</th><th>Order</th><th>Method</th><th>Status</th><th class="num">Amount</th><th>When</th></tr></thead><tbody>' +
          payments.map(function (pay) {
            return '<tr><td data-label="Payment">' + esc(pay.id || '—') + demoBadge(pay) + '</td><td data-label="Order">' + esc(pay.orderId || '—') +
              '</td><td data-label="Method">' + esc(label(pay.method || pay.paymentMethod)) + '</td><td data-label="Status">' + statusBadge(pay.status) + (pay.status === 'refund_pending' ? ' <button type="button" class="btn btn-ghost btn-sm" data-record-refund="' + esc(pay.id) + '">Record refund sent</button>' : '') +
              '</td><td data-label="Amount" class="num">' + money(pay.amount) + '</td><td data-label="When">' + fmtDate(pay.at || pay.createdAt || pay.date) + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : emptyBox('No payments recorded yet.')) + '</section>' +
      '<section class="section"><h3>Expenses</h3>' +
      '<form id="add-expense" class="form-grid card mb">' +
      '<div><label for="exp-label">Label</label><input id="exp-label" required placeholder="e.g. Packaging material"></div>' +
      '<div><label for="exp-amount">Amount (₹)</label><input id="exp-amount" type="number" min="1" step="1" required></div>' +
      '<div><label for="exp-category">Category</label><select id="exp-category"><option>Product cost</option><option>Ad spend</option><option>Operations</option><option>Packaging</option><option>Shipping</option><option>Marketing</option><option>Rent</option><option>Other</option></select></div>' +
      '<button type="submit" class="btn btn-primary">Add expense</button></form>' +
      (expenses.length
        ? '<div class="table-wrap card-table"><table><thead><tr><th>Label</th><th>Category</th><th class="num">Amount</th><th>When</th></tr></thead><tbody>' +
          expenses.map(function (e) {
            return '<tr><td data-label="Label">' + esc(e.label) + demoBadge(e) + '</td><td data-label="Category">' + esc(label(e.category)) +
              '</td><td data-label="Amount" class="num">' + money(e.amount) + '</td><td data-label="When">' + fmtDate(e.at || e.createdAt || e.date) + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : emptyBox('No expenses recorded yet.')) + '</section>';
  }

  function financeCodSection() {
    var cod = [];
    try { cod = Core.codRemittancePending(state); } catch (e) { cod = []; }
    var f = Core.financeSummary(state);
    var total = cod.reduce(function (n, r) { return n + r.amount; }, 0);
    var payable = 0;
    try { payable = Core.purchaseSummary(state).payableTotal; } catch (e) { payable = 0; }
    return '<section class="section"><h3>COD cash pending (' + cod.length + ' orders, ' + money(total) + ')</h3>' +
      '<p class="muted small">This list adds up to the COD pending figure above (' + money(f.codPendingCourier) +
      ' = in transit ' + money(f.codInTransit || 0) + ' + delivered, cash not collected ' +
      money(f.codDeliveredUncollected || 0) +
      '). Vendor payables on sample purchase orders: ' + money(payable) + '.</p>' +
      (cod.length ? '<div class="row-list">' + cod.map(function (r) {
        var cust = customerById(r.order.customerId);
        var bucket = r.bucket === 'delivered-uncollected'
          ? 'Delivered — cash not collected' : 'In transit with courier';
        var shipmentText = r.shipment
          ? 'shipment ' + esc(r.shipment.status) + (r.shipment.awb ? ' · ' + esc(r.shipment.awb) : '')
          : 'no shipment record';
        return '<article class="row-card"><div class="row-head"><div>' +
          '<span class="row-title">' + esc(r.order.id) + '</span> ' + statusBadge(r.order.status) + demoBadge(r.order) +
          '<div class="muted small">' + esc(cust ? cust.name : '') + ' · ' + bucket + ' · ' +
          shipmentText + '</div></div>' +
          '<div><strong>' + money(r.amount) + '</strong> ' +
          '<button type="button" class="btn btn-ghost btn-sm" data-go-module="shipping">Open Shipping</button></div></div></article>';
      }).join('') + '</div>' : emptyBox('No COD cash pending.')) + '</section>';
  }

  /* ---------- Returns ---------- */
  function returnAgeDays(r) {
    var a = Date.parse(String(r.requestedAt).slice(0, 10) + 'T00:00:00Z');
    var b = Date.parse(String(state.today).slice(0, 10) + 'T00:00:00Z');
    return isNaN(a) || isNaN(b) ? null : Math.round((b - a) / 86400000);
  }
  function viewReturns() {
    var allReturns = arr(state.returns).slice().reverse();
    var pendingList = allReturns.filter(function (r) { return r.status === 'pending_inspection'; });
    var overdueList = pendingList.filter(function (r) { var a = returnAgeDays(r); return a !== null && a > 2; });
    var returns = ui.returnFilter === 'pending' ? pendingList
      : ui.returnFilter === 'overdue' ? overdueList : allReturns;
    var credits = arr(state.credits).slice().reverse();
    var rows = returns.map(function (r) {
      var cust = customerById(r.customerId);
      var pending = !/approved|rejected|completed|closed|resolved/.test(norm(r.status));
      return '<article class="row-card" data-row-id="' + esc(r.id) + '"><div class="row-head"><div><span class="row-title">' + esc(r.id) + '</span> ' + statusBadge(r.status) + demoBadge(r) +
        '<div class="muted small">Order ' + esc(r.orderId) + ' · ' + esc(cust ? cust.name : 'Unknown customer') + ' · requested ' + fmtDate(r.requestedAt) + '</div></div>' +
        '<div>' + (r.creditAmount != null ? '<strong>' + money(r.creditAmount) + '</strong> ' + (pending ? 'expected store credit if approved' : 'store credit') : '') +
        (r.disposition ? ' ' + badge(label(r.disposition)) : '') + '</div></div>' +
        (arr(r.items).length ? '<ul class="timeline">' + arr(r.items).map(function (it) {
          return '<li>' + esc(it.name || (productById(it.productId) || {}).name || it.productId) + ' · size ' + esc(it.size) + ' · qty ' + num(it.qty) + '</li>';
        }).join('') + '</ul>' : '') +
        returnOpsHtml(r) +
        (pending && (isOwnerRole() || currentRole() === 'warehouse') ? '<div class="actions">' +
          '<button type="button" class="btn btn-primary btn-sm" data-inspect="approve" data-disposition="restock" data-return-id="' + esc(r.id) + '">Approve &amp; restock</button>' +
          '<button type="button" class="btn btn-gold btn-sm" data-inspect="approve" data-disposition="quarantine" data-return-id="' + esc(r.id) + '">Approve, don’t restock (damaged)</button>' +
          '<button type="button" class="btn btn-danger btn-sm" data-inspect="reject" data-disposition="" data-return-id="' + esc(r.id) + '">Reject return</button>' +
          '<span class="muted small">Restock puts the item back on sale; don’t-restock keeps damaged items out of stock. Either way store credit is issued.</span></div>'
          : pending ? '<p class="muted small mt">Return inspection is warehouse/owner only.</p>'
          : '<p class="muted small mt">Inspection decided — no further action on this return.</p>') +
        '</article>';
    }).join('');
    var exchangeDays = (state.settings && state.settings.exchangeDays != null) ? state.settings.exchangeDays : 7;
    var filterChips = [['all', 'All returns (' + allReturns.length + ')'],
      ['pending', 'Pending inspection (' + pendingList.length + ')'],
      ['overdue', 'Overdue (' + overdueList.length + ')']].map(function (f) {
      return '<button type="button" class="chip' + (ui.returnFilter === f[0] ? ' active' : '') +
        '" data-return-filter="' + f[0] + '">' + esc(f[1]) + '</button>';
    }).join('');
    return pageHead('Returns & Exchange', exchangeDays + '-day exchange · store credit on approval.' + sampleMixNote(['returns', 'credits'])) +
      savedViewsBar('returns') +
      '<div class="toolbar"><div class="chips" role="group" aria-label="Filter returns">' + filterChips + '</div>' +
      '<span class="muted small">Pending ≤2 days: ' + (pendingList.length - overdueList.length) +
      ' · Overdue &gt;2 days: ' + overdueList.length + '</span></div>' +
      (returns.length ? '<div class="row-list">' + rows + '</div>'
        : emptyBox(ui.returnFilter === 'all' ? 'No returns yet. Create one from a delivered order.'
          : 'No returns in this filter.')) +
      '<section class="section"><h3>Store credits</h3>' + (credits.length
        ? '<div class="table-wrap card-table"><table><thead><tr><th>Credit</th><th>Customer</th><th class="num">Issued</th><th class="num">Balance</th><th>Status</th><th>Validity</th><th>Redeem against unpaid order</th></tr></thead><tbody>' +
          credits.map(function (cr) {
            var cust = customerById(cr.customerId);
            var balance = Core.creditBalanceOf(state, cr);
            var expired = cr.expiresAt && String(cr.expiresAt) < String(state.today);
            var eligible = arr(state.orders).filter(function (o) {
              return o.customerId === cr.customerId && o.status !== 'cancelled' &&
                o.paymentStatus !== 'paid' && o.paymentStatus !== 'collected' &&
                num(o.total) - num(o.creditApplied) > 0;
            });
            var redeem = isOwnerRole() && balance > 0 && eligible.length
              ? '<form class="price-edit" data-redeem-form="' + esc(cr.id) + '">' +
                '<label class="sr-only">Order for credit ' + esc(cr.id) + '</label><select name="orderId">' +
                eligible.map(function (o) {
                  return '<option value="' + esc(o.id) + '">' + esc(o.id) + ' · due ' + money(num(o.total) - num(o.creditApplied)) + '</option>';
                }).join('') + '</select>' +
                '<label class="sr-only">Amount for credit ' + esc(cr.id) + '</label>' +
                '<input name="amount" type="number" min="1" step="1" max="' + balance + '" value="' + balance + '" required>' +
                '<button type="submit" class="btn btn-ghost btn-sm">Redeem</button></form>'
              : '<span class="muted small">' + (balance <= 0 ? 'No balance left' : 'No unpaid order for this customer') + '</span>';
            return '<tr><td data-label="Credit">' + esc(cr.id || '—') + demoBadge(cr) + '</td><td data-label="Customer">' + esc(cust ? cust.name : (cr.customerId || '—')) +
              '</td><td data-label="Issued" class="num">' + money(cr.amount) + '</td><td data-label="Balance" class="num">' + money(balance) +
              '</td><td data-label="Status">' + statusBadge(expired && balance === 0 ? 'expired' : (cr.status || 'issued')) +
              '</td><td data-label="Validity">To be confirmed by owner</td><td data-label="Redeem">' + redeem + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : emptyBox('No store credits issued yet.')) + '</section>';
  }

  /* ---------- Customers ---------- */
  function customerOrders(id) { return arr(state.orders).filter(function (o) { return o.customerId === id; }); }
  function customerPayments(cust) {
    var direct = arr(state.payments).filter(function (p) { return p.customerId === cust.id; });
    if (direct.length) return direct;
    var ids = customerOrders(cust.id).map(function (o) { return o.id; });
    return arr(state.payments).filter(function (p) { return ids.indexOf(p.orderId) !== -1; });
  }
  function totalSpent(cust) {
    return Core.customerSummary(state, cust.id).netSpent;
  }

  function viewCustomers() {
    var customers = arr(state.customers);
    var segments = Core.segmentSummary(state);
    var segByCustomer = Core.customerSegments(state).byCustomer;
    var consent = Core.consentSummary(state);
    var filter = ui.segmentFilter || 'all';
    var shown = customers.filter(function (c) {
      return filter === 'all' || (segByCustomer[c.id] || []).indexOf(filter) !== -1;
    });
    var segmentCards = '<div class="grid grid-cards segment-grid mx-seg">' + segments.map(function (s) {
      return '<button type="button" class="card' + (filter === s.key ? ' card-active' : '') +
        '" data-segment-filter="' + esc(s.key) + '" aria-pressed="' + (filter === s.key) + '" title="' + esc(s.label + ': ' + s.rule + ' · Collected ' + money(s.collectedRevenue)) + '">' +
        '<div class="stat-label">' + esc(s.label) + '</div><div class="stat-num">' + s.count + '</div>' +
        '<div class="stat-hint">' + esc(s.rule) + '<br>Collected ' + money(s.collectedRevenue) + '</div></button>';
    }).join('') + '</div>' +
      '<p class="muted small segment-note">Segments computed live. ' +
      consent.marketing + ' of ' + consent.customers + ' have marketing consent; ' +
      consent.withdrawn + ' withdrew it.</p>';
    var custCards = shown.length ? '<div class="row-list mx-cust-cards">' + shown.map(function (c) {
      var sum = Core.customerSummary(state, c.id);
      return '<article class="row-card mx-cust-card" data-row-id="' + esc(c.id) + '">' +
        '<div class="row-head"><div><strong>' + esc(c.name) + '</strong>' + demoBadge(c) +
        '<div class="muted small">' + esc(c.phone || '—') + ' · ' + esc(c.city || '—') + '</div></div>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-customer="' + esc(c.id) + '">View 360</button></div>' +
        '<div class="mx-stock-grid">' +
        '<div><span class="mx-stock-num">' + customerOrders(c.id).length + '</span><span class="mx-stock-label">Orders</span></div>' +
        '<div><span class="mx-stock-num">' + money(sum.netSpent) + '</span><span class="mx-stock-label">Net paid</span></div>' +
        '<div><span class="mx-stock-num">' + money(sum.creditOutstanding) + '</span><span class="mx-stock-label">Credit balance</span></div>' +
        '</div></article>';
    }).join('') + '</div>' : '';
    var list = shown.length
      ? '<div class="table-wrap card-table mx-cust-table"><table><thead><tr><th>Customer</th><th>Phone</th><th>City</th><th>Segments</th><th class="num">Orders</th><th class="num">Net paid</th><th class="num">Credit balance</th><th></th></tr></thead><tbody>' +
        shown.map(function (c) {
          var sum = Core.customerSummary(state, c.id);
          var segs = (segByCustomer[c.id] || []).map(function (k) {
            var def = segments.filter(function (s) { return s.key === k; })[0];
            return badge(def ? def.label : label(k));
          }).join(' ');
          return '<tr data-row-id="' + esc(c.id) + '"><td data-label="Customer"><strong>' + esc(c.name) + '</strong>' + demoBadge(c) +
            '<div class="muted small">Since ' + fmtDate(c.joined) + ' · source ' + esc(label(c.leadSource || 'not recorded')) + '</div></td>' +
            '<td data-label="Phone">' + esc(c.phone || '—') + '</td>' +
            '<td data-label="City">' + esc(c.city || '—') + '</td>' +
            '<td data-label="Segments">' + (segs || '<span class="muted small">—</span>') + '</td>' +
            '<td data-label="Orders" class="num">' + customerOrders(c.id).length + '</td>' +
            '<td data-label="Net paid" class="num">' + money(sum.netSpent) + '</td>' +
            '<td data-label="Credit balance" class="num">' + money(sum.creditOutstanding) + '</td>' +
            '<td data-label=""><button type="button" class="btn btn-ghost btn-sm" data-customer="' + esc(c.id) + '">View 360</button></td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<p class="muted small">Net paid = paid/collected − refunds pending − store credit still outstanding. Showing ' +
        shown.length + ' of ' + customers.length + ' customers' +
        (filter !== 'all' ? ' in this segment. <button type="button" class="chip" data-segment-filter="all">Show all</button>' : '.') + '</p>'
      : emptyBox('No customers in this segment.');
    var detail = '';
    var cust = ui.selectedCustomer ? customerById(ui.selectedCustomer) : null;
    if (cust) {
      var profile = Core.customer360(state, cust.id);
      var segBadges = profile.segments.map(function (k) {
        var def = segments.filter(function (s) { return s.key === k; })[0];
        return badge(def ? def.label : label(k), 'ok');
      }).join(' ');
      detail = '<section class="section card mx-profile" id="customer-360"><div class="row-head"><h3>' +
        esc(cust.name) + ' — Customer 360' + demoBadge(cust) + '</h3>' +
        '<button type="button" class="btn btn-ghost btn-sm" id="close-customer">Close</button></div>' +
        (segBadges ? '<p>' + segBadges + '</p>' : '') +
        '<dl class="kv"><div><dt>Phone</dt><dd>' + esc(cust.phone || '—') + '</dd></div>' +
        '<div><dt>Instagram</dt><dd>' + esc(cust.instagramHandle || '—') + '</dd></div>' +
        '<div><dt>City</dt><dd>' + esc(cust.city || '—') + '</dd></div>' +
        '<div><dt>Customer since</dt><dd>' + fmtDate(cust.joined) + '</dd></div>' +
        '<div><dt>Lead source</dt><dd>' + esc(label(profile.leadSource || 'not recorded')) + '</dd></div>' +
        '<div><dt>Marketing consent</dt><dd>' + (profile.consent.marketing ? 'Given' : 'Not given') +
        (profile.consent.source ? ' · ' + esc(profile.consent.source) : '') +
        (profile.consent.date ? ' · ' + fmtDate(profile.consent.date) : '') +
        (profile.consent.withdrawnDate ? ' · withdrawn ' + fmtDate(profile.consent.withdrawnDate) : '') + '</dd></div>' +
        '<div><dt>WhatsApp consent</dt><dd>' + (profile.consent.whatsapp ? 'Given' : 'Not given') + '</dd></div>' +
        '<div><dt>Orders</dt><dd>' + profile.ordersCount + ' (' + profile.openOrders + ' open)</dd></div>' +
        '<div><dt>Average order</dt><dd>' + money(profile.aov) + '</dd></div>' +
        '<div><dt>Last order</dt><dd>' + fmtDate(profile.lastOrderDate) + '</dd></div>' +
        '<div><dt>Paid / collected</dt><dd>' + money(profile.summary.paidCollected) + '</dd></div>' +
        '<div><dt>Refunds pending</dt><dd>' + money(profile.summary.refundsPending) + '</dd></div>' +
        '<div><dt>Store credit outstanding</dt><dd>' + money(profile.creditBalance) + '</dd></div>' +
        '<div><dt>Net paid</dt><dd>' + money(profile.summary.netSpent) + '</dd></div>' +
        '<div><dt>Returns</dt><dd>' + profile.returnsCount + ' (' + profile.returnRatePct + '% of orders)</dd></div></dl>' +
        '<p class="muted small">Net paid = paid/collected − refunds pending − store credit outstanding. Cash on Delivery counts only once collected.</p>' +
        (profile.sizesBought.length ? '<h3>Sizes bought</h3><p class="small">' +
          profile.sizesBought.map(function (s) { return esc(s.label) + ' × ' + s.qty; }).join(' · ') + '</p>' : '') +
        '<div class="actions">' +
        (['owner', 'manager', 'staff', 'sales', 'support'].indexOf(currentRole()) === -1 ? '' :
        (profile.consent.marketing
          ? '<button type="button" class="btn btn-sm btn-danger" data-consent-optout="' + esc(cust.id) + '">Record opt-out</button>'
          : '<button type="button" class="btn btn-sm btn-primary" data-consent-give="' + esc(cust.id) + '">Record marketing consent only</button>') +
        (profile.consent.whatsapp ? '' : '<button type="button" class="btn btn-sm btn-ghost" data-consent-whatsapp="' + esc(cust.id) + '">Record WhatsApp consent only</button>')) +
        '<button type="button" class="btn btn-sm btn-ghost" data-go-module="orders">Create order</button></div>' +
        '<form id="add-note" class="inline-form mt"><label class="sr-only" for="note-text">Add a note</label>' +
        '<input id="note-text" placeholder="Add a dated note about this customer…" required>' +
        '<button type="submit" class="btn btn-sm btn-primary">Add note</button></form>' +
        '<h3 class="mt">Order history</h3>' +
        (customerOrders(cust.id).length
          ? '<ul class="timeline">' + customerOrders(cust.id).slice()
              .sort(function (a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); })
              .map(function (o) {
                return '<li><strong>' + esc(o.id) + '</strong> ' + statusBadge(o.status) + demoBadge(o) +
                  ' <span class="muted small">' + fmtDate(o.createdAt) + ' · ' + money(o.total) + '</span> ' +
                  '<button type="button" class="btn btn-ghost btn-sm" data-open-order="' + esc(o.id) + '">Open order</button></li>';
              }).join('') + '</ul>'
          : '<p class="muted">No orders yet.</p>') +
        '<h3 class="mt">Full timeline</h3>' +
        (profile.timeline.length ? '<ul class="timeline">' + profile.timeline.slice().reverse().map(function (t) {
          return '<li><span class="muted small">' + fmtDate(t.date) + '</span> ' + badge(label(t.type)) +
            ' <strong>' + esc(t.title) + '</strong>' +
            (t.detail ? '<div class="muted small">' + esc(t.detail) + '</div>' : '') + '</li>';
        }).join('') + '</ul>' : '<p class="muted">No activity recorded yet.</p>') +
        '</section>';
    }
    return pageHead('Customers', 'Every customer, full history.' + sampleMixNote(['customers', 'orders'])) +
      segmentCards +
      '<div class="mx-crm-layout' + (detail ? ' mx-crm-open' : '') + '">' +
      '<div class="mx-crm-list">' + list + custCards + '</div>' + detail + '</div>';
  }

  /* ---------- Inbox ---------- */
  function viewInbox() {
    var chats = arr(state.chats).filter(function (c) { return ui.inboxFilter !== 'unread' || num(c.unread) > 0; });
    var selected = chats.filter(function (c) { return c.id === ui.selectedChat; })[0] || chats[0] || null;
    if (selected) ui.selectedChat = selected.id;
    var list = chats.length ? '<div class="chat-list">' + chats.map(function (ch) {
      var cust = customerById(ch.customerId);
      var last = arr(ch.messages).slice(-1)[0];
      return '<button type="button" class="card chat-item' + (selected && ch.id === selected.id ? ' active' : '') + '" data-chat="' + esc(ch.id) + '">' +
        '<div class="row-head"><strong>' + esc(cust ? cust.name : 'Unknown customer') + '</strong>' + demoBadge(ch) +
        (num(ch.unread) ? badge(num(ch.unread) + ' unread', 'warn') : '') + '</div>' +
        '<div class="muted small">' + esc(label(ch.channel)) + (ch.takeover ? ' · Human takeover on' : '') + '</div>' +
        (last ? '<div class="small">' + esc(String(last.text || '').slice(0, 90)) + '</div>' +
          (last.at ? '<div class="muted small">' + fmtDate(last.at) + '</div>' : '') : '') + '</button>';
    }).join('') + '</div>' : emptyBox('No conversations yet.');

    var pane = '';
    if (selected) {
      var cust2 = customerById(selected.customerId);
      var linked = selected.linkedOrderId ? orderById(selected.linkedOrderId) : null;
      pane = '<div class="card" id="chat-pane"><button type="button" class="btn btn-ghost btn-sm inbox-back" id="inbox-back">← All conversations</button>' +
        '<div class="row-head"><h3>' + esc(cust2 ? cust2.name : 'Conversation') + demoBadge(selected) + '</h3>' +
        '<span>' + badge(label(selected.channel)) + ' ' + (selected.takeover ? badge('Human takeover', 'warn') : badge('Manual replies')) + '</span></div>' +
        '<p class="muted small">' + (cust2 ? esc(cust2.phone || '') + (cust2.city ? ' · ' + esc(cust2.city) : '') + ' · ' : '') +
        (linked ? 'Linked order <button type="button" class="chip" data-open-order="' + esc(linked.id) + '">' + esc(linked.id) + '</button> ' + statusBadge(linked.status) + demoBadge(linked)
                : 'No linked order') + '</p>' +
        '<div class="messages">' + (arr(selected.messages).length
          ? arr(selected.messages).map(function (m) {
              var mine = ['staff', 'agent', 'admin', 'store', 'human', 'ai', 'support'].indexOf(norm(m.from)) !== -1;
              return '<div class="msg' + (mine ? ' mine' : '') + '">' + esc(m.text) +
                '<div class="msg-meta">' + esc(label(m.from)) + (m.at ? ' · ' + fmtDate(m.at) : '') + '</div></div>';
            }).join('')
          : '<p class="muted">No messages in this conversation yet.</p>') + '</div>' +
        '<p class="small">Marketing consent: ' + (cust2 && cust2.consent ? badge('Given', 'ok') : badge('Not given', 'bad')) + '</p>' +
        (selected.takeover
          ? '<form id="reply-form" class="reply-row"><label class="sr-only" for="reply-text">Reply</label>' +
            '<input id="reply-text" type="text" placeholder="Write a reply…" required>' +
            '<label class="sr-only" for="reply-kind">Reply type</label>' +
            '<select id="reply-kind"><option value="service">Service reply</option><option value="marketing">Marketing</option></select>' +
            '<button type="submit" class="btn btn-primary">Save reply (not sent — channel not connected)</button></form>'
          : '<p class="note">Take over as a human before replying. No automated sender is connected.</p>') +
        '<div class="actions">' +
        '<button type="button" class="btn btn-ghost btn-sm" id="chat-read">Mark read</button>' +
        (selected.takeover
          ? badge('Human takeover is on', 'warn') + '<button type="button" class="btn btn-ghost btn-sm" id="chat-release">Release takeover</button>'
          : '<button type="button" class="btn btn-gold btn-sm" id="chat-takeover">Take over as human</button>') +
        (cust2 ? '<button type="button" class="btn btn-ghost btn-sm" data-customer="' + esc(cust2.id) + '">View customer 360</button>' : '') +
        '</div><p class="muted small mt">Replies are saved here and are not sent to the customer until a channel is connected. Marketing replies need recorded consent.</p></div>';
    }
    return pageHead('Inbox', 'Customer conversations. Channels not connected yet.' + sampleMixNote(['chats'])) +
      '<div class="chat-layout' + (ui.inboxShowPane ? ' show-pane' : '') + '"><div class="chat-list-wrap">' + list + '</div><div>' + pane + '</div></div>';
  }


  /* ---------- shared expansion helpers ---------- */
  function sampleNote(text, keys, noSampleText) {
    if (keys && !hasDemoRecords(keys)) {
      return noSampleText ? '<div class="note mb">' + esc(noSampleText) + '</div>' : '';
    }
    return '<div class="note mb">' + esc(text) + '</div>';
  }
  function statCard(title, value, hint) {
    return '<div class="card"><div class="stat-label">' + esc(title) + '</div>' +
      '<div class="stat-num">' + esc(value) + '</div><div class="stat-hint">' + esc(hint) + '</div></div>';
  }
  function deltaText(n, suffix) {
    if (!n) return 'same as previous period';
    return (n > 0 ? '+' : '') + n + (suffix || '') + ' vs previous period';
  }
  function simpleTable(head, rows, emptyMsg) {
    if (!rows.length) return emptyBox(emptyMsg || 'No records yet.');
    return '<p class="swipe-hint" aria-hidden="true">Swipe sideways for more columns →</p>' +
      '<div class="table-wrap"><table><thead><tr>' +
      head.map(function (h) { return '<th' + (h.charAt(0) === '#' ? ' class="num"' : '') + '>' +
        esc(h.replace(/^#/, '')) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
  }
  function filterChips(attr, options, current) {
    return '<div class="chips" role="group">' + options.map(function (o) {
      return '<button type="button" class="chip' + (current === o[0] ? ' active' : '') +
        '" ' + attr + '="' + esc(o[0]) + '">' + esc(o[1]) + '</button>';
    }).join('') + '</div>';
  }

  /* ---------- Intelligence ---------- */
  function viewIntelligence() {
    var days = ui.intelDays || 28;
    var summary = Core.intelligenceSummary(state, days);
    var funnel = summary;
    var top = Core.topViewedProducts(state, days, 10);
    var cats = Core.categoryViews(state, days);
    var searches = Core.searchTerms(state, days).slice(0, 12);
    var sources = Core.sourceSummary(state, days);
    var devices = Core.deviceSummary(state, days);
    var journeys = Core.topJourneys(state, days, 8);
    var daily = Core.dailySessions(state, days);
    var funnelRows = funnel.steps.map(function (s) {
      return { label: s.label, value: s.count,
        display: s.count + ' · ' + s.pctOfSessions + '%',
        color: '#5C1A24', title: s.label + ': ' + s.count + ' sessions (' + s.pctOfSessions + '% of sessions)' };
    });
    return pageHead('Intelligence',
      'Traffic, views and drop-offs. Aggregate only.') +
      sampleNote('Live website events + sample history. GA4 not connected.', ['events'], 'Live website events. GA4 not connected.') +
      '<div class="toolbar">' + filterChips('data-intel-days',
        [['7', 'Last 7 days'], ['28', 'Last 28 days']], String(days)) +
      '<span class="muted small">Period ending ' + fmtDate(state.today) + ' · purchases reconcile to website orders in the period · order value is gross (incl. unpaid COD), not collected cash</span></div>' +
      '<div class="grid grid-cards">' +
      statCard('Sessions', summary.sessions, deltaText(summary.deltas.sessions)) +
      statCard('Product views', summary.productViews, deltaText(summary.deltas.productViews)) +
      statCard('Purchases', summary.purchaseSessions, deltaText(summary.deltas.purchases)) +
      statCard('Session conversion', summary.conversionPct + '%', deltaText(summary.deltas.conversionPct, ' pts')) +
      statCard('WhatsApp clicks', summary.whatsappClicks, 'Reported separately from purchases, never merged') +
      '</div>' +
      '<div class="chart-grid">' +
      chartCard('Session funnel', 'Sessions reaching each step.',
        svgHBars(funnelRows),
        'Funnel: ' + funnel.steps.map(function (s) { return s.label + ' ' + s.count; }).join(', ') + '.',
        ['Step', 'Sessions', '% of sessions'],
        funnel.steps.map(function (s) {
          return '<tr><td>' + esc(s.label) + '</td><td class="num">' + s.count +
            '</td><td class="num">' + s.pctOfSessions + '%</td></tr>';
        })) +
      chartCard('Daily sessions', 'Sessions per day with purchases marked in the data table.',
        svgBars(daily.map(function (d) {
          return { label: shortDate(d.date), value: d.sessions,
            title: fmtDate(d.date) + ': ' + d.sessions + ' sessions, ' + d.purchases + ' purchases' };
        }), { labelEvery: days > 14 ? 4 : 1 }),
        'Daily sessions over ' + days + ' days, total ' + summary.sessions + '.',
        ['Date', 'Sessions', 'Purchases'],
        daily.map(function (d) {
          return '<tr><td>' + fmtDate(d.date) + '</td><td class="num">' + d.sessions +
            '</td><td class="num">' + d.purchases + '</td></tr>';
        })) +
      '</div>' +
      '<section class="section"><h3>Top viewed products</h3>' +
      simpleTable(['Product', 'Category', '#Views', '#View sessions', '#Add to cart', '#View to cart', '#Purchases', '#Order value'],
        top.map(function (r) {
          return '<tr><td><strong>' + esc(r.name) + '</strong><div class="muted small">' + money(r.price) + '</div></td>' +
            '<td>' + esc(displayCategory(r.category)) + '</td><td class="num">' + r.views + '</td><td class="num">' + r.viewSessions +
            '</td><td class="num">' + r.carts + '</td><td class="num">' + r.viewToCartPct + '%</td>' +
            '<td class="num">' + r.purchases + '</td><td class="num">' + money(r.revenue) + '</td></tr>';
        }), 'No product views in this period.') + '</section>' +
      '<div class="chart-grid"><section class="card"><h3>Views by category</h3>' +
      svgHBars(cats.map(function (c) {
          return { label: displayCategory(c.category), value: c.views, display: String(c.views),
          title: displayCategory(c.category) + ': ' + c.views + ' views across ' + c.products + ' products' };
      })) + '</section>' +
      '<section class="card"><h3>Devices</h3>' +
      svgHBars(devices.map(function (d) {
        return { label: label(d.device), value: d.sessionCount,
          display: d.sessionCount + ' · ' + d.sharePct + '%',
          title: label(d.device) + ': ' + d.sessionCount + ' sessions, conversion ' + d.conversionPct + '%' };
      })) +
      '<p class="muted small">Conversion by device: ' + devices.map(function (d) {
        return label(d.device) + ' ' + d.conversionPct + '%';
      }).join(' · ') + '</p></section></div>' +
      '<section class="section"><h3>Traffic sources and conversion</h3>' +
      simpleTable(['Source', '#Sessions', '#Product views', '#WhatsApp clicks', '#Purchases', '#Conversion', '#Order value'],
        sources.map(function (r) {
          return '<tr><td><strong>' + esc(label(r.source)) + '</strong> <span class="muted small">' + esc(r.medium) + '</span></td>' +
            '<td class="num">' + r.sessionCount + '</td><td class="num">' + r.views + '</td>' +
            '<td class="num">' + r.whatsappClicks + '</td><td class="num">' + r.purchases + '</td>' +
            '<td class="num">' + r.conversionPct + '%</td><td class="num">' + money(r.revenue) + '</td></tr>';
        })) + '</section>' +
      '<div class="chart-grid"><section class="card"><h3>Onsite search terms</h3>' +
      (searches.length ? '<ul class="timeline">' + searches.map(function (t) {
        return '<li><strong>' + esc(t.term) + '</strong> · ' + t.searches + ' searches' +
          (t.zeroResults ? ' ' + badge(t.zeroResults + ' with no results', 'bad') : '') + '</li>';
      }).join('') + '</ul><p class="muted small">Searches with no results are a catalogue to-do list: customers asked for something the catalogue naming does not match.</p>'
        : emptyBox('No searches in this period.')) + '</section>' +
      '<section class="card"><h3>Common journeys</h3>' +
      (journeys.journeys.length ? '<ul class="timeline">' + journeys.journeys.map(function (j) {
        return '<li>' + esc(j.path) + ' <span class="muted small">· ' + j.sessions + ' sessions</span></li>';
      }).join('') + '</ul>' : emptyBox('No journey pattern reached the reporting minimum.')) +
      '<p class="muted small">Aggregate paths only. Patterns with fewer than ' + journeys.minCell +
      ' sessions are hidden (' + journeys.suppressedPatterns + ' patterns, ' + journeys.suppressedSessions +
      ' sessions) so no individual can be identified.</p></section></div>' +
      '<section class="section card"><h3>Privacy and how real data connects</h3><ul class="timeline">' +
      '<li>Aggregate and consented only: no names, phone numbers, fingerprints, session replay or precise location in behaviour records.</li>' +
      '<li>Tracking starts only after visitor consent; consent can be withdrawn as easily as it was given.</li>' +
      '<li>First-party server events from the live website are recorded here now; campaign links should keep consistent source tags so sources stay readable.</li>' +
      '<li>Google Analytics 4 and Search Console remain Not connected in Integrations until the owner authorises them; they are optional additions, not the source of the figures above.</li>' +
      (hasDemoRecords(['events']) ? '<li>Totals include sample event history until the owner resets demo data; reset removes samples and preserves real records.</li>' : '') +
      '</ul><div class="actions"><button type="button" class="btn btn-ghost btn-sm" data-go-module="integrations">Open Integrations</button></div></section>';
  }

  /* ---------- Leads ---------- */
  function leadActions(lead) {
    var acts = [];
    function btn(to, text, kind) {
      return '<button type="button" class="btn btn-sm ' + (kind || 'btn-primary') +
        '" data-lead-to="' + to + '" data-lead-id="' + esc(lead.id) + '">' + esc(text) + '</button>';
    }
    if (lead.status === 'new') acts.push(btn('contacted', 'Mark contacted'));
    if (lead.status === 'contacted') { acts.push(btn('qualified', 'Qualify')); acts.push(btn('follow-up', 'Follow up in 2 days', 'btn-gold')); }
    if (lead.status === 'qualified') acts.push(btn('follow-up', 'Follow up in 2 days', 'btn-gold'));
    if (lead.status === 'follow-up') { acts.push(btn('contacted', 'Mark contacted')); acts.push(btn('qualified', 'Qualify')); }
    if (lead.status === 'lost') acts.push(btn('new', 'Reopen lead', 'btn-ghost'));
    var extra = '';
    if (['qualified', 'follow-up'].indexOf(lead.status) !== -1) {
      extra += '<span class="inline-form"><label for="convert-' + esc(lead.id) + '">Link to customer</label>' +
        '<select id="convert-' + esc(lead.id) + '"><option value="">Choose customer…</option>' + arr(state.customers).map(function (c) {
          return '<option value="' + esc(c.id) + '">' + esc(c.name) + (c.demo ? ' (Sample)' : '') + '</option>';
        }).join('') + '</select>' +
        '<button type="button" class="btn btn-sm btn-primary" data-lead-convert="' + esc(lead.id) + '" disabled title="Choose a customer first">Convert to customer</button></span>';
    }
    if (['new', 'contacted', 'qualified', 'follow-up'].indexOf(lead.status) !== -1) {
      extra += '<span class="inline-form"><label for="lost-' + esc(lead.id) + '">Lost reason</label>' +
        '<select id="lost-' + esc(lead.id) + '"><option value="">Choose reason…</option><option value="price">Price</option>' +
        '<option value="size-unavailable">Size unavailable</option><option value="no-reply">No reply</option>' +
        '<option value="bought-elsewhere">Bought elsewhere</option><option value="other">Other</option></select>' +
        '<button type="button" class="btn btn-sm btn-danger" data-lead-lost="' + esc(lead.id) + '" disabled title="Choose a lost reason first">Mark lost</button></span>';
    }
    return (acts.length || extra) ? '<div class="actions">' + acts.join('') + extra + '</div>' : '';
  }
  function viewLeads() {
    var pipeline = Core.leadPipelineCounts(state);
    var sources = Core.leadSourceSummary(state);
    var filter = ui.leadFilter || 'all';
    var leads = arr(state.leads).slice().sort(function (a, b) {
      return a.createdDate < b.createdDate ? 1 : -1;
    }).filter(function (l) {
      if (filter === 'needing-action') {
        var ids = {};
        Core.staleLeads(state).concat(Core.leadFollowUpsDue(state)).forEach(function (x) { ids[x.id] = true; });
        return !!ids[l.id];
      }
      return filter === 'all' || l.status === filter;
    });
    var options = [['all', 'All leads (' + pipeline.total + ')'], ['needing-action', 'Needing action (' + (Core.staleLeads(state).length + Core.leadFollowUpsDue(state).length) + ')']].concat(
      ['new', 'contacted', 'qualified', 'follow-up', 'converted', 'lost'].map(function (s) {
        return [s, label(s) + ' (' + pipeline[s] + ')'];
      }));
    var leadPaged = pageSlice(leads, (ui.listPage && ui.listPage.leads) || 1, 10); if (ui.listPage) ui.listPage.leads = leadPaged.page;
    var rows = leadPaged.items.map(function (lead) {
      var product = lead.productId ? productById(lead.productId) : null;
      var duplicates = Core.leadDuplicates(state, lead);
      var score = Core.leadScore(state, lead);
      var cust = lead.customerId ? customerById(lead.customerId) : null;
      return '<article class="row-card"><div class="row-head"><div>' +
        '<span class="row-title">' + esc(lead.name || lead.instagramHandle || lead.id) + '</span> ' +
        statusBadge(lead.status) + demoBadge(lead) + ' ' + badge(label(lead.source)) +
        (duplicates.length ? ' ' + badge('Possible duplicate — review', 'warn') : '') +
        '<div class="muted small">' + esc(lead.id) + ' · ' + fmtDate(lead.createdDate) +
        (lead.phone ? ' · ' + esc(lead.phone) : '') +
        (lead.instagramHandle ? ' · ' + esc(lead.instagramHandle) : '') +
        ' · owner ' + esc(lead.owner || 'Store team') + '</div></div>' +
        '<div class="score-box"><strong>' + score.score + '</strong><span>lead score</span></div></div>' +
        '<p class="small">' + esc(lead.message || '') +
        (product ? '<br>Interested in <strong>' + esc(product.name) + '</strong> · ' + money(product.price) : '') +
        (lead.sizeInterest ? ' · size ' + esc(lead.sizeInterest) : '') + '</p>' +
        '<details><summary class="small">Touch &amp; consent details</summary><p class="muted small">First touch: ' + esc(label(lead.firstTouch.source)) + ' · ' + fmtDate(lead.firstTouch.date) +
        ' · Last touch: ' + esc(label(lead.lastTouch.source)) + ' · ' + fmtDate(lead.lastTouch.date) +
        (lead.content ? ' · from content ' + esc(lead.content) : '') +
        (lead.campaign ? ' · campaign ' + esc(lead.campaign) : '') +
        '<br>Consent: WhatsApp ' + (lead.consent.whatsapp ? 'given' : 'not given') +
        ' · marketing ' + (lead.consent.marketing ? 'given' : 'not given') +
        (lead.nextFollowUpDate && ['converted', 'lost'].indexOf(lead.status) === -1
          ? ' · follow-up due ' + fmtDate(lead.nextFollowUpDate) : '') +
        (lead.lostReason ? ' · lost: ' + esc(label(lead.lostReason)) : '') + '</p></details>' +
        (duplicates.length ? '<p class="note small">Same phone or handle as ' +
          duplicates.map(function (d) { return esc(d.kind + ' ' + d.name + ' (' + d.id + ')'); }).join(', ') +
          '. Records are never merged automatically — review by hand.</p>' : '') +
        (cust ? '<p class="small">Customer: <button type="button" class="chip" data-customer="' + esc(cust.id) + '">' +
          esc(cust.name) + '</button>' +
          (lead.orderId ? ' · order <button type="button" class="chip" data-open-order="' + esc(lead.orderId) + '">' +
            esc(lead.orderId) + '</button>' : '') + '</p>' : '') +
        '<details><summary class="small">Why this score?</summary><ul class="timeline">' +
        score.reasons.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul></details>' +
        leadActions(lead) + '</article>';
    }).join('');
    return pageHead('Leads', 'Enquiries and follow-ups.') +
      sampleNote('Website leads are live. WhatsApp/Instagram not connected. Includes sample leads.', ['leads'], 'Website leads are live. WhatsApp/Instagram not connected.') +
      '<div class="grid grid-cards">' +
      statCard('Total leads', pipeline.total, 'Across all sources') +
      statCard('New and waiting', pipeline['new'], Core.staleLeads(state).length + ' waiting over a day') +
      statCard('Follow-ups due', Core.leadFollowUpsDue(state).length, 'Due today or overdue') +
      statCard('Converted', pipeline.converted, 'Linked to a customer record') +
      '</div>' +
      '<details class="card create-order"><summary>+ Add lead</summary>' +
      '<form id="add-lead" class="form-grid">' +
      '<div><label for="lead-name">Name</label><input id="lead-name" placeholder="Customer name"></div>' +
      '<div><label for="lead-phone">Phone</label><input id="lead-phone" placeholder="+91-…"></div>' +
      '<div><label for="lead-source">Source</label><select id="lead-source">' +
      ['instagram', 'whatsapp', 'google', 'website', 'referral', 'walk-in', 'other'].map(function (s) {
        return '<option value="' + s + '">' + label(s) + '</option>';
      }).join('') + '</select></div>' +
      '<div><label for="lead-message">What did they ask?</label><input id="lead-message" placeholder="Enquiry summary"></div>' +
      '<button type="submit" class="btn btn-primary">Add lead</button></form></details>' +
      savedViewsBar('leads') +
      '<div class="toolbar">' + filterChips('data-lead-filter', options, filter) + '</div>' +
      (leads.length ? '<div class="row-list">' + rows + '</div>' + pagerHtml('leads', leadPaged.page, leads.length, 10) : emptyBox('No leads in this stage.')) +
      '<section class="section"><h3>Leads by source</h3>' +
      simpleTable(['Source', '#Leads', '#Contacted', '#Converted', '#Orders', '#Order value', '#Median first response'],
        sources.map(function (r) {
          return '<tr><td><strong>' + esc(label(r.source)) + '</strong></td><td class="num">' + r.leads +
            '</td><td class="num">' + r.contactedPct + '%</td><td class="num">' + r.converted +
            ' (' + r.convertedPct + '%)</td><td class="num">' + r.orders + '</td><td class="num">' +
            money(r.revenue) + '</td><td class="num">' +
            (r.medianFirstResponseDays == null ? '—' : r.medianFirstResponseDays + ' day(s)') + '</td></tr>';
        })) +
      '<p class="muted small">Order value counts only converted leads linked to an order (gross, incl. unpaid COD), so source order value reconciles to those orders.</p></section>' ;
  }

  /* ---------- Socials ---------- */
  function postActions(post) {
    var acts = [];
    function btn(to, text, kind) {
      return '<button type="button" class="btn btn-sm ' + (kind || 'btn-primary') +
        '" data-post-to="' + to + '" data-post-id="' + esc(post.id) + '">' + esc(text) + '</button>';
    }
    if (post.status === 'idea') acts.push(btn('draft', 'Start draft'));
    if (post.status === 'draft') acts.push(btn('in-review', 'Send for review'));
    if (post.status === 'in-review') { if (canApprove()) acts.push(btn('approved', 'Approve')); acts.push(btn('draft', 'Back to draft', 'btn-ghost')); }
    if (post.status === 'approved' && canApprove()) acts.push(btn('scheduled', 'Schedule'));
    if (post.status === 'scheduled') {
      if (canApprove()) acts.push('<button type="button" class="btn btn-sm btn-gold" data-post-manual="' + esc(post.id) +
        '">Mark as published manually</button>');
      if (canApprove()) acts.push(btn('approved', 'Unschedule', 'btn-ghost'));
    }
    if (post.status === 'archived') acts.push(btn('draft', 'Restore to draft', 'btn-ghost'));
    else if (['approved', 'scheduled', 'published'].indexOf(post.status) === -1 || canApprove())
      acts.push(btn('archived', 'Archive', 'btn-ghost'));
    return acts.length ? '<div class="actions">' + acts.join('') + '</div>' : '';
  }
  function viewSocials() {
    var calendar = Core.contentCalendar(state);
    var performance = Core.postPerformance(state);
    var filter = ui.postFilter || 'all';
    var posts = calendar.posts.filter(function (p) { return filter === 'all' || p.status === filter; });
    var options = [['all', 'All content (' + calendar.posts.length + ')']].concat(
      ['idea', 'draft', 'in-review', 'approved', 'scheduled', 'published', 'archived']
        .filter(function (s) { return calendar.counts[s]; })
        .map(function (s) { return [s, label(s) + ' (' + calendar.counts[s] + ')']; }));
    var postPaged = pageSlice(posts, (ui.listPage && ui.listPage.socials) || 1, 10);
    if (ui.listPage) ui.listPage.socials = postPaged.page;
    var rows = postPaged.items.map(function (post) {
      var product = post.productId ? productById(post.productId) : null;
      var attr = Core.postAttribution(state, post.id);
      var when = post.status === 'published' ? 'Published ' + fmtDate(post.publishedDate) +
          (post.publishedManually ? ' (posted outside this system)' : '')
        : post.scheduledDate ? 'Planned ' + fmtDate(post.scheduledDate) : 'No date planned';
      return '<article class="row-card"><div class="row-head"><div>' +
        '<span class="row-title">' + esc(post.caption) + '</span>' + demoBadge(post) + '<div class="muted small">' +
        esc(label(post.platform)) + ' · ' + esc(label(post.format)) + ' · ' + esc(when) +
        ' · owner ' + esc(post.owner || 'Store team') + '</div></div>' +
        '<span>' + statusBadge(post.status) + '</span></div>' +
        '<p class="small">' + esc(post.assetNote || '') +
        (product ? '<br>Features <strong>' + esc(product.name) + '</strong> · catalogue price ' + money(product.price) +
          ' (price always comes from the catalogue, never typed into a caption)' : '') +
        (post.approvedBy ? '<br>Approved by ' + esc(post.approvedBy) +
          (post.approvalDate ? ' on ' + fmtDate(post.approvalDate) : '') : '') + '</p>' +
        (post.metrics ? '<p class="small">Reach ' + post.metrics.reach.toLocaleString('en-IN') +
          ' · views ' + post.metrics.views.toLocaleString('en-IN') + ' · saves ' + post.metrics.saves +
          ' · link clicks ' + post.metrics.linkClicks +
          '<br>Attributed: ' + attr.leads + ' lead(s), ' + attr.orders + ' order(s), ' + money(attr.revenue) + ' order value</p>' : '') +
        postActions(post) + '</article>';
    }).join('');
    return pageHead('Socials', 'Content calendar and approvals.') +
      sampleNote('Meta not connected — planning only, nothing publishes.') +
      '<div class="grid grid-cards">' +
      statCard('Scheduled next 7 days', calendar.scheduledNext7Days,
        calendar.gapNext7Days ? 'Gap: nothing scheduled this week' : 'Content pipeline is covered') +
      statCard('Awaiting review', calendar.counts['in-review'] || 0, 'Approval is required before scheduling') +
      statCard(hasDemoRecords(['contentPosts']) ? 'Published (sample records)' : 'Published', calendar.counts.published || 0, 'Performance below comes from these records') +
      statCard('Drafts and ideas', (calendar.counts.draft || 0) + (calendar.counts.idea || 0), 'In preparation') +
      '</div>' +
      '<details class="card create-order"><summary>+ New content draft</summary>' +
      '<form id="add-post" class="form-grid">' +
      '<div><label for="post-caption">Caption / working title</label><input id="post-caption" required placeholder="What is this content about?"></div>' +
      '<div><label for="post-format">Format</label><select id="post-format"><option value="reel">Reel</option>' +
      '<option value="post">Post</option><option value="carousel">Carousel</option><option value="story">Story</option></select></div>' +
      '<div><label for="post-platform">Platform</label><select id="post-platform"><option value="instagram">Instagram</option>' +
      '<option value="facebook">Facebook</option></select></div>' +
      '<div><label for="post-date">Planned date</label><input id="post-date" type="date"></div>' +
      '<button type="submit" class="btn btn-primary">Save draft</button></form></details>' +
      '<div class="toolbar">' + filterChips('data-post-filter', options, filter) + '</div>' +
      (posts.length ? '<div class="row-list">' + rows + '</div>' + pagerHtml('socials', postPaged.page, posts.length, 10) : emptyBox('No content in this stage.')) +
      '<section class="section"><h3>Published performance</h3>' +
      simpleTable(['Content', 'Format', '#Reach', '#Engagement', '#Saves rate', '#Link clicks', '#Leads', '#Order value'],
        performance.rows.map(function (r) {
          return '<tr><td><strong>' + esc(r.caption) + '</strong>' + (r.metricsSource === 'sample' || r.demo ? ' ' + badge('Sample', 'sample') : '') + '<div class="muted small">' +
            fmtDate(r.publishedDate) + ' · ' + esc(label(r.platform)) + '</div></td><td>' + esc(label(r.format)) +
            '</td><td class="num">' + r.metrics.reach.toLocaleString('en-IN') + '</td><td class="num">' +
            r.engagementRatePct + '%</td><td class="num">' + r.savesRatePct + '%</td><td class="num">' +
            r.metrics.linkClicks + '</td><td class="num">' + r.leads + '</td><td class="num">' +
            money(r.revenue) + '</td></tr>';
        }), 'No published content yet.') +
      '<p class="muted small">Leads and order value (gross, incl. unpaid COD) are attributed when an enquiry carries this content item as its source, so they reconcile to the Leads list.</p></section>';
  }

  /* ---------- Automations ---------- */
  function viewAutomations() {
    var summary = Core.automationSummary(state);
    var runs = arr(state.automationRuns).slice().reverse();
    var autoPaged = pageSlice(arr(state.automations), (ui.listPage && ui.listPage.automations) || 1, 8);
    if (ui.listPage) ui.listPage.automations = autoPaged.page;
    var rows = autoPaged.items.map(function (a) {
      var effective = Core.automationEffectiveStatus(state, a);
      var lastRun = runs.filter(function (r) { return r.automationId === a.id && r.status === 'logged'; })[0];
      var queued = runs.filter(function (r) { return r.automationId === a.id && r.status === 'queued'; }).length;
      return '<article class="row-card"><div class="row-head"><div>' +
        '<span class="row-title">' + esc(a.name) + '</span>' + demoBadge(a) + ' ' +
        (effective === 'on' ? badge('On', 'ok')
          : effective === 'paused-by-kill-switch' ? badge('Paused — messaging paused', 'bad')
          : badge('Off', 'warn')) + ' ' +
        badge(a.channel === 'internal' ? 'Internal' : 'WhatsApp — not connected', a.channel === 'internal' ? 'ok' : 'warn') +
        '<div class="muted small">Trigger: ' + esc(a.trigger) + '</div></div>' +
        '<span class="actions flush">' +
        (a.status === 'on' || canApprove()
          ? '<button type="button" class="btn btn-sm ' + (a.status === 'on' ? 'btn-ghost' : 'btn-primary') +
            '" data-auto-toggle="' + esc(a.id) + '">' + (a.status === 'on' ? 'Switch off' : 'Switch on') + '</button>'
          : '<span class="muted small">Switching on is owner/manager only.</span>') +
        (canApprove() ? '<button type="button" class="btn btn-sm btn-gold" data-auto-run="' + esc(a.id) + '">Run check now</button>' : '') + '</span></div>' +
        '<details><summary class="small">How this rule works</summary><p class="small">' + esc(a.description) + '</p>' +
        '<p class="muted small">' + esc(a.conditionSummary) +
        '<br>Provider: ' + esc(a.provider) +
        (a.channel !== 'internal' ? ' — queue only, nothing is sent' : '') +
        (a.lastRunDate ? ' · last run ' + fmtDate(a.lastRunDate) : ' · not run yet') +
        (queued ? ' · ' + queued + ' queued item(s)' : '') + '</p>' +
        '</details>' +
        (lastRun ? '<p class="small"><strong>Last result:</strong> ' + esc(lastRun.result) +
          ' <span class="muted">(audience ' + lastRun.audienceCount + ', eligible ' + lastRun.eligibleCount +
          ', excluded without consent ' + lastRun.excludedNoConsent + ')</span></p>' : '') +
        '</article>';
    }).join('');
    return pageHead('Automations', 'Rules that run the store.') +
      sampleNote('WhatsApp not connected — checks logged, nothing sent.') +
      '<section class="card mb"><div class="row-head"><div><h3>Pause all customer messaging</h3>' +
      '<p class="muted small">' + (summary.messagingPaused
        ? 'Customer messaging is paused. Queued items were cancelled; internal alerts keep running.'
        : 'One control stops every customer-facing automation and cancels queued items. Internal alerts keep running.') +
      '</p></div>' + (!summary.messagingPaused || canApprove()
        ? '<button type="button" class="btn ' + (summary.messagingPaused ? 'btn-primary' : 'btn-danger') +
          '" id="messaging-pause">' + (summary.messagingPaused ? 'Resume customer messaging' : 'Pause all customer messaging') +
          '</button>'
        : '<span class="muted small">Resuming is owner/manager only.</span>') + '</div></section>' +
      '<div class="grid grid-cards">' +
      statCard('Automations on', summary.on + ' of ' + summary.total, summary.off + ' switched off') +
      statCard('Paused by pause-all', summary.paused, summary.messagingPaused ? 'Messaging is paused' : 'Messaging is not paused') +
      statCard('Queued items', summary.queued, 'Waiting in the queue — nothing sent') +
      statCard('Would-send total (logged)', summary.wouldSend, 'Eligible customers across logged checks; nothing was sent') +
      '</div>' +
      '<div class="row-list mt">' + rows + '</div>' + pagerHtml('automations', autoPaged.page, arr(state.automations).length, 8) +
      '<section class="section"><h3>WhatsApp message templates</h3>' +
      '<p class="muted small">Ready for approval once a WhatsApp provider is connected. Marketing templates go only to customers who opted in; consent is checked again before any send, and replying STOP opts a customer out.</p>' +
      simpleTable(['Template', 'Category', 'Message', 'Consent'],
        arr(state.messageTemplates).map(function (t) {
          return '<tr><td><strong>' + esc(t.name) + '</strong>' + demoBadge(t) + '<div class="muted small">' + esc(label(t.status)) +
            '</div></td><td>' + esc(label(t.category)) + '</td><td>' + esc(t.body) + '</td><td>' +
            esc(label(t.consentRequired)) + '</td></tr>';
        })) + '</section>' +
      '<section class="section"><h3>WhatsApp flows</h3>' +
      '<div class="grid grid-2">' + arr(state.flows).map(function (f) {
        return '<div class="card"><h3>' + esc(f.name) + demoBadge(f) + '</h3><p class="muted small">Starts when: ' +
          esc(f.trigger) + '</p><p class="small">' +
          arr(f.steps).map(function (s) { return esc(label(s.type)); }).join(' → ') +
          '</p><p class="muted small">Every flow can hand over to a human; human takeover stops automated replies for that chat.</p></div>';
      }).join('') + '</div></section>' +
      '<section class="section"><h3>Recent run log</h3>' +
      simpleTable(['Date', 'Automation', 'Action', 'Status', 'Result'],
        runs.slice(0, 12).map(function (r) {
          var a = arr(state.automations).filter(function (x) { return x.id === r.automationId; })[0];
          return '<tr><td>' + fmtDate(r.date) + demoBadge(r) + '</td><td>' + esc(a ? a.name : r.automationId) +
            '</td><td>' + esc(label(r.action)) + '</td><td>' + statusBadge(r.status) + '</td><td>' +
            esc(r.result) + '</td></tr>';
        })) + '</section>';
  }

  /* ---------- Reviews & Feedback ---------- */
  function viewReviews() {
    var summary = Core.reviewSummary(state);
    var reviews = arr(state.reviews).slice().sort(function (a, b) {
      return String(b.receivedDate || b.requestedDate) < String(a.receivedDate || a.requestedDate) ? -1 : 1;
    });
    var feedback = arr(state.feedback).slice().reverse();
    function reviewCard(r) {
      var cust = customerById(r.customerId);
      var product = r.productId ? productById(r.productId) : null;
      var acts = '';
      if (r.status === 'received') {
        acts = '<div class="actions">' +
          '<button type="button" class="btn btn-sm btn-primary" data-review-publish="' + esc(r.id) + '">Publish review</button>' +
          '<span class="inline-form"><label class="sr-only" for="reject-' + esc(r.id) + '">Rejection reason</label>' +
          '<input id="reject-' + esc(r.id) + '" placeholder="Reason (abuse, spam or fake only)">' +
          '<button type="button" class="btn btn-sm btn-danger" data-review-reject="' + esc(r.id) + '">Reject</button></span></div>';
      } else if (r.status === 'published' || r.status === 'responded') {
        acts = '<form class="inline-form mt" data-review-respond="' + esc(r.id) + '">' +
          '<label class="sr-only" for="respond-' + esc(r.id) + '">Public response</label>' +
          '<input id="respond-' + esc(r.id) + '" placeholder="Write a public response…" value="' + esc(r.responseText || '') + '">' +
          '<button type="submit" class="btn btn-sm btn-ghost">Save response</button></form>';
      }
      return '<article class="row-card"><div class="row-head"><div>' +
        '<span class="row-title">' + (r.rating ? r.rating + ' / 5' : 'Review requested') + '</span> ' +
        statusBadge(r.status) + demoBadge(r) +
        '<div class="muted small">' + esc(cust ? cust.name : '') +
        (product ? ' · ' + esc(product.name) : '') +
        (r.sizeBought ? ' · size ' + esc(r.sizeBought) : '') +
        (r.fitFeedback ? ' · fit: ' + esc(label(r.fitFeedback)) : '') +
        ' · order ' + esc(r.orderId || '—') + '</div></div></div>' +
        (r.text ? '<p class="small">“' + esc(r.text) + '”</p>' : '') +
        (r.photoNote ? '<p class="muted small">' + esc(r.photoNote) +
          (r.ugcPermission ? ' · permission to reuse given' : ' · no reuse permission') + '</p>' : '') +
        (r.responseText ? '<p class="small"><strong>Store response:</strong> ' + esc(r.responseText) + '</p>' : '') +
        acts + '</article>';
    }
    return pageHead('Reviews & Feedback', 'Real reviews, unfiltered.') +
      sampleNote('WhatsApp requests not connected. Includes sample reviews.', ['reviews'], 'WhatsApp requests not connected.') +
      '<div class="grid grid-cards">' +
      statCard('Published reviews', summary.published,
        summary.averageRating == null ? 'No reviews yet' : 'Average ' + summary.averageRating + ' / 5') +
      statCard('Waiting for moderation', summary.moderationQueue, 'Publish or reject with a reason') +
      statCard(hasDemoRecords(['reviews']) ? 'Requests sent (sample)' : 'Requests sent', summary.requested, 'Waiting for a reply') +
      statCard('Ready to request', summary.requestQueue.length,
        'Consented customers only — delivered 7+ days ago, no review yet') +
      '</div>' +
      (summary.requestExcludedNoConsent
        ? '<p class="muted small">' + summary.requestExcludedNoConsent +
          ' delivered order(s) excluded from review requests — the customer has not consented.</p>'
        : '') +
      '<section class="section"><h3>Moderation queue</h3>' +
      (reviews.filter(function (r) { return r.status === 'received'; }).length
        ? '<div class="row-list">' + reviews.filter(function (r) { return r.status === 'received'; }).map(reviewCard).join('') + '</div>'
        : emptyBox('Nothing waiting for moderation.')) +
      '<p class="muted small">Negative reviews publish too, with a public response. Rejection is only for abuse, spam or fake reviews, and needs a reason.</p></section>' +
      '<section class="section"><h3>Published reviews</h3>' + (function () {
        var pub = reviews.filter(function (r) { return r.status === 'published' || r.status === 'responded'; });
        var pg = pageSlice(pub, (ui.listPage && ui.listPage.reviews) || 1, 10);
        if (ui.listPage) ui.listPage.reviews = pg.page;
        return pub.length
          ? '<div class="row-list">' + pg.items.map(reviewCard).join('') + '</div>' +
            pagerHtml('reviews', pg.page, pub.length, 10)
          : emptyBox('No published reviews yet.');
      })() + '</section>' +
      '<section class="section"><h3>Fit feedback by product</h3>' +
      simpleTable(['Product', '#Runs small', '#True to size', '#Runs large', '#Reviews'],
        summary.fitByProduct.map(function (f) {
          return '<tr><td><strong>' + esc(f.name) + '</strong></td><td class="num">' + f['runs-small'] +
            '</td><td class="num">' + f['true-to-size'] + '</td><td class="num">' + f['runs-large'] +
            '</td><td class="num">' + f.total + '</td></tr>';
        }), 'No fit feedback yet.') +
      '<p class="muted small">Fit feedback is the cheapest returns-reduction signal: repeated “runs small” means the size chart needs fixing.</p></section>' +
      '<section class="section"><h3>Feedback checks</h3>' +
      '<form id="add-feedback" class="form-grid card mb">' +
      '<div><label for="fb-customer">Customer</label><select id="fb-customer">' +
      arr(state.customers).map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>';
      }).join('') + '</select></div>' +
      '<div><label for="fb-score">Score (1–5)</label><select id="fb-score">' +
      [5, 4, 3, 2, 1].map(function (n) { return '<option value="' + n + '">' + n + '</option>'; }).join('') +
      '</select></div>' +
      '<div><label for="fb-comment">Comment</label><input id="fb-comment" placeholder="What did they say?"></div>' +
      '<button type="submit" class="btn btn-primary">Record feedback</button>' +
      '<p class="muted small">A score of 1–2 automatically opens a support issue.</p></form>' +
      simpleTable(['Date', 'Customer', '#Score', 'Comment', 'Support issue'],
        feedback.slice(0, 10).map(function (f) {
          var cust = customerById(f.customerId);
          return '<tr><td>' + fmtDate(f.date) + demoBadge(f) + '</td><td>' + esc(cust ? cust.name : f.customerId) +
            '</td><td class="num">' + f.score + ' / 5</td><td>' + esc(f.comment || '') + '</td><td>' +
            (f.issueId ? '<button type="button" class="chip" data-go-module="support">' + esc(f.issueId) + '</button>' : '—') +
            '</td></tr>';
        })) + '</section>';
  }

  /* ---------- Outreach ---------- */
  function viewOutreach() {
    var segments = Core.segmentSummary(state);
    var consent = Core.consentSummary(state);
    var selected = ui.campaignSegment || 'repeat';
    var audience = Core.campaignAudience(state, selected);
    var campaigns = arr(state.campaigns).slice().reverse();
    function campaignActions(c) {
      var acts = [];
      function btn(to, text, kind) {
        return '<button type="button" class="btn btn-sm ' + (kind || 'btn-primary') +
          '" data-campaign-to="' + to + '" data-campaign-id="' + esc(c.id) + '">' + esc(text) + '</button>';
      }
      if (c.status === 'draft') acts.push(btn('in-review', 'Send for review'));
      if (c.status === 'in-review') { if (canApprove()) acts.push(btn('approved', 'Approve')); acts.push(btn('draft', 'Back to draft', 'btn-ghost')); }
      if (c.status === 'approved' && canApprove()) acts.push(btn('scheduled', 'Schedule for tomorrow'));
      if (c.status === 'scheduled' && canApprove()) {
      if (state.messagingPaused) {
        acts.push('<span class="action-with-reason"><button type="button" class="btn btn-sm btn-gold" disabled ' +
          'title="Customer messaging is paused">Log would-send list</button>' +
          '<span class="muted small">Customer messaging is paused — resume it in Automations first.</span></span>');
      } else acts.push(btn('logged', 'Log would-send list', 'btn-gold'));
    }
      if (['draft', 'in-review'].indexOf(c.status) !== -1 ||
          (['approved', 'scheduled'].indexOf(c.status) !== -1 && canApprove())) {
        acts.push(btn('cancelled', 'Cancel', 'btn-ghost'));
      }
      return acts.length ? '<div class="actions">' + acts.join('') + '</div>' : '';
    }
    return pageHead('Outreach', 'Campaigns with consent checks.') +
      sampleNote('WhatsApp not connected — would-send list only.') +
      '<div class="grid grid-cards">' +
      statCard('Customers', consent.customers, consent.marketing + ' with marketing consent') +
      statCard('WhatsApp consent', consent.whatsapp, 'Recorded with source and date') +
      statCard('Withdrawn', consent.withdrawn, 'Excluded from every campaign') +
      statCard('Campaigns', campaigns.length, 'Draft, approved and logged') +
      '</div>' +
      '<section class="section card"><h3>New campaign</h3>' +
      '<form id="add-campaign" class="form-grid">' +
      '<div><label for="camp-name">Campaign name</label><input id="camp-name" required placeholder="e.g. Festive preview"></div>' +
      '<div><label for="camp-segment">Segment</label><select id="camp-segment">' +
      segments.map(function (s) {
        return '<option value="' + esc(s.key) + '"' + (selected === s.key ? ' selected' : '') + '>' +
          esc(s.label) + ' (' + s.count + ')</option>';
      }).join('') + '</select></div>' +
      '<div><label for="camp-template">Template</label><select id="camp-template">' +
      arr(state.messageTemplates).filter(function (t) { return t.category === 'marketing'; }).map(function (t) {
        return '<option value="' + esc(t.id) + '"' +
          (t.name === 'Festive collection' ? ' selected' : '') + '>' + esc(t.name) + '</option>';
      }).join('') + '</select></div>' +
      '<button type="submit" class="btn btn-primary">Create draft</button></form>' +
      '<div class="audience-preview"><h3>Audience preview — ' + esc(label(selected)) + '</h3>' +
      '<p class="small">Segment size <strong>' + audience.segmentSize + '</strong> · eligible with consent <strong>' +
      audience.eligibleCount + '</strong> · excluded without consent <strong>' + audience.excludedNoConsent +
      '</strong> · excluded after withdrawal <strong>' + audience.excludedWithdrawn +
      '</strong> · excluded by frequency cap <strong>' + audience.excludedFrequency + '</strong></p>' +
      '<p class="muted small">Consent is checked again when a campaign is logged, and a customer in more than two campaigns in 30 days is excluded.</p></div></section>' +
      '<section class="section"><h3>Campaigns</h3>' +
      (campaigns.length ? '<div class="row-list">' + campaigns.map(function (c) {
        var snap = c.audienceSnapshot || {};
        return '<article class="row-card"><div class="row-head"><div>' +
          '<span class="row-title">' + esc(c.name) + '</span> ' + statusBadge(c.status) + demoBadge(c) +
          '<div class="muted small">Segment: ' + esc(label(c.segmentKey)) + ' · created ' + fmtDate(c.createdDate) +
          (c.scheduledDate ? ' · scheduled ' + fmtDate(c.scheduledDate) : '') +
          (c.approvedBy ? ' · approved by ' + esc(c.approvedBy) : '') + '</div></div></div>' +
          '<p class="small">Audience: ' + (snap.eligible || 0) + ' eligible of ' + (snap.segmentSize || 0) +
          ' · excluded without consent ' + (snap.excludedNoConsent || 0) +
          ' · withdrawn ' + (snap.excludedWithdrawn || 0) +
          ' · frequency cap ' + (snap.excludedFrequency || 0) + '</p>' +
          (c.results ? '<p class="small"><strong>Result log:</strong> ' + (c.results.queued || 0) +
            ' would-send' +
            (c.results.leadsCreated != null ? ' · ' + c.results.leadsCreated + ' lead(s) created' : '') +
            (c.results.ordersAttributed != null ? ' · ' + c.results.ordersAttributed + ' order(s), ' +
              money(c.results.revenueAttributed || 0) + ' order value attributed' : '') +
            '<br><span class="muted">' + esc(c.results.note || '') + '</span></p>' : '') +
          campaignActions(c) + '</article>';
      }).join('') + '</div>' : emptyBox('No campaigns yet.')) + '</section>';
  }

  /* ---------- Support ---------- */
  function viewSupport() {
    var summary = Core.issueSummary(state);
    var filter = ui.issueFilter || 'open';
    var issues = arr(state.issues).slice().sort(function (a, b) {
      return a.createdDate < b.createdDate ? 1 : -1;
    }).filter(function (i) {
      if (filter === 'all') return true;
      if (filter === 'open') return ['open', 'waiting-customer', 'waiting-internal'].indexOf(i.status) !== -1;
      if (filter === 'breached') return summary.breachedIds.indexOf(i.id) !== -1;
      return i.status === filter;
    });
    function issueActions(issue) {
      var acts = [];
      function btn(to, text, kind) {
        return '<button type="button" class="btn btn-sm ' + (kind || 'btn-ghost') +
          '" data-issue-to="' + to + '" data-issue-id="' + esc(issue.id) + '">' + esc(text) + '</button>';
      }
      if (issue.status === 'open') {
        acts.push(btn('waiting-customer', 'Waiting on customer'));
        acts.push(btn('waiting-internal', 'Waiting internally'));
      }
      if (issue.status === 'waiting-customer' || issue.status === 'waiting-internal') {
        acts.push(btn('open', 'Back to open'));
      }
      if (issue.status === 'resolved') { acts.push(btn('closed', 'Close')); acts.push(btn('open', 'Reopen')); }
      if (issue.status === 'closed') acts.push(btn('open', 'Reopen'));
      var resolve = ['open', 'waiting-customer', 'waiting-internal'].indexOf(issue.status) !== -1
        ? '<form class="inline-form" data-issue-resolve="' + esc(issue.id) + '">' +
          '<label class="sr-only" for="resolve-' + esc(issue.id) + '">Resolution note</label>' +
          '<input id="resolve-' + esc(issue.id) + '" placeholder="Resolution note (required)" required>' +
          '<button type="submit" class="btn btn-sm btn-primary">Resolve</button></form>' : '';
      return (acts.length || resolve) ? '<div class="actions">' + acts.join('') + resolve + '</div>' : '';
    }
    return pageHead('Support', 'Complaints and questions.' + sampleMixNote(['issues'])) +
      '<div class="grid grid-cards">' +
      statCard('Open issues', summary.open, 'Across all categories') +
      statCard('Past response target', summary.breached, 'First response target: 1 business day') +
      statCard('Resolved or closed', summary.resolved, 'Resolution note required') +
      statCard('Reopened', summary.reopened, 'Repeat issues point to a process fix') +
      '</div>' +
      '<details class="card create-order"><summary>+ New issue</summary>' +
      '<form id="add-issue" class="form-grid">' +
      '<div><label for="issue-title">Issue</label><input id="issue-title" required placeholder="Short summary"></div>' +
      '<div><label for="issue-customer">Customer</label><select id="issue-customer"><option value="">Not linked</option>' +
      arr(state.customers).map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>';
      }).join('') + '</select></div>' +
      '<div><label for="issue-category">Category</label><select id="issue-category">' +
      ['size-fit', 'delivery', 'quality', 'payment', 'exchange', 'complaint', 'other'].map(function (c) {
        return '<option value="' + c + '">' + label(c) + '</option>';
      }).join('') + '</select></div>' +
      '<button type="submit" class="btn btn-primary">Create issue</button></form></details>' +
      savedViewsBar('support') +
      '<div class="toolbar">' + filterChips('data-issue-filter',
        [['open', 'Open (' + summary.open + ')'], ['breached', 'Past target (' + summary.breached + ')'],
         ['resolved', 'Resolved'], ['all', 'All (' + summary.total + ')']], filter) + '</div>' +
      (issues.length ? '<div class="row-list">' + pageSlice(issues, (ui.listPage && ui.listPage.support) || 1, 10).items.map(function (issue) {
        var cust = issue.customerId ? customerById(issue.customerId) : null;
        var breached = summary.breachedIds.indexOf(issue.id) !== -1;
        return '<article class="row-card"><div class="row-head"><div>' +
          '<span class="row-title">' + esc(issue.title) + '</span> ' + statusBadge(issue.status) + demoBadge(issue) + ' ' +
          badge(label(issue.category)) +
          (issue.priority === 'high' ? ' ' + badge('High priority', 'bad') : '') +
          (breached ? ' ' + badge('Past response target', 'bad') : '') +
          '<div class="muted small">' + esc(issue.id) + ' · ' + fmtDate(issue.createdDate) +
          ' · owner ' + esc(issue.owner || 'Store team') +
          ' · response target ' + fmtDate(issue.slaDueDate) + '</div></div></div>' +
          '<p class="small">' +
          (cust ? 'Customer <button type="button" class="chip" data-customer="' + esc(cust.id) + '">' +
            esc(cust.name) + '</button> ' : '') +
          (issue.orderId ? 'Order <button type="button" class="chip" data-open-order="' + esc(issue.orderId) + '">' +
            esc(issue.orderId) + '</button>' : '') + '</p>' +
          (issue.resolutionNote ? '<p class="small"><strong>Resolution:</strong> ' + esc(issue.resolutionNote) + '</p>' : '') +
          issueActions(issue) + '</article>';
      }).join('') + '</div>' + pagerHtml('support', pageSlice(issues, (ui.listPage && ui.listPage.support) || 1, 10).page, issues.length, 10) : emptyBox('No issues in this view.'));
  }

  /* ---------- Products ---------- */
  function viewProducts() {
    var q = ui.prodSearch.trim().toLowerCase();
    var products = arr(state.products);
    var cc = catalogueCounts(products);
    var shown = products.filter(function (p) {
      return !q || (String(p.name) + ' ' + String(p.category || '') + ' ' + displayCategory(p.category)).toLowerCase().indexOf(q) !== -1;
    });
    var paged = pageSlice(shown, ui.prodPage);
    ui.prodPage = paged.page;
    var flagged = stockFlaggedIds();
    var rows = paged.items.map(function (p) {
      var img = productImage(p);
      var s = stockOf(p);
      var flag = flagged[p.id];
      return '<tr data-row-id="' + esc(p.id) + '"><td data-label="Product"><div class="prod-cell">' +
        (img ? '<img class="thumb" src="' + esc(img) + '" alt="' + esc(p.name) + '" loading="lazy">'
             : '<span class="thumb thumb-empty">Photo unavailable</span>') +
        '<div><strong>' + esc(p.name) + '</strong>' + (flag ? ' ' + badge('Stock needs confirmation', 'warn') : '') + '<div class="muted small">' + esc(displayCategory(p.category)) + ' · sizes: ' + esc(productSizes(p).join(', ') || '—') + '</div></div></div></td>' +
        '<td data-label="Base price (₹)"><form class="price-edit" data-price-form="' + esc(p.id) + '"><label class="sr-only">Base price for ' + esc(p.name) + '</label>' +
        '<input name="price" type="number" min="0" step="1" value="' + esc(p.price) + '" required>' +
        '<button type="submit" class="btn btn-ghost btn-sm">Save price</button></form></td>' +
        '<td data-label="Stock" class="num">' + (flag ? 'Needs confirmation' : s.available + ' available') + '</td>' +
        '<td data-label="Visibility">' + (isVisible(p) ? badge('Visible', 'ok') : badge('Hidden', 'bad')) + '</td>' +
        '<td data-label=""><button type="button" class="btn btn-ghost btn-sm" data-toggle-vis="' + esc(p.id) + '">' + (isVisible(p) ? 'Hide product' : 'Show product') + '</button></td></tr>';
    }).join('');
    return pageHead('Products', cc.catalogue + ' in catalogue \u00b7 ' + cc.listed + ' listed \u00b7 ' + cc.awaitingPhotos + ' awaiting photos.') +
      '<div class="toolbar"><div class="grow"><label class="sr-only" for="prod-search">Search products</label>' +
      '<input id="prod-search" type="search" placeholder="Search product or category\u2026" value="' + esc(ui.prodSearch) + '"></div>' +
      badge(cc.catalogue + ' in catalogue') + badge(cc.listed + ' listed with photos', 'ok') +
      badge(cc.awaitingPhotos + ' awaiting photos', cc.awaitingPhotos ? 'warn' : '') +
      (cc.hidden ? badge(cc.hidden + ' hidden in Admin OS', 'bad') : '') + '</div>' +
      (shown.length
        ? '<div class="table-wrap card-table"><table><thead><tr><th>Product</th><th>Base price (₹)</th><th class="num">Stock</th><th>Visibility</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
          pagerHtml('products', ui.prodPage, shown.length)
        : emptyBox('No products match this search.'));
  }

  /* ---------- Tasks ---------- */
  function taskDone(t) { return !!(t.done || t.completed || /done|completed/.test(norm(t.status))); }
  function viewTasks() {
    var allTasks = arr(state.tasks);
    var tasks = allTasks.filter(function (t) {
      if (ui.taskFilter === 'open') return !taskDone(t);
      if (ui.taskFilter === 'done') return taskDone(t);
      return true;
    });
    return pageHead('Tasks', 'Team tasks.' + sampleMixNote(['tasks'])) +
      '<form id="add-task" class="form-grid card mb">' +
      '<div><label for="task-title">Task</label><input id="task-title" required placeholder="e.g. Pack confirmed orders"></div>' +
      '<div><label for="task-due">Due date</label><input id="task-due" type="date"></div>' +
      '<button type="submit" class="btn btn-primary">Add task</button></form>' +
      savedViewsBar('tasks') +
      '<div class="toolbar">' + filterChips('data-task-filter', [['all', 'All tasks (' + allTasks.length + ')'], ['open', 'Open (' + allTasks.filter(function (t) { return !taskDone(t); }).length + ')'], ['done', 'Done (' + allTasks.filter(function (t) { return taskDone(t); }).length + ')']], ui.taskFilter || 'all') + '</div>' +
      (tasks.length ? '<div class="row-list">' + tasks.map(function (t) {
        var done = taskDone(t);
        return '<article class="row-card"><div class="row-head"><div><span class="row-title' + (done ? ' done-title' : '') + '">' + esc(t.title) + '</span> ' +
          (done ? badge('Done', 'ok') : badge('Open', 'warn')) + demoBadge(t) +
          '<div class="muted small">Due: ' + fmtDate(t.due) + (!done && t.due && t.due < state.today ? ' ' + badge('Overdue', 'bad') : '') + (t.assignee ? ' · ' + esc(t.assignee) : '') + (t.priority ? ' · ' + esc(label(t.priority)) + ' priority' : '') + '</div></div>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-toggle-task="' + esc(t.id) + '">' + (done ? 'Reopen task' : 'Mark done') + '</button></div></article>';
      }).join('') + '</div>' : emptyBox('No tasks yet. Add the first one above.'));
  }


  /* ---------- Integrations ---------- */
  var LIFECYCLE = ['Discovered', 'Docs reviewed', 'Owner authorised', 'Connected', 'Scopes verified', 'Sandbox tested', 'Data flowing', 'Action verified', 'Monitored'];
  function lifecycleSteps(current) {
    return '<ol class="lifecycle">' + LIFECYCLE.map(function (stage, i) {
      var cls = i < current ? 'done' : (i === current ? 'current' : '');
      return '<li class="' + cls + '">' + esc(stage) + '</li>';
    }).join('') + '</ol>';
  }
  function viewIntegrations() {
    var hasSampleEvents = hasDemoRecords(['events']);
    var items = [
      { name: 'Catalogue & storefront sync', stage: 6, status: 'Connected \u2014 live', connected: true,
        flows: 'In: ' + catalogue.length + ' catalogue products from the store backend. Out: price, visibility and stock changes to the storefront.',
        sync: 'Live \u2014 prices re-validated at checkout; orders and stock in the backend.',
        failure: 'If the server cannot be reached, changes cannot sync until the connection returns; sync status is shown in the top bar.',
        next: 'Monitor sync status. No owner authorisation is pending for backend sync.' },
      { name: 'Website orders sync', stage: 6, status: 'Connected \u2014 live', connected: true,
        flows: 'In: live website orders as customers place them. Out: order status and fulfilment updates recorded in Admin OS.',
        sync: 'Live \u2014 new website orders arrive here as real records (no Sample badge).',
        failure: 'If the server cannot be reached, new orders cannot load until the connection returns.',
        next: 'Monitor sync status. Payment capture still needs a payment gateway (below).' },
      { name: 'Website leads sync', stage: 6, status: 'Connected \u2014 live', connected: true,
        flows: 'In: live website enquiries as leads. Out: none \u2014 nothing is messaged from here.',
        sync: 'Live \u2014 new website enquiries arrive here as real records (no Sample badge).',
        failure: 'WhatsApp and Instagram enquiries do not arrive here; those channels are Not connected below.',
        next: 'Monitor sync status. Connect WhatsApp/Instagram separately when authorised.' },
      { name: 'Website analytics (server events)', stage: 6, status: 'Connected \u2014 live', connected: true,
        flows: 'In: first-party website events (sessions, product views, searches, cart and purchase steps) recorded on the server. Out: none.',
        sync: hasSampleEvents
          ? 'Live \u2014 real website events feed Intelligence, shown with sample history until demo data is reset.'
          : 'Live \u2014 real website events feed Intelligence.',
        failure: hasSampleEvents ? 'Includes sample history.' : 'No sample history in this workspace.',
        next: 'Monitor event flow. Google Analytics 4 below is an optional addition, not the source of Intelligence figures.' },
      { name: 'Payment gateway', stage: 0, status: 'Not connected',
        flows: 'In: payment success/failure, refund status, settlement reports. Out: payment links, refund requests.',
        sync: 'Never — no provider account connected yet.',
        failure: 'No live payments can be taken or verified here yet.',
        next: 'Owner authorises provider account, then scopes, sandbox payment + refund test, webhook signature check.' },
      { name: 'WhatsApp Business', stage: 0, status: 'Not connected',
        flows: 'In: customer messages, delivery/read receipts. Out: order updates, replies (consent re-checked at send time).',
        sync: 'Never — no WhatsApp number connected yet.',
        failure: 'Replies written here are not sent to customers.',
        next: 'Owner authorises WhatsApp Business number, template approval, sandbox send/receive test.' },
      { name: 'Instagram', stage: 0, status: 'Not connected',
        flows: 'In: DMs, comments, mentions. Out: replies, catalogue/product tags where the platform allows.',
        sync: 'Never — no Instagram account connected yet.',
        failure: 'No DMs or comments arrive here; nothing can be published from here.',
        next: 'Owner authorises Meta app + account, scope review, sandbox message test.' },
      { name: 'Facebook', stage: 0, status: 'Not connected',
        flows: 'In: Messenger chats, page comments. Out: replies, catalogue sync where the platform allows.',
        sync: 'Never — no Facebook page connected yet.',
        failure: 'No Messenger chats arrive here; nothing can be published from here.',
        next: 'Owner authorises Meta app + page, scope review, sandbox message test.' },
      { name: 'Courier / shipping', stage: 0, status: 'Not connected',
        flows: 'In: AWB/tracking status, delivery proof, COD remittance. Out: shipment creation, pickup requests.',
        sync: 'Never — no courier account connected yet.',
        failure: 'No labels, tracking or COD remittance reconciliation from a courier.',
        next: 'Owner authorises courier account, sandbox shipment + tracking webhook test.' },
      { name: 'Google Analytics 4', stage: 0, status: 'Not connected',
        flows: 'In: aggregate sessions, product views, funnel and purchase events. Out: none.',
        sync: 'Never — no analytics property connected yet.',
        failure: hasSampleEvents
          ? 'Intelligence uses live first-party server events (with sample history until reset), not GA4 data.'
          : 'Intelligence uses live first-party server events, not GA4 data.',
        next: 'Owner creates the property, consent banner first, then product/cart/checkout/purchase events are verified.' },
      { name: 'Google Search Console', stage: 0, status: 'Not connected',
        flows: 'In: search queries, clicks, impressions and position. Out: none.',
        sync: 'Never — the website property is not verified yet.',
        failure: 'Google search demand is not visible in this admin.',
        next: 'Owner verifies the website property, then read-only access and a data freshness check.' },
      { name: 'Meta (Instagram and Facebook publishing)', stage: 0, status: 'Not connected',
        flows: 'In: post performance and messages. Out: approved posts, where the platform allows.',
        sync: 'Never — no Meta account connected yet.',
        failure: 'Socials plans and approves content here; publishing happens outside this system.',
        next: 'Use Meta Business Suite manually first; API publishing only after app review and business verification.' },
      { name: 'Google Ads', stage: 0, status: 'Not connected',
        flows: 'In: ad spend and campaign results. Out: product feed where applicable.',
        sync: 'Never — no advertising account connected yet.',
        failure: 'No ad-spend data in this admin; finance shows ad spend as missing.',
        next: 'Connect only when paid advertising begins, with server events for purchase measurement.' },
      { name: 'Email', stage: 0, status: 'Not connected',
        flows: 'In: customer emails. Out: order confirmations, invoices, support replies.',
        sync: 'Never — support email itself is not confirmed yet (see Settings).',
        failure: 'No email can be received or sent from here.',
        next: 'Confirm the working support inbox first, then owner authorisation and sandbox send test.' },
      { name: 'Provider webhooks (payment / courier / WhatsApp callbacks)', stage: 0, status: 'Not connected',
        flows: 'In: payment, courier, WhatsApp and social provider callbacks. Each event must carry identity, version, timestamp and idempotency key so duplicates never duplicate money or stock effects. (First-party website events above are separate and already live.)',
        sync: 'Never — no provider webhook endpoint is deployed.',
        failure: 'Provider events cannot reach Admin OS yet.',
        next: 'Deploy signed webhook endpoint with replay protection, dead-letter queue and event log.' }
    ];
    var connectedCount = items.filter(function (it) { return it.connected; }).length;
    return pageHead('Integrations', 'Connections and their status.') +
      '<div class="card mb"><h3>' + connectedCount + ' of ' + items.length + ' connected</h3>' +
      '<p class="muted small">' + connectedCount + ' live: catalogue, orders, leads, events. External providers not connected.</p></div>' +
      '<div class="row-list">' + items.map(function (it) {
        return '<article class="row-card"><div class="row-head"><span class="row-title">' + esc(it.name) + '</span>' +
          badge(it.status, it.connected ? 'ok' : 'warn') + '</div>' +
          '<p class="small"><strong>Stage:</strong> ' + esc(LIFECYCLE[it.stage]) + ' (' + (it.stage + 1) + ' of ' + LIFECYCLE.length + ') · <strong>Last sync:</strong> ' + esc(it.sync) + '</p>' +
          '<details><summary>Data flows, failure state and next step</summary>' +
          lifecycleSteps(it.stage) +
          '<p class="small"><strong>Data flows:</strong> ' + esc(it.flows) + '</p>' +
          '<p class="small"><strong>Failure state:</strong> ' + esc(it.failure) + '</p>' +
          '<p class="small"><strong>Next step:</strong> ' + esc(it.next) + '</p></details></article>';
      }).join('') + '</div>';
  }

  /* ---------- Site Health ---------- */
  function viewHealth() {
    var products = arr(state.products);
    var cc = catalogueCounts(products);
    var zeroStock = products.filter(function (p) { return stockOf(p).available <= 0; }).length;
    var checks = [
      ['Catalogue products', cc.catalogue, 'Products in the catalogue'],
      ['Listed on storefront', cc.listed, 'Visible with photos \u2014 what shoppers see listed'],
      ['Awaiting photos', cc.awaitingPhotos, 'In the catalogue but not listed until photos are added'],
      ['Hidden in Admin OS', cc.hidden, 'Hidden here \u2014 catalogue sync is live, so hidden products stay off the storefront'],
      ['Zero total stock', zeroStock, 'No available stock across all sizes. Inventory \u201cOut of stock\u201d counts visible products with any one size at zero \u2014 a different count'],
      ['Stock to confirm', (counts() && counts().stockNeedsConfirmation) || 0, 'Recorded stock figures that need confirmation'],
      ['Ledger entries', arr(state.ledger).length, 'Stock movements recorded'],
      ['Orders', arr(state.orders).length, 'Orders recorded' + (hasDemoRecords(['orders']) ? ' \u2014 includes sample records until reset' : '')],
      ['Customers', arr(state.customers).length, 'Customer records' + (hasDemoRecords(['customers']) ? ' \u2014 includes sample records until reset' : '')]
    ];
    var healthLinks = { 'Awaiting photos': 'products', 'Zero total stock': 'inventory',
      'Stock to confirm': 'inventory', 'Orders': 'orders', 'Customers': 'customers' };
    return pageHead('Site Health', 'Catalogue and workspace checks.') +
      '<div class="grid grid-cards">' + checks.map(function (c) {
        var inner = '<div class="stat-label">' + esc(c[0]) + '</div><div class="stat-num">' + num(c[1]) +
          '</div><div class="stat-hint">' + esc(c[2]) + (healthLinks[c[0]] ? ' Tap to open.' : '') + '</div>';
        return healthLinks[c[0]]
          ? '<button type="button" class="card" data-go-module="' + healthLinks[c[0]] + '">' + inner + '</button>'
          : '<div class="card">' + inner + '</div>';
      }).join('') + '</div>' +
      '<div class="chart-grid">' + pipelineChart() +
      '<div class="card"><h3>Catalogue visibility</h3><p>' + cc.catalogue + ' in catalogue \u00b7 ' +
        cc.listed + ' listed on the storefront with photos \u00b7 ' + cc.awaitingPhotos + ' awaiting photos' +
        (cc.hidden ? ' \u00b7 ' + cc.hidden + ' hidden in Admin OS' : '') + '.' +
      '</p><p class="muted small">Catalogue, stock, website orders, website leads and website events sync live through the store backend; external providers remain Not connected (see Integrations).</p></div></div>' +
      '<section class="section"><h3>Integrations</h3><div class="card"><p>Connection status, lifecycle stage, data flows and failure state for every provider are in the Integrations section.</p>' +
      '<div class="actions"><button type="button" class="btn btn-ghost btn-sm" data-go-module="integrations">Open Integrations</button></div></div></section>';
  }

  /* ---------- Settings ---------- */
  function viewSettings() {
    var s = state.settings || {};
    return pageHead('Settings', 'Store details and policy.') +
      '<div class="note mb">Internal only — does not publish to storefront. Exchange window feeds Returns.' +
      (isOwnerRole() ? '' : ' Store settings are owner-only; your saved views and notification reads stay yours.') + '</div>' +
      (isOwnerRole() ? '<form id="settings-form" class="card"><div class="form-grid">' +
      '<div><label for="set-whatsapp">WhatsApp / phone</label><input id="set-whatsapp" type="tel" value="' + esc(s.whatsapp || s.phone || '') + '"></div>' +
      '<div><label for="set-address">Store address</label><input id="set-address" type="text" value="' + esc(s.address || '') + '"></div>' +
      '<div><label for="set-hours">Store hours</label><input id="set-hours" type="text" value="' + esc(s.hours || '') + '"></div>' +
      '<div><label for="set-exchange">Exchange window (days)</label><input id="set-exchange" type="number" min="1" max="365" step="1" required value="' + esc(s.exchangeDays != null ? s.exchangeDays : 7) + '"></div>' +
      '<div><label for="set-email">Support email</label><input id="set-email" type="email" value="' + esc(s.email || '') + '" placeholder="Not set">' +
      '<p class="muted small">Add the verified support email once confirmed.</p></div>' +
      '</div><div class="actions"><button type="submit" class="btn btn-primary">Save settings</button></div></form>' : '') +
      festivalSettingsHtml() +
      '<section class="section card"><h3>Policies summary</h3><ul class="timeline">' +
      '<li><strong>Exchange:</strong> ' + esc(s.exchangeDays != null ? s.exchangeDays : 7) + '-day exchange window from delivery.</li>' +
      '<li><strong>Store credit:</strong> approved returns issue store credit, not a cash refund. Validity to be confirmed by owner.</li>' +
      '<li><strong>Cash on Delivery:</strong> COD is available; COD orders are verified before dispatch and collected on delivery.</li>' +
      '</ul><p class="muted small">Confirm the final policies before publishing them on the storefront.</p></section>';
  }


  /* ---------- Shipping ---------- */
  function shipmentActions(row) {
    var sh = row.shipment, o = row.order;
    if (!sh) return '';
    var acts = [];
    function btn(action, text, primary) {
      return '<button type="button" class="btn btn-sm ' + (primary ? 'btn-primary' : 'btn-ghost') +
        '" data-shipment-action="' + action + '" data-shipment-id="' + esc(sh.id) + '">' + esc(text) + '</button>';
    }
    var avail = Core.orderActionAvailability ? Core.orderActionAvailability(state, o) : {};
    function blockedBtn(action, text, coreAction) {
      var a = avail[coreAction];
      if (a && !a.allowed) {
        return '<span class="action-with-reason"><button type="button" class="btn btn-sm btn-primary" disabled title="' +
          esc(a.reason) + '">' + esc(text) + '</button><span class="muted small">' + esc(a.reason) + '</span></span>';
      }
      return btn(action, text, true);
    }
    if (sh.status === 'to-pack') acts.push(blockedBtn('pack', 'Pack order', 'pack'));
    if (sh.status === 'packed') {
      if (isCod(o) && !o.codVerified) {
        acts.push('<button type="button" class="btn btn-sm btn-primary" data-go-cod-desk="' +
          esc(o.id) + '">Confirm COD in desk first</button>');
      }
      acts.push(blockedBtn('dispatch', 'Mark dispatched (demo — no courier connected)', 'ship'));
    }
    if (sh.status === 'in-transit' || sh.status === 'dispatched-demo') {
      acts.push(btn('out_for_delivery', 'Out for delivery'));
      acts.push(btn('deliver', 'Mark delivered', true));
    }
    if (sh.status === 'out-for-delivery') acts.push(btn('deliver', 'Mark delivered', true));
    if (['in-transit', 'out-for-delivery', 'dispatched-demo'].indexOf(sh.status) !== -1) {
      acts.push('<form class="inline-form" data-ndr-form="' + esc(sh.id) + '">' +
        '<label class="sr-only" for="ndr-' + esc(sh.id) + '">NDR reason</label>' +
        '<select id="ndr-' + esc(sh.id) + '" name="reason">' +
        ['not-available', 'wrong-address', 'phone-unreachable', 'refused'].map(function (r) {
          return '<option value="' + r + '">' + label(r) + '</option>';
        }).join('') + '</select>' +
        '<button type="submit" class="btn btn-sm btn-ghost">Record failed delivery (NDR)</button></form>');
    }
    if (sh.status === 'ndr') {
      acts.push(btn('reattempt', 'Reattempt delivery', true));
      acts.push(btn('initiate_rto', 'Start return to origin (RTO)'));
    }
    if (sh.status === 'rto-initiated') acts.push(btn('receive_rto', 'Receive RTO back into stock', true));
    if (canMoney() && isCod(o) && o.status === 'delivered' && o.paymentStatus !== 'collected') {
      var ca = avail.collect_cod;
      if (ca && !ca.allowed) {
        acts.push('<span class="action-with-reason"><button type="button" class="btn btn-sm btn-primary" disabled title="' +
          esc(ca.reason) + '">Collect COD ' + money(num(o.total) - num(o.creditApplied)) +
          '</button><span class="muted small">' + esc(ca.reason) + '</span></span>');
      } else {
        acts.push('<button type="button" class="btn btn-sm btn-primary" data-order-action="collect_cod" data-order-id="' +
          esc(o.id) + '">Collect COD ' + money(num(o.total) - num(o.creditApplied)) + '</button>');
      }
    }
    return acts.length ? '<div class="actions">' + acts.join('') + '</div>' : '';
  }
  function viewShipping() {
    var summary = Core.fulfilmentSummary(state);
    var tab = ui.shipTab || 'to-pack';
    var rows = Core.shipmentQueue(state, tab);
    var fin = Core.financeSummary(state);
    var tabs = [['to-pack', 'To pack'], ['packed', 'Packed'], ['shipped', 'Shipped'],
      ['ndr', 'NDR — action needed'], ['rto', 'RTO'], ['cod', 'COD cash pending']];
    var list = rows.map(function (row) {
      var o = row.order, sh = row.shipment, cust = customerById(o.customerId);
      var items = arr(o.items).map(function (it) {
        return esc(it.name || it.productId) + ' (' + esc(it.size) + ' × ' + num(it.qty) + ')';
      }).join(', ');
      return '<article class="row-card"><div class="row-head"><div>' +
        '<label class="ops-check"><input type="checkbox" data-ops-select="' + esc(o.id) + '" aria-label="Select order ' + esc(o.id) + '"></label> ' +
        '<span class="row-title">' + esc(o.id) + '</span> ' + statusBadge(sh ? sh.status : o.status) + demoBadge(o.demo ? o : sh) + ' ' +
        badge(label(o.paymentMethod) + ' · ' + label(o.paymentStatus)) +
        '<div class="muted small">' + esc(cust ? cust.name : 'Unknown customer') +
        (cust && cust.city ? ' · ' + esc(cust.city) : '') + ' · ordered ' + fmtDate(o.createdAt) +
        (sh && sh.awb ? ' · AWB ' + esc(sh.awb) + ' (demo)' : '') +
        (sh && sh.ndrReason ? ' · NDR: ' + esc(label(sh.ndrReason)) + ' · attempts ' + num(sh.ndrAttempts) : '') +
        '</div><div class="small">' + items + '</div></div>' +
        '<div><strong>' + money(tab === 'cod' ? row.amount : o.total) + '</strong> ' +
        '<button type="button" class="btn btn-ghost btn-sm" data-open-order="' + esc(o.id) + '">Open order</button></div></div>' +
        shipmentActions(row) + ndrOpsHtml(row) +
        (sh && sh.status !== 'ndr' ? '<p>' + assignControl('shipment', sh, 24) + '</p>' : '') +
        '</article>';
    }).join('');
    return pageHead('Shipping', 'Packing, delivery and COD cash.') +
      sampleNote('Courier not connected. Includes sample orders.', ['orders', 'shipments'], 'Courier not connected.') +
      '<div class="grid grid-cards">' +
      statCard('To pack', summary.tabs['to-pack'], 'Confirmed orders in the packing queue') +
      statCard('NDR — action needed', summary.tabs.ndr, 'Failed deliveries waiting for a decision') +
      statCard('RTO', summary.tabs.rto, 'Returning or received back') +
      statCard('COD cash pending', money(summary.codPendingAmount),
        summary.codPendingCount + ' orders — equals Finance COD pending ' + money(fin.codPendingCourier)) +
      '</div>' +
      savedViewsBar('shipping') +
      '<div class="toolbar">' + filterChips('data-ship-tab',
        tabs.map(function (t) { return [t[0], t[1] + ' (' + summary.tabs[t[0]] + ')']; }), tab) + '</div>' +
      bulkBarHtml('shipping') + opsPrintSection() +
      (tab === 'cod'
        ? '<p class="note mb">This list reconciles to Finance: the orders below add up to ' +
          money(summary.codPendingAmount) + ', the same COD pending figure shown in Finance (' +
          money(fin.codPendingCourier) + '). Shipped tab includes NDR and RTO shipments still undelivered.</p>'
        : '') +
      (rows.length ? '<div class="row-list">' + list + '</div>'
        : emptyBox('Nothing in this queue. New confirmed orders appear under To pack.'));
  }

  /* ---------- Site Content ---------- */
  function viewSiteContent() {
    var summary = Core.contentSummary(state);
    var pageActions = function (p) {
      var acts = [];
      function btn(to, text, primary) {
        return '<button type="button" class="btn btn-sm ' + (primary ? 'btn-primary' : 'btn-ghost') +
          '" data-site-page-to="' + to + '" data-site-page-id="' + esc(p.id) + '">' + esc(text) + '</button>';
      }
      if (p.status === 'draft') acts.push(btn('in-review', 'Send for review', true));
      if (p.status === 'in-review') { if (p.kind === 'policy' ? isOwnerRole() : canApprove()) acts.push(btn('approved', 'Approve', true)); acts.push(btn('draft', 'Back to draft')); }
      if (p.status === 'approved' && (p.kind === 'policy' ? isOwnerRole() : canApprove())) acts.push(btn('published-demo', 'Mark published (demo)', true));
      if (p.status === 'published-demo' && canApprove()) acts.push(btn('draft', 'Back to draft'));
      if (p.status !== 'archived' &&
          (['approved', 'published-demo'].indexOf(p.status) === -1 || canApprove()))
        acts.push(btn('archived', 'Archive'));
      else acts.push(btn('draft', 'Restore to draft'));
      return '<div class="actions">' + acts.join('') + '</div>';
    };
    var bannerActions = function (b) {
      var acts = [];
      function btn(to, text, primary) {
        return '<button type="button" class="btn btn-sm ' + (primary ? 'btn-primary' : 'btn-ghost') +
          '" data-site-banner-to="' + to + '" data-site-banner-id="' + esc(b.id) + '">' + esc(text) + '</button>';
      }
      if ((b.status === 'draft' || b.status === 'paused') && canApprove()) acts.push(btn('active', 'Mark active (demo)', true));
      if (b.status === 'active') acts.push(btn('paused', 'Pause'));
      if (b.status !== 'archived') acts.push(btn('archived', 'Archive'));
      else acts.push(btn('draft', 'Restore to draft'));
      return '<div class="actions">' + acts.join('') + '</div>';
    };
    return pageHead('Site Content', 'Website content and approvals.') +
      '<div class="note mb">Page/banner publishing not connected — approvals here are demo records. Sample items badged “Sample”.</div>' +
      '<div class="grid grid-cards">' +
      statCard('Pages', summary.pages, 'Home, story, size guide, policies and contact') +
      statCard('Active banners', summary.activeBanners, 'Within their dates, in demo records') +
      statCard('Hygiene issues', summary.issueCount, 'SEO, stale policy, banner and contact checks below') +
      statCard('Waiting for approval', summary.byStatus['in-review'] || 0, 'Pages in review') +
      '</div>' +
      '<details class="card mb"><summary>Hygiene checks (' + summary.issueCount + ')</summary>' +
      (summary.issues.length
        ? '<ul class="timeline">' + summary.issues.map(function (i) {
            return '<li>' + badge(label(i.kind), 'warn') + ' ' + esc(i.detail) + '</li>';
          }).join('') + '</ul>'
        : emptyBox('No hygiene issues. Every check passes on the current records.')) + '</details>' +
      '<section class="section"><h3>Pages</h3>' +
      (arr(state.sitePages).length ? '<div class="row-list">' +
      arr(state.sitePages).map(function (p) {
        return '<article class="row-card"><div class="row-head"><div>' +
          '<span class="row-title">' + esc(p.title) + '</span> ' + statusBadge(p.status) + demoBadge(p) + ' ' + badge(label(p.kind)) +
          '<div class="muted small">/' + esc(p.slug) + ' · updated ' + fmtDate(p.updatedDate) +
          (p.updatedBy ? ' by ' + esc(p.updatedBy) : '') +
          (p.approvedBy ? ' · approved by ' + esc(p.approvedBy) : '') + '</div>' +
          '<p class="small">' + esc(p.bodySummary || '') + '</p>' +
          '<p class="muted small">SEO title: ' + esc(p.seoTitle || 'missing') +
          ' · SEO description: ' + esc(p.seoDescription || 'missing') + '</p></div></div>' +
          pageActions(p) + '</article>';
      }).join('') + '</div>' : emptyBox('No site pages yet.')) + '</section>' +
      '<section class="section"><h3>Banners and announcements</h3>' +
      (arr(state.siteBanners).length ? '<div class="row-list">' +
      arr(state.siteBanners).map(function (b) {
        return '<article class="row-card"><div class="row-head"><div>' +
          '<span class="row-title">' + esc(b.text) + '</span> ' + statusBadge(b.status) + demoBadge(b) +
          '<div class="muted small">' + (b.startsDate ? fmtDate(b.startsDate) : 'No start date') +
          ' – ' + (b.endsDate ? fmtDate(b.endsDate) : 'no end date') +
          (b.linkTarget ? ' · links to ' + esc(b.linkTarget) : '') + '</div></div></div>' +
          bannerActions(b) + '</article>';
      }).join('') + '</div>' : emptyBox('No banners yet.')) + '</section>';
  }

  /* ---------- Purchases ---------- */
  function viewPurchases() {
    var summary = Core.purchaseSummary(state);
    var payables = Core.vendorPayables(state);
    var incoming = Core.incomingBySize(state);
    var vendorName = function (id) {
      var v = arr(state.vendors).filter(function (x) { return x.id === id; })[0];
      return v ? v.name : id;
    };
    var poList = arr(state.purchaseOrders).slice().reverse().filter(function (po) {
      if (ui.purchaseFilter === 'action') {
        var overdue = ['ordered','partially-received'].indexOf(po.status) !== -1 && po.expectedDate && po.expectedDate < state.today;
        var recvVal = arr(po.receivedLines).reduce(function (n, r) { var l = arr(po.lines).filter(function (x) { return x.productId === r.productId && String(x.size) === String(r.size); })[0]; return n + (l ? num(r.qty) * l.unitCost : 0); }, 0);
        return overdue || (['partially-received','received'].indexOf(po.status) !== -1 && recvVal - num(po.amountPaid) > 0);
      }
      if (ui.purchaseFilter === 'payable') return ['partially-received','received'].indexOf(po.status) !== -1;
      if (ui.purchaseFilter === 'overdue-incoming') return ['ordered','partially-received'].indexOf(po.status) !== -1 && po.expectedDate && po.expectedDate < state.today;
      return true;
    });
    var poRows = poList.map(function (po) {
      var total = Core.purchaseOrderTotal(po);
      var receivedValue = arr(po.receivedLines).reduce(function (n, r) { var l = arr(po.lines).filter(function (x) { return x.productId === r.productId && String(x.size) === String(r.size); })[0]; return n + (l ? num(r.qty) * l.unitCost : 0); }, 0);
      var payable = Math.max(0, receivedValue - num(po.amountPaid));
      var lines = arr(po.lines).map(function (l) {
        var p = productById(l.productId);
        var received = arr(po.receivedLines).filter(function (r) {
          return r.productId === l.productId && String(r.size) === String(l.size);
        }).reduce(function (n, r) { return n + num(r.qty); }, 0);
        return '<li>' + esc(p ? p.name : l.productId) + ' · size ' + esc(l.size) +
          ' · ordered ' + num(l.qty) + ' · received ' + received +
          ' · sample cost ' + money(l.unitCost) + ' each</li>';
      }).join('');
      var acts = [];
      if (po.status === 'draft') {
        acts.push('<button type="button" class="btn btn-sm btn-primary" data-po-to="ordered" data-po-id="' +
          esc(po.id) + '">Mark ordered (demo — nothing sent to vendor)</button>');
        acts.push('<button type="button" class="btn btn-sm btn-ghost" data-po-to="cancelled" data-po-id="' +
          esc(po.id) + '">Cancel</button>');
      }
      if (po.status === 'ordered') {
        acts.push('<button type="button" class="btn btn-sm btn-ghost" data-po-to="cancelled" data-po-id="' +
          esc(po.id) + '">Cancel</button>');
      }
      var receiveForm = '';
      if (po.status === 'ordered' || po.status === 'partially-received') {
        receiveForm = arr(po.lines).map(function (l, i) {
          var received = arr(po.receivedLines).filter(function (r) {
            return r.productId === l.productId && String(r.size) === String(l.size);
          }).reduce(function (n, r) { return n + num(r.qty); }, 0);
          var remaining = num(l.qty) - received;
          if (remaining <= 0) return '';
          return '<form class="inline-form" data-receive-form="' + esc(po.id) + '">' +
            '<input type="hidden" name="productId" value="' + esc(l.productId) + '">' +
            '<input type="hidden" name="size" value="' + esc(l.size) + '">' +
            '<label>Receive size ' + esc(l.size) + ' (remaining ' + remaining + ')' +
            ' <input name="qty" type="number" min="0" max="' + remaining + '" step="1" value="' + remaining + '" required></label>' +
            '<label>Rejected <input name="rejectedQty" type="number" min="0" step="1" value="0"></label>' +
            '<button type="submit" class="btn btn-sm btn-primary">Receive into stock</button></form>';
        }).join('');
      }
      var payForm = isOwnerRole() && payable > 0 && po.status !== 'draft' && po.status !== 'cancelled'
        ? '<form class="inline-form" data-po-pay="' + esc(po.id) + '">' +
          '<label>Record vendor payment (₹) <input name="amount" type="number" min="1" max="' + payable +
          '" step="1" required></label>' +
          '<button type="submit" class="btn btn-sm btn-ghost">Record payment</button></form>' : '';
      return '<article class="row-card"><div class="row-head"><div>' +
        '<span class="row-title">' + esc(po.id) + '</span> ' + statusBadge(po.status) + demoBadge(po) +
        '<div class="muted small">' + esc(vendorName(po.vendorId)) +
        (po.orderedDate ? ' · ordered ' + fmtDate(po.orderedDate) : '') +
        (po.expectedDate ? ' · expected ' + fmtDate(po.expectedDate) : '') + '</div>' +
        '<ul class="timeline">' + lines + '</ul></div>' +
        '<div><strong>' + money(total) + '</strong><div class="muted small">paid ' + money(po.amountPaid) +
        ' · received value ' + money(receivedValue) + ' · payable ' + money(payable) + '</div></div></div>' +
        (acts.length ? '<div class="actions">' + acts.join('') + '</div>' : '') +
        receiveForm + payForm + '</article>';
    }).join('');
    var marginRows = [];
    var seenProduct = {};
    arr(state.purchaseOrders).forEach(function (po) {
      arr(po.lines).forEach(function (l) {
        if (seenProduct[l.productId]) return;
        seenProduct[l.productId] = true;
        var g = Core.marginGuard(state, l.productId);
        var p = productById(l.productId);
        marginRows.push('<tr><td>' + esc(p ? p.name : l.productId) + '</td><td class="num">' + money(g.price) +
          '</td><td class="num">' + money(g.cost) + ' (sample)</td><td class="num">' + money(g.margin) +
          ' (' + g.marginPct + '%)</td><td>' + (g.belowFloor ? badge('Below 30% demo floor', 'warn') : badge('Above demo floor', 'ok')) +
          '</td></tr>');
      });
    });
    var suggestions = Core.reorderSuggestions(state, 10);
    var productOpts = arr(state.products).filter(isVisible).slice(0, 154).map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.name) + (productImage(p) ? '' : ' (awaiting photo — not listed on storefront)') + ' — ' + money(p.price) + '</option>';
    }).join('');
    return pageHead('Purchases', 'Incoming stock and payables.') +
      sampleNote('Sample vendors and costs. Incoming stock is not available stock.', ['vendors', 'purchaseOrders'], 'Incoming stock is not available stock.') +
      '<div class="grid grid-cards">' +
      statCard('Purchase orders', summary.total, 'Draft, ordered, receiving and received') +
      statCard('Incoming units', summary.incomingUnits, 'Ordered but not yet received — not available to sell') +
      statCard('Overdue incoming', summary.overdueIncoming, 'Expected date has passed') +
      statCard('Payable to vendors', money(summary.payableTotal), hasDemoRecords(['purchaseOrders']) ? 'Sample PO totals minus recorded payments' : 'PO totals minus recorded payments') +
      '</div>' +
      '<details class="card create-order"><summary>+ New vendor</summary>' +
      '<form id="add-vendor" class="form-grid">' +
      '<div><label for="vendor-name">Vendor name</label><input id="vendor-name" required></div>' +
      '<div><label for="vendor-city">City</label><input id="vendor-city"></div>' +
      '<div><label for="vendor-terms">Payment terms</label><input id="vendor-terms" placeholder="e.g. 15 days"></div>' +
      '<button type="submit" class="btn btn-primary">Add vendor</button></form></details>' +
      '<details class="card create-order"><summary>+ New purchase order (draft)</summary>' +
      '<form id="create-po" class="form-grid">' +
      '<div><label for="po-vendor">Vendor</label><select id="po-vendor" required>' +
      arr(state.vendors).map(function (v) { return '<option value="' + esc(v.id) + '">' + esc(v.name) + '</option>'; }).join('') +
      '</select></div>' +
      '<div><label for="po-product">Product</label><select id="po-product" required>' + productOpts + '</select></div>' +
      '<div><label for="po-size">Size</label><select id="po-size" required></select></div>' +
      '<div><label for="po-qty">Quantity</label><input id="po-qty" type="number" min="1" step="1" value="5" required></div>' +
      '<div><label for="po-cost">Unit cost (₹)</label><input id="po-cost" type="number" min="1" step="1" required></div>' +
      '<div><label for="po-expected">Expected date</label><input id="po-expected" type="date"></div>' +
      '<button type="submit" class="btn btn-primary">Create draft PO</button></form></details>' +
      '<section class="section"><h3>Purchase orders</h3>' +
      (poRows ? '<div class="row-list">' + poRows + '</div>' : emptyBox('No purchase orders yet.')) + '</section>' +
      '<section class="section"><h3>Vendor payables</h3>' +
      simpleTable(['Vendor', '#Orders', '#Total', '#Paid', '#Payable'], payables.map(function (v) {
        return '<tr><td>' + esc(v.vendor.name) + demoBadge(v.vendor) + '</td><td class="num">' + v.orders +
          '</td><td class="num">' + money(v.total) + '</td><td class="num">' + money(v.paid) +
          '</td><td class="num">' + money(v.payable) + '</td></tr>';
      }), 'No vendors yet.') + '</section>' +
      '<section class="section"><h3>Margin guard' + (hasDemoRecords(['purchaseOrders']) ? ' (sample costs only)' : '') + '</h3>' +
      '<p class="muted small">' + (hasDemoRecords(['purchaseOrders']) ? 'Costs below come from sample purchase orders and are not verified real costs. ' : 'Costs below come from recorded purchase orders. ') +
      'Products without a recorded cost cannot be margin-checked.</p>' +
      simpleTable(['Product', '#Price', hasDemoRecords(['purchaseOrders']) ? '#Sample cost' : '#Cost', '#Margin', 'Guard'], marginRows,
        hasDemoRecords(['purchaseOrders']) ? 'No sample costs recorded yet.' : 'No costs recorded yet.') + '</section>' +
      '<section class="section"><h3>Reorder suggestions (computed, never auto-ordered)</h3>' +
      (suggestions.length
        ? simpleTable(['Product', 'Size', '#Available', '#Incoming', '#Waitlist', '#Suggested qty'],
            suggestions.map(function (r) {
              return '<tr><td>' + esc(r.name) + '</td><td>' + esc(r.size) + '</td><td class="num">' +
                r.available + '</td><td class="num">' + r.incoming + '</td><td class="num">' + r.waitlist +
                '</td><td class="num">' + r.suggestedQty + '</td></tr>';
            }))
        : emptyBox('No reorder suggestions from low stock or waitlist demand.')) +
      '<p class="muted small">Suggestion = 5 − available − incoming + waitlist, for sizes at 2 or less or with waitlist demand.</p></section>';
  }

  /* ---------- Staff & Roles ---------- */
  function viewStaff() {
    var summary = Core.staffSummary(state);
    var roles = Core.ROLE_DEFS;
    var matrix = Core.permissionMatrix();
    var roleOptions = function (current) {
      return roles.map(function (r) {
        return '<option value="' + r.key + '"' + (r.key === current ? ' selected' : '') + '>' + esc(r.label) + '</option>';
      }).join('');
    };
    var staffRows = arr(state.staff).map(function (m) {
      var lastOwner = m.roleKey === 'owner' && m.status === 'active' && summary.owners <= 1;
      return '<article class="row-card"><div class="row-head"><div>' +
        '<span class="row-title">' + esc(m.name) + '</span> ' + statusBadge(m.status) + demoBadge(m) + ' ' + badge(label(m.roleKey)) +
        '<div class="muted small">' + esc(m.id) + ' · added ' + fmtDate(m.addedDate) +
        ' · last active ' + fmtDate(m.lastActiveDate) +
        (m.email ? ' · ' + esc(m.email) : '') + '</div></div>' +
        '<div class="actions flush">' +
        '<label class="sr-only" for="role-' + esc(m.id) + '">Role for ' + esc(m.name) + '</label>' +
        '<select id="role-' + esc(m.id) + '" data-staff-role="' + esc(m.id) + '"' +
        (lastOwner ? ' disabled title="The last active Owner role cannot be changed"' : '') + '>' + roleOptions(m.roleKey) + '</select>' +
        (m.status === 'deactivated'
          ? '<button type="button" class="btn btn-sm btn-ghost" data-staff-status="active" data-staff-id="' + esc(m.id) + '">Reactivate</button>'
          : '<button type="button" class="btn btn-sm btn-danger" data-staff-status="deactivated" data-staff-id="' + esc(m.id) + '"' +
            (lastOwner ? ' disabled title="The last active Owner cannot be deactivated"' : '') + '>Deactivate</button>') +
        (lastOwner ? '<span class="muted small">Last active Owner — add another Owner first.</span>' : '') +
        '</div></div></article>';
    }).join('');
    var isOwner = !!(currentUser && currentUser.role === 'owner');
    var loginRoleOptions = '<option value="">Choose role…</option>' +
      roles.filter(function (r) { return r.key !== 'owner'; }).map(function (r) {
        return '<option value="' + r.key + '">' + esc(r.label) + '</option>';
      }).join('');
    var loginCard = '<section class="card mb"><h3>Login accounts</h3>' +
      '<p class="muted small">Login accounts are created by the owner. A login is separate from the staff ' +
      'records below, and the server enforces each login role.</p>' +
      (isOwner
        ? '<details><summary>+ Create login account</summary><form id="create-login" class="form-grid">' +
          '<div><label for="new-login-name">Name</label><input id="new-login-name" autocomplete="off" required></div>' +
          '<div><label for="new-login-email">Email</label><input id="new-login-email" type="email" autocomplete="off" required></div>' +
          '<div><label for="new-login-password">Password (at least 10 characters)</label>' +
          '<input id="new-login-password" type="password" autocomplete="new-password" minlength="10" required></div>' +
          '<div><label for="new-login-role">Role</label><select id="new-login-role" required>' + loginRoleOptions + '</select></div>' +
          '<button type="submit" class="btn btn-primary">Create login</button></form></details>' +
          '<p class="muted small">No email is sent — share the password with the person directly.</p>' +
          '<div class="actions"><button type="button" class="btn btn-ghost btn-sm" id="load-logins">Load login accounts</button></div>' +
          '<div id="login-accounts"></div>'
        : '<p class="muted small">Only the owner can create login accounts.</p>') +
      '<form id="change-password" class="form-grid mt">' +
      '<div><label for="cur-password">Current password</label><input id="cur-password" type="password" autocomplete="current-password" required></div>' +
      '<div><label for="new-password">New password (at least 10 characters)</label><input id="new-password" type="password" autocomplete="new-password" minlength="10" required></div>' +
      '<button type="submit" class="btn btn-ghost">Change my password</button></form>' +
      '</section>';
    return pageHead('Staff & Roles', 'Who can see and do what.') +
      sampleNote('Includes sample staff. Invites here create no login.', ['staff'], 'Invites here create no login.') +
      '<div class="grid grid-cards">' +
      statCard('Staff records', summary.total, summary.active + ' active') +
      statCard('Invited (demo)', summary.invitedDemo, 'No invite email sent') +
      statCard('Deactivated', summary.deactivated, 'Audit history is kept') +
      statCard('Active owners', summary.owners, 'The last owner cannot be removed') +
      '</div>' +
      (staffRows ? '<section class="section"><h3>Team</h3><div class="row-list">' + staffRows + '</div></section>' : '<section class="section"><h3>Team</h3>' + emptyBox('No staff records yet.') + '</section>') +
            '<section class="card mb"><h3>View as role (demo preview)</h3>' +
      '<p class="muted small">Preview only — the sidebar and search filter to that role\u2019s modules. ' +
      'Your real login role is enforced by the server; this preview only changes what is shown.</p>' +
      '<div class="chips" role="group" aria-label="Preview as role">' +
      roles.map(function (r) {
        return '<button type="button" class="chip' + (ui.previewRole === r.key ? ' active' : '') +
          '" data-preview-role="' + r.key + '">' + esc(r.label) + ' (' + Core.modulesForRole(r.key).length + ' modules)</button>';
      }).join('') +
      (ui.previewRole ? '<button type="button" class="chip" data-preview-role="">Exit preview</button>' : '') +
      '</div></section>' +
      '<details class="card create-order"><summary>+ Invite staff (demo record — no email sent)</summary>' +
      '<form id="invite-staff" class="form-grid">' +
      '<div><label for="staff-name">Name</label><input id="staff-name" required></div>' +
      '<div><label for="staff-email">Email</label><input id="staff-email" type="email"></div>' +
      '<div><label for="staff-role">Role</label><select id="staff-role">' + roleOptions('sales') + '</select></div>' +
      '<button type="submit" class="btn btn-primary">Add demo invite</button></form></details>' +
      loginCard +
      '<section class="section"><h3>Permission matrix</h3>' +
      '<div class="table-wrap"><table class="matrix-table"><thead><tr><th>Permission</th>' +
      roles.map(function (r) { return '<th>' + esc(r.label) + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      matrix.map(function (row) {
        return '<tr><td>' + esc(row.permission) + '</td>' + roles.map(function (r) {
          return '<td>' + (row.roles[r.key] ? 'Yes' : '—') + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div></section>';
  }

  /* ---------- Audit Log ---------- */
  function viewAuditLog() {
    var summary = Core.auditSummary(state);
    var rows = Core.auditQuery(state, {
      area: ui.auditArea || 'all', actor: ui.auditActor || 'all', q: ui.auditQ || ''
    });
    var paged = pageSlice(rows, ui.auditPage || 1);
    ui.auditPage = paged.page;
    var areas = ['all', 'orders', 'payments', 'returns', 'stock', 'price', 'settings', 'consent', 'finance', 'staff', 'automations', 'data', 'other'].filter(function (a) { return a === 'all' || (summary.byArea[a] || 0) > 0; });
    return pageHead('Audit Log', 'Who changed what, and when.') +
      '<div class="note mb">Operational record, not forensic proof.</div>' +
      '<div class="grid grid-cards audit-stats">' +
      statCard('Entries', summary.total, 'Every mutator writes an entry') +
      statCard('Showing', rows.length, 'After the filters below') +
      statCard('Actors', summary.actors.length, summary.actors.join(', ')) +
      statCard('Last price change', summary.lastPriceChange ? fmtDate(summary.lastPriceChange.at) : '—',
        summary.lastPriceChange ? summary.lastPriceChange.detail : 'None recorded') +
      '</div>' +
      '<form id="audit-filters" class="form-grid card mb audit-filters">' +
      '<div><label for="audit-area">Area</label><select id="audit-area">' +
      areas.map(function (a) {
        return '<option value="' + a + '"' + ((ui.auditArea || 'all') === a ? ' selected' : '') + '>' +
          (a === 'all' ? 'All areas' : label(a)) + ' (' + (a === 'all' ? summary.total : (summary.byArea[a] || 0)) + ')</option>';
      }).join('') + '</select></div>' +
      '<div><label for="audit-actor">Actor</label><select id="audit-actor">' +
      '<option value="all">All actors</option>' +
      summary.actors.map(function (a) {
        return '<option value="' + esc(a) + '"' + (ui.auditActor === a ? ' selected' : '') + '>' +
          esc(a) + ' (' + summary.byActor[a] + ')</option>';
      }).join('') + '</select></div>' +
      '<div><label for="audit-q">Search reference or detail</label>' +
      '<input id="audit-q" type="search" value="' + esc(ui.auditQ || '') + '" placeholder="e.g. order id"></div>' +
      '<button type="submit" class="btn btn-primary">Apply filters</button></form>' +
      (rows.length
        ? simpleTable(['When', 'Actor', 'Area', 'Action', 'Reference', 'Detail'], paged.items.map(function (e) {
            return '<tr><td>' + fmtDate(e.at) + demoBadge(e) + '</td><td>' + esc(e.actor) + '</td><td>' + esc(label(e.area)) +
              '</td><td>' + esc(label(e.action)) + '</td><td>' + esc(e.ref) + '</td><td>' + esc(e.detail) + '</td></tr>';
          })) + pagerHtml('audit', ui.auditPage, rows.length)
        : emptyBox('No audit entries match these filters.'));
  }

  /* ---------- Data & Backup ---------- */
  function viewBackup() {
    var canExport = !!(currentUser && currentUser.role === 'owner') && !ui.previewRole; // manager safe default: export owner-only (server-enforced)
    var canImport = !!(currentUser && currentUser.role === 'owner') && !ui.previewRole;
    var summary = Core.backupSummary(state);
    var kinds = Object.keys(Core.EXPORT_KINDS);
    var preview = ui.importPreview;
    return pageHead('Data & Backup', 'Export and restore your data.') +
      '<div class="note mb">Data lives on the server + this device. Offsite backups not connected — save exports safely.</div>' +
      '<div class="grid grid-cards">' +
      statCard('Last export', summary.lastExport ? fmtDate(summary.lastExport.date) : 'None recorded',
        (summary.lastExport && !summary.lastExportVerified ? 'Unverified (client-recorded) · ' : '') +
        (summary.exportOverdue ? 'Export overdue — generate a file below' : 'Within the last 30 days')) +
      statCard('Exports generated', summary.exports,
        summary.verifiedExports + ' server-verified · ' + summary.unverifiedEntries + ' unverified log entries') +
      statCard('Restores completed', summary.restores, summary.lastRestore ? 'Last ' + fmtDate(summary.lastRestore.date) : 'Restore not tested yet') +
      statCard('Records in workspace', arr(state.orders).length + ' orders',
        arr(state.customers).length + ' customers · ' + arr(state.products).length + ' products') +
      '</div>' +
      '<section class="card mb"><h3>Export</h3>' +
      '<p class="note"><strong>Privacy warning:</strong> exports contain customer names, phone numbers and order ' +
      'history. Only Owner or Manager roles should export, and the file must be stored safely. ' +
      'Fields included are listed per file below; nothing is excluded silently.</p>' +
      (canExport ? '<div class="actions">' +
      '<button type="button" class="btn btn-primary" data-export="json">Download full JSON export</button>' +
      kinds.map(function (k) {
        return '<button type="button" class="btn btn-ghost btn-sm" data-export="' + k + '">' +
          label(k.replace(/([a-z])([A-Z])/g, '$1 $2')) + ' CSV (' + arr(state[k]).length + ' rows)</button>';
      }).join('') + '</div>' : '<p class="note">Export is restricted to Owner and Manager roles.</p>') +
      '<details><summary>Fields in each CSV</summary><ul class="timeline">' +
      kinds.map(function (k) {
        return '<li><strong>' + label(k.replace(/([a-z])([A-Z])/g, '$1 $2')) + ':</strong> ' + esc(Core.EXPORT_KINDS[k].join(', ')) + '</li>';
      }).join('') + '</ul></details>' +
      '<p class="muted small">Wording matters: generating a file is not a completed backup until you have saved it somewhere safe.</p></section>' +
      '<section class="card mb"><h3>Restore / import (validated)</h3>' +
      '<p class="muted small">Choose a previously exported JSON file. It is validated first and previewed; ' +
      'current data is replaced only after you confirm. An invalid file is rejected and current data stays untouched.</p>' +
      (canImport ? '<label for="import-file">Export JSON file</label>' +
      '<input id="import-file" type="file" accept="application/json,.json">' : '<p class="note">Restore/import is restricted to the Owner role.</p>') +
      (preview
        ? (preview.ok
          ? '<div class="audience-preview"><h3>Import preview</h3><p>' + preview.counts.orders + ' orders (current ' + arr(state.orders).length + ') · ' +
            preview.counts.customers + ' customers (current ' + arr(state.customers).length + ') · ' + preview.counts.products + ' products · workspace date ' +
            esc(preview.counts.today) + '. Sample records in file: ' +
            (ui.importState ? ['orders','customers','leads','events'].reduce(function (n, k) { return n + arr(ui.importState[k]).filter(function (r) { return r.demo; }).length; }, 0) : 0) +
            '. Export the current workspace first if you may need to undo this restore.</p>' +
            '<div class="actions"><button type="button" class="btn btn-primary" id="import-confirm">' +
            'Replace current data with this file</button>' +
            '<button type="button" class="btn btn-ghost" id="import-cancel">Cancel</button></div></div>'
          : '<p class="note mt"><strong>Import rejected.</strong> ' + esc(preview.errors.slice(0, 5).join('; ')) +
            '. Current data was not changed.</p>')
        : '') +
      '</section>' +
      (hasDemoRecords()
        ? '<section class="card mb"><h3>Sample data</h3>' +
          '<p class="muted small">Remove the sample records (badged “Sample”) and keep real records, settings and price edits. Owner only. This cannot be undone — export first if you want a copy.</p>' +
          '<div class="actions"><button type="button" class="btn btn-danger" id="reset-demo"' +
          (currentUser && currentUser.role === 'owner' && !ui.previewRole ? '' : ' disabled title="Reset is owner only"') +
          '>Remove sample data</button>' +
          (currentUser && currentUser.role === 'owner' ? '' : '<span class="muted small">Reset is owner only.</span>') +
          '</div></section>'
        : '<section class="card mb"><h3>Sample data</h3>' +
          '<p class="muted small">No sample records in this workspace.</p></section>') +
      '<section class="section"><h3>Export and restore log</h3>' +
      '<p class="muted small">Verified entries are written by the server (snapshot, server export, scheduled backup). ' +
      'Unverified entries are legacy client-recorded entries; the server no longer stores client-recorded entries.</p>' +
      (arr(state.backupLog).length
        ? simpleTable(['When', 'Kind', 'Format', 'Actor', 'Source'], arr(state.backupLog).slice().reverse().map(function (b) {
            return '<tr><td>' + fmtDate(b.date) + demoBadge(b) + '</td><td>' + esc(label(b.kind)) + '</td><td>' +
              esc(label(b.format)) + '</td><td>' + esc(b.actor || '—') + '</td><td>' +
              (b.verified === true ? 'Verified (server)' : 'Unverified (client-recorded)') + '</td></tr>';
          }))
        : emptyBox('No export or restore recorded yet in this workspace.')) + '</section>';
  }


  /* ---------- event binding (re-bound after each render) ---------- */
  function on(el, event, fn) { if (el) el.addEventListener(event, fn); }
  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  /* ---------- AI Copilot (deterministic records engine) ---------- */
  function viewCopilot() {
    var log = ui.copilotLog || [];
    var chips = (Core.COPILOT_SUGGESTIONS || []).map(function (s) {
      return '<button type="button" class="btn btn-ghost btn-sm copilot-chip" data-copilot-q="' +
        esc(s) + '">' + esc(s) + '</button>';
    }).join('');
    var msgs = log.map(function (m) {
      if (m.who === 'you') return '<div class="copilot-msg you"><strong>You</strong><p>' + esc(m.text) + '</p></div>';
      var ev = (m.evidence || []).map(function (e) {
        return '<button type="button" class="btn btn-ghost btn-sm" data-go-module="' +
          esc(e.module) + '">' + esc(e.label) + '</button>';
      }).join(' ');
      return '<div class="copilot-msg bot"><strong>Copilot</strong><p>' + esc(m.text) + '</p>' +
        '<p class="muted small">Source: ' + esc(m.source || '') + ' · Period: ' + esc(m.period || '') + '</p>' +
        (ev ? '<p class="copilot-evidence">' + ev + '</p>' : '') + '</div>';
    }).join('');
    return pageHead('AI Copilot', 'Ask about your business. Answers are computed from records — never guessed.') +
      '<div class="card copilot-card">' +
      '<p class="muted small">Records engine live · LLM provider not connected yet. ' +
      'Sample records are labelled in answers.</p>' +
      '<div class="copilot-chips">' + chips + '</div>' +
      '<div class="copilot-log" id="copilot-log">' +
      (msgs || '<p class="muted">Try a suggested question, or type your own — English or simple Hinglish.</p>') +
      '</div>' +
      '<form id="copilot-form" class="copilot-form">' +
      '<label class="sr-only" for="copilot-input">Ask Copilot</label>' +
      '<input id="copilot-input" type="text" maxlength="300" autocomplete="off" ' +
      'placeholder="e.g. Is hafte revenue kitna hua?">' +
      '<button type="submit" class="btn btn-primary" id="copilot-send">Ask</button></form></div>' +
      copilotDraftsHtml();
  }
  function askCopilot(question) {
    var q = String(question || '').trim();
    if (!q) return;
    ui.copilotLog = ui.copilotLog || [];
    ui.copilotLog.push({ who: 'you', text: q });
    render();
    api('/api/copilot', { method: 'POST', auth: true, body: { question: q } }).then(function (res) {
      var d = res.data || {};
      if (res.status === 200 && d.ok) {
        ui.copilotLog.push({ who: 'bot', text: d.answer, source: d.source,
          period: d.period, evidence: d.evidence });
      } else {
        ui.copilotLog.push({ who: 'bot',
          text: res.status === 401 ? 'Session expired. Please sign in again.'
            : res.status === 429 ? 'Too many questions. Please wait and try again.'
            : 'Copilot could not answer right now. Please try again.',
          source: 'Server', period: '—', evidence: [] });
      }
      render();
      var logEl = $('copilot-log');
      if (logEl) logEl.scrollTop = logEl.scrollHeight;
    }).catch(function () {
      var local = Core.copilotAnswer(state, q, currentUser ? currentUser.role : 'viewer');
      ui.copilotLog.push({ who: 'bot', text: local.answer, source: local.source + ' (offline)',
        period: local.period, evidence: local.evidence });
      render();
    });
  }

  function bindView() {
    /* Lane 2: evidence links, notifications, saved views, drafts, festival */
    all('[data-evidence-module]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mod = btn.getAttribute('data-evidence-module');
        var ref = btn.getAttribute('data-evidence-ref');
        ui.highlightId = ref;
        go(mod, function () {
          if (mod === 'orders') { ui.orderFilter = 'all'; ui.expandedOrder = ref; }
          if (mod === 'returns') ui.returnFilter = 'all';
          if (mod === 'leads') ui.leadFilter = 'all';
          if (mod === 'tasks') ui.taskFilter = 'all';
        });
      });
    });
    all('[data-notif-read]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.markNotificationsRead(state, currentName(),
            [btn.getAttribute('data-notif-read')]);
        }, 'Notification marked read.');
      });
    });
    all('[data-notif-read-all]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var nc = Core.notificationCentre(state,
          { roleKey: currentRole(), userName: currentName() });
        var ids = nc.items.filter(function (n) { return !n.read; })
          .map(function (n) { return n.id; });
        if (ids.length) callCore(function () {
          return Core.markNotificationsRead(state, currentName(), ids);
        }, 'All notifications marked read.');
      });
    });
    all('[data-saved-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var view = arr(state.settings && state.settings.savedViews)
          .filter(function (v) { return v.id === btn.getAttribute('data-saved-view'); })[0];
        if (!view) { toast('Saved view not found.', true); return; }
        applySavedFilters(view.module, view.filters);
        render();
      });
    });
    all('[data-saved-view-del]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.deleteSavedView(state, btn.getAttribute('data-saved-view-del'),
            currentName(), currentRole());
        }, 'Saved view deleted.');
      });
    });
    all('[data-saved-view-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var module = form.getAttribute('data-saved-view-form');
        var input = form.querySelector('input[name="name"]');
        callCore(function () {
          return Core.saveSavedView(state, { name: input ? input.value : '',
            module: module, filters: currentFilters(module), createdBy: currentName() });
        }, 'Saved view saved.');
      });
    });
    all('[data-draft-generate]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.generateCopilotDrafts(state, { createdBy: currentName() });
        }, 'Action drafts generated from records. Owner approval required.');
      });
    });
    all('[data-draft-decide]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var decision = btn.getAttribute('data-draft-decide');
        callCore(function () {
          return Core.decideCopilotDraft(state, btn.getAttribute('data-draft-id'),
            decision, currentName(), currentRole());
        }, decision === 'approved'
          ? 'Draft approved. Decision recorded — nothing was executed automatically.'
          : 'Draft rejected.');
      });
    });
    var festivalForm = $('festival-form');
    if (festivalForm) festivalForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.updateFestival(state, {
          enabled: $('fest-enabled').value === 'on',
          name: $('fest-name').value,
          startsDate: $('fest-starts').value || null,
          cutoffDate: $('fest-cutoff').value || null,
          capacityOrders: $('fest-capacity').value === '' ? null : Number($('fest-capacity').value)
        });
      }, 'Festival mode saved.');
    });
    all('[data-pager]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var kind = btn.getAttribute('data-pager'), page = num(btn.getAttribute('data-page'));
        if (kind === 'inventory') ui.invPage = page;
        else if (kind === 'products') ui.prodPage = page;
        else if (kind === 'audit') ui.auditPage = page;
        else { ui.listPage = ui.listPage || {}; ui.listPage[kind] = page; }
        render();
      });
    });
    all('[data-go-module]').forEach(function (btn) {
      btn.addEventListener('click', function () { go(btn.getAttribute('data-go-module')); });
    });
    all('[data-copilot-q]').forEach(function (btn) {
      btn.addEventListener('click', function () { askCopilot(btn.getAttribute('data-copilot-q')); });
    });
    var cpForm = $('copilot-form');
    if (cpForm) cpForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      askCopilot($('copilot-input').value);
    });
    /* Action Centre cards */
    all('[data-action-card]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var filter = btn.getAttribute('data-action-filter');
        go(btn.getAttribute('data-action-card'), function () {
          if (filter === 'low') { ui.invLowOnly = true; ui.invConfirmOnly = false; ui.invPage = 1; }
          else if (filter === 'confirm') { ui.invConfirmOnly = true; ui.invLowOnly = false; ui.invSearch = ''; ui.invPage = 1; }
          else if (filter === 'pending' || filter === 'overdue') ui.returnFilter = filter;
          else if (filter === 'exceptions') { /* Finance lists exact exception orders at top */ }
          else if (btn.getAttribute('data-action-card') === 'shipping' && filter) ui.shipTab = filter;
          else if (btn.getAttribute('data-action-card') === 'support' && filter) ui.issueFilter = filter;
          else if (btn.getAttribute('data-action-card') === 'leads' && filter) ui.leadFilter = filter;
          else if (btn.getAttribute('data-action-card') === 'inbox' && filter) ui.inboxFilter = filter;
          else if (btn.getAttribute('data-action-card') === 'tasks' && filter) ui.taskFilter = filter;
          else if (btn.getAttribute('data-action-card') === 'purchases' && filter) ui.purchaseFilter = filter;
          else if (btn.getAttribute('data-action-card') === 'reviews' && filter) ui.reviewFilter = filter;
          else if (btn.getAttribute('data-action-card') === 'returns' && filter) ui.returnFilter = filter;
          else if (filter) ui.orderFilter = filter;
        });
      });
    });

    /* Action Centre quick actions / pending navigation */
    all('[data-quick-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var q = btn.getAttribute('data-quick-action');
        if (q === 'confirm') go('orders', function () { ui.orderFilter = 'new'; });
        else if (q === 'pack') go('orders', function () { ui.orderFilter = 'confirmed'; });
        else if (q === 'review') go('finance');
        else if (q === 'inspect') go('returns', function () { ui.returnFilter = 'pending'; });
        else if (q === 'create') go('orders', function () { ui.openCreateOrder = true; ui.orderFilter = 'all'; });
      });
    });
    all('[data-pending-nav]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mod = btn.getAttribute('data-pending-nav');
        var filter = btn.getAttribute('data-pending-filter');
        ui.highlightId = btn.getAttribute('data-pending-id');
        go(mod, function () { if (mod === 'returns' && filter) ui.returnFilter = filter; });
      });
    });
    all('[data-ac-toggle]').forEach(function (btn) {
      btn.addEventListener('click', function () { ui.acShowAll = !ui.acShowAll; render(); });
    });
    all('[data-ac-scroll]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var el = $('ac-priority'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    if (ui.openCreateOrder && $('create-order-details')) {
      ui.openCreateOrder = false;
      var det = $('create-order-details');
      setTimeout(function () {
        det.scrollIntoView({ block: 'start' });
        var sel = $('co-customer'); if (sel) sel.focus({ preventScroll: true });
      }, 30);
    }

    /* Lane 1 operations bindings */
    function selectedOrderIds() {
      var seen = {}, ids = [];
      all('[data-ops-select]:checked').forEach(function (box) {
        var id = box.getAttribute('data-ops-select');
        if (!seen[id]) { seen[id] = true; ids.push(id); }
      });
      return ids;
    }
    function bulkResultText(result) {
      if (!result || !result.results) return '';
      var blocked = result.results.filter(function (r) { return !r.ok; });
      return result.done + ' done, ' + result.blocked + ' blocked' +
        (blocked.length ? ': ' + blocked.map(function (r) {
          return r.id + ' — ' + r.error; }).join('; ') : '') + '.';
    }
    all('[data-bulk-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var ids = selectedOrderIds();
        if (!ids.length) { toast('Select at least one order first.', true); return; }
        var action = btn.getAttribute('data-bulk-action');
        var result = null;
        var ok = callCore(function () {
          result = Core.bulkOrderAction(state, ids, action, { nowIso: new Date().toISOString() });
          return result;
        }, 'Bulk ' + action + ': ' + bulkResultText(result));
        if (ok && result && result.blocked) toast(bulkResultText(result), true);
      });
    });
    all('[data-bulk-assign]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var ids = selectedOrderIds();
        var sel = document.querySelector('[data-bulk-assign-select]');
        if (!ids.length) { toast('Select at least one order first.', true); return; }
        if (!sel || !sel.value) { toast('Choose who to assign to.', true); return; }
        var result = null;
        callCore(function () {
          result = Core.bulkAssignWork(state, 'order', ids, sel.value,
            { nowIso: new Date().toISOString() });
          return result;
        }, 'Bulk assign: ' + bulkResultText(result));
      });
    });
    all('[data-ops-print]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var ids = selectedOrderIds();
        if (!ids.length) {
          ids = arr(state.orders).filter(function (o) {
            return o.status === 'confirmed' || o.status === 'packed';
          }).map(function (o) { return o.id; });
        }
        if (!ids.length) { toast('No confirmed/packed orders to print.', true); return; }
        ui.opsPrintMode = btn.getAttribute('data-ops-print');
        ui.opsPrintIds = ids;
        render();
        var el = $('ops-print');
        if (el) el.scrollIntoView({ block: 'start' });
      });
    });
    all('[data-ops-print-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { ui.opsPrintMode = null; ui.opsPrintIds = []; render(); });
    });
    all('[data-ops-do-print]').forEach(function (btn) {
      btn.addEventListener('click', function () { window.print(); });
    });
    all('[data-assign-btn]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var parts = btn.getAttribute('data-assign-btn').split(':');
        var sel = document.querySelector('[data-assign-select="' + parts[0] + ':' + parts[1] + '"]');
        callCore(function () {
          return Core.assignWork(state, parts[0], parts[1], sel ? sel.value : null,
            { nowIso: new Date().toISOString() });
        }, parts[1] + ' assignment saved.');
      });
    });
    all('[data-cod-attempt-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var id = form.getAttribute('data-cod-attempt-form');
        var outcome = form.elements.outcome.value;
        if (outcome === 'cancelled-by-customer' &&
            !window.confirm('Customer cancelled ' + id + '? Reserved stock will be released.')) return;
        callCore(function () {
          return Core.logCodAttempt(state, id, {
            channel: form.elements.channel.value, outcome: outcome,
            note: form.elements.note.value.trim(),
            nextRetryAt: form.elements.nextRetryAt.value || null,
            actorRole: opsRole(), nowIso: new Date().toISOString(),
            addressFix: { address: form.elements.fixAddress.value.trim(),
              city: form.elements.fixCity.value.trim(), pin: form.elements.fixPin.value.trim() }
          });
        }, 'COD attempt logged for ' + id + ' (' + label(outcome) + ').');
      });
    });
    all('[data-ndr-contact-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var id = form.getAttribute('data-ndr-contact-form');
        callCore(function () {
          return Core.logNdrContact(state, id, {
            channel: form.elements.channel.value, outcome: form.elements.outcome.value,
            note: form.elements.note.value.trim(),
            alternatePhone: form.elements.alternatePhone.value.trim(),
            redeliveryDate: form.elements.redeliveryDate.value || null,
            reattempt: !!form.elements.reattempt.checked,
            nowIso: new Date().toISOString(),
            addressFix: { address: form.elements.fixAddress.value.trim(),
              city: form.elements.fixCity.value.trim(), pin: form.elements.fixPin.value.trim() }
          });
        }, 'NDR contact logged for ' + id + '.');
      });
    });
    all('[data-return-qc-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var id = form.getAttribute('data-return-qc-form');
        callCore(function () {
          return Core.recordReturnQc(state, id, {
            reasonCode: form.elements.reasonCode.value,
            nowIso: new Date().toISOString(),
            qc: { tagsPresent: !!form.elements.tagsPresent.checked,
              worn: !!form.elements.worn.checked, damaged: !!form.elements.damaged.checked,
              smell: !!form.elements.smell.checked,
              photoNoteTaken: !!form.elements.photoNoteTaken.checked,
              note: form.elements.note.value.trim() }
          });
        }, 'QC saved for ' + id + '.');
      });
    });
    all('[data-exchange-hold-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var id = form.getAttribute('data-exchange-hold-form');
        callCore(function () {
          return Core.holdExchangeSize(state, id, { size: form.elements.size.value,
            nowIso: new Date().toISOString() });
        }, 'Exchange size held for ' + id + '.');
      });
    });
    all('[data-exchange-release]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-exchange-release');
        callCore(function () { return Core.releaseExchangeHold(state, id, 'released by staff'); },
          'Exchange hold released for ' + id + '.');
      });
    });
    all('[data-exchange-convert]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-exchange-convert');
        var result = null;
        var ok = callCore(function () {
          result = Core.convertExchangeHold(state, id, { nowIso: new Date().toISOString() });
          return result;
        }, 'Exchange order created from ' + id + '. Redeem the return store credit against it in Returns.');
        if (ok && result && result.order) toast('Exchange order ' + result.order.id + ' created (confirmed, COD due ' + money(result.order.total) + ' before credit).');
      });
    });
    all('[data-day-close-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        callCore(function () {
          return Core.closeDay(state, {
            countedCash: Number(form.elements.countedCash.value),
            varianceReason: form.elements.varianceReason.value.trim(),
            handoverNote: form.elements.handoverNote.value.trim(),
            nowIso: new Date().toISOString() });
        }, 'Day closed. Handover saved for the next shift.');
      });
    });
    all('[data-go-cod-desk]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ui.highlightSelector = '#cod-desk';
        go('orders');
      });
    });

    /* Orders */
    all('[data-order-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () { ui.orderFilter = btn.getAttribute('data-order-filter'); render(); });
    });
    all('[data-toggle-order]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-toggle-order');
        ui.expandedOrder = ui.expandedOrder === id ? null : id;
        render();
      });
    });
    all('[data-order-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var action = btn.getAttribute('data-order-action');
        var id = btn.getAttribute('data-order-id');
        if (action === 'create_return') {
          if (callCore(function () { return Core.createReturn(state, id); }, 'Return created for order ' + id + '.')) go('returns');
        } else {
          if (action === 'cancel' && !window.confirm('Cancel order ' + id + '? Reserved stock will be released and any store credit restored.')) return;
          if (action === 'collect_cod') {
            var ord = orderById(id);
            var due = ord ? Math.max(0, ord.total - (ord.creditApplied || 0)) : 0;
            var amtText = window.prompt('COD amount actually collected (₹). Due: ₹' + due, String(due));
            if (amtText === null) return;
            var amt = Number(amtText);
            var reason = '';
            if (amt < due) { reason = window.prompt('Shortfall reason (required):', '') || ''; if (!reason) { toast('A shortfall reason is required.', true); return; } }
            callCore(function () { return Core.transitionOrder(state, id, action, { amountCollected: amt, shortfallReason: reason }); },
              'Order ' + id + ': COD collection recorded.');
            return;
          }
          callCore(function () { return Core.transitionOrder(state, id, action); },
            'Order ' + id + ': ' + label(action) + ' done.');
        }
      });
    });
    on($('co-product'), 'change', fillOrderSizes);
    on($('co-size'), 'change', updateOrderTotal);
    on($('co-qty'), 'input', updateOrderTotal);
    fillOrderSizes();
    on($('create-order'), 'submit', function (ev) {
      ev.preventDefault();
      var ok = callCore(function () {
        return Core.createOrder(state, {
          customerId: $('co-customer').value,
          items: [{ productId: $('co-product').value, size: $('co-size').value, qty: Number($('co-qty').value) }],
          paymentMethod: $('co-payment').value,
          channel: $('co-channel').value
        });
      }, 'Order created.');
      if (ok) { ui.orderFilter = 'all'; render(); }
    });

    /* Inventory */
    on($('inv-search'), 'input', function (ev) {
      ui.invSearch = ev.target.value; ui.invPage = 1;
      var pos = ev.target.selectionStart;
      render();
      var input = $('inv-search');
      if (input) { input.focus(); try { input.setSelectionRange(pos, pos); } catch (e) {} }
    });
    on($('inv-low'), 'click', function () { ui.invLowOnly = !ui.invLowOnly; if (ui.invLowOnly) ui.invConfirmOnly = false; ui.invPage = 1; render(); });
    on($('inv-confirm'), 'click', function () { ui.invConfirmOnly = !ui.invConfirmOnly; if (ui.invConfirmOnly) ui.invLowOnly = false; ui.invPage = 1; render(); });
    all('[data-low-product]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ui.invSearch = btn.getAttribute('data-low-name');
        ui.invLowOnly = false; ui.invConfirmOnly = false; ui.invPage = 1;
        ui.expandedInv = btn.getAttribute('data-low-product');
        render();
      });
    });
    all('[data-toggle-inv]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-toggle-inv');
        ui.expandedInv = ui.expandedInv === id ? null : id;
        render();
      });
    });
    all('[data-adjust-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var pid = form.getAttribute('data-adjust-form');
        callCore(function () {
          return Core.adjustStock(state, {
            productId: pid,
            size: form.elements.size.value,
            type: form.elements.type.value,
            qty: parseInt(form.elements.qty.value, 10) || 0,
            note: form.elements.note.value.trim()
          });
        }, 'Stock adjustment applied.');
      });
    });

    /* Finance */
    on($('add-expense'), 'submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.addExpense(state, {
          label: $('exp-label').value.trim(),
          amount: parseFloat($('exp-amount').value) || 0,
          category: $('exp-category').value
        });
      }, 'Expense added.');
    });

    /* Returns */
    all('[data-inspect]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var decision = btn.getAttribute('data-inspect');
        if (decision === 'reject' && !window.confirm('Reject this return? No store credit will be issued.')) return;
        var disposition = btn.getAttribute('data-disposition') || null;
        var id = btn.getAttribute('data-return-id');
        callCore(function () { return Core.inspectReturn(state, id, decision, disposition); },
          decision === 'approve' ? 'Return approved (' + label(disposition) + '). Store credit issued by core.' : 'Return rejected.');
      });
    });

    all('[data-return-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () { ui.returnFilter = btn.getAttribute('data-return-filter'); render(); });
    });
    all('[data-redeem-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var creditId = form.getAttribute('data-redeem-form');
        callCore(function () {
          return Core.redeemCredit(state, creditId, form.elements.orderId.value, Number(form.elements.amount.value));
        }, 'Store credit redeemed.');
      });
    });

    /* Customers / cross-links */
    all('[data-customer]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ui.selectedCustomer = btn.getAttribute('data-customer');
        ui.highlightSelector = '#customer-360';
        go('customers');
      });
    });
    on($('close-customer'), 'click', function () { ui.selectedCustomer = null; render(); });
    all('[data-open-order]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ui.expandedOrder = btn.getAttribute('data-open-order');
        ui.orderFilter = 'all';
        ui.highlightId = ui.expandedOrder;
        go('orders');
      });
    });
    all('[data-open-chat]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ui.selectedChat = btn.getAttribute('data-open-chat');
        ui.inboxShowPane = true;
        ui.highlightSelector = '#chat-pane';
        go('inbox');
      });
    });

    /* Inbox */
    all('[data-chat]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ui.selectedChat = btn.getAttribute('data-chat');
        ui.inboxShowPane = true;
        render();
      });
    });
    on($('inbox-back'), 'click', function () { ui.inboxShowPane = false; render(); });
    on($('reply-form'), 'submit', function (ev) {
      ev.preventDefault();
      var text = $('reply-text').value.trim();
      if (!text) return;
      var kind = $('reply-kind') ? $('reply-kind').value : 'service';
      callCore(function () { return Core.replyChat(state, ui.selectedChat, text, { kind: kind }); }, 'Reply saved.');
    });
    on($('chat-read'), 'click', function () {
      callCore(function () { return Core.markChatRead(state, ui.selectedChat); }, 'Conversation marked read.');
    });
    on($('chat-takeover'), 'click', function () {
      callCore(function () { return Core.takeoverChat(state, ui.selectedChat); }, 'Human takeover on. You can now reply.');
    });
    on($('chat-release'), 'click', function () {
      callCore(function () { return Core.releaseTakeover(state, ui.selectedChat); }, 'Human takeover released.');
    });

    /* Products */
    on($('prod-search'), 'input', function (ev) {
      ui.prodSearch = ev.target.value; ui.prodPage = 1;
      var pos = ev.target.selectionStart;
      render();
      var input = $('prod-search');
      if (input) { input.focus(); try { input.setSelectionRange(pos, pos); } catch (e) {} }
    });
    all('[data-price-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var pid = form.getAttribute('data-price-form');
        callCore(function () { return Core.editPrice(state, pid, parseFloat(form.elements.price.value)); }, 'Price updated.');
      });
    });
    all('[data-toggle-vis]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () { return Core.toggleVisibility(state, btn.getAttribute('data-toggle-vis')); }, 'Product visibility updated.');
      });
    });

    /* Tasks */
    on($('add-task'), 'submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.addTask(state, { title: $('task-title').value.trim(), due: $('task-due').value || null });
      }, 'Task added.');
    });
    all('[data-task-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () { ui.taskFilter = btn.getAttribute('data-task-filter'); render(); });
    });
    all('[data-toggle-task]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () { return Core.toggleTask(state, btn.getAttribute('data-toggle-task')); }, 'Task updated.');
      });
    });


    /* Expansion modules */
    all('[data-intel-days]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ui.intelDays = Number(btn.getAttribute('data-intel-days')); render();
      });
    });
    all('[data-lead-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () { ui.leadFilter = btn.getAttribute('data-lead-filter'); render(); });
    });
    all('[data-lead-to]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var to = btn.getAttribute('data-lead-to');
        var opts = {};
        if (to === 'follow-up') {
          var d = new Date(state.today + 'T00:00:00Z');
          d.setUTCDate(d.getUTCDate() + 2);
          opts.nextFollowUpDate = d.toISOString().slice(0, 10);
        }
        callCore(function () {
          return Core.transitionLead(state, btn.getAttribute('data-lead-id'), to, opts);
        }, 'Lead moved to ' + label(to) + '.');
      });
    });
    all('select[id^="convert-"], select[id^="lost-"]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        var wrap = sel.closest('.inline-form');
        var btn = wrap ? wrap.querySelector('button') : null;
        if (btn) { btn.disabled = !sel.value; btn.title = sel.value ? '' : 'Choose an option first'; }
      });
    });
    all('[data-lead-convert]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-lead-convert');
        var sel = $('convert-' + id);
        callCore(function () {
          return Core.transitionLead(state, id, 'converted', { customerId: sel ? sel.value : null });
        }, 'Lead converted and linked to the customer.');
      });
    });
    all('[data-lead-lost]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-lead-lost');
        var sel = $('lost-' + id);
        callCore(function () {
          return Core.transitionLead(state, id, 'lost', { lostReason: sel ? sel.value : '' });
        }, 'Lead marked lost with a reason.');
      });
    });
    on($('add-lead'), 'submit', function (ev) {
      ev.preventDefault();
      var result = null;
      var ok = callCore(function () {
        result = Core.addLead(state, {
          name: $('lead-name').value, phone: $('lead-phone').value,
          source: $('lead-source').value, message: $('lead-message').value
        });
        return result;
      }, 'Lead added.');
      if (ok && result && result.duplicateWarning && result.duplicateWarning.length) {
        toast('Lead added. Possible duplicate found — review it in the list; nothing was merged.', true);
      }
    });
    all('[data-post-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () { ui.postFilter = btn.getAttribute('data-post-filter'); render(); });
    });
    all('[data-post-to]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var to = btn.getAttribute('data-post-to');
        var post = arr(state.contentPosts).filter(function (p) {
          return p.id === btn.getAttribute('data-post-id');
        })[0];
        var opts = { approvedBy: currentName() };
        if (to === 'scheduled' && post && !post.scheduledDate) {
          var d = new Date(state.today + 'T00:00:00Z');
          d.setUTCDate(d.getUTCDate() + 1);
          opts.scheduledDate = d.toISOString().slice(0, 10);
        }
        callCore(function () {
          return Core.transitionPost(state, btn.getAttribute('data-post-id'), to, opts);
        }, to === 'scheduled'
          ? 'Scheduled in the planner. Nothing was published.'
          : 'Content moved to ' + label(to) + '.');
      });
    });
    all('[data-post-manual]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.transitionPost(state, btn.getAttribute('data-post-manual'), 'published', { manual: true });
        }, 'Marked as published manually (posted outside this system).');
      });
    });
    on($('add-post'), 'submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.addPost(state, {
          caption: $('post-caption').value, format: $('post-format').value,
          platform: $('post-platform').value,
          scheduledDate: $('post-date').value || null
        });
      }, 'Draft saved. It still needs review and approval before scheduling.');
    });
    all('[data-auto-toggle]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var a = arr(state.automations).filter(function (x) {
          return x.id === btn.getAttribute('data-auto-toggle');
        })[0];
        callCore(function () {
          return Core.toggleAutomation(state, btn.getAttribute('data-auto-toggle'), !(a && a.status === 'on'));
        }, 'Automation updated.');
      });
    });
    all('[data-auto-run]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.runAutomation(state, btn.getAttribute('data-auto-run'));
        }, 'Check logged against current records. Nothing was sent.');
      });
    });
    on($('messaging-pause'), 'click', function () {
      callCore(function () {
        return Core.setMessagingPaused(state, !state.messagingPaused);
      }, state.messagingPaused ? 'Customer messaging resumed.' : 'All customer messaging paused. Queued items cancelled.');
    });
    all('[data-review-publish]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.moderateReview(state, btn.getAttribute('data-review-publish'), 'publish');
        }, 'Review published.');
      });
    });
    all('[data-review-reject]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-review-reject');
        var input = $('reject-' + id);
        callCore(function () {
          return Core.moderateReview(state, id, 'reject', { reason: input ? input.value : '' });
        }, 'Review rejected with a recorded reason.');
      });
    });
    all('[data-review-respond]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var id = form.getAttribute('data-review-respond');
        var input = $('respond-' + id);
        callCore(function () {
          return Core.moderateReview(state, id, 'respond', { responseText: input ? input.value : '' });
        }, 'Public response saved.');
      });
    });
    on($('add-feedback'), 'submit', function (ev) {
      ev.preventDefault();
      var result = null;
      var ok = callCore(function () {
        result = Core.addFeedback(state, {
          customerId: $('fb-customer').value, score: Number($('fb-score').value),
          comment: $('fb-comment').value
        });
        return result;
      }, 'Feedback recorded.');
      if (ok && result && result.issue) {
        toast('Feedback recorded. A support issue was opened for follow-up.', true);
      }
    });
    on($('camp-segment'), 'change', function (ev) {
      ui.campaignSegment = ev.target.value; render();
    });
    on($('add-campaign'), 'submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.createCampaign(state, {
          name: $('camp-name').value, segmentKey: $('camp-segment').value,
          templateId: $('camp-template').value || null
        });
      }, 'Campaign draft created with a consent-checked audience.');
    });
    all('[data-campaign-to]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var to = btn.getAttribute('data-campaign-to');
        var opts = { approvedBy: currentName() };
        if (to === 'scheduled') {
          var d = new Date(state.today + 'T00:00:00Z');
          d.setUTCDate(d.getUTCDate() + 1);
          opts.scheduledDate = d.toISOString().slice(0, 10);
        }
        callCore(function () {
          return Core.transitionCampaign(state, btn.getAttribute('data-campaign-id'), to, opts);
        }, to === 'logged'
          ? 'Would-send list logged. Nothing was sent.'
          : 'Campaign moved to ' + label(to) + '.');
      });
    });
    all('[data-issue-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () { ui.issueFilter = btn.getAttribute('data-issue-filter'); render(); });
    });
    all('[data-issue-to]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.transitionIssue(state, btn.getAttribute('data-issue-to'),
            btn.getAttribute('data-issue-to'));
        }, 'Issue updated.');
      });
    });
    all('[data-issue-resolve]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var id = form.getAttribute('data-issue-resolve');
        var input = $('resolve-' + id);
        callCore(function () {
          return Core.transitionIssue(state, id, 'resolved',
            { resolutionNote: input ? input.value : '' });
        }, 'Issue resolved with a note.');
      });
    });
    on($('add-issue'), 'submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.addIssue(state, {
          title: $('issue-title').value,
          customerId: $('issue-customer').value || null,
          category: $('issue-category').value
        });
      }, 'Issue created.');
    });
    all('[data-segment-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-segment-filter');
        ui.segmentFilter = ui.segmentFilter === key ? 'all' : key;
        render();
      });
    });
    on($('add-note'), 'submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.addCustomerNote(state, ui.selectedCustomer, $('note-text').value, 'Store team');
      }, 'Note added to the customer timeline.');
    });
    all('[data-consent-optout]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.optOutCustomer(state, btn.getAttribute('data-consent-optout'));
        }, 'Opt-out recorded. Queued items for this customer were cancelled.');
      });
    });
    all('[data-consent-give]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.recordConsent(state, btn.getAttribute('data-consent-give'),
            { marketing: true, source: 'Recorded in Admin OS' });
        }, 'Marketing consent recorded with source and date.');
      });
    });


    /* Departments */
    all('[data-consent-whatsapp]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.recordConsent(state, btn.getAttribute('data-consent-whatsapp'),
            { whatsapp: true, source: 'Recorded in Admin OS' });
        }, 'WhatsApp consent recorded with source and date.');
      });
    });
    all('[data-preview-role]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var role = btn.getAttribute('data-preview-role') || null;
        ui.previewRole = role;
        if (role) {
          var allowed = Core.modulesForRole(role);
          if (allowed.indexOf(ui.module) === -1) ui.module = 'action';
          toast('Previewing as ' + label(role) + ' (read-only preview).');
        } else {
          toast('Role preview off.');
        }
        closeDrawer(false);
        render();
      });
    });
    all('[data-ship-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () { ui.shipTab = btn.getAttribute('data-ship-tab'); render(); });
    });
    all('[data-shipment-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var action = btn.getAttribute('data-shipment-action');
        callCore(function () {
          return Core.transitionShipment(state, btn.getAttribute('data-shipment-id'), action);
        }, 'Shipment updated: ' + label(action) + '.');
      });
    });
    all('[data-ndr-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        callCore(function () {
          return Core.transitionShipment(state, form.getAttribute('data-ndr-form'), 'mark_ndr',
            { reason: form.elements.reason.value });
        }, 'Failed delivery recorded. Choose reattempt, address fix or RTO.');
      });
    });
    all('[data-site-page-to]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.transitionSitePage(state, btn.getAttribute('data-site-page-id'),
            btn.getAttribute('data-site-page-to'), { actorRole: currentUser ? currentUser.role : 'viewer' });
        }, 'Site page updated (demo record — live site unchanged).');
      });
    });
    all('[data-site-banner-to]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.transitionSiteBanner(state, btn.getAttribute('data-site-banner-id'),
            btn.getAttribute('data-site-banner-to'));
        }, 'Banner updated (demo record — live site unchanged).');
      });
    });
    on($('add-vendor'), 'submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.addVendor(state, { name: $('vendor-name').value,
          city: $('vendor-city').value, paymentTerms: $('vendor-terms').value });
      }, 'Vendor added (sample record).');
    });
    function fillPoSizes() {
      var sel = $('po-product'), sizeSel = $('po-size');
      if (!sel || !sizeSel) return;
      var product = productById(sel.value);
      var sizes = productSizes(product);
      sizeSel.innerHTML = sizes.length
        ? sizes.map(function (sz) { return '<option value="' + esc(sz) + '">' + esc(sz) + '</option>'; }).join('')
        : '<option value="">No sizes listed</option>';
    }
    on($('po-product'), 'change', fillPoSizes);
    fillPoSizes();
    on($('create-po'), 'submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.createPurchaseOrder(state, {
          vendorId: $('po-vendor').value,
          expectedDate: $('po-expected').value || null,
          lines: [{ productId: $('po-product').value, size: $('po-size').value,
            qty: Number($('po-qty').value), unitCost: Number($('po-cost').value) }]
        });
      }, 'Draft purchase order created (sample cost).');
    });
    all('[data-po-to]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        callCore(function () {
          return Core.transitionPurchaseOrder(state, btn.getAttribute('data-po-id'),
            btn.getAttribute('data-po-to'));
        }, 'Purchase order updated.');
      });
    });
    all('[data-receive-form]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        callCore(function () {
          return Core.receivePurchase(state, form.getAttribute('data-receive-form'), [{
            productId: form.elements.productId.value, size: form.elements.size.value,
            qty: Number(form.elements.qty.value),
            rejectedQty: Number(form.elements.rejectedQty.value || 0)
          }]);
        }, 'Receiving recorded. Accepted stock is now in the ledger.');
      });
    });
    all('[data-po-pay]').forEach(function (form) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        callCore(function () {
          return Core.recordPurchasePayment(state, form.getAttribute('data-po-pay'),
            Number(form.elements.amount.value));
        }, 'Vendor payment recorded (demo record).');
      });
    });
    on($('change-password'), 'submit', function (ev) {
      ev.preventDefault();
      api('/api/auth/change-password', { method: 'POST', auth: true, body: {
        currentPassword: $('cur-password').value, newPassword: $('new-password').value } })
        .then(function (res) {
          if (res.data && res.data.ok) { toast('Password changed. Other sessions were signed out.'); render(); }
          else toast(serverError(res, 'Password could not be changed.'), true);
        }).catch(function () { toast('Could not connect to the server.', true); });
    });
    on($('load-logins'), 'click', function () {
      api('/api/auth/users', { auth: true }).then(function (res) {
        var box = $('login-accounts'); if (!box) return;
        if (!(res.data && res.data.ok)) { box.innerHTML = emptyBox(serverError(res, 'Login accounts could not be loaded.')); return; }
        box.innerHTML = '<div class="row-list">' + res.data.users.map(function (u) {
          return '<article class="row-card"><div class="row-head"><div><span class="row-title">' + esc(u.name) + '</span> ' +
            badge(label(u.role)) + (u.disabled ? ' ' + badge('Disabled', 'bad') : '') +
            '<div class="muted small">' + esc(u.email) + (u.last_login_at ? ' · last sign-in ' + fmtDate(u.last_login_at) : '') + '</div></div>' +
            '<div class="actions flush">' +
            (u.disabled
              ? '<button type="button" class="btn btn-sm btn-ghost" data-login-manage="enable" data-login-id="' + esc(u.id) + '">Enable</button>'
              : '<button type="button" class="btn btn-sm btn-danger" data-login-manage="disable" data-login-id="' + esc(u.id) + '">Disable</button>') +
            '<button type="button" class="btn btn-sm btn-ghost" data-login-manage="revoke-sessions" data-login-id="' + esc(u.id) + '">Sign out everywhere</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" data-login-manage="reset-password" data-login-id="' + esc(u.id) + '">Reset password</button>' +
            '</div></div></article>';
        }).join('') + '</div>';
        Array.prototype.slice.call(box.querySelectorAll('[data-login-manage]')).forEach(function (btn) {
          btn.addEventListener('click', function () {
            var action = btn.getAttribute('data-login-manage');
            var body = { id: btn.getAttribute('data-login-id'), action: action };
            if (action === 'reset-password') {
              var pw = window.prompt('New password for this login (at least 10 characters). Share it directly — no email is sent.');
              if (!pw) return; body.newPassword = pw;
            } else if (!window.confirm('Apply "' + label(action) + '" to this login account?')) return;
            api('/api/auth/users/manage', { method: 'POST', auth: true, body: body }).then(function (r2) {
              if (r2.data && r2.data.ok) { toast('Login account updated.'); $('load-logins').click(); }
              else toast(serverError(r2, 'Login account could not be updated.'), true);
            }).catch(function () { toast('Could not connect to the server.', true); });
          });
        });
      }).catch(function () { toast('Could not connect to the server.', true); });
    });
    on($('create-login'), 'submit', function (ev) {
      ev.preventDefault();
      var name = $('new-login-name').value.trim();
      var email = $('new-login-email').value.trim();
      var password = $('new-login-password').value;
      var role = $('new-login-role').value;
      if (!name || !email) { toast('Please enter a name and email for the login.', true); return; }
      if (password.length < 10) { toast('Password must be at least 10 characters.', true); return; }
      var btn = ev.target.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      api('/api/auth/users', { method: 'POST', auth: true,
        body: { name: name, email: email, password: password, role: role } })
        .then(function (res) {
          if (btn) btn.disabled = false;
          if (res.status === 401) { handleUnauthorized(); return; }
          if (res.data && res.data.ok) {
            toast('Login created for ' + name + ' (' + label(role) + '). Share the password with them directly — no email was sent.');
            render();
          } else {
            toast(serverError(res, 'The login could not be created.'), true);
          }
        })
        .catch(function () {
          if (btn) btn.disabled = false;
          toast('Could not connect to the server. The login was not created.', true);
        });
    });
    on($('invite-staff'), 'submit', function (ev) {
      ev.preventDefault();
      callCore(function () {
        return Core.inviteStaff(state, { name: $('staff-name').value,
          email: $('staff-email').value, roleKey: $('staff-role').value });
      }, 'Demo invite record created. No invite email was sent.');
    });
    all('[data-staff-role]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        if (!callCore(function () {
          return Core.changeStaffRole(state, sel.getAttribute('data-staff-role'), sel.value);
        }, 'Role updated.')) render();
      });
    });
    all('[data-staff-status]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var status = btn.getAttribute('data-staff-status');
        if (status === 'deactivated' &&
            !window.confirm('Deactivate this staff member? Their audit history is kept.')) return;
        callCore(function () {
          return Core.setStaffStatus(state, btn.getAttribute('data-staff-id'), status);
        }, 'Staff member ' + status + '.');
      });
    });
    on($('audit-filters'), 'submit', function (ev) {
      ev.preventDefault();
      ui.auditArea = $('audit-area').value;
      ui.auditActor = $('audit-actor').value;
      ui.auditQ = $('audit-q').value;
      ui.auditPage = 1;
      render();
    });
    all('[data-record-refund]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!window.confirm('Record that this refund has actually been sent to the customer?')) return;
        var method = window.prompt('Refund method (for example UPI or bank transfer):', 'Manual');
        if (method === null) return;
        var ref = window.prompt('Refund reference (optional):', '') || '';
        callCore(function () { return Core.recordRefund(state, btn.getAttribute('data-record-refund'), { method: method, ref: ref }); }, 'Refund recorded.');
      });
    });
    all('[data-export]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!currentUser || currentUser.role !== 'owner' || ui.previewRole) {
          toast('Export is restricted to the Owner role.', true); return;
        }
        var kind = btn.getAttribute('data-export');
        var content = kind === 'json' ? Core.exportJson(state) : Core.exportCsv(state, kind);
        if (content == null) { toast('Export kind not available.', true); return; }
        var blob = new Blob([content], { type: kind === 'json' ? 'application/json' : 'text/csv' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'vaanijyam-' + kind + '-' + state.today + (kind === 'json' ? '.json' : '.csv');
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        Core.recordExport(state, kind);
        save();
        toast('Export file generated — save it somewhere safe.');
        render();
      });
    });
    on($('import-file'), 'change', function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var result = Core.validateImport(String(reader.result || ''));
        ui.importPreview = result;
        ui.importState = result.ok ? result.state : null;
        render();
      };
      reader.onerror = function () { toast('That file could not be read.', true); };
      reader.readAsText(file);
    });
    on($('import-cancel'), 'click', function () {
      ui.importPreview = null; ui.importState = null; render();
    });
    on($('import-confirm'), 'click', function () {
      if (!ui.importState) return;
      if (!currentUser || currentUser.role !== 'owner' || ui.previewRole) { toast('Restore/import is restricted to the Owner role.', true); return; }
      if (syncDirty) { toast('Wait for current changes to finish syncing before importing.', true); return; }
      if (!window.confirm('Replace current workspace data with the imported file?')) return;
      state = ui.importState;
      ui.importPreview = null; ui.importState = null;
      Core.recordRestore(state);
      save();
      toast('Workspace restored from the imported file. Syncing to server…');
      render();
    });

    /* Settings via core mutator: validation + audit entry */
    on($('settings-form'), 'submit', function (ev) {
      ev.preventDefault();
      var rawDays = $('set-exchange').value.trim();
      callCore(function () {
        return Core.updateSettings(state, {
          whatsapp: $('set-whatsapp').value,
          address: $('set-address').value,
          hours: $('set-hours').value,
          exchangeDays: rawDays === '' ? NaN : Number(rawDays),
          email: $('set-email').value
        });
      }, 'Settings saved.');
    });
  }

  /* ---------- global search (Ctrl+K): every module + record type ---------- */
  var SEARCH_GROUPS = [
    ['modules', 'Modules'], ['orders', 'Orders'], ['shipments', 'Shipments'],
    ['leads', 'Leads'], ['customers', 'Customers'], ['products', 'Products'],
    ['returns', 'Returns'], ['credits', 'Store credits'], ['issues', 'Support issues'],
    ['reviews', 'Reviews'], ['posts', 'Content posts'], ['sitePages', 'Site pages & banners'],
    ['vendors', 'Vendors'], ['purchaseOrders', 'Purchase orders'], ['staff', 'Staff'],
    ['automations', 'Automations'], ['templates', 'Message templates'], ['tasks', 'Tasks'],
    ['campaigns', 'Campaigns'], ['chats', 'Chats'], ['feedback', 'Feedback'],
    ['payments', 'Payments'], ['expenses', 'Expenses'], ['audit', 'Audit entries']
  ];
  function searchRowText(group, r) {
    var cust, prod;
    switch (group) {
      case 'modules': return [r.label, r.group];
      case 'orders':
        cust = customerById(r.customerId);
        return [r.id + ' · ' + (cust ? cust.name : ''), money(r.total)];
      case 'shipments': return [(r.awb || r.id) + ' · ' + r.orderId, label(r.status)];
      case 'leads': return [r.name + ' · ' + r.id, label(r.status)];
      case 'customers': return [r.name, r.city || ''];
      case 'products': return [r.name + (r.visible === false ? ' (hidden)' : ''), money(r.price)];
      case 'returns': return [r.id + ' · ' + r.orderId, label(r.status)];
      case 'credits': return [r.id, money(r.amount)];
      case 'issues': return [r.title, label(r.status)];
      case 'reviews':
        prod = productById(r.productId);
        return [(prod ? prod.name : r.id) + ' · ' + (r.rating || '—') + '/5', label(r.status)];
      case 'posts': return [r.caption, label(r.platform) + ' · ' + label(r.status)];
      case 'sitePages': return [r.title || r.text, label(r.status)];
      case 'vendors': return [r.name, r.city || ''];
      case 'purchaseOrders': return [r.id, label(r.status)];
      case 'staff': return [r.name, label(r.roleKey)];
      case 'automations': return [r.name, label(r.status)];
      case 'templates': return [r.name, label(r.category)];
      case 'tasks': return [r.title, r.done ? 'Done' : 'Open'];
      case 'campaigns': return [r.name, label(r.status)];
      case 'chats': return [r.id + ' · ' + label(r.channel), (r.unread || 0) + ' unread'];
      case 'feedback': return [r.id, (r.score || '—') + '/5'];
      case 'payments': return [r.id + ' · ' + r.orderId, money(r.amount)];
      case 'expenses': return [r.label, money(r.amount)];
      case 'audit': return [label(r.action) + ' · ' + (r.ref || ''), r.actor || ''];
      default: return [r.id || '', ''];
    }
  }
  function openSearchResult(group, id) {
    var record = null;
    var lists = { orders: state.orders, shipments: state.shipments, leads: state.leads,
      customers: state.customers, products: state.products, returns: state.returns,
      credits: state.credits, issues: state.issues, reviews: state.reviews,
      posts: state.contentPosts, vendors: state.vendors, purchaseOrders: state.purchaseOrders,
      staff: state.staff, automations: state.automations, templates: state.messageTemplates,
      tasks: state.tasks };
    if (group === 'sitePages') {
      record = arr(state.sitePages).concat(arr(state.siteBanners))
        .filter(function (r) { return r.id === id; })[0];
    } else if (lists[group]) {
      record = arr(lists[group]).filter(function (r) { return r.id === id; })[0];
    }
    if (group === 'modules') { go(id); return; }
    if (group === 'campaigns') { ui.highlightId = id; go('outreach'); return; }
    if (group === 'chats') { ui.selectedChat = id; ui.inboxShowPane = true; ui.highlightSelector = '#chat-pane'; go('inbox'); return; }
    if (group === 'feedback') { ui.highlightId = id; go('reviews'); return; }
    if (group === 'payments' || group === 'expenses') { ui.highlightId = id; go('finance'); return; }
    if (group === 'audit') { ui.auditQ = id; go('auditlog'); return; }
    if (!record) return;
    ui.highlightId = record.id;
    if (group === 'orders') { ui.expandedOrder = record.id; ui.orderFilter = 'all'; go('orders'); }
    else if (group === 'shipments') {
      ui.shipTab = record.status === 'ndr' ? 'ndr'
        : record.status.indexOf('rto') === 0 ? 'rto'
        : record.status === 'packed' ? 'packed'
        : record.status === 'to-pack' ? 'to-pack' : 'shipped';
      go('shipping');
    }
    else if (group === 'leads') { ui.leadFilter = 'all'; go('leads'); }
    else if (group === 'customers') { ui.selectedCustomer = record.id; ui.highlightSelector = '#customer-360'; go('customers'); }
    else if (group === 'products') { ui.prodSearch = record.name; ui.prodPage = 1; go('products'); }
    else if (group === 'returns' || group === 'credits') { ui.returnFilter = 'all'; go('returns'); }
    else if (group === 'issues') { ui.issueFilter = 'all'; go('support'); }
    else if (group === 'reviews') go('reviews');
    else if (group === 'posts') { ui.postFilter = 'all'; go('socials'); }
    else if (group === 'sitePages') go('sitecontent');
    else if (group === 'vendors' || group === 'purchaseOrders') go('purchases');
    else if (group === 'staff') go('staff');
    else if (group === 'automations' || group === 'templates') go('automations');
    else if (group === 'tasks') go('tasks');
  }
  function renderSearchInto(box, q) {
    if (!box || !state) return;
    q = String(q || '').trim();
    var res = null;
    try { res = Core.searchAll(state, q, { roleKey: ui.previewRole || (currentUser && currentUser.role) }); } catch (e) { res = null; }
    if (!res) { box.hidden = true; box.innerHTML = ''; return; }
    var html = '';
    var groups = SEARCH_GROUPS.slice();
    if (q) {
      // Exact record-id matches first; module jumps after records when
      // the query looks like a record (contains a digit).
      var qUp = q.toUpperCase();
      groups.sort(function (a, b) {
        function rank(g) {
          var list = arr(res[g[0]]);
          var exact = list.some(function (r) {
            return String(g[0] === 'modules' ? r.key : r.id).toUpperCase() === qUp ||
              String(r.label || '').toLowerCase() === q.toLowerCase();
          });
          if (exact) return 0;
          if (g[0] === 'modules' && /\d/.test(q)) return 2;
          return 1;
        }
        return rank(a) - rank(b);
      });
    }
    groups.forEach(function (g) {
      var list = arr(res[g[0]]).slice();
      if (!q && g[0] !== 'modules') return;
      if (!list.length) return;
      if (q) {
        var qUp2 = q.toUpperCase();
        list.sort(function (a, b) {
          var ea = String(a.id || a.key || '').toUpperCase() === qUp2 ? 0 : 1;
          var eb = String(b.id || b.key || '').toUpperCase() === qUp2 ? 0 : 1;
          return ea - eb;
        });
      }
      var limit = !q && g[0] === 'modules' ? list.length : 6;
      html += '<h4>' + esc(g[1]) + '</h4>' + list.slice(0, limit).map(function (r) {
        var text = searchRowText(g[0], r);
        var id = g[0] === 'modules' ? r.key : r.id;
        return '<button type="button" data-search-group="' + g[0] + '" data-search-id="' + esc(id) +
          '"><span>' + esc(text[0]) + demoBadge(r) + '</span><span>' + esc(text[1]) + '</span></button>';
      }).join('') + '<p class="search-more">Showing ' + Math.min(limit, list.length) +
        ' of ' + list.length + ' matching ' + esc(g[1].toLowerCase()) + '</p>';
    });
    if (!q) html = '<h4>Jump to a module</h4>' + html.replace('<h4>Modules</h4>', '');
    box.innerHTML = html || '<p class="muted search-more">No records match “' + esc(q) +
      '”. Try Orders, Customers, Shipping or Purchases.</p>';
    box.hidden = false;
    Array.prototype.forEach.call(box.querySelectorAll('[data-search-group]'), function (btn) {
      btn.addEventListener('click', function () {
        box.hidden = true;
        var drawerBox = $('drawer-search-results');
        if (drawerBox) drawerBox.hidden = true;
        openSearchResult(btn.getAttribute('data-search-group'), btn.getAttribute('data-search-id'));
      });
    });
  }
  function renderSearch(q) { renderSearchInto($('search-results'), q); }
  function searchKeydown(ev, box) {
    if (!box || box.hidden) return;
    var buttons = Array.prototype.slice.call(box.querySelectorAll('button'));
    if (!buttons.length) return;
    var idx = buttons.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      buttons[Math.min(buttons.length - 1, idx + 1)].focus();
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (idx <= 0) { var input = $('global-search'); if (input) input.focus(); }
      else buttons[idx - 1].focus();
    } else if (ev.key === 'Enter' && idx >= 0) {
      ev.preventDefault();
      buttons[idx].click();
    }
  }

  /* ---------- shell wiring + boot ---------- */
  var UI_KEY = 'vaanijyam_admin_os_ui';
  function isDrawerMode() { return window.matchMedia('(max-width: 1023px)').matches; }
  function syncSidebarInert() {
    var sidebar = $('sidebar');
    var open = $('app').classList.contains('drawer-open');
    if (isDrawerMode() && !open && window.matchMedia('(max-width: 767px)').matches) {
      sidebar.setAttribute('inert', '');
      sidebar.setAttribute('aria-hidden', 'true');
    } else {
      sidebar.removeAttribute('inert');
      sidebar.removeAttribute('aria-hidden');
    }
  }
  function openDrawer() {
    $('app').classList.add('drawer-open');
    var scrim = $('scrim');
    scrim.hidden = false;
    requestAnimationFrame(function () { scrim.classList.add('show'); });
    document.body.classList.add('scroll-lock');
    $('nav-toggle').setAttribute('aria-expanded', 'true');
    syncSidebarInert();
    $('nav-close').focus();
  }
  function closeDrawer(returnFocus) {
    if (!$('app').classList.contains('drawer-open')) { syncSidebarInert(); return; }
    $('app').classList.remove('drawer-open');
    var scrim = $('scrim');
    scrim.classList.remove('show');
    scrim.hidden = true;
    document.body.classList.remove('scroll-lock');
    $('nav-toggle').setAttribute('aria-expanded', 'false');
    syncSidebarInert();
    if (returnFocus) $('nav-toggle').focus();
  }
  function applyCollapse(collapsed) {
    $('app').classList.toggle('sidebar-collapsed', !!collapsed);
    $('collapse-toggle').setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    try { localStorage.setItem(UI_KEY, JSON.stringify({ collapsed: !!collapsed })); } catch (e) {}
  }
  /* showApp argument: signed-in user {name, email, role}. */
  function showApp(name) {
    ui.module = 'action';
    var user = name;
    $('signin').hidden = true;
    $('app').hidden = false;
    var who = user ? user.name + ' · ' + label(user.role) : '';
    $('who').textContent = who; var av = $('who-avatar'); if (av) av.textContent = user && user.name ? user.name.charAt(0).toUpperCase() : 'V';
    $('who').title = user && user.email ? user.email : '';
    $('who-side').textContent = who;
    $('who-side').title = user && user.email ? user.email : '';
    // Remove-sample-data lives in Data & Backup, not the drawer footer.
    var collapsed = false;
    try { collapsed = !!(JSON.parse(localStorage.getItem(UI_KEY) || '{}').collapsed); } catch (e) {}
    applyCollapse(collapsed);
    syncSidebarInert();
    render();
    if (stateNotice) toast(stateNotice, true);
  }
  function boot() {
    $('nav').addEventListener('click', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('[data-nav]') : null;
      if (btn) {
        ui.orderFilter = 'all'; ui.returnFilter = 'all'; ui.leadFilter = 'all';
        ui.inboxFilter = 'all'; ui.taskFilter = 'all'; ui.purchaseFilter = 'all';
        ui.reviewFilter = 'all'; ui.issueFilter = 'open'; ui.shipTab = 'to-pack';
        ui.invLowOnly = false; ui.invConfirmOnly = false;
        go(btn.getAttribute('data-nav'));
      }
    });
    $('global-search').addEventListener('input', function (ev) { renderSearch(ev.target.value); });
    $('global-search').addEventListener('focus', function (ev) { renderSearch(ev.target.value); });
    $('global-search').addEventListener('keydown', function (ev) { searchKeydown(ev, $('search-results')); });
    $('search-results').addEventListener('keydown', function (ev) { searchKeydown(ev, $('search-results')); });
    var drawerSearch = $('drawer-search');
    if (drawerSearch) {
      drawerSearch.addEventListener('input', function (ev) {
        renderSearchInto($('drawer-search-results'), ev.target.value);
      });
      drawerSearch.addEventListener('focus', function (ev) {
        renderSearchInto($('drawer-search-results'), ev.target.value);
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll('[data-quick]'), function (btn) {
      btn.addEventListener('click', function () {
        var target = btn.getAttribute('data-quick');
        if (target === 'search') {
          document.querySelector('.topbar').classList.add('search-open');
          $('global-search').focus();
          renderSearch($('global-search').value);
        } else go(target);
      });
    });
    $('nav-toggle').addEventListener('click', openDrawer);
    $('nav-close').addEventListener('click', function () { closeDrawer(true); });
    $('scrim').addEventListener('click', function () { closeDrawer(true); });
    $('collapse-toggle').addEventListener('click', function () {
      applyCollapse(!$('app').classList.contains('sidebar-collapsed'));
    });
    $('search-toggle').addEventListener('click', function () {
      var bar = document.querySelector('.topbar');
      var open = bar.classList.toggle('search-open');
      $('search-toggle').setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) $('global-search').focus();
    });
    document.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && String(ev.key).toLowerCase() === 'k') {
        ev.preventDefault();
        document.querySelector('.topbar').classList.add('search-open');
        $('global-search').focus();
        return;
      }
      if (ev.key === 'Escape') {
        if ($('app').classList.contains('drawer-open')) closeDrawer(true);
        $('search-results').hidden = true;
        document.querySelector('.topbar').classList.remove('search-open');
        return;
      }
      // Focus trap while the drawer is open.
      if (ev.key === 'Tab' && $('app').classList.contains('drawer-open')) {
        var focusables = Array.prototype.slice.call(
          $('sidebar').querySelectorAll('button, a[href]')).filter(function (el) { return el.offsetParent !== null; });
        if (!focusables.length) return;
        var first = focusables[0], last = focusables[focusables.length - 1];
        if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
        else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
      }
    });
    window.addEventListener('resize', function () {
      if (!isDrawerMode()) closeDrawer(false);
      syncSidebarInert();
    });
    document.addEventListener('click', function (ev) {
      var box = $('search-results');
      if (!box.hidden && !ev.target.closest('.search-wrap')) box.hidden = true;
    });
    document.addEventListener('click', function (ev) {
      if (!ev.target.closest || !ev.target.closest('#reset-demo')) return;
      if (!currentUser || currentUser.role !== 'owner') {
        toast('Reset is owner only.', true);
        return;
      }
      if (syncDirty) { toast('Wait for current changes to finish syncing before resetting sample data.', true); return; }
      var typed = window.prompt('Remove sample data on the server?\n\nSample records (badged \u201cSample\u201d) will be removed. Real records, settings and price edits are preserved. This cannot be undone.\n\nType RESET to confirm. Export first from Data & Backup if you want a copy.');
      if (typed !== 'RESET') return;
      var btn = $('reset-demo');
      btn.disabled = true;
      api('/api/admin/reset-demo', { method: 'POST', auth: true, body: { confirm: 'RESET' } })
        .then(function (res) {
          btn.disabled = false;
          if (res.status === 401) { handleUnauthorized(); return; }
          if (!(res.data && res.data.ok)) {
            toast(serverError(res, 'Sample records could not be reset.'), true);
            return;
          }
          stateNotice = null;
          ui.expandedOrder = null; ui.expandedInv = null; ui.selectedCustomer = null; ui.selectedChat = null;
          ui.orderFilter = 'all'; ui.invSearch = ''; ui.prodSearch = ''; ui.invLowOnly = false; ui.invConfirmOnly = false;
          ui.invPage = 1; ui.prodPage = 1; ui.returnFilter = 'all'; ui.inboxShowPane = false;
          ui.previewRole = null; ui.importPreview = null; ui.importState = null; ui.shipTab = 'to-pack';
          closeDrawer(false);
          reloadState().then(function (ok) {
            if (ok) toast('Sample records removed on the server. Real records preserved.');
          });
        })
        .catch(function () {
          btn.disabled = false;
          toast('Could not connect to the server. Sample records were not reset.', true);
        });
    });
    function doSignOut() {
      clearTimeout(syncTimer);
      syncDirty = false;
      state = null;
      clearSession();
      ui.previewRole = null;
      initAuth();
    }
    var bellBtn = $('bell-btn');
    if (bellBtn) bellBtn.addEventListener('click', function () { go('notifications'); });
    $('signout').addEventListener('click', function () {
      if (syncDirty && !window.confirm('Some changes have not been saved to the server yet. Sign out anyway?')) return;
      api('/api/auth/logout', { method: 'POST', auth: true })
        .then(doSignOut)
        .catch(doSignOut);
    });
    $('auth-signout').addEventListener('click', function () {
      api('/api/auth/logout', { method: 'POST', auth: true })
        .then(doSignOut)
        .catch(doSignOut);
    });
    $('auth-retry').addEventListener('click', function () {
      if (authToken && currentUser) enterWorkspace();
      else initAuth();
    });
    $('setup-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var name = $('setup-name').value.trim();
      var email = $('setup-email').value.trim();
      var password = $('setup-password').value;
      if (!name || !email) { setAuthMessage('Please enter your name and email.'); return; }
      if (password.length < 10) { setAuthMessage('Password must be at least 10 characters.'); return; }
      if (password !== $('setup-confirm').value) { setAuthMessage('Passwords do not match.'); return; }
      authSubmit('/api/auth/setup', { name: name, email: email, password: password },
        'The owner account could not be created.', ev.target.querySelector('button[type="submit"]'));
    });
    $('login-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var email = $('login-email').value.trim();
      var password = $('login-password').value;
      if (!email || !password) { setAuthMessage('Please enter your email and password.'); return; }
      authSubmit('/api/auth/login', { email: email, password: password },
        'Sign-in failed. Check your email and password.', ev.target.querySelector('button[type="submit"]'));
    });
    window.addEventListener('online', function () { if (syncDirty) pushState(); });

    if (!Core) {
      showAuth('error', 'Admin OS could not start. Please reload the page.');
      return;
    }
    /* Catalogue file only feeds catalogue counts; workspace state (including
       products) comes from the server, so a failure here must not block
       sign-in. */
    fetch('../data/products.json')
      .then(function (r) { if (!r.ok) throw new Error('Catalogue fetch failed (' + r.status + ')'); return r.json(); })
      .then(function (data) {
        var list = Array.isArray(data) ? data : (data.products || []);
        if (list.length) catalogue = list;
      })
      .catch(function () { /* counts fall back to state.products */ });
    initAuth();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
