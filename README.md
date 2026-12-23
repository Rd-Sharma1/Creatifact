# Creatifact

Creatifact turns a developer's GitHub activity into reviewable social-post drafts. A GitHub App records pushes as immutable **ChangeSets**. You ask for an artifact ("an X post about this week's work"). Creatifact resolves the relevant ChangeSets, and Gemini generates evidence-grounded **candidates**. You edit, select or discard them, and selecting one creates the final **Artifact**.

- Frontend: https://creatifact.ridam.in
- API: https://api.creatifact.ridam.in

## How it works

```
GitHub push ──webhook──▶ /api/webhook/github (HMAC verified)
                          └─ event github/push.received
                               └─ Inngest: retrieve-changeset → ChangeSet (repositoryId, basehead)

User request ──▶ POST /api/artifact-requests
                  ├─ ArtifactRequest (PENDING)
                  └─ event artifact/generation.requested
                       └─ Inngest: artifact generation
                            1. resolve scope (explicit, or interpreted by Gemini)
                            2. retrieve ChangeSets for the scope (deterministic)
                            3. generate candidates per artifact type (Gemini)
                            4. validate candidates against the evidence
                            └─ COMPLETED, or FAILED → onFailure retry
```

Domain terms (see `AGENTS.md`):

| Term | Answers | Notes |
| --- | --- | --- |
| ChangeSet | What happened? | Immutable, unique per `(repositoryId, basehead)` |
| ArtifactRequest | What do I want made from it? | `PENDING → GENERATING → COMPLETED / FAILED` |
| Artifact candidate | What could I post? | `READY`, `SELECTED`, `DISCARDED` |
| Artifact | What did Creatifact produce? | Created when a candidate is selected |

Supported artifact types are `X_POST` and `LINKEDIN_POST`. Supported scopes are `TODAY`, `YESTERDAY`, `THIS_WEEK`, `LAST_WEEK`, `LATEST`, `DATE_RANGE` and `CHANGE_SETS` (moments the user ticked). The full contract for the Desk endpoints is in `docs/contracts/desk-activity-api.md`. Artifacts are never generated automatically from webhooks; a user always asks.

### Reliability

- **Sending the event:** the event that starts drafting is sent right after the request is saved. If that fails, the request is marked failed at once and the API returns an error.
- **Expiry:** a request that hasn't finished `ARTIFACT_REQUEST_TTL_MINUTES` after it was created (default 10) fails for good. No AI call starts or keeps running after that. Reads treat it as failed straight away, and the daily `expire-stale-artifact-requests` cron updates leftover rows. The `artifact_generation_outbox` table is no longer used.
- **Provider overloads:** 503 responses from the LLM provider are retried in-process after 1s, 2s and 4s, before Inngest's own step retries.
- **Failed requests:** only failures that can clear up on their own (network errors, timeouts, 408, 429, 5xx) are retried. Inngest retries the step `GENERATION_STEP_RETRIES` times (default 1). Then `onFailure` marks the request `FAILED`, waits 1 minute, requeues it as `PENDING` and sends a new event, up to `GENERATION_MAX_REQUEUES` times (default 1). That is at most 4 runs per request.
- **Rejected drafts:** a platform with no valid draft is generated again in the same run, up to `GENERATION_FRESH_ATTEMPTS` times (default 1, 0 turns it off), and then fails for good.
- **Permanent failures:** other 4xx responses and configuration errors stop at once. When any platform fails for good, the request stops retrying. Unusable model output gets one more try. Either way the request is marked exhausted (`generation_retry_exhausted_at`) when it stops for good.
- **Daily AI limit:** new requests and generation runs stop with `GENERATION_PAUSED` (503) once the app has used `AI_DAILY_UNIT_BUDGET` units since 00:00 UTC (default 9,000 Cloudflare neurons), or while `AI_GENERATION_ENABLED=false`. Paused runs fail for good instead of retrying.
- **History import:** connecting a repository stores its default branch's last `HISTORY_IMPORT_DAYS` (14) as one ChangeSet per UTC day, for the `HISTORY_IMPORT_REPOSITORIES` (5) most recently pushed. No AI calls. Commits already stored are skipped, and a repository's very first commit is left out. ChangeSets carry `occurred_at`, the newest commit's time, and scopes and the dashboard go by it.
- **Per-user limits:** each user gets `FREE_DRAFTS_PER_DAY` (3) drafts in any 24 hours, `FREE_DRAFTS_PER_MONTH` (10) in any 30 days and `FREE_CONCURRENT_DRAFTS` (1) at a time. A draft is one request, whatever the platforms. Requests that fail for good or expire don't count. Checked before any AI call and again, under a per-user lock, when the request is saved; refusals are 429 `USAGE_LIMIT_REACHED` with `details: { limit, resetsAt }`.
- **Idempotency:** generation is idempotent per `(artifactRequestId, artifactType)`, so a failed type doesn't regenerate types that succeeded.

