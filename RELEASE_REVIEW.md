# Release-candidate review (3 Dec 2026)

Scope: the whole repository: workflow, permissions, data handling, reliability, configuration and UI.

**Verdict:** single-server release candidate. The implemented features work and were verified end to end against persistent storage. **Not cleared for launch** until the operator items in [Remaining blockers](#remaining-blockers-and-decisions) are done. Not suitable for multi-instance hosting yet.

## Baseline (before changes)

| Check | Result |
| --- | --- |
| `tsc --noEmit` | pass |
| `eslint .` | pass |
| `vitest run` | 35/35 pass |
| `npm audit` | **10 vulnerabilities** (2 critical, 6 high, 2 moderate); 7 in production dependencies |
| New concurrency probe | **9 of 12** simultaneous request submissions failed (SQLite socket timeouts) |

## Findings and fixes

| # | Severity | Finding | Fix | Regression test |
| --- | --- | --- | --- | --- |
| 1 | Critical | Demo accounts (shared password `demo1234`) could be seeded and used in production: `npm run setup` seeded any empty DB, `SHOW_DEMO_LOGINS` was unchecked, and demo users could sign in anywhere | `APP_ENV`; startup refuses demo logins in production (`src/server/config.ts`, `src/instrumentation.ts`); seed refuses/skips (`src/server/seed/demo.ts`, `prisma/seed.ts`); demo users can't sign in or reuse sessions in production (`src/server/auth/session.ts`); readiness reports `noDemoData`; `npm run bootstrap` creates the first admin (`scripts/bootstrap.ts`) | `hardening.test.ts` › configuration safety, demo isolation |
| 2 | High | Concurrent writes failed under modest load (SQLite lock contention, 2 s/5 s transaction limits) | Single SQLite connection enforced, WAL mode, longer transaction waits (`src/server/db.ts`) | `concurrency.test.ts` (12 parallel writes; races between duplicate transitions and approve/decline) |
| 3 | High | No sign-in throttling | Per account+IP and per-IP limiter returning 429 with `Retry-After` (`src/server/auth/rateLimit.ts`); generic error; constant-cost check for unknown emails | `hardening.test.ts` › sign-in rate limiting |
| 4 | High | Unbounded request bodies were buffered before validation (memory exhaustion) | 64 KB JSON cap; upload size checked from `Content-Length` before parsing; JSON content type required (`src/server/http.ts`) | `hardening.test.ts` › HTTP boundary |
| 5 | High | Admin-chosen passwords valid forever; no change or reset | Generated one-time passwords; forced change enforced on pages **and** API; self-service change (revokes other sessions); admin reset (revokes all sessions, audited without the password); password policy | `hardening.test.ts` › passwords and sessions |
| 6 | High | Double-submits and retries created duplicate requests/quotes | `Idempotency-Key` stored in the same transaction (`src/server/services/idempotency.ts`); UI sends one key per submission | `hardening.test.ts` › idempotency (sequential and concurrent duplicates) |
| 7 | High | Vulnerable dependencies (zod memory exhaustion on user input; postcss; Prisma internals; vitest/tinypool dev-only RCE) | zod 4, vitest 4.1.12, overrides for postcss/effect/deepmerge-ts; `npm audit` now 0 | `npm run audit` in `npm run check` |
| 8 | Medium | Email/SMS dispatch ran inside the DB transaction (could "send" for a rolled-back action); failures invisible | Transactional outbox, delivery after commit with timeout and retries; failures shown to admins with requeue; console adapter recorded as `NOT_DELIVERED`, never `SENT` (`src/server/services/channels.ts`) | `hardening.test.ts` › external notification outbox |
| 9 | Medium | Raw errors logged (Prisma messages can embed user data); no correlation id | JSON logger with redaction (`src/server/log.ts`); request ids in responses and logs; 500s show only a reference | `hardening.test.ts` › HTTP boundary, log redaction |
| 10 | Medium | No startup configuration validation | Zod-validated config; process exits on unsafe production config | verified with `next start` (exit code 1) |
| 11 | Medium | No health/readiness endpoints | `/api/health`, `/api/health/ready` (pass/fail only) | verified over HTTP |
| 12 | Medium | No CSP/HSTS; CSRF check trusted `Host` and allowed a missing `Origin` | CSP, HSTS (staging/prod), COOP; production requires `Origin` = `APP_ORIGIN`; `Sec-Fetch-Site: cross-site` rejected; `__Host-` secure cookie | `hardening.test.ts` › HTTP boundary; headers verified over HTTP |
| 13 | Medium | Deactivated provider's staff could still sign in; suspended providers could accept/start jobs | Provider staff lose access when the business is deactivated (sessions revoked); suspended/rejected providers blocked from job actions | `hardening.test.ts` › provider status enforcement |
| 14 | Medium | No backup/restore procedure; expired sessions never purged | `npm run db:backup` (online snapshot + integrity check + uploads); restore steps documented; purge at sign-in | backup → restore verified manually |
| 15 | Medium | After a 409 (request changed by someone else) the page stayed stale | Action panel refreshes automatically and explains | manual (UI) |
| 16 | Medium | Outbox drain could strand messages queued during a running pass (found while testing the fix for #8) | Drain reruns when new work arrives | `hardening.test.ts` › outbox |
| 17 | Low | An admin creating a member learns whether that email exists anywhere, including another community | **Not fixed.** Admin-only and low impact; fixing needs a multi-community account model | none |
| 18 | Low | Vite 8 config deprecation warning | Config moved to `vitest.config.mts` | n/a |

Earlier fixes from this session's bug sweep are still covered by `regressions.test.ts`: internal escalations, per-audience notices, revised quotes, inactive flats and overdue logic.

## Verification performed (final state)

| Check | Result |
| --- | --- |
| `npm run typecheck` | pass |
| `npm run lint` | pass, 0 warnings |
| `npm run test` | **57/57 pass** (6 files: workflow, access control, concurrency, hardening, regressions, domain) |
| `npm run audit` (production deps) and full `npm audit` | **0 vulnerabilities** |
| `npm run build` | pass |
| Unsafe production config → `next start` | logged `startup.config_invalid`, **exit code 1** |
| Clean production-mode install (`APP_ENV=production`, fresh DB) | migrations applied; demo seed skipped; bootstrap admin created; readiness all `ok` incl. `noDemoData`; no demo buttons; demo login rejected; cross-origin POST 403; form-encoded POST 415; cookie `__Host-…; Secure; HttpOnly`; API refused until the temporary password was changed; weak password refused; 11th sign-in attempt 429 with `Retry-After`; 80 KB JSON 413; CSP + HSTS present; logs contain no email addresses |
| Backup/restore | `VACUUM INTO` snapshot, integrity ok, uploads copied, restored copy intact |
| Staging run in browser (desktop) | demo admin sign-in; no CSP violations or console errors; admin created a member and saw the one-time password; member forced to change password, then reached their home |
| Principal workflow over HTTP on staging | resident creates (two simultaneous submissions with one key → **one** request) → ops triage → assignment before approval refused (409) → quote (retry with same key → **one** quote) → resident approves → assign → provider accepts → starts → completes → resident confirms. History: 9 events in order; resident got 6 notifications; request still `RESOLVED` after a server restart |

**Not verified:**

- Postgres (no Docker or Postgres on the build machine).
- Any real email/SMS provider (none implemented).
- Real TLS and reverse-proxy setup.
- Screen-reader testing.
- Load beyond 12 concurrent writes.
- Mobile layout re-checked after these changes: only the new password screen and admin outbox panel are new UI, and they reuse existing styles.

## Remaining blockers and decisions

These must be resolved by the operator before a real launch:

1. **Hosting, domain and TLS.** Production refuses to start without an `https` `APP_ORIGIN`.
2. **Backups.** Schedule `npm run db:backup`, store copies off-server and encrypted, and **practise a restore**.
3. **Legal review of privacy, consent and retention.** The app stores names, emails, optional mobile numbers, flat numbers, free-text descriptions, photos, completion evidence and audit history. The consent text and privacy-notice link are placeholders. Questions for a qualified adviser, e.g. under India's DPDP Act, 2023:
   - Is the notice/consent wording adequate, and who is the data fiduciary: the RWA, the facility-management company or the operator?
   - Retention periods for requests, photos, audit logs and backups.
   - How residents request access, correction or erasure. There is **no self-service export or deletion**, so these requests are handled manually today.
   - Whether sharing resident mobile numbers with providers (an admin toggle, off by default) needs explicit consent.
   - Contracts with service providers covering how they handle residents' data.
4. **Retention is not enforced.** The setting is stored, but nothing deletes data automatically. Decide on a policy, then implement purging, or handle it manually.
5. **Notification channels.** Only in-app notifications work. If residents must get SMS/email, a developer must add a provider adapter, and SMS needs DLT registration. Until then, keep the channels set to `none`.
6. **Error monitoring and alerting.** Ship logs somewhere and alert on the events listed in DEPLOYMENT.md §7.
7. **Single instance only.** Multi-instance hosting requires the four changes in DEPLOYMENT.md §9 (Postgres, shared rate-limit store, object storage, scheduled outbox drain).
8. **Account recovery is admin-assisted.** There's no self-service "forgot password", because it needs a working email/SMS channel. Admins reset passwords and hand over one-time passwords, so operators need a procedure for verifying who is asking.
9. **Remove demo data before launch** if a database was ever seeded. Demo accounts can't sign in under `APP_ENV=production`, but their rows hold fictional personal data.
