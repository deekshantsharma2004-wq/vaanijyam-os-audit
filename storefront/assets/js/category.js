/* Vaanijyam — category.html + shop.html listing, filters, search and Quick Buy. */
(function () {
  "use strict";
  var S = window.VaanijyamStore;
  var state = { products: [], categories: [], cat: null, unknownCat: false,
    sizes: {}, prices: {}, sort: "featured", q: "", shown: 48 };
  var PRICE_BANDS = [
    { id: "u1000", label: "Under ₹1,000", test: function (p) { return p < 1000; } },
    { id: "1000-1499", label: "₹1,000 – ₹1,499", test: function (p) { return p >= 1000 && p <= 1499; } },
    { id: "1500-1999", label: "₹1,500 – ₹1,999", test: function (p) { return p >= 1500 && p <= 1999; } },
    { id: "2000p", label: "₹2,000 and above", test: function (p) { return p >= 2000; } }
  ];
  /* Featured order: apparel first, bedsheets after, category-less last. */
  var CAT_PRIORITY = { "dupatta-suits": 1, "co-ord-craze": 2, "dresses": 3,
    "rangeelo-lehariya": 4, "two-piece-charm": 5, "tyohaar-festive-wear": 6,
    "plus-size": 7, "bedsheets": 8 };
  var SIZE_ORDER = ["S (36)", "M (38)", "L (40)", "XL (42)", "2XL (44)", "3XL (46)",
    "4XL (48)", "5XL (50)", "6XL (52)", "7XL (54)",
    "1-2 year", "2-3 years", "3-4 years", "4-5 years", "5-6 years", "6-7 years",
    "7-8 years", "8-9 years", "9-10 years", "10-11 years", "11-12 years", "108*108"];

  function $(s, r) { return (r || document).querySelector(s); }
  function esc(s) { return S ? S.esc(s) : String(s == null ? "" : s); }
  function money(n) { return S ? S.money(n) : "₹" + Number(n).toLocaleString("en-IN"); }
  function slugify(s) { return String(s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
  function displaySize(label) { return label === "108*108" ? "108 × 108 in" : label; }
  function displayCatName(name) {
    return name === "Tyohaar-Festive wear" ? "Tyohaar — Festive Wear" : name; }
  function isKidsSize(l) { return /year/.test(l); }
  function isBedSize(l) { return l === "108*108"; }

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
    var cats = [], catNames = [];
    [p.category, p.categorySlug, p.collection].forEach(function (c) { if (c) { cats.push(slugify(c)); catNames.push(String(c)); } });
    (p.categories || []).forEach(function (c) {
      var n = typeof c === "string" ? c : (c.slug || c.name);
      if (n) { cats.push(slugify(n)); catNames.push(String(n)); } });
    cats = cats.filter(function (c, i) { return cats.indexOf(c) === i; });
    var sizes = (p.sizes || []).map(function (s) { return normSize(s, price); })
      .filter(function (s) { return s && s.label; });
    var inStock = sizes.filter(function (s) { return !s.needsConfirmation && (s.stock === null || s.stock > 0); });
    var prices = inStock.map(function (s) { return s.price; }).filter(function (n) { return n != null && isFinite(n); });
    if (!prices.length && price != null) prices = [price];
    return { id: p.id != null ? String(p.id) : "",
      slug: p.slug || p.id || slugify(p.name), name: p.name || "", price: price,
      priceMin: prices.length ? Math.min.apply(null, prices) : price,
      priceMax: prices.length ? Math.max.apply(null, prices) : price,
      categories: cats, categoryName: p.category || p.collection || "",
      categoryNames: catNames.join(" ").toLowerCase(),
      description: String(p.description || p.desc || ""),
      isNew: !!p.isNewArrival,
      images: images.filter(Boolean), sizes: sizes, inStockSizes: inStock };
  }
  function normCategory(c) {
    if (typeof c === "string") return { slug: slugify(c), name: c, image: "", parent: "", children: [] };
    return { slug: c.slug || c.id || slugify(c.name || c.title), name: c.name || c.title || "",
      image: c.image || c.photo || "", parent: (c.parent || c.parentSlug) ? slugify(c.parent || c.parentSlug) : "",
      children: (c.subcategories || c.children || []).map(normCategory) };
  }
  function flattenCats(list, parent, out) {
    list.forEach(function (c) { if (parent && !c.parent) c.parent = parent; out.push(c);
      flattenCats(c.children || [], c.slug, out); });
    return out;
  }
  function featuredRank(p) {
    var pri = 9;
    p.categories.forEach(function (c) {
      if (CAT_PRIORITY[c] != null) pri = Math.min(pri, CAT_PRIORITY[c]);
    });
    return [p.images.length ? 0 : 1, p.isNew ? 0 : 1, pri];
  }

  /* ---- cart / wishlist via store.js (sanitized, stock-capped) ---- */
  function toast(msg) { var t = $("#toast"); if (!t) return; t.textContent = msg;
    t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove("show"); }, 2800); }
  function addAndToast(p, size) {
    var res = S.addToCart({ slug: p.slug, productId: p.id || p.slug, name: p.name,
      price: size && size.price != null ? size.price : p.price,
      size: size ? size.label : "", qty: 1, image: p.images[0] || "",
      stock: size ? size.stock : null });
    if (res.added <= 0) toast("Only " + res.cap + " available in this size — your bag already has " + res.qty + ".");
    else if (res.capped) toast(p.name + " added. Only " + res.cap + " available in this size.");
    else toast(p.name + (size ? " (" + displaySize(size.label) + ")" : "") + " added to your bag.");
    return res;
  }

  /* ---- Quick Buy ---- */
  var qbRelease = null;
  function quickBuy(p, trigger) {
    var avail = p.inStockSizes;
    if (!p.sizes.length) { addAndToast(p, null); return; }
    if (!avail.length) { toast(p.name + " is out of stock in every size."); return; }
    if (avail.length === 1) { addAndToast(p, avail[0]); return; }
    openSizePicker(p, trigger);
  }
  function openSizePicker(p, trigger) {
    closeSizePicker(true);
    var wrap = document.createElement("div"); wrap.className = "qb-overlay"; wrap.id = "qb-overlay";
    var from = p.priceMax > p.priceMin ? "From " + money(p.priceMin) : money(p.priceMin);
    wrap.innerHTML = '<div class="qb-box" role="dialog" aria-modal="true" aria-label="Choose a size for ' + esc(p.name) + '">' +
      "<h2>" + esc(p.name) + "</h2><p>" + from + " — choose a size</p>" +
      '<div class="qb-sizes">' + p.sizes.map(function (s) {
        var out = s.stock !== null && s.stock <= 0;
        var label = displaySize(s.label) + (s.price != null && s.price !== p.priceMin ? " · " + money(s.price) : "");
        return '<button type="button" class="size-pill" data-size="' + esc(s.label) + '"' + (out ? " disabled" : "") + ">" +
          esc(label) + (out ? " (out of stock)" : "") + "</button>"; }).join("") + "</div>" +
      '<button type="button" class="qb-cancel">Cancel</button></div>';
    document.body.appendChild(wrap);
    if (S) qbRelease = S.trapFocus(wrap.querySelector(".qb-box"), trigger);
    wrap.addEventListener("click", function (e) { if (e.target === wrap || e.target.closest(".qb-cancel")) closeSizePicker(); });
    wrap.querySelectorAll("[data-size]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var s = p.sizes.filter(function (x) { return x.label === btn.dataset.size; })[0];
        closeSizePicker(); addAndToast(p, s);
      });
    });
    var first = wrap.querySelector(".size-pill:not([disabled])"); if (first) first.focus();
  }
  function closeSizePicker(silent) {
    var o = $("#qb-overlay"); if (o) o.remove();
    if (qbRelease) { var r = qbRelease; qbRelease = null; if (!silent) r(); }
  }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSizePicker(); });

  /* ---- search: tokenized, synonyms from real catalogue terms ---- */
  function normalizeText(s) {
    return String(s || "").toLowerCase().replace(/co[\s-]?ord/g, "coord")
      .replace(/leh[ae]riya/g, "lehariya").replace(/[^a-z0-9]+/g, " ").trim();
  }
  /* Category-type words must match name/category (descriptions mention
     other styles and would pollute e.g. "co-ord"); fabric/detail words may
     match the description too. */
  var CATEGORY_TOKENS = { coord: 1, dress: 1, dresses: 1, suit: 1, suits: 1,
    dupatta: 1, bedsheet: 1, bedsheets: 1, lehariya: 1, kurta: 1, bathrobe: 1 };
  function matchesQuery(p, q) {
    var tokens = normalizeText(q).split(" ").filter(Boolean);
    if (!tokens.length) return true;
    var extra = [];
    if (p.sizes.some(function (s) { return isKidsSize(s.label); })) extra.push("kids kid children child years");
    if (p.name.toLowerCase().indexOf("bathrobe") !== -1) extra.push("bathrobe robe");
    if (p.categories.indexOf("bedsheets") !== -1) extra.push("bedsheet bed sheet");
    var primary = " " + normalizeText([p.name, p.categoryNames, p.slug.replace(/-/g, " "),
      p.sizes.map(function (s) { return s.label; }).join(" "), extra.join(" ")].join(" ")) + " ";
    var full = primary + normalizeText(p.description) + " ";
    return tokens.every(function (t) {
      if (t === "kids" || t === "kid" || t === "children") return primary.indexOf(" kids ") !== -1;
      return (CATEGORY_TOKENS[t] ? primary : full).indexOf(t) !== -1;
    });
  }

  /* ---- filtering / sorting ---- */
  function inScope() {
    if (state.unknownCat) return [];
    if (!state.cat) return state.products.slice();
    var slugs = {}; slugs[state.cat.slug] = 1;
    state.categories.forEach(function (c) { if (c.parent === state.cat.slug) slugs[c.slug] = 1; });
    return state.products.filter(function (p) {
      return p.categories.some(function (c) { return slugs[c]; }); });
  }
  function visible() {
    var sizeSel = Object.keys(state.sizes).filter(function (k) { return state.sizes[k]; });
    var priceSel = PRICE_BANDS.filter(function (b) { return state.prices[b.id]; });
    var list = inScope().filter(function (p) {
      if (state.q && !matchesQuery(p, state.q)) return false;
      /* size filter counts in-stock sizes only */
      if (sizeSel.length && !p.inStockSizes.some(function (s) { return sizeSel.indexOf(s.label) !== -1; })) return false;
      /* Price band tests in-stock size prices; when a size is selected it
         tests that size's price (a 7XL buyer is not shown a sub-₹1,000
         style whose 7XL costs more). */
      if (priceSel.length) {
        var pool = sizeSel.length
          ? p.inStockSizes.filter(function (s) { return sizeSel.indexOf(s.label) !== -1; })
          : p.inStockSizes;
        if (!pool.some(function (s) {
          return s.price != null && priceSel.some(function (b) { return b.test(s.price); });
        })) return false;
      }
      return true;
    });
    if (state.sort === "price-asc") list.sort(function (a, b) { return (a.priceMin || 0) - (b.priceMin || 0); });
    else if (state.sort === "price-desc") list.sort(function (a, b) { return (b.priceMax || 0) - (a.priceMax || 0); });
    else if (state.sort === "name") list.sort(function (a, b) { return a.name.localeCompare(b.name); });
    else list.sort(function (a, b) {
      var ra = featuredRank(a), rb = featuredRank(b);
      for (var i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
      return 0; /* stable: data order within a rank */
    });
    return list;
  }

  /* ---- URL state (back/forward restores filters) ----
     Filter/sort/search changes push a history entry so Back un-filters
     instead of leaving the shop. Rapid successive changes (search typing,
     ticking several boxes) coalesce into the entry just pushed, so history
     is not spammed with one entry per keystroke/tick. */
  var lastPushAt = 0, lastPushedUrl = location.pathname + location.search;
  var lastTrackedQuery = "";
  function syncUrl() {
    var params = new URLSearchParams(location.search);
    function set(k, v) { if (v) params.set(k, v); else params.delete(k); }
    set("q", state.q.trim());
    set("size", Object.keys(state.sizes).filter(function (k) { return state.sizes[k]; }).join(","));
    set("price", Object.keys(state.prices).filter(function (k) { return state.prices[k]; }).join(","));
    set("sort", state.sort !== "featured" ? state.sort : "");
    var qs = params.toString();
    var url = location.pathname + (qs ? "?" + qs : "");
    if (url === location.pathname + location.search) return;
    var now = Date.now();
    if (now - lastPushAt < 700 && lastPushedUrl === location.pathname + location.search) {
      history.replaceState(null, "", url);
    } else {
      history.pushState(null, "", url);
    }
    lastPushAt = now; lastPushedUrl = url;
  }
  function readUrlState() {
    var params = new URLSearchParams(location.search);
    state.q = params.get("q") || "";
    state.sizes = {}; (params.get("size") || "").split(",").filter(Boolean)
      .forEach(function (s) { state.sizes[s] = true; });
    state.prices = {}; (params.get("price") || "").split(",").filter(Boolean)
      .forEach(function (s) { state.prices[s] = true; });
    state.sort = params.get("sort") || "featured";
    var si = $("#cat-search"); if (si) si.value = state.q;
    var sort = $("#sort-select"); if (sort) sort.value = state.sort;
    var ps = $("#cat-search-phone"); if (ps) ps.value = state.q;
    var pso = $("#sort-select-phone"); if (pso) pso.value = state.sort;
    return params;
  }

  /* ---- render ---- */
  function sizeRange(p) {
    var labels = p.inStockSizes.map(function (s) { return s.label; });
    if (!labels.length) return "";
    var ordered = SIZE_ORDER.filter(function (l) { return labels.indexOf(l) !== -1; });
    var rest = labels.filter(function (l) { return SIZE_ORDER.indexOf(l) === -1; });
    var all = ordered.concat(rest);
    if (all.length === 1) return "Size " + displaySize(all[0]);
    /* Short apparel range ("Sizes L – 3XL") so it never truncates on phone. */
    var short = function (l) { return displaySize(l).replace(/\s*\(\d+\)$/, ""); };
    return "Sizes " + short(all[0]) + " – " + short(all[all.length - 1]);
  }
  function card(p, idx) {
    var img = p.images[0]
      ? '<img src="' + esc(p.images[0]) + '" alt="' + esc(p.name) + '"' + (idx < 4 ? ' fetchpriority="high"' : ' loading="lazy"') + ' decoding="async">'
      : '<span class="photo-placeholder card-noimg"><b>' + esc(p.name) + '</b><small>Photo coming soon</small></span>';
    var wished = S.inWish(p.slug);
    var heart = '<button type="button" class="wish-btn" data-wish="' + esc(p.slug) + '" aria-pressed="' + wished +
      '" aria-label="' + (wished ? "Remove " : "Save ") + esc(p.name) + (wished ? " from" : " to") + ' wishlist">' +
      '<svg viewBox="0 0 24 24"><path d="M12 20.5C6 16.5 3 13.3 3 9.6 3 7 5 5 7.5 5c1.8 0 3.5 1 4.5 2.6C13 6 14.7 5 16.5 5 19 5 21 7 21 9.6c0 3.7-3 6.9-9 10.9z"/></svg></button>';
    var oos = p.sizes.length && !p.inStockSizes.length;
    var needsConf = oos && p.sizes.some(function (x) { return x.needsConfirmation; });
    var priceHtml = p.priceMin != null
      ? '<p class="card-price">' + (p.priceMax > p.priceMin ? "From " : "") + money(p.priceMin) + "</p>" : "";
    return '<article class="card"><div class="card-photo"><a href="product?slug=' +
      encodeURIComponent(p.slug) + '" aria-label="' + esc(p.name) + '">' + img + "</a>" + heart +
      '<button type="button" class="quick-buy" data-quickbuy="' + esc(p.slug) + '"' +
      (oos ? " disabled" : "") + ">" + (needsConf ? "Ask on WhatsApp" : oos ? "Out of Stock" : "Quick Buy") + "</button></div>" +
      '<div class="card-body"><h3 class="card-name"><a href="product?slug=' +
      encodeURIComponent(p.slug) + '">' + esc(p.name) + "</a></h3>" + priceHtml +
      (needsConf ? '<p class="card-oos">Availability to confirm — message us on WhatsApp</p>' : oos ? '<p class="card-oos">Out of stock</p>'
           : (sizeRange(p) ? '<p class="card-meta card-sizes">' + esc(sizeRange(p)) + "</p>" : "")) +
      "</div></article>";
  }
  function paintFilterToggle() {
    var btn = $("#filters-toggle"); if (!btn) return;
    var n = Object.keys(state.sizes).filter(function (k) { return state.sizes[k]; }).length +
      Object.keys(state.prices).filter(function (k) { return state.prices[k]; }).length;
    btn.textContent = n ? "Filters (" + n + " active)" : "Filters";
  }
  function renderGrid() {
    paintFilterToggle();
    var grid = $("#product-grid");
    if (state.unknownCat) {
      $("#result-count").textContent = "";
      grid.innerHTML = '<div class="empty-note"><p><strong>Category not found.</strong></p>' +
        '<p>That collection does not exist. <a href="shop">Browse all products</a> or ' +
        '<a href="collections">see every collection</a>.</p></div>';
      return;
    }
    var list = visible();
    $("#result-count").textContent = list.length + (list.length === 1 ? " product" : " products");
    var shownList = list.slice(0, state.shown || 48);
    grid.innerHTML = list.length ? shownList.map(function (p, i) { return card(p, i); }).join("") +
      (list.length > shownList.length
        ? '<div class="empty-note" style="grid-column:1/-1"><button type="button" class="link-btn" id="show-more">Show more products (' +
          (list.length - shownList.length) + ' more)</button></div>' : "")
      : '<p class="empty-note">No products match these filters. <button type="button" class="link-btn" id="clear-filters-2">Clear filters</button>' +
        '<br>Looking for something specific? Message us on WhatsApp at ' +
        '<a href="https://wa.me/917426877067">+91-7426877067</a> and we will be happy to help.</p>';
    var c2 = $("#clear-filters-2"); if (c2) c2.addEventListener("click", clearFilters);
    var sm = $("#show-more"); if (sm) sm.addEventListener("click", function () {
      state.shown = (state.shown || 48) + 48; renderGrid(); });
  }
  function renderFilters() {
    var scope = inScope();
    /* Size list scoped to what is actually in stock here. On All Products,
       kids ages and the bedsheet size stay out of the apparel list and are
       grouped under their own headings; on a category page only its own
       sizes appear. */
    var present = {};
    scope.forEach(function (p) { p.inStockSizes.forEach(function (s) { present[s.label] = true; }); });
    var apparel = SIZE_ORDER.filter(function (l) { return present[l] && !isKidsSize(l) && !isBedSize(l); });
    var kids = SIZE_ORDER.filter(function (l) { return present[l] && isKidsSize(l); });
    var bed = SIZE_ORDER.filter(function (l) { return present[l] && isBedSize(l); });
    function group(title, labels) {
      if (!labels.length) return "";
      return (title ? '<p class="filter-note">' + title + "</p>" : "") + labels.map(function (s) {
        return '<label class="filter-opt"><input type="checkbox" data-size-filter="' + esc(s) + '"' +
          (state.sizes[s] ? " checked" : "") + "> " + esc(displaySize(s)) + "</label>";
      }).join("");
    }
    $("#size-filters").innerHTML =
      (apparel.length || kids.length || bed.length)
        ? group(kids.length || bed.length ? "Women" : "", apparel) +
          group("Kids", kids) + group("Bedsheet", bed)
        : '<p class="empty-note">No sizes in stock.</p>';
    $("#price-filters").innerHTML =
      '<p class="filter-note">By size price — a style matches if any in-stock size is in the band.</p>' +
      PRICE_BANDS.filter(function (b) {
        return scope.some(function (p) { return p.inStockSizes.some(function (s) {
          return s.price != null && b.test(s.price); }); });
      }).map(function (b) {
        return '<label class="filter-opt"><input type="checkbox" data-price-filter="' + b.id + '"' +
          (state.prices[b.id] ? " checked" : "") + "> " + b.label + "</label>";
      }).join("");
    document.querySelectorAll("[data-size-filter]").forEach(function (cb) {
      cb.addEventListener("change", function () {
        state.sizes[cb.dataset.sizeFilter] = cb.checked; syncUrl(); renderGrid(); }); });
    document.querySelectorAll("[data-price-filter]").forEach(function (cb) {
      cb.addEventListener("change", function () {
        state.prices[cb.dataset.priceFilter] = cb.checked; syncUrl(); renderGrid(); }); });
  }
  function renderSubcats() {
    var strip = $("#subcat-strip"); if (!strip) return;
    var subs = state.cat
      ? state.categories.filter(function (c) { return c.parent === state.cat.slug; })
      : state.categories.filter(function (c) { return !c.parent; });
    /* Same order as nav/collections: Plus Size before Bedsheets. */
    var order = ["co-ord-craze", "two-piece-charm", "dupatta-suits", "dresses",
      "rangeelo-lehariya", "plus-size", "bedsheets", "tyohaar-festive-wear"];
    subs.sort(function (a, b) {
      var ia = order.indexOf(a.slug), ib = order.indexOf(b.slug);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib); });
    if (!subs.length || state.unknownCat) { strip.hidden = true; return; }
    strip.hidden = false;
    strip.innerHTML = subs.map(function (c) {
      /* Clean product-photo crop (no baked campaign text) + label once. */
      var rep = state.products.filter(function (p) {
        return p.categories.indexOf(c.slug) !== -1 && p.images[0]; })[0];
      var src = rep ? rep.images[0] : c.image;
      var img = src ? '<img src="' + esc(src) + '" alt="" decoding="async">'
        : '<span class="subcat-initial" aria-hidden="true">' + esc(c.name.charAt(0)) + "</span>";
      return '<a class="subcat" href="category?cat=' + encodeURIComponent(c.slug) + '">' +
        '<span class="subcat-circle">' + img + "</span><span>" + esc(displayCatName(c.name)) + "</span></a>";
    }).join("");
  }
  function clearFilters() {
    state.sizes = {}; state.prices = {}; state.q = ""; state.sort = "featured";
    document.querySelectorAll("[data-size-filter],[data-price-filter]").forEach(function (cb) { cb.checked = false; });
    var s = $("#cat-search"); if (s) s.value = "";
    var sort = $("#sort-select"); if (sort) sort.value = "featured";
    syncUrl(); renderGrid();
  }

  function init() {
    if (S) S.paintCartCount();
    var params = readUrlState();
    var catSlug = params.get("cat");
    /* Event delegation: one listener for the whole grid. */
    var grid = $("#product-grid");
    if (grid) grid.addEventListener("click", function (e) {
      var qb = e.target.closest("[data-quickbuy]");
      if (qb && !qb.disabled) {
        var p = state.products.filter(function (x) { return x.slug === qb.dataset.quickbuy; })[0];
        if (p) quickBuy(p, qb);
        return;
      }
      var wb = e.target.closest("[data-wish]");
      if (wb) {
        var wp = state.products.filter(function (x) { return x.slug === wb.dataset.wish; })[0];
        if (!wp) return;
        var now = S.toggleWish({ slug: wp.slug, name: wp.name, price: wp.priceMin, image: wp.images[0] || "" });
        wb.setAttribute("aria-pressed", String(now));
        wb.setAttribute("aria-label", (now ? "Remove " : "Save ") + wp.name + (now ? " from" : " to") + " wishlist");
        toast(now ? wp.name + " saved to your wishlist." : wp.name + " removed from your wishlist.");
      }
    });
    Promise.all([
      fetch("data/products.json").then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }),
      fetch("data/categories.json").then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; })
    ]).then(function (res) {
      var rawP = Array.isArray(res[0]) ? res[0] : (res[0].products || []);
      var rawC = Array.isArray(res[1]) ? res[1] : (res[1].categories || []);
      /* Styles without photography (21 bathrobe/kids styles in the current
         catalogue, none assigned to a collection) are kept out of shop,
         category and search listings so the storefront never shows a
         broken-looking card. Their product pages remain reachable by
         direct link, with an elegant photo-coming-soon panel and no
         add-to-cart/checkout (server rejects them too). */
      var allNorm = rawP.map(normProduct);
      state.products = allNorm.filter(function (p) { return p.images.length; });
      /* Honest catalogue maths wherever the shop total is shown:
         orderable-online + awaiting-photography = catalogue total. */
      var awaiting = allNorm.length - state.products.length;
      var note = $("#catalogue-note");
      if (note && awaiting > 0) {
        note.textContent = state.products.length +
          " products are available to order online. " + awaiting +
          " more styles are awaiting photography and cannot be ordered " +
          "online yet — " + allNorm.length + " styles in our catalogue in total.";
        note.hidden = false;
      }
      state.categories = flattenCats(rawC.map(normCategory), "", []);
      if (catSlug) {
        state.cat = state.categories.filter(function (c) { return c.slug === slugify(catSlug); })[0] || null;
        if (!state.cat) {
          state.unknownCat = true;
          document.title = "Category not found — Vaanijyam, Jaipur";
          $("#page-title").textContent = "Category not found";
          $("#breadcrumb").innerHTML = '<a href="/">Home</a> <span aria-hidden="true">/</span> ' +
            '<span aria-current="page">Not found</span>';
        } else {
          document.title = displayCatName(state.cat.name) + " — Vaanijyam, Jaipur";
          $("#page-title").textContent = displayCatName(state.cat.name);
          $("#breadcrumb").innerHTML = '<a href="/">Home</a> <span aria-hidden="true">/</span> ' +
            '<span aria-current="page">' + esc(state.cat.name) + "</span>";
          var search = $("#cat-search");
          if (search) search.placeholder = "Search in " + state.cat.name;
          var canon = document.querySelector('link[rel="canonical"]');
          if (canon) canon.setAttribute("href",
            "https://vaanijyam.pages.dev/category?cat=" + encodeURIComponent(state.cat.slug));
          var desc = document.querySelector('meta[name="description"]');
          if (desc) desc.setAttribute("content",
            "Shop " + state.cat.name + " at Vaanijyam, Jaipur. Cash on Delivery available; " +
            "7-day exchange and return on eligible items (store credit).");
        }
      }
      renderSubcats(); renderFilters(); renderGrid();
      /* Server catalogue is the charging truth: refresh price/stock from
         the API and re-render; static data stays as fallback. */
      if (window.VaanijyamAPI && window.VaanijyamAPI.getCatalogue) {
        window.VaanijyamAPI.getCatalogue().then(function (server) {
          var byId = {}, bySlug = {};
          (server || []).forEach(function (sp) {
            if (sp.id != null) byId[String(sp.id)] = sp;
            if (sp.slug) bySlug[sp.slug] = sp;
          });
          var changed = false;
          state.products.forEach(function (p) {
            var sp = byId[p.id] || bySlug[p.slug]; if (!sp) return;
            if (sp.price != null && Number(sp.price) > 0 && p.price !== Number(sp.price)) {
              p.price = Number(sp.price); changed = true;
            }
            (sp.sizes || []).forEach(function (ss) {
              var hit = p.sizes.filter(function (x) { return x.label === String(ss.size); })[0];
              if (!hit) return;
              if (ss.price != null && hit.price !== Number(ss.price)) { hit.price = Number(ss.price); changed = true; }
              var nc = !!ss.needsConfirmation;
              if (hit.needsConfirmation !== nc) { hit.needsConfirmation = nc; changed = true; }
              var st = ss.stock != null ? Number(ss.stock) : null;
              if (hit.stock !== st) { hit.stock = st; changed = true; }
            });
            p.inStockSizes = p.sizes.filter(function (x) {
              return !x.needsConfirmation && (x.stock === null || x.stock > 0); });
            var prices = p.inStockSizes.map(function (x) { return x.price; })
              .filter(function (n) { return n != null && isFinite(n); });
            if (!prices.length && p.price != null) prices = [p.price];
            if (prices.length) {
              p.priceMin = Math.min.apply(null, prices);
              p.priceMax = Math.max.apply(null, prices);
            }
          });
          if (changed) { renderFilters(); renderGrid(); }
        }).catch(function () {});
      }
      if (window.VaanijyamAPI) {
        if (state.cat) window.VaanijyamAPI.track("category_view",
          { category: state.cat.slug });
        if (state.q.trim()) {
          lastTrackedQuery = state.q.trim();
          window.VaanijyamAPI.track("search", { query: lastTrackedQuery, results: visible().length,
            category: state.cat ? state.cat.slug : undefined });
        }
      }
    }).catch(function () {
      $("#product-grid").innerHTML = '<p class="empty-note">Products could not be loaded. ' +
        'Please order on WhatsApp: <a href="https://wa.me/917426877067">+91-7426877067</a>.</p>';
      $("#result-count").textContent = "";
    });
    var search = $("#cat-search"), debounce = null;
    if (search) search.addEventListener("input", function () {
      state.q = search.value;
      clearTimeout(debounce);
      debounce = setTimeout(function () {
        syncUrl(); renderGrid();
        var q = state.q.trim();
        if (q && q !== lastTrackedQuery && window.VaanijyamAPI) {
          lastTrackedQuery = q;
          window.VaanijyamAPI.track("search", { query: q, results: visible().length,
            category: state.cat ? state.cat.slug : undefined });
        }
      }, 180);
    });
    var sort = $("#sort-select");
    if (sort) sort.addEventListener("change", function () { state.sort = sort.value; syncUrl(); renderGrid(); });
    var phoneSearch = $("#cat-search-phone"), phoneDebounce = null;
    if (phoneSearch) phoneSearch.addEventListener("input", function () {
      state.q = phoneSearch.value;
      var main = $("#cat-search"); if (main) main.value = state.q;
      clearTimeout(phoneDebounce);
      phoneDebounce = setTimeout(function () { syncUrl(); renderGrid(); }, 180);
    });
    var phoneSort = $("#sort-select-phone");
    if (phoneSort) phoneSort.addEventListener("change", function () {
      state.sort = phoneSort.value;
      var mainSort = $("#sort-select"); if (mainSort) mainSort.value = state.sort;
      syncUrl(); renderGrid();
    });
    var clear = $("#clear-filters"); if (clear) clear.addEventListener("click", clearFilters);
    var ft = $("#filters-toggle"), fp = $("#filters-panel");
    if (ft && fp) ft.addEventListener("click", function () {
      var open = fp.classList.toggle("open");
      ft.setAttribute("aria-expanded", String(open));
    });
    window.addEventListener("popstate", function () {
      lastPushAt = 0; lastPushedUrl = location.pathname + location.search;
      readUrlState(); renderFilters(); renderGrid();
    });
  }
  document.addEventListener("DOMContentLoaded", init);
})();
