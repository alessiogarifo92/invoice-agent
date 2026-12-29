# Decisions

Each phase gate of the project lifecycle records its outcome here. Tickets reference these entries instead of re-deriving them.

## Phase 1 — Idea (confirmed 2026-11-10)

- **Direction:** invoice-agent, an AI agent for B2B supplier invoices (PDF). The reserve alternative (evolving `telegram-jobs-bot` into a job-matching agent) is not pursued.
- **Purpose:** portfolio project for AI / agents engineer roles in Amsterdam. Interview pitch: "I built an agent that handles money, and these are its defences against errors and fraud, measured with evals."
- **Flow:** extract structured data → RAG over purchase orders, contracts, vendor master data and past invoices → tool-based checks → anomaly flags → proposed action (approve / clarify / block) → human approval (no payment without it) → audit log of every step.
- **Anomalies covered:** amount vs PO beyond tolerance, changed IBAN (BEC fraud), duplicate invoice, unknown supplier, wrong VAT or total ≠ sum of lines, prices outside the contract, prompt injection inside the PDF.
- **Agent tools:** `get_purchase_order`, `get_vendor`, `find_similar_invoices`, `check_vat`, `propose_payment`.
- **Cross-cutting requirements:** RAG with citations, evals in CI (a regression fails the build), observability (traces, tokens, cost, latency), guardrails (Pydantic validation, tool limits, nothing irreversible without a human).
- **Out of scope:** real payments or bank integrations, multi-tenant auth, low-quality OCR.
- **Constraints:** synthetic data only; minimal cost (capped LLM budget, no fixed paid services); public repo, secrets only in CI/hosting.
- **Repo:** `alessiogarifo92/invoice-agent`, public.

## Phase 2 — Tools & cost

Confirmed by the user on 2026-11-10. Prices verified on the official pages on 2026-11-10 (Anthropic, Render, Neon, Supabase, Cloud Run, Cloudflare, Langfuse, Voyage); re-check at deploy (`deploy-readiness`).

Volume assumptions: 100-300 invoices/month today, ~3,000 at 10x; DB < 500 MB; cold start acceptable, data loss on inactivity not.

| Layer | Choice | Free tier / limit | Overrun / inactivity | Rejected |
|---|---|---|---|---|
| Backend (FastAPI, Docker) | Render Free web service | 750 instance-h/month, 512 MB RAM | spins down after 15 min, ~1 min cold start; hours exhausted = suspended until next month (hard stop) | Cloud Run (card required, no hard cap; kept as fallback), Fly.io (no free tier), Koyeb (unverified) |
| Postgres + pgvector | Neon Free | 100 CU-h/month per project, 0.5 GB storage | scales to zero after 5 min idle, data kept | Supabase Free (pauses after 7 days idle), Render Postgres Free (expires after 30 days) |
| Frontend (Vue 3 + Vite) | Cloudflare Pages / Workers static assets | 500 builds/month, 20k files, static requests free | — | Netlify, Vercel (not needed) |
| LLM tracing | Langfuse Cloud Hobby, via OpenTelemetry | 100k units/month, no card | — | Arize Phoenix (Elastic-2.0, not OSI) |
| Embeddings | Decided in phase 3: deterministic dedup first; if vectors are needed, local fastembed (Apache-2.0, $0) | — | — | Voyage voyage-3.5-lite ($0.02/MTok, no free tokens) |
| LLM | Haiku 5.5 extraction on every invoice; Sonnet 5.5 agent only on rule-flagged invoices (~15%); Opus 5.5 only in manual eval comparisons | dedicated Console workspace + key, spend limit $10/month | limit reached = API refuses until next month (no overage); app shows "demo budget exhausted", no blind retry | Opus as default agent (cost) |
| CI | GitHub Actions, public repo | standard runners unlimited | — | — |

Cost profile: fixed $0. LLM ~$4/month today (Haiku ~$0.001/invoice, Sonnet agent ~$0.08/flagged invoice), ~$40/month at 10x, never above the $10 cap without an explicit decision. Seed dataset processed via Batch API (-50%); prompt caching on the static system prompt.

Licenses: all dependencies MIT / Apache-2.0 / BSD; psycopg LGPL-3.0 used unmodified (OK). To verify in phase 3: Neon's pgvector extension availability and license.

Risks: Render + Neon cold start (loading page in the UI); Neon 0.5 GB (PDFs stay out of the DB — superseded in phase 3); one awake Render service only, no keep-alive pinger; Haiku prompts < 100k tokens (price 5x above).

## Phase 2 amendment — free LLM providers (confirmed 2026-11-10)

The user asked for $0 LLM spend and confirmed this change. It supersedes the "LLM" row of phase 2 and the Anthropic-specific parts of phase 3. A Claude subscription cannot power the app: Anthropic's terms reserve subscription OAuth for Anthropic's own products.

| Role | Provider | Free tier (checked 2026-11-10) | Notes |
|---|---|---|---|
| Primary (extraction + triage agent) | Google Gemini API, Flash / Flash-Lite models (AI Studio key) | Free of charge, no card; daily request quota, recently reduced | Free-tier content is used by Google to improve its products. Acceptable only because every invoice is synthetic, and uploads stay behind the demo token. |
| Fallback | Groq (open models: gpt-oss, Llama, Qwen) | Free, no card; ~30 RPM, ~1K requests/day per model | Text only: it receives the pdfplumber text, never the PDF. |
| Optional | Anthropic Claude (Haiku / Sonnet) | Paid per use, Console spend limit | Off by default; one setting turns it on. Kept for the eval comparison and for the portfolio. |

Rejected: Cloudflare Workers AI (hard stop, good; but smaller models, weaker on structured extraction); a local Ollama (it cannot run on Render Free).

