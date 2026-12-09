/* Vaanijyam checkout — real Cash on Delivery orders via the API
   (backend/API_CONTRACT.md). Online payment is not available yet.
   The form carries method="post" plus an onsubmit guard in HTML so it
   can never native-GET personal data into the URL. */
(function () {
  "use strict";
  var S = window.VaanijyamStore;
  var form = document.getElementById("d-checkout-form");
  if (!form) return;
  /* Belt and braces: preventDefault is registered before anything that
     could throw, so personal data can never land in the URL. */
  form.addEventListener("submit", function (e) { e.preventDefault(); });
  if (!S) return;

  var lines = document.getElementById("d-checkout-lines");
  var empty = document.getElementById("d-checkout-empty");
  var done = document.getElementById("d-checkout-done");
  var summary = document.getElementById("d-checkout-summary");
  var grid = document.getElementById("d-checkout-grid");
  var err = document.getElementById("d-checkout-error");
  var submitBtn = form.querySelector('button[type="submit"]');
  var items = S.readCart();
  var total = S.cartSubtotal(items);
  S.paintCartCount(items);

  if (!items.length || total <= 0) {
    empty.hidden = false;
    form.hidden = true;
    if (summary) summary.hidden = true;
    if (grid) grid.hidden = true;
  } else if (window.VaanijyamAPI) {
    window.VaanijyamAPI.track("checkout_start");
  }
  function renderSummary(list) {
    lines.innerHTML = list.map(function (i) {
      return '<div class="d-summary-line"><span>' + S.esc(i.name) +
        (i.size ? " (" + S.esc(i.size) + ")" : "") + " × " + i.qty +
        "</span><span>" + S.money(i.price * i.qty) + "</span></div>";
    }).join("");
    document.getElementById("d-checkout-total").textContent =
      S.money(S.cartSubtotal(list));
  }
  renderSummary(items);

  /* Price sync (checker H5): the server charges DB prices, which may
     differ from the static price captured when the item was added.
     Refresh line prices + total from GET /api/catalogue on load; if
     that fails (or a line cannot be matched), keep the shown prices
     and say plainly that the final total is confirmed at order
     placement. The submit handler waits for this refresh so the
     customer never orders against a total that is about to change. */
  var priceNote = document.getElementById("d-checkout-price-note");
  function showPriceNote(text) {
    if (!priceNote) return;
    priceNote.textContent = text;
    priceNote.hidden = !text;
  }
  var priceRefresh = null;
  if (items.length && total > 0 && S.refreshCartPrices) {
    priceRefresh = S.refreshCartPrices().then(function (r) {
      if (r && r.ok) {
        items = r.items;
        total = S.cartSubtotal(items);
        renderSummary(items);
        if (!items.length || total <= 0) {
          empty.hidden = false;
          form.hidden = true;
          if (summary) summary.hidden = true;
          if (grid) grid.hidden = true;
        }
        if (r.unmatched > 0) {
          showPriceNote("Some prices could not be confirmed just now. " +
            "The final total is confirmed when you place your order.");
        } else if (r.changed) {
          showPriceNote("Prices have been updated to our latest prices.");
        }
      } else {
        showPriceNote("We could not confirm the latest prices just now. " +
          "The final total is confirmed when you place your order.");
      }
      return r;
    }).catch(function () { return null; });
  }

  /* Idempotency: one key per checkout attempt. The same key is reused
     when retrying the same cart AND same delivery details (even after
     a reload, via sessionStorage), so a lost response can never create
     a duplicate order. A changed cart or corrected name/address/city/
     PIN/phone gets a fresh key (B9 — a corrected retry must not hit a
     permanent 409), and the key is cleared after a successful order
     or a server 409 saying the key was used with different details. */
  var IDEM_KEY = "vaanijyam_checkout_idem";
  function cartFingerprint(cart, customer) {
    var lines = cart.map(function (i) {
      return (i.productId || i.slug) + "|" + (i.size || "") + "|" + i.qty;
    }).sort().join(";");
    var c = customer || {};
    return lines + "||" + [c.name, c.phone, c.address, c.city, c.pin]
      .map(function (v) { return String(v || "").trim().toLowerCase(); }).join("|");
  }
  function idempotencyKeyFor(cart, customer) {
    var fp = cartFingerprint(cart, customer);
    try {
      var saved = JSON.parse(sessionStorage.getItem(IDEM_KEY) || "null");
      if (saved && saved.fingerprint === fp && saved.key) return saved.key;
    } catch (e) {}
    var key;
    try {
      key = window.crypto && crypto.randomUUID ? crypto.randomUUID() : null;
    } catch (e) { key = null; }
    if (!key) {
      key = "co-" + Date.now().toString(36) + "-" +
        Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
    }
    try {
      sessionStorage.setItem(IDEM_KEY, JSON.stringify({ key: key, fingerprint: fp }));
    } catch (e) {}
    return key;
  }
  function clearIdempotencyKey() {
    try { sessionStorage.removeItem(IDEM_KEY); } catch (e) {}
  }

  /* Cart lines carry productId (catalogue id) since the backend round;
     legacy carts only have slug. Resolve those from the static
     catalogue (still the primary catalogue source) slug -> id. The
     server re-validates price and stock at order time either way. */
  function resolveItems(cart) {
    var needsLookup = cart.some(function (i) { return !i.productId; });
    function mapWith(bySlug) {
      return cart.map(function (i) {
        return {
          productId: i.productId || (bySlug && bySlug[i.slug]) || i.slug,
          size: i.size || "",
          qty: i.qty
        };
      });
    }
    if (!needsLookup) return Promise.resolve(mapWith(null));
    return fetch("data/products.json")
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (raw) {
        var list = Array.isArray(raw) ? raw : (raw.products || []);
        var bySlug = {};
        list.forEach(function (p) {
          if (p && p.slug && p.id != null) bySlug[p.slug] = String(p.id);
        });
        return mapWith(bySlug);
      })
      .catch(function () { return mapWith(null); });
  }

  function showError(html) {
    err.innerHTML = html;
    err.hidden = false;
    err.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  var WHATSAPP_FALLBACK =
    ' You can also order on WhatsApp: <a class="d-link" ' +
    'href="https://wa.me/917426877067" target="_blank" rel="noopener">+91-7426877067</a>.';

  var submitting = false;
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (submitting) return;
    /* Re-read the cart at submit time: a stale/emptied bag cannot order. */
    var now = S.readCart(), nowTotal = S.cartSubtotal(now);
    if (!now.length || nowTotal <= 0) {
      showError("Your bag is empty. Please add an item before checking out.");
      return;
    }
    var phone = S.validPhone(form.phone.value);
    if (!form.name.value.trim() || !phone || !form.address.value.trim() ||
        !form.city.value.trim() || !S.validPin(form.pincode.value)) {
      showError("Please complete your name, a valid 10-digit mobile number, address, city and a valid 6-digit PIN code.");
      return;
    }
    if (!window.VaanijyamAPI) {
      showError("We could not reach our order system, so your order has not been placed. Your bag is saved — please try again." + WHATSAPP_FALLBACK);
      return;
    }
    err.hidden = true;
    submitting = true;
    var btnLabel = submitBtn ? submitBtn.textContent : "";
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Placing your order…";
      submitBtn.setAttribute("aria-busy", "true");
    }
    var state = form.state && form.state.value.trim();
    var payload = {
      customer: {
        name: form.name.value.trim(),
        phone: phone,
        city: form.city.value.trim(),
        address: form.address.value.trim() + (state ? ", " + state : ""),
        pin: form.pincode.value.trim()
      },
      items: [],
      paymentMethod: "COD"
    };
    /* Wait for the load-time price refresh (bounded by its own timeout)
       so the order is placed against the total the customer can see;
       then re-read the bag in case prices changed under it. */
    Promise.resolve(priceRefresh).catch(function () { return null; })
    .then(function () {
      now = S.readCart();
      nowTotal = S.cartSubtotal(now);
      if (!now.length || nowTotal <= 0) {
        var emptyErr = new Error("Your bag is empty. Please add an item before checking out.");
        emptyErr.isServerError = true;
        throw emptyErr;
      }
      renderSummary(now);
      return resolveItems(now);
    }).then(function (orderItems) {
      payload.items = orderItems;
      return window.VaanijyamAPI.postOrder(payload, idempotencyKeyFor(now, payload.customer));
    }).then(function (res) {
      var order = res && res.order;
      if (!order || !order.id) throw new Error("missing_order");
      clearIdempotencyKey();
      if (window.VaanijyamAPI) {
        window.VaanijyamAPI.track("order_placed",
          { orderId: String(order.id), productId: now[0] ? (now[0].productId || now[0].slug) : undefined });
      }
      var serverTotal = Number(order.total);
      done.innerHTML = "<h2>Thank you, " + S.esc(form.name.value.trim()) +
        " — your order is placed.</h2>" +
        "<p><strong>Order ID:</strong> " + S.esc(String(order.id)) +
        "<br><strong>Items total:</strong> " +
        S.money(isFinite(serverTotal) && serverTotal > 0 ? serverTotal : nowTotal) +
        "<br><strong>Payment method:</strong> Cash on Delivery</p>" +
        "<p>Cash on Delivery — please keep the amount ready. " +
        "We will confirm on WhatsApp/phone.</p>" +
        '<p><a class="d-link" href="shop">Continue shopping</a></p>';
      done.hidden = false;
      form.hidden = true;
      if (summary) summary.hidden = true;
      if (grid) grid.hidden = true;
      S.writeCart([]);
      S.paintCartCount([]);
      done.scrollIntoView({ behavior: "smooth", block: "start" });
    }).catch(function (error) {
      /* Honest failure: no fake success, the bag stays untouched, and
         the same idempotency key is reused if the customer retries.
         A 409 "already used with different details" clears the stored
         key so the next submit starts fresh instead of looping. */
      if (error && error.status === 409 && /different details/i.test(error.message || "")) {
        clearIdempotencyKey();
      }
      if (error && error.isServerError) {
        showError(S.esc(error.message) + WHATSAPP_FALLBACK);
      } else {
        showError("We could not reach our order system, so your order has not been placed. Your bag is saved — please check your connection and try again." + WHATSAPP_FALLBACK);
      }
    }).then(function () {
      submitting = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = btnLabel;
        submitBtn.removeAttribute("aria-busy");
      }
    });
  });
})();
