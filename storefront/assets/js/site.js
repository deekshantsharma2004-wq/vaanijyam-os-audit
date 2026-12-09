/* Vaanijyam shared shell JS: drawer, search overlay, cart count, footer year.
   one sanitized cart counter (store.js), dialog focus
   trap/return for drawer + search. */
(function () {
  "use strict";
  var S = window.VaanijyamStore;
  function paintCart() { if (S) S.paintCartCount(); }
  window.VaanijyamShell = { refreshCartCount: paintCart };

  document.addEventListener("DOMContentLoaded", function () {
    if (window.VaanijyamAPI) window.VaanijyamAPI.track("page_view");
    paintCart();
    /* Cart page price sync (checker H5): refresh stored line prices
       from the server catalogue, then repaint the rendered lines in
       place (cart.js owns the markup; this only updates price text,
       in cart order, and no-ops if the structure does not match).
       Checkout re-checks prices on load either way. */
    if (S && S.refreshCartPrices && document.getElementById("d-cart-list") &&
        S.readCart().length) {
      S.refreshCartPrices().then(function (r) {
        var note = document.getElementById("d-cart-note");
        if (!r || !r.ok || r.unmatched > 0) {
          if (note && note.hidden) {
            note.textContent = "We could not confirm the latest prices " +
              "just now. The final total is confirmed when you place " +
              "your order.";
            note.hidden = false;
          }
          if (!r || !r.ok) return;
        }
        var articles = document.querySelectorAll(
          "#d-cart-list .d-cart-item");
        if (articles.length !== r.items.length) return;
        r.items.forEach(function (i, idx) {
          var strong = articles[idx].querySelector(".d-row strong");
          if (strong) strong.textContent = S.money(i.price * i.qty);
          var muted = articles[idx].querySelector("p.d-muted");
          if (muted) {
            muted.textContent = (i.size ? "Size: " + i.size + " · " : "") +
              S.money(i.price) + " each" +
              (i.stock != null && i.qty >= S.capFor(i.stock)
                ? " · Only " + S.capFor(i.stock) +
                  " available in this size" : "");
          }
        });
        var subtotal = document.getElementById("d-cart-subtotal");
        if (subtotal) subtotal.textContent = S.money(S.cartSubtotal(r.items));
      }).catch(function () {});
    }
    window.addEventListener("storage", paintCart);
    document.addEventListener("vaanijyam:cart-changed", paintCart);
    document.querySelectorAll("[data-year]").forEach(function (el) {
      el.textContent = new Date().getFullYear();
    });

    /* Drawer (dialog: focus in, trap, return) */
    var drawer = document.querySelector("[data-drawer]");
    var drawerRelease = null, drawerTrigger = null;
    function setDrawer(open, trigger) {
      if (!drawer) return;
      var wasOpen = drawer.classList.contains("open");
      drawer.classList.toggle("open", open);
      drawer.setAttribute("aria-hidden", String(!open));
      document.body.style.overflow = open ? "hidden" : "";
      var btn = document.querySelector("[data-drawer-open]");
      if (btn) btn.setAttribute("aria-expanded", String(open));
      if (open && !wasOpen) {
        drawerTrigger = trigger || btn;
        if (S) drawerRelease = S.trapFocus(drawer, drawerTrigger);
        var close = drawer.querySelector("button[data-drawer-close]");
        if (close) close.focus();
      } else if (!open && wasOpen && drawerRelease) {
        drawerRelease(); drawerRelease = null;
      }
    }
    document.querySelectorAll("[data-drawer-open]").forEach(function (b) {
      b.addEventListener("click", function () { setDrawer(true, b); });
    });
    document.querySelectorAll("[data-drawer-close]").forEach(function (b) {
      b.addEventListener("click", function () { setDrawer(false); });
    });

    /* Search overlay (dialog: focus in, trap, return) */
    var overlay = document.querySelector("[data-search-overlay]");
    var input = overlay ? overlay.querySelector("input[type=search]") : null;
    var searchRelease = null;
    function setSearch(open, trigger) {
      if (!overlay) return;
      var wasOpen = overlay.classList.contains("open");
      overlay.classList.toggle("open", open);
      overlay.setAttribute("aria-hidden", String(!open));
      document.body.style.overflow = open ? "hidden" : "";
      if (open && !wasOpen) {
        if (S) searchRelease = S.trapFocus(overlay, trigger);
        if (input) setTimeout(function () { input.focus(); }, 30);
      } else if (!open && wasOpen && searchRelease) {
        searchRelease(); searchRelease = null;
      }
    }
    document.querySelectorAll("[data-search-open]").forEach(function (b) {
      b.addEventListener("click", function (e) { e.preventDefault(); setSearch(true, b); });
    });
    document.querySelectorAll("[data-search-close]").forEach(function (b) {
      b.addEventListener("click", function () { setSearch(false); });
    });
    if (overlay) {
      var form = overlay.querySelector("form");
      if (form) form.addEventListener("submit", function (e) {
        e.preventDefault();
        var q = input ? input.value.trim() : "";
        window.location.href = "shop" + (q ? "?q=" + encodeURIComponent(q) : "");
      });
    }
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { setDrawer(false); setSearch(false); }
    });
    /* Broken product photos degrade to the cream frame, never a broken icon */
    document.addEventListener("error", function (e) {
      var t = e.target;
      if (t && t.tagName === "IMG") t.style.visibility = "hidden";
    }, true);
  });
})();
