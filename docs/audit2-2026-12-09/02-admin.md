# Vaanijyam Admin OS — Audit 2 (all 25 modules)

Date: 2026-12-09 · Read-only audit. No edits, no deploy, no live writes, no account created, no login.
Live GET only: `GET /api/auth/status` → `{"ok":true,"setupRequired":true}`; `GET /api/health` → ok, db true, setupRequired true; admin + storefront HTTP 200; `GET /api/admin/state` unauthenticated → 401. Live `admin.js`/`core.js` md5 identical to local `~/workspace/vaanijyam-build/copy/admin/` (d91dd9e…, f0a6b8a…), so code findings apply to live.
Method: full code review of `admin.js` (3690 lines), `index.html`, `admin.css`, core aggregators/mutators, backend role/reset code; `node core.test.js` → **66/66 PASS**; adversarial probes against seeded state; headless Chromium render of all 25 modules at 1440×900 and 393×852 with API intercepted locally (seed state, zero live writes) — screenshots in `screenshots-admin/` (13 PNGs). Live sign-in screenshot failed (browser tunnel error); live visual = UNVERIFIED, local render of identical code verified. Real iPhone Safari = UNVERIFIED.
Prior audits (`audit-2026-12-09/03,04,06`, department/feature maps) not re-reported; previously-fixed items re-verified in §5.

**Counts: 3 HIGH · 14 MED · 6 LOW.**

---

## 1. HIGH

