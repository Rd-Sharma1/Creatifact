# Plan: pre-launch guardrails (items 1–5)

Status: **approved by the owner on 2026-12-20**, revised that day for the move from Gemini to
open models on Cloudflare Workers AI. The choices marked ✔ are approved.
Written 2026-12-19 against `main` @ `0c71939`. Payments are on hold.

Why the provider changes: Gemini's unpaid tier may use submitted content to improve Google
products, and its terms require the paid service for apps offered in the EEA, UK or
Switzerland. The owner does not want to enable billing. Cloudflare states it does not train on
Workers AI content and gives 10,000 neurons/day free (reset 00:00 UTC).

**Build order**

1. Retry fix (section 1): start now.
2. Provider swap (section 4): start now. The model name is config; the choice comes from the
   quality test in the strategy session.
3. Daily cap (section 2).
4. Request expiry and daily cleanup (section 7). Must land before the per-user limits.
5. Per-user limits (section 3).
   Then history import (section 8), before the first invites.
6. Two-call pipeline (section 6): after the invite-only stage starts.

Tests use fake LLM clients. Don't make live Cloudflare calls: both sessions share one daily
allowance, and the quality test needs it.

Ground rules (from AGENTS.md and the 2026-12-16 decisions):

- Limits and prices are **config values**, never constants in code.
- Guardrails live **outside** the LLM client, so switching provider (Gemini → anything)
  touches only `src/app/modules/llm/`.
- One PR per item, in the order below. Each PR passes `npm run build`, `npm test`,
  `git diff --check`.
- Any migration or API-contract change is shown to the owner before it is generated.

| # | Item | Approved choices ✔ |
| --- | --- | --- |
| 1 | Stop the retry storm | At most 6 runs per request |
| 2 | Daily AI cap + off switch | Pause at 90% of the free allowance until 00:00 UTC; index on `ai_runs`; 503 |
| 3 | Per-user limits | 3/day, 10/month, 1 at a time; `user_id` column; 429 |
| 4 | Provider swap to Cloudflare | No fallback to free Gemini |
| 5 | Privacy notice + limit copy in UI | Wording still to be approved |
| 6 | Two-call pipeline | After the invite-only stage starts |
| 7 | Request expiry and daily cleanup | Quick retries only; expire after 10 minutes; the 15-minute cron goes |

