/*
 * Vaanijyam Admin OS — pure logic core (no dependencies).
 * Works in browser (window.AdminCore) and Node (module.exports).
 *
 * Model rules (V3):
 *  - One canonical truth: stock is NEVER an editable number. Every stock
 *    change is a ledger entry; balances are derived by replaying the ledger.
 *  - Orders/returns move only through state-machine transitions.
 *  - Invalid or duplicate transitions fail with {ok:false,error} and have
 *    NO side effects (idempotency): validation always precedes mutation.
 *  - Every count/metric is computed from records; nothing is hard-coded.
 *  - Money is integer rupees. Incomplete costs are reported as missing,
 *    never invented.
 *  - All stored text is untrusted: escape on render (admin.js esc()).
 *  - Demo date is FIXED at state.today (2026-12-08) for deterministic seed
 *    reconciliation; the UI labels it wherever windows/overdue are shown.
 *    It does not advance with the real clock.
 */
(function (global) {
  'use strict';

  var TODAY = '2026-12-08';

  /* ---------------- helpers ---------------- */

  function fail(error) { return { ok: false, error: error }; }
  function isPosInt(n) { return Number.isInteger(n) && n > 0; }
  function money(n) { return Math.round(Number(n)); }
  function str(v) { return v == null ? '' : String(v); }

  function dayNum(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(dateStr).slice(0, 10));
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var t = Date.UTC(y, mo - 1, d);
    var dt = new Date(t);
    // Component round-trip rejects rollovers such as 2026-02-30.
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return Math.round(t / 86400000);
  }
  function dateFromDayNum(n) {
    var dt = new Date(n * 86400000);
    function pad(x) { return (x < 10 ? '0' : '') + x; }
    return dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1) + '-' + pad(dt.getUTCDate());
  }
  function addDays(dateStr, days) {
    var n = dayNum(dateStr);
    return n === null ? null : dateFromDayNum(n + days);
  }
  var MAX_QTY_PER_LINE = 100, MAX_PRICE = 1000000, MAX_EXPENSE = 10000000;
  function capText(v, max) { return str(v).trim().slice(0, max); }
  // Whole days from a to b (b - a); null if either date is unparseable.
  function daysBetween(a, b) {
    var da = dayNum(a), db = dayNum(b);
    return (da === null || db === null) ? null : db - da;
  }

  /* ISO timestamps are additive: legacy records keep date-only fields.
     A real clock value is accepted from opts.nowIso / state.nowIso only;
     core never invents a time of day from a date. */
  function validIsoTimestamp(v) {
    if (typeof v !== 'string') return null;
    var m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(v.trim());
    if (!m || dayNum(m[1]) === null || +m[2] > 23 || +m[3] > 59 || (m[4] && +m[4] > 59)) return null;
    var t = Date.parse(v.trim());
    return isFinite(t) ? new Date(t).toISOString() : null;
  }
  function nowIsoOf(state, opts) {
    return validIsoTimestamp(opts && (opts.nowIso || opts.now)) ||
      validIsoTimestamp(state && state.nowIso) || null;
  }
  function stampCreated(state, record, opts) {
    record.createdAtIso = nowIsoOf(state, opts);
    record.statusChangedAt = state.today;
    record.statusChangedAtIso = record.createdAtIso;
    record.timestampPrecision = record.createdAtIso ? 'datetime' : 'date';
    return record;
  }
  function touchStatus(state, record, opts) {
    if (!record) return record;
    record.statusChangedAt = state.today;
    var iso = nowIsoOf(state, opts);
    if (iso) { record.statusChangedAtIso = iso; record.timestampPrecision = 'datetime'; }
    return record;
  }
  // Assignee must be an active staff member (by id or exact name);
  // null/'' means unassigned. Free-text ghosts are rejected.
  function resolveAssignee(state, assignee) {
    if (assignee == null || capText(assignee, 80) === '') return { ok: true, name: null, id: null };
    var want = capText(assignee, 80);
    var member = (state.staff || []).filter(function (m) {
      return m.status === 'active' && (m.id === want || m.name === want);
    })[0];
    if (!member) return fail('Assignee is not an active staff member: ' + want);
    return { ok: true, name: member.name, id: member.id };
  }
  function applyAssignment(state, record, resolved, opts) {
    record.assignedTo = resolved.name;
    record.assignee = resolved.name; // admin.js task list reads t.assignee
    record.assignedToId = resolved.id;
    record.assignedAt = resolved.name ? state.today : null;
    record.assignedAtIso = resolved.name ? nowIsoOf(state, opts) : null;
    return record;
  }

  function audit(state, action, ref, detail) {
    state.audit.push({
      at: state.today,
      atIso: nowIsoOf(state, null),
      actor: state.currentActor || 'Admin',
      action: action,
      ref: ref == null ? '' : String(ref),
      detail: detail || ''
    });
  }

  function findProduct(state, productId) {
    for (var i = 0; i < state.products.length; i++) {
      if (state.products[i].id === productId) return state.products[i];
    }
    return null;
  }
  function findSize(product, size) {
    if (!product) return null;
    for (var i = 0; i < product.sizes.length; i++) {
      if (String(product.sizes[i].size) === String(size)) return product.sizes[i];
    }
    return null;
  }
  function findById(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function addLedger(state, type, productId, size, qty, ref, note) {
    var entry = {
      id: 'LED-' + (++state.seq.ledger),
      at: state.today,
      type: type,
      productId: productId,
      size: size,
      qty: qty,
      ref: ref == null ? '' : String(ref),
      note: note || ''
    };
    state.ledger.push(entry);
    return entry;
  }

  function addPayment(state, order, method, status, amount) {
    var payment = {
      id: 'PAY-' + (++state.seq.payment),
      orderId: order.id,
      customerId: order.customerId,
      amount: amount == null ? order.total : amount,
      method: method,           // 'Prepaid' | 'COD' | 'Refund'
      status: status,           // 'paid' | 'collected' | 'failed' | 'refund_pending'
      at: state.today
    };
    if (order.demo) payment.demo = true;
    state.payments.push(payment);
    return payment;
  }

  // Aggregate order items by product+size so stock checks/ledger entries
  // are correct even if the same size appears twice.
  function aggregateItems(items) {
    var map = {}, out = [];
    items.forEach(function (it) {
      var key = it.productId + '|' + String(it.size);
      if (!map[key]) {
        map[key] = { productId: it.productId, name: it.name, size: it.size, qty: 0, unitPrice: it.unitPrice };
        out.push(map[key]);
      }
      map[key].qty += it.qty;
    });
    return out;
  }

  function itemsTotal(items) {
    return items.reduce(function (sum, it) { return sum + it.qty * it.unitPrice; }, 0);
  }

  /* ---------------- stock balances (derived from ledger) ---------------- */

  // Ledger semantics:
  //   receiving(+onHand)            reservation(+reserved)
  //   release(-reserved)            sale(-onHand,-reserved)
  //   return_restock(+onHand)       damage(-onHand)
  //   quarantine(-onHand,+quarantine)   [moving on-hand stock aside]
  //   return_quarantine(+quarantine)    [returned item was already sold:
  //                                      onHand/available unchanged]
  //   release_quarantine(-quarantine,+onHand)
  //   adjustment_in(+onHand)        adjustment_out(-onHand)
  // available = onHand - reserved (never driven negative by our mutators).
  function balances(state, productId, size) {
    var onHand = 0, reserved = 0, quarantine = 0;
    for (var i = 0; i < state.ledger.length; i++) {
      var e = state.ledger[i];
      if (e.productId !== productId || String(e.size) !== String(size)) continue;
      switch (e.type) {
        case 'receiving':
        case 'return_restock':
        case 'adjustment_in':
          onHand += e.qty; break;
        case 'reservation':
          reserved += e.qty; break;
        case 'release':
          reserved -= e.qty; break;
        case 'sale':
          onHand -= e.qty; reserved -= e.qty; break;
        case 'damage':
        case 'adjustment_out':
          onHand -= e.qty; break;
        case 'quarantine':
          onHand -= e.qty; quarantine += e.qty; break;
        case 'return_quarantine':
          quarantine += e.qty; break;
        case 'release_quarantine':
          quarantine -= e.qty; onHand += e.qty; break;
      }
    }
    return {
      onHand: onHand,
      reserved: reserved,
      quarantine: quarantine,
      available: onHand - reserved
    };
  }

  function productStock(state, productId) {
    var totals = { onHand: 0, reserved: 0, quarantine: 0, available: 0 };
    var product = findProduct(state, productId);
    if (!product) return totals;
    product.sizes.forEach(function (s) {
      var b = balances(state, productId, s.size);
      totals.onHand += b.onHand;
      totals.reserved += b.reserved;
      totals.quarantine += b.quarantine;
      totals.available += b.available;
    });
    return totals;
  }

  // One-pass replay of the ledger into a map (for counts/charts).
  function ledgerBalances(state) {
    var map = {};
    state.ledger.forEach(function (e) {
      var key = e.productId + '|' + String(e.size);
      var b = map[key] || (map[key] = { onHand: 0, reserved: 0, quarantine: 0, available: 0 });
      switch (e.type) {
        case 'receiving': case 'return_restock': case 'adjustment_in': b.onHand += e.qty; break;
        case 'reservation': b.reserved += e.qty; break;
        case 'release': b.reserved -= e.qty; break;
        case 'sale': b.onHand -= e.qty; b.reserved -= e.qty; break;
        case 'damage': case 'adjustment_out': b.onHand -= e.qty; break;
        case 'quarantine': b.onHand -= e.qty; b.quarantine += e.qty; break;
        case 'return_quarantine': b.quarantine += e.qty; break;
        case 'release_quarantine': b.quarantine -= e.qty; b.onHand += e.qty; break;
      }
    });
    Object.keys(map).forEach(function (k) { map[k].available = map[k].onHand - map[k].reserved; });
    return map;
  }
  function availFrom(map, productId, size) {
    var b = map[productId + '|' + String(size)];
    return b ? b.available : 0;
  }
  // Defence in depth: persisted order items are re-validated before any
  // ledger/money write, so a tampered negative qty can never create stock.
  function validOrderItems(order) {
    if (!order || !Array.isArray(order.items) || !order.items.length) return 'Order has no valid items.';
    for (var i = 0; i < order.items.length; i++) {
      var it = order.items[i] || {};
      if (!isPosInt(it.qty) || it.qty > MAX_QTY_PER_LINE) return 'Order item quantity is invalid for ' + order.id + '.';
      if (!isFinite(it.unitPrice) || it.unitPrice <= 0) return 'Order item price is invalid for ' + order.id + '.';
    }
    return null;
  }

  /* ---------------- orders ---------------- */

  function restoreCreditForOrder(state, order, maxRestore) {
    var restored = 0;
    var cap = maxRestore == null ? Infinity : Math.max(0, maxRestore);
    (state.credits || []).forEach(function (credit) {
      if (!Array.isArray(credit.redemptions)) return;
      credit.redemptions.forEach(function (r) {
        if (r.orderId !== order.id || r.restored || restored >= cap) return;
        var already = r.restoredAmount || 0;
        var give = Math.min(r.amount - already, cap - restored);
        if (give <= 0) return;
        r.restoredAmount = already + give;
        if (r.restoredAmount >= r.amount) r.restored = true;
        r.restoredAt = state.today;
        credit.balance = (credit.balance != null ? credit.balance : credit.amount) + give;
        credit.redeemedAmount = Math.max(0, (credit.redeemedAmount || 0) - give);
        credit.status = credit.balance >= credit.amount ? 'issued' : 'partially_redeemed';
        restored += give;
      });
    });
    if (restored > 0) {
      order.creditRestored = (order.creditRestored || 0) + restored;
      // Restored credit is no longer applied to this (cancelled) order.
      order.creditApplied = Math.max(0, (order.creditApplied || 0) - restored);
      order.timeline.push({ at: state.today, event: 'Store credit restored: Rs ' + restored });
      audit(state, 'credit_restored', order.id, 'Rs ' + restored + ' store credit restored');
    }
    return restored;
  }
  function createOrder(state, input) {
    input = input || {};
    var customer = findById(state.customers, input.customerId);
    if (!customer) return fail('Customer not found: ' + str(input.customerId));
    if (!Array.isArray(input.items) || input.items.length === 0) {
      return fail('Order needs at least one item.');
    }
    if (input.paymentMethod !== 'COD' && input.paymentMethod !== 'Prepaid') {
      return fail("paymentMethod must be 'COD' or 'Prepaid'.");
    }
    var assignee = resolveAssignee(state, input.assignedTo != null ? input.assignedTo : input.assignee);
    if (!assignee.ok) return assignee;

    // Validate everything before mutating anything.
    var items = [];
    for (var i = 0; i < input.items.length; i++) {
      var raw = input.items[i] || {};
      var product = findProduct(state, raw.productId);
      if (!product) return fail('Product not found: ' + str(raw.productId));
      if (product.visible === false) {
        return fail('Product is hidden and cannot be ordered: ' + product.name + '.');
      }
      var size = findSize(product, raw.size);
      if (!size) return fail('Size not found for ' + product.name + ': ' + str(raw.size));
      if (!isPosInt(raw.qty)) return fail('Quantity must be a positive whole number.');
      if (raw.qty > MAX_QTY_PER_LINE) return fail('Quantity per item is capped at ' + MAX_QTY_PER_LINE + '.');
      items.push({
        productId: product.id,
        name: product.name,
        size: size.size,
        qty: raw.qty,
        unitPrice: money(size.price == null ? product.price : size.price)
      });
    }
    items = aggregateItems(items);
    // Stock validation BEFORE any money state: qty is stock-capped at
    // creation for every payment method, so no order (prepaid above all)
    // can be recorded against stock that does not exist.
    for (var j = 0; j < items.length; j++) {
      if (items[j].qty > MAX_QTY_PER_LINE) return fail('Quantity per item is capped at ' + MAX_QTY_PER_LINE + '.');
      var avail = balances(state, items[j].productId, items[j].size).available;
      if (avail > 1000) {
        return fail(items[j].name + ' stock needs confirmation before ordering. Please message us on WhatsApp for help with this item.');
      }
      if (items[j].qty > avail) {
        return fail('Insufficient stock for ' + items[j].name + ' size ' + items[j].size +
          ': available ' + avail + ', requested ' + items[j].qty + '.');
      }
    }

    var order = {
      id: 'VN-' + (++state.seq.order),
      customerId: customer.id,
      items: items,
      total: itemsTotal(items),
      paymentMethod: input.paymentMethod,
      // H1: prepaid starts 'pending' with NO payment record. Money is
      // captured only by capture_prepaid after stock re-validation.
      paymentStatus: input.paymentMethod === 'COD' ? 'pending_cod' : 'pending',
      creditApplied: 0,
      channel: input.channel ? capText(input.channel, 40) : 'Website',
      status: 'new',
      createdAt: state.today,
      deliveredAt: null,
      codVerified: false,
      confirmation: input.paymentMethod === 'COD'
        ? { status: 'pending', attempts: [] } : null,
      timeline: [{ at: state.today, event: 'Order created — stock reserved' }],
      stockReserved: true
    };
    stampCreated(state, order, input);
    applyAssignment(state, order, assignee, input);
    state.orders.push(order);
    items.forEach(function (it) {
      addLedger(state, 'reservation', it.productId, it.size, it.qty, order.id, 'Reserved at order creation');
    });
    audit(state, 'order_created', order.id,
      order.channel + ' ' + order.paymentMethod + ' order, Rs ' + order.total);
    return { ok: true, order: order };
  }

  // A prepaid order may only move towards dispatch once payment is
  // actually captured ('paid'). Failed/pending prepaid orders stay put.
  function unpaidPrepaidError(order) {
    if (order.paymentMethod === 'Prepaid' && order.paymentStatus !== 'paid') {
      return 'Prepaid payment is not paid for ' + order.id +
        ' (payment: ' + order.paymentStatus + ') — order cannot proceed to dispatch.';
    }
    return null;
  }

  function transitionOrder(state, orderId, action, opts) {
    opts = opts || {};
    var order = findById(state.orders, orderId);
    if (!order) return fail('Order not found: ' + str(orderId));
    var itemErr = validOrderItems(order);
    if (itemErr) return fail(itemErr);
    var items = aggregateItems(order.items);
    var i, b;

    switch (action) {
      case 'capture_prepaid': {
        // Demo capture event: only after stock validation, exactly once.
        if (order.paymentMethod !== 'Prepaid') return fail('Only prepaid orders can be captured.');
        if (order.paymentStatus === 'paid') return fail('Prepaid already captured for ' + order.id + '.');
        if (order.paymentStatus !== 'pending' && order.paymentStatus !== 'failed') {
          return fail('Prepaid cannot be captured while payment is ' + order.paymentStatus + '.');
        }
        if (['new', 'confirmed', 'packed'].indexOf(order.status) === -1) {
          return fail('Prepaid cannot be captured for a ' + order.status + ' order.');
        }
        if (!order.stockReserved) {
          for (i = 0; i < items.length; i++) {
            b = balances(state, items[i].productId, items[i].size);
            if (b.available < items[i].qty) {
              return fail('Insufficient stock for ' + (items[i].name || items[i].productId) +
                ' size ' + items[i].size + ': available ' + b.available + ', needed ' + items[i].qty +
                '. Payment not captured.');
            }
          }
        }
        var due = order.total - (order.creditApplied || 0);
        order.paymentStatus = 'paid';
        if (due > 0) addPayment(state, order, 'Prepaid', 'paid', due);
        order.timeline.push({ at: state.today, event: 'Prepaid received' });
        break;
      }
      case 'confirm': {
        if (order.status !== 'new') {
          return fail('Only a new order can be confirmed (current: ' + order.status + ').');
        }
        var confirmPayErr = unpaidPrepaidError(order);
        if (confirmPayErr) return fail(confirmPayErr);
        if (!order.stockReserved) {
          for (i = 0; i < items.length; i++) {
            b = balances(state, items[i].productId, items[i].size);
            if (b.available < items[i].qty) {
              return fail('Insufficient stock for ' + (items[i].name || items[i].productId) +
                ' size ' + items[i].size + ': available ' + b.available +
                ', needed ' + items[i].qty + '.');
            }
          }
          items.forEach(function (it) {
            addLedger(state, 'reservation', it.productId, it.size, it.qty, order.id, 'Reserved on confirm');
          });
          order.stockReserved = true;
        }
        order.status = 'confirmed';
        order.timeline.push({ at: state.today, event: 'Confirmed — stock reserved' });
        break;
      }
      case 'pack': {
        if (order.status !== 'confirmed') {
          return fail('Only a confirmed order can be packed (current: ' + order.status + ').');
        }
        var packPayErr = unpaidPrepaidError(order);
        if (packPayErr) return fail(packPayErr);
        if (!order.stockReserved) {
          // Legacy confirmed order without a reservation: reserve now
          // (stock-checked) so dispatch can never drive reserved < 0.
          for (i = 0; i < items.length; i++) {
            b = balances(state, items[i].productId, items[i].size);
            if (b.available < items[i].qty) {
              return fail('Insufficient stock for ' + (items[i].name || items[i].productId) +
                ' size ' + items[i].size + ': available ' + b.available +
                ', needed ' + items[i].qty + '.');
            }
          }
          items.forEach(function (it) {
            addLedger(state, 'reservation', it.productId, it.size, it.qty, order.id, 'Reserved on pack');
          });
          order.stockReserved = true;
        }
        order.status = 'packed';
        order.timeline.push({ at: state.today, event: 'Packed' });
        break;
      }
      case 'verify_cod': {
        if (order.paymentMethod !== 'COD') return fail('Only COD orders need COD verification.');
        if (['new', 'confirmed', 'packed'].indexOf(order.status) === -1) {
          return fail('Cannot verify COD for a ' + order.status + ' order.');
        }
        if (order.codVerified) return fail('COD already verified for ' + order.id + '.');
        order.codVerified = true;
        var confV = ensureConfirmation(order);
        confV.status = 'confirmed';
        confV.confirmedBy = state.currentActor || 'Admin';
        confV.confirmedAt = state.today;
        confV.confirmedAtIso = nowIsoOf(state, opts);
        order.timeline.push({ at: state.today, event: 'COD verified' });
        break;
      }
      case 'ship': {
        if (order.status !== 'packed') {
          return fail('Only a packed order can be shipped (current: ' + order.status + ').');
        }
        var shipPayErr = unpaidPrepaidError(order);
        if (shipPayErr) return fail(shipPayErr);
        if (order.paymentMethod === 'COD' && !order.codVerified) {
          return fail('COD not verified — verify COD before shipping ' + order.id + '.');
        }
        if (!order.stockReserved) {
          for (i = 0; i < items.length; i++) {
            b = balances(state, items[i].productId, items[i].size);
            if (b.available < items[i].qty) {
              return fail('Insufficient stock for ' + (items[i].name || items[i].productId) +
                ' size ' + items[i].size + ': available ' + b.available +
                ', needed ' + items[i].qty + '.');
            }
          }
          items.forEach(function (it) {
            addLedger(state, 'reservation', it.productId, it.size, it.qty, order.id, 'Reserved on dispatch');
          });
          order.stockReserved = true;
        }
        items.forEach(function (it) {
          addLedger(state, 'sale', it.productId, it.size, it.qty, order.id, 'Sold on dispatch');
        });
        order.status = 'shipped';
        order.timeline.push({ at: state.today, event: 'Shipped' });
        break;
      }
      case 'deliver': {
        var shipRecD = (state.shipments || []).filter(function (x) { return x.orderId === order.id; })[0];
        if (shipRecD && ['ndr', 'rto-initiated', 'rto-received', 'cancelled'].indexOf(shipRecD.status) !== -1) {
          return fail('Order ' + order.id + ' cannot be delivered: shipment is ' + shipRecD.status + '.');
        }
        if (order.status !== 'shipped') {
          return fail('Only a shipped order can be delivered (current: ' + order.status + ').');
        }
        var deliverPayErr = unpaidPrepaidError(order);
        if (deliverPayErr) return fail(deliverPayErr);
        order.status = 'delivered';
        order.deliveredAt = state.today;
        order.timeline.push({ at: state.today, event: 'Delivered' });
        break;
      }
      case 'collect_cod': {
        var shipRecC = (state.shipments || []).filter(function (x) { return x.orderId === order.id; })[0];
        if (shipRecC && ['ndr', 'rto-initiated', 'rto-received', 'cancelled'].indexOf(shipRecC.status) !== -1) {
          return fail('COD cannot be collected for ' + order.id + ': shipment is ' + shipRecC.status + '.');
        }
        if (order.paymentMethod !== 'COD') return fail('Only COD orders have COD to collect.');
        if (order.paymentStatus === 'collected') {
          return fail('COD already collected for ' + order.id + '.');
        }
        if (order.status !== 'delivered') {
          return fail('COD can be collected only after delivery (current: ' + order.status + ').');
        }
        if (!order.codVerified) return fail('COD was never verified for ' + order.id + ' — collection blocked.');
        for (var ri = 0; ri < state.returns.length; ri++) {
          if (state.returns[ri].orderId === order.id && state.returns[ri].status === 'approved') {
            return fail('COD cannot be collected for ' + order.id +
              ': an approved return (' + state.returns[ri].id + ') already issued store credit.');
          }
        }
        var codDue = order.total - (order.creditApplied || 0);
        var collectedAmt = opts.amountCollected == null ? codDue : money(opts.amountCollected);
        if (!isFinite(collectedAmt) || collectedAmt < 0 || collectedAmt > codDue) {
          return fail('Collected amount must be between Rs 0 and the COD due of Rs ' + codDue + '.');
        }
        if (collectedAmt < codDue && !capText(opts.shortfallReason, 120)) {
          return fail('A shortfall reason is required when collecting less than the COD due.');
        }
        order.paymentStatus = 'collected';
        order.codCollectedAmount = collectedAmt;
        order.codShortfall = codDue - collectedAmt;
        if (order.codShortfall > 0) order.codShortfallReason = capText(opts.shortfallReason, 120);
        if (collectedAmt > 0) addPayment(state, order, 'COD', 'collected', collectedAmt);
        order.timeline.push({ at: state.today, event: order.codShortfall > 0
          ? 'COD collected Rs ' + collectedAmt + ' — shortfall Rs ' + order.codShortfall + ' (' + order.codShortfallReason + ')'
          : 'COD collected' });
        break;
      }
      case 'cancel': {
        if (order.status !== 'new' && order.status !== 'confirmed' && order.status !== 'packed') {
          return fail('Only new/confirmed/packed orders can be cancelled (current: ' + order.status + ').');
        }
        // Release only a reservation that actually exists. A legacy
        // confirmed/packed order without one must not mint available
        // stock (phantom release drove reserved negative).
        if (order.stockReserved) {
          items.forEach(function (it) {
            addLedger(state, 'release', it.productId, it.size, it.qty, order.id, 'Reservation released on cancel');
          });
          order.stockReserved = false;
        }
        order.status = 'cancelled';
        var cashCaptured = (state.payments || []).filter(function (pay) {
          return pay.orderId === order.id && pay.method === 'Prepaid' && pay.status === 'paid';
        }).reduce(function (n, pay) { return n + pay.amount; }, 0);
        restoreCreditForOrder(state, order);
        if (order.paymentMethod === 'Prepaid' && order.paymentStatus === 'paid') {
          order.paymentStatus = 'refund_pending';
          if (cashCaptured > 0) addPayment(state, order, 'Refund', 'refund_pending', cashCaptured);
          order.timeline.push({ at: state.today, event: 'Cancelled — refund pending' });
        } else {
          if (order.paymentMethod === 'COD' || order.paymentStatus === 'pending' || order.paymentStatus === 'failed') {
            order.paymentStatus = 'cancelled';
          }
          order.timeline.push({ at: state.today, event: 'Cancelled' });
        }
        break;
      }
      default:
        return fail('Unknown order action: ' + str(action));
    }

    touchStatus(state, order, opts);
    syncShipmentForOrder(state, order, action);
    audit(state, 'order_' + action, order.id, 'Status: ' + order.status +
      ', payment: ' + order.paymentStatus);
    return { ok: true, order: order };
  }

  /* ---------------- returns & store credit ---------------- */

  // Cash actually tendered for an order, net of refunds owed/paid.
  // Store credit applied is NOT cash; it is restored to its original
  // credit record on return instead of minting fresh credit.
  function cashPaidForOrder(state, order) {
    var net = 0;
    (state.payments || []).forEach(function (pay) {
      if (pay.orderId !== order.id) return;
      if ((pay.method === 'Prepaid' && pay.status === 'paid') ||
          (pay.method === 'COD' && pay.status === 'collected')) net += pay.amount;
      if (pay.status === 'refund_pending' || pay.status === 'refunded') net -= pay.amount;
    });
    return Math.max(0, net);
  }
  // Credit for a return is capped at what was actually tendered:
  // new credit <= cash paid (COD shortfall / unpaid balance excluded),
  // plus restoration of the credit portion originally applied.
  // Total value back can never exceed the returned items' value.
  function returnCreditCap(state, order, retItems) {
    var itemsValue = itemsTotal(retItems);
    var creditPortion = Math.min(Math.max(0, order.creditApplied || 0), itemsValue);
    var cashCredit = Math.min(itemsValue - creditPortion, cashPaidForOrder(state, order));
    return { itemsValue: itemsValue, creditPortion: creditPortion,
      cashCredit: Math.max(0, cashCredit),
      totalValue: creditPortion + Math.max(0, cashCredit) };
  }

  function createReturn(state, orderId, opts) {
    var order = findById(state.orders, orderId);
    if (!order) return fail('Order not found: ' + str(orderId));
    if (order.status !== 'delivered' || !order.deliveredAt) {
      return fail('Returns are possible only for delivered orders (current: ' + order.status + ').');
    }
    if (order.paymentMethod === 'COD' && order.paymentStatus !== 'collected') {
      return fail('COD must be collected before a return can be created for ' + order.id +
        ' (payment: ' + order.paymentStatus + ').');
    }
    var windowDays = (state.settings && state.settings.exchangeDays != null)
      ? state.settings.exchangeDays : 7;
    if (!Number.isInteger(windowDays) || windowDays < 0 || windowDays > 365) {
      return fail('Exchange window is misconfigured (' + str(windowDays) + ' days) — fix Settings before creating returns.');
    }
    var age = daysBetween(order.deliveredAt, state.today);
    if (age === null || age < 0 || age > windowDays) {
      return fail('Return window closed: delivered ' + order.deliveredAt +
        ', exchange allowed within ' + windowDays + ' days.');
    }
    // One live return per order: a pending or already-approved (credited)
    // return blocks a second one, so credit can never be issued twice.
    for (var i = 0; i < state.returns.length; i++) {
      var r = state.returns[i];
      if (r.orderId === orderId && (r.status === 'pending_inspection' || r.status === 'approved')) {
        return fail('A return already exists for ' + orderId + ' (' + r.id + ', ' + r.status + ').');
      }
    }
    opts = opts || {};
    var reasonCode = null;
    if (opts.reasonCode != null) {
      reasonCode = capText(opts.reasonCode, 30).toLowerCase();
      if (RETURN_REASON_CODES.indexOf(reasonCode) === -1) {
        return fail('Return reason must be one of: ' + RETURN_REASON_CODES.join(', ') + '.');
      }
    }
    var itemErr = validOrderItems(order);
    if (itemErr) return fail(itemErr);
    var items = aggregateItems(order.items).map(function (it) {
      return { productId: it.productId, name: it.name, size: it.size, qty: it.qty, unitPrice: it.unitPrice };
    });
    var cap = returnCreditCap(state, order, items);
    var ret = {
      id: 'RET-' + (++state.seq['return']),
      orderId: order.id,
      customerId: order.customerId,
      items: items,
      status: 'pending_inspection',
      requestedAt: state.today,
      disposition: null,
      // New store credit to issue on approval: cash actually paid only.
      // The credit-applied portion is restored separately (see inspectReturn).
      creditAmount: cap.cashCredit,
      creditRestoreAmount: cap.creditPortion,
      itemsValue: cap.itemsValue
    };
    if (reasonCode) ret.reasonCode = reasonCode;
    stampCreated(state, ret, opts);
    applyAssignment(state, ret, { name: null, id: null }, opts);
    if (order.demo) ret.demo = true;
    state.returns.push(ret);
    if (opts.exchange) {
      var holdRes = holdExchangeSize(state, ret.id, opts.exchange);
      if (!holdRes.ok) {
        state.returns.pop();
        state.seq['return']--; // failed creation leaves no trace
        return holdRes;
      }
    }
    audit(state, 'return_created', ret.id, 'Return for ' + order.id + ', credit capped at Rs ' +
      ret.creditAmount + ' cash paid' +
      (ret.creditRestoreAmount ? ' + Rs ' + ret.creditRestoreAmount + ' credit to restore' : ''));
    return { ok: true, 'return': ret, returnRecord: ret };
  }


  // Single source of truth for which order actions the UI may offer.
  // Mirrors transitionOrder/createReturn guards so a shown button is
  // never one core will reject; blocked actions carry the reason.
  function orderActionAvailability(state, order) {
    var out = {};
    function set(action, allowed, reason) {
      out[action] = { allowed: !!allowed, reason: allowed ? null : reason };
    }
    if (!order) return out;
    var unpaidPrepaid = order.paymentMethod === 'Prepaid' && order.paymentStatus !== 'paid';
    var shipRec = (state.shipments || []).filter(function (x) { return x.orderId === order.id; })[0];
    var shipBlocked = shipRec && ['ndr', 'rto-initiated', 'rto-received', 'cancelled'].indexOf(shipRec.status) !== -1;
    set('capture_prepaid',
      order.paymentMethod === 'Prepaid' &&
        (order.paymentStatus === 'pending' || order.paymentStatus === 'failed') &&
        ['new', 'confirmed', 'packed'].indexOf(order.status) !== -1,
      order.paymentMethod !== 'Prepaid' ? 'Only prepaid orders can be captured.'
        : order.paymentStatus === 'paid' ? 'Prepaid already received.'
        : 'Prepaid cannot be captured for a ' + order.status + ' order.');
    set('confirm', order.status === 'new' && !unpaidPrepaid,
      order.status !== 'new' ? 'Only a new order can be confirmed.'
        : 'Mark prepaid received first — unpaid prepaid orders cannot be confirmed.');
    set('pack', order.status === 'confirmed' && !unpaidPrepaid,
      order.status !== 'confirmed' ? 'Only a confirmed order can be packed.'
        : 'Mark prepaid received first.');
    set('verify_cod',
      order.paymentMethod === 'COD' && !order.codVerified &&
        ['new', 'confirmed', 'packed'].indexOf(order.status) !== -1,
      order.paymentMethod !== 'COD' ? 'Only COD orders need COD verification.'
        : order.codVerified ? 'COD already verified.'
        : 'Cannot verify COD for a ' + order.status + ' order.');
    set('ship', order.status === 'packed' && !unpaidPrepaid &&
        !(order.paymentMethod === 'COD' && !order.codVerified),
      order.status !== 'packed' ? 'Only a packed order can be shipped.'
        : unpaidPrepaid ? 'Mark prepaid received first.'
        : 'Verify COD before shipping.');
    set('deliver', order.status === 'shipped' && !unpaidPrepaid && !shipBlocked,
      shipBlocked ? 'Shipment is ' + shipRec.status + ' — resolve that first.'
        : order.status !== 'shipped' ? 'Only a shipped order can be delivered.'
        : 'Mark prepaid received first.');
    var approvedReturn = (state.returns || []).filter(function (r) {
      return r.orderId === order.id && r.status === 'approved';
    })[0];
    set('collect_cod',
      order.paymentMethod === 'COD' && order.status === 'delivered' &&
        order.paymentStatus !== 'collected' && order.codVerified && !shipBlocked && !approvedReturn,
      shipBlocked ? 'Shipment is ' + shipRec.status + '.'
        : order.paymentStatus === 'collected' ? 'COD already collected.'
        : order.status !== 'delivered' ? 'COD can be collected only after delivery.'
        : !order.codVerified ? 'COD was never verified — collection blocked.'
        : approvedReturn ? 'An approved return already issued store credit.'
        : 'Only COD orders have COD to collect.');
    set('cancel', ['new', 'confirmed', 'packed'].indexOf(order.status) !== -1,
      'Only new, confirmed or packed orders can be cancelled.');
    var windowDays = (state.settings && state.settings.exchangeDays != null)
      ? state.settings.exchangeDays : 7;
    var age = order.deliveredAt ? daysBetween(order.deliveredAt, state.today) : null;
    var liveReturn = (state.returns || []).filter(function (r) {
      return r.orderId === order.id &&
        (r.status === 'pending_inspection' || r.status === 'approved');
    })[0];
    set('create_return',
      order.status === 'delivered' && !!order.deliveredAt &&
        !(order.paymentMethod === 'COD' && order.paymentStatus !== 'collected') &&
        Number.isInteger(windowDays) && windowDays >= 0 && windowDays <= 365 &&
        age !== null && age >= 0 && age <= windowDays && !liveReturn,
      order.status !== 'delivered' || !order.deliveredAt
        ? 'Returns are possible only for delivered orders.'
        : (order.paymentMethod === 'COD' && order.paymentStatus !== 'collected')
          ? 'Collect COD before creating a return.'
          : liveReturn ? 'A return already exists (' + liveReturn.id + ', ' + liveReturn.status + ').'
          : 'Return window closed: delivered ' + order.deliveredAt +
            ', exchange allowed within ' + windowDays + ' days.');
    return out;
  }

  function inspectReturn(state, returnId, decision, disposition, opts) {
    var ret = findById(state.returns, returnId);
    if (!ret) return fail('Return not found: ' + str(returnId));
    if (ret.status !== 'pending_inspection') {
      return fail('Return ' + ret.id + ' already inspected (' + ret.status + ').');
    }
    if (decision !== 'approve' && decision !== 'reject') {
      return fail("decision must be 'approve' or 'reject'.");
    }
    opts = opts || {};
    // Validate EVERYTHING before recording QC: a failed inspection must
    // have no side effects (header rule). Peek at the supplied QC
    // without mutating, then record it only once the decision is known
    // to be executable.
    var disp = disposition == null ? 'restock' : disposition;
    if (decision === 'approve' && disp !== 'restock' && disp !== 'quarantine') {
      return fail("disposition must be 'restock' or 'quarantine'.");
    }
    var peekQc = opts.qc ? validateQc(opts.qc) : null;
    if (opts.qc && !peekQc) return fail('QC details are invalid.');
    if (opts.reasonCode != null &&
        RETURN_REASON_CODES.indexOf(capText(opts.reasonCode, 30).toLowerCase()) === -1) {
      return fail('Return reason must be one of: ' + RETURN_REASON_CODES.join(', ') + '.');
    }
    var effectiveQc = peekQc || ret.qc;
    if (decision === 'approve' && effectiveQc && (effectiveQc.worn || effectiveQc.damaged) &&
        disp === 'restock') {
      return fail('QC recorded this return as ' +
        (effectiveQc.worn ? 'worn' : 'damaged') +
        ' — approve with quarantine (do not restock) or reject it.');
    }
    if (decision === 'approve') {
      var existingCredit = null;
      state.credits.forEach(function (c) { if (c.returnId === ret.id) existingCredit = c; });
      if (existingCredit) return fail('Store credit already issued for ' + ret.id + '.');
      if (!findById(state.orders, ret.orderId)) {
        return fail('Order not found for return ' + ret.id + '.');
      }
      var retItemErr = validOrderItems({ id: ret.id, items: ret.items });
      if (retItemErr) return fail(retItemErr);
    }
    if (opts.qc) {
      var qcRes = recordReturnQc(state, ret.id, { qc: opts.qc, reasonCode: opts.reasonCode });
      if (!qcRes.ok) return qcRes;
    }

    if (decision === 'reject') {
      settleExchangeHold(state, ret, 'released', 'return rejected');
      ret.status = 'rejected';
      ret.disposition = null;
      ret.creditAmount = 0;
      ret.creditRestoreAmount = 0;
      touchStatus(state, ret, opts || {});
      audit(state, 'return_rejected', ret.id, 'Rejected after inspection; no credit issued');
      return { ok: true, 'return': ret, returnRecord: ret, credit: null };
    }

    var order = findById(state.orders, ret.orderId);
    if (!order) return fail('Order not found for return ' + ret.id + '.');
    var cap = returnCreditCap(state, order, ret.items);
    var amount = cap.cashCredit;
    aggregateItems(ret.items).forEach(function (it) {
      addLedger(state, disp === 'restock' ? 'return_restock' : 'return_quarantine',
        it.productId, it.size, it.qty, ret.id,
        disp === 'restock' ? 'Returned item restocked' : 'Returned item quarantined');
    });
    ret.status = 'approved';
    ret.disposition = disp;
    ret.creditAmount = amount;
    ret.creditRestoreAmount = cap.creditPortion;
    ret.itemsValue = cap.itemsValue;
    touchStatus(state, ret, opts || {});
    // Restore the portion originally paid by store credit to its original
    // credit record(s); only the cash-paid portion becomes new credit.
    var restored = cap.creditPortion > 0
      ? restoreCreditForOrder(state, order, cap.creditPortion) : 0;
    ret.creditRestored = restored;
    var credit = null;
    if (amount > 0) {
      credit = {
        id: 'CR-' + (++state.seq.credit),
        amount: amount,
        balance: amount,
        redeemedAmount: 0,
        redemptions: [],
        // Store-credit validity has not been confirmed by the owner, so no
        // expiry date is invented here. expiresAt stays null until the owner
        // sets a validity period; enforcement below only acts on a set date.
        expiresAt: null,
        customerId: ret.customerId,
        returnId: ret.id,
        status: 'issued',
        at: state.today
      };
      if (ret.demo) credit.demo = true;
      stampCreated(state, credit, opts || {});
      state.credits.push(credit);
    }
    audit(state, 'return_approved', ret.id,
      'Approved (' + disp + '); ' +
      (credit ? 'store credit ' + credit.id + ' Rs ' + amount + ' (capped at cash paid)' : 'no new store credit (no cash was paid)') +
      (restored ? '; Rs ' + restored + ' original store credit restored' : ''));
    return { ok: true, 'return': ret, returnRecord: ret, credit: credit, creditRestored: restored };
  }

  /* ---------------- store credit balance / redemption (H2) ---------------- */
  function creditBalanceOf(state, credit) {
    if (!credit) return 0;
    if (credit.expiresAt && daysBetween(credit.expiresAt, state.today) > 0) return 0;
    if (credit.status === 'redeemed' || credit.status === 'expired') return 0;
    var bal = credit.balance != null ? credit.balance : credit.amount; // legacy issued credits
    return Math.max(0, bal || 0);
  }
  function customerCreditBalance(state, customerId) {
    return state.credits.reduce(function (n, c) {
      return n + (c.customerId === customerId ? creditBalanceOf(state, c) : 0);
    }, 0);
  }
  function redeemCredit(state, creditId, orderId, amount) {
    var credit = findById(state.credits, creditId);
    if (!credit) return fail('Store credit not found: ' + str(creditId));
    var order = findById(state.orders, orderId);
    if (!order) return fail('Order not found: ' + str(orderId));
    if (order.customerId !== credit.customerId) return fail('Store credit belongs to a different customer.');
    if (order.status === 'cancelled') return fail('Store credit cannot be applied to a cancelled order.');
    if (order.paymentStatus === 'paid' || order.paymentStatus === 'collected') {
      return fail('Order ' + order.id + ' is already paid — credit can only reduce an unpaid order.');
    }
    if (!isPosInt(amount)) return fail('Redemption amount must be a positive whole number of rupees.');
    if (credit.expiresAt && daysBetween(credit.expiresAt, state.today) > 0) {
      return fail('Store credit ' + credit.id + ' expired on ' + credit.expiresAt + '.');
    }
    var balance = creditBalanceOf(state, credit);
    if (balance <= 0) return fail('Store credit ' + credit.id + ' has no balance left (already redeemed).');
    if (amount > balance) return fail('Redemption Rs ' + amount + ' exceeds credit balance Rs ' + balance + '.');
    var due = order.total - (order.creditApplied || 0);
    if (amount > due) return fail('Redemption Rs ' + amount + ' exceeds amount due on ' + order.id + ' (Rs ' + due + ').');
    credit.balance = balance - amount;
    credit.redeemedAmount = (credit.redeemedAmount || 0) + amount;
    if (!Array.isArray(credit.redemptions)) credit.redemptions = [];
    credit.redemptions.push({ orderId: order.id, amount: amount, at: state.today, atIso: nowIsoOf(state, null) });
    credit.status = credit.balance === 0 ? 'redeemed' : 'partially_redeemed';
    order.creditApplied = (order.creditApplied || 0) + amount;
    (state.shipments || []).forEach(function (sh) {
      if (sh.orderId === order.id) sh.codAmount = order.paymentMethod === 'COD' ? Math.max(0, order.total - order.creditApplied) : 0;
    });
    order.timeline.push({ at: state.today, event: 'Store credit ' + credit.id + ' applied: Rs ' + amount });
    audit(state, 'credit_redeemed', credit.id,
      'Rs ' + amount + ' applied to ' + order.id + '; balance Rs ' + credit.balance);
    return { ok: true, credit: credit, order: order, balance: credit.balance };
  }

  function recordRefund(state, paymentId, opts) {
    opts = opts || {};
    var pay = findById(state.payments || [], paymentId);
    if (!pay) return fail('Payment not found: ' + str(paymentId));
    if (pay.status !== 'refund_pending') return fail('Only a refund-pending payment can be marked refunded (current: ' + pay.status + ').');
    pay.status = 'refunded';
    pay.refundedAt = state.today;
    pay.refundedAtIso = nowIsoOf(state, opts);
    pay.refundMethod = capText(opts.method, 40) || 'Manual';
    pay.refundRef = capText(opts.ref, 80) || null;
    var ord = findById(state.orders, pay.orderId);
    if (ord && ord.paymentStatus === 'refund_pending') ord.paymentStatus = 'cancelled';
    audit(state, 'refund_recorded', pay.id, 'Refund of Rs ' + pay.amount + ' recorded (' + pay.refundMethod + ')');
    return { ok: true, payment: pay };
  }
  /* ---------------- catalogue / stock adjustments ---------------- */

  var ADJUST_TYPES = ['receiving', 'damage', 'adjustment_in', 'adjustment_out', 'quarantine', 'release_quarantine'];

  function adjustStock(state, input) {
    input = input || {};
    var product = findProduct(state, input.productId);
    if (!product) return fail('Product not found: ' + str(input.productId));
    var size = findSize(product, input.size);
    if (!size) return fail('Size not found for ' + product.name + ': ' + str(input.size));
    if (ADJUST_TYPES.indexOf(input.type) === -1) {
      return fail('type must be one of: ' + ADJUST_TYPES.join(', ') + '.');
    }
    if (!isPosInt(input.qty)) return fail('Quantity must be a positive whole number.');
    if (!capText(input.note, 200)) return fail('A reason/note is required for every stock adjustment.');
    if (input.qty > 100000) return fail('Adjustment quantity is capped at 100000.');

    var b = balances(state, product.id, size.size);
    // Outgoing adjustments may only touch unreserved stock, so `available`
    // can never go negative and reserved orders stay honourable.
    if ((input.type === 'damage' || input.type === 'adjustment_out' || input.type === 'quarantine') &&
        input.qty > b.available) {
      return fail('Only ' + b.available + ' unreserved unit(s) available for ' +
        product.name + ' size ' + size.size + ' (on hand ' + b.onHand +
        ', reserved ' + b.reserved + ').');
    }
    if (input.type === 'release_quarantine' && input.qty > b.quarantine) {
      return fail('Only ' + b.quarantine + ' unit(s) in quarantine for ' +
        product.name + ' size ' + size.size + '.');
    }

    var entry = addLedger(state, input.type, product.id, size.size, input.qty,
      'manual', input.note ? capText(input.note, 200) : 'Manual stock adjustment');
    audit(state, 'stock_' + input.type, product.id,
      product.name + ' size ' + size.size + ' qty ' + input.qty +
      (input.note ? ' — ' + input.note : ''));
    return { ok: true, entry: entry, balance: balances(state, product.id, size.size) };
  }

  function editPrice(state, productId, newPrice) {
    var product = findProduct(state, productId);
    if (!product) return fail('Product not found: ' + str(productId));
    var price = money(newPrice);
    if (!isFinite(price) || price <= 0) return fail('Price must be greater than zero.');
    if (price > MAX_PRICE) return fail('Price is capped at Rs ' + MAX_PRICE.toLocaleString('en-IN') + '.');
    var old = product.price;
    var delta = price - old;
    product.price = price;
    // Size prices drive order totals. Apply the same delta to each size so
    // size differentials (e.g. plus sizes priced higher) are preserved;
    // a size price never drops below Rs 1.
    product.sizes.forEach(function (s) {
      var current = s.price == null ? old : s.price;
      s.price = Math.max(1, money(current + delta));
    });
    audit(state, 'price_edited', product.id, product.name + ': Rs ' + old + ' -> Rs ' + price);
    return { ok: true, product: product };
  }

  function toggleVisibility(state, productId) {
    var product = findProduct(state, productId);
    if (!product) return fail('Product not found: ' + str(productId));
    product.visible = product.visible === false ? true : false; // undefined = visible, first toggle hides
    audit(state, 'visibility_toggled', product.id,
      product.name + ' now ' + (product.visible ? 'visible' : 'hidden'));
    return { ok: true, product: product };
  }

  /* ---------------- expenses, tasks, chats ---------------- */

  function addExpense(state, input) {
    input = input || {};
    var label = capText(input.label, 120);
    if (!label) return fail('Expense label is required.');
    var amount = money(input.amount);
    if (!isFinite(amount) || amount <= 0) return fail('Expense amount must be greater than zero.');
    if (amount > MAX_EXPENSE) return fail('Expense amount is capped at Rs ' + MAX_EXPENSE.toLocaleString('en-IN') + '.');
    var expense = {
      id: 'EXP-' + (++state.seq.expense),
      label: label,
      amount: amount,
      category: input.category ? capText(input.category, 60) : 'Other',
      at: state.today
    };
    state.expenses.push(expense);
    audit(state, 'expense_added', expense.id, label + ' Rs ' + amount + ' (' + expense.category + ')');
    return { ok: true, expense: expense };
  }

  function addTask(state, input) {
    input = input || {};
    var title = capText(input.title, 160);
    if (!title) return fail('Task title is required.');
    if (input.due && dayNum(input.due) === null) return fail('Due date must be a valid date (YYYY-MM-DD).');
    var taskAssignee = resolveAssignee(state,
      input.assignedTo != null ? input.assignedTo : input.assignee);
    if (!taskAssignee.ok) return taskAssignee;
    var priority = input.priority == null ? 'normal' : capText(input.priority, 20).toLowerCase();
    if (['low', 'normal', 'high', 'urgent'].indexOf(priority) === -1) {
      return fail('Task priority must be low, normal, high or urgent.');
    }
    var task = {
      id: 'TASK-' + (++state.seq.task),
      title: title,
      due: input.due ? String(input.due) : state.today,
      done: false,
      status: 'open',
      priority: priority,
      createdAt: state.today
    };
    stampCreated(state, task, input);
    applyAssignment(state, task, taskAssignee, input);
    if (input.leadId) task.leadId = input.leadId;
    if (input.customerId) task.customerId = input.customerId;
    if (input.orderId) task.orderId = input.orderId;
    state.tasks.push(task);
    audit(state, 'task_added', task.id, title + ' (due ' + task.due + ')');
    return { ok: true, task: task };
  }

  function toggleTask(state, taskId, opts) {
    var task = findById(state.tasks, taskId);
    if (!task) return fail('Task not found: ' + str(taskId));
    task.done = !task.done;
    task.status = task.done ? 'done' : 'open';
    touchStatus(state, task, opts || {});
    audit(state, 'task_toggled', task.id, task.title + ' -> ' + task.status);
    return { ok: true, task: task };
  }

  /* ---- assignment + SLA (ops basics, back-compatible) ---- */
  var WORK_COLLECTIONS = {
    order: 'orders', orders: 'orders', task: 'tasks', tasks: 'tasks',
    'return': 'returns', returns: 'returns', issue: 'issues', issues: 'issues',
    lead: 'leads', leads: 'leads', shipment: 'shipments', shipments: 'shipments',
    chat: 'chats', chats: 'chats'
  };
  function assignWork(state, kind, id, assignee, opts) {
    opts = opts || {};
    var coll = WORK_COLLECTIONS[str(kind).toLowerCase()];
    if (!coll) return fail('Unknown work kind: ' + str(kind) +
      ' (use order, task, return, issue, lead, shipment or chat).');
    var record = findById(state[coll] || [], id);
    if (!record) return fail('Work record not found: ' + str(id));
    var resolved = resolveAssignee(state, assignee);
    if (!resolved.ok) return resolved;
    applyAssignment(state, record, resolved, opts);
    if (coll === 'issues' || coll === 'leads') record.owner = resolved.name || 'Store team';
    audit(state, 'work_assigned', record.id,
      str(kind) + ' ' + record.id + (resolved.name ? ' assigned to ' + resolved.name : ' unassigned'));
    return { ok: true, kind: str(kind).toLowerCase(), record: record, assignedTo: resolved.name };
  }
  function myQueue(state, assignee) {
    var resolved = resolveAssignee(state, assignee);
    if (!resolved.ok || !resolved.name) {
      return { ok: false, error: resolved.ok ? 'Assignee is required.' : resolved.error,
        assignee: null, total: 0, orders: [], tasks: [], returns: [], issues: [], leads: [], shipments: [] };
    }
    function mine(list, openFn) {
      return (list || []).filter(function (r) {
        return (r.assignedTo === resolved.name || r.assignee === resolved.name ||
          r.assignedToId === resolved.id) && openFn(r);
      });
    }
    var q = {
      ok: true, assignee: resolved.name, assignedToId: resolved.id,
      orders: mine(state.orders, function (o) {
        return ['new', 'confirmed', 'packed', 'shipped'].indexOf(o.status) !== -1; }),
      tasks: mine(state.tasks, function (t) { return !t.done; }),
      returns: mine(state.returns, function (r) { return r.status === 'pending_inspection'; }),
      issues: mine(state.issues, function (i) {
        return ['open', 'waiting-customer', 'waiting-internal'].indexOf(i.status) !== -1; }),
      leads: mine(state.leads, function (l) {
        return ['converted', 'lost'].indexOf(l.status) === -1; }),
      shipments: mine(state.shipments, function (sh) {
        return ['delivered', 'cancelled', 'rto-received'].indexOf(sh.status) === -1; })
    };
    q.total = q.orders.length + q.tasks.length + q.returns.length +
      q.issues.length + q.leads.length + q.shipments.length;
    q.counts = { orders: q.orders.length, tasks: q.tasks.length, returns: q.returns.length,
      issues: q.issues.length, leads: q.leads.length, shipments: q.shipments.length };
    return q;
  }
  // Pure SLA evaluation. opts: {now (ISO datetime or YYYY-MM-DD),
  // slaHours, dueSoonHours}. Deadline from slaDueAtIso/slaDueDate/due/
  // dueDate if present, else start + slaHours. Date-only records are
  // evaluated at day precision and say so; no time is invented.
  function slaStatus(record, opts) {
    opts = opts || {};
    if (!record || typeof record !== 'object') {
      return { status: 'unknown', precision: null, ageHours: null, remainingHours: null, deadlineIso: null };
    }
    if (record.done || ['done', 'resolved', 'closed', 'delivered', 'cancelled',
        'converted', 'lost', 'approved', 'rejected', 'rto-received'].indexOf(record.status) !== -1) {
      return { status: 'closed', precision: record.timestampPrecision || 'date',
        ageHours: null, remainingHours: null, deadlineIso: null };
    }
    var nowIso = validIsoTimestamp(opts.now || opts.nowIso);
    var nowDate = nowIso ? nowIso.slice(0, 10)
      : (dayNum(opts.now || opts.today) !== null ? str(opts.now || opts.today).slice(0, 10) : null);
    if (!nowDate) {
      return { status: 'unknown', precision: null, ageHours: null, remainingHours: null, deadlineIso: null };
    }
    var startIso = validIsoTimestamp(record.statusChangedAtIso) ||
      validIsoTimestamp(record.createdAtIso) || validIsoTimestamp(record.assignedAtIso);
    var startDate = str(record.statusChangedAt || record.createdAt || record.createdDate ||
      record.requestedAt || record.assignedAt || '').slice(0, 10);
    var deadlineIso = validIsoTimestamp(record.slaDueAtIso || record.dueAtIso);
    var deadlineDate = str(record.slaDueDate || record.dueDate || record.due || '').slice(0, 10);
    if (!deadlineIso && dayNum(deadlineDate) === null && opts.slaHours != null) {
      if (startIso && nowIso) {
        deadlineIso = new Date(Date.parse(startIso) + opts.slaHours * 3600000).toISOString();
      } else if (dayNum(startDate) !== null) {
        deadlineDate = addDays(startDate, Math.ceil(opts.slaHours / 24));
      }
    }
    var dueSoonHours = opts.dueSoonHours != null ? opts.dueSoonHours
      : (opts.slaHours != null ? Math.max(2, opts.slaHours * 0.25) : 24);
    if (deadlineIso && nowIso) {
      var remainingH = (Date.parse(deadlineIso) - Date.parse(nowIso)) / 3600000;
      var ageH = startIso ? (Date.parse(nowIso) - Date.parse(startIso)) / 3600000 : null;
      return { status: remainingH < 0 ? 'breached' : (remainingH <= dueSoonHours ? 'due-soon' : 'within'),
        precision: 'datetime', ageHours: ageH, remainingHours: remainingH, deadlineIso: deadlineIso };
    }
    var dl = deadlineIso ? deadlineIso.slice(0, 10) : deadlineDate;
    if (dayNum(dl) === null) {
      return { status: 'unknown', precision: 'date', ageHours: null, remainingHours: null, deadlineIso: null };
    }
    var remainingDays = daysBetween(nowDate, dl);
    var ageDays = dayNum(startDate) !== null ? daysBetween(startDate, nowDate) : null;
    return { status: remainingDays < 0 ? 'breached' : (remainingDays === 0 ? 'due-soon' : 'within'),
      precision: 'date', ageHours: ageDays === null ? null : ageDays * 24,
      remainingHours: remainingDays * 24, deadlineIso: null, deadlineDate: dl };
  }

  function replyChat(state, chatId, text, opts) {
    var chat = findById(state.chats, chatId);
    if (!chat) return fail('Chat not found: ' + str(chatId));
    var body = capText(text, 1000);
    if (!body) return fail('Reply text is required.');
    // Send-path enforcement: a human must hold takeover before any staff
    // reply is recorded (no automated sender is connected in this demo),
    // and marketing replies require recorded customer consent.
    if (!chat.takeover) return fail('Take over this conversation as a human before sending a reply.');
    var kind = (opts && opts.kind) || 'service';
    if (kind === 'marketing') {
      var cust = findById(state.customers, chat.customerId);
      if (!cust || !consentOf(cust).marketing || !consentOf(cust).whatsapp) return fail('Customer has not given marketing consent — marketing reply blocked.');
    }
    chat.messages.push({ from: 'staff', text: body, at: state.today });
    chat.unread = 0;
    audit(state, 'chat_replied', chat.id, 'Staff reply sent');
    return { ok: true, chat: chat };
  }

  function takeoverChat(state, chatId) {
    var chat = findById(state.chats, chatId);
    if (!chat) return fail('Chat not found: ' + str(chatId));
    if (!chat.takeover) {
      chat.takeover = true;
      audit(state, 'chat_takeover', chat.id, 'Human takeover started');
    }
    return { ok: true, chat: chat };
  }

  function releaseTakeover(state, chatId) {
    var chat = findById(state.chats, chatId);
    if (!chat) return fail('Chat not found: ' + str(chatId));
    if (chat.takeover) {
      chat.takeover = false;
      audit(state, 'chat_takeover_released', chat.id, 'Human takeover released');
    }
    return { ok: true, chat: chat };
  }

  function markChatRead(state, chatId) {
    var chat = findById(state.chats, chatId);
    if (!chat) return fail('Chat not found: ' + str(chatId));
    if (chat.unread !== 0) {
      chat.unread = 0;
      audit(state, 'chat_read', chat.id, 'Marked read');
    }
    return { ok: true, chat: chat };
  }

  function updateSettings(state, input) {
    input = input || {};
    var days = input.exchangeDays;
    if (!isPosInt(days) || days > 365) {
      return fail('Exchange window must be a whole number of days between 1 and 365.');
    }
    var email = capText(input.email, 120);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Support email does not look valid.');
    state.settings = state.settings || {};
    state.settings.whatsapp = capText(input.whatsapp, 30);
    state.settings.address = capText(input.address, 200);
    state.settings.hours = capText(input.hours, 80);
    state.settings.email = email;
    state.settings.exchangeDays = days;
    audit(state, 'settings_updated', 'settings', 'Exchange window ' + days + ' days');
    return { ok: true, settings: state.settings };
  }

  /* ---------------- computed views ---------------- */

  // Definitions (all computed from records, never stored):
  //   toPack            = orders in 'confirmed' (awaiting packing)
  //   newOrders         = orders in 'new'
  //   paymentExceptions = non-cancelled orders whose payment needs attention:
  //                       paymentStatus 'failed' or 'pending' (prepaid), OR
  //                       COD orders already delivered but not yet collected
  //   returnsPending    = returns in 'pending_inspection'
  //   overdueReturns    = pending returns requested more than 2 days ago
  //   lowStock          = products with any size whose available stock
  //                       is <= 2 (zero-stock sizes included)
  //   unreadChats       = sum of unread counts across chats
  //   pendingApprovals  = returnsPending + paymentExceptions
  function actionCounts(state) {
    var toPack = 0, newOrders = 0, paymentExceptions = 0;
    state.orders.forEach(function (o) {
      if (o.status === 'confirmed') toPack++;
      if (o.status === 'new') newOrders++;
      if (o.status !== 'cancelled' &&
          (o.paymentStatus === 'failed' || o.paymentStatus === 'pending' ||
           (o.paymentMethod === 'COD' && o.status === 'delivered' &&
            o.paymentStatus !== 'collected'))) {
        paymentExceptions++;
      }
    });
    var returnsPending = 0, overdueReturns = 0;
    state.returns.forEach(function (r) {
      if (r.status === 'pending_inspection') {
        returnsPending++;
        var age = daysBetween(r.requestedAt, state.today);
        if (age !== null && age > 2) overdueReturns++;
      }
    });
    var balMap = ledgerBalances(state);
    var lowStock = 0;
    state.products.forEach(function (p) {
      if (p.visible === false) return; // hidden products need no reorder action
      var low = !p.sizes.length || p.sizes.some(function (sz) {
        return availFrom(balMap, p.id, sz.size) <= 2;
      });
      if (low) lowStock++;
    });
    var stockNeedsConfirmation = stockAnomalies(state)
      .filter(function (a) { return a.visible; }).length;
    var openTasks = state.tasks.filter(function (t) { return !t.done; }).length;
    var unreadChats = state.chats.reduce(function (n, c) { return n + (c.unread || 0); }, 0);
    var staleLeadCount = staleLeads(state).length;
    var followUpsDue = leadFollowUpsDue(state).length;
    var issueCounts = issueSummary(state);
    return {
      staleLeads: staleLeadCount,
      overdueFollowUps: followUpsDue,
      leadsNeedingAction: staleLeadCount + followUpsDue,
      issuesOpen: issueCounts.open,
      issuesBreached: issueCounts.breached,
      reviewsToModerate: (state.reviews || []).filter(function (r) { return r.status === 'received'; }).length,
      contentGap: contentCalendar(state).gapNext7Days ? 1 : 0,
      waitlistWaiting: waitlistSummary(state).waiting,
      toPack: toPack,
      paymentExceptions: paymentExceptions,
      overdueReturns: overdueReturns,
      lowStock: lowStock,
      stockNeedsConfirmation: stockNeedsConfirmation,
      unreadChats: unreadChats,
      pendingApprovals: returnsPending + paymentExceptions,
      newOrders: newOrders,
      returnsPending: returnsPending,
      openTasks: openTasks,
      shippingToPack: shipmentQueue(state, 'to-pack').length,
      shippingPacked: shipmentQueue(state, 'packed').length,
      shippingNdr: shipmentQueue(state, 'ndr').length,
      shippingRto: shipmentQueue(state, 'rto').length,
      shippingAction: shipmentQueue(state, 'to-pack').length + shipmentQueue(state, 'ndr').length,
      codRemittancePendingCount: codRemittancePending(state).length,
      codRemittancePendingAmount: codRemittancePending(state)
        .reduce(function (n, r) { return n + r.amount; }, 0),
      siteContentIssues: contentSummary(state).issueCount,
      purchaseAction: purchaseSummary(state).actionCount,
      purchaseOverdueIncoming: purchaseSummary(state).overdueIncoming,
      purchasePayableOrders: purchaseSummary(state).payableOrders,
      vendorPayableTotal: purchaseSummary(state).payableTotal,
      exportOverdue: backupSummary(state).exportOverdue ? 1 : 0,
      staffInvitedDemo: staffSummary(state).invitedDemo
    };
  }

  // The exact records behind the paymentExceptions count (H3): the
  // destination list renders these orders, so count == list length.
  function paymentExceptionOrders(state) {
    return state.orders.filter(function (o) {
      return o.status !== 'cancelled' &&
        (o.paymentStatus === 'failed' || o.paymentStatus === 'pending' ||
         (o.paymentMethod === 'COD' && o.status === 'delivered' && o.paymentStatus !== 'collected'));
    });
  }
  // Signed-ledger finance helpers. A status flip must never remove a
  // term without its successor: refund_pending -> refunded keeps the
  // subtraction; credit outstanding -> redeemed keeps the subtraction.
  function creditRedeemedOf(state, credit) {
    if (!credit) return 0;
    var redeemed = Math.max(0, credit.redeemedAmount || 0);
    var expired = credit.status === 'expired' ||
      (credit.expiresAt && daysBetween(credit.expiresAt, state.today) > 0);
    // Legacy partially-redeemed credits may lack redeemedAmount.
    if (!expired && credit.balance != null) {
      redeemed = Math.max(redeemed, Math.max(0, (credit.amount || 0) - credit.balance));
    }
    return redeemed;
  }
  function customerSummary(state, customerId) {
    var paid = 0, refundsPending = 0, refundsPaid = 0;
    state.payments.forEach(function (pay) {
      if (pay.customerId !== customerId) return;
      if ((pay.method === 'Prepaid' && pay.status === 'paid') ||
          (pay.method === 'COD' && pay.status === 'collected')) paid += pay.amount;
      if (pay.status === 'refund_pending') refundsPending += pay.amount;
      if (pay.status === 'refunded') refundsPaid += pay.amount;
    });
    var creditOutstanding = customerCreditBalance(state, customerId);
    var creditRedeemed = (state.credits || []).reduce(function (n, c) {
      return n + (c.customerId === customerId ? creditRedeemedOf(state, c) : 0);
    }, 0);
    return {
      paidCollected: paid,
      refundsPending: refundsPending,
      refundsPaid: refundsPaid,
      creditOutstanding: creditOutstanding,
      creditRedeemed: creditRedeemed,
      // Net cash retained: paying a refund or redeeming credit can
      // never raise this figure.
      netSpent: paid - refundsPending - refundsPaid - creditOutstanding - creditRedeemed
    };
  }

  // SINGLE definition of COD pending, read by Finance, Shipping,
  // Action Centre and fulfilment summary alike. A shipped COD order is
  // a receivable at risk (customer has paid nobody yet), NOT cash with
  // the courier; delivered-uncollected is shown separately. A shipment
  // record is not required and codRemittedDate does not remove a row:
  // only actual collection does.
  function codPendingRows(state) {
    return (state.orders || []).filter(function (o) {
      return o.paymentMethod === 'COD' &&
        o.paymentStatus !== 'collected' && o.paymentStatus !== 'cancelled' &&
        (o.status === 'shipped' || o.status === 'delivered') &&
        Math.max(0, (o.total || 0) - (o.creditApplied || 0)) > 0;
    }).map(function (o) {
      var shipment = (state.shipments || []).filter(function (sh) {
        return sh.orderId === o.id;
      })[0] || null;
      var since = o.status === 'delivered'
        ? (o.deliveredAt || (shipment && shipment.deliveredDate) || o.createdAt)
        : ((shipment && shipment.dispatchedDate) || o.createdAt);
      var age = daysBetween(since, state.today);
      return {
        shipment: shipment, order: o,
        amount: Math.max(0, (o.total || 0) - (o.creditApplied || 0)),
        bucket: o.status === 'delivered' ? 'delivered-uncollected' : 'in-transit',
        sinceDate: since || null,
        ageDays: age === null ? null : Math.max(0, age)
      };
    });
  }

  // Finance definitions (signed ledger; all computed from records):
  //   grossOrderValue   = sum of non-cancelled order totals [demand;
  //                       NOT collected cash, NOT revenue, NOT profit]
  //   cashCollected     = prepaid 'paid' + COD 'collected' payments only
  //                       (unpaid COD is never collected cash)
  //   cashRetained      = cashCollected - refundsPaid - refundsPending
  //   contribution      = cashRetained - expensesTotal
  //                       - storeCreditOutstanding - storeCreditRedeemed
  //                       (credit-settled sales add no contribution;
  //                       redemption and refund payout are neutral.
  //                       NOT profit: COGS/fees may be missing, which is
  //                       what missingCosts + complete:false flag.)
  //   codPendingCourier = legacy name for total COD receivable pending
  //                       (in-transit + delivered-uncollected, see
  //                       codPendingRows — the one reconciling definition)
  function financeSummary(state) {
    var gatewayCollected = 0, codCollected = 0, refundsPending = 0, refundsPaid = 0;
    state.payments.forEach(function (p) {
      if (p.method === 'Prepaid' && p.status === 'paid') gatewayCollected += p.amount;
      if (p.method === 'COD' && p.status === 'collected') codCollected += p.amount;
      if (p.status === 'refund_pending') refundsPending += p.amount;
      if (p.status === 'refunded') refundsPaid += p.amount;
    });
    var codRows = codPendingRows(state);
    var codPendingCourier = codRows.reduce(function (n, r) { return n + r.amount; }, 0);
    var codInTransit = codRows.filter(function (r) { return r.bucket === 'in-transit'; })
      .reduce(function (n, r) { return n + r.amount; }, 0);
    var codDeliveredUncollected = codPendingCourier - codInTransit;
    var codPendingAging = { '0-2': 0, '3-7': 0, '8-14': 0, '15+': 0, unknown: 0 };
    codRows.forEach(function (r) {
      if (r.ageDays === null) codPendingAging.unknown += r.amount;
      else if (r.ageDays <= 2) codPendingAging['0-2'] += r.amount;
      else if (r.ageDays <= 7) codPendingAging['3-7'] += r.amount;
      else if (r.ageDays <= 14) codPendingAging['8-14'] += r.amount;
      else codPendingAging['15+'] += r.amount;
    });
    // Liability is the OUTSTANDING balance only; redeemed credit stays
    // subtracted in contribution so redemption creates nothing.
    var storeCreditOutstanding = state.credits.reduce(function (n, c) {
      return n + creditBalanceOf(state, c);
    }, 0);
    var storeCreditRedeemed = state.credits.reduce(function (n, c) {
      return n + creditRedeemedOf(state, c);
    }, 0);
    var expensesTotal = state.expenses.reduce(function (n, e) { return n + e.amount; }, 0);
    var grossOrderValue = 0, deliveredOrderValue = 0;
    (state.orders || []).forEach(function (o) {
      if (o.status !== 'cancelled') grossOrderValue += o.total || 0;
      if (o.status === 'delivered') deliveredOrderValue += o.total || 0;
    });

    function hasCostCategory(name) {
      var target = name.toLowerCase().replace(/[\s_]+/g, ' ');
      return state.expenses.some(function (e) {
        return str(e.category).trim().toLowerCase().replace(/[\s_]+/g, ' ') === target;
      });
    }
    var missingCosts = [], costCategoriesPresent = [];
    ['Product cost', 'Ad spend'].forEach(function (name) {
      if (hasCostCategory(name)) costCategoriesPresent.push(name); else missingCosts.push(name);
    });

    var collectedTotal = gatewayCollected + codCollected;
    var cashRetained = collectedTotal - refundsPaid - refundsPending;
    var vendorPayableTotal = 0, purchasePaymentsTotal = 0;
    try { vendorPayableTotal = vendorPayables(state).reduce(function (n, v) { return n + Math.max(0, v.payable); }, 0); } catch (e) {}
    (state.purchaseOrders || []).forEach(function (po) { if (po.status !== 'cancelled') purchasePaymentsTotal += (po.amountPaid || 0); });
    var refundPendingList = state.payments.filter(function (p) { return p.status === 'refund_pending'; });
    var oldestRefundAgeDays = refundPendingList.reduce(function (m, p) {
      var age = daysBetween(p.at, state.today); return age === null ? m : Math.max(m, age);
    }, 0);
    var codShortfallTotal = state.orders.reduce(function (n, o) { return n + (o.codShortfall || 0); }, 0);
    return {
      vendorPayableTotal: vendorPayableTotal,
      purchasePaymentsTotal: purchasePaymentsTotal,
      refundsPendingCount: refundPendingList.length,
      oldestRefundAgeDays: oldestRefundAgeDays,
      codShortfallTotal: codShortfallTotal,
      grossOrderValue: grossOrderValue,
      deliveredOrderValue: deliveredOrderValue,
      gatewayCollected: gatewayCollected,
      codCollected: codCollected,
      cashCollected: collectedTotal,
      cashRetained: cashRetained,
      codPendingCourier: codPendingCourier,
      codPendingTotal: codPendingCourier,
      codPendingCount: codRows.length,
      codInTransit: codInTransit,
      codDeliveredUncollected: codDeliveredUncollected,
      codPendingAging: codPendingAging,
      refundsPending: refundsPending,
      refundsPaid: refundsPaid,
      storeCreditIssued: storeCreditOutstanding,
      storeCreditOutstanding: storeCreditOutstanding,
      storeCreditRedeemed: storeCreditRedeemed,
      expensesTotal: expensesTotal,
      collectedTotal: collectedTotal,
      contribution: cashRetained - expensesTotal -
        storeCreditOutstanding - storeCreditRedeemed,
      contributionBasis: 'cash retained less expenses less store credit issued (outstanding + redeemed); credit-settled sales excluded',
      profit: null,
      profitStatus: 'incomplete — per-order product cost, fees and period matching are not recorded, so profit cannot be stated',
      definitions: {
        grossOrderValue: 'Gross order value (non-cancelled orders) — demand only, not collected cash or profit',
        cashCollected: 'Cash actually collected (prepaid paid + COD collected); unpaid COD excluded',
        contribution: 'Cash retained after refunds, expenses and store credit issued — not profit while costs are incomplete'
      },
      missingCosts: missingCosts,
      costCategoriesPresent: costCategoriesPresent,
      // Never 'complete' from category presence alone (a Rs 1 token entry
      // proves nothing): demo has no per-order COGS, so completeness of
      // amounts/coverage cannot be verified here.
      complete: false
    };
  }

  function searchAll(state, q, opts) {
    opts = opts || {};
    var needle = str(q).trim().toLowerCase();
    var empty = { modules: [], orders: [], shipments: [], products: [], customers: [],
      leads: [], returns: [], credits: [], issues: [], reviews: [], posts: [],
      sitePages: [], vendors: [], purchaseOrders: [], staff: [], automations: [],
      templates: [], tasks: [], campaigns: [], chats: [], feedback: [], payments: [], expenses: [], audit: [] };
    var allowed = opts.roleKey ? modulesForRole(opts.roleKey) : null;
    function can(moduleKey) { return !allowed || allowed.indexOf(moduleKey) !== -1; }
    if (!needle) {
      empty.modules = MODULE_DEFS.filter(function (m) { return can(m.key); });
      return empty;
    }
    var digits = needle.replace(/\D/g, '');
    function hit() {
      for (var i = 0; i < arguments.length; i++) {
        if (str(arguments[i]).toLowerCase().indexOf(needle) !== -1) return true;
      }
      return false;
    }
    function phoneHit(phone) {
      if (hit(phone)) return true;
      return digits.length >= 4 && str(phone).replace(/\D/g, '').indexOf(digits) !== -1;
    }
    var customerById = {};
    state.customers.forEach(function (c) { customerById[c.id] = c; });
    var productById = {};
    state.products.forEach(function (p) { productById[p.id] = p; });
    function gate(moduleKey, list) { return can(moduleKey) ? list : []; }
    return {
      modules: MODULE_DEFS.filter(function (m) {
        return can(m.key) && (hit(m.key, m.label, m.group) ||
          m.synonyms.some(function (syn) { return syn.indexOf(needle) !== -1 || needle.indexOf(syn) !== -1; }));
      }),
      orders: gate('orders', state.orders.filter(function (o) {
        var c = customerById[o.customerId] || {};
        var itemNames = (o.items || []).map(function (it) { return it.name; }).join(' ');
        return hit(o.id, o.status, o.channel, o.paymentMethod, o.paymentStatus,
          String(o.total), c.name, itemNames) || phoneHit(c.phone);
      })),
      shipments: gate('shipping', (state.shipments || []).filter(function (sh) {
        return hit(sh.id, sh.orderId, sh.awb, sh.status, sh.ndrReason, sh.courier);
      })),
      products: gate('products', state.products.filter(function (p) {
        return hit(p.id, p.slug, p.name, p.category, p.visible === false ? 'hidden' : 'visible',
          (p.sizes || []).map(function (sz) { return sz.size; }).join(' '));
      })),
      customers: gate('customers', state.customers.filter(function (c) {
        return hit(c.id, c.name, c.city, c.instagramHandle) || phoneHit(c.phone);
      })),
      leads: gate('leads', (state.leads || []).filter(function (l) {
        var p = productById[l.productId] || {};
        return hit(l.id, l.name, l.instagramHandle, l.source, l.status, p.name) || phoneHit(l.phone);
      })),
      returns: gate('returns', (state.returns || []).filter(function (r) {
        return hit(r.id, r.orderId, r.customerId, r.status);
      })),
      credits: gate('returns', (state.credits || []).filter(function (c) {
        return hit(c.id, c.customerId, c.returnId, c.status);
      })),
      issues: gate('support', (state.issues || []).filter(function (i) {
        return hit(i.id, i.title, i.category, i.status, i.orderId, i.customerId);
      })),
      reviews: gate('reviews', (state.reviews || []).filter(function (r) {
        var p = productById[r.productId] || {}, c = customerById[r.customerId] || {};
        return hit(r.id, r.text, r.status, p.name, c.name, String(r.rating || ''));
      })),
      posts: gate('socials', (state.contentPosts || []).filter(function (p) {
        return hit(p.id, p.caption, p.platform, p.format, p.status);
      })),
      sitePages: gate('sitecontent', (state.sitePages || []).concat(state.siteBanners || [])
        .filter(function (p) { return hit(p.id, p.slug, p.title, p.text, p.kind, p.status); })),
      vendors: gate('purchases', (state.vendors || []).filter(function (v) {
        return hit(v.id, v.name, v.city);
      })),
      purchaseOrders: gate('purchases', (state.purchaseOrders || []).filter(function (po) {
        var names = (po.lines || []).map(function (l) {
          return (productById[l.productId] || {}).name || l.productId;
        }).join(' ');
        return hit(po.id, po.vendorId, po.status, names);
      })),
      staff: gate('staff', (state.staff || []).filter(function (m) {
        return hit(m.id, m.name, m.email, m.roleKey, m.status);
      })),
      automations: gate('automations', (state.automations || []).filter(function (a) {
        return hit(a.id, a.key, a.name, a.trigger, a.status);
      })),
      templates: gate('automations', (state.messageTemplates || []).filter(function (t) {
        return hit(t.id, t.name, t.category, t.body);
      })),
      tasks: gate('tasks', (state.tasks || []).filter(function (t) {
        return hit(t.id, t.title, t.status);
      })),
      campaigns: gate('outreach', (state.campaigns || []).filter(function (c) { return hit(c.id, c.name, c.segmentKey, c.status); })),
      chats: gate('inbox', (state.chats || []).filter(function (c) { return hit(c.id, c.channel, (c.messages || []).map(function (x) { return x.text; }).join(' ')); })),
      feedback: gate('reviews', (state.feedback || []).filter(function (f) { return hit(f.id, f.text, f.comment); })),
      payments: gate('finance', (state.payments || []).filter(function (pay) { return hit(pay.id, pay.orderId, pay.method, pay.status); })),
      expenses: gate('finance', (state.expenses || []).filter(function (e) { return hit(e.id, e.label, e.category); })),
      audit: gate('auditlog', (state.audit || []).filter(function (a) { return hit(a.action, a.ref, a.detail, a.actor); }))
    };
  }

  /* ---------------- chart aggregations (pure, computed) ---------------- */
  function seriesDays(state, days) {
    var end = dayNum(state.today);
    var out = [];
    for (var i = days - 1; i >= 0; i--) out.push(dateFromDayNum(end - i));
    return out;
  }
  function salesSeries(state, days) {
    days = isPosInt(days) ? days : 14;
    var buckets = {};
    seriesDays(state, days).forEach(function (d) { buckets[d] = { date: d, value: 0, grossOrderValue: 0, orders: 0 }; });
    state.orders.forEach(function (o) {
      if (o.status === 'cancelled') return;
      var key = str(o.createdAt).slice(0, 10);
      if (buckets[key]) { buckets[key].value += o.total; buckets[key].grossOrderValue += o.total; buckets[key].orders++; }
    });
    return Object.keys(buckets).sort().map(function (k) { return buckets[k]; });
  }
  function collectionSeries(state, days) {
    days = isPosInt(days) ? days : 14;
    var buckets = {};
    seriesDays(state, days).forEach(function (d) { buckets[d] = { date: d, prepaid: 0, cod: 0, total: 0 }; });
    state.payments.forEach(function (pay) {
      var key = str(pay.at).slice(0, 10);
      if (!buckets[key]) return;
      if (pay.method === 'Prepaid' && pay.status === 'paid') buckets[key].prepaid += pay.amount;
      else if (pay.method === 'COD' && pay.status === 'collected') buckets[key].cod += pay.amount;
      else return;
      buckets[key].total = buckets[key].prepaid + buckets[key].cod;
    });
    return Object.keys(buckets).sort().map(function (k) { return buckets[k]; });
  }
  function orderStatusCounts(state) {
    var order = ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'];
    var counts = {};
    order.forEach(function (st) { counts[st] = 0; });
    state.orders.forEach(function (o) { if (counts[o.status] != null) counts[o.status]++; });
    return order.map(function (st) { return { status: st, count: counts[st] }; });
  }
  function channelCounts(state) {
    var map = {};
    state.orders.forEach(function (o) {
      if (o.status === 'cancelled') return;
      var ch = o.channel || 'Website';
      if (!map[ch]) map[ch] = { channel: ch, count: 0, value: 0, grossOrderValue: 0 };
      map[ch].count++; map[ch].value += o.total; map[ch].grossOrderValue += o.total;
    });
    return Object.keys(map).sort().map(function (k) { return map[k]; });
  }
  // A size balance far beyond any plausible catalogue figure (next-highest
  // real size stock is ~120) is a data artefact, not stock to trust: flag
  // it "needs confirmation", keep the recorded figure visible in detail,
  // and exclude it from healthy counts so totals/charts are not distorted.
  // Catalogue data itself is never changed here.
  var STOCK_CONFIRM_THRESHOLD = 1000;
  function stockAnomalies(state) {
    var map = ledgerBalances(state);
    var out = [];
    state.products.forEach(function (p) {
      var sizes = [];
      p.sizes.forEach(function (sz) {
        var a = availFrom(map, p.id, sz.size);
        if (a > STOCK_CONFIRM_THRESHOLD) sizes.push({ size: sz.size, available: a });
      });
      if (sizes.length) out.push({ productId: p.id, name: p.name, visible: p.visible !== false, sizes: sizes });
    });
    return out;
  }

  // Stock health by each visible product's worst (minimum) size available.
  // Product counts only — never total units (catalogue stock artefact).
  // A product whose only signal is an anomalous balance counts as
  // needsConfirmation, never as healthy.
  function stockHealth(state) {
    var map = ledgerBalances(state);
    var flagged = {};
    stockAnomalies(state).forEach(function (a) { flagged[a.productId] = true; });
    var out = 0, low = 0, healthy = 0, needsConfirmation = 0, hidden = 0, lowest = [];
    state.products.forEach(function (p) {
      if (p.visible === false) { hidden++; return; }
      var min = null, worstSize = null;
      p.sizes.forEach(function (sz) {
        var a = availFrom(map, p.id, sz.size);
        if (min === null || a < min) { min = a; worstSize = sz.size; }
      });
      if (min === null) { min = 0; worstSize = null; }
      if (min <= 0) out++;
      else if (min <= 2) low++;
      else if (flagged[p.id]) needsConfirmation++;
      else healthy++;
      if (!flagged[p.id]) lowest.push({ productId: p.id, name: p.name, size: worstSize, available: min });
    });
    lowest.sort(function (a, b) { return a.available - b.available || String(a.name).localeCompare(String(b.name)); });
    return { out: out, low: low, healthy: healthy, needsConfirmation: needsConfirmation, hidden: hidden,
      total: out + low + healthy + needsConfirmation, lowest: lowest.slice(0, 8) };
  }


  /* ================= Expansion: Intelligence / Leads / Socials / CRM /
     Automations / Reviews / Outreach / Support =================
     Every number below is computed from records. Nothing here sends a
     message or publishes a post: unconnected channels only ever produce
     queues, drafts and would-send logs, labelled as such in the UI. */

  var MIN_CELL = 5;
  var SEGMENT_DEFS = [
    ['new', 'New', 'Exactly 1 order, placed in the last 30 days'],
    ['repeat', 'Repeat', '2 or more orders'],
    ['high-value', 'High-value', 'Net collected of ₹3,000 or more'],
    ['champion', 'Champion', 'Repeat + high-value + last order within 90 days'],
    ['at-risk', 'At-risk', 'Repeat or high-value, last order 91–180 days ago'],
    ['lapsed', 'Lapsed', 'Last order more than 180 days ago'],
    ['credit-holder', 'Credit holder', 'Store-credit balance above ₹0'],
    ['return-prone', 'Return-prone', '2+ returns, or returns on half of 2+ orders (internal only)'],
    ['cod-only', 'COD-only', 'Every order paid Cash on Delivery'],
    ['prepaid', 'Prepaid', 'Every order prepaid online']
  ];
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function consentOf(customer) {
    if (!customer) return { whatsapp: false, marketing: false, source: '', date: null, withdrawnDate: null };
    var d = customer.consentDetail || {};
    return {
      whatsapp: d.whatsapp != null ? !!d.whatsapp : !!customer.consent,
      marketing: d.marketing != null ? !!d.marketing : !!customer.consent,
      source: d.source || (customer.consent ? 'Recorded at sign-up' : ''),
      date: d.date || customer.joined || null,
      withdrawnDate: d.withdrawnDate || null
    };
  }
  function recordConsent(state, customerId, input) {
    input = input || {};
    var cust = findById(state.customers, customerId);
    if (!cust) return fail('Customer not found: ' + str(customerId));
    var prev = consentOf(cust);
    var marketing = input.marketing != null ? !!input.marketing : prev.marketing;
    cust.consentDetail = {
      whatsapp: input.whatsapp != null ? !!input.whatsapp : prev.whatsapp,
      marketing: marketing,
      source: capText(input.source, 80) || prev.source || 'Recorded in Admin OS',
      date: state.today,
      withdrawnDate: marketing ? null : (prev.withdrawnDate || state.today)
    };
    cust.consent = marketing;
    audit(state, 'consent_updated', cust.id,
      'Marketing consent ' + (marketing ? 'given' : 'withdrawn') + ' (' + cust.consentDetail.source + ')');
    return { ok: true, customer: cust };
  }
  function optOutCustomer(state, customerId) {
    var r = recordConsent(state, customerId, { marketing: false, whatsapp: false, source: 'Opt-out recorded in Admin OS' });
    if (!r.ok) return r;
    var cancelled = 0;
    (state.automationRuns || []).forEach(function (run) {
      if (run.status === 'queued' && run.customerId === customerId) { run.status = 'cancelled'; cancelled++; }
    });
    audit(state, 'opt_out', customerId, 'Opted out; ' + cancelled + ' queued item(s) cancelled');
    return { ok: true, customer: r.customer, cancelledQueued: cancelled };
  }

  /* ---------- Intelligence (aggregate, consented, min-cell) ---------- */
  function eventsInWindow(state, days, offsetDays) {
    days = isPosInt(days) ? days : 28;
    var end = dayNum(state.today) - (offsetDays || 0);
    var start = end - days + 1;
    return (state.events || []).filter(function (e) {
      var d = dayNum(e.date);
      return d !== null && d >= start && d <= end;
    });
  }
  function sessionSet(events, type) {
    var set = {};
    events.forEach(function (e) { if (!type || e.type === type) set[e.sessionId] = true; });
    return set;
  }
  function funnelSummary(state, days) {
    var ev = eventsInWindow(state, days);
    var sessions = Object.keys(sessionSet(ev, 'session_start')).length;
    var viewed = Object.keys(sessionSet(ev, 'view_item')).length;
    var cart = Object.keys(sessionSet(ev, 'add_to_cart')).length;
    var checkout = Object.keys(sessionSet(ev, 'begin_checkout')).length;
    var purchased = Object.keys(sessionSet(ev, 'purchase')).length;
    var views = ev.filter(function (e) { return e.type === 'view_item'; }).length;
    var whatsapp = ev.filter(function (e) { return e.type === 'whatsapp_click'; }).length;
    function pct(n) { return sessions ? Math.round(1000 * n / sessions) / 10 : 0; }
    return {
      days: isPosInt(days) ? days : 28, sessions: sessions, productViews: views,
      viewedSessions: viewed, cartSessions: cart, checkoutSessions: checkout,
      purchaseSessions: purchased, whatsappClicks: whatsapp,
      conversionPct: pct(purchased),
      steps: [
        { key: 'sessions', label: 'Sessions', count: sessions, pctOfSessions: 100 },
        { key: 'viewed', label: 'Viewed a product', count: viewed, pctOfSessions: pct(viewed) },
        { key: 'cart', label: 'Added to cart', count: cart, pctOfSessions: pct(cart) },
        { key: 'checkout', label: 'Reached checkout', count: checkout, pctOfSessions: pct(checkout) },
        { key: 'purchased', label: 'Purchased', count: purchased, pctOfSessions: pct(purchased) }
      ]
    };
  }
  function intelligenceSummary(state, days) {
    days = isPosInt(days) ? days : 28;
    var cur = funnelSummary(state, days);
    var prevEv = eventsInWindow(state, days, days);
    var prev = {
      sessions: Object.keys(sessionSet(prevEv, 'session_start')).length,
      productViews: prevEv.filter(function (e) { return e.type === 'view_item'; }).length,
      purchases: Object.keys(sessionSet(prevEv, 'purchase')).length
    };
    prev.conversionPct = prev.sessions ? Math.round(1000 * prev.purchases / prev.sessions) / 10 : 0;
    cur.previous = prev;
    cur.deltas = {
      sessions: cur.sessions - prev.sessions,
      productViews: cur.productViews - prev.productViews,
      purchases: cur.purchaseSessions - prev.purchases,
      conversionPct: Math.round(10 * (cur.conversionPct - prev.conversionPct)) / 10
    };
    return cur;
  }
  function topViewedProducts(state, days, limit) {
    var ev = eventsInWindow(state, days);
    var map = {};
    function row(id) {
      if (!map[id]) {
        var p = findProduct(state, id) || {};
        map[id] = { productId: id, name: p.name || id, category: p.category || 'Uncategorised',
          price: p.price || 0, views: 0, sessions: {}, carts: 0, purchases: 0, revenue: 0 };
      }
      return map[id];
    }
    ev.forEach(function (e) {
      if (!e.productId) return;
      var r = row(e.productId);
      if (e.type === 'view_item') { r.views++; r.sessions[e.sessionId] = true; }
      else if (e.type === 'add_to_cart') r.carts++;
      else if (e.type === 'purchase') {
        r.purchases++;
        var order = findById(state.orders, e.orderId);
        if (order && order.status !== 'cancelled') order.items.forEach(function (it) {
          if (it.productId === e.productId) r.revenue += it.qty * it.unitPrice;
        });
      }
    });
    var out = Object.keys(map).map(function (k) {
      var r = map[k];
      r.grossOrderValue = r.revenue; // gross order value, not collected cash/profit
      r.viewSessions = Object.keys(r.sessions).length;
      delete r.sessions;
      r.viewToCartPct = r.views ? Math.round(1000 * r.carts / r.views) / 10 : 0;
      return r;
    }).filter(function (r) { return r.views > 0; });
    out.sort(function (a, b) { return b.views - a.views || b.carts - a.carts || String(a.name).localeCompare(String(b.name)); });
    return limit ? out.slice(0, limit) : out;
  }
  function categoryViews(state, days) {
    var map = {};
    topViewedProducts(state, days).forEach(function (r) {
      var c = map[r.category] || (map[r.category] =
        { category: r.category, views: 0, carts: 0, purchases: 0, revenue: 0, products: 0 });
      c.views += r.views; c.carts += r.carts; c.purchases += r.purchases;
      c.revenue += r.revenue; c.products++;
    });
    return Object.keys(map).map(function (k) { map[k].grossOrderValue = map[k].revenue; return map[k]; })
      .sort(function (a, b) { return b.views - a.views; });
  }
  function searchTerms(state, days) {
    var map = {};
    eventsInWindow(state, days).forEach(function (e) {
      if (e.type !== 'search') return;
      var term = str(e.searchTerm).toLowerCase();
      var r = map[term] || (map[term] = { term: term, searches: 0, zeroResults: 0, sessions: {} });
      r.searches++; r.sessions[e.sessionId] = true;
      if (e.results === 0) r.zeroResults++;
    });
    return Object.keys(map).map(function (k) {
      var r = map[k]; r.sessionCount = Object.keys(r.sessions).length; delete r.sessions; return r;
    }).sort(function (a, b) { return b.searches - a.searches || a.term.localeCompare(b.term); });
  }
  function sourceSummary(state, days) {
    var ev = eventsInWindow(state, days);
    var map = {};
    function row(e) {
      var key = e.source + ' / ' + e.medium;
      return map[key] || (map[key] = { source: e.source, medium: e.medium, key: key,
        sessions: {}, views: 0, whatsappClicks: 0, purchases: 0, revenue: 0 });
    }
    ev.forEach(function (e) {
      var r = row(e);
      if (e.type === 'session_start') r.sessions[e.sessionId] = true;
      else if (e.type === 'view_item') r.views++;
      else if (e.type === 'whatsapp_click') r.whatsappClicks++;
      else if (e.type === 'purchase') {
        r.purchases++;
        var order = findById(state.orders, e.orderId);
        if (order && order.status !== 'cancelled') r.revenue += order.total;
      }
    });
    return Object.keys(map).map(function (k) {
      var r = map[k];
      r.sessionCount = Object.keys(r.sessions).length; delete r.sessions;
      r.grossOrderValue = r.revenue;
      r.conversionPct = r.sessionCount ? Math.round(1000 * r.purchases / r.sessionCount) / 10 : 0;
      return r;
    }).sort(function (a, b) { return b.sessionCount - a.sessionCount; });
  }
  function deviceSummary(state, days) {
    var ev = eventsInWindow(state, days);
    var map = {};
    ev.forEach(function (e) {
      var r = map[e.device] || (map[e.device] =
        { device: e.device, sessions: {}, purchases: 0 });
      if (e.type === 'session_start') r.sessions[e.sessionId] = true;
      if (e.type === 'purchase') r.purchases++;
    });
    var total = Object.keys(sessionSet(ev, 'session_start')).length;
    return Object.keys(map).map(function (k) {
      var r = map[k];
      r.sessionCount = Object.keys(r.sessions).length; delete r.sessions;
      r.sharePct = total ? Math.round(1000 * r.sessionCount / total) / 10 : 0;
      r.conversionPct = r.sessionCount ? Math.round(1000 * r.purchases / r.sessionCount) / 10 : 0;
      return r;
    }).sort(function (a, b) { return b.sessionCount - a.sessionCount; });
  }
  function topJourneys(state, days, limit) {
    var ev = eventsInWindow(state, days);
    var bySession = {};
    ev.forEach(function (e) { (bySession[e.sessionId] = bySession[e.sessionId] || []).push(e); });
    var stepLabel = { view_item_list: 'Category', view_item: 'Product', search: 'Search',
      add_to_cart: 'Cart', begin_checkout: 'Checkout', purchase: 'Purchase',
      whatsapp_click: 'WhatsApp', instagram_click: 'Instagram profile' };
    var sourceLabel = { instagram: 'Instagram', google: 'Google', whatsapp: 'WhatsApp',
      direct: 'Direct', referral: 'Referral' };
    var counts = {};
    Object.keys(bySession).forEach(function (sid) {
      var list = bySession[sid];
      var start = list.filter(function (e) { return e.type === 'session_start'; })[0];
      if (!start) return;
      var path = [sourceLabel[start.source] || start.source];
      list.forEach(function (e) {
        var label = stepLabel[e.type];
        if (label && path[path.length - 1] !== label) path.push(label);
      });
      var key = path.join(' → ');
      counts[key] = (counts[key] || 0) + 1;
    });
    var all = Object.keys(counts).map(function (k) { return { path: k, sessions: counts[k] }; })
      .sort(function (a, b) { return b.sessions - a.sessions || a.path.localeCompare(b.path); });
    var shown = all.filter(function (r) { return r.sessions >= MIN_CELL; });
    var suppressed = all.filter(function (r) { return r.sessions < MIN_CELL; });
    return {
      journeys: limit ? shown.slice(0, limit) : shown,
      suppressedPatterns: suppressed.length,
      suppressedSessions: suppressed.reduce(function (n, r) { return n + r.sessions; }, 0),
      minCell: MIN_CELL
    };
  }
  function dailySessions(state, days) {
    days = isPosInt(days) ? days : 28;
    var buckets = {};
    seriesDays(state, days).forEach(function (d) { buckets[d] = { date: d, sessions: {}, purchases: 0 }; });
    eventsInWindow(state, days).forEach(function (e) {
      if (!buckets[e.date]) return;
      if (e.type === 'session_start') buckets[e.date].sessions[e.sessionId] = true;
      if (e.type === 'purchase') buckets[e.date].purchases++;
    });
    return Object.keys(buckets).sort().map(function (k) {
      return { date: k, sessions: Object.keys(buckets[k].sessions).length, purchases: buckets[k].purchases };
    });
  }

  /* ---------- Leads ---------- */
  var LEAD_SOURCES = ['instagram', 'whatsapp', 'google', 'website', 'referral', 'walk-in', 'other'];
  var LEAD_TRANSITIONS = {
    'new': ['contacted', 'lost'],
    'contacted': ['qualified', 'follow-up', 'lost'],
    'qualified': ['follow-up', 'converted', 'lost'],
    'follow-up': ['contacted', 'qualified', 'converted', 'lost'],
    'converted': [],
    'lost': ['new']
  };
  function leadDuplicates(state, candidate) {
    var phone = str(candidate.phone).replace(/\D/g, '');
    var handle = str(candidate.instagramHandle).toLowerCase().replace(/^@/, '');
    var hits = [];
    (state.leads || []).forEach(function (l) {
      if (candidate.id && l.id === candidate.id) return;
      if ((phone && str(l.phone).replace(/\D/g, '') === phone) ||
          (handle && str(l.instagramHandle).toLowerCase().replace(/^@/, '') === handle)) {
        hits.push({ kind: 'lead', id: l.id, name: l.name || l.instagramHandle || l.id });
      }
    });
    state.customers.forEach(function (c) {
      if (phone && str(c.phone).replace(/\D/g, '') === phone) {
        hits.push({ kind: 'customer', id: c.id, name: c.name });
      }
    });
    return hits;
  }
  function addLead(state, input) {
    input = input || {};
    var source = str(input.source).toLowerCase();
    if (LEAD_SOURCES.indexOf(source) === -1) return fail('Lead source must be one of: ' + LEAD_SOURCES.join(', ') + '.');
    var name = capText(input.name, 80), phone = capText(input.phone, 24),
      handle = capText(input.instagramHandle, 60);
    if (!name && !phone && !handle) return fail('A lead needs a name, phone or Instagram handle.');
    if (input.productId && !findProduct(state, input.productId)) return fail('Product not found: ' + str(input.productId));
    var leadAssigneeCheck = resolveAssignee(state,
      input.assignedTo != null ? input.assignedTo : input.assignee);
    if (!leadAssigneeCheck.ok) return leadAssigneeCheck;
    var lead = {
      id: 'LEAD-' + (++state.seq.lead), createdDate: state.today, name: name, phone: phone,
      instagramHandle: handle, source: source, medium: capText(input.medium, 40),
      campaign: capText(input.campaign, 60), content: capText(input.content, 60),
      firstTouch: { source: source, medium: capText(input.medium, 40), campaign: capText(input.campaign, 60), date: state.today },
      lastTouch: { source: source, medium: capText(input.medium, 40), campaign: capText(input.campaign, 60), date: state.today },
      productId: input.productId || null, sizeInterest: capText(input.sizeInterest, 20),
      message: capText(input.message, 500), status: 'new', lostReason: null,
      owner: capText(input.owner, 60) || 'Store team',
      nextFollowUpDate: input.nextFollowUpDate || null, firstResponseDate: null,
      customerId: null, orderId: null,
      consent: { whatsapp: !!input.whatsappConsent, marketing: !!input.marketingConsent,
        source: capText(input.consentSource, 80) || 'Recorded when the lead was created', date: state.today }
    };
    stampCreated(state, lead, input);
    var leadAssignee = resolveAssignee(state,
      input.assignedTo != null ? input.assignedTo : input.assignee);
    if (!leadAssignee.ok) return leadAssignee;
    applyAssignment(state, lead, leadAssignee, input);
    if (leadAssignee.name) lead.owner = leadAssignee.name;
    var duplicates = leadDuplicates(state, lead);
    state.leads.push(lead);
    if (lead.nextFollowUpDate) {
      var t = addTask(state, { title: 'Follow up lead ' + (lead.name || lead.id), due: lead.nextFollowUpDate });
      if (t.ok) t.task.leadId = lead.id;
    }
    audit(state, 'lead_created', lead.id, 'Lead from ' + source);
    return { ok: true, lead: lead, duplicateWarning: duplicates };
  }
  function transitionLead(state, leadId, to, opts) {
    opts = opts || {};
    var lead = findById(state.leads || [], leadId);
    if (!lead) return fail('Lead not found: ' + str(leadId));
    var allowed = LEAD_TRANSITIONS[lead.status] || [];
    if (allowed.indexOf(to) === -1) {
      return fail('Lead cannot move from ' + lead.status + ' to ' + to + '.');
    }
    if (to === 'lost' && !capText(opts.lostReason, 60)) return fail('Marking a lead lost needs a reason.');
    var customerId = opts.customerId || lead.customerId;
    if (to === 'converted') {
      if (!customerId || !findById(state.customers, customerId)) {
        return fail('Converting a lead needs a linked customer.');
      }
      if (opts.orderId) {
        var convOrder = findById(state.orders, opts.orderId);
        if (!convOrder) return fail('Order not found: ' + str(opts.orderId));
        if (convOrder.customerId !== customerId) return fail('That order belongs to a different customer and cannot be linked to this lead.');
        var alreadyLinked = (state.leads || []).some(function (l) { return l.id !== lead.id && l.orderId === opts.orderId && l.status === 'converted'; });
        if (alreadyLinked) return fail('That order is already linked to another converted lead.');
      }
    }
    if (lead.status === 'new' && to === 'contacted' && !lead.firstResponseDate) {
      lead.firstResponseDate = state.today;
    }
    lead.status = to;
    if (to === 'lost') lead.lostReason = capText(opts.lostReason, 60);
    if (to === 'new') lead.lostReason = null;
    if (to === 'converted') { lead.customerId = customerId; if (opts.orderId) lead.orderId = opts.orderId; }
    if (opts.nextFollowUpDate) {
      lead.nextFollowUpDate = opts.nextFollowUpDate;
      var t = addTask(state, { title: 'Follow up lead ' + (lead.name || lead.id), due: opts.nextFollowUpDate });
      if (t.ok) t.task.leadId = lead.id;
    }
    touchStatus(state, lead, opts);
    audit(state, 'lead_' + to, lead.id, 'Lead moved to ' + to);
    return { ok: true, lead: lead };
  }
  function leadPipelineCounts(state) {
    var counts = { 'new': 0, 'contacted': 0, 'qualified': 0, 'follow-up': 0, 'converted': 0, 'lost': 0, total: 0 };
    (state.leads || []).forEach(function (l) {
      if (counts[l.status] != null) counts[l.status]++;
      counts.total++;
    });
    return counts;
  }
  function leadSourceSummary(state) {
    var map = {};
    (state.leads || []).forEach(function (l) {
      var r = map[l.source] || (map[l.source] = { source: l.source, leads: 0, contacted: 0,
        converted: 0, orders: 0, revenue: 0, responseDays: [] });
      r.leads++;
      if (l.status !== 'new') r.contacted++;
      if (l.firstResponseDate) {
        var d = daysBetween(l.createdDate, l.firstResponseDate);
        if (d !== null) r.responseDays.push(d);
      }
      if (l.status === 'converted') {
        r.converted++;
        var order = l.orderId ? findById(state.orders, l.orderId) : null;
        if (order && order.status !== 'cancelled') { r.orders++; r.revenue += order.total; }
      }
    });
    return Object.keys(map).map(function (k) {
      var r = map[k];
      r.contactedPct = r.leads ? Math.round(1000 * r.contacted / r.leads) / 10 : 0;
      r.convertedPct = r.leads ? Math.round(1000 * r.converted / r.leads) / 10 : 0;
      var sorted = r.responseDays.slice().sort(function (a, b) { return a - b; });
      r.grossOrderValue = r.revenue;
      r.medianFirstResponseDays = sorted.length
        ? sorted[Math.floor(sorted.length / 2)] : null;
      delete r.responseDays;
      return r;
    }).sort(function (a, b) { return b.leads - a.leads; });
  }
  function staleLeads(state) {
    return (state.leads || []).filter(function (l) {
      if (l.status === 'new') {
        var age = daysBetween(l.createdDate, state.today);
        return age !== null && age > 1;
      }
      return false;
    });
  }
  function leadFollowUpsDue(state) {
    return (state.leads || []).filter(function (l) {
      return ['contacted', 'qualified', 'follow-up'].indexOf(l.status) !== -1 &&
        l.nextFollowUpDate && l.nextFollowUpDate <= state.today;
    });
  }
  function leadScore(state, lead) {
    var score = 0, reasons = [];
    if (lead.productId) { score += 25; reasons.push('Asked about a specific product (+25)'); }
    if (lead.sizeInterest) { score += 15; reasons.push('Shared a size (+15)'); }
    if (lead.phone) { score += 20; reasons.push('Shared a phone number (+20)'); }
    if (lead.consent && lead.consent.whatsapp) { score += 15; reasons.push('WhatsApp consent recorded (+15)'); }
    if (lead.status === 'qualified') { score += 25; reasons.push('Qualified by the team (+25)'); }
    else if (lead.status === 'follow-up') { score += 10; reasons.push('In follow-up (+10)'); }
    var age = daysBetween(lead.createdDate, state.today);
    if (age !== null && age > 7 && lead.status === 'new') { score -= 20; reasons.push('Waiting over 7 days (−20)'); }
    return { score: Math.max(0, Math.min(100, score)), reasons: reasons };
  }

  /* ---------- Socials ---------- */
  var POST_TRANSITIONS = {
    'idea': ['draft', 'archived'],
    'draft': ['in-review', 'archived'],
    'in-review': ['approved', 'draft', 'archived'],
    'approved': ['scheduled', 'draft', 'archived'],
    'scheduled': ['published', 'approved', 'archived'],
    'published': ['archived'],
    'archived': ['draft']
  };
  function transitionPost(state, postId, to, opts) {
    opts = opts || {};
    var post = findById(state.contentPosts || [], postId);
    if (!post) return fail('Content item not found: ' + str(postId));
    var allowed = POST_TRANSITIONS[post.status] || [];
    if (allowed.indexOf(to) === -1) {
      return fail('Content cannot move from ' + post.status + ' to ' + to +
        (to === 'scheduled' ? ' — approval is required before scheduling.' : '.'));
    }
    if (to === 'scheduled' && !(opts.scheduledDate || post.scheduledDate)) {
      return fail('Scheduling needs a date.');
    }
    if (to === 'published' && !opts.manual) {
      return fail('Nothing is published from here until Meta is connected. Mark it as published manually only if it was posted outside this system.');
    }
    post.status = to;
    if (to === 'approved') { post.approvedBy = capText(opts.approvedBy, 60) || 'Store owner'; post.approvalDate = state.today; }
    if (to === 'scheduled' && opts.scheduledDate) post.scheduledDate = opts.scheduledDate;
    if (to === 'published') { post.publishedDate = state.today; post.publishedManually = true; }
    audit(state, 'post_' + to, post.id, 'Content moved to ' + to);
    return { ok: true, post: post };
  }
  function addPost(state, input) {
    input = input || {};
    var caption = capText(input.caption, 600);
    if (!caption) return fail('Content needs a caption or working title.');
    if (input.productId && !findProduct(state, input.productId)) return fail('Product not found: ' + str(input.productId));
    var post = {
      id: 'POST-' + (++state.seq.post), platform: input.platform === 'facebook' ? 'facebook' : 'instagram',
      format: ['reel', 'post', 'carousel', 'story'].indexOf(input.format) !== -1 ? input.format : 'post',
      status: 'draft', caption: caption, hashtags: capText(input.hashtags, 200),
      productId: input.productId || null, assetNote: capText(input.assetNote, 200) || 'Real product photo to be selected',
      scheduledDate: input.scheduledDate || null, publishedDate: null, publishedManually: false,
      owner: capText(input.owner, 60) || 'Store team', approvedBy: null, approvalDate: null,
      metrics: null, metricsSource: 'sample'
    };
    state.contentPosts.push(post);
    audit(state, 'post_created', post.id, 'Draft content created');
    return { ok: true, post: post };
  }
  function postAttribution(state, postId) {
    var leads = (state.leads || []).filter(function (l) { return l.content === postId; });
    var converted = leads.filter(function (l) { return l.status === 'converted'; });
    var revenue = 0, orders = 0;
    converted.forEach(function (l) {
      var order = l.orderId ? findById(state.orders, l.orderId) : null;
      if (order && order.status !== 'cancelled') { orders++; revenue += order.total; }
    });
    return { postId: postId, leads: leads.length, converted: converted.length, orders: orders,
      revenue: revenue, grossOrderValue: revenue };
  }
  function postPerformance(state) {
    var published = (state.contentPosts || []).filter(function (p) {
      return p.status === 'published' && p.metrics;
    });
    var rows = published.map(function (p) {
      var m = p.metrics;
      var attr = postAttribution(state, p.id);
      return { postId: p.id, platform: p.platform, format: p.format, caption: p.caption,
        productId: p.productId, publishedDate: p.publishedDate, metrics: m,
        engagementRatePct: m.reach ? Math.round(1000 * (m.likes + m.comments + m.saves + m.shares) / m.reach) / 10 : 0,
        savesRatePct: m.reach ? Math.round(1000 * m.saves / m.reach) / 10 : 0,
        leads: attr.leads, orders: attr.orders, revenue: attr.revenue, grossOrderValue: attr.revenue, demo: !!p.demo, metricsSource: p.metricsSource || null };
    }).sort(function (a, b) { return b.metrics.reach - a.metrics.reach; });
    var byFormat = {};
    rows.forEach(function (r) {
      var f = byFormat[r.format] || (byFormat[r.format] =
        { format: r.format, posts: 0, reach: 0, linkClicks: 0, leads: 0, revenue: 0 });
      f.posts++; f.reach += r.metrics.reach; f.linkClicks += r.metrics.linkClicks;
      f.leads += r.leads; f.revenue += r.revenue;
    });
    return { rows: rows, byFormat: Object.keys(byFormat).map(function (k) {
      byFormat[k].grossOrderValue = byFormat[k].revenue; return byFormat[k]; }) };
  }
  function contentCalendar(state) {
    var posts = (state.contentPosts || []).slice().sort(function (a, b) {
      var da = a.scheduledDate || a.publishedDate || '9999-12-31';
      var db = b.scheduledDate || b.publishedDate || '9999-12-31';
      return da < db ? -1 : da > db ? 1 : String(a.id).localeCompare(String(b.id));
    });
    var in7 = posts.filter(function (p) {
      return p.status === 'scheduled' && p.scheduledDate &&
        p.scheduledDate >= state.today && p.scheduledDate <= addDays(state.today, 7);
    });
    var counts = {};
    posts.forEach(function (p) { counts[p.status] = (counts[p.status] || 0) + 1; });
    return { posts: posts, scheduledNext7Days: in7.length, gapNext7Days: in7.length === 0, counts: counts };
  }

  /* ---------- CRM 360 + segments ---------- */
  function customerOrdersOf(state, customerId) {
    return state.orders.filter(function (o) { return o.customerId === customerId && o.status !== 'cancelled'; });
  }
  function customerSegments(state) {
    var byCustomer = {}, counts = {}, revenue = {};
    SEGMENT_DEFS.forEach(function (d) { counts[d[0]] = 0; revenue[d[0]] = 0; });
    state.customers.forEach(function (c) {
      var orders = customerOrdersOf(state, c.id);
      var summary = customerSummary(state, c.id);
      var netCollected = summary.netSpent;
      var last = orders.reduce(function (m, o) {
        var d = str(o.createdAt).slice(0, 10);
        return d > m ? d : m;
      }, '');
      var lastAge = last ? daysBetween(last, state.today) : null;
      var returns = state.returns.filter(function (r) { return r.customerId === c.id; }).length;
      var segs = [];
      if (orders.length === 1 && lastAge !== null && lastAge <= 30) segs.push('new');
      if (orders.length >= 2) segs.push('repeat');
      if (netCollected >= 3000) segs.push('high-value');
      if (segs.indexOf('repeat') !== -1 && segs.indexOf('high-value') !== -1 &&
          lastAge !== null && lastAge <= 90) segs.push('champion');
      if ((segs.indexOf('repeat') !== -1 || segs.indexOf('high-value') !== -1) &&
          lastAge !== null && lastAge >= 91 && lastAge <= 180) segs.push('at-risk');
      if (lastAge !== null && lastAge > 180) segs.push('lapsed');
      if (customerCreditBalance(state, c.id) > 0) segs.push('credit-holder');
      if (returns >= 2 || (orders.length >= 2 && returns / orders.length >= 0.5)) segs.push('return-prone');
      if (orders.length && orders.every(function (o) { return o.paymentMethod === 'COD'; })) segs.push('cod-only');
      if (orders.length && orders.every(function (o) { return o.paymentMethod === 'Prepaid'; })) segs.push('prepaid');
      byCustomer[c.id] = segs;
      segs.forEach(function (k) { counts[k]++; revenue[k] += summary.netSpent; });
    });
    return {
      byCustomer: byCustomer, counts: counts,
      summary: SEGMENT_DEFS.map(function (d) {
        return { key: d[0], label: d[1], rule: d[2], count: counts[d[0]],
          collectedRevenue: revenue[d[0]], netRetained: revenue[d[0]],
          customerIds: state.customers.filter(function (c) {
            return byCustomer[c.id].indexOf(d[0]) !== -1;
          }).map(function (c) { return c.id; }) };
      })
    };
  }
  function segmentSummary(state) { return customerSegments(state).summary; }
  function consentSummary(state) {
    var out = { customers: state.customers.length, whatsapp: 0, marketing: 0, withdrawn: 0, noConsent: 0 };
    state.customers.forEach(function (c) {
      var d = consentOf(c);
      if (d.whatsapp) out.whatsapp++;
      if (d.marketing) out.marketing++; else out.noConsent++;
      if (d.withdrawnDate) out.withdrawn++;
    });
    return out;
  }
  function campaignAudience(state, segmentKey) {
    var segs = customerSegments(state);
    var memberIds = segmentKey === 'all-customers'
      ? state.customers.map(function (c) { return c.id; })
      : ((segs.summary.filter(function (s) { return s.key === segmentKey; })[0] || {}).customerIds || []);
    var recentCampaigns = {};
    (state.campaigns || []).forEach(function (camp) {
      var when = camp.scheduledDate || camp.createdDate;
      var age = when ? daysBetween(when, state.today) : null;
      if (age === null || age < 0 || age > 30) return;
      (camp.audienceIds || []).forEach(function (id) {
        recentCampaigns[id] = (recentCampaigns[id] || 0) + 1;
      });
    });
    var eligible = [], excludedNoConsent = 0, excludedWithdrawn = 0, excludedFrequency = 0;
    memberIds.forEach(function (id) {
      var cust = findById(state.customers, id);
      var d = consentOf(cust);
      if (d.withdrawnDate && !d.marketing) excludedWithdrawn++;
      else if (!d.marketing) excludedNoConsent++;
      else if ((recentCampaigns[id] || 0) > 2) excludedFrequency++;
      else eligible.push(id);
    });
    return { segmentKey: segmentKey, segmentSize: memberIds.length, eligible: eligible,
      eligibleCount: eligible.length, excludedNoConsent: excludedNoConsent,
      excludedWithdrawn: excludedWithdrawn, excludedFrequency: excludedFrequency };
  }
  function customerTimeline(state, customerId) {
    var cust = findById(state.customers, customerId);
    if (!cust) return [];
    var out = [];
    function push(date, type, title, detail, refId) {
      if (date) out.push({ date: str(date).slice(0, 10), type: type, title: title, detail: detail || '', refId: refId || '' });
    }
    var consent = consentOf(cust);
    push(cust.joined, 'customer', 'Customer record created',
      'Source: ' + (cust.leadSource || 'Not recorded'), cust.id);
    push(consent.date, 'consent', consent.marketing ? 'Marketing consent recorded' : 'Marketing consent not given',
      consent.source, cust.id);
    if (consent.withdrawnDate) push(consent.withdrawnDate, 'consent', 'Marketing consent withdrawn', consent.source, cust.id);
    state.orders.filter(function (o) { return o.customerId === customerId; }).forEach(function (o) {
      push(o.createdAt, 'order', 'Order ' + o.id + ' placed',
        o.channel + ' · ' + o.paymentMethod + ' · ₹' + o.total + ' · ' + o.status, o.id);
      (o.timeline || []).forEach(function (t) {
        if (t.event && t.event !== 'Order created') push(t.at, 'order', o.id + ': ' + t.event, '', o.id);
      });
    });
    state.payments.filter(function (p) { return p.customerId === customerId; }).forEach(function (p) {
      push(p.at, 'payment', 'Payment ' + p.id, p.method + ' · ' + p.status + ' · ₹' + p.amount + ' · order ' + p.orderId, p.id);
    });
    state.returns.filter(function (r) { return r.customerId === customerId; }).forEach(function (r) {
      push(r.requestedAt, 'return', 'Return ' + r.id + ' requested',
        'Order ' + r.orderId + ' · ' + r.status, r.id);
    });
    state.credits.filter(function (c) { return c.customerId === customerId; }).forEach(function (c) {
      push(c.issuedAt || c.createdAt, 'credit', 'Store credit ' + c.id + ' issued',
        '₹' + c.amount + ' · balance ₹' + creditBalanceOf(state, c), c.id);
    });
    state.chats.filter(function (ch) { return ch.customerId === customerId; }).forEach(function (ch) {
      var last = (ch.messages || []).slice(-1)[0];
      push(last && last.at, 'chat', ch.channel + ' conversation',
        last ? str(last.text).slice(0, 120) : '', ch.id);
    });
    (state.leads || []).filter(function (l) { return l.customerId === customerId; }).forEach(function (l) {
      push(l.createdDate, 'lead', 'Lead ' + l.id + ' from ' + l.source,
        (l.message || '') + (l.orderId ? ' · converted to ' + l.orderId : ''), l.id);
    });
    (state.customerNotes || []).filter(function (n) { return n.customerId === customerId; }).forEach(function (n) {
      push(n.date, 'note', 'Note by ' + (n.author || 'Store team'), n.text, n.id);
    });
    (state.issues || []).filter(function (i) { return i.customerId === customerId; }).forEach(function (i) {
      push(i.createdDate, 'issue', 'Support issue ' + i.id + ' (' + i.category + ')',
        i.title + ' · ' + i.status, i.id);
    });
    (state.reviews || []).filter(function (r) { return r.customerId === customerId; }).forEach(function (r) {
      push(r.receivedDate || r.requestedDate, 'review', 'Review ' + r.rating + '/5',
        r.text || r.status, r.id);
    });
    state.tasks.filter(function (t) { return t.customerId === customerId; }).forEach(function (t) {
      push(t.createdAt || t.due, 'task', 'Follow-up task', t.title + ' · due ' + t.due, t.id);
    });
    out.sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1 :
        String(a.type + a.refId).localeCompare(String(b.type + b.refId));
    });
    return out;
  }
  function addCustomerNote(state, customerId, text, author) {
    if (!findById(state.customers, customerId)) return fail('Customer not found: ' + str(customerId));
    var body = capText(text, 500);
    if (!body) return fail('Note text is required.');
    var note = { id: 'NOTE-' + (++state.seq.note), customerId: customerId, date: state.today,
      author: capText(author, 60) || 'Store team', text: body };
    state.customerNotes.push(note);
    audit(state, 'customer_note', customerId, 'Note added');
    return { ok: true, note: note };
  }
  function customer360(state, customerId) {
    var cust = findById(state.customers, customerId);
    if (!cust) return null;
    var orders = customerOrdersOf(state, customerId);
    var summary = customerSummary(state, customerId);
    var returns = state.returns.filter(function (r) { return r.customerId === customerId; });
    var sizes = {};
    orders.forEach(function (o) {
      o.items.forEach(function (it) {
        var p = findProduct(state, it.productId) || {};
        var key = (p.category || 'Uncategorised') + ': ' + it.size;
        sizes[key] = (sizes[key] || 0) + it.qty;
      });
    });
    var lead = (state.leads || []).filter(function (l) { return l.customerId === customerId; })[0] || null;
    return {
      customer: cust, consent: consentOf(cust), summary: summary,
      ordersCount: orders.length,
      openOrders: orders.filter(function (o) { return ['new', 'confirmed', 'packed', 'shipped'].indexOf(o.status) !== -1; }).length,
      returnsCount: returns.length,
      returnRatePct: orders.length ? Math.round(1000 * returns.length / orders.length) / 10 : 0,
      aov: orders.length ? Math.round(orders.reduce(function (n, o) { return n + o.total; }, 0) / orders.length) : 0,
      lastOrderDate: orders.reduce(function (m, o) {
        var d = str(o.createdAt).slice(0, 10); return d > m ? d : m;
      }, '') || null,
      creditBalance: customerCreditBalance(state, customerId),
      segments: customerSegments(state).byCustomer[customerId] || [],
      sizesBought: Object.keys(sizes).sort().map(function (k) { return { label: k, qty: sizes[k] }; }),
      leadSource: lead ? lead.source : (cust.leadSource || null),
      timeline: customerTimeline(state, customerId)
    };
  }

  /* ---------- Automations centre ---------- */
  function automationEffectiveStatus(state, automation) {
    if (state.messagingPaused && automation.channel === 'whatsapp') return 'paused-by-kill-switch';
    return automation.status;
  }
  function toggleAutomation(state, automationId, on) {
    var a = findById(state.automations || [], automationId);
    if (!a) return fail('Automation not found: ' + str(automationId));
    a.status = on ? 'on' : 'off';
    audit(state, 'automation_' + a.status, a.id, a.name + ' switched ' + a.status);
    return { ok: true, automation: a };
  }
  function setMessagingPaused(state, paused) {
    state.messagingPaused = !!paused;
    var cancelled = 0;
    if (paused) {
      (state.automationRuns || []).forEach(function (run) {
        if (run.status === 'queued') { run.status = 'cancelled'; cancelled++; }
      });
    }
    audit(state, paused ? 'messaging_paused' : 'messaging_resumed', 'automations',
      paused ? 'All customer messaging paused; ' + cancelled + ' queued item(s) cancelled'
        : 'Customer messaging resumed');
    return { ok: true, paused: state.messagingPaused, cancelledQueued: cancelled };
  }
  function evaluateAutomation(state, automation) {
    var audience = 0, eligible = 0, excluded = 0, result = '';
    function consentSplit(customerIds) {
      audience = customerIds.length;
      customerIds.forEach(function (id) {
        if (consentOf(findById(state.customers, id)).marketing) eligible++;
        else excluded++;
      });
    }
    switch (automation.key) {
      case 'cod-verification': {
        var cod = state.orders.filter(function (o) {
          return o.paymentMethod === 'COD' && !o.codVerified &&
            ['new', 'confirmed', 'packed'].indexOf(o.status) !== -1;
        });
        var codCust = {}; cod.forEach(function (o) { codCust[o.customerId] = true; });
        audience = Object.keys(codCust).length;
        eligible = Object.keys(codCust).filter(function (id) { return consentOf(findById(state.customers, id)).whatsapp; }).length;
        excluded = audience - eligible;
        result = cod.length + ' COD order(s) waiting for verification (' + eligible + ' customer(s) with WhatsApp consent)';
        break;
      }
      case 'shipping-updates': {
        var shipped = state.orders.filter(function (o) {
          return ['shipped', 'delivered'].indexOf(o.status) !== -1;
        });
        var shipCust = {}; shipped.forEach(function (o) { shipCust[o.customerId] = true; });
        audience = Object.keys(shipCust).length;
        eligible = Object.keys(shipCust).filter(function (id) { return consentOf(findById(state.customers, id)).whatsapp; }).length;
        excluded = audience - eligible;
        result = shipped.length + ' order(s) at shipped/delivered stage (' + eligible + ' customer(s) with WhatsApp consent)';
        break;
      }
      case 'abandoned-cart': {
        var ev = eventsInWindow(state, 28);
        var checkoutSessions = sessionSet(ev, 'begin_checkout');
        var purchaseSessions = sessionSet(ev, 'purchase');
        var abandoned = Object.keys(checkoutSessions).filter(function (s) { return !purchaseSessions[s]; });
        audience = abandoned.length; eligible = 0; excluded = abandoned.length;
        result = abandoned.length + ' checkout session(s) without purchase; none can be contacted without identity and consent';
        break;
      }
      case 'review-request': {
        var delivered = state.orders.filter(function (o) {
          return o.status === 'delivered' && o.deliveredAt &&
            daysBetween(o.deliveredAt, state.today) >= 7 &&
            !(state.reviews || []).some(function (r) { return r.orderId === o.id; });
        });
        consentSplit(delivered.map(function (o) { return o.customerId; }));
        result = eligible + ' delivered order(s) ready for a review request';
        break;
      }
      case 'feedback-check': {
        var recent = state.orders.filter(function (o) {
          if (o.status !== 'delivered' || !o.deliveredAt) return false;
          var age = daysBetween(o.deliveredAt, state.today);
          return age >= 2 && age <= 10;
        });
        consentSplit(recent.map(function (o) { return o.customerId; }));
        result = eligible + ' recent delivery(ies) ready for a feedback check';
        break;
      }
      case 'win-back': {
        var aud = campaignAudience(state, 'at-risk');
        var lapsed = campaignAudience(state, 'lapsed');
        audience = aud.segmentSize + lapsed.segmentSize;
        eligible = aud.eligibleCount + lapsed.eligibleCount;
        excluded = audience - eligible;
        result = eligible + ' at-risk/lapsed customer(s) can be contacted with consent';
        break;
      }
      case 'stock-alert': {
        var health = stockHealth(state);
        audience = health.out + health.low; eligible = audience;
        result = audience + ' product(s) out of stock or low';
        break;
      }
      case 'back-in-stock': {
        var waiting = (state.waitlist || []).filter(function (w) { return w.status === 'waiting'; });
        audience = waiting.length;
        waiting.forEach(function (w) {
          if (w.consent) eligible++; else excluded++;
        });
        result = waiting.length + ' waitlist entr(ies) waiting for stock';
        break;
      }
      case 'lead-follow-up': {
        var dueLeads = staleLeads(state).concat(leadFollowUpsDue(state));
        var due = dueLeads.length;
        audience = due;
        eligible = dueLeads.filter(function (l) { return l.consent && l.consent.whatsapp; }).length;
        excluded = audience - eligible;
        result = due + ' lead(s) need follow-up now';
        break;
      }
      case 'payment-watch': {
        var exceptions = paymentExceptionOrders(state);
        audience = exceptions.length; eligible = exceptions.length;
        result = exceptions.length + ' payment exception(s) need attention';
        break;
      }
      default:
        result = 'No records matched';
    }
    return { audienceCount: audience, eligibleCount: eligible,
      excludedNoConsent: excluded, result: result };
  }
  function runAutomation(state, automationId) {
    var a = findById(state.automations || [], automationId);
    if (!a) return fail('Automation not found: ' + str(automationId));
    var effective = automationEffectiveStatus(state, a);
    if (effective === 'paused-by-kill-switch') {
      return fail('Customer messaging is paused. Resume it before running this check.');
    }
    if (a.status !== 'on') return fail(a.name + ' is switched off.');
    var evalResult = evaluateAutomation(state, a);
    var run = {
      id: 'RUN-' + (++state.seq.run), automationId: a.id, date: state.today,
      triggerRef: a.key, audienceCount: evalResult.audienceCount,
      eligibleCount: evalResult.eligibleCount, excludedNoConsent: evalResult.excludedNoConsent,
      action: a.channel === 'internal' ? 'alert' : 'would-send',
      status: 'logged', result: evalResult.result
    };
    state.automationRuns.push(run);
    a.lastRunDate = state.today;
    audit(state, 'automation_run', a.id, a.name + ': ' + evalResult.result + ' (nothing sent)');
    return { ok: true, run: run };
  }
  function automationSummary(state) {
    var runs = state.automationRuns || [];
    return {
      total: (state.automations || []).length,
      on: (state.automations || []).filter(function (a) { return automationEffectiveStatus(state, a) === 'on'; }).length,
      off: (state.automations || []).filter(function (a) { return a.status === 'off'; }).length,
      paused: (state.automations || []).filter(function (a) {
        return automationEffectiveStatus(state, a) === 'paused-by-kill-switch';
      }).length,
      messagingPaused: !!state.messagingPaused,
      runs: runs.length,
      queued: runs.filter(function (r) { return r.status === 'queued'; }).length,
      wouldSend: runs.filter(function (r) { return r.action === 'would-send' && r.status === 'logged'; })
        .reduce(function (n, r) { return n + r.eligibleCount; }, 0)
    };
  }

  /* ---------- Reviews & feedback ---------- */
  function reviewSummary(state) {
    var reviews = state.reviews || [];
    var published = reviews.filter(function (r) {
      return r.status === 'published' || r.status === 'responded';
    });
    var distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    published.forEach(function (r) { if (distribution[r.rating] != null) distribution[r.rating]++; });
    var fit = {};
    published.forEach(function (r) {
      if (!r.fitFeedback) return;
      var f = fit[r.productId] || (fit[r.productId] =
        { productId: r.productId, name: (findProduct(state, r.productId) || {}).name || r.productId,
          'runs-small': 0, 'true-to-size': 0, 'runs-large': 0, total: 0 });
      if (f[r.fitFeedback] != null) { f[r.fitFeedback]++; f.total++; }
    });
    var requestEligible = state.orders.filter(function (o) {
      return o.status === 'delivered' && o.deliveredAt &&
        daysBetween(o.deliveredAt, state.today) >= 7 &&
        !reviews.some(function (r) { return r.orderId === o.id; });
    });
    // Review requests go only to consented customers: non-consented orders
    // are excluded from the queue and reported separately, never counted in it.
    var requestQueue = requestEligible.filter(function (o) {
      return consentOf(findById(state.customers, o.customerId)).marketing;
    });
    var requestExcludedNoConsent = requestEligible.length - requestQueue.length;
    return {
      total: reviews.length, published: published.length,
      averageRating: published.length
        ? Math.round(10 * published.reduce(function (n, r) { return n + r.rating; }, 0) / published.length) / 10
        : null,
      distribution: distribution,
      moderationQueue: reviews.filter(function (r) { return r.status === 'received'; }).length,
      requested: reviews.filter(function (r) { return r.status === 'requested'; }).length,
      requestQueue: requestQueue.map(function (o) {
        return { orderId: o.id, customerId: o.customerId, consent: true };
      }),
      requestExcludedNoConsent: requestExcludedNoConsent,
      fitByProduct: Object.keys(fit).map(function (k) { return fit[k]; })
        .sort(function (a, b) { return b.total - a.total; }),
      ugcWithPermission: reviews.filter(function (r) { return r.ugcPermission; }).length
    };
  }
  function moderateReview(state, reviewId, decision, opts) {
    opts = opts || {};
    var review = findById(state.reviews || [], reviewId);
    if (!review) return fail('Review not found: ' + str(reviewId));
    if (decision === 'publish') {
      if (['received', 'approved'].indexOf(review.status) === -1) {
        return fail('Only a received review can be published (current: ' + review.status + ').');
      }
      review.status = 'published';
      review.publishedDate = state.today;
    } else if (decision === 'reject') {
      if (!capText(opts.reason, 120)) return fail('Rejecting a review needs a reason (abuse, spam or fake only).');
      review.status = 'rejected';
      review.rejectionReason = capText(opts.reason, 120);
    } else if (decision === 'respond') {
      if (['published', 'responded'].indexOf(review.status) === -1) {
        return fail('Publish the review before responding to it.');
      }
      if (!capText(opts.responseText, 500)) return fail('A response needs text.');
      review.responseText = capText(opts.responseText, 500);
      review.status = 'responded';
    } else return fail('Unknown review decision: ' + str(decision));
    audit(state, 'review_' + decision, review.id, 'Review ' + decision);
    return { ok: true, review: review };
  }
  function addFeedback(state, input) {
    input = input || {};
    var cust = findById(state.customers, input.customerId);
    if (!cust) return fail('Customer not found: ' + str(input.customerId));
    var score = Number(input.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) return fail('Feedback score must be 1 to 5.');
    var feedback = { id: 'FB-' + (++state.seq.feedback), customerId: cust.id,
      orderId: input.orderId || null, score: score, comment: capText(input.comment, 500),
      date: state.today, issueId: null };
    state.feedback.push(feedback);
    var issue = null;
    if (score <= 2) {
      var created = addIssue(state, { customerId: cust.id, orderId: feedback.orderId,
        category: 'complaint', title: 'Low feedback score (' + score + '/5) needs follow-up',
        channel: 'feedback' });
      if (created.ok) { issue = created.issue; feedback.issueId = issue.id; }
    }
    audit(state, 'feedback_recorded', feedback.id, 'Feedback ' + score + '/5');
    return { ok: true, feedback: feedback, issue: issue };
  }

  /* ---------- Outreach campaigns ---------- */
  function createCampaign(state, input) {
    input = input || {};
    var name = capText(input.name, 100);
    if (!name) return fail('Campaign needs a name.');
    var segmentKey = str(input.segmentKey);
    var known = SEGMENT_DEFS.some(function (d) { return d[0] === segmentKey; }) ||
      segmentKey === 'all-customers';
    if (!known) return fail('Choose a customer segment for this campaign.');
    if (input.templateId && !findById(state.messageTemplates || [], input.templateId)) {
      return fail('Template not found: ' + str(input.templateId));
    }
    var audience = campaignAudience(state, segmentKey);
    var campaign = {
      id: 'CAMP-' + (++state.seq.campaign), name: name, segmentKey: segmentKey,
      channel: 'whatsapp', templateId: input.templateId || null, status: 'draft',
      createdDate: state.today, scheduledDate: input.scheduledDate || null,
      createdBy: capText(input.createdBy, 60) || 'Store team', approvedBy: null,
      audienceIds: audience.eligible,
      audienceSnapshot: { segmentSize: audience.segmentSize, eligible: audience.eligibleCount,
        excludedNoConsent: audience.excludedNoConsent,
        excludedWithdrawn: audience.excludedWithdrawn,
        excludedFrequency: audience.excludedFrequency },
      results: null
    };
    state.campaigns.push(campaign);
    audit(state, 'campaign_created', campaign.id, name + ' for segment ' + segmentKey);
    return { ok: true, campaign: campaign, audience: audience };
  }
  var CAMPAIGN_TRANSITIONS = {
    'draft': ['in-review', 'cancelled'],
    'in-review': ['approved', 'draft', 'cancelled'],
    'approved': ['scheduled', 'cancelled'],
    'scheduled': ['logged', 'cancelled'],
    'logged': [], 'cancelled': []
  };
  function transitionCampaign(state, campaignId, to, opts) {
    opts = opts || {};
    var campaign = findById(state.campaigns || [], campaignId);
    if (!campaign) return fail('Campaign not found: ' + str(campaignId));
    var allowed = CAMPAIGN_TRANSITIONS[campaign.status] || [];
    if (allowed.indexOf(to) === -1) {
      return fail('Campaign cannot move from ' + campaign.status + ' to ' + to + '.');
    }
    if (to === 'scheduled' && !(opts.scheduledDate || campaign.scheduledDate)) {
      return fail('Scheduling a campaign needs a date.');
    }
    if (to === 'logged' && state.messagingPaused) {
      return fail('Customer messaging is paused. Resume it before logging this campaign.');
    }
    campaign.status = to;
    if (to === 'approved') campaign.approvedBy = capText(opts.approvedBy, 60) || 'Store owner';
    if (to === 'scheduled' && opts.scheduledDate) campaign.scheduledDate = opts.scheduledDate;
    if (to === 'logged') {
      var audience = campaignAudience(state, campaign.segmentKey);
      campaign.audienceIds = audience.eligible;
      campaign.audienceSnapshot = { segmentSize: audience.segmentSize,
        eligible: audience.eligibleCount, excludedNoConsent: audience.excludedNoConsent,
        excludedWithdrawn: audience.excludedWithdrawn,
        excludedFrequency: audience.excludedFrequency };
      campaign.results = { queued: audience.eligibleCount, note: 'Would-send log only — nothing was sent.' };
    }
    audit(state, 'campaign_' + to, campaign.id, campaign.name + ' moved to ' + to);
    return { ok: true, campaign: campaign };
  }

  /* ---------- Support / issues ---------- */
  var ISSUE_TRANSITIONS = {
    'open': ['waiting-customer', 'waiting-internal', 'resolved'],
    'waiting-customer': ['open', 'resolved'],
    'waiting-internal': ['open', 'resolved'],
    'resolved': ['closed', 'open'],
    'closed': ['open']
  };
  function addIssue(state, input) {
    input = input || {};
    var title = capText(input.title, 160);
    if (!title) return fail('Issue needs a short title.');
    if (input.customerId && !findById(state.customers, input.customerId)) {
      return fail('Customer not found: ' + str(input.customerId));
    }
    if (input.orderId && !findById(state.orders, input.orderId)) {
      return fail('Order not found: ' + str(input.orderId));
    }
    var category = ['size-fit', 'delivery', 'quality', 'payment', 'exchange', 'complaint', 'other']
      .indexOf(input.category) !== -1 ? input.category : 'other';
    var issueAssignee = resolveAssignee(state,
      input.assignedTo != null ? input.assignedTo : input.assignee);
    if (!issueAssignee.ok) return issueAssignee;
    var issue = {
      id: 'ISSUE-' + (++state.seq.issue), createdDate: state.today,
      customerId: input.customerId || null, orderId: input.orderId || null,
      leadId: input.leadId || null, channel: capText(input.channel, 40) || 'admin',
      category: category, title: title,
      priority: (category === 'payment' || category === 'complaint') ? 'high' : 'normal',
      status: 'open', owner: capText(input.owner, 60) || 'Store team',
      slaDueDate: addDays(state.today, 1), resolutionNote: null, resolvedDate: null,
      reopenCount: 0, linkedReturnId: input.linkedReturnId || null, linkedTaskId: null
    };
    stampCreated(state, issue, input);
    applyAssignment(state, issue, issueAssignee, input);
    if (issueAssignee.name) issue.owner = issueAssignee.name;
    state.issues.push(issue);
    audit(state, 'issue_created', issue.id, title);
    return { ok: true, issue: issue };
  }
  function transitionIssue(state, issueId, to, opts) {
    opts = opts || {};
    var issue = findById(state.issues || [], issueId);
    if (!issue) return fail('Issue not found: ' + str(issueId));
    var allowed = ISSUE_TRANSITIONS[issue.status] || [];
    if (allowed.indexOf(to) === -1) {
      return fail('Issue cannot move from ' + issue.status + ' to ' + to + '.');
    }
    if (to === 'resolved' && !capText(opts.resolutionNote, 500)) {
      return fail('Resolving an issue needs a resolution note.');
    }
    if (to === 'open' && (issue.status === 'resolved' || issue.status === 'closed')) {
      issue.reopenCount = (issue.reopenCount || 0) + 1;
      issue.resolvedDate = null;
    }
    issue.status = to;
    if (to === 'resolved') {
      issue.resolutionNote = capText(opts.resolutionNote, 500);
      issue.resolvedDate = state.today;
    }
    touchStatus(state, issue, opts);
    audit(state, 'issue_' + to, issue.id, issue.title + ' -> ' + to);
    return { ok: true, issue: issue };
  }
  function issueSummary(state) {
    var issues = state.issues || [];
    var open = issues.filter(function (i) {
      return ['open', 'waiting-customer', 'waiting-internal'].indexOf(i.status) !== -1;
    });
    var breached = open.filter(function (i) { return i.slaDueDate && i.slaDueDate < state.today; });
    var byCategory = {};
    issues.forEach(function (i) { byCategory[i.category] = (byCategory[i.category] || 0) + 1; });
    return { total: issues.length, open: open.length, breached: breached.length,
      breachedIds: breached.map(function (i) { return i.id; }),
      resolved: issues.filter(function (i) { return i.status === 'resolved' || i.status === 'closed'; }).length,
      reopened: issues.reduce(function (n, i) { return n + (i.reopenCount || 0); }, 0),
      byCategory: byCategory };
  }
  function waitlistSummary(state) {
    var list = state.waitlist || [];
    return { total: list.length,
      waiting: list.filter(function (w) { return w.status === 'waiting'; }).length,
      withConsent: list.filter(function (w) { return w.status === 'waiting' && w.consent; }).length };
  }


  /* Expansion seed: deterministic records only. Aggregates are never seeded;
     every chart/count is computed from these records by the aggregators. */
  function seedExpansion(state, catalogue, seedOrder) {
    var rng = mulberry32(20261208);
    function pick(arr) { return arr[Math.floor(rng() * arr.length)]; }
    function weighted(pairs) {
      var total = pairs.reduce(function (n, p) { return n + p[1]; }, 0);
      var roll = rng() * total;
      for (var i = 0; i < pairs.length; i++) {
        roll -= pairs[i][1];
        if (roll <= 0) return pairs[i][0];
      }
      return pairs[pairs.length - 1][0];
    }
    var D = function (d) { return '2026-' + d; };

    /* Older customers + orders so Repeat / High-value / At-risk / Lapsed
       segments are computed from real history, not hand-tagged. */
    var olderCustomers = [
      ['Farah Khan', 'Jaipur', true, '2026-05-12', 'instagram'],
      ['Garima Sethi', 'Delhi', true, '2026-06-03', 'google'],
      ['Heena Rathore', 'Jaipur', false, '2026-05-20', 'whatsapp'],
      ['Ishita Bose', 'Kolkata', true, '2026-06-18', 'referral'],
      ['Jaya Menon', 'Kochi', true, '2026-08-02', 'instagram'],
      ['Komal Arora', 'Jaipur', false, '2026-09-10', 'website'],
      ['Lata Sharma', 'Indore', true, '2026-10-05', 'whatsapp'],
      ['Mona Pillai', 'Pune', true, '2026-07-14', 'google'],
      ['Naina Kapoor', 'Jaipur', false, '2026-08-22', 'instagram'],
      ['Ojaswini Verma', 'Lucknow', true, '2026-10-18', 'referral']
    ];
    olderCustomers.forEach(function (c, i) {
      var n = 13 + i;
      state.customers.push({
        id: 'C' + n, name: c[0], phone: '+91-90000000' + n, city: c[1],
        consent: c[2], joined: c[3], leadSource: c[4],
        instagramHandle: '@' + c[0].toLowerCase().replace(/[^a-z]+/g, '.'),
        consentDetail: { whatsapp: c[2], marketing: c[2],
          source: c[2] ? 'Recorded at first order' : '',
          date: c[3], withdrawnDate: c[2] ? null : c[3] },
        demo: true
      });
    });
    // Enrich the original customers the same way (consent stays boolean too).
    var firstSources = ['website', 'whatsapp', 'instagram', 'google', 'whatsapp', 'website',
      'instagram', 'referral', 'google', 'website', 'whatsapp', 'instagram'];
    state.customers.slice(0, 12).forEach(function (c, i) {
      c.leadSource = firstSources[i];
      c.instagramHandle = '@' + c.name.toLowerCase().replace(/[^a-z]+/g, '.');
      c.consentDetail = { whatsapp: !!c.consent, marketing: !!c.consent,
        source: c.consent ? 'Recorded at first order' : '', date: c.joined,
        withdrawnDate: c.consent ? null : c.joined };
    });
    function deliveredSteps(date, method) {
      var steps = [[date, 'confirm']];
      if (method === 'COD') steps.push([date, 'verify_cod']);
      steps.push([addDays(date, 1), 'pack'], [addDays(date, 1), 'ship'],
        [addDays(date, 3), 'deliver']);
      if (method === 'COD') steps.push([addDays(date, 4), 'collect_cod']);
      return steps;
    }
    var olderOrders = [
      [D('05-14'), 12, 'Instagram', 'Prepaid', [[5, 2]]],
      [D('08-16'), 12, 'WhatsApp', 'COD', [[13, 1]]],
      [D('06-05'), 13, 'Website', 'Prepaid', [[21, 1]]],
      [D('09-12'), 13, 'Website', 'COD', [[29, 2]]],
      [D('05-22'), 14, 'WhatsApp', 'COD', [[37, 1]]],
      [D('06-20'), 15, 'Website', 'Prepaid', [[45, 2]]],
      [D('08-04'), 16, 'Instagram', 'Prepaid', [[53, 2]]],
      [D('10-20'), 16, 'Website', 'Prepaid', [[61, 2]]],
      [D('09-14'), 17, 'Website', 'COD', [[69, 1]]],
      [D('10-07'), 18, 'WhatsApp', 'COD', [[77, 1]]],
      [D('07-16'), 19, 'Website', 'Prepaid', [[85, 1]]],
      [D('09-25'), 19, 'WhatsApp', 'COD', [[93, 1]]],
      [D('08-24'), 20, 'Instagram', 'COD', [[101, 1]]],
      [D('10-21'), 21, 'Website', 'Prepaid', [[109, 2]]],
      [D('11-02'), 16, 'WhatsApp', 'COD', [[117, 1]]],
      [D('11-15'), 21, 'Instagram', 'Prepaid', [[125, 1]]]
    ];
    olderOrders.forEach(function (o) {
      seedOrder(o[0], o[1], o[2], o[3], o[4], deliveredSteps(o[0], o[3]));
    });
    state.today = TODAY;

    /* Customer notes (dated, attributed). */
    var noteSeed = [
      [0, D('12-04'), 'Prefers store credit on exchange; asked about new dupatta suits.'],
      [4, D('12-06'), 'COD collected by courier; customer confirmed on chat.'],
      [16, D('11-03'), 'Repeat buyer; usually orders one size up for festive fits.'],
      [12, D('08-18'), 'Asked for plus-size options for her sister.'],
      [1, D('12-03'), 'Happy with delivery speed; consented to festive updates.'],
      [21, D('11-16'), 'Gift order; requested no price tag in the parcel.'],
      [9, D('12-08'), 'Delivery address change requested in chat.'],
      [13, D('09-15'), 'Prefers COD; verifies quickly on WhatsApp.']
    ];
    noteSeed.forEach(function (n) {
      state.customerNotes.push({ id: 'NOTE-' + (++state.seq.note),
        customerId: state.customers[n[0]].id, date: n[1], author: 'Store team',
        text: n[2], demo: true });
    });

    /* Social content: published history + upcoming pipeline. Metrics are
       sample records on published items only, labelled in the UI. */
    var formats = ['reel', 'post', 'carousel', 'reel', 'post', 'reel', 'story', 'carousel'];
    var captions = [
      'Festive dupatta suit styling for evening gatherings',
      'How the handblock print is made, step by step',
      'Three ways to wear a co-ord set this week',
      'Cotton bedsheet care: wash, dry, fold',
      'New festive colours, shown in daylight',
      'Size guide: measuring for a comfortable fit',
      'Customer favourite restock announcement',
      'Behind the counter: packing your orders',
      'Dupatta draping ideas for suits',
      'Winter layering with ethnic staples'
    ];
    for (var pi = 0; pi < 18; pi++) {
      var published = pi < 10;
      var product = catalogue[(pi * 13 + 4) % catalogue.length];
      var reach = 1800 + Math.floor(rng() * 7200);
      var post = {
        id: 'POST-' + (++state.seq.post),
        platform: pi % 5 === 4 ? 'facebook' : 'instagram',
        format: formats[pi % formats.length],
        status: published ? 'published'
          : ['draft', 'in-review', 'approved', 'scheduled', 'draft', 'approved', 'scheduled', 'idea'][pi - 10],
        caption: captions[pi % captions.length],
        hashtags: '#Jaipur #EthnicWear #Vaanijyam',
        productId: product.id,
        assetNote: 'Real product photo: ' + product.name,
        scheduledDate: published ? addDays(TODAY, -26 + pi * 3) : addDays(TODAY, 1 + (pi - 10) * 2),
        publishedDate: published ? addDays(TODAY, -26 + pi * 3) : null,
        publishedManually: published,
        owner: 'Store team',
        approvedBy: published || pi >= 15 ? 'Store owner' : null,
        approvalDate: published ? addDays(TODAY, -27 + pi * 3) : null,
        metrics: published ? {
          views: Math.round(reach * (1.2 + rng() * 0.8)), reach: reach,
          likes: Math.round(reach * (0.04 + rng() * 0.05)),
          comments: Math.round(reach * (0.004 + rng() * 0.008)),
          saves: Math.round(reach * (0.01 + rng() * 0.03)),
          shares: Math.round(reach * (0.005 + rng() * 0.015)),
          profileTaps: Math.round(reach * (0.01 + rng() * 0.02)),
          linkClicks: 24 + Math.floor(rng() * 160)
        } : null,
        metricsSource: 'sample', demo: true
      };
      state.contentPosts.push(post);
    }

    /* Leads: source-attributed pipeline. Converted leads link to real
       customers and orders; a few carry post attribution (content). */
    var leadNames = ['Aarti', 'Bhavna', 'Charu', 'Deepa', 'Ekta', 'Falguni', 'Geeta',
      'Harsha', 'Indu', 'Jyoti', 'Kiran', 'Leena', 'Mala', 'Nita', 'Pallavi', 'Rachna',
      'Seema', 'Tanya', 'Uma', 'Veena', 'Wafa', 'Yamini', 'Zoya', 'Amrita', 'Bindu',
      'Chitra', 'Devika', 'Esha', 'Falak', 'Gargi', 'Hema', 'Ira', 'Juhi', 'Kajal',
      'Lipi', 'Mitu'];
    var leadStatuses = ['new', 'contacted', 'qualified', 'follow-up', 'converted', 'lost'];
    var convertedOrders = state.orders.filter(function (o) {
      return o.status === 'delivered' || o.status === 'shipped';
    });
    var convertedIdx = 0;
    for (var li = 0; li < 36; li++) {
      var sourcePattern = ['instagram', 'whatsapp', 'instagram', 'google', 'whatsapp',
        'website', 'instagram', 'referral', 'whatsapp', 'google'];
      var source = sourcePattern[li % sourcePattern.length];
      var status = li < 10 ? 'converted'
        : leadStatuses[Math.floor(rng() * 5) === 4 ? 5 : Math.floor(rng() * 4)];
      if (li >= 10 && status === 'converted') status = 'qualified';
      var created = addDays(TODAY, -Math.floor(rng() * 27));
      var leadProduct = catalogue[Math.floor(Math.pow(rng(), 1.6) * 80) % catalogue.length];
      var lead = {
        id: 'LEAD-' + (++state.seq.lead), createdDate: created,
        name: leadNames[li] + ' (enquiry)',
        phone: '+91-91000000' + (li + 1 < 10 ? '0' : '') + (li + 1),
        instagramHandle: source === 'instagram' ? '@' + leadNames[li].toLowerCase() + '.jaipur' : '',
        source: source,
        medium: source === 'instagram' ? 'social' : source === 'google' ? 'organic'
          : source === 'whatsapp' ? 'referral' : source === 'website' ? 'organic' : 'word-of-mouth',
        campaign: li % 9 === 0 ? 'winter-festive' : '',
        content: source === 'instagram' && li % 3 === 0
          ? state.contentPosts[li % 10].id : '',
        firstTouch: { source: source, medium: '', campaign: li % 9 === 0 ? 'winter-festive' : '', date: created },
        lastTouch: { source: source, medium: '', campaign: '', date: created },
        productId: leadProduct.id,
        sizeInterest: pick(['M', 'L', 'XL', '2XL', 'Free size', '']),
        message: pick(['Is this available in my size?', 'Please share the price and delivery time.',
          'Do you have another colour?', 'Can I exchange the size if it does not fit?',
          'Is Cash on Delivery available?']),
        status: status,
        lostReason: status === 'lost' ? pick(['price', 'size-unavailable', 'no-reply', 'bought-elsewhere']) : null,
        owner: 'Store team',
        nextFollowUpDate: ['contacted', 'qualified', 'follow-up'].indexOf(status) !== -1
          ? addDays(TODAY, Math.floor(rng() * 9) - 2) : null,
        firstResponseDate: status === 'new' ? null : addDays(created, Math.floor(rng() * 3)),
        customerId: null, orderId: null,
        consent: { whatsapp: rng() < 0.7, marketing: rng() < 0.55,
          source: 'Recorded when the enquiry was created', date: created },
        demo: true
      };
      lead.firstTouch.medium = lead.medium;
      lead.lastTouch.medium = lead.medium;
      if (status === 'converted') {
        var order = convertedOrders[convertedIdx++ % convertedOrders.length];
        lead.customerId = order.customerId;
        lead.orderId = order.id;
        lead.createdDate = addDays(str(order.createdAt).slice(0, 10), -1);
        lead.firstTouch.date = lead.createdDate;
        lead.lastTouch.date = lead.createdDate;
        lead.firstResponseDate = lead.createdDate;
      }
      state.leads.push(lead);
    }
    // One visible possible-duplicate pair (same phone, never auto-merged).
    if (state.leads.length > 12) state.leads[12].phone = state.leads[11].phone;
    // Follow-up tasks for due leads.
    leadFollowUpsDue(state).slice(0, 4).forEach(function (lead) {
      state.today = TODAY;
      var t = addTask(state, { title: 'Follow up lead ' + lead.name, due: lead.nextFollowUpDate });
      if (t.ok) { t.task.leadId = lead.id; t.task.demo = true; }
    });

    /* Intelligence event ledger (56 days). Converting sessions are built
       from real website orders, so purchase events reconcile to orders. */
    var sessionSeq = 0;
    var searchSeed = [
      ['cotton kurti', 14], ['dupatta suit', 18], ['co-ord set', 11],
      ['bedsheet king size', 9], ['festive dress', 7], ['plus size suit', 6],
      ['handblock dupatta', 8], ['daily wear kurti', 10], ['wedding outfit', 5],
      ['7xl kurti', 0], ['chikankari kurti', 0], ['anarkali gown', 0]
    ];
    function popularProduct() {
      var idx = Math.floor(Math.pow(rng(), 2.1) * 70) % catalogue.length;
      return catalogue[idx];
    }
    function pushEvent(date, sessionId, type, source, medium, device, extra) {
      var e = { id: 'EVT-' + (++state.seq.event), date: date, sessionId: sessionId,
        type: type, source: source, medium: medium, device: device, demo: true };
      if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
      state.events.push(e);
    }
    function sessionSource() {
      return weighted([
        [['instagram', 'social'], 38], [['google', 'organic'], 26],
        [['whatsapp', 'referral'], 14], [['direct', 'none'], 14],
        [['referral', 'referral'], 8]
      ]);
    }
    function sessionDevice() {
      return weighted([['mobile', 85], ['desktop', 13], ['tablet', 2]]);
    }
    state.orders.filter(function (o) {
      return o.channel === 'Website' && o.status !== 'cancelled' &&
        daysBetween(str(o.createdAt).slice(0, 10), TODAY) <= 55 &&
        daysBetween(str(o.createdAt).slice(0, 10), TODAY) >= 0;
    }).forEach(function (order, orderIdx) {
      var date = str(order.createdAt).slice(0, 10);
      var sid = 'S-' + String(++sessionSeq).padStart(4, '0');
      var srcCycle = [['instagram', 'social'], ['google', 'organic'],
        ['instagram', 'social'], ['whatsapp', 'referral'], ['google', 'organic'],
        ['direct', 'none'], ['referral', 'referral']];
      var src = srcCycle[orderIdx % srcCycle.length], device = sessionDevice();
      var product = findProduct(state, order.items[0].productId) || {};
      pushEvent(date, sid, 'session_start', src[0], src[1], device);
      pushEvent(date, sid, 'view_item_list', src[0], src[1], device,
        { category: product.category || '' });
      pushEvent(date, sid, 'view_item', src[0], src[1], device,
        { productId: order.items[0].productId, category: product.category || '' });
      pushEvent(date, sid, 'add_to_cart', src[0], src[1], device,
        { productId: order.items[0].productId, category: product.category || '' });
      pushEvent(date, sid, 'begin_checkout', src[0], src[1], device);
      pushEvent(date, sid, 'purchase', src[0], src[1], device,
        { productId: order.items[0].productId, category: product.category || '', orderId: order.id });
    });
    for (var dayOffset = 55; dayOffset >= 0; dayOffset--) {
      var date = addDays(TODAY, -dayOffset);
      var sessionsToday = 11 + Math.floor(rng() * 9) + (dayOffset < 28 ? 3 : 0);
      for (var si = 0; si < sessionsToday; si++) {
        var sid2 = 'S-' + String(++sessionSeq).padStart(4, '0');
        var src2 = sessionSource(), device2 = sessionDevice();
        pushEvent(date, sid2, 'session_start', src2[0], src2[1], device2);
        var roll = rng();
        if (roll < 0.20) {
          var term = pick(searchSeed);
          pushEvent(date, sid2, 'search', src2[0], src2[1], device2,
            { searchTerm: term[0], results: term[1] === 0 ? 0 : 3 + Math.floor(rng() * term[1]) });
          if (term[1] === 0 && rng() < 0.6) continue;
        }
        if (rng() >= 0.58) {
          if (rng() < 0.08) pushEvent(date, sid2, 'instagram_click', src2[0], src2[1], device2);
          continue;
        }
        var viewed = popularProduct();
        if (rng() < 0.45) {
          pushEvent(date, sid2, 'view_item_list', src2[0], src2[1], device2,
            { category: viewed.category || '' });
        }
        pushEvent(date, sid2, 'view_item', src2[0], src2[1], device2,
          { productId: viewed.id, category: viewed.category || '' });
        if (rng() < 0.30) {
          var second = popularProduct();
          pushEvent(date, sid2, 'view_item', src2[0], src2[1], device2,
            { productId: second.id, category: second.category || '' });
        }
        if (rng() < 0.16) {
          pushEvent(date, sid2, 'add_to_cart', src2[0], src2[1], device2,
            { productId: viewed.id, category: viewed.category || '' });
          if (rng() < 0.45) {
            pushEvent(date, sid2, 'begin_checkout', src2[0], src2[1], device2);
            if (rng() < 0.35) pushEvent(date, sid2, 'whatsapp_click', src2[0], src2[1], device2);
          }
        } else if (rng() < 0.13) {
          pushEvent(date, sid2, 'whatsapp_click', src2[0], src2[1], device2);
        } else if (rng() < 0.05) {
          pushEvent(date, sid2, 'instagram_click', src2[0], src2[1], device2);
        }
      }
    }

    /* Support issues (before feedback so low scores can link). */
    var issueSeed = [
      [4, 'delivery', 'COD amount paid to courier, order still shows uncollected', 'open', D('12-06'), D('12-07')],
      [5, 'size-fit', 'Exchange size guidance needed for returned item', 'waiting-internal', D('12-06'), D('12-09')],
      [9, 'delivery', 'Delivery address change requested', 'waiting-customer', D('12-08'), D('12-09')],
      [2, 'other', 'Colour availability question from Instagram', 'open', D('12-08'), D('12-09')],
      [11, 'size-fit', 'Plus-size availability enquiry', 'open', D('12-06'), D('12-07')],
      [16, 'quality', 'Stitching feedback on festive order', 'resolved', D('11-05'), D('11-06')],
      [12, 'exchange', 'Store-credit balance question', 'resolved', D('08-19'), D('08-20')],
      [0, 'exchange', 'When will store credit be issued?', 'resolved', D('12-04'), D('12-05')],
      [6, 'delivery', 'Order arrival date enquiry', 'waiting-customer', D('12-07'), D('12-08')],
      [17, 'payment', 'COD verification call requested', 'open', D('12-08'), D('12-09')]
    ];
    issueSeed.forEach(function (s) {
      var cust = state.customers[s[0]];
      var order = state.orders.filter(function (o) { return o.customerId === cust.id; })[0];
      state.issues.push({
        id: 'ISSUE-' + (++state.seq.issue), createdDate: s[4], customerId: cust.id,
        orderId: order ? order.id : null, leadId: null, channel: 'whatsapp',
        category: s[1], title: s[2],
        priority: s[1] === 'payment' ? 'high' : 'normal', status: s[3],
        owner: 'Store team', slaDueDate: s[5],
        resolutionNote: s[3] === 'resolved' ? 'Resolved with the customer and recorded.' : null,
        resolvedDate: s[3] === 'resolved' ? s[5] : null,
        reopenCount: 0, linkedReturnId: null, linkedTaskId: null, demo: true
      });
    });

    /* Reviews + feedback. Negative reviews publish too (no gating). */
    var deliveredOrders = state.orders.filter(function (o) { return o.status === 'delivered'; });
    var reviewTexts = [
      [5, 'Fabric feels premium and the fit is true to size.', 'true-to-size'],
      [5, 'Colour is exactly as shown. Delivery was quick.', 'true-to-size'],
      [4, 'Good stitching; dupatta could be slightly longer.', 'true-to-size'],
      [5, 'Ordered again for my sister.', 'true-to-size'],
      [3, 'Size runs a little small; exchange was smooth.', 'runs-small'],
      [4, 'Comfortable for daily wear.', 'runs-large'],
      [5, 'Festive look received many compliments.', 'true-to-size'],
      [2, 'Delivery took longer than promised.', 'true-to-size'],
      [4, 'Print quality is lovely.', 'true-to-size'],
      [5, 'True to the photos, happy with the purchase.', 'true-to-size'],
      [1, 'Wrong size was sent; waiting for exchange help.', 'runs-small'],
      [4, 'Soft cotton, good value.', 'runs-large']
    ];
    reviewTexts.forEach(function (r, i) {
      var order = deliveredOrders[i % deliveredOrders.length];
      var item = order.items[0];
      state.reviews.push({
        id: 'REV-' + (++state.seq.review), customerId: order.customerId, orderId: order.id,
        productId: item.productId, rating: r[0], text: r[1], photoNote: i % 4 === 0 ? 'Customer photo shared' : '',
        sizeBought: item.size, fitFeedback: r[2],
        status: i < 10 ? 'published' : 'received',
        requestedDate: (function () { var d = addDays(str(order.deliveredAt || TODAY), 7); return d > TODAY ? addDays(TODAY, -3) : d; })(),
        receivedDate: (function () { var d = addDays(str(order.deliveredAt || TODAY), 9); return d > TODAY ? addDays(TODAY, -1) : d; })(),
        publishedDate: i < 10 ? (function () { var d = addDays(str(order.deliveredAt || TODAY), 10); return d > TODAY ? TODAY : d; })() : null,
        responseText: r[0] <= 2 && i < 10
          ? 'Thank you for telling us. We are sorry for the trouble and have reached out to make it right.' : null,
        source: 'whatsapp', ugcPermission: i % 4 === 0, demo: true
      });
    });
    for (var ri = 0; ri < 4; ri++) {
      var reqOrder = deliveredOrders[(12 + ri) % deliveredOrders.length];
      state.reviews.push({
        id: 'REV-' + (++state.seq.review), customerId: reqOrder.customerId,
        orderId: reqOrder.id, productId: reqOrder.items[0].productId,
        rating: null, text: '', photoNote: '', sizeBought: reqOrder.items[0].size,
        fitFeedback: null, status: 'requested',
        requestedDate: addDays(TODAY, -ri - 1), receivedDate: null, publishedDate: null,
        responseText: null, source: 'whatsapp', ugcPermission: false, demo: true
      });
    }
    var feedbackSeed = [[5, 'Loved the fit.'], [4, 'Good experience.'], [5, 'Will order again.'],
      [2, 'Delivery was slow.'], [4, 'Nice fabric.'], [5, 'Exchange was easy.'],
      [3, 'Size chart could be clearer.'], [1, 'Wrong size sent.'], [4, 'Happy overall.'],
      [5, 'Beautiful print.']];
    feedbackSeed.forEach(function (f, i) {
      var order = deliveredOrders[(i * 2) % deliveredOrders.length];
      var issue = f[0] <= 2
        ? state.issues.filter(function (x) { return x.customerId === order.customerId; })[0] : null;
      if (f[0] <= 2 && !issue) {
        issue = { id: 'ISSUE-' + (++state.seq.issue), createdDate: addDays(TODAY, -i - 1),
          customerId: order.customerId, orderId: order.id, leadId: null, channel: 'feedback',
          category: 'complaint', title: 'Low feedback score (' + f[0] + '/5) needs follow-up',
          priority: 'high', status: 'open', owner: 'Store team',
          slaDueDate: addDays(TODAY, -i), resolutionNote: null, resolvedDate: null,
          reopenCount: 0, linkedReturnId: null, linkedTaskId: null, demo: true };
        state.issues.push(issue);
      }
      state.feedback.push({
        id: 'FB-' + (++state.seq.feedback), customerId: order.customerId, orderId: order.id,
        score: f[0], comment: f[1], date: addDays(TODAY, -i - 1),
        issueId: issue ? issue.id : null, demo: true
      });
    });

    /* Waitlist (product x size demand, incl. plus sizes). */
    for (var wi = 0; wi < 14; wi++) {
      var wProduct = catalogue[(wi * 11 + 7) % catalogue.length];
      var wLead = state.leads[wi % state.leads.length];
      state.waitlist.push({
        id: 'WAIT-' + (++state.seq.waitlist), productId: wProduct.id,
        size: pick(['XL', '2XL', '3XL', 'L', 'M']), leadId: wLead.id,
        customerId: wLead.customerId || null, consent: rng() < 0.75,
        status: 'waiting', createdDate: addDays(TODAY, -Math.floor(rng() * 20)), demo: true
      });
    }

    /* WhatsApp templates + flows: connect-ready definitions, nothing sent. */
    var templateSeed = [
      ['COD confirmation', 'utility', 'Hello {{1}}, please confirm your Cash on Delivery order {{2}} of {{3}}. Reply Confirm, Change address, or Cancel.', ['name', 'order', 'amount']],
      ['Order dispatched', 'utility', 'Hello {{1}}, your order {{2}} has been dispatched and should arrive by {{3}}.', ['name', 'order', 'date']],
      ['Delivery update', 'utility', 'Hello {{1}}, your order {{2}} is out for delivery today.', ['name', 'order']],
      ['Review request', 'marketing', 'Hello {{1}}, we hope you loved your order. Please share a short review and fit feedback.', ['name']],
      ['Back in stock', 'marketing', 'Hello {{1}}, the size you asked for is back in stock. Reply to order on WhatsApp.', ['name']],
      ['Festive collection', 'marketing', 'Hello {{1}}, our festive collection is live. Reply STOP to opt out.', ['name']]
    ];
    templateSeed.forEach(function (t) {
      state.messageTemplates.push({
        id: 'TPL-' + (++state.seq.template), name: t[0], category: t[1], body: t[2],
        variables: t[3], language: 'en', status: 'ready-for-approval',
        consentRequired: t[1] === 'marketing' ? 'opt-in' : 'transactional', demo: true
      });
    });
    var flowSeed = [
      ['COD confirmation', 'COD order placed', ['message', 'buttons', 'collect', 'handoff']],
      ['Order status', 'Customer asks for order status', ['collect', 'message', 'handoff']],
      ['Size help', 'Customer asks about size', ['message', 'collect', 'handoff']],
      ['Exchange help', 'Exchange requested', ['collect', 'message', 'create-issue', 'handoff']],
      ['Back-in-stock alert', 'Waitlisted size restocked', ['message', 'buttons', 'create-lead']],
      ['Review and feedback ask', 'Delivered + 7 days, consented', ['message', 'collect', 'create-issue']],
      ['Opt-out handling', 'Customer replies STOP', ['collect', 'message']]
    ];
    flowSeed.forEach(function (f) {
      state.flows.push({
        id: 'FLOW-' + (++state.seq.flow), name: f[0], trigger: f[1],
        steps: f[2].map(function (s) { return { type: s }; }), demo: true
      });
    });

    /* Automations centre: highest-value set, honest connection state. */
    var automationSeed = [
      ['cod-verification', 'COD verification', 'Confirm Cash on Delivery orders before dispatch to reduce returns-to-origin.', 'COD order placed', 'whatsapp', 'transactional', 'on'],
      ['shipping-updates', 'Order and shipping updates', 'Confirmed, dispatched, out-for-delivery and delivered updates.', 'Order status changes', 'whatsapp', 'transactional', 'on'],
      ['abandoned-cart', 'Abandoned checkout recovery', 'One gentle reminder, then at most one more, only with consent.', 'Checkout started, no order', 'whatsapp', 'opt-in', 'off'],
      ['review-request', 'Review request', 'Ask for a review 7–10 days after delivery; every review can publish.', 'Delivered + 7 days', 'whatsapp', 'opt-in', 'on'],
      ['feedback-check', 'Feedback check', 'A short satisfaction check before the review ask; low scores open a support issue.', 'Delivered + 2–3 days', 'whatsapp', 'opt-in', 'on'],
      ['win-back', 'Win-back for at-risk customers', 'A considered message to at-risk and lapsed customers who consented.', 'Customer enters at-risk or lapsed segment', 'whatsapp', 'opt-in', 'off'],
      ['stock-alert', 'Low-stock alert', 'Internal alert when a size runs low or out of stock.', 'Stock crosses threshold', 'internal', 'internal', 'on'],
      ['back-in-stock', 'Back-in-stock waitlist', 'Notify waitlisted customers when their size returns.', 'Waitlisted size restocked', 'whatsapp', 'opt-in', 'on'],
      ['lead-follow-up', 'Lead follow-up reminders', 'Internal reminders for stale leads and due follow-ups.', 'Lead waiting or follow-up due', 'internal', 'internal', 'on'],
      ['payment-watch', 'Payment exception watch', 'Internal alert for failed payments and uncollected COD.', 'Payment exception detected', 'internal', 'internal', 'on']
    ];
    automationSeed.forEach(function (a) {
      state.automations.push({
        id: 'AUTO-' + (++state.seq.automation), key: a[0], name: a[1], description: a[2],
        trigger: a[3], conditionSummary: a[5] === 'opt-in'
          ? 'Marketing consent checked again before any send; opt-out stops queued items.'
          : a[5] === 'transactional'
            ? 'Part of fulfilling the customer’s own order; human takeover always available.'
            : 'Internal only; no customer message.',
        channel: a[4], consentRequired: a[5], status: a[6],
        provider: a[4] === 'internal' ? 'Admin OS (internal)' : 'Not connected',
        lastRunDate: null, demo: true
      });
    });
    // Seeded run log: counts evaluated from the records above, nothing sent.
    state.automations.forEach(function (a, i) {
      if (a.status !== 'on') return;
      var evalResult = evaluateAutomation(state, a);
      state.automationRuns.push({
        id: 'RUN-' + (++state.seq.run), automationId: a.id,
        date: addDays(TODAY, -(i % 4)), triggerRef: a.key,
        audienceCount: evalResult.audienceCount, eligibleCount: evalResult.eligibleCount,
        excludedNoConsent: evalResult.excludedNoConsent,
        action: a.channel === 'internal' ? 'alert' : 'would-send',
        status: 'logged', result: evalResult.result, demo: true
      });
      a.lastRunDate = addDays(TODAY, -(i % 4));
    });
    // Two queued items so the pause-all control has visible effect.
    var codAuto = state.automations[0];
    state.orders.filter(function (o) {
      return o.paymentMethod === 'COD' && o.status === 'new';
    }).slice(0, 2).forEach(function (o) {
      state.automationRuns.push({
        id: 'RUN-' + (++state.seq.run), automationId: codAuto.id, date: TODAY,
        triggerRef: o.id, customerId: o.customerId, audienceCount: 1, eligibleCount: 1,
        excludedNoConsent: 0, action: 'would-send', status: 'queued',
        result: 'Queued for COD verification of ' + o.id, demo: true
      });
    });

    /* Outreach campaigns on computed segments, consent-gated. */
    var campaignSeed = [
      ['Winter festive preview', 'champion', 'logged', D('11-28')],
      ['Win-back: we miss you', 'at-risk', 'approved', null],
      ['New dupatta suits for repeat buyers', 'repeat', 'draft', null]
    ];
    campaignSeed.forEach(function (c, i) {
      var audience = campaignAudience(state, c[1]);
      var attributedLeads = state.leads.filter(function (l) {
        return l.campaign === 'winter-festive' && l.status === 'converted';
      });
      var revenue = 0;
      attributedLeads.forEach(function (l) {
        var order = l.orderId ? findById(state.orders, l.orderId) : null;
        if (order && order.status !== 'cancelled') revenue += order.total;
      });
      state.campaigns.push({
        id: 'CAMP-' + (++state.seq.campaign), name: c[0], segmentKey: c[1],
        channel: 'whatsapp',
        templateId: state.messageTemplates[5] ? state.messageTemplates[5].id : null,
        status: c[2], createdDate: c[3] || addDays(TODAY, -i - 1),
        scheduledDate: c[3], createdBy: 'Store team',
        approvedBy: c[2] === 'draft' ? null : 'Store owner',
        audienceIds: audience.eligible,
        audienceSnapshot: { segmentSize: audience.segmentSize,
          eligible: audience.eligibleCount,
          excludedNoConsent: audience.excludedNoConsent,
          excludedWithdrawn: audience.excludedWithdrawn,
          excludedFrequency: audience.excludedFrequency },
        results: c[2] === 'logged' ? {
          queued: audience.eligibleCount,
          leadsCreated: state.leads.filter(function (l) { return l.campaign === 'winter-festive'; }).length,
          ordersAttributed: attributedLeads.length, revenueAttributed: revenue, grossOrderValueAttributed: revenue,
          note: 'Would-send log only — nothing was sent.'
        } : null,
        demo: true
      });
    });

    state.today = TODAY;
    audit(state, 'seed_expansion', 'workspace',
      state.events.length + ' events, ' + state.leads.length + ' leads, ' +
      state.contentPosts.length + ' content items, ' + state.automations.length + ' automations');
  }

  /* ---------------- strict persisted-state validation (M3) ---------------- */

  /* ---------------- departments: staff, shipping, content, purchases,
     audit, backup (demo modules, honest labelling) ---------------- */

  var MODULE_DEFS = [
    { key: 'action', label: 'Action Centre', group: 'Today', synonyms: ['home', 'today', 'priorities', 'what to do', 'dashboard'] },
    { key: 'copilot', label: 'AI Copilot', group: 'Today', synonyms: ['assistant', 'ask', 'chatbot', 'help me', 'summary'] },
    { key: 'tasks', label: 'Tasks', group: 'Today', synonyms: ['to do', 'todo', 'reminders'] },
    { key: 'orders', label: 'Orders', group: 'Sell', synonyms: ['sales', 'order list'] },
    { key: 'shipping', label: 'Shipping', group: 'Sell', synonyms: ['dispatch', 'fulfilment', 'fulfillment', 'courier', 'pack', 'ndr', 'rto', 'awb', 'tracking', 'delivery'] },
    { key: 'returns', label: 'Returns & Exchange', group: 'Sell', synonyms: ['exchange', 'store credit', 'refund'] },
    { key: 'leads', label: 'Leads', group: 'Sell', synonyms: ['enquiries', 'enquiry', 'pipeline', 'follow up'] },
    { key: 'inbox', label: 'Inbox', group: 'Sell', synonyms: ['messages', 'chats', 'whatsapp', 'dm'] },
    { key: 'support', label: 'Support', group: 'Sell', synonyms: ['issues', 'complaints', 'help', 'tickets'] },
    { key: 'customers', label: 'Customers', group: 'Customers', synonyms: ['crm', 'buyers', 'consent'] },
    { key: 'reviews', label: 'Reviews & Feedback', group: 'Customers', synonyms: ['ratings', 'feedback', 'ugc'] },
    { key: 'outreach', label: 'Outreach', group: 'Customers', synonyms: ['campaigns', 'broadcast', 'marketing messages'] },
    { key: 'intelligence', label: 'Intelligence', group: 'Grow', synonyms: ['analytics', 'traffic', 'funnel', 'reports'] },
    { key: 'socials', label: 'Socials', group: 'Grow', synonyms: ['instagram', 'content calendar', 'posts', 'reels'] },
    { key: 'sitecontent', label: 'Site Content', group: 'Grow', synonyms: ['pages', 'banners', 'website content', 'cms', 'announcement', 'policies'] },
    { key: 'automations', label: 'Automations', group: 'Grow', synonyms: ['flows', 'templates', 'auto messages', 'kill switch'] },
    { key: 'inventory', label: 'Inventory', group: 'Stock & Catalogue', synonyms: ['stock', 'warehouse', 'ledger'] },
    { key: 'products', label: 'Products', group: 'Stock & Catalogue', synonyms: ['catalogue', 'catalog', 'prices'] },
    { key: 'purchases', label: 'Purchases', group: 'Stock & Catalogue', synonyms: ['supplier', 'suppliers', 'vendors', 'purchase orders', 'procurement', 'buying', 'payables'] },
    { key: 'finance', label: 'Finance', group: 'Money', synonyms: ['money', 'payments', 'cod pending', 'expenses', 'accounts'] },
    { key: 'integrations', label: 'Integrations', group: 'System', synonyms: ['connections', 'providers', 'api'] },
    { key: 'staff', label: 'Staff & Roles', group: 'System', synonyms: ['team', 'roles', 'permissions', 'users', 'access'] },
    { key: 'auditlog', label: 'Audit Log', group: 'System', synonyms: ['who changed price', 'history', 'activity log', 'who did what'] },
    { key: 'backup', label: 'Data & Backup', group: 'System', synonyms: ['backup', 'export', 'restore', 'download data', 'csv'] },
    { key: 'health', label: 'Site Health', group: 'System', synonyms: ['health checks', 'catalogue health'] },
    { key: 'settings', label: 'Settings', group: 'System', synonyms: ['store details', 'exchange policy', 'support email'] }
  ];
  var ACTION_PERMISSIONS = [
    'orders.transition', 'returns.decide', 'stock.adjust', 'products.price',
    'finance.expense', 'customers.export', 'marketing.send-approve',
    'settings.edit', 'staff.manage', 'integrations.manage', 'audit.view',
    'shipping.transition', 'content.approve', 'purchases.receive', 'data.export', 'data.restore'
  ];
  function allPermissions() {
    return MODULE_DEFS.map(function (m) { return 'view.' + m.key; }).concat(ACTION_PERMISSIONS);
  }
  function viewPerms(keys) { return keys.map(function (k) { return 'view.' + k; }); }
  var ROLE_DEFS = [
    { key: 'owner', label: 'Owner', permissions: allPermissions() },
    /* Manager SAFE DEFAULT (founder policy pending, 2026-12-10): UI
       mirrors the server matrix (worker.js ROLE_PERMISSIONS) — no
       finance, no customer-PII export, no data export/restore, no
       staff/integrations/backup surfaces. Server enforces regardless;
       relaxing manager needs founder decision + server + contract +
       this list changed together, never the UI alone. */
    { key: 'manager', label: 'Manager', permissions: allPermissions().filter(function (p) {
        return ['view.finance', 'view.backup', 'view.staff', 'view.integrations',
          'finance.expense', 'customers.export', 'data.export', 'data.restore',
          'staff.manage', 'integrations.manage',
          /* B1/B4: money decisions + store settings are owner-only
             under the finance-restricted safe default. Manager keeps
             marketing/content approval (approver, not creator). */
          'returns.decide', 'settings.edit'].indexOf(p) === -1; }) },
    { key: 'sales', label: 'Sales', permissions: viewPerms(['action', 'copilot', 'tasks', 'orders', 'shipping', 'returns', 'leads', 'inbox', 'support', 'customers', 'inventory', 'products'])
        .concat(['orders.transition']) },
    { key: 'support', label: 'Support', permissions: viewPerms(['action', 'copilot', 'tasks', 'orders', 'returns', 'inbox', 'support', 'customers', 'reviews']) },
    { key: 'warehouse', label: 'Warehouse', permissions: viewPerms(['action', 'copilot', 'tasks', 'orders', 'shipping', 'returns', 'inventory', 'products', 'purchases'])
        .concat(['orders.transition', 'returns.decide', 'stock.adjust', 'shipping.transition', 'purchases.receive']) },
    /* B5: marketer creates drafts and sends them for review; approval,
       scheduling/logging and publishing are owner/manager decisions
       (no self-approval). */
    { key: 'marketer', label: 'Marketer', permissions: viewPerms(['action', 'copilot', 'tasks', 'leads', 'customers', 'reviews', 'outreach', 'intelligence', 'socials', 'sitecontent', 'automations', 'products']) },
    { key: 'staff', label: 'Staff', permissions: viewPerms(['action', 'copilot', 'tasks', 'orders', 'shipping', 'returns', 'leads', 'inbox', 'support', 'customers', 'inventory', 'products']).concat(['orders.transition']) },
    { key: 'viewer', label: 'Viewer', permissions: viewPerms(['action', 'copilot', 'tasks', 'orders', 'shipping', 'customers', 'intelligence', 'inventory', 'products', 'health']) }
  ];
  function roleDef(roleKey) {
    return ROLE_DEFS.filter(function (r) { return r.key === roleKey; })[0] || null;
  }
  function rolePermissions(roleKey) {
    var r = roleDef(roleKey);
    return r ? r.permissions.slice() : [];
  }
  function modulesForRole(roleKey) {
    var perms = rolePermissions(roleKey);
    return MODULE_DEFS.filter(function (m) { return perms.indexOf('view.' + m.key) !== -1; })
      .map(function (m) { return m.key; });
  }
  function permissionMatrix() {
    return allPermissions().map(function (p) {
      var row = { permission: p, roles: {} };
      ROLE_DEFS.forEach(function (r) { row.roles[r.key] = r.permissions.indexOf(p) !== -1; });
      return row;
    });
  }
  function staffSummary(state) {
    var list = state.staff || [];
    var byRole = {};
    ROLE_DEFS.forEach(function (r) { byRole[r.key] = 0; });
    list.forEach(function (s) { if (byRole[s.roleKey] != null) byRole[s.roleKey]++; });
    return {
      total: list.length, byRole: byRole,
      active: list.filter(function (s) { return s.status === 'active'; }).length,
      invitedDemo: list.filter(function (s) { return s.status === 'invited-demo'; }).length,
      deactivated: list.filter(function (s) { return s.status === 'deactivated'; }).length,
      owners: list.filter(function (s) { return s.roleKey === 'owner' && s.status === 'active'; }).length,
      assignees: list.filter(function (s) { return s.status === 'active'; }).map(function (s) { return s.name; })
    };
  }
  function activeOwners(state, exceptId) {
    return (state.staff || []).filter(function (s) {
      return s.roleKey === 'owner' && s.status === 'active' && s.id !== exceptId;
    }).length;
  }
  function inviteStaff(state, input) {
    input = input || {};
    var name = capText(input.name, 80);
    if (!name) return fail('Staff name is required.');
    if (!roleDef(input.roleKey)) return fail('Choose a valid role.');
    var email = capText(input.email, 120);
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('Email does not look valid.');
    var member = { id: 'STAFF-' + (++state.seq.staff), name: name, email: email || null,
      phone: capText(input.phone, 30) || null, roleKey: input.roleKey,
      status: 'invited-demo', addedDate: state.today, lastActiveDate: null };
    state.staff.push(member);
    audit(state, 'staff_invited_demo', member.id,
      name + ' added as ' + input.roleKey + ' (demo record only — no invite email sent)');
    return { ok: true, staff: member };
  }
  function changeStaffRole(state, staffId, roleKey) {
    var member = findById(state.staff || [], staffId);
    if (!member) return fail('Staff member not found: ' + str(staffId));
    if (!roleDef(roleKey)) return fail('Choose a valid role.');
    if (member.roleKey === 'owner' && member.status === 'active' && roleKey !== 'owner' &&
        activeOwners(state, member.id) === 0) {
      return fail('The last active Owner cannot be demoted. Add another Owner first.');
    }
    var old = member.roleKey;
    member.roleKey = roleKey;
    audit(state, 'staff_role_changed', member.id, member.name + ': ' + old + ' -> ' + roleKey);
    return { ok: true, staff: member };
  }
  function setStaffStatus(state, staffId, status) {
    var member = findById(state.staff || [], staffId);
    if (!member) return fail('Staff member not found: ' + str(staffId));
    if (['active', 'deactivated'].indexOf(status) === -1) return fail('Status must be active or deactivated.');
    if (status === 'deactivated' && member.roleKey === 'owner' && member.status === 'active' &&
        activeOwners(state, member.id) === 0) {
      return fail('The last active Owner cannot be deactivated. Add another Owner first.');
    }
    member.status = status;
    audit(state, 'staff_' + status, member.id, member.name + ' is now ' + status +
      ' (audit history is kept)');
    return { ok: true, staff: member };
  }
  function setActor(state, name) {
    state.currentActor = capText(name, 80) || 'Admin';
    return { ok: true, actor: state.currentActor };
  }

  /* Shipping: shipment mirrors order status, never overrides it. */
  var SHIPMENT_STATUSES = ['to-pack', 'packed', 'dispatched-demo', 'in-transit',
    'out-for-delivery', 'delivered', 'ndr', 'rto-initiated', 'rto-received', 'cancelled'];
  function shipmentForOrder(state, orderId) {
    return (state.shipments || []).filter(function (s) { return s.orderId === orderId; })[0] || null;
  }
  function ensureShipment(state, order) {
    if (!state.shipments) state.shipments = [];
    var existing = shipmentForOrder(state, order.id);
    if (existing) return existing;
    var sh = { id: 'SHIP-' + (++state.seq.shipment), orderId: order.id, status: 'to-pack',
      courier: 'Demo courier — not connected', awb: null, packedDate: null,
      dispatchedDate: null, deliveredDate: null, ndrReason: null, ndrAttempts: 0,
      codAmount: order.paymentMethod === 'COD' ? Math.max(0, order.total - (order.creditApplied || 0)) : 0,
      codRemittedDate: null };
    if (order.demo) sh.demo = true;
    state.shipments.push(sh);
    return sh;
  }
  function syncShipmentForOrder(state, order, action) {
    if (!state.shipments || !state.seq || state.seq.shipment == null) return;
    if (['confirm', 'pack', 'ship', 'deliver', 'collect_cod', 'cancel'].indexOf(action) === -1) return;
    if (action === 'cancel' && !shipmentForOrder(state, order.id)) return;
    var sh = ensureShipment(state, order);
    sh.codAmount = order.paymentMethod === 'COD'
      ? Math.max(0, order.total - (order.creditApplied || 0)) : 0;
    if (action === 'pack') { sh.status = 'packed'; sh.packedDate = state.today; }
    if (action === 'ship') {
      sh.status = 'in-transit'; sh.dispatchedDate = state.today;
      sh.awb = 'DEMO-' + order.id;
    }
    if (action === 'deliver') { sh.status = 'delivered'; sh.deliveredDate = state.today; }
    if (action === 'collect_cod') { sh.codRemittedDate = state.today; }
    if (action === 'cancel' && ['to-pack', 'packed'].indexOf(sh.status) !== -1) sh.status = 'cancelled';
  }
  function transitionShipment(state, shipmentId, action, opts) {
    opts = opts || {};
    var sh = findById(state.shipments || [], shipmentId);
    if (!sh) return fail('Shipment not found: ' + str(shipmentId));
    var order = findById(state.orders, sh.orderId);
    if (!order) return fail('Order not found for shipment ' + sh.id + '.');
    if (action === 'pack' || action === 'dispatch' || action === 'deliver') {
      var orderAction = action === 'dispatch' ? 'ship' : action;
      if (action === 'pack' && sh.status !== 'to-pack') return fail('Only a to-pack shipment can be packed (current: ' + sh.status + ').');
      if (action === 'dispatch' && sh.status !== 'packed') return fail('Cannot dispatch before packing (current: ' + sh.status + ').');
      if (action === 'deliver' && ['in-transit', 'out-for-delivery', 'dispatched-demo'].indexOf(sh.status) === -1) {
        return fail('Only an in-transit shipment can be marked delivered (current: ' + sh.status + ').');
      }
      var r = transitionOrder(state, order.id, orderAction, opts);
      if (!r.ok) return r;
      return { ok: true, shipment: sh, order: order };
    }
    if (action === 'out_for_delivery') {
      if (['in-transit', 'dispatched-demo'].indexOf(sh.status) === -1) return fail('Only an in-transit shipment can go out for delivery.');
      sh.status = 'out-for-delivery';
    } else if (action === 'mark_ndr') {
      if (['in-transit', 'out-for-delivery', 'dispatched-demo'].indexOf(sh.status) === -1) return fail('NDR can only be recorded for a dispatched shipment.');
      var reasons = ['not-available', 'wrong-address', 'phone-unreachable', 'refused'];
      if (reasons.indexOf(opts.reason) === -1) return fail('Choose an NDR reason.');
      if ((sh.ndrAttempts || 0) >= 3) return fail('NDR attempt limit reached for ' + sh.id + ' — initiate RTO or resolve the address first.');
      sh.status = 'ndr'; sh.ndrReason = opts.reason; sh.ndrAttempts = (sh.ndrAttempts || 0) + 1;
      sh.ndrAt = state.today; sh.ndrAtIso = nowIsoOf(state, opts);
      if (!Array.isArray(sh.ndrLog)) sh.ndrLog = [];
    } else if (action === 'reattempt') {
      if (sh.status !== 'ndr') return fail('Only an NDR shipment can be reattempted.');
      if ((sh.ndrAttempts || 0) >= 3) return fail('NDR attempt limit reached for ' + sh.id + ' — initiate RTO instead of another reattempt.');
      sh.status = 'out-for-delivery'; sh.ndrReattemptAt = state.today;
    } else if (action === 'initiate_rto') {
      if (['ndr', 'in-transit', 'out-for-delivery'].indexOf(sh.status) === -1) return fail('RTO can only start for a dispatched, undelivered shipment.');
      if (order.status !== 'shipped') return fail('RTO cannot start: order ' + order.id + ' is ' + order.status + ', not shipped.');
      sh.status = 'rto-initiated';
    } else if (action === 'receive_rto') {
      if (sh.status !== 'rto-initiated') return fail('Only an RTO-initiated shipment can be received back.');
      // A delivered/collected order can never be RTO-received: that
      // would restock goods the customer kept and erase collected cash.
      if (order.status !== 'shipped') return fail('RTO cannot be received: order ' + order.id + ' is ' + order.status + ', not shipped.');
      var rtoItemErr = validOrderItems(order);
      if (rtoItemErr) return fail(rtoItemErr);
      aggregateItems(order.items).forEach(function (it) {
        addLedger(state, 'return_restock', it.productId, it.size, it.qty, sh.id,
          'RTO received back into stock (demo shipment)');
      });
      sh.status = 'rto-received';
      order.status = 'cancelled';
      order.stockReserved = false;
      var rtoCash = (state.payments || []).filter(function (pay) {
        return pay.orderId === order.id && pay.method === 'Prepaid' && pay.status === 'paid';
      }).reduce(function (n, pay) { return n + pay.amount; }, 0);
      restoreCreditForOrder(state, order);
      if (order.paymentMethod === 'Prepaid' && order.paymentStatus === 'paid') {
        order.paymentStatus = 'refund_pending';
        if (rtoCash > 0) addPayment(state, order, 'Refund', 'refund_pending', rtoCash);
        order.timeline.push({ at: state.today, event: 'RTO received — order closed, refund pending' });
      } else {
        order.paymentStatus = 'cancelled';
        order.timeline.push({ at: state.today, event: 'RTO received — order closed, no cash to collect' });
      }
    } else {
      return fail('Unknown shipment action: ' + str(action));
    }
    audit(state, 'shipment_' + action, sh.id,
      'Order ' + order.id + ' shipment is now ' + sh.status +
      (sh.ndrReason && action === 'mark_ndr' ? ' (' + sh.ndrReason + ')' : ''));
    return { ok: true, shipment: sh, order: order };
  }
  function shipmentQueue(state, tab) {
    var list = (state.shipments || []).slice();
    var orderById = {};
    state.orders.forEach(function (o) { orderById[o.id] = o; });
    function rows(filterFn) {
      return list.filter(filterFn).map(function (sh) {
        return { shipment: sh, order: orderById[sh.orderId] || null };
      }).filter(function (r) { return !!r.order; });
    }
    if (tab === 'to-pack') {
      // Confirmed orders are the source of truth, shipment or not.
      return state.orders.filter(function (o) { return o.status === 'confirmed'; })
        .map(function (o) { return { shipment: shipmentForOrder(state, o.id), order: o }; });
    }
    if (tab === 'packed') return rows(function (s) { return s.status === 'packed'; });
    if (tab === 'shipped') return rows(function (s) {
      return ['dispatched-demo', 'in-transit', 'out-for-delivery', 'ndr', 'rto-initiated'].indexOf(s.status) !== -1; });
    if (tab === 'ndr') return rows(function (s) { return s.status === 'ndr'; });
    if (tab === 'rto') return rows(function (s) { return ['rto-initiated', 'rto-received'].indexOf(s.status) !== -1; });
    if (tab === 'cod') return codRemittancePending(state);
    return rows(function () { return true; });
  }
  function codRemittancePending(state) {
    // Same rows financeSummary totals (codPendingRows): shipped COD
    // without a shipment row, or with a premature codRemittedDate,
    // still counts until the cash is actually collected.
    return codPendingRows(state);
  }
  function fulfilmentSummary(state) {
    var tabs = {};
    ['to-pack', 'packed', 'shipped', 'ndr', 'rto', 'cod'].forEach(function (t) {
      tabs[t] = shipmentQueue(state, t).length;
    });
    var cod = codRemittancePending(state);
    var dispatched = (state.shipments || []).filter(function (s) { return s.dispatchedDate; });
    var delivered = (state.shipments || []).filter(function (s) { return s.status === 'delivered'; });
    return { tabs: tabs, totalShipments: (state.shipments || []).length,
      codPendingCount: cod.length,
      codPendingAmount: cod.reduce(function (n, r) { return n + r.amount; }, 0),
      ndrRate: dispatched.length ? Math.round(1000 * tabs.ndr / dispatched.length) / 10 : 0,
      rtoRate: dispatched.length ? Math.round(1000 * tabs.rto / dispatched.length) / 10 : 0,
      delivered: delivered.length, dispatched: dispatched.length };
  }

  /* Site Content manager-lite */
  var SITE_PAGE_TRANSITIONS = {
    'draft': ['in-review', 'archived'],
    'in-review': ['approved', 'draft', 'archived'],
    'approved': ['published-demo', 'draft', 'archived'],
    'published-demo': ['draft', 'archived'],
    'archived': ['draft']
  };
  function transitionSitePage(state, pageId, to, opts) {
    opts = opts || {};
    var page = findById(state.sitePages || [], pageId);
    if (!page) return fail('Site page not found: ' + str(pageId));
    var allowed = SITE_PAGE_TRANSITIONS[page.status] || [];
    if (allowed.indexOf(to) === -1) {
      return fail('Page cannot move from ' + page.status + ' to ' + to +
        (to === 'published-demo' ? ' — approval is required first.' : '.'));
    }
    if (to === 'published-demo' && page.kind === 'policy' && opts.actorRole && opts.actorRole !== 'owner') {
      return fail('Policy pages can only be approved for publishing by the Owner role (demo preview check).');
    }
    page.status = to;
    page.updatedDate = state.today;
    page.updatedBy = state.currentActor || 'Admin';
    if (to === 'approved') { page.approvedBy = state.currentActor || 'Admin'; page.approvalDate = state.today; }
    audit(state, 'site_page_' + to, page.id, page.title + ' moved to ' + to +
      (to === 'published-demo' ? ' (demo only — storefront sync NOT CONNECTED, live site unchanged)' : ''));
    return { ok: true, page: page };
  }
  function transitionSiteBanner(state, bannerId, to) {
    var banner = findById(state.siteBanners || [], bannerId);
    if (!banner) return fail('Banner not found: ' + str(bannerId));
    var allowed = { draft: ['active', 'archived'], active: ['paused', 'archived'],
      paused: ['active', 'archived'], archived: ['draft'] };
    if ((allowed[banner.status] || []).indexOf(to) === -1) {
      return fail('Banner cannot move from ' + banner.status + ' to ' + to + '.');
    }
    banner.status = to;
    audit(state, 'site_banner_' + to, banner.id, 'Banner moved to ' + to +
      ' (demo only — storefront sync NOT CONNECTED)');
    return { ok: true, banner: banner };
  }
  function contentSummary(state) {
    var pages = state.sitePages || [], banners = state.siteBanners || [];
    var issues = [];
    pages.forEach(function (p) {
      if (!p.seoTitle) issues.push({ kind: 'missing-seo-title', ref: p.id, detail: p.title + ' has no SEO title.' });
      if (!p.seoDescription) issues.push({ kind: 'missing-seo-description', ref: p.id, detail: p.title + ' has no SEO description.' });
      if (p.kind === 'policy') {
        var age = daysBetween(p.updatedDate, state.today);
        if (age !== null && age > 180) issues.push({ kind: 'stale-policy', ref: p.id,
          detail: p.title + ' policy not reviewed in ' + age + ' days.' });
      }
      if (p.status === 'in-review') issues.push({ kind: 'awaiting-approval', ref: p.id,
        detail: p.title + ' is waiting for approval.' });
    });
    banners.forEach(function (b) {
      if (b.status === 'active' && b.endsDate && b.endsDate < state.today) {
        issues.push({ kind: 'expired-banner-active', ref: b.id,
          detail: 'Banner "' + b.text + '" ended ' + b.endsDate + ' but is still marked active.' });
      }
    });
    if (!state.settings || !state.settings.email) {
      issues.push({ kind: 'missing-contact-email', ref: 'settings',
        detail: 'Support email is not set in Settings, so the Contact page has no confirmed email.' });
    }
    var byStatus = {};
    pages.forEach(function (p) { byStatus[p.status] = (byStatus[p.status] || 0) + 1; });
    return { pages: pages.length, banners: banners.length, byStatus: byStatus,
      activeBanners: banners.filter(function (b) {
        return b.status === 'active' && (!b.endsDate || b.endsDate >= state.today) &&
          (!b.startsDate || b.startsDate <= state.today); }).length,
      issues: issues, issueCount: issues.length };
  }

  /* Purchases (procurement-lite) */
  function purchaseOrderTotal(po) {
    return (po.lines || []).reduce(function (n, l) { return n + l.qty * l.unitCost; }, 0);
  }
  function receivedQtyFor(po, productId, size) {
    return (po.receivedLines || []).filter(function (r) {
      return r.productId === productId && String(r.size) === String(size);
    }).reduce(function (n, r) { return n + r.qty; }, 0);
  }
  function settledQtyFor(po, productId, size) {
    return (po.receivedLines || []).filter(function (r) {
      return r.productId === productId && String(r.size) === String(size);
    }).reduce(function (n, r) { return n + (r.qty || 0) + (r.rejectedQty || 0); }, 0);
  }
  function receivedValueFor(po) {
    return (po.receivedLines || []).reduce(function (n, r) {
      var line = (po.lines || []).filter(function (l) { return l.productId === r.productId && String(l.size) === String(r.size); })[0];
      return n + (line ? (r.qty || 0) * line.unitCost : 0);
    }, 0);
  }
  function incomingBySize(state) {
    var map = {};
    (state.purchaseOrders || []).forEach(function (po) {
      if (['ordered', 'partially-received'].indexOf(po.status) === -1) return;
      (po.lines || []).forEach(function (l) {
        var remaining = l.qty - settledQtyFor(po, l.productId, l.size);
        if (remaining <= 0) return;
        var key = l.productId + '|' + String(l.size);
        map[key] = (map[key] || 0) + remaining;
      });
    });
    return map;
  }
  function vendorPayables(state) {
    return (state.vendors || []).map(function (v) {
      var pos = (state.purchaseOrders || []).filter(function (po) { return po.vendorId === v.id; });
      var total = pos.filter(function (po) { return po.status !== 'cancelled' && po.status !== 'draft'; })
        .reduce(function (n, po) { return n + receivedValueFor(po); }, 0);
      var paid = pos.filter(function (po) { return po.status !== 'cancelled' && po.status !== 'draft'; })
        .reduce(function (n, po) { return n + (po.amountPaid || 0); }, 0);
      return { vendor: v, orders: pos.length, total: total, paid: paid, payable: total - paid };
    });
  }
  function purchaseSummary(state) {
    var pos = state.purchaseOrders || [];
    var byStatus = {};
    pos.forEach(function (po) { byStatus[po.status] = (byStatus[po.status] || 0) + 1; });
    var overdueIncoming = pos.filter(function (po) {
      return ['ordered', 'partially-received'].indexOf(po.status) !== -1 &&
        po.expectedDate && po.expectedDate < state.today;
    });
    var payablePos = pos.filter(function (po) {
      return ['partially-received', 'received'].indexOf(po.status) !== -1 &&
        receivedValueFor(po) - (po.amountPaid || 0) > 0;
    });
    var actionIds = {};
    overdueIncoming.concat(payablePos).forEach(function (po) { actionIds[po.id] = true; });
    var incoming = incomingBySize(state);
    return { total: pos.length, byStatus: byStatus,
      overdueIncoming: overdueIncoming.length, payableOrders: payablePos.length,
      actionCount: Object.keys(actionIds).length,
      payableTotal: vendorPayables(state).reduce(function (n, v) { return n + Math.max(0, v.payable); }, 0),
      incomingUnits: Object.keys(incoming).reduce(function (n, k) { return n + incoming[k]; }, 0) };
  }
  function addVendor(state, input) {
    input = input || {};
    var name = capText(input.name, 100);
    if (!name) return fail('Vendor name is required.');
    var vendor = { id: 'VENDOR-' + (++state.seq.vendor), name: name,
      city: capText(input.city, 60) || null, phone: capText(input.phone, 30) || null,
      paymentTerms: capText(input.paymentTerms, 80) || null };
    state.vendors.push(vendor);
    audit(state, 'vendor_added', vendor.id, name + ' added as a vendor');
    return { ok: true, vendor: vendor };
  }
  function createPurchaseOrder(state, input) {
    input = input || {};
    var vendor = findById(state.vendors || [], input.vendorId);
    if (!vendor) return fail('Vendor not found: ' + str(input.vendorId));
    if (!Array.isArray(input.lines) || !input.lines.length) return fail('Purchase order needs at least one line.');
    var lines = [];
    for (var i = 0; i < input.lines.length; i++) {
      var raw = input.lines[i] || {};
      var product = findProduct(state, raw.productId);
      if (!product) return fail('Product not found: ' + str(raw.productId));
      var size = findSize(product, raw.size);
      if (!size) return fail('Size not found for ' + product.name + ': ' + str(raw.size));
      if (!isPosInt(raw.qty) || raw.qty > 10000) return fail('Quantity must be a whole number up to 10000.');
      var cost = money(raw.unitCost);
      if (!isFinite(cost) || cost <= 0) return fail('Unit cost must be greater than zero (sample costs must be labelled).');
      lines.push({ productId: product.id, size: size.size, qty: raw.qty, unitCost: cost, sampleCost: !!vendor.demo });
    }
    var po = { id: 'PO-' + (++state.seq.purchaseOrder), vendorId: vendor.id, status: 'draft',
      orderedDate: null, expectedDate: input.expectedDate || null, lines: lines,
      receivedLines: [], amountPaid: 0 };
    state.purchaseOrders.push(po);
    audit(state, 'purchase_order_created', po.id,
      'Draft PO for ' + vendor.name + ', Rs ' + purchaseOrderTotal(po));
    return { ok: true, purchaseOrder: po };
  }
  function transitionPurchaseOrder(state, poId, to) {
    var po = findById(state.purchaseOrders || [], poId);
    if (!po) return fail('Purchase order not found: ' + str(poId));
    var allowed = { draft: ['ordered', 'cancelled'], ordered: ['cancelled'],
      'partially-received': [], received: [], cancelled: [] };
    if ((allowed[po.status] || []).indexOf(to) === -1) {
      return fail('Purchase order cannot move from ' + po.status + ' to ' + to + '.');
    }
    po.status = to;
    if (to === 'ordered') po.orderedDate = state.today;
    audit(state, 'purchase_order_' + to, po.id, 'PO is now ' + to +
      (to === 'ordered' ? ' (demo — nothing was sent to the vendor)' : ''));
    return { ok: true, purchaseOrder: po };
  }
  function receivePurchase(state, poId, lines) {
    var po = findById(state.purchaseOrders || [], poId);
    if (!po) return fail('Purchase order not found: ' + str(poId));
    if (['ordered', 'partially-received'].indexOf(po.status) === -1) {
      return fail('Only an ordered purchase order can be received (current: ' + po.status + ').');
    }
    if (!Array.isArray(lines) || !lines.length) return fail('Enter a quantity to receive.');
    // Aggregate duplicate product+size lines first so one call cannot
    // over-receive by repeating the same line.
    var agg = {};
    lines.forEach(function (raw0) {
      var k0 = raw0.productId + '|' + String(raw0.size);
      if (!agg[k0]) agg[k0] = { productId: raw0.productId, size: raw0.size, qty: 0, rejectedQty: 0 };
      agg[k0].qty += raw0.qty == null ? 0 : raw0.qty;
      agg[k0].rejectedQty += raw0.rejectedQty == null ? 0 : raw0.rejectedQty;
    });
    lines = Object.keys(agg).map(function (k) { return agg[k]; });
    // Validate all lines before any ledger write.
    var plan = [];
    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i] || {};
      var line = (po.lines || []).filter(function (l) {
        return l.productId === raw.productId && String(l.size) === String(raw.size);
      })[0];
      if (!line) return fail('That product/size is not on ' + po.id + '.');
      var accepted = raw.qty == null ? 0 : raw.qty;
      var rejected = raw.rejectedQty == null ? 0 : raw.rejectedQty;
      if (!Number.isInteger(accepted) || accepted < 0 || !Number.isInteger(rejected) || rejected < 0 ||
          accepted + rejected === 0) return fail('Receiving quantities must be whole numbers.');
      var remaining = line.qty - settledQtyFor(po, line.productId, line.size);
      if (accepted + rejected > remaining) {
        return fail('Over-receipt blocked: only ' + remaining + ' unit(s) remaining on ' + po.id +
          ' for size ' + line.size + '.');
      }
      plan.push({ line: line, accepted: accepted, rejected: rejected });
    }
    plan.forEach(function (p) {
      if (p.accepted > 0) {
        addLedger(state, 'receiving', p.line.productId, p.line.size, p.accepted, po.id,
          'Received against ' + po.id + ' (sample purchase)');
      }
      po.receivedLines.push({ productId: p.line.productId, size: p.line.size,
        qty: p.accepted, rejectedQty: p.rejected, date: state.today });
    });
    var fully = (po.lines || []).every(function (l) {
      return settledQtyFor(po, l.productId, l.size) >= l.qty;
    });
    po.status = fully ? 'received' : 'partially-received';
    audit(state, 'purchase_received', po.id, 'Receiving recorded; PO is now ' + po.status +
      ' (accepted stock is in the ledger, rejected stock is not)');
    return { ok: true, purchaseOrder: po };
  }
  function recordPurchasePayment(state, poId, amount) {
    var po = findById(state.purchaseOrders || [], poId);
    if (!po) return fail('Purchase order not found: ' + str(poId));
    if (['partially-received', 'received'].indexOf(po.status) === -1) {
      return fail('Vendor payment can only be recorded after goods are received (current: ' + po.status + ').');
    }
    var amt = money(amount);
    if (!isFinite(amt) || amt <= 0) return fail('Payment amount must be greater than zero.');
    var payable = receivedValueFor(po) - (po.amountPaid || 0);
    if (amt > payable) return fail('Payment exceeds the payable balance of Rs ' + payable + ' on ' + po.id + '.');
    po.amountPaid = (po.amountPaid || 0) + amt;
    if (!Array.isArray(po.payments)) po.payments = [];
    po.payments.push({ amount: amt, date: state.today, method: 'Manual', ref: null });
    audit(state, 'purchase_payment', po.id, 'Vendor payment of Rs ' + amt + ' recorded');
    return { ok: true, purchaseOrder: po };
  }
  function productCost(state, productId) {
    var found = null;
    (state.purchaseOrders || []).forEach(function (po) {
      if (po.status === 'cancelled') return;
      (po.lines || []).forEach(function (l) {
        if (l.productId === productId) found = { unitCost: l.unitCost, poId: po.id, sample: true };
      });
    });
    return found;
  }
  function marginGuard(state, productId) {
    var product = findProduct(state, productId);
    if (!product) return null;
    var cost = productCost(state, productId);
    if (!cost) return { productId: productId, price: product.price, cost: null,
      margin: null, marginPct: null, sample: false, belowFloor: false,
      note: 'No product cost recorded — margin cannot be checked.' };
    var margin = product.price - cost.unitCost;
    var pct = product.price > 0 ? Math.round(1000 * margin / product.price) / 10 : 0;
    return { productId: productId, price: product.price, cost: cost.unitCost,
      margin: margin, marginPct: pct, sample: true, poId: cost.poId,
      belowFloor: pct < 30,
      note: 'Sample cost from ' + cost.poId + ' — not a verified real cost. Demo margin floor: 30%.' };
  }
  function reorderSuggestions(state, limit) {
    var incoming = incomingBySize(state);
    var balMap = ledgerBalances(state);
    var wait = {};
    (state.waitlist || []).filter(function (w) { return w.status === 'waiting'; })
      .forEach(function (w) {
        var k = w.productId + '|' + String(w.size);
        wait[k] = (wait[k] || 0) + 1;
      });
    var out = [];
    state.products.forEach(function (p) {
      if (p.visible === false) return;
      (p.sizes || []).forEach(function (sz) {
        var avail = availFrom(balMap, p.id, sz.size);
        if (avail > 1000) return; // stock-to-confirm anomaly, never suggest from it
        var k = p.id + '|' + String(sz.size);
        var inc = incoming[k] || 0, waiting = wait[k] || 0;
        if (avail <= 2 || waiting > 0) {
          var suggested = Math.max(0, 5 - avail - inc + waiting);
          if (suggested > 0) out.push({ productId: p.id, name: p.name, size: sz.size,
            available: avail, incoming: inc, waitlist: waiting, suggestedQty: suggested });
        }
      });
    });
    out.sort(function (a, b) { return b.suggestedQty - a.suggestedQty; });
    return out.slice(0, limit || 10);
  }

  /* Audit Log view */
  function auditArea(action) {
    var a = str(action);
    if (/^payment_|^refund_/.test(a)) return 'payments';
    if (/^return_|^credit_/.test(a)) return 'returns';
    if (/^order_/.test(a)) return 'orders';
    if (/^stock_|^shipment_/.test(a)) return 'stock';
    if (/^price_|^visibility_/.test(a)) return 'price';
    if (/^settings_|^site_/.test(a)) return 'settings';
    if (/^consent_|^opt_out/.test(a)) return 'consent';
    if (/^expense_|^purchase_/.test(a)) return 'finance';
    if (/^staff_/.test(a)) return 'staff';
    if (/^automation_|^messaging_|^campaign_|^post_/.test(a)) return 'automations';
    if (/^export_|^restore_|^backup_/.test(a)) return 'data';
    return 'other';
  }
  function auditQuery(state, filters) {
    filters = filters || {};
    var q = str(filters.q).trim().toLowerCase();
    return (state.audit || []).map(function (e, i) {
      return { at: e.at, actor: e.actor || '— (before staff records)', action: e.action,
        area: auditArea(e.action), ref: e.ref || '', detail: e.detail || '', index: i };
    }).filter(function (e) {
      if (filters.area && filters.area !== 'all' && e.area !== filters.area) return false;
      if (filters.actor && filters.actor !== 'all' && e.actor !== filters.actor) return false;
      if (filters.from && e.at < filters.from) return false;
      if (filters.to && e.at > filters.to) return false;
      if (q && (e.action + ' ' + e.ref + ' ' + e.detail + ' ' + e.actor).toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).reverse();
  }
  function auditSummary(state) {
    var byArea = {}, byActor = {};
    (state.audit || []).forEach(function (e) {
      var area = auditArea(e.action);
      byArea[area] = (byArea[area] || 0) + 1;
      var actor = e.actor || '— (before staff records)';
      byActor[actor] = (byActor[actor] || 0) + 1;
    });
    function lastMatching(re) {
      var list = (state.audit || []).filter(function (e) { return re.test(e.action); });
      return list.length ? list[list.length - 1] : null;
    }
    return { total: (state.audit || []).length, byArea: byArea, byActor: byActor,
      actors: Object.keys(byActor).sort(),
      lastPriceChange: lastMatching(/^price_/), lastSettingsChange: lastMatching(/^settings_/) };
  }

  /* Data & Backup: real export of demo records, validated restore guard */
  var EXPORT_KINDS = {
    orders: ['id', 'customerId', 'status', 'paymentMethod', 'paymentStatus', 'channel', 'total', 'creditApplied', 'codShortfall', 'assignedTo', 'createdAt', 'createdAtIso', 'deliveredAt'],
    customers: ['id', 'name', 'phone', 'city', 'consent', 'joined', 'leadSource'],
    products: ['id', 'slug', 'name', 'category', 'price', 'visible'],
    payments: ['id', 'orderId', 'customerId', 'method', 'status', 'amount', 'at', 'refundedAt', 'refundMethod', 'refundRef'],
    returns: ['id', 'orderId', 'customerId', 'status', 'requestedAt', 'creditAmount'],
    credits: ['id', 'customerId', 'returnId', 'amount', 'balance', 'redeemedAmount', 'expiresAt', 'status', 'at'],
    expenses: ['id', 'label', 'category', 'amount', 'at'],
    leads: ['id', 'name', 'phone', 'source', 'status', 'createdDate'],
    staff: ['id', 'name', 'email', 'roleKey', 'status', 'addedDate'],
    vendors: ['id', 'name', 'city', 'paymentTerms'],
    purchaseOrders: ['id', 'vendorId', 'status', 'orderedDate', 'expectedDate', 'amountPaid'],
    shipments: ['id', 'orderId', 'status', 'awb', 'codAmount', 'dispatchedDate', 'deliveredDate'],
    sitePages: ['id', 'slug', 'title', 'kind', 'status', 'updatedDate'],
    audit: ['at', 'actor', 'action', 'ref', 'detail']
  };
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function exportCsv(state, kind) {
    var fields = EXPORT_KINDS[kind];
    if (!fields) return null;
    var rows = (state[kind] || []).map(function (r) {
      return fields.map(function (f) { return csvCell(r[f]); }).join(',');
    });
    return fields.join(',') + '\n' + rows.join('\n') + (rows.length ? '\n' : '');
  }
  function exportJson(state) { return JSON.stringify(state, null, 2); }
  function recordExport(state, kind) {
    // Client-recorded only: explicitly unverified. The server owns
    // backupLog and strips client entries on save; verified entries
    // are written only by server snapshot/export/cron flows.
    var entry = { id: 'BACKUP-' + (++state.seq.backup), kind: 'export', format: kind,
      date: state.today, actor: state.currentActor || 'Admin',
      verified: false, source: 'client' };
    state.backupLog.push(entry);
    audit(state, 'export_generated', entry.id,
      'Export file generated (' + kind + ') — save it somewhere safe; no server backup was taken');
    return { ok: true, entry: entry };
  }
  function validateImport(text) {
    var parsed;
    try { parsed = JSON.parse(str(text)); }
    catch (e) { return { ok: false, errors: ['File is not valid JSON.'] }; }
    var v = validateState(parsed);
    if (!v.ok) return { ok: false, errors: v.errors };
    return { ok: true, state: parsed, errors: [], counts: {
      orders: parsed.orders.length, customers: parsed.customers.length,
      products: parsed.products.length, today: parsed.today } };
  }
  function recordRestore(state) {
    var entry = { id: 'BACKUP-' + (++state.seq.backup), kind: 'restore', format: 'json',
      date: state.today, actor: state.currentActor || 'Admin',
      verified: false, source: 'client' };
    state.backupLog.push(entry);
    audit(state, 'restore_completed', entry.id,
      'Workspace restored from an imported file after validation (demo browser storage)');
    return { ok: true, entry: entry };
  }
  function backupSummary(state) {
    var log = state.backupLog || [];
    var exports = log.filter(function (b) { return b.kind === 'export'; });
    var restores = log.filter(function (b) { return b.kind === 'restore'; });
    // Verified = server-originated (snapshot/export/cron). Legacy
    // client-recorded entries have no verified flag and are presented
    // as unverified. Overdue counts ONLY verified exports once any
    // verified entry exists, so a legacy/client entry can no longer
    // suppress the signal; until the first verified entry exists,
    // legacy entries still count, to avoid a false overdue alarm on
    // day one (Phase 2 lane B decision).
    var verifiedExports = exports.filter(function (b) { return b.verified === true; });
    var counted = verifiedExports.length ? verifiedExports : exports;
    var lastExport = counted.length ? counted[counted.length - 1] : null;
    var days = lastExport ? daysBetween(lastExport.date, state.today) : null;
    return { total: log.length, exports: exports.length, restores: restores.length,
      verifiedExports: verifiedExports.length,
      unverifiedEntries: log.filter(function (b) { return b.verified !== true; }).length,
      lastExport: lastExport,
      lastExportVerified: !!(lastExport && lastExport.verified === true),
      lastRestore: restores.length ? restores[restores.length - 1] : null,
      daysSinceExport: days, exportOverdue: !lastExport || (days !== null && days > 30) };
  }

  /* Ranked cross-department priorities for Action Centre */
  function priorityList(state) {
    var c = actionCounts(state);
    var rows = [];
    function add(rank, category, title, count, module, filter, detail) {
      if (count > 0) rows.push({ rank: rank, category: category, title: title,
        count: count, module: module, filter: filter || '', detail: detail || '' });
    }
    add(1, 'Money at risk', 'Payment exceptions', c.paymentExceptions, 'finance', 'exceptions', 'Orders listed in Finance');
    add(1, 'Money at risk', 'COD cash pending', c.codRemittancePendingCount, 'shipping', 'cod',
      '\u20B9' + c.codRemittancePendingAmount.toLocaleString('en-IN') + ' COD receivable pending (in transit / delivered uncollected) — reconciles to Finance');
    add(1, 'Money at risk', 'Vendor payables due', c.purchasePayableOrders, 'purchases', 'payable',
      '\u20B9' + c.vendorPayableTotal.toLocaleString('en-IN') + ' payable on sample purchase orders');
    add(2, 'Customer waiting', 'Support issues past response target', c.issuesBreached, 'support', 'breached', 'Open issues past their SLA date');
    add(2, 'Customer waiting', 'Unread messages', c.unreadChats, 'inbox', 'unread', 'Unread across conversations');
    add(2, 'Customer waiting', 'Leads needing action', c.leadsNeedingAction, 'leads', 'needing-action', 'Stale new leads plus follow-ups due');
    add(3, 'Order stuck', 'New orders to confirm', c.newOrders, 'orders', 'new', 'Orders waiting for confirmation');
    add(3, 'Order stuck', 'Orders to pack', c.toPack, 'shipping', 'to-pack', 'Confirmed orders in the packing queue');
    add(3, 'Order stuck', 'Failed deliveries (NDR)', c.shippingNdr, 'shipping', 'ndr', 'Needs reattempt, address fix or RTO');
    add(3, 'Order stuck', 'Returns pending inspection', c.returnsPending, 'returns', 'pending', c.overdueReturns + ' overdue');
    add(4, 'Stock risk', 'Out / low stock products', c.lowStock, 'inventory', 'low', 'Visible products with a size at 2 or less');
    add(4, 'Stock risk', 'Overdue incoming purchase orders', c.purchaseOverdueIncoming, 'purchases', 'overdue-incoming', 'Expected date has passed');
    add(5, 'Hygiene', 'Reviews to moderate', c.reviewsToModerate, 'reviews', '', 'Received reviews waiting to publish');
    add(5, 'Hygiene', 'Site content issues', c.siteContentIssues, 'sitecontent', '', 'SEO, stale policy, banner and contact checks');
    add(5, 'Hygiene', 'Data export overdue', c.exportOverdue, 'backup', '', 'No recent export file recorded');
    rows.sort(function (a, b) { return a.rank - b.rank || b.count - a.count; });
    return rows;
  }

  /* ---------------- Lane 2 product: notifications, saved views, owner
     digest, order guard, festival mode, Copilot action drafts ---------
     All derived figures are computed from records at call time; nothing
     here invents a number. Persisted preferences/drafts live inside
     settings (savedViews, notificationReads, festival, copilotDrafts)
     so no schema migration is needed; authorizeSettingsDiff is the
     server-side role gate for those settings sub-objects. Copilot
     drafts are proposals only: approval never executes anything. */

  var SAVED_VIEW_FILTERS = {
    orders: ['orderFilter'], returns: ['returnFilter'], leads: ['leadFilter'],
    tasks: ['taskFilter'], shipping: ['shipTab'], support: ['issueFilter'],
    inventory: ['invLowOnly', 'invConfirmOnly', 'invSearch'],
    reviews: ['reviewFilter'], purchases: ['purchaseFilter'], inbox: ['inboxFilter']
  };

  function settingsOf(state) {
    state.settings = state.settings || {};
    return state.settings;
  }
  function phoneCore(v) {
    var d = str(v).replace(/\D/g, '');
    if (d.length === 12 && d.slice(0, 2) === '91') d = d.slice(2);
    if (d.length === 11 && d.charAt(0) === '0') d = d.slice(1);
    return d.length === 10 ? d : '';
  }
  function itemsSignature(order) {
    return aggregateItems(order.items || []).map(function (it) {
      return it.productId + '|' + String(it.size) + '|' + it.qty;
    }).sort().join(';');
  }

  /* Deterministic order-review guard. Flags are rules over records, not
     a probability score: every flag names its evidence. Address/phone
     flags need unmasked records, so callers must not show them to
     warehouse/viewer (their payload is PII-masked server-side). */
  function orderGuard(state, orderOrId) {
    var order = (orderOrId && typeof orderOrId === 'object')
      ? orderOrId : findById(state.orders || [], orderOrId);
    if (!order) return { orderId: str(orderOrId), level: 'unknown', flags: [] };
    var flags = [];
    function flag(code, severity, label, detail, evidence) {
      flags.push({ code: code, severity: severity, label: label,
        detail: detail, evidence: evidence || [order.id] });
    }
    var open = ['new', 'confirmed', 'packed'].indexOf(order.status) !== -1;
    var customer = findById(state.customers || [], order.customerId);
    var isCodOrder = order.paymentMethod === 'COD';
    if (open) {
      var address = capText(order.deliveryAddress, 300);
      if (!address) {
        flag('address_missing', isCodOrder ? 'high' : 'medium', 'No delivery address on record',
          'Confirm the full delivery address before dispatch; none is stored on this order.');
      } else {
        if (address.length < 12) {
          flag('address_short', 'medium', 'Delivery address looks incomplete',
            'Stored address is under 12 characters; confirm house number, street and landmark.');
        }
        var pin = capText(order.deliveryPin, 10);
        if (!pin) flag('pin_missing', 'medium', 'PIN code missing',
          'No delivery PIN is stored; courier routing needs it.');
        else if (!/^[1-9]\d{5}$/.test(pin)) flag('pin_invalid', 'high', 'PIN code invalid',
          'Stored PIN is not a 6-digit Indian PIN; correct it before dispatch.');
        if (!capText(order.deliveryCity, 80)) flag('city_missing', 'low', 'Delivery city missing',
          'No delivery city is stored on this order.');
      }
      var phone = phoneCore(order.customerPhone || (customer && customer.phone));
      if (!phone) {
        flag('phone_invalid', 'high', 'Customer phone missing or invalid',
          'No valid 10-digit phone is on record; delivery/COD confirmation will fail.');
      } else {
        var dupCustomer = (state.customers || []).filter(function (c) {
          return c.id !== order.customerId && phoneCore(c.phone) === phone;
        })[0];
        if (dupCustomer) flag('duplicate_customer_phone', 'low', 'Same phone on another customer record',
          'Phone also appears on customer ' + dupCustomer.id + '; check for a duplicate customer record.',
          [order.id, dupCustomer.id]);
      }
      if (isCodOrder && !order.codVerified) {
        flag('cod_unverified', 'medium', 'COD not verified',
          'Verify this COD order with the customer before dispatch.');
      }
    }
    if (order.status !== 'cancelled') {
      var sig = itemsSignature(order);
      var phone2 = phoneCore(order.customerPhone || (customer && customer.phone));
      var dup = (state.orders || []).filter(function (o) {
        if (o.id === order.id || o.status === 'cancelled') return false;
        var samePerson = o.customerId === order.customerId ||
          (phone2 && phoneCore(o.customerPhone) === phone2);
        if (!samePerson || itemsSignature(o) !== sig) return false;
        var gap = daysBetween(order.createdAt, o.createdAt);
        return gap !== null && Math.abs(gap) <= 1;
      })[0];
      if (dup) flag('possible_duplicate_order', 'high', 'Possible duplicate order',
        'Same customer, same items as ' + dup.id + ' within one day; confirm before packing both.',
        [order.id, dup.id]);
    }
    var customerOrderIds = {};
    (state.orders || []).forEach(function (o) {
      if (o.customerId === order.customerId && o.id !== order.id) customerOrderIds[o.id] = true;
    });
    var priorRto = (state.shipments || []).filter(function (sh) {
      return customerOrderIds[sh.orderId] &&
        (sh.status === 'rto-initiated' || sh.status === 'rto-received');
    })[0];
    if (priorRto && open) flag('prior_rto', 'high', 'Customer has a prior RTO',
      'Shipment ' + priorRto.id + ' for this customer returned to origin; verify address and intent first.',
      [order.id, priorRto.id]);
    var priorNdr = (state.shipments || []).filter(function (sh) {
      return customerOrderIds[sh.orderId] && (sh.ndrAttempts || 0) >= 2;
    })[0];
    if (priorNdr && open && !priorRto) flag('prior_ndr', 'medium', 'Customer had repeated failed deliveries',
      'Shipment ' + priorNdr.id + ' had ' + priorNdr.ndrAttempts + ' failed delivery attempts.',
      [order.id, priorNdr.id]);
    var level = flags.some(function (f) { return f.severity === 'high'; }) ? 'high'
      : flags.some(function (f) { return f.severity === 'medium'; }) ? 'medium'
      : flags.length ? 'low' : 'clear';
    return { orderId: order.id, level: level, flags: flags };
  }

  /* Notification Centre: derived live from records (no stored copies,
     no external send). Read state is per user in settings. */
  function notificationCentre(state, opts) {
    opts = opts || {};
    var roleKey = opts.roleKey || null;
    var allowed = roleKey ? modulesForRole(roleKey) : null;
    var reads = ((state.settings || {}).notificationReads || {})[opts.userName] || {};
    var items = [];
    function add(kind, severity, title, detail, module, refId, at, record) {
      if (allowed && allowed.indexOf(module) === -1) return;
      var id = kind + ':' + refId;
      items.push({ id: id, kind: kind, severity: severity, title: title,
        detail: detail, module: module, refId: refId, at: at || null,
        demo: !!(record && record.demo), read: !!reads[id] });
    }
    (state.orders || []).forEach(function (o) {
      if (o.status !== 'new') return;
      var age = daysBetween(o.createdAt, state.today);
      add('order_new', age !== null && age >= 2 ? 'high' : 'medium',
        'New order ' + o.id + ' to confirm',
        o.paymentMethod + ' · ₹' + (o.total || 0) + (age !== null && age > 0 ? ' · ' + age + ' day(s) old' : ''),
        'orders', o.id, o.createdAt, o);
    });
    paymentExceptionOrders(state).forEach(function (o) {
      add('payment_exception', 'high', 'Payment exception on ' + o.id,
        o.paymentMethod + ' · ' + o.paymentStatus + ' · Rs ' + (o.total || 0),
        'finance', o.id, o.createdAt, o);
    });
    (state.payments || []).forEach(function (p) {
      if (p.status !== 'refund_pending') return;
      add('refund_pending', 'high', 'Refund pending for ' + p.orderId,
        '₹' + (p.amount || 0) + ' refund is recorded as pending payout.',
        'finance', p.id, p.at || p.date, p);
    });
    (state.returns || []).forEach(function (r) {
      if (r.status !== 'pending_inspection') return;
      var age = daysBetween(r.requestedAt, state.today);
      add('return_pending', age !== null && age > 2 ? 'high' : 'medium',
        'Return ' + r.id + ' pending inspection',
        'Order ' + r.orderId + (age !== null && age > 2 ? ' · overdue by ' + (age - 2) + ' day(s)' : ''),
        'returns', r.id, r.requestedAt, r);
    });
    (state.shipments || []).forEach(function (sh) {
      if (sh.status === 'ndr') add('shipment_ndr', 'high',
        'Failed delivery (NDR) ' + sh.id,
        'Order ' + sh.orderId + ' · ' + (sh.ndrReason || 'reason not recorded') +
          ' · attempts ' + (sh.ndrAttempts || 0), 'shipping', sh.id, sh.dispatchedDate, sh);
      if (sh.status === 'rto-initiated') add('shipment_rto', 'medium',
        'RTO in progress ' + sh.id, 'Order ' + sh.orderId + ' is returning to origin.',
        'shipping', sh.id, sh.dispatchedDate, sh);
    });
    (state.chats || []).forEach(function (c) {
      if ((c.unread || 0) > 0) add('chat_unread', 'medium',
        c.unread + ' unread message(s)', 'Conversation ' + c.id + ' has unread messages.',
        'inbox', c.id, null, c);
    });
    var leadSeen = {};
    staleLeads(state).concat(leadFollowUpsDue(state)).forEach(function (l) {
      if (leadSeen[l.id]) return;
      leadSeen[l.id] = true;
      add('lead_action', 'medium', 'Lead ' + l.id + ' needs action',
        'Status ' + l.status + ' · source ' + (l.source || 'unknown'),
        'leads', l.id, l.createdDate, l);
    });
    (state.tasks || []).forEach(function (t) {
      if (!t.done && t.due && daysBetween(t.due, state.today) > 0) {
        add('task_overdue', 'medium', 'Overdue task: ' + capText(t.title, 80),
          'Due ' + t.due + '.', 'tasks', t.id, t.due, t);
      }
    });
    var health = stockHealth(state);
    if (health.out + health.low > 0) {
      add('low_stock', health.out > 0 ? 'high' : 'medium', 'Stock needs attention',
        health.out + ' product(s) with a size out of stock, ' + health.low + ' low (1-2).',
        'inventory', 'stock-health', state.today, null);
    }
    if (roleKey !== 'warehouse' && roleKey !== 'viewer') {
      (state.orders || []).forEach(function (o) {
        if (['new', 'confirmed', 'packed'].indexOf(o.status) === -1) return;
        var g = orderGuard(state, o);
        if (g.level === 'high') add('order_guard', 'high',
          'Order guard: ' + o.id + ' needs review',
          g.flags.filter(function (f) { return f.severity === 'high'; })
            .map(function (f) { return f.label; }).join('; '),
          'orders', o.id, o.createdAt, o);
      });
    }
    var fest = festivalStatus(state);
    if (fest.state === 'capacity-reached' || fest.state === 'cutoff-passed') {
      add('festival', 'medium', 'Festival mode: ' + fest.state.replace(/-/g, ' '),
        fest.banner, 'action', 'festival', state.today, null);
    }
    var sevRank = { high: 0, medium: 1, low: 2 };
    items.sort(function (a, b) {
      return sevRank[a.severity] - sevRank[b.severity] ||
        String(b.at || '').localeCompare(String(a.at || '')) ||
        a.id.localeCompare(b.id);
    });
    var capped = items.slice(0, 100);
    return { items: capped, totalCount: items.length,
      unreadCount: capped.filter(function (i) { return !i.read; }).length,
      generatedAt: state.today,
      basis: 'Computed from current records. Nothing is sent externally.' };
  }
  function markNotificationsRead(state, userName, ids) {
    var name = capText(userName, 80);
    if (!name) return fail('User name is required.');
    if (!Array.isArray(ids) || !ids.length) return fail('No notifications selected.');
    var s = settingsOf(state);
    s.notificationReads = s.notificationReads || {};
    var mine = s.notificationReads[name] || {};
    ids.slice(0, 200).forEach(function (id) { mine[capText(id, 120)] = state.today; });
    var keys = Object.keys(mine);
    if (keys.length > 500) {
      keys.sort(function (a, b) { return String(mine[a]).localeCompare(String(mine[b])); });
      keys.slice(0, keys.length - 500).forEach(function (k) { delete mine[k]; });
    }
    s.notificationReads[name] = mine;
    return { ok: true, readCount: Object.keys(mine).length };
  }

  /* Owner exception digest: computed sections with evidence refs.
     Returns null for non-owners so the UI cannot render it by mistake;
     the server also strips finance for low roles. */
  function ownerExceptionDigest(state, roleKey) {
    if (roleKey !== 'owner') return null;
    var sections = [];
    function section(key, title, rows, amount, module, detail) {
      if (!rows.length) return;
      sections.push({ key: key, title: title, count: rows.length,
        amount: amount == null ? null : amount, module: module, detail: detail,
        evidence: rows.slice(0, 5).map(function (r) {
          return { label: r.id, module: module, refId: r.id, demo: !!r.demo };
        }) });
    }
    var exceptions = paymentExceptionOrders(state);
    section('payment_exceptions', 'Payment exceptions', exceptions,
      exceptions.reduce(function (n, o) { return n + (o.total || 0); }, 0),
      'finance', 'Order value at risk; not collected cash.');
    var refunds = (state.payments || []).filter(function (p) { return p.status === 'refund_pending'; });
    section('refunds_pending', 'Refunds pending payout', refunds,
      refunds.reduce(function (n, p) { return n + (p.amount || 0); }, 0),
      'finance', 'Recorded as pending; payout not yet recorded.');
    var codRows = codPendingRows(state);
    section('cod_pending', 'COD receivable pending',
      codRows.map(function (r) { return { id: r.order.id, demo: r.order.demo }; }),
      codRows.reduce(function (n, r) { return n + (r.amount || 0); }, 0),
      'shipping', 'In transit / delivered uncollected; reconciles to Finance.');
    var stuckNew = (state.orders || []).filter(function (o) {
      var age = daysBetween(o.createdAt, state.today);
      return o.status === 'new' && age !== null && age >= 1;
    });
    section('stuck_new_orders', 'New orders waiting 1+ day', stuckNew, null,
      'orders', 'Unconfirmed orders age into cancellations and RTO risk.');
    var ndr = (state.shipments || []).filter(function (sh) {
      return sh.status === 'ndr' || sh.status === 'rto-initiated';
    });
    section('ndr_rto', 'Failed deliveries / RTO', ndr, null,
      'shipping', 'Needs reattempt, address fix, or RTO receipt.');
    var overdueReturns = (state.returns || []).filter(function (r) {
      var age = daysBetween(r.requestedAt, state.today);
      return r.status === 'pending_inspection' && age !== null && age > 2;
    });
    section('overdue_returns', 'Returns inspection overdue', overdueReturns, null,
      'returns', 'Pending inspection for more than 2 days.');
    var guardHigh = (state.orders || []).filter(function (o) {
      return ['new', 'confirmed', 'packed'].indexOf(o.status) !== -1 &&
        orderGuard(state, o).level === 'high';
    });
    section('order_guard', 'Orders flagged by address/duplicate/RTO guard', guardHigh, null,
      'orders', 'Deterministic record checks; review before dispatch.');
    var health = stockHealth(state);
    if (health.out + health.low > 0) {
      sections.push({ key: 'stock', title: 'Out / low stock products',
        count: health.out + health.low, amount: null, module: 'inventory',
        detail: health.out + ' out of stock (a size at zero), ' + health.low + ' low (1-2).',
        evidence: (health.lowest || []).slice(0, 5).map(function (r) {
          return { label: r.name || r.productId, module: 'inventory', refId: r.productId };
        }) });
    }
    var leadSeen = {}, leads = [];
    staleLeads(state).concat(leadFollowUpsDue(state)).forEach(function (l) {
      if (!leadSeen[l.id]) { leadSeen[l.id] = true; leads.push(l); }
    });
    section('leads_action', 'Leads needing action', leads, null,
      'leads', 'Stale new leads plus follow-ups due.');
    var overdueTasks = (state.tasks || []).filter(function (t) {
      return !t.done && t.due && daysBetween(t.due, state.today) > 0;
    });
    section('overdue_tasks', 'Overdue tasks', overdueTasks, null,
      'tasks', 'Open tasks past their due date.');
    var drafts = ((state.settings || {}).copilotDrafts || [])
      .filter(function (d) { return d.status === 'draft'; });
    section('copilot_drafts', 'Copilot action drafts awaiting your approval', drafts, null,
      'copilot', 'Drafts never execute on their own; approval only records your decision.');
    return { generatedAt: state.today, sections: sections,
      basis: 'Computed from current records. Sections can overlap; amounts are labelled per section.' };
  }

  /* Festival mode basics: an internal admin banner with honest states.
     It does not publish to the storefront and does not block orders. */
  function festivalStatus(state) {
    var f = (state.settings || {}).festival || {};
    var base = { enabled: !!f.enabled, name: capText(f.name, 80),
      startsDate: f.startsDate || null, cutoffDate: f.cutoffDate || null,
      capacityOrders: Number.isInteger(f.capacityOrders) ? f.capacityOrders : null,
      ordersInWindow: 0, state: 'off', banner: '' };
    if (!f.enabled) return base;
    var from = f.startsDate || state.today;
    base.ordersInWindow = (state.orders || []).filter(function (o) {
      var d = String(o.createdAt || '').slice(0, 10);
      return o.status !== 'cancelled' && d >= from &&
        (!f.cutoffDate || d <= f.cutoffDate);
    }).length;
    if (f.cutoffDate && state.today > f.cutoffDate) base.state = 'cutoff-passed';
    else if (base.capacityOrders && base.ordersInWindow >= base.capacityOrders) base.state = 'capacity-reached';
    else if (base.capacityOrders && base.ordersInWindow >= Math.ceil(base.capacityOrders * 0.8)) base.state = 'near-capacity';
    else base.state = 'open';
    base.banner = (base.name || 'Festival mode') + ': ' + base.state.replace(/-/g, ' ') +
      ' · ' + base.ordersInWindow + ' order(s) since ' + from +
      (base.capacityOrders ? ' of ' + base.capacityOrders + ' capacity' : ' · capacity not set') +
      (f.cutoffDate ? ' · cutoff ' + f.cutoffDate : ' · no cutoff date set') +
      '. Internal banner only — not published to the storefront and orders are not blocked.';
    return base;
  }
  function updateFestival(state, input) {
    input = input || {};
    var enabled = !!input.enabled;
    var name = capText(input.name, 80);
    if (enabled && !name) return fail('Festival name is required when festival mode is on.');
    var starts = capText(input.startsDate, 10) || null;
    var cutoff = capText(input.cutoffDate, 10) || null;
    if (starts && dayNum(starts) === null) return fail('Festival start date is not a valid date.');
    if (cutoff && dayNum(cutoff) === null) return fail('Festival cutoff date is not a valid date.');
    if (starts && cutoff && cutoff < starts) return fail('Festival cutoff cannot be before the start date.');
    var capacity = null;
    if (input.capacityOrders != null && input.capacityOrders !== '') {
      capacity = Number(input.capacityOrders);
      if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000) {
        return fail('Festival capacity must be a whole number of orders between 1 and 100000, or blank.');
      }
    }
    var s = settingsOf(state);
    s.festival = { enabled: enabled, name: name, startsDate: starts,
      cutoffDate: cutoff, capacityOrders: capacity };
    audit(state, 'festival_updated', 'settings',
      enabled ? 'Festival mode on: ' + name : 'Festival mode off');
    return { ok: true, festival: s.festival, status: festivalStatus(state) };
  }

  /* Saved views: named filter sets per module, persisted in settings. */
  function cleanSavedFilters(module, filters) {
    var allow = SAVED_VIEW_FILTERS[module];
    if (!allow) return null;
    var out = {};
    allow.forEach(function (k) {
      var v = (filters || {})[k];
      if (typeof v === 'boolean') out[k] = v;
      else if (v != null) out[k] = capText(v, 80);
    });
    return out;
  }
  function listSavedViews(state, module) {
    return (((state.settings || {}).savedViews) || []).filter(function (v) {
      return !module || v.module === module;
    });
  }
  function saveSavedView(state, input) {
    input = input || {};
    var name = capText(input.name, 60);
    if (!name) return fail('Saved view name is required.');
    var filters = cleanSavedFilters(input.module, input.filters);
    if (!filters) return fail('Saved views are not available for module: ' + str(input.module));
    var createdBy = capText(input.createdBy, 80);
    if (!createdBy) return fail('Saved view owner is required.');
    var s = settingsOf(state);
    s.savedViews = s.savedViews || [];
    if (s.savedViews.length >= 50) return fail('Saved view limit reached (50). Delete one first.');
    var view = { id: 'VIEW-' + state.today.replace(/-/g, '') + '-' +
        (s.savedViews.length + 1) + '-' + Math.abs(name.split('').reduce(function (n, ch) {
          return (n * 31 + ch.charCodeAt(0)) | 0;
        }, 7)),
      name: name, module: input.module, filters: filters,
      createdBy: createdBy, createdAt: state.today };
    if (s.savedViews.some(function (v) { return v.id === view.id; })) {
      view.id += '-' + s.savedViews.filter(function (v) { return v.module === input.module; }).length;
    }
    s.savedViews.push(view);
    audit(state, 'saved_view_created', view.id, name + ' (' + input.module + ')');
    return { ok: true, view: view };
  }
  function deleteSavedView(state, viewId, actor, roleKey) {
    var s = settingsOf(state);
    var view = findById(s.savedViews || [], viewId);
    if (!view) return fail('Saved view not found: ' + str(viewId));
    if (roleKey !== 'owner' && roleKey !== 'manager' && view.createdBy !== capText(actor, 80)) {
      return fail('You can only delete your own saved views.');
    }
    s.savedViews = s.savedViews.filter(function (v) { return v.id !== viewId; });
    audit(state, 'saved_view_deleted', viewId, view.name + ' (' + view.module + ')');
    return { ok: true, view: view };
  }

  /* Copilot action drafts: deterministic proposals from records.
     Approval records the owner decision only — it never executes. */
  function generateCopilotDrafts(state, input) {
    input = input || {};
    var createdBy = capText(input.createdBy, 80);
    if (!createdBy) return fail('Draft creator is required.');
    var s = settingsOf(state);
    s.copilotDrafts = s.copilotDrafts || [];
    var openKeys = {};
    s.copilotDrafts.forEach(function (d) {
      if (d.status === 'draft') openKeys[d.sourceKey] = true;
    });
    var created = [];
    function propose(sourceKey, title, body, evidence) {
      if (openKeys[sourceKey] || created.length >= 20) return;
      var draft = { id: 'DRAFT-' + state.today.replace(/-/g, '') + '-' +
          (s.copilotDrafts.length + created.length + 1),
        sourceKey: sourceKey, title: capText(title, 120), body: capText(body, 600),
        evidence: evidence, status: 'draft', createdBy: createdBy,
        createdAt: state.today, decidedBy: null, decidedAt: null };
      created.push(draft);
      openKeys[sourceKey] = true;
    }
    (state.orders || []).forEach(function (o) {
      if (o.paymentMethod === 'COD' && !o.codVerified &&
          ['new', 'confirmed', 'packed'].indexOf(o.status) !== -1) {
        propose('cod_verify:' + o.id, 'Verify COD for ' + o.id,
          'Contact the customer to confirm delivery address and COD amount ₹' +
            (o.total || 0) + ' before dispatch. Approving this draft does not contact ' +
            'the customer or change the order — do it in Orders.',
          [{ label: o.id, module: 'orders', refId: o.id }]);
      }
    });
    (state.shipments || []).forEach(function (sh) {
      if (sh.status === 'ndr') {
        propose('ndr_followup:' + sh.id, 'Follow up failed delivery ' + sh.id,
          'Order ' + sh.orderId + ' failed delivery (' + (sh.ndrReason || 'reason not recorded') +
            ', attempts ' + (sh.ndrAttempts || 0) + '). Decide reattempt, address fix or RTO in Shipping.',
          [{ label: sh.id, module: 'shipping', refId: sh.id }]);
      }
    });
    (state.payments || []).forEach(function (p) {
      if (p.status === 'refund_pending') {
        propose('refund_payout:' + p.id, 'Record refund payout for ' + p.orderId,
          '₹' + (p.amount || 0) + ' refund is pending payout. Pay it outside the OS, ' +
            'then record it in Finance. Approval alone moves no money.',
          [{ label: p.id, module: 'finance', refId: p.id }]);
      }
    });
    (state.returns || []).forEach(function (r) {
      var age = daysBetween(r.requestedAt, state.today);
      if (r.status === 'pending_inspection' && age !== null && age > 2) {
        propose('return_inspect:' + r.id, 'Inspect overdue return ' + r.id,
          'Return for order ' + r.orderId + ' has waited ' + age +
            ' day(s) for inspection. Decide it in Returns & Exchange.',
          [{ label: r.id, module: 'returns', refId: r.id }]);
      }
    });
    var health = stockHealth(state);
    if (health.out > 0) {
      propose('stock_review:' + state.today, 'Review out-of-stock sizes',
        health.out + ' product(s) have a size at zero available. Check Inventory ' +
          'and Purchases before promising these sizes to customers.',
        [{ label: 'Inventory', module: 'inventory', refId: 'stock-health' }]);
    }
    created.forEach(function (d) { s.copilotDrafts.push(d); });
    if (created.length) {
      audit(state, 'copilot_drafts_generated', 'copilot',
        created.length + ' action draft(s) proposed from records; owner approval required');
    }
    return { ok: true, created: created, createdCount: created.length,
      openCount: s.copilotDrafts.filter(function (d) { return d.status === 'draft'; }).length };
  }
  function decideCopilotDraft(state, draftId, decision, actor, roleKey) {
    if (roleKey !== 'owner') return fail('Only the owner can approve or reject Copilot drafts.');
    if (decision !== 'approved' && decision !== 'rejected') {
      return fail('Decision must be approved or rejected.');
    }
    var s = settingsOf(state);
    var draft = findById(s.copilotDrafts || [], draftId);
    if (!draft) return fail('Copilot draft not found: ' + str(draftId));
    if (draft.status !== 'draft') return fail('Draft ' + draftId + ' is already ' + draft.status + '.');
    draft.status = decision;
    draft.decidedBy = capText(actor, 80) || 'Owner';
    draft.decidedAt = state.today;
    audit(state, 'copilot_draft_' + decision, draft.id,
      draft.title + ' — decision recorded; nothing was executed automatically');
    return { ok: true, draft: draft, executed: false };
  }

  /* Server role gate for settings diffs (whole-state PUT). Owner: any.
     Every non-owner (manager included, B4): only own saved views, own
     notification reads, and appending own new unapproved Copilot
     drafts. Store settings (exchange/COD threshold/festival/contact)
     and draft decisions are owner-only. Returns error string or null. */
  function authorizeSettingsDiff(current, incoming, role, userName) {
    var cur = current || {}, inc = incoming || {};
    if (role === 'owner') return null;
    if (role === 'viewer') {
      return JSON.stringify(cur) === JSON.stringify(inc)
        ? null : 'Viewer accounts are read-only.';
    }
    var curDrafts = {}, incDrafts = {};
    (cur.copilotDrafts || []).forEach(function (d) { curDrafts[d.id] = d; });
    (inc.copilotDrafts || []).forEach(function (d) { incDrafts[d.id] = d; });
    var draftIds = Object.keys(curDrafts);
    for (var i = 0; i < draftIds.length; i++) {
      var before = curDrafts[draftIds[i]], after = incDrafts[draftIds[i]];
      if (!after) return 'Copilot drafts cannot be deleted by your role.';
      if (before.status !== after.status || before.decidedBy !== after.decidedBy ||
          before.decidedAt !== after.decidedAt) {
        return 'Only the owner can approve or reject Copilot drafts.';
      }
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        return 'Your role cannot change existing Copilot drafts.';
      }
    }
    var allowedKeys = { savedViews: true, notificationReads: true, copilotDrafts: true };
    var keys = {};
    Object.keys(cur).forEach(function (k) { keys[k] = true; });
    Object.keys(inc).forEach(function (k) { keys[k] = true; });
    var keyList = Object.keys(keys);
    for (var j = 0; j < keyList.length; j++) {
      var k = keyList[j];
      if (!allowedKeys[k] &&
          JSON.stringify(cur[k] == null ? null : cur[k]) !==
          JSON.stringify(inc[k] == null ? null : inc[k])) {
        return 'Your role cannot change settings.' + k + '.';
      }
    }
    var curViews = {}, incViews = {};
    (cur.savedViews || []).forEach(function (v) { curViews[v.id] = v; });
    (inc.savedViews || []).forEach(function (v) { incViews[v.id] = v; });
    var viewIds = Object.keys(curViews);
    for (var a = 0; a < viewIds.length; a++) {
      var bv = curViews[viewIds[a]], av = incViews[viewIds[a]];
      if (!av && bv.createdBy !== userName) return 'You can only delete your own saved views.';
      if (av && JSON.stringify(bv) !== JSON.stringify(av)) {
        return 'Saved views cannot be edited; delete and save a new one.';
      }
    }
    var newViewIds = Object.keys(incViews);
    for (var b = 0; b < newViewIds.length; b++) {
      var nv = incViews[newViewIds[b]];
      if (!curViews[newViewIds[b]] && nv.createdBy !== userName) {
        return 'Saved views must be created under your own name.';
      }
    }
    var curReads = cur.notificationReads || {}, incReads = inc.notificationReads || {};
    var readKeys = {};
    Object.keys(curReads).forEach(function (k2) { readKeys[k2] = true; });
    Object.keys(incReads).forEach(function (k2) { readKeys[k2] = true; });
    var readList = Object.keys(readKeys);
    for (var c = 0; c < readList.length; c++) {
      if (readList[c] !== userName &&
          JSON.stringify(curReads[readList[c]] || null) !==
          JSON.stringify(incReads[readList[c]] || null)) {
        return 'You can only change your own notification read state.';
      }
    }
    var incDraftIds = Object.keys(incDrafts);
    for (var d = 0; d < incDraftIds.length; d++) {
      var nd = incDrafts[incDraftIds[d]];
      if (!curDrafts[incDraftIds[d]] &&
          (nd.status !== 'draft' || nd.createdBy !== userName || nd.decidedBy || nd.decidedAt)) {
        return 'New Copilot drafts must start as your own unapproved draft.';
      }
    }
    return null;
  }
  function validateSettingsExtras(s, bad) {
    var st = s.settings || {};
    if (st.savedViews != null) {
      if (!Array.isArray(st.savedViews) || st.savedViews.length > 50) bad('settings.savedViews invalid');
      else st.savedViews.forEach(function (v) {
        if (!v || !v.id || !SAVED_VIEW_FILTERS[v.module] || !v.name || !v.createdBy) {
          bad('settings.savedViews entry invalid');
        }
      });
    }
    if (st.notificationReads != null &&
        (typeof st.notificationReads !== 'object' || Array.isArray(st.notificationReads))) {
      bad('settings.notificationReads invalid');
    }
    if (st.festival != null) {
      var f = st.festival;
      if (!f || typeof f !== 'object' || Array.isArray(f)) bad('settings.festival invalid');
      else {
        if (f.startsDate && dayNum(f.startsDate) === null) bad('settings.festival.startsDate invalid');
        if (f.cutoffDate && dayNum(f.cutoffDate) === null) bad('settings.festival.cutoffDate invalid');
        if (f.capacityOrders != null &&
            (!Number.isInteger(f.capacityOrders) || f.capacityOrders < 1)) {
          bad('settings.festival.capacityOrders invalid');
        }
      }
    }
    if (st.copilotDrafts != null) {
      if (!Array.isArray(st.copilotDrafts) || st.copilotDrafts.length > 500) {
        bad('settings.copilotDrafts invalid');
      } else st.copilotDrafts.forEach(function (d) {
        if (!d || !d.id || !d.title ||
            ['draft', 'approved', 'rejected'].indexOf(d.status) === -1) {
          bad('settings.copilotDrafts entry invalid');
        }
      });
    }
  }

  function seedDepartments(state, catalogue) {
    state.staff = [
      { id: 'STAFF-' + (++state.seq.staff), name: 'Store Owner (sample)', email: null, phone: null, roleKey: 'owner', status: 'active', addedDate: '2026-11-01', lastActiveDate: TODAY, demo: true },
      { id: 'STAFF-' + (++state.seq.staff), name: 'Store Manager (sample)', email: null, phone: null, roleKey: 'manager', status: 'active', addedDate: '2026-11-02', lastActiveDate: TODAY, demo: true },
      { id: 'STAFF-' + (++state.seq.staff), name: 'Sales Assistant (sample)', email: null, phone: null, roleKey: 'sales', status: 'active', addedDate: '2026-11-05', lastActiveDate: '2026-12-07', demo: true },
      { id: 'STAFF-' + (++state.seq.staff), name: 'Support Assistant (sample)', email: null, phone: null, roleKey: 'support', status: 'active', addedDate: '2026-11-06', lastActiveDate: TODAY, demo: true },
      { id: 'STAFF-' + (++state.seq.staff), name: 'Warehouse Assistant (sample)', email: null, phone: null, roleKey: 'warehouse', status: 'active', addedDate: '2026-11-08', lastActiveDate: '2026-12-06', demo: true },
      { id: 'STAFF-' + (++state.seq.staff), name: 'Marketer (sample)', email: null, phone: null, roleKey: 'marketer', status: 'invited-demo', addedDate: '2026-12-05', lastActiveDate: null, demo: true },
      { id: 'STAFF-' + (++state.seq.staff), name: 'Former Helper (sample)', email: null, phone: null, roleKey: 'viewer', status: 'deactivated', addedDate: '2026-10-15', lastActiveDate: '2026-11-20', demo: true }
    ];
    // Shipments derived from existing order records only.
    state.shipments = [];
    state.orders.filter(function (o) {
      return ['confirmed', 'packed', 'shipped', 'delivered'].indexOf(o.status) !== -1;
    }).slice().sort(function (a, b) {
      return String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.id).localeCompare(String(b.id));
    }).forEach(function (o) {
      var sh = ensureShipment(state, o);
      function timelineDate(event) {
        var hit = (o.timeline || []).filter(function (t) { return t.event === event; })[0];
        return hit ? hit.at : null;
      }
      sh.packedDate = timelineDate('Packed');
      sh.dispatchedDate = timelineDate('Shipped');
      sh.deliveredDate = o.deliveredAt || timelineDate('Delivered');
      if (o.status === 'packed') sh.status = 'packed';
      if (o.status === 'shipped') { sh.status = 'in-transit'; sh.awb = 'DEMO-' + o.id; }
      if (o.status === 'delivered') { sh.status = 'delivered'; sh.awb = 'DEMO-' + o.id; }
      if (o.paymentStatus === 'collected') sh.codRemittedDate = timelineDate('COD collected');
      sh.demo = true;
    });
    // The two in-flight shipped orders demonstrate NDR and RTO queues.
    var shipped = state.shipments.filter(function (s) { return s.status === 'in-transit'; });
    if (shipped[0]) { shipped[0].status = 'ndr'; shipped[0].ndrReason = 'phone-unreachable'; shipped[0].ndrAttempts = 1; }
    if (shipped[1]) { shipped[1].status = 'rto-initiated'; shipped[1].ndrReason = 'refused'; shipped[1].ndrAttempts = 2; }

    state.sitePages = [
      { id: 'PAGE-' + (++state.seq.sitePage), slug: 'home', title: 'Home — hero and announcement', kind: 'home-section', status: 'published-demo', bodySummary: 'Festive ethnic wear hero with the current announcement.', seoTitle: 'Vaanijyam — Premium Ethnic Wear, Jaipur', seoDescription: 'Premium ethnic wear from Jaipur.', updatedDate: '2026-12-01', updatedBy: 'Store team', approvedBy: 'Store owner', approvalDate: '2026-11-30', demo: true },
      { id: 'PAGE-' + (++state.seq.sitePage), slug: 'our-story', title: 'Our Story', kind: 'story', status: 'in-review', bodySummary: 'Brand story draft awaiting approval.', seoTitle: 'Our Story — Vaanijyam', seoDescription: 'The Vaanijyam story.', updatedDate: '2026-12-06', updatedBy: 'Store team', approvedBy: null, approvalDate: null, demo: true },
      { id: 'PAGE-' + (++state.seq.sitePage), slug: 'size-guide', title: 'Size Guide', kind: 'size-guide', status: 'published-demo', bodySummary: 'Measurement guidance for suits and co-ord sets.', seoTitle: 'Size Guide — Vaanijyam', seoDescription: 'How to measure for a comfortable fit.', updatedDate: '2026-11-15', updatedBy: 'Store team', approvedBy: 'Store owner', approvalDate: '2026-11-14', demo: true },
      { id: 'PAGE-' + (++state.seq.sitePage), slug: 'exchange-policy', title: 'Exchange Policy', kind: 'policy', status: 'published-demo', bodySummary: '7-day exchange with store credit.', seoTitle: 'Exchange Policy — Vaanijyam', seoDescription: 'Exchange window and store-credit terms.', updatedDate: '2026-11-20', updatedBy: 'Store team', approvedBy: 'Store owner', approvalDate: '2026-11-19', demo: true },
      { id: 'PAGE-' + (++state.seq.sitePage), slug: 'privacy', title: 'Privacy Policy', kind: 'policy', status: 'published-demo', bodySummary: 'How customer data is used.', seoTitle: 'Privacy Policy — Vaanijyam', seoDescription: null, updatedDate: '2026-05-01', updatedBy: 'Store team', approvedBy: 'Store owner', approvalDate: '2026-04-30', demo: true },
      { id: 'PAGE-' + (++state.seq.sitePage), slug: 'terms', title: 'Terms', kind: 'policy', status: 'approved', bodySummary: 'Terms of sale draft, approved in demo.', seoTitle: null, seoDescription: null, updatedDate: '2026-12-03', updatedBy: 'Store team', approvedBy: 'Store owner', approvalDate: '2026-12-04', demo: true },
      { id: 'PAGE-' + (++state.seq.sitePage), slug: 'contact', title: 'Contact', kind: 'contact', status: 'draft', bodySummary: 'Store address, hours and WhatsApp. Support email not confirmed yet.', seoTitle: 'Contact — Vaanijyam', seoDescription: 'Visit or message the Jaipur store.', updatedDate: '2026-12-02', updatedBy: 'Store team', approvedBy: null, approvalDate: null, demo: true }
    ];
    state.siteBanners = [
      { id: 'BANNER-' + (++state.seq.siteBanner), text: 'Festive collection is live', linkTarget: 'shop', startsDate: '2026-12-01', endsDate: '2026-12-31', status: 'active', demo: true },
      { id: 'BANNER-' + (++state.seq.siteBanner), text: 'November offer ended', linkTarget: 'shop', startsDate: '2026-11-01', endsDate: '2026-12-01', status: 'active', demo: true },
      { id: 'BANNER-' + (++state.seq.siteBanner), text: 'Winter edit coming soon', linkTarget: 'shop', startsDate: null, endsDate: null, status: 'draft', demo: true }
    ];

    state.vendors = [
      { id: 'VENDOR-' + (++state.seq.vendor), name: 'Sample Vendor A (demo)', city: 'Jaipur', phone: null, paymentTerms: 'Sample terms — 15 days', demo: true },
      { id: 'VENDOR-' + (++state.seq.vendor), name: 'Sample Vendor B (demo)', city: 'Jaipur', phone: null, paymentTerms: 'Sample terms — advance', demo: true },
      { id: 'VENDOR-' + (++state.seq.vendor), name: 'Sample Vendor C (demo)', city: 'Delhi', phone: null, paymentTerms: 'Sample terms — on delivery', demo: true }
    ];
    function healthyPick(offset) {
      for (var step = 0; step < state.products.length; step++) {
        var p = state.products[(offset + step * 11) % state.products.length];
        var size = (p.sizes || []).filter(function (sz) {
          var avail = balances(state, p.id, sz.size).available;
          return avail >= 5 && avail <= 1000;
        })[0];
        if (size) return { product: p, size: size.size };
      }
      return null;
    }
    function sampleLine(offset, qty) {
      var pick = healthyPick(offset);
      return { productId: pick.product.id, size: pick.size, qty: qty,
        unitCost: Math.max(1, Math.round(pick.product.price * 0.55)), sampleCost: true };
    }
    state.purchaseOrders = [];
    var poDraft = { id: 'PO-' + (++state.seq.purchaseOrder), vendorId: state.vendors[0].id,
      status: 'draft', orderedDate: null, expectedDate: '2026-12-20',
      lines: [sampleLine(7, 6)], receivedLines: [], amountPaid: 0, demo: true };
    var poOrdered = { id: 'PO-' + (++state.seq.purchaseOrder), vendorId: state.vendors[1].id,
      status: 'ordered', orderedDate: '2026-11-28', expectedDate: '2026-12-05',
      lines: [sampleLine(23, 8)], receivedLines: [], amountPaid: 0, demo: true };
    var poPartial = { id: 'PO-' + (++state.seq.purchaseOrder), vendorId: state.vendors[0].id,
      status: 'partially-received', orderedDate: '2026-11-25', expectedDate: '2026-12-10',
      lines: [sampleLine(41, 10)], receivedLines: [], amountPaid: 0, demo: true };
    var poReceived = { id: 'PO-' + (++state.seq.purchaseOrder), vendorId: state.vendors[2].id,
      status: 'received', orderedDate: '2026-11-18', expectedDate: '2026-11-27',
      lines: [sampleLine(59, 5)], receivedLines: [], amountPaid: 0, demo: true };
    poReceived.amountPaid = Math.round(purchaseOrderTotal(poReceived) / 2);
    state.purchaseOrders.push(poDraft, poOrdered, poPartial, poReceived);
    // Received quantities enter stock only through the ledger.
    state.today = '2026-12-02';
    addLedger(state, 'receiving', poPartial.lines[0].productId, poPartial.lines[0].size, 4,
      poPartial.id, 'Received against ' + poPartial.id + ' (sample purchase)');
    poPartial.receivedLines.push({ productId: poPartial.lines[0].productId,
      size: poPartial.lines[0].size, qty: 4, rejectedQty: 0, date: '2026-12-02' });
    state.today = '2026-11-27';
    addLedger(state, 'receiving', poReceived.lines[0].productId, poReceived.lines[0].size,
      poReceived.lines[0].qty, poReceived.id,
      'Received against ' + poReceived.id + ' (sample purchase)');
    poReceived.receivedLines.push({ productId: poReceived.lines[0].productId,
      size: poReceived.lines[0].size, qty: poReceived.lines[0].qty, rejectedQty: 0, date: '2026-11-27' });
    state.today = TODAY;
    state.backupLog = [];
    audit(state, 'seed_departments', 'workspace',
      'Sample departments seeded: staff, shipments from orders, site content, purchases (sample costs)');
  }

  function validateState(s) {
    var errors = [];
    function bad(msg) { errors.push(msg); }
    if (!s || typeof s !== 'object' || Array.isArray(s)) return { ok: false, errors: ['state is not an object'] };
    if (s.version !== 1) bad('unsupported version ' + str(s.version));
    if (dayNum(s.today) === null) bad('today is not a valid date');
    var arrays = ['products', 'orders', 'customers', 'ledger', 'chats', 'payments',
      'returns', 'credits', 'expenses', 'tasks', 'audit', 'events', 'leads',
      'contentPosts', 'customerNotes', 'automations', 'automationRuns', 'reviews',
      'feedback', 'campaigns', 'issues', 'messageTemplates', 'flows', 'waitlist',
      'staff', 'shipments', 'sitePages', 'siteBanners', 'vendors', 'purchaseOrders', 'backupLog'];
    arrays.forEach(function (k) { if (!Array.isArray(s[k])) bad(k + ' is not an array'); });
    if (errors.length) return { ok: false, errors: errors };
    // Torn/partial writes and hand-edited payloads can carry null or
    // primitive records. Reject them as data errors — validateState
    // must never throw (a throw becomes a 500, not a clean 422).
    arrays.concat(['dayCloses']).forEach(function (k) {
      if (!Array.isArray(s[k])) return;
      s[k].forEach(function (r, i) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) {
          bad(k + '[' + i + '] is not a record object');
        }
      });
    });
    if (errors.length) return { ok: false, errors: errors };
    if (!s.products.length) bad('products is empty');
    if (!s.settings || typeof s.settings !== 'object' || Array.isArray(s.settings)) bad('settings missing');
    else if (!Number.isInteger(s.settings.exchangeDays) || s.settings.exchangeDays < 0 || s.settings.exchangeDays > 365) {
      bad('settings.exchangeDays invalid');
    }
    if (s.settings && typeof s.settings === 'object' && !Array.isArray(s.settings)) {
      validateSettingsExtras(s, bad);
    }
    if (!s.seq || typeof s.seq !== 'object') bad('seq missing');
    else ['order', 'return', 'payment', 'credit', 'ledger', 'chat', 'task', 'expense',
      'event', 'lead', 'post', 'note', 'automation', 'run', 'review', 'feedback',
      'campaign', 'issue', 'template', 'flow', 'waitlist',
      'staff', 'shipment', 'sitePage', 'siteBanner', 'vendor', 'purchaseOrder', 'backup'].forEach(function (k) {
      if (!Number.isInteger(s.seq[k]) || s.seq[k] < 0) bad('seq.' + k + ' invalid');
    });
    function uniqueIds(list, name) {
      var seen = {};
      list.forEach(function (r) {
        if (!r || typeof r !== 'object' || !r.id) { bad(name + ' record without id'); return; }
        if (seen[r.id]) bad('duplicate ' + name + ' id ' + r.id);
        seen[r.id] = true;
      });
      return seen;
    }
    var productIds = uniqueIds(s.products, 'product');
    uniqueIds(s.customers, 'customer'); uniqueIds(s.orders, 'order');
    uniqueIds(s.ledger, 'ledger'); uniqueIds(s.payments, 'payment');
    uniqueIds(s.returns, 'return'); uniqueIds(s.credits, 'credit');
    uniqueIds(s.chats, 'chat'); uniqueIds(s.tasks, 'task'); uniqueIds(s.expenses, 'expense');
    uniqueIds(s.events, 'event'); uniqueIds(s.leads, 'lead');
    uniqueIds(s.contentPosts, 'post'); uniqueIds(s.customerNotes, 'note');
    uniqueIds(s.automations, 'automation'); uniqueIds(s.automationRuns, 'run');
    uniqueIds(s.reviews, 'review'); uniqueIds(s.feedback, 'feedback');
    uniqueIds(s.campaigns, 'campaign'); uniqueIds(s.issues, 'issue');
    uniqueIds(s.messageTemplates, 'template'); uniqueIds(s.flows, 'flow');
    uniqueIds(s.waitlist, 'waitlist');
    uniqueIds(s.staff, 'staff'); uniqueIds(s.shipments, 'shipment');
    uniqueIds(s.sitePages, 'sitePage'); uniqueIds(s.siteBanners, 'siteBanner');
    uniqueIds(s.vendors, 'vendor'); uniqueIds(s.purchaseOrders, 'purchaseOrder');
    uniqueIds(s.backupLog, 'backupLog');
    if (s.currentActor != null && typeof s.currentActor !== 'string') bad('currentActor invalid');
    if (s.messagingPaused != null && typeof s.messagingPaused !== 'boolean') bad('messagingPaused invalid');
    s.customers.forEach(function (c) {
      if (c.segment != null || c.segments != null) bad('customer ' + c.id + ' stores a segment label');
    });
    ['orders', 'tasks', 'returns', 'issues', 'leads', 'shipments'].forEach(function (coll) {
      (s[coll] || []).forEach(function (r) {
        if (r.assignedTo != null && typeof r.assignedTo !== 'string') bad(coll + ' ' + r.id + ' assignedTo invalid');
        ['createdAtIso', 'statusChangedAtIso', 'assignedAtIso'].forEach(function (f) {
          if (r[f] != null && !validIsoTimestamp(r[f])) bad(coll + ' ' + r.id + ' ' + f + ' invalid');
        });
      });
    });
    s.products.forEach(function (p) {
      if (!Array.isArray(p.sizes)) bad('product ' + p.id + ' sizes invalid');
      if (!isFinite(p.price) || p.price <= 0) bad('product ' + p.id + ' price invalid');
      (p.sizes || []).forEach(function (sz) {
        if (sz.price != null && (!isFinite(sz.price) || sz.price <= 0)) bad('product ' + p.id + ' size price invalid');
      });
    });
    var customerIds = {}; var phoneSeen = {};
    s.customers.forEach(function (c) {
      customerIds[c.id] = true;
      var ph = str(c.phone).replace(/\D/g, '').slice(-10);
      if (ph.length === 10) { if (phoneSeen[ph]) bad('duplicate customer phone ' + ph); phoneSeen[ph] = true; }
    });
    var ORDER_STATUS = ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'];
    var PAY_STATUS = ['pending_cod', 'pending', 'paid', 'failed', 'collected', 'refund_pending', 'cancelled'];
    s.orders.forEach(function (o) {
      if (ORDER_STATUS.indexOf(o.status) === -1) bad('order ' + o.id + ' status invalid');
      if (PAY_STATUS.indexOf(o.paymentStatus) === -1) bad('order ' + o.id + ' paymentStatus invalid');
      if (!customerIds[o.customerId]) bad('order ' + o.id + ' customer missing');
      var err = validOrderItems(o);
      if (err) bad(err);
      else o.items.forEach(function (it) { if (!productIds[it.productId]) bad('order ' + o.id + ' item product missing'); });
      if (!isFinite(o.total) || o.total < 0) bad('order ' + o.id + ' total invalid');
      if (!err && o.total !== itemsTotal(o.items)) bad('order ' + o.id + ' total does not match items');
      if (o.status === 'delivered' && !o.deliveredAt) bad('order ' + o.id + ' delivered without deliveredAt');
      if ((o.creditApplied || 0) < 0 || (o.creditApplied || 0) > o.total) bad('order ' + o.id + ' creditApplied invalid');
      // Status x payment-method x payment-status matrix: the only
      // combinations core transitions can produce. Anything else is a
      // tampered/torn record (e.g. shipped unpaid prepaid, COD marked
      // refund_pending, cancelled order still 'paid' with cash counted
      // and no refund reserve).
      if (o.paymentMethod === 'COD') {
        if (['pending_cod', 'collected', 'cancelled'].indexOf(o.paymentStatus) === -1) {
          bad('order ' + o.id + ' COD paymentStatus ' + o.paymentStatus + ' invalid');
        }
      } else if (o.paymentMethod === 'Prepaid') {
        if (['pending', 'paid', 'failed', 'refund_pending', 'cancelled'].indexOf(o.paymentStatus) === -1) {
          bad('order ' + o.id + ' prepaid paymentStatus ' + o.paymentStatus + ' invalid');
        }
        if (['shipped', 'delivered'].indexOf(o.status) !== -1 && o.paymentStatus !== 'paid') {
          bad('order ' + o.id + ' dispatched/delivered prepaid is not paid');
        }
      } else {
        bad('order ' + o.id + ' paymentMethod invalid');
      }
      if (o.status === 'cancelled' &&
          ['cancelled', 'refund_pending'].indexOf(o.paymentStatus) === -1) {
        bad('order ' + o.id + ' cancelled but payment is ' + o.paymentStatus);
      }
      if (o.paymentStatus === 'refund_pending' && o.status !== 'cancelled') {
        bad('order ' + o.id + ' refund_pending but order is ' + o.status);
      }
    });
    var LEDGER_TYPES = ['receiving', 'reservation', 'release', 'sale', 'return_restock', 'damage',
      'quarantine', 'return_quarantine', 'release_quarantine', 'adjustment_in', 'adjustment_out'];
    s.ledger.forEach(function (e) {
      if (LEDGER_TYPES.indexOf(e.type) === -1) bad('ledger ' + e.id + ' type invalid');
      if (!isPosInt(e.qty)) bad('ledger ' + e.id + ' qty invalid');
      if (!productIds[e.productId]) bad('ledger ' + e.id + ' product missing');
    });
    s.payments.forEach(function (pay) {
      if (!isFinite(pay.amount) || pay.amount <= 0) bad('payment ' + pay.id + ' amount invalid');
      if (['paid', 'collected', 'failed', 'refund_pending', 'refunded'].indexOf(pay.status) === -1) bad('payment ' + pay.id + ' status invalid');
      var po2 = null; s.orders.forEach(function (o) { if (o.id === pay.orderId) po2 = o; });
      if (pay.orderId && !po2) bad('payment ' + pay.id + ' order missing');
      if (po2 && pay.amount > po2.total) bad('payment ' + pay.id + ' exceeds order total');
      if (po2 && pay.status === 'paid' && po2.paymentStatus !== 'paid' && po2.paymentStatus !== 'refund_pending' && po2.status !== 'cancelled') bad('payment ' + pay.id + ' paid but order is ' + po2.paymentStatus);
    });
    // Payment aggregates per order: individual payments each <= total
    // is not enough — two full payments double-count cash, refunds can
    // exceed cash taken, and 'collected'/'paid' must reconcile to the
    // payment ledger (zero-collection with shortfall is the one
    // legitimate no-payment collected state).
    var orderByIdV = {};
    s.orders.forEach(function (o) { orderByIdV[o.id] = o; });
    s.orders.forEach(function (o) {
      var cashIn = 0, refunds = 0, collectedSum = 0, paidSum = 0;
      s.payments.forEach(function (pay) {
        if (pay.orderId !== o.id || !isFinite(pay.amount)) return;
        if (pay.method === 'Prepaid' && pay.status === 'paid') { cashIn += pay.amount; paidSum += pay.amount; }
        if (pay.method === 'COD' && pay.status === 'collected') { cashIn += pay.amount; collectedSum += pay.amount; }
        if (pay.status === 'refund_pending' || pay.status === 'refunded') refunds += pay.amount;
        if (pay.customerId && pay.customerId !== o.customerId) {
          bad('payment ' + pay.id + ' customer does not match order ' + o.id);
        }
      });
      // Credit originally applied = still applied + since restored
      // (cancel/return). Cash due was always total minus that sum.
      var cashCap = Math.max(0, (o.total || 0) -
        (o.creditApplied || 0) - (o.creditRestored || 0));
      if (cashIn > cashCap) {
        bad('order ' + o.id + ' cash payments Rs ' + cashIn +
          ' exceed amount due Rs ' + cashCap);
      }
      if (refunds > cashIn) {
        bad('order ' + o.id + ' refunds Rs ' + refunds +
          ' exceed cash paid Rs ' + cashIn);
      }
      if (o.paymentStatus === 'collected') {
        var expectedCollected = o.codCollectedAmount != null
          ? o.codCollectedAmount : collectedSum;
        if (collectedSum !== expectedCollected) {
          bad('order ' + o.id + ' collected payments do not reconcile to codCollectedAmount');
        }
        if (expectedCollected > 0 && collectedSum === 0) {
          bad('order ' + o.id + ' marked collected with no collected payment record');
        }
        if ((o.codShortfall || 0) !== Math.max(0, (o.total || 0) -
            (o.creditApplied || 0) - (o.creditRestored || 0) - expectedCollected)) {
          bad('order ' + o.id + ' COD shortfall does not reconcile');
        }
      }
      if (o.paymentStatus === 'paid' && paidSum !== cashCap && cashCap > 0) {
        bad('order ' + o.id + ' marked paid but paid payments Rs ' + paidSum +
          ' do not equal amount due Rs ' + cashCap);
      }
      if (o.paymentStatus === 'refund_pending' && refunds !== cashIn) {
        bad('order ' + o.id + ' refund pending does not equal cash paid');
      }
      // F1: a cancelled order that took cash must carry refund
      // records for the full cash amount (refund_pending or
      // refunded). cancelled + paymentStatus 'cancelled' with a paid
      // payment and no refund record is a silently erased refund
      // obligation — invalid state for every role, owner included.
      // (Legitimate refund payout ends cancelled/cancelled WITH the
      // refunded record, so refunds === cashIn there.)
      if ((o.status === 'cancelled' || o.paymentStatus === 'cancelled') &&
          cashIn > 0 && refunds !== cashIn) {
        bad('order ' + o.id + ' cancelled with cash paid Rs ' + cashIn +
          ' but refunds Rs ' + refunds + ' — refund obligation missing');
      }
    });
    var returnByIdV = {};
    s.returns.forEach(function (r) { returnByIdV[r.id] = r; });
    var creditReturnSeen = {};
    s.credits.forEach(function (c) {
      if (!isFinite(c.amount) || c.amount <= 0) bad('credit ' + c.id + ' amount invalid');
      if (c.balance != null && (!isFinite(c.balance) || c.balance < 0 || c.balance > c.amount)) {
        bad('credit ' + c.id + ' balance invalid');
      }
      if (c.balance != null && c.redeemedAmount != null && c.balance + c.redeemedAmount !== c.amount) {
        bad('credit ' + c.id + ' balance plus redeemed does not equal amount');
      }
      if (!customerIds[c.customerId]) bad('credit ' + c.id + ' customer missing');
      // Store credit is minted only by an approved return, exactly once,
      // capped at that return's creditAmount. A free-standing credit
      // record is fabricated liability (manager/owner PUT tamper).
      var srcReturn = c.returnId ? returnByIdV[c.returnId] : null;
      if (!srcReturn) {
        bad('credit ' + c.id + ' has no source return');
      } else {
        if (srcReturn.status !== 'approved') bad('credit ' + c.id + ' source return is not approved');
        if (srcReturn.customerId !== c.customerId) bad('credit ' + c.id + ' customer does not match source return');
        if (isFinite(srcReturn.creditAmount) && c.amount > srcReturn.creditAmount) {
          bad('credit ' + c.id + ' exceeds source return credit amount');
        }
        if (creditReturnSeen[c.returnId]) bad('duplicate store credit for return ' + c.returnId);
        creditReturnSeen[c.returnId] = true;
      }
      if (Array.isArray(c.redemptions)) {
        var redeemedNet = 0;
        c.redemptions.forEach(function (r) {
          if (!r || !isFinite(r.amount) || r.amount <= 0) {
            bad('credit ' + c.id + ' redemption amount invalid');
            return;
          }
          redeemedNet += r.amount - (r.restoredAmount || 0);
          var ro = orderByIdV[r.orderId];
          if (!ro) bad('credit ' + c.id + ' redemption order missing');
          else if (ro.customerId !== c.customerId) {
            bad('credit ' + c.id + ' redeemed on another customer order');
          }
        });
        if (c.redeemedAmount != null && redeemedNet !== c.redeemedAmount) {
          bad('credit ' + c.id + ' redemptions do not reconcile to redeemedAmount');
        }
      }
    });
    var approvedReturnOrders = {};
    s.returns.forEach(function (r) {
      if (['pending_inspection', 'approved', 'rejected'].indexOf(r.status) === -1) bad('return ' + r.id + ' status invalid');
      var ro = orderByIdV[r.orderId];
      if (!ro) bad('return ' + r.id + ' order missing');
      else if (r.customerId !== ro.customerId) bad('return ' + r.id + ' customer does not match order');
      var rErr = validOrderItems({ id: r.id, items: r.items });
      if (rErr) bad(rErr);
      if (r.creditAmount != null && (!isFinite(r.creditAmount) || r.creditAmount < 0 ||
          (r.itemsValue != null && r.creditAmount > r.itemsValue))) {
        bad('return ' + r.id + ' creditAmount invalid');
      }
      if (r.status === 'approved') {
        if (approvedReturnOrders[r.orderId]) bad('duplicate approved return for order ' + r.orderId);
        approvedReturnOrders[r.orderId] = true;
        // B1: an approved return promising store credit must actually
        // have that credit record, for the full promised amount —
        // never a silent credit-less approval.
        if (r.creditAmount > 0) {
          var matchingCredit = null;
          s.credits.forEach(function (c) { if (c.returnId === r.id) matchingCredit = c; });
          if (!matchingCredit) {
            bad('approved return ' + r.id + ' has creditAmount Rs ' + r.creditAmount +
              ' but no store credit record');
          } else if (matchingCredit.amount !== r.creditAmount) {
            bad('approved return ' + r.id + ' credit record Rs ' + matchingCredit.amount +
              ' does not equal creditAmount Rs ' + r.creditAmount);
          }
        }
      }
    });
    var balMapV = ledgerBalances(s);
    Object.keys(balMapV).forEach(function (k) {
      var bv = balMapV[k];
      if (bv.onHand < 0 || bv.reserved < 0 || bv.quarantine < 0 || bv.available < 0) {
        bad('stock balance negative for ' + k);
      }
    });
    s.chats.forEach(function (c) {
      if (!Array.isArray(c.messages)) bad('chat ' + c.id + ' messages invalid');
      if (!Number.isInteger(c.unread) || c.unread < 0) bad('chat ' + c.id + ' unread invalid');
    });
    s.expenses.forEach(function (e) {
      if (!isFinite(e.amount) || e.amount <= 0) bad('expense ' + e.id + ' amount invalid');
    });
    var orderIds = {};
    s.orders.forEach(function (o) { orderIds[o.id] = o; });
    var purchaseOrders = {};
    s.events.forEach(function (e) {
      if (['session_start', 'view_item_list', 'view_item', 'search', 'add_to_cart',
        'begin_checkout', 'purchase', 'whatsapp_click', 'instagram_click'].indexOf(e.type) === -1) {
        bad('event ' + e.id + ' type invalid');
      }
      if (e.productId && !productIds[e.productId]) bad('event ' + e.id + ' product missing');
      if (e.type === 'purchase') {
        if (!e.orderId || !orderIds[e.orderId]) bad('event ' + e.id + ' purchase order missing');
        else if (orderIds[e.orderId].channel !== 'Website') bad('event ' + e.id + ' purchase is not a website order');
        if (purchaseOrders[e.orderId]) bad('duplicate purchase event for ' + e.orderId);
        purchaseOrders[e.orderId] = true;
      }
    });
    s.leads.forEach(function (l) {
      if (['new', 'contacted', 'qualified', 'follow-up', 'converted', 'lost'].indexOf(l.status) === -1) {
        bad('lead ' + l.id + ' status invalid');
      }
      if (l.productId && !productIds[l.productId]) bad('lead ' + l.id + ' product missing');
      if (l.customerId && !customerIds[l.customerId]) bad('lead ' + l.id + ' customer missing');
      if (l.orderId && !orderIds[l.orderId]) bad('lead ' + l.id + ' order missing');
      if (l.status === 'converted' && !l.customerId) bad('lead ' + l.id + ' converted without customer');
      if (l.status === 'lost' && !l.lostReason) bad('lead ' + l.id + ' lost without reason');
    });
    s.contentPosts.forEach(function (post) {
      if (['idea', 'draft', 'in-review', 'approved', 'scheduled', 'published', 'archived'].indexOf(post.status) === -1) {
        bad('post ' + post.id + ' status invalid');
      }
      if (post.productId && !productIds[post.productId]) bad('post ' + post.id + ' product missing');
      if (post.metrics && post.status !== 'published') bad('post ' + post.id + ' has metrics before publishing');
    });
    s.customerNotes.forEach(function (n) {
      if (!customerIds[n.customerId]) bad('note ' + n.id + ' customer missing');
    });
    var automationIds = {};
    s.automations.forEach(function (a) {
      automationIds[a.id] = true;
      if (['on', 'off'].indexOf(a.status) === -1) bad('automation ' + a.id + ' status invalid');
    });
    s.automationRuns.forEach(function (r) {
      if (!automationIds[r.automationId]) bad('run ' + r.id + ' automation missing');
      if (r.eligibleCount > r.audienceCount) bad('run ' + r.id + ' eligible exceeds audience');
    });
    s.reviews.forEach(function (r) {
      if (!customerIds[r.customerId]) bad('review ' + r.id + ' customer missing');
      if (r.orderId && !orderIds[r.orderId]) bad('review ' + r.id + ' order missing');
      if (r.productId && !productIds[r.productId]) bad('review ' + r.id + ' product missing');
      if (r.rating != null && (!Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5)) {
        bad('review ' + r.id + ' rating invalid');
      }
    });
    s.feedback.forEach(function (f) {
      if (!customerIds[f.customerId]) bad('feedback ' + f.id + ' customer missing');
      if (!Number.isInteger(f.score) || f.score < 1 || f.score > 5) bad('feedback ' + f.id + ' score invalid');
    });
    s.campaigns.forEach(function (c) {
      if (['draft', 'in-review', 'approved', 'scheduled', 'logged', 'cancelled'].indexOf(c.status) === -1) {
        bad('campaign ' + c.id + ' status invalid');
      }
      (c.audienceIds || []).forEach(function (id) {
        if (!customerIds[id]) bad('campaign ' + c.id + ' audience customer missing');
      });
    });
    s.issues.forEach(function (i) {
      if (['open', 'waiting-customer', 'waiting-internal', 'resolved', 'closed'].indexOf(i.status) === -1) {
        bad('issue ' + i.id + ' status invalid');
      }
      if (i.customerId && !customerIds[i.customerId]) bad('issue ' + i.id + ' customer missing');
      if (i.orderId && !orderIds[i.orderId]) bad('issue ' + i.id + ' order missing');
    });
    s.waitlist.forEach(function (w) {
      if (w.productId && !productIds[w.productId]) bad('waitlist ' + w.id + ' product missing');
    });
    s.staff.forEach(function (m) {
      if (!roleDef(m.roleKey)) bad('staff ' + m.id + ' role invalid');
      if (['active', 'invited-demo', 'deactivated'].indexOf(m.status) === -1) bad('staff ' + m.id + ' status invalid');
    });
    if (s.staff.length && !s.staff.some(function (m) { return m.roleKey === 'owner' && m.status === 'active'; })) {
      bad('no active owner in staff');
    }
    var shipmentOrders = {};
    s.shipments.forEach(function (sh) {
      if (!orderIds[sh.orderId]) bad('shipment ' + sh.id + ' order missing');
      if (shipmentOrders[sh.orderId]) bad('duplicate shipment for order ' + sh.orderId);
      shipmentOrders[sh.orderId] = true;
      if (SHIPMENT_STATUSES.indexOf(sh.status) === -1) bad('shipment ' + sh.id + ' status invalid');
      if (sh.ndrAttempts != null &&
          (!Number.isInteger(sh.ndrAttempts) || sh.ndrAttempts < 0 || sh.ndrAttempts > 3)) {
        bad('shipment ' + sh.id + ' ndrAttempts invalid');
      }
      if (sh.awb && str(sh.awb).indexOf('DEMO-') !== 0) bad('shipment ' + sh.id + ' AWB is not DEMO- prefixed');
      if (!isFinite(sh.codAmount) || sh.codAmount < 0) bad('shipment ' + sh.id + ' codAmount invalid');
      var so = orderIds[sh.orderId];
      // Cross-record consistency: a shipment mirrors its order and can
      // never be ahead of it (e.g. shipment delivered, order still new).
      var SHIP_ORDER_OK = {
        'to-pack': ['confirmed'],
        'packed': ['packed'],
        'dispatched-demo': ['shipped'], 'in-transit': ['shipped'],
        'out-for-delivery': ['shipped'], 'ndr': ['shipped'],
        'rto-initiated': ['shipped'],
        'delivered': ['delivered'],
        'rto-received': ['cancelled'],
        'cancelled': ['cancelled']
      };
      if (so && SHIP_ORDER_OK[sh.status] && SHIP_ORDER_OK[sh.status].indexOf(so.status) === -1) {
        bad('shipment ' + sh.id + ' is ' + sh.status + ' but order ' + so.id + ' is ' + so.status);
      }
      if (so) {
        var expectedCod = so.paymentMethod === 'COD'
          ? Math.max(0, so.total - (so.creditApplied || 0)) : 0;
        if (sh.codAmount !== expectedCod) {
          bad('shipment ' + sh.id + ' codAmount does not match order ' + so.id);
        }
      }
      if (sh.status === 'delivered' && !sh.deliveredDate) bad('shipment ' + sh.id + ' delivered without deliveredDate');
      if (['dispatched-demo', 'in-transit', 'out-for-delivery', 'ndr', 'rto-initiated', 'delivered'].indexOf(sh.status) !== -1 && !sh.dispatchedDate) {
        bad('shipment ' + sh.id + ' dispatched without dispatchedDate');
      }
      if (sh.codRemittedDate && !(so && so.paymentStatus === 'collected')) {
        bad('shipment ' + sh.id + ' COD remitted but order payment is ' + (so && so.paymentStatus));
      }
    });
    s.orders.forEach(function (o) {
      if (['packed', 'shipped', 'delivered'].indexOf(o.status) !== -1 && !shipmentOrders[o.id]) {
        bad('order ' + o.id + ' has no shipment record');
      }
      if (o.status === 'new' && shipmentOrders[o.id]) {
        bad('order ' + o.id + ' is new but already has a shipment record');
      }
      if (o.paymentStatus === 'collected' && o.status !== 'delivered') {
        bad('order ' + o.id + ' COD collected but order is ' + o.status);
      }
      if (o.paymentStatus === 'paid' && o.paymentMethod !== 'Prepaid') {
        bad('order ' + o.id + ' payment paid but method is ' + o.paymentMethod);
      }
    });
    var pageSlugs = {};
    s.sitePages.forEach(function (pg) {
      if (pageSlugs[pg.slug]) bad('duplicate site page slug ' + pg.slug);
      pageSlugs[pg.slug] = true;
      if (['draft', 'in-review', 'approved', 'published-demo', 'archived'].indexOf(pg.status) === -1) {
        bad('site page ' + pg.id + ' status invalid');
      }
    });
    s.siteBanners.forEach(function (b) {
      if (['draft', 'active', 'paused', 'archived'].indexOf(b.status) === -1) bad('banner ' + b.id + ' status invalid');
    });
    var vendorIds = {};
    s.vendors.forEach(function (v) { vendorIds[v.id] = true; });
    s.purchaseOrders.forEach(function (po) {
      if (!vendorIds[po.vendorId]) bad('purchase order ' + po.id + ' vendor missing');
      if (['draft', 'ordered', 'partially-received', 'received', 'cancelled'].indexOf(po.status) === -1) {
        bad('purchase order ' + po.id + ' status invalid');
      }
      if (!Array.isArray(po.lines) || !Array.isArray(po.receivedLines)) {
        bad('purchase order ' + po.id + ' lines invalid'); return;
      }
      po.lines.forEach(function (l) {
        if (!productIds[l.productId]) bad('purchase order ' + po.id + ' line product missing');
        if (!isPosInt(l.qty) || !isFinite(l.unitCost) || l.unitCost <= 0) bad('purchase order ' + po.id + ' line invalid');
        if (settledQtyFor(po, l.productId, l.size) > l.qty) bad('purchase order ' + po.id + ' over-received');
      });
      if (!isFinite(po.amountPaid) || po.amountPaid < 0 || po.amountPaid > purchaseOrderTotal(po)) {
        bad('purchase order ' + po.id + ' amountPaid invalid');
      }
      var receivedLedger = s.ledger.filter(function (e) {
        return e.type === 'receiving' && e.ref === po.id;
      }).reduce(function (n, e) { return n + e.qty; }, 0);
      var receivedRecorded = po.receivedLines.reduce(function (n, r) { return n + (r.qty || 0); }, 0);
      if (receivedLedger !== receivedRecorded) bad('purchase order ' + po.id + ' receiving does not reconcile to ledger');
    });
    if (s.dayCloses != null) {
      if (!Array.isArray(s.dayCloses)) bad('dayCloses is not an array');
      else {
        uniqueIds(s.dayCloses, 'dayClose');
        s.dayCloses.forEach(function (d) {
          if (dayNum(d.date) === null) bad('dayClose ' + d.id + ' date invalid');
          if (!Number.isInteger(d.countedCash) || d.countedCash < 0) bad('dayClose ' + d.id + ' countedCash invalid');
          if (!isFinite(d.expectedCodCash) || d.expectedCodCash < 0) bad('dayClose ' + d.id + ' expectedCodCash invalid');
          if (d.variance !== d.countedCash - d.expectedCodCash) bad('dayClose ' + d.id + ' variance does not reconcile');
          if (d.variance !== 0 && !capText(d.varianceReason, 300)) bad('dayClose ' + d.id + ' variance without reason');
        });
      }
    }
    s.orders.forEach(function (o) {
      if (o.confirmation != null) {
        var cf = o.confirmation;
        if (typeof cf !== 'object' || !Array.isArray(cf.attempts) ||
            ['pending', 'retry', 'confirmed', 'unreachable', 'cancelled-by-customer'].indexOf(cf.status) === -1) {
          bad('order ' + o.id + ' confirmation invalid');
        } else if (cf.status === 'confirmed' && !o.codVerified) {
          bad('order ' + o.id + ' confirmation confirmed but COD not verified');
        }
      }
    });
    s.returns.forEach(function (r) {
      if (r.reasonCode != null && RETURN_REASON_CODES.indexOf(r.reasonCode) === -1) {
        bad('return ' + r.id + ' reasonCode invalid');
      }
      if (r.exchangeHold != null) {
        var h = r.exchangeHold;
        if (!h || !productIds[h.productId] || !isPosInt(h.qty) ||
            ['held', 'released', 'expired', 'converted'].indexOf(h.status) === -1) {
          bad('return ' + r.id + ' exchangeHold invalid');
        }
      }
    });
    s.backupLog.forEach(function (b) {
      if (['export', 'restore'].indexOf(b.kind) === -1) bad('backup log ' + b.id + ' kind invalid');
    });
    // seq must stay ahead of existing numeric ids, else new records duplicate ids.
    if (s.seq && typeof s.seq === 'object') {
      [['orders', 'order'], ['payments', 'payment'], ['credits', 'credit'],
       ['returns', 'return'], ['ledger', 'ledger'], ['chats', 'chat'],
       ['tasks', 'task'], ['expenses', 'expense'], ['events', 'event'],
       ['leads', 'lead'], ['contentPosts', 'post'], ['customerNotes', 'note'],
       ['automations', 'automation'], ['automationRuns', 'run'], ['reviews', 'review'],
       ['feedback', 'feedback'], ['campaigns', 'campaign'], ['issues', 'issue'],
       ['messageTemplates', 'template'], ['flows', 'flow'], ['waitlist', 'waitlist'],
       ['staff', 'staff'], ['shipments', 'shipment'], ['sitePages', 'sitePage'],
       ['siteBanners', 'siteBanner'], ['vendors', 'vendor'],
       ['purchaseOrders', 'purchaseOrder'], ['backupLog', 'backup']
      ].forEach(function (pair) {
        var max = 0;
        s[pair[0]].forEach(function (r) {
          var m = /-(\d+)$/.exec(str(r && r.id));
          if (m) max = Math.max(max, +m[1]);
        });
        if (Number.isInteger(s.seq[pair[1]]) && s.seq[pair[1]] < max) {
          bad('seq.' + pair[1] + ' is behind existing ids');
        }
      });
    }
    return { ok: errors.length === 0, errors: errors };
  }

  /* ---------------- seed ---------------- */

  function seedState(products) {
    var catalogue = Array.isArray(products) ? products : [];
    var state = {
      version: 1,
      today: TODAY,
      products: catalogue.map(function (p) {
        return {
          id: p.id,
          slug: p.slug || '',
          name: p.name || '',
          category: p.category || '',
          price: money(p.price || 0),
          image: (p.images && p.images[0]) || '',
          visible: true,
          sizes: (p.sizes || []).map(function (s) {
            return { size: s.size, price: money(s.price == null ? p.price : s.price) };
          })
        };
      }),
      ledger: [],
      orders: [],
      customers: [],
      chats: [],
      payments: [],
      returns: [],
      credits: [],
      expenses: [],
      tasks: [],
      audit: [],
      events: [], leads: [], contentPosts: [], customerNotes: [],
      automations: [], automationRuns: [], reviews: [], feedback: [],
      campaigns: [], issues: [], messageTemplates: [], flows: [], waitlist: [],
      staff: [], shipments: [], sitePages: [], siteBanners: [], vendors: [],
      purchaseOrders: [], backupLog: [], dayCloses: [], currentActor: 'Admin',
      messagingPaused: false,
      settings: {
        whatsapp: '+91-7426877067',
        address: '30-A Vishvesharia Nagar, Gopalpura Bypass, Jaipur 302018',
        hours: 'Mon–Sun, 9:00 AM – 9:00 PM',
        email: '',
        exchangeDays: 7,
        savedViews: [], notificationReads: {},
        festival: { enabled: false, name: '', startsDate: null, cutoffDate: null, capacityOrders: null },
        copilotDrafts: []
      },
      seq: { order: 1000, 'return': 100, payment: 100, credit: 100, ledger: 0, chat: 100, task: 100, expense: 100,
        event: 0, lead: 100, post: 100, note: 100, automation: 100, run: 100, review: 100,
        feedback: 100, campaign: 100, issue: 100, template: 100, flow: 100, waitlist: 100,
        staff: 100, shipment: 100, sitePage: 100, siteBanner: 100, vendor: 100,
        purchaseOrder: 100, backup: 100 }
    };

    // Opening stock: one 'receiving' ledger entry per catalogue size with
    // stock. The catalogue numbers are taken as-is; balances derive from
    // these entries, never from a stored stock field.
    catalogue.forEach(function (p) {
      (p.sizes || []).forEach(function (s) {
        if (s.stock > 0) {
          addLedger(state, 'receiving', p.id, s.size, s.stock, 'opening', 'Opening stock from catalogue');
        }
      });
    });
    audit(state, 'seed', 'catalogue',
      state.products.length + ' products, opening stock in ' + state.ledger.length + ' ledger entries');

    /* Demo customers (clearly demo phones, demo:true). */
    var customerSeed = [
      ['Asha Verma', 'Jaipur', true, '2026-11-18'],
      ['Ritu Sharma', 'Jaipur', true, '2026-11-20'],
      ['Neha Gupta', 'Delhi', false, '2026-11-21'],
      ['Priya Singh', 'Lucknow', true, '2026-11-22'],
      ['Kavita Meena', 'Jaipur', true, '2026-11-24'],
      ['Anjali Rao', 'Bengaluru', false, '2026-11-25'],
      ['Sunita Yadav', 'Jaipur', true, '2026-11-26'],
      ['Meera Joshi', 'Pune', true, '2026-11-27'],
      ['Divya Nair', 'Kochi', false, '2026-11-28'],
      ['Pooja Agarwal', 'Jaipur', true, '2026-11-30'],
      ['Rekha Chauhan', 'Indore', true, '2026-12-01'],
      ['Shalini Dubey', 'Jaipur', false, '2026-12-03']
    ];
    customerSeed.forEach(function (c, i) {
      state.customers.push({
        id: 'C' + (i + 1),
        name: c[0],
        phone: '+91-90000000' + (i + 1 < 10 ? '0' : '') + (i + 1),
        city: c[1],
        consent: c[2],
        joined: c[3],
        demo: true
      });
    });

    /* Deterministic product picks for demo orders: spread through the
       catalogue, always a size with comfortable stock, never the same
       product twice, so every seeded transition genuinely succeeds. */
    var usedProducts = {};
    function pickItem(offset, qty) {
      for (var step = 0; step < catalogue.length; step++) {
        var p = catalogue[(offset + step * 7) % catalogue.length];
        if (!p || usedProducts[p.id]) continue;
        var size = null;
        (p.sizes || []).forEach(function (s) {
          if (!size && s.stock >= 5 && s.stock <= 1000) size = s;
        });
        if (!size) continue;
        usedProducts[p.id] = true;
        return { productId: p.id, size: size.size, qty: qty || 1 };
      }
      return null;
    }

    // Seed orders are built through createOrder/transitionOrder with
    // state.today moved to each event date, so ledger, payments, timelines
    // and audit reconcile exactly as live operations would.
    function seedOrder(date, customerIdx, channel, method, itemSpecs, steps) {
      state.today = date;
      var items = itemSpecs.map(function (spec) { return pickItem(spec[0], spec[1]); })
        .filter(Boolean);
      var created = createOrder(state, {
        customerId: state.customers[customerIdx].id,
        items: items,
        paymentMethod: method,
        channel: channel
      });
      if (!created.ok) throw new Error('Seed order failed: ' + created.error);
      var order = created.order;
      order.demo = true;
      if (method === 'Prepaid') {
        var cap = transitionOrder(state, order.id, 'capture_prepaid');
        if (!cap.ok) throw new Error('Seed prepaid capture failed for ' + order.id + ': ' + cap.error);
      }
      state.payments.forEach(function (p) { if (p.orderId === order.id) p.demo = true; });
      (steps || []).forEach(function (step) {
        state.today = step[0];
        var r = transitionOrder(state, order.id, step[1]);
        if (!r.ok) throw new Error('Seed transition ' + step[1] + ' failed for ' + order.id + ': ' + r.error);
        state.payments.forEach(function (p) { if (p.orderId === order.id) p.demo = true; });
      });
      return order;
    }

    var D = function (d) { return '2026-' + d; };

    // Delivered orders (one feeds the approved return, one the overdue return,
    // one COD still uncollected = payment exception).
    var deliveredForApprovedReturn = seedOrder(D('11-28'), 0, 'Website', 'Prepaid', [[3, 1]],
      [[D('11-28'), 'confirm'], [D('11-29'), 'pack'], [D('11-29'), 'ship'], [D('12-01'), 'deliver']]);
    seedOrder(D('11-29'), 1, 'WhatsApp', 'COD', [[11, 1]],
      [[D('11-29'), 'confirm'], [D('11-29'), 'verify_cod'], [D('11-30'), 'pack'],
       [D('11-30'), 'ship'], [D('12-02'), 'deliver'], [D('12-03'), 'collect_cod']]);
    seedOrder(D('11-30'), 2, 'Instagram', 'Prepaid', [[19, 2]],
      [[D('11-30'), 'confirm'], [D('12-01'), 'pack'], [D('12-01'), 'ship'], [D('12-03'), 'deliver']]);
    seedOrder(D('12-01'), 3, 'Website', 'COD', [[27, 1], [35, 1]],
      [[D('12-01'), 'confirm'], [D('12-01'), 'verify_cod'], [D('12-02'), 'pack'],
       [D('12-02'), 'ship'], [D('12-04'), 'deliver'], [D('12-05'), 'collect_cod']]);
    seedOrder(D('12-02'), 4, 'WhatsApp', 'COD', [[43, 1]],
      [[D('12-02'), 'confirm'], [D('12-02'), 'verify_cod'], [D('12-03'), 'pack'],
       [D('12-03'), 'ship'], [D('12-05'), 'deliver']]); // COD delivered, uncollected
    var deliveredForOverdueReturn = seedOrder(D('12-01'), 5, 'Website', 'Prepaid', [[51, 1]],
      [[D('12-01'), 'confirm'], [D('12-02'), 'pack'], [D('12-02'), 'ship'], [D('12-03'), 'deliver']]);

    // Approved return with store credit issued (restock).
    state.today = D('12-03');
    var approvedReturn = createReturn(state, deliveredForApprovedReturn.id);
    if (!approvedReturn.ok) throw new Error('Seed return failed: ' + approvedReturn.error);
    state.today = D('12-04');
    var inspected = inspectReturn(state, approvedReturn['return'].id, 'approve', 'restock');
    if (!inspected.ok) throw new Error('Seed inspection failed: ' + inspected.error);

    // Pending return requested 2026-12-04: 4 days before today = overdue.
    state.today = D('12-04');
    var overdueReturn = createReturn(state, deliveredForOverdueReturn.id);
    if (!overdueReturn.ok) throw new Error('Seed overdue return failed: ' + overdueReturn.error);

    // In-flight orders.
    seedOrder(D('12-03'), 6, 'WhatsApp', 'COD', [[59, 1]],
      [[D('12-03'), 'confirm'], [D('12-04'), 'verify_cod'], [D('12-04'), 'pack'], [D('12-05'), 'ship']]);
    seedOrder(D('12-03'), 7, 'Website', 'Prepaid', [[67, 1]],
      [[D('12-03'), 'confirm'], [D('12-04'), 'pack'], [D('12-05'), 'ship']]);
    seedOrder(D('12-04'), 8, 'Instagram', 'COD', [[75, 1]],
      [[D('12-04'), 'confirm'], [D('12-05'), 'verify_cod'], [D('12-05'), 'pack']]);
    seedOrder(D('12-04'), 9, 'Website', 'Prepaid', [[83, 2]],
      [[D('12-04'), 'confirm'], [D('12-05'), 'pack']]);
    seedOrder(D('12-05'), 10, 'WhatsApp', 'COD', [[91, 1]], [[D('12-05'), 'confirm']]);
    seedOrder(D('12-05'), 11, 'Website', 'Prepaid', [[99, 1]], [[D('12-05'), 'confirm']]);

    // New orders awaiting action.
    seedOrder(D('12-06'), 0, 'Website', 'COD', [[107, 1]], []);
    seedOrder(D('12-06'), 1, 'Instagram', 'Prepaid', [[115, 1]], []);
    seedOrder(D('12-07'), 2, 'WhatsApp', 'COD', [[123, 1]], []);

    // Cancelled: prepaid (refund pending) and COD.
    seedOrder(D('12-06'), 3, 'Website', 'Prepaid', [[131, 1]],
      [[D('12-06'), 'confirm'], [D('12-07'), 'cancel']]);
    seedOrder(D('12-07'), 4, 'WhatsApp', 'COD', [[139, 1]], [[D('12-07'), 'cancel']]);

    // Prepaid payment exception: gateway payment failed (demo).
    var exceptionOrder = seedOrder(D('12-08'), 5, 'Instagram', 'Prepaid', [[147, 1]], []);
    exceptionOrder.paymentStatus = 'failed';
    state.payments.forEach(function (p) {
      if (p.orderId === exceptionOrder.id) p.status = 'failed';
    });
    exceptionOrder.timeline.push({ at: TODAY, event: 'Payment failed' });
    audit(state, 'payment_failed', exceptionOrder.id, 'Prepaid payment failed');

    /* Demo expenses — courier/packaging only. Product cost and ad spend are
       deliberately absent so financeSummary reports them as missing. */
    state.today = D('12-05');
    var exp1 = addExpense(state, { label: 'Courier dispatch batch', amount: 850, category: 'Courier' });
    state.today = D('12-06');
    var exp2 = addExpense(state, { label: 'Packaging boxes and tape', amount: 620, category: 'Packaging' });
    state.today = D('12-07');
    var exp3 = addExpense(state, { label: 'Courier dispatch batch', amount: 430, category: 'Courier' });
    [exp1, exp2, exp3].forEach(function (r) { if (r.ok) r.expense.demo = true; });

    /* Demo tasks: a few open, one done. */
    state.today = D('12-07');
    var t1 = addTask(state, { title: 'Inspect overdue return', due: D('12-08') });
    var t2 = addTask(state, { title: 'Verify COD for new WhatsApp orders', due: D('12-08') });
    var t3 = addTask(state, { title: 'Reconcile courier COD collections', due: D('12-09') });
    var t4 = addTask(state, { title: 'Pack confirmed orders', due: D('12-07') });
    if (t4.ok) toggleTask(state, t4.task.id);
    [t1, t2, t3, t4].forEach(function (r) { if (r.ok) r.task.demo = true; });

    /* Demo chats linked to customers/orders. */
    var chatSeed = [
      [0, 'WhatsApp', 2, false, deliveredForApprovedReturn.id, D('12-07'),
        [['customer', 'Hello, when will I receive my store credit?'],
         ['staff', 'Your credit has been issued and can be used on your next order.'],
         ['customer', 'Thank you!']]],
      [4, 'WhatsApp', 1, true, null, D('12-08'),
        [['customer', 'I have paid the COD amount to the courier.']]],
      [5, 'Website', 0, false, deliveredForOverdueReturn.id, D('12-06'),
        [['customer', 'I would like to exchange the size.'],
         ['staff', 'We have received your return request and will update you after inspection.']]],
      [2, 'Instagram', 3, false, null, D('12-08'),
        [['customer', 'Is this design available in another colour?'],
         ['customer', 'Please also share the price.']]],
      [6, 'WhatsApp', 0, true, null, D('12-07'),
        [['customer', 'When will my order arrive?'],
         ['staff', 'Your order has been dispatched and should arrive shortly.']]],
      [9, 'Website', 1, false, null, D('12-08'),
        [['customer', 'I need to change the delivery address.']]],
      [10, 'WhatsApp', 0, false, null, D('12-06'),
        [['customer', 'Has my order been confirmed?'],
         ['staff', 'Yes, your order has been confirmed.']]],
      [11, 'Instagram', 2, false, null, D('12-08'),
        [['customer', 'Is a plus size available?'],
         ['customer', 'I need size XL.']]]
    ];
    chatSeed.forEach(function (c) {
      state.chats.push({
        id: 'CHAT-' + (++state.seq.chat),
        customerId: state.customers[c[0]].id,
        channel: c[1],
        unread: c[2],
        takeover: c[3],
        linkedOrderId: c[4],
        messages: c[6].map(function (m) { return { from: m[0], text: m[1], at: c[5] }; }),
        demo: true
      });
    });

    seedExpansion(state, catalogue, seedOrder);
    state.today = TODAY;
    seedDepartments(state, catalogue);
    state.today = TODAY;
    state.audit.forEach(function (e) { e.demo = true; });
    return state;
  }

  /* True demo purge: remove sample records, preserve real records,
     products, settings, seq, price/visibility edits, reservations,
     ledger and audit tied to real records. Records referenced by kept
     real records are kept even if originally sample. */
  function purgeDemo(state) {
    var s = JSON.parse(JSON.stringify(state));
    // Legacy already-seeded sample purchases/vendors (seeded before the
    // demo flag was stamped on purchase orders): identify them strictly by
    // seed id + sample markers so real records are never purged. A real PO
    // created later cannot reuse PO-101..104 (seq is preserved) and does
    // not carry sampleCost lines against a sample vendor.
    (s.vendors || []).forEach(function (v) {
      if (['VENDOR-101', 'VENDOR-102', 'VENDOR-103'].indexOf(v.id) !== -1 &&
          /^Sample Vendor [ABC] \(demo\)$/.test(str(v.name))) v.demo = true;
    });
    var sampleVendorIds = {};
    (s.vendors || []).forEach(function (v) { if (v.demo) sampleVendorIds[v.id] = true; });
    (s.purchaseOrders || []).forEach(function (po) {
      if (['PO-101', 'PO-102', 'PO-103', 'PO-104'].indexOf(po.id) !== -1 &&
          sampleVendorIds[po.vendorId] &&
          Array.isArray(po.lines) && po.lines.length &&
          po.lines.every(function (l) { return l && l.sampleCost === true; })) {
        po.demo = true;
      }
    });
    var collections = ['orders','customers','chats','payments','returns','credits','expenses','tasks','events','leads','contentPosts','customerNotes','automations','automationRuns','reviews','feedback','campaigns','issues','messageTemplates','flows','waitlist','staff','shipments','sitePages','siteBanners','vendors','purchaseOrders','backupLog','dayCloses'];
    var keep = {};
    collections.forEach(function (k) {
      keep[k] = {};
      (s[k] || []).forEach(function (r) { if (r && !r.demo) keep[k][r.id] = true; });
    });
    // Reference closure: keep parents referenced by kept records.
    function mark(k, id) { if (id && !keep[k][id]) { keep[k][id] = true; return true; } return false; }
    var changed = true, guard = 0;
    while (changed && guard++ < 20) {
      changed = false;
      (s.orders || []).forEach(function (o) { if (keep.orders[o.id]) changed = mark('customers', o.customerId) || changed; });
      (s.shipments || []).forEach(function (sh) { if (keep.orders[sh.orderId]) changed = mark('shipments', sh.id) || changed; });
      (s.payments || []).forEach(function (pay) { if (keep.orders[pay.orderId]) changed = mark('payments', pay.id) || changed; });
      (s.returns || []).forEach(function (r) { if (keep.orders[r.orderId]) { changed = mark('returns', r.id) || changed; changed = mark('customers', r.customerId) || changed; } });
      (s.credits || []).forEach(function (c) { if (keep.returns[c.returnId] || keep.customers[c.customerId]) changed = mark('credits', c.id) || changed; });
      (s.purchaseOrders || []).forEach(function (po) { if (keep.purchaseOrders[po.id]) changed = mark('vendors', po.vendorId) || changed; });
      ['chats','customerNotes','issues','reviews','feedback'].forEach(function (k) {
        (s[k] || []).forEach(function (r) { if (keep[k][r.id]) changed = mark('customers', r.customerId) || changed; });
      });
      (s.leads || []).forEach(function (l) { if (keep.leads[l.id] && l.customerId) changed = mark('customers', l.customerId) || changed; });
      (s.automationRuns || []).forEach(function (r) { if (keep.automationRuns[r.id]) changed = mark('automations', r.automationId) || changed; });
    }
    collections.forEach(function (k) {
      s[k] = (s[k] || []).filter(function (r) { return r && keep[k][r.id]; });
    });
    var keptRefs = {};
    ['orders','returns','purchaseOrders','shipments'].forEach(function (k) {
      (s[k] || []).forEach(function (r) { keptRefs[r.id] = true; });
    });
    s.ledger = (s.ledger || []).filter(function (e) {
      if (e.demo) return false;
      if (e.ref === 'opening' || e.ref === 'manual') return true;
      return !!keptRefs[e.ref];
    });
    s.audit = (s.audit || []).filter(function (e) { return !e.demo; });
    // Copilot drafts whose evidence records were all sample/purged go too;
    // saved views, notification reads and festival settings are user
    // preferences and are preserved with the rest of settings.
    if (s.settings && Array.isArray(s.settings.copilotDrafts)) {
      var liveRefs = {};
      collections.concat(['payments']).forEach(function (k) {
        (s[k] || []).forEach(function (r) { if (r && r.id) liveRefs[r.id] = true; });
      });
      s.settings.copilotDrafts = s.settings.copilotDrafts.filter(function (d) {
        var ev = (d && d.evidence) || [];
        return !ev.length || ev.some(function (e) { return liveRefs[e.refId]; });
      });
    }
    // products/settings/seq/today/messagingPaused preserved as-is.
    return s;
  }

  /* ---------------- AI Copilot (deterministic, evidence-first) ----------------
     Answers are COMPUTED from records, never generated. Intent parsing is
     keyword-based (English + simple Hinglish). Every answer carries source,
     period and evidence links. Unknown questions are refused honestly.
     Role gating mirrors modulesForRole: finance/PII answers only for roles
     that can view those modules. LLM layer is connect-ready only. */
  var COPILOT_SUGGESTIONS = [
    'Aaj ka summary do',
    'Is hafte revenue kitna hua?',
    'Kitne orders pack karne hain?',
    'Low stock kya hai?',
    'Leads kahan se aa rahi hain?',
    'Payment exceptions dikhao',
    'Returns pending kitne hain?',
    'Sabse zyada bikne wala product kaun sa hai?',
    'Website par kitne views aaye?',
    'Kahan atka hua hai kaam? Bottlenecks batao'
  ];
  function cpMoney(v) {
    var n = Number(v) || 0;
    return '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
  }
  function cpHas(q, words) {
    return words.some(function (w) { return q.indexOf(w) !== -1; });
  }
  function cpPeriod(q, state) {
    var today = str(state.today).slice(0, 10);
    if (cpHas(q, ['aaj', 'today'])) return { days: 1, label: 'Today (' + today + ')' };
    if (cpHas(q, ['kal', 'yesterday'])) return { days: 2, label: 'Yesterday', yesterday: true };
    if (cpHas(q, ['hafte', 'week', '7 din', '7 day'])) return { days: 7, label: 'Last 7 days' };
    if (cpHas(q, ['mahine', 'month', '30 din', '30 day'])) return { days: 30, label: 'Last 30 days' };
    return { days: 7, label: 'Last 7 days' };
  }
  function cpInPeriod(dateStr, state, period) {
    var d = str(dateStr).slice(0, 10);
    if (!d) return false;
    var age = daysBetween(d, state.today);
    if (age === null) return false;
    if (period.yesterday) return age === 1;
    return age >= 0 && age < period.days;
  }
  function cpSampleNote(records) {
    var demo = records.filter(function (r) { return r && r.demo; }).length;
    if (!records.length) return '';
    if (demo === records.length) return ' All records in this answer are Sample records.';
    if (demo > 0) return ' Includes ' + demo + ' Sample record(s).';
    return '';
  }
  function copilotAnswer(state, question, roleKey) {
    var q = ' ' + str(question).toLowerCase().replace(/\s+/g, ' ') + ' ';
    var role = roleKey || 'viewer';
    var allowed = modulesForRole(role);
    function can(mod) { return allowed.indexOf(mod) !== -1; }
    function out(answer, source, period, evidence, intent) {
      /* R2: evidence links are role-filtered centrally for EVERY intent,
         so no intent can link to a module the role cannot open
         (e.g. marketer -> Orders, support -> Shipping). */
      return { ok: true, intent: intent, answer: answer, source: source,
        period: period,
        evidence: (evidence || []).filter(function (e) { return e && can(e.module); }),
        llm: 'not-connected', engine: 'deterministic-records' };
    }
    function refuse(msg, intent) {
      return { ok: true, intent: intent || 'refused', answer: msg,
        source: 'No records used', period: '—', evidence: [],
        llm: 'not-connected', engine: 'deterministic-records' };
    }
    if (q.trim().length < 3) return refuse('Please ask a question about orders, revenue, stock, leads, returns or website activity.');
    /* PII extraction attempts: never reveal phone/email/address via copilot */
    if (cpHas(q, ['phone', 'mobile', 'email', 'address', 'whatsapp number', 'contact details', 'number batao', 'number do'])) {
      return refuse('Customer contact details are not shared through Copilot. Open the customer record in Customers if your role allows it.', 'pii-refused');
    }
    if (!roleDef(role)) return refuse('Your role cannot use Copilot.', 'role-refused');
    if (cpHas(q, ['competitor', 'dusri', 'dusre', 'other brand', 'market', 'bazaar', 'rival', 'seller', 'amazon', 'flipkart', 'myntra', 'meesho', 'ajio'])) {
      return refuse('I only answer from Vaanijyam records. Competitor or market figures are not in the records.', 'refused');
    }
    var period = cpPeriod(q, state);
    var orders = state.orders || [];
    var liveOrders = orders.filter(function (o) { return o.status !== 'cancelled'; });

    /* Summary / bottlenecks */
    if (cpHas(q, ['summary', 'aaj ka', 'pulse', 'bottleneck', 'atka', 'stuck', 'kya karna', 'attention', 'problem'])) {
      var c = actionCounts(state);
      var parts = [];
      if (can('orders') && c.newOrders) parts.push(c.newOrders + ' new order(s) waiting for confirmation');
      if (can('orders') && c.toPack) parts.push(c.toPack + ' order(s) to pack');
      if (can('finance') && c.paymentExceptions) parts.push(c.paymentExceptions + ' payment exception(s)');
      if (can('returns') && c.returnsPending) parts.push(c.returnsPending + ' return(s) pending inspection' +
        (c.overdueReturns ? ' (' + c.overdueReturns + ' overdue)' : ''));
      if (can('inventory') && c.lowStock) parts.push(c.lowStock + ' product(s) low on stock');
      if (can('inbox') && c.unreadChats) parts.push(c.unreadChats + ' unread message(s)');
      if (can('leads') && c.leadsNeedingAction) parts.push(c.leadsNeedingAction + ' lead(s) need follow-up');
      var todayOrders = liveOrders.filter(function (o) { return cpInPeriod(o.createdAt, state, { days: 1 }); });
      /* R1: today's order value is a finance figure — only roles that can
         view Finance see it, exactly as the revenue intent refuses the
         rest. Orders-only roles still get the order count, never money. */
      var todayRev = can('finance')
        ? todayOrders.reduce(function (n, o) { return n + (o.total || 0); }, 0) : 0;
      var ans = (can('finance')
        ? 'Today: ' + todayOrders.length + ' order(s), ' + cpMoney(todayRev) + ' order value. '
        : can('orders') ? 'Today: ' + todayOrders.length + ' order(s). ' : '') +
        (parts.length ? 'Needs attention: ' + parts.join('; ') + '.' : 'Nothing is waiting for action right now.') +
        cpSampleNote([].concat(can('orders') ? todayOrders : [], can('returns') ? (state.returns || []).filter(function(r){return r.status==='pending_inspection';}) : [], can('leads') ? (state.leads || []) : [], can('inbox') ? (state.chats || []) : []));
      return out(ans, 'Orders + Action Centre counts from records', 'Today (' + state.today + ')',
        [{ label: 'Open Action Centre', module: 'action' }, { label: 'Open Orders', module: 'orders' }]
          .filter(function (e) { return can(e.module); }), 'summary');
    }
    /* Revenue / sales */
    if (cpHas(q, ['revenue', 'sales', 'bikri', 'kamai', 'kitna bika', 'income'])) {
      if (!can('finance')) return refuse('Your role cannot view sales figures. Ask the owner or manager.', 'role-refused');
      var inP = liveOrders.filter(function (o) { return cpInPeriod(o.createdAt, state, period); });
      var rev = inP.reduce(function (n, o) { return n + (o.total || 0); }, 0);
      var aov = inP.length ? Math.round(rev / inP.length) : 0;
      var ans2 = period.label + ': ' + inP.length + ' order(s), ' + cpMoney(rev) +
        ' order value' + (inP.length ? ', average order ' + cpMoney(aov) : '') +
        '. This is order value, not collected cash or profit.' + cpSampleNote(inP);
      return out(ans2, 'Orders records (cancelled excluded)', period.label,
        [{ label: 'Open Orders', module: 'orders' }, { label: 'Open Finance', module: 'finance' }], 'revenue');
    }
    /* Finance / COD / profit */
    if (cpHas(q, ['profit', 'munafa', 'cod pending', 'cash pending', 'collected', 'finance', 'paisa', 'payment exception', 'failed payment', 'pending payment', 'refund pending', 'refunds pending', 'payment issue', 'payment problem'])) {
      if (!can('finance')) return refuse('Your role cannot view finance figures. Ask the owner or manager.', 'role-refused');
      var f = financeSummary(state);
      var ans3 = 'Collected: ' + cpMoney(f.collectedTotal) + ' (prepaid ' + cpMoney(f.gatewayCollected) +
        ', COD ' + cpMoney(f.codCollected) + '). COD receivable pending (in transit ' +
        cpMoney(f.codInTransit) + ', delivered uncollected ' + cpMoney(f.codDeliveredUncollected) + '): ' +
        cpMoney(f.codPendingCourier) + '. Refunds pending: ' + cpMoney(f.refundsPending) +
        '. Refunds paid: ' + cpMoney(f.refundsPaid) +
        '. Store credit outstanding: ' + cpMoney(f.storeCreditOutstanding) +
        '. Payment exceptions: ' + actionCounts(state).paymentExceptions + ' order(s).' +
        ' Profit cannot be stated yet — missing: ' + (f.missingCosts.join(', ') || 'verified costs') + '.' +
        cpSampleNote((state.payments || []).concat(state.expenses || [], state.credits || [], orders.filter(function(o){return o.paymentMethod==='COD' || o.paymentStatus==='failed' || o.paymentStatus==='pending';})));
      return out(ans3, 'Finance records (payments, orders, credits, expenses)', 'All records to ' + state.today,
        [{ label: 'Open Finance', module: 'finance' }], 'finance');
    }
    /* Orders to pack / pending orders */
    if (cpHas(q, ['pack', 'pending order', 'new order', 'orders kitne', 'kitne order'])) {
      if (!can('orders')) return refuse('Your role cannot view orders.', 'role-refused');
      var c2 = actionCounts(state);
      return out(c2.newOrders + ' new order(s) waiting for confirmation, ' + c2.toPack +
        ' confirmed order(s) to pack.' + cpSampleNote(orders.filter(function (o) {
          return o.status === 'new' || o.status === 'confirmed'; })),
        'Orders records by status', 'Now (' + state.today + ')',
        [{ label: 'Open Orders', module: 'orders' }, { label: 'Open Shipping', module: 'shipping' }], 'orders-pending');
    }
    /* Low stock */
    if (cpHas(q, ['low stock', 'stock khatam', 'stock kam', 'reorder', 'inventory'])) {
      if (!can('inventory')) return refuse('Your role cannot view inventory.', 'role-refused');
      var balMap = ledgerBalances(state);
      var low = [];
      (state.products || []).forEach(function (p) {
        if (p.visible === false) return;
        (p.sizes || []).forEach(function (sz) {
          var avail = availFrom(balMap, p.id, sz.size);
          if (avail <= 2) low.push(p.name + ' (' + sz.size + '): ' + avail + ' left');
        });
      });
      var shown = low.slice(0, 8);
      return out(low.length ? low.length + ' size(s) at 2 or less: ' + shown.join('; ') +
          (low.length > 8 ? '; and ' + (low.length - 8) + ' more in Inventory.' : '.')
        : 'No visible product size is at 2 or less right now.',
        'Stock ledger balances', 'Now (' + state.today + ')',
        [{ label: 'Open Inventory', module: 'inventory' }], 'low-stock');
    }
    /* Leads */
    if (cpHas(q, ['lead', 'enquiry', 'enquiries'])) {
      if (!can('leads')) return refuse('Your role cannot view leads.', 'role-refused');
      var leads = state.leads || [];
      var src = leadSourceSummary(state);
      var srcText = (src.sources || src || []).slice ? '' : '';
      var bySrc = {};
      leads.forEach(function (l) { var s = l.source || 'unknown'; bySrc[s] = (bySrc[s] || 0) + 1; });
      srcText = Object.keys(bySrc).sort(function (a, b) { return bySrc[b] - bySrc[a]; })
        .map(function (s) { return s + ' ' + bySrc[s]; }).join(', ');
      var c3 = actionCounts(state);
      return out(leads.length + ' lead(s) total' + (srcText ? ' by source: ' + srcText : '') +
        '. ' + c3.leadsNeedingAction + ' need follow-up.' + cpSampleNote(leads),
        'Leads records', 'All records to ' + state.today,
        [{ label: 'Open Leads', module: 'leads' }], 'leads');
    }
    /* Returns */
    if (cpHas(q, ['return', 'exchange', 'refund'])) {
      if (!can('returns')) return refuse('Your role cannot view returns.', 'role-refused');
      var rets = state.returns || [];
      var pend = rets.filter(function (r) { return r.status === 'pending_inspection'; });
      return out(pend.length + ' return(s) pending inspection, ' + rets.length +
        ' return record(s) total.' + cpSampleNote(rets),
        'Returns records', 'Now (' + state.today + ')',
        [{ label: 'Open Returns', module: 'returns' }], 'returns');
    }
    /* Top product */
    if (cpHas(q, ['sabse zyada', 'top product', 'best seller', 'bestseller', 'zyada bika', 'top selling'])) {
      if (!can('products')) return refuse('Your role cannot view product performance.', 'role-refused');
      var sold = {};
      liveOrders.forEach(function (o) {
        (o.items || []).forEach(function (it) {
          var key = it.name || it.productId || 'Unknown';
          sold[key] = (sold[key] || 0) + (it.qty || 1);
        });
      });
      var ranked = Object.keys(sold).sort(function (a, b) { return sold[b] - sold[a]; }).slice(0, 5);
      if (!ranked.length) return out('No order items recorded yet, so no top product can be stated.',
        'Order items', 'All records', [{ label: 'Open Orders', module: 'orders' }], 'top-product');
      var topUnits = sold[ranked[0]];
      var tied = Object.keys(sold).filter(function (k) { return sold[k] === topUnits; }).length;
      return out('Top by units in orders: ' + ranked.map(function (k) {
          return k + ' (' + sold[k] + ')'; }).join(', ') + '.' +
        (tied > 1 ? ' Note: ' + tied + ' products are tied at ' + topUnits + ' unit(s), so there is no single bestseller in the records.' : '') +
        cpSampleNote(liveOrders),
        'Order items (cancelled excluded)', 'All records to ' + state.today,
        [{ label: 'Open Products', module: 'products' }, { label: 'Open Orders', module: 'orders' }], 'top-product');
    }
    /* Customers */
    if (cpHas(q, ['customer', 'grahak', 'repeat'])) {
      if (!can('customers')) return refuse('Your role cannot view customers.', 'role-refused');
      var cust = state.customers || [];
      var seg = segmentSummary(state);
      var segText = '';
      try {
        segText = (seg.segments || []).map(function (s) { return s.label + ' ' + s.count; }).join(', ');
      } catch (e) { segText = ''; }
      return out(cust.length + ' customer record(s)' + (segText ? '. Segments: ' + segText : '') +
        '.' + cpSampleNote(cust),
        'Customers records', 'All records to ' + state.today,
        [{ label: 'Open Customers', module: 'customers' }], 'customers');
    }
    /* Website / intelligence */
    if (cpHas(q, ['views', 'traffic', 'website', 'visitors', 'funnel', 'conversion', 'analytics'])) {
      if (!can('intelligence')) return refuse('Your role cannot view website analytics.', 'role-refused');
      var fn = funnelSummary(state, period.days === 1 ? 7 : period.days);
      return out('Last ' + fn.days + ' days: ' + fn.sessions + ' session(s), ' + fn.productViews +
        ' product view(s), ' + fn.cartSessions + ' cart session(s), ' + fn.purchaseSessions +
        ' purchase session(s), conversion ' + fn.conversionPct + '%.' + cpSampleNote(state.events || []),
        'Website analytics events recorded server-side', 'Last ' + fn.days + ' days',
        [{ label: 'Open Intelligence', module: 'intelligence' }], 'intelligence');
    }
    /* Tasks / inbox / support */
    if (cpHas(q, ['task', 'kaam baki', 'todo'])) {
      if (!can('tasks')) return refuse('Your role cannot view tasks.', 'role-refused');
      var open = (state.tasks || []).filter(function (t) { return !t.done; });
      return out(open.length + ' open task(s).' + cpSampleNote(open), 'Tasks records',
        'Now (' + state.today + ')', [{ label: 'Open Tasks', module: 'tasks' }], 'tasks');
    }
    if (cpHas(q, ['message', 'inbox', 'chat', 'unread'])) {
      if (!can('inbox')) return refuse('Your role cannot view the inbox.', 'role-refused');
      var c4 = actionCounts(state);
      return out(c4.unreadChats + ' unread message(s) in Inbox.' + cpSampleNote(state.chats || []), 'Inbox records',
        'Now (' + state.today + ')', [{ label: 'Open Inbox', module: 'inbox' }], 'inbox');
    }
    return refuse('I can answer from records about: today summary, revenue, orders to pack, low stock, leads, returns, finance/COD, top products, customers, website views, tasks and inbox. I will not guess figures outside the records.');
  }

  /* ---------------- operations layer (Lane 1, 2026-12-10) ----------------
     COD Confirmation Desk + risk, bulk fulfilment, pick/pack data, NDR
     queue/playbooks, day-close/handover, returns QC + exchange hold.
     Deterministic only: every score/figure is computed from records and
     carries its evidence. Existing guards are reused, never bypassed:
     ship still requires codVerified, NDR cap still applies, credit caps
     still apply. No provider is connected by any of this. */

  var COD_ATTEMPT_OUTCOMES = ['confirmed', 'no-answer', 'wrong-number',
    'cancelled-by-customer', 'address-fixed', 'retry-later'];
  var RETURN_REASON_CODES = ['size-fit', 'fabric', 'damage', 'wrong-item',
    'changed-mind', 'other'];
  var NDR_PLAYBOOKS = {
    'wrong-address': ['Call the customer and capture the corrected address + landmark',
      'Log the corrected address here, then reattempt'],
    'phone-unreachable': ['Retry in a different time window',
      'Capture an alternate number, then reattempt'],
    'not-available': ['Ask the customer for a chosen redelivery date',
      'Log the date, then reattempt'],
    'refused': ['Capture the refusal reason (price / fit / changed mind)',
      'Flagged for COD risk on the next order; start RTO if refusal is final']
  };

  function phoneDigits(v) { return str(v).replace(/\D/g, '').slice(-10); }
  function customerOf(state, order) {
    return findById(state.customers || [], order && order.customerId);
  }
  function confirmationOf(order) {
    if (!order || order.paymentMethod !== 'COD') return null;
    var c = order.confirmation;
    if (c && typeof c === 'object' && Array.isArray(c.attempts)) return c;
    // Legacy orders verified before the desk existed: derived, labelled.
    return { status: order.codVerified ? 'confirmed' : 'pending',
      attempts: [], legacy: true,
      confirmedBy: order.codVerified ? 'recorded before confirmation desk' : null,
      confirmedAt: null };
  }
  function ensureConfirmation(order) {
    if (!order.confirmation || typeof order.confirmation !== 'object' ||
        !Array.isArray(order.confirmation.attempts)) {
      order.confirmation = confirmationOf(order);
      delete order.confirmation.legacy;
    }
    return order.confirmation;
  }

  /* Deterministic COD risk. Points and evidence are both returned so the
     UI can show WHY; score >= 3 requires owner/manager confirmation. */
  function codRisk(state, order, opts) {
    opts = opts || {};
    var reasons = [];
    function add(code, points, evidence) {
      reasons.push({ code: code, points: points, evidence: evidence });
    }
    if (!order || order.paymentMethod !== 'COD') {
      return { score: 0, band: 'low', reasons: [], managerConfirmRequired: false,
        threshold: null };
    }
    var cust = customerOf(state, order);
    var phone = phoneDigits(order.customerPhone || (cust && cust.phone));
    var sameCustomer = (state.orders || []).filter(function (o) {
      if (o.id === order.id) return false;
      if (o.customerId === order.customerId) return true;
      var oc = customerOf(state, o);
      return phone && phoneDigits(o.customerPhone || (oc && oc.phone)) === phone;
    });
    // Repeat RTO / refused delivery on this customer/phone.
    var rtoOrders = sameCustomer.filter(function (o) {
      var sh = shipmentForOrder(state, o.id);
      return sh && (sh.status === 'rto-initiated' || sh.status === 'rto-received' ||
        sh.ndrReason === 'refused');
    });
    if (rtoOrders.length) {
      add('repeat-rto', 2, rtoOrders.length + ' earlier order(s) returned/refused: ' +
        rtoOrders.map(function (o) { return o.id; }).join(', '));
    }
    // Duplicate: same product+size in another open order within a day,
    // or 3+ open COD orders for this customer/phone.
    var openCod = sameCustomer.filter(function (o) {
      return o.paymentMethod === 'COD' &&
        ['new', 'confirmed', 'packed'].indexOf(o.status) !== -1;
    });
    var dup = openCod.filter(function (o) {
      var gap = daysBetween(o.createdAt, order.createdAt);
      if (gap === null || Math.abs(gap) > 1) return false;
      return (o.items || []).some(function (it) {
        return (order.items || []).some(function (mine) {
          return mine.productId === it.productId && String(mine.size) === String(it.size);
        });
      });
    });
    if (dup.length) {
      add('duplicate-order', 2, 'Same item+size in open order(s) within a day: ' +
        dup.map(function (o) { return o.id; }).join(', '));
    } else if (openCod.length >= 2) {
      add('many-open-cod', 2, (openCod.length + 1) +
        ' open COD orders for this customer/phone (including this one)');
    }
    var due = Math.max(0, order.total - (order.creditApplied || 0));
    var threshold = opts.highValueThreshold != null ? opts.highValueThreshold
      : (state.settings && state.settings.codHighValueThreshold != null
        ? state.settings.codHighValueThreshold : 3000);
    if (due > threshold) {
      add('high-value', 1, 'COD due Rs ' + due + ' is over the Rs ' + threshold +
        ' high-value threshold' +
        (state.settings && state.settings.codHighValueThreshold != null
          ? ' (owner-set)' : ' (default — owner threshold not set)'));
    }
    var address = capText(order.deliveryAddress || (cust && cust.address), 300);
    var pin = capText(order.deliveryPin || (cust && cust.pin), 6);
    if (address.length < 10 || !/^\d{6}$/.test(pin)) {
      add('incomplete-address', 1,
        'Delivery address/PIN incomplete on record (address ' +
        (address ? 'present' : 'missing') + ', PIN ' +
        (/^\d{6}$/.test(pin) ? 'present' : 'missing/invalid') + ')');
    }
    if (phone.length !== 10 || /^(\d)\1{9}$/.test(phone) ||
        '0123456789'.indexOf(phone) !== -1 || '9876543210'.indexOf(phone) !== -1) {
      add('suspicious-phone', 1, 'Phone on record looks invalid or patterned');
    }
    var deliveredBefore = sameCustomer.some(function (o) { return o.status === 'delivered'; });
    if (!deliveredBefore) {
      add('first-time-cod', 1, 'No earlier delivered order for this customer/phone');
    }
    var badAttempts = 0;
    sameCustomer.forEach(function (o) {
      var c = confirmationOf(o);
      if (c) c.attempts.forEach(function (a) {
        if (a.outcome === 'no-answer' || a.outcome === 'wrong-number') badAttempts++;
      });
    });
    if (badAttempts >= 2) {
      add('prior-unreachable', 1, badAttempts +
        ' earlier no-answer/wrong-number confirmation attempt(s) for this customer/phone');
    }
    var score = reasons.reduce(function (n, r) { return n + r.points; }, 0);
    return { score: score, band: score >= 3 ? 'high' : (score === 2 ? 'medium' : 'low'),
      reasons: reasons, managerConfirmRequired: score >= 3, threshold: threshold,
      codDue: due };
  }

  function logCodAttempt(state, orderId, input) {
    input = input || {};
    var order = findById(state.orders || [], orderId);
    if (!order) return fail('Order not found: ' + str(orderId));
    if (order.paymentMethod !== 'COD') return fail('Only COD orders go through the confirmation desk.');
    if (['new', 'confirmed', 'packed'].indexOf(order.status) === -1) {
      return fail('COD confirmation is closed for a ' + order.status + ' order.');
    }
    if (order.codVerified) return fail('COD already confirmed for ' + order.id + '.');
    var channel = capText(input.channel, 20).toLowerCase();
    if (['call', 'whatsapp', 'in-person'].indexOf(channel) === -1) {
      return fail('Attempt channel must be call, whatsapp or in-person.');
    }
    var outcome = capText(input.outcome, 30).toLowerCase();
    if (COD_ATTEMPT_OUTCOMES.indexOf(outcome) === -1) {
      return fail('Attempt outcome must be one of: ' + COD_ATTEMPT_OUTCOMES.join(', ') + '.');
    }
    var risk = codRisk(state, order, input);
    if (outcome === 'confirmed' && risk.managerConfirmRequired &&
        ['owner', 'manager'].indexOf(capText(input.actorRole, 20).toLowerCase()) === -1) {
      return fail('Risk score ' + risk.score + ' (' +
        risk.reasons.map(function (r) { return r.code; }).join(', ') +
        ') — an owner/manager must confirm ' + order.id + '.');
    }
    var fix = null;
    if (outcome === 'address-fixed') {
      var f = input.addressFix || {};
      fix = { address: capText(f.address, 300), city: capText(f.city, 80),
        pin: capText(f.pin, 6) };
      if (fix.address.length < 10 || !fix.city || !/^\d{6}$/.test(fix.pin)) {
        return fail('Address fix needs a full address, city and 6-digit PIN.');
      }
    }
    if (outcome === 'cancelled-by-customer') {
      // transitionOrder will re-check this; failing here keeps the
      // attempt log untouched when the cancel cannot execute.
      var codItemErr = validOrderItems(order);
      if (codItemErr) return fail(codItemErr);
    }
    var retryAt = null;
    if (input.nextRetryAt) {
      retryAt = validIsoTimestamp(input.nextRetryAt) ||
        (dayNum(input.nextRetryAt) !== null ? str(input.nextRetryAt).slice(0, 10) : null);
      if (!retryAt) return fail('Next retry must be a valid date or datetime.');
    }
    var conf = ensureConfirmation(order);
    var attempt = { at: state.today, atIso: nowIsoOf(state, input),
      channel: channel, outcome: outcome,
      by: state.currentActor || 'Admin', note: capText(input.note, 300) || null,
      nextRetryAt: retryAt, riskScore: risk.score };
    conf.attempts.push(attempt);
    conf.riskScore = risk.score;
    conf.riskReasons = risk.reasons;
    if (fix) {
      order.deliveryAddress = fix.address;
      order.deliveryCity = fix.city;
      order.deliveryPin = fix.pin;
      attempt.addressFixed = true;
    }
    if (outcome === 'confirmed') {
      conf.status = 'confirmed';
      conf.confirmedBy = attempt.by;
      conf.confirmedAt = state.today;
      conf.confirmedAtIso = attempt.atIso;
      order.codVerified = true;
      order.timeline.push({ at: state.today,
        event: 'COD confirmed by customer (' + channel + ', attempt ' +
          conf.attempts.length + ', risk ' + risk.score + ')' });
    } else if (outcome === 'cancelled-by-customer') {
      var prevStatus = conf.status;
      conf.status = 'cancelled-by-customer';
      var cancelled = transitionOrder(state, order.id, 'cancel', input);
      if (!cancelled.ok) { conf.attempts.pop(); conf.status = prevStatus; return cancelled; }
      order.timeline.push({ at: state.today,
        event: 'Customer cancelled at COD confirmation (' + channel + ')' });
    } else {
      var misses = conf.attempts.filter(function (a) {
        return a.outcome === 'no-answer' || a.outcome === 'wrong-number';
      }).length;
      conf.status = misses >= 3 ? 'unreachable' : 'retry';
      conf.nextRetryAt = retryAt;
      order.timeline.push({ at: state.today,
        event: 'COD confirmation attempt: ' + outcome + ' (' + channel + ')' });
    }
    touchStatus(state, order, input);
    audit(state, 'cod_attempt_' + outcome.replace(/-/g, '_'), order.id,
      channel + ' attempt ' + conf.attempts.length + ', outcome ' + outcome +
      ', risk ' + risk.score);
    return { ok: true, order: order, confirmation: conf, risk: risk, attempt: attempt };
  }

  function codDeskQueue(state) {
    var rows = (state.orders || []).filter(function (o) {
      return o.paymentMethod === 'COD' && !o.codVerified &&
        ['new', 'confirmed', 'packed'].indexOf(o.status) !== -1;
    }).map(function (o) {
      var age = daysBetween(o.createdAt, state.today);
      return { order: o, customer: customerOf(state, o),
        confirmation: confirmationOf(o), risk: codRisk(state, o),
        ageDays: age === null ? 0 : age,
        sla: slaStatus(o, { now: state.today, slaHours: 24 }) };
    });
    rows.sort(function (a, b) {
      return b.risk.score - a.risk.score || b.ageDays - a.ageDays ||
        String(a.order.createdAt).localeCompare(String(b.order.createdAt)) ||
        String(a.order.id).localeCompare(String(b.order.id));
    });
    return rows;
  }
  function codConfirmationMetrics(state) {
    var attempts = 0, confirmed = 0, legacyConfirmed = 0, cancelled = 0,
      unreachable = 0, confirmedAttempts = 0;
    (state.orders || []).forEach(function (o) {
      if (o.paymentMethod !== 'COD') return;
      var c = confirmationOf(o);
      if (!c) return;
      attempts += c.attempts.length;
      if (c.status === 'confirmed') {
        confirmed++;
        // Confirmed with no attempt log = pre-desk / verify_cod path.
        if (c.legacy || c.attempts.length === 0) legacyConfirmed++;
        else confirmedAttempts += c.attempts.length;
      }
      if (c.status === 'cancelled-by-customer') cancelled++;
      if (c.status === 'unreachable') unreachable++;
    });
    var resolved = confirmed + cancelled + unreachable;
    return { attempts: attempts, confirmed: confirmed,
      legacyConfirmed: legacyConfirmed, cancelledByCustomer: cancelled,
      unreachable: unreachable, pending: codDeskQueue(state).length,
      confirmationRatePct: resolved ? Math.round(1000 * confirmed / resolved) / 10 : null,
      attemptsPerConfirmed: (confirmed - legacyConfirmed) > 0
        ? Math.round(100 * confirmedAttempts / (confirmed - legacyConfirmed)) / 100 : null,
      definition: 'Rate = confirmed / (confirmed + cancelled-by-customer + unreachable); ' +
        'legacy confirmations (before the desk) have no attempt log.' };
  }

  /* Bulk confirm/pack: every row runs the existing transition guard and
     reports its own result. Partial success is explicit, never silent. */
  function bulkOrderAction(state, orderIds, action, opts) {
    opts = opts || {};
    if (['confirm', 'pack'].indexOf(action) === -1) {
      return fail('Bulk action must be confirm or pack.');
    }
    if (!Array.isArray(orderIds) || !orderIds.length) return fail('Select at least one order.');
    if (orderIds.length > 100) return fail('Bulk action is capped at 100 orders per run.');
    var seen = {}, results = [];
    orderIds.forEach(function (id) {
      if (seen[id]) { results.push({ id: id, ok: false, error: 'Duplicate selection ignored.' }); return; }
      seen[id] = true;
      var r = transitionOrder(state, id, action, opts);
      results.push(r.ok ? { id: id, ok: true } : { id: id, ok: false, error: r.error });
    });
    var done = results.filter(function (r) { return r.ok; }).length;
    audit(state, 'bulk_' + action, 'orders',
      done + ' of ' + results.length + ' orders ' + action + 'ed in bulk');
    return { ok: true, action: action, results: results,
      done: done, blocked: results.length - done };
  }
  function bulkAssignWork(state, kind, ids, assignee, opts) {
    if (!Array.isArray(ids) || !ids.length) return fail('Select at least one record.');
    if (ids.length > 100) return fail('Bulk assignment is capped at 100 records per run.');
    var seenAssign = {};
    var results = ids.map(function (id) {
      if (seenAssign[id]) return { id: id, ok: false, error: 'Duplicate selection ignored.' };
      seenAssign[id] = true;
      var r = assignWork(state, kind, id, assignee, opts || {});
      return r.ok ? { id: id, ok: true } : { id: id, ok: false, error: r.error };
    });
    var done = results.filter(function (r) { return r.ok; }).length;
    return { ok: true, results: results, done: done, blocked: results.length - done };
  }

  /* Pick list aggregates SKU+size across selected orders (walk the shelf
     once). Only confirmed/packed orders are pickable; the rest are
     reported as skipped with the reason. */
  function pickList(state, orderIds) {
    var ids = Array.isArray(orderIds) && orderIds.length ? orderIds
      : (state.orders || []).filter(function (o) { return o.status === 'confirmed'; })
          .map(function (o) { return o.id; });
    var map = {}, rows = [], skipped = [], picked = [], seenPick = {};
    ids.forEach(function (id) {
      if (seenPick[id]) { skipped.push({ id: id, reason: 'Duplicate selection ignored.' }); return; }
      seenPick[id] = true;
      var o = findById(state.orders || [], id);
      if (!o) { skipped.push({ id: id, reason: 'Order not found.' }); return; }
      if (['confirmed', 'packed'].indexOf(o.status) === -1) {
        skipped.push({ id: id, reason: 'Order is ' + o.status + ' — only confirmed/packed orders are picked.' });
        return;
      }
      picked.push(id);
      aggregateItems(o.items).forEach(function (it) {
        var key = it.productId + '|' + String(it.size);
        if (!map[key]) {
          map[key] = { productId: it.productId, name: it.name, size: it.size,
            qty: 0, orderIds: [] };
          rows.push(map[key]);
        }
        map[key].qty += it.qty;
        if (map[key].orderIds.indexOf(id) === -1) map[key].orderIds.push(id);
      });
    });
    rows.sort(function (a, b) {
      return String(a.name).localeCompare(String(b.name)) ||
        String(a.size).localeCompare(String(b.size));
    });
    return { rows: rows, orderIds: picked, skipped: skipped,
      totalUnits: rows.reduce(function (n, r) { return n + r.qty; }, 0) };
  }
  /* Packing slip / label data per order. Address/phone come only from
     records already in state — for masked roles the server has blanked
     them, and the UI must say so instead of inventing a label. */
  function packingSlips(state, orderIds) {
    var seenSlip = {};
    var ids = (Array.isArray(orderIds) ? orderIds : []).filter(function (id) {
      if (seenSlip[id]) return false;
      seenSlip[id] = true;
      return true;
    });
    return ids.map(function (id) {
      var o = findById(state.orders || [], id);
      if (!o) return { id: id, ok: false, error: 'Order not found.' };
      var cust = customerOf(state, o);
      var sh = shipmentForOrder(state, o.id);
      return { id: o.id, ok: true, demo: !!o.demo, status: o.status,
        customerName: o.customerName || (cust && cust.name) || '',
        phone: o.customerPhone || (cust && cust.phone) || '',
        address: o.deliveryAddress || (cust && cust.address) || '',
        city: o.deliveryCity || (cust && cust.city) || '',
        pin: o.deliveryPin || (cust && cust.pin) || '',
        items: aggregateItems(o.items), total: o.total,
        paymentMethod: o.paymentMethod,
        codDue: o.paymentMethod === 'COD'
          ? Math.max(0, o.total - (o.creditApplied || 0)) : 0,
        awb: sh ? sh.awb : null,
        courier: sh ? sh.courier : null };
    });
  }

  /* NDR queue: reason playbook + ageing. Deadline only when the owner
     has set settings.ndrWindowDays — never invented. */
  function ndrQueue(state) {
    var windowDays = state.settings && state.settings.ndrWindowDays != null
      ? state.settings.ndrWindowDays : null;
    var rows = (state.shipments || []).filter(function (sh) {
      return sh.status === 'ndr';
    }).map(function (sh) {
      var o = findById(state.orders || [], sh.orderId);
      var since = sh.ndrAt || sh.dispatchedDate;
      var age = since ? daysBetween(since, state.today) : null;
      return { shipment: sh, order: o, customer: o ? customerOf(state, o) : null,
        reason: sh.ndrReason, attempts: sh.ndrAttempts || 0,
        ageDays: age, playbook: NDR_PLAYBOOKS[sh.ndrReason] || [],
        deadlineDate: (windowDays != null && since) ? addDays(since, windowDays) : null,
        windowDays: windowDays,
        log: Array.isArray(sh.ndrLog) ? sh.ndrLog : [] };
    }).filter(function (r) { return !!r.order; });
    rows.sort(function (a, b) {
      return (b.ageDays || 0) - (a.ageDays || 0) ||
        String(a.shipment.id).localeCompare(String(b.shipment.id));
    });
    return rows;
  }
  var NDR_CONTACT_OUTCOMES = ['customer-agreed-reattempt', 'address-corrected',
    'alternate-number', 'redelivery-date', 'unreachable', 'refused'];
  function logNdrContact(state, shipmentId, input) {
    input = input || {};
    var sh = findById(state.shipments || [], shipmentId);
    if (!sh) return fail('Shipment not found: ' + str(shipmentId));
    if (sh.status !== 'ndr') return fail('Only an NDR shipment can be worked in the NDR queue.');
    var order = findById(state.orders || [], sh.orderId);
    if (!order) return fail('Order not found for shipment ' + sh.id + '.');
    var channel = capText(input.channel, 20).toLowerCase();
    if (['call', 'whatsapp', 'in-person'].indexOf(channel) === -1) {
      return fail('Contact channel must be call, whatsapp or in-person.');
    }
    var outcome = capText(input.outcome, 40).toLowerCase();
    if (NDR_CONTACT_OUTCOMES.indexOf(outcome) === -1) {
      return fail('NDR outcome must be one of: ' + NDR_CONTACT_OUTCOMES.join(', ') + '.');
    }
    var entry = { at: state.today, atIso: nowIsoOf(state, input), channel: channel,
      outcome: outcome, by: state.currentActor || 'Admin',
      note: capText(input.note, 300) || null };
    // Validate outcome payload AND reattempt eligibility before any
    // mutation: a failed reattempt must not leave a corrected address /
    // alternate number / log entry behind with no audit trail.
    var fix = null, alt = null, redeliveryDate = null;
    if (outcome === 'address-corrected') {
      var f = input.addressFix || {};
      fix = { address: capText(f.address, 300), city: capText(f.city, 80),
        pin: capText(f.pin, 6) };
      if (fix.address.length < 10 || !fix.city || !/^\d{6}$/.test(fix.pin)) {
        return fail('Corrected address needs a full address, city and 6-digit PIN.');
      }
    }
    if (outcome === 'alternate-number') {
      alt = phoneDigits(input.alternatePhone);
      if (alt.length !== 10) return fail('Alternate number must be a 10-digit mobile.');
    }
    if (outcome === 'redelivery-date') {
      if (dayNum(input.redeliveryDate) === null) {
        return fail('Choose the customer redelivery date (YYYY-MM-DD).');
      }
      redeliveryDate = str(input.redeliveryDate).slice(0, 10);
    }
    if (input.reattempt && (sh.ndrAttempts || 0) >= 3) {
      return fail('NDR attempt limit reached for ' + sh.id + ' — initiate RTO instead of another reattempt.');
    }
    if (fix) {
      entry.addressCorrected = true;
      order.deliveryAddress = fix.address;
      order.deliveryCity = fix.city;
      order.deliveryPin = fix.pin;
    }
    if (alt) {
      entry.alternatePhone = '+91-' + alt;
      sh.alternatePhone = entry.alternatePhone;
    }
    if (redeliveryDate) {
      entry.redeliveryDate = redeliveryDate;
      sh.redeliveryDate = redeliveryDate;
    }
    if (!Array.isArray(sh.ndrLog)) sh.ndrLog = [];
    sh.ndrLog.push(entry);
    audit(state, 'ndr_contact_' + outcome.replace(/-/g, '_'), sh.id,
      'Order ' + order.id + ' NDR (' + (sh.ndrReason || 'no reason') + '): ' +
      outcome + ' via ' + channel);
    var reattempt = null;
    if (input.reattempt) {
      reattempt = transitionShipment(state, sh.id, 'reattempt', input);
      if (!reattempt.ok) return reattempt; // unreachable: pre-validated above
    }
    return { ok: true, shipment: sh, order: order, entry: entry, reattempt: reattempt };
  }

  /* Day-close / handover. Checklist is computed from records at close
     time and stored with the close; cash variance needs a reason. */
  function dayCloseSummary(state, date) {
    var day = date && dayNum(date) !== null ? str(date).slice(0, 10) : state.today;
    var codPayments = (state.payments || []).filter(function (p) {
      return p.method === 'COD' && p.status === 'collected' &&
        str(p.at).slice(0, 10) === day;
    });
    var lastExport = null;
    (state.backupLog || []).forEach(function (b) {
      if (b.kind === 'export' && (!lastExport || str(b.at) > str(lastExport))) lastExport = b.at;
    });
    return { date: day,
      codCollectedToday: codPayments.reduce(function (n, p) { return n + p.amount; }, 0),
      codCollectedCount: codPayments.length,
      packedNotDispatched: (state.orders || []).filter(function (o) {
        return o.status === 'packed'; }).map(function (o) { return o.id; }),
      unconfirmedCod: codDeskQueue(state).map(function (r) { return r.order.id; }),
      ndrPending: ndrQueue(state).map(function (r) { return r.shipment.id; }),
      returnsUninspected: (state.returns || []).filter(function (r) {
        return r.status === 'pending_inspection'; }).map(function (r) { return r.id; }),
      openTasksDue: (state.tasks || []).filter(function (t) {
        return !t.done && str(t.due).slice(0, 10) <= day; }).length,
      ordersCreatedToday: (state.orders || []).filter(function (o) {
        return str(o.createdAt).slice(0, 10) === day; }).length,
      lastExportAt: lastExport,
      alreadyClosed: (state.dayCloses || []).some(function (d) { return d.date === day; }) };
  }
  function closeDay(state, input) {
    input = input || {};
    if (input.date != null && dayNum(input.date) === null) {
      return fail('Day-close date must be a valid date (YYYY-MM-DD).');
    }
    if (input.date != null && daysBetween(state.today, str(input.date).slice(0, 10)) > 0) {
      return fail('A future day cannot be closed (' + str(input.date).slice(0, 10) +
        ' is after ' + state.today + ').');
    }
    var summary = dayCloseSummary(state, input.date);
    if (summary.alreadyClosed) {
      return fail('Day ' + summary.date + ' is already closed. The handover record is kept as closed.');
    }
    if (!Number.isInteger(input.countedCash) || input.countedCash < 0) {
      return fail('Counted COD cash must be a whole number of rupees (0 or more).');
    }
    var variance = input.countedCash - summary.codCollectedToday;
    var varianceReason = capText(input.varianceReason, 300);
    if (variance !== 0 && !varianceReason) {
      return fail('Cash variance is Rs ' + variance +
        ' (counted Rs ' + input.countedCash + ' vs system Rs ' +
        summary.codCollectedToday + ') — a variance reason is required.');
    }
    var note = capText(input.handoverNote, 1000);
    if (!note) return fail('A handover note for the next shift is required.');
    if (!Array.isArray(state.dayCloses)) state.dayCloses = [];
    var record = { id: 'DAY-' + summary.date, date: summary.date,
      closedBy: state.currentActor || 'Admin', closedAt: state.today,
      closedAtIso: nowIsoOf(state, input),
      expectedCodCash: summary.codCollectedToday,
      codCollectedCount: summary.codCollectedCount,
      countedCash: input.countedCash, variance: variance,
      varianceReason: varianceReason || null, handoverNote: note,
      carryOver: { packedNotDispatched: summary.packedNotDispatched,
        unconfirmedCod: summary.unconfirmedCod, ndrPending: summary.ndrPending,
        returnsUninspected: summary.returnsUninspected,
        openTasksDue: summary.openTasksDue },
      lastExportAt: summary.lastExportAt };
    if (input.demo) record.demo = true;
    state.dayCloses.push(record);
    audit(state, 'day_closed', record.id,
      'Day closed: COD cash counted Rs ' + record.countedCash +
      ' vs system Rs ' + record.expectedCodCash + ' (variance Rs ' + variance + '); ' +
      'carry-over packed ' + summary.packedNotDispatched.length +
      ', unconfirmed COD ' + summary.unconfirmedCod.length +
      ', NDR ' + summary.ndrPending.length);
    return { ok: true, dayClose: record, summary: summary };
  }
  function latestHandover(state) {
    var list = (state.dayCloses || []).slice().sort(function (a, b) {
      return String(b.date).localeCompare(String(a.date));
    });
    return list[0] || null;
  }

  /* Returns QC + exchange hold. QC is evidence, not a new money path:
     credit still flows through inspectReturn's caps. The hold reserves
     the exchange size in the ledger (ref = return id) so it cannot sell
     out while the return travels; convert/release/expiry settle it. */
  function validateQc(qc) {
    if (!qc || typeof qc !== 'object') return null;
    var out = { tagsPresent: !!qc.tagsPresent, worn: !!qc.worn,
      damaged: !!qc.damaged, smell: !!qc.smell,
      photoNoteTaken: !!qc.photoNoteTaken,
      note: capText(qc.note, 300) || null };
    return out;
  }
  function recordReturnQc(state, returnId, input) {
    input = input || {};
    var ret = findById(state.returns || [], returnId);
    if (!ret) return fail('Return not found: ' + str(returnId));
    if (ret.status !== 'pending_inspection') {
      return fail('QC can only be recorded while inspection is pending (' + ret.status + ').');
    }
    var reasonCode = input.reasonCode == null ? ret.reasonCode
      : capText(input.reasonCode, 30).toLowerCase();
    if (reasonCode != null && RETURN_REASON_CODES.indexOf(reasonCode) === -1) {
      return fail('Return reason must be one of: ' + RETURN_REASON_CODES.join(', ') + '.');
    }
    var qc = validateQc(input.qc || input);
    if (!qc) return fail('QC details are invalid.');
    qc.checkedBy = state.currentActor || 'Admin';
    qc.checkedAt = state.today;
    qc.checkedAtIso = nowIsoOf(state, input);
    ret.qc = qc;
    if (reasonCode) ret.reasonCode = reasonCode;
    audit(state, 'return_qc_recorded', ret.id,
      'QC: tags ' + (qc.tagsPresent ? 'present' : 'missing') +
      ', worn ' + (qc.worn ? 'yes' : 'no') + ', damaged ' + (qc.damaged ? 'yes' : 'no') +
      (ret.reasonCode ? ', reason ' + ret.reasonCode : ''));
    return { ok: true, 'return': ret, returnRecord: ret, qc: qc };
  }
  function holdExchangeSize(state, returnId, input) {
    input = input || {};
    var ret = findById(state.returns || [], returnId);
    if (!ret) return fail('Return not found: ' + str(returnId));
    if (ret.status !== 'pending_inspection' && ret.status !== 'approved') {
      return fail('Exchange size can only be held for a pending/approved return (' + ret.status + ').');
    }
    if (ret.exchangeHold && ret.exchangeHold.status === 'held') {
      return fail('Exchange size already held for ' + ret.id + ' (' +
        ret.exchangeHold.name + ' size ' + ret.exchangeHold.size + ').');
    }
    var product = findProduct(state, input.productId ||
      (ret.items[0] && ret.items[0].productId));
    if (!product) return fail('Exchange product not found.');
    var size = findSize(product, input.size);
    if (!size) return fail('Exchange size not found for ' + product.name + ': ' + str(input.size));
    var qty = input.qty == null ? 1 : input.qty;
    if (!isPosInt(qty) || qty > MAX_QTY_PER_LINE) {
      return fail('Exchange quantity must be a positive whole number.');
    }
    var avail = balances(state, product.id, size.size).available;
    if (qty > avail) {
      return fail('Only ' + avail + ' unit(s) available to hold for ' +
        product.name + ' size ' + size.size + '.');
    }
    var expiresAt = input.expiresAt && dayNum(input.expiresAt) !== null
      ? str(input.expiresAt).slice(0, 10)
      : addDays(state.today, (state.settings && state.settings.exchangeDays != null)
          ? state.settings.exchangeDays : 7);
    if (daysBetween(state.today, expiresAt) < 0) {
      return fail('Exchange hold expiry cannot be in the past.');
    }
    ret.exchangeHold = { productId: product.id, name: product.name,
      size: size.size, qty: qty, status: 'held', heldAt: state.today,
      heldAtIso: nowIsoOf(state, input), expiresAt: expiresAt,
      exchangeOrderId: null };
    addLedger(state, 'reservation', product.id, size.size, qty, ret.id,
      'Exchange size held for return ' + ret.id);
    audit(state, 'exchange_hold_created', ret.id,
      'Held ' + product.name + ' size ' + size.size + ' x' + qty +
      ' until ' + expiresAt);
    return { ok: true, 'return': ret, returnRecord: ret, exchangeHold: ret.exchangeHold };
  }
  function settleExchangeHold(state, ret, status, reason) {
    var hold = ret.exchangeHold;
    if (!hold || hold.status !== 'held') return false;
    addLedger(state, 'release', hold.productId, hold.size, hold.qty, ret.id,
      'Exchange hold ' + status + (reason ? ': ' + reason : ''));
    hold.status = status;
    hold.settledAt = state.today;
    audit(state, 'exchange_hold_' + status, ret.id,
      'Exchange hold ' + status + ' (' + hold.name + ' size ' + hold.size + ')' +
      (reason ? ' — ' + reason : ''));
    return true;
  }
  function releaseExchangeHold(state, returnId, reason) {
    var ret = findById(state.returns || [], returnId);
    if (!ret) return fail('Return not found: ' + str(returnId));
    if (!ret.exchangeHold || ret.exchangeHold.status !== 'held') {
      return fail('No active exchange hold on ' + ret.id + '.');
    }
    settleExchangeHold(state, ret, 'released', capText(reason, 200) || 'released by staff');
    return { ok: true, 'return': ret, returnRecord: ret, exchangeHold: ret.exchangeHold };
  }
  function expireExchangeHolds(state) {
    var expired = [];
    (state.returns || []).forEach(function (ret) {
      var hold = ret.exchangeHold;
      if (hold && hold.status === 'held' && hold.expiresAt &&
          daysBetween(hold.expiresAt, state.today) > 0) {
        settleExchangeHold(state, ret, 'expired', 'hold expiry ' + hold.expiresAt + ' passed');
        expired.push(ret.id);
      }
    });
    return { ok: true, expired: expired };
  }
  /* Convert an approved return's held size into the exchange order. The
     hold reservation becomes the order reservation (no double reserve);
     the order is COD for any balance due so store credit from the return
     can be redeemed against it through the existing guarded path. */
  function convertExchangeHold(state, returnId, opts) {
    opts = opts || {};
    var ret = findById(state.returns || [], returnId);
    if (!ret) return fail('Return not found: ' + str(returnId));
    if (ret.status !== 'approved') {
      return fail('Exchange order needs an approved return (current: ' + ret.status + ').');
    }
    var hold = ret.exchangeHold;
    if (!hold || hold.status !== 'held') return fail('No active exchange hold on ' + ret.id + '.');
    if (hold.expiresAt && daysBetween(hold.expiresAt, state.today) > 0) {
      return fail('Exchange hold expired on ' + hold.expiresAt + ' — release it and hold again if stock allows.');
    }
    var product = findProduct(state, hold.productId);
    var size = product && findSize(product, hold.size);
    if (!product || !size) return fail('Exchange product/size no longer exists.');
    var item = { productId: product.id, name: product.name, size: size.size,
      qty: hold.qty, unitPrice: money(size.price == null ? product.price : size.price) };
    var order = { id: 'VN-' + (++state.seq.order), customerId: ret.customerId,
      items: [item], total: itemsTotal([item]), paymentMethod: 'COD',
      paymentStatus: 'pending_cod', creditApplied: 0, channel: 'Exchange',
      status: 'confirmed', createdAt: state.today, deliveredAt: null,
      codVerified: false,
      confirmation: { status: 'pending', attempts: [] },
      timeline: [{ at: state.today,
        event: 'Exchange order created from return ' + ret.id + ' (held size)' }],
      stockReserved: true, exchangeReturnId: ret.id };
    stampCreated(state, order, opts);
    applyAssignment(state, order, { name: null, id: null }, opts);
    if (ret.demo) order.demo = true;
    state.orders.push(order);
    hold.status = 'converted';
    hold.exchangeOrderId = order.id;
    hold.settledAt = state.today;
    audit(state, 'exchange_order_created', order.id,
      'Exchange for return ' + ret.id + ': ' + item.name + ' size ' + item.size +
      ', Rs ' + order.total + ' (redeem return store credit against it)');
    return { ok: true, order: order, 'return': ret, returnRecord: ret };
  }

  /* ---------------- integration contracts (NOT connected) ----------------
     Founder connects providers later. This layer defines and tests the
     contract logic WITHOUT connecting anything: no provider account, no
     credential, no outbound call, no state mutation. Every status stays
     'not_connected' (Turnstile: 'connect_ready', enforced by the Worker
     only when the owner sets its secret). The Worker webhook route
     answers 503 integration_not_connected until a provider is connected
     through a separate, approved change that wires these decisions to
     the existing core transitions.
     Contract for every webhook provider:
       - Signature: HMAC-SHA256 hex over the RAW request body, sent as
         'sha256=<hex>' or bare hex; verified timing-safe before parsing
         is trusted. A re-serialised body will not verify.
       - Idempotency: provider event id is the dedupe key; a replayed
         event id is ignored, and an event whose effect already happened
         (e.g. payment.captured for a paid order) is stale-ignored.
       - Ordering: events may arrive duplicate or out of order; the
         decision function below is monotonic — it never moves an order
         backwards (failed-after-paid, delivered-before-dispatched and
         read-before-sent regressions are ignored/rejected).
       - Retry: sender retries with capped exponential backoff
         (integrationRetryDelayMs); after the cap the event belongs in a
         dead-letter queue for owner review, never in a silent drop.
       - Amounts are integer rupees and must match the order due before
         any future apply step; mismatch is a reject, not an adjustment. */
  var INTEGRATION_CONTRACTS = {
    payment: { status: 'not_connected', kind: 'webhook',
      signature: 'hmac-sha256-hex-raw-body',
      eventTypes: ['payment.captured', 'payment.failed', 'refund.processed'],
      idempotencyKey: 'provider event id', maxRetryAttempts: 8 },
    whatsapp: { status: 'not_connected', kind: 'webhook',
      signature: 'hmac-sha256-hex-raw-body',
      eventTypes: ['message.sent', 'message.delivered', 'message.read', 'message.failed'],
      idempotencyKey: 'provider event id', maxRetryAttempts: 8 },
    courier: { status: 'not_connected', kind: 'webhook',
      signature: 'hmac-sha256-hex-raw-body',
      eventTypes: ['shipment.dispatched', 'shipment.out_for_delivery',
        'shipment.delivered', 'shipment.ndr', 'shipment.rto_initiated',
        'shipment.rto_received'],
      idempotencyKey: 'provider event id', maxRetryAttempts: 8 },
    turnstile: { status: 'connect_ready', kind: 'siteverify',
      signature: 'server-side siteverify (Worker only)',
      eventTypes: [], idempotencyKey: 'single-use token', maxRetryAttempts: 0 }
  };
  function integrationContract(name) {
    var c = INTEGRATION_CONTRACTS[str(name).toLowerCase()];
    return c ? JSON.parse(JSON.stringify(c)) : null;
  }
  function utf8Bytes(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
    var encoded = unescape(encodeURIComponent(text));
    var out = new Uint8Array(encoded.length);
    for (var i = 0; i < encoded.length; i++) out[i] = encoded.charCodeAt(i);
    return out;
  }
  // Pure-JS SHA-256 (sync, dependency-free) so signature verification
  // behaves identically in browser, Worker and Node tests.
  function sha256Bytes(input) {
    var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var bytes = Array.prototype.slice.call(input);
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    // 64-bit big-endian bit length (messages here are far below 2^32 bits)
    bytes.push(0, 0, 0, 0,
      (bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    var w = new Array(64);
    for (var block = 0; block < bytes.length; block += 64) {
      var t;
      for (t = 0; t < 16; t++) {
        w[t] = (bytes[block + t * 4] << 24) | (bytes[block + t * 4 + 1] << 16) |
          (bytes[block + t * 4 + 2] << 8) | bytes[block + t * 4 + 3];
      }
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H = [(H[0] + a) | 0, (H[1] + b) | 0, (H[2] + c) | 0, (H[3] + d) | 0,
        (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0];
    }
    var out = [];
    H.forEach(function (word) {
      out.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);
    });
    return out;
  }
  function bytesToHex(bytes) {
    return bytes.map(function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
  }
  function integrationSha256Hex(text) {
    return bytesToHex(sha256Bytes(utf8Bytes(str(text))));
  }
  function hmacSha256Hex(secret, rawBody) {
    var key = Array.prototype.slice.call(utf8Bytes(str(secret)));
    if (key.length > 64) key = sha256Bytes(key);
    while (key.length < 64) key.push(0);
    var ipad = key.map(function (x) { return x ^ 0x36; });
    var opad = key.map(function (x) { return x ^ 0x5c; });
    var inner = sha256Bytes(ipad.concat(Array.prototype.slice.call(utf8Bytes(str(rawBody)))));
    return bytesToHex(sha256Bytes(opad.concat(inner)));
  }
  function verifyWebhookSignature(secret, rawBody, signature) {
    if (!secret || typeof rawBody !== 'string' || !signature) return false;
    var given = str(signature).trim().toLowerCase();
    if (given.indexOf('sha256=') === 0) given = given.slice(7);
    if (!/^[0-9a-f]{64}$/.test(given)) return false;
    var expected = hmacSha256Hex(secret, rawBody);
    var diff = 0;
    for (var i = 0; i < 64; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
  }
  function normalizeIntegrationEvent(provider, payload) {
    var name = str(provider).toLowerCase();
    var contract = INTEGRATION_CONTRACTS[name];
    if (!contract) return fail('Unknown integration provider: ' + str(provider));
    if (contract.kind !== 'webhook') {
      return fail(name + ' has no webhook contract (status: ' + contract.status + ').');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return fail('Webhook payload must be a JSON object.');
    }
    var eventId = capText(payload.eventId || payload.id, 120);
    if (!eventId) return fail('Webhook event id is required for idempotency.');
    var type = capText(payload.type || payload.event, 60).toLowerCase();
    if (contract.eventTypes.indexOf(type) === -1) {
      return fail('Unsupported ' + name + ' event type: ' + (type || '(missing)'));
    }
    var orderRef = capText(payload.orderId || payload.orderRef, 60) || null;
    if ((name === 'payment' || name === 'courier') && !orderRef) {
      return fail(name + ' event must carry the order reference.');
    }
    var amount = null;
    if (payload.amount != null) {
      if (!Number.isInteger(payload.amount) || payload.amount < 0) {
        return fail('Webhook amount must be a non-negative whole number of rupees.');
      }
      amount = payload.amount;
    }
    if (type === 'payment.captured' && amount == null) {
      return fail('payment.captured must carry the captured amount.');
    }
    var occurredAt = payload.occurredAt == null ? null
      : validIsoTimestamp(payload.occurredAt);
    if (payload.occurredAt != null && !occurredAt) {
      return fail('Webhook occurredAt must be an ISO timestamp.');
    }
    return { ok: true, event: { provider: name, eventId: eventId, type: type,
      orderRef: orderRef, amount: amount, occurredAt: occurredAt,
      messageRef: capText(payload.messageId || payload.messageRef, 120) || null,
      status: contract.status } };
  }
  /* Pure decision, no mutation. context: {seenEventIds, order,
     refundStatus, messageStatus}. 'apply' means a future connected
     handler may run the named core transition; while the provider is
     not_connected the Worker route refuses before this is ever applied. */
  function decideIntegrationEvent(event, context) {
    context = context || {};
    function decide(action, reason, applyAs) {
      return { action: action, reason: reason, applyAs: applyAs || null,
        provider: event && event.provider, eventId: event && event.eventId,
        connected: false, status: 'not_connected' };
    }
    if (!event || !event.provider || !event.eventId || !event.type) {
      return decide('reject', 'Malformed integration event.');
    }
    if ((context.seenEventIds || []).indexOf(event.eventId) !== -1) {
      return decide('ignore-duplicate', 'Event id already processed.');
    }
    var order = context.order || null;
    if (event.provider === 'payment') {
      if (!order) return decide('reject', 'Order not found for payment event.');
      var due = Math.max(0, (order.total || 0) - (order.creditApplied || 0));
      if (event.type === 'payment.captured') {
        if (order.paymentStatus === 'paid') {
          return decide('ignore-stale', 'Order already paid; capture effect already applied.');
        }
        if (order.status === 'cancelled' || order.paymentStatus === 'refund_pending') {
          return decide('ignore-stale', 'Order cancelled; late capture needs manual refund review.');
        }
        if (order.paymentMethod !== 'Prepaid' ||
            ['pending', 'failed'].indexOf(order.paymentStatus) === -1) {
          return decide('reject', 'Capture does not match order payment state.');
        }
        if (event.amount !== due) {
          return decide('reject', 'Captured amount Rs ' + event.amount +
            ' does not match amount due Rs ' + due + '.');
        }
        return decide('apply', 'Capture matches unpaid prepaid order.', 'capture_prepaid');
      }
      if (event.type === 'payment.failed') {
        if (order.paymentStatus === 'paid') {
          return decide('ignore-stale', 'Failure arrived after capture; paid state wins.');
        }
        if (order.paymentStatus === 'failed') {
          return decide('ignore-duplicate', 'Order already marked payment failed.');
        }
        if (order.paymentStatus !== 'pending') {
          return decide('reject', 'Failure does not match order payment state.');
        }
        return decide('apply', 'Mark prepaid attempt failed.', 'mark_payment_failed');
      }
      if (event.type === 'refund.processed') {
        if (context.refundStatus === 'refunded') {
          return decide('ignore-duplicate', 'Refund already recorded.');
        }
        if (order.paymentStatus !== 'refund_pending') {
          return decide('ignore-stale', 'No refund is pending for this order.');
        }
        return decide('apply', 'Record refund payout.', 'record_refund');
      }
    }
    if (event.provider === 'courier') {
      if (!order) return decide('reject', 'Order not found for courier event.');
      var courierApply = { 'shipment.dispatched': 'ship',
        'shipment.out_for_delivery': 'out_for_delivery',
        'shipment.delivered': 'deliver', 'shipment.ndr': 'mark_ndr',
        'shipment.rto_initiated': 'initiate_rto',
        'shipment.rto_received': 'receive_rto' };
      if (order.status === 'delivered' && event.type !== 'shipment.delivered') {
        return decide('ignore-stale', 'Order already delivered; later courier event is stale.');
      }
      if (event.type === 'shipment.delivered' && order.status === 'delivered') {
        return decide('ignore-duplicate', 'Delivery already recorded.');
      }
      if (event.type === 'shipment.dispatched' && order.status !== 'packed') {
        return decide(order.status === 'shipped' ? 'ignore-duplicate' : 'reject',
          'Dispatch requires a packed order (current: ' + order.status + ').');
      }
      if (event.type !== 'shipment.dispatched' && order.status !== 'shipped') {
        return decide('reject', 'Courier event ' + event.type +
          ' requires a shipped order (current: ' + order.status + '); out-of-order events are not applied.');
      }
      return decide('apply', 'Courier event matches order state.', courierApply[event.type]);
    }
    if (event.provider === 'whatsapp') {
      var rank = { 'message.sent': 1, 'message.delivered': 2, 'message.read': 3 };
      var current = context.messageStatus || null;
      if (current === 'failed' && event.type !== 'message.failed') {
        return decide('ignore-stale', 'Message already failed; later status is stale.');
      }
      if (event.type === 'message.failed') {
        if (current === 'read' || current === 'delivered') {
          return decide('ignore-stale', 'Failure arrived after delivery; delivered state wins.');
        }
        if (current === 'failed') return decide('ignore-duplicate', 'Message already marked failed.');
        return decide('apply', 'Mark message failed.', 'mark_message_failed');
      }
      var currentRank = { sent: 1, delivered: 2, read: 3 }[current] || 0;
      if (rank[event.type] <= currentRank) {
        return decide(rank[event.type] === currentRank ? 'ignore-duplicate' : 'ignore-stale',
          'Message status already at or past ' + event.type + '.');
      }
      return decide('apply', 'Advance message status.', 'advance_message_status');
    }
    return decide('reject', 'Unknown integration provider.');
  }
  function integrationRetryDelayMs(attempt, eventId) {
    if (!Number.isInteger(attempt) || attempt < 1) return null;
    if (attempt > 8) return null; // dead-letter for owner review
    var base = Math.min(3600000, 30000 * Math.pow(2, attempt - 1));
    var jitterSeed = integrationSha256Hex(str(eventId || '') + ':' + attempt);
    var jitter = parseInt(jitterSeed.slice(0, 2), 16) * 4; // 0-1020ms, deterministic
    return base + jitter;
  }

  /* ---------------- exports ---------------- */

  var AdminCore = {
    seedState: seedState,
    balances: balances, ledgerBalances: ledgerBalances,
    productStock: productStock,
    createOrder: createOrder,
    transitionOrder: transitionOrder,
    createReturn: createReturn, orderActionAvailability: orderActionAvailability,
    inspectReturn: inspectReturn,
    adjustStock: adjustStock,
    editPrice: editPrice,
    toggleVisibility: toggleVisibility,
    addExpense: addExpense,
    addTask: addTask,
    toggleTask: toggleTask,
    assignWork: assignWork, myQueue: myQueue, slaStatus: slaStatus,
    codRisk: codRisk, confirmationOf: confirmationOf, logCodAttempt: logCodAttempt,
    codDeskQueue: codDeskQueue, codConfirmationMetrics: codConfirmationMetrics,
    bulkOrderAction: bulkOrderAction, bulkAssignWork: bulkAssignWork,
    pickList: pickList, packingSlips: packingSlips,
    ndrQueue: ndrQueue, logNdrContact: logNdrContact, NDR_PLAYBOOKS: NDR_PLAYBOOKS,
    dayCloseSummary: dayCloseSummary, closeDay: closeDay, latestHandover: latestHandover,
    recordReturnQc: recordReturnQc, holdExchangeSize: holdExchangeSize,
    releaseExchangeHold: releaseExchangeHold, expireExchangeHolds: expireExchangeHolds,
    convertExchangeHold: convertExchangeHold,
    COD_ATTEMPT_OUTCOMES: COD_ATTEMPT_OUTCOMES, RETURN_REASON_CODES: RETURN_REASON_CODES,
    replyChat: replyChat,
    takeoverChat: takeoverChat,
    releaseTakeover: releaseTakeover,
    markChatRead: markChatRead,
    updateSettings: updateSettings,
    redeemCredit: redeemCredit,
    creditBalanceOf: creditBalanceOf,
    customerCreditBalance: customerCreditBalance,
    customerSummary: customerSummary,
    paymentExceptionOrders: paymentExceptionOrders,
    actionCounts: actionCounts,
    financeSummary: financeSummary,
    searchAll: searchAll,
    salesSeries: salesSeries,
    collectionSeries: collectionSeries,
    orderStatusCounts: orderStatusCounts,
    channelCounts: channelCounts,
    stockHealth: stockHealth,
    stockAnomalies: stockAnomalies,
    validateState: validateState,
    MIN_CELL: MIN_CELL,
    SEGMENT_DEFS: SEGMENT_DEFS,
    consentOf: consentOf, recordConsent: recordConsent, optOutCustomer: optOutCustomer,
    funnelSummary: funnelSummary, intelligenceSummary: intelligenceSummary,
    topViewedProducts: topViewedProducts, categoryViews: categoryViews,
    searchTerms: searchTerms, sourceSummary: sourceSummary, deviceSummary: deviceSummary,
    topJourneys: topJourneys, dailySessions: dailySessions,
    addLead: addLead, transitionLead: transitionLead, leadDuplicates: leadDuplicates,
    leadPipelineCounts: leadPipelineCounts, leadSourceSummary: leadSourceSummary,
    staleLeads: staleLeads, leadFollowUpsDue: leadFollowUpsDue, leadScore: leadScore,
    addPost: addPost, transitionPost: transitionPost, postPerformance: postPerformance,
    postAttribution: postAttribution, contentCalendar: contentCalendar,
    customerSegments: customerSegments, segmentSummary: segmentSummary,
    consentSummary: consentSummary, campaignAudience: campaignAudience,
    customerTimeline: customerTimeline, customer360: customer360,
    addCustomerNote: addCustomerNote,
    toggleAutomation: toggleAutomation, setMessagingPaused: setMessagingPaused,
    automationEffectiveStatus: automationEffectiveStatus,
    evaluateAutomation: evaluateAutomation, runAutomation: runAutomation,
    automationSummary: automationSummary,
    reviewSummary: reviewSummary, moderateReview: moderateReview, addFeedback: addFeedback,
    createCampaign: createCampaign, transitionCampaign: transitionCampaign,
    addIssue: addIssue, transitionIssue: transitionIssue, issueSummary: issueSummary,
    waitlistSummary: waitlistSummary,
    MODULE_DEFS: MODULE_DEFS, ROLE_DEFS: ROLE_DEFS, EXPORT_KINDS: EXPORT_KINDS,
    rolePermissions: rolePermissions, modulesForRole: modulesForRole,
    permissionMatrix: permissionMatrix, staffSummary: staffSummary,
    inviteStaff: inviteStaff, changeStaffRole: changeStaffRole,
    setStaffStatus: setStaffStatus, setActor: setActor,
    shipmentQueue: shipmentQueue, transitionShipment: transitionShipment,
    codRemittancePending: codRemittancePending, codPendingRows: codPendingRows, fulfilmentSummary: fulfilmentSummary,
    transitionSitePage: transitionSitePage, transitionSiteBanner: transitionSiteBanner,
    contentSummary: contentSummary,
    addVendor: addVendor, createPurchaseOrder: createPurchaseOrder,
    transitionPurchaseOrder: transitionPurchaseOrder, receivePurchase: receivePurchase,
    recordPurchasePayment: recordPurchasePayment, purchaseSummary: purchaseSummary,
    purchaseOrderTotal: purchaseOrderTotal, incomingBySize: incomingBySize,
    vendorPayables: vendorPayables, productCost: productCost, marginGuard: marginGuard,
    reorderSuggestions: reorderSuggestions,
    auditArea: auditArea, auditQuery: auditQuery, auditSummary: auditSummary,
    exportCsv: exportCsv, exportJson: exportJson, recordExport: recordExport,
    validateImport: validateImport, recordRestore: recordRestore,
    backupSummary: backupSummary, cashPaidForOrder: cashPaidForOrder, returnCreditCap: returnCreditCap, copilotAnswer: copilotAnswer, COPILOT_SUGGESTIONS: COPILOT_SUGGESTIONS, priorityList: priorityList, orderGuard: orderGuard,
    notificationCentre: notificationCentre, markNotificationsRead: markNotificationsRead,
    ownerExceptionDigest: ownerExceptionDigest,
    festivalStatus: festivalStatus, updateFestival: updateFestival,
    SAVED_VIEW_FILTERS: SAVED_VIEW_FILTERS, listSavedViews: listSavedViews,
    saveSavedView: saveSavedView, deleteSavedView: deleteSavedView,
    generateCopilotDrafts: generateCopilotDrafts, decideCopilotDraft: decideCopilotDraft,
    authorizeSettingsDiff: authorizeSettingsDiff, purgeDemo: purgeDemo, recordRefund: recordRefund, restoreCreditForOrder: restoreCreditForOrder,
    INTEGRATION_CONTRACTS: INTEGRATION_CONTRACTS, integrationContract: integrationContract,
    integrationSha256Hex: integrationSha256Hex, verifyWebhookSignature: verifyWebhookSignature,
    normalizeIntegrationEvent: normalizeIntegrationEvent, decideIntegrationEvent: decideIntegrationEvent,
    integrationRetryDelayMs: integrationRetryDelayMs
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AdminCore;
  }
  global.AdminCore = AdminCore;
})(typeof window !== 'undefined' ? window : globalThis);
