# Plan: pre-launch guardrails (items 1–5)

Status: **proposed**, decisions marked ⚑ need the owner's sign-off before building.
Written 2026-12-19 against `main` @ `0c71939`. Payments are on hold; this plan only
makes Creatifact safe to open to strangers.

Ground rules (from AGENTS.md and the 2026-12-16 decisions):

- Limits and prices are **config values**, never constants in code.
- Guardrails live **outside** the LLM client, so switching provider (Gemini → anything)
  touches only `src/app/modules/llm/`.
- One PR per item, in the order below. Each PR passes `npm run build`, `npm test`,
  `git diff --check`.
- Any migration or API-contract change is shown to the owner before it is generated.

| # | Item | Size | Touches | Needs owner |
| --- | --- | --- | --- | --- |
| 1 | Stop the retry storm | ½ day | Inngest function, workflow errors, LLM client | ⚑ retry ceiling |
| 2 | Global daily AI cap + kill switch | ½ day | new `usage` module, request creation, workflow | ⚑ budget number, ⚑ index migration |
| 3 | Per-user limits | 1 day | migration, `usage` module, request creation, new 429 error | ⚑ migration, ⚑ numbers, ⚑ API contract |
| 4 | Gemini data privacy | ~30 min ops | AI Studio / Google Cloud billing, env | ⚑ paid key vs split |
| 5 | Privacy notice + limit copy in UI | ½ day | `frontend/lib/api.ts`, compose page, landing | ⚑ wording |

---

## 1. Stop the retry storm

### Today

- `artifactGeneration` (`src/app/modules/inngest/functions/artifactGeneration.ts`) sets no
  `retries`, so Inngest's default applies (≈4 retries, 5 attempts per run).
- Its `onFailure` requeues the whole request up to `MAX_GENERATION_RETRY_ATTEMPTS` (3) times
  with 1m / 5m / 15m backoff, so one request can run about **20 times**.
- Every failure is treated alike. A deterministic failure (both candidates rejected by the
  validator, `NO_VALID_CANDIDATE` / `EVALUATOR_REJECTION`, a 4xx from Gemini, a
  `ConfigurationError`) is retried exactly like a network blip.
- Inside one run, `GeminiClient` retries 503s three more times (1s, 2s, 4s), which multiplies
  on top.
- 429 (quota exhausted) is not handled specially. On a daily quota it will fail every retry.
- Already good: idempotency per `(artifactRequestId, artifactType)` means a retry skips the
  types that succeeded.

### Change

1. **Classify failures** in `ArtifactGenerationWorkflowService` and the Inngest function:
   - *Permanent*: validator rejections, Gemini 4xx other than 408/429, `ConfigurationError`,
     output parsing that fails twice. Throw Inngest's `NonRetriableError`, so there are no step
     retries. `onFailure` marks the request `FAILED` and **does not requeue**.
   - *Transient*: network errors, timeouts, 5xx, 429. These keep retrying, with a ceiling.
   - Keep the classification in one small function (`isTransientGenerationFailure(error)`)
     with its own tests. It reads `UpstreamProviderError.status` and our own error classes,
     not Gemini-specific shapes, so a new provider only has to raise `UpstreamProviderError`.
2. **Set explicit ceilings from config**:
   - `GENERATION_STEP_RETRIES` (Inngest `retries`), proposed **1**.
   - `GENERATION_MAX_REQUEUES` (replaces `MAX_GENERATION_RETRY_ATTEMPTS`), proposed **2**.
   - That's ⚑ at most (1+1) × (1+2) = **6 runs** per request, down from ~20.
3. **429 handling**: the client must not retry 429 in-process. It throws
   `UpstreamProviderError(status 429)`, which counts as transient, so only the requeue backoff
   (minutes) retries it. Keep the in-process 503 retries, since they're cheap and short.
4. **Test the worst case.** With a fake LLM client that always fails, assert the total number
   of LLM calls for one request:
   - (a) one permanent failure = 1 run;
   - (b) always-transient stops at the configured ceiling.

   This test is the guard against regressions.

### Done when

- A permanent failure makes one run and the request ends `FAILED` (retries exhausted).
- A transient failure makes at most `(retries+1) × (1+requeues)` runs.
- The worst-case call-count test is in CI.

