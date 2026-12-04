# Deployment and operations guide

> **Update (Vercel):** the app now uses PostgreSQL and supports private Vercel Blob storage, and it is deployed on Vercel as a showcase. See "Live deployment" in the README. The single-server notes below still apply to self-hosting, with two changes. First, `DATABASE_URL`/`DATABASE_URL_UNPOOLED` must point to Postgres. Second, `npm run db:backup` is SQLite-only: use `pg_dump`, or Neon's point-in-time restore, instead. Rate limiting is per serverless instance on Vercel, so it is weaker there than on a single server.

This guide covers the deployment shape that was actually verified: **one Node.js process, SQLite on a persistent disk, uploads on the same disk, behind a TLS-terminating reverse proxy.** That suits a single community or a small group of communities. The [Scaling beyond one server](#scaling-beyond-one-server) section lists what must change before running more than one instance.

Nothing has been deployed. "Verified" below means it was run locally against a production build (`next build` + `next start`) with `APP_ENV=production` or `APP_ENV=staging`.

## 1. Decisions and accounts you must provide

| Item | Why | Status |
| --- | --- | --- |
| Host (VM or container platform with a persistent disk) | App process, SQLite file, uploads | **Operator decision** |
| Domain + TLS certificate (e.g. Caddy/nginx with Let's Encrypt) | `APP_ORIGIN` must be `https://` in production; cookies are `Secure` | **Operator decision** |
| Off-server backup storage (encrypted) | Backups contain personal data | **Operator decision** |
| Email and/or SMS provider + credentials | Optional. Only in-app notifications work today; no real provider adapter is implemented | **Not implemented**: needs a developer to add an adapter (and, for SMS in India, DLT-registered sender ID/templates) |
| Error monitoring (e.g. Sentry or a log platform) | Optional. Logs are JSON on stdout/stderr; no external reporter is wired in | **Not configured** |
| Uptime monitoring | Poll `/api/health/ready` | **Operator decision** |
| Privacy notice, consent text, retention period | Placeholders exist in *Admin → Privacy*; the content needs legal review | **Legal/operator decision** (see RELEASE_REVIEW.md) |

## 2. Environment

Copy `.env.example` and set, at minimum:

```
APP_ENV=production
APP_ORIGIN=https://desk.example.in
DATABASE_URL="file:/srv/myhome/data/myhome.db"     # absolute path, persistent disk
UPLOAD_DIR=/srv/myhome/uploads                      # absolute path, persistent disk
SHOW_DEMO_LOGINS=false
NOTIFY_EMAIL_CHANNEL=none
NOTIFY_SMS_CHANNEL=none
TRUST_PROXY=true        # only if your reverse proxy sets X-Forwarded-For
```

At startup the server validates this (`src/instrumentation.ts`). With an unsafe value it logs `startup.config_invalid` and **exits with code 1**. Examples: demo logins on, a non-https origin, or the console notification adapter in production. This exit-on-misconfiguration was verified.

Keep `.env` out of version control, readable only by the service user. The app holds no third-party secrets today.

> Do not put the database or uploads inside a OneDrive/Dropbox/Google Drive-synced folder. File sync can lock or corrupt a live SQLite database.

## 3. First install (clean server)

```
npm ci
npx prisma migrate deploy
APP_ENV=production npm run build
npm run bootstrap -- --community "Green Meadows (Phase 1)" --city "Pune" --admin-name "Asha Kulkarni" --admin-email asha@example.in
```

- **Build with `APP_ENV` set.** Security headers, including HSTS, are fixed at build time.
- **`npm run bootstrap`** creates the community and its first admin, and prints a one-time password **once**. That admin must choose their own password at first sign-in. Bootstrap creates no demo data.
- **`npm run setup` / `npm run db:seed` don't seed in production or staging:** they print a notice and skip. The seed code also throws if `APP_ENV=production`, and demo accounts can never sign in in production, even if their rows exist.

Start the server under a supervisor (systemd, PM2, or the container runtime) so it restarts on failure:

```
NODE_ENV=production npm run start -- -p 3000
```

Put a reverse proxy in front that terminates TLS and forwards to `127.0.0.1:3000`. Example Caddyfile (not tested here):

```
desk.example.in {
  reverse_proxy 127.0.0.1:3000
  request_body {
    max_size 25MB
  }
}
```

## 4. Health checks

| Endpoint | Use | Response |
| --- | --- | --- |
| `GET /api/health` | Liveness | `{"status":"ok"}`. Touches nothing. |
| `GET /api/health/ready` | Readiness / uptime monitor | `200` or `503` with `{"checks":{"config","database","uploads","noDemoData"}}`, values `ok`/`fail` only |

Neither endpoint returns secrets, paths or personal data. Failure details go to the server log (`health.*_failed`).

## 5. Upgrades and migrations

1. Take a backup (below).
2. `npm ci && npx prisma migrate deploy && APP_ENV=production npm run build`
3. Restart the process, then check `/api/health/ready`.

Migrations live in `prisma/migrations` and only move forward. **Rollback = restore the pre-upgrade backup and redeploy the previous release**: Prisma doesn't generate down-migrations.

The `production_hardening` migration rebuilds the `User` table to add two columns, copying every row. It was verified to preserve all users.

## 6. Backups and restore

```
npm run db:backup -- --out /srv/myhome/backups
```

This uses SQLite `VACUUM INTO` to take a consistent snapshot while the app runs. It then runs `PRAGMA integrity_check` on the copy and copies `UPLOAD_DIR` alongside it. Verified: backup → integrity ok → restored copy contained all users and the migration history.

- Schedule it at least daily (cron or a systemd timer), and copy each backup **off the server, encrypted**. It contains personal data.
- Decide how long to keep backups. It should be consistent with the retention period in *Admin → Privacy*.

**Restore:** stop the app, then copy `database.db` to the `DATABASE_URL` path. Copy the `uploads/` folder to `UPLOAD_DIR`. Run `npx prisma migrate deploy` (a no-op if versions match), start the app, and check `/api/health/ready`. Practise a restore before launch.

## 7. Logging, monitoring and alerting

The server writes JSON lines to stdout/stderr: `ts`, `level`, `event`, plus context.

- **Redaction:** emails, Indian mobile numbers, passwords, tokens, cookies and free-text fields (notes, comments, descriptions) are redacted. Unexpected errors log their type and code, not query arguments, because Prisma validation errors can embed user data.
- **Request IDs:** every API response carries `X-Request-Id`, and 500 responses show it to the user as a reference, so a reported problem can be matched to the log line.
- **Events worth alerting on:**
  - `startup.config_invalid`
  - `http.unhandled_error`
  - `health.*_failed`
  - `notify.send_failed`
  - bursts of `auth.login_failed` or `auth.login_rate_limited`
- **External notification failures** are stored in the `OutboundMessage` table and shown on *Admin → Overview*, with a "Retry failed messages" button.

## 8. Security controls in place

- **Cookies:** the session cookie is `__Host-mh_session`, `Secure`, `HttpOnly`, `SameSite=Lax`. Tokens are stored only as SHA-256 hashes, sessions expire after `SESSION_TTL_HOURS`, and expired sessions are purged at sign-in.
- **CSRF and CORS:** writes require JSON (or multipart for uploads), browser-declared cross-site requests are rejected, and in staging/production the `Origin` must equal `APP_ORIGIN`. No CORS headers are sent.
- **Sign-in throttling:** per account+IP and per IP, with a generic error message for both unknown accounts and wrong passwords.
- **Passwords:** scrypt hashes; at least 10 characters, with common passwords refused. Admin-issued passwords are generated, shown once, and must be changed at first sign-in. A password change signs out other sessions; an admin reset signs out all of them.
- **Request size:** JSON bodies are capped at 64 KB. Upload bodies are size-checked from `Content-Length` before they're parsed. File types are verified by content.
- **Headers:** CSP, HSTS (staging/production), `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy.
- **Known CSP limitation:** scripts use `'unsafe-inline'`, which Next.js needs without nonce middleware. Every other source is limited to `'self'`.

## 9. Scaling beyond one server

These are **release blockers for any multi-instance or serverless deployment**:

1. **Database:** move to Postgres. Set `provider = "postgresql"` in `prisma/schema.prisma` and generate fresh Postgres migrations. This path has **not been tested**.
2. **Sign-in rate limiting** is in-memory per process. Move it to a shared store such as Redis.
3. **Uploads** are on local disk. Implement `FileStorage` (`src/server/services/storage.ts`) for a private object store.
4. **Outbox delivery** runs in-process after each commit. With several instances it still works, because the database row is the source of truth, but add a scheduled job that drains `PENDING` rows. Today those are only retried when the next action happens.
