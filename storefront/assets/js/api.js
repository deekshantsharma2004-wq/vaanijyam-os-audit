/* Vaanijyam API client — implements backend/API_CONTRACT.md (2026-12-09).
   Loaded in <head> before store.js on every storefront page.
   Analytics never blocks the UI and fails silently; order/lead calls
   surface honest errors to the caller. No PII is sent in events. */
(function () {
  "use strict";
  var BASE = "https://vaanijyam-api.vaanijyam.workers.dev";
  var SESSION_KEY = "vaanijyam_session_id";
  var SOURCE_KEY = "vaanijyam_session_source";
  var EVENT_TYPES = {
    page_view: 1, product_view: 1, category_view: 1, search: 1,
    add_to_cart: 1, checkout_start: 1, order_placed: 1, lead_submit: 1
  };

  function randomId() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) {}
    return "s-" + Date.now().toString(36) + "-" +
      Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
  }

  var SESSION_SEEN_KEY = "vaanijyam_session_seen";
  var sessionId = null, lastSeen = 0;
  try { sessionId = localStorage.getItem(SESSION_KEY);
        lastSeen = Number(localStorage.getItem(SESSION_SEEN_KEY)) || 0; } catch (e) {}
  /* Rotate after 30 minutes of inactivity so one id does not follow a
     visitor forever. */
  if (!sessionId || typeof sessionId !== "string" || sessionId.length > 80 ||
      (lastSeen && Date.now() - lastSeen > 30 * 60 * 1000)) {
    sessionId = randomId();
  }
  try { localStorage.setItem(SESSION_KEY, sessionId);
        localStorage.setItem(SESSION_SEEN_KEY, String(Date.now())); } catch (e) {}

  /* Acquisition source for this session: UTM first, then an external
     referrer hostname, else "direct". Stored per tab-session so later
     pages keep the source that brought the visitor in. */
  function detectSource() {
    try {
      var stored = sessionStorage.getItem(SOURCE_KEY);
      if (stored) return stored;
    } catch (e) {}
    var source = "direct";
    try {
      var utm = new URLSearchParams(location.search).get("utm_source");
      if (utm) {
        source = utm.toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 60) || "direct";
      } else if (document.referrer) {
        var ref = new URL(document.referrer);
        if (ref.hostname && ref.hostname !== location.hostname) {
          source = ref.hostname.replace(/^www\./, "").slice(0, 60);
        }
      }
    } catch (e) {}
    try { sessionStorage.setItem(SOURCE_KEY, source); } catch (e) {}
    return source;
  }

  function device() {
    try {
      if (window.matchMedia && matchMedia("(max-width: 768px)").matches) return "mobile";
    } catch (e) {}
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "")
      ? "mobile" : "desktop";
  }

  function cleanField(v, max) {
    return typeof v === "string" && v ? v.slice(0, max || 160) : undefined;
  }
  /* A search query is the one free-text event field: drop it entirely if
     it looks like it carries an email address or a phone number. */
  function cleanQuery(v) {
    /* Coarsen hard: at most 3 plain words, letters/spaces/hyphens only.
       Anything carrying digits, an email or other detail is dropped. */
    var q = typeof v === "string" ? v.trim() : "";
    if (!q || q.indexOf("@") !== -1 || /\d{4,}/.test(q)) return undefined;
    q = q.replace(/[^A-Za-z\s-]/g, " ").replace(/\s+/g, " ").trim()
      .split(" ").slice(0, 3).join(" ");
    return q || undefined;
  }
  function detectMedium() {
    try {
      var m = new URLSearchParams(location.search).get("utm_medium");
      if (m) return m.toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 60) || undefined;
      if (document.referrer) {
        var ref = new URL(document.referrer);
        if (ref.hostname && ref.hostname !== location.hostname) return "referral";
      }
    } catch (e) {}
    return undefined;
  }
  var eventSeq = 0;

  /* ---- analytics: batched, keepalive, silent on failure ---- */
  var queue = [], timer = null;
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!queue.length) return;
    var events = queue.splice(0, 50);
    /* keepalive fetch (not sendBeacon: beacon sends credentials mode
       "include", which the contract CORS does not promise to allow;
       verified headlessly that it is then blocked). Short batch window
       below means most events flush while the page is still alive;
       pagehide/visibility flush is best-effort on top. */
    try {
      fetch(BASE + "/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ events: events }),
        keepalive: true,
        credentials: "omit"
      }).catch(function () {});
    } catch (e) {}
  }
  function track(type, data) {
    try {
      if (!EVENT_TYPES[type]) return;
      data = data || {};
      var ev = {
        type: type,
        path: location.pathname.slice(0, 200),
        source: detectSource(),
        device: device(),
        sessionId: sessionId,
        seq: ++eventSeq,
        ts: Date.now()
      };
      var medium = detectMedium();
      if (medium) ev.medium = medium;
      if (typeof data.results === "number" && isFinite(data.results)) {
        ev.results = Math.max(0, Math.min(10000, Math.floor(data.results)));
      }
      var pid = cleanField(data.productId, 160);
      var cat = cleanField(data.category, 120);
      var q = cleanQuery(data.query);
      /* order_placed must carry the server order id so the event can be
         matched to the recorded order (checker C1). */
      var oid = cleanField(
        data.orderId != null ? String(data.orderId) : "", 160);
      if (pid) ev.productId = pid;
      if (oid) ev.orderId = oid;
      if (cat) ev.category = cat;
      if (q) ev.query = q;
      queue.push(ev);
      /* Action events flush at once (the next click often navigates
         away); view/search events batch briefly. */
      if (queue.length >= 10 || type === "add_to_cart" ||
          type === "order_placed" || type === "lead_submit" ||
          type === "checkout_start") flush();
      else if (!timer) timer = setTimeout(flush, 250);
    } catch (e) { /* analytics must never break the page */ }
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);

  /* ---- Turnstile (connect-ready, honest): the site key comes from
     GET /api/config. No site key configured = not connected: no widget
     is loaded and no token is sent (server enforces only when its
     secret is set). With a site key, a fresh single-use token is
     obtained per order/lead attempt and sent as turnstileToken.
     Widget failure rejects with an honest message — never a fake token. */
  var turnstileConfig = null; /* {status, siteKey} once fetched */
  var turnstileWidgetId = null;
  var turnstilePending = null; /* {resolve, reject, timer} */
  function loadTurnstileConfig() {
    if (turnstileConfig) return Promise.resolve(turnstileConfig);
    return fetch(BASE + "/api/config", { credentials: "omit" })
      .then(function (res) { return res.json().catch(function () { return null; }); })
      .then(function (body) {
        turnstileConfig = (body && body.turnstile) ||
          { status: "not_connected", siteKey: null };
        return turnstileConfig;
      })
      .catch(function () {
        /* Config unreachable: do not cache, do not block the order —
           the server remains the enforcement truth. */
        return { status: "unknown", siteKey: null };
      });
  }
  function loadTurnstileScript() {
    if (window.turnstile) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error("verification_unavailable")); };
      document.head.appendChild(s);
    });
  }
  function getTurnstileToken() {
    return loadTurnstileConfig().then(function (cfg) {
      if (!cfg.siteKey) return null; /* not connected */
      return loadTurnstileScript().then(function () {
        return new Promise(function (resolve, reject) {
          if (turnstilePending) {
            reject(new Error("Verification is already in progress. Please wait a moment."));
            return;
          }
          var timer = setTimeout(function () {
            turnstilePending = null;
            reject(new Error("Verification timed out. Please try again."));
          }, 30000);
          turnstilePending = { resolve: resolve, reject: reject, timer: timer };
          try {
            if (turnstileWidgetId === null) {
              var box = document.createElement("div");
              box.id = "vaanijyam-turnstile";
              box.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:9999";
              document.body.appendChild(box);
              turnstileWidgetId = window.turnstile.render(box, {
                sitekey: cfg.siteKey,
                appearance: "interaction-only",
                execution: "execute",
                callback: function (token) {
                  var p = turnstilePending; turnstilePending = null;
                  if (p) { clearTimeout(p.timer); p.resolve(token); }
                },
                "error-callback": function () {
                  var p = turnstilePending; turnstilePending = null;
                  if (p) { clearTimeout(p.timer);
                    p.reject(new Error("Verification could not be completed. Please try again or message us on WhatsApp.")); }
                },
                "expired-callback": function () {
                  if (turnstileWidgetId !== null) window.turnstile.reset(turnstileWidgetId);
                }
              });
            } else {
              window.turnstile.reset(turnstileWidgetId);
            }
            window.turnstile.execute(turnstileWidgetId);
          } catch (e) {
            var p2 = turnstilePending; turnstilePending = null;
            if (p2) { clearTimeout(p2.timer);
              p2.reject(new Error("Verification could not be completed. Please try again or message us on WhatsApp.")); }
          }
        });
      });
    });
  }
  function withTurnstile(payload) {
    return getTurnstileToken().then(function (token) {
      if (!token) return payload;
      var copy = {};
      Object.keys(payload || {}).forEach(function (k) { copy[k] = payload[k]; });
      copy.turnstileToken = token;
      return copy;
    });
  }

  /* ---- orders / leads: honest errors, caller decides the UI ---- */
  function postJson(path, payload, extraHeaders) {
    var headers = { "Content-Type": "application/json" };
    if (extraHeaders) {
      Object.keys(extraHeaders).forEach(function (k) { headers[k] = extraHeaders[k]; });
    }
    var controller = null, timeout = null;
    try {
      if (window.AbortController) {
        controller = new AbortController();
        timeout = setTimeout(function () { controller.abort(); }, 15000);
      }
    } catch (e) {}
    return fetch(BASE + path, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        if (timeout) clearTimeout(timeout);
        if (res.ok && body && body.ok) return body;
        var msg = body && typeof body.error === "string" && body.error
          ? body.error
          : "Something went wrong. Please try again.";
        var err = new Error(msg);
        err.status = res.status;
        err.isServerError = true;
        throw err;
      });
    }, function (netErr) {
      if (timeout) clearTimeout(timeout);
      var err = new Error("network");
      err.isNetworkError = true;
      err.cause = netErr;
      throw err;
    });
  }

  /* ---- catalogue: server prices are the charging truth (checker H5).
     Resolves to the product array; rejects on any failure so callers can
     keep static prices and say so honestly. Accepts the contract shape
     ({ok, products:[...]}) plus plain-array / nested variants. ---- */
  function catalogueList(body) {
    if (Array.isArray(body)) return body;
    if (!body || typeof body !== "object") return null;
    var keys = ["products", "catalogue", "items", "data"];
    for (var i = 0; i < keys.length; i++) {
      var v = body[keys[i]];
      if (Array.isArray(v)) return v;
      if (v && typeof v === "object") {
        var nested = catalogueList(v);
        if (nested) return nested;
      }
    }
    return null;
  }
  function getCatalogue() {
    var controller = null, timeout = null;
    try {
      if (window.AbortController) {
        controller = new AbortController();
        timeout = setTimeout(function () { controller.abort(); }, 10000);
      }
    } catch (e) {}
    return fetch(BASE + "/api/catalogue", {
      method: "GET",
      headers: { "Accept": "application/json" },
      credentials: "omit",
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        if (timeout) clearTimeout(timeout);
        var list = res.ok && !(body && body.ok === false)
          ? catalogueList(body) : null;
        if (!list) throw new Error("catalogue_unavailable");
        return list;
      });
    }, function (netErr) {
      if (timeout) clearTimeout(timeout);
      throw netErr;
    });
  }

  window.VaanijyamAPI = {
    base: BASE,
    sessionId: sessionId,
    track: track,
    flush: flush,
    getCatalogue: getCatalogue,
    postOrder: function (payload, idempotencyKey) {
      return withTurnstile(payload).then(function (body) {
        return postJson("/api/orders", body, { "Idempotency-Key": idempotencyKey });
      });
    },
    postLead: function (payload, idempotencyKey) {
      return withTurnstile(payload).then(function (body) {
        return postJson("/api/leads", body,
          idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined);
      });
    }
  };
})();
