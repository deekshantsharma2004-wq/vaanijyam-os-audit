# Vaanijyam Gap Analysis — Lane 3: Agent System & Governance

Date: 2026-12-10 IST · **Assessment / design only.** No code, deploy, client contact,
or founder message in this lane. Inputs: founder rules in `~/AGENTS.md` as summarised
in the brief (Top-2% persona+benchmark, independent Checker with veto/fix-power,
5-Thing Agent Pack, batched approvals, no fake-live), department map
`VAANIJYAM_DEPARTMENT_MAP_2026-12-09.md`, production-readiness assessment
`PRODUCTION_READINESS_ASSESSMENT_2026-12-10.md`, and a directory inventory of
`~/workspace/custom-skills/` (217 skills present) + `/opt/muse/skills/`, with header
reads of the 15 most relevant skills. Skill *existence* below is verified; skill
*fitness for Vaanijyam* is not, unless stated — most local skills were built for
Aangan / Tooth Tales / DentalOS / Craft N Build, so their method transfers, their
"proven" status does not.

**Verdict:** Vaanijyam does not need more agents; it needs a governed roster.
15 named specialist responsibilities, run in 5 parallel lanes under one
orchestrator, one independent Checker with veto, one canonical master document,
and an evidence contract that makes "done" unclaimable without proof. Everything
below is the operating system for that — not a new build plan.

---

## 1. Skill-first agent definitions (Enterprise directive, prominent)

**Rule: no agent is defined by a persona name; every agent is defined by
(1) responsibility, (2) actual skills/tools it must load, (3) benchmark it is
judged against, (4) evidence it must produce.** A persona label without a loaded,
read, in-date skill is decoration and is banned. Before any assignment the
orchestrator runs this sequence:

1. **Inventory first:** search `~/workspace/custom-skills/` + system skills +
   connector docs for the domain. Record what exists, its owner niche, review
   date, and proven status *as written in the skill itself*.
2. **Read before use:** the assigned agent reads the full `SKILL.md`; a directory
   listing or a memory of the skill is not loading it.
3. **Fresh-verify:** local bank is reference only. Any library/repo/platform fact
   inside a skill is re-verified on the real source before it drives a decision
   (stars/licence/activity for repos; official docs for platform rules/pricing).
4. **Adapt, don't transplant:** niche-bound rules (e.g. Aangan's 88-pots rule,
   Tooth Tales positioning) never carry into Vaanijyam. Only the method carries,
   and the adaptation is written into the task pack.
5. **Gap = declared:** if no adequate skill exists, the task pack says so and
   either (a) commissions a skill first (research → SOP → pilot → checker), or
   (b) proceeds as explicitly unskilled work with a lower evidence claim.
   Inventing expertise is a veto offence.
6. **Proven is earned per project:** a skill is "proven for Vaanijyam" only after
   one real Vaanijyam task run under it passes independent check. Until then its
   status is `ADAPTED-UNPROVEN` in the matrix, however proven it is elsewhere.

### 1.1 Actual skills/tools inventory (relevant subset, verified present 2026-12-10)