Show the owner each generated migration before running it.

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
   - That's ✔ at most (1+1) × (1+2) = **6 runs** per request, down from ~20.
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
     - `AI_DAILY_UNIT_BUDGET` ✔ (default **9000**, 90% of Cloudflare's 10,000 neurons)
     - `AI_MODEL_UNIT_COSTS`: JSON map of `model → { inputPerMillion, outputPerMillion }`, in
       the provider's billing unit. Neurons per million tokens, input / output:
       `@cf/google/gemma-4-26b-a4b-it` 9,091 / 27,273; `@cf/openai/gpt-oss-120b`
       31,818 / 68,182. A new provider or model is a config change.
   - `AiUsageRepository.unitsUsedToday(now)`: sums `ai_runs` tokens × unit cost since 00:00 UTC.
     An unknown model is charged at the most expensive configured rate, so it is never free.
     Output tokens must include reasoning tokens.
   - `GlobalAiBudget.check(now)` returns `ok`, or `{ paused: true, reason: "DISABLED" | "BUDGET", resumesAt }`.
2. **Where it's checked**:
   - At the top of `createArtifactRequest`, **before** the intent resolver call. If paused,
     reject with a new `ServiceUnavailable`-style error (503, code `GENERATION_PAUSED`,
     details `{ resumesAt }`).
   - At the start of each workflow run. If paused, fail as *permanent* (item 1), so queued
     retries stop spending too.
3. ✔ **Migration**: add an index on `ai_runs (started_at)` so the daily sum stays cheap. It's
   a small, additive schema change, but it's still a schema change.
4. Log `usage.global_budget.paused` once per pause, so you notice.

### Done when

- `AI_GENERATION_ENABLED=false` stops new requests and in-flight retries with no deploy
  beyond an env change.
- A unit test with a fake usage repository covers `ok` / `DISABLED` / `BUDGET`.
- An integration test checks that a paused budget rejects before any LLM call is made.

---

## 3. Per-user limits

### Today

- `artifact_requests` has **no user column**. Requests belong to a repository, and
  repositories can be shared between users (`user_repo`), so per-user counting is impossible
  without a migration.
- The session user is available as `res.locals.userId` (`src/app/modules/auth/middleware.ts`).

### Change

1. ✔ **Migration**: add `artifact_requests.user_id uuid NULL REFERENCES user(id)` plus an index
   on `(user_id, created_at)`. Existing rows stay `NULL` and don't count against anyone.
   New rows always set it. (Making it `NOT NULL` later is a separate decision.)
2. `src/app/modules/usage/UserUsagePolicy.ts` holds a **pure** policy function
   `evaluate(counts, limits, now)`, with no database access, so it is easy to test.
   Its counts come from `UserUsageRepository`.
3. ✔ **Limits from config**:

   | Setting | Proposed |
   | --- | --- |
   | `FREE_DRAFTS_PER_DAY` | 3 |
   | `FREE_DRAFTS_PER_MONTH` | 10 |
   | `FREE_CONCURRENT_DRAFTS` | 1 |

   Relax to 5 / 30 once the cheaper pipeline is proven.
4. **What counts**: one request = one draft, whatever the number of platforms. Requests
   that ended `FAILED` with retries exhausted **don't count**, so a failure doesn't cost the
   user anything. Concurrent = requests in `PENDING` or `GENERATING`.
5. **Windows** (suggested default): rolling 24 h and rolling 30 days, both easy to compute and explain. The error
   returns the exact `resetsAt`, so the UI can say when a slot frees up. (The alternative is
   calendar day/month in the user's time zone. It's friendlier but adds time-zone edge cases.)
6. **Where it's checked**, in two places, because the scope LLM call happens before the
   insert:
   - A cheap pre-check at the top of `createArtifactRequest`, before the intent resolver and
     after the global cap.
   - The authoritative check inside the insert transaction, under
     `pg_advisory_xact_lock(hashtext(user_id))`, so two simultaneous POSTs can't both slip
     through.
7. ✔ **API contract**: new error 429, `USAGE_LIMIT_REACHED`, details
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

## 4. Provider swap to Cloudflare Workers AI

### Change

1. Add a provider-neutral `LlmClient` interface (today's `completeJson` shape) and a neutral
   provider error. `ArtifactIntentResolver`, `OpenRouterCandidateGenerator`, `CandidateValidator`
   and `ArtifactGenerationWorkflowService` depend on those instead of `GeminiClient` / `GeminiError`.
2. Add `CloudflareClient` using the OpenAI-compatible endpoint
   `https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`
   with a `CLOUDFLARE_API_TOKEN` bearer token.
3. Choose with `LLM_PROVIDER` (`gemini` | `cloudflare`) plus `LLM_GENERATION_MODEL` and
   `LLM_SCOPE_MODEL`. Never fall back automatically from one provider to the other. Those two
   names are legacy Gemini aliases today, so check that existing environments don't break.
4. Both models emit reasoning tokens that count against `max_tokens` and the allowance. In a
   first live check, Gemma spent a 300-token limit on reasoning and returned empty content.
   Make reasoning configurable; the quality test will supply the settings.
5. Neither model is on Cloudflare's JSON Mode list, so keep the Zod check on every response.

### Done when

- Switching provider is an env change only, and client tests cover success, empty content,
  invalid JSON, 429 and 5xx.
- No prompt or response text is stored in `ai_runs` or the logs.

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

### ⚑ Copy (drafts, awaiting owner approval; numbers come from the API, never hard-coded)

| Situation | Message |
| --- | --- |
| Daily limit | "You've used today's 3 drafts. Your next one is free at {time}." |
| Monthly limit | "You've used this month's 10 free drafts. More on {date}." |
| One at a time | "One draft at a time. We'll finish this one first." |
| Global pause | "We've reached today's drafting capacity. Try again after {time}." |
| Privacy | "To write drafts, Creatifact sends commit messages and code changes from the repo you pick to an open AI model hosted by Cloudflare, which doesn't train on them. We never send the whole repository, and we never post for you." |

Ship the privacy line only once production runs on Cloudflare.

### Done when

- Each of the four limit states is reproducible locally, by setting the config low, and
  renders its message.
- Screenshots are attached to the PR.

---

## 6. Two-call pipeline (later)

One call drafts every requested platform and one call reviews all candidates. Save results per
`(artifactRequestId, artifactType)` and redo only a failed platform with a single-platform
call, so a success is never regenerated (AGENTS.md).

---

## 7. Request expiry and daily cleanup ✔ (approved 2026-12-20)

Why: a draft that arrives 15 minutes late is worth little. Users aren't notified, and most have
tried again or left. The 15-minute outbox cron has no age limit, so it can draft an abandoned
request and spend allowance on a duplicate.

### Change

1. **Quick retries only.** One immediate retry, then one requeue after 1 minute: at most 4 runs.
   This is the existing settings plus `GENERATION_MAX_REQUEUES=1`.
2. **Expire after 10 minutes** (config, measured from the request's creation). An expired
   request is `FAILED` with no retries left; it is never deleted here.
   - A workflow run or requeue that finds an expired request marks it failed and makes no LLM call.
   - Reads, and the "1 at a time" count, treat an old `PENDING` or `GENERATING` request as
     expired straight away, so a stuck one can't block the user until the cleanup runs.
3. **If Inngest can't be reached** when the request is created, mark it failed at once and
   return the error. If the event did get through, it must not draft that failed request.
4. **Replace the 15-minute cron with one daily cleanup** that marks leftover expired requests
   as failed. It never sends generation events. Leave the outbox table in place; dropping it
   would be a separate migration.
5. **Frontend:** "Didn't finish" with a **Try again** button that keeps the user's selection,
   platforms and note, using the existing create endpoint. Failed requests don't count
   towards the user's limits.

This replaces the earlier plan to move the outbox sweep into the API process.

### Before removing the cron in production

On Render's free plan the API sleeps after 15 idle minutes, and the cron's calls happen to keep
it awake. GitHub doesn't automatically redeliver a webhook that fails during a cold start, so
pushes could be lost. The owner sets up an external ping of `/health/live` every 10 minutes first.

### Done when

- A request older than the limit never causes an LLM call, whatever path reaches it.
- A stuck request stops blocking new drafts after 10 minutes without the cleanup running.
- A failed send leaves no pending request behind.

---

## 8. History import for new installs ✔ (approved 2026-12-21)

Why: a new user only gets ChangeSets from pushes made after installing, so they land on an
empty dashboard. The first invited users must have something to draft from on day one.

Approved by the owner: **one ChangeSet per repository per day**, dated by when the work
happened. Example: nine commits to a repo on Tuesday become one "Tuesday" entry.

### Change

1. **When:** after an installation is synced (install, or repositories added), send one small
   event per repository (`repository/history.import.requested` with ids only). No AI calls.
2. **What:** the default branch's last **14 days**, for the user's **5 most recently pushed**
   repositories (both config). Stop at the moment of install: pushes after it arrive by webhook,
   so the same work is never stored twice.
3. **Grouping:** group the default branch's commits by UTC day. Each day becomes the compare
   `parent of the day's first commit ... day's last commit`, stored through the existing
   ChangeSet path, so `(repositoryId, basehead)` keeps it idempotent. Re-running an import
   creates nothing new. Days with no commits create nothing.
4. ⚑ **Migration: when the work happened.** Add `change_sets.occurred_at`, set to the time
   of the ChangeSet's newest commit, and backfill existing rows from `created_at`. A derived value
   would be the owner's usual preference, but scopes filter on this time, which needs an indexed
   column. For pushes it is set at ingestion. Scope resolution, the activity map and history
   ordering use `occurred_at` instead of `created_at`, so imported work lands on its real day.
   Show the owner the migration first.
5. **Limits:** GitHub compare returns at most 250 commits and 300 files. Keep what fits and
   rely on the evidence builder's existing caps. Skip a repo whose default branch is empty.
   A failed import retries a few times, then gives up quietly, and never blocks login.
6. **UI (frontend session, later):** while the import runs, the dashboard says it is reading
   recent work instead of showing an empty week.

### Open detail

Days are UTC because the user's time zone isn't known at install. Work late in the evening
in India can land on the next UTC day. Worth revisiting once the frontend can send a time zone.

### Done when

- Installing on a repo with commits in the last 14 days shows them as day entries without a push.
- Installing twice, or a push straight after install, creates no duplicate work.
- "Yesterday" and "last week" find imported work by when it happened.

---

## Out of scope here (next, in this order)

1. Importing the last ~14 days of history on install. It needs two owner decisions: a
   "work happened at" timestamp, and how imported ChangeSets are grouped.
2. Measuring activation: share of installs with something to draft on day one, requests
   with no ChangeSets in scope, share of new users who pick a draft.
3. Invite-only gate (about 25 users a week).
