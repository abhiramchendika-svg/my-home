# My Home

A service desk for gated apartment communities in India. Residents raise home-repair requests for their flat, the operations desk triages, quotes and assigns them, service providers accept and complete the jobs, and the resident confirms the fix. Every step is recorded in an auditable, timestamped history.

> **Status: single-server release candidate, not yet cleared for launch.** The workflow, permissions and production safeguards are verified. Operator decisions remain open: hosting/TLS, backups, legal review of privacy, and notification channels. See [RELEASE_REVIEW.md](RELEASE_REVIEW.md) for findings and evidence, and [DEPLOYMENT.md](DEPLOYMENT.md) to deploy.

## Stack

| Layer | Choice |
| --- | --- |
| App | Next.js 15 (App Router), React 19, TypeScript (strict) |
| Data | Prisma 6 ORM + PostgreSQL (Neon on Vercel; PGlite locally, no Docker) with versioned migrations |
| Validation | Zod, on every API input |
| Auth | Email + password (scrypt hashes), opaque session token in an `httpOnly`, `SameSite=Lax` cookie, sessions stored hashed in the DB |
| Tests | Vitest (service-level integration tests against a real migrated SQLite DB) |
| Styling | Hand-written CSS (`src/app/globals.css`) – mobile-first, no UI framework |

## Quick start (fresh checkout)

Requires Node.js 20.9+ (tested on Node 26) and npm 10+. This is for **local development**; for servers see [DEPLOYMENT.md](DEPLOYMENT.md).

```powershell
npm ci
```

```powershell
Copy-Item .env.example .env
```

In one terminal, start the local PostgreSQL server (PGlite: Postgres in WebAssembly, data kept in `.pglite-data/`) and leave it running:

```powershell
npm run db:local
```

In a second terminal:

```powershell
npm run setup
```

```powershell
npm run dev
```

Open <http://localhost:3000>. `npm run setup` applies the migrations and loads demo data (it does nothing if the database already has data, and never seeds when `APP_ENV` is `staging` or `production`). To wipe and reseed the local database later, run `npm run db:reset`; this destroys all local data.

On macOS/Linux use `cp .env.example .env` instead of `Copy-Item`.

### Demo accounts

For development and staging only. All are fictional, flagged `isDemo`, and use the password **`demo1234`**. When `SHOW_DEMO_LOGINS=true` (the default in `.env.example`), the sign-in page has one-click buttons for them. With `APP_ENV=production` these accounts **cannot sign in**, the seed refuses to run, and the server won't start with demo logins enabled.

| Role | Email | Notes |
| --- | --- | --- |
| Resident | `ananya.rao@demo.myhome.test` | Tower A, Flat 1203. Has a quote waiting for approval |
| Resident | `rohan.mehta@demo.myhome.test` | Tower B, Flat 0704. Has a job awaiting confirmation |
| Resident | `priya.nair@demo.myhome.test` | Tower C, Flat 0305. Has a request needing more info |
| Operations manager | `kavitha.ops@demo.myhome.test` | Neelgiri Greens (Bengaluru) |
| Community admin | `arjun.admin@demo.myhome.test` | Neelgiri Greens |
| Provider | `ravi@demo.myhome.test` | Ravi Electricals (verified) |
| Provider | `suresh@demo.myhome.test` | Shree Ganesh Plumbing Works (verification pending) |
| Provider | `imran@demo.myhome.test` | Fixwell Carpentry (not verified) |
| Resident, other community | `meera.reddy@demo.myhome.test` | Sagar Vihar Residency (Hyderabad), used to show community isolation |
| Ops, other community | `farhan.ops@demo.myhome.test` | Sagar Vihar Residency |

## The workflow

```
SUBMITTED ──triage(paid)──▶ TRIAGED ──send_quote──▶ QUOTED ──approve──▶ READY_TO_ASSIGN ──assign──▶ ASSIGNED
    │  ▲                                    ▲           │decline                ▲                       │accept + visit time
    │  └─provide_info── NEEDS_INFO          └─revise── QUOTE_DECLINED           │ provider declines      ▼
    └──triage(no charge)────────────────────────────────────────────────────────┘                    SCHEDULED
                                                                                                         │start_work
   RESOLVED ◀──confirm── WORK_COMPLETED ◀──complete_work (summary + evidence)── IN_PROGRESS ◀───────────┘
                               │reopen (reason)
                               ▼
                           REOPENED ──assign / send_quote──▶ …
Any open state ──cancel (reason)──▶ CANCELLED   (residents only until work starts)
```

