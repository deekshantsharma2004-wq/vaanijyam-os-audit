/* Vaanijyam — product.html detail page. */
(function () {
  "use strict";
  var S = window.VaanijyamStore;
  var WHATSAPP = "917426877067";
  var HOST_URL = "https://vaanijyam.pages.dev"; /* +91-7426877067, the verified number */
  var TRUST = "Cash on Delivery · 7-day exchange and return on eligible items " +
    "(store credit) · Delivery details shared on request via WhatsApp or phone.";
  var POLICY = {
    ship: "Cash on Delivery is available. Delivery details for your address are " +
      "shared on request via WhatsApp or phone at +91-7426877067 before you order.",
    returns: "Eligible items may be exchanged or returned within 7 days. " +
      "Refunds are issued as store credit. Cash on Delivery is available.",
    help: "Choose a size, then Add to Cart or Quick Buy. For help with sizing, orders " +
      "or exchanges, message us on WhatsApp at +91-7426877067 or call the same number. " +
      "Visit our Jaipur store: 30-A, Vishvesharia Nagar, Gopalpura Bypass, Jaipur, " +
      "Rajasthan 302018. Store: Mon–Sun, 9:00 AM – 9:00 PM."
  };
  var product = null, selectedSize = null, qty = 1;

  function $(s, r) { return (r || document).querySelector(s); }
  function esc(s) { return S ? S.esc(s) : String(s == null ? "" : s); }
  function money(n) { return S ? S.money(n) : "₹" + Number(n).toLocaleString("en-IN"); }
  function slugify(s) { return String(s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
  function displaySize(label) { return label === "108*108" ? "108 × 108 in" : label; }

  /* Strip unverified claims + the unconfirmed email from published copy.
     Only policy-true lines survive; nothing is invented to replace them. */
  var CLAIM_RE = /razorpay|gift\s*wrapp|100%\s*authentic|order tracking|major cities|free shipping|worldwide|secure online|buy now/i;
  function scrub(text) {
    if (!text) return "";
    return String(text).replace(/ /g, " ")
      .split(/\n+/)
      .map(function (line) { return line.replace(/[^\s|]+@[^\s|]+/g, "").replace(/\|\s*$/, "").trim(); })
      .filter(function (line) { return line && !CLAIM_RE.test(line); })
      .join("\n");
  }
  /* Render plain text with *-bullets as a clean list (brass — markers). */
  function richText(text) {
    text = scrub(text);
    if (!text) return "";
    var lines = text.split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean);
    if (lines.length && /^product details:?$/i.test(lines[0])) lines.shift();
    var html = "", inList = false;
    lines.forEach(function (line) {
      var bullet = line.match(/^\*\s+(.*)$/) || line.match(/^[-•]\s+(.*)$/);
      if (bullet) {
        if (!inList) { html += '<ul class="desc-list">'; inList = true; }
        html += "<li>" + esc(bullet[1]) + "</li>";
      } else {
        if (inList) { html += "</ul>"; inList = false; }
        html += "<p>" + esc(line) + "</p>";
      }
    });
    if (inList) html += "</ul>";
    return html;
  }

  function normSize(s, basePrice) {
    if (typeof s === "string") return { label: s, price: basePrice, stock: null };
    if (Array.isArray(s)) return { label: String(s[0]), price: s[1] != null ? Number(s[1]) : basePrice,
      stock: s[2] != null ? Number(s[2]) : null };
    if (s && typeof s === "object") return {
      label: String(s.label || s.size || s.name || ""),
      price: s.price != null ? Number(s.price) : basePrice,
      stock: s.stock != null ? Number(s.stock) : (s.inStock === false ? 0 : null),
      needsConfirmation: !!s.needsConfirmation || (s.stock != null && Number(s.stock) > 1000) };
    return null;
  }
  function normProduct(p) {
    var price = p.price != null ? Number(p.price) : (p.price_inr != null ? Number(p.price_inr) : null);
    var images = p.images || p.gallery || (p.photo ? [p.photo] : (p.image ? [p.image] : []));
    if (typeof images === "string") images = [images];
    var sections = {};
    (p.infoSections || []).forEach(function (s) {
      if (s && s.label && s.contentText) sections[String(s.label).toUpperCase()] = scrub(s.contentText);
    });
    var sizes = (p.sizes || []).map(function (s) { return normSize(s, price); })
      .filter(function (s) { return s && s.label; });
    var inStock = sizes.filter(function (s) { return !s.needsConfirmation && (s.stock === null || s.stock > 0); });
    var prices = inStock.map(function (s) { return s.price; }).filter(function (n) { return n != null && isFinite(n); });
    if (!prices.length && price != null) prices = [price];
    return { id: p.id != null ? String(p.id) : "",
      slug: p.slug || p.id || slugify(p.name), name: p.name || "", price: price,
      priceMin: prices.length ? Math.min.apply(null, prices) : price,
      priceMax: prices.length ? Math.max.apply(null, prices) : price,
      categorySlug: slugify(p.categorySlug || p.category || p.collection || ""),
      categoryName: p.category || p.collection || "",
      images: images.filter(Boolean), sizes: sizes, inStockSizes: inStock,
      description: p.description || p.desc || "",
      detail: p.detail || p.details || sections.DETAIL || "",
      care: p.care || sections.CARE || "", fabric: p.fabric || null,
      totalStock: p.totalStock != null ? Number(p.totalStock) : null };
  }

  function toast(msg) { var t = $("#toast"); if (!t) return; t.textContent = msg;
    t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove("show"); }, 2800); }
  function currentPrice() {
    return selectedSize && selectedSize.price != null ? selectedSize.price : product.priceMin; }
  function priceLabel() {
    if (selectedSize) return money(currentPrice());
    return (product.priceMax > product.priceMin ? "From " : "") + money(product.priceMin);
  }
  function paintPrice() {
    $("#product-price").textContent = product.priceMin != null ? priceLabel() : "";
    var sb = $("#sticky-buy-price"); if (sb) sb.textContent = priceLabel();
  }
  function requireSize() {
    if (product.sizes.length && !selectedSize) {
      toast("Please choose a size first.");
      var el = $("#size-options"); if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      return false;
    }
    return true;
  }
  function maxQty() {
    var stock = selectedSize ? selectedSize.stock
      : (product && !product.sizes.length ? product.totalStock : null);
    return S ? S.capFor(stock) : 10;
  }
  function noPhoto() { return !!(product && !product.images.length); }
  function paintQty() {
    qty = Math.max(1, Math.min(qty, maxQty()));
    var out = $("#qty-value"); if (out) out.textContent = qty;
    var dec = $("#qty-dec"), inc = $("#qty-inc");
    var soldOut = noPhoto() || (product && product.sizes.length && !product.inStockSizes.length);
    if (dec) dec.disabled = soldOut || qty <= 1;
    if (inc) inc.disabled = soldOut || qty >= maxQty();
  }
  function updateWhatsApp() {
    var soldOut = noPhoto() || (product.sizes.length && !product.inStockSizes.length);
    var msg = noPhoto()
      ? "Hello Vaanijyam, I have a question about " + product.name +
        " (photography coming soon — not available to order online yet)."
      : soldOut
      ? "Hello Vaanijyam, I have a question about " + product.name + " (currently out of stock)."
      : "Hello Vaanijyam, I would like to order " + product.name +
        (currentPrice() != null ? " (" + money(currentPrice()) + ")" : "") +
        (selectedSize ? ", size " + selectedSize.label : "") +
        (qty > 1 ? ", quantity " + qty : "") + ".";
    var a = $("#whatsapp-order");
    a.href = "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(msg);
    a.textContent = soldOut ? "Ask on WhatsApp" : "Order on WhatsApp";
  }
  function addToCart() {
    if (noPhoto()) { toast("Photography coming soon — " + product.name +
      " is not available to order online yet."); return false; }
    var res = S.addToCart({ slug: product.slug, productId: product.id || product.slug,
      name: product.name, price: currentPrice(),
      size: selectedSize ? selectedSize.label : "", qty: qty,
      image: product.images[0] || "", stock: selectedSize ? selectedSize.stock : null });
    if (res.added <= 0) {
      toast("Only " + res.cap + " available in this size — your bag already has " + res.qty + ".");
      return false;
    }
    toast(product.name + (selectedSize ? " (" + displaySize(selectedSize.label) + ")" : "") +
      (res.added > 1 ? " × " + res.added : "") + " added to your bag." +
      (res.capped ? " Only " + res.cap + " available in this size." : ""));
    return true;
  }
  function setMeta(p) {
    document.title = p.name + (p.priceMin != null ? " — " + money(p.priceMin) : "") + " — Vaanijyam, Jaipur";
    var descText = scrub(p.description).replace(/\*\s*/g, "").replace(/\s+/g, " ").trim();
    var desc = (p.name + " at Vaanijyam, Jaipur" +
      (p.priceMin != null ? " — " + (p.priceMax > p.priceMin ? "from " : "") + money(p.priceMin) : "") +
      ". " + (descText ? descText.slice(0, 110) : "Cash on Delivery available.")).slice(0, 180);
    function set(sel, attr, val) { var el = document.querySelector(sel); if (el && val) el.setAttribute(attr, val); }
    set('meta[name="description"]', "content", desc);
    set('meta[property="og:title"]', "content", document.title);
    set('meta[property="og:description"]', "content", desc);
    set('meta[name="twitter:title"]', "content", document.title);
    set('meta[name="twitter:description"]', "content", desc);
    if (p.images[0]) {
      var abs = new URL(p.images[0], location.href).href;
      set('meta[property="og:image"]', "content", abs);
      set('meta[name="twitter:image"]', "content", abs);
    }
    var canon = document.querySelector('link[rel="canonical"]');
    if (canon) canon.setAttribute("href",
      "https://vaanijyam.pages.dev/product?slug=" + encodeURIComponent(p.slug));
    try {
      var ld = document.getElementById("product-jsonld") || document.createElement("script");
      ld.id = "product-jsonld"; ld.type = "application/ld+json";
      ld.textContent = JSON.stringify({
        "@context": "https://schema.org", "@type": "Product", name: p.name,
        image: p.images[0] ? new URL(p.images[0], location.href).href : undefined,
        offers: { "@type": "Offer", priceCurrency: "INR", price: p.priceMin,
          availability: (p.images.length && p.inStockSizes.length) ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
          url: HOST_URL + "/product?slug=" + encodeURIComponent(p.slug) }
      });
      if (!ld.parentNode) document.head.appendChild(ld);
    } catch (e) {}
    set('meta[property="og:url"]', "content",
      "https://vaanijyam.pages.dev/product?slug=" + encodeURIComponent(p.slug));
  }

  function render(p, categories) {
    product = p;
    setMeta(p);
    var cat = categories.filter(function (c) { return slugify(c.slug || c.id || c.name) === p.categorySlug; })[0];
    var catName = (cat && (cat.name || cat.title)) || p.categoryName || "";
    $("#breadcrumb").innerHTML = '<a href="/">Home</a>' +
      (catName && p.categorySlug ? ' <span aria-hidden="true">/</span> <a href="category?cat=' +
        encodeURIComponent(p.categorySlug) + '">' + esc(catName) + "</a>" : "") +
      ' <span aria-hidden="true">/</span> <span aria-current="page">' + esc(p.name) + "</span>";

    var main = $("#gallery-main"), thumbs = $("#gallery-thumbs");
    if (p.images.length) {
      main.innerHTML = '<img id="gallery-img" src="' + esc(p.images[0]) + '" alt="' +
        esc(p.name + (catName ? " — " + catName : "") + ", photo 1") + '" fetchpriority="high">';
      thumbs.innerHTML = p.images.map(function (src, i) {
        return '<button type="button" class="thumb' + (i === 0 ? " active" : "") + '" data-src="' + esc(src) +
          '" data-i="' + i + '" aria-label="View photo ' + (i + 1) + " of " + esc(p.name) + '">' +
          '<img src="' + esc(src) + '" alt="" decoding="async"></button>';
      }).join("");
      thumbs.hidden = p.images.length < 2;
      thumbs.querySelectorAll(".thumb").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var img = $("#gallery-img");
          img.src = btn.dataset.src;
          img.alt = p.name + (catName ? " — " + catName : "") + ", photo " + (Number(btn.dataset.i) + 1);
          thumbs.querySelectorAll(".thumb").forEach(function (b) { b.classList.toggle("active", b === btn); });
        });
      });
    } else {
      main.innerHTML = '<span class="photo-placeholder"><b>' + esc(p.name) + '</b><small>Photography coming soon — message us on WhatsApp at +91-7426877067 for details of this style.</small></span>';
      thumbs.hidden = true;
    }

    $("#product-name").textContent = p.name;
    var photoNote = $("#photo-note");
    if (photoNote) {
      photoNote.hidden = !!p.images.length;
      if (!p.images.length) photoNote.textContent = "Photography coming soon — " +
        "this style is not available to order online yet. Message us on WhatsApp " +
        "at +91-7426877067 for details of this style.";
    }
    paintPrice();
    var sbName = $("#sticky-buy-name"); if (sbName) sbName.textContent = p.name;
    var trust = $("#trust-line");
    if (trust) { trust.textContent = TRUST; trust.hidden = !p.images.length; }
    var pinForm = $("#pincode-form"); if (pinForm) pinForm.hidden = !p.images.length;
    /* Description sits below the buy block, formatted as a clean list. */
    var descHtml = richText(p.description);
    var descEl = $("#product-desc");
    descEl.innerHTML = descHtml ? "<h2>Product Details</h2>" + descHtml : "";
    descEl.hidden = !descHtml;

    var sizeWrap = $("#size-block"), sizeOpts = $("#size-options");
    if (p.sizes.length) {
      sizeOpts.innerHTML = p.sizes.map(function (s) {
        var out = !p.images.length || s.needsConfirmation || (s.stock !== null && s.stock <= 0);
        var label = displaySize(s.label) +
          (s.price != null && s.price !== p.priceMin ? " · " + money(s.price) : "");
        return '<button type="button" class="size-pill" data-size="' + esc(s.label) + '"' +
          (out ? " disabled" : "") + ' aria-pressed="false">' + esc(label) +
          (!p.images.length ? "" : s.needsConfirmation ? " (confirm on WhatsApp)" : out ? " (out of stock)" : "") + "</button>";
      }).join("");
      sizeOpts.querySelectorAll(".size-pill:not([disabled])").forEach(function (btn) {
        btn.addEventListener("click", function () {
          selectedSize = p.sizes.filter(function (s) { return s.label === btn.dataset.size; })[0];
          sizeOpts.querySelectorAll(".size-pill").forEach(function (b) {
            b.classList.toggle("selected", b === btn);
            b.setAttribute("aria-pressed", b === btn ? "true" : "false"); });
          paintPrice(); paintQty(); updateWhatsApp();
        });
      });
      if (p.inStockSizes.length === 1) {
        var only = sizeOpts.querySelector('[data-size="' + CSS.escape(p.inStockSizes[0].label) + '"]');
        if (only) only.click();
      }
      if (!p.images.length) {
        $("#add-to-cart").disabled = true;
        $("#add-to-cart").textContent = "Photography Coming Soon";
        $("#quick-buy").disabled = true;
        $("#quick-buy").textContent = "Not Orderable Online Yet";
        var sbPhoto = $("#sticky-buy-btn");
        if (sbPhoto) { sbPhoto.disabled = true; sbPhoto.textContent = "Coming Soon"; }
      } else if (!p.inStockSizes.length) {
        var needsConf = p.sizes.some(function (x) { return x.needsConfirmation; });
        var label = needsConf ? "Confirm on WhatsApp" : "Out of Stock";
        $("#add-to-cart").disabled = true;
        $("#add-to-cart").textContent = label;
        $("#quick-buy").disabled = true;
        $("#quick-buy").textContent = label;
        var sb = $("#sticky-buy-btn"); if (sb) { sb.disabled = true; sb.textContent = label; }
        toast(needsConf
          ? p.name + " availability needs confirmation — please message us on WhatsApp at +91-7426877067."
          : p.name + " is out of stock in every size.");
      }
    } else {
      sizeWrap.hidden = true;
      if (!p.images.length) {
        $("#add-to-cart").disabled = true;
        $("#add-to-cart").textContent = "Photography Coming Soon";
        $("#quick-buy").disabled = true;
        $("#quick-buy").textContent = "Not Orderable Online Yet";
        var sbNoSize = $("#sticky-buy-btn");
        if (sbNoSize) { sbNoSize.disabled = true; sbNoSize.textContent = "Coming Soon"; }
      }
    }

    /* Four tabs, policy-true copy only. */
    var detailHtml = (p.fabric ? '<p class="detail-row"><b>Fabric:</b> ' + esc(p.fabric) + "</p>" : "") +
      (richText(p.detail) || descHtml);
    setTab("detail", detailHtml);
    setTab("care", richText(p.care));
    setTab("ship", richText(POLICY.ship + "\n" + POLICY.returns));
    setTab("help", richText(POLICY.help));
    updateWhatsApp();

    var wishBtn = $("#wish-btn");
    if (wishBtn) {
      var syncWish = function () {
        var has = S.inWish(p.slug);
        wishBtn.textContent = has ? "Saved to Wishlist" : "Save to Wishlist";
        wishBtn.setAttribute("aria-pressed", String(has));
        return has;
      };
      syncWish();
      wishBtn.onclick = function () {
        S.toggleWish({ slug: p.slug, name: p.name, price: p.priceMin, image: p.images[0] || "" });
        toast(syncWish() ? p.name + " saved to your wishlist." : p.name + " removed from your wishlist.");
      };
    }
    paintQty();
    $("#product-loading").hidden = true;
    $("#product-main").hidden = false;
    var bar = $("#sticky-buy"); if (bar) bar.hidden = false;
  }
  function setTab(id, html) {
    var panel = $("#tab-" + id), btn = document.querySelector('[data-tab="' + id + '"]');
    if (!html) { if (panel) panel.remove(); if (btn) btn.remove(); return; }
    if (panel) panel.innerHTML = html;
  }
  function initTabs() {
    var btns = Array.prototype.slice.call(document.querySelectorAll("[data-tab]"));
    function activate(btn, focus) {
      btns.forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
        var panel = $("#tab-" + b.dataset.tab); if (panel) panel.hidden = !on;
      });
      if (focus) btn.focus();
    }
    btns.forEach(function (btn, i) {
      btn.addEventListener("click", function () { activate(btn, false); });
      btn.addEventListener("keydown", function (e) {
        var next = null;
        if (e.key === "ArrowRight") next = btns[(i + 1) % btns.length];
        else if (e.key === "ArrowLeft") next = btns[(i - 1 + btns.length) % btns.length];
        else if (e.key === "Home") next = btns[0];
        else if (e.key === "End") next = btns[btns.length - 1];
        if (next) { e.preventDefault(); activate(next, true); }
      });
    });
    if (btns.length) activate(btns[0], false);
  }

  function init() {
    if (S) S.paintCartCount();
    var slug = new URLSearchParams(location.search).get("slug");
    Promise.all([
      fetch("data/products.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }),
      fetch("data/categories.json").then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; })
    ]).then(function (res) {
      var rawP = Array.isArray(res[0]) ? res[0] : (res[0].products || []);
      var rawC = Array.isArray(res[1]) ? res[1] : (res[1].categories || []);
      var p = rawP.map(normProduct).filter(function (x) { return x.slug === slug; })[0];
      if (!p) {
        document.title = "Product not found — Vaanijyam, Jaipur";
        $("#product-loading").innerHTML = "This product could not be found. " +
          '<a href="shop">Browse all products</a> or order on WhatsApp: ' +
          '<a href="https://wa.me/917426877067">+91-7426877067</a>.';
        return;
      }
      var finish = function () { render(p, rawC); initTabs();
        if (window.VaanijyamAPI) window.VaanijyamAPI.track("product_view",
          { productId: p.id || p.slug, category: p.categorySlug || undefined }); };
      if (window.VaanijyamAPI && window.VaanijyamAPI.getCatalogue) {
        window.VaanijyamAPI.getCatalogue().then(function (server) {
          var sp = (server || []).filter(function (x) {
            return String(x.id) === p.id || x.slug === p.slug; })[0];
          if (sp) {
            if (sp.price != null && Number(sp.price) > 0) p.price = Number(sp.price);
            (sp.sizes || []).forEach(function (ss) {
              var hit = p.sizes.filter(function (x) { return x.label === String(ss.size); })[0];
              if (!hit) return;
              if (ss.price != null) hit.price = Number(ss.price);
              hit.needsConfirmation = !!ss.needsConfirmation;
              hit.stock = ss.stock != null ? Number(ss.stock) : null;
            });
            p.inStockSizes = p.sizes.filter(function (x) {
              return !x.needsConfirmation && (x.stock === null || x.stock > 0); });
            var prices = p.inStockSizes.map(function (x) { return x.price; })
              .filter(function (n) { return n != null && isFinite(n); });
            if (!prices.length && p.price != null) prices = [p.price];
            if (prices.length) { p.priceMin = Math.min.apply(null, prices);
              p.priceMax = Math.max.apply(null, prices); }
          }
          finish();
        }).catch(finish);
      } else finish();
      if (false) { render(p, rawC); initTabs(); }
    }).catch(function () {
      $("#product-loading").innerHTML = "This product could not be loaded. " +
        'Please order on WhatsApp: <a href="https://wa.me/917426877067">+91-7426877067</a>.';
    });

    var qDec = $("#qty-dec"), qInc = $("#qty-inc");
    if (qDec) qDec.addEventListener("click", function () { qty--; paintQty(); updateWhatsApp(); });
    if (qInc) qInc.addEventListener("click", function () { qty++; paintQty(); updateWhatsApp(); });
    $("#add-to-cart").addEventListener("click", function () {
      if (!product || !requireSize()) return;
      addToCart();
    });
    $("#quick-buy").addEventListener("click", function () {
      if (!product || !requireSize()) return;
      if (addToCart()) location.href = "cart";
    });
    var sb = $("#sticky-buy-btn");
    if (sb) sb.addEventListener("click", function () {
      if (!product || !requireSize()) return;
      addToCart();
    });
    $("#pincode-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var pin = $("#pincode-input").value.trim(), out = $("#pincode-result");
      if (!S.validPin(pin)) { out.textContent = "Please enter a valid 6-digit PIN code."; return; }
      out.textContent = "PIN " + pin + " noted. Delivery details for this PIN code are " +
        "shared on request via WhatsApp or phone at +91-7426877067. Cash on Delivery is available.";
    });
  }
  document.addEventListener("DOMContentLoaded", init);
})();
