/* Vaanijyam shared store helpers — loaded in <head> on every storefront page
   so cart/wishlist sanitizing, stock caps and validators are identical
   everywhere (corrupt-storage guards, one counter).
   Cart schema: [{slug,productId?,name,price,size,qty,image,stock?}]
   productId is the catalogue id (data/products.json `id`); slug is the
   page identifier. Legacy carts may lack productId — checkout resolves
   slug -> id from the static catalogue before ordering.
   Wishlist schema: [{slug,name,price,image}] */
(function () {
  "use strict";
  var CART_KEY = "vaanijyam_cart";
  var WISH_KEY = "vaanijyam_wishlist";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>\"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) { return "₹" + Number(n || 0).toLocaleString("en-IN"); }
  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
  function cleanStr(v, max) {
    return typeof v === "string" ? v.slice(0, max || 300) : "";
  }
  /* Stock cap for a line: never above 10, never above real size stock. */
  function capFor(stock) {
    var s = Number(stock);
    /* Implausible stock (data artefact) is needs-confirmation: not
       orderable online until the store confirms real stock. */
    if (isFinite(s) && s > 1000) return 0;
    if (isFinite(s) && s > 0) return Math.max(1, Math.min(10, Math.floor(s)));
    return 10;
  }

  function sanitizeCart(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [], seen = {};
    raw.forEach(function (i) {
      if (!isObj(i)) return;
      var slug = cleanStr(i.slug, 160).trim();
      if (!slug) return;
      /* Photography-pending styles (no product photo) are not orderable
         online: a cart line without an image is dropped everywhere, so
         legacy bags holding one can never reach checkout. Every
         orderable product carries its real photo into the cart. */
      if (!cleanStr(i.image, 500).trim()) return;
      var price = Number(i.price);
      if (!isFinite(price) || price < 0) return;
      var stock = Number(i.stock);
      var hasStock = isFinite(stock) && stock >= 0 && i.stock != null && i.stock !== "";
      if (hasStock && (stock <= 0 || stock > 1000)) return; /* out-of-stock / needs-confirmation line cannot be bought online */
      var qty = Math.floor(Number(i.qty));
      if (!isFinite(qty) || qty < 1) return;
      qty = Math.min(qty, capFor(hasStock ? stock : null));
      var size = cleanStr(i.size, 60);
      var key = slug + "\u0000" + size;
      if (seen[key]) { /* merge duplicates under the same cap */
        seen[key].qty = Math.min(capFor(seen[key].stock), seen[key].qty + qty);
        return;
      }
      var productId = cleanStr(i.productId, 160).trim();
      var item = {
        slug: slug,
        name: cleanStr(i.name, 200) || slug,
        price: price,
        size: size,
        qty: qty,
        image: cleanStr(i.image, 500)
      };
      if (productId) item.productId = productId;
      if (hasStock) item.stock = Math.floor(stock);
      seen[key] = item;
      out.push(item);
    });
    return out;
  }
  function sanitizeWish(raw) {
    if (!Array.isArray(raw)) return [];
    var out = [], seen = {};
    raw.forEach(function (i) {
      if (!isObj(i)) return;
      var slug = cleanStr(i.slug, 160).trim();
      if (!slug || seen[slug]) return;
      seen[slug] = 1;
      var price = Number(i.price);
      out.push({
        slug: slug,
        name: cleanStr(i.name, 200) || slug,
        price: isFinite(price) && price >= 0 ? price : null,
        image: cleanStr(i.image, 500)
      });
    });
    return out;
  }
  function readKey(key, sanitize) {
    var rawText = null, parsed = null;
    try { rawText = localStorage.getItem(key); } catch (e) {}
    if (rawText == null) return [];
    try { parsed = JSON.parse(rawText); } catch (e) { parsed = null; }
    var clean = sanitize(parsed);
    /* Rewrite storage whenever it was corrupt or held invalid entries,
       so every later page reads the same clean value. */
    try {
      if (JSON.stringify(clean) !== rawText) localStorage.setItem(key, JSON.stringify(clean));
    } catch (e) {}
    return clean;
  }
  function writeKey(key, items) {
    try { localStorage.setItem(key, JSON.stringify(items)); } catch (e) {}
  }
  function readCart() { return readKey(CART_KEY, sanitizeCart); }
  function readWish() { return readKey(WISH_KEY, sanitizeWish); }
  function cartCount(items) {
    return (items || readCart()).reduce(function (n, i) { return n + i.qty; }, 0);
  }
  function cartSubtotal(items) {
    return (items || readCart()).reduce(function (n, i) { return n + i.price * i.qty; }, 0);
  }
  function paintCartCount(items) {
    var n = cartCount(items);
    document.querySelectorAll("[data-cart-count],[data-bag-count]").forEach(function (el) {
      el.textContent = n;
      el.hidden = n === 0;
    });
    return n;
  }
  /* Add with stock cap. Returns {items, added, capped, cap, qty} so callers
     can toast honestly instead of claiming an add that did not happen. */
  function addToCart(item) {
    var items = readCart();
    var clean = sanitizeCart([item])[0];
    if (!clean) return { items: items, added: 0, capped: true, cap: 0, qty: 0 };
    var cap = capFor(clean.stock);
    var found = null;
    items.forEach(function (i) { if (i.slug === clean.slug && i.size === clean.size) found = i; });
    var before = found ? found.qty : 0;
    if (found) {
      if (clean.stock != null) found.stock = clean.stock;
      if (clean.productId) found.productId = clean.productId;
      found.price = clean.price;
      if (clean.image) found.image = clean.image;
      found.qty = Math.min(cap, before + clean.qty);
    } else {
      clean.qty = Math.min(cap, clean.qty);
      items.push(clean);
      found = clean;
    }
    writeKey(CART_KEY, items);
    paintCartCount(items);
    document.dispatchEvent(new Event("vaanijyam:cart-changed"));
    /* Central add_to_cart analytics: every add path (PDP, Quick Buy,
       cart page) goes through here, so it is counted exactly once. */
    if (found.qty - before > 0 && window.VaanijyamAPI) {
      window.VaanijyamAPI.track("add_to_cart",
        { productId: clean.productId || clean.slug });
    }
    return { items: items, added: found.qty - before, capped: found.qty >= cap && found.qty - before < clean.qty, cap: cap, qty: found.qty };
  }
  function toggleWish(item) {
    var items = readWish();
    var has = items.some(function (i) { return i.slug === item.slug; });
    items = has ? items.filter(function (i) { return i.slug !== item.slug; })
      : sanitizeWish(items.concat([item]));
    writeKey(WISH_KEY, items);
    return !has;
  }
  function inWish(slug) { return readWish().some(function (i) { return i.slug === slug; }); }

  /* Shared validators (checkout + PDP use the same rules). */
  function validPhone(v) {
    var d = String(v || "").replace(/\D/g, "");
    if (d.length === 12 && d.indexOf("91") === 0) d = d.slice(2);
    if (d.length === 11 && d.charAt(0) === "0") d = d.slice(1);
    return /^[6-9]\d{9}$/.test(d) ? d : null;
  }
  function validPin(v) { return /^[1-9]\d{5}$/.test(String(v || "").trim()); }

  /* Dialog focus trap + return. Usage:
       var release = VaanijyamStore.trapFocus(containerEl, triggerEl);
       ...on close: release();  (restores focus to trigger) */
  function trapFocus(container, trigger) {
    var prev = trigger || document.activeElement;
    function focusables() {
      return Array.prototype.slice.call(container.querySelectorAll(
        'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])'
      )).filter(function (el) { return el.offsetParent !== null || el === document.activeElement; });
    }
    function onKey(e) {
      if (e.key !== "Tab") return;
      var f = focusables();
      if (!f.length) { e.preventDefault(); return; }
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!container.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener("keydown", onKey, true);
    return function release() {
      document.removeEventListener("keydown", onKey, true);
      if (prev && prev.focus && document.contains(prev)) prev.focus();
    };
  }

  /* ---- server price sync (checker H5): the server charges DB prices,
     so cart/checkout display must refresh from GET /api/catalogue
     instead of trusting the static catalogue price captured at add
     time. Matching is productId + size, with slug + size as the legacy
     fallback. A line that cannot be matched (or whose server price is
     not a positive number) keeps its current price and is counted as
     unmatched so the caller can show an honest note. Stock is never
     touched here — removing a line is not a price refresh. ---- */
  function serverSizeEntries(p, basePrice) {
    var out = [];
    var sizes = p && p.sizes;
    if (Array.isArray(sizes)) {
      sizes.forEach(function (s) {
        if (typeof s === "string") {
          out.push({ label: s, price: basePrice });
        } else if (Array.isArray(s)) {
          out.push({ label: String(s[0] == null ? "" : s[0]),
            price: s[1] != null ? Number(s[1]) : basePrice });
        } else if (isObj(s)) {
          out.push({
            label: String(s.size != null ? s.size :
              (s.label != null ? s.label : (s.name != null ? s.name : ""))),
            price: s.price != null ? Number(s.price) : basePrice,
            stock: s.stock != null ? Number(s.stock) : null,
            needsConfirmation: !!s.needsConfirmation
          });
        }
      });
    } else if (isObj(sizes)) {
      Object.keys(sizes).forEach(function (label) {
        var v = sizes[label];
        out.push({ label: label,
          price: isObj(v) ? Number(v.price) : Number(v) });
      });
    }
    return out;
  }
  function applyCataloguePrices(cart, products) {
    var byId = {}, bySlug = {};
    (Array.isArray(products) ? products : []).forEach(function (p) {
      if (!isObj(p)) return;
      var id = p.id != null ? String(p.id) :
        (p.productId != null ? String(p.productId) : "");
      if (id) byId[id] = p;
      if (typeof p.slug === "string" && p.slug) bySlug[p.slug] = p;
    });
    var changed = false, unmatched = 0;
    var items = (cart || []).map(function (i) {
      var p = (i.productId && byId[String(i.productId)]) || bySlug[i.slug];
      if (!p) { unmatched++; return i; }
      var base = p.price != null ? Number(p.price) :
        (p.price_inr != null ? Number(p.price_inr) : NaN);
      var entries = serverSizeEntries(p, base);
      var wanted = String(i.size || "").trim();
      var price = NaN, hit = null;
      if (wanted && entries.length) {
        hit = null;
        var lower = wanted.toLowerCase();
        entries.forEach(function (e) {
          if (!hit && String(e.label).trim() === wanted) hit = e;
        });
        if (!hit) entries.forEach(function (e) {
          if (!hit && String(e.label).trim().toLowerCase() === lower) hit = e;
        });
        if (hit) price = Number(hit.price);
      } else if (!wanted) {
        price = isFinite(base) ? base :
          (entries.length === 1 ? Number(entries[0].price) : NaN);
      } else {
        price = base; /* product has no size table: base price rules */
      }
      /* Blocked lines purge regardless of price/size match: a
         photography-pending line carrying a fake/legacy image field
         must never survive refresh into cart or checkout. stock:0
         makes sanitizeCart drop it when refresh writes back. */
      if (p.photographyPending || p.orderable === false ||
          (hit && (hit.needsConfirmation || (hit.stock != null && hit.stock > 1000)))) {
        unmatched++;
        var blocked = {}; Object.keys(i).forEach(function (k) { blocked[k] = i[k]; });
        blocked.stock = 0; changed = true; return blocked;
      }
      if (!isFinite(price) || price <= 0) { unmatched++; return i; }
      var next = {};
      Object.keys(i).forEach(function (k) { next[k] = i[k]; });
      if (next.price !== price) { next.price = price; changed = true; }
      if (hit && hit.stock != null && next.stock !== hit.stock) { next.stock = hit.stock; changed = true; }
      var pid = p.id != null ? String(p.id) :
        (p.productId != null ? String(p.productId) : "");
      if (pid && !next.productId) { next.productId = pid; changed = true; }
      return next;
    });
    return { items: items, changed: changed, unmatched: unmatched };
  }
  var priceRefreshInFlight = null;
  function refreshCartPrices() {
    if (priceRefreshInFlight) return priceRefreshInFlight;
    if (!window.VaanijyamAPI || !window.VaanijyamAPI.getCatalogue) {
      return Promise.resolve({ ok: false, items: readCart(),
        changed: false, unmatched: 0 });
    }
    if (!readCart().length) {
      return Promise.resolve({ ok: true, items: [], changed: false, unmatched: 0 });
    }
    priceRefreshInFlight = window.VaanijyamAPI.getCatalogue()
      .then(function (products) {
        /* Re-read at apply time so a quantity change made while the
           fetch was in flight is never clobbered. */
        var result = applyCataloguePrices(readCart(), products);
        if (result.changed) {
          result.items = sanitizeCart(result.items);
          writeKey(CART_KEY, result.items);
          paintCartCount(result.items);
          document.dispatchEvent(new Event("vaanijyam:cart-changed"));
        }
        return { ok: true, items: result.items,
          changed: result.changed, unmatched: result.unmatched };
      })
      .catch(function () {
        return { ok: false, items: readCart(), changed: false, unmatched: 0 };
      })
      .then(function (r) { priceRefreshInFlight = null; return r; });
    return priceRefreshInFlight;
  }

  window.VaanijyamStore = {
    CART_KEY: CART_KEY, WISH_KEY: WISH_KEY,
    esc: esc, money: money, capFor: capFor,
    sanitizeCart: sanitizeCart, sanitizeWish: sanitizeWish,
    readCart: readCart, readWish: readWish,
    writeCart: function (items) { var c = sanitizeCart(items); writeKey(CART_KEY, c); paintCartCount(c); return c; },
    writeWish: function (items) { var c = sanitizeWish(items); writeKey(WISH_KEY, c); return c; },
    cartCount: cartCount, cartSubtotal: cartSubtotal, paintCartCount: paintCartCount,
    addToCart: addToCart, toggleWish: toggleWish, inWish: inWish,
    validPhone: validPhone, validPin: validPin, trapFocus: trapFocus,
    applyCataloguePrices: applyCataloguePrices,
    refreshCartPrices: refreshCartPrices
  };
})();