Custom skills (`~/workspace/custom-skills/`, 217 total; headers read where noted):
`ecommerce_uiux`, `frontend_craft` (v2.0.0, review 2027-03-06, website track
self-declared PROVEN), `frontend_best_stack_2026`, `design_taste_frontend`,
`ui_ux_design_system`, `ui_ux_pro_max`, `website_design_craft`,
`backend_best_stack_saas`, `aangan_ecommerce_listing`, `aangan_merchandising_pricing`,
`aangan_cro_analytics`, `aangan_ux_research`, `aangan_sales_copy`,
`aangan_visual_merchandising`, `aangan_image_qa`, `aangan_image_seo`,
`aangan_dam_asset_management`, `aangan_retention_lifecycle`,
`aangan_consumer_psychology`, `ads_ops` (NOT PROVEN — pilot pending, review
2027-01-02), `analytics_experimentation` (Tooth Tales-bound, no live data),
`competitor_research` (Tooth Tales-bound), `content_strategy` (Tooth Tales-bound),
`crm_followup_ops` (NOT PROVEN, review 2027-01-02), `compliance_qa_ops`
(NOT PROVEN, review 2027-01-02), `security_scan_stack` (gitleaks/semgrep/trivy/
ZAP, sources verified 2026-11-20 — re-verify before use), `web_quality_audit`
(v2.0, review 2027-03-06), `website_quality_gate_all_departments`,
`deliverable_quality_gate`, `verified_research_before_build`, `brand_voice_lint`,
`asset_management`, `social_media_ops`, `lead_conversion_ops`, `growth_ops`,
`dentalos-devops-sre-platform`, `dentalos-qa-toggle-user-test`,
`dentalos-security-defensive-audit`, `bughunter-*` family (~60 offensive-security
skills — usable only for authorised defensive review of our own build),
`ponytail_coding`.

System skills (`/opt/muse/skills/`): `documents`, `wide-research`, `shopping`,
`image-search`, `live-page-checks`, `store-operations`, `social-publishing`,
`social-content-performance`, `advertising-campaigns`, `business-finance`,
`customer-outreach`, `form-design`.

Connectors on hand (verify connection before relying): GitHub, Cloudflare
(custom), Vercel, Gmail, Google Drive/Docs/Sheets, Notion, Canva, Instagram,
Facebook, Meta Ads, Places. **No connector = not connected**; a skill or doc
mentioning WhatsApp/payment/courier does not make it live (no fake-live).

**Known inventory gaps for Vaanijyam (no adequate skill found):** Indian D2C
apparel operations (COD/NDR/RTO economics), GST invoicing/reconciliation,
courier-aggregator operations, WhatsApp Business API operations for retail,
Cloudflare Workers/D1 production operations, Playwright-grade E2E testing,
accessibility (WCAG) audit. These are skill-commissioning candidates, in that
priority order, before the corresponding build work is claimed expert-level.

### 1.2 Skill matrix (15 specialists × skills/tools × status)

Status key: **P** = proven on Vaanijyam (none yet — honest zero) ·
**A** = adapted method, unproven here · **N** = skill itself declares NOT PROVEN ·
**G** = gap, no adequate skill.