---

## 2. Global daily AI cap + kill switch

The single most important guardrail. It caps the damage from a launch spike, a retry bug, or
abuse, regardless of per-user limits.

### Today

- `ai_runs` (`src/db/schema.ts`) already records every LLM call: model, start time, outcome,
  `input_tokens`, `output_tokens`. That's enough to compute spend; no new table is needed.
- There is no check anywhere. `createArtifactRequest`
  (`src/app/modules/artifact-request/service.ts:46`) even makes a Gemini call (scope
  interpretation) **before** inserting the request.

### Change

1. New module `src/app/modules/usage/`:
   - `usageConfig.ts`: parses env with Zod:
     - `AI_GENERATION_ENABLED` (default `true`)
     - `AI_DAILY_BUDGET_INR` ⚑ (proposed **₹150/day** ≈ 50 requests on today's pipeline)
     - `AI_MODEL_PRICES`: JSON map of `model → { inputPerMillionInr, outputPerMillionInr }`.
       Prices live here, not in the client, so a new provider or model is a config change.
   - `AiSpendRepository.spentTodayInr(now)`: sums `ai_runs` tokens × price since UTC midnight.
     An unknown model is priced at the most expensive configured model, so it is never free.
   - `GlobalAiBudget.check(now)` returns `ok`, or `{ paused: true, reason: "DISABLED" | "BUDGET", resumesAt }`.
2. **Where it's checked**:
   - At the top of `createArtifactRequest`, **before** the intent resolver call. If paused,
     reject with a new `ServiceUnavailable`-style error (503, code `GENERATION_PAUSED`,
     details `{ resumesAt }`).
   - At the start of each workflow run. If paused, fail as *permanent* (item 1), so queued
     retries stop spending too.
3. ⚑ **Migration**: add an index on `ai_runs (started_at)` so the daily sum stays cheap. It's
   a small, additive schema change, but it's still a schema change.
4. Log `usage.global_budget.paused` once per pause, so you notice.

### Done when

- `AI_GENERATION_ENABLED=false` stops new requests and in-flight retries with no deploy
  beyond an env change.
- A unit test with a fake spend repository covers `ok` / `DISABLED` / `BUDGET`.
- An integration test checks that a paused budget rejects before any LLM call is made.

---

## 3. Per-user limits

### Today

- `artifact_requests` has **no user column**. Requests belong to a repository, and
  repositories can be shared between users (`user_repo`), so per-user counting is impossible
  without a migration.
- The session user is available as `res.locals.userId` (`src/app/modules/auth/middleware.ts`).

### Change

1. ⚑ **Migration**: add `artifact_requests.user_id uuid NULL REFERENCES user(id)` plus an index
   on `(user_id, created_at)`. Existing rows stay `NULL` and don't count against anyone.
   New rows always set it. (Making it `NOT NULL` later is a separate decision.)
2. `src/app/modules/usage/UserUsagePolicy.ts` holds a **pure** policy function
   `evaluate(counts, limits, now)`, with no database access, so it is easy to test.
   Its counts come from `UserUsageRepository`.
3. ⚑ **Limits from config**:

   | Setting | Proposed |
   | --- | --- |
   | `FREE_DRAFTS_PER_DAY` | 3 |
   | `FREE_DRAFTS_PER_MONTH` | 10 |
   | `FREE_CONCURRENT_DRAFTS` | 1 |

   Relax to 5 / 30 once the cheaper pipeline is proven.
4. **What counts**: one request = one draft, whatever the number of platforms. Requests
   that ended `FAILED` with retries exhausted **don't count**, so a failure doesn't cost the
   user anything. Concurrent = requests in `PENDING` or `GENERATING`.
5. ⚑ **Windows**: rolling 24 h and rolling 30 days, both easy to compute and explain. The error
   returns the exact `resetsAt`, so the UI can say when a slot frees up. (The alternative is
   calendar day/month in the user's time zone. It's friendlier but adds time-zone edge cases.)
6. **Where it's checked**, in two places, because the scope LLM call happens before the
   insert:
   - A cheap pre-check at the top of `createArtifactRequest`, before the intent resolver and
     after the global cap.
   - The authoritative check inside the insert transaction, under
     `pg_advisory_xact_lock(hashtext(user_id))`, so two simultaneous POSTs can't both slip
     through.
7. ⚑ **API contract**: new error 429, `USAGE_LIMIT_REACHED`, details
   `{ limit: "DAILY" | "MONTHLY" | "CONCURRENT", resetsAt: string | null }`.
   Optional, for item 5: `GET /api/usage` returning `{ used, limits, resetsAt }` so the UI can
   show what's left. It can wait if item 5 only reacts to the 429.
8. The controller passes `res.locals.userId` into `createArtifactRequest`. That keeps HTTP out
   of the service, as today.

### Done when

- Policy unit tests cover each limit, failed-and-exhausted not counting, and boundaries
  exactly at the limit.
- An integration test checks that two parallel POSTs for a user at the limit produce exactly
  one 202 and one 429.
- An integration test checks that a rejected request makes no LLM call.

---

## 4. Gemini data privacy

Not a code task, but it must be settled before strangers connect **private** repos. On the
free tier, Google may use submitted content to improve its products. Creatifact sends commit
messages and diff excerpts.

⚑ **Decision.** Recommended option: **A**.

- **A. One paid key for everything.**
  - Enable billing on the Google Cloud project behind `GEMINI_API_KEY`.
  - Set a monthly budget alert, e.g. ₹1,000 with alerts at 50% and 90%.
  - Confirm in AI Studio that the key is on the paid tier.
  - Expected cost at beta volume: a few hundred ₹ per month. Item 2's daily cap bounds it
    regardless.
  - No code change.
- **B. Free tier for public repos, paid for private ones.** This needs:
  - a `repository.private` column (migration) kept in sync from install/webhook events;
  - two clients routed per request;
  - a test proving a private repo can never hit the free key.

  More code, and a routing bug leaks private code. Not recommended.

Also confirm, whichever option you pick:

- `ai_runs` and the logs never store prompt or response text. They don't today; keep it that way.
- The privacy copy in item 5 matches the option chosen.

---

## 5. Privacy notice and limit messages in the UI

This is the frontend session's work. Per the UI bar, render it and screenshot before showing.

### Changes

- `frontend/lib/api.ts`: recognise `USAGE_LIMIT_REACHED` (429) and `GENERATION_PAUSED` (503),
  carrying `limit` / `resetsAt` through, the way other API errors are typed today.
- Compose page (`frontend/app/dashboard/page.tsx`):
  - show the limit messages in place of a generic error;
  - show a short privacy line next to the Draft action. No stored acknowledgement, so no
    schema change.
- Landing page (`frontend/components/landing/`): the same privacy sentence in a visible place
  (FAQ or footer).

### ⚑ Copy (drafts; numbers come from the API, never hard-coded)

| Situation | Message |
| --- | --- |
| Daily limit | "You've used today's 3 drafts. Your next one is free at {time}." |
| Monthly limit | "You've used this month's 10 free drafts. More on {date}." |
| One at a time | "One draft at a time. We'll finish this one first." |
| Global pause | "Drafting is paused for now to keep costs in check. Try again after {time}." |
| Privacy (option A) | "To write drafts, Creatifact sends commit messages and code changes from the repo you pick to Google Gemini. We never send the whole repository, and we never post for you." |

If option B is chosen, or the free tier is kept, the privacy line must also say:
"On the free tier, Google may use this data to improve its products."

### Done when

- Each of the four limit states is reproducible locally, by setting the config low, and
  renders its message.
- Screenshots are attached to the PR.

---

## Out of scope here (next, in this order)

1. Importing the last ~14 days of history on install. It needs two owner decisions: a
   "work happened at" timestamp, and how imported ChangeSets are grouped.
2. Measuring activation: share of installs with something to draft on day one, requests
   with no ChangeSets in scope, share of new users who pick a draft.
3. Cheaper 2-call pipeline. Resolve its conflict with per-type idempotency first.
4. Invite-only gate (about 25 users a week).
5. Moving the outbox sweep in-process (already agreed, waiting for go-ahead).