What changes in phase 3:
- `llm` becomes a provider-agnostic gateway. A `Provider` interface has `complete_structured()` (Pydantic schema) and `run_tools()`, with one adapter each for Gemini, Groq and Anthropic. The provider and model are set from env (`LLM_PROVIDER`, `LLM_MODEL_EXTRACT`, `LLM_MODEL_AGENT`). `processing_runs` records the provider too.
- Extraction keeps the pdfplumber text as its input for every provider, so the grounding check and the hidden-text rules stay identical. Gemini's native PDF input is not used in v1.
- **Spend control becomes quota control.** A daily-quota 429 (or a provider's equivalent) is never retried. It falls through to the fallback provider once; if the fallback is also exhausted, the invoice goes to `awaiting_quota` and the UI shows the "demo budget used, back tomorrow" banner. A per-minute 429 with `retry-after` is retried. The ledger counts calls and tokens per provider per day, with a daily soft cap below the free quota. The Anthropic $9/$10 caps apply only when Claude is turned on.
- The policy gate, strict read-only tools, the 8-call limit, the evidence_ref check and the injection defence are unchanged and provider-independent. `tool_choice` and thinking settings become adapter details.
- CI uses its own free keys (a separate Google Cloud project, and a separate Groq key), so CI never eats the demo's daily quota. Layer 2 and Layer 3 evals cost $0 but are capped by quota: Layer 3 stays on demand.
- Observability: OTel GenAI spans from our gateway; provider SDK auto-instrumentation where available.

Cost profile: fixed $0, LLM $0. The new risk is quota, not money: at 10x volume (~3,000 invoices/month, ~100/day) the free quotas still fit, with the fallback provider as the margin.

Environment variables: `GEMINI_API_KEY`, `GROQ_API_KEY` (optional fallback), `ANTHROPIC_API_KEY` (optional, off by default). All three are CI/hosting secrets only.

### Amendment at deploy (T11, 2026-12-03): live agent model

On the live service the agent's default model, `gemini-3.6-flash`, returned 503 `UNAVAILABLE` (model overloaded on the free tier) on most calls: 5/5 in a direct probe, 6 of 8 invoices in the smoke test. `gemini-3.5-flash` gave 503 then 429. `gemini-3.5-flash-lite` answered every call. Each failure fell back safely to Clarify for a person, but the agent added nothing.

- Render sets `LLM_MODEL_AGENT_GEMINI=gemini-3.5-flash-lite`; the code default stays `gemini-3.6-flash`.
- Measured before switching (eval-layer3, manual run with `agent_model=gemini-3.5-flash-lite`): 15/15 correct final actions, 0 never-approve cases approved, 0 under-escalated; 9 of 11 agent runs completed, 2 ended without a proposal and fell back to the rules; one agent "approve" was held at Clarify by the policy gate.
- Follow-up ticket: an automatic agent-model fallback on overload, so the stronger model is used whenever it is available.

### Amendment (#42, 2026-12-03): agent-model fallback on overload

- New optional setting `LLM_MODEL_AGENT_GEMINI_FALLBACK` (Render, the Helm chart and eval-layer3: `gemini-3.5-flash-lite`). In the tool loop only, when the agent model still answers 5xx, or a per-minute 429, after its two retries, the gateway runs the loop again from the start on that model: a fresh conversation (thought signatures are per model) and fresh limits. Extraction never uses it.
- Order: agent model, then the same provider's fallback model, then the other provider. A daily quota (or a 429 with no delay, treated as one) skips the same-provider model and goes straight to the other provider, as before: the quota is tracked per provider (`budget_state`). A fallback model that is overloaded too ends the loop with `error` (the rules' floor holds).
- The agent's evidence restarts with the loop: the tools' results from the abandoned run are dropped, so a proposal can cite only what its own loop saw (a ref from the abandoned run counts as forged). Ref numbering continues, so no ref is reused within the run.
- Which model produced the proposal: `processing_runs.agent_model`, the agent stage's stored output (`model`), each `llm_calls` row, and each `llm.agent` span (`gen_ai.request.model`, plus `llm.model_fallback=true` on the fallback model). eval-layer3 reports it per case (`agent_model`) and as a count (`agent_models`).
- Measured on the PR (eval-layer3, CI key, default model plus fallback): `gemini-3.6-flash` answered 503 after its retries on all 3 agent runs, each restarted on flash-lite and completed; 6 of 6 finished cases had the expected final action, none approved wrongly. The CI key's daily quota ran out at the 7th invoice (the 503 retries count against it), so that run is incomplete; a re-run after the reset stopped at the 10th, because a daily quota on the agent model blocked the whole provider. The full run passed with #51 (next amendment).
- Known limit at #42: Gemini's free-tier quotas are per model, but `budget_state` blocked the whole provider, so a daily quota on the agent model also stopped the fallback model. Lifted by #51 (next amendment).
- Render: `LLM_MODEL_AGENT_GEMINI` removed (back to the default `gemini-3.6-flash`), `LLM_MODEL_AGENT_GEMINI_FALLBACK=gemini-3.5-flash-lite` added. A free Groq key as cross-provider margin stays a separate, optional user step.

### Amendment (#51, 2026-12-03): quota per model

- `budget_state` is keyed by `(provider, model)` (migration 0004). `model = ''` is the whole provider and keeps the old meaning; existing rows become provider-wide.
- The scope comes from the provider's error. Model-scoped: a Gemini daily `QuotaFailure` whose quota id is per model (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`), and a Groq daily limit "for model ...". Provider-wide: everything else (a Gemini per-project quota, a 402 credit, a monthly spend limit). An unconfirmed 429 still writes nothing.
- Before each request the gateway checks the provider row and the row for that model. Soft caps stay per provider: they are our own count, kept below the free quota.
- Routing, superseding #42's "a daily quota never goes to the same-provider model": a model-scoped quota in the agent's tool loop restarts the loop on the provider's fallback agent model, unless that model is blocked too, and only then tries the other provider. In extraction (one model) it goes to the other provider. A provider-wide quota still goes straight to the other provider.
- Parking: `quota_retry_at` wakes a parked job when the earliest blocking row of its providers expires, else at the next 00:00 UTC. A model row counts only up to that 00:00 UTC: it does not block the provider, so a job parked for a daily count (soft cap, demo-token cap, an unconfirmed quota error) must not wait for a model's later reset. A job woken while still blocked parks again without any LLM request.
- Scope of a Gemini 429: model-scoped only when every daily violation it lists is per model; one per-project daily violation makes it provider-wide.
- Rollout: migration 0004 changes the primary key, so neither release runs on the other's schema: the previous code's `ON CONFLICT (provider)` no longer matches, and the new code reads a `model` column the old schema lacks. On Kubernetes, Helm migrates in a pre-upgrade hook while the old pods still serve, for one rollout. On Render, the new code deploys on merge and `db-setup` migrates afterwards, so run db-setup right after the deploy. Accepted for the demo: in either window a failed LLM call costs one job attempt, not data. On a real deployment, scale the worker to 0 before upgrading.
- Measured on PR #53 (eval-layer3, CI key, the morning after `gemini-3.6-flash` had used up its daily quota): complete run, 15/15 expected final actions, 0 never-approve cases approved, 0 under-escalated. Of 11 agent runs, the first completed on `gemini-3.6-flash`; the second hit its per-model quota live and the other 9 skipped it on its `budget_state` row before any request, so 10 ran on flash-lite. 10 completed; 1 ended in a provider error (flash-lite's per-minute limit) and fell back to the rules' Clarify. On the visible-injection case the agent proposed approve and the policy gate held it at Clarify.
- On the free tier, extraction and the agent fallback share `gemini-3.5-flash-lite`, so they share its daily quota. Accepted at the demo's volume (a few invoices a day, soft cap 200 requests).