| # | Specialist | Primary skills to load | Tools | Status |
|---|---|---|---|---|
| 1 | Product & Business-Process Architect | `verified_research_before_build`, `deliverable_quality_gate`, department/feature maps | Docs, Sheets | A |
| 2 | Storefront UX/UI Designer | `ecommerce_uiux`, `ui_ux_design_system`, `design_taste_frontend`, `aangan_visual_merchandising` (method) | Canva, browser screenshots | A |
| 3 | Frontend Engineer | `frontend_craft`, `frontend_best_stack_2026`, `ponytail_coding` | Git, Playwright-class checks, screenshots 360/393/430/1440 | A |
| 4 | Catalogue, Data & Photo Integrity | `aangan_ecommerce_listing`, `aangan_image_qa`, `aangan_dam_asset_management`, `asset_management` (methods) | Sheets, image tooling | A |
| 5 | Backend / API / Database Engineer | `backend_best_stack_saas`, `dentalos-backend-api-toggles` (method) | Cloudflare/D1 docs, GitHub | A/G (Workers/D1 ops) |
| 6 | Commerce Operations (orders, fulfilment, returns, COD) | `store-operations` (system), department map §2 | Admin OS, Sheets | G (COD/NDR/RTO) |
| 7 | Finance, GST & Reconciliation | `business-finance` (system), `compliance_qa_ops` | Sheets | N/G (GST) |
| 8 | CRM, Support & Customer Comms | `crm_followup_ops`, `customer-outreach` (system), `lead_conversion_ops` | WhatsApp/IG only when connected | N |
| 9 | Growth: SEO, Analytics, CRO, Ads | `aangan_cro_analytics`, `aangan_image_seo`, `ads_ops`, `analytics_experimentation`, `advertising-campaigns` | GA4/Search Console/Meta Ads when connected | A/N |
| 10 | Content, Brand & Copy | `aangan_sales_copy`, `brand_voice_lint`, `content_strategy` (method), `social_media_ops` | Canva, Instagram/Facebook connectors | A |
| 11 | Integrations, Automation & AI Copilot | `verified_research_before_build`, `dentalos-ai-llm-guardrails-voice` (method) | Provider official docs/APIs | A/G (WhatsApp BSP, courier) |
| 12 | Security, Privacy & Compliance | `security_scan_stack`, `dentalos-security-defensive-audit`, `compliance_qa_ops`, selected `bughunter-*` (own-build only) | gitleaks/semgrep/trivy/ZAP (re-verify versions) | A/N |
| 13 | DevOps, SRE & Release | `dentalos-devops-sre-platform` (method), `website_ops` | Cloudflare, Vercel, GitHub, uptime/error tooling | A/G |
| 14 | QA & Test Automation (builder-side) | `web_quality_audit`, `website_quality_gate_all_departments`, `dentalos-qa-toggle-user-test` (method) | Test suites, screenshot/measurement harness | A/G (E2E, WCAG) |
| 15 | Independent Checker / Devil's Advocate | `deliverable_quality_gate`, `web_quality_audit`, `verified_research_before_build` + the checked lane's skill | Own-eyes screenshots, re-run tests, source grep | A — independence is the qualification |

The matrix is a living register inside the master (§9): every completed task
updates the row's status with evidence link + date; a skill past its review date
drops to `STALE — re-verify before use` automatically.

---

## 2. The 15 specialist responsibilities, mapped to parallel lanes

Orchestrator (parent agent) sits above the lanes: owns sequencing, the 5-Thing
Pack per assignment, batched founder approvals, and integration. The orchestrator
builds nothing and checks nothing — that separation is what makes the Checker real.

| Lane | Specialists | Owns (single-writer surfaces) | Parallel-safe because |
|---|---|---|---|
| **A — Customer Experience** | 2 UX/UI · 3 Frontend · 10 Content/Copy | Storefront pages, design system, copy deck | Works against frozen catalogue/data contract from Lane B; copy is data, not code |
| **B — Commerce Engine** | 4 Catalogue/Data · 5 Backend · 6 Commerce Ops | `products.json`/photos, Worker+D1, order/fulfilment/returns logic (`core.js`) | API + state contracts frozen before Lane A/C consume them |
| **C — Business OS** | 1 Product Arch · 7 Finance/GST · 8 CRM/Support | Admin modules, finance formulas, leads/inbox/support workflows | Admin surfaces disjoint from storefront; formulas specified before coded |
| **D — Growth & Intelligence** | 9 Growth/SEO/Analytics · 11 Integrations/Automation/AI | SEO/meta, analytics events, provider integrations, automations, Copilot | Connect-ready shells; nothing here blocks A–C, and nothing goes live without connection evidence |
| **E — Trust & Release** | 12 Security/Privacy · 13 DevOps/SRE · 14 QA Automation | Threat model, scans, CI/deploy pipeline, backups/monitoring, test suites | Reads all lanes, writes only its own gates/tooling; sole deployer is 13 |
| **Cross-lane** | 15 Independent Checker | Verdict files only — never edits the work it checks | Starts at brief stage (attacks the plan), not after build |

**Parallelism rules (coordination-error guards):**
- **One writer per file/surface at a time**, declared in the task pack; shared
  files (`core.js`, `admin.js`, master doc) are edited by one lane per round,
  others propose patches to the owner.
- **Contract-first:** lanes parallelise only after the interface they share
  (API shape, state schema, design tokens, copy keys, event names) is written
  and checker-reviewed. No contract = sequential, however slow that feels.
