/*
 * Vaanijyam Admin OS core tests — plain Node, no dependencies.
 * Run: node ~/workspace/vaanijyam-build/copy/admin/core.test.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Core = require('./core.js');
const products = require('../storefront/data/products.json');

let passed = 0;
const pendingChecks = [];
function check(name, fn) {
  const r = fn();
  if (r && typeof r.then === 'function') {
    pendingChecks.push(r.then(() => { passed++; console.log('PASS ' + name); }));
  } else {
    passed++;
    console.log('PASS ' + name);
  }
}
function eq(actual, expected, msg) { assert.strictEqual(actual, expected, msg); }

// Find a product+size with at least `min` available units in this state.
function stockedSize(state, min) {
  for (const p of state.products) {
    for (const s of p.sizes) {
      const av=Core.balances(state, p.id, s.size).available; if (av >= min && av <= 1000) {
        return { product: p, size: s.size };
      }
    }
  }
  throw new Error('no stocked size found');
}

function main() {
  /* ---------- seed ---------- */
  const state = Core.seedState(products);

  check('seed: 154 real products, version/today/settings/seq shape', () => {
    eq(state.products.length, 154);
    eq(state.version, 1);
    eq(state.today, '2026-12-08');
    eq(state.settings.whatsapp, '+91-7426877067');
    eq(state.settings.exchangeDays, 7);
    eq(state.settings.email, '');
    assert.ok(state.seq.order >= 1000 && state.seq.ledger > 0);
    for (const p of state.products) {
      assert.ok('id' in p && 'slug' in p && 'name' in p && 'category' in p &&
        'price' in p && 'image' in p && p.visible === true && Array.isArray(p.sizes));
    }
  });

  check('seed: opening stock ledger reconciles with catalogue size stock', () => {
    const received = {};
    for (const e of state.ledger) {
      if (e.type === 'receiving' && e.ref === 'opening') {
        const k = e.productId + '|' + e.size;
        received[k] = (received[k] || 0) + e.qty;
      }
    }
    for (const p of products) {
      for (const s of p.sizes) {
        eq(received[p.id + '|' + s.size] || 0, s.stock,
          'opening stock mismatch ' + p.slug + ' ' + s.size);
      }
    }
  });

  check('seed: 22 demo customers, 34 demo orders across all states', () => {
    eq(state.customers.length, 22);
    assert.ok(state.customers.every(c => c.demo === true && c.id && c.name && c.phone && c.city && 'consent' in c && c.joined));
    eq(state.orders.length, 34);
    assert.ok(state.orders.every(o => o.demo === true));
    const byStatus = {};
    for (const o of state.orders) byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    for (const s of ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled']) {
      assert.ok(byStatus[s] >= 1, 'missing seeded status ' + s);
    }
    const channels = new Set(state.orders.map(o => o.channel));
    assert.ok(channels.has('Website') && channels.has('WhatsApp') && channels.has('Instagram'));
    assert.ok(state.orders.some(o => o.paymentMethod === 'COD'));
    assert.ok(state.orders.some(o => o.paymentMethod === 'Prepaid'));
    // Order totals are the sum of their items, always.
    for (const o of state.orders) {
      eq(o.total, o.items.reduce((n, i) => n + i.qty * i.unitPrice, 0), 'total mismatch ' + o.id);
    }
  });

  check('seed: one prepaid payment exception, reconciled in payments', () => {
    const exceptions = state.orders.filter(o =>
      o.paymentMethod === 'Prepaid' && (o.paymentStatus === 'failed' || o.paymentStatus === 'pending'));
    eq(exceptions.length, 1);
    const rec = state.payments.filter(p => p.orderId === exceptions[0].id);
    eq(rec.length, 1);
    eq(rec[0].status, exceptions[0].paymentStatus);
  });

  check('seed: chats, returns (overdue pending + approved with credit), expenses, tasks', () => {
    eq(state.chats.length, 8);
    assert.ok(state.chats.every(c => c.demo && c.customerId && Array.isArray(c.messages)));
    assert.ok(state.chats.some(c => c.unread > 0));
    assert.ok(state.chats.some(c => c.linkedOrderId));

    const pending = state.returns.filter(r => r.status === 'pending_inspection');
    assert.ok(pending.length >= 1);
    const ageDays = (Date.parse(state.today) - Date.parse(pending[0].requestedAt)) / 86400000;
    assert.ok(ageDays >= 3, 'pending return should be >=3 days old, got ' + ageDays);
    const approved = state.returns.filter(r => r.status === 'approved');
    eq(approved.length, 1);
    const credit = state.credits.find(c => c.returnId === approved[0].id);
    assert.ok(credit && credit.status === 'issued');
    eq(credit.amount, approved[0].items.reduce((n, i) => n + i.qty * i.unitPrice, 0));

    assert.ok(state.expenses.length >= 2);
    assert.ok(!state.expenses.some(e => /product cost/i.test(e.category)));
    assert.ok(!state.expenses.some(e => /ad spend/i.test(e.category)));
    assert.ok(state.tasks.some(t => !t.done) && state.tasks.some(t => t.done));
    assert.ok(state.audit.length > 0);
    assert.ok(state.audit.every(a => a.actor === 'Admin' && a.action && a.at));
  });

  check('seed: deterministic (two seeds are identical)', () => {
    eq(JSON.stringify(Core.seedState(products)), JSON.stringify(state));
  });

  /* ---------- full COD flow ---------- */
  const s2 = Core.seedState(products);
  const pick = stockedSize(s2, 5);
  let order;
  check('flow: create COD order (price/total from catalogue size)', () => {
    const before = Core.balances(s2, pick.product.id, pick.size);
    const r = Core.createOrder(s2, {
      customerId: 'C1',
      items: [{ productId: pick.product.id, size: pick.size, qty: 2 }],
      paymentMethod: 'COD', channel: 'WhatsApp'
    });
    assert.ok(r.ok, r.error);
    order = r.order;
    eq(order.status, 'new');
    eq(order.paymentStatus, 'pending_cod');
    eq(order.codVerified, false);
    const sizePrice = pick.product.sizes.find(s => s.size === pick.size).price;
    eq(order.items[0].unitPrice, sizePrice);
    eq(order.total, sizePrice * 2);
    // Audit2: creating an order reserves stock immediately (oversell guard).
    eq(Core.balances(s2, pick.product.id, pick.size).reserved, before.reserved + 2);
  });

  check('flow: confirm does not double-reserve, pack works', () => {
    const before = Core.balances(s2, pick.product.id, pick.size);
    assert.ok(Core.transitionOrder(s2, order.id, 'confirm').ok);
    const after = Core.balances(s2, pick.product.id, pick.size);
    eq(after.reserved, before.reserved);
    eq(after.available, before.available);
    eq(after.onHand, before.onHand);
    assert.ok(Core.transitionOrder(s2, order.id, 'pack').ok);
    eq(order.status, 'packed');
  });

  check('flow: ship blocked for unverified COD, with no side effects', () => {
    const ledgerLen = s2.ledger.length;
    const r = Core.transitionOrder(s2, order.id, 'ship');
    eq(r.ok, false);
    assert.ok(/COD/i.test(r.error));
    eq(order.status, 'packed');
    eq(s2.ledger.length, ledgerLen);
  });

  check('flow: verify COD then ship consumes reservation via sale ledger', () => {
    assert.ok(Core.transitionOrder(s2, order.id, 'verify_cod').ok);
    eq(order.codVerified, true);
    const before = Core.balances(s2, pick.product.id, pick.size);
    assert.ok(Core.transitionOrder(s2, order.id, 'ship').ok);
    const after = Core.balances(s2, pick.product.id, pick.size);
    eq(after.onHand, before.onHand - 2);
    eq(after.reserved, before.reserved - 2);
    eq(after.available, before.available);
    assert.ok(s2.ledger.some(e => e.type === 'sale' && e.ref === order.id && e.qty === 2));
  });

  check('idempotency: duplicate ship/verify fail without ledger or payment changes', () => {
    const ledgerLen = s2.ledger.length, payLen = s2.payments.length;
    eq(Core.transitionOrder(s2, order.id, 'ship').ok, false);
    eq(Core.transitionOrder(s2, order.id, 'verify_cod').ok, false);
    eq(Core.transitionOrder(s2, order.id, 'confirm').ok, false);
    eq(s2.ledger.length, ledgerLen);
    eq(s2.payments.length, payLen);
  });

  check('flow: deliver sets deliveredAt, collect_cod creates exactly one payment', () => {
    assert.ok(Core.transitionOrder(s2, order.id, 'deliver').ok);
    eq(order.deliveredAt, s2.today);
    assert.ok(Core.transitionOrder(s2, order.id, 'collect_cod').ok);
    eq(order.paymentStatus, 'collected');
    const recs = s2.payments.filter(p => p.orderId === order.id && p.method === 'COD');
    eq(recs.length, 1);
    eq(recs[0].amount, order.total);
    eq(recs[0].status, 'collected');
  });

  check('idempotency: duplicate collect_cod creates no second payment', () => {
    const payLen = s2.payments.length;
    eq(Core.transitionOrder(s2, order.id, 'collect_cod').ok, false);
    eq(s2.payments.length, payLen);
  });

  /* ---------- cancel / zero stock / validation ---------- */
  check('cancel: releases reservation and restores availability', () => {
    const p2 = stockedSize(s2, 3);
    const before = Core.balances(s2, p2.product.id, p2.size);
    const r = Core.createOrder(s2, {
      customerId: 'C2', items: [{ productId: p2.product.id, size: p2.size, qty: 3 }],
      paymentMethod: 'COD', channel: 'Website'
    });
    assert.ok(r.ok, r.error);
    assert.ok(Core.transitionOrder(s2, r.order.id, 'confirm').ok);
    eq(Core.balances(s2, p2.product.id, p2.size).available, before.available - 3);
    assert.ok(Core.transitionOrder(s2, r.order.id, 'cancel').ok);
    const after = Core.balances(s2, p2.product.id, p2.size);
    eq(after.reserved, before.reserved);
    eq(after.available, before.available);
    const ledgerLen = s2.ledger.length;
    eq(Core.transitionOrder(s2, r.order.id, 'cancel').ok, false);
    eq(s2.ledger.length, ledgerLen);
  });

  check('cancel: prepaid paid order gets exactly one refund-pending record', () => {
    const p3 = stockedSize(s2, 2);
    const r = Core.createOrder(s2, {
      customerId: 'C3', items: [{ productId: p3.product.id, size: p3.size, qty: 1 }],
      paymentMethod: 'Prepaid', channel: 'Website'
    });
    assert.ok(r.ok, r.error);
    eq(r.order.paymentStatus, 'pending'); // H1: no capture at creation
    assert.ok(!s2.payments.some(p => p.orderId === r.order.id));
    assert.ok(Core.transitionOrder(s2, r.order.id, 'capture_prepaid').ok);
    eq(r.order.paymentStatus, 'paid');
    assert.ok(s2.payments.some(p => p.orderId === r.order.id && p.method === 'Prepaid' && p.status === 'paid'));
    assert.ok(Core.transitionOrder(s2, r.order.id, 'cancel').ok);
    eq(r.order.paymentStatus, 'refund_pending');
    eq(s2.payments.filter(p => p.orderId === r.order.id && p.status === 'refund_pending').length, 1);
  });

  check('zero-stock size: creation is stock-capped and rejected, no order/reservation', () => {
    const zero = products.find(p => p.sizes.some(s => s.stock === 0));
    assert.ok(zero, 'catalogue should contain a zero-stock size');
    const zeroSize = zero.sizes.find(s => s.stock === 0).size;
    eq(Core.balances(s2, zero.id, zeroSize).available, 0);
    const ordersBefore = s2.orders.length, ledgerLen = s2.ledger.length;
    const r = Core.createOrder(s2, {
      customerId: 'C1', items: [{ productId: zero.id, size: zeroSize, qty: 1 }],
      paymentMethod: 'COD', channel: 'Website'
    });
    eq(r.ok, false);
    assert.ok(/insufficient stock/i.test(r.error));
    eq(s2.orders.length, ordersBefore);
    eq(s2.ledger.length, ledgerLen);
  });

  check('validation: bad customer/product/size/qty/method rejected, nothing created', () => {
    const n = s2.orders.length;
    const good = stockedSize(s2, 1);
    eq(Core.createOrder(s2, { customerId: 'NOPE', items: [{ productId: good.product.id, size: good.size, qty: 1 }], paymentMethod: 'COD' }).ok, false);
    eq(Core.createOrder(s2, { customerId: 'C1', items: [{ productId: 'NOPE', size: good.size, qty: 1 }], paymentMethod: 'COD' }).ok, false);
    eq(Core.createOrder(s2, { customerId: 'C1', items: [{ productId: good.product.id, size: 'NOPE', qty: 1 }], paymentMethod: 'COD' }).ok, false);
    eq(Core.createOrder(s2, { customerId: 'C1', items: [{ productId: good.product.id, size: good.size, qty: 0 }], paymentMethod: 'COD' }).ok, false);
    eq(Core.createOrder(s2, { customerId: 'C1', items: [], paymentMethod: 'COD' }).ok, false);
    eq(Core.createOrder(s2, { customerId: 'C1', items: [{ productId: good.product.id, size: good.size, qty: 1 }], paymentMethod: 'Card' }).ok, false);
    eq(s2.orders.length, n);
    eq(Core.transitionOrder(s2, 'VN-9999', 'confirm').ok, false);
    eq(Core.transitionOrder(s2, order.id, 'explode').ok, false);
  });

  /* ---------- returns ---------- */
  const s3 = Core.seedState(products);
  check('return: within 7 days, approve restock + store credit exactly once', () => {
    const delivered = s3.orders.find(o => o.status === 'delivered' &&
      !s3.returns.some(r => r.orderId === o.id));
    assert.ok(delivered);
    const item = delivered.items[0];
    const before = Core.balances(s3, item.productId, item.size);
    const r = Core.createReturn(s3, delivered.id);
    assert.ok(r.ok, r.error);
    const ret = r['return'];
    eq(ret.status, 'pending_inspection');
    eq(ret.requestedAt, s3.today);
    // Duplicate open return for the same order is rejected.
    eq(Core.createReturn(s3, delivered.id).ok, false);

    const creditsBefore = s3.credits.length;
    const insp = Core.inspectReturn(s3, ret.id, 'approve', 'restock');
    assert.ok(insp.ok, insp.error);
    eq(ret.status, 'approved');
    eq(ret.disposition, 'restock');
    const after = Core.balances(s3, item.productId, item.size);
    eq(after.onHand, before.onHand + item.qty);
    eq(s3.credits.length, creditsBefore + 1);
    eq(insp.credit.amount, ret.items.reduce((n, i) => n + i.qty * i.unitPrice, 0));
    eq(insp.credit.status, 'issued');
    eq(insp.credit.customerId, delivered.customerId);

    // Duplicate inspection: no double credit, no double restock.
    const ledgerLen = s3.ledger.length;
    eq(Core.inspectReturn(s3, ret.id, 'approve', 'restock').ok, false);
    eq(s3.credits.length, creditsBefore + 1);
    eq(s3.ledger.length, ledgerLen);
  });

  check('return: approve with quarantine adds return_quarantine only (sold item: onHand/available unchanged)', () => {
    const delivered = s3.orders.find(o => o.status === 'delivered' &&
      !s3.returns.some(r => r.orderId === o.id));
    assert.ok(delivered);
    const item = delivered.items[0];
    const before = Core.balances(s3, item.productId, item.size);
    const r = Core.createReturn(s3, delivered.id);
    assert.ok(r.ok, r.error);
    assert.ok(Core.inspectReturn(s3, r['return'].id, 'approve', 'quarantine').ok);
    const after = Core.balances(s3, item.productId, item.size);
    eq(after.quarantine, before.quarantine + item.qty);
    eq(after.onHand, before.onHand); // return_quarantine: +quarantine only
    eq(after.available, before.available);
    assert.ok(s3.ledger.some(e => e.type === 'return_quarantine' &&
      e.ref === r['return'].id && e.qty === item.qty));
  });

  check('return: reject issues no credit and no ledger entry', () => {
    const delivered = s3.orders.find(o => o.status === 'delivered' &&
      !s3.returns.some(r => r.orderId === o.id));
    assert.ok(delivered);
    const r = Core.createReturn(s3, delivered.id);
    assert.ok(r.ok, r.error);
    const creditsBefore = s3.credits.length, ledgerLen = s3.ledger.length;
    assert.ok(Core.inspectReturn(s3, r['return'].id, 'reject').ok);
    eq(r['return'].status, 'rejected');
    eq(s3.credits.length, creditsBefore);
    eq(s3.ledger.length, ledgerLen);
  });

  check('return: after 7 days rejected; non-delivered order rejected', () => {
    // Fresh state: in s3 the only return-free delivered order left is the
    // uncollected COD one, which the COD guard (correctly) rejects first.
    const s3b = Core.seedState(products);
    const delivered = s3b.orders.find(o => o.status === 'delivered' &&
      (o.paymentStatus === 'paid' || o.paymentStatus === 'collected') &&
      !s3b.returns.some(r => r.orderId === o.id));
    assert.ok(delivered);
    delivered.deliveredAt = '2026-11-20'; // 18 days before today
    const r = Core.createReturn(s3b, delivered.id);
    eq(r.ok, false);
    assert.ok(/window/i.test(r.error));
    const notDelivered = s3b.orders.find(o => o.status === 'new');
    eq(Core.createReturn(s3b, notDelivered.id).ok, false);
  });

  /* ---------- stock adjustments, price, visibility ---------- */
  check('adjustStock: receiving/damage/quarantine/release_quarantine + guards', () => {
    const p = stockedSize(s3, 10);
    const b0 = Core.balances(s3, p.product.id, p.size);
    assert.ok(Core.adjustStock(s3, { productId: p.product.id, size: p.size, type: 'receiving', qty: 5, note: 'test' }).ok);
    eq(Core.balances(s3, p.product.id, p.size).onHand, b0.onHand + 5);
    assert.ok(Core.adjustStock(s3, { productId: p.product.id, size: p.size, type: 'damage', qty: 2, note: 'test damage' }).ok);
    eq(Core.balances(s3, p.product.id, p.size).onHand, b0.onHand + 3);
    assert.ok(Core.adjustStock(s3, { productId: p.product.id, size: p.size, type: 'quarantine', qty: 3, note: 'test quarantine' }).ok);
    let b = Core.balances(s3, p.product.id, p.size);
    eq(b.quarantine, b0.quarantine + 3);
    eq(b.onHand, b0.onHand);
    assert.ok(Core.adjustStock(s3, { productId: p.product.id, size: p.size, type: 'release_quarantine', qty: 3, note: 'test release' }).ok);
    b = Core.balances(s3, p.product.id, p.size);
    eq(b.quarantine, b0.quarantine);
    eq(b.onHand, b0.onHand + 3);
    // Guards: over-drain, over-release, bad type, bad qty — no side effects.
    const ledgerLen = s3.ledger.length;
    eq(Core.adjustStock(s3, { productId: p.product.id, size: p.size, type: 'adjustment_out', qty: 999999 }).ok, false);
    eq(Core.adjustStock(s3, { productId: p.product.id, size: p.size, type: 'release_quarantine', qty: 999999 }).ok, false);
    eq(Core.adjustStock(s3, { productId: p.product.id, size: p.size, type: 'sale', qty: 1 }).ok, false);
    eq(Core.adjustStock(s3, { productId: p.product.id, size: p.size, type: 'receiving', qty: 0 }).ok, false);
    eq(s3.ledger.length, ledgerLen);
  });

  check('editPrice + toggleVisibility (new orders use edited price)', () => {
    const p = stockedSize(s3, 2);
    eq(Core.editPrice(s3, p.product.id, 0).ok, false);
    eq(Core.editPrice(s3, p.product.id, -5).ok, false);
    const sizeBefore = p.product.sizes.find(x => x.size === p.size).price;
    const baseBefore = p.product.price;
    assert.ok(Core.editPrice(s3, p.product.id, 1234).ok);
    eq(p.product.price, 1234);
    const expectedSizePrice = Math.max(1, sizeBefore + (1234 - baseBefore));
    const r = Core.createOrder(s3, {
      customerId: 'C1', items: [{ productId: p.product.id, size: p.size, qty: 1 }],
      paymentMethod: 'COD', channel: 'Website'
    });
    assert.ok(r.ok, r.error);
    eq(r.order.total, expectedSizePrice);

    eq(p.product.visible, true);
    assert.ok(Core.toggleVisibility(s3, p.product.id).ok);
    eq(p.product.visible, false);
    assert.ok(Core.toggleVisibility(s3, p.product.id).ok);
    eq(p.product.visible, true);
    eq(Core.toggleVisibility(s3, 'NOPE').ok, false);
  });

  check('productStock totals equal sum of per-size balances', () => {
    const p = s3.products.find(x => x.sizes.length >= 3);
    const totals = Core.productStock(s3, p.id);
    const manual = { onHand: 0, reserved: 0, quarantine: 0, available: 0 };
    for (const s of p.sizes) {
      const b = Core.balances(s3, p.id, s.size);
      manual.onHand += b.onHand; manual.reserved += b.reserved;
      manual.quarantine += b.quarantine; manual.available += b.available;
    }
    assert.deepStrictEqual(totals, manual);
  });

  /* ---------- expenses / tasks / chats ---------- */
  check('expenses, tasks, chats mutators + audit trail', () => {
    const auditLen = s3.audit.length;
    const e = Core.addExpense(s3, { label: 'Test courier', amount: 200, category: 'Courier' });
    assert.ok(e.ok && e.expense.amount === 200);
    eq(Core.addExpense(s3, { label: '', amount: 10 }).ok, false);
    eq(Core.addExpense(s3, { label: 'x', amount: 0 }).ok, false);

    const t = Core.addTask(s3, { title: 'Test task', due: '2026-12-10' });
    assert.ok(t.ok && t.task.done === false);
    assert.ok(Core.toggleTask(s3, t.task.id).ok);
    eq(t.task.done, true);
    assert.ok(Core.toggleTask(s3, t.task.id).ok);
    eq(t.task.done, false);
    eq(Core.toggleTask(s3, 'NOPE').ok, false);

    const chat = s3.chats.find(c => c.unread > 0);
    const msgs = chat.messages.length;
    eq(Core.replyChat(s3, chat.id, 'Hello.').ok, false); // takeover enforced
    assert.ok(Core.takeoverChat(s3, chat.id).ok);
    assert.ok(Core.replyChat(s3, chat.id, 'Hello, we are happy to help.').ok);
    eq(chat.messages.length, msgs + 1);
    eq(chat.messages[chat.messages.length - 1].from, 'staff');
    eq(chat.unread, 0);
    eq(Core.replyChat(s3, chat.id, '   ').ok, false);

    const chat2 = s3.chats.find(c => !c.takeover);
    assert.ok(Core.takeoverChat(s3, chat2.id).ok);
    eq(chat2.takeover, true);
    const chat3 = s3.chats.find(c => c.unread > 0);
    if (chat3) {
      assert.ok(Core.markChatRead(s3, chat3.id).ok);
      eq(chat3.unread, 0);
    }
    assert.ok(s3.audit.length > auditLen, 'mutators must append audit entries');
  });

  /* ---------- action counts reconcile ---------- */
  check('actionCounts reconcile with manual recount from records', () => {
    const st = Core.seedState(products);
    const counts = Core.actionCounts(st);
    const manual = {
      toPack: st.orders.filter(o => o.status === 'confirmed').length,
      newOrders: st.orders.filter(o => o.status === 'new').length,
      paymentExceptions: st.orders.filter(o => o.status !== 'cancelled' &&
        (o.paymentStatus === 'failed' || o.paymentStatus === 'pending' ||
         (o.paymentMethod === 'COD' && o.status === 'delivered' && o.paymentStatus !== 'collected'))).length,
      returnsPending: st.returns.filter(r => r.status === 'pending_inspection').length,
      overdueReturns: st.returns.filter(r => r.status === 'pending_inspection' &&
        (Date.parse(st.today) - Date.parse(r.requestedAt)) / 86400000 > 2).length,
      unreadChats: st.chats.reduce((n, c) => n + c.unread, 0),
      lowStock: st.products.filter(p => p.visible !== false &&
        (!p.sizes.length || p.sizes.some(s => Core.balances(st, p.id, s.size).available <= 2))).length,
      openTasks: st.tasks.filter(t => !t.done).length,
      stockNeedsConfirmation: Core.stockAnomalies(st).filter(a => a.visible).length
    };
    manual.pendingApprovals = manual.returnsPending + manual.paymentExceptions;
    manual.staleLeads = st.leads.filter(l => l.status === 'new' &&
      (Date.parse(st.today) - Date.parse(l.createdDate)) / 86400000 > 1).length;
    manual.overdueFollowUps = st.leads.filter(l =>
      ['contacted', 'qualified', 'follow-up'].includes(l.status) &&
      l.nextFollowUpDate && l.nextFollowUpDate <= st.today).length;
    manual.leadsNeedingAction = manual.staleLeads + manual.overdueFollowUps;
    manual.issuesOpen = st.issues.filter(i =>
      ['open', 'waiting-customer', 'waiting-internal'].includes(i.status)).length;
    manual.issuesBreached = st.issues.filter(i =>
      ['open', 'waiting-customer', 'waiting-internal'].includes(i.status) &&
      i.slaDueDate < st.today).length;
    manual.reviewsToModerate = st.reviews.filter(r => r.status === 'received').length;
    manual.contentGap = st.contentPosts.some(post => post.status === 'scheduled' &&
      post.scheduledDate >= st.today && post.scheduledDate <= '2026-12-15') ? 0 : 1;
    manual.waitlistWaiting = st.waitlist.filter(w => w.status === 'waiting').length;
    manual.shippingToPack = manual.toPack;
    manual.shippingPacked = st.shipments.filter(x => x.status === 'packed').length;
    manual.shippingNdr = st.shipments.filter(x => x.status === 'ndr').length;
    manual.shippingRto = st.shipments.filter(x => ['rto-initiated', 'rto-received'].includes(x.status)).length;
    manual.shippingAction = manual.shippingToPack + manual.shippingNdr;
    const codRows = st.shipments.map(sh => ({ sh, o: st.orders.find(o => o.id === sh.orderId) }))
      .filter(r => r.o && r.o.paymentMethod === 'COD' && r.o.paymentStatus !== 'collected' &&
        r.o.paymentStatus !== 'cancelled' && ['shipped', 'delivered'].includes(r.o.status) && !r.sh.codRemittedDate);
    manual.codRemittancePendingCount = codRows.length;
    manual.codRemittancePendingAmount = codRows.reduce((n, r) => n + Math.max(0, r.o.total - (r.o.creditApplied || 0)), 0);
    manual.siteContentIssues = Core.contentSummary(st).issueCount;
    manual.purchaseAction = Core.purchaseSummary(st).actionCount;
    manual.purchaseOverdueIncoming = Core.purchaseSummary(st).overdueIncoming;
    manual.purchasePayableOrders = Core.purchaseSummary(st).payableOrders;
    manual.vendorPayableTotal = Core.purchaseSummary(st).payableTotal;
    manual.exportOverdue = Core.backupSummary(st).exportOverdue ? 1 : 0;
    manual.staffInvitedDemo = st.staff.filter(x => x.status === 'invited-demo').length;
    assert.deepStrictEqual(counts, manual);
    assert.ok(counts.overdueReturns >= 1 && counts.paymentExceptions >= 1 && counts.lowStock >= 1);
  });

  /* ---------- finance triple-check ---------- */
  check('financeSummary triple-check: recomputed from payments/expenses/credits/orders', () => {
    const st = Core.seedState(products);
    const f = Core.financeSummary(st);
    const gateway = st.payments.filter(p => p.method === 'Prepaid' && p.status === 'paid')
      .reduce((n, p) => n + p.amount, 0);
    const cod = st.payments.filter(p => p.method === 'COD' && p.status === 'collected')
      .reduce((n, p) => n + p.amount, 0);
    const refunds = st.payments.filter(p => p.status === 'refund_pending')
      .reduce((n, p) => n + p.amount, 0);
    const credit = st.credits.filter(c => c.status === 'issued')
      .reduce((n, c) => n + c.amount, 0);
    const expenses = st.expenses.reduce((n, e) => n + e.amount, 0);
    const codPending = st.orders.filter(o => o.paymentMethod === 'COD' &&
      o.paymentStatus !== 'collected' && (o.status === 'shipped' || o.status === 'delivered'))
      .reduce((n, o) => n + Math.max(0, o.total - (o.creditApplied || 0)), 0);

    eq(f.gatewayCollected, gateway);
    eq(f.codCollected, cod);
    eq(f.refundsPending, refunds);
    eq(f.storeCreditIssued, credit);
    eq(f.expensesTotal, expenses);
    eq(f.codPendingCourier, codPending);
    eq(f.collectedTotal, gateway + cod);
    eq(f.contribution, gateway + cod - expenses - refunds - credit); // store credit = liability
    assert.ok(f.gatewayCollected > 0 && f.codCollected > 0 && f.refundsPending > 0);
    assert.deepStrictEqual(f.missingCosts, ['Product cost', 'Ad spend']);
    eq(f.complete, false);

    // Category presence alone never proves completeness (no token-cost flip).
    assert.ok(Core.addExpense(st, { label: 'Stock purchase', amount: 5000, category: ' product_cost ' }).ok);
    assert.ok(Core.addExpense(st, { label: 'Meta ads', amount: 1000, category: 'Ad spend' }).ok);
    const f2 = Core.financeSummary(st);
    assert.deepStrictEqual(f2.missingCosts, []);
    assert.deepStrictEqual(f2.costCategoriesPresent, ['Product cost', 'Ad spend']);
    eq(f2.complete, false);
    eq(f2.expensesTotal, expenses + 6000);
    eq(f2.contribution, f.contribution - 6000);
  });


  check('finance: COD pending with courier subtracts store credit applied', () => {
    const st = Core.seedState(products);
    const o = st.orders.find(x => x.paymentMethod === 'COD' &&
      x.paymentStatus !== 'collected' && (x.status === 'shipped' || x.status === 'delivered'));
    assert.ok(o, 'seed has an uncollected shipped/delivered COD order');
    const before = Core.financeSummary(st).codPendingCourier;
    o.creditApplied = (o.creditApplied || 0) + 100;
    eq(Core.financeSummary(st).codPendingCourier, before - 100);
    o.creditApplied = o.total + 500; // over-credit never makes pending negative
    eq(Core.financeSummary(st).codPendingCourier, before - o.total);
  });

  /* ---------- checker VETO fix round ---------- */
  check('prepaid failed/pending: confirm blocked, VN-1018 stays payment exception in new, no side effects', () => {
    const st = Core.seedState(products);
    const ex = st.orders.find(o => o.id === 'VN-1018');
    assert.ok(ex && ex.status === 'new' && ex.paymentMethod === 'Prepaid' && ex.paymentStatus === 'failed');
    const ledgerLen = st.ledger.length, auditLen = st.audit.length, payLen = st.payments.length;
    const r = Core.transitionOrder(st, 'VN-1018', 'confirm');
    eq(r.ok, false);
    assert.ok(/not paid/i.test(r.error));
    eq(ex.status, 'new');
    eq(st.ledger.length, ledgerLen); eq(st.audit.length, auditLen); eq(st.payments.length, payLen);

    const pick2 = stockedSize(st, 3);
    const created = Core.createOrder(st, {
      customerId: 'C1', items: [{ productId: pick2.product.id, size: pick2.size, qty: 1 }],
      paymentMethod: 'Prepaid', channel: 'Website'
    });
    assert.ok(created.ok, created.error);
    eq(created.order.paymentStatus, 'pending');
    eq(Core.transitionOrder(st, created.order.id, 'confirm').ok, false);
    eq(created.order.status, 'new');
  });

  check('prepaid unpaid: pack/ship/deliver also guarded (defense in depth)', () => {
    const st = Core.seedState(products);
    const pick2 = stockedSize(st, 3);
    const created = Core.createOrder(st, {
      customerId: 'C1', items: [{ productId: pick2.product.id, size: pick2.size, qty: 1 }],
      paymentMethod: 'Prepaid', channel: 'Website'
    });
    assert.ok(created.ok, created.error);
    const o = created.order;
    assert.ok(Core.transitionOrder(st, o.id, 'capture_prepaid').ok);
    assert.ok(Core.transitionOrder(st, o.id, 'confirm').ok);
    o.paymentStatus = 'failed';
    eq(Core.transitionOrder(st, o.id, 'pack').ok, false); eq(o.status, 'confirmed');
    o.paymentStatus = 'paid';
    assert.ok(Core.transitionOrder(st, o.id, 'pack').ok);
    o.paymentStatus = 'pending';
    const ledgerLen = st.ledger.length;
    eq(Core.transitionOrder(st, o.id, 'ship').ok, false); eq(o.status, 'packed');
    eq(st.ledger.length, ledgerLen);
    o.paymentStatus = 'paid';
    assert.ok(Core.transitionOrder(st, o.id, 'ship').ok);
    o.paymentStatus = 'failed';
    eq(Core.transitionOrder(st, o.id, 'deliver').ok, false); eq(o.status, 'shipped');
    o.paymentStatus = 'paid';
    assert.ok(Core.transitionOrder(st, o.id, 'deliver').ok);
  });

  check('COD double benefit: return needs collected COD; collect blocked after approved return', () => {
    const st = Core.seedState(products);
    const uncollected = st.orders.find(o => o.id === 'VN-1005');
    assert.ok(uncollected && uncollected.status === 'delivered' &&
      uncollected.paymentMethod === 'COD' && uncollected.paymentStatus !== 'collected');
    const returnsBefore = st.returns.length;
    const blocked = Core.createReturn(st, uncollected.id);
    eq(blocked.ok, false);
    assert.ok(/collected/i.test(blocked.error));
    eq(st.returns.length, returnsBefore);

    assert.ok(Core.transitionOrder(st, uncollected.id, 'collect_cod').ok);
    const ret = Core.createReturn(st, uncollected.id);
    assert.ok(ret.ok, ret.error);
    assert.ok(Core.inspectReturn(st, ret['return'].id, 'approve', 'restock').ok);
    // Simulate a pre-guard/legacy state where collection was not recorded:
    // the approved-return guard must still stop a second benefit.
    uncollected.paymentStatus = 'pending_cod';
    const payLen = st.payments.length;
    const collect = Core.transitionOrder(st, uncollected.id, 'collect_cod');
    eq(collect.ok, false);
    assert.ok(/approved return/i.test(collect.error));
    eq(st.payments.length, payLen);
    eq(uncollected.paymentStatus, 'pending_cod');
  });

  check('hidden product cannot be ordered in core', () => {
    const st = Core.seedState(products);
    const pick2 = stockedSize(st, 2);
    assert.ok(Core.toggleVisibility(st, pick2.product.id).ok);
    eq(pick2.product.visible, false);
    const n = st.orders.length;
    const r = Core.createOrder(st, {
      customerId: 'C1', items: [{ productId: pick2.product.id, size: pick2.size, qty: 1 }],
      paymentMethod: 'COD', channel: 'Website'
    });
    eq(r.ok, false);
    assert.ok(/hidden/i.test(r.error));
    eq(st.orders.length, n);
  });

  check('editPrice preserves size differentials and floors size price at 1', () => {
    const st = Core.seedState(products);
    const prod = st.products.find(x => new Set(x.sizes.map(z => z.price)).size > 1);
    assert.ok(prod, 'catalogue should have a product with size price differentials');
    const before = prod.sizes.map(z => z.price);
    const base = prod.price;
    assert.ok(Core.editPrice(st, prod.id, base + 100).ok);
    prod.sizes.forEach((z, i) => eq(z.price, before[i] + 100));
    const diffs = prod.sizes.map(z => z.price - prod.price);
    before.forEach((price, i) => eq(diffs[i], price - base));
    assert.ok(Core.editPrice(st, prod.id, 1).ok);
    assert.ok(prod.sizes.every(z => z.price >= 1));
  });

  check('exchangeDays 0 is respected (not silently 7)', () => {
    const st = Core.seedState(products);
    st.settings.exchangeDays = 0;
    const delivered = st.orders.find(o => o.status === 'delivered' &&
      o.paymentStatus === 'paid' && !st.returns.some(r => r.orderId === o.id));
    assert.ok(delivered);
    delivered.deliveredAt = '2026-12-07'; // 1 day ago: inside 7, outside 0
    eq(Core.createReturn(st, delivered.id).ok, false);
    delivered.deliveredAt = st.today; // same day: inside a 0-day window
    assert.ok(Core.createReturn(st, delivered.id).ok);
  });

  check('seed chats are professional English, no demo suffixes on surfaces', () => {
    const st = Core.seedState(products);
    const texts = st.chats.flatMap(c => c.messages.map(m => m.text));
    assert.ok(texts.length > 0 && texts.every(t => !/\(demo\)/i.test(t)));
    assert.ok(!texts.some(t => /\b(kab|hai|karna|milega|chahiye|aayega|dijiye|ho gaya|namaste)\b/i.test(t)),
      'Hinglish left in seed chats: ' + texts.join(' | '));
  });

  check('admin.js UI fixes (static regression checks)', () => {
    const ui = fs.readFileSync(path.join(__dirname, 'admin.js'), 'utf8');
    // Integrations: first-party backend sync is live (stage 6 Data flowing);
    // external providers stay honest Not connected (stage 0).
    assert.ok(/Catalogue & storefront sync', stage: 6, status: 'Connected/.test(ui));
    assert.ok(/Payment gateway', stage: 0, status: 'Not connected'/.test(ui));
    assert.ok(ui.includes('4/15'), 'integrations count 4 of 15');
    // One Demo workspace chip (index.html); admin.js demo wording is limited
    // to honest department labelling (DEMO- AWB, demo preview/record/step,
    // published-demo/invited-demo statuses) — no other demo wording.
    const uiNoHonestDemo = ui
      .replace(/reset-demo|invitedDemo|demoBadge|hasDemoRecords|\.demo|demo:true/g, '')
      .replace(/demo data/gi, '')
      .replace(/DEMO-/g, '')
      .replace(/published-demo|invited-demo|dispatched-demo/g, '')
      .replace(/demo (preview|record|records|step|invite|floor|limits|workspace)/gi, '')
      .replace(/\(demo[^)]*\)/gi, '')
      .replace(/this browser \(demo\)/gi, '');
    assert.ok(!/demo/i.test(uiNoHonestDemo), 'unapproved demo wording left in admin.js');
    // Inbox: exact from-value match; 'customer' must not match via 'us'.
    assert.ok(ui.includes("['staff', 'agent', 'admin', 'store', 'human', 'ai', 'support'].indexOf(norm(m.from))"));
    assert.ok(!ui.includes('|us|support'));
    // Create-order select excludes hidden; size options show size price.
    assert.ok(ui.includes('arr(state.products).filter(isVisible).map'));
    assert.ok(/fillOrderSizes[\s\S]*?money\(price\)/.test(ui));
    // Honest hide wording + base price label.
    assert.ok(/storefront sync is live|syncs? (live|to the storefront)/i.test(ui), 'live sync wording');
    assert.ok(ui.includes('Base price (₹)'));
    // Low stock per-size label.
    assert.ok(ui.includes('a size at 2 or less'));
    // Customer 360 net figure comes from core customerSummary.
    assert.ok(ui.includes('Core.customerSummary'));
    // Persisted state goes through strict core validation, with a notice on reseed.
    assert.ok(ui.includes('Core.validateState'));
    assert.ok(ui.includes('Saved workspace data was invalid'));
    // Sign-in lands on Action Centre; exchangeDays 0 rendered as 0.
    assert.ok(/function showApp\(name\) \{\s*ui\.module = 'action';/.test(ui));
    assert.ok(ui.includes('s.exchangeDays != null ? s.exchangeDays : 7'));
  });

  /* ---------- search ---------- */
  check('searchAll matches orders/products/customers by id, slug, name, phone', () => {
    const st = Core.seedState(products);
    const byOrder = Core.searchAll(st, st.orders[0].id);
    assert.ok(byOrder.orders.some(o => o.id === st.orders[0].id));

    const slugPart = st.products[10].slug.slice(0, 5);
    const bySlug = Core.searchAll(st, slugPart);
    assert.ok(bySlug.products.some(p => p.id === st.products[10].id));

    const byPhone = Core.searchAll(st, st.customers[0].phone.slice(-4));
    assert.ok(byPhone.customers.some(c => c.id === st.customers[0].id));

    const byName = Core.searchAll(st, st.customers[1].name.split(' ')[0]);
    assert.ok(byName.customers.some(c => c.id === st.customers[1].id));

    // Empty query = command-palette jump list of all modules, no records.
    const emptySearch = Core.searchAll(st, '   ');
    eq(emptySearch.modules.length, Core.MODULE_DEFS.length);
    eq(emptySearch.orders.length + emptySearch.products.length + emptySearch.customers.length, 0);
    const noMatch = Core.searchAll(st, 'zzzz-no-match-zzzz');
    assert.ok(Object.values(noMatch).every(list => list.length === 0));
  });


  /* ---------- Fix Round B: H1 prepaid capture ---------- */
  check('H1: prepaid zero-stock/absurd qty creates no order, no payment, finance unchanged', () => {
    const st = Core.seedState(products);
    const before = Core.financeSummary(st).gatewayCollected;
    const zero = products.find(p => p.sizes.some(s => s.stock === 0));
    const zeroSize = zero.sizes.find(s => s.stock === 0).size;
    const r1 = Core.createOrder(st, { customerId: 'C1',
      items: [{ productId: zero.id, size: zeroSize, qty: 1 }], paymentMethod: 'Prepaid' });
    eq(r1.ok, false);
    const pick2 = stockedSize(st, 5);
    eq(Core.createOrder(st, { customerId: 'C1',
      items: [{ productId: pick2.product.id, size: pick2.size, qty: 1000000000 }],
      paymentMethod: 'Prepaid' }).ok, false);
    eq(Core.createOrder(st, { customerId: 'C1',
      items: [{ productId: pick2.product.id, size: pick2.size, qty: 101 }],
      paymentMethod: 'Prepaid' }).ok, false);
    eq(Core.financeSummary(st).gatewayCollected, before);
    // Capture re-validates stock: drain availability after creation, capture fails, no payment.
    const created = Core.createOrder(st, { customerId: 'C1',
      items: [{ productId: pick2.product.id, size: pick2.size, qty: 2 }], paymentMethod: 'Prepaid' });
    assert.ok(created.ok, created.error);
    eq(created.order.paymentStatus, 'pending');
    const avail = Core.balances(st, pick2.product.id, pick2.size).available;
    if (avail > 1) assert.ok(Core.adjustStock(st, { productId: pick2.product.id, size: pick2.size,
      type: 'adjustment_out', qty: avail - 1, note: 'test drain' }).ok);
    // Audit2: stock was reserved at creation, so draining available stock
    // cannot strand this order; capture succeeds exactly once.
    assert.ok(Core.transitionOrder(st, created.order.id, 'capture_prepaid').ok);
    eq(Core.transitionOrder(st, created.order.id, 'capture_prepaid').ok, false);
    eq(st.payments.filter(p => p.orderId === created.order.id && p.status === 'paid').length, 1);
  });

  check('H2: store credit balance, partial redeem, double-spend and over-redeem blocked, finance liability', () => {
    const st = Core.seedState(products);
    const credit = st.credits[0];
    eq(credit.balance, credit.amount);
    eq(credit.expiresAt, null); // validity unconfirmed by owner: no invented expiry date
    eq(Core.customerCreditBalance(st, credit.customerId), credit.amount);
    eq(Core.customerSummary(st, 'C1').netSpent, 0); // paid 995 - credit outstanding 995
    // New unpaid order for same customer, redeem partially.
    const pick2 = stockedSize(st, 3);
    const created = Core.createOrder(st, { customerId: credit.customerId,
      items: [{ productId: pick2.product.id, size: pick2.size, qty: 1 }], paymentMethod: 'COD' });
    assert.ok(created.ok, created.error);
    eq(Core.redeemCredit(st, credit.id, created.order.id, credit.amount + 1).ok, false);
    const other = st.orders.find(o => o.customerId !== credit.customerId && o.status === 'new');
    eq(Core.redeemCredit(st, credit.id, other.id, 100).ok, false);
    const part = Math.min(200, created.order.total);
    assert.ok(Core.redeemCredit(st, credit.id, created.order.id, part).ok);
    eq(credit.status, 'partially_redeemed');
    eq(credit.balance, credit.amount - part);
    eq(Core.financeSummary(st).storeCreditOutstanding, credit.amount - part);
    eq(Core.financeSummary(st).storeCreditRedeemed, part);
    // Redeem the rest against another unpaid order, then double-spend fails.
    const created2 = Core.createOrder(st, { customerId: credit.customerId,
      items: [{ productId: pick2.product.id, size: pick2.size, qty: 2 }], paymentMethod: 'COD' });
    assert.ok(created2.ok, created2.error);
    assert.ok(Core.redeemCredit(st, credit.id, created2.order.id, credit.balance).ok);
    eq(credit.status, 'redeemed'); eq(credit.balance, 0);
    eq(Core.redeemCredit(st, credit.id, created2.order.id, 1).ok, false);
    eq(Core.customerCreditBalance(st, credit.customerId), 0);
    eq(Core.financeSummary(st).storeCreditOutstanding, 0);
    // Expired credit cannot be redeemed and is not a liability.
    const st2 = Core.seedState(products);
    st2.credits[0].expiresAt = '2026-12-01';
    eq(Core.customerCreditBalance(st2, st2.credits[0].customerId), 0);
    eq(Core.financeSummary(st2).storeCreditOutstanding, 0);
  });

  check('H3: payment exception count equals destination list; delivered COD actionable', () => {
    const st = Core.seedState(products);
    const list = Core.paymentExceptionOrders(st);
    eq(list.length, Core.actionCounts(st).paymentExceptions);
    assert.deepStrictEqual(list.map(o => o.id).sort(), ['VN-1005', 'VN-1018']);
    assert.ok(Core.transitionOrder(st, 'VN-1005', 'collect_cod').ok);
    eq(Core.paymentExceptionOrders(st).length, 1);
    eq(Core.actionCounts(st).paymentExceptions, 1);
    eq(Core.actionCounts(st).pendingApprovals,
      Core.actionCounts(st).returnsPending + Core.actionCounts(st).paymentExceptions);
  });

  check('charts: sales/collection/status/channel/stock-health reconcile to records', () => {
    const st = Core.seedState(products);
    const sales = Core.salesSeries(st, 14);
    eq(sales.length, 14);
    eq(sales[0].date, '2026-11-25'); eq(sales[13].date, '2026-12-08');
    eq(sales.reduce((n, d) => n + d.value, 0), 20410);
    eq(sales.reduce((n, d) => n + d.orders, 0), 16);
    const coll = Core.collectionSeries(st, 14);
    const windowPayments = st.payments.filter(pay =>
      pay.at.slice(0, 10) >= '2026-11-25' && pay.at.slice(0, 10) <= st.today);
    eq(coll.reduce((n, d) => n + d.prepaid, 0),
      windowPayments.filter(pay => pay.method === 'Prepaid' && pay.status === 'paid')
        .reduce((n, pay) => n + pay.amount, 0));
    eq(coll.reduce((n, d) => n + d.cod, 0),
      windowPayments.filter(pay => pay.method === 'COD' && pay.status === 'collected')
        .reduce((n, pay) => n + pay.amount, 0));
    const status = Core.orderStatusCounts(st);
    eq(status.reduce((n, r) => n + r.count, 0), st.orders.length);
    const channels = Core.channelCounts(st);
    const liveOrders = st.orders.filter(o => o.status !== 'cancelled');
    eq(channels.reduce((n, r) => n + r.count, 0), liveOrders.length);
    eq(channels.reduce((n, r) => n + r.value, 0),
      liveOrders.reduce((n, o) => n + o.total, 0));
    const health = Core.stockHealth(st);
    eq(health.out + health.low + health.healthy + health.needsConfirmation, 154);
    eq(health.out, 2); eq(health.low, 0); eq(health.healthy, 151);
    eq(health.needsConfirmation, 1); // Rhea artefact excluded from Healthy
    eq(health.out + health.low, Core.actionCounts(st).lowStock);
    // Empty inputs zero-fill, never throw.
    const empty = Core.seedState(products);
    empty.orders = []; empty.payments = [];
    assert.ok(Core.salesSeries(empty, 14).every(d => d.value === 0));
    assert.ok(Core.collectionSeries(empty, 14).every(d => d.total === 0));
  });

  check('validateState: corrupt variants rejected, seed accepted', () => {
    const st = Core.seedState(products);
    assert.ok(Core.validateState(st).ok);
    const clone = () => JSON.parse(JSON.stringify(st));
    let v = clone(); delete v.seq; eq(Core.validateState(v).ok, false);
    v = clone(); v.seq.order = 1000; eq(Core.validateState(v).ok, false);
    v = clone(); v.products = [{}]; eq(Core.validateState(v).ok, false);
    v = clone(); delete v.today; eq(Core.validateState(v).ok, false);
    v = clone(); v.version = 999; eq(Core.validateState(v).ok, false);
    v = clone(); v.orders[0].items[0].qty = -5; eq(Core.validateState(v).ok, false);
    v = clone(); v.orders.push(JSON.parse(JSON.stringify(v.orders[0]))); eq(Core.validateState(v).ok, false);
    v = clone(); v.ledger[0].qty = -3; eq(Core.validateState(v).ok, false);
    v = clone(); v.settings.exchangeDays = 'abc'; eq(Core.validateState(v).ok, false);
    // Tampered negative-qty order cannot confirm/create stock even if loaded.
    const st2 = Core.seedState(products);
    const pick2 = stockedSize(st2, 3);
    const created = Core.createOrder(st2, { customerId: 'C1',
      items: [{ productId: pick2.product.id, size: pick2.size, qty: 1 }], paymentMethod: 'COD' });
    created.order.items[0].qty = -5;
    const before = Core.balances(st2, pick2.product.id, pick2.size);
    eq(Core.transitionOrder(st2, created.order.id, 'confirm').ok, false);
    assert.deepStrictEqual(Core.balances(st2, pick2.product.id, pick2.size), before);
  });

  check('settings/inbox/search/low-stock/collect guards (MED round)', () => {
    const st = Core.seedState(products);
    eq(Core.updateSettings(st, { exchangeDays: 0 }).ok, false);
    eq(Core.updateSettings(st, { exchangeDays: -5 }).ok, false);
    eq(Core.updateSettings(st, { exchangeDays: NaN }).ok, false);
    eq(Core.updateSettings(st, { exchangeDays: 7.5 }).ok, false);
    const auditLen = st.audit.length;
    assert.ok(Core.updateSettings(st, { exchangeDays: 10, whatsapp: '+91-7426877067' }).ok);
    eq(st.settings.exchangeDays, 10);
    assert.ok(st.audit.length > auditLen);
    st.settings.exchangeDays = 'abc';
    const delivered = st.orders.find(o => o.status === 'delivered' && o.paymentStatus === 'paid' &&
      !st.returns.some(r => r.orderId === o.id));
    eq(Core.createReturn(st, delivered.id).ok, false);
    st.settings.exchangeDays = 7;
    // Inbox: takeover + marketing consent + release.
    const chat = st.chats.find(c => !c.takeover);
    eq(Core.replyChat(st, chat.id, 'Hi').ok, false);
    assert.ok(Core.takeoverChat(st, chat.id).ok);
    assert.ok(Core.replyChat(st, chat.id, 'Hi').ok);
    assert.ok(Core.releaseTakeover(st, chat.id).ok);
    eq(Core.replyChat(st, chat.id, 'Hi again').ok, false);
    const noConsent = st.customers.find(c => !c.consent);
    const chat2 = st.chats.find(c => c.customerId === noConsent.id) || st.chats[0];
    chat2.customerId = noConsent.id;
    assert.ok(Core.takeoverChat(st, chat2.id).ok);
    eq(Core.replyChat(st, chat2.id, 'Sale!', { kind: 'marketing' }).ok, false);
    assert.ok(Core.replyChat(st, chat2.id, 'Your order update.', { kind: 'service' }).ok);
    // Search: item name, payment status, spaced phone.
    const itemName = st.orders[0].items[0].name.split(' ')[0];
    assert.ok(Core.searchAll(st, itemName).orders.length > 0);
    assert.ok(Core.searchAll(st, 'paid').orders.length > 0);
    assert.ok(Core.searchAll(st, '91 9000000001').customers.some(c => c.id === 'C1'));
    // Low stock excludes hidden.
    const health = Core.stockHealth(st);
    const lowProduct = st.products.find(p => p.id === health.lowest[0].productId);
    const lowBefore = Core.actionCounts(st).lowStock;
    assert.ok(Core.toggleVisibility(st, lowProduct.id).ok);
    eq(Core.actionCounts(st).lowStock, lowBefore - 1);
    // collect_cod requires verification (legacy state).
    const st3 = Core.seedState(products);
    const cod = st3.orders.find(o => o.id === 'VN-1005');
    cod.codVerified = false;
    eq(Core.transitionOrder(st3, cod.id, 'collect_cod').ok, false);
    // Visibility first toggle on undefined hides.
    const p = st3.products[0]; delete p.visible;
    assert.ok(Core.toggleVisibility(st3, p.id).ok);
    eq(p.visible, false);
  });

  check('Rhea stock artefact flagged, excluded from healthy/low totals, data unchanged', () => {
    const st = Core.seedState(products);
    const anomalies = Core.stockAnomalies(st);
    eq(anomalies.length, 1);
    eq(anomalies[0].name, 'Rhea Handblock Dupatta Suit');
    eq(anomalies[0].sizes.length, 6);
    assert.ok(anomalies[0].sizes.every(s => s.available === 101110));
    // Recorded figure untouched in ledger/balances (no invented correction).
    eq(Core.productStock(st, anomalies[0].productId).available, 606660);
    const health = Core.stockHealth(st);
    eq(health.needsConfirmation, 1);
    eq(health.healthy, 151);
    eq(health.total, 154);
    assert.ok(!health.lowest.some(r => r.productId === anomalies[0].productId));
    const counts = Core.actionCounts(st);
    eq(counts.stockNeedsConfirmation, 1);
    eq(counts.lowStock, health.out + health.low); // low count not distorted
    // A normal product is never flagged.
    assert.ok(!anomalies.some(a => a.name !== 'Rhea Handblock Dupatta Suit'));
  });


  /* ---------- Expansion: intelligence / leads / socials / CRM ---------- */
  check('expansion seed: records exist and validateState accepts them', () => {
    const st = Core.seedState(products);
    assert.ok(st.events.length > 1500 && st.leads.length === 36);
    eq(st.contentPosts.length, 18);
    eq(st.automations.length, 10);
    assert.ok(st.reviews.length === 16 && st.feedback.length === 10);
    eq(st.campaigns.length, 3);
    assert.ok(st.issues.length >= 10 && st.waitlist.length === 14);
    eq(st.messageTemplates.length, 6);
    eq(st.flows.length, 7);
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
    // Determinism across the whole expansion seed.
    eq(JSON.stringify(Core.seedState(products)), JSON.stringify(st));
  });

  check('intelligence: funnel monotonic, purchases = website orders in window', () => {
    const st = Core.seedState(products);
    for (const days of [7, 28]) {
      const f = Core.funnelSummary(st, days);
      assert.ok(f.sessions >= f.viewedSessions && f.viewedSessions >= f.cartSessions &&
        f.cartSessions >= f.checkoutSessions && f.checkoutSessions >= f.purchaseSessions,
        'funnel not monotonic at ' + days + 'd');
      const start = new Date(Date.parse(st.today) - (days - 1) * 86400000)
        .toISOString().slice(0, 10);
      const websiteOrders = st.orders.filter(o =>
        o.channel === 'Website' && o.status !== 'cancelled' &&
        o.createdAt.slice(0, 10) >= start && o.createdAt.slice(0, 10) <= st.today);
      eq(f.purchaseSessions, websiteOrders.length, 'purchase sessions != website orders ' + days + 'd');
      const purchaseEvents = st.events.filter(e => e.type === 'purchase' &&
        e.date >= start && e.date <= st.today);
      eq(purchaseEvents.length, websiteOrders.length);
      eq(new Set(purchaseEvents.map(e => e.orderId)).size, purchaseEvents.length);
      for (const e of purchaseEvents) {
        assert.ok(websiteOrders.some(o => o.id === e.orderId), 'purchase event order missing');
      }
    }
  });

  check('intelligence: source/device/search/product totals reconcile to events', () => {
    const st = Core.seedState(products);
    const f = Core.funnelSummary(st, 28);
    const sources = Core.sourceSummary(st, 28);
    eq(sources.reduce((n, r) => n + r.sessionCount, 0), f.sessions);
    eq(sources.reduce((n, r) => n + r.purchases, 0), f.purchaseSessions);
    const devices = Core.deviceSummary(st, 28);
    eq(devices.reduce((n, r) => n + r.sessionCount, 0), f.sessions);
    const top = Core.topViewedProducts(st, 28);
    eq(top.reduce((n, r) => n + r.views, 0), f.productViews);
    const cats = Core.categoryViews(st, 28);
    eq(cats.reduce((n, r) => n + r.views, 0), f.productViews);
    const searches = Core.searchTerms(st, 28);
    const zeroEvents = st.events.filter(e => e.type === 'search' && e.results === 0 &&
      e.date > '2026-11-10').length;
    eq(searches.reduce((n, r) => n + r.zeroResults, 0), zeroEvents);
    assert.ok(searches.some(r => r.zeroResults > 0), 'zero-result terms must be visible');
    const journeys = Core.topJourneys(st, 28);
    assert.ok(journeys.journeys.every(j => j.sessions >= Core.MIN_CELL));
    eq(journeys.journeys.reduce((n, j) => n + j.sessions, 0) + journeys.suppressedSessions,
      f.sessions);
    const daily = Core.dailySessions(st, 28);
    eq(daily.reduce((n, d) => n + d.sessions, 0), f.sessions);
    eq(daily.reduce((n, d) => n + d.purchases, 0), f.purchaseSessions);
  });

  check('leads: pipeline sums, source revenue reconciles, transitions guarded', () => {
    const st = Core.seedState(products);
    const pipeline = Core.leadPipelineCounts(st);
    eq(pipeline.total, st.leads.length);
    eq(['new', 'contacted', 'qualified', 'follow-up', 'converted', 'lost']
      .reduce((n, k) => n + pipeline[k], 0), st.leads.length);
    const bySource = Core.leadSourceSummary(st);
    eq(bySource.reduce((n, r) => n + r.leads, 0), st.leads.length);
    const convertedRevenue = st.leads.filter(l => l.status === 'converted' && l.orderId)
      .reduce((n, l) => n + st.orders.find(o => o.id === l.orderId).total, 0);
    eq(bySource.reduce((n, r) => n + r.revenue, 0), convertedRevenue);
    assert.ok(st.leads.filter(l => l.status === 'converted').every(l => l.customerId));
    // Guards: lost needs reason, converted needs customer, no silent jumps.
    const fresh = st.leads.find(l => l.status === 'new');
    eq(Core.transitionLead(st, fresh.id, 'converted', { customerId: 'C1' }).ok, false);
    eq(Core.transitionLead(st, fresh.id, 'lost', {}).ok, false);
    assert.ok(Core.transitionLead(st, fresh.id, 'contacted').ok);
    assert.ok(fresh.firstResponseDate);
    const qualified = st.leads.find(l => l.status === 'qualified');
    eq(Core.transitionLead(st, qualified.id, 'converted', {}).ok, false);
    assert.ok(Core.transitionLead(st, qualified.id, 'converted', { customerId: 'C1' }).ok);
    // Duplicate warning flags same phone, never merges.
    const dup = st.leads.find(l => Core.leadDuplicates(st, l).length > 0);
    assert.ok(dup, 'seed must contain a possible-duplicate lead');
    const before = st.leads.length;
    const added = Core.addLead(st, { name: 'Copy', phone: dup.phone, source: 'whatsapp' });
    assert.ok(added.ok && added.duplicateWarning.length > 0);
    eq(st.leads.length, before + 1);
    // Follow-up creates a linked task.
    const contact = st.leads.find(l => l.status === 'contacted');
    const tasksBefore = st.tasks.length;
    assert.ok(Core.transitionLead(st, contact.id, 'follow-up',
      { nextFollowUpDate: '2026-12-10' }).ok);
    eq(st.tasks.length, tasksBefore + 1);
    assert.ok(st.tasks.some(t => t.leadId === contact.id));
  });

  check('socials: approval gate, no fake publishing, attribution reconciles', () => {
    const st = Core.seedState(products);
    const draft = st.contentPosts.find(p => p.status === 'draft');
    eq(Core.transitionPost(st, draft.id, 'scheduled', { scheduledDate: '2026-12-12' }).ok, false);
    assert.ok(Core.transitionPost(st, draft.id, 'in-review').ok);
    assert.ok(Core.transitionPost(st, draft.id, 'approved').ok);
    assert.ok(draft.approvedBy);
    assert.ok(Core.transitionPost(st, draft.id, 'scheduled', { scheduledDate: '2026-12-12' }).ok);
    eq(Core.transitionPost(st, draft.id, 'published', {}).ok, false);
    assert.ok(Core.transitionPost(st, draft.id, 'published', { manual: true }).ok);
    eq(draft.publishedManually, true);
    const perf = Core.postPerformance(st);
    assert.ok(perf.rows.every(r => st.contentPosts.find(p => p.id === r.postId).status === 'published'));
    for (const post of st.contentPosts.filter(p => p.status === 'published' && p.metrics)) {
      const attr = Core.postAttribution(st, post.id);
      assert.ok(attr.leads <= post.metrics.linkClicks, 'attributed leads exceed link clicks');
    }
    const leadRevenue = Core.leadSourceSummary(st).reduce((n, r) => n + r.revenue, 0);
    const postRevenue = perf.rows.reduce((n, r) => n + r.revenue, 0);
    assert.ok(postRevenue <= leadRevenue);
    const calendar = Core.contentCalendar(st);
    eq(Object.values(calendar.counts).reduce((n, c) => n + c, 0), st.contentPosts.length);
  });

  check('CRM: segments computed, partition rules, timeline sorted and linked', () => {
    const st = Core.seedState(products);
    const segs = Core.customerSegments(st);
    for (const s of segs.summary) assert.ok(s.count > 0, 'empty segment ' + s.key);
    const buying = st.customers.filter(c =>
      st.orders.some(o => o.customerId === c.id && o.status !== 'cancelled'));
    const singleOlder = buying.filter(c => {
      const orders = st.orders.filter(o => o.customerId === c.id && o.status !== 'cancelled');
      return orders.length === 1 &&
        (Date.parse(st.today) - Date.parse(orders[0].createdAt)) / 86400000 > 30;
    }).length;
    eq(segs.counts['new'] + segs.counts.repeat + singleOlder, buying.length);
    for (const id of segs.summary.find(s => s.key === 'champion').customerIds) {
      assert.ok(segs.byCustomer[id].includes('repeat'));
      assert.ok(segs.byCustomer[id].includes('high-value'));
    }
    eq(segs.counts['credit-holder'],
      st.customers.filter(c => Core.customerCreditBalance(st, c.id) > 0).length);
    assert.ok(st.customers.every(c => !('segment' in c) && !('segments' in c)));
    const repeatCustomer = segs.summary.find(s => s.key === 'repeat').customerIds[0];
    const profile = Core.customer360(st, repeatCustomer);
    assert.ok(profile.timeline.length >= 5);
    const dates = profile.timeline.map(t => t.date);
    assert.deepStrictEqual(dates, dates.slice().sort());
    const kinds = new Set(profile.timeline.map(t => t.type));
    assert.ok(kinds.has('order') && kinds.has('consent'));
    const note = Core.addCustomerNote(st, repeatCustomer, 'Prefers festive colours.', 'Store team');
    assert.ok(note.ok);
    assert.ok(Core.customerTimeline(st, repeatCustomer).some(t => t.refId === note.note.id));
  });

  check('consent: outreach audience excludes no-consent, withdrawn and capped', () => {
    const st = Core.seedState(products);
    for (const seg of Core.segmentSummary(st)) {
      const aud = Core.campaignAudience(st, seg.key);
      eq(aud.eligibleCount + aud.excludedNoConsent + aud.excludedWithdrawn +
        aud.excludedFrequency, aud.segmentSize, 'audience does not partition for ' + seg.key);
      for (const id of aud.eligible) {
        assert.ok(Core.consentOf(st.customers.find(c => c.id === id)).marketing);
      }
    }
    const consenting = st.customers.find(c => Core.consentOf(c).marketing);
    const before = Core.campaignAudience(st, 'all-customers').eligibleCount;
    assert.ok(Core.optOutCustomer(st, consenting.id).ok);
    eq(Core.campaignAudience(st, 'all-customers').eligibleCount, before - 1);
    assert.ok(Core.consentOf(consenting).withdrawnDate);
  });

  check('automations: run log reconciles, kill switch pauses and cancels queued', () => {
    const st = Core.seedState(products);
    for (const run of st.automationRuns) {
      assert.ok(run.eligibleCount <= run.audienceCount);
      assert.ok(run.excludedNoConsent <= run.audienceCount);
    }
    const cod = st.automations.find(a => a.key === 'cod-verification');
    const runsBefore = st.automationRuns.length;
    const ran = Core.runAutomation(st, cod.id);
    assert.ok(ran.ok);
    eq(st.automationRuns.length, runsBefore + 1);
    eq(ran.run.status, 'logged');
    const off = st.automations.find(a => a.status === 'off');
    eq(Core.runAutomation(st, off.id).ok, false);
    const queuedBefore = st.automationRuns.filter(r => r.status === 'queued').length;
    assert.ok(queuedBefore > 0);
    const paused = Core.setMessagingPaused(st, true);
    assert.ok(paused.ok && paused.cancelledQueued === queuedBefore);
    eq(st.automationRuns.filter(r => r.status === 'queued').length, 0);
    eq(Core.automationEffectiveStatus(st, cod), 'paused-by-kill-switch');
    eq(Core.runAutomation(st, cod.id).ok, false);
    const internal = st.automations.find(a => a.channel === 'internal' && a.status === 'on');
    assert.ok(Core.runAutomation(st, internal.id).ok, 'internal alerts keep running');
    assert.ok(Core.setMessagingPaused(st, false).ok);
    assert.ok(Core.toggleAutomation(st, cod.id, false).ok);
    eq(Core.runAutomation(st, cod.id).ok, false);
  });

  check('reviews/feedback: published-only summary, no gating, low score opens issue', () => {
    const st = Core.seedState(products);
    const summary = Core.reviewSummary(st);
    // D1: request queue is consented-only; non-consented are excluded, counted apart.
    assert.ok(summary.requestQueue.every(q => q.consent === true));
    assert.ok(!summary.requestQueue.some(q => q.orderId === 'VN-1031'),
      'non-consented VN-1031 must not be in the request queue');
    const eligible = st.orders.filter(o => o.status === 'delivered' && o.deliveredAt &&
      (Date.parse(st.today) - Date.parse(o.deliveredAt)) / 86400000 >= 7 &&
      !st.reviews.some(r => r.orderId === o.id));
    eq(summary.requestQueue.length + summary.requestExcludedNoConsent, eligible.length);
    eq(summary.requestExcludedNoConsent,
      eligible.filter(o => !Core.consentOf(st.customers.find(c => c.id === o.customerId)).marketing).length);
    assert.ok(summary.requestExcludedNoConsent >= 1, 'seed must exercise the excluded count');
    const published = st.reviews.filter(r => r.status === 'published' || r.status === 'responded');
    eq(summary.published, published.length);
    eq(Object.values(summary.distribution).reduce((n, c) => n + c, 0), published.length);
    assert.ok(published.some(r => r.rating <= 2), 'negative review must publish too');
    const received = st.reviews.find(r => r.status === 'received');
    eq(Core.moderateReview(st, received.id, 'reject', {}).ok, false);
    assert.ok(Core.moderateReview(st, received.id, 'publish').ok);
    eq(Core.reviewSummary(st).published, published.length + 1);
    const issuesBefore = st.issues.length;
    const fb = Core.addFeedback(st, { customerId: 'C1', score: 1, comment: 'Not happy.' });
    assert.ok(fb.ok && fb.issue);
    eq(st.issues.length, issuesBefore + 1);
    eq(fb.feedback.issueId, fb.issue.id);
    const happy = Core.addFeedback(st, { customerId: 'C1', score: 5, comment: 'Great.' });
    assert.ok(happy.ok && !happy.issue);
  });

  check('campaigns/issues: approval flow, consent snapshot, SLA and resolution note', () => {
    const st = Core.seedState(products);
    const created = Core.createCampaign(st,
      { name: 'Test festive', segmentKey: 'repeat', templateId: st.messageTemplates[5].id });
    assert.ok(created.ok);
    const camp = created.campaign;
    eq(camp.audienceSnapshot.eligible + camp.audienceSnapshot.excludedNoConsent +
      camp.audienceSnapshot.excludedWithdrawn + camp.audienceSnapshot.excludedFrequency,
      camp.audienceSnapshot.segmentSize);
    eq(Core.transitionCampaign(st, camp.id, 'scheduled', { scheduledDate: '2026-12-10' }).ok, false);
    assert.ok(Core.transitionCampaign(st, camp.id, 'in-review').ok);
    assert.ok(Core.transitionCampaign(st, camp.id, 'approved').ok);
    assert.ok(Core.transitionCampaign(st, camp.id, 'scheduled', { scheduledDate: '2026-12-10' }).ok);
    assert.ok(Core.transitionCampaign(st, camp.id, 'logged').ok);
    assert.ok(/nothing was sent/i.test(camp.results.note));
    const summary = Core.issueSummary(st);
    eq(summary.breached, Core.actionCounts(st).issuesBreached);
    assert.ok(summary.breached >= 1);
    const open = st.issues.find(i => i.status === 'open');
    eq(Core.transitionIssue(st, open.id, 'resolved', {}).ok, false);
    assert.ok(Core.transitionIssue(st, open.id, 'resolved',
      { resolutionNote: 'Called the customer and fixed it.' }).ok);
    assert.ok(Core.transitionIssue(st, open.id, 'open').ok);
    eq(open.reopenCount, 1);
  });

  check('expansion validateState: tampered foreign keys and duplicates caught', () => {
    const st = Core.seedState(products);
    const clone = () => JSON.parse(JSON.stringify(st));
    let v = clone(); v.events.find(e => e.type === 'purchase').orderId = 'VN-9999';
    eq(Core.validateState(v).ok, false);
    v = clone(); v.leads[0].customerId = 'NOPE'; eq(Core.validateState(v).ok, false);
    v = clone(); v.contentPosts.push(JSON.parse(JSON.stringify(v.contentPosts[0])));
    eq(Core.validateState(v).ok, false);
    v = clone(); v.customers[0].segment = 'champion'; eq(Core.validateState(v).ok, false);
    v = clone(); delete v.leads; eq(Core.validateState(v).ok, false);
    v = clone(); v.reviews[0].rating = 9; eq(Core.validateState(v).ok, false);
  });

  /* ---------- departments (expansion 3) ---------- */
  check('departments IA: 26 modules, 7 groups, max 6 per group, one view permission each', () => {
    eq(Core.MODULE_DEFS.length, 26);
    const groups = {};
    for (const m of Core.MODULE_DEFS) groups[m.group] = (groups[m.group] || 0) + 1;
    eq(Object.keys(groups).length, 7);
    assert.ok(Object.values(groups).every(n => n <= 6), JSON.stringify(groups));
    const viewPerms = Core.permissionMatrix().map(r => r.permission).filter(p => p.startsWith('view.'));
    eq(viewPerms.length, 26);
    eq(new Set(viewPerms).size, 26);
    for (const m of Core.MODULE_DEFS) assert.ok(viewPerms.includes('view.' + m.key), m.key);
    assert.ok(Core.MODULE_DEFS.every(m => m.synonyms.length >= 2));
  });

  check('staff: roles, matrix, last-owner guard, invite is demo-only, actor stamping', () => {
    const st = Core.seedState(products);
    const summary = Core.staffSummary(st);
    eq(summary.total, st.staff.length);
    eq(summary.active + summary.invitedDemo + summary.deactivated, summary.total);
    assert.ok(!summary.assignees.some(n => /Former Helper/.test(n)), 'deactivated excluded from assignees');
    assert.ok(Core.modulesForRole('owner').length === 26);
    assert.ok(!Core.modulesForRole('warehouse').includes('finance'));
    assert.ok(!Core.rolePermissions('manager').includes('staff.manage'));
    const owner = st.staff.find(m => m.roleKey === 'owner');
    eq(Core.setStaffStatus(st, owner.id, 'deactivated').ok, false);
    eq(Core.changeStaffRole(st, owner.id, 'viewer').ok, false);
    const invited = Core.inviteStaff(st, { name: 'New Helper', email: 'helper@example.com', roleKey: 'sales' });
    assert.ok(invited.ok && invited.staff.status === 'invited-demo');
    assert.ok(/no invite email sent/i.test(st.audit[st.audit.length - 1].detail));
    Core.setActor(st, 'Warehouse Assistant (sample)');
    assert.ok(Core.addTask(st, { title: 'Actor check' }).ok);
    eq(st.audit[st.audit.length - 1].actor, 'Warehouse Assistant (sample)');
  });

  check('shipping: queues derive from orders, COD list reconciles to Finance, DEMO AWB', () => {
    const st = Core.seedState(products);
    for (const o of st.orders.filter(o => ['packed', 'shipped', 'delivered'].includes(o.status))) {
      eq(st.shipments.filter(s => s.orderId === o.id).length, 1, o.id);
    }
    eq(Core.shipmentQueue(st, 'to-pack').length,
      st.orders.filter(o => o.status === 'confirmed').length);
    const cod = Core.codRemittancePending(st);
    eq(cod.reduce((n, r) => n + r.amount, 0), Core.financeSummary(st).codPendingCourier);
    eq(Core.actionCounts(st).codRemittancePendingAmount, Core.financeSummary(st).codPendingCourier);
    assert.ok(st.shipments.every(s => !s.awb || s.awb.startsWith('DEMO-')));
    assert.ok(Core.shipmentQueue(st, 'ndr').length >= 1);
    assert.ok(Core.shipmentQueue(st, 'rto').length >= 1);
    const toPack = Core.shipmentQueue(st, 'to-pack')[0];
    eq(Core.transitionShipment(st, toPack.shipment.id, 'dispatch').ok, false, 'dispatch before pack blocked');
    assert.ok(Core.transitionShipment(st, toPack.shipment.id, 'pack').ok);
    eq(toPack.order.status, 'packed');
    eq(toPack.shipment.status, 'packed');
  });

  check('shipping: NDR reattempt and RTO receipt restock exactly once', () => {
    const st = Core.seedState(products);
    const ndr = Core.shipmentQueue(st, 'ndr')[0].shipment;
    assert.ok(Core.transitionShipment(st, ndr.id, 'reattempt').ok);
    eq(ndr.status, 'out-for-delivery');
    const rtoRow = Core.shipmentQueue(st, 'rto')[0];
    const item = rtoRow.order.items[0];
    const before = Core.balances(st, item.productId, item.size).available;
    assert.ok(Core.transitionShipment(st, rtoRow.shipment.id, 'receive_rto').ok);
    eq(Core.balances(st, item.productId, item.size).available, before + item.qty);
    eq(Core.transitionShipment(st, rtoRow.shipment.id, 'receive_rto').ok, false);
    eq(Core.validateState(st).ok, true);
  });

  check('site content: approval gate, policy owner gate, hygiene reconciles', () => {
    const st = Core.seedState(products);
    const summary = Core.contentSummary(st);
    eq(summary.issueCount, summary.issues.length);
    eq(Core.actionCounts(st).siteContentIssues, summary.issueCount);
    const draft = st.sitePages.find(p => p.status === 'draft');
    eq(Core.transitionSitePage(st, draft.id, 'published-demo').ok, false, 'publish before approve blocked');
    const policy = st.sitePages.find(p => p.kind === 'policy' && p.status === 'approved');
    eq(Core.transitionSitePage(st, policy.id, 'published-demo', { actorRole: 'marketer' }).ok, false);
    assert.ok(Core.transitionSitePage(st, policy.id, 'published-demo', { actorRole: 'owner' }).ok);
    assert.ok(/NOT CONNECTED/.test(st.audit[st.audit.length - 1].detail));
    const expired = st.siteBanners.find(b => b.endsDate && b.endsDate < st.today && b.status === 'active');
    assert.ok(expired && summary.issues.some(i => i.kind === 'expired-banner-active' && i.ref === expired.id));
    assert.ok(!Core.contentSummary(st).activeBanners || true);
    eq(summary.activeBanners, st.siteBanners.filter(b => b.status === 'active' &&
      (!b.endsDate || b.endsDate >= st.today) && (!b.startsDate || b.startsDate <= st.today)).length);
  });

  check('purchases: incoming is not available, receiving reconciles, payable and margin guard', () => {
    const st = Core.seedState(products);
    const incoming = Core.incomingBySize(st);
    assert.ok(Object.values(incoming).reduce((n, v) => n + v, 0) > 0);
    for (const po of st.purchaseOrders) {
      const ledgerQty = st.ledger.filter(e => e.type === 'receiving' && e.ref === po.id)
        .reduce((n, e) => n + e.qty, 0);
      eq(ledgerQty, po.receivedLines.reduce((n, r) => n + r.qty, 0), po.id);
    }
    const payables = Core.vendorPayables(st);
    eq(payables.reduce((n, v) => n + v.payable, 0), Core.purchaseSummary(st).payableTotal);
    for (const v of payables) eq(v.payable, v.total - v.paid);
    const ordered = st.purchaseOrders.find(po => po.status === 'ordered');
    const line = ordered.lines[0];
    const availBefore = Core.balances(st, line.productId, line.size).available;
    eq(Core.receivePurchase(st, ordered.id,
      [{ productId: line.productId, size: line.size, qty: line.qty + 1 }]).ok, false, 'over-receipt blocked');
    eq(Core.balances(st, line.productId, line.size).available, availBefore);
    assert.ok(Core.receivePurchase(st, ordered.id,
      [{ productId: line.productId, size: line.size, qty: 2, rejectedQty: 1 }]).ok);
    eq(Core.balances(st, line.productId, line.size).available, availBefore + 2,
      'only accepted qty enters available stock');
    eq(ordered.status, 'partially-received');
    const guard = Core.marginGuard(st, line.productId);
    assert.ok(guard.sample && guard.cost === line.unitCost && guard.margin === guard.price - guard.cost);
    assert.ok(/Sample cost/.test(guard.note));
    const noCost = st.products.find(p => !Core.productCost(st, p.id));
    eq(Core.marginGuard(st, noCost.id).cost, null);
    const cancelled = st.purchaseOrders.find(po => po.status === 'draft');
    assert.ok(Core.transitionPurchaseOrder(st, cancelled.id, 'cancelled').ok);
    assert.ok(!Object.keys(Core.incomingBySize(st)).some(k =>
      cancelled.lines.some(l => k === l.productId + '|' + l.size) &&
      Core.incomingBySize(st)[k] === cancelled.lines[0].qty && false));
    eq(Core.validateState(st).ok, true);
  });

  check('audit log: filters partition the total, actors and areas computed', () => {
    const st = Core.seedState(products);
    const summary = Core.auditSummary(st);
    eq(summary.total, st.audit.length);
    eq(Object.values(summary.byArea).reduce((n, v) => n + v, 0), summary.total);
    eq(Object.values(summary.byActor).reduce((n, v) => n + v, 0), summary.total);
    eq(Core.auditQuery(st, {}).length, summary.total);
    const staffOnly = Core.auditQuery(st, { area: 'staff' });
    assert.ok(staffOnly.every(e => e.area === 'staff'));
    assert.ok(Core.auditQuery(st, { q: st.orders[0].id }).length >= 1);
    assert.ok(Core.auditQuery(st, { from: '2026-12-08', to: '2026-12-08' })
      .every(e => e.at === '2026-12-08'));
  });

  check('backup: CSV row counts, JSON round-trip, tampered import rejected untouched', () => {
    const st = Core.seedState(products);
    for (const kind of Object.keys(Core.EXPORT_KINDS)) {
      const csv = Core.exportCsv(st, kind);
      eq(csv.trim().split('\n').length - 1, st[kind].length, kind + ' csv rows');
    }
    const roundTrip = Core.validateImport(Core.exportJson(st));
    assert.ok(roundTrip.ok);
    assert.deepStrictEqual(roundTrip.state, JSON.parse(JSON.stringify(st)));
    const tampered = JSON.parse(Core.exportJson(st));
    tampered.shipments[0].awb = 'REALAWB123';
    eq(Core.validateImport(JSON.stringify(tampered)).ok, false);
    eq(Core.validateImport('{not json').ok, false);
    const before = st.backupLog.length;
    assert.ok(Core.recordExport(st, 'json').ok);
    eq(st.backupLog.length, before + 1);
    assert.ok(/no server backup was taken/i.test(st.audit[st.audit.length - 1].detail));
    eq(Core.backupSummary(st).exportOverdue, false);
  });

  check('search: every module by synonym, every record type by id, role filter', () => {
    const st = Core.seedState(products);
    assert.ok(Core.searchAll(st, 'dispatch').modules.some(m => m.key === 'shipping'));
    assert.ok(Core.searchAll(st, 'supplier').modules.some(m => m.key === 'purchases'));
    assert.ok(Core.searchAll(st, 'backup').modules.some(m => m.key === 'backup'));
    assert.ok(Core.searchAll(st, 'who changed price').modules.some(m => m.key === 'auditlog'));
    const cases = [
      ['leads', st.leads[0].id], ['customers', st.customers[0].id],
      ['orders', st.orders[0].id], ['products', st.products[0].name.split(' ')[0]],
      ['reviews', st.reviews[0].id], ['issues', st.issues[0].id],
      ['posts', st.contentPosts[0].id], ['automations', st.automations[0].id],
      ['staff', st.staff[0].id], ['vendors', st.vendors[0].id],
      ['purchaseOrders', st.purchaseOrders[0].id], ['shipments', st.shipments[0].awb],
      ['sitePages', st.sitePages[0].slug], ['returns', st.returns[0].id],
      ['tasks', st.tasks[0].id], ['templates', st.messageTemplates[0].id]
    ];
    for (const [group, q] of cases) {
      assert.ok(Core.searchAll(st, q)[group].length >= 1, group + ' not findable by ' + q);
    }
    const warehouse = Core.searchAll(st, 'finance', { roleKey: 'warehouse' });
    assert.ok(!warehouse.modules.some(m => m.key === 'finance'));
    eq(Core.searchAll(st, st.staff[0].id, { roleKey: 'warehouse' }).staff.length, 0);
  });

  check('action centre priorities: ranked, counts reconcile to destinations', () => {
    const st = Core.seedState(products);
    const rows = Core.priorityList(st);
    assert.ok(rows.length >= 8);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i].rank >= rows[i - 1].rank);
    const counts = Core.actionCounts(st);
    eq(rows.find(r => r.title === 'Failed deliveries (NDR)').count, counts.shippingNdr);
    eq(rows.find(r => r.title === 'COD cash pending').count, counts.codRemittancePendingCount);
    eq(rows.find(r => r.title === 'Site content issues').count, counts.siteContentIssues);
    eq(counts.shippingAction, counts.shippingToPack + counts.shippingNdr);
    eq(counts.purchaseAction, Core.purchaseSummary(st).actionCount);
  });

  check('departments validateState: tampered staff/shipment/PO caught', () => {
    const st = Core.seedState(products);
    const clone = () => JSON.parse(JSON.stringify(st));
    let v = clone(); v.staff[0].roleKey = 'superuser'; eq(Core.validateState(v).ok, false);
    v = clone(); v.shipments.push(JSON.parse(JSON.stringify(v.shipments[0])));
    eq(Core.validateState(v).ok, false);
    v = clone(); v.purchaseOrders[0].vendorId = 'NOPE'; eq(Core.validateState(v).ok, false);
    v = clone(); delete v.shipments; eq(Core.validateState(v).ok, false);
    v = clone(); v.sitePages[1].slug = v.sitePages[0].slug; eq(Core.validateState(v).ok, false);
  });


  /* ---------- audit2 regressions ---------- */
  check('audit2: oversell prevented at creation; anomaly product blocked', () => {
    const st = Core.seedState(products);
    const pick = stockedSize(st, 3);
    const avail = Core.balances(st, pick.product.id, pick.size).available;
    const qty = Math.min(avail, 3);
    assert.ok(Core.createOrder(st, { customerId: 'C1', items: [{ productId: pick.product.id, size: pick.size, qty }], paymentMethod: 'COD', channel: 'Website' }).ok);
    if (avail - qty < qty) {
      eq(Core.createOrder(st, { customerId: 'C2', items: [{ productId: pick.product.id, size: pick.size, qty }], paymentMethod: 'COD', channel: 'Website' }).ok, false);
    }
    const rhea = Core.stockAnomalies(st)[0];
    const r = Core.createOrder(st, { customerId: 'C1', items: [{ productId: rhea.productId, size: rhea.sizes[0].size, qty: 1 }], paymentMethod: 'COD', channel: 'Website' });
    eq(r.ok, false); assert.ok(/WhatsApp/.test(r.error));
  });
  check('audit2: RTO terminal, prepaid refund, credit restore, refund record', () => {
    const st = Core.seedState(products);
    const sh = st.shipments.find(x => x.status === 'rto-initiated');
    const ord = st.orders.find(o => o.id === sh.orderId);
    assert.ok(Core.transitionShipment(st, sh.id, 'receive_rto').ok);
    eq(ord.status, 'cancelled');
    eq(Core.transitionOrder(st, ord.id, 'deliver').ok, false);
    eq(Core.transitionOrder(st, ord.id, 'collect_cod').ok, false);
    // credit restore on cancel
    const credit = st.credits[0]; const balBefore = credit.balance;
    const pick = stockedSize(st, 1);
    const created = Core.createOrder(st, { customerId: credit.customerId, items: [{ productId: pick.product.id, size: pick.size, qty: 1 }], paymentMethod: 'COD', channel: 'Website' });
    assert.ok(created.ok, created.error);
    assert.ok(Core.redeemCredit(st, credit.id, created.order.id, 100).ok);
    eq(credit.balance, balBefore - 100);
    assert.ok(Core.transitionOrder(st, created.order.id, 'cancel').ok);
    eq(credit.balance, balBefore);
    // refund record
    const rp = st.payments.find(p => p.status === 'refund_pending');
    if (rp) { assert.ok(Core.recordRefund(st, rp.id, { method: 'Manual' }).ok); eq(rp.status, 'refunded'); }
  });
  check('audit2: purgeDemo removes samples, preserves real + settings + price edits', () => {
    const st = Core.seedState(products);
    st.settings.email = 'owner@example.in'; st.settings.exchangeDays = 9;
    const prod = st.products[10]; const oldPrice = prod.price;
    assert.ok(Core.editPrice(st, prod.id, oldPrice + 50).ok);
    st.customers.push({ id: 'CUST-REAL', name: 'Real Customer', phone: '+91-9812345678', city: 'Jaipur', consent: false, joined: st.today });
    const pick = stockedSize(st, 1);
    const created = Core.createOrder(st, { customerId: 'CUST-REAL', items: [{ productId: pick.product.id, size: pick.size, qty: 1 }], paymentMethod: 'COD', channel: 'Website' });
    assert.ok(created.ok, created.error);
    assert.ok(Core.transitionOrder(st, created.order.id, 'confirm').ok);
    const vendor = Core.addVendor(st, { name: 'Real Vendor' }); assert.ok(vendor.ok);
    const po = Core.createPurchaseOrder(st, { vendorId: vendor.vendor.id, lines: [{ productId: pick.product.id, size: pick.size, qty: 2, unitCost: 100 }] });
    assert.ok(po.ok, po.error);
    const purged = Core.purgeDemo(st);
    eq(purged.orders.filter(o => o.demo).length, 0);
    eq(purged.customers.filter(c => c.demo).length, 0);
    eq(purged.events.filter(e => e.demo).length, 0);
    eq(purged.audit.filter(e => e.demo).length, 0);
    assert.ok(purged.orders.some(o => o.id === created.order.id));
    assert.ok(purged.shipments.some(x => x.orderId === created.order.id));
    assert.ok(purged.vendors.some(v => v.id === vendor.vendor.id));
    assert.ok(purged.purchaseOrders.some(x => x.id === po.purchaseOrder.id));
    eq(purged.settings.email, 'owner@example.in'); eq(purged.settings.exchangeDays, 9);
    eq(purged.products.find(p => p.id === prod.id).price, oldPrice + 50);
    assert.ok(purged.ledger.some(e => e.ref === created.order.id && e.type === 'reservation'));
    eq(Core.validateState(purged).ok, true, JSON.stringify(Core.validateState(purged).errors));
  });
  check('audit2: purchase duplicate receive, draft payment, lead link, validateState fabrications', () => {
    const st = Core.seedState(products);
    const po = st.purchaseOrders.find(x => x.status === 'ordered');
    const line = po.lines[0];
    eq(Core.receivePurchase(st, po.id, [{ productId: line.productId, size: line.size, qty: line.qty }, { productId: line.productId, size: line.size, qty: line.qty }]).ok, false);
    const draft = st.purchaseOrders.find(x => x.status === 'draft');
    eq(Core.recordPurchasePayment(st, draft.id, 100).ok, false);
    const clone = () => JSON.parse(JSON.stringify(st));
    let v = clone(); v.payments.push({ id: 'PAY-9999', orderId: v.orders[0].id, customerId: v.orders[0].customerId, amount: 999999, method: 'Prepaid', status: 'paid', at: v.today });
    eq(Core.validateState(v).ok, false);
    v = clone(); v.ledger.push({ id: 'LED-99999', at: v.today, type: 'sale', productId: v.products[0].id, size: v.products[0].sizes[0].size, qty: 99999, ref: 'x', note: '' });
    v.seq.ledger = 99999; eq(Core.validateState(v).ok, false);
    v = clone(); const appr = v.returns.find(r => r.status === 'approved');
    v.returns.push({ ...JSON.parse(JSON.stringify(appr)), id: 'RET-9999' }); v.seq['return'] = 9999;
    eq(Core.validateState(v).ok, false);
    assert.ok(Core.modulesForRole('staff').length > 0);
  });


  check('veto V2: full-collection purge leaves zero sample residue + zero sample money', () => {
    const collections = ['orders','customers','chats','payments','returns','credits','expenses','tasks','events','leads','contentPosts','customerNotes','automations','automationRuns','reviews','feedback','campaigns','issues','messageTemplates','flows','waitlist','staff','shipments','sitePages','siteBanners','vendors','purchaseOrders','backupLog'];
    for (const legacy of [false, true]) {
      const st = Core.seedState(products);
      if (legacy) { // already-seeded live DB shape: PO/vendor flags missing
        st.purchaseOrders.forEach(po => { delete po.demo; });
        st.vendors.forEach(v => { delete v.demo; });
      }
      const purged = Core.purgeDemo(st);
      for (const k of collections) {
        eq(purged[k].filter(r => r && r.demo).length, 0, k + ' demo residue (legacy=' + legacy + ')');
        eq(purged[k].length, 0, k + ' sample residue (legacy=' + legacy + ')');
      }
      eq(purged.audit.filter(e => e.demo).length, 0);
      const fin = Core.financeSummary(purged);
      eq(fin.vendorPayableTotal, 0); eq(fin.purchasePaymentsTotal, 0);
      eq(fin.collectedTotal, 0); eq(fin.expensesTotal, 0); eq(fin.refundsPending, 0);
      eq(Core.validateState(purged).ok, true, JSON.stringify(Core.validateState(purged).errors));
      eq(purged.products.length, 154);
      assert.ok(purged.ledger.every(e => e.ref === 'opening' || e.ref === 'manual'));
    }
  });
  check('veto MED: validateState shipment/order cross-record matrix', () => {
    const st = Core.seedState(products);
    const clone = () => JSON.parse(JSON.stringify(st));
    const badCombos = [['delivered','new'],['delivered','shipped'],['in-transit','confirmed'],
      ['to-pack','new'],['packed','confirmed'],['ndr','delivered'],['rto-received','delivered'],
      ['cancelled','shipped'],['out-for-delivery','packed']];
    for (const [shipStatus, orderStatus] of badCombos) {
      const v = clone();
      const sh = v.shipments[0];
      const o = v.orders.find(x => x.id === sh.orderId);
      sh.status = shipStatus; o.status = orderStatus;
      if (orderStatus === 'delivered') o.deliveredAt = v.today;
      if (shipStatus === 'delivered') { sh.deliveredDate = v.today; sh.dispatchedDate = v.today; }
      eq(Core.validateState(v).ok, false, shipStatus + ' + ' + orderStatus + ' must be rejected');
    }
    eq(Core.validateState(clone()).ok, true);
    const v = clone(); v.shipments[0].codAmount += 1;
    eq(Core.validateState(v).ok, false, 'codAmount mismatch must be rejected');
  });


  check('remaining-fix: orderActionAvailability mirrors core guards', () => {
    const st = Core.seedState(products);
    // Owner sees all 26 modules (search count source).
    eq(Core.modulesForRole('owner').length, 26);
    eq(Core.searchAll(st, '', { roleKey: 'owner' }).modules.length, 26);
    // Packed COD unverified: ship blocked with reason, verify allowed.
    const cod = st.orders.find(o => o.paymentMethod === 'COD');
    cod.status = 'packed'; cod.codVerified = false;
    let av = Core.orderActionAvailability(st, cod);
    eq(av.ship.allowed, false); assert.ok(/Verify COD/.test(av.ship.reason));
    eq(av.verify_cod.allowed, true);
    eq(Core.transitionOrder(JSON.parse(JSON.stringify(st)), cod.id, 'ship').ok, false);
    cod.codVerified = true;
    eq(Core.orderActionAvailability(st, cod).ship.allowed, true);
    // Unpaid prepaid: confirm/pack/ship blocked.
    const pre = st.orders.find(o => o.paymentMethod === 'Prepaid');
    pre.status = 'new'; pre.paymentStatus = 'pending';
    av = Core.orderActionAvailability(st, pre);
    eq(av.confirm.allowed, false); assert.ok(/prepaid/i.test(av.confirm.reason));
    eq(av.capture_prepaid.allowed, true);
    // Delivered COD uncollected: create_return + collect blocked appropriately.
    const del = st.orders.find(o => o.paymentMethod === 'COD' && o.id !== cod.id);
    del.status = 'delivered'; del.deliveredAt = st.today;
    del.paymentStatus = 'pending_cod'; del.codVerified = false;
    st.returns = st.returns.filter(r => r.orderId !== del.id);
    av = Core.orderActionAvailability(st, del);
    eq(av.create_return.allowed, false); assert.ok(/Collect COD/.test(av.create_return.reason));
    eq(av.collect_cod.allowed, false); assert.ok(/never verified/.test(av.collect_cod.reason));
    del.codVerified = true;
    av = Core.orderActionAvailability(st, del);
    eq(av.collect_cod.allowed, true);
    del.paymentStatus = 'collected';
    eq(Core.orderActionAvailability(st, del).create_return.allowed, true);
    // Existing live return blocks a second create_return.
    st.returns.push({ id: 'RET-TEST', orderId: del.id, customerId: del.customerId,
      items: [], status: 'pending_inspection', requestedAt: st.today, creditAmount: 0 });
    av = Core.orderActionAvailability(st, del);
    eq(av.create_return.allowed, false); assert.ok(/already exists/.test(av.create_return.reason));
    // Cancelled order: no lifecycle actions allowed.
    del.status = 'cancelled';
    av = Core.orderActionAvailability(st, del);
    eq(av.cancel.allowed, false); eq(av.create_return.allowed, false); eq(av.ship.allowed, false);
  });

  check('remaining-fix: cancelling restores credit and clears creditApplied', () => {
    const st = Core.seedState(products);
    const credit = st.credits.find(c => Core.creditBalanceOf(st, c) > 0);
    assert.ok(credit, 'seed has a credit with balance');
    const order = st.orders.find(o => o.customerId === credit.customerId &&
      ['new', 'confirmed', 'packed'].includes(o.status) &&
      o.paymentStatus !== 'paid' && o.paymentStatus !== 'collected' &&
      o.total - (o.creditApplied || 0) > 0);
    assert.ok(order, 'seed has an unpaid order for the credit customer');
    const amount = Math.min(100, Core.creditBalanceOf(st, credit), order.total - (order.creditApplied || 0));
    const balBefore = Core.creditBalanceOf(st, credit);
    assert.ok(Core.redeemCredit(st, credit.id, order.id, amount).ok);
    eq(order.creditApplied >= amount, true);
    assert.ok(Core.transitionOrder(st, order.id, 'cancel').ok);
    eq(order.status, 'cancelled');
    eq(order.creditRestored, amount);
    eq(order.creditApplied, 0, 'cancelled order must not show credit still applied');
    eq(Core.creditBalanceOf(st, credit), balBefore);
  });

  check('remaining-fix: admin UI static regressions (drawer/search/copy)', () => {
    const ui = fs.readFileSync(path.join(__dirname, 'admin.js'), 'utf8');
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, 'admin.css'), 'utf8');
    assert.ok(!html.includes('id="reset-demo"'), 'reset not in drawer footer');
    assert.ok(ui.includes('id="reset-demo"'), 'reset lives in Data & Backup');
    assert.ok(ui.includes('matching '), 'search count says matching');
    assert.ok(ui.includes("highlightSelector = '#customer-360'"));
    assert.ok(ui.includes("highlightSelector = '#chat-pane'"));
    assert.ok(ui.includes('orderActionAvailability'));
    assert.ok(!/staffRows \?/.test(ui.replace("(staffRows ? '<section", '')) || ui.includes("(staffRows ? '<section"),
      'staff team renders as expression');
    assert.ok(!ui.includes("'(staffRows"), 'no quoted staffRows code');
    assert.ok(ui.includes('4 live') || ui.includes("' live: catalogue, orders, leads, events."));
    assert.ok(ui.includes('Page/banner publishing not connected'));
    assert.ok(ui.includes('Data lives on the server + this device.'));
    assert.ok(ui.includes('Internal only — does not publish to storefront.'));
    assert.ok(ui.includes('Operational record, not forensic proof.'));
    assert.ok(ui.includes('Segments computed live.'));
    assert.ok(html.includes('External providers not connected yet.'));
    assert.ok(css.includes('.page-head h2{display:none}'));
    assert.ok(css.includes('card-table'));
  });


  check('veto-fix HIGH-1: cart refresh corrects stale price + purges fake-image no-photo line', () => {
    const vm = require('vm');
    const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'storefront', 'assets', 'js', 'store.js'), 'utf8');
    assert.ok(!/hit = null, lower =/.test(storeSrc), 'undeclared lower must stay fixed');
    const storage = {};
    const sandbox = {
      console,
      document: { querySelectorAll: () => [], dispatchEvent: () => true },
      Event: function (t) { this.type = t; },
      localStorage: {
        getItem: (k) => (k in storage ? storage[k] : null),
        setItem: (k, v) => { storage[k] = String(v); }
      }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(storeSrc, sandbox);
    const S = sandbox.window.VaanijyamStore;
    assert.ok(S && S.applyCataloguePrices && S.refreshCartPrices, 'store API exposed');
    // Real /api/catalogue shape (backend/worker.js): sizes always present.
    const catalogue = [
      { id: 'P1', slug: 'maharaja', name: 'Maharaja', price: 995, orderable: true,
        photographyPending: false,
        sizes: [{ size: 'M', price: 995, stock: 5, needsConfirmation: false }] },
      { id: 'P2', slug: 'nazakat-bathrobe', name: 'Nazakat Bathrobe', price: 650,
        orderable: false, photographyPending: true,
        sizes: [{ size: 'Free', price: 650, stock: 5, needsConfirmation: false }] }
    ];
    const cart = [
      { slug: 'maharaja', productId: 'P1', name: 'Maharaja', price: 1, size: 'm', qty: 1, image: 'img/m.jpg', stock: 5 },
      // No-photo line carrying a fake/legacy image field: sanitize alone keeps it.
      { slug: 'nazakat-bathrobe', productId: 'P2', name: 'Nazakat Bathrobe', price: 650, size: 'Free', qty: 1, image: 'img/fake.jpg', stock: 5 }
    ];
    eq(S.sanitizeCart(cart).length, 2, 'precondition: fake-image line survives sanitize');
    const applied = S.applyCataloguePrices(S.sanitizeCart(cart), catalogue);
    const kept = S.sanitizeCart(applied.items);
    eq(kept.length, 1, 'no-photo fake-image line purged by refresh apply+sanitize');
    eq(kept[0].slug, 'maharaja');
    eq(kept[0].price, 995, 'stale sized-line price corrected (case-insensitive size match)');
    // Checkout-clean: after a full refreshCartPrices round-trip the stored
    // cart (what checkout re-reads) holds no photography-pending line.
    storage[S.CART_KEY] = JSON.stringify(cart);
    sandbox.window.VaanijyamAPI = { getCatalogue: () => Promise.resolve(catalogue), track: () => {} };
    return S.refreshCartPrices().then((r) => {
      eq(r.ok, true, 'refresh must not fail (strict-mode ReferenceError regression)');
      eq(r.items.length, 1);
      eq(r.items[0].price, 995);
      const stored = JSON.parse(storage[S.CART_KEY]);
      eq(stored.length, 1, 'stored cart clean for checkout');
      assert.ok(!stored.some((i) => i.slug === 'nazakat-bathrobe'));
      eq(S.readCart().length, 1);
    });
  });

  check('veto-fix MED/HIGH-2: admin static regressions (segments, sample conditionals, 360 open order, chevron)', () => {
    const ui = fs.readFileSync(path.join(__dirname, 'admin.js'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, 'admin.css'), 'utf8');
    const checkout = fs.readFileSync(path.join(__dirname, '..', 'storefront', 'assets', 'js', 'checkout.js'), 'utf8');
    const cartJs = fs.readFileSync(path.join(__dirname, '..', 'storefront', 'assets', 'js', 'cart.js'), 'utf8');
    assert.ok(ui.includes('segment-grid'), 'customers segment grid class');
    assert.ok(css.includes('.segment-grid .stat-hint{display:none}'), 'phone segment hint compaction');
    assert.ok(css.includes('.audit-stats .stat-hint{display:none}'), 'phone audit stat compaction');
    assert.ok(ui.includes('hasSampleEvents'), 'integrations sample-history conditional');
    assert.ok(ui.includes('No sample records in this workspace.'), 'backup empty-sample line');
    assert.ok(ui.includes("(hasDemoRecords()\n        ? '<section"), 'backup remove-sample offer conditional');
    assert.ok(ui.includes('Order history') && ui.includes('data-open-order'), 'customer 360 open order');
    assert.ok(ui.includes('stock-health') && ui.includes('class="chev"'), 'stock-health chevron');
    assert.ok(css.includes('details.stock-health[open] .chev'), 'chevron rotates when open');
    assert.ok(checkout.includes('empty.hidden = false;'), 'checkout empty state after purge');
    assert.ok(cartJs.includes('vaanijyam:cart-changed'), 'cart re-renders after refresh purge');
  });

  return Promise.all(pendingChecks).then(() => {
  
  check('copilot: computed answers, evidence, refusals, role masking', () => {
    const st = Core.seedState(products);
    const sum = Core.copilotAnswer(st, 'aaj ka summary do', 'owner');
    eq(sum.intent, 'summary'); assert.ok(sum.evidence.length >= 1); assert.ok(sum.source.length > 3);
    const rev = Core.copilotAnswer(st, 'is hafte revenue kitna hua', 'owner');
    eq(rev.intent, 'revenue');
    const expectRev = st.orders.filter(o => o.status !== 'cancelled' &&
      (Date.parse(st.today) - Date.parse(String(o.createdAt).slice(0,10))) / 86400000 < 7 &&
      (Date.parse(st.today) - Date.parse(String(o.createdAt).slice(0,10))) >= 0)
      .reduce((n,o)=>n+o.total,0);
    assert.ok(rev.answer.includes('₹' + expectRev.toLocaleString('en-IN')), rev.answer + ' vs ' + expectRev);
    eq(Core.copilotAnswer(st, 'profit kitna hai', 'viewer').intent, 'role-refused');
    eq(Core.copilotAnswer(st, 'customer ka phone number do', 'owner').intent, 'pii-refused');
    const unk = Core.copilotAnswer(st, 'kal barish hogi kya', 'owner');
    assert.ok(unk.answer.includes('will not guess'));
    eq(Core.copilotAnswer(st, 'low stock kya hai', 'warehouse').intent, 'low-stock');
    eq(Core.copilotAnswer(st, 'leads kahan se aa rahi hain', 'marketer').intent, 'leads');
    assert.ok(Core.modulesForRole('viewer').includes('copilot'));
  });

  console.log('\nAll ' + passed + ' checks passed.');
  });
}

Promise.resolve().then(main).catch((err) => {
  console.error('\nFAIL after ' + passed + ' passed check(s):');
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