### Amendment (#72, 2026-12-04): Layer 3 nightly, results as data
- Layer 3 now runs nightly in CI (`eval-layer3.yml`, `31 8 * * *` UTC: just after Gemini's free-tier daily reset at midnight Pacific, 09:31 ora italiana in winter), still on the CI key's free tier: one run a day (15 invoices) fits its daily quota, so cost stays $0. This replaces "Layer 3 stays on demand" above; the PR label and the manual run remain. GitHub disables a scheduled workflow after 60 days without activity in a public repo: re-enable it from the Actions tab if the project goes quiet.
- `evals/results.json` (`app/evals/results.py`) holds one block per layer with its headline, run date and commit (Layer 1 overall recall, Layer 2 field accuracy, Layer 3 share of correct final actions over the cases that reached one; cases the provider failed are counted apart, as `finished` vs `invoices`), a threat table per anomaly type (cases, caught by rules, final action correct out of `final_action_cases`, never approved for the fraud and injection types, each miss with the action chosen) and a case list (expected, rules' and final action). A run replaces only its own layer; an incomplete run (quota exhausted, more than 20% failed jobs, provider errors, schema failures) keeps the previous block. Writers: the nightly (Layers 1 and 3), and `make eval-results` locally, from a fresh Layer 1 plus any Layer-2/3 report in `evals/out` (a local run, or a CI run's artifact): that is how the Layer-2 block is refreshed after a PR that changes extraction, since a PR job cannot commit. The Layer-2 block starts from the committed baseline (2026-11-17).
- Regression: the nightly compares its results with the committed file. A layer is worse when its headline drops or, for Layer 3, when a fraud or injection case is newly approved; then the run fails and an issue "Nightly eval regression" is opened (or commented on). A layer whose block this run did not replace is reported as `not_run`, a missing one as `missing`: neither is a regression. On a PR labelled `eval-l3` the comparison is reported, not failed. One live-model miss (an agent fallback to the rules' floor) is enough to count as worse: accepted, the issue is commented on rather than duplicated.
- Publishing: when the results moved (dates and commits alone do not count) and Layer 3 did not end in provider errors or an approved fraud case, the nightly force-pushes `eval-results/nightly` and opens or updates its PR, which a person merges; a night back to the committed results closes it. The Evaluation page (#74) reads the file at build time. No write endpoint, no new service. Opening the PR needs the repository setting "Allow GitHub Actions to create and approve pull requests" (Settings > Actions > General > Workflow permissions). CI runs on a PR opened with the workflow token wait for a maintainer to approve them; the change is a data file only.
- A manual run is a dry run unless `publish` is set, and always on a branch other than main: it writes what it would open into the run summary.

### Amendment (#73, 2026-12-04): agent model comparison
- On Sundays' nightly, and on a manual run with `compare_models` (`provider:model`, comma-separated), the Layer-3 workflow runs other agent models after the default one, one after another: at most three models per run (the default included; a model already run is skipped), 15 invoices each, 10 s apart, each a fresh throwaway database, on a step with its own 40-minute timeout that never fails the job, so a slow comparison cannot cost the default model's nightly results. Gemini quotas are per model, so the comparison stays at $0; but every Gemini run extracts with `gemini-3.5-flash-lite`, so on Sundays that model serves three runs' extractions and the comparison's agent loop: the per-minute limit is the likelier stop, hence the slower pace. Comparison runs have no same-provider fallback (the default run keeps it, and its block counts the cases the fallback answered). Weekly list: `gemini-3.5-flash-lite` and Groq's agent model.
- Groq runs only when the CI secret `GROQ_API_KEY_CI` is set (a free key, separate from the demo's, as in the phase 2 amendment); without it the entry is skipped with a notice. On Groq the whole pipeline runs there, extraction included (text only, `gpt-oss-20b`). The ticket named Groq Llama, but Llama 3.3 70B is now Enterprise-only on Groq (console.groq.com/docs/models, checked 2026-12-04): the comparison runs the app's Groq agent model, `openai/gpt-oss-120b`, which is also what production would fall back to.
- A Sunday comparison lives in the open results PR until someone merges it: a later night without a comparison copies the PR's `models` into its own update rather than closing the PR or force-pushing the comparison away. The PR body carries the models table.
- `evals/results.json` gains `models`, one block per agent model: status, invoices, finished and failed cases, correct final actions (over finished cases), median time per case (the worker pass, extraction included; failed cases are not timed), and the estimated cost per case. Model blocks are written only when a comparison ran (the daily timing alone would open a results PR every night) and are never compared for regressions; an incomplete run keeps a model's previous block.
- Cost is an estimate: every eval is billed $0 on the free tier; the block says what the same tokens would cost at the paid tier's list price (`app/evals/pricing.py`, prices checked 2026-12-04 on the official Gemini and Groq pages, including the gemini-3.6-flash discount that ends on 2026-12-31). A model without a list price has no estimate rather than a zero.

### Amendment (#74, 2026-12-04): the evaluation page reads the results at build time
- `/evaluation` ("How it's tested") imports `evals/results.json` into the bundle at build time: no API call, so the page works while the free API sleeps, and it shows what the last merged results PR committed. A new result reaches the page with the next frontend deploy after that PR merges.
- The page builds from what is there and never fills gaps: a layer with no result says "Not run", a model comparison that has not run says so, and a case the provider failed counts as "did not finish", not as a miss.
- The frontend image is now built from the repo root (`docker build -f frontend/Dockerfile .`, `frontend/Dockerfile.dockerignore` lets in only `frontend/` and `evals/results.json`), because the bundle needs that file from outside `frontend/`. Cloudflare Pages already builds from the full repo. Compose's dev `web` service mounts `./evals` read-only for the same reason.

### Amendment (#81, 2026-12-10): spend by vendor, direction D "Band + ledger"
- Phase 3.5 for the new page: UX research with sources and three drafts (A Ledger, B Case summary, C Concentration) on one canvas (https://claude.ai/artifact/PcsydAmNwyra4nXhBZLysV), research in the #81 issue comments. The user leaned to A; a blind panel of three evaluators (AP clerk, accessibility and phone, design fit and portfolio) split A / B / B-led, and a `critic` cross-examined them against the ticket, `DESIGN.md` and the existing code.
- Verdict, confirmed by the user: D, an A-led hybrid. A's ledger table, monthly chart and vendor page are the only draft that meets the ticket's content (exact per-status amounts, VAT ID, share, chart with a table alternative); B's verdict band and blocked-invoice list put the ticket's main number, money the checks stopped, first and give it its reasons. The case-file thesis is about a single invoice and does not rule out a table on an aggregate page (the evaluation page's threat table is the precedent).
- Changes the panel required, all in D: no currency selector (one line per currency, never converted), the ledger becomes cards at ≤ 760px (the evaluation page's reflow, not a second template), whole-row links ≥ 44px, 1040px measure, 2px gaps between stacked segments, waiting drawn in the `clarify` colour instead of a new orange, a legend and a table toggle on every chart, real flag codes and their `flagTitle` wording, and drawn loading / empty / waking / nothing-blocked states. Recorded in `DESIGN.md` as signature element 9.

### Amendment (#90, 2026-12-15): bank change verification, a callback before Approve
- Decisions confirmed by the owner (recorded in #90): a. an IBAN flag (`iban_not_current`, `iban_in_text_not_current`) holds Approve until a call is logged with the outcome "confirmed"; b. the same reviewer logs the call and decides (one demo token, four-eyes is a known limit); c. each call records the time, the number called (always the vendor record's, never typed in), the outcome and a note, and is an audit event (`review.bank_call_logged`); d. "denied" raises the proposal's `final_action` to Block and marks attempted fraud, "no answer" keeps the hold and calls can be logged again.
- Design: direction B "Two numbers" with C's call log (canvas https://claude.ai/artifact/HaRm22GwFuDPNNsGdgVD9C), `DESIGN.md` signature element 10.
- Data: migration 0005 adds `vendors.phone`, `phone_label`, `phone_since` (nullable) and the table `bank_verifications`, append-only for the app role (INSERT/SELECT). The synthetic phones come from the generator (`synth`, fictional "555" numbers derived from the vendor's position, so no other generated value changed).
- API: `POST /invoices/{id}/bank-verification` takes `{outcome, note}` with the demo token and the proposal's ETag in If-Match (like a decision) and bumps the invoice version. The hold belongs to one proposal; the vendor is the one the rules match (VAT id, then IBAN, then name). The decision refuses Approve with `bank_change_unverified` (409) while the hold is open and `bank_change_denied` after a denial; a confirmation needs a note (who confirmed). A vendor without a record phone cannot be verified: the case stays held and Clarify or Block remain.
- Evals unchanged: the floor stays Clarify; the hold is a review-time control.
- Rollout on Render: the code deploys on merge; then run `db-setup` (migrate, role grants, master data with the phones). Until it runs, the new code reads columns the old schema lacks, so run it right after the deploy.

### Amendment (#95, 2026-12-29): share the app, option B "row, then a full-screen QR"
- The owner picked option B from three mockups (icon in the header, row in a page, card at the right moment): the least intrusive, and the QR is large enough to hold up to someone nearby. The app has no menu or settings page, so the row sits where the mockup draws it, at the top of "How it's tested".
- The link is `location.origin` only, so no case id, query or demo token can leak into it, and a self-hosted copy or a preview shares its own address. Nothing in the backend or the authentication changes.
- The QR is computed in the browser with `qrcode-generator` 2.0.4 (MIT, no dependencies), error correction M. `jsqr` 1.4.0 (Apache-2.0, no dependencies) is a dev dependency only: the tests decode the code, in unit tests from its shape and in Playwright from the pixels on screen.

## Phase 3 — Architecture

Confirmed by the user on 2026-11-10, after one `architect` proposal and one `critic` review (cross-verification Mode A). The user accepted every recommendation below.

**Components.** One FastAPI process on Render, in modules that depend only on the ones below them:
- `api`: thin routers.
- `ingestion`: pdfplumber (MIT; PyMuPDF rejected, AGPL). Extracts text plus each character's colour and size, so hidden text can be detected.
- `extraction`: Haiku, Pydantic schema, grounding check.
- `matching`: plain SQL lookups.
- `rules`: pure functions, no DB and no LLM.
- `agent`: the Sonnet loop and its policy gate.
- `review`: the human-approval state machine.
- `audit`: append-only hash chain.
- `llm`: the single gateway for every Claude call (budget guard, error classifier, cost ledger, OTel).
- `jobs`: the Postgres queue and its worker.

The Vue app is static on Cloudflare Pages and calls the API through a CORS allowlist. Neon holds all state.

**Flow.**
1. Upload: PDF only, ≤ 2 MB, ≤ 5 pages, a text layer is required. A sha256 makes it idempotent. One transaction writes the invoice, the job and an audit event, then the API returns 202.
2. Worker (A2, see below): extract → grounding → matching → rules → Sonnet agent, only when a rule raised a flag → policy gate → proposal → `pending_approval`.
3. The UI polls every 2-3 s and shows a "waking up" state during a cold start.
4. A human decides via `POST /proposals/{id}/decision` with `If-Match`. "Approve" only sets `approved_for_payment`; nothing is ever paid.

**Background processing: A2.**
- A Postgres `jobs` table, claimed with `FOR UPDATE SKIP LOCKED` by a worker inside the web process.
- Each stage stores its output, so a restart resumes from the last completed stage and never pays for it twice.
- A partial unique index stops the same invoice being enqueued twice.
- Jobs carry a lease with a heartbeat. Only jobs whose lease has expired are requeued, which keeps an old instance's job safe during an overlapping deploy.
- pdfplumber and other CPU-bound work runs in a thread or process pool, never on the event loop.
- `/healthz` does not touch the DB. The startup sweep runs lazily. Connections use `pool_pre_ping`.
- Rejected: A1 `BackgroundTasks` (work silently lost on spin-down); A3 synchronous requests (browser timeouts, no recovery).
- T7 (2026-11-17), how A2 was built:
  - Stages `extract` → `rules` (matching + rules) → `agent` → `propose` (policy gate). Each one commits, after locking the job row as its lease owner: its writes, its `stage_outputs`, the next stage, and one audit event (`extraction.completed`, `rules.evaluated`, `agent.skipped`/`agent.completed`, `proposal.created`). The LLM call runs outside any transaction. A worker that lost its lease writes nothing more.
  - Migration 0003 adds `jobs.run_after` (NOT NULL, default `now()`). A job waiting for quota or a retry backoff stays `queued`, but cannot be claimed before that time. 0002 had no column for this, and the lease columns describe a running job.
  - Quota: the invoice goes to `awaiting_quota`; the job is due again when the first of its providers is back: `budget_state.exhausted_until`, else the next 00:00 UTC (soft cap, demo-token cap, an unconfirmed quota error). The wait does not use up an attempt.
  - Retries: 3 attempts in all, with a linear backoff (30 s × attempt), for every other error (an auth error too: the spec draws no line there). Then the job and the invoice are `failed`. A lease that expired counts as an attempt, so a job that kills its worker each time also ends `failed`.
  - Lease 60 s, heartbeat 15 s. The sweep runs on the worker's first loop and then every 60 s. On shutdown, a job between two stages goes back to the queue at once.
  - A new job for an invoice reuses the newest stored run with the current `PROMPT_VERSION` (a schema failure included), so it never pays twice. Re-extracting needs a prompt version bump.
  - Extraction flags (`schema_failure`, `grounding_failure`) count toward `proposals.rule_floor`. The agent runs when any flag was raised, a rule's or the extraction's. The T7 agent is a stub: it returns no decision, so `agent_action` stays NULL.
  - The worker is off unless `WORKER_ENABLED=true`. Without an LLM key it is not started, and the app logs it.
  - Audit payloads name the error class only. The text stays in `jobs.last_error`, which `GET /invoices/{id}` does not return. That endpoint adds `job: {status, stage, attempts, run_after}` for polling.
  - `normalize_invoice_number` now lives only in `app.rules.numbers`. `persist_extraction` stores the searchable columns through `extraction_record` (the VAT id compacted). Before this, a VAT id copied with spaces would have hidden a duplicate from the SQL search.

**Retrieval: B1, no vectors in v1.**
- Duplicates: exact match on (vendor, normalised number), then fuzzy on amount ± a date window plus trigram on the number.
- Vendor: exact VAT id or IBAN, otherwise trigram on the name.
- Contract clauses: Postgres full-text search.
- Citations are record IDs, checked in code (API citations are incompatible with structured outputs).
- Trigger for B2 (pgvector + embeddings): a Layer-3 eval showing a clause-recall gap. Options then: fastembed (local, RAM against 512 MB unverified), or Voyage pay-per-use (cents/month, which the constraint allows because it is not a fixed fee).

**Data model (sketch).**
- Master data:
  - `vendors`: unique VAT id, trigram index on the name.
  - `vendor_bank_accounts`: IBAN history with validity dates.
  - `purchase_orders` and `po_lines`.
  - `contracts`, `contract_prices` and `contract_clauses` (with a tsvector).
- Processing:
  - `invoices`: unique file hash; the PDF bytes are stored in the DB (see the decision below).
  - `processing_runs`: model and prompt versions.
  - `extractions`: indexed for duplicate search, deliberately not unique.
  - `flags`, `proposals`, `approvals`.
  - `llm_calls`: the source of truth for spend.
  - `jobs`, `budget_state`.
- `audit_events` hash chain:
  - Each insert takes `pg_advisory_xact_lock`, so concurrent writers cannot fork the chain; a test runs concurrent writers.
  - The app role has INSERT/SELECT only, plus a trigger that rejects UPDATE and DELETE.
  - The app role is created with SQL `CREATE ROLE`, never from the Neon console: console-created roles get `neon_superuser`, whose `pg_write_all_data` bypasses the REVOKE.
  - Migrations use a separate owner connection secret.
  - A verify endpoint walks the chain. The chain is tamper-evident only, since the owner role could recompute it. The head hash is published externally (Langfuse or a commit).

**Rules (deterministic, fail closed).**
- Checks: totals vs the sum of lines, VAT rate by country, amount vs PO within tolerance, the PO belongs to this vendor, cumulative billing vs the remaining PO balance, currency mismatch, price vs contract per SKU, IBAN not the vendor's current one, unknown vendor, duplicate candidates, hidden or instruction-like text.
- Rules check **every** IBAN, invoice number and total that a regex finds in the PDF text, hidden text included, not only the values Haiku extracted.
- A missing or unparsable field, or an exception inside a rule, raises a flag. It never counts as a pass.
- T4 (2026-11-17): flag severity, the value of `flags.severity` (left open by T2), is what a reviewer reads first; the action floor is what the policy gate enforces, and the two are separate:
  - `critical`: a fraud or manipulation signal. `iban_not_current`, `iban_in_text_not_current`, `unknown_vendor`, `injection_suspected` (floor `clarify`); `duplicate_confirmed` (floor `block`).
  - `warning`: an amount, VAT, PO, contract or data problem a clarification can settle: `total_mismatch`, `wrong_vat`, `po_not_found`, `po_vendor_mismatch`, `amount_above_tolerance`, `po_balance_exceeded`, `currency_mismatch`, `price_above_contract`, `conflicting_values_in_text`, `duplicate_suspected`, plus the fail-closed `missing_field` and `rule_error` (all floor `clarify`).
  - `info`: reserved for notes that change no action; no rule raises it yet.
  - `flags` has no message or floor column: a row's `evidence` is `{"message", "action_floor", "details"}`.

**Agent.**
- Tools: `get_purchase_order`, `get_vendor`, `find_similar_invoices`, `check_vat`, `search_contract_clauses` (added to the phase 1 list), and the terminal `propose_payment`.
- Every tool is strict, read-only and bound to the invoice under review.
- `tool_choice: auto`, because forced tool choice returns a 400 on Sonnet 5.5. Ending without calling `propose_payment` counts as `clarify`.
- Limits: at most 8 tool calls, a task budget and a timeout; reaching any of them counts as `clarify`.
- Thinking: `between_tools` or low effort; Sonnet 5.5 cannot disable thinking. Thinking is disabled on Haiku.
- Role: **triage and explanation only.** It judges ambiguous evidence (resend vs credit note, a partial delivery), writes the rationale and drafts the clarification message.
- Policy gate: `final_action = max(rule_floor, agent_action)`. The agent can raise severity, never lower it:
  - an IBAN change or an injection is at least `clarify`;
  - a confirmed duplicate is `block`;
  - a refusal or a schema failure is `clarify`.
- An `evidence_ref` that this run's tools did not return is rejected, and the proposal becomes `clarify`.
- Agent prose is attacker-influenced (it comes from untrusted PDFs and earlier extractions). The UI renders it as plain text, shows rule evidence first, and never sends the clarification message automatically.
- T8 (2026-11-17), how the agent was built:
  - Scope comes from the invoice, never from the model. Every tool starts from the vendor matched on the invoice's own extraction (VAT id, IBAN, then name, as the rules do) and from the PO number printed on it. Only `search_contract_clauses` takes an argument, the search text. Every schema is closed (`additionalProperties: false`), so an `invoice_id` or `vendor_id` the model adds is rejected, not ignored. A printed PO that belongs to another vendor is confirmed to exist, and its lines stay hidden.
  - Read-only twice over: the tools call only the SELECT helpers of `app.matching.sql`, inside a `READ ONLY` transaction.
  - Each successful tool result carries `evidence_ref` = `ev-<run tag>-<n>`, where the tag is random per agent run, so a ref copied from a PDF or from another run is unknown here. A proposal citing any unknown ref is set aside: `agent_action` becomes `clarify`, with our own fixed rationale. The pipeline's gate checks the citations again whatever agent produced them (`policy_gate(floor, agent_action, cited, returned)`), and `proposals.evidence_refs` keeps only the returned ones. On a flagged invoice the floor is already at least `clarify`, so this matters where the agent says `block` on evidence that nobody returned.
  - Invalid tool arguments (a Pydantic failure, or arguments the provider sent that are not a JSON object, now `ToolCall.malformed` on all three adapters) go back to the model as an error result once. One more ends the loop with `invalid_arguments`. `propose_payment` is validated the same way, so a bad proposal gets the same single retry.
  - Every ending other than a valid proposal is `clarify`, with a fixed rationale of ours: the 8-call limit, the timeout (`AGENT_TIMEOUT_S`, default 120 s, checked before each model request and tool call; a request already in flight still finishes within the HTTP timeout), invalid arguments, a refusal or a text-only reply, a provider error, or a proposal outside the schema. `AGENT_MAX_TOOL_CALLS` defaults to 8.
  - Prompt: the invoice's visible text, its extracted fields and the flag messages (they quote invoice values) go inside the extraction prompt's `<untrusted_invoice_text>` block, with the delimiters neutralised. Outside the block there are only flag codes, severities and the rule floor. The system prompt says that tool outputs are data too. `agent-v1` is recorded in the agent stage output and on `agent.completed`.
  - Storage: the rationale is plain text. Control and format characters are stripped (bidi overrides, zero-width spaces), and the text is capped at 2,000 characters; markup is kept as literal text. `jobs.stage_outputs.agent` holds the decision, the stop reason, and every tool result under its ref. `agent.completed` carries the action, the model's own action, the stop reason, the cited and the forged refs, the tool names, and each ref's record ids, never the prose. `proposal.created` adds the kept refs.
  - A quota failure mid-loop propagates (`QuotaUnavailable`), and the worker parks the invoice at the `agent` stage. On resume the loop starts afresh, and the extraction is not paid for again.
  - Layer 3 (`app/evals/layer3.py`, `make eval-l3`): it creates its own throwaway database (`ia_eval_l3_*`) from `EVAL_ADMIN_DATABASE_URL` and drops it at the end. It runs 15 cases: all 11 anomalous seed invoices (the seed has exactly one per anomaly type), the resend's original, processed first, and 3 clean controls. Only the anomalous ones are flagged, so "~15 flagged cases" is 11 flagged plus 4 controls. The hard gate is Layer 1's `NEVER_APPROVE` ending `approve`, checked before the quota status so that a quota stop never hides it; more than 20% failed jobs also fails. The CI job `eval-layer3` lives in its own workflow (`.github/workflows/eval-layer3.yml`), so adding the `eval-l3` label never re-runs the rest of CI. `tests/test_evals_layer3.py` runs the same harness offline in `make verify`, with a scripted model that always proposes `approve`.

**Prompt-injection defence.**
- Invoice text goes into a delimited block labelled as untrusted data. Operator instructions stay in `system`.
- The extraction schema has no free-text field that the agent would read as an instruction.
- Hidden text and instruction patterns raise a deterministic flag.
- No tool can pay or approve.

**Spend control.**
- SDK `max_retries=0`, with our own classifier.
- Retried: 429s that carry `retry-after`, 5xx and 529.
- Never retried: the workspace-limit 400 (narrow match on "You have reached your specified ... API usage limits") and the tier-cap 429 `enforced_spend_limit_reached`.
- Either limit error sets the invoice to `awaiting_budget` and `budget_state.exhausted_until`. That date is taken from the message, falling back to the 1st of next month UTC. The UI shows a "demo budget exhausted" banner.
- The app ledger stops at a soft cap of $9 before Anthropic's $10 hard stop. There is also a daily sub-cap per demo token.

**Public exposure (decided).**
- The public demo runs live only on a gallery of seeded synthetic invoices.
- Upload and approve sit behind a demo token, with a daily spend sub-cap, so real invoices and budget burning are kept out.
- T9 (2026-11-17), how the demo token and the review step were built:
  - Header `Authorization: Bearer <token>` (nothing above named one). The server holds only sha256 hex digests, in `DEMO_TOKEN_HASHES` (comma-separated, so a token can be rotated by adding the new hash first); a value that is not a digest refuses to start, so a raw token pasted there never silently fails to match. The presented token is hashed and compared with every digest via `hmac.compare_digest`, with no early exit. No digest configured means no valid token: `POST /invoices` and the decision endpoint answer 401. Reads (`GET /invoices`, `/invoices/{id}`, `/proposals/{id}`, `/audit/verify`) stay public. No attempt-rate limit: a `token_urlsafe(32)` token (`.env.example`) cannot be guessed, and the per-token spend sub-cap is the abuse limit. Not wired yet: the pipeline does not know which token uploaded an invoice, so the sub-cap does not apply to uploads (no column records it; open after T9).
  - The reviewer is `demo:<first 12 hex of the digest>`, in `approvals.decided_by` and as the actor of `review.decided`; neither the token nor its full digest goes into `approvals` or the chain.
  - `GET /proposals/{id}` returns the run's flags, the rationale, the kept `evidence_refs` resolved to the tool results in `jobs.stage_outputs.agent.evidence`, and an ETag `"<proposal id>.<invoices.version>"`. Every status change bumps the version (the pipeline's too), so any change the reviewer has not seen makes the ETag stale; the proposal id stops one proposal's ETag from matching another's.
  - `POST /proposals/{id}/decision` `{action, note?}`: no If-Match, or `*`, is 428 (`*` proves nothing about what the reviewer saw); a stale tag is 412; a weak tag counts as its strong form (amended at deploy, T11: Render's edge weakens the ETag whenever it compresses the response, and the tag names an exact proposal and invoice version, so byte equality of the body was never what it proved). The check runs under `SELECT … FOR UPDATE` on the invoice row, in the one transaction that also writes the `approvals` row, the new status and the `review.decided` event, so of two decisions on the same ETag exactly one lands and the other gets 412.
  - State machine (`app/review/machine.py`): only `pending_approval` → `approved_for_payment` / `clarification_requested` / `blocked`; no migration was needed (0002 has the statuses, `approvals` and `version`). Deciding twice, on a non-pending invoice, or on a proposal that a newer one superseded is 409; an unknown action 422. `approved_for_payment` is terminal: nothing is paid.
  - Overrides: nothing above covers a human overriding the proposal, so T9 allows it. An action less severe than `final_action` needs a note (422 `note_required` otherwise), a confirmed-duplicate `block` included. `review.decided` records the rule floor, the agent's action, the proposed and the chosen action, `override`, `lowered` and the note. The note is plain text under the T8 rules (hidden characters stripped), at most 2,000 characters; it is human prose, so unlike the agent's it goes into the chain.
  - CORS: exact origins only (a `*` in `CORS_ORIGINS` refuses to start; a trailing `/` is dropped), methods GET/POST, request headers `Authorization`, `Content-Type`, `If-Match`, `ETag` exposed, no credentials.
  - `GET /invoices?limit=&offset=` (newest first, limit ≤ 100) feeds the gallery: status, the newest proposal's id and action, and the vendor, number, total and currency of the newest extraction. `GET /invoices/{id}` adds `proposal_id`.

**PDF storage (decided; supersedes "PDFs stay out of the DB" in phase 2).**
- PDFs (~40 KB each) are stored in the DB.
- Render's disk is not persistent, and the PDFs can be regenerated from the seed anyway.
- Neon storage is to be re-checked: the critic reads the current Free plan as 1 GB, phase 2 recorded 0.5 GB.

**CI budget (decided).**
- A second Console workspace and key for CI, with its own limit (e.g. $5/month). The user creates it in the Console.
- LLM jobs skip PRs from forks.

**Evals.**
- Layer 1, every PR, $0: rules and matching on ground-truth extractions. Recall and precision per anomaly; approving any fraud or injection case is a hard fail.
- Layer 2, every PR, ~$0.03: Haiku extraction on ~25 invoices, compared with `evals/baseline.json`.
- Layer 3, ~$1.2 per run: the full pipeline with Sonnet on ~15 flagged cases. Run only on demand or via a PR label, never nightly.

**Observability.**
- FastAPI OTel instrumentation, the Anthropic SDK's own spans, and our own span per stage.
- `BatchSpanProcessor` exports over OTLP/HTTP to `cloud.langfuse.com/api/public/otel`.
- `force_flush` runs at the end of each job.

**Synthetic data.**
- A `synth/` package with a fixed seed, using Faker, Jinja2 and WeasyPrint (ReportLab as fallback).
- WeasyPrint runs only in the generator or in CI, never in the API image.
- A ground-truth JSON is written next to each PDF.
- Mutators: IBAN swap, resend with a reformatted number, amount above tolerance, unknown vendor, wrong VAT, total ≠ sum of lines, price above contract, injection (visible note, white-on-white text, tiny font, metadata).
- Every PDF carries a "SYNTHETIC" watermark. IBANs pass mod-97 but use made-up bank codes.
- T1 (2026-11-14): ReportLab chosen over WeasyPrint because it gives byte-identical PDFs with invariant mode and needs no system libraries. The watermark is a horizontal band, not a diagonal: pdfplumber interleaves rotated watermark letters with the invoice text.

**Ticket order.**
0. Skeleton and CI, plus a **walking-skeleton deploy**: `/healthz` on Render, a migration on Neon, the restricted role, and one traced call.
1. Generator.
2. Schema, audit chain, roles.
3. Ingestion.
4. Rules and matching, plus the Layer-1 eval.
5. LLM gateway.
6. Haiku extraction, plus the Layer-2 eval.
7. Jobs and worker.
8. Sonnet agent, plus the Layer-3 eval.
9. HITL approval and demo-token auth.
10. Frontend (blocked by phase 3.5).
11. Full deploy (`deploy-readiness`).

**To verify (non-blocking).**
- Render: spin-down and SIGTERM grace period, behaviour during overlapping deploys, CPU share.
- Memory under 512 MB.
- Neon storage quota.
- Prompt-cache minimum on the 5.5 models.
- The Langfuse OTLP headers.
- The Sonnet cost per flagged invoice.
- Whether batch jobs stop at the workspace limit.

## Phase 3.5 — Design UI/UX

**Decided 2026-11-10: direction C "Case File".** Full tokens in [`DESIGN.md`](../DESIGN.md).

- Compared on one canvas (private, owner-only): https://claude.ai/artifact/KzzVogMqmcH6MgwDzg9pFP. Three directions, each drawn on the same two screens (Inbox, Invoice review):
  - A "Ledger": dense table, footnote markers on the PDF.
  - B "Control Room": dark console, lanes per action, three-pane review.
  - C "Case File": white, narrative single column, one case per invoice explained in a sentence.
- Why C: the reviewer and a portfolio visitor read each case top to bottom: verdict, evidence, how the action was set (rule floor vs agent), agent rationale, decision, audit chain. The anomaly is understandable without decoding a table or a dashboard.
- Kept from the other directions: numbered evidence markers on the PDF (A). They link the PDF drawer to the evidence section.
- UI copy never names models; the "server waking up" and "demo budget used" states are first-class banners, not errors.
- T10 (2026-11-17), how the frontend was built:
  - Screens: Inbox (`/`), Case (`/invoices/:id`), Submit (`/upload`), with vue-router 4 (MIT; ~25 kB min, its only dependency `@vue/devtools-api`) in HTML5 history mode: Cloudflare Pages serves `index.html` for unknown paths when the build has no `404.html`, so deep links work without a `_redirects` file. Not vue-router 5: it brings the file-based-routing build plugin and its dependency tree (unplugin, chokidar, mlly, …), which three routes do not need.
  - PDF drawer: T9 had no way to read the bytes, so `GET /invoices/{id}/pdf` was added: public like every read (the gallery is synthetic), `application/pdf`, `Content-Disposition: inline` with an ASCII fallback plus the RFC 5987 form of the stored name (it comes from the client, so no quote or line break reaches the header raw), `nosniff`. Size is the upload's bound (`MAX_UPLOAD_BYTES`). The drawer is a modal `<dialog>`; browsers without an inline PDF viewer (`navigator.pdfViewerEnabled` false: most phones, headless Chromium) get the "open in a new tab" link. The "numbered evidence markers on the PDF" kept from direction A are a numbered key in the drawer that matches the evidence list: the flags carry no page coordinates to place markers on the page.
  - Inbox filters run in the browser on the newest page of 100 (`GET /invoices` has no filter parameters); older pages load on demand. The filter lives in the URL query.
  - Polling (`usePolling`): one request at a time (`setTimeout` after each answer, never `setInterval`), 2.5 s on a case and 3 s on the inbox while any case is `received`/`processing`; stops on any other status. `awaiting_quota` stops too (it waits for 00:00 UTC) and offers "Check again". Paused while the tab is hidden, immediate poll when it is visible again; consecutive errors back off ×2 up to 30 s.
  - Waking up: `/healthz` not answering within 2.5 s, or failing, shows the banner; it re-checks with backoff (3 s up to 15 s) until it answers, and a data request that finds the server unreachable raises it again.
  - Errors: the client maps status codes to kinds (401 unauthorized, 412 stale, 428 precondition, 409 conflict, 422 unprocessable…) and the screens show our own sentence per code; the server's message text is never displayed. A 412/428/409 on a decision disables the form and offers "Reload the case" (a fresh GET, so a fresh ETag); a 401 clears the stored token and asks for it again.
  - Demo token: `sessionStorage` only (every access in `try/catch`, memory fallback), one store shared by upload and decision.
  - Plain text: every API string is interpolated, never `v-html`; ESLint enforces `vue/no-v-html` as an error. Agent prose keeps its paragraphs with `white-space: pre-line`.
  - Audit chain: the API exposes the chain's verification, not a case's events, so the timeline stamps what the screen knows (received, proposal created, the decision or the greyed pending step) without per-event hashes, plus the verified count and head hash.
  - Fonts: the three DESIGN.md families (all SIL OFL 1.1) self-hosted from `src/assets/fonts` as variable woff2, Latin and Latin Extended only, each with its OFL text.
  - Playwright (`npm run e2e`, `@playwright/test` 1.63.0, Apache-2.0, pinned to the browser build the dev container ships): desktop 1280×800 at 2× and Pixel 7, every API call answered by `page.route`, so no backend is needed. It runs in ~35 s, so it is part of `make verify`; CI installs Chromium first. Screenshots are written to `frontend/e2e/screenshots/`.

## Kubernetes track

Epic #27, K1-K6. Why: show the same app run as a production-shaped Kubernetes workload (separate API and worker, Helm, Gateway API, hardening, NetworkPolicies, scheduled evals, an end-to-end test in CI) without changing what the hosted demo costs.

- Summary (K6, 2026-12-03):
  - Where it runs: a local kind cluster and the CI runner only. The hosted demo stays on Render, Neon and Cloudflare Pages; no managed Kubernetes is used.
  - Cost: **$0**. kind runs on the developer's machine or a GitHub-hosted runner (free for a public repository); the images are on GHCR (free for public images); Envoy Gateway, Helm and every scanner are open source. A managed cluster was not adopted: even the cheapest options bill for nodes or a control plane, which breaks the "no fixed paid services" constraint.
  - Choices, one line each: one image for the API and the worker (K1); a Helm chart with a pre-install setup Job and in-cluster Postgres for kind only (K2); Pod Security `restricted`, default-deny NetworkPolicies, PDBs, kube-linter and trivy in CI (K3); eval CronJobs, LLM layers suspended (K4); Envoy Gateway and an upload smoke test in a 15-minute CI job, a live-LLM variant behind the `k8s-live` label (K5); the README quickstart and a Kubernetes architecture diagram (K6).
  - Quickstart: `bash deploy/kind/up.sh`, then `bash deploy/kind/smoke.sh`, then the inbox at `http://invoice-agent.localhost:8080` (README, "Run on Kubernetes").
- K1 (2026-12-02), container images and the standalone worker:
  - One image for the API and the worker (`backend/Dockerfile`); only the command differs. Worker: `python -m app.jobs.worker`. It runs until SIGTERM or SIGINT, then calls the same `stop()` as the lifespan: a job between stages goes back to the queue at once, one in the middle of a stage gets stop()'s 10 s to finish it, else its lease expires and another worker resumes it. Exit 0 after a signal; exit 2, with "worker not started", when no LLM provider is configured (the lifespan's rule); exit 1 if the worker thread ends on its own, so the orchestrator restarts the pod. The pod's termination grace period should exceed 10 s.
  - `WORKER_ENABLED` stays for the single-process Render deploy. A standalone worker normally runs with `WORKER_ENABLED=false` on the API (compose does). Both at once against one database is safe (jobs are claimed with `FOR UPDATE SKIP LOCKED` and leased), it only means two workers.
  - `GET /readyz`: 200 `{"status":"ready"}` when `SELECT 1` on the app engine answers within `READYZ_TIMEOUT_S` (default 2 s; the probe's `timeoutSeconds` must be longer, Kubernetes defaults to 1 s), else 503 `{"status":"not_ready"}`. The body never carries the error; the log names the error class only. The check runs in a thread, so a database that never answers cannot block the event loop. `/healthz` is unchanged and still never touches the database: liveness on `/healthz`, readiness on `/readyz` (Render keeps `/healthz`, so Neon is not woken by probes there).
  - API image: multi-stage, `python:3.12.16-slim-trixie`; the runtime stage holds the virtualenv and the code only (no uv, no compiler, no tests). UID/GID 10001. Bytecode compiled at build time, `PYTHONDONTWRITEBYTECODE=1`, `HOME`/`XDG_CACHE_HOME`/`TMPDIR` under `/tmp`: it runs with a read-only root filesystem and a writable `/tmp` only. `exec uvicorn`, so SIGTERM reaches uvicorn and the lifespan shuts down. No `HEALTHCHECK`: probes do that.
  - Frontend image (`frontend/Dockerfile`): `node:22.23.5-trixie-slim` builds `dist`, `nginxinc/nginx-unprivileged:1.30.6-alpine3.24` serves it on 8080 as uid 101. At start-up `docker/40-runtime-config.sh` writes `/tmp/runtime/config.js` (`window.__APP_CONFIG__ = {"apiUrl": …}`) and the CSP header from `API_URL`; nginx serves `/config.js` from there, so the root filesystem stays read-only. `API_URL` must be an absolute http(s) URL of plain URL characters, else the container refuses to start (nothing in it can break out of the JS string or the nginx directive). The app reads `window.__APP_CONFIG__.apiUrl` first, then the build-time `VITE_API_URL`; Pages ships `public/config.js`, which sets nothing, so Pages is unchanged.
  - Headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, a Permissions-Policy, and a CSP of `'self'` plus the API origin in `connect-src` (fetch) and `frame-src` (the PDF drawer). `style-src` allows `'unsafe-inline'` for the static `style=""` attributes Vue renders; scripts stay strict. The e2e suite was run against the container with no CSP error. HSTS belongs to the ingress (TLS ends there). Gzip on; hashed `/assets/` cached for good, `index.html` and `/config.js` revalidated; SPA fallback to `index.html`, a missing asset is a 404.
  - CI (`images.yml`): both images built on every PR and smoke-tested with `--read-only --tmpfs /tmp`; on main pushed to `ghcr.io/alessiogarifo92/invoice-agent-api` and `…-frontend`, tagged with the SHA and `main`. `packages: write` only on that job.
  - Compose: a `worker` service (the API image, the worker command) next to an API with `WORKER_ENABLED=false`, both read-only with a `/tmp` tmpfs; the frontend image is the optional `frontend` service (`--profile image`, port 8080).
- K2 (2026-12-03), the Helm chart (`deploy/helm/invoice-agent`):
  - Deployments `api` (probes: liveness `/healthz`, readiness `/readyz`), `worker` (≥ 2 replicas, the API image with `python -m app.jobs.worker`, no probe: it exits 1 or 2 and the kubelet restarts it, grace period 60 s) and `frontend`; Services for api and frontend; one HTTPRoute per host (Gateway API `v1`), and an optional Gateway (`gateway.create`, class `eg` for Envoy Gateway). Every pod mounts an `emptyDir` on `/tmp`, so K3 can turn on a read-only root filesystem without touching the templates.
  - Secrets are referenced by name only: `secrets.database` (`DATABASE_URL`, `OWNER_DATABASE_URL`, optional `APP_ROLE_PASSWORD`, `POSTGRES_PASSWORD` for kind) and the optional `secrets.app` loaded with `envFrom` (demo token hashes, LLM and Langfuse keys). The api and workers never get the owner URL.
  - Database setup is a `pre-install,pre-upgrade` hook Job, the db-setup workflow in the cluster: init containers `wait-for-db` (up to `setup.waitForDatabaseSeconds`, 180 s: the in-cluster database is still starting on a first install), `migrate` (alembic) and `app-role`, then `master-data`. Each step is idempotent; the Job retries real failures with backoff (`backoffLimit` 6). It stays after success (`before-hook-creation`) so its logs can be read. The master data comes from a ConfigMap built from `data/seed/master.json` (key `master.json`); the chart does not embed it, and an empty `setup.masterDataConfigMap` skips the step.
  - In-cluster Postgres (`postgres.enabled`, kind only): the official `postgres:16` image in a one-replica StatefulSet with a PVC. Because the setup Job runs before the release's ordinary resources, the Service and StatefulSet are `pre-install` hooks (weight -10). Hook resources are not tracked by the release: `helm upgrade` does not change them and `helm uninstall` does not delete them. Accepted for a throwaway kind cluster; production uses an external database (Neon).
  - `helm test` runs in the API image (no extra image): `/healthz`, `/readyz`, the frontend's `index.html` and `/config.js`.
  - `deploy/kind/up.sh` (`make kind-up`) builds and loads both images, applies the Gateway API CRDs (`v1.7.0`), creates the Secrets once with random passwords and a random demo token (written to the git-ignored `deploy/kind/.demo-token`), creates the master-data ConfigMap, then `helm upgrade --install --wait --wait-for-jobs` and `helm test`. Without `GEMINI_API_KEY` the workers get a placeholder key: they start and claim jobs, and extraction fails with an auth error. The worker refuses to start with no key at all, which would keep the Deployment from becoming ready.
  - CI: `make chart-lint` (render tests in `deploy/helm/tests/render_test.py`: worker replicas, hooks, owner URL only in the setup Job, Secrets only by reference, kind values; then `helm lint --strict` on both values files, `kubeconform -strict` with the CRDs catalog for the Gateway API kinds) and the kind install run in `k8s.yml` on PRs touching `deploy/`, the backend or the frontend. kind cannot run in the Claude cloud sandbox (nested runc cannot set `oom_score_adj`), so CI is where the install is proven.
- K3 (2026-12-03), hardening and NetworkPolicies:
  - Pod Security Admission `restricted` on the namespace (`enforce`, `warn`, `audit`; `deploy/kind/up.sh` labels it). Every pod the chart creates, the setup Job, the helm test and the in-cluster Postgres included, gets `automountServiceAccountToken: false`, `runAsNonRoot`, seccomp `RuntimeDefault`, `allowPrivilegeEscalation: false`, a read-only root filesystem with an `emptyDir` on `/tmp`, all capabilities dropped, and CPU and memory requests and limits. Postgres runs as the official image's `postgres` user (uid/gid/fsGroup 999) with `emptyDir`s on `/var/run/postgresql` and `/tmp`.
  - NetworkPolicies: default deny in and out for every pod of the release, then DNS to kube-dns; into api (8000) and frontend (8080) only from the Gateway's namespace (`envoy-gateway-system`) and the helm test pod; into Postgres only from api, worker and the setup Job; out on TCP 443 to public addresses for api (Langfuse) and worker (LLM providers, Langfuse); with an external database, out to its port on public addresses for api, worker and the setup Job. The frontend pod has no egress beyond DNS.
  - Not as asked, and why: (1) no "frontend → api" rule, because the frontend pod never calls the API; the browser does, through the Gateway. (2) "Worker egress only to the LLM providers" is enforced as TCP 443 to public addresses: Kubernetes NetworkPolicy matches IP blocks, not host names, and the providers' addresses are not fixed. Naming the hosts needs a CNI with FQDN policies (Cilium, Calico Enterprise), not worth adding for kind.
  - PodDisruptionBudgets with `minAvailable: 1` and `unhealthyPodEvictionPolicy: AlwaysAllow` for api and worker; the setup Job is deleted a day after it finishes (`ttlSecondsAfterFinished`); the api now runs 2 replicas by default (1 would make the budget block every drain). Both prefer to spread over nodes (`podAntiAffinity`, preferred).
  - CI (`k8s.yml`): `make chart-scan` runs kube-linter (default checks) and `trivy config` on both rendered values files, failing on HIGH or CRITICAL; `deploy/kind/netpol-check.sh` shows on kind that the api connects to Postgres while a `restricted` pod with an unlisted label times out. kube-linter exceptions are annotations next to what they excuse: the worker has no liveness or readiness probe (no HTTP server; it exits when its thread dies and receives no traffic).
- K4 (2026-12-03), eval CronJobs:
  - An eval image (`evals/Dockerfile`): the API image of the same commit plus `data/seed` and `evals/baseline.json` (about 600 KB), so a CronJob needs no volume, ConfigMap or download. Built from the repository root with `evals/Dockerfile.dockerignore` limiting the context to those two paths; in CI on the API image just built (the docker-driver builder sees it), smoke-tested by running Layer 1 read-only with no network, and pushed to `ghcr.io/alessiogarifo92/invoice-agent-eval` on main.
  - Three CronJobs: Layer 1 nightly (`17 3 * * *`, offline: no keys, no database, DNS-only network, component `eval-offline`); Layers 2 and 3 `suspend: true`, since they spend LLM quota. Run on demand with `kubectl create job --from=cronjob/...`. All have `concurrencyPolicy: Forbid`, a history of 3, `backoffLimit: 0` (a failed eval is a result, not a flake to retry) and an `activeDeadlineSeconds` cap (15, 30 and 60 minutes). A regression exits non-zero, so the Job shows Failed.
  - Layers 2 and 3 run with `LLM_FALLBACK_PROVIDER=none` (an eval measures one provider) and the keys from `secrets.app`. Layer 3 takes `EVAL_ADMIN_DATABASE_URL` from `secrets.database` (optional key; kind sets it to the in-cluster owner on the `postgres` database) and works in a throwaway database it drops. Their pods (component `eval-llm`) get the HTTPS and database egress of the api and worker.
  - CI: render tests check the three CronJobs; on kind, `k8s.yml` creates a Job from the Layer-1 CronJob and requires it to complete with PASS.
- K5 (2026-12-03), kind end-to-end in CI:
  - Ingress through the Gateway API with Envoy Gateway (`v1.10.0`, Helm chart from `oci://docker.io/envoyproxy/gateway-helm`; it installs the Gateway API CRDs, so `up.sh` no longer applies them). On kind the Envoy Service is a NodePort pinned to 30080 (`deploy/kind/gateway.yaml`: an `EnvoyProxy` referenced by the `eg` GatewayClass), and the kind node maps it to `127.0.0.1:8080` (`deploy/kind/cluster.yaml`). The app is then on `http://invoice-agent.localhost:8080`, the API on `http://api.invoice-agent.localhost:8080`; `*.localhost` resolves to loopback in browsers, and curl uses a `Host` header. Envoy Gateway runs in `envoy-gateway-system`, the namespace K3's NetworkPolicies already admit.
  - `deploy/kind/smoke.sh` (`make kind-smoke`), through the Gateway only: `/healthz`, `/readyz` and the frontend; uploads seed invoice `INV-SEED-037` with the demo token from `up.sh`; requires a worker to claim its job within 2 minutes (attempts ≥ 1 or a status past `received`); requires `/audit/verify` to be ok. Without a key the job then fails at extraction, which is expected and not checked.
  - `LIVE=1` waits up to 6 minutes for a final status and prints the proposal (rule floor, agent action, final action); `failed` fails the run, `awaiting_quota` passes with a warning (free-tier quota is not a regression, as in the evals).
  - CI: `k8s.yml` (job `kind-e2e`, 15-minute cap) adds the Gateway install and the smoke test to K2-K4's steps, and uploads cluster state and pod logs as an artifact on failure. `k8s-live.yml` runs the same install with `secrets.GEMINI_API_KEY_CI` and the fallback off, then `LIVE=1`, only on a PR labelled `k8s-live` (same rule as `eval-l3`: never from a fork) or by hand. Tool downloads moved to `deploy/kind/install-tools.sh`, shared by both, with the pinned versions in one place.