## Stack

| Layer | Technology | Hosted on |
| --- | --- | --- |
| API | Node, Express 5, TypeScript | Render |
| Frontend | Next.js 16 (App Router) in `frontend/` | Vercel |
| Database | Postgres, Drizzle ORM and migrations | Supabase |
| Workflows | Inngest v4 | Inngest Cloud |
| LLM | Gemini REST API (`responseJsonSchema` structured output) | Google AI Studio |
| GitHub | GitHub App (webhooks, user OAuth, installation tokens) | GitHub |

## Local development

```sh
cp .env.example .env      # fill in values; keep .env private
npm ci
npm run db:migrate        # only against your local/dev database
npm run dev               # API on :8080
npx inngest-cli@latest dev  # Inngest dev server, in another terminal

cd frontend && npm ci && npm run dev   # frontend on :3000
```

### Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Application Postgres connection |
| `TEST_DATABASE_URL` | Isolated integration-test database; its name must end in `_test` |
| `PREFLIGHT_DATABASE_URL` | Explicit target for the read-only `db:preflight` |
| `PORT` | API port (default `8080`) |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Inngest Cloud keys. Both are required in production. |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET` | GitHub App identity and webhook verification |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_CALLBACK_URL` | GitHub App user OAuth |
| `APP_ORIGIN` | Exact frontend origin for credentialed CORS and Origin checks |
| `AUTH_COOKIE_SECURE` | `true` for HTTPS deployments; `false` only for local HTTP |
| `LLM_PROVIDER` | `gemini` (default) or `cloudflare`. The app never falls back from one to the other. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Workers AI credentials, required for `cloudflare` |
| `LLM_GENERATION_MODEL`, `LLM_SCOPE_MODEL` | Workers AI model IDs, required for `cloudflare` (tested: `@cf/google/gemma-4-26b-a4b-it`) |
| `CLOUDFLARE_REASONING_TOKENS` | Extra output tokens for reasoning. `0` (default) turns reasoning off. |
| `AI_GENERATION_ENABLED`, `AI_DAILY_UNIT_BUDGET` | Off switch and app-wide daily AI limit |
| `AI_MODEL_UNIT_COSTS` | JSON of units per million tokens, for calls whose provider reports no units. Unlisted models cost the highest rate. |
| `GEMINI_API_KEY` | Gemini API key, required for `gemini` |
| `GEMINI_GENERATION_MODEL`, `GEMINI_SCOPE_MODEL` | Model IDs for generation and scope interpretation |

With `LLM_PROVIDER=gemini`, `LLM_*` and `OPENROUTER_*` names are still accepted as legacy aliases for the `GEMINI_*` variables. Keep the `GEMINI_*` names set if you may switch back, or Gemini will be asked for the Cloudflare model.

The frontend reads `NEXT_PUBLIC_API_BASE_URL`. It is inlined at build time, so redeploy after changing it.

### Local HTTPS OAuth

The GitHub OAuth callback needs HTTPS, and the session cookie is `SameSite=Lax`.

