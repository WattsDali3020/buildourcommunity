/**
 * At most one "a key already exists" notice mail per recipient per cooldown window.
 *
 * Kept in memory: it resets when the server restarts and is not shared between instances, so with
 * several instances a recipient can get one notice per instance per window. That is acceptable for
 * this purpose (it bounds mail bombing through the form; the per-IP limiter and the mail provider's
 * own limits still apply). Move it to the database or a shared cache if that is not enough.
 */

export const DEFAULT_NOTICE_COOLDOWN_MINUTES = 15;
export const MAX_NOTICE_COOLDOWN_MINUTES = 24 * 60;
const MAX_ENTRIES = 5000;

/**
 * Cooldown length in minutes from a config value (the environment variable
 * REVITASCORE_NOTICE_COOLDOWN_MINUTES). Empty or missing gives the default; a number from 0
 * (no cooldown) to 1440 (24 hours), fractions allowed, is used as is; anything else (text, negative,
 * too large, not finite) falls back to the default so a typo cannot switch the limit off.
 */
export function parseCooldownMinutes(value: string | undefined | null): number {
  if (value == null || value.trim() === "") return DEFAULT_NOTICE_COOLDOWN_MINUTES;
  const n = Number(value.trim());
  if (!Number.isFinite(n) || n < 0 || n > MAX_NOTICE_COOLDOWN_MINUTES) return DEFAULT_NOTICE_COOLDOWN_MINUTES;
  return n;
}

export function noticeCooldownMs(): number {
  return Math.round(parseCooldownMinutes(process.env.REVITASCORE_NOTICE_COOLDOWN_MINUTES) * 60_000);
}

const until = new Map<string, number>();

function keyOf(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Claim the right to send a notice to this recipient now. Returns true (and starts the window) when
 * no window is active, false while one is. Synchronous, so two requests cannot both claim.
 */
export function claimNotice(email: string, now: number = Date.now()): boolean {
  const ms = noticeCooldownMs();
  if (ms === 0) return true;
  const key = keyOf(email);
  const active = until.get(key);
  if (active !== undefined && active > now) return false;
  if (until.size >= MAX_ENTRIES) {
    until.forEach((v, k) => { if (v <= now) until.delete(k); });
    while (until.size >= MAX_ENTRIES) {
      const oldest = until.keys().next().value;
      if (oldest === undefined) break;
      until.delete(oldest);
    }
  }
  until.delete(key); // keep insertion order = claim order
  until.set(key, now + ms);
  return true;
}

/** Give the claim back (the send failed), so the recipient is not locked out of a retry. */
export function releaseNotice(email: string): void {
  until.delete(keyOf(email));
}

export function resetNoticeCooldown(): void {
  until.clear();
}

export function noticeCooldownSize(): number {
  return until.size;
}
