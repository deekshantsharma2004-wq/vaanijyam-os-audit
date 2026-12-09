#!/usr/bin/env node
// Vaanijyam live API tests (see API_CONTRACT.md).
//
//   node api.test.mjs                 # against production workers.dev
//   API_BASE=http://127.0.0.1:8787 node api.test.mjs
//
// NOTE: the order tests create REAL test orders in the database, with
// customer name "API Test — delete" and phone 9000000000, so they can be
// found and deleted in admin. These tests NEVER create an owner account
// and use no real credentials; the wrong-password login test is skipped
// while setup is still required.

if (!process.env.API_BASE && process.env.ALLOW_LIVE_TEST !== "1") { console.error("Refusing live test: set ALLOW_LIVE_TEST=1 or API_BASE."); process.exit(2); }
const BASE = (process.env.API_BASE || "https://vaanijyam-api.vaanijyam.workers.dev")
  .replace(/\/+$/, "");
const TEST_NAME = "API Test — delete";
const TEST_PHONE = "9000000000";

let passed = 0;
let failed = 0;
let skipped = 0;

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function req(method, path, { body, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON body: json stays null, assertions will report it */
  }
  return { status: res.status, json, text };
}

async function test(name, fn) {
  try {
    const detail = await fn();
    if (detail && detail.skip) {
      skipped += 1;
      console.log(`SKIP ${name} — ${detail.skip}`);
    } else {
      passed += 1;
      console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
    }
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${err.message}`);
  }
}

const customer = {
  name: TEST_NAME,
  phone: TEST_PHONE,
  city: "Jaipur",
  address: TEST_NAME,
  pin: "302001",
};

let product = null; // { id, size, price } picked from the live catalogue
let setupRequired = null;

await test("health", async () => {
  const { status, json } = await req("GET", "/api/health");
  assert(status === 200, `status ${status}`);
  assert(json?.ok === true, `ok not true: ${JSON.stringify(json)}`);
  assert(json.service === "vaanijyam-api", `service=${json.service}`);
  assert(json.db === true, `db=${json.db}`);
  assert(typeof json.setupRequired === "boolean", "setupRequired not boolean");
  setupRequired = json.setupRequired;
  return `setupRequired=${setupRequired}`;
});

await test("catalogue shape", async () => {
  const { status, json } = await req("GET", "/api/catalogue");
  assert(status === 200, `status ${status}`);
  assert(json?.ok === true, `ok not true: ${JSON.stringify(json)?.slice(0, 200)}`);
  assert(Array.isArray(json.products) && json.products.length > 0,
    "products missing/empty");
  for (const p of json.products) {
    assert(p.id && p.name, `product missing id/name: ${JSON.stringify(p).slice(0, 120)}`);
    assert(typeof p.price === "number", `product ${p.id} price not a number`);
    assert(Array.isArray(p.sizes) && p.sizes.length > 0,
      `product ${p.id} has no sizes`);
  }
  // Pick the first product/size that can actually be ordered.
  for (const p of json.products) {
    const size = p.sizes.find(
      (s) => s.size && (s.stock === undefined || s.stock === null || s.stock > 0),
    );
    if (size) {
      const price = typeof size.price === "number" ? size.price : p.price;
      product = { id: p.id, size: size.size, price };
      break;
    }
  }
  assert(product, "no orderable product/size in catalogue");
  return `${json.products.length} products; test product ${product.id} ` +
    `size ${product.size} @ ${product.price}`;
});

function requireProduct() {
  assert(product, "no catalogue product available (catalogue test failed)");
  return product;
}

let orderId = null;
const idempotencyKey = `api-test-${crypto.randomUUID()}`;
const orderBody = () => ({
  customer,
  items: [{ productId: product.id, size: product.size, qty: 1 }],
  paymentMethod: "COD",
  note: TEST_NAME,
});

await test("order create COD", async () => {
  requireProduct();
  const { status, json } = await req("POST", "/api/orders", {
    body: orderBody(),
    headers: { "Idempotency-Key": idempotencyKey },
  });
  assert(status === 200 || status === 201, `status ${status}: ${JSON.stringify(json)}`);
  assert(json?.ok === true, `ok not true: ${JSON.stringify(json)}`);
  assert(json.order?.id, "order.id missing");
  assert(json.order.total === product.price,
    `total ${json.order.total} !== catalogue price ${product.price}`);
  assert(json.order.paymentMethod === "COD",
    `paymentMethod=${json.order.paymentMethod}`);
  orderId = json.order.id;
  return `order ${orderId} total ${json.order.total} status ${json.order.status}`;
});

await test("order idempotency replay returns same order", async () => {
  requireProduct();
  assert(orderId, "no order from previous test");
  const { status, json } = await req("POST", "/api/orders", {
    body: orderBody(),
    headers: { "Idempotency-Key": idempotencyKey },
  });
  assert(status === 200 || status === 201, `status ${status}: ${JSON.stringify(json)}`);
  assert(json?.order?.id === orderId,
    `replay id ${json?.order?.id} !== original ${orderId}`);
  return `same order ${orderId}`;
});

await test("price tamper ignored (total = catalogue price)", async () => {
  requireProduct();
  const { status, json } = await req("POST", "/api/orders", {
    body: {
      customer,
      items: [{ productId: product.id, size: product.size, qty: 1, price: 1 }],
      paymentMethod: "COD",
      price: 1,
      total: 1,
      note: TEST_NAME,
    },
    headers: { "Idempotency-Key": `api-test-tamper-${crypto.randomUUID()}` },
  });
  assert(status === 200 || status === 201, `status ${status}: ${JSON.stringify(json)}`);
  assert(json?.order?.total === product.price,
    `tampered total ${json?.order?.total} !== catalogue price ${product.price}`);
  return `order ${json.order.id} total ${json.order.total}`;
});

await test("prepaid rejected 422", async () => {
  requireProduct();
  const { status, json } = await req("POST", "/api/orders", {
    body: { ...orderBody(), paymentMethod: "PREPAID" },
    headers: { "Idempotency-Key": `api-test-prepaid-${crypto.randomUUID()}` },
  });
  assert(status === 422, `status ${status}: ${JSON.stringify(json)}`);
  assert(json?.ok === false, `ok not false: ${JSON.stringify(json)}`);
  return json.error || "";
});

await test("invalid product rejected", async () => {
  const { status, json } = await req("POST", "/api/orders", {
    body: {
      customer,
      items: [{ productId: "invalid-product-id-api-test", size: "M", qty: 1 }],
      paymentMethod: "COD",
      note: TEST_NAME,
    },
    headers: { "Idempotency-Key": `api-test-invalid-${crypto.randomUUID()}` },
  });
  assert(status >= 400 && status < 500, `status ${status}: ${JSON.stringify(json)}`);
  assert(json?.ok === false, `ok not false: ${JSON.stringify(json)}`);
  return `status ${status}`;
});

await test("lead create", async () => {
  const { status, json } = await req("POST", "/api/leads", {
    body: {
      name: TEST_NAME,
      phone: TEST_PHONE,
      source: "website",
      message: TEST_NAME,
    },
  });
  assert(status === 200 || status === 201, `status ${status}: ${JSON.stringify(json)}`);
  assert(json?.ok === true && json.lead?.id,
    `lead.id missing: ${JSON.stringify(json)}`);
  return `lead ${json.lead.id}`;
});

await test("events accept", async () => {
  const { status, json } = await req("POST", "/api/events", {
    body: {
      events: [{
        type: "page_view",
        path: "/api-test",
        sessionId: `api-test-${crypto.randomUUID()}`,
      }],
    },
  });
  assert(status === 200 || status === 201, `status ${status}: ${JSON.stringify(json)}`);
  assert(json?.ok === true, `ok not true: ${JSON.stringify(json)}`);
  assert(json.accepted === 1, `accepted=${json.accepted}`);
  return "accepted=1";
});

await test("auth status", async () => {
  const { status, json } = await req("GET", "/api/auth/status");
  assert(status === 200, `status ${status}`);
  assert(json?.ok === true, `ok not true: ${JSON.stringify(json)}`);
  assert(typeof json.setupRequired === "boolean", "setupRequired not boolean");
  setupRequired = json.setupRequired;
  return `setupRequired=${setupRequired}`;
});

await test("admin state without token is 401", async () => {
  const { status, json } = await req("GET", "/api/admin/state");
  assert(status === 401, `status ${status}: ${JSON.stringify(json)?.slice(0, 200)}`);
  assert(json?.ok === false, `ok not false: ${JSON.stringify(json)?.slice(0, 200)}`);
});

await test("login wrong password is generic 401", async () => {
  if (setupRequired !== false) {
    return { skip: "setup still required; never creating an owner in tests" };
  }
  const { status, json } = await req("POST", "/api/auth/login", {
    body: { email: "api-test-nonexistent@example.com", password: "wrong-password-api-test" },
  });
  assert(status === 401, `status ${status}: ${JSON.stringify(json)}`);
  assert(json?.ok === false && !json.token,
    `expected generic failure, got: ${JSON.stringify(json)}`);
});

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped (base ${BASE})`);
process.exit(failed > 0 ? 1 : 0);