- **Integration windows:** lanes merge at declared checkpoints, not continuously;
  each checkpoint = full test suite + screenshot set + checker spot-verdict.
- **Single deployer:** only Specialist 13 deploys, only on founder haan, only
  the exact commit the Checker signed. Preview/staging first, production second.
- **No lane grades itself:** builder QA (14) finds defects; Checker (15) decides
  pass/veto. Both reports travel with the deliverable; disagreements are shown,
  not averaged away.
- **Top-2% bar per lane:** each lane names its benchmark before work starts
  (e.g. Shopify-class admin organisation, ERPNext-class department completeness,
  web.dev thresholds) and the delivery is compared side-by-side against it.
  Below benchmark = STOP + REJECT, not "ship and polish".

Responsibility one-liners (accountable outcome, not activity):
1. **Product Arch** — every department/feature has one home, one owner, one reason; nothing orphaned or duplicated.
2. **UX/UI** — a first-time phone user finds, understands, and can buy/exchange without help; measured, not vibes.
3. **Frontend** — pages render fast, responsively, accessibly on 360→1920px; no layout defect reaches the founder.
4. **Catalogue/Data** — 154 products' names, prices, sizes, photos are provably the client's real ones; gaps labelled, never filled with invention.
5. **Backend** — state is durable, authorised, idempotent, and recoverable; no silent data loss path exists.
6. **Commerce Ops** — order→confirm→pack→ship→deliver/exchange runs with guards; COD cash is tracked to collection.
7. **Finance/GST** — every rupee figure reconciles to records and is labelled by what it is (gross ≠ collected ≠ profit); tax position flagged for CA, never asserted.
8. **CRM/Support** — no enquiry or complaint dies unseen; consent is recorded and re-checked at send time.
9. **Growth** — demand creation is measured end-to-end (source→order→cash) or honestly labelled unmeasured.
10. **Content/Copy** — professional English, true claims only, every promise on the site is one operations can keep.
11. **Integrations/AI** — each provider is in a named state (not connected / connect-ready / connected-verified); automations log would-send before they ever send; Copilot answers only from records.
12. **Security/Privacy** — least-privilege roles, PII minimised and masked, secrets never in code/chat, DPDP/consent duties tracked.
13. **DevOps/SRE** — deploy is reproducible, monitored, backed up, and restorable — restore rehearsed, not assumed.
14. **QA Automation** — regression suites cover money, stock, auth, and layout measurements; a red suite blocks merge.
15. **Checker** — tries to break the claim, re-runs the evidence personally, and vetoes anything unproven; sign-off names what was *not* covered.

---

## 3. Research methodology (how any lane earns the right to build)

Cycle for every non-trivial task: **UNDERSTAND → RESEARCH → REASON → PLAN →
EXECUTE → INSPECT → CORRECT → VERIFY → DELIVER → LEARN.**

1. **Deconstruct first:** split the task into parts, map dependencies, write the
   possible-mistakes list (what can go wrong, what's missing, what's extra)
   *before* researching solutions. Founder's words are the intent, never the
   final spec — completing/validating them is the agent's job.
2. **Primary sources over summaries:** official docs/policies, provider pages,
   real GitHub repos, the client's own site/socials for client facts. Secondary
   sources are leads, not evidence. Vendor figures are labelled vendor-reported.
3. **Benchmark the top:** identify how top-2% practitioners/products in that
   exact domain do it, from verifiable work — then state where Vaanijyam will
   match, deliberately differ (one Jaipur shop ≠ marketplace), or defer.
4. **Opposite case mandatory:** every recommendation carries its strongest
   counter-argument and the condition that would flip the decision.
5. **Fresh-verify, always:** local notes/skills are reference only; prices,
   platform rules, API limits, law, and repo health are checked live at use time.
