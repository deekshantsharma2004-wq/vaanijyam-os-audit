# Vaanijyam Backend API Contract (2026-12-09)

Base: https://vaanijyam-api.vaanijyam.workers.dev
CORS: only https://vaanijyam.pages.dev (+ localhost dev origins 127.0.0.1/localhost any port).
All bodies JSON. Errors: {ok:false,error:"..."} with proper status.

## Public
- GET /api/health -> {ok:true, service:"vaanijyam-api", db:true, setupRequired:bool, time}
- GET /api/catalogue -> {ok:true, products:[...products.json shape...]} (visible only, prices/stock from DB)
- POST /api/orders  (Idempotency-Key header required)
  body {customer:{name,phone,email?,city,address,pin}, items:[{productId,size,qty}], paymentMethod:"COD", note?}
  Server re-validates price/stock from DB, reserves stock, creates customer+order.
  -> {ok:true, order:{id,total,status,paymentMethod,items}}  (no PII echo beyond name)
  Prepaid: 422 {ok:false,error:"Online payment is not connected yet. Cash on Delivery is available."}
- POST /api/leads {name,phone,email?,source:"website"|"whatsapp"|"instagram"|"google"|"referral",message?,productId?}
  -> {ok:true, lead:{id}}
- POST /api/events {events:[{type,path?,productId?,category?,query?,source?,device?,sessionId}]} max 50, types: page_view,product_view,category_view,search,add_to_cart,checkout_start,order_placed,lead_submit
  -> {ok:true, accepted:n}

## Auth
- GET /api/auth/status -> {ok:true, setupRequired:bool}
- POST /api/auth/setup {name,email,password} (only when no users; creates owner) -> {ok:true, token, user:{id,name,email,role}}
- POST /api/auth/login {email,password} -> {ok:true, token, user} ; rate-limited, generic error
- POST /api/auth/logout (Bearer) -> {ok:true}
- GET /api/auth/me (Bearer) -> {ok:true,user}
- POST /api/auth/users (Bearer, owner only) {name,email,password,role} -> create staff login
Password >=10 chars. Token: Bearer, stored hashed server-side, 7-day expiry.

## Admin (Bearer required)
- GET /api/admin/state -> {ok:true, state:{...AdminCore state...}, version:int}
- PUT /api/admin/state {state, version} -> {ok:true, version:int+1}
  Optimistic concurrency: stale version -> 409 {ok:false,error:"state_conflict",version:current}
  Role guards: staff/warehouse cannot change expenses/payments/settings/staff collections;
  manager cannot change staff/settings. Owner unrestricted.
  Server decomposes state into D1 tables (one row per record) + audit entry.
- POST /api/admin/reset-demo (owner) -> reseeds demo records, keeps users + real (non-demo) records? 
  Implementation: full reseed of demo state but preserves non-demo orders/customers/leads/events by re-applying them. If too complex: owner-only full reseed with explicit {confirm:"RESET"} and report must state it wipes real records too — prefer preserving.
- GET /api/admin/export (owner/manager) -> {ok:true, exportedAt, tables:{name:count}}

## Notes
- Demo seed records carry demo:true; real storefront orders/leads/events demo:false/absent.
- state.today: server sets to current IST date on seed; demo seed anchored but new records use real date. AdminCore logic uses state.today — server updates state.today to IST today on each state load? NO: that breaks demo reconciliation counts (overdue etc. shift). Keep state.today as stored; new real orders get real date in createdDate fields while core uses state.today for ledger/payment dates. Acceptable, document.
  Actually for real operation, today must advance. Compromise: on GET state, if stored today < real IST today, advance state.today to real today and persist. Demo counts will shift naturally (overdue grows) — that is real operation. Tests use core directly, unaffected.
- No PII in URLs. No secrets in code. CORS locked.

## AI Copilot + auth additions (2026-12-09)
- POST /api/copilot (Bearer) {question} -> deterministic records-engine answer with source/period/evidence; never invents figures; role-masked; LLM provider not connected.
- GET /api/auth/users (Bearer, owner) -> staff login list
- POST /api/auth/users/manage (Bearer, owner) -> disable/revoke/reset staff login
- POST /api/auth/change-password (Bearer) {currentPassword,newPassword}
