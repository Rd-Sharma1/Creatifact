# Contract proposal — Desk activity endpoints

**Status:** Proposed, awaiting approval. Nothing here is implemented.
**Date:** 2026-12-13
**Asked for by:** the Desk UI (the redesign of the landing, dashboard and request pages).
**Owner of the decision:** product/architecture owner (see `AGENTS.md`, "Decision Ownership").

## Why

Desk shipped against the API that already exists. The dashboard works from a repository and a
time range ("Write an X post about **this week** in **relay-api**"). The full design needs
three things that the API cannot answer today:

| Desk element | Needs | Today |
| --- | --- | --- |
| The week laid out by day, with "moments" you can tick | Change sets for a repository within a date range, grouped by day | Not exposed; change sets are only reachable through an artifact request |
| "Recent" list in the sidebar | The current user's artifact requests, newest first | Only `GET /api/artifact-requests/:id` exists |
| Commit counts beside each repository | Commit totals per authorized repository for a range | `GET /api/repositories` returns identity only |

All three are **read-only** and are answered from tables that already exist
(`change_sets`, `artifact_requests`, `artifact_request_types`, `artifacts`). **No schema change,
no migration, no new events.**

## Principles kept

- A **moment is exactly one ChangeSet**. Moments are not clustered, summarized or ranked by a
  model; grouping is deterministic, by day only. That honours "no semantic retrieval" and
  "scope resolution is deterministic for v1".
- ChangeSets stay immutable. These endpoints only read them.
- No raw GitHub payloads are returned, only the normalized fields that are already stored.
- Every endpoint sits behind `requireSession`. Repository-scoped endpoints reuse the existing
  repository-access check and answer **404 `NOT_FOUND`** for repositories the user cannot
  access, the same as `authorizeRepositoryBody`.
- Inputs are validated with Zod at the boundary. Errors use the existing envelope
  `{ error: { code, message, details? }, requestId }`.

---

## Endpoint 1 — Repository activity by day

```
GET /api/repositories/:repositoryId/activity?from=YYYY-MM-DD&to=YYYY-MM-DD&timeZone=Area/City
```

Returns the repository's ChangeSets whose `created_at` falls in `[from, to]` (inclusive calendar
days in `timeZone`), grouped by day. Days with no activity are included with an empty list, so
the UI can say "Nothing shipped".

### Query

| Param | Type | Rules |
| --- | --- | --- |
| `from` | ISO date | required |
| `to` | ISO date | required, `>= from`, range at most **31 days** |
| `timeZone` | IANA zone | optional, default `UTC`; must pass `Intl.supportedValuesOf("timeZone")` |

```ts
const repositoryActivityQuerySchema = z.object({
    from: z.iso.date(),
    to: z.iso.date(),
    timeZone: z.string().refine(isSupportedTimeZone).default("UTC"),
}).refine(q => q.from <= q.to, { path: ["to"], message: "to must be on or after from" })
  .refine(q => daysBetween(q.from, q.to) <= 31, { path: ["to"], message: "range must be 31 days or fewer" });
```

### 200 response

```json
{
  "repository": { "id": "uuid", "owner": "relay-labs", "name": "relay-api" },
  "range": { "from": "2026-12-08", "to": "2026-12-12", "timeZone": "Europe/Berlin" },
  "totals": { "moments": 6, "commits": 23, "additions": 1204, "deletions": 611 },
  "truncated": false,
  "days": [
    {
      "date": "2026-12-08",
      "moments": [
        {
          "changeSetId": "uuid",
          "headline": "Replace fixed-window limiter with sliding window",
          "commitCount": 5,
          "fileCount": 7,
          "additions": 310,
          "deletions": 122,
          "firstCommitAt": "2026-12-08T09:12:00Z",
          "lastCommitAt": "2026-12-08T16:40:00Z",
          "commits": [ { "sha": "a81f2c7", "message": "Renew sessions before cookie expiry" } ],
          "routine": false
        }
      ]
    },
    { "date": "2026-12-09", "moments": [] }
  ]
}
```

Field rules:

- `headline`: the first line of the **most recent** commit message in the ChangeSet, trimmed to
  120 characters. Deterministic, no model call.
- `commits`: at most 10 per moment, newest first; `sha` is the 7-character short sha. Full
  messages and patches are **not** returned; patches stay server-side.
- `routine`: `true` when every changed file is a dependency manifest or lockfile
  (`package.json`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `go.sum`, `Cargo.lock`,
  `poetry.lock`, `Gemfile.lock`). The list is fixed and covered by a unit test. Desk shows
  these moments dimmed as "housekeeping". **See decision D3.**
- `truncated`: `true` when more than 200 ChangeSets matched (the same cap as
  `MAX_SCOPE_MATCHES`); the oldest beyond the cap are left out.

### Errors

| Status | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | bad dates, range > 31 days, unknown time zone |
| 401 | `AUTHENTICATION_REQUIRED` | no session |
| 404 | `NOT_FOUND` | repository missing or not accessible to this user |

### Implementation sketch

- `src/app/modules/repository/activity/` with `RepositoryActivityService` (pure grouping,
  headline and routine rules; unit-tested) and a reader that extends the SQL already in
  `ActivityMapRepository` with a `created_at` range filter.
- Route: `repositoryRouter.get("/:repositoryId/activity", requireSession, authorizeRepositoryParam, controller)`.
  `authorizeRepositoryParam` mirrors `authorizeRepositoryBody`, reading the id from params.

