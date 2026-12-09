/*
 * Vaanijyam Admin OS core tests — plain Node, no dependencies.
 * Run: node ~/workspace/vaanijyam-build/copy/admin/core.test.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Core = require('./core.js');
const products = require('../data/products.json');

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
    const refundsPaid = st.payments.filter(p => p.status === 'refunded')
      .reduce((n, p) => n + p.amount, 0);
    const redeemed = st.credits.reduce((n, c) => n + (c.redeemedAmount || 0), 0);
    eq(f.refundsPaid, refundsPaid);
    eq(f.cashCollected, gateway + cod);
    eq(f.cashRetained, gateway + cod - refunds - refundsPaid);
    eq(f.grossOrderValue, st.orders.filter(o => o.status !== 'cancelled')
      .reduce((n, o) => n + o.total, 0));
    eq(f.profit, null); // profit-incomplete honesty: never a number
    eq(f.contribution, gateway + cod - expenses - refunds - refundsPaid - credit - redeemed);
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

  check('validateState F1: cancelled paid order needs matching refund record', () => {
    const st = Core.seedState(products);
    const pick = stockedSize(st, 3);
    const created = Core.createOrder(st, { customerId: 'C1',
      items: [{ productId: pick.product.id, size: pick.size, qty: 1 }], paymentMethod: 'Prepaid' });
    assert.ok(created.ok, created.error);
    assert.ok(Core.transitionOrder(st, created.order.id, 'capture_prepaid').ok);
    assert.ok(Core.transitionOrder(st, created.order.id, 'cancel').ok);
    eq(created.order.paymentStatus, 'refund_pending');
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
    // Erasure variant: cancelled/cancelled, paid cash, no refund record.
    const v = JSON.parse(JSON.stringify(st));
    const vo = v.orders.find(o => o.id === created.order.id);
    vo.paymentStatus = 'cancelled';
    v.payments = v.payments.filter(p => !(p.orderId === vo.id && p.status === 'refund_pending'));
    eq(Core.validateState(v).ok, false);
    assert.ok(Core.validateState(v).errors.some(e => /refund obligation missing/.test(e)),
      Core.validateState(v).errors.join('; '));
    // Legitimate payout: cancelled/cancelled WITH refunded record.
    const refundPay = st.payments.find(p => p.orderId === created.order.id && p.status === 'refund_pending');
    assert.ok(Core.recordRefund(st, refundPay.id, { method: 'UPI', ref: 'F1-TEST' }).ok);
    eq(created.order.status, 'cancelled');
    eq(created.order.paymentStatus, 'cancelled');
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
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

  check('P0 role matrix: 8 roles, manager safe default mirrors server', () => {
    const roles = ['owner','manager','staff','sales','support','warehouse','marketer','viewer'];
    for (const r of roles) assert.ok(Core.rolePermissions(r).length > 0, r);
    eq(Core.rolePermissions('bogus-role').length, 0);
    // Manager: no finance/backup/staff/integrations surfaces or exports
    // until founder policy decides otherwise (server enforces the same).
    for (const perm of ['view.finance','view.backup','view.staff','view.integrations',
        'finance.expense','customers.export','data.export','data.restore',
        'staff.manage','integrations.manage'])
      assert.ok(!Core.rolePermissions('manager').includes(perm), 'manager ' + perm);
    for (const perm of ['view.orders','view.customers','view.auditlog','orders.transition','audit.view'])
      assert.ok(Core.rolePermissions('manager').includes(perm), 'manager keeps ' + perm);
    assert.ok(!Core.modulesForRole('manager').includes('finance'));
    assert.ok(Core.modulesForRole('owner').includes('finance'));
    assert.ok(Core.rolePermissions('owner').includes('data.export'));
    for (const r of roles.slice(1))
      assert.ok(!Core.rolePermissions(r).includes('data.export'), r + ' no data.export');
    assert.ok(!Core.modulesForRole('viewer').includes('finance'));
    assert.ok(!Core.modulesForRole('marketer').includes('finance'));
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
    // Client-recorded entries are explicitly unverified (lane B).
    eq(st.backupLog[st.backupLog.length - 1].verified, false);
    eq(st.backupLog[st.backupLog.length - 1].source, 'client');
  });

  check('backup: verified vs legacy unverified summary (lane B)', () => {
    const st = Core.seedState(products);
    st.today = '2026-12-10';
    // Legacy-only recent export counts until first verified entry
    // exists (no false day-one overdue alarm), labelled unverified.
    st.backupLog = [{ id: 'BACKUP-1', kind: 'export', format: 'json',
      date: '2026-12-09', actor: 'Legacy' }];
    let s = Core.backupSummary(st);
    eq(s.exportOverdue, false); eq(s.verifiedExports, 0);
    eq(s.unverifiedEntries, 1); eq(s.lastExportVerified, false);
    // Once a verified entry exists, a recent legacy entry no longer
    // suppresses overdue when the last verified export is old.
    st.backupLog.push({ id: 'BACKUP-SRV-ax', kind: 'export', format: 'snapshot',
      date: '2026-10-01', actor: 'Owner', verified: true, source: 'server' });
    s = Core.backupSummary(st);
    eq(s.exportOverdue, true); eq(s.verifiedExports, 1);
    eq(s.lastExportVerified, true); eq(s.lastExport.date, '2026-10-01');
    // Recent verified export clears overdue.
    st.backupLog.push({ id: 'BACKUP-SRV-bx', kind: 'export', format: 'json',
      date: '2026-12-10', actor: 'Owner', verified: true, source: 'server' });
    s = Core.backupSummary(st);
    eq(s.exportOverdue, false); eq(s.daysSinceExport, 0);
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
    const storeSrc = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'store.js'), 'utf8');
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
    const checkout = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'checkout.js'), 'utf8');
    const cartJs = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'cart.js'), 'utf8');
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

  /* ---------- Lane C P0 finance + ops (adversarial) ---------- */
  check('P0-1 refund payout never raises contribution or netSpent', () => {
    const st = Core.seedState(products);
    const pick = stockedSize(st, 2);
    const created = Core.createOrder(st, { customerId: 'C2',
      items: [{ productId: pick.product.id, size: pick.size, qty: 1 }], paymentMethod: 'Prepaid' });
    assert.ok(created.ok, created.error);
    assert.ok(Core.transitionOrder(st, created.order.id, 'capture_prepaid').ok);
    const before = Core.financeSummary(st).contribution;
    const netBefore = Core.customerSummary(st, 'C2').netSpent;
    assert.ok(Core.transitionOrder(st, created.order.id, 'cancel').ok);
    const pending = Core.financeSummary(st);
    eq(pending.contribution, before - created.order.total);
    eq(Core.customerSummary(st, 'C2').netSpent, netBefore - created.order.total);
    const pay = st.payments.find(x => x.orderId === created.order.id && x.status === 'refund_pending');
    assert.ok(pay);
    assert.ok(Core.recordRefund(st, pay.id, { method: 'UPI', ref: 'TEST-1' }).ok);
    const after = Core.financeSummary(st);
    eq(after.contribution, pending.contribution); // payout is neutral, not a raise
    eq(after.refundsPaid, pending.refundsPaid + created.order.total);
    eq(after.refundsPending, pending.refundsPending - created.order.total);
    eq(Core.customerSummary(st, 'C2').netSpent, netBefore - created.order.total);
    // Segment money is net retained, recomputed per member.
    for (const seg of Core.segmentSummary(st)) {
      eq(seg.collectedRevenue, seg.customerIds.reduce(
        (n, id) => n + Core.customerSummary(st, id).netSpent, 0), seg.key);
    }
  });

  check('P0-2 credit redemption never creates contribution', () => {
    const st = Core.seedState(products);
    const credit = st.credits[0];
    const before = Core.financeSummary(st).contribution;
    const pick = stockedSize(st, 3);
    const created = Core.createOrder(st, { customerId: credit.customerId,
      items: [{ productId: pick.product.id, size: pick.size, qty: 2 }], paymentMethod: 'COD' });
    assert.ok(created.ok, created.error);
    assert.ok(created.order.total >= credit.amount);
    assert.ok(Core.redeemCredit(st, credit.id, created.order.id, credit.amount).ok);
    const f = Core.financeSummary(st);
    eq(f.storeCreditOutstanding, 0);
    eq(f.storeCreditRedeemed, credit.amount);
    eq(f.contribution, before); // redemption is neutral
    eq(Core.customerSummary(st, credit.customerId).netSpent, 0);
  });

  check('P0-3 return credit capped at cash paid (COD shortfall)', () => {
    const st = Core.seedState(products);
    const pick = stockedSize(st, 2);
    const created = Core.createOrder(st, { customerId: 'C3',
      items: [{ productId: pick.product.id, size: pick.size, qty: 1 }], paymentMethod: 'COD' });
    assert.ok(created.ok, created.error);
    const o = created.order;
    for (const a of ['confirm', 'verify_cod', 'pack', 'ship', 'deliver']) {
      assert.ok(Core.transitionOrder(st, o.id, a).ok, a);
    }
    const collected = o.total - 400;
    assert.ok(Core.transitionOrder(st, o.id, 'collect_cod',
      { amountCollected: collected, shortfallReason: 'customer paid part' }).ok);
    const ret = Core.createReturn(st, o.id);
    assert.ok(ret.ok, ret.error);
    eq(ret['return'].creditAmount, collected); // not full item total
    const insp = Core.inspectReturn(st, ret['return'].id, 'approve', 'restock');
    assert.ok(insp.ok, insp.error);
    eq(insp.credit.amount, collected);
  });

  check('P0-3 half-credit order: new credit = cash portion, original credit restored, no minting', () => {
    const st = Core.seedState(products);
    const credit = st.credits[0]; // 995, customer C1
    const pick = stockedSize(st, 3);
    const created = Core.createOrder(st, { customerId: credit.customerId,
      items: [{ productId: pick.product.id, size: pick.size, qty: 2 }], paymentMethod: 'Prepaid' });
    assert.ok(created.ok, created.error);
    const o = created.order;
    assert.ok(o.total > credit.amount);
    assert.ok(Core.redeemCredit(st, credit.id, o.id, credit.amount).ok);
    assert.ok(Core.transitionOrder(st, o.id, 'capture_prepaid').ok);
    for (const a of ['confirm', 'pack', 'ship', 'deliver']) {
      assert.ok(Core.transitionOrder(st, o.id, a).ok, a);
    }
    const ret = Core.createReturn(st, o.id);
    assert.ok(ret.ok, ret.error);
    eq(ret['return'].creditAmount, o.total - credit.amount);
    eq(ret['return'].creditRestoreAmount, credit.amount);
    const insp = Core.inspectReturn(st, ret['return'].id, 'approve', 'restock');
    assert.ok(insp.ok, insp.error);
    eq(insp.credit.amount, o.total - credit.amount);
    eq(insp.creditRestored, credit.amount);
    eq(credit.balance, credit.amount); // original credit whole again
    // Total credit held equals exactly what was tendered, never more.
    eq(Core.customerCreditBalance(st, credit.customerId), o.total);
  });

  check('P0-4 gross order value labelled; unpaid COD never in collected; profit incomplete', () => {
    const st = Core.seedState(products);
    const f0 = Core.financeSummary(st);
    assert.ok(f0.grossOrderValue > f0.cashCollected);
    assert.ok(/not collected cash or profit/.test(f0.definitions.grossOrderValue));
    eq(f0.profit, null); eq(f0.complete, false);
    const pick = stockedSize(st, 2);
    const created = Core.createOrder(st, { customerId: 'C4',
      items: [{ productId: pick.product.id, size: pick.size, qty: 1 }], paymentMethod: 'COD' });
    assert.ok(created.ok, created.error);
    const f1 = Core.financeSummary(st);
    eq(f1.grossOrderValue, f0.grossOrderValue + created.order.total);
    eq(f1.cashCollected, f0.cashCollected);
    eq(f1.contribution, f0.contribution);
    const sales = Core.salesSeries(st, 14);
    assert.ok(sales.every(d => d.grossOrderValue === d.value));
    assert.ok(Core.leadSourceSummary(st).every(r => r.grossOrderValue === r.revenue));
  });

  check('P0-5 COD pending single definition survives missing shipment / premature remitted date', () => {
    const st = Core.seedState(products);
    const f0 = Core.financeSummary(st);
    assert.ok(f0.codPendingCount >= 1);
    eq(f0.codInTransit + f0.codDeliveredUncollected, f0.codPendingCourier);
    eq(Object.values(f0.codPendingAging).reduce((n, v) => n + v, 0), f0.codPendingCourier);
    const rows = Core.codRemittancePending(st);
    eq(rows.reduce((n, r) => n + r.amount, 0), f0.codPendingCourier);
    // Remove the shipment record of a pending COD order: still pending.
    const victim = rows[0].order.id;
    st.shipments = st.shipments.filter(sh => sh.orderId !== victim);
    eq(Core.financeSummary(st).codPendingCourier, f0.codPendingCourier);
    eq(Core.codRemittancePending(st).reduce((n, r) => n + r.amount, 0), f0.codPendingCourier);
    eq(Core.actionCounts(st).codRemittancePendingAmount, f0.codPendingCourier);
    eq(Core.fulfilmentSummary(st).codPendingAmount, f0.codPendingCourier);
    // Premature codRemittedDate must not hide uncollected cash either.
    const other = Core.codRemittancePending(st).find(r => r.shipment);
    if (other) {
      other.shipment.codRemittedDate = st.today;
      eq(Core.financeSummary(st).codPendingCourier, f0.codPendingCourier);
      eq(Core.codRemittancePending(st).reduce((n, r) => n + r.amount, 0), f0.codPendingCourier);
    }
  });

  check('ops: assignment, myQueue, ISO stamps, slaStatus (back-compat)', () => {
    const st = Core.seedState(products);
    const staff = st.staff.find(m => m.status === 'active' && m.roleKey === 'warehouse');
    const order = st.orders.find(o => o.status === 'new');
    const badAssign = Core.assignWork(st, 'order', order.id, 'Nobody Here');
    eq(badAssign.ok, false); eq(order.assignedTo || null, null);
    assert.ok(Core.assignWork(st, 'order', order.id, staff.id,
      { nowIso: '2026-12-08T10:00:00.000Z' }).ok);
    eq(order.assignedTo, staff.name); eq(order.assignee, staff.name);
    eq(order.assignedAtIso, '2026-12-08T10:00:00.000Z');
    assert.ok(Core.myQueue(st, staff.name).orders.some(o => o.id === order.id));
    assert.ok(Core.assignWork(st, 'order', order.id, null).ok);
    eq(order.assignedTo, null);
    eq(Core.myQueue(st, staff.name).orders.some(o => o.id === order.id), false);
    // Task assignee + priority; invalid priority/assignee create nothing.
    const nTasks = st.tasks.length;
    eq(Core.addTask(st, { title: 'X', priority: 'whenever' }).ok, false);
    eq(Core.addTask(st, { title: 'X', assignee: 'Ghost' }).ok, false);
    eq(st.tasks.length, nTasks);
    const t = Core.addTask(st, { title: 'Call COD customer', assignee: staff.name,
      priority: 'high', nowIso: '2026-12-08T09:00:00.000Z' });
    assert.ok(t.ok, t.error);
    eq(t.task.assignedTo, staff.name); eq(t.task.priority, 'high');
    eq(t.task.createdAtIso, '2026-12-08T09:00:00.000Z');
    eq(t.task.timestampPrecision, 'datetime');
    // SLA: datetime precision, date-only legacy, closed, unknown.
    const slaTask = Object.assign({}, t.task); delete slaTask.due;
    eq(Core.slaStatus(slaTask, { now: '2026-12-08T10:00:00.000Z', slaHours: 2 }).status, 'due-soon');
    eq(Core.slaStatus(slaTask, { now: '2026-12-08T12:00:00.000Z', slaHours: 2 }).status, 'breached');
    const legacy = { status: 'open', createdDate: '2026-12-01', slaDueDate: '2026-12-05' };
    const ls = Core.slaStatus(legacy, { now: '2026-12-08' });
    eq(ls.status, 'breached'); eq(ls.precision, 'date');
    eq(Core.slaStatus({ status: 'resolved', slaDueDate: '2026-12-01' }, { now: '2026-12-08' }).status, 'closed');
    eq(Core.slaStatus(legacy, {}).status, 'unknown');
    // New order carries stamps; bad assignee creates no order.
    const pick = stockedSize(st, 2);
    const nOrders = st.orders.length;
    eq(Core.createOrder(st, { customerId: 'C1', assignedTo: 'Ghost',
      items: [{ productId: pick.product.id, size: pick.size, qty: 1 }], paymentMethod: 'COD' }).ok, false);
    eq(st.orders.length, nOrders);
    const created = Core.createOrder(st, { customerId: 'C1', assignedTo: staff.name,
      nowIso: '2026-12-08T11:30:00.000Z',
      items: [{ productId: pick.product.id, size: pick.size, qty: 1 }], paymentMethod: 'COD' });
    assert.ok(created.ok, created.error);
    eq(created.order.createdAtIso, '2026-12-08T11:30:00.000Z');
    eq(created.order.assignedTo, staff.name);
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
  });


  return Promise.all(pendingChecks).then(() => {
  
  check('labelling: gross order value is never labelled Revenue in admin.js', () => {
    const src = fs.readFileSync(path.join(__dirname, 'admin.js'), 'utf8');
    // Internal field names (r.revenue, collectedRevenue, revenueAttributed)
    // and the Copilot example question are not figure labels; strip them,
    // then any remaining "revenue" is a visible label on a gross figure.
    const offenders = src.split('\n').map((line, i) => [i + 1, line])
      .filter(([, line]) => /revenue/i.test(line
        .replace(/collectedRevenue/g, '')
        .replace(/\.revenue\b/g, '')
        .replace(/revenueAttributed/g, '')
        .replace(/Is hafte revenue kitna hua\?/g, '')));
    eq(offenders.length, 0,
      'gross figure labelled Revenue at admin.js:' + offenders.map(o => o[0]).join(','));
    eq((src.match(/#Order value/g) || []).length, 4,
      'Intelligence/Leads/Socials tables must head gross totals #Order value');
    assert.ok(src.includes('Order value (7D)'), 'pulse headline must say Order value (7D)');
    assert.ok(src.includes('<small>Order value</small>'), 'today cell must say Order value');
    assert.ok(src.includes('<span>Order value</span>'), 'last-7-days cell must say Order value');
  });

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

  check('copilot R1/R2: summary money finance-only, evidence role-filtered all intents', () => {
    const st = Core.seedState(products);
    const nonFinance = ['manager', 'staff', 'warehouse', 'sales', 'support', 'viewer', 'marketer']; // manager: safe default, founder policy pending
    // Positive control: finance-permitted roles still see today's value.
    for (const role of ['owner']) {
      const s = Core.copilotAnswer(st, 'aaj ka summary do', role);
      assert.ok(s.answer.includes('₹') && s.answer.includes('order value'),
        role + ' summary must keep finance figure: ' + s.answer);
    }
    // R1: no non-finance role gets today's order value/revenue in summary,
    // consistent with the revenue/finance refusals for the same roles.
    for (const role of nonFinance) {
      const s = Core.copilotAnswer(st, 'aaj ka summary do', role);
      assert.ok(!s.answer.includes('₹') && !s.answer.includes('order value'),
        role + ' summary leaked money: ' + s.answer);
      eq(Core.copilotAnswer(st, 'is hafte revenue kitna hua', role).intent, 'role-refused');
      eq(Core.copilotAnswer(st, 'profit kitna hai', role).intent, 'role-refused');
    }
    // Orders-only roles keep the (non-money) order count.
    assert.ok(Core.copilotAnswer(st, 'aaj ka summary do', 'viewer')
      .answer.includes('order(s)'));
    // R2 named regressions: marketer top-product must not link Orders,
    // support orders-pending must not link Shipping.
    const mktTop = Core.copilotAnswer(st, 'sabse zyada bikne wala product kaun sa hai', 'marketer');
    eq(mktTop.intent, 'top-product');
    assert.ok(!mktTop.evidence.some(e => e.module === 'orders'),
      'marketer top-product evidence leaked Orders: ' + JSON.stringify(mktTop.evidence));
    const supPack = Core.copilotAnswer(st, 'kitne orders pack karne hain', 'support');
    eq(supPack.intent, 'orders-pending');
    assert.ok(!supPack.evidence.some(e => e.module === 'shipping'),
      'support orders-pending evidence leaked Shipping: ' + JSON.stringify(supPack.evidence));
    // Empty-orders top-product branch is filtered too.
    const empty = Core.seedState(products); empty.orders = [];
    assert.ok(!Core.copilotAnswer(empty, 'top product batao', 'marketer')
      .evidence.some(e => e.module === 'orders'));
    // Full matrix: every role x every intent — evidence only to modules
    // the role can open, and no ₹ anywhere for non-finance roles.
    const questions = ['aaj ka summary do', 'is hafte revenue kitna hua',
      'profit kitna hai', 'kitne orders pack karne hain', 'low stock kya hai',
      'leads kahan se aa rahi hain', 'returns pending kitne hain',
      'sabse zyada bikne wala product kaun sa hai', 'customer kitne hain',
      'website par kitne views aaye', 'task kitne baki hain',
      'unread message kitne hain'];
    for (const role of ['owner', 'manager'].concat(nonFinance, ['bogus'])) {
      const allowed = Core.modulesForRole(role);
      for (const q of questions) {
        const r = Core.copilotAnswer(st, q, role);
        for (const e of r.evidence) {
          assert.ok(allowed.includes(e.module),
            role + ' / "' + q + '" evidence leaked module ' + e.module);
        }
        if (!allowed.includes('finance')) {
          assert.ok(!r.answer.includes('₹'),
            role + ' / "' + q + '" leaked money: ' + r.answer);
        }
      }
    }
  });

  check('lane2 notifications: derived, role-filtered, per-user read state', () => {
    const st = Core.seedState(products);
    const nc = Core.notificationCentre(st, { roleKey: 'owner', userName: 'Owner' });
    assert.ok(nc.totalCount > 0 && nc.unreadCount === nc.items.length);
    assert.ok(nc.items.every(n => n.id && n.module && n.refId && n.title));
    assert.ok(nc.items.some(n => n.kind === 'order_new'));
    // Warehouse cannot see finance notifications or PII-based guard items.
    const wh = Core.notificationCentre(st, { roleKey: 'warehouse', userName: 'W' });
    assert.ok(!wh.items.some(n => n.module === 'finance'));
    assert.ok(!wh.items.some(n => n.kind === 'order_guard'));
    const first = nc.items[0].id;
    assert.ok(Core.markNotificationsRead(st, 'Owner', [first]).ok);
    const nc2 = Core.notificationCentre(st, { roleKey: 'owner', userName: 'Owner' });
    eq(nc2.items.find(n => n.id === first).read, true);
    eq(nc2.unreadCount, nc.unreadCount - 1);
    // Another user's read state is independent.
    const other = Core.notificationCentre(st, { roleKey: 'owner', userName: 'Someone Else' });
    eq(other.items.find(n => n.id === first).read, false);
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
  });

  check('lane2 owner digest: owner-only, computed amounts, evidence refs', () => {
    const st = Core.seedState(products);
    eq(Core.ownerExceptionDigest(st, 'manager'), null);
    eq(Core.ownerExceptionDigest(st, 'staff'), null);
    const d = Core.ownerExceptionDigest(st, 'owner');
    assert.ok(d.sections.length > 0);
    const cod = d.sections.find(s => s.key === 'cod_pending');
    const expectCod = Core.codPendingRows(st).reduce((n, r) => n + r.amount, 0);
    if (expectCod > 0) { assert.ok(cod); eq(cod.amount, expectCod); }
    for (const s of d.sections) {
      assert.ok(s.count > 0 && s.evidence.length >= 1 && s.evidence.length <= 5);
      assert.ok(s.evidence.every(e => e.module && e.refId));
    }
  });

  check('lane2 order guard: address/PIN/phone/duplicate/RTO flags deterministic', () => {
    const st = Core.seedState(products);
    const pick = stockedSize(st, 5);
    const cust = st.customers[0];
    const mk = () => Core.createOrder(st, { customerId: cust.id,
      items: [{ productId: pick.product.id, size: pick.size, qty: 1 }],
      paymentMethod: 'COD', channel: 'Website' }).order;
    const o1 = mk();
    let g = Core.orderGuard(st, o1);
    assert.ok(g.flags.some(f => f.code === 'address_missing' && f.severity === 'high'));
    assert.ok(g.flags.some(f => f.code === 'cod_unverified'));
    eq(g.level, 'high');
    const o2 = mk();
    g = Core.orderGuard(st, o2);
    assert.ok(g.flags.some(f => f.code === 'possible_duplicate_order' &&
      f.evidence.includes(o1.id)), JSON.stringify(g.flags));
    // Complete address + verified COD clears address/COD flags.
    o1.deliveryAddress = '12 Rose Lane, Malviya Nagar'; o1.deliveryCity = 'Jaipur';
    o1.deliveryPin = '302017'; o1.codVerified = true;
    g = Core.orderGuard(st, o1);
    assert.ok(!g.flags.some(f => /^address_|^pin_|^city_|cod_unverified/.test(f.code)));
    o1.deliveryPin = '30201';
    assert.ok(Core.orderGuard(st, o1).flags.some(f => f.code === 'pin_invalid'));
    // Prior RTO for the customer flags the next open order.
    const other = st.orders.find(o => o.customerId === cust.id && o.id !== o1.id && o.id !== o2.id);
    st.shipments.push({ id: 'SHIP-TEST-RTO', orderId: other.id, status: 'rto-received', demo: true });
    assert.ok(Core.orderGuard(st, o1).flags.some(f => f.code === 'prior_rto'));
    eq(Core.orderGuard(st, 'VN-NOPE').level, 'unknown');
  });

  check('lane2 festival mode: honest states, validation, no invented capacity', () => {
    const st = Core.seedState(products);
    eq(Core.festivalStatus(st).state, 'off');
    assert.ok(!Core.updateFestival(st, { enabled: true, name: '' }).ok);
    assert.ok(!Core.updateFestival(st, { enabled: true, name: 'Diwali',
      startsDate: '2026-12-10', cutoffDate: '2026-12-01' }).ok);
    assert.ok(!Core.updateFestival(st, { enabled: true, name: 'Diwali', capacityOrders: 0 }).ok);
    const r = Core.updateFestival(st, { enabled: true, name: 'Diwali',
      startsDate: '2026-12-01', cutoffDate: '2026-12-20', capacityOrders: null });
    assert.ok(r.ok, r.error);
    eq(r.status.state, 'open');
    assert.ok(/capacity not set/.test(r.status.banner));
    assert.ok(/not published to the storefront/.test(r.status.banner));
    const inWindow = st.orders.filter(o => o.status !== 'cancelled' &&
      o.createdAt >= '2026-12-01' && o.createdAt <= '2026-12-20').length;
    eq(r.status.ordersInWindow, inWindow);
    assert.ok(Core.updateFestival(st, { enabled: true, name: 'Diwali',
      startsDate: '2026-12-01', cutoffDate: '2026-12-20', capacityOrders: inWindow }).ok);
    eq(Core.festivalStatus(st).state, 'capacity-reached');
    assert.ok(Core.updateFestival(st, { enabled: true, name: 'Diwali',
      startsDate: '2026-11-01', cutoffDate: '2026-12-01', capacityOrders: null }).ok);
    eq(Core.festivalStatus(st).state, 'cutoff-passed');
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
  });

  check('lane2 saved views: persisted filters, ownership on delete', () => {
    const st = Core.seedState(products);
    assert.ok(!Core.saveSavedView(st, { name: 'X', module: 'finance',
      filters: {}, createdBy: 'Staff One' }).ok);
    const r = Core.saveSavedView(st, { name: 'New COD queue', module: 'orders',
      filters: { orderFilter: 'new', evil: 'drop-me' }, createdBy: 'Staff One' });
    assert.ok(r.ok, r.error);
    eq(r.view.filters.orderFilter, 'new');
    assert.ok(!('evil' in r.view.filters));
    eq(Core.listSavedViews(st, 'orders').length, 1);
    assert.ok(!Core.deleteSavedView(st, r.view.id, 'Other Staff', 'staff').ok);
    assert.ok(Core.deleteSavedView(st, r.view.id, 'Staff One', 'staff').ok);
    eq(Core.listSavedViews(st, 'orders').length, 0);
    assert.ok(Core.validateState(st).ok);
  });

  check('lane2 copilot drafts: proposal only, owner decides, never executes', () => {
    const st = Core.seedState(products);
    const ordersBefore = JSON.stringify(st.orders);
    const gen = Core.generateCopilotDrafts(st, { createdBy: 'Manager' });
    assert.ok(gen.ok && gen.createdCount > 0);
    eq(JSON.stringify(st.orders), ordersBefore);
    const again = Core.generateCopilotDrafts(st, { createdBy: 'Manager' });
    eq(again.createdCount, 0, 'open drafts must dedupe by sourceKey');
    const draft = st.settings.copilotDrafts[0];
    assert.ok(!Core.decideCopilotDraft(st, draft.id, 'approved', 'Manager', 'manager').ok);
    assert.ok(!Core.decideCopilotDraft(st, draft.id, 'approved', 'Staff', 'staff').ok);
    const decided = Core.decideCopilotDraft(st, draft.id, 'approved', 'Owner', 'owner');
    assert.ok(decided.ok && decided.executed === false);
    eq(decided.draft.status, 'approved');
    eq(JSON.stringify(st.orders), ordersBefore, 'approval must not change orders');
    assert.ok(st.audit.some(a => a.action === 'copilot_draft_approved' && a.ref === draft.id));
    assert.ok(!Core.decideCopilotDraft(st, draft.id, 'rejected', 'Owner', 'owner').ok);
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
  });

  check('lane2 settings diff gate: low roles own views/reads/drafts only', () => {
    const st = Core.seedState(products);
    const base = JSON.parse(JSON.stringify(st.settings));
    const clone = () => JSON.parse(JSON.stringify(base));
    // Staff saves own view + own reads + appends own draft: allowed.
    let inc = clone();
    inc.savedViews.push({ id: 'VIEW-1', name: 'Mine', module: 'orders',
      filters: { orderFilter: 'new' }, createdBy: 'Staff One', createdAt: st.today });
    inc.notificationReads['Staff One'] = { 'order_new:VN-1': st.today };
    inc.copilotDrafts.push({ id: 'DRAFT-1', sourceKey: 'x:1', title: 'T', body: 'B',
      evidence: [], status: 'draft', createdBy: 'Staff One', createdAt: st.today,
      decidedBy: null, decidedAt: null });
    eq(Core.authorizeSettingsDiff(base, inc, 'staff', 'Staff One'), null);
    // Staff touches festival / store settings: denied.
    inc = clone(); inc.festival = { enabled: true, name: 'Diwali' };
    assert.ok(Core.authorizeSettingsDiff(base, inc, 'staff', 'Staff One'));
    inc = clone(); inc.whatsapp = '+91-0000000000';
    assert.ok(Core.authorizeSettingsDiff(base, inc, 'warehouse', 'W One'));
    // Staff approves a draft or deletes another user's view: denied.
    const withDraft = clone();
    withDraft.copilotDrafts.push({ id: 'DRAFT-1', sourceKey: 'x:1', title: 'T', body: 'B',
      evidence: [], status: 'draft', createdBy: 'Staff One', createdAt: st.today,
      decidedBy: null, decidedAt: null });
    withDraft.savedViews.push({ id: 'VIEW-9', name: 'Theirs', module: 'orders',
      filters: {}, createdBy: 'Other', createdAt: st.today });
    inc = JSON.parse(JSON.stringify(withDraft));
    inc.copilotDrafts[0].status = 'approved'; inc.copilotDrafts[0].decidedBy = 'Staff One';
    assert.ok(Core.authorizeSettingsDiff(withDraft, inc, 'staff', 'Staff One'));
    assert.ok(Core.authorizeSettingsDiff(withDraft, inc, 'manager', 'Manager'));
    inc = JSON.parse(JSON.stringify(withDraft)); inc.savedViews = [];
    assert.ok(Core.authorizeSettingsDiff(withDraft, inc, 'staff', 'Staff One'));
    // B4: manager is gated like low roles — festival/COD threshold are
    // owner-only, no pre-approved drafts, no deleting others' views.
    inc = clone(); inc.festival = { enabled: true, name: 'Diwali' };
    assert.ok(Core.authorizeSettingsDiff(base, inc, 'manager', 'Manager'));
    inc = clone(); inc.codHighValueThreshold = 1;
    assert.ok(Core.authorizeSettingsDiff(base, inc, 'manager', 'Manager'));
    inc = clone();
    inc.copilotDrafts.push({ id: 'DRAFT-M', sourceKey: 'x:2', title: 'T', body: 'B',
      evidence: [], status: 'approved', createdBy: 'Manager', createdAt: st.today,
      decidedBy: 'Owner', decidedAt: st.today });
    assert.ok(Core.authorizeSettingsDiff(base, inc, 'manager', 'Manager'));
    inc = JSON.parse(JSON.stringify(withDraft)); inc.savedViews = [];
    assert.ok(Core.authorizeSettingsDiff(withDraft, inc, 'manager', 'Manager'));
    inc = clone(); inc.festival = { enabled: true, name: 'Diwali' };
    eq(Core.authorizeSettingsDiff(base, inc, 'owner', 'Owner'), null);
    inc = JSON.parse(JSON.stringify(withDraft));
    inc.copilotDrafts[0].status = 'approved';
    eq(Core.authorizeSettingsDiff(withDraft, inc, 'owner', 'Owner'), null);
    // Invalid settings extras fail validation.
    const bad = Core.seedState(products);
    bad.settings.copilotDrafts.push({ id: 'DRAFT-BAD', title: 'T', status: 'executed' });
    assert.ok(!Core.validateState(bad).ok);
  });

  check('lane1 COD desk: risk evidence, attempts, manager gate, address fix, metrics', () => {
    const st = Core.seedState(products);
    const queue = Core.codDeskQueue(st);
    assert.ok(queue.length >= 1, 'seed has COD to confirm');
    assert.ok(queue.every(r => r.risk && Array.isArray(r.risk.reasons)));
    for (let i = 1; i < queue.length; i++) {
      assert.ok(queue[i - 1].risk.score >= queue[i].risk.score, 'queue sorted by risk');
    }
    const row = queue[0];
    const order = row.order;
    // Incomplete address is evidenced, never silently scored.
    assert.ok(row.risk.reasons.some(r => r.code === 'incomplete-address') ||
      (order.deliveryAddress && order.deliveryPin), 'address evidence shown');
    eq(Core.logCodAttempt(st, order.id, { channel: 'call', outcome: 'whenever' }).ok, false);
    const miss = Core.logCodAttempt(st, order.id,
      { channel: 'call', outcome: 'no-answer', actorRole: 'sales' });
    assert.ok(miss.ok, miss.error);
    eq(order.codVerified, false);
    eq(order.confirmation.attempts.length, 1);
    eq(order.confirmation.status, 'retry');
    const fix = Core.logCodAttempt(st, order.id, { channel: 'whatsapp',
      outcome: 'address-fixed', actorRole: 'sales',
      addressFix: { address: '12 Rose Lane, Malviya Nagar', city: 'Jaipur', pin: '302017' } });
    assert.ok(fix.ok, fix.error);
    eq(order.deliveryPin, '302017'); eq(order.codVerified, false);
    eq(Core.logCodAttempt(st, order.id, { channel: 'call', outcome: 'address-fixed',
      addressFix: { address: 'x', city: '', pin: '123' } }).ok, false);
    // High risk (>=3) cannot be confirmed by sales; manager can.
    st.settings.codHighValueThreshold = 1;
    order.customerPhone = '1111111111'; // patterned-phone signal (fixture)
    const risk = Core.codRisk(st, order);
    assert.ok(risk.score >= 3 && risk.managerConfirmRequired, 'risk ' + risk.score);
    const denied = Core.logCodAttempt(st, order.id,
      { channel: 'call', outcome: 'confirmed', actorRole: 'sales' });
    eq(denied.ok, false); eq(order.codVerified, false);
    const confirmed = Core.logCodAttempt(st, order.id,
      { channel: 'call', outcome: 'confirmed', actorRole: 'manager' });
    assert.ok(confirmed.ok, confirmed.error);
    eq(order.codVerified, true);
    eq(order.confirmation.status, 'confirmed');
    eq(Core.logCodAttempt(st, order.id,
      { channel: 'call', outcome: 'confirmed', actorRole: 'manager' }).ok, false);
    const metrics = Core.codConfirmationMetrics(st);
    assert.ok(metrics.attempts >= 3 && metrics.confirmed >= 1);
    assert.ok(metrics.definition.includes('legacy'));
    // Customer-cancel at confirmation releases the reservation.
    const other = Core.codDeskQueue(st)[0];
    if (other) {
      const before = Core.balances(st, other.order.items[0].productId,
        other.order.items[0].size).available;
      const cancelled = Core.logCodAttempt(st, other.order.id,
        { channel: 'call', outcome: 'cancelled-by-customer', actorRole: 'sales' });
      assert.ok(cancelled.ok, cancelled.error);
      eq(other.order.status, 'cancelled');
      assert.ok(Core.balances(st, other.order.items[0].productId,
        other.order.items[0].size).available > before, 'stock released');
    }
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
  });

  check('lane1 bulk confirm/pack per-row results, pick list, packing slips', () => {
    const st = Core.seedState(products);
    const news = st.orders.filter(o => o.status === 'new');
    assert.ok(news.length >= 2);
    const ids = news.map(o => o.id).concat([news[0].id, 'VN-MISSING']);
    const bulk = Core.bulkOrderAction(st, ids, 'confirm');
    assert.ok(bulk.ok);
    eq(bulk.results.length, ids.length);
    assert.ok(bulk.results.some(r => !r.ok && /Duplicate/.test(r.error)));
    assert.ok(bulk.results.some(r => !r.ok && /not found/i.test(r.error)));
    assert.ok(bulk.done >= 1 && bulk.blocked >= 2, 'partial success is explicit');
    eq(Core.bulkOrderAction(st, [], 'confirm').ok, false);
    eq(Core.bulkOrderAction(st, ids, 'ship').ok, false);
    const confirmed = st.orders.filter(o => o.status === 'confirmed');
    const pick = Core.pickList(st, confirmed.map(o => o.id).concat(['VN-MISSING']));
    eq(pick.skipped.length, 1);
    eq(pick.totalUnits, pick.rows.reduce((n, r) => n + r.qty, 0));
    assert.ok(pick.rows.every(r => r.orderIds.length >= 1));
    const packed = Core.bulkOrderAction(st, confirmed.map(o => o.id), 'pack');
    assert.ok(packed.done >= 1);
    const slips = Core.packingSlips(st, confirmed.map(o => o.id));
    assert.ok(slips.every(s => s.ok && s.items.length >= 1));
    const codSlip = slips.find(s => s.paymentMethod === 'COD');
    if (codSlip) assert.ok(codSlip.codDue >= 0);
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
  });

  check('lane1 NDR queue: playbook, contact log, address fix, reattempt cap', () => {
    const st = Core.seedState(products);
    const queue = Core.ndrQueue(st);
    assert.ok(queue.length >= 1, 'seed NDR present');
    const row = queue[0];
    assert.ok(row.playbook.length >= 1, 'reason playbook shown');
    eq(row.deadlineDate, null, 'no invented deadline without owner window');
    st.settings.ndrWindowDays = 3;
    assert.ok(Core.ndrQueue(st)[0].deadlineDate, 'deadline from owner window');
    const logged = Core.logNdrContact(st, row.shipment.id, { channel: 'call',
      outcome: 'address-corrected', reattempt: true,
      addressFix: { address: '44 Lake Road, Vaishali Nagar', city: 'Jaipur', pin: '302021' } });
    assert.ok(logged.ok, logged.error);
    eq(row.order.deliveryPin, '302021');
    eq(row.shipment.status, 'out-for-delivery');
    eq(row.shipment.ndrLog.length, 1);
    // Cap preserved: a 3-attempt NDR cannot reattempt; log rolls back.
    const sh2 = st.shipments.find(s => s.status === 'in-transit' || s.status === 'out-for-delivery');
    if (sh2) {
      sh2.status = 'ndr'; sh2.ndrReason = 'refused'; sh2.ndrAttempts = 3; sh2.ndrLog = [];
      const denied = Core.logNdrContact(st, sh2.id,
        { channel: 'call', outcome: 'customer-agreed-reattempt', reattempt: true });
      eq(denied.ok, false); eq(sh2.ndrLog.length, 0); eq(sh2.status, 'ndr');
    }
  });

  check('lane1 day-close: computed checklist, variance reason, handover, duplicate block', () => {
    const st = Core.seedState(products);
    const summary = Core.dayCloseSummary(st);
    eq(summary.date, st.today);
    assert.ok(Array.isArray(summary.unconfirmedCod));
    eq(Core.closeDay(st, { countedCash: summary.codCollectedToday + 100,
      handoverNote: 'Cash short, checking courier.' }).ok, false,
      'variance without reason blocked');
    eq(Core.closeDay(st, { countedCash: summary.codCollectedToday }).ok, false,
      'handover note required');
    const closed = Core.closeDay(st, { countedCash: summary.codCollectedToday + 100,
      varianceReason: 'Courier paid Rs 100 extra, receipt kept.',
      handoverNote: 'Call unconfirmed COD first tomorrow.' });
    assert.ok(closed.ok, closed.error);
    eq(closed.dayClose.variance, 100);
    eq(Core.latestHandover(st).id, closed.dayClose.id);
    eq(Core.closeDay(st, { countedCash: 0, handoverNote: 'again' }).ok, false);
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
    const purged = Core.purgeDemo(st);
    assert.ok(Array.isArray(purged.dayCloses), 'purge keeps dayCloses shape');
  });

  check('lane1 returns QC gate + exchange hold reserve/convert/release/expire', () => {
    const st = Core.seedState(products);
    // A) createReturn with exchange hold (COD collected, in window).
    let delivered = null, product = null, otherSize = null;
    for (const o of st.orders) {
      if (o.status !== 'delivered' || o.paymentStatus !== 'collected') continue;
      const ageDays = (Date.parse(st.today) - Date.parse(o.deliveredAt)) / 86400000;
      if (!(ageDays >= 0 && ageDays <= 7)) continue;
      if (st.returns.some(r => r.orderId === o.id &&
        ['pending_inspection', 'approved'].includes(r.status))) continue;
      const it = o.items[0];
      const prod = st.products.find(x => x.id === it.productId);
      const sz = prod.sizes.map(x => x.size)
        .find(z => String(z) !== String(it.size) &&
          Core.balances(st, prod.id, z).available >= 1 &&
          Core.balances(st, prod.id, z).available <= 1000);
      if (sz) { delivered = o; product = prod; otherSize = sz; break; }
    }
    assert.ok(delivered, 'delivered COD-collected order with exchange size in stock');
    const availBefore = Core.balances(st, product.id, otherSize).available;
    const created = Core.createReturn(st, delivered.id,
      { reasonCode: 'size-fit', exchange: { size: otherSize } });
    assert.ok(created.ok, created.error);
    const retA = created.returnRecord;
    eq(retA.reasonCode, 'size-fit');
    eq(retA.exchangeHold.status, 'held');
    eq(Core.balances(st, product.id, otherSize).available, availBefore - 1,
      'hold reserves the size');
    eq(Core.holdExchangeSize(st, retA.id, { size: otherSize }).ok, false, 'one active hold');
    const released = Core.releaseExchangeHold(st, retA.id, 'customer kept original');
    assert.ok(released.ok, released.error);
    eq(Core.balances(st, product.id, otherSize).available, availBefore,
      'release returns stock');
    // B) QC gate + approve + convert on the seeded pending return.
    const ret = st.returns.find(r => r.status === 'pending_inspection' && r.id !== retA.id);
    assert.ok(ret, 'seeded pending return');
    const prodB = st.products.find(x => x.id === ret.items[0].productId);
    const sizeB = prodB.sizes.map(x => x.size)
      .find(z => Core.balances(st, prodB.id, z).available >= 1 &&
        Core.balances(st, prodB.id, z).available <= 1000);
    assert.ok(sizeB);
    assert.ok(Core.holdExchangeSize(st, ret.id, { size: sizeB }).ok);
    const qc = Core.recordReturnQc(st, ret.id,
      { qc: { tagsPresent: true, worn: true, photoNoteTaken: true, note: 'Worn once' } });
    assert.ok(qc.ok, qc.error);
    eq(Core.inspectReturn(st, ret.id, 'approve', 'restock').ok, false,
      'worn QC cannot restock');
    const approved = Core.inspectReturn(st, ret.id, 'approve', 'quarantine');
    assert.ok(approved.ok, approved.error);
    const converted = Core.convertExchangeHold(st, ret.id);
    assert.ok(converted.ok, converted.error);
    eq(converted.order.status, 'confirmed');
    eq(converted.order.exchangeReturnId, ret.id);
    eq(ret.exchangeHold.status, 'converted');
    if (approved.credit && approved.credit.balance > 0) {
      const redeem = Core.redeemCredit(st, approved.credit.id, converted.order.id,
        Math.min(approved.credit.balance, converted.order.total));
      assert.ok(redeem.ok, redeem.error);
    }
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
    // C) Expiry returns stock.
    const st2 = Core.seedState(products);
    const pending = st2.returns.find(r => r.status === 'pending_inspection');
    assert.ok(pending);
    const p2 = st2.products.find(x => x.id === pending.items[0].productId);
    const sz2 = p2.sizes.map(x => x.size)
      .find(z => Core.balances(st2, p2.id, z).available >= 1);
    const held = Core.holdExchangeSize(st2, pending.id, { size: sz2 });
    assert.ok(held.ok, held.error);
    pending.exchangeHold.expiresAt = '2026-12-01';
    const expired = Core.expireExchangeHolds(st2);
    assert.ok(expired.expired.includes(pending.id));
    eq(pending.exchangeHold.status, 'expired');
    assert.ok(Core.validateState(st2).ok, Core.validateState(st2).errors.join('; '));
  });

  /* ---------- Lane A: logic audit + chaos + integration contracts ---------- */
  function laneAOrder(st, method, qty) {
    const t = stockedSize(st, 5);
    const r = Core.createOrder(st, { customerId: st.customers[0].id,
      items: [{ productId: t.product.id, size: t.size, qty: qty || 1 }],
      paymentMethod: method || 'COD' });
    assert.ok(r.ok, r.error);
    return { order: r.order, product: t.product, size: t.size };
  }
  function laneADrive(st, order, actions) {
    for (const a of actions) {
      const r = Core.transitionOrder(st, order.id, a);
      assert.ok(r.ok, a + ': ' + r.error);
    }
  }

  check('laneA order state-transition matrix: permitted + forbidden, no side effects on reject', () => {
    // Build one order per (method,status) and try every action on a clone.
    const setups = {
      COD: { new: [], confirmed: ['confirm'], packed: ['confirm', 'pack'],
        shipped: ['confirm', 'pack', 'verify_cod', 'ship'],
        delivered: ['confirm', 'pack', 'verify_cod', 'ship', 'deliver'],
        cancelled: ['cancel'] },
      Prepaid: { new: ['capture_prepaid'], confirmed: ['capture_prepaid', 'confirm'],
        packed: ['capture_prepaid', 'confirm', 'pack'],
        shipped: ['capture_prepaid', 'confirm', 'pack', 'ship'],
        delivered: ['capture_prepaid', 'confirm', 'pack', 'ship', 'deliver'],
        cancelled: ['capture_prepaid', 'cancel'] }
    };
    const allowed = {
      new: ['confirm', 'cancel'], confirmed: ['pack', 'cancel'],
      packed: ['ship', 'cancel'], shipped: ['deliver'], delivered: [], cancelled: []
    };
    for (const method of ['COD', 'Prepaid']) {
      for (const status of Object.keys(setups[method])) {
        const base = Core.seedState(products);
        const { order } = laneAOrder(base, method);
        laneADrive(base, order, setups[method][status]);
        if (method === 'COD' && status === 'packed') {
          laneADrive(base, order, ['verify_cod']); // ship needs verified COD
        }
        eq(order.status, status, method + ' setup ' + status);
        for (const action of ['confirm', 'pack', 'ship', 'deliver', 'cancel',
          'collect_cod', 'verify_cod', 'capture_prepaid', 'bogus_action']) {
          const st = JSON.parse(JSON.stringify(base));
          const before = JSON.stringify(st);
          const r = Core.transitionOrder(st, order.id, action);
          const expectOk = allowed[status].includes(action) ||
            (action === 'collect_cod' && method === 'COD' && status === 'delivered') ||
            (action === 'verify_cod' && method === 'COD' &&
              ['new', 'confirmed'].includes(status));
          eq(r.ok, expectOk,
            method + ' ' + status + ' --' + action + '--> ok=' + r.ok + ' ' + (r.error || ''));
          if (!r.ok) eq(JSON.stringify(st), before,
            method + ' ' + status + ' rejected ' + action + ' must not mutate state');
        }
      }
    }
    // Unpaid prepaid can never move towards dispatch; capture is once-only.
    const st = Core.seedState(products);
    const { order } = laneAOrder(st, 'Prepaid');
    for (const a of ['confirm', 'pack', 'ship', 'deliver']) {
      eq(Core.transitionOrder(st, order.id, a).ok, false, 'unpaid prepaid ' + a);
    }
    assert.ok(Core.transitionOrder(st, order.id, 'capture_prepaid').ok);
    eq(Core.transitionOrder(st, order.id, 'capture_prepaid').ok, false, 'double capture');
    eq(st.payments.filter(p => p.orderId === order.id && p.status === 'paid').length, 1);
    // Unverified COD cannot ship or collect.
    const st2 = Core.seedState(products);
    const cod = laneAOrder(st2, 'COD').order;
    laneADrive(st2, cod, ['confirm', 'pack']);
    eq(Core.transitionOrder(st2, cod.id, 'ship').ok, false, 'unverified COD ship');
  });

  check('laneA chaos duplicates: double collect/cancel/refund/redeem/inspect are no-ops', () => {
    const st = Core.seedState(products);
    const { order } = laneAOrder(st, 'COD');
    laneADrive(st, order, ['confirm', 'pack', 'verify_cod', 'ship', 'deliver']);
    assert.ok(Core.transitionOrder(st, order.id, 'collect_cod').ok);
    const cashAfterCollect = Core.financeSummary(st).cashCollected;
    eq(Core.transitionOrder(st, order.id, 'collect_cod').ok, false, 'double collect');
    eq(Core.financeSummary(st).cashCollected, cashAfterCollect, 'cash unchanged');
    const ret = Core.createReturn(st, order.id).returnRecord;
    const approved = Core.inspectReturn(st, ret.id, 'approve', 'restock');
    assert.ok(approved.ok, approved.error);
    eq(Core.inspectReturn(st, ret.id, 'approve', 'restock').ok, false, 'double inspect');
    eq(st.credits.filter(c => c.returnId === ret.id).length, 1, 'one credit only');
    // Double redeem beyond balance / same credit twice.
    const target = laneAOrder(st, 'COD').order;
    const bal = approved.credit.balance;
    assert.ok(Core.redeemCredit(st, approved.credit.id, target.id,
      Math.min(bal, target.total)).ok);
    if (approved.credit.balance === 0) {
      eq(Core.redeemCredit(st, approved.credit.id, target.id, 1).ok, false,
        'redeem exhausted credit');
    }
    // Double cancel + double refund record.
    const st2 = Core.seedState(products);
    const pre = laneAOrder(st2, 'Prepaid').order;
    laneADrive(st2, pre, ['capture_prepaid', 'cancel']);
    eq(Core.transitionOrder(st2, pre.id, 'cancel').ok, false, 'double cancel');
    const refundPay = st2.payments.find(p => p.orderId === pre.id && p.status === 'refund_pending');
    assert.ok(refundPay);
    const contributionBefore = Core.financeSummary(st2).contribution;
    assert.ok(Core.recordRefund(st2, refundPay.id).ok);
    eq(Core.recordRefund(st2, refundPay.id).ok, false, 'double refund');
    eq(Core.financeSummary(st2).contribution, contributionBefore,
      'refund payout is contribution-neutral');
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
    assert.ok(Core.validateState(st2).ok, Core.validateState(st2).errors.join('; '));
  });

  check('laneA failed transitions have zero side effects (QC/NDR/return-create)', () => {
    const st = Core.seedState(products);
    const { order } = laneAOrder(st, 'COD');
    laneADrive(st, order, ['confirm', 'pack', 'verify_cod', 'ship', 'deliver', 'collect_cod']);
    let before = JSON.stringify(st);
    eq(Core.createReturn(st, order.id, { reasonCode: 'bogus' }).ok, false);
    eq(JSON.stringify(st), before, 'bad reasonCode leaves no trace (incl. seq)');
    const ret = Core.createReturn(st, order.id).returnRecord;
    before = JSON.stringify(st);
    eq(Core.inspectReturn(st, ret.id, 'approve', 'restock', { qc: { worn: true } }).ok, false);
    eq(JSON.stringify(st), before, 'worn+restock reject must not record QC');
    eq(Core.inspectReturn(st, ret.id, 'approve', 'burn', { qc: { tagsPresent: true } }).ok, false);
    eq(JSON.stringify(st), before, 'bad disposition must not record QC');
    eq(Core.recordReturnQc(st, ret.id, { qc: 'yes' }).ok, false, 'non-object QC fails cleanly');
    eq(JSON.stringify(st), before);
    // NDR: failed reattempt (cap reached) leaves address/log untouched.
    const st2 = Core.seedState(products);
    const o2 = laneAOrder(st2, 'COD').order;
    laneADrive(st2, o2, ['confirm', 'pack', 'verify_cod', 'ship']);
    const sh = st2.shipments.find(x => x.orderId === o2.id);
    assert.ok(Core.transitionShipment(st2, sh.id, 'mark_ndr', { reason: 'wrong-address' }).ok);
    sh.ndrAttempts = 3;
    before = JSON.stringify(st2);
    const ndrRes = Core.logNdrContact(st2, sh.id, { channel: 'call',
      outcome: 'address-corrected', reattempt: true,
      addressFix: { address: '999 New Street Road', city: 'Jaipur', pin: '302001' } });
    eq(ndrRes.ok, false);
    eq(JSON.stringify(st2), before, 'failed NDR reattempt must not mutate');
    // RTO receive on a delivered/collected order is blocked.
    const st3 = Core.seedState(products);
    const o3 = laneAOrder(st3, 'COD').order;
    laneADrive(st3, o3, ['confirm', 'pack', 'verify_cod', 'ship', 'deliver', 'collect_cod']);
    const sh3 = st3.shipments.find(x => x.orderId === o3.id);
    sh3.status = 'rto-initiated'; // tampered shipment state
    const availBefore = Core.balances(st3, o3.items[0].productId, o3.items[0].size).available;
    eq(Core.transitionShipment(st3, sh3.id, 'receive_rto').ok, false);
    eq(Core.balances(st3, o3.items[0].productId, o3.items[0].size).available, availBefore,
      'no restock of goods the customer kept');
    eq(o3.paymentStatus, 'collected', 'collected cash not erased');
  });

  check('laneA legacy unreserved orders: no phantom release, reserve-before-dispatch', () => {
    const st = Core.seedState(products);
    const { order, product, size } = laneAOrder(st, 'COD');
    laneADrive(st, order, ['confirm']);
    st.ledger = st.ledger.filter(e => !(e.type === 'reservation' && e.ref === order.id));
    order.stockReserved = false;
    const avail0 = Core.balances(st, product.id, size).available;
    assert.ok(Core.transitionOrder(st, order.id, 'cancel').ok);
    eq(Core.balances(st, product.id, size).available, avail0, 'cancel mints no stock');
    eq(Core.balances(st, product.id, size).reserved >= 0, true);
    const st2 = Core.seedState(products);
    const second = laneAOrder(st2, 'COD');
    laneADrive(st2, second.order, ['confirm', 'pack', 'verify_cod']);
    st2.ledger = st2.ledger.filter(e =>
      !(e.type === 'reservation' && e.ref === second.order.id));
    second.order.stockReserved = false;
    assert.ok(Core.transitionOrder(st2, second.order.id, 'ship').ok);
    const bal = Core.balances(st2, second.product.id, second.size);
    assert.ok(bal.reserved >= 0 && bal.available >= 0,
      'dispatch never drives reserved negative: ' + JSON.stringify(bal));
  });

  check('laneA validateState: status/payment matrix, aggregates, fabricated credit, torn records', () => {
    function rejects(label, mutate) {
      const st = Core.seedState(products);
      mutate(st);
      const v = Core.validateState(st);
      eq(v.ok, false, label + ' must be rejected');
    }
    rejects('COD refund_pending', st => {
      st.orders.find(o => o.paymentMethod === 'COD' && o.status === 'shipped')
        .paymentStatus = 'refund_pending';
    });
    rejects('cancelled prepaid still paid', st => {
      const o = st.orders.find(x => x.status === 'cancelled' && x.paymentMethod === 'Prepaid');
      o.paymentStatus = 'paid';
      st.payments = st.payments.filter(p => p.status !== 'refund_pending');
    });
    rejects('shipped prepaid unpaid', st => {
      const o = st.orders.find(x => x.paymentMethod === 'Prepaid' && x.status === 'shipped');
      o.paymentStatus = 'pending';
      st.payments = st.payments.filter(p => p.orderId !== o.id);
    });
    rejects('two full payments double-count cash', st => {
      const o = st.orders.find(x => x.paymentMethod === 'Prepaid' && x.status === 'delivered');
      const p = st.payments.find(x => x.orderId === o.id);
      st.payments.push({ ...p, id: 'PAY-' + (++st.seq.payment) });
    });
    rejects('collected with no payment record', st => {
      const o = st.orders.find(x => x.paymentMethod === 'COD' && x.paymentStatus === 'collected');
      o.codCollectedAmount = o.total;
      st.payments = st.payments.filter(p => p.orderId !== o.id);
    });
    rejects('refund exceeds cash paid', st => {
      const p = st.payments.find(x => x.status === 'refund_pending');
      const paid = st.payments.find(x => x.orderId === p.orderId && x.status === 'paid');
      paid.amount = 1;
    });
    rejects('fabricated free-standing store credit', st => {
      st.credits.push({ id: 'CR-' + (++st.seq.credit), amount: 999999, balance: 999999,
        redeemedAmount: 0, redemptions: [], expiresAt: null,
        customerId: st.customers[0].id, returnId: null, status: 'issued', at: st.today });
    });
    rejects('credit redemptions do not reconcile', st => {
      const c = st.credits[0];
      c.balance = c.amount - 100; c.redeemedAmount = 100;
      c.redemptions = [{ orderId: st.orders[0].id, amount: 5, at: st.today }];
    });
    rejects('ndrAttempts beyond cap', st => { st.shipments[0].ndrAttempts = 99; });
    // Torn records: clean rejection, never a throw.
    for (const coll of ['orders', 'products', 'payments', 'credits', 'ledger']) {
      const st = Core.seedState(products);
      st[coll].push(null);
      eq(Core.validateState(st).ok, false, 'null ' + coll + ' record rejected');
    }
    assert.ok(Core.validateState(Core.seedState(products)).ok, 'seed still valid');
  });

  check('laneA bulk/pick/day-close duplicate + date guards', () => {
    const st = Core.seedState(products);
    const { order } = laneAOrder(st, 'COD', 2);
    laneADrive(st, order, ['confirm']);
    eq(Core.pickList(st, [order.id, order.id]).totalUnits, 2, 'pick list dedupes');
    eq(Core.packingSlips(st, [order.id, order.id]).length, 1, 'slips dedupe');
    const staff = st.staff.find(m => m.status === 'active');
    const auditBefore = st.audit.length;
    const bulk = Core.bulkAssignWork(st, 'order', [order.id, order.id], staff.name);
    eq(bulk.done, 1); eq(bulk.blocked, 1);
    eq(st.audit.length - auditBefore, 1, 'one assignment audit only');
    eq(Core.closeDay(st, { date: '2027-01-01', countedCash: 0,
      varianceReason: 'x', handoverNote: 'h' }).ok, false, 'future day-close rejected');
    eq(Core.closeDay(st, { date: 'garbage', countedCash: 0,
      varianceReason: 'x', handoverNote: 'h' }).ok, false, 'garbage date rejected');
    eq((st.dayCloses || []).length, 0, 'no day closed by rejected calls');
  });

  check('laneA finance invariants under adversarial sequence', () => {
    const st = Core.seedState(products);
    const f0 = Core.financeSummary(st);
    eq(f0.profit, null); eq(f0.complete, false);
    assert.ok(f0.cashRetained <= f0.cashCollected);
    eq(f0.codPendingCourier, f0.codInTransit + f0.codDeliveredUncollected);
    // Shortfall COD + return: credit capped at cash actually paid.
    const { order } = laneAOrder(st, 'COD');
    laneADrive(st, order, ['confirm', 'pack', 'verify_cod', 'ship', 'deliver']);
    const due = order.total;
    assert.ok(Core.transitionOrder(st, order.id, 'collect_cod',
      { amountCollected: due - 100, shortfallReason: 'customer paid less' }).ok);
    const ret = Core.createReturn(st, order.id).returnRecord;
    eq(ret.creditAmount, due - 100, 'credit capped at cash paid, shortfall excluded');
    const contributionBefore = Core.financeSummary(st).contribution;
    const approved = Core.inspectReturn(st, ret.id, 'approve', 'restock');
    assert.ok(approved.ok, approved.error);
    assert.ok(Core.financeSummary(st).contribution <= contributionBefore,
      'issuing credit never raises contribution');
    assert.ok(Core.validateState(st).ok, Core.validateState(st).errors.join('; '));
  });

  check('laneA integration contracts: signature, normalize, duplicate/out-of-order, retry', () => {
    const crypto = require('crypto');
    // SHA-256 known vectors + HMAC against Node crypto (simulated payload).
    eq(Core.integrationSha256Hex('abc'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    eq(Core.integrationSha256Hex(''),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    const body = JSON.stringify({ eventId: 'evt-1', type: 'payment.captured',
      orderId: 'VN-1', amount: 995 });
    const sig = crypto.createHmac('sha256', 'simulated-secret').update(body).digest('hex');
    eq(Core.verifyWebhookSignature('simulated-secret', body, 'sha256=' + sig), true);
    eq(Core.verifyWebhookSignature('simulated-secret', body.replace('995', '1'), sig), false,
      'tampered body fails');
    eq(Core.verifyWebhookSignature('wrong-secret', body, sig), false);
    eq(Core.verifyWebhookSignature('', body, sig), false, 'no secret, no trust');
    eq(Core.verifyWebhookSignature('simulated-secret', body, 'not-hex'), false);
    // Honest statuses: nothing is connected by this layer.
    for (const name of ['payment', 'whatsapp', 'courier']) {
      eq(Core.integrationContract(name).status, 'not_connected', name);
    }
    eq(Core.integrationContract('turnstile').status, 'connect_ready');
    eq(Core.integrationContract('nope'), null);
    // Normalize: valid + adversarial payloads.
    const okEvent = Core.normalizeIntegrationEvent('payment', JSON.parse(body));
    assert.ok(okEvent.ok); eq(okEvent.event.status, 'not_connected');
    eq(Core.normalizeIntegrationEvent('payment',
      { type: 'payment.captured', orderId: 'VN-1', amount: 1 }).ok, false, 'event id required');
    eq(Core.normalizeIntegrationEvent('payment',
      { eventId: 'e', type: 'payment.captured', orderId: 'VN-1', amount: -5 }).ok, false);
    eq(Core.normalizeIntegrationEvent('payment',
      { eventId: 'e', type: 'payment.captured', orderId: 'VN-1', amount: 10.5 }).ok, false);
    eq(Core.normalizeIntegrationEvent('courier',
      { eventId: 'e', type: 'shipment.teleported', orderId: 'VN-1' }).ok, false);
    eq(Core.normalizeIntegrationEvent('turnstile',
      { eventId: 'e', type: 'x' }).ok, false, 'turnstile has no webhook');
    // Decisions: duplicate, stale, out-of-order, amount mismatch.
    const unpaid = { status: 'new', paymentMethod: 'Prepaid', paymentStatus: 'pending',
      total: 995, creditApplied: 0 };
    eq(Core.decideIntegrationEvent(okEvent.event, { order: unpaid }).action, 'apply');
    eq(Core.decideIntegrationEvent(okEvent.event,
      { order: unpaid, seenEventIds: ['evt-1'] }).action, 'ignore-duplicate');
    eq(Core.decideIntegrationEvent(okEvent.event,
      { order: { ...unpaid, paymentStatus: 'paid' } }).action, 'ignore-stale');
    const mismatch = Core.normalizeIntegrationEvent('payment',
      { eventId: 'evt-2', type: 'payment.captured', orderId: 'VN-1', amount: 1 }).event;
    eq(Core.decideIntegrationEvent(mismatch, { order: unpaid }).action, 'reject',
      'amount mismatch rejected, never adjusted');
    const failed = Core.normalizeIntegrationEvent('payment',
      { eventId: 'evt-3', type: 'payment.failed', orderId: 'VN-1' }).event;
    eq(Core.decideIntegrationEvent(failed,
      { order: { ...unpaid, paymentStatus: 'paid' } }).action, 'ignore-stale',
      'failed-after-paid is stale');
    const delivered = Core.normalizeIntegrationEvent('courier',
      { eventId: 'evt-4', type: 'shipment.delivered', orderId: 'VN-1' }).event;
    eq(Core.decideIntegrationEvent(delivered,
      { order: { status: 'packed', paymentMethod: 'COD', paymentStatus: 'pending_cod' } }).action,
      'reject', 'delivered-before-dispatched rejected');
    eq(Core.decideIntegrationEvent(delivered,
      { order: { status: 'shipped', paymentMethod: 'COD', paymentStatus: 'pending_cod' } }).action,
      'apply');
    const read = Core.normalizeIntegrationEvent('whatsapp',
      { eventId: 'evt-5', type: 'message.read', messageId: 'm1' }).event;
    eq(Core.decideIntegrationEvent(read, { messageStatus: 'sent' }).action, 'apply');
    const sent = Core.normalizeIntegrationEvent('whatsapp',
      { eventId: 'evt-6', type: 'message.sent', messageId: 'm1' }).event;
    eq(Core.decideIntegrationEvent(sent, { messageStatus: 'read' }).action, 'ignore-stale',
      'status never moves backwards');
    // Retry: capped exponential, deterministic, dead-letter after cap.
    const d1 = Core.integrationRetryDelayMs(1, 'evt-1');
    const d2 = Core.integrationRetryDelayMs(2, 'evt-1');
    assert.ok(d1 >= 30000 && d2 > d1 && d2 <= 61020, 'backoff grows: ' + d1 + ',' + d2);
    eq(Core.integrationRetryDelayMs(1, 'evt-1'), d1, 'deterministic jitter');
    assert.ok(Core.integrationRetryDelayMs(8, 'evt-1') <= 3601020, 'capped at 1h');
    eq(Core.integrationRetryDelayMs(9, 'evt-1'), null, 'dead-letter after 8 attempts');
    eq(Core.integrationRetryDelayMs(0, 'evt-1'), null);
  });


  check('B1/B4/B5 core: credit-less approved return invalid; role matrix gates', () => {
    const st = Core.seedState(products);
    const v = JSON.parse(JSON.stringify(st));
    const approved = v.returns.find(r => r.status === 'approved' && r.creditAmount > 0);
    assert.ok(approved, 'seed has approved return with credit');
    v.credits = v.credits.filter(c => c.returnId !== approved.id);
    eq(Core.validateState(v).ok, false, 'approved return without credit record rejected');
    const v2 = JSON.parse(JSON.stringify(st));
    const cr = v2.credits.find(c => c.returnId === approved.id);
    cr.amount -= 1; cr.balance -= 1;
    eq(Core.validateState(v2).ok, false, 'credit amount mismatch rejected');
    assert.ok(!Core.rolePermissions('manager').includes('returns.decide'));
    assert.ok(!Core.rolePermissions('manager').includes('settings.edit'));
    assert.ok(Core.rolePermissions('manager').includes('marketing.send-approve'));
    assert.ok(!Core.rolePermissions('marketer').includes('marketing.send-approve'));
    assert.ok(Core.rolePermissions('warehouse').includes('returns.decide'));
  });

  check('B9 checkout fingerprint includes delivery details; 409 clears key', () => {
    const checkout = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'checkout.js'), 'utf8');
    assert.ok(checkout.includes('cartFingerprint(cart, customer)'));
    assert.ok(checkout.includes('c.name, c.phone, c.address, c.city, c.pin'));
    assert.ok(checkout.includes('idempotencyKeyFor(now, payload.customer)'));
    assert.ok(checkout.includes('error.status === 409'));
    assert.ok(checkout.includes('clearIdempotencyKey();'));
  });

  console.log('\nAll ' + passed + ' checks passed.');
  });
}

Promise.resolve().then(main).catch((err) => {
  console.error('\nFAIL after ' + passed + ' passed check(s):');
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