6. **Client facts only from client surfaces:** nothing about Vaanijyam the
   business is invented; unknowns go to the Owner Decision Register (§7) as
   questions, not assumptions baked into code or copy.
7. **Research output is a decision input, not a deliverable:** a lane that
   returns only research when a deliverable was asked has not done the work.
   Research ends in: recommendation + evidence + mistakes avoided + next action.

---

## 4. Git governance

Current reality (from prior lanes): build lives in `~/workspace/vaanijyam-build/`
with deploy scripts, zips, and screenshot folders alongside code; audit packs have
been published to GitHub. Governance below is the target state; adopting it is a
founder-approved change, not done by this lane.

- **One repo, one truth:** a single private repo for Vaanijyam code + master doc;
  audit-pack/public copies are exports of a tagged commit, never edited directly,
  and made private after audit per founder instruction.
- **Branch model (trunk-based, small team):** `main` = always deployable,
  protected; short-lived `lane/<a-e>-<slug>` branches per task; no long-lived
  develop/release branches, no version-named branches (no v2/v3/v4 — see §9).
- **Commits:** small, atomic, message = `lane: what + why` with task ID;
  no commit mixes lanes; generated files, zips, screenshots, and secrets never
  committed (evidence lives in the evidence store, linked by commit SHA).
- **Merge gate:** PR (or patch review for local flow) requires: tests green,
  lane-owner review, Checker verdict for anything user/money/auth-facing,
  and a changelog line in the master. Author never merges own work unchecked.
- **Tags = releases:** `release-YYYY-MM-DD-<n>` on the exact deployed commit;
  deploy record (who, when, what SHA, preview URL, founder haan reference)
  appended to the master. Rollback = redeploy previous tag, rehearsed once.
- **Secrets & data:** `.env`/credentials never in repo or chat; gitleaks-class
  scan in the merge gate; client/customer data never committed, including in
  test fixtures (synthetic only, labelled demo).
- **History hygiene:** no force-push to `main`; mistakes are fixed forward with
  a revert commit that names the defect; the mistake register (§8) links to it.
- **Ownership file:** CODEOWNERS-style map = lane ownership table in §2;
  touching another lane's surface requires that lane's review.

## 5. Open-source evaluation criteria — only where justified

Default is **build small / use platform primitives**; open source is adopted only
when it removes real risk or real work. Each adoption needs a one-page record in
the master (problem, alternatives incl. "do nothing", decision, review date).

Adopt only if **all** hold:
1. **Justified need:** the capability is non-trivial, security- or correctness-
   sensitive, or would take disproportionate effort to build well (e.g. auth,
   scanning, test runners) — not for trivial utilities we can own in 30 lines.
2. **Licence fit:** permissive (MIT/Apache-2.0/BSD) for anything shipped;
   copyleft (GPL/LGPL) only as unmodified external tooling, never linked into
   client deliverables, and flagged in the record.
3. **Verified health, checked live:** real repo page read at decision time —
   recent commits/releases, issue responsiveness, maintainer count, stars as a
   weak signal only. Archived/abandoned = reject, however famous.
4. **Security posture:** known-CVE history and patch speed checked; dependency
   tree size counted — every transitive dependency is attack surface we adopt.
5. **Exit cost:** we can remove it in a day (thin wrapper, data in our formats);
   no OSS choice may hold client data hostage.
6. **Cost honesty:** "free" includes hosting, maintenance, and upgrade labour;
   compared against the paid/platform option on total cost, not sticker price.
7. **Pin + review:** exact version pinned, lockfile committed, review date set;
   upgrades are deliberate tasks with tests, never silent.

Reject on sight: star-count as the argument, README-only evaluation, unmaintained
forks, licence ambiguity, phone-home/telemetry in client-facing code, and any
repo whose adoption exists to look advanced rather than to solve the named problem.

## 6. Agent task & evidence contract

No assignment without a **5-Thing Pack**; no completion claim without evidence.