* The rules live in one table: `src/server/domain/workflow.ts` (`RULES`). Disallowed jumps are rejected with HTTP 409 and an explanation, e.g. *Cannot assign a provider while the request is "Quote sent". This is only possible when the request is "Ready to assign", "Reopened".*
* **Paid work gate:** if a job is chargeable, `assign`, `reassign` and `start_work` also check that an approved quote exists.
* **Quote totals** are computed server-side in integer paise (GST 0/5/12/18/28%). The client also sends the total it displayed, and the server rejects any mismatch.
* Reassignment and cancellation need a reason, and both end the current assignment with that reason recorded.
* Escalation sets priority to Urgent and notifies operations, admins and the resident.
* Every request screen shows the current status, the next step and who is responsible for it (`nextStep()`).
* Every action writes an `AuditEvent` (actor, role, from → to status, summary, JSON details) and the matching `Notification` rows **in the same DB transaction**. Status updates use an optimistic check, so two people acting at once cannot both win.

## Roles and permissions (enforced on the server)

All reads and writes of requests go through `requestScope()` / `loadRequestForActor()` in `src/server/access.ts`:

* **Resident:** only requests for *their own unit* in *their community*. `unitId` and `communityId` always come from the session, never from the request body.
* **Provider:** only requests with an *offered, accepted or completed* assignment to their provider record. They lose access if they decline or are reassigned. They see the resident's first name and flat; the resident's mobile number only if the admin enables it **and** the job is accepted. They never see internal notes or quote negotiation history.
* **Operations manager:** all requests in their community. Performs the workflow.
* **Community admin:** manages units, members, categories, provider records, verification and privacy settings for their community, and has read-only access to requests.

Anything outside scope returns **404**, so the existence of other records is not revealed. Wrong-role actions return **403**. Attachments are served only through `/api/attachments/[id]`, after the same request-scope check. Write requests from a foreign `Origin` are rejected.

## Project layout

```
prisma/              schema.prisma, migrations/, seed.ts
src/lib/             shared vocabulary (statuses, roles, labels) + IST/₹ formatting
src/server/
  domain/            pure logic: workflow state machine, quote maths
  services/          business logic: requests, workflow, attachments, admin, notifications, events
  auth/              password hashing, sessions, current-user helpers
  access.ts          permission scoping
  validation.ts      Zod schemas for every input
  http.ts            route wrapper: JSON errors, same-origin check
  seed/demo.ts       demo data, driven through the real workflow services
src/app/api/         thin route handlers -> services
src/app/(app)/       role screens (resident, ops, provider, admin, notifications, request detail)
src/components/      client components (action panel, forms)
tests/               domain, workflow and access-control tests
```

## Checks

```powershell
npm run check
```

This runs `typecheck`, `lint`, `test` (57 tests), `audit` (production dependencies) and `build`. The tests create their own throwaway database (`prisma/test.db`) and upload folder, so they never touch your dev data.

The automated tests cover:

* **The full lifecycle:** submit with a photo → ask for info → triage → quote (a wrong total is rejected) → assignment refused before approval → approve → suspended provider refused → assign → accept → reschedule → start → evidence → complete → reopen → reassign → complete → confirm and rate. The test also checks the exact history, that notifications point at real audit events, and that people are not notified of their own actions.
* No-charge jobs, provider decline, reassignment and cancellation, each with recorded reasons.
* Invalid transitions, wrong-role actions, internal notes posted by non-ops users, and the concurrency guard.
* Input and upload validation: past dates, cross-community categories, fake PNGs (checked by magic bytes), PDFs where only photos are allowed, size and count limits.
* **Access control:** cross-unit, cross-provider and cross-community reads and writes, `unitId` injection, attachment access, provider PII redaction, admin scoping, admin read-only access to requests, notification ownership, password hashing and forged session tokens.
* **Concurrency and duplicates:** simultaneous identical transitions, approve-vs-decline races, 12 parallel writes, and idempotent retries of request creation and quotes.
* **Production hardening:** unsafe configuration, demo isolation, sign-in throttling, forced password change and resets, the notification outbox, body-size limits, origin checks, and log redaction.

### Windows note

