/* Vaanijyam shared cart (cart page render + public helper).
   Sanitizing/stock caps live in store.js — one implementation everywhere. */
(function () {
  "use strict";
  var S = window.VaanijyamStore;
  if (!S) return;
  window.VaanijyamCart = {
    key: S.CART_KEY, load: S.readCart,
    save: function (items) { return S.writeCart(items); },
    subtotal: S.cartSubtotal, inr: S.money,
    add: function (item) { return S.addToCart(item).items; },
    clear: function () { S.writeCart([]); }
  };

  var list = document.getElementById("d-cart-list");
  if (!list) { S.paintCartCount(); return; }
  var empty = document.getElementById("d-cart-empty");
  var summary = document.getElementById("d-cart-summary");
  var note = document.getElementById("d-cart-note");

  function render() {
    var items = S.readCart();
    S.paintCartCount(items);
    empty.hidden = items.length > 0;
    summary.hidden = items.length === 0;
    list.innerHTML = items.map(function (i, idx) {
      var cap = S.capFor(i.stock);
      var img = i.image
        ? '<img src="' + S.esc(i.image) + '" alt="' + S.esc(i.name) + '" loading="lazy" onerror="this.style.visibility=\'hidden\'">'
        : '<span class="photo-placeholder"><b>' + S.esc(i.name) + '</b><small>Photo coming soon</small></span>';
      return '<article class="d-cart-item">' + img + "<div>" +
        '<div class="d-row"><h3>' + S.esc(i.name) + "</h3><strong>" + S.money(i.price * i.qty) + "</strong></div>" +
        '<p class="d-muted">' + (i.size ? "Size: " + S.esc(i.size) + " · " : "") + S.money(i.price) + " each" +
        (i.stock != null && i.qty >= cap ? " · Only " + cap + " available in this size" : "") + "</p>" +
        '<div class="d-row"><span class="d-qty">' +
          '<button type="button" data-act="dec" data-i="' + idx + '" aria-label="Decrease quantity of ' + S.esc(i.name) + '"' + (i.qty <= 1 ? " disabled" : "") + ">−</button>" +
          '<output aria-label="Quantity">' + i.qty + "</output>" +
          '<button type="button" data-act="inc" data-i="' + idx + '" aria-label="Increase quantity of ' + S.esc(i.name) + '"' + (i.qty >= cap ? " disabled" : "") + ">+</button></span>" +
          '<button type="button" class="d-remove" data-act="remove" data-i="' + idx + '">Remove</button></div>' +
        "</div></article>";
    }).join("");
    document.getElementById("d-cart-subtotal").textContent = S.money(S.cartSubtotal(items));
    var n = S.cartCount(items);
    document.getElementById("d-cart-count").textContent = n + (n === 1 ? " item" : " items");
  }

  list.addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-act]");
    if (!btn || btn.disabled) return;
    var items = S.readCart(), i = Number(btn.dataset.i);
    if (!items[i]) return;
    if (btn.dataset.act === "inc") {
      var cap = S.capFor(items[i].stock);
      if (items[i].qty >= cap) {
        if (note) { note.textContent = "Only " + cap + " available in this size."; note.hidden = false; }
        return;
      }
      items[i].qty = Math.min(cap, items[i].qty + 1);
    }
    if (btn.dataset.act === "dec") items[i].qty = Math.max(1, items[i].qty - 1);
    if (btn.dataset.act === "remove") items.splice(i, 1);
    if (note) note.hidden = true;
    S.writeCart(items); render();
  });

  /* Price refresh (site.js) may purge photography-pending lines or
     correct prices after first render; repaint from storage then. */
  document.addEventListener("vaanijyam:cart-changed", render);
  render();
})();