**Task pack (orchestrator → agent), all five mandatory:**
1. **Context** — intent, relevant master sections, prior decisions, files/rules.
2. **Orchestration** — lane, sequence, handoffs, single-writer surfaces, deployer.
3. **Evaluation** — how it will be checked, by whom (Checker named), success proof.
4. **Guardrails** — NEVER list, scope boundary, Andon Cord (stop conditions:
   money/auth/data-loss risk, unverified client fact needed, benchmark unreachable).
5. **Human oversight** — exactly where founder haan is required (money, publish,
   external message, delete/overwrite, production, architecture, brand assets);
   approvals are **batched** into one request, never drip-fed.

**Evidence contract (agent → orchestrator/Checker):** every return contains —
what was done; files/commits changed; tests run with actual output counts;
screenshots personally viewed (laptop + phone sizes) for any visual claim;
numbers traced to source records; claims-vs-source grep for copy; **coverage
statement naming what was NOT covered**; open risks and decision-register items
raised. "Done/pass/ready/live" without this bundle is returned unreviewed.

**Evidence statuses (used everywhere — master, verdicts, matrix, reports):**
| Status | Meaning |
|---|---|
| `VERIFIED` | Checked personally against primary source/live system, evidence linked, date stamped |
| `TESTED-LOCAL` | Proven in local harness/screenshots only; live behaviour unproven |
| `REPORTED` | Claimed by founder/builder/vendor; not independently checked |
| `VENDOR-REPORTED` | Provider's own figures/features; not our measurement |
| `UNVERIFIED` | Asserted somewhere, no evidence gathered — must never be quoted as fact |
| `NOT CONNECTED` | Integration absent; UI must say so; no fake-live wording anywhere |
| `BLOCKED` | Cannot proceed/assess without a named decision, access, or client fact |
| `STALE` | Was verified, past review date or superseded — re-verify before use |

Status only moves up with new evidence, and the move is recorded (who, when, link).
Summary fidelity: no report may upgrade a status in paraphrase ("tested locally"
never becomes "works live"; "pilot-ready" never becomes "production-ready").

## 7. Decision records & Owner Decision Register

**Decision Record (ADR-lite), one per consequential choice**, stored in the
master (§9) and never edited after acceptance — superseded by a new record:
`ID · date · decision · context · options considered · evidence · consequences ·
revisit trigger · decider (founder/orchestrator/lane) · status (accepted/superseded)`.
Architecture, pricing, policy, brand, and provider choices all require one;
routine implementation choices do not.

**Owner Decision Register** — the single list of things only the founder (or
client, via founder) can decide. Lanes add items; only the founder closes them.
Each item: `ID · question in plain words · why it blocks · options with honest
trade-offs · recommendation · default if unanswered (safe, reversible) · date raised`.
Rules: batched into one founder ask per round; work that doesn't depend on an
open item proceeds; work that does, stops at the gate — it never guesses a client
fact (measurements, delivery charges, GSTIN, support email, exchange terms) into
code or copy. Current known-open classes (from prior lanes, for the register's
first population): client policy/data gaps, payment/WhatsApp/courier connection
order and accounts, design direction lock, pricing/approach to client, deploy
haan per release, repo privacy after audit.

## 8. Independent QA & Definition of Done

**Independent QA structure:** Builder QA (14) runs suites and measured visual
checks continuously. The Checker (15) is organisationally separate: did not build
it, does not report to the builder, holds **veto + fix-power**, re-runs tests
personally, views screenshots with own eyes, triple-matches numbers to source,
and attacks edge cases (money rounding, stock races, auth bypass, demo-data
leakage, fake-live wording). No link/file/deploy reaches the founder before a
Checker verdict file exists with an earlier timestamp. A veto is closed only by
fix + re-check, never by argument. Every verified failure enters the mistake
register (what, root cause, guard added) so the same class cannot recur silently.