---

## Endpoint 2 — The user's artifact requests

```
GET /api/artifact-requests?limit=20&cursor=<opaque>
```

Newest first, across every repository the user can still access.

### Query

| Param | Type | Rules |
| --- | --- | --- |
| `limit` | int | optional, 1–50, default 20 |
| `cursor` | string | optional, opaque; base64url of `createdAt|id` from the previous page |

### 200 response

```json
{
  "items": [
    {
      "id": "uuid",
      "repository": { "id": "uuid", "owner": "relay-labs", "name": "relay-api" },
      "scope": { "type": "THIS_WEEK" },
      "artifactTypes": ["X_POST", "LINKEDIN_POST"],
      "status": "COMPLETED",
      "approvedTypes": ["X_POST"],
      "headline": "Replace fixed-window limiter with sliding window",
      "createdAt": "2026-12-12T15:02:11Z"
    }
  ],
  "nextCursor": "b64url…"
}
```

- `approvedTypes`: the artifact types that already have an `Artifact` (a selected candidate).
  Desk uses it for the green "approved" dot.
- `headline`: the headline (endpoint 1 rules) of the request's newest **TARGET** ChangeSet, or
  `null` if it has none. Again deterministic.
- `nextCursor`: `null` on the last page.

### Errors

`400 VALIDATION_ERROR` (bad limit or cursor), `401 AUTHENTICATION_REQUIRED`.

### Note on route order

`GET /` must be registered before `GET /:artifactRequestId`. There is no collision, because the
detail route needs a segment, but the order keeps the router readable.

---

## Endpoint 3 — Activity counts per repository

```
GET /api/repositories/activity-summary?from=YYYY-MM-DD&to=YYYY-MM-DD&timeZone=Area/City
```

Same query rules as endpoint 1. One cheap aggregate query feeds the sidebar's counts.

```json
{
  "range": { "from": "2026-12-08", "to": "2026-12-12", "timeZone": "Europe/Berlin" },
  "repositories": [
    { "id": "uuid", "moments": 6, "commits": 23, "lastActivityAt": "2026-12-12T11:20:00Z" },
    { "id": "uuid", "moments": 0, "commits": 0, "lastActivityAt": null }
  ]
}
```

Only repositories the user is authorized for are listed, so the result lines up with
`GET /api/repositories`. The route must be registered **before** `/:repositoryId/activity`
so that `activity-summary` is never read as a repository id (the uuid validation would reject
it anyway).

**Alternative:** add an optional `activity` block to each item of the existing
`GET /api/repositories` when `?activityFrom=&activityTo=` are passed. That is additive, but it
changes an existing response, so I would rather add a separate endpoint.

---

## Decisions needed before implementation

**D1 — How ticked moments become a request.** This is the real architectural question.

| Option | What the client sends | Trade-off |
| --- | --- | --- |
| A. Date range | `scope: { type: "DATE_RANGE", from, to }` spanning the ticked days | No new write contract. Any **unticked** moment on those days is also included, so ticking stops being honest. |
| B. Explicit selection | new scope `{ type: "CHANGE_SETS", changeSetIds: string[] }`, 1–20 ids, all from `repositoryId` | Exactly what the user ticked. It sends ChangeSet ids from the client, which `AGENTS.md` allows only outside "normal usage". |
| C. Days + focus | `DATE_RANGE` plus the ticked headlines as instructions/focus terms | No new scope type. Still includes unticked moments; the focus is only a hint to generation. |

*Recommendation: **B**.* The ids come straight from endpoint 1, not from the user, and the
server still validates that every id belongs to `repositoryId`. The server stays the only one
that resolves what the ids mean (TARGET vs SUPPORTING roles are still computed server-side).
If you want to keep "clients never send ChangeSet ids" absolute, choose **A** and Desk
would let you tick whole **days** instead of individual moments.

**D2 — Time zone for "day".** `ScopeResolver.getScopeDateBounds` uses the **server's** local
time today, so `TODAY` means the server's day. Endpoint 1 accepts `timeZone`. Should
`TODAY`, `THIS_WEEK` and the others also take the user's zone (for example an optional
`timeZone` on the create request), so the week the dashboard shows and the week a request
resolves are always the same week? *Recommendation: yes, as an additive optional field.*

**D3 — The "routine" flag.** Keep the fixed lockfile and manifest rule above, or drop the flag
until there is a better signal? *Recommendation: keep it. It is deterministic, cheap and easy to
remove.*

## Tests to add with the implementation

- Grouping: ChangeSets across midnight in a non-UTC zone land on the right day; empty days
  appear; the 200 cap sets `truncated`.
- Headline: multi-line messages, empty messages, the 120-character trim.
- Routine: only lockfiles → `true`; lockfile plus source file → `false`.
- Authorization: another user's repository → 404; no session → 401.
- History: cursor pagination is stable when `createdAt` ties (ordered by `createdAt desc, id desc`);
  `approvedTypes` reflects artifacts.
- Summary: unauthorized repositories never appear.

## What the UI does with each endpoint

| Endpoint | Desk change once available |
| --- | --- |
| 1 | The dashboard's range summary becomes the day-by-day timeline of moments; ticking feeds the composer (per D1). |
| 2 | The sidebar's "Recent" section returns, linking to `/dashboard/requests/:id`. |
| 3 | Commit counts beside each repository in the sidebar. |