1. Run ngrok against the Next.js dev server: `ngrok http 3000 --url https://<your-tunnel-origin>`. In development, Next.js proxies `/api/*` to Express on port 8080.
2. Set `NEXT_PUBLIC_API_BASE_URL` and the backend `APP_ORIGIN` to the tunnel origin.
3. Set `GITHUB_APP_CALLBACK_URL` to `<tunnel-origin>/api/auth/github/callback`.
4. Set `AUTH_COOKIE_SECURE=true`.
5. Open the app through the tunnel URL. The proxy rewrite is disabled in production builds.

## Deployment

**Render (API)**
- Build command: `npm install --include=dev && npm run build`. `NODE_ENV=production` makes npm skip devDependencies, and the TypeScript build needs them.
- Start command: `npm start`
- Health check path: `/health/ready`
- Environment:
  - `NODE_ENV=production`
  - `AUTH_COOKIE_SECURE=true`
  - `APP_ORIGIN=https://creatifact.ridam.in`
  - `GITHUB_APP_CALLBACK_URL=https://api.creatifact.ridam.in/api/auth/github/callback`
  - Inngest signing and event keys
  - **No** `INNGEST_DEV`

**Vercel (frontend)**
- Root directory: `frontend`
- `NEXT_PUBLIC_API_BASE_URL=https://api.creatifact.ridam.in`

**Supabase (database)**
- Use the **session pooler** connection string (port 5432). The direct host is IPv6-only, and Render can't reach it.
- If your network blocks outbound 5432, run migrations through the transaction pooler (port 6543) instead.

**Inngest Cloud**
- Sync the app at `https://api.creatifact.ridam.in/api/inngest`. Resync after any deploy that changes a function, its retries or its schedule; Inngest keeps the old settings until then.

**Why the frontend is on a subdomain:** the frontend and API must share the registrable domain `ridam.in`, because the session cookie is `SameSite=Lax` and host-only on the API domain. The OAuth callback always redirects to `/dashboard` on `APP_ORIGIN` and never accepts a caller-supplied return URL.

**Readiness:** in production, `/health/ready` reports not-ready when `INNGEST_SIGNING_KEY` is missing or `INNGEST_DEV` is set, because either would let `/api/inngest` accept unsigned requests. Liveness is `/health/live`.