### H1 · Real login role does not filter the UI at all — every role sees all 25 modules, all buttons, export and import
- Evidence: `visibleModules()` filters only by `ui.previewRole`, never `currentUser.role` (`admin.js:461-465`); search passes `roleKey: ui.previewRole` (`admin.js:3412`); only reset (`admin.js:3512,3597`) and create-login (`admin.js:2464`) check the real role. Measured: a mocked **viewer** login rendered **25 nav buttons** (all modules incl. Finance, Staff, Audit Log, Settings) and **15 export buttons + import file input** in Data & Backup.
- Export is client-side (`admin.js:3272-3292`): any role (sales/support/marketer/staff/viewer) can download full JSON/CSV with customer names+phones despite the on-screen warning "Only Owner or Manager roles should export" (`admin.js:2580`). The server export endpoint's owner/manager gate (`backend/worker.js:568`) is never used by the UI. Import/replace (`admin.js:3305-3314`) is likewise offered to every role.
- Stripped collections make Finance lie for non-manager roles: server empties payments/expenses/credits (`worker.js:456-466`) but UI still renders Finance with computed ₹0-style totals instead of hiding it. Warehouse/viewer also see Customers/Leads modules with masked phones but full order history.
- Site Content policy gate is spoofable from UI: `actorRole: ui.previewRole || 'owner'` (`admin.js:3142`) — a non-owner with no preview passes as owner to core; server does not protect `sitePages`.
- Login role `staff` exists server-side (`worker.js:218,298`) but has **0 modules** in `core.ROLE_DEFS`/`modulesForRole('staff')=[]` (probe) — if ever assigned, UI/core role model has no definition for it.
- Fix: gate nav, search, quick-bar and every mutating control by `currentUser.role` via `modulesForRole` (preview only narrows further); hide export/import unless owner/manager and route export through the gated server endpoint or re-check role in the click handler; viewer = read-only (disable mutators, don't just rely on server 403 + reload); pass real role to `transitionSitePage`; remove or define `staff` role consistently in worker + core + create-login options.

### H2 · "Reset demo data" wording is false — samples are re-seeded, not removed; unsaved changes silently lost
- Evidence: confirm dialog "Sample records … will be removed. Real records are preserved. This cannot be undone" (`admin.js:3601-3603`); `sampleMixNote` everywhere: "reset removes samples and preserves real records" (`admin.js:179-182`). Server instead builds `fresh = Core.seedState(catalogue)` — a full fresh sample set — then appends real records (`worker.js:544-549`). After reset the workspace still contains Sample-badged records; totals still include samples. Owner following the UI's own instruction to "reset to remove samples" can never reach a sample-free workspace.
- Safety: reset handler does not check `syncDirty` (`admin.js:3596-3629`) — unsaved/offline changes are silently overwritten by `reloadState()`. No typed confirmation (client hardcodes `confirm:'RESET'`), no export-first prompt.
- Fix: decide intent — either server strips `demo:true` records (true removal) or reword every note/dialog/toast to "sample records are reset to a fresh sample set; real records preserved". Block reset while `syncDirty`, offer export first, require typed RESET in UI.

### H3 · "View as role" preview impersonates a sample staff member in the persisted audit actor
- Evidence: preview click does `Core.setActor(state, member.name); save();` (`admin.js:3102-3105`) — the sample staff name (e.g. "Sales Assistant (sample)") becomes `state.currentActor` and is pushed to the server. Any action taken during preview is audit-stamped as that sample person, not the real signed-in user; exiting restores the name (`admin.js:3110`) but entries already written remain misattributed. Preview also does not disable mutating buttons, so this is reachable in normal use.
- Fix: preview must be purely local — never `save()` actor change; stamp audit with real user (+ "previewing as X" note if needed); disable mutators while previewing.

---

## 2. MED

### M1 · "Every card opens the exact list behind the number" is false for several cards/badges
Claim at `admin.js:691` and `admin.js:665-667`. Seed-state probe (today 2026-12-08): Leads needing action **8** (stale 5 + follow-ups 3, `core.js:858`) → opens Leads **all 36**, no "needing action" filter exists (`admin.js:1470-1479`); Purchases needing action **3** → all 4 POs, no filter; Unread messages **9** (message sum, `core.js:854`) → all 8 chats, 5 with unread; Open tasks **6** → list of 7 incl. done; nav badges: Orders **6** (new+to-pack) → all orders, Shipping **3** (to-pack+NDR) → whatever tab was last open, Inventory **2** → unfiltered inventory, Returns badge → previous `returnFilter` (not reset on nav click). Priority rows for vendor payables/overdue POs/leads/unread have empty filter (`core.js:3528-3536`). Fix: add destination filters (leads-needing-action, purchases-action, unread-only, open-tasks) or reword claim; reset module filter on badge/card navigation.

### M2 · Sync status invisible on phone; "will retry" overstated; success toast before server ack
`.sync-status{display:none}` on ≤767px and `.who-side{display:none}` phone (`admin.css` auth/phone blocks) — measured `display:none` for both topbar and sidebar sync at 393px. Phone user gets one offline toast, then no persistent Saved/Offline indicator. Offline catch keeps `syncDirty` but only retries on `online` event or next save (`admin.js:299-308,3672`) — toast "will retry" (`admin.js:305`) has no timer/backoff. `mutate()` toasts success immediately while save is debounced 700ms and unacknowledged (`admin.js:430-438,262-270`); import likewise toasts "restored" before PUT result (`admin.js:3311-3313`). Fix: show compact sync pill on phone; retry timer; toast wording "Saved on this device — syncing…" until ack.

### M3 · Settings edits imply storefront effect that does not exist
Settings form (WhatsApp, address, hours, email, exchange days) saves to workspace state with no honesty note (`admin.js:2135-2153`). Storefront is static copy; only catalogue price/visibility/stock and orders/leads/events sync (Integrations text itself says so). Site Content correctly banners "does not publish from here" (`admin.js:2270-2271`); Settings does not. Fix: add same banner; label which fields are internal-only vs live (exchange days affects Returns logic internally).

### M4 · Sample-labelling gaps
Most rows badge Sample (verified), but: seed audit entries have **no `demo` flag (0/195, probe)** so Recent activity + Audit Log sample history is unbadged (`admin.js:718,2555`); Socials performance table shows reach/views/saves with no Sample badge per row and `metricsSource:'sample'` (`core.js:2434`) is never rendered (`admin.js:1622-1632`); chart captions (sales/pipeline/channel/collections) carry no sample label in-chart (page-head note only); dropdown options (create-order customer/product, lead-convert, feedback, issue) don't mark sample customers (`admin.js:760-765,1456,1775,1911`). Fix: flag seed audit `demo:true`, badge performance rows + render metrics source, suffix "(Sample)" in options.

### M5 · Consent overreach + destructive actions without confirm
"Record marketing consent" also sets `whatsapp:true` (`admin.js:3087-3092`) — one click records two consents with source "Recorded in Admin OS", no evidence field. No confirm on: cancel order, reject return, hide product, price save, stock adjustment (note/reason optional, `admin.js:934-938`), archive post/campaign, pause-all messaging. Confirms exist only for deactivate staff, import, reset, sign-out-dirty. Fix: separate marketing/WhatsApp consent toggles with source; confirm destructive/money actions; require adjustment reason.

### M6 · Ctrl+K search coverage + landing precision
Search groups omit campaigns, chats/inbox, feedback, payments, expenses, audit entries (`admin.js:3337-3343`); probe: searching a campaign name finds no campaign. Results cap 6/group with honest "Showing 6 of N" (good), but landing for leads/reviews/posts/vendors/staff/automations/tasks/templates is module top with no highlight/scroll to record (`admin.js:3390-3405`) — in a 36-row Leads list the record must be hunted. Fix: add missing groups; scroll+highlight target row.

### M7 · Long unpaginated lists
Pagination exists only Inventory/Products/Audit Log (25/page). Orders (34), Leads (36), Customers, Socials, Automations, Reviews, Support, Returns render every record with full action rows — phone scroll burden and render cost grow linearly with real data. Fix: paginate or virtualise list modules; collapse action rows.

### M8 · Sidebar findability: laptop 27px targets + Settings below fold; phone drawer half-hidden
Measured 1440×900: nav buttons **27px** high (CSS final density block), nav scrollHeight 803 vs client 771 — Settings + footer partially below fold despite CSS comment "25 modules fit a 900px laptop sidebar". Phone 393×852: drawer nav 1267 vs 615 visible — modules below Intelligence need drawer scroll; ≤2 taps only via drawer search or quick-bar (Action/Orders/Inbox/Search). Topbar wraps to **92px** on phone due to long "Live workspace · sample records flagged" badge (263px). Fix: shorten badge on phone, restore ≥36px laptop targets with sidebar scroll affordance, consider favourites/recent in drawer.

### M9 · Missing empty states
Published reviews section renders empty `<div class="row-list">` with no message when none published (`admin.js:1761-1763`); Staff "Team", Site Pages/Banners, Automations lists likewise blank if empty; Intelligence category/device cards render empty hbar containers. Most other modules have proper `emptyBox`. Fix: emptyBox in each.

### M10 · Inbox "Send reply" wording + Socials/Outreach fixed scheduling
Reply button says "Send reply" (`admin.js:1296`) though nothing is sent (footnote `admin.js:1310` + toast "Reply saved" are honest). Socials Schedule auto-sets tomorrow if no date; Outreach only "Schedule for tomorrow" — no date choice. Fix: "Save reply (not sent — channel not connected)"; date inputs.

### M11 · Finance/Purchases money coherence
Vendor payment recorded in Purchases only reduces payable; it never appears as Finance expense/cash-out, so contribution ignores vendor payments (`admin.js:2355-2360` vs Finance summary). Finance compact strip + hero totals include samples (note covers it) but per-figure sample split is not shown. Fix: record vendor payment as expense/payment record or explicit reconciliation line in Finance.

### M12 · Audit Log area taxonomy misleading
`auditArea()` lumps payment/return/credit into "orders" (`core.js:3407`); seed: **181/195 entries = orders**, price/settings/consent/staff/automations/data filters all zero. Filter UI offers 10 areas (`admin.js:2531`) most empty. Actor for all seed entries "Admin". Fix: split areas (payments, returns), hide zero-count areas or show counts (counts already in option labels — keep, but fix taxonomy).

### M13 · Integrations static/hardcoded status
15 items hardcoded in view (`admin.js:2011-2087`); nav badge "4/15" hardcoded separately (`admin.js:493-494`) — drift risk. "Last sync: Live" is static text, not measured; catalogue count depends on `products.json` fetch race (`admin.js:3680-3688`, fallback state.products). Lifecycle "Data flowing (7 of 9)" for connected items reads as incomplete. Fix: derive badge from items, show real last-sync timestamp from state/version, label stage semantics.

### M14 · Import preview too thin for a destructive replace
Preview shows only orders/customers/products counts + date (`admin.js:2600-2608`); no demo-vs-real split, no diff vs current, no export-first prompt; confirm is generic. Validation itself is sound (tampered import rejected, core test). Fix: richer preview + mandatory export offer.

---

## 3. LOW

- L1 · Orders create dropdown includes 21 awaiting-photo (unlisted) products — orderable in admin though not listed on storefront (`admin.js:763`, probe: 21 no-image, visible). Label them.
- L2 · Tasks: overdue due dates not flagged, no assignee/priority (`admin.js:1985-2002`); seed has past-due open tasks unhighlighted.
- L3 · Waitlist (14 records) has no UI surface except reorder-suggestion counts; `waitlistWaiting` count computed but never displayed.
- L4 · Banner draft→active has no approval gate, unlike pages (`admin.js:2257-2266`); demo-only, but inconsistent with approval story.
- L5 · Unknown order status fallback offers full lifecycle buttons (`admin.js:744-746`) — core validates, but UI invites invalid transitions.
- L6 · Returns page title "Returns" vs nav "Returns & Exchange"; Health "Zero total stock" vs Inventory out-of-stock count differ (explained in hint — acceptable, keep explanation).

---

## 4. Per-module verdicts

| Module | Verdict | Notes |
|---|---|---|
| Action Centre | PASS-WITH-FIXES | Cards/priorities mostly reconcile; M1 destinations, H2 note wording |
| Tasks | PASS-WITH-FIXES | CRUD ok; L2 overdue/assignee, M1 open-count destination |
| Orders | PASS | Lifecycle, COD/prepaid guards, channel chart; L1, M7 |
| Shipping | PASS | Queues reconcile (2/2/2/1/1/2), DEMO AWB, NDR/RTO; M1 badge |
| Returns & Exchange | PASS | Inspection, credit, overdue filter reconcile |
| Leads | PASS-WITH-FIXES | Pipeline/source/score/consent shown; M1, M6, M7 |
| Inbox | PASS-WITH-FIXES | Takeover gate, consent shown; M10 send wording |
| Support | PASS | SLA/breached filter reconciles (7 open, 2 breached) |
| Customers/CRM360 | PASS | Segments computed, timeline, consent; M5 consent overreach |
| Reviews | PASS-WITH-FIXES | No-gating moderation, fit table; M9 empty published |
| Outreach | PASS | Consent audience preview reconciles, would-send only |
| Intelligence | PASS | Funnel/daily/category/device/source/search/journeys, min-cell, sample note |
| Socials | PASS-WITH-FIXES | Approval gate, manual-publish honesty; M4 metrics labelling |
| Site Content | PASS-WITH-FIXES | Approval + hygiene (7) reconcile; H1 actorRole, L4 banner gate |
| Automations | PASS | Kill switch, would-send log, consent exclusions counted |
| Inventory | PASS | Ledger-derived, anomaly flag excluded, incoming separate |
| Products | PASS | 154/133/21 counts computed, price/visibility sync live |
| Purchases | PASS-WITH-FIXES | Incoming≠available, receiving, margin guard sample-labelled; M11 |
| Finance | PASS-WITH-FIXES | Exceptions/COD reconcile, contribution honesty; H1 stripped-role zeros, M11 |
| Integrations | PASS-WITH-FIXES | 4/15 honest, providers NOT CONNECTED; M13 static |
| Staff & Roles | FAIL (UI) | Matrix/preview exist but H1/H3: real role unenforced in UI, preview impersonation |
| Audit Log | PASS-WITH-FIXES | Filters/pagination work; M12 taxonomy, M4 unbadged seed |
| Data & Backup | FAIL (UI gating) | Export/import work + validated; H1 any-role export/import, M14 |
| Site Health | PASS | Catalogue counts reconcile, sample hints |
| Settings | PASS-WITH-FIXES | Validation+audit via core; M3 publish honesty |

## 5. Verified OK (incl. prior fixes holding)
- `core.test.js` 66/66 PASS (money/stock guards, H1–H3 prior fixes, charts reconcile, consent, approval gates, shipping/COD, backup round-trip, search synonyms, priority counts).
- Live code = local code (md5); setupRequired honestly shown, no fake login; unauthenticated state → 401.
- Counts reconcile: payment exceptions 2 = Finance list; COD pending 2 orders ₹2,545 = Shipping = Finance; returns pending 1/overdue 1; support 7/2; reviews moderation 2; site-content hygiene 7; shipping tabs; stock health bands labelled "Out / low" (prior LOW-8 fixed); Rhea anomaly flagged/excluded (prior LOW-4 handled).
- Charts computed from records with captions, aria labels, data tables; empty-chart states present.
- No fake sends/publishing: inbox/automations/outreach/socials/site-content all state not-connected/would-send/demo; DEMO- AWBs; invite = demo record, no email claim.
- Consent gates in core: campaign/automation/review audiences exclude no-consent/withdrawn/capped, rechecked at log time (probe + tests).
- Dead buttons: none found — every generated `data-*` hook is bound (only `data-label`/`data-issue-id` are non-action attributes); all forms bound.
- Phone 393: zero horizontal overflow in all 25 modules (measured); drawer 320px, 44px targets, focus trap, inert, scrim, quick-bar; Ctrl+K + drawer search + phone search work; search empty-state honest.
- Sync: version conflict 409 → refresh toast; server rejection → toast + resync; invalid server state refused, not seeded over; auth loading/setup/login/error states present.
- Reset owner-only in UI (disabled + note) and server (403); export CSV row counts = state counts (14 kinds probed); import validation rejects tampered files untouched.
- Sample badges on records across orders/leads/customers/chats/reviews/campaigns/issues/tasks/POs/staff/pages/banners/search results; aggregate sample-mix notes on headline screens.

## 6. Evidence
Screenshots: `screenshots-admin/` — laptop-action/orders/finance/intelligence/staff/backup, phone-action/drawer/orders/inbox/customers/finance/search (local render, intercepted API, seed state; live visual UNVERIFIED due to browser tunnel failure, live code md5-identical).