On Windows machines with Application Control or Smart App Control enabled, Rollup's unsigned native binary (which Vitest uses) is blocked. `package.json` therefore overrides `rollup` with the official WebAssembly build (`@rollup/wasm-node`). This changes nothing else, and you can remove the override where native binaries are allowed.

## Configuration

Every setting is documented and validated: see [`.env.example`](.env.example) and `src/server/config.ts`. The key one is `APP_ENV` (`development` | `staging` | `production`), which switches on the production safeguards. In staging/production the server **refuses to start** with an unsafe configuration.

Operator scripts:

| Command | Purpose |
| --- | --- |
| `npm run bootstrap -- --community … --city … --admin-name … --admin-email …` | Create the first community + admin (prints a one-time password); no demo data |
| `npm run db:backup -- --out <dir>` | Online, integrity-checked SQLite backup plus uploads |
| `npm run db:deploy` | Apply migrations |

## Integrations: what is live and what is not

| Capability | Status |
| --- | --- |
| In-app notifications | **Live.** Persisted per user and linked to the audit event that caused them |
| Email / SMS | **Not live.** A transactional outbox (`OutboundMessage`) and adapter interface (`src/server/services/channels.ts`). Messages are delivered only after the action commits, retried, and failures are shown on *Admin → Overview*. Only `none` and `console` (development; recorded as *not delivered*) exist. To add a provider, implement `OutboundChannel` (e.g. SMTP, or an Indian SMS gateway with DLT-registered templates) and register it in `channelFor()` |
| File storage | Local disk (`LocalDiskStorage`). Swap in a private object store by implementing `FileStorage` in `src/server/services/storage.ts` |
| Payments | **None.** Quotes are approvals only; the UI says payment is settled outside the app |
| Maps / location | None |

## Privacy and trust

* Only name, email, optional mobile number and flat are stored for members. **No Aadhaar or other government ID fields exist**, and the admin form tells admins not to collect them.
* Passwords are hashed with scrypt and per-user salts. Session tokens are stored only as SHA-256 hashes.
* Uploads are checked by content (magic bytes), not extension, and are limited by size and count. They are served with `nosniff`, a sandboxing CSP and `no-store`.
* Provider records start as **Not verified**. Verification (`Not verified`, `In progress`, `Verified`, `Rejected`, `Suspended`) is changed only by an admin, with a required note. Every change is in the provider's audit history. Residents see a "not verified by your community" notice for unverified providers, and suspended or rejected providers cannot be assigned.
* **Admin → Privacy** has operator-configurable placeholders: privacy-notice link, consent text (shown on the request form), retention period, and whether providers may see resident mobile numbers (off by default).
* All seed data is fictional, uses the reserved `.test` domain, and is labelled **Demo** in the UI.

## Live deployment (Vercel)

A showcase deployment runs at <https://my-home-tau-lake.vercel.app> with the demo community and one-click demo sign-ins (`APP_ENV=staging`, `SEED_DEMO=true`). It uses Neon Postgres (Singapore), a private Vercel Blob store for attachments, and functions in `sin1`. `npm run vercel-build` applies migrations, seeds the demo data only when allowed, and builds. To redeploy from this folder: `npx vercel deploy --prod`. Do not put real residents' data in this showcase; for real use, deploy a separate project with `APP_ENV=production` and `npm run bootstrap` (see DEPLOYMENT.md).

## Design

The interface ("Ink & Sandstone") uses a shared token-based design system, a public landing page with a particle-scatter hero (with reduced-motion and static fallbacks), and role-specific home screens. See [DESIGN.md](DESIGN.md).

## Deployment, operations and remaining work

* [DEPLOYMENT.md](DEPLOYMENT.md): verified single-server deployment, environment, bootstrap, health checks, migrations and rollback, backup and restore, logging and alerting, security controls, and what multi-instance hosting needs (including the **untested** Postgres path and [`docker-compose.postgres.yml`](docker-compose.postgres.yml)).
* [RELEASE_REVIEW.md](RELEASE_REVIEW.md): findings with severity, fixes, checks with their results, and the remaining blockers and legal questions.

Still not built: self-service sign-up and "forgot password" (needs an email/SMS channel), multi-community accounts, payments/invoicing, automatic retention purging, resident data export/erasure, virus scanning of uploads, and background checks on providers (verification is a manual record).