**GitHub App:** enable "Request user authorization (OAuth) during installation" and subscribe to the `installation`, `installation_repositories` and `push` events. The OAuth callback checks installation access with the temporary user token and does not persist that token. Webhook HMAC verification is separate from user authentication.

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/auth/github` | Start GitHub App user authorization |
| `GET` | `/api/auth/github/callback` | Complete login, or the OAuth-after-install flow |
| `POST` | `/api/auth/github/install` | Start a GitHub App installation for the signed-in user |
| `GET` | `/api/auth/me` | Current user |
| `POST` | `/api/auth/logout` | Revoke the session |
| `GET` | `/api/repositories` | Repositories the signed-in user is authorized for |
| `GET` | `/api/repositories/activity-summary?from&to&timeZone` | Moments, commits and last activity per authorized repository in a range (at most 31 days) |
| `GET` | `/api/repositories/:id/activity?from&to&timeZone` | The repository's ChangeSets ("moments") grouped by day in the user's time zone, with headline and housekeeping flag; never patches |
| `GET` | `/api/artifact-requests?limit&cursor` | The user's requests newest first, with approved types, headline and `willRetry` (cursor pagination) |
| `POST` | `/api/artifact-requests` | Create a request and queue generation. `scope` is optional; omit it to have the server interpret the instructions. `scope: { type: "CHANGE_SETS", changeSetIds }` picks moments directly; optional `timeZone` resolves day-based scopes in the user's zone. |
| `GET` | `/api/artifact-requests/:id` | Status, `willRetry`, `failureReason` (`AI_UNAVAILABLE`, `DRAFTS_REJECTED`, `INTERNAL`, or `null` unless failed), resolved context, candidates and final Artifacts |
| `PATCH` | `/api/artifact-requests/:id/candidates/:candidateId` | Edit a candidate. Checks length, secrets and evidence quotes; makes no AI call. |
| `POST` | `/api/artifact-requests/:id/candidates/:candidateId/select` | Select a candidate and create its Artifact |
| `POST` | `/api/artifact-requests/:id/candidates/:candidateId/discard` | Discard a candidate |
| `POST` | `/api/webhook/github` | GitHub webhooks (signature verified) |
| `*` | `/api/inngest` | Inngest serve endpoint (signed requests only, in production) |
| `GET` | `/health/live`, `/health/ready` | Liveness and readiness |

**Authentication:** an HttpOnly session cookie backed by hashed, expiring database tokens.

**Authorization:** ArtifactRequest and candidate routes check the user's `user_repo` grant for the parent repository.

**Origin check:** unsafe browser requests must send an `Origin` header that matches `APP_ORIGIN`.

## Privacy and telemetry

**Before anything reaches Gemini**
- Creatifact applies best-effort, pattern-based redaction of recognizable credentials, private-key blocks and email addresses.
- Model evidence leaves out the GitHub repository identity and diff headers.
- Each patch excerpt is capped in length.
- This reduces accidental disclosure but cannot catch every secret. Treat repository content as potentially sensitive when you use an external model provider.

**Logs:** server logs are structured JSON, with a timestamp, severity, event name and safe request/workflow IDs.

**AI run records:** every AI call writes one metadata row to `ai_runs`. This covers scope interpretation, generation, evaluation and deterministic candidate validation. Each row records:
- model and prompt-version IDs
- duration
- outcome or failure category
- the Inngest retry attempt
- validation codes
- provider token and cost figures, when the provider reports them

**What telemetry never contains:** prompts, instructions, patches, model responses, candidate content, credentials or provider error bodies. A failed telemetry write logs a safe error and never changes the generation result.

**Retention:** `ai_runs` rows have no automated retention policy yet, so include them in your database retention planning.

## Testing

```sh
npm run build
npm test                  # unit tests, with fakes; no database needed
git diff --check
cd frontend && npm test && npm run typecheck
```

Database integration tests use a dedicated `_test` database and never fall back to `DATABASE_URL`:

```sh
npm run db:test:check     # URL and name guard only; no connection
npm run db:test:migrate   # apply checked-in migrations to the test database
npm run test:integration
```

To provision the test database, use a database administrator account on the test Postgres server. These commands only create objects:

```sh
createuser --host <test-host> --username <admin> --pwprompt --no-superuser --no-createdb --no-createrole creatifact_test_user
createdb --host <test-host> --username <admin> --owner=creatifact_test_user creatifact_test
```

The integration suite covers:
- session persistence and expiry
- repository grant isolation
- ChangeSet duplicate persistence
- candidate selection idempotency
- request expiry and cleanup
- the `onFailure` retry flow

Tests use synthetic records with unique IDs and delete only the rows they create.

## Database migrations

Schema changes use Drizzle: edit `src/db/schema.ts`, then run `npm run db:generate`. Don't hand-write migration SQL, and don't rewrite historical migrations.

Before migrating any database that isn't disposable:

1. Take and verify a backup, and confirm the target and recovery procedure.
2. Set `PREFLIGHT_DATABASE_URL` to the target and run `npm run db:preflight`. This is read-only: it compares the migration journal hashes and schema objects against the snapshot, lists pending migrations and flags risky SQL patterns. It never applies changes.
3. Review each pending SQL migration for its impact on existing data. Preflight can't prove that locks, data volume or constraints are safe.
4. Apply with `npm run db:migrate` (`drizzle-kit migrate`, which reads `DATABASE_URL`).
5. Confirm the migration was actually applied. The production database once missed a migration and returned 500s on request creation until it was applied. To check, query `drizzle.__drizzle_migrations` for the expected row count.

## Known limitations

- **No rate limit on request creation.** Each request makes about 3 to 5 Gemini calls, and failed requests are retried.
- **Repository access on org installations:** when repositories are added, access is granted to the user who linked the installation.
- **Inngest's bundled zod:** inngest bundles `zod@3`, which has an open advisory; fixing it needs an upstream inngest release.