**Definition of Done — a task is done only when ALL hold:**
1. Acceptance criteria from the task pack met, each with evidence (§6 statuses).
2. Tests green (unit/logic + relevant harness); new behaviour has new tests.
3. Visual work: measured check passed at 360/393/430 + laptop — no overlap,
   fold, spacing-system, wrap, duplication, or tap-target defect; screenshots viewed.
4. No fake-live: every unconnected provider, demo record, and unproven claim is
   labelled as such on the surface itself.
5. Numbers reconcile to records; finance labels exact; copy claims grep-verified.
6. Security/privacy: roles enforced server-side where real, PII masked per role,
   secrets scan clean, consent honoured.
7. Checker verdict = PASS (or PASS-WITH-FIXES with fixes re-checked), coverage
   statement included, vetoes zero.
8. Master doc updated same round (status, decisions, register, changelog) —
   undocumented done is not done.
9. Founder gate honoured: anything in the haan list waited for haan; approvals batched.
10. Rollback/recovery path named for anything deployed; backup/restore status honest.

"Done" for a **release** additionally requires: preview verified → founder haan →
single-deployer production deploy of the signed commit → post-deploy smoke check
on the real URL → deploy record in master. Anything less is "built", not "live".

## 9. Final deliverables structure — canonical `VAANIJYAM_MASTER.md`

**One master, forever.** No `V2/V3/V4`, no dated copies, no parallel "final"
files. The master is edited in place; git history is the version record;
superseded content is struck into the changelog/decisions, not forked into a new
document. Research/audit files remain as evidence annexes *linked from* the
master — they never compete with it. If a fact is not in the master, it is not
the project's position.

```
VAANIJYAM_MASTER.md
├─ 0. Header: purpose, status line (one honest sentence), last-updated, owner
├─ 1. Client & business truth (only verified facts; unknowns → §12)
├─ 2. Product scope & department map (one home per feature, priorities)
├─ 3. Architecture & data contracts (state schema, API, roles, integrations states)
├─ 4. Design system & copy rules (tokens, benchmarks, banned claims)
├─ 5. Commerce & finance rules (formulas, COD/exchange policy as confirmed)
├─ 6. Agent system: 15 specialists, lanes, skill matrix (§1.2), task/evidence contract
├─ 7. Git, release & environment governance (§4) + deploy records
├─ 8. Open-source & provider register (adoption records, §5; connection states)
├─ 9. Quality gates: DoD (§8), Checker verdicts index, mistake register
├─ 10. Research log (method §3; links to evidence annexes, statuses)
├─ 11. Decision records (ADR-lite, §7)
├─ 12. Owner Decision Register (open items only; closed → §11)
├─ 13. Risks, blockers & coverage statement (what is NOT covered/proven)
└─ 14. Changelog (dated, one line per round: what changed, commit/tag, verdict)
```

**Final deliverable set for the project** (what "complete" hands over):
1. `VAANIJYAM_MASTER.md` — the single canonical record above.
2. The repo at a tagged release commit (code + tests + lockfiles, secrets-free).
3. Evidence annex: Checker verdicts, test outputs, screenshot sets, scan reports —
   linked from master §9/§10, stored outside the repo if bulky.
4. Owner pack: plain-language runbook (daily ops, day-close, incident steps),
   credentials/account handover list (values via secure route, never in docs),
   backup/restore proof, and the open Owner Decision Register.
5. Nothing else is "final": zips, previews, and audit packs are exports of the
   above, labelled with commit + date, and disposable.

**Gap summary for Lane 3:** the roster, skills, and rules largely exist; what is
missing is the connective governance — skill matrix kept current, contract-first
parallelism, git/release discipline, evidence statuses enforced in every report,
decision/owner registers maintained, and the single master replacing the current
sprawl of dated documents. Closing those is documentation-and-discipline work,
not new building, and it is the precondition for every other lane's "done" to
mean anything.
