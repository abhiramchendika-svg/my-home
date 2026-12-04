// In-memory fixed-window limiter for sign-in attempts.
// Correct for a single server process. A multi-instance deployment needs a shared
// store (e.g. Redis) - see DEPLOYMENT.md.
interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

function hit(key: string, limit: number, windowMs: number, now: number) {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  b.count += 1;
  return { allowed: b.count <= limit, retryAfterSec: Math.ceil((b.resetAt - now) / 1000) };
}

function peek(key: string, limit: number, now: number) {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) return { blocked: false, retryAfterSec: 0 };
  return { blocked: b.count >= limit, retryAfterSec: Math.ceil((b.resetAt - now) / 1000) };
}

/** Check before verifying a password. Per account+IP, and a looser per-IP cap against spraying. */
export function loginBlocked(email: string, ip: string, maxAttempts: number, now = Date.now()) {
  const a = peek(`acct:${email}|${ip}`, maxAttempts, now);
  const b = peek(`ip:${ip}`, maxAttempts * 5, now);
  return { blocked: a.blocked || b.blocked, retryAfterSec: Math.max(a.retryAfterSec, b.retryAfterSec) };
}

export function recordLoginFailure(email: string, ip: string, maxAttempts: number, windowMinutes: number, now = Date.now()) {
  const ms = windowMinutes * 60_000;
  hit(`acct:${email}|${ip}`, maxAttempts, ms, now);
  hit(`ip:${ip}`, maxAttempts * 5, ms, now);
}

export function recordLoginSuccess(email: string, ip: string) {
  buckets.delete(`acct:${email}|${ip}`);
}

/** Test helper. */
export function resetRateLimits() {
  buckets.clear();
}

// Keep memory bounded.
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}, 60_000).unref?.();
